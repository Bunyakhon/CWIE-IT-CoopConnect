import { roleSessionStorage } from "../auth/roleAuthStorage.js";
import { getCurrentTeacher, getTeacherCoopRequests, getTeacherCoopRequest, decideTeacherCoopRequest, TEACHER_TOKEN_KEY } from "../api/teacherProjectAdvisor.api.js";
import { mountContentModal, showConfirmModal, showToast, setButtonLoading } from "../ui/feedback.js";
import { createTeacherListPresentation } from "./teacherListPresentation.js";
import { mountTeacherSearchToolbar } from './teacherSearchToolbar.js';
import { mountTeacherListView, academicPeriodText, studentIdentity, createTeacherTable, appendTeacherTableRow } from './teacherListView.js';
import { academicSummaryNode, mountAcademicCourses } from './coopAcademicCourses.js';
import '../styles/coop_academic.css';
import { teacherStatusBadge } from './teacherStatus.js';

const LABELS = {
  advisor_review: "รออาจารย์ที่ปรึกษาพิจารณา", department_head_review: "รอหัวหน้าภาควิชาพิจารณา",
  approved: "อนุมัติแล้ว", rejected: "ไม่ได้รับการอนุมัติ", cancelled: "ยกเลิกแล้ว",
  document_issued: "ออกเอกสารแล้ว", in_progress: "กำลังปฏิบัติงาน", submitted: "สถานะเดิม: ยื่นคำร้อง", staff_review: "สถานะเดิม: รอเจ้าหน้าที่",
};
const ROLES = { student: "นักศึกษา", teacher: "อาจารย์ที่ปรึกษาประจำชั้น", department_head: "หัวหน้าภาควิชา", department_staff: "เจ้าหน้าที่" };
const DECISIONS = { submit: "ยื่นคำร้อง", approve: "อนุมัติ", reject: "ไม่อนุมัติ", cancel: "ยกเลิก" };
const PAGE_SIZE = 25;

export function mountTeacherCoopRequests({ document, storage, location, role = "teacher", me = getCurrentTeacher, list = getTeacherCoopRequests, detail = getTeacherCoopRequest, decide = decideTeacherCoopRequest, previewBulk, approveBulk, onChanged, confirm = showConfirmModal, toast = showToast, loading = setButtonLoading }) {
  const isHead = role === "department_head", reviewStatus = isHead ? "department_head_review" : "advisor_review";
  const loginPath = "/login.html";
  const get = id => document.getElementById(id);
  const bulkButton = isHead ? get('headBulkApprove') : null, bulkScope = isHead ? get('headBulkScope') : null;
  let bulkPreview = null, bulkError = false;
  const container = get("teacherCoopList"), message = get("teacherCoopMessage"), detailPanel = get("teacherCoopDetail"), detailBody = get("teacherCoopDetailBody");
  const presentation = createTeacherListPresentation({ document, list: container, message, emptyTitle: isHead ? "ยังไม่มีคำร้องรอพิจารณา" : 'ยังไม่มีคำร้องสหกิจศึกษา', emptyDescription: isHead ? "เมื่อมีคำร้องในภาควิชาที่ผ่านขั้นอาจารย์ที่ปรึกษาแล้ว รายการจะแสดงที่นี่" : "เมื่อมีคำร้องจากนักศึกษาที่คุณเป็นอาจารย์ที่ปรึกษาประจำชั้น รายการจะแสดงที่นี่" });
  let authorized = false, fetching = false, submitting = false, modalOpen = false, detailLoading = false;
  let status = isHead ? reviewStatus : 'all', offset = 0, hasNext = false, rows = [], detailId = null, returnFocus = null;
  let detailVersion = 0, openerId = null;
  const rejectionDrafts = new Map();
  let listSequence = 0;
  let pendingTask = null;
  function openTask() {
    if (!pendingTask || !authorized || fetching || submitting || modalOpen || detailLoading || document.body.dataset.teacherView !== 'coopApprovals') return;
    const id = pendingTask; pendingTask = null; openDetail(id);
  }
  if (!isHead) document.addEventListener('teacher:task-open', event => {
    if (event.detail?.kind !== 'coop' || !/^[0-9a-f-]{36}$/i.test(event.detail.id || '')) return;
    pendingTask = event.detail.id;
    if (document.body.dataset.teacherView === 'coopApprovals') openTask();
  });
  const searchToolbar = mountTeacherSearchToolbar({ document, anchor: isHead ? null : get('teacherCoopStatus').parentElement,
    status: get('teacherCoopStatus'), placeholder: 'ชื่อ รหัสนักศึกษา บริษัท หรือตำแหน่งงาน', pageSize: () => isHead ? PAGE_SIZE : listView.pageSize,
    onApply: () => { status = get('teacherCoopStatus').value; offset = 0; refresh(); } });
  const listView = mountTeacherListView({ document, summary: searchToolbar.summary, menu: 'coopApprovals', label: 'คำร้องสหกิจศึกษา', onChange: render,
    onSort: () => { offset = 0; refresh(); }, onPageSize: isHead ? undefined : () => { offset = 0; refresh(); } });
  const detailActions = !isHead ? get("teacherCoopDetailActions") : null;
  const detailModal = !isHead ? mountContentModal({
    document, overlay: get("teacherCoopDetailOverlay"), panel: detailPanel,
    canClose: () => !submitting && !modalOpen,
    returnFocus: () => returnFocus?.isConnected ? returnFocus : [...container.querySelectorAll('[data-coop-detail-id]')].find(button => button.dataset.coopDetailId === openerId),
    fallbackFocus: () => get("coopApprovalHeading"),
    onClose: () => {
      detailVersion++; detailLoading = false; detailId = null; returnFocus = null; openerId = null;
      detailBody.replaceChildren(); detailActions.replaceChildren();
      get("teacherCoopDetailMessage").textContent = ""; controls();
    },
  }) : null;
  function say(text, type = "info") {
    message.textContent = text; message.dataset.type = type;
    message.setAttribute("role", type === "error" ? "alert" : "status");
  }
  function controls() {
    const busy = !authorized || !storage.getItem(TEACHER_TOKEN_KEY) || fetching || submitting || modalOpen || detailLoading;
    if (bulkButton) {
      bulkButton.hidden = bulkScope.hidden = status !== reviewStatus;
      bulkButton.disabled = busy || !bulkPreview?.count;
      bulkScope.textContent = bulkPreview ? `ภาควิชา ${bulkPreview.department} · ผ่านขั้นอาจารย์ที่ปรึกษา ${bulkPreview.count} คำร้อง (รวมทุกหน้า)`
        : bulkError ? 'ตรวจสอบจำนวนที่เข้าเงื่อนไขไม่สำเร็จ ยังพิจารณาเป็นรายคำร้องได้ตามสิทธิ์' : 'กำลังตรวจสอบจำนวนคำร้องในภาควิชา';
    }
    get("teacherCoopStatus").disabled = busy;
    searchToolbar.setBusy(busy);
    searchToolbar.setLoading(fetching);
    listView.setBusy(busy);
    get("teacherCoopPrevious").disabled = busy || offset === 0; get("teacherCoopNext").disabled = busy || !hasNext;
    for (const root of [container, detailBody, detailActions].filter(Boolean)) root.querySelectorAll("button").forEach(button => { button.disabled = busy; });
    get("teacherCoopCloseDetail").disabled = submitting || modalOpen || (isHead && detailLoading);
    if (!isHead) {
      get("teacherCoopCloseDetailBottom").disabled = submitting || modalOpen;
    }
    container.setAttribute("aria-busy", String(fetching || submitting));
    detailPanel.setAttribute("aria-busy", String(detailLoading));
  }
  function authError(error, sessionConfirmed = false) {
    if (![401, 403].includes(error.status)) return false;
    if (isHead && error.status === 403 && !sessionConfirmed) return false;
    authorized = false; storage.removeItem(TEACHER_TOKEN_KEY); rows = []; hasNext = false; bulkPreview = null; bulkError = true;
    get('headBulkResult')?.replaceChildren();
    container.replaceChildren(); detailBody.replaceChildren(); detailId = null;
    if (isHead) detailPanel.hidden = true;
    else {
      detailVersion++; detailLoading = false;
      detailActions.replaceChildren();
      if (detailModal.isOpen) {
        const detailMessage = get("teacherCoopDetailMessage");
        detailMessage.textContent = error.status === 401 ? "เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง" : "ไม่มีสิทธิ์เข้าถึงคำร้องนี้ กรุณาตรวจสอบบัญชีที่เข้าสู่ระบบ";
        detailMessage.setAttribute("role", "alert");
      }
    }
    get("teacherCoopPage").textContent = ""; get("teacherCoopSignIn").hidden = false;
    // Clear the other Teacher section when the shared session is revoked.
    get("teacherRequestList")?.replaceChildren();
    for (const id of ["teacherRequestStatus", "teacherPrevious", "teacherNext"]) { const node = get(id); if (node) node.disabled = true; }
    say(error.status === 401 ? "เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง" : isHead ? "บัญชีนี้ไม่มีสิทธิ์หัวหน้าภาควิชา กรุณาเข้าสู่ระบบด้วยบัญชีที่ได้รับสิทธิ์" : "ไม่มีสิทธิ์พิจารณาคำร้องนี้ กรุณาเข้าสู่ระบบอาจารย์อีกครั้ง", "error");
    presentation.setState("error", { retry: false });
    controls(); return true;
  }
  async function handleAuthError(error) {
    if (!isHead || error.status !== 403) return authError(error);
    // A request can leave the department while the Head session remains valid.
    // Only the protected profile endpoint can confirm loss of that session/role.
    try {
      const profile = await me();
      if (profile?.success === true && profile.data?.id && profile.data.is_department_head === false)
        return authError(error, true);
    } catch (sessionError) {
      if ([401, 403].includes(sessionError.status)) return authError(sessionError, true);
    }
    return false;
  }
  function errorText(error, operation = 'list') {
    if (!isHead) {
      const action = { list: 'โหลดรายการคำร้อง', detail: 'โหลดรายละเอียดคำร้อง', save: 'บันทึกผลพิจารณาคำร้อง' }[operation];
      if (error.code === 'TEACHER_LIST_CONTRACT_INVALID') return 'รูปแบบข้อมูลรายการจาก API ไม่ตรงกับหน้าจอ กรุณาโหลดหน้าใหม่หลังอัปเดต Backend แล้วลองอีกครั้ง';
      if (error.status === 400) return operation === 'save' ? 'บันทึกไม่ได้ (HTTP 400) กรุณาตรวจสอบเหตุผลและข้อมูลก่อนยืนยันอีกครั้ง ร่างเหตุผลยังอยู่' : `${action}ไม่ได้ (HTTP 400) กรุณาตรวจสอบสถานะ ตัวกรอง และจำนวนรายการต่อหน้า`;
      if (error.status === 404) return 'ไม่พบคำร้องนี้หรือคำร้องไม่อยู่ในสิทธิ์ที่เข้าถึงได้แล้ว (HTTP 404)';
      if (error.status === 409) return 'คำร้องเปลี่ยนแปลงแล้ว (HTTP 409) กรุณาโหลดข้อมูลล่าสุดก่อนพิจารณาอีกครั้ง';
      if (error.status === 503) return `${action}ไม่ได้ (HTTP 503) บริการยังไม่พร้อม กรุณาลองอีกครั้งภายหลัง`;
      if (!error.status) return `${action}ไม่สำเร็จ การเชื่อมต่อขัดข้องหรือหมดเวลา กรุณาลองอีกครั้ง`;
      return `${action}ไม่สำเร็จ (HTTP ${error.status}) กรุณาลองอีกครั้ง หากยังพบปัญหาให้แจ้งขั้นตอนและ HTTP Status`;
    }
    if (error.status === 403) return "ไม่สามารถเข้าถึงคำร้องนี้ได้ (HTTP 403) กรุณาตรวจสอบรายการล่าสุด";
    if ([404, 409].includes(error.status)) return "คำร้องนี้เปลี่ยนสถานะหรือไม่อยู่ในรายการแล้ว กรุณาตรวจสอบข้อมูลล่าสุด";
    if (error.status === 400) return "ข้อมูลไม่ถูกต้อง กรุณาตรวจสอบเหตุผลและลองอีกครั้ง";
    if (operation === 'save') return error.status
      ? `บันทึกผลพิจารณาไม่สำเร็จ (HTTP ${error.status}) กรุณาลองอีกครั้ง ร่างเหตุผลยังอยู่`
      : "บันทึกผลพิจารณาไม่สำเร็จ การเชื่อมต่อขัดข้องหรือรูปแบบคำตอบไม่ถูกต้อง ร่างเหตุผลยังอยู่";
    return "โหลดคำร้องไม่สำเร็จ ระบบจะตรวจสอบอีกครั้งเมื่อเปิดรายการ";
  }
  const invalidList = () => Object.assign(new Error('Invalid request list contract'), { code: 'TEACHER_LIST_CONTRACT_INVALID' });
  function node(tag, text = "", className = "") { const el = document.createElement(tag); el.textContent = text; if (className) el.className = className; return el; }
  function date(value, time = true) {
    if (!value) return "-";
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? "-" : new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", ...(time ? { timeStyle: "short" } : {}), timeZone: "Asia/Bangkok" }).format(parsed);
  }
  const name = row => [row.student?.first_name, row.student?.last_name].filter(Boolean).join(" ") || "ไม่ระบุชื่อ";
  const teacherName = teacher => [teacher?.academic_title, teacher?.first_name, teacher?.last_name].filter(Boolean).join(" ") || "-";
  const classDecision = row => [...(row.reviews || [])].reverse().find(event => event.actor_role === "teacher" && event.decision === "approve" && event.to_status === "department_head_review");
  function fields(values) { const dl = node("dl"); for (const [label, value] of values) dl.append(node("dt", label), node("dd", value || "-")); return dl; }
  function courses(values) {
    const list = node("ul", "", "teacher-course-list");
    const labels = { passed: "ผ่านแล้ว", studying: "กำลังศึกษา", failed: 'ไม่ผ่าน', unselected: "ยังไม่ระบุ" };
    if (!Array.isArray(values) || !values.length) list.append(node("li", "คำร้องเดิมไม่มีข้อมูลรายวิชาที่บันทึกไว้"));
    else for (const course of [...values].sort((a, b) => String(a.course_code).localeCompare(String(b.course_code)))) list.append(node("li", `${course.program || "-"} · ${course.course_code || "-"} ${course.course_name || "-"} · ${labels[course.status] || "ไม่พบสถานะ"} · เกรด ${course.grade || "-"}`));
    return list;
  }
  function actions(row) {
    const group = node("div", "", "teacher-request-actions");
    if (row.status !== reviewStatus) return group;
    for (const action of ["approve", "reject"]) {
      const button = node("button", action === "approve" ? "อนุมัติ" : "ไม่อนุมัติ", `teacher-button teacher-button--${action === "approve" ? "accept" : "reject"}`);
      button.type = "button"; button.dataset.coopAction = action;
      button.setAttribute('aria-label', `${action === 'approve' ? 'อนุมัติ' : 'ไม่อนุมัติ'}คำร้อง ${name(row)} รหัส ${row.student?.student_id || '-'}`);
      button.addEventListener("click", () => openDecision(row, action, button)); group.append(button);
    }
    return group;
  }
  function render() {
    container.replaceChildren();
    const tableMode = !isHead && listView.view === 'table';
    container.classList.toggle('teacher-table-mode', tableMode);
    const table = tableMode && rows.length ? createTeacherTable(document, container, 'คำร้องสหกิจศึกษา', ['นักศึกษา', 'สาขาวิชา', 'ปีการศึกษา / ภาคเรียน', 'สถานประกอบการ', 'วันที่ยื่นคำร้อง', 'สถานะ', 'จัดการ']) : null;
    for (const row of rows) {
      if (table) {
        const manage = actions(row), button = detailButton(row);
        manage.prepend(button);
        appendTeacherTableRow(document, table, [studentIdentity(document, name(row), row.student?.student_id), row.student?.major,
          academicPeriodText(row), row.company_name, date(row.submitted_at), teacherStatusBadge(document, LABELS[row.status] || 'ไม่ทราบสถานะ', row.status), manage]);
        continue;
      }
      const card = node("article", "", "teacher-request-card");
      if (!isHead) card.dataset.status = row.status;
      card.append(teacherStatusBadge(document, LABELS[row.status] || "ไม่ทราบสถานะ", row.status), node("h2", name(row)), fields([
        ["รหัสนักศึกษา", row.student?.student_id], ["สาขา", row.student?.major], ["ปีการศึกษา / ภาคเรียน", academicPeriodText(row)], ["สถานประกอบการ", row.company_name], ["วันที่ยื่น", date(row.submitted_at)],
      ]), courses(row.prerequisite_courses), academicSummaryNode(document, row.academic));
      if (isHead) { const approval = classDecision(row); card.append(fields([["อาจารย์ที่ปรึกษาประจำชั้น", teacherName(row.student?.advisorTeacher)], ["ผู้อนุมัติขั้นอาจารย์ที่ปรึกษา", teacherName(approval?.teacher)], ["วันที่อาจารย์ที่ปรึกษาอนุมัติ", date(approval?.created_at || approval?.createdAt)]])); }
      card.append(detailButton(row), actions(row)); container.append(card);
    }
    get("teacherCoopPage").textContent = rows.length ? `หน้า ${offset / (isHead ? PAGE_SIZE : listView.pageSize) + 1}` : ""; controls();
  }
  function detailButton(row) {
    const button = node('button', 'ดูรายละเอียด', 'teacher-button'); button.type = 'button';
    if (!isHead) button.dataset.coopDetailId = row.id;
    button.setAttribute('aria-label', `ดูรายละเอียดคำร้อง ${name(row)} รหัส ${row.student?.student_id || '-'}`);
    button.addEventListener('click', () => openDetail(row.id, button)); return button;
  }
  function closeDetail() {
    if (detailModal) return detailModal.close();
    if (submitting || modalOpen || detailLoading) return;
    detailId = null; detailBody.replaceChildren(); detailPanel.hidden = true; returnFocus?.focus?.(); returnFocus = null;
  }
  async function openDetail(id, button, { reload = false } = {}) {
    if (!authorized || !storage.getItem(TEACHER_TOKEN_KEY) || fetching || (!reload && (submitting || modalOpen)) || detailLoading) return false;
    const version = ++detailVersion, token = storage.getItem(TEACHER_TOKEN_KEY);
    const current = () => isHead || (version === detailVersion && detailId === id && detailModal.isOpen);
    function sessionChanged() {
      if (storage.getItem(TEACHER_TOKEN_KEY) === token) return false;
      detailBody.replaceChildren(); detailActions?.replaceChildren();
      const detailMessage = get("teacherCoopDetailMessage");
      detailMessage.textContent = "สถานะเข้าสู่ระบบเปลี่ยนแล้ว กรุณาเข้าสู่ระบบใหม่";
      detailMessage.setAttribute("role", "alert"); return true;
    }
    detailLoading = true; detailId = id; returnFocus = button || returnFocus;
    if (!isHead) {
      if (button) openerId = id;
      detailActions.replaceChildren();
      get("teacherCoopDetailScroll").scrollTop = 0;
      get("teacherCoopDetailMessage").setAttribute("role", "status");
      detailModal.open();
    } else detailPanel.hidden = false;
    detailBody.replaceChildren(); get("teacherCoopDetailMessage").textContent = "กำลังโหลดรายละเอียด..."; controls();
    try {
      const result = await detail(id), row = result?.data?.request, reviews = result?.data?.reviews;
      if (!current()) return false;
      if (sessionChanged()) return false;
      if (!result?.success || !row?.id || row.id !== id || !Array.isArray(reviews)) throw Error("Invalid detail");
      if (!authorized || !storage.getItem(TEACHER_TOKEN_KEY)) return false;
      const studentFields = [["ชื่อ-นามสกุล", name(row)], ["รหัสนักศึกษา", row.student?.student_id], ["สาขา", row.student?.major],
        ["อาจารย์ที่ปรึกษาประจำชั้น", teacherName(row.student?.advisorTeacher)]];
      const companyFields = [
        ["สถานประกอบการที่ยื่นคำร้อง", row.company_name], ["จังหวัด", row.company_province], ["ที่อยู่บริษัท", row.company_address],
        ["ผู้รับหนังสือ", row.letter_recipient_name], ["ตำแหน่ง / หน่วยงานผู้รับ", row.letter_recipient_position_department]];
      const requestFields = [
        ['ปีการศึกษา / ภาคเรียน', academicPeriodText(row)], ['GPAX ณ วันยื่น', row.academic?.criteria_snapshot?.gpax],
        ['GPAX ที่กำหนด ณ วันยื่น', row.academic?.criteria_snapshot ? `> ${row.academic.criteria_snapshot.threshold}` : 'ไม่มีเกณฑ์รายปีในคำร้องเดิม'],
        ["ตำแหน่งงาน", row.jobPosting?.title], ["รายละเอียดงาน", row.jobPosting?.description], ["เริ่มปฏิบัติงาน", date(row.work_start_date, false)], ["สิ้นสุดปฏิบัติงาน", date(row.work_end_date, false)],
        ["วันที่ยื่น", date(row.submitted_at)], ["สถานะ", LABELS[row.status] || "ไม่ทราบสถานะ"]];
      function section(title, ...content) {
        const section = node("section", "", "teacher-coop-detail-section");
        section.append(node("h3", title), ...content); detailBody.append(section);
      }
      if (isHead) detailBody.append(fields([...studentFields, ...companyFields, ...requestFields]), node("h3", "รายวิชาที่บันทึกตอนยื่นคำร้อง"), courses(row.prerequisite_courses));
      else {
        section("ข้อมูลนักศึกษา", fields(studentFields));
        section("ข้อมูลสถานประกอบการ", fields(companyFields));
        section("รายละเอียดคำร้อง", fields(requestFields));
        section("รายวิชาที่บันทึกตอนยื่นคำร้อง", courses(row.prerequisite_courses));
      }
      const academicRoot = node('section'); detailBody.append(academicRoot);
      mountAcademicCourses({ document, root: academicRoot, request: row });
      if (isHead) detailBody.append(node('h3', 'ประวัติการดำเนินการ'));
      const history = node("ol");
      if (!reviews.length) history.append(node("li", "ยังไม่มีประวัติการดำเนินการ"));
      for (const event of reviews) history.append(node("li", `${date(event.created_at || event.createdAt)} · ${ROLES[event.actor_role] || "ไม่ระบุบทบาท"}${event.teacher ? ` (${teacherName(event.teacher)})` : ""} · ${DECISIONS[event.decision] || "ไม่ระบุการดำเนินการ"} · ${LABELS[event.from_status] || (event.from_status === "new" ? "เริ่มคำร้อง" : event.from_status) || "-"} → ${LABELS[event.to_status] || event.to_status || "-"}${event.reason ? ` · เหตุผล: ${event.reason}` : ""}`));
      if (isHead) detailBody.append(history, actions(row));
      else { section("ประวัติการพิจารณาและเหตุผล", history); detailActions.replaceChildren(actions(row)); }
      get("teacherCoopDetailMessage").textContent = "";
      if (isHead) { detailPanel.focus?.(); detailPanel.scrollIntoView?.({ behavior: "smooth", block: "start" }); }
      return true;
    } catch (error) {
      if (!current()) return false;
      if (sessionChanged()) return false;
      if (!await handleAuthError(error)) {
        if (isHead) detailId = null;
        detailBody.replaceChildren();
        const detailMessage = get("teacherCoopDetailMessage");
        detailMessage.textContent = !isHead && error.status === 404 ? "ไม่พบคำร้องนี้ หรือคำร้องไม่อยู่ในรายการที่เข้าถึงได้แล้ว" : errorText(error, 'detail');
        if (!isHead) { detailMessage.setAttribute("role", "alert"); detailActions.replaceChildren(); }
        if (isHead && error.status === 403) {
          detailMessage.setAttribute("role", "alert");
          const text = errorText(error, 'detail');
          toast(text, "error");
          await refresh({ preserveMessage: true });
          if (authorized) say(text, "error");
        }
      }
      return false;
    } finally { if (isHead || version === detailVersion) { detailLoading = false; controls(); } }
  }
  async function refresh({ preserveMessage = false } = {}) {
    if (!authorized || !storage.getItem(TEACHER_TOKEN_KEY) || fetching) return false;
    const ticket = ++listSequence, token = storage.getItem(TEACHER_TOKEN_KEY);
    searchToolbar.loading();
    const currentList = () => ticket === listSequence && token === storage.getItem(TEACHER_TOKEN_KEY);
    fetching = true; rows = []; hasNext = false; bulkPreview = null; bulkError = false; render();
    if (!preserveMessage) say("กำลังโหลดคำร้อง...");
    presentation.setState("loading");
    try {
      const load = async () => {
        const response = await list({ status, offset, ...(isHead ? { limit: PAGE_SIZE + 1 } : { page_size: listView.pageSize }), ...searchToolbar.query(), ...(!isHead ? { sort: listView.sort } : {}) });
        if (!isHead && response?.data?.rows) return { ...response, data: response.data.rows, metadata: response.data };
        return response;
      };
      let data = await load();
      if (!currentList()) return false;
      if (!Array.isArray(data?.data) || !data.success) throw invalidList();
      if (!data.data.length && offset > 0) { offset = 0; data = await load(); if (!currentList()) return false; if (!Array.isArray(data?.data) || !data.success) throw invalidList(); }
      if (!authorized || !storage.getItem(TEACHER_TOKEN_KEY)) { presentation.setState("error", { retry: false }); return false; }
      if (!isHead && !Number.isInteger(data.metadata?.total)) throw invalidList();
      hasNext = isHead ? data.data.length > PAGE_SIZE : offset + data.data.length < data.metadata.total;
      rows = isHead ? data.data.slice(0, PAGE_SIZE) : data.data; render();
      searchToolbar.update(data.metadata);
      if (!preserveMessage) say(rows.length ? `แสดง ${rows.length} คำร้องในหน้านี้` : status === reviewStatus ? isHead ? "ยังไม่มีคำร้องสหกิจที่รอการพิจารณาจากหัวหน้าภาควิชา" : "ยังไม่มีคำร้องสหกิจที่รอการพิจารณา" : "ยังไม่มีคำร้องในสถานะที่เลือก");
      presentation.setState("ready", { count: rows.length, filtered: status !== (isHead ? reviewStatus : 'all') || searchToolbar.active(), pageable: offset > 0 || hasNext });
      if (bulkButton && status === reviewStatus) {
        try {
          const response = await previewBulk?.(), next = response?.data;
          if (!currentList()) return false;
          if (response?.success !== true || !Number.isSafeInteger(next?.count) || next.count < 0 || typeof next.department !== 'string' || !/^[a-f0-9]{64}$/.test(next.revision)) throw Error('Invalid bulk preview');
          bulkPreview = next;
        } catch (error) {
          if (!currentList()) return false;
          if (await handleAuthError(error)) return false;
          bulkError = true;
        }
      }
      return true;
    } catch (error) { if (!currentList()) return false; bulkError = true; if (!await handleAuthError(error)) say(errorText(error), "error"); presentation.setState("error", { retry: false }); return false; }
    finally { fetching = false; controls(); if (!isHead) openTask(); }
  }
  bulkButton?.addEventListener('click', () => {
    if (bulkButton.disabled || status !== reviewStatus) return;
    const preview = bulkPreview, token = storage.getItem(TEACHER_TOKEN_KEY);
    if (!preview?.count || !token) return;
    modalOpen = true; controls();
    confirm({ title: 'อนุมัติคำร้องทั้งหมด?', message: `ภาควิชา ${preview.department} · ${preview.count} คำร้องที่ผ่านขั้นอาจารย์ที่ปรึกษาและรอหัวหน้าภาค รวมทุกหน้า ระบบจะตรวจสิทธิ์และสถานะอีกครั้ง`,
      confirmLabel: 'ยืนยันอนุมัติทั้งหมด', variant: 'success', loadingLabel: 'กำลังอนุมัติ…', returnFocus: bulkButton,
      fallbackFocus: () => get('coopApprovalHeading'), onClose: () => { modalOpen = false; controls(); },
      onConfirm: async () => {
        if (submitting || !authorized || token !== storage.getItem(TEACHER_TOKEN_KEY) || preview !== bulkPreview) return;
        submitting = true; get('headBulkResult').replaceChildren(); controls();
        try {
          const result = await approveBulk(preview.revision), data = result?.data;
          if (token !== storage.getItem(TEACHER_TOKEN_KEY)) return;
          if (result?.success !== true || data?.attempted !== preview.count || !Array.isArray(data.approved) || !Array.isArray(data.unsuccessful)
            || data.approved.length + data.unsuccessful.length !== data.attempted) throw Error('Invalid bulk result');
          detailId = null; detailBody.replaceChildren(); detailPanel.hidden = true;
          const text = `ยืนยันว่าอนุมัติแล้ว ${data.approved.length} จาก ${data.attempted} คำร้อง${data.unsuccessful.length ? ` · ไม่สำเร็จหรือยังยืนยันผลไม่ได้ ${data.unsuccessful.length} รายการ` : ''}`;
          say(text, data.unsuccessful.length ? 'error' : 'success');
          toast(text, data.unsuccessful.length ? 'warning' : 'success');
          onChanged?.(); offset = 0;
          await refresh({ preserveMessage: true });
          if (authorized && token === storage.getItem(TEACHER_TOKEN_KEY) && data.unsuccessful.length) {
            const summary = document.createElement('details'), label = node('summary', 'รหัสคำร้องที่ต้องตรวจสอบ'), items = node('ul');
            for (const item of data.unsuccessful) items.append(node('li', `${item.id} · HTTP ${item.status}`));
            summary.append(label, items); get('headBulkResult').replaceChildren(summary);
          }
        } catch (error) {
          if (!await handleAuthError(error) && token === storage.getItem(TEACHER_TOKEN_KEY)) {
            const text = error.status === 409 ? 'รายการเปลี่ยนแล้ว ยังไม่ได้เริ่มอนุมัติทั้งหมด โปรดตรวจสอบจำนวนใหม่ก่อนยืนยัน' : 'ยังยืนยันผลอนุมัติทั้งหมดไม่ได้ ระบบกำลังตรวจสอบรายการ';
            onChanged?.(); say(text, 'error'); toast(text, 'error'); await refresh({ preserveMessage: true });
          }
        } finally { submitting = false; controls(); }
      },
    });
  });
  function openDecision(row, action, button) {
    if (!authorized || !storage.getItem(TEACHER_TOKEN_KEY) || fetching || submitting || modalOpen || detailLoading || row.status !== reviewStatus) return;
    modalOpen = true; controls();
    confirm({ title: action === "approve" ? isHead ? "ยืนยันอนุมัติคำร้องสหกิจ" : "อนุมัติคำร้องและส่งต่อหัวหน้าภาควิชา" : "ไม่อนุมัติคำร้องสหกิจ", message: `${name(row)} (${row.student?.student_id || "-"}) · ${row.company_name || "-"}`,
      variant: action === 'approve' ? 'success' : 'danger', confirmLabel: action === "approve" ? "ยืนยันอนุมัติ" : "ยืนยันไม่อนุมัติ", loadingLabel: "กำลังบันทึก...", reasonLabel: action === "reject" ? "เหตุผลที่ไม่อนุมัติ (จำเป็น)" : "",
      initialReason: action === "reject" ? rejectionDrafts.get(row.id) || "" : "",
      onReasonChange: value => { if (action === "reject") rejectionDrafts.set(row.id, value); },
      ...(!isHead ? {
        parentModal: detailModal.isOpen ? detailModal : undefined,
        returnFocus: button,
        fallbackFocus: () => detailModal.isOpen ? detailActions.querySelector(`[data-coop-action="${action}"]`) || get("teacherCoopCloseDetailBottom") : get("teacherCoopStatus"),
      } : {}),
      onClose: () => { modalOpen = false; controls(); },
      onConfirm: async reason => {
        if (submitting || !authorized || !storage.getItem(TEACHER_TOKEN_KEY)) return;
        submitting = true; controls(); loading(button, true, "กำลังบันทึก...");
        try {
          const result = await decide(row.id, action, reason);
          if (isHead && (result?.success !== true || result.data?.request?.id !== row.id
            || result.data.request.status !== (action === 'reject' ? 'rejected' : 'approved')))
            throw Error("Invalid decision response");
          if (!isHead || action === 'reject') rejectionDrafts.delete(row.id);
          const text = action === "approve" ? isHead ? "คำร้องได้รับการอนุมัติแล้ว" : "อนุมัติแล้ว ส่งต่อให้หัวหน้าภาควิชาพิจารณา" : "บันทึกการไม่อนุมัติแล้ว";
          toast(text, "success"); say(text, "success");
          if (isHead) onChanged?.();
          const selected = detailId;
          // Discard old detail actions immediately; decisions always reload server state.
          detailBody.replaceChildren();
          if (isHead) { detailPanel.hidden = true; detailId = null; }
          else detailActions.replaceChildren();
          const refreshed = await refresh({ preserveMessage: true });
          const detailRefreshed = selected && authorized ? await openDetail(selected, null, { reload: true }) : true;
          if ((!refreshed || !detailRefreshed) && authorized) say(`${text} แต่ตรวจสอบข้อมูลล่าสุดได้ไม่ครบ`, "error");
        } catch (error) {
          const selected = detailId;
          detailBody.replaceChildren();
          if (isHead) { detailPanel.hidden = true; detailId = null; }
          else detailActions.replaceChildren();
          if (!await handleAuthError(error)) {
            const text = errorText(error, 'save'); toast(text, "error"); await refresh();
            if (!isHead && selected && authorized) await openDetail(selected, null, { reload: true });
            if (authorized) say(text, "error");
            if (isHead && authorized) throw Error(text);
          }
        } finally { submitting = false; loading(button, false, "กำลังบันทึก..."); controls(); }
      },
    });
  }
  if (!isHead) document.addEventListener("teacher:viewchange", event => {
    if (event.detail.view === "coopApprovals" && !submitting && !modalOpen && !detailLoading) refresh();
  });
  if (isHead) get("teacherCoopStatus").addEventListener("change", async event => { if (fetching || submitting || modalOpen || detailLoading) return; status = event.target.value; offset = 0; closeDetail(); await refresh(); });
  get("teacherCoopPrevious").addEventListener("click", async () => { if (fetching || submitting || modalOpen || detailLoading || !offset) return; offset = Math.max(0, offset - (isHead ? PAGE_SIZE : listView.pageSize)); closeDetail(); await refresh(); });
  get("teacherCoopNext").addEventListener("click", async () => { if (fetching || submitting || modalOpen || detailLoading || !hasNext) return; offset += isHead ? PAGE_SIZE : listView.pageSize; closeDetail(); await refresh(); });
  get("teacherCoopCloseDetail").addEventListener("click", closeDetail);
  if (!isHead) {
    document.addEventListener("teacher:coop-session-invalid", event => authError(event.detail));
    get("teacherCoopCloseDetailBottom").addEventListener("click", closeDetail);
  }
  controls();
  const ready = (async () => {
    const token = storage.getItem(TEACHER_TOKEN_KEY);
    if (!token) { location.replace(loginPath); return; }
    say("กำลังตรวจสอบผู้ใช้งาน...");
    try {
      const result = await me();
      if (token !== storage.getItem(TEACHER_TOKEN_KEY)) return;
      if (!result?.success || !result.data?.id) throw Error("Invalid profile");
      if (isHead && result.data.is_department_head !== true) throw Object.assign(Error("Head authorization required"), { status: 403 });
      if (isHead && get("headName")) get("headName").textContent = teacherName(result.data);
      authorized = true; if (!isHead) await refresh();
    }
    catch (error) { if (token === storage.getItem(TEACHER_TOKEN_KEY) && !authError(error, true)) { say("ตรวจสอบบัญชีอาจารย์ไม่สำเร็จ", "error"); get("teacherCoopSignIn").hidden = false; presentation.setState("error"); } }
    finally { controls(); }
  })();
  return { ready, refresh, openDetail,
    ...(isHead ? {
      handleAuthError,
      canLeave: () => !fetching && !submitting && !modalOpen && !detailLoading,
      showRequests: async (nextStatus) => {
        if (fetching || submitting || modalOpen || detailLoading) return false;
        if (nextStatus && Object.hasOwn(LABELS, nextStatus)) { status = nextStatus; offset = 0; get("teacherCoopStatus").value = status; }
        closeDetail(); return refresh();
      },
    } : {}),
  };
}

if (typeof document !== "undefined" && document.body.dataset.workflowRole !== "department_head") mountTeacherCoopRequests({ document, storage: roleSessionStorage, location: window.location });
