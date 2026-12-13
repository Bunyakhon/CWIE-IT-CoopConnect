class WorkflowError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
function uuid(value, field = "id") {
  if (
    typeof value !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    )
  )
    throw new WorkflowError(`${field} must be a valid UUID`);
  return value;
}
function object(body, allowed, { empty = false } = {}) {
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).some((key) => !allowed.includes(key)) ||
    (!empty && !Object.keys(body).length)
  )
    throw new WorkflowError("Invalid or unsupported payload fields");
  return body;
}
function text(value, name, max = 255) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max)
    throw new WorkflowError(
      `${name} must be non-empty text (maximum ${max} characters)`,
    );
  return value.trim();
}
function decisionPayload(body, decision) {
  object(body, ["reason"], { empty: true });
  const reason = body.reason == null ? null : text(body.reason, "reason", 2000);
  if (decision === "reject" && !reason)
    throw new WorkflowError("A rejection reason is required");
  return reason;
}
function teacherUpdate(body) {
  // H04 is a scoped directory editor, never an account-security endpoint.
  return require('./staffTeachers.validator').teacherValues(body);
}
function teacherSelfProfile(body) {
  object(body, ['first_name', 'last_name', 'first_name_en', 'last_name_en', 'academic_title']);
  const values = {};
  for (const [key, raw] of Object.entries(body)) {
    if (key === 'academic_title') {
      values[key] = raw === null || (typeof raw === 'string' && !raw.trim()) ? null : text(raw, key, 255);
      continue;
    }
    if (key.endsWith('_en')) {
      if (raw === null || (typeof raw === 'string' && !raw.trim())) { values[key] = null; continue; }
      const value = text(raw, key, 255);
      if (!/^[A-Z]+(?:[ '-][A-Z]+)*$/.test(value))
        throw new WorkflowError('ชื่อภาษาอังกฤษต้องเป็น A–Z ตัวพิมพ์ใหญ่ คั่นด้วยช่องว่าง apostrophe หรือขีดกลางเท่านั้น');
      values[key] = value;
    } else values[key] = text(raw, key, 255);
  }
  return values;
}
function page(query = {}) {
  const limit = query.limit === undefined ? 25 : Number(query.limit);
  const offset = query.offset === undefined ? 0 : Number(query.offset);
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    !Number.isInteger(offset) ||
    offset < 0
  )
    throw new WorkflowError("Invalid pagination");
  return { limit, offset };
}
module.exports = {
  WorkflowError,
  uuid,
  object,
  text,
  decisionPayload,
  teacherUpdate,
  teacherSelfProfile,
  page,
};
