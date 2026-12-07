/* ============================================
   PUPSJ HUB - Utility Functions & Theme Engine
   ============================================ */

/**
 * Escapes HTML strings to prevent XSS attacks in template literals.
 */
export function escHtml(str) {
  if (!str) return '';
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}
window.escHtml = escHtml;

/**
 * Relative time formatter (e.g. "5m ago", "2h ago", "3d ago", or localized date).
 */
export function timeAgo(dateStr) {
  if (!dateStr) return '';
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const d = Math.floor(hrs / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(dateStr).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
}

/**
 * Formats 24h time string (HH:MM) to 12h AM/PM string.
 */
export function formatTime(t) {
  if (!t) return '';
  const [h, m] = t.split(':');
  const hr = parseInt(h, 10);
  if (isNaN(hr)) return t;
  const ampm = hr >= 12 ? 'PM' : 'AM';
  const hour12 = hr % 12 || 12;
  return `${hour12}:${m || '00'} ${ampm}`;
}

/**
 * Normalizes images array / JSON string from backend.
 */
export function normalizeImages(images) {
  if (!images) return [];
  if (typeof images === 'string') {
    try { images = JSON.parse(images); } catch (_) { return []; }
  }
  if (!Array.isArray(images)) return [];
  return images
    .map(img => {
      if (!img) return null;
      if (typeof img === 'string') return { image_url: img };
      if (typeof img === 'object' && (img.image_url || img.url)) {
        return { ...img, image_url: img.image_url || img.url };
      }
      return null;
    })
    .filter(Boolean);
}

/**
 * Extracts up to 2 uppercase initials from a full name.
 */
export function getInitials(name) {
  if (!name) return 'U';
  return name.split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2);
}

/**
 * Returns a time-based greeting (morning/afternoon/evening).
 */
export function getGreeting() {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

/**
 * Consistent color hashing for user avatars.
 */
export function getAvatarColor(name) {
  const COLORS = ['#880808','#2980b9','#27ae60','#8e44ad','#d35400','#16a085','#c0392b','#1a5276','#6d4c41','#00796b'];
  let hash = 0;
  for (let i = 0; i < (name || '').length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  return COLORS[Math.abs(hash) % COLORS.length];
}

/**
 * Theme Engine (Dark / Light / System)
 */
export function getStoredTheme() {
  return localStorage.getItem('pupsj_theme') || 'system';
}

export function applyTheme(mode) {
  const resolved = mode === 'system'
    ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : mode;
  document.documentElement.setAttribute('data-theme', resolved);
  document.querySelectorAll('.landing-theme-btn i, .theme-toggle-btn i, .landing-drawer-theme-btn i').forEach(icon => {
    icon.className = resolved === 'dark' ? 'fas fa-sun' : 'fas fa-moon';
  });
}

export function setTheme(mode) {
  localStorage.setItem('pupsj_theme', mode);
  applyTheme(mode);
}

// React to system dark mode changes when set to "system"
if (window.matchMedia) {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (getStoredTheme() === 'system') applyTheme('system');
  });
}

window._toggleTheme = () => {
  const current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  const next = current === 'dark' ? 'light' : 'dark';
  setTheme(next);
  if (window.showToast) {
    window.showToast(`${next === 'dark' ? 'Dark' : 'Light'} mode enabled`, 'info');
  }
};

// Initialize theme on load
applyTheme(getStoredTheme());

/**
 * Renders an avatar element: profile image if available, otherwise initials.
 */
export function renderAvatar(name, profileImage, cssClass = 'user-avatar') {
  if (profileImage) {
    return `<div class="${cssClass}"><img src="${profileImage}" alt="${escHtml(name)}"></div>`;
  }
  return `<div class="${cssClass}">${getInitials(name || 'U')}</div>`;
}

/**
 * Checks whether the active user should see delete controls for an item (#8).
 * Prefers backend-authoritative `item.can_delete` when present.
 */
export function canDeleteItem(item, user, ownerFields = ['author_id', 'uploaded_by', 'reporter_id', 'user_id', 'created_by', 'owner_id']) {
  if (!item || !user) return false;
  if (typeof item.can_delete === 'boolean') return item.can_delete;
  const role = String(user.role || user.actualRole || '').toLowerCase();
  if (!role || role === 'guest') return false;
  if (role === 'admin' || role === 'superadmin') return true;
  const uid = String(user.id || '').trim().toLowerCase();
  if (!uid) return false;
  return ownerFields.some(f => item[f] && String(item[f]).trim().toLowerCase() === uid);
}
window.canDeleteItem = canDeleteItem;

const VIDEO_MEDIA_EXT_RE = /\.(mp4|webm|mov|m4v|ogv|mkv|mpeg)(\?.*)?$/i;

/**
 * Returns true when a media URL points to a supported video file.
 */
export function isVideoMediaUrl(url) {
  const s = String(url || '').trim();
  if (!s) return false;
  return /^data:video\//i.test(s) || VIDEO_MEDIA_EXT_RE.test(s);
}

/**
 * Encodes a list of media URLs into a safe attribute value for delegated gallery lightboxes.
 */
export function encodeMediaGalleryList(urls) {
  const list = (urls || []).map(u => (typeof u === 'string' ? u : u?.image_url || '')).filter(Boolean);
  return encodeURIComponent(JSON.stringify(list));
}

/**
 * Renders a clickable photo or video thumbnail tied to its parent gallery container.
 */
export function renderMediaThumbHtml(url, idx = 0, alt = 'media', extraStyle = '') {
  const safeUrl = escHtml(url);
  const styleAttr = extraStyle ? ` style="${extraStyle}"` : '';
  if (isVideoMediaUrl(url)) {
    return `<div class="media-thumb-video" data-media-idx="${idx}" onclick="window._openViewerFromEl(this)"${styleAttr}>
      <video src="${safeUrl}#t=0.1" muted playsinline preload="metadata"></video>
      <span class="media-video-play"><i class="fas fa-play"></i></span>
    </div>`;
  }
  return `<img src="${safeUrl}" alt="${escHtml(alt)}" data-media-idx="${idx}" onclick="window._openViewerFromEl(this)"${styleAttr}>`;
}
