/* ============================================
   PUPSJ HUB - Authentication Controller & Screen Orchestrator
   ============================================ */

import { state } from '../../core/state.js';
import { escHtml, getGreeting } from '../../core/utils.js';
import { api, showToast } from '../../core/api.js';
import { renderLandingPage, startCarouselAutoplay, stopCarouselAutoplay } from '../landing/landing.js';
import { renderLogin, handleLogin } from './login.js';
import { renderRegister, renderRegisterFields, updateSectionOptions, handleRegister, ensureFreshPrograms } from './register.js';
import {
  renderVerifyOtp,
  renderForgotPassword,
  renderResetPassword,
  handleVerifyOtp,
  handleResendOtp,
  handleForgotPassword,
  handleResetPassword,
} from './password.js';

export let authMode = 'login'; // login | register | forgot-password | reset-password | verifying | verify-success | verify-error | registered

export function setAuthMode(mode) {
  authMode = mode;
}

export function getAuthMode() {
  return authMode;
}

export function renderBrandPanel() {
  return `
    <div class="auth-brand-panel">
      <div class="auth-brand-deco auth-brand-deco-1"></div>
      <div class="auth-brand-deco auth-brand-deco-2"></div>
      <div class="auth-brand-deco auth-brand-deco-3"></div>
      <div class="auth-brand-deco auth-brand-deco-4"></div>
      <div class="auth-brand-content">
        <div class="auth-brand-logo-wrap">
          <img src="${state.systemSettings?.app_logo || '/icons/pup_logo.png'}" alt="PUP Logo">
        </div>
        <h1 class="auth-brand-title">Welcome to<br><span>${escHtml(state.systemSettings?.app_title || 'PUPSJ HUB')}</span></h1>
        <p class="auth-brand-sub" style="margin-bottom: 0;">Login to access your campus portal and stay connected with PUP San Juan.</p>
      </div>
    </div>`;
}

export function renderAuthPanel() {
  let formContent = '';
  let showRoleTabs = false;

  if (authMode === 'login') {
    formContent = `<div class="auth-card">${renderLogin()}</div>`;
  } else if (authMode === 'register') {
    showRoleTabs = true;
    formContent = `<div class="auth-card">${renderRegister()}</div>`;
  } else if (authMode === 'verify' || authMode === 'registered' || authMode === 'verify-error') {
    formContent = `<div class="auth-card">${renderVerifyOtp()}</div>`;
  } else if (authMode === 'forgot-password') {
    formContent = `<div class="auth-card">${renderForgotPassword()}</div>`;
  } else if (authMode === 'reset-password') {
    formContent = `<div class="auth-card">${renderResetPassword()}</div>`;
  }

  const isWide = (authMode === 'register');
  return `
  <div class="auth-screen${isWide ? ' auth-screen--wide' : ''}">
    <!-- LEFT: Form panel -->
    <div class="auth-form-panel">
      <!-- Elegantly placed Back button in header row -->
      <div class="auth-top-nav-bar" style="width: 100%; display: flex; align-items: center; justify-content: flex-start; padding: 22px 56px 10px; box-sizing: border-box; position: relative; flex-shrink: 0; z-index: 10;">
        <a href="#" class="auth-back-btn" onclick="event.preventDefault(); window._closeAuthView()" style="position: static !important; display: inline-flex !important; align-items: center !important; gap: 8px !important; text-decoration: none !important; font-size: 13px !important; font-weight: 700 !important; cursor: pointer !important; text-transform: uppercase !important; letter-spacing: 0.5px !important; padding: 6px 12px !important; border-radius: 6px !important;">
          <i class="fas fa-arrow-left"></i> Back to Home
        </a>
      </div>
      <div class="auth-form-inner">
        ${showRoleTabs ? `
        <div class="register-role-outer" style="margin-top: 4px; margin-bottom: 14px; width: 100%; display: flex; justify-content: flex-start;">
          <div class="auth-role-switch register-role-switch">
            <button type="button" class="auth-role-tab active" data-role="student">
              <i class="fas fa-user-graduate"></i><span>Student</span>
            </button>
            <button type="button" class="auth-role-tab" data-role="faculty">
              <i class="fas fa-chalkboard-teacher"></i><span>Faculty</span>
            </button>
          </div>
        </div>` : ''}
        ${formContent}
      </div>
    </div>
    <!-- RIGHT: Maroon brand panel -->
    ${renderBrandPanel()}
  </div>`;
}

export function renderAuth() {
  // Clear all authenticated background timers when rendering auth screens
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

  // Force body overflow to hidden when rendering auth views to handle transition correctly
  document.body.style.overflow = 'hidden';

  // Special full-screen auth states
  if (authMode === 'verifying') {
    return `<div class="auth-screen auth-status-screen">
      <div class="auth-status-card">
        <div class="auth-status-icon spin"><i class="fas fa-circle-notch"></i></div>
        <h2>Verifying Your Email…</h2>
        <p>Please wait a moment while we activate your account.</p>
      </div>
    </div>`;
  }
  if (authMode === 'verify-success') {
    return `<div class="auth-screen auth-status-screen">
      <div class="auth-status-card success">
        <div class="auth-status-icon"><i class="fas fa-check-circle"></i></div>
        <h2>Email Verified!</h2>
        <p>${escHtml(state.verifyMessage || 'Your email has been verified successfully.')}</p>
        <button class="auth-submit-btn" onclick="window._authGoLogin()">Go to Login</button>
      </div>
    </div>`;
  }

  // Default: render full-width viewport track with Slide 0 (Landing) & Slide 1 (Auth)
  return `
    <div class="auth-viewport">
      <div class="auth-track ${state.authViewActive ? 'slide-active' : ''}">
        <!-- SLIDE 0: LANDING PAGE -->
        <div class="auth-slide slide-landing">
          ${renderLandingPage()}
        </div>

        <!-- SLIDE 1: AUTH SCREEN -->
        <div class="auth-slide slide-forms">
          ${renderAuthPanel()}
        </div>
      </div>
    </div>
  `;
}

export function switchAuthMode(newMode) {
  const screen = document.querySelector('.auth-screen');
  const inner  = document.querySelector('.auth-form-inner');
  if (!screen || !inner) {
    authMode = newMode;
    if (typeof window.renderApp === 'function') window.renderApp();
    return;
  }

  authMode = newMode;
  if (typeof window._syncHistoryState === 'function') window._syncHistoryState();

  // Step 1: fade content out (0.2s)
  inner.classList.remove('auth-content-in');
  inner.classList.add('auth-content-out');

  // Keep overflow smooth during mode transition
  const panel = document.querySelector('.auth-form-panel');
  if (panel) {
    panel.scrollTop = 0;
  }

  // Step 2: trigger panel width CSS transition immediately
  requestAnimationFrame(() => {
    if (newMode === 'register') {
      screen.classList.add('auth-screen--wide');
    } else {
      screen.classList.remove('auth-screen--wide');
    }
  });

  // Step 3: after fade-out completes, swap content
  setTimeout(() => {
    const existingTabs = inner.querySelector('.register-role-outer');
    if (newMode === 'register' && !existingTabs) {
      const tabsEl = document.createElement('div');
      tabsEl.className = 'register-role-outer';
      tabsEl.style.cssText = 'margin-top: 4px !important; margin-bottom: 14px !important; width: 100% !important; display: flex !important; justify-content: flex-start !important;';
      tabsEl.innerHTML = `
        <div class="auth-role-switch register-role-switch">
          <button type="button" class="auth-role-tab active" data-role="student">
            <i class="fas fa-user-graduate"></i><span>Student</span>
          </button>
          <button type="button" class="auth-role-tab" data-role="faculty">
            <i class="fas fa-chalkboard-teacher"></i><span>Faculty</span>
          </button>
        </div>`;
      const card = inner.querySelector('.auth-card');
      inner.insertBefore(tabsEl, card);
    } else if (newMode !== 'register' && existingTabs) {
      existingTabs.remove();
    }

    // Swap card content
    const card = inner.querySelector('.auth-card');
    if (card) {
      if (newMode === 'login') card.innerHTML = renderLogin();
      else if (newMode === 'register') card.innerHTML = renderRegister();
      else if (newMode === 'verify') card.innerHTML = renderVerifyOtp();
      else if (newMode === 'forgot-password') card.innerHTML = renderForgotPassword();
      else if (newMode === 'reset-password') card.innerHTML = renderResetPassword();
    }

    // Re-bind all auth events
    bindAuthEvents();

    // Step 4: fade content back in
    inner.classList.remove('auth-content-out');
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        inner.classList.add('auth-content-in');
      });
    });
  }, 220);
}
window.switchAuthMode = switchAuthMode;

export function bindAuthEvents() {
  const switchToReg = document.getElementById('switchToRegister');
  const switchToLog = document.getElementById('switchToLogin');
  const switchToVerifyFromLog = document.getElementById('switchToVerifyFromLogin');
  const switchToVerifyFromReg = document.getElementById('switchToVerifyFromRegister');
  const switchToLogFromVerify = document.getElementById('switchToLoginFromVerify');

  if (switchToReg) switchToReg.onclick = () => switchAuthMode('register');
  if (switchToLog) switchToLog.onclick = () => switchAuthMode('login');
  if (switchToVerifyFromLog) switchToVerifyFromLog.onclick = (e) => { e.preventDefault(); switchAuthMode('verify'); };
  if (switchToVerifyFromReg) switchToVerifyFromReg.onclick = (e) => { e.preventDefault(); switchAuthMode('verify'); };
  if (switchToLogFromVerify) switchToLogFromVerify.onclick = (e) => { e.preventDefault(); switchAuthMode('login'); };

  // Forgot Password link on login form
  const forgotLink = document.getElementById('forgotPasswordLink');
  if (forgotLink) forgotLink.onclick = (e) => { e.preventDefault(); switchAuthMode('forgot-password'); };

  const triggerLogin = () => handleLogin(switchAuthMode, window.renderApp);
  const loginForm = document.getElementById('loginForm');
  if (loginForm) {
    loginForm.onsubmit = (e) => {
      e.preventDefault();
      triggerLogin();
    };
  }
  const loginBtn = document.getElementById('loginBtn');
  if (loginBtn) loginBtn.onclick = triggerLogin;

  const triggerRegister = () => handleRegister(switchAuthMode);
  const registerBtn = document.getElementById('registerBtn');
  if (registerBtn) registerBtn.onclick = triggerRegister;

  // Verify OTP form submit & resend
  const triggerVerify = () => handleVerifyOtp(switchAuthMode, window.renderApp);
  const verifyOtpBtn = document.getElementById('verifyOtpBtn');
  if (verifyOtpBtn) verifyOtpBtn.onclick = triggerVerify;
  const verifyResendBtn = document.getElementById('verifyResendBtn');
  if (verifyResendBtn) verifyResendBtn.onclick = handleResendOtp;
  const editRegBtn = document.getElementById('editRegInfoBtn');
  if (editRegBtn) editRegBtn.onclick = () => switchAuthMode('register');

  // Forgot password form submit
  const fpBtn = document.getElementById('fpBtn');
  if (fpBtn) fpBtn.onclick = handleForgotPassword;

  // Reset password form submit
  const triggerReset = () => handleResetPassword(switchAuthMode);
  const rpBtn = document.getElementById('rpBtn');
  if (rpBtn) rpBtn.onclick = triggerReset;

  // Resend verification
  const resendLink = document.getElementById('resendVerificationLink');
  if (resendLink) resendLink.onclick = async (e) => {
    e.preventDefault();
    resendLink.textContent = 'Sending…';
    try {
      await api('/api/auth/resend-verification', { method: 'POST', body: JSON.stringify({ email: state.registeredEmail || '' }) });
      showToast('Verification email sent! Check your inbox.', 'success');
      resendLink.textContent = 'sent!';
    } catch (err) {
      showToast(err.message || 'Failed to resend', 'error');
      resendLink.textContent = 'resend the email';
    }
  };

  // Role tab switching in registration
  const regRoleEl = document.getElementById('regRole');
  const regRoleTabs = Array.from(document.querySelectorAll('.register-role-switch .auth-role-tab'));
  if (regRoleEl) {
    const bindRegisterFields = () => {
      ensureFreshPrograms();
      const yl = document.getElementById('regYearLevel');
      if (yl) {
        yl.onchange = (e) => updateSectionOptions(e.target.value);
        updateSectionOptions(yl.value);
      }
      const regConfirmPw = document.getElementById('regConfirmPassword');
      if (regConfirmPw) regConfirmPw.onkeydown = (e) => { if (e.key === 'Enter') triggerRegister(); };
    };

    const switchRole = (role) => {
      regRoleEl.value = role;
      regRoleTabs.forEach(tab => tab.classList.toggle('active', tab.dataset.role === role));
      const container = document.getElementById('regFieldsContainer');
      if (container) {
        container.innerHTML = renderRegisterFields(role);
        bindRegisterFields();
      }
    };

    regRoleTabs.forEach(tab => { tab.onclick = () => switchRole(tab.dataset.role); });
    bindRegisterFields();
  }

  // Enter key shortcuts
  const loginEm = document.getElementById('loginEmail');
  if (loginEm) loginEm.onkeydown = (e) => { if (e.key === 'Enter') triggerLogin(); };
  const loginPw = document.getElementById('loginPassword');
  if (loginPw) loginPw.onkeydown = (e) => { if (e.key === 'Enter') triggerLogin(); };

  const verifyOtpIn = document.getElementById('verifyOtpInput');
  if (verifyOtpIn) verifyOtpIn.onkeydown = (e) => { if (e.key === 'Enter') triggerVerify(); };
  const verifyEmailIn = document.getElementById('verifyEmailInput');
  if (verifyEmailIn) verifyEmailIn.onkeydown = (e) => { if (e.key === 'Enter') triggerVerify(); };

  const fpEmail = document.getElementById('fpEmail');
  if (fpEmail) fpEmail.onkeydown = (e) => { if (e.key === 'Enter') handleForgotPassword(); };

  const rpPassword = document.getElementById('rpPassword');
  if (rpPassword) rpPassword.onkeydown = (e) => { if (e.key === 'Enter') triggerReset(); };
  const rpConfirm = document.getElementById('rpConfirm');
  if (rpConfirm) rpConfirm.onkeydown = (e) => { if (e.key === 'Enter') triggerReset(); };
}

// ── GLOBAL ACTION HANDLERS ──
window._togglePasswordVisibility = (inputId, btn) => {
  const input = document.getElementById(inputId);
  if (!input) return;
  const icon = btn.querySelector('i');
  if (input.type === 'password') {
    input.type = 'text';
    icon.className = 'far fa-eye-slash';
  } else {
    input.type = 'password';
    icon.className = 'far fa-eye';
  }
};

window._openAuthView = (mode) => {
  if (mode) authMode = mode;
  state.authViewActive = true;
  stopCarouselAutoplay();

  const track = document.querySelector('.auth-track');
  const formsSlide = document.querySelector('.slide-forms');

  if (track && formsSlide) {
    if (track.classList.contains('slide-active')) {
      if (mode && typeof switchAuthMode === 'function') {
        switchAuthMode(mode);
      }
      return;
    }
    if (!formsSlide.querySelector('.auth-card') || formsSlide.dataset.authMode !== authMode) {
      formsSlide.innerHTML = renderAuthPanel();
      formsSlide.dataset.authMode = authMode;
      bindAuthEvents();
    }

    requestAnimationFrame(() => {
      track.classList.add('slide-active');
    });
  } else {
    if (typeof window.renderApp === 'function') window.renderApp();
  }
  document.body.style.overflow = 'hidden';
  if (typeof window._syncHistoryState === 'function') window._syncHistoryState();
};

window._closeAuthView = () => {
  state.authViewActive = false;
  state.resetToken = '';
  sessionStorage.removeItem('pupsj_reset_token');
  startCarouselAutoplay();

  const track = document.querySelector('.auth-track');
  if (track) {
    track.classList.remove('slide-active');
  } else {
    if (typeof window.renderApp === 'function') window.renderApp();
  }
  document.body.style.overflow = 'hidden';
  if (typeof window._syncHistoryState === 'function') window._syncHistoryState();
};

window._authGoLogin = () => {
  authMode = 'login';
  state.authViewActive = true;
  if (typeof window.renderApp === 'function') window.renderApp();
};

window._handleOtpVerify = async (inputId) => {
  const el = document.getElementById(inputId);
  const code = (el ? el.value : '').trim().replace(/\s+/g, '');
  if (!code) {
    showToast('Please enter your 6-digit verification code', 'warning');
    return;
  }
  authMode = 'verifying';
  if (typeof window.renderApp === 'function') window.renderApp();
  try {
    const data = await api('/api/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify({
        token: code,
        email: state.registeredEmail || ''
      })
    });
    if (data.token && data.user) {
      sessionStorage.setItem('pupsj_token', data.token);
      localStorage.removeItem('pupsj_token');
      state.user = data.user;
      showToast(`${getGreeting()}, ${state.user.first_name}! Your email is verified and you are now logged in.`, 'success');
      if (typeof window.renderApp === 'function') window.renderApp();
      return;
    }
    authMode = 'verify-success';
    state.verifyMessage = data.message || 'Email verified successfully!';
  } catch (err) {
    authMode = 'verify-error';
    state.verifyMessage = err.message || 'Verification failed. Please check the code and try again.';
  }
  if (typeof window.renderApp === 'function') window.renderApp();
};

window._handleManualVerify = window._handleOtpVerify;

window._promptResendVerification = async () => {
  const defaultEmail = state.registeredEmail || '';
  const email = prompt('Enter your registered email or student number to resend code:', defaultEmail);
  if (!email || !email.trim()) return;
  try {
    const res = await api('/api/auth/resend-verification', {
      method: 'POST',
      body: JSON.stringify({ email: email.trim() })
    });
    if (res.email) state.registeredEmail = res.email;
    showToast(res.message || 'Verification code resent! Please check your inbox.', 'success');
    authMode = 'registered';
    if (typeof window.renderApp === 'function') window.renderApp();
  } catch (err) {
    showToast(err.message || 'Failed to resend verification email', 'error');
  }
};

window._guestLogin = async (targetPage = 'announcements') => {
  try {
    if (state.user && sessionStorage.getItem('pupsj_token')) {
      if (typeof window.navigateTo === 'function') window.navigateTo(targetPage || 'announcements');
      return;
    }
    const data = await api('/api/auth/guest-login', { method: 'POST' });
    sessionStorage.setItem('pupsj_token', data.token);
    localStorage.removeItem('pupsj_token');
    state.user = data.user;
    state.currentPage = targetPage || 'announcements';
    showToast('Welcome! You are browsing as a guest.', 'info');
    if (typeof window.renderApp === 'function') window.renderApp();
  } catch (err) {
    showToast(err.message || 'Guest login failed', 'error');
  }
};

window._guestExit = () => {
  sessionStorage.removeItem('pupsj_token');
  localStorage.removeItem('pupsj_token');
  if (typeof window.stopNotificationsPolling === 'function') window.stopNotificationsPolling();
  state.user = null;
  state.currentPage = 'announcements';
  state.chatMessages = [];
  state.announcements = [];
  state.events = [];
  state.lostFound = [];
  state.notifications = [];
  state.notificationsUnread = 0;
  if (typeof window.renderApp === 'function') window.renderApp();
  setTimeout(() => {
    if (window._openAuthView) window._openAuthView('login');
  }, 100);
};
