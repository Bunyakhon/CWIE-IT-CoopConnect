import { mountStaffGoogleAccount } from './staffGoogleAccount.js';
import { mountStaffPassword } from './staffPassword.js';
import { mountStaffProfileImage } from './staffProfileImage.js';
import { staffIcon } from './staffIcons.js';
import { teacherStatusBadge } from './teacherStatus.js';
import { showConfirmModal } from '../ui/feedback.js';
import '../styles/teacher_account.css';

export function mountStaffAccountEditor({ document, target, root, content, message, retry, request, getToken, toast }) {
  const el = (tag, text = '', cls = '') => { const node = document.createElement(tag); node.textContent = text; node.className = cls; return node; };
  root.classList.add('teacher-account-settings', 'staff-account-settings'); content.className = 'teacher-account-content';
  const summary = el('section', '', 'teacher-account-summary teacher-account-card'), avatar = el('span', '', 'teacher-account-avatar'); avatar.setAttribute('aria-hidden', 'true'); avatar.append(staffIcon(document, 'person'));
  const identity = el('div', '', 'teacher-account-summary-info'), name = el('h2', 'กำลังโหลดข้อมูลบัญชี...'), position = el('p'), department = el('p');
  const summaryStatus = teacherStatusBadge(document, 'กำลังตรวจสอบ', 'unknown');
  identity.append(el('p', 'บัญชีของฉัน', 'teacher-account-eyebrow'), name, position, department); summary.append(avatar, identity, summaryStatus);
  const photoNote = el('p', 'รูปโปรไฟล์สำหรับบัญชีเจ้าหน้าที่ยังไม่พร้อมใช้งาน ขณะนี้ใช้รูปเริ่มต้น', 'teacher-account-hint');
  const layout = el('div', '', 'teacher-account-layout'), personal = el('section', '', 'teacher-account-card teacher-account-personal'), protectedRoot = el('section', '', 'teacher-account-card teacher-account-protected');
  const header = el('div', '', 'teacher-account-card-heading'), edit = el('button', 'แก้ไขข้อมูล', 'teacher-button teacher-button--primary'); edit.type = 'button'; edit.prepend(staffIcon(document, 'squarePen')); header.append(el('h2', 'ข้อมูลส่วนตัว'), edit);
  const view = el('dl', '', 'teacher-account-names'), protectedList = el('dl'), form = el('form'), fieldset = el('fieldset'), grid = el('div', '', 'teacher-account-fields'), inputs = {}, errors = {};
  const fields = { first_name: 'ชื่อภาษาไทย', last_name: 'นามสกุลภาษาไทย', first_name_en: 'ชื่อภาษาอังกฤษ', last_name_en: 'นามสกุลภาษาอังกฤษ' };
  fieldset.append(el('legend', 'แก้ไขข้อมูลส่วนตัว')); form.noValidate = true;
  for (const [key, text] of Object.entries(fields)) {
    const label = el('label', text), input = el('input'), error = el('span', '', 'teacher-account-field-error');
    input.id = `staffAccount_${key}`; input.maxLength = key.endsWith('_en') ? 255 : 100; input.required = !key.endsWith('_en'); input.autocomplete = 'off'; label.htmlFor = input.id;
    error.id = `${input.id}Error`; error.setAttribute('aria-live', 'polite'); input.setAttribute('aria-describedby', error.id);
    label.append(input, error); grid.append(label); inputs[key] = input; errors[key] = error;
  }
  const hint = el('p', 'ชื่ออังกฤษใช้ A–Z ตัวพิมพ์ใหญ่ คั่นด้วยช่องว่าง apostrophe หรือขีดกลางได้ และเว้นว่างได้', 'teacher-account-hint');
  const actions = el('div', '', 'teacher-account-actions'), save = el('button', 'บันทึกการเปลี่ยนแปลง', 'teacher-button teacher-button--primary'), cancel = el('button', 'ยกเลิก', 'teacher-button'); save.type = 'submit'; cancel.type = 'button'; actions.append(cancel, save);
  const draft = el('p', '', 'teacher-account-unsaved'); draft.setAttribute('role', 'status'); fieldset.append(grid, hint, draft, actions); form.append(fieldset);
  personal.append(header, message, view, form, retry); protectedRoot.append(el('h2', 'ข้อมูลบัญชีและสิทธิ์'), el('p', 'ข้อมูลส่วนนี้จัดการโดยผู้ดูแลระบบ', 'teacher-account-hint'), protectedList); layout.append(personal, protectedRoot);
  content.replaceChildren(summary, photoNote, layout);
  const securityRoot = el('section'), googleRoot = el('section', '', 'teacher-account-card'); content.append(securityRoot, googleRoot);
  let row = null, busy = false, editing = false, failed = false, uncertain = false, serial = 0, boundToken = getToken(), google, security, photo, closeConfirm;
  const normalized = (key, value) => String(value ?? '').trim() || (key.endsWith('_en') ? null : '');
  const changes = () => Object.fromEntries(Object.keys(fields).filter(key => normalized(key, inputs[key].value) !== normalized(key, row?.[key])).map(key => [key, normalized(key, inputs[key].value)]));
  const dirty = () => editing && Object.keys(changes()).length > 0;
  const current = (ticket, token) => ticket === serial && !!token && token === getToken();
  const positionLabel = value => typeof value === 'string' && value.trim() ? value : 'เจ้าหน้าที่ภาควิชา';
  const accountBusy = () => busy || !!google?.isBusy() || !!security?.isBusy() || !!photo?.isBusy();
  function say(text, error = false) { message.textContent = text; message.setAttribute('role', error ? 'alert' : 'status'); message.className = 'teacher-account-feedback'; message.dataset.type = error ? 'error' : 'info'; }
  function controls() {
    edit.hidden = editing || !row; edit.disabled = accountBusy(); view.hidden = editing; form.hidden = !editing;
    fieldset.disabled = accountBusy(); save.disabled = accountBusy() || !dirty() || uncertain;
    retry.hidden = !failed; retry.disabled = accountBusy() || editing;
    draft.hidden = !dirty(); draft.textContent = 'มีการเปลี่ยนแปลงที่ยังไม่บันทึก';
    google?.setBlocked(busy || editing || !!security?.isBusy() || !!photo?.isBusy()); security?.setBlocked(busy || editing || !!google?.isBusy() || !!photo?.isBusy());
    photo?.setBlocked(busy || editing || !!google?.isBusy() || !!security?.isBusy());
    root.setAttribute('aria-busy', String(busy));
  }
  function render(data, token) {
    row = data; boundToken = token; view.replaceChildren(); protectedList.replaceChildren();
    const item = (list, label, value) => { const div = el('div'); div.append(el('dt', label), el('dd', value || 'ยังไม่ระบุ')); list.append(div); };
    for (const [key, text] of Object.entries(fields)) item(view, text, row[key]);
    for (const [text, value] of [['อีเมลบัญชี', row.email], ['ภาควิชา', row.department], ['ตำแหน่ง', positionLabel(row.position)], ['บทบาท', 'เจ้าหน้าที่ภาควิชา'], ['สถานะบัญชี', row.is_active ? 'ใช้งานอยู่' : 'ปิดใช้งาน']]) item(protectedList, text, value);
    const fullName = [row.first_name, row.last_name].filter(Boolean).join(' '); name.textContent = fullName; position.textContent = positionLabel(row.position); department.textContent = row.department || 'ยังไม่ได้รับมอบหมายภาควิชา';
    const navPosition = document.querySelector('.navbar .nav-user-info small'); if (navPosition) navPosition.textContent = positionLabel(row.position);
    summaryStatus.textContent = row.is_active ? 'ใช้งานอยู่' : 'ปิดใช้งาน'; summaryStatus.dataset.tone = row.is_active ? 'success' : 'neutral';
    for (const id of ['staffName', 'staffWelcomeName']) { const node = document.getElementById(id); if (node) node.textContent = fullName; }
    photo?.setProfile(row, token);
    controls();
  }
  async function load() {
    if (accountBusy() || editing) return;
    const token = getToken(), ticket = ++serial; boundToken = token; busy = true; failed = false; controls(); say('กำลังโหลดข้อมูลบัญชี...');
    try {
      if (!token) throw Error('กรุณาเข้าสู่ระบบใหม่');
      const response = await request('/api/staff/me', { auth: false, headers: { Authorization: `Bearer ${token}` } });
      if (!current(ticket, token)) return;
      if (!response.success || !response.data?.id || response.data.is_active !== true || row && response.data.id !== row.id) throw Error('รูปแบบข้อมูลบัญชีไม่ถูกต้อง');
      render(response.data, token); say('');
    } catch (error) { if (current(ticket, token)) { if ([401, 403].includes(error.status)) { clear(); say('บัญชีหรือ Session ใช้งานไม่ได้ กรุณาเข้าสู่ระบบใหม่', true); } else { failed = true; say(error.message || 'โหลดข้อมูลบัญชีไม่สำเร็จ', true); } } }
    finally { if (ticket === serial) { busy = false; controls(); } }
  }
  function clear() {
    ++serial; row = null; busy = editing = failed = uncertain = false; boundToken = getToken(); closeConfirm?.(); closeConfirm = null; form.reset(); view.replaceChildren(); protectedList.replaceChildren(); name.textContent = 'กรุณาเข้าสู่ระบบใหม่'; position.textContent = department.textContent = '';
    google?.clear(); security?.clear(); photo?.clear(); say('สถานะเข้าสู่ระบบเปลี่ยนแล้ว'); controls();
    summaryStatus.textContent = 'ยังไม่ได้ยืนยันบัญชี'; summaryStatus.dataset.tone = 'neutral';
    for (const id of ['staffName', 'staffWelcomeName']) { const node = document.getElementById(id); if (node) node.textContent = 'กรุณาเข้าสู่ระบบใหม่'; }
    document.getElementById('staffAvatar')?.replaceChildren(staffIcon(document, 'person'));
    const navPosition = document.querySelector('.navbar .nav-user-info small'); if (navPosition) navPosition.textContent = 'เจ้าหน้าที่ภาควิชา';
  }
  edit.addEventListener('click', () => { if (!row || accountBusy()) return; editing = true; uncertain = false; for (const key of Object.keys(fields)) { inputs[key].value = row[key] || ''; inputs[key].removeAttribute('aria-invalid'); errors[key].textContent = ''; } controls(); inputs.first_name.focus(); });
  for (const input of Object.values(inputs)) input.addEventListener('input', controls);
  cancel.addEventListener('click', () => {
    if (accountBusy()) return;
    const done = () => { editing = false; uncertain = false; form.reset(); controls(); edit.focus(); };
    if (!dirty()) { done(); return; }
    const token = getToken(); closeConfirm = showConfirmModal({ title: 'ยกเลิกการแก้ไขข้อมูล?', message: 'ข้อมูลที่ยังไม่บันทึกจะถูกละทิ้ง', confirmLabel: 'ละทิ้งร่าง', cancelLabel: 'แก้ไขต่อ', onConfirm: () => { if (token === getToken()) done(); }, onClose: () => { closeConfirm = null; } });
  });
  form.addEventListener('submit', async event => {
    event.preventDefault(); if (!row || accountBusy() || !dirty() || uncertain) return;
    let invalid;
    for (const key of Object.keys(fields)) {
      const value = normalized(key, inputs[key].value), error = (!key.endsWith('_en') && !value) || String(value || '').length > inputs[key].maxLength ? 'กรุณาตรวจสอบชื่อและความยาว'
        : key.endsWith('_en') && value && !/^[A-Z]+(?:[ '-][A-Z]+)*$/.test(value) ? 'ชื่ออังกฤษต้องเป็น A–Z ตัวพิมพ์ใหญ่ตามรูปแบบที่กำหนด' : '';
      errors[key].textContent = error; if (error) { inputs[key].setAttribute('aria-invalid', 'true'); invalid ||= key; } else inputs[key].removeAttribute('aria-invalid');
    }
    if (invalid) { inputs[invalid].focus(); return; }
    const token = getToken(), ticket = ++serial; if (!token || token !== boundToken) { clear(); return; }
    busy = true; controls(); say('กำลังบันทึก...'); let accepted = false;
    try {
      const response = await request('/api/staff/me', { method: 'PATCH', body: changes(), auth: false, headers: { Authorization: `Bearer ${token}` } });
      if (!current(ticket, token)) return;
      if (!response.success || response.data?.id !== row.id) throw Error('ยังยืนยันผลไม่ได้');
      accepted = true; render(response.data, token); editing = false; say('บันทึกข้อมูลส่วนตัวแล้ว');
      const fresh = await request('/api/staff/me', { auth: false, headers: { Authorization: `Bearer ${token}` } });
      if (!current(ticket, token)) return;
      if (!fresh.success || fresh.data?.id !== row.id) throw Error('โหลดข้อมูลล่าสุดไม่สำเร็จ');
      render(fresh.data, token); toast('บันทึกข้อมูลส่วนตัวสำเร็จ', 'success');
    } catch (error) { if (current(ticket, token)) { failed = accepted; uncertain = !accepted && (!error.status || error.status >= 500 || error.status === 409); say(accepted ? 'บันทึกแล้ว แต่โหลดข้อมูลล่าสุดไม่สำเร็จ กรุณาลองโหลดอีกครั้ง' : uncertain ? 'ยังยืนยันผลไม่ได้ ร่างยังอยู่ กรุณายกเลิกแล้วเปิดข้อมูลส่วนตัวใหม่เพื่อตรวจผลก่อนส่งซ้ำ' : error.message || 'บันทึกไม่สำเร็จ ร่างยังอยู่', true); } }
    finally { if (ticket === serial) { busy = false; controls(); } }
  });
  google = mountStaffGoogleAccount({ document, target, root: googleRoot, getToken, toast, onBusyChange: controls });
  security = mountStaffPassword({ document, target, root: securityRoot, request, getToken, toast, onBusyChange: controls });
  photo = mountStaffProfileImage({ document, target, avatar, path: '/api/staff/me', request, getToken, toast,
    onBusyChange: controls, onAvailabilityChange: ready => { photoNote.hidden = ready === true; } });
  document.addEventListener('staff:profileloaded', event => { const token = getToken(); if (token && event.detail?.id) photo.setProfile(event.detail, token); });
  retry.textContent = 'ลองโหลดอีกครั้ง'; retry.addEventListener('click', load);
  const activate = () => { if (!root.hidden) { if (!editing && !accountBusy()) { load(); google.load(); security.load(); } } else { if (!google.isBusy()) google.cancel(); if (!security.isBusy()) security.clear(); if (!photo.isBusy()) photo.deactivate(); } };
  document.addEventListener('staff:viewchange', activate);
  document.addEventListener('click', event => { const link = event.target.closest('a[href]'); if (root.hidden || (!dirty() && !accountBusy()) || !link || link.hash === '#own-account' && link.pathname === target.location.pathname || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return; event.preventDefault(); event.stopImmediatePropagation(); toast('กรุณาบันทึกหรือยกเลิกร่าง และรอให้การดำเนินการเสร็จก่อนออกจากหน้านี้', 'warning'); }, true);
  target.addEventListener('hashchange', () => { if (!root.hidden && (dirty() || accountBusy()) && target.location.hash !== '#own-account') target.history.replaceState(null, '', '#own-account'); });
  target.addEventListener('storage', () => { if (boundToken !== getToken()) clear(); }); target.addEventListener('pagehide', clear); target.addEventListener('pageshow', event => { if (event.persisted) activate(); });
  root.hidden = target.location.hash !== '#own-account'; controls(); if (root.hidden) load(); else activate();
  root.staffCanLeave = () => !dirty() && !accountBusy();
  return { load, clear, canLeave: () => !dirty() && !accountBusy() };
}
