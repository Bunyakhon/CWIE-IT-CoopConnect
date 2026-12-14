const { getRecruitmentSecurityConfig } = require("../config/recruitment");
const { getAllowedOrigins } = require('../config/allowedOrigins');

const TURNSTILE_SITEVERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";

class CaptchaVerificationError extends Error {
  constructor(message, status, category) {
    super(message);
    this.name = "CaptchaVerificationError";
    this.status = status;
    this.category = category;
    this.code = category === 'expired_or_duplicate' ? 'CAPTCHA_EXPIRED_OR_USED'
      : ['missing_token', 'invalid_token_shape', 'verification_failed', 'claim_mismatch'].includes(category) ? 'CAPTCHA_INVALID'
        : 'CAPTCHA_UNAVAILABLE';
  }
}

// Public widget configuration contains only the action, never the secret/key.
// One source for the widget and Siteverify avoids drift after a backend deploy.
function getPublicRecruitmentCaptchaConfig() {
  const action = process.env.TURNSTILE_EXPECTED_ACTION || null;
  if (action !== null && !/^[a-zA-Z0-9_-]{1,32}$/.test(action))
    throw new CaptchaVerificationError('CAPTCHA configuration is unavailable', 503, 'invalid_configuration');
  return { action };
}

function normalizeCaptchaToken(token) {
  if (typeof token !== "string") {
    throw new CaptchaVerificationError(
      "CAPTCHA verification failed",
      400,
      "missing_token",
    );
  }
  const normalized = token.trim();
  if (!normalized || normalized.length > 2048) {
    throw new CaptchaVerificationError(
      "CAPTCHA verification failed",
      400,
      "invalid_token_shape",
    );
  }
  return normalized;
}

async function verifyTurnstileToken(token, requestContext = {}, options = {}) {
  const normalizedToken = normalizeCaptchaToken(token);
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) {
    throw new CaptchaVerificationError(
      "CAPTCHA verification is unavailable",
      503,
      "missing_configuration",
    );
  }

  const { turnstileTimeoutMs } = getRecruitmentSecurityConfig();
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    options.timeoutMs || turnstileTimeoutMs,
  );

  try {
    const form = new URLSearchParams({ secret, response: normalizedToken });
    if (requestContext.ip) form.set("remoteip", requestContext.ip);

    const response = await (options.fetch || fetch)(
      options.url || TURNSTILE_SITEVERIFY_URL,
      {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: form,
        signal: controller.signal,
      },
    );
    if (!response.ok) {
      throw new CaptchaVerificationError(
        "CAPTCHA verification is unavailable",
        503,
        "provider_http_error",
      );
    }

    let result;
    try {
      result = await response.json();
    } catch {
      throw new CaptchaVerificationError(
        "CAPTCHA verification is unavailable",
        503,
        "malformed_response",
      );
    }
    if (!result || result.success !== true) {
      const duplicate = Array.isArray(result?.['error-codes']) && result['error-codes'].includes('timeout-or-duplicate');
      if (Array.isArray(result?.['error-codes']) && result['error-codes'].some(code => ['missing-input-secret', 'invalid-input-secret', 'internal-error'].includes(code)))
        throw new CaptchaVerificationError('CAPTCHA verification is unavailable', 503, 'provider_configuration_or_error');
      throw new CaptchaVerificationError(
        duplicate ? 'การยืนยันหมดอายุหรือถูกใช้แล้ว กรุณายืนยันความปลอดภัยใหม่' : "CAPTCHA verification failed",
        403,
        duplicate ? 'expired_or_duplicate' : "verification_failed",
      );
    }

    const expectedHostname = process.env.TURNSTILE_EXPECTED_HOSTNAME;
    const allowedHostnames = new Set([expectedHostname]);
    const loopbackHostnames = ['localhost', '127.0.0.1'];
    // Reuse the existing development-origin policy. Production and configured
    // non-loopback hosts retain exact matching; the Provider must still succeed.
    if (process.env.NODE_ENV === 'development' && loopbackHostnames.includes(expectedHostname)) {
      for (const origin of getAllowedOrigins()) {
        const hostname = new URL(origin).hostname;
        if (loopbackHostnames.includes(hostname)) allowedHostnames.add(hostname);
      }
    }
    const expectedAction = getPublicRecruitmentCaptchaConfig().action;
    if (
      (expectedHostname && !allowedHostnames.has(result.hostname)) ||
      (expectedAction && result.action !== expectedAction)
    ) {
      throw new CaptchaVerificationError(
        "CAPTCHA verification failed",
        403,
        "claim_mismatch",
      );
    }

    return true;
  } catch (error) {
    if (error instanceof CaptchaVerificationError) throw error;
    const category =
      error && error.name === "AbortError"
        ? "timeout"
        : "provider_network_error";
    throw new CaptchaVerificationError(
      "CAPTCHA verification is unavailable",
      503,
      category,
    );
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = {
  CaptchaVerificationError,
  verifyTurnstileToken,
  getPublicRecruitmentCaptchaConfig,
};
