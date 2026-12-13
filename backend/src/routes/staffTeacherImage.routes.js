const fs = require('node:fs/promises');
const path = require('node:path');
const { QueryTypes } = require('sequelize');
const storage = require('../config/storage');
const { uuid, WorkflowError } = require('../validators/roleWorkflow.validator');


// Read-only directory photo access, mounted behind JWT + live Staff middleware.
function createStaffTeacherImageHandler(m) {
  return async (req, res) => {
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    const fail = failure => {
      const status = failure.code === 'ENOENT' ? 404 : [400, 401, 403, 404, 503].includes(failure.status) ? failure.status : 500;
      return res.status(status).json({ success: false, message: status === 404 ? 'ไม่พบรูปโปรไฟล์' : 'ไม่สามารถโหลดรูปโปรไฟล์ได้' });
    };
    try {
      const claims = req.user;
      uuid(claims.id); uuid(req.params.id);
      const session = () => { if (!Number.isFinite(claims.iat) || !Number.isFinite(claims.exp) || claims.exp <= Date.now() / 1000) throw new WorkflowError('Session expired', 401); };
      session();
      const file = await m.sequelize.transaction(async transaction => {
        const staff = await require('../services/coopWorkspaceAccess').resolveStaffActor(m, claims, transaction, true);
        if (!staff.department?.trim()) throw new WorkflowError('Staff department scope is not assigned', 403);
        const [ready] = await m.sequelize.query("SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='teachers' AND column_name='profile_image' AND data_type='character varying') AS ready", { type: QueryTypes.SELECT, transaction });
        if (!ready.ready) throw new WorkflowError('Photo storage unavailable', 503);
        const teacher = await m.Teacher.findOne({ where: { id: req.params.id, department: staff.department }, attributes: ['id', 'profile_image'], transaction, lock: transaction.LOCK.SHARE });
        if (!teacher?.profile_image) throw new WorkflowError('Photo not found', 404);
        const absolute = storage.resolveStoragePath(teacher.profile_image), ownerRoot = storage.resolveStoragePath(`teachers/${teacher.id}/profile`);
        if (path.dirname(absolute) !== ownerRoot || !/^[a-f0-9-]{36}\.(jpg|png|webp)$/.test(path.basename(absolute))) throw new WorkflowError('Photo not found', 404);
        const [real, root] = await Promise.all([fs.realpath(absolute), fs.realpath(storage.STORAGE_ROOT)]);
        if (path.relative(root, real) !== path.relative(storage.STORAGE_ROOT, absolute) || !(await fs.stat(real)).isFile()) throw new WorkflowError('Photo not found', 404);
        session(); return real;
      });
      return res.sendFile(file, { cacheControl: false, lastModified: false, acceptRanges: false, dotfiles: 'deny' }, failure => { if (failure && !res.headersSent) fail(failure); });
    } catch (failure) { return fail(failure); }
  };
}
module.exports = { createStaffTeacherImageHandler };
