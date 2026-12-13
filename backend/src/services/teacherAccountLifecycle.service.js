const { WorkflowError } = require('../validators/roleWorkflow.validator');
const { requireRevocationStorage } = require('./teacherPassword.policy');

// Callers own live authorization, scope, locks and actor-specific audit. Every
// transition stays inside that same transaction; no independent commit here.
function createTeacherAccountLifecycle(models, now = Date.now) {
  async function transition({ teacher, enabled, authority, hasAdminMembership, transaction,
    releaseControlAuthorized = false, missingControlAuthorized = false }) {
    const fail = (message, status = 409) => { throw new WorkflowError(message, status); };
    if (!transaction || typeof enabled !== 'boolean' || !['department_staff','super_admin'].includes(authority))
      fail('คำสั่งเปลี่ยนสถานะบัญชีไม่ถูกต้อง', 400);
    if (teacher.is_department_head || hasAdminMembership !== false)
      fail('บัญชี Head/Admin ได้รับการป้องกัน ไม่อนุญาตให้เปลี่ยนสถานะผ่านรายการอาจารย์ทั่วไป', 403);
    await requireRevocationStorage(models, transaction);
    let control = await models.AdminAccountControl.findOne({ where: { actor_type: 'teacher', actor_id: teacher.id },
      transaction, lock: transaction.LOCK.UPDATE });
    if (authority === 'department_staff' && enabled && control?.enabled !== true)
      fail('เจ้าหน้าที่เปิดได้เฉพาะบัญชีที่ Central Control อนุญาต ไม่สามารถปลด Control ที่ปิดหรือไม่ทราบที่มา');
    if (authority === 'super_admin' && enabled) {
      if (control?.enabled === false && !releaseControlAuthorized) fail('ต้องตรวจและอนุมัติปลด Control ของบัญชีนี้ก่อนเปิด');
      if (!control && !missingControlAuthorized) fail('ต้องตรวจและอนุมัติกู้คืนบัญชีที่ไม่มี Control ก่อนเปิด');
    }
    const before = { status: teacher.status, control_present: !!control, control_enabled: control?.enabled ?? null,
      control_version: control?.version ?? null };
    const status = enabled ? 'active' : 'inactive';
    // enabled belongs to central administration. Staff native deactivation is
    // independent, so another authorized Staff member can activate it again.
    const centralEnabled = authority === 'super_admin' ? enabled : control?.enabled ?? true;
    if (teacher.status === status && control && control.enabled === centralEnabled)
      fail('สถานะบัญชีตรงกับข้อมูลปัจจุบันแล้ว กรุณาโหลดใหม่');
    if (!control) control = await models.AdminAccountControl.create({ actor_type: 'teacher', actor_id: teacher.id }, { transaction });
    await control.update({ ...(authority === 'super_admin' ? { enabled: centralEnabled } : {}),
      revoked_before: Math.max(Number(control.revoked_before), Math.floor(now() / 1000)), version: control.version + 1 }, { transaction });
    if (teacher.status !== status) await teacher.update({ status }, { fields: ['status'], transaction });
    return { before, after: { status, control_enabled: control.enabled, control_version: control.version },
      sessions_revoked: true, login_required: true };
  }
  return { transition };
}
module.exports = { createTeacherAccountLifecycle };
