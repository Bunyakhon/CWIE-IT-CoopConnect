import { confirmMentorVerification, updateMentorProfile, verifyMentorToken } from "../api/mentorVerification.api.js";
import { readWithRecovery } from "../api/readWithRecovery.js";
import { setButtonLoading, showConfirmModal, showToast } from "../ui/feedback.js";
import { initMentorInternshipReview } from "./mentorInternshipReview.js";
import { initMentorSupervision } from "./mentorSupervision.js";

const $ = id => document.getElementById(id);
const form = $("mentorVerificationForm"), fieldset = $("mentorFieldset"), content = $("mentorContent");
const state = $("verificationState"), stateMessage = $("verificationStateMessage");
const saveButton = $("saveProfileButton"), confirmButton = $("confirmVerificationButton");
const closeButton = $("closeVerificationButton");
const latestPanel = $("mentorLatestProfile"), latestDetails = $("mentorLatestProfileDetails"), discardButton = $("discardMentorProfileDraft");
const inputs = { email: $("mentorEmail"), first_name: $("mentorFirstName"), last_name: $("mentorLastName"), position: $("mentorPosition") };
const fields = Object.keys(inputs);
const readForm = () => Object.fromEntries(fields.map(key => [key, inputs[key].value.trim()]));
const sameProfile = (left, right) => fields.every(key => left[key] === right[key]);
const dirty = () => !!persisted && !sameProfile(readForm(), persisted);
const isHex = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const localError = message => Object.assign(new Error(message), { localMessage: true });
const unsavedMessage = "มีข้อมูลที่ยังไม่ได้บันทึก กรุณาบันทึกการแก้ไขหรือคืนค่าเดิมก่อนยืนยัน";
const readyMessage = "กรุณาตรวจสอบข้อมูลที่บันทึกก่อนกดยืนยัน";
let token = null, persisted = null, latest = null, busy = false, modal = false, reviewRequired = false;

function setState(type, message) {
  state.className = `verification-state is-${type}`;
  stateMessage.textContent = message;
  state.setAttribute("aria-busy", String(type === "loading"));
}

function controls() {
  const enabled = !!token && !!persisted && !busy && !modal && !reviewRequired;
  fieldset.disabled = !enabled;
  saveButton.disabled = !enabled || !dirty();
  confirmButton.disabled = !enabled || dirty();
  discardButton.disabled = busy || modal || !latest;
}

function fillProfile(mentor) {
  for (const key of fields) inputs[key].value = mentor?.[key] || "";
}

function fillStudentContext(student) {
  $("studentName").textContent = student ? [student.first_name, student.last_name].filter(Boolean).join(" ") || "ไม่พบข้อมูลนักศึกษา" : "";
  $("studentCompanyName").textContent = student ? student.company_name || "ไม่สามารถระบุสถานประกอบการได้" : "";
}

function clearLatest() {
  latest = null;
  latestDetails.textContent = "";
  latestPanel.hidden = true;
}

function reviewableProfile(mentor, expectedId) {
  return mentor?.id && (!expectedId || mentor.id === expectedId) && mentor.status === "pending"
    && isHex(mentor.profile_version) && fields.every(key => typeof mentor[key] === "string");
}

function validForm(profile) {
  Object.values(inputs).forEach(input => input.removeAttribute("aria-invalid"));
  const firstEmpty = fields.find(key => !profile[key]);
  const invalid = firstEmpty ? inputs[firstEmpty] : (!inputs.email.validity.valid ? inputs.email : null);
  if (!invalid) return true;
  invalid.setAttribute("aria-invalid", "true");
  invalid.setAttribute("aria-errormessage", "verificationStateMessage");
  invalid.focus();
  setState("error", firstEmpty ? "กรุณากรอกอีเมล ชื่อ นามสกุล และตำแหน่งให้ครบถ้วน" : "กรุณากรอกอีเมลให้ถูกต้อง");
  return false;
}

async function replacementCapability() {
  // Only the digest leaves the tab. The replacement plaintext is held in memory.
  if (!window.crypto?.subtle) throw localError("ไม่สามารถเตรียมการยืนยันใหม่ได้ กรุณาเปิดลิงก์ผ่านการเชื่อมต่อ HTTPS");
  const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  const value = hex(window.crypto.getRandomValues(new Uint8Array(32)));
  const digest = await window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return { value, hash: hex(new Uint8Array(digest)) };
}

function showError(error, { preview = false } = {}) {
  const status = error?.status, code = error?.data?.code;
  const terminal = [401, 403, 404, 410].includes(status) || code === "INVALID_MENTOR_LINK" || (preview && status === 400);
  const changed = status === 409;
  let message = error?.localMessage ? error.message : status >= 500 ? "ระบบขัดข้องชั่วคราว กรุณาลองใหม่อีกครั้ง"
    : !status ? "ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง" : error.data?.message || "ไม่สามารถดำเนินการได้ กรุณาลองใหม่";
  if (terminal) {
    token = persisted = null;
    clearLatest();
    fillProfile(null);
    fillStudentContext(null);
    content.hidden = true;
    message += " กรุณาให้นักศึกษาส่งลิงก์ยืนยันล่าสุด";
  }
  if (changed) {
    reviewRequired = true; clearLatest();
    if (!preview) queueMicrotask(readConflict);
  }
  setState("error", message);
}

async function loadVerification({ compare = false } = {}) {
  if (busy || !token) return;
  const opened = token;
  busy = true;
  clearLatest();
  controls();
  setState("loading", "กำลังตรวจสอบลิงก์ยืนยันข้อมูล...");
  try {
    const result = await readWithRecovery(() => verifyMentorToken(opened), () => opened === token && content.isConnected);
    if (opened !== token) return;
    const mentor = result?.data?.mentor;
    if (result?.success !== true || !reviewableProfile(mentor, persisted?.id)) throw localError("ไม่สามารถตรวจสอบข้อมูลพี่เลี้ยงได้");
    if (compare) {
      latest = mentor;
      latestDetails.textContent = `${mentor.first_name} ${mentor.last_name} · ${mentor.position} · ${mentor.email}`;
      latestPanel.hidden = false;
      setState("ready", "ตรวจสอบข้อมูลล่าสุดด้านล่าง ร่างเดิมยังอยู่และจะไม่ถูกส่งซ้ำ");
      return;
    }
    persisted = mentor;
    reviewRequired = false;
    fillProfile(mentor);
    fillStudentContext(mentor.student || {});
    content.hidden = false;
    setState("ready", `ข้อมูลยังไม่ยืนยัน ${readyMessage}`);
  } catch (error) {
    if (opened === token) showError(error, { preview: true });
  } finally {
    busy = false;
    controls();
  }
}

function readConflict() {
  if (reviewRequired && persisted && token && !latest && !busy && !modal) void loadVerification({ compare: true });
}

async function saveProfile(event) {
  event.preventDefault();
  if (!token || !persisted || reviewRequired || busy || modal || !dirty()) return;
  const profile = readForm();
  if (!validForm(profile)) return;
  profile.email = profile.email.toLowerCase();
  const before = persisted, opened = token, emailChanged = profile.email !== before.email;
  busy = true;
  controls();
  setButtonLoading(saveButton, true, "กำลังบันทึก...", "บันทึกการแก้ไข");
  setState("loading", "กำลังบันทึกข้อมูลพี่เลี้ยง...");
  try {
    const replacement = emailChanged ? null : await replacementCapability();
    const result = await updateMentorProfile(opened, { ...profile, expected_version: before.profile_version,
      ...(replacement ? { replacement_token_hash: replacement.hash } : {}) });
    if (opened !== token || before !== persisted) return;
    const data = result?.data, mentor = data?.mentor;
    if (result?.success !== true || data?.verification_delivery !== (emailChanged ? "new_email" : "in_page")
      || (emailChanged ? typeof data.verification_email_sent !== "boolean"
        : !reviewableProfile(mentor, before.id) || !sameProfile(profile, mentor))) {
      reviewRequired = true;
      throw localError("ระบบยังไม่ยืนยันผลการบันทึก กรุณาตรวจสอบจากลิงก์ล่าสุดหรือให้นักศึกษาส่งใหม่");
    }
    token = emailChanged ? null : replacement.value;
    if (emailChanged) {
      persisted = null;
      fillProfile(null);
      fillStudentContext(null);
      content.hidden = true;
      setState(data.verification_email_sent ? "ready" : "error", data.verification_email_sent
        ? "บันทึกข้อมูลแล้ว กรุณาเปิดลิงก์ยืนยันจากอีเมลใหม่ ข้อมูลยังไม่ผ่านการยืนยัน"
        : "บันทึกข้อมูลแล้ว แต่ส่งอีเมลยืนยันไม่สำเร็จ กรุณาให้นักศึกษาส่งลิงก์ใหม่จากหน้าข้อมูลพี่เลี้ยง");
      if (document.activeElement === document.body) $("pageTitle").focus();
    } else {
      persisted = mentor;
      fillProfile(mentor);
      setState("ready", `บันทึกการแก้ไขแล้ว แต่ยังไม่ได้ยืนยัน ${readyMessage}`);
    }
  } catch (error) {
    if (opened === token) showError(error);
  } finally {
    busy = false;
    setButtonLoading(saveButton, false, "", "บันทึกการแก้ไข");
    controls();
  }
}

async function submitConfirmation(reviewed, opened) {
  if (busy || reviewRequired || !opened || token !== opened || persisted !== reviewed || dirty()) return;
  busy = true;
  controls();
  setButtonLoading(confirmButton, true, "กำลังยืนยัน...", "ยืนยันข้อมูล");
  setState("loading", "กำลังยืนยันข้อมูลพี่เลี้ยง...");
  try {
    const result = await confirmMentorVerification(opened, reviewed.profile_version);
    if (opened !== token || persisted !== reviewed) return;
    const mentor = result?.data?.mentor;
    if (result?.success !== true || mentor?.id !== reviewed.id || mentor.status !== "verified"
      || !mentor.verified_at || !sameProfile(mentor, reviewed)) {
      reviewRequired = true;
      throw localError("ระบบยังไม่ยืนยันผลสำหรับข้อมูลชุดนี้ กรุณาตรวจสอบสถานะกับนักศึกษาก่อนยืนยันซ้ำ");
    }
    token = persisted = null;
    $("verifiedMentorName").textContent = `${mentor.first_name} ${mentor.last_name}`;
    $("verifiedMentorEmail").textContent = mentor.email;
    $("verifiedMentorPosition").textContent = mentor.position;
    fillProfile(null);
    form.hidden = true;
    $("verificationActions").hidden = true;
    $("mentorVerifiedSummary").hidden = closeButton.hidden = false;
    setState("verified", "ยืนยันข้อมูลเรียบร้อยแล้ว");
    showToast("ยืนยันข้อมูลพี่เลี้ยงเรียบร้อยแล้ว", "success");
  } catch (error) {
    if (opened === token) showError(error);
  } finally {
    busy = false;
    setButtonLoading(confirmButton, false, "", "ยืนยันข้อมูล");
    controls();
  }
}

function confirmProfile() {
  if (!token || !persisted || busy || modal || reviewRequired) return;
  if (dirty()) { setState("error", unsavedMessage); return; }
  const reviewed = persisted, opened = token;
  const opener = document.activeElement;
  modal = true;
  controls();
  showConfirmModal({ title: "ยืนยันข้อมูลพี่เลี้ยง", message: "โปรดตรวจสอบข้อมูลให้ถูกต้องก่อนยืนยัน การยืนยันนี้ไม่สามารถย้อนกลับได้",
    confirmLabel: "ยืนยันข้อมูล", loadingLabel: "กำลังยืนยัน...", className: "week6-mentor-confirm", variant: "primary", returnFocus: opener,
    fallbackFocus: () => !closeButton.hidden ? closeButton : $("pageTitle"),
    onClose: () => { modal = false; controls(); readConflict(); }, onConfirm: () => submitConfirmation(reviewed, opened) });
}

function closeVerification() {
  try { window.close(); } catch { /* Browsers may only close script-opened tabs. */ }
  setState("verified", "ยืนยันข้อมูลเรียบร้อยแล้ว หากหน้าต่างยังเปิดอยู่ กรุณาปิดแท็บนี้ได้เลย");
}

function start() {
  const url = new URL(window.location.href), fragment = new URLSearchParams(url.hash.slice(1));
  const appointment = fragment.get("appointment_token"), review = fragment.get("review_token");
  const personal = [...fragment.getAll("token"), ...url.searchParams.getAll("token")];
  if (appointment || review || personal.length) {
    url.searchParams.delete("token");
    window.history.replaceState(null, "", url.pathname + url.search);
  }
  if (appointment) return initMentorSupervision(appointment);
  if (review) return initMentorInternshipReview(review);

  document.querySelector(".mentor-verification-page").dataset.workflow = "verification";
  token = personal.length === 1 && isHex(personal[0]) ? personal[0] : null;
  form.addEventListener("submit", saveProfile);
  form.addEventListener("input", event => {
    event.target.removeAttribute("aria-invalid");
    event.target.removeAttribute("aria-errormessage");
    if (!token || !persisted || reviewRequired || busy || modal) return;
    const changed = dirty();
    if (confirmButton.disabled !== changed) setState("ready", changed ? unsavedMessage : readyMessage);
    controls();
  });
  confirmButton.addEventListener("click", confirmProfile);
  discardButton.addEventListener("click", () => {
    if (!reviewRequired || !latest || !persisted || !token || busy || modal) return;
    const reviewed = latest, opened = token;
    modal = true;
    controls();
    showConfirmModal({ title: "ทิ้งร่างข้อมูลพี่เลี้ยง?", message: "จะทิ้งเฉพาะข้อมูลที่ยังไม่ได้บันทึกและใช้ข้อมูลล่าสุดของรายการนี้",
      confirmLabel: "ทิ้งร่าง", className: "week6-mentor-confirm", returnFocus: discardButton,
      fallbackFocus: () => content.hidden ? $("pageTitle") : inputs.email,
      onClose: () => { modal = false; controls(); }, onConfirm: () => {
        if (token !== opened || latest !== reviewed || persisted?.id !== reviewed.id) return;
        persisted = reviewed;
        fillProfile(reviewed);
        fillStudentContext(reviewed.student || {});
        clearLatest();
        reviewRequired = false;
        setState("ready", readyMessage);
      } });
  });
  closeButton.addEventListener("click", closeVerification);
  if (token) loadVerification();
  else {
    controls();
    setState("error", "ไม่พบลิงก์ยืนยันข้อมูลพี่เลี้ยงที่ใช้ได้ กรุณาเปิดลิงก์ล่าสุดจากอีเมล");
  }
}
start();
