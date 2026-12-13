import { jobStatuses, coopStatuses, dateText } from './coopWorkspaceUi.js';
import { mountStaffTeacherActions } from './staffTeacherActions.js';
import { mountRecruitAddressSearch, isRecruitAddressPath } from './recruitProvince.js';
import { populateJobCategorySelect, jobCategoryLabel } from '../data/jobCategories.js';
import { showToast, showConfirmModal } from '../ui/feedback.js';
import { renderWorkLocation } from './workLocationView.js';
import {mountRecommendationModeration} from './recommendationModeration.js';
import {mountPublishedRecommendations} from './recommendationView.js';
import { companyDirectoryUi } from './companyDirectoryUi.js';
import { createRecruitJobCard, fillRecruitJobCard, readRecruitJobCard } from './recruitJobFields.js';
import { jobCapacityNode } from './jobCapacityView.js';

let instance = 0;
export function mountCompanyDirectory({ root, request, getToken, role = 'department_staff', canManage = () => true, onUnauthorized = () => {} }) {
  const document = root.ownerDocument, target = document.defaultView, ui = companyDirectoryUi(document), { node, button, field, grid, table, pager, icon, decorate, stack, state, moreButton } = ui;
  const prefix = `f05-${++instance}`, token = getToken(), live = () => !disposed && !!token && getToken() === token;
  const lifecycle = new AbortController();
  let disposed = false, serial = 0, detailSerial = 0, busy = false, active = false, tab = 'companies', page = 1, dirtyConfirmation = null;
  let applied = {}, data = null, address = null, moderationView = null, summarySerial = 0, lastRoute = target.location.href;
  let listAbort = null, summaryRequest = null;
  root.classList.add('coop-workspace', 'f05-workspace');
  const breadcrumb = node('nav', 'พื้นที่เจ้าหน้าที่ / จัดการสถานประกอบการ', 'f05-breadcrumb'); breadcrumb.setAttribute('aria-label', 'เส้นทางหน้าปัจจุบัน');
  const heading = node('header', undefined, 'f05-page-header'), headingText = node('div');
  headingText.append(node('h1', 'จัดการสถานประกอบการ'), node('p', 'บริหารข้อมูลสถานประกอบการ ประกาศรับสมัครนักศึกษาสหกิจศึกษา และความคิดเห็นนักศึกษา')); heading.append(icon('building'), headingText);
  const summary = node('div', undefined, 'f05-summary'), summaryMessage = node('div', undefined, 'f05-summary-feedback'), tabs = node('div', undefined, 'f05-tabs');
  summary.setAttribute('aria-label', 'ภาพรวมสถานประกอบการและประกาศทั้งหมด'); summaryMessage.setAttribute('role', 'status');
  const main = node('section', undefined, 'f05-main-card'), panel = node('section', undefined, 'f05-tab-panel'); panel.id = `${prefix}-panel`; panel.setAttribute('role', 'tabpanel');
  const sectionHeader = node('header', undefined, 'f05-section-header'), sectionText = node('div'), sectionTitle = node('h2'), sectionDescription = node('p'); sectionText.append(sectionTitle, sectionDescription); sectionHeader.append(sectionText);
  const form = node('form', undefined, 'coop-workspace-filters f05-toolbar'), results = node('div'), message = node('p'), resultInfo = node('p', undefined, 'f05-result-info'), pagination = node('div', undefined, 'coop-workspace-pager');
  message.setAttribute('role', 'status'); message.setAttribute('aria-live', 'polite');
  const q = field(form, 'q', 'ค้นหาชื่อ / อีเมล / โทรศัพท์ / จังหวัด'), province = field(form, 'province', 'จังหวัด', [['', 'ทุกจังหวัด']]);
  const verified = field(form, 'verified', 'ยืนยันอีเมล', [['', 'ทุกสถานะ'], ['yes', 'ยืนยันแล้ว'], ['no', 'ยังไม่ยืนยัน']]);
  const status = field(form, 'status', 'สถานะประกาศ', [['', 'ทุกสถานะ'], ...Object.entries(jobStatuses)]); status.value = 'pending_review';
  const category = field(form, 'category', 'หมวดหมู่งาน', [['', 'ทุกหมวดหมู่']]); populateJobCategorySelect(category);
  const search = node('button', 'ค้นหา', 'teacher-button teacher-button--primary'); search.type = 'submit';
  const clear = decorate(button('ล้างตัวกรอง', () => { form.reset(); apply(); }), 'refresh'); decorate(search, 'search');
  const add = button('เพิ่มสถานประกอบการ', () => tab === 'jobs' ? chooseJobCompany(add) : editCompany(null, add), true);
  decorate(add, 'plus');
  sectionHeader.append(add); form.append(search, clear); panel.append(sectionHeader, form, resultInfo, message, results, pagination); main.append(tabs, panel); root.replaceChildren(breadcrumb, heading, summary, summaryMessage, main);
  const dialog = ui.modal(root);
  dialog.panel.classList.add('f05-modal');
  const actions = mountStaffTeacherActions({ document, target, getToken, id: `${prefix}-actions`, className: 'coop-action-menu f05-action-menu',
    available: () => active && live() && !busy && !dialog.isOpen, onError: error => failure(error) });
  const modalActions = mountStaffTeacherActions({ document, target, getToken, portalRoot: dialog.panel, id: `${prefix}-modal-actions`, className: 'coop-action-menu f05-action-menu',
    available: () => active && live() && dialog.isOpen && !dialog.busy, onError: error => failure(error, dialog.message) });
  const tabButtons = new Map();
  for (const [value, label] of [['companies', 'ข้อมูลสถานประกอบการ'], ['jobs', 'ประกาศรับสมัครนักศึกษาสหกิจศึกษา'], ...(canManage() ? [['recommendations','ความคิดเห็นนักศึกษา']] : [])]) {
    const b = decorate(button(label, () => selectTab(value)), value === 'companies' ? 'building' : value === 'jobs' ? 'briefcase' : 'documents');
    b.id = `${prefix}-${value}-tab`; b.setAttribute('role', 'tab'); b.setAttribute('aria-controls', panel.id); tabButtons.set(value, b); tabs.append(b);
    b.addEventListener('keydown', event => {
      const keys = [...tabButtons.keys()], index = keys.indexOf(value);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? keys.length - 1 : event.key === 'ArrowRight' ? (index + 1) % keys.length : event.key === 'ArrowLeft' ? (index - 1 + keys.length) % keys.length : null;
      if (next === null || busy) return; event.preventDefault(); tabButtons.get(keys[next]).focus(); selectTab(keys[next]);
    });
  }
  tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', 'ข้อมูลสถานประกอบการและประกาศ');
  // Keep the same buttons mounted while fetching so keyboard focus survives.
  const summaryCells = [['companies','สถานประกอบการทั้งหมด','building','primary'],['jobs','ประกาศทั้งหมด','briefcase','primary'],['pending_review','รอพิจารณา','clock','warning'],['published','เผยแพร่แล้ว','circleCheck','success']].map(([key,label,name,tone]) => {
    const card = node('button', undefined, 'f05-summary-card'), text = node('span'), count = node('strong', '—');
    card.type = 'button'; card.dataset.tone = tone; card.setAttribute('aria-controls', panel.id);
    text.append(count,node('span',label,'f05-summary-label')); card.append(icon(name),text);
    card.addEventListener('click', () => selectSummary(key));
    return {key,card,count};
  });
  function selectedSummary() {
    if (applied.q || applied.province || tab === 'recommendations') return null;
    if (tab === 'companies') return applied.verified ? null : 'companies';
    if (applied.category) return null;
    return !applied.status ? 'jobs' : ['pending_review','published'].includes(applied.status) ? applied.status : null;
  }
  function syncSummary() {
    const selected = selectedSummary();
    for (const {key,card} of summaryCells) card.setAttribute('aria-pressed', String(key === selected));
  }
  function syncTabs() {
    form.hidden = tab === 'recommendations';
    sectionHeader.hidden = tab === 'recommendations'; resultInfo.hidden = tab === 'recommendations';
    sectionTitle.textContent = tab === 'jobs' ? 'รายการประกาศรับสมัครนักศึกษาสหกิจศึกษา' : 'รายชื่อสถานประกอบการ';
    sectionDescription.textContent = tab === 'jobs' ? 'ตรวจสอบและพิจารณาประกาศรับสมัครนักศึกษาสหกิจศึกษา' : 'ค้นหาและจัดการข้อมูลสถานประกอบการในระบบ';
    panel.setAttribute('aria-labelledby', tabButtons.get(tab).id);
    for (const [value, b] of tabButtons) { b.setAttribute('aria-selected', String(value === tab)); b.tabIndex = value === tab ? 0 : -1; }
    verified.parentElement.hidden = tab !== 'companies'; status.parentElement.hidden = category.parentElement.hidden = tab !== 'jobs';
    add.hidden = tab === 'recommendations' || !canManage();
    add.lastChild.textContent = tab === 'jobs' ? 'เพิ่มประกาศรับสมัคร' : 'เพิ่มสถานประกอบการ';
    q.parentElement.firstChild.textContent = tab === 'jobs' ? 'ค้นหาบริษัท / ตำแหน่ง / หมวดหมู่' : 'ค้นหาชื่อ / อีเมล / โทรศัพท์ / จังหวัด';
    applied = { q: q.value.trim(), province: province.value, ...(tab === 'jobs' ? { status: status.value, category: category.value } : { verified: verified.value }) };
    syncSummary();
  }
  function routeTab() {
    if (role === 'department_staff' && target.location.hash === '#staffJobs') return 'jobs';
    const value = new URL(target.location.href).searchParams.get('f05_tab');
    return tabButtons.has(value) ? value : 'companies';
  }
  function selectTab(value, record = true) {
    if (!tabButtons.has(value) || busy || dialog.isOpen || dirtyConfirmation || !live()) return;
    const changed = value !== tab;
    if (record && changed) rememberTab(value);
    lastRoute = target.location.href;
    if (!changed) return;
    actions.close(); moderationView?.dispose(); moderationView = null; data = null;
    tab = value; page = 1; applied = {}; syncTabs(); load();
  }
  function rememberTab(value) {
    const url = new URL(target.location.href); url.searchParams.set('f05_tab', value);
    if (role === 'department_staff' && url.hash === '#staffJobs') url.hash = '#staffCompanies';
    target.history.pushState(target.history.state, '', url.pathname + url.search + url.hash);
  }
  function selectSummary(key) {
    if (!active || !live() || dialog.isOpen || dirtyConfirmation) return;
    // A repeated activation of the same in-flight query must not send it twice.
    if (busy && page === 1 && selectedSummary() === key) return;
    ++serial; listAbort?.abort(); listAbort = null; busy = false;
    const next = key === 'companies' ? 'companies' : 'jobs';
    if (next !== tab) rememberTab(next);
    lastRoute = target.location.href;
    actions.close(); moderationView?.dispose(); moderationView = null; data = null;
    tab = next; page = 1; form.reset();
    q.value = province.value = verified.value = category.value = '';
    status.value = ['pending_review','published'].includes(key) ? key : '';
    syncTabs(); load();
  }
  target.addEventListener('popstate', () => {
    if (!active || !live()) return;
    if (role === 'department_staff' && !['#staffCompanies', '#staffJobs'].includes(target.location.hash)) return;
    if (role === 'super_admin' && target.location.hash !== '#workspaces') return;
    if (dialog.isOpen || busy) { target.history.replaceState(target.history.state, '', lastRoute); showToast('กรุณารอให้โหลดข้อมูลเสร็จและปิดหน้าต่างก่อนเปลี่ยนแท็บ', 'warning'); return; }
    selectTab(routeTab(), false);
  }, { signal: lifecycle.signal });
  function controls() {
    root.setAttribute('aria-busy', String(busy));
    for (const control of root.querySelectorAll('input,select,button')) control.disabled = !live() || (busy && !control.classList.contains('f05-summary-card'));
    if (!busy && data) { const buttons = pagination.querySelectorAll('button'); if (buttons.length) { buttons[0].disabled = data.pagination.page <= 1; buttons[buttons.length - 1].disabled = data.pagination.page >= data.pagination.totalPages; pagination.querySelector('[aria-current]')?.setAttribute('disabled', ''); } }
  }
  function failure(error, destination = message) {
    if (!live() || [401, 403].includes(error.status)) { reset(); onUnauthorized(error); return; }
    destination.textContent = error.status === 400 || error.status === 409 ? error.message || 'กรุณาตรวจสอบข้อมูล' : 'โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่'; destination.setAttribute('role', 'alert');
  }
  async function api(path, options) { const result = await request(path, options); return result.data; }
  function badge(value) { const tone = ({pending_email_verification:'info',pending_review:'warning',published:'success',rejected:'danger'})[value] || 'neutral'; return ui.badge(jobStatuses[value] || value, tone, value === 'published' ? 'circleCheck' : value === 'pending_review' ? 'clock' : 'info'); }
  function mutationItems(value, kind, id, opener, afterRefresh) {
    const capabilities = value.mutations;
    // Management actions stay discoverable; only live server capabilities enable them.
    return (kind === 'company' ? ['delete'] : ['delete','withdraw']).map(action => {
      const capability = capabilities?.[action];
      const enabled = capabilities?.schema_ready === true && capability?.permitted === true && capability?.eligible === true;
      const reason = !capabilities || !capability ? 'ยังตรวจสอบความพร้อมและสิทธิ์ไม่ได้ กรุณาเปิดรายละเอียดใหม่'
        : capabilities.schema_ready !== true ? capability.reason || 'ระบบลบ/ถอน F05 ยังไม่พร้อม กรุณาให้ผู้ดูแลเปิดใช้ Schema ตามคู่มือ'
        : capability.permitted !== true ? capability.reason || 'บัญชีนี้ยังไม่ได้รับสิทธิ์ดำเนินการ กรุณาติดต่อผู้ดูแลระบบ'
        : !enabled ? capability.reason || 'รายการนี้ยังไม่เข้าเงื่อนไขดำเนินการ กรุณาเปิดรายละเอียดใหม่' : null;
      return {
        label:action === 'withdraw' ? 'ถอนประกาศ' : kind === 'company' ? 'ลบสถานประกอบการ' : 'ลบประกาศ',
        icon:action === 'withdraw' ? 'close' : 'trash2', tone:'danger', divider:action === 'delete', disabled:!enabled, reason,
        run:() => confirmMutation(value,kind,id,action,opener,afterRefresh),
      };
    });
  }
  function appendMutationButtons(value, kind, id, opener) {
    const group = node('div',undefined,'f05-mutation-actions');
    for (const item of mutationItems(value,kind,id,opener)) {
      const action = node('div',undefined,'f05-mutation-action');
      const control = decorate(button(item.label,item.run),item.icon); control.classList.add('f05-action-button'); control.dataset.tone = item.tone; control.disabled = item.disabled;
      action.append(control);
      if (item.reason) { const explanation = node('p',item.reason,'coop-workspace-note'); explanation.id = `${prefix}-${kind}-${id}-${item.icon}-reason`; action.append(explanation); control.setAttribute('aria-describedby',explanation.id); control.title = item.reason; }
      group.append(action);
    }
    dialog.footer.prepend(group);
  }
  function confirmMutation(value, kind, id, action, opener, afterRefresh) {
    if (!live() || !active || busy || dialog.busy || dirtyConfirmation) return;
    if (value.mutations?.schema_ready !== true || value.mutations[action]?.permitted !== true || value.mutations[action]?.eligible !== true) return;
    const ticket = detailSerial, parentOpen = dialog.isOpen, name = kind === 'company' ? value.company.name : value.job.title;
    const withdrawal = action === 'withdraw', label = withdrawal ? 'ถอนประกาศ' : kind === 'company' ? 'ลบสถานประกอบการ' : 'ลบประกาศ';
    const impact = value.mutations.delete?.impact, archive = !withdrawal && impact?.mode === 'archive';
    if (!withdrawal && !impact) { showToast('กรุณาเปิดข้อมูลล่าสุดเพื่อดูจำนวนประกาศและผลกระทบก่อนยืนยัน','warning'); return; }
    const effects = withdrawal ? 'ประกาศจะหยุดเปิดรับสมัคร โดยเก็บคำร้องและประวัติเดิมไว้'
      : [`ประกาศที่เกี่ยวข้อง ${impact.job_count} รายการ · คำร้องที่เก็บรักษา ${impact.request_count} รายการ`,
        archive ? 'มีประวัติหรือข้อมูลอ้างอิงที่ต้องรักษา จึงนำออกจากหน้าจัดการและรายการเปิดรับสมัคร โดยเก็บข้อมูล คำร้อง และประวัติเดิมทั้งหมดไว้'
          : 'ลบข้อมูลและข้อมูลลูกที่ไม่ต้องเก็บรักษาอย่างถาวร ไม่สามารถย้อนกลับได้',
        `ยกเลิกลิงก์และสิทธิ์เข้าใช้งานที่เกี่ยวข้อง ${impact.credential_count} รายการ`,
        impact.shared_submission_preserved ? 'ประกาศอื่นในชุดเดียวกันและลิงก์ยืนยันของประกาศที่ยังใช้งานจะคงเดิม' : '',
        'ประวัติการดำเนินการยังคงเก็บรักษาไว้'].filter(Boolean).join('\n');
    const requestId = target.crypto.randomUUID(); let succeeded = false;
    actions.close(); modalActions.close();
    dirtyConfirmation = showConfirmModal({title:`ยืนยันการ${label}`, message:`${name}\n${effects}`,
      confirmLabel:withdrawal ? 'ยืนยันถอนประกาศ' : archive ? 'ยืนยันนำออกจากรายการ' : 'ยืนยันการลบ', reasonLabel:'เหตุผลการดำเนินการ (จำเป็น)', variant:'danger', returnFocus:opener,
      loadingLabel:withdrawal ? 'กำลังถอนประกาศ...' : archive ? 'กำลังนำออกจากรายการ...' : 'กำลังลบข้อมูล...',
      fallbackFocus:() => tabButtons.get(tab), parentModal:parentOpen ? dialog.parent : undefined,
      onConfirm:async reason => {
        if (!live() || !active || ticket !== detailSerial) throw Error('สถานะหน้าต่างเปลี่ยนแล้ว กรุณาปิดและเปิดข้อมูลล่าสุด');
        // The shared confirmation disables cancel/submit and stays open on errors.
        dialog.busy = true; busy = true; controls();
        try {
          const result = await api(`${kind === 'job' ? '/job-postings' : ''}/${id}${withdrawal ? '/withdraw' : ''}`, {method:withdrawal ? 'POST' : 'DELETE',body:{confirmed:true,version:value.mutations.version,reason,request_id:requestId}});
          if (!live()) throw Error('Session เปลี่ยนแล้ว กรุณาเข้าสู่ระบบใหม่');
          succeeded = true; ++summarySerial; summaryRequest = null; showToast(result.archived ? 'นำออกจากรายการแล้ว โดยเก็บคำร้องและประวัติเดิมไว้' : `${label}สำเร็จ`,'success');
        } catch (error) {
          if (error.status === 401) { failure(error); throw Error('Session เปลี่ยนแล้ว กรุณาเข้าสู่ระบบใหม่'); }
          if (error.status === 403) throw Error('บัญชีนี้ไม่มีสิทธิ์ดำเนินการแล้ว กรุณาติดต่อผู้ดูแลระบบและเปิดรายละเอียดใหม่');
          throw Error([400,404,409,503].includes(error.status) ? error.message : 'ดำเนินการไม่สำเร็จ กรุณาลองใหม่');
        } finally { dialog.busy = false; busy = false; if (live()) controls(); }
      },
      onClose:() => { dirtyConfirmation = null; if (succeeded) queueMicrotask(async () => {
        if (!live() || !active) return;
        if (parentOpen) dialog.close();
        await load(); // Server clamps a now-empty last page without losing filters.
        if (parentOpen && live() && active) {
          if (afterRefresh) await afterRefresh();
          else if (withdrawal) await openJob(id,opener);
        }
      }); },
    });
  }
  function loadSummary() {
    // Counts are global, so concurrent filter changes share one summary read.
    if (summaryRequest) return summaryRequest;
    const pending = fetchSummary().finally(() => { if (summaryRequest === pending) summaryRequest = null; });
    summaryRequest = pending; return pending;
  }
  async function fetchSummary() {
    const ticket = ++summarySerial; summary.setAttribute('aria-busy', 'true'); summaryMessage.replaceChildren();
    if (!summary.hasChildNodes()) summary.append(...summaryCells.map(cell => cell.card));
    syncSummary();
    try {
      const counts = await api('/summary'); if (!live() || !active || ticket !== summarySerial) return;
      if (summaryCells.some(cell => !Number.isInteger(counts[cell.key]) || counts[cell.key] < 0)) throw Error('Incomplete summary');
      summaryCells.forEach(cell => cell.count.textContent = counts[cell.key].toLocaleString('th-TH'));
    } catch (error) { if (live() && active && ticket === summarySerial) { failure(error, summaryMessage); if (live()) summaryMessage.append(button('โหลดภาพรวมอีกครั้ง', loadSummary)); } }
    finally { if (ticket === summarySerial) summary.setAttribute('aria-busy', 'false'); }
  }
  async function load() {
    if (!active || !live() || busy) return;
    if(tab==='recommendations'){
      pagination.replaceChildren();message.textContent='';resultInfo.textContent='';loadSummary();
      if(!moderationView){results.replaceChildren();moderationView=mountRecommendationModeration({root:results,request:api,dialog,actions,actionMenuId:`${prefix}-actions`,live:()=>live()&&active&&tab==='recommendations',onError:error=>{if([401,403].includes(error.status))failure(error);}});}
      return moderationView.load();
    }
    moderationView?.dispose();moderationView=null;
    busy = true; const ticket = ++serial, controller = new AbortController(); listAbort = controller;
    actions.close(); data = null; controls(); results.replaceChildren(); pagination.replaceChildren();
    message.textContent = ''; message.setAttribute('role', 'status'); resultInfo.textContent='';
    state(results, {title:'กำลังโหลดข้อมูล...',description:'กรุณารอสักครู่',kind:'loading',name:'refresh'});loadSummary();
    try {
      const list = await api(`${tab === 'jobs' ? '/job-postings' : ''}?${new URLSearchParams({ ...applied, page })}`, { signal: controller.signal });
      if (!live() || ticket !== serial) return;
      data = list; page = list.pagination.page;
      if (list.provinces) { const previous = province.value; province.replaceChildren(); for (const value of ['', ...list.provinces]) { const o = node('option', value || 'ทุกจังหวัด'); o.value = value; province.append(o); } province.value = previous; }
      results.replaceChildren();
      resultInfo.textContent = `พบ${tab === 'companies' ? 'สถานประกอบการ' : 'ประกาศรับสมัครนักศึกษาสหกิจศึกษา'} ${list.pagination.totalItems.toLocaleString('th-TH')} ${tab === 'companies' ? 'แห่ง' : 'รายการ'} · ${list.pagination.pageSize} รายการต่อหน้า`;
      if (list.items.length) draw(list); else {
        const filtered = Object.values(applied).some(Boolean);
        state(results, {title:tab === 'companies' ? filtered ? 'ไม่พบข้อมูลที่ตรงกับการค้นหา' : 'ยังไม่มีข้อมูลสถานประกอบการ' : 'ไม่พบประกาศรับสมัครนักศึกษาสหกิจศึกษา',
          description:filtered ? 'ลองเปลี่ยนคำค้นหาหรือล้างตัวกรองเพื่อค้นหาอีกครั้ง' : tab === 'companies' ? 'ข้อมูลสถานประกอบการจะแสดงในส่วนนี้เมื่อมีข้อมูลในระบบ' : 'ยังไม่มีประกาศรับสมัครนักศึกษาสหกิจศึกษาในรายการนี้', name:filtered ? 'search' : tab === 'companies' ? 'building' : 'briefcase',
          actions:filtered ? [button('ล้างตัวกรอง', () => clear.click())] : tab === 'companies' && canManage() ? [button('เพิ่มสถานประกอบการ', () => editCompany(null, add), true)] : []});
      }
      pager(pagination, list, next => { page = next; load(); });
    } catch (error) { if (ticket === serial && live()) { failure(error); if(live())state(results,{title:'โหลดข้อมูลไม่สำเร็จ',description:'กรุณาลองโหลดข้อมูลอีกครั้ง',kind:'error',name:'warning',actions:[button('ลองโหลดอีกครั้ง',load)]}); } }
    finally { if (ticket === serial) { listAbort = null; busy = false; controls(); } }
  }
  function draw(list) {
    const rows = list.items.map((row, i) => {
      const number = String((list.pagination.page - 1) * list.pagination.pageSize + i + 1);
      if (tab === 'jobs') {
        const detail = button(row.title, () => openJob(row.id, detail)); detail.classList.add('f05-company-name');
        const more = moreButton(`จัดการประกาศ ${row.title}`, () => actions.open(more, async () => {
          const value = await api(`/job-postings/${row.id}`);
          return [{label:'รายละเอียดประกาศ',icon:'eye',run:()=>openJob(row.id,more)},...jobEditItems(value,more),...mutationItems(value,'job',row.id,more)];
        }));more.setAttribute('aria-controls',`${prefix}-actions`);
        return [number,stack(detail,row.company_name,`วันที่ส่ง ${dateText(row.created_at)}`),jobCategoryLabel(row.category),jobCapacityNode(document,row),badge(row.status),more];
      }
      const more = moreButton(`จัดการ ${row.name}`, () => actions.open(more, async () => { const value = await api(`/${row.id}`); return [
        { label: 'ดูรายละเอียด', icon: 'eye', run: () => openCompany(row.id, 'info', more) },
        ...(canManage() ? [{ label: 'แก้ไขข้อมูล', icon: 'squarePen', run: async () => { const current = serial; const value = await api(`/${row.id}`); if (live() && active && current === serial) editCompany(value.company, more); } }] : []),
        ...(canManage() ? [{ label: 'เพิ่มประกาศรับสมัคร', icon: 'plus', run: () => editJobs(value.company,null,more) }] : []),
        { label: 'ดูประกาศรับสมัคร', icon: 'briefcase', run: () => openCompany(row.id, 'jobs', more) },
        { label: 'ดูนักศึกษาที่เกี่ยวข้อง', icon: 'person', run: () => openCompany(row.id, 'students', more) },
        ...mutationItems(value,'company',row.id,more),
      ]; })); more.setAttribute('aria-controls', `${prefix}-actions`);
      const name = button(row.name, () => openCompany(row.id,'info',name));name.classList.add('f05-company-name');
      const contact = node('div',undefined,'f05-contact');
      for(const [value,name] of [[row.email,'mail'],[row.phone,'phone']]) { const line=node('span');line.append(icon(name),node('span',value||'ไม่ระบุ'));contact.append(line); }
      return [number,name,contact,row.province,String(row.job_count),ui.badge(row.email_verified_at?'ยืนยันแล้ว':'ยังไม่ยืนยัน',row.email_verified_at?'success':'warning',row.email_verified_at?'circleCheck':'clock'),more];
    });
    table(results, tab === 'jobs' ? ['ลำดับ', 'ตำแหน่งงาน / บริษัท', 'หมวดหมู่งาน', 'จำนวนรับ', 'สถานะ', 'จัดการ']
      : ['ลำดับ', 'สถานประกอบการ', 'อีเมล / โทรศัพท์', 'จังหวัด', 'จำนวนประกาศ', 'ยืนยันอีเมล', 'จัดการ'], rows, tab === 'jobs' ? 'ประกาศรับสมัครนักศึกษาสหกิจศึกษา' : 'ทะเบียนสถานประกอบการ',tab);
  }
  async function openCompany(id, selected = 'info', opener) {
    actions.close(); modalActions.close(); address?.dispose(); address = null;
    let subSerial = 0, publishedView = null;
    dialog.open('รายละเอียดสถานประกอบการ', opener, () => { ++detailSerial; ++subSerial; publishedView?.dispose(); modalActions.close(); }); dialog.message.textContent = 'กำลังโหลดรายละเอียด...';
    const ticket = ++detailSerial;
    try {
      const value = await api(`/${id}`); if (!live() || ticket !== detailSerial || !dialog.isOpen) return;
      dialog.setContext(value.company.name); dialog.message.textContent = '';
      const nav = node('div', undefined, 'f05-detail-tabs'), body = node('div', undefined, 'f05-detail-content');
      nav.setAttribute('role', 'tablist'); nav.setAttribute('aria-label', 'รายละเอียดสถานประกอบการ'); body.id = `${prefix}-company-detail`; body.setAttribute('role','tabpanel'); dialog.body.append(nav, body);
      async function drawTab(which, currentPage = 1) {
        const sub = ++subSerial; modalActions.close(); publishedView?.dispose(); publishedView = null;
        for (const b of nav.querySelectorAll('button')) { const chosen = b.dataset.tab === which; b.setAttribute('aria-selected', String(chosen)); b.tabIndex = chosen ? 0 : -1; if(chosen)body.setAttribute('aria-labelledby',b.id); }
        body.replaceChildren(node('p', 'กำลังโหลด...'));
        if(which==='recommendations'){body.replaceChildren();publishedView=mountPublishedRecommendations({root:body,request:api,path:`/${id}/recommendations`,live:()=>live()&&ticket===detailSerial&&sub===subSerial&&dialog.isOpen,onError:error=>{if([401,403].includes(error.status))failure(error,dialog.message);}});return;}
        if (which === 'info') {
          const c = value.company; body.replaceChildren(); grid(body, [['ชื่อบริษัท', c.name], ['อีเมล', c.email], ['โทรศัพท์', c.phone], ['ที่อยู่', [c.addressNo, c.moo, c.subdistrict, c.district, c.province].filter(Boolean).join(' ')],
            ['ยืนยันอีเมล', c.email_verified_at ? 'ยืนยันแล้ว' : 'ยังไม่ยืนยัน'], ['สร้างเมื่อ', dateText(c.created_at)], ['แก้ไขล่าสุด', dateText(c.updated_at)], ['จำนวนประกาศ', value.job_count]]); if(value.relation_notice)body.append(node('p', 'ข้อมูลนักศึกษาแสดงเฉพาะคำร้องที่เชื่อมกับสถานประกอบการนี้และอยู่ในสิทธิ์ของคุณ ข้อมูลคำร้องเดิมยังคงเป็นประวัติ', 'coop-workspace-note')); return;
        }
        try {
          const result = await api(`/${id}/${which}?${new URLSearchParams({ page: currentPage })}`);
          if (!live() || ticket !== detailSerial || sub !== subSerial || !dialog.isOpen) return;
          body.replaceChildren();
          if (!result.items.length) {
            state(body,{title:which==='students'?'ยังไม่มีนักศึกษาสหกิจ':'ยังไม่มีประกาศรับสมัครนักศึกษาสหกิจศึกษา',description:which==='students'?'ยังไม่มีนักศึกษาที่มีคำร้องเชื่อมกับสถานประกอบการนี้ในขอบเขตที่คุณมีสิทธิ์ดู':'ประกาศของสถานประกอบการจะแสดงในส่วนนี้เมื่อมีข้อมูล',name:which==='students'?'person':'briefcase'}); return;
          }
          if (which === 'jobs') table(body, ['ตำแหน่งงาน / หมวดหมู่', 'จำนวนรับ', 'ค่าตอบแทน', 'สถานะ', 'จัดการ'], result.items.map(row => {
            const detail = button(row.title, () => openJob(row.id, opener)); detail.classList.add('f05-company-name');
            const more = moreButton(`จัดการประกาศ ${row.title}`, () => modalActions.open(more, async () => { const current = await api(`/job-postings/${row.id}`); return [{label:'รายละเอียดประกาศ',icon:'eye',run:()=>openJob(row.id,opener)},...jobEditItems(current,opener),...mutationItems(current,'job',row.id,more,()=>openCompany(id,'jobs',opener))]; }));more.setAttribute('aria-controls',`${prefix}-modal-actions`);
            return [stack(detail,jobCategoryLabel(row.category)),jobCapacityNode(document,row),row.compensation_text,badge(row.status),more];
          }), 'ประกาศรับสมัครนักศึกษาสหกิจศึกษาของสถานประกอบการ','companyJobs');
          else table(body, ['รหัสนักศึกษา', 'ชื่อ-นามสกุล', 'สาขา', 'ปี/ภาคเรียน', 'ตำแหน่ง', 'สถานะ', 'สถานที่ปฏิบัติงาน'], result.items.map(row => {
            const location = node('div'); renderWorkLocation(location, row.work_location);
            return [row.student_id, `${row.first_name} ${row.last_name}`, row.major, row.academic_year ? `${row.academic_year} / ${row.semester}` : 'ไม่ระบุ', row.job_title, coopStatuses[row.status], location];
          }), 'คำร้องนักศึกษาที่เชื่อมกับบริษัท');
          const pages = node('div', undefined, 'coop-workspace-pager'); body.append(pages); pager(pages, result, next => drawTab(which, next));
        } catch (error) { if (ticket === detailSerial && sub === subSerial) { body.replaceChildren(); failure(error, body); body.append(button('ลองโหลดอีกครั้ง', () => drawTab(which, currentPage))); } }
      }
      for (const [key, label, image] of [['info', 'ข้อมูลทั่วไป','building'], ['jobs', 'ประกาศรับสมัคร','briefcase'], ['students', 'นักศึกษาสหกิจ','person'], ['recommendations','ความคิดเห็นที่เผยแพร่','documents']]) {
        const b = decorate(button(label, () => drawTab(key)),image); b.dataset.tab = key; b.id=`${prefix}-detail-${key}`; b.setAttribute('role','tab');b.setAttribute('aria-controls',body.id);nav.append(b);
        b.addEventListener('keydown',event=>{const buttons=[...nav.querySelectorAll('button')],index=buttons.indexOf(b),next=event.key==='Home'?0:event.key==='End'?buttons.length-1:event.key==='ArrowRight'?(index+1)%buttons.length:event.key==='ArrowLeft'?(index-1+buttons.length)%buttons.length:null;if(next===null)return;event.preventDefault();buttons[next].focus();drawTab(buttons[next].dataset.tab);});
      }
      dialog.footer.append(button('ปิด', () => dialog.close()));
      if (canManage()) { const edit = decorate(button('แก้ไขข้อมูล', () => editCompany(value.company, opener)), 'squarePen'); edit.classList.add('f05-action-button'); dialog.footer.append(edit); }
      if (canManage()) dialog.footer.append(decorate(button('เพิ่มประกาศรับสมัคร',()=>editJobs(value.company,null,opener),true),'plus'));
      appendMutationButtons(value,'company',id,opener);
      await drawTab(selected);
    } catch (error) { if (ticket === detailSerial) failure(error, dialog.message); }
  }
  function jobEditItems(value, opener) {
    return value.can_edit ? [{ label:'แก้ไขประกาศ',icon:'squarePen',run:()=>editJobs(value.company,value.job,opener) }] : [];
  }
  function chooseJobCompany(opener) {
    dialog.open('เลือกสถานประกอบการเพื่อเพิ่มประกาศ',opener,()=>++detailSerial);
    const ticket=++detailSerial, picker=node('form',undefined,'coop-workspace-filters'), query=field(picker,'q','ค้นหาสถานประกอบการ'), find=node('button','ค้นหา'), entries=node('div'), pages=node('div',undefined,'coop-workspace-pager');
    let sequence=0;
    find.type='submit'; picker.append(find); dialog.body.append(picker,entries,pages); dialog.footer.append(button('ปิด',()=>dialog.close()));
    async function searchCompanies(page=1) {
      const current=++sequence; entries.replaceChildren(node('p','กำลังโหลด...')); pages.replaceChildren();
      try {
        const result=await api(`?${new URLSearchParams({q:query.value.trim(),page})}`);
        if(!live()||ticket!==detailSerial||current!==sequence)return;
        entries.replaceChildren();
        if(!result.items.length)entries.append(node('p','ไม่พบสถานประกอบการ กรุณาเพิ่มทะเบียนบริษัทก่อน'));
        for(const company of result.items)entries.append(button(`${company.name} · ${company.province}`,async()=>{try{const detail=await api(`/${company.id}`);if(live()&&ticket===detailSerial)editJobs(detail.company,null,opener);}catch(error){if(ticket===detailSerial)failure(error,dialog.message);}}));
        pager(pages,result,searchCompanies);
      } catch(error){if(ticket===detailSerial&&current===sequence)failure(error,dialog.message);}
    }
    picker.addEventListener('submit',event=>{event.preventDefault();searchCompanies();});searchCompanies();
  }
  function editJobs(company, job, opener) {
    if(!canManage()||!live())return;
    actions.close();modalActions.close();
    dialog.open(job?'แก้ไขประกาศ':'เพิ่มประกาศรับสมัคร',opener,()=>{++detailSerial;dialog.panel.classList.remove('f05-job-modal');});dialog.setContext(company.name,'briefcase');
    dialog.panel.classList.add('f05-job-modal');
    const ticket=++detailSerial, form=node('form',undefined,'coop-workspace-form f05-job-editor'), cards=node('div',undefined,'recruit-job-cards'), preview=node('section',undefined,'coop-workspace-card');
    form.id=`${prefix}-job-editor`;preview.hidden=true;
    let next=0;
    const addCard=button('เพิ่มตำแหน่งงาน',appendCard), summary=node('p','', 'coop-workspace-note'); summary.setAttribute('role','status');
    addCard.classList.add('f05-job-add');const addIcon=node('i',undefined,'fa-solid fa-plus');addIcon.setAttribute('aria-hidden','true');addCard.prepend(addIcon);
    function renumber(){const items=[...cards.children];items.forEach((card,index)=>{card.querySelector('.recruit-job-card__title').textContent=`ตำแหน่งที่ ${index+1}`;card.querySelector('.recruit-remove-job').hidden=items.length===1;});addCard.disabled=items.length>=10;summary.textContent=`${items.length} / 10 ตำแหน่ง`;}
    function appendCard(){
      if(dialog.busy||cards.children.length>=10)return;
      const card=createRecruitJobCard({key:`${prefix}-job-${++next}`,onRemove:()=>{dialog.dirty=true;renumber();},onChange:()=>{dialog.dirty=true;preview.hidden=true;}});
      for(const [name,max] of [['title',255],['description',20000],['compensation',500]])card.querySelector(`[data-job-field="${name}"]`).maxLength=max;
      card.querySelector('[data-job-field="title"]').minLength=2;card.querySelector('[data-job-field="description"]').minLength=20;card.querySelector('[data-job-field="quota"]').max=9999;
      cards.append(card);if(job)fillRecruitJobCard(card,job);renumber();
    }
    appendCard();addCard.hidden=!!job;
    form.append(cards,addCard,summary,preview);dialog.body.append(form,node('p','ใช้ข้อมูลบริษัทเดิม ไม่ส่งอีเมลหรือสร้าง Magic Link; บันทึกแล้วเผยแพร่ได้จากรายละเอียดประกาศ','coop-workspace-note'));
    if(job)dialog.body.prepend(jobCapacityNode(document,job));
    const save=node('button','บันทึกประกาศ','teacher-button teacher-button--primary');save.type='submit';save.setAttribute('form',form.id);
    const publish=node('button','บันทึกและเผยแพร่','teacher-button teacher-button--primary');publish.type='submit';publish.setAttribute('form',form.id);publish.hidden=!!job||!(role==='department_staff'||company.can_publish===true);
    function values(){
      if([...cards.children].some(card=>card.querySelector('[data-job-field="category"]').disabled)){dialog.message.textContent='กำลังโหลดหมวดหมู่งาน กรุณารอสักครู่';return null;}
      if(!form.reportValidity())return null;
      for(const card of cards.children){const modes=card.querySelector('[data-job-work-modes]'),missing=!card.querySelector('[data-work-mode]:checked');modes.querySelector('.recruit-field__error').textContent=missing?'เลือกรูปแบบการทำงานอย่างน้อยหนึ่งประเภท':'';if(missing){card.querySelector('[data-work-mode]').focus();return null;}}
      return [...cards.children].map(readRecruitJobCard);
    }
    const previewButton=button('Preview',()=>{
      const jobs=values();if(!jobs)return;
      preview.replaceChildren(node('h3',`Preview · ${company.name}`));
      for(const value of jobs){const section=node('section');grid(section,[['ตำแหน่ง',value.title],['หมวดหมู่',jobCategoryLabel(value.category)],['รายละเอียด',value.description],['จำนวนรับทั้งหมด',value.quota],['ค่าตอบแทน',value.compensation],['วันทำงานต่อสัปดาห์',value.workDaysPerWeek],['รูปแบบงาน',value.workModes.join(', ')]]);preview.append(section);}preview.hidden=false;preview.scrollIntoView({block:'nearest'});
    });
    dialog.footer.append(button('ยกเลิก',()=>dialog.close()),previewButton,save,publish);
    form.addEventListener('submit',event=>{
      event.preventDefault();if(dialog.busy||dirtyConfirmation||!live())return;
      const jobs=values();if(!jobs)return;const publishing=event.submitter===publish;
      let succeeded=false;
      dirtyConfirmation=showConfirmModal({title:publishing?'ยืนยันเผยแพร่ประกาศ':'ยืนยันบันทึกประกาศ',message:`${company.name} · ${jobs.length} ตำแหน่ง${publishing?' · เผยแพร่ให้นักศึกษาค้นหาได้ทันที':''}${job?.status==='published'?' · การแก้ไขมีผลกับประกาศที่เผยแพร่อยู่':''}`,parentModal:dialog.parent,returnFocus:publishing?publish:save,
        onConfirm:async()=>{
          if(!live()||ticket!==detailSerial)return;
          dialog.busy=true;save.disabled=publish.disabled=true;
          try{await api(job?`/job-postings/${job.id}`:`/${company.id}/jobs`,{method:job?'PATCH':'POST',body:job?{version:job.version,job:jobs[0]}:{jobPostings:jobs,...(publishing?{publish:true,confirmed:true}:{})}});if(live()&&ticket===detailSerial){succeeded=true;dialog.dirty=false;++summarySerial;summaryRequest=null;showToast(publishing?'เผยแพร่ประกาศแล้ว':'บันทึกประกาศแล้ว','success');}}
          catch(error){failure(error,dialog.message);throw error;}
          finally{dialog.busy=false;save.disabled=publish.disabled=false;}
        },
        onClose:()=>{dirtyConfirmation=null;if(succeeded)queueMicrotask(async()=>{if(!live()||ticket!==detailSerial)return;dialog.close();await load();if(live())await(job?openJob(job.id,opener):openCompany(company.id,'jobs',opener));});},
      });
    });
  }
  function editCompany(company, opener) {
    if (!canManage() || !live()) return;
    actions.close(); modalActions.close(); dialog.open(company ? 'แก้ไขข้อมูลสถานประกอบการ' : 'เพิ่มสถานประกอบการ', opener, () => { address?.dispose(); address = null; dialog.panel.classList.remove('f05-company-modal'); ++detailSerial; });
    dialog.panel.classList.add('f05-company-modal'); dialog.setContext('ข้อมูลติดต่อและที่ตั้งสถานประกอบการ');
    const ticket = ++detailSerial;
    const form = node('form', undefined, 'coop-workspace-form f05-company-editor'); form.id = `${prefix}-editor`;
    const inputs = {};
    const useCascade = !company || isRecruitAddressPath(company);
    for (const [key, label, max] of [['name', 'ชื่อสถานประกอบการ', 255], ['email', 'อีเมล', 254], ['phone', 'เบอร์โทรศัพท์', 32], ['addressNo', 'เลขที่', 50], ['moo', 'หมู่', 30], ['province', 'จังหวัด', 100], ['district', 'อำเภอ/เขต', 100], ['subdistrict', 'ตำบล/แขวง', 100]]) {
      const group = node('div', undefined, 'recruit-field'), labelNode = node('label', `${label}${key === 'moo' ? '' : ' *'}`), input = node('input'); input.name = key; input.id = `${prefix}-field-${key}`; input.value = company?.[key] || ''; input.maxLength = max; input.required = key !== 'moo';
      group.dataset.field = key;
      input.type = key === 'email' ? 'email' : key === 'phone' ? 'tel' : 'text'; if (key === 'email' && company) input.readOnly = true;
      if (key === 'name') input.minLength = 2; if (key === 'phone') input.minLength = 7;
      labelNode.htmlFor = input.id; group.append(labelNode);
      if (useCascade && ['province', 'district', 'subdistrict'].includes(key)) {
        const wrap = node('div', undefined, 'recruit-province-combobox'); input.autocomplete = 'off'; input.setAttribute('role', 'combobox'); input.setAttribute('aria-autocomplete', 'list'); input.setAttribute('aria-haspopup', 'listbox'); input.setAttribute('aria-expanded', 'false'); input.setAttribute('aria-controls', `${input.id}-options`);
        const toggle = button(''); toggle.append(icon('chevronRight')); toggle.classList.add('f05-address-toggle'); toggle.tabIndex = -1; toggle.setAttribute('aria-label', `เลือกรายชื่อ${label}`); wrap.append(input, toggle); group.append(wrap);
      } else group.append(input);
      const error = node('p', '', 'recruit-field__error'); error.id = `${input.id}-error`; error.setAttribute('aria-live', 'polite'); input.setAttribute('aria-describedby', error.id); group.append(error); form.append(group); inputs[key] = { input, error };
    }
    dialog.body.append(form, node('p', company ? 'อีเมลอ่านอย่างเดียว ข้อมูลคำร้องเดิมคงเป็นประวัติ' : 'การเพิ่มทะเบียนไม่ยืนยันอีเมล ไม่สร้างประกาศ และไม่ให้สิทธิ์ Magic Link อัตโนมัติ', 'coop-workspace-note'));
    if (!useCascade) dialog.body.append(node('p', 'ที่อยู่เดิมไม่ตรง Dataset จึงรักษาค่าเดิมไว้ให้แก้ไขโดยไม่ล้างข้อมูล', 'coop-workspace-note'));
    if (useCascade) address = mountRecruitAddressSearch(form, { fieldNames: { province: 'province', district: 'district', subdistrict: 'subdistrict' }, popupRoot: dialog.panel });
    const save = node('button', 'บันทึกข้อมูล', 'teacher-button teacher-button--primary'); save.type = 'submit'; save.setAttribute('form', form.id); dialog.footer.append(button('ยกเลิก', () => dialog.close()), save);
    form.addEventListener('input', () => { dialog.dirty = true; for (const { error, input } of Object.values(inputs)) { error.textContent = ''; input.removeAttribute('aria-invalid'); } }); form.addEventListener('change', () => dialog.dirty = true);
    form.addEventListener('submit', async event => {
      event.preventDefault(); address?.refresh(); if (dialog.busy || !live() || !form.reportValidity()) return;
      const values = Object.fromEntries(Object.entries(inputs).filter(([key]) => key !== 'email' || !company).map(([key, { input }]) => [key, input.value.trim()]));
      dialog.busy = true; save.disabled = true; for (const { input } of Object.values(inputs)) input.disabled = true;
      try {
        const result = await api(company ? `/${company.id}` : '', { method: company ? 'PATCH' : 'POST', body: { company: values, ...(company ? { version: company.version } : {}) } });
        if (!live() || ticket !== detailSerial) return;
        ++summarySerial; summaryRequest = null; // Refresh counts after the write, even if an older read is still pending.
        dialog.dirty = false; dialog.busy = false; dialog.close(); showToast('บันทึกทะเบียนสถานประกอบการแล้ว', 'success'); if (result.warning) showToast(result.warning, 'warning');
        if (!company) page = 1; await load(); if (live()) await openCompany(result.company.id, 'info', opener);
      } catch (error) {
        if (ticket !== detailSerial) return;
        failure(error, dialog.message);
        for (const item of error.data?.errors || []) { const key = item.path?.replace(/^company\./, ''), entry = inputs[key]; if (entry) { entry.error.textContent = item.message; entry.input.setAttribute('aria-invalid', 'true'); } }
      } finally { if (ticket === detailSerial) { dialog.busy = false; save.disabled = false; for (const { input } of Object.values(inputs)) input.disabled = false; address?.refresh(); } }
    });
  }
  async function openJob(id, opener) {
    actions.close(); modalActions.close(); dialog.open('รายละเอียดประกาศรับสมัครนักศึกษาสหกิจศึกษา', opener, () => { ++detailSerial; }); dialog.message.textContent = 'กำลังโหลดรายละเอียด...';
    const ticket = ++detailSerial;
    try {
      const value = await api(`/job-postings/${id}`); if (!live() || ticket !== detailSerial || !dialog.isOpen) return;
      const j = value.job; dialog.message.textContent = ''; dialog.setContext(value.company.name,'briefcase');
      const card = (title, className = '') => { const section=node('section',undefined,`f05-detail-card ${className}`);section.append(node('h3',title));dialog.body.append(section);return section; };
      const overview=card(j.title,'f05-job-overview');overview.append(node('p',value.company.name),badge(j.status),node('p',jobCategoryLabel(j.category),'f05-cell-secondary'));
      const metrics=node('div',undefined,'f05-job-metrics');
      for(const [label,content,image] of [['จำนวนที่รับ',`${j.quota} คน`,'person'],['ค่าตอบแทน',j.compensation_text,'info'],['วันทำงานต่อสัปดาห์',`${j.work_days_per_week} วัน`,'calendar'],['รูปแบบงาน',value.workModes.map(row=>({onsite:'On-site',work_from_home:'Work from Home',hybrid:'Hybrid'})[row.mode]).join(', '),'briefcase']]) {const metric=node('section');metric.append(icon(image),node('span',label),node('strong',content||'ไม่ระบุ'));metrics.append(metric);}
      dialog.body.append(metrics,jobCapacityNode(document,j));
      grid(card('ข้อมูลประกาศ'),[['วันที่ส่ง',dateText(j.submitted_at)],['วันหมดอายุ',dateText(j.expires_at)],['ยืนยันอีเมลชุดประกาศ',value.submission?.verification_status==='verified'?'ยืนยันแล้ว':'ยังไม่ยืนยัน']]);
      card('รายละเอียดงาน').append(node('p',j.description,'f05-job-description'));
      if(j.rejection_reason)card('เหตุผลไม่อนุมัติ').append(node('p',j.rejection_reason,'f05-job-description'));
      const related=card('ประกาศอื่นในชุดการยื่นเดียวกัน');
      const siblings = value.jobs.filter(row => row.id !== id);
      if (!siblings.length) related.append(node('p', 'ไม่มีประกาศอื่นในชุดนี้'));
      for (const row of siblings) related.append(button(`${row.title} · ${jobStatuses[row.status]}`, () => openJob(row.id, opener)));
      const history=card('ประวัติการพิจารณา'); if (!value.reviews.length) history.append(node('p', 'ยังไม่มีประวัติการพิจารณา'));
      for (const r of value.reviews) history.append(node('p', `${r.actor_display_name || (r.staff ? `${r.staff.first_name} ${r.staff.last_name}` : 'เจ้าหน้าที่')} · ${r.actor_role === 'super_admin' ? 'ผู้ดูแลระบบ' : 'เจ้าหน้าที่'} · ${dateText(r.createdAt)} · ${r.decision === 'approve' ? 'อนุมัติ' : 'ไม่อนุมัติ'}${r.reason ? ` · ${r.reason}` : ''}`,'f05-job-description'));
      if (value.review_notice) dialog.body.append(node('p', value.review_notice, 'coop-workspace-note'));
      dialog.footer.append(button('ปิด', () => dialog.close()));
      appendMutationButtons(value,'job',id,opener);
      if (value.can_edit) dialog.footer.append(button('แก้ไขประกาศ',()=>editJobs(value.company,j,opener)));
      if (value.source === 'authenticated_management') dialog.body.append(node('p','ประกาศเพิ่มโดยเจ้าหน้าที่/ผู้ดูแล สามารถเผยแพร่ได้โดยตรง สถานะอีเมลยังแสดงตามหลักฐานจริง','coop-workspace-note'));
      if (value.can_review || value.can_publish) for (const [action, label] of [['reject', 'ไม่อนุมัติ'], ['publish', 'เผยแพร่ประกาศ']]) {
        if(action==='reject'&&!value.can_review)continue;
        const b = button(label, () => {
          if (dialog.busy || dirtyConfirmation) return;
          dirtyConfirmation = showConfirmModal({ title: label, message: `${label}ประกาศ ${j.title}`, parentModal: dialog.parent,
            reasonLabel: action === 'reject' ? 'เหตุผลไม่อนุมัติ (จำเป็น)' : '', returnFocus: b,
            onConfirm: async reason => {
              if (action === 'reject' && !reason?.trim()) throw Error('กรุณาระบุเหตุผล');
              dialog.busy = true;
              try { await api(`/job-postings/${id}/${action}`, { method: 'POST', body: { version:j.version,...(action === 'reject' ? { reason } : value.can_publish ? {confirmed:true} : {}) } });
                if (!live() || ticket !== detailSerial) return;
                ++summarySerial; summaryRequest = null;
                showToast('บันทึกผลพิจารณาแล้ว', 'success');
              } catch (error) { failure(error, dialog.message); throw error; }
              finally { dialog.busy = false; }
            },
            onClose: () => { dirtyConfirmation = null; queueMicrotask(async () => { if (live() && ticket === detailSerial) { dialog.close(); await load(); if (live()) await openJob(id, opener); } }); },
          });
        }, action === 'publish'); dialog.footer.append(b);
      }
    } catch (error) { if (ticket === detailSerial) failure(error, dialog.message); }
  }
  function apply() { if (busy) return; page = 1; syncTabs(); load(); }
  form.addEventListener('submit', event => { event.preventDefault(); apply(); });
  for (const control of [province, verified, status, category]) control.addEventListener('change', apply);
  target.addEventListener('beforeunload', event => { if (dialog.dirty || dialog.busy || dirtyConfirmation) { event.preventDefault(); event.returnValue = ''; } }, { signal: lifecycle.signal });
  function reset() { ++serial; ++detailSerial; ++summarySerial; listAbort?.abort(); listAbort = null; summaryRequest = null; disposed = true; active = false; busy = false; data = null; moderationView?.dispose();moderationView=null; lifecycle.abort(); dirtyConfirmation?.(); dirtyConfirmation = null; address?.dispose(); address = null; dialog.dispose(); actions.dispose(); modalActions.dispose(); root.replaceChildren(); root.classList.remove('f05-workspace'); }
  syncTabs(); controls();
  return { load, dispose: reset, canLeave: () => !dialog.isOpen && !dialog.busy && !dirtyConfirmation,
    setActive(value, jobs = false) {
      if (!live()) return;
      const wasActive = active; active = value;
      if (!value) { ++serial; ++summarySerial; listAbort?.abort(); listAbort = null; summaryRequest = null; busy = false; data = null; moderationView?.dispose();moderationView=null;results.replaceChildren(); summary.replaceChildren(); summaryMessage.replaceChildren(); pagination.replaceChildren(); actions.close(); return; }
      // Hash navigation still belongs to the existing Staff/Admin router. Only
      // the local tab is persisted in the page URL; no API parameters change.
      if (wasActive && lastRoute === target.location.href) return;
      const next = jobs ? 'jobs' : routeTab();
      if (next !== tab) { moderationView?.dispose(); moderationView=null; tab=next; page=1; syncTabs(); }
      lastRoute = target.location.href; load();
    },
  };
}
