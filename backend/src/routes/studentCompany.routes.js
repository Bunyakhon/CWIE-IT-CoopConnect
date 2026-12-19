const express = require('express');
const { authenticateStudentToken, requireCoopStudent } = require('../middlewares/auth.middleware');
const { createStudentCompanyDirectoryService } = require('../services/studentCompanyDirectory.service');
const { createCompanyRecommendationService } = require('../services/companyRecommendation.service');
const { object } = require('../validators/roleWorkflow.validator');
function placementAction(action) {
  return async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try { res.json(await action(req)); }
    catch (error) {
      const pg = error.original?.code || error.parent?.code;
      const candidate = req.route.path.includes('work-location') ? 'WORK_LOCATION' : req.route.path.includes('recommendation') ? 'RECOMMENDATION' : null;
      const missingSchema = candidate && ['42P01', '42703'].includes(pg);
      const status = missingSchema ? 503 : ['23505', '40001', '40P01', '55P03'].includes(pg) ? 409 : [400, 401, 403, 404, 409, 428, 503].includes(error.status) ? error.status : 500;
      res.status(status).json({ code: missingSchema ? `${candidate}_SCHEMA_NOT_READY` : status === 500 ? 'STUDENT_WORKSPACE_ERROR' : error.code || (status === 409 ? 'PLACEMENT_CONFLICT' : 'STUDENT_WORKSPACE_INVALID'),
        message: missingSchema ? 'ข้อมูลส่วนนี้ยังไม่พร้อมใช้งาน กรุณาติดต่อผู้ดูแล' : status === 500 ? 'ไม่สามารถดำเนินการได้ กรุณาลองใหม่' : error.status ? error.message : 'ข้อมูลเปลี่ยนแล้ว กรุณาเปิดข้อมูลล่าสุดก่อนบันทึก' });
    }
  };
}
function createStudentCompanyRouter(m = require('../models')) {
  const router = express.Router(), service = createStudentCompanyDirectoryService(m), recommendations = createCompanyRecommendationService(m);
  router.use(authenticateStudentToken, requireCoopStudent);
  router.get('/summary', placementAction(req => service.summary(req.user)));
  router.get('/', placementAction(req => service.list(req.user, req.query)));
  router.get('/:id/jobs', placementAction(req => service.jobs(req.user, req.params.id, req.query)));
  for (const summary of [true, false]) router.get(`/:id/recommendations${summary ? '/summary' : ''}`, placementAction(async req => {
    await service.detail(req.user, req.params.id); // Same student visibility / IDOR boundary.
    const result = await recommendations.published(req.params.id, req.query, summary);
    await service.detail(req.user, req.params.id);
    return result;
  }));
  router.get('/:id', placementAction(req => service.detail(req.user, req.params.id)));
  return router;
}
function mountStudentPlacementRoutes(router, m) {
  const location = require('../services/workLocation.service').createWorkLocationService(m);
  const recommendation = createCompanyRecommendationService(m);
  router.get('/work-location', placementAction(req => { object(req.query, [], { empty: true }); return location.read(req.user); }));
  router.put('/work-location', placementAction(req => location.save(req.user, req.body)));
  router.delete('/work-location', placementAction(req => location.remove(req.user, req.body)));
  router.post('/work-location/link', placementAction(req => location.link(req.user, req.body)));
  router.get('/company-recommendation', placementAction(req => { object(req.query, [], { empty: true }); return recommendation.read(req.user); }));
  router.put('/company-recommendation', placementAction(req => recommendation.save(req.user, req.body)));
  router.put('/company-recommendation/consent', placementAction(req => recommendation.withdraw(req.user, req.body)));
}
module.exports = { createStudentCompanyRouter, mountStudentPlacementRoutes };
