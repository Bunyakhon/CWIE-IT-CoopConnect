const { QueryTypes } = require('sequelize');
const { createHash } = require('node:crypto');
const { object, uuid, WorkflowError } = require('../validators/roleWorkflow.validator');
const { validateCompanyProfilePayload, JobSubmissionValidationError } = require('../validators/jobSubmission.validator');
const { READABLE_JOB_CATEGORIES } = require('../constants/jobCategories');
const { authorizeWorkspace } = require('./coopWorkspaceAccess');
const { attachCapacity } = require('./jobCapacity.service');
const { directoryJobView, managedOrigin, requireDirectoryAudit, directoryAudit } = require('./companyDirectoryJobs.service');
const JOB_STATUSES = ['pending_email_verification', 'pending_review', 'published', 'rejected', 'withdrawn', 'expired'];
const COMPANY_ATTRIBUTES = ['id', 'name', 'email', 'phone', 'address_no', 'moo', 'subdistrict', 'district', 'province', 'email_verified_at', 'archived_at', 'createdAt', 'updatedAt'];
const COMPANY_SELECT = 'c.id,c.name,c.email,c.phone,c.address_no,c.moo,c.subdistrict,c.district,c.province,c.email_verified_at,c.created_at,c.updated_at';
const JOB_ATTRIBUTES = ['id', 'company_id', 'submission_id', 'title', 'category', 'description', 'quota', 'compensation_text', 'work_days_per_week', 'status', 'submitted_at', 'reviewed_at', 'published_at', 'expires_at', 'rejection_reason', 'archived_at'];
function string(query, key, max = 100) {
  if (query[key] === undefined) return '';
  if (typeof query[key] !== 'string' || query[key].length > max) throw new WorkflowError('ตัวกรองไม่ถูกต้อง');
  return query[key].trim();
}
function directoryQuery(query = {}, job = false) {
  object(query, ['page', 'q', 'province', ...(job ? ['status', 'category', 'company_id'] : ['verified'])], { empty: true });
  if (query.page !== undefined && (typeof query.page !== 'string' || !/^[1-9]\d{0,5}$/.test(query.page))) throw new WorkflowError('หน้าไม่ถูกต้อง');
  const q = string(query, 'q'), province = string(query, 'province'), status = job ? string(query, 'status') : '', category = job ? string(query, 'category') : '';
  const verified = job ? '' : string(query, 'verified');
  if (verified && !['yes', 'no'].includes(verified)) throw new WorkflowError('สถานะยืนยันอีเมลไม่ถูกต้อง');
  if (status && !JOB_STATUSES.includes(status)) throw new WorkflowError('สถานะประกาศไม่ถูกต้อง');
  if (category && !READABLE_JOB_CATEGORIES.includes(category)) throw new WorkflowError('หมวดหมู่ไม่ถูกต้อง');
  const company = query.company_id === undefined ? null : uuid(query.company_id);
  return { page: Number(query.page || 1), search: q ? `%${q.replace(/[!%_]/g, '!$&')}%` : null,
    province: province || null, verified: verified || null, status: status || null, category: category || null, company };
}
function companyView(row) {
  const company = { id: row.id, name: row.name, email: row.email, phone: row.phone, addressNo: row.address_no,
    moo: row.moo, province: row.province, district: row.district, subdistrict: row.subdistrict,
    email_verified_at: row.email_verified_at, created_at: row.created_at ?? row.createdAt, updated_at: row.updated_at ?? row.updatedAt };
  return { ...company, version: createHash('sha256').update(JSON.stringify(company)).digest('hex') };
}
function createCompanyDirectoryService(m) {
  const select = (sql, bind, transaction) => m.sequelize.query(sql, { bind, transaction, type: QueryTypes.SELECT });
  async function read(context, action) {
    const result = await m.sequelize.transaction({ isolationLevel: 'REPEATABLE READ', readOnly: true }, async tx => {
      await m.sequelize.query('SET TRANSACTION READ ONLY', { transaction: tx });
      await authorizeWorkspace(m, context, 'companies.read', tx);
      return action(tx);
    });
    await authorizeWorkspace(m, context, 'companies.read');
    return result;
  }
  async function paged(sql, bind, requested, tx, project = row => row) {
    const [{ total }] = await select(`SELECT count(*)::int total FROM (${sql}) directory_count`, bind, tx);
    const totalPages = Math.ceil(total / 5), page = Math.min(requested, totalPages || 1);
    const rows = await select(`${sql} ORDER BY created_at DESC,id ASC LIMIT 5 OFFSET $offset`, { ...bind, offset: (page - 1) * 5 }, tx);
    return { items: rows.map(project), pagination: { page, pageSize: 5, totalItems: total, totalPages } };
  }
  const companySQL = `SELECT ${COMPANY_SELECT},(SELECT count(*)::int FROM job_postings j WHERE j.company_id=c.id AND j.archived_at IS NULL) job_count FROM companies c`;
  function list(context, query) {
    const f = directoryQuery(query);
    return read(context, async tx => {
      const result = await paged(`${companySQL} WHERE c.archived_at IS NULL AND ($search::text IS NULL OR concat_ws(' ',c.name,c.email,c.phone,c.province) ILIKE $search ESCAPE '!')
        AND ($province::text IS NULL OR c.province=$province) AND ($verified::text IS NULL OR (c.email_verified_at IS NOT NULL)=($verified='yes'))`, f, f.page, tx,
      row => ({ ...companyView(row), job_count: row.job_count }));
      result.provinces = (await select('SELECT DISTINCT province FROM companies WHERE archived_at IS NULL ORDER BY province', {}, tx)).map(row => row.province);
      return result;
    });
  }
  function summary(context) {
    return read(context, async tx => (await select(`SELECT (SELECT count(*)::int FROM companies WHERE archived_at IS NULL) companies,count(*)::int jobs,
      count(*) FILTER(WHERE j.status='pending_review')::int pending_review,count(*) FILTER(WHERE j.status='published')::int published
      FROM job_postings j JOIN companies c ON c.id=j.company_id WHERE j.archived_at IS NULL AND c.archived_at IS NULL`, {}, tx))[0]);
  }
  async function company(tx, id, lock = false) {
    const row = await m.Company.findByPk(uuid(id), { attributes: COMPANY_ATTRIBUTES, transaction: tx, ...(lock ? { lock: tx.LOCK.UPDATE } : {}) });
    if (!row || row.archived_at) throw new WorkflowError('ไม่พบสถานประกอบการ', 404);
    return row;
  }
  async function detail(context, id) {
    const result = await read(context, async tx => ({ company: { ...companyView(await company(tx, id)),
      can_publish: context.role === 'department_staff' || require('./superAdmin.policy').allowed(await authorizeWorkspace(m, context, 'companies.read', tx), 'job-postings.review') },
      job_count: await m.JobPosting.count({ where: { company_id: id, archived_at:null }, transaction: tx }),
      relation_notice: 'แสดงนักศึกษาเฉพาะคำร้องที่มี Company ID จริง ข้อมูลตามคำร้องเป็นประวัติและไม่ถูกแก้ไขย้อนหลัง' }));
    result.recommendations = await require('./companyRecommendation.service').recommendationAvailability(m, id);
    await authorizeWorkspace(m, context, 'companies.read'); return result;
  }
  async function write(context, id, input) {
    object(input, id ? ['company', 'version'] : ['company']);
    return m.sequelize.transaction(async tx => {
      await m.sequelize.query("SET LOCAL lock_timeout='5s'", { transaction: tx });
      const actor = await authorizeWorkspace(m, context, 'companies.manage', tx, true);
      await requireDirectoryAudit(m, tx);
      const row = id ? await company(tx, id, true) : null;
      const before = row ? companyView(row) : {};
      if (row && input.version !== companyView(row).version) throw new WorkflowError('ข้อมูลเปลี่ยนแล้ว กรุณาเปิดข้อมูลล่าสุดก่อนบันทึก', 409);
      let values;
      if (row) values = validateCompanyProfilePayload(input.company, row.email);
      else {
        object(input.company, ['name', 'email', 'phone', 'addressNo', 'moo', 'province', 'district', 'subdistrict']);
        const { email, ...profile } = input.company;
        values = validateCompanyProfilePayload(profile, email);
      }
      if ((!row || values.phone !== row.phone) && (!/^[0-9+().\s#xX/\-]+$/.test(values.phone) || values.phone.replace(/\D/g, '').length < 7))
        throw new JobSubmissionValidationError([{ path: 'company.phone', message: 'กรุณากรอกหมายเลขโทรศัพท์อย่างน้อย 7 หลัก ใช้ + วงเล็บ ช่องว่าง ขีด หรือ x สำหรับเบอร์ต่อได้' }]);
      const fields = { name: values.name, normalized_name: values.normalizedName, phone: values.phone, address_no: values.addressNo,
        moo: values.moo, province: values.province, district: values.district, subdistrict: values.subdistrict };
      const changed = row ? Object.keys(fields).filter(key => row[key] !== fields[key]) : Object.keys(fields);
      const saved = row ? await row.update(fields, { transaction: tx, fields: Object.keys(fields) })
        : await m.Company.create({ ...fields, email: values.email, normalized_email: values.email, email_verified_at: null }, { transaction: tx });
      if (context.role === 'super_admin') await m.AdminAuditLog.create({ actor_id: actor.id, action: row ? 'companies.update' : 'companies.create',
        target_type: 'company', target_id: saved.id, changes: { actor_role: 'super_admin', fields: changed } }, { transaction: tx });
      await directoryAudit(m, context, actor, saved, row ? 'COMPANY_UPDATE' : 'COMPANY_CREATE', before, { ...companyView(saved), source: context.role }, tx);
      await authorizeWorkspace(m, context, 'companies.manage', tx);
      const [{ duplicates }] = await select('SELECT count(*)::int duplicates FROM companies WHERE id<>$id AND (normalized_name=$name OR normalized_email=$email)',
        { id: saved.id, name: values.normalizedName, email: saved.normalized_email || values.email }, tx);
      return { company: companyView(saved), warning: duplicates ? 'มีทะเบียนชื่อหรืออีเมลคล้ายกัน ระบบรักษาเป็นคนละบริษัทและไม่รวมข้อมูลอัตโนมัติ' : null };
    });
  }
  function jobs(context, query = {}) {
    const f = directoryQuery(query, true);
    return read(context, async tx => {
      if (f.company) await company(tx, f.company);
      const result = await paged(`SELECT j.id,j.title,j.category,j.quota,j.compensation_text,j.work_days_per_week,j.status,j.submitted_at AS created_at,
        (SELECT string_agg(w.mode,', ' ORDER BY w.mode) FROM job_posting_work_modes w WHERE w.job_posting_id=j.id) work_modes,
        j.expires_at,c.name company_name,c.province FROM job_postings j JOIN companies c ON c.id=j.company_id
        WHERE j.archived_at IS NULL AND c.archived_at IS NULL AND ($search::text IS NULL OR concat_ws(' ',c.name,j.title,j.category) ILIKE $search ESCAPE '!')
        AND ($province::text IS NULL OR c.province=$province) AND ($category::text IS NULL OR j.category=$category)
        AND ($status::text IS NULL OR j.status=$status) AND ($company::uuid IS NULL OR j.company_id=$company::uuid)`, f, f.page, tx);
      result.provinces = (await select('SELECT DISTINCT c.province FROM companies c JOIN job_postings j ON j.company_id=c.id WHERE c.archived_at IS NULL AND j.archived_at IS NULL ORDER BY c.province', {}, tx)).map(row => row.province);
      result.items = await attachCapacity(m, result.items, tx);
      return result;
    });
  }
  function jobDetail(context, id) {
    return read(context, async tx => {
      const job = await m.JobPosting.findByPk(uuid(id), { transaction: tx });
      if (!job || job.archived_at) throw new WorkflowError('ไม่พบประกาศ', 404);
      const submission = await m.JobSubmission.findByPk(job.submission_id, { attributes: ['verification_status', 'verified_at', 'submitted_at'], transaction: tx });
      const workModes = await m.JobPostingWorkMode.findAll({ where: { job_posting_id: id }, attributes: ['mode'], transaction: tx });
      const reviews = await require('./jobReview.service').reviewHistory(m, id, tx);
      const jobs = await m.JobPosting.findAll({ where: { submission_id: job.submission_id, archived_at:null }, attributes: ['id', 'title', 'status'], order: [['id', 'ASC']], transaction: tx });
      const sourceManaged = await managedOrigin(m, id, tx);
      const manager = context.role === 'department_staff' || require('./superAdmin.policy').allowed(await authorizeWorkspace(m, context, 'companies.read', tx), 'companies.manage');
      const publisher = context.role === 'department_staff' || require('./superAdmin.policy').allowed(await authorizeWorkspace(m, context, 'companies.read', tx), 'job-postings.review');
      return { job: await directoryJobView(m, job, tx), jobs, company: companyView(await company(tx, job.company_id)), submission, workModes, reviews,
        source: sourceManaged ? 'authenticated_management' : 'public_or_company',
        can_edit: manager && !['withdrawn', 'expired'].includes(job.status) && (!job.expires_at || new Date(job.expires_at) > new Date()),
        can_publish: sourceManaged && publisher && ['pending_email_verification', 'pending_review', 'rejected'].includes(job.status) && (!job.expires_at || new Date(job.expires_at) > new Date()),
        can_review: await require('./jobReview.service').jobReviewReady(m, tx) && publisher && submission?.verification_status === 'verified' && job.status === 'pending_review' && (!job.expires_at || new Date(job.expires_at) > new Date()),
        review_notice: null };
    });
  }
  async function students(context, id, query = {}) {
    object(query, ['page'], { empty: true });
    const f = directoryQuery(query);
    const result = await read(context, async tx => {
      await company(tx, id);
      return paged(`SELECT r.id,r.company_name,r.company_province,r.status,r.work_start_date,r.work_end_date,r.submitted_at created_at,
        s.student_id,s.first_name,s.last_name,s.major,p.academic_year,p.semester,j.title job_title
        FROM coop_requests r JOIN students s ON s.id=r.student_id LEFT JOIN coop_academic_periods p ON p.id=r.academic_period_id
        LEFT JOIN job_postings j ON j.id=r.job_posting_id WHERE r.company_id=$id AND s.track='co_op'`, { id: uuid(id) }, f.page, tx);
    });
    const { optionalWorkLocations, workLocationProjection } = require('./workLocation.service');
    const batch = await optionalWorkLocations(m, result.items.map(row => row.id));
    result.items = result.items.map(row => ({ ...row, work_location: workLocationProjection(batch, row.id) }));
    await authorizeWorkspace(m, context, 'companies.read');
    return result;
  }
  return { list, summary, detail, create: (c, b) => write(c, null, b), update: write, jobs, jobDetail, students };
}
module.exports = { createCompanyDirectoryService, COMPANY_ATTRIBUTES, JOB_ATTRIBUTES };
