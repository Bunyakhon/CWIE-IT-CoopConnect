import { createCoopAdvisingApi } from '../api/coopAdvising.api.js';
import { workspaceUi } from './coopWorkspaceUi.js';
import { showConfirmModal, showToast, setButtonLoading } from '../ui/feedback.js';
import { adminRequest } from '../api/superAdmin.api.js';
import '../styles/coop_advising.css';

const types = { class_advisor: 'ที่ปรึกษาประจำชั้น', project_advisor: 'ที่ปรึกษาโครงงาน', supervisor: 'อาจารย์นิเทศ' };
const states = { pending: 'รออาจารย์ตอบรับ', confirmed: 'ตอบรับแล้ว', rejected: 'ปฏิเสธแล้ว', superseded: 'เปลี่ยนการมอบหมายแล้ว', cancelled: 'ยกเลิกแล้ว', active: 'ใช้งานอยู่' };
const actions = { accept: 'ตอบรับและยืนยัน', reject: 'ปฏิเสธ', 'student-confirm': 'ยืนยันที่ปรึกษาโครงงาน', update: 'แก้ไขคำขอ', reassign: 'เปลี่ยนอาจารย์', cancel: 'ยกเลิกการมอบหมาย', withdraw: 'ถอนคำขอ', delete: 'ลบตามวงจรข้อมูล', confirm: 'ยืนยันการดูแล' };
const events = { create: 'สร้างคำขอ', 'student-confirm': 'ยืนยันที่ปรึกษาโครงงาน', 'class-advisor': 'เปลี่ยนที่ปรึกษาประจำชั้น', 'legacy-cancel': 'ยุติการมอบหมายเดิม', 'chairman-create': 'กำหนดประธานสหกิจศึกษา', ...actions };
const roleTitles = { student: 'อาจารย์ที่ปรึกษาของฉัน', teacher: 'จัดการที่ปรึกษาและนักศึกษา', department_head: 'ค้นหาและจัดสรรอาจารย์', chairman: 'จัดสรรที่ปรึกษาโครงงาน', super_admin: 'จัดการที่ปรึกษาและการมอบหมาย' };
const person = row => row ? [row.academic_title, row.first_name, row.last_name].filter(Boolean).join(' ') : '';
const date = value => value ? new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok' }).format(new Date(value)) : 'ไม่ระบุ';
const mounted = new WeakMap();
export const canLeaveCoopAdvising = root => !root || !mounted.has(root) || mounted.get(root).canLeave();

export function mountCoopAdvisingWorkspace({ root, role, document = root?.ownerDocument, api = createCoopAdvisingApi(role) } = {}) {
  if (!root || root.dataset.advisingMounted) return null;
  root.dataset.advisingMounted = 'true'; root.classList.add('coop-workspace', 'week5-workspace');
  const ui = workspaceUi(document), { node, button, grid } = ui;
  let context = null, active = false, ticket = 0, detailTicket = 0, session = null, writing = false, disposed = false;
  let tab = 'students', page = 1, selected = null, selectedSource = null, optionsRequest = null;
  const controller = new AbortController(), signal = controller.signal;
  const readOnly = role === 'department_head' && root.dataset.advisingReadOnly === 'true';
  const header = node('div', undefined, 'week5-heading'), heading = node('h1', role === 'department_head' ? (readOnly ? 'ค้นหานักศึกษาสหกิจ' : 'จัดสรรอาจารย์') : roleTitles[role]); heading.tabIndex = -1;
  const intro = node('div'); intro.append(node('p', 'CWIE-IT CoopConnect · การดูแลนักศึกษา', 'week5-eyebrow'), heading,
    node('p', role === 'chairman' ? 'จัดสรรเฉพาะสาขาและภาคการศึกษาที่ได้รับมอบหมาย โดยรออาจารย์ตอบรับก่อนเริ่มดูแล' : 'แยกที่ปรึกษาประจำชั้น ที่ปรึกษาโครงงาน และอาจารย์นิเทศ พร้อมติดตามการตอบรับ', 'week5-muted'));
  header.append(intro);
  const message = node('p', '', 'week5-message'); message.setAttribute('role', 'status'); message.tabIndex = -1;
  const metrics = node('div', undefined, 'week5-metrics'); metrics.setAttribute('aria-label', 'สรุปการดูแลนักศึกษาในขอบเขตที่ได้รับสิทธิ์');
  const summaryHelp = node('p', 'ตัวเลขสรุปอิงสาขาและภาคการศึกษา ไม่เปลี่ยนตามข้อความค้นหา ประเภทการดูแล หรือสถานะคำขอ', 'week5-muted week5-summary-help');
  const nav = node('div', undefined, 'week5-tabs'); nav.setAttribute('role', 'group'); nav.setAttribute('aria-label', 'รายการที่ต้องการดู');
  const filter = node('form', undefined, 'week5-toolbar'); filter.setAttribute('role', 'search');
  const search = ui.field(filter, 'search', 'ค้นหานักศึกษา', undefined); search.placeholder = 'ชื่อ นามสกุล หรือรหัสนักศึกษา';
  if (role === 'department_head' || role === 'teacher' || role === 'chairman') search.maxLength = 100;
  const period = ui.field(filter, 'academic_period_id', 'ปีการศึกษา / ภาคเรียน', [['', 'ทุกปี / ภาคเรียน']]);
  const program = ui.field(filter, 'program', 'สาขา', [['', 'ทุกสาขา']]);
  const kind = ui.field(filter, 'assignment_type', 'ประเภทการดูแล', [['', 'ทุกประเภท'], ['project_advisor', types.project_advisor], ['supervisor', types.supervisor]]);
  const status = ui.field(filter, 'status', 'สถานะคำขอ', [['', 'ทุกสถานะ'], ...Object.entries(states).filter(([key]) => key !== 'active')]);
  const view = ui.field(filter, 'view', 'กลุ่มนักศึกษา', [['', 'ทั้งหมดในขอบเขต'], ['available', 'ยังไม่มีอาจารย์ประเภทที่เลือก'], ['care', 'นักศึกษาในความดูแลของฉัน']]);
  if (role === 'chairman') { view.value = 'available'; view.closest('label').hidden = true; kind.value = 'project_advisor'; kind.closest('label').hidden = true; }
  if (role !== 'teacher') view.querySelector('option[value="care"]').remove();
  const submit = button('ค้นหา', null, true); submit.type = 'submit'; const reset = button('ล้างตัวกรอง', () => { filter.reset(); if (role === 'chairman') { view.value = 'available'; kind.value = 'project_advisor'; } updateFilterHelp(); page = 1; load(); });
  const filterHelp = node('p', '', 'week5-muted week5-filter-help');
  const filterActions = node('div', undefined, 'week5-row-actions'); filterActions.append(submit, reset);
  filter.append(filterHelp, filterActions);
  const tools = node('div', undefined, 'week5-tools'), list = node('div'), pager = node('div', undefined, 'week5-pager');
  const detail = node('section', undefined, 'week5-detail'); detail.hidden = true; detail.setAttribute('aria-label', 'รายละเอียดนักศึกษา');
  const detailHeader = node('div', undefined, 'week5-heading'), detailTitle = node('h2'); detailTitle.tabIndex = -1;
  const close = button('ปิดรายละเอียด', () => { const source = selectedSource; clearDetail(); (source?.isConnected ? source : heading).focus(); }); detailHeader.append(detailTitle, close);
  const detailBody = node('div'); detail.append(detailHeader, detailBody);
  root.append(header, message, summaryHelp, metrics, ...(readOnly ? [] : [nav]), filter, tools, list, pager, detail);
  const modal = ui.modal(heading); modal.panel.classList.add('week5-workspace');
  const historyViews = new WeakMap();
  let cancelConfirm = null;

  function say(text, error = false) { message.dataset.error = String(error); message.setAttribute('role', error ? 'alert' : 'status'); message.textContent = text; }
  function live(value) { return !disposed && api.getToken() === value && value === session; }
  function clearDetail() {
    ++detailTicket; selected = selectedSource = null; detail.hidden = true; detailBody.replaceChildren();
  }
  function clearScopedFilters() {
    filter.reset(); page = 1; tab = 'students';
    delete filter.dataset.period; delete filter.dataset.program;
    const clearOptions = (control, label) => { const empty = node('option', label); empty.value = ''; control.replaceChildren(empty); };
    clearOptions(period, 'กำลังตรวจสอบภาคการศึกษา');
    clearOptions(program, 'กำลังตรวจสอบสาขา');
    if (role === 'chairman') { view.value = 'available'; kind.value = 'project_advisor'; }
  }
  function badge(value) { const b = node('span', states[value] || value || 'ไม่ระบุ', 'week5-badge'); b.dataset.status = value || ''; return b; }
  function tabs() {
    const entries = readOnly ? [['students', 'รายชื่อนักศึกษา']] : role === 'student' ? [['students', 'ที่ปรึกษาของฉัน'], ['requests', 'คำขอและการยืนยัน']] : [['students', 'รายชื่อนักศึกษา'], ['requests', 'คำขอและการยืนยัน']];
    if (!readOnly && context?.capabilities.chairmen) entries.push(['chairmen', 'ประธานสหกิจศึกษา']);
    nav.hidden = readOnly;
    if (role === 'super_admin' && context?.capabilities.audit) entries.push(['audit', 'ประวัติ Admin']);
    if (!entries.some(([key]) => key === tab)) { tab = 'students'; page = 1; clearDetail(); }
    const existing = [...nav.children];
    if (existing.length !== entries.length || entries.some(([key], i) => existing[i]?.dataset.view !== key)) {
      const focusedView = nav.contains(document.activeElement) ? document.activeElement.dataset.view : null;
      const controls = entries.map(([key, label]) => {
        const control = button(label, () => { if (writing) return; tab = key; page = 1; clearDetail(); tabs(); load(); });
        control.dataset.view = key; return control;
      });
      nav.replaceChildren(...controls);
      if (focusedView) (controls.find(control => control.dataset.view === focusedView) || controls.find(control => control.dataset.view === tab))?.focus();
    }
    for (const control of nav.children) control.setAttribute('aria-pressed', String(control.dataset.view === tab));
    search.closest('label').hidden = ['chairmen', 'audit'].includes(tab) || role === 'student';
    status.closest('label').hidden = ['chairmen', 'audit'].includes(tab);
    view.closest('label').hidden = role !== 'teacher' || tab !== 'students';
    filter.hidden = tab === 'audit';
    updateFilterHelp();
  }
  function updateFilterHelp() {
    kind.closest('label').hidden = role === 'chairman' || !(tab === 'requests' || (tab === 'students' && view.value === 'available'));
    filterHelp.textContent = tab === 'students' ? 'สถานะคำขอค้นหานักศึกษาที่มีคำขอสถานะนั้น โดยไม่จำกัดประเภทหรือภาคเรียนของคำขอ'
      : tab === 'requests' ? 'ประเภทการดูแลและสถานะใช้กรองคำขอในรายการนี้' : '';
    filterHelp.hidden = !filterHelp.textContent;
  }
  function params(extra = {}) {
    const values = { search: search.value.trim(), academic_period_id: period.value, program: program.value, assignment_type: kind.value, status: status.value, page, limit: 10 };
    if (role === 'chairman') values.chairman_only = 'true';
    if (tab === 'students') {
      if (view.value === 'available' || role === 'chairman') { values.unassigned = 'true'; values.assignment_type ||= 'project_advisor'; }
      if (view.value === 'care') values.teacher_id = context.actor.id;
    }
    if (tab === 'chairmen') { delete values.status; delete values.assignment_type; delete values.search; }
    return { ...values, ...extra };
  }
  function pagination(container, data, change) {
    const hadFocus = container.contains(document.activeElement);
    const rows = data.rows || [];
    ui.pager(container, { items: rows, pagination: { page: data.page || 1, pageSize: data.limit || 10, totalItems: data.total ?? data.count ?? 0, totalPages: Math.max(1, Math.ceil((data.total ?? data.count ?? 0) / (data.limit || 10))) } }, change);
    if (hadFocus) {
      container.firstElementChild.tabIndex = -1;
      container.firstElementChild.focus();
    }
  }
  function clearPager() {
    if (pager.contains(document.activeElement)) message.focus();
    pager.replaceChildren();
  }
  async function boot(force = false) {
    const token = api.getToken();
    if (optionsRequest && optionsRequest.token === token) return optionsRequest.promise;
    if (context && !force && live(session)) return context;
    const request = { token };
    optionsRequest = request;
    request.promise = api.request('/options', { signal }).then(data => {
      if (!active || !live(token) || optionsRequest !== request) return null;
      context = data;
      const add = (control, value, text) => { const o = node('option', text); o.value = value; control.append(o); };
      const previousPeriod = period.value, previousProgram = program.value;
      const grants = role === 'chairman' ? (data.chairman_assignments ?? []) : null;
      const periods = grants ? data.periods.filter(p => grants.some(g => g.academic_period_id === p.id)) : data.periods;
      const programs = grants ? data.programs.filter(p => grants.some(g => g.program === p)) : data.programs;
      period.replaceChildren(); program.replaceChildren();
      add(period, '', grants ? 'ทุกภาคเรียนที่ได้รับมอบหมาย' : 'ทุกปี / ภาคเรียน'); for (const p of periods) add(period, p.id, `${p.academic_year} / ${p.semester}`);
      add(program, '', grants ? 'ทุกสาขาที่ได้รับมอบหมาย' : 'ทุกสาขา'); for (const p of programs) add(program, p, p);
      period.value = grants && !periods.some(p => p.id === previousPeriod) ? '' : previousPeriod;
      program.value = grants && !programs.includes(previousProgram) ? '' : previousProgram;
      tabs(); root.dispatchEvent(new CustomEvent('coop-advising:context', { bubbles: true, detail: data }));
      return data;
    }).finally(() => { if (optionsRequest === request) optionsRequest = null; });
    return request.promise;
  }
  async function load(force = false, { keepDetail = false, keepPager = false } = {}) {
    if (disposed || writing || !active) return;
    const current = ++ticket; const token = api.getToken();
    say('กำลังโหลดข้อมูล…');
    if (!keepDetail && tab === 'students') {
      clearDetail(); if (!keepPager) clearPager();
    }
    if (session !== token) {
      if (session) clearScopedFilters();
      context = optionsRequest = null; metrics.replaceChildren(); nav.replaceChildren(); tools.replaceChildren(); clearPager(); clearDetail();
    }
    session = token;
    list.setAttribute('aria-busy', 'true'); list.replaceChildren(node('p', 'กำลังโหลดข้อมูลล่าสุด…', 'week5-state'));
    try {
      await boot(force); if (current !== ticket || !live(token) || !context) return;
      const values = params(), summaryValues = { academic_period_id: values.academic_period_id, program: values.program, ...(role === 'chairman' ? { chairman_only: 'true' } : {}) };
      const path = tab === 'audit' ? null : '/' + tab;
      const results = await Promise.allSettled([api.request('/summary' + api.query(summaryValues), { signal }), tab === 'audit' ? adminRequest('/audit?' + new URLSearchParams({ action: 'week5', page, limit: 10 })) : api.request(path + api.query(values), { signal })]);
      if (current !== ticket || !live(token)) return;
      metrics.replaceChildren();
      if (results[0].status === 'fulfilled') for (const [key, label, icon] of [['students', 'นักศึกษาในขอบเขต', 'users'], ['project_advisors', 'มีที่ปรึกษาโครงงาน', 'user-check'], ['supervisors', 'มีอาจารย์นิเทศ', 'chalkboard-user'], ['pending', 'คำขอรอตอบรับ', 'clock'], ['unassigned', 'ยังไม่มีที่ปรึกษาโครงงาน', 'user-plus'], ['awaiting_student', 'รอนักศึกษายืนยัน', 'clipboard-check']]) {
        const card = node('div', undefined, 'week5-metric'), i = node('i'); i.className = `fa-solid fa-${icon}`; i.setAttribute('aria-hidden', 'true'); card.append(i, node('span', label), node('strong', String(results[0].value[key]))); metrics.append(card);
      }
      else { metrics.append(node('p', 'ยังโหลดข้อมูลสรุปไม่ได้', 'week5-muted')); }
      if (results[1].status === 'rejected') throw results[1].reason;
      tools.replaceChildren(); list.replaceChildren();
      if (tab === 'chairmen') tools.append(button('กำหนดประธานสหกิจศึกษา', event => editChairman(null, event.currentTarget), true));
      const data = results[1].value;
      if (tab === 'audit') renderAudit(data);
      else if (tab === 'students') renderStudents(data);
      else if (tab === 'requests') renderRequests(data.rows, list);
      else renderChairmen(data);
      pagination(pager, data, next => { page = next; load(false, { keepPager: true }); });
      say(results[0].status === 'rejected' ? 'โหลดรายการแล้ว แต่ข้อมูลสรุปยังไม่พร้อม' : tab === 'audit' ? 'ประวัติ Week 5 จาก Admin Audit ทุกขอบเขตตามสิทธิ์ audit.read' : `โหลดข้อมูลล่าสุดแล้ว · หน้า ${data.page || 1}`);
      if (role === 'student' && tab === 'students') await openStudent(context.actor.id, heading, false);
      return current === ticket && live(token) && results[0].status === 'fulfilled';
    } catch (error) {
      if (current !== ticket || !live(token)) return;
      say('ยังโหลดข้อมูลไม่ได้ ระบบจะตรวจอีกครั้งเมื่อกลับมาเปิดหน้านี้', true);
      if ([401, 403].includes(error.status)) {
        if (nav.contains(document.activeElement)) message.focus();
        context = null; clearScopedFilters(); clearDetail(); metrics.replaceChildren(); nav.replaceChildren();
      }
      list.replaceChildren(node('p', error.data?.code === 'WEEK5_ACTIVATION_REQUIRED' ? 'บริการที่ปรึกษาและการมอบหมายยังไม่พร้อม กรุณาติดต่อผู้ดูแลระบบ' : error.status === 403 ? 'บัญชีนี้ยังไม่มีสิทธิ์ Week 5 หรือสิทธิ์เปลี่ยนแล้ว กรุณาตรวจสอบกับผู้ดูแล' : error.message || 'โหลดข้อมูลไม่สำเร็จ', 'week5-state'));
      clearPager(); tools.replaceChildren();
      return false;
    } finally { if (current === ticket && live(token)) list.setAttribute('aria-busy', 'false'); }
  }
  function renderStudents(data) {
    if (role === 'student') return;
    if (!data.rows.length) { list.append(node('p', 'ไม่พบนักศึกษาตามตัวกรองในขอบเขตที่ได้รับสิทธิ์', 'week5-state')); return; }
    ui.table(list, ['นักศึกษา', 'สาขา', 'ที่ปรึกษาประจำชั้น', 'ที่ปรึกษาโครงงาน', 'อาจารย์นิเทศ', 'จัดการ'], data.rows.map(row => {
      const name = node('div'); name.append(node('strong', `${row.first_name} ${row.last_name}`), node('small', row.student_id, 'week5-muted'));
      return [name, row.major || 'ไม่ระบุ', row.class_advisor_name || 'ยังไม่กำหนด', row.project_advisor_name || 'ยังไม่กำหนด', row.supervisor_name || 'ยังไม่กำหนด', button('รายละเอียด', event => openStudent(row.id, event.currentTarget))];
    }), 'รายชื่อนักศึกษาและอาจารย์ทั้งสามประเภท');
  }
  function renderRequests(rows, container, owner = null) {
    if (!rows?.length) { container.append(node('p', 'ยังไม่มีคำขอในรายการนี้', 'week5-state')); return; }
    ui.table(container, ['นักศึกษา / ประเภท', 'อาจารย์', 'สถานะ', 'การยืนยันนักศึกษา', 'ดำเนินการ'], rows.map(row => {
      const title = node('div'); title.append(node('strong', row.student_name || (owner ? `${owner.first_name} ${owner.last_name}` : row.student_code || row.student_id)), node('small', types[row.assignment_type], 'week5-muted'));
      const academicPeriod = context.periods.find(p => p.id === row.academic_period_id);
      title.append(node('small', academicPeriod ? `ปี ${academicPeriod.academic_year} / ภาค ${academicPeriod.semester}` : 'ข้อมูลเดิมไม่ระบุภาคการศึกษา', 'week5-muted'));
      const a = node('div', undefined, 'week5-row-actions'); requestButtons(row, a);
      const teacher = row.teacher_name || person(selected?.teachers?.find(t => t.id === row.requested_advisor_teacher_id)) || row.requested_advisor_teacher_id;
      return [title, teacher, badge(row.status), row.assignment_type === 'project_advisor' ? row.student_confirmed_at ? row.student_confirmed_by_admin_id ? 'ผู้ดูแลบันทึกการยืนยัน' : 'นักศึกษายืนยันแล้ว' : 'ยังไม่ยืนยัน' : '—', a];
    }), 'คำขอและสถานะการตอบรับ');
  }
  function requestButtons(row, container) {
    for (const action of readOnly ? [] : ['accept', 'reject', 'student-confirm', 'update', 'reassign', 'withdraw', 'cancel', 'delete']) {
      if (!row.actions?.[action] || (action === 'reassign' && row.actions.update)) continue;
      const b = button(actions[action], async event => {
        const source = event.currentTarget;
        if (['update', 'reassign'].includes(action)) {
          if (writing || modal.isOpen) return;
          const token = api.getToken(); b.disabled = true;
          try { const data = await api.request('/requests/' + encodeURIComponent(row.id), { signal }); if (live(token) && !modal.isOpen) editRequest(data, action, source); }
          catch (error) { showToast(error.message, 'error'); }
          finally { b.disabled = false; }
        } else requestAction(row, action, source);
      }, ['accept', 'student-confirm'].includes(action));
      if (['reject', 'cancel', 'delete', 'withdraw'].includes(action)) b.classList.add('week5-action-warning'); container.append(b);
    }
    container.append(button('ประวัติ', event => historyDialog('/requests/' + encodeURIComponent(row.id) + '/history', 'ประวัติคำขอ', event.currentTarget)));
  }
  async function openStudent(id, source, focus = true) {
    if (!active || !live(session)) return false;
    if (role === 'chairman' && !period.value) { say('กรุณาเลือกภาคการศึกษาที่ได้รับมอบหมายก่อนเปิดรายละเอียดหรือจัดสรร', true); period.focus(); return; }
    const current = ++detailTicket, token = session;
    const isSelected = () => active && live(token) && current === detailTicket && !detail.hidden;
    selected = null; selectedSource = source; detail.hidden = false; detailTitle.textContent = 'กำลังโหลดรายละเอียด…'; detailBody.replaceChildren();
    try {
      const values = params(); delete values.status; delete values.teacher_id;
      const data = await api.request('/students/' + encodeURIComponent(id) + api.query(values), { signal });
      if (!isSelected()) return false;
      if (data.student?.id !== id) throw Error('ข้อมูลไม่ตรงกับนักศึกษาที่เลือก กรุณาลองใหม่');
      selected = data; detailTitle.textContent = `${data.student.student_id} · ${data.student.first_name} ${data.student.last_name}`;
      grid(detailBody, [['สาขา', data.student.major], ['หัวข้อโครงการ', data.project?.topic]]);
      const cards = node('div', undefined, 'week5-advisors');
      for (const [type, field] of [['class_advisor', 'advisor_teacher_id'], ['project_advisor', 'coop_advisor_teacher_id'], ['supervisor', 'supervisor_teacher_id']]) {
        const card = node('article', undefined, 'week5-advisor'), teacher = data.teachers.find(t => t.id === data.student[field]), req = data.requests.find(r => r.assignment_type === type);
        card.append(node('p', types[type], 'week5-eyebrow'), node('strong', teacher ? person(teacher) : 'ยังไม่กำหนด'), node('p', teacher?.department || '—', 'week5-muted'));
        if (req) card.append(badge(req.status), node('p', req.confirmed_by_admin_id ? 'ผู้ดูแลบันทึกการตอบรับ' : req.confirmed_at ? 'มีหลักฐานการตอบรับในระบบ' : 'เสนอ: ' + (person(data.teachers.find(t => t.id === req.requested_advisor_teacher_id)) || req.requested_advisor_teacher_id), 'week5-muted'));
        else if (teacher && type !== 'class_advisor') card.append(node('p', 'ข้อมูลการมอบหมายเดิม · ยังไม่มีหลักฐานตอบรับในวงจรคำขอ', 'week5-muted'));
        const controls = node('div', undefined, 'week5-row-actions');
        if (readOnly) { cards.append(card); continue; }
        if (type === 'class_advisor') {
          if (data.capabilities.class_advisor) { controls.append(button(teacher ? 'เปลี่ยนที่ปรึกษา' : 'เลือกที่ปรึกษา', event => editClassAdvisor(data, false, event.currentTarget), true)); if (teacher) controls.append(button('ถอดที่ปรึกษา', event => editClassAdvisor(data, true, event.currentTarget))); }
          else if (data.capabilities.class_advisor_reason) card.append(node('p', data.capabilities.class_advisor_reason, 'week5-muted'));
        } else {
          if (data.capabilities.create[type] && (role !== 'chairman' || type === 'project_advisor')) controls.append(button(role === 'teacher' ? 'เลือกรับนักศึกษา' : 'ส่งคำขอ / จัดสรร', event => editRequest(null, 'create', event.currentTarget, type), true));
          if (data.capabilities.legacy[type]) { controls.append(button('เปลี่ยนอาจารย์เดิม', event => editLegacy(data, type, false, event.currentTarget))); controls.append(button('ยกเลิกการมอบหมายเดิม', event => editLegacy(data, type, true, event.currentTarget))); }
        }
        card.append(controls); cards.append(card);
      }
      detailBody.append(cards);
      const requestRoot = node('section'); requestRoot.append(node('h3', 'คำขอปัจจุบันและการยืนยัน')); renderRequests(data.requests, requestRoot, data.student); detailBody.append(requestRoot);
      const historyRoot = node('section', undefined, 'week5-history'); historyRoot.append(node('h3', 'ประวัติการดูแลและการมอบหมาย'));
      detailBody.append(historyRoot);
      const historyLoaded = await loadHistory('/students/' + encodeURIComponent(id) + '/history', historyRoot, 1, current);
      if (isSelected() && focus) detailTitle.focus({ preventScroll: true });
      return isSelected() && historyLoaded;
    } catch (error) {
      if (isSelected()) { selected = null; detailTitle.textContent = 'ยังเปิดรายละเอียดไม่ได้'; detailBody.replaceChildren(node('p', error.message, 'week5-state')); }
      return false;
    }
  }
  function form(title, source) {
    if (readOnly || writing) return null;
    openModal(title, source); modal.message.textContent = '';
    const form = node('form', undefined, 'week5-form'), fields = node('fieldset'); form.append(fields); modal.body.append(form);
    const submit = button('ตรวจสอบและยืนยัน', null, true); submit.type = 'submit'; form.append(submit);
    const cancel = button('ยกเลิก', () => modal.close()); modal.footer.append(cancel);
    form.addEventListener('input', () => { modal.dirty = true; }); form.addEventListener('change', () => { modal.dirty = true; });
    return { form, fields, submit, cancel };
  }
  function openModal(title, source, history = false) {
    modal.panel.classList.toggle('week5-modal-history', history);
    modal.open(title, source);
  }
  function requestContext(editor, row, owner, type) {
    const student = row?.student_name || (owner?.first_name ? `${owner.first_name} ${owner.last_name}` : row?.student_code || row?.student_id);
    const p = context.periods.find(item => item.id === row?.academic_period_id);
    editor.reviewDetails = [['นักศึกษา', student], ['ประเภทการดูแล', types[type]], ...(row ? [['ภาคการศึกษาเดิม', p ? `${p.academic_year} / ${p.semester}` : 'ไม่ระบุ'], ['สถานะคำขอ', states[row.status]]] : [])];
    grid(editor.fields, editor.reviewDetails);
  }
  function selectField(fields, name, title, choices, value = '') {
    const input = ui.field(fields, name, title, [['', 'กรุณาเลือก'], ...choices]); input.required = true; input.value = value; return input;
  }
  function periodField(fields, value) { return selectField(fields, 'academic_period_id', 'ภาคการศึกษาของการมอบหมาย', context.periods.map(p => [p.id, `${p.academic_year} / ${p.semester}`]), value); }
  function reasonField(fields, required = true) { const label = node('label', required ? 'เหตุผล' : 'เหตุผล (ถ้ามี)'), input = node('textarea'); input.name = 'reason'; input.rows = 3; input.maxLength = 2000; input.required = required; label.append(input); fields.append(label); return input; }
  function teacherPicker(fields, owner, periodInput, current = null) {
    const section = node('section', undefined, 'week5-teacher-picker'), searchRow = node('div', undefined, 'week5-picker-search');
    const input = ui.field(searchRow, 'teacher_search', 'ค้นหาอาจารย์', undefined); input.placeholder = 'ชื่อ / นามสกุล';
    if (role === 'department_head' || role === 'chairman') input.maxLength = 100;
    const searchButton = button('ค้นหาอาจารย์', () => fetchTeachers(1)); searchRow.append(searchButton);
    const select = selectField(section, 'teacher_id', 'เลือกอาจารย์จากทะเบียนจริง', current ? [[current.id, person(current)]] : [], current?.id || '');
    const status = node('p', '', 'week5-muted'), paging = node('div', undefined, 'week5-pager'); status.setAttribute('role', 'status'); section.prepend(searchRow); section.append(status, paging); fields.append(section);
    let requestId = 0; const known = new Map(current ? [[current.id, current]] : []);
    async function fetchTeachers(page) {
      const currentRequest = ++requestId, token = api.getToken(); searchButton.disabled = true; status.textContent = 'กำลังค้นหารายชื่อ…';
      try {
        const data = await api.request('/teachers' + api.query({ student_id: owner?.id, academic_period_id: periodInput?.value, teacher_id: role === 'teacher' ? context.actor.id : undefined, search: input.value.trim(), page, limit: 10 }), { signal });
        if (currentRequest !== requestId || !live(token) || !modal.isOpen || !modal.body.contains(select)) return;
        const selected = select.value; for (const row of data.rows) known.set(row.id, row);
        select.replaceChildren(node('option', 'กรุณาเลือก')); select.firstElementChild.value = '';
        for (const row of [...new Map([...(known.has(selected) ? [[selected, known.get(selected)]] : []), ...data.rows.map(row => [row.id, row])]).values()]) { const o = node('option', person(row) + (row.department ? ' · ' + row.department : '')); o.value = row.id; select.append(o); }
        select.value = selected; status.textContent = data.total ? `พบ ${data.total} รายการ` : 'ไม่พบอาจารย์ที่พร้อมรับการมอบหมายในขอบเขตนี้';
        pagination(paging, data, fetchTeachers);
      } catch (error) { if (currentRequest === requestId && modal.body.contains(select)) status.textContent = error.message; }
      finally { if (currentRequest === requestId) searchButton.disabled = false; }
    }
    input.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); fetchTeachers(1); } });
    periodInput?.addEventListener('change', () => { select.value = ''; known.clear(); fetchTeachers(1); });
    fetchTeachers(1); return select;
  }
  function bindSave(editor, path, method, payload, explanation) {
    if (readOnly) return;
    const token = session;
    const editorIsCurrent = () => active && live(token) && modal.body.contains(editor.form);
    editor.form.addEventListener('submit', event => {
      event.preventDefault(); if (!editorIsCurrent() || writing || cancelConfirm || editor.form.dataset.stale || !editor.form.reportValidity()) return;
      const values = payload(); if (!values) return;
      let saved = false;
      const review = editor.reviewDetails ? [...editor.reviewDetails] : [];
      for (const [field, label] of [['teacher_id', 'อาจารย์ที่เลือก'], ['academic_period_id', 'ภาคการศึกษาที่เลือก']]) {
        const control = editor.form.elements.namedItem(field);
        if (editor.reviewDetails && control?.value) review.push([label, control.selectedOptions[0]?.textContent]);
      }
      const confirmation = [...review.filter(([, value]) => value).map(([label, value]) => `${label}: ${value}`), explanation].join('\n');
      cancelConfirm = showConfirmModal({ className: 'week5-confirm', title: modal.panel.querySelector('h2').textContent, message: confirmation, parentModal: modal.parent,
        variant: method === 'DELETE' ? 'danger' : /cancel|withdraw|reject/.test(path) ? 'warning' : 'primary', reasonLabel: '',
        returnFocus: editor.submit, onClose: () => {
          cancelConfirm = null;
          if (saved || !editorIsCurrent()) queueMicrotask(() => {
            if (!modal.body.contains(editor.form)) return;
            modal.dirty = false; modal.close();
          });
        },
        onConfirm: async () => {
          if (!editorIsCurrent() || writing) return;
          writing = true; modal.busy = true; editor.fields.disabled = true; editor.cancel.disabled = true; setButtonLoading(editor.submit, true);
          let successMessage;
          try {
            const result = await api.request(path, { method, body: values, signal });
            if (!editorIsCurrent()) return;
            modal.dirty = false;
            saved = true;
            successMessage = result?.deleted === true ? 'ลบรายการที่ไม่มีข้อมูลผูกพันแล้ว' : result?.retained === true ? 'ดำเนินการตามวงจรข้อมูลแล้ว โดยเก็บประวัติเดิมไว้' : 'บันทึกการดำเนินการแล้ว';
            root.dispatchEvent(new CustomEvent('coop-advising:changed', { bubbles: true }));
          } catch (error) {
            if (!editorIsCurrent()) return;
            const unavailable = error.data?.code === 'WEEK5_ACTIVATION_REQUIRED';
            const uncertain = !unavailable && (!error.status || error.status >= 500);
            const reviewRequired = error.status === 409 || unavailable || uncertain || [401, 403, 404].includes(error.status);
            modal.message.textContent = unavailable ? 'บริการที่ปรึกษาและการมอบหมายยังไม่พร้อม กรุณาติดต่อผู้ดูแลระบบ'
              : error.status === 409 ? 'ข้อมูลเปลี่ยนแล้ว ร่างนี้ยังอยู่ กรุณาปิดและตรวจสอบข้อมูลล่าสุดก่อนส่งอีกครั้ง'
              : uncertain ? 'ยังยืนยันผลการบันทึกไม่ได้ ร่างนี้ยังอยู่ กรุณาปิดและตรวจสอบข้อมูลล่าสุดก่อนลองอีกครั้ง' : error.message;
            if (reviewRequired) editor.form.dataset.stale = 'true';
            showToast(modal.message.textContent, 'error');
            const recordPath = path.match(/^\/(?:requests|chairmen)\/([^/]+)/)?.[0];
            if (error.status === 409 && recordPath) {
              let latest;
              try { latest = await api.request(recordPath, { signal }); } catch { /* Keep the same editor and original conflict. */ }
              if (editorIsCurrent()) {
                const matches = latest?.id && encodeURIComponent(latest.id) === recordPath.split('/').at(-1);
                modal.message.textContent += matches
                  ? ` · สถานะที่บันทึกล่าสุด: ${states[latest.status] || latest.status} · ฉบับ ${latest.version}`
                  : ' · ยังอ่านสถานะล่าสุดของรายการเดิมไม่ได้';
              }
            }
          } finally {
            writing = false;
            try {
              if (editorIsCurrent()) {
                const refreshed = await load(false, { keepDetail: true });
                const detailRefreshed = !editorIsCurrent() || !selected?.student?.id || detail.hidden || (role === 'student' && tab === 'students')
                  || await openStudent(selected.student.id, selectedSource, false);
                if (saved && editorIsCurrent()) {
                  if (refreshed && detailRefreshed) showToast(successMessage, 'success');
                  else {
                    const notice = `${successMessage} แต่ตรวจสอบข้อมูลล่าสุดได้ไม่ครบ`;
                    say(notice, true); showToast(notice, 'warning');
                  }
                }
              }
            } finally {
              if (modal.body.contains(editor.form)) {
                modal.busy = false; editor.fields.disabled = false; editor.cancel.disabled = false; setButtonLoading(editor.submit, false);
                if (!editorIsCurrent() || editor.form.dataset.stale) editor.submit.disabled = true;
              }
            }
          }
        } });
    });
  }
  function editRequest(row, action, source, type = row?.assignment_type) {
    const owner = row ? { id: row.student_id } : selected?.student; if (!owner) return;
    const chairProposal = role === 'chairman' && action === 'create';
    const periodId = row?.academic_period_id || period.value;
    if (chairProposal && (type !== 'project_advisor' || !context?.chairman_assignments?.some(grant =>
      grant.academic_period_id === periodId && grant.program === owner.major))) {
      say('กรุณาเลือกภาคการศึกษาที่ได้รับมอบหมายสำหรับสาขาของนักศึกษาก่อนจัดสรร', true);
      period.focus();
      return;
    }
    const editor = form(action === 'create' ? `${role === 'teacher' ? 'เลือกรับนักศึกษา' : 'ส่งคำขอ / จัดสรร'} · ${types[type]}` : actions[action], source); if (!editor) return;
    requestContext(editor, row, selected?.student?.id === owner.id ? selected.student : owner, type);
    const p = periodField(editor.fields, periodId);
    if (chairProposal) {
      p.disabled = true;
      editor.fields.append(node('p', 'ใช้ภาคการศึกษาที่ตรวจสอบแล้วจากรายชื่อนักศึกษา หากต้องการเปลี่ยน ให้กลับไปเลือกจากตัวกรอง', 'week5-muted'));
    }
    const current = row?.teacher || selected?.teachers.find(t => t.id === row?.requested_advisor_teacher_id);
    teacherPicker(editor.fields, owner, p, current);
    const reason = reasonField(editor.fields, action !== 'create');
    bindSave(editor, row ? '/requests/' + encodeURIComponent(row.id) + (action === 'reassign' ? '/reassign' : '') : '/requests', row && action === 'update' ? 'PATCH' : 'POST', () => ({
      teacher_id: editor.form.elements.teacher_id.value, academic_period_id: chairProposal ? periodId : p.value, ...(reason.value.trim() ? { reason: reason.value.trim() } : {}), ...(row ? { expected_version: row.version } : { student_id: owner.id, assignment_type: type }),
    }), 'การมอบหมายใหม่จะรออาจารย์ตอบรับก่อนเริ่มดูแล หากเป็นการเปลี่ยนอาจารย์ ระบบจะเก็บรายการและหลักฐานเดิมไว้');
  }
  function requestAction(row, action, source) {
    const editor = form(actions[action], source); if (!editor) return;
    requestContext(editor, row, selected?.student?.id === row.student_id ? selected.student : null, row.assignment_type);
    const teacher = ['อาจารย์', row.teacher_name || person(selected?.teachers?.find(t => t.id === row.requested_advisor_teacher_id)) || row.requested_advisor_teacher_id];
    grid(editor.fields, [teacher]); editor.reviewDetails.push(teacher);
    const reason = ['reject', 'cancel', 'withdraw', 'delete'].includes(action) ? reasonField(editor.fields) : null;
    bindSave(editor, '/requests/' + encodeURIComponent(row.id) + (action === 'delete' ? '' : '/' + action), action === 'delete' ? 'DELETE' : 'POST', () => ({ expected_version: row.version, ...(reason ? { reason: reason.value.trim() } : {}) }),
      action === 'delete' ? 'ลบจริงได้เฉพาะรายการที่ไม่มีหลักฐานหรือข้อมูลผูกพัน หากมีประวัติจะยกเลิกหรือเก็บรายการตาม lifecycle โดยไม่ลบประวัติ' : ['cancel', 'withdraw', 'reject'].includes(action) ? 'การดำเนินการนี้มีผลกับสถานะการดูแล แต่ไม่ลบข้อมูลคำร้อง เอกสาร หรือหลักฐานเดิม' : context.actor.role === 'super_admin' ? 'ระบบจะบันทึกว่าผู้ดูแลเป็นผู้ดำเนินการ ไม่ถือว่าเป็นหลักฐานที่ Student/Teacher ยืนยันด้วยตนเอง' : 'ตรวจสอบอาจารย์และประเภทการดูแลก่อนยืนยัน ระบบจะบันทึกผู้ดำเนินการจริง');
  }
  function editClassAdvisor(data, remove, source) {
    const editor = form(remove ? 'ถอดที่ปรึกษาประจำชั้น' : 'จัดการที่ปรึกษาประจำชั้น', source); if (!editor) return;
    if (!remove) teacherPicker(editor.fields, data.student, null, data.teachers.find(t => t.id === data.student.advisor_teacher_id));
    const reason = reasonField(editor.fields);
    bindSave(editor, '/students/' + encodeURIComponent(data.student.id) + '/class-advisor', remove ? 'DELETE' : 'PATCH', () => ({ expected_teacher_id: data.student.advisor_teacher_id || null, ...(!remove ? { teacher_id: editor.form.elements.teacher_id.value } : {}), reason: reason.value.trim() }), 'Class Advisor ใช้พิจารณาคำร้อง S05/T16/H06 ระบบจะปฏิเสธการเปลี่ยนเมื่อมีคำร้องหรือการมอบหมายที่ต้องรักษาขอบเขตเดิม');
  }
  function editLegacy(data, type, cancel, source) {
    const editor = form(cancel ? 'ยกเลิกการมอบหมายเดิม' : 'เปลี่ยนการมอบหมายเดิม', source); if (!editor) return;
    const p = cancel ? null : periodField(editor.fields, period.value);
    if (!cancel) teacherPicker(editor.fields, data.student, p);
    const reason = reasonField(editor.fields);
    bindSave(editor, `/students/${encodeURIComponent(data.student.id)}/assignments/${type}/${cancel ? 'cancel' : 'reassign'}`, 'POST', () => ({ expected_teacher_id: data.student[type === 'supervisor' ? 'supervisor_teacher_id' : 'coop_advisor_teacher_id'], reason: reason.value.trim(), ...(!cancel ? { teacher_id: editor.form.elements.teacher_id.value, academic_period_id: p.value } : {}) }), 'ข้อมูลเดิมมีเพียงการผูกอาจารย์ ไม่มีคำขอ active ระบบจะเก็บประวัติที่มีจริง และจะไม่สร้างหลักฐานตอบรับย้อนหลัง');
  }
  async function loadHistory(path, container, page = 1, current = detailTicket) {
    if (!active || current !== detailTicket || !container.isConnected || !live(session)) return false;
    const token = session;
    let view = historyViews.get(container);
    if (!view) {
      const status = node('p', '', 'week5-muted'), contents = node('div');
      status.setAttribute('role', 'status'); status.tabIndex = -1;
      if (!container.querySelector('h3')) container.append(node('h3', 'ประวัติการดำเนินการ'));
      container.append(status, contents);
      view = { status, contents, generation: 0, displayedPage: null,
        query: { ...(path.startsWith('/students/') ? params() : {}), academic_period_id: period.value } };
      historyViews.set(container, view);
    }
    const generation = ++view.generation;
    const isCurrent = () => active && live(token) && current === detailTicket && container.isConnected && generation === view.generation;
    view.status.textContent = `กำลังโหลดประวัติหน้า ${page}…`;
    view.contents.setAttribute('aria-busy', 'true');
    try {
      const data = await api.request(path + api.query({ ...view.query, page, limit: 10 }), { signal });
      if (!isCurrent()) return false;
      const timeline = node('ol', undefined, 'week5-timeline');
      for (const row of data.rows) {
        const item = node('li'); item.append(node('strong', events[row.action] || row.action), node('time', date(row.createdAt || row.created_at)), node('p', row.reason || 'ไม่ได้ระบุเหตุผล'));
        const actor = row.actor_admin_id ? 'Super Admin · ' + row.actor_admin_id : row.actor_teacher_id ? 'อาจารย์ · ' + row.actor_teacher_id : 'นักศึกษา · ' + row.actor_student_id;
        const more = node('details'), title = node('summary', 'ผู้ดำเนินการและรายละเอียด'); more.append(title, node('p', actor, 'week5-muted'));
        if (row.snapshot?.assignment_type) more.append(node('p', types[row.snapshot.assignment_type])); if (row.snapshot?.status) more.append(badge(row.snapshot.status)); item.append(more); timeline.append(item);
      }
      const hadFocus = view.contents.contains(document.activeElement);
      view.contents.replaceChildren(data.rows.length ? timeline : node('p', 'ยังไม่มีประวัติการดำเนินการ', 'week5-muted'));
      const paging = node('div', undefined, 'week5-pager'); view.contents.append(paging);
      pagination(paging, { ...data, page, limit: 10 }, value => loadHistory(path, container, value, current));
      view.displayedPage = page; view.status.textContent = `แสดงประวัติหน้า ${page}`;
      if (hadFocus) view.status.focus();
      return true;
    } catch (error) {
      if (!isCurrent()) return false;
      const clearContents = [401, 403, 404].includes(error.status);
      const hadFocus = clearContents && view.contents.contains(document.activeElement);
      if (clearContents) { view.contents.replaceChildren(); view.displayedPage = null; }
      view.status.textContent = `โหลดประวัติหน้า ${page} ไม่สำเร็จ${view.displayedPage !== null ? ` · ยังแสดงข้อมูลเดิมหน้า ${view.displayedPage}` : ''}`;
      if (hadFocus) view.status.focus();
      return false;
    } finally {
      if (isCurrent()) view.contents.setAttribute('aria-busy', 'false');
    }
  }
  function historyDialog(path, title, source) { if (writing) return; openModal(title, source, true); const container = node('div'); modal.body.append(container); loadHistory(path, container); }
  function renderChairmen(data) {
    const rows = data.rows; if (!rows.length) { list.append(node('p', 'ยังไม่มีการมอบหมายประธานในตัวกรองนี้', 'week5-state')); return; }
    ui.table(list, ['ประธาน', 'ขอบเขต', 'สถานะ', 'จัดการ'], rows.map(row => {
      const p = context.periods.find(p => p.id === row.academic_period_id), controls = node('div', undefined, 'week5-row-actions');
      controls.append(button('รายละเอียด', async event => {
        const source = event.currentTarget, token = api.getToken(); if (writing || modal.isOpen) return;
        try { const data = await api.request('/chairmen/' + encodeURIComponent(row.id), { signal });
          if (!live(token) || modal.isOpen) return;
          openModal('รายละเอียดประธานสหกิจศึกษา', source); grid(modal.body, [['อาจารย์', person(row.teacher) || data.teacher_id], ['ภาควิชา', data.department], ['สาขา', data.program], ['ภาคเรียน', p ? `${p.academic_year}/${p.semester}` : data.academic_period_id], ['สถานะ', states[data.status]], ['เหตุผลยกเลิก', data.cancellation_reason], ['สร้าง', date(data.createdAt)], ['แก้ไข', date(data.updatedAt)]]);
        } catch (error) { showToast(error.message, 'error'); }
      }));
      if (row.status === 'active') { controls.append(button('แก้ไข / เปลี่ยนการมอบหมาย', event => editChairman(row, event.currentTarget))); controls.append(button('ยกเลิก', event => endChairman(row, 'cancel', event.currentTarget))); controls.append(button('ลบตามวงจรข้อมูล', event => endChairman(row, 'delete', event.currentTarget))); }
      controls.append(button('ประวัติ', event => historyDialog('/chairmen/' + encodeURIComponent(row.id) + '/history', 'ประวัติการมอบหมายประธาน', event.currentTarget)));
      return [person(row.teacher) || row.teacher_id, `${row.department} · ${row.program} · ${p ? `${p.academic_year}/${p.semester}` : 'ไม่ระบุภาคเรียน'}`, badge(row.status), controls];
    }), 'ประธานสหกิจศึกษาแยกตามขอบเขต');
  }
  function editChairman(row, source) {
    const editor = form(row ? 'เปลี่ยนการมอบหมายประธาน' : 'กำหนดประธานสหกิจศึกษา', source); if (!editor) return;
    const department = ui.field(editor.fields, 'department', 'ภาควิชา'); department.type = 'text'; department.maxLength = 255; department.required = true; department.value = row?.department || context.actor.department || ''; if (context.actor.role === 'department_head') department.readOnly = true;
    const program = selectField(editor.fields, 'program', 'สาขา', context.programs.map(p => [p, p]), row?.program || '');
    const p = periodField(editor.fields, row?.academic_period_id || period.value);
    teacherPicker(editor.fields, null, p, row?.teacher);
    const reason = reasonField(editor.fields);
    bindSave(editor, '/chairmen' + (row ? '/' + encodeURIComponent(row.id) : ''), row ? 'PATCH' : 'POST', () => ({ teacher_id: editor.form.elements.teacher_id.value, department: department.value.trim(), program: program.value, academic_period_id: p.value, reason: reason.value.trim(), ...(row ? { expected_version: row.version } : {}) }), 'ประธานจะได้รับสิทธิ์เฉพาะภาควิชา สาขา และภาคการศึกษาที่ระบุ การเปลี่ยนจะเก็บการมอบหมายเดิมไว้ ไม่เปิดสิทธิ์ให้ Teacher ทุกคน');
  }
  function endChairman(row, action, source) {
    const editor = form(action === 'delete' ? 'ลบการมอบหมายประธานตาม lifecycle' : 'ยกเลิกประธานสหกิจศึกษา', source); if (!editor) return;
    const reason = reasonField(editor.fields);
    bindSave(editor, '/chairmen/' + encodeURIComponent(row.id) + (action === 'cancel' ? '/cancel' : ''), action === 'delete' ? 'DELETE' : 'POST', () => ({ expected_version: row.version, reason: reason.value.trim() }), 'ยุติสิทธิ์สำหรับคำขอใหม่ในขอบเขตนี้ โดยคงประวัติและ assignment ที่มีอยู่ ไม่ลบข้อมูลนักศึกษาหรืออาจารย์');
  }
  function renderAudit(data) {
    if (!data.rows?.length) { list.append(node('p', 'ไม่มีประวัติ Admin ตามคำค้นนี้', 'week5-state')); return; }
    ui.table(list, ['วันที่', 'การดำเนินการ', 'ผู้ดำเนินการ', 'เป้าหมาย'], data.rows.map(row => [date(row.createdAt || row.created_at), row.action, row.actor_id, row.target_id]), 'ประวัติจาก Admin Audit API เดิม');
  }
  view.addEventListener('change', updateFilterHelp);
  filter.addEventListener('submit', event => { event.preventDefault(); if (writing) return; page = 1; filter.dataset.period = period.value; filter.dataset.program = program.value; load(); });
  if (role === 'department_head' || role === 'chairman') {
    for (const control of [period, program]) control.addEventListener('change', () => {
      if (writing || modal.isOpen) return;
      page = 1;
      load();
    });
  }
  function clear() {
    if (session && !live(session)) clearScopedFilters();
    ++ticket; context = optionsRequest = null; session = null; clearDetail();
    metrics.replaceChildren(); nav.replaceChildren(); list.replaceChildren(); tools.replaceChildren(); pager.replaceChildren(); say('');
    list.setAttribute('aria-busy', 'false');
    cancelConfirm?.(); modal.dirty = false; modal.busy = false; modal.parent.resume(); modal.close();
  }
  function setActive(value) { active = !!value; if (active) return load(true); ++ticket; optionsRequest = null; clearDetail(); }
  function dispose() { disposed = true; controller.abort(); clear(); modal.dispose(); }
  document.defaultView.addEventListener('pagehide', clear, { signal });
  const workspace = { setActive, load, dispose, clear,
    synchronize: () => { if (active && !writing && !modal.isOpen && detail.hidden && list.getAttribute('aria-busy') !== 'true') load(); },
    canLeave: () => !writing && !modal.isOpen, get context() { return context; } };
  mounted.set(root, workspace); return workspace;
}
