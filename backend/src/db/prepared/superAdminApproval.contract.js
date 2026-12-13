// PREPARED CONTRACT ONLY. Not a model, installer, migration runner or startup
// hook. No DDL is executed here; active model/integrity registration is unchanged.
const { constraints: existing } = require('../postgresIntegrity');
const { WorkflowError } = require('../../validators/roleWorkflow.validator');

function legacyExpression(name) {
  const definition = existing.find(item => item.table_name === 'coop_request_reviews' && item.name === name)?.definition;
  const parsed = typeof definition === 'string' && /^CHECK\s*\(([\s\S]*)\)(?:\s+NOT VALID)?$/.exec(definition);
  if (!parsed) throw Error('Missing reviewed approval CHECK contract');
  return parsed[1];
}
const legacyConstraints = Object.freeze(['coop_reviews_actor_check', 'coop_reviews_transition_check', 'coop_reviews_reason_check']
  .map(name => Object.freeze({ ...existing.find(item => item.table_name === 'coop_request_reviews' && item.name === name) })));
function reviewAttributes(D) {
  return {
    super_admin_id: { type: D.UUID, allowNull: true, references: { model: 'super_admins', key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' },
    review_stage: { type: D.STRING(32), allowNull: true },
    operation_id: { type: D.UUID, allowNull: true },
    command_sha256: { type: D.CHAR(64), allowNull: true },
  };
}
const legacy = "actor_role <> 'super_admin' AND super_admin_id IS NULL AND review_stage IS NULL AND operation_id IS NULL AND command_sha256 IS NULL";
const admin = "actor_role = 'super_admin' AND super_admin_id IS NOT NULL AND teacher_id IS NULL AND student_id IS NULL AND department_staff_id IS NULL AND review_stage IS NOT NULL AND review_stage IN ('advisor_review','department_head_review') AND operation_id IS NOT NULL AND command_sha256 IS NOT NULL AND command_sha256 ~ '^[0-9a-f]{64}$'";
const transition = "((review_stage='advisor_review' AND from_status='advisor_review' AND ((decision='approve' AND to_status='department_head_review') OR (decision='reject' AND to_status='rejected'))) OR (review_stage='department_head_review' AND from_status='department_head_review' AND ((decision='approve' AND to_status='approved') OR (decision='reject' AND to_status='rejected'))))";
const proposedConstraints = Object.freeze([
  { name: 'coop_reviews_super_admin_fk', definition: 'FOREIGN KEY (super_admin_id) REFERENCES public.super_admins(id) ON UPDATE RESTRICT ON DELETE RESTRICT' },
  { name: 'coop_reviews_actor_check', definition: `CHECK ((${legacy} AND (${legacyExpression('coop_reviews_actor_check')})) OR (${admin}))` },
  { name: 'coop_reviews_transition_check', definition: `CHECK ((${legacy} AND (${legacyExpression('coop_reviews_transition_check')})) OR (${admin} AND ${transition}))` },
  { name: 'coop_reviews_reason_check', definition: `CHECK ((${legacy} AND (${legacyExpression('coop_reviews_reason_check')})) OR (${admin} AND (reason IS NULL OR (length(btrim(reason)) BETWEEN 1 AND 2000 AND reason=btrim(reason))) AND (decision <> 'reject' OR reason IS NOT NULL)))` },
]);
const proposedIndexes = Object.freeze([
  { name: 'coop_reviews_admin_operation_unique', unique: true, fields: ['super_admin_id', 'operation_id'], predicate: 'super_admin_id IS NOT NULL' },
]);
// Association metadata only. No belongsTo()/Model registration runs here, so
// legacy readers cannot acquire an automatic join to a missing Admin column.
const proposedAssociations = Object.freeze([
  { type: 'belongsTo', target: 'SuperAdmin', foreignKey: 'super_admin_id', as: 'superAdminActor', onDelete: 'RESTRICT', onUpdate: 'RESTRICT' },
]);
const proposedHistoryGuards = Object.freeze({
  functions: [{ name: 'coop_reviews_history_guard', definition: "CREATE OR REPLACE FUNCTION public.coop_reviews_history_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Approval history is append-only'; END; $$" }],
  triggers: [
    { name: 'coop_reviews_history_immutable', definition: 'CREATE TRIGGER coop_reviews_history_immutable BEFORE UPDATE OR DELETE ON public.coop_request_reviews FOR EACH ROW EXECUTE FUNCTION public.coop_reviews_history_guard()' },
    { name: 'coop_reviews_history_no_truncate', definition: 'CREATE TRIGGER coop_reviews_history_no_truncate BEFORE TRUNCATE ON public.coop_request_reviews FOR EACH STATEMENT EXECUTE FUNCTION public.coop_reviews_history_guard()' },
  ],
});
const historyPolicy = Object.freeze({ status: 'APPROVED', mode: 'APPEND_ONLY',
  update: 'FORBIDDEN', delete: 'FORBIDDEN', truncate: 'FORBIDDEN',
  compensatingEvents: 'NEW_AUTHORIZED_EVENT_ONLY', correctionOperation: 'NOT_IMPLEMENTED',
  correctionSchemaAndTransition: 'SEPARATE_REVIEW_REQUIRED' });
function assertSchemaActivated() {
  // A future exact runtime verifier must replace this closed gate ONLY after
  // approved deployment, active Model/associations/integrity alignment, legacy
  // validation and downstream approval snapshot compatibility are complete.
  // Column existence or an environment flag is insufficient.
  throw Object.assign(new WorkflowError('Typed Admin Approval Schema และเอกสารปลายทางยังไม่พร้อมใช้งาน', 503), { code: 'ADMIN_APPROVAL_SCHEMA_NOT_ACTIVATED' });
}
module.exports = { legacyConstraints, reviewAttributes, proposedConstraints, proposedIndexes, proposedAssociations, proposedHistoryGuards, historyPolicy, assertSchemaActivated };
