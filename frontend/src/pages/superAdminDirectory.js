import { mountContentModal } from '../ui/feedback.js';

const roles = { student: 'นักศึกษา', teacher: 'อาจารย์', department_head: 'หัวหน้าภาควิชา', department_staff: 'เจ้าหน้าที่ภาควิชา', super_admin: 'Super Admin', project_advisor: 'ที่ปรึกษาโครงการ' };
export function accountFailure(error) {
  const messages = {
    400: ['เงื่อนไขค้นหาไม่ถูกต้อง', 'ตรวจสอบคำค้นหาและตัวกรอง แล้วลองอีกครั้ง'],
    401: ['เซสชันหมดอายุ', 'กรุณาเข้าสู่ระบบใหม่'],
    403: ['ไม่มีสิทธิ์เข้าถึงข้อมูล', 'บัญชีนี้ไม่มีสิทธิ์สำหรับการดำเนินการนี้ กรุณาติดต่อผู้ดูแลสิทธิ์'],
    404: ['ไม่พบบัญชีนี้', 'บัญชีอาจถูกลบแล้ว กรุณารีเฟรชรายการ'],
    409: ['ข้อมูลมีการเปลี่ยนแปลง', 'โหลดข้อมูลล่าสุดและตรวจสอบอีกครั้งก่อนดำเนินการ'],
    428: ['ต้องโหลดข้อมูลล่าสุด', 'เปิดรายละเอียดบัญชีใหม่ก่อนบันทึกการเปลี่ยนแปลง'],
    429: ['เรียกใช้งานถี่เกินกำหนด', 'กรุณารอสักครู่ แล้วลองโหลดอีกครั้ง'],
    500: ['โหลดข้อมูลบัญชีไม่สำเร็จ', 'เซิร์ฟเวอร์เกิดข้อผิดพลาด ลองโหลดอีกครั้ง หากยังพบปัญหาให้แจ้งรหัสอ้างอิงแก่ผู้ดูแล'],
    503: ['โมดูลยังไม่พร้อมใช้งาน', 'กรุณาให้ผู้ดูแลตรวจสอบ Deployment และโครงสร้างที่โมดูลต้องใช้ แล้วลองอีกครั้ง'],
  };
  const [title, message] = messages[error?.status] || (error?.status
    ? ['โหลดข้อมูลไม่สำเร็จ', 'กรุณาลองโหลดอีกครั้ง หากยังพบปัญหาให้ติดต่อผู้ดูแล']
    : ['เชื่อมต่อเซิร์ฟเวอร์ไม่ได้', 'ตรวจสอบการเชื่อมต่อเครือข่าย แล้วลองโหลดอีกครั้ง']);
  return { title, message };
}

export function createAccountDirectory({ document, openAccount, onClose, tab }) {
  const get = id => document.getElementById(id);
  const el = (tag, text, cls) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (cls) n.className = cls; return n; };
  let origin = null;
  const modal = mountContentModal({ document, overlay: get('adminAccountOverlay'), panel: get('adminAccountDetail'),
    initialFocus: get('adminDetailClose'), returnFocus: () => origin, fallbackFocus: () => get('adminAccountTabs').querySelector('[aria-selected="true"]'), onClose });
  get('adminDetailClose').addEventListener('click', () => modal.close());
  function message(title, text, { error = false, retry = false } = {}) {
    get('adminAccountsTable').hidden = true;
    get('adminUsers').replaceChildren();
    get('adminAccountCount').textContent = '';
    get('adminPage').textContent = '';
    get('adminPrevious').disabled = get('adminNext').disabled = true;
    get('adminAccountsFeedback').hidden = false;
    get('adminAccountsFeedback').querySelector('.admin-directory-skeleton')?.remove();
    get('adminAccountsFeedback').setAttribute('role', error ? 'alert' : 'status');
    get('adminAccountsFeedbackTitle').textContent = title;
    get('adminAccountsFeedbackMessage').textContent = text;
    get('adminAccountsDiagnostic').textContent = '';
    get('adminAccountsRetry').hidden = !retry;
  }
  function filterSummary() {
    const search = get('adminQuery').value.trim(), role = get('adminRole').value, active = get('adminActive').value;
    const extra = [['adminMajor', 'สาขา'], ['adminYear', 'ชั้นปี'], ['adminDepartment', 'ภาควิชา'], ['adminPosition', 'ตำแหน่ง']].filter(([id]) => !get(id).disabled && get(id).value.trim() && get(id).value !== 'all').map(([id, label]) => `${label} ${get(id).value.trim()}`);
    get('adminActiveFilters').textContent = [search ? `คำค้นหา “${search}”` : null, get('adminRole').disabled ? null : roles[role] || 'ทุกบทบาท', ...extra, active === 'true' ? 'ใช้งานอยู่' : active === 'false' ? 'ปิดใช้งาน' : 'ทุกสถานะ'].filter(Boolean).join(' · ');
  }
  function busy(value) {
    get('admin-accounts').setAttribute('aria-busy', String(value));
    get('adminDirectoryPanel').setAttribute('aria-busy', String(value));
    get('adminSearchSubmit').disabled = value;
    if (value) get('adminPrevious').disabled = get('adminNext').disabled = true;
  }
  function loading() {
    filterSummary(); busy(true); message(`กำลังโหลด${get('adminDirectoryTitle').textContent}`, 'กำลังดึงรายการจากระบบ กรุณารอสักครู่');
    const skeleton = el('div', undefined, 'admin-directory-skeleton'); skeleton.setAttribute('aria-hidden', 'true'); for (let index = 0; index < 3; index++) skeleton.append(el('span')); get('adminAccountsFeedback').append(skeleton);
  }
  function error(failure) {
    const info = accountFailure(failure); message(info.title, info.message, { error: true, retry: ![401, 403].includes(failure?.status) });
    // Display only server-generated opaque references, never error payloads/SQL.
    const reference = failure?.data?.reference;
    if (typeof reference === 'string' && /^[0-9a-f-]{36}$/i.test(reference)) get('adminAccountsDiagnostic').textContent = `รหัสอ้างอิง: ${reference}`;
  }
  function rows(result) {
    if (!result || !Array.isArray(result.rows) || !Number.isInteger(result.total) || result.total < 0 || !Number.isInteger(result.page) || result.page < 1 || !Number.isInteger(result.limit) || result.limit < 1) {
      throw Object.assign(Error('Account response contract is unavailable'), { status: 502 });
    }
    const tbody = get('adminUsers'); tbody.replaceChildren();
    get('adminAccountsFeedback').hidden = true; get('adminAccountsTable').hidden = false;
    get('adminAccountCount').textContent = `${result.total.toLocaleString('th-TH')} บัญชีตามเงื่อนไขค้นหา`;
    for (const row of result.rows) {
      const tr = el('tr'), identity = el('td'), user = el('div', undefined, 'admin-directory-user'), avatar = el('span', undefined, 'admin-directory-avatar'), text = el('div'), role = el('td'), state = el('td'), admin = el('td'), actions = el('td');
      const name = [row.first_name, row.last_name].filter(Boolean).join(' ') || 'ยังไม่ระบุชื่อ';
      avatar.textContent = [row.first_name, row.last_name].filter(Boolean).map(part => Array.from(part)[0]).join('') || '—'; avatar.setAttribute('aria-hidden', 'true');
      text.append(el('strong', name), el('small', row.email || 'ยังไม่มีอีเมล'));
      if (row.student_id) text.append(el('small', `รหัสนักศึกษา ${row.student_id}`));
      user.append(avatar, text); identity.append(user);
      const studentTab = tab() === 'student';
      if (studentTab) { role.append(el('span', row.major || 'ยังไม่ระบุสาขา'), el('small', row.year_level ? `ชั้นปี ${row.year_level}` : 'ยังไม่ระบุชั้นปี')); }
      else { role.append(el('span', roles[row.role] || roles[row.actor_type] || 'ยังไม่ระบุบทบาท')); if (row.project_advisor) role.append(el('small', 'ที่ปรึกษาโครงการ')); if (row.department && tab() !== 'department_staff') role.append(el('small', row.department)); if (row.actor_type === 'student') role.append(el('small', row.major || 'ยังไม่ระบุสาขา')); }
      state.append(el('span', row.active ? 'ใช้งานอยู่' : 'ปิดใช้งาน', 'admin-badge' + (row.active ? ' success' : ' inactive')));
      if (studentTab) admin.append(el('span', 'นักศึกษา', 'admin-badge'));
      else if (tab() === 'department_staff') admin.append(el('span', row.department || 'ยังไม่ระบุภาควิชา'), el('small', row.position || 'ยังไม่ระบุตำแหน่ง'));
      else admin.append(el('span', row.actor_type === 'super_admin' ? 'บัญชีผู้ดูแล' : row.admin_enabled ? 'มี Admin Membership' : row.admin_grant_id ? 'Membership ถูกระงับ' : 'ไม่มี Admin Membership', row.actor_type === 'super_admin' || row.admin_enabled ? 'admin-badge' : 'admin-muted'));
      const button = el('button', undefined, 'admin-button secondary admin-row-action'); button.append(el('i', undefined, 'fa-regular fa-eye')); button.firstChild.setAttribute('aria-hidden', 'true'); button.title = `ดู / จัดการ ${name}`; button.type = 'button'; button.setAttribute('aria-label', `ดูและจัดการบัญชี ${name}`); button.setAttribute('aria-haspopup', 'dialog');
      button.addEventListener('click', () => { origin = button; openAccount(row.actor_type, row.id); }); actions.append(button);
      for (const [cell, label] of [[identity, 'ผู้ใช้งาน'], [role, get('adminDirectoryInfoColumn').textContent], [state, 'สถานะบัญชี'], [admin, get('adminDirectoryExtraColumn').textContent], [actions, 'การจัดการ']]) { cell.dataset.label = label; tr.append(cell); }
      tbody.append(tr);
    }
    if (!result.rows.length) {
      message(result.total ? 'ไม่มีรายการในหน้านี้' : 'ไม่พบบัญชีตามเงื่อนไข', result.total ? 'กลับไปหน้าก่อนหน้าเพื่อดูรายการที่ยังมีอยู่' : 'ลองเปลี่ยนคำค้นหาหรือล้างตัวกรองเพื่อดูบัญชีทั้งหมด');
      get('adminAccountCount').textContent = `${result.total.toLocaleString('th-TH')} บัญชีตามเงื่อนไขค้นหา`;
    }
  }
  function detailLoading() {
    get('adminDetailActions').hidden = true; get('adminAccountNotice').textContent = '';
    get('adminDetailBody').replaceChildren(el('p', 'กำลังโหลดรายละเอียดบัญชี...', 'admin-empty'));
    get('adminDetailBody').setAttribute('aria-busy', 'true'); modal.open();
  }
  function detailReady(data, fields, catalogue) {
    get('adminDetailBody').setAttribute('aria-busy', 'false');
    const name = [data.first_name, data.last_name].filter(Boolean).join(' ') || 'ยังไม่ระบุชื่อ';
    get('adminDetailBody').replaceChildren(el('h4', name), el('p', data.email || 'ยังไม่มีอีเมล', 'admin-muted'), fields,
      el('h4', 'สิทธิ์ผู้ดูแลที่กำหนดไว้'));
    if (Array.isArray(data.permissions) && data.permissions.length) {
      const list = el('ul', undefined, 'admin-directory-permissions');
      for (const permission of data.permissions) list.append(el('li', catalogue?.permissions?.[permission] || permission));
      get('adminDetailBody').append(list);
    } else get('adminDetailBody').append(el('p', 'ยังไม่มีสิทธิ์ Super Admin ที่กำหนดไว้', 'admin-muted'));
    if (!catalogue) get('adminDetailBody').append(el('p', 'ยังโหลดคำอธิบายสิทธิ์ไม่ได้ การแก้ไข Permissions ยังไม่พร้อม ปิดรายละเอียดแล้วค้นหาอีกครั้งเพื่อโหลดสิทธิ์', 'admin-pending'));
    get('adminDetailActions').hidden = false;
  }
  function detailError(failure, retry) {
    get('adminDetailBody').setAttribute('aria-busy', 'false');
    const info = accountFailure(failure), note = el('div', undefined, 'admin-directory-feedback'); note.setAttribute('role', 'alert'); note.append(el('h4', info.title), el('p', info.message));
    const reference = failure?.data?.reference;
    if (typeof reference === 'string' && /^[0-9a-f-]{36}$/i.test(reference)) note.append(el('small', `รหัสอ้างอิง: ${reference}`));
    if (![401, 403, 404].includes(failure?.status)) { const button = el('button', 'ลองโหลดรายละเอียดอีกครั้ง', 'admin-button secondary'); button.type = 'button'; button.addEventListener('click', retry); note.append(button); }
    get('adminDetailBody').replaceChildren(note);
  }
  return { message, filterSummary, busy, loading, error, rows, detailLoading, detailReady, detailError, modal, close: () => modal.close() };
}
