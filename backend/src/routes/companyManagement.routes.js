const express = require('express');
const crypto = require('node:crypto');
const { rateLimit } = require('express-rate-limit');
const { getAllowedOrigins } = require('../config/allowedOrigins');
const { isRecruitmentSubmissionEnabled } = require('../config/recruitment');
const { createSubmissionRateLimiter, createResendRateLimiter } = require('../middlewares/recruitmentRateLimit.middleware');
const { createCompanyManagementSessions } = require('../services/companyManagementSession.service');
const { createCompanyManagementService } = require('../services/companyManagement.service');
const { createCompanyManagementController } = require('../controllers/companyManagement.controller');

function createCompanyManagementRouter(m = require('../models')) {
  const router = express.Router(), sessions = createCompanyManagementSessions(m);
  const controller = createCompanyManagementController({ sessions, service: createCompanyManagementService(m, sessions) });
  const enabled = (req, res, next) => isRecruitmentSubmissionEnabled() ? next() : res.status(503).json({ message: 'ระบบรับประกาศยังไม่เปิดใช้งาน' });
  router.use((req, res, next) => {
    res.set({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' });
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !getAllowedOrigins().has(req.headers.origin))
      return res.status(403).json({ code: 'COMPANY_ORIGIN_FORBIDDEN', message: 'ต้นทางคำขอไม่ได้รับอนุญาต' });
    next();
  });
  const limit = (max, windowMs = 15 * 60 * 1000) => rateLimit({ windowMs, limit: max, standardHeaders: 'draft-7', legacyHeaders: false,
    message: { message: 'คำขอมากเกินไป กรุณารอแล้วลองใหม่' } });
  router.post('/request-link', enabled, limit(3, 30 * 60 * 1000), rateLimit({ windowMs: 30 * 60 * 1000, limit: 3,
    keyGenerator: req => crypto.createHash('sha256').update(typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : 'invalid').digest('hex'),
    standardHeaders: 'draft-7', legacyHeaders: false, message: { message: 'คำขอมากเกินไป กรุณารอแล้วลองใหม่' } }), controller.requestLink);
  router.post('/exchange', limit(10), controller.exchange);
  router.post('/logout', limit(60), controller.logout);
  router.get('/me', controller.me);
  router.patch('/me', limit(60), controller.updateCompany);
  router.get('/jobs/summary', controller.summary);
  router.get('/jobs', controller.jobs);
  router.get('/jobs/:id', controller.detail);
  router.patch('/jobs/:id', limit(60), controller.updateJob);
  router.post('/jobs/:id/withdraw', limit(60), controller.withdrawJob);
  router.post('/submissions', enabled, createSubmissionRateLimiter(), controller.createSubmission);
  router.post('/submissions/:id/resend-verification', enabled, createResendRateLimiter(), controller.resendSubmission);
  return router;
}
module.exports = { createCompanyManagementRouter };
