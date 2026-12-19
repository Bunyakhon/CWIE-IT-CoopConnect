import { getMentorAppointment, confirmMentorAppointment } from "../api/supervision.api.js";
import { showConfirmModal, showToast, setButtonLoading } from "../ui/feedback.js";
import { renderAppointment } from "./supervisionView.js";
export function initMentorSupervision(token) {
  const $ = id => document.getElementById(id); let current = null, busy = false, modal = false;
  $("mentorContent").hidden = true; $("mentorReview").hidden = true; $("mentorAppointment").hidden = false;
  $("pageTitle").textContent = "ตรวจสอบข้อมูลและยืนยันนัดนิเทศ";
  document.querySelector(".mentor-verification-header > p:last-child").textContent = "ยืนยันเฉพาะเมื่อข้อมูลส่วนบุคคลและวันเวลานัดของคุณถูกต้อง หากมีข้อผิดพลาดกรุณาติดต่ออาจารย์";
  document.querySelector(".security-note").textContent = "ลิงก์ใช้ยืนยันได้ครั้งเดียว อายุไม่เกิน 7 วันหรือเวลานัด โปรดเก็บเป็นความลับ";
  const confirmButton = $("mentorAppointmentConfirm"), identity = $("mentorAppointmentIdentity");
  const actions = $("mentorAppointmentActions"), details = $("mentorAppointmentDetails");
  const terminal = err => [401, 403, 404, 410].includes(err.status);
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
  async function load() {
    clearAppointment(); state("กำลังตรวจสอบนัดหมาย...");
    try {
      const { appointment } = await getMentorAppointment(token);
      if (!appointment?.id || ![1, 2].includes(appointment.visit_number) || !Number.isInteger(appointment.version) || appointment.status !== "pending_confirmation") {
        throw new Error("ไม่สามารถเปิดข้อมูลนัดที่รอยืนยันได้ กรุณาติดต่ออาจารย์นิเทศ");
      }
      renderAppointment(details, appointment);
      current = appointment; actions.hidden = false; confirmButton.disabled = busy;
      state("กรุณาตรวจสอบข้อมูลก่อนยืนยัน", "success");
    } catch (err) {
      if (terminal(err)) token = null;
      clearAppointment(); state(err.message, "error");
    }
  }
  confirmButton.addEventListener("click", () => {
    if (busy || modal || !token || current?.status !== "pending_confirmation") return;
    if (!identity.checked) { state("กรุณายืนยันว่าชื่อ อีเมล ตำแหน่ง และนัดหมายเป็นข้อมูลของคุณ", "error"); return; }
    const reviewed = current; modal = true;
    showConfirmModal({ title: "ยืนยันข้อมูลส่วนบุคคลและนัดนิเทศ", message: "การยืนยันนี้จะบันทึกชื่อผู้เข้าร่วมนัดและเวลาไว้ในประวัติ", confirmLabel: "ยืนยันนัด", onClose: () => { modal = false; }, onConfirm: async () => {
      if (busy || !token || current !== reviewed || !identity.checked) return;
      busy = true; setButtonLoading(confirmButton, true, "กำลังยืนยัน...");
      state("กำลังยืนยันข้อมูลและนัดหมาย...");
      try {
        const { appointment } = await confirmMentorAppointment(token, reviewed.version);
        if (appointment?.id !== reviewed.id || appointment.visit_number !== reviewed.visit_number || appointment.version !== reviewed.version + 1 || appointment.status !== "confirmed" || !appointment.confirmed_at) {
          throw new Error("ระบบยังไม่ส่งผลยืนยันสำหรับนัดนี้ กรุณาตรวจสอบสถานะกับอาจารย์นิเทศ");
        }
        renderAppointment(details, appointment);
        current = appointment; actions.hidden = true; token = null;
        state("ยืนยันข้อมูลส่วนบุคคลและนัดนิเทศแล้ว", "success"); showToast("ยืนยันนัดแล้ว", "success");
      } catch (err) {
        state(err.message, "error");
        if (terminal(err)) { token = null; clearAppointment(); }
        else if (err.status === 409) await load();
      } finally {
        busy = false;
        setButtonLoading(confirmButton, false, "กำลังยืนยัน...", "ยืนยันข้อมูลและนัดหมาย");
        confirmButton.disabled = !token || current?.status !== "pending_confirmation";
      }
    } });
  });
  load();
}
