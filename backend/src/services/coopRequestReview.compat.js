const { uuid } = require('../validators/roleWorkflow.validator');

// "consistent" describes reference shape only, not authentication, live
// permissions, deployed FK validation or document/signature authority.

// Fixed legacy attributes remain valid before and after the proposed expansion.
const LEGACY_FIELDS = Object.freeze(['id', 'coop_request_id', 'actor_role', 'teacher_id', 'student_id',
  'department_staff_id', 'from_status', 'to_status', 'decision', 'reason', 'createdAt']);
const plain = row => row?.get ? row.get({ plain: true }) : row;
const key = value => {
  if (value == null) return null;
  try { return uuid(value).toLowerCase(); } catch { return null; }
};
function reviewReadOptions(models) {
  // A PostgreSQL composite row can be converted to JSON even when optional
  // columns do not exist. Extract ONLY approved public review metadata. No
  // query of r.super_admin_id/review_stage, SELECT *, catalog probe or Admin
  // credential join is needed. The alias is the trusted root Model name used
  // by direct findAll and separate hasMany review queries, never Client input.
  const alias = models.sequelize.getQueryInterface().queryGenerator.quoteIdentifier(models.CoopRequestReview.name);
  const typed = models.sequelize.literal(`jsonb_build_object('super_admin_id', to_jsonb(${alias})->'super_admin_id', 'review_stage', to_jsonb(${alias})->'review_stage')`);
  return {
    attributes: [...LEGACY_FIELDS, [typed, 'actor_compat']],
    include: [
      { model: models.Teacher, as: 'teacher', attributes: ['id', 'academic_title', 'first_name', 'last_name'] },
      { model: models.DepartmentStaff, as: 'staff', attributes: ['id', 'first_name', 'last_name'] },
    ],
  };
}
function actorDescriptor(input) {
  const row = plain(input) || {}, compat = row.actor_compat || {};
  const adminValue = row.super_admin_id ?? compat.super_admin_id ?? null;
  const stageValue = row.review_stage ?? compat.review_stage ?? null;
  const ids = { student: row.student_id ?? null, teacher: row.teacher_id ?? null,
    department_staff: row.department_staff_id ?? null, super_admin: adminValue };
  const type = row.actor_role === 'department_head' ? 'teacher' : row.actor_role;
  const supported = ['student', 'teacher', 'department_staff', 'super_admin'].includes(type);
  const populated = Object.values(ids).filter(value => value !== null).length;
  const id = supported ? key(ids[type]) : null;
  const typedConflict = (row.super_admin_id != null && compat.super_admin_id != null && key(row.super_admin_id) !== key(compat.super_admin_id))
    || (row.review_stage != null && compat.review_stage != null && row.review_stage !== compat.review_stage);
  const stageValid = type === 'super_admin'
    ? ['advisor_review', 'department_head_review'].includes(stageValue) || (row.decision === 'cancel' && stageValue === null)
    : stageValue === null;
  const consistent = supported && populated === 1 && !!id && stageValid && !typedConflict;
  const person = type === 'teacher' ? row.teacher : type === 'department_staff' ? row.staff : null;
  const displayName = person ? [person.academic_title, person.first_name, person.last_name].filter(Boolean).join(' ') || null : null;
  return { type: consistent ? type : 'unresolved', id: consistent ? id : null,
    authority_role: row.actor_role || null, display_name: consistent ? displayName : null,
    reference_status: consistent ? 'consistent' : 'unresolved' };
}
function normalizeReview(input) {
  const row = plain(input) || {}, compat = row.actor_compat || {};
  const actual = actorDescriptor(row);
  const result = { ...row, actual_actor: actual,
    super_admin_id: row.super_admin_id ?? compat.super_admin_id ?? null,
    review_stage: row.review_stage ?? compat.review_stage ?? null };
  delete result.actor_compat;
  // Keep legacy fields/associations unchanged. Unknown/mixed actor references
  // are visible as unresolved; never relabel a responsible Teacher as actor.
  return result;
}
function reviewStage(input) {
  const row = normalizeReview(input);
  if (row.actual_actor.reference_status !== 'consistent') return null;
  if (row.actor_role === 'super_admin') return row.review_stage;
  if (row.actor_role === 'teacher') return 'advisor_review';
  if (row.actor_role === 'department_head') return 'department_head_review';
  return null;
}
function actorLabel(input) {
  const actor = actorDescriptor(input);
  if (actor.reference_status !== 'consistent') return 'ไม่สามารถระบุตัวผู้ดำเนินการจากข้อมูลอ้างอิงได้';
  return `${actor.authority_role === 'super_admin' ? 'Super Admin' : actor.authority_role} · ${actor.display_name || actor.id}`;
}
module.exports = { LEGACY_FIELDS, reviewReadOptions, actorDescriptor, normalizeReview, reviewStage, actorLabel };
