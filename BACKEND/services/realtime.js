const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const pool = require('../config/database');

// Connected SSE clients: id -> { id, res, userId, role, department, channels, heartbeat }
const clients = new Map();

const PUBLIC_CHANNELS = new Set(['queueing']);
const AUTH_DEFAULT_CHANNELS = new Set([
  'all',
  'queueing',
  'announcements',
  'events',
  'lostfound',
  'documents',
  'schedules',
  'loading',
  'faculty_status',
  'notifications',
]);

async function resolveOptionalUser(req) {
  const authHeader = req.headers['authorization'];
  const bearerToken =
    authHeader && authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1] : null;
  const token = bearerToken || req.query?.token || req.query?.auth_token || req.cookies?.token;
  if (!token) return null;

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const [rows] = await pool.query(
      'SELECT id, role, department, is_active FROM users WHERE id = ?',
      [decoded.id]
    );
    if (!rows || !rows[0] || !rows[0].is_active) return null;
    return rows[0];
  } catch {
    return null;
  }
}

function parseChannels(raw, isAuthenticated) {
  const requested = String(raw || '')
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter(Boolean);

  if (!isAuthenticated) {
    // Unauthenticated kiosk/monitor/walk-in pages may only subscribe to public queueing updates
    const allowed = requested.filter(c => PUBLIC_CHANNELS.has(c));
    return new Set(allowed.length > 0 ? allowed : ['queueing']);
  }

  if (requested.length === 0 || requested.includes('all')) {
    return new Set(AUTH_DEFAULT_CHANNELS);
  }
  return new Set(requested);
}

async function sseHandler(req, res) {
  const user = await resolveOptionalUser(req);
  const channels = parseChannels(req.query?.channels, Boolean(user));
  const clientId = uuidv4();

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  // Advise client to retry after 2s on transient disconnect
  res.write('retry: 2000\n');
  res.write(
    `event: connected\ndata: ${JSON.stringify({
      ok: true,
      authenticated: Boolean(user),
      channels: Array.from(channels),
      ts: Date.now(),
    })}\n\n`
  );

  const heartbeat = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      cleanup();
    }
  }, 25000);
  if (typeof heartbeat.unref === 'function') heartbeat.unref();

  const client = {
    id: clientId,
    res,
    userId: user ? String(user.id) : null,
    role: user ? user.role : 'public',
    department: user ? user.department : null,
    channels,
    heartbeat,
  };
  clients.set(clientId, client);

  function cleanup() {
    clearInterval(heartbeat);
    clients.delete(clientId);
  }

  req.on('close', cleanup);
  req.on('error', cleanup);
  res.on('error', cleanup);
}

/**
 * Broadcast a lightweight realtime invalidation/update event to subscribed SSE clients.
 * @param {string} channel e.g. 'queueing', 'announcements', 'documents', 'notifications'
 * @param {object} [payload] optional metadata (action, id, officeId, targetUserIds, etc.)
 */
function broadcastRealtime(channel, payload = {}) {
  const ch = String(channel || '').trim().toLowerCase();
  if (!ch || clients.size === 0) return;

  const targetIds = Array.isArray(payload.targetUserIds) && payload.targetUserIds.length > 0
    ? new Set(payload.targetUserIds.map(String))
    : null;

  const wirePayload = { ...payload };
  delete wirePayload.targetUserIds;

  const frame = `event: update\ndata: ${JSON.stringify({
    channel: ch,
    ...wirePayload,
    ts: Date.now(),
  })}\n\n`;

  for (const [id, client] of clients.entries()) {
    if (!client.channels.has('all') && !client.channels.has(ch)) continue;
    if (targetIds) {
      if (!client.userId || !targetIds.has(client.userId)) continue;
    } else if (ch === 'notifications' && !client.userId) {
      // Never send notifications to unauthenticated public streams
      continue;
    }

    try {
      client.res.write(frame);
    } catch {
      clearInterval(client.heartbeat);
      clients.delete(id);
    }
  }
}

function getRealtimeStats() {
  return { connectedClients: clients.size };
}

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function resolveChannelForApiPath(urlPath) {
  const p = String(urlPath || '').split('?')[0];
  if (p.startsWith('/api/announcements')) return 'announcements';
  if (p.startsWith('/api/events')) return 'events';
  if (p.startsWith('/api/lost-found')) {
    if (p.endsWith('/describe-image')) return null;
    return 'lostfound';
  }
  if (p.startsWith('/api/documents')) {
    // Skip intermediate chunk frames; emit once upload completes or record changes
    if (p.endsWith('/chunk') || p.endsWith('/folder-summary-notify')) return null;
    return 'documents';
  }
  if (
    p.startsWith('/api/schedules') ||
    p.startsWith('/api/section-schedules') ||
    p.startsWith('/api/faculty-schedules')
  ) {
    return 'schedules';
  }
  if (p.startsWith('/api/loading')) {
    if (p.endsWith('/check-conflict')) return null;
    return 'loading';
  }
  if (p.startsWith('/api/faculty')) return 'faculty_status';
  return null;
}

function realtimeMutationMiddleware(req, res, next) {
  if (!MUTATION_METHODS.has(req.method)) return next();
  const channel = resolveChannelForApiPath(req.originalUrl || req.path);
  if (!channel) return next();

  res.on('finish', () => {
    if (res.statusCode >= 200 && res.statusCode < 300) {
      broadcastRealtime(channel, {
        method: req.method,
        path: String(req.originalUrl || req.path).split('?')[0],
      });
    }
  });
  next();
}

module.exports = {
  sseHandler,
  broadcastRealtime,
  getRealtimeStats,
  realtimeMutationMiddleware,
};
