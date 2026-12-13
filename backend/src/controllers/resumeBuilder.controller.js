const { createResumeBuilderService } = require('../services/resumeBuilder.service');
function createResumeBuilderController(m, role) {
  const service = createResumeBuilderService(m);
  const context = req => ({ studentId: role === 'super_admin' ? req.params.studentId : req.user.id,
    actor: { role, id: role === 'super_admin' ? req.superAdmin.id : req.user.id }, admin: req.superAdmin, authActorId: req.user.id });
  const run = action => async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try { const result = await action(context(req), req, res); if (!res.headersSent) res.json(result); }
    catch (error) {
      const code = error.original?.code || error.parent?.code;
      const status = ['42P01', '42703'].includes(code) ? 503 : ['23503', '23505', '55P03', '40P01', '40001'].includes(code) ? 409 : [400, 403, 404, 409, 503].includes(error.status) ? error.status : 503;
      res.status(status).json({ message: code ? status === 409 ? 'Resume มีการใช้งานหรือเปลี่ยนแล้ว กรุณาโหลดใหม่' : 'Schema Resume Builder ยังไม่พร้อม กรุณาตรวจ SQL Activation' : error.status ? error.message : 'จัดการ Resume ไม่สำเร็จ กรุณาลองใหม่' });
    }
  };
  const sendPdf = (res, bytes, name, download = false) => {
    res.attachment(name); res.type('application/pdf'); res.set('X-Content-Type-Options', 'nosniff');
    if (!download) res.set('Content-Disposition', res.get('Content-Disposition').replace(/^attachment/, 'inline'));
    res.send(bytes);
  };
  return { service, run, context, sendPdf };
}
module.exports = { createResumeBuilderController };
