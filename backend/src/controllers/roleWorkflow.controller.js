const {
  createRoleWorkflowService,
} = require("../services/roleWorkflow.service");
function handler(action, { teacherDirectory = false } = {}) {
  return async (req, res) => {
    try {
      return res.json({ success: true, data: await action(req) });
    } catch (error) {
      const status = [400, 401, 403, 404, 409, 503].includes(error.status)
        ? error.status
        : error.name === "SequelizeUniqueConstraintError" ||
            ["40001", "40P01"].includes(error.parent?.code)
          ? 409
          : error.name === "SequelizeValidationError"
            ? 400
            : 500;
      return res
        .status(status)
        .json({
          success: false,
          ...(teacherDirectory && ['first_name', 'last_name', 'first_name_en', 'last_name_en', 'academic_title', 'major'].includes(error.field) ? { field: error.field } : {}),
          ...(error.code?.startsWith('C04_') ? { code: error.code, ...(error.eligibility ? { eligibility: error.eligibility } : {}) } : {}),
          ...([400, 409, 503].includes(status) && error.code?.startsWith('F02_') ? { code: error.code } : {}),
          message:
            error.status === status
              ? error.message
              : status === 409
                ? "Conflicting update; refresh and try again"
                : status === 400
                  ? "Invalid input"
                  : "Unable to complete workflow operation",
        });
    }
  };
}
function createRoleWorkflowController(service = createRoleWorkflowService(), registry = require('../models')) {
  const staffService = req => createRoleWorkflowService(registry, { staffClaims: req.user });
  const privateRead = action => {
    const read = handler(action);
    return (req, res) => { res.set('Cache-Control', 'private, no-store'); return read(req, res); };
  };
  const roleHandler = (role, action) =>
    handler((req) => action(req, req.user.id, role));
  return {
    profile: (role) =>
      role === 'department_staff' ? privateRead(req => staffService(req).profile(role, req.user.id))
        : roleHandler(role, (req, id) => service.profile(role, id)),
    listRequests: (role) =>
      role === 'department_staff' ? privateRead(req => staffService(req).listRequests(role, req.user.id, req.query))
        : roleHandler(role, (req, id) => service.listRequests(role, id, req.query)),
    requestDetail: (role) =>
      role === 'department_staff' ? privateRead(req => staffService(req).requestDetail(role, req.user.id, req.params.id)) : roleHandler(role, (req, id) =>
        service.requestDetail(role, id, req.params.id),
      ),
    reviewRequest: (role, decision) =>
      roleHandler(role, (req, id) =>
        (role === 'department_staff' ? staffService(req) : service).reviewRequest(role, id, req.params.id, decision, req.body),
      ),
    previewHeadBulkApproval: privateRead(req => service.previewHeadBulkApproval(req.user)),
    approveHeadBulk: privateRead(req => service.approveHeadBulk(req.user, req.body)),
    listJobs: handler((req) => staffService(req).listJobs(req.user.id, req.query)),
    jobDetail: handler((req) => staffService(req).jobDetail(req.user.id, req.params.id)),
    reviewJob: (decision) =>
      handler((req) =>
        staffService(req).reviewJob(req.user, req.params.id, decision, req.body),
      ),
    listTeachers: privateRead((req) =>
      service.listTeachers(req.user.id, req.query),
    ),
    teacherSummary: privateRead(req => service.teacherSummary(req.user.id, req.query)),
    listStaffTeachers: privateRead(req => staffService(req).listStaffTeachers(req.user.id, req.query)),
    staffTeacherDetail: privateRead(req => staffService(req).staffTeacherDetail(req.user.id, req.params.id)),
    headTeacherDetail: (req, res) => { res.set('Cache-Control', 'private, no-store'); return handler(req => service.headTeacherDetail(req.user.id, req.params.id, req.user), { teacherDirectory: true })(req, res); },
    updateTeacher: (req, res) => { res.set('Cache-Control', 'private, no-store'); return handler(req =>
      service.updateTeacher(req.user.id, req.params.id, req.body, { claims: req.user, version: req.get('If-Match') }), { teacherDirectory: true })(req, res); },
    updateOwnProfile: role => roleHandler(role, (req, id) => service.updateOwnProfile(role, id, req.body)),
    profileOptions: role => roleHandler(role, (req, id) => service.profileOptions(role, id)),
    assignProjectAdvisor: handler((req) =>
      service.assignProjectAdvisor(req.user.id, req.params.id, req.body, req.user),
    ),
  };
}
module.exports = { createRoleWorkflowController };
