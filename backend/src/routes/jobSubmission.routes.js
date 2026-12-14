const express = require("express");
const { isRecruitmentSubmissionEnabled } = require("../config/recruitment");
const { getAllowedOrigins } = require('../config/allowedOrigins');
const {
  createJobSubmission,
  resendJobSubmissionVerification,
  verifyJobSubmissionEmail,
  createJobSubmissionHandler,
  createResendVerificationHandler,
  createVerifyEmailHandler,
} = require("../controllers/jobSubmission.controller");
const {
  createResendRateLimiter,
  createSubmissionRateLimiter,
} = require("../middlewares/recruitmentRateLimit.middleware");

function requireRecruitmentSubmissionEnabled(req, res, next) {
  if (!isRecruitmentSubmissionEnabled()) {
    return res.status(503).json({
      code: 'RECRUITMENT_DISABLED', stage: 'availability', submissionState: 'not_recorded',
      message: "Recruitment submission is temporarily unavailable",
    });
  }
  return next();
}

function createJobSubmissionRouter(dependencies = {}) {
  const router = express.Router();
  router.get('/job-categories', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ categories: require('../constants/jobCategories').JOB_CATEGORIES });
  });
  router.get('/captcha-config', (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { res.json(require('../services/captcha.service').getPublicRecruitmentCaptchaConfig()); }
    catch { res.status(503).json({ code: 'CAPTCHA_UNAVAILABLE', message: 'ยังโหลดการตั้งค่าการยืนยันความปลอดภัยไม่ได้' }); }
  });
  router.post(
    "/",
    requireRecruitmentSubmissionEnabled,
    createSubmissionRateLimiter(),
    dependencies.createSubmission
      ? createJobSubmissionHandler(dependencies)
      : createJobSubmission,
  );
  const verifyEmail = dependencies.verifyEmail
    ? createVerifyEmailHandler(dependencies)
    : verifyJobSubmissionEmail;
  router.get("/verify-email", verifyEmail);
  router.post("/verify-email", verifyEmail);
  router.post(
    "/resend-verification",
    requireRecruitmentSubmissionEnabled,
    createResendRateLimiter(),
    (req, res, next) => {
      // Reuse CORS's configured origin and its explicit development aliases.
      if (
        req.body?.token === undefined &&
        (!process.env.FRONTEND_URL ||
          !getAllowedOrigins().has(req.headers.origin))
      ) {
        return res
          .status(403)
          .json({ code: 'RECRUITMENT_RESEND_ORIGIN', message: "Resend origin is not allowed" });
      }
      next();
    },
    dependencies.recoverVerification
      ? createResendVerificationHandler(dependencies)
      : resendJobSubmissionVerification,
  );
  return router;
}

module.exports = createJobSubmissionRouter();
module.exports.createJobSubmissionRouter = createJobSubmissionRouter;
