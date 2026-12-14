const express = require('express');
const { authenticateToken, authenticateStudentToken, createRequireDepartmentStaff } = require('../middlewares/auth.middleware');
const { createCoopActivityService } = require('../services/coopActivity.service');
function createCoopActivitiesRouter({ models = require('../models') } = {}) {
  const router = express.Router(), service = createCoopActivityService(models);
  router.use((req,res,next) => { res.set('Cache-Control','private, no-store'); next(); });
  const action = fn => async (req,res) => { try { await fn(req,res); } catch (error) { const duplicate = error.name === 'SequelizeUniqueConstraintError', referenced = error.original?.code === '23503'; res.status(error.status || (duplicate || referenced ? 409 : 500)).json({ code: error.code || (duplicate ? 'DUPLICATE_ACTIVITY' : referenced ? 'ACTIVITY_REFERENCED' : 'ACTIVITY_ERROR'), message: error.status ? error.message : referenced ? 'ลบไม่ได้ เนื่องจากมีข้อมูลอ้างอิงที่ต้องรักษา กรุณาใช้การยกเลิกกิจกรรมแทน' : duplicate ? 'ชื่อกิจกรรมหรือกลุ่มและช่วงวันที่ซ้ำกับข้อมูลเดิม กรุณาโหลดข้อมูลล่าสุด' : 'ดำเนินการปฏิทินไม่สำเร็จ กรุณาลองใหม่' }); } };
  router.use('/student', authenticateStudentToken);
  // Student claims alone cannot access the calendar after the account is removed.
  router.use('/student', async (req,res,next) => { try { if (!await models.Student.findOne({ where: { id: req.user.id, student_id: req.user.student_id }, attributes: ['id'] })) return res.status(403).json({ message: 'Student authorization is required' }); next(); } catch { res.status(500).json({ message: 'Unable to verify student authorization' }); } });
  router.get('/student', action(async (req,res) => res.json(await service.list(req.query))));
  router.get('/student/schedule', action(async (req,res) => res.json(await service.schedule(req.query,'student'))));
  router.get('/student/:id', action(async (req,res) => res.json(await service.detail(req.params.id))));
  router.use('/staff', authenticateToken, createRequireDepartmentStaff({ StaffModel: models.DepartmentStaff, registry: models, allowAdmin: true }));
  router.get('/staff', action(async (req,res) => res.json(await service.list(req.query,true))));
  router.get('/staff/schedule', action(async (req,res) => res.json(await service.schedule(req.query,'staff'))));
  router.get('/staff/history', action(async (req,res) => res.json(await service.history(req.query))));
  router.post('/staff/groups/automatic', action(async (req,res) => res.json(await service.automaticGroups(req.user,req.body))));
  router.post('/staff/groups', action(async (req,res) => res.status(201).json(await service.saveGroup(req.user,null,req.body))));
  router.put('/staff/groups/:id', action(async (req,res) => res.json(await service.saveGroup(req.user,req.params.id,req.body))));
  router.delete('/staff/groups/:id', action(async (req,res) => res.json(await service.removeGroup(req.user,req.params.id,req.body))));
  router.get('/staff/:id', action(async (req,res) => res.json(await service.detail(req.params.id,true))));
  router.post('/staff', action(async (req,res) => { const result = await service.create(req.user,req.body); res.status(result.replayed ? 200 : 201).json(result); }));
  router.put('/staff/:id', action(async (req,res) => res.json(await service.update(req.user,req.params.id,req.body))));
  router.delete('/staff/:id', action(async (req,res) => res.json(await service.remove(req.user,req.params.id,req.body))));
  router.post('/staff/:id/cancel', action(async (req,res) => res.json(await service.update(req.user,req.params.id,req.body,true))));
  return router;
}
module.exports = { createCoopActivitiesRouter };
