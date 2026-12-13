const express = require('express');
function createPublicJobsRouter(service = require('../services/publicJobs.service').createPublicJobsService(require('../models'))) {
  const router = express.Router();
  router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  const read = action => async (req, res) => {
    try { res.json(await action(req)); }
    catch (error) { res.status(error.status === 400 ? 400 : 503).json({
      message: error.status === 400 ? 'ตัวกรองค้นหาประกาศไม่ถูกต้อง' : 'ไม่สามารถโหลดประกาศได้ กรุณาลองใหม่' }); }
  };
  router.get('/options', read(() => service.options()));
  router.get('/', read(req => service.list(req.query)));
  return router;
}
module.exports = { createPublicJobsRouter };
