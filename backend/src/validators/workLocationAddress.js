const { object } = require('./roleWorkflow.validator');
const { fail } = require('../services/studentPlacementAccess');
const keys = ['house_no', 'moo', 'soi', 'road', 'province', 'postal_code', 'district', 'subdistrict'];
function addressComponents(value) {
  if (value == null) return null;
  object(value, keys, { empty: true });
  const result = {};
  for (const key of keys) {
    const part = value[key] ?? '';
    if (typeof part !== 'string' || [...part].length > 200 || /[\u0000-\u001f\u007f]/u.test(part)) fail(400, 'WORK_LOCATION_ADDRESS_INVALID', 'กรุณาตรวจสอบช่องที่อยู่ (ไม่เกิน 200 ตัวอักษรต่อช่อง)');
    result[key] = part.trim().replace(/\s+/gu, ' ');
  }
  if (result.postal_code && !/^\d{5}$/.test(result.postal_code)) fail(400, 'WORK_LOCATION_ADDRESS_INVALID', 'รหัสไปรษณีย์ต้องมี 5 หลัก');
  return Object.values(result).some(Boolean) ? result : null;
}
function formatAddress(values) {
  if (!values) return '';
  const bangkok = values.province.replace(/^(?:จังหวัด\s*|จ\.\s*)/u, '') === 'กรุงเทพมหานคร';
  return [['house_no', '', null], ['moo', 'หมู่ ', /^(?:หมู่ที่\s*|หมู่\s*|ม\.\s*)/u], ['soi', 'ซอย', /^(?:ซอย\s*|ซ\.\s*)/u], ['road', 'ถนน', /^(?:ถนน\s*|ถ\.\s*)/u],
    ['subdistrict', bangkok ? 'แขวง' : 'ตำบล', /^(?:ตำบล\s*|แขวง\s*|ต\.\s*)/u], ['district', bangkok ? 'เขต' : 'อำเภอ', /^(?:อำเภอ\s*|เขต\s*|อ\.\s*)/u],
    ['province', bangkok ? '' : 'จังหวัด', /^(?:จังหวัด\s*|จ\.\s*)/u], ['postal_code', '', null]]
    .map(([key, prefix, pattern]) => { const text = String(values[key] || '').trim().replace(pattern || /$^/u, '').trim(); return text ? prefix + text : ''; }).filter(Boolean).join(' ');
}
module.exports = { addressComponents, formatAddress };
