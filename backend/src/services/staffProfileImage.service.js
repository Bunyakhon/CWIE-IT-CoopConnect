const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { QueryTypes } = require('sequelize');
const storage = require('../config/storage');
const { IMAGE_MIME, signature } = require('./studentProfileFiles.service');
const { uuid, object, WorkflowError } = require('../validators/roleWorkflow.validator');
const { assertAccountAccess } = require('./adminAccountAccess.service');
const MAX_IMAGE = 5 * 1024 * 1024;

function createStaffProfileImageService(m) {
  const fail = (message, status) => { throw new WorkflowError(message, status); };
  function session(claims) {
    if (claims?.actor_type !== 'department_staff' || claims.role !== 'department_staff' || claims.staff_id !== claims.id
      || claims.teacher_id !== undefined || claims.student_id !== undefined || claims.super_admin_id !== undefined)
      fail('ใช้ได้เฉพาะรูปโปรไฟล์บัญชีเจ้าหน้าที่ของตนเอง', 403);
    uuid(claims.id);
    if (!Number.isFinite(claims.iat) || !Number.isFinite(claims.exp) || claims.exp <= Date.now() / 1000)
      fail('Session ใช้งานไม่ได้ กรุณาเข้าสู่ระบบใหม่', 401);
  }
  async function ready(transaction) {
    const [row] = await m.sequelize.query("SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='department_staffs' AND column_name='profile_image' AND data_type='character varying' AND character_maximum_length=255 AND is_nullable='YES' AND column_default IS NULL) AS ready", { type: QueryTypes.SELECT, transaction });
    if (!row.ready) fail('ยังไม่ได้ติดตั้งส่วนจัดเก็บรูปโปรไฟล์เจ้าหน้าที่ กรุณาติดต่อผู้ดูแลระบบ', 503);
  }
  async function actor(claims, transaction) {
    session(claims);
    const row = await m.DepartmentStaff.unscoped().findOne({ where: { id: claims.id, is_active: true },
      attributes: ['id', 'is_active', 'profile_image'], transaction, lock: transaction.LOCK.UPDATE });
    if (!row) fail('บัญชีเจ้าหน้าที่ไม่มีสิทธิ์ใช้งาน', 403);
    await assertAccountAccess(m, 'department_staff', row.id, { transaction, issuedAt: claims.iat });
    session(claims); return row;
  }
  async function work(claims, operation) {
    session(claims);
    return m.sequelize.transaction(async transaction => {
      await m.sequelize.query("SET LOCAL lock_timeout = '5s'", { transaction });
      await m.sequelize.query("SET LOCAL statement_timeout = '15s'", { transaction });
      // Same order as account/profile/password writers; no Department grant is
      // needed for the authenticated Staff's own photo.
      await m.sequelize.query('SELECT pg_advisory_xact_lock(63828018)', { transaction });
      await ready(transaction);
      const row = await actor(claims, transaction), result = await operation(row, transaction);
      session(claims); return result;
    });
  }
  function directory(id) { uuid(id); return storage.resolveStoragePath(`department-staff/${id}/profile`); }
  async function ownedPath(id, reference) {
    let absolute;
    try { absolute = storage.resolveStoragePath(reference); } catch { fail('ไม่พบรูปโปรไฟล์', 404); }
    if (path.dirname(absolute) !== directory(id) || !/^[a-f0-9-]{36}\.(jpg|png|webp)$/.test(path.basename(absolute))) fail('ไม่พบรูปโปรไฟล์', 404);
    const [real, root] = await Promise.all([fs.realpath(absolute), fs.realpath(storage.STORAGE_ROOT)]);
    if (path.relative(root, real) !== path.relative(storage.STORAGE_ROOT, absolute) || !(await fs.stat(real)).isFile()) fail('ไม่พบรูปโปรไฟล์', 404);
    return real;
  }
  const read = claims => work(claims, async row => {
    if (!row.profile_image) fail('ยังไม่มีรูปโปรไฟล์', 404);
    return ownedPath(row.id, row.profile_image);
  });
  async function save(claims, file) {
    const extension = file && Object.hasOwn(IMAGE_MIME, file.mimetype) ? IMAGE_MIME[file.mimetype] : null, name = file?.originalname;
    if (!extension || !file?.buffer || typeof name !== 'string' || !name || name.length > 255 || /[\\/\u0000-\u001f\u007f]/.test(name) || name.includes('..')
      || !(file.mimetype === 'image/jpeg' ? ['.jpg', '.jpeg'] : [extension]).includes(path.extname(name).toLowerCase())
      || file.size < 1 || file.size > MAX_IMAGE || file.buffer.length !== file.size || !signature(file.buffer, file.mimetype))
      fail('รองรับ JPG / PNG / WebP ที่มีเนื้อหาและนามสกุลตรงกัน ขนาดไม่เกิน 5 MB', 400);
    return work(claims, async (row, transaction) => {
      const folder = directory(row.id); await storage.ensureDirectory(folder);
      const [realFolder, realRoot] = await Promise.all([fs.realpath(folder), fs.realpath(storage.STORAGE_ROOT)]);
      if (path.relative(realRoot, realFolder) !== path.relative(storage.STORAGE_ROOT, folder)) fail('ตำแหน่งจัดเก็บรูปไม่ถูกต้อง', 400);
      const absolute = path.join(folder, randomUUID() + extension);
      await fs.writeFile(absolute, file.buffer, { flag: 'wx', mode: 0o600 });
      // Preserve previous and staged bytes on any ambiguous failure. Only the
      // committed owner's reference changes, never delete a potentially live file.
      await row.update({ profile_image: storage.toStorageRelativePath(absolute) }, { transaction, fields: ['profile_image'] });
      return { saved: true };
    });
  }
  const remove = (claims, body) => {
    object(body ?? {}, [], { empty: true });
    return work(claims, async (row, transaction) => {
      if (row.profile_image != null) await row.update({ profile_image: null }, { transaction, fields: ['profile_image'] });
      return { deleted: true, profile_image: null };
    });
  };
  return { read, save, remove };
}
module.exports = { createStaffProfileImageService, MAX_IMAGE };
