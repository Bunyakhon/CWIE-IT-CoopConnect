import { jobCapacityNode } from './jobCapacityView.js';
import { readWithRecovery } from '../api/readWithRecovery.js';
import { studentDirectoryUi } from './studentDirectoryUi.js';
import { mountStaffTeacherActions } from './staffTeacherActions.js';
import { createJobCard } from './studentJobRecommendations.js';
import { populateJobCategorySelect, jobCategoryLabel } from '../data/jobCategories.js';
import {renderRecommendationSummary,mountPublishedRecommendations} from './recommendationView.js';

export function mountStudentCompanyDirectory({ document, request, getToken, canWrite, onBrowse, onJobRequest, onUnauthorized }) {
  const panel = document.getElementById('panel-job-matching'), ui = studentDirectoryUi(document), { node, button, field, grid, pager, table, icon, stack } = ui;
  const token = () => getToken(), header = panel.querySelector('.panel-header');
  let active = false, tab = 'matching', serial = 0, summarySerial = 0, detailSerial = 0, page = 1, loading = false, browserLoaded = false, session = null, applied = {}, paused = false;
  const alive = ticket => !paused && !!session && session === token() && (ticket === undefined || ticket === serial);
  const summary = node('div', undefined, 'coop-workspace-summary s16-summary'), summaryNote = node('p', undefined, 's16-summary-note'), tabs = node('nav', undefined, 'coop-workspace coop-workspace-tabs student-company-tabs'); tabs.setAttribute('aria-label', 'ค้นหาสถานประกอบการ');
  const matching = node('div'), browser = document.getElementById('jobBrowserTitle').closest('section');
  const original = [...panel.children].filter(child => child !== header && child !== browser);
  for (const child of original) matching.append(child);
  matching.id = 'studentMatchingTab'; browser.id = 'studentJobBrowserTab';
  const directory = node('section', undefined, 'coop-workspace s16-directory'); directory.id = 'studentCompanyDirectoryTab';
  browser.classList.add('s16-directory');
  const form = node('form', undefined, 'coop-workspace-filters'), q = field(form, 'q', 'ชื่อบริษัท / จังหวัด / ตำแหน่งงาน'), province = field(form, 'province', 'จังหวัด', [['', 'ทุกจังหวัด']]);
  const category = field(form, 'category', 'หมวดหมู่งาน', [['', 'ทุกหมวดหมู่']]); populateJobCategorySelect(category);
  // Both legacy hiring options used the same published-only backend predicate.
  const search = node('button', 'ค้นหา', 'teacher-button teacher-button--primary'); search.type = 'submit';
  const message = node('p'), list = node('div'), pages = node('div', undefined, 'coop-workspace-pager'); message.setAttribute('role', 'status'); message.setAttribute('aria-live', 'polite');
  form.append(search, button('ล้างตัวกรอง', () => { form.reset(); apply(); })); directory.append(form, message, list, pages);
  ui.toolbar(form);
  ui.toolbar(browser.querySelector('form'));
  panel.append(summary, summaryNote, tabs, matching, directory, browser);
  const tabButtons = new Map(), targets = { matching, companies: directory, jobs: browser };
  const browserScope = node('div', undefined, 'job-matching-note'); browser.prepend(browserScope);
  let dialog = ui.modal(panel.querySelector('h2')); panel.querySelector('h2').tabIndex = -1;
  const actions = mountStaffTeacherActions({ document, target: document.defaultView, getToken, id: 'studentDirectoryActions', className: 'coop-action-menu s16-action-menu', available: () => active && alive() && !dialog.isOpen, onError: e => error(e) });
  function rowActions(label, items) {
    const more = ui.moreButton(label, () => actions.open(more, () => items(more)));
    more.classList.add('s16-more'); more.setAttribute('aria-controls', 'studentDirectoryActions'); return more;
  }
  const companyHeaders = ['ลำดับ', 'ชื่อสถานประกอบการ', 'จังหวัด / อำเภอ', 'จำนวนประกาศที่เปิดรับ', 'ความคิดเห็นแนะนำสถานประกอบการ', 'การดำเนินการ'];
  function renderCompanies(rows = [], pagination, state) {
    table(list, companyHeaders, rows.map((company, index) => {
      const name = node('div', undefined, 's16-company-name'); name.append(icon('building'), stack(company.name, null, company.development_data ? company.development_label : null));
      const recommendations = node('section', undefined, 's16-recommendations'); renderRecommendationSummary(recommendations, company.recommendations);
      const hiring=node('div');hiring.append(node('span',`${company.published_job_count ?? 0} ประกาศ`),jobCapacityNode(document,company));
      return [String((pagination.page - 1) * pagination.pageSize + index + 1), name, stack(company.province, company.district), hiring, recommendations,
        rowActions(`การดำเนินการ ${company.name}`, opener => [
          { label: 'ดูรายละเอียดสถานประกอบการ', icon: 'eye', run: () => openCompany(company, opener) },
          { label: 'ดูประกาศรับสมัครงาน', icon: 'briefcase', run: () => openCompany(company, opener, 'jobs') },
          { label: 'ดูความคิดเห็นนักศึกษา', icon: 'documents', run: () => openCompany(company, opener, 'recommendations') },
        ])];
    }), 'สถานประกอบการที่เปิดให้ค้นหา', 'companies', state);
  }
  for (const [key, label] of [['matching', 'งานแนะนำสำหรับคุณ'], ['companies', 'ค้นหาสถานประกอบการ'], ['jobs', 'ประกาศรับสมัครงาน']]) {
    const b = button(label, () => selectTab(key)); b.id = `studentDirectoryTab-${key}`; b.setAttribute('role', 'tab'); b.setAttribute('aria-controls', targets[key].id);
    targets[key].setAttribute('role', 'tabpanel'); targets[key].setAttribute('aria-labelledby', b.id);
    b.addEventListener('keydown', event => {
      const keys = Object.keys(targets), index = keys.indexOf(key);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? keys.length - 1 : event.key === 'ArrowRight' ? (index + 1) % keys.length : event.key === 'ArrowLeft' ? (index - 1 + keys.length) % keys.length : null;
      if (next === null) return; event.preventDefault(); selectTab(keys[next]); tabButtons.get(keys[next]).focus();
    });
    tabs.append(b); tabButtons.set(key, b);
  }
  tabs.setAttribute('role', 'tablist');
  function selectTab(value, { load = true } = {}) {
    actions.close();
    tab = value; for (const [key, target] of Object.entries(targets)) { target.hidden = key !== tab; const control = tabButtons.get(key); control.setAttribute('aria-pressed', String(key === tab)); control.setAttribute('aria-selected', String(key === tab)); control.tabIndex = key === tab ? 0 : -1; }
    // Matching DOM and ranked results stay mounted. No analysis is triggered.
    if (!active || !load) return;
    if (tab === 'companies' && !loading) loadDirectory();
    if (tab === 'jobs' && !browserLoaded) { browserLoaded = true; onBrowse(); }
  }
  function error(error, where = message) {
    if (session !== token()) { reset(); return; }
    if ([401, 403].includes(error.status)) { reset(); onUnauthorized(error); return; }
    where.textContent = error.message || 'โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่'; where.setAttribute('role', 'alert');
  }
  async function summaryLoad(ticket) {
    summary.replaceChildren(node('p', 'กำลังโหลดภาพรวม...'));
    try {
      const result = await request('/api/student-companies/summary'); if (!alive() || ticket !== summarySerial) return;
      summary.replaceChildren(); for (const [key, label, image] of [['companies', 'สถานประกอบการ', 'building'], ['jobs', 'ประกาศเปิดรับสมัคร', 'briefcase'], ['provinces', 'จังหวัดที่มีสถานประกอบการ', 'catalog']]) { const card = node('article'), text = node('div'); text.append(node('span', label), node('strong', result[key])); card.append(icon(image), text); summary.append(card); }
      const previous = province.value; province.replaceChildren(); for (const value of ['', ...result.province_options]) { const o = node('option', value || 'ทุกจังหวัด'); o.value = value; province.append(o); } province.value = previous;
      summaryNote.textContent = result.notice;
    } catch (e) { if (alive() && ticket === summarySerial) { summary.replaceChildren(node('p', 'ยังโหลดภาพรวมไม่ได้', 'coop-workspace-note')); if ([401, 403].includes(e.status)) error(e); } }
  }
  async function loadDirectory(nextPage = page) {
    if (!active || !alive() || loading) return;
    const ticket = ++serial; loading = true; actions.close(); renderCompanies([], null, { title: 'กำลังค้นหาสถานประกอบการ', description: 'กรุณารอสักครู่', kind: 'loading', name: 'refresh' }); pages.replaceChildren(); list.setAttribute('aria-busy', 'true'); message.textContent = 'กำลังค้นหาสถานประกอบการ...';
    for (const input of form.elements) input.disabled = true;
    try {
      const path = '/api/student-companies?' + new URLSearchParams({ ...applied, page: nextPage });
      const result = await readWithRecovery(() => request(path), () => active && alive(ticket)); if (!alive(ticket)) return;
      page = result.pagination.page;
      const filtered = Object.values(applied).some(Boolean);
      renderCompanies(result.items, result.pagination, { title: filtered ? 'ไม่พบสถานประกอบการตามตัวกรอง' : 'ยังไม่มีสถานประกอบการที่เปิดให้ค้นหา', description: filtered ? 'ลองเปลี่ยนคำค้นหาหรือล้างตัวกรอง' : 'รายการจะแสดงเมื่อมีประกาศเผยแพร่ที่ยังไม่หมดอายุตามสิทธิ์', name: 'search' });
      message.textContent = '';
      pager(pages, result, next => loadDirectory(next));
    } catch (e) { if (alive(ticket)) { renderCompanies([], null, { title: 'โหลดสถานประกอบการไม่สำเร็จ', description: 'ตรวจสอบสถานะการเชื่อมต่อ', kind: 'error', name: 'warning' }); error(e); } }
    finally { if (ticket === serial) { loading = false; list.setAttribute('aria-busy', 'false'); for (const input of form.elements) input.disabled = false; } }
  }
  function apply() { if (loading) return; applied = { q: q.value.trim(), province: province.value, category: category.value }; page = 1; loadDirectory(); }
  form.addEventListener('submit', event => { event.preventDefault(); apply(); });
  for (const input of [province, category]) input.addEventListener('change', apply);
  async function openCompany(company, opener, initialTab = 'info') {
    if (!active || !alive()) return;
    dialog.open('รายละเอียดสถานประกอบการ', opener, () => ++detailSerial); const ticket = ++detailSerial;
    dialog.message.textContent = 'กำลังโหลดรายละเอียด...';
    try {
      const result = await request(`/api/student-companies/${encodeURIComponent(company.id)}`); if (!alive() || ticket !== detailSerial || !dialog.isOpen) return;
      const c = result.company, tabbar = node('div', undefined, 'coop-workspace-tabs student-company-tabs'), body = node('div'); let subSerial = 0;
      dialog.message.textContent = ''; dialog.body.append(node('h3', c.name), tabbar, body); dialog.footer.append(button('ปิด', () => dialog.close()));
      async function show(which, currentPage = 1) {
        const sub = ++subSerial; body.replaceChildren(); body.classList.toggle('student-job-card-list', which === 'jobs'); for (const b of tabbar.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.tab === which));
        if (which === 'info') {
          grid(body, [['สถานประกอบการ', c.name], ['จังหวัด / อำเภอ', [c.district, c.province].filter(Boolean).join(' · ')], ['โทรศัพท์ที่เปิดเผยได้', c.contact?.phone], ['อีเมลที่เปิดเผยได้', c.contact?.email], ['ที่อยู่ที่เปิดเผยได้', c.contact?.office_address]]);
          if (c.contact?.source?.type === 'company_website') {
            try { const website = new URL(c.contact.website); if (website.protocol === 'https:') { const link = node('a', website.hostname, 'teacher-button'); link.href = website.href; link.target = '_blank'; link.rel = 'noopener noreferrer'; body.append(link, node('p', 'ข้อมูลติดต่อทั่วไปจากเว็บไซต์บริษัท ไม่ใช่การยืนยันผู้ติดต่อ HR หรือการเปิดรับปัจจุบัน', 'coop-workspace-note')); } } catch { /* Ignore malformed legacy contact URLs. */ }
          }
          if (c.development_data) body.append(node('p', c.development_label, 'job-development-label'));
          body.append(node('p', 'แสดงบริษัทที่มีประกาศเผยแพร่และยังไม่หมดอายุตามสิทธิ์ กรุณาติดต่อสอบถามการเปิดรับก่อนยื่นคำร้อง', 'coop-workspace-note'));
          body.append(button('ดูประกาศในหน้าค้นหางาน', () => { dialog.close(); browserScope.replaceChildren(node('span', `ประกาศของ ${c.name} `), button('ทุกสถานประกอบการ', () => { browserScope.replaceChildren(); onBrowse(null); })); selectTab('jobs', { load: false }); browserLoaded = true; onBrowse(c); })); return;
        }
        if(which==='recommendations'){mountPublishedRecommendations({root:body,request,path:`/api/student-companies/${encodeURIComponent(c.id)}/recommendations`,live:()=>alive()&&ticket===detailSerial&&sub===subSerial&&dialog.isOpen,onError:e=>{if([401,403].includes(e.status))error(e);}});return;}
        body.append(node('p', 'กำลังโหลดข้อมูล...'));
        try {
          const path = `/api/student-companies/${encodeURIComponent(c.id)}/${which === 'jobs' ? 'jobs' : 'recommendations'}?${new URLSearchParams({ page: currentPage })}`;
          const result = await readWithRecovery(() => request(path), () => alive() && ticket === detailSerial && sub === subSerial && dialog.isOpen);
          if (!alive() || ticket !== detailSerial || sub !== subSerial || !dialog.isOpen) return;
          body.replaceChildren();
          if (which === 'jobs') {
            for (const job of result.items) {
              const card = createJobCard(job, { recommendation: false, canWrite: canWrite() });
              card.querySelector('[data-job-posting-id]')?.addEventListener('click', event => { event.stopPropagation(); const b = event.currentTarget; dialog.close(); onJobRequest(b); }); body.append(card);
            }
            if (!result.items.length) body.append(node('p', 'ไม่มีประกาศที่ยังเปิดรับ'));
          } else {
            // Reserved for a publication policy that explicitly permits these fields.
            for (const item of result.items || []) { const card = node('article'); card.append(node('strong', 'นักศึกษาสหกิจศึกษา · ไม่เปิดเผยชื่อ'), node('p', ({ recommended: 'แนะนำ', not_recommended: 'ไม่แนะนำ', unsure: 'ไม่แน่ใจ' })[item.recommendation]), node('p', item.reason)); body.append(card); }
            if (!(result.items || []).length) body.append(node('p', 'ยังไม่มีความคิดเห็นที่เปิดเผยได้'));
          }
          const pagination = node('div', undefined, 'coop-workspace-pager'); body.append(pagination); if (result.pagination) pager(pagination, result, next => show(which, next));
        } catch (e) { if (ticket === detailSerial && sub === subSerial && alive()) { body.replaceChildren(node('p', e.message || 'ข้อมูลส่วนนี้ยังไม่พร้อมใช้งาน')); if ([401, 403].includes(e.status)) error(e); } }
      }
      for (const [key, label] of [['info', 'ข้อมูลทั่วไป'], ['jobs', 'ประกาศงาน'], ['recommendations', 'ความคิดเห็นจากรุ่นพี่']]) { const b = button(label, () => show(key)); b.dataset.tab = key; tabbar.append(b); } show(initialTab);
    } catch (e) { if (ticket === detailSerial && alive()) error(e, dialog.message); }
  }
  function openJob(job, opener) {
    if (!active || !alive()) return;
    dialog.open('รายละเอียดประกาศรับสมัครงาน', opener, () => ++detailSerial);
    const card = createJobCard(job, { recommendation: false, canWrite: canWrite(), onCompanyDetails: (company) => openCompany(company, opener) });
    card.querySelector('details').open = true;
    card.querySelector('[data-job-posting-id]')?.addEventListener('click', event => { event.stopPropagation(); dialog.close(); onJobRequest(event.currentTarget); });
    dialog.message.textContent = ''; dialog.body.append(card); dialog.footer.append(button('ปิด', () => dialog.close()));
  }
  function renderJobBrowser(root, result, { state, filtered = false } = {}) {
    actions.close();
    const headers = ['ลำดับ', 'ตำแหน่งงาน / ชื่อสถานประกอบการ', 'จังหวัด', 'หมวดหมู่งาน', 'จำนวนรับ', 'ค่าตอบแทน', 'รูปแบบการทำงาน', 'สถานะ', 'การดำเนินการ'];
    const modes = { onsite: 'On-site', hybrid: 'Hybrid', work_from_home: 'Work from Home' };
    table(root, headers, (result?.jobs || []).map((job, index) => {
      const name = stack(job.title, job.company?.name, job.development_data ? job.development_label : null);
      const workModes = node('div', undefined, 's16-work-modes');
      for (const { mode } of job.workModes || []) workModes.append(node('span', modes[mode] || mode));
      if (!workModes.children.length) workModes.textContent = 'ไม่ระบุ';
      const status = node('div', undefined, 's16-job-status'); status.append(node('span', 'เผยแพร่แล้ว', 's16-status'));
      if (job.hiring_status === 'UNKNOWN / UNVERIFIED') status.append(node('small', 'ยังไม่ยืนยันการเปิดรับ'));
      const reason = !canWrite() ? 'บัญชีนี้ยังไม่สามารถยื่นคำร้องสหกิจศึกษาได้' : job.capacity?.remaining===0 ? 'จำนวนรับเต็มแล้ว' : !job.company?.id || job.selectable !== true ? 'ประกาศนี้ยังไม่พร้อมให้ยื่นคำร้อง' : '';
      const more = rowActions(`การดำเนินการ ${job.title || 'ประกาศงาน'}`, opener => [
        { label: 'ดูรายละเอียดประกาศ', icon: 'eye', run: () => openJob(job, opener) },
        { label: 'ดูข้อมูลสถานประกอบการ', icon: 'briefcase', disabled: !job.company?.id, reason: !job.company?.id ? 'ยังไม่มีข้อมูลสถานประกอบการ' : '', run: () => openCompany(job.company, opener) },
        { label: 'ยื่นคำร้องสหกิจศึกษา', icon: 'clipboardCheck', tone: 'success', disabled: !!reason, reason, run: () => {
          const write = button('ยื่นคำร้องสหกิจศึกษา'); write.dataset.jobPostingId = job.job_posting_id;
          write.dataset.companyName = job.company?.name || ''; write.dataset.jobTitle = job.title || ''; onJobRequest(write);
        } },
      ]);
      return [String((result.page - 1) * result.limit + index + 1), name, job.company?.province, jobCategoryLabel(job.category), jobCapacityNode(document,job), job.compensation_text || 'ไม่ระบุ', workModes, status, more];
    }), 'ประกาศรับสมัครงานทั้งหมด', 'jobs', state || { title: filtered ? 'ไม่พบประกาศตามตัวกรอง' : 'ยังไม่มีประกาศที่เปิดให้ค้นหา', description: filtered ? 'ลองเปลี่ยนคำค้นหาหรือล้างตัวกรอง' : 'รายการจะแสดงเมื่อมีประกาศเผยแพร่ตามสิทธิ์', name: 'search' });
  }
  function renderJobPages(root, result, onPage) {
    pager(root, { items: result.jobs, pagination: { page: result.page, pageSize: result.limit, totalItems: result.total, totalPages: Math.ceil(result.total / result.limit) } }, onPage);
  }
  function reset() { actions.close(); paused = true; active = false; session = null; ++serial; ++summarySerial; ++detailSerial; loading = false; browserLoaded = false; page = 1; applied = {}; form.reset(); for (const input of form.elements) input.disabled = false; province.replaceChildren(); const option = node('option', 'ทุกจังหวัด'); option.value = ''; province.append(option); renderCompanies(); pages.replaceChildren(); summary.replaceChildren(); summaryNote.textContent = ''; message.textContent = ''; browserScope.replaceChildren(); dialog.dispose(); dialog = ui.modal(panel.querySelector('h2')); }
  renderCompanies();
  selectTab('matching', { load: false });
  return { openCompany, renderJobBrowser, renderJobPages, reset, canLeave: () => !dialog.isOpen,
    setActive(value) { active = value; if (!value) { actions.close(); ++serial; loading = false; for (const input of form.elements) input.disabled = false; return; } if (!getToken()) return;
      if (session && session !== getToken()) { reset(); return; } session = getToken(); paused = false; summaryLoad(++summarySerial); selectTab(tab); },
  };
}
