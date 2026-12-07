const jwt = require('jsonwebtoken');
const pool = require('../config/database');

let _tokenVersionReadyPromise = null;
async function ensureTokenVersionColumn() {
  if (_tokenVersionReadyPromise) return _tokenVersionReadyPromise;
  _tokenVersionReadyPromise = (async () => {
    try {
      const [cols] = await pool.query(
        `SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'token_version'
         LIMIT 1`
      );
      if (!cols || cols.length === 0) {
        await pool.query('ALTER TABLE users ADD COLUMN token_version INT NOT NULL DEFAULT 1');
      }
    } catch (err) {
      _tokenVersionReadyPromise = null;
      throw err;
    }
  })();
  return _tokenVersionReadyPromise;
}

// All admin-gated modules. Superadmin is implicitly granted every module.
const ALL_MODULES = [
  'announcements', 'events', 'lost_found', 'feedback',
  'documents', 'schedules', 'loading_requests', 'faculty',
  'notifications', 'accounts', 'chatbot', 'pages', 'queueing',
];

async function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const bearerToken = (authHeader && authHeader.startsWith('Bearer ')) ? authHeader.split(' ')[1] : null;
  const token = bearerToken || req.cookies?.token;
  const expectsJson = req.originalUrl?.startsWith('/api') || req.xhr || req.headers.accept?.includes('json');

  if (!token) {
    if (expectsJson) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    return res.redirect('/login');
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    await ensureTokenVersionColumn();
    const [rows] = await pool.query(
      'SELECT id, email, role, first_name, last_name, department, section, year_level, student_type, is_active, student_number, COALESCE(token_version, 1) AS token_version FROM users WHERE id = ?',
      [decoded.id]
    );
    if (!rows || rows.length === 0) {
      throw new Error('USER_NOT_FOUND');
    }

    const user = rows[0];
    if (!user.is_active) {
      throw new Error('USER_INACTIVE');
    }
    if (decoded.tv !== undefined && Number(decoded.tv) !== Number(user.token_version)) {
      throw new Error('TOKEN_REVOKED');
    }

    if (user.role !== 'admin' && user.role !== 'superadmin' && user.role !== 'guest') {
      const [allowed] = await pool.query(
        'SELECT 1 FROM allowed_registrations WHERE UPPER(TRIM(id_number)) = UPPER(TRIM(?))',
        [user.student_number]
      );
      if (!allowed || allowed.length === 0) {
        throw new Error('ALLOWED_ID_REMOVED');
      }
    }

    // Role inheritance helper: Superadmin inherits all admin capabilities seamlessly
    user.actualRole = user.role;
    if (user.role === 'superadmin') {
      Object.defineProperty(user, 'role', {
        get() { return 'admin'; },
        set(v) { user.actualRole = v; },
        configurable: true,
        enumerable: true
      });
    }

    // Attach granted admin modules so routes/UI can gate by module.
    // Superadmin gets all modules implicitly; admins get only what's granted.
    if (user.actualRole === 'superadmin') {
      user.modules = ALL_MODULES;
    } else if (user.actualRole === 'admin') {
      const [perms] = await pool.query('SELECT module FROM admin_permissions WHERE user_id = ?', [user.id]);
      user.modules = (perms || []).map(r => r.module);
    } else {
      user.modules = [];
    }

    req.user = user;
    next();
  } catch (err) {
    if (pool.isDbConnectionError && pool.isDbConnectionError(err)) {
      if (expectsJson) {
        return res.status(503).json({
          error: 'Database service is temporarily unavailable. Please try again in a moment.',
          code: 'DATABASE_UNAVAILABLE'
        });
      }
      return res.status(503).send('Database service unavailable');
    }
    if (expectsJson) {
      if (err.message === 'ALLOWED_ID_REMOVED') {
        return res.status(403).json({ error: 'Your ID is no longer authorized. Please contact your admin.' });
      }
      if (err.message === 'USER_NOT_FOUND') {
        return res.status(403).json({ error: 'User not found' });
      }
      if (err.message === 'USER_INACTIVE') {
        return res.status(403).json({ error: 'Account is inactive' });
      }
      return res.status(403).json({ error: 'Invalid or expired token' });
    }
    return res.redirect('/login');
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }

    const actualRole = req.user.actualRole || req.user.role;
    const userRole = req.user.role;

    let isAllowed = roles.includes(userRole);

    // If route strictly requires 'superadmin' but not 'admin'
    if (roles.includes('superadmin') && !roles.includes('admin')) {
      isAllowed = (actualRole === 'superadmin');
    }

    if (!isAllowed) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }
    next();
  };
}

// Gate a route by admin module. Superadmin always passes; an 'admin' passes only
// if the module was granted to them; everyone else is denied. Must read actualRole
// because superadmin masquerades as 'admin' via the role getter above.
function requirePermission(module) {
  return async (req, res, next) => {
    const actualRole = req.user?.actualRole || req.user?.role;
    if (actualRole === 'superadmin') return next();
    if (actualRole !== 'admin') {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }
    // Prefer the modules already attached at auth time; fall back to a query.
    if (Array.isArray(req.user.modules)) {
      if (req.user.modules.includes(module)) return next();
      return res.status(403).json({ error: 'You do not have access to this module' });
    }
    try {
      const [r] = await pool.query(
        'SELECT 1 FROM admin_permissions WHERE user_id = ? AND module = ?',
        [req.user.id, module]
      );
      if (!r || r.length === 0) {
        return res.status(403).json({ error: 'You do not have access to this module' });
      }
      next();
    } catch (err) {
      if (pool.isDbConnectionError && pool.isDbConnectionError(err)) {
        return res.status(503).json({
          error: 'Database service is temporarily unavailable.',
          code: 'DATABASE_UNAVAILABLE'
        });
      }
      console.error('[Auth] requirePermission error:', err);
      res.status(500).json({ error: 'Permission check failed' });
    }
  };
}

async function optionalAuth(req, res, next) {
  const authHeader = req.headers['authorization'];
  const bearerToken = (authHeader && authHeader.startsWith('Bearer ')) ? authHeader.split(' ')[1] : null;
  const token = req.cookies?.token || bearerToken;
  if (token) {
    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      await ensureTokenVersionColumn();
      const [rows] = await pool.query(
        'SELECT id, role, department, is_active, COALESCE(token_version, 1) AS token_version FROM users WHERE id = ?',
        [decoded.id]
      );
      if (rows && rows[0] && rows[0].is_active && (decoded.tv === undefined || Number(decoded.tv) === Number(rows[0].token_version))) {
        req.user = rows[0];
      }
    } catch (e) {
      // Token invalid or DB unavailable, continue without user
    }
  }
  next();
}

module.exports = { authenticateToken, requireRole, requirePermission, optionalAuth, ensureTokenVersionColumn, ALL_MODULES };
