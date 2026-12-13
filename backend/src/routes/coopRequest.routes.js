const express = require("express");

const {
  getMyCoopRequests,
  getCoopRequestById,
  createCoopRequest,
  cancelCoopRequest,
  searchCompanies,
  checkCompanyDuplicate,
  getPublishedJobPostingForCoopRequest,
  getPrerequisiteCatalog,
  getClassAdvisorReadiness,
  getDepartmentHead,
  previewEligibility,
  getMyDocumentContent,
} = require("../controllers/coopRequest.controller");
const { authenticateToken, requireCoopStudent } = require("../middlewares/auth.middleware");

const router = express.Router();

function requireStudentActor(req, res, next) {
  if (typeof req.user?.id !== "string" || typeof req.user?.student_id !== "string" || ![undefined, "student"].includes(req.user.actor_type) || (req.user.role !== undefined && req.user.role !== "student")) {
    return res.status(403).json({ success: false, message: "Student authorization is required" });
  }
  return next();
}

router.use(authenticateToken, requireStudentActor);
router.get("/companies/search", searchCompanies);
router.get("/companies/duplicate-check", checkCompanyDuplicate);
router.use(requireCoopStudent);
router.get('/class-advisor', getClassAdvisorReadiness);
router.get('/department-head', getDepartmentHead);
router.get('/prerequisite-catalog', getPrerequisiteCatalog);
router.post('/eligibility-preview', previewEligibility);
router.get("/job-postings/:id", getPublishedJobPostingForCoopRequest);
router.get("/me", getMyCoopRequests);
for (const mode of ['preview', 'download']) router.get(`/:id/documents/:type/${mode}`, (req, res) => {
  req.params.mode = mode;
  return getMyDocumentContent(req, res);
});
const academic = require('../controllers/coopAcademic.controller').createAcademicController(require('../models'));
router.get('/:id/academic-courses', academic.read);
router.patch('/:id/academic-courses/:courseCode', academic.update);
router.get('/:id/company-response', require('../controllers/companyResponse.controller').createStudentCompanyResponseHandler(require('../models')));
router.get("/:id", getCoopRequestById);
router.post("/", createCoopRequest);
router.patch("/:id/cancel", cancelCoopRequest);

module.exports = router;
