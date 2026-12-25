import { getStudentToken, subscribeStudentSession } from '../auth/studentAuthStorage.js';
import { getMyProjectPartners, searchProjectPartners, getProjectPartnerInvitations, inviteProjectPartner, respondToProjectPartnerInvitation } from '../api/studentCoop.api.js';
import { readWithRecovery } from '../api/readWithRecovery.js';
import { showConfirmModal, showToast } from '../ui/feedback.js';

const $ = id => document.getElementById(id);
const panel = $('panel-coop');
const state = $('projectPartnerAvailability');
const roster = $('projectPartnerRoster');
const modes = $('projectPartnerModeControls');
const form = $('projectPartnerSearch');
const query = $('projectPartnerQuery');
const searchStatus = $('projectPartnerSearchStatus');
const candidates = $('projectPartnerCandidates');
const searchPages = $('projectPartnerSearchPages');
const invites = $('projectPartnerInvitations');
const visible = () => panel.classList.contains('active') && document.visibilityState !== 'hidden';
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);
const version = value => Number.isSafeInteger(value) && value > 0;
const statusLabel = { pending: 'รอตอบรับ', accepted: 'ตอบรับแล้ว', rejected: 'ปฏิเสธแล้ว', cancelled: 'ยกเลิกแล้ว', expired: 'หมดอายุ' };
const actionLabel = { accept: 'ตอบรับ', reject: 'ปฏิเสธ', cancel: 'ยกเลิกคำเชิญ' };
const terminal = { accept: 'accepted', reject: 'rejected', cancel: 'cancelled' };
const texts = {
  PARTNER_PROJECT_REQUIRED: 'บันทึกหัวข้อโครงการก่อนส่งคำเชิญ',
  PARTNER_COMPANY_UNVERIFIED: 'ยังยืนยันสถานประกอบการจากข้อมูลคำร้องไม่ได้',
  PARTNER_COMPANY_MISMATCH: 'นักศึกษาต้องอยู่สถานประกอบการเดียวกัน',
  PARTNER_ASSIGNMENT_MISMATCH: 'ต้องมีอาจารย์ที่ปรึกษาและอาจารย์นิเทศคนเดียวกันผ่านขั้นตอนเดิมก่อนจับคู่',
  PARTNER_PROJECT_CONFLICT: 'มีโครงการเดิมที่ต้องตรวจสอบก่อนจับคู่',
  PARTNER_LIFECYCLE_BLOCKED: 'ยังดำเนินการไม่ได้ในขั้นตอนปัจจุบันของโครงการ',
  PARTNER_POLICY_PENDING: 'ขั้นตอนนี้ยังไม่เปิดใช้งาน',
  PARTNER_SCHEMA_REQUIRED: 'ระบบคู่โครงการยังไม่พร้อมใช้งาน กรุณาติดต่อผู้ดูแลระบบ',
  PARTNER_OUTCOME_UNKNOWN: 'ยังยืนยันผลไม่ได้ ระบบจะอ่านสถานะให้โดยไม่ส่งคำขอซ้ำ',
};
let session = null, generation = 0, request = null, searchRequest = null, snapshot = null;
let pairChoice = false, busy = false, closeConfirmation = null, needsReadback = false;
const current = ticket => generation === ticket && session && getStudentToken() === session && visible();
const unwrap = result => {
  if (result?.success !== true || !result.data) throw new Error('Invalid partner response');
  return result.data;
};
const failure = (error, fallback) => texts[error?.data?.code] || (error?.status === 503 ? 'ระบบคู่โครงการยังไม่พร้อม หรือยังยืนยันผลไม่ได้' :
  error?.status === 409 ? 'ข้อมูลเปลี่ยนแล้ว ตรวจสอบสถานะล่าสุดก่อนดำเนินการอีกครั้ง' : fallback);

function element(tag, text = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}
function button(label, action, primary = false) {
  const node = element('button', label);
  node.type = 'button';
  node.className = primary ? 'btn-primary' : 'btn-secondary';
  node.disabled = busy;
  node.addEventListener('click', () => action(node));
  return node;
}
function stopSearch() {
  searchRequest?.abort(); searchRequest = null;
  candidates.replaceChildren(); searchPages.replaceChildren(); searchStatus.textContent = '';
  form.setAttribute('aria-busy', 'false');
}
function reset({ newSession = false } = {}) {
  generation++;
  request?.abort(); request = null;
  closeConfirmation?.(); closeConfirmation = null;
  stopSearch();
  snapshot = null;
  if (newSession) { pairChoice = false; query.value = ''; busy = false; needsReadback = false; }
  roster.textContent = '—'; state.setAttribute('aria-busy', 'false');
  state.textContent = 'ยังไม่ได้ตรวจสอบรูปแบบโครงการ';
  modes.hidden = form.hidden = invites.hidden = $('projectPartnerExitNote').hidden = true;
  invites.replaceChildren();
}
function projectDto(data) {
  if (!['solo', 'pair'].includes(data.mode) || !Array.isArray(data.members) || typeof data.can_invite !== 'boolean') throw new Error('Invalid project scope');
  if (data.project_id === null && data.mode === 'solo' && !data.members.length && data.version === null && !data.can_invite) return data;
  if (!uuid(data.project_id) || data.members.length !== (data.mode === 'pair' ? 2 : 1) ||
      (data.version !== null && !version(data.version)) ||
      ((data.can_invite || data.mode === 'pair') && !version(data.version)) ||
      !data.members.every((member, index) => uuid(member.member_id) && typeof member.display_name === 'string' && member.slot === index + 1)) throw new Error('Invalid project membership');
  return data;
}
function invitationDto(row, direction) {
  return uuid(row?.id) && version(row.version) && row.direction === direction && Object.hasOwn(statusLabel, row.status) && typeof row.other_party?.display_name === 'string';
}
function pagination(container, data, load) {
  const holder = element('div'); holder.className = 'project-partner-actions';
  if (data.page > 1) holder.append(button('หน้าก่อนหน้า', () => load(data.page - 1)));
  if (data.has_next) holder.append(button('หน้าถัดไป', () => load(data.page + 1)));
  if (holder.childElementCount) container.append(holder);
}
function paintInvitations() {
  invites.replaceChildren();
  if (!snapshot) return;
  const { incoming, outgoing } = snapshot;
  invites.hidden = !incoming && !outgoing;
  if (invites.hidden) return;
  for (const [direction, label, data] of [['incoming', 'คำเชิญที่ได้รับ', incoming], ['outgoing', 'คำเชิญที่ส่ง', outgoing]]) {
    if (!data) continue;
    invites.append(element('h5', label));
    if (!data.items.length) invites.append(element('p', 'ไม่มีคำเชิญ'));
    const list = element('ul'); list.className = 'project-partner-list'; list.setAttribute('aria-label', label);
    for (const row of data.items) {
      if (!invitationDto(row, direction)) continue;
      const li = element('li');
      li.append(element('span', `${row.other_party.display_name} · ${statusLabel[row.status]}`));
      const actions = element('div'); actions.className = 'project-partner-actions';
      if (row.status === 'pending') {
        for (const name of direction === 'incoming' ? ['accept', 'reject'] : ['cancel']) {
          if (row.actions?.[name] !== true || (name === 'accept' && !version(row.project_version))) continue;
          actions.append(button(actionLabel[name], trigger => confirmWrite(trigger, `${actionLabel[name]}คำเชิญใช่หรือไม่?`, row.other_party.display_name,
            async options => {
              const body = { expected_version: row.version };
              if (name === 'accept') body.expected_project_version = row.project_version;
              const result = unwrap(await respondToProjectPartnerInvitation(row.id, name, body, options));
              if (result.id !== row.id || result.status !== terminal[name]) throw new Error('Unverified invitation transition');
              if (name === 'accept' && options.sessionToken === getStudentToken()) document.dispatchEvent(new CustomEvent('student-project:membership-changed'));
            }), name === 'accept'));
        }
      }
      if (actions.childElementCount) li.append(actions);
      list.append(li);
    }
    invites.append(list);
    pagination(invites, data, page => synchronize({ [direction]: page, focus: true }));
  }
}
function paint() {
  const project = snapshot?.project;
  const paired = project?.mode === 'pair';
  modes.hidden = !project?.can_invite || paired;
  modes.disabled = busy;
  for (const radio of modes.querySelectorAll('input')) radio.checked = radio.value === (pairChoice ? 'pair' : 'solo');
  form.hidden = modes.hidden || !pairChoice;
  form.querySelector('button[type="submit"]').disabled = busy;
  $('projectPartnerExitNote').hidden = !paired;
  roster.textContent = project?.members.length ? `${paired ? 'ทำเป็นคู่' : 'ทำคนเดียว'} · ${project.members.map(member => member.display_name).join(' และ ')}` : 'ยังไม่มีโครงการที่บันทึก';
  paintInvitations();
}
async function synchronize({ incoming = 1, outgoing = 1, focus = false } = {}) {
  const token = getStudentToken();
  if (!visible() || !token || request || (busy && !needsReadback)) return false;
  session = token;
  const ticket = ++generation;
  const controller = new AbortController();
  request = controller;
  const options = { sessionToken: token, signal: controller.signal };
  const live = () => current(ticket) && request === controller;
  const read = fn => readWithRecovery(fn, live);
  snapshot = null; stopSearch(); modes.hidden = form.hidden = invites.hidden = $('projectPartnerExitNote').hidden = true;
  invites.replaceChildren(); roster.textContent = '—';
  state.textContent = 'กำลังตรวจสอบรูปแบบโครงการ…'; state.setAttribute('aria-busy', 'true');
  if (focus) state.focus();
  try {
    const project = projectDto(unwrap(await read(() => getMyProjectPartners(options))));
    if (!live()) return false;
    // Incoming invitations must also be available to a Student without a solo project.
    const results = await Promise.allSettled([read(() => getProjectPartnerInvitations('incoming', incoming, options)),
      read(() => getProjectPartnerInvitations('outgoing', outgoing, options))]);
    if (!live()) return false;
    const sections = results.map(item => {
      if (item.status !== 'fulfilled') return null;
      const data = unwrap(item.value);
      if (!Array.isArray(data.items) || !version(data.page) || typeof data.has_next !== 'boolean') throw new Error('Invalid invitations');
      return data;
    });
    snapshot = { project, incoming: sections[0], outgoing: sections[1] };
    const missingInvites = sections.some(value => value === null);
    state.textContent = missingInvites ? 'อ่านรูปแบบโครงการได้ แต่ยังตรวจสอบคำเชิญไม่ครบ' : project.mode === 'pair' ? 'หัวข้อโครงการใช้ร่วมกัน ผลนิเทศและคะแนนยังแยกรายบุคคล' :
      project.can_invite ? 'เลือกทำเป็นคู่เพื่อค้นหาและส่งคำเชิญ นักศึกษาอีกฝ่ายต้องตอบรับก่อนเป็นสมาชิก' :
        texts[project.eligibility_code] || (project.version === null ? 'อ่านข้อมูลโครงการเดิมได้ แต่ระบบคำเชิญยังไม่พร้อม' : 'ยังส่งคำเชิญใหม่ไม่ได้');
    paint();
    return true;
  } catch (error) {
    if (live()) state.textContent = failure(error, 'ตรวจสอบรูปแบบโครงการไม่สำเร็จ');
    return false;
  } finally {
    if (live()) { request = null; state.setAttribute('aria-busy', 'false'); }
  }
}
async function search(term, page = 1) {
  if (!visible() || !snapshot?.project.can_invite || busy || !pairChoice || term.length < 2 || term.length > 100) return;
  stopSearch();
  const ticket = generation, project = snapshot.project;
  const controller = new AbortController(); searchRequest = controller;
  const live = () => current(ticket) && searchRequest === controller && pairChoice && query.value.trim() === term;
  form.setAttribute('aria-busy', 'true'); searchStatus.textContent = 'กำลังค้นหานักศึกษา…';
  try {
    const data = unwrap(await readWithRecovery(() => searchProjectPartners(term, page, { sessionToken: session, signal: controller.signal }), live));
    if (!live()) return;
    if (!Array.isArray(data.items) || data.page !== page || typeof data.has_next !== 'boolean') throw new Error('Invalid search result');
    for (const row of data.items) {
      if (!uuid(row?.target_id) || typeof row.display_name !== 'string') continue;
      const li = element('li'); li.append(element('span', row.display_name), button('ส่งคำเชิญ', trigger => confirmWrite(trigger, 'ส่งคำเชิญทำโครงการเป็นคู่?', row.display_name,
        async options => {
          const result = unwrap(await inviteProjectPartner(row.target_id, project.version, options));
          if (result.status !== 'pending' || !uuid(result.id)) throw new Error('Unverified invitation');
        }), true));
      candidates.append(li);
    }
    searchStatus.textContent = candidates.childElementCount ? `ผลค้นหาหน้า ${page}` : 'ไม่พบนักศึกษาที่เข้าเงื่อนไข';
    pagination(searchPages, data, next => { query.focus(); search(term, next); });
  } catch (error) {
    if (live()) searchStatus.textContent = failure(error, 'ค้นหาไม่สำเร็จ');
  } finally {
    if (live()) { searchRequest = null; form.setAttribute('aria-busy', 'false'); }
  }
}
function confirmWrite(trigger, title, person, submit) {
  if (busy || request || closeConfirmation || !snapshot || !visible() || session !== getStudentToken()) return;
  const ticket = generation, token = session;
  closeConfirmation = showConfirmModal({ title, message: person, returnFocus: trigger, fallbackFocus: () => state,
    variant: 'primary', onClose: () => { closeConfirmation = null; },
    onConfirm: async () => {
      if (!current(ticket) || busy || !trigger.isConnected) return;
      busy = true; trigger.disabled = true; modes.disabled = true;
      form.querySelector('button[type="submit"]').disabled = true;
      const sameSession = () => session === token && getStudentToken() === token;
      let message = 'บันทึกการดำเนินการแล้ว', type = 'success';
      try { await submit({ sessionToken: token }); }
      catch (error) { type = 'error'; message = failure(error, 'ยังยืนยันผลไม่ได้ โปรดตรวจสอบสถานะก่อนดำเนินการอีกครั้ง'); }
      finally {
        if (sameSession()) {
          needsReadback = true;
          if (visible()) {
            const readBack = await synchronize();
            if (sameSession() && visible() && !readBack && type === 'success') message = 'บันทึกแล้ว แต่ยังอ่านสถานะล่าสุดไม่ได้ ไม่ต้องส่งซ้ำ';
            if (sameSession()) needsReadback = !readBack;
          }
          if (sameSession()) {
            busy = false;
            if (visible()) { if (snapshot) paint(); showToast(message, type); }
          }
        }
      }
    } });
}

if (panel && state && roster && modes && form && invites) {
  session = getStudentToken();
  const lifecycle = () => {
    if (!visible()) { reset(); return; }
    if (getStudentToken() !== session) { reset({ newSession: true }); session = getStudentToken(); }
    synchronize();
  };
  modes.addEventListener('change', event => {
    if (event.target.name !== 'projectPartnerMode') return;
    pairChoice = event.target.value === 'pair'; stopSearch(); paint();
  });
  form.addEventListener('submit', event => { event.preventDefault(); search(query.value.trim()); });
  query.addEventListener('input', stopSearch);
  new MutationObserver(lifecycle).observe(panel, { attributes: true, attributeFilter: ['class'] });
  subscribeStudentSession(lifecycle);
  document.addEventListener('student-project:changed', () => { if (visible()) { reset(); synchronize(); } });
  document.addEventListener('visibilitychange', lifecycle);
  window.addEventListener('pagehide', () => reset());
  window.addEventListener('pageshow', event => { if (event.persisted) lifecycle(); });
  lifecycle();
}
