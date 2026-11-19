/**
 * PUPSJ HUB — Cloudflare Turnstile Verification Helper
 * Verifies turnstile response tokens on critical public endpoints (e.g. registration, password reset).
 *
 * If TURNSTILE_SECRET_KEY is not set in .env, verification automatically succeeds (pass-through mode),
 * ensuring zero friction in local development or setups where Turnstile is not enabled.
 */

async function verifyTurnstileToken(token, clientIp = null) {
  const secretKey = process.env.TURNSTILE_SECRET_KEY;

  // Turnstile is optional: if secret key is not configured, bypass cleanly
  if (!secretKey) {
    return { success: true, bypassed: true };
  }

  if (!token || typeof token !== 'string') {
    return { success: false, error: 'Bot verification token is required' };
  }

  try {
    const formData = new URLSearchParams();
    formData.append('secret', secretKey);
    formData.append('response', token);
    if (clientIp) {
      formData.append('remoteip', clientIp);
    }

    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: formData,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      signal: AbortSignal.timeout(6000),
    });

    const data = await res.json();
    if (data.success) {
      return { success: true, hostname: data.hostname };
    }

    return {
      success: false,
      error: 'Bot verification failed. Please refresh and try again.',
      errorCodes: data['error-codes'],
    };
  } catch (err) {
    console.error('[Turnstile] Verification request failed:', err.message);
    // If Cloudflare's API is temporarily unreachable, allow human users through rather than hard-locking
    return { success: true, fallbackAllowed: true };
  }
}

module.exports = {
  verifyTurnstileToken,
};
