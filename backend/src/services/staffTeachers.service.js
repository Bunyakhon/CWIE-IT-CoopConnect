const { Op, QueryTypes, where, fn, col } = require('sequelize');
const { WorkflowError, uuid, object } = require('../validators/roleWorkflow.validator');
const { teacherValues } = require('../validators/staffTeachers.validator');
const { TEACHER_PROFILE_FIELDS, toSafeTeacherProfile } = require('./teacherAuth.service');
const { accountControl } = require('./adminAccountAccess.service');
const { ADMIN_LOCK } = require('./superAdmin.service');
const passwordPolicy = require('./teacherPassword.policy');
const { membershipReady } = require('./teacherAdminGrant.service');

function createStaffTeachersService(m = require('../models')) {
  const db = m.sequelize;
  const durableAudit = require('./staffTeacherAudit.service').createStaffTeacherAudit(m);
  const lifecycleWriter = require('./teacherAccountLifecycle.service').createTeacherAccountLifecycle(m);
  const fail = (message, status = 403) => { throw new WorkflowError(message, status); };
  function session(claims) {
    const staff = claims?.actor_type === 'department_staff' && claims.role === 'department_staff' && claims.staff_id === claims.id;
    const admin = claims?.actor_type === 'super_admin' && claims.role === 'super_admin'
      || claims?.actor_type === 'teacher' && claims.role === 'teacher' && typeof claims.admin_grant_id === 'string';
    if (!staff && !admin) fail('ไม่มีสิทธิ์จัดการข้อมูลอาจารย์');
    uuid(claims.id);
    if (!Number.isFinite(claims.iat) || !Number.isFinite(claims.exp) || claims.exp <= Date.now() / 1000)
      fail('Session หมดอายุ กรุณาเข้าสู่ระบบใหม่', 401);
  }
  async function ready(table, transaction) {
    const [row] = await db.query('SELECT to_regclass(:table) IS NOT NULL AS ready',
      { replacements: { table: `public.${table}` }, type: QueryTypes.SELECT, transaction });
    return row.ready;
  }
  async function scope(claims, transaction) {
    session(claims);
    const staff = await require('./coopWorkspaceAccess').resolveStaffActor(m, claims, transaction, true);
    if (typeof staff.department !== 'string' || !staff.department.trim()) fail('Staff department scope is not assigned');
    return staff.department;
  }
  async function transaction(claims, work, deactivating = false, deleting = false) {
    session(claims);
    return db.transaction(async tx => {
      await db.query("SET LOCAL lock_timeout = '5s'", { transaction: tx });
      await db.query("SET LOCAL statement_timeout = '15s'", { transaction: tx });
      // Same order as central status/grant writers and CO-09 scheduling.
      await db.query(ADMIN_LOCK, { transaction: tx });
      if (deactivating) {
        await db.query('SELECT pg_advisory_xact_lock(2140909)', { transaction: tx });
        // Advisor writers lock Student before Teacher. Stabilize assignments
        // before locking the target, following the existing admin status guard.
        await db.query('LOCK TABLE public.students IN EXCLUSIVE MODE', { transaction: tx });
      }
      if (deleting) await db.query('LOCK TABLE public.teachers IN SHARE ROW EXCLUSIVE MODE', { transaction: tx });
      const department = await scope(claims, tx);
      const result = await work(tx, department);
      session(claims); // Expiry may have occurred while waiting for locks.
      return result;
    });
  }
  async function target(id, department, tx) {
    uuid(id);
    const row = await m.Teacher.findOne({ where: { id, department }, attributes: TEACHER_PROFILE_FIELDS,
      transaction: tx, lock: tx.LOCK.UPDATE });
    if (!row) fail('ไม่พบอาจารย์ในภาควิชาที่เข้าถึงได้', 404);
    if (row.is_department_head) fail('บัญชีหัวหน้าภาควิชาอ่านได้เท่านั้น เจ้าหน้าที่แก้ไขหรือปิดใช้งานไม่ได้');
    return row;
  }
  async function majors(tx) {
    if (!await ready('coop_prerequisite_catalog_programs', tx)) return [];
    const rows = await m.CoopPrerequisiteCatalogProgram.findAll({ attributes: ['program'], order: [['program', 'ASC']],
      transaction: tx, lock: tx.LOCK.SHARE });
    return rows.map(row => row.program);
  }
  async function validateMajor(values, previous, tx) {
    if (values.major != null && values.major !== previous && !(await majors(tx)).includes(values.major))
      throw Object.assign(new WorkflowError('กรุณาเลือกสาขาจาก Catalog ที่มีอยู่ในระบบ', 400), { field: 'major' });
  }
  function audit(tx, claims, id, department, action, fields, context, extra = {}) {
    return durableAudit.write({ transaction: tx, claims, targetId: id, department, action, fields,
      requestId: context?.requestId, ...extra });
  }
  async function options(claims) {
    return transaction(claims, async (tx, department) => {
      const auditReady = (await durableAudit.ready(tx)).audit;
      const activationAvailable = await ready('admin_account_controls', tx) && auditReady;
      const rows = await m.Teacher.findAll({ where: { department }, attributes: ['major'], group: ['major'], order: [['major', 'ASC']], transaction: tx });
      return { department, majors: await majors(tx), filter_majors: rows.map(row => row.major).filter(value => typeof value === 'string' && value.trim()), activation_available: activationAvailable,
        activation_message: auditReady ? 'บัญชีใหม่ต้องเปลี่ยนรหัสผ่านเริ่มต้นก่อนใช้งานระบบ เจ้าหน้าที่ไม่กำหนดรหัสผ่านผ่านฟอร์ม'
          : 'ยังไม่พร้อมบันทึก Audit ของเจ้าหน้าที่ กรุณาให้ผู้ดูแลอนุมัติและติดตั้ง Staff Audit Schema' };
    });
  }
  async function summary(claims, query = {}) {
    object(query, [], { empty: true });
    return transaction(claims, async (tx, department) => {
      const rows = await m.Teacher.findAll({ where: { department }, attributes: ['status', [fn('COUNT', col('id')), 'count']], group: ['status'], raw: true, transaction: tx });
      const result = { department, total: 0, active: 0, inactive: 0 };
      for (const row of rows) { const count = Number(row.count); result.total += count; if (['active', 'inactive'].includes(row.status)) result[row.status] = count; }
      return result;
    });
  }
  async function create(claims, body, context) {
    const values = teacherValues(body, true);
    return transaction(claims, async (tx, department) => {
      await passwordPolicy.requireRevocationStorage(m, tx);
      await durableAudit.requireReady(tx);
      if (!values.email.endsWith('@itm.kmutnb.ac.th')) passwordPolicy.fail(400, 'TEACHER_EMAIL_INVALID', 'กรุณาใช้อีเมลมหาวิทยาลัย @itm.kmutnb.ac.th', 'email');
      // Serialize teacher email writers, including case-normalized duplicate checks.
      await db.query('LOCK TABLE public.teachers IN SHARE ROW EXCLUSIVE MODE', { transaction: tx });
      await validateMajor(values, null, tx);
      if (await m.Teacher.findOne({ where: where(fn('lower', col('email')), values.email), attributes: ['id'], transaction: tx }))
        passwordPolicy.fail(409, 'TEACHER_EMAIL_UNAVAILABLE', 'ไม่สามารถใช้อีเมลนี้สร้างบัญชีอาจารย์ได้ กรุณาตรวจสอบข้อมูล', 'email');
      const row = await m.Teacher.create({ ...values, department, is_department_head: false, status: 'active', password: passwordPolicy.INITIAL_TEACHER_PASSWORD },
        { transaction: tx, fields: ['id', ...Object.keys(values), 'department', 'is_department_head', 'status', 'password', 'password_hash'] });
      await m.AdminAccountControl.create({ actor_type: 'teacher', actor_id: row.id }, { transaction: tx });
      await audit(tx, claims, row.id, department, 'CREATE_TEACHER', [...Object.keys(values), 'department', 'status'], context, { after: 'active' });
      const saved = await m.Teacher.findByPk(row.id, { attributes: TEACHER_PROFILE_FIELDS, transaction: tx });
      return { teacher: toSafeTeacherProfile(saved), activation: { state: 'password_change_required', login_ready: false,
        must_change_password: true, message: 'เพิ่มข้อมูลอาจารย์เรียบร้อย บัญชีใช้งานอยู่และต้องเปลี่ยนรหัสผ่านเริ่มต้นหลังเข้าสู่ระบบ ก่อนใช้งานระบบตามปกติ' } };
    });
  }
  async function update(claims, id, body, context) {
    const values = teacherValues(body);
    return transaction(claims, async (tx, department) => {
      const row = await target(id, department, tx);
      // Match the read-only Admin detail UI and the existing password-reset guard.
      if (await membershipReady(m, tx) && await m.SuperAdmin.count({ where: { teacher_id: id }, transaction: tx }))
        fail('บัญชีผู้ดูแลระบบอ่านได้เท่านั้น เจ้าหน้าที่แก้ไขข้อมูลไม่ได้', 403);
      await validateMajor(values, row.major, tx);
      await durableAudit.requireReady(tx);
      const changed = Object.keys(values).filter(key => values[key] !== row[key]);
      if (changed.length) {
        const changes = Object.fromEntries(changed.map(key => [key, values[key]]));
        await row.update(changes, { fields: changed, transaction: tx });
      }
      await audit(tx, claims, id, department, 'UPDATE_TEACHER', changed, context);
      return toSafeTeacherProfile(row);
    });
  }
  async function lifecycleRow(id, department, tx) {
    uuid(id);
    const row = await m.Teacher.findOne({ where: { id, department }, attributes: TEACHER_PROFILE_FIELDS, transaction: tx });
    if (!row) fail('ไม่พบอาจารย์ในภาควิชาที่เข้าถึงได้', 404);
    const admin = await membershipReady(m, tx) && !!await m.SuperAdmin.count({ where: { teacher_id: id }, transaction: tx });
    const control = await accountControl(m, 'teacher', id, tx), protectedAccount = row.is_department_head || admin;
    const storageReady = await ready('admin_account_controls', tx), auditReady = (await durableAudit.ready(tx)).audit;
    let controlCondition = !storageReady ? 'storage_unavailable' : !control ? 'missing_control' : control.enabled ? 'enabled' : 'origin_unknown';
    // Only a positive, most-recent central status receipt proves a central hold.
    // Missing receipts never prove that Staff originated enabled=false.
    if (control?.enabled === false && await ready('admin_audit_logs', tx)) {
      const [receipt] = await db.query(`SELECT changes->'active'->>'after' AS active_after FROM public.admin_audit_logs
        WHERE target_type='teacher' AND target_id=:id AND action='account.status' ORDER BY created_at DESC,id DESC LIMIT 1`,
      { replacements: { id }, type: QueryTypes.SELECT, transaction: tx });
      if (receipt?.active_after === 'false') controlCondition = 'central_hold';
    }
    const reasonCode = protectedAccount ? 'STAFF_TEACHER_PROTECTED' : row.status !== 'inactive' ? 'TEACHER_ALREADY_ACTIVE'
      : controlCondition === 'central_hold' ? 'TEACHER_CENTRAL_HOLD'
        : controlCondition === 'origin_unknown' ? 'TEACHER_CONTROL_ORIGIN_UNKNOWN'
          : controlCondition === 'missing_control' ? 'TEACHER_CONTROL_MISSING'
            : !storageReady ? 'TEACHER_REVOCATION_NOT_READY' : !auditReady ? 'STAFF_AUDIT_NOT_READY' : null;
    const reasons = {
      STAFF_TEACHER_PROTECTED: 'บัญชีหัวหน้าภาควิชาหรือผู้ดูแลระบบอ่านได้เท่านั้น', TEACHER_ALREADY_ACTIVE: 'บัญชีเปิดใช้งานอยู่แล้ว',
      TEACHER_CENTRAL_HOLD: 'พบประวัติการระงับล่าสุดจากผู้ดูแลส่วนกลาง เจ้าหน้าที่ปลดการระงับนี้ไม่ได้',
      TEACHER_CONTROL_ORIGIN_UNKNOWN: 'ข้อมูลควบคุมบัญชีปิดอยู่และยังยืนยันผู้สั่งไม่ได้ เจ้าหน้าที่ปลดเองไม่ได้ Super Admin สามารถตรวจและยืนยันเฉพาะบัญชีได้ที่ จัดการบัญชีผู้ใช้งาน → อาจารย์ → เปิดใช้งานบัญชี',
      TEACHER_CONTROL_MISSING: 'ไม่พบข้อมูลควบคุมบัญชีเดิม เจ้าหน้าที่สร้างหรือปลด Control แทนไม่ได้ Super Admin สามารถตรวจและยืนยันเฉพาะบัญชีได้ที่ จัดการบัญชีผู้ใช้งาน → อาจารย์ → เปิดใช้งานบัญชี',
      TEACHER_REVOCATION_NOT_READY: 'ยังไม่พร้อมจัดเก็บการเพิกถอน Session กรุณาติดต่อผู้ดูแลระบบ',
      STAFF_AUDIT_NOT_READY: 'ยังไม่พร้อมบันทึก Audit ของเจ้าหน้าที่ กรุณาให้ผู้ดูแลอนุมัติและติดตั้ง Staff Audit Schema',
    };
    const canReactivate = !reasonCode;
    return { row, admin, control, data: { id, department: row.department, status: row.status, is_department_head: row.is_department_head, has_admin_membership: admin, protected: protectedAccount,
      can_reset_password: !protectedAccount, can_deactivate: !protectedAccount && row.status === 'active', can_reactivate: canReactivate,
      reactivation_reason: reasons[reasonCode] || '', reactivation_code: reasonCode, account_control_condition: controlCondition,
      can_delete: false, delete_reason: 'ต้องตรวจเงื่อนไขการลบจากข้อมูลล่าสุดก่อนยืนยัน', durable_audit_available: auditReady } };
  }
  async function lifecycle(claims, id) { return transaction(claims, async (tx, department) => (await lifecycleRow(id, department, tx)).data); }
  async function reactivate(claims, id, body, context) {
    object(body, [], { empty: true });
    return transaction(claims, async (tx, department) => {
      const row = await target(id, department, tx);
      const state = await lifecycleRow(id, department, tx);
      if (!state.data.can_reactivate) throw Object.assign(new WorkflowError(state.data.reactivation_reason,
        state.data.protected ? 403 : ['STAFF_AUDIT_NOT_READY','TEACHER_REVOCATION_NOT_READY'].includes(state.data.reactivation_code) ? 503 : 409), { code: state.data.reactivation_code });
      await durableAudit.requireReady(tx);
      // Never set central enabled=true. Staff status is independent of an Admin hold.
      // Advance the tombstone again so no pre-deactivation token can revive.
      await lifecycleWriter.transition({ teacher: row, enabled: true, authority: 'department_staff', hasAdminMembership: state.admin, transaction: tx });
      await audit(tx, claims, id, department, 'REACTIVATE_TEACHER', ['status', 'sessions_revoked'], context, { before: 'inactive', after: 'active' });
      return { teacher: toSafeTeacherProfile(row), sessions_revoked: true, login_required: true };
    });
  }
  const deletionInspector = require('./staffTeacherDeletion.service').createStaffTeacherDeletionInspector(m, durableAudit);
  async function deletionPlan(claims, id) {
    return transaction(claims, async (tx, department) => {
      const state = await lifecycleRow(id, department, tx);
      return deletionInspector.inspect(state, tx);
    });
  }
  async function remove(claims, id, body, context) {
    object(body, ['confirm_text']);
    if (body.confirm_text !== 'DELETE') fail('กรุณาพิมพ์ DELETE ให้ตรงเพื่อยืนยัน', 400);
    return transaction(claims, async (tx, department) => {
      await target(id, department, tx);
      const state = await lifecycleRow(id, department, tx);
      if (state.data.protected) fail('บัญชีหัวหน้าภาควิชาหรือผู้ดูแลระบบอ่านได้เท่านั้น', 403);
      const plan = await deletionInspector.inspect(state, tx, true);
      if (!plan.allowed) throw Object.assign(new WorkflowError(plan.durable_audit_available
        ? 'ยังลบบัญชีไม่ได้ กรุณาตรวจเงื่อนไขและใช้การปิดใช้งานเพื่อเก็บประวัติ'
        : 'ยังไม่พร้อมบันทึก Audit ของเจ้าหน้าที่ กรุณาติดต่อผู้ดูแลระบบ', plan.durable_audit_available ? 409 : 503),
        { code: plan.durable_audit_available ? 'STAFF_TEACHER_DELETE_UNAVAILABLE' : 'STAFF_AUDIT_NOT_READY', blockers: plan.blockers, checks: plan.checks });
      await durableAudit.requireReady(tx);
      // Keep central enabled unchanged and retain the monotonic session tombstone.
      await passwordPolicy.revokeTeacherSessions(m, id, tx);
      await audit(tx, claims, id, department, 'DELETE_TEACHER', ['deleted','sessions_revoked'], context, { before: 'inactive' });
      // Audit, revocation and deletion commit together. Never purge dependents,
      // identity links, private files or retained Audit/Retention evidence.
      await state.row.destroy({ transaction: tx });
      return { id, deleted: true, preserved_audit: true, sessions_revoked: true,
        cleanup: { status: 'not_required', files_deleted: false }, retained_resources: plan.retained_resources };
    }, false, true);
  }
  async function deactivate(claims, id, body, context) {
    object(body, [], { empty: true });
    return transaction(claims, async (tx, department) => {
      const row = await target(id, department, tx);
      if (row.status === 'inactive') return toSafeTeacherProfile(row);
      // Never change governance through the Staff workspace, even when a
      // Teacher also has an Admin membership. Central administration owns it.
      const hasAdminMembership = await membershipReady(m, tx) && !!await m.SuperAdmin.count({ where: { teacher_id: id }, transaction: tx });
      if (hasAdminMembership)
        fail('บัญชีนี้มีสิทธิ์ผู้ดูแลระบบ ต้องจัดการผ่านกระบวนการผู้ดูแลระบบก่อน', 409);
      if (await m.Student.count({ where: { [Op.or]: [{ advisor_teacher_id: id }, { coop_advisor_teacher_id: id }] }, transaction: tx })
        || await m.CoopProjectAdvisorRequest.count({ where: { requested_advisor_teacher_id: id,
          status: { [Op.in]: ['pending', 'confirmed'] } }, transaction: tx }))
        fail('ยังมีนักศึกษาในความดูแลหรือคำขอที่ปรึกษาค้างอยู่ ต้องจัดการผ่าน workflow เดิมก่อนปิดใช้งาน', 409);
      const supervision = await m.SupervisionAppointment.count({ where: { teacher_id: id, [Op.or]: [
        { status: 'pending_confirmation' }, { status: 'confirmed', [Op.or]: [{ '$result.id$': null }, { '$result.status$': { [Op.ne]: 'completed' } }] }] },
        include: [{ model: m.SupervisionResult, as: 'result', attributes: [], required: false }], transaction: tx });
      if (supervision) fail('ยังมีนัดนิเทศหรือผลนิเทศที่ไม่เสร็จ ต้องจัดการผ่าน workflow เดิมก่อนปิดใช้งาน', 409);
      if (await m.CoopTopicExamCommitteeMember.count({ where: { teacher_id: id },
        include: [{ model: m.CoopTopicExam, as: 'exam', required: true, attributes: [], where: { status: { [Op.in]: ['scheduled', 'rescheduled'] } } }], transaction: tx }))
        fail('ยังเป็นกรรมการสอบที่ยังไม่เสร็จ ต้องจัดการตารางสอบเดิมก่อนปิดใช้งาน', 409);
      await passwordPolicy.requireRevocationStorage(m, tx);
      await durableAudit.requireReady(tx);
      await lifecycleWriter.transition({ teacher: row, enabled: false, authority: 'department_staff', hasAdminMembership, transaction: tx });
      await audit(tx, claims, id, department, 'DEACTIVATE_TEACHER', ['status','sessions_revoked'], context, { before: 'active', after: 'inactive' });
      return toSafeTeacherProfile(row);
    }, true);
  }
  async function resetPassword(claims, id, body, context) {
    object(body, [], { empty: true });
    return transaction(claims, async (tx, department) => {
      await passwordPolicy.requireRevocationStorage(m, tx);
      const row = await target(id, department, tx);
      if (await membershipReady(m, tx) && await m.SuperAdmin.count({ where: { teacher_id: id }, transaction: tx }))
        fail('เจ้าหน้าที่รีเซ็ตรหัสผ่านบัญชีผู้ดูแลระบบไม่ได้', 403);
      await durableAudit.requireReady(tx);
      await row.update({ password: passwordPolicy.INITIAL_TEACHER_PASSWORD }, { transaction: tx, fields: ['password', 'password_hash', 'updatedAt'] });
      await passwordPolicy.revokeTeacherSessions(m, id, tx);
      await audit(tx, claims, id, department, 'RESET_PASSWORD', ['credential_changed', 'sessions_revoked'], context);
      return { teacher: toSafeTeacherProfile(row), must_change_password: true, sessions_revoked: true,
        message: 'รีเซ็ตรหัสผ่านแล้ว Session เดิมถูกเพิกถอน ต้องเปลี่ยนรหัสผ่านหลังเข้าสู่ระบบ สถานะเปิดหรือปิดใช้งานบัญชีคงเดิม' };
    });
  }
  return { options, summary, create, update, deactivate, reactivate, lifecycle, deletionPlan, remove, resetPassword };
}
module.exports = { createStaffTeachersService };
