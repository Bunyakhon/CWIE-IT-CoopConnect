import '../styles/coop_final_exams.css';
import { date, examLabels, name, node, roleLabels, safeLink } from './coopTopicExamView.js';

export const finalTitle = 'ตารางสอบจบโครงการ 100%';
const reasons = {
  EVIDENCE_CHANGED: 'หลักฐานผลผ่านล่าสุดไม่ตรงกับหลักฐานที่ใช้จัดตาราง',
  SCHEMA_NOT_READY: 'ระบบข้อมูลผลสอบ CO-09 ยังไม่พร้อม',
  ELIGIBILITY_EVIDENCE_UNVERIFIED: 'ตรวจสอบหลักฐานผลผ่านไม่ได้',
  PROJECT_NOT_CURRENT: 'ไม่พบโครงการปัจจุบัน', TOPIC_INVALIDATED: 'หัวข้อโครงการเปลี่ยน',
  PENDING_RESULT: 'กรรมการยังยืนยันผลไม่ครบ', PENDING_REVISION: 'ผลสอบอยู่ระหว่างยืนยันฉบับใหม่',
  FAILED: 'ผลสอบ CO-09 ไม่ผ่าน', ATTEMPT_CANCELLED: 'รอบสอบ CO-09 ถูกยกเลิก',
  ATTEMPT_NOT_CURRENT: 'รอบสอบ CO-09 ไม่ใช่รอบปัจจุบัน', BEFORE_EXAM_START: 'ยังไม่ถึงเวลาเริ่มสอบ CO-09',
  LEGACY_RESULT_UNVERIFIED: 'ยืนยันหลักฐานผลสอบเดิมไม่ได้', COMMITTEE_EVIDENCE_INVALID: 'ยืนยันหลักฐานกรรมการไม่ได้',
};
export const el = (document, tag, text, cls) => node(document, tag, text, cls);
export function button(document, text, action) {
  const control = el(document, 'button', text, 'teacher-button admin-button secondary btn-secondary');
  control.type = 'button'; control.addEventListener('click', action); return control;
}
export function notice(target, text, error = false) {
  target.setAttribute('role', error ? 'alert' : 'status'); target.textContent = text;
}
export function errorMessage(error) {
  if (error.status === 401) return 'เซสชันหมดอายุหรือบัญชีเปลี่ยน กรุณาเข้าสู่ระบบใหม่';
  if (error.status === 403) return 'บัญชีนี้ไม่มีสิทธิ์ใช้ส่วนนี้ โปรดตรวจสอบสิทธิ์จัดตารางสอบจบแยกจาก CO-09';
  if (error.status === 429) return 'ส่งคำขอถี่เกินไป กรุณารอสักครู่แล้วลองใหม่';
  if (typeof error.data?.message === 'string' && /[ก-๙]/.test(error.data.message)) return error.data.message;
  if (error.status === 503) return 'ระบบตารางสอบจบยังไม่พร้อม กรุณาลองใหม่ภายหลัง';
  return 'ดำเนินการไม่สำเร็จ กรุณาลองอีกครั้ง';
}
export function eligibilityText(eligibility) {
  if (eligibility?.current?.eligible === true) return 'พบผลผ่าน CO-09 ที่มีผลปัจจุบัน';
  return reasons[eligibility?.current?.reason] || 'ยังยืนยันสิทธิ์จากผลผ่าน CO-09 ไม่ได้';
}
export function reviewMessage(eligibility) {
  if (eligibility?.review_required !== true) return '';
  return `สิทธิ์เข้าสอบมีการเปลี่ยนแปลง กรุณาตรวจสอบข้อมูลก่อนดำเนินการต่อ · ${reasons[eligibility.review_reason] || 'ตรวจสอบหลักฐานที่ใช้จัดตารางเดิม'} (ไม่ได้ยกเลิกตารางโดยอัตโนมัติ)`;
}
export function scheduleCard(document, { student, project, schedule, eligibility }, { showStudent = false, heading = 'h3', privateFields = false } = {}) {
  const card = el(document, 'article', undefined, 'final-exam-card');
  card.append(el(document, heading, schedule?.scheduled_topic || project?.topic || 'ไม่ระบุหัวข้อโครงการ'));
  if (showStudent) card.append(el(document, 'p', `${name(student)} · ${student?.student_id || 'ไม่ระบุรหัส'}`));
  const review = reviewMessage(eligibility);
  if (review) { const text = el(document, 'p', review); text.setAttribute('role', 'status'); card.append(text); }
  if (!schedule) { card.append(el(document, 'p', 'ยังไม่มีตารางสอบจบโครงการ')); return card; }
  const fields = el(document, 'dl');
  function field(label, value) {
    const body = el(document, 'dd'); body.append(value);
    fields.append(el(document, 'dt', label), body);
  }
  field('สถานะตาราง', schedule.status === 'completed' ? 'สิ้นสุดกำหนดการสอบ (ไม่ใช่ผลสอบ)' : examLabels[schedule.status] || 'ไม่ระบุ');
  field('วันเวลา · ประเทศไทย', `${date(schedule.starts_at)} – ${date(schedule.ends_at)}`);
  if (schedule.mode === 'online') field('สอบออนไลน์', safeLink(document, schedule.meeting_url, 'เปิดห้องประชุมออนไลน์') || 'ไม่ระบุลิงก์');
  else field('ห้องสอบ ณ สถานที่', schedule.location || 'ไม่ระบุห้อง');
  const members = el(document, 'ul');
  for (const row of schedule.committee || []) members.append(el(document, 'li', `${name(row.teacher)} · ${roleLabels[row.role] || 'กรรมการ'}`));
  field('กรรมการสอบ', members.childElementCount ? members : 'ไม่ระบุกรรมการ');
  if (privateFields && schedule.reason) field('เหตุผล', schedule.reason);
  if (privateFields && schedule.notes) field('หมายเหตุ', schedule.notes);
  card.append(fields);
  return card;
}

export function pagedList(document, { fetchPage, render, live, denied, empty }) {
  const root = el(document, 'div'), message = el(document, 'p'), list = el(document, 'div');
  const paging = el(document, 'div', undefined, 'final-exam-actions');
  let request, page = 1, wanted = 1;
  const label = el(document, 'span');
  const prev = button(document, 'ก่อนหน้า', () => load(page - 1));
  const next = button(document, 'ถัดไป', () => load(page + 1));
  const retry = button(document, 'ลองอีกครั้ง', () => load(wanted));
  paging.append(prev, label, next); root.append(message, retry, list, paging);
  function clear() {
    request?.abort(); request = null;
    list.replaceChildren(); list.setAttribute('aria-busy', 'false');
    notice(message, ''); paging.hidden = retry.hidden = true;
  }
  async function load(requested = 1) {
    if (!live()) return;
    clear(); wanted = requested;
    const current = request = new AbortController();
    const valid = () => request === current && live();
    notice(message, 'กำลังโหลดข้อมูล…'); list.setAttribute('aria-busy', 'true');
    try {
      const result = await fetchPage(requested, current.signal);
      if (!valid()) return;
      list.replaceChildren(...result.data.map(render));
      page = result.page; label.textContent = `หน้า ${page}`;
      prev.disabled = page === 1; next.disabled = !result.has_next;
      paging.hidden = prev.disabled && next.disabled;
      notice(message, result.data.length ? '' : result.has_next ? 'ไม่พบรายการในหน้านี้ ยังมีหน้าถัดไป' : empty());
    } catch (error) {
      if (!valid()) return;
      if ([401, 403].includes(error.status) && denied) return denied(error);
      notice(message, errorMessage(error), true); retry.hidden = false;
    } finally {
      if (valid()) { request = null; list.setAttribute('aria-busy', 'false'); }
    }
  }
  clear(); return { root, load, clear, refresh: () => load(wanted) };
}
