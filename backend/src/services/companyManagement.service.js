const crypto = require('node:crypto');
const { Op } = require('sequelize');
const { validateCompanyProfilePayload, validateJobPostingsPayload, validateJobPostingUpdatePayload, JobSubmissionValidationError } = require('../validators/jobSubmission.validator');
const { createCompanyJobSubmission } = require('./jobSubmission.service');
const { issueRecoveryCapability } = require('./recruitmentRecovery.service');
const { recoverCompanyVerification } = require('./companyVerification.service');
const { fail } = require('./companyManagementSession.service');
const STATUSES = ['pending_email_verification', 'pending_review', 'published', 'rejected', 'withdrawn', 'expired'];
const uuid = id => { if (typeof id !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) fail(404, 'COMPANY_JOB_UNAVAILABLE', 'ไม่พบข้อมูลในบริษัทนี้'); return id; };
function body(input, fields) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !fields.includes(key)))
    fail(400, 'COMPANY_INPUT_INVALID', 'ข้อมูลที่ส่งไม่ถูกต้องหรือมีฟิลด์ที่ไม่อนุญาต');
}
const version = data => crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex');
function expected(value, actual) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) fail(400, 'COMPANY_VERSION_REQUIRED', 'กรุณาเปิดข้อมูลล่าสุดก่อนบันทึก');
  if (value !== actual) fail(409, 'COMPANY_STALE_UPDATE', 'ข้อมูลเปลี่ยนแล้ว กรุณาปิดหน้าต่างแล้วเปิดข้อมูลล่าสุดก่อนบันทึก');
}
function companyView(row) {
  const data = { id: row.id, name: row.name, email: row.email, email_verified_at: row.email_verified_at,
    phone: row.phone, addressNo: row.address_no, moo: row.moo, subdistrict: row.subdistrict, district: row.district, province: row.province,
    updated_at: row.updatedAt };
  return { ...data, version: version(data) };
}
function jobFields(job) {
  return { title: job.title, category: job.category, description: job.description, quota: job.quota,
    compensation_text: job.compensation, work_days_per_week: job.workDaysPerWeek };
}
function createCompanyManagementService(m, sessions) {
  const withSession = sessions.withSession;
  async function jobView(row, tx) {
    const data = row.get({ plain: true });
    const modes = await m.JobPostingWorkMode.findAll({ where: { job_posting_id: row.id }, attributes: ['mode'], order: [['mode', 'ASC']], transaction: tx });
    const workModes = modes.map(item => item.mode);
    const expired = !!data.expires_at && new Date(data.expires_at).getTime() <= Date.now();
    const editable = !expired && ['pending_email_verification', 'pending_review', 'rejected'].includes(data.status);
    // Published editing requires immutable content revisions for reviewed evidence.
    // Preserve the existing review/history contract until that policy is approved.
    const [capacityView] = await require('./jobCapacity.service').attachCapacity(m, [data], tx);
    return { ...capacityView, workModes, version: version([data, workModes]), can_edit: editable,
      can_withdraw: !['withdrawn', 'expired'].includes(data.status), time_expired: expired };
  }
  async function ownedJob(company, id, tx, lock = false) {
    const job = await m.JobPosting.findOne({ where: { id: uuid(id), company_id: company.id, archived_at:null }, transaction: tx,
      ...(lock ? { lock: tx.LOCK.UPDATE } : {}) });
    if (!job) fail(404, 'COMPANY_JOB_UNAVAILABLE', 'ไม่พบประกาศในบริษัทนี้');
    return job;
  }
  function me(raw) { return withSession(raw, async ({ company, record }) => ({ company: companyView(company), expires_at: record.expires_at })); }
  function updateCompany(raw, input) {
    body(input, ['version', 'company']);
    return withSession(raw, async ({ company, tx }) => {
      expected(input.version, companyView(company).version);
      const values = validateCompanyProfilePayload(input.company, company.email);
      await company.update({ name: values.name, normalized_name: values.normalizedName, phone: values.phone,
        address_no: values.addressNo, moo: values.moo, subdistrict: values.subdistrict, district: values.district, province: values.province }, { transaction: tx });
      return { company: companyView(company) };
    });
  }
  function summary(raw) {
    return withSession(raw, async ({ company, tx }) => {
      const rows = await m.JobPosting.findAll({ where: { company_id: company.id, archived_at:null }, attributes: ['status', [m.sequelize.fn('COUNT', m.sequelize.col('id')), 'count']],
        group: ['status'], raw: true, transaction: tx });
      const counts = Object.fromEntries(STATUSES.map(status => [status, 0]));
      for (const row of rows) counts[row.status] = Number(row.count);
      return { total: Object.values(counts).reduce((sum, count) => sum + count, 0), counts };
    });
  }
  function jobs(raw, query) {
    body(query, ['page', 'limit', 'q', 'status']);
    if (query.page !== undefined && (typeof query.page !== 'string' || query.page.trim() !== query.page || !/^[1-9][0-9]{0,5}$/.test(query.page))) fail(400, 'COMPANY_PAGE_INVALID', 'หน้าไม่ถูกต้อง');
    if (query.limit !== undefined && (typeof query.limit !== 'string' || query.limit.trim() !== query.limit || !/^[1-9][0-9]?$/.test(query.limit) || Number(query.limit) > 50))
      fail(400, 'COMPANY_LIMIT_INVALID', 'จำนวนรายการต่อหน้าต้องเป็นจำนวนเต็มระหว่าง 1 ถึง 50');
    const limit = query.limit === undefined ? 10 : Number(query.limit);
    if (query.q !== undefined && (typeof query.q !== 'string' || query.q.length > 100)) fail(400, 'COMPANY_SEARCH_INVALID', 'คำค้นหาไม่ถูกต้อง');
    if (query.status && !STATUSES.includes(query.status)) fail(400, 'COMPANY_STATUS_INVALID', 'สถานะไม่ถูกต้อง');
    if (query.status !== undefined && typeof query.status !== 'string') fail(400, 'COMPANY_STATUS_INVALID', 'สถานะไม่ถูกต้อง');
    return withSession(raw, async ({ company, tx }) => {
      const where = { company_id: company.id, archived_at:null };
      if (query.status) where.status = query.status;
      if (query.q?.trim()) where.title = { [Op.iLike]: `%${query.q.trim().replace(/[\\%_]/g, '\\$&')}%` };
      const total = await m.JobPosting.count({ where, transaction: tx });
      const totalPages = Math.ceil(total / limit), page = Math.min(Number(query.page || 1), totalPages || 1);
      const rows = await m.JobPosting.findAll({ where, order: [['submitted_at', 'DESC'], ['id', 'ASC']], limit, offset: (page - 1) * limit, transaction: tx });
      const items = [];
      for (const row of rows) items.push(await jobView(row, tx));
      return { items, pagination: { page, pageSize: limit, totalItems: total, totalPages } };
    });
  }
  function detail(raw, id) {
    return withSession(raw, async ({ company, tx }) => {
      const job = await ownedJob(company, id, tx);
      const reviews = await require('./jobReview.service').reviewHistory(m, job.id, tx, true);
      return { job: await jobView(job, tx), reviews };
    });
  }
  function createSubmission(raw, input) {
    body(input, ['jobPostings', 'captchaToken', 'submissionKey']);
    const submissionKey = uuid(input.submissionKey);
    const jobs = validateJobPostingsPayload(input.jobPostings);
    if (typeof input.captchaToken !== 'string' || !input.captchaToken.trim() || input.captchaToken.length > 2048)
      throw new JobSubmissionValidationError([{ path: 'captchaToken', message: 'CAPTCHA is required' }]);
    return withSession(raw, async ({ company, tx }) => {
      // A browser-generated UUID identifies this submission attempt. Company
      // scope still comes exclusively from the session; no identity auto-link.
      const previous = await m.JobSubmission.findOne({ where: { id: submissionKey, company_id: company.id }, transaction: tx });
      if (previous) return { company, submission: previous, alreadyRecorded: true,
        jobCount: await m.JobPosting.count({ where: { submission_id: previous.id, company_id: company.id }, transaction: tx }),
        recoveryCapability: previous.verification_status === 'verified' ? null : issueRecoveryCapability(previous.id) };
      // withSession rechecks and locks Company + active mailbox-bound credential
      // after CAPTCHA. Never derive verification/ownership/status from input.
      return createCompanyJobSubmission(company, jobs, m, tx, submissionKey, { verifiedEmailAt: company.email_verified_at });
    });
  }
  function updateJob(raw, id, input) {
    body(input, ['version', 'job']);
    return m.sequelize.transaction({ isolationLevel: 'READ COMMITTED' }, transaction => withSession(raw, async ({ company, tx }) => {
      const job = await ownedJob(company, id, tx, true), current = await jobView(job, tx);
      expected(input.version, current.version);
      if (!current.can_edit) fail(409, 'COMPANY_JOB_NOT_EDITABLE', 'แก้ไขได้เฉพาะประกาศรอยืนยันอีเมล รอพิจารณา หรือปฏิเสธที่ยังไม่หมดอายุ ประกาศเผยแพร่แล้วถอนได้หรือเพิ่มตำแหน่งใหม่');
      const values = validateJobPostingUpdatePayload(input.job, job.category);
      await require('./jobCapacity.service').checkCapacity(m, job, tx, values.quota);
      // No submission lock here: verification locks Submission before Company.
      const submission = await m.JobSubmission.findOne({ where: { id: job.submission_id, company_id: company.id }, transaction: tx });
      if (!submission || !['pending_email_verification', 'verified'].includes(submission.verification_status))
        fail(409, 'COMPANY_SUBMISSION_UNAVAILABLE', 'ชุดประกาศนี้ไม่พร้อมแก้ไข');
      const next = submission.verification_status === 'verified' ? 'pending_review' : 'pending_email_verification';
      await job.update({ ...jobFields(values), status: next, reviewed_at: null, published_at: null, rejection_reason: null }, { transaction: tx });
      await m.JobPostingWorkMode.destroy({ where: { job_posting_id: job.id }, transaction: tx });
      await m.JobPostingWorkMode.bulkCreate(values.workModes.map(mode => ({ job_posting_id: job.id, mode })), { transaction: tx });
      return { job: await jobView(job, tx) };
    }, transaction));
  }
  function withdrawJob(raw, id, input) {
    body(input, ['version']);
    return withSession(raw, async ({ company, tx }) => {
      const job = await ownedJob(company, id, tx, true), current = await jobView(job, tx);
      expected(input.version, current.version);
      if (!current.can_withdraw) fail(409, 'COMPANY_JOB_NOT_WITHDRAWABLE', 'ประกาศถูกถอนหรือหมดอายุแล้ว');
      await job.update({ status: 'withdrawn', withdrawn_at: new Date() }, { transaction: tx });
      return { job: await jobView(job, tx) };
    });
  }
  async function resendSubmission(raw, id, input) {
    body(input, []); uuid(id);
    await me(raw);
    // Reuse recovery with an owner check in the same transaction, after locking
    // Submission. This preserves verification's Submission -> Company order.
    return recoverCompanyVerification(id, m, { authorize: (submission, tx) => withSession(raw, ({ company }) => {
      if (!submission || submission.company_id !== company.id) fail(404, 'COMPANY_SUBMISSION_UNAVAILABLE', 'ไม่พบชุดประกาศในบริษัทนี้');
    }, tx) });
  }
  return { me, updateCompany, summary, jobs, detail, createSubmission, updateJob, withdrawJob, resendSubmission };
}
module.exports = { createCompanyManagementService, body };
