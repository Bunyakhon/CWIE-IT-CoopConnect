import { apiRequest } from "./client.js";

export const getRecruitmentCaptchaConfig = () => apiRequest('/api/job-submissions/captcha-config', { auth: false });

export async function submitRecruitment(payload) {
  const response = await apiRequest("/api/job-submissions", {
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
  const response = await apiRequest(
    "/api/job-submissions/verify-email",
    { method: "POST", body: { token }, auth: false, returnResponse: true },
  );

  return { status: response.status, data: response.data };
}

export function resendRecruitmentVerification() {
  return apiRequest("/api/job-submissions/resend-verification", {
    method: "POST", body: {}, auth: false, withCredentials: true, timeout: 60000,
  });
}
