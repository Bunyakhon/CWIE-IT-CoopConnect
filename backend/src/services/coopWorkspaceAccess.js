const { WorkflowError, uuid } = require('../validators/roleWorkflow.validator');
const { assertAccountAccess } = require('./adminAccountAccess.service');
const p = require('./superAdmin.policy');
const { resolveAdminPrincipal } = require('./teacherAdminGrant.service');
const { resolvePermissions, hasPermission } = require('./permissionPolicy');

// Shared Staff workspace identity. Never change JWT claims or borrow a Staff FK.
async function resolveStaffActor(m, claims, transaction, write = false) {
  if (!claims || !Number.isFinite(claims.exp) || claims.exp <= Date.now() / 1000 || !Number.isFinite(claims.iat))
    throw new WorkflowError('Session หมดอายุ กรุณาเข้าสู่ระบบใหม่', 401);
  const lock = transaction && write ? transaction.LOCK.SHARE : undefined;
  if (claims.actor_type === 'department_staff' && claims.role === 'department_staff' && claims.staff_id === claims.id) {
    const staff = await m.DepartmentStaff.findOne({ where: { id: uuid(claims.id), is_active: true },
      attributes: ['id', 'first_name', 'last_name', 'first_name_en', 'last_name_en', 'position', 'email', 'department', 'is_active'],
      transaction, ...(lock ? { lock } : {}) });
    if (!staff) throw new WorkflowError('บัญชีเจ้าหน้าที่ไม่พร้อมใช้งาน', 403);
    await assertAccountAccess(m, 'department_staff', staff.id, { transaction, issuedAt: claims.iat });
    if (claims.exp <= Date.now() / 1000) throw new WorkflowError('Session หมดอายุ กรุณาเข้าสู่ระบบใหม่', 401);
    return { id: staff.id, role: 'department_staff', is_active: true, department: staff.department,
      first_name: staff.first_name, last_name: staff.last_name, record: staff,
      permissions: resolvePermissions(staff, 'department_staff') };
  }
  p.developmentOnly();
  const admin = await resolveAdminPrincipal(m, claims, { transaction, lock });
  if (!admin) throw new WorkflowError('ไม่มีสิทธิ์เข้าพื้นที่เจ้าหน้าที่ หรือ Admin Session ถูกเพิกถอนแล้ว', 403);
  if (claims.exp <= Date.now() / 1000) throw new WorkflowError('Session หมดอายุ กรุณาเข้าสู่ระบบใหม่', 401);
  return { id: admin.id, role: 'super_admin', is_active: true, department: admin.teacher?.department || null,
    first_name: admin.first_name, last_name: admin.last_name, record: admin,
    permissions: resolvePermissions(admin, 'super_admin') };
}

// Contexts are constructed by authenticated routers, never from a payload.
async function authorizeWorkspace(m, context, permission, transaction, write = false) {
  const { role, claims } = context;
  if (role === 'department_staff') {
    const principal = await resolveStaffActor(m, claims, transaction, write);
    if (!hasPermission(principal.permissions, permission)) throw new WorkflowError('ไม่มีสิทธิ์ดำเนินการนี้ในพื้นที่เจ้าหน้าที่', 403);
    return principal;
  }
  if (!claims || !Number.isFinite(claims.exp) || claims.exp <= Date.now() / 1000 || !Number.isFinite(claims.iat))
    throw new WorkflowError('Session หมดอายุ กรุณาเข้าสู่ระบบใหม่', 401);
  const lock = write ? transaction.LOCK.SHARE : undefined;
  if (role === 'super_admin') {
    p.developmentOnly();
    const principal = await resolveAdminPrincipal(m, claims, { transaction, lock });
    if (!principal) throw new WorkflowError('Admin Session ถูกเพิกถอนแล้ว', 401);
    p.requirePermission(principal, permission);
    return principal;
  }
  // T03 uses the existing Teacher context for a verified Head's Teacher account.
  // The search service still applies the same advisor/student resource scope.
  const headTeacher = role === 'teacher' && permission === 'coop-search.read' && claims.role === 'department_head'
    && claims.actor_type === 'teacher' && claims.teacher_id === claims.id;
  if (!['department_staff', 'teacher'].includes(role) || (claims.role !== role && !headTeacher))
    throw new WorkflowError('ไม่มีสิทธิ์เข้าพื้นที่ทำงานนี้', 403);
  uuid(claims.id);
  const Model = role === 'teacher' ? m.Teacher : m.DepartmentStaff;
  const actor = await Model.findOne({ where: { id: claims.id, ...(role === 'teacher' ? { status: 'active' } : { is_active: true }) },
    attributes: headTeacher ? ['id', 'is_department_head'] : ['id'], transaction, ...(lock ? { lock } : {}) });
  if (!actor || (headTeacher && actor.is_department_head !== true)) throw new WorkflowError('บัญชีไม่พร้อมใช้งาน', 403);
  await assertAccountAccess(m, role, actor.id, { transaction, issuedAt: claims.iat });
  return actor;
}
module.exports = { authorizeWorkspace, resolveStaffActor };
