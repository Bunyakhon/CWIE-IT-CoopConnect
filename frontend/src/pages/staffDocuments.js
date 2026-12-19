import { roleSessionStorage } from "../auth/roleAuthStorage.js";
import { STAFF_TOKEN_KEY, staffRequest, getCurrentStaff, getDocumentQueue, getDocumentRequest, saveStaffDocument, getStaffDocumentContent, saveCompanyResponse, previewStaffDocumentDraft, recoverPlacement } from '../api/staffDocuments.api.js';
import { getStaffCoopRequests } from '../api/staffCoopRequests.api.js';
import { listActivities } from '../api/coopActivities.api.js';
import { bangkokLocal } from './coopActivityView.js';
import { periodQuery, populatePeriodFilters } from './coopPeriodFilters.js';
import { showConfirmModal, showToast, setButtonLoading } from '../ui/feedback.js';
import { mountStaffTeachers } from './staffTeachers.js';
import { mountStaffSidebar } from './staffSidebar.js';
import { mountFinalExams } from './coopFinalExams.js';
import { mountCompanyDirectory } from './companyDirectory.js';
import { LETTER_STATUS, trackingDate, renderTrackingSummary, statusBadge } from './coopDocumentStatus.js';
const PAGE_SIZE = 25;
const STATUS = { approved: 'อนุมัติแล้ว', document_issued: 'ออกเอกสารแล้ว', in_progress: 'กำลังปฏิบัติงาน', advisor_review: 'รออาจารย์ที่ปรึกษา', department_head_review: 'รอหัวหน้าภาควิชา', rejected: 'ไม่ได้รับการอนุมัติ', cancelled: 'ยกเลิกแล้ว' };
const DOCUMENT_STATUS = { draft: 'ร่าง', generated: 'มีฉบับตัวอย่าง', cancelled: 'ยกเลิกแล้ว' };
const DECISIONS = { submit: 'ยื่นคำร้อง', approve: 'อนุมัติ', reject: 'ไม่อนุมัติ', cancel: 'ยกเลิก' };
const ROLES = { student: 'นักศึกษา', teacher: 'อาจารย์ที่ปรึกษา', department_head: 'หัวหน้าภาควิชา', department_staff: 'เจ้าหน้าที่', super_admin: 'Super Admin' };
const ACTIONS = { create: 'สร้างร่าง', edit: 'แก้ไขร่าง', generate: 'สร้างฉบับตัวอย่าง', regenerate: 'สร้างฉบับใหม่', cancel: 'ยกเลิกฉบับเดิม' };
const RESPONSE_STATUS = { accepted: 'ตอบรับ', rejected: 'ปฏิเสธ' };
const DOCUMENT_TITLES = { cooperation: 'หนังสือขอความอนุเคราะห์', placement: 'หนังสือส่งตัวนักศึกษา' };
const EDITOR_FIELDS = { document_number: 'staffDocumentNumber', issue_date: 'staffIssueDate', recipient_name: 'staffRecipientName',
  recipient_position: 'staffRecipientPosition', subject: 'staffLetterSubject', body: 'staffLetterBody',
  signatory_name: 'staffSignatoryName', signatory_position: 'staffSignatoryPosition', notes: 'staffNotes' };
const FIELDS = { 'student.first_name': 'ชื่อนักศึกษา', 'student.last_name': 'นามสกุลนักศึกษา', 'student.student_id': 'รหัสนักศึกษา', 'student.major': 'สาขา', 'request.company_name': 'ชื่อสถานประกอบการ', 'request.company_address': 'ที่อยู่สถานประกอบการ', 'request.company_province': 'จังหวัด', 'request.letter_recipient_name': 'ผู้รับหนังสือ', 'request.work_start_date': 'วันเริ่มปฏิบัติงาน', 'request.work_end_date': 'วันสิ้นสุดปฏิบัติงาน', 'request.work_period': 'ช่วงเวลาปฏิบัติงาน', 'work_location.address': 'สถานที่ปฏิบัติงานจริง', 'approval.class': 'หลักฐานอนุมัติจากอาจารย์ที่ปรึกษา', 'approval.head': 'หลักฐานอนุมัติจากหัวหน้าภาควิชา' };
export function mountStaffDocuments({ document, storage, location, me = getCurrentStaff, list = getDocumentQueue, detail = getDocumentRequest, save = saveStaffDocument, content = getStaffDocumentContent, draftPreview = previewStaffDocumentDraft, responseSave = saveCompanyResponse, recover = recoverPlacement, confirm = showConfirmModal, toast = showToast, loading = setButtonLoading, url = URL, download = (blob, name) => {
  const resource = URL.createObjectURL(blob), link = document.createElement('a'); link.href = resource; link.download = name; document.body.append(link); link.click(); link.remove(); window.setTimeout(() => URL.revokeObjectURL(resource), 30000);
} }) {
  const get = id => document.getElementById(id), message = get('staffMessage'), panel = get('staffDetail'), form = get('staffDocumentForm');
  let authorized = false, fetching = false, detailLoading = false, submitting = false, modalOpen = false, offset = 0, hasNext = false, detailId = null, current = null, previewUrl = null, detailSequence = 0;
  let selectedType = 'cooperation';
  let editorBaseline = null;
  const token = storage.getItem(STAFF_TOKEN_KEY);
  let periods = [];
  const live = () => authorized && !!token && storage.getItem(STAFF_TOKEN_KEY) === token;
  function say(text, error = false) { message.textContent = text; message.setAttribute('role', error ? 'alert' : 'status'); }
  function date(value) { return value ? new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '-'; }
  function clearPreview() { if (previewUrl) url.revokeObjectURL(previewUrl); previewUrl = null; get('staffPreviewFrame').src = 'about:blank'; get('staffPreviewFrame').hidden = true; get('staffPreviewHint').hidden = false; get('staffPreviewLabel').textContent = 'ดูตัวอย่างข้อมูลก่อนบันทึกได้ โดยยังไม่สร้างฉบับเอกสาร'; }
  function editorValues() {
    const values = Object.fromEntries(Object.entries(EDITOR_FIELDS).map(([key, id]) => [key, get(id).value.trim() || null]));
    values.manual_fields = Object.fromEntries([...get('staffSupplementFields').querySelectorAll('[data-supplement-field]')].map(input => [input.dataset.supplementField, input.value.trim() || null]));
    const doc = current?.documents?.find(row => row.document_type === selectedType && row.status !== 'cancelled');
    if (doc) values.version = doc.version;
    return values;
  }
  function editorDirty() { return editorBaseline !== null && JSON.stringify(editorValues()) !== editorBaseline; }
  get('documents').staffCanLeave = () => !submitting && !modalOpen && !detailLoading && !editorDirty();
  function clearDetail() { detailSequence++; current = null; editorBaseline = null; get('staffA4Preview').hidden = true; get('staffSupplementFields').replaceChildren(); form.hidden = true; get('staffCompanyResponseForm').hidden = true; get('staffCompanyResponseState').textContent = ''; get('staffCompanyResponseHistory').replaceChildren(); for (const id of ['staffCompanyRespondedAt', 'staffCompanyResponseNote', 'staffCompanyCorrectionReason']) get(id).value = ''; get('staffDetailBody').replaceChildren(); get('staffDocumentHistory').replaceChildren(); get('staffDetailMessage').textContent = ''; get('staffDocumentState').textContent = ''; get('staffPlacementStatus').textContent = ''; for (const id of Object.values(EDITOR_FIELDS)) get(id).value = ''; clearPreview(); }
  function revoke() { authorized = false; storage.removeItem(STAFF_TOKEN_KEY); get('staffDocumentList').replaceChildren(); clearDetail(); panel.hidden = true; get('staffName').textContent = ''; controls(); location.replace('/login.html'); }
  function errorMessage(error) { return error.data?.missing_fields?.length ? `${error.message}: ${error.data.missing_fields.map(field => FIELDS[field] || 'ข้อมูลเอกสาร').join(', ')}` : error.message || 'ดำเนินการไม่สำเร็จ กรุณาลองใหม่'; }
  function handle(error) { if ([401, 403].includes(error.status)) { revoke(); return true; } return false; }
  function controls() {
    const blocked = !live() || fetching || detailLoading || submitting || modalOpen;
    for (const id of ['staffSearch', 'staffStatus', 'staffDocumentStatus', 'staffDocumentYear', 'staffDocumentSemester', 'staffDocumentProgram', 'staffQueueType', 'staffSearchButton', 'staffDocumentReset']) get(id).disabled = blocked;
    get('staffDocumentSemester').disabled ||= get('staffDocumentYear').value === 'legacy';
    get('staffPrev').disabled = blocked || offset === 0; get('staffNext').disabled = blocked || !hasNext;
    for (const button of get('staffDocumentList').querySelectorAll('button')) button.disabled = blocked;
    const eligible = current?.eligible && !(current.blocking_fields || []).length && (selectedType !== 'placement' || current.placement?.available === true);
    for (const input of form.querySelectorAll('input, textarea')) input.disabled = blocked || !eligible;
    get('staffSave').disabled = blocked || !eligible;
    const doc = current?.documents?.find(row => row.document_type === selectedType && row.status !== 'cancelled');
    get('staffGenerate').disabled = blocked || !eligible || !doc || editorDirty();
    get('staffPreview').disabled = blocked || !eligible;
    get('staffDownload').disabled = blocked || doc?.status !== 'generated' || editorDirty();
    get('staffRevert').disabled = blocked || !editorDirty();
    get('staffDraftNotice').textContent = editorDirty() ? 'มีการแก้ไขที่ยังไม่บันทึก · ดูตัวอย่าง A4 ได้ แล้วบันทึกร่างก่อนสร้างหรือดาวน์โหลดฉบับ' : 'บันทึกร่างก่อนสร้างฉบับตัวอย่าง · สถานะหนังสือจะอัปเดตในหน้าติดตามเอกสาร';
    get('staffPrint').disabled = blocked || !previewUrl;
    get('staffPlacementCreate').disabled = blocked || current?.placement?.available !== true;
    const placement = current?.documents?.find(row => row.document_type === 'placement');
    get('staffPlacementRecover').disabled = blocked || !current?.recovery_ready || !['draft', 'generated'].includes(placement?.status) || editorDirty();
    get('staffDocumentType').disabled = blocked || !current;
    for (const id of ['staffCompanyResponseStatus', 'staffCompanyRespondedAt', 'staffCompanyResponseNote', 'staffCompanyCorrectionReason', 'staffCompanyResponseSave']) get(id).disabled = blocked || current?.company_response_editable !== true;
    for (const button of get('staffDocumentHistory').querySelectorAll('button')) button.disabled = blocked;
  }
  function node(tag, text, className) { const element = document.createElement(tag); if (text !== undefined) element.textContent = text; if (className) element.className = className; return element; }
  function renderRows(rows) {
    const root = get('staffDocumentList'); root.replaceChildren();
    const wrapper = node('div', undefined, 'coop-tracking-table-wrap'); wrapper.tabIndex = 0; wrapper.setAttribute('role', 'region'); wrapper.setAttribute('aria-label', 'ตารางจัดการหนังสือนักศึกษา');
    const table = node('table', undefined, 'coop-tracking-table'), head = node('thead'), heading = node('tr'), tableBody = node('tbody');
    table.append(node('caption', 'คำร้องที่ผ่านการอนุมัติและสถานะหนังสือ'));
    for (const label of ['นักศึกษา', 'สถานประกอบการ / คำร้อง', 'ขอความอนุเคราะห์', 'ส่งตัว', 'ผลตอบกลับ', 'ดำเนินการ']) { const cell = node('th', label); cell.scope = 'col'; heading.append(cell); }
    head.append(heading); table.append(head, tableBody); wrapper.append(table); root.append(wrapper);
    if (!rows.length) { const line = node('tr'), cell = node('td', 'ไม่มีคำร้องตรงกับตัวกรองที่เลือก', 'staff-list-state'); cell.colSpan = 6; line.append(cell); tableBody.append(line); }
    for (const row of rows) {
      const line = node('tr'), student = row.student || {}, studentCell = node('td', `${student.first_name || '-'} ${student.last_name || ''}`), company = node('td', row.company_name || '-');
      studentCell.append(node('small', `${student.student_id || '-'} · ${student.major || '-'} · ${row.academicPeriod ? row.academicPeriod.academic_year + '/' + row.academicPeriod.semester : 'ไม่ระบุรอบ'}`));
      company.append(statusBadge(document, STATUS[row.status] || row.status, row.status)); line.append(studentCell, company);
      for (const type of ['cooperation', 'placement']) {
        const doc = row.documents?.find(item => item.document_type === type), cell = node('td');
        cell.append(statusBadge(document, LETTER_STATUS[doc?.status] || 'ยังไม่มีเอกสาร', doc?.status), node('small', doc ? `ฉบับ ${doc.version} · ${trackingDate(doc.updatedAt)}` : '—')); line.append(cell);
      }
      const response = node('td'), responseStatus = row.companyResponse?.status; response.append(statusBadge(document, RESPONSE_STATUS[responseStatus] || 'ยังไม่มีผลตอบกลับ', responseStatus === 'accepted' ? 'approved' : responseStatus)); line.append(response);
      const actions = node('td'), button = node('button', 'จัดการเอกสาร', 'teacher-button'); button.type = 'button'; button.addEventListener('click', () => openDetail(row.id)); actions.append(button); line.append(actions); tableBody.append(line);
    }
  }
  async function refresh() {
    if (!live() || fetching) return false;
    fetching = true; get('staffDocumentPagination').hidden = true; controls(); say('กำลังโหลดคำร้อง...'); get('staffDocumentList').replaceChildren(node('p', 'กำลังโหลดคิวเอกสาร...', 'staff-list-state'));
    try {
      const query = { offset, limit: PAGE_SIZE, metadata: '1', document_status: get('staffDocumentStatus').value || 'all', ...periodQuery(get('staffDocumentYear').value, get('staffDocumentSemester').value) };
      query.document_type = get('staffQueueType').value;
      if (get('staffDocumentProgram').value.trim()) query.program = get('staffDocumentProgram').value.trim();
      if (get('staffStatus').value) query.status = get('staffStatus').value;
      if (get('staffSearch').value.trim()) query.search = get('staffSearch').value.trim();
      const response = await list(query); if (!live()) return false;
      const data = response.data, rows = data?.rows; if (!Array.isArray(rows) || !Number.isInteger(data.total)) throw Error('โหลดคำร้องไม่สำเร็จ');
      populatePeriodFilters(get('staffDocumentYear'), get('staffDocumentSemester'), (periods = data.filters.periods));
      if (!rows.length && offset > 0) { offset = Math.max(0, offset - PAGE_SIZE); fetching = false; return refresh(); }
      get('staffDocumentPagination').hidden = data.total <= PAGE_SIZE; hasNext = offset + PAGE_SIZE < data.total; renderRows(rows); get('staffPage').textContent = `หน้า ${offset / PAGE_SIZE + 1} · ${data.total} คำร้อง`;
      say(rows.length ? `พบ ${data.total} คำร้อง` : 'ยังไม่มีคำร้องตรงกับตัวกรอง'); return true;
    } catch (error) { if (!handle(error) && live()) { say('โหลดคำร้องไม่สำเร็จ กรุณาลองใหม่', true); const state = node('div', undefined, 'staff-list-state'), retry = node('button', 'ลองโหลดคิวอีกครั้ง', 'teacher-button'); retry.type = 'button'; retry.addEventListener('click', refresh); state.append(node('p', 'ยังโหลดข้อมูลไม่ได้ ตัวกรองที่เลือกยังคงอยู่'), retry); get('staffDocumentList').replaceChildren(state); } return false; }
    finally { fetching = false; controls(); }
  }
  function renderDetail(data) {
    const row = data.request, student = row.student || {}, root = get('staffDetailBody'), groups = node('div', undefined, 'staff-detail-groups');
    root.replaceChildren(); get('staffDocumentHistory').replaceChildren();
    get('staffDocumentType').value = selectedType; get('staffDocumentHeading').textContent = DOCUMENT_TITLES[selectedType];
    for (const [title, pairs] of [
      ['ข้อมูลนักศึกษา', [['นักศึกษา', `${student.first_name || '-'} ${student.last_name || ''}`], ['รหัสนักศึกษา', student.student_id], ['สาขา', student.major], ['อีเมล', student.email]]],
      ['สถานประกอบการ', [['ชื่อ', row.company_name], ['ที่อยู่ตามคำร้อง', row.company_address], ['จังหวัด', row.company_province], ['ผู้รับหนังสือ', row.letter_recipient_name], ['ตำแหน่ง / หน่วยงานผู้รับ', row.letter_recipient_position_department]]],
      ['คำร้องและช่วงปฏิบัติงาน', [['สถานะคำร้อง', STATUS[row.status] || row.status], ['ช่วงปฏิบัติงาน', `${row.work_start_date || '-'} – ${row.work_end_date || '-'}`]]],
    ]) {
      const group = node('section'), grid = node('dl', undefined, 'staff-detail-grid'); group.append(node('h3', title), grid);
      for (const [label, value] of pairs) grid.append(node('dt', label), node('dd', value || '-'));
      groups.append(group);
    }
    const reviewSection = node('details'); reviewSection.append(node('summary', 'ประวัติคำร้อง')); root.append(groups, reviewSection);
    for (const review of data.reviews || []) { const teacher = review.teacher, name = teacher ? `${teacher.academic_title || ''}${teacher.first_name} ${teacher.last_name}` : ROLES[review.actor_role] || 'ผู้ดำเนินการ'; reviewSection.append(node('p', `${name} · ${DECISIONS[review.decision] || 'ดำเนินการ'} · ${STATUS[review.from_status] || 'เริ่มคำร้อง'} → ${STATUS[review.to_status] || review.to_status} · ${date(review.createdAt)}${review.reason ? ` · ${review.reason}` : ''}`)); }
    if (data.blocking_fields?.length) get('staffDetailMessage').textContent = 'หลักฐานอนุมัติยังไม่ครบ ไม่สามารถจัดทำหนังสือแทนการอนุมัติได้';
    else if (data.missing_fields?.length) get('staffDetailMessage').textContent = 'ข้อมูลบางส่วนยังไม่ครบ กรุณากรอกเพิ่มเติมในแบบฟอร์มก่อนสร้างฉบับตัวอย่าง';
    else if (!data.eligible) get('staffDetailMessage').textContent = 'คำร้องยังไม่อยู่ในสถานะที่จัดการเอกสารได้';
    const doc = data.documents.find(row => row.document_type === selectedType && row.status !== 'cancelled');
    if (doc?.snapshot) {
      const saved = doc.snapshot, savedGrid = node('dl', undefined, 'staff-detail-grid'), savedSection = node('details'); savedSection.append(node('summary', 'ข้อมูล Snapshot ที่บันทึกในเอกสาร'), savedGrid); root.append(savedSection);
      for (const [label, value] of [['นักศึกษา', `${saved.student.first_name} ${saved.student.last_name}`], ['สาขา', saved.student.major], ['สถานประกอบการ', saved.request.company_name], ['ที่อยู่สำหรับส่งหนังสือ', saved.request.company_address], ['สถานที่ปฏิบัติงานจริง', saved.work_location?.address || 'ไม่ระบุใน Snapshot'], ['ช่วงปฏิบัติงาน', `${saved.request.work_start_date} – ${saved.request.work_end_date}`]]) savedGrid.append(node('dt', label), node('dd', value));
    }
    const savedState = doc || data.documents.find(row => row.document_type === selectedType);
    get('staffDocumentState').replaceChildren(statusBadge(document, savedState ? `${DOCUMENT_STATUS[savedState.status]} · ฉบับ ${savedState.version}` : 'ยังไม่มีเอกสาร', savedState?.status));
    const defaults = data.editor_defaults?.[selectedType] || {};
    for (const [key, id] of Object.entries(EDITOR_FIELDS)) get(id).value = key === 'document_number' ? doc?.document_number || ''
      : Object.hasOwn(doc?.metadata || {}, key) ? doc.metadata[key] || '' : defaults[key] || '';
    get('staffIssueDate').value ||= bangkokLocal(new Date()).slice(0, 10);
    const supplemental = get('staffSupplementFields'); supplemental.replaceChildren();
    for (const key of data.editor_missing_fields?.[selectedType] || []) {
      const label = node('label', data.supplemental_labels?.[key] || FIELDS[key] || key), input = node('input');
      input.dataset.supplementField = key; input.type = key.startsWith('request.work_') ? 'date' : 'text'; input.maxLength = ['request.company_address', 'work_location.address'].includes(key) ? 2000 : 255;
      input.value = doc?.metadata.manual_fields?.[key] || defaults.manual_fields?.[key] || ''; label.append(input); supplemental.append(label);
    }
    get('staffSupplementSection').hidden = !supplemental.children.length;
    get('staffA4Preview').hidden = false;
    editorBaseline = JSON.stringify(editorValues());
    get('staffSave').textContent = doc ? 'บันทึกการแก้ไขร่าง' : 'สร้างและบันทึกร่าง'; get('staffSave').dataset.defaultLabel = get('staffSave').textContent;
    get('staffGenerate').textContent = doc?.status === 'generated' ? 'สร้างฉบับตัวอย่างใหม่' : 'สร้างฉบับตัวอย่าง';
    get('staffGenerate').dataset.defaultLabel = get('staffGenerate').textContent;
    get('staffPlacementStatus').textContent = data.placement?.message || 'หนังสือส่งตัวยังรอยืนยันเงื่อนไข'; form.hidden = false;
    get('staffRecoveryNotice').textContent = data.recovery_ready ? 'หากต้องแก้ผลตอบรับ ให้ยกเลิกหนังสือส่งตัวเดิมพร้อมเหตุผลก่อน ประวัติฉบับเดิมยังเปิดอ่านได้' : 'การยกเลิกฉบับเดิมยังไม่เปิดใช้งาน กรุณาติดต่อผู้ดูแล';
    const response = data.company_response, responseHistory = get('staffCompanyResponseHistory'); responseHistory.replaceChildren(); get('staffCompanyResponseForm').hidden = false;
    get('staffCompanyResponseState').textContent = response ? `${RESPONSE_STATUS[response.status]} · วันที่ตอบกลับ ${date(response.responded_at)} · ฉบับ ${response.version} · ${response.super_admin_id ? 'Super Admin' : response.staff ? `${response.staff.first_name} ${response.staff.last_name}` : 'เจ้าหน้าที่'}${response.note ? ` · ${response.note}` : ''}` : 'ยังไม่มีผลตอบกลับ กรุณาสร้างหนังสือขอความอนุเคราะห์ให้เสร็จก่อนบันทึก';
    if (data.company_response_ready === false) get('staffCompanyResponseState').textContent = 'ระบบยังไม่พร้อมบันทึกผลตอบกลับ กรุณาติดต่อผู้ดูแล';
    if (response && !data.company_response_editable) get('staffCompanyResponseState').textContent += ' · ขณะนี้ยังแก้ไขไม่ได้ (ตรวจสอบหนังสือขอความอนุเคราะห์และหนังสือส่งตัว)';
    const cooperation = data.documents.find(row => row.document_type === 'cooperation');
    if (cooperation) get('staffCompanyResponseState').textContent += ` · กำลังบันทึกผลตอบรับสำหรับหนังสือขอความอนุเคราะห์ v${cooperation.version}`;
    get('staffCompanyResponseStatus').value = response?.status || 'accepted'; get('staffCompanyRespondedAt').value = response?.responded_at?.slice(0, 10) || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    get('staffCompanyResponseNote').value = response?.note || ''; get('staffCompanyCorrectionReason').value = ''; get('staffCompanyCorrectionLabel').hidden = !response; get('staffCompanyCorrectionReason').required = !!response;
    get('staffCompanyResponseSave').textContent = response ? 'บันทึกการแก้ไขผลตอบกลับ' : 'บันทึกผลตอบกลับ'; get('staffCompanyResponseSave').dataset.defaultLabel = get('staffCompanyResponseSave').textContent;
    for (const item of data.company_response_history || []) responseHistory.append(node('p', `ฉบับ ${item.version} · ${RESPONSE_STATUS[item.status]} · วันที่ตอบกลับ ${date(item.responded_at)} · ${item.super_admin_id ? 'Super Admin' : item.staff ? `${item.staff.first_name} ${item.staff.last_name}` : 'เจ้าหน้าที่'} · บันทึก ${date(item.createdAt)}${item.note ? ` · ${item.note}` : ''}${item.correction_reason ? ` · เหตุผลแก้ไข: ${item.correction_reason}` : ''}`, 'staff-document-history-item'));
    if (!data.company_response_history?.length) responseHistory.append(node('p', 'ยังไม่มีประวัติผลตอบกลับ'));
    const history = get('staffDocumentHistory');
    if (!data.revisions.length) history.append(node('p', 'ยังไม่มีประวัติเอกสาร'));
    for (const revision of data.revisions) {
      const owner = data.documents.find(doc => doc.id === revision.coop_document_id);
      const name = revision.actor_name || 'ไม่พบชื่อผู้ดำเนินการในประวัติ';
      history.append(node('p', `${DOCUMENT_TITLES[owner?.document_type] || 'เอกสาร'} · ฉบับ ${revision.version} · ${ACTIONS[revision.action]} · ${name} · ${date(revision.createdAt)}${revision.reason ? ` · เหตุผล: ${revision.reason}` : ''}${owner?.status !== 'generated' || owner?.version !== revision.version ? ' · ประวัติ ไม่ใช่ฉบับปัจจุบัน' : ''}`, 'staff-document-history-item'));
      if (owner && revision.status === 'generated') for (const [mode, label] of [['preview', 'ดูฉบับนี้'], ['download', 'ดาวน์โหลดฉบับนี้']]) { const button = node('button', label, 'teacher-button'); button.type = 'button'; button.addEventListener('click', () => preview(mode, revision.version, owner.document_type)); history.append(button); }
    }
  }
  async function openDetail(id) {
    if (!live()) return false;
    if (!submitting && editorDirty()) { toast('กรุณาบันทึกหรือยกเลิกการแก้ไขก่อนเปิดคำร้องอื่น', 'warning'); return false; }
    clearDetail(); detailId = id; panel.hidden = false; detailLoading = true; const sequence = detailSequence; controls(); get('staffDetailMessage').textContent = 'กำลังโหลดรายละเอียด...';
    try {
      const response = await detail(id); if (!live() || sequence !== detailSequence) return false;
      current = response.data; get('staffDetailMessage').textContent = ''; renderDetail(current); get('staffDetailHeading').focus(); return true;
    } catch (error) { if (!handle(error) && live() && sequence === detailSequence) get('staffDetailMessage').textContent = 'โหลดรายละเอียดไม่สำเร็จ กรุณาเปิดรายละเอียดอีกครั้ง'; return false; }
    finally { if (sequence === detailSequence) { detailLoading = false; controls(); } }
  }
  function ask(action, button) {
    if (!live() || !current || submitting || modalOpen || detailLoading) return;
    const id = detailId, documentType = selectedType, doc = current.documents.find(row => row.document_type === documentType && row.status !== 'cancelled');
    if (documentType === 'placement' && current.placement?.available !== true) { toast(current.placement?.message || 'ยังสร้างหนังสือส่งตัวไม่ได้', 'warning'); return; }
    if (action === 'generate' && editorDirty()) { toast('กรุณาบันทึกการแก้ไขร่างก่อนสร้างฉบับตัวอย่าง', 'warning'); return; }
    const body = action === 'generate' ? { version: doc?.version } : editorValues();
    if (action !== 'generate' && !body.issue_date) { toast('กรุณาระบุวันที่หนังสือ', 'error'); return; }
    const operation = action === 'generate' ? action : doc ? 'edit' : 'create'; modalOpen = true; controls();
    confirm({ returnFocus: button, fallbackFocus: () => get(button.id)?.disabled === false ? get(button.id) : get('staffDetailHeading'), title: operation === 'generate' ? 'สร้างฉบับตัวอย่างเอกสาร' : 'บันทึกร่างเอกสาร', message: 'ใช้ข้อมูลที่บันทึกไว้เพื่อสร้างฉบับตัวอย่าง ยังไม่ถือเป็นการออกหนังสืออย่างเป็นทางการ และไม่เปลี่ยนสถานะคำร้อง', confirmLabel: 'ยืนยัน', onClose: () => { modalOpen = false; controls(); }, onConfirm: async () => {
      if (!live()) return true;
      submitting = true; loading(button, true, 'กำลังบันทึก...'); controls();
      try {
        await save(id, documentType, operation, body); if (!live()) return true;
        document.dispatchEvent(new CustomEvent('staff:coop-document-changed', { detail: { id } }));
        toast('บันทึกเอกสารแล้ว', 'success'); clearPreview();
        const results = await Promise.all([refresh(), openDetail(id)]);
        if (results.some(result => !result) && live()) toast('บันทึกแล้ว แต่โหลดข้อมูลล่าสุดไม่สำเร็จ กรุณารีเฟรช', 'warning');
        return true;
      } catch (error) {
        if (handle(error) || !live()) return true;
        if (error.status === 409) { toast(errorMessage(error), 'warning'); if (editorDirty()) { toast('ร่างที่แก้ไขยังอยู่ กรุณาเก็บข้อความก่อนยกเลิกการแก้ไขเพื่อโหลดข้อมูลล่าสุด', 'warning'); return true; } await Promise.all([refresh(), openDetail(id)]); return true; }
        throw Error(errorMessage(error));
      } finally { submitting = false; loading(button, false, 'กำลังบันทึก...'); controls(); }
    } });
  }
  async function preview(mode, version, documentType = selectedType) {
    if (!live() || !current || submitting) return;
    const id = detailId, sequence = detailSequence, doc = current.documents.find(row => row.document_type === documentType);
    const draft = mode === 'preview' && version === undefined && documentType === selectedType;
    if (!draft && (!doc || (!version && doc.status !== 'generated'))) return;
    submitting = true; const button = get(mode === 'download' ? 'staffDownload' : 'staffPreview'); loading(button, true, 'กำลังโหลด...'); controls();
    try {
      const blob = draft ? await draftPreview(id, documentType, editorValues()) : await content(id, documentType, mode, version || doc.version);
      if (!live() || sequence !== detailSequence) return;
      if (mode === 'download') download(blob, `${doc.status !== 'generated' || (version && version !== doc.version) ? 'historical-' : ''}${documentType}-${doc.id}-v${version || doc.version}.html`);
      else { clearPreview(); previewUrl = url.createObjectURL(blob); get('staffPreviewFrame').src = previewUrl; get('staffPreviewFrame').hidden = false; get('staffPreviewHint').hidden = true;
        get('staffPreviewLabel').textContent = draft ? 'ตัวอย่างก่อนบันทึก — ยังไม่สร้างหรือแก้ไขฉบับเอกสาร' : `${doc.status !== 'generated' || (version && version !== doc.version) ? 'ประวัติ ไม่ใช่ฉบับปัจจุบัน' : 'ฉบับปัจจุบัน'} v${version || doc.version} — เอกสารตัวอย่าง ไม่ใช่หนังสือทางการ`; }
    } catch (error) { if (!handle(error) && live()) toast(mode === 'download' ? 'ดาวน์โหลดไม่สำเร็จ กรุณาลองใหม่' : 'โหลดฉบับตัวอย่างไม่สำเร็จ กรุณาลองใหม่', 'error'); }
    finally { submitting = false; loading(button, false, 'กำลังโหลด...'); controls(); }
  }
  function askCompanyResponse() {
    if (!live() || !current || submitting || modalOpen || detailLoading || current.company_response_editable !== true) return;
    const id = detailId, response = current.company_response, correcting = !!response;
    const cooperation = current.documents.find(row => row.document_type === 'cooperation');
    const body = { status: get('staffCompanyResponseStatus').value, responded_at: get('staffCompanyRespondedAt').value, note: get('staffCompanyResponseNote').value.trim() || null, ...(correcting ? { version: response.version, correction_reason: get('staffCompanyCorrectionReason').value.trim() } : {}) };
    body.cooperation_document_id = cooperation?.id; body.cooperation_version = cooperation?.version;
    if (!body.responded_at || (correcting && !body.correction_reason)) { toast('กรุณาระบุวันที่ตอบกลับและเหตุผลแก้ไขให้ครบ', 'error'); return; }
    const button = get('staffCompanyResponseSave'); modalOpen = true; controls();
    confirm({ returnFocus: get('staffCompanyResponseSave'), fallbackFocus: () => get('staffCompanyResponseSave')?.disabled === false ? get('staffCompanyResponseSave') : get('staffDetailHeading'), title: correcting ? 'ยืนยันการแก้ไขผลตอบกลับ' : 'ยืนยันผลตอบกลับสถานประกอบการ', message: `${RESPONSE_STATUS[body.status] || '-'} · ${body.responded_at} การบันทึกนี้จะกำหนดสิทธิ์สร้างหนังสือส่งตัวจากข้อมูลที่เก็บในระบบ`, confirmLabel: 'ยืนยัน', onClose: () => { modalOpen = false; controls(); }, onConfirm: async () => {
      if (!live()) return true;
      submitting = true; loading(button, true, 'กำลังบันทึก...'); controls();
      try {
        await responseSave(id, body, correcting); if (!live()) return true;
        toast('บันทึกผลตอบกลับแล้ว', 'success'); clearPreview();
        const results = await Promise.all([refresh(), openDetail(id)]);
        if (results.some(result => !result) && live()) toast('บันทึกแล้ว แต่โหลดข้อมูลล่าสุดไม่สำเร็จ กรุณารีเฟรช', 'warning');
        return true;
      } catch (error) {
        if (handle(error) || !live()) return true;
        if (error.status === 409) { toast(errorMessage(error), 'warning'); await Promise.all([refresh(), openDetail(id)]); return true; }
        throw Error(errorMessage(error));
      } finally { submitting = false; loading(button, false, 'กำลังบันทึก...'); controls(); }
    } });
  }
  get('staffCompanyResponseForm').addEventListener('submit', event => { event.preventDefault(); askCompanyResponse(); });
  get('staffPlacementRecover').addEventListener('click', () => {
    const placement = current?.documents?.find(row => row.document_type === 'placement');
    if (!live() || submitting || modalOpen || fetching || detailLoading || editorDirty() || !current?.recovery_ready || !['draft', 'generated'].includes(placement?.status)) return;
    const id = detailId, version = placement.version; modalOpen = true; controls();
    confirm({ variant: 'warning', title: 'ยกเลิกหนังสือส่งตัวฉบับเดิม', message: `ยกเลิก v${version} เพื่อแก้ผลตอบรับ ฉบับนี้จะไม่ใช่ฉบับปัจจุบัน ประวัติและไฟล์เดิมยังอยู่ หลังยกเลิกให้บันทึกผลตอบรับจริงล่าสุดก่อนสร้างร่างใหม่`, reasonLabel: 'เหตุผลที่จำเป็น', reasonMaxLength: 2000, returnFocus: get('staffPlacementRecover'), fallbackFocus: get('staffDetailHeading'), onClose: () => { modalOpen = false; controls(); }, onConfirm: async reason => {
      if (!live() || submitting) return;
      submitting = true; controls();
      try { await recover(id, { version, reason }); if (!live()) return; editorBaseline = null; document.dispatchEvent(new CustomEvent('staff:coop-document-changed', { detail: { id } })); const results = await Promise.all([refresh(), openDetail(id)]); toast(results.every(Boolean) ? 'ยกเลิกฉบับเดิมแล้ว กรุณาบันทึกผลตอบรับจริงล่าสุดพร้อมเหตุผล' : 'ยกเลิกแล้ว แต่โหลดข้อมูลล่าสุดไม่สำเร็จ กรุณารีเฟรช', results.every(Boolean) ? 'success' : 'warning'); }
      catch (error) { if (handle(error) || !live()) return; if (error.status === 409) { editorBaseline = null; await openDetail(id); toast(errorMessage(error), 'warning'); return; } throw error; }
      finally { submitting = false; controls(); }
    } });
  });
  get('staffDocumentType').addEventListener('change', () => { if (!current || submitting || modalOpen) return; if (editorDirty()) { get('staffDocumentType').value = selectedType; toast('กรุณาบันทึกหรือยกเลิกการแก้ไขก่อนเปลี่ยนประเภทหนังสือ', 'warning'); return; } selectedType = get('staffDocumentType').value === 'placement' ? 'placement' : 'cooperation'; clearPreview(); renderDetail(current); controls(); });
  get('staffPlacementCreate').addEventListener('click', () => { if (!current || submitting || modalOpen || current.placement?.available !== true) return; if (editorDirty()) { toast('กรุณาบันทึกหรือยกเลิกการแก้ไขก่อนเปลี่ยนประเภทหนังสือ', 'warning'); return; } selectedType = 'placement'; clearPreview(); renderDetail(current); controls(); get('staffDocumentHeading').focus(); });
  get('staffSearchForm').addEventListener('submit', async event => { event.preventDefault(); offset = 0; await refresh(); });
  for (const id of ['staffStatus', 'staffDocumentStatus', 'staffDocumentYear', 'staffDocumentSemester', 'staffDocumentProgram', 'staffQueueType']) get(id).addEventListener('change', async () => { if (fetching || detailLoading || submitting || modalOpen) return; if (id === 'staffDocumentYear') populatePeriodFilters(get('staffDocumentYear'), get('staffDocumentSemester'), periods); offset = 0; await refresh(); });
  document.addEventListener('staff:open-document-request', event => {
    if (live() && !submitting && !modalOpen && !detailLoading && typeof event.detail?.id === 'string') openDetail(event.detail.id);
  });
  get('staffDocumentReset').addEventListener('click', () => { if (!live() || fetching || detailLoading || submitting || modalOpen) return; for (const id of ['staffSearch', 'staffStatus', 'staffDocumentYear', 'staffDocumentSemester', 'staffDocumentProgram']) get(id).value = ''; get('staffQueueType').value = 'cooperation'; get('staffDocumentStatus').value = 'all'; offset = 0; refresh(); });
  get('staffPrev').addEventListener('click', async () => { offset -= PAGE_SIZE; await refresh(); }); get('staffNext').addEventListener('click', async () => { offset += PAGE_SIZE; await refresh(); });
  document.addEventListener('staff:viewchange', event => { if (event.detail?.view === 'documents' && live() && !submitting && !modalOpen && !detailLoading && !editorDirty()) refresh(); });
  get('staffLogout').addEventListener('click', revoke);
  get('staffDetailClose').addEventListener('click', () => { if (submitting || modalOpen || detailLoading) return; if (editorDirty()) { toast('กรุณาบันทึกหรือยกเลิกการแก้ไขก่อนปิดรายละเอียด', 'warning'); return; } clearDetail(); detailId = null; panel.hidden = true; detailLoading = false; controls(); });
  form.addEventListener('input', () => { clearPreview(); controls(); });
  get('staffRevert').addEventListener('click', () => {
    if (!live() || submitting || modalOpen || !editorDirty()) return;
    modalOpen = true; controls();
    confirm({ title: 'ยกเลิกการแก้ไขที่ยังไม่บันทึก', message: 'ข้อความที่ยังไม่บันทึกจะถูกทิ้ง แล้วโหลดฉบับล่าสุดจากระบบ โดยไม่ลบหรือย้อนประวัติเอกสาร',
      returnFocus: get('staffRevert'), fallbackFocus: () => get('staffDocumentHeading'), confirmLabel: 'ยกเลิกการแก้ไข',
      onClose: () => { modalOpen = false; controls(); }, onConfirm: async () => { editorBaseline = null; await openDetail(detailId); return true; } });
  });
  form.addEventListener('submit', event => { event.preventDefault(); ask('save', get('staffSave')); }); get('staffGenerate').addEventListener('click', () => ask('generate', get('staffGenerate')));
  get('staffPreview').addEventListener('click', () => preview('preview')); get('staffDownload').addEventListener('click', () => preview('download'));
  get('staffPrint').addEventListener('click', () => { if (!live() || !previewUrl) return; try { get('staffPreviewFrame').contentWindow.print(); } catch { toast('พิมพ์ไม่สำเร็จ กรุณาดาวน์โหลดฉบับตัวอย่างแล้วเปิดเพื่อพิมพ์', 'error'); } });
  document.defaultView?.addEventListener('storage', () => { if (token && storage.getItem(STAFF_TOKEN_KEY) !== token) clearPreview(); });
  document.defaultView?.addEventListener('pagehide', clearPreview);
  controls();
  const ready = (async () => {
    if (!token) { revoke(); return; }
    try { const response = await me(); if (storage.getItem(STAFF_TOKEN_KEY) !== token) return; if (!response.data?.id || response.data.is_active !== true) { revoke(); return; } authorized = true; get('staffName').textContent = `${response.data.first_name} ${response.data.last_name}`; await refresh(); return response.data; }
    catch (error) { if (!handle(error)) { say('ตรวจสอบบัญชีเจ้าหน้าที่ไม่สำเร็จ กรุณาโหลดหน้าใหม่', true); controls(); } }
  })();
  return { ready, refresh, openDetail };
}
// Staff-only shell reuses the document session, APIs and mounted workspaces.
function mountStaffWorkspace({ document, target, sessionReady }) {
  if (!document.body.hasAttribute('data-staff-workspace') || document.body.dataset.staffMounted) return;
  document.body.dataset.staffMounted = 'true';
  const get = id => document.getElementById(id);
  const finalRoot = get('staffFinalExam');
  const topicLink = document.querySelector('.sidebar-menu a[href="#co09Manager"]');
  const finalLink = topicLink?.cloneNode(true);
  if (finalRoot && finalLink) {
    finalLink.href = '#staffFinalExam'; finalLink.title = 'จัดตารางสอบจบโครงการ 100%'; finalLink.dataset.finalStaffLink = ''; finalLink.hidden = true;
    finalLink.querySelector('.staff-sidebar-item-label').textContent = finalLink.title;
    topicLink.after(finalLink);
  }
  mountStaffSidebar({ document });
  let finalManager;
  const token = roleSessionStorage.getItem(STAFF_TOKEN_KEY);
  const live = () => !!token && roleSessionStorage.getItem(STAFF_TOKEN_KEY) === token;
  const views = {
    staffOverview: 'ภาพรวมงานเจ้าหน้าที่', staffCoopRequests: 'ตรวจสอบคำร้องสหกิจศึกษา',
    documents: 'จัดการเอกสารสหกิจศึกษา', staffPrerequisiteCatalog: 'จัดการเกณฑ์สหกิจศึกษา',
    staffCompanies: 'จัดการสถานประกอบการ', co09Manager: 'จัดการสอบหัวข้อ CO-09',
    staffFinalExam: 'จัดตารางสอบจบโครงการ 100%',
    staffTeachers: 'จัดการข้อมูลอาจารย์',
    activities: 'ปฏิทินกิจกรรมสหกิจศึกษา', 'own-account': 'ข้อมูลส่วนตัว',
  };
  let authorized = false, overviewBusy = false, overviewLoaded = false, activeView;
  let overviewSerial = 0;
  const overviewFailures = new Set(), queueCards = new Map();
  const teachers = mountStaffTeachers({ document, target, storage: roleSessionStorage });
  const mountCompanies = () => mountCompanyDirectory({ root: get('staffCompanies'),
    request: (path, options) => staffRequest('/api/staff/companies' + path, options),
    getToken: () => roleSessionStorage.getItem(STAFF_TOKEN_KEY), onUnauthorized: accessError });
  let companies = mountCompanies();
  target.addEventListener('pagehide', () => { companies.dispose(); finalManager?.setActive(false); });
  target.addEventListener('pageshow', event => { if (event.persisted && live()) { companies = mountCompanies(); navigate(); } });
  target.addEventListener('storage', () => { if (!live()) companies.dispose(); });
  const node = (tag, text, cls) => { const el = document.createElement(tag); if (text !== undefined) el.textContent = text; if (cls) el.className = cls; return el; };
  const say = (id, text, error = false) => { get(id).textContent = text; get(id).setAttribute('role', error ? 'alert' : 'status'); };
  const date = value => value && Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok' }).format(new Date(value)) : 'ไม่ระบุ';
  function accessError(error) {
    if (!live() || [401, 403].includes(error.status)) {
      authorized = false; ++overviewSerial; companies.dispose();
      finalManager?.revoke('ไม่สามารถยืนยันเซสชันเจ้าหน้าที่ได้ กรุณาเข้าสู่ระบบใหม่');
      if (finalLink) finalLink.hidden = true;
      get('staffOverviewQueues').replaceChildren();
      get('staffOverviewDocumentsSummary').replaceChildren();
      get('staffOverviewDocumentsSummary').removeAttribute('aria-busy');
      queueCards.clear(); overviewFailures.clear();
      controls(); return true;
    }
    return false;
  }
  function controls() {
    get('staffOverviewQueues').setAttribute('aria-busy', String(overviewBusy));
    for (const retry of get('staffOverview').querySelectorAll('[data-overview-retry]')) retry.disabled = !authorized || !live() || overviewBusy;
  }
  function navigate(focus = false) {
    let hash; try { hash = decodeURIComponent(target.location.hash.slice(1)); } catch { hash = ''; }
    const legacyJobs = hash === 'staffJobs';
    if (legacyJobs) hash = 'staffCompanies';
    const nested = get(hash)?.closest('[data-staff-panel]')?.id;
    const view = Object.hasOwn(views, hash) ? hash : Object.hasOwn(views, nested) ? nested : 'staffOverview';
    if (activeView === 'staffCoopRequests' && view !== activeView && get('staffCoopRequests')?.staffCanLeave?.() === false) {
      target.history.replaceState(null, '', '#staffCoopRequests');
      showToast('กรุณาปิดหน้าตรวจ C04 และบันทึกหรือยกเลิกร่างก่อนเปลี่ยนหน้า', 'warning'); return;
    }
    if (activeView === 'staffPrerequisiteCatalog' && view !== activeView && get('staffPrerequisiteCatalog')?.staffCanLeave?.() === false) {
      target.history.replaceState(null, '', '#staffPrerequisiteCatalog');
      showToast('กรุณาบันทึกหรือยกเลิกร่างเกณฑ์ และรอให้การดำเนินการเสร็จก่อนเปลี่ยนหน้า', 'warning'); return;
    }
    if (activeView === 'staffCompanies' && view !== activeView && !companies.canLeave()) {
      target.history.replaceState(null, '', '#staffCompanies');
      showToast('กรุณาปิดหน้าต่างสถานประกอบการก่อนเปลี่ยนหน้า', 'warning'); return;
    }
    if (activeView === 'staffTeachers' && view !== activeView && !teachers?.canLeave()) {
      target.history.replaceState(null, '', '#staffTeachers');
      showToast('กรุณาบันทึกหรือยกเลิกร่างก่อนเปลี่ยนหน้า และรอให้การบันทึกเสร็จ', 'warning');
      return;
    }
    if (activeView === 'documents' && view !== activeView && get('documents')?.staffCanLeave?.() === false) {
      target.history.replaceState(null, '', '#documents');
      showToast('กรุณาบันทึกหรือยกเลิกร่าง และรอให้การดำเนินการเอกสารเสร็จก่อนเปลี่ยนหน้า', 'warning'); return;
    }
    if (activeView === 'co09Manager' && view !== activeView && get('co09Manager')?.staffCanLeave?.() === false) { target.history.replaceState(null, '', '#co09Manager'); showToast('กรุณาปิดรายละเอียดและจัดการร่าง CO-09 ก่อนเปลี่ยนหน้า', 'warning'); return; }
    if (activeView === 'staffFinalExam' && view !== activeView && finalManager?.canLeave() === false) { target.history.replaceState(null, '', '#staffFinalExam'); showToast('กรุณารอให้การดำเนินการตารางสอบเสร็จก่อนเปลี่ยนหน้า', 'warning'); return; }
    if (activeView === 'activities' && view !== activeView && get('activities')?.staffCanLeave?.() === false) { target.history.replaceState(null, '', '#activities'); showToast('กรุณาปิดแบบฟอร์มกิจกรรมและรอให้การดำเนินการเสร็จก่อนเปลี่ยนหน้า', 'warning'); return; }
    if (activeView === 'own-account' && view !== activeView && get('own-account')?.staffCanLeave?.() === false) {
      target.history.replaceState(null, '', '#own-account');
      showToast('กรุณาบันทึกหรือยกเลิกร่าง และรอให้การดำเนินการเสร็จก่อนเปลี่ยนหน้า', 'warning'); return;
    }
    for (const [id] of Object.entries(views)) { const panel = get(id); if (panel) panel.hidden = id !== view; }
    for (const link of document.querySelectorAll('.sidebar-menu [data-staff-view]')) {
      const selected = link.hash === `#${view}`; link.classList.toggle('active', selected);
      if (selected) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
    }
    get('staffPageContext').textContent = views[view];
    document.title = `${views[view]} | CWIE-IT CoopConnect`;
    if (focus && activeView !== view) {
      const heading = get(view)?.querySelector('h1, h2');
      if (heading) { heading.tabIndex = -1; heading.focus(); } else get('staffWorkspace').focus();
    }
    const changed = activeView !== view;
    activeView = view;
    document.dispatchEvent(new CustomEvent('staff:viewchange', { detail: { view } }));
    teachers?.setActive(view === 'staffTeachers');
    finalManager?.setActive(authorized && live() && view === 'staffFinalExam');
    if (authorized && live()) {
      if (view === 'staffOverview' && (!overviewLoaded || changed)) refreshOverview();
      companies.setActive(view === 'staffCompanies', legacyJobs);
    }
  }
  document.querySelector('.staff-skip-link').addEventListener('click', event => { event.preventDefault(); get('staffWorkspace').focus(); });
  document.addEventListener('click', event => {
    const link = event.target.closest('[data-staff-view]');
    if (!link || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (link.hash === target.location.hash) { event.preventDefault(); navigate(true); get(activeView)?.querySelector('h1, h2')?.focus(); }
  });
  target.addEventListener('hashchange', () => navigate(true));
  document.addEventListener('staff:accountmounted', () => navigate());

  const overviewSections = [
    { key: 'requests', title: 'คำร้องรออาจารย์ที่ปรึกษา', icon: 'file-circle-check', action: 'ดูคำร้อง', href: '#staffCoopRequests', load: () => getStaffCoopRequests({ status: 'advisor_review', limit: 5, offset: 0 }), rows: result => result.data, label: row => `${row.student?.first_name || ''} ${row.student?.last_name || ''} · ${row.company_name || 'ไม่ระบุสถานประกอบการ'}` },
    { key: 'documents', title: 'คำร้องที่ยังไม่มีหนังสือขอความอนุเคราะห์', icon: 'file-lines', action: 'จัดการเอกสาร', href: '#documents', load: () => getDocumentQueue({ document_status: 'missing', limit: 5, offset: 0 }), rows: result => result.data, label: row => `${row.student?.first_name || ''} ${row.student?.last_name || ''} · ${row.company_name || 'ไม่ระบุสถานประกอบการ'}` },
    { key: 'jobs', title: 'ประกาศรับสมัครงานรอพิจารณา', icon: 'briefcase', action: 'พิจารณาประกาศงาน', href: '#staffJobs', load: () => staffRequest('/api/staff/job-postings?status=pending_review&limit=5&offset=0'), rows: result => result.data, label: row => `${row.title} · ${row.company?.name || 'ไม่ระบุสถานประกอบการ'}` },
    { key: 'activities', title: 'กิจกรรมที่ยังไม่สิ้นสุด', icon: 'calendar-days', action: 'ดูปฏิทินกิจกรรม', href: '#activities', load: () => listActivities({ from: `${bangkokLocal(new Date(), true)}+07:00`, limit: 5, offset: 0 }, true), rows: result => result.activities, label: row => `${row.title} · ${date(row.starts_at)}` },
    { key: 'summary', load: () => getStaffCoopRequests({ metadata: '1', limit: 1, offset: 0 }) },
  ];
  const overviewIcon = name => { const el = node('i', undefined, `fa-solid fa-${name}`); el.setAttribute('aria-hidden', 'true'); return el; };
  function prepareOverview() {
    if (queueCards.size) return;
    for (const queue of overviewSections.filter(section => section.key !== 'summary')) {
      const card = node('section', undefined, 'staff-card staff-work-queue'), header = node('header'), body = node('div', undefined, 'staff-queue-body');
      header.append(overviewIcon(queue.icon), node('h3', queue.title));
      const link = node('a', queue.action, 'teacher-button'); link.href = queue.href; link.dataset.staffView = ''; link.append(overviewIcon('arrow-right'));
      card.append(header, body, link); get('staffOverviewQueues').append(card); queueCards.set(queue.key, { card, body });
    }
  }
  function overviewError(root, key) {
    const error = node('div', undefined, 'staff-overview-error'), text = node('p', key === 'summary' ? 'ยังโหลดสรุปคำร้องและเอกสารไม่ได้' : 'ยังโหลดคิวงานนี้ไม่ได้'); text.setAttribute('role', 'alert');
    text.prepend(overviewIcon('circle-exclamation'));
    const retry = node('button', 'ลองอีกครั้ง', 'teacher-button'); retry.type = 'button'; retry.dataset.overviewRetry = key;
    retry.prepend(overviewIcon('arrow-rotate-right')); retry.addEventListener('click', () => refreshOverview(key));
    error.append(text, retry); root.replaceChildren(error);
  }
  async function refreshOverview(section = null) {
    if (!authorized || !live() || overviewBusy) return;
    overviewBusy = true; const ticket = ++overviewSerial; controls();
    prepareOverview(); say('staffOverviewMessage', section ? 'กำลังโหลดส่วนที่เลือก...' : 'กำลังโหลดภาพรวม...');
    const selected = overviewSections.filter(item => section === null || item.key === section);
    for (const item of selected) {
      const root = item.key === 'summary' ? get('staffOverviewDocumentsSummary') : queueCards.get(item.key).body;
      root.setAttribute('aria-busy', 'true'); root.replaceChildren(node('p', 'กำลังโหลดข้อมูล...', 'staff-overview-loading'));
    }
    const results = await Promise.allSettled(selected.map(item => Promise.resolve().then(item.load)));
    if (!live() || ticket !== overviewSerial) { overviewBusy = false; controls(); return; }
    const denied = results.find(result => result.status === 'rejected' && [401, 403].includes(result.reason.status));
    if (denied) { accessError(denied.reason); overviewBusy = false; say('staffOverviewMessage', 'ไม่มีสิทธิ์โหลดภาพรวม กรุณาเข้าสู่ระบบใหม่', true); controls(); return; }
    results.forEach((result, index) => {
      const queue = selected[index], root = queue.key === 'summary' ? get('staffOverviewDocumentsSummary') : queueCards.get(queue.key).body;
      root.removeAttribute('aria-busy');
      try {
        if (result.status !== 'fulfilled') throw result.reason;
        if (queue.key === 'summary') {
          renderTrackingSummary(root, result.value.data.summary);
        } else {
          const rows = queue.rows(result.value); if (!Array.isArray(rows)) throw Error('Queue unavailable');
          root.replaceChildren();
          if (!rows.length) { const empty = node('p', 'ยังไม่มีรายการในคิวนี้', 'staff-empty'); empty.prepend(overviewIcon('circle-check')); root.append(empty); }
          else { const list = node('ul', undefined, 'staff-queue-list'); for (const row of rows) list.append(node('li', queue.label(row))); root.append(list); }
        }
        overviewFailures.delete(queue.key);
      } catch {
        overviewFailures.add(queue.key); overviewError(root, queue.key);
      }
    });
    overviewBusy = false; overviewLoaded = true;
    say('staffOverviewMessage', overviewFailures.size ? 'บางส่วนยังโหลดไม่สำเร็จ กรุณาลองอีกครั้งในส่วนนั้น' : `อัปเดตข้อมูลแล้ว · ${date(new Date().toISOString())}`, !!overviewFailures.size); controls();
  }
  controls(); navigate();
  sessionReady.then(profile => {
    if (!profile || !live()) {
      say('staffOverviewMessage', 'ยังโหลดบัญชีไม่ได้ กรุณาโหลดหน้าใหม่หรือเข้าสู่ระบบอีกครั้ง', true);
      if (finalRoot) finalRoot.querySelector('[role="status"]').textContent = 'ยังตรวจสอบบัญชีไม่ได้ กรุณาโหลดหน้าใหม่หรือเข้าสู่ระบบอีกครั้ง';
      return;
    }
    authorized = true;
    if (finalRoot && profile.workspace_actor !== 'super_admin') {
      finalManager = mountFinalExams({ document, root: finalRoot, role: 'staff', onDenied: () => { if (finalLink) finalLink.hidden = true; } });
      if (finalLink) finalLink.hidden = false;
    } else if (finalRoot) finalRoot.querySelector('[role="status"]').textContent = 'สำหรับ Admin ให้เปิดจากพื้นที่ผู้ดูแลด้วยสิทธิ์จัดตารางสอบจบ';
    const name = [profile.first_name, profile.last_name].filter(Boolean).join(' ');
    get('staffWelcomeName').textContent = name;
    if (profile.workspace_actor === 'super_admin') {
      const back = document.createElement('a'); back.className = 'sidebar-item'; back.href = '/src/super_admin/super_admin.html';
      back.textContent = 'กลับพื้นที่ Super Admin'; document.querySelector('.sidebar-menu').append(back);
    }
    const navPosition = document.querySelector('.navbar .nav-user-info small');
    if (navPosition) navPosition.textContent = profile.workspace_actor === 'super_admin' ? 'Super Admin · พื้นที่เจ้าหน้าที่' : typeof profile.position === 'string' && profile.position.trim() ? profile.position : 'เจ้าหน้าที่ภาควิชา';
    const navAvatar = get('staffAvatar');
    if (navAvatar.dataset.staffPhotoOwner !== profile.id || !navAvatar.querySelector('img'))
      navAvatar.textContent = [profile.first_name, profile.last_name].filter(Boolean).map(part => Array.from(part.trim())[0] || '').join('');
    document.dispatchEvent(new CustomEvent('staff:profileloaded', { detail: profile }));
    get('staffDepartment').textContent = profile.department || 'ยังไม่ระบุภาควิชา';
    controls(); navigate();
  });
}
if (typeof document !== 'undefined' && document.getElementById('staffDocumentList')) {
  const documents = mountStaffDocuments({ document, storage: roleSessionStorage, location: window.location });
  mountStaffWorkspace({ document, target: window, sessionReady: documents.ready });
}
