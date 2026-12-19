const names = { student: 'นักศึกษา', teacher: 'อาจารย์', department_head: 'หัวหน้าภาควิชา', department_staff: 'เจ้าหน้าที่ภาควิชา', super_admin: 'Super Admin' };
export function mountAdminManagement({ document, request, has, me, catalogue, selected, beginEdit, failure, tab, chooseTeacher }) {
  const get = id => document.getElementById(id);
  const node = (tag, text, cls) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (cls) n.className = cls; return n; };
  let rolePage = 1, roleSerial = 0, deletionSerial = 0;
  const run = action => Promise.resolve().then(action).catch(failure);
  const self = data => data.actor_type === me()?.data.actor_type && data.id === me()?.data.id;
  function controls() {
    get('adminAddAccount').hidden = document.getElementById('admin-accounts').hidden || !has('accounts.read') || !has('permissions.write') || tab() !== 'super_admin' && !has('accounts.write');
    get('adminAddAccount').textContent = tab() === 'super_admin' ? 'มอบสิทธิ์ผู้ดูแล' : `+ เพิ่ม${names[tab()] || 'บัญชีผู้ใช้งาน'}`;
    get('adminRoleManager').hidden = !has('permissions.write') || !has('accounts.read');
    const data = selected()?.data;
    get('adminManageRoles').hidden = !data || !has('permissions.write') || self(data) || !['student', 'teacher'].includes(data.actor_type) || data.actor_type === 'student' && !has('accounts.write');
    get('adminDeleteAccount').hidden = !data || !has('accounts.status') || !has('accounts.write') || !has('permissions.write') || self(data);
  }
  function invalidate() { ++deletionSerial; get('adminDeletionPlan').hidden = true; get('adminDeletionPlan').replaceChildren(); }
  function reset() { invalidate(); ++roleSerial; get('adminRoleAccounts').replaceChildren(); get('adminRolePage').textContent = ''; controls(); }
  function roleEditor(current) {
    const data = current.data;
    if (self(data)) throw Error('ไม่อนุญาตเปลี่ยนบทบาทของตนเอง');
    if (!['student', 'teacher'].includes(data.actor_type)) throw Error('บัญชีนี้ไม่มีบทบาทซ้อนที่แก้ไขได้ ไม่ย้าย Actor ข้ามประเภท');
    const student = data.actor_type === 'student';
    const specs = student ? [
      { key: 'role', label: 'ความสัมพันธ์ที่แก้ไขได้ (ที่ปรึกษาโครงการคงใช้คำขอและการยอมรับเดิม)', type: 'select', options: [['class_advisor', 'อาจารย์ที่ปรึกษาชั้นเรียน']] },
      { key: 'enabled', label: 'มอบหมาย (นำเครื่องหมายออกเพื่อถอดการมอบหมาย)', type: 'checkbox', value: true },
      { key: 'teacher_id', label: 'รหัสบัญชีอาจารย์จากรายละเอียดบัญชีในระบบ', value: data.advisor_teacher_id || '', max: 36 },
    ] : [
      { key: 'role', label: 'บทบาท', type: 'select', options: [['department_head', 'หัวหน้าภาควิชา'], ['super_admin', 'Super Admin บนบัญชีอาจารย์เดิม']] },
      { key: 'enabled', label: 'ให้บทบาท (นำเครื่องหมายออกเพื่อถอดบทบาท)', type: 'checkbox', value: true },
      { key: 'target_password', label: 'รหัสผ่านเจ้าของบัญชีอาจารย์ (เฉพาะเมื่อให้สิทธิ์ Super Admin เพื่อยืนยันบัญชีและรหัสที่แข็งแรง)', type: 'password', max: 72 },
    ];
    beginEdit('กำหนด / ถอดบทบาท', `${data.first_name} ${data.last_name} · ${data.email || data.id} · ${names[data.role]} การมอบสิทธิ์ผู้ดูแลต้องยืนยันเจ้าของ Teacher และเข้าสู่ระบบใหม่ Membership ใหม่ยังไม่มี Permissions ให้กำหนดแยกในตารางสิทธิ์ ไม่ย้าย Actor`, specs,
      (password, values) => request(`/accounts/${data.actor_type}/${data.id}/roles`, { method: 'PUT', version: current.version, body: { password, confirmed: true, role: values.role, enabled: values.enabled, ...(student ? { teacher_id: values.enabled ? values.teacher_id : null } : { target_password: values.target_password || null }) } }));
  }
  function permissionEditor(current) {
    if (!catalogue()?.permissions) throw Error('ยังโหลดคำอธิบายสิทธิ์ไม่ได้ กรุณารีเฟรชข้อมูลก่อนแก้ไข Permissions');
    const data = current.data;
    if (self(data)) throw Error('ไม่อนุญาตแก้ไขสิทธิ์ของตนเอง');
    if (data.actor_type !== 'super_admin' && !data.admin_grant_id) throw Error('ให้บทบาท Super Admin ก่อนจึงกำหนดสิทธิ์ได้');
    beginEdit('แก้ไขสิทธิ์ผู้ดูแล', `${data.first_name} ${data.last_name} · ${data.email || data.id} · เปลี่ยนแล้วต้องเข้าสู่ระบบใหม่`, Object.entries(catalogue().permissions).map(([key, label]) => ({ key, label, type: 'checkbox', value: data.permissions.includes(key) })),
      (password, values) => request(`/accounts/${data.actor_type}/${data.id}/permissions`, { method: 'PUT', version: current.version, body: { password, confirmed: true, permissions: Object.keys(values).filter(key => values[key]) } }));
  }
  async function loadRoles() {
    if (!has('permissions.write') || !has('accounts.read')) return;
    const ticket = ++roleSerial; get('adminRoleAccounts').replaceChildren(node('p', 'กำลังโหลดบัญชี...', 'admin-empty')); get('adminRolePrevious').disabled = get('adminRoleNext').disabled = true;
    let result;
    try { result = await request('/accounts?' + new URLSearchParams({ search: get('adminRoleQuery').value, page: String(rolePage), limit: '10' })); }
    catch (error) { if (ticket !== roleSerial) return; get('adminRoleAccounts').replaceChildren(node('p', 'โหลดบัญชีไม่ได้ กรุณาค้นหาอีกครั้ง', 'admin-pending')); throw error; }
    if (ticket !== roleSerial) return; get('adminRoleAccounts').replaceChildren();
    for (const row of result.rows) {
      const article = node('article', undefined, 'admin-role-row'), actions = node('div', undefined, 'admin-actions');
      article.append(node('strong', `${row.first_name} ${row.last_name}`), node('p', `${row.email || 'ไม่ระบุอีเมล'} · ${names[row.role]}${row.admin_enabled ? ' · Super Admin' : ''}`));
      if (!self(row) && ['student', 'teacher'].includes(row.actor_type)) { const button = node('button', 'กำหนด / ถอดบทบาท', 'admin-button secondary'); button.type = 'button'; button.addEventListener('click', () => run(async () => { const current = await request(`/accounts/${row.actor_type}/${row.id}`); if (ticket === roleSerial) roleEditor(current); })); actions.append(button); }
      if (!self(row) && (row.actor_type === 'super_admin' || row.admin_grant_id)) { const button = node('button', 'ดู / แก้ไขสิทธิ์ที่ได้รับ', 'admin-button'); button.type = 'button'; button.addEventListener('click', () => run(async () => { const current = await request(`/accounts/${row.actor_type}/${row.id}`); if (ticket === roleSerial) permissionEditor(current); })); actions.append(button); }
      if (self(row)) actions.append(node('span', 'บัญชีของคุณ — ป้องกันการถอดสิทธิ์ตนเอง', 'admin-muted'));
      if (!actions.childElementCount) actions.append(node('span', 'Fixed Actor · ไม่ย้ายประเภทบัญชี', 'admin-muted'));
      article.append(actions); get('adminRoleAccounts').append(article);
    }
    if (!result.rows.length) get('adminRoleAccounts').append(node('p', 'ไม่พบบัญชี', 'admin-empty'));
    get('adminRolePrevious').disabled = result.page <= 1; get('adminRoleNext').disabled = result.page * result.limit >= result.total; get('adminRolePage').textContent = `หน้า ${result.page} · ${result.total} บัญชี`;
  }
  get('adminAddAccount').addEventListener('click', () => {
    const currentTab = tab(); if (currentTab === 'super_admin') { chooseTeacher(); return; }
    const fixed = currentTab !== 'all', initialType = fixed ? currentTab : 'student';
    beginEdit(`เพิ่ม${names[initialType] || 'บัญชีผู้ใช้งาน'}`, 'สร้างบัญชีด้วยกฎตัวตนและรหัสผ่านเดิม ไม่สร้าง Profile/ผลการศึกษา ไม่ยืนยันสิทธิ์ทางวิชาการ และไม่เชื่อม Google จากอีเมลโดยอัตโนมัติ', [
      { key: 'actor_type', label: 'ประเภทบัญชี', type: fixed ? 'hidden' : 'select', value: initialType, options: [['student', 'นักศึกษา'], ['teacher', 'อาจารย์'], ['department_staff', 'เจ้าหน้าที่ภาควิชา']] },
      { key: 'first_name', label: 'ชื่อภาษาไทย', required: true, max: 100 }, { key: 'last_name', label: 'นามสกุลภาษาไทย', required: true, max: 100 },
      { key: 'email', label: 'อีเมลสำหรับเข้าสู่ระบบ', type: 'email', required: true, max: 254 },
      { key: 'student_id_preview', label: 'รหัสนักศึกษา (อ่านจากอีเมลเท่านั้น)', readOnly: true, disabled: true, max: 13 },
      { key: 'department', label: 'ภาควิชา', max: 255 },
      { key: 'initial_password', label: 'รหัสผ่านบัญชีใหม่ (อย่างน้อย 14 ตัวอักษร ไม่เกิน 72 UTF-8 bytes)', type: 'password', max: 72 },
      { key: 'confirm_initial_password', label: 'ยืนยันรหัสผ่านบัญชีใหม่', type: 'password', max: 72 },
    ], (password, values) => {
      if (values.initial_password !== values.confirm_initial_password) throw Error('ยืนยันรหัสผ่านบัญชีใหม่ไม่ตรงกัน');
      const account = { first_name: values.first_name, last_name: values.last_name, email: values.email, ...(values.actor_type !== 'student' ? { department: values.department } : {}), ...(values.actor_type !== 'teacher' ? { password: values.initial_password } : {}) };
      return request(`/accounts/${values.actor_type}`, { method: 'POST', body: { password, confirmed: true, account } });
    });
    const fields = get('adminEditorFields'), input = name => fields.querySelector(`[name="${name}"]`), hint = node('p', undefined, 'admin-pending'); fields.append(hint);
    if (!input('actor_type')) return;
    function updateCreation() {
      const type = input('actor_type').value, student = type === 'student', teacher = type === 'teacher';
      get('adminEditorTitle').textContent = `เพิ่ม${names[type] || 'บัญชีผู้ใช้งาน'}`;
      for (const name of ['department', 'initial_password', 'confirm_initial_password']) { const field = input(name), visible = name === 'department' ? !student : !teacher; field.disabled = !visible; field.required = visible; field.parentElement.hidden = !visible; }
      input('student_id_preview').parentElement.hidden = !student;
      input('student_id_preview').value = /^s([0-9]{13})@(?:email\.)?kmutnb\.ac\.th$/.exec(input('email').value.trim().toLowerCase())?.[1] || '';
      hint.textContent = student ? 'ใช้อีเมล s ตามด้วยรหัสนักศึกษา 13 หลัก @kmutnb.ac.th หรือ @email.kmutnb.ac.th · Backend ตรวจอีเมลและรหัสไม่ซ้ำ สร้างเป็น co_op / pending ตามเดิม ข้อมูลสาขา ชั้นปี และ Profile ให้เจ้าของกรอกผ่านกระบวนการเดิม' : teacher ? 'ใช้อีเมลบุคลากร @itm.kmutnb.ac.th · ใช้รหัสเริ่มต้นและบังคับเปลี่ยนรหัสครั้งแรกตามระบบเดิม ไม่กำหนดรหัสผ่านผ่านฟอร์มนี้' : 'ใช้อีเมลบุคลากร @itm.kmutnb.ac.th และกำหนดรหัสผ่านเฉพาะบัญชีตามนโยบายเดิม';
    }
    input('actor_type').addEventListener('change', () => { input('initial_password').value = input('confirm_initial_password').value = ''; updateCreation(); });
    input('email').addEventListener('input', updateCreation); updateCreation();
  });
  get('adminManageRoles').addEventListener('click', () => run(() => { if (selected()) roleEditor(selected()); }));
  get('adminDeleteAccount').addEventListener('click', () => run(async () => {
    const current = selected(); if (!current) return; const ticket = ++deletionSerial, root = get('adminDeletionPlan'); root.hidden = false; root.replaceChildren(node('p', 'กำลังตรวจผลกระทบและข้อมูลที่ต้องเก็บ...'));
    try {
      const plan = await request(`/accounts/${current.data.actor_type}/${current.data.id}/deletion`); if (ticket !== deletionSerial || selected() !== current) return;
      const identity = plan.account;
      root.replaceChildren(node('h4', 'ผลกระทบก่อนลบบัญชี'), node('p', `${identity.first_name} ${identity.last_name} · ${identity.email || identity.student_id || identity.id} · ${names[identity.role]}`));
      if (identity.student_id) root.append(node('p', `รหัสนักศึกษา ${identity.student_id}`));
      const dependencyNames = { student_profiles: 'โปรไฟล์นักศึกษา', student_addresses: 'ข้อมูลที่อยู่', student_close_friends: 'ผู้ติดต่อ', student_education_records: 'ประวัติการศึกษา', student_training_records: 'ประวัติอบรม', student_skills: 'ข้อมูลทักษะ', student_files: 'ข้อมูลไฟล์แนบ', coop_requests: 'คำร้องสหกิจ', coop_request_reviews: 'ประวัติพิจารณาคำร้อง', coop_request_academic_history: 'ประวัติวิชาการ', coop_projects: 'โครงการ', coop_project_links: 'ลิงก์โครงการ', coop_project_advisor_requests: 'คำขอที่ปรึกษา', company_evaluations: 'ผลประเมิน', internship_daily_logs: 'บันทึกปฏิบัติงาน', internship_weeks: 'รายงานรายสัปดาห์', supervision_appointments: 'นัดนิเทศ', mentors: 'ข้อมูลพี่เลี้ยง', google_identities: 'บัญชี Google ที่เชื่อมไว้', coop_topic_documents: 'เอกสารโครงการ', coop_topic_exams: 'ข้อมูลสอบหัวข้อ' };
      for (const item of plan.blockers) root.append(node('p', item.kind === 'relationship' && item.table ? `${dependencyNames[item.table] || 'ข้อมูลเชื่อมโยงที่ต้องเก็บรักษา'} ${item.count} รายการ — ไม่ลบหรือถอดความเป็นเจ้าของ` : item.message, 'admin-pending'));
      root.append(node('p', 'ประวัติ Audit และข้อมูลเพิกถอน Session จะคงอยู่ ข้อมูลบุคลากรและหน่วยงานที่เกี่ยวข้องไม่ถูกลบ', 'admin-muted'));
      root.append(node('p', 'ลบถาวรได้เฉพาะบัญชีที่ไม่มีความสัมพันธ์ ประวัติ เอกสาร หรือไฟล์ที่ต้องเก็บ ไม่มี Cascade และไม่ลบไฟล์บน Storage', 'admin-muted'));
      if (identity.actor_type === 'teacher') root.append(node('p', 'อาจารย์ต้องปิดใช้งานก่อนลบ และไม่ใช่บัญชี Head/Admin ระบบตรวจข้อมูลล่าสุดก่อนลบทันทีโดย Super Admin', 'admin-muted'));
      if (!plan.allowed) { root.append(node('p', 'ปฏิเสธการลบถาวร — เก็บข้อมูลผูกพันทั้งหมดไว้ ใช้การระงับบัญชีเพื่อหยุดการเข้าสู่ระบบ', 'admin-pending')); if (current.data.active && has('accounts.status')) { const disable = node('button', 'ระงับบัญชีแทนการลบ', 'admin-button secondary'); disable.type = 'button'; disable.addEventListener('click', () => { if (selected() === current) get('adminToggleAccount').click(); }); root.append(disable); } return; }
      const button = node('button', 'ดำเนินการลบถาวร...', 'admin-button danger'); button.type = 'button'; root.append(button);
      button.addEventListener('click', () => beginEdit('ลบบัญชีถาวร', `${identity.first_name} ${identity.last_name} · ${plan.confirm_identifier} · ${names[identity.role]} บัญชีจะถูกลบและใช้ Login ไม่ได้ ไม่สามารถย้อนกลับจากหน้านี้ ระบบจะตรวจความสัมพันธ์ใหม่ใน Transaction`, [{ key: 'confirm_identifier', label: `พิมพ์ ${plan.confirm_identifier} ให้ตรงเพื่อยืนยันบัญชีที่จะลบ`, required: true, max: 254 }], (password, values) => request(`/accounts/${current.data.actor_type}/${current.data.id}`, { method: 'DELETE', version: plan.version, body: { password, confirmed: true, confirm_identifier: values.confirm_identifier } }), { lifecycleIntent: 'delete' }));
    } catch (error) { if (ticket === deletionSerial) { root.replaceChildren(node('p', 'ตรวจผลกระทบไม่สำเร็จ ไม่สามารถลบได้ กรุณาลองใหม่', 'admin-pending')); throw error; } }
  }));
  get('adminRoleSearch').addEventListener('submit', event => { event.preventDefault(); rolePage = 1; run(loadRoles); });
  get('adminRolePrevious').addEventListener('click', () => { if (rolePage > 1) rolePage--; run(loadRoles); });
  get('adminRoleNext').addEventListener('click', () => { rolePage++; run(loadRoles); });
  return { controls, invalidate, reset, loadRoles, permissionEditor, cancelReads: () => { ++roleSerial; } };
}
