// Prepared controller only: intentionally NOT mounted by any router.
function preparedHandler(action, fallbackMessage) {
  return async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try {
      const result = await action(req);
      res.json({ success: true, data: result });
    } catch (error) {
      const status = [400, 401, 403, 404, 409, 428, 503].includes(error.status) ? error.status : 500;
      res.status(status).json({ success: false, code: status === 500 ? 'ADMIN_APPROVAL_ERROR' : error.code || 'ADMIN_APPROVAL_ERROR',
        message: status === 500 ? fallbackMessage : error.message,
        ...(error.code === 'ADMIN_APPROVAL_COMMIT_UNCERTAIN' ? { operation_id: error.operation_id } : {}) });
    }
  };
}
function createSuperAdminApprovalController(service) {
  return preparedHandler(req => service.execute(req.user, req.params.id, req.body), 'ไม่สามารถบันทึกผลพิจารณาได้');
}
function createSuperAdminApprovalHistoryController(service) {
  return preparedHandler(req => service.history(req.user, req.params.id), 'ไม่สามารถอ่านประวัติคำร้องได้');
}
module.exports = { createSuperAdminApprovalController, createSuperAdminApprovalHistoryController };
