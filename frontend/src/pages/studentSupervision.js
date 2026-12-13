import { getStudentSupervision } from "../api/supervision.api.js";
import { getStudentToken, subscribeStudentSession } from "../auth/studentAuthStorage.js";
import { element, renderAppointment, renderAppointmentHistory, appointmentStatus, appointmentDate } from "./supervisionView.js";
import { mountSupervisionResult } from "./supervisionResult.js";
import { renderWorkLocation } from './workLocationView.js';
import { teacherStatusBadge } from './teacherStatus.js';
export function initStudentSupervision({ onOverview = () => {} } = {}) {
  const container = document.getElementById("studentSupervisionAppointments"), status = document.getElementById("studentSupervisionStatus");
  const reload = document.getElementById("studentSupervisionReload");
  let busy = false, sequence = 0, loaded = false;
  const widgets = [], clear = () => widgets.splice(0).forEach(widget => widget.dispose());
  async function load({ force = false } = {}) {
    if (busy || (loaded && !force) || !getStudentToken()) return;
    clear(); busy = true; const ticket = ++sequence, token = getStudentToken(); container.replaceChildren(); status.textContent = "กำลังโหลดนัดนิเทศ...";
    container.setAttribute("aria-busy", "true"); reload.hidden = true;
    try {
      const result = await getStudentSupervision(); if (ticket !== sequence || token !== getStudentToken()) return;
      onOverview(result, token);
      for (const request of result.requests || []) { const section = document.createElement('section'), heading = document.createElement('h3'), body = document.createElement('div'); heading.textContent = `สถานที่ปฏิบัติงาน · ${request.company_name}`; section.append(heading, body); renderWorkLocation(body, request.work_location); container.append(section); }
      const visits = element(document, "div", "", "overview-supervision-grid"); container.append(visits);
      for (const visit of [1, 2]) {
        const section = element(document, "section", "", "overview-visit");
        section.append(element(document, "h4", `นิเทศครั้งที่ ${visit}`)); visits.append(section);
        const appointments = result.appointments.filter(row => row.visit_number === visit);
        if (!appointments.length) section.append(teacherStatusBadge(document, "ยังไม่มีนัดหมาย", null, "coop-status-badge"), element(document, "p", "วันเวลาและรายละเอียดจะแสดงเมื่ออาจารย์สร้างนัด", "overview-muted"));
        for (const row of appointments) {
          const card = element(document, "article", "", "supervision-card"), content = document.createElement("div");
          card.append(teacherStatusBadge(document, appointmentStatus[row.status] || row.status, row.status, "coop-status-badge"), element(document, "p", appointmentDate(row.scheduled_at), "overview-visit-date"));
          const detail = document.createElement("details"); detail.append(element(document, "summary", "รายละเอียดนัดและประวัติ"));
          renderAppointment(content, row); const history = document.createElement("div");
          renderAppointmentHistory(history, result.history.filter(e => e.appointment_id === row.id)); detail.append(content, history); card.append(detail); section.append(card);
          widgets.push(mountSupervisionResult({ document, container: card, appointment: row }));
        }
      }
      loaded = true;
      status.textContent = result.appointments.length ? "วันเวลาแสดงในเขตเวลา Asia/Bangkok" : "ยังไม่มีนัดนิเทศจากอาจารย์";
    } catch { if (ticket === sequence && token === getStudentToken()) { clear(); loaded = false; container.replaceChildren(); status.textContent = "โหลดนัดนิเทศไม่สำเร็จ กรุณาลองอีกครั้ง"; reload.hidden = false; } }
    finally { if (ticket === sequence) { busy = false; container.setAttribute("aria-busy", "false"); } }
  }
  reload.addEventListener("click", () => load({ force: true }));
  document.getElementById("logoutBtn").addEventListener("click", () => { clear(); ++sequence; container.replaceChildren(); status.textContent = ""; });
  const clearSession = () => { clear(); ++sequence; busy = loaded = false; container.replaceChildren(); container.setAttribute("aria-busy", "false"); status.textContent = ''; reload.hidden = true; };
  subscribeStudentSession(clearSession);
  window.addEventListener('pagehide', clearSession);
  load();
  return { load };
}
