const jwt = require("jsonwebtoken");
const models = require('../models');
const { Student, Teacher, DepartmentStaff, SuperAdmin } = models;
const { assertAccountAccess } = require('../services/adminAccountAccess.service');
const { resolveAdminPrincipal } = require('../services/teacherAdminGrant.service');
const { authorizeActor } = require("../services/unifiedAuth.service");
const { uuid } = require("../validators/roleWorkflow.validator");
const {
  DEPARTMENT_STAFF_ACTOR_TYPE,
  DEPARTMENT_STAFF_ROLE,
} = require("../services/staffAuth.service");

function createAuthenticateToken({
  StudentModel = Student,
  TeacherModel = Teacher,
  StaffModel = DepartmentStaff,
  SuperAdminModel = SuperAdmin,
  checkAccountAccess = (type, id, issuedAt) => assertAccountAccess(models, type, id, { issuedAt }),
  resolveTeacherAdmin = claims => resolveAdminPrincipal(models, claims),
} = {}) {
  const actors = {
    student: { Model: StudentModel, fields: ["id", "student_id", "status", "track"] },
    teacher: { Model: TeacherModel, fields: ["id", "status", "is_department_head", "department", "password_hash"] },
    department_staff: { Model: StaffModel, fields: ["id", "is_active"] },
    super_admin: { Model: SuperAdminModel, fields: ['id', 'email', 'first_name', 'last_name', 'is_active', 'permissions', 'session_version', 'teacher_id'] },
  };
  return async (req, res, next) => {
    try {
      const authHeader = req.headers.authorization;

      if (!authHeader) {
        return res.status(401).json({
          success: false,
          message: "ไม่พบ Token สำหรับการเข้าสู่ระบบ",
        });
      }

      const parts = authHeader.split(" ");

      if (parts.length !== 2 || parts[0] !== "Bearer") {
        return res.status(401).json({
          success: false,
          message: "รูปแบบ Token ไม่ถูกต้อง",
        });
      }

      const token = parts[1];

      const decoded = jwt.verify(
        token,
        process.env.JWT_SECRET,
        { algorithms: ["HS256"] }
      );

      if (!decoded || typeof decoded !== "object" || !Number.isFinite(decoded.exp)) {
        throw new jwt.JsonWebTokenError("Invalid application token");
      }
      try { uuid(decoded.id); } catch {
        throw new jwt.JsonWebTokenError("Invalid application identity");
      }

      // Legacy Student sessions may omit actor_type/role. Resolve only this
      // existing claim shape, then prove its identity against the Student row.
      const legacyStudent = decoded.actor_type === undefined
        && decoded.role === undefined && typeof decoded.student_id === "string"
        && decoded.teacher_id === undefined && decoded.staff_id === undefined;
      const type = legacyStudent ? "student" : decoded.actor_type;
      if (type === 'teacher' && !Number.isFinite(decoded.iat)) throw new jwt.JsonWebTokenError('Invalid teacher session issuance');
      if (typeof type !== "string" || !Object.hasOwn(actors, type)
        || (type === "student" && (typeof decoded.student_id !== "string" || !decoded.student_id
          || decoded.teacher_id !== undefined || decoded.staff_id !== undefined || decoded.super_admin_id !== undefined))
        || (type === "teacher" && (decoded.teacher_id !== decoded.id
          || decoded.student_id !== undefined || decoded.staff_id !== undefined || decoded.super_admin_id !== undefined))
        || (type === "department_staff" && (decoded.staff_id !== decoded.id
          || decoded.student_id !== undefined || decoded.teacher_id !== undefined || decoded.super_admin_id !== undefined))
        || (type === 'super_admin' && (decoded.super_admin_id !== decoded.id || !Number.isInteger(decoded.session_version)
          || decoded.student_id !== undefined || decoded.teacher_id !== undefined || decoded.staff_id !== undefined))) {
        throw new jwt.JsonWebTokenError("Invalid application identity");
      }

      // No cache: deletion, disabling and role changes take effect on the next
      // protected request. Never load password hashes or infer roles from email.
      const { Model, fields } = actors[type];
      const actor = await Model.findByPk(decoded.id, { attributes: fields });
      if (!actor) {
        return res.status(401).json({ success: false, message: "Token ไม่ถูกต้อง" });
      }
      const role = authorizeActor(actor, type);
      if (type === 'super_admin' && actor.teacher_id) return res.status(403).json({ message: 'Teacher membership ต้องใช้ Teacher session ที่ยืนยันรหัสผ่านใหม่' });
      if (type === 'super_admin' && decoded.session_version !== actor.session_version) return res.status(401).json({ message: 'Admin Session ถูกเพิกถอนแล้ว' });
      await checkAccountAccess(type, actor.id, decoded.iat);
      if (!legacyStudent && decoded.role !== role) {
        return res.status(403).json({ success: false, message: "บัญชีนี้ไม่มีสิทธิ์เข้าใช้งานบทบาทที่ระบุ" });
      }
      if (type === "student" && decoded.student_id !== actor.student_id) {
        return res.status(401).json({ success: false, message: "Token ไม่ถูกต้อง" });
      }

      if (type === 'teacher' && await require('../services/teacherPassword.policy').mustChangePassword(actor)) {
        const path = req.originalUrl?.split('?')[0];
        const allowed = path === '/api/teachers/account-security' && ['GET', 'POST'].includes(req.method)
          || path === '/api/teachers/account-security/logout' && req.method === 'POST';
        // A password prerequisite is distinct from revoked/invalid RBAC. Keep
        // the limited session so clients can complete the password screen.
        if (!allowed) return res.status(428).json({ success: false, code: 'TEACHER_PASSWORD_CHANGE_REQUIRED',
          message: 'กรุณาเปลี่ยนรหัสผ่านเริ่มต้นก่อนใช้งานระบบ', redirect: '/src/teacher_coop/first_password_change.html' });
      }
      req.user = { ...decoded, actor_type: type, role, ...(type === "student" ? { track: actor.track } : {}) };
      if (type === 'super_admin') req.superAdmin = actor;
      if (type === 'teacher' && decoded.admin_grant_id !== undefined) req.superAdmin = await resolveTeacherAdmin(req.user);
      return next();
    } catch (error) {

      if (error.name === "TokenExpiredError") {
        return res.status(401).json({
          success: false,
          message: "Token หมดอายุ กรุณาเข้าสู่ระบบใหม่",
        });
      }

      if (["JsonWebTokenError", "NotBeforeError"].includes(error.name)) {
        return res.status(401).json({
          success: false,
          message: "Token ไม่ถูกต้อง",
        });
      }

      if (error.code === "ACCOUNT_UNAUTHORIZED" && error.status === 403) {
        return res.status(403).json({ success: false, code: error.code, message: error.message });
      }

      return res.status(500).json({
        success: false,
        message: "เกิดข้อผิดพลาดในการตรวจสอบสิทธิ์",
      });
    }
  };
}

const authenticateToken = createAuthenticateToken();

function createRequireDepartmentStaff({ StaffModel = DepartmentStaff, registry = models, allowAdmin = false } = {}) {
  return async (req, res, next) => {
    if (allowAdmin) {
      try {
        req.staffActor = await require('../services/coopWorkspaceAccess').resolveStaffActor(registry, req.user);
        if (req.staffActor.role === 'department_staff') req.departmentStaff = req.staffActor.record;
        return next();
      } catch (error) { return res.status([401, 403].includes(error.status) ? error.status : 500).json({ success: false, message: error.status ? error.message : 'ไม่สามารถตรวจสิทธิ์พื้นที่เจ้าหน้าที่ได้' }); }
    }
    const staffId = req.user?.id;
    if (
      req.user?.actor_type !== DEPARTMENT_STAFF_ACTOR_TYPE ||
      req.user?.role !== DEPARTMENT_STAFF_ROLE ||
      req.user?.staff_id !== staffId ||
      typeof staffId !== "string"
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(staffId)
    ) {
      return res.status(403).json({
        success: false,
        message: "Department staff authorization is required",
      });
    }

    try {
      const staff = await StaffModel.findOne({
        where: { id: staffId, is_active: true },
        attributes: ["id"],
      });
      if (!staff) {
        return res.status(403).json({
          success: false,
          message: "Department staff authorization is required",
        });
      }
      req.departmentStaff = staff;
      return next();
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Unable to verify department staff authorization",
      });
    }
  };
}

const requireDepartmentStaff = createRequireDepartmentStaff();

function requireStudentActor(req, res, next) {
  const claims = req.user;
  if (typeof claims?.id !== "string" || typeof claims.student_id !== "string" || ![undefined, "student"].includes(claims.actor_type) || (claims.role !== undefined && claims.role !== "student")) {
    return res.status(403).json({ message: "Student authorization is required" });
  }
  return next();
}
function authenticateStudentToken(req, res, next) {
  return authenticateToken(req, res, () => requireStudentActor(req, res, next));
}

// Called after authenticateToken: track comes from the live Student row, not JWT/UI flags.
function requireCoopStudent(req, res, next) {
  return requireStudentActor(req, res, () => {
    if (req.user.track !== "co_op") return res.status(403).json({ success: false, code: "COOP_REQUIRED", message: "สำหรับนักศึกษาสหกิจศึกษาเท่านั้น" });
    return next();
  });
}

module.exports = {
  createAuthenticateToken,
  authenticateToken,
  createRequireDepartmentStaff,
  requireDepartmentStaff,
  requireStudentActor,
  authenticateStudentToken,
  requireCoopStudent,
};
