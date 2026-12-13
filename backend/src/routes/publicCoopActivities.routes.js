const express = require('express');
function createPublicCoopActivitiesRouter(service = require('../services/coopActivity.service').createCoopActivityService(require('../models'))) {
  const router = express.Router();
  router.use((req,res,next) => { res.set('Cache-Control','no-store'); next(); });
  router.get('/schedule',async (req,res) => {
    try { res.json(await service.schedule(req.query,'public')); }
    catch(error) { res.status(error.status === 400 ? 400 : 503).json({ message: error.status === 400 ? 'ตัวกรองกำหนดการไม่ถูกต้อง' : 'ยังโหลดกำหนดการไม่ได้ กรุณาลองอีกครั้ง' }); }
  });
  return router;
}
module.exports = { createPublicCoopActivitiesRouter };
