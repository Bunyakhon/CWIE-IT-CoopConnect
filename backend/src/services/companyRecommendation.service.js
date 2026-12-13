const { randomUUID } = require('node:crypto');
const { QueryTypes } = require('sequelize');
const { object, uuid, decisionPayload } = require('../validators/roleWorkflow.validator');
const { studentOwner, currentPlacement, fail } = require('./studentPlacementAccess');
const { requireSchema, schemaReady } = require('./placementCandidateSchema');
const { authorizeWorkspace } = require('./coopWorkspaceAccess');
const {recommendationReason}=require('../validators/recommendationReason');
const VALUES = ['recommended','not_recommended','unsure'];
const POLICY = Object.freeze({owner_write_approved:true,edit_approved:true,aggregate_approved:true,reasons_approved:true,reason_required:true,reason_max_length:2000,one_per_placement:true,minimum_distinct_students:5,policy_kind:'development'});
const OWNER_FIELDS='recommendation,reason,version,publication_consent,moderation_status,created_at,updated_at';
function moderatorRole(context){if(!['department_staff','super_admin'].includes(context?.role))fail(403,'MODERATION_FORBIDDEN','ไม่มีสิทธิ์ตรวจความคิดเห็น');}
function recommendationPayload(body) {
  object(body,['request_id','recommendation','reason','version','publication_consent']); uuid(body.request_id,'request_id');
  if(!VALUES.includes(body.recommendation))fail(400,'RECOMMENDATION_VALUE_INVALID','กรุณาเลือกแนะนำ ไม่แนะนำ หรือไม่แน่ใจ');
  const reason=recommendationReason(body.reason);
  if(!Number.isInteger(body.version)||body.version<0||body.version>=2147483647)fail(400,'RECOMMENDATION_VERSION_REQUIRED','กรุณาโหลดความคิดเห็นล่าสุดก่อนบันทึก');
  if(typeof body.publication_consent!=='boolean')fail(400,'RECOMMENDATION_CONSENT_REQUIRED','กรุณาระบุความยินยอมเผยแพร่');
  return {...body,reason};
}
function bangkokDate(now=new Date()){const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);return ['year','month','day'].map(k=>parts.find(p=>p.type===k).value).join('-');}
function experienceCandidate(p,now=new Date()) {const today=bangkokDate(now);return !!p?.company_id&&p.status==='in_progress'&&!!p.started_at&&new Date(p.started_at)<=now&&!!p.work_start_date&&p.work_start_date<=today&&!!p.work_end_date&&p.work_end_date>=today;}
// This predicate is shared by all public counts, comments and internal published
// projections. Snapshot identity is never updated from the request on read.
const PUBLIC_SET=`SELECT n.id,n.recommendation,n.reason,n.version,n.updated_at,r.student_id FROM public.company_recommendations n
 JOIN public.coop_requests r ON r.id=n.coop_request_id JOIN public.students s ON s.id=r.student_id
 WHERE n.company_id=$company::uuid AND r.company_id=n.company_id AND s.track='co_op'
 AND n.publication_consent AND n.moderation_status='approved' AND n.approved_version=n.version
 AND n.consented_at IS NOT NULL AND n.moderated_at IS NOT NULL
 AND r.status='in_progress' AND r.started_at IS NOT NULL AND r.started_at<=CURRENT_TIMESTAMP
 AND r.work_start_date <= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Bangkok')::date
 AND NOT EXISTS(SELECT 1 FROM public.admin_account_controls a WHERE a.actor_type='student' AND a.actor_id=s.id AND NOT a.enabled)
 AND EXISTS(SELECT 1 FROM public.company_recommendation_reviews v WHERE v.recommendation_id=n.id AND v.revision=n.version AND v.decision='approve')`;
function publicSummary(row) {
  if(Number(row.distinct_student_count)<5)return {state:'insufficient_sample',message:'ยังมีความคิดเห็นไม่เพียงพอสำหรับการแสดงผล'};
  const result={state:'published'};
  for(const key of ['total_count','distinct_student_count','recommended_count','not_recommended_count','unsure_count'])result[key]=Number(row[key]);
  for(const key of VALUES)result[key+'_percentage']=result.total_count?result[key+'_count']/result.total_count*100:null;
  return result;
}
function createCompanyRecommendationService(m) {
  const select=(sql,bind={},transaction)=>m.sequelize.query(sql,{bind,transaction,type:QueryTypes.SELECT});
  async function read(claims) {
    await studentOwner(m,claims);await requireSchema(m,'recommendation');
    const result=await m.sequelize.transaction({isolationLevel:'REPEATABLE READ',readOnly:true},async tx=>{
      await m.sequelize.query('SET TRANSACTION READ ONLY',{transaction:tx}); await studentOwner(m,claims,tx);
      const context=await currentPlacement(m,claims.id,tx);
      const [row]=context.placement?await select(`SELECT ${OWNER_FIELDS},company_id FROM public.company_recommendations WHERE coop_request_id=$id`,{id:context.placement.id},tx):[];
      const identityValid=!row||row.company_id===context.placement.company_id;
      const recommendation=row?Object.fromEntries(OWNER_FIELDS.split(',').map(k=>[k,row[k]])):null;
      return {...context,recommendation,version:row?.version||0,policy:POLICY,experience_candidate:experienceCandidate(context.placement),
        can_save:identityValid&&experienceCandidate(context.placement),can_withdraw:!!row?.publication_consent,
        message:context.message||(!identityValid?'บริษัทของรอบฝึกงานเปลี่ยนแล้ว ไม่ย้ายความคิดเห็นไปบริษัทอื่น':!experienceCandidate(context.placement)?'บันทึกหรือแก้ไขได้เมื่อเริ่มปฏิบัติงานและยังอยู่ในช่วงฝึกงาน':'บันทึกเป็นส่วนตัวได้ การเผยแพร่ต้องได้รับความยินยอมและผ่านการตรวจข้อความ')};
    });await studentOwner(m,claims);return result;
  }
  async function save(claims,body) {
    await studentOwner(m,claims);await requireSchema(m,'recommendation');const values=recommendationPayload(body);
    await m.sequelize.transaction(async tx=>{
      await m.sequelize.query("SET LOCAL lock_timeout='5s'",{transaction:tx});await studentOwner(m,claims,tx,true);
      const context=await currentPlacement(m,claims.id,tx,true),p=context.placement;
      if(!experienceCandidate(p))fail(403,'RECOMMENDATION_EXPERIENCE_REQUIRED','ต้องเริ่มปฏิบัติงานและอยู่ในช่วงเวลาฝึกงานที่เข้าเงื่อนไข');
      if(values.request_id!==p.id)fail(409,'RECOMMENDATION_PLACEMENT_CHANGED','รอบฝึกงานเปลี่ยนแล้ว กรุณาเปิดข้อมูลรอบล่าสุด');
      const [row]=await select('SELECT * FROM public.company_recommendations WHERE coop_request_id=$id FOR UPDATE',{id:p.id},tx);
      if(row&&row.company_id!==p.company_id)fail(409,'RECOMMENDATION_COMPANY_CHANGED','บริษัทของรอบฝึกงานไม่ตรงกับความคิดเห็นเดิม ไม่สามารถย้ายความคิดเห็นไปบริษัทอื่น');
      if((row?.version||0)!==values.version)fail(409,'RECOMMENDATION_CONFLICT','ความคิดเห็นเปลี่ยนแล้ว ร่างยังอยู่ กรุณาเปิดข้อมูลล่าสุดก่อนบันทึก');
      const next={choice:values.recommendation,reason:values.reason,consent:values.publication_consent,status:values.publication_consent?'pending_review':'private'};
      if(!row)await select(`INSERT INTO public.company_recommendations(id,coop_request_id,company_id,recommendation,reason,publication_consent,consented_at,moderation_status)
        VALUES($id,$request,$company,$choice,$reason,$consent,CASE WHEN $consent THEN CURRENT_TIMESTAMP ELSE NULL END,$status) RETURNING id`,{...next,id:randomUUID(),request:p.id,company:p.company_id},tx);
      else if(row.recommendation!==next.choice||row.reason!==next.reason||row.publication_consent!==next.consent)await select(`UPDATE public.company_recommendations SET recommendation=$choice,reason=$reason,publication_consent=$consent,
        consented_at=CASE WHEN $consent THEN COALESCE(consented_at,CURRENT_TIMESTAMP) ELSE NULL END,moderation_status=$status,approved_version=NULL,moderated_at=NULL,version=version+1,updated_at=CURRENT_TIMESTAMP WHERE id=$id RETURNING id`,{...next,id:row.id},tx);
      await studentOwner(m,claims,tx);
    });return read(claims);
  }
  async function withdraw(claims,body) {
    object(body,['request_id','version']);uuid(body.request_id);
    if(!Number.isInteger(body.version)||body.version<1||body.version>=2147483647)fail(400,'RECOMMENDATION_VERSION_REQUIRED','กรุณาเปิดข้อมูลล่าสุด');
    await studentOwner(m,claims);await requireSchema(m,'recommendation');
    await m.sequelize.transaction(async tx=>{
      await m.sequelize.query("SET LOCAL lock_timeout='5s'",{transaction:tx});await studentOwner(m,claims,tx,true);
      const request=await m.CoopRequest.findOne({where:{id:body.request_id,student_id:claims.id},attributes:['id'],transaction:tx,lock:tx.LOCK.UPDATE});
      if(!request)fail(404,'RECOMMENDATION_NOT_FOUND','ไม่พบความคิดเห็นของคุณ');
      const [row]=await select('SELECT id,version,publication_consent FROM public.company_recommendations WHERE coop_request_id=$id FOR UPDATE',{id:request.id},tx);
      if(!row)fail(404,'RECOMMENDATION_NOT_FOUND','ไม่พบความคิดเห็นของคุณ');
      if(row.version!==body.version)fail(409,'RECOMMENDATION_CONFLICT','ความคิดเห็นเปลี่ยนแล้ว กรุณาเปิดข้อมูลล่าสุด');
      if(row.publication_consent)await select("UPDATE public.company_recommendations SET publication_consent=false,consented_at=NULL,moderation_status='private',approved_version=NULL,moderated_at=NULL,version=version+1,updated_at=CURRENT_TIMESTAMP WHERE id=$id RETURNING id",{id:row.id},tx);
      await studentOwner(m,claims,tx);
    });return {withdrawn:true,message:'ถอนความยินยอมและยุติการเผยแพร่แล้ว'};
  }
  async function published(companyId,query={},summaryOnly=false) {
    uuid(companyId);object(query,summaryOnly?[]:['page','recommendation'],{empty:true});
    if(query.page!==undefined&&(typeof query.page!=='string'||!/^[1-9]\d{0,5}$/.test(query.page)))fail(400,'RECOMMENDATION_PAGE_INVALID','หน้าไม่ถูกต้อง');
    if(query.recommendation!==undefined&&(typeof query.recommendation!=='string'||query.recommendation!==''&&!VALUES.includes(query.recommendation)))fail(400,'RECOMMENDATION_VALUE_INVALID','ตัวกรองความคิดเห็นไม่ถูกต้อง');
    await requireSchema(m,'recommendation');
    return m.sequelize.transaction({isolationLevel:'REPEATABLE READ',readOnly:true},async tx=>{
      await m.sequelize.query('SET TRANSACTION READ ONLY',{transaction:tx});const bind={company:companyId,choice:query.recommendation||null};
      const [{total_count,distinct_student_count,...counts}]=await select(`WITH eligible AS (${PUBLIC_SET}) SELECT count(*)::int total_count,count(DISTINCT student_id)::int distinct_student_count,
        count(*) FILTER(WHERE recommendation='recommended')::int recommended_count,count(*) FILTER(WHERE recommendation='not_recommended')::int not_recommended_count,count(*) FILTER(WHERE recommendation='unsure')::int unsure_count FROM eligible`,bind,tx);
      const summary=publicSummary({total_count,distinct_student_count,...counts});
      if(summary.state!=='published')return summary; if(summaryOnly)return summary;
      const [filtered]=await select(`WITH eligible AS (${PUBLIC_SET}) SELECT count(*)::int total,count(DISTINCT student_id)::int students FROM eligible WHERE ($choice::text IS NULL OR recommendation=$choice)`,bind,tx);
      if(filtered.students<5)return {state:'insufficient_sample',message:'ยังมีความคิดเห็นไม่เพียงพอสำหรับตัวกรองนี้'};
      const totalPages=Math.ceil(filtered.total/12),page=Math.min(Number(query.page||1),totalPages||1);
      const items=await select(`WITH eligible AS (${PUBLIC_SET}) SELECT recommendation,reason FROM eligible WHERE ($choice::text IS NULL OR recommendation=$choice) ORDER BY updated_at DESC,id ASC LIMIT 12 OFFSET $offset`,{...bind,offset:(page-1)*12},tx);
      return {state:'published',summary,items,pagination:{page,pageSize:12,totalItems:filtered.total,totalPages}};
    });
  }
  async function moderationList(context,query={}) {
    moderatorRole(context);
    object(query,['q','status','page'],{empty:true});
    if(query.q!==undefined&&(typeof query.q!=='string'||query.q.length>100))fail(400,'MODERATION_FILTER_INVALID','คำค้นหาไม่ถูกต้อง');
    const status=query.status||'pending_review';if(!['pending_review','approved','rejected','all'].includes(status))fail(400,'MODERATION_FILTER_INVALID','สถานะไม่ถูกต้อง');
    if(query.page!==undefined&&(typeof query.page!=='string'||!/^[1-9]\d{0,5}$/.test(query.page)))fail(400,'MODERATION_PAGE_INVALID','หน้าไม่ถูกต้อง');
    await authorizeWorkspace(m,context,'companies.manage');await requireSchema(m,'recommendation');
    const result=await m.sequelize.transaction({isolationLevel:'REPEATABLE READ',readOnly:true},async tx=>{
      await m.sequelize.query('SET TRANSACTION READ ONLY',{transaction:tx});await authorizeWorkspace(m,context,'companies.manage',tx);
      const bind={status:status==='all'?null:status,q:query.q?.trim()?`%${query.q.trim().replace(/[!%_]/g,'!$&')}%`:null};
      const from=`FROM public.company_recommendations n JOIN public.companies c ON c.id=n.company_id JOIN public.coop_requests r ON r.id=n.coop_request_id
        WHERE n.publication_consent AND ($status::text IS NULL OR n.moderation_status=$status) AND ($q::text IS NULL OR c.name ILIKE $q ESCAPE '!' OR n.reason ILIKE $q ESCAPE '!')`;
      const [{total}]=await select(`SELECT count(*)::int total ${from}`,bind,tx);const totalPages=Math.ceil(total/12),page=Math.min(Number(query.page||1),totalPages||1);
      const items=await select(`SELECT n.id,c.name company_name,n.recommendation,n.reason,n.version,n.moderation_status,n.updated_at,(r.company_id=n.company_id) identity_valid ${from} ORDER BY n.updated_at DESC,n.id LIMIT 12 OFFSET $offset`,{...bind,offset:(page-1)*12},tx);
      return {items,pagination:{page,pageSize:12,totalItems:total,totalPages}};
    });await authorizeWorkspace(m,context,'companies.manage');return result;
  }
  async function moderationDetail(context,id) {
    moderatorRole(context);
    uuid(id);await authorizeWorkspace(m,context,'companies.manage');await requireSchema(m,'recommendation');
    const result=await m.sequelize.transaction({isolationLevel:'REPEATABLE READ',readOnly:true},async tx=>{
      await m.sequelize.query('SET TRANSACTION READ ONLY',{transaction:tx});await authorizeWorkspace(m,context,'companies.manage',tx);
      const [item]=await select(`SELECT n.id,n.recommendation,n.reason,n.version,n.moderation_status,c.name company_name,(r.company_id=n.company_id) identity_valid FROM public.company_recommendations n JOIN public.companies c ON c.id=n.company_id JOIN public.coop_requests r ON r.id=n.coop_request_id WHERE n.id=$id AND n.publication_consent`,{id},tx);
      if(!item)fail(404,'RECOMMENDATION_NOT_FOUND','ไม่พบความคิดเห็นที่ขอเผยแพร่');
      const reviews=await select(`SELECT v.revision,v.decision,v.reason,v.created_at,CASE WHEN v.super_admin_id IS NULL THEN 'department_staff' ELSE 'super_admin' END actor_role FROM public.company_recommendation_reviews v WHERE v.recommendation_id=$id ORDER BY v.created_at,v.id`,{id},tx);
      return {item,reviews};
    });await authorizeWorkspace(m,context,'companies.manage');return result;
  }
  async function moderate(context,id,decision,body) {
    moderatorRole(context);
    uuid(id);object(body,['version','reason']);const reason=decisionPayload(Object.hasOwn(body,'reason')?{reason:body.reason}:{},decision);
    if(!['approve','reject'].includes(decision)||!Number.isInteger(body.version)||body.version<1)fail(400,'MODERATION_INVALID','ข้อมูลการพิจารณาไม่ถูกต้อง');
    await authorizeWorkspace(m,context,'companies.manage');await requireSchema(m,'recommendation');
    return m.sequelize.transaction(async tx=>{
      await m.sequelize.query("SET LOCAL lock_timeout='5s'",{transaction:tx});const actor=await authorizeWorkspace(m,context,'companies.manage',tx,true);
      const [ref]=await select('SELECT coop_request_id FROM public.company_recommendations WHERE id=$id',{id},tx);if(!ref)fail(404,'RECOMMENDATION_NOT_FOUND','ไม่พบความคิดเห็น');
      const request=await m.CoopRequest.findByPk(ref.coop_request_id,{attributes:['id','company_id','status','started_at','work_start_date'],transaction:tx,lock:tx.LOCK.UPDATE});
      const [row]=await select('SELECT * FROM public.company_recommendations WHERE id=$id FOR UPDATE',{id},tx);
      if(!row||row.version!==body.version||!row.publication_consent||row.moderation_status!=='pending_review')fail(409,'MODERATION_CONFLICT','ความคิดเห็นเปลี่ยนหรือไม่ได้รอพิจารณา กรุณาเปิดข้อมูลล่าสุด');
      if(!request||request.company_id!==row.company_id||request.status!=='in_progress'||!request.started_at||new Date(request.started_at)>new Date()||request.work_start_date>bangkokDate())fail(409,'MODERATION_IDENTITY_CHANGED','บริษัทหรือหลักฐานการปฏิบัติงานเปลี่ยน ไม่สามารถเผยแพร่ได้');
      const review=await m.CompanyRecommendationReview.create({recommendation_id:id,revision:row.version,decision,reason,
        department_staff_id:context.role==='department_staff'?actor.id:null,super_admin_id:context.role==='super_admin'?actor.id:null},{transaction:tx});
      await select("UPDATE public.company_recommendations SET moderation_status=$status,approved_version=CASE WHEN $approved THEN version ELSE NULL END,moderated_at=CURRENT_TIMESTAMP WHERE id=$id RETURNING id",{id,status:decision==='approve'?'approved':'rejected',approved:decision==='approve'},tx);
      if(context.role==='super_admin')await m.AdminAuditLog.create({actor_id:actor.id,action:`recommendations.${decision}`,target_type:'company_recommendation',target_id:id,changes:{revision:row.version,review_id:review.id,decision}},{transaction:tx});
      await authorizeWorkspace(m,context,'companies.manage',tx);return {moderated:true,revision:row.version,decision};
    });
  }
  return {read,save,withdraw,published,moderationList,moderationDetail,moderate};
}
async function recommendationAvailability(m,companyId) {try{if(!await schemaReady(m,'recommendation'))return {state:'schema_not_ready',summary:null};if(!companyId)return {state:'ready',summary:null};const summary=await createCompanyRecommendationService(m).published(companyId,{},true);return {state:summary.state,summary};}catch{return {state:'unavailable',summary:null};}}
async function publishedSummaries(m,ids) {
  try {
    if(!ids.length)return new Map();ids.forEach(id=>uuid(id));if(!await schemaReady(m,'recommendation'))return new Map(ids.map(id=>[id,{state:'schema_not_ready'}]));
    const source=PUBLIC_SET.replace('SELECT n.id,','SELECT n.company_id,n.id,').replace('n.company_id=$company::uuid','n.company_id=ANY($companies::uuid[])');
    const rows=await m.sequelize.query(`WITH eligible AS (${source}) SELECT company_id,count(*)::int total_count,count(DISTINCT student_id)::int distinct_student_count,
      count(*) FILTER(WHERE recommendation='recommended')::int recommended_count,count(*) FILTER(WHERE recommendation='not_recommended')::int not_recommended_count,count(*) FILTER(WHERE recommendation='unsure')::int unsure_count FROM eligible GROUP BY company_id`,{bind:{companies:ids},type:QueryTypes.SELECT});
    const byId=new Map(rows.map(r=>[r.company_id,publicSummary(r)]));return new Map(ids.map(id=>[id,byId.get(id)||{state:'insufficient_sample'}]));
  }catch{return new Map(ids.map(id=>[id,{state:'unavailable'}]));}
}
module.exports={createCompanyRecommendationService,recommendationPayload,experienceCandidate,bangkokDate,recommendationAvailability,publishedSummaries,POLICY,VALUES,PUBLIC_SET,publicSummary};
