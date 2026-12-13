const { object, text, WorkflowError } = require('./roleWorkflow.validator');

function staffSelfProfile(body) {
  object(body, ['first_name', 'last_name', 'first_name_en', 'last_name_en']);
  const values = {};
  for (const [key, raw] of Object.entries(body)) {
    if (key.endsWith('_en')) {
      if (raw === null || (typeof raw === 'string' && !raw.trim())) { values[key] = null; continue; }
      const value = text(raw, key, 255);
      if (!/^[A-Z]+(?:[ '-][A-Z]+)*$/.test(value))
        throw new WorkflowError('ชื่อภาษาอังกฤษต้องเป็น A–Z ตัวพิมพ์ใหญ่ คั่นด้วยช่องว่าง apostrophe หรือขีดกลางเท่านั้น');
      values[key] = value;
    } else values[key] = text(raw, key, 100);
    if (values[key] && /[\u0000-\u001f\u007f]/.test(values[key])) throw new WorkflowError('ชื่อมีอักขระที่ไม่รองรับ');
  }
  return values;
}
module.exports = { staffSelfProfile };
