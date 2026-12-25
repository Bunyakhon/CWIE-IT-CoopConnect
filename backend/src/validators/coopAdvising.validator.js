const { object, uuid, text, WorkflowError } = require('./roleWorkflow.validator');
const TYPES = ['project_advisor', 'supervisor'];
const STATES = ['pending', 'confirmed', 'rejected', 'superseded', 'cancelled'];
const fail = (message, status = 400) => { throw new WorkflowError(message, status); };
function version(body) {
  if (!Number.isSafeInteger(body.expected_version) || body.expected_version < 1) fail('expected_version is required');
  return body.expected_version;
}
function request(body, update = false) {
  object(body, update ? ['teacher_id', 'academic_period_id', 'reason', 'expected_version'] : ['student_id', 'teacher_id', 'assignment_type', 'academic_period_id', 'reason']);
  const result = { teacher_id: uuid(body.teacher_id, 'teacher_id') };
  if (!update) {
    result.student_id = uuid(body.student_id, 'student_id');
    if (!TYPES.includes(body.assignment_type)) fail('Invalid assignment_type');
    result.assignment_type = body.assignment_type;
  } else { version(body); result.reason = text(body.reason, 'reason', 2000); }
  if (body.academic_period_id !== undefined) result.academic_period_id = uuid(body.academic_period_id, 'academic_period_id');
  if (!update && body.reason != null) result.reason = text(body.reason, 'reason', 2000);
  return result;
}
function decision(body, reasonRequired = false) {
  object(body, ['expected_version', 'reason']); version(body);
  return body.reason == null && !reasonRequired ? null : text(body.reason, 'reason', 2000);
}
function studentAdvisorSelection(body) {
  object(body, ['teacher_id', 'expected_pending']);
  const teacher_id = uuid(body.teacher_id, 'teacher_id');
  if (body.expected_pending === null) return { teacher_id, expected_pending: null };
  const pending = object(body.expected_pending, ['id', 'version']);
  return { teacher_id, expected_pending: { id: uuid(pending.id, 'expected_pending.id'),
    version: version({ expected_version: pending.version }) } };
}
function query(body = {}, { chairman = false } = {}) {
  object(body, ['search', 'page', 'limit', 'program', 'academic_period_id', 'assignment_type', 'status', 'teacher_id', 'student_id', 'unassigned', 'chairman_only'], { empty: true });
  const integer = (value, fallback, max) => {
    if (value === undefined) return fallback;
    if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value) || Number(value) > max) fail('Invalid pagination');
    return Number(value);
  };
  const page = integer(body.page, 1, 10000), limit = integer(body.limit, 25, 100);
  const result = { page, limit, offset: (page - 1) * limit };
  if (body.search !== undefined) {
    if (typeof body.search !== 'string' || body.search.length > 100) fail('Invalid search');
    result.search = body.search.trim();
  }
  if (body.program !== undefined && !['IT', 'INE'].includes(body.program)) fail('Invalid program');
  if (body.assignment_type !== undefined && !TYPES.includes(body.assignment_type)) fail('Invalid assignment_type');
  if (body.status !== undefined && !(chairman ? ['active', 'cancelled'] : STATES).includes(body.status)) fail('Invalid status');
  if (body.unassigned !== undefined && !['true', 'false'].includes(body.unassigned)) fail('Invalid unassigned');
  if (body.chairman_only !== undefined && !['true', 'false'].includes(body.chairman_only)) fail('Invalid chairman_only');
  for (const key of ['academic_period_id', 'teacher_id', 'student_id']) if (body[key] !== undefined) uuid(body[key], key);
  return { ...body, ...result };
}
module.exports = { TYPES, STATES, WorkflowError, fail, object, uuid, text, version, request, decision, studentAdvisorSelection, query };
