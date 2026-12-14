const express = require('express');
const { createCriteriaService } = require('../services/coopEligibilityCriteria.service');
// Parent routers own JWT verification and live role middleware; services re-read scope on every operation.
function createCriteriaRouter(models, role) {
  const router = express.Router(), service = createCriteriaService(models, role);
  const handle = action => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { res.json({ success: true, data: await action(req) }); }
    catch (error) {
      const code = error.original?.code || error.parent?.code;
      const status = ['42P01', '42703'].includes(code) ? 503 : ['23503', '55P03', '40P01', '40001'].includes(code) || error.name === 'SequelizeUniqueConstraintError' ? 409
        : error.name === 'SequelizeValidationError' ? 400 : [400, 401, 403, 404, 409, 503].includes(error.status) ? error.status : 500;
      const constraint = error.original?.constraint || error.parent?.constraint;
      const conflict = constraint === 'coop_criteria_active_year_program' ? ['C04_ACTIVE_CONFLICT', 'มีชุดเกณฑ์อื่นเปิดใช้งานในปีนี้แล้ว กรุณาปิดชุดนั้นก่อน']
        : constraint === 'coop_catalog_set_code_unique' ? ['C04_DUPLICATE_COURSE', 'มีรหัสรายวิชานี้ในชุดเกณฑ์แล้ว รวมถึงรายวิชาที่ปิดใช้งาน กรุณาแก้ไขรายการเดิม']
          : code === '23503' ? ['C04_DELETE_REFERENCED', 'มีข้อมูลอ้างอิงที่ต้องรักษา จึงลบไม่ได้ กรุณาปิดใช้งานแทน']
          : ['55P03', '40P01', '40001'].includes(code) ? ['C04_STALE_REVISION', 'มีการบันทึกพร้อมกัน ร่างยังอยู่ กรุณาโหลดข้อมูลล่าสุดเพื่อตรวจสอบ'] : null;
      res.status(status).json({ success: false, ...(conflict || error.code?.startsWith('C04_') ? { code: conflict?.[0] || error.code } : {}),
        message: conflict?.[1] || (status === 503 ? 'ระบบเกณฑ์ยังไม่พร้อม กรุณาติดต่อผู้ดูแล' : error.status ? error.message : status === 409 ? 'ข้อมูลซ้ำกับรายการเดิม กรุณาตรวจสอบก่อนบันทึก' : 'ไม่สามารถจัดการเกณฑ์ได้ กรุณาลองใหม่') });
    }
  };
  router.get('/permissions', handle(r => service.capabilities(r.user)));
  router.get('/request-period', handle(r => service.requestPeriod(r.user)));
  router.put('/request-period', handle(r => service.configurePeriod(r.user,r.body)));
  router.get('/copy-preview', handle(r => service.preview(r.user, r.query.program, r.query.source)));
  router.get('/history', handle(r => service.history(r.user, null, r.query.program)));
  router.get('/', handle(r => service.list(r.user, r.query.program)));
  router.post('/', handle(r => service.create(r.user, r.body)));
  router.get('/:id', handle(r => service.detail(r.user, r.params.id)));
  router.get('/:id/history', handle(r => service.history(r.user, r.params.id)));
  router.patch('/:id', handle(r => service.update(r.user, r.params.id, r.body)));
  router.delete('/:id', handle(r => service.removeSet(r.user, r.params.id, r.body)));
  router.post('/:id/courses', handle(r => service.saveCourse(r.user, r.params.id, null, r.body)));
  router.patch('/:id/courses/:courseId', handle(r => service.saveCourse(r.user, r.params.id, r.params.courseId, r.body)));
  router.delete('/:id/courses/:courseId', handle(r => service.removeCourse(r.user, r.params.id, r.params.courseId, r.body)));
  return router;
}
module.exports = { createCriteriaRouter };
