import * as api from "../api/supervision.api.js";
import { roleSessionStorage } from "../auth/roleAuthStorage.js";
import { mountContentModal, showToast, showConfirmModal, setButtonLoading } from "../ui/feedback.js";
import { appointmentStatus, bangkokInputs, element, renderAppointment, renderAppointmentHistory } from "./supervisionView.js";
import { mountSupervisionResult } from "./supervisionResult.js";
import { createTeacherListPresentation } from "./teacherListPresentation.js";
import { mountTeacherSearchToolbar } from './teacherSearchToolbar.js';
import { mountTeacherListView, academicPeriodText, studentIdentity, createTeacherTable, appendTeacherTableRow } from './teacherListView.js';
import { teacherStatusBadge } from './teacherStatus.js';
import { renderWorkLocation } from './workLocationView.js';
export function mountTeacherSupervision({ document, storage, services = api, confirm = showConfirmModal, toast = showToast, loading = setButtonLoading, resultMount = typeof mountSupervisionResult === "function" ? mountSupervisionResult : null }) {
  const $ = id => document.getElementById(id), container = $("supervisionStudents");
  const presentation = createTeacherListPresentation({ document, list: container, message: $("supervisionMessage"), onRetry: () => refresh({ preserveDetail: true }), picker: $("teacherSupervisionPicker"), emptyTitle: "ยังไม่มีนักศึกษาในความดูแล", emptyDescription: "ยังไม่พบนักศึกษาที่ได้รับมอบหมายสำหรับงานนี้" });
  let current = null, studentId = null, offset = 0, next = false, busy = false, sequence = 0, modal = false, rows = [];
  let editorBaseline = null, editorVisit = '1', appointmentConflict = null;
  let closeEditorDialog = null;
  const editorIds = ['supervisionVisit', 'supervisionDate', 'supervisionTime', 'supervisionNotes', 'supervisionReason',
    'supervisionMentorChecked', 'supervisionSubstitute', 'substitute_email', 'substitute_first_name', 'substitute_last_name', 'substitute_position', 'substitute_reason'];
  const editorState = () => JSON.stringify(editorIds.map(id => $(id).type === 'checkbox' ? $(id).checked : $(id).value));
  const hasDraft = () => canSchedule() && editorBaseline !== null && editorBaseline !== editorState();
  const errorCode = err => err.data?.code || err.code;
  const sessionFailure = err => err.status === 401 || ['ACCOUNT_UNAUTHORIZED', 'TEACHER_INACTIVE', 'TEACHER_ROLE_CHANGED'].includes(errorCode(err));
  const resultWidgets = [];
  const resultBusy = () => resultWidgets.some(widget => widget.isBusy?.());
  const hasResultDraft = () => resultWidgets.some(widget => widget.hasDraft?.());
  const studentCards = new Map();
  let pendingViewRefresh = null, workflowSelection = null, viewEpoch = 0;
  const currentView = () => document.body.dataset.teacherView;
  const scheduling = () => currentView() === 'supervisionScheduling';
  const results = () => currentView() === 'supervisionResults';
  const resultScopeSelect = $('supervisionResultScope');
  let resultScope = 'supervisor';
  const scope = () => scheduling() ? 'supervisor' : results() ? resultScope : 'advisor';
  const canSchedule = () => scheduling() && current?.can_manage_appointments === true;
  const editorFocusFallback = () => current && canSchedule() ? $('supervisionStudentName') : $('supervisionHeading');
  const searchToolbar = mountTeacherSearchToolbar({ document, anchor: $('supervisionMessage'),
    placeholder: 'ค้นหานักศึกษาในความดูแล: ชื่อ รหัส หรือบริษัท', pageSize: () => listView.pageSize,
    onApply: () => { offset = 0; refresh({ preserveDetail: true }); } });
  const listView = mountTeacherListView({ document, summary: searchToolbar.summary, menu: 'teacherStudents', label: 'นักศึกษาในความดูแล', onChange: renderStudents,
    onSort: () => { offset = 0; refresh({ preserveDetail: true }); }, onPageSize: () => { offset = 0; refresh({ preserveDetail: true }); } });
  const pageNumber = document.createElement('span'); $('supervisionPrevious').after(pageNumber);
  const reloadDetail = element(document, 'button', 'ตรวจสอบข้อมูลนัดล่าสุด', 'teacher-button');
  reloadDetail.type = 'button'; reloadDetail.hidden = true;
  const compareAppointment = element(document, 'button', 'อ่านนัดล่าสุดโดยเก็บร่าง', 'teacher-button');
  compareAppointment.type = 'button'; compareAppointment.hidden = true;
  const appointmentReadback = element(document, 'section'); appointmentReadback.hidden = true;
  appointmentReadback.setAttribute('aria-label', 'ข้อมูลนัดล่าสุดที่บันทึกในระบบ');
  $('supervisionForm').after(compareAppointment, reloadDetail, appointmentReadback);
  const clearResults = () => { resultWidgets.splice(0).forEach(widget => widget.dispose()); };
  const say = (message, type = "info") => { $("supervisionMessage").textContent = message; $("supervisionMessage").dataset.type = type; };
  const target = document.defaultView;
  let popupId = null, popupData = null, popupOpener = null, popupVersion = 0, popupController, popupLoading = false, popupTimer;
  let workspaceToken = storage.getItem('teacherToken');
  const studentModal = mountContentModal({ document, overlay: $('teacherStudentDetailOverlay'), panel: $('teacherStudentDetailDialog'), initialFocus: $('teacherStudentDetailClose'),
    returnFocus: () => popupOpener?.isConnected ? popupOpener : [...container.querySelectorAll('[data-student-open-id]')].find(node => node.dataset.studentOpenId === popupId),
    fallbackFocus: () => $('supervisionHeading'),
    onClose: () => { popupVersion++; popupController?.abort(); popupLoading = false; target.clearInterval(popupTimer); controls(); } });
  function inlineVisibility() {
    const studentView = currentView() === 'teacherStudents';
    $('supervisionDetail').hidden = !current || studentView;
    $('supervisionResultScopePicker').hidden = !results();
    resultScopeSelect.value = resultScope;
    $('teacherStudentListHelp').textContent = studentView ? 'เลือกการ์ดหรือดูรายละเอียดเพื่อเปิดข้อมูลนักศึกษาในหน้าต่าง' : scheduling() ? 'เลือกนักศึกษาที่คุณได้รับมอบหมายให้เป็นอาจารย์นิเทศ' : 'เลือกนักศึกษาเพื่อดูนัดหมายและผลนิเทศ';
    $('teacherSupervisionScope').textContent = scheduling()
      ? 'รายการนี้แสดงนักศึกษาตามการมอบหมายอาจารย์นิเทศ ไม่ใช่ตามการเป็นที่ปรึกษาโครงการ จัดการได้เฉพาะนัดของตนในขอบเขตปัจจุบัน'
      : results() && resultScope === 'supervisor'
        ? 'แสดงนักศึกษาที่คุณได้รับมอบหมายให้เป็นอาจารย์นิเทศ เปิดผลได้เฉพาะนัดของตน'
        : 'แสดงนักศึกษาที่คุณเป็นที่ปรึกษาโครงการตามสิทธิ์การดูข้อมูลเดิม';
  }
  function popupMessage(text, error = false) {
    const node = $('teacherStudentDetailMessage'); node.textContent = text; node.setAttribute('role', error ? 'alert' : 'status');
  }
  function popupFacts(entries) {
    const list = element(document, 'dl', '');
    for (const [label, value] of entries) list.append(element(document, 'dt', label), element(document, 'dd', value || 'ไม่ระบุ'));
    $('teacherStudentDetailBody').append(list);
  }
  function clearWorkspaceSession() {
    ++viewEpoch; pendingViewRefresh = workflowSelection = null;
    closeEditorDialog?.(); closeEditorDialog = null;
    studentModal.close(); popupVersion++; popupController?.abort(); target.clearInterval(popupTimer);
    popupId = popupData = popupOpener = null;
    $('teacherStudentDetailBody').replaceChildren(); $('teacherStudentDetailHeading').textContent = 'รายละเอียดนักศึกษา'; $('teacherStudentDetailCode').textContent = '';
    clearDetail(); studentCards.clear(); rows = []; container.replaceChildren(); $('supervisionStudentSelect').replaceChildren();
    editorBaseline = null; offset = 0; next = false; pageNumber.textContent = '';
    controls();
  }
  function popupSession() {
    const token = storage.getItem('teacherToken');
    if (token === workspaceToken) return true;
    workspaceToken = token;
    clearWorkspaceSession();
    say('เซสชันเปลี่ยนแล้ว กรุณาโหลดหน้าใหม่ก่อนเปิดข้อมูลนักศึกษา', 'error'); controls(); return false;
  }
  async function openStudentPopup(row, opener) {
    if (busy || modal || !row || !storage.getItem('teacherToken') || document.body.dataset.teacherView !== 'teacherStudents'
      || (!studentModal.isOpen && document.body.classList.contains('has-app-modal'))) return;
    popupController?.abort(); popupId = row.id; popupData = null; popupOpener = opener || popupOpener;
    if ([...$('supervisionStudentSelect').options].some(option => option.value === row.id)) $('supervisionStudentSelect').value = row.id;
    const ticket = ++popupVersion, token = storage.getItem('teacherToken');
    popupController = new AbortController(); popupLoading = true;
    $('teacherStudentDetailHeading').textContent = `${row.first_name || ''} ${row.last_name || ''}`.trim(); $('teacherStudentDetailCode').textContent = `รหัสนักศึกษา ${row.student_id}`;
    $('teacherStudentDetailBody').replaceChildren(); $('teacherStudentDetailScroll').scrollTop = 0;
    popupMessage('กำลังโหลดรายละเอียดนักศึกษา...'); studentModal.open(); target.clearInterval(popupTimer); popupTimer = target.setInterval(popupSession, 1000);
    for (const [id, card] of studentCards) card.root.classList.toggle('is-selected', id === popupId);
    controls();
    try {
      const result = await services.getSupervisionStudent(row.id, { signal: popupController.signal, scope: 'advisor' });
      if (ticket !== popupVersion || !studentModal.isOpen || popupId !== row.id || !popupSession() || storage.getItem('teacherToken') !== token) return;
      if (result.student?.id !== row.id || !Array.isArray(result.requests)) throw Error('ข้อมูลนักศึกษาไม่ตรงกับรายการที่เลือก กรุณาลองใหม่');
      popupData = result;
      const placement = result.requests.find(request => request.id === row.academicRequestId);
      const mentor = result.mentor, verified = mentor?.status === 'verified' && mentor.verified_at;
      $('teacherStudentDetailHeading').textContent = result.student.name; $('teacherStudentDetailCode').textContent = `รหัสนักศึกษา ${result.student.code}`;
      popupFacts([['สาขาวิชา', result.student.major || row.major], ['ปีการศึกษา / ภาคเรียน', academicPeriodText({ academicPeriod: placement?.academicPeriod || null })],
        ['หัวข้อโครงการ', result.student.topic], ['สถานประกอบการ', placement?.company_name || result.requests.map(request => request.company_name).filter(Boolean).join(' / ')],
        ['พี่เลี้ยง', mentor ? `${mentor.first_name} ${mentor.last_name}` : 'ยังไม่มีข้อมูลพี่เลี้ยง'], ['ตำแหน่งพี่เลี้ยง', mentor?.position], ['อีเมลพี่เลี้ยง', mentor?.email],
        ['การยืนยันพี่เลี้ยง', verified ? 'ยืนยันข้อมูลแล้ว' : mentor ? 'ยังไม่ยืนยันข้อมูล' : 'ยังไม่มีข้อมูลพี่เลี้ยง']]);
      popupMessage('รายละเอียดนักศึกษาในความดูแล');
      const workLocation = document.createElement('section'); $('teacherStudentDetailBody').append(workLocation);
      if (placement) renderWorkLocation(workLocation, placement.work_location);
      else for (const request of result.requests) { const section = document.createElement('section'), title = document.createElement('h3'), body = document.createElement('div'); title.textContent = `สถานที่ปฏิบัติงาน · ${request.company_name}`; section.append(title, body); workLocation.append(section); renderWorkLocation(body, request.work_location); }
      const selectedCard = studentCards.get(row.id);
      if (selectedCard?.mentor) selectedCard.mentor.textContent = mentorText(result);
      if (selectedCard?.company) selectedCard.company.textContent = placement?.company_name || result.requests.map(request => request.company_name).filter(Boolean).join(' / ') || 'ยังไม่มีสถานประกอบการที่ยืนยันได้';
    } catch (err) {
      if (ticket !== popupVersion || !studentModal.isOpen || !popupSession() || storage.getItem('teacherToken') !== token) return;
      popupData = null;
      if (sessionFailure(err)) error(err);
      popupMessage(sessionFailure(err) ? 'เซสชันหมดอายุหรือไม่มีสิทธิ์ใช้บัญชี กรุณาเข้าสู่ระบบใหม่'
        : [403, 404].includes(err.status) ? 'ไม่พบนักศึกษาในความดูแลหรือสิทธิ์เข้าถึงเปลี่ยนแล้ว' : 'โหลดรายละเอียดไม่สำเร็จ กรุณาลองใหม่', true);
    } finally { if (ticket === popupVersion) { popupLoading = false; controls(); } }
  }
  $('teacherStudentDetailClose').addEventListener('click', () => studentModal.close());
  $('teacherStudentDetailCloseBottom').addEventListener('click', () => studentModal.close());
  function openWorkflow(view) {
    if (popupLoading || !popupData || busy || modal || !popupSession()) return;
    if (view === 'supervisionScheduling' && popupData.can_manage_appointments !== true) return;
    workflowSelection = { view, id: popupId };
    studentModal.close();
    target.location.hash = `#${view}`;
  }
  $('teacherStudentGoScheduling').addEventListener('click', () => openWorkflow('supervisionScheduling'));
  $('teacherStudentGoResults').addEventListener('click', () => openWorkflow('supervisionResults'));
  target.addEventListener('storage', popupSession); target.addEventListener('focus', popupSession);
  target.addEventListener('hashchange', () => { if (target.location.hash !== '#teacherStudents') studentModal.close(); });
  target.addEventListener('pagehide', () => {
    if (scheduling() || results()) clearWorkspaceSession();
    else { studentModal.close(); popupVersion++; popupController?.abort(); target.clearInterval(popupTimer); }
  });
  target.addEventListener('pageshow', event => {
    if (!event.persisted || (!scheduling() && !results()) || !popupSession() || !workspaceToken) return;
    pendingViewRefresh = { epoch: viewEpoch, token: workspaceToken };
    void flushViewRefresh();
  });
  document.addEventListener('teacher:check-supervision-draft', event => {
    if ((!scheduling() && !results()) || !popupSession() || !workspaceToken) return;
    if (event.detail) {
      event.detail.resultDraft = hasResultDraft();
      event.detail.busy = resultBusy();
    }
    if (hasDraft() || hasResultDraft() || resultBusy()) event.preventDefault();
  });
  document.addEventListener('teacher:coop-session-invalid', () => {
    if (scheduling() || results()) popupSession();
  });
  function controls() {
    const disabled = busy || modal || studentModal.isOpen || !storage.getItem("teacherToken");
    searchToolbar.setBusy(disabled);
    listView.setBusy(disabled);
    $("supervisionStudentSelect").disabled = disabled;
    resultScopeSelect.disabled = disabled;
    reloadDetail.disabled = disabled || !canSchedule();
    compareAppointment.disabled = disabled || !canSchedule();
    for (const id of ["supervisionSave", "supervisionNew", "supervisionFieldset"]) $(id).disabled = disabled || !canSchedule();
    if (appointmentConflict) $('supervisionSave').disabled = true;
    $("supervisionPrevious").disabled = disabled || offset === 0; $("supervisionNext").disabled = disabled || !next;
    container.querySelectorAll("button").forEach(b => { b.disabled = disabled; });
    container.setAttribute('aria-busy', String(busy));
    $('teacherStudentDetailDialog').setAttribute('aria-busy', String(popupLoading));
    for (const id of ['teacherStudentGoScheduling', 'teacherStudentGoResults']) { $(id).hidden = !popupData; $(id).disabled = popupLoading || busy || modal || !storage.getItem('teacherToken'); }
    $('teacherStudentGoScheduling').hidden = popupData?.can_manage_appointments !== true;
  }
  function clearDetail() {
    ++sequence; clearResults(); current = null; studentId = null;
    for (const id of ['supervisionStudentName', 'supervisionMentorInfo', 'supervisionPlacementInfo', 'supervisionAppointments', 'supervisionHistory']) $(id).replaceChildren();
    if ($('teacherNoAppointments')) $('teacherNoAppointments').hidden = true;
    $('supervisionVisitSummary').hidden = $('supervisionReadiness').hidden = true;
    $('supervisionVisitSummary').replaceChildren();
    $('supervisionReadiness').textContent = '';
    $('supervisionStudentSelect').value = '';
    edit(); inlineVisibility();
  }
  function error(err) {
    say(err.message, "error");
    if (sessionFailure(err)) { storage.removeItem("teacherToken"); clearDetail(); studentCards.clear(); rows = []; container.replaceChildren(); $("supervisionStudentSelect").replaceChildren(); }
  }
  function edit(row = null, visit = row?.visit_number || 1) {
    $("supervisionForm").reset(); $("supervisionMentorChecked").checked = false;
    editorVisit = String(visit); $("supervisionVisit").value = editorVisit; $("supervisionVisit").disabled = !!row;
    $("supervisionVersion").value = row ? String(row.version) : "";
    $("supervisionReasonGroup").hidden = !row; $("supervisionReason").required = !!row;
    if (row) {
      const date = bangkokInputs(row.scheduled_at); $("supervisionDate").value = date.date; $("supervisionTime").value = date.time; $("supervisionNotes").value = row.notes;
      if (row.snapshot.is_substitute) { $("supervisionSubstitute").checked = true; for (const key of ["email", "first_name", "last_name", "position", "reason"]) $(`substitute_${key}`).value = row.snapshot.attending_mentor[key]; }
    }
    appointmentConflict = null;
    compareAppointment.hidden = reloadDetail.hidden = appointmentReadback.hidden = true;
    reloadDetail.textContent = 'ตรวจสอบข้อมูลนัดล่าสุด'; appointmentReadback.replaceChildren();
    substitute(); editorBaseline = editorState(); controls();
  }
  function changeEditor(action, { opener = document.activeElement, resultOnly = false, appointmentOnly = false } = {}) {
    if (busy || modal || !popupSession() || !workspaceToken) return;
    if (resultBusy()) { toast('กรุณารอให้การดำเนินการกับผลนิเทศเสร็จก่อนเปลี่ยนรายการ', 'warning'); return; }
    const resultDraft = !appointmentOnly && hasResultDraft(), appointmentDraft = !resultOnly && hasDraft();
    if (!resultDraft && !appointmentDraft) return action();
    const selected = studentId, epoch = viewEpoch, session = storage.getItem('teacherToken');
    let discard = false;
    modal = true; controls();
    const draftType = resultDraft && appointmentDraft ? 'ร่างนัดและผลนิเทศ' : resultDraft ? 'ร่างผลนิเทศ' : 'ร่างนัดนิเทศ';
    closeEditorDialog = confirm({ title: `ทิ้ง${draftType}?`, message: 'ข้อมูลที่ยังไม่ได้บันทึกจะไม่ถูกย้ายไปยังรายการอื่น', confirmLabel: 'ทิ้งร่างและดำเนินการต่อ',
      cancelLabel: 'อยู่รายการเดิม', className: 'week6-scheduling-confirm',
      returnFocus: () => !discard && storage.getItem('teacherToken') === session ? opener : null,
      fallbackFocus: () => !discard && storage.getItem('teacherToken') === session ? editorFocusFallback() : null,
      onConfirm: () => { discard = true; }, onClose: () => {
        closeEditorDialog = null; modal = false; controls();
        if (discard && !busy && !resultBusy() && studentId === selected && viewEpoch === epoch && storage.getItem('teacherToken') === session) {
          if (resultDraft) resultWidgets.forEach(widget => widget.close?.());
          void action();
        } else void flushViewRefresh();
      } });
  }
  function substitute() {
    const enabled = $("supervisionSubstitute").checked; $("supervisionSubstituteFields").hidden = !enabled;
    for (const key of ["email", "first_name", "last_name", "position", "reason"]) { $(`substitute_${key}`).required = enabled; $(`substitute_${key}`).disabled = !enabled; }
  }
  async function detail(id) {
    if (busy || !storage.getItem("teacherToken")) return false;
    clearDetail(); busy = true;
    const ticket = ++sequence, token = storage.getItem('teacherToken'), readScope = scope();
    studentId = id; controls(); say("กำลังโหลดข้อมูลนัดหมาย...");
    try {
      const result = await services.getSupervisionStudent(id, { scope: readScope }); if (ticket !== sequence || storage.getItem('teacherToken') !== token) return false;
      if (result.student?.id !== id) throw Error('ข้อมูลนักศึกษาไม่ตรงกับรายการที่เลือก กรุณาโหลดใหม่');
      current = result; $("supervisionStudentName").textContent = `${result.student.name} · ${result.student.code}`;
      if (scheduling()) $('supervisionStudentName').tabIndex = -1;
      selectCurrentStudent();
      for (const [key, card] of studentCards) card.root.classList.toggle("is-selected", key === id);
      const selectedCard = studentCards.get(id);
      if (selectedCard) selectedCard.company.textContent = result.requests.length === 1 ? result.requests[0].company_name : "ยังไม่มีสถานประกอบการที่ยืนยันได้เพียงรายการเดียว";
      if (selectedCard?.mentor) selectedCard.mentor.textContent = mentorText(result);
      const mentor = result.mentor;
      $("supervisionMentorInfo").textContent = mentor ? `พี่เลี้ยงเดิม: ${mentor.first_name} ${mentor.last_name} · ${mentor.position} · ${mentor.email} · ${mentor.status === "verified" && mentor.verified_at ? "ยืนยันข้อมูลแล้ว" : "ยังไม่ยืนยันข้อมูล"}` : "ยังไม่มีข้อมูลพี่เลี้ยง";
      $("supervisionPlacementInfo").textContent = result.requests.length === 1 ? `${result.requests[0].company_name} · ช่วงฝึกงาน ${result.requests[0].work_start_date || "-"} – ${result.requests[0].work_end_date || "-"}` : "ต้องมีคำร้องที่อนุมัติเพียงรายการเดียวก่อนสร้างนัด";
      $("supervisionAppointments").replaceChildren();
      for (const request of result.requests) {
        const section = document.createElement('section'), heading = document.createElement('h3'), body = document.createElement('div');
        heading.textContent = `สถานที่ปฏิบัติงาน · ${request.company_name} · ${request.work_start_date || 'ไม่ระบุ'} – ${request.work_end_date || 'ไม่ระบุ'}`;
        section.append(heading, body); renderWorkLocation(body, request.work_location); $('supervisionAppointments').append(section);
      }
      if ($("teacherNoAppointments")) $("teacherNoAppointments").hidden = scheduling() || result.appointments.length > 0;
      if (scheduling()) {
        const summary = $('supervisionVisitSummary');
        for (const visit of [1, 2]) {
          const row = result.appointments.find(item => item.visit_number === visit);
          summary.append(element(document, 'li', `ครั้งที่ ${visit} · ${row ? appointmentStatus[row.status] || row.status : 'ยังไม่ได้นัดหมาย'}`));
        }
        summary.hidden = false;
        const readiness = $('supervisionReadiness');
        const mentorReady = mentor?.status === 'verified' && mentor.verified_at;
        const [request] = result.requests;
        const placementReady = result.requests.length === 1 && request.company_name?.trim() && request.work_start_date && request.work_end_date;
        readiness.textContent = !canSchedule() ? 'เปิดดูข้อมูลได้ แต่ไม่มีสิทธิ์จัดการนัดในขอบเขตปัจจุบัน'
          : [!mentorReady && 'พี่เลี้ยงหลักต้องยืนยันข้อมูลก่อน',
            !placementReady ? 'ต้องมีคำร้องที่อนุมัติเพียงรายการเดียว พร้อมบริษัทและช่วงปฏิบัติงาน' : 'เลือกวันในช่วงปฏิบัติงานที่แสดงด้านบน ระบุเวลาไทยและเลือกเวลาที่ยังมาไม่ถึง',
            mentorReady && 'ตรวจสอบข้อมูลพี่เลี้ยงและทำเครื่องหมายก่อนบันทึก'].filter(Boolean).join(' · ');
        readiness.hidden = false;
      }
      for (const row of result.appointments) {
        const card = element(document, "article", "", "supervision-card"), body = document.createElement("div");
        renderAppointment(body, row, { layout: scheduling() ? 'scheduling' : undefined }); card.append(body);
        if (canSchedule() && row.owned_by_current_supervisor !== true) {
          card.append(element(document, 'p', 'นัดนี้เป็นของอาจารย์คนอื่น ดูประวัติได้ แต่ไม่สามารถแก้ไขหรือส่งลิงก์ใหม่'));
        } else if (canSchedule() && new Date(row.scheduled_at) > new Date()) {
          const actions = element(document, "div", "", "supervision-actions supervision-appointment-actions");
          if (result.requests.length === 1 && result.requests[0].id === row.request_id) {
            const button = element(document, "button", "แก้ไข / เลื่อนนัด", "teacher-button"); button.type = "button"; button.addEventListener("click", () => { if (!busy && !modal && canSchedule()) changeEditor(() => edit(row)); }); actions.append(button);
          }
          if (row.status === "pending_confirmation" && result.requests.some(request => request.id === row.request_id)) { const resend = element(document, "button", "ส่งลิงก์ยืนยันใหม่", "teacher-button"); resend.type = "button"; resend.addEventListener("click", () => sendAgain(row, resend)); actions.append(resend); }
          card.append(actions);
        }
        $("supervisionAppointments").append(card);
        const showResult = (results() && readScope === 'advisor') ||
          ((scheduling() || results()) && readScope === 'supervisor' && row.owned_by_current_supervisor === true);
        if (resultMount && showResult) {
          const epoch = viewEpoch;
          const widget = resultMount({ document, container: card, appointment: row, studentId: id, services, confirm, toast, loading, onAuthError: error,
            isSessionLive: () => token === storage.getItem('teacherToken') && epoch === viewEpoch && studentId === id,
            onOpen: (load, opener) => changeEditor(() => {
              resultWidgets.forEach(other => { if (other !== widget) other.close?.(); });
              return load();
            }, { opener, resultOnly: true }),
            onRefreshAppointment: opener => changeEditor(async () => {
              const loaded = await detail(id);
              if (token !== storage.getItem('teacherToken') || epoch !== viewEpoch) return;
              const sameAppointment = loaded && resultWidgets.find(other => other.appointmentId === row.id);
              if (sameAppointment) sameAppointment.focusOpen();
              else editorFocusFallback()?.focus();
            }, { opener }) });
          resultWidgets.push(widget);
        }
      }
      renderAppointmentHistory($("supervisionHistory"), result.history); edit(); inlineVisibility(); say("โหลดข้อมูลนักศึกษาแล้ว เลือกงานนัดหมายหรือผลนิเทศจากเมนูเพื่อดำเนินการต่อ"); return true;
    } catch (err) { if (ticket !== sequence || storage.getItem('teacherToken') !== token) return false; error(err); return false; }
    finally { busy = false; controls(); void flushViewRefresh(); }
  }
  async function refresh({ preserveDetail = false } = {}) {
    if (busy || modal || !storage.getItem("teacherToken")) return;
    let keepDetail = preserveDetail && !!current;
    searchToolbar.loading();
    searchToolbar.setLoading(true);
    if (!keepDetail) clearDetail();
    studentCards.clear(); rows = []; busy = true; const ticket = ++sequence, token = storage.getItem('teacherToken'); container.replaceChildren(); controls(); say("กำลังโหลดนักศึกษาในความดูแล...");
    presentation.setState("loading");
    try {
      const query = { ...searchToolbar.query(), sort: listView.sort, page_size: listView.pageSize, scope: scope() };
      let result = await services.listSupervisionStudents(offset, query);
      if (ticket !== sequence || storage.getItem('teacherToken') !== token) return;
      if (!result.students.length && offset) { offset = 0; result = await services.listSupervisionStudents(offset, query); }
      if (ticket !== sequence || storage.getItem('teacherToken') !== token) return;
      if (!storage.getItem("teacherToken")) { presentation.setState("error", { retry: false }); return; }
      if (!Array.isArray(result.students) || !Number.isInteger(result.total) || new Set(result.students.map(row => row.id)).size !== result.students.length) throw Error('ข้อมูลรายการนักศึกษาไม่ถูกต้อง กรุณาโหลดใหม่');
      if (keepDetail && query.scope === 'supervisor' && !result.students.some(row => row.id === studentId)) {
        // Filtering/paging can also hide the selected row. Recheck access before keeping its draft.
        try { await services.getSupervisionStudent(studentId, { scope: query.scope }); }
        catch (err) {
          if (ticket !== sequence || storage.getItem('teacherToken') !== token) return;
          if (!(err.status === 404 && err.data?.code === 'STUDENT_NOT_FOUND')) throw err;
          clearDetail(); keepDetail = false;
        }
        if (keepDetail && (ticket !== sequence || storage.getItem('teacherToken') !== token)) return;
      }
      next = offset + result.students.length < result.total; const select = $("supervisionStudentSelect"); select.replaceChildren();
      rows = result.students;
      pageNumber.textContent = rows.length ? `หน้า ${offset / listView.pageSize + 1}` : '';
      const blank = element(document, "option", "เลือกนักศึกษาในความดูแล"); blank.value = ""; select.append(blank);
      for (const row of rows) {
        const studentName = `${row.first_name} ${row.last_name}`;
        const option = element(document, "option", `${studentName} · ${row.student_id}`); option.value = row.id; select.append(option);
      }
      renderStudents();
      if (keepDetail) selectCurrentStudent();
      const studentView = document.body.dataset.teacherView === 'teacherStudents';
      if (studentView && [...select.options].some(option => option.value === popupId)) select.value = popupId;
      say(result.students.length ? studentView ? 'เลือกนักศึกษาเพื่อเปิดรายละเอียดในหน้าต่าง' : scheduling() ? 'เลือกนักศึกษาเพื่อนัดนิเทศครั้งที่ 1 หรือ 2' : 'เลือกนักศึกษาเพื่อดูผลนิเทศ' : scheduling() ? 'ยังไม่มีนักศึกษาที่คุณได้รับมอบหมายให้เป็นอาจารย์นิเทศ' : 'ยังไม่มีนักศึกษาในความดูแล');
      searchToolbar.update(result);
      presentation.setState("ready", { count: result.students.length, filtered: searchToolbar.active(), pageable: offset > 0 || next });
    } catch (err) { if (ticket !== sequence || storage.getItem('teacherToken') !== token) return; error(err); presentation.setState("error", { retry: !!storage.getItem("teacherToken") }); } finally { busy = false; searchToolbar.setLoading(false); controls(); void flushViewRefresh(); }
  }
  function selectCurrentStudent() {
    const select = $('supervisionStudentSelect');
    if (![...select.options].some(option => option.value === studentId)) {
      const selected = element(document, 'option', `${current.student.name} · ${current.student.code}`); selected.value = studentId; select.append(selected);
    }
    select.value = studentId;
  }
  function mentorText(context) {
    if (!context) return 'เปิดรายละเอียดเพื่อดูพี่เลี้ยง';
    const mentor = context.mentor;
    return mentor ? `${mentor.first_name} ${mentor.last_name} · ${mentor.status === 'verified' && mentor.verified_at ? 'ยืนยันข้อมูลแล้ว' : 'ยังไม่ยืนยันข้อมูล'}` : 'ยังไม่มีข้อมูลพี่เลี้ยง';
  }
  function renderStudents() {
    container.replaceChildren(); studentCards.clear();
    const statuses = { pending: 'รอดำเนินการ', searching: 'กำลังหาสถานประกอบการ', placed: 'มีสถานประกอบการแล้ว', in_progress: 'กำลังปฏิบัติงาน', completed: 'เสร็จสิ้น' };
    const studentView = document.body.dataset.teacherView === 'teacherStudents';
    const tableMode = studentView && listView.view === 'table'; container.classList.toggle('teacher-table-mode', tableMode);
    const table = tableMode && rows.length ? createTeacherTable(document, container, 'นักศึกษาในความดูแล', ['นักศึกษา', 'สาขาวิชา', 'ปีการศึกษา / ภาคเรียน', 'สถานประกอบการ', 'พี่เลี้ยง / สถานะยืนยัน', 'สถานะนักศึกษา', 'จัดการ']) : null;
    for (const row of rows) {
      const studentName = `${row.first_name} ${row.last_name}`, selected = row.id === (studentView ? popupId || studentId : studentId);
      const context = studentView && popupData?.student?.id === row.id ? popupData : current?.student?.id === row.id ? current : null;
      const company = element(document, 'p', context ? context.requests.length === 1 ? context.requests[0].company_name : 'ยังไม่มีสถานประกอบการที่ยืนยันได้เพียงรายการเดียว' : 'เปิดรายละเอียดเพื่อดูสถานประกอบการ', 'teacher-student-company');
      const mentor = element(document, 'span', mentorText(context));
      const open = element(document, 'button', 'ดูรายละเอียด', 'teacher-button'); open.type = 'button';
      open.dataset.studentOpenId = row.id;
      open.setAttribute('aria-label', `ดูรายละเอียด ${studentName} รหัส ${row.student_id}`);
      open.addEventListener('click', async () => {
        if (busy || modal) return;
        if (document.body.dataset.teacherView === 'teacherStudents') { openStudentPopup(row, open); return; }
        // Both representations enter the existing detail. Do not reload a
        // selected student and destroy mounted schedule/result drafts.
        const focusDetail = () => {
          $('supervisionStudentName').setAttribute('tabindex', '-1'); $('supervisionStudentName').focus({ preventScroll: true });
          $('supervisionDetail').scrollIntoView?.({ block: 'start', behavior: target.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        };
        if (studentId === row.id && current) focusDetail();
        else changeEditor(async () => { if (await detail(row.id)) focusDetail(); }, { opener: open });
      });
      let root;
      if (table) {
        root = appendTeacherTableRow(document, table, [studentIdentity(document, studentName, row.student_id), row.major,
          academicPeriodText(row), company, mentor, teacherStatusBadge(document, statuses[row.status] || 'ไม่ระบุสถานะ', row.status, 'teacher-neutral-badge'), open]);
      } else {
        root = element(document, 'article', '', 'teacher-student-card');
        const identity = element(document, 'div', '', 'teacher-student-identity');
        identity.append(element(document, 'span', (row.first_name || 'น').slice(0, 1), 'teacher-student-avatar'), element(document, 'h3', studentName));
        root.append(identity, element(document, 'p', `รหัสนักศึกษา ${row.student_id}`, 'teacher-student-code'));
        if (studentView) root.append(element(document, 'p', `สาขา ${row.major || 'ไม่ระบุ'} · ${academicPeriodText(row)}`, 'teacher-student-code'));
        root.append(element(document, 'span', scope() === 'supervisor' ? 'อาจารย์นิเทศ' : 'ที่ปรึกษาโครงการ', 'teacher-neutral-badge'), teacherStatusBadge(document, statuses[row.status] || 'ไม่ระบุสถานะ', row.status, 'teacher-neutral-badge'), company, open); container.append(root);
        if (studentView) { root.dataset.studentPopup = row.id; root.addEventListener('click', event => { if (!event.target.closest('button,a,input,select,textarea')) openStudentPopup(row, open); }); }
      }
      root.classList.toggle('is-selected', selected); studentCards.set(row.id, { root, company, mentor });
    }
    controls();
  }
  function mutation(title, message, operation, button, loadingLabel, draftTarget) {
    if (busy || modal || studentModal.isOpen || !canSchedule() || !storage.getItem("teacherToken")) return;
    // Successful scheduling actions can replace the same student's result widgets too.
    if (hasResultDraft() || resultBusy()) {
      changeEditor(() => mutation(title, message, operation, button, loadingLabel, draftTarget), { opener: button, resultOnly: true });
      return;
    }
    modal = true; controls(); const selected = studentId, epoch = viewEpoch, token = storage.getItem('teacherToken');
    const sameContext = () => viewEpoch === epoch && scheduling() && storage.getItem('teacherToken') === token;
    closeEditorDialog = confirm({ title, message, confirmLabel: "ยืนยัน", className: 'week6-scheduling-confirm', returnFocus: button, fallbackFocus: editorFocusFallback,
      onClose: () => { closeEditorDialog = null; modal = false; controls(); void flushViewRefresh(); }, onConfirm: async () => {
      if (busy || selected !== studentId || !sameContext() || !canSchedule()) return;
      busy = true; controls(); loading(button, true, loadingLabel);
      let result;
      try { result = await operation(selected); } catch (err) {
        if (!sameContext()) return;
        if ([403, 404].includes(err.status) && ['STUDENT_NOT_FOUND', 'COOP_REQUIRED'].includes(errorCode(err))) {
          clearDetail();
          pendingViewRefresh = { epoch, token };
        } else if (err.status === 409 || ['APPOINTMENT_NOT_FOUND', 'APPOINTMENT_SCOPE_CHANGED'].includes(errorCode(err))) {
          reloadDetail.hidden = false;
          if (draftTarget && err.status === 409) {
            appointmentConflict = draftTarget;
            compareAppointment.hidden = false;
            reloadDetail.textContent = 'ทิ้งร่างและโหลดนัดล่าสุด';
          }
        }
        error(err); toast(err.message, 'error');
        return; // Keep the draft on a failed save unless the scope was lost.
      }
      finally { busy = false; loading(button, false); }
      if (sameContext()) {
        // Resend does not change the appointment revision; do not reset a separate edit draft.
        const reloaded = !result.appointment && hasDraft() ? true : await detail(selected);
        if (!sameContext()) return;
        const text = `${result.appointment ? "บันทึกนัดแล้ว" : "ดำเนินการส่งลิงก์แล้ว"}${result.email_sent ? " ส่งอีเมลแล้ว" : " แต่ส่งอีเมลไม่สำเร็จ กรุณาส่งลิงก์ใหม่"}${!reloaded ? " และโหลดข้อมูลล่าสุดไม่สำเร็จ กรุณาเปิดรายละเอียดอีกครั้ง" : ""}`;
        say(text, !result.email_sent || !reloaded ? "error" : "success"); toast(text, !result.email_sent || !reloaded ? "error" : "success");
      }
      controls();
    } });
  }
  function sendAgain(row, button) {
    const recipient = row.snapshot.attending_mentor.email;
    mutation(`ส่งลิงก์ยืนยันใหม่ · ครั้งที่ ${row.visit_number}`, `ส่งไปยังผู้เข้าร่วมที่ ${recipient} ลิงก์เดิมของนัดนี้จะใช้ไม่ได้`,
      id => services.resendSupervisionLink(id, row.id, row.version), button, 'กำลังส่งลิงก์...');
  }
  $("supervisionForm").addEventListener("submit", event => {
    event.preventDefault(); if (!canSchedule() || busy || modal || appointmentConflict || !$("supervisionForm").reportValidity()) return;
    if (!current.mentor?.verified_at || current.mentor.status !== "verified" || !$("supervisionMentorChecked").checked) { say("กรุณาตรวจสอบข้อมูลพี่เลี้ยงที่ยืนยันแล้วก่อนนัดหมาย", "error"); return; }
    if (current.requests.length !== 1) { say("ต้องมีคำร้องที่อนุมัติเพียงรายการเดียวก่อนบันทึกนัด", "error"); return; }
    const version = $("supervisionVersion").value, body = { date: $("supervisionDate").value, time: $("supervisionTime").value, notes: $("supervisionNotes").value, request_id: current.requests[0].id, mentor_verified_at: current.mentor.verified_at };
    if (version) { body.version = Number(version); body.reason = $("supervisionReason").value; }
    if ($("supervisionSubstitute").checked) body.substitute = Object.fromEntries(["email", "first_name", "last_name", "position", "reason"].map(key => [key, $(`substitute_${key}`).value]));
    const visit = Number(editorVisit);
    mutation(version ? "แก้ไข / เลื่อนนัดนิเทศ" : "สร้างนัดนิเทศ", "นัดฉบับนี้จะรอพี่เลี้ยงยืนยันข้อมูลและนัดหมาย ผ่านลิงก์ที่ส่งไปยังอีเมลของผู้เข้าร่วม", id => services.saveSupervision(id, visit, body, !!version), $("supervisionSave"), 'กำลังบันทึก...', { visit, requestId: body.request_id });
  });
  $('supervisionVisit').addEventListener('change', event => {
    const select = event.currentTarget, nextVisit = select.value;
    select.value = editorVisit;
    if (select.disabled || !canSchedule() || !['1', '2'].includes(nextVisit) || nextVisit === editorVisit) return;
    changeEditor(() => { edit(null, Number(nextVisit)); select.focus(); }, { opener: select, appointmentOnly: true });
  });
  $("supervisionSubstitute").addEventListener("change", substitute);
  $("supervisionNew").addEventListener("click", () => { if (!busy && !modal && canSchedule()) changeEditor(() => edit()); });
  reloadDetail.addEventListener('click', () => { if (!busy && !modal && canSchedule()) changeEditor(() => detail(studentId)); });
  compareAppointment.addEventListener('click', async () => {
    const conflict = appointmentConflict, selected = studentId, epoch = viewEpoch, token = storage.getItem('teacherToken');
    if (!conflict || !token || busy || modal || resultBusy() || !canSchedule()) return;
    const live = () => viewEpoch === epoch && studentId === selected && storage.getItem('teacherToken') === token && appointmentConflict === conflict;
    busy = true; controls(); appointmentReadback.hidden = false;
    const status = element(document, 'p', 'กำลังโหลดข้อมูลนัดล่าสุด…'); status.setAttribute('role', 'status');
    appointmentReadback.replaceChildren(status);
    try {
      const data = await services.getSupervisionStudent(selected, { scope: 'supervisor' });
      if (!live()) return;
      if (data.student?.id !== selected) throw Error('ข้อมูลนักศึกษาไม่ตรงกับรายการที่เลือก');
      const latest = data.appointments.find(row => row.request_id === conflict.requestId && row.visit_number === conflict.visit);
      status.textContent = latest ? 'ข้อมูลที่บันทึกในระบบ · ร่างเดิมยังอยู่ในฟอร์ม' : 'ไม่พบนัดล่าสุดในคำร้องและครั้งนิเทศเดิม · ร่างเดิมยังอยู่ในฟอร์ม';
      if (latest) {
        const card = element(document, 'article', '', 'supervision-card');
        renderAppointment(card, latest, { layout: 'scheduling' });
        appointmentReadback.append(card);
      }
    } catch (err) {
      if (!live()) return;
      if (sessionFailure(err)) error(err);
      else status.textContent = 'โหลดข้อมูลนัดล่าสุดไม่สำเร็จ ร่างยังอยู่ กรุณาลองอ่านอีกครั้ง';
    } finally {
      busy = false; controls(); void flushViewRefresh();
    }
  });
  const supervisionViews = ["teacherStudents", "supervisionScheduling", "supervisionResults"];
  let previousView = currentView();
  async function flushViewRefresh() {
    if (busy || modal || !pendingViewRefresh) return;
    const pending = pendingViewRefresh; pendingViewRefresh = null;
    if (!pending.token || pending.token !== storage.getItem('teacherToken')) return;
    await refresh({ preserveDetail: pending.preserveDetail });
    if (pending.id && pending.epoch === viewEpoch && pending.token === storage.getItem('teacherToken') && current?.student?.id !== pending.id) await detail(pending.id);
  }
  document.addEventListener("teacher:viewchange", event => {
    const view = event.detail.view;
    if (view === previousView) return;
    const scopeChanged = [previousView, view].some(value => value === 'supervisionScheduling' || value === 'supervisionResults');
    const entering = supervisionViews.includes(view);
    if (view === 'supervisionResults') {
      if (workflowSelection?.view === view) resultScope = 'advisor';
      else if (previousView === 'supervisionScheduling') resultScope = 'supervisor';
    }
    previousView = view;
    if (view !== 'teacherStudents') studentModal.close();
    const selected = workflowSelection?.view === view ? workflowSelection.id : scopeChanged && view !== 'teacherStudents' ? current?.student?.id : null;
    workflowSelection = null;
    if (scopeChanged) {
      popupId = null; popupData = null; $('teacherStudentDetailBody').replaceChildren();
      clearDetail(); rows = []; studentCards.clear(); container.replaceChildren(); $('supervisionStudentSelect').replaceChildren();
      offset = 0; next = false;
    }
    const epoch = ++viewEpoch;
    inlineVisibility();
    pendingViewRefresh = entering ? { epoch, id: selected, token: storage.getItem('teacherToken'), preserveDetail: !scopeChanged } : null;
    controls(); void flushViewRefresh();
  });
  $("supervisionStudentSelect").addEventListener("change", event => {
    if (document.body.dataset.teacherView === 'teacherStudents') { const row = rows.find(student => student.id === event.target.value); if (row) openStudentPopup(row, event.target); return; }
    const selected = event.target.value;
    if (selected === studentId && current) return;
    if (current && (hasDraft() || hasResultDraft() || resultBusy())) selectCurrentStudent();
    changeEditor(() => selected ? detail(selected) : clearDetail(), { opener: event.currentTarget });
  });
  resultScopeSelect.addEventListener('change', () => {
    const selectedScope = resultScopeSelect.value;
    resultScopeSelect.value = resultScope;
    if (!results() || selectedScope === resultScope || !['supervisor', 'advisor'].includes(selectedScope)) return;
    changeEditor(() => {
      resultScope = selectedScope; offset = 0; next = false; inlineVisibility();
      return refresh();
    }, { opener: resultScopeSelect });
  });
  $("supervisionPrevious").addEventListener("click", () => { if (!busy && !modal && offset) { offset = Math.max(0, offset - listView.pageSize); refresh({ preserveDetail: true }); } });
  $("supervisionNext").addEventListener("click", () => { if (!busy && !modal && next) { offset += listView.pageSize; refresh({ preserveDetail: true }); } });
  $('teacherLogout').addEventListener("click", clearWorkspaceSession);
  inlineVisibility(); const ready = refresh(); return { ready, refresh, detail };
}
if (typeof document !== "undefined") mountTeacherSupervision({ document, storage: roleSessionStorage });
