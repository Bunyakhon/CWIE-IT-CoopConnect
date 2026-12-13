const express = require('express');
const { authorizeWorkspace } = require('../services/coopWorkspaceAccess');

function workspaceHandler(action, created = false) {
  return async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try { res.status(created ? 201 : 200).json({ success: true, data: await action(req) }); }
    catch (error) {
      const referenceConflict = (error.original?.code || error.parent?.code) === '23503';
      const conflict = referenceConflict || ['55P03', '40001', '40P01'].includes(error.original?.code || error.parent?.code);
      const status = conflict ? 409 : [400, 401, 403, 404, 409, 503].includes(error.status) ? error.status
        : error.name === 'SequelizeValidationError' ? 400 : error.name === 'SequelizeUniqueConstraintError' ? 409 : 500;
      res.status(status).json({ success: false, message: referenceConflict ? 'มีข้อมูลอ้างอิงหรือประวัติที่ต้องรักษา จึงไม่สามารถลบรายการนี้ได้' : conflict ? 'มีการบันทึกพร้อมกัน กรุณาเปิดข้อมูลล่าสุดแล้วลองใหม่'
        : status === 500 ? 'ดำเนินการไม่สำเร็จ กรุณาลองใหม่' : error.status ? error.message : 'ข้อมูลไม่ผ่านข้อกำหนดของระบบ',
      ...(error.code && error.status ? { code: error.code } : {}),
      ...(error.capacity ? { capacity: error.capacity } : {}),
      ...(status === 400 && error.errors ? { errors: error.errors.map(item => ({ path: item.path, message: item.message })) } : {}) });
    }
  };
}
function createCompanyDirectoryRouter(m, role) {
  const router = express.Router(), service = require('../services/companyDirectory.service').createCompanyDirectoryService(m);
  const context = req => ({ role: req.staffActor?.role || role, claims: req.user });
  const mutations = require('../services/f05Mutation.service').createF05MutationService(m);
  const jobs = require('../services/companyDirectoryJobs.service').createCompanyDirectoryJobsService(m);
  const recommendations = require('../services/companyRecommendation.service').createCompanyRecommendationService(m);
  router.get('/recommendations', workspaceHandler(req => recommendations.moderationList(context(req), req.query)));
  router.get('/recommendations/:id', workspaceHandler(req => recommendations.moderationDetail(context(req), req.params.id)));
  for (const decision of ['approve','reject']) router.post(`/recommendations/:id/${decision}`, workspaceHandler(req => recommendations.moderate(context(req), req.params.id, decision, req.body)));
  router.get('/summary', workspaceHandler(req => service.summary(context(req))));
  // New paginated contract; existing /staff/job-postings array callers stay intact.
  router.get('/job-postings', workspaceHandler(req => service.jobs(context(req), req.query)));
  router.get('/job-postings/:id', workspaceHandler(async req => ({ ...await service.jobDetail(context(req), req.params.id), mutations:await mutations.plan(context(req),'job',req.params.id) })));
  router.patch('/job-postings/:id', workspaceHandler(req => jobs.update(context(req), req.params.id, req.body)));
  router.delete('/job-postings/:id', workspaceHandler(req => mutations.deleteJob(context(req),req.params.id,req.body)));
  router.post('/job-postings/:id/withdraw', workspaceHandler(req => mutations.withdrawJob(context(req),req.params.id,req.body)));
  for (const [action, decision] of [['publish', 'approve'], ['reject', 'reject']]) router.post(`/job-postings/:id/${action}`, workspaceHandler(async req => {
    await authorizeWorkspace(m, context(req), role === 'super_admin' ? 'job-postings.review' : 'companies.manage');
    require('../validators/roleWorkflow.validator').uuid(req.params.id);
    if (action === 'publish' && await require('../services/companyDirectoryJobs.service').managedOrigin(m, req.params.id)) return jobs.publish(context(req), req.params.id, req.body);
    return require('../services/jobReview.service').createJobReviewService(m).review(context(req), req.params.id, decision, req.body);
  }));
  router.get('/', workspaceHandler(req => service.list(context(req), req.query)));
  router.post('/', workspaceHandler(req => service.create(context(req), req.body), true));
  router.get('/:id/jobs', workspaceHandler(req => service.jobs(context(req), { ...req.query, company_id: req.params.id })));
  router.post('/:id/jobs', workspaceHandler(req => jobs.create(context(req), req.params.id, req.body), true));
  router.get('/:id/students', workspaceHandler(req => service.students(context(req), req.params.id, req.query)));
  router.get('/:id/recommendations', workspaceHandler(async req => { await service.detail(context(req), req.params.id); const result=await recommendations.published(req.params.id, req.query); await authorizeWorkspace(m,context(req),'companies.read'); return result; }));
  router.get('/:id', workspaceHandler(async req => ({ ...await service.detail(context(req), req.params.id), mutations:await mutations.plan(context(req),'company',req.params.id) })));
  router.delete('/:id', workspaceHandler(req => mutations.deleteCompany(context(req),req.params.id,req.body)));
  router.patch('/:id', workspaceHandler(req => service.update(context(req), req.params.id, req.body)));
  return router;
}
function createCoopSearchRouter(m, role) {
  const router = express.Router(), service = require('../services/coopSearch.service').createCoopSearchService(m);
  const context = req => ({ role: req.staffActor?.role || role, claims: req.user });
  router.get('/summary', workspaceHandler(req => service.summary(context(req))));
  router.get('/students', workspaceHandler(req => service.students(context(req), req.query)));
  router.get('/students/:id', workspaceHandler(req => service.studentDetail(context(req), req.params.id, req.query)));
  router.get('/companies', workspaceHandler(req => service.companies(context(req), req.query)));
  router.get('/companies/:id', workspaceHandler(req => service.companyDetail(context(req), req.params.id, req.query)));
  router.get('/companies/:id/recommendations', workspaceHandler(async req => {
    const detail=await service.companyDetail(context(req),req.params.id,{});
    if(!detail.company.company_id) return {state:'historical_identity_unavailable'};
    const result=await require('../services/companyRecommendation.service').createCompanyRecommendationService(m).published(detail.company.company_id,req.query);
    await authorizeWorkspace(m,context(req),'coop-search.read');return result;
  }));
  return router;
}
module.exports = { createCompanyDirectoryRouter, createCoopSearchRouter };
