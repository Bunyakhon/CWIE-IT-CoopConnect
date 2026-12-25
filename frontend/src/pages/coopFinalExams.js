import { finalExamClient } from '../api/coopFinalExams.api.js';
import { showConfirmModal, showToast } from '../ui/feedback.js';
import { bangkokInput, bangkokISO, date, name, roleLabels, transitions } from './coopTopicExamView.js';
import { button, el, eligibilityText, errorMessage, finalTitle, notice, pagedList, scheduleCard } from './coopFinalExamView.js';

const actions = { scheduled: 'บันทึกกำหนดสอบ', rescheduled: 'เลื่อนสอบ', completed: 'บันทึกสิ้นสุดกำหนดการ' };
const historyLabels = { created: 'จัดตาราง', updated: 'แก้ไข', reopened: 'กำหนดตารางเดิมอีกครั้ง', rescheduled: 'เลื่อนสอบ', completed: 'สิ้นสุดกำหนดการ', cancelled: 'ยกเลิกตาราง' };
const evidenceText = e => `หัวข้อฉบับ ${e.topic_revision} · ผลสอบฉบับ ${e.result_revision} · ยืนยัน ${e.confirmed}/${e.required} คน${e.attempt_id ? ` · รอบ CO-09: ${e.attempt_id}` : ''}${e.captured_at ? ` · บันทึก ${date(e.captured_at)}` : ''}`;
const mutable = schedule => transitions[schedule?.status || 'unscheduled'] || [];

export function mountFinalExams({ document, root, role, client = finalExamClient(role), onDenied }) {
  if (!root) return;
  const target = document.defaultView;
  const token = client.getToken();
  const make = (tag, text, cls) => el(document, tag, text, cls);
  const action = (text, fn) => button(document, text, fn);
  const drafts = new Map();
  let active = false, revoked = false, selected = null, controller, detail, busy = false, closeConfirm;
  let listMode = 'eligible', query = '', teacherQuery = '', draft, reconcile = false;
  const live = () => active && !revoked && !!token && client.getToken() === token;
  const authorizedDetail = () => detail?.student?.id === selected && !!detail;
  const editable = () => authorizedDetail() && detail.eligibility?.current?.eligible === true && detail.eligibility?.review_required === false;
  const same = id => live() && selected === id;

  root.classList.add('final-exam');
  // Static markup only; API values are rendered with textContent/DOM methods.
  root.innerHTML = `
    <h2 tabindex="-1">${finalTitle}</h2><p>จัดตารางด้วยตนเอง · เวลา Asia/Bangkok · เผยแพร่ตามสิทธิ์เมื่อบันทึกสำเร็จ</p>
    <p data-final="access"></p>
    <fieldset class="final-exam-card" data-final="directory"><legend>ค้นหาและเลือกนักศึกษา</legend>
      <form data-final="search" class="final-exam-actions">
        <label>รายการ<select name="mode"><option value="eligible">นักศึกษาที่มีสิทธิ์</option><option value="all">ตารางสอบทั้งหมดในขอบเขต</option><option value="review">ตารางที่ต้องตรวจสอบสิทธิ์</option></select></label>
        <label>ค้นหารหัสหรือชื่อ<input type="search" name="query" maxlength="100"></label>
        <button class="teacher-button admin-button btn-primary" type="submit">แสดงรายการ</button>
      </form><div data-final="rows"></div>
    </fieldset>
    <section data-final="detail" class="final-exam-card" hidden>
      <h3 data-final="student" tabindex="-1">รายละเอียดนักศึกษา</h3>
      <p data-final="status"></p><div class="final-exam-actions" data-final="detail-actions"></div>
      <div data-final="server"></div>
      <form data-final="schedule" hidden><fieldset data-final="fields">
        <legend>ข้อมูลสำหรับจัดตาราง</legend>
        <div class="final-exam-grid">
          <label>การดำเนินการ<select name="status" required></select></label>
          <label>วันสอบ<input type="date" name="day" required></label>
          <label>เวลาเริ่ม<input type="time" name="start" required></label>
          <label>เวลาสิ้นสุด<input type="time" name="end" required></label>
          <label>รูปแบบ<select name="mode"><option value="onsite">ณ สถานที่</option><option value="online">ออนไลน์</option></select></label>
          <label data-final="room">ห้องสอบ<input name="location" maxlength="500"></label>
          <label data-final="link">ลิงก์ออนไลน์ HTTPS<input name="meeting_url" type="url" maxlength="2000"></label>
          <label>เหตุผล (จำเป็นเมื่อเลื่อนสอบ)<textarea name="reason" maxlength="2000"></textarea></label>
          <label>หมายเหตุสำหรับผู้จัดสอบ<textarea name="notes" maxlength="5000"></textarea></label>
        </div>
        <section><h4>กรรมการสอบ</h4><ul data-final="committee"></ul>
          <div class="final-exam-actions"><label>ค้นหาชื่ออาจารย์<input data-final="teacher-query" type="search" maxlength="100"></label>
          <button type="button" data-final="teacher-search" class="teacher-button admin-button secondary btn-secondary">ค้นหากรรมการ</button></div>
          <div data-final="teachers"></div>
        </section>
        <div class="final-exam-actions"><button type="submit" class="teacher-button teacher-button--primary admin-button btn-primary">บันทึกตาราง</button></div>
      </fieldset></form>
      <div data-final="history"></div>
    </section>`;
  const get = key => root.querySelector(`[data-final="${key}"]`);
  const search = get('search'), form = get('schedule'), fields = form.elements;
  const retry = action('โหลดข้อมูลล่าสุดโดยเก็บร่าง', () => loadDetail());
  const checked = action('ตรวจข้อมูลล่าสุดแล้ว ใช้ร่างต่อ', () => {
    if (!authorizedDetail() || !draft) return;
    draft.version = detail.version; reconcile = false;
    notice(get('status'), 'คงร่างเดิมไว้ กรุณาตรวจการดำเนินการและข้อมูลก่อนกดบันทึก'); controls();
  });
  const cancel = action('ยกเลิกตารางสอบ', requestCancel);
  cancel.dataset.finalDanger = ''; cancel.classList.add('teacher-button--reject');
  get('detail-actions').append(retry, checked, cancel);

  function denied(error) {
    revoke(errorMessage(error)); onDenied?.(error);
  }
  const students = pagedList(document, {
    live, denied, empty: () => listMode === 'eligible' ? 'ไม่พบนักศึกษาที่มีสิทธิ์ในหน้านี้' : 'ไม่พบตารางสอบในหน้านี้',
    fetchPage: (page, signal) => listMode === 'eligible' ? client.students(page, query, signal) : client.schedules(page, listMode === 'review', signal),
    render(row) {
      const card = make('article', undefined, 'final-exam-card');
      card.append(make('h3', `${row.student.student_id} · ${name(row.student)}`),
        make('p', row.schedule?.scheduled_topic || row.project?.topic || 'ไม่ระบุหัวข้อ'),
        make('p', row.eligibility?.review_required ? 'สิทธิ์เข้าสอบต้องตรวจสอบ' : eligibilityText(row.eligibility)),
        action('เปิดรายละเอียด', () => select(row.student.id)));
      return card;
    },
  });
  const teachers = pagedList(document, {
    live: () => live() && authorizedDetail() && editable(), denied, empty: () => 'ไม่พบอาจารย์ในหน้านี้',
    fetchPage: (page, signal) => client.teachers(page, teacherQuery, signal),
    render(teacher) {
      return action(`เพิ่ม ${name(teacher)}`, () => {
        if (busy || !editable() || draft.committee.some(member => member.teacher_id === teacher.id)) return;
        if (draft.committee.length >= 100) return notice(get('status'), 'รายการกรรมการถึงขีดจำกัดของคำขอแล้ว', true);
        remember(); draft.committee.push({ teacher_id: teacher.id, teacher, role: 'member' }); renderCommittee();
      });
    },
  });
  const history = pagedList(document, {
    live: () => live() && authorizedDetail() && !!detail.schedule, denied, empty: () => 'ไม่พบประวัติตารางในหน้านี้',
    fetchPage: (page, signal) => client.history(selected, page, signal),
    render(row) {
      const { snapshot } = row;
      const item = make('details', undefined, 'final-exam-card');
      item.append(make('summary', `เวอร์ชัน ${row.version} · ${historyLabels[snapshot?.action] || snapshot?.action || 'ไม่ระบุการดำเนินการ'} · ${date(row.createdAt)}`),
        make('p', `ผู้ดำเนินการ: ${row.actor || 'ไม่มีข้อมูลผู้ดำเนินการ'}`));
      if (snapshot?.eligibility_original) item.append(make('p', `หลักฐานที่ใช้จัดสอบ: ${evidenceText(snapshot.eligibility_original)}`));
      if (snapshot?.eligibility_at_mutation) item.append(make('p', `หลักฐานเมื่อบันทึก: ${evidenceText(snapshot.eligibility_at_mutation)}`));
      if (row.previous_schedule) item.append(make('h4', `ตารางก่อนแก้ไข · เวอร์ชัน ${snapshot.previous_version}`), scheduleCard(document, { schedule: row.previous_schedule }, { heading: 'h5', privateFields: true }));
      else if (snapshot?.previous_version) item.append(make('p', 'ไม่พบภาพบันทึกตารางก่อนแก้ไข'));
      if (snapshot?.schedule) item.append(make('h4', 'ตารางหลังบันทึก'), scheduleCard(document, { schedule: snapshot.schedule }, { heading: 'h5', privateFields: true }));
      return item;
    },
  });
  get('rows').append(students.root); get('teachers').append(teachers.root);
  get('history').append(make('h4', 'ประวัติการจัดตาราง'), history.root);

  function remember() {
    if (draft && selected) drafts.set(selected, draft);
  }
  function renderCommittee() {
    const list = get('committee'); list.replaceChildren();
    for (const [index, row] of draft.committee.entries()) {
      const li = make('li', undefined, 'final-exam-actions'), label = make('label', name(row.teacher)), roles = make('select');
      for (const [value, text] of Object.entries(roleLabels)) roles.add(new Option(text, value));
      roles.value = row.role;
      roles.addEventListener('change', () => { row.role = roles.value; remember(); });
      label.append(roles);
      li.append(label, action('นำออก', () => { remember(); draft.committee.splice(index, 1); renderCommittee(); }));
      list.append(li);
    }
    if (!draft.committee.length) list.append(make('li', 'ยังไม่ได้เลือกกรรมการ'));
  }
  function controls() {
    if (revoked) return;
    const hasDetail = authorizedDetail();
    const allowedWrites = hasDetail ? mutable(detail.schedule).filter(value => Object.hasOwn(actions, value)) : [];
    get('directory').disabled = busy || !!closeConfirm;
    get('detail').hidden = !selected;
    retry.hidden = !selected || !!controller || hasDetail || !drafts.has(selected);
    checked.hidden = !reconcile || !editable() || !allowedWrites.length;
    checked.disabled = busy;
    cancel.hidden = !hasDetail || !detail.schedule || !mutable(detail.schedule).includes('cancelled');
    cancel.disabled = busy || !!closeConfirm;
    get('history').hidden = !hasDetail || !detail.schedule;
    form.hidden = !hasDetail || (!allowedWrites.length && !drafts.has(selected));
    get('fields').disabled = !editable() || busy || !!closeConfirm || reconcile || !allowedWrites.length;
    const onsite = fields.mode.value === 'onsite';
    get('room').hidden = !onsite; get('link').hidden = onsite;
    fields.location.disabled = !onsite; fields.meeting_url.disabled = onsite;
    fields.location.required = onsite; fields.meeting_url.required = !onsite;
    fields.reason.required = fields.status.value === 'rescheduled';
  }
  function formFromDetail() {
    const schedule = detail.schedule;
    const start = bangkokInput(schedule?.starts_at), end = bangkokInput(schedule?.ends_at);
    draft = drafts.get(selected) || { version: detail.version, status: undefined, day: start.slice(0, 10), start: start.slice(11), end: end.slice(11),
      mode: schedule?.mode || 'onsite', location: schedule?.location || '', meeting_url: schedule?.meeting_url || '',
      reason: '', notes: schedule?.notes || '', committee: (schedule?.committee || []).map(row => ({ ...row })) };
    const allowed = mutable(schedule).filter(value => Object.hasOwn(actions, value));
    fields.status.replaceChildren(...allowed.map(value => new Option(actions[value], value)));
    if (draft.status && !allowed.includes(draft.status)) fields.status.prepend(new Option('กรุณาเลือกการดำเนินการใหม่', ''));
    fields.status.value = draft.status && allowed.includes(draft.status) ? draft.status : draft.status ? '' : allowed[0] || '';
    for (const key of ['day', 'start', 'end', 'mode', 'location', 'meeting_url', 'reason', 'notes']) fields[key].value = draft[key];
    get('teacher-query').value = ''; teacherQuery = ''; teachers.clear(); renderCommittee();
  }
  async function loadDetail(message = '') {
    if (!selected || !live()) return false;
    controller?.abort(); const current = controller = new AbortController(), id = selected;
    detail = null; history.clear(); teachers.clear(); get('server').replaceChildren();
    notice(get('status'), 'กำลังโหลดรายละเอียดและเวอร์ชันล่าสุด…'); controls();
    const valid = () => same(id) && controller === current;
    try {
      const result = await client.detail(id, current.signal);
      if (!valid()) return false;
      if (result.student?.id !== id) throw Error('รายละเอียดนักศึกษาไม่ตรงกับรายการที่เลือก');
      detail = result;
      get('student').textContent = `${detail.student.student_id} · ${name(detail.student)}`;
      const { schedule, eligibility } = detail;
      const server = get('server');
      server.append(make('p', `หัวข้อปัจจุบัน: ${detail.project?.topic || 'ไม่ระบุ'}`), make('p', `สิทธิ์ปัจจุบัน: ${eligibilityText(eligibility)}`),
        scheduleCard(document, detail, { privateFields: true }));
      if (schedule) server.append(make('p', `เวอร์ชันล่าสุด: ${detail.version}`));
      if (eligibility?.current?.evidence) server.append(make('p', `หลักฐาน CO-09 ปัจจุบัน: ${evidenceText(eligibility.current.evidence)}`));
      if (schedule?.original_eligibility) server.append(make('p', `หลักฐานเดิม: ${evidenceText(schedule.original_eligibility)}`));
      formFromDetail();
      reconcile = drafts.has(id) && draft.version !== detail.version;
      notice(get('status'), [message, reconcile ? 'เวอร์ชันเปลี่ยนแล้ว ร่างยังอยู่ โปรดเทียบข้อมูลล่าสุดก่อนใช้ร่างต่อ' : ''].filter(Boolean).join(' · '), !!reconcile);
      if (schedule) void history.load();
      return true;
    } catch (error) {
      if (valid()) {
        detail = null; get('server').replaceChildren(); history.clear();
        if ([401, 403].includes(error.status)) denied(error);
        else notice(get('status'), [message, errorMessage(error)].filter(Boolean).join(' · '), true);
      }
      return false;
    } finally { if (valid()) { controller = null; controls(); } }
  }
  function select(id) {
    if (busy || closeConfirm || !live()) return;
    controller?.abort(); controller = null; selected = id; detail = draft = null; reconcile = false;
    history.clear(); teachers.clear(); get('server').replaceChildren(); get('student').textContent = 'รายละเอียดนักศึกษา';
    controls(); if (id) { get('student').focus(); void loadDetail(); }
  }
  async function mutate(type, id, version, body) {
    if (!same(id) || !authorizedDetail() || busy || detail.version !== version) return;
    busy = true; controls(); notice(get('status'), 'กำลังบันทึกตาราง…');
    try {
      if (type === 'save') await client.save(id, version, body);
      else await client.cancel(id, version, body);
      if (!same(id)) return;
      if (type === 'save') drafts.delete(id);
      else if (draft) draft.cancelReason = '';
      showToast(type === 'save' ? 'บันทึกตารางสอบจบแล้ว' : 'ยกเลิกตารางสอบจบแล้ว', 'success');
      await Promise.all([loadDetail(), students.refresh()]);
    } catch (error) {
      if (!same(id)) return;
      if ([401, 403].includes(error.status)) { denied(error); return; }
      const code = error.data?.code;
      const knownConflict = ['FINAL_EXAM_ROOM_CONFLICT', 'FINAL_EXAM_COMMITTEE_CONFLICT'].includes(code);
      const message = errorMessage(error);
      if (!knownConflict && (!error.status || error.status >= 500 || [404, 409, 428].includes(error.status))) {
        await loadDetail(`${message} · โปรดตรวจตารางล่าสุดก่อนส่งใหม่ ไม่มีการส่งซ้ำอัตโนมัติ`);
      } else notice(get('status'), message, true);
      if (same(id)) { get('status').tabIndex = -1; get('status').focus(); }
    } finally { busy = false; if (live()) controls(); }
  }
  function requestCancel() {
    if (!live() || !authorizedDetail() || busy || closeConfirm || !mutable(detail.schedule).includes('cancelled') || !detail.schedule) return;
    const id = selected, version = detail.version;
    closeConfirm = showConfirmModal({ variant: 'danger', title: 'ยืนยันยกเลิกตารางสอบจบ',
      message: `ยกเลิกตารางของ ${name(detail.student)} · เวอร์ชัน ${version} ประวัติและหลักฐานเดิมจะยังเก็บไว้`,
      confirmLabel: 'ยืนยันยกเลิกตาราง', cancelLabel: 'กลับไปตรวจสอบ', reasonLabel: 'เหตุผลที่ยกเลิก', reasonMaxLength: 2000,
      initialReason: draft.cancelReason || '', returnFocus: cancel,
      onReasonChange: value => { draft.cancelReason = value; remember(); },
      onConfirm: reason => mutate('cancel', id, version, reason), onClose: () => { closeConfirm = null; controls(); },
      fallbackFocus: () => get('student') });
    controls();
  }
  function searchTeachers() {
    if (!editable() || busy || reconcile) return;
    teacherQuery = get('teacher-query').value.trim(); void teachers.load();
  }
  get('teacher-search').addEventListener('click', searchTeachers);
  get('teacher-query').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); searchTeachers(); } });
  search.elements.mode.addEventListener('change', () => {
    search.elements.query.disabled = search.elements.mode.value !== 'eligible';
    select(null); students.clear();
  });
  search.addEventListener('submit', event => {
    event.preventDefault(); if (!live() || busy || closeConfirm) return;
    listMode = search.elements.mode.value; query = search.elements.query.value.trim(); select(null); void students.load();
  });
  form.addEventListener('input', event => {
    if (!draft || !Object.hasOwn(draft, event.target.name) && event.target.name !== 'status') return;
    draft[event.target.name] = event.target.value; remember(); controls();
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!live() || !editable() || busy || closeConfirm || reconcile || !form.reportValidity()) return;
    const { day, start, end, mode, location, meeting_url, reason, notes, committee } = draft;
    const chosen = fields.status.value;
    if (!Object.hasOwn(actions, chosen) || !mutable(detail.schedule).includes(chosen)) return;
    if (!day || !start || !end || start >= end || (mode === 'onsite' ? !location.trim() : !/^https:\/\//i.test(meeting_url.trim())) || (chosen === 'rescheduled' && !reason.trim())) {
      notice(get('status'), 'กรุณาตรวจวันเวลา ห้องสอบหรือลิงก์ HTTPS และเหตุผลเมื่อเลื่อนสอบ', true); return;
    }
    remember();
    void mutate('save', selected, detail.version, { status: chosen, starts_at: bangkokISO(`${day}T${start}`), ends_at: bangkokISO(`${day}T${end}`),
      mode, location: mode === 'onsite' ? location.trim() : '', meeting_url: mode === 'online' ? meeting_url.trim() : '', notes, reason,
      committee: committee.map(({ teacher_id, role: memberRole }) => ({ teacher_id, role: memberRole })) });
  });

  function setActive(value) {
    if (revoked || (active === value)) return;
    active = value;
    if (value && live()) {
      select(null); void students.refresh();
    } else if (value) notice(get('access'), 'กรุณาเข้าสู่ระบบใหม่', true);
    else {
      controller?.abort(); controller = null; selected = detail = draft = null;
      students.clear(); teachers.clear(); history.clear(); get('server').replaceChildren(); get('student').textContent = 'รายละเอียดนักศึกษา';
      form.reset(); get('committee').replaceChildren(); notice(get('status'), ''); controls();
    }
  }
  const sessionChanged = () => { if (client.getToken() !== token) revoke('เซสชันเปลี่ยนแล้ว กรุณาเข้าสู่ระบบใหม่'); };
  function revoke(text = '') {
    active = false; revoked = true; closeConfirm?.(); controller?.abort(); drafts.clear();
    students.clear(); teachers.clear(); history.clear(); root.replaceChildren(make('h2', finalTitle));
    if (text) { const message = make('p'); notice(message, text, true); root.append(message); }
    target.removeEventListener('storage', sessionChanged);
  }
  target.addEventListener('storage', sessionChanged);
  controls();
  return { setActive, revoke, canLeave: () => !busy && !closeConfirm };
}
