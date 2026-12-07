const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');
const pool = require('../config/database');
const { authenticateToken, requireRole } = require('../middleware/auth');
const {
  uploadDocument,
  uploadDocumentChunk,
  MAX_DOCUMENT_MB,
  MAX_DOCUMENT_BYTES,
  DOC_CHUNK_SIZE_BYTES,
  DOC_CHUNK_THRESHOLD_BYTES,
  resolveSafeDocExtension,
  ALLOWED_DOC_MIMES,
  ALLOWED_DOC_EXTS,
} = require('../middleware/upload');
const { buildDeepLink, notifyAudience, notifyUsers, safeNotify } = require('../services/notifications');
const { safeJsonParse } = require('../utils/helpers');
const { canDelete, withCanDelete, isAdminLike } = require('../utils/permissions');
const { getUploadSubdir } = require('../utils/uploadPaths');
const {
  DOCUMENT_SPECIFIC_SCOPE,
  escapeLike,
  getDocumentVisibilitySql
} = require('../utils/documentVisibility');

const DOCUMENT_GLOBAL_SCOPES = ['General', 'Campus'];

// ── Auto-provisioning tables and columns if not present ─────────────────────
pool.query(`
  ALTER TABLE document_categories ADD COLUMN IF NOT EXISTS department VARCHAR(100) DEFAULT 'General'
`).catch(err => console.error('[documents] Auto-provision warning (department):', err.message));

pool.query(`
  CREATE TABLE IF NOT EXISTS category_access (
    category_id CHAR(36) NOT NULL,
    user_id CHAR(36) NOT NULL,
    PRIMARY KEY (category_id, user_id),
    CONSTRAINT fk_ca_category FOREIGN KEY (category_id) REFERENCES document_categories(id) ON DELETE CASCADE,
    CONSTRAINT fk_ca_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )
`).catch(err => console.error('[documents] Auto-provision warning (category_access):', err.message));

let _parentColReadyPromise = null;
async function ensureDocumentCategoryParentColumn() {
  if (!_parentColReadyPromise) {
    _parentColReadyPromise = (async () => {
      const [cols] = await pool.query(
        `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'document_categories' AND COLUMN_NAME = 'parent_id'`
      );
      if (!cols.length) {
        await pool.query(
          `ALTER TABLE document_categories ADD COLUMN parent_id CHAR(36) NULL DEFAULT NULL AFTER department`
        );
      }
      const [idxs] = await pool.query(
        `SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'document_categories' AND INDEX_NAME = 'idx_doc_cat_parent'`
      );
      if (!idxs.length) {
        await pool.query(`ALTER TABLE document_categories ADD INDEX idx_doc_cat_parent (parent_id)`);
      }
    })().catch(err => {
      console.error('[documents] Auto-provision warning (parent_id):', err.message);
      _parentColReadyPromise = null;
    });
  }
  return _parentColReadyPromise;
}

ensureDocumentCategoryParentColumn();

function parseWhitelist(raw) {
  const parsed = safeJsonParse(raw, null);
  if (Array.isArray(parsed)) return parsed.filter(Boolean);
  if (Array.isArray(raw)) return raw.filter(Boolean);
  return [];
}

const ALLOWED_ACCESS_TABLES = {
  'document_access': 'document_id',
  'category_access': 'category_id',
  'document_category_access': 'category_id'
};

async function syncAccessList(client, tableName, idColumnName, entityId, userIds) {
  if (!ALLOWED_ACCESS_TABLES[tableName] || ALLOWED_ACCESS_TABLES[tableName] !== idColumnName) {
    throw new Error('Invalid access table or column');
  }
  await client.query(`DELETE FROM ${tableName} WHERE ${idColumnName} = ?`, [entityId]);
  if (!userIds.length) return [];

  const [validUsers] = await client.query(
    `SELECT id FROM users WHERE role IN ('student', 'faculty') AND id IN (?)`,
    [userIds]
  );

  const validIds = (validUsers || []).map(u => u.id);
  for (const uid of validIds) {
    const userCol = tableName === 'document_access' ? 'student_id' : 'user_id';
    await client.query(
      `INSERT IGNORE INTO ${tableName} (${idColumnName}, ${userCol}) VALUES (?, ?)`,
      [entityId, uid]
    );
  }
  return validIds;
}

async function fetchAccessUsers(db, tableName, idColumnName, entityId) {
  if (!ALLOWED_ACCESS_TABLES[tableName] || ALLOWED_ACCESS_TABLES[tableName] !== idColumnName) {
    throw new Error('Invalid access table or column');
  }
  const userCol = tableName === 'document_access' ? 'student_id' : 'user_id';
  const [rows] = await db.query(
    `SELECT u.id, u.student_number, u.first_name, u.last_name, u.email, u.role, u.department
     FROM ${tableName} a
     INNER JOIN users u ON u.id = a.${userCol}
     WHERE a.${idColumnName} = ?
       AND u.role IN ('student', 'faculty')
     ORDER BY u.role ASC, u.last_name ASC, u.first_name ASC`,
    [entityId]
  );
  return rows || [];
}

// ──────────────────────────────────────────────
//  CATEGORIES
// ──────────────────────────────────────────────

// Get all categories with access-filtered file counts
router.get('/categories', authenticateToken, async (req, res) => {
  try {
    const { department: filterDept } = req.query;
    const isAdmin = req.user.role === 'admin' || req.user.role === 'superadmin';
    const visParams = [];
    let visibilityClause = getDocumentVisibilitySql(req.user, visParams, {
      tableAlias: 'dt',
      status: 'active',
      placeholderStyle: 'qmark'
    });
    let catVisibilityClause = `dc.status = 'active'`;

    const catParams = [];

    if (!isAdmin) {
      if (req.user.role === 'student' || req.user.role === 'faculty') {
        const userDept = req.user.department || '';
        const userId = req.user.id;

        catVisibilityClause += ` AND (
          dc.department IS NULL
          OR dc.department IN ('General', 'Campus')
          OR dc.department = ?
          OR (dc.department = '${DOCUMENT_SPECIFIC_SCOPE}' AND EXISTS (
            SELECT 1 FROM category_access ca WHERE ca.category_id = dc.id AND ca.user_id = ?
          ))
        )`;
        catParams.push(userDept, userId);
      } else if (req.user.role === 'guest') {
        catVisibilityClause += ` AND (dc.department IS NULL OR dc.department = 'General')`;
      }
    }

    if (filterDept && filterDept !== 'All') {
      visibilityClause += ` AND dt.department = ?`;
      catVisibilityClause += ` AND dc.department = ?`;
      visParams.push(filterDept);
      catParams.push(filterDept);
    }

    await ensureDocumentCategoryParentColumn();
    const finalParams = [...visParams, ...catParams];
    const [rows] = await pool.query(
      `SELECT dc.*, CONCAT(u.first_name, ' ', u.last_name) as created_by_name,
        (SELECT COUNT(*) FROM document_templates dt WHERE dt.category_id = dc.id AND ${visibilityClause}) as file_count,
        (SELECT COUNT(*) FROM document_categories sub WHERE sub.parent_id = dc.id AND sub.status = 'active') as subfolder_count
       FROM document_categories dc
       LEFT JOIN users u ON dc.created_by = u.id
       WHERE ${catVisibilityClause}
       ORDER BY dc.name ASC`,
      finalParams
    );
    res.json((rows || []).map(row => withCanDelete(req.user, 'document_category', row)));
  } catch (err) {
    console.error('Get categories error:', err);
    res.status(500).json({ error: 'Failed to fetch categories' });
  }
});

// Create category (admin/faculty only)
router.post('/categories', authenticateToken, requireRole('admin', 'faculty'), async (req, res) => {
  const client = await pool.getConnection();
  try {
    const { name, description, department } = req.body;
    const whitelistUserIds = parseWhitelist(req.body.whitelist_student_ids);
    if (!name || !name.trim()) return res.status(400).json({ error: 'Category name is required' });

    const dept = department || 'General';
    if (dept === DOCUMENT_SPECIFIC_SCOPE && whitelistUserIds.length === 0) {
      return res.status(400).json({ error: 'Please select at least one user for Specific Users visibility.' });
    }

    await client.beginTransaction();
    const newCategoryId = uuidv4();
    await client.query(
      `INSERT INTO document_categories (id, name, description, department, created_by)
       VALUES (?, ?, ?, ?, ?)`,
      [newCategoryId, name.trim(), description?.trim() || null, dept, req.user.id]
    );
    const [categoryRows] = await client.query('SELECT * FROM document_categories WHERE id = ?', [newCategoryId]);

    if (dept === DOCUMENT_SPECIFIC_SCOPE) {
      await syncAccessList(client, 'category_access', 'category_id', newCategoryId, whitelistUserIds);
    }
    await client.commit();
    res.status(201).json(categoryRows[0]);
  } catch (err) {
    try { await client.rollback(); } catch (_) {}
    console.error('Create category error:', err);
    res.status(500).json({ error: 'Failed to create category' });
  } finally {
    client.release();
  }
});

// Ensure nested category path (for Whole-Folder Upload, up to 3 levels deep) (#5b)
router.post('/categories/ensure', authenticateToken, requireRole('admin', 'faculty'), async (req, res) => {
  await ensureDocumentCategoryParentColumn();
  const client = await pool.getConnection();
  try {
    const rawSegments = Array.isArray(req.body?.pathSegments) ? req.body.pathSegments : [];
    const cleanedSegments = rawSegments
      .map(s => String(s || '').trim())
      .filter(Boolean)
      .slice(0, 3);
    const rootCategoryId = req.body?.rootCategoryId ? String(req.body.rootCategoryId).trim() : null;

    if (!cleanedSegments.length && !rootCategoryId) {
      return res.status(400).json({ error: 'Folder path or root category is required.' });
    }

    let dept = String(req.body?.department || '').trim();
    let whitelistUserIds = parseWhitelist(req.body?.whitelist_student_ids);

    await client.beginTransaction();

    let currentParentId = null;
    const chain = [];
    const createdIds = [];

    if (rootCategoryId) {
      const [rootRows] = await client.query(
        `SELECT * FROM document_categories WHERE id = ? AND status = 'active'`,
        [rootCategoryId]
      );
      if (!rootRows.length) {
        await client.rollback();
        return res.status(404).json({ error: 'Selected root category was not found.' });
      }
      currentParentId = rootRows[0].id;
      chain.push(rootRows[0]);
      if (!dept) dept = rootRows[0].department || 'General';
      if (dept === DOCUMENT_SPECIFIC_SCOPE && !whitelistUserIds.length) {
        const [accessRows] = await client.query(
          `SELECT user_id FROM category_access WHERE category_id = ?`,
          [rootCategoryId]
        );
        whitelistUserIds = (accessRows || []).map(r => r.user_id);
      }
    }

    if (!dept) dept = 'General';
    if (dept === DOCUMENT_SPECIFIC_SCOPE && whitelistUserIds.length === 0) {
      await client.rollback();
      return res.status(400).json({ error: 'Please select at least one user for Specific Users visibility.' });
    }

    for (const segName of cleanedSegments) {
      const safeName = segName.slice(0, 120);
      const [existing] = await client.query(
        `SELECT * FROM document_categories
         WHERE status = 'active' AND LOWER(TRIM(name)) = LOWER(?) AND parent_id <=> ?
         LIMIT 1`,
        [safeName, currentParentId]
      );
      if (existing.length) {
        currentParentId = existing[0].id;
        chain.push(existing[0]);
      } else {
        const newId = uuidv4();
        await client.query(
          `INSERT INTO document_categories (id, name, description, department, parent_id, created_by)
           VALUES (?, ?, NULL, ?, ?, ?)`,
          [newId, safeName, dept, currentParentId, req.user.id]
        );
        if (dept === DOCUMENT_SPECIFIC_SCOPE && whitelistUserIds.length) {
          await syncAccessList(client, 'category_access', 'category_id', newId, whitelistUserIds);
        }
        const [inserted] = await client.query('SELECT * FROM document_categories WHERE id = ?', [newId]);
        currentParentId = inserted[0].id;
        chain.push(inserted[0]);
        createdIds.push(inserted[0].id);
      }
    }

    await client.commit();
    res.json({
      category: chain[chain.length - 1],
      chain,
      createdIds
    });
  } catch (err) {
    try { await client.rollback(); } catch (_) {}
    console.error('Ensure category path error:', err);
    res.status(500).json({ error: 'Failed to prepare folder structure.' });
  } finally {
    client.release();
  }
});

// Update category (admin/faculty only)
router.patch('/categories/:id', authenticateToken, requireRole('admin', 'faculty'), async (req, res) => {
  const client = await pool.getConnection();
  try {
    const { id } = req.params;
    const { name, description, department } = req.body;
    const whitelistUserIds = parseWhitelist(req.body.whitelist_student_ids);
    if (!name || !name.trim()) return res.status(400).json({ error: 'Category name is required' });

    const dept = department || 'General';
    if (dept === DOCUMENT_SPECIFIC_SCOPE && whitelistUserIds.length === 0) {
      return res.status(400).json({ error: 'Please select at least one user for Specific Users visibility.' });
    }

    await client.beginTransaction();
    await client.query(
      `UPDATE document_categories SET name = ?, description = ?, department = ?, updated_at = NOW()
       WHERE id = ? AND status = 'active'`,
      [name.trim(), description?.trim() || null, dept, id]
    );
    const [updatedRows] = await client.query(
      `SELECT * FROM document_categories WHERE id = ? AND status = 'active'`,
      [id]
    );
    if (updatedRows.length === 0) {
      await client.rollback();
      return res.status(404).json({ error: 'Category not found' });
    }

    if (dept === DOCUMENT_SPECIFIC_SCOPE) {
      await syncAccessList(client, 'category_access', 'category_id', id, whitelistUserIds);
    } else {
      await client.query('DELETE FROM category_access WHERE category_id = ?', [id]);
    }
    await client.commit();
    res.json(updatedRows[0]);
  } catch (err) {
    try { await client.rollback(); } catch (_) {}
    console.error('Update category error:', err);
    res.status(500).json({ error: 'Failed to update category' });
  } finally {
    client.release();
  }
});

// Delete category (admin/superadmin or creator faculty only) - soft delete
router.delete('/categories/:id', authenticateToken, requireRole('admin', 'faculty'), async (req, res) => {
  try {
    const { id } = req.params;
    const [catRows] = await pool.query("SELECT id, created_by FROM document_categories WHERE id = ? AND status = 'active'", [id]);
    if (!catRows.length) return res.status(404).json({ error: 'Category not found' });
    if (!canDelete(req.user, 'document_category', catRows[0])) {
      return res.status(403).json({ error: 'Not authorized to delete this category' });
    }
    await pool.query("UPDATE document_categories SET status = 'deleted', updated_at = NOW() WHERE id = ?", [id]);
    await pool.query("UPDATE document_templates SET status = 'deleted', updated_at = NOW() WHERE category_id = ?", [id]);

    // Cascade soft-delete descendant subcategories (up to 4 levels)
    let parentBatch = [id];
    for (let depth = 0; depth < 4 && parentBatch.length > 0; depth++) {
      const [children] = await pool.query(
        `SELECT id FROM document_categories WHERE parent_id IN (?) AND status = 'active'`,
        [parentBatch]
      );
      const childIds = (children || []).map(c => c.id);
      if (!childIds.length) break;
      await pool.query("UPDATE document_categories SET status = 'deleted', updated_at = NOW() WHERE id IN (?)", [childIds]);
      await pool.query("UPDATE document_templates SET status = 'deleted', updated_at = NOW() WHERE category_id IN (?)", [childIds]);
      parentBatch = childIds;
    }

    res.json({ message: 'Category deleted' });
  } catch (err) {
    console.error('Delete category error:', err);
    res.status(500).json({ error: 'Failed to delete category' });
  }
});

// ──────────────────────────────────────────────
//  DOCUMENTS
// ──────────────────────────────────────────────

// Get documents list
router.get('/', authenticateToken, async (req, res) => {
  try {
    // Purge documents soft-deleted over 6 months ago
    await pool.query(
      `DELETE FROM document_templates
       WHERE status = 'deleted' AND updated_at < NOW() - INTERVAL 6 MONTH`
    ).catch(err => console.error('Auto-delete soft-deleted documents error:', err));

    const { category_id, search, department: filterDept, page = 1, limit = 50 } = req.query;
    const offset = (Math.max(1, parseInt(page, 10)) - 1) * parseInt(limit, 10);
    const isArchivedQuery = (req.user.role === 'admin' || req.user.role === 'superadmin' || req.user.role === 'faculty') && (req.query.status === 'archived' || req.query.status === 'deleted');
    const params = [];
    const visibilitySql = getDocumentVisibilitySql(req.user, params, {
      tableAlias: 'dt',
      status: isArchivedQuery ? 'deleted' : 'active',
      placeholderStyle: 'qmark'
    });
    let query = `
      SELECT dt.*, dc.name as category_name,
        CONCAT(u.first_name, ' ', u.last_name) as uploaded_by_name
      FROM document_templates dt
      LEFT JOIN document_categories dc ON dt.category_id = dc.id
      LEFT JOIN users u ON dt.uploaded_by = u.id
      WHERE ${visibilitySql}
    `;

    if (filterDept && filterDept !== 'All') {
      params.push(filterDept);
      query += ` AND dt.department = ?`;
    }

    if (category_id) {
      params.push(category_id);
      query += ` AND dt.category_id = ?`;
    }

    if (search) {
      const escapedSearch = `%${escapeLike(search)}%`;
      params.push(escapedSearch, escapedSearch, escapedSearch);
      query += ` AND (dt.title LIKE ? OR dt.description LIKE ? OR dt.file_name LIKE ?)`;
    }

    query += ` ORDER BY dt.created_at DESC LIMIT ? OFFSET ?`;
    params.push(parseInt(limit, 10), parseInt(offset, 10));

    const [rows] = await pool.query(query, params);
    res.json((rows || []).map(row => withCanDelete(req.user, 'document', row)));
  } catch (err) {
    console.error('Get documents error:', err);
    res.status(500).json({ error: 'Failed to fetch documents' });
  }
});

// Search students for permissions assignment
router.get('/students-search', authenticateToken, requireRole('admin', 'faculty'), async (req, res) => {
  try {
    const q = String(req.query.q || '').trim().toLowerCase();
    const params = [];
    let query = `
      SELECT id, student_number, first_name, last_name, role, department
      FROM users
      WHERE role = 'student' AND is_active = 1
    `;

    if (q) {
      params.push(`%${q}%`, `%${q}%`, `%${q}%`);
      query += ` AND (
        LOWER(CONCAT(first_name, ' ', last_name)) LIKE ?
        OR LOWER(CONCAT(last_name, ' ', first_name)) LIKE ?
        OR LOWER(student_number) LIKE ?
      )`;
    }

    query += ` ORDER BY last_name ASC, first_name ASC LIMIT 20`;
    const [rows] = await pool.query(query, params);
    res.json(rows || []);
  } catch (err) {
    console.error('Student search error:', err);
    res.status(500).json({ error: 'Failed to search students' });
  }
});

// Search users (students + faculty) for category/document permissions
router.get('/users-search', authenticateToken, requireRole('admin', 'faculty'), async (req, res) => {
  try {
    const q = String(req.query.q || '').trim().toLowerCase();
    const params = [req.user.id];
    let query = `
      SELECT id, student_number, first_name, last_name, email, role, department
      FROM users
      WHERE id <> ?
        AND is_active = 1
        AND role IN ('student', 'faculty')
    `;

    if (q) {
      params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
      query += ` AND (
        LOWER(CONCAT(first_name, ' ', last_name)) LIKE ?
        OR LOWER(CONCAT(last_name, ' ', first_name)) LIKE ?
        OR LOWER(student_number) LIKE ?
        OR LOWER(email) LIKE ?
      )`;
    }

    query += ` ORDER BY role ASC, last_name ASC, first_name ASC LIMIT 20`;
    const [rows] = await pool.query(query, params);
    res.json(rows || []);
  } catch (err) {
    console.error('User search error:', err);
    res.status(500).json({ error: 'Failed to search users' });
  }
});

// Get category access whitelist
router.get('/categories/:id/access', authenticateToken, requireRole('admin', 'faculty'), async (req, res) => {
  try {
    const [checkRows] = await pool.query(
      'SELECT id, department FROM document_categories WHERE id = ? AND status = ?',
      [req.params.id, 'active']
    );
    if (!checkRows.length) return res.status(404).json({ error: 'Category not found' });

    const users = await fetchAccessUsers(pool, 'category_access', 'category_id', req.params.id);
    res.json({ users, visibility: checkRows[0].department || 'General' });
  } catch (err) {
    console.error('Category access fetch error:', err);
    res.status(500).json({ error: 'Failed to fetch category access list' });
  }
});

// Get document access whitelist
router.get('/:id/access', authenticateToken, requireRole('admin', 'faculty'), async (req, res) => {
  try {
    const [checkRows] = await pool.query(
      'SELECT id, department, uploaded_by FROM document_templates WHERE id = ? AND status = ?',
      [req.params.id, 'active']
    );
    if (!checkRows.length) return res.status(404).json({ error: 'Document not found' });

    if (req.user.role === 'faculty' && checkRows[0].uploaded_by !== req.user.id) {
      return res.status(403).json({ error: 'Not authorized to view access list for this document' });
    }

    const students = await fetchAccessUsers(pool, 'document_access', 'document_id', req.params.id);
    res.json({ students, visibility: checkRows[0].department || 'General' });
  } catch (err) {
    console.error('Document access fetch error:', err);
    res.status(500).json({ error: 'Failed to fetch document access list' });
  }
});

// Upload limits config endpoint
router.get('/limits', authenticateToken, (_req, res) => {
  res.json({
    maxDocumentMb: MAX_DOCUMENT_MB,
    maxDocumentBytes: MAX_DOCUMENT_BYTES,
    chunkSizeBytes: DOC_CHUNK_SIZE_BYTES,
    chunkThresholdBytes: DOC_CHUNK_THRESHOLD_BYTES,
  });
});

// Shared helper to validate, persist, and notify on a new document upload (#5a/#5b)
async function saveDocumentRecord(client, { user, fileMeta, title, description, category_id, department, whitelistStudentIds, skipNotify = false }) {
  const finalTitle = (title && title.trim()) ? title.trim() : fileMeta.originalname;
  if (!category_id) {
    const err = new Error('Category is required');
    err.status = 400;
    throw err;
  }
  if (department === DOCUMENT_SPECIFIC_SCOPE && !['admin', 'superadmin', 'faculty'].includes(user.role)) {
    const err = new Error('Only admins and faculty can assign specific user access.');
    err.status = 403;
    throw err;
  }
  if (department === DOCUMENT_SPECIFIC_SCOPE && whitelistStudentIds.length === 0) {
    const err = new Error('Please select at least one user for Specific Users visibility.');
    err.status = 400;
    throw err;
  }

  const [catCheck] = await client.query("SELECT id FROM document_categories WHERE id = ? AND status = 'active'", [category_id]);
  if (catCheck.length === 0) {
    const err = new Error('Category not found');
    err.status = 400;
    throw err;
  }

  const scope = department || 'General';
  const fileUrl = `/uploads/documents/${fileMeta.filename}`;
  await client.beginTransaction();
  const newDocumentId = uuidv4();
  await client.query(
    `INSERT INTO document_templates (id, category_id, uploaded_by, title, description, department, file_url, file_name, file_size, file_type)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [newDocumentId, category_id, user.id, finalTitle, description?.trim() || null, scope, fileUrl, fileMeta.originalname, fileMeta.size, fileMeta.mimetype]
  );
  const [documentRows] = await client.query('SELECT * FROM document_templates WHERE id = ?', [newDocumentId]);
  const documentRow = documentRows[0];

  let grantedStudentIds = [];
  if (scope === DOCUMENT_SPECIFIC_SCOPE) {
    grantedStudentIds = await syncAccessList(client, 'document_access', 'document_id', documentRow.id, whitelistStudentIds);
  }
  await client.commit();

  if (!skipNotify) {
    await safeNotify('document upload', async () => {
      const payload = {
        title: 'New document template',
        message: `"${documentRow.title}" is now available in Document Templates.`,
        type: 'document',
        link: buildDeepLink('documents', { id: documentRow.id }),
      };
      if (scope === DOCUMENT_SPECIFIC_SCOPE) {
        await notifyUsers(pool, grantedStudentIds, payload, [user.id]);
      } else {
        await notifyAudience(pool, { department: scope, excludeUserIds: [user.id] }, payload);
      }
    });
  }

  return documentRow;
}

const CHUNK_ROOT = path.join(os.tmpdir(), 'pupsj_doc_chunks');

function sanitizeChunkUploadId(rawId) {
  const clean = String(rawId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!clean || clean.length < 8 || clean.length > 80) return null;
  return clean;
}

// Receive individual file chunk for large document uploads (#5a)
router.post('/chunk', authenticateToken, requireRole('admin', 'faculty'), uploadDocumentChunk.single('chunk'), async (req, res) => {
  try {
    const uploadId = sanitizeChunkUploadId(req.body?.uploadId);
    const chunkIndex = parseInt(req.body?.chunkIndex, 10);
    const totalChunks = parseInt(req.body?.totalChunks, 10);
    if (!uploadId || !req.file || !Number.isInteger(chunkIndex) || !Number.isInteger(totalChunks) || chunkIndex < 0 || totalChunks < 1 || chunkIndex >= totalChunks || totalChunks > 200) {
      return res.status(400).json({ error: 'Invalid upload chunk payload.' });
    }
    const dir = path.join(CHUNK_ROOT, `${req.user.id}_${uploadId}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `part_${String(chunkIndex).padStart(5, '0')}`), req.file.buffer);
    res.json({ ok: true, chunkIndex, totalChunks });
  } catch (err) {
    console.error('Upload chunk error:', err);
    res.status(500).json({ error: 'Failed to store upload chunk.' });
  }
});

// Assemble chunks and save document template (#5a)
router.post('/chunk/complete', authenticateToken, requireRole('admin', 'faculty'), async (req, res) => {
  const client = await pool.getConnection();
  let assembledPath = null;
  const uploadId = sanitizeChunkUploadId(req.body?.uploadId);
  const chunkDir = uploadId ? path.join(CHUNK_ROOT, `${req.user.id}_${uploadId}`) : null;
  try {
    const totalChunks = parseInt(req.body?.totalChunks, 10);
    const originalname = String(req.body?.fileName || '').trim();
    const mimetype = String(req.body?.fileType || 'application/octet-stream').trim();
    if (!uploadId || !Number.isInteger(totalChunks) || totalChunks < 1 || !originalname) {
      return res.status(400).json({ error: 'Invalid chunk completion metadata.' });
    }
    const safeExt = resolveSafeDocExtension(originalname, mimetype);
    const rawExt = path.extname(originalname).toLowerCase();
    if (!safeExt || (!ALLOWED_DOC_MIMES.includes(mimetype) && !ALLOWED_DOC_EXTS.includes(rawExt))) {
      return res.status(400).json({ error: 'File type not allowed. Accepted: PDF, DOC, DOCX, XLS, XLSX, CSV, PPT, PPTX, TXT, Archives, and images.' });
    }

    const docsDir = getUploadSubdir('documents');
    fs.mkdirSync(docsDir, { recursive: true });
    const targetName = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${safeExt}`;
    assembledPath = path.join(docsDir, targetName);

    let totalSize = 0;
    const writeStream = fs.createWriteStream(assembledPath);
    try {
      for (let i = 0; i < totalChunks; i++) {
        const partPath = path.join(chunkDir, `part_${String(i).padStart(5, '0')}`);
        if (!fs.existsSync(partPath)) {
          throw new Error(`Missing upload chunk ${i + 1} of ${totalChunks}`);
        }
        const buf = fs.readFileSync(partPath);
        totalSize += buf.length;
        if (totalSize > MAX_DOCUMENT_BYTES) {
          const err = new Error(`File too large. Maximum allowed size is ${MAX_DOCUMENT_MB}MB.`);
          err.status = 413;
          throw err;
        }
        writeStream.write(buf);
      }
      await new Promise((resolve, reject) => {
        writeStream.on('finish', resolve);
        writeStream.on('error', reject);
        writeStream.end();
      });
    } catch (assembleErr) {
      try { writeStream.destroy(); } catch (_) {}
      throw assembleErr;
    }

    const documentRow = await saveDocumentRecord(client, {
      user: req.user,
      fileMeta: { filename: targetName, originalname, size: totalSize, mimetype },
      title: req.body?.title,
      description: req.body?.description,
      category_id: req.body?.category_id,
      department: req.body?.department,
      whitelistStudentIds: parseWhitelist(req.body?.whitelist_student_ids),
      skipNotify: req.body?.skip_notify === true || req.body?.skip_notify === 'true',
    });

    res.status(201).json(documentRow);
  } catch (err) {
    try { await client.rollback(); } catch (_) {}
    if (assembledPath && fs.existsSync(assembledPath)) {
      try { fs.unlinkSync(assembledPath); } catch (_) {}
    }
    const safeMsg = err.status ? err.message : (process.env.NODE_ENV === 'production' ? 'Failed to finalize chunked upload.' : (err.message || 'Failed to finalize chunked upload.'));
    res.status(err.status || 500).json({ error: safeMsg });
  } finally {
    client.release();
    if (chunkDir && fs.existsSync(chunkDir)) {
      try { fs.rmSync(chunkDir, { recursive: true, force: true }); } catch (_) {}
    }
  }
});

// Upload document (admin/faculty only)
router.post('/', authenticateToken, requireRole('admin', 'faculty'), uploadDocument.single('file'), async (req, res) => {
  const client = await pool.getConnection();
  try {
    if (!req.file) return res.status(400).json({ error: 'File is required' });
    const documentRow = await saveDocumentRecord(client, {
      user: req.user,
      fileMeta: req.file,
      title: req.body.title,
      description: req.body.description,
      category_id: req.body.category_id,
      department: req.body.department,
      whitelistStudentIds: parseWhitelist(req.body.whitelist_student_ids),
      skipNotify: req.body?.skip_notify === true || req.body?.skip_notify === 'true',
    });
    res.status(201).json(documentRow);
  } catch (err) {
    try { await client.rollback(); } catch (_) {}
    if (!err.status) console.error('Upload document error:', err);
    const safeMsg = err.status ? err.message : (process.env.NODE_ENV === 'production' ? 'Failed to upload document' : (err.message || 'Failed to upload document'));
    res.status(err.status || 500).json({ error: safeMsg });
  } finally {
    client.release();
  }
});

// Send one consolidated notification after a whole-folder upload completes (#5b)
router.post('/folder-summary-notify', authenticateToken, requireRole('admin', 'faculty'), async (req, res) => {
  try {
    const folderName = String(req.body?.folderName || 'New Folder').trim().slice(0, 120);
    const uploadedCount = Math.max(1, parseInt(req.body?.uploadedCount, 10) || 1);
    const categoryId = req.body?.categoryId ? String(req.body.categoryId).trim() : '';
    const firstDocumentId = req.body?.firstDocumentId ? String(req.body.firstDocumentId).trim() : '';
    const scope = String(req.body?.department || 'General').trim() || 'General';
    const whitelistUserIds = parseWhitelist(req.body?.whitelist_student_ids);

    await safeNotify('folder upload summary', async () => {
      const linkParams = {};
      if (firstDocumentId) linkParams.id = firstDocumentId;
      if (categoryId) linkParams.category = categoryId;
      const payload = {
        title: 'New folder uploaded',
        message: `${uploadedCount} document${uploadedCount !== 1 ? 's' : ''} added to "${folderName}" in Document Templates.`,
        type: 'document',
        link: buildDeepLink('documents', linkParams),
      };
      if (scope === DOCUMENT_SPECIFIC_SCOPE) {
        if (whitelistUserIds.length) {
          await notifyUsers(pool, whitelistUserIds, payload, [req.user.id]);
        }
      } else {
        await notifyAudience(pool, { department: scope, excludeUserIds: [req.user.id] }, payload);
      }
    });

    res.json({ ok: true });
  } catch (err) {
    console.error('Folder summary notify error:', err);
    res.status(500).json({ error: 'Failed to send folder notification.' });
  }
});

// Update document metadata (admin/faculty only)
router.patch('/:id', authenticateToken, requireRole('admin', 'faculty'), async (req, res) => {
  const client = await pool.getConnection();
  let grantedStudentIds = [];
  let previousDepartment = null;
  let previousAccessIds = [];
  let updatedDocument = null;

  try {
    const { id } = req.params;
    const { title, description, category_id, department } = req.body;
    const whitelistStudentIds = parseWhitelist(req.body.whitelist_student_ids);

    const [checkRows] = await client.query(
      "SELECT title, file_name, uploaded_by, department FROM document_templates WHERE id = ? AND status = 'active'", [id]
    );
    if (checkRows.length === 0) return res.status(404).json({ error: 'Document not found' });
    const finalTitle = (title && title.trim()) ? title.trim() : (checkRows[0].title || checkRows[0].file_name);
    previousDepartment = checkRows[0].department || 'General';
    if (req.user.role === 'faculty' && checkRows[0].uploaded_by !== req.user.id) {
      return res.status(403).json({ error: 'Not authorized to edit this document' });
    }

    const deptToSet = department || null;

    await client.beginTransaction();
    if (previousDepartment === DOCUMENT_SPECIFIC_SCOPE) {
      previousAccessIds = (await fetchAccessUsers(client, 'document_access', 'document_id', id)).map(s => s.id);
    }
    await client.query(
      `UPDATE document_templates
         SET title = ?,
             description = ?,
             category_id = ?,
             department = COALESCE(?, department),
             updated_at = NOW()
       WHERE id = ? AND status = 'active'`,
      [finalTitle, description?.trim() || null, category_id, deptToSet, id]
    );
    const [updatedRows] = await client.query(
      `SELECT * FROM document_templates WHERE id = ? AND status = 'active'`,
      [id]
    );
    updatedDocument = updatedRows[0];

    if (deptToSet === DOCUMENT_SPECIFIC_SCOPE) {
      grantedStudentIds = await syncAccessList(client, 'document_access', 'document_id', id, whitelistStudentIds);
    } else {
      await client.query('DELETE FROM document_access WHERE document_id = ?', [id]);
    }
    await client.commit();

    await safeNotify('document access update', async () => {
      if ((deptToSet || previousDepartment) !== DOCUMENT_SPECIFIC_SCOPE) return;
      const newlyAddedIds = grantedStudentIds.filter(uid => !previousAccessIds.includes(uid));
      if (!newlyAddedIds.length) return;

      await notifyUsers(
        pool,
        newlyAddedIds,
        {
          title: 'Document template shared with you',
          message: `"${updatedDocument.title}" was added to your Document Templates access.`,
          type: 'document',
          link: buildDeepLink('documents', { id }),
        },
        [req.user.id]
      );
    });

    res.json(updatedDocument);
  } catch (err) {
    try { await client.rollback(); } catch (_) {}
    console.error('Update document error:', err);
    res.status(500).json({ error: 'Failed to update document' });
  } finally {
    client.release();
  }
});

// Delete document (admin/faculty only) - soft delete
// Bulk delete documents (admin/superadmin or owner faculty only)
router.delete('/bulk', authenticateToken, requireRole('admin', 'faculty'), async (req, res) => {
  const { ids } = req.body;
  if (!Array.isArray(ids) || ids.length === 0) {
    return res.status(400).json({ error: 'Array of document IDs required' });
  }
  const client = await pool.getConnection();
  try {
    await client.beginTransaction();
    let targetIds = ids;
    if (!isAdminLike(req.user)) {
      const [ownedRows] = await client.query(
        'SELECT id, uploaded_by FROM document_templates WHERE id IN (?)',
        [ids]
      );
      targetIds = (ownedRows || [])
        .filter(r => canDelete(req.user, 'document', r))
        .map(r => r.id);
      if (targetIds.length === 0) {
        await client.rollback();
        return res.status(403).json({ error: 'No authorized documents to delete' });
      }
    }
    await client.query('DELETE FROM document_access WHERE document_id IN (?)', [targetIds]);
    await client.query("UPDATE document_templates SET status = 'deleted', updated_at = NOW() WHERE id IN (?)", [targetIds]);
    await client.commit();
    res.json({ message: `${targetIds.length} documents deleted successfully`, deleted_count: targetIds.length });
  } catch (err) {
    try { await client.rollback(); } catch (_) {}
    res.status(500).json({ error: 'Failed to bulk delete documents' });
  } finally {
    client.release();
  }
});

router.delete('/:id', authenticateToken, requireRole('admin', 'faculty'), async (req, res) => {
  try {
    const { id } = req.params;
    const [checkRows] = await pool.query(
      "SELECT uploaded_by FROM document_templates WHERE id = ? AND status = 'active'", [id]
    );
    if (checkRows.length === 0) return res.status(404).json({ error: 'Document not found' });
    if (!canDelete(req.user, 'document', checkRows[0])) {
      return res.status(403).json({ error: 'Not authorized to delete this document' });
    }
    await pool.query("UPDATE document_templates SET status = 'deleted', updated_at = NOW() WHERE id = ?", [id]);
    res.json({ message: 'Document deleted' });
  } catch (err) {
    console.error('Delete document error:', err);
    res.status(500).json({ error: 'Failed to delete document' });
  }
});

// Restore soft-deleted document (Bring Back)
router.post('/:id/restore', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const [check] = await pool.query('SELECT uploaded_by, status FROM document_templates WHERE id = ?', [id]);
    if (!check.length) return res.status(404).json({ error: 'Document not found' });

    if (check[0].status !== 'deleted') {
      return res.status(400).json({ error: 'Only soft-deleted documents can be brought back' });
    }

    const isStaff = req.user.role === 'admin' || req.user.role === 'superadmin' || req.user.role === 'faculty';
    if (!isStaff && check[0].uploaded_by !== req.user.id) {
      return res.status(403).json({ error: 'Not authorized to restore this document' });
    }

    await pool.query("UPDATE document_templates SET status = 'active', updated_at = NOW() WHERE id = ?", [id]);
    res.json({ message: 'Document brought back successfully' });
  } catch (err) {
    console.error('Failed to restore document:', err);
    res.status(500).json({ error: 'Failed to restore document' });
  }
});

// Track download
router.post('/:id/download', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const params = [id];
    const visSql = getDocumentVisibilitySql(req.user, params, {
      tableAlias: 'dt',
      status: 'active',
      placeholderStyle: 'qmark',
    });
    const [result] = await pool.query(
      `UPDATE document_templates dt SET dt.download_count = dt.download_count + 1 WHERE dt.id = ? AND ${visSql}`,
      params
    );
    if (!result.affectedRows) {
      return res.status(404).json({ error: 'Document not found' });
    }
    res.json({ message: 'Download tracked' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to track download' });
  }
});

module.exports = router;
