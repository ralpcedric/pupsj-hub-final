/* ============================================
   PUPSJ HUB - Registration Page Module
   ============================================ */

import { state, yearLevels, sectionOptions, studentTypes, DEFAULT_PROGRAMS, setPrograms } from '../../core/state.js';
import { api, showToast } from '../../core/api.js';
import { escHtml } from '../../core/utils.js';

export async function ensureFreshPrograms() {
  try {
    const pList = await api('/api/programs');
    if (Array.isArray(pList) && pList.length > 0) {
      setPrograms(pList.map(p => p.code));
      const sel = document.getElementById('regDepartment');
      if (sel) {
        const cur = sel.value;
        const list = (state.programs && state.programs.length > 0) ? state.programs : DEFAULT_PROGRAMS;
        sel.innerHTML = `<option value="">Select course</option>` + list.map(p => `<option value="${escHtml(p)}"${p === cur ? ' selected' : ''}>${escHtml(p)}</option>`).join('');
      }
    }
  } catch (_) {}
}

export function updateSectionOptions(selectedYear) {
  const sectionEl = document.getElementById('regSection');
  if (!sectionEl) return;
  const yearPrefix = selectedYear ? selectedYear.charAt(0) : '';
  const filtered = sectionOptions.filter(s => yearPrefix ? s.startsWith(`${yearPrefix}-`) : false);
  sectionEl.innerHTML = `<option value="">Select section</option>${filtered.map(s => `<option value="${escHtml(s)}">${escHtml(s)}</option>`).join('')}`;
  sectionEl.disabled = !yearPrefix;
  if (yearPrefix && !filtered.includes(sectionEl.value)) {
    sectionEl.value = '';
  }
}

export function renderRegisterFields(role) {
  const nameRow = `
    <div class="form-row">
      <div class="form-group">
        <label>First Name <span class="req">*</span></label>
        <input type="text" class="form-input" id="regFirst" placeholder="Juan" required>
      </div>
      <div class="form-group form-group--small">
        <label>Middle Initial</label>
        <input type="text" class="form-input" id="regMiddleInitial" placeholder="M" maxlength="10">
      </div>
      <div class="form-group">
        <label>Last Name <span class="req">*</span></label>
        <input type="text" class="form-input" id="regLast" placeholder="Dela Cruz" required>
      </div>
    </div>`;

  if (role === 'faculty') {
    return `
      ${nameRow}
      <div class="form-group">
        <label>Faculty Number</label>
        <input type="text" class="form-input" id="regStudentNum" placeholder="2024-00001-SJ-0" oninput="this.value=this.value.toUpperCase()" autocomplete="off" spellcheck="false">
      </div>
      <div class="form-group">
        <label>Employment Type <span class="req">*</span></label>
        <select class="form-input form-select" id="regEmploymentType">
          <option value="">Select</option>
          <option value="full_time">Full Time</option>
          <option value="part_time">Part Time</option>
        </select>
      </div>
      <div class="form-group">
        <label>Email</label>
        <input type="email" class="form-input" id="regEmail" placeholder="you@pupsj.edu.ph">
      </div>
      <div class="form-group">
        <label>Password</label>
        <div class="auth-password-wrapper">
          <input type="password" class="form-input" id="regPassword" placeholder="Min. 8 characters">
          <button type="button" class="toggle-password-btn" onclick="window._togglePasswordVisibility('regPassword', this)"><i class="far fa-eye"></i></button>
        </div>
      </div>
      <div class="form-group">
        <label>Reenter Password</label>
        <div class="auth-password-wrapper">
          <input type="password" class="form-input" id="regConfirmPassword" placeholder="Reenter password">
          <button type="button" class="toggle-password-btn" onclick="window._togglePasswordVisibility('regConfirmPassword', this)"><i class="far fa-eye"></i></button>
        </div>
      </div>`;
  }

  // Student fields
  const progList = (state.programs && state.programs.length > 0) ? state.programs : DEFAULT_PROGRAMS;
  return `
    <div class="auth-note register-note"><i class="fas fa-info-circle"></i> Course, Year Level, Section, and Student Type are required.</div>
    ${nameRow}
    <div class="form-row">
      <div class="form-group" style="flex:1;">
        <label>Student Number <span class="req">*</span></label>
        <input type="text" class="form-input" id="regStudentNum" placeholder="2024-00001-SJ-0" oninput="this.value=this.value.toUpperCase()" autocomplete="off" spellcheck="false">
      </div>
      <div class="form-group" style="flex:1;">
        <label>Course / Program <span class="req">*</span></label>
        <select class="form-input form-select" id="regDepartment">
          <option value="">Select course</option>
          ${progList.map(p => `<option value="${p}">${p}</option>`).join('')}
        </select>
      </div>
    </div>
    <div class="form-row register-academic-row">
      <div class="form-group">
        <label>Year Level <span class="req">*</span></label>
        <select class="form-input form-select" id="regYearLevel">
          <option value="">Select</option>
          ${yearLevels.map(level => `<option value="${level}">${level}</option>`).join('')}
        </select>
      </div>
      <div class="form-group">
        <label>Section <span class="req">*</span></label>
        <select class="form-input form-select" id="regSection" disabled>
          <option value="">Select</option>
        </select>
      </div>
      <div class="form-group">
        <label>Student Type <span class="req">*</span></label>
        <select class="form-input form-select" id="regStudentType">
          <option value="">Select</option>
          ${studentTypes.map(type => `<option value="${type}">${type.charAt(0).toUpperCase() + type.slice(1)}</option>`).join('')}
        </select>
      </div>
    </div>
    <div class="form-group">
      <label>Email</label>
      <input type="email" class="form-input" id="regEmail" placeholder="you@pupsj.edu.ph">
    </div>
    <div class="form-group">
      <label>Password</label>
      <div class="auth-password-wrapper">
        <input type="password" class="form-input" id="regPassword" placeholder="Min. 8 characters">
        <button type="button" class="toggle-password-btn" onclick="window._togglePasswordVisibility('regPassword', this)"><i class="far fa-eye"></i></button>
      </div>
    </div>
    <div class="form-group">
      <label>Reenter Password</label>
      <div class="auth-password-wrapper">
        <input type="password" class="form-input" id="regConfirmPassword" placeholder="Reenter password">
        <button type="button" class="toggle-password-btn" onclick="window._togglePasswordVisibility('regConfirmPassword', this)"><i class="far fa-eye"></i></button>
      </div>
    </div>`;
}

export function renderRegister() {
  return `
    <h2>Create Account</h2>
    <p class="subtitle">Join the PUPSJ HUB community</p>
    <div class="auth-error" id="authError"></div>
    <input type="hidden" id="regRole" value="student">
    <div id="regFieldsContainer">
      ${renderRegisterFields('student')}
    </div>
    <label class="auth-consent-row">
      <input type="checkbox" id="regPrivacyConsent">
      <span>I have read and agree to the <a href="#" onclick="event.preventDefault(); window._openLegalModal('privacy')">Privacy Policy (RA 10173)</a> and <a href="#" onclick="event.preventDefault(); window._openLegalModal('terms')">Terms of Use</a>.</span>
    </label>
    <button class="btn btn-primary" id="registerBtn"><i class="fas fa-user-plus"></i> Create Account</button>
    <div style="display:flex; justify-content:space-between; align-items:center; margin-top:14px;">
      <p class="auth-switch" style="margin:0;">Already have an account? <a id="switchToLogin">Sign In</a></p>
      <a id="switchToVerifyFromRegister" href="#" style="color:var(--primary, #800000); font-size:12px; font-weight:700;"><i class="fas fa-shield-alt" style="margin-right:3px;"></i> Have a code?</a>
    </div>`;
}

export async function handleRegister(switchAuthModeCallback) {
  const fields = {
    first_name: document.getElementById('regFirst')?.value.trim(),
    middle_initial: document.getElementById('regMiddleInitial')?.value.trim(),
    last_name: document.getElementById('regLast')?.value.trim(),
    student_number: document.getElementById('regStudentNum')?.value.trim(),
    department: document.getElementById('regDepartment')?.value,
    year_level: document.getElementById('regYearLevel')?.value,
    section: document.getElementById('regSection')?.value,
    student_type: document.getElementById('regStudentType')?.value,
    employment_type: document.getElementById('regEmploymentType')?.value,
    email: document.getElementById('regEmail')?.value.trim(),
    password: document.getElementById('regPassword')?.value,
    role: document.getElementById('regRole')?.value,
    registration_role: document.getElementById('regRole')?.value,
  };
  const regConfirmPassword = document.getElementById('regConfirmPassword')?.value;
  const errEl = document.getElementById('authError');
  const requiredFields = ['first_name', 'last_name', 'student_number', 'email', 'password', 'role'];

  if (fields.role === 'student') {
    requiredFields.push('department', 'year_level', 'section', 'student_type');
  } else if (fields.role === 'faculty') {
    requiredFields.push('employment_type');
  }

  if (requiredFields.some(key => !fields[key]) || !regConfirmPassword) {
    if (errEl) {
      errEl.textContent = 'Please fill in all fields';
      errEl.classList.add('show');
    }
    return;
  }

  if (fields.password !== regConfirmPassword) {
    if (errEl) {
      errEl.textContent = 'Passwords do not match';
      errEl.classList.add('show');
    }
    return;
  }

  if (fields.password.length < 8) {
    if (errEl) {
      errEl.textContent = 'Password must be at least 8 characters';
      errEl.classList.add('show');
    }
    return;
  }

  const consentBox = document.getElementById('regPrivacyConsent');
  if (consentBox && !consentBox.checked) {
    if (errEl) {
      errEl.textContent = 'Please agree to the Privacy Policy and Terms of Use to create an account';
      errEl.classList.add('show');
    }
    return;
  }

  try {
    if (errEl) errEl.classList.remove('show');
    const registerBtn = document.getElementById('registerBtn');
    if (registerBtn) {
      registerBtn.disabled = true;
      registerBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Creating Account...';
    }

    await api('/api/auth/register', { method: 'POST', body: JSON.stringify(fields) });
    state.registeredEmail = fields.email;

    if (typeof switchAuthModeCallback === 'function') {
      switchAuthModeCallback('verify');
    } else if (typeof window.switchAuthMode === 'function') {
      window.switchAuthMode('verify');
    }

    setTimeout(() => {
      const sucEl = document.getElementById('authSuccess');
      if (sucEl) {
        sucEl.textContent = `Registration successful! A 6-digit code has been sent to ${fields.email}. Enter it below to activate your account.`;
        sucEl.classList.add('show');
      }
    }, 250);

    showToast('Registration successful! Please enter the 6-digit code sent to your email.', 'success');
  } catch (err) {
    if (errEl) {
      errEl.textContent = err.message;
      errEl.classList.add('show');
    }
    const registerBtn = document.getElementById('registerBtn');
    if (registerBtn) {
      registerBtn.disabled = false;
      registerBtn.innerHTML = '<i class="fas fa-user-plus"></i> Create Account';
    }
  }
}
