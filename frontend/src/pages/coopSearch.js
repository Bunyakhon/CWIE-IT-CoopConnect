import { workspaceUi, coopStatuses } from './coopWorkspaceUi.js';
import { mountTeacherSearchToolbar } from './teacherSearchToolbar.js';
import { mountTeacherListView } from './teacherListView.js';
import { academicPeriodText, studentIdentity } from './teacherListView.js';
import { renderWorkLocation } from './workLocationView.js';
import {renderRecommendationSummary,mountPublishedRecommendations} from './recommendationView.js';
import { teacherIcon, decorateTeacherButton } from './teacherUi.js';
import { teacherStatusBadge } from './teacherStatus.js';
import { mountConsentDocuments } from './studentConsentDocuments.js';
import { createTeacherListPresentation } from './teacherListPresentation.js';

let instance = 0;
export function mountCoopSearch({ root, request, getToken, onUnauthorized = () => {} }) {
  const document = root.ownerDocument, ui = workspaceUi(document), { node, button, grid, table, pager } = ui, token = getToken();
  const teacher = document.body.dataset.workflowRole === 'teacher';
  let disposed = false, active = false, serial = 0, detailSerial = 0, busy = false, tab = 'students', page = 1, data = null;
  let phase = 'loading', overview = null, presentation, consentDetails;
  const live = () => !disposed && !!token && getToken() === token;
  root.classList.add('coop-workspace'); root.replaceChildren(node('h1', 'ค้นหาข้อมูลสหกิจศึกษา'), node('p', 'ค้นหานักศึกษาและสถานประกอบการตามขอบเขตสิทธิ์ · อ่านอย่างเดียว'));
  if (teacher) {
    root.classList.add('teacher-t03');
    const heading = node('header', undefined, 'teacher-heading teacher-t03-heading'), symbol = node('span', undefined, 'teacher-workspace-symbol'), text = node('div');
    symbol.append(teacherIcon(document, 'search')); text.append(root.firstElementChild, node('p', 'ค้นหานักศึกษาและสถานประกอบการในขอบเขตความรับผิดชอบ'));
    root.replaceChildren(heading); heading.append(symbol, text);
  }
  const cards = node('div', undefined, 'coop-workspace-summary'), tabs = node('div', undefined, 'coop-workspace-tabs'), statusLabel = node('label', 'สถานะคำร้อง'), status = node('select');
  for (const [value, label] of [['', 'ทุกสถานะ'], ...Object.entries(coopStatuses)]) { const option = node('option', label); option.value = value; status.append(option); } statusLabel.append(status);
  const message = node('p'); message.setAttribute('role', 'status'); message.setAttribute('aria-live', 'polite'); message.id = `t03-result-${++instance}`;
  if (teacher) message.className = 'teacher-t03-message';
  const rows = node('div'), pages = node('div', undefined, 'coop-workspace-pager'), anchor = node('div'); anchor.id = `t03-anchor-${instance}`;
  const filterCard = teacher ? node('section', undefined, 'teacher-workspace-card teacher-t03-filter') : null;
  const resultCard = teacher ? node('section', undefined, 'teacher-workspace-card teacher-t03-results') : null;
  const resultHeading = teacher ? node('h2', 'ผลการค้นหานักศึกษา', 'teacher-t03-results-heading') : null;
  const sortNote = teacher ? node('p', 'รายชื่อสถานประกอบการเรียงตามชื่อ · ตัวเลือกใหม่สุด/เก่าสุดใช้กับปีและภาคเรียนของนักศึกษาในรายละเอียด', 'coop-workspace-note teacher-t03-sort-note') : null;
  if (teacher) {
    const filterHeading = node('h2', undefined, 'teacher-t03-filter-heading'); filterHeading.append(teacherIcon(document, 'filter'), node('span', 'ค้นหาและกรองข้อมูล'));
    filterCard.append(filterHeading, statusLabel, anchor); resultCard.append(resultHeading, message, rows, pages);
    resultCard.id = `t03-panel-${instance}`; resultCard.setAttribute('role', 'tabpanel'); resultHeading.id = `t03-heading-${instance}`;
    filterCard.setAttribute('aria-label', 'ค้นหาและกรองข้อมูล'); rows.className = 'teacher-t03-rows';
    root.append(cards, node('p', 'อ่านอย่างเดียวตามขอบเขตสิทธิ์ · ภาพรวมนับนักศึกษาไม่ซ้ำ และนับเฉพาะทะเบียนบริษัทที่มี Company ID · รายการเก่าที่ไม่มี Company ID เป็น Historical Snapshot แยกตามคำร้อง ไม่รวมจากชื่อที่ตรงกัน', 'coop-workspace-note teacher-t03-scope'), tabs, filterCard, resultCard);
  } else root.append(cards, node('p', 'รายการเก่าที่ไม่มี Company ID จะแสดงเป็นประวัติแยกตามคำร้อง และไม่นับเป็นทะเบียนบริษัท', 'coop-workspace-note'), tabs, statusLabel, anchor, message, rows, pages);
  const dialog = ui.modal(root);
  if (teacher) dialog.panel.classList.add('teacher-t03-dialog');
  let listView;
  const toolbar = mountTeacherSearchToolbar({ document, anchor, status, includeProvince: teacher, includeJobCategory: true, placeholder: 'ชื่อ / รหัสนักศึกษา / บริษัท / ตำแหน่ง / จังหวัด', onApply: () => { page = 1; load(); }, pageSize: () => listView?.pageSize || 10 });
  listView = mountTeacherListView({ document, summary: toolbar.summary, menu: `coop-search`, label: 'ผลการค้นหาสหกิจศึกษา', onChange: draw,
    defaultView: teacher ? 'table' : 'card', onSort: () => { page = 1; load(); }, onPageSize: () => { page = 1; load(); } });
  if (teacher) {
    const bar = toolbar.summary.closest('.teacher-results-bar'), title = node('div', undefined, 'teacher-t03-result-title');
    resultCard.prepend(bar); title.append(resultHeading, toolbar.summary); bar.prepend(title);
    sortNote.id = `t03-sort-note-${instance}`; bar.after(sortNote);
    presentation = createTeacherListPresentation({ document, list: rows, message, onRetry: () => load(), emptyTitle: 'ไม่พบข้อมูลนักศึกษา', emptyDescription: 'ยังไม่มีข้อมูลในขอบเขตสิทธิ์' });
  }
  const retry = button('ลองโหลดอีกครั้ง', () => load()); retry.hidden = true; message.after(retry);
  const tabButtons = new Map();
  for (const [value, label] of [['students', 'ค้นหานักศึกษาสหกิจศึกษา'], ['companies', 'ค้นหาสถานประกอบการ']]) {
    const b = button(teacher && value === 'students' ? 'ค้นหานักศึกษา' : label, () => { if (busy) return; tab = value; page = 1; syncTabs(); load(); }); b.setAttribute('role', 'tab'); tabs.append(b); tabButtons.set(value, b);
    if (teacher) {
      decorateTeacherButton(document, b, value === 'students' ? 'graduationCap' : 'building'); b.id = `t03-tab-${instance}-${value}`; b.setAttribute('aria-controls', resultCard.id);
      b.addEventListener('keydown', event => {
        const next = event.key === 'Home' ? 'students' : event.key === 'End' ? 'companies' : ['ArrowLeft', 'ArrowRight'].includes(event.key) ? value === 'students' ? 'companies' : 'students' : null;
        if (!next || busy) return; event.preventDefault(); tabButtons.get(next).focus(); tabButtons.get(next).click();
      });
    }
  }
  tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', 'ประเภทข้อมูลสหกิจศึกษา');
  function syncTabs() {
    for (const [value, b] of tabButtons) { b.setAttribute('aria-selected', String(value === tab)); if (teacher) b.tabIndex = value === tab ? 0 : -1; }
    if (teacher) {
      resultCard.setAttribute('aria-labelledby', tabButtons.get(tab).id);
      resultHeading.replaceChildren(teacherIcon(document, tab === 'students' ? 'graduationCap' : 'building'), node('span', tab === 'students' ? 'ผลการค้นหานักศึกษา' : 'ผลการค้นหาสถานประกอบการ'));
      toolbar.setPlaceholder(tab === 'students' ? 'ชื่อ-นามสกุล รหัสนักศึกษา หรือบริษัท' : 'ชื่อสถานประกอบการ จังหวัด หรือตำแหน่งงาน');
      sortNote.hidden = tab !== 'companies';
      const sort = resultCard.querySelector('#coop-search-sort'), sortLabel = resultCard.querySelector('label[for="coop-search-sort"]');
      if (sortLabel) sortLabel.lastChild.textContent = tab === 'students' ? ' เรียงลำดับ' : ' เรียงปีของนักศึกษา';
      if (sort) { if (tab === 'companies') sort.setAttribute('aria-describedby', sortNote.id); else sort.removeAttribute('aria-describedby'); }
    }
  }
  function query(extra = {}) { return { ...toolbar.query(), status: status.value, sort: listView.sort, page_size: listView.pageSize, ...extra }; }
  async function api(path) { return (await request(path)).data; }
  function failure(error, destination = message) {
    if (!live()) return;
    if (error.status === 401 || (!teacher && error.status === 403)) { dispose(); onUnauthorized(error); return; }
    destination.textContent = error.message || 'โหลดข้อมูลไม่สำเร็จ กรุณาลองใหม่'; destination.setAttribute('role', 'alert');
  }
  function controls() {
    toolbar.setBusy(busy || !live()); toolbar.setLoading(busy); listView.setBusy(busy || !live()); for (const b of tabButtons.values()) b.disabled = busy || !live();
    if (teacher) {
      rows.setAttribute('aria-busy', String(busy)); rows.querySelectorAll('button').forEach(b => { b.disabled = busy || !live(); });
      pages.querySelectorAll('button').forEach(b => { b.disabled = busy || !live() || !data?.items.length || b.dataset.pageDisabled === 'true'; });
    }
  }
  async function load() {
    if (!active || !live() || busy) return;
    const ticket = ++serial; busy = true; data = null; controls(); rows.replaceChildren(); pages.replaceChildren(); retry.hidden = true;
    message.textContent = 'กำลังค้นหา...'; toolbar.loading();
    if (teacher) { phase = 'loading'; overview = null; message.setAttribute('role', 'status'); drawOverview(); draw(); }
    else cards.replaceChildren(node('p', 'กำลังโหลดภาพรวม...'));
    try {
      const [result, summary] = await Promise.all([api(`/${tab}?${new URLSearchParams(query({ page }))}`), api('/summary')]);
      if (!live() || ticket !== serial) return;
      data = result; page = result.pagination.page;
      if (teacher) { phase = 'ready'; overview = summary; drawOverview(); }
      else { cards.replaceChildren(); for (const [key, label] of [['students', 'นักศึกษาในขอบเขตสิทธิ์'], ['companies', 'ทะเบียนบริษัทที่เกี่ยวข้อง'], ['in_progress', 'กำลังปฏิบัติงาน']]) { const card = node('article', label); card.append(node('strong', summary[key])); cards.append(card); } }
      toolbar.update(result); message.textContent = tab === 'students' ? 'แสดงแยกตามคำร้องและปี/ภาคเรียนเดียวกัน · ภาพรวมนับนักศึกษาไม่ซ้ำ' : 'บริษัทเชื่อมด้วย Company ID · ประวัติที่ไม่มี ID แยกตามคำร้อง';
      draw();
    } catch (error) { if (ticket === serial && live()) { failure(error); if (teacher && live()) { phase = 'error'; data = null; overview = null; drawOverview(); draw(); } else if (!teacher) { cards.replaceChildren(); retry.hidden = false; } } }
    finally { if (ticket === serial) { busy = false; controls(); } }
  }
  const period = row => academicPeriodText({ academicPeriod: { academic_year: row.academic_year, semester: row.semester } });
  function draw() {
    if (teacher) { drawTeacher(); return; }
    rows.replaceChildren(); pages.replaceChildren(); if (!data) return;
    if (!data.items.length) rows.append(node('p', 'ไม่พบข้อมูลตามเงื่อนไข'));
    else if (listView.view === 'table') {
      const cells = data.items.map(row => {
        const detail = button('ดูรายละเอียด', () => tab === 'students' ? openStudent(row, detail) : openCompany(row.company_key, detail));
        return tab === 'students' ? [row.student_id, studentIdentity(document, `${row.first_name} ${row.last_name}`, row.student_id), row.major, period(row), row.company_name, row.job_title, coopStatuses[row.status] || 'ไม่มีคำร้อง', detail]
          : [row.company_name, row.province, String(row.students), row.job_titles, row.historical_snapshot ? 'ประวัติตามคำร้อง' : 'ทะเบียนบริษัท', detail];
      });
      table(rows, tab === 'students' ? ['รหัสนักศึกษา', 'ชื่อ-นามสกุล', 'สาขา', 'ปี/ภาคเรียน', 'สถานประกอบการ', 'ตำแหน่ง', 'สถานะ', 'รายละเอียด'] : ['สถานประกอบการ', 'จังหวัด', 'นักศึกษาใน Scope', 'ตำแหน่ง', 'แหล่งข้อมูล', 'รายละเอียด'], cells, 'ผลการค้นหาสหกิจศึกษา');
    } else {
      const list = node('div', undefined, 'coop-workspace-cards');
      for (const row of data.items) {
        const card = node('article'), detail = button('ดูรายละเอียด', () => tab === 'students' ? openStudent(row, detail) : openCompany(row.company_key, detail));
        card.append(node('h2', tab === 'students' ? `${row.first_name} ${row.last_name}` : row.company_name));
        if (tab === 'students') card.append(node('p', `${row.student_id} · ${row.major} · ${period(row)}`), node('p', row.company_name || 'ไม่ระบุสถานประกอบการ'), node('p', row.job_title || 'ไม่ระบุตำแหน่ง'), node('p', coopStatuses[row.status] || 'ไม่มีคำร้อง'));
        else card.append(node('p', row.province || 'ไม่ระบุจังหวัด'), node('p', `${row.students} นักศึกษาในขอบเขตสิทธิ์`), node('p', row.job_titles || 'ไม่ระบุตำแหน่ง'), node('p', row.historical_snapshot ? 'ประวัติตามคำร้อง ไม่มี Company ID' : 'ทะเบียนสถานประกอบการ'));
        card.append(detail); list.append(card);
      } rows.append(list);
    }
    pager(pages, data, next => { page = next; load(); });
  }
  function drawOverview() {
    cards.replaceChildren(); cards.setAttribute('aria-busy', String(phase === 'loading'));
    for (const [key, label, icon] of [['students', 'นักศึกษาในขอบเขตสิทธิ์', 'person'], ['companies', 'สถานประกอบการที่เกี่ยวข้อง', 'building'], ['in_progress', 'กำลังปฏิบัติงาน', 'briefcase']]) {
      const card = node('article', undefined, 'teacher-t03-summary-card'), image = node('span', undefined, 'teacher-summary-symbol'), value = node('strong');
      card.dataset.kind = key; image.append(teacherIcon(document, icon)); value.setAttribute('aria-live', 'polite');
      value.textContent = phase === 'loading' ? '…' : Number.isInteger(overview?.[key]) && overview[key] >= 0 ? new Intl.NumberFormat('th-TH').format(overview[key]) : 'ไม่มีข้อมูล';
      card.append(image, node('span', label), value); cards.append(card);
    }
  }
  function searchStatus(value) {
    return teacherStatusBadge(document, coopStatuses[value] || 'ไม่มีคำร้อง', value, 'teacher-status', value === 'in_progress' ? { tone: 'success', icon: 'briefcase' } : {});
  }
  function decorateDetail(control) {
    if (teacher) { control.classList.add('teacher-button--detail'); decorateTeacherButton(document, control, 'eye'); }
    return control;
  }
  function companyIdentity(name) {
    const identity = node('span', undefined, 'teacher-t03-company'), image = node('span', undefined, 'teacher-t03-company-icon'); image.append(teacherIcon(document, 'building'));
    identity.append(image, node('strong', name || 'ไม่ระบุสถานประกอบการ')); return identity;
  }
  function drawTeacher() {
    rows.replaceChildren(); pages.replaceChildren();
    if (phase === 'error') toolbar.summary.textContent = 'ยังโหลดจำนวนผลค้นหาไม่ได้';
    const items = data?.items || [], tableMode = listView.view === 'table'; rows.classList.toggle('teacher-table-mode', tableMode);
    const detailFor = row => {
      const detail = decorateDetail(button('ดูรายละเอียด', () => tab === 'students' ? openStudent(row, detail) : openCompany(row.company_key, detail)));
      detail.setAttribute('aria-label', `ดูรายละเอียด ${tab === 'students' ? `${row.first_name} ${row.last_name} รหัส ${row.student_id}` : row.company_name}`);
      if (tableMode) { detail.replaceChildren(teacherIcon(document, 'eye')); detail.title = detail.getAttribute('aria-label'); detail.classList.add('teacher-t03-detail-icon'); }
      return detail;
    };
    if (tableMode) {
      const cells = items.map((row, index) => {
        const number = String((data.offset ?? (data.pagination.page - 1) * data.pagination.pageSize) + index + 1);
        return tab === 'students'
          ? [number, studentIdentity(document, `${row.first_name} ${row.last_name}`, row.student_id), row.major, period(row), placementIdentity(row), searchStatus(row.status), detailFor(row)]
          : [number, companyIdentity(row.company_name), row.province, String(row.students), row.job_titles, node('span', row.historical_snapshot ? 'ประวัติตามคำร้อง' : 'ทะเบียนบริษัท', 'teacher-t03-source'), detailFor(row)];
      });
      table(rows, tab === 'students' ? ['#', 'นักศึกษา', 'สาขา', 'ปี / ภาค', 'สถานประกอบการ', 'สถานะ', 'รายละเอียด']
        : ['#', 'สถานประกอบการ', 'จังหวัด', 'นักศึกษา', 'ตำแหน่งงาน', 'แหล่งข้อมูล', 'รายละเอียด'], cells, resultHeading.textContent);
      rows.querySelector('table').dataset.t03Kind = tab;
    } else if (items.length) {
      const list = node('div', undefined, 'coop-workspace-cards teacher-t03-cards');
      for (const row of items) {
        const card = node('article'), title = node('h3');
        if (tab === 'students') {
          title.append(studentIdentity(document, `${row.first_name} ${row.last_name}`, row.student_id));
          card.append(title, searchStatus(row.status));
          grid(card, [['สาขาวิชา', row.major], ['ปีการศึกษา / ภาคเรียน', period(row)], ['สถานประกอบการ', row.company_name], ['ตำแหน่งงาน', row.job_title]]);
        } else {
          title.append(companyIdentity(row.company_name)); card.append(title);
          grid(card, [['จังหวัด', row.province], ['นักศึกษาในขอบเขตสิทธิ์', row.students], ['ตำแหน่งงาน', row.job_titles], ['แหล่งข้อมูล', row.historical_snapshot ? 'ประวัติตามคำร้อง ไม่มี Company ID' : 'ทะเบียนสถานประกอบการ']]);
        }
        card.append(detailFor(row)); list.append(card);
      }
      rows.append(list);
    }
    const filtered = toolbar.active() || !!status.value;
    presentation.setState(phase, { count: items.length, filtered, retry: live(),
      emptyLabel: filtered ? 'ไม่พบผลการค้นหา' : tab === 'students' ? 'ยังไม่มีข้อมูลนักศึกษา' : 'ยังไม่มีข้อมูลสถานประกอบการ',
      emptyDetails: filtered ? 'ลองปรับคำค้นหาหรือตัวกรอง' : 'ยังไม่มีรายการในขอบเขตความรับผิดชอบ', emptyIcon: filtered ? 'search' : tab === 'students' ? 'person' : 'building' });
    {
      const pageData = data || {items:[],pagination:{page:1,pageSize:listView.pageSize,totalItems:0,totalPages:0}};
      pager(pages, pageData, next => { if (busy || !live()) return; page = next; load(); });
      if (!data) pages.firstElementChild.textContent = phase === 'loading' ? 'กำลังโหลดรายการ' : 'ยังไม่มีข้อมูลการแบ่งหน้า';
      pages.querySelectorAll('button').forEach(control => { control.dataset.pageDisabled = String(control.disabled); });
    }
    controls();
  }
  function placementIdentity(row) {
    const group = node('div', undefined, 'teacher-t03-placement');
    group.append(node('strong', row.company_name || 'ไม่ระบุสถานประกอบการ'), node('span', row.job_title || 'ไม่ระบุตำแหน่ง', 'teacher-table-note'));
    return group;
  }
  async function openStudent(row, opener) {
    dialog.open('รายละเอียดนักศึกษาสหกิจศึกษา', opener, () => { ++detailSerial; consentDetails?.dispose(); consentDetails = null; }); const ticket = ++detailSerial; dialog.message.textContent = 'กำลังโหลดรายละเอียด...';
    try {
      const result = await api(`/students/${row.student_uuid}${row.request_id ? `?${new URLSearchParams({ request_id: row.request_id })}` : ''}`);
      if (!live() || ticket !== detailSerial || !dialog.isOpen) return;
      dialog.message.textContent = ''; const s = result.student, nav = node('div', undefined, 'coop-workspace-tabs'), body = node('div');
      dialog.body.append(node('h3', `${s.first_name} ${s.last_name}`), nav, body);
      const sections = { general: [['รหัสนักศึกษา', s.student_id], ['ชื่อ-นามสกุล', `${s.first_name} ${s.last_name}`], ['สาขา', s.major], ['ที่ปรึกษาชั้นเรียน', s.class_advisor], ['ที่ปรึกษาโครงการ/นิเทศ', s.project_advisor]],
        company: [['ชื่อบริษัทปัจจุบัน', s.company_name], ['ชื่อบริษัทตามคำร้อง', s.snapshot_company_name], ['จังหวัด', s.province], ['โทรศัพท์', s.company_phone], ['อีเมล', s.company_email], ['ที่อยู่', s.company_address], ['ตำแหน่ง', s.job_title]],
        placement: [['ปี/ภาคเรียน', period(s)], ['สถานะ', coopStatuses[s.status]], ['ช่วงปฏิบัติงาน', s.work_start_date && s.work_end_date ? `${s.work_start_date} – ${s.work_end_date}` : null]] };
      function show(which) { consentDetails?.dispose(); consentDetails = null; body.replaceChildren();
        if (which === 'documents') { const target = node('section'); body.append(target); consentDetails = mountConsentDocuments({ root: target, role: teacher ? 'teacher' : 'admin', studentId: s.student_uuid, isLive: () => live() && dialog.isOpen, parentModal: dialog.parent }); consentDetails.load(); }
        else if (which === 'location') renderWorkLocation(body, result.work_location); else grid(body, sections[which]);
        for (const b of nav.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.tab === which)); }
      for (const [key, label] of [['general', 'ข้อมูลทั่วไป'], ['company', 'สถานประกอบการ'], ['placement', 'ข้อมูลการฝึกงาน'], ['location', 'สถานที่ปฏิบัติงาน'], ['documents', 'เอกสารประกอบสหกิจศึกษา']]) { const b = button(label, () => show(key)); b.dataset.tab = key; nav.append(b); }
      show('general'); dialog.body.append(node('p', result.notice, 'coop-workspace-note'));
      if (s.company_key) dialog.footer.append(button('ดูข้อมูลสถานประกอบการ', () => openCompany(s.company_key, opener)));
      dialog.footer.append(button('ปิด', () => dialog.close()));
    } catch (error) { if (ticket === detailSerial) failure(error, dialog.message); }
  }
  async function openCompany(key, opener) {
    dialog.open('รายละเอียดสถานประกอบการในขอบเขตสิทธิ์', opener, () => ++detailSerial); const ticket = ++detailSerial;
    const appliedQuery = query(); let subSerial = 0;
    async function roster(currentPage = 1) {
      const sub = ++subSerial; dialog.message.textContent = 'กำลังโหลดรายละเอียด...';
      try {
        const result = await api(`/companies/${encodeURIComponent(key)}?${new URLSearchParams({ ...appliedQuery, page: currentPage })}`);
        if (!live() || ticket !== detailSerial || sub !== subSerial || !dialog.isOpen) return;
        dialog.body.replaceChildren(dialog.message); dialog.message.textContent = ''; dialog.footer.replaceChildren();
        const c = result.company; grid(dialog.body, [['สถานประกอบการ', c.company_name], ['จังหวัด', c.province], ['โทรศัพท์', c.company_phone], ['อีเมล', c.company_email], ['ที่อยู่', c.company_address]]);
        dialog.body.append(node('p', result.notice, 'coop-workspace-note'));
        if (result.recommendations) {const summary=node('section');renderRecommendationSummary(summary,result.recommendations);dialog.body.append(summary);
          if(c.company_id)dialog.body.append(button('อ่านความคิดเห็นที่เผยแพร่',()=>{dialog.body.replaceChildren();const published=node('section');dialog.body.append(published);mountPublishedRecommendations({root:published,request:api,path:`/companies/${encodeURIComponent(key)}/recommendations`,live:()=>live()&&ticket===detailSerial&&dialog.isOpen});}));}
        table(dialog.body, ['รหัสนักศึกษา', 'ชื่อ-นามสกุล', 'ปี/ภาคเรียน', 'ตำแหน่ง', 'ช่วงปฏิบัติงาน', 'สถานะ', 'รายละเอียด'], result.items.map(s => [s.student_id, teacher ? studentIdentity(document, `${s.first_name} ${s.last_name}`, s.student_id) : `${s.first_name} ${s.last_name}`, period(s), s.job_title, s.work_start_date ? `${s.work_start_date} – ${s.work_end_date}` : null, teacher ? searchStatus(s.status) : coopStatuses[s.status], decorateDetail(button('ดูรายละเอียด', () => openStudent(s, opener)))]), 'นักศึกษาตามขอบเขตสิทธิ์');
        const p = node('div', undefined, 'coop-workspace-pager'); dialog.body.append(p); pager(p, result, next => roster(next)); dialog.footer.append(button('ปิด', () => dialog.close()));
      } catch (error) { if (ticket === detailSerial && sub === subSerial) { failure(error, dialog.message); dialog.footer.replaceChildren(button('ลองโหลดอีกครั้ง', () => roster(currentPage))); } }
    }
    await roster();
  }
  function dispose() { disposed = true; active = false; ++serial; ++detailSerial; consentDetails?.dispose(); dialog.dispose(); root.replaceChildren(); }
  syncTabs(); controls();
  return { load, dispose, setActive(value) { active = value; if (!value) { ++serial; busy = false; data = null; rows.replaceChildren(); pages.replaceChildren(); cards.replaceChildren(); toolbar.loading(); } else return load(); }, canLeave: () => !dialog.isOpen };
}
