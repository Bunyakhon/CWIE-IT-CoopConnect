const { WorkflowError, uuid, decisionPayload } = require('../validators/roleWorkflow.validator');
const { authorizeWorkspace } = require('./coopWorkspaceAccess');
async function jobReviewReady(m, transaction) {
  const [columns] = await m.sequelize.query("SELECT attname,attnotnull,format_type(atttypid,atttypmod) type FROM pg_attribute WHERE attrelid='public.job_posting_reviews'::regclass AND attname IN ('department_staff_id','super_admin_id') AND NOT attisdropped", {transaction});
  if(columns.length!==2||columns.some(c=>c.attnotnull||c.type!=='uuid'))return false;
  const [constraints]=await m.sequelize.query("SELECT conname,convalidated,pg_get_constraintdef(oid,true) definition,pg_get_expr(conbin,conrelid) expression FROM pg_constraint WHERE conrelid='public.job_posting_reviews'::regclass",{transaction});
  const xor='(((department_staff_id IS NOT NULL) AND (super_admin_id IS NULL)) OR ((department_staff_id IS NULL) AND (super_admin_id IS NOT NULL)))';
  return constraints.every(c=>c.convalidated)&&constraints.some(c=>c.conname==='job_reviews_exactly_one_actor_check'&&c.expression===xor)
    &&['FOREIGN KEY (super_admin_id) REFERENCES super_admins(id) ON UPDATE CASCADE ON DELETE RESTRICT','FOREIGN KEY (department_staff_id) REFERENCES department_staffs(id) ON UPDATE CASCADE ON DELETE RESTRICT','FOREIGN KEY (job_posting_id) REFERENCES job_postings(id) ON UPDATE CASCADE ON DELETE RESTRICT','PRIMARY KEY (id)'].every(d=>constraints.some(c=>c.definition===d))
    &&['job_reviews_reason_check','job_reviews_transition_check'].every(n=>constraints.some(c=>c.conname===n));
}
function actorProjection(review) {
  const r = typeof review.get === 'function' ? review.get({ plain: true }) : review;
  const actor = r.super_admin_id ? r.superAdmin : r.staff;
  return { ...r, actor_role: r.super_admin_id ? 'super_admin' : 'department_staff',
    actor_display_name: (actor ? [actor.first_name, actor.last_name].filter(Boolean).join(' ') : '') || (r.super_admin_id ? 'ผู้ดูแลระบบ' : 'เจ้าหน้าที่') };
}
async function reviewHistory(m, id, transaction, publicView = false) {
  const ready = await jobReviewReady(m, transaction);
  const rows = await m.JobPostingReview.findAll({ where: { job_posting_id: id },
    attributes: ['department_staff_id', ...(ready ? ['super_admin_id'] : []), 'from_status', 'to_status', 'decision', 'reason', 'createdAt'],
    include: [{ model: m.DepartmentStaff, as: 'staff', attributes: ['first_name', 'last_name'] },
      ...(ready ? [{ model: m.SuperAdmin, as: 'superAdmin', attributes: ['first_name', 'last_name'] }] : [])],
    order: [['created_at', 'ASC'], ['id', 'ASC']], transaction });
  return rows.map(row => { const r = actorProjection(row); return publicView ? { actor_role: r.actor_role,
    actor_display_name: r.actor_role === 'super_admin' ? 'ผู้ดูแลระบบ' : 'เจ้าหน้าที่', decision: r.decision, reason: r.reason,
    from_status: r.from_status, to_status: r.to_status, createdAt: r.createdAt } : r; });
}
function createJobReviewService(m) {
  return { async review(context, id, decision, body) {
    if(!['department_staff','super_admin'].includes(context?.role))throw new WorkflowError('ไม่มีสิทธิ์พิจารณาประกาศ',403);
    uuid(id); const { version, ...decisionBody } = body || {};
    const reason = decisionPayload(decisionBody, decision);
    if (!['approve', 'reject'].includes(decision)) throw new WorkflowError('Unsupported review decision');
    return m.sequelize.transaction(async transaction => {
      await m.sequelize.query("SET LOCAL lock_timeout='5s'", { transaction });
      const principal = await authorizeWorkspace(m, context, context.role === 'super_admin' ? 'job-postings.review' : 'companies.manage', transaction, true);
      if (!await jobReviewReady(m, transaction)) throw Object.assign(new WorkflowError('รอ Schema ผู้พิจารณาที่เข้ากันได้', 503), { code: 'JOB_REVIEW_SCHEMA_NOT_READY' });
      const job = await m.JobPosting.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!job || job.archived_at) throw new WorkflowError('Job posting was not found', 404);
      if (job.status !== 'pending_review' || (job.expires_at && job.expires_at <= new Date())) throw new WorkflowError('Job is no longer eligible for review', 409);
      const submission = await m.JobSubmission.findByPk(job.submission_id, { transaction });
      const directory = require('./companyDirectoryJobs.service');
      const managed = await directory.managedOrigin(m, id, transaction);
      const before = await directory.directoryJobView(m, job, transaction);
      if ((managed || version !== undefined) && version !== before.version) throw new WorkflowError('ประกาศเปลี่ยนแล้ว กรุณาเปิดรายละเอียดล่าสุดก่อนยืนยัน', 409);
      if (!submission || submission.verification_status !== 'verified' && !managed) throw new WorkflowError('Submission email must be verified before review', 409);
      if (decision === 'approve') {
        // Revalidate complete content on direct publication; legacy values may remain unchanged.
        require('../validators/jobSubmission.validator').validateJobPostingUpdatePayload({ title: job.title, category: job.category,
          description: job.description, quota: job.quota, compensation: job.compensation_text,
          workDaysPerWeek: job.work_days_per_week, workModes: before.workModes }, job.category);
        await directory.requireDirectoryAudit(m, transaction);
      }
      const now = new Date(), status = decision === 'approve' ? 'published' : 'rejected';
      await job.update({ status, reviewed_at: now, published_at: decision === 'approve' ? now : null, rejection_reason: decision === 'reject' ? reason : null }, { transaction });
      const review = await m.JobPostingReview.create({ job_posting_id: id,
        department_staff_id: context.role === 'department_staff' ? principal.id : null,
        super_admin_id: context.role === 'super_admin' ? principal.id : null,
        from_status: 'pending_review', to_status: status, decision, reason }, { transaction });
      if (decision === 'approve') await directory.directoryAudit(m, context, principal, job, 'JOB_POSTING_PUBLISH', before, await directory.directoryJobView(m, job, transaction), transaction);
      if (context.role === 'super_admin') await m.AdminAuditLog.create({ actor_id: principal.id, action: `job-postings.${decision}`,
        target_type: 'job_posting', target_id: id, changes: { actor_role: 'super_admin', decision, review_id: review.id, reason_recorded: Boolean(reason) } }, { transaction });
      await authorizeWorkspace(m, context, context.role === 'super_admin' ? 'job-postings.review' : 'companies.manage', transaction);
      return { job, review };
    });
  } };
}
module.exports = { createJobReviewService, jobReviewReady, reviewHistory, actorProjection };
