const { Op } = require('sequelize');
const p = require('./superAdmin.policy');
const { authorizeAdminWorkspace } = require('./superAdminWorkspaceAccess');
const { createRoleWorkflowService } = require('./roleWorkflow.service');
const { createTeacherProjectDocumentsService } = require('./teacherProjectDocuments.service');
const { createStaffDocumentsService } = require('./staffDocuments.service');
const { approvalHistorySections } = require('./coopRequestApprovalHistory');
const { legacyScope } = require('./coopPrerequisiteCatalog.service');
const TITLES = { teacher: 'พื้นที่อาจารย์', project_advisor: 'พื้นที่ที่ปรึกษาโครงการ', department_head: 'พื้นที่บริหารหัวหน้าภาควิชา', department_staff: 'พื้นที่เจ้าหน้าที่ภาควิชา', chair: 'พื้นที่ประธานสหกิจศึกษา' };
const MODULES = {
  teacher: ['requests', 'students', 'supervision', 'documents', 'advisor_requests'], project_advisor: ['projects', 'documents', 'students', 'supervision', 'advisor_requests', 'evaluations'],
  department_head: ['requests', 'students', 'projects', 'teachers', 'advisor_requests', 'evaluations'], department_staff: ['requests', 'letters', 'companies', 'teachers', 'co09', 'jobs', 'activities', 'catalog', 'evaluations'],
  chair: ['requests', 'projects', 'letters', 'supervision', 'co09', 'advisor_requests', 'evaluations', 'jobs', 'activities', 'catalog'],
};
const LABELS = { requests: 'คำร้องสหกิจศึกษา', students: 'นักศึกษาสหกิจ', projects: 'โครงงานและที่ปรึกษา', documents: 'เอกสารโครงงาน / โปสเตอร์ / CO-09', supervision: 'นัดหมายและผลนิเทศ', letters: 'เอกสารขอความอนุเคราะห์และหนังสือส่งตัว', companies: 'สถานประกอบการ', teachers: 'ข้อมูลอาจารย์', co09: 'ตรวจเอกสารและจัดตารางสอบ CO-09' };
Object.assign(LABELS, { advisor_requests: 'คำขอและการยืนยันที่ปรึกษาโครงการ', evaluations: 'ผลประเมินสถานประกอบการโดยนักศึกษา', jobs: 'ประกาศรับสมัครสหกิจศึกษา', activities: 'กิจกรรมสหกิจศึกษา', catalog: 'Catalog รายวิชา IT / INE' });
const NOTICES = {
  advisor_requests: 'อ่านคำขอปัจจุบันและประวัติที่ถูกแทนที่ ไม่ยอมรับหรือปฏิเสธแทนอาจารย์; การจัดสรรยังใช้ Student request + Teacher acceptance เดิม',
  evaluations: 'คะแนนความพึงพอใจต่อสถานประกอบการ 5 ข้อ ข้อละ 1–10 โดยนักศึกษา; การแก้ผลโดยผู้ดูแลยังต้องกำหนดสิทธิ์และประวัติผู้แก้ไข ส่วนคะแนนวิชาการและผลสอบจบยังไม่มีโมดูลรองรับ',
  jobs: 'อ่านประกาศทุกสถานะ; การเผยแพร่หรือไม่อนุมัติโดยผู้ดูแลยังต้องรองรับตัวตนผู้ตรวจและประวัติการตัดสินใจ',
  activities: 'อ่านกิจกรรมทุกสถานะ; การสร้าง แก้ไข หรือยกเลิกโดยผู้ดูแลยังต้องรองรับตัวตนผู้ทำรายการและประวัติกิจกรรม',
  catalog: 'อ่านรายวิชาทั้งที่เปิดและปิดใช้งานจาก Catalog เดิม; การแก้ไขโดยผู้ดูแลยังต้องรองรับประวัติผู้แก้ไขและกำหนดสิทธิ์แยกตามสาขา',
};
const statusNames = { advisor_review: 'รออาจารย์ที่ปรึกษา', department_head_review: 'รอหัวหน้าภาค', approved: 'อนุมัติแล้ว', cancelled: 'ยกเลิก', rejected: 'ไม่อนุมัติ', submitted: 'ส่งแล้ว', staff_review: 'รอเจ้าหน้าที่', document_issued: 'ออกเอกสารแล้ว', in_progress: 'ดำเนินการ', draft: 'ร่าง', generated: 'สร้างฉบับแล้ว', confirmed: 'ยืนยันแล้ว', pending_confirmation: 'รอยืนยัน', completed: 'เสร็จสิ้น' };
const name = value => value ? [value.first_name, value.last_name].filter(Boolean).join(' ') : 'ไม่ระบุ';
const date = value => value ? new Intl.DateTimeFormat('th-TH', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Bangkok' }).format(new Date(value)) : 'ไม่ระบุ';
const field = (label, value) => ({ label, value: value == null || value === '' ? 'ไม่ระบุ' : String(value) });
function createSuperAdminWorkspaces({ models: m = require('../models') } = {}) {
  const students = () => ({ model: m.Student, as: 'student', attributes: ['id', 'student_id', 'first_name', 'last_name', 'major'], required: true });
  function resource(workspace, module) {
    if (!Object.hasOwn(MODULES, workspace) || !MODULES[workspace].includes(module) || module === 'co09') p.fail('ไม่พบโมดูลในพื้นที่ทำงานนี้', 404);
  }
  function pagination(query) { p.object(query, ['search', 'page', 'limit', 'status'], { empty: true }); const { status, ...rest } = query; return { ...p.listQuery(rest), status }; }
  function descriptor(module) {
    const definitions = {
      requests: { Model: m.CoopRequest, attributes: ['id', 'student_id', 'company_name', 'status', 'submitted_at'], include: [students()], search: ['company_name', '$student.student_id$', '$student.first_name$', '$student.last_name$'] },
      letters: { Model: m.CoopRequest, attributes: ['id', 'student_id', 'company_name', 'status', 'submitted_at'], include: [students()], search: ['company_name', '$student.student_id$', '$student.first_name$', '$student.last_name$'], where: { status: { [Op.in]: ['approved', 'document_issued', 'in_progress'] } } },
      students: { Model: m.Student, attributes: ['id', 'student_id', 'first_name', 'last_name', 'major', 'advisor_teacher_id', 'coop_advisor_teacher_id', 'supervisor_teacher_id'], search: ['student_id', 'first_name', 'last_name'], where: { track: 'co_op' } },
      projects: { Model: m.CoopProject, attributes: ['id', 'student_id', 'topic'], include: [students()], search: ['topic', '$student.student_id$', '$student.first_name$', '$student.last_name$'] },
      supervision: { Model: m.SupervisionAppointment, attributes: ['id', 'student_id', 'teacher_id', 'visit_number', 'scheduled_at', 'status', 'version'], include: [students(), { model: m.Teacher, as: 'teacher', attributes: ['id', 'first_name', 'last_name'] }, { model: m.SupervisionResult, as: 'result', attributes: ['id', 'status', 'visited_on', 'summary', 'issues', 'recommendations', 'author_id', 'version', 'completed_at'] }], search: ['$student.student_id$', '$student.first_name$', '$student.last_name$'] },
      companies: { Model: m.Company, attributes: ['id', 'name', 'province', 'email_verified_at'], search: ['name', 'province'] },
      teachers: { Model: m.Teacher, attributes: ['id', 'first_name', 'last_name', 'department', 'is_department_head', 'status'], search: ['first_name', 'last_name', 'department'] },
      advisor_requests: { Model: m.CoopProjectAdvisorRequest, attributes: ['id', 'student_id', 'requested_advisor_teacher_id', 'assignment_type', 'status', 'requested_at', 'confirmed_at', 'rejected_at', 'superseded_at', 'rejection_reason'], include: [{ ...students(), where: { track: 'co_op' } }, { model: m.Teacher, as: 'requestedTeacher', attributes: ['id', 'first_name', 'last_name'] }], search: ['$student.student_id$', '$student.first_name$', '$student.last_name$', '$requestedTeacher.first_name$', '$requestedTeacher.last_name$'] },
      evaluations: { Model: m.CompanyEvaluation, attributes: ['id', 'student_id', ...[1, 2, 3, 4, 5].map(n => `q${n}_score`), 'updatedAt'], detailAttributes: ['comment'], include: [{ ...students(), where: { track: 'co_op' } }], search: ['$student.student_id$', '$student.first_name$', '$student.last_name$'] },
      jobs: { Model: m.JobPosting, attributes: ['id', 'title', 'category', 'quota', 'status', 'submitted_at', 'reviewed_at', 'published_at'], detailAttributes: ['description', 'compensation_text', 'work_days_per_week', 'rejection_reason', 'expires_at'], include: [{ model: m.Company, as: 'company', attributes: ['id', 'name', 'province'] }], search: ['title', '$company.name$'] },
      activities: { Model: m.CoopActivity, attributes: ['id', 'title', 'category', 'starts_at', 'ends_at', 'timezone', 'location', 'status', 'version'], detailAttributes: ['description', 'internal_notes', 'created_by', 'updated_by'], search: ['title', 'location'] },
      catalog: { Model: m.CoopPrerequisiteCatalogCourse, attributes: ['id', 'program', 'course_code', 'course_name', 'english_name', 'is_active', 'display_order', 'version'], search: ['program', 'course_code', 'course_name', 'english_name'] },
    };
    const spec = definitions[module]; if (!spec?.Model) p.fail('โมดูลยังไม่พร้อมใช้งาน', 503); return spec;
  }
  function display(module, row) {
    if (['requests', 'letters'].includes(module)) return { id: row.id, label: `${row.student?.student_id || ''} · ${name(row.student)}`, description: row.company_name, status: statusNames[row.status] || row.status,
      ...(module === 'requests' ? { student_name: name(row.student), student_code: row.student?.student_id || '', status_key: row.status } : {}) };
    if (module === 'students') return { id: row.id, label: `${row.student_id} · ${name(row)}`, description: row.major || 'ไม่ระบุสาขา', status: row.coop_advisor_teacher_id ? 'มีที่ปรึกษาโครงการ' : 'ยังไม่มีที่ปรึกษาโครงการ' };
    if (module === 'projects') return { id: row.id, label: `${row.student?.student_id || ''} · ${name(row.student)}`, description: row.topic, status: 'ข้อมูลโครงงาน' };
    if (module === 'supervision') return { id: row.id, label: `${name(row.student)} · ครั้งที่ ${row.visit_number}`, description: `${date(row.scheduled_at)} · ${name(row.teacher)}`, status: statusNames[row.status] || row.status };
    if (module === 'companies') return { id: row.id, label: row.name, description: row.province || 'ไม่ระบุจังหวัด', status: row.email_verified_at ? 'ยืนยันอีเมลแล้ว' : 'ยังไม่ยืนยันอีเมล' };
    if (module === 'advisor_requests') return { id: row.id, label: `${row.student?.student_id || ''} · ${name(row.student)}`, description: `${name(row.requestedTeacher)} · ${date(row.requested_at)}`, status: { pending: 'รออาจารย์ยืนยัน', confirmed: 'อาจารย์ยืนยันแล้ว', rejected: 'อาจารย์ไม่รับคำขอ', superseded: 'คำขอที่ถูกแทนที่' }[row.status] || row.status };
    if (module === 'evaluations') return { id: row.id, label: `${row.student?.student_id || ''} · ${name(row.student)}`, description: `ประเมินล่าสุด ${date(row.updatedAt)}`, status: 'มีผลประเมินสถานประกอบการ' };
    if (module === 'jobs') return { id: row.id, label: row.title, description: row.company?.name || 'ไม่ระบุบริษัท', status: { pending_email_verification: 'รอยืนยันอีเมล', pending_review: 'รอตรวจประกาศ', published: 'เผยแพร่แล้ว', rejected: 'ไม่อนุมัติ', withdrawn: 'ถอนประกาศ', expired: 'หมดอายุ' }[row.status] || row.status };
    if (module === 'activities') return { id: row.id, label: row.title, description: `${date(row.starts_at)} · ${row.location || 'ไม่ระบุสถานที่'}`, status: { draft: 'ร่าง', published: 'เผยแพร่แล้ว', canceled: 'ยกเลิก' }[row.status] || row.status };
    if (module === 'catalog') return { id: row.id, label: `${row.program} · ${row.course_code}`, description: row.course_name, status: row.is_active ? 'เปิดใช้งาน' : 'ปิดใช้งาน' };
    return { id: row.id, label: name(row), description: row.department || 'ไม่ระบุภาควิชา', status: `${row.is_department_head ? 'หัวหน้าภาค · ' : ''}${row.status === 'active' ? 'ใช้งานอยู่' : 'ปิดใช้งาน'}` };
  }
  async function overview(claims, workspace) {
    const admin = await authorizeAdminWorkspace(m, claims, { overviewPermission: workspace === 'department_staff' ? 'companies.read' : workspace === 'teacher' ? 'coop-search.read' : undefined }); if (!Object.hasOwn(TITLES, workspace)) p.fail('ไม่พบพื้นที่ทำงาน', 404);
    const legacy = p.allowed(admin, 'accounts.read') && p.allowed(admin, 'overview.read');
    const modules = MODULES[workspace].map(id => ({ id, label: LABELS[id], available: legacy && (id !== 'co09' || p.allowed(admin, 'topic-exams.manage')),
      access: id === 'co09' ? 'จัดการตาม capability เดิม' : 'อ่านข้อมูลทั่วระบบด้วยสิทธิ์ Admin', description: id === 'co09' ? 'ใช้ Widget และ Audit เดิมผ่าน topic-exams.manage' : NOTICES[id] || 'คงตัวตน Super Admin ไม่ใช้บัญชีอาจารย์หรือเจ้าหน้าที่อื่น', ...(id === 'co09' ? { route: '#data' } : {}) }));
    if (workspace === 'department_staff') modules.unshift({ id: 'criteria', label: 'เกณฑ์การออกสหกิจศึกษา IT / INE', available: ['IT', 'INE'].some(program => p.allowed(admin, `coop-prerequisite-catalog.${program}.manage`)),
      access: 'จัดการตามสิทธิ์รายสาขา', description: 'ปีการศึกษา / GPAX / รายวิชาเงื่อนไข พร้อมประวัติผู้ดำเนินการ; Phase 1 ยังไม่ใช้ตัดสินคำร้อง' });
    if (workspace === 'department_staff') modules.unshift({ id: 'f05', label: 'จัดการสถานประกอบการ', available: p.allowed(admin, 'companies.read'),
      access: p.allowed(admin, 'companies.manage') ? 'อ่าน / เพิ่ม / แก้ทะเบียนบริษัท' : 'อ่านทะเบียนบริษัท', description: 'จัดการทะเบียนและดูประกาศงานตามสิทธิ์ · การพิจารณาประกาศด้วยบัญชีผู้ดูแลยังไม่เปิดใช้งาน' });
    if (workspace === 'teacher') modules.unshift({ id: 't03', label: 'ค้นหาข้อมูลสหกิจศึกษา', available: p.allowed(admin, 'coop-search.read'),
      access: 'ค้นหาและอ่านในขอบเขตระบบ', description: 'ใช้ T03 ร่วมกับอาจารย์ด้วย Super Admin Principal จริง ไม่แก้ข้อมูลผ่าน Search' });
    modules.push({ id: 'business-writes', label: 'อนุมัติคำร้อง / ออกเอกสาร / บันทึกผลนิเทศ', available: false, access: 'รอข้อเสนอ Schema ผู้บันทึก', description: 'Schema เดิมบังคับ Teacher / Head / Staff ในประวัติและ Foreign Key การบันทึกเป็น Super Admin ต้องกำหนด Actor และปรับ Integrity ก่อน ไม่บันทึกชื่อบัญชีอื่นแทน' });
    if (['project_advisor', 'chair', 'department_head'].includes(workspace)) modules.push({ id: 'advisor-acceptance', label: 'มอบหมายที่ปรึกษาโครงการ', available: false, access: 'คงการยืนยันของเจ้าของบัญชี', description: 'ใช้คำขอนักศึกษาและ Teacher acceptance เดิม ไม่มีการยอมรับแทนอาจารย์; ที่ปรึกษาชั้นเรียนกำหนดได้จากจัดการบทบาทเมื่อไม่มีคำร้องที่ใช้งาน' });
    if (workspace === 'chair') modules.push({ id: 'final-exam', label: 'สอบจบ 100%', available: false, access: 'ยังไม่มีโมดูลเดิม', description: 'ไม่ใช้ CO-09 แทนการสอบจบ และไม่สร้างผลหรือกำหนดเกณฑ์วิชาการขึ้นเอง' });
    return { title: TITLES[workspace], identity: 'super_admin', modules };
  }
  async function list(claims, workspace, module, query) {
    await authorizeAdminWorkspace(m, claims); resource(workspace, module); const q = pagination(query);
    const columns = [{ key: 'label', label: 'รายการ / ผู้เกี่ยวข้อง' }, { key: 'description', label: 'ข้อมูลสรุป' }, { key: 'status', label: 'สถานะ' }];
    if (module === 'documents') {
      const result = await createTeacherProjectDocumentsService(m, { adminClaims: claims }).list(claims.id, { search: q.search, offset: q.offset, limit: q.limit });
      await authorizeAdminWorkspace(m, claims);
      return { title: LABELS[module], columns, total: result.total, page: q.page, limit: q.limit, rows: result.rows.map(row => ({ id: row.id, label: `${row.student_id} · ${name(row)}`, description: row.topic || 'ยังไม่มีหัวข้อ', status: Object.entries(row.documents).map(([key, value]) => `${key}: ${value.state}`).join(' · ') })) };
    }
    const spec = descriptor(module), where = { ...spec.where };
    if (q.status !== undefined) {
      if (module !== 'requests' || typeof q.status !== 'string' || !m.CoopRequest.rawAttributes.status.type.values.includes(q.status)) p.fail('สถานะคำร้องไม่ถูกต้อง');
      where.status = q.status;
    }
    if (module === 'catalog') Object.assign(where, await legacyScope(m));
    if (q.search) { const pattern = `%${q.search.replace(/[\\%_]/g, '\\$&')}%`; where[Op.or] = spec.search.map(key => ({ [key]: { [Op.iLike]: pattern } })); }
    const result = await spec.Model.findAndCountAll({ attributes: spec.attributes, where, include: spec.include || [], order: [['id', 'ASC']], limit: q.limit, offset: q.offset, distinct: true, subQuery: false });
    await authorizeAdminWorkspace(m, claims);
    return { title: LABELS[module], columns, total: result.count, page: q.page, limit: q.limit, rows: result.rows.map(row => display(module, row)) };
  }
  async function detail(claims, workspace, module, id) {
    await authorizeAdminWorkspace(m, claims); resource(workspace, module); p.uuid(id); let result;
    if (module === 'requests') {
      const detail = await createRoleWorkflowService(m, { adminClaims: claims }).requestDetail('super_admin', claims.id, id), row = detail.request;
      result = { title: LABELS[module], fields: [field('นักศึกษา', name(row.student)), field('รหัสนักศึกษา', row.student?.student_id), field('บริษัท', row.company_name), field('สถานะ', statusNames[row.status] || row.status), field('เริ่มปฏิบัติงาน', row.work_start_date), field('สิ้นสุดปฏิบัติงาน', row.work_end_date)], sections: [...approvalHistorySections(detail.reviews, row.status, date), { title: 'ประวัติตรวจคำร้องทั้งหมด', items: detail.reviews.map(review => `${date(review.createdAt)} · ${review.actor_role} · ${review.decision} · ${review.from_status} → ${review.to_status}`) }], approval_actions: { available: false, operations: [], code: 'ADMIN_APPROVAL_DISABLED' }, notice: 'นโยบายอนุมัติภายในภาควิชารองรับ Super Admin คนเดียวทำสองขั้นตามลำดับแล้ว ระบบยังอยู่ระหว่างเตรียมความพร้อมและตรวจสอบ จึงยังไม่เปิดบันทึกผล การอนุมัติคำร้องไม่ใช่การรับรองผลการเรียน' };
    } else if (module === 'documents') {
      const { student } = await createTeacherProjectDocumentsService(m, { adminClaims: claims }).detail(claims.id, id);
      const links = [], files = [], fields = [field('นักศึกษา', name(student)), field('รหัสนักศึกษา', student.student_id), field('หัวข้อ', student.topic)];
      for (const [kind, doc] of Object.entries(student.documents)) {
        fields.push(field(kind, `${doc.state}${doc.review_status ? ' · ' + doc.review_status : ''}`));
        if (doc.document_url) links.push({ label: `เปิดลิงก์ ${kind}`, url: doc.document_url });
        if (doc.has_file && doc.file) files.push({ kind, id: doc.file.id, revision: doc.file.revision, student_id: id, name: doc.file.original_name, mime: doc.file.mime_type });
      }
      result = { title: LABELS[module], fields, links, files };
    } else if (module === 'letters') {
      const value = await createStaffDocumentsService(m, { adminClaims: claims }).detail(claims.id, id);
      result = { title: LABELS[module], fields: [field('นักศึกษา', name(value.request.student)), field('บริษัท', value.request.company_name), field('สถานะคำร้อง', statusNames[value.request.status] || value.request.status)], sections: [{ title: 'เอกสารที่บันทึกในระบบ', items: value.documents.map(doc => `${doc.document_type} · ${statusNames[doc.status] || doc.status} · ฉบับ ${doc.version} · ${doc.document_number || 'ยังไม่มีเลขที่หนังสือ'}`) }], letters: value.documents.filter(doc => doc.status === 'generated').map(doc => ({ type: doc.document_type, request_id: id, version: String(doc.version) })), notice: 'อ่านเอกสาร/ฉบับที่สร้างแล้วผ่าน Service เดิม ไม่สร้างหรือออกหนังสือโดยบันทึก Staff ปลอม' };
      result.fields.push(field('สถานะผลตอบกลับ', value.company_response_ready ? value.company_response?.status || 'ยังไม่มีผลตอบกลับ' : 'โครงสร้างผลตอบกลับยังไม่พร้อม'), field('หนังสือส่งตัว', value.placement?.available ? 'ข้อมูลพร้อมตามเงื่อนไขเดิม (Admin ยังเขียนไม่ได้)' : value.placement?.message || 'ข้อมูลยังไม่ครบ'));
      if (value.company_response) result.fields.push(field('วันที่ตอบกลับ', value.company_response.responded_at), field('หมายเหตุผลตอบกลับ', value.company_response.note));
      result.sections.push({ title: 'ประวัติฉบับเอกสาร', items: value.revisions.map(revision => `${date(revision.createdAt)} · ${revision.coop_document_id} · ฉบับ ${revision.version} · ${revision.action} · Staff ${revision.department_staff_id}`) });
    } else {
      const spec = descriptor(module), where = { id, ...spec.where, ...(module === 'catalog' ? await legacyScope(m) : {}) };
      const row = await spec.Model.findOne({ where, attributes: [...spec.attributes, ...(spec.detailAttributes || [])], include: spec.include || [] }); if (!row) p.fail('ไม่พบข้อมูล', 404);
      const summary = display(module, row), fields = [field('รหัสรายการ', row.id), field('รายการ', summary.label), field('ข้อมูล', summary.description), field('สถานะ', summary.status)];
      if (module === 'students') fields.push(field('ที่ปรึกษาชั้นเรียน', row.advisor_teacher_id), field('ที่ปรึกษาโครงการ', row.coop_advisor_teacher_id), field('อาจารย์นิเทศ', row.supervisor_teacher_id));
      if (module === 'projects') { const owner = await m.Student.findByPk(row.student_id, { attributes: ['coop_advisor_teacher_id'] }); fields.push(field('รหัสที่ปรึกษาโครงการ', owner?.coop_advisor_teacher_id)); }
      if (module === 'supervision' && row.result) for (const [key, label] of [['status', 'สถานะผลนิเทศ'], ['visited_on', 'วันที่นิเทศ'], ['summary', 'สรุปผลนิเทศ'], ['issues', 'ปัญหา'], ['recommendations', 'ข้อเสนอแนะ'], ['author_id', 'รหัสอาจารย์ผู้บันทึก'], ['version', 'Revision ผลนิเทศ'], ['completed_at', 'วันที่ยืนยันผลนิเทศ']]) fields.push(field(label, row.result[key]));
      if (module === 'advisor_requests') for (const [key, label] of [['requested_at', 'วันที่ขอ'], ['confirmed_at', 'วันที่ยืนยัน'], ['rejected_at', 'วันที่ไม่รับคำขอ'], ['superseded_at', 'วันที่ถูกแทนที่'], ['rejection_reason', 'เหตุผลที่ไม่รับคำขอ']]) fields.push(field(label, row[key]));
      if (module === 'evaluations') {
        let total = 0;
        for (const n of [1, 2, 3, 4, 5]) { const score = row[`q${n}_score`]; fields.push(field(`คะแนนข้อ ${n} / 10`, score)); total += score; }
        fields.push(field('คะแนนรวม / 50', total), field('คะแนนเฉลี่ย / 10', total / 5), field('ข้อเสนอแนะ', row.comment));
      }
      if (module === 'jobs') for (const [key, label] of [['category', 'ประเภทงาน'], ['description', 'รายละเอียดงาน'], ['quota', 'จำนวนที่รับ'], ['compensation_text', 'ค่าตอบแทน'], ['work_days_per_week', 'วันทำงานต่อสัปดาห์'], ['submitted_at', 'วันที่ส่งประกาศ'], ['reviewed_at', 'วันที่ตรวจประกาศ'], ['published_at', 'วันที่เผยแพร่'], ['expires_at', 'วันหมดอายุ'], ['rejection_reason', 'เหตุผลที่ไม่อนุมัติ']]) fields.push(field(label, row[key]));
      if (module === 'activities') for (const [key, label] of [['description', 'รายละเอียดกิจกรรม'], ['category', 'ประเภทกิจกรรม'], ['starts_at', 'เริ่มกิจกรรม'], ['ends_at', 'สิ้นสุดกิจกรรม'], ['timezone', 'เขตเวลา'], ['location', 'สถานที่'], ['internal_notes', 'หมายเหตุเจ้าหน้าที่'], ['version', 'Revision'], ['created_by', 'รหัสผู้สร้าง Staff'], ['updated_by', 'รหัสผู้แก้ไข Staff']]) fields.push(field(label, row[key]));
      if (module === 'catalog') for (const [key, label] of [['english_name', 'ชื่อภาษาอังกฤษ'], ['display_order', 'ลำดับแสดงผล'], ['version', 'Revision']]) fields.push(field(label, row[key]));
      result = { title: LABELS[module], fields, ...(NOTICES[module] ? { notice: NOTICES[module] } : {}) };
    }
    await authorizeAdminWorkspace(m, claims); return result;
  }
  async function file(claims, studentId, kind, id, revision) { await authorizeAdminWorkspace(m, claims); return createTeacherProjectDocumentsService(m, { adminClaims: claims }).file(claims.id, studentId, kind, id, revision); }
  async function letter(claims, id, type, query) { await authorizeAdminWorkspace(m, claims); const result = await createStaffDocumentsService(m, { adminClaims: claims }).content(claims.id, id, type, query); await authorizeAdminWorkspace(m, claims); return result; }
  return { overview, list, detail, file, letter };
}
module.exports = { createSuperAdminWorkspaces };
