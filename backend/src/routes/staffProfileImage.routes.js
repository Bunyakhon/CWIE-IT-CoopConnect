const express = require('express');
const multer = require('multer');
const { rateLimit } = require('express-rate-limit');
const { createStaffProfileImageService, MAX_IMAGE } = require('../services/staffProfileImage.service');

// Mounted after JWT + live Department Staff guards only.
function createStaffProfileImageRouter(models) {
  const router = express.Router(), service = createStaffProfileImageService(models);
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_IMAGE, files: 1, fields: 0, parts: 2 } }).single('profile_image');
  const limit = () => rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false });
  router.use((req, res, next) => { res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }); next(); });
  function error(res, failure) {
    const status = failure.code === 'ENOENT' ? 404 : [400, 401, 403, 404, 409, 503].includes(failure.status) ? failure.status
      : ['40001', '40P01', '55P03', '57014'].includes(failure.parent?.code) ? 409 : 500;
    return res.status(status).json({ success: false, message: status === 404 ? 'ไม่พบรูปโปรไฟล์'
      : status === 500 || status === 409 ? 'ยังยืนยันผลจัดการรูปโปรไฟล์ไม่ได้ กรุณาโหลดรูปปัจจุบันก่อนลองอีกครั้ง' : failure.message });
  }
  router.get('/', async (req, res) => {
    try { const file = await service.read(req.user);
      return res.sendFile(file, { cacheControl: false, lastModified: false, acceptRanges: false, dotfiles: 'deny' }, failure => { if (failure && !res.headersSent) error(res, failure); });
    } catch (failure) { return error(res, failure); }
  });
  router.post('/', limit(), (req, res) => {
    upload(req, res, async failure => {
      if (failure) return res.status(400).json({ success: false, message: 'แนบรูปเดียวในช่อง profile_image ขนาดไม่เกิน 5 MB โดยไม่ส่งข้อมูลบัญชีอื่น' });
      try { return res.json({ success: true, data: await service.save(req.user, req.file) }); }
      catch (err) { return error(res, err); }
    });
  });
  router.delete('/', limit(), async (req, res) => {
    try { return res.json({ success: true, data: await service.remove(req.user, req.body) }); }
    catch (failure) { return error(res, failure); }
  });
  return router;
}
module.exports = { createStaffProfileImageRouter };
