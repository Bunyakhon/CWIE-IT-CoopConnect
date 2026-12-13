const express = require("express");
const { loginDepartmentStaff } = require("../controllers/staffAuth.controller");
const { authenticateToken, createRequireDepartmentStaff } = require("../middlewares/auth.middleware");
const { createRoleWorkflowController } = require("../controllers/roleWorkflow.controller");
const { createLoginRateLimiter } = require("./roleWorkflow.routes");

const router = express.Router();

router.post("/login", createLoginRateLimiter(), loginDepartmentStaff);
router.get("/me", authenticateToken, createRequireDepartmentStaff({ allowAdmin: true }), createRoleWorkflowController().profile("department_staff"));

module.exports = router;
