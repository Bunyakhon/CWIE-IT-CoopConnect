import { mountContentModal } from '../ui/feedback.js';
import { headIcon } from './departmentHeadIcons.js';

// Presentation only: keep the original anchors/listeners and all navigation/session decisions.
export function mountHeadSidebar({ document }) {
  const get = id => document.getElementById(id), target = document.defaultView;
  const sidebar = get('headSidebar'), overlay = get('headSidebarOverlay'), layout = sidebar?.parentElement;
  if (!sidebar || !overlay || !layout) return;
  const toggle = get('headSidebarToggle'), open = get('headSidebarOpen'), close = get('headSidebarClose');
  for (const element of document.querySelectorAll('[data-head-icon]')) element.replaceChildren(headIcon(document, element.dataset.headIcon));
  const slot = document.createComment('Head sidebar desktop position'); layout.insertBefore(slot, sidebar);
  const mobile = target.matchMedia('(max-width: 767px)');
  let collapsed = false;
  const drawer = mountContentModal({ document, overlay, panel: sidebar, initialFocus: close,
    returnFocus: open, fallbackFocus: get('headWorkspace'),
    onClose: () => {
      sidebar.removeAttribute('role'); sidebar.removeAttribute('aria-modal'); sidebar.removeAttribute('aria-hidden');
      slot.after(sidebar); sidebar.hidden = false; close.hidden = true; open.setAttribute('aria-expanded', 'false');
    },
  });
  toggle.hidden = open.hidden = false;
  document.body.dataset.headNavigation = 'ready';
  toggle.addEventListener('click', () => {
    if (mobile.matches) return;
    collapsed = !collapsed; layout.classList.toggle('head-sidebar-collapsed', collapsed);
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
    // Do not intercept the anchor: the existing Head/Teacher workspace handlers own the action.
    drawer.close();
  });
  function viewportChanged() {
    if (!mobile.matches && drawer.isOpen) { drawer.close(); toggle.focus({ preventScroll: true }); }
    else if (mobile.matches && sidebar.contains(document.activeElement) && !drawer.isOpen) open.focus({ preventScroll: true });
  }
  mobile.addEventListener('change', viewportChanged);
  target.addEventListener('pagehide', () => drawer.close());
  document.addEventListener('head:viewchange', () => { if (drawer.isOpen) drawer.close(); });
}
