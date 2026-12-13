const { createHash } = require('node:crypto');
const { Transaction } = require('sequelize');
const { approvalCommand } = require('../validators/superAdminApproval.validator');
const { approvalTransition } = require('./coopRequestApproval.rules');
const { reviewStage: stageOf } = require('./coopRequestApprovalHistory');
const policy = require('./superAdminApproval.policy');
const schema = require('../db/prepared/superAdminApproval.contract');
const activation = require('./superAdminApproval.activation');
const scope = require('./superAdminApproval.scope');
const { uuid } = require('../validators/roleWorkflow.validator');
const { reviewReadOptions, normalizeReview } = require('./coopRequestReview.compat');

const REVIEW_FIELDS = ['id', 'coop_request_id', 'actor_role', 'teacher_id', 'student_id', 'department_staff_id',
  'super_admin_id', 'review_stage', 'operation_id', 'command_sha256', 'from_status', 'to_status', 'decision', 'reason', 'createdAt'];
function fingerprint(command) {
  // Explicit stable field order; no credentials/session claims in the digest.
  return createHash('sha256').update(JSON.stringify([
    command.request_id, command.operation_id, command.stage, command.decision,
    command.reason, command.expected_status, command.expected_updated_at,
  ])).digest('hex');
}
function assertHistory(rows, command) {
  const decisions = rows.filter(row => ['approve', 'reject'].includes(row.decision));
  const ownStage = decisions.filter(row => stageOf(row) === command.stage);
  if (ownStage.length || rows.some(row => row.decision === 'cancel' || row.decision === 'reject')) {
    policy.fail('คำร้องมีผลพิจารณาแล้ว กรุณาโหลดประวัติล่าสุด', 409, 'ADMIN_APPROVAL_HISTORY_CONFLICT');
  }
  if (command.stage === 'advisor_review') {
    if (decisions.length) policy.fail('ประวัติไม่ตรงกับขั้นที่ 1', 409, 'ADMIN_APPROVAL_HISTORY_CONFLICT');
    return;
  }
  // D02 intentionally has NO different-person/actor requirement. A committed
  // first-stage review by the same Admin is valid; no recursive auto-approval.
  const first = decisions.filter(row => stageOf(row) === 'advisor_review'
    && row.from_status === 'advisor_review' && row.to_status === 'department_head_review' && row.decision === 'approve');
  if (first.length !== 1 || decisions.length !== 1) {
    policy.fail('ต้องมีผลอนุมัติขั้นที่ 1 ที่สมบูรณ์ก่อนขั้นที่ 2', 409, 'ADMIN_APPROVAL_STAGE1_REQUIRED');
  }
}
function receipt(row, replayed) {
  // to_status is this operation's historical result, not a claim about the
  // current request state after a subsequent stage has been committed.
  return { request_id: row.coop_request_id, review_id: row.id, operation_id: row.operation_id,
    stage: row.review_stage, decision: row.decision, from_status: row.from_status,
    to_status: row.to_status, acted_at: row.createdAt, replayed };
}
function safeError(error) {
  if ([400, 401, 403, 404, 409, 428, 503].includes(error.status)) return error;
  const pg = error.original?.code || error.parent?.code;
  const conflict = ['23505', '55P03', '40P01', '40001'].includes(pg) || error.name === 'SequelizeUniqueConstraintError';
  const status = conflict ? 409 : ['42P01', '42703', '57014'].includes(pg) ? 503 : 500;
  return Object.assign(Error(conflict ? 'ข้อมูลขัดแย้ง กรุณาโหลดสถานะล่าสุดก่อนยืนยันใหม่' : 'ยังไม่สามารถบันทึกผลพิจารณาได้ กรุณาโหลดสถานะล่าสุด'),
    { status, code: conflict ? 'ADMIN_APPROVAL_CONFLICT' : 'ADMIN_APPROVAL_UNAVAILABLE' });
}
function createSuperAdminApprovalService(models, { now = Date.now } = {}) {
  async function execute(claims, requestId, input) {
    // Closed source gates run BEFORE opening a transaction or accessing DB.
    // No route imports this service. Approved D01/D08 planning does not activate
    // writes; no env/client switch or permission alone can open this gate.
    activation.assertWriteActivated();
    policy.assertPolicyApproved();
    const command = approvalCommand(requestId, input), digest = fingerprint(command);
    schema.assertSchemaActivated();
    let committing = false;
    try {
      return await models.sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED }, async transaction => {
        await models.sequelize.query("SET LOCAL lock_timeout = '5s'", { transaction });
        await models.sequelize.query('SELECT pg_advisory_xact_lock(63828018)', { transaction });
        const authorization = await policy.authorizeOperation(models, claims, command, transaction, now());
        const { principal } = authorization;
        if (!await principal.comparePassword(input.password)) {
          policy.fail('รหัสผ่านยืนยันไม่ถูกต้อง', 403, 'ADMIN_APPROVAL_PASSWORD_REQUIRED');
        }
        const reference = await models.CoopRequest.findByPk(command.request_id, { attributes: ['student_id', 'job_posting_id'], transaction });
        if (!reference) policy.fail('ไม่พบคำร้อง', 404, 'ADMIN_APPROVAL_NOT_FOUND');
        await require('./jobCapacity.service').lockRequestJob(models, reference, transaction);
        // Same Student -> Request order as submission, advisor updates and the
        // existing Teacher/Head reviewer. Relationship changes must serialize.
        const student = await models.Student.findByPk(reference.student_id, {
          attributes: ['id', 'advisor_teacher_id', 'coop_advisor_teacher_id'], transaction, lock: transaction.LOCK.UPDATE,
        });
        const request = await models.CoopRequest.findByPk(command.request_id, { transaction, lock: transaction.LOCK.UPDATE });
        if (!student || !request || request.student_id !== student.id) {
          policy.fail('คำร้องหรือเจ้าของเปลี่ยนแล้ว', 409, 'ADMIN_APPROVAL_CONFLICT');
        }
        const advisor = student.advisor_teacher_id ? await models.Teacher.findByPk(student.advisor_teacher_id, {
          attributes: ['id', 'department', 'status', 'is_department_head'], transaction, lock: transaction.LOCK.SHARE,
        }) : null;
        const scoped = await policy.authorizeScope({ models, principal, claims, command, student, request, advisor, transaction });
        policy.assertSession(claims, now());

        const duplicate = await models.CoopRequestReview.findOne({
          where: { super_admin_id: principal.id, operation_id: command.operation_id },
          attributes: REVIEW_FIELDS, transaction, lock: transaction.LOCK.UPDATE,
        });
        if (duplicate) {
          if (duplicate.coop_request_id !== command.request_id || duplicate.command_sha256 !== digest) {
            policy.fail('Operation ID นี้ใช้กับคำสั่งอื่นแล้ว', 409, 'ADMIN_APPROVAL_OPERATION_CONFLICT');
          }
          // Reauthorization precedes replay; replay writes no review/audit.
          return receipt(duplicate, true);
        }
        if (request.status !== command.expected_status || request.status !== command.stage
          || new Date(request.updatedAt).toISOString() !== command.expected_updated_at) {
          policy.fail('สถานะคำร้องเปลี่ยนแล้ว กรุณาโหลดและยืนยันใหม่', 409, 'ADMIN_APPROVAL_STALE_REQUEST');
        }
        const history = await models.CoopRequestReview.findAll({
          where: { coop_request_id: request.id }, attributes: REVIEW_FIELDS,
          order: [['created_at', 'ASC'], ['id', 'ASC']], transaction, lock: transaction.LOCK.SHARE,
        });
        assertHistory(history, command);
        const from = request.status, to = approvalTransition(from, command.decision);
        policy.assertSession(claims, now());
        await request.update({ status: to }, { fields: ['status'], transaction });
        const review = await models.CoopRequestReview.create({
          coop_request_id: request.id, actor_role: 'super_admin', super_admin_id: principal.id,
          teacher_id: null, student_id: null, department_staff_id: null,
          review_stage: command.stage, operation_id: command.operation_id, command_sha256: digest,
          from_status: from, to_status: to, decision: command.decision, reason: command.reason,
        }, { transaction });
        await models.AdminAuditLog.create({
          actor_id: principal.id, action: 'coop-request.review', target_type: 'coop_request', target_id: request.id,
          changes: { review_id: review.id, operation_id: command.operation_id, stage: command.stage,
            decision: command.decision, from_status: from, to_status: to, reason: command.reason,
            authenticated_identity: { actor_type: claims.actor_type, id: claims.id },
            authorization: policy.authorizationAuditContext(authorization, scoped),
            responsibility: { class_advisor_teacher_id: student.advisor_teacher_id ?? null,
              project_advisor_teacher_id: student.coop_advisor_teacher_id ?? null, department: advisor?.department ?? null } },
        }, { transaction });
        policy.assertSession(claims, now());
        const result = receipt(review, false);
        committing = true;
        return result;
      });
    } catch (error) {
      if (committing) {
        throw Object.assign(Error('ยังยืนยันผล Commit ไม่ได้ กรุณาโหลดสถานะและตรวจ Operation ID เดิมก่อนลองใหม่'),
          { status: 503, code: 'ADMIN_APPROVAL_COMMIT_UNCERTAIN', operation_id: command.operation_id });
      }
      throw safeError(error);
    }
  }
  async function history(claims, requestId) {
    // Prepared, unmounted read operation. Missing authoritative scope storage
    // closes it BEFORE database access; existing Workspace reads stay unchanged.
    policy.assertPolicyApproved(); policy.assertSession(claims, now());
    scope.assertScopeStorageInstalled();
    uuid(requestId, 'request id');
    try {
      return await models.sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ, readOnly: true }, async transaction => {
        const command = { stage: 'history' };
        const { principal } = await policy.authorizeOperation(models, claims, command, transaction, now());
        const request = await models.CoopRequest.findByPk(requestId, { attributes: ['id', 'student_id'], transaction });
        if (!request) policy.fail('ไม่พบคำร้อง', 404, 'ADMIN_APPROVAL_NOT_FOUND');
        const student = await models.Student.findByPk(request.student_id, { attributes: ['id', 'advisor_teacher_id', 'coop_advisor_teacher_id'], transaction });
        const advisor = student?.advisor_teacher_id ? await models.Teacher.findByPk(student.advisor_teacher_id, { attributes: ['id', 'department'], transaction }) : null;
        await policy.authorizeScope({ models, principal, claims, command, student, request, advisor, transaction });
        const reviews = await models.CoopRequestReview.findAll({ where: { coop_request_id: request.id }, ...reviewReadOptions(models),
          order: [['created_at', 'ASC'], ['id', 'ASC']], transaction });
        policy.assertSession(claims, now());
        return { request_id: request.id, reviews: reviews.map(normalizeReview) };
      });
    } catch (error) { throw safeError(error); }
  }
  return { execute, history };
}
module.exports = { createSuperAdminApprovalService };
