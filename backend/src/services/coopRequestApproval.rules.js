const { WorkflowError } = require('../validators/roleWorkflow.validator');

// Existing business stages, independent of the identity performing a review.
// These rules describe transitions only; they never authorize an actor.
const APPROVAL_TARGETS = Object.freeze({
  advisor_review: 'department_head_review',
  department_head_review: 'approved',
});

const ROLE_APPROVAL_STAGES = Object.freeze({
  teacher: Object.freeze({ from: Object.freeze(['advisor_review']), next: APPROVAL_TARGETS.advisor_review }),
  department_head: Object.freeze({ from: Object.freeze(['department_head_review']), next: APPROVAL_TARGETS.department_head_review }),
});

function approvalTransition(stage, decision) {
  if (!Object.hasOwn(APPROVAL_TARGETS, stage) || !['approve', 'reject'].includes(decision)) {
    throw new WorkflowError('Unsupported approval stage or decision');
  }
  return decision === 'reject' ? 'rejected' : APPROVAL_TARGETS[stage];
}

module.exports = { APPROVAL_TARGETS, ROLE_APPROVAL_STAGES, approvalTransition };
