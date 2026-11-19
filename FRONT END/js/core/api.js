/* ============================================
   PUPSJ HUB - API Client & Dialog / Toast System
   ============================================ */

import { state } from './state.js';

export function getToken() {
  return sessionStorage.getItem('pupsj_token') || '';
}
window.getToken = getToken;

function handleAuthError(err) {
  if (err && (err.message === 'Authentication required' || err.message === 'Invalid or expired token')) {
    const wasLoggedIn = !!state.user;
    state.user = null;
    sessionStorage.removeItem('pupsj_token');
    localStorage.removeItem('pupsj_token');
    if (window._studentQueueInterval) {
      clearInterval(window._studentQueueInterval);
      window._studentQueueInterval = null;
    }
    if (typeof window.stopNotificationsPolling === 'function') {
      window.stopNotificationsPolling();
    }
    if (typeof window.stopLocatorPolling === 'function') {
      window.stopLocatorPolling();
    }
    if (wasLoggedIn && typeof window.renderApp === 'function') {
      window.renderApp();
    }
  }
}

function parseResponseBody(status, statusText, text, ok) {
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch (_) {
      data = null;
    }
  }
  if (!ok) {
    let msg = data?.error || data?.message;
    if (!msg) {
      if (status === 413) {
        msg = 'Uploaded file is too large (server/proxy limit exceeded).';
      } else {
        msg = `Server error ${status}${statusText ? ` (${statusText})` : ''}`;
      }
    }
    const e = new Error(msg);
    e.status = status;
    e.responseData = data;
    throw e;
  }
  if (data === null) {
    throw new Error('Invalid server response');
  }
  return data;
}

/**
 * Universal JSON fetch wrapper with Authorization header and standard error handling.
 */
export async function api(url, options = {}) {
  try {
    const res = await fetch(url, {
      headers: {
        'Content-Type': 'application/json',
        ...(getToken() ? { 'Authorization': `Bearer ${getToken()}` } : {}),
        ...options.headers,
      },
      ...options,
    });
    const text = await res.text();
    return parseResponseBody(res.status, res.statusText, text, res.ok);
  } catch (err) {
    handleAuthError(err);
    throw err;
  }
}
window.api = api;

/**
 * Multipart/form-data upload wrapper with safe text-first response parsing and optional XHR progress callback.
 */
export async function apiFormData(url, formData, method = 'POST', options = {}) {
  try {
    if (typeof options?.onProgress === 'function' && typeof XMLHttpRequest !== 'undefined') {
      return await new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open(method, url, true);
        const token = getToken();
        if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
        xhr.upload.onprogress = (evt) => {
          if (evt.lengthComputable) {
            options.onProgress(Math.round((evt.loaded / evt.total) * 100), evt.loaded, evt.total);
          }
        };
        xhr.onload = () => {
          try {
            const ok = xhr.status >= 200 && xhr.status < 300;
            resolve(parseResponseBody(xhr.status, xhr.statusText, xhr.responseText || '', ok));
          } catch (err) {
            reject(err);
          }
        };
        xhr.onerror = () => reject(new Error('Network error while uploading file. Please try again.'));
        xhr.onabort = () => reject(new Error('Upload was cancelled.'));
        xhr.send(formData);
      });
    }

    const res = await fetch(url, {
      method: method,
      headers: getToken() ? { 'Authorization': `Bearer ${getToken()}` } : {},
      body: formData,
    });
    const text = await res.text();
    return parseResponseBody(res.status, res.statusText, text, res.ok);
  } catch (err) {
    handleAuthError(err);
    throw err;
  }
}
window.apiFormData = apiFormData;

/**
 * Toast notifications
 */
export function showToast(message, type = 'info') {
  let container = document.querySelector('.toast-container');
  if (!container) {
    container = document.createElement('div');
    container.className = 'toast-container';
    document.body.appendChild(container);
  }
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.innerHTML = `<i class="fas fa-${type === 'success' ? 'check-circle' : type === 'error' ? 'exclamation-circle' : 'info-circle'}"></i>${message}`;
  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    setTimeout(() => toast.remove(), 300);
  }, 3500);
}
window.showToast = showToast;

/**
 * Custom Confirmation Modal
 */
window.showSystemConfirm = function(message) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.style.zIndex = '99999';
    overlay.innerHTML = `
      <div class="modal modal-sm" style="max-width: 400px; transform: scale(0.95); transition: transform 0.2s ease-out;">
        <div class="modal-header" style="border-bottom: 1px solid var(--border); padding: 12px 16px;">
          <h3 class="modal-title" style="font-size: 16px; font-weight: 700; color: var(--text-primary); display: flex; align-items: center; gap: 8px; margin: 0;">
            <i class="fas fa-exclamation-triangle" style="color: var(--primary);"></i> Confirmation
          </h3>
        </div>
        <div class="modal-body" style="padding: 20px 16px; font-size: 14px; color: var(--text-secondary); line-height: 1.5;">
          ${message}
        </div>
        <div class="modal-footer" style="border-top: 1px solid var(--border); padding: 12px 16px; display: flex; justify-content: flex-end; gap: 10px;">
          <button class="btn btn-secondary btn-sm" id="sysConfirmCancel" style="padding: 6px 14px; border-radius: 6px; font-weight: 600; font-size: 13px; cursor: pointer;">Cancel</button>
          <button class="btn btn-primary btn-sm" id="sysConfirmOk" style="padding: 6px 14px; border-radius: 6px; font-weight: 600; font-size: 13px; background: var(--primary) !important; color: #fff !important; cursor: pointer; border: none;">Confirm</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    
    setTimeout(() => {
      const dialog = overlay.querySelector('.modal');
      if (dialog) dialog.style.transform = 'scale(1)';
    }, 10);

    const cleanup = (value) => {
      const dialog = overlay.querySelector('.modal');
      if (dialog) dialog.style.transform = 'scale(0.95)';
      overlay.style.opacity = '0';
      overlay.style.transition = 'opacity 0.15s ease-out';
      setTimeout(() => {
        document.body.removeChild(overlay);
        resolve(value);
      }, 150);
    };

    overlay.querySelector('#sysConfirmCancel').onclick = () => cleanup(false);
    overlay.querySelector('#sysConfirmOk').onclick = () => cleanup(true);
    overlay.onclick = (e) => {
      if (e.target === overlay) cleanup(false);
    };
  });
};

/**
 * Custom Prompt Modal
 */
window.showSystemPrompt = function(message, defaultValue = '') {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.style.zIndex = '99999';
    overlay.innerHTML = `
      <div class="modal modal-sm" style="max-width: 400px; transform: scale(0.95); transition: transform 0.2s ease-out;">
        <div class="modal-header" style="border-bottom: 1px solid var(--border); padding: 12px 16px;">
          <h3 class="modal-title" style="font-size: 16px; font-weight: 700; color: var(--text-primary); display: flex; align-items: center; gap: 8px; margin: 0;">
            <i class="fas fa-question-circle" style="color: var(--primary);"></i> Input Required
          </h3>
        </div>
        <div class="modal-body" style="padding: 20px 16px; font-size: 14px; color: var(--text-secondary); line-height: 1.5; display:flex; flex-direction:column; gap:12px;">
          <span>${message}</span>
          <input type="text" id="sysPromptInput" class="form-input" value="${defaultValue}" style="background: var(--bg-card); color: var(--text-primary); border-color: var(--border); width: 100%; border-radius: 6px; height: 38px; padding: 0 10px; box-sizing: border-box;" />
        </div>
        <div class="modal-footer" style="border-top: 1px solid var(--border); padding: 12px 16px; display: flex; justify-content: flex-end; gap: 10px;">
          <button class="btn btn-secondary btn-sm" id="sysPromptCancel" style="padding: 6px 14px; border-radius: 6px; font-weight: 600; font-size: 13px; cursor: pointer;">Cancel</button>
          <button class="btn btn-primary btn-sm" id="sysPromptOk" style="padding: 6px 14px; border-radius: 6px; font-weight: 600; font-size: 13px; background: var(--primary) !important; color: #fff !important; cursor: pointer; border: none;">Submit</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    const input = overlay.querySelector('#sysPromptInput');
    input.focus();
    input.select();
    
    setTimeout(() => {
      const dialog = overlay.querySelector('.modal');
      if (dialog) dialog.style.transform = 'scale(1)';
    }, 10);

    const cleanup = (value) => {
      const dialog = overlay.querySelector('.modal');
      if (dialog) dialog.style.transform = 'scale(0.95)';
      overlay.style.opacity = '0';
      overlay.style.transition = 'opacity 0.15s ease-out';
      setTimeout(() => {
        document.body.removeChild(overlay);
        resolve(value);
      }, 150);
    };

    overlay.querySelector('#sysPromptCancel').onclick = () => cleanup(null);
    overlay.querySelector('#sysPromptOk').onclick = () => cleanup(input.value);
    input.onkeydown = (e) => {
      if (e.key === 'Enter') cleanup(input.value);
      if (e.key === 'Escape') cleanup(null);
    };
    overlay.onclick = (e) => {
      if (e.target === overlay) cleanup(null);
    };
  });
};
