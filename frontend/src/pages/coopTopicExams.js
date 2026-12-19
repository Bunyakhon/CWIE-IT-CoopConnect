import { topicExamClient } from '../api/coopTopicExams.api.js';
import { showToast, showConfirmModal } from '../ui/feedback.js';
import { node, renderDetail, reviewLabels, examLabels, roleLabels, transitions, name, date, bangkokInput, bangkokISO } from './coopTopicExamView.js';
import { createTopicResultView } from './coopTopicResultView.js';
import '../styles/coop_topic_exams.css';
import { documentUrl } from '../validators/projectDocumentUrl.js';

import { workspaceUi } from './coopWorkspaceUi.js';
import { statusBadge } from './coopDocumentStatus.js';

// Staff presentation only; queue fields and actions keep the existing API contract.
export function renderStaffExamTable(document, root, rows, onOpen) {
  const el = (tag, text, cls) => node(document, tag, text, cls), wrap = el('div', undefined, 'coop-tracking-table-wrap');
  wrap.tabIndex = 0; wrap.setAttribute('role', 'region'); wrap.setAttribute('aria-label', 'ตารางการสอบหัวข้อ CO-09');
  const table = el('table', undefined, 'coop-tracking-table'), head = el('thead'), heading = el('tr'), body = el('tbody');
  table.append(el('caption', 'รายการเอกสารและกำหนดสอบหัวข้อ CO-09'));
  for (const label of ['นักศึกษา', 'หัวข้อโครงการ', 'สถานะเอกสาร', 'สถานะสอบ', 'วันเวลา', 'กรรมการ', 'ดำเนินการ']) { const cell = el('th', label); cell.scope = 'col'; heading.append(cell); }
  head.append(heading); table.append(head, body); wrap.append(table); root.replaceChildren(wrap);
  if (!rows.length) { const row = el('tr'), cell = el('td', 'ไม่พบนักศึกษาตรงกับเงื่อนไขการค้นหา', 'staff-list-state'); cell.colSpan = 7; row.append(cell); body.append(row); }
  for (const row of rows) {
    const line = el('tr'), student = el('td', name(row.student)), review = el('td'), exam = el('td'), action = el('td');
    student.append(el('small', row.student.student_id));
    review.append(statusBadge(document, reviewLabels[row.document.review_status] || 'ยังไม่มีข้อมูลเอกสาร', row.document.review_status === 'pending' ? 'submitted' : row.document.review_status === 'needs_revision' ? 'rejected' : row.document.review_status));
    exam.append(statusBadge(document, examLabels[row.exam.status] || 'ยังไม่มีข้อมูลการสอบ', ['scheduled', 'completed'].includes(row.exam.status) ? 'generated' : row.exam.status === 'cancelled' ? 'cancelled' : 'submitted'));
    const button = el('button', 'ดูรายละเอียด', 'teacher-button'); button.type = 'button'; button.addEventListener('click', () => onOpen(row, button)); action.append(button);
    line.append(student, el('td', row.project?.topic || 'ยังไม่บันทึกหัวข้อโครงการ'), review, exam,
      el('td', row.exam.starts_at ? date(row.exam.starts_at) + (row.exam.ends_at ? ' ถึง ' + date(row.exam.ends_at) : '') : 'ยังไม่กำหนดวันสอบ'),
      el('td', row.exam.committee.map(member => (member.teacher ? name(member.teacher) : 'ยังไม่ระบุชื่อกรรมการ') + ' (' + (roleLabels[member.role] || member.role) + ')').join(', ') || 'ยังไม่ระบุกรรมการ'), action);
    body.append(line);
  }
}

function historyAction(entry, previous) {
  if (entry.snapshot?.action === 'retake') return 'จัดสอบรอบใหม่หลังผลไม่ผ่าน';
  if (entry.snapshot?.action === 'new-topic') return 'จัดสอบสำหรับหัวข้อใหม่';
  const status = entry.snapshot?.status;
  if (status === 'cancelled') return 'ยกเลิกการสอบ';
  if (status === 'rescheduled') return 'เลื่อนสอบ';
  if (status === 'completed') return 'บันทึกว่าสอบเสร็จสิ้น';
  if (status === 'scheduled') {
    if (entry.version === 1) return 'จัดตารางสอบ';
    if (previous?.snapshot?.status === 'cancelled') return 'จัดตารางอีกครั้งหลังยกเลิก';
    if (previous) return 'แก้ไขตารางสอบ';
  }
  return 'บันทึกตารางสอบ';
}

export function mountTopicExams({ document, container, role = 'student', client = topicExamClient(role), toast = showToast, confirm = showConfirmModal, view = null } = {}) {
  if (!container || container.dataset.co09Mounted) return;
  container.dataset.co09Mounted = 'true'; container.classList.add('co09-widget');
  const manager = role !== 'student', el = (tag, text, cls) => node(document, tag, text, cls);
  // A custom view belongs only to the student panel; manager markup remains unchanged.
  if (manager) view = null;
  container.innerHTML = view?.template || `<div class="co09-heading"><${role === 'staff' ? 'h1 tabindex="-1"' : 'h2'}>การสอบหัวข้อโครงการสหกิจศึกษา (CO-09)</${role === 'staff' ? 'h1' : 'h2'}>${role === 'staff' ? '' : '<button type="button" data-co09="refresh">โหลดข้อมูลล่าสุด / ลองใหม่</button>'}</div>
    <p data-co09="message" role="status" aria-live="polite"></p>${role === 'staff' ? '<button type="button" data-co09="refresh" hidden>ลองโหลดรายการอีกครั้ง</button>' : ''}
    ${manager ? `<form data-co09="search"><label>ค้นหานักศึกษาจากรหัสหรือชื่อ<input name="search" maxlength="100" type="search"></label><button type="submit">ค้นหา</button></form><div data-co09="list" class="co09-list"></div><div class="co09-actions" data-co09="paging" ${role === 'staff' ? 'hidden' : ''}><button data-co09="prev" type="button">ก่อนหน้า</button><span data-co09="page"></span><button data-co09="next" type="button">ถัดไป</button></div>` : ''}
    <section data-co09="workspace" ${manager ? 'hidden' : ''}><div data-co09="identity"></div><div data-co09="detail"></div><div data-co09="fileActions" class="co09-actions" hidden><button type="button" data-co09="preview">เปิดดู PDF</button><button type="button" data-co09="download">ดาวน์โหลด PDF</button></div>
    ${manager ? `<form data-co09="review"><fieldset><legend>ตรวจเอกสาร CO-09</legend><label>สถานะการตรวจ<select name="review_status"><option value="approved">ผ่านการตรวจ</option><option value="needs_revision">ต้องแก้ไข</option></select></label><label>เหตุผลให้แก้ไข<textarea name="review_reason" maxlength="2000" rows="2"></textarea></label><button type="submit">บันทึกผลตรวจ</button></fieldset></form>
    <form data-co09="schedule"><fieldset><legend>จัดตารางสอบหัวข้อโครงการ CO-09</legend><p>วันเวลา Asia/Bangkok · จำนวนกรรมการยังไม่มีข้อกำหนดยืนยันในระบบ</p><div class="co09-grid"><label>สถานะสอบ<select name="status"></select></label><label>วันสอบ<input name="day" type="date"></label><label>เวลาเริ่ม<input name="start" type="time"></label><label>เวลาสิ้นสุด<input name="end" type="time"></label><label>รูปแบบสอบ<select name="mode"><option value="onsite">On-site</option><option value="online">Online</option></select></label><label>ห้องสอบ / สถานที่<input name="location" maxlength="500"></label><label>Meeting URL (HTTPS)<input name="meeting_url" type="url" maxlength="2000"></label><label>เหตุผลเลื่อน / ยกเลิก<textarea name="reason" maxlength="2000" rows="2"></textarea></label><label class="co09-wide">หมายเหตุ<textarea name="notes" maxlength="5000" rows="2"></textarea></label></div><h4>กรรมการสอบ</h4><div data-co09="committee"></div><button data-co09="add" type="button">เพิ่มกรรมการ</button><div class="co09-actions"><button type="submit">บันทึกตารางสอบ</button><button data-co09="reloadDetail" type="button">โหลดรายละเอียดล่าสุด</button></div></fieldset></form><div data-co09="history"></div>` : `<form data-co09="upload"><fieldset><legend>CO-09 — ใบยื่นสอบหัวข้อโครงการสหกิจศึกษา</legend><label>เลือกไฟล์ PDF ขนาดไม่เกิน 10MB<input name="file" type="file" accept=".pdf,application/pdf" required></label><p>ไฟล์ใหม่บันทึกแยกจากไฟล์เดิม และเริ่มรอตรวจอีกครั้ง</p><button type="submit">อัปโหลด PDF</button></fieldset></form><form data-co09="url"><fieldset><legend>URL เอกสาร CO-09</legend><label>HTTPS URL<input name="document_url" type="url" maxlength="2000"></label><p>URL และ PDF บันทึกแยกกัน การบันทึก URL ไม่ถือว่าอัปโหลด PDF แล้ว</p><button type="submit">บันทึก URL</button></fieldset></form>`}</section>`;
  let detailDialog = null;
  const get = key => container.querySelector(`[data-co09="${key}"]`) || detailDialog?.body.querySelector(`[data-co09="${key}"]`), input = (form, key) => get(form).elements.namedItem(key);
  const documentControls = { files: get('fileActions'), upload: get('upload'), url: get('url') };
  if (!manager && !view) {
    const urlInput = input('url', 'document_url');
    urlInput.placeholder = 'https://www.overleaf.com/...';
    urlInput.parentElement.firstChild.textContent = 'ลิงก์ Overleaf สำหรับเอกสาร CO-09';
    get('url').querySelector('p').textContent = 'บันทึกแยกจาก PDF · ตรวจสอบสิทธิ์การแชร์เพื่อให้อาจารย์ที่เกี่ยวข้องเปิดเอกสารได้';
  }
  const urlFeedback = manager ? null : el('p', '', 'message error');
  function urlError(message = '') {
    if (manager) return;
    urlFeedback.textContent = message;
    urlFeedback.hidden = !message;
    input('url', 'document_url').setAttribute('aria-invalid', String(Boolean(message)));
  }
  if (!manager) {
    // Route URL errors through the shared Thai validation, without native popups.
    documentControls.url.noValidate = true;
    const urlInput = input('url', 'document_url');
    urlFeedback.id = `${container.id || 'co09Student'}UrlValidation`;
    urlFeedback.hidden = true;
    urlFeedback.setAttribute('role', 'alert');
    urlInput.closest('label').after(urlFeedback);
    urlInput.setAttribute('aria-describedby', [urlInput.getAttribute('aria-describedby'), urlFeedback.id].filter(Boolean).join(' '));
    urlInput.addEventListener('input', () => {
      try { documentUrl(urlInput.value, 'overleaf'); urlError(); }
      catch (error) { urlError(error.message); }
    });
  }
  let current = null, teachers = [], page = 1, hasNext = false, busy = false, dirty = false, conflict = false, readFailed = false, serial = 0, session = client.getToken(), revoked = false;
  let previewUrl = null;
  const dirtyForms = new Set();
  let retake = null, resultView = null;
  if (manager) {
    const cancel = el('button', 'ออกจากการจัดสอบรอบใหม่');
    cancel.type = 'button'; cancel.dataset.co09 = 'cancelRetake'; cancel.hidden = true;
    get('schedule').after(cancel);
    const notice = el('p', 'ล็อกกรรมการ วัน เวลา และสถานที่หลังมีการยืนยันผลแล้ว');
    notice.dataset.co09 = 'committeeLockNotice'; notice.hidden = true;
    get('schedule').before(notice);
    cancel.addEventListener('click', () => mayReload(() => readDetail(detailPath())));
  }
  if (role === 'staff') { detailDialog = workspaceUi(document).modal(container); detailDialog.panel.classList.add('co09-widget', 'co09-staff-dialog'); container.staffCanLeave = () => !busy && !dirty && !detailDialog.isOpen; }
  const live = () => !revoked && !!session && client.getToken() === session;
  function clearPreview() { get('pdfPreview')?.remove(); if (previewUrl) URL.revokeObjectURL(previewUrl); previewUrl = null; }
  function wipe() { revoked = true; ++serial; current = null; clearPreview(); view?.clear?.(document); get('detail').replaceChildren(); get('identity').replaceChildren(); get('list')?.replaceChildren(); get('workspace').hidden = true; detailDialog?.dispose(); if (!manager) { dirty = false; dirtyForms.clear(); documentControls.upload.reset(); documentControls.url.reset(); urlError(); controls(); } say('สถานะเข้าสู่ระบบเปลี่ยนแล้ว กรุณาเข้าสู่ระบบใหม่', true); }
  function say(message, error = false) { if (detailDialog?.isOpen) { detailDialog.message.textContent = message; detailDialog.message.setAttribute('role', error ? 'alert' : 'status'); } get('message').textContent = message; get('message').setAttribute('role', error ? 'alert' : 'status'); }
  function controls() {
    container.setAttribute('aria-busy', String(busy));
    for (const control of new Set([...container.querySelectorAll('button,input,select,textarea'), ...get('workspace').querySelectorAll('button,input,select,textarea')])) control.disabled = busy || !live();
    if (!current) for (const control of get('workspace').querySelectorAll('button,input,select,textarea')) control.disabled = true;
    if (detailDialog) { detailDialog.busy = busy; detailDialog.dirty = dirty; get('refresh').hidden = !readFailed; }
    if (!manager && view) get('refresh').hidden = !readFailed && !conflict;
    if (manager) {
      get('prev').disabled ||= page === 1; get('next').disabled ||= !hasNext;
      get('schedule').querySelector('fieldset').disabled = busy || !current || !live() || (current.exam.status === 'completed' && !retake);
      const locked = Boolean(current?.exam.committee_locked && !retake);
      get('committeeLockNotice').hidden = !locked;
      if (locked) {
        get('add').disabled = true;
        for (const control of get('committee').querySelectorAll('button,select')) control.disabled = true;
        for (const field of ['day','start','end','mode','location','meeting_url']) input('schedule',field).disabled = true;
        const status = input('schedule','status');
        for (const option of status.options) option.disabled = ![current.exam.status, 'completed'].includes(option.value);
        if (status.selectedOptions[0]?.disabled) status.value = current.exam.status;
      }
    }
  }
  function failure(error) {
    if (role === 'staff') readFailed = ![401, 403].includes(error.status);
    if (!live() || error.data?.code === 'CO09_SESSION_CHANGED') { wipe(); return; }
    if (!manager && error.data?.code === 'CO09_URL_INVALID') urlError(error.message || 'กรุณาระบุลิงก์ HTTPS จาก overleaf.com หรือ www.overleaf.com');
    if (error.status === 409 || error.data?.code === 'CO09_COMMIT_UNCERTAIN') conflict = true;
    if (role === 'staff' && !detailDialog.isOpen) get('list').replaceChildren(el('p', 'โหลดรายการไม่สำเร็จ กรุณาลองอีกครั้ง', 'staff-list-state'));
    say(`${error.message || 'ดำเนินการไม่สำเร็จ'}${conflict ? ' ร่างยังคงอยู่ โปรดโหลดรายละเอียดล่าสุดเพื่อตรวจสอบก่อนบันทึกซ้ำ' : ''}`, true);
  }
  async function run(action) {
    if (busy || !live()) return;
    busy = true; if (role === 'staff') readFailed = false; view?.setBusy?.(container, true); controls(); say('กำลังดำเนินการ...');
    try { await action(); } catch (error) { failure(error); } finally { busy = false; view?.setBusy?.(container, false); controls(); }
  }
  const detailPath = () => manager ? `/manage/students/${current.student.id}` : '/me';
  function newResultView() {
    const path = `${detailPath()}/result`;
    return createTopicResultView(document, { load: () => client.call(path), onRetake: manager ? beginRetake : null,
      parentModal: detailDialog?.parent, confirm,
      canMutate: () => live() && !busy && !!current && `${detailPath()}/result` === path && (!detailDialog || detailDialog.isOpen),
      onLoaded: result => {
        if (manager && current && result?.schedule_version === current.exam.version && result.committee_locked) { current.exam.committee_locked = true; controls(); }
      },
      onOpenRevision: manager ? ({ attempt_id, result_revision, schedule_version }, reason) => client.call(`${path}/revision`, {
        method: 'POST', version: schedule_version, body: { attempt_id, result_revision, reason },
      }) : null,
    });
  }
  function invalidateResult() {
    if (!current || !resultView?.isConnected) return;
    const next = newResultView();
    const wasOpen = resultView.open;
    resultView.replaceWith(next); resultView = next;
    next.open = wasOpen;
  }
  function render(resetForm) {
    clearPreview(); const { documentCard, examCard, uploadTarget = documentCard, urlTarget = documentCard } = (view?.renderDetail || renderDetail)(document, get('detail'), current);
    resultView = examCard ? newResultView() : null;
    if (resultView) examCard.append(resultView);
    uploadTarget.append(documentControls.files);
    if (!manager) { uploadTarget.append(documentControls.upload); urlTarget.append(documentControls.url); }
    get('workspace').hidden = false;
    if (detailDialog && !detailDialog.isOpen) { const workspace = get('workspace'); detailDialog.body.append(workspace); detailDialog.open('รายละเอียด CO-09 · ' + name(current.student), document.activeElement, () => { clearPreview(); container.append(workspace); workspace.hidden = true; retake = null; dirty = false; dirtyForms.clear(); }); }
    get('fileActions').hidden = !current.document.file;
    get('identity').replaceChildren(el('p', `${current.student.student_id} · ${name(current.student)} · ${current.student.major || '-'}`), el('p', `อาจารย์ที่ปรึกษาโครงการ: ${name(current.advisor)}`));
    if (!manager) { if (!dirtyForms.has('url')) { input('url','document_url').value = current.document.document_url; urlError(); } return; }
    if (!dirtyForms.has('review') || resetForm === 'review') { input('review','review_status').value = current.document.review_status === 'needs_revision' ? 'needs_revision' : 'approved'; input('review','review_reason').value = current.document.review_reason || ''; }
    if (!dirtyForms.has('schedule') || resetForm === 'schedule') {
    const exam = retake ? { committee: [] } : current.exam, start = bangkokInput(exam.starts_at), end = bangkokInput(exam.ends_at), statuses = retake ? ['scheduled'] : transitions[exam.status] || [];
    input('schedule','status').replaceChildren(...statuses.map(status => { const opt = el('option', examLabels[status]); opt.value = status; return opt; }));
    for (const [key, value] of Object.entries({ day: start.slice(0,10), start: start.slice(11), end: end.slice(11), mode: exam.mode || 'onsite', location: exam.location || '', meeting_url: exam.meeting_url || '', notes: exam.notes || '', reason: '' })) input('schedule',key).value = value;
    get('schedule').querySelector('fieldset').disabled = !retake && exam.status === 'completed';
    get('committee').replaceChildren(); for (const member of exam.committee) addCommittee(member);
    }
    get('schedule').querySelector('legend').textContent = retake?.kind === 'new-topic' ? 'จัดสอบ CO-09 สำหรับหัวข้อใหม่' : retake ? 'จัดสอบ CO-09 รอบใหม่' : 'จัดตารางสอบหัวข้อโครงการ CO-09';
    get('schedule').querySelector('button[type="submit"]').textContent = retake ? 'บันทึกตารางสอบรอบใหม่' : 'บันทึกตารางสอบ';
    get('cancelRetake').hidden = !retake;
    renderHistory();
  }
  function beginRetake(result, kind) {
    if (!live() || busy || retake || !current) return;
    if (conflict || result.schedule_version !== current.exam.version) {
      say('ตารางสอบเปลี่ยนแล้ว กรุณาโหลดรายละเอียดล่าสุดก่อนจัดสอบใหม่', true);
      return;
    }
    const start = () => {
      if (!live() || busy || retake || !current || result.schedule_version !== current.exam.version) return;
      retake = { ...result, kind }; render('schedule');
      dirtyForms.add('schedule'); dirty = true; controls();
      say(kind === 'new-topic' ? `กำลังจัดสอบสำหรับหัวข้อ: ${result.current_topic}` : 'กรอกกำหนดสอบและเลือกกรรมการสำหรับรอบใหม่');
      input('schedule', 'day').focus();
    };
    if (!dirtyForms.has('schedule')) start();
    else confirm({ parentModal: detailDialog?.parent, title: 'เริ่มจัดสอบรอบใหม่', message: 'การเริ่มรอบใหม่จะแทนที่ร่างตารางเดิมที่ยังไม่บันทึก', onConfirm: start });
  }
  function renderHistory() {
    const root = get('history'), exam = current.exam, history = exam.history || [];
    root.replaceChildren(el('h4', 'ประวัติกำหนดการ'));
    if (exam.version > 0 && !history.some(entry => entry.version === exam.version)) {
      const retry = el('button', 'โหลดประวัติอีกครั้ง');
      retry.type = 'button'; retry.disabled = busy || !live();
      retry.addEventListener('click', () => run(async () => {
        const loaded = await refreshHistory();
        if (live()) say(loaded ? 'โหลดประวัติล่าสุดแล้ว' : 'ยังยืนยันประวัติล่าสุดไม่ได้ กรุณาลองใหม่', !loaded);
      }));
      root.append(el('p', 'ยังโหลดประวัติของเวอร์ชันปัจจุบันไม่ได้'), retry);
    } else if (!history.length) root.append(el('p', 'ยังไม่มีประวัติกำหนดการ'));
    const list = el('ol');
    history.forEach((entry, index) => {
      const snapshot = entry.snapshot || {}, item = el('li');
      const previous = history[index + 1]?.version === entry.version - 1 ? history[index + 1] : null;
      item.append(el('strong', `เวอร์ชัน ${entry.version} · ${historyAction(entry, previous)}`),
        el('p', `สถานะตาราง: ${examLabels[snapshot.status] || 'ไม่ระบุ'} · บันทึกเมื่อ ${date(entry.createdAt)} · ผู้ดำเนินการ: ${entry.actor || 'ไม่ระบุ'}`));
      if (snapshot.starts_at && snapshot.ends_at) item.append(el('p', `กำหนดสอบ: ${date(snapshot.starts_at)} – ${date(snapshot.ends_at)} (Asia/Bangkok)`));
      if (snapshot.mode === 'online') item.append(el('p', 'รูปแบบสอบ: ออนไลน์'));
      else if (snapshot.location) item.append(el('p', `สถานที่สอบ: ${snapshot.location}`));
      if (snapshot.reason) item.append(el('p', `เหตุผล: ${snapshot.reason}`));
      list.append(item);
    });
    if (history.length) root.append(list);
  }
  async function refreshHistory() {
    const exam = current.exam;
    try {
      const result = await client.call(detailPath());
      if (!live()) { wipe(); return false; }
      const latest = result.data?.exam;
      if (latest?.id !== exam.id || !Array.isArray(latest.history)) return false;
      // Keep the editor on its acknowledged revision; history reload must not
      // replace unrelated drafts or rebase a stale schedule form.
      exam.history = latest.history.filter(entry => entry.version <= exam.version);
      renderHistory();
      return exam.history.some(entry => entry.version === exam.version);
    } catch {
      if (!live()) wipe();
      return false;
    }
  }
  function addCommittee(member = {}) {
    const row = el('div', undefined, 'co09-committee-row'), teacherLabel = el('label','อาจารย์กรรมการ'), select = el('select'); select.required = true; select.dataset.teacher = 'true';
    const placeholder = el('option','เลือกอาจารย์'); placeholder.value = ''; select.append(placeholder);
    for (const teacher of teachers) { const option = el('option',name(teacher)); option.value = teacher.id; select.append(option); }
    if (member.teacher_id && !teachers.some(item => item.id === member.teacher_id)) { const old = el('option', `${name(member.teacher)} (ไม่พร้อมใช้งาน)`); old.value = member.teacher_id; select.append(old); }
    select.value = member.teacher_id || ''; teacherLabel.append(select);
    const roleLabel = el('label','บทบาท'), roles = el('select'); roles.dataset.role = 'true';
    for (const [key,label] of Object.entries(roleLabels)) { const option = el('option',label); option.value = key; roles.append(option); } roles.value = member.role || 'member'; roleLabel.append(roles);
    const remove = el('button','ลบกรรมการ'); remove.type = 'button'; remove.addEventListener('click', () => { row.remove(); dirty = true; dirtyForms.add('schedule'); controls(); }); row.append(teacherLabel,roleLabel,remove); get('committee').append(row);
  }
  async function readDetail(path) { const response = await client.call(path); if (!live()) return wipe(); current = response.data; retake = null; readFailed = false; conflict = false; dirty = false; dirtyForms.clear(); render(); say(manager ? 'โหลดข้อมูลล่าสุดแล้ว' : ''); }
  async function mayReload(action) {
    if (!dirty && !conflict) return run(action);
    confirm({ parentModal: detailDialog?.parent, title: 'โหลดข้อมูลล่าสุด', message: 'ร่างที่ยังไม่บันทึกจะถูกแทนที่ กรุณาตรวจสอบข้อมูลล่าสุดก่อนแก้ไขหรือบันทึกอีกครั้ง', confirmLabel: 'โหลดข้อมูลล่าสุด', onConfirm: () => run(action) });
  }
  async function refresh() {
    if (!manager) {
      try { return await readDetail('/me'); }
      catch (error) { readFailed = true; if (!current) view?.loadError?.(document); throw error; }
    }
    if (role === 'staff') get('paging').hidden = true; if (role === 'staff') get('list').replaceChildren(el('p', 'กำลังโหลดรายการ CO-09...', 'staff-list-state'));
    const sequence = ++serial, result = await client.call(`/manage/students?page=${page}&search=${encodeURIComponent(input('search','search').value.trim())}`);
    if (!live() || sequence !== serial) return;
    hasNext = result.has_next; get('paging').hidden = role === 'staff' && page === 1 && !hasNext; get('list').replaceChildren(); get('page').textContent = `หน้า ${page}`;
    if (role === 'staff') renderStaffExamTable(document, get('list'), result.data, row => mayReload(async () => { teachers = (await client.call('/manage/teachers')).data; await readDetail(`/manage/students/${row.student.id}`); }));
    else for (const row of result.data) {
      const card = el('article',undefined,'co09-card'); card.append(el('h3',`${row.student.student_id} · ${name(row.student)}`), el('p',row.project?.topic || 'ยังไม่บันทึกหัวข้อ'), el('p',`${reviewLabels[row.document.review_status]} · ${examLabels[row.exam.status]}`), el('p',`${date(row.exam.starts_at)} – ${date(row.exam.ends_at)} · ${row.exam.location || '-'}`), el('p',row.exam.committee.map(member => `${name(member.teacher)} (${roleLabels[member.role]})`).join(', ') || 'ยังไม่ระบุกรรมการ'));
      const button = el('button','ดูรายละเอียด / จัดตาราง'); button.type = 'button'; button.addEventListener('click', () => mayReload(async () => { teachers = (await client.call('/manage/teachers')).data; await readDetail(`/manage/students/${row.student.id}`); get('workspace').scrollIntoView({ block: 'start' }); const heading = get('workspace').querySelector('h3'); if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); } })); card.append(button); get('list').append(card);
    }
    say(result.data.length ? (role === 'staff' ? `พบ ${result.data.length} รายการในหน้า ${page}${hasNext ? ' · มีหน้าถัดไป' : ''}` : 'โหลดรายการแล้ว') : 'ยังไม่มีนักศึกษาตรงกับการค้นหา');
  }
  async function save(path, options, apply) {
    if (conflict) { say('โปรดโหลดรายละเอียดล่าสุดเพื่อตรวจสอบก่อนบันทึกซ้ำ', true); return; }
    const result = await client.call(path, options); if (!live()) return wipe();
    const savedForm = path.endsWith('/review') ? 'review' : /\/(schedule|retake|new-topic)$/.test(path) ? 'schedule' : path.endsWith('document-url') ? 'url' : 'upload';
    apply(result.data); dirtyForms.delete(savedForm); dirty = dirtyForms.size > 0; conflict = false; render(savedForm); say('บันทึกสำเร็จ'); toast('บันทึก CO-09 สำเร็จ','success');
    if (manager) {
      // Read back persisted history without replacing drafts or fabricating an event.
      const historyLoaded = savedForm !== 'schedule' || await refreshHistory();
      if (!live()) return;
      const message = historyLoaded ? 'บันทึกสำเร็จ' : 'บันทึกสำเร็จ แต่ยังโหลดประวัติล่าสุดไม่ได้';
      try { await refresh(); if (live()) say(message, !historyLoaded); }
      catch { if (!live()) wipe(); else { readFailed = true; say(`${message} · โหลดรายการล่าสุดไม่สำเร็จ กรุณาลองใหม่`, true); } }
    }
  }
  get('refresh').addEventListener('click', () => manager ? run(refresh) : mayReload(refresh));
  const markDirty = event => { dirty = true; if (detailDialog) detailDialog.dirty = true; const form = event.target.closest('form'); if (form) dirtyForms.add(form.dataset.co09); };
  get('workspace').addEventListener('input', markDirty); get('workspace').addEventListener('change', markDirty);
  for (const action of ['preview','download']) get(action).addEventListener('click', () => run(async () => {
    const result = await client.call(`${detailPath()}/document/${action}`, { responseType: 'blob' }); if (!live()) return wipe();
    clearPreview(); previewUrl = URL.createObjectURL(result);
    if (action === 'download') { const link = el('a'); link.href = previewUrl; link.download = current.document.file.original_name; link.click(); setTimeout(clearPreview, 1000); }
    else {
      const panel = el('section'), close = el('button','ปิด PDF'), frame = el('iframe'); panel.dataset.co09 = 'pdfPreview'; close.type = 'button'; close.addEventListener('click',clearPreview); frame.title = 'Protected Preview CO-09'; frame.src = previewUrl; panel.append(close,frame); get('fileActions').after(panel);
    }
    say('โหลด PDF แล้ว');
  }));
  if (manager) {
    get('search').addEventListener('submit', event => { event.preventDefault(); page = 1; run(refresh); });
    get('prev').addEventListener('click', () => { if (page > 1) { page--; run(refresh); } }); get('next').addEventListener('click', () => { if (hasNext) { page++; run(refresh); } });
    get('add').addEventListener('click', () => { addCommittee(); dirty = true; dirtyForms.add('schedule'); controls(); });
    get('reloadDetail').addEventListener('click', () => mayReload(() => readDetail(detailPath())));
    get('review').addEventListener('submit', event => { event.preventDefault(); run(() => save(`${detailPath()}/review`, { method: 'PUT', version: current.document.version, body: { review_status: input('review','review_status').value, review_reason: input('review','review_reason').value } }, data => { current.document = data; })); });
    get('schedule').addEventListener('submit', event => {
      event.preventDefault(); const field = key => input('schedule',key).value;
      const committee = [...get('committee').children].map(row => ({ teacher_id: row.querySelector('[data-teacher]').value, role: row.querySelector('[data-role]').value }));
      const body = { status: field('status'), starts_at: bangkokISO(field('day') && field('start') ? `${field('day')}T${field('start')}` : ''), ends_at: bangkokISO(field('day') && field('end') ? `${field('day')}T${field('end')}` : ''), mode: field('mode'), location: field('location'), meeting_url: field('meeting_url'), notes: field('notes'), reason: field('reason'), committee };
      const apply = data => { current.exam = { ...data, history: current.exam.history || [] }; retake = null; };
      if (!retake) {
        run(() => save(`${detailPath()}/schedule`, { method: 'PUT', version: current.exam.version, body }, apply));
        return;
      }
      const { attempt_id, result_revision, schedule_version, kind, current_topic_revision } = retake;
      confirm({ parentModal: detailDialog?.parent, title: 'ยืนยันการจัดสอบ CO-09 รอบใหม่',
        message: 'ระบบจะสร้างรอบสอบใหม่โดยคงผลสอบและกรรมการของรอบเดิมไว้', confirmLabel: 'จัดสอบรอบใหม่',
        onConfirm: () => run(() => save(`${detailPath()}/${kind}`, { method: 'POST', version: schedule_version,
          body: { attempt_id, result_revision, schedule: body, ...(kind === 'new-topic' ? { topic_revision: current_topic_revision } : {}) } }, apply)) });
    });
  } else {
    get('upload').addEventListener('submit', event => { event.preventDefault(); run(async () => {
      const file = input('upload','file').files[0]; if (!file || file.type !== 'application/pdf' || !/\.pdf$/i.test(file.name) || file.size > 10 * 1024 * 1024) throw Error('รองรับ PDF เท่านั้น ขนาดไม่เกิน 10MB');
      const body = new FormData(); body.append('file',file);
      await save('/me/document', { method: 'POST', version: current.document.version, body }, data => { current.document = data; input('upload','file').value = ''; });
    }); });
    get('url').addEventListener('submit', event => {
      event.preventDefault();
      if (!current || busy || !live()) return;
      let url;
      try { url = documentUrl(input('url','document_url').value, 'overleaf'); urlError(); }
      catch (error) { urlError(error.message); input('url','document_url').focus(); return; }
      run(() => save('/me/document-url', { method: 'PUT', version: current.document.version, body: { document_url: url } }, data => { current.document = data; }));
    });
  }
  const target = document.defaultView;
  target?.addEventListener('storage', () => { if (!live()) { wipe(); controls(); } });
  target?.addEventListener('pagehide',clearPreview);
  if (role === 'staff') document.addEventListener('staff:viewchange', event => { if (role === 'staff' && event.detail?.view === 'co09Manager' && !dirty && !detailDialog.isOpen) run(refresh); });
  controls();
  return { refresh: () => !manager && dirty ? Promise.resolve() : run(refresh), invalidateResult, ready: manager ? run(refresh) : Promise.resolve(), revoke: wipe, hasChanges: () => dirty, isBusy: () => busy };
}

if (typeof document !== 'undefined') {
  const staff = document.body.dataset.workflowRole === 'department_staff';
  // Super Admin mounts this module lazily after its live permission check.
  if (staff) mountTopicExams({ document, container: document.getElementById('co09Manager'), role: 'staff' });
}
