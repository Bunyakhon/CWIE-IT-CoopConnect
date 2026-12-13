import { getStudentResume, uploadStudentResume, deleteStudentResume, readStudentResume } from '../api/studentProfile.api.js';
import { workspaceUi } from './coopWorkspaceUi.js';
import { showConfirmModal, showToast } from '../ui/feedback.js';
import '../styles/student_matching.css';

export function mountStudentResume({ root, getToken, onUnauthorized, onChange, onState, onOpenBuilder }) {
  const ui = workspaceUi(document), input = root.querySelector('#resumeFile'), drop = root.querySelector('#resumeUploadArea');
  const card = root.querySelector('#resumeSavedFile'), message = root.querySelector('#resumeMessage');
  const actions = root.querySelector('#resumeActions'), cleanup = root.querySelector('#resumeCleanup');
  const retryLoad = root.querySelector('#resumeReload'), clearFile = root.querySelector('#resumeClearFile');
  let resume = null, pending = [], busy = false, loaded = false, replacing = false, sequence = 0, preview = null, confirmation = null;
  let observedVersion, activeSource = { kind: 'profile' }, mode = 'upload', loadError = false;
  const text = (id, value) => { root.querySelector(`#${id}`).textContent = value; };
  const notice = (value = '', kind = 'info') => { message.textContent = value; message.className = `message ${kind}`; };
  const valid = file => !file ? 'กรุณาเลือกไฟล์ PDF' : file.size > 10 * 1024 * 1024 ? 'ไฟล์ Resume ต้องไม่เกิน 10 MB'
    : file.type !== 'application/pdf' || !file.name.toLowerCase().endsWith('.pdf') ? 'รองรับเฉพาะไฟล์ PDF' : '';
  const fileSize = bytes => bytes == null || !Number.isFinite(Number(bytes)) || Number(bytes) < 0 ? 'ไม่พบข้อมูลขนาดไฟล์'
    : bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(2)} MB` : bytes >= 1024 ? `${(bytes / 1024).toFixed(2)} KB` : `${bytes} bytes`;
  // UI preference only: changing this mode never selects a Matching source.
  function setMode(value) {
    mode = value === 'builder' ? 'builder' : 'upload';
    root.querySelectorAll('[data-resume-mode]').forEach(button => {
      const selected = button.dataset.resumeMode === mode;
      button.classList.toggle('is-active', selected); button.setAttribute('aria-pressed', String(selected));
    });
    root.querySelector('#resumeUploadMode').hidden = mode !== 'upload';
    root.querySelector('#resumeBuilderMode').hidden = mode !== 'builder';
  }
  function render() {
    root.setAttribute('aria-busy', String(busy));
    card.hidden = !resume; drop.hidden = !loaded || (!!resume && !replacing);
    actions.hidden = !resume;
    retryLoad.hidden = !loadError;
    root.querySelector('#resumeCancelReplace').hidden = !resume || !replacing;
    root.querySelectorAll('button, input').forEach(button => { button.disabled = busy; });
    input.disabled = busy || !loaded;
    root.querySelector('#uploadResumeBtn').disabled = busy || !loaded || !!valid(input.files?.[0]);
    text('resumeMatchingNotice', !loaded ? loadError ? 'ยังไม่ยืนยันแหล่ง Resume · ลองโหลดข้อมูลอีกครั้ง' : 'กำลังตรวจสอบแหล่ง Resume ที่ใช้งาน…'
      : !resume ? 'ยังไม่มี Resume ที่เลือกใช้ · ใช้ทักษะ Profile ตามโหมดวิเคราะห์เดิม'
      : activeSource.kind === 'builder' ? `สร้างด้วย Builder: ${activeSource.name} · revision ${activeSource.revision} ที่เลือกไว้ (บันทึก Draft ไม่เปลี่ยนฉบับนี้)${!resume.file_available ? ' · ไม่พบไฟล์ กรุณาตรวจสอบ' : ''}`
      : `อัปโหลด PDF: ${resume.original_name} · ${!resume.file_available ? 'ไม่พบไฟล์ กรุณาเปลี่ยนไฟล์' : resume.extraction_status === 'ready' ? 'พร้อมใช้วิเคราะห์' : resume.extraction_status === 'pending' ? 'กำลังอ่านข้อความ PDF' : 'ยังไม่พร้อมวิเคราะห์ กรุณาตรวจสอบไฟล์'}`);
    root.querySelector('.resume-active-source').dataset.kind = !loaded ? 'unknown' : resume ? activeSource.kind : 'profile';
    root.querySelector('.resume-active-source > i').className = `fa-solid ${!loaded || !resume ? 'fa-circle-info' : activeSource.kind === 'builder' ? 'fa-file-pen' : 'fa-file-pdf'}`;
    if (resume) {
      text('resumeSavedName', resume.original_name); text('resumeSavedSize', fileSize(resume.file_size));
      const date = new Date(resume.uploaded_at);
      text('resumeSavedDate', resume.uploaded_at && Number.isFinite(date.getTime())
        ? `อัปโหลด ${new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok' }).format(date)}` : 'ไม่พบวันที่อัปโหลดไฟล์');
      text('resumeSavedStatus', !resume.file_available ? 'ไม่พบไฟล์ใน Storage กรุณาเปลี่ยนไฟล์'
        : resume.extraction_status === 'ready' ? activeSource.kind === 'builder' ? `ข้อมูล Resume Builder พร้อมใช้ · revision ${activeSource.revision} ที่เลือกไว้` : `อ่าน PDF สำเร็จ${resume.extraction_method === 'ocr' ? ' ด้วย OCR' : ''}`
          : resume.extraction_status === 'pending' ? 'กำลังอ่านข้อความ PDF'
            : resume.extraction_status === 'failed' ? 'อ่านข้อความ PDF ไม่สำเร็จ · ยังใช้ทักษะ Profile ได้' : 'ยังไม่ยืนยันสถานะการสกัดข้อความ');
      card.dataset.status = resume.file_available ? resume.extraction_status : 'failed';
      for (const action of ['preview', 'download']) actions.querySelector(`[data-resume-action="${action}"]`).disabled = busy || !resume.file_available;
    }
    const file = input.files?.[0];
    text('resumeFileName', file?.name || 'ลาก PDF มาวาง หรือเลือกไฟล์');
    text('resumeFileSize', file ? fileSize(file.size) : 'PDF เท่านั้น · สูงสุด 10 MB');
    clearFile.hidden = !file;
    input.setAttribute('aria-invalid', String(!!file && !!valid(file)));
    cleanup.replaceChildren(); cleanup.hidden = !pending.length;
    if (pending.length) {
      cleanup.append(ui.node('p', 'ลบข้อมูล Resume แล้ว แต่ยังมีไฟล์ส่วนตัวรอลบจาก Storage กรุณาลองลบไฟล์ค้างอีกครั้ง'));
      const retry = ui.button('ลบไฟล์ค้างอีกครั้ง', () => perform(async current => {
        for (const item of [...pending]) {
          const result = await deleteStudentResume(item);
          if (!current()) return;
          accept(result);
        }
        notice(pending.length ? 'Storage ยังไม่พร้อมลบไฟล์ กรุณาลองใหม่อีกครั้ง' : 'ลบไฟล์ค้างสำเร็จ', pending.length ? 'info' : 'success');
      }));
      retry.disabled = busy; cleanup.append(retry);
    }
    onState({ loaded, busy, ready: !!resume?.file_available && resume.extraction_status === 'ready', status: resume ? resume.extraction_status : loaded ? 'missing' : 'unknown' });
  }
  function accept(result, notify = true) {
    const previous = observedVersion;
    if (preview?.isOpen && previous !== (result.resume?.version || null)) preview.close();
    resume = result.resume || null; pending = result.cleanup_pending || []; loaded = true; loadError = false; activeSource = result.active_source || { kind: 'upload' };
    observedVersion = resume?.version || null;
    render();
    if (notify && previous !== undefined && previous !== observedVersion) onChange(resume ? 'changed' : 'deleted');
  }
  async function fail(error, current) {
    if (error.status === 401) { onUnauthorized(); return; }
    notice(error.status === 409 ? error.data?.message || 'Resume เปลี่ยนแล้ว กรุณาโหลดใหม่' : 'จัดการ Resume ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง', 'error');
    // Reconcile a concurrent replacement or a committed deletion whose response was lost.
    try { const result = await getStudentResume(); if (current()) accept(result); } catch (reconcileError) { if (current()) { loadError = true; if (reconcileError.status === 401) onUnauthorized(); } }
  }
  async function perform(action, mutation = false) {
    if (busy || !getToken()) return;
    const ticket = ++sequence, token = getToken();
    busy = true; render();
    if (mutation) { preview?.close(); onChange('mutating'); }
    const current = () => ticket === sequence && token === getToken();
    try { await action(current); }
    catch (error) { if (current()) { await fail(error, current); if (current() && mutation) onChange(resume ? 'changed' : loaded ? 'deleted' : 'changed'); } }
    finally { if (current()) { busy = false; render(); } }
  }
  async function load() {
    return perform(async current => {
      notice('กำลังโหลดข้อมูล Resume…', 'loading');
      const result = await getStudentResume();
      if (!current()) return;
      accept(result); notice();
    });
  }
  retryLoad.addEventListener('click', load);
  clearFile.addEventListener('click', () => { if (busy) return; input.value = ''; notice(); render(); input.focus(); });
  root.querySelectorAll('[data-resume-mode]').forEach(button => button.addEventListener('click', () => { if (!busy) setMode(button.dataset.resumeMode); }));
  root.querySelectorAll('[data-open-resume-builder]').forEach(button => button.addEventListener('click', () => { if (!busy) onOpenBuilder?.(button.dataset.openResumeBuilder); }));
  input.addEventListener('change', () => { notice(input.files?.[0] ? valid(input.files[0]) : '', 'error'); render(); });
  for (const event of ['dragover', 'drop']) drop.addEventListener(event, e => {
    e.preventDefault(); if (busy || !loaded) return;
    if (event === 'dragover') { drop.classList.add('is-dragging'); return; }
    drop.classList.remove('is-dragging');
    const files = e.dataTransfer.files;
    if (files.length !== 1 || valid(files[0])) { notice(files.length !== 1 ? 'เลือกครั้งละ 1 ไฟล์' : valid(files[0]), 'error'); return; }
    const transfer = new DataTransfer(); transfer.items.add(files[0]); input.files = transfer.files; notice(); render();
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('is-dragging'));
  root.querySelector('#resumeCancelReplace').addEventListener('click', () => { replacing = false; input.value = ''; notice(); render(); });
  root.querySelector('#uploadResumeBtn').addEventListener('click', () => {
    const file = input.files?.[0], error = valid(file);
    if (error) { notice(error, 'error'); return; }
    const upload = () => perform(async current => {
      notice('กำลังอัปโหลดและอ่านข้อความ PDF…');
      const result = await uploadStudentResume(file, { builderToken: activeSource.kind === 'builder' ? activeSource.token : undefined });
      if (!current()) return;
      input.value = ''; replacing = false;
      const latest = await getStudentResume();
      if (!current()) return;
      accept(latest, false);
      onChange('uploaded');
      const label = result.superseded ? 'Resume เปลี่ยนระหว่างประมวลผล แสดงไฟล์ล่าสุดแล้ว' : 'อัปโหลด Resume สำเร็จ';
      notice(label, 'success'); showToast(label, 'success');
    }, true);
    if (activeSource.kind === 'builder') confirmation = showConfirmModal({ title: 'เปลี่ยนแหล่ง Resume สำหรับ Matching?', message: 'ไฟล์ PDF ใหม่นี้จะแทนฉบับ Builder ที่เลือกไว้ Draft Builder ยังคงอยู่', confirmLabel: 'อัปโหลดและเปลี่ยนแหล่งข้อมูล', onConfirm: upload, onClose: () => { confirmation = null; } });
    else upload();
  });
  actions.addEventListener('click', event => {
    const button = event.target.closest('[data-resume-action]');
    if (!button || busy || !resume) return;
    const action = button.dataset.resumeAction, snapshot = { ...resume };
    if (action === 'replace') { replacing = true; setMode('upload'); render(); input.focus(); return; }
    if (action === 'delete') {
      confirmation = showConfirmModal({ title: 'ลบ Resume?', message: `ลบ ${snapshot.original_name} พร้อมข้อความและผลวิเคราะห์ที่อ้างอิงไฟล์นี้ แล้วกลับไปใช้ทักษะ Profile`,
        confirmLabel: 'ลบ Resume', returnFocus: button, fallbackFocus: root.querySelector('h3'), onClose: () => { confirmation = null; },
        onConfirm: () => perform(async current => {
          const result = await deleteStudentResume(snapshot);
          if (!current()) return;
          input.value = ''; replacing = false; accept(result, false);
          const latest = await getStudentResume(); if (!current()) return;
          accept(latest, false); onChange(latest.resume ? 'changed' : 'deleted');
          const label = result.storage_cleanup === 'pending' ? 'ลบข้อมูล Resume แล้ว แต่ไฟล์ใน Storage ยังรอลบ กรุณาลองอีกครั้ง' : 'ลบ Resume สำเร็จ';
          notice(label, result.storage_cleanup === 'pending' ? 'info' : 'success'); showToast(label, result.storage_cleanup === 'pending' ? 'warning' : 'success');
        }, true),
      });
      return;
    }
    perform(async current => {
      notice(action === 'download' ? 'กำลังเตรียมดาวน์โหลด…' : 'กำลังเปิดตัวอย่าง…');
      const blob = await readStudentResume(snapshot, action === 'download');
      if (!current()) return;
      if (!(blob instanceof Blob) || !blob.type.startsWith('application/pdf')) throw new Error('Invalid PDF response');
      const url = URL.createObjectURL(blob);
      if (action === 'download') {
        const link = ui.node('a'); link.href = url; link.download = snapshot.original_name; document.body.append(link); link.click(); link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else {
        preview ||= ui.modal(root.querySelector('h3')); preview.panel.classList.add('resume-preview-modal');
        preview.open(snapshot.original_name, button, () => URL.revokeObjectURL(url));
        const frame = ui.node('iframe'); frame.title = 'ตัวอย่าง Resume PDF'; frame.src = url; preview.body.append(frame);
        preview.footer.append(ui.node('p', 'หากเบราว์เซอร์แสดง PDF ไม่ได้ ให้ปิดหน้าต่างแล้วใช้ปุ่มดาวน์โหลด'));
      }
      notice();
    });
  });
  window.addEventListener('focus', () => { if (root.closest('.content-panel')?.classList.contains('active')) load(); });
  render();
  return { load, setMode, reset() {
    ++sequence; confirmation?.(); confirmation = null; preview?.dispose(); preview = null;
    resume = null; pending = []; activeSource = { kind: 'profile' }; busy = loaded = replacing = loadError = false; observedVersion = undefined; input.value = ''; setMode('upload'); notice(); render();
  } };
}
