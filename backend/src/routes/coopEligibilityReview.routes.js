const express = require('express');
function createEligibilityReviewRouter(models) {
  const router = express.Router(), service = require('../services/coopEligibilityReview.service').createEligibilityReviewService(models);
  const handle = action => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { res.json({ success: true, data: await action(req) }); }
    catch (e) {
      const code = e.original?.code || e.parent?.code;
      const status = ['42P01', '42703'].includes(code) ? 503 : ['40001', '40P01', '55P03', '23505', '23514', '23503'].includes(code) ? 409 : [400, 401, 403, 404, 409, 503].includes(e.status) ? e.status : 500;
      res.status(status).json({ success: false, message: status === 500 ? 'ดำเนินการ C04 ไม่สำเร็จ' : e.status ? e.message : status === 503 ? 'C04 รอเปิดใช้ SQL' : 'ข้อมูลเปลี่ยนแล้ว กรุณาโหลดใหม่' });
    }
  };
  router.get('/', handle(r => service.list(r.user, r.query)));
  router.get('/:id', handle(r => service.detail(r.user, r.params.id)));
  // Historical records are read-only. No decision/write endpoint is mounted.
  return router;
}
module.exports = { createEligibilityReviewRouter };
