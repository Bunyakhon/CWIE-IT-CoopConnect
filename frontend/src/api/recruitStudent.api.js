import { apiRequest, API_BASE_URL } from "./client.js";

// Keep recruitment/company cookies same-site on either supported local origin.
// Scope this adapter to these public flows; all other API clients stay unchanged.
export function recruitmentRequest(path, options = {}) {
  let baseURL = API_BASE_URL;
  const loopbackHostnames = ['localhost', '127.0.0.1'];
  if (import.meta.env.DEV && typeof window !== 'undefined' && loopbackHostnames.includes(window.location.hostname)) {
    try {
      const url = new URL(API_BASE_URL, window.location.origin);
      if (loopbackHostnames.includes(url.hostname) && url.protocol === window.location.protocol
        && !url.username && !url.password) {
        url.hostname = window.location.hostname;
        baseURL = url.href;
      }
    } catch { /* Retain the configured client behavior for an invalid base URL. */ }
  }
  return apiRequest(path, { baseURL, ...options });
}

export const getRecruitmentCaptchaConfig = () => recruitmentRequest('/api/job-submissions/captcha-config', { auth: false });

export async function submitRecruitment(payload) {
  const response = await recruitmentRequest("/api/job-submissions", {
    method: "POST",
    body: payload,
    auth: false,
    withCredentials: true,
    returnResponse: true,
    timeout: 60000,
  });

  const data = response.data;
  if (![200, 201, 202].includes(response.status) || !data?.submission
    || typeof data.submission.id !== 'string' || !Number.isInteger(data.submission.jobCount) || data.submission.jobCount < 1
    || !['pending_email_verification', 'verified', 'expired', 'cancelled'].includes(data.submission.status)
    || typeof data.emailSent !== 'boolean' || typeof data.verificationRequired !== 'boolean'
    || (response.status === 200 && data.alreadyRecorded !== true)
    || (response.status === 201 && data.emailSent !== true)
    || (response.status === 202 && data.emailSent !== false)) {
    throw Object.assign(new Error('รูปแบบผลตอบกลับการส่งข้อมูลไม่ถูกต้อง กรุณาลองส่งด้วยคำขอเดิม'), {
      status: response.status, data: { code: 'RECRUITMENT_RESPONSE_INVALID', submissionState: 'unknown' },
    });
  }
  return { status: response.status, data: response.data };
}

export async function verifyRecruitmentEmail(token) {
  const response = await recruitmentRequest(
    "/api/job-submissions/verify-email",
    { method: "POST", body: { token }, auth: false, returnResponse: true },
  );

  return { status: response.status, data: response.data };
}

export function resendRecruitmentVerification() {
  return recruitmentRequest("/api/job-submissions/resend-verification", {
    method: "POST", body: {}, auth: false, withCredentials: true, timeout: 60000,
  });
}
