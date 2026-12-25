const { Op, QueryTypes, Transaction } = require('sequelize');
const v = require('../validators/coopAdvising.validator');
const { assertAccountAccess, accountControl } = require('./adminAccountAccess.service');
const { resolveAdminPrincipal } = require('./teacherAdminGrant.service');
const policy = require('./superAdmin.policy');
const { createAuditService } = require('./audit.service');
const { authorizeActor } = require('./unifiedAuth.service');
const { ADMIN_LOCK } = require('./superAdmin.service');
const assignment = require('./coopAdvisorAssignmentPolicy');
const STUDENT_FIELDS = ['id', 'student_id', 'first_name', 'last_name', 'track', 'status', 'major', 'advisor_teacher_id', 'coop_advisor_teacher_id', 'supervisor_teacher_id'];
const TEACHER_FIELDS = ['id', 'academic_title', 'first_name', 'last_name', 'department', 'major', 'status', 'is_department_head'];
const STUDENT_CONFIRMATION_READ_FIELDS = ['id', 'student_id', 'assignment_type', 'requested_advisor_teacher_id',
  'status', 'version', 'program', 'academic_period_id', 'requested_at', 'confirmed_at', 'confirmed_by_teacher_id',
  'confirmed_by_admin_id', 'student_confirmed_at', 'student_confirmed_by_admin_id'];
const ACTIVE = ['pending', 'confirmed'];
const pointer = type => type === 'supervisor' ? 'supervisor_teacher_id' : 'coop_advisor_teacher_id';

function createCoopAdvisingService(m) {
  const R = m.CoopProjectAdvisorRequest, H = m.CoopAdvisingHistory, C = m.CoopChairmanAssignment;
  const audit = createAuditService(m);
  const select = (sql, bind, transaction) => m.sequelize.query(sql, { bind, transaction, type: QueryTypes.SELECT });
  const assignmentTransaction = work => m.sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED }, async transaction => {
    // Account-control writers also use this lock. Never acquire it after Student.
    await m.sequelize.query("SET LOCAL lock_timeout = '5s'", { transaction });
    await m.sequelize.query(ADMIN_LOCK, { transaction });
    return work(transaction);
  });
  async function actor(context, permission, transaction, write = false) {
    const { claims, role } = context;
    if (!claims || !Number.isFinite(claims.exp) || claims.exp <= Date.now() / 1000 || !Number.isFinite(claims.iat)) v.fail('Session expired', 401);
    const lock = write ? transaction.LOCK.SHARE : undefined;
    if (role === 'super_admin') {
      policy.developmentOnly();
      const principal = await resolveAdminPrincipal(m, claims, { transaction, lock });
      if (!principal) v.fail('Admin session revoked', 401);
      policy.requirePermission(principal, permission);
      if (claims.exp <= Date.now() / 1000) v.fail('Session expired', 401);
      return { role, id: principal.id, principal };
    }
    const type = role === 'student' ? 'student' : ['teacher', 'department_head'].includes(role) ? 'teacher' : null;
    if (!type || claims.role !== role || claims.actor_type !== type || (type === 'teacher' && claims.teacher_id !== claims.id)) v.fail('Forbidden actor', 403);
    const Model = type === 'student' ? m.Student : m.Teacher;
    const record = await Model.findByPk(v.uuid(claims.id), { attributes: type === 'student' ? STUDENT_FIELDS : TEACHER_FIELDS, transaction, ...(lock ? { lock } : {}) });
    if (!record || (type === 'student' ? record.track !== 'co_op' : record.status !== 'active') || (role === 'department_head' && (!record.is_department_head || !record.department?.trim()))) v.fail('Account is unavailable', 403);
    if (authorizeActor(record, type) !== role) v.fail('Actor role has changed', 403);
    await assertAccountAccess(m, type, record.id, { transaction, issuedAt: claims.iat });
    if (claims.exp <= Date.now() / 1000) v.fail('Session expired', 401);
    return { role, id: record.id, record };
  }
  async function student(id, transaction, write = false) {
    const owner = await m.Student.findByPk(v.uuid(id, 'student_id'), { attributes: STUDENT_FIELDS, transaction, ...(write ? { lock: transaction.LOCK.UPDATE } : {}) });
    if (!owner || owner.track !== 'co_op') v.fail('Cooperative student not found', 404);
    return owner;
  }
  async function department(owner, transaction) {
    if (!owner.advisor_teacher_id) return null;
    return (await m.Teacher.findByPk(owner.advisor_teacher_id, { attributes: ['department'], transaction }))?.department || null;
  }
  async function chairman(a, owner, period, transaction, write = false) {
    if (a.role !== 'teacher' || !period) return null;
    const dept = await department(owner, transaction);
    if (!dept || dept !== a.record.department) return null;
    return C.findOne({ where: { teacher_id: a.id, academic_period_id: period, department: dept, program: owner.major, status: 'active' }, transaction, ...(write ? { lock: transaction.LOCK.SHARE } : {}) });
  }
  async function allocationActor(a, owner, academicPeriod, transaction) {
    if (a.role === 'super_admin' || a.role === 'department_head') {
      await scope(a, owner, transaction);
      return { ...a, authority: a.role };
    }
    const grant = await chairman(a, owner, academicPeriod, transaction, true);
    if (!grant) v.fail('ต้องเป็นประธานสหกิจศึกษาในภาคเรียน หลักสูตร และภาควิชาของนักศึกษา', 403);
    return { ...a, authority: 'chairman', chairmanAssignmentId: grant.id };
  }
  async function scope(a, owner, transaction, { candidate = false, period = null } = {}) {
    if (a.role === 'super_admin' || (a.role === 'student' && a.id === owner.id)) return;
    const dept = await department(owner, transaction);
    if (a.role === 'department_head' && dept && dept === a.record.department) return;
    if (a.role === 'teacher') {
      if ([owner.advisor_teacher_id, owner.coop_advisor_teacher_id, owner.supervisor_teacher_id].includes(a.id)) return;
      if (await R.findOne({ where: { student_id: owner.id, requested_advisor_teacher_id: a.id }, attributes: ['id'], transaction })) return;
      if (await chairman(a, owner, period, transaction)) return;
      if (candidate && dept && dept === a.record.department) return;
    }
    v.fail('Student is outside the permitted scope', 403);
  }
  async function target(id, owner, transaction, a) {
    const teacher = await m.Teacher.findByPk(v.uuid(id, 'teacher_id'), { attributes: TEACHER_FIELDS, transaction, lock: transaction.LOCK.SHARE });
    if (!teacher || teacher.status !== 'active') v.fail('Teacher is unavailable', 403);
    await assertAccountAccess(m, 'teacher', teacher.id, { transaction });
    const dept = await department(owner, transaction);
    if (a.role === 'teacher' && id !== a.id && dept && teacher.department !== dept) v.fail('Teacher is outside the student department', 403);
    if (a.role === 'department_head' && teacher.department !== a.record.department) v.fail('Teacher is outside the Head department', 403);
    return teacher;
  }
  async function period(id, transaction) {
    if (id && !await m.CoopAcademicPeriod.findByPk(v.uuid(id, 'academic_period_id'), { transaction })) v.fail('Academic period not found', 404);
    return id || null;
  }
  function actorColumns(a) {
    return { actor_student_id: a.role === 'student' ? a.id : null, actor_teacher_id: ['teacher', 'department_head'].includes(a.role) ? a.id : null, actor_admin_id: a.role === 'super_admin' ? a.id : null };
  }
  async function history(a, action, row, owner, reason, transaction, extra = {}) {
    const isChair = row instanceof C;
    const snapshot = { ...row.toJSON(), ...extra, authorized_role: a.authority || a.role,
      ...(a.chairmanAssignmentId && { authorized_chairman_assignment_id: a.chairmanAssignmentId }) };
    await H.create({ student_id: owner?.id || null, request_id: !isChair && row instanceof R && action !== 'delete' ? row.id : null,
      chairman_assignment_id: isChair && action !== 'delete' ? row.id : null, ...actorColumns(a), action, reason, snapshot }, { transaction });
    if (a.role === 'super_admin') await audit.write('admin', { actor: { role: 'super_admin', id: a.id }, action: `week5.${action}`,
      resource: { type: isChair ? 'coop_chairman' : 'coop_advising', id: row.id },
      changes: { snapshot, identity_actor_type: a.principal.identity_actor_type || 'super_admin', identity_id: a.principal.identity_id || a.id } }, transaction);
  }
  function checkVersion(row, expected) { if (row.version !== expected) v.fail('Record changed; reload the current version', 409); }
  function studentMayReceive(owner) {
    try { authorizeActor(owner, 'student'); return true; }
    catch (error) { if (error.status === 403) return false; throw error; }
  }
  function mayManage(a, row) {
    if (['super_admin', 'department_head'].includes(a.role) || (a.role === 'student' && row.student_id === a.id)
      || (a.role === 'teacher' && (row.requested_advisor_teacher_id === a.id || row.actor_teacher_id === a.id))) return;
    v.fail('Cannot manage another actor assignment', 403);
  }
  function requestActions(a, row, owner, studentEnabled = true, targetAvailable = true) {
    const admin = a.role === 'super_admin', has = permission => !admin || policy.allowed(a.principal, permission);
    const own = a.role === 'student' && row.student_id === a.id;
    const selected = ['teacher', 'department_head'].includes(a.role) && row.requested_advisor_teacher_id === a.id;
    const manages = admin || a.role === 'department_head' || own || (a.role === 'teacher' && (selected || row.actor_teacher_id === a.id));
    const pending = row.status === 'pending';
    const canonical = row.assignment_type === 'project_advisor';
    const replacement = !!row.replacement_teacher_id;
    const allocator = (admin && has('week5.requests.manage')) || a.role === 'department_head' || a.scopedChairman === true;
    const programMatches = !row.program || row.program === owner.major;
    const current = owner[pointer(row.assignment_type)];
    const confirmation = has('week5.confirmations.manage');
    studentEnabled = studentEnabled && studentMayReceive(owner);
    const canAccept = canonical && pending && (selected || (admin && !replacement)) && confirmation && studentEnabled && targetAvailable
      && programMatches && (owner.coop_advisor_teacher_id ?? null) === (owner.supervisor_teacher_id ?? null)
      && (current ?? null) === (row.replacement_teacher_id ?? null);
    return {
      accept: canAccept,
      confirm: canAccept,
      reject: canonical && pending && (admin || selected) && confirmation,
      'student-confirm': row.assignment_type === 'project_advisor' && row.status === 'confirmed' && (admin || own) && confirmation && programMatches && !row.student_confirmed_at && current === row.requested_advisor_teacher_id,
      update: canonical && pending && (replacement ? allocator : manages) && has('week5.assignments.manage'),
      reassign: canonical && (pending && !replacement ? manages : ACTIVE.includes(row.status) && allocator) && has('week5.assignments.manage'),
      cancel: canonical && pending && manages && has('week5.assignments.manage'),
      withdraw: canonical && pending && manages && has('week5.assignments.manage') && (admin || row.actor_student_id === a.id || row.actor_teacher_id === a.id || (row.origin === 'legacy' && own)),
      delete: canonical && row.status !== 'confirmed' && manages && has('week5.delete'),
    };
  }
  async function options(context) {
    return m.sequelize.transaction(async transaction => {
      const a = await actor(context, 'week5.read', transaction);
      const periods = await m.CoopAcademicPeriod.findAll({ attributes: ['id', 'academic_year', 'semester'], order: [['academic_year', 'DESC'], ['semester', 'DESC']], transaction });
      const programs = await m.CoopPrerequisiteCatalogProgram.findAll({ attributes: ['program'], order: [['program', 'ASC']], transaction });
      const grants = ['teacher', 'department_head'].includes(a.role) ? await C.findAll({ where: { teacher_id: a.id, department: a.record.department, status: 'active' }, transaction }) : [];
      return { actor: { id: a.id, role: a.role, department: a.record?.department || null, name: [a.record?.academic_title, a.record?.first_name, a.record?.last_name].filter(Boolean).join(' ') },
        permissions: a.principal?.permissions || [], periods, programs: programs.map(row => row.program), chairman_assignments: grants,
        capabilities: { chairmen: a.role === 'department_head' || (a.role === 'super_admin' && policy.allowed(a.principal, 'week5.chairmen.manage')),
          audit: a.role === 'super_admin' && policy.allowed(a.principal, 'audit.read') } };
    });
  }
  async function summary(context, query = {}) {
    const f = v.query(query);
    return m.sequelize.transaction(async transaction => {
      const a = await actor(context, 'week5.read', transaction);
      const { bind, from, condition } = listScope(a, f, 'students');
      const [result] = await select(`WITH scoped AS (SELECT s.* FROM ${from} WHERE ${condition})
        SELECT (SELECT count(*)::int FROM scoped) AS students,
          (SELECT count(*)::int FROM scoped WHERE coop_advisor_teacher_id IS NOT NULL) AS project_advisors,
          (SELECT count(*)::int FROM scoped WHERE supervisor_teacher_id IS NOT NULL) AS supervisors,
          (SELECT count(*)::int FROM scoped s WHERE s.coop_advisor_teacher_id IS NULL AND NOT EXISTS(SELECT 1 FROM coop_project_advisor_requests r WHERE r.student_id=s.id AND r.assignment_type='project_advisor' AND r.status IN ('pending','confirmed'))) AS unassigned,
          (SELECT count(*)::int FROM coop_project_advisor_requests r JOIN scoped s ON s.id=r.student_id WHERE r.status='pending' AND ($period::uuid IS NULL OR r.academic_period_id=$period::uuid)) AS pending,
          (SELECT count(*)::int FROM coop_project_advisor_requests r JOIN scoped s ON s.id=r.student_id WHERE r.assignment_type='project_advisor' AND r.status='confirmed' AND r.student_confirmed_at IS NULL AND ($period::uuid IS NULL OR r.academic_period_id=$period::uuid)) AS awaiting_student`, bind, transaction);
      return result;
    });
  }
  async function teacherDirectory(context, query = {}) {
    const f = v.query(query);
    return m.sequelize.transaction(async transaction => {
      const a = await actor(context, 'week5.read', transaction);
      const owner = (f.student_id || a.role === 'student') ? await student(f.student_id || a.id, transaction) : null;
      if (owner) await scope(a, owner, transaction, { candidate: true, period: f.academic_period_id });
      const bind = { limit: f.limit, offset: f.offset }, where = ["t.status='active'", "NOT EXISTS(SELECT 1 FROM admin_account_controls ac WHERE ac.actor_type='teacher' AND ac.actor_id=t.id AND NOT ac.enabled)"];
      if (f.teacher_id) { bind.teacher = f.teacher_id; where.push('t.id=$teacher'); }
      if (a.role === 'department_head') { bind.department = a.record.department; where.push('t.department=$department'); }
      if (a.role === 'teacher') {
        if (owner && await chairman(a, owner, f.academic_period_id, transaction)) { bind.department = a.record.department; where.push('t.department=$department'); }
        else { bind.actor = a.id; where.push('t.id=$actor'); }
      }
      if (f.search) { bind.search = `%${f.search.replace(/[\\%_]/g, '\\$&')}%`; where.push("concat_ws(' ',t.academic_title,t.first_name,t.last_name,t.department) ILIKE $search ESCAPE E'\\\\'"); }
      const condition = where.join(' AND ');
      const [{ total }] = await select(`SELECT count(*)::int AS total FROM teachers t WHERE ${condition}`, bind, transaction);
      const rows = await select(`SELECT t.id,t.academic_title,t.first_name,t.last_name,t.department,t.major FROM teachers t WHERE ${condition} ORDER BY t.first_name,t.last_name,t.id LIMIT $limit OFFSET $offset`, bind, transaction);
      return { rows, total, page: f.page, limit: f.limit };
    });
  }
  async function createInTransaction(a, owner, values, transaction, legacy = false, incumbent = null) {
    assignment.requireProjectAdvisor(values.assignment_type);
    assignment.assertPair(owner);
    await scope(a, owner, transaction, { candidate: true, period: values.academic_period_id });
    authorizeActor(owner, 'student');
    await assertAccountAccess(m, 'student', owner.id, { transaction });
    const kind = values.assignment_type;
    if (!legacy && !values.academic_period_id) v.fail('academic_period_id is required');
    const academicPeriod = await period(values.academic_period_id, transaction);
    if (!['IT', 'INE'].includes(owner.major) || !await m.CoopPrerequisiteCatalogProgram.findByPk(owner.major, { transaction })) v.fail('Student program requires configuration', 409);
    let origin = a.role === 'department_head' ? 'head' : a.role === 'super_admin' ? 'admin' : a.role;
    if (a.role === 'teacher') {
      if (incumbent || values.teacher_id !== a.id) a = await allocationActor(a, owner, academicPeriod, transaction);
      else {
        const grant = await chairman(a, owner, academicPeriod, transaction, true);
        if (grant) a = { ...a, authority: 'chairman', chairmanAssignmentId: grant.id };
      }
      if (a.authority === 'chairman') origin = 'chairman';
    }
    if ((owner.coop_advisor_teacher_id ?? null) !== incumbent) assignment.fail('ADVISOR_ASSIGNMENT_STALE');
    if (await R.findOne({ where: { student_id: owner.id, assignment_type: kind, status: { [Op.in]: incumbent ? ['pending'] : ACTIVE } }, transaction })) v.fail('มีคำขอจัดสรรที่ยังมีผลอยู่แล้ว', 409);
    if (incumbent && values.teacher_id === incumbent) v.fail('กรุณาเลือกอาจารย์คนใหม่', 409);
    await target(values.teacher_id, owner, transaction, a);
    const row = await R.create({ student_id: owner.id, requested_advisor_teacher_id: values.teacher_id, assignment_type: kind,
      academic_period_id: academicPeriod, program: owner.major, origin, ...actorColumns(a), supersedes_request_id: values.supersedes_request_id || null,
      replacement_teacher_id: incumbent, requested_at: new Date() }, { transaction });
    await history(a, 'create', row, owner, values.reason || null, transaction);
    return row;
  }
  async function create(context, body, { legacy = false } = {}) {
    const values = v.request(body);
    try {
      return await assignmentTransaction(async transaction => {
        const owner = await student(values.student_id, transaction, true);
        const a = await actor(context, 'week5.requests.manage', transaction, true);
        const row = await createInTransaction(a, owner, values, transaction, legacy);
        await actor(context, 'week5.requests.manage', transaction, true);
        return row;
      });
    } catch (error) {
      // The Head compatibility controller uses WorkflowError status. Keep the
      // driver cause so the Week 5 controller still emits its activation code.
      if (context.role === 'department_head' && ['42P01', '42703'].includes(error.original?.code || error.parent?.code)) {
        throw Object.assign(new v.WorkflowError('บริการจัดสรรอาจารย์ยังไม่พร้อม กรุณาติดต่อผู้ดูแลระบบ', 503),
          { original: error.original, parent: error.parent });
      }
      throw error;
    }
  }
  async function replaceRequest(a, owner, row, { teacher_id, academic_period_id, reason }, values, before, transaction, legacy) {
    const pending = row.status === 'pending';
    const incumbent = pending ? row.replacement_teacher_id ?? null : row.requested_advisor_teacher_id;
    if (incumbent) {
      a = await allocationActor(a, owner, academic_period_id || row.academic_period_id, transaction);
      await assertReplacementProposal(a, owner, incumbent, transaction);
    }
    if (pending) {
      await row.update(values, { transaction });
      await history(a, 'reassign', row, owner, reason, transaction, { before });
    }
    return createInTransaction(a, owner, { teacher_id, assignment_type: row.assignment_type,
      academic_period_id: academic_period_id || row.academic_period_id, supersedes_request_id: pending ? row.id : null, reason }, transaction, legacy, incumbent);
  }
  async function assertReplacementProposal(a, owner, incumbent, transaction) {
    if (a.role === 'super_admin') policy.requirePermission(a.principal, 'week5.requests.manage');
    if (owner.coop_advisor_teacher_id !== incumbent) assignment.fail('ADVISOR_ASSIGNMENT_STALE');
    await assignment.assertAssignmentChange(m, owner, transaction);
  }
  async function assertReplacementAuthority(row, owner, transaction) {
    // The accepting Teacher confirms the proposal, not the allocator's authority.
    if (row.origin === 'admin') {
      policy.developmentOnly();
      const grant = await m.SuperAdmin.findByPk(row.actor_admin_id, { transaction, lock: transaction.LOCK.SHARE });
      if (!grant?.is_active) assignment.fail('ADVISOR_ALLOCATION_SCOPE_CHANGED');
      await assertAccountAccess(m, 'super_admin', grant.id, { transaction });
      policy.requirePermission(grant, 'week5.requests.manage');
      policy.requirePermission(grant, 'week5.assignments.manage');
      if (grant.teacher_id) {
        const teacher = await m.Teacher.findByPk(grant.teacher_id, { attributes: TEACHER_FIELDS, transaction, lock: transaction.LOCK.SHARE });
        if (!teacher || teacher.status !== 'active' || teacher.is_department_head) assignment.fail('ADVISOR_ALLOCATION_SCOPE_CHANGED');
        await assertAccountAccess(m, 'teacher', teacher.id, { transaction });
      }
      return;
    }
    const record = await m.Teacher.findByPk(row.actor_teacher_id, { attributes: TEACHER_FIELDS, transaction, lock: transaction.LOCK.SHARE });
    if (!record || record.status !== 'active') assignment.fail('ADVISOR_ALLOCATION_SCOPE_CHANGED');
    await assertAccountAccess(m, 'teacher', record.id, { transaction });
    const role = authorizeActor(record, 'teacher');
    const a = { id: record.id, role, record };
    if (row.origin === 'head' && role === 'department_head') await scope(a, owner, transaction);
    else if (row.origin === 'chairman' && role === 'teacher') {
      const grant = await chairman(a, owner, row.academic_period_id, transaction, true);
      const proposal = await H.findOne({ where: { request_id: row.id, action: 'create' }, attributes: ['snapshot'], transaction });
      if (!grant || grant.id !== proposal?.snapshot?.authorized_chairman_assignment_id) assignment.fail('ADVISOR_ALLOCATION_SCOPE_CHANGED');
    } else assignment.fail('ADVISOR_ALLOCATION_SCOPE_CHANGED');
    await target(row.requested_advisor_teacher_id, owner, transaction, a);
  }
  async function selectStudentProjectAdvisor(context, studentId, body, readSelection) {
    if (context.role !== 'student' || context.claims?.id !== studentId) v.fail('Student session is required', 403);
    const { teacher_id, expected_pending } = v.studentAdvisorSelection(body);
    return assignmentTransaction(async transaction => {
      // All assignment writers serialize on Student, even if no request exists.
      const owner = await student(studentId, transaction, true);
      const a = await actor(context, 'week5.requests.manage', transaction, true);
      if (a.id !== owner.id) v.fail('Student ownership is required', 403);
      const current = await R.findOne({ where: { student_id: owner.id, assignment_type: 'project_advisor',
        status: { [Op.in]: ACTIVE } }, transaction, lock: transaction.LOCK.UPDATE });
      if (owner.coop_advisor_teacher_id || owner.supervisor_teacher_id || current?.status === 'confirmed') {
        throw Object.assign(new v.WorkflowError('ไม่สามารถเปลี่ยนอาจารย์ที่ยืนยันแล้วได้', 409), { code: 'ADVISOR_CONFIRMED' });
      }
      let selected;
      if (expected_pending === null) {
        if (current) v.fail('Request changed; reload the current assignment', 409);
        selected = await createInTransaction(a, owner, { teacher_id, assignment_type: 'project_advisor' }, transaction, true);
      } else {
        if (!current || current.status !== 'pending' || current.id !== expected_pending.id) v.fail('Request changed; reload the current assignment', 409);
        checkVersion(current, expected_pending.version);
        const reason = 'Student selected a different project advisor';
        selected = current.requested_advisor_teacher_id === teacher_id ? current : await replaceRequest(a, owner, current, { teacher_id, reason }, {
          version: current.version + 1, status: 'superseded', superseded_at: new Date(), cancellation_reason: reason,
        }, current.toJSON(), transaction, true);
      }
      // Return the selection that this POST committed, not a second request's state
      // read after releasing the Student lock. A failed readback rolls back writes.
      const snapshot = await readSelection(transaction);
      const row = snapshot.advisor_request;
      if (row?.id !== selected.id || row.version !== selected.version || row.status !== 'pending' || row.teacher?.id !== teacher_id) {
        v.fail('Request changed; reload the current assignment', 409);
      }
      await actor(context, 'week5.requests.manage', transaction, true);
      return snapshot;
    });
  }
  async function mutate(context, id, action, body, { legacy = false, compatibilityTeacherId = null } = {}) {
    v.uuid(id);
    const reassign = ['update', 'reassign'].includes(action);
    const reason = reassign ? v.request(body, true).reason : v.decision(body, ['reject', 'cancel', 'withdraw', 'delete'].includes(action));
    const discovery = compatibilityTeacherId
      ? await R.findOne({ where: { id, assignment_type: 'project_advisor', requested_advisor_teacher_id: compatibilityTeacherId }, attributes: ['student_id'] })
      : await R.findByPk(id, { attributes: ['student_id'] });
    if (!discovery) v.fail('Request not found', 404);
    return assignmentTransaction(async transaction => {
      const owner = await student(discovery.student_id, transaction, true);
      const permission = ['accept', 'confirm', 'student-confirm', 'reject'].includes(action) ? 'week5.confirmations.manage' : action === 'delete' ? 'week5.delete' : 'week5.assignments.manage';
      const a = await actor(context, permission, transaction, true);
      const row = await R.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!row || row.student_id !== owner.id) v.fail('Request not found', 404);
      if (compatibilityTeacherId && (a.id !== compatibilityTeacherId || row.assignment_type !== 'project_advisor'
        || row.requested_advisor_teacher_id !== a.id)) v.fail('Request not found', 404);
      const replacing = reassign && (row.status === 'confirmed' || !!row.replacement_teacher_id);
      await scope(a, owner, transaction, { period: (replacing && body.academic_period_id) || row.academic_period_id });
      if (!replacing) mayManage(a, row);
      checkVersion(row, body.expected_version);
      assignment.requireProjectAdvisor(row.assignment_type);
      if (compatibilityTeacherId && row.status !== 'pending') {
        v.fail('Request or assignment changed; reload the current assignment', 409);
      }
      if (['accept', 'confirm', 'student-confirm'].includes(action) && row.program && row.program !== owner.major) v.fail('Student program changed; review and reassign the request', 409);
      const before = row.toJSON(), field = pointer(row.assignment_type), now = new Date();
      const values = { version: row.version + 1 };
      if (a.role === 'student' && (reassign || ['cancel', 'withdraw', 'delete'].includes(action)) && row.status === 'confirmed') {
        throw Object.assign(new v.WorkflowError('ไม่สามารถเปลี่ยนอาจารย์ที่ยืนยันแล้วได้', 409), { code: 'ADVISOR_CONFIRMED' });
      }
      if (['accept', 'confirm'].includes(action)) {
        authorizeActor(owner, 'student');
        await assertAccountAccess(m, 'student', owner.id, { transaction });
        if (a.role !== 'super_admin' && !(a.role === 'teacher' && row.requested_advisor_teacher_id === a.id) && !(a.role === 'department_head' && row.requested_advisor_teacher_id === a.id)) v.fail('Only the selected Teacher or an authorized Admin may confirm', 403);
        if (row.status !== 'pending') v.fail('Request is no longer pending', 409);
        const incumbent = row.replacement_teacher_id ?? null;
        if ((owner[field] ?? null) !== incumbent) assignment.fail('ADVISOR_ASSIGNMENT_STALE');
        if (incumbent && a.role === 'super_admin') assignment.fail('ADVISOR_REPLACEMENT_REQUIRED');
        await target(row.requested_advisor_teacher_id, owner, transaction, a);
        Object.assign(values, { status: 'confirmed', confirmed_at: now, confirmed_by_teacher_id: a.role === 'super_admin' ? null : a.id, confirmed_by_admin_id: a.role === 'super_admin' ? a.id : null });
        const previous = await R.findOne({ where: { student_id: owner.id, assignment_type: 'project_advisor', status: 'confirmed' }, transaction, lock: transaction.LOCK.UPDATE });
        if (previous && (!incumbent || previous.requested_advisor_teacher_id !== incumbent)) assignment.fail('ADVISOR_ASSIGNMENT_INCONSISTENT');
        if (incumbent) await assertReplacementAuthority(row, owner, transaction);
        await actor(context, permission, transaction, true);
        await assignment.writePair(m, owner, row.requested_advisor_teacher_id, transaction);
        if (previous) {
          const snapshot = previous.toJSON();
          await previous.update({ status: 'superseded', superseded_at: now, version: previous.version + 1 }, { transaction });
          await history(a, 'reassign', previous, owner, null, transaction, { before: snapshot, successor_request_id: row.id });
        }
      } else if (action === 'student-confirm') {
        if (a.role !== 'super_admin' && !(a.role === 'student' && owner.id === a.id)) v.fail('Student confirmation requires its owner', 403);
        if (row.assignment_type !== 'project_advisor' || row.status !== 'confirmed' || owner[field] !== row.requested_advisor_teacher_id || row.student_confirmed_at) v.fail('Project advisor is not awaiting student confirmation', 409);
        Object.assign(values, { student_confirmed_at: now, student_confirmed_by_admin_id: a.role === 'super_admin' ? a.id : null });
      } else if (action === 'reject') {
        if (a.role !== 'super_admin' && row.requested_advisor_teacher_id !== a.id) v.fail('Only the selected Teacher may reject', 403);
        if (row.status !== 'pending') v.fail('Only pending requests can be rejected', 409);
        Object.assign(values, { status: 'rejected', rejected_at: now, rejection_reason: reason });
      } else if (reassign) {
        if (action === 'update' && row.status !== 'pending') v.fail('Only pending requests can be edited', 409);
        if (!ACTIVE.includes(row.status)) v.fail('Only active requests can be reassigned', 409);
        Object.assign(values, { status: 'superseded', superseded_at: now, cancellation_reason: reason });
        const next = await replaceRequest(a, owner, row, { teacher_id: body.teacher_id, academic_period_id: body.academic_period_id, reason }, values, before, transaction, legacy);
        await actor(context, permission, transaction, true);
        return next;
      } else if (['cancel', 'withdraw', 'delete'].includes(action)) {
        if (row.status === 'confirmed') assignment.fail('ADVISOR_REPLACEMENT_REQUIRED');
        if (action === 'withdraw' && (row.status !== 'pending' || !(a.role === 'super_admin' || row.actor_student_id === a.id || row.actor_teacher_id === a.id || (row.origin === 'legacy' && owner.id === a.id)))) v.fail('Only the requester may withdraw a pending request', 409);
        if (action === 'delete' && row.status !== 'confirmed' && !row.confirmed_at && owner[field] !== row.requested_advisor_teacher_id && !await H.count({ where: { request_id: row.id }, transaction })) {
          await history(a, 'delete', row, owner, reason, transaction, { before });
          await row.destroy({ transaction });
          await actor(context, permission, transaction, true);
          return { id, deleted: true, retained: false };
        }
        if (!ACTIVE.includes(row.status)) {
          if (action === 'delete') return { id, deleted: false, retained: true, status: row.status };
          v.fail('Request is no longer active', 409);
        }
        Object.assign(values, { status: 'cancelled', cancelled_at: now, cancellation_reason: reason });
      } else v.fail('Unsupported action');
      await row.update(values, { transaction });
      await history(a, action, row, owner, reason, transaction, { before,
        ...(['accept', 'confirm'].includes(action) && { assignment_before: row.replacement_teacher_id ?? null, assignment_after: row.requested_advisor_teacher_id }) });
      await actor(context, permission, transaction, true);
      return action === 'delete' ? { id, deleted: false, retained: true, request: row } : row;
    });
  }
  function sqlScope(a, bind, alias = 's') {
    bind.actor = a.id;
    if (a.role === 'super_admin') return 'TRUE';
    if (a.role === 'student') return `${alias}.id=$actor`;
    bind.department = a.record.department || '';
    const dept = `EXISTS (SELECT 1 FROM teachers ca WHERE ca.id=${alias}.advisor_teacher_id AND ca.department=$department AND btrim(ca.department)<>'')`;
    if (a.role === 'department_head') return dept;
    return `(${alias}.advisor_teacher_id=$actor OR ${alias}.coop_advisor_teacher_id=$actor OR ${alias}.supervisor_teacher_id=$actor OR EXISTS(SELECT 1 FROM coop_project_advisor_requests ar WHERE ar.student_id=${alias}.id AND ar.requested_advisor_teacher_id=$actor) OR EXISTS(SELECT 1 FROM coop_chairman_assignments c WHERE c.teacher_id=$actor AND c.status='active' AND c.program=${alias}.major AND c.department=$department AND ${dept} AND ($period::uuid IS NULL OR c.academic_period_id=$period::uuid)))`;
  }
  const requestChairmanScope = `EXISTS(SELECT 1 FROM coop_chairman_assignments c JOIN teachers ca ON ca.id=s.advisor_teacher_id
    WHERE c.teacher_id=$actor AND c.department=$department AND ca.department=c.department AND c.program=s.major
      AND c.status='active' AND c.academic_period_id=COALESCE($period::uuid,r.academic_period_id))`;
  function listScope(a, f, kind) {
    const bind = { period: f.academic_period_id || null, limit: f.limit, offset: f.offset };
    const where = ["s.track='co_op'", sqlScope(a, bind)];
    if (f.chairman_only === 'true') {
      if (!['teacher', 'department_head'].includes(a.role)) v.fail('Chairman workspace requires a scoped Teacher assignment', 403);
      bind.department = a.record.department || '';
      where[1] = "EXISTS(SELECT 1 FROM coop_chairman_assignments c JOIN teachers ca ON ca.id=s.advisor_teacher_id WHERE c.teacher_id=$actor AND c.status='active' AND c.department=$department AND ca.department=c.department AND c.program=s.major AND ($period::uuid IS NULL OR c.academic_period_id=$period::uuid))";
    }
    if (f.search) { bind.search = `%${f.search.replace(/[\\%_]/g, '\\$&')}%`; where.push("(s.student_id ILIKE $search ESCAPE E'\\\\' OR concat_ws(' ',s.first_name,s.last_name) ILIKE $search ESCAPE E'\\\\')"); }
    if (f.program) { bind.program = f.program; where.push('s.major=$program'); }
    if (f.student_id) { bind.student = f.student_id; where.push('s.id=$student'); }
    const requests = kind === 'requests';
    if (requests) {
      if (f.assignment_type) { bind.type = f.assignment_type; where.push('r.assignment_type=$type'); }
      if (f.status) { bind.status = f.status; where.push('r.status=$status'); }
      if (f.teacher_id) { bind.teacher = f.teacher_id; where.push('r.requested_advisor_teacher_id=$teacher'); }
      if (f.academic_period_id) where.push('r.academic_period_id=$period::uuid');
    } else {
      if (f.status) { bind.status = f.status; where.push('EXISTS(SELECT 1 FROM coop_project_advisor_requests ar WHERE ar.student_id=s.id AND ar.status=$status)'); }
      if (f.teacher_id) { bind.teacher = f.teacher_id; where.push('(s.advisor_teacher_id=$teacher OR s.coop_advisor_teacher_id=$teacher OR s.supervisor_teacher_id=$teacher)'); }
      if (f.academic_period_id) where.push('EXISTS (SELECT 1 FROM coop_requests cr WHERE cr.student_id=s.id AND cr.academic_period_id=$period::uuid) OR EXISTS (SELECT 1 FROM coop_project_advisor_requests ar WHERE ar.student_id=s.id AND ar.academic_period_id=$period::uuid)');
      if (f.unassigned !== undefined) {
        const field = pointer(f.assignment_type || 'project_advisor');
        bind.type = f.assignment_type || 'project_advisor';
        const unassigned = `(s.${field} IS NULL AND NOT EXISTS(SELECT 1 FROM coop_project_advisor_requests ar WHERE ar.student_id=s.id AND ar.assignment_type=$type AND ar.status IN ('pending','confirmed')))`;
        where.push(f.unassigned === 'true' ? unassigned : `NOT ${unassigned}`);
          if (a.role === 'teacher' && f.unassigned === 'true' && f.chairman_only !== 'true') where[1] = `(${where[1]} OR EXISTS(SELECT 1 FROM teachers ca WHERE ca.id=s.advisor_teacher_id AND ca.department=$department AND btrim(ca.department)<>''))`;
      }
    }
    const from = requests ? 'coop_project_advisor_requests r JOIN students s ON s.id=r.student_id LEFT JOIN teachers t ON t.id=r.requested_advisor_teacher_id' : 'students s';
    const condition = where.map(part => `(${part})`).join(' AND ');
    return { bind, from, condition, requests };
  }
  async function list(context, query = {}, kind = 'students') {
    const f = v.query(query);
    if (kind === 'requests' && f.unassigned !== undefined) v.fail('unassigned is a Student filter');
    // H02 derives department scope, total and rows from one snapshot.
    const options = context.role === 'department_head' && kind === 'students'
      ? { isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ, readOnly: true }
      : {};
    return m.sequelize.transaction(options, async transaction => {
      const a = await actor(context, 'week5.read', transaction);
      const { bind, from, condition, requests } = listScope(a, f, kind);
      const [{ count }] = await select(`SELECT count(*)::int AS count FROM ${from} WHERE ${condition}`, bind, transaction);
      const teacherName = field => `(SELECT concat_ws(' ',x.academic_title,x.first_name,x.last_name) FROM teachers x WHERE x.id=s.${field})`;
      const columns = requests ? `r.*,s.student_id AS student_code,concat_ws(' ',s.first_name,s.last_name) AS student_name,s.major AS student_program,s.status AS student_status,
        s.coop_advisor_teacher_id AS current_project_advisor_id,s.supervisor_teacher_id AS current_supervisor_id,concat_ws(' ',t.academic_title,t.first_name,t.last_name) AS teacher_name,
        ${a.role === 'teacher' ? requestChairmanScope : 'FALSE'} AS scoped_chairman,
        (t.status='active' AND NOT EXISTS(SELECT 1 FROM admin_account_controls ac WHERE ac.actor_type='teacher' AND ac.actor_id=t.id AND NOT ac.enabled)) AS target_available,
        NOT EXISTS(SELECT 1 FROM admin_account_controls ac WHERE ac.actor_type='student' AND ac.actor_id=s.id AND NOT ac.enabled) AS student_enabled`
        : `s.id,s.student_id,s.first_name,s.last_name,s.major,s.status,s.advisor_teacher_id,s.coop_advisor_teacher_id,s.supervisor_teacher_id,
        ${teacherName('advisor_teacher_id')} AS class_advisor_name,${teacherName('coop_advisor_teacher_id')} AS project_advisor_name,${teacherName('supervisor_teacher_id')} AS supervisor_name`;
      const rows = await select(`SELECT ${columns} FROM ${from} WHERE ${condition} ORDER BY ${requests ? 'r.created_at DESC,r.id' : 's.student_id,s.id'} LIMIT $limit OFFSET $offset`, bind, transaction);
      if (requests) for (const row of rows) {
        row.actions = requestActions({ ...a, scopedChairman: row.scoped_chairman }, row, { id: row.student_id, track: 'co_op', status: row.student_status, major: row.student_program, coop_advisor_teacher_id: row.current_project_advisor_id, supervisor_teacher_id: row.current_supervisor_id }, row.student_enabled, row.target_available);
        delete row.scoped_chairman;
      }
      return { rows, total: count, page: f.page, limit: f.limit };
    });
  }
  async function detail(context, id, kind = 'students', query = {}) {
    v.uuid(id);
    const f = v.query(query);
    return m.sequelize.transaction(async transaction => {
      const a = await actor(context, 'week5.read', transaction);
      // S08-confirmed read never needs replacement lineage to calculate the Student action.
      // Keep the full request contract for pending rows and all other actors.
      const confirmation = kind === 'requests' && a.role === 'student' ? await R.findOne({
        where: { id, student_id: a.id, assignment_type: 'project_advisor', status: 'confirmed' },
        attributes: STUDENT_CONFIRMATION_READ_FIELDS, transaction,
      }) : null;
      const row = kind === 'requests' ? confirmation || await R.findByPk(id, { transaction }) : null;
      if (kind === 'requests' && !row) v.fail('Request not found', 404);
      const owner = await student(row?.student_id || id, transaction);
      const available = f.unassigned === 'true' && !owner[pointer(f.assignment_type || 'project_advisor')]
        && !await R.count({ where: { student_id: owner.id, assignment_type: f.assignment_type || 'project_advisor', status: { [Op.in]: ACTIVE } }, transaction });
      await scope(a, owner, transaction, { candidate: available && f.chairman_only !== 'true', period: row?.academic_period_id || f.academic_period_id });
      if (f.chairman_only === 'true' && (!['teacher', 'department_head'].includes(a.role) || !await chairman({ ...a, role: 'teacher' }, owner, f.academic_period_id, transaction))) v.fail('Outside Chairman assignment', 403);
      const studentEnabled = (await accountControl(m, 'student', owner.id, transaction))?.enabled !== false;
      if (row) {
        const targetTeacher = await m.Teacher.findByPk(row.requested_advisor_teacher_id, { attributes: TEACHER_FIELDS, transaction });
        const targetAvailable = targetTeacher?.status === 'active' && (await accountControl(m, 'teacher', targetTeacher.id, transaction))?.enabled !== false;
        const scopedChairman = !!await chairman(a, owner, f.academic_period_id || row.academic_period_id, transaction);
        return { ...row.toJSON(), teacher: targetTeacher, actions: requestActions({ ...a, scopedChairman }, row, owner, studentEnabled, targetAvailable) };
      }
      const requests = await R.findAll({ where: { student_id: owner.id, status: { [Op.in]: ACTIVE } }, transaction });
      const ids = [...new Set([owner.advisor_teacher_id, owner.coop_advisor_teacher_id, owner.supervisor_teacher_id, ...requests.map(r => r.requested_advisor_teacher_id)].filter(Boolean))];
      const teachers = await m.Teacher.findAll({ where: { id: { [Op.in]: ids } }, attributes: TEACHER_FIELDS, transaction });
      const disabled = await m.AdminAccountControl.findAll({ where: { actor_type: 'teacher', actor_id: { [Op.in]: ids }, enabled: false }, attributes: ['actor_id'], transaction });
      const classInUse = owner.coop_advisor_teacher_id || owner.supervisor_teacher_id || requests.length || await m.CoopRequest.count({ where: { student_id: owner.id, status: { [Op.notIn]: ['cancelled', 'rejected'] } }, transaction });
      const manage = a.role === 'super_admin' ? policy.allowed(a.principal, 'week5.assignments.manage') : ['student', 'department_head'].includes(a.role);
      const canCreate = a.role === 'super_admin' ? policy.allowed(a.principal, 'week5.requests.manage') : true;
      const programConfigured = !!await m.CoopPrerequisiteCatalogProgram.findByPk(owner.major, { attributes: ['program'], transaction });
      const chair = a.role === 'teacher' ? await C.findAll({ where: { teacher_id: a.id, department: a.record.department, program: owner.major, status: 'active' }, attributes: ['academic_period_id'], transaction }) : [];
      const chairPeriods = new Set(chair.length && await department(owner, transaction) === a.record.department ? chair.map(item => item.academic_period_id) : []);
      const legacy = { supervisor: false, project_advisor: !!owner.coop_advisor_teacher_id && !requests.some(r => r.assignment_type === 'project_advisor')
        && (a.role === 'department_head' || (a.role === 'super_admin' && manage && canCreate) || chairPeriods.has(f.academic_period_id)) };
      return { student: owner, teachers, project: await m.CoopProject.findOne({ where: { student_id: owner.id }, attributes: ['id', 'student_id', 'topic'], transaction }),
        requests: requests.map(r => ({ ...r.toJSON(), actions: requestActions({ ...a, scopedChairman: chairPeriods.has(f.academic_period_id || r.academic_period_id) }, r, owner, studentEnabled, teachers.some(t => t.id === r.requested_advisor_teacher_id && t.status === 'active') && !disabled.some(d => d.actor_id === r.requested_advisor_teacher_id)) })),
        capabilities: { class_advisor: manage && !classInUse, class_advisor_reason: classInUse ? 'มีคำร้องหรือการมอบหมายที่ต้องรักษา Class Advisor เดิม' : null,
          create: { supervisor: false, project_advisor: canCreate && studentEnabled && studentMayReceive(owner) && programConfigured && !owner.coop_advisor_teacher_id && !owner.supervisor_teacher_id
            && !requests.some(r => r.assignment_type === 'project_advisor') }, legacy } };
    });
  }
  async function historyList(context, studentId, query = {}) {
    const f = v.query(query);
    return m.sequelize.transaction(async transaction => {
      const a = await actor(context, 'week5.read', transaction), owner = await student(studentId, transaction);
      const available = f.unassigned === 'true' && !owner[pointer(f.assignment_type || 'project_advisor')]
        && !await R.count({ where: { student_id: owner.id, assignment_type: f.assignment_type || 'project_advisor', status: { [Op.in]: ACTIVE } }, transaction });
      await scope(a, owner, transaction, { candidate: available && f.chairman_only !== 'true', period: f.academic_period_id });
      if (f.chairman_only === 'true' && (!['teacher', 'department_head'].includes(a.role) || !await chairman({ ...a, role: 'teacher' }, owner, f.academic_period_id, transaction))) v.fail('Outside Chairman assignment', 403);
      const where = { student_id: owner.id };
      return { ...await H.findAndCountAll({ where, order: [['createdAt', 'DESC'], ['id', 'DESC']], limit: f.limit, offset: f.offset, transaction }), page: f.page, limit: f.limit };
    });
  }
  async function requestHistory(context, id, query = {}) {
    const f = v.query(query);
    return m.sequelize.transaction(async transaction => {
      const a = await actor(context, 'week5.read', transaction), row = await R.findByPk(v.uuid(id), { transaction });
      if (!row) v.fail('Request not found', 404);
      const owner = await student(row.student_id, transaction);
      await scope(a, owner, transaction, { period: row.academic_period_id });
      return H.findAndCountAll({ where: { request_id: id }, order: [['createdAt', 'DESC'], ['id', 'DESC']], limit: f.limit, offset: f.offset, transaction });
    });
  }
  async function classAdvisor(context, id, body) {
    v.object(body, ['teacher_id', 'expected_teacher_id', 'reason']);
    if (body.teacher_id !== null) v.uuid(body.teacher_id, 'teacher_id');
    if (body.expected_teacher_id !== null) v.uuid(body.expected_teacher_id, 'expected_teacher_id');
    const reason = v.text(body.reason, 'reason', 2000);
    return m.sequelize.transaction(async transaction => {
      const owner = await student(id, transaction, true), a = await actor(context, 'week5.assignments.manage', transaction, true);
      await scope(a, owner, transaction);
      if (!['student', 'super_admin', 'department_head'].includes(a.role)) v.fail('Cannot change Class Advisor', 403);
      if (owner.advisor_teacher_id !== body.expected_teacher_id) v.fail('Class Advisor changed; reload', 409);
      if (owner.advisor_teacher_id === body.teacher_id) return owner;
      await require('./coopClassAdvisor.service').assertClassAdvisorChange(m, owner.id, transaction);
      if (body.teacher_id) await target(body.teacher_id, owner, transaction, a);
      const before = owner.advisor_teacher_id;
      await owner.update({ advisor_teacher_id: body.teacher_id }, { fields: ['advisor_teacher_id'], transaction });
      await history(a, 'class-advisor', owner, owner, reason, transaction, { before_teacher_id: before });
      return owner;
    });
  }
  // Explicitly handle pre-existing pointers without manufacturing a past request
  // or pretending that a Teacher/Student confirmation was recorded.
  async function legacyAssignment(context, id, type, action, body) {
    if (!v.TYPES.includes(type) || !['cancel', 'reassign'].includes(action)) v.fail('Invalid assignment action');
    v.object(body, ['expected_teacher_id', 'reason', ...(action === 'reassign' ? ['teacher_id', 'academic_period_id'] : [])]);
    v.uuid(body.expected_teacher_id, 'expected_teacher_id');
    const reason = v.text(body.reason, 'reason', 2000);
    return assignmentTransaction(async transaction => {
      const owner = await student(id, transaction, true), a = await actor(context, 'week5.assignments.manage', transaction, true);
      const authority = await allocationActor(a, owner, body.academic_period_id, transaction);
      assignment.requireProjectAdvisor(type);
      const previous = owner.coop_advisor_teacher_id;
      if (!previous || previous !== body.expected_teacher_id) v.fail('Assignment changed; reload the current Teacher', 409);
      if (await R.count({ where: { student_id: owner.id, assignment_type: type, status: { [Op.in]: ACTIVE } }, transaction })) v.fail('Use the active request lifecycle for this assignment', 409);
      if (action === 'cancel') assignment.fail('ADVISOR_REPLACEMENT_REQUIRED');
      await assertReplacementProposal(authority, owner, previous, transaction);
      const row = await createInTransaction(authority, owner, { teacher_id: v.uuid(body.teacher_id, 'teacher_id'), academic_period_id: body.academic_period_id, assignment_type: type, reason }, transaction, false, previous);
      await actor(context, 'week5.assignments.manage', transaction, true);
      return row;
    });
  }
  async function chairmen(context, query = {}) {
    const f = v.query(query, { chairman: true });
    return m.sequelize.transaction(async transaction => {
      const a = await actor(context, 'week5.read', transaction);
      if (!['super_admin', 'department_head', 'teacher'].includes(a.role)) v.fail('Chairman directory requires Teacher access', 403);
      const where = a.role === 'super_admin' ? {} : a.role === 'department_head' ? { department: a.record.department } : { teacher_id: a.id };
      if (f.program) where.program = f.program;
      if (f.academic_period_id) where.academic_period_id = f.academic_period_id;
      if (f.status) where.status = f.status;
      if (f.teacher_id) { if (a.role === 'teacher' && f.teacher_id !== a.id) v.fail('Outside scope', 403); where.teacher_id = f.teacher_id; }
      if (f.search) where[Op.and] = [{ [Op.or]: [{ department: { [Op.iLike]: `%${f.search}%` } }, { '$teacher.first_name$': { [Op.iLike]: `%${f.search}%` } }, { '$teacher.last_name$': { [Op.iLike]: `%${f.search}%` } }] }];
      return { ...await C.findAndCountAll({ where, include: [{ model: m.Teacher, as: 'teacher', attributes: TEACHER_FIELDS }], order: [['createdAt', 'DESC'], ['id', 'DESC']], limit: f.limit, offset: f.offset, transaction }), page: f.page, limit: f.limit };
    });
  }
  async function manageChairman(context, id, action, body) {
    v.object(body, ['teacher_id', 'academic_period_id', 'department', 'program', 'expected_version', 'reason']);
    if (id) { v.uuid(id); v.version(body); }
    const reason = v.text(body.reason, 'reason', 2000);
    return m.sequelize.transaction(async transaction => {
      const a = await actor(context, 'week5.chairmen.manage', transaction, true);
      if (!['super_admin', 'department_head'].includes(a.role)) v.fail('Head or Admin required', 403);
      let row = id ? await C.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE }) : null;
      if (id && !row) v.fail('Chairman assignment not found', 404);
      if (row) {
        checkVersion(row, body.expected_version);
        if (a.role === 'department_head' && row.department !== a.record.department) v.fail('Outside Head department', 403);
        if (row.status !== 'active') v.fail('Chairman assignment is no longer active', 409);
        const before = row.toJSON();
        await row.update({ status: 'cancelled', cancelled_at: new Date(), cancellation_reason: reason, version: row.version + 1 }, { transaction });
        await history(a, action, row, null, reason, transaction, { before });
        if (['cancel', 'delete'].includes(action)) return { assignment: row, deleted: false, retained: true };
      }
      const dept = body.department !== undefined ? v.text(body.department, 'department') : row?.department;
      if (!dept) v.fail('department is required');
      const program = body.program ?? row?.program;
      if (!['IT', 'INE'].includes(program) || !await m.CoopPrerequisiteCatalogProgram.findByPk(program, { transaction })) v.fail('Program is not configured');
      const academicPeriod = await period(body.academic_period_id || row?.academic_period_id, transaction);
      if (!academicPeriod) v.fail('academic_period_id is required');
      if (a.role === 'department_head' && dept !== a.record.department) v.fail('Outside Head department', 403);
      const teacher = await m.Teacher.findByPk(v.uuid(body.teacher_id, 'teacher_id'), { attributes: TEACHER_FIELDS, transaction, lock: transaction.LOCK.SHARE });
      if (!teacher || teacher.status !== 'active' || teacher.department !== dept) v.fail('Active Teacher in the assigned department is required', 403);
      await assertAccountAccess(m, 'teacher', teacher.id, { transaction });
      const created = await C.create({ teacher_id: teacher.id, department: dept, program, academic_period_id: academicPeriod,
        assigned_by_teacher_id: a.role === 'department_head' ? a.id : null, assigned_by_admin_id: a.role === 'super_admin' ? a.id : null }, { transaction });
      await history(a, 'chairman-create', created, null, reason, transaction);
      return created;
    });
  }
  async function chairmanHistory(context, id, query = {}) {
    const f = v.query(query);
    return m.sequelize.transaction(async transaction => {
      const a = await actor(context, 'week5.read', transaction), row = await C.findByPk(v.uuid(id), { transaction });
      if (!row) v.fail('Chairman assignment not found', 404);
      if (a.role !== 'super_admin' && !(a.role === 'department_head' && a.record.department === row.department) && !(a.role === 'teacher' && row.teacher_id === a.id)) v.fail('Outside scope', 403);
      return H.findAndCountAll({ where: { chairman_assignment_id: id }, order: [['createdAt', 'DESC'], ['id', 'DESC']], limit: f.limit, offset: f.offset, transaction });
    });
  }
  async function chairmanDetail(context, id) {
    return m.sequelize.transaction(async transaction => {
      const a = await actor(context, 'week5.read', transaction), row = await C.findByPk(v.uuid(id), { transaction });
      if (!row) v.fail('Chairman assignment not found', 404);
      if (a.role !== 'super_admin' && !(a.role === 'department_head' && a.record.department === row.department) && !(a.role === 'teacher' && row.teacher_id === a.id)) v.fail('Outside scope', 403);
      return row;
    });
  }
  return { create, mutate, selectStudentProjectAdvisor, list, detail, historyList, requestHistory, classAdvisor, legacyAssignment, chairmen, manageChairman, chairmanHistory, chairmanDetail, options, summary, teacherDirectory };
}
module.exports = { createCoopAdvisingService };
