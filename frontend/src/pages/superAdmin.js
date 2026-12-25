import { adminRequest } from '../api/superAdmin.api.js';
import { readWithRecovery } from '../api/readWithRecovery.js';
import { revealNavigationItem } from '../ui/navigationScroll.js';
import { getRoleToken, getApplicationAdminToken, clearApplicationAdminSession } from '../auth/roleAuthStorage.js';
import { showToast, showConfirmModal } from '../ui/feedback.js';
import { createAdminView } from './superAdminView.js';
import { mountAdminManagement } from './superAdminManagement.js';
import { mountAdminWorkspaces } from './superAdminWorkspaces.js';
import { createAccountDirectory, accountFailure } from './superAdminDirectory.js';
import { mountAccountTabs } from './superAdminAccountTabs.js';
import { mountConsentDocuments } from './studentConsentDocuments.js';
import { mountCoopAdvisingWorkspace } from './coopAdvisingWorkspace.js';
import { mountAdminShell, readAdminRoute } from './superAdminShell.js';
import { mountFinalExams } from './coopFinalExams.js';

const roles = { student: 'นักศึกษา', teacher: 'อาจารย์', department_head: 'หัวหน้าภาควิชา', department_staff: 'เจ้าหน้าที่ภาควิชา', super_admin: 'Super Admin' };
const titles = { overview: 'ภาพรวมระบบ', accounts: 'จัดการบัญชีผู้ใช้งาน', permissions: 'บทบาทและสิทธิ์', data: 'จัดการข้อมูลระบบ', settings: 'ตั้งค่าระบบ', audit: 'ประวัติการดำเนินการ', self: 'บัญชีของฉัน', workspaces: 'พื้นที่ปฏิบัติงาน' };
titles.week5 = 'ที่ปรึกษาและการมอบหมาย';
const panelPermissions = { week5: 'week5.read', overview: 'overview.read', accounts: 'accounts.read', workspaces: 'accounts.read', settings: 'settings.write', audit: 'audit.read' };
const subtitles = { overview: 'ข้อมูลบัญชีและการดำเนินงานจากระบบปัจจุบัน', accounts: 'ค้นหา ตรวจสอบ และจัดการบัญชีตามสิทธิ์ที่ได้รับ', permissions: 'ตรวจสอบบทบาทและสิทธิ์ที่ระบบกำหนดให้บัญชีนี้', data: 'เข้าถึงข้อมูลและโมดูลสหกิจศึกษาตามขอบเขตเดิม', settings: 'ปรับค่าการใช้งานที่ระบบรองรับ', audit: 'ติดตามรายการเปลี่ยนแปลงที่บันทึกใน Central Audit', self: 'ข้อมูลบัญชีและความปลอดภัยของคุณ' };
const labels = { id: 'รหัสบัญชี', first_name: 'ชื่อ', last_name: 'นามสกุล', first_name_en: 'ชื่อภาษาอังกฤษ', last_name_en: 'นามสกุลภาษาอังกฤษ', email: 'อีเมล', academic_title: 'คำนำหน้าทางวิชาการ', position: 'ตำแหน่ง', department: 'ภาควิชา', major: 'สาขา', student_id: 'รหัสนักศึกษา', advisor_teacher_id: 'รหัสที่ปรึกษาชั้นเรียน', coop_advisor_teacher_id: 'รหัสที่ปรึกษาโครงการ / นิเทศ' };
export function mountSuperAdmin({ document, target = window, request = adminRequest, getToken = getApplicationAdminToken, clear = clearApplicationAdminSession, toast = showToast, confirm = showConfirmModal } = {}) {
  labels.year_level = 'ชั้นปี';
  const get = id => document.getElementById(id), editor = get('adminEditor');
  if (!editor) return;
  let token = getToken(), me = null, catalogue = null, selected = null, active = 'overview', page = 1, auditPage = 1, serial = 0, detailSerial = 0, bootSerial = 0, writing = false, editAction = null, closeConfirmation, topicManager = null;
  let loadingTicket = null, consentDocuments, consentRoot, finalManager;
  let navigationHash = target.location.hash || '#overview';
  function clearConsentDocuments() { consentDocuments?.dispose(); consentDocuments = null; consentRoot?.remove(); consentRoot = null; }
  const view = createAdminView(document);
  const week5 = mountCoopAdvisingWorkspace({ root: get('adminWeek5'), role: 'super_admin', document });
  const el = (tag, text, cls) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (cls) node.className = cls; return node; };
  const staffDashboard = el('a'); staffDashboard.href = '/src/department_staff/department_staff.html'; staffDashboard.hidden = true;
  staffDashboard.title = 'พื้นที่เจ้าหน้าที่'; staffDashboard.setAttribute('aria-label', 'พื้นที่เจ้าหน้าที่'); staffDashboard.dataset.adminStaffLink = '';
  staffDashboard.append(el('i', undefined, 'fa-solid fa-arrow-up-right-from-square'), el('span', 'พื้นที่เจ้าหน้าที่', 'admin-nav-label')); staffDashboard.firstChild.setAttribute('aria-hidden', 'true');
  get('adminNav').append(staffDashboard);
  const has = permission => (me?.data.effective_permissions || me?.data.permissions)?.includes(permission);
  const management = mountAdminManagement({ document, request, has, me: () => me, catalogue: () => catalogue, selected: () => selected, beginEdit, failure, tab: () => tabs.current, chooseTeacher: () => { tabs.select('teacher'); toast('เลือกอาจารย์เดิม แล้วเปิดรายละเอียดเพื่อมอบบทบาทผู้ดูแลตามสิทธิ์', 'info'); } });
  const directory = createAccountDirectory({ document, openAccount, tab: () => tabs.current, onClose: () => { ++detailSerial; clearConsentDocuments(); selected = null; management.invalidate(); management.controls(); } });
  const tabs = mountAccountTabs({ document, canChange: () => !writing && !editor.open, onChange: () => {
    page = 1; directory.close(); management.controls();
    if (active === 'accounts') { navigationHash = `#accounts/${tabs.current}`; target.history.replaceState(null, '', navigationHash); syncNavigation(); me ? load() : boot(); }
  } });
  const workspaces = mountAdminWorkspaces({ document, target, request, failure, has, getToken, onSelect: () => {
    navigationHash = target.location.hash; syncNavigation(); updateTitle();
  } });
  const canOpen = panel => !!me && (panel === 'workspaces'
    ? (has('accounts.read') && has('overview.read')) || has('companies.read') || has('coop-search.read') || ['IT', 'INE'].some(p => has(`coop-prerequisite-catalog.${p}.manage`))
    : (!panelPermissions[panel] || has(panelPermissions[panel])) && (panel !== 'data' || has('accounts.read') || has('overview.read') || has('topic-exams.manage') || has('final-exams.manage') || me.data.actor_type === 'teacher'));
  const shell = mountAdminShell({ document, target, getToken, canLeave: () => !writing && !editor.open && (active !== 'week5' || week5.canLeave()) && workspaces.canLeave() && finalManager?.canLeave() !== false });
  const { drawer, narrow } = shell;
  function syncNavigation() { shell.sync({ has, canOpen, authenticated: !!me, panel: active, tab: tabs.current, selection: workspaces.selection }); }
  function updateTitle() {
    const label = active === 'workspaces' ? workspaces.selection.title || titles.workspaces : titles[active];
    get('adminTitle').textContent = get('adminBreadcrumb').textContent = label;
    document.title = `${label} | CWIE-IT CoopConnect`;
  }
  function access() {
    management.controls(); workspaces.controls();
    syncNavigation();
    for (const node of document.querySelectorAll('[data-admin-requires]')) node.hidden = !has(node.dataset.adminRequires);
    get('adminCo09Section').hidden = !has('topic-exams.manage');
    if (!has('final-exams.manage') && finalManager) { finalManager.revoke(); finalManager = null; get('adminFinalExam').replaceChildren(); }
    if (me && !has('topic-exams.manage') && topicManager) { topicManager.revoke(); topicManager = null; get('co09Manager').replaceChildren(); delete get('co09Manager').dataset.co09Mounted; }
  }
  function resetPanel(current, message) {
    const targets = { overview: ['adminStats', 'adminDistribution', 'adminPending', 'adminRecent', 'adminQuickActions'], permissions: ['adminRoles', 'adminPermissionList'], data: ['adminDataModules'], settings: ['adminSettings'], self: ['adminSelf'] };
    for (const id of targets[current] || []) view.empty(id, message);
    if (current === 'overview') { get('adminUpdated').textContent = ''; get('adminStats').setAttribute('aria-busy', 'false'); }
    if (current === 'accounts') directory.message(message, '');
    if (current === 'audit') { view.tableMessage('adminAudit', message, 5); for (const id of ['adminAuditPrevious', 'adminAuditNext']) get(id).disabled = true; get('adminAuditPage').textContent = ''; }
  }
  function status(text, error = false) { get('adminStatus').textContent = text; get('adminStatus').setAttribute('role', error ? 'alert' : 'status'); }
  function wipe({ preserveTopic = false } = {}) {
    week5?.setActive(false); week5?.clear();
    directory.close(); directory.busy(false);
    loadingTicket = null;
    ++serial; ++detailSerial; ++bootSerial; me = catalogue = selected = null; editAction = null; writing = false;
    management.reset(); workspaces.reset();
    drawer(false);
    if (!preserveTopic) { topicManager?.revoke(); topicManager = null; get('co09Manager').replaceChildren(); delete get('co09Manager').dataset.co09Mounted; }
    get('adminEditorForm').reset(); get('adminEditorFields').replaceChildren(); editor.close(); closeConfirmation?.();
    delete document.body.dataset.adminLifecycleIntent;
    for (const id of ['adminStats', 'adminUsers', 'adminDetailBody', 'adminSelf', 'adminAudit', 'adminPermissionList', 'adminSettings', 'adminDistribution', 'adminPending', 'adminQuickActions', 'adminRecent', 'adminDataModules', 'adminRoles']) get(id).replaceChildren();
    get('adminAccountDetail').hidden = true; get('adminName').textContent = 'กรุณาเข้าสู่ระบบใหม่'; shell.clearAvatar(); shell.profileClose();
    get('adminTeacherDashboard').hidden = true; get('adminUpdated').textContent = ''; access();
  }
  function signedOut() { wipe(); clear(); target.location.replace('/login.html'); }
  function failure(error) {
    if (error.status === 401 || error.data?.code === 'ACCOUNT_UNAUTHORIZED') { signedOut(); return; }
    const info = accountFailure(error);
    status(`${info.title} · ${info.message}`, true);
  }
  function fields(data) {
    const dl = el('dl');
    for (const [key, label] of Object.entries(labels)) if (Object.hasOwn(data, key)) { const pair = el('div'); pair.append(el('dt', label), el('dd', data[key] || 'ยังไม่ระบุ')); dl.append(pair); }
    const role = el('div'), state = el('div'), actor = el('div'), membership = el('div'); role.append(el('dt', 'บทบาท'), el('dd', (roles[data.role] || roles[data.actor_type]) + (data.admin_enabled ? ' · Super Admin' : ''))); state.append(el('dt', 'สถานะ'), el('dd', data.active ? 'ใช้งานอยู่' : 'ปิดใช้งาน')); actor.append(el('dt', 'ประเภท Actor'), el('dd', roles[data.actor_type] || data.actor_type)); membership.append(el('dt', 'Admin Membership'), el('dd', data.actor_type === 'super_admin' ? 'บัญชีผู้ดูแลโดยตรง' : data.admin_grant_id ? data.admin_enabled ? 'เปิดใช้งานบนบัญชีอาจารย์เดิม' : 'ระงับสิทธิ์ผู้ดูแล' : 'ไม่มี Membership')); dl.append(role, state, actor, membership); return dl;
  }
  function paging(previous, next, text, result) { get(previous).disabled = result.page <= 1; get(next).disabled = result.page * result.limit >= result.total; get(text).textContent = `หน้า ${result.page} · ${result.total} บัญชี/รายการ`; }
  async function openAccount(type, id) {
    if (writing || active !== 'accounts') return;
    clearConsentDocuments();
    const ticket = ++detailSerial; selected = null; management.invalidate(); directory.detailLoading();
    const session = token;
    const currentDetail = () => ticket === detailSerial && active === 'accounts' && getToken() === session;
    try { const result = await readWithRecovery(() => request(`/accounts/${type}/${id}`), currentDetail); if (!currentDetail()) return; selected = result; directory.detailReady(result.data, fields(result.data), catalogue);
      get('adminEditAccount').hidden = !has('accounts.write'); get('adminToggleAccount').hidden = !has('accounts.status'); get('adminToggleAccount').textContent = result.data.active ? 'ปิดใช้งานบัญชี' : 'เปิดใช้งานบัญชี';
      const teacherRecovery = type === 'teacher' && !result.data.active;
      get('adminRecoverTeacher').hidden = !teacherRecovery || !has('accounts.read') || !has('accounts.status');
      get('adminRecoverTeacher').disabled = false;
      if (teacherRecovery) get('adminToggleAccount').hidden = true;
      get('adminToggleAccount').classList.toggle('lifecycle-warning', !!result.data.active);
      get('adminToggleAccount').classList.toggle('lifecycle-success', !result.data.active);
      get('adminEditPermissions').hidden = !(type === 'super_admin' || result.data.admin_grant_id) || !has('permissions.write');
      get('adminEditPermissions').disabled = !catalogue;
      get('adminEditPermissions').textContent = 'แก้ไขสิทธิ์ผู้ดูแล';
      get('adminEditPermissions').title = '';
      get('adminToggleMembership').hidden = !result.data.admin_grant_id || !has('accounts.status'); get('adminToggleMembership').textContent = result.data.admin_enabled ? 'ระงับสิทธิ์ผู้ดูแล' : 'เปิดสิทธิ์ผู้ดูแล';
      const own = result.data.actor_type === me.data.actor_type && result.data.id === me.data.id;
      if (own) { get('adminEditPermissions').hidden = get('adminToggleMembership').hidden = get('adminToggleAccount').hidden = get('adminRecoverTeacher').hidden = true; }
      if (type === 'student' && has('student-consent-documents.read')) {
        consentRoot = el('section'); get('adminAccountDetail').append(consentRoot);
        consentDocuments = mountConsentDocuments({ root: consentRoot, role: 'admin', studentId: id, parentModal: directory.modal,
          isLive: () => getToken() === token && ticket === detailSerial && active === 'accounts' && has('student-consent-documents.read') }); consentDocuments.load();
      }
      management.controls(); get('adminAccountNotice').textContent = type === 'student' ? 'แก้ไขเฉพาะชื่อไทยของบัญชีพร้อมเพิ่ม Profile Revision; ข้อมูล Profile อื่นคงใช้ owner workflow / Draft / If-Match เดิม' : 'ใช้บัญชีเดิม แยก Head flag และ Super Admin membership; ไม่ย้ายตัวตนข้าม Actor'; get('adminAccountDetail').focus();
    } catch (error) { if (currentDetail()) { directory.detailError(error); failure(error); } }
  }
  async function load() {
    directory.close();
    const ticket = ++serial, current = active; ++detailSerial; selected = null; get('adminAccountDetail').hidden = true; get('adminMain').setAttribute('aria-busy', 'true'); status('กำลังโหลดข้อมูล...');
    loadingTicket = ticket;
    const live = () => ticket === serial && getToken() === token;
    management.invalidate(); management.controls();
    resetPanel(current, 'กำลังโหลดข้อมูล...');
    directory.busy(false); if (current === 'accounts') directory.loading();
    try {
      if (!token || !me) throw Object.assign(Error('กรุณาเข้าสู่ระบบใหม่'), { status: 401 });
      if (!canOpen(current)) throw Object.assign(Error('บัญชีนี้ไม่มีสิทธิ์ใช้ส่วนนี้ กรุณาเลือกเมนูที่ได้รับสิทธิ์'), { status: 403 });
      if (current === 'overview') {
        get('adminStats').replaceChildren(); for (let index = 0; index < 4; index++) { const card = el('div', 'กำลังโหลด...', 'admin-card admin-skeleton'); card.setAttribute('aria-hidden', 'true'); get('adminStats').append(card); } get('adminStats').setAttribute('aria-busy', 'true');
        view.shortcuts(has, me.data.actor_type === 'teacher');
        // Optional audit failure must not remove the available summary.
        const results = await Promise.allSettled([request('/overview'), has('audit.read') ? request('/audit?limit=5') : Promise.resolve(null)]); if (!live()) return;
        const [summary, recent] = results;
        if (recent.status === 'fulfilled') { if (recent.value) view.recent(recent.value.rows); else view.empty('adminRecent', 'บัญชีนี้ไม่มีสิทธิ์ดูประวัติการดำเนินการ'); }
        else { if (recent.reason.status === 401) throw recent.reason; view.empty('adminRecent', recent.reason.status === 403 ? 'ไม่มีสิทธิ์ดูประวัติการดำเนินการ' : 'โหลดประวัติไม่ได้ กรุณาโหลดข้อมูลอีกครั้ง'); }
        if (summary.status === 'rejected') { for (const id of ['adminStats', 'adminDistribution', 'adminPending']) view.empty(id, summary.reason.status === 403 ? 'ไม่มีสิทธิ์ดูภาพรวม' : 'โหลดข้อมูลสรุปไม่ได้ กรุณาโหลดข้อมูลอีกครั้ง'); get('adminStats').setAttribute('aria-busy', 'false'); failure(summary.reason); return; }
        view.overview(summary.value, { canInspectRequests: !!has('accounts.read') && !!has('overview.read') });
        if (recent.status === 'rejected') { status('โหลดข้อมูลสรุปแล้ว แต่ประวัติยังไม่พร้อม กรุณาลองอีกครั้ง', true); return; }
      } else if (current === 'accounts') {
        const query = tabs.params(page);
        const result = await readWithRecovery(() => request('/accounts?' + query), live); if (!live()) return;
        directory.rows(result); page = result.page; paging('adminPrevious', 'adminNext', 'adminPage', result);
      } else if (current === 'permissions') {
        if (!catalogue) throw Object.assign(Error('Permission catalogue unavailable'), { status: 503 });
        view.permissions(catalogue, has);
        await management.loadRoles(); if (!live()) return;
      } else if (current === 'week5') {
        await week5?.setActive(true); if (live()) status(''); return;
      } else if (current === 'workspaces') {
        await workspaces.load(); if (!live()) return; syncNavigation(); updateTitle();
      } else if (current === 'data') {
        let summary = null, summaryError = null;
        if (has('overview.read')) { try { summary = await request('/overview'); } catch (error) { if (error.status === 401) throw error; summaryError = error; } }
        if (!live()) return; view.modules(has, me.data.actor_type === 'teacher', summary);
        if (has('final-exams.manage')) {
          finalManager ||= mountFinalExams({ document, root: get('adminFinalExam'), role: 'admin', onDenied: error => { if (error.status === 401) signedOut(); else failure(error); } });
          finalManager?.setActive(true);
        }
        if (has('topic-exams.manage') && !topicManager) { const { mountTopicExams } = await import('./coopTopicExams.js'); if (!live() || !has('topic-exams.manage')) return; topicManager = mountTopicExams({ document, container: get('co09Manager'), role: 'admin' }); }
        if (summaryError) { status('เปิดโมดูลที่มีสิทธิ์แล้ว แต่โหลดข้อมูลสรุปไม่ได้ กรุณาลองอีกครั้ง', true); return; }
      } else if (current === 'settings') {
        const result = await request('/settings'); if (!live()) return; get('adminSettings').replaceChildren();
        for (const setting of result) {
          const period = setting.type === 'academic_period', form = el('form'), label = el('label', setting.label), input = el(period ? 'select' : 'input');
          const choices = period ? [{ value: '', label: 'ปิดรับคำร้อง / ยังไม่กำหนด' }, ...(setting.options || [])] : [];
          if (period) {
            for (const item of choices) { const option = el('option', item.label); option.value = item.value; input.append(option); }
            const saved = setting.value?.academic_period_id || '';
            if (!choices.some(item => item.value === saved)) { const option = el('option', 'ภาคที่กำหนดไม่อยู่ในระบบ กรุณาเลือกใหม่'); option.value = saved; option.disabled = true; input.append(option); }
            input.value = saved;
          } else { input.type = 'number'; input.min = setting.min; input.max = setting.max; input.step = '1'; input.required = true; input.value = setting.value; }
          const note = el('p', period ? 'นักศึกษาใช้ภาคนี้โดยอัตโนมัติ ต้องมีชุดเกณฑ์รายปีที่ตรงกับหลักสูตร คำร้องที่ยื่นแล้วคงข้อมูลเดิม' : `ค่าเริ่มต้น ${setting.default} · ${setting.min}–${setting.max} · มีผลทันทีในการโหลดรายการครั้งถัดไป`, 'admin-muted');
          const button = el('button', 'เปลี่ยนการตั้งค่า', 'admin-button'); button.type = 'submit'; label.append(input); form.append(label, note, button);
          form.addEventListener('submit', event => {
            event.preventDefault(); const value = period ? { academic_period_id: input.value || null } : Number(input.value);
            if (period ? !choices.some(item => item.value === input.value) : !Number.isInteger(value) || value < setting.min || value > setting.max) { toast('ค่าการตั้งค่าไม่อยู่ในช่วงที่อนุญาต', 'error'); return; }
            const before = period ? choices.find(item => item.value === (setting.value?.academic_period_id || ''))?.label || 'ภาคเดิมไม่อยู่ในระบบ' : setting.value;
            const after = period ? input.selectedOptions[0].textContent : value;
            beginEdit('เปลี่ยนการตั้งค่า', `${setting.label}: ${before} → ${after}`, [], password => request('/settings/' + encodeURIComponent(setting.key), { method: 'PUT', version: '"' + setting.version + '"', body: { password, confirmed: true, value } }));
          }); get('adminSettings').append(form);
        }
      } else if (current === 'audit') {
        const result = await request('/audit?' + new URLSearchParams({ page: String(auditPage), action: get('adminAuditAction').value, target_type: get('adminAuditTarget').value })); if (!live()) return;
        view.audit(result); paging('adminAuditPrevious', 'adminAuditNext', 'adminAuditPage', result);
      } else if (current === 'self') { const result = await request('/me'); if (!live()) return; me = result; access(); get('adminSelf').replaceChildren(fields(result.data)); }
      if (live()) status(`อัปเดตล่าสุด ${new Intl.DateTimeFormat('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' }).format(new Date())} น.`);
    } catch (error) { if (live()) { if (current === 'accounts') directory.error(error); else resetPanel(current, error.status === 403 ? 'ไม่มีสิทธิ์เข้าถึงข้อมูลส่วนนี้' : 'โหลดข้อมูลไม่สำเร็จ กรุณาลองอีกครั้ง'); failure(error); } }
    finally { if (ticket === serial) { loadingTicket = null; directory.busy(false); get('adminMain').setAttribute('aria-busy', 'false'); } }
  }
  function navigate() {
    if (writing || editor.open || finalManager?.canLeave() === false) { target.history.replaceState(null, '', navigationHash); return; }
    if (active === 'week5' && !week5.canLeave()) { target.history.replaceState(null, '', navigationHash); return; }
    const previousPanel = active;
    if (previousPanel === 'workspaces' && !workspaces.canLeave()) { target.history.replaceState(null, '', navigationHash); return; }
    const route = readAdminRoute(target.location.hash);
    active = route.panel;
    if (active !== 'data') finalManager?.setActive(false);
    if (active === 'accounts' && route.tab && route.tab !== tabs.current) { tabs.select(route.tab, false); page = 1; }
    if (active === 'workspaces' && route.workspace) workspaces.select(route.workspace, route.resource, route.status);
    navigationHash = target.location.hash || '#overview';
    if (active !== 'week5') week5?.setActive(false);
    get('adminAccountCount').hidden = active !== 'accounts';
    if (previousPanel === 'workspaces' && active !== 'workspaces') workspaces.reset();
    if (previousPanel === 'permissions' && active !== 'permissions') management.cancelReads();
    for (const panel of document.querySelectorAll('[data-admin-panel]')) panel.hidden = panel.dataset.adminPanel !== active;
    management.controls();
    syncNavigation();
    revealNavigationItem(get('adminNav'), get('adminNav').querySelector('[aria-current="page"]'));
    updateTitle(); get('adminSubtitle').textContent = subtitles[active] || 'ข้อมูลและการทำงานตามสิทธิ์ที่ได้รับ';
    if (active !== 'workspaces') get('adminWorkspace').value = 'system';
    drawer(false); if (me) { get('adminMain').focus({ preventScroll: true }); return load(); }
    resetPanel(active, 'กำลังตรวจสอบสิทธิ์...');
  }
  function beginEdit(title, description, specs, action, { lifecycleIntent = '' } = {}) {
    if (writing) return; directory.close(); editAction = action; get('adminEditorForm').reset(); get('adminEditorFields').replaceChildren(); get('adminEditorError').textContent = ''; get('adminEditorTitle').textContent = title; get('adminEditorDescription').textContent = description;
    get('adminConfirmPasswordError').hidden = true; get('adminConfirmPassword').removeAttribute('aria-invalid');
    document.body.dataset.adminLifecycleIntent = lifecycleIntent;
    for (const spec of specs) {
      const label = el('label'), caption = el('span', spec.label, 'admin-field-caption'), input = el(spec.type === 'select' ? 'select' : 'input'); input.name = spec.key; input.required = !!spec.required;
      if (spec.type === 'select') { for (const [value, text] of spec.options) { const option = el('option', text); option.value = value; input.append(option); } if (spec.value) input.value = spec.value; }
      else { input.type = spec.type || 'text'; if (input.type === 'checkbox') input.checked = !!spec.value; else { input.value = spec.value || ''; input.maxLength = spec.max || 255; } if (input.type === 'password') { input.autocomplete = 'new-password'; input.minLength = 14; } }
      input.readOnly = !!spec.readOnly; input.disabled = !!spec.disabled; label.hidden = spec.type === 'hidden';
      input.id = `adminEditorField${get('adminEditorFields').childElementCount}`; label.htmlFor = input.id;
      const inline = el('small', undefined, 'admin-field-error'); inline.id = `${input.id}Error`; inline.hidden = true;
      input.setAttribute('aria-describedby', inline.id);
      input.addEventListener('invalid', () => { inline.textContent = input.validationMessage; inline.hidden = false; input.setAttribute('aria-invalid', 'true'); });
      input.addEventListener('input', () => { if (input.validity.valid) { inline.hidden = true; input.removeAttribute('aria-invalid'); if (get('adminEditorError').textContent === inline.textContent) get('adminEditorError').textContent = ''; inline.textContent = ''; } });
      label.classList.toggle('admin-field-wide', input.type === 'checkbox' || spec.readOnly || input.type === 'hidden');
      label.append(caption, input, inline); get('adminEditorFields').append(label);
    }
    editor.showModal();
  }
  function formValues() { return Object.fromEntries([...get('adminEditorFields').querySelectorAll('input,select')].map(input => [input.name, input.type === 'checkbox' ? input.checked : input.type === 'password' ? input.value : input.value.trim() || null])); }
  function fieldError(name, message) {
    const input = [...get('adminEditorFields').querySelectorAll('input,select')].find(field => field.name === name);
    get('adminEditorError').textContent = message;
    if (!input || input.disabled) return;
    const inline = get(`${input.id}Error`); inline.textContent = message; inline.hidden = false;
    input.setAttribute('aria-invalid', 'true'); input.focus();
  }
  async function refreshLifecycleSummary() {
    if (!has('overview.read')) return;
    const ticket = serial, sessionToken = getToken(), actor = me;
    const live = () => ticket === serial && sessionToken === getToken() && me === actor && has('overview.read');
    get('adminStats').setAttribute('aria-busy', 'true');
    try { const summary = await request('/overview'); if (live()) view.overview(summary, { canInspectRequests: !!has('accounts.read') && !!has('overview.read') }); }
    catch (error) {
      if (!live()) return;
      if (error.status === 401 || error.data?.code === 'ACCOUNT_UNAUTHORIZED') { failure(error); return; }
      for (const id of ['adminStats','adminDistribution','adminPending']) view.empty(id, 'เปลี่ยนสถานะบัญชีแล้ว แต่ยังโหลดข้อมูลสรุปล่าสุดไม่ได้ กรุณาเปิดภาพรวมอีกครั้ง');
    } finally { if (live()) get('adminStats').setAttribute('aria-busy', 'false'); }
  }
  get('adminEditorForm').addEventListener('submit', event => {
    event.preventDefault(); if (writing || !editAction) return;
    let password = get('adminConfirmPassword').value, accountsRefreshed = false, saved = false; const values = formValues(), action = editAction, lifecycleIntent = document.body.dataset.adminLifecycleIntent;
    const catalogSummary = Object.hasOwn(values, 'manage_IT') ? ' · ' + ['IT', 'INE'].map(p => `${p}: จัดการเกณฑ์ ${values[`manage_${p}`] ? 'เปิดสิทธิ์' : 'ปิดสิทธิ์'} / ดูผล ${values[`review_${p}`] ? 'เปิดสิทธิ์' : 'ปิดสิทธิ์'}`).join(' · ') : '';
    const description = get('adminEditorDescription').textContent + (values.actor_type ? ` บัญชีเป้าหมาย: ${roles[values.actor_type]} · ${values.first_name || ''} ${values.last_name || ''} · ${values.email || ''}${values.actor_type === 'student' && values.student_id_preview ? ` · รหัสนักศึกษา ${values.student_id_preview}` : ''}` : '') + catalogSummary;
    if (values.new_password !== undefined && values.new_password !== values.confirm_password) { fieldError('confirm_password', 'ยืนยันรหัสผ่านใหม่ไม่ตรงกัน'); return; }
    if (values.initial_password !== undefined && values.initial_password !== values.confirm_initial_password) { fieldError('confirm_initial_password', 'ยืนยันรหัสผ่านบัญชีใหม่ไม่ตรงกัน'); return; }
    if (values.actor_type === 'teacher' && values.initial_password) { fieldError('initial_password', 'อาจารย์ใช้กระบวนการรหัสเริ่มต้นเดิม กรุณาเว้นช่องรหัสบัญชีใหม่'); return; }
    if (values.actor_type && values.actor_type !== 'teacher' && !values.initial_password) { fieldError('initial_password', 'กรุณากำหนดรหัสผ่านบัญชีใหม่และยืนยันรหัสผ่าน'); return; }
    if (values.actor_type && values.actor_type !== 'student' && !values.department) { fieldError('department', 'กรุณาระบุภาควิชาของบัญชีบุคลากร'); return; }
    if (values.role === 'super_admin' && values.enabled && !values.target_password) { fieldError('target_password', 'กรุณายืนยันรหัสผ่านเจ้าของ Teacher ก่อนให้สิทธิ์ Super Admin'); return; }
    get('adminConfirmPassword').value = ''; writing = true; editor.close();
    closeConfirmation = confirm({ title: 'ยืนยันการเปลี่ยนแปลง', message: description + ' การดำเนินการนี้จะบันทึกประวัติ', variant: lifecycleIntent === 'delete' ? 'danger' : lifecycleIntent === 'activate' ? 'success' : 'primary', confirmLabel: lifecycleIntent === 'activate' ? 'เปิดใช้งานบัญชี' : lifecycleIntent === 'deactivate' ? 'ปิดใช้งานบัญชี' : 'ยืนยัน', returnFocus: () => editor.open ? get('adminConfirmPassword') : active === 'accounts' ? get('adminAccountTabs').querySelector('[aria-selected="true"]') : get('adminMain'), onClose: () => {
      password = ''; for (const key of Object.keys(values)) values[key] = null; writing = false; closeConfirmation = null;
      if (!saved && me && getToken() === token && editAction === action) { editor.showModal(); return; }
      get('adminEditorForm').reset(); get('adminEditorFields').replaceChildren(); editAction = null;
      delete document.body.dataset.adminLifecycleIntent; if (me && !accountsRefreshed) navigate();
    }, onConfirm: async () => {
      if (getToken() !== token) { password = ''; signedOut(); return; }
      try { const result = await action(password, values); saved = true; toast('บันทึกการเปลี่ยนแปลงแล้ว', 'success'); if (result?.sign_in_required) { password = ''; signedOut(); return; } if (active === 'accounts') { if (result?.data?.id === me?.data.id && result.data.actor_type === me.data.actor_type) { me = result; shell.identity(result.data, token); } await load(); accountsRefreshed = true; if (lifecycleIntent) await refreshLifecycleSummary(); } else await boot(); }
      catch (error) { if (error.status === 401 || error.data?.code === 'ACCOUNT_UNAUTHORIZED') { password = ''; signedOut(); return; } if (error.status === 409) toast(lifecycleIntent ? error.message || 'ข้อมูลเปลี่ยนแล้ว กรุณาโหลดและตรวจสอบใหม่' : 'ข้อมูลเปลี่ยนแล้ว กรุณาโหลดและตรวจสอบใหม่', 'warning'); throw error; }
    } });
  });
  get('adminConfirmPassword').addEventListener('invalid', () => { get('adminConfirmPasswordError').textContent = get('adminConfirmPassword').validationMessage; get('adminConfirmPasswordError').hidden = false; get('adminConfirmPassword').setAttribute('aria-invalid', 'true'); });
  get('adminConfirmPassword').addEventListener('input', () => { if (get('adminConfirmPassword').validity.valid) { get('adminConfirmPasswordError').hidden = true; get('adminConfirmPassword').removeAttribute('aria-invalid'); } });
  get('adminEditorCancel').addEventListener('click', () => editor.close()); editor.addEventListener('close', () => { if (writing || editor.open) return; get('adminEditorForm').reset(); get('adminEditorFields').replaceChildren(); editAction = null; delete document.body.dataset.adminLifecycleIntent; if (active === 'accounts') get('adminAccountTabs').querySelector('[aria-selected="true"]')?.focus({ preventScroll: true }); });
  get('adminEditAccount').addEventListener('click', () => {
    if (!selected) return; const current = selected, data = current.data;
    const keys = data.actor_type === 'teacher' ? ['first_name', 'last_name', 'first_name_en', 'last_name_en', 'academic_title', 'position'] : data.actor_type === 'department_staff' ? ['first_name', 'last_name', 'first_name_en', 'last_name_en', 'position'] : ['first_name', 'last_name'];
    beginEdit('แก้ไขข้อมูลบัญชี', `เปลี่ยนข้อมูลพื้นฐานของ ${data.email || data.id}`, keys.map(key => ({ key, label: labels[key], value: data[key], required: ['first_name', 'last_name'].includes(key), max: ['first_name', 'last_name'].includes(key) && data.actor_type !== 'teacher' ? 100 : 255 })), (password, changes) => request(`/accounts/${data.actor_type}/${data.id}`, { method: 'PATCH', version: current.version, body: { password, confirmed: true, changes } }));
  });
  get('adminToggleAccount').addEventListener('click', () => { if (!selected || writing) return; const current = selected, data = current.data;
    if (data.actor_type === 'teacher' && !data.active) { get('adminRecoverTeacher').click(); return; }
    const description = data.actor_type === 'teacher' ? `${data.active ? 'ปิด' : 'เปิด'}ใช้งานบัญชี ${[data.first_name,data.last_name].filter(Boolean).join(' ')} · ${data.email || data.id} · Session เดิมจะใช้ต่อไม่ได้` : `${data.active ? 'ปิด' : 'เปิด'}ใช้งาน ${data.email || data.id} · Session เดิมจะใช้ต่อไม่ได้`;
    beginEdit('เปลี่ยนสถานะบัญชี', description, [], password => request(`/accounts/${data.actor_type}/${data.id}/status`, { method: 'POST', version: current.version, body: { password, confirmed: true, enabled: !data.active } }), { lifecycleIntent: data.active ? 'deactivate' : 'activate' }); });
  get('adminRecoverTeacher').addEventListener('click', async () => {
    if (writing || !selected || selected.data.actor_type !== 'teacher' || selected.data.active || !has('accounts.read') || !has('accounts.status')) return;
    const current = selected, ticket = detailSerial, sessionToken = getToken(), button = get('adminRecoverTeacher');
    if (button.disabled) return;
    button.disabled = true; get('adminAccountNotice').textContent = 'กำลังตรวจสถานะบัญชีก่อนเปิดใช้งาน...';
    const live = () => getToken() === sessionToken && sessionToken === token && selected === current && ticket === detailSerial && active === 'accounts' && !writing;
    try {
      const response = await request(`/accounts/teacher/${current.data.id}/recovery`); if (!live()) return;
      const plan = response.data;
      if (typeof response.version !== 'string' || plan?.teacher?.id !== current.data.id || typeof plan.recovery_available !== 'boolean' || typeof plan.review_required !== 'boolean' || !plan.control || !plan.history) throw Error('ยังยืนยันสถานะบัญชีไม่ได้ กรุณาโหลดรายละเอียดใหม่');
      if (!plan.recovery_available) { get('adminAccountNotice').textContent = plan.recovery_reason; return; }
      const teacher = plan.teacher, central = plan.history.latest_central_status, staff = plan.history.latest_staff_lifecycle;
      const origins = { central_hold: 'พบประวัติระงับส่วนกลางล่าสุด', disabled_origin_unknown: 'Control ปิดอยู่ แต่ยังยืนยันผู้สั่งไม่ได้', missing_control: 'ไม่มี Control record ต้องอนุมัติสร้างพร้อมกู้คืน', control_enabled: 'Central Control อนุญาต แต่ Actor Status ยังปิด' };
      const controlLabel = plan.control.present ? plan.control.enabled ? 'อนุญาต' : 'ปิด' : 'ไม่มีข้อมูล';
      const description = `เปิดบัญชี ${[teacher.first_name,teacher.last_name].filter(Boolean).join(' ')} · ${teacher.email} · ภาควิชา ${teacher.department}\n${plan.review_required ? `${origins[plan.origin] || 'ต้องตรวจสอบสถานะ'} ตรวจประวัติและยืนยันเฉพาะบัญชีนี้ ไม่ถือว่าการไม่มี Audit คือ Staff สั่งปิด\n` : ''}ไม่เปลี่ยนรหัสผ่าน บทบาท หรือภาควิชา และ Session เดิมต้องใช้ต่อไม่ได้`;
      const specs = [
        { key: 'target_name', label: 'ชื่อบัญชีเป้าหมาย', value: [teacher.first_name,teacher.last_name].filter(Boolean).join(' '), readOnly: true },
        { key: 'target_email', label: 'อีเมลบัญชีเป้าหมาย', value: teacher.email, readOnly: true },
        { key: 'target_role', label: 'บทบาทบัญชีเป้าหมาย', value: roles[teacher.role] || roles[teacher.actor_type] || teacher.actor_type, readOnly: true },
        { key: 'protected_flags', label: 'ขอบเขตการกู้คืน', value: 'อาจารย์ทั่วไป ไม่ใช่ Head และไม่มี Admin Membership', readOnly: true },
        { key: 'expected_department', label: 'ภาควิชาที่ตรวจสอบ', value: teacher.department, readOnly: true },
        { key: 'native_status', label: 'Teacher.status', value: plan.native_status, readOnly: true },
        { key: 'control_state', label: 'Central Control', value: controlLabel, readOnly: true },
        { key: 'control_version', label: 'Control Version', value: plan.control.present ? String(plan.control.version) : 'ไม่มีข้อมูล', readOnly: true },
      ];
      if (plan.review_required) specs.push(
        { key: 'central_history', label: 'ประวัติ Central Status ล่าสุด', value: central ? `${central.at} · ${central.after === true ? 'เปิด' : central.after === false ? 'ปิด' : 'ไม่ทราบสถานะ'}` : 'ไม่พบหลักฐาน ห้ามสรุปผู้สั่ง', readOnly: true },
        { key: 'staff_history', label: 'ประวัติ Staff Lifecycle ล่าสุด', value: staff ? `${staff.at} · ${staff.action}` : 'ไม่พบหลักฐาน', readOnly: true },
        { key: 'reviewed', label: 'ตรวจบัญชี บทบาท และประวัติแล้ว อนุมัติเปิดเฉพาะบัญชีนี้', type: 'checkbox', required: true });
      if (plan.requires_hold_release) specs.push({ key: 'release_control_hold', label: 'อนุมัติปลด Control ที่ปิดอยู่สำหรับบัญชีนี้โดยสิทธิ์ Super Admin', type: 'checkbox', required: true });
      beginEdit('เปิดใช้งานบัญชีอาจารย์', description, specs, (password, values) => request(`/accounts/teacher/${teacher.id}/status`, {
        method: 'POST', version: response.version, body: { password, confirmed: true, enabled: true, reviewed: values.reviewed === true,
          expected_department: values.expected_department, release_control_hold: values.release_control_hold === true },
      }), { lifecycleIntent: 'activate' });
    } catch (error) { if (live()) { get('adminAccountNotice').textContent = error.message || 'ยังตรวจสถานะบัญชีไม่ได้ กรุณาโหลดใหม่'; if (error.status === 401 || error.data?.code === 'ACCOUNT_UNAUTHORIZED') failure(error); } }
    finally { if (live()) button.disabled = false; }
  });
  get('adminEditPermissions').addEventListener('click', () => {
    const current = selected;
    if (!catalogue || !current || !(current.data.actor_type === 'super_admin' || current.data.admin_grant_id)) return;
    const baseline = catalogue.staff_baseline || [];
    const entries = Object.entries(catalogue.permissions);
    beginEdit('แก้ไขสิทธิ์ Super Admin', 'สิทธิ์งานเจ้าหน้าที่เป็นสิทธิ์พื้นฐานตามบทบาท เปลี่ยนเฉพาะสิทธิ์บริหารระบบตามนโยบายเดิม',
      entries.map(([key,label]) => ({ key, label: label + (baseline.includes(key) ? ' · สิทธิ์พื้นฐานตามบทบาท' : ''), type:'checkbox',
        disabled: baseline.includes(key), value: baseline.includes(key) || current.data.permissions.includes(key) })),
      (password,values) => request(`/accounts/${current.data.actor_type}/${current.data.id}/permissions`, { method:'PUT', version:current.version,
        body:{password,confirmed:true,permissions:[...current.data.permissions.filter(key => baseline.includes(key)), ...Object.keys(values).filter(key => values[key] && !baseline.includes(key))]} }));
  });
  get('adminToggleMembership').addEventListener('click', () => { if (!selected?.data.admin_grant_id) return; const current = selected; beginEdit('เปลี่ยนสิทธิ์ผู้ดูแล', `${current.data.admin_enabled ? 'ระงับ' : 'เปิด'}สิทธิ์ Super Admin ของ ${current.data.email} โดยคง Teacher identity เดิม`, [], password => request(`/memberships/teacher/${current.data.id}/status`, { method: 'POST', version: current.version, body: { password, confirmed: true, enabled: !current.data.admin_enabled } })); });
  get('adminChangePassword').addEventListener('click', () => { if (!me) return; const current = me; beginEdit('เปลี่ยนรหัสผ่านของฉัน', 'ใช้รหัสผ่านเฉพาะบัญชีอย่างน้อย 14 ตัวอักษร เปลี่ยนแล้วต้องเข้าสู่ระบบใหม่', [{ key: 'new_password', label: 'รหัสผ่านใหม่', type: 'password', required: true, max: 72 }, { key: 'confirm_password', label: 'ยืนยันรหัสผ่านใหม่', type: 'password', required: true, max: 72 }], (password, values) => request('/me/password', { method: 'POST', version: current.version, body: { password, confirmed: true, new_password: values.new_password } })); });
  get('adminSearch').addEventListener('submit', event => { event.preventDefault(); if (writing) return; page = 1; me && catalogue ? load() : boot(); });
  get('adminSearchReset').addEventListener('click', () => { if (writing) return; get('adminSearch').reset(); page = 1; me && catalogue ? load() : boot(); });
  for (const id of ['adminRole', 'adminMajor', 'adminYear', 'adminDepartment', 'adminPosition', 'adminActive']) get(id).addEventListener('change', () => { if (writing || active !== 'accounts') return; page = 1; me && catalogue ? load() : boot(); });
  get('adminAuditSearch').addEventListener('submit', event => { event.preventDefault(); auditPage = 1; load(); });
  get('adminAuditReset').addEventListener('click', () => { get('adminAuditSearch').reset(); auditPage = 1; load(); });
  get('adminPrevious').addEventListener('click', () => { if (page > 1) { page--; load(); } }); get('adminNext').addEventListener('click', () => { page++; load(); });
  get('adminAuditPrevious').addEventListener('click', () => { if (auditPage > 1) { auditPage--; load(); } }); get('adminAuditNext').addEventListener('click', () => { auditPage++; load(); });
  get('adminLogout').addEventListener('click', () => { if (writing) return; shell.profileClose(); confirm({ title: 'ออกจากระบบผู้ดูแล', message: 'ออกจากระบบและเพิกถอน Admin Session ทั้งหมดของบัญชีนี้', returnFocus: get('adminProfileToggle'), onConfirm: async () => { try { await request('/logout', { method: 'POST', body: {} }); signedOut(); } catch (error) { if (error.status === 401 || error.data?.code === 'ACCOUNT_UNAUTHORIZED') signedOut(); else throw Error('ยังเพิกถอน Session ไม่สำเร็จ กรุณาลองใหม่'); } } }); });
  get('adminSidebarLogout').addEventListener('click', () => { drawer(false); get('adminLogout').click(); });
  get('adminWorkspace').addEventListener('change', () => { if (narrow()) { drawer(false); get('adminMain').focus({ preventScroll: true }); } });
  get('adminNav').addEventListener('click', event => {
    const link = event.target.closest('a[href]');
    if (link?.getAttribute('href') === target.location.hash) { event.preventDefault(); navigate(); }
  });
  get('adminDataModules').addEventListener('click', event => {
    const link = event.target.closest('[data-admin-account-role]'); if (link) { const role = link.dataset.adminAccountRole; tabs.select(['teacher', 'project_advisor', 'department_head'].includes(role) ? 'teacher' : ['student', 'department_staff', 'super_admin'].includes(role) ? role : 'all', false); if (!get('adminRole').disabled) get('adminRole').value = role; page = 1; }
    if (event.target.closest('[data-admin-co09-link]')) { event.preventDefault(); get('co09Manager').scrollIntoView({ block: 'start' }); get('co09Manager').querySelector('button')?.focus({ preventScroll: true }); }
    if (event.target.closest('[data-admin-final-link]')) { event.preventDefault(); get('adminFinalExam').scrollIntoView({ block: 'start' }); get('adminFinalExam').querySelector('h2')?.focus({ preventScroll: true }); }
  });
  target.addEventListener('hashchange', navigate); target.addEventListener('storage', () => { if (getToken() !== token) signedOut(); });
  // Keep the existing CO-09 draft on a same-session BFCache return. It stays
  // hidden until boot reauthorizes; logout/revocation always clears it.
  target.addEventListener('pagehide', event => wipe({ preserveTopic: event.persisted && getToken() === token }));
  target.addEventListener('pageshow', event => { if (event.persisted) boot(); });
  async function boot() {
    directory.close(); directory.busy(true);
    token = getToken(); if (!token) { signedOut(); return; }
    const authTicket = ++bootSerial, current = token; ++serial; ++detailSerial; loadingTicket = null; selected = null; get('adminAccountDetail').hidden = true;
    me = catalogue = null; shell.clearAvatar(); get('adminCatalogueNotice').hidden = true; management.cancelReads(); workspaces.reset(); access(); resetPanel(active, 'กำลังตรวจสอบสิทธิ์...'); status('กำลังตรวจสอบสิทธิ์ผู้ดูแล...');
    try {
      const result = await request('/me'); if (authTicket !== bootSerial) return; if (current !== getToken()) { signedOut(); return; }
      let permissions = null, catalogueFailure = null;
      try {
        permissions = await request('/permissions');
        if (!permissions || !permissions.permissions || typeof permissions.permissions !== 'object' || Array.isArray(permissions.permissions) || !Array.isArray(permissions.roles)) throw Object.assign(Error('Permission catalogue unavailable'), { status: 502 });
      }
      catch (error) { if ([401, 403].includes(error.status) || error.data?.code === 'ADMIN_SESSION_CHANGED') throw error; permissions = null; catalogueFailure = error; }
      if (authTicket !== bootSerial) return; if (current !== getToken()) { signedOut(); return; }
      get('adminCatalogueNotice').hidden = !!permissions;
      if (catalogueFailure) {
        const reference = catalogueFailure.data?.reference;
        get('adminCatalogueNotice').textContent = `${accountFailure(catalogueFailure).title} · ยังโหลดคำอธิบายสิทธิ์ไม่ได้ รายการบัญชียังตรวจสิทธิ์จาก Backend ตามเดิม การแก้ไข Permissions ยังไม่พร้อม กรุณาค้นหาหรือลองโหลดอีกครั้ง${typeof reference === 'string' && /^[0-9a-f-]{36}$/i.test(reference) ? ` · รหัสอ้างอิง: ${reference}` : ''}`;
      }
      me = result; catalogue = permissions; staffDashboard.hidden = false; access(); shell.identity(result.data, current);
      // An explicit restricted hash remains a visible forbidden state.
      if (!target.location.hash && !canOpen('overview')) target.history.replaceState(null, '', '#self');
      await navigate();
    }
    catch (error) { if (authTicket !== bootSerial) return; if (error.status === 403 && error.data?.code === 'ADMIN_FORBIDDEN' && getRoleToken('teacher')) { wipe(); target.location.replace('/src/teacher_coop/teacher_coop.html'); } else if (error.status === 401) signedOut(); else { if (active === 'accounts') directory.error(error); else resetPanel(active, 'ยังตรวจสอบสิทธิ์ไม่ได้ กรุณาโหลดข้อมูลอีกครั้ง'); failure(error); } }
    finally { if (authTicket === bootSerial && loadingTicket === null) { directory.busy(false); get('adminMain').setAttribute('aria-busy', 'false'); } }
  }
  view.icons(); drawer(false); navigate(); const ready = boot(); return { ready, load, boot };
}
if (typeof document !== 'undefined') mountSuperAdmin({ document });
