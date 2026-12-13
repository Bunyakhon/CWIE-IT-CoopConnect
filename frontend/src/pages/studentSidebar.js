import { headIcon } from './departmentHeadIcons.js';
import { revealNavigationItem } from '../ui/navigationScroll.js';

// Student-only presentation state. The existing navigation/RBAC handlers own every menu action.
export function mountStudentSidebar({ document }) {
  const target = document.defaultView, sidebar = document.getElementById('studentSidebar');
  const layout = sidebar?.parentElement, toggle = document.getElementById('studentSidebarToggle');
  if (!sidebar || !layout || !toggle || sidebar.dataset.collapseMounted) return;
  sidebar.dataset.collapseMounted = 'true'; toggle.replaceChildren(headIcon(document, 'panelLeft'));
  const desktop = target.matchMedia('(min-width: 768px)'), key = 'fitm.student.sidebar.collapsed';
  let collapsed = false, preference = null, anchor = null;
  try { preference = target.localStorage; collapsed = preference.getItem(key) === 'true'; } catch { /* In-memory preference remains usable. */ }
  const tooltip = document.createElement('div'); tooltip.id = 'studentSidebarTooltip'; tooltip.className = 'student-sidebar-tooltip';
  tooltip.setAttribute('role', 'tooltip'); tooltip.hidden = true; document.body.append(tooltip);
  const items = [...sidebar.querySelectorAll('.sidebar-item')];
  for (const item of items) item.setAttribute('aria-label', item.querySelector('.sidebar-text')?.textContent.trim() || item.textContent.trim());
  function hideTooltip() {
    if (anchor) {
      const described = (anchor.getAttribute('aria-describedby') || '').split(/\s+/).filter(value => value && value !== tooltip.id);
      if (described.length) anchor.setAttribute('aria-describedby', described.join(' ')); else anchor.removeAttribute('aria-describedby');
    }
    anchor = null; tooltip.hidden = true;
  }
  function showTooltip(control) {
    hideTooltip();
    if (!desktop.matches || control !== toggle && !collapsed) return;
    anchor = control;
    tooltip.textContent = control === toggle ? toggle.getAttribute('aria-label') : [control.getAttribute('aria-label'), control.disabled ? control.title : ''].filter(Boolean).join(' · ');
    control.setAttribute('aria-describedby', [control.getAttribute('aria-describedby'), tooltip.id].filter(Boolean).join(' '));
    tooltip.hidden = false;
    const box = control.getBoundingClientRect(), size = tooltip.getBoundingClientRect();
    tooltip.style.left = `${Math.max(8, Math.min(box.right + 8, target.innerWidth - size.width - 8))}px`;
    tooltip.style.top = `${Math.max(8, Math.min(box.top + (box.height - size.height) / 2, target.innerHeight - size.height - 8))}px`;
  }
  function update() {
    hideTooltip();
    const effective = desktop.matches && collapsed;
    layout.classList.toggle('student-sidebar-collapsed', effective); toggle.hidden = !desktop.matches;
    const label = effective ? 'ขยายเมนู' : 'ย่อเมนู';
    toggle.setAttribute('aria-expanded', String(!effective)); toggle.setAttribute('aria-label', label); toggle.title = label;
    revealNavigationItem(sidebar.querySelector('.sidebar-menu'), sidebar.querySelector('.sidebar-item.active'));
  }
  toggle.addEventListener('click', () => {
    if (!desktop.matches) return;
    collapsed = !collapsed; try { preference?.setItem(key, String(collapsed)); } catch { /* Keep the current view until reload. */ }
    update();
  });
  for (const control of [toggle, ...items]) {
    control.addEventListener('pointerenter', () => showTooltip(control)); control.addEventListener('pointerleave', hideTooltip);
    control.addEventListener('focus', () => showTooltip(control)); control.addEventListener('blur', hideTooltip);
  }
  sidebar.addEventListener('keydown', event => { if (event.key === 'Escape') hideTooltip(); });
  sidebar.addEventListener('click', hideTooltip);
  desktop.addEventListener('change', () => { if (!desktop.matches && document.activeElement === toggle) sidebar.querySelector('.sidebar-item.active')?.focus(); update(); });
  target.addEventListener('resize', hideTooltip); target.addEventListener('scroll', hideTooltip, true); target.addEventListener('pagehide', hideTooltip);
  update();
}
