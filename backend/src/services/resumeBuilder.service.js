const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Op } = require('sequelize');
const storage = require('../config/storage');
const rules = require('../validators/resumeBuilder.validator');
const { uuid, object, WorkflowError } = require('../validators/roleWorkflow.validator');
const source = require('./resumeBuilderSource.service');
const pdf = require('./resumeBuilderPdf.service');
const { createStudentResumeService, publicResume } = require('./studentResume.service');
const { createAuditService } = require('./audit.service');
const policy = require('./superAdmin.policy');
const fail = (message, status = 400) => { throw new WorkflowError(message, status); };
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const sameData = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
function createResumeBuilderService(m) {
  const files = createStudentResumeService(m), audit = createAuditService(m);
  const dto = row => ({ id: row.id, student_id: row.student_id, resume_name: row.resume_name, language: row.language,
    template_key: row.template_key, template_version: row.template_version, resume_data: row.resume_data,
    version: row.version, is_matching: row.is_matching, selected_version: row.selected_version, updated_at: row.updatedAt, created_at: row.createdAt });
  async function requireReady() { if (!(await source.ready(m))) fail('Resume Builder ยังไม่ Activate กรุณาให้ผู้ใช้ Apply SQL ชุด 20261206_resume_builder', 503); }
  async function owner(ctx, tx, permission = 'student-resumes.manage') {
    uuid(ctx.studentId);
    if (ctx.actor.role === 'super_admin') {
      const admin = tx ? await m.SuperAdmin.findByPk(ctx.actor.id, { transaction: tx, lock: tx.LOCK.UPDATE }) : ctx.admin;
      policy.developmentOnly(); policy.requirePermission(admin, 'student-resumes.read');
      if (tx) policy.requirePermission(admin, permission);
    } else if (ctx.actor.role !== 'student' || ctx.actor.id !== ctx.studentId) fail('ไม่มีสิทธิ์จัดการ Resume นี้', 403);
    const row = await m.Student.findByPk(ctx.studentId, { attributes: ['id'], transaction: tx, ...(tx ? { lock: tx.LOCK.UPDATE } : {}) });
    if (!row) fail('ไม่พบข้อมูลนักศึกษา', 404);
  }
  async function record(ctx, id, tx) {
    const row = await m.StudentResume.findOne({ where: { id: uuid(id), student_id: ctx.studentId }, transaction: tx, ...(tx ? { lock: tx.LOCK.UPDATE } : {}) });
    if (!row) fail('ไม่พบ Resume', 404);
    return row;
  }
  function check(row, version) { if (row.version !== rules.version(version)) fail('Resume เปลี่ยนแล้ว กรุณาโหลดใหม่ ร่างบนหน้าจอยังอยู่', 409); }
  async function event(ctx, action, row, tx) {
    if (ctx.actor.role === 'super_admin') await audit.write('admin', { actor: ctx.actor, action: `resume.${action}`,
      resource: { type: 'student_resume', id: row.id }, changes: { student_id: ctx.studentId, version: row.version, selected_version: row.selected_version, request_actor_id: ctx.authActorId } }, tx);
  }
  const transaction = async (ctx, callback, permission) => { await requireReady(); return m.sequelize.transaction(async tx => {
    await m.sequelize.query("SET LOCAL lock_timeout='5s'", { transaction: tx }); await owner(ctx, tx, permission); return callback(tx);
  }); };
  const cleanPhoto=(ctx,personal)=>source.cleanupPhoto(m,ctx.studentId,personal);
  async function list(ctx, query) {
    await requireReady(); await owner(ctx);
    const page = Number(query.page || 1), limit = Number(query.limit || 20), q = String(query.q || '').trim();
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 50 || q.length > 120) fail('ตัวกรองรายการไม่ถูกต้อง');
    const result = await m.StudentResume.findAndCountAll({ where: { student_id: ctx.studentId, ...(q ? { resume_name: { [Op.iLike]: `%${q.replace(/[\\%_]/g, '\\$&')}%` } } : {}) }, limit, offset: (page - 1) * limit, order: [['updatedAt', 'DESC'], ['id', 'ASC']] });
    const current = await source.active(m, ctx.studentId);
    return { items: result.rows.map(dto), pagination: { page, pageSize: limit, totalItems: result.count, totalPages: Math.ceil(result.count / limit) },
      active_source: current ? { kind: 'builder', id: current.id, revision: current.selected_version, name: current.selected_data.resume_name } : { kind: 'upload_or_profile' },
      active_file_version: publicResume(await m.StudentFile.findOne({where:{student_id:ctx.studentId,file_type:'resume'}}))?.version || null };
  }
  async function get(ctx, id) { await requireReady(); await owner(ctx); return { resume: dto(await record(ctx, id)) }; }
  async function create(ctx, body) {
    const value = rules.payload(body, true);
    return transaction(ctx, async tx => {
      await pdf.safePhoto(ctx.studentId,value.resume_data.personal);
      const found = await m.StudentResume.findByPk(value.id, { transaction: tx });
      if (found) { if (found.student_id !== ctx.studentId || found.resume_name !== value.resume_name || found.language !== value.language || !sameData(found.resume_data,value.resume_data)) fail('คำขอสร้างซ้ำหรือข้อมูลเปลี่ยนแล้ว', 409); return { resume: dto(found) }; }
      const row = await m.StudentResume.create({ ...value, student_id: ctx.studentId }, { transaction: tx }); await event(ctx, 'create', row, tx); return { resume: dto(row) };
    });
  }
  async function update(ctx, id, body) {
    const value = rules.payload(body);
    let previous;
    const result = await transaction(ctx, async tx => { const row = await record(ctx, id, tx); check(row, body.version); await pdf.safePhoto(ctx.studentId,value.resume_data.personal); previous = row.resume_data.personal;
      await row.update({ ...value, version: row.version + 1 }, { transaction: tx }); await event(ctx, 'update', row, tx); return { resume: dto(row) }; });
    result.photo_cleanup=await cleanPhoto(ctx,previous);return result;
  }
  async function duplicate(ctx, id, body) {
    object(body, ['id', 'version']); uuid(body.id);
    return transaction(ctx, async tx => { const original = await record(ctx, id, tx); check(original, body.version);
      const found = await m.StudentResume.findByPk(body.id, { transaction: tx });
      if (found) { if (found.student_id !== ctx.studentId || found.language !== original.language || !sameData(found.resume_data,original.resume_data)) fail('คำขอซ้ำไม่ถูกต้อง', 409); return { resume: dto(found) }; }
      const row = await m.StudentResume.create({ id: body.id, student_id: ctx.studentId, resume_name: `${original.resume_name} (สำเนา)`.slice(0, 120), language: original.language, resume_data: original.resume_data }, { transaction: tx });
      await event(ctx, 'duplicate', row, tx); return { resume: dto(row) };
    });
  }
  async function preview(ctx, body, file) {
    await requireReady(); await owner(ctx); const value = rules.payload(body, true);
    const photo = file ? await photoValue(file) : null;
    return pdf.render(ctx.studentId, value, photo);
  }
  async function document(ctx, id, version) { await requireReady(); await owner(ctx); const row = await record(ctx, id); check(row, Number(version)); return { bytes: await pdf.render(ctx.studentId, dto(row)), name: `${row.resume_name.replace(/[\\/\r\n]/g, '_')}.pdf` }; }
  async function select(ctx, id, body) {
    object(body, ['version', 'confirmed', 'expected_file_version']); if (body.confirmed !== true) fail('กรุณายืนยันเลือก Resume สำหรับ Matching');
    if (!Object.hasOwn(body,'expected_file_version') || !(body.expected_file_version === null || typeof body.expected_file_version === 'string')) fail('กรุณาอ่านแหล่ง Resume ปัจจุบันก่อนยืนยันเลือก',409);
    const value = await get(ctx, id); check(value.resume, body.version);
    if(source.structured(value.resume.resume_data).technical_skills.reduce((sum,name)=>sum+name.length,0)>20000)fail('Technical Skills สำหรับ Matching ต้องมีข้อความรวมไม่เกิน 20,000 ตัวอักษร (ไม่จำกัดจำนวนรายการ)');
    const bytes = await pdf.render(ctx.studentId, value.resume); if (bytes.length > 10 * 1024 * 1024) fail('PDF Resume เกิน 10 MB');
    const paths = await storage.ensureStudentStorage(ctx.studentId), newPath = path.join(paths.resume, `${randomUUID()}.pdf`), stored = storage.toStorageRelativePath(newPath);
    let committed = false, previousPath, previousPhoto;
    await fs.writeFile(newPath, bytes, { flag: 'wx' });
    try {
      const result = await transaction(ctx, async tx => {
        const row = await record(ctx, id, tx); check(row, body.version);
        const existing = await m.StudentFile.findOne({ where: { student_id: ctx.studentId, file_type: 'resume' }, transaction: tx, lock: tx.LOCK.UPDATE });
        if ((publicResume(existing)?.version || null) !== body.expected_file_version) fail('แหล่ง Resume เปลี่ยนระหว่างยืนยัน กรุณาโหลดใหม่',409);
        if (existing && m.StudentFile.rawAttributes.supersedes_file_id && await m.StudentFile.count({where:{supersedes_file_id:existing.id},transaction:tx})) fail('ไฟล์ Resume เดิมมีเอกสารอ้างอิง จึงยังแทนไม่ได้',409);
        if (row.is_matching && row.selected_version === row.version && existing?.id === row.selected_file_id && existing.storage_path === row.selected_storage_path) return { resume: dto(row), unchanged: true };
        const old = await source.active(m, ctx.studentId, tx); previousPhoto = old?.selected_data?.resume_data?.personal;
        await source.release(m, ctx.studentId, tx);
        const metadata = { original_name: `${row.resume_name.replace(/[\\/\r\n]/g, '_')}.pdf`, storage_path: stored, mime_type: 'application/pdf', file_size: bytes.length,
          extracted_text: source.text(row.resume_data).slice(0, 20000), extraction_status: 'ready', extraction_method: null, extracted_at: new Date() };
        previousPath = existing?.storage_path;
        const file = existing ? await existing.update(metadata, { transaction: tx }) : await m.StudentFile.create({ student_id: ctx.studentId, file_type: 'resume', ...metadata }, { transaction: tx });
        await row.update({ is_matching: true, selected_version: row.version, selected_data: dto(row), selected_file_id: file.id, selected_storage_path: stored, selected_at: new Date() }, { transaction: tx });
        await event(ctx, 'select', row, tx); return { resume: dto(row) };
      }, 'student-resumes.select');
      committed = !result.unchanged;
      result.storage_cleanup=previousPath && !(await files.cleanup(ctx.studentId,previousPath).catch(()=>false))?'pending':'complete';
      if (previousPhoto) await cleanPhoto(ctx, previousPhoto);
      return result;
    } finally {
      // A lost commit acknowledgement must never remove a PDF already referenced by metadata.
      if (!committed) await files.cleanup(ctx.studentId, stored).catch(() => false);
    }
  }
  async function remove(ctx, id, body) {
    object(body, ['version', 'confirmed', 'expected_selected_version']); if (body.confirmed !== true) fail('กรุณายืนยันลบ Resume');
    const { resume: snapshot } = await get(ctx, id); check(snapshot, body.version);
    const checkSelection = value => { if (!Object.hasOwn(body,'expected_selected_version') || body.expected_selected_version !== (value.is_matching ? value.selected_version : null)) fail('สถานะใช้ Matching เปลี่ยนแล้ว กรุณาโหลดใหม่และยืนยันอีกครั้ง',409); };
    checkSelection(snapshot);
    const row = await record(ctx, id);
    if (row.is_matching) {
      const file = await m.StudentFile.findOne({ where: { id: row.selected_file_id, student_id: ctx.studentId, storage_path: row.selected_storage_path } });
      if (!file) fail('แหล่ง Resume เปลี่ยนแล้ว กรุณาโหลดใหม่', 409);
      const result = await files.remove(ctx.studentId, {id:file.id,version:publicResume(file).version}, { beforeDelete: async tx => {
        await owner(ctx, tx, 'student-resumes.delete'); const current = await record(ctx, id, tx); check(current, body.version); checkSelection(current);
        if (!current.is_matching || current.selected_storage_path !== file.storage_path) fail('แหล่ง Matching เปลี่ยนแล้ว กรุณาโหลดใหม่', 409);
        await event(ctx, 'delete', current, tx); await current.destroy({ transaction: tx });
      } });
      const photos=await Promise.all([cleanPhoto(ctx,snapshot.resume_data.personal),cleanPhoto(ctx,row.selected_data?.resume_data?.personal)]);
      return { deleted: true, storage_cleanup: result.storage_cleanup,photo_cleanup:photos.includes('pending')?'pending':'complete' };
    }
    await transaction(ctx, async tx => { const current = await record(ctx, id, tx); check(current, body.version); checkSelection(current); if (current.is_matching) fail('Resume ถูกเลือกใช้แล้ว กรุณาโหลดใหม่ก่อนลบ', 409); await event(ctx, 'delete', current, tx); await current.destroy({ transaction: tx }); }, 'student-resumes.delete');
    const photo_cleanup=await cleanPhoto(ctx,snapshot.resume_data.personal);return { deleted: true,photo_cleanup };
  }
  async function photoValue(file) {
    if (!file || file.size > 5 * 1024 * 1024) fail('แนบรูป PNG/JPEG ไม่เกิน 5 MB');
    const ext = file.mimetype === 'image/png' ? 'png' : file.mimetype === 'image/jpeg' ? 'jpg' : null;
    if (!ext) fail('รองรับ PNG/JPEG เท่านั้น');
    if (ext === 'png' && (file.buffer.length < 24 || file.buffer.readUInt32BE(16) * file.buffer.readUInt32BE(20) > 12000000)) fail('รูปมีขนาดพิกเซลเกินที่รองรับ');
    let image;
    try { const probe = await require('pdf-lib').PDFDocument.create(); image = await (ext === 'png' ? probe.embedPng(file.buffer) : probe.embedJpg(file.buffer)); }
    catch { fail('ไฟล์รูปถ่าย PNG/JPEG ไม่ถูกต้อง'); }
    if (image.width * image.height > 12000000) fail('รูปมีขนาดพิกเซลเกินที่รองรับ');
    return { bytes: file.buffer, ext };
  }
  async function photo(ctx, id, version, file) {
    const { resume: snapshot } = await get(ctx, id); check(snapshot, Number(version));
    const { ext } = await photoValue(file);
    const key = randomUUID(); await storage.ensureStudentStorage(ctx.studentId); const target = pdf.photoPath(ctx.studentId, key, ext); await fs.writeFile(target, file.buffer, { flag: 'wx' });
    try { return await update(ctx, id, { resume_data: { ...snapshot.resume_data, personal: { ...snapshot.resume_data.personal, photo_id: key, photo_ext: ext } }, version: snapshot.version, resume_name: snapshot.resume_name, language: snapshot.language }); }
    catch (error) { await cleanPhoto(ctx, { photo_id: key, photo_ext: ext }); throw error; }
  }
  async function photoBytes(ctx, personal) { await requireReady(); await owner(ctx); const value = await pdf.safePhoto(ctx.studentId, personal); if (!value) fail('ไม่มีรูปถ่าย', 404); return value; }
  async function autofill(ctx) {
    await requireReady(); await owner(ctx);
    const [s, p, addresses, education, skills, training] = await Promise.all([
      m.Student.findByPk(ctx.studentId, { attributes: ['first_name', 'last_name', 'email', 'major', 'faculty', 'department', 'year_level', 'gpa', 'profile_image'] }),
      m.StudentProfile.findOne({ where: { student_id: ctx.studentId }, attributes: ['english_first_name', 'english_last_name', 'current_phone', 'current_address', 'related_skills', 'special_abilities'] }),
      m.StudentAddress.findAll({ where: { student_id: ctx.studentId, address_type: 'current' }, attributes: ['house_no', 'moo', 'road', 'subdistrict', 'district', 'province', 'postal_code'] }),
      m.StudentEducationRecord.findAll({ where: { student_id: ctx.studentId }, attributes: ['institution_name', 'qualification', 'major', 'education_level', 'education_status', 'graduation_year', 'gpa'], order: [['display_order', 'ASC'], ['id', 'ASC']] }),
      m.StudentSkill.findAll({ where: { student_id: ctx.studentId }, attributes: ['skill_name', 'category', 'proficiency', 'display_order'], order: [['display_order', 'ASC'], ['id', 'ASC']] }),
      m.StudentTrainingRecord.findAll({ where: { student_id: ctx.studentId }, attributes: ['course_name', 'institution', 'qualification', 'period_text'], order: [['display_order', 'ASC'], ['id', 'ASC']] }),
    ]);
    const address = addresses[0];
    return { resume_data: rules.data({ personal: { first_name: s.first_name, last_name: s.last_name, english_first_name: p?.english_first_name, english_last_name: p?.english_last_name },
      contact: { email: s.email, phone: p?.current_phone, address: address ? ['house_no', 'moo', 'road', 'subdistrict', 'district', 'province', 'postal_code'].map(key => address[key]).filter(Boolean).join(' ') : p?.current_address },
      current_gpa: s.gpa == null ? '' : String(s.gpa),
      education: education.map(row => Object.fromEntries(['institution_name', 'qualification', 'major', 'education_level', 'education_status', 'graduation_year', 'gpa'].map(key => [key, row[key] == null ? '' : String(row[key])]))),
      technical_skills: skills.filter(row => row.category === 'computer').map(row => row.skill_name).filter(Boolean), language_skills: skills.filter(row => row.category === 'language').map(row => row.skill_name).filter(Boolean) }),
      training: training.map(row => row.get({ plain: true })), related_skills: p?.related_skills || '', special_abilities: p?.special_abilities || '',
      skill_options:skills.map(row=>row.get({plain:true})),
      profile_photo_available: !!s.profile_image, source_context: { major: s.major, faculty: s.faculty, department: s.department, year_level: s.year_level } };
  }
  return { list, get, create, update, duplicate, preview, document, select, remove, photo, photoBytes, autofill };
}
module.exports = { createResumeBuilderService };
