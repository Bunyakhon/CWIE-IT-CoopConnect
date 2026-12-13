const express = require('express');
const { randomUUID } = require('node:crypto');
const { rateLimit } = require('express-rate-limit');
const { authenticateToken } = require('../middlewares/auth.middleware');
const { createSuperAdminService } = require('../services/superAdmin.service');
const p = require('../services/superAdmin.policy');
function createSuperAdminRouter({ authenticate = authenticateToken, service = createSuperAdminService(), workspaceService = null, limits = true } = {}) {
  const router = express.Router();
  router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  router.use(authenticate);
  router.use((req, res, next) => {
    if (!req.superAdmin?.is_active) return res.status(403).json({ code: 'ADMIN_FORBIDDEN', message: 'Super Admin authorization required' });
    try { p.developmentOnly(); next(); } catch (error) { res.status(error.status).json({ message: error.message }); }
  });
  if (limits) router.use(rateLimit({ windowMs: 60 * 1000, limit: 120, standardHeaders: 'draft-7', legacyHeaders: false, message: { message: 'เรียกใช้งานถี่เกินกำหนด กรุณารอสักครู่' } }));
  const writes = rateLimit({ windowMs: 15 * 60 * 1000, limit: 12, standardHeaders: 'draft-7', legacyHeaders: false, message: { message: 'ยืนยันการดำเนินการถี่เกินกำหนด กรุณารอสักครู่' } });
  if (limits) router.use((req, res, next) => ['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method) ? writes(req, res, next) : next());
  const handle = (permission, fn) => async (req, res) => {
    try { if (permission) p.requirePermission(req.superAdmin, permission); const result = await fn(req, res); if (res.headersSent) return; if (result?.version) res.set('ETag', result.version); res.json(result); }
    catch (error) {
      if (['55P03', '40P01', '40001'].includes(error.original?.code)) return res.status(409).json({ message: 'มี workflow อื่นกำลังบันทึก กรุณาโหลดข้อมูลและลองใหม่' });
      if (error.name === 'SequelizeForeignKeyConstraintError') return res.status(409).json({ message: 'มีข้อมูลอ้างอิงบัญชีนี้อยู่ ระบบปฏิเสธการลบหรือเปลี่ยนข้อมูลเพื่อรักษาประวัติ' });
      const dbCode = error.original?.code || error.parent?.code;
      if (['42P01', '42703'].includes(dbCode)) {
        const reference = randomUUID();
        console.error('admin.request.failed', { reference, route: req.route.path, method: req.method, category: 'schema_unavailable', sqlstate: dbCode });
        return res.status(503).json({ code: 'ADMIN_SCHEMA_UNAVAILABLE', reference, message: 'โครงสร้างโมดูลนี้ยังไม่พร้อม กรุณาตรวจ Deployment โดยผู้ดูแล ไม่มีการเปลี่ยน Schema อัตโนมัติ' });
      }
      const status = [400, 401, 403, 404, 409, 428, 503].includes(error.status) ? error.status : error.name === 'SequelizeValidationError' ? 400 : error.name === 'SequelizeUniqueConstraintError' ? 409 : 500;
      if (status === 500) {
        const reference = randomUUID();
        const sqlstate = typeof dbCode === 'string' && /^[0-9A-Z]{5}$/.test(dbCode) ? dbCode : undefined;
        // Route templates only: no IDs, query terms, request bodies, SQL,
        // stack traces or raw driver error messages enter this diagnostic.
        console.error('admin.request.failed', { reference, route: req.route.path, method: req.method, category: sqlstate ? 'database_error' : 'internal_error', sqlstate });
        return res.status(500).json({ code: 'ADMIN_INTERNAL_ERROR', reference, message: 'ระบบผู้ดูแลยังไม่พร้อมใช้งาน กรุณาลองใหม่' });
      }
      res.status(status).json({ message: status === 400 && error.name?.startsWith('Sequelize') ? 'ข้อมูลไม่ผ่าน validation ของระบบ' : status === 409 && error.name?.startsWith('Sequelize') ? 'ข้อมูลซ้ำกับบัญชีที่มีอยู่' : error.message });
    }
  };
  router.get('/me', handle(null, req => service.own(req.user)));
  router.use('/students/:studentId/resumes', require('./resumeBuilder.routes').createResumeBuilderRouter(require('../models'), 'super_admin'));
  router.use('/coop-prerequisite-catalog/criteria', require('./coopEligibilityCriteria.routes').createCriteriaRouter(require('../models'), 'super_admin'));
  router.use('/f05', require('./coopWorkspace.routes').createCompanyDirectoryRouter(require('../models'), 'super_admin'));
  router.use('/t03', require('./coopWorkspace.routes').createCoopSearchRouter(require('../models'), 'super_admin'));
  router.get('/overview', handle('overview.read', () => service.overview()));
  router.get('/accounts', handle('accounts.read', req => service.accounts(req.query)));
  router.post('/accounts/:type', handle('accounts.write', req => service.create(req.user, req.params.type, req.body)));
  router.get('/accounts/:type/:id/deletion', handle('accounts.read', req => service.deletionPlan(req.user, req.params.type, req.params.id)));
  router.delete('/accounts/:type/:id', handle('accounts.status', req => service.remove(req.user, req.params.type, req.params.id, req.body, req.get('If-Match'))));
  router.put('/accounts/:type/:id/roles', handle('permissions.write', req => service.roles(req.user, req.params.type, req.params.id, req.body, req.get('If-Match'))));
  router.get('/accounts/:type/:id', handle('accounts.read', req => service.detail(req.params.type, req.params.id)));
  router.patch('/accounts/:type/:id', handle('accounts.write', req => service.update(req.user, req.params.type, req.params.id, req.body, req.get('If-Match'))));
  router.post('/accounts/:type/:id/status', handle('accounts.status', req => service.status(req.user, req.params.type, req.params.id, req.body, req.get('If-Match'))));
  router.get('/accounts/teacher/:id/recovery', handle('accounts.read', req => service.teacherRecoveryPlan(req.user, req.params.id)));
  router.post('/accounts/teacher/:id/recovery', handle('accounts.status', req => service.recoverTeacher(req.user, req.params.id, req.body, req.get('If-Match'))));
  router.put('/accounts/super_admin/:id/permissions', handle('permissions.write', req => service.changePermissions(req.user, req.params.id, req.body, req.get('If-Match'))));
  router.put('/accounts/teacher/:id/permissions', handle('permissions.write', req => service.changePermissions(req.user, req.params.id, req.body, req.get('If-Match'), 'teacher')));
  router.put('/accounts/department_staff/:id/f05-permissions', handle('permissions.write', req => service.changeF05StaffPermissions(req.user,req.params.id,req.body,req.get('If-Match'))));
  router.put('/accounts/department_staff/:id/catalog-permissions', handle('permissions.write', req => service.changeCatalogStaffPermissions(req.user, req.params.id, req.body, req.get('If-Match'))));
  router.post('/memberships/teacher/:id/status', handle('accounts.status', req => service.membershipStatus(req.user, req.params.id, req.body, req.get('If-Match'))));
  router.get('/permissions', handle(null, req => ({ permissions: p.PERMISSIONS, staff_baseline: require('../services/permissionPolicy').STAFF_PERMISSIONS, own: req.superAdmin.permissions, roles: ['student', 'teacher', 'project_advisor', 'department_head', 'department_staff', 'super_admin'], workspace_read: ['accounts.read', 'overview.read'], pending: 'จัดการ Head flag / Teacher Admin membership และที่ปรึกษาชั้นเรียนผ่าน Backend ที่ตรวจสิทธิ์และความสัมพันธ์; ที่ปรึกษาโครงการคง Student request + Teacher acceptance ไม่ย้าย Actor; Workspace อ่านข้ามบทบาทต้องมี accounts.read และ overview.read ร่วมกัน' })));
  const workspace = () => workspaceService ||= require('../services/superAdminWorkspaces.service').createSuperAdminWorkspaces();
  router.get('/workspaces/:workspace', handle(null, req => workspace().overview(req.user, req.params.workspace)));
  router.get('/workspaces/:workspace/:module', handle('accounts.read', req => workspace().list(req.user, req.params.workspace, req.params.module, req.query)));
  router.get('/workspaces/:workspace/:module/:id', handle('accounts.read', req => workspace().detail(req.user, req.params.workspace, req.params.module, req.params.id)));
  router.get('/workspace-files/:studentId/:kind/:id', handle('accounts.read', async (req, res) => {
    p.object(req.query, ['revision']);
    const file = await workspace().file(req.user, req.params.studentId, req.params.kind, req.params.id, req.query.revision);
    const filename = encodeURIComponent(file.name).replace(/['()*]/g, char => '%' + char.charCodeAt(0).toString(16));
    res.set({ 'Content-Type': file.mime, 'Content-Disposition': `attachment; filename*=UTF-8''${filename}`, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "sandbox; default-src 'none'" }); res.send(file.buffer);
  }));
  router.get('/workspace-letters/:id/:type', handle('accounts.read', req => workspace().letter(req.user, req.params.id, req.params.type, req.query)));
  router.use('/week5', require('./coopAdvising.routes').createCoopAdvisingRouter(undefined, { admin: true }));
  router.get('/settings', handle('settings.write', () => service.settings()));
  router.put('/settings/:key', handle('settings.write', req => service.updateSetting(req.user, req.params.key, req.body, req.get('If-Match'))));
  router.get('/audit', handle('audit.read', req => service.logs(req.query)));
  router.post('/me/password', handle(null, req => service.ownPassword(req.user, req.body, req.get('If-Match'))));
  router.post('/logout', handle(null, req => service.logout(req.user)));
  return router;
}
module.exports = { createSuperAdminRouter };
