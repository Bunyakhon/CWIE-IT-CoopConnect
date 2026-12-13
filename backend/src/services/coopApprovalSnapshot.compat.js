const { WorkflowError, uuid } = require('../validators/roleWorkflow.validator');
const { normalizeReview, reviewStage } = require('./coopRequestReview.compat');
const { APPROVAL_TARGETS } = require('./coopRequestApproval.rules');

const id = value => { try { return uuid(value).toLowerCase(); } catch { return null; } };
const plain = value => value?.get ? value.get({ plain: true }) : value;
const instant = value => {
  if (value == null || value === '') return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
};
function legacyApprover(entry, role) {
  const teacherId = id(entry?.teacher_id), actedAt = instant(entry?.approved_at);
  return { actual_actor: { type: teacherId ? 'teacher' : 'unresolved', id: teacherId,
    authority_role: role, display_name: entry?.name || null }, approved_at: actedAt,
    reference_status: teacherId && actedAt ? 'consistent' : 'unresolved', source: 'legacy_teacher_snapshot' };
}
function typedApprover(entry, stage) {
  const actor = entry?.actual_actor, actorId = id(actor?.id), reviewId = id(entry?.review_id);
  const expectedRole = stage === 'advisor_review' ? 'teacher' : 'department_head';
  const typeValid = (actor?.type === 'super_admin' && actor.authority_role === 'super_admin')
    || (actor?.type === 'teacher' && actor.authority_role === expectedRole);
  const actedAt = instant(entry?.approved_at);
  const consistent = typeValid && !!actorId && !!reviewId && !!actedAt && entry.stage === stage
    && entry.decision === 'approve' && entry.from_status === stage && entry.to_status === APPROVAL_TARGETS[stage];
  return { review_id: reviewId, stage: entry?.stage ?? null,
    actual_actor: { type: consistent ? actor.type : 'unresolved', id: consistent ? actorId : null,
      authority_role: actor?.authority_role ?? null, display_name: typeof actor?.display_name === 'string' ? actor.display_name : null },
    approved_at: actedAt, reference_status: consistent ? 'consistent' : 'unresolved', source: 'typed_approval_snapshot_v2' };
}
function readApprovalSnapshot(snapshot) {
  const saved = snapshot && typeof snapshot === 'object' ? snapshot : {};
  const version = saved.approval_schema_version ?? 1;
  if (![1, 2].includes(version)) return { version, supported: false, class: null, head: null };
  return { version, supported: true,
    class: version === 1 ? legacyApprover(saved.approval?.class, 'teacher') : typedApprover(saved.approval?.class, 'advisor_review'),
    head: version === 1 ? legacyApprover(saved.approval?.head, 'department_head') : typedApprover(saved.approval?.head, 'department_head_review') };
}
function documentApprovalCompatibility(input) {
  const document = plain(input) || {}, snapshot = document.snapshot || {}, metadata = document.metadata || {};
  const evidence = readApprovalSnapshot(snapshot);
  return { evidence,
    subject: { coop_request_id: snapshot.subject?.coop_request_id ?? snapshot.request?.id ?? null,
      student_id: snapshot.subject?.student_id ?? snapshot.request?.student_id ?? snapshot.student?.id ?? null },
    responsibility: { class_advisor_teacher_id: snapshot.responsibility?.class_advisor_teacher_id ?? snapshot.student?.advisor_teacher_id ?? null,
      project_advisor_teacher_id: snapshot.responsibility?.project_advisor_teacher_id ?? snapshot.student?.coop_advisor_teacher_id ?? null },
    recorded_by: { creator_staff_id: document.created_by ?? null,
      updater_staff_id: document.updated_by ?? document.department_staff_id ?? null },
    authorized_signatory: { name: metadata.signatory_name ?? null, position: metadata.signatory_position ?? null,
      source: 'saved_document_metadata', authority_status: 'NOT_VERIFIED_BY_CURRENT_SCHEMA' },
    generation_compatibility: evidence.version === 1 && evidence.supported ? 'LEGACY_SERVICE_GUARDS_UNCHANGED' : 'PENDING_POLICY_AND_TEMPLATE' };
}
function prepareApprovalSnapshotV2({ request, student, reviews }) {
  // PREPARATION ONLY: never called by document mutate/render. This builds new
  // evidence without changing saved snapshots, rendered HTML, checksums or
  // signatory metadata. It does not grant authority to generate/sign a letter.
  const requestId = id(request?.id), studentId = id(student?.id);
  const invalid = () => {
    throw Object.assign(new WorkflowError('หลักฐานอนุมัติไม่ครบหรือกำกวมสำหรับ Snapshot รุ่นใหม่', 409), { code: 'APPROVAL_SNAPSHOT_EVIDENCE_REQUIRED' });
  };
  if (!requestId || !studentId || id(request?.student_id) !== studentId || !Array.isArray(reviews)) invalid();
  const history = reviews.map(normalizeReview);
  if (history.some(row => id(row.coop_request_id) !== requestId || ['reject', 'cancel'].includes(row.decision))
    || history.filter(row => row.decision === 'approve').length !== 2) invalid();
  function approval(stage) {
    const stageDecisions = history.filter(row => (reviewStage(row) === stage || row.from_status === stage)
      && ['approve', 'reject'].includes(row.decision));
    const matches = history.filter(row => reviewStage(row) === stage && row.decision === 'approve'
      && row.from_status === stage && row.to_status === APPROVAL_TARGETS[stage]);
    const row = matches[0];
    if (stageDecisions.length !== 1 || matches.length !== 1
      || !id(row?.id) || !instant(row?.createdAt)) {
      invalid();
    }
    return { review_id: row.id, stage, decision: row.decision, from_status: row.from_status, to_status: row.to_status,
      actual_actor: { ...row.actual_actor }, approved_at: instant(row.createdAt) };
  }
  const first = approval('advisor_review'), second = approval('department_head_review');
  if (id(first.review_id) === id(second.review_id) || second.approved_at < first.approved_at) invalid();
  return { approval_schema_version: 2, subject: { coop_request_id: requestId, student_id: studentId },
    approval: { class: first, head: second },
    responsibility: { class_advisor_teacher_id: student.advisor_teacher_id ?? null,
      project_advisor_teacher_id: student.coop_advisor_teacher_id ?? null } };
}
module.exports = { readApprovalSnapshot, documentApprovalCompatibility, prepareApprovalSnapshotV2 };
