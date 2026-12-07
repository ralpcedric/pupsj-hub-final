/* ============================================
   PUPSJ HUB - Privacy Policy (RA 10173) & Terms of Use Modal
   ============================================ */

import { state } from '../../core/state.js';
import { escHtml } from '../../core/utils.js';

function getPrivacyContent(appTitle) {
  return `
    <p class="legal-lead">
      <strong>${escHtml(appTitle)}</strong> respects your right to privacy and processes personal data in accordance with the
      <strong>Philippine Data Privacy Act of 2012 (Republic Act No. 10173)</strong> and its Implementing Rules and Regulations.
    </p>

    <h4>1. Information We Collect</h4>
    <ul>
      <li><strong>Account &amp; Identity Data:</strong> Student or faculty ID number, full name, email address, academic program/department, year level, section, employment type, and optional profile photo, phone number, or bio.</li>
      <li><strong>Campus Activity &amp; Uploads:</strong> Announcements, event registrations and feedback, lost-and-found item descriptions/photos/contact details, document downloads/uploads, faculty resume PDFs, queue appointments/tickets (including visitor name and contact number), and PUPBot chat history.</li>
      <li><strong>Technical &amp; Security Logs:</strong> IP address, browser user-agent, request timestamps, and session identifiers used to protect accounts, enforce rate limits, and detect abuse.</li>
    </ul>

    <h4>2. How We Use Your Information</h4>
    <ul>
      <li>Verify authorized campus membership, authenticate logins, and deliver email verification and password-reset notices.</li>
      <li>Display class schedules, campus announcements, events, document templates, lost-and-found matches, and office queue updates.</li>
      <li>Power PUPBot assistance, automated PDF extraction, and event feedback summaries.</li>
      <li>Maintain platform security, audit administrative actions, and prevent unauthorized access or spam.</li>
    </ul>

    <h4>3. Third-Party Services &amp; Data Sharing</h4>
    <p>
      We do <strong>not</strong> sell or rent personal data. Necessary data is processed only by essential infrastructure providers configured by campus administrators:
      email delivery (SMTP), Google Gemini / Groq APIs when AI features are invoked, and Cloudflare (if enabled for DNS/tunnel/Turnstile bot protection).
      Please avoid entering sensitive personal secrets or financial details into PUPBot or public posts.
    </p>

    <h4>4. Security &amp; Retention</h4>
    <p>
      Passwords are hashed with bcrypt, connections are encrypted over HTTPS in production, and access is restricted by role-based permissions.
      Soft-deleted announcements, events, documents, and lost-and-found records are automatically purged after their retention window, and database backups are retained on a rolling schedule.
    </p>

    <h4>5. Your Rights Under RA 10173</h4>
    <p>
      As a data subject, you have the right to be informed, to access and correct your personal information, and to request account deactivation or deletion through your campus administrator.
      For privacy inquiries or data requests, contact your PUP San Juan Campus administrator.
    </p>
  `;
}

function getTermsContent(appTitle) {
  return `
    <p class="legal-lead">
      By accessing or creating an account on <strong>${escHtml(appTitle)}</strong>, you agree to the following Terms of Use:
    </p>

    <h4>1. Authorized Campus Access</h4>
    <ul>
      <li>Student and faculty registration requires an authorized PUP San Juan ID number pre-approved by campus administration.</li>
      <li>You are responsible for safeguarding your password and keeping your account details accurate. Do not share credentials or impersonate another user.</li>
      <li>Guest access is provided strictly for viewing public campus information, submitting lost-and-found reports (subject to approval), and booking office queue appointments.</li>
    </ul>

    <h4>2. Acceptable Use</h4>
    <ul>
      <li>Do not upload unlawful, defamatory, misleading, or copyrighted third-party content without authorization, or malware/malicious files.</li>
      <li>Do not attempt to bypass rate limits, authentication, or access controls, scrape bulk user data, or spam queue tickets/appointments.</li>
      <li>Administrators reserve the right to review, reject, remove, or suspend accounts or submissions that violate campus policies.</li>
    </ul>

    <h4>3. Intellectual Property &amp; Trademarks</h4>
    <p>
      Institutional names and seals (including the Polytechnic University of the Philippines — San Juan Campus emblem) remain the property of their respective owners.
      Third-party software libraries remain subject to their respective open-source licenses.
    </p>

    <h4>4. Service Availability</h4>
    <p>
      This portal is provided on an as-available basis for campus coordination and student services. Official university records and notices remain governed by official PUP San Juan issuances.
    </p>
  `;
}

export function openLegalModal(initialTab = 'privacy') {
  const existing = document.getElementById('legalPolicyModal');
  if (existing) existing.remove();

  const appTitle = state.systemSettings?.app_title || 'PUPSJ HUB';
  let activeTab = initialTab === 'terms' ? 'terms' : 'privacy';

  const overlay = document.createElement('div');
  overlay.id = 'legalPolicyModal';
  overlay.className = 'legal-modal-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Privacy Policy and Terms of Use');

  const render = () => {
    overlay.innerHTML = `
      <div class="legal-modal-card">
        <div class="legal-modal-header">
          <div class="legal-modal-tabs">
            <button type="button" class="legal-tab-btn ${activeTab === 'privacy' ? 'active' : ''}" data-legal-tab="privacy">
              <i class="fas fa-user-shield"></i> Privacy Policy (RA 10173)
            </button>
            <button type="button" class="legal-tab-btn ${activeTab === 'terms' ? 'active' : ''}" data-legal-tab="terms">
              <i class="fas fa-file-contract"></i> Terms of Use
            </button>
          </div>
          <button type="button" class="legal-modal-close" aria-label="Close">&times;</button>
        </div>
        <div class="legal-modal-body">
          ${activeTab === 'privacy' ? getPrivacyContent(appTitle) : getTermsContent(appTitle)}
        </div>
        <div class="legal-modal-footer">
          <span class="legal-updated">Effective 2026 · ${escHtml(appTitle)}</span>
          <button type="button" class="btn btn-primary btn-sm legal-close-btn">Close</button>
        </div>
      </div>
    `;

    overlay.querySelectorAll('[data-legal-tab]').forEach((btn) => {
      btn.onclick = () => {
        activeTab = btn.dataset.legalTab;
        render();
      };
    });
    const closeModal = () => {
      document.removeEventListener('keydown', onKey);
      overlay.remove();
    };
    overlay.querySelector('.legal-modal-close').onclick = closeModal;
    overlay.querySelector('.legal-close-btn').onclick = closeModal;
    overlay.onclick = (e) => {
      if (e.target === overlay) closeModal();
    };
    function onKey(e) {
      if (e.key === 'Escape') closeModal();
    }
    document.removeEventListener('keydown', onKey);
    document.addEventListener('keydown', onKey);
  };

  document.body.appendChild(overlay);
  render();
}

window._openLegalModal = openLegalModal;
