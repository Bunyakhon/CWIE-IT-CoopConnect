const { createHash } = require('node:crypto');
const { createF05DeletionLifecycle } = require('./f05DeletionLifecycle');
const { WorkflowError, uuid, object, text } = require('../validators/roleWorkflow.validator');
const { mutationAccess } = require('./f05MutationAccess');
const { hasPermission } = require('./permissionPolicy');
const { createAuditService } = require('./audit.service');
const ACTIONS = Object.freeze({ company_delete:'COMPANY_DELETE', job_delete:'JOB_POSTING_DELETE', job_withdraw:'JOB_POSTING_WITHDRAW' });
function jobDeleteStateReason(row) {
  return row.archived_at ? 'ประกาศนี้ถูกนำออกจากรายการแล้ว' : null;
}
function mutationPayload(input) {
  object(input, ['confirmed','version','reason','request_id']);
  if (input.confirmed !== true || typeof input.version !== 'string' || !/^[a-f0-9]{64}$/.test(input.version)) throw new WorkflowError('กรุณาเปิดข้อมูลล่าสุดและยืนยันการดำเนินการ');
  const reason = text(input.reason,'เหตุผล',2000);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(reason)) throw new WorkflowError('เหตุผลมีอักขระที่ไม่รองรับ');
  return { ...input, reason, request_id:uuid(input.request_id,'request_id') };
}
function createF05MutationService(m) {
  const audit = createAuditService(m);
  const deletionLifecycle = createF05DeletionLifecycle(m);
  const type = kind => kind === 'company' ? 'company' : 'job_posting';
  async function version(row, kind, transaction, deletion) {
    const metadata = kind === 'job' ? await m.JobPostingWorkMode.findAll({ where:{job_posting_id:row.id}, attributes:['mode'], order:[['mode','ASC']], raw:true, transaction }) : [];
    return createHash('sha256').update(JSON.stringify([row.get({plain:true}),metadata,deletion?.impact,deletion?.stamp])).digest('hex');
  }
  async function plan(context, kind, id) {
    uuid(id);
    return m.sequelize.transaction({ isolationLevel:'READ COMMITTED' }, async transaction => {
      const access = await mutationAccess(m,context,transaction);
      const row = await (kind === 'company' ? m.Company : m.JobPosting).findByPk(id,{transaction});
      if (!row || row.archived_at) throw new WorkflowError('ไม่พบข้อมูล',404);
      const deletionPermission = kind === 'company' ? 'companies.delete' : 'job-postings.delete';
      const permitted = hasPermission(access.permissions, deletionPermission), withdrawal = kind === 'job' && hasPermission(access.permissions, 'job-postings.withdraw');
      const deletion = access.ready ? await deletionLifecycle.inspect(kind,row,transaction) : null;
      const reason = !access.ready ? access.reason : !permitted
        ? `บัญชีนี้ยังไม่ได้รับสิทธิ์${kind === 'company' ? 'ลบสถานประกอบการ' : 'ลบประกาศรับสมัคร'} กรุณาติดต่อผู้ดูแลระบบ` : null;
      return { version:await version(row,kind,transaction,deletion), schema_ready:access.ready,
        delete:{permitted,eligible:permitted && access.ready,reason,impact:deletion?.impact},
        withdraw:{permitted:withdrawal,eligible:withdrawal && access.ready && row.status === 'published',reason:!access.ready ? access.reason : !withdrawal ? 'บัญชีนี้ยังไม่ได้รับสิทธิ์ถอนประกาศรับสมัคร กรุณาติดต่อผู้ดูแลระบบ' : row.status !== 'published' ? 'ถอนประกาศได้เฉพาะรายการที่เผยแพร่อยู่' : null} };
    });
  }
  async function mutate(context, kind, id, operation, input) {
    uuid(id); const payload = mutationPayload(input);
    if (!['delete','withdraw'].includes(operation) || (kind !== 'job' && operation !== 'delete')) throw new WorkflowError('การดำเนินการไม่รองรับ');
    const permission = kind === 'company' ? 'companies.delete' : `job-postings.${operation}`;
    const action = ACTIONS[`${kind}_${operation}`];
    return m.sequelize.transaction({ isolationLevel:'READ COMMITTED' }, async transaction => {
      await m.sequelize.query("SET LOCAL lock_timeout='5s'",{transaction});
      const access = await mutationAccess(m,context,transaction,{permission,write:true});
      async function replay() {
        const existing = await m.F05MutationAudit.findOne({where:{request_id:payload.request_id},transaction});
        if (!existing) return null;
        const actorField = context.role === 'super_admin' ? 'super_admin_id' : 'department_staff_id';
        if (existing[actorField] !== access.actor.id || existing.target_id !== id || existing.action !== action || existing.reason !== payload.reason || existing.before_snapshot.version !== payload.version) throw new WorkflowError('รหัสคำขอนี้ถูกใช้กับการดำเนินการอื่นแล้ว',409);
        return { id, action, replayed:true, ...existing.after_snapshot };
      }
      const prior = await replay(); if (prior) return prior;
      const candidate = kind === 'job' ? await m.JobPosting.findByPk(id,{attributes:['company_id'],transaction}) : null;
      if (kind === 'job' && !candidate) { const previous = await replay(); if (previous) return previous; throw new WorkflowError('ไม่พบประกาศ',404); }
      // Company owner workflows also lock Company before Job. FOR UPDATE blocks
      // FK KEY SHARE reference creation; READ COMMITTED rechecks after waiting.
      const company = await m.Company.findByPk(kind === 'company' ? id : candidate.company_id,{transaction,lock:transaction.LOCK.UPDATE});
      const row = kind === 'company' ? company : await m.JobPosting.findByPk(id,{transaction,lock:transaction.LOCK.UPDATE});
      const duplicate = await replay(); if (duplicate) return duplicate;
      if (!row || !company || row.archived_at || company.archived_at || (kind === 'job' && row.company_id !== company.id)) throw new WorkflowError('ข้อมูลเปลี่ยนหรือถูกลบแล้ว กรุณาโหลดใหม่',409);
      const deletion = await deletionLifecycle.inspect(kind,row,transaction,true);
      const current = await version(row,kind,transaction,deletion);
      if (payload.version !== current) throw new WorkflowError('ข้อมูลเปลี่ยนแล้ว กรุณาปิดหน้าต่างและเปิดข้อมูลล่าสุดก่อนยืนยัน',409);
      const before = { version:current, impact:deletion.impact, affected_jobs:deletion.jobs.map(job=>({id:job.id,title:job.title,status:job.status})), company_id:kind === 'company' ? id : row.company_id,
        ...(kind === 'job' ? {submission_id:row.submission_id,status:row.status,published_at:row.published_at,reviewed_at:row.reviewed_at,withdrawn_at:row.withdrawn_at} : {}) };
      const resourceName = kind === 'company' ? row.name : row.title;
      let after;
      if (operation === 'delete') {
        after = await deletionLifecycle.execute(kind,row,deletion,transaction);
      } else {
        if (row.status !== 'published') throw new WorkflowError('ประกาศนี้ไม่ได้เผยแพร่อยู่หรือถูกถอนแล้ว กรุณาโหลดข้อมูลล่าสุด',409);
        const withdrawn_at = new Date();
        await row.update({status:'withdrawn',withdrawn_at},{transaction}); after = {status:'withdrawn',withdrawn_at};
      }
      await audit.write('f05', { actor:{id:access.actor.id,role:context.role}, action,
        resource:{type:type(kind),id,name:resourceName}, before, after,
        reason:payload.reason,requestId:payload.request_id }, transaction);
      if(context.role==='super_admin')await audit.write('admin',{actor:{id:access.actor.id,role:context.role},
        action:kind==='company'?'companies.delete':`job-postings.${operation}`,resource:{type:type(kind),id},
        changes:{before,after,reason:payload.reason,request_id:payload.request_id}},transaction);
      await mutationAccess(m,context,transaction,{permission,write:true});
      return {id,action,replayed:false,...after};
    });
  }
  return { plan, deleteCompany:(c,id,b)=>mutate(c,'company',id,'delete',b), deleteJob:(c,id,b)=>mutate(c,'job',id,'delete',b), withdrawJob:(c,id,b)=>mutate(c,'job',id,'withdraw',b) };
}
module.exports = { createF05MutationService, mutationPayload, jobDeleteStateReason };
