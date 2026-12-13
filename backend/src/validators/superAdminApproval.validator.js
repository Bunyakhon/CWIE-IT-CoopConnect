const { WorkflowError, uuid, decisionPayload } = require('./roleWorkflow.validator');
const { privilegedBody } = require('../services/superAdmin.policy');
const { APPROVAL_TARGETS, approvalTransition } = require('../services/coopRequestApproval.rules');

// PREPARATION ONLY: no route/controller imports this module. Validation is not
// authorization, password verification, schema readiness or replay protection.
// D02 allows the same Admin in two sequential commands. D01 scope and schema
// activation remain blocked; parsing this command never enables a writer.
function invalid(message, status = 400, code = 'ADMIN_APPROVAL_INVALID_COMMAND') {
  throw Object.assign(new WorkflowError(message, status), { code });
}

function approvalCommand(requestId, body) {
  uuid(requestId, 'request id');
  privilegedBody(body, [
    'stage', 'decision', 'reason', 'expected_status', 'expected_updated_at', 'operation_id',
  ]);
  if (typeof body.stage !== 'string' || !Object.hasOwn(APPROVAL_TARGETS, body.stage)) {
    invalid('กรุณาระบุขั้นพิจารณาคำร้องที่ระบบรองรับ');
  }
  if (!['approve', 'reject'].includes(body.decision)) {
    invalid('รองรับเฉพาะการอนุมัติหรือไม่อนุมัติในขั้นที่ระบุ');
  }
  if (body.expected_status === undefined || body.expected_updated_at === undefined) {
    invalid('กรุณาโหลดสถานะคำร้องล่าสุดก่อนยืนยัน', 428, 'ADMIN_APPROVAL_PRECONDITION_REQUIRED');
  }
  if (body.expected_status !== body.stage) {
    invalid('สถานะที่คาดหวังต้องตรงกับขั้นพิจารณาที่เลือก');
  }
  const timestamp = body.expected_updated_at;
  if (typeof timestamp !== 'string'
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(timestamp)
    || !Number.isFinite(Date.parse(timestamp))
    || new Date(timestamp).toISOString() !== timestamp) {
    invalid('กรุณาระบุเวลาปรับปรุงคำร้องล่าสุดในรูปแบบที่ระบบส่งให้');
  }
  // D02: same-person sequential approval does not itself require an override
  // reason. Reuse the existing rejection/optional approval reason contract.
  const reason = decisionPayload({ reason: body.reason }, body.decision);
  if (reason?.includes('\0')) invalid('เหตุผลมีอักขระที่ไม่รองรับ');

  // Keep credentials and client-supplied identity out of the command/audit DTO.
  // The future service must verify the original password against its live
  // server-resolved principal, then lock/recheck state and write both audits.
  return Object.freeze({
    request_id: requestId.toLowerCase(),
    operation_id: uuid(body.operation_id, 'operation id').toLowerCase(),
    stage: body.stage,
    decision: body.decision,
    reason,
    expected_status: body.expected_status,
    expected_updated_at: timestamp,
    to_status: approvalTransition(body.stage, body.decision),
  });
}

module.exports = { approvalCommand };
