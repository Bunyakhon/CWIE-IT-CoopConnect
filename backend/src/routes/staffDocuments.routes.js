const express = require('express');
const { createStaffDocumentsService } = require('../services/staffDocuments.service');
function createStaffDocumentsRouter(registry) {
  const router = express.Router(), service = req => createStaffDocumentsService(registry, { staffClaims: req.user });
  router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
  function handler(action) {
    return async (req, res) => {
      try { await action(req, res); }
      catch (error) {
        const status = [400, 401, 403, 404, 409, 503].includes(error.status) ? error.status : error.name === 'SequelizeUniqueConstraintError' || ['40001', '40P01'].includes(error.parent?.code) ? 409 : 500;
        res.status(status).json({ success: false, message: error.status === status ? error.message : status === 409 ? 'ข้อมูลขัดแย้ง กรุณาโหลดข้อมูลล่าสุด' : 'ไม่สามารถดำเนินการเอกสารได้', ...(error.code && error.status === status ? { code: error.code } : {}), ...(error.missing_fields ? { missing_fields: error.missing_fields } : {}) });
      }
    };
  }
  function sendContent(res, result, mode = 'preview') {
    res.set({ 'Content-Type': 'text/html; charset=utf-8', 'Content-Disposition': `${mode === 'download' ? 'attachment' : 'inline'}; filename="${result.filename}"`,
      'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox allow-modals" });
    return res.send(result.html);
  }
  router.get('/', handler(async (req, res) => res.json({ success: true, data: await service(req).list(req.user.id, req.query) })));
  router.get('/:id', handler(async (req, res) => res.json({ success: true, data: await service(req).detail(req.user.id, req.params.id) })));
  router.get('/:id/company-response', handler(async (req, res) => res.json({ success: true, data: await service(req).getCompanyResponse(req.user.id, req.params.id) })));
  router.get('/:id/company-response/history', handler(async (req, res) => res.json({ success: true, data: (await service(req).getCompanyResponse(req.user.id, req.params.id)).history })));
  router.post('/:id/company-response', handler(async (req, res) => res.json({ success: true, data: await service(req).recordCompanyResponse(req.user.id, req.params.id, req.body) })));
  router.put('/:id/company-response', handler(async (req, res) => res.json({ success: true, data: await service(req).recordCompanyResponse(req.user.id, req.params.id, req.body, true) })));
  router.get('/:id/placement-eligibility', handler(async (req, res) => res.json({ success: true, data: (await service(req).detail(req.user.id, req.params.id)).placement })));
  router.post('/:id/documents/placement/recover', handler(async (req, res) => res.json({ success: true, data: await service(req).recover(req.user.id, req.params.id, req.body) })));
  for (const [method, suffix, action] of [['post', '', 'create'], ['put', '', 'edit'], ['post', '/generate', 'generate']])
    router[method]('/:id/documents/:type' + suffix, handler(async (req, res) => res.json({ success: true, data: await service(req).mutate(req.user.id, req.params.id, req.params.type, action, req.body) })));
  for (const mode of ['preview', 'download']) router.get('/:id/documents/:type/' + mode, handler(async (req, res) => {
    const result = await service(req).content(req.user.id, req.params.id, req.params.type, req.query);
    return sendContent(res, result, mode);
  }));
  router.post('/:id/documents/:type/preview', handler(async (req, res) =>
    sendContent(res, await service(req).previewDraft(req.user.id, req.params.id, req.params.type, req.body))));
  return router;
}
module.exports = { createStaffDocumentsRouter };
