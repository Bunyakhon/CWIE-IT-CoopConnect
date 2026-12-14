const { fail, body, uuid, text } = require('./supervisionRules');
const categories = ['orientation', 'training', 'presentation', 'other'];
function dateTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?\+07:00$/.test(value)) fail(400, 'INVALID_DATE', 'กรุณาระบุวันเวลาในเขตเวลา Asia/Bangkok (+07:00)');
  const date = new Date(value), local = new Date(date.getTime() + 7 * 3600000);
  if (!Number.isFinite(+date) || local.toISOString().slice(0, 16) !== value.slice(0, 16)) fail(400, 'INVALID_DATE', 'วันเวลาไม่ถูกต้อง');
  return date;
}
function academicYear(value, nullable = false) {
  if (nullable && value === null) return null;
  if (!Number.isInteger(value) || value < 1 || value > 9999) fail(400,'INVALID_ACADEMIC_YEAR','กรุณาระบุปีการศึกษาที่ถูกต้อง');
  return value;
}
function presentation(value = {}) {
  body(value, ['row_order','column_ids','tone','text_format']);
  const result = {};
  if (value.row_order !== undefined) {
    if (!Number.isInteger(value.row_order) || value.row_order < 0 || value.row_order > 2147483647) fail(400,'INVALID_PRESENTATION','ลำดับแถวต้องเป็นจำนวนเต็มตั้งแต่ 0');
    result.row_order = value.row_order;
  }
  if (value.column_ids !== undefined) {
    if (!Array.isArray(value.column_ids) || !value.column_ids.length || value.column_ids.length > 200) fail(400,'INVALID_PRESENTATION','กรุณาเลือกคอลัมน์ที่จะแสดง');
    value.column_ids.forEach(uuid);
    result.column_ids = value.column_ids.map(id => id.toLowerCase()).sort();
    if (new Set(result.column_ids).size !== result.column_ids.length) fail(400,'INVALID_PRESENTATION','คอลัมน์แสดงผลซ้ำกัน');
  }
  if (value.tone !== undefined) {
    if (!['neutral','exam','practice'].includes(value.tone)) fail(400,'INVALID_PRESENTATION','สีเน้นไม่อยู่ในรายการที่อนุญาต');
    result.tone = value.tone;
  }
  if (value.text_format !== undefined) {
    if (!['plain','marks'].includes(value.text_format)) fail(400,'INVALID_PRESENTATION','รูปแบบข้อความไม่อยู่ในรายการที่อนุญาต');
    result.text_format = value.text_format;
  }
  return result;
}
function activityInput(input, editing = false, previous = null) {
  body(input, ['title','description','category','starts_at','ends_at','location','meeting_url','internal_notes','status','academic_year','is_all_day','show_on_index','group_ids','schedule_presentation', ...(editing ? ['version','reason'] : ['creation_key'])]);
  const category = input.category ?? previous?.category ?? 'other';
  if (!categories.includes(category) || !['draft','published'].includes(input.status)) fail(400, 'INVALID_INPUT', 'ประเภทหรือสถานะกิจกรรมไม่ถูกต้อง');
  const starts_at = dateTime(input.starts_at), ends_at = dateTime(input.ends_at);
  if (ends_at <= starts_at) fail(400, 'INVALID_RANGE', 'เวลาสิ้นสุดต้องหลังเวลาเริ่ม');
  const meeting_url = text(input.meeting_url, false, 1000);
  if (meeting_url) { let url; try { url = new URL(meeting_url); } catch { fail(400, 'INVALID_URL', 'ลิงก์ประชุมไม่ถูกต้อง'); } if (url.protocol !== 'https:' || url.username || url.password) fail(400, 'INVALID_URL', 'ลิงก์ประชุมต้องใช้ https และไม่มีรหัสผ่านใน URL'); }
  const academic_year = academicYear(input.academic_year === undefined ? previous?.academic_year ?? null : input.academic_year, true);
  const is_all_day = input.is_all_day === undefined ? previous?.is_all_day || false : input.is_all_day;
  const show_on_index = input.show_on_index === undefined ? previous?.show_on_index || false : input.show_on_index;
  if (typeof is_all_day !== 'boolean' || typeof show_on_index !== 'boolean') fail(400,'INVALID_INPUT','รูปแบบกิจกรรมหรือการเผยแพร่ไม่ถูกต้อง');
  const group_ids = input.group_ids === undefined ? (previous?.groups || []).map(group => group.id) : input.group_ids;
  if (!Array.isArray(group_ids) || group_ids.length > 200 || new Set(group_ids).size !== group_ids.length) fail(400,'INVALID_GROUPS','กลุ่มนักศึกษาไม่ถูกต้องหรือซ้ำกัน');
  group_ids.forEach(uuid);
  if (academic_year === null && (group_ids.length || show_on_index)) fail(400,'ACADEMIC_YEAR_REQUIRED','กรุณาเลือกปีการศึกษาก่อนกำหนดกลุ่มหรือเผยแพร่สาธารณะ');
  if (is_all_day && [starts_at,ends_at].some(date => (date.getTime() + 7 * 3600000) % 86400000 !== 0)) fail(400,'INVALID_ALL_DAY','กิจกรรมเต็มวันต้องใช้เวลาเที่ยงคืน Bangkok และวันสิ้นสุดแบบ exclusive');
  const schedule_presentation = presentation(input.schedule_presentation === undefined ? previous?.schedule_presentation || {} : input.schedule_presentation);
  if (academic_year === null && schedule_presentation.column_ids) fail(400,'ACADEMIC_YEAR_REQUIRED','กรุณาเลือกปีการศึกษาก่อนกำหนดคอลัมน์แสดงผล');
  return { title: text(input.title, true, 200), description: text(input.description, false, 10000), category, starts_at, ends_at, location: text(input.location, false, 500), meeting_url, internal_notes: text(input.internal_notes, false, 5000), status: input.status, academic_year, is_all_day, show_on_index, group_ids: [...group_ids].sort(), schedule_presentation };
}
function groupInput(input, editing = false) {
  body(input, ['academic_year','cohort_year','year_level','display_name','display_order','header_tone', ...(editing ? ['version'] : [])]);
  for (const name of ['year_level','display_order']) if (!Number.isInteger(input[name]) || input[name] < (name === 'year_level' ? 1 : 0) || input[name] > 2147483647) fail(400,'INVALID_GROUP','ชั้นปีหรือลำดับกลุ่มไม่ถูกต้อง');
  const header_tone = input.header_tone ?? (input.year_level === 4 ? 'yellow' : input.year_level === 3 ? 'blue' : 'neutral');
  if (!['neutral','yellow','blue'].includes(header_tone)) fail(400,'INVALID_GROUP','สีหัวคอลัมน์ไม่อยู่ในรายการที่อนุญาต');
  return { academic_year: academicYear(input.academic_year), cohort_year: academicYear(input.cohort_year), year_level: input.year_level,
    display_name: text(input.display_name,true,200), display_order: input.display_order, header_tone };
}
function version(value) { if (!Number.isSafeInteger(value) || value < 1) fail(400, 'INVALID_VERSION', 'เวอร์ชันไม่ถูกต้อง'); return value; }
module.exports = { categories, dateTime, activityInput, groupInput, academicYear, version, fail, body, uuid, text };
