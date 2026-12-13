import { clearRoleSession } from '../auth/roleAuthStorage.js';
import { staffIcon } from './staffIcons.js';
import '../styles/teacher_password.css';

export function mountStaffPassword({ document, target, root, request, getToken, toast, onBusyChange = () => {} }) {
  const el = (tag, text = '', cls = '') => { const node = document.createElement(tag); node.textContent = text; node.className = cls; return node; };
  root.className = 'teacher-account-card teacher-password';
  const form = el('form'), fields = el('fieldset'), grid = el('div', '', 'teacher-password-grid'), inputs = {}, errors = {};
  const hint = el('p', 'รหัสผ่านใหม่อย่างน้อย 8 ตัวอักษร ไม่เกิน 72 UTF-8 bytes ห้ามใช้รหัสเดิมหรือรหัสเริ่มต้นซ้ำ เปลี่ยนสำเร็จต้องเข้าสู่ระบบใหม่ทุกอุปกรณ์', 'teacher-account-hint'); hint.id = 'staffPasswordHint';
  fields.append(el('legend', 'เปลี่ยนรหัสผ่าน'));
  const labels = { current_password: 'รหัสผ่านปัจจุบัน', new_password: 'รหัสผ่านใหม่', confirm_password: 'ยืนยันรหัสผ่านใหม่' };
  for (const [key, text] of Object.entries(labels)) {
    const group = el('div', '', 'teacher-password-field'), label = el('label', text), input = el('input'), wrap = el('div', '', 'teacher-password-input');
    input.id = `staff_${key}`; input.type = 'password'; input.required = true; input.maxLength = 100;
    input.autocomplete = key === 'current_password' ? 'current-password' : 'new-password'; label.htmlFor = input.id;
    const error = el('span', '', 'teacher-password-error'); error.id = `${input.id}_error`; error.setAttribute('aria-live', 'polite'); input.setAttribute('aria-describedby', `${hint.id} ${error.id}`);
    const toggle = el('button', '', 'teacher-button'); toggle.type = 'button'; toggle.setAttribute('aria-label', `แสดง${text}`); toggle.setAttribute('aria-pressed', 'false'); toggle.append(staffIcon(document, 'eye'));
    toggle.addEventListener('click', () => { const visible = input.type === 'password'; input.type = visible ? 'text' : 'password'; toggle.setAttribute('aria-label', `${visible ? 'ซ่อน' : 'แสดง'}${text}`); toggle.setAttribute('aria-pressed', String(visible)); });
    input.addEventListener('input', () => { error.textContent = ''; input.removeAttribute('aria-invalid'); });
    inputs[key] = input; errors[key] = error; wrap.append(input, toggle); group.append(label, wrap, error); grid.append(group);
  }
  const save = el('button', 'บันทึกรหัสผ่านใหม่', 'teacher-button teacher-button--primary'); save.type = 'submit';
  const retry = el('button', 'ลองโหลดสถานะอีกครั้ง', 'teacher-button'); retry.type = 'button'; retry.hidden = true;
  const logout = el('button', 'เข้าสู่ระบบใหม่', 'teacher-button'); logout.type = 'button'; logout.hidden = true;
  const message = el('p'); message.setAttribute('aria-live', 'polite');
  fields.append(grid, hint); form.append(fields, save); root.append(el('h2', 'ความปลอดภัยบัญชี'), form, message, retry, logout);
  let busy = false, blocked = false, ready = false, uncertain = false, serial = 0, boundToken = getToken();
  const current = (ticket, token) => ticket === serial && !!token && token === getToken();
  function controls() { fields.disabled = save.disabled = busy || blocked || !ready || uncertain; retry.disabled = busy || blocked; root.setAttribute('aria-busy', String(busy)); onBusyChange(); }
  function say(text, error = false) { message.textContent = text; message.setAttribute('role', error ? 'alert' : 'status'); }
  function clear() { ++serial; busy = ready = uncertain = false; boundToken = getToken(); form.reset(); for (const input of Object.values(inputs)) { input.type = 'password'; input.removeAttribute('aria-invalid'); } for (const error of Object.values(errors)) error.textContent = ''; for (const button of grid.querySelectorAll('button')) { button.setAttribute('aria-pressed', 'false'); const key = Object.keys(inputs).find(key => inputs[key].parentElement.contains(button)); button.setAttribute('aria-label', `แสดง${labels[key]}`); } say(''); controls(); }
  function signOut(token) { if (token !== getToken()) return; clearRoleSession('department_staff', { expectedToken: token }); clear(); target.location.replace('/login.html'); }
  async function load() {
    if (busy) return;
    const token = getToken(), ticket = ++serial; boundToken = token; busy = true; ready = false; retry.hidden = true; controls();
    try {
      if (!token) return;
      const response = await request('/api/staff/account-security', { auth: false, headers: { Authorization: `Bearer ${token}` } });
      if (!current(ticket, token)) return;
      if (!response.success || response.data?.can_change_password !== true) throw Error('ยังไม่พร้อมเปลี่ยนรหัสผ่าน');
      ready = true; say('ยืนยันรหัสผ่านปัจจุบันก่อนเปลี่ยนรหัสผ่าน');
    } catch (error) { if (current(ticket, token)) { say(error.message || 'โหลดสถานะไม่สำเร็จ', true); retry.hidden = false; } }
    finally { if (ticket === serial) { busy = false; controls(); } }
  }
  form.addEventListener('submit', async event => {
    event.preventDefault(); if (busy || blocked || !ready || uncertain) return;
    const token = getToken(), ticket = ++serial, body = Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, input.value]));
    if (!token) { clear(); return; }
    if (body.new_password !== body.confirm_password || body.new_password.length < 8 || new TextEncoder().encode(body.new_password).length > 72) { say('ตรวจสอบความยาวและการยืนยันรหัสผ่านใหม่', true); return; }
    busy = true; controls(); say('กำลังเปลี่ยนรหัสผ่าน...');
    try {
      const response = await request('/api/staff/account-security', { method: 'POST', body, auth: false, headers: { Authorization: `Bearer ${token}` } });
      if (!current(ticket, token)) return;
      if (!response.success || response.data?.sign_in_required !== true) throw Error('ยังยืนยันผลไม่ได้');
      form.reset(); toast(response.data.message, 'success'); signOut(token);
    } catch (error) {
      if (!current(ticket, token)) return;
      if ([401, 403].includes(error.status)) { signOut(token); return; }
      const key = error.data?.field;
      if (Object.hasOwn(errors, key)) { errors[key].textContent = error.message; inputs[key].setAttribute('aria-invalid', 'true'); }
      uncertain = !error.status || error.status >= 500 || error.status === 409; logout.hidden = !uncertain;
      say(uncertain ? 'ยังยืนยันผลไม่ได้ กรุณาเข้าสู่ระบบใหม่ก่อนลองอีกครั้ง' : error.message || 'เปลี่ยนรหัสผ่านไม่สำเร็จ', true);
    } finally { for (const key of Object.keys(body)) delete body[key]; if (ticket === serial) { busy = false; controls(); } }
  });
  logout.addEventListener('click', () => signOut(getToken())); retry.addEventListener('click', load);
  target.addEventListener('storage', () => { if (boundToken !== getToken()) clear(); }); target.addEventListener('pagehide', clear);
  return { load, clear, isBusy: () => busy, setBlocked: value => { blocked = !!value; fields.disabled = save.disabled = busy || blocked || !ready || uncertain; retry.disabled = busy || blocked; } };
}
