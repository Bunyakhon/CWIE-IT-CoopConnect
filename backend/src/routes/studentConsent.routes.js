const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { authenticateToken } = require('../middlewares/auth.middleware');
const { createStudentConsentService } = require('../services/studentConsent.service');
function createStudentConsentRouter(m) {
  const router = express.Router(), service = createStudentConsentService(m);
  router.use(authenticateToken);
  router.use((req, res, next) => { res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }); next(); });
  const handle = fn => async (req, res) => {
    try { const result = await fn(req, res); if (!res.headersSent) res.json({ success: true, data: result }); }
    catch (e) {
      const pg = e.original?.code || e.parent?.code;
      const status = ['42P01', '42703'].includes(pg) ? 503 : ['23505', '40001', '40P01', '55P03'].includes(pg) ? 409 : [400, 401, 403, 404, 409, 428, 503].includes(e.status) ? e.status : 500;
      res.status(status).json({ success: false, code: e.code?.startsWith('CONSENT_') ? e.code : 'CONSENT_UNAVAILABLE', message: e.status === status ? e.message : status === 409 ? 'เอกสารเปลี่ยนแล้ว กรุณาเปิดข้อมูลล่าสุด' : status === 503 ? 'เอกสารยังรอเปิดใช้โครงสร้างข้อมูลหรือ dependencies โดยผู้ดูแล' : 'ดำเนินการเอกสารไม่สำเร็จ กรุณาลองใหม่' });
    }
  };
  const limited = rateLimit({ windowMs: 60 * 1000, limit: 12, standardHeaders: 'draft-7', legacyHeaders: false, message: { message: 'บันทึกเอกสารถี่เกินไป กรุณารอสักครู่' } });
  router.get('/staff/students', handle(req => service.searchStaff({ role: 'department_staff', claims: req.user }, req.query)));
  function mount(prefix, role) {
    const ctx = req => ({ role, claims: req.user }), studentId = req => role === 'student' ? req.user.id : req.params.studentId;
    router.get(prefix, handle(req => service.list(ctx(req), studentId(req))));
    router.get(prefix + '/template.pdf', handle(async (req, res) => { res.type('pdf').send(await service.source(ctx(req), studentId(req))); }));
    router.get(prefix + '/font', handle(async (req, res) => {
      await service.access(ctx(req), studentId(req));
      const bytes = await require('node:fs/promises').readFile(require('node:path').join(__dirname, '../assets/fonts/th-sarabun-new/THSarabunNew.ttf'));
      res.type('font/ttf').send(bytes);
    }));
    router.get(prefix + '/documents/:id/pdf', handle(async (req, res) => {
      const result = await service.file(ctx(req), studentId(req), req.params.id);
      res.set('Content-Disposition', `${req.query.download === '1' ? 'attachment' : 'inline'}; filename="IT-FITM-CO-03-1-v${result.document.revision}.pdf"`); res.type('pdf').send(result.bytes);
    }));
    if (role === 'student') {
      router.get(prefix + '/auto-fill', handle(req => service.autoFill(ctx(req), studentId(req))));
      router.post(prefix + '/filled', limited, handle(req => service.save(ctx(req), studentId(req), req.body)));
      router.post(prefix + '/documents/:id/sign', limited, handle(req => service.save(ctx(req), studentId(req), req.body, req.params.id)));
      router.post(prefix + '/documents/:id/hide', limited, handle(req => service.hide(ctx(req), studentId(req), req.params.id, req.body)));
    }
  }
  mount('/me', 'student'); mount('/staff/students/:studentId', 'department_staff'); mount('/teacher/students/:studentId', 'teacher'); mount('/admin/students/:studentId', 'super_admin');
  return router;
}
module.exports = { createStudentConsentRouter };
