import { getStaffTeachers, getStaffTeacher, getStaffTeacherOptions, getStaffTeacherSummary, getStaffTeacherImage, createStaffTeacher, updateStaffTeacher, deactivateStaffTeacher, resetStaffTeacherPassword, getStaffTeacherLifecycle, reactivateStaffTeacher, getStaffTeacherDeletionPlan, deleteStaffTeacher } from '../api/staffTeachers.api.js';
import { getCurrentStaff, STAFF_TOKEN_KEY } from '../api/staffDocuments.api.js';
import { teacherStatusBadge } from './teacherStatus.js';
import { showToast, setButtonLoading, mountContentModal } from '../ui/feedback.js';
import { mountStaffTeacherActions } from './staffTeacherActions.js';
import { staffIcon } from './staffIcons.js';
import { mountHeadTeacherImages } from './departmentHeadTeacherImages.js';
import '../styles/staff_teachers.css';
import { teacherDirectoryErrors, teacherMajorOptions, renderTeacherDirectoryInfo, renderTeacherDirectoryProfile, teacherCatalogLoading, teacherCatalogEmpty } from './teacherDirectoryProfile.js';

export function mountStaffTeachers({ document, target = document.defaultView, storage,
  me = getCurrentStaff, list = getStaffTeachers, detail = getStaffTeacher, options = getStaffTeacherOptions,
  create = createStaffTeacher, update = updateStaffTeacher, deactivate = deactivateStaffTeacher, resetPassword = resetStaffTeacherPassword,
  summary = getStaffTeacherSummary, lifecycle = getStaffTeacherLifecycle, reactivate = reactivateStaffTeacher, deletionPlan = getStaffTeacherDeletionPlan, remove = deleteStaffTeacher,
  toast = showToast }) {
  const get = id => document.getElementById(id), root = get('staffTeachers');
  if (!root) return;
  const container = get('staffTeachersList'), form = get('staffTeachersFilters'), panel = get('staffTeacherDetail');
  const tokenNow = () => storage.getItem(STAFF_TOKEN_KEY);
  let active = false, authorized = false, profile = null, boundToken = null;
  let sequence = 0, detailSequence = 0, fetching = false, reading = false, loaded = false;
  let pageSize = 10, page = 1, totalItems = 0, totalPages = 0, offset = 0, hasNext = false, applied = {}, selectedId = null;
  let debounce, summarySequence = 0;
  const editor = get('staffTeacherEditor'), editForm = get('staffTeacherForm');
  const fields = { first_name: 'staffTeacherFirstName', last_name: 'staffTeacherLastName', first_name_en: 'staffTeacherFirstNameEn', last_name_en: 'staffTeacherLastNameEn', academic_title: 'staffTeacherTitle', major: 'staffTeacherMajorValue', email: 'staffTeacherEmail' };
  const fieldErrors = {};
  editForm.noValidate = true;
  for (const [key, id] of Object.entries(fields)) {
    const error = document.createElement('span'); error.id = `${id}Error`; error.className = 'staff-teacher-field-error'; error.setAttribute('aria-live', 'polite');
    get(id).closest('label').append(error); get(id).setAttribute('aria-describedby', `${get(id).getAttribute('aria-describedby') || ''} ${error.id}`.trim()); fieldErrors[key] = error;
  }
  let record = null, editing = null, baseline = {}, saving = false, modalOpen = false, closeConfirmation = null;
  let needsRead = false, catalogBusy = false, catalogReady = false, majors = [], editorSequence = 0;
  // One controller owns the backdrop, body lock and focus trap for every mode.
  const dialog = get('staffTeacherDialog'), overlay = get('staffTeacherModalOverlay');
  dialog.append(panel, editor, get('staffTeacherLoading'), get('staffTeacherConfirmation')); overlay.append(dialog);
  let dialogMode = null, editOrigin = 'table', detailIntent = 'detail', dialogOpener = null, forceClose = false, pendingConfirmation = null;
  const views = { detail: panel, edit: editor, loading: get('staffTeacherLoading'), confirm: get('staffTeacherConfirmation') };
  const headings = { detail: 'staffTeacherDetailHeading', edit: 'staffTeacherEditorHeading', loading: 'staffTeacherLoadingHeading', confirm: 'staffTeacherConfirmationHeading' };
  const teacherModal = mountContentModal({ document, overlay, panel: dialog,
    returnFocus: () => dialogOpener, fallbackFocus: get('staffTeachersHeading'),
    canClose: () => {
      if (forceClose) return true;
      if (saving) return false;
      if (modalOpen) { closeConfirmation?.(); return false; }
      if (editing) { cancelEditor(); return false; }
      return true;
    }, onClose: clearDialog });
  function showMode(mode, focusTarget) {
    dialogMode = mode; dialog.dataset.mode = mode;
    for (const [name, view] of Object.entries(views)) view.hidden = name !== mode;
    dialog.setAttribute('aria-labelledby', headings[mode]);
    controls(); teacherModal.open();
    const destination = focusTarget?.getClientRects().length && !focusTarget.disabled && !focusTarget.hidden ? focusTarget : get(headings[mode]);
    destination.focus({ preventScroll: true });
  }
  function confirmInDialog({ kind = 'discard', title, message, confirmLabel, loadingLabel = 'กำลังดำเนินการ...', returnFocus, onConfirm, onClose }) {
    const state = { kind, checking: false, plan: null, previous: dialogMode, returnFocus, onConfirm, onClose, loadingLabel, confirmLabel, busy: false };
    pendingConfirmation = state;
    get('staffTeacherConfirmationHeading').textContent = title;
    get('staffTeacherConfirmationMessage').textContent = message;
    get('staffTeacherConfirmationError').textContent = '';
    get('staffTeacherConfirmationSubmit').dataset.defaultLabel = confirmLabel;
    setButtonLoading(get('staffTeacherConfirmationSubmit'), false, loadingLabel, confirmLabel);
    get('staffTeacherConfirmation').dataset.kind = kind;
    const icon = { activate: 'userRoundCheck', deactivate: 'userRoundX', reset: 'key', delete: 'trash2', discard: 'squarePen' }[kind];
    get('staffTeacherConfirmationIcon').replaceChildren(staffIcon(document, icon));
    const profileCard = get('staffTeacherConfirmationProfile'); profileCard.hidden = kind === 'discard';
    profileCard.replaceChildren(); if (kind !== 'discard' && record) renderProfile('staffTeacherConfirmationProfile', record, true);
    get('staffTeacherDeleteCheck').hidden = kind !== 'delete'; get('staffTeacherDeleteText').value = '';
    get('staffTeacherDeleteEntry').hidden = true;
    get('staffTeacherDeletePassed').replaceChildren(); get('staffTeacherDeletePassedGroup').hidden = true;
    get('staffTeacherDeleteFailedGroup').hidden = true;
    get('staffTeacherDeleteCheckRetry').hidden = true; get('staffTeacherDeleteCheckMessage').textContent = ''; get('staffTeacherDeleteBlockers').replaceChildren();
    const submit = get('staffTeacherConfirmationSubmit');
    for (const tone of ['danger','warning','success']) submit.classList.toggle(`staff-teacher-${tone}`, tone === (kind === 'activate' ? 'success' : kind === 'deactivate' ? 'warning' : kind === 'delete' ? 'danger' : ''));

    showMode('confirm', get('staffTeacherConfirmationCancel'));
    return () => finishConfirmation(state);
  }
  function finishConfirmation(state) {
    if (pendingConfirmation !== state || state.busy) return;
    pendingConfirmation = null;
    state.onClose?.();
    if (active && teacherModal.isOpen) {
      showMode(state.previous); controls();
      if (state.returnFocus?.getClientRects().length && !state.returnFocus.disabled && !state.returnFocus.hidden) state.returnFocus.focus({ preventScroll: true });
    }
  }
  get('staffTeacherConfirmationCancel').addEventListener('click', () => closeConfirmation?.());
  get('staffTeacherConfirmationSubmit').addEventListener('click', async () => {
    const state = pendingConfirmation;
    if (!state || state.busy || state.checking || !active || tokenNow() !== boundToken || state.kind === 'delete' && !deleteReady(state)) return;
    state.busy = true; controls();
    get('staffTeacherConfirmationError').textContent = '';
    setButtonLoading(get('staffTeacherConfirmationSubmit'), true, state.loadingLabel, state.confirmLabel);
    try {
      await state.onConfirm?.();
      if (pendingConfirmation !== state) return;
      state.busy = false; finishConfirmation(state);
    } catch (error) {
      if (pendingConfirmation === state) get('staffTeacherConfirmationError').textContent = error.message || 'ดำเนินการไม่สำเร็จ กรุณาลองอีกครั้ง';
    } finally {
      if (pendingConfirmation === state) state.busy = false;
      if (pendingConfirmation === state && tokenNow() === boundToken) {
        setButtonLoading(get('staffTeacherConfirmationSubmit'), false, state.loadingLabel, state.confirmLabel); controls();
      }
    }
  });
  const images = mountHeadTeacherImages({ document, getToken: tokenNow, request: getStaffTeacherImage,
    fallback: () => staffIcon(document, 'person'), onUnauthorized: (error, token) => accessError(error, () => token === tokenNow() && active) });
  const actionMenu = mountStaffTeacherActions({ document, target, getToken: tokenNow,
    available: () => active && authorized && loaded && !fetching && !reading && !editing && !saving && !modalOpen,
    onError: error => { const token = tokenNow(); accessError(error, () => active && token === tokenNow()); } });
  const deleteReady = state => state.plan?.allowed === true && state.plan?.durable_audit_available === true
    && Array.isArray(state.plan.blockers) && !state.plan.blockers.length && get('staffTeacherDeleteText').value === 'DELETE';
  get('staffTeacherDeleteText').addEventListener('input', controls);
  get('staffTeacherDeleteCheckRetry').addEventListener('click', () => { if (pendingConfirmation?.kind === 'delete') checkDeletion(pendingConfirmation); });
  const englishFields = ['first_name_en', 'last_name_en'];
  const normalized = (key, raw) => englishFields.includes(key) ? String(raw ?? '').trim().toUpperCase() || null
    : ['major', 'academic_title'].includes(key) ? raw || null : raw || '';
  const value = key => normalized(key, get(fields[key]).value.trim());
  const dirty = () => !!editing && Object.keys(baseline).some(key => value(key) !== baseline[key]);
  const canLeave = () => !saving && !modalOpen && !dirty();
  function node(tag, text, className) {
    const element = document.createElement(tag); if (text != null) element.textContent = text;
    if (className) element.className = className; return element;
  }
  function saveLoading(loading) {
    setButtonLoading(get('staffTeacherSave'), loading, 'กำลังบันทึก...', 'บันทึกข้อมูล');
    if (!loading) get('staffTeacherSave').replaceChildren(staffIcon(document, 'save'), node('span', 'บันทึกข้อมูล'));
  }
  function say(id, text, error = false) {
    get(id).textContent = text; get(id).dataset.type = error ? 'error' : 'info';
    get(id).setAttribute('role', error ? 'alert' : 'status');
  }
  const protectedTeacher = row => !row || row.protected === true || row.is_department_head || row.has_admin_membership !== false;
  function controls() {
    const blocked = !active || !authorized || !tokenNow();
    const busy = saving || modalOpen, browsing = busy || !!editing;
    for (const id of ['staffTeachersQuery', 'staffTeachersStatus', 'staffTeachersSearch', 'staffTeachersClear']) get(id).disabled = blocked || browsing;
    get('staffTeachersRetry').disabled = !active || !tokenNow() || fetching || browsing;
    get('staffTeachersPageSize').disabled = blocked || fetching || browsing;
    get('staffTeachersSummaryRetry').disabled = blocked || browsing;
    get('staffTeachersAdd').disabled = blocked || fetching || reading || browsing || !loaded;
    get('staffTeachersPrevious').disabled = blocked || fetching || browsing || !loaded || offset === 0;
    get('staffTeachersNext').disabled = blocked || fetching || browsing || !loaded || !hasNext;
    for (const button of container.querySelectorAll('button')) button.disabled = blocked || fetching || browsing || button.dataset.readonly === 'true' || button.dataset.inactive === 'true';
    for (const button of get('staffTeachersPages').querySelectorAll('button')) button.disabled = blocked || fetching || browsing || Number(button.dataset.page) === page;
    get('staffTeacherRetry').disabled = blocked || fetching || reading || busy;
    for (const id of ['staffTeacherClose', 'staffTeacherDetailDismiss', 'staffTeacherEditorClose', 'staffTeacherLoadingClose']) get(id).disabled = busy;
    get('staffTeacherEditorClose').disabled = busy || reading;
    const protectedAccount = protectedTeacher(record);
    get('staffTeacherEdit').hidden = protectedAccount;
    get('staffTeacherEdit').disabled = blocked || fetching || reading || browsing || protectedAccount;
    get('staffTeacherDeactivate').hidden = protectedAccount || record?.can_deactivate !== true || record?.status !== 'active';
    get('staffTeacherDeactivate').disabled = blocked || fetching || reading || browsing || get('staffTeacherDeactivate').hidden;
    get('staffTeacherResetPassword').hidden = protectedAccount || record?.can_reset_password !== true;
    get('staffTeacherResetPassword').disabled = blocked || fetching || reading || browsing || get('staffTeacherResetPassword').hidden;
    get('staffTeacherResetPassword').title = record?.password_reset_reason || '';
    get('staffTeacherReactivate').hidden = protectedAccount || record?.status !== 'inactive';
    get('staffTeacherReactivate').disabled = blocked || fetching || reading || browsing || record?.can_reactivate !== true;
    get('staffTeacherReactivationReason').textContent = record?.can_reactivate === false ? record.reactivation_reason || '' : '';
    get('staffTeacherReactivationReason').hidden = get('staffTeacherReactivate').hidden || record?.can_reactivate === true;
    // Render the backend refusal once, beside the Reactivate action. The
    // general account note describes only protection or an available action.
    const protection = get('staffTeacherProtection');
    protection.textContent = !record ? '' : record.is_department_head
      ? 'บัญชีหัวหน้าภาควิชาอ่านได้เท่านั้น เจ้าหน้าที่แก้ไขหรือจัดการบัญชีไม่ได้'
      : record.has_admin_membership ? 'บัญชีที่มีสิทธิ์ผู้ดูแลระบบอ่านได้เท่านั้นในพื้นที่เจ้าหน้าที่'
        : record.status === 'inactive' ? record.can_reactivate ? 'บัญชีปิดใช้งานอยู่ สามารถเปิดกลับตามสิทธิ์โดยไม่เปลี่ยนรหัสผ่านหรือประวัติ' : ''
          : 'การปิดใช้งานจะตรวจภาระงานปัจจุบันก่อน และเก็บประวัติทั้งหมด';
    protection.hidden = !protection.textContent;
    get('staffTeacherDelete').hidden = protectedAccount;
    get('staffTeacherDelete').disabled = blocked || fetching || reading || browsing || record?.status !== 'inactive';
    get('staffTeacherDelete').title = record?.status === 'active' ? 'ต้องปิดใช้งานบัญชีก่อนพิจารณาลบถาวร' : 'ตรวจเงื่อนไขการลบบัญชี';
    get('staffTeacherResetPolicy').hidden = get('staffTeacherResetPassword').hidden;
    editor.hidden = dialogMode !== 'edit'; panel.hidden = dialogMode !== 'detail';
    const confirming = pendingConfirmation?.busy === true;
    get('staffTeacherConfirmationCancel').disabled = confirming || saving;
    get('staffTeacherConfirmationSubmit').disabled = confirming || saving || !!pendingConfirmation?.checking || pendingConfirmation?.kind === 'delete' && !deleteReady(pendingConfirmation);
    get('staffTeacherDeleteText').disabled = confirming || saving;
    get('staffTeacherDeleteCheckRetry').disabled = confirming || saving || !!pendingConfirmation?.checking;
    get('staffTeacherLoadingRetry').disabled = reading;
    get('staffTeacherFields').disabled = blocked || saving || modalOpen || reading || editing === 'edit' && protectedAccount;
    get('staffTeacherMajorValue').disabled = catalogBusy || !catalogReady;
    get('staffTeacherSave').disabled = blocked || busy || reading || catalogBusy || needsRead || editing === 'edit' && protectedAccount || !dirty();
    get('staffTeacherCancel').disabled = saving || modalOpen || reading;
    get('staffTeacherReconcile').hidden = !needsRead || editing !== 'edit';
    get('staffTeacherReconcile').disabled = blocked || busy || reading;
    get('staffTeacherCatalogRetry').disabled = blocked || busy || catalogBusy;
    get('staffTeacherDraft').textContent = dirty() ? 'มีการเปลี่ยนแปลงที่ยังไม่บันทึก' : '';
    get('staffTeacherDraft').hidden = !dirty();
    container.setAttribute('aria-busy', String(fetching)); panel.setAttribute('aria-busy', String(reading || saving));
    editor.setAttribute('aria-busy', String(saving || catalogBusy));
    dialog.setAttribute('aria-busy', String(reading || saving || catalogBusy));
  }
  function clearEditor() {
    ++editorSequence; editing = null; baseline = {}; needsRead = catalogBusy = catalogReady = false; majors = [];
    editForm.reset(); clearValidation(); say('staffTeacherSaveMessage', '');
    get('staffTeacherEditorSummary').replaceChildren();
  }
  function clearDialog() {
    actionMenu.close(); ++detailSequence; reading = false; clearEditor();
    selectedId = null; record = null; dialogMode = null; dialogOpener = null;
    pendingConfirmation = null; closeConfirmation = null; modalOpen = false;
    for (const id of ['staffTeacherConfirmationHeading', 'staffTeacherConfirmationMessage', 'staffTeacherConfirmationError']) get(id).textContent = '';
    get('staffTeacherConfirmationProfile').replaceChildren(); get('staffTeacherDeleteBlockers').replaceChildren(); get('staffTeacherDeleteText').value = '';
    for (const view of Object.values(views)) view.hidden = true;
    for (const id of ['staffTeacherInfo', 'staffTeacherAccessInfo', 'staffTeacherProfile']) get(id).replaceChildren();
    get('staffTeacherDetailContent').hidden = true;
    get('staffTeacherRetry').hidden = true; say('staffTeacherMessage', '');
    get('staffTeacherProtection').textContent = ''; get('staffTeacherResetReason').textContent = '';
    images.prune(); controls();
  }
  function closeDetail() {
    forceClose = true;
    if (!teacherModal.close()) clearDialog();
    forceClose = false;
  }
  function closeEditor(returnToDetail = false) {
    clearEditor();
    if (returnToDetail && record) { showMode('detail', get('staffTeacherEdit')); controls(); images.prune(); }
    else closeDetail();
  }
  function reset() {
    target.clearTimeout(debounce); ++summarySequence; images.reset();
    ++sequence; active = authorized = fetching = loaded = hasNext = false;
    closeConfirmation?.(); closeConfirmation = null; modalOpen = saving = false;
    profile = boundToken = null; offset = 0; applied = {}; form.reset(); container.replaceChildren(); closeEditor(); closeDetail();
    saveLoading(false);
    get('staffTeachersScope').textContent = 'ยังไม่ได้ยืนยันสิทธิ์ภาควิชา'; get('staffTeachersPage').textContent = ''; get('staffTeachersPages').replaceChildren(); clearSummary();
    get('staffTeachersRetry').hidden = true; say('staffTeachersMessage', 'สถานะเข้าสู่ระบบเปลี่ยนแล้ว กรุณาเข้าสู่ระบบใหม่', true); controls();
  }
  function current(ticket, token) {
    if (boundToken && tokenNow() !== boundToken) { reset(); return false; }
    return active && ticket === sequence && !!token && tokenNow() === token;
  }
  const staffProfile = result => result?.success === true && typeof result.data?.id === 'string' && result.data.is_active === true;
  const validTeacher = row => row && typeof row.id === 'string' && /^[0-9a-f-]{36}$/i.test(row.id)
    && typeof profile?.department === 'string' && !!profile.department.trim() && row.department === profile.department
    && ['active', 'inactive'].includes(row.status) && typeof row.is_department_head === 'boolean'
    && ['first_name', 'last_name'].every(key => typeof row[key] === 'string')
    && ['email', 'major', 'first_name_en', 'last_name_en'].every(key => row[key] === null || typeof row[key] === 'string');
  async function accessError(error, isCurrent, profileRequest = false) {
    if (![401, 403, 404].includes(error.status) || !isCurrent()) return false;
    let revoked = error.status === 401 || profileRequest;
    const previousDepartment = profile?.department;
    let verified = false;
    if (!revoked) {
      // A missing department grant denies this directory, not all Staff work.
      try {
        const response = await me(); if (!isCurrent()) return true;
        if (staffProfile(response)) { profile = response.data; verified = true; }
        else if (response?.success === true && response.data?.is_active === false) revoked = true;
      } catch (sessionError) {
        if (!isCurrent()) return true;
        revoked = [401, 403].includes(sessionError.status);
      }
    }
    if (!isCurrent()) return true;
    if (revoked) {
      reset(); storage.removeItem(STAFF_TOKEN_KEY); target.location.replace('/login.html'); return true;
    }
    // Target-level denial does not revoke a verified Staff in the same scope.
    // Re-read /me also on 404: a changed department must clear old data/drafts.
    if (verified && profile.department === previousDepartment && profile.department?.trim()) return false;
    authorized = loaded = hasNext = false; container.replaceChildren(); closeEditor(); closeDetail();
    get('staffTeachersScope').textContent = `ภาควิชา: ${profile?.department || 'ยังไม่ได้รับมอบหมาย'}`;
    get('staffTeachersPage').textContent = ''; get('staffTeachersRetry').hidden = false;
    images.reset(); clearSummary();
    say('staffTeachersMessage', verified && !profile.department?.trim()
      ? 'บัญชีนี้ยังไม่ได้รับมอบหมายภาควิชา กรุณาติดต่อผู้ดูแลระบบเพื่อกำหนดภาควิชาที่ถูกต้องก่อนจัดการข้อมูลอาจารย์'
      : 'ขอบเขตสิทธิ์เปลี่ยนหรือยังยืนยันไม่ได้ กรุณาลองโหลดรายชื่ออีกครั้ง', true); controls();
    return true;
  }
  function errorText(error) {
    if (error.status === 400) return error.message || 'ข้อมูลไม่ถูกต้อง กรุณาตรวจสอบแล้วลองอีกครั้ง';
    if (error.status === 403) return !profile?.department?.trim()
      ? 'บัญชีนี้ยังไม่ได้รับมอบหมายภาควิชาสำหรับดูข้อมูลอาจารย์ กรุณาติดต่อผู้ดูแลระบบ'
      : 'ไม่มีสิทธิ์ดูข้อมูลอาจารย์ในขอบเขตนี้ กรุณาตรวจสอบสิทธิ์หรือโหลดรายชื่อใหม่';
    if (error.status === 404) return 'ไม่พบอาจารย์ในภาควิชาที่เข้าถึงได้แล้ว กรุณาโหลดรายชื่อใหม่';
    if (error.status === 409) return error.message || 'ข้อมูลเปลี่ยนแปลงหรือขัดแย้ง กรุณาลองโหลดข้อมูลล่าสุดอีกครั้ง';
    return 'โหลดข้อมูลอาจารย์ไม่สำเร็จ กรุณาตรวจสอบการเชื่อมต่อแล้วลองอีกครั้ง';
  }
  function clearSummary() {
    for (const id of ['staffTeachersTotal', 'staffTeachersActive', 'staffTeachersInactive']) get(id).textContent = '—';
    get('staffTeachersSummaryRetry').hidden = true; say('staffTeachersSummaryMessage', '');
  }
  async function loadSummary() {
    const token = tokenNow(), department = profile?.department, ticket = ++summarySequence;
    const valid = () => active && token && token === tokenNow() && ticket === summarySequence && department === profile?.department;
    if (!department?.trim()) { clearSummary(); return; }
    clearSummary();
    try {
      const response = await summary(); if (!valid()) return;
      const data = response.data;
      if (!response.success || data?.department !== department || ![data.total, data.active, data.inactive].every(v => Number.isSafeInteger(v) && v >= 0)
        || data.total !== data.active + data.inactive) throw Error('Invalid summary');
      for (const [key, id] of [['total', 'staffTeachersTotal'], ['active', 'staffTeachersActive'], ['inactive', 'staffTeachersInactive']]) get(id).textContent = data[key].toLocaleString('th-TH');
    } catch (error) { if (valid()) { say('staffTeachersSummaryMessage', 'ยังโหลดจำนวนอาจารย์ไม่ได้', true); get('staffTeachersSummaryRetry').hidden = false; } }
  }
  function renderPagination() {
    get('staffTeachersPage').textContent = `แสดง ${totalItems ? offset + 1 : 0}–${Math.min(offset + pageSize, totalItems)} จาก ${totalItems} รายการ`;
    const root = get('staffTeachersPages'); root.replaceChildren();
    const pages = new Set([1, totalPages, page - 1, page, page + 1].filter(value => value >= 1 && value <= totalPages));
    let previous = 0;
    for (const value of [...pages].sort((a, b) => a - b)) {
      if (previous && value - previous > 1) root.append(node('span', '…'));
      const button = node('button', String(value), 'teacher-button'); button.type = 'button'; button.dataset.page = value;
      button.setAttribute('aria-label', `หน้า ${value}`); if (value === page) button.setAttribute('aria-current', 'page');
      button.addEventListener('click', () => { if (loaded && !fetching && !editing && !saving && !modalOpen) load((value - 1) * pageSize); });
      root.append(button); previous = value;
    }
  }
  function renderRows(rows) {
    container.replaceChildren();
    if (!rows.length) {
      container.append(node('p', offset ? 'ไม่มีรายการในหน้านี้ ลองกลับหน้าก่อนหน้าหรือเปลี่ยนตัวกรอง'
        : 'ไม่พบอาจารย์ตามเงื่อนไข ลองเปลี่ยนคำค้นหาหรือล้างตัวกรอง', 'staff-teachers-empty')); return;
    }
    const scroll = node('div', null, 'staff-teachers-table-scroll'), table = node('table', null, 'staff-teachers-table');
    const caption = node('caption', 'รายชื่ออาจารย์ในภาควิชาที่ได้รับมอบหมาย', 'sr-only'), head = node('thead'), header = node('tr'), body = node('tbody');
    for (const label of ['ลำดับ', 'ชื่อและนามสกุล', 'อีเมล', 'สาขาวิชา', 'สถานะบัญชี', 'จัดการ']) { const th = node('th', label); th.scope = 'col'; header.append(th); }
    head.append(header); table.append(caption, head, body); scroll.append(table); container.append(scroll);
    rows.forEach((row, index) => {
      const tr = node('tr'), name = [row.academic_title, row.first_name, row.last_name].filter(Boolean).join(' ');
      const cell = (label, text, cls) => { const td = node('td', text, cls); td.dataset.label = label; tr.append(td); return td; };
      cell('ลำดับ', String(offset + index + 1), 'staff-teacher-order');
      const identity = node('div', null, 'staff-teacher-identity'), names = node('div', null, 'staff-teacher-names');
      names.append(node('span', name));
      const englishName = [row.first_name_en, row.last_name_en].filter(Boolean).join(' ');
      if (englishName) names.append(node('small', englishName, 'staff-teacher-english-name'));
      identity.append(images.avatar(row.id), names);
      cell('ชื่อและนามสกุล').append(identity);
      cell('อีเมล', row.email || 'ยังไม่ระบุ', 'staff-teacher-email'); cell('สาขาวิชา', row.major || 'ยังไม่ระบุ');
      cell('สถานะบัญชี', null, 'staff-teacher-status').append(teacherStatusBadge(document, row.status === 'active' ? 'ใช้งานอยู่' : 'ปิดใช้งาน', row.status === 'active' ? 'verified' : 'inactive'));
      const actions = node('div', null, 'staff-teachers-actions');
      function action(label, icon, callback, iconOnly = false) {
        const button = node('button', null, 'teacher-button staff-teacher-action'); button.type = 'button'; button.title = `${label} ${name}`;
        button.setAttribute('aria-label', button.title); button.append(staffIcon(document, icon)); if (!iconOnly) button.append(node('span', label)); else button.classList.add('staff-teacher-icon-button');
        button.addEventListener('click', callback); return button;
      }
      const viewButton = action('รายละเอียด', 'eye', event => openDetail(row.id, 'detail', event.currentTarget), true); viewButton.dataset.staffTeacher = row.id; actions.append(viewButton);
      const editButton = action('แก้ไข', 'squarePen', event => openDetail(row.id, 'edit', event.currentTarget));
      editButton.dataset.staffTeacherEdit = row.id; editButton.classList.add('staff-teacher-action--edit'); editButton.dataset.readonly = String(row.is_department_head || row.can_reset_password !== true); actions.append(editButton);
      if (!row.is_department_head && row.can_reset_password === true) {
        const more = action('จัดการบัญชี', 'more', event => openActionMenu(row, event.currentTarget), true);
        more.setAttribute('aria-haspopup', 'menu'); more.setAttribute('aria-expanded', 'false'); more.setAttribute('aria-controls', 'staffTeacherActionMenu'); actions.append(more);
      }
      cell('จัดการ', null, 'staff-teacher-actions-cell').append(actions); body.append(tr);
    });
    images.prune();
  }
  function openActionMenu(row, anchor) {
    const token = tokenNow(), ticket = sequence;
    const currentMenu = () => current(ticket, token) && !editing && !saving && !modalOpen;
    const run = action => async () => { if (!currentMenu()) return; if (await openDetail(row.id, 'detail', anchor)) action(); };
    actionMenu.open(anchor, async () => {
      const response = await lifecycle(row.id);
      if (!currentMenu()) return [];
      const data = response.data;
      if (data?.department !== profile?.department) throw Object.assign(Error('ขอบเขตสิทธิ์เปลี่ยน กรุณาโหลดใหม่'), { status: 403 });
      if (!response.success || data?.id !== row.id || !['active','inactive'].includes(data.status) || typeof data.protected !== 'boolean') throw Error('Invalid lifecycle');
      if (data.protected) return [];
      return [
        { label: 'รีเซ็ตรหัสผ่าน', icon: 'key', disabled: data.can_reset_password !== true, run: run(confirmResetPassword) },
        data.status === 'active' ? { label: 'ปิดใช้งานบัญชี', icon: 'userRoundX', tone: 'warning', disabled: data.can_deactivate !== true, run: run(confirmDeactivation) }
          : { label: 'เปิดใช้งานบัญชี', icon: 'userRoundCheck', tone: 'success', disabled: data.can_reactivate !== true, reason: data.reactivation_reason, run: run(confirmReactivation) },
        { label: 'ลบบัญชี', icon: 'trash2', tone: 'danger', divider: true, disabled: data.status !== 'inactive', reason: data.status !== 'inactive' ? 'ต้องปิดใช้งานบัญชีก่อนลบถาวร' : '', run: run(confirmDeletion) },
      ];
    });
  }
  async function load(nextOffset = offset, filters = applied) {
    if (!active || editing || saving || modalOpen) return false;
    const token = tokenNow(); if (!token) { reset(); target.location.replace('/login.html'); return; }
    const ticket = ++sequence; boundToken = token; offset = nextOffset; applied = { ...filters };
    images.reset(); ++summarySequence; clearSummary();
    const isCurrent = () => current(ticket, token);
    closeDetail(); fetching = true; loaded = hasNext = false; get('staffTeachersRetry').hidden = true;
    container.replaceChildren(node('p', 'กำลังโหลดรายชื่ออาจารย์...', 'staff-teachers-empty'));
    say('staffTeachersMessage', 'กำลังโหลดข้อมูลล่าสุด...'); get('staffTeachersPages').replaceChildren(); get('staffTeachersPage').textContent = 'กำลังโหลด...'; controls();
    let profileRequest = true;
    try {
      const account = await me(); if (!isCurrent()) return;
      if (!staffProfile(account)) {
        if (account?.success === true && account.data?.is_active === false) throw Object.assign(Error('Staff unavailable'), { status: 403 });
        throw Error('Invalid Staff profile');
      }
      if (profile && profile.department !== account.data.department) {
        applied = {}; offset = 0; form.reset();
      }
      profile = account.data; authorized = true; profileRequest = false;
      get('staffTeachersScope').textContent = `ภาควิชา: ${profile.department || 'ยังไม่ได้รับมอบหมาย'}`;
      if (!profile.department?.trim()) throw Object.assign(Error('Department unassigned'), { status: 403 });
      loadSummary();
      const response = await list({ ...applied, page: Math.floor(offset / pageSize) + 1, pageSize }); if (!isCurrent()) return;
      const data = response.data, paging = data?.pagination;
      if (response?.success !== true || data?.department !== profile.department || !Array.isArray(data.items) || !paging
        || ![paging.page, paging.pageSize, paging.totalItems, paging.totalPages].every(Number.isSafeInteger)
        || paging.page < 1 || paging.pageSize !== pageSize || paging.totalItems < 0 || paging.totalPages !== Math.ceil(paging.totalItems / pageSize)
        || paging.page > Math.max(1, paging.totalPages) || data.items.length !== Math.min(pageSize, Math.max(0, paging.totalItems - (paging.page - 1) * pageSize))
        || data.items.some(row => !validTeacher(row))) throw Error('Invalid teacher directory');
      page = paging.page; totalItems = paging.totalItems; totalPages = paging.totalPages; offset = (page - 1) * pageSize;
      const rows = data.items; hasNext = page < totalPages; loaded = true; renderRows(rows); renderPagination();
      say('staffTeachersMessage', rows.length ? '' : 'ไม่พบผลลัพธ์ตามเงื่อนไข');
      return true;
    } catch (error) {
      if (!isCurrent() || await accessError(error, isCurrent, profileRequest) || !isCurrent()) return;
      container.replaceChildren(node('p', 'ยังแสดงรายชื่ออาจารย์ไม่ได้', 'staff-teachers-empty'));
      say('staffTeachersMessage', errorText(error), true); get('staffTeachersRetry').hidden = false;
      get('staffTeachersPage').textContent = 'โหลดไม่สำเร็จ';
    } finally { if (ticket === sequence) { fetching = false; controls(); } }
  }
  async function openDetail(id, intent = 'detail', opener = null) {
    if (!active || !authorized || fetching || !loaded || editing || saving || modalOpen) return false;
    const token = tokenNow(), listTicket = sequence, ticket = ++detailSequence;
    const isCurrent = () => current(listTicket, token) && ticket === detailSequence && selectedId === id;
    if (!current(listTicket, token)) return;
    detailIntent = intent;
    if (opener) dialogOpener = opener;
    else if (!teacherModal.isOpen) dialogOpener = [...container.querySelectorAll('[data-staff-teacher]')].find(button => button.dataset.staffTeacher === id);
    selectedId = id; record = null; reading = true;
    for (const key of ['staffTeacherInfo', 'staffTeacherAccessInfo', 'staffTeacherProfile', 'staffTeacherEditorSummary']) get(key).replaceChildren();
    images.prune(); get('staffTeacherDetailContent').hidden = true; get('staffTeacherProtection').textContent = '';
    get('staffTeacherResetReason').textContent = ''; get('staffTeacherRetry').hidden = true; get('staffTeacherLoadingRetry').hidden = true;
    get('staffTeacherLoadingHeading').textContent = intent === 'edit' ? 'แก้ไขข้อมูลอาจารย์' : 'กำลังโหลดข้อมูลอาจารย์';
    get('staffTeacherLoadingMessage').textContent = 'กำลังโหลดข้อมูลล่าสุด...';
    say('staffTeacherMessage', 'กำลังโหลดรายละเอียดล่าสุด...');
    showMode(intent === 'edit' ? 'loading' : 'detail'); controls();
    try {
      const [response, state] = await Promise.all([detail(id), lifecycle(id)]); if (!isCurrent()) return;
      if (response?.success !== true || response.data?.id !== id || !validTeacher(response.data))
        throw Object.assign(Error('Invalid teacher detail'), { status: 403 });
      if (state.data?.department !== profile?.department) throw Object.assign(Error('ขอบเขตสิทธิ์เปลี่ยน กรุณาโหลดใหม่'), { status: 403 });
      if (!state.success || state.data?.id !== id || state.data.status !== response.data.status || typeof state.data.protected !== 'boolean') throw Object.assign(Error('สถานะบัญชีเปลี่ยน กรุณาโหลดใหม่'), { status: 409 });
      const row = { ...response.data, ...state.data }; record = row; renderInfo(row);
      say('staffTeacherMessage', ''); reading = false;
      if (intent === 'edit' && !protectedTeacher(row)) startEditor('edit', 'table');
      else showMode('detail');
      return true;
    } catch (error) {
      if (!isCurrent() || await accessError(error, isCurrent) || !isCurrent()) return;
      const message = errorText(error); say('staffTeacherMessage', message, true); toast(message, 'error');
      get('staffTeacherRetry').hidden = false;
      get('staffTeacherLoadingMessage').textContent = message; get('staffTeacherLoadingRetry').hidden = false;
    } finally { if (ticket === detailSequence) { reading = false; controls(); } }
  }
  function clearValidation() {
    for (const id of Object.values(fields)) { get(id).setCustomValidity(''); get(id).removeAttribute('aria-invalid'); }
    for (const error of Object.values(fieldErrors)) error.textContent = '';
  }
  function majorOptions(selected = value('major')) {
    teacherMajorOptions(document, get(fields.major), majors, selected);
  }
  async function loadOptions() {
    if (!editing || catalogBusy || saving || modalOpen) return;
    const token = tokenNow(), ticket = sequence, editorTicket = editorSequence;
    const isCurrent = () => current(ticket, token) && editorTicket === editorSequence && !!editing;
    catalogBusy = true; get('staffTeacherCatalogRetry').hidden = true; say('staffTeacherCatalogNote', teacherCatalogLoading); controls();
    try {
      const response = await options(); if (!isCurrent()) return;
      if (response?.success !== true || response.data?.department !== profile.department || !Array.isArray(response.data.majors)
        || response.data.majors.some(major => typeof major !== 'string' || !major.trim())) throw Error('Invalid teacher options');
      majors = response.data.majors; catalogReady = majors.length > 0; majorOptions();
      say('staffTeacherCatalogNote', catalogReady ? ''
        : teacherCatalogEmpty + (editing === 'create' ? ' หรือเว้นว่างเมื่อเพิ่มข้อมูล' : ''));
    } catch (error) {
      if (!isCurrent() || await accessError(error, isCurrent) || !isCurrent()) return;
      catalogReady = false; say('staffTeacherCatalogNote', error.message || 'โหลดสาขาไม่สำเร็จ คงค่าเดิมไว้และลองโหลดอีกครั้ง', true);
      get('staffTeacherCatalogRetry').hidden = false;
    } finally { if (editorTicket === editorSequence) { catalogBusy = false; controls(); } }
  }
  function startEditor(mode, origin = 'detail') {
    if (!active || !authorized || !loaded || fetching || reading || saving || modalOpen || editing
      || mode === 'edit' && protectedTeacher(record)) return;
    editOrigin = mode === 'create' ? 'table' : origin;
    if (mode === 'create') { selectedId = null; record = null; dialogOpener = get('staffTeachersAdd'); }
    editing = mode; ++editorSequence; needsRead = false; clearValidation();
    const source = mode === 'edit' ? record : {};
    baseline = Object.fromEntries(Object.keys(fields).filter(key => mode === 'create' ? !englishFields.includes(key) : key !== 'email')
      .map(key => [key, normalized(key, source[key])]));
    for (const [key, id] of Object.entries(fields)) if (key !== 'major') get(id).value = source[key] || '';
    majors = []; catalogReady = false; majorOptions(source.major || null);
    get('staffTeacherEnglishGroup').hidden = mode !== 'edit';
    for (const key of englishFields) get(fields[key]).disabled = mode !== 'edit';
    get('staffTeacherEmail').readOnly = mode === 'edit';
    get('staffTeacherEmail').disabled = mode === 'edit';
    get('staffTeacherEmailField').hidden = mode === 'edit';
    get('staffTeacherEditorSummary').hidden = mode !== 'edit';
    if (mode === 'edit') renderProfile('staffTeacherEditorSummary', source, true);
    get('staffTeacherDepartment').textContent = profile.department;
    get('staffTeacherHeadAccess').textContent = source.is_department_head ? 'ได้รับสิทธิ์ · อ่านอย่างเดียว' : 'ไม่ได้รับสิทธิ์';
    get('staffTeacherAdminAccess').textContent = source.has_admin_membership ? 'มีสิทธิ์ผู้ดูแลระบบ · อ่านอย่างเดียว' : 'ไม่ได้รับสิทธิ์';
    get('staffTeacherAccountStatus').textContent = mode === 'create' ? 'ใช้งานอยู่ · ต้องเปลี่ยนรหัสผ่านหลังเข้าสู่ระบบ'
      : record.status === 'active' ? 'ใช้งานอยู่' : 'ไม่เปิดใช้งาน';
    get('staffTeacherEditorHeading').textContent = mode === 'create' ? 'เพิ่มอาจารย์' : 'แก้ไขข้อมูลอาจารย์';
    get('staffTeacherActivationNote').textContent = mode === 'create'
      ? 'ระบบกำหนดรหัสผ่านเริ่มต้นตามนโยบาย อาจารย์ต้องเปลี่ยนรหัสผ่านก่อนใช้งานตามปกติ ช่องที่มี * จำเป็นต้องกรอก'
      : '';
    get('staffTeacherActivationNote').hidden = mode !== 'create';
    say('staffTeacherSaveMessage', ''); showMode('edit', get(fields.first_name)); controls(); loadOptions();
  }
  function cancelEditor() {
    if (!editing || saving || modalOpen || reading) return;
    const done = () => closeEditor(editOrigin === 'detail');
    if (!dirty()) { done(); return; }
    const token = tokenNow(), ticket = editorSequence; let accepted = false;
    modalOpen = true; controls();
    closeConfirmation = confirmInDialog({ title: 'ยกเลิกการแก้ไข?', message: 'ข้อมูลที่ยังไม่บันทึกในฟอร์มนี้จะถูกละทิ้ง',
      confirmLabel: 'ละทิ้งร่าง', returnFocus: get('staffTeacherCancel'),
      onConfirm: () => { accepted = true; },
      onClose: () => { closeConfirmation = null; modalOpen = false; controls();
        target.queueMicrotask(() => { if (accepted && tokenNow() === token && ticket === editorSequence) done(); }); } });
  }
  function validateForm() {
    clearValidation();
    const fail = (key, text) => { fieldErrors[key].textContent = text; get(fields[key]).setAttribute('aria-invalid', 'true'); };
    const inputs = Object.fromEntries(Object.entries(fields).filter(([key]) => key !== 'email' && (editing !== 'create' || !englishFields.includes(key))).map(([key, id]) => [key, get(id)]));
    for (const [key, message] of Object.entries(teacherDirectoryErrors(inputs))) fail(key, message);
    if (editing === 'create' && get(fields.email).value.length > get(fields.email).maxLength) fail('email', `ข้อมูลต้องไม่เกิน ${get(fields.email).maxLength} ตัวอักษร`);
    if (editing === 'create' && (!get(fields.email).validity.valid || !/^[^\s@]+@itm\.kmutnb\.ac\.th$/i.test(value('email')))) fail('email', 'กรุณาใช้อีเมลมหาวิทยาลัย @itm.kmutnb.ac.th');
    const first = Object.keys(fields).find(key => fieldErrors[key].textContent);
    if (first) get(fields[first]).focus();
    return !first;
  }
  async function reconcile() {
    if (editing !== 'edit' || !selectedId || saving || modalOpen || reading) return;
    const token = tokenNow(), ticket = sequence, editorTicket = editorSequence, id = selectedId;
    const isCurrent = () => current(ticket, token) && editorTicket === editorSequence;
    reading = true; controls();
    try {
      const [response, state] = await Promise.all([detail(id), lifecycle(id)]); if (!isCurrent()) return;
      if (response?.success !== true || response.data?.id !== id || !validTeacher(response.data))
        throw Object.assign(Error('Invalid teacher detail'), { status: 403 });
      if (state.data?.department !== profile?.department) throw Object.assign(Error('ขอบเขตสิทธิ์เปลี่ยน กรุณาโหลดใหม่'), { status: 403 });
      if (!state.success || state.data?.id !== id || state.data.status !== response.data.status) throw Object.assign(Error('สถานะบัญชีเปลี่ยน กรุณาโหลดใหม่'), { status: 409 });
      record = { ...response.data, ...state.data };
      get('staffTeacherHeadAccess').textContent = record.is_department_head ? 'ได้รับสิทธิ์ · อ่านอย่างเดียว' : 'ไม่ได้รับสิทธิ์';
      get('staffTeacherAdminAccess').textContent = record.has_admin_membership ? 'มีสิทธิ์ผู้ดูแลระบบ · อ่านอย่างเดียว' : 'ไม่ได้รับสิทธิ์';
      renderInfo(record); renderProfile('staffTeacherEditorSummary', record, true);
      get('staffTeacherAccountStatus').textContent = record.status === 'active' ? 'ใช้งานอยู่' : 'ไม่เปิดใช้งาน';
      if (protectedTeacher(record)) throw Object.assign(Error('บัญชีนี้ได้รับการป้องกันแล้ว ไม่อนุญาตให้แก้ไข'), { status: 403 });
      baseline = Object.fromEntries(Object.keys(baseline).map(key => [key, normalized(key, record[key])]));
      needsRead = false;
      say('staffTeacherSaveMessage', 'โหลดข้อมูลล่าสุดแล้ว ร่างยังอยู่ กรุณาเปรียบเทียบข้อมูลด้านล่างก่อนบันทึกอีกครั้ง');
    } catch (error) {
      if (!isCurrent() || await accessError(error, isCurrent) || !isCurrent()) return;
      needsRead = true; say('staffTeacherSaveMessage', `${protectedTeacher(record) ? 'บัญชีนี้ได้รับการป้องกันแล้ว ไม่อนุญาตให้แก้ไข' : errorText(error)} ร่างยังอยู่`, true);
    } finally { if (editorTicket === editorSequence) { reading = false; controls(); } }
  }
  async function refreshSaved(id, message, reopen = true) {
    const token = tokenNow(), ticket = sequence + 1;
    const refreshed = await load();
    if (!current(ticket, token)) return;
    const reread = refreshed && (!reopen || await openDetail(id));
    if (!current(ticket, token) || reopen && refreshed && selectedId !== id) return;
    const feedback = reread ? message : `${message} แต่ยังโหลด${reopen ? 'รายชื่อหรือรายละเอียด' : 'รายชื่อ'}ล่าสุดไม่สำเร็จ กรุณาลองโหลดอีกครั้ง`;
    say('staffTeachersMessage', feedback, !reread); toast(feedback, reread ? 'success' : 'warning');
    if (!reopen && !teacherModal.isOpen) {
      const opener = [...container.querySelectorAll('[data-staff-teacher-edit]')].find(button => button.dataset.staffTeacherEdit === id && !button.disabled);
      (opener || get('staffTeachersHeading')).focus({ preventScroll: true });
    }
  }
  editForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (!active || !authorized || !editing || saving || modalOpen || reading || catalogBusy || needsRead || !dirty() || !validateForm()) return;
    const token = tokenNow(), ticket = sequence, editorTicket = editorSequence, mode = editing;
    const isCurrent = () => current(ticket, token) && editorTicket === editorSequence;
    if (!isCurrent()) return;
    const body = Object.fromEntries(Object.keys(baseline).filter(key => mode === 'create' || value(key) !== baseline[key]).map(key => [key, value(key)]));
    if (mode === 'create') body.email = body.email.toLowerCase();
    saving = true; controls(); say('staffTeacherSaveMessage', 'กำลังบันทึก...');
    saveLoading(true);
    let accepted = false, savedId = selectedId, successMessage = 'บันทึกข้อมูลอาจารย์แล้ว';
    try {
      const response = mode === 'create' ? await create(body) : await update(selectedId, body);
      if (!isCurrent()) return;
      const saved = mode === 'create' ? response.data?.teacher : response.data;
      if (response?.success !== true || !validTeacher(saved) || mode === 'edit' && saved.id !== selectedId) throw Error('Invalid save response');
      if (mode === 'create' && (saved.status !== 'active' || response.data.activation?.login_ready !== false
        || response.data.activation?.state !== 'password_change_required' || response.data.activation?.must_change_password !== true)) throw Error('Invalid activation response');
      accepted = true; savedId = saved.id;
      if (mode === 'create') {
        // Acknowledged creation must never be submitted again if read-back fails.
        editing = 'edit'; selectedId = saved.id; record = saved;
        baseline = Object.fromEntries(Object.keys(fields).filter(key => key !== 'email').map(key => [key, normalized(key, saved[key])]));
        get('staffTeacherEmail').readOnly = true;
        get('staffTeacherEditorHeading').textContent = 'ข้อมูลอาจารย์ที่เพิ่มแล้ว';
        get('staffTeacherAccountStatus').textContent = 'ใช้งานอยู่ · ต้องเปลี่ยนรหัสผ่านหลังเข้าสู่ระบบ';
        successMessage = response.data.activation.message;
      }
      // The mutation is acknowledged. Close once and read back through the
      // normal directory refresh; a failed read must never resend it.
      closeEditor(); saving = false; controls();
      await refreshSaved(savedId, mode === 'create' ? `${[saved.first_name, saved.last_name].join(' ')} · ${saved.email} · สถานะใช้งานอยู่ · ${successMessage}` : successMessage, mode === 'create');
    } catch (error) {
      if (!isCurrent() || await accessError(error, isCurrent) || !isCurrent()) return;
      if (Object.hasOwn(fields, error.data?.field)) {
        fieldErrors[error.data.field].textContent = error.message; get(fields[error.data.field]).setAttribute('aria-invalid', 'true'); get(fields[error.data.field]).focus();
      }
      needsRead = accepted || [403, 404, 409].includes(error.status) && mode === 'edit' || !error.status || error.status >= 500;
      const message = accepted ? 'ระบบยืนยันการบันทึกแล้ว แต่โหลดข้อมูลล่าสุดไม่สำเร็จ ร่างยังอยู่ กรุณาโหลดข้อมูลล่าสุดโดยไม่ส่งซ้ำ'
        : !error.status || error.status >= 500 ? 'ยังยืนยันผลการบันทึกไม่ได้ ร่างยังอยู่ กรุณาตรวจข้อมูลล่าสุดก่อนส่งอีกครั้ง'
          : `${errorText(error)} ร่างยังอยู่`;
      say('staffTeacherSaveMessage', `${message}${needsRead && mode === 'create' && !accepted ? ' · ยกเลิกฟอร์มแล้วค้นด้วยอีเมลเพื่อตรวจว่ามีรายการแล้วหรือไม่' : ''}`, true);
      toast(message, 'error');
    } finally {
      // Closing the editor after success advances its sequence; reset the
      // button only for the same session, never enable a replaced account.
      if (tokenNow() === token) {
        saving = false; saveLoading(false); controls();
        const invalid = editing && Object.keys(fields).find(key => fieldErrors[key].textContent);
        if (invalid) get(fields[invalid]).focus();
      }
    }
  });
  function confirmReactivation() {
    if (!active || !authorized || protectedTeacher(record) || record.status !== 'inactive' || record.can_reactivate !== true || editing || saving || modalOpen || reading || fetching) return;
    const token = tokenNow(), ticket = sequence, id = record.id;
    const isCurrent = () => current(ticket, token) && record?.id === id;
    let refreshAfterClose = null;
    modalOpen = true; controls();
    closeConfirmation = confirmInDialog({ kind: 'activate', title: 'เปิดใช้งานบัญชีอาจารย์?',
      message: 'อาจารย์จะเข้าสู่ระบบใหม่ได้ตามสิทธิ์เดิม ไม่เปลี่ยนรหัสผ่าน บทบาท ภาควิชา หรือประวัติ หากยังต้องเปลี่ยนรหัสผ่านครั้งแรก ระบบจะยังบังคับตามเดิม Session ที่เพิกถอนแล้วไม่กลับมาใช้งาน',
      confirmLabel: 'เปิดใช้งานบัญชี', loadingLabel: 'กำลังเปิดใช้งาน...', returnFocus: get('staffTeacherReactivate'),
      onConfirm: async () => {
        if (!isCurrent()) return;
        saving = true; controls();
        try {
          const response = await reactivate(id); if (!isCurrent()) return;
          if (!response.success || response.data?.teacher?.id !== id || response.data.teacher.status !== 'active'
            || !validTeacher(response.data.teacher) || response.data.sessions_revoked !== true || response.data.login_required !== true) throw Error('Invalid reactivation response');
          // Close the confirmation first, then reread the table/summary/detail
          // through the same dialog controller; never stack a second modal.
          refreshAfterClose = () => refreshSaved(id, 'เปิดใช้งานบัญชีแล้ว อาจารย์ต้องเข้าสู่ระบบใหม่', true);
        } catch (error) {
          if (!isCurrent() || await accessError(error, isCurrent) || !isCurrent()) return;
          throw Error(error.status ? error.message || errorText(error) : 'ยังยืนยันผลเปิดใช้งานไม่ได้ กรุณาปิดหน้าต่างแล้วอ่านสถานะล่าสุดก่อนลองอีกครั้ง');
        } finally { if (tokenNow() === token) { saving = false; controls(); } }
      }, onClose: () => { closeConfirmation = null; modalOpen = false; controls();
        if (refreshAfterClose) Promise.resolve().then(() => { if (isCurrent()) refreshAfterClose(); }); } });
  }
  function paintDeletePlan(state) {
    const list = get('staffTeacherDeleteBlockers'), passed = get('staffTeacherDeletePassed'); list.replaceChildren(); passed.replaceChildren();
    const checks = state.plan?.checks;
    if (Array.isArray(checks) && checks.every(item => typeof item.label === 'string' && typeof item.passed === 'boolean' && Array.isArray(item.reasons))) {
      for (const item of checks) {
        const text = item.passed ? item.label : [...new Set(item.reasons.filter(reason => typeof reason === 'string'))].join(' ');
        (item.passed ? passed : list).append(node('li', text || item.label));
      }
    } else for (const message of new Set((state.plan?.blockers || []).map(item => item.message))) list.append(node('li', message));
    get('staffTeacherDeletePassedGroup').hidden = !passed.childElementCount;
    get('staffTeacherDeleteFailedGroup').hidden = !list.childElementCount;
    const eligible = state.plan?.allowed === true && state.plan?.durable_audit_available === true && state.plan?.blockers?.length === 0;
    get('staffTeacherDeleteEntry').hidden = !eligible;
    if (!eligible) get('staffTeacherDeleteText').value = '';
    get('staffTeacherDeleteCheckMessage').textContent = state.plan?.allowed === true
      ? 'ผ่านเงื่อนไขล่าสุดแล้ว กรุณาพิมพ์ DELETE เพื่อยืนยัน'
      : 'ยังลบบัญชีนี้ไม่ได้ ใช้การปิดใช้งานเพื่อรักษาประวัติ';
    get('staffTeacherDeleteCheckRetry').hidden = state.plan?.allowed === true;
    controls();
  }
  async function checkDeletion(state) {
    if (pendingConfirmation !== state || state.checking || state.busy || !record) return;
    const token = tokenNow(), ticket = sequence, id = record.id;
    const isCurrent = () => current(ticket, token) && pendingConfirmation === state && record?.id === id;
    state.checking = true; state.plan = null; get('staffTeacherDeleteCheckRetry').hidden = true;
    get('staffTeacherDeleteEntry').hidden = true; get('staffTeacherDeleteText').value = '';
    get('staffTeacherDeletePassed').replaceChildren(); get('staffTeacherDeletePassedGroup').hidden = true; get('staffTeacherDeleteFailedGroup').hidden = true;
    get('staffTeacherDeleteBlockers').replaceChildren(); get('staffTeacherDeleteCheckMessage').textContent = 'กำลังตรวจความสัมพันธ์ ประวัติ และเงื่อนไขการลบ...'; controls();
    try {
      const response = await deletionPlan(id); if (!isCurrent()) return;
      const plan = response.data;
      if (plan?.department !== profile?.department) throw Object.assign(Error('ขอบเขตสิทธิ์เปลี่ยน กรุณาโหลดใหม่'), { status: 403 });
      if (!response.success || plan?.id !== id || typeof plan.allowed !== 'boolean' || !Array.isArray(plan.blockers)
        || plan.blockers.some(item => typeof item.message !== 'string') || !['active','inactive'].includes(plan.status)) throw Error('Invalid deletion plan');
      state.plan = plan;
      if (record.status !== plan.status) { record.status = plan.status; renderProfile('staffTeacherConfirmationProfile', record, true); renderInfo(record); }
      paintDeletePlan(state);
    } catch (error) {
      if (!isCurrent() || await accessError(error, isCurrent) || !isCurrent()) return;
      get('staffTeacherDeleteCheckMessage').textContent = error.status && error.message ? error.message : 'ยังตรวจเงื่อนไขไม่สำเร็จ ไม่สามารถลบบัญชีได้ กรุณาลองตรวจอีกครั้ง';
      get('staffTeacherDeleteCheckRetry').hidden = false;
    } finally { if (pendingConfirmation === state) { state.checking = false; controls(); } }
  }
  function confirmDeletion() {
    if (!active || !authorized || protectedTeacher(record) || record.status !== 'inactive' || editing || saving || modalOpen || reading || fetching) return;
    const token = tokenNow(), ticket = sequence, id = record.id;
    const isCurrent = () => current(ticket, token) && record?.id === id;
    let refreshAfterClose = null;
    modalOpen = true; controls();
    closeConfirmation = confirmInDialog({ kind: 'delete', title: 'ตรวจเงื่อนไขการลบบัญชีถาวร',
      message: 'การลบถาวรต่างจากการปิดใช้งาน บัญชีที่มีประวัติหรือข้อมูลต้องเก็บรักษาจะลบไม่ได้ ระบบจะไม่ลบประวัติสหกิจเพื่อบังคับให้ลบสำเร็จ',
      confirmLabel: 'ลบบัญชีถาวร', loadingLabel: 'กำลังลบบัญชี...', returnFocus: get('staffTeacherDelete'),
      onConfirm: async () => {
        const state = pendingConfirmation;
        if (!isCurrent() || !state || !deleteReady(state)) return;
        saving = true; controls();
        try {
          const response = await remove(id, get('staffTeacherDeleteText').value); if (!isCurrent()) return;
          if (!response.success || response.data?.id !== id || response.data.deleted !== true || response.data.preserved_audit !== true) throw Error('Invalid deletion response');
          const message = response.data.cleanup?.status === 'failed' ? 'ลบบัญชีแล้ว แต่การจัดการไฟล์ยังต้องให้ผู้ดูแลตรวจสอบ' : 'ลบบัญชีถาวรแล้ว';
          refreshAfterClose = () => refreshSaved(id, message, false);
        } catch (error) {
          if (!isCurrent() || await accessError(error, isCurrent) || !isCurrent()) return;
          if (Array.isArray(error.data?.blockers) && error.data.blockers.every(item => typeof item.message === 'string')) {
            state.plan = { ...state.plan, allowed: false, blockers: error.data.blockers, checks: error.data.checks }; paintDeletePlan(state);
          }
          else { state.plan = { ...state.plan, allowed: false, blockers: [], checks: [] }; paintDeletePlan(state); }
          throw Error(Array.isArray(error.data?.blockers) ? 'ยังดำเนินการไม่ได้ กรุณาตรวจเงื่อนไขที่ยังไม่ผ่านด้านบน'
            : error.message || 'ยังยืนยันการลบไม่ได้ กรุณาอ่านสถานะล่าสุดก่อนลองอีกครั้ง');
        } finally { if (tokenNow() === token) { saving = false; controls(); } }
      }, onClose: () => { closeConfirmation = null; modalOpen = false; controls();
        if (refreshAfterClose) Promise.resolve().then(() => { if (isCurrent()) refreshAfterClose(); }); } });
    checkDeletion(pendingConfirmation);
  }
  function confirmDeactivation() {
    if (!active || !authorized || protectedTeacher(record) || record.can_deactivate !== true || record.status !== 'active' || editing || saving || modalOpen || reading || fetching) return;
    const token = tokenNow(), ticket = sequence, id = record.id;
    const isCurrent = () => current(ticket, token) && record?.id === id;
    let refreshAfterClose = null;
    modalOpen = true; controls();
    closeConfirmation = confirmInDialog({ kind: 'deactivate', title: 'ปิดใช้งานบัญชีอาจารย์?',
      message: `${[record.academic_title, record.first_name, record.last_name].filter(Boolean).join(' ')} · ภาควิชา ${record.department}\nบัญชีจะเข้าสู่ระบบและใช้ API ที่ต้องมีสิทธิ์ไม่ได้ ประวัติสหกิจและความสัมพันธ์เดิมจะไม่ถูกลบ ระบบจะตรวจภาระงานก่อนปิดใช้งาน`,
      confirmLabel: 'ปิดใช้งานบัญชี', loadingLabel: 'กำลังปิดใช้งาน...', returnFocus: get('staffTeacherDeactivate'),
      onConfirm: async () => {
        if (!isCurrent()) return;
        saving = true; controls();
        try {
          const response = await deactivate(id); if (!isCurrent()) return;
          if (response?.success !== true || response.data?.id !== id || response.data.status !== 'inactive' || !validTeacher(response.data)) throw Error('Invalid deactivation response');
          refreshAfterClose = () => refreshSaved(id, 'ปิดใช้งานบัญชีแล้ว ประวัติเดิมยังคงอยู่', false);
        } catch (error) {
          if (!isCurrent() || await accessError(error, isCurrent) || !isCurrent()) return;
          const message = !error.status || error.status >= 500 ? 'ยังยืนยันผลการปิดใช้งานไม่ได้ กรุณาปิดหน้าต่างแล้วโหลดรายละเอียดล่าสุดก่อนลองอีกครั้ง' : errorText(error);
          say('staffTeacherMessage', message, true); toast(message, 'error');
          throw Error(message);
        } finally { if (tokenNow() === token) { saving = false; controls(); } }
      }, onClose: () => { closeConfirmation = null; modalOpen = false; controls();
        if (refreshAfterClose) Promise.resolve().then(() => { if (isCurrent()) refreshAfterClose(); }); } });
  }
  function confirmResetPassword() {
    if (!active || !authorized || protectedTeacher(record) || record.can_reset_password !== true || editing || saving || modalOpen || reading || fetching) return;
    const token = tokenNow(), ticket = sequence, id = record.id;
    const isCurrent = () => current(ticket, token) && record?.id === id;
    let refreshAfterClose = null;
    modalOpen = true; controls();
    closeConfirmation = confirmInDialog({ kind: 'reset', title: 'ยืนยันการรีเซ็ตรหัสผ่าน',
      message: `คุณกำลังรีเซ็ตรหัสผ่านของอาจารย์ ${[record.first_name, record.last_name].join(' ')} · ภาควิชา ${record.department}\nรหัสผ่านจะเปลี่ยนเป็นรหัสเริ่มต้นตามนโยบายระบบ Session เดิมจะถูกเพิกถอน และอาจารย์ต้องเปลี่ยนรหัสผ่านก่อนใช้งานตามปกติอีกครั้ง สถานะเปิดหรือปิดใช้งานบัญชีคงเดิม`,
      confirmLabel: 'ยืนยันรีเซ็ตรหัสผ่าน', loadingLabel: 'กำลังรีเซ็ตรหัสผ่าน...',
      returnFocus: get('staffTeacherResetPassword'),
      onConfirm: async () => {
        if (!isCurrent()) return;
        saving = true; controls();
        try {
          const response = await resetPassword(id); if (!isCurrent()) return;
          if (response?.success !== true || response.data?.teacher?.id !== id || !validTeacher(response.data.teacher)
            || response.data.must_change_password !== true || response.data.sessions_revoked !== true) throw Error('Invalid password reset response');
          refreshAfterClose = () => refreshSaved(id, response.data.message, false);
        } catch (error) {
          if (!isCurrent() || await accessError(error, isCurrent) || !isCurrent()) return;
          if (error.status === 403) {
            record.can_reset_password = false; record.password_reset_reason = error.message;
            get('staffTeacherResetReason').textContent = error.message;
          }
          const message = !error.status || error.status >= 500
            ? 'ยังยืนยันผลการรีเซ็ตไม่ได้ กรุณาปิดหน้าต่างแล้วโหลดข้อมูลล่าสุดก่อนลองอีกครั้ง' : error.message || errorText(error);
          say('staffTeacherMessage', message, true); toast(message, 'error'); throw Error(message);
        } finally { if (tokenNow() === token) { saving = false; controls(); } }
      }, onClose: () => { closeConfirmation = null; modalOpen = false; controls();
        if (refreshAfterClose) Promise.resolve().then(() => { if (isCurrent()) refreshAfterClose(); }); } });
  }
  function renderProfile(id, row, compact = false) {
    renderTeacherDirectoryProfile(document, get(id), row, images, compact);
  }
  function renderInfo(row) {
    renderTeacherDirectoryInfo(document, row, get('staffTeacherInfo'), get('staffTeacherAccessInfo'), 'อาจารย์');
    renderProfile('staffTeacherProfile', row); get('staffTeacherDetailContent').hidden = false;
    get('staffTeacherResetPassword').title = row.password_reset_reason || '';
    get('staffTeacherResetReason').textContent = row.password_reset_reason || '';
  }
  function search() {
    target.clearTimeout(debounce);
    if (!active || !authorized || editing || saving || modalOpen || !form.reportValidity()) return;
    const filters = { q: get('staffTeachersQuery').value.trim(), status: get('staffTeachersStatus').value };
    if (filters.q.length > 100 || !['', 'active', 'inactive'].includes(filters.status)) {
      say('staffTeachersMessage', 'กรุณาตรวจสอบคำค้นหาและสถานะบัญชี', true); return;
    }
    load(0, filters);
  }
  form.addEventListener('submit', event => { event.preventDefault(); search(); });
  get('staffTeachersQuery').addEventListener('input', () => {
    if (editing || saving || modalOpen) return;
    target.clearTimeout(debounce); ++sequence; fetching = loaded = false; images.reset(); closeDetail();
    container.replaceChildren(); get('staffTeachersPages').replaceChildren(); get('staffTeachersPage').textContent = '';
    controls(); debounce = target.setTimeout(search, 350);
  });
  editForm.addEventListener('input', event => {
    event.target.setCustomValidity?.(''); event.target.removeAttribute('aria-invalid');
    const key = Object.keys(fields).find(key => fields[key] === event.target.id); if (key) fieldErrors[key].textContent = ''; controls();
  });
  editForm.addEventListener('change', controls);
  get('staffTeachersAdd').addEventListener('click', () => startEditor('create'));
  get('staffTeacherEdit').addEventListener('click', () => startEditor('edit', 'detail'));
  get('staffTeacherCancel').addEventListener('click', cancelEditor);
  get('staffTeacherEditorClose').addEventListener('click', cancelEditor);
  get('staffTeacherReconcile').addEventListener('click', reconcile);
  get('staffTeacherCatalogRetry').addEventListener('click', loadOptions);
  get('staffTeacherDeactivate').addEventListener('click', confirmDeactivation);
  get('staffTeacherReactivate').addEventListener('click', confirmReactivation);
  get('staffTeacherDelete').addEventListener('click', confirmDeletion);
  get('staffTeacherResetPassword').addEventListener('click', confirmResetPassword);
  get('staffTeachersStatus').addEventListener('change', search);
  get('staffTeachersClear').addEventListener('click', () => { if (editing || saving || modalOpen) return; form.reset(); search(); });
  get('staffTeachersRetry').addEventListener('click', () => load());
  get('staffTeachersSummaryRetry').addEventListener('click', loadSummary);
  get('staffTeachersPageSize').addEventListener('change', () => { if (editing || saving || modalOpen) return; pageSize = Number(get('staffTeachersPageSize').value); load(0); });
  get('staffTeachersPrevious').addEventListener('click', () => { if (loaded && !fetching && offset) load(Math.max(0, offset - pageSize)); });
  get('staffTeachersNext').addEventListener('click', () => { if (loaded && !fetching && hasNext) load(offset + pageSize); });
  for (const id of ['staffTeacherClose', 'staffTeacherDetailDismiss', 'staffTeacherLoadingClose']) get(id).addEventListener('click', () => teacherModal.close());
  for (const id of ['staffTeacherRetry', 'staffTeacherLoadingRetry']) get(id).addEventListener('click', () => { if (selectedId) openDetail(selectedId, detailIntent); });
  target.addEventListener('storage', () => { if (boundToken && tokenNow() !== boundToken) reset(); });
  target.addEventListener('pagehide', reset);
  target.addEventListener('pageshow', event => { if (event.persisted && !root.hidden) setActive(true); });
  document.addEventListener('click', event => {
    const link = event.target.closest('a[href]');
    if (!active || canLeave() || !link || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (link.hash === '#staffTeachers' && link.pathname === target.location.pathname) return;
    event.preventDefault(); event.stopImmediatePropagation();
    toast('กรุณาบันทึกหรือยกเลิกร่างก่อนออกจากหน้านี้ และรอให้การบันทึกเสร็จ', 'warning');
  }, true);
  function setActive(value) {
    if (!value) { active = false; ++sequence; ++summarySequence; target.clearTimeout(debounce); images.reset(); fetching = loaded = false; container.replaceChildren(); closeEditor(); closeDetail(); clearSummary(); controls(); return; }
    if (boundToken && tokenNow() !== boundToken) reset();
    if (active) return;
    active = true; return load();
  }
  controls();
  return { setActive, canLeave };
}
