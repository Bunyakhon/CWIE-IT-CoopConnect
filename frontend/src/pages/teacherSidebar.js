import { headIcon } from './departmentHeadIcons.js';
import { revealNavigationItem } from '../ui/navigationScroll.js';

// Adapt the accepted Student collapse behavior; Teacher navigation still owns its mobile drawer.
export function mountTeacherSidebar({ document }) {
  const target = document.defaultView, sidebar = document.getElementById('teacherSidebar');
  const toggle = document.getElementById('teacherSidebarToggle'), layout = sidebar?.parentElement;
  if (document.body.dataset.workflowRole !== 'teacher' || !toggle || !layout || sidebar.dataset.collapseMounted) return;
  sidebar.dataset.collapseMounted = 'true'; toggle.replaceChildren(headIcon(document, 'panelLeft'));
  const desktop = target.matchMedia('(min-width: 768px)'), key = 'fitm.teacher.sidebar.collapsed';
  let collapsed = false, storage = null, anchor = null;
  try { storage = target.localStorage; collapsed = storage.getItem(key) === 'true'; } catch { /* Use memory when preferences are unavailable. */ }
  const tip = document.createElement('div'); tip.id = 'teacherSidebarTooltip'; tip.className = 'teacher-sidebar-tooltip'; tip.setAttribute('role', 'tooltip'); tip.hidden = true; document.body.append(tip);
  function hide() {
    if (anchor) {
      const ids = (anchor.getAttribute('aria-describedby') || '').split(/\s+/).filter(id => id && id !== tip.id);
      if (ids.length) anchor.setAttribute('aria-describedby', ids.join(' ')); else anchor.removeAttribute('aria-describedby');
    }
    anchor = null; tip.hidden = true;
  }
  function show(control) {
    hide(); if (!desktop.matches || control !== toggle && !collapsed || control.closest('[hidden]')) return;
    anchor = control; tip.textContent = control.getAttribute('aria-label') || control.textContent.trim();
    control.setAttribute('aria-describedby', [control.getAttribute('aria-describedby'), tip.id].filter(Boolean).join(' ')); tip.hidden = false;
    const box = control.getBoundingClientRect(), size = tip.getBoundingClientRect();
    tip.style.left = `${Math.max(8, Math.min(box.right + 8, target.innerWidth - size.width - 8))}px`;
    tip.style.top = `${Math.max(8, Math.min(box.top + (box.height - size.height) / 2, target.innerHeight - size.height - 8))}px`;
  }
  function update() {
    hide(); const effective = desktop.matches && collapsed;
    layout.classList.toggle('teacher-sidebar-collapsed', effective); toggle.hidden = !desktop.matches;
    const label = effective ? 'ขยายเมนู' : 'ย่อเมนู'; toggle.setAttribute('aria-expanded', String(!effective)); toggle.setAttribute('aria-label', label); toggle.title = label;
    revealNavigationItem(sidebar.querySelector('.sidebar-menu'), sidebar.querySelector('.sidebar-item.active'));
  }
  toggle.addEventListener('click', () => {
    if (!desktop.matches) return;
    collapsed = !collapsed; try { storage?.setItem(key, String(collapsed)); } catch { /* Keep the current presentation. */ } update();
  });
  for (const control of [toggle, ...sidebar.querySelectorAll('.sidebar-item')]) {
    if (control !== toggle) control.setAttribute('aria-label', control.textContent.trim());
    control.addEventListener('pointerenter', () => show(control)); control.addEventListener('pointerleave', hide);
    control.addEventListener('focus', () => show(control)); control.addEventListener('blur', hide);
  }
  sidebar.addEventListener('click', hide); sidebar.addEventListener('keydown', event => { if (event.key === 'Escape') hide(); });
  desktop.addEventListener('change', () => { if (!desktop.matches && document.activeElement === toggle) document.getElementById('teacherMenuToggle')?.focus(); update(); });
  target.addEventListener('resize', hide); target.addEventListener('scroll', hide, true); target.addEventListener('pagehide', hide);
  document.addEventListener('teacher:viewchange', hide); update();
}
