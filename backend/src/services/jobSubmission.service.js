const models = require("../models");
const crypto = require('node:crypto');
const {
  issueEmailVerificationToken,
} = require("./companyVerification.service");
const { issueRecoveryCapability } = require("./recruitmentRecovery.service");

class SubmissionKeyConflictError extends Error {
  constructor() {
    super('คำขอนี้ถูกบันทึกด้วยข้อมูลชุดอื่นแล้ว กรุณาตรวจสอบอีเมลหรือใช้ข้อมูลเดิมในการลองส่งอีกครั้ง');
    this.code = 'SUBMISSION_KEY_CONFLICT';
    this.status = 409;
  }
}

// A public Submission ID must not itself be a resend credential. Derive it from
// an unexposed random request key; knowing the ID cannot reproduce that key.
function publicSubmissionId(key) {
  const hash = crypto.createHash('sha256').update(`fitm-public-submission:v1:${key}`).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

function comparableCompany(company) {
  return [company.name, company.email, company.phone, company.addressNo ?? company.address_no,
    company.moo || null, company.subdistrict, company.district, company.province];
}
function comparableJob(job, workModes) {
  return JSON.stringify([job.title, job.category, job.description, Number(job.quota),
    job.compensation ?? job.compensation_text, Number(job.workDaysPerWeek ?? job.work_days_per_week), [...workModes].sort()]);
}

async function createPublicJobSubmission(
  validatedPayload,
  modelRegistry = models,
  existingTransaction,
) {
  const { Company, JobSubmission, JobPosting, JobPostingWorkMode, sequelize } =
    modelRegistry;
  const submissionId = publicSubmissionId(validatedPayload.submissionKey);

  async function replay(transaction) {
    const submission = await JobSubmission.findByPk(submissionId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!submission) return null;
    const company = await Company.findByPk(submission.company_id, { transaction });
    const jobPostings = await JobPosting.findAll({ where: { submission_id: submission.id, company_id: submission.company_id }, transaction });
    const storedJobs = [];
    for (const job of jobPostings) {
      const modes = await JobPostingWorkMode.findAll({ where: { job_posting_id: job.id }, transaction });
      storedJobs.push(comparableJob(job, modes.map(row => row.mode)));
    }
    const requestedJobs = validatedPayload.jobPostings.map(job => comparableJob(job, job.workModes));
    if (!company || company.archived_at || submission.verification_status === 'cancelled' || submission.submitted_email !== validatedPayload.company.email
      || JSON.stringify(comparableCompany(company)) !== JSON.stringify(comparableCompany(validatedPayload.company))
      || JSON.stringify(storedJobs.sort()) !== JSON.stringify(requestedJobs.sort())) throw new SubmissionKeyConflictError();
    return { company, submission, jobPostings, alreadyRecorded: true, recoveryCapability: issueRecoveryCapability(submission.id) };
  }

  const createRecords = async (transaction) => {
    const previous = await replay(transaction);
    if (previous) return previous;
    const company = await Company.create(
      {
        name: validatedPayload.company.name,
        normalized_name: validatedPayload.company.normalizedName,
        email: validatedPayload.company.email,
        normalized_email: validatedPayload.company.normalizedEmail,
        phone: validatedPayload.company.phone,
        address_no: validatedPayload.company.addressNo,
        moo: validatedPayload.company.moo,
        subdistrict: validatedPayload.company.subdistrict,
        district: validatedPayload.company.district,
        province: validatedPayload.company.province,
      },
      { transaction },
    );

    return createCompanyJobSubmission(company, validatedPayload.jobPostings, modelRegistry, transaction, submissionId);
  };

  if (existingTransaction) return createRecords(existingTransaction);
  try {
    return await sequelize.transaction(createRecords);
  } catch (error) {
    // Concurrent attempts may both see no row. The existing primary key lets
    // only one commit; the losing transaction also rolls back its new Company.
    if (error.name !== 'SequelizeUniqueConstraintError') throw error;
    const previous = await sequelize.transaction(replay);
    if (!previous) throw error;
    return previous;
  }
}

// The caller supplies a server-resolved Company within its ownership transaction.
// Only management's locked, authenticated session may supply existing ownership
// evidence. Public submissions always use the default verification workflow.
async function createCompanyJobSubmission(company, jobs, modelRegistry, transaction, submissionId, ownership = null) {
    if (!transaction || !company?.id) throw new Error("Company transaction is required");
    const verifiedAt = ownership?.verifiedEmailAt;
    const verified = verifiedAt != null && company.email_verified_at != null
      && Number.isFinite(new Date(verifiedAt).getTime())
      && new Date(verifiedAt).getTime() === new Date(company.email_verified_at).getTime();
    if (ownership && !verified) throw new Error('Verified company ownership is required');
    const { JobSubmission, JobPosting, JobPostingWorkMode } = modelRegistry;
    const submission = await JobSubmission.create(
      {
        ...(submissionId ? { id: submissionId } : {}),
        company_id: company.id,
        submitted_email: company.email,
        normalized_submitted_email: company.email.toLowerCase().trim(),
        verification_status: verified ? "verified" : "pending_email_verification",
        // Reuse actual mailbox verification evidence; do not invent a new event.
        ...(verified ? { verified_at: verifiedAt } : {}),
      },
      { transaction },
    );

    const jobPostings = [];
    for (const job of jobs) {
      const jobPosting = await JobPosting.create(
        {
          company_id: company.id,
          submission_id: submission.id,
          title: job.title,
          category: job.category,
          description: job.description,
          quota: job.quota,
          compensation_text: job.compensation,
          work_days_per_week: job.workDaysPerWeek,
          status: verified ? "pending_review" : "pending_email_verification",
        },
        { transaction },
      );
      await JobPostingWorkMode.bulkCreate(
        job.workModes.map((mode) => ({ job_posting_id: jobPosting.id, mode })),
        { transaction },
      );
      jobPostings.push(jobPosting);
    }

    const { token: verificationToken, record: verificationTokenRecord } = verified ? {} :
      await issueEmailVerificationToken(
        { companyId: company.id, submissionId: submission.id },
        { transaction, modelRegistry },
      );

    return {
      company,
      submission,
      jobPostings,
      verificationToken,
      verificationTokenRecord,
      recoveryCapability: verified ? null : issueRecoveryCapability(submission.id),
    };
}

module.exports = { createPublicJobSubmission, createCompanyJobSubmission, SubmissionKeyConflictError };
