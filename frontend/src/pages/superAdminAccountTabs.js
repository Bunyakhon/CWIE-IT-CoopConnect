const labels = { student: 'นักศึกษา', teacher: 'อาจารย์', department_staff: 'เจ้าหน้าที่ภาควิชา', super_admin: 'ผู้ดูแลระบบ', all: 'ทั้งหมด' };
const roleOptions = [['all', 'ทุกบทบาท'], ['student', 'นักศึกษา'], ['teacher', 'อาจารย์'], ['project_advisor', 'ที่ปรึกษาโครงการ'], ['department_head', 'หัวหน้าภาควิชา'], ['department_staff', 'เจ้าหน้าที่ภาควิชา'], ['super_admin', 'Super Admin']];

export function mountAccountTabs({ document, canChange, onChange }) {
  const get = id => document.getElementById(id), buttons = [...get('adminAccountTabs').querySelectorAll('[data-account-tab]')];
  let current = 'student';
  function select(value, notify = true) {
    if (!Object.hasOwn(labels, value) || !canChange()) return;
    current = value; get('adminSearch').reset();
    for (const button of buttons) { const chosen = button.dataset.accountTab === current; button.setAttribute('aria-selected', String(chosen)); button.tabIndex = chosen ? 0 : -1; }
    const active = buttons.find(button => button.dataset.accountTab === current);
    get('adminDirectoryPanel').setAttribute('aria-labelledby', active.id);
    get('adminDirectoryTitle').textContent = `บัญชี${labels[current]}`;
    get('adminSearch').setAttribute('aria-label', `ค้นหาบัญชี${labels[current]}`);
    get('adminQuery').placeholder = current === 'student' ? 'ชื่อ นามสกุล อีเมล หรือรหัสนักศึกษา' : 'ชื่อ นามสกุล หรืออีเมล';
    const visibility = { adminRoleFilter: ['teacher', 'all'], adminMajorFilter: ['student'], adminYearFilter: ['student'], adminDepartmentFilter: ['teacher', 'department_staff'], adminPositionFilter: ['department_staff'] };
    for (const [id, tabs] of Object.entries(visibility)) { get(id).hidden = !tabs.includes(current); get(id).querySelector('input,select').disabled = get(id).hidden; }
    get('adminRole').replaceChildren();
    for (const [role, label] of roleOptions.filter(([role]) => current === 'all' || ['all', 'teacher', 'project_advisor', 'department_head'].includes(role))) {
      const option = document.createElement('option'); option.value = role; option.textContent = label; get('adminRole').append(option);
    }
    get('adminRole').value = 'all';
    get('adminDirectoryInfoColumn').textContent = current === 'student' ? 'สาขา / ชั้นปี' : 'บทบาท';
    get('adminDirectoryExtraColumn').textContent = current === 'student' ? 'บทบาท' : current === 'department_staff' ? 'ภาควิชา / ตำแหน่ง' : 'สิทธิ์ผู้ดูแล';
    get('adminTabNotice').textContent = current === 'super_admin'
      ? 'รวมบัญชีผู้ดูแลโดยตรงและ Membership บนอาจารย์เดิม · เพิ่มผู้ดูแลผ่านบัญชีอาจารย์ที่มีอยู่ ไม่สร้าง Actor ซ้ำ'
      : current === 'student' ? 'จัดการบัญชีพื้นฐานของนักศึกษา · ข้อมูลการศึกษาและ Profile ใช้กระบวนการเดิม · เปลี่ยนแท็บจะล้างตัวกรองและกลับหน้าแรก'
        : 'ค้นหาและจัดการบัญชีตามสิทธิ์ · เปลี่ยนแท็บจะล้างตัวกรองและกลับหน้าแรก';
    if (notify) onChange();
  }
  get('adminAccountTabs').addEventListener('click', event => { const button = event.target.closest('[data-account-tab]'); if (button && button.dataset.accountTab !== current) select(button.dataset.accountTab); });
  get('adminAccountTabs').addEventListener('keydown', event => {
    const index = buttons.indexOf(event.target); if (index < 0 || !canChange()) return;
    let next;
    if (event.key === 'ArrowRight') next = (index + 1) % buttons.length;
    else if (event.key === 'ArrowLeft') next = (index + buttons.length - 1) % buttons.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = buttons.length - 1;
    else return;
    event.preventDefault(); buttons[next].focus(); if (buttons[next].dataset.accountTab !== current) select(buttons[next].dataset.accountTab);
  });
  function params(page) {
    const query = new URLSearchParams({ actor: current, search: get('adminQuery').value, role: get('adminRole').disabled ? 'all' : get('adminRole').value, active: get('adminActive').value, page: String(page) });
    for (const [id, key] of [['adminMajor', 'major'], ['adminYear', 'year'], ['adminDepartment', 'department'], ['adminPosition', 'position']]) if (!get(id).disabled) query.set(key, get(id).value);
    return query;
  }
  select('student', false);
  return { get current() { return current; }, select, params };
}
