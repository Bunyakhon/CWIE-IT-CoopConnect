function createStaffAccountController(service) {
  const handle = action => async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try { return res.json({ success: true, data: await action(req) }); }
    catch (error) {
      const status = [400, 401, 403, 409, 503].includes(error.status) ? error.status
        : error.name === 'SequelizeValidationError' ? 400
          : ['40001', '40P01', '55P03', '57014'].includes(error.parent?.code) ? 409 : 500;
      return res.status(status).json({ success: false,
        ...(error.status === status && error.code ? { code: error.code } : {}),
        ...(error.status === status && ['current_password', 'new_password', 'confirm_password'].includes(error.field) ? { field: error.field } : {}),
        message: error.status === status ? error.message : status === 400 ? 'ข้อมูลไม่ถูกต้อง กรุณาตรวจสอบฟอร์ม' : 'ยังยืนยันผลไม่ได้ กรุณาโหลดข้อมูลล่าสุดก่อนลองอีกครั้ง' });
    }
  };
  return { update: handle(req => service.update(req.user, req.body)), status: handle(req => service.status(req.user)),
    changePassword: handle(req => service.changePassword(req.user, req.body)) };
}
module.exports = { createStaffAccountController };
