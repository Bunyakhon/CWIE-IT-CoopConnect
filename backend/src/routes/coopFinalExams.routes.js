const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { authenticateToken, requireCoopStudent } = require('../middlewares/auth.middleware');
const { createRequireTeacher } = require('../middlewares/teacherAuth.middleware');
const { createCoopFinalExamService } = require('../services/coopFinalExam.service');
const policy = require('../services/coopFinalExam.policy');

function createCoopFinalExamsRouter({ models = require('../models'), authenticate = authenticateToken,
  service = createCoopFinalExamService(models), limits = true } = {}) {
  const router = express.Router();
  router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
  router.use(authenticate);
  if (limits) router.use(rateLimit({ windowMs: 60000, limit: 90, standardHeaders: 'draft-7', legacyHeaders: false }));

  const allowedStatuses = [400, 401, 403, 404, 409, 428, 503];
  const wrap = handler => async (req, res, next) => {
    try { await handler(req, res, next); }
    catch (error) {
      const pg = error.original?.code || error.parent?.code;
      const status = allowedStatuses.includes(error.status) ? error.status
        : ['42P01', '42703', '57014'].includes(pg) ? 503
        : ['55P03', '40P01', '40001', '23505'].includes(pg) || error.name === 'SequelizeUniqueConstraintError' ? 409
        : error.name === 'SequelizeValidationError' ? 400 : 500;
      const fallback = { 400: 'FINAL_EXAM_VALIDATION', 401: 'FINAL_EXAM_SESSION_REQUIRED', 403: 'FINAL_EXAM_FORBIDDEN',
        404: 'FINAL_EXAM_NOT_FOUND', 409: 'FINAL_EXAM_CONFLICT', 428: 'FINAL_EXAM_REVISION_REQUIRED',
        503: pg === '57014' ? 'FINAL_EXAM_TIMEOUT' : 'FINAL_EXAM_SCHEMA_NOT_READY', 500: 'FINAL_EXAM_ERROR' };
      const code = allowedStatuses.includes(error.status) && typeof error.code === 'string'
        ? error.code.replace(/^CO09_/, 'FINAL_EXAM_') : fallback[status];
      const message = allowedStatuses.includes(error.status) ? error.message
        : status === 503 ? 'ระบบตารางสอบจบยังไม่พร้อมใช้งาน' : status === 409 ? 'ข้อมูลขัดแย้ง กรุณาโหลดข้อมูลล่าสุด'
        : 'ไม่สามารถดำเนินการตารางสอบจบได้';
      res.status(status).json({ success: false, code, message, ...(error.finalEligibility ? { eligibility: error.finalEligibility } : {}) });
    }
  };
  const detail = (res, data) => {
    if (data.version !== undefined) res.set('ETag', `"${data.version}"`);
    res.json({ success: true, data });
  };
  const list = (res, result) => res.json({ success: true, ...result });

  router.get('/me', requireCoopStudent, wrap(async (req, res) => detail(res, await service.detail(req.user.id))));
  const requireTeacher = createRequireTeacher({ TeacherModel: models.Teacher });
  router.get('/teacher/me', requireTeacher, wrap(async (req, res) => list(res, await service.scheduleList(req.query, req.teacher.id))));

  router.use('/manage', wrap(async (req, res, next) => {
    req.finalExamContext = await policy.managerContext(req, models);
    next();
  }));
  router.get('/manage/students', wrap(async (req, res) => list(res, await service.eligibleStudents(req.query))));
  router.get('/manage/teachers', wrap(async (req, res) => list(res, await service.teachers(req.query))));
  router.get('/manage/schedules', wrap(async (req, res) => list(res, await service.scheduleList(req.query))));
  router.get('/manage/students/:id', wrap(async (req, res) => detail(res, await service.detail(req.params.id, true))));
  router.get('/manage/students/:id/history', wrap(async (req, res) => list(res, await service.history(req.params.id, req.query))));
  router.put('/manage/students/:id/schedule', wrap(async (req, res) => detail(res, await service.save(req.params.id, req.body, req.get('If-Match'), req.finalExamContext))));
  router.post('/manage/students/:id/cancel', wrap(async (req, res) => detail(res, await service.cancel(req.params.id, req.body, req.get('If-Match'), req.finalExamContext))));
  return router;
}

module.exports = { createCoopFinalExamsRouter };
