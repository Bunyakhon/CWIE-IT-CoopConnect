const {
  CaptchaVerificationError,
  verifyTurnstileToken,
} = require("../services/captcha.service");
const {
  CompanyVerificationError,
  getResendableCompanyVerification,
  verifyCompanyEmail,
  recoverCompanyVerification,
} = require("../services/companyVerification.service");
const {
  readRecoveryCapability,
  setRecoveryCookie,
} = require("../services/recruitmentRecovery.service");
const { sendCompanyVerificationEmail } = require("../services/email.service");
const {
  createPublicJobSubmission,
  SubmissionKeyConflictError,
} = require("../services/jobSubmission.service");
const {
  JobSubmissionValidationError,
  validateJobSubmissionPayload,
} = require("../validators/jobSubmission.validator");

function diagnose(stage, status, code, submissionState) {
  if (process.env.NODE_ENV !== 'development') return;
  console.debug('[Recruitment submission]', { endpoint: '/api/job-submissions', stage, status, code, submissionState });
}

function submissionFailure(error, stage) {
  if (error instanceof JobSubmissionValidationError)
    return { status: 400, code: 'RECRUITMENT_VALIDATION', message: 'กรุณาตรวจสอบข้อมูลที่ระบุ', submissionState: 'not_recorded', errors: error.errors };
  if (error instanceof CaptchaVerificationError)
    return { status: error.status, code: error.code, message: error.message, submissionState: 'not_recorded' };
  if (error instanceof SubmissionKeyConflictError)
    return { status: 409, code: error.code, message: error.message, submissionState: 'recorded_with_different_payload' };
  const database = error.original || error.parent;
  if (database?.code === '23514' && database.constraint === 'job_postings_category_check')
    return { status: 503, code: 'RECRUITMENT_CATEGORY_SCHEMA_MISMATCH', submissionState: 'not_recorded',
      message: 'ฐานข้อมูลยังไม่รองรับหมวดงานใหม่ กรุณาติดต่อผู้ดูแลระบบ ข้อมูลในฟอร์มยังคงอยู่' };
  if (stage === 'database' && (/^SequelizeConnection/.test(error.name || '') || (typeof database?.code === 'string' && database.code.startsWith('08'))))
    return { status: 503, code: 'RECRUITMENT_DATABASE_UNAVAILABLE', message: 'ระบบเชื่อมต่อฐานข้อมูลไม่ได้ในขณะนี้ กรุณาลองส่งด้วยคำขอเดิม', submissionState: 'unknown' };
  return { status: 500, code: stage === 'database' ? 'RECRUITMENT_DATABASE_ERROR' : 'RECRUITMENT_SERVER_ERROR',
    message: 'ระบบประมวลผลคำขอไม่สำเร็จ กรุณาลองส่งด้วยคำขอเดิม', submissionState: 'unknown' };
}

function createJobSubmissionHandler(dependencies = {}) {
  const createSubmission =
    dependencies.createSubmission || createPublicJobSubmission;
  const verifyCaptcha = dependencies.verifyCaptcha || verifyTurnstileToken;
  const sendVerificationEmail =
    dependencies.sendVerificationEmail || sendCompanyVerificationEmail;

  return async function createJobSubmission(req, res) {
    res.set('Cache-Control', 'no-store');
    let stage = 'validation';
    try {
      // Full validation precedes the external provider call, so malformed or
      // mass-assignment attempts cannot consume CAPTCHA-provider capacity.
      const payload = validateJobSubmissionPayload(req.body);
      stage = 'captcha';
      await verifyCaptcha(payload.captchaToken, { ip: req.ip });
      stage = 'database';
      const result = await createSubmission(payload);
      stage = 'recovery';
      if (result.recoveryCapability)
        setRecoveryCookie(res, result.recoveryCapability);

      if (result.alreadyRecorded) {
        diagnose('response', 200, 'SUBMISSION_ALREADY_RECORDED', 'recorded');
        return res.status(200).json({ code: 'SUBMISSION_ALREADY_RECORDED', stage: 'response', submissionState: 'recorded',
          message: 'คำขอนี้ถูกบันทึกแล้ว ระบบไม่ได้สร้างข้อมูลซ้ำ กรุณาตรวจสอบอีเมลหรือส่งอีเมลยืนยันอีกครั้ง',
          submission: { id: result.submission.id, status: result.submission.verification_status, jobCount: result.jobPostings.length },
          alreadyRecorded: true, emailSent: false, emailDeliveryUnknown: true,
          verificationRequired: result.submission.verification_status === 'pending_email_verification' });
      }

      stage = 'email';
      let emailSent = true;
      try {
        await sendVerificationEmail({
          to: result.company.email,
          companyName: result.company.name,
          province: result.company.province,
          token: result.verificationToken,
        });
      } catch (error) {
        emailSent = false;
        // Deliberately omit raw tokens, token hashes, CAPTCHA values, and SMTP details.
        diagnose('email', 202, 'VERIFICATION_EMAIL_UNAVAILABLE', 'recorded');
      }

      diagnose('response', emailSent ? 201 : 202, emailSent ? 'SUBMISSION_RECORDED' : 'VERIFICATION_EMAIL_UNAVAILABLE', 'recorded');
      return res.status(emailSent ? 201 : 202).json({
        code: emailSent ? 'SUBMISSION_RECORDED' : 'VERIFICATION_EMAIL_UNAVAILABLE',
        stage: emailSent ? 'response' : 'email', submissionState: 'recorded',
        message: emailSent
          ? "Recruitment submission received. Check the company email to verify it before review."
          : "Recruitment submission was received, but verification email delivery is temporarily unavailable.",
        submission: {
          id: result.submission.id,
          status: result.submission.verification_status,
          jobCount: result.jobPostings.length,
        },
        verificationRequired: true,
        emailSent,
      });
    } catch (error) {
      const { status, ...failure } = submissionFailure(error, stage);
      diagnose(stage, status, failure.code, failure.submissionState);
      return res.status(status).json({ ...failure, stage });
    }
  };
}

function createVerifyEmailHandler(dependencies = {}) {
  const verifyEmail = dependencies.verifyEmail || verifyCompanyEmail;
  return async function verifyJobSubmissionEmail(req, res) {
    try {
      if (
        req.method === "POST" &&
        (!req.body ||
          typeof req.body !== "object" ||
          Array.isArray(req.body) ||
          Object.keys(req.body).some((key) => key !== "token"))
      ) {
        throw new CompanyVerificationError("Invalid verification payload", 400);
      }
      const { submission, jobCount } = await verifyEmail(
        req.method === "POST" ? req.body?.token : req.query.token,
      );
      return res.status(200).json({
        message:
          "Company email verified. Job postings are awaiting staff review.",
        submission: {
          id: submission.id,
          status: submission.verification_status,
          jobCount,
        },
      });
    } catch (error) {
      if (error instanceof CompanyVerificationError) {
        return res.status(error.status).json({ message: error.message });
      }
      console.error("Unable to verify recruitment email");
      return res
        .status(500)
        .json({ message: "Unable to verify email at this time" });
    }
  };
}

function createResendVerificationHandler(dependencies = {}) {
  const getResendableVerification =
    dependencies.getResendableVerification || getResendableCompanyVerification;
  const sendVerificationEmail =
    dependencies.sendVerificationEmail || sendCompanyVerificationEmail;
  const recoverVerification =
    dependencies.recoverVerification || recoverCompanyVerification;

  return async function resendJobSubmissionVerification(req, res) {
    try {
      const { token } = req.body || {};
      if (
        !req.body ||
        typeof req.body !== "object" ||
        Array.isArray(req.body) ||
        Object.keys(req.body).some((key) => key !== "token")
      ) {
        throw new CompanyVerificationError("Invalid resend payload", 400);
      }
      const {
        company,
        submission,
        token: resendToken,
      } = token !== undefined
        ? await getResendableVerification(token)
        : await recoverVerification(readRecoveryCapability(req));
      await sendVerificationEmail({
        to: submission.submitted_email,
        companyName: company.name,
        province: company.province,
        token: resendToken,
      });
      return res.status(200).json({
        code: 'VERIFICATION_EMAIL_SENT', emailSent: true, submissionState: 'recorded',
        message: "Verification email sent.",
        submission: {
          id: submission.id,
          status: submission.verification_status,
        },
      });
    } catch (error) {
      if (error instanceof CompanyVerificationError) {
        return res.status(error.status).json({ code: 'RECRUITMENT_RECOVERY_UNAVAILABLE', message: error.message, submissionState: 'recorded' });
      }
      console.error("Recruitment verification email resend failed");
      return res
        .status(503)
        .json({ code: 'VERIFICATION_EMAIL_UNAVAILABLE', emailSent: false, submissionState: 'recorded', message: "ยังส่งอีเมลยืนยันไม่ได้ กรุณาลองส่งอีเมลอีกครั้งภายหลัง โดยไม่ส่งแบบฟอร์มซ้ำ" });
    }
  };
}

const createJobSubmission = createJobSubmissionHandler();
const verifyJobSubmissionEmail = createVerifyEmailHandler();
const resendJobSubmissionVerification = createResendVerificationHandler();

module.exports = {
  createJobSubmission,
  createJobSubmissionHandler,
  createVerifyEmailHandler,
  createResendVerificationHandler,
  resendJobSubmissionVerification,
  verifyJobSubmissionEmail,
};
