const AI_SIDECAR_URL = (process.env.AI_SIDECAR_URL || 'http://127.0.0.1:8001').replace(/\/+$/, '');

function getSidecarHeaders(extra = {}) {
  const headers = { 'Content-Type': 'application/json', ...extra };
  const token = (process.env.AI_SIDECAR_TOKEN || '').trim();
  if (token) {
    headers['X-Sidecar-Token'] = token;
  }
  return headers;
}

module.exports = {
  AI_SIDECAR_URL,
  getSidecarHeaders,
};
