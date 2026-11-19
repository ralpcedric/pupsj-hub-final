/**
 * PUPSJ HUB — Security Audit Logging Service
 * Automatically provisions security_audit_logs table and captures
 * security incidents, WAF triggers, bot traps, and failed auth attempts.
 */

const pool = require('../config/database');
const { v4: uuidv4 } = require('uuid');

// ── Auto-provision: create table + indexes ──────────────────────────────────
pool.query(`
  CREATE TABLE IF NOT EXISTS security_audit_logs (
    id         CHAR(36)     PRIMARY KEY,
    event_type VARCHAR(50)  NOT NULL,
    severity   VARCHAR(20)  DEFAULT 'warning',
    ip_address VARCHAR(45)  NOT NULL,
    path       VARCHAR(255) NULL,
    details    TEXT         NULL,
    user_id    CHAR(36)     NULL,
    user_agent VARCHAR(255) NULL,
    created_at DATETIME     DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_audit_created (created_at DESC),
    INDEX idx_audit_ip (ip_address),
    INDEX idx_audit_type (event_type)
  )
`).catch((err) => {
  // Silent catch during startup if MySQL is temporarily offline; auto-reconnect handles it
  if (err.code !== 'ECONNREFUSED') {
    console.warn('[auditLogger] Provision notice:', err.message);
  }
});

/**
 * Log a security event safely in the background
 */
async function logSecurityEvent({
  eventType = 'security_alert',
  severity = 'warning',
  ip = '127.0.0.1',
  path = null,
  details = null,
  userId = null,
  userAgent = null,
}) {
  try {
    const detailString = typeof details === 'object' ? JSON.stringify(details) : String(details || '');
    const cleanUa = userAgent ? String(userAgent).substring(0, 255) : null;
    const cleanPath = path ? String(path).substring(0, 255) : null;

    await pool.query(
      `INSERT INTO security_audit_logs 
        (id, event_type, severity, ip_address, path, details, user_id, user_agent)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [uuidv4(), eventType, severity, ip, cleanPath, detailString, userId, cleanUa]
    );
  } catch (err) {
    // Non-blocking: failure to log security event never crashes main request
    console.error('[auditLogger] Failed to write security audit log:', err.message);
  }
}

/**
 * Fetch recent audit logs with pagination and optional filter
 */
async function getAuditLogs({ limit = 50, page = 1, eventType = null } = {}) {
  const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);
  const safeOffset = (Math.max(parseInt(page, 10) || 1, 1) - 1) * safeLimit;

  let query = 'SELECT * FROM security_audit_logs';
  const params = [];

  if (eventType && typeof eventType === 'string' && eventType !== 'all') {
    query += ' WHERE event_type = ?';
    params.push(eventType);
  }

  query += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
  params.push(safeLimit, safeOffset);

  const [rows] = await pool.query(query, params);
  const [[countRow]] = await pool.query(
    'SELECT COUNT(*) as total FROM security_audit_logs' + (eventType && eventType !== 'all' ? ' WHERE event_type = ?' : ''),
    eventType && eventType !== 'all' ? [eventType] : []
  );

  return {
    logs: rows || [],
    total: countRow ? countRow.total : 0,
    page: parseInt(page, 10) || 1,
    limit: safeLimit,
  };
}

/**
 * Get aggregate statistics of security events (e.g. past 24 hours, past 7 days)
 */
async function getSecurityStats() {
  const [summaryRows] = await pool.query(`
    SELECT event_type, COUNT(*) as count 
    FROM security_audit_logs 
    WHERE created_at >= NOW() - INTERVAL 7 DAY 
    GROUP BY event_type
  `);

  const [recentCountRow] = await pool.query(`
    SELECT COUNT(*) as total_past_24h 
    FROM security_audit_logs 
    WHERE created_at >= NOW() - INTERVAL 24 HOUR
  `);

  const [topIps] = await pool.query(`
    SELECT ip_address, COUNT(*) as incident_count 
    FROM security_audit_logs 
    WHERE created_at >= NOW() - INTERVAL 7 DAY 
    GROUP BY ip_address 
    ORDER BY incident_count DESC 
    LIMIT 5
  `);

  return {
    eventsByType: summaryRows || [],
    totalPast24h: recentCountRow[0]?.total_past_24h || 0,
    topOffendingIps: topIps || [],
  };
}

module.exports = {
  logSecurityEvent,
  getAuditLogs,
  getSecurityStats,
};
