import { canUseCoopFeatures } from "./studentDashboardAccess.js";
import { teacherStatusBadge } from "./teacherStatus.js";
import { renderWorkLocation } from "./workLocationView.js";
import { getLogOverview } from "../api/internshipLogs.api.js";

const active = new Set(["submitted", "staff_review", "advisor_review", "department_head_review", "approved", "document_issued", "in_progress"]);
const accepted = new Set(["approved", "document_issued", "in_progress"]);
const ordered = rows => [...rows].sort((a, b) => (Date.parse(b.submitted_at) || 0) - (Date.parse(a.submitted_at) || 0)
  || (Date.parse(b.created_at || b.createdAt) || 0) - (Date.parse(a.created_at || a.createdAt) || 0)
  || String(a.id).localeCompare(String(b.id)));
export function selectOverviewRequest(rows) {
  const history = ordered(rows);
  return history.find(row => active.has(row.status)) || history[0] || null;
}

export function mountStudentOverview({ document, list, getToken, statusLabel, formatDate, navigate }) {
  const get = id => document.getElementById(id), root = get("coopOverview"), count = get("requestCount"),
    message = get("coopOverviewStatus"), empty = get("coopOverviewEmpty"), details = get("coopOverviewDetails"), retry = get("coopOverviewRetry"), primary = get("overviewPrimaryAction");
  let serial = 0, owner = null, boundToken = null, rows = [], supervision = null, logData = null, logKey = null;
  const node = (tag, text, cls) => { const el = document.createElement(tag); if (text != null) el.textContent = text; if (cls) el.className = cls; return el; };
  const badge = (label, status) => teacherStatusBadge(document, label, status, "coop-status-badge");
  const date = value => value && Number.isFinite(Date.parse(value)) ? formatDate(value) : "—";
  const live = token => !!token && token === boundToken && token === getToken();
  get("panel-overview").addEventListener("click", event => {
    const button = event.target.closest("[data-overview-panel]");
    if (button && live(boundToken)) navigate(button.dataset.overviewPanel);
  });
  function state(kind, text) {
    root.dataset.state = kind; root.setAttribute("aria-busy", String(kind === "loading"));
    message.setAttribute("role", kind === "error" ? "alert" : "status"); message.textContent = text;
    for (const id of ["requestCount", "overviewLatestRequest", "overviewCompany", "overviewJob", "dailyCount", "overviewCurrentStatus"]) get(id).textContent = "—";
    get("overviewWelcomeStatus").replaceChildren(badge(text));
    primary.disabled = true; primary.textContent = "รอข้อมูลคำร้อง"; delete primary.dataset.overviewPanel;
    get("overviewLogHint").textContent = "ยังไม่ได้โหลดข้อมูล";
    get("overviewProgressHint").textContent = text;
    get("overviewProgress").replaceChildren(); get("overviewRecentActivity").replaceChildren(); get("overviewRecentSection").hidden = true;
    empty.hidden = true; details.hidden = true; details.replaceChildren();
    retry.hidden = kind !== "error"; retry.disabled = kind === "loading";
  }
  function clear() {
    ++serial; owner = null; boundToken = null; rows = []; supervision = logData = logKey = null;
    state("idle", "กำลังตรวจสอบบัญชีนักศึกษา");
  }
  function renderProgress(row) {
    // Display existing request states only. This never grants eligibility or advances the workflow.
    const current = !row || row.status === "cancelled" ? 0 : row.status === "rejected" ? 3
      : row.status === "approved" ? 4 : ["document_issued", "in_progress"].includes(row.status) ? 5 : active.has(row.status) ? 3 : -1;
    const steps = ["เตรียมข้อมูลนักศึกษา", "ค้นหาสถานประกอบการ", "ยื่นคำร้องสหกิจศึกษา", "พิจารณาคำร้อง", "ดำเนินการเอกสาร", "ปฏิบัติงานสหกิจศึกษา", "นิเทศและประเมินผล"];
    get("overviewProgressHint").textContent = row ? `${statusLabel(row.status)} · แสดงตามคำร้อง ไม่ใช่ผลรับรองการผ่านทุกขั้นตอน` : "เริ่มจากตรวจสอบข้อมูลและเลือกสถานประกอบการ · Resume เป็นข้อมูลแนะนำ ไม่ใช่เงื่อนไขบังคับ";
    const list = get("overviewProgress"); list.replaceChildren();
    steps.forEach((label, index) => {
      const phase = row?.status === "rejected" && index === 3 ? "rejected" : index < current ? "completed" : index === current ? "current" : "pending";
      const item = node("li", null, "overview-step"); item.dataset.state = phase;
      if (phase === "current") item.setAttribute("aria-current", "step");
      item.append(node("span", phase === "completed" ? "✓" : String(index + 1), "overview-step-number"), node("strong", label),
        node("small", { completed: "ดำเนินการแล้ว", current: index === 5 && row?.status === "document_issued" ? "รอเริ่มปฏิบัติงาน" : "ขั้นตอนปัจจุบัน", pending: "รอดำเนินการ", rejected: "ไม่ได้รับการอนุมัติ" }[phase]));
      list.append(item);
    });
  }
  function renderPrimaryAction(row) {
    let label = "ค้นหาสถานประกอบการ", target = "panel-job-matching";
    if (row?.status === "rejected") {
      label = "ตรวจสอบผลคำร้อง"; target = "panel-request";
    } else if (accepted.has(row?.status)) {
      label = row.status === "in_progress" ? "บันทึกการปฏิบัติงาน" : row.status === "approved" ? "ติดตามเอกสารส่งตัว" : "ดูเอกสารและคำร้อง";
      target = row.status === "in_progress" ? "panel-daily" : "panel-request";
    } else if (row && row.status !== "cancelled") {
      label = "ติดตามผลการอนุมัติ"; target = "panel-request";
    }
    primary.disabled = false; primary.textContent = label; primary.dataset.overviewPanel = target;
  }
  function renderDetails(row) {
    details.replaceChildren(); details.hidden = !row;
    if (!row) return;
    const placement = supervision?.requests?.find(item => item.id === row.id), mentor = accepted.has(row.status) ? supervision?.mentor : null;
    const period = row.work_start_date && row.work_end_date ? `${date(row.work_start_date)} – ${date(row.work_end_date)}` : "—";
    for (const [label, value] of [["สถานประกอบการตามคำร้อง", row.company_name], ["ตำแหน่งงาน", "ไม่มีข้อมูลตำแหน่งในคำร้อง"],
      ["จังหวัด", row.company_province], ["ที่อยู่ตามคำร้อง", row.company_address], ["รูปแบบการทำงาน", "ไม่มีข้อมูลรูปแบบงานในคำร้อง"],
      [active.has(row.status) ? "สถานะคำร้องปัจจุบัน" : "สถานะคำร้องล่าสุด", statusLabel(row.status)], ["ช่วงปฏิบัติงานตามคำร้อง", period],
      ["เอกสารส่งตัว", row.document_issued_at ? `ออกเอกสารเมื่อ ${date(row.document_issued_at)}` : row.status === "document_issued" ? "ออกเอกสารแล้ว" : "ยังไม่มีข้อมูลการออกเอกสาร"],
      ["พี่เลี้ยง", mentor ? [mentor.first_name, mentor.last_name, mentor.position].filter(Boolean).join(" · ") : "ดูข้อมูลที่แท็บข้อมูลพี่เลี้ยง"]]) {
      const item = node("div", null, "info-item"); item.append(node("span", label), node("strong", value || "—")); details.append(item);
    }
    if (placement?.work_location) {
      const location = node("div", null, "overview-work-location"); location.append(node("h4", "สถานที่ปฏิบัติงานที่บันทึกไว้"));
      const content = node("div"); renderWorkLocation(content, placement.work_location); location.append(content); details.append(location);
    }
  }
  function renderActivity() {
    const events = [];
    for (const row of rows) for (const [field, title] of [["submitted_at", "ยื่นคำร้องสหกิจศึกษา"], ["document_issued_at", "ออกเอกสารส่งตัว"], ["started_at", "เริ่มปฏิบัติงานสหกิจศึกษา"], ["cancelled_at", "ยกเลิกคำร้อง"]]) {
      if (row[field] && Number.isFinite(Date.parse(row[field]))) events.push({ at: row[field], title, detail: row.company_name, panel: "panel-request" });
    }
    for (const log of logData?.logs || []) {
      const at = log.updatedAt || log.updated_at || log.createdAt;
      if (at && Number.isFinite(Date.parse(at))) events.push({ at, title: "บันทึกการปฏิบัติงาน", detail: date(log.log_date), panel: "panel-daily" });
    }
    const list = get("overviewRecentActivity"); list.replaceChildren();
    for (const event of events.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 5)) {
      const stamp = new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Bangkok" }).format(new Date(event.at));
      const item = node("li"), button = node("button", event.title, "overview-link"), time = node("time", stamp);
      time.dateTime = event.at; button.type = "button"; button.dataset.overviewPanel = event.panel;
      item.append(button, node("span", event.detail || ""), time); list.append(item);
    }
    get("overviewRecentSection").hidden = !list.childElementCount;
  }
  function acceptLogs(data, token = getToken()) {
    if (!live(token) || !Number.isInteger(data?.total_logs) || data.total_logs < 0) return;
    logData = data; get("dailyCount").textContent = `${data.total_logs} รายการ`;
    get("overviewLogHint").textContent = data.week ? `สัปดาห์ ${date(data.week.start)} – ${date(data.week.end)}` : "จำนวนบันทึกทั้งหมดจากระบบ";
    renderActivity();
  }
  async function loadLogs() {
    const placements = rows.filter(row => accepted.has(row.status)), token = boundToken;
    if (placements.length !== 1) {
      logKey = null; logData = null; get("dailyCount").textContent = "—";
      get("overviewLogHint").textContent = placements.length ? "มีหลายรอบ กรุณาตรวจสอบคำร้อง" : "ต้องมีคำร้องที่อนุมัติก่อน"; return;
    }
    const key = placements[0].id;
    if (logKey === key) {
      if (logData) acceptLogs(logData, token); else get("overviewLogHint").textContent = "กำลังโหลดบันทึก...";
      return;
    }
    logKey = key; logData = null; get("overviewLogHint").textContent = "กำลังโหลดบันทึก...";
    try {
      const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
      const part = name => parts.find(item => item.type === name).value;
      const result = await getLogOverview(`${part("year")}-${part("month")}-${part("day")}`);
      if (!Number.isInteger(result?.total_logs) || result.total_logs < 0) throw new Error("Invalid log overview");
      if (live(token) && logKey === key) acceptLogs(result, token);
    } catch {
      if (live(token) && logKey === key) { logKey = null; get("dailyCount").textContent = "—"; get("overviewLogHint").textContent = "โหลดไม่สำเร็จ · ลองอีกครั้งที่หน้าบันทึก"; }
    }
  }
  function render(data) {
    if (!Array.isArray(data) || data.some(row => !row || typeof row.id !== "string" || row.student_id !== owner.id || typeof row.status !== "string")) throw new Error("Invalid owner request response");
    rows = data;
    state(rows.length ? "success" : "empty", rows.length ? "ข้อมูลจากคำร้องสหกิจศึกษาของคุณ" : "ยังไม่มีคำร้องสหกิจศึกษา");
    const row = selectOverviewRequest(rows), latest = ordered(rows)[0], label = row ? statusLabel(row.status) : "ยังไม่ยื่นคำร้อง";
    count.textContent = `${rows.length} คำร้องทั้งหมด`;
    get("overviewLatestRequest").textContent = latest ? `${statusLabel(latest.status)} · ${date(latest.submitted_at)}` : "ยังไม่มีคำร้อง";
    get("overviewWelcomeStatus").replaceChildren(badge(label, row?.status));
    get("overviewCurrentStatus").replaceChildren(badge(label, row?.status));
    get("overviewCompany").textContent = row?.company_name || "ยังไม่ระบุสถานประกอบการ";
    get("overviewJob").textContent = row ? "ไม่มีข้อมูลตำแหน่งในคำร้อง" : "เลือกสถานประกอบการเมื่อพร้อม";
    empty.hidden = !!row;
    if (rows.filter(item => active.has(item.status)).length > 1) message.textContent = "มีหลายคำร้องที่กำลังดำเนินการ · แสดงคำร้องที่ยื่นล่าสุดในกลุ่มนี้ ตรวจสอบทั้งหมดที่หน้าคำร้อง";
    renderProgress(row); renderPrimaryAction(row); renderDetails(row); loadLogs(); renderActivity();
  }
  function acceptSupervision(data, token = getToken()) {
    if (!live(token) || data?.student?.id !== owner?.id) return;
    supervision = data;
    if (["success", "empty"].includes(root.dataset.state)) renderDetails(selectOverviewRequest(rows));
  }
  function fail(token) { if (!live(token)) return; ++serial; rows = []; logKey = logData = null; state("error", "โหลดข้อมูลคำร้องไม่สำเร็จ กรุณาลองอีกครั้ง"); }
  function accept(data, token) {
    if (!live(token) || !canUseCoopFeatures(owner)) return false;
    ++serial;
    try { render(data); return true; } catch { fail(token); return false; }
  }
  async function load(student) {
    const token = getToken(), ticket = ++serial; owner = student; boundToken = token;
    if (!token || !student?.id) { clear(); return false; }
    if (!canUseCoopFeatures(student)) { state("unavailable", "ข้อมูลส่วนนี้สำหรับนักศึกษาสหกิจศึกษา"); return true; }
    state("loading", "กำลังโหลดข้อมูลคำร้อง...");
    try {
      const result = await list();
      if (ticket !== serial || !live(token)) return false;
      render(result?.data); return true;
    } catch { if (ticket === serial && live(token)) fail(token); return false; }
  }
  retry.addEventListener("click", () => { if (live(boundToken)) return load(owner); clear(); });
  clear();
  return { load, clear, accept, fail, acceptLogs, acceptSupervision };
}
