import { apiRequest } from '../api/client.js';
import { roleClaims } from '../auth/roleAuthStorage.js';

const workspaceNames = { teacher: 'อาจารย์', project_advisor: 'ที่ปรึกษาโครงการ', department_head: 'หัวหน้าภาควิชา', department_staff: 'เจ้าหน้าที่ภาควิชา', chair: 'ประธานสหกิจศึกษา' };
const accountTabs = new Set(['student', 'teacher', 'department_staff', 'super_admin', 'all']);
const panels = new Set(['overview', 'accounts', 'permissions', 'data', 'settings', 'audit', 'self', 'week5', 'workspaces']);

// Existing hashes remain valid. Extended hashes only select existing views,
// account tabs and workspace resources; they never change the actor or claims.
export function readAdminRoute(hash = '') {
  const [path, query = ''] = hash.replace(/^#/, '').split('?'), [panel, context, resource] = path.split('/');
  if (panel === 'workspace' && Object.hasOwn(workspaceNames, context)) {
    return { panel: 'workspaces', workspace: context, resource: resource && /^[a-z0-9_-]+$/.test(resource) ? resource : null, status: new URLSearchParams(query).get('status') || '' };
  }
  return { panel: panels.has(panel) ? panel : 'overview', tab: panel === 'accounts' && accountTabs.has(context) ? context : null };
}

export function mountAdminShell({ document, target, canLeave, getToken }) {
  const get = id => document.getElementById(id), body = document.body;
  const storageKey = 'cwie.super-admin.sidebar-collapsed';
  const narrow = () => target.matchMedia('(max-width: 1023px)').matches;
  let collapsed = false;
  let photoRequest = null, photoUrl = null;
  try { collapsed = target.localStorage.getItem(storageKey) === 'true'; } catch { /* UI preferences are optional. */ }
  function profileClose(returnFocus = false) {
    const profile = get('adminProfileMenu');
    if (profile.open) { profile.open = false; if (returnFocus) get('adminProfileToggle').focus(); }
  }
  function toggleState() {
    const expanded = narrow() ? body.classList.contains('admin-drawer-open') : !collapsed;
    const label = narrow() ? expanded ? 'ปิดเมนู' : 'เปิดเมนู' : expanded ? 'ย่อแถบเมนู' : 'ขยายแถบเมนู';
    get('adminMenuToggle').setAttribute('aria-expanded', String(expanded));
    get('adminMenuToggle').setAttribute('aria-label', label); get('adminMenuToggle').title = label;
    body.classList.toggle('admin-sidebar-collapsed', collapsed && !narrow());
  }
  function collapse(value) {
    collapsed = value; toggleState();
    try { target.localStorage.setItem(storageKey, String(value)); } catch { /* No session data is stored here. */ }
  }
  function drawer(open, returnFocus = false) {
    open = !!open && narrow(); profileClose();
    body.classList.toggle('admin-drawer-open', open);
    get('adminDrawerBackdrop').hidden = !open;
    get('adminHeader').inert = get('adminMain').inert = open;
    get('adminSidebar').inert = narrow() && !open;
    if (open) { get('adminSidebar').setAttribute('role', 'dialog'); get('adminSidebar').setAttribute('aria-modal', 'true'); get('adminMenuClose').focus(); }
    else { get('adminSidebar').removeAttribute('role'); get('adminSidebar').removeAttribute('aria-modal'); if (returnFocus) get('adminMenuToggle').focus(); }
    toggleState();
  }
  function sync({ has, canOpen, authenticated, panel, tab, selection }) {
    const legacy = !!has('accounts.read') && !!has('overview.read');
    const criteria = ['IT', 'INE'].some(p => has(`coop-prerequisite-catalog.${p}.manage`));
    const links = [...get('adminNav').querySelectorAll('a')];
    for (const link of links) {
      const workspace = link.dataset.adminWorkspace, resource = link.dataset.adminResource;
      if (workspace) link.hidden = !authenticated || !(resource === 'criteria' ? criteria : resource === 'f05' ? has('companies.read') : resource ? legacy : legacy || workspace === 'teacher' && has('coop-search.read') || workspace === 'department_staff' && (has('companies.read') || criteria));
      else if (link.dataset.panel) link.hidden = !canOpen(link.dataset.panel);
      else if (link.hasAttribute('data-admin-staff-link')) link.hidden = !authenticated;
      link.removeAttribute('aria-current');
    }
    let current;
    if (panel === 'workspaces') current = links.find(link => !link.hidden && link.dataset.adminWorkspace === selection?.workspace && link.dataset.adminResource === selection?.resource)
      || links.find(link => !link.hidden && link.dataset.adminWorkspace === selection?.workspace && !link.dataset.adminResource);
    else if (panel === 'accounts') {
      const group = ['teacher', 'department_staff'].includes(tab) ? 'teacher' : tab === 'student' ? 'student' : 'all';
      current = links.find(link => link.dataset.adminTab === group);
    } else current = links.find(link => link.dataset.panel === panel);
    current?.setAttribute('aria-current', 'page');
    const disclosure = get('adminWorkspaceNavigation');
    disclosure.hidden = ![...disclosure.querySelectorAll('a')].some(link => !link.hidden);
    if (current && disclosure.contains(current)) disclosure.open = true;
    for (const group of get('adminNav').querySelectorAll('.admin-nav-section')) group.hidden = ![...group.querySelectorAll('a')].some(link => !link.hidden);
  }
  function clearAvatar() {
    photoRequest?.abort(); photoRequest = null;
    get('adminProfileAvatar').textContent = '—';
    get('adminProfileToggle').setAttribute('aria-label', 'เมนูบัญชีของฉัน');
    if (photoUrl) target.URL.revokeObjectURL(photoUrl);
    photoUrl = null;
  }
  async function loadAvatar(sessionToken, initials) {
    const controller = new AbortController(); photoRequest = controller;
    const current = () => photoRequest === controller && getToken() === sessionToken;
    let url = null;
    try {
      const blob = await apiRequest('/api/teachers/me/profile-image', { auth: false, responseType: 'blob', signal: controller.signal, headers: { Authorization: `Bearer ${sessionToken}` } });
      if (!current()) return;
      if (!(blob instanceof target.Blob) || !['image/jpeg', 'image/png', 'image/webp'].includes(blob.type) || !blob.size || blob.size > 5 * 1024 * 1024) throw Error('รูปโปรไฟล์ไม่ถูกต้อง');
      url = target.URL.createObjectURL(blob);
      const image = document.createElement('img'); image.alt = ''; image.src = url;
      await image.decode();
      if (!current()) return;
      get('adminProfileAvatar').replaceChildren(image);
      photoUrl = url; url = null;
    } catch {
      if (current()) get('adminProfileAvatar').textContent = initials;
    } finally {
      if (url) target.URL.revokeObjectURL(url);
      if (photoRequest === controller) photoRequest = null;
    }
  }
  function identity(data, sessionToken) {
    clearAvatar();
    const names = [data?.first_name, data?.last_name].filter(Boolean);
    const name = names.join(' '), initials = names.map(part => Array.from(part)[0]).join('') || 'SA';
    get('adminName').textContent = name || 'Super Admin';
    get('adminProfileToggle').setAttribute('aria-label', ['เมนูบัญชีของฉัน', name, 'Super Admin'].filter(Boolean).join(' · '));
    get('adminTeacherDashboard').hidden = data?.actor_type !== 'teacher';
    // Bind the owner-only image request to the same Teacher session verified by Admin /me.
    const teacher = data?.actor_type === 'teacher' && roleClaims(sessionToken, 'teacher');
    if (teacher && teacher.id === data.id && sessionToken === getToken()) void loadAvatar(sessionToken, initials);
    else get('adminProfileAvatar').textContent = initials;
  }
  get('adminMenuToggle').addEventListener('click', () => narrow() ? drawer(!body.classList.contains('admin-drawer-open')) : collapse(!collapsed));
  get('adminMenuClose').addEventListener('click', () => drawer(false, true));
  get('adminDrawerBackdrop').addEventListener('click', () => drawer(false, true));
  get('adminWorkspaceNavigation').addEventListener('click', event => { if (event.target.closest('summary')?.parentElement === get('adminWorkspaceNavigation') && collapsed && !narrow()) collapse(false); });
  get('adminProfileMenu').addEventListener('toggle', event => get('adminProfileToggle').setAttribute('aria-expanded', String(event.target.open)));
  document.addEventListener('click', event => {
    if (event.target.closest('.admin-skip')) { event.preventDefault(); get('adminMain').focus(); return; }
    if (!get('adminProfileMenu').contains(event.target)) profileClose();
    const link = event.target.closest('a[href]');
    if (link && (get('adminNav').contains(link) || get('adminProfileLinks').contains(link))) {
      if (!link.getAttribute('href').startsWith('#') && !canLeave()) { event.preventDefault(); return; }
      profileClose();
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && get('adminProfileMenu').open) { event.preventDefault(); profileClose(true); }
    if (!body.classList.contains('admin-drawer-open')) return;
    if (event.key === 'Escape') { event.preventDefault(); drawer(false, true); }
    if (event.key === 'Tab') {
      const items = [...get('adminSidebar').querySelectorAll('a[href],button:not(:disabled),summary')].filter(node => !node.hidden && node.getClientRects().length);
      const first = items[0], last = items.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  });
  let wasNarrow = narrow();
  target.addEventListener('resize', () => { const next = narrow(); if (next !== wasNarrow) { wasNarrow = next; drawer(false); } });
  drawer(false);
  return { drawer, sync, identity, clearAvatar, profileClose, narrow };
}
