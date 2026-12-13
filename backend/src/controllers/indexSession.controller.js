const { authorizeActor } = require('../services/unifiedAuth.service');
const destinations = {
  student: '/src/student_coop/student_coop.html', teacher: '/src/teacher_coop/teacher_coop.html',
  department_head: '/src/department_head/department_head.html', department_staff: '/src/department_staff/department_staff.html',
  super_admin: '/src/super_admin/super_admin.html',
};
// Runs after the existing signature, live account, revocation and password guards.
function createIndexSessionHandler(models = require('../models')) {
  const actors = { student: models.Student, teacher: models.Teacher, department_staff: models.DepartmentStaff, super_admin: models.SuperAdmin };
  return async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try {
      const type = req.user.actor_type;
      const fields = ['id', 'first_name', 'last_name', ...(type === 'student' ? ['status', 'track']
        : type === 'teacher' ? ['status', 'is_department_head', 'department'] : ['is_active'])];
      const actor = await actors[type].findByPk(req.user.id, { attributes: fields });
      const role = authorizeActor(actor, type);
      if (role !== req.user.role) return res.status(403).json({ message: 'สิทธิ์บัญชีเปลี่ยนแล้ว กรุณาเข้าสู่ระบบใหม่' });
      res.json({ role, redirect: destinations[role], user: { first_name: actor.first_name, last_name: actor.last_name } });
    } catch (error) {
      res.status(error.status === 403 ? 403 : 503).json({ message: 'ไม่สามารถตรวจสอบสถานะเข้าสู่ระบบได้' });
    }
  };
}
module.exports = { createIndexSessionHandler };
