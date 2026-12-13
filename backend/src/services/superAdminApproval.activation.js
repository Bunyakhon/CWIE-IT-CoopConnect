const { WorkflowError } = require('../validators/roleWorkflow.validator');
const STATUS = Object.freeze({ approvalWrite: 'DISABLED', route: 'NOT_MOUNTED', grants: 'NOT_ACTIVATED' });
function assertWriteActivated() {
  // Owner approved POLICY, not deployment/verification/activation. This guard
  // has no env, payload, constructor option or permission-based bypass.
  throw Object.assign(new WorkflowError('Admin Approval Write ยังไม่เปิดใช้งาน ต้องผ่าน Schema/Scope/Verification และได้รับอนุญาต Activate ก่อน', 503),
    { code: 'ADMIN_APPROVAL_DISABLED' });
}
module.exports = { STATUS, assertWriteActivated };
