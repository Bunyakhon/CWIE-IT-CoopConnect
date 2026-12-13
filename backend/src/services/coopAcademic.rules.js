const { WorkflowError, object, uuid } = require('../validators/roleWorkflow.validator');
const { normalizeNewCourseGrade, GRADE_OPTIONS } = require('./coopPrerequisites');
// Confirmed by the user: before document issuance, including approved requests.
const UPDATE_STATUSES = Object.freeze(['advisor_review', 'department_head_review', 'approved']);
function updateWindow(request) {
  return UPDATE_STATUSES.includes(request.status) && !request.document_issued_at && !request.started_at;
}
function normalizeAcademicUpdate(body) {
  object(body, ['status', 'grade', 'expected_revision', 'expected_request_status', 'operation_id']);
  if (!['passed', 'failed'].includes(body.status)) throw new WorkflowError('ระบุผลการเรียนจริงเป็นผ่านแล้วหรือไม่ผ่าน');
  const grade = normalizeNewCourseGrade(body.status, body.grade);
  if (!Number.isSafeInteger(body.expected_revision) || body.expected_revision < 0 || body.expected_revision >= 2147483647) throw new WorkflowError('กรุณาโหลดผลการเรียนล่าสุดก่อนบันทึก');
  if (!UPDATE_STATUSES.includes(body.expected_request_status)) throw new WorkflowError('สถานะคำร้องไม่เปิดให้อัปเดตผลการเรียน');
  uuid(body.operation_id, 'operation_id');
  return { ...body, grade };
}
function academicSummary(request, original, events = [], { available = false, revision = 0, history = false } = {}) {
  const latest = new Map();
  for (const event of events) { const old = latest.get(event.course_code); if (!old || event.revision > old.revision) latest.set(event.course_code, event); }
  const counts = { passed: 0, studying: 0, failed: 0, unselected: 0, legacy_unconfirmed: 0 };
  const courses = original.map(course => {
    const event = latest.get(course.course_code), status = event?.new_status ?? course.status, grade = event?.new_grade ?? course.grade;
    let valid = false;
    try { normalizeNewCourseGrade(status, grade); valid = true; } catch { /* Preserve legacy values for inspection. */ }
    if (!valid) counts.legacy_unconfirmed++;
    else counts[status]++;
    return { program: course.program, course_code: course.course_code, course_name: course.course_name, english_name: course.english_name,
      original_status: course.status, original_grade: course.grade, status, grade, legacy_unconfirmed: !valid,
      updated_at: event?.createdAt ?? event?.created_at ?? null, revision: event?.revision ?? 0 };
  });
  const incomplete = !courses.length || counts.studying > 0 || counts.unselected > 0 || counts.legacy_unconfirmed > 0;
  const last = [...events].sort((a, b) => b.revision - a.revision)[0];
  return { available, revision, status: incomplete ? 'pending_grades' : 'pending_verification', counts,
    latest_courses: courses, last_updated_at: last?.createdAt ?? last?.created_at ?? null,
    student_update_allowed: available && updateWindow(request) && courses.some(c => c.original_status === 'studying' && c.status === 'studying' && !c.legacy_unconfirmed),
    update_policy: { allowed_request_statuses: UPDATE_STATUSES, before_document_issuance: true },
    verification: { policy_status: 'pending_decision', can_verify: false, criteria_confirmed: false },
    grade_options: GRADE_OPTIONS,
    ...(history ? { history: events.map(e => ({ id: e.id, course_code: e.course_code, old_status: e.old_status, old_grade: e.old_grade,
      new_status: e.new_status, new_grade: e.new_grade, actor_student_id: e.actor_student_id, actor_role: 'student',
      created_at: e.createdAt ?? e.created_at, revision: e.revision, request_status_at_change: e.request_status_at_change })) } : {}),
  };
}
const GRADE_POINTS = Object.freeze({ A: 4, 'B+': 3.5, B: 3, 'C+': 2.5, C: 2, 'D+': 1.5, D: 1, F: 0 });
function hundredths(value) {
  if (!['string', 'number'].includes(typeof value) || !/^(?:[0-3](?:\.[0-9]{1,2})?|4(?:\.0{1,2})?)$/.test(String(value))) return null;
  const [whole, fraction = ''] = String(value).split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}
function evaluateCourseGrade(status, grade, minimum) {
  if (!['A', 'B+', 'B', 'C+', 'C'].includes(minimum)) return 'missing_invalid';
  if (status === 'studying' && grade == null) return 'studying_pending';
  if (['passed', 'failed'].includes(status) && Object.hasOwn(GRADE_POINTS, grade)
    && (status === 'passed' && grade !== 'F' || status === 'failed' && grade === 'F'))
    return GRADE_POINTS[grade] >= GRADE_POINTS[minimum] ? 'passed' : 'failed';
  return 'missing_invalid';
}
// Derived only from the immutable submission criteria and latest academic events.
// Submission may wait for explicit studying grades; approval still requires eligible.
function evaluateEligibility(snapshot, actual = []) {
  const counts = { passed: 0, failed: 0, studying_pending: 0, missing_invalid: 0 };
  const invalid = () => ({ status: 'configuration_required', can_submit: false, gpax: null, courses: [], counts,
    reasons: ['ยังไม่มีชุดเกณฑ์รายปีที่สมบูรณ์สำหรับคำร้องนี้'], criteria: null });
  if (!snapshot || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(snapshot.id || '') || snapshot.operator !== 'gt' || !['IT', 'INE'].includes(snapshot.program)
    || !Number.isInteger(snapshot.academic_year) || snapshot.academic_year < 1 || snapshot.academic_year > 9999 || !Number.isSafeInteger(snapshot.revision) || snapshot.revision < 1
    || !Array.isArray(snapshot.courses) || !snapshot.courses.length || snapshot.courses.some(c => !c || typeof c !== 'object') || hundredths(snapshot.threshold) === null
    || new Set(snapshot.courses.map(c => c.course_code)).size !== snapshot.courses.length
    || snapshot.courses.some(c => !/^[0-9]{9}$/.test(c.course_code) || !c.course_name || !['A', 'B+', 'B', 'C+', 'C'].includes(c.minimum_grade))) return invalid();
  const gpa = hundredths(snapshot.gpax), threshold = hundredths(snapshot.threshold);
  const gpax = { actual: snapshot.gpax, threshold: snapshot.threshold, operator: 'gt',
    status: gpa === null ? 'missing_invalid' : gpa > threshold ? 'passed' : 'failed' };
  if (!Array.isArray(actual)) actual = [];
  const courses = snapshot.courses.map(required => {
    const matching = actual.filter(c => c.course_code === required.course_code && c.program === snapshot.program);
    const course = matching.length === 1 ? matching[0] : null;
    // Academic "passed" describes a reported non-F grade, independently of C04.
    const status = course ? evaluateCourseGrade(course.status, course.grade, required.minimum_grade) : 'missing_invalid';
    counts[status]++;
    return { ...required, actual_grade: course?.grade ?? null, status };
  });
  const status = gpax.status === 'failed' || counts.failed ? 'ineligible'
    : gpax.status === 'missing_invalid' || counts.missing_invalid ? 'incomplete'
      : counts.studying_pending ? 'pending_grades' : 'eligible';
  const labels = { passed: 'ผ่าน', failed: 'ไม่ผ่านเกณฑ์ขั้นต่ำ', studying_pending: 'กำลังเรียน รอผลการเรียน', missing_invalid: 'ข้อมูลไม่ครบหรือไม่ถูกต้อง' };
  const reasons = courses.filter(c => c.status !== 'passed').map(c => `${c.course_code}: ${labels[c.status]} (ขั้นต่ำ ${c.minimum_grade})`);
  if (gpax.status !== 'passed') reasons.unshift(gpax.status === 'failed' ? `GPAX ต้องมากกว่า ${snapshot.threshold}` : 'GPAX ไม่ครบหรือไม่ถูกต้อง');
  return { status, can_submit: status === 'eligible' || status === 'pending_grades', gpax, courses, counts, reasons, criteria: { id: snapshot.id, revision: snapshot.revision, academic_year: snapshot.academic_year, program: snapshot.program } };
}
module.exports = { UPDATE_STATUSES, updateWindow, normalizeAcademicUpdate, academicSummary, GRADE_POINTS, hundredths, evaluateCourseGrade, evaluateEligibility };
