const { QueryTypes } = require('sequelize');
const { WorkflowError } = require('../validators/roleWorkflow.validator');
const fs = require('node:fs/promises');
const storage = require('../config/storage');
const photos = require('./resumeBuilderPdf.service');
const caches = new WeakMap();
async function ready(m) {
  const cached = caches.get(m.sequelize);
  if (cached?.expires > Date.now()) return cached.value;
  const [row] = await m.sequelize.query("SELECT to_regclass('public.student_resumes') IS NOT NULL AS ready", { type: QueryTypes.SELECT });
  caches.set(m.sequelize, { value: row.ready, expires: Date.now() + 5000 });
  return row.ready;
}
const cleared = { is_matching: false, selected_data: null, selected_version: null, selected_file_id: null, selected_storage_path: null, selected_at: null };
async function active(m, studentId, transaction) {
  if (!(await ready(m))) return null;
  return m.StudentResume.findOne({ where: { student_id: studentId, is_matching: true }, transaction });
}
const token = row => `${row.id}:${row.selected_version}`;
async function release(m, studentId, transaction, expected, requireConfirmation = false) {
  const row = await active(m, studentId, transaction);
  if (!row) { if (expected) throw new WorkflowError('แหล่ง Resume เปลี่ยนแล้ว กรุณาโหลดใหม่', 409); return; }
  if (requireConfirmation && expected !== token(row)) throw new WorkflowError('กรุณายืนยันเปลี่ยน Resume Builder ที่ใช้ Matching จากข้อมูลล่าสุด', 409);
  const previousPhoto=row.selected_data?.resume_data?.personal;
  await row.update(cleared, { transaction });
  if(previousPhoto?.photo_id && transaction) transaction.afterCommit(()=>{setImmediate(()=>cleanupPhoto(m,studentId,previousPhoto).catch(()=>{}));});
}
async function cleanupPhoto(m,studentId,personal) {
  if(!personal?.photo_id)return 'none';
  try{return await m.sequelize.transaction(async transaction=>{
    await m.sequelize.query("SET LOCAL lock_timeout='5s'",{transaction});
    await m.Student.findByPk(studentId,{attributes:['id'],transaction,lock:transaction.LOCK.UPDATE});
    const rows=await m.StudentResume.findAll({where:{student_id:studentId},attributes:['resume_data','selected_data'],transaction});
    const used=rows.some(row=>row.resume_data.personal?.photo_id===personal.photo_id || row.selected_data?.resume_data?.personal?.photo_id===personal.photo_id);
    const file=photos.photoPath(studentId,personal.photo_id,personal.photo_ext),stored=storage.toStorageRelativePath(file);
    if(used || await m.StudentFile.count({where:{storage_path:stored},transaction}) || await m.Student.count({where:{profile_image:stored},transaction}))return 'retained_shared';
    try{await fs.lstat(file);}catch(error){if(error.code==='ENOENT')return 'complete';throw error;}
    await photos.safePhoto(studentId,personal);await fs.unlink(file);return 'complete';
  });}catch{return 'pending';}
}
function structured(data) {
  return { technical_skills: data.technical_skills || [], job_title: data.personal?.job_title || '',
    about_me: [data.about?.introduction, data.about?.goals].filter(Boolean).join('\n') };
}
function text(data) {
  const value = structured(data);
  return `Technical Skills:\n${value.technical_skills.join('\n')}\nDesired Position:\n${value.job_title}\nAbout Me:\n${value.about_me}`;
}
module.exports = { ready, active, release, cleared, token, structured, text, cleanupPhoto };
