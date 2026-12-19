import { roleSessionStorage } from "../auth/roleAuthStorage.js";
import { mountAcademicCourses } from './coopAcademicCourses.js';
import { mountEligibilityReview } from './coopEligibilityReview.js';
import { mountConsentDocuments, mountStaffConsentSearch } from './studentConsentDocuments.js';
import { staffRequest } from '../api/staffDocuments.api.js';
import { getStaffDocumentContent } from '../api/staffDocuments.api.js';
import { mountCoopDocumentStatus, LETTER_STATUS, trackingDate, renderTrackingSummary, statusBadge } from './coopDocumentStatus.js';
import '../styles/coop_academic.css';
import { STAFF_TOKEN_KEY, getCurrentStaff } from '../api/staffDocuments.api.js';
import { getStaffCoopRequests, getStaffCoopRequest, cancelStaffCoopRequest } from '../api/staffCoopRequests.api.js';
import { showConfirmModal, showToast, setButtonLoading } from '../ui/feedback.js';
import { periodQuery, populatePeriodFilters } from './coopPeriodFilters.js';

const PAGE_SIZE = 25;
const STATUS = { submitted: 'ยื่นคำร้องแล้ว', staff_review: 'รอตรวจสอบ (เดิม)', advisor_review: 'รออาจารย์ที่ปรึกษา', department_head_review: 'รอหัวหน้าภาควิชา', approved: 'อนุมัติแล้ว', document_issued: 'ออกเอกสารแล้ว', in_progress: 'กำลังปฏิบัติงาน', rejected: 'ไม่ได้รับการอนุมัติ', cancelled: 'ยกเลิกแล้ว' };
const ROLES = { student: 'นักศึกษา', teacher: 'อาจารย์ที่ปรึกษา', department_head: 'หัวหน้าภาควิชา', department_staff: 'เจ้าหน้าที่', super_admin: 'Super Admin' };
const DECISIONS = { submit: 'ยื่นคำร้อง', approve: 'อนุมัติ', reject: 'ไม่อนุมัติ', cancel: 'ยกเลิก' };

export function mountStaffCoopRequests({ document, storage, location, me = getCurrentStaff, list = getStaffCoopRequests, detail = getStaffCoopRequest, cancel = cancelStaffCoopRequest, confirm = showConfirmModal, toast = showToast, loading = setButtonLoading }) {
  const get = id => document.getElementById(id), root = get('staffCoopList'), panel = get('staffCoopDetail'), body = get('staffCoopDetailBody');
  const token = storage.getItem(STAFF_TOKEN_KEY);
  let periods = [];
  let authorized = false, fetching = false, reading = false, submitting = false, modalOpen = false, offset = 0, hasNext = false, current = null, detailId = null, sequence = 0, closeModal;
  const live = () => authorized && !!token && storage.getItem(STAFF_TOKEN_KEY) === token;
  let consentDetail, documentTracking;
  const consentSearchRoot = get('staffStudentDocumentsContent');
  const consentSearch = mountStaffConsentSearch({ root: consentSearchRoot, isLive: live });
  const eligibilityRoot = get('staffC04Content');
  const eligibility = mountEligibilityReview({ root: eligibilityRoot, request: (path, options) => staffRequest('/api/staff/eligibility-reviews' + path, options), isLive: live, onUnauthorized: revoke, onOpenRequest: openDetail });
  const c04Title = eligibilityRoot.querySelector?.('h2');
  if (c04Title) get('staffC04HeadingContent').replaceChildren(c04Title, c04Title.nextElementSibling);
  const sections = [['staffRequestTab', 'staffRequestPanel', 'รายการคำร้อง'], ['staffStudentDocumentsTab', 'staffStudentDocumentsPanel', 'เอกสารนักศึกษา'], ['staffC04Tab', 'staffC04Panel', 'คุณสมบัติ C04']];
  let activeSection = 0;
  const canChangeSection = () => live() && !fetching && !reading && !submitting && !modalOpen && eligibility.canLeave() && consentSearch.canLeave() && (!consentDetail || consentDetail.canLeave());
  document.getElementById('staffCoopRequests').staffCanLeave = canChangeSection;
  function selectSection(index) {
    if (activeSection === index) return;
    if (!canChangeSection()) { if (live()) toast('กรุณารอให้โหลดเสร็จหรือปิดหน้าต่างก่อนสลับส่วนงาน', 'warning'); return; }
    activeSection = index;
    sections.forEach(([tab, panel], i) => { get(tab).setAttribute('aria-selected', String(i === index)); get(tab).tabIndex = i === index ? 0 : -1; get(panel).hidden = i !== index; });
    if (index === 2) eligibility.load();
    else if (index === 0) refresh();
  }
  sections.forEach(([tab], index) => {
    get(tab).addEventListener('click', () => selectSection(index));
    get(tab).addEventListener('keydown', event => {
      const next = event.key === 'ArrowRight' ? (index + 1) % sections.length : event.key === 'ArrowLeft' ? (index + sections.length - 1) % sections.length : event.key === 'Home' ? 0 : event.key === 'End' ? sections.length - 1 : null;
      if (next === null || !canChangeSection()) return; event.preventDefault(); selectSection(next); get(sections[next][0]).focus();
    });
  });
  const name = row => [row.student?.first_name, row.student?.last_name].filter(Boolean).join(' ') || '-';
  const date = value => value && Number.isFinite(new Date(value).getTime()) ? new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok' }).format(new Date(value)) : '-';
  function node(tag, text, className) { const element = document.createElement(tag); if (text !== undefined) element.textContent = text; if (className) element.className = className; return element; }
  function say(text, error = false) { get('staffCoopMessage').textContent = text; get('staffCoopMessage').setAttribute('role', error ? 'alert' : 'status'); }
  function clearDetail() { sequence++; current = null; documentTracking?.dispose(); documentTracking = null; consentDetail?.dispose(); consentDetail = null; body.replaceChildren(); get('staffCoopDetailMessage').textContent = ''; }
  function revoke() { authorized = false; eligibility.dispose(); consentSearch.dispose(); storage.removeItem(STAFF_TOKEN_KEY); root.replaceChildren(); clearDetail(); panel.hidden = true; closeModal?.(); controls(); location.replace('/login.html'); }
  function auth(error) { if ([401, 403].includes(error.status)) { revoke(); return true; } return false; }
  function failure(error) {
    if (error.data?.code?.startsWith('F02_') && error.data.message) return error.data.message;
    if (error.status === 400) return 'ข้อมูลไม่ถูกต้อง กรุณาระบุเหตุผลไม่เกิน 2000 ตัวอักษร';
    if ([404, 409].includes(error.status)) return 'คำร้องเปลี่ยนแปลงแล้ว กรุณาตรวจสอบรายละเอียดล่าสุดก่อนยกเลิก';
    return 'ดำเนินการไม่สำเร็จ กรุณาตรวจสอบการเชื่อมต่อแล้วลองอีกครั้ง';
  }
  function controls() {
    const busy = !live() || fetching || reading || submitting || modalOpen;
    for (const id of ['staffCoopSearch', 'staffCoopStatus', 'staffCoopYear', 'staffCoopSemester', 'staffCoopProgram', 'staffCoopDocumentType', 'staffCoopDocumentStatus', 'staffCoopSearchButton', 'staffCoopReset']) get(id).disabled = busy;
    get('staffCoopPrev').disabled = busy || offset === 0; get('staffCoopNext').disabled = busy || !hasNext;
    get('staffCoopDetailClose').disabled = reading || submitting || modalOpen;
    for (const button of root.querySelectorAll('button')) button.disabled = busy;
    get('staffCoopSemester').disabled ||= get('staffCoopYear').value === 'legacy';
    get('staffCoopCancel').disabled = busy || current?.cancellation?.allowed !== true;
    for (const [tab] of sections) get(tab).disabled = busy;
    root.setAttribute('aria-busy', String(fetching)); panel.setAttribute('aria-busy', String(reading || submitting));
  }
  function renderRows(rows) {
    root.replaceChildren();
    const wrapper = node('div', undefined, 'coop-tracking-table-wrap'); wrapper.tabIndex = 0; wrapper.setAttribute('role', 'region'); wrapper.setAttribute('aria-label', 'ตารางสถานะเอกสารนักศึกษา');
    const table = node('table', undefined, 'coop-tracking-table'), head = node('thead'), heading = node('tr'), tableBody = node('tbody');
    table.append(node('caption', 'สถานะคำร้องและหนังสือทั้งสองประเภท'));
    for (const label of ['นักศึกษา', 'สถานประกอบการ', 'รอบการศึกษา', 'สถานะคำร้อง', 'ขอความอนุเคราะห์', 'ส่งตัว', 'ดำเนินการ']) { const cell = node('th', label); cell.scope = 'col'; heading.append(cell); }
    head.append(heading); table.append(head, tableBody); wrapper.append(table); root.append(wrapper);
    if (!rows.length) { const line = node('tr'), cell = node('td', 'ไม่พบคำร้องตรงกับตัวกรอง ลองปรับเงื่อนไขหรือล้างตัวกรอง', 'staff-list-state'); cell.colSpan = 7; line.append(cell); tableBody.append(line); }
    for (const row of rows) {
      const line = node('tr'), student = node('td', name(row));
      student.append(node('small', `${row.student?.student_id || '-'} · ${row.student?.major || '-'}`));
      const state = node('td'); state.append(statusBadge(document, STATUS[row.status] || row.status, row.status), node('small', trackingDate(row.updatedAt)));
      line.append(student, node('td', row.company_name || '-'), node('td', row.academicPeriod ? `${row.academicPeriod.academic_year}/${row.academicPeriod.semester}` : 'ไม่ระบุรอบ'), state);
      for (const type of ['cooperation', 'placement']) {
        const doc = row.documents?.find(item => item.document_type === type), cell = node('td');
        cell.append(statusBadge(document, LETTER_STATUS[doc?.status] || (doc ? 'ไม่ทราบสถานะ' : 'ยังไม่มีเอกสาร'), doc?.status), node('small', doc ? trackingDate(doc.updatedAt) : '—')); line.append(cell);
      }
      const actions = node('td'), button = node('button', 'ดูรายละเอียด', 'teacher-button'); button.type = 'button'; button.addEventListener('click', () => openDetail(row.id)); actions.append(button); line.append(actions); tableBody.append(line);
    }
  }
  function renderSummary(data) {
    renderTrackingSummary(get('staffCoopSummary'), data.summary);
    populatePeriodFilters(get('staffCoopYear'), get('staffCoopSemester'), (periods = data.filters.periods));
    for (const [id, values, label] of [['staffCoopProgram', data.filters.programs, 'ทุกสาขา']]) {
      const select = get(id), selected = select.value;
      select.replaceChildren(new Option(label, ''), ...values.map(value => new Option(String(value), String(value)))); select.value = selected;
    }
  }
  async function refresh() {
    if (!live() || fetching) return false;
    fetching = true; hasNext = false; get('staffCoopPagination').hidden = true; root.replaceChildren(node('p', 'กำลังโหลดรายการคำร้อง...', 'staff-list-state')); get('staffCoopSummary').replaceChildren(); controls(); say('กำลังโหลดคำร้องและสถานะเอกสาร...');
    try {
      const query = { offset, limit: PAGE_SIZE, metadata: '1' };
      Object.assign(query, periodQuery(get('staffCoopYear').value, get('staffCoopSemester').value));
      for (const [id, key] of [['staffCoopProgram', 'program'], ['staffCoopDocumentType', 'document_type'], ['staffCoopDocumentStatus', 'document_status']]) if (get(id).value) query[key] = get(id).value;
      if (get('staffCoopStatus').value) query.status = get('staffCoopStatus').value;
      if (get('staffCoopSearch').value.trim()) query.search = get('staffCoopSearch').value.trim();
      const response = await list(query); if (!live()) return false;
      const data = response.data;
      if (!Array.isArray(data?.rows) || !Number.isInteger(data.total)) throw Error('Invalid list');
      if (!data.rows.length && offset > 0) { offset = Math.max(0, offset - PAGE_SIZE); fetching = false; return refresh(); }
      get('staffCoopPagination').hidden = data.total <= PAGE_SIZE; hasNext = offset + PAGE_SIZE < data.total; renderRows(data.rows); renderSummary(data); get('staffCoopPage').textContent = `หน้า ${offset / PAGE_SIZE + 1} · ทั้งหมด ${data.total} คำร้อง`;
      say(data.rows.length ? `พบ ${data.total} คำร้อง · จำนวนสรุปตรงตามตัวกรอง · หนังสือยังเป็นฉบับตัวอย่าง` : 'ยังไม่มีคำร้องตรงกับตัวกรอง'); return true;
    } catch (error) { if (!auth(error) && live()) { say('โหลดคำร้องไม่สำเร็จ กรุณาลองใหม่', true); const state = node('div', undefined, 'staff-list-state'), retry = node('button', 'ลองโหลดรายการอีกครั้ง', 'teacher-button'); retry.type = 'button'; retry.addEventListener('click', refresh); state.append(node('p', 'ยังโหลดข้อมูลไม่ได้ ตัวกรองที่เลือกยังคงอยู่'), retry); root.replaceChildren(state); } return false; }
    finally { fetching = false; controls(); }
  }
  function renderDetail(data) {
    const row = data.request, groups = node('div', undefined, 'staff-detail-groups'); body.replaceChildren();
    const period = row.academicPeriod;
    for (const [title, pairs] of [
      ['ข้อมูลนักศึกษา', [['นักศึกษา', name(row)], ['รหัสนักศึกษา', row.student?.student_id], ['สาขา', row.student?.major]]],
      ['สถานประกอบการ', [['ชื่อ', row.company_name], ['ที่อยู่ตามคำร้อง', row.company_address], ['จังหวัด', row.company_province], ['ผู้รับหนังสือ', row.letter_recipient_name]]],
      ['รอบและช่วงปฏิบัติงาน', [['รอบการศึกษา', period ? period.academic_year + '/' + period.semester : 'ไม่ระบุรอบ'], ['ช่วงปฏิบัติงาน', (row.work_start_date || '-') + ' – ' + (row.work_end_date || '-')]]],
      ['สถานะ', [['สถานะคำร้อง', STATUS[row.status] || row.status], ['คำร้อง', row.id], ['ยกเลิกเมื่อ', date(row.cancelled_at)]]],
    ]) {
      const group = node('section'), grid = node('dl', undefined, 'staff-detail-grid'); group.append(node('h3', title), grid);
      for (const [label, value] of pairs) grid.append(node('dt', label), node('dd', value || '-'));
      groups.append(group);
    }
    body.append(groups);
    documentTracking?.dispose(); const trackingRoot = node('section'); body.append(trackingRoot);
    documentTracking = mountCoopDocumentStatus({ root: trackingRoot, request: row, revisions: data.document_revisions || [],
      content: getStaffDocumentContent, isLive: live, onUnauthorized: revoke });
    const manage = node('a', 'จัดการหนังสือขอความอนุเคราะห์ / หนังสือส่งตัว', 'teacher-button');
    manage.href = '#documents'; manage.dataset.staffView = '';
    manage.addEventListener('click', () => document.dispatchEvent(new CustomEvent('staff:open-document-request', { detail: { id: row.id } })));
    body.append(manage);
    consentDetail?.dispose(); const consentRoot = node('section'); body.append(consentRoot);
    consentDetail = mountConsentDocuments({ root: consentRoot, role: 'staff', studentId: row.student.id, isLive: live }); consentDetail.load();
    const academicRoot = node('section'); body.append(academicRoot);
    mountAcademicCourses({ document, root: academicRoot, request: row });
    body.append(node('h3', 'ประวัติคำร้อง'));
    const timeline = node('ol', undefined, 'coop-document-timeline'); body.append(timeline);
    for (const review of data.reviews || []) {
      const actor = review.staff || review.teacher;
      const actorName = actor ? [actor.academic_title, actor.first_name, actor.last_name].filter(Boolean).join(' ') : ROLES[review.actor_role] || '-';
      timeline.append(node('li', `${actorName} · ${DECISIONS[review.decision] || review.decision} · ${STATUS[review.from_status] || review.from_status} → ${STATUS[review.to_status] || review.to_status} · ${date(review.createdAt)}${review.reason ? ` · ${review.reason}` : ''}`));
    }
    get('staffCoopDetailMessage').textContent = data.cancellation?.allowed === true
      ? ['approved', 'document_issued'].includes(row.status)
        ? 'คำร้องอนุมัติแล้วและยังไม่เริ่มปฏิบัติงาน สามารถยกเลิกได้โดยระบุเหตุผลและยืนยันหนึ่งครั้ง ประวัติการอนุมัติเดิมยังคงอยู่'
        : 'คำร้องยังรอพิจารณา สามารถยกเลิกได้โดยระบุเหตุผลและยืนยันหนึ่งครั้ง'
      : data.cancellation?.reason || 'คำร้องนี้ไม่เข้าเงื่อนไขการยกเลิก คำร้องที่เริ่มปฏิบัติงานแล้วหรือสิ้นสุดกระบวนการแล้วจะไม่เปิดให้ยกเลิก';
  }
  async function openDetail(id) {
    if (!live() || reading || (modalOpen && !submitting)) return false;
    if (activeSection !== 0) selectSection(0);
    clearDetail(); detailId = id; panel.hidden = false; reading = true; const ticket = sequence; controls(); get('staffCoopDetailMessage').textContent = 'กำลังโหลดรายละเอียด...';
    try {
      const response = await detail(id); if (!live() || ticket !== sequence) return false;
      if (!response.data?.request) throw Error('Invalid detail');
      current = response.data; renderDetail(current); get('staffCoopDetailHeading').focus(); return true;
    } catch (error) { if (!auth(error) && live() && ticket === sequence) get('staffCoopDetailMessage').textContent = 'โหลดรายละเอียดไม่สำเร็จ กรุณาเปิดคำร้องอีกครั้ง'; return false; }
    finally { if (ticket === sequence) { reading = false; controls(); } }
  }
  function askCancel() {
    if (!live() || submitting || modalOpen || reading || fetching || current?.cancellation?.allowed !== true) return;
    const row = current.request, id = detailId, state = current.cancellation;
    if (!state.expected_status || !state.expected_updated_at) { toast('กรุณาโหลดรายละเอียดล่าสุดก่อนยกเลิก', 'warning'); return; }
    const returnFocus = get('staffCoopCancel');
    // Resolve again after close in case the opener was replaced or is no longer eligible.
    const fallbackFocus = () => {
      const button = get('staffCoopCancel');
      return button && !button.disabled ? button : get('staffCoopDetailHeading');
    };
    modalOpen = true; controls();
    closeModal = confirm({ variant: 'danger', returnFocus, fallbackFocus, title: 'ยืนยันยกเลิกคำร้องสหกิจศึกษา', message: `${name(row)} · ${row.student?.student_id || '-'} · คำร้อง ${id} · ${STATUS[row.status] || row.status} คำร้องจะเปลี่ยนเป็นยกเลิก นักศึกษาและผู้เกี่ยวข้องจะเห็นสถานะล่าสุดเมื่อโหลดข้อมูล ประวัติการอนุมัติและ Snapshot เดิมยังคงอยู่`, reasonLabel: 'เหตุผลการยกเลิก (จำเป็น)', reasonMaxLength: 2000, confirmLabel: 'ยืนยันยกเลิกคำร้อง', cancelLabel: 'ย้อนกลับ', loadingLabel: 'กำลังยกเลิก...', onClose: () => { modalOpen = false; closeModal = undefined; controls(); }, onConfirm: async reason => {
      if (!live()) return true;
      if (submitting) return false;
      if (typeof reason !== 'string' || !reason.trim() || reason.trim().length > 2000) throw Error('กรุณาระบุเหตุผลไม่เกิน 2000 ตัวอักษร');
      submitting = true; loading(get('staffCoopCancel'), true, 'กำลังยกเลิก...'); controls();
      try {
        await cancel(id, { reason: reason.trim(), expected_status: state.expected_status, expected_updated_at: state.expected_updated_at });
        if (!live()) return true;
        toast('ยกเลิกคำร้องแล้ว', 'success');
        const results = await Promise.all([refresh(), openDetail(id)]);
        if (results.some(result => !result) && live()) toast('ยกเลิกแล้ว แต่โหลดข้อมูลล่าสุดไม่สำเร็จ กรุณารีเฟรช', 'warning');
        return true;
      } catch (error) {
        if (auth(error) || !live()) return true;
        if ([404, 409].includes(error.status) || (error.status === 503 && error.data?.code?.startsWith('F02_'))) {
          toast(failure(error), 'warning'); await Promise.all([refresh(), openDetail(id)]); return true;
        }
        toast(failure(error), 'error'); throw Error(failure(error));
      } finally { submitting = false; loading(get('staffCoopCancel'), false, 'กำลังยกเลิก...'); controls(); }
    } });
  }
  get('staffCoopCancel').addEventListener('click', askCancel);
  document.addEventListener('staff:coop-document-changed', event => {
    if (!live() || fetching || reading || submitting || modalOpen) return;
    refresh();
    if (detailId === event.detail?.id) openDetail(detailId);
  });
  get('staffCoopDetailClose').addEventListener('click', () => { if (reading || submitting || modalOpen) return; clearDetail(); panel.hidden = true; detailId = null; controls(); });
  get('staffCoopSearchForm').addEventListener('submit', event => { event.preventDefault(); if (!live() || fetching || reading || submitting || modalOpen) return; offset = 0; return refresh(); });
  get('staffCoopStatus').addEventListener('change', () => { if (!live() || fetching || reading || submitting || modalOpen) return; offset = 0; return refresh(); });
  for (const id of ['staffCoopYear', 'staffCoopSemester', 'staffCoopProgram', 'staffCoopDocumentType', 'staffCoopDocumentStatus']) get(id).addEventListener('change', () => { if (!live() || fetching || reading || submitting || modalOpen) return; if (id === 'staffCoopYear') populatePeriodFilters(get('staffCoopYear'), get('staffCoopSemester'), periods); offset = 0; return refresh(); });
  get('staffCoopReset').addEventListener('click', () => { if (!live() || fetching || reading || submitting || modalOpen) return; for (const id of ['staffCoopSearch', 'staffCoopStatus', 'staffCoopYear', 'staffCoopSemester', 'staffCoopProgram']) get(id).value = ''; get('staffCoopDocumentType').value = 'cooperation'; get('staffCoopDocumentStatus').value = 'all'; offset = 0; refresh(); });
  for (const [id, delta] of [['staffCoopPrev', -PAGE_SIZE], ['staffCoopNext', PAGE_SIZE]]) get(id).addEventListener('click', () => { if (!live() || fetching || reading || submitting || modalOpen || (delta < 0 ? offset === 0 : !hasNext)) return; offset += delta; return refresh(); });
  document.addEventListener('staff:viewchange', event => { if (event.detail?.view === 'staffCoopRequests' && canChangeSection()) { if (activeSection === 2) eligibility.load(); else if (activeSection === 0) refresh(); } });
  get('staffLogout').addEventListener('click', revoke);
  controls();
  const ready = (async () => {
    if (!token) { revoke(); return; }
    try { const response = await me(); if (storage.getItem(STAFF_TOKEN_KEY) !== token) return; if (!response.data?.id || response.data.is_active !== true) { revoke(); return; } authorized = true; await refresh(); }
    catch (error) { if (!auth(error)) say('ตรวจสอบบัญชีเจ้าหน้าที่ไม่สำเร็จ กรุณาโหลดหน้าใหม่', true); }
  })();
  return { ready, refresh, openDetail };
}
if (typeof document !== 'undefined' && document.getElementById('staffCoopList')) mountStaffCoopRequests({ document, storage: roleSessionStorage, location: window.location });
