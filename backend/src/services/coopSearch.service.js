const { QueryTypes } = require('sequelize');
const { filters } = require('./teacherSearch.service');
const { object, uuid, WorkflowError } = require('../validators/roleWorkflow.validator');
const { authorizeWorkspace } = require('./coopWorkspaceAccess');
const STATUSES = ['submitted', 'staff_review', 'advisor_review', 'department_head_review', 'approved', 'document_issued', 'in_progress', 'rejected', 'cancelled'];

function searchFilters(query = {}) {
  object(query, ['search', 'year', 'semester', 'major', 'metadata', 'sort', 'page_size', 'page', 'status', 'province', 'category'], { empty: true });
  if (query.category !== undefined && (typeof query.category !== 'string' || query.category && !require('../constants/jobCategories').READABLE_JOB_CATEGORIES.includes(query.category))) throw new WorkflowError('หมวดหมู่งานไม่ถูกต้อง');
  if (query.page !== undefined && (typeof query.page !== 'string' || !/^[1-9]\d{0,5}$/.test(query.page))) throw new WorkflowError('หน้าไม่ถูกต้อง');
  if (query.status !== undefined && (typeof query.status !== 'string' || (query.status && !STATUSES.includes(query.status)))) throw new WorkflowError('สถานะไม่ถูกต้อง');
  if (query.province !== undefined && (typeof query.province !== 'string' || query.province.length > 100)) throw new WorkflowError('จังหวัดไม่ถูกต้อง');
  return { ...filters({ ...query, page_size: query.page_size ?? '10' }, { listPagination: true }), page: Number(query.page || 1),
    status: query.status || null, province: query.province?.trim() || null, category: query.category || null };
}
function createCoopSearchService(m) {
  const select = (sql, bind, transaction) => m.sequelize.query(sql, { bind, transaction, type: QueryTypes.SELECT });
  async function read(context, action) {
    const result = await m.sequelize.transaction({ isolationLevel: 'REPEATABLE READ', readOnly: true }, async tx => {
      await m.sequelize.query('SET TRANSACTION READ ONLY', { transaction: tx });
      await authorizeWorkspace(m, context, 'coop-search.read', tx);
      return action(tx);
    });
    await authorizeWorkspace(m, context, 'coop-search.read');
    return result;
  }
  // Class advisors see their request workflow; project/supervision advisors see
  // the accepted placements used by the existing teacher search, not pending requests.
  function cte(context) {
    const scope = context.role === 'super_admin' ? 'true' : '(s.advisor_teacher_id=$teacher::uuid OR s.coop_advisor_teacher_id=$teacher::uuid)';
    const requestScope = context.role === 'super_admin' ? 'true' : "(s.advisor_teacher_id=$teacher::uuid OR r.status IN ('approved','document_issued','in_progress'))";
    return `WITH placements AS (
      SELECT s.id student_uuid,s.student_id,s.first_name,s.last_name,s.major,
        r.id request_id,r.status::text status,r.submitted_at,r.work_start_date,r.work_end_date,
        p.academic_year,p.semester,c.id company_id,
        CASE WHEN c.id IS NOT NULL THEN c.id::text WHEN r.id IS NOT NULL THEN 'snapshot-'||r.id::text END company_key,
        r.company_name snapshot_company_name,COALESCE(c.name,r.company_name) company_name,
        COALESCE(c.province,r.company_province) province,c.email company_email,c.phone company_phone,
        CASE WHEN c.id IS NOT NULL THEN concat_ws(' ',c.address_no,c.moo,c.subdistrict,c.district,c.province) ELSE r.company_address END company_address,
        j.title job_title,j.category job_category,concat_ws(' ',a.first_name,a.last_name) class_advisor,concat_ws(' ',t.first_name,t.last_name) project_advisor
      FROM students s LEFT JOIN coop_requests r ON r.student_id=s.id AND ${requestScope}
      LEFT JOIN coop_academic_periods p ON p.id=r.academic_period_id
      LEFT JOIN companies c ON c.id=r.company_id LEFT JOIN job_postings j ON j.id=r.job_posting_id
      LEFT JOIN teachers a ON a.id=s.advisor_teacher_id LEFT JOIN teachers t ON t.id=s.coop_advisor_teacher_id
      WHERE s.track='co_op' AND ${scope})`;
  }
  const predicates = `($search::text IS NULL OR concat_ws(' ',student_id,first_name,last_name,company_name,snapshot_company_name,job_title,province) ILIKE $search ESCAPE '!')
    AND ($year::int IS NULL OR academic_year=$year::int) AND ($semester::int IS NULL OR semester=$semester::int)
    AND ($major::text IS NULL OR major=$major) AND ($status::text IS NULL OR status=$status)
    AND ($province::text IS NULL OR province ILIKE $province ESCAPE '!') AND ($category::text IS NULL OR job_category=$category)`;
  function bindings(context, f) {
    return { teacher: context.claims.id, search: f.search ? `%${f.search.replace(/[!%_]/g, '!$&')}%` : null,
      year: f.year ? Number(f.year) : null, semester: f.semester ? Number(f.semester) : null, major: f.major || null,
      status: f.status, category: f.category, province: f.province ? `%${f.province.replace(/[!%_]/g, '!$&')}%` : null };
  }
  function order(f) {
    const direction = f.sort === 'year_asc' ? 'ASC' : 'DESC';
    return `academic_year ${direction} NULLS LAST,semester ${direction} NULLS LAST,submitted_at ${direction} NULLS LAST,student_uuid,request_id NULLS LAST`;
  }
  async function page(context, f, sql, bind, tx, ordering) {
    const prefix = cte(context), [{ total }] = await select(`${prefix} SELECT count(*)::int total FROM (${sql}) result_count`, bind, tx);
    const totalPages = Math.ceil(total / f.limit), current = Math.min(f.page, totalPages || 1), offset = (current - 1) * f.limit;
    const items = await select(`${prefix} ${sql} ORDER BY ${ordering} LIMIT $limit OFFSET $offset`, { ...bind, limit: f.limit, offset }, tx);
    const years = (await select(`${prefix} SELECT DISTINCT academic_year FROM placements WHERE academic_year IS NOT NULL ORDER BY academic_year DESC`, { teacher: context.claims.id }, tx)).map(row => row.academic_year);
    return { items, total, offset, limit: f.limit, years, pagination: { page: current, pageSize: f.limit, totalItems: total, totalPages } };
  }
  function summary(context) {
    return read(context, async tx => (await select(`${cte(context)} SELECT count(DISTINCT student_uuid)::int students,
      count(DISTINCT company_id)::int companies,count(DISTINCT request_id) FILTER(WHERE company_id IS NULL AND request_id IS NOT NULL)::int historical_snapshots,
      count(DISTINCT student_uuid) FILTER(WHERE status='in_progress')::int in_progress
      FROM placements`, { teacher: context.claims.id }, tx))[0]);
  }
  function students(context, query = {}) {
    const f = searchFilters(query);
    return read(context, tx => page(context, f, `SELECT * FROM placements WHERE ${predicates}`, bindings(context, f), tx, order(f)));
  }
  function companies(context, query = {}) {
    const f = searchFilters(query);
    return read(context, tx => page(context, f, `SELECT company_key,company_id,company_name,province,
      count(DISTINCT student_uuid)::int students,string_agg(DISTINCT job_title,', ' ORDER BY job_title) job_titles,
      (company_id IS NULL) historical_snapshot FROM placements WHERE company_key IS NOT NULL AND ${predicates}
      GROUP BY company_key,company_id,company_name,province`, bindings(context, f), tx, 'company_name,company_key'));
  }
  async function studentDetail(context, id, query = {}) {
    uuid(id); object(query, ['request_id'], { empty: true });
    const request = query.request_id === undefined ? null : uuid(query.request_id);
    const result = await read(context, async tx => {
      const rows = await select(`${cte(context)} SELECT * FROM placements WHERE student_uuid=$student::uuid
        AND ($request::uuid IS NULL OR request_id=$request::uuid)
        ORDER BY academic_year DESC NULLS LAST,semester DESC NULLS LAST,submitted_at DESC NULLS LAST,request_id LIMIT 1`,
      { teacher: context.claims.id, student: id, request }, tx);
      if (!rows.length) throw new WorkflowError('ไม่พบข้อมูลในขอบเขตสิทธิ์', 404);
      return { student: rows[0], notice: rows[0].company_id ? 'ข้อมูลปัจจุบันของบริษัทแยกจากชื่อบริษัทตามคำร้องเดิม' : 'ข้อมูลบริษัทเป็น Historical Snapshot ของคำร้อง ไม่มีการรวมกับทะเบียนจากชื่อบริษัท' };
    });
    const { optionalWorkLocations, workLocationProjection } = require('./workLocation.service');
    result.work_location = workLocationProjection(await optionalWorkLocations(m, [result.student.request_id]), result.student.request_id);
    await authorizeWorkspace(m, context, 'coop-search.read');
    return result;
  }
  async function companyDetail(context, key, query = {}) {
    if (typeof key !== 'string') throw new WorkflowError('รหัสสถานประกอบการไม่ถูกต้อง');
    uuid(key.startsWith('snapshot-') ? key.slice(9) : key);
    const f = searchFilters(query), bind = { ...bindings(context, f), key };
    const result = await read(context, async tx => {
      // Both the contact projection and roster use exactly the same scoped rows.
      const [company] = await select(`${cte(context)} SELECT company_key,company_id,company_name,province,company_email,company_phone,company_address
        FROM placements WHERE company_key=$key AND ${predicates} ORDER BY student_uuid,request_id LIMIT 1`, bind, tx);
      if (!company) throw new WorkflowError('ไม่พบข้อมูลในขอบเขตสิทธิ์', 404);
      return { company, ...await page(context, f, `SELECT * FROM placements WHERE company_key=$key AND ${predicates}`, bind, tx, order(f)),
        notice: company.company_id ? 'รายชื่อนักศึกษาเฉพาะในขอบเขตสิทธิ์และตัวกรองนี้' : 'Historical Snapshot แยกตามคำร้อง ไม่รวมบริษัทจากชื่อที่ตรงกัน' };
    });
    result.recommendations = result.company.company_id ? await require('./companyRecommendation.service').recommendationAvailability(m, result.company.company_id) : { state: 'historical_identity_unavailable', summary: null };
    await authorizeWorkspace(m, context, 'coop-search.read'); return result;
  }
  return { summary, students, companies, studentDetail, companyDetail };
}
module.exports = { createCoopSearchService };
