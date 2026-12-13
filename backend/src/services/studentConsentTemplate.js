const path = require('node:path');
// Coordinates measured from the actual PDF text positions and its rendered page.
// x/y = PDF baseline in points; boxes cover only existing blank areas.
const text = (key, label, x, y, width, options = {}) => ({ key, label, page: 0, x, y,
  width, height: 18, font_size: 15, min_font_size: 11, max_font_size: 16,
  type: 'text', required: false, editable: true, max_length: 100, source: null, ...options });
const fields = [
  text('guardian_name', 'ชื่อ-นามสกุลผู้ปกครอง รวมคำนำหน้า', 168, 682, 388, { required: true, max_length: 150 }),
  text('house_no', 'บ้านเลขที่', 104, 662, 50, { required: true, max_length: 20 }),
  text('moo', 'หมู่ที่', 182, 662, 25, { max_length: 3 }),
  text('village', 'หมู่บ้าน', 262, 662, 139),
  text('soi', 'ซอย', 429, 662, 126),
  text('road', 'ถนน', 86, 642, 205),
  text('subdistrict', 'ตำบล / แขวง', 347, 642, 208, { required: true }),
  text('district', 'อำเภอ / เขต', 112, 622, 180, { required: true }),
  text('province', 'จังหวัด', 329, 622, 109, { required: true }),
  text('postal_code', 'รหัสไปรษณีย์', 499, 622, 58, { required: true, max_length: 5, pattern: '^\\d{5}$' }),
  text('phone', 'เบอร์โทรศัพท์ผู้ปกครอง', 185, 602, 371, { required: true, max_length: 32, source: 'StudentProfile.parent_phone' }),
  text('email', 'อีเมลผู้ปกครอง (ถ้ามี)', 89, 582, 467, { max_length: 150 }),
  ...[['father', 166], ['mother', 215], ['other', 276]].map(([value, x]) => ({
    key: `relationship_${value}`, value, label: { father: 'บิดา', mother: 'มารดา', other: 'อื่น ๆ' }[value],
    type: 'checkbox', page: 0, x, y: 560, width: 10, height: 12, editable: true, source: null,
  })),
  text('relationship_other', 'ความสัมพันธ์อื่น ๆ', 349, 562, 207),
  text('student_name', 'ชื่อ-นามสกุลนักศึกษา', 166, 522, 208, { required: true, editable: false, source: 'StudentProfile.prefix + Student.first_name + Student.last_name' }),
  text('student_number', 'รหัสนักศึกษา', 438, 522, 120, { required: true, editable: false, source: 'Student.student_id' }),
];
const template = Object.freeze({ code: 'IT-FITM-CO-03-1', version: '1',
  title: 'แบบรับทราบและยินยอมของผู้ปกครอง ให้นักศึกษาเข้าร่วมโครงการสหกิจศึกษา',
  sha256: 'e7a1c9f783f2392c22416c78eb7b0b36855ee3914fc34626ac58b68a2a0bb2bd',
  filename: 'IT-FITM-CO-03-1.v1.pdf', path: path.resolve(__dirname, '../../resources/pdf-templates/IT-FITM-CO-03-1.v1.pdf'),
  page_count: 1, media_box: [0, 0, 595.32, 841.92], crop_box: [0, 0, 595.32, 841.92], rotation: 0,
  fields, signature: { page: 0, x: 290, y: 342, width: 154, height: 36 },
  signer: text('signer_name', 'ชื่อผู้ลงนาม', 293, 322, 140, { required: true }),
  signed_date: text('signed_date', 'วันที่ลงนาม', 285, 302, 159),
});
const metadata = () => { const { path: privatePath, filename, ...safe } = template; return safe; };
module.exports = { template, metadata };
