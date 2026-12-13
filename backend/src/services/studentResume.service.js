const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { Op } = require('sequelize');
const storage = require('../config/storage');
const { object, uuid, WorkflowError } = require('../validators/roleWorkflow.validator');
const builder = require('./resumeBuilderSource.service');
const ATTRIBUTES = ['id','student_id','original_name','storage_path','mime_type','file_size','extraction_status','extraction_method','extracted_at','createdAt','updatedAt'];
function publicResume(row) {
  if (!row) return null;
  return { id:row.id, original_name:row.original_name, mime_type:row.mime_type, file_size:Number(row.file_size),
    updated_at:row.updatedAt, extraction_status:row.extraction_status, extraction_method:row.extraction_method, extracted_at:row.extracted_at,
    version:createHash('sha256').update(JSON.stringify([row.id,row.storage_path,row.updatedAt,row.extraction_status])).digest('hex') };
}
async function ownedPath(studentId, stored, allowMissing = false) {
  const resolved=storage.resolveStoragePath(stored), directory=storage.getStudentStoragePaths(studentId).resume;
  if(path.dirname(resolved)!==directory || !/^(?:\.delete-)?[a-f0-9-]{36}\.pdf$/i.test(path.basename(resolved))) throw new WorkflowError('ไม่พบไฟล์ Resume',404);
  try {
    const [real,root]=await Promise.all([fs.realpath(resolved),fs.realpath(storage.STORAGE_ROOT)]);
    if(path.relative(root,real)!==path.relative(storage.STORAGE_ROOT,resolved) || !(await fs.lstat(resolved)).isFile()) throw new WorkflowError('ตำแหน่งไฟล์ Resume ไม่ถูกต้อง',404);
  } catch(error){if(!(allowMissing && error.code==='ENOENT'))throw error;}
  return resolved;
}
function createStudentResumeService(m) {
  const current=(studentId,transaction,lock=false)=>m.StudentFile.findOne({where:{student_id:studentId,file_type:'resume'},attributes:ATTRIBUTES,transaction,...(lock?{lock:transaction.LOCK.UPDATE}:{})});
  const pendingPath=(studentId,id)=>storage.toStorageRelativePath(path.join(storage.getStudentStoragePaths(studentId).resume,`.delete-${id}.pdf`));
  async function shared(stored,id,transaction){
    return await m.StudentFile.count({where:{storage_path:stored,...(id?{id:{[Op.ne]:id}}:{})},transaction})
      + await m.Student.count({where:{profile_image:stored},transaction});
  }
  async function cleanup(studentId,stored){
    const absolute=await ownedPath(studentId,stored,true);
    if(await shared(stored)) return false;
    try{await fs.unlink(absolute);}catch(error){if(error.code!=='ENOENT')throw error;}
    return true;
  }
  async function pending(studentId){
    let entries;
    try{entries=await fs.readdir(storage.getStudentStoragePaths(studentId).resume,{withFileTypes:true});}
    catch(error){if(error.code==='ENOENT')return [];throw error;}
    return entries.filter(entry=>entry.isFile() && /^\.delete-[a-f0-9-]{36}\.pdf$/i.test(entry.name)).map(entry=>({id:entry.name.slice(8,-4)}));
  }
  async function get(studentId){
    const row=await current(studentId),resume=publicResume(row);
    if(resume){
      try{resume.uploaded_at=(await fs.stat(await ownedPath(studentId,row.storage_path))).mtime;resume.file_available=true;}
      catch(error){if(error.code!=='ENOENT' && error.status!==404)throw error;resume.uploaded_at=null;resume.file_available=false;}
    }
    const chosen=await builder.active(m,studentId);
    return {resume,cleanup_pending:await pending(studentId),active_source:chosen && row?.id===chosen.selected_file_id && row.storage_path===chosen.selected_storage_path
      ? {kind:'builder',id:chosen.id,revision:chosen.selected_version,name:chosen.selected_data.resume_name,token:builder.token(chosen)} : {kind:resume?'upload':'profile'}};
  }
  async function file(studentId,id,version){
    const row=await current(studentId);
    if(!row || row.id!==uuid(id))throw new WorkflowError('ไม่พบ Resume ปัจจุบัน',404);
    if(version!==publicResume(row).version)throw new WorkflowError('Resume เปลี่ยนแล้ว กรุณาโหลดข้อมูลล่าสุด',409);
    return {path:await ownedPath(studentId,row.storage_path),name:row.original_name};
  }
  async function remove(studentId,input,{beforeDelete}={}){
    object(input,['id','version']);uuid(input.id);
    let staged=null;
    const tombstone=pendingPath(studentId,input.id);
    try{
      await m.sequelize.transaction({isolationLevel:'READ COMMITTED'},async transaction=>{
        await m.sequelize.query("SET LOCAL lock_timeout='5s'",{transaction});
        const owner=await m.Student.findByPk(studentId,{attributes:['id'],transaction,lock:transaction.LOCK.UPDATE});
        if(!owner)throw new WorkflowError('ไม่พบข้อมูลนักศึกษา',404);
        const row=await current(studentId,transaction,true);
        if(!row || row.id!==input.id){
          // A retry may finish old byte cleanup without touching a replacement.
          try{await fs.stat(await ownedPath(studentId,tombstone));}
          catch(error){if(row || error.code!=='ENOENT')throw new WorkflowError('Resume เปลี่ยนแล้ว กรุณาโหลดข้อมูลล่าสุด',409);}
          return;
        }
        if(typeof input.version!=='string' || input.version!==publicResume(row).version)throw new WorkflowError('Resume เปลี่ยนแล้ว กรุณาโหลดข้อมูลล่าสุดก่อนลบ',409);
        if(beforeDelete)await beforeDelete(transaction,row);
        await builder.release(m,studentId,transaction);
        if(await shared(row.storage_path,row.id,transaction))throw new WorkflowError('ไฟล์นี้ยังมีข้อมูลอื่นอ้างอิง จึงยังลบไม่ได้',409);
        if(m.StudentFile.rawAttributes.supersedes_file_id && await m.StudentFile.count({where:{supersedes_file_id:row.id},transaction}))throw new WorkflowError('Resume นี้มีประวัติเอกสารอ้างอิง จึงยังลบไม่ได้',409);
        // FK constraints protect all metadata references before moving any bytes.
        await row.destroy({transaction});
        const original=await ownedPath(studentId,row.storage_path,true), target=await ownedPath(studentId,tombstone,true);
        try{
          await fs.lstat(original);
          try{await fs.lstat(target);throw new WorkflowError('มีการลบไฟล์เดิมค้างอยู่ กรุณาโหลดใหม่',409);}catch(error){if(error.code!=='ENOENT')throw error;}
          await fs.rename(original,target);staged={original,target,stored:row.storage_path};
        }catch(error){if(error.code!=='ENOENT')throw error;}
      });
    }catch(error){
      // A reversible move keeps bytes recoverable if metadata deletion rolls back.
      if(staged){try{if(await m.StudentFile.count({where:{storage_path:staged.stored},useMaster:true}))await fs.rename(staged.target,staged.original);}catch{/* Retain the owner-scoped pending file for retry; never discard on uncertain commit. */}}
      throw error;
    }
    let cleaned=false;
    try{cleaned=await cleanup(studentId,tombstone);}catch{/* GET exposes this owner-scoped pending file for a retry after storage recovers. */}
    return {...await get(studentId),deleted:true,storage_cleanup:cleaned?'complete':'pending'};
  }
  return {get,file,remove,cleanup};
}
module.exports={createStudentResumeService,publicResume,ownedPath};
