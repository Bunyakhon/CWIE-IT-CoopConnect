import * as api from '../api/supervision.api.js';
import { showToast, showConfirmModal, setButtonLoading } from '../ui/feedback.js';
import { element } from './supervisionView.js';
export function mountSupervisionResult({ document, container, appointment, studentId = null, services = api, confirm = showConfirmModal, toast = showToast, loading = setButtonLoading, onAuthError = () => {}, onSaved = () => {}, isSessionLive = () => true, onOpen = load => load(), onRefreshAppointment }) {
  const teacher = !!studentId, root = element(document, 'section', '', 'supervision-result'); container.append(root);
  const open = element(document, 'button', `ผลนิเทศครั้งที่ ${appointment.visit_number}`, 'teacher-button'); open.type = 'button'; open.dataset.resultVisit = String(appointment.visit_number); root.append(open);
  const panel = element(document, 'div'), message = element(document, 'p', '', 'supervision-result-message'); panel.hidden = true; root.append(panel); panel.append(message);
  const statusBadge = teacher ? element(document, 'span', '', 'teacher-result-status') : null;
  if (statusBadge) { statusBadge.hidden = true; panel.prepend(statusBadge); message.setAttribute('role', 'status'); message.setAttribute('aria-live', 'polite'); }
  let current = null, busy = false, modal = false, disposed = false, dirty = false, generation = 0, operation = 0;
  let reviewRequired = false, closeConfirmation = null;
  const urls = new Set(), fields = {}, inputs = {}, previews = {}, savedPreviews = [];
  const say = text => { message.textContent = text; };
  const form = document.createElement('form'), fieldset = document.createElement('fieldset'), history = element(document, 'div', '', 'supervision-result-history'); form.append(fieldset);
  if (teacher) {
    fieldset.append(element(document, 'p', 'บันทึกเชิงบรรยาย ไม่ใช่แบบประเมินคะแนนอย่างเป็นทางการ · ต้องบันทึกฉบับร่างและตรวจทานก่อนยืนยันเสร็จสมบูรณ์'));
    for (const [key, title] of [['visited_on','วันที่นิเทศจริง'],['summary','ผลการนิเทศ / สิ่งที่พบ'],['issues','ปัญหาและอุปสรรค'],['recommendations','ข้อเสนอแนะ / การติดตาม']]) {
      const label = element(document, 'label', title); const input = document.createElement(key === 'visited_on' ? 'input' : 'textarea'); input.id = `result_${appointment.visit_number}_${key}`;
      if (key === 'visited_on') input.type = 'date'; else { input.maxLength = 5000; input.rows = 4; }
      label.append(input); fieldset.append(label); fields[key] = input; input.addEventListener('input', () => { dirty = true; controls(); });
    }
    for (const slot of [1,2]) {
      const label = element(document, 'label', `ภาพหลักฐาน ${slot} · PNG / JPEG สูงสุด 5 MB`), input = document.createElement('input'), preview = document.createElement('img'); input.type = 'file'; input.accept = '.png,.jpg,.jpeg'; input.id = `result_${appointment.visit_number}_image_${slot}`; preview.alt = `ตัวอย่างภาพหลักฐาน ${slot}`; preview.hidden = true;
      input.addEventListener('change', () => {
        clearLocalPreview(slot);
        dirty = true; controls();
        const file = input.files?.[0]; if (!file) return;
        if (!['image/png','image/jpeg'].includes(file.type) || !/\.(png|jpe?g)$/i.test(file.name) || file.size < 1 || file.size > 5 * 1024 * 1024) { input.value = ''; say('รองรับ PNG / JPEG สูงสุดภาพละ 5 MB'); return; }
        const url = URL.createObjectURL(file); preview.dataset.localUrl = url; preview.src = url; preview.hidden = false; say('ภาพนี้ยังไม่บันทึก กรุณาบันทึกฉบับร่าง');
      });
      label.append(input, preview); fieldset.append(label); inputs[slot] = input; previews[slot] = preview;
    }
    panel.append(form);
  }
  const readback = element(document, 'div', '', 'supervision-result-readback'); panel.append(readback);
  const actions = element(document, 'div', '', 'supervision-actions'), save = element(document, 'button', 'บันทึกฉบับร่าง', 'teacher-button'), complete = element(document, 'button', 'ยืนยันผลเสร็จสมบูรณ์', 'teacher-button'), reload = element(document, 'button', 'โหลดผลล่าสุด', 'teacher-button'); save.type = 'submit'; complete.type = reload.type = 'button';
  const refreshAppointment = element(document, 'button', 'กลับไปโหลดนัดล่าสุด', 'teacher-button'); refreshAppointment.type = 'button';
  if (teacher) { save.classList.add('teacher-button--primary'); complete.classList.add('teacher-button--success'); }
  reload.hidden = true;
  if (teacher) { form.append(save); actions.append(complete, refreshAppointment); } actions.append(reload); panel.append(actions, history);
  const canManage = () => teacher && current?.can_manage_result === true;
  const canWrite = () => canManage() && appointment.status === 'confirmed' && current.result?.status !== 'completed' && !reviewRequired;
  const alive = () => !disposed && isSessionLive();
  const currentOperation = ticket => alive() && ticket === operation;
  const denied = error => [401, 403].includes(error.status) || (teacher && error.status === 404);
  function controls() {
    open.disabled = busy || modal || (teacher && dirty);
    reload.disabled = busy || modal;
    form.hidden = !canWrite() && !(reviewRequired && dirty);
    complete.hidden = !canWrite();
    fieldset.disabled = busy || modal || (!canWrite() && !(reviewRequired && dirty));
    for (const input of Object.values(fields)) input.readOnly = reviewRequired;
    for (const input of Object.values(inputs)) input.disabled = reviewRequired;
    save.disabled = busy || modal || !canWrite();
    complete.disabled = busy || modal || dirty || complete.hidden || current?.result?.status !== 'draft';
    refreshAppointment.hidden = !onRefreshAppointment || !reviewRequired || !current;
    refreshAppointment.disabled = busy || modal;
    refreshAppointment.textContent = dirty ? 'ทิ้งร่างและโหลดนัดล่าสุด' : 'กลับไปโหลดนัดล่าสุด';
  }
  function clearUrls() { for (const url of urls) URL.revokeObjectURL(url); urls.clear(); }
  function clearLocalPreview(slot) {
    const preview = previews[slot]; if (!preview) return;
    if (preview.dataset.localUrl) URL.revokeObjectURL(preview.dataset.localUrl);
    preview.hidden = true; preview.removeAttribute('src'); delete preview.dataset.localUrl;
  }
  function clearReadback() {
    ++generation; clearUrls(); readback.replaceChildren(); history.replaceChildren(); savedPreviews.length = 0;
    if (statusBadge) { statusBadge.hidden = true; statusBadge.textContent = ''; delete statusBadge.dataset.status; }
  }
  function resetDraft(row = null) {
    for (const key of Object.keys(fields)) fields[key].value = row?.[key] || '';
    for (const slot of [1,2]) { if (inputs[slot]) inputs[slot].value = ''; clearLocalPreview(slot); }
    dirty = false;
  }
  function clearResult() {
    ++operation; current = null; reviewRequired = false; busy = false;
    clearReadback(); resetDraft(); controls();
  }
  async function showImage(parent, id, caption, ticket) {
    if (!id || !alive() || ticket !== generation) return;
    const wrapper = element(document, 'figure'), image = document.createElement('img'); image.alt = caption; wrapper.append(image, element(document, 'figcaption', caption)); parent.append(wrapper);
    try {
      const blob = await services.getSupervisionImage(studentId, appointment, id);
      if (!alive() || ticket !== generation) return;
      const url = URL.createObjectURL(blob); urls.add(url); image.src = url;
    } catch (error) {
      if (!alive() || ticket !== generation) return;
      // A missing physical image is not itself a denial of the result scope.
      let code = error.data?.code;
      if (teacher && error.status === 404 && !code && typeof error.data?.text === 'function' && error.data.size <= 4096) {
        try { code = JSON.parse(await error.data.text())?.code; } catch { /* Treat an unclassified 404 as denial. */ }
        if (!alive() || ticket !== generation) return;
      }
      if (denied(error) && !(error.status === 404 && code === 'IMAGE_NOT_FOUND')) failure(error);
      else { image.remove(); wrapper.append(element(document, 'p', code === 'IMAGE_NOT_FOUND' ? 'ไม่พบภาพหลักฐาน' : error.message)); }
    }
  }
  function render(data, { compareDraft = false } = {}) {
    clearReadback(); const ticket = generation;
    current = data;
    const row = data.result;
    if (statusBadge) { statusBadge.hidden = !row; statusBadge.textContent = row ? row.status === 'completed' ? 'เสร็จสมบูรณ์' : 'ฉบับร่าง' : ''; statusBadge.dataset.status = row?.status || ''; }
    if (!compareDraft) { reviewRequired = false; resetDraft(row); }
    say(compareDraft
      ? `โหลดผลจากระบบแล้ว กรุณาตรวจสอบข้อมูลด้านล่างก่อนกลับไปโหลดนัดล่าสุด ${dirty ? 'คัดลอกข้อความที่ต้องการเก็บได้จากฟอร์มเดิม ระบบจะไม่ย้ายร่างหรือไฟล์ให้โดยอัตโนมัติ' : 'ระบบยังไม่ได้ส่งการแก้ไขซ้ำ'}`
      : row ? `ผลนิเทศครั้งที่ ${appointment.visit_number} · ${row.status === 'completed' ? 'เสร็จสมบูรณ์ (อ่านอย่างเดียว)' : canWrite() ? 'ฉบับร่าง' : 'ฉบับร่าง (อ่านอย่างเดียว)'} · ฉบับ ${row.version}`
        : canWrite() ? 'ยังไม่มีผลนิเทศ บันทึกฉบับร่างที่ยังไม่ครบได้' : teacher && canManage() && appointment.status !== 'confirmed'
          ? 'พี่เลี้ยงต้องยืนยันนัดก่อนเริ่มบันทึกผล' : teacher ? 'ยังไม่มีผลนิเทศ' : 'ยังไม่มีผลนิเทศที่เสร็จสมบูรณ์');
    if (compareDraft) readback.append(element(document, 'h4', row ? `ข้อมูลที่บันทึกในระบบ · ฉบับ ${row.version}` : 'ระบบยังไม่มีผลนิเทศที่บันทึก'));
    if (row) {
      readback.append(element(document, 'p', `ผู้บันทึก: ${row.snapshot.appointment.snapshot.teacher.name} · บันทึกล่าสุด ${new Date(row.updated_at).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' })}`));
      for (const [key,title] of [['visited_on','วันที่นิเทศจริง'],['summary','ผลการนิเทศ'],['issues','ปัญหาและอุปสรรค'],['recommendations','ข้อเสนอแนะ']]) readback.append(element(document, 'p', `${title}: ${row[key] || '-'}`));
      for (const slot of [1,2]) savedPreviews.push(showImage(readback, row[`image_${slot}_id`], `ภาพหลักฐาน ${slot} ที่บันทึกแล้ว`, ticket));
      if (teacher && !compareDraft) onSaved(row);
    }
    for (const revision of data.history) {
      const details = document.createElement('details'); details.append(element(document, 'summary', `ฉบับ ${revision.version} · ${revision.actor_name} · ${new Date(revision.created_at).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' })}`));
      for (const [key,title] of [['visited_on','วันที่นิเทศจริง'],['summary','ผลการนิเทศ'],['issues','ปัญหาและอุปสรรค'],['recommendations','ข้อเสนอแนะ']]) details.append(element(document, 'p', `${title}: ${revision.snapshot[key] || '-'}`));
      details.append(element(document, 'p', revision.snapshot.status === 'completed' ? 'เสร็จสมบูรณ์' : 'ฉบับร่าง'));
      let loaded = false; details.addEventListener('toggle', () => { if (details.open && !loaded) { loaded = true; for (const slot of [1,2]) showImage(details, revision.snapshot[`image_${slot}_id`], `หลักฐานฉบับ ${revision.version} ภาพ ${slot}`, ticket); } }); history.append(details);
    }
    controls();
  }
  function failure(error) {
    if (denied(error)) {
      const hadFocus = panel.contains(document.activeElement);
      clearResult();
      loading(save, false, 'กำลังบันทึก...', 'บันทึกฉบับร่าง');
      reload.hidden = true;
      panel.hidden = !teacher;
      say('ไม่สามารถเข้าถึงผลนิเทศนี้ได้ ข้อมูลและภาพเดิมถูกล้างแล้ว');
      if (teacher && hadFocus) open.focus();
      if ([401,403].includes(error.status)) onAuthError(error);
    } else say(error.message);
    toast(error.message, 'error');
  }

  function mutationFailure(error) {
    if (denied(error)) { failure(error); return; }
    if (error.status === 409 || !error.status || error.status >= 500) {
      reviewRequired = true; current = null; clearReadback();
      reload.hidden = false;
      reload.textContent = 'โหลดผลล่าสุดเพื่อตรวจสอบ';
      say(`${error.status === 409 ? 'บันทึกไม่ได้เพราะข้อมูลขัดแย้ง' : 'ยังยืนยันผลการบันทึกไม่ได้'} · ${error.message || ''} ${dirty ? 'ร่างและไฟล์ยังอยู่ในฟอร์มเดิม ' : ''}กรุณาโหลดและตรวจสอบผลล่าสุดก่อนดำเนินการต่อ`);
      controls();
      return;
    }
    failure(error);
  }

  async function load() {
    if (busy || modal || !alive() || (teacher && dirty && !reviewRequired)) return;
    const ticket = ++operation;
    const compareDraft = reviewRequired;
    current = null; clearReadback(); busy = true; controls(); panel.hidden = false; say('กำลังโหลดผลนิเทศ...');
    if (!compareDraft) reload.hidden = true;
    try {
      const data = await services.getSupervisionResult(studentId, appointment);
      if (currentOperation(ticket)) render(data, { compareDraft });
    } catch (error) {
      if (!currentOperation(ticket)) return;
      if (denied(error)) failure(error);
      else {
        reload.hidden = !compareDraft;
        say(`โหลดผลล่าสุดไม่สำเร็จ${dirty ? ' ร่างและไฟล์ยังอยู่ในฟอร์มเดิม' : ''}${compareDraft ? ' กรุณาโหลดและตรวจสอบผลล่าสุดก่อนดำเนินการต่อ' : ' กรุณาเปิดผลนิเทศอีกครั้ง'}`);
      }
    } finally { if (currentOperation(ticket)) { busy = false; controls(); } }
  }
  async function saveDraft(event) {
    event.preventDefault(); if (busy || modal || !alive() || !canWrite()) return;
    const body = new FormData(); body.append('version', current.result?.version || 0); body.append('appointment_version', appointment.version);
    for (const key of Object.keys(fields)) body.append(key, fields[key].value);
    for (const slot of [1,2]) if (inputs[slot].files?.[0]) body.append(`image_${slot}`, inputs[slot].files[0]);
    const ticket = ++operation;
    busy = true; controls(); loading(save, true, 'กำลังบันทึก...');
    try { const data = await services.saveSupervisionResult(studentId, appointment, body); if (currentOperation(ticket)) { render(data); toast('บันทึกฉบับร่างแล้ว', 'success'); } }
    catch (error) { if (currentOperation(ticket)) mutationFailure(error); }
    finally { if (currentOperation(ticket)) { busy = false; loading(save, false, 'กำลังบันทึก...', 'บันทึกฉบับร่าง'); controls(); } }
  }
  complete.addEventListener('click', () => {
    if (complete.disabled || busy || modal || !alive() || !canWrite()) return;
    const row = current.result;
    if (!row.summary.trim() || !row.visited_on || !row.image_1_id || !row.image_2_id) { say('ต้องมีวันที่นิเทศ ผลนิเทศ และภาพหลักฐานสองภาพที่บันทึกแล้ว'); return; }
    modal = true; controls(); closeConfirmation = confirm({ variant: 'success', title: `ยืนยันผลนิเทศครั้งที่ ${appointment.visit_number}`, message: 'กรุณาตรวจทานข้อความและภาพสองภาพที่บันทึกแล้ว ผลเสร็จสมบูรณ์จะแก้ไขไม่ได้', confirmLabel: 'ยืนยันเสร็จสมบูรณ์',
      returnFocus: () => alive() ? complete : null, fallbackFocus: () => alive() ? (reload.hidden ? open : reload) : null,
      onClose: () => { closeConfirmation = null; modal = false; controls(); }, onConfirm: async () => {
      if (busy || !alive() || !canWrite() || dirty || current.result !== row) return;
      const ticket = ++operation;
      busy = true; controls();
      try { const data = await services.completeSupervisionResult(studentId, appointment, row.version); if (currentOperation(ticket)) { render(data); toast('ผลนิเทศเสร็จสมบูรณ์แล้ว', 'success'); } }
      catch (error) { if (currentOperation(ticket)) mutationFailure(error); }
      finally { if (currentOperation(ticket)) { busy = false; controls(); } }
    } });
  });
  function close() { clearResult(); panel.hidden = true; say(''); }
  form.addEventListener('submit', saveDraft);
  open.addEventListener('click', () => { if (alive() && !busy && !modal && !dirty) onOpen(load, open); });
  reload.addEventListener('click', load);
  refreshAppointment.addEventListener('click', () => {
    if (alive() && !busy && !modal && reviewRequired && current) onRefreshAppointment?.(refreshAppointment);
  });
  controls();
  return { load, close, appointmentId: appointment.id, focusOpen: () => open.focus(), hasDraft: () => dirty, isBusy: () => busy || modal,
    hasPendingChanges: () => dirty || busy || modal, dispose() { disposed = true; closeConfirmation?.(); close(); root.remove(); }, imagesReady: () => Promise.all(savedPreviews) };
}
