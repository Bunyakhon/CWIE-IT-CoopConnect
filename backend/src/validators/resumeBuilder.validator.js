const { object, uuid, WorkflowError } = require('./roleWorkflow.validator');
const fail = message => { throw new WorkflowError(message, 400); };
const string = (value, name, max = 255) => {
  if (value == null) return '';
  if (typeof value !== 'string' || value.length > max || /[\u0000-\u0008\u000B\u000C\u000E-\u001F<>]/u.test(value)) fail(`${name}: ข้อมูลไม่ถูกต้องหรือยาวเกิน ${max} ตัวอักษร`);
  return value.trim();
};
const record = (raw, fields) => { const value = raw || {}; object(value, Object.keys(fields), { empty: true }); return Object.fromEntries(Object.entries(fields).map(([key, max]) => [key, string(value[key], key, max)])); };
function rows(raw, name, fields) {
  if (raw == null) return [];
  if (!Array.isArray(raw)) fail(`${name} ต้องเป็นรายการ`);
  return raw.map(value => record(value, fields));
}
function data(raw) {
  object(raw, ['personal', 'contact', 'about', 'education', 'current_gpa', 'experience', 'technical_skills', 'language_skills', 'related_skills', 'training'], { empty: true });
  if (Buffer.byteLength(JSON.stringify(raw)) > 90000) fail('ข้อมูล Resume ต้องไม่เกิน 90 KB');
  const value = {
    current_gpa: string(raw.current_gpa, 'current_gpa', 4),
    personal: record(raw.personal, { first_name: 100, last_name: 100, english_first_name: 100, english_last_name: 100, job_title: 255, photo_id: 36, photo_ext: 3 }),
    contact: record(raw.contact, { phone: 32, email: 255, address: 1500, github_url: 500, portfolio_url: 500 }),
    about: record(raw.about, { introduction: 5000, goals: 3000 }),
    education: rows(raw.education, 'education', { institution_name: 255, education_level: 80, qualification: 255, major: 255, gpa: 4, start_year: 4, graduation_year: 4, education_status: 16 }),
    experience: rows(raw.experience, 'experience', { job_title: 255, company_name: 255, start_month: 7, end_month: 7, responsibilities: 5000 }),
    training: rows(raw.training, 'training', { course_name: 255, institution: 255, qualification: 255, period_text: 255 }),
  };
  for (const key of ['technical_skills', 'language_skills', 'related_skills']) {
    if (raw[key] != null && !Array.isArray(raw[key])) fail(`${key} ต้องเป็นรายการ`);
    value[key] = [...new Set((raw[key] || []).map(skill => string(skill, key, key === 'related_skills' ? 5000 : 255)).filter(Boolean))];
  }
  const c = value.contact, p = value.personal;
  if (c.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(c.email)) fail('email: รูปแบบไม่ถูกต้อง');
  if (c.phone && !/^[+\d ()-]{7,32}$/.test(c.phone)) fail('phone: รูปแบบไม่ถูกต้อง');
  for (const key of ['github_url', 'portfolio_url']) if (c[key]) { try { const url = new URL(c[key]); if (url.protocol !== 'https:' || url.username || url.password) throw Error(); } catch { fail(`${key}: ใช้ HTTPS URL ที่ถูกต้อง`); } }
  if (p.photo_id) { uuid(p.photo_id, 'photo_id'); if (!['png', 'jpg'].includes(p.photo_ext)) fail('photo_ext: ใช้ PNG/JPEG'); }
  else p.photo_ext = '';
  if (value.current_gpa && (!/^\d(?:\.\d{1,2})?$/.test(value.current_gpa) || Number(value.current_gpa) > 4)) fail('current_gpa: ระบุค่า 0–4 ไม่เกิน 2 ตำแหน่งทศนิยม');
  for (const row of value.education) {
    if (row.gpa && (!/^\d(?:\.\d{1,2})?$/.test(row.gpa) || Number(row.gpa) > 4)) fail('gpa: ระบุค่า 0–4 ไม่เกิน 2 ตำแหน่งทศนิยม');
    for (const key of ['start_year', 'graduation_year']) if (row[key] && !/^[12]\d{3}$/.test(row[key])) fail(`${key}: ระบุปี 4 หลัก`);
    if (row.start_year && row.graduation_year && row.start_year > row.graduation_year) fail('graduation_year: ต้องไม่น้อยกว่าปีเริ่ม');
    if (row.education_status && !['studying', 'graduated'].includes(row.education_status)) fail('education_status: เลือกกำลังศึกษาหรือสำเร็จการศึกษา');
  }
  for (const row of value.experience) {
    for (const key of ['start_month', 'end_month']) if (row[key] && !/^\d{4}-(0[1-9]|1[0-2])$/.test(row[key])) fail(`${key}: ใช้ YYYY-MM`);
    if (row.start_month && row.end_month && row.start_month > row.end_month) fail('end_month: ต้องไม่น้อยกว่าเดือนเริ่ม');
  }
  return value;
}
function payload(body, creating = false) {
  object(body, ['id', 'resume_name', 'language', 'resume_data', 'version']);
  const name = string(body.resume_name, 'resume_name', 120);
  if (!name) fail('resume_name: กรุณาระบุชื่อ Resume');
  if (!['th', 'en'].includes(body.language)) fail('language: เลือก th/en');
  if (creating) uuid(body.id);
  else version(body.version);
  return { resume_name: name, language: body.language, resume_data: data(body.resume_data), ...(creating ? { id: body.id } : {}) };
}
function version(value) { if (!Number.isInteger(value) || value < 1 || value >= 2147483647) throw new WorkflowError('กรุณาโหลด Resume version ล่าสุดก่อนบันทึก', 409); return value; }
module.exports = { data, payload, version };
