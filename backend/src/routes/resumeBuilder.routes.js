const express = require('express');
const multer = require('multer');
const { rateLimit } = require('express-rate-limit');
const { authenticateStudentToken } = require('../middlewares/auth.middleware');
const policy = require('../services/superAdmin.policy');
const { createResumeBuilderController } = require('../controllers/resumeBuilder.controller');
function createResumeBuilderRouter(m, role = 'student') {
  const router = express.Router({ mergeParams: true }), { service: s, run, sendPdf } = createResumeBuilderController(m, role);
  if (role === 'student') router.use(authenticateStudentToken);
  else router.use((req, res, next) => { try { policy.requirePermission(req.superAdmin, 'student-resumes.read'); next(); } catch (error) { res.status(403).json({ message: error.message }); } });
  const permission = key => (req, res, next) => { try { if (role === 'super_admin') policy.requirePermission(req.superAdmin, key); next(); } catch (error) { res.status(403).json({ message: error.message }); } };
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 1, parts: 2 } }).single('photo');
  const receivePhoto = (req, res, next) => upload(req, res, error => error ? res.status(400).json({ message: 'แนบรูป PNG/JPEG หนึ่งไฟล์ ไม่เกิน 5 MB' }) : next());
  router.get('/', run((ctx, req) => s.list(ctx, req.query)));
  router.get('/autofill', run(ctx => s.autofill(ctx)));
  router.post('/preview', rateLimit({ windowMs:60000,limit:90,keyGenerator:req=>req.user.id,standardHeaders:'draft-7',legacyHeaders:false,message:{message:'สร้าง Preview ถี่เกินไป กรุณารอสักครู่'} }), receivePhoto, run(async (ctx, req, res) => {
    let body = req.body;
    if (req.is('multipart/form-data')) {
      try { body = JSON.parse(req.body.draft); } catch { return res.status(400).json({ message: 'ข้อมูล Draft สำหรับ Preview ไม่ถูกต้อง' }); }
    }
    sendPdf(res, await s.preview(ctx, body, req.file), 'resume-preview.pdf');
  }));
  router.post('/', permission('student-resumes.manage'), run((ctx, req) => s.create(ctx, req.body)));
  router.get('/:id', run((ctx, req) => s.get(ctx, req.params.id)));
  router.patch('/:id', permission('student-resumes.manage'), run((ctx, req) => s.update(ctx, req.params.id, req.body)));
  router.delete('/:id', permission('student-resumes.delete'), run((ctx, req) => s.remove(ctx, req.params.id, req.body)));
  router.post('/:id/duplicate', permission('student-resumes.manage'), run((ctx, req) => s.duplicate(ctx, req.params.id, req.body)));
  router.post('/:id/select', permission('student-resumes.select'), run((ctx, req) => s.select(ctx, req.params.id, req.body)));
  for (const kind of ['preview', 'download']) router.get(`/:id/${kind}`, run(async (ctx, req, res) => { const result = await s.document(ctx, req.params.id, req.query.version); sendPdf(res, result.bytes, result.name, kind === 'download'); }));
  router.get('/:id/photo', run(async (ctx, req, res) => { const { resume } = await s.get(ctx, req.params.id); const value = await s.photoBytes(ctx, resume.resume_data.personal); res.type(value.ext === 'png' ? 'image/png' : 'image/jpeg').send(value.bytes); }));
  router.post('/:id/photo', permission('student-resumes.manage'), receivePhoto, run((ctx, req) => s.photo(ctx, req.params.id, req.body.version, req.file)));
  return router;
}
module.exports = { createResumeBuilderRouter };
