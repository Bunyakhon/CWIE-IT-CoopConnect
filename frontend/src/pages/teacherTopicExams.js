import { topicExamClient } from '../api/coopTopicExams.api.js';
import { date, examLabels, name, node, roleLabels, safeLink } from './coopTopicExamView.js';
import { createTopicResultView } from './coopTopicResultView.js';

export function mountTeacherTopicExams({ document, client = topicExamClient('teacher') }) {
  const panel = document.getElementById('teacherTopicExams');
  if (!panel) return;
  const target = document.defaultView;
  const get = key => panel.querySelector(`[data-topic-exam-${key}]`);
  const list = get('list'), message = get('status'), paging = get('paging');
  const previous = get('prev'), next = get('next'), retry = get('retry');
  const initialToken = client.getToken();
  const visible = () => document.body.dataset.teacherView === panel.id;
  let activeRequest, page = 1, retryPage = 1, revoked = false;

  function say(text, error = false) {
    message.setAttribute('role', error ? 'alert' : 'status');
    message.dataset.type = error ? 'error' : 'info';
    message.textContent = text;
  }

  function clear() {
    activeRequest?.abort();
    activeRequest = null;
    list.replaceChildren();
    list.setAttribute('aria-busy', 'false');
    paging.hidden = retry.hidden = true;
  }

  function invalidate(text = 'เซสชันหมดอายุหรือบัญชีเปลี่ยนแล้ว กรุณาเข้าสู่ระบบใหม่') {
    revoked = true;
    clear();
    say(text, true);
  }

  function card(exam) {
    const el = (tag, text, css) => node(document, tag, text, css);
    const item = el('article', undefined, 'teacher-request-card');
    const fields = el('dl');
    const field = (label, value) => {
      const detail = el('dd');
      detail.append(value);
      fields.append(el('dt', label), detail);
    };
    field('นักศึกษา', `${name(exam.student)} · ${exam.student.student_id}`);
    field('วันและเวลา', exam.starts_at && exam.ends_at ? `${date(exam.starts_at)} – ${date(exam.ends_at)}` : 'ไม่ระบุวันเวลา');
    if (exam.mode === 'online') field('สอบออนไลน์', safeLink(document, exam.meeting_url, 'เปิดห้องประชุมออนไลน์') || 'ไม่ระบุลิงก์');
    else field('สถานที่สอบ', exam.location || 'ไม่ระบุสถานที่');
    field('สถานะตาราง', examLabels[exam.status] || 'ไม่ระบุสถานะ');
    const committee = el('ul');
    for (const member of exam.committee) committee.append(el('li', `${name(member.teacher)} · ${roleLabels[member.role] || 'กรรมการ'}`));
    field('กรรมการสอบ', exam.committee.length ? committee : 'ไม่ระบุกรรมการ');
    const resultPath = `/teacher/me/${encodeURIComponent(exam.id)}/result`;
    item.append(el('h2', exam.project.topic || 'ไม่ระบุหัวข้อโครงการ'), fields,
      createTopicResultView(document, { load: () => client.call(resultPath), canMutate: () => visible() && !revoked && client.getToken() === initialToken,
        onConfirmResult: ({ attempt_id, result_revision, schedule_version }, decision) => client.call(`${resultPath}/confirmation`, {
          method: 'POST', version: schedule_version, body: { attempt_id, result_revision, decision },
        }) }));
    return item;
  }

  async function load(requestedPage = 1) {
    if (!visible() || activeRequest || revoked) return;
    if (!initialToken || client.getToken() !== initialToken) return invalidate();
    const request = new AbortController();
    activeRequest = request;
    retryPage = requestedPage;
    list.replaceChildren();
    list.setAttribute('aria-busy', 'true');
    paging.hidden = retry.hidden = true;
    say('กำลังโหลดตารางสอบ CO-09…');
    try {
      const result = await client.call(`/teacher/me?page=${requestedPage}`, { signal: request.signal });
      if (activeRequest !== request || !visible()) return;
      if (client.getToken() !== initialToken) return invalidate();
      if (result?.success !== true || result.page !== requestedPage || typeof result.has_next !== 'boolean' || !Array.isArray(result.data)) throw Error('Invalid CO-09 schedule response');
      if (requestedPage > 1 && !result.data.length) {
        // An assignment may have been removed since the previous page loaded.
        activeRequest = null;
        return load(1);
      }
      list.replaceChildren(...result.data.map(card));
      page = result.page;
      say(result.data.length ? '' : 'ยังไม่มีตารางสอบ CO-09 ที่คุณได้รับแต่งตั้งเป็นกรรมการ');
      get('page').textContent = `หน้า ${page}`;
      previous.disabled = page === 1;
      next.disabled = !result.has_next;
      paging.hidden = previous.disabled && next.disabled;
    } catch (error) {
      if (activeRequest !== request || !visible()) return;
      if (client.getToken() !== initialToken || error.status === 401) return invalidate();
      if (error.status === 403) return invalidate('บัญชีนี้ไม่มีสิทธิ์ดูตารางสอบ CO-09');
      say(error.status === 503 ? 'ระบบตารางสอบ CO-09 ยังไม่พร้อม กรุณาลองใหม่ภายหลัง' : 'โหลดตารางสอบ CO-09 ไม่สำเร็จ กรุณาลองใหม่', true);
      retry.hidden = false;
    } finally {
      if (activeRequest === request) {
        activeRequest = null;
        list.setAttribute('aria-busy', 'false');
      }
    }
  }

  previous.addEventListener('click', () => load(page - 1));
  next.addEventListener('click', () => load(page + 1));
  retry.addEventListener('click', () => load(retryPage));
  document.addEventListener('teacher:viewchange', () => { if (visible()) load(); else clear(); });
  document.addEventListener('teacher:coop-session-invalid', () => invalidate());
  target.addEventListener('storage', () => { if (client.getToken() !== initialToken) invalidate(); });
  target.addEventListener('pagehide', clear);
  target.addEventListener('pageshow', event => { if (event.persisted) load(); });
  if (visible()) load();
}

if (typeof document !== 'undefined') mountTeacherTopicExams({ document });
