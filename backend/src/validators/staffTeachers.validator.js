const { WorkflowError, object, text, teacherSelfProfile } = require('./roleWorkflow.validator');
const CREATABLE = ['first_name', 'last_name', 'academic_title', 'major', 'email'];
const EDITABLE = ['first_name', 'last_name', 'first_name_en', 'last_name_en', 'academic_title', 'major'];
const invalid = (field, message) => Object.assign(new WorkflowError(message), { field });
function fieldText(raw, key, max) {
  try { return text(raw, key, max); }
  catch (error) { error.field = key; throw error; }
}
function teacherValues(body, creating = false) {
  object(body, creating ? CREATABLE : EDITABLE);
  if (creating && ['first_name', 'last_name', 'email'].some(key => !Object.hasOwn(body, key)))
    throw invalid(['first_name', 'last_name', 'email'].find(key => !Object.hasOwn(body, key)), 'กรุณากรอกชื่อ นามสกุล และอีเมล');
  const values = {};
  for (const [key, raw] of Object.entries(body)) {
    if (['academic_title', 'major'].includes(key)) {
      // Teacher Model / self-profile contract uses nullable free-text titles;
      // major membership is checked against the existing catalog in the service.
      values[key] = raw === null || typeof raw === 'string' && !raw.trim() ? null : fieldText(raw, key);
      if (values[key] && /[\u0000-\u001f\u007f]/.test(values[key])) throw invalid(key, 'ข้อมูลมีอักขระที่ไม่รองรับ');
    } else if (['first_name_en', 'last_name_en'].includes(key)) {
      // Keep the accepted self-profile grammar and nullable/length rules.
      // Check ASCII before uppercasing so Unicode case folding cannot widen it.
      if (typeof raw === 'string' && raw.trim() && !/^[A-Za-z]+(?:[ '-][A-Za-z]+)*$/.test(raw.trim()))
        throw invalid(key, 'ชื่อภาษาอังกฤษต้องเป็น A–Z คั่นด้วยช่องว่าง apostrophe หรือขีดกลางเท่านั้น');
      try { values[key] = teacherSelfProfile({ [key]: typeof raw === 'string' ? raw.trim().toUpperCase() : raw })[key]; }
      catch (error) { error.field = key; throw error; }
    } else if (key === 'email') {
      values.email = fieldText(raw, 'email', 254).toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) throw invalid('email', 'รูปแบบอีเมลไม่ถูกต้อง');
    } else {
      values[key] = fieldText(raw, key);
      if (!/^[\u0e01-\u0e3a\u0e40-\u0e4e]+(?:[ '-][\u0e01-\u0e3a\u0e40-\u0e4e]+)*$/.test(values[key]))
        throw invalid(key, 'ชื่อและนามสกุลต้องเป็นภาษาไทย ไม่มีตัวเลขหรือคำนำหน้า');
    }
  }
  return values;
}
module.exports = { teacherValues };
