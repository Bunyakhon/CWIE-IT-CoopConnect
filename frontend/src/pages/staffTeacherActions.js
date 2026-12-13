import { staffIcon } from './staffIcons.js';

// A single portal owns all Staff row menus and its document listeners.
export function mountStaffTeacherActions({ document, target, getToken, available, onError, id = 'staffTeacherActionMenu', className = 'staff-teacher-action-menu', portalRoot = document.body }) {
  const listeners = new AbortController();
  const menu = document.createElement('div');
  menu.id = id; menu.className = className; menu.setAttribute('role', 'menu'); menu.hidden = true;
  portalRoot.append(menu);
  let anchor = null, generation = 0;
  const buttons = () => [...menu.querySelectorAll('button:not(:disabled)')];
  function close(restore = false) {
    ++generation; const opener = anchor; anchor = null;
    menu.hidden = true; menu.replaceChildren(); opener?.setAttribute('aria-expanded', 'false');
    if (restore && opener?.isConnected && !opener.disabled) opener.focus({ preventScroll: true });
  }
  function position() {
    if (!anchor?.isConnected) { close(); return; }
    const rect = anchor.getBoundingClientRect(), height = menu.getBoundingClientRect().height, width = menu.getBoundingClientRect().width;
    const below = target.innerHeight - rect.bottom - 8, above = rect.top - 8;
    const top = height <= below || below >= above ? Math.min(rect.bottom + 6, target.innerHeight - height - 8) : rect.top - height - 6;
    menu.style.left = `${Math.max(8, Math.min(rect.right - width, target.innerWidth - width - 8))}px`;
    menu.style.top = `${Math.max(8, top)}px`;
  }
  async function open(opener, loadItems) {
    if (anchor === opener) { close(true); return; }
    close(); if (!available()) return;
    anchor = opener; const ticket = generation, token = getToken();
    const current = () => ticket === generation && token && token === getToken() && anchor === opener && available();
    opener.setAttribute('aria-expanded', 'true'); menu.setAttribute('aria-label', opener.title || 'จัดการบัญชีอาจารย์');
    const loading = document.createElement('p'); loading.textContent = 'กำลังตรวจสอบสิทธิ์...'; loading.setAttribute('role', 'status');
    menu.replaceChildren(loading); menu.hidden = false; position();
    // Keep keyboard focus on the opener while the live permission read runs.
    opener.focus({ preventScroll: true });
    try {
      const items = await loadItems(); if (!current()) return;
      menu.replaceChildren();
      for (const item of items) {
        if (item.divider) { const divider = document.createElement('div'); divider.className = 'staff-action-divider'; divider.setAttribute('role', 'separator'); menu.append(divider); }
        const button = document.createElement('button'); button.type = 'button'; button.className = 'staff-action-menu-item';
        button.setAttribute('role', 'menuitem'); button.disabled = !!item.disabled; button.dataset.tone = item.tone || 'default';
        button.title = item.reason || item.label; button.setAttribute('aria-label', `${item.label}${item.reason ? ' · ' + item.reason : ''}`);
        const label = document.createElement('span'); label.textContent = item.label;
        button.append(staffIcon(document, item.icon), label);
        button.addEventListener('click', () => { if (!current() || button.disabled) return; close(); Promise.resolve().then(item.run).catch(onError); });
        menu.append(button);
        if (item.disabled && item.reason) { const reason = document.createElement('p'); reason.className = 'staff-action-reason'; reason.textContent = item.reason; menu.append(reason); }
      }
      if (!items.length) { const note = document.createElement('p'); note.textContent = 'บัญชีนี้อ่านได้อย่างเดียว'; menu.append(note); }
      position(); (buttons()[0] || opener).focus({ preventScroll: true });
    } catch (error) {
      if (!current()) return;
      const note = document.createElement('p'); note.setAttribute('role', 'alert'); note.textContent = 'ยังยืนยันสิทธิ์ไม่ได้ กรุณาปิดเมนูแล้วลองอีกครั้ง'; menu.replaceChildren(note); position(); onError(error);
    }
  }
  document.addEventListener('pointerdown', event => { if (anchor && !menu.contains(event.target) && !anchor.contains(event.target)) close(); }, { capture: true, signal: listeners.signal });
  document.addEventListener('keydown', event => {
    if (!anchor) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); close(true); return; }
    if (event.key === 'Tab') { close(true); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault(); const items = buttons(), index = items.indexOf(document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[next]?.focus({ preventScroll: true });
  }, { capture: true, signal: listeners.signal });
  target.addEventListener('resize', () => { if (anchor) position(); }, { signal: listeners.signal });
  target.addEventListener('scroll', event => { if (anchor && !menu.contains(event.target)) close(true); }, { capture: true, signal: listeners.signal });
  target.addEventListener('pagehide', () => close(), { signal: listeners.signal });
  return { open, close, dispose() { close(); listeners.abort(); menu.remove(); } };
}
