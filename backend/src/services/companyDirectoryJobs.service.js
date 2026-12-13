const { createHash, randomUUID } = require('node:crypto');
const { object, uuid, WorkflowError } = require('../validators/roleWorkflow.validator');
const { validateJobPostingsPayload, validateJobPostingUpdatePayload } = require('../validators/jobSubmission.validator');
const { authorizeWorkspace } = require('./coopWorkspaceAccess');
const { f05MutationReady } = require('./f05MutationReadiness');
const { createAuditService } = require('./audit.service');
const { attachCapacity, checkCapacity } = require('./jobCapacity.service');

async function requireDirectoryAudit(m, tx) {
  const ready = await f05MutationReady(m, tx);
  if (!ready.ready) throw new WorkflowError(ready.reason, 503);
}
async function directoryAudit(m, context, actor, row, action, before, after, tx) {
  await createAuditService(m).write('f05', { actor: { id: actor.id, role: context.role }, action,
    resource: { type: action.startsWith('COMPANY_') ? 'company' : 'job_posting', id: row.id, name: row.name || row.title },
    before, after, reason: 'Authenticated directory management', requestId: randomUUID() }, tx);
  if (context.role === 'super_admin' && ['JOB_POSTING_CREATE', 'JOB_POSTING_UPDATE'].includes(action)) await m.AdminAuditLog.create({
    actor_id: actor.id, action: action === 'JOB_POSTING_CREATE' ? 'job-postings.create' : 'job-postings.update',
    target_type: 'job_posting', target_id: row.id, changes: { actor_role: context.role, before, after } }, { transaction: tx });
}
async function managedOrigin(m, id, tx) {
  // Immutable, dual-FK audit is the authority. Client fields and email flags are not.
  return !!await m.F05MutationAudit.findOne({ where: { action: 'JOB_POSTING_CREATE', target_type: 'job_posting', target_id: id }, attributes: ['id'], transaction: tx });
}
async function directoryJobView(m, job, tx) {
  const data = job.get({ plain: true });
  const modes = await m.JobPostingWorkMode.findAll({ where: { job_posting_id: job.id }, attributes: ['mode'], order: [['mode', 'ASC']], transaction: tx });
  const workModes = modes.map(row => row.mode);
  const [view] = await attachCapacity(m, [data], tx);
  return { ...view, workModes, version: createHash('sha256').update(JSON.stringify([data, workModes])).digest('hex') };
}
function jobFields(job) {
  return { title: job.title, category: job.category, description: job.description, quota: job.quota,
    compensation_text: job.compensation, work_days_per_week: job.workDaysPerWeek };
}
function createCompanyDirectoryJobsService(m) {
  async function write(context, companyId, id, input) {
    object(input, id ? ['version', 'job'] : ['jobPostings', 'publish', 'confirmed']);
    if (!id && (input.publish !== undefined && typeof input.publish !== 'boolean' || input.publish === true && input.confirmed !== true)) throw new WorkflowError('กรุณายืนยันการเผยแพร่ประกาศ');
    if (id) uuid(id); else uuid(companyId);
    const jobs = id ? null : validateJobPostingsPayload(input.jobPostings);
    return m.sequelize.transaction({ isolationLevel: 'READ COMMITTED' }, async tx => {
      await m.sequelize.query("SET LOCAL lock_timeout='5s'", { transaction: tx });
      const actor = await authorizeWorkspace(m, context, 'companies.manage', tx, true);
      const publishing = !id && input.publish === true;
      if (publishing) await authorizeWorkspace(m, context, context.role === 'super_admin' ? 'job-postings.review' : 'companies.manage', tx, true);
      await requireDirectoryAudit(m, tx);
      const reference = id ? await m.JobPosting.findByPk(id, { attributes: ['company_id'], transaction: tx }) : null;
      if (id && !reference) throw new WorkflowError('ไม่พบประกาศ', 404);
      const company = await m.Company.findByPk(id ? reference?.company_id : companyId, { transaction: tx, lock: tx.LOCK.UPDATE });
      if (!company || company.archived_at) throw new WorkflowError('ไม่พบสถานประกอบการ', 404);
      if (id) {
        const job = await m.JobPosting.findByPk(id, { transaction: tx, lock: tx.LOCK.UPDATE });
        if (!job || job.archived_at || job.company_id !== company.id) throw new WorkflowError('ประกาศเปลี่ยนแล้ว กรุณาโหลดใหม่', 409);
        const before = await directoryJobView(m, job, tx);
        if (input.version !== before.version) throw new WorkflowError('ข้อมูลเปลี่ยนแล้ว กรุณาเปิดข้อมูลล่าสุดก่อนบันทึก', 409);
        if (['withdrawn', 'expired'].includes(job.status) || job.expires_at && new Date(job.expires_at) <= new Date()) throw new WorkflowError('ประกาศถอนหรือหมดอายุแล้ว กรุณาเพิ่มประกาศใหม่', 409);
        const values = validateJobPostingUpdatePayload(input.job, job.category);
        await checkCapacity(m, job, tx, values.quota);
        await job.update({ ...jobFields(values), ...(job.status === 'rejected' ? { status: 'pending_review', reviewed_at: null, rejection_reason: null } : {}) }, { transaction: tx });
        await m.JobPostingWorkMode.destroy({ where: { job_posting_id: id }, transaction: tx });
        await m.JobPostingWorkMode.bulkCreate(values.workModes.map(mode => ({ job_posting_id: id, mode })), { transaction: tx });
        const after = await directoryJobView(m, job, tx);
        await directoryAudit(m, context, actor, job, 'JOB_POSTING_UPDATE', before, after, tx);
        await authorizeWorkspace(m, context, 'companies.manage', tx, true);
        return { job: after };
      }
      // This is an authenticated source, not mailbox ownership or a public submission.
      // Keep actual verification evidence null and issue no token/email/magic link.
      const submission = await m.JobSubmission.create({ company_id: company.id, submitted_email: company.email,
        normalized_submitted_email: company.email.toLowerCase().trim(), verification_status: 'pending_email_verification' }, { transaction: tx });
      const saved = [];
      for (const value of jobs) {
        const job = await m.JobPosting.create({ ...jobFields(value), company_id: company.id, submission_id: submission.id,
          status: publishing ? 'published' : 'pending_review', ...(publishing ? { published_at: new Date() } : {}) }, { transaction: tx });
        await m.JobPostingWorkMode.bulkCreate(value.workModes.map(mode => ({ job_posting_id: job.id, mode })), { transaction: tx });
        const after = await directoryJobView(m, job, tx);
        await directoryAudit(m, context, actor, job, 'JOB_POSTING_CREATE', {}, { ...after, source: context.role }, tx);
        if (publishing) {
          await directoryAudit(m, context, actor, job, 'JOB_POSTING_PUBLISH', {}, { ...after, source: context.role }, tx);
          if (context.role === 'super_admin') await m.AdminAuditLog.create({ actor_id: actor.id, action: 'job-postings.publish',
            target_type: 'job_posting', target_id: job.id, changes: { actor_role: context.role, direct_publish: true } }, { transaction: tx });
        }
        saved.push(after);
      }
      await authorizeWorkspace(m, context, 'companies.manage', tx, true);
      if (publishing) await authorizeWorkspace(m, context, context.role === 'super_admin' ? 'job-postings.review' : 'companies.manage', tx, true);
      return { jobs: saved, published: publishing };
    });
  }
  async function publish(context, id, input) {
    uuid(id); object(input, ['version', 'confirmed']);
    if (input.confirmed !== true) throw new WorkflowError('กรุณายืนยันการเผยแพร่ประกาศ');
    return m.sequelize.transaction({ isolationLevel: 'READ COMMITTED' }, async tx => {
      await m.sequelize.query("SET LOCAL lock_timeout='5s'", { transaction: tx });
      const permission = context.role === 'super_admin' ? 'job-postings.review' : 'companies.manage';
      const actor = await authorizeWorkspace(m, context, permission, tx, true);
      await requireDirectoryAudit(m, tx);
      const reference = await m.JobPosting.findByPk(id, { attributes: ['company_id'], transaction: tx });
      if (!reference) throw new WorkflowError('ไม่พบประกาศ', 404);
      const company = await m.Company.findByPk(reference.company_id, { transaction: tx, lock: tx.LOCK.UPDATE });
      const job = await m.JobPosting.findByPk(id, { transaction: tx, lock: tx.LOCK.UPDATE });
      if (!company || company.archived_at || !job || job.archived_at || job.company_id !== company.id) throw new WorkflowError('ประกาศไม่พร้อมเผยแพร่', 409);
      if (!await managedOrigin(m, id, tx)) throw new WorkflowError('ประกาศช่องทาง Public ต้องใช้ขั้นตอนยืนยันและพิจารณาเดิม', 409);
      const before = await directoryJobView(m, job, tx);
      if (input.version !== before.version) throw new WorkflowError('ประกาศเปลี่ยนแล้ว กรุณาเปิดข้อมูลล่าสุดก่อนเผยแพร่', 409);
      if (!['pending_email_verification', 'pending_review', 'rejected'].includes(job.status) || job.expires_at && new Date(job.expires_at) <= new Date()) throw new WorkflowError('สถานะประกาศไม่พร้อมเผยแพร่', 409);
      validateJobPostingUpdatePayload({ title: job.title, category: job.category, description: job.description, quota: job.quota,
        compensation: job.compensation_text, workDaysPerWeek: job.work_days_per_week, workModes: before.workModes }, job.category);
      await job.update({ status: 'published', published_at: new Date(), rejection_reason: null }, { transaction: tx });
      const after = await directoryJobView(m, job, tx);
      await directoryAudit(m, context, actor, job, 'JOB_POSTING_PUBLISH', before, after, tx);
      if (context.role === 'super_admin') await m.AdminAuditLog.create({ actor_id: actor.id, action: 'job-postings.publish',
        target_type: 'job_posting', target_id: id, changes: { actor_role: context.role, direct_publish: true, before, after } }, { transaction: tx });
      await authorizeWorkspace(m, context, permission, tx, true);
      return { job: after };
    });
  }
  return { create: (c, companyId, body) => write(c, companyId, null, body), update: (c, id, body) => write(c, null, id, body), publish };
}
module.exports = { createCompanyDirectoryJobsService, directoryJobView, managedOrigin, requireDirectoryAudit, directoryAudit };
