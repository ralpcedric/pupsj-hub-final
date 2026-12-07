/* ============================================
   PUPSJ HUB - OTP Verification & Password Recovery Module
   ============================================ */

import { state } from '../../core/state.js';
import { api, showToast } from '../../core/api.js';
import { escHtml, getGreeting } from '../../core/utils.js';

export function renderVerifyOtp() {
  const targetEmail = state.registeredEmail || '';
  return `
    <h2>Verify Your Email</h2>
    <p class="subtitle">Enter the 6-digit verification code sent to your email</p>
    <div class="auth-error" id="authError"></div>
    <div class="auth-success" id="authSuccess"></div>
    
    ${targetEmail ? `
      <div class="auth-verify-banner">
        <div style="display:flex; align-items:center; gap:10px; min-width:0;">
          <i class="fas fa-envelope-circle-check auth-verify-banner-icon"></i>
          <div style="min-width:0;">
            <div class="auth-verify-banner-label">Verification Code Sent To</div>
            <div class="auth-verify-banner-email" id="verifyTargetEmailDisplay">${escHtml(targetEmail)}</div>
          </div>
        </div>
        <button type="button" id="editRegInfoBtn" class="auth-verify-edit-btn">Edit</button>
      </div>
      <input type="hidden" id="verifyEmailInput" value="${escHtml(targetEmail)}">
    ` : `
      <div class="form-group">
        <label for="verifyEmailInput">Email or Student / Faculty ID</label>
        <input type="text" class="form-input" id="verifyEmailInput" placeholder="you@pupsj.edu.ph or 2024-00001-SJ-0" value="${escHtml(targetEmail)}" autocomplete="username email">
      </div>
    `}

    <div class="form-group">
      <label for="verifyOtpInput" style="font-weight:700; font-size:12px; text-transform:uppercase; letter-spacing:0.5px; color:var(--text-primary);">6-Digit Verification Code</label>
      <div class="auth-password-wrapper" style="display:block;">
        <input type="text" class="form-input auth-otp-input" id="verifyOtpInput" maxlength="6" inputmode="numeric" pattern="[0-9]*" placeholder="123456" autofocus autocomplete="one-time-code">
      </div>
    </div>
    <button type="button" class="btn btn-primary btn-block" id="verifyOtpBtn" style="margin-top:8px;"><i class="fas fa-check-circle"></i> Verify & Complete Registration</button>
    <div class="auth-resend-row">
      <span style="font-size:13px; color:var(--text-secondary);">Didn't receive the code?</span>
      <button type="button" id="verifyResendBtn" class="auth-resend-btn">Resend Code</button>
    </div>
    <p class="auth-switch" style="margin-top:16px;">Already have an account? <a id="switchToLoginFromVerify">Sign In</a></p>`;
}

export function renderForgotPassword() {
  return `
    <h2>Forgot Password</h2>
    <p class="subtitle">Enter your email to receive a reset link</p>
    <div class="auth-error" id="authError"></div>
    <div class="auth-success" id="authSuccess"></div>
    <div class="form-group">
      <label>Email or ID Number</label>
      <input type="text" class="form-input" id="fpEmail" placeholder="you@pupsj.edu.ph or 2024-00001-SJ-0" autocomplete="username">
    </div>
    <button class="btn btn-primary" id="fpBtn"><i class="fas fa-paper-plane"></i> Send Reset Link</button>
    <p class="auth-switch">Remember your password? <a id="switchToLogin">Sign In</a></p>`;
}

export function renderResetPassword() {
  return `
    <h2>Reset Password</h2>
    <p class="subtitle">Enter your new password below</p>
    <div class="auth-error" id="authError"></div>
    <div class="form-group">
      <label>New Password</label>
      <div class="auth-password-wrapper">
        <input type="password" class="form-input" id="rpPassword" placeholder="Min. 8 characters" autocomplete="new-password">
        <button type="button" class="toggle-password-btn" onclick="window._togglePasswordVisibility('rpPassword', this)"><i class="far fa-eye"></i></button>
      </div>
    </div>
    <div class="form-group">
      <label>Confirm Password</label>
      <div class="auth-password-wrapper">
        <input type="password" class="form-input" id="rpConfirm" placeholder="Repeat new password" autocomplete="new-password">
        <button type="button" class="toggle-password-btn" onclick="window._togglePasswordVisibility('rpConfirm', this)"><i class="far fa-eye"></i></button>
      </div>
    </div>
    <button class="btn btn-primary" id="rpBtn"><i class="fas fa-lock"></i> Set New Password</button>
    <p class="auth-switch">Remember your password? <a id="switchToLogin">Sign In</a></p>`;
}

export async function handleVerifyOtp(switchAuthModeCallback, renderCallback) {
  const emailInput = document.getElementById('verifyEmailInput');
  const otpInput = document.getElementById('verifyOtpInput');
  const errEl = document.getElementById('authError');
  const sucEl = document.getElementById('authSuccess');
  const btn = document.getElementById('verifyOtpBtn');

  const email = (emailInput ? emailInput.value : state.registeredEmail || '').trim();
  const code = (otpInput ? otpInput.value : '').trim().replace(/\s+/g, '');

  if (!code) {
    if (errEl) {
      errEl.textContent = 'Please enter your 6-digit verification code';
      errEl.classList.add('show');
    }
    if (otpInput) otpInput.focus();
    return;
  }
  if (errEl) errEl.classList.remove('show');
  if (sucEl) sucEl.classList.remove('show');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Verifying...';
  }

  try {
    const data = await api('/api/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify({ token: code, email })
    });
    if (data.token && data.user) {
      sessionStorage.setItem('pupsj_token', data.token);
      localStorage.removeItem('pupsj_token');
      state.user = data.user;
      showToast(`${getGreeting()}, ${state.user.first_name}! Your email is verified and you are now logged in.`, 'success');
      if (typeof renderCallback === 'function') {
        renderCallback();
      } else if (typeof window.renderApp === 'function') {
        window.renderApp();
      }
      return;
    }
    showToast(data.message || 'Email verified successfully! You can now log in.', 'success');
    if (typeof switchAuthModeCallback === 'function') {
      switchAuthModeCallback('login');
    } else if (typeof window.switchAuthMode === 'function') {
      window.switchAuthMode('login');
    }
  } catch (err) {
    if (errEl) {
      errEl.textContent = err.message || 'Verification failed. Please check the code and try again.';
      errEl.classList.add('show');
    }
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i class="fas fa-check-circle"></i> Verify & Complete Registration';
    }
  }
}

export async function handleResendOtp() {
  const emailInput = document.getElementById('verifyEmailInput');
  const errEl = document.getElementById('authError');
  const sucEl = document.getElementById('authSuccess');
  const resendBtn = document.getElementById('verifyResendBtn');

  const email = (emailInput ? emailInput.value : state.registeredEmail || '').trim();
  if (!email) {
    if (errEl) {
      errEl.textContent = 'Please enter your email or student number to resend the code';
      errEl.classList.add('show');
    }
    if (emailInput) emailInput.focus();
    return;
  }

  if (errEl) errEl.classList.remove('show');
  if (resendBtn) {
    resendBtn.disabled = true;
    resendBtn.textContent = 'Sending…';
  }

  try {
    const res = await api('/api/auth/resend-verification', {
      method: 'POST',
      body: JSON.stringify({ email })
    });
    if (res.email) {
      state.registeredEmail = res.email;
      if (emailInput) emailInput.value = res.email;
      const displayEl = document.getElementById('verifyTargetEmailDisplay');
      if (displayEl) displayEl.textContent = res.email;
    }
    if (sucEl) {
      sucEl.textContent = res.message || 'A new 6-digit verification code has been sent to your email.';
      sucEl.classList.add('show');
    }
    showToast('Verification code resent! Please check your inbox.', 'success');
    if (resendBtn) {
      resendBtn.textContent = 'Sent!';
      setTimeout(() => {
        if (resendBtn) {
          resendBtn.disabled = false;
          resendBtn.textContent = 'Resend Code';
        }
      }, 10000);
    }
  } catch (err) {
    if (errEl) {
      errEl.textContent = err.message || 'Failed to resend verification code';
      errEl.classList.add('show');
    }
    if (resendBtn) {
      resendBtn.disabled = false;
      resendBtn.textContent = 'Resend Code';
    }
  }
}

export async function handleForgotPassword() {
  const email = document.getElementById('fpEmail')?.value.trim();
  const errEl = document.getElementById('authError');
  const sucEl = document.getElementById('authSuccess');
  if (!email) {
    if (errEl) {
      errEl.textContent = 'Please enter your email or ID number';
      errEl.classList.add('show');
    }
    return;
  }
  const btn = document.getElementById('fpBtn');
  try {
    if (errEl) errEl.classList.remove('show');
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Sending...';
    }
    await api('/api/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }) });
    if (sucEl) {
      sucEl.textContent = 'If that email is registered, a reset link has been sent. Please check your inbox.';
      sucEl.classList.add('show');
    }
    if (errEl) errEl.classList.remove('show');
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i class="fas fa-paper-plane"></i> Send Reset Link';
    }
  } catch (err) {
    if (errEl) {
      errEl.textContent = err.message || 'Failed to send reset link';
      errEl.classList.add('show');
    }
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i class="fas fa-paper-plane"></i> Send Reset Link';
    }
  }
}

export async function handleResetPassword(switchAuthModeCallback) {
  const password = document.getElementById('rpPassword')?.value;
  const confirm  = document.getElementById('rpConfirm')?.value;
  const errEl    = document.getElementById('authError');
  if (!password || !confirm) {
    if (errEl) {
      errEl.textContent = 'Please fill in both fields';
      errEl.classList.add('show');
    }
    return;
  }
  if (password !== confirm) {
    if (errEl) {
      errEl.textContent = 'Passwords do not match';
      errEl.classList.add('show');
    }
    return;
  }
  if (password.length < 8) {
    if (errEl) {
      errEl.textContent = 'Password must be at least 8 characters';
      errEl.classList.add('show');
    }
    return;
  }
  if (!state.resetToken) {
    if (errEl) {
      errEl.textContent = 'Invalid or missing reset token. Please request a new link.';
      errEl.classList.add('show');
    }
    return;
  }
  const btn = document.getElementById('rpBtn');
  try {
    if (errEl) errEl.classList.remove('show');
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Resetting...';
    }
    await api('/api/auth/reset-password', { method: 'POST', body: JSON.stringify({ token: state.resetToken, password }) });
    showToast('Password reset successfully! You can now log in.', 'success');
    state.resetToken = '';
    sessionStorage.removeItem('pupsj_reset_token');
    if (typeof switchAuthModeCallback === 'function') {
      switchAuthModeCallback('login');
    } else if (typeof window.switchAuthMode === 'function') {
      window.switchAuthMode('login');
    }
  } catch (err) {
    if (errEl) {
      errEl.textContent = err.message || 'Failed to reset password';
      errEl.classList.add('show');
    }
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i class="fas fa-lock"></i> Set New Password';
    }
  }
}
