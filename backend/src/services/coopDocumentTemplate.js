// Temporary mockup layout only. Swap this module/version when an official template is supplied.
const { documentFontStyles } = require('./documentFonts');
const TEMPLATE_VERSION = 'mockup-a4-v3';
const TITLES = { cooperation: 'หนังสือขอความอนุเคราะห์รับนักศึกษาสหกิจศึกษา', placement: 'หนังสือส่งตัวนักศึกษาสหกิจศึกษา' };
const WATERMARK = 'เอกสารตัวอย่าง — ไม่ใช่หนังสือทางการ';
const SUPPLEMENT_FIELDS = {
  'student.first_name': 'ชื่อนักศึกษา', 'student.last_name': 'นามสกุลนักศึกษา',
  'student.student_id': 'รหัสนักศึกษา', 'student.major': 'สาขาวิชา',
  'request.company_name': 'สถานประกอบการ', 'request.company_address': 'ที่อยู่สถานประกอบการ',
  'request.company_province': 'จังหวัด', 'request.work_start_date': 'วันเริ่มฝึก', 'request.work_end_date': 'วันสิ้นสุดฝึก',
  'work_location.address': 'สถานที่ปฏิบัติงานจริง',
};
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function effectiveSnapshot(snapshot, metadata = {}) {
  const result = { ...snapshot, student: { ...snapshot.student }, request: { ...snapshot.request }, ...(snapshot.work_location && { work_location: { ...snapshot.work_location } }) };
  for (const [key, value] of Object.entries(metadata.manual_fields || {})) {
    if (!Object.hasOwn(SUPPLEMENT_FIELDS, key)) continue;
    const [section, field] = key.split('.');
    result[section] ||= {};
    // Supplemental values belong to this letter only; never overwrite real DB values/approval evidence.
    if (!String(result[section][field] ?? '').trim()) result[section][field] = value;
  }
  if (Object.hasOwn(metadata, 'recipient_name')) result.request.letter_recipient_name = metadata.recipient_name;
  if (Object.hasOwn(metadata, 'recipient_position')) result.request.letter_recipient_position_department = metadata.recipient_position;
  return result;
}
function letterDefaults(type, snapshot) {
  return { recipient_name: snapshot.request?.letter_recipient_name || '',
    recipient_position: snapshot.request?.letter_recipient_position_department || '', subject: TITLES[type],
    body: type === 'placement'
      ? 'ตามที่สถานประกอบการได้ตอบรับนักศึกษาตามรายละเอียดด้านล่างเข้าปฏิบัติงานสหกิจศึกษาแล้ว จึงขอส่งตัวนักศึกษาเข้าปฏิบัติงานตามระยะเวลาที่ระบุ\n\nจึงเรียนมาเพื่อโปรดทราบ และขอความอนุเคราะห์ดูแลให้คำแนะนำแก่นักศึกษาระหว่างการปฏิบัติงาน'
      : 'ขอความอนุเคราะห์พิจารณารับนักศึกษาตามรายละเอียดด้านล่างเข้าปฏิบัติงานสหกิจศึกษา เพื่อส่งเสริมการเรียนรู้และประสบการณ์จากการปฏิบัติงานจริง\n\nจึงเรียนมาเพื่อโปรดพิจารณาให้ความอนุเคราะห์' };
}
function thaiDate(value) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value))) return '________________';
  return new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(value + 'T00:00:00Z'));
}
const LETTER_CSS = String.raw`
@page { size: A4; margin: 20mm; }
* { box-sizing: border-box; }
body { margin: 0; background: #edf1f5; color: #18282e; font-family: "TH Sarabun New", sans-serif; font-size: 21px; line-height: 1.55; }
.paper { position: relative; isolation: isolate; width: 210mm; min-height: 297mm; margin: 18px auto; padding: 20mm; background: white; box-shadow: 0 3px 18px #17335c18; overflow-wrap: anywhere; }
.watermark { position: fixed; top: 42%; left: 0; width: 100%; text-align: center; transform: rotate(-28deg); color: #17335c; opacity: .12; font-size: 38px; font-weight: bold; pointer-events: none; z-index: -1; }
.notice { color: #654700; font-size: 15px; text-align: center; border: 1px solid #cbd5e1; padding: 5px 10px; margin-bottom: 20px; }
header { border-bottom: 2px solid #17335c; padding-bottom: 12px; margin-bottom: 20px; color: #17335c; }
header strong { display: block; font-size: 26px; } header span { font-size: 17px; }
.letter-meta { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; margin-bottom: 16px; }
.letter-line { margin: 7px 0; } .letter-line b { display: inline-block; min-width: 52px; }
.letter-body { white-space: pre-wrap; margin: 24px 0 18px; }
.facts { margin: 18px 0; border-block: 1px solid #dce4e8; padding: 12px 0; }
.facts div { display: grid; grid-template-columns: 115px minmax(0, 1fr); gap: 10px; margin: 5px 0; }
.facts dt { font-weight: bold; } .facts dd { margin: 0; white-space: pre-wrap; }
.signature { margin: 24px 0 30px auto; width: 65%; text-align: center; white-space: pre-wrap; }
.signature p { margin: 6px 0; } .notes { font-size: 18px; white-space: pre-wrap; }
footer { border-top: 1px solid #dce4e8; padding-top: 10px; margin-top: 28px; color: #475569; font-size: 13px; }
@media screen and (max-width: 830px) {
  body { font-size: clamp(13px, 2.5vw, 21px); }
  .paper { width: calc(100% - 24px); min-height: calc((100vw - 24px) * 1.414); margin: 12px; padding: 6vw; }
  header strong { font-size: 1.2em; } header span, .notice, .notes { font-size: .85em; }
  .facts div { grid-template-columns: 26% minmax(0, 1fr); }
  .watermark { font-size: clamp(20px, 4.5vw, 38px); } footer { font-size: .7em; }
}
@media print {
  body { background: white; font-size: 21px; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
  .paper { width: auto; min-height: 0; margin: 0; padding: 0; box-shadow: none; }
  .watermark { position: fixed; font-size: 38px; } .signature, .facts div { break-inside: avoid; }
}
`;
function renderDevelopmentLetter(document) {
  const meta = document.metadata || {}, s = effectiveSnapshot(document.snapshot, meta), defaults = letterDefaults(document.document_type, s);
  const field = value => escape(value || '________________');
  const fact = (label, value) => `<div><dt>${escape(label)}</dt><dd>${field(value)}</dd></div>`;
  const name = [s.student.first_name, s.student.last_name].filter(Boolean).join(' ');
  return `<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'"><title>${escape(TITLES[document.document_type])}</title><style>${documentFontStyles()}${LETTER_CSS}</style></head><body><main class="paper"><div class="watermark" aria-hidden="true">${escape(WATERMARK)}</div><div class="notice">${escape(WATERMARK)}</div><header><strong>CWIE-IT CoopConnect</strong><span>แบบจำลองหนังสือสหกิจศึกษา · ใช้ข้อมูลที่บันทึกในระบบ</span></header><div class="letter-meta"><span>ที่ ${field(document.document_number)}</span><span>${thaiDate(meta.issue_date)}</span></div><p class="letter-line"><b>เรื่อง</b> ${field(Object.hasOwn(meta, "subject") ? meta.subject : defaults.subject)}</p><p class="letter-line"><b>เรียน</b> ${field(meta.recipient_name ?? defaults.recipient_name)}</p>${(meta.recipient_position ?? defaults.recipient_position) ? `<p class="letter-line">${escape(meta.recipient_position ?? defaults.recipient_position)}</p>` : ''}<div class="letter-body">${escape(Object.hasOwn(meta, "body") ? meta.body : defaults.body)}</div><dl class="facts">${fact('นักศึกษา', name)}${fact('รหัสนักศึกษา', s.student.student_id)}${fact('สาขาวิชา', s.student.major)}${fact('สถานประกอบการ', s.request.company_name)}${fact('ที่อยู่สำหรับส่งหนังสือ', [s.request.company_address, s.request.company_province].filter(Boolean).join(' '))}${fact('สถานที่ปฏิบัติงานจริง', s.work_location?.address)}${fact('ระยะเวลาฝึก', `${thaiDate(s.request.work_start_date)} – ${thaiDate(s.request.work_end_date)}`)}${document.document_type === 'placement' && s.company_response?.responded_at ? fact('วันที่ตอบรับ', thaiDate(s.company_response.responded_at)) : ''}</dl><div class="signature"><p>ขอแสดงความนับถือ</p><p>ลงชื่อ ________________________</p><p>(${field(meta.signatory_name)})</p><p>${field(meta.signatory_position)}</p></div>${meta.notes ? `<p class="notes">หมายเหตุ: ${escape(meta.notes)}</p>` : ''}<footer>${escape(WATERMARK)} · ${document.preview ? 'ตัวอย่างก่อนบันทึก' : 'ฉบับตัวอย่างที่สร้างแล้ว'}<br>Template ${escape(document.template_version)}${document.id ? ` · ${escape(document.id)}` : ''} · ฉบับ ${escape(document.version || 1)}</footer></main></body></html>`;
}
module.exports = { TEMPLATE_VERSION, TITLES, WATERMARK, SUPPLEMENT_FIELDS, effectiveSnapshot, letterDefaults, renderDevelopmentLetter };
