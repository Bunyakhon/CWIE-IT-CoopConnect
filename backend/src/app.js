require("dotenv").config();

const express = require("express");

const cors = require("cors");
const { getCorsOptions } = require("./config/allowedOrigins");

const sequelize = require("./config/database");

const authRoutes = require("./routes/auth.routes");

const studentProfileRoutes = require("./routes/studentProfile.routes");

const teacherRoutes = require("./routes/teacher.routes");

const mentorRoutes = require("./routes/mentor.routes");
const mentorVerificationRoutes = require("./routes/mentorVerification.routes");
const coopRequestRoutes = require("./routes/coopRequest.routes");
const jobSubmissionRoutes = require("./routes/jobSubmission.routes");
const staffAuthRoutes = require("./routes/staffAuth.routes");
const jobMatchingRoutes = require("./routes/jobMatching.routes");
const { createStudentCoopRouter } = require("./routes/studentCoop.routes");
const { createRoleWorkflowRouter } = require("./routes/roleWorkflow.routes");
// โหลด models ทั้งหมด
// Student, StudentProfile และ associate()
require("./models");

const app = express();

const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors(getCorsOptions()));

app.use('/api/student-documents', express.json({ limit: '400kb' }));
app.use('/api/student-documents', (error, req, res, next) => {
  const status = [400, 413, 415].includes(error.status) ? error.status : 400;
  res.status(status).set('Cache-Control', 'private, no-store').json({ success: false, code: 'CONSENT_BODY_INVALID',
    message: status === 413 ? 'ข้อมูลเอกสารมีขนาดเกินที่รองรับ' : 'ข้อมูลเอกสารต้องเป็น JSON ที่ถูกต้องและใช้ application/json' });
});
app.use(['/api/student-resumes','/api/admin/students/:studentId/resumes'],express.json({limit:'100kb'}));
app.use(['/api/student-resumes','/api/admin/students/:studentId/resumes'],(error,req,res,next)=>{
  if(!error)return next();res.status(error.type==='entity.too.large'?413:400).set('Cache-Control','private, no-store').json({message:'ข้อมูล Resume ต้องเป็น JSON ที่ถูกต้องและขนาดไม่เกิน 100 KB'});
});
app.use(express.json());
app.use('/api/student-documents', require('./routes/studentConsent.routes').createStudentConsentRouter(require('./models')));

// ==============================
// Routes
// ==============================

// Route ทดสอบ API
app.get("/", (req, res) => {
  res.json({
    message: "CWIE-IT-CoopConnect API is running",
  });
});

// Route ทดสอบ Database
app.get("/health/db", async (req, res) => {
  try {
    await sequelize.authenticate();

    res.json({
      status: "ok",
      message: "Database connection is healthy",
    });
  } catch (error) {
    res.status(500).json({
      status: "error",
      message: error.message,
    });
  }
});

// Authentication routes
app.use("/api/auth", authRoutes);
app.use('/api/public/jobs', require('./routes/publicJobs.routes').createPublicJobsRouter());
app.use('/api/public/coop-activities', require('./routes/publicCoopActivities.routes').createPublicCoopActivitiesRouter());
app.use('/api/admin', require('./routes/superAdmin.routes').createSuperAdminRouter());
app.use('/api/coop-advising', require('./middlewares/auth.middleware').authenticateToken, require('./routes/coopAdvising.routes').createCoopAdvisingRouter());

// Student Profile routes
app.use("/api/student-profile", studentProfileRoutes);
app.use('/api/student-resumes', require('./routes/resumeBuilder.routes').createResumeBuilderRouter(require('./models')));

// Teacher routes
app.use("/api/teachers", teacherRoutes);
app.use('/api/teachers/dashboard', require('./routes/teacherDashboard.routes').createTeacherDashboardRouter());
app.use('/api/teachers/project-documents', require('./routes/teacherProjectDocuments.routes').createTeacherProjectDocumentsRouter());

// Mentor routes
app.use("/api/mentors", mentorRoutes);
app.use("/api/mentor-verification", mentorVerificationRoutes);
app.use("/api/coop-requests", coopRequestRoutes);
app.use("/api/job-submissions", jobSubmissionRoutes);
app.use('/api/company-management', require('./routes/companyManagement.routes').createCompanyManagementRouter());
app.use("/api/staff/auth", staffAuthRoutes);
app.use("/api/staff", createRoleWorkflowRouter("department_staff"));
app.use("/api/teachers", createRoleWorkflowRouter("teacher"));
app.use("/api/department-head", createRoleWorkflowRouter("department_head"));
app.use("/api/job-matches", jobMatchingRoutes);
app.use("/api/student-coop", createStudentCoopRouter());
app.use('/api/student-companies', require('./routes/studentCompany.routes').createStudentCompanyRouter());
app.use('/api/coop-topic-exams', require('./routes/coopTopicExams.routes').createCoopTopicExamsRouter());
app.use('/api/coop-final-exams', require('./routes/coopFinalExams.routes').createCoopFinalExamsRouter());
app.use("/api/internship-logs", require("./routes/internshipLogs.routes").createInternshipLogsRouter());
app.use("/api/supervision", require("./routes/supervision.routes").createSupervisionRouter());
app.use("/api/coop-activities", require("./routes/coopActivities.routes").createCoopActivitiesRouter());

// Do not return Express parser stacks, SQL details or provider diagnostics.
app.use((error, req, res, next) => {
  if (error.code === "CORS_ORIGIN") return res.status(403).json({ code: "CORS_ORIGIN", message: "Origin is not allowed" });
  res.status(error.type === "entity.parse.failed" ? 400 : error.type === "entity.too.large" ? 413 : 500)
    .json({ message: "Unable to process request" });
});

// ==============================
// Database + Server
// ==============================

// Development schema initialization is explicit: `npm run db:init`.
// Application startup must not mutate the schema.
sequelize
  .authenticate()
  .then(() => {
    console.log("Database connected.");

    app.listen(PORT, () => {
      console.log(`Server is running on http://localhost:${PORT}`);
    });
  })
  .catch((error) => {
    console.error("Unable to connect to the database:", error);

    process.exit(1);
  });
