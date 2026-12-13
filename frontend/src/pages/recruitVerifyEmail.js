import { verifyRecruitmentEmail } from "../api/recruitStudent.api.js";
import { organizationIcon, mountOrganizationIcons } from './organizationUi.js';

mountOrganizationIcons();

const result = document.getElementById("verificationResult");
const icon = document.getElementById("verificationIcon");
const title = document.getElementById("verificationTitle");
const message = document.getElementById("verificationMessage");
const retryButton = document.createElement("button");
retryButton.type = "button";
retryButton.className = "company-button";
retryButton.textContent = "ลองยืนยันอีกครั้ง";
retryButton.hidden = true;
retryButton.prepend(organizationIcon(document, 'refresh'), ' ');
document.querySelector('.org-card-actions').prepend(retryButton);
const verificationToken = captureTokenFromUrl();
retryButton.addEventListener("click", verifyEmail);

const states = {
  loading: { title: "กำลังตรวจสอบลิงก์ยืนยันอีเมล", message: "กรุณารอสักครู่ ระบบกำลังยืนยันอีเมลของสถานประกอบการ" },
  success: { title: "ยืนยันอีเมลสำเร็จ!", message: "ประกาศเข้าสู่ขั้นตอนการตรวจสอบโดยเจ้าหน้าที่ และยังไม่ได้เผยแพร่" },
  invalid: { title: "ลิงก์ยืนยันไม่ถูกต้อง", message: "กรุณาตรวจสอบว่าคุณเปิดลิงก์ยืนยันจากอีเมลฉบับล่าสุดครบถ้วน" },
  expired: { title: "ลิงก์ยืนยันหมดอายุ", message: "ลิงก์นี้หมดอายุแล้ว กรุณาติดต่อผู้ดูแลระบบเพื่อขอความช่วยเหลือ" },
  unavailable: { title: "ลิงก์นี้ไม่สามารถใช้งานได้", message: "ลิงก์อาจถูกใช้แล้ว ถูกยกเลิก หรือไม่อยู่ในสถานะที่ยืนยันได้ กรุณาตรวจสอบอีเมลฉบับล่าสุด" },
  error: { title: "ไม่สามารถตรวจสอบอีเมลได้ในขณะนี้", message: "เกิดปัญหาในการเชื่อมต่อระบบ กรุณาลองเปิดลิงก์นี้ใหม่อีกครั้งภายหลัง" },
};

function showState(name) {
  const state = states[name];
  const iconName = { loading: 'refresh', success: 'circleCheck', invalid: 'warning', expired: 'clock', unavailable: 'warning', error: 'warning' }[name];
  icon.replaceChildren(organizationIcon(document, iconName));
  icon.className = `recruit-verification-icon is-${name}`;
  title.textContent = state.title;
  message.textContent = state.message;
  result.setAttribute("aria-busy", String(name === "loading"));
  result.setAttribute("role", name === "loading" ? "status" : "alert");
  retryButton.hidden = name !== "error";
  document.getElementById('verificationSteps').hidden = name !== 'success';
  document.getElementById('verificationManagement').hidden = name !== 'success';
  document.getElementById('verificationManagementHelp').hidden = name !== 'success';
}

function captureTokenFromUrl() {
  const url = new URL(window.location.href);
  const token = url.searchParams.get("token");

  if (token) {
    url.searchParams.delete("token");
    window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
  }

  return token;
}

function getFailureState(error) {
  if (error.status === 400 || error.status === 404) return "invalid";
  if (error.status === 410 && error.data?.message === "Verification token has expired") return "expired";
  if (error.status === 410) return "unavailable";
  return "error";
}

async function verifyEmail() {
  if (retryButton.disabled) return;
  retryButton.disabled = true;
  showState("loading");
  const token = verificationToken;

  if (!token) {
    showState("invalid");
    retryButton.disabled = false;
    return;
  }

  try {
    const response = await verifyRecruitmentEmail(token);
    if (response.status !== 200 || response.data?.submission?.status !== 'verified') throw new Error('Verification result unavailable');
    showState("success");
  } catch (error) {
    showState(getFailureState(error));
  } finally {
    retryButton.disabled = false;
  }
}

verifyEmail();
