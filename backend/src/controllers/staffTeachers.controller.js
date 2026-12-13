const { randomUUID } = require('node:crypto');
const publicCodes = new Set(['STAFF_AUDIT_NOT_READY','STAFF_TEACHER_PROTECTED','TEACHER_ALREADY_ACTIVE',
  'TEACHER_CENTRAL_HOLD','TEACHER_CONTROL_ORIGIN_UNKNOWN','TEACHER_CONTROL_MISSING','TEACHER_REVOCATION_NOT_READY','STAFF_TEACHER_DELETE_UNAVAILABLE','STAFF_TEACHER_DELETE_FORBIDDEN']);
function createStaffTeachersController(service) {
  const handle = (action, successStatus = 200) => async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    // Server correlation only: never accept an arbitrary header as an audit key.
    req.staffTeacherContext = { requestId: randomUUID() };
    res.set('X-Request-ID', req.staffTeacherContext.requestId);
    try { return res.status(successStatus).json({ success: true, data: await action(req) }); }
    catch (error) {
      const retained = error.name === 'SequelizeForeignKeyConstraintError' || error.parent?.code === '23503';
      const conflict = retained || error.name === 'SequelizeUniqueConstraintError' || ['40001', '40P01', '55P03', '57014'].includes(error.parent?.code);
      const status = [400, 401, 403, 404, 409, 503].includes(error.status) ? error.status : conflict ? 409 : error.name === 'SequelizeValidationError' ? 400 : 500;
      return res.status(status).json({ success: false,
        ...(error.status === status && ['first_name', 'last_name', 'first_name_en', 'last_name_en', 'academic_title', 'major', 'email'].includes(error.field) ? { field: error.field } : {}),
        ...(publicCodes.has(error.code) ? { code: error.code } : {}),
        ...(publicCodes.has(error.code) && Array.isArray(error.blockers) ? { blockers: error.blockers, checks: error.checks } : {}),
        message: error.status === status ? error.message
        : retained ? 'ยังมีข้อมูลอ้างอิงบัญชีที่ต้องเก็บรักษา กรุณาใช้การปิดใช้งานแทนและโหลดข้อมูลล่าสุด'
          : status === 409 ? 'ข้อมูลขัดแย้งหรืออีเมลใช้งานไม่ได้ กรุณาโหลดข้อมูลล่าสุดก่อนลองอีกครั้ง'
          : status === 400 ? 'ข้อมูลไม่ถูกต้อง กรุณาตรวจสอบฟอร์ม' : 'ดำเนินการไม่สำเร็จ กรุณาโหลดข้อมูลล่าสุดก่อนลองอีกครั้ง' });
    }
  };
  return { options: handle(req => service.options(req.user)), summary: handle(req => service.summary(req.user, req.query)), create: handle(req => service.create(req.user, req.body, req.staffTeacherContext), 201),
    update: handle(req => service.update(req.user, req.params.id, req.body, req.staffTeacherContext)),
    deactivate: handle(req => service.deactivate(req.user, req.params.id, req.body, req.staffTeacherContext)),
    reactivate: handle(req => service.reactivate(req.user, req.params.id, req.body, req.staffTeacherContext)),
    lifecycle: handle(req => service.lifecycle(req.user, req.params.id)),
    deletionPlan: handle(req => service.deletionPlan(req.user, req.params.id)),
    remove: handle(req => service.remove(req.user, req.params.id, req.body, req.staffTeacherContext)),
    resetPassword: handle(req => service.resetPassword(req.user, req.params.id, req.body, req.staffTeacherContext)) };
}
module.exports = { createStaffTeachersController };
