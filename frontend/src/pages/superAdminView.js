const roleNames = { student: 'นักศึกษา', teacher: 'อาจารย์', project_advisor: 'อาจารย์ที่ปรึกษาโครงการ', department_head: 'หัวหน้าภาควิชา', department_staff: 'เจ้าหน้าที่ภาควิชา', super_admin: 'Super Admin', setting: 'การตั้งค่า' };
const actionNames = { 'account.create': 'เพิ่มบัญชี', 'account.delete': 'ลบบัญชีที่ไม่มีข้อมูลผูกพัน', 'account.roles': 'เปลี่ยนบทบาท / ความสัมพันธ์', 'account.update': 'แก้ไขข้อมูลบัญชี', 'account.status': 'เปลี่ยนสถานะบัญชี', 'account.permissions': 'เปลี่ยนสิทธิ์ผู้ดูแล', 'membership.status': 'เปลี่ยนสถานะสิทธิ์ผู้ดูแล', 'setting.update': 'เปลี่ยนค่าระบบ', 'account.password': 'เปลี่ยนรหัสผ่าน', 'session.logout': 'ออกจากระบบ' };
const requestNames = { submitted: 'ส่งคำร้องแล้ว', staff_review: 'รอเจ้าหน้าที่ตรวจสอบ', advisor_review: 'รออาจารย์ที่ปรึกษา', department_head_review: 'รอหัวหน้าภาควิชา' };
const paths = {
  overview: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  accounts: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M16 3a4 4 0 0 1 0 8 M22 21v-2a4 4 0 0 0-3-3.87 M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  permissions: 'M12 3 3 7v5c0 5 9 9 9 9s9-4 9-9V7z M8 12l3 3 5-6',
  data: 'M3 7h7l2 2h9v11H3z M3 7V4h7l2 3',
  settings: 'M4 6h16 M4 12h16 M4 18h16 M8 3v6 M16 9v6 M10 15v6',
  audit: 'M4 12a8 8 0 1 0 2-6 M3 3v5h5 M12 8v5l3 2',
  self: 'M20 21v-2a8 8 0 0 0-16 0v2 M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  menu: 'M3 6h18 M3 12h18 M3 18h18',
};
export function createAdminView(document) {
  const get = id => document.getElementById(id);
  const el = (tag, text, cls) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (cls) node.className = cls; return node; };
  const number = value => Number.isInteger(value) && value >= 0 ? new Intl.NumberFormat('th-TH').format(value) : 'ยังไม่พร้อม';
  const date = value => value && Number.isFinite(new Date(value).getTime()) ? new Intl.DateTimeFormat('th-TH', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Bangkok' }).format(new Date(value)) : 'ไม่ระบุเวลา';
  function icons(root = document) {
    for (const host of root.querySelectorAll('[data-admin-icon]')) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' })) svg.setAttribute(key, value);
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path'); path.setAttribute('d', paths[host.dataset.adminIcon] || paths.data); svg.append(path); host.replaceChildren(svg);
    }
  }
  function empty(id, message) { get(id).replaceChildren(el('p', message, 'admin-empty')); }
  function tableMessage(id, message, columns) { const row = el('tr'), cell = el('td', message, 'admin-empty'); cell.colSpan = columns; row.append(cell); get(id).replaceChildren(row); }
  function metric(root, label, value) { const row = el('div', undefined, 'admin-metric-row'); row.append(el('span', label), el('strong', number(value))); root.append(row); }
  function link(label, description, href, icon = 'data') {
    const a = el('a'), glyph = el('span'), text = el('span', label); glyph.dataset.adminIcon = icon; glyph.setAttribute('aria-hidden', 'true'); text.append(el('small', description)); a.href = href; a.append(glyph, text); return a;
  }
  function overview(data, { canInspectRequests = false } = {}) {
    const personnelReady = [data.teachers, data.department_staff].every(value => Number.isSafeInteger(value) && value >= 0);
    const personnel = personnelReady && Number.isSafeInteger(data.teachers + data.department_staff) ? data.teachers + data.department_staff : null;
    const specs = [
      [data.students, 'นักศึกษา', 'บัญชีนักศึกษาในระบบ', 'accounts'],
      [personnel, 'บุคลากร', `อาจารย์ ${number(data.teachers)} · เจ้าหน้าที่ ${number(data.department_staff)}`, 'self'],
      [data.companies, 'สถานประกอบการ', 'สถานประกอบการในระบบ', 'data'],
      [data.coop_requests, 'คำร้องสหกิจศึกษา', `รอตรวจสอบ ${number(data.pending_requests)} รายการ`, 'audit'],
    ];
    get('adminStats').replaceChildren();
    for (const [value, label, note, glyph] of specs) {
      const card = el('article', undefined, 'admin-card admin-stat'), head = el('div', undefined, 'admin-stat-header'), icon = el('span'); icon.dataset.adminIcon = glyph; icon.setAttribute('aria-hidden', 'true'); head.append(el('span', label), icon); card.append(head, el('strong', value === null ? '—' : number(value)), el('small', note)); get('adminStats').append(card);
    }
    get('adminDistribution').replaceChildren();
    for (const [label, value] of [['บัญชีทั้งหมด', data.total], ['ใช้งานอยู่', data.active], ['ปิดใช้งาน', data.inactive]]) metric(get('adminDistribution'), label, value);
    const groups = [['นักศึกษา', data.students], ['อาจารย์ (รวม Head)', data.teachers], ['เจ้าหน้าที่', data.department_staff], ['Super Admin บัญชีแยก', data.native_super_admins]];
    for (const [label, value] of groups) {
      const wrapper = el('div', undefined, 'admin-meter'); metric(wrapper, label, value);
      if (Number.isInteger(value) && Number.isInteger(data.total) && data.total > 0) { const bar = el('progress'); bar.max = data.total; bar.value = value; bar.setAttribute('aria-label', `${label} ${number(value)} จาก ${number(data.total)} บัญชี`); wrapper.append(bar); }
      get('adminDistribution').append(wrapper);
    }
    get('adminDistribution').append(el('p', `หัวหน้าภาควิชา ${number(data.department_heads)} · สิทธิ์ Super Admin ${number(data.super_admins)} เป็นรายละเอียดบทบาท ไม่บวกซ้ำกับบัญชีเดิม`, 'admin-card-note admin-muted'));
    get('adminPending').replaceChildren();
    if (data.request_statuses && Number.isInteger(data.pending_requests)) {
      if (!data.pending_requests) empty('adminPending', 'ไม่มีคำร้องที่อยู่ระหว่างตรวจสอบ');
      else for (const [key, label] of Object.entries(requestNames)) {
        const row = el(canInspectRequests ? 'a' : 'div', undefined, 'admin-metric-row');
        if (canInspectRequests) { row.href = `#workspace/department_staff/requests?status=${key}`; row.setAttribute('aria-label', `${label} ${number(data.request_statuses[key])} รายการ`); }
        row.append(el('span', label), el('strong', number(data.request_statuses[key]))); get('adminPending').append(row);
      }
    } else empty('adminPending', 'ยังไม่มีข้อมูลสถานะคำร้องจากระบบ');
    get('adminUpdated').textContent = data.snapshot_at ? `อัปเดต ${date(data.snapshot_at)} น.` : '';
    get('adminStats').setAttribute('aria-busy', 'false'); icons(get('adminStats'));
  }
  function shortcuts(has, teacher) {
    get('adminQuickActions').replaceChildren();
    if (has('accounts.read')) get('adminQuickActions').append(link('จัดการบัญชี', 'บัญชีและข้อมูลผู้ใช้งาน', '#accounts/all', 'accounts'));
    if (has('companies.read')) get('adminQuickActions').append(link('สถานประกอบการ', 'ทะเบียนและประกาศงาน', '#workspace/department_staff/f05', 'data'));
    if (has('accounts.read') && has('overview.read')) get('adminQuickActions').append(link('ตรวจสอบคำร้อง', 'สถานะและรายละเอียด', '#workspace/department_staff/requests', 'audit'));
    if (['IT', 'INE'].some(p => has(`coop-prerequisite-catalog.${p}.manage`))) {
      get('adminQuickActions').append(link('เกณฑ์คุณสมบัติ', 'ปีการศึกษาและรายวิชา', '#workspace/department_staff/criteria', 'permissions'));
    }
    get('adminQuickActions').append(link('ปฏิทินกิจกรรม', 'เปิดงานเจ้าหน้าที่ด้วยบัญชีเดิม', '/src/department_staff/department_staff.html#activities', 'overview'));
    if (has('topic-exams.manage')) get('adminQuickActions').append(link('เอกสารและตารางสอบ CO-09', 'ใช้โมดูลสอบหัวข้อเดิมตามสิทธิ์ที่ได้รับ', '#data', 'data'));
    if (has('week5.read')) get('adminQuickActions').append(link('ที่ปรึกษา', 'การมอบหมายและการยืนยัน', '#week5', 'self'));
    if (!get('adminQuickActions').childElementCount) get('adminQuickActions').append(link('บัญชีของฉัน', 'ตรวจสอบข้อมูลและความปลอดภัย', '#self', 'self'));
    icons(get('adminQuickActions'));
  }
  function modules(has, teacher, data) {
    const root = get('adminDataModules'); root.replaceChildren();
    function card(title, description, badge, href, label) { const article = el('article', undefined, 'admin-module'); article.append(el('span', badge, 'admin-badge'), el('h4', title), el('p', description)); let a; if (href) { a = el('a', label, 'admin-button secondary'); a.href = href; article.append(a); } root.append(article); return a; }
    if (has('accounts.read')) for (const role of ['student', 'teacher', 'department_staff']) { const a = card(roleNames[role], 'ข้อมูลบัญชีพื้นฐาน ใช้หน้าจัดการบัญชีร่วมกัน', 'พร้อมใช้งาน', '#accounts', `ดูบัญชี${roleNames[role]}`); a.dataset.adminAccountRole = role; }
    if (has('overview.read')) {
      card('สถานประกอบการ', data ? `${number(data.companies)} แห่งในระบบ` : 'จำนวนบริษัทจะแสดงเมื่อโหลดข้อมูลภาพรวมได้', has('companies.read') ? 'พร้อมใช้งาน' : 'อ่านข้อมูลสรุป', has('companies.read') ? '#workspace/department_staff/f05' : null, 'เปิดสถานประกอบการ');
      card('คำร้องสหกิจศึกษา', data ? `${number(data.coop_requests)} คำร้อง · รอตรวจสอบ ${number(data.pending_requests)} คำร้อง` : 'ยังโหลดข้อมูลสรุปคำร้องไม่ได้ กรุณาโหลดข้อมูลอีกครั้ง', 'อ่านข้อมูลตามสิทธิ์', has('accounts.read') ? '#workspace/department_staff/requests' : '#overview', 'ดูคำร้อง');
    }
    if (has('topic-exams.manage')) { const a = card('เอกสารและตารางสอบหัวข้อ CO-09', 'ตรวจเอกสารและจัดตารางผ่านโมดูลเดิม ขอบเขตนี้ไม่รวมการสอบจบ 100%', 'พร้อมใช้งาน', '#data', 'เปิดส่วนจัดการ CO-09'); a.dataset.adminCo09Link = ''; }
    if (has('final-exams.manage')) { const a = card('ตารางสอบจบโครงการ 100%', 'จัดตารางด้วยตนเองและดูรายการที่ต้องตรวจสอบสิทธิ์ ระบบตรวจสิทธิ์และความพร้อมของข้อมูลจาก Backend', 'สิทธิ์เฉพาะสอบจบ', '#data', 'เปิดส่วนจัดตารางสอบจบ'); a.dataset.adminFinalLink = ''; }
    if (has('accounts.read') && has('overview.read')) card('พื้นที่ปฏิบัติงาน Super Admin', 'คำร้อง โครงงาน เอกสาร หนังสือ และข้อมูลนิเทศตามสิทธิ์เดิม', 'อ่านข้อมูลตามสิทธิ์รวม', '#workspaces', 'เปิดพื้นที่ตามบทบาท');
    if (teacher) card('งานในบทบาทอาจารย์', 'คำร้องและโครงงานที่เกี่ยวข้องยังใช้การตรวจสิทธิ์และขอบเขตอาจารย์เดิม', 'สิทธิ์อาจารย์', '/src/teacher_coop/teacher_coop.html', 'เปิดพื้นที่อาจารย์');
    if (!root.childElementCount) empty('adminDataModules', 'บัญชีนี้ไม่มีสิทธิ์เข้าถึงโมดูลข้อมูลในพื้นที่ผู้ดูแล');
  }
  function permissions(catalogue, has) {
    const descriptions = { student: 'จัดการข้อมูลและคำร้องของตนเองผ่าน Student workflow', teacher: 'เข้าถึงงานที่เกี่ยวข้องตามขอบเขตอาจารย์และการมอบหมาย', project_advisor: 'ความสัมพันธ์ coop_advisor_teacher_id จากคำขอและการยอมรับเดิม ไม่ใช่ Actor Login ใหม่', department_head: 'Teacher account ที่มี Head flag และภาควิชาจริง กำหนดผ่าน Backend ที่ตรวจข้อมูลเดิม', department_staff: 'Fixed Actor ของเจ้าหน้าที่ ไม่ย้ายตัวตนจาก Teacher หรือ Student', super_admin: 'Admin membership และสิทธิ์ตาม allowlist ใช้ Workspace ข้ามบทบาทโดยไม่สวมบัญชีอื่น' };
    get('adminRoles').replaceChildren();
    for (const key of catalogue.roles || []) { const card = el('article', undefined, 'admin-module'); card.append(el('h4', roleNames[key] || key), el('p', descriptions[key] || 'ใช้ขอบเขตที่ Backend กำหนด')); get('adminRoles').append(card); }
    const wrapper = el('div', undefined, 'admin-table-wrap'), table = el('table', undefined, 'admin-table'), head = el('thead'), header = el('tr'), body = el('tbody'); wrapper.tabIndex = 0; wrapper.setAttribute('role', 'region'); wrapper.setAttribute('aria-label', 'ตารางสิทธิ์บัญชีนี้ เลื่อนแนวนอนเพื่อดูคอลัมน์ทั้งหมด');
    for (const label of ['ฟังก์ชัน', 'รหัสสิทธิ์', 'บัญชีนี้']) { const th = el('th', label); th.scope = 'col'; header.append(th); } head.append(header);
    for (const [key, label] of Object.entries(catalogue.permissions)) { const row = el('tr'), cell = el('td'); cell.append(el('span', has(key) ? 'ได้รับสิทธิ์' : 'ไม่ได้รับสิทธิ์', 'admin-badge' + (has(key) ? '' : ' inactive'))); row.append(el('td', label), el('td', key), cell); body.append(row); }
    table.append(el('caption', 'สิทธิ์จากระบบปัจจุบัน (อ่านอย่างเดียว)'), head, body); wrapper.append(table); get('adminPermissionList').replaceChildren(wrapper); get('adminRoleNotice').textContent = catalogue.pending;
  }
  // Summarize allowlisted field names only; never render the raw audit payload.
  function changes(row) { const names = { created: 'เพิ่มบัญชี', deleted: 'ลบบัญชี', preserved_audit: 'เก็บประวัติเดิม', files_deleted: 'สถานะการเก็บไฟล์', advisor_teacher_id: 'ที่ปรึกษาชั้นเรียน', is_department_head: 'บทบาทหัวหน้าภาค', first_name: 'ชื่อ', last_name: 'นามสกุล', first_name_en: 'ชื่อภาษาอังกฤษ', last_name_en: 'นามสกุลภาษาอังกฤษ', academic_title: 'คำนำหน้า', position: 'ตำแหน่ง', active: 'สถานะบัญชี', permissions: 'สิทธิ์ผู้ดูแล', enabled: 'สถานะสิทธิ์ผู้ดูแล', value: 'ค่าการตั้งค่า', credential_changed: 'ข้อมูลยืนยันตัวตน' }; const keys = row.changes && typeof row.changes === 'object' ? Object.keys(row.changes) : []; return keys.map(key => names[key]).filter(Boolean).join(', ') || 'ไม่มีรายละเอียดเพิ่มเติมที่แสดงได้'; }
  function audit(result) {
    get('adminAudit').replaceChildren();
    for (const row of result.rows) {
      const tr = el('tr'), identity = el('td'), outcome = el('td'); identity.append(el('small', `ผู้ดูแล: ${row.actor_id}`), el('span', `เป้าหมาย: ${roleNames[row.target_type] || 'รายการระบบ'}`), el('small', row.target_id)); outcome.append(el('span', 'บันทึกแล้ว', 'admin-badge success')); tr.append(el('td', date(row.createdAt)), el('td', actionNames[row.action] || 'การดำเนินการระบบ'), identity, el('td', changes(row)), outcome); get('adminAudit').append(tr);
    }
    if (!result.rows.length) tableMessage('adminAudit', 'ไม่พบประวัติตามเงื่อนไข', 5);
  }
  function recent(rows) { get('adminRecent').replaceChildren(); for (const row of rows) { const item = el('article', undefined, 'admin-recent-item'); item.append(el('p', actionNames[row.action] || 'การดำเนินการระบบ'), el('small', `${date(row.createdAt)} · ${roleNames[row.target_type] || 'รายการระบบ'} · บันทึกแล้ว`)); get('adminRecent').append(item); } if (!rows.length) empty('adminRecent', 'ยังไม่มีประวัติการดำเนินการ'); }
  return { icons, empty, tableMessage, overview, shortcuts, modules, permissions, audit, recent };
}
