const { Op, QueryTypes } = require('sequelize');

// Only operational children are removed. Other FK-backed evidence selects archive.
function createF05DeletionLifecycle(m) {
  const select = (sql, bind, transaction) => m.sequelize.query(sql, { bind, transaction, type:QueryTypes.SELECT });
  const quote = value => m.sequelize.getQueryInterface().queryGenerator.quoteIdentifier(value);
  async function retainedReferences(table, ids, operational, transaction) {
    if (!ids.length) return [];
    const refs = await select(`SELECT n.nspname,c.relname,a.attname,
      (k.convalidated AND NOT c.relrowsecurity AND cardinality(k.conkey)=1 AND cardinality(k.confkey)=1 AND b.attname='id') simple
      FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      LEFT JOIN pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=k.conkey[1]
      LEFT JOIN pg_attribute b ON b.attrelid=k.confrelid AND b.attnum=k.confkey[1]
      WHERE k.contype='f' AND k.confrelid=to_regclass($table) ORDER BY n.nspname,c.relname,k.conname`, {table:`public.${table}`}, transaction);
    const retained = [];
    for (const ref of refs) {
      const key = `${ref.nspname}.${ref.relname}.${ref.attname}`;
      if (!ref.simple) { retained.push({reference:key,count:null}); continue; }
      if (operational.includes(key)) continue;
      const [found] = await select(`SELECT count(*)::int count FROM ${quote(ref.nspname)}.${quote(ref.relname)} WHERE ${quote(ref.attname)}=ANY($ids::uuid[])`, {ids}, transaction);
      if (found.count) retained.push({reference:key,count:found.count});
    }
    return retained;
  }
  async function inspect(kind, row, transaction, lock = false) {
    const companyId = kind === 'company' ? row.id : row.company_id;
    const jobs = kind === 'company' ? await m.JobPosting.findAll({where:{company_id:companyId},order:[['id','ASC']],transaction,
      ...(lock ? {lock:transaction.LOCK.UPDATE} : {})}) : [row];
    const jobIds = jobs.map(job => job.id);
    const submissions = await m.JobSubmission.findAll({where:kind === 'company' ? {company_id:companyId} : {id:row.submission_id,company_id:companyId},
      order:[['id','ASC']],transaction,...(lock ? {lock:transaction.LOCK.UPDATE} : {})});
    const submissionIds = submissions.map(submission => submission.id);
    const tokens = await m.CompanyAccessToken.findAll({where:{company_id:companyId,...(kind === 'job' ? {job_submission_id:row.submission_id} : {})},
      attributes:['id','job_submission_id','revoked_at'],order:[['id','ASC']],transaction,...(lock ? {lock:transaction.LOCK.UPDATE} : {})});
    const retained = await retainedReferences('job_postings',jobIds,['public.job_posting_work_modes.job_posting_id'],transaction);
    // Direct publication has an immutable F05 audit rather than a self-review.
    // Match the existing database deletion guard even when no review FK exists.
    const historicalJobs = jobs.filter(job => !['pending_email_verification','pending_review'].includes(job.status)
      || job.published_at || job.reviewed_at || job.withdrawn_at);
    if (historicalJobs.length) retained.push({reference:'job_posting_lifecycle',count:historicalJobs.length});
    if (kind === 'company') {
      retained.push(...await retainedReferences('companies',[companyId],['public.job_postings.company_id','public.job_submissions.company_id','public.company_access_tokens.company_id'],transaction));
      retained.push(...await retainedReferences('job_submissions',submissionIds,['public.job_postings.submission_id','public.company_access_tokens.job_submission_id'],transaction));
      retained.push(...await retainedReferences('company_access_tokens',tokens.map(token=>token.id),[],transaction));
      // Never clean up another company's children even if an old FK link is inconsistent.
      if (jobs.some(job=>!submissionIds.includes(job.submission_id))) retained.push({reference:'shared_submission',count:1});
      const [foreign] = await select(`SELECT
        (SELECT count(*)::int FROM public.job_postings WHERE submission_id=ANY($ids::uuid[]) AND company_id<>$company)+
        (SELECT count(*)::int FROM public.company_access_tokens WHERE job_submission_id=ANY($ids::uuid[]) AND company_id<>$company) count`,{ids:submissionIds,company:companyId},transaction);
      if (foreign.count) retained.push({reference:'other_company_dependencies',count:foreign.count});
    }
    const [requests] = await select(`SELECT count(*)::int count FROM public.coop_requests
      WHERE ${kind === 'company' ? 'company_id=$company OR ' : ''}job_posting_id=ANY($jobs::uuid[])`,{company:companyId,jobs:jobIds},transaction);
    const siblings = kind === 'job' ? await m.JobPosting.count({where:{submission_id:row.submission_id,id:{[Op.ne]:row.id},archived_at:null},transaction}) : 0;
    const impact = {mode:retained.length ? 'archive' : 'hard_delete',job_count:jobs.length,request_count:requests.count,
      submission_count:submissions.length,credential_count:kind === 'company' || !siblings ? tokens.filter(token=>!token.revoked_at).length : 0,
      shared_submission_preserved:kind === 'job' && siblings>0,retained_references:retained};
    return {impact,jobs,submissions,companyId,
      stamp:[jobs.map(job=>[job.id,job.status,job.updatedAt,job.archived_at]),submissions.map(submission=>[submission.id,submission.verification_status,submission.updatedAt]),tokens.map(token=>[token.id,token.revoked_at])]};
  }
  async function settleSubmission(id, companyId, transaction, now) {
    const submission = await m.JobSubmission.findOne({where:{id,company_id:companyId},transaction,lock:transaction.LOCK.UPDATE});
    if (!submission) return;
    const jobs = await m.JobPosting.findAll({where:{submission_id:id},attributes:['id','archived_at'],transaction});
    if (jobs.some(job=>!job.archived_at)) return; // Keep active siblings' verification/session workflow.
    await m.CompanyAccessToken.update({revoked_at:now},{where:{company_id:companyId,job_submission_id:id,revoked_at:null},transaction});
    const retained = await retainedReferences('job_submissions',[id],['public.company_access_tokens.job_submission_id'],transaction);
    const tokens = await m.CompanyAccessToken.findAll({where:{job_submission_id:id},attributes:['id','company_id'],transaction});
    const tokenRefs = await retainedReferences('company_access_tokens',tokens.map(token=>token.id),[],transaction);
    if (!jobs.length && !retained.length && !tokenRefs.length && tokens.every(token=>token.company_id===companyId)) {
      await submission.destroy({transaction});
    } else if (submission.verification_status === 'pending_email_verification') {
      await submission.update({verification_status:'cancelled',cancelled_at:now},{transaction});
    }
  }
  async function execute(kind, row, deletion, transaction) {
    const {impact,jobs,submissions,companyId} = deletion, now = new Date();
    if (kind === 'company') {
      await m.CompanyAccessToken.update({revoked_at:now},{where:{company_id:companyId,revoked_at:null},transaction});
      if (impact.mode === 'archive') {
        await row.update({archived_at:now},{transaction});
        await m.JobPosting.update({archived_at:now},{where:{company_id:companyId,archived_at:null},transaction});
        await m.JobSubmission.update({verification_status:'cancelled',cancelled_at:now},{where:{company_id:companyId,verification_status:'pending_email_verification'},transaction});
      } else {
        for (const job of jobs) await job.destroy({transaction});
        for (const submission of submissions) await submission.destroy({transaction});
        await row.destroy({transaction});
      }
    } else {
      if (impact.mode === 'archive') await row.update({archived_at:now},{transaction});
      else await row.destroy({transaction});
      await settleSubmission(row.submission_id,companyId,transaction,now);
    }
    return {deleted:true,archived:impact.mode==='archive',archived_at:impact.mode==='archive' ? now : null,impact};
  }
  return {inspect,execute};
}
module.exports = {createF05DeletionLifecycle};
