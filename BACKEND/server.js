const express = require('express');
const path = require('path');
const cookieParser = require('cookie-parser');
const cors = require('cors');
const helmet = require('helmet');
const hpp = require('hpp');
const morgan = require('morgan');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = rateLimit;
require('dotenv').config();

const { firewall, getFirewallStats, trackError } = require('./middleware/firewall');
const gzipMiddleware = require('./middleware/compression');
const { logSecurityEvent } = require('./services/auditLogger');
const { getClientIp, isLocalIP } = require('./utils/clientIp');
const { FRONTEND_DIR, getUploadRoot } = require('./utils/uploadPaths');
const { MAX_VIDEO_MB } = require('./middleware/upload');

const app = express();
app.disable('x-powered-by');
const PORT = process.env.PORT || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// ─────────────────────────────────────────────────────────────
//  PRODUCTION CONFIG VALIDATION (fail fast on insecure secrets)
// ─────────────────────────────────────────────────────────────
if (IS_PROD) {
  const jwtSecret = String(process.env.JWT_SECRET || '');
  const weakSecret =
    jwtSecret.length < 32 ||
    /replace_with|change_this|your_secret|default_secret/i.test(jwtSecret);
  if (weakSecret) {
    console.error('❌ [SECURITY] FATAL: JWT_SECRET must be at least 32 random characters in production.');
    process.exit(1);
  }
}

// ─────────────────────────────────────────────────────────────
//  TRUST PROXY (needed behind Caddy / Nginx / Cloudflare)
// ─────────────────────────────────────────────────────────────
const trustProxyRaw = process.env.TRUST_PROXY_HOPS;
const trustProxySetting = trustProxyRaw
  ? (/^\d+$/.test(trustProxyRaw) ? parseInt(trustProxyRaw, 10) : trustProxyRaw)
  : 'loopback';
app.set('trust proxy', trustProxySetting);

// ─────────────────────────────────────────────────────────────
//  APPLICATION FIREWALL (runs first — blocks bad actors early)
// ─────────────────────────────────────────────────────────────
app.use(firewall);

// ─────────────────────────────────────────────────────────────
//  FORCE HTTPS IN PRODUCTION
// ─────────────────────────────────────────────────────────────
if (IS_PROD) {
  app.use((req, res, next) => {
    const proto = req.headers['x-forwarded-proto'] || (req.secure ? 'https' : 'http');
    if (proto !== 'https') {
      return res.redirect(301, `https://${req.headers.host}${req.url}`);
    }
    next();
  });
}

// ─────────────────────────────────────────────────────────────
//  PERMISSIONS POLICY HEADER
// ─────────────────────────────────────────────────────────────
app.use((req, res, next) => {
  res.setHeader(
    'Permissions-Policy',
    'geolocation=(), microphone=(), camera=(), payment=(), usb=()'
  );
  next();
});

// ─────────────────────────────────────────────────────────────
//  SECURITY HEADERS (Helmet) — hardened
// ─────────────────────────────────────────────────────────────
app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'self'",
          "'unsafe-inline'",
          'https://cdnjs.cloudflare.com',
          'https://cdn.jsdelivr.net',
          'https://cdn.sheetjs.com',
        ],
        scriptSrcAttr: ["'unsafe-inline'"], // required: app.js uses onclick="..." handlers
        styleSrc: [
          "'self'",
          "'unsafe-inline'",
          'https://fonts.googleapis.com',
          'https://cdnjs.cloudflare.com',
        ],
        fontSrc: [
          "'self'",
          'data:',
          'https://fonts.gstatic.com',
          'https://cdnjs.cloudflare.com',
        ],
        imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
        mediaSrc: ["'self'", 'data:', 'blob:', 'https:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        // Allow embedding schedule links from Google, Canva, and Microsoft only.
        frameSrc: [
          "'self'",
          'https://docs.google.com',
          'https://sheets.google.com',
          'https://calendar.google.com',
          'https://drive.google.com',
          'https://www.canva.com',
          'https://canva.com',
          'https://onedrive.live.com',
          'https://1drv.ms',
          'https://view.office.com',
          'https://embed.office.com',
          'https://sway.office.com',
          'https://www.office.com',
          'https://office.com',
          'https://sway.cloud.microsoft',
          'https://www.sway.cloud.microsoft',
        ],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        upgradeInsecureRequests: IS_PROD ? [] : null,
      },
    },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    crossOriginOpenerPolicy: { policy: 'same-origin' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    hsts: IS_PROD
      ? { maxAge: 31536000, includeSubDomains: true, preload: true }
      : false,
  })
);

// ─────────────────────────────────────────────────────────────
//  CORS — whitelist in production, warn if not configured
// ─────────────────────────────────────────────────────────────
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

app.use(
  cors({
    origin: (origin, cb) => {
      // Same-origin / curl / server-to-server
      if (!origin) return cb(null, true);
      if (!IS_PROD) return cb(null, true);
      // In production: REQUIRE configured origins
      if (ALLOWED_ORIGINS.length === 0) {
        console.error('[SECURITY] ALLOWED_ORIGINS not configured — blocking cross-origin request from:', origin);
        return cb(new Error('Not allowed by CORS'));
      }
      if (ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
      return cb(new Error('Not allowed by CORS'));
    },
    credentials: true,
  })
);

// ─────────────────────────────────────────────────────────────
//  COMPRESSION (gzip for text, JS, CSS, JSON; skips SSE/videos)
// ─────────────────────────────────────────────────────────────
app.use(gzipMiddleware);

// ─────────────────────────────────────────────────────────────
//  BODY PARSERS (tight limits)
// ─────────────────────────────────────────────────────────────
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(cookieParser());

// ─────────────────────────────────────────────────────────────
//  HTTP PARAMETER POLLUTION GUARD
// ─────────────────────────────────────────────────────────────
app.use(hpp());

// ─────────────────────────────────────────────────────────────
//  REQUEST LOGGING (Morgan)
// ─────────────────────────────────────────────────────────────
// In production: log concise request info. In dev: colored output.
app.use(morgan(IS_PROD ? 'combined' : 'dev', {
  skip: (req) => {
    // Skip logging for static assets in production to reduce noise
    return IS_PROD && !req.path.startsWith('/api');
  }
}));

// ─────────────────────────────────────────────────────────────
//  CSRF PROTECTION (Origin / Referer check — no extra package)
//  Blocks cross-site POST/PATCH/DELETE from foreign origins
// ─────────────────────────────────────────────────────────────
app.use((req, res, next) => {
  // Only check state-changing API requests
  if (!req.path.startsWith('/api')) return next();
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();

  const origin = req.headers['origin'];
  const referer = req.headers['referer'];
  const host = req.headers['host'];

  // If no origin AND no referer, allow (same-origin requests in some browsers omit both)
  if (!origin && !referer) return next();

  // Build the expected origin from the host header
  const proto = req.protocol || 'http';
  const expectedOrigin = `${proto}://${host}`;

  // Check origin header first (most reliable)
  if (origin) {
    if (origin === expectedOrigin || origin === `http://${host}` || origin === `https://${host}`) {
      return next();
    }
    // In dev, also allow localhost variants
    if (!IS_PROD && (origin.includes('localhost') || origin.includes('127.0.0.1'))) {
      return next();
    }
    logSecurityEvent({ eventType: 'csrf_mismatch', severity: 'warning', ip: req.ip, path: req.path, details: { origin, expectedOrigin }, userAgent: req.headers['user-agent'] });
    return res.status(403).json({ error: 'Request blocked: origin mismatch (CSRF protection)' });
  }

  // Fallback: check referer
  if (referer) {
    try {
      const refererUrl = new URL(referer);
      const refererOrigin = refererUrl.origin;
      if (refererOrigin === expectedOrigin || refererOrigin === `http://${host}` || refererOrigin === `https://${host}`) {
        return next();
      }
      if (!IS_PROD && (refererOrigin.includes('localhost') || refererOrigin.includes('127.0.0.1'))) {
        return next();
      }
    } catch (e) {
      // Malformed referer — block it
    }
    return res.status(403).json({ error: 'Request blocked: referer mismatch (CSRF protection)' });
  }

  next();
});

// ─────────────────────────────────────────────────────────────
//  BASIC WAF — block suspicious payloads
// ─────────────────────────────────────────────────────────────
const WAF_PATTERNS = [
  /<script\b/i,
  /<(?:svg|iframe|object|embed)\b/i,
  /<[a-z][^>]*\bon\w+\s*=/i,    // quoted or unquoted HTML event handlers
  /javascript:\s*[^\s]/i,
  /on\w+\s*=\s*["'][^"']*["']/i, // inline event handlers in body
  /\bunion\s+select\b/i,
  /\bselect\s+.*\s+from\s+information_schema\b/i,
  /\bor\s+1\s*=\s*1\b/i,
  /\.\.(?:\/|\\)/,              // path traversal
];
function wafScan(value) {
  if (typeof value !== 'string') return false;
  return WAF_PATTERNS.some((re) => re.test(value));
}
function wafWalk(obj, depth = 0) {
  if (depth > 6 || obj == null) return false;
  if (typeof obj === 'string') return wafScan(obj);
  if (typeof obj !== 'object') return false;
  for (const k of Object.keys(obj)) {
    if (wafWalk(obj[k], depth + 1)) return true;
  }
  return false;
}
app.use((req, res, next) => {
  // Only scan API write requests — skip static / GETs for perf
  if (!req.path.startsWith('/api')) return next();
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  // Skip multipart uploads (binary) — multer handles validation separately
  const ct = req.headers['content-type'] || '';
  if (ct.startsWith('multipart/')) return next();
  // Honeypot bot protection: bots auto-fill hidden input traps
  const clientIp = getClientIp(req);
  if (req.body && typeof req.body === 'object') {
    if (req.body._hp_trap || req.body.hp_website || req.body._bot_check) {
      console.warn(`[BOT PROTECTION] Blocked automated bot trap on ${req.path} from IP: ${clientIp}`);
      trackError(clientIp);
      logSecurityEvent({ eventType: 'bot_trap_triggered', severity: 'medium', ip: clientIp, path: req.path, details: 'Honeypot field filled', userAgent: req.headers['user-agent'] });
      return res.status(400).json({ error: 'Automated submission rejected' });
    }
  }

  if (wafWalk(req.body) || wafWalk(req.query)) {
    trackError(clientIp);
    logSecurityEvent({ eventType: 'waf_blocked_payload', severity: 'high', ip: clientIp, path: req.path, details: 'WAF signature match', userAgent: req.headers['user-agent'] });
    return res.status(400).json({ error: 'Request blocked by security filter' });
  }
  next();
});

// ─────────────────────────────────────────────────────────────
//  RATE LIMITING (Campus-NAT Safe: user-scoped when authenticated)
// ─────────────────────────────────────────────────────────────
const ALLOWED_IP_SET = new Set(
  String(process.env.ALLOWED_IPS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
);

function getRateLimitUserId(req) {
  if (req._rateLimitUserId !== undefined) return req._rateLimitUserId;
  let userId = null;
  const authHeader = req.headers['authorization'];
  const bearer = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const token = bearer || req.cookies?.token || null;
  if (token && process.env.JWT_SECRET) {
    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      if (decoded && decoded.id) userId = String(decoded.id);
    } catch (_) {}
  }
  req._rateLimitUserId = userId;
  return userId;
}

function ipKey(req) {
  return ipKeyGenerator(getClientIp(req));
}

function userOrIpKey(req) {
  const uid = getRateLimitUserId(req);
  return uid ? `u:${uid}` : `ip:${ipKey(req)}`;
}

// Skip rate limiting for localhost, dev tunnels, and whitelisted QA tester IPs
const skipLocalhost = (req) => {
  const ip = getClientIp(req);
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').toLowerCase();
  return (
    isLocalIP(ip) ||
    (!IS_PROD && host.includes('.devtunnels.ms')) ||
    ALLOWED_IP_SET.has(ip)
  );
};

// Global API limiter — per-user when logged in (400/15m), generous NAT pool when unauthenticated (1500/15m)
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: (req) => (getRateLimitUserId(req) ? 400 : 1500),
  keyGenerator: userOrIpKey,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: skipLocalhost,
  message: { error: 'Too many requests — please slow down.' },
});
app.use('/api/', apiLimiter);

// Per-account+IP auth limiter — stops brute force on one account without locking out campus Wi-Fi
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyGenerator: (req) => {
    const rawId = req.body?.email || req.body?.student_number || '';
    const acct = String(rawId).trim().toLowerCase().slice(0, 120);
    return acct ? `${ipKey(req)}:${acct}` : ipKey(req);
  },
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  skip: skipLocalhost,
  message: { error: 'Too many login attempts for this account — try again in 15 minutes.' },
});
// High IP-level ceiling only to catch distributed password spraying across many accounts
const authIpBurstLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 150,
  keyGenerator: ipKey,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  skip: skipLocalhost,
  message: { error: 'Too many failed authentication attempts from this network — try again in 15 minutes.' },
});
app.use('/api/auth/login', authLimiter, authIpBurstLimiter);
app.use('/api/auth/register', authLimiter, authIpBurstLimiter);
app.use('/api/auth/verify-email', authLimiter, authIpBurstLimiter);
app.use('/api/auth/forgot-password', authLimiter, authIpBurstLimiter);
app.use('/api/auth/reset-password', authLimiter, authIpBurstLimiter);
app.use('/api/auth/change-password', authLimiter, authIpBurstLimiter);
app.use('/api/auth/resend-verification', authLimiter, authIpBurstLimiter);

const guestLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  keyGenerator: ipKey,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: skipLocalhost,
  message: { error: 'Too many guest session requests — try again in 15 minutes.' },
});
app.use('/api/auth/guest-login', guestLoginLimiter);

const walkInTicketLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 15,
  keyGenerator: userOrIpKey,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: skipLocalhost,
  message: { error: 'Walk-in queue ticket limit reached. Please wait before requesting another ticket.' },
});
app.use('/api/queueing/tickets', (req, res, next) => {
  if (req.method === 'POST') return walkInTicketLimiter(req, res, next);
  next();
});

// Upload limiters — keyed per authenticated user
const uploadLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 15,
  keyGenerator: userOrIpKey,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: skipLocalhost,
  message: { error: 'Upload limit reached. Please wait a few minutes before uploading again.' },
});
const docUploadLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 300,
  keyGenerator: userOrIpKey,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: skipLocalhost,
  message: { error: 'Document upload rate limit reached. Please try again in a few minutes.' },
});
// Attach upload limiter only to known upload paths
app.use((req, res, next) => {
  if (req.method !== 'POST' && req.method !== 'PATCH') return next();
  const p = req.path;
  if (p === '/api/documents' || p.startsWith('/api/documents/')) {
    return docUploadLimiter(req, res, next);
  }
  const isUpload =
    p.endsWith('/upload') ||
    p === '/api/auth/me/avatar' ||
    p === '/api/lost-found' ||
    p === '/api/announcements' ||
    p === '/api/events';
  if (isUpload) return uploadLimiter(req, res, next);
  next();
});

// ─────────────────────────────────────────────────────────────
//  STATIC FILES & UPLOADS (directory listing disabled)
// ─────────────────────────────────────────────────────────────
const INLINE_SAFE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.mp4', '.webm', '.mov', '.m4v', '.ogv', '.mkv', '.mpeg', '.pdf']);
function applyUploadHeaders(res, filePath) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const ext = path.extname(String(filePath || '')).toLowerCase();
  res.setHeader('Content-Disposition', INLINE_SAFE_EXTS.has(ext) ? 'inline' : 'attachment');
}

const uploadStaticOptions = {
  maxAge: IS_PROD ? '7d' : 0,
  dotfiles: 'deny',
  index: false,
  setHeaders: (res, filePath) => {
    applyUploadHeaders(res, filePath);
  },
};
if ((process.env.UPLOAD_DIR || '').trim()) {
  app.use('/uploads', express.static(getUploadRoot(), uploadStaticOptions));
}

app.use(
  express.static(FRONTEND_DIR, {
    maxAge: IS_PROD ? '7d' : 0,
    dotfiles: 'deny',           // block .env, .git, etc.
    index: false,               // disable directory index/listing
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('sw.js')) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      } else if (
        filePath.endsWith('index.html') ||
        filePath.endsWith('manifest.json') ||
        filePath.endsWith('robots.txt') ||
        filePath.endsWith('sitemap.xml') ||
        filePath.endsWith('.js') ||
        filePath.endsWith('.css')
      ) {
        // Allow conditional ETag/304 caching so 1.5MB app bundle isn't re-downloaded every visit
        res.setHeader('Cache-Control', 'no-cache, must-revalidate');
      }
      // Prevent MIME-type sniffing on uploads
      if (filePath.includes('uploads')) {
        applyUploadHeaders(res, filePath);
      }
    },
  })
);

// ─────────────────────────────────────────────────────────────
//  API ROUTES
// ─────────────────────────────────────────────────────────────
app.get('/api/health', async (req, res) => {
  const pool = require('./config/database');
  const dbStatus = typeof pool.checkDbHealth === 'function'
    ? await pool.checkDbHealth()
    : { healthy: true };
  const isHealthy = Boolean(dbStatus.healthy);
  res.status(isHealthy ? 200 : 503).json({
    status: isHealthy ? 'healthy' : 'degraded',
    uptime: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
    database: dbStatus,
  });
});

app.get('/api/system-settings', async (req, res) => {
  const pool = require('./config/database');
  try {
    const [rows] = await pool.query('SELECT `key`, `value` FROM system_settings');
    const settings = {};
    rows.forEach(row => {
      settings[row.key] = row.value;
    });
    res.json(settings);
  } catch (err) {
    console.error('Fetch system settings error:', err);
    res.status(500).json({ error: 'Failed to fetch system settings' });
  }
});

app.get('/api/programs', async (req, res) => {
  const pool = require('./config/database');
  try {
    const [rows] = await pool.query('SELECT id, code, name, is_active FROM academic_programs WHERE is_active = true ORDER BY code ASC');
    res.json(rows || []);
  } catch (err) {
    console.error('Fetch programs error:', err);
    res.status(500).json({ error: 'Failed to fetch academic programs' });
  }
});

app.use('/api/auth', require('./routes/auth'));
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api', require('./services/realtime').realtimeMutationMiddleware);

// ── TEST EMAIL ENDPOINT (Restricted to authenticated admin in development only) ─
if (!IS_PROD) {
  const { authenticateToken, requireRole } = require('./middleware/auth');
  app.get('/api/test-email', authenticateToken, requireRole('admin'), async (req, res) => {
    const { sendVerificationEmail } = require('./services/email');
    const testEmail = req.query.email || req.user.email;
    try {
      console.log(`[Test] Admin ${req.user.email} triggered test email to ${testEmail}...`);
      await sendVerificationEmail(testEmail, 'Test User', 'test-token-123');
      res.json({ success: true, message: `Test email sent to ${testEmail}. Check server logs.` });
    } catch (err) {
      console.error('[Test] Email test failed:', err.message);
      res.status(500).json({ error: 'Email test failed', message: 'Could not deliver test email.' });
    }
  });
}
app.use('/api/announcements', require('./routes/announcements'));
app.use('/api/events', require('./routes/events'));
app.use('/api/lost-found', require('./routes/lostfound'));
app.use('/api/feedback', require('./routes/feedback'));
app.use('/api/schedules', require('./routes/schedules'));
app.use('/api/loading', require('./routes/loading'));
app.use('/api/chatbot', require('./routes/chatbot'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/documents', require('./routes/documents'));
app.use('/api/faculty-schedules', require('./routes/facultySchedules'));
app.use('/api/faculty', require('./routes/faculty'));
app.use('/api/section-schedules', require('./routes/sectionSchedules'));
app.use('/api/pages', require('./routes/pages'));
app.use('/api/queueing', require('./routes/queueing'));
app.get('/api/realtime/stream', require('./services/realtime').sseHandler);

app.get('/queue-display/:officeCode', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'FRONT END', 'queue-display.html'));
});
app.get('/queue-monitor/:officeCode', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'FRONT END', 'queue-monitor.html'));
});
app.get('/queue-walk-in', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'FRONT END', 'queue-walk-in.html'));
});

// API 404 — any /api/* route that wasn't matched returns JSON (never HTML)
app.use('/api', (req, res) => {
  res.status(404).json({ error: `API route not found: ${req.method} ${req.path}` });
});

// SPA fallback — serve index.html for all non-API routes
app.use((req, res) => {
  res.sendFile(path.join(__dirname, '..', 'FRONT END', 'index.html'));
});

// ─────────────────────────────────────────────────────────────
//  ERROR HANDLER (production-safe logging & resilience)
// ─────────────────────────────────────────────────────────────
app.use((err, req, res, next) => {
  const pool = require('./config/database');

  if (err.code === 'LIMIT_FILE_SIZE') {
    const url = String(req.originalUrl || '');
    const isDoc = url.startsWith('/api/documents');
    const isPostMedia =
      url.startsWith('/api/announcements') ||
      url.startsWith('/api/pages') ||
      url.startsWith('/api/events') ||
      url.startsWith('/api/feedback') ||
      url.startsWith('/api/lostfound');
    const maxDocMb = Math.max(10, parseInt(process.env.MAX_DOCUMENT_MB || '100', 10) || 100);
    const maxLabel = isDoc ? `${maxDocMb}MB` : (isPostMedia ? `${MAX_VIDEO_MB}MB` : '10MB');
    return res.status(413).json({ error: `File too large. Maximum allowed size is ${maxLabel}.` });
  }
  if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
    return res.status(400).json({ error: `Too many files uploaded. Maximum is 20 images plus videos up to ${MAX_VIDEO_MB}MB per post.` });
  }
  if (
    err.message &&
    (err.message.includes('Only image') ||
      err.message.includes('Only video') ||
      err.message.includes('File type not allowed') ||
      err.message.includes('Only CSV files') ||
      err.message.includes('Unrecognized file type'))
  ) {
    return res.status(400).json({ error: err.message });
  }
  if (err.message === 'Not allowed by CORS') {
    return res.status(403).json({ error: 'CORS policy blocked this request.' });
  }

  // Database connectivity & network failures
  if (pool.isDbConnectionError && pool.isDbConnectionError(err)) {
    console.error(`[DATABASE UNAVAILABLE] ${req.method} ${req.path} — ${err.message}`);
    return res.status(503).json({
      error: 'Database service is temporarily unavailable. Please verify the MySQL database server is running.',
      code: 'DATABASE_UNAVAILABLE',
    });
  }

  // In production: log minimal info. In dev: log full stack.
  if (IS_PROD) {
    console.error(`[ERROR] ${req.method} ${req.path} — ${err.message}`);
  } else {
    console.error(err.stack);
  }
  res.status(500).json({ error: 'Something went wrong!' });
});

const server = app.listen(PORT, () => {
  console.log(`PUPSJ HUB Server running on http://localhost:${PORT}`);
  console.log(`   Mode: ${IS_PROD ? 'PRODUCTION' : 'development'}`);
  if (IS_PROD && ALLOWED_ORIGINS.length === 0) {
    console.warn('⚠️  WARNING: ALLOWED_ORIGINS is not set. Configure it in .env for CORS security.');
  }
  if (IS_PROD) {
    (async () => {
      try {
        const bcrypt = require('bcryptjs');
        const pool = require('./config/database');
        const [rows] = await pool.query(
          "SELECT email, password_hash FROM users WHERE email IN ('admin@pupsj.edu.ph', 'superadmin@pupsj.edu.ph') AND is_active = true"
        );
        for (const r of rows || []) {
          if (r.password_hash && await bcrypt.compare('admin123', r.password_hash)) {
            console.error(`❌ [SECURITY] Default password 'admin123' is still active for ${r.email}!`);
            if (process.env.ALLOW_DEFAULT_ADMIN !== 'true') {
              console.error('❌ [SECURITY] Refusing to run in production with default admin password. Update the password or set ALLOW_DEFAULT_ADMIN=true temporarily.');
              process.exit(1);
            }
          }
        }
      } catch (_) {}
    })();
  }
});
server.requestTimeout = 30 * 60 * 1000;
server.headersTimeout = 65000;

module.exports = app;
