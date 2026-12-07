/**
 * Shared allowlist validation for embedded schedule URLs (Google, Canva, Microsoft).
 */

const EMBED_HOST_ALLOWLIST = [
  /^(docs|sheets|calendar|drive)\.google\.com$/i,
  /^(www\.)?canva\.com$/i,
  /^onedrive\.live\.com$/i,
  /^(view|embed|sway)\.office\.com$/i,
  /^1drv\.ms$/i,
  /^(www\.)?office\.com$/i,
  /^(www\.)?sway\.cloud\.microsoft$/i,
];

function isAllowedEmbedUrl(raw) {
  if (!raw) return true;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && EMBED_HOST_ALLOWLIST.some((rx) => rx.test(u.hostname));
  } catch (_) {
    return false;
  }
}

/**
 * Strict SSRF-safe validation for Google Sheets CSV export fetches.
 */
function resolveSafeGoogleSheetCsvUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch (_) {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (!/^(docs|sheets)\.google\.com$/i.test(parsed.hostname)) return null;
  if (!parsed.pathname.startsWith('/spreadsheets/')) return null;

  const idMatch = parsed.pathname.match(/^\/spreadsheets\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]+)/);
  if (!idMatch) return null;

  const gid = parsed.searchParams.get('gid');
  const gidQuery = gid && /^\d+$/.test(gid) ? `&gid=${gid}` : '';
  return `https://docs.google.com/spreadsheets/d/${idMatch[1]}/export?format=csv${gidQuery}`;
}

module.exports = {
  isAllowedEmbedUrl,
  resolveSafeGoogleSheetCsvUrl,
};
