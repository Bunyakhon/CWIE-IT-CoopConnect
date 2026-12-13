import { mountRecruitmentCaptcha } from './recruitmentCaptcha.js';
import { createRecruitJobCard, syncRecruitJobCategory } from './recruitJobFields.js';
import { mountRecruitAddressSearch } from './recruitProvince.js';
import { setButtonLoading, showToast } from "../ui/feedback.js";
import { submitRecruitment, resendRecruitmentVerification } from "../api/recruitStudent.api.js";

const recruitForm = document.getElementById("recruitForm");
const jobCards = document.getElementById("jobCards");
const addJobButton = document.getElementById("addJobButton");
const submitButton = document.getElementById("recruitSubmitButton");
const turnstileContainer = document.getElementById("turnstileContainer");
const turnstileStatus = document.getElementById("turnstileStatus");
const submissionStatus = document.getElementById("recruitSubmissionStatus");
const sidebar = document.querySelector('.recruit-sidebar');
const pageHeader = document.querySelector('.navbar');
const summaryJobCount = document.getElementById('recruitJobCount');
const summaryQuotaCount = document.getElementById('recruitQuotaCount');
const completionProgress = document.getElementById('recruitCompletionProgress');
const completionPercent = document.getElementById('recruitCompletionPercent');
const completionMessage = document.getElementById('recruitCompletionMessage');
const summaryAnnouncement = document.getElementById('recruitSummaryAnnouncement');
const MAX_JOB_POSTINGS = 10;
const addressComboboxes = mountRecruitAddressSearch(recruitForm);

let nextJobCardKey = 1;
let isSubmitting = false;
let submissionRecorded = false;
// One random key per form, kept through transport failures and manual CAPTCHA
// retries. It is never logged or replaced just because a response was lost.
let submissionKey;
let captchaReady = false, formIsComplete = false, companyIsComplete = false;
let summaryAnnouncementTimer, lastSummaryAnnouncement = '';
const captcha = mountRecruitmentCaptcha(turnstileContainer, turnstileStatus, {
  onStateChange: ({ ready }) => { captchaReady = ready; updateRecruitSummary(); },
});

function syncSubmitButton(ready = captchaReady) {
  captchaReady = ready;
  const disabled = isSubmitting || submissionRecorded || !ready || !formIsComplete;
  submitButton.disabled = disabled;
  submitButton.setAttribute('aria-disabled', String(disabled));
  const message = submissionRecorded ? 'บันทึกข้อมูลแล้ว โปรดตรวจสอบสถานะการยืนยันอีเมล'
    : isSubmitting ? 'กำลังส่งข้อมูล กรุณารอสักครู่'
      : !companyIsComplete ? 'กรุณากรอกข้อมูลสถานประกอบการให้ครบถ้วน'
        : !formIsComplete ? 'กรุณากรอกข้อมูลตำแหน่งงานให้ครบถ้วน'
          : !ready ? 'ข้อมูลครบแล้ว กรุณายืนยันความปลอดภัยก่อนส่งข้อมูล'
            : 'ข้อมูลครบและยืนยันความปลอดภัยแล้ว พร้อมส่งข้อมูล';
  if (completionMessage.textContent !== message) completionMessage.textContent = message;
}

function isCompleteControl(control) {
  // Reading validity does not emit invalid events or add errors while typing.
  return !control.disabled && control.value.trim() !== '' && control.validity.valid && control.getAttribute('aria-invalid') !== 'true';
}

function updateRecruitSummary() {
  addressComboboxes.syncValidity();
  const companyControls = [...recruitForm.querySelectorAll('[data-company-field][required]')];
  const cards = [...jobCards.querySelectorAll('.recruit-job-card')];
  let completeCount = companyControls.filter(isCompleteControl).length;
  let requiredCount = companyControls.length;
  let quotaTotal = 0n;
  companyIsComplete = completeCount === companyControls.length;
  cards.forEach(card => {
    syncRecruitJobCategory(card);
    const fields = [...card.querySelectorAll('[data-job-field][required]')];
    completeCount += fields.filter(isCompleteControl).length;
    requiredCount += fields.length + 1;
    const workModes = card.querySelector('[data-job-work-modes]');
    if (workModes.querySelector('[data-work-mode]:checked') && !workModes.classList.contains('is-invalid')) completeCount += 1;
    const quota = card.querySelector('[data-job-field="quota"]');
    if (isCompleteControl(quota) && Number.isSafeInteger(quota.valueAsNumber) && quota.valueAsNumber > 0) {
      quotaTotal += BigInt(quota.valueAsNumber);
    }
  });
  formIsComplete = cards.length >= 1 && cards.length <= MAX_JOB_POSTINGS && completeCount === requiredCount;
  const percentage = requiredCount ? Math.round(completeCount / requiredCount * 100) : 0;
  const countText = cards.length.toLocaleString('th-TH'), quotaText = quotaTotal.toLocaleString('th-TH');
  if (summaryJobCount.textContent !== countText) summaryJobCount.textContent = countText;
  if (summaryQuotaCount.textContent !== quotaText) summaryQuotaCount.textContent = quotaText;
  if (completionProgress.value !== percentage) completionProgress.value = percentage;
  const percentageText = `${percentage}%`;
  if (completionPercent.textContent !== percentageText) {
    completionPercent.textContent = percentageText;
    completionProgress.setAttribute('aria-valuetext', `ข้อมูลครบ ${percentage} เปอร์เซ็นต์`);
  }
  syncSubmitButton();
  const announcement = `${countText} ตำแหน่ง รับรวม ${quotaText} คน ข้อมูลครบ ${percentage} เปอร์เซ็นต์`;
  if (announcement !== lastSummaryAnnouncement) {
    clearTimeout(summaryAnnouncementTimer);
    if (lastSummaryAnnouncement) summaryAnnouncementTimer = setTimeout(() => {
      if (summaryAnnouncement.textContent !== announcement) summaryAnnouncement.textContent = announcement;
    }, 700);
    lastSummaryAnnouncement = announcement;
  }
}

function updateSidebarStickiness() {
  const offset = Math.ceil(pageHeader.getBoundingClientRect().height) + 20;
  sidebar.style.setProperty('--recruit-sticky-offset', `${offset}px`);
  const fitsViewport = sidebar.getBoundingClientRect().height + offset + 20 <= window.innerHeight;
  sidebar.classList.toggle('is-sticky', window.matchMedia('(min-width: 1280px)').matches && fitsViewport);
}
const resendButton = document.createElement("button");
resendButton.type = "button";
resendButton.className = "recruit-verification-home";
resendButton.textContent = "ส่งอีเมลยืนยันอีกครั้ง";
resendButton.hidden = true;
submissionStatus.after(resendButton);
resendButton.addEventListener("click", async () => {
  resendButton.disabled = true;
  try {
    const result = await resendRecruitmentVerification();
    if (result.emailSent !== true) throw Object.assign(new Error('Email not confirmed'), { data: { code: 'VERIFICATION_EMAIL_UNAVAILABLE' } });
    showSubmissionStatus("ส่งอีเมลยืนยันแล้ว กรุณาตรวจสอบกล่องจดหมายและใช้ลิงก์จากอีเมลฉบับล่าสุด");
  } catch (error) {
    showSubmissionStatus(error.status === 429
      ? "ส่งอีเมลซ้ำบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่"
      : error.data?.code === 'RECRUITMENT_RESEND_ORIGIN'
        ? 'ยังส่งอีเมลซ้ำไม่ได้ เนื่องจาก Origin ไม่ตรงกับการตั้งค่า กรุณาใช้ localhost ตามที่กำหนดหรือติดต่อผู้ดูแล'
      : error.status === 401 || error.status === 410
        ? "ไม่สามารถส่งซ้ำได้ กรุณาตรวจสอบอีเมลฉบับล่าสุดหรือติดต่อผู้ดูแลระบบ"
        : "ยังส่งอีเมลไม่ได้ กรุณาลองอีกครั้งภายหลัง โดยไม่ต้องส่งแบบฟอร์มซ้ำ", "warning");
  } finally {
    resendButton.disabled = false;
  }
});

function setTurnstileStatus(message = "") {
  captcha.setMessage(message);
}

function showSubmissionStatus(message, type = "success") {
  submissionStatus.textContent = message;
  submissionStatus.hidden = false;
  submissionStatus.classList.toggle("is-warning", type === "warning");
}

function getJobCardKey() {
  const key = `job-${nextJobCardKey}`;
  nextJobCardKey += 1;
  return key;
}

function createJobCard() {
  return createRecruitJobCard({
    key: getJobCardKey(),
    onRemove: updateJobCardLabels,
    onChange: control => {
      clearFieldError(control);
      const card = control.closest('.recruit-job-card');
      if (control.matches('[data-work-mode]')) validateWorkModes(card);
    },
  });
}

function updateJobCardLabels() {
  const cards = [...jobCards.querySelectorAll(".recruit-job-card")];

  cards.forEach((card, index) => {
    card.querySelector(".recruit-job-card__title").textContent = `ตำแหน่งที่ ${index + 1}`;
    const remove = card.querySelector('.recruit-remove-job');
    remove.hidden = cards.length === 1;
    remove.setAttribute('aria-label', `ลบตำแหน่งที่ ${index + 1}`);
  });
  addJobButton.disabled = cards.length >= MAX_JOB_POSTINGS;
  addJobButton.setAttribute("aria-disabled", String(cards.length >= MAX_JOB_POSTINGS));
  updateRecruitSummary();
}

function getFieldContainer(control) {
  return control.closest(".recruit-field");
}

function setFieldError(control, message) {
  const field = getFieldContainer(control);

  if (!field) {
    return;
  }

  field.classList.add("is-invalid");
  const error = field.querySelector(".recruit-field__error");
  if (error) {
    error.textContent = message;
  }
  control.setAttribute("aria-invalid", "true");
}

function clearFieldError(control) {
  const field = getFieldContainer(control);

  if (!field) {
    return;
  }

  field.classList.remove("is-invalid");
  field.querySelector(".recruit-field__error").textContent = "";
  control.removeAttribute("aria-invalid");
}

function validationMessage(control) {
  if (control.validity.valueMissing) {
    return "กรุณากรอกข้อมูลในช่องนี้";
  }
  if (control.matches('[data-recruit-address]') && control.validity.customError) {
    return control.validationMessage;
  }
  if (control.matches('[data-job-field="category"]') && control.validity.customError) return control.validationMessage;
  if (control.validity.typeMismatch) {
    return "กรุณากรอกรูปแบบข้อมูลให้ถูกต้อง";
  }
  if (control.validity.rangeUnderflow || control.validity.stepMismatch) {
    return "กรุณาระบุจำนวนเต็มอย่างน้อย 1";
  }
  return "กรุณาตรวจสอบข้อมูลอีกครั้ง";
}

function validateControl(control) {
  if (control.matches('[data-recruit-address]')) addressComboboxes.commit(control);
  if (control.matches('[data-job-field="category"]')) syncRecruitJobCategory(control.closest('.recruit-job-card'));
  clearFieldError(control);

  // Disabled descendants are still required for this form's complete address.
  if (control.disabled) return !control.required;

  if (control.checkValidity()) {
    return true;
  }

  setFieldError(control, validationMessage(control));
  return false;
}

function validateWorkModes(card) {
  const group = card.querySelector("[data-job-work-modes]");
  const modes = [...group.querySelectorAll("[data-work-mode]")];
  const hasSelection = modes.some((mode) => mode.checked);

  group.classList.toggle("is-invalid", !hasSelection);
  group.querySelector(".recruit-field__error").textContent = hasSelection
    ? ""
    : "กรุณาเลือกรูปแบบการทำงานอย่างน้อย 1 รูปแบบ";
  modes.forEach((mode) => {
    mode.setAttribute('aria-invalid', String(!hasSelection));
  });

  return hasSelection;
}

function validateRecruitForm() {
  const companyIsValid = [...recruitForm.querySelectorAll("[data-company-field]")]
    .map(validateControl)
    .every(Boolean);
  const cardResults = [...jobCards.querySelectorAll(".recruit-job-card")].map((card) => {
    const fieldsAreValid = [...card.querySelectorAll("[data-job-field]")]
      .map(validateControl)
      .every(Boolean);
    const modesAreValid = validateWorkModes(card);
    return fieldsAreValid && modesAreValid;
  });

  return companyIsValid && cardResults.every(Boolean);
}

function valueFromForm(name) {
  return recruitForm.elements.namedItem(name).value.trim();
}

const companyFieldNames = {
  name: "companyName",
  email: "companyEmail",
  phone: "companyPhone",
  addressNo: "addressNo",
  moo: "companyMoo",
  subdistrict: "companySubdistrict",
  district: "companyDistrict",
  province: "companyProvince",
};

function applyBackendValidationErrors(errors = []) {
  errors.forEach(({ path }) => {
    const companyMatch = /^company\.([A-Za-z]+)$/.exec(path);
    if (companyMatch && companyFieldNames[companyMatch[1]]) {
      setFieldError(
        recruitForm.elements.namedItem(companyFieldNames[companyMatch[1]]),
        "ข้อมูลในช่องนี้ไม่ถูกต้อง",
      );
      return;
    }

    const jobMatch = /^jobPostings\[(\d+)\]\.([A-Za-z]+)(?:\[\d+\])?$/.exec(path);
    if (jobMatch) {
      const card = jobCards.querySelectorAll(".recruit-job-card")[Number(jobMatch[1])];
      if (!card) return;
      const field = jobMatch[2];
      const control = field === "workModes"
        ? card.querySelector("[data-job-work-modes]")
        : card.querySelector(`[data-job-field="${field}"]`);
      if (control) setFieldError(control, "ข้อมูลในช่องนี้ไม่ถูกต้อง");
      return;
    }

    if (path === "captchaToken") {
      setTurnstileStatus("กรุณายืนยันความปลอดภัยก่อนส่งข้อมูล");
    }
  });
}

function displaySubmissionError(error) {
  const status = error.status;
  const code = error.data?.code;
  const report = message => { showSubmissionStatus(message, 'warning'); showToast(message, 'error'); };
  if (['CAPTCHA_INVALID', 'CAPTCHA_EXPIRED_OR_USED', 'CAPTCHA_UNAVAILABLE'].includes(code)) {
    report(code === 'CAPTCHA_UNAVAILABLE' ? 'ระบบตรวจสอบความปลอดภัยยังไม่พร้อม กรุณาลองยืนยันใหม่ภายหลัง'
      : code === 'CAPTCHA_EXPIRED_OR_USED' ? 'การยืนยันหมดอายุหรือถูกใช้แล้ว กรุณายืนยันความปลอดภัยใหม่'
        : 'การยืนยันความปลอดภัยไม่ผ่าน กรุณายืนยันใหม่');
    return;
  }
  if (code === 'RECRUITMENT_CATEGORY_SCHEMA_MISMATCH') {
    report('ฐานข้อมูลยังไม่รองรับหมวดงานใหม่ กรุณาติดต่อผู้ดูแลระบบ ข้อมูลที่กรอกไว้ยังคงอยู่'); return;
  }
  if (code === 'SUBMISSION_KEY_CONFLICT') {
    report('คำขอเดิมถูกบันทึกด้วยข้อมูลชุดอื่นแล้ว กรุณาตรวจสอบอีเมลหรือใช้ข้อมูลเดิมในการลองส่งอีกครั้ง ห้ามเปิดฟอร์มใหม่เพื่อส่งซ้ำ'); return;
  }
  if (code === 'RECRUITMENT_RESPONSE_INVALID') {
    report('ได้รับผลตอบกลับที่ไม่ถูกต้อง ยังยืนยันผลการบันทึกไม่ได้ กรุณาลองส่งด้วยคำขอเดิมหลังยืนยันความปลอดภัยใหม่'); return;
  }
  if (['ECONNABORTED', 'ETIMEDOUT'].includes(error.code)) {
    report('หมดเวลารอผลจากระบบ ยังยืนยันผลการบันทึกไม่ได้ ข้อมูลยังอยู่ กรุณายืนยันความปลอดภัยใหม่แล้วลองส่งด้วยคำขอเดิม'); return;
  }
  if (!status) {
    report('ติดต่อ Backend ไม่ได้หรือเบราว์เซอร์ไม่อนุญาตคำขอ ยังยืนยันผลการบันทึกไม่ได้ กรุณาตรวจสอบเครือข่ายและลองส่งด้วยคำขอเดิม'); return;
  }
  if (status === 400) {
    if (Array.isArray(error.data?.errors)) {
      applyBackendValidationErrors(error.data.errors);
      report("กรุณาตรวจสอบข้อมูลที่ระบุในแบบฟอร์ม");
    } else {
      report("รูปแบบคำขอไม่ถูกต้อง กรุณาตรวจสอบข้อมูลหรือเวอร์ชันหน้าเว็บกับ Backend");
    }
    return;
  }
  if (status === 403) {
    report(code === 'CORS_ORIGIN' ? 'Origin ของหน้าเว็บไม่ได้รับอนุญาต กรุณาใช้ localhost ที่กำหนดหรือติดต่อผู้ดูแล'
      : 'Backend ไม่อนุญาตคำขอนี้ กรุณาตรวจสอบสิทธิ์หรือการตั้งค่า Origin');
    return;
  }
  if (status === 429) {
    const retryAfter = Number(error.retryAfter);
    const suffix = Number.isFinite(retryAfter) && retryAfter > 0
      ? ` กรุณาลองใหม่ในอีกประมาณ ${retryAfter} วินาที`
      : " กรุณารอสักครู่แล้วลองใหม่";
    report(`ส่งคำขอบ่อยเกินไป${suffix}`);
    return;
  }
  if (status === 503) {
    if (code === 'RECRUITMENT_DISABLED' || error.data?.message === "Recruitment submission is temporarily unavailable") {
      report("ระบบรับสมัครยังไม่เปิดใช้งานในขณะนี้");
    } else if (code === 'RECRUITMENT_DATABASE_UNAVAILABLE') {
      report('ระบบเชื่อมต่อฐานข้อมูลไม่ได้ในขณะนี้ กรุณาลองส่งด้วยคำขอเดิมภายหลัง');
    } else {
      report("Backend ยังไม่พร้อมประมวลผลคำขอ กรุณาลองส่งด้วยคำขอเดิมภายหลัง");
    }
    return;
  }
  if (status && status >= 500) {
    report(code === 'RECRUITMENT_DATABASE_ERROR' ? 'เกิดข้อผิดพลาดขณะบันทึกฐานข้อมูล กรุณาลองส่งด้วยคำขอเดิมหรือติดต่อผู้ดูแล'
      : 'Backend ประมวลผลคำขอผิดพลาด กรุณาลองส่งด้วยคำขอเดิมหรือติดต่อผู้ดูแล');
    return;
  }
  report(status === 413 ? 'ข้อมูลคำขอมีขนาดใหญ่เกินที่ Backend รับได้ กรุณาลดรายละเอียดงาน'
    : status === 404 ? 'ไม่พบ API รับข้อมูล กรุณาตรวจสอบเวอร์ชัน Backend และ API URL'
      : 'Backend ไม่สามารถรับคำขอได้ กรุณาตรวจสอบข้อมูลแล้วลองใหม่');
}

function diagnoseSubmission(stage, { status = null, code = null, submissionState = 'unknown' } = {}) {
  if (!import.meta.env.DEV) return;
  // No URL parameters, payload, identity, keys or raw error objects.
  const allowedCodes = ['SUBMISSION_RECORDED', 'SUBMISSION_ALREADY_RECORDED', 'SUBMISSION_KEY_CONFLICT',
    'VERIFICATION_EMAIL_UNAVAILABLE', 'RECRUITMENT_VALIDATION', 'RECRUITMENT_CATEGORY_SCHEMA_MISMATCH',
    'RECRUITMENT_DATABASE_UNAVAILABLE', 'RECRUITMENT_DATABASE_ERROR', 'RECRUITMENT_SERVER_ERROR',
    'RECRUITMENT_RESPONSE_INVALID', 'RECRUITMENT_DISABLED', 'CAPTCHA_INVALID', 'CAPTCHA_EXPIRED_OR_USED',
    'CAPTCHA_UNAVAILABLE', 'CORS_ORIGIN', 'ECONNABORTED', 'ETIMEDOUT', 'ERR_NETWORK', 'ERR_CANCELED',
    'ERR_BAD_RESPONSE', 'ERR_BAD_REQUEST'];
  const safeCode = allowedCodes.includes(code) ? code : null;
  console.debug('[Recruitment submission]', { endpoint: '/api/job-submissions', stage, status, code: safeCode, submissionState });
}

export function buildRecruitPayload(token = captcha.token) {
  return {
    submissionKey: submissionKey ||= crypto.randomUUID(),
    company: {
      name: valueFromForm("companyName"),
      email: valueFromForm("companyEmail"),
      phone: valueFromForm("companyPhone"),
      addressNo: valueFromForm("addressNo"),
      moo: valueFromForm("companyMoo"),
      subdistrict: valueFromForm("companySubdistrict"),
      district: valueFromForm("companyDistrict"),
      province: valueFromForm("companyProvince"),
    },
    jobPostings: [...jobCards.querySelectorAll(".recruit-job-card")].map((card) => ({
      title: card.querySelector('[data-job-field="title"]').value.trim(),
      category: card.querySelector('[data-job-field="category"]').value,
      description: card.querySelector('[data-job-field="description"]').value.trim(),
      quota: Number(card.querySelector('[data-job-field="quota"]').value),
      compensation: card.querySelector('[data-job-field="compensation"]').value.trim(),
      workDaysPerWeek: Number(card.querySelector('[data-job-field="workDaysPerWeek"]').value),
      workModes: [...card.querySelectorAll("[data-work-mode]:checked")].map((mode) => mode.value),
    })),
    captchaToken: token,
  };
}

addJobButton.addEventListener("click", () => {
  if (jobCards.querySelectorAll(".recruit-job-card").length >= MAX_JOB_POSTINGS) {
    showToast("เพิ่มตำแหน่งงานได้ไม่เกิน 10 ตำแหน่ง", "error");
    return;
  }
  jobCards.append(createJobCard());
  updateJobCardLabels();
  jobCards.lastElementChild.querySelector('[data-job-field="title"]').focus();
});

recruitForm.querySelectorAll("[data-company-field]").forEach((control) => {
  const error = getFieldContainer(control)?.querySelector('.recruit-field__error');
  if (error) {
    error.id = `${control.id}-error`;
    control.setAttribute('aria-describedby', error.id);
  }
  control.addEventListener("input", () => clearFieldError(control));
  control.addEventListener("change", () => clearFieldError(control));
});

recruitForm.addEventListener('input', updateRecruitSummary);
recruitForm.addEventListener('change', updateRecruitSummary);
recruitForm.addEventListener('focusout', event => {
  const control = event.target;
  if (control.matches('[data-company-field][required], [data-job-field][required]')) validateControl(control);
  const workModes = control.closest('[data-job-work-modes]');
  if (workModes && !workModes.contains(event.relatedTarget)) validateWorkModes(workModes.closest('.recruit-job-card'));
  updateRecruitSummary();
});

recruitForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  if (isSubmitting || submissionRecorded) {
    return;
  }

  if (!validateRecruitForm()) {
    updateRecruitSummary();
    showToast("กรุณาตรวจสอบข้อมูลที่จำเป็นในแบบฟอร์ม", "error");
    recruitForm.querySelector(".is-invalid input, .is-invalid select, .is-invalid textarea")?.focus();
    return;
  }

  const captchaToken = captcha.takeToken();
  if (!captchaToken) {
    setTurnstileStatus("กรุณายืนยันความปลอดภัยก่อนส่งข้อมูล");
    (turnstileStatus.querySelector('button:not([hidden])') || turnstileContainer.querySelector('iframe'))?.focus();
    return;
  }

  isSubmitting = true;
  setButtonLoading(submitButton, true, "กำลังส่งข้อมูล...", "ส่งข้อมูลสำหรับยืนยันอีเมล");
  syncSubmitButton(false);
  let captchaErrorCode = '';
  try {
    diagnoseSubmission('request', { submissionState: 'sending' });
    const result = await submitRecruitment(buildRecruitPayload(captchaToken));
    diagnoseSubmission('response', { status: result.status, code: result.data.code, submissionState: 'recorded' });
    submissionRecorded = true;
    resendButton.hidden = !result.data.verificationRequired;

    if (result.data.alreadyRecorded) {
      showSubmissionStatus(result.data.verificationRequired
        ? 'คำขอนี้ถูกบันทึกไว้แล้ว ระบบไม่ได้สร้างข้อมูลซ้ำ กรุณาตรวจสอบอีเมล หรือกดส่งอีเมลยืนยันอีกครั้ง'
        : result.data.submission.status === 'verified' ? 'คำขอนี้ถูกบันทึกและยืนยันอีเมลแล้ว ระบบไม่ได้สร้างข้อมูลซ้ำ'
          : 'คำขอนี้ถูกบันทึกไว้แล้ว และไม่ได้อยู่ในสถานะรอยืนยันอีเมล กรุณาตรวจสอบสถานะกับผู้ดูแล', 'warning');
    } else if (result.data.emailSent === true) {
      showSubmissionStatus(
        "ส่งข้อมูลเรียบร้อยแล้ว กรุณาตรวจสอบอีเมลของสถานประกอบการเพื่อยืนยันก่อนเข้าสู่ขั้นตอนตรวจสอบ",
      );
      showToast("ส่งข้อมูลเรียบร้อยแล้ว กรุณาตรวจสอบอีเมลเพื่อยืนยัน", "success");
    } else {
      showSubmissionStatus(
        "ระบบบันทึกข้อมูลเรียบร้อยแล้ว แต่ยังส่งอีเมลยืนยันไม่ได้ในขณะนี้ กรุณาอย่าส่งแบบฟอร์มซ้ำ",
        "warning",
      );
      showToast("ระบบบันทึกข้อมูลแล้ว แต่การส่งอีเมลยืนยันยังขัดข้อง", "error");
    }
  } catch (error) {
    diagnoseSubmission(error.data?.stage && ['validation', 'captcha', 'database', 'recovery', 'availability', 'email'].includes(error.data.stage)
      ? error.data.stage : 'response', { status: error.status || null, code: error.data?.code || error.code,
      submissionState: ['not_recorded', 'recorded_with_different_payload'].includes(error.data?.submissionState) ? error.data.submissionState : 'unknown' });
    captchaErrorCode = error.data?.code || '';
    displaySubmissionError(error);
    updateRecruitSummary();
  } finally {
    isSubmitting = false;
    setButtonLoading(submitButton, false, "กำลังส่งข้อมูล...", "ส่งข้อมูลสำหรับยืนยันอีเมล");
    if (submissionRecorded) {
      captcha.dispose();
      turnstileContainer.hidden = true;
      turnstileStatus.classList.remove('is-verification-required');
      turnstileStatus.textContent = 'บันทึกคำขอแล้ว โปรดตรวจสอบสถานะการยืนยันอีเมล';
      turnstileStatus.dataset.state = 'submitted';
      submitButton.textContent = "ส่งข้อมูลแล้ว";
    } else {
      const sendIcon = document.createElement('i');
      sendIcon.className = 'fa-solid fa-paper-plane'; sendIcon.setAttribute('aria-hidden', 'true');
      submitButton.prepend(sendIcon, ' ');
      captcha.reset({ code: captchaErrorCode, reason: 'submission-request-failed' });
    }
    syncSubmitButton(!!captcha.token);
  }
});

jobCards.append(createJobCard());
updateJobCardLabels();
syncSubmitButton(false);
captcha.show();
const layoutObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(updateSidebarStickiness) : null;
layoutObserver?.observe(pageHeader); layoutObserver?.observe(sidebar);
window.addEventListener('resize', updateSidebarStickiness);
updateSidebarStickiness();
window.addEventListener('pageshow', () => {
  addressComboboxes.refresh();
  syncSubmitButton(!!captcha.token); updateRecruitSummary(); updateSidebarStickiness();
});
window.addEventListener('pagehide', event => {
  clearTimeout(summaryAnnouncementTimer);
  if (!event.persisted) {
    addressComboboxes.dispose();
    captcha.dispose(); layoutObserver?.disconnect(); window.removeEventListener('resize', updateSidebarStickiness);
  }
});
