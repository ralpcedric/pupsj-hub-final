/* ============================================
   PUPSJ HUB - Login Page Module
   ============================================ */

import { state } from '../../core/state.js';
import { api, showToast } from '../../core/api.js';
import { getGreeting } from '../../core/utils.js';

export function renderLogin() {
  return `
    <h2>Login</h2>
    <p class="subtitle">Enter your account details</p>
    <div class="auth-error" id="authError"></div>
    <form id="loginForm" method="post" action="#" onsubmit="return false;" autocomplete="on">
      <div class="form-group">
        <label for="loginEmail">Email</label>
        <input type="email" class="form-input" id="loginEmail" name="email" placeholder="you@pupsj.edu.ph" autocomplete="username email" required>
      </div>
      <div class="form-group">
        <label for="loginPassword">Password</label>
        <div class="auth-password-wrapper">
          <input type="password" class="form-input" id="loginPassword" name="password" placeholder="Enter your password" autocomplete="current-password" required>
          <button type="button" class="toggle-password-btn" onclick="window._togglePasswordVisibility('loginPassword', this)"><i class="far fa-eye"></i></button>
        </div>
        <div class="auth-forgot-link" style="display:flex; justify-content:space-between; align-items:center; margin-top:6px;">
          <a id="switchToVerifyFromLogin" href="#" style="color:var(--primary, #800000); font-size:12px; font-weight:700;"><i class="fas fa-shield-alt" style="margin-right:3px;"></i> Enter 6-Digit Code</a>
          <a id="forgotPasswordLink" href="#">Forgot Password?</a>
        </div>
      </div>
      <button type="submit" class="btn btn-primary" id="loginBtn"><i class="fas fa-sign-in-alt"></i> Login</button>
    </form>
    <p class="auth-switch">Don't have an account? <a id="switchToRegister">Sign up</a></p>`;
}

export async function handleLogin(switchAuthModeCallback, renderCallback) {
  const emailInput = document.getElementById('loginEmail');
  const passwordInput = document.getElementById('loginPassword');
  const errEl = document.getElementById('authError');
  const loginBtn = document.getElementById('loginBtn');

  const email = emailInput ? emailInput.value.trim() : '';
  const password = passwordInput ? passwordInput.value : '';

  if (!email || !password) {
    if (errEl) {
      errEl.textContent = 'Please fill in all fields';
      errEl.classList.add('show');
    }
    return;
  }

  try {
    if (errEl) errEl.classList.remove('show');
    if (loginBtn) loginBtn.disabled = true;

    const data = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });

    sessionStorage.setItem('pupsj_token', data.token);
    localStorage.removeItem('pupsj_token');
    state.user = data.user;
    showToast(`${getGreeting()}, ${state.user.first_name}! Welcome back to ${state.systemSettings?.app_title || 'PUPSJ CIAS'}.`, 'success');

    if (typeof renderCallback === 'function') {
      renderCallback();
    } else if (typeof window.renderApp === 'function') {
      window.renderApp();
    }
  } catch (err) {
    if (err.responseData?.code === 'EMAIL_NOT_VERIFIED' || (err.message && err.message.toLowerCase().includes('verify your email'))) {
      state.registeredEmail = email;
      if (typeof switchAuthModeCallback === 'function') {
        switchAuthModeCallback('verify');
      } else if (typeof window.switchAuthMode === 'function') {
        window.switchAuthMode('verify');
      }
      setTimeout(() => {
        const authErr = document.getElementById('authError');
        if (authErr) {
          authErr.textContent = 'Please enter the 6-digit verification code sent to your email before logging in.';
          authErr.classList.add('show');
        }
      }, 250);
      showToast('Please enter the 6-digit code sent to your email.', 'warning');
    } else {
      if (errEl) {
        errEl.textContent = err.message;
        errEl.classList.add('show');
      }
    }
    if (loginBtn) loginBtn.disabled = false;
  }
}
