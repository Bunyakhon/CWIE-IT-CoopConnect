import { coopAssistantRoles } from './coopAssistantRoles.js';
import '../styles/coop_assistant.css';

const unavailableMessage = 'ยังไม่ได้เชื่อมต่อบริการตอบคำถาม กรุณาใช้เมนูคำร้องและเอกสารเดิมเพื่อตรวจสอบข้อมูลจริง';

// A transport, when connected, accepts { message, signal } and returns { reply }.
// No simulated answers, direct NLP calls, or persistent conversation storage.
export function mountCoopAssistant({ root, role = 'guest', requestReply = null, openButton = null } = {}) {
  if (!root || root.dataset.assistantMounted) return null;
  const config = coopAssistantRoles[role] || coopAssistantRoles.guest;
  root.dataset.assistantMounted = 'true';
  root.classList.add('coop-assistant');
  const id = root.id || 'fitm-coop-assistant';
  root.id = id;
  root.innerHTML = `
    <button class="coop-assistant__launcher" type="button" aria-haspopup="dialog" aria-expanded="false" aria-controls="${id}-window" aria-label="เปิด FITM Coop Assistant">
      <i class="fa-solid fa-comment-dots" aria-hidden="true"></i><span class="coop-assistant__launcher-label">ให้เราช่วยไหม?</span>
    </button>
    <section class="coop-assistant__window" id="${id}-window" role="dialog" aria-modal="false" aria-labelledby="${id}-title" hidden>
      <header class="coop-assistant__header">
        <span class="coop-assistant__avatar" aria-hidden="true"><i class="fa-solid fa-robot"></i></span>
        <div class="coop-assistant__identity"><h2 id="${id}-title">FITM Coop Assistant</h2><p></p></div>
        <div class="coop-assistant__actions">
          <button type="button" data-action="new" aria-label="เริ่มบทสนทนาใหม่" title="เริ่มบทสนทนาใหม่"><i class="fa-solid fa-pen-to-square" aria-hidden="true"></i></button>
          <button type="button" data-action="minimize" aria-label="ย่อแชท" title="ย่อแชท" aria-expanded="true" aria-controls="${id}-content"><i class="fa-solid fa-minus" aria-hidden="true"></i></button>
          <button type="button" data-action="close" aria-label="ปิดแชท" title="ปิดแชท"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
        </div>
      </header>
      <div class="coop-assistant__content" id="${id}-content">
        <div class="coop-assistant__scroll" tabindex="0" role="region" aria-label="ข้อความและคำถามแนะนำ">
          <section class="coop-assistant__welcome" aria-labelledby="${id}-welcome">
            <span class="coop-assistant__welcome-icon" aria-hidden="true"><i class="fa-solid fa-comments"></i></span>
            <p class="coop-assistant__eyebrow">CWIE-IT CoopConnect</p>
            <h3 id="${id}-welcome"></h3><p class="coop-assistant__intro"></p>
            <div class="coop-assistant__suggestions" aria-label="คำถามแนะนำ"></div>
          </section>
          <div class="coop-assistant__messages" role="log" aria-label="บทสนทนา" aria-live="polite" aria-relevant="additions text"></div>
          <div class="coop-assistant__typing" role="status" hidden><span aria-hidden="true"><b></b><b></b><b></b></span>กำลังเตรียมคำตอบ…</div>
          <div class="coop-assistant__error" hidden><p role="alert"></p><button type="button" data-action="retry">ลองส่งอีกครั้ง</button></div>
        </div>
        <button class="coop-assistant__latest" type="button" hidden>ไปข้อความล่าสุด <i class="fa-solid fa-arrow-down" aria-hidden="true"></i></button>
        <p class="coop-assistant__notice"></p>
        <form class="coop-assistant__composer">
          <label class="coop-assistant__sr-only" for="${id}-input">คำถามเกี่ยวกับสหกิจศึกษา</label>
          <textarea id="${id}-input" rows="1" maxlength="2000" placeholder="พิมพ์คำถามของคุณ…" aria-describedby="${id}-hint"></textarea>
          <button type="submit" aria-label="ส่งข้อความ" title="ส่งข้อความ" disabled><i class="fa-solid fa-arrow-up" aria-hidden="true"></i></button>
        </form>
        <p class="coop-assistant__hint" id="${id}-hint">Enter ส่ง · Shift+Enter ขึ้นบรรทัดใหม่</p>
      </div>
    </section>`;

  const find = selector => root.querySelector(selector);
  const launcher = find('.coop-assistant__launcher');
  const panel = find('.coop-assistant__window');
  const content = find('.coop-assistant__content');
  const welcome = find('.coop-assistant__welcome');
  const suggestions = find('.coop-assistant__suggestions');
  const messages = find('.coop-assistant__messages');
  const scroller = find('.coop-assistant__scroll');
  const typing = find('.coop-assistant__typing');
  const errorBox = find('.coop-assistant__error');
  const retry = find('[data-action="retry"]');
  const latest = find('.coop-assistant__latest');
  const input = find('textarea');
  const form = find('form');
  const send = find('[type="submit"]');
  const minimize = find('[data-action="minimize"]');
  const hasTransport = typeof requestReply === 'function';
  let pending = false, failedMessage = '', revision = 0, controller = null, returnFocus = launcher;

  find('.coop-assistant__identity p').textContent = `ตัวช่วยสหกิจศึกษา · ${config.label}`;
  find('.coop-assistant__welcome h3').textContent = config.heading;
  find('.coop-assistant__intro').textContent = config.description;
  find('.coop-assistant__notice').textContent = hasTransport
    ? 'ตรวจสอบสถานะคำร้องและเอกสารจริงจากเมนูของระบบเสมอ'
    : 'ส่วนตอบคำถามยังไม่เชื่อมต่อบริการ · ยังไม่สามารถตอบหรือค้นหาข้อมูลจริง';
  retry.textContent = hasTransport ? 'ลองส่งอีกครั้ง' : 'แก้ไขข้อความ';

  config.questions.forEach(question => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'coop-assistant__suggestion';
    const icon = document.createElement('i');
    icon.className = `fa-solid fa-${question.icon}`;
    icon.setAttribute('aria-hidden', 'true');
    const text = document.createElement('span');
    const title = document.createElement('strong');
    title.textContent = question.title;
    const detail = document.createElement('small');
    detail.textContent = question.detail;
    text.append(title, detail);
    button.append(icon, text);
    button.addEventListener('click', () => {
      input.value = question.message;
      updateInput();
      input.focus();
    });
    suggestions.append(button);
  });

  function updateInput() {
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 112)}px`;
    send.disabled = pending || !input.value.trim();
  }
  function scrollToLatest() {
    scroller.scrollTop = scroller.scrollHeight;
    latest.hidden = true;
  }
  function nearBottom() { return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 64; }
  function setPending(value) {
    pending = value;
    typing.hidden = !value;
    form.setAttribute('aria-busy', String(value));
    retry.disabled = value;
    updateInput();
  }
  function setMinimized(value) {
    content.hidden = value;
    panel.classList.toggle('is-minimized', value);
    minimize.setAttribute('aria-expanded', String(!value));
    const label = value ? 'ขยายแชท' : 'ย่อแชท';
    minimize.setAttribute('aria-label', label);
    minimize.title = label;
    minimize.firstElementChild.className = `fa-solid fa-${value ? 'up-right-and-down-left-from-center' : 'minus'}`;
  }
  function open(trigger = launcher) {
    if (panel.hidden) returnFocus = trigger;
    panel.hidden = false;
    launcher.setAttribute('aria-expanded', 'true');
    launcher.setAttribute('aria-label', 'ปิด FITM Coop Assistant');
    setMinimized(false);
    updateInput();
    (welcome.hidden ? input : suggestions.firstElementChild).focus();
    scrollToLatest();
  }
  function close() {
    panel.hidden = true;
    launcher.setAttribute('aria-expanded', 'false');
    launcher.setAttribute('aria-label', 'เปิด FITM Coop Assistant');
    (returnFocus?.isConnected ? returnFocus : launcher).focus();
  }
  function appendMessage(text, author) {
    const message = document.createElement('div');
    message.className = `coop-assistant__message coop-assistant__message--${author}`;
    const label = document.createElement('span');
    label.className = 'coop-assistant__message-author';
    label.textContent = author === 'user' ? 'คุณ' : 'FITM Coop Assistant';
    const bubble = document.createElement('p');
    bubble.textContent = text;
    message.append(label, bubble);
    messages.append(message);
  }
  function showError(text, message) {
    const shouldScroll = nearBottom();
    failedMessage = message;
    errorBox.querySelector('p').textContent = text;
    errorBox.hidden = false;
    if (shouldScroll) scrollToLatest();
    else latest.hidden = false;
  }
  async function ask(message) {
    const current = ++revision;
    errorBox.hidden = true;
    failedMessage = '';
    if (!hasTransport) {
      showError(unavailableMessage, message);
      scrollToLatest();
      return;
    }
    controller = new AbortController();
    setPending(true);
    scrollToLatest();
    try {
      const result = await requestReply({ message, signal: controller.signal });
      if (current !== revision) return;
      if (typeof result?.reply !== 'string' || !result.reply.trim()) {
        showError('บริการยังไม่ได้ส่งคำตอบกลับมา กรุณาลองส่งอีกครั้ง', message);
        return;
      }
      const shouldScroll = nearBottom();
      appendMessage(result.reply.trim(), 'assistant');
      if (shouldScroll) scrollToLatest();
      else latest.hidden = false;
    } catch (error) {
      if (current !== revision) return;
      showError([401, 403].includes(error?.status)
        ? 'ไม่สามารถใช้บริการได้ กรุณาตรวจสอบการเข้าสู่ระบบและสิทธิ์ของคุณ'
        : 'รับคำตอบไม่สำเร็จ กรุณาลองส่งอีกครั้ง ข้อความของคุณยังอยู่', message);
    } finally {
      if (current === revision) {
        controller = null;
        setPending(false);
      }
    }
  }
  function submit(event) {
    event.preventDefault();
    const message = input.value.trim();
    if (!message || pending) return;
    welcome.hidden = true;
    appendMessage(message, 'user');
    input.value = '';
    updateInput();
    input.focus();
    ask(message);
  }
  function reset() {
    revision += 1;
    controller?.abort();
    controller = null;
    failedMessage = '';
    messages.replaceChildren();
    errorBox.hidden = true;
    latest.hidden = true;
    welcome.hidden = false;
    input.value = '';
    setPending(false);
    if (!panel.hidden) open();
  }

  launcher.addEventListener('click', () => panel.hidden || content.hidden ? open() : close());
  find('[data-action="close"]').addEventListener('click', close);
  minimize.addEventListener('click', () => {
    setMinimized(!content.hidden);
    if (!content.hidden) { updateInput(); scrollToLatest(); }
  });
  find('[data-action="new"]').addEventListener('click', reset);
  form.addEventListener('submit', submit);
  input.addEventListener('input', updateInput);
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) submit(event);
  });
  retry.addEventListener('click', () => {
    if (!failedMessage || pending) return;
    if (hasTransport) ask(failedMessage);
    else { input.value = failedMessage; updateInput(); input.focus(); }
  });
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
  });
  latest.addEventListener('click', scrollToLatest);
  scroller.addEventListener('scroll', () => { if (nearBottom()) latest.hidden = true; }, { passive: true });
  openButton?.addEventListener('click', event => { event.preventDefault(); open(openButton); });

  // Clear ephemeral content when leaving, including browser back/forward cache.
  window.addEventListener('pagehide', () => {
    panel.hidden = true;
    reset();
    launcher.setAttribute('aria-expanded', 'false');
    launcher.setAttribute('aria-label', 'เปิด FITM Coop Assistant');
  });
  return { open, close, reset };
}

document.querySelectorAll('[data-coop-assistant-role]').forEach(root => {
  mountCoopAssistant({ root, role: root.dataset.coopAssistantRole, openButton: document.getElementById('navChatbotBtn') });
});
