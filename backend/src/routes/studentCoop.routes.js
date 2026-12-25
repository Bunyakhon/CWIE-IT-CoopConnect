const express = require("express");
const { rateLimit } = require("express-rate-limit");
const { authenticateStudentToken } = require("../middlewares/auth.middleware");
const { createSingleFileUpload } = require("../middlewares/upload.middleware");
const { createStudentCoopProjectService } = require("../services/studentCoopProject.service");
const { createStudentProjectPartnerService, SCHEMA_CODE, SCHEMA_MESSAGE } = require("../services/studentProjectPartner.service");
const { createStudentProjectLinksService } = require("../services/studentProjectLinks.service");
const { createCoopProjectAdvisorService } = require("../services/coopProjectAdvisor.service");
const { createCoopProjectAdvisorController } = require("../controllers/coopProjectAdvisor.controller");
const { createCompanyEvaluationService } = require("../services/companyEvaluation.service");
const { createCompanyEvaluationController } = require("../controllers/companyEvaluation.controller");

function createStudentCoopRouter({ models = require("../models"), storage, authenticate = authenticateStudentToken, uploads } = {}) {
  const service = createStudentCoopProjectService(models, storage);
  const router = express.Router();
  const partners = createStudentProjectPartnerService(models);
  const noStore = (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  };
  const partnerAction = (fn, { query = false, body = false, status = 200 } = {}) => async (req, res) => {
    try {
      const contentLength = req.get("Content-Length");
      if ((!query && req.originalUrl.includes("?")) || (!body && (req.get("Transfer-Encoding") || (contentLength && contentLength !== "0")))) {
        return res.status(400).json({ success: false, code: "PARTNER_INVALID_INPUT", message: "ไม่รับข้อมูลเพิ่มเติมสำหรับคำขอนี้" });
      }
      return res.status(status).json({ success: true, data: await fn(req) });
    } catch (error) {
      const pg = error.original?.code || error.parent?.code;
      if (error.code === SCHEMA_CODE || ["42P01", "42703", "42883"].includes(pg)) {
        return res.status(503).json({ success: false, code: SCHEMA_CODE, message: SCHEMA_MESSAGE });
      }
      if (error.status && (error.code?.startsWith("PARTNER_") || ["STUDENT_SESSION_REQUIRED", "ACCOUNT_UNAUTHORIZED"].includes(error.code))) {
        return res.status(error.status).json({ success: false, code: error.code, message: error.message });
      }
      if (["40001", "40P01", "55P03", "23503", "23505", "23514"].includes(pg)) {
        return res.status(409).json({ success: false, code: "PARTNER_CONFLICT", message: "ข้อมูลขัดแย้ง กรุณาโหลดสถานะล่าสุด" });
      }
      return res.status(500).json({ success: false, code: "PARTNER_ERROR", message: "ไม่สามารถดำเนินการเกี่ยวกับเพื่อนร่วมโครงการได้" });
    }
  };
  const candidateLimit = rateLimit({ windowMs: 60 * 1000, limit: 20, keyGenerator: req => String(req.user.id).toLowerCase(),
    standardHeaders: "draft-7", legacyHeaders: false,
    message: { success: false, code: "PARTNER_RATE_LIMITED", message: "ค้นหาถี่เกินไป กรุณารอสักครู่" } });
  router.get("/project/partners", noStore, authenticate, partnerAction(req => partners.read(req.user)));
  router.get("/project/partner-candidates", noStore, authenticate, candidateLimit, partnerAction(req => partners.candidates(req.user, req.query), { query: true }));
  router.get("/project/partner-invitations", noStore, authenticate, partnerAction(req => partners.list(req.user, req.query), { query: true }));
  router.get("/project/partner-invitations/:id", noStore, authenticate, partnerAction(req => partners.detail(req.user, req.params.id)));
  router.post("/project/partner-invitations", noStore, authenticate, partnerAction(req => partners.invite(req.user, req.body), { body: true, status: 201 }));
  for (const operation of ["accept", "reject", "cancel"]) {
    router.post(`/project/partner-invitations/:id/${operation}`, noStore, authenticate,
      partnerAction(req => partners.transition(req.user, req.params.id, operation, req.body), { body: true }));
  }
  router.use(authenticate);
  require('./studentCompany.routes').mountStudentPlacementRoutes(router, models);
  const evaluation = createCompanyEvaluationController(createCompanyEvaluationService(models));
  router.get("/company-evaluation", evaluation.read);
  router.put("/company-evaluation", evaluation.save);
  const advisor = createCoopProjectAdvisorController(createCoopProjectAdvisorService(models));
  router.get("/project-advisor-request", advisor.read);
  router.post("/project-advisor-request", advisor.select);
  router.get("/project-advisors", advisor.directory);
  const links = createStudentProjectLinksService(models);
  const linkAction = fn => async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
      const link = await fn(req);
      res.set("ETag", `"${link.version}"`);
      res.json({ link });
    } catch (error) {
      const pg = error.original?.code || error.parent?.code;
      const status = ["42P01", "42703"].includes(pg) ? 503 : ["40001", "40P01", "55P03", "23505"].includes(pg) || error.name === "SequelizeUniqueConstraintError" ? 409 : error.status || 500;
      const code = error.status && error.code ? error.code : status === 503 ? "PROJECT_LINKS_SCHEMA_NOT_READY" : status === 409 ? "PROJECT_LINK_CONFLICT" : status === 400 ? "PROJECT_URL_INVALID" : "PROJECT_LINK_ERROR";
      const message = error.status && error.code ? error.message : status === 503 ? "ยังไม่เปิดใช้การบันทึกลิงก์ กรุณาติดต่อผู้ดูแลเพื่อติดตั้ง Schema" : status === 409 ? "ลิงก์เปลี่ยนแล้ว กรุณาโหลดข้อมูลล่าสุด" : status === 400 ? "ข้อมูลลิงก์ไม่ถูกต้อง" : "ไม่สามารถดำเนินการลิงก์โครงการได้ กรุณาลองใหม่";
      res.status(status).json({ code, message });
    }
  };
  router.get("/project-links/:category", linkAction(req => links.read(req.user.id, req.params.category)));
  router.put("/project-links/:category", linkAction(req => links.save(req.user.id, req.params.category, req.body, req.get("If-Match"))));
  const action = fn => async (req, res) => {
    try { await fn(req, res); }
    catch (error) { res.status(error.status || 500).json({ message: error.status ? error.message : "ไม่สามารถดำเนินการโครงการสหกิจศึกษาได้", ...(error.code && error.status ? { code: error.code } : {}) }); }
  };
  router.get("/project", noStore, action(async (req, res) => res.json(await service.readProject(req.user))));
  router.put("/project", noStore, action(async (req, res) => res.json(await service.saveTopic(req.user.id, req.body))));
  router.get("/project-files", action(async (req, res) => res.json({ files: await service.listFiles(req.user.id) })));
  for (const [endpoint, type, directory, mime] of [
    ["project-book", "coop_project_book", "projectBooks", { "application/pdf": ".pdf" }],
    ["poster", "coop_poster", "posters", { "application/pdf": ".pdf", "image/png": ".png", "image/jpeg": ".jpg" }],
  ]) {
    const upload = uploads?.[type] || createSingleFileUpload(directory, mime, 10 * 1024 * 1024, { preservePath: true, storageConfig: storage });
    router.post(`/${endpoint}`, (req, res, next) => upload.single("file")(req, res, error => {
      if (error) return res.status(400).json({ message: "ไฟล์ต้องเป็นประเภทที่รองรับและขนาดไม่เกิน 10MB" });
      next();
    }), action(async (req, res) => res.json({ file: await service.upload(req.user.id, type, req.file, req.body), message: "อัปโหลดสำเร็จ" })));
  }
  router.get("/project-files/:id/preview", action(async (req, res) => {
    const { file, path } = await service.preview(req.user.id, req.params.id);
    const name = encodeURIComponent(file.original_name).replace(/['()*]/g, character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
    res.set({ "Content-Type": file.mime_type, "Content-Disposition": `inline; filename*=UTF-8''${name}`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
    res.sendFile(path, error => { if (error && !res.headersSent) res.status(404).json({ message: "ไม่พบไฟล์" }); });
  }));
  return router;
}
module.exports = { createStudentCoopRouter };
