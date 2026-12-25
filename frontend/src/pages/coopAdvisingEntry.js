import { mountCoopAdvisingWorkspace } from './coopAdvisingWorkspace.js';
import { createCoopAdvisingApi } from '../api/coopAdvising.api.js';
import { subscribeStudentSession } from '../auth/studentAuthStorage.js';

// Existing page navigation and session modules remain responsible for access.
const entries = [...document.querySelectorAll('[data-coop-advising-role]')].map(root => {
  const role = root.dataset.coopAdvisingRole;
  return { root, role, workspace: mountCoopAdvisingWorkspace({ root, role }), visible: false };
});
const chairmanLink = document.getElementById('coopChairmanLink');
let generation = 0;
function sync() {
  for (const entry of entries) {
    const visible = !entry.root.hidden && (entry.role !== 'student' || entry.root.classList.contains('active'));
    if (visible !== entry.visible) { entry.visible = visible; entry.workspace?.setActive(visible); }
  }
}
async function refreshChairman() {
  const current = ++generation;
  if (!chairmanLink) return;
  chairmanLink.hidden = true;
  const api = createCoopAdvisingApi('teacher'), token = api.getToken();
  if (!token) return;
  try {
    const data = await api.request('/options');
    if (current === generation && api.getToken() === token) chairmanLink.hidden = !data.chairman_assignments.length;
  } catch { /* No grant evidence means no chairman navigation. Native workspace shows activation errors. */ }
}
function clear() {
  ++generation; if (chairmanLink) chairmanLink.hidden = true;
  for (const entry of entries) { entry.workspace?.setActive(false); entry.workspace?.clear(); entry.visible = false; }
}
const observer = new MutationObserver(sync);
for (const entry of entries) observer.observe(entry.root, { attributes: true, attributeFilter: ['hidden', 'class'] });
document.addEventListener('teacher:viewchange', sync);
document.addEventListener('coop-advising:context', event => {
  if (chairmanLink) chairmanLink.hidden = !event.detail.chairman_assignments.length;
});
if (entries.some(entry => entry.role === 'student')) subscribeStudentSession(() => { clear(); sync(); });
window.addEventListener('storage', () => { clear(); refreshChairman(); sync(); });
window.addEventListener('pagehide', clear);
window.addEventListener('pageshow', event => { if (event.persisted) { refreshChairman(); sync(); } });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') for (const entry of entries) if (entry.visible) entry.workspace?.synchronize();
});
refreshChairman(); sync();
