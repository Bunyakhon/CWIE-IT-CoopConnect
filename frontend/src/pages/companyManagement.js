import { jobCapacityNode } from './jobCapacityView.js';
import { companyRequest, setCompanyContext } from '../api/companyManagement.api.js';
import { createRecruitJobCard, readRecruitJobCard, fillRecruitJobCard } from './recruitJobFields.js';
import { mountCompanyCaptcha } from './companyManagementCaptcha.js';
import { showToast, showConfirmModal, setButtonLoading, mountContentModal } from '../ui/feedback.js';
import { mountStaffTeacherActions } from './staffTeacherActions.js';
import { staffIcon } from './staffIcons.js';
import { jobCategoryLabel } from '../data/jobCategories.js';
import { organizationIcon, mountOrganizationIcons } from './organizationUi.js';
import { mountRecruitAddressSearch, isRecruitAddressPath } from './recruitProvince.js';

const $ = id => document.getElementById(id);
const JOBS_PAGE_SIZE = 5;
// Keep the secret only in memory, and remove it before any requests/provider load.
const entryUrl = new URL(window.location.href);
let linkToken = new URLSearchParams(entryUrl.hash.slice(1)).get('management_token');
if (entryUrl.hash) history.replaceState(null, '', entryUrl.pathname + entryUrl.search);
mountOrganizationIcons();
const labels = { pending_email_verification: 'รอยืนยันอีเมล', pending_review: 'รอเจ้าหน้าที่พิจารณา', published: 'เผยแพร่แล้ว', rejected: 'ปฏิเสธ', withdrawn: 'ถอนแล้ว', expired: 'หมดอายุ' };
const modeLabels = { onsite: 'On-site', work_from_home: 'Work from Home', hybrid: 'Hybrid' };
for (const [id, icon] of [['previousPage', 'chevronLeft'], ['nextPage', 'chevronRight'], ['companyModalClose', 'close']]) $(id).prepend(staffIcon(document, icon));
const profileFields = [['name', 'ชื่อสถานประกอบการ', 255], ['phone', 'เบอร์โทรศัพท์', 32], ['addressNo', 'เลขที่', 50], ['moo', 'หมู่', 30], ['subdistrict', 'ตำบล / แขวง', 100], ['district', 'อำเภอ / เขต', 100], ['province', 'จังหวัด', 100]];
let current = null, generation = 0, mutationBusy = false, listBusy = false, dialogBusy = false, confirmOpen = false;
let linkCaptchaReady = false, dialogCaptchaReady = false;
let page = 1, listSerial = 0, summarySerial = 0, dialogSerial = 0, authSerial = 0, expiryTimer, dialogCaptcha, linkCaptcha;
let returnFocus = null, dialogDirty = false, closingSaved = false, lastSubmission = false;
let cancelConfirmation = null;
let profileAddress = null, linkRequestSubmitted = false, exchangeInvalid = false;
let resendBusy = false;
let filters = { q: '', status: '' }, pagination = null;
let channel;
try { channel = new BroadcastChannel('fitm-company-management'); } catch { /* Focus/expiry/poll guards remain active. */ }
const date = value => value ? new Date(value).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' }) : 'ไม่ระบุ';
const node = (tag, text, className) => { const el = document.createElement(tag); if (text !== undefined) el.textContent = text; if (className) el.className = className; return el; };
function button(text, action, className = 'company-button') {
  const el = node('button', text, className); el.type = 'button'; el.addEventListener('click', action); return el;
}
const modal = mountContentModal({ overlay: $('companyModalOverlay'), panel: $('companyModal'),
  canClose: () => {
    if (confirmOpen || (mutationBusy && !closingSaved)) return false;
    if (dialogDirty && !closingSaved) {
      queueMicrotask(() => { if (modal.isOpen && !confirmOpen) confirmDiscard(); });
      return false;
    }
    return true;
  },
  returnFocus: () => returnFocus, fallbackFocus: $('companyHeading'),
  onClose: () => {
    ++dialogSerial; dialogBusy = false;
    dialogCaptcha?.dispose(); dialogCaptcha = null; dialogCaptchaReady = false;
    profileAddress?.dispose(); profileAddress = null;
    $('companyModalBody').replaceChildren(); $('companyModalFooter').replaceChildren(); $('companyModalFooter').hidden = true;
    $('companyModalMessage').textContent = ''; dialogDirty = false; closingSaved = false; controls();
  } });
// Reuse F07's menu/keyboard/portal mechanics. This value is only a UI generation
// marker; the Company credential remains an unreadable HttpOnly cookie.
const actionMenu = mountStaffTeacherActions({ document, target: window,
  getToken: () => current ? `${current.company.id}:${generation}` : '',
  available: () => !!current && !modal.isOpen && !confirmOpen && !mutationBusy && !listBusy,
  onError: error => { if (!failure(error, $('jobsMessage'))) showToast(error.message, 'error'); } });
const confirmationParent = {
  suspend() { modal.suspend(); $('companyModalOverlay').classList.add('is-confirming'); },
  resume() { $('companyModalOverlay').classList.remove('is-confirming'); modal.resume(); },
  get isOpen() { return modal.isOpen; },
};
function syncCaptchaButton(control, ready, blocked) {
  if (!control) return;
  control.disabled = !ready || blocked;
  control.setAttribute('aria-disabled', String(control.disabled));
}
function controls() {
  const blocked = mutationBusy || confirmOpen || !current;
  for (const id of ['logoutButton', 'editProfileButton', 'addSubmissionButton', 'addSubmissionSecondary']) $(id).disabled = blocked;
  for (const control of $('jobFilters').elements) control.disabled = blocked || listBusy;
  $('previousPage').disabled = blocked || listBusy || !pagination || page <= 1;
  $('nextPage').disabled = blocked || listBusy || !pagination || page >= pagination.totalPages;
  for (const control of $('pageNumbers').querySelectorAll('button')) control.disabled = blocked || listBusy || !pagination;
  // Detail reads and CAPTCHA loading are cancellable; only confirmation/write
  // operations block closing. Closing invalidates the detail request's serial.
  $('companyModalClose').disabled = mutationBusy || confirmOpen;
  $('exchangeButton').disabled = mutationBusy || !linkToken || exchangeInvalid;
  $('requestAnotherLink').disabled = mutationBusy;
  for (const control of $('companyModalFooter').querySelectorAll('button')) control.disabled = mutationBusy || confirmOpen || (dialogBusy && !control.hasAttribute('data-editor-cancel'));
  for (const control of $('companyModalBody').querySelectorAll('.recruit-remove-job')) control.disabled = mutationBusy || confirmOpen;
  const addPosition = $('companyModalBody').querySelector('[data-job-add]');
  if (addPosition) addPosition.disabled = mutationBusy || confirmOpen || $('companyModalBody').querySelectorAll('.recruit-job-card').length >= 10;
  $('companyModalBody').setAttribute('aria-busy', String(dialogBusy || mutationBusy));
  $('resendLast').disabled = blocked;
  $('resendLast').setAttribute('aria-busy', String(resendBusy));
  $('resendLastLabel').textContent = resendBusy ? 'กำลังส่งอีเมล...' : 'ส่งอีเมลยืนยันอีกครั้ง';
  syncCaptchaButton($('linkForm').querySelector('button[type="submit"]'), linkCaptchaReady, mutationBusy || confirmOpen);
  syncCaptchaButton($('companyModalFooter').querySelector('[data-captcha-submit]'), dialogCaptchaReady, blocked || dialogBusy);
  if (blocked || listBusy || modal.isOpen) actionMenu.close();
}
function closeSaved() { closingSaved = true; dialogDirty = false; modal.close(); }
function resetWorkspace(message = '') {
  cancelConfirmation?.();
  ++generation; ++listSerial; ++summarySerial; ++dialogSerial; ++authSerial;
  clearTimeout(expiryTimer); current = null; setCompanyContext(null); pagination = null; lastSubmission = false; resendBusy = false;
  dialogBusy = confirmOpen = mutationBusy = false; closeSaved();
  $('companyDashboard').hidden = true; $('companyProfile').replaceChildren(); $('companyJobs').replaceChildren(); $('jobSummary').replaceChildren();
  $('logoutButton').hidden = true;
  $('companyName').textContent = ''; $('submissionMessage').textContent = ''; $('resendLast').hidden = true;
  $('submissionNotice').hidden = true; $('submissionNoticeTitle').textContent = '';
  $('pageNumbers').replaceChildren(); $('paginationText').textContent = '';
  $('companyVerification').textContent = ''; $('companySession').textContent = '';
  $('pageMessage').textContent = message; controls();
}
function showAccess(message = '') {
  resetWorkspace(message); linkToken = null;
  document.body.dataset.screen = 'access'; linkRequestSubmitted = false;
  $('companyAccess').dataset.state = 'awaiting';
  $('accessHeading').textContent = 'จัดการสถานประกอบการ';
  $('accessDescription').textContent = 'เข้าสู่พื้นที่จัดการด้วยอีเมล โดยไม่ใช้รหัสผ่าน';
  $('accessIcon').replaceChildren(organizationIcon(document, 'mail'));
  $('linkForm').hidden = false; $('requestAnotherLink').hidden = true; $('linkRequestInfo').hidden = false;
  $('linkMessage').textContent = '';
  $('companyExchange').hidden = true; $('companyAccess').hidden = false; $('sessionRetry').hidden = true;
  linkCaptcha?.dispose(); linkCaptchaReady = false;
  linkCaptcha = mountCompanyCaptcha($('linkCaptcha'), $('linkCaptchaMessage'), {
    onStateChange: ({ ready }) => { linkCaptchaReady = ready; controls(); },
  });
  linkCaptcha.show();
}
function failure(error, target = $('pageMessage')) {
  if (error.status === 401) {
    const knownExpired = current && new Date(current.expires_at).getTime() <= Date.now();
    showAccess(knownExpired ? 'สิทธิ์หมดอายุ กรุณาขอลิงก์ใหม่' : current ? 'สิทธิ์จัดการเดิมใช้ไม่ได้ กรุณาขอลิงก์ใหม่' : '');
    return true;
  }
  if (error.data?.code === 'COMPANY_CONTEXT_CHANGED') { showAccess(error.message); return true; }
  target.textContent = error.message || 'ดำเนินการไม่สำเร็จ กรุณาลองใหม่'; return false;
}
function validTicket(ticket) { return current && ticket === generation; }
function submissionNotice({ title, message, warning = false, canResend = false, icon = 'mailCheck' }) {
  if (!current || !lastSubmission) return;
  $('submissionNotice').dataset.tone = warning ? 'warning' : 'info';
  $('submissionNoticeTitle').textContent = title; $('submissionMessage').textContent = message;
  $('submissionNoticeIcon').replaceChildren(organizationIcon(document, warning ? 'warning' : icon));
  $('resendLast').hidden = !canResend; $('submissionNotice').hidden = false;
}
function drawProfile() {
  const company = current.company;
  $('companyName').textContent = company.name;
  $('companyVerification').textContent = `${company.email_verified_at ? 'ยืนยันอีเมลแล้ว' : 'ยังไม่ยืนยันอีเมล'} · ${company.email}`;
  $('companySession').textContent = `สิทธิ์บนอุปกรณ์นี้หมดอายุ ${date(current.expires_at)}`;
  const dl = $('companyProfile'); dl.replaceChildren();
  const address = [['เลขที่', company.addressNo], ['หมู่', company.moo], ['ตำบล / แขวง', company.subdistrict], ['อำเภอ / เขต', company.district], ['จังหวัด', company.province]]
    .filter(([, value]) => value !== null && value !== undefined && value !== '').map(([label, value]) => `${label} ${value}`).join(' ');
  for (const [label, value, className] of [['ชื่อสถานประกอบการ', company.name], ['โทรศัพท์', company.phone], ['ที่อยู่', address],
    [company.email_verified_at ? 'อีเมลที่ยืนยันแล้ว' : 'อีเมล', company.email, 'company-profile-email']]) {
    dl.append(node('dt', label), node('dd', value || 'ไม่ระบุ', className));
  }
}
async function loadSummary() {
  if (!current) return;
  const ticket = generation, serial = ++summarySerial;
  $('summaryMessage').textContent = 'กำลังโหลดสรุป...'; $('summaryRetry').hidden = true; $('jobSummary').setAttribute('aria-busy', 'true');
  const cells = [['total', 'ทั้งหมด'], ...Object.entries(labels)].map(([key, label]) => {
    const icons = { total: 'briefcase', pending_email_verification: 'mail', pending_review: 'clock', published: 'circleCheck', rejected: 'warning', withdrawn: 'close', expired: 'clock' };
    const item = node('article', undefined, 'company-summary-card'), count = node('strong', '—'), caption = node('span', label);
    item.dataset.status = key; item.append(organizationIcon(document, icons[key]), count, caption); return { key, item, count };
  });
  $('jobSummary').replaceChildren(...cells.map(cell => cell.item));
  try {
    const result = await companyRequest('/jobs/summary');
    if (!validTicket(ticket) || serial !== summarySerial) return;
    const counts = cells.map(cell => cell.key === 'total' ? result.total : result.counts?.[cell.key]);
    if (counts.some(value => !Number.isInteger(value) || value < 0)) throw Error('ข้อมูลสรุปประกาศไม่ครบถ้วน กรุณาลองโหลดอีกครั้ง');
    cells.forEach((cell, index) => { cell.count.textContent = counts[index].toLocaleString('th-TH'); });
    $('summaryMessage').textContent = '';
  } catch (error) { if (validTicket(ticket) && serial === summarySerial && !failure(error, $('summaryMessage'))) $('summaryRetry').hidden = false; }
  finally { if (serial === summarySerial) $('jobSummary').setAttribute('aria-busy', 'false'); }
}
function renderPageNumbers() {
  const container = $('pageNumbers'), restoreFocus = container.contains(document.activeElement);
  container.replaceChildren();
  if (!pagination || pagination.totalPages < 1) return;
  const total = pagination.totalPages;
  const pages = [...new Set([1, total, page - 1, page, page + 1])].filter(value => value >= 1 && value <= total).sort((a, b) => a - b);
  const appendPage = value => {
    const control = button(String(value), () => {
      if (current && pagination && !listBusy && !mutationBusy && !confirmOpen && value !== page) loadJobs(value);
    });
    control.setAttribute('aria-label', `หน้าที่ ${value}`);
    if (value === page) control.setAttribute('aria-current', 'page');
    container.append(control);
  };
  pages.forEach((value, index) => {
    const previous = pages[index - 1];
    if (value - previous === 2) appendPage(value - 1);
    else if (value - previous > 2) { const gap = node('span', '…', 'company-pagination-gap'); gap.setAttribute('aria-hidden', 'true'); container.append(gap); }
    appendPage(value);
  });
  if (restoreFocus) container.querySelector('[aria-current="page"]')?.focus({ preventScroll: true });
}
async function loadJobs(nextPage = page) {
  if (!current) return;
  const ticket = generation, serial = ++listSerial;
  listBusy = true; pagination = null; controls(); $('companyJobs').replaceChildren(); $('jobsRetry').hidden = true;
  $('jobsMessage').textContent = 'กำลังโหลดประกาศ...'; $('paginationText').textContent = ''; $('companyJobs').setAttribute('aria-busy', 'true');
  try {
    const result = await companyRequest(`/jobs?${new URLSearchParams({ ...filters, page: nextPage, limit: JOBS_PAGE_SIZE })}`);
    if (!validTicket(ticket) || serial !== listSerial) return;
    pagination = result.pagination; page = pagination.page;
    const table = node('table', undefined, 'company-job-table');
    const caption = node('caption', 'รายการประกาศของสถานประกอบการตามตัวกรองที่เลือก', 'org-sr-only');
    const head = node('thead'), headings = node('tr'), rows = node('tbody');
    for (const title of ['ตำแหน่งงาน', 'หมวดหมู่', 'จำนวนรับ', 'สถานะ', 'จัดการ']) {
      const th = node('th', title); th.scope = 'col'; headings.append(th);
    }
    head.append(headings); table.append(caption, head, rows);
    for (const job of result.items) {
      const row = node('tr');
      const status = node('span', labels[job.status], 'company-job-status'); status.dataset.status = job.status;
      const cell = (label, content) => { const td = node('td'); td.dataset.label = label; td.append(content); row.append(td); return td; };
      const detail = button(job.title, () => openJob(job.id, detail), 'company-job-title');
      cell('ตำแหน่งงาน', detail).append(node('small', `ยื่น ${date(job.submitted_at)}`));
      cell('หมวดหมู่', node('span', jobCategoryLabel(job.category)));
      cell('จำนวนรับ', jobCapacityNode(document,job));
      const statusCell = cell('สถานะ', status);
      if (job.time_expired) statusCell.append(node('small', 'พ้นวันหมดอายุ · ไม่แสดงในหน้าค้นหางาน'));
      const more = button('', () => openActions(job.id, more), 'company-button company-more'); more.append(staffIcon(document, 'more'));
      more.title = `จัดการประกาศ ${job.title}`; more.setAttribute('aria-label', more.title); more.setAttribute('aria-haspopup', 'menu'); more.setAttribute('aria-expanded', 'false'); more.setAttribute('aria-controls', 'staffTeacherActionMenu');
      cell('จัดการ', more); rows.append(row);
    }
    if (result.items.length) {
      const scroll=node('div',undefined,'company-job-table-scroll');scroll.tabIndex=0;scroll.setAttribute('role','region');scroll.setAttribute('aria-label','ประกาศรับสมัครงานของสถานประกอบการ');scroll.append(table);$('companyJobs').append(scroll);
    }
    const from = result.items.length ? (page - 1) * pagination.pageSize + 1 : 0;
    $('paginationText').textContent = `แสดง ${from}–${from ? from + result.items.length - 1 : 0} จาก ${pagination.totalItems} รายการ`;
    renderPageNumbers();
    $('jobsMessage').textContent = result.items.length ? '' : 'ไม่พบประกาศตามตัวกรองที่เลือก';
  } catch (error) { if (validTicket(ticket) && serial === listSerial && !failure(error, $('jobsMessage'))) $('jobsRetry').hidden = false; }
  finally { if (serial === listSerial) { listBusy = false; controls(); $('companyJobs').setAttribute('aria-busy', 'false'); } }
}
async function boot() {
  if (linkToken) { document.body.dataset.screen = 'exchange'; $('companyExchange').hidden = false; $('pageMessage').textContent = ''; controls(); return; }
  const serial = ++authSerial;
  $('pageMessage').textContent = 'กำลังตรวจสอบสิทธิ์...'; $('sessionRetry').hidden = true;
  try {
    const data = await companyRequest('/me');
    if (serial !== authSerial) return;
    resetWorkspace(); current = data; setCompanyContext(data.company.id); ++generation;
    $('companyAccess').hidden = true; $('companyExchange').hidden = true; $('companyDashboard').hidden = false;
    document.body.dataset.screen = 'dashboard'; $('logoutButton').hidden = false;
    linkCaptcha?.dispose(); linkCaptcha = null; drawProfile(); controls();
    clearTimeout(expiryTimer); expiryTimer = setTimeout(() => showAccess('สิทธิ์หมดอายุ กรุณาขอลิงก์ใหม่'), Math.max(0, new Date(data.expires_at).getTime() - Date.now()));
    await Promise.allSettled([loadSummary(), loadJobs(1)]);
  } catch (error) { if (serial === authSerial && !failure(error)) $('sessionRetry').hidden = false; }
}
function openDialog(title, opener) {
  if (!current || mutationBusy || confirmOpen || modal.isOpen) return false;
  returnFocus = opener; dialogDirty = false; closingSaved = false; dialogBusy = false; ++dialogSerial;
  $('companyModalTitle').textContent = title; $('companyModalMessage').textContent = '';
  $('companyModalIcon').replaceChildren(organizationIcon(document, title.includes('สถานประกอบการ') ? 'building' : 'briefcase'));
  $('companyModalBody').replaceChildren(); $('companyModalFooter').replaceChildren(); $('companyModalFooter').hidden = true;
  $('companyModalScroll').scrollTop = 0; modal.open(); controls(); return true;
}
function ask({ title, message, onConfirm, opener, parent = modal.isOpen ? confirmationParent : undefined }) {
  if (confirmOpen || mutationBusy || dialogBusy) return;
  confirmOpen = true; controls();
  const ticket = generation;
  cancelConfirmation = showConfirmModal({ title, message, parentModal: parent, returnFocus: opener, fallbackFocus: $('companyHeading'),
    onClose: () => { cancelConfirmation = null; confirmOpen = false; controls(); queueMicrotask(() => { if (closingSaved) modal.close(); }); },
    onConfirm: async () => {
      if (ticket !== generation) return;
      mutationBusy = true; controls();
      try { await onConfirm(); }
      finally { if (ticket === generation) { mutationBusy = false; controls(); } }
    } });
}
function reportMutationError(error) {
  if (!failure(error, $('companyModalMessage'))) {
    if (error.data?.errors) $('companyModalMessage').textContent += ` · ${error.data.errors.map(item => `${item.path}: ${item.message}`).join(' · ')}`;
    showToast(error.message, 'error');
  }
}
function editorActions(form, primary, summary) {
  const actions = node('div', undefined, 'company-editor-actions');
  const cancel = button('ยกเลิก', () => modal.close());
  cancel.dataset.editorCancel = ''; primary.dataset.editorAction = '';
  // The fixed footer stays inside the dialog/focus trap, outside the scrollable
  // form. Native form association preserves validation, Enter and submit events.
  form.id = 'companyModalForm'; primary.setAttribute('form', form.id);
  actions.append(cancel, primary);
  const footer = $('companyModalFooter'); footer.replaceChildren(); footer.hidden = false;
  if (summary) footer.append(summary);
  footer.append(actions);
  form.addEventListener('invalid', event => {
    const field = event.target.closest('.recruit-field'), error = field?.querySelector('.recruit-field__error');
    if (error) { field.classList.add('is-invalid'); error.textContent = event.target.validationMessage; event.target.setAttribute('aria-invalid', 'true'); }
  }, true);
  form.addEventListener('input', event => {
    const field = event.target.closest('.recruit-field'), error = field?.querySelector('.recruit-field__error');
    if (error) { field.classList.remove('is-invalid'); error.textContent = ''; field.querySelectorAll('[aria-invalid]').forEach(control => control.removeAttribute('aria-invalid')); }
  });
}
function openProfile() {
  if (!openDialog('แก้ไขข้อมูลสถานประกอบการ', $('editProfileButton'))) return;
  const ticket = generation, company = current.company;
  const form = node('form', undefined, 'company-editor'), fields = node('div', undefined, 'company-profile-fields');
  const useCascade = isRecruitAddressPath(company);
  const addressKeys = ['province', 'district', 'subdistrict'];
  const orderedFields = [...profileFields.filter(([key]) => !addressKeys.includes(key)), ...addressKeys.map(key => profileFields.find(field => field[0] === key))];
  for (const [key, label, max] of orderedFields) {
    const group = node('div', undefined, 'recruit-field'), caption = node('label', `${label}${key !== 'moo' ? ' *' : ''}`), input = node('input'); input.name = key; input.id = `company-profile-${key}`; input.maxLength = max;
    caption.htmlFor = input.id; group.append(caption);
    input.value = company[key] || ''; input.required = key !== 'moo'; if (key === 'name') input.minLength = 2; if (key === 'phone') input.minLength = 7;
    if (useCascade && addressKeys.includes(key)) {
      const wrapper = node('div', undefined, 'recruit-province-combobox');
      input.autocomplete = 'off'; input.setAttribute('role', 'combobox'); input.setAttribute('aria-autocomplete', 'list');
      input.setAttribute('aria-haspopup', 'listbox'); input.setAttribute('aria-expanded', 'false'); input.setAttribute('aria-controls', `${input.id}-options`);
      const toggle = button('', () => {}); toggle.tabIndex = -1; toggle.setAttribute('aria-label', `เปิดหรือปิดรายชื่อ${label}`);
      toggle.setAttribute('aria-controls', `${input.id}-options`); toggle.append(organizationIcon(document, 'chevronRight'));
      wrapper.append(input, toggle); group.append(wrapper);
    } else group.append(input);
    const error = node('p', '', 'recruit-field__error'); error.id = `${input.id}-error`; error.setAttribute('aria-live', 'polite');
    input.setAttribute('aria-describedby', error.id); group.append(error); fields.append(group);
  }
  const email = node('input'); email.value = company.email; email.readOnly = true; const emailLabel = node('label', 'อีเมลที่ยืนยันแล้ว (อ่านอย่างเดียว)'); emailLabel.append(email); fields.append(emailLabel);
  const save = node('button', 'บันทึกข้อมูล', 'company-button company-button--primary'); save.type = 'submit'; form.append(fields); editorActions(form, save);
  form.addEventListener('input', () => { dialogDirty = true; }); form.addEventListener('change', () => { dialogDirty = true; });
  form.addEventListener('submit', event => {
    profileAddress?.refresh();
    event.preventDefault(); if (!validTicket(ticket) || mutationBusy || confirmOpen || !form.reportValidity()) return;
    const values = Object.fromEntries(new FormData(form));
    ask({ title: 'ยืนยันแก้ไขข้อมูลบริษัท', message: `บันทึกข้อมูลของ ${company.name} โดยคงอีเมลและข้อมูลคำร้องเดิม`, opener: save,
      onConfirm: async () => {
        try {
          const data = await companyRequest('/me', { method: 'PATCH', body: { version: company.version, company: values } });
          if (!validTicket(ticket)) return;
          current.company = data.company; drawProfile(); confirmOpen = false; closeSaved(); showToast('บันทึกข้อมูลบริษัทแล้ว', 'success');
        } catch (error) { reportMutationError(error); throw error; }
      } });
  });
  $('companyModalBody').append(form);
  if (useCascade) profileAddress = mountRecruitAddressSearch(form, {
    fieldNames: { province: 'province', district: 'district', subdistrict: 'subdistrict' }, popupRoot: $('companyModal'),
  });
  else fields.append(node('p', 'ที่อยู่เดิมใช้ช่องข้อความเพื่อรักษาค่าที่ไม่ตรงกับชุดข้อมูลที่อยู่ กรุณาตรวจชื่อพื้นที่ให้ครบถ้วน', 'org-field-help'));
  controls();
}
function openActions(id, opener) {
  actionMenu.open(opener, async () => {
    const { job } = await companyRequest(`/jobs/${encodeURIComponent(id)}`);
    return [
      { label: 'ดูรายละเอียด', icon: 'eye', run: () => openJob(id, opener) },
      { label: 'แก้ไขประกาศ', icon: 'squarePen', disabled: !job.can_edit,
        reason: job.can_edit ? '' : 'แก้ไขได้เฉพาะประกาศรอยืนยัน รอพิจารณา หรือถูกปฏิเสธที่ยังไม่หมดอายุ', run: () => openJob(id, opener, 'edit') },
      ...(job.status === 'pending_email_verification' ? [{ label: 'ส่งอีเมลยืนยันอีกครั้ง', icon: 'documents', run: () => openJob(id, opener, 'resend') }] : []),
      { label: 'ถอนประกาศ', icon: 'close', tone: 'danger', divider: true, disabled: !job.can_withdraw,
        reason: job.can_withdraw ? '' : 'ประกาศถูกถอนหรือหมดอายุแล้ว', run: () => openJob(id, opener, 'withdraw') },
    ];
  });
}
async function openJob(id, opener, intent = 'detail') {
  if (!openDialog('รายละเอียดประกาศ', opener)) return;
  const serial = dialogSerial, ticket = generation; dialogBusy = true; controls(); $('companyModalMessage').textContent = 'กำลังโหลดรายละเอียด...';
  try {
    const result = await companyRequest(`/jobs/${encodeURIComponent(id)}`);
    if (!validTicket(ticket) || serial !== dialogSerial) return;
    $('companyModalMessage').textContent = ''; renderJob(result);
    dialogBusy = false; controls();
    if (intent === 'edit' && result.job.can_edit) editJob(result.job);
    if (intent === 'withdraw' && result.job.can_withdraw) confirmWithdraw(result.job, $('companyModalClose'));
    if (intent === 'resend' && result.job.status === 'pending_email_verification') requestResend(result.job, $('companyModalClose'));
  } catch (error) {
    if (validTicket(ticket) && serial === dialogSerial && !failure(error, $('companyModalMessage')))
      $('companyModalBody').append(button('ลองโหลดรายละเอียดอีกครั้ง', () => { closeSaved(); openJob(id, opener); }));
  } finally { if (serial === dialogSerial) { dialogBusy = false; controls(); } }
}
function renderJob({ job, reviews }) {
  const body = $('companyModalBody'), dl = node('dl', undefined, 'company-detail-grid'); body.replaceChildren();
  for (const [label, value] of [['ตำแหน่ง', job.title], ['สถานะ', labels[job.status]], ['หมวดงาน', jobCategoryLabel(job.category)], ['รายละเอียด', job.description], ['จำนวนรับ', job.quota], ['ค่าตอบแทน', job.compensation_text], ['วันทำงาน / สัปดาห์', job.work_days_per_week], ['รูปแบบงาน', job.workModes.map(mode => modeLabels[mode]).join(' / ')], ['วันที่ยื่น', date(job.submitted_at)], ['วันที่พิจารณา', date(job.reviewed_at)], ['วันที่เผยแพร่', date(job.published_at)], ['วันหมดอายุ', date(job.expires_at)], ['วันที่ถอน', date(job.withdrawn_at)], ['เหตุผลปฏิเสธ', job.rejection_reason]]) dl.append(node('dt', label), node('dd', value == null || value === '' ? 'ไม่ระบุ' : String(value)));
  body.append(dl, jobCapacityNode(document,job), node('h3', 'ประวัติการพิจารณา'));
  if (!reviews.length) body.append(node('p', 'ยังไม่มีประวัติการพิจารณา'));
  for (const review of reviews) body.append(node('p', `${review.actor_display_name || (review.actor_role === 'super_admin' ? 'ผู้ดูแลระบบ' : 'เจ้าหน้าที่')} · ${date(review.createdAt)} · ${labels[review.from_status]} → ${labels[review.to_status]}${review.reason ? ` · ${review.reason}` : ''}`));
  const actions = node('div', undefined, 'company-job-actions');
  if (job.status === 'pending_email_verification') {
    const resend = button('ส่งอีเมลยืนยันชุดนี้อีกครั้ง', () => requestResend(job, resend)); actions.append(resend);
  }
  if (job.can_edit) actions.append(button('แก้ไขประกาศ', () => editJob(job)));
  if (job.status === 'published') body.append(node('p', 'ประกาศที่เผยแพร่แล้วถอนได้ หากต้องการเปลี่ยนเนื้อหาให้เพิ่มตำแหน่งใหม่เพื่อผ่านการยืนยันอีเมลและพิจารณาอีกครั้ง'));
  if (job.can_withdraw) {
    const withdraw = button('ถอนประกาศ', () => confirmWithdraw(job, withdraw), 'company-button company-danger'); actions.append(withdraw);
  }
  const close = button('ปิดรายละเอียด', () => modal.close()); close.dataset.editorCancel = '';
  actions.append(close); $('companyModalFooter').replaceChildren(actions); $('companyModalFooter').hidden = false;
}
function requestResend(job, opener) {
  ask({ title: 'ส่งอีเมลยืนยันอีกครั้ง', message: 'ลิงก์ยืนยันเดิมของชุดประกาศนี้จะถูกยกเลิก กรุณาใช้ลิงก์ฉบับล่าสุด', opener,
    onConfirm: async () => {
      const ticket = generation;
      try {
        await companyRequest(`/submissions/${encodeURIComponent(job.submission_id)}/resend-verification`, { method: 'POST', body: {} });
        if (validTicket(ticket)) showToast('ส่งอีเมลยืนยันแล้ว', 'success');
      } catch (error) { reportMutationError(error); throw error; }
    } });
}
function confirmWithdraw(job, opener) {
  ask({ title: 'ยืนยันถอนประกาศ', message: `ถอน ${job.title} ประกาศจะหยุดเผยแพร่และยังเก็บข้อมูลกับประวัติเดิม`, opener,
      onConfirm: async () => {
        const ticket = generation;
        try {
          await companyRequest(`/jobs/${encodeURIComponent(job.id)}/withdraw`, { method: 'POST', body: { version: job.version } });
          if (!validTicket(ticket)) return;
          confirmOpen = false; closeSaved(); showToast('ถอนประกาศแล้ว', 'success'); await Promise.allSettled([loadSummary(), loadJobs()]);
        } catch (error) { reportMutationError(error); throw error; }
      } });
}
function cardError(card) {
  const hasModes = card.querySelector('[data-work-mode]:checked');
  const error = card.querySelector('[data-job-work-modes] .recruit-field__error');
  error.textContent = hasModes ? '' : 'เลือกรูปแบบการทำงานอย่างน้อยหนึ่งประเภท';
  card.querySelector('[data-job-work-modes]').classList.toggle('is-invalid', !hasModes);
  card.querySelectorAll('[data-work-mode]').forEach(input => input.setAttribute('aria-invalid', String(!hasModes)));
  if (!hasModes) card.querySelector('[data-work-mode]').focus();
  return !hasModes;
}
function editorCard(key, onRemove) {
  const card = createRecruitJobCard({ key, onRemove, onChange: () => { dialogDirty = true; } });
  card.querySelector('.recruit-remove-job i')?.replaceWith(staffIcon(document, 'trash2'));
  for (const [name, max] of [['title', 255], ['description', 20000], ['compensation', 500]]) card.querySelector(`[data-job-field="${name}"]`).maxLength = max;
  card.querySelector('[data-job-field="title"]').minLength = 2; card.querySelector('[data-job-field="description"]').minLength = 20;
  card.querySelector('[data-job-field="quota"]').max = 9999;
  return card;
}
function editJob(job) {
  const body = $('companyModalBody'); body.replaceChildren(); $('companyModalTitle').textContent = 'แก้ไขประกาศ';
  const ticket = generation, form = node('form', undefined, 'company-editor'), card = editorCard('company-edit', () => {});
  fillRecruitJobCard(card, job); const save = node('button', 'บันทึกและส่งพิจารณาตามขั้นตอน', 'company-button company-button--primary'); save.type = 'submit';
  form.append(card, node('p', 'การแก้ไขจะไม่เผยแพร่เอง ประกาศที่ถูกปฏิเสธจะกลับไปรอพิจารณาหลังผ่านเงื่อนไขยืนยันอีเมล')); editorActions(form, save);
  form.addEventListener('submit', event => {
    event.preventDefault(); if (!validTicket(ticket) || mutationBusy || confirmOpen || !form.reportValidity() || cardError(card)) return;
    const values = readRecruitJobCard(card);
    ask({ title: 'ยืนยันแก้ไขประกาศ', message: job.title, opener: save, onConfirm: async () => {
      try {
        await companyRequest(`/jobs/${encodeURIComponent(job.id)}`, { method: 'PATCH', body: { version: job.version, job: values } });
        if (!validTicket(ticket)) return;
        confirmOpen = false; closeSaved(); showToast('บันทึกประกาศแล้ว', 'success'); await Promise.allSettled([loadSummary(), loadJobs()]);
      } catch (error) { reportMutationError(error); throw error; }
    } });
  }); body.append(form); $('companyModalScroll').scrollTop = 0; controls();
}
function addSubmission(event) {
  if (!openDialog('เพิ่มชุดประกาศของบริษัทเดิม', event?.currentTarget || $('addSubmissionButton'))) return;
  const ticket = generation, form = node('form', undefined, 'company-editor'), cards = node('div', undefined, 'recruit-job-cards');
  const summary = node('p', '', 'company-editor-summary'); summary.setAttribute('role', 'status'); summary.setAttribute('aria-live', 'polite');
  let next = 0;
  const submissionKey = crypto.randomUUID();
  const add = button('เพิ่มตำแหน่งงาน', addCard, 'recruit-add-job');
  add.dataset.jobAdd = '';
  function renumber() {
    const items = [...cards.children]; items.forEach((card, index) => { card.querySelector('.recruit-job-card__title').textContent = `ตำแหน่งที่ ${index + 1}`; card.querySelector('.recruit-remove-job').hidden = items.length === 1; });
    add.disabled = items.length >= 10;
    summary.textContent = `เพิ่มแล้ว ${items.length} / 10 ตำแหน่ง`;
  }
  function addCard() {
    if (!validTicket(ticket) || mutationBusy || confirmOpen || cards.children.length >= 10) return;
    if (cards.children.length) dialogDirty = true;
    cards.append(editorCard(`company-new-${++next}`, () => { dialogDirty = true; renumber(); })); renumber();
  }
  addCard();
  const captchaRoot = node('div'), captchaMessage = node('p'); captchaMessage.setAttribute('role', 'status');
  dialogCaptchaReady = false;
  const submit = node('button', 'ส่งประกาศให้เจ้าหน้าที่พิจารณา', 'company-button company-button--primary'); submit.type = 'submit';
  submit.dataset.captchaSubmit = ''; syncCaptchaButton(submit, false, false);
  add.prepend(organizationIcon(document, 'plus'));
  form.append(node('p', `บริษัท: ${current.company.name} · เพิ่มได้ 1–10 ตำแหน่งต่อชุด ประกาศจากพื้นที่จัดการที่ยืนยันสิทธิ์แล้วจะส่งให้เจ้าหน้าที่พิจารณา`), cards, add, captchaRoot, captchaMessage); editorActions(form, submit, summary);
  form.addEventListener('submit', event => {
    event.preventDefault(); if (!validTicket(ticket) || mutationBusy || confirmOpen || !form.reportValidity()) return;
    for (const card of cards.children) if (cardError(card)) return;
    if (!dialogCaptcha.token) { dialogCaptcha.setMessage('กรุณายืนยันความปลอดภัยก่อนส่ง'); return; }
    const payload = { submissionKey, jobPostings: [...cards.children].map(readRecruitJobCard) };
    ask({ title: 'ยืนยันเพิ่มชุดประกาศ', message: `เพิ่ม ${payload.jobPostings.length} ตำแหน่งของ ${current.company.name} โดยใช้ข้อมูลบริษัทเดิม`, opener: submit,
      onConfirm: async () => {
        try {
          const captchaToken = dialogCaptcha?.takeToken();
          if (!captchaToken) throw Error('การยืนยันความปลอดภัยหมดอายุ กรุณายืนยันใหม่ก่อนส่ง');
          const result = await companyRequest('/submissions', { method: 'POST', body: { ...payload, captchaToken } });
          if (!validTicket(ticket)) return;
          lastSubmission = result.submission.id;
          const awaitingReview = result.verificationRequired === false && result.jobStatus === 'pending_review';
          const successMessage = 'เพิ่มประกาศรับสมัครเรียบร้อยแล้ว ประกาศของท่านอยู่ระหว่างรอเจ้าหน้าที่พิจารณา';
          submissionNotice({
            title: awaitingReview ? 'รอเจ้าหน้าที่พิจารณา' : result.alreadyRecorded ? 'พบชุดประกาศเดิมในระบบ' : result.emailSent ? 'บันทึกชุดประกาศเรียบร้อยแล้ว' : 'บันทึกแล้ว แต่ยังส่งอีเมลยืนยันไม่ได้',
            message: awaitingReview ? successMessage : result.alreadyRecorded
              ? result.verificationRequired ? 'ระบบไม่ได้สร้างชุดประกาศซ้ำ และยังไม่ยืนยันผลส่งอีเมลครั้งก่อน กรุณาตรวจอีเมลหรือส่งลิงก์ยืนยันอีกครั้ง' : 'ระบบไม่ได้สร้างชุดประกาศซ้ำ ชุดนี้ยืนยันอีเมลแล้ว กรุณาตรวจสอบสถานะประกาศ'
              : result.emailSent ? 'กรุณาตรวจสอบอีเมลและกดลิงก์ยืนยัน เพื่อส่งประกาศให้เจ้าหน้าที่พิจารณา' : 'ข้อมูลชุดประกาศถูกบันทึกแล้ว กรุณากดส่งอีเมลยืนยันอีกครั้ง ห้ามส่งชุดประกาศซ้ำ',
            warning: result.verificationRequired && !result.alreadyRecorded && !result.emailSent, canResend: result.verificationRequired,
            icon: result.alreadyRecorded ? 'info' : 'mailCheck',
          });
          confirmOpen = false; closeSaved(); showToast(awaitingReview ? successMessage : result.alreadyRecorded ? 'พบชุดประกาศเดิม ไม่ได้สร้างซ้ำ' : result.emailSent ? 'บันทึกชุดประกาศแล้ว' : 'บันทึกแล้ว แต่ยังส่งอีเมลไม่ได้', awaitingReview || result.emailSent ? 'success' : result.alreadyRecorded ? 'info' : 'warning');
          await Promise.allSettled([loadSummary(), loadJobs()]);
        } catch (error) {
          dialogCaptcha?.reset({ code: error.data?.code, reason: 'company-submission-request-failed' });
          reportMutationError(error); throw error;
        }
      } });
  }); $('companyModalBody').append(form); controls();
  // Mount only after the form and its footer exist. Provider loading controls
  // submit readiness; it never takes ownership of the dialog close controls.
  dialogCaptcha = mountCompanyCaptcha(captchaRoot, captchaMessage, {
    onStateChange: ({ ready }) => { dialogCaptchaReady = ready; controls(); },
  });
  dialogCaptcha.show();
}
function confirmDiscard() {
  if (dialogBusy || mutationBusy || confirmOpen) return;
  ask({ title: 'ยกเลิกข้อมูลที่ยังไม่ได้บันทึก', message: 'ข้อมูลในแบบฟอร์มนี้จะถูกล้าง', opener: $('companyModalClose'), onConfirm: async () => { confirmOpen = false; closeSaved(); } });
}
$('companyModalClose').addEventListener('click', () => modal.close());
$('editProfileButton').addEventListener('click', openProfile);
$('addSubmissionButton').addEventListener('click', addSubmission);
$('addSubmissionSecondary').addEventListener('click', addSubmission);
$('requestAnotherLink').addEventListener('click', () => { if (!mutationBusy) { showAccess(); $('managementEmail').focus(); } });
$('jobFilters').addEventListener('submit', event => { event.preventDefault(); if (!current || listBusy || mutationBusy) return; filters = Object.fromEntries(new FormData(event.target)); loadJobs(1); });
$('previousPage').addEventListener('click', () => { if (!listBusy && !mutationBusy && page > 1) loadJobs(page - 1); });
$('nextPage').addEventListener('click', () => { if (!listBusy && !mutationBusy && pagination && page < pagination.totalPages) loadJobs(page + 1); });
$('jobsRetry').addEventListener('click', () => loadJobs()); $('summaryRetry').addEventListener('click', loadSummary);
$('sessionRetry').addEventListener('click', () => { linkToken = null; boot(); });
async function logout() {
  await companyRequest('/logout', { method: 'POST', body: {} });
  channel?.postMessage({ type: 'session-changed' }); showAccess('ออกจากพื้นที่จัดการแล้ว');
}
$('logoutButton').addEventListener('click', () => ask({ title: 'ออกจากพื้นที่จัดการ', message: 'สิทธิ์จัดการบนอุปกรณ์นี้จะถูกยกเลิก', opener: $('logoutButton'), parent: undefined,
  onConfirm: async () => { try { await logout(); } catch (error) { failure(error); throw error; } } }));
$('exchangeLogout').addEventListener('click', async () => {
  if (mutationBusy) return; mutationBusy = true; $('exchangeLogout').disabled = true;
  try {
    await companyRequest('/logout', { method: 'POST', body: {} }); channel?.postMessage({ type: 'session-changed' });
    $('exchangeLogout').hidden = true; $('pageMessage').textContent = 'ออกจากบริษัทเดิมแล้ว กดยืนยันใช้ลิงก์นี้ได้';
  } catch (error) { $('pageMessage').textContent = error.message; }
  finally { mutationBusy = false; $('exchangeLogout').disabled = false; }
});
$('exchangeButton').addEventListener('click', async () => {
  if (!linkToken || mutationBusy) return;
  mutationBusy = true; setButtonLoading($('exchangeButton'), true, 'กำลังยืนยัน...'); $('newLinkButton').disabled = true;
  controls(); $('exchangeMessage').hidden = true;
  try {
    await companyRequest('/exchange', { method: 'POST', body: { token: linkToken } }); linkToken = null;
    channel?.postMessage({ type: 'session-changed' }); await boot();
  } catch (error) {
    $('exchangeMessage').hidden = false;
    $('exchangeMessage').textContent = error.status === 401
      ? 'ลิงก์ไม่ถูกต้อง หมดอายุ หรือถูกใช้แล้ว กรุณาขอลิงก์ใหม่'
      : error.message || 'ยังเปิดพื้นที่จัดการไม่ได้ กรุณาลองใหม่ภายหลัง';
    exchangeInvalid = error.status === 401;
    $('exchangeLogout').hidden = error.data?.code !== 'COMPANY_SESSION_ACTIVE';
    $('sessionRetry').hidden = error.data?.code === 'COMPANY_SESSION_ACTIVE';
  } finally { mutationBusy = false; setButtonLoading($('exchangeButton'), false); $('newLinkButton').disabled = false; controls(); }
});
$('newLinkButton').addEventListener('click', () => { if (!mutationBusy) showAccess(); });
$('linkForm').addEventListener('submit', async event => {
  event.preventDefault(); if (mutationBusy || !event.target.reportValidity()) return;
  const requestGeneration = generation;
  const captchaToken = linkCaptcha?.takeToken();
  if (!captchaToken) { linkCaptcha?.setMessage('กรุณายืนยันความปลอดภัย'); return; }
  mutationBusy = true; const submit = event.target.querySelector('button[type="submit"]'); setButtonLoading(submit, true, 'กำลังส่งคำขอ...');
  try {
    const result = await companyRequest('/request-link', { method: 'POST', body: { email: $('managementEmail').value.trim(), captchaToken } });
    if (requestGeneration !== generation) return;
    if (typeof result?.message !== 'string') throw Error('ยังยืนยันผลคำขอไม่ได้ กรุณาลองใหม่ภายหลัง');
    linkRequestSubmitted = true; linkCaptcha?.dispose(); linkCaptchaReady = false;
    $('companyAccess').dataset.state = 'submitted';
    $('linkForm').hidden = true; $('linkRequestInfo').hidden = true; $('requestAnotherLink').hidden = false;
    $('accessHeading').textContent = 'ส่งคำขอเรียบร้อยแล้ว';
    $('accessDescription').textContent = 'กรุณาตรวจสอบกล่องจดหมายและโฟลเดอร์ Spam';
    $('accessIcon').replaceChildren(organizationIcon(document, 'mailCheck'));
    $('linkMessage').textContent = 'หากอีเมลนี้มีข้อมูลบริษัทที่ยืนยันแล้ว ระบบจะส่งลิงก์จัดการให้ กรุณาใช้ลิงก์จากอีเมลฉบับล่าสุด';
    $('accessHeading').focus();
  }
  catch (error) { if (requestGeneration === generation) $('linkMessage').textContent = error.message; }
  finally {
    if (requestGeneration === generation) {
      mutationBusy = false; setButtonLoading(submit, false);
      if (!linkRequestSubmitted) linkCaptcha?.reset({ reason: 'magic-link-request-complete' }); controls();
    }
  }
});
$('resendLast').addEventListener('click', async () => {
  if (!current || mutationBusy || !lastSubmission) return;
  const ticket = generation, submissionId = lastSubmission; mutationBusy = resendBusy = true; controls();
  try {
    await companyRequest(`/submissions/${encodeURIComponent(submissionId)}/resend-verification`, { method: 'POST', body: {} });
    if (validTicket(ticket) && lastSubmission === submissionId) submissionNotice({ title: 'ส่งอีเมลยืนยันอีกครั้งแล้ว', message: 'กรุณาตรวจกล่องจดหมายและ Spam และใช้ลิงก์จากอีเมลฉบับล่าสุด', canResend: true });
  }
  catch (error) {
    if (validTicket(ticket) && lastSubmission === submissionId) {
      if (!failure(error)) submissionNotice({ title: 'ยังส่งอีเมลยืนยันอีกครั้งไม่ได้', message: error.message, warning: true, canResend: true });
    }
  }
  finally { if (ticket === generation) { mutationBusy = resendBusy = false; controls(); } }
});
async function checkSession() {
  if (!current || mutationBusy || confirmOpen || document.hidden) return;
  const ticket = generation;
  try {
    const data = await companyRequest('/me');
    if (!validTicket(ticket)) return;
    if (data.company.id !== current.company.id) { showAccess('บริษัทที่เปิดอยู่เปลี่ยนจากอีกแท็บ กรุณาเปิดพื้นที่จัดการใหม่'); return; }
    if (!modal.isOpen) { current = data; drawProfile(); }
  } catch (error) { if (validTicket(ticket)) failure(error); }
}
channel?.addEventListener('message', event => { if (event.data?.type === 'session-changed' && current) showAccess('Session เปลี่ยนจากอีกแท็บ กรุณาเปิดพื้นที่จัดการใหม่'); });
window.addEventListener('focus', checkSession);
window.addEventListener('pageshow', event => { if (event.persisted) boot(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkSession(); });
setInterval(checkSession, 30000);
window.addEventListener('pagehide', () => { linkToken = null; resetWorkspace(); dialogCaptcha?.dispose(); linkCaptcha?.dispose(); });
window.addEventListener('beforeunload', event => { if (dialogDirty || mutationBusy) { event.preventDefault(); event.returnValue = ''; } });
boot();
