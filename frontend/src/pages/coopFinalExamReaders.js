import { finalExamClient } from '../api/coopFinalExams.api.js';
import { button, el, errorMessage, notice, pagedList, scheduleCard } from './coopFinalExamView.js';

export function mountStudentFinalExam({ document, root, isLive, client = finalExamClient('student') }) {
  if (!root) return;
  const message = el(document, 'p'), card = el(document, 'div');
  const retry = button(document, 'โหลดตารางสอบอีกครั้ง', () => load());
  let request;
  root.classList.add('final-exam', 'final-exam-card');
  root.append(message, retry, card);
  retry.hidden = true;
  function clear() {
    request?.abort(); request = null;
    card.replaceChildren(); root.setAttribute('aria-busy', 'false'); root.hidden = true; retry.hidden = true; notice(message, '');
  }
  async function load() {
    if (!isLive()) return;
    clear();
    root.hidden = false;
    const current = request = new AbortController(), token = client.getToken();
    const valid = () => request === current && isLive() && client.getToken() === token;
    root.setAttribute('aria-busy', 'true'); notice(message, 'กำลังโหลดตารางสอบจบ…');
    try {
      const data = await client.own(current.signal);
      if (!valid()) return;
      if (data.schedule) { card.replaceChildren(scheduleCard(document, data)); notice(message, ''); }
      else notice(message, data.eligibility?.current?.reason === 'SCHEMA_NOT_READY' ? 'ยังไม่พร้อมตรวจสอบสิทธิ์สอบจบจาก CO-09' : 'ยังไม่มีตารางสอบจบโครงการ');
      retry.hidden = false;
    } catch (error) {
      if (!valid()) return;
      notice(message, error.status === 403 ? 'บัญชีนี้ไม่มีสิทธิ์ดูตารางสอบจบ' : errorMessage(error), true);
      retry.hidden = [401, 403].includes(error.status);
    } finally {
      if (request === current) { request = null; root.setAttribute('aria-busy', 'false'); }
    }
  }
  document.defaultView.addEventListener('pagehide', clear);
  return { load, clear };
}

export function mountTeacherFinalExam({ document, client = finalExamClient('teacher') }) {
  const root = document.getElementById('teacherFinalExams');
  if (!root) return;
  const target = document.defaultView, token = client.getToken();
  let revoked = false;
  const state = el(document, 'p'); root.querySelector('[data-final-teacher]').append(state);
  const visible = () => document.body.dataset.teacherView === root.id;
  const live = () => visible() && !revoked && !!token && client.getToken() === token;
  const assignments = pagedList(document, {
    live, fetchPage: (page, signal) => client.assignments(page, signal),
    render: row => scheduleCard(document, row, { showStudent: true, heading: 'h2' }),
    empty: () => 'ไม่พบตารางสอบจบที่คุณเป็นกรรมการในหน้านี้',
    denied: error => revoke(error.status === 403 ? 'บัญชีนี้ไม่มีสิทธิ์ดูตารางสอบจบของกรรมการ' : errorMessage(error)),
  });
  root.querySelector('[data-final-teacher]').append(assignments.root);
  function revoke(text = 'เซสชันหมดอายุหรือบัญชีเปลี่ยน กรุณาเข้าสู่ระบบใหม่') {
    revoked = true; assignments.clear(); notice(state, text, true);
  }
  function sync() {
    if (!visible()) assignments.clear();
    else if (!token || client.getToken() !== token) revoke();
    else if (live()) void assignments.load();
  }
  document.addEventListener('teacher:viewchange', sync);
  document.addEventListener('teacher:coop-session-invalid', () => revoke());
  target.addEventListener('storage', () => { if (client.getToken() !== token) revoke(); });
  target.addEventListener('pagehide', assignments.clear);
  target.addEventListener('pageshow', event => { if (event.persisted) sync(); });
  sync();
}
if (typeof document !== 'undefined') mountTeacherFinalExam({ document });
