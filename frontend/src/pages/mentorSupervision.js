import { getMentorAppointment, confirmMentorAppointment } from "../api/supervision.api.js";
import { showConfirmModal, showToast, setButtonLoading } from "../ui/feedback.js";
import { renderAppointment } from "./supervisionView.js";
import { readWithRecovery } from "../api/readWithRecovery.js";
export function initMentorSupervision(token) {
  const $ = id => document.getElementById(id); let current = null, busy = false, modal = false;
  $("mentorContent").hidden = true; $("mentorReview").hidden = true; $("mentorAppointment").hidden = false;
  $("pageTitle").textContent = "ตรวจสอบข้อมูลและยืนยันนัดนิเทศ";
  document.title = `${$("pageTitle").textContent} | CWIE-IT CoopConnect`;
  document.querySelector(".mentor-verification-page").dataset.workflow = "appointment";
  document.querySelector(".mentor-verification-header > p:last-child").textContent = "ยืนยันเฉพาะเมื่อข้อมูลส่วนบุคคลและวันเวลานัดของคุณถูกต้อง หากมีข้อผิดพลาดกรุณาติดต่ออาจารย์";
  document.querySelector(".security-note").textContent = "ลิงก์ใช้ยืนยันได้ครั้งเดียว อายุไม่เกิน 7 วันหรือเวลานัด โปรดเก็บเป็นความลับ";
  const confirmButton = $("mentorAppointmentConfirm"), identity = $("mentorAppointmentIdentity");
  const actions = $("mentorAppointmentActions"), details = $("mentorAppointmentDetails");
  let loading = false, reviewMessage = "", sequence = 0, suspended = false;
  const terminal = err => [401, 403, 404, 410].includes(err.status);
  const transient = err => !err.status || err.status === 429 || err.status >= 500;
  const state = (message, type = "loading") => {
    $("verificationState").className = `verification-state is-${type}`;
    $("verificationState").setAttribute("aria-busy", String(type === "loading"));
    $("verificationStateMessage").textContent = message;
  };
  function clearAppointment() {
    current = null;
    identity.checked = false;
    confirmButton.disabled = true;
    actions.hidden = true;
    details.replaceChildren();
  }
  async function load({ afterMutation = false } = {}) {
    if (!token || loading || busy || suspended || (modal && !afterMutation)) return;
    const opened = token, ticket = ++sequence;
    const valid = () => token === opened && sequence === ticket && !suspended;
    loading = true;
    clearAppointment(); state("กำลังตรวจสอบนัดหมาย...");
    try {
      const { appointment } = await readWithRecovery(() => getMentorAppointment(opened), valid);
      if (!valid()) return;
      if (!appointment?.id || ![1, 2].includes(appointment.visit_number) || !Number.isInteger(appointment.version) || appointment.status !== "pending_confirmation") {
        throw new Error("ไม่สามารถเปิดข้อมูลนัดที่รอยืนยันได้ กรุณาติดต่ออาจารย์นิเทศ");
      }
      renderAppointment(details, appointment, { layout: "public" });
      current = appointment; actions.hidden = false; confirmButton.disabled = !identity.checked;
      state(reviewMessage || "นัดหมายยังไม่ยืนยัน กรุณาตรวจสอบข้อมูลก่อนดำเนินการ", "ready");
      reviewMessage = "";
    } catch (err) {
      if (!valid()) return;
      if (terminal(err)) token = null;
      clearAppointment();
      state(terminal(err) ? `${err.message} กรุณาติดต่ออาจารย์นิเทศเพื่อขอลิงก์ล่าสุด` : err.message, "error");
    } finally {
      if (ticket === sequence) loading = false;
    }
  }
  identity.addEventListener("change", () => { confirmButton.disabled = busy || !identity.checked; });
  confirmButton.addEventListener("click", () => {
    if (busy || modal || !token || current?.status !== "pending_confirmation") return;
    if (!identity.checked) { state("กรุณายืนยันว่าข้อมูลผู้เข้าร่วมที่แสดงและรายละเอียดนัดหมายถูกต้อง", "error"); return; }
    const reviewed = current; modal = true;
    showConfirmModal({ title: "ยืนยันข้อมูลส่วนบุคคลและนัดนิเทศ", message: "การยืนยันนี้จะบันทึกชื่อผู้เข้าร่วมนัดและเวลาไว้ในประวัติ", confirmLabel: "ยืนยันนัด", variant: "primary", className: "week6-mentor-confirm", returnFocus: confirmButton,
      fallbackFocus: () => $("pageTitle"), onClose: () => { modal = false; }, onConfirm: async () => {
      if (busy || suspended || !token || current !== reviewed || !identity.checked) return;
      busy = true; setButtonLoading(confirmButton, true, "กำลังยืนยัน...");
      let readback = false;
      state("กำลังยืนยันข้อมูลและนัดหมาย...");
      try {
        const { appointment } = await confirmMentorAppointment(token, reviewed.version);
        if (appointment?.id !== reviewed.id || appointment.visit_number !== reviewed.visit_number || appointment.version !== reviewed.version + 1 || appointment.status !== "confirmed" || !appointment.confirmed_at) {
          throw new Error("ระบบยังไม่ส่งผลยืนยันสำหรับนัดนี้ กรุณาตรวจสอบสถานะกับอาจารย์นิเทศ");
        }
        renderAppointment(details, appointment, { layout: "public" });
        current = appointment; actions.hidden = true; token = null;
        state("ยืนยันข้อมูลส่วนบุคคลและนัดนิเทศแล้ว", "verified"); showToast("ยืนยันนัดแล้ว", "success");
      } catch (err) {
        if (terminal(err)) {
          token = null;
          clearAppointment();
          state(`${err.message} กรุณาติดต่ออาจารย์นิเทศเพื่อตรวจสอบสถานะหรือขอลิงก์ล่าสุด`, "error");
        } else if (err.status === 409 || transient(err)) {
          clearAppointment();
          reviewMessage = err.status === 409 ? "ข้อมูลนัดเปลี่ยนแล้ว กรุณาตรวจสอบนัดล่าสุดก่อนยืนยัน" : "กรุณาตรวจสอบสถานะนัดล่าสุดก่อนยืนยันอีกครั้ง";
          state(`${err.message} ${reviewMessage}`, "error");
          readback = true;
        } else state(err.message, "error");
      } finally {
        busy = false;
        setButtonLoading(confirmButton, false, "กำลังยืนยัน...", "ยืนยันข้อมูลและนัดหมาย");
        confirmButton.disabled = !token || current?.status !== "pending_confirmation" || !identity.checked;
      }
      if (readback) await load({ afterMutation: true });
    } });
  });
  $("pageTitle").tabIndex = -1;
  window.addEventListener('pagehide', () => { suspended = true; ++sequence; loading = false; });
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    suspended = false;
    if (!current) load();
  });
  load();
}
