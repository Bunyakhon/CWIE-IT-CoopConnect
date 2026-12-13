const { CaptchaVerificationError, verifyTurnstileToken } = require('../services/captcha.service');
const { JobSubmissionValidationError, validateJobPostingsPayload } = require('../validators/jobSubmission.validator');
const { readSessionCookie, setSessionCookie, clearSessionCookie, fail } = require('../services/companyManagementSession.service');
const { body } = require('../services/companyManagement.service');
const { setRecoveryCookie } = require('../services/recruitmentRecovery.service');
const { CompanyVerificationError } = require('../services/companyVerification.service');

function createCompanyManagementController({ sessions, service, email = require('../services/email.service') }) {
  const handle = action => async (req, res) => {
    try { await action(req, res, readSessionCookie(req)); }
    catch (error) {
      // A delayed 401 must not erase a newer cookie issued in another tab.
      // Invalid credentials remain unusable in DB; explicit logout clears it.
      const safe = error instanceof JobSubmissionValidationError || error instanceof CaptchaVerificationError || error instanceof CompanyVerificationError || /^COMPANY_/.test(error.code || '');
      const conflict = error.name === 'SequelizeUniqueConstraintError' || ['40001', '40P01'].includes(error.parent?.code);
      const status = safe ? error.status : conflict ? 409 : 503;
      res.status(status).json({ code: safe ? error.code || 'COMPANY_INPUT_INVALID' : conflict ? 'COMPANY_CONFLICT' : 'COMPANY_UNAVAILABLE',
        message: safe ? error.message : conflict ? 'ข้อมูลเปลี่ยนพร้อมกัน กรุณาเปิดข้อมูลล่าสุด' : 'ยังดำเนินการไม่ได้ กรุณาลองใหม่ภายหลัง',
        ...(error instanceof JobSubmissionValidationError ? { errors: error.errors } : {}) });
    }
  };
  async function context(req, raw) {
    const current = await service.me(raw);
    if (req.get('X-Company-Context') !== current.company.id)
      fail(409, 'COMPANY_CONTEXT_CHANGED', 'บริษัทที่เปิดอยู่เปลี่ยนแล้ว กรุณาเปิดพื้นที่จัดการใหม่');
  }
  const data = (action, scoped = true) => handle(async (req, res, raw) => {
    if (scoped) await context(req, raw);
    res.json(await action(req, raw));
  });
  return {
    requestLink: handle(async (req, res) => {
      body(req.body, ['email', 'captchaToken']);
      if (typeof req.body.email !== 'string' || req.body.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(req.body.email.trim()))
        fail(400, 'COMPANY_EMAIL_INVALID', 'กรุณาระบุอีเมลที่ถูกต้อง');
      await verifyTurnstileToken(req.body.captchaToken, { ip: req.ip });
      // Send the identical response before lookup/SMTP to avoid mailbox lookup
      // and delivery timing becoming an unauthenticated enumeration channel.
      res.status(202).json({ message: 'หากอีเมลนี้มีข้อมูลบริษัทที่ยืนยันแล้ว ระบบจะส่งลิงก์จัดการให้ กรุณาตรวจสอบอีเมลและโฟลเดอร์สแปม' });
      try { await sessions.requestLink(req.body.email.trim().toLowerCase(), email.sendCompanyManagementEmail); }
      catch { console.error('Company management link delivery unavailable'); }
    }),
    exchange: handle(async (req, res, raw) => {
      body(req.body, ['token']);
      const session = await sessions.exchange(req.body.token, raw);
      setSessionCookie(res, session.raw, session.expiresAt);
      res.json({ expires_at: session.expiresAt });
    }),
    logout: handle(async (req, res, raw) => { body(req.body, []); await sessions.logout(raw); clearSessionCookie(res); res.json({ logged_out: true }); }),
    me: data((req, raw) => service.me(raw), false),
    updateCompany: data((req, raw) => service.updateCompany(raw, req.body)),
    summary: data((req, raw) => service.summary(raw)),
    jobs: data((req, raw) => service.jobs(raw, req.query)),
    detail: data((req, raw) => service.detail(raw, req.params.id)),
    updateJob: data((req, raw) => service.updateJob(raw, req.params.id, req.body)),
    withdrawJob: data((req, raw) => service.withdrawJob(raw, req.params.id, req.body)),
    resendSubmission: handle(async (req, res, raw) => {
      await context(req, raw);
      const result = await service.resendSubmission(raw, req.params.id, req.body);
      try { await email.sendCompanyVerificationEmail({ to: result.submission.submitted_email, companyName: result.company.name, province: result.company.province, token: result.token }); }
      catch { fail(503, 'COMPANY_EMAIL_UNAVAILABLE', 'ยังส่งอีเมลไม่ได้ กรุณารอแล้วลองส่งอีเมลอีกครั้ง ไม่ต้องส่งประกาศซ้ำ'); }
      res.json({ message: 'ส่งอีเมลยืนยันชุดประกาศแล้ว' });
    }),
    createSubmission: handle(async (req, res, raw) => {
      body(req.body, ['jobPostings', 'captchaToken', 'submissionKey']);
      validateJobPostingsPayload(req.body.jobPostings);
      // Authenticate before contacting the provider; recheck session under the
      // creation transaction after the external CAPTCHA call.
      await context(req, raw);
      await verifyTurnstileToken(req.body.captchaToken, { ip: req.ip });
      const result = await service.createSubmission(raw, req.body);
      if (result.recoveryCapability) setRecoveryCookie(res, result.recoveryCapability);
      if (result.alreadyRecorded) {
        return res.json({ submission: { id: result.submission.id, status: result.submission.verification_status, jobCount: result.jobCount },
          alreadyRecorded: true, emailSent: false, verificationRequired: result.submission.verification_status !== 'verified' });
      }
      if (result.submission.verification_status === 'verified') {
        return res.status(201).json({ submission: { id: result.submission.id, status: 'verified', jobCount: result.jobPostings.length },
          jobStatus: 'pending_review', emailSent: false, verificationRequired: false });
      }
      let emailSent = true;
      try { await email.sendCompanyVerificationEmail({ to: result.company.email, companyName: result.company.name, province: result.company.province, token: result.verificationToken }); }
      catch { emailSent = false; console.error('Company submission verification delivery unavailable'); }
      res.status(emailSent ? 201 : 202).json({ submission: { id: result.submission.id, status: result.submission.verification_status, jobCount: result.jobPostings.length }, emailSent, verificationRequired: true });
    }),
  };
}
module.exports = { createCompanyManagementController };
