const net = require('net');

function normalizeIp(raw) {
  let ip = String(raw || '').trim();
  if (!ip) return '';
  if (ip.includes(',')) ip = ip.split(',')[0].trim();
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  return ip;
}

function isLocalIP(ip) {
  const clean = normalizeIp(ip);
  return (
    !clean ||
    clean === '127.0.0.1' ||
    clean === '::1' ||
    clean === 'localhost' ||
    clean === '::' ||
    clean.startsWith('127.')
  );
}

function isTrustedProxyHop(remoteAddr) {
  const clean = normalizeIp(remoteAddr);
  if (isLocalIP(clean)) return true;
  // Private RFC1918 ranges (e.g. Docker/bridge proxy)
  if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(clean)) return true;
  return false;
}

/**
 * Resolves the real client IP safely behind Cloudflare + Caddy/Nginx.
 * Only honors CF-Connecting-IP when TRUST_CF_HEADER=true AND the direct socket hop is loopback/private.
 */
function getClientIp(req) {
  const trustCf = process.env.TRUST_CF_HEADER === 'true';
  const socketIp = req.socket?.remoteAddress || req.connection?.remoteAddress || '';
  if (trustCf && isTrustedProxyHop(socketIp)) {
    const cfIp = normalizeIp(req.headers?.['cf-connecting-ip']);
    if (cfIp && net.isIP(cfIp)) return cfIp;
  }
  return normalizeIp(req.ip || socketIp) || 'unknown';
}

module.exports = {
  normalizeIp,
  isLocalIP,
  getClientIp,
};
