const { createHash } = require('node:crypto');
const { QueryTypes, Op } = require('sequelize');
const p = require('./superAdmin.policy');
const { createAuditService } = require('./audit.service');
const { accountControl } = require('./adminAccountAccess.service');
const { toSafeTeacherProfile } = require('./teacherAuth.service');
const { toSafeDepartmentStaffProfile } = require('./staffAuth.service');
const { resolveAdminPrincipal, stampMatches, credentialStamp } = require('./teacherAdminGrant.service');
const { isThaiPersonName } = require('../validators/personName.validator');
const ADMIN_LOCK = 'SELECT pg_advisory_xact_lock(63828018)';
const BASE_FIELDS = ['id', 'first_name', 'last_name', 'email'];
const ACCOUNT_UNION = `
 SELECT id,email,first_name,last_name,student_id::text AS student_id,major::text AS major,year_level,NULL::text AS department,NULL::text AS position,'student'::text AS actor_type,'student'::text AS role,true AS native_active FROM public.students
 UNION ALL SELECT id,email,first_name,last_name,NULL::text,NULL::text,NULL::integer,department::text,position::text,'teacher',CASE WHEN is_department_head THEN 'department_head' ELSE 'teacher' END,status='active' FROM public.teachers
 UNION ALL SELECT id,email,first_name,last_name,NULL::text,NULL::text,NULL::integer,department::text,position::text,'department_staff','department_staff',is_active FROM public.department_staffs
 UNION ALL SELECT id,email,first_name,last_name,NULL::text,NULL::text,NULL::integer,NULL::text,NULL::text,'super_admin','super_admin',is_active FROM public.super_admins WHERE teacher_id IS NULL`;
const ACCOUNT_VIEW = `SELECT a.*,a.native_active AND COALESCE(c.enabled,true) AS active,g.id AS admin_grant_id,
 COALESCE(g.is_active,false) AS admin_enabled, (a.actor_type='teacher' AND EXISTS(SELECT 1 FROM public.students s WHERE s.coop_advisor_teacher_id=a.id)) AS project_advisor FROM (${ACCOUNT_UNION}) a LEFT JOIN public.admin_account_controls c ON c.actor_type=a.actor_type AND c.actor_id=a.id
 LEFT JOIN public.super_admins g ON a.actor_type='teacher' AND g.teacher_id=a.id`;
function createSuperAdminService({ models = require('../models'), now = Date.now } = {}) {
  const auditWriter = createAuditService(models);
  const db = models.sequelize;
  const lifecycleWriter = require('./teacherAccountLifecycle.service').createTeacherAccountLifecycle(models, now);
  const types = { student: models.Student, teacher: models.Teacher, department_staff: models.DepartmentStaff, super_admin: models.SuperAdmin };
  const select = (sql, replacements = {}, transaction) => db.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
  function model(type) { if (!Object.hasOwn(types, type)) p.fail('ประเภทบัญชีไม่ถูกต้อง'); return types[type]; }
  async function settingRows(transaction) { return models.SystemSetting.findAll({ transaction }); }
  async function pageSize() { const row = await models.SystemSetting.findByPk('admin.page_size'); return row && Number.isInteger(row.value) && row.value >= 10 && row.value <= 100 ? row.value : p.SETTINGS['admin.page_size'].default; }
  async function overview() {
    const [counts] = await select(`SELECT count(*)::int AS total,count(*) FILTER(WHERE actor_type='student')::int AS students,
      count(*) FILTER(WHERE actor_type='teacher')::int AS teachers,count(*) FILTER(WHERE role='department_head')::int AS department_heads,
      count(*) FILTER(WHERE actor_type='department_staff')::int AS department_staff,count(*) FILTER(WHERE actor_type='super_admin' OR admin_enabled)::int AS super_admins,
      count(*) FILTER(WHERE actor_type='super_admin')::int AS native_super_admins,
      count(*) FILTER(WHERE active)::int AS active,count(*) FILTER(WHERE NOT active)::int AS inactive,
      (SELECT count(*)::int FROM public.companies) AS companies,
      (SELECT COALESCE(json_object_agg(status,total),'{}'::json) FROM
        (SELECT status,count(*)::int AS total FROM public.coop_requests GROUP BY status) request_counts) AS request_statuses,
      CURRENT_TIMESTAMP AS snapshot_at FROM (${ACCOUNT_VIEW}) a`);
    // A single SELECT gives all counters the same statement snapshot. Counts
    // describe requests, not an approval capability or a queue assigned to Admin.
    const pendingStatuses = ['submitted', 'staff_review', 'advisor_review', 'department_head_review'];
    for (const status of pendingStatuses) counts.request_statuses[status] ??= 0;
    return { ...counts, coop_requests: Object.values(counts.request_statuses).reduce((total, count) => total + count, 0),
      pending_requests: pendingStatuses.reduce((total, status) => total + counts.request_statuses[status], 0) };
  }
  async function accounts(query) {
    const q = p.listQuery(query, await pageSize());
    // Sequelize v6 requires a token delimiter after named replacements;
    // keep whitespace before '=' so :role is replaced in both queries.
    const where = `(:role = 'all' OR role = :role OR (:role = 'super_admin' AND admin_grant_id IS NOT NULL) OR (:role = 'project_advisor' AND project_advisor)) AND (:active = 'all' OR active = CAST(NULLIF(:active,'all') AS boolean))
      AND (:actor = 'all' OR actor_type = :actor OR (:actor = 'super_admin' AND admin_grant_id IS NOT NULL))
      AND (:major = 'all' OR major = :major) AND (:year = 'all' OR year_level = CAST(NULLIF(:year,'all') AS integer))
      AND (:department = '' OR department ILIKE :department_pattern ESCAPE '!') AND (:position = '' OR position ILIKE :position_pattern ESCAPE '!')
      AND (:search = '' OR concat_ws(' ',first_name,last_name,email,student_id) ILIKE :pattern ESCAPE '!')`;
    const pattern = value => `%${value.replace(/[!%_]/g, '!$&')}%`;
    const replacements = { ...q, pattern: pattern(q.search), department_pattern: pattern(q.department), position_pattern: pattern(q.position) };
    // Count and rows must describe one snapshot when another Admin creates or
    // removes an account between these SELECTs. Missing controls/membership
    // storage remains an error; never omit its live status to render a list.
    return db.transaction({ isolationLevel: 'REPEATABLE READ', readOnly: true }, async transaction => {
      const [count] = await select(`SELECT count(*)::int AS total FROM (${ACCOUNT_VIEW}) a WHERE ${where}`, replacements, transaction);
      const page = Math.min(q.page, Math.max(1, Math.ceil(count.total / q.limit)));
      const rows = await select(`SELECT id,email,first_name,last_name,student_id,major,year_level,department,position,actor_type,role,active,admin_grant_id,admin_enabled,project_advisor FROM (${ACCOUNT_VIEW}) a WHERE ${where} ORDER BY role,email NULLS LAST,id,actor_type LIMIT :limit OFFSET :offset`, { ...replacements, offset: (page - 1) * q.limit }, transaction);
      return { rows, total: count.total, page, limit: q.limit };
    });
  }
  async function detail(type, id, transaction) {
    p.uuid(id); const Model = model(type);
    const row = await (type === 'student' ? Model.unscoped() : Model).findByPk(id, { transaction,
      ...(type === 'student' ? { attributes: [...BASE_FIELDS, 'student_id', 'major', 'year_level', 'track', 'status', 'advisor_teacher_id', 'coop_advisor_teacher_id', 'profile_data_revision', 'updatedAt'] } : {}),
      ...(transaction ? { lock: transaction.LOCK.UPDATE } : {}) });
    if (!row) p.fail('ไม่พบบัญชี', 404);
    if (type === 'super_admin' && row.teacher_id) p.fail('Membership นี้ใช้ Teacher Identity เดิม กรุณาเปิดบัญชีอาจารย์', 409);
    const grant = type === 'teacher' && models.SuperAdmin.rawAttributes?.teacher_id ? await models.SuperAdmin.findOne({ where: { teacher_id: id }, transaction, ...(transaction ? { lock: transaction.LOCK.UPDATE } : {}) }) : null;
    const control = await accountControl(models, type, id, transaction);
    const data = type === 'teacher' ? toSafeTeacherProfile(row) : type === 'department_staff' ? toSafeDepartmentStaffProfile(row)
      : type === 'super_admin' ? p.safeAdmin(row) : Object.fromEntries([...BASE_FIELDS, 'student_id', 'major', 'year_level', 'track', 'status', 'advisor_teacher_id', 'coop_advisor_teacher_id'].map(key => [key, row[key]]));
    const nativeActive = type === 'teacher' ? row.status === 'active' : type === 'student' ? true : row.is_active;
    const result = { ...data, actor_type: type, role: type === 'teacher' && row.is_department_head ? 'department_head' : type, active: !!nativeActive && control?.enabled !== false };
    if (grant) Object.assign(result, { teacher_id: row.id, admin_grant_id: grant.id, admin_enabled: grant.is_active, permissions: grant.permissions });
    if (type === 'super_admin' || grant) result.effective_permissions = require('./permissionPolicy').resolvePermissions({ is_active: result.active && (!grant || grant.is_active), permissions: result.permissions }, 'super_admin');
    if (type === 'department_staff') {
      result.effective_permissions = require('./permissionPolicy').resolvePermissions({ is_active: result.active }, 'department_staff');
      result.effective_catalog_programs = result.active ? ['IT', 'INE'] : [];
      const catalogGrants = await models.CoopPrerequisiteCatalogGrant.findAll({ where: { department_staff_id: id },
        attributes: ['program', 'permission', 'is_active'], order: [['program', 'ASC'], ['permission', 'ASC']], transaction });
      result.catalog_grants = catalogGrants.map(g => g.toJSON());
      const readiness = await require('./f05MutationReadiness').f05MutationReady(models,transaction);
      const f05 = readiness.ready ? await models.F05StaffPermission.findByPk(id,{transaction}) : null;
      Object.assign(result,{ f05_schema_ready:readiness.ready, f05_permissions:f05?.permissions || [], f05_scope:f05?.scope || 'directory', f05_version:f05?.version || 0 });
    }
    const version = '"' + createHash('sha256').update(JSON.stringify({ data: result, updatedAt: row.updatedAt, ...(type === 'student' ? { profile_revision: row.profile_data_revision } : {}), grant_version: grant?.session_version, control: control ? { version: control.version, enabled: control.enabled, revoked_before: control.revoked_before } : null })).digest('hex') + '"';
    return { data: result, version, row, control, grant };
  }
  const publicDetail = ({ data, version }) => ({ data, version });
  function expected(actual, supplied) { if (!supplied) p.fail('ต้องส่ง If-Match ก่อนแก้ไข', 428); if (typeof supplied !== 'string' || supplied !== actual) p.fail('ข้อมูลเปลี่ยนแล้ว กรุณาโหลดและตรวจสอบใหม่', 409); }
  async function audit(admin, action, type, id, changes, transaction) {
    await auditWriter.write('admin', { actor: { id: admin.id, role: 'super_admin' }, action,
      resource: { type, id }, changes }, transaction);
  }
  async function privileged(claims, permission, body, extra, operation) {
    p.developmentOnly(); p.privilegedBody(body, extra);
    return db.transaction(async transaction => {
      // All admin changes (including bootstrap/logout) share this lock. It
      // serializes last-admin checks and prevents concurrent permission races.
      await db.query("SET LOCAL lock_timeout = '5s'", { transaction });
      await db.query(ADMIN_LOCK, { transaction });
      const actor = await resolveAdminPrincipal(models, claims, { transaction, lock: transaction.LOCK.UPDATE });
      if (!actor) p.fail('Admin Session ถูกเพิกถอนแล้ว', 401);
      if (!Number.isFinite(claims.exp) || claims.exp <= now() / 1000) p.fail('Admin Session หมดอายุ กรุณาเข้าสู่ระบบใหม่', 401);
      if (permission) p.requirePermission(actor, permission);
      if (!await actor.comparePassword(body.password)) p.fail('รหัสผ่านยืนยันไม่ถูกต้อง', 403);
      const result = await operation(actor, transaction);
      if (claims.exp <= now() / 1000) p.fail('Admin Session หมดอายุระหว่างดำเนินการ กรุณาเข้าสู่ระบบใหม่', 401);
      return result;
    });
  }
  async function protectGovernance(transaction) {
    const candidates = await models.SuperAdmin.findAll({ where: { is_active: true }, transaction });
    for (const admin of candidates) {
      if (admin.teacher_id) {
        const teacher = await models.Teacher.findByPk(admin.teacher_id, { transaction });
        if (!teacher || teacher.status !== 'active' || teacher.is_department_head || !stampMatches(admin, teacher) || (await accountControl(models, 'teacher', teacher.id, transaction))?.enabled === false) continue;
      }
      const control = await accountControl(models, 'super_admin', admin.id, transaction);
      if (control?.enabled !== false && p.GOVERNANCE.every(key => p.allowed(admin, key))) return;
    }
    p.fail('ห้ามปิดใช้งานหรือลดสิทธิ์ Super Admin ผู้ดูแลสิทธิ์คนสุดท้าย', 409);
  }
  async function update(claims, type, id, body, version) {
    return privileged(claims, 'accounts.write', body, ['changes'], async (admin, transaction) => {
      const current = await detail(type, id, transaction); expected(current.version, version);
      const fields = type === 'student' ? ['first_name', 'last_name'] : type === 'teacher' ? ['first_name', 'last_name', 'first_name_en', 'last_name_en', 'academic_title', 'position']
        : type === 'department_staff' ? ['first_name', 'last_name', 'first_name_en', 'last_name_en', 'position'] : ['first_name', 'last_name'];
      p.object(body.changes, fields);
      const changes = {}, values = {};
      for (const [key, value] of Object.entries(body.changes)) {
        values[key] = value === null && !['first_name', 'last_name'].includes(key) ? null : p.text(value, key, type === 'super_admin' || type === 'department_staff' && ['first_name', 'last_name'].includes(key) ? 100 : 255);
        if (type === 'student' && !isThaiPersonName(values[key])) p.fail('ชื่อและนามสกุลนักศึกษาต้องผ่านกฎชื่อภาษาไทยเดิม');
        changes[key] = { before: current.row[key] ?? null, after: values[key] };
      }
      if (type === 'student') values.profile_data_revision = Number(current.row.profile_data_revision) + 1;
      await current.row.update(values, { transaction });
      await audit(admin, 'account.update', type, id, changes, transaction);
      return publicDetail(await detail(type, id, transaction));
    });
  }
  async function status(claims, type, id, body, version) {
    if (type === 'teacher') return teacherStatus(claims, id, body, version);
    return privileged(claims, 'accounts.status', body, ['enabled'], async (admin, transaction) => {
      management.notSelf(admin, type, id);
      if (typeof body.enabled !== 'boolean') p.fail('สถานะต้องเป็น boolean');
      const current = await detail(type, id, transaction); expected(current.version, version);
      if (current.data.active === body.enabled) p.fail('สถานะตรงกับข้อมูลปัจจุบันแล้ว กรุณาโหลดใหม่', 409);
      if (body.enabled && type === 'department_staff' && !current.row.is_active && current.control?.enabled !== false)
        p.fail('สถานะเดิมใน Actor Model ไม่เปิดใช้งาน ต้องผ่าน workflow เดิมก่อน', 409);
      const control = current.control || await models.AdminAccountControl.create({ actor_type: type, actor_id: id }, { transaction });
      await control.update({ enabled: body.enabled, revoked_before: Math.floor(now() / 1000), version: control.version + 1 }, { transaction });
      if (type === 'super_admin') await current.row.update({ is_active: body.enabled, session_version: current.row.session_version + 1 }, { transaction });
      if (type === 'department_staff') await current.row.update({ is_active: body.enabled }, { transaction });
      await protectGovernance(transaction);
      await audit(admin, 'account.status', type, id, { active: { before: current.data.active, after: body.enabled } }, transaction);
      return publicDetail(await detail(type, id, transaction));
    });
  }
  async function teacherRecoveryState(id, transaction) {
    let current = await detail('teacher', id, transaction);
    if (current.control) {
      await current.control.reload({ transaction, lock: transaction.LOCK.UPDATE });
      current = await detail('teacher', id, transaction);
    }
    if (!models.StaffAccountAuditLog) p.fail('ยังอ่าน Staff Audit สำหรับตรวจการกู้คืนไม่ได้ กรุณาตรวจ Deployment', 503);
    const central = await models.AdminAuditLog.findOne({ where: { target_type: 'teacher', target_id: id, action: 'account.status' },
      attributes: ['id','changes','createdAt'], order: [['createdAt','DESC'],['id','DESC']], transaction });
    const staff = await models.StaffAccountAuditLog.findOne({ where: { target_id: id,
      action: { [Op.in]: ['CREATE_TEACHER','DEACTIVATE_TEACHER','REACTIVATE_TEACHER'] } },
      attributes: ['id','action','createdAt'], order: [['createdAt','DESC'],['id','DESC']], transaction });
    // Expose only relevant status evidence, never arbitrary audit changes/PII.
    const centralStatus = central ? { id: central.id, at: central.createdAt,
      before: typeof central.changes?.active?.before === 'boolean' ? central.changes.active.before : null,
      after: typeof central.changes?.active?.after === 'boolean' ? central.changes.active.after : null } : null;
    const staffStatus = staff ? { id: staff.id, action: staff.action, at: staff.createdAt } : null;
    const control = current.control ? { present: true, enabled: current.control.enabled, version: current.control.version,
      revoked_before: String(current.control.revoked_before) } : { present: false, enabled: null, version: null, revoked_before: null };
    const origin = !control.present ? 'missing_control' : control.enabled ? 'control_enabled'
      : centralStatus?.after === false ? 'central_hold' : 'disabled_origin_unknown';
    const reason = current.row.is_department_head || current.grant
      ? 'บัญชี Head/Admin ได้รับการป้องกัน ไม่รองรับการกู้คืนผ่านรายการอาจารย์ทั่วไปนี้'
      : typeof current.row.department !== 'string' || !current.row.department.trim()
        ? 'ยังไม่ยืนยันภาควิชาของบัญชีเป้าหมาย ไม่อนุญาตให้กู้คืนโดยกำหนดภาควิชาแทน'
        : current.data.active ? 'บัญชีเปิดใช้งานอยู่แล้ว กรุณาโหลดสถานะล่าสุด' : '';
    const data = { teacher: current.data, native_status: current.row.status, control, origin,
      history: { latest_central_status: centralStatus, latest_staff_lifecycle: staffStatus },
      recovery_available: !reason, recovery_reason: reason, requires_hold_release: control.enabled === false,
      review_required: !control.present || control.enabled === false };
    // History is append-only. A new receipt or target/control/grant change
    // invalidates this review, even if effective active remains unchanged.
    const version = '"' + createHash('sha256').update(JSON.stringify({ target: current.version, data })).digest('hex') + '"';
    return { current, data, version };
  }
  async function teacherRecoveryPlan(claims, id) {
    p.developmentOnly();
    return db.transaction(async transaction => {
      await db.query("SET LOCAL lock_timeout = '5s'", { transaction });
      await db.query(ADMIN_LOCK, { transaction });
      const actor = await resolveAdminPrincipal(models, claims, { transaction, lock: transaction.LOCK.UPDATE });
      if (!actor || !Number.isFinite(claims.exp) || claims.exp <= now() / 1000) p.fail('Admin Session ถูกเพิกถอนหรือหมดอายุแล้ว', 401);
      p.requirePermission(actor, 'accounts.read'); p.requirePermission(actor, 'accounts.status');
      management.notSelf(actor, 'teacher', id);
      const state = await teacherRecoveryState(id, transaction);
      if (claims.exp <= now() / 1000) p.fail('Admin Session หมดอายุระหว่างตรวจข้อมูล', 401);
      return { data: state.data, version: state.version };
    });
  }
  async function teacherStatus(claims, id, body, version, forceReview = false) {
    return privileged(claims, 'accounts.status', body, ['enabled','reviewed','expected_department','release_control_hold'], async (admin, transaction) => {
      p.requirePermission(admin, 'accounts.read'); management.notSelf(admin, 'teacher', id);
      if (typeof body.enabled !== 'boolean' || body.release_control_hold !== undefined && typeof body.release_control_hold !== 'boolean'
        || body.reviewed !== undefined && typeof body.reviewed !== 'boolean') p.fail('ข้อมูลคำสั่งเปลี่ยนสถานะไม่ถูกต้อง');
      // Same Student-before-Teacher order as existing advisor/status writers.
      await db.query('LOCK TABLE public.students IN EXCLUSIVE MODE', { transaction });
      const state = body.enabled ? await teacherRecoveryState(id, transaction) : null;
      const current = state ? state.current : await detail('teacher', id, transaction);
      const needsReview = !!state && (forceReview || state.data.review_required);
      if (state && (needsReview || version === state.version)) expected(state.version, version);
      else expected(current.version, version);
      if (state && !state.data.recovery_available) p.fail(state.data.recovery_reason, 409);
      if (needsReview && (body.reviewed !== true || body.expected_department !== current.row.department
        || state.data.requires_hold_release !== (body.release_control_hold === true)))
        p.fail('กรุณาตรวจสถานะและประวัติของบัญชีนี้ แล้วอนุมัติเปิดในปุ่ม เปิดใช้งานบัญชี ไม่ต้องรอให้เจ้าหน้าที่เปิด Actor ก่อน', 409);
      if (body.expected_department !== undefined && body.expected_department !== current.row.department)
        p.fail('ภาควิชาบัญชีเป้าหมายเปลี่ยนแล้ว กรุณาโหลดและตรวจสอบใหม่', 409);
      if (!body.enabled && (current.row.is_department_head
        || await models.Student.count({ where: { [Op.or]: [{ advisor_teacher_id: id }, { coop_advisor_teacher_id: id }, { supervisor_teacher_id: id }] }, transaction })
        || await models.CoopProjectAdvisorRequest.count({ where: { requested_advisor_teacher_id: id, status: { [Op.in]: ['pending','confirmed'] } }, transaction })))
        p.fail('บัญชีมีบทบาท Head/Advisor หรือคำขอที่ปรึกษา ต้องจัดการ workflow เดิมก่อนปิดใช้งาน', 409);
      const changed = await lifecycleWriter.transition({ teacher: current.row, enabled: body.enabled, authority: 'super_admin',
        hasAdminMembership: !!current.grant, transaction,
        releaseControlAuthorized: needsReview && body.reviewed === true && body.release_control_hold === true,
        missingControlAuthorized: needsReview && body.reviewed === true });
      await protectGovernance(transaction);
      await audit(admin, 'account.status', 'teacher', id, { active: { before: current.data.active, after: body.enabled },
        operation: needsReview ? 'teacher.lifecycle.recover' : body.enabled ? 'teacher.lifecycle.activate' : 'teacher.lifecycle.deactivate',
        reason: needsReview ? 'ADMIN_REVIEWED_ACCOUNT_RECOVERY' : 'ADMIN_ACCOUNT_STATUS', before: changed.before, after: changed.after,
        ...(state ? { evidence: { origin: state.data.origin, central_receipt_id: state.data.history.latest_central_status?.id || null,
          staff_receipt_id: state.data.history.latest_staff_lifecycle?.id || null } } : {}), sessions_revoked: true }, transaction);
      return { ...publicDetail(await detail('teacher', id, transaction)), sessions_revoked: true, login_required: true };
    });
  }
  async function recoverTeacher(claims, id, body, version) {
    // Compatibility endpoint; no second state-changing implementation.
    p.privilegedBody(body, ['reviewed','expected_department','release_control_hold']);
    return teacherStatus(claims, id, { ...body, enabled: true }, version, true);
  }
  async function changePermissions(claims, id, body, version, type = 'super_admin') {
    return privileged(claims, 'permissions.write', body, ['permissions'], async (admin, transaction) => {
      management.notSelf(admin, type, id);
      const value = p.permissions(body.permissions), current = await detail(type, id, transaction); expected(current.version, version);
      if (value.some(key => require('./f05MutationAccess').PERMISSIONS.includes(key))) {
        const readiness = await require('./f05MutationReadiness').f05MutationReady(models,transaction);
        if (!readiness.ready) p.fail(readiness.reason,503);
      }
      const grant = current.grant || (type === 'super_admin' ? current.row : null);
      if (!grant) p.fail('ไม่พบ Admin membership', 404);
      const before = grant.permissions;
      try {
        await grant.update({ permissions: value, session_version: grant.session_version + 1 }, { transaction });
      } catch (error) {
        const db = error.original || error.parent;
        if (value.includes(p.FINAL_EXAM_PERMISSION) && db?.code === '23514' && db.constraint === 'super_admin_permissions_check') {
          p.fail('ฐานข้อมูลยังไม่รองรับสิทธิ์จัดตารางสอบจบ กรุณาตรวจสอบ Constraint ก่อนมอบสิทธิ์', 503);
        }
        throw error;
      }
      await protectGovernance(transaction);
      await audit(admin, 'account.permissions', type, id, { permissions: { before, after: value } }, transaction);
      return publicDetail(await detail(type, id, transaction));
    });
  }
  async function changeF05StaffPermissions(claims,id,body,version) {
    return privileged(claims,'permissions.write',body,['permissions'],async (admin,transaction) => {
      const readiness = await require('./f05MutationReadiness').f05MutationReady(models,transaction);
      if (!readiness.ready) p.fail(readiness.reason,503);
      const value = p.permissions(body.permissions), allowed = require('./f05MutationAccess').PERMISSIONS;
      if (value.some(key => !allowed.includes(key))) p.fail('กำหนดได้เฉพาะสิทธิ์ลบ/ถอน F05 ของเจ้าหน้าที่');
      const current = await detail('department_staff',id,transaction); expected(current.version,version);
      if (!current.data.active && value.length) p.fail('ต้องเปิดใช้งานบัญชีเจ้าหน้าที่ก่อนเพิ่มสิทธิ์ F05; ยังยกเลิกสิทธิ์ทั้งหมดได้',409);
      const row = await models.F05StaffPermission.findByPk(id,{transaction,lock:transaction.LOCK.UPDATE});
      const before = row?.permissions || [];
      if (row) await row.update({permissions:value,scope:'directory',version:row.version+1,granted_by:admin.id},{transaction});
      else await models.F05StaffPermission.create({department_staff_id:id,permissions:value,scope:'directory',version:1,granted_by:admin.id},{transaction});
      await audit(admin,'f05.staff_permissions','department_staff',id,{scope:'directory',permissions:{before,after:value}},transaction);
      return publicDetail(await detail('department_staff',id,transaction));
    });
  }
  async function changeCatalogStaffPermissions(claims, id, body, version) {
    // review_programs / deployed coop_eligibility.review key grant read access only.
    // No Staff eligibility decision service or write route consumes this grant.
    return privileged(claims, 'permissions.write', body, ['programs', 'review_programs'], async (admin, transaction) => {
      p.requirePermission(admin, 'accounts.read');
      if (!Array.isArray(body.programs) || new Set(body.programs).size !== body.programs.length || body.programs.some(v => !['IT', 'INE'].includes(v))) p.fail('สาขาไม่ถูกต้อง');
      if (!Array.isArray(body.review_programs) || new Set(body.review_programs).size !== body.review_programs.length || body.review_programs.some(v => !['IT', 'INE'].includes(v))) p.fail('สาขาสำหรับตรวจ C04 ไม่ถูกต้อง');
      if (body.review_programs.length) {
        const [[ready]] = await db.query("SELECT to_regclass('public.coop_request_eligibility_reviews') IS NOT NULL AS ready", { transaction });
        if (!ready.ready) p.fail('สิทธิ์ตรวจ C04 รอเปิดใช้ SQL ส่วนใหม่', 503);
      }
      const current = await detail('department_staff', id, transaction); expected(current.version, version);
      management.notSelf(admin, 'department_staff', id);
      if (!current.data.active && (body.programs.length || body.review_programs.length)) p.fail('ต้องเปิดใช้งานบัญชีก่อนมอบสิทธิ์', 409);
      const before = current.data.catalog_grants;
      for (const permission of ['coop_prerequisite_catalog.manage', 'coop_eligibility.review']) for (const program of ['IT', 'INE']) {
        const is_active = (permission === 'coop_eligibility.review' ? body.review_programs : body.programs).includes(program);
        const wasActive = before.some(g => g.permission === permission && g.program === program && g.is_active);
        if (is_active === wasActive) continue;
        p.requirePermission(admin, `coop-prerequisite-catalog.${program}.manage`);
        const row = await models.CoopPrerequisiteCatalogGrant.findOne({ where: { department_staff_id: id, permission, program }, transaction, lock: transaction.LOCK.UPDATE });
        if (row) await row.update({ is_active }, { transaction });
        else if (is_active) await models.CoopPrerequisiteCatalogGrant.create({ department_staff_id: id, permission, program, is_active }, { transaction });
      }
      await audit(admin, 'c04.staff_permissions', 'department_staff', id, { before, after: { manage: body.programs, review: body.review_programs } }, transaction);
      return publicDetail(await detail('department_staff', id, transaction));
    });
  }
  async function settings() {
    const rows = await settingRows();
    const periods = await models.CoopAcademicPeriod.findAll({ attributes: ['id', 'academic_year', 'semester'], order: [['academic_year', 'DESC'], ['semester', 'ASC']] });
    return Object.entries(p.SETTINGS).map(([key, spec]) => { const row = rows.find(r => r.key === key); return { key, ...spec, value: row?.value ?? spec.default, version: String(row?.version ?? 0),
      ...(spec.type === 'academic_period' ? { options: periods.map(period => ({ value: period.id, label: `ปีการศึกษา ${period.academic_year} / ภาค ${period.semester}` })) } : {}) }; });
  }
  async function updateSetting(claims, key, body, version) {
    return privileged(claims, 'settings.write', body, ['value'], async (admin, transaction) => {
      const value = p.settingValue(key, body.value), row = await models.SystemSetting.findByPk(key, { transaction, lock:transaction.LOCK.UPDATE });
      expected('"' + (row?.version ?? 0) + '"', version);
      if (p.SETTINGS[key].type === 'academic_period' && value.academic_period_id
        && !await models.CoopAcademicPeriod.findByPk(value.academic_period_id, { transaction, lock: transaction.LOCK.SHARE })) p.fail('ไม่พบภาคการศึกษาที่ระบบกำหนด', 409);
      const before = row?.value ?? p.SETTINGS[key].default;
      if (row) await row.update({ value, version: row.version + 1, updated_by: admin.id, updated_by_staff:null }, { transaction });
      else await models.SystemSetting.create({ key, value, version: 1, updated_by: admin.id }, { transaction });
      await audit(admin, 'setting.update', 'setting', key, { value: { before, after: value } }, transaction);
      return { key, value, activation: 'immediate' };
    });
  }
  async function logs(query) {
    p.object(query, ['page', 'limit', 'action', 'target_type'], { empty: true });
    const q = p.listQuery(Object.fromEntries(['page', 'limit'].filter(key => query[key] !== undefined).map(key => [key, query[key]])));
    const actions = ['account.create', 'account.delete', 'account.roles', 'account.update', 'account.status', 'account.permissions', 'membership.status', 'setting.update', 'account.password', 'session.logout', 'week5',
      'companies.create', 'companies.update', 'companies.delete', 'job-postings.create', 'job-postings.update', 'job-postings.publish', 'job-postings.approve', 'job-postings.reject', 'job-postings.delete', 'job-postings.withdraw'];
    const targets = ['student', 'teacher', 'department_staff', 'super_admin', 'setting', 'coop_advising', 'coop_chairman', 'company', 'job_posting'];
    const where = {};
    for (const [key, allowed] of [['action', actions], ['target_type', targets]]) {
      if (query[key] === undefined || query[key] === 'all') continue;
      if (typeof query[key] !== 'string' || !allowed.includes(query[key])) p.fail('ตัวกรองประวัติไม่ถูกต้อง');
      where[key] = key === 'action' && query[key] === 'week5' ? { [Op.like]: 'week5.%' } : query[key];
    }
    const result = await models.AdminAuditLog.findAndCountAll({ attributes: ['id', 'actor_id', 'action', 'target_type', 'target_id', 'changes', 'createdAt'], where, order: [['createdAt', 'DESC'], ['id', 'DESC']], limit: q.limit, offset: q.offset });
    return { rows: result.rows, total: result.count, page: q.page, limit: q.limit };
  }
  async function ownPassword(claims, body, version) {
    return privileged(claims, null, body, ['new_password'], async (admin, transaction) => {
      const type = admin.teacher_id ? 'teacher' : 'super_admin', id = admin.teacher_id || admin.id;
      const current = await detail(type, id, transaction); expected(current.version, version);
      p.strongPassword(body.new_password);
      if (await admin.comparePassword(body.new_password)) p.fail('ใช้รหัสผ่านใหม่ที่ต่างจากเดิม');
      if (admin.teacher_id) {
        await admin.teacher.update({ password: body.new_password }, { transaction, fields: ['password', 'password_hash', 'updatedAt'] });
        const persisted = await models.Teacher.findByPk(admin.teacher_id, { transaction });
        if (!await persisted.comparePassword(body.new_password)) throw Error('Credential persistence verification failed');
        await admin.grant.update({ credential_stamp: credentialStamp(persisted), session_version: admin.grant.session_version + 1 }, { transaction });
        await revokeTeacher(admin.teacher_id, transaction);
      } else await admin.update({ password: body.new_password, session_version: admin.session_version + 1 }, { transaction, fields: ['password', 'password_hash', 'session_version', 'updatedAt'] });
      await audit(admin, 'account.password', type, id, { credential_changed: true }, transaction);
      return { sign_in_required: true };
    });
  }
  async function logout(claims) {
    return db.transaction(async transaction => {
      await db.query(ADMIN_LOCK, { transaction });
      const admin = await resolveAdminPrincipal(models, claims, { transaction, lock: transaction.LOCK.UPDATE });
      if (!admin) p.fail('Admin Session ถูกเพิกถอนแล้ว', 401);
      const grant = admin.grant || admin;
      await grant.update({ session_version: grant.session_version + 1 }, { transaction });
      if (admin.teacher_id) await revokeTeacher(admin.teacher_id, transaction);
      await audit(admin, 'session.logout', admin.teacher_id ? 'teacher' : 'super_admin', admin.teacher_id || admin.id, {}, transaction);
      return { success: true };
    });
  }
  async function revokeTeacher(id, transaction) {
    const current = await accountControl(models, 'teacher', id, transaction) || await models.AdminAccountControl.create({ actor_type: 'teacher', actor_id: id }, { transaction });
    await current.update({ revoked_before: Math.floor(now() / 1000), version: current.version + 1 }, { transaction });
  }
  async function own(claims) {
    const admin = await resolveAdminPrincipal(models, claims);
    if (!admin) p.fail('Admin Session ถูกเพิกถอนแล้ว', 403);
    return publicDetail(await detail(admin.teacher_id ? 'teacher' : 'super_admin', admin.teacher_id || admin.id));
  }
  async function membershipStatus(claims, id, body, version) {
    return privileged(claims, 'accounts.status', body, ['enabled'], async (admin, transaction) => {
      management.notSelf(admin, 'teacher', id);
      if (typeof body.enabled !== 'boolean') p.fail('สถานะต้องเป็น boolean');
      const current = await detail('teacher', id, transaction); expected(current.version, version);
      if (!current.grant) p.fail('ไม่พบ Admin membership', 404);
      if (body.enabled && (current.row.status !== 'active' || current.row.is_department_head || current.control?.enabled === false || !stampMatches(current.grant, current.row))) p.fail('ต้องยืนยันตัวตนใหม่ผ่าน Secure Terminal', 409);
      await current.grant.update({ is_active: body.enabled, session_version: current.grant.session_version + 1 }, { transaction });
      await protectGovernance(transaction);
      await audit(admin, 'membership.status', 'teacher', id, { enabled: body.enabled }, transaction);
      return publicDetail(await detail('teacher', id, transaction));
    });
  }
  const management = require('./superAdminManagement.service').createSuperAdminManagement({ models, privileged, detail, publicDetail, expected, audit, protectGovernance, revokeTeacher });
  const deletion = require('./superAdminDeletion.service').createSuperAdminDeletion({ models, privileged, detail, expected, audit, protectGovernance, notSelf: management.notSelf });
  return { overview, accounts, own, detail: async (type, id) => publicDetail(await detail(type, id)), update, status, teacherRecoveryPlan, recoverTeacher, changePermissions, changeF05StaffPermissions, changeCatalogStaffPermissions, membershipStatus, settings, updateSetting, logs, ownPassword, logout, create: management.create, roles: management.roles, ...deletion };
}
module.exports = { createSuperAdminService, ADMIN_LOCK };
