import { loginAccount } from "../api/auth.api.js";
import { setButtonLoading, showToast } from "../ui/feedback.js";
import { acceptLoginSession } from "../auth/loginSession.js";

const loginForm = document.getElementById("loginForm");
const loginEmail = document.getElementById("loginEmail");
const loginPassword = document.getElementById("loginPassword");
const togglePassword = document.getElementById("togglePassword");
const loginMessage = document.getElementById("loginMessage");
const capsLockNotice = document.getElementById("capsLockNotice");
const rememberMe = document.getElementById("rememberMe");

const loginSubmitBtn = loginForm.querySelector('button[type="submit"]');
let isSubmitting = false;

function setLoginMessage(message, type = "") {
  loginMessage.textContent = message;
  loginMessage.className = "login-message";
  loginMessage.setAttribute("role", type === "error" ? "alert" : "status");

  if (type) {
    loginMessage.classList.add(type);
  }
}

if (new URLSearchParams(window.location.search).get("next") === "student-job-search") {
  setLoginMessage("กรุณาเข้าสู่ระบบด้วยบัญชีนักศึกษาสหกิจศึกษาเพื่อค้นหาประกาศ บัญชีอื่นจะเข้าสู่พื้นที่งานตามสิทธิ์เดิม");
}

// ==============================
// แสดง / ซ่อนรหัสผ่าน
// ==============================

togglePassword.addEventListener("click", () => {
  const isPassword = loginPassword.type === "password";

  loginPassword.type = isPassword ? "text" : "password";
  togglePassword.setAttribute("aria-pressed", String(isPassword));

  togglePassword.innerHTML = isPassword
    ? '<i class="fa-solid fa-eye-slash"></i>'
    : '<i class="fa-solid fa-eye"></i>';
});

loginPassword.addEventListener("keyup", (event) => {
  capsLockNotice.hidden = !event.getModifierState?.("CapsLock");
});

loginPassword.addEventListener("blur", () => {
  capsLockNotice.hidden = true;
});

document.querySelector(".forgot-password").addEventListener("click", event => {
  event.preventDefault();
  showToast("กรุณาติดต่อผู้ดูแลระบบเพื่อขอความช่วยเหลือเรื่องรหัสผ่าน", "info");
});

// ==============================
// Login Form
// ==============================

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  if (isSubmitting) {
    return;
  }

  const email = loginEmail.value.trim().toLowerCase();
  const password = loginPassword.value;
  const remember = rememberMe.checked;

  setLoginMessage("");

  if (!email || !password) {
    setLoginMessage("กรุณากรอกอีเมลและรหัสผ่าน", "error");
    return;
  }

  // ปิดปุ่มชั่วคราว ป้องกันกดซ้ำ
  loginSubmitBtn.disabled = true;
  isSubmitting = true;
  loginForm.setAttribute("aria-busy", "true");
  rememberMe.disabled = true;

  loginSubmitBtn.innerHTML = `
    <i class="fa-solid fa-spinner fa-spin"></i>
    <span>กำลังเข้าสู่ระบบ...</span>
  `;

  setButtonLoading(loginSubmitBtn, true, "กำลังเข้าสู่ระบบ...", "เข้าสู่ระบบ");

  let loggedIn = false;
  try {
    const result = await loginAccount({
      email,
      password,
    });

    // ต้องมี token จาก Backend
    if (!result.token) {
      throw new Error("ไม่พบ Token จากระบบ");
    }

    const destination = acceptLoginSession(result, { remember });
    loggedIn = true;
    loginPassword.value = "";

    setLoginMessage(result.message || "เข้าสู่ระบบสำเร็จ", "success");

    showToast(result.message || "เข้าสู่ระบบสำเร็จ", "success", { duration: 1400 });

    // ไปหน้าแรก
    setTimeout(() => {
      window.location.replace(destination);
    }, 1000);
  } catch (error) {
    console.error("LOGIN ERROR:", { status: error.status ?? null });
    showToast(error.message || "เกิดข้อผิดพลาดในการเข้าสู่ระบบ", "error");

    setLoginMessage(error.message || "เกิดข้อผิดพลาดในการเข้าสู่ระบบ", "error");
  } finally {
    // Keep the guard until navigation after success, including the toast delay.
    isSubmitting = loggedIn;
    loginForm.setAttribute("aria-busy", String(loggedIn));
    rememberMe.disabled = false;
    setButtonLoading(loginSubmitBtn, false, "กำลังเข้าสู่ระบบ...", "เข้าสู่ระบบ");
    loginSubmitBtn.disabled = loggedIn;

    loginSubmitBtn.innerHTML = `
      <i class="fa-solid fa-right-to-bracket"></i>
      <span>เข้าสู่ระบบ</span>
    `;
  }
});
