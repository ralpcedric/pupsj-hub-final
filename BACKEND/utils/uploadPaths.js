const path = require('path');

const FRONTEND_DIR = path.resolve(__dirname, '..', '..', 'FRONT END');
const DEFAULT_UPLOAD_ROOT = path.join(FRONTEND_DIR, 'uploads');

function getUploadRoot() {
  const custom = (process.env.UPLOAD_DIR || '').trim();
  return custom ? path.resolve(custom) : DEFAULT_UPLOAD_ROOT;
}

function getUploadSubdir(subfolder) {
  return path.join(getUploadRoot(), subfolder);
}

/**
 * Resolves a stored `/uploads/...` URL to a local filesystem path under UPLOAD_DIR.
 * Returns null if invalid or escaping the upload root.
 */
function resolveUploadDiskPath(imageUrl) {
  if (!imageUrl) return null;
  let clean = String(imageUrl).trim().replace(/\\/g, '/');
  if (clean.startsWith('/uploads/')) clean = clean.slice('/uploads/'.length);
  else if (clean.startsWith('uploads/')) clean = clean.slice('uploads/'.length);
  else if (clean.startsWith('FRONT END/uploads/')) clean = clean.slice('FRONT END/uploads/'.length);
  else if (clean.startsWith('public/uploads/')) clean = clean.slice('public/uploads/'.length);
  else clean = clean.replace(/^\/+/, '');

  if (!clean) return null;
  const root = getUploadRoot();
  const resolved = path.resolve(root, clean);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    return null;
  }
  return resolved;
}

module.exports = {
  FRONTEND_DIR,
  DEFAULT_UPLOAD_ROOT,
  getUploadRoot,
  getUploadSubdir,
  resolveUploadDiskPath,
};
