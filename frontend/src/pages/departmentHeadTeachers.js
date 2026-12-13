import { getCurrentDepartmentHead, getHeadTeachers, getHeadTeacher, updateHeadTeacher, getHeadTeacherOptions, getHeadTeacherSummary, getHeadTeacherImage } from '../api/departmentHead.api.js';
import { TEACHER_TOKEN_KEY } from '../api/teacherProjectAdvisor.api.js';
import { showConfirmModal, showToast, setButtonLoading, mountContentModal } from '../ui/feedback.js';
import { teacherStatusBadge } from './teacherStatus.js';
import { mountHeadTeacherImages } from './departmentHeadTeacherImages.js';
import { headIcon } from './departmentHeadIcons.js';
import { normalizeTeacherField, teacherDirectoryErrors, teacherMajorOptions, renderTeacherDirectoryInfo, renderTeacherDirectoryProfile, teacherCatalogLoading, teacherCatalogEmpty } from './teacherDirectoryProfile.js';
import '../styles/staff_workspace.css';

const PAGE_SIZES = [10, 15, 20, 25, 50];
const editable = [
  ['first_name', 'headTeacherFirstName', 'headTeacherFirstNameError', 'ชื่อ'],
  ['last_name', 'headTeacherLastName', 'headTeacherLastNameError', 'นามสกุล'],
  ['first_name_en', 'headTeacherFirstNameEn', 'headTeacherFirstNameEnError', 'First Name'],
  ['last_name_en', 'headTeacherLastNameEn', 'headTeacherLastNameEnError', 'Last Name'],
  ['academic_title', 'headTeacherTitle', 'headTeacherTitleError', 'คำนำหน้าทางวิชาการ'],
  ['major', 'headTeacherMajorValue', 'headTeacherMajorError', 'สาขาวิชา'],
];

export function mountDepartmentHeadTeachers({ document, storage, location,
  me = getCurrentDepartmentHead, list = getHeadTeachers, read = getHeadTeacher, update = updateHeadTeacher, options = getHeadTeacherOptions, summary = getHeadTeacherSummary, image = getHeadTeacherImage,
  confirm = showConfirmModal, toast = showToast, onSessionInvalid = () => {}, onProfile = () => {} }) {
  const get = id => document.getElementById(id), root = get('headTeachers');
  if (!root) return;
  const target = document.defaultView, container = get('headTeachersList'), detail = get('headTeacherDialog');
  const form = get('headTeacherForm'), filterForm = get('headTeachersFilters');
  for (const [id, name, label] of [['headTeachersPrevious', 'chevronLeft', 'หน้าก่อนหน้า'], ['headTeachersNext', 'chevronRight', 'หน้าถัดไป']]) {
    const button = get(id); button.replaceChildren(headIcon(document, name));
    button.setAttribute('aria-label', label); button.title = label;
  }
  const tokenNow = () => storage.getItem(TEACHER_TOKEN_KEY);
  let active = false, authorized = false, profile = null, boundToken = null, sequence = 0, saveSequence = 0;
  let listLoading = false, saving = false, modalOpen = false, closeConfirmation;
  let rows = [], pageNumber = 1, pageSize = 10, totalItems = 0, totalPages = 0, loaded = false, applied = {};
  let record = null, baseline = null, editing = false, recordAvailable = false, needsRead = false, opener = null;
  let majors = [], catalogLoading = false, catalogReady = false, editorSequence = 0;
  let searchTimer, summarySequence = 0, filterSequence = 0, summaryLoading = false;
  let filterCatalogLoading = false, filterCatalogReady = false, forceClose = false;
  let detailLoading = false, detailSequence = 0;
  const images = mountHeadTeacherImages({ document, getToken: tokenNow, request: image, fallback: () => icon('person'),
    onUnauthorized: (error, token) => accessError(error, sequence, token),
  });
  const detailModal = mountContentModal({ document, overlay: get('headTeacherOverlay'), panel: detail,
    initialFocus: get('headTeacherDetailHeading'), returnFocus: () => findOpener(), fallbackFocus: get('headTeachersHeading'),
    canClose: () => {
      if (forceClose) return true;
      if (saving || modalOpen || listLoading) return false;
      if (dirty()) { discard(() => closeDetail()); return false; }
      return true;
    },
    onClose: () => { if (!forceClose) closeDetail(false); },
  });
  const normalized = normalizeTeacherField;
  const changes = () => !editing || !baseline ? {} : Object.fromEntries(editable.flatMap(([key, id]) => {
    const value = normalized(key, get(id).value);
    return value === normalized(key, baseline[key]) ? [] : [[key, value]];
  }));
  const dirty = () => Object.keys(changes()).length > 0;
  function node(tag, text, className) {
    const element = document.createElement(tag); if (text != null) element.textContent = text;
    if (className) element.className = className; return element;
  }
  function say(id, text, type = 'info') {
    if (id === 'headTeacherMessage' && editing) id = 'headTeacherSaveMessage';
    const message = get(id); message.textContent = text; message.dataset.type = type;
    message.setAttribute('role', type === 'error' ? 'alert' : 'status');
  }
  function controls() {
    const blocked = !authorized || !tokenNow() || saving || modalOpen || detailLoading;
    for (const id of ['headTeachersQuery', 'headTeachersMajor', 'headTeachersStatus', 'headTeachersClear', 'headTeachersClearQuery'])
      get(id).disabled = blocked || editing;
    get('headTeachersClearQuery').hidden = !get('headTeachersQuery').value;
    get('headTeachersCatalogRetry').disabled = blocked || editing || filterCatalogLoading;
    get('headTeachersSummaryRetry').disabled = blocked || editing || summaryLoading;
    // Search remains available during a list read; a later search supersedes it.
    get('headTeachersRetry').disabled = saving || modalOpen || listLoading || !tokenNow();
    get('headTeachersPageSize').disabled = blocked || editing || listLoading;
    get('headTeachersPrevious').disabled = blocked || editing || listLoading || !loaded || pageNumber <= 1;
    get('headTeachersNext').disabled = blocked || editing || listLoading || !loaded || pageNumber >= totalPages;
    for (const button of get('headTeachersPageNumbers').querySelectorAll('button')) {
      button.disabled = blocked || editing || listLoading || !loaded;
      button.setAttribute('aria-disabled', String(Number(button.dataset.page) === pageNumber));
    }
    for (const button of container.querySelectorAll('button')) button.disabled = blocked || editing || listLoading;
    get('headTeacherEdit').hidden = editing || !recordAvailable || record?.can_edit !== true;
    get('headTeacherEdit').disabled = blocked || listLoading || needsRead;
    form.hidden = !editing;
    get('headTeacherDetail').hidden = editing;
    get('headTeacherEditor').hidden = !editing;
    detail.dataset.mode = editing ? 'edit' : 'detail';
    detail.setAttribute('aria-labelledby', editing ? 'headTeacherEditorHeading' : 'headTeacherDetailHeading');
    get('headTeacherFields').disabled = blocked || listLoading || !recordAvailable || needsRead;
    get('headTeacherMajorValue').disabled = catalogLoading || !catalogReady;
    get('headTeacherCatalogRetry').disabled = blocked || listLoading || catalogLoading || !editing;
    get('headTeacherSave').disabled = blocked || listLoading || catalogLoading || !recordAvailable || needsRead || !dirty();
    get('headTeacherCancel').disabled = saving || modalOpen || listLoading;
    get('headTeacherClose').disabled = saving || modalOpen || listLoading;
    get('headTeacherDismiss').disabled = get('headTeacherClose').disabled;
    get('headTeacherEditorClose').disabled = saving || modalOpen || listLoading;
    get('headTeacherReload').hidden = detail.hidden || !needsRead;
    get('headTeacherReload').disabled = saving || modalOpen || listLoading || !tokenNow();
    get('headTeacherDraft').textContent = editing ? dirty() ? 'มีการเปลี่ยนแปลงที่ยังไม่บันทึก' : 'ยังไม่มีการเปลี่ยนแปลง' : '';
    container.setAttribute('aria-busy', String(listLoading));
    detail.setAttribute('aria-busy', String(saving || detailLoading || listLoading && !detail.hidden));
  }
  function findOpener() {
    return [...container.querySelectorAll('[data-teacher-detail]')].find(item => item.dataset.teacherDetail === opener);
  }
  function focusList() {
    (findOpener() || get('headTeachersHeading')).focus({ preventScroll: true });
  }
  function clearErrors() {
    for (const [, id, errorId] of editable) {
      get(id).setCustomValidity(''); get(id).removeAttribute('aria-invalid'); get(errorId).textContent = '';
    }
  }
  function closeDetail(restoreFocus = true) {
    forceClose = true; detailModal.close(); forceClose = false;
    ++editorSequence; majors = []; catalogLoading = catalogReady = false;
    ++detailSequence; detailLoading = false;
    record = baseline = null; editing = recordAvailable = needsRead = false;
    detail.hidden = true; get('headTeacherInfo').replaceChildren(); get('headTeacherIdentity').replaceChildren(); images.prune(); form.reset(); clearErrors();
    for (const id of ['headTeacherAccessInfo', 'headTeacherEditorSummary', 'headTeacherEditorAccess', 'headTeacherCurrentInfo']) get(id).replaceChildren();
    for (const id of ['headTeacherSaveMessage', 'headTeacherMessage', 'headTeacherProtection']) get(id).textContent = '';
    get('headTeacherRetry').hidden = true;
    say('headTeacherCatalogNote', ''); get('headTeacherCatalogRetry').hidden = true;
    say('headTeacherMessage', ''); controls(); if (restoreFocus) focusList();
  }
  function clearView() {
    images.reset();
    target.clearTimeout(searchTimer); ++summarySequence; ++filterSequence;
    summaryLoading = filterCatalogLoading = filterCatalogReady = false;
    resetSummary(); get('headTeachersSummary').setAttribute('aria-busy', 'false');
    get('headTeachersMajor').replaceChildren(newOption('ทุกสาขาวิชา', ''), newOption('ยังไม่กำหนดสาขา', 'unassigned'));
    say('headTeachersCatalogMessage', ''); say('headTeachersSummaryMessage', '');
    get('headTeachersCatalogRetry').hidden = get('headTeachersSummaryRetry').hidden = true;
    ++sequence; ++saveSequence; active = authorized = listLoading = saving = loaded = false;
    closeConfirmation?.(); closeConfirmation = null; modalOpen = false;
    rows = []; profile = boundToken = null; pageNumber = 1; pageSize = 10; totalItems = totalPages = 0; applied = {}; filterForm.reset();
    get('headTeachersPageSize').value = '10'; get('headTeachersPageNumbers').replaceChildren();
    setButtonLoading(get('headTeacherSave'), false, 'กำลังบันทึก...', 'บันทึกข้อมูล');
    container.replaceChildren(); closeDetail(false);
    get('headTeachersScope').textContent = 'ยังไม่ได้ยืนยันสิทธิ์ภาควิชา';
    get('headTeachersPage').textContent = ''; get('headTeachersRetry').hidden = true;
    say('headTeachersMessage', 'สถานะเข้าสู่ระบบเปลี่ยนแล้ว กรุณาเข้าสู่ระบบใหม่', 'error'); controls();
  }
  function current(ticket, token) {
    if (boundToken && tokenNow() !== boundToken) { clearView(); return false; }
    return active && sequence === ticket && !!token && tokenNow() === token;
  }
  function isHeadResponse(result) {
    return result?.success === true && typeof result.data?.id === 'string'
      && result.data.status === 'active' && result.data.is_department_head === true
      && typeof result.data.department === 'string' && !!result.data.department.trim();
  }
  function scopedTeacher(row) {
    // Additional response checks only; live backend RBAC remains authoritative.
    return row && typeof row.id === 'string' && /^[0-9a-f-]{36}$/i.test(row.id)
      && row.department === profile?.department && ['active', 'inactive'].includes(row.status)
      && typeof row.is_department_head === 'boolean'
      && ['first_name', 'last_name'].every(key => typeof row[key] === 'string')
      && ['email', 'major'].every(key => row[key] === null || typeof row[key] === 'string');
  }
  async function accessError(error, ticket, token, profileRequest = false) {
    if (![401, 403].includes(error.status) || !current(ticket, token)) return false;
    let revoked = error.status === 401 || profileRequest;
    if (!revoked) {
      // A teacher can leave this department without invalidating the Head session.
      try {
        const result = await me(); if (!current(ticket, token)) return true;
        if (isHeadResponse(result)) profile = result.data;
        else if (result?.success === true && result.data?.id) revoked = true;
      } catch (sessionError) {
        if (!current(ticket, token)) return true;
        revoked = [401, 403].includes(sessionError.status);
      }
    }
    if (!current(ticket, token)) return true;
    if (revoked) {
      clearView(); storage.removeItem(TEACHER_TOKEN_KEY);
      // The captured session was still current immediately before removal.
      onSessionInvalid(error);
      get('headTeachersSignIn').hidden = false;
      say('headTeachersMessage', error.status === 401 ? 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง'
        : 'บัญชีนี้ไม่มีสิทธิ์หัวหน้าภาควิชาแล้ว กรุณาเข้าสู่ระบบใหม่', 'error');
      controls(); return true;
    }
    images.reset(); rows = []; loaded = recordAvailable = false; needsRead = true;
    totalItems = totalPages = 0; renderPagination(); get('headTeachersPage').textContent = '';
    container.replaceChildren(); renderInfo(); controls();
    return false;
  }
  function errorText(error) {
    if (error.status === 400) return 'ข้อมูลหรือตัวกรองไม่ถูกต้อง กรุณาตรวจสอบข้อมูลแล้วลองอีกครั้ง';
    if (error.status === 403) return 'ไม่มีสิทธิ์เข้าถึงข้อมูลนี้ กรุณาโหลดรายชื่อในภาควิชาล่าสุด';
    if (error.status === 404) return 'ไม่พบอาจารย์นี้แล้ว กรุณาโหลดข้อมูลล่าสุด ร่างที่แก้ยังอยู่';
    if (error.status === 409) return 'ข้อมูลขัดแย้งกับรายการปัจจุบัน กรุณาโหลดข้อมูลล่าสุดและตรวจร่างก่อนบันทึกอีกครั้ง';
    return 'โหลดหรือบันทึกข้อมูลไม่สำเร็จ การเชื่อมต่อหรือบริการอาจขัดข้อง กรุณาลองอีกครั้ง';
  }
  function newOption(label, value) {
    const option = node('option', label); option.value = value; return option;
  }
  function resetSummary() {
    for (const id of ['headTeachersTotal', 'headTeachersActive', 'headTeachersInactive']) get(id).textContent = '—';
  }
  function auxiliaryCurrent(ticket, latest, token, department) {
    return active && ticket === latest && !!token && tokenNow() === token && boundToken === token && profile?.department === department;
  }
  async function loadSummary() {
    if (!active || !authorized) return;
    const token = tokenNow(), department = profile.department, ticket = ++summarySequence;
    const isCurrent = () => auxiliaryCurrent(ticket, summarySequence, token, department);
    summaryLoading = true; resetSummary(); get('headTeachersSummary').setAttribute('aria-busy', 'true');
    get('headTeachersSummaryRetry').hidden = true; say('headTeachersSummaryMessage', 'กำลังโหลดจำนวนอาจารย์ทั้งภาควิชา...'); controls();
    try {
      const response = await summary(); if (!isCurrent()) return;
      const data = response?.data;
      if (response?.success !== true || data?.department !== department
        || !['total', 'active', 'inactive'].every(key => Number.isSafeInteger(data[key]) && data[key] >= 0)
        || data.active + data.inactive !== data.total) throw Error('Invalid summary response');
      for (const [id, key] of [['headTeachersTotal', 'total'], ['headTeachersActive', 'active'], ['headTeachersInactive', 'inactive']])
        get(id).textContent = data[key].toLocaleString('th-TH');
      say('headTeachersSummaryMessage', 'จำนวนอาจารย์ทั้งภาควิชา ไม่ขึ้นกับตัวกรองหรือหน้ารายการ');
    } catch (error) {
      if (!isCurrent() || await accessError(error, sequence, token) || !isCurrent()) return;
      resetSummary(); say('headTeachersSummaryMessage', 'โหลดจำนวนอาจารย์ไม่สำเร็จ กรุณาลองอีกครั้ง', 'error');
      get('headTeachersSummaryRetry').hidden = false;
    } finally {
      if (isCurrent()) { summaryLoading = false; get('headTeachersSummary').setAttribute('aria-busy', 'false'); controls(); }
    }
  }
  async function loadFilterOptions() {
    if (!active || !authorized || filterCatalogLoading) return;
    const token = tokenNow(), department = profile.department, ticket = ++filterSequence;
    const isCurrent = () => auxiliaryCurrent(ticket, filterSequence, token, department);
    filterCatalogLoading = true; get('headTeachersCatalogRetry').hidden = true;
    say('headTeachersCatalogMessage', 'กำลังโหลดสาขาวิชา...'); controls();
    try {
      const response = await options(); if (!isCurrent()) return;
      if (response?.success !== true || !Array.isArray(response.data?.majors)
        || response.data.majors.some(major => typeof major !== 'string' || !major.trim() || major.length > 255)) throw Error('Invalid catalog');
      const selected = get('headTeachersMajor').value, values = [...new Set(response.data.majors)];
      get('headTeachersMajor').replaceChildren(newOption('ทุกสาขาวิชา', ''), newOption('ยังไม่กำหนดสาขา', 'unassigned'),
        ...values.map(value => newOption(value, `catalog:${value}`)));
      // A selected catalog entry may have been withdrawn; retain that applied filter until cleared.
      if (selected.startsWith('catalog:') && !values.includes(selected.slice(8)))
        get('headTeachersMajor').append(newOption(`${selected.slice(8)} (ตัวกรองเดิม)`, selected));
      get('headTeachersMajor').value = selected;
      filterCatalogReady = true;
      say('headTeachersCatalogMessage', values.length ? '' : 'ยังไม่มีสาขาใน Catalog ใช้การค้นหา สถานะ หรือยังไม่กำหนดสาขาได้');
      get('headTeachersCatalogRetry').hidden = true;
    } catch (error) {
      if (!isCurrent() || await accessError(error, sequence, token) || !isCurrent()) return;
      say('headTeachersCatalogMessage', 'โหลดสาขาไม่สำเร็จ ใช้การค้นหาและสถานะได้ หรือลองโหลดสาขาอีกครั้ง', 'error');
      get('headTeachersCatalogRetry').hidden = false;
    } finally { if (isCurrent()) { filterCatalogLoading = false; controls(); } }
  }
  function fullName(row) { return [row.academic_title, row.first_name, row.last_name].filter(Boolean).join(' '); }
  function icon(kind) { return headIcon(document, kind); }
  function statusBadge(row) {
    return teacherStatusBadge(document, row.status === 'active' ? 'ใช้งานอยู่' : 'ปิดใช้งาน', row.status === 'active' ? 'verified' : 'inactive');
  }
  function renderInfo() {
    const info = get('headTeacherInfo'); info.replaceChildren();
    get('headTeacherIdentity').replaceChildren(); get('headTeacherAccessInfo').replaceChildren();
    for (const id of ['headTeacherEditorSummary', 'headTeacherEditorAccess', 'headTeacherCurrentInfo']) get(id).replaceChildren();
    images.prune();
    if (!recordAvailable) return;
    renderTeacherDirectoryProfile(document, get('headTeacherIdentity'), record, images);
    renderTeacherDirectoryInfo(document, record, info, get('headTeacherAccessInfo'));
    renderTeacherDirectoryProfile(document, get('headTeacherEditorSummary'), record, images, true);
    const snapshot = document.createElement('dl'); snapshot.className = 'staff-teacher-info';
    renderTeacherDirectoryInfo(document, record, snapshot, get('headTeacherEditorAccess'));
    get('headTeacherCurrentInfo').replaceChildren(snapshot);
    get('headTeacherProtection').textContent = record.can_edit ? '' : 'บัญชีผู้ดูแลระบบอ่านได้เท่านั้น ไม่อนุญาตให้แก้ไขผ่านหน้าจัดการอาจารย์';
  }
  function beginEdit() {
    if (!recordAvailable || record.can_edit !== true || needsRead || saving || listLoading || modalOpen || detailLoading) return;
    baseline = { ...record }; editing = true; clearErrors();
    for (const [key, id] of editable) get(id).value = record[key] ?? '';
    ++editorSequence; majors = []; catalogReady = false; majorOptions(record.major);
    say('headTeacherMessage', ''); controls();
    get('headTeacherFirstName').focus();
    loadOptions();
  }
  function majorOptions(selected = get('headTeacherMajorValue').value) {
    teacherMajorOptions(document, get('headTeacherMajorValue'), majors, baseline?.major, selected);
  }
  async function loadOptions() {
    if (!editing || saving || modalOpen || catalogLoading) return;
    const token = tokenNow(), ticket = sequence, editorTicket = editorSequence;
    const isCurrent = () => current(ticket, token) && editorTicket === editorSequence && editing;
    let failed = false;
    catalogLoading = true; get('headTeacherCatalogRetry').hidden = true;
    say('headTeacherCatalogNote', teacherCatalogLoading); controls();
    try {
      const response = await options(); if (!isCurrent()) return;
      if (response?.success !== true || !Array.isArray(response.data?.majors)
        || response.data.majors.some(major => typeof major !== 'string' || !major.trim() || major.length > 255))
        throw Error('Invalid teacher options');
      majors = response.data.majors; catalogReady = majors.length > 0; majorOptions();
      say('headTeacherCatalogNote', catalogReady ? '' : teacherCatalogEmpty);
    } catch (error) {
      if (!isCurrent() || await accessError(error, ticket, token) || !isCurrent()) return;
      failed = true;
      catalogReady = false;
      say('headTeacherCatalogNote', 'โหลดสาขาไม่สำเร็จ ยังแก้ชื่อโดยคงสาขาเดิมได้ หรือลองโหลดสาขาอีกครั้ง', 'error');
    } finally {
      if (editorTicket === editorSequence) {
        catalogLoading = false; get('headTeacherCatalogRetry').hidden = !failed; controls();
      }
    }
  }
  async function readRecord(reconcile = false) {
    if (!record || saving || modalOpen || detailLoading) return false;
    const id = record.id, token = tokenNow(), ticket = sequence, readTicket = ++detailSequence;
    const isCurrent = () => readTicket === detailSequence && current(ticket, token) && record?.id === id;
    detailLoading = true; get('headTeacherRetry').hidden = true; say('headTeacherMessage', 'กำลังโหลดรายละเอียดล่าสุด...'); controls();
    try {
      const response = await read(id); if (!isCurrent()) return false;
      if (response?.success !== true || !scopedTeacher(response.data) || response.data.id !== id || !/^"[a-f0-9]{64}"$/.test(response.data.version) || typeof response.data.can_edit !== 'boolean') throw Error('Invalid teacher detail');
      record = { ...response.data }; recordAvailable = true; renderInfo();
      if (editing && reconcile) { baseline.version = record.version; needsRead = !record.can_edit; }
      else if (!editing) needsRead = false;
      say('headTeacherMessage', editing ? 'ข้อมูลล่าสุดแสดงด้านล่าง ร่างในฟอร์มยังอยู่ กรุณาตรวจสอบก่อนบันทึกอีกครั้ง' : '');
      return true;
    } catch (error) {
      if (!isCurrent() || await accessError(error, ticket, token) || !isCurrent()) return false;
      needsRead = true; if (!editing) recordAvailable = false;
      say('headTeacherMessage', `${errorText(error)}${editing ? ' ร่างยังอยู่' : ''}`, 'error');
      get('headTeacherRetry').hidden = editing; return false;
    } finally { if (readTicket === detailSequence) { detailLoading = false; controls(); } }
  }
  async function openDetail(row, edit = false) {
    if (editing || saving || listLoading || modalOpen || !authorized || !scopedTeacher(row)) return;
    target.clearTimeout(searchTimer);
    record = { ...row }; recordAvailable = false; needsRead = false; opener = `${row.id}:${edit ? 'edit' : 'view'}`;
    detail.hidden = false; renderInfo(); say('headTeacherMessage', ''); controls();
    detailModal.open();
    if (await readRecord() && edit) beginEdit(); else if (!detail.hidden) get('headTeacherDetailHeading').focus({ preventScroll: true });
  }
  function renderList() {
    container.replaceChildren();
    if (!rows.length) {
      container.append(node('p', 'ไม่พบอาจารย์ตามเงื่อนไข ลองเปลี่ยนคำค้นหาหรือล้างตัวกรอง', 'head-empty')); return;
    }
    const scroll = node('div', null, 'head-teachers-table-scroll'), table = node('table', null, 'head-teachers-table');
    table.setAttribute('role', 'table'); table.append(node('caption', 'รายชื่ออาจารย์ในภาควิชา', 'head-teachers-visually-hidden'));
    const header = node('thead'), headerRow = node('tr'), body = node('tbody');
    for (const label of ['ลำดับ', 'ชื่อ–นามสกุล', 'อีเมล', 'สาขาวิชา', 'สถานะบัญชี', 'จัดการ']) {
      const th = node('th', label); th.scope = 'col'; headerRow.append(th);
    }
    header.append(headerRow); table.append(header, body);
    for (const [index, row] of rows.entries()) {
      const tr = node('tr'), name = fullName(row);
      tr.setAttribute('role', 'row');
      const cell = (label, className) => { const td = node('td', null, className); td.dataset.label = label; td.setAttribute('role', 'cell'); tr.append(td); return td; };
      cell('ลำดับ', 'head-teacher-order').textContent = String((pageNumber - 1) * pageSize + index + 1);
      const identity = node('div', null, 'head-teacher-row-identity'); identity.append(images.avatar(row.id), node('span', name));
      identity.title = name;
      cell('ชื่อ–นามสกุล', 'head-teacher-name').append(identity);
      const email = cell('อีเมล', 'head-teacher-email'); email.textContent = row.email || '—'; email.title = row.email || '';
      cell('สาขาวิชา').textContent = row.major?.trim() || '—';
      cell('สถานะบัญชี', 'head-teacher-status').append(statusBadge(row));
      const actions = node('div', null, 'head-teachers-actions');
      const view = node('button', null, 'teacher-button head-teacher-action'), edit = node('button', null, 'teacher-button head-teacher-action');
      view.classList.add('head-teacher-action--detail'); edit.classList.add('head-teacher-action--edit');
      view.append(icon('eye'), node('span', 'รายละเอียด', 'head-teacher-action-label'));
      edit.append(icon('squarePen'), node('span', 'แก้ไข', 'head-teacher-action-label'));
      view.type = edit.type = 'button'; view.dataset.teacherDetail = `${row.id}:view`; edit.dataset.teacherDetail = `${row.id}:edit`;
      view.setAttribute('aria-label', `ดูรายละเอียด ${name}`); edit.setAttribute('aria-label', `แก้ไขข้อมูล ${name}`);
      for (const [button, label] of [[view, 'ดูรายละเอียด'], [edit, 'แก้ไขข้อมูล']]) {
        button.title = label;
        const tooltip = node('span', label, 'head-teacher-tooltip'); tooltip.setAttribute('aria-hidden', 'true'); button.append(tooltip);
      }
      view.addEventListener('click', () => openDetail(row)); edit.addEventListener('click', () => openDetail(row, true));
      actions.append(view, edit); cell('จัดการ', 'head-teacher-actions-cell').append(actions); body.append(tr);
    }
    scroll.tabIndex = 0; scroll.setAttribute('role', 'region'); scroll.setAttribute('aria-label', 'ตารางอาจารย์ เลื่อนแนวนอนได้เมื่อพื้นที่แคบ');
    scroll.append(table); container.append(scroll);
  }
  function renderPagination() {
    const buttons = get('headTeachersPageNumbers'); buttons.replaceChildren();
    if (!loaded) return;
    const start = rows.length ? (pageNumber - 1) * pageSize + 1 : 0;
    get('headTeachersPage').textContent = `แสดง ${start}–${rows.length ? start + rows.length - 1 : 0} จาก ${totalItems} รายการ`;
    const pages = [...new Set([1, pageNumber - 1, pageNumber, pageNumber + 1, totalPages])]
      .filter(value => value >= 1 && value <= totalPages).sort((a, b) => a - b);
    let previous = 0;
    for (const value of pages) {
      if (previous && value > previous + 1) { const gap = node('span', '…'); gap.setAttribute('aria-hidden', 'true'); buttons.append(gap); }
      const button = node('button', String(value), 'teacher-button'); button.type = 'button'; button.dataset.page = String(value);
      button.setAttribute('aria-label', `หน้า ${value}`); if (value === pageNumber) button.setAttribute('aria-current', 'page');
      buttons.append(button); previous = value;
    }
  }
  async function loadPage(nextPage = pageNumber, filters = applied, preserveDetail = false) {
    if (!active || saving || modalOpen) return false;
    target.clearTimeout(searchTimer);
    const token = tokenNow(); if (!token) { clearView(); get('headTeachersSignIn').hidden = false; return false; }
    const ticket = ++sequence, requestedPageSize = pageSize; boundToken = token; pageNumber = nextPage; applied = { ...filters };
    images.reset();
    if (!preserveDetail) closeDetail(false);
    listLoading = true; loaded = false; totalItems = totalPages = 0; rows = []; renderPagination();
    container.replaceChildren(node('p', 'กำลังโหลดรายชื่ออาจารย์...', 'head-empty'));
    if (record) { recordAvailable = false; renderInfo(); }
    get('headTeachersRetry').hidden = true; get('headTeachersSignIn').hidden = true;
    get('headTeachersPage').textContent = `กำลังโหลดหน้า ${pageNumber}`;
    say('headTeachersMessage', ''); controls();
    let profileRequest = true;
    try {
      const account = await me(); if (!current(ticket, token)) return false;
      if (!isHeadResponse(account)) {
        if (account?.success === true && account.data?.id
          && (account.data.is_department_head === false || account.data.status === 'inactive'))
          throw Object.assign(Error('Head authorization required'), { status: 403 });
        throw Error('Invalid Head profile');
      }
      profile = account.data; authorized = true; profileRequest = false;
      onProfile(profile);
      get('headTeachersScope').textContent = `ภาควิชา: ${profile.department}`;
      loadSummary();
      if (!filterCatalogReady && !filterCatalogLoading) loadFilterOptions();
      const result = await list({ ...applied, page: nextPage, pageSize: requestedPageSize });
      if (!current(ticket, token)) return false;
      const data = result?.data, pagination = data?.pagination;
      if (result?.success !== true || !Array.isArray(data?.items) || !pagination
        || !['page', 'pageSize', 'totalItems', 'totalPages'].every(key => Number.isSafeInteger(pagination[key]))
        || pagination.pageSize !== requestedPageSize || pagination.totalItems < 0
        || pagination.totalPages !== Math.ceil(pagination.totalItems / requestedPageSize)
        || pagination.page !== Math.min(nextPage, Math.max(1, pagination.totalPages))
        || data.items.length !== Math.min(requestedPageSize, Math.max(0, pagination.totalItems - (pagination.page - 1) * requestedPageSize))
        || data.items.some(row => !scopedTeacher(row))) throw Error('Invalid teacher response');
      rows = data.items; pageNumber = pagination.page; totalItems = pagination.totalItems; totalPages = pagination.totalPages; loaded = true;
      renderList(); renderPagination();
      say('headTeachersMessage', '');
      if (record) {
        const fresh = rows.find(row => row.id === record.id);
        if (fresh) {
          // List records do not carry an authoritative editor revision.
          // Keep the draft and read the scoped detail before enabling a write.
          if (!await readRecord()) return false;
        } else if (editing) {
          needsRead = true; say('headTeacherMessage', 'ไม่พบอาจารย์ในผลลัพธ์หน้านี้แล้ว ร่างยังอยู่ แต่ยังบันทึกไม่ได้ กรุณายกเลิกร่างแล้วค้นหารายการล่าสุด', 'error');
        } else closeDetail(false);
      }
      return true;
    } catch (error) {
      if (!current(ticket, token)) return false;
      if (await accessError(error, ticket, token, profileRequest)) return false;
      if (!current(ticket, token)) return false;
      images.reset(); rows = []; loaded = false; totalItems = totalPages = 0; renderPagination();
      container.replaceChildren();
      get('headTeachersPage').textContent = `หน้า ${pageNumber} · โหลดไม่สำเร็จ`;
      get('headTeachersRetry').hidden = false; say('headTeachersMessage', errorText(error), 'error');
      if (record) {
        needsRead = true;
        say('headTeacherMessage', editing ? 'โหลดข้อมูลล่าสุดไม่ได้ ร่างเดิมยังอยู่ กรุณาลองโหลดอีกครั้งก่อนบันทึก'
          : 'โหลดข้อมูลล่าสุดไม่ได้ กรุณาลองโหลดอีกครั้ง', 'error');
      }
      return false;
    } finally { if (ticket === sequence) { listLoading = false; controls(); } }
  }
  function selectedFilters() {
    const selected = get('headTeachersMajor').value;
    return { q: get('headTeachersQuery').value.trim(), status: get('headTeachersStatus').value,
      ...(selected === 'unassigned' ? { majorState: 'unassigned' } : selected.startsWith('catalog:') ? { major: selected.slice(8) } : {}) };
  }
  function applyFilters() {
    target.clearTimeout(searchTimer);
    if (editing || saving || modalOpen || !filterForm.reportValidity()) return;
    const filters = selectedFilters();
    if (filters.q.length > 100 || (filters.major?.length ?? 0) > 255 || !['', 'active', 'inactive'].includes(filters.status)) {
      say('headTeachersMessage', 'กรุณาตรวจสอบคำค้นหา สาขาวิชา และสถานะบัญชี', 'error'); return;
    }
    loadPage(1, filters);
  }
  function discard(action) {
    if (saving || modalOpen || listLoading) return;
    if (!dirty()) { action(); return; }
    let confirmed = false;
    const discardSequence = editorSequence, discardToken = tokenNow();
    modalOpen = true; controls();
    closeConfirmation = confirm({ title: 'ยกเลิกการแก้ไข?',
      message: 'ข้อมูลที่ยังไม่บันทึกในฟอร์มนี้จะถูกละทิ้ง', confirmLabel: 'ละทิ้งร่าง', cancelLabel: 'แก้ไขต่อ',
      parentModal: detailModal,
      returnFocus: get('headTeacherCancel'), fallbackFocus: get('headTeachersHeading'),
      onConfirm: () => { confirmed = true; },
      onClose: () => {
        modalOpen = false; closeConfirmation = null; controls();
        // Shared confirmation resumes its parent after onClose. Close/change the editor after that resume.
        if (confirmed) Promise.resolve().then(() => {
          if (discardSequence === editorSequence && discardToken === tokenNow()) action();
        });
      } });
  }
  for (const id of ['headTeacherClose', 'headTeacherDismiss', 'headTeacherEditorClose']) get(id).addEventListener('click', () => discard(() => closeDetail()));
  get('headTeacherRetry').addEventListener('click', () => readRecord());
  get('headTeacherCancel').addEventListener('click', () => discard(() => {
    ++editorSequence; catalogLoading = catalogReady = false; majors = [];
    editing = false; baseline = null; form.reset(); clearErrors(); say('headTeacherMessage', 'ยกเลิกการแก้ไขแล้ว'); controls();
    say('headTeacherCatalogNote', ''); get('headTeacherCatalogRetry').hidden = true;
    (recordAvailable ? get('headTeacherEdit') : get('headTeacherClose')).focus();
  }));
  get('headTeacherEdit').addEventListener('click', beginEdit);
  for (const [, id, errorId] of editable) {
    get(id).addEventListener('input', () => { get(id).setCustomValidity(''); get(id).removeAttribute('aria-invalid'); get(errorId).textContent = ''; controls(); });
    get(id).addEventListener('invalid', () => { get(id).setAttribute('aria-invalid', 'true'); get(errorId).textContent = get(id).validationMessage; });
  }
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!editing || !recordAvailable || needsRead || !authorized || saving || listLoading || catalogLoading || modalOpen) return;
    const inputs = Object.fromEntries(editable.map(([key, id]) => [key, get(id)]));
    const validation = teacherDirectoryErrors(inputs);
    for (const [key, id, errorId] of editable) {
      const value = normalized(key, get(id).value);
      const text = validation[key] || (key === 'major' && value !== normalized(key, baseline[key]) && (!catalogReady || value !== null && !majors.includes(value)) ? 'กรุณาเลือกสาขาจาก Catalog หรือคงสาขาเดิม' : '');
      get(id).setCustomValidity(text); get(errorId).textContent = text;
      if (text) get(id).setAttribute('aria-invalid', 'true'); else get(id).removeAttribute('aria-invalid');
    }
    if (!form.reportValidity()) return;
    const body = changes(); if (!Object.keys(body).length) return;
    const token = tokenNow(), ticket = ++sequence, mutation = ++saveSequence, id = record.id;
    if (!current(ticket, token)) return;
    saving = true; setButtonLoading(get('headTeacherSave'), true, 'กำลังบันทึก...', 'บันทึกข้อมูล'); controls();
    say('headTeacherMessage', 'กำลังบันทึกการเปลี่ยนแปลง...');
    try {
      const result = await update(id, body, baseline.version); if (!current(ticket, token)) return;
      if (result?.success !== true || result.data?.id !== id || !scopedTeacher(result.data)) throw Error('Invalid save response');
      record = { ...result.data }; editing = false; baseline = null; form.reset(); saving = false;
      toast('บันทึกข้อมูลอาจารย์แล้ว', 'success');
      ++editorSequence; catalogLoading = catalogReady = false; majors = [];
      say('headTeacherMessage', ''); say('headTeacherCatalogNote', ''); get('headTeacherCatalogRetry').hidden = true;
      const refresh = loadPage(pageNumber, applied, true), refreshTicket = sequence;
      const refreshed = await refresh;
      if (!current(refreshTicket, token)) return;
      if (refreshed) {
        say(detail.hidden ? 'headTeachersMessage' : 'headTeacherMessage', detail.hidden
          ? 'บันทึกข้อมูลอาจารย์แล้ว และโหลดรายชื่อปัจจุบันเรียบร้อย หากรายการไม่อยู่ในหน้าเดิมให้ค้นหาจากชื่อหรือสาขาล่าสุด'
          : 'บันทึกข้อมูลอาจารย์แล้ว และโหลดข้อมูลล่าสุดเรียบร้อย', 'success');
        (detail.hidden ? get('headTeachersHeading') : get('headTeacherDetailHeading')).focus({ preventScroll: true });
      } else {
        say(detail.hidden ? 'headTeachersMessage' : 'headTeacherMessage', 'บันทึกข้อมูลแล้ว แต่โหลดรายชื่อหรือรายละเอียดล่าสุดไม่สำเร็จ กรุณาลองโหลดอีกครั้ง', 'error');
      }
    } catch (error) {
      if (!current(ticket, token)) return;
      if (await accessError(error, ticket, token)) return;
      if (!current(ticket, token)) return;
      if ([403, 404, 409].includes(error.status) || !error.status || error.status >= 500) needsRead = true;
      if ([403, 404].includes(error.status)) { recordAvailable = false; renderInfo(); }
      if (error.status === 400) {
        for (const [key, id, errorId, label] of editable) {
          if (!Object.hasOwn(body, key) || !(error.data?.field === key || error.message?.includes(key) || key === 'major' && /สาขา|Catalog/.test(error.message || ''))) continue;
          const message = error.data?.field === key ? error.message : key === 'major' ? 'กรุณาเลือกสาขาจาก Catalog ปัจจุบัน แล้วลองบันทึกอีกครั้ง' : `กรุณาตรวจสอบ${label}`;
          get(id).setCustomValidity(message); get(id).setAttribute('aria-invalid', 'true'); get(errorId).textContent = message;
          if (key === 'major') get('headTeacherCatalogRetry').hidden = false;
        }
      }
      const message = !error.status || error.status >= 500
        ? 'ยังยืนยันผลการบันทึกไม่ได้ ร่างยังอยู่ กรุณาโหลดข้อมูลล่าสุดและตรวจค่าก่อนบันทึกอีกครั้ง'
        : `${errorText(error)} ร่างในฟอร์มยังอยู่`;
      say('headTeacherMessage', message, 'error');
      toast(message, 'error');
      if (error.status === 409) { saving = false; await readRecord(); }
    } finally {
      if (mutation === saveSequence) {
        saving = false; setButtonLoading(get('headTeacherSave'), false, 'กำลังบันทึก...', 'บันทึกข้อมูล'); controls();
      }
    }
  });
  filterForm.addEventListener('submit', event => { event.preventDefault(); applyFilters(); });
  function scheduleSearch() {
    if (!active || editing || saving || modalOpen) return;
    target.clearTimeout(searchTimer);
    // Invalidate immediately, including the debounce interval before the next request begins.
    ++sequence; images.reset(); listLoading = loaded = false; rows = []; pageNumber = 1; totalItems = totalPages = 0; applied = selectedFilters();
    renderPagination();
    closeDetail(false); container.replaceChildren(node('p', 'กำลังรอคำค้นหาล่าสุด...', 'head-empty'));
    get('headTeachersRetry').hidden = true; get('headTeachersPage').textContent = '';
    say('headTeachersMessage', ''); controls();
    searchTimer = target.setTimeout(applyFilters, 350);
  }
  get('headTeachersQuery').addEventListener('input', scheduleSearch);
  get('headTeachersQuery').addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); applyFilters(); }
  });
  get('headTeachersClearQuery').addEventListener('click', () => {
    if (editing || saving || modalOpen) return;
    get('headTeachersQuery').value = ''; applyFilters(); get('headTeachersQuery').focus();
  });
  get('headTeacherCatalogRetry').addEventListener('click', loadOptions);
  get('headTeachersCatalogRetry').addEventListener('click', loadFilterOptions);
  get('headTeachersSummaryRetry').addEventListener('click', loadSummary);
  for (const id of ['headTeachersMajor', 'headTeachersStatus']) get(id).addEventListener('change', applyFilters);
  get('headTeachersClear').addEventListener('click', () => { if (editing || saving || modalOpen) return; filterForm.reset(); applyFilters(); });
  get('headTeachersRetry').addEventListener('click', () => loadPage(pageNumber, applied, true));
  get('headTeacherReload').addEventListener('click', () => readRecord(true));
  get('headTeachersPageSize').addEventListener('change', () => {
    const value = Number(get('headTeachersPageSize').value);
    if (editing || saving || modalOpen || !PAGE_SIZES.includes(value)) return;
    pageSize = value; loadPage(1, applied);
  });
  get('headTeachersPageNumbers').addEventListener('click', async event => {
    const button = event.target.closest('button[data-page]'), value = Number(button?.dataset.page);
    if (!button || button.disabled || !loaded || listLoading || editing || saving || modalOpen || value === pageNumber || value < 1 || value > totalPages) return;
    if (await loadPage(value)) (get('headTeachersPageNumbers').querySelector('[aria-current="page"]') || get('headTeachersHeading')).focus({ preventScroll: true });
  });
  get('headTeachersPrevious').addEventListener('click', () => { if (loaded && !listLoading && !editing && pageNumber > 1) loadPage(pageNumber - 1); });
  get('headTeachersNext').addEventListener('click', () => { if (loaded && !listLoading && !editing && pageNumber < totalPages) loadPage(pageNumber + 1); });
  target.addEventListener('storage', () => { if (boundToken && boundToken !== tokenNow()) clearView(); });
  target.addEventListener('focus', () => { if (boundToken && boundToken !== tokenNow()) clearView(); });
  target.addEventListener('pagehide', clearView);
  target.addEventListener('pageshow', event => { if (event.persisted && location.hash === '#headTeachers') show(); });
  function show() {
    if (boundToken && boundToken !== tokenNow()) clearView();
    active = true; return loadPage(pageNumber, applied, true);
  }
  function hide() {
    target.clearTimeout(searchTimer); images.reset(); active = false; ++sequence; ++summarySequence; ++filterSequence;
    listLoading = summaryLoading = filterCatalogLoading = false;
    if (!dirty()) closeDetail(false); controls();
  }
  controls();
  return { show, hide, canLeave: () => !saving && !modalOpen && !dirty() };
}
