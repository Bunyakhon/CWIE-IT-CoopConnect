const { uuid } = require('../validators/roleWorkflow.validator');
const { staffSelfProfile } = require('../validators/staffAccount.validator');
const { toSafeDepartmentStaffProfile } = require('./staffAuth.service');
const { assertAccountAccess } = require('./adminAccountAccess.service');
const p = require('./teacherPassword.policy');

function createStaffAccountService(m) {
  function session(claims) {
    if (claims?.actor_type !== 'department_staff' || claims.role !== 'department_staff' || claims.staff_id !== claims.id
      || claims.teacher_id !== undefined || claims.student_id !== undefined || claims.super_admin_id !== undefined)
      p.fail(403, 'STAFF_ACCOUNT_FORBIDDEN', 'ใช้ได้เฉพาะบัญชีเจ้าหน้าที่ของตนเอง');
    uuid(claims.id);
    if (!Number.isFinite(claims.iat) || !Number.isFinite(claims.exp) || claims.exp <= Date.now() / 1000)
      p.fail(401, 'STAFF_SESSION_REQUIRED', 'Session หมดอายุ กรุณาเข้าสู่ระบบใหม่');
  }
  async function work(claims, operation) {
    session(claims);
    return m.sequelize.transaction(async transaction => {
      await m.sequelize.query("SET LOCAL lock_timeout = '5s'", { transaction });
      await m.sequelize.query("SET LOCAL statement_timeout = '15s'", { transaction });
      // Follow the existing central account writer lock order.
      await m.sequelize.query('SELECT pg_advisory_xact_lock(63828018)', { transaction });
      const staff = await m.DepartmentStaff.findByPk(claims.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!staff?.is_active) p.fail(403, 'STAFF_ACCOUNT_FORBIDDEN', 'บัญชีเจ้าหน้าที่ไม่มีสิทธิ์ใช้งาน');
      await assertAccountAccess(m, 'department_staff', staff.id, { transaction, issuedAt: claims.iat });
      const result = await operation(staff, transaction);
      session(claims);
      return result;
    });
  }
  const update = (claims, body) => {
    const values = staffSelfProfile(body);
    return work(claims, async (staff, transaction) => {
      await staff.update(values, { transaction, fields: Object.keys(values) });
      return toSafeDepartmentStaffProfile(staff);
    });
  };
  const status = claims => work(claims, async (staff, transaction) => {
    await p.requireRevocationStorage(m, transaction);
    return { can_change_password: true, sign_in_required_after_change: true };
  });
  const changePassword = (claims, body) => {
    const values = p.passwordPayload(body);
    return work(claims, async (staff, transaction) => {
      await p.requireRevocationStorage(m, transaction);
      if (!await staff.comparePassword(values.current_password))
        p.fail(400, 'PASSWORD_CURRENT_INVALID', 'รหัสผ่านปัจจุบันไม่ถูกต้อง', 'current_password');
      if (await staff.comparePassword(values.new_password))
        p.fail(400, 'PASSWORD_REUSED', 'กรุณาใช้รหัสผ่านใหม่ที่ต่างจากเดิม', 'new_password');
      await staff.update({ password: values.new_password }, { transaction, fields: ['password', 'password_hash', 'updatedAt'] });
      const [control] = await m.AdminAccountControl.findOrCreate({ where: { actor_type: 'department_staff', actor_id: staff.id }, transaction });
      await control.update({ revoked_before: Math.max(Number(control.revoked_before), Math.floor(Date.now() / 1000)), version: control.version + 1 }, { transaction });
      return { sign_in_required: true, message: 'เปลี่ยนรหัสผ่านแล้ว กรุณาเข้าสู่ระบบใหม่ทุกอุปกรณ์' };
    });
  };
  return { update, status, changePassword };
}
module.exports = { createStaffAccountService };
