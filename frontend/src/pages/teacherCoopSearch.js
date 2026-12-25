import { mountCoopSearch } from './coopSearch.js';
import { teacherRequest, getCurrentTeacher } from '../api/teacherProjectAdvisor.api.js';
import { getRoleToken } from '../auth/roleAuthStorage.js';

const root = document.getElementById('teacherCoopSearch');
if (root && document.body.dataset.workflowRole === 'teacher') {
  let workspace, sessionCheck;
  function invalidate(error) { document.dispatchEvent(new CustomEvent('teacher:coop-session-invalid', { detail: { status: error.status } })); }
  async function request(path, options) {
    const token = getRoleToken('teacher');
    try { return await teacherRequest('/api/teachers/coop-search' + path, options); }
    catch (error) {
      // A resource 403 does not revoke a valid Teacher/Head session.
      if (error.status === 403 && token && token === getRoleToken('teacher')) {
        sessionCheck ||= getCurrentTeacher().finally(() => { sessionCheck = null; });
        try { await sessionCheck; }
        catch (sessionError) { if ([401,403].includes(sessionError.status) && token === getRoleToken('teacher')) invalidate(sessionError); }
      }
      throw error;
    }
  }
  function mount() { return mountCoopSearch({ root, request, getToken: () => getRoleToken('teacher'),
    onUnauthorized: invalidate }); }
  const active = () => document.body.dataset.teacherView === 'teacherCoopSearch';
  function errorState(session = false) {
    const heading = document.createElement('h2'), message = document.createElement('p');
    heading.textContent = 'ค้นหาข้อมูลสหกิจศึกษา'; message.setAttribute('role','alert');
    message.textContent = session ? 'เซสชันไม่พร้อมใช้งาน กรุณาเข้าสู่ระบบอีกครั้ง' : 'เปิดพื้นที่ค้นหาไม่สำเร็จ ระบบจะตรวจสอบเมื่อเปิดเมนูนี้อีกครั้ง';
    root.replaceChildren(heading, message);
    if (session) {
      const signIn = document.createElement('a'); signIn.className = 'teacher-button'; signIn.textContent = 'เข้าสู่ระบบ'; signIn.href = '/login.html'; root.append(signIn);
    }
  }
  function activate() {
    const opened = workspace;
    const failed = () => { if (workspace === opened) { opened?.dispose(); workspace = null; errorState(); } };
    try { Promise.resolve(opened?.setActive(active())).catch(failed); } catch { failed(); }
  }
  function start() {
    workspace?.dispose(); workspace = null;
    if (!getRoleToken('teacher')) { errorState(true); return; }
    try { workspace = mount(); activate(); } catch { errorState(); }
  }
  start();
  document.addEventListener('teacher:viewchange', () => { if (workspace) activate(); else if (active()) start(); });
  document.addEventListener('teacher:coop-session-invalid', () => { workspace?.dispose(); workspace = null; errorState(true); });
  window.addEventListener('pagehide', () => workspace?.dispose());
  window.addEventListener('pageshow', event => { if (event.persisted) start(); });
  window.addEventListener('storage', () => { if (!getRoleToken('teacher')) { workspace?.dispose(); workspace = null; errorState(true); } });
}
