import { mountContentModal } from '../ui/feedback.js';
import { staffIcon } from './staffIcons.js';

// Presentation only: keep the original anchors/listeners and all navigation/session decisions.
export function mountStaffSidebar({ document }) {
  const get = id => document.getElementById(id), target = document.defaultView;
  const sidebar = get('staffSidebar'), overlay = get('staffSidebarOverlay'), layout = sidebar?.parentElement;
  if (!sidebar || !overlay || !layout) return;
  const toggle = get('staffSidebarToggle'), open = get('staffMenuToggle'), close = get('staffSidebarClose');
  for (const element of document.querySelectorAll('[data-staff-icon]')) element.replaceChildren(staffIcon(document, element.dataset.staffIcon));
  const slot = document.createComment('Staff sidebar desktop position'); layout.insertBefore(slot, sidebar);
  const mobile = target.matchMedia('(max-width: 767px)');
  let collapsed = false;
  const drawer = mountContentModal({ document, overlay, panel: sidebar, initialFocus: close,
    returnFocus: open, fallbackFocus: get('staffWorkspace'),
    onClose: () => {
      sidebar.removeAttribute('role'); sidebar.removeAttribute('aria-modal'); sidebar.removeAttribute('aria-hidden');
      slot.after(sidebar); sidebar.hidden = false; close.hidden = true; open.setAttribute('aria-expanded', 'false');
    },
  });
  toggle.hidden = open.hidden = false;
  document.body.dataset.staffNavigation = 'ready';
  toggle.addEventListener('click', () => {
    if (mobile.matches) return;
    collapsed = !collapsed; layout.classList.toggle('staff-sidebar-collapsed', collapsed);
    toggle.setAttribute('aria-expanded', String(!collapsed));
    const label = collapsed ? 'ขยายแถบเมนู' : 'ย่อแถบเมนู'; toggle.setAttribute('aria-label', label); toggle.title = label;
  });
  open.addEventListener('click', () => {
    if (!mobile.matches || drawer.isOpen) return;
    overlay.append(sidebar); close.hidden = false; sidebar.setAttribute('role', 'dialog');
    open.setAttribute('aria-expanded', 'true'); drawer.open();
  });
  close.addEventListener('click', () => drawer.close());
  sidebar.addEventListener('click', event => {
    if (!drawer.isOpen || !event.target.closest('a[href]') || event.defaultPrevented
      || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    // Do not intercept the anchor: the existing Staff/Teacher workspace handlers own the action.
    drawer.close();
  });
  function viewportChanged() {
    if (!mobile.matches && drawer.isOpen) { drawer.close(); toggle.focus({ preventScroll: true }); }
    else if (mobile.matches && sidebar.contains(document.activeElement) && !drawer.isOpen) open.focus({ preventScroll: true });
  }
  mobile.addEventListener('change', viewportChanged);
  target.addEventListener('pagehide', () => drawer.close());
  document.addEventListener('staff:viewchange', () => { if (drawer.isOpen) drawer.close(); });
}
