import { getIndexSession } from '../api/index.api.js';
import { getStudentToken, clearStudentSession, STUDENT_AUTH_EVENT_KEY } from './studentAuthStorage.js';
import { getRoleToken, clearRoleSession } from './roleAuthStorage.js';
import { destinations } from './loginSession.js';
import { showToast } from '../ui/feedback.js';

// The existing Index session contract, shared by public pages.
export function createPublicSession({ onChange = () => {} } = {}) {
  const navAuth = document.getElementById('navAuth');
  const roleNames = { student: 'นักศึกษา', teacher: 'อาจารย์', department_head: 'หัวหน้าภาควิชา', department_staff: 'เจ้าหน้าที่ภาควิชา', super_admin: 'ผู้ดูแลระบบ' };
  let verifiedSession = null, authSequence = 0, authController, authTimer;
  const sessions = () => [{ type: 'student', token: getStudentToken() }, ...['teacher', 'department_staff', 'super_admin'].map(type => ({ type, token: getRoleToken(type) }))].filter(row => row.token);
  const sameSession = snapshot => {
    const current = sessions();
    return current.length === 1 && current[0].type === snapshot.type && current[0].token === snapshot.token;
  };
  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function link(text, href, className = 'btn-login') {
    const node = element('a', className, text); node.href = href; return node;
  }
  function authMessage(text, retry = false) {
    navAuth.replaceChildren(element('span', 'nav-session-status', text));
    if (retry) {
      const button = element('button', 'btn-login', 'ลองใหม่'); button.type = 'button';
      button.onclick = () => checkAuth(); navAuth.append(button);
    }
  }
  function renderGuest() {
    navAuth.replaceChildren(link('เข้าสู่ระบบ', '/login.html'), link('สมัครสมาชิก', '/register.html', 'btn-register'));
  }
  function logoutButton(snapshot) {
    const logout = element('button', 'btn-register', 'ออกจากระบบ'); logout.type = 'button';
    logout.onclick = () => {
      if (!sameSession(snapshot)) { checkAuth(); return; }
      if (snapshot.type === 'student') clearStudentSession({ expectedToken: snapshot.token });
      else clearRoleSession(snapshot.type, { expectedToken: snapshot.token });
      checkAuth();
    };
    return logout;
  }
  function renderAccount(result, snapshot) {
    const identity = element('span', 'index-user');
    identity.append(element('span', 'nav-user-name', `${result.user.first_name || ''} ${result.user.last_name || ''}`.trim() || 'ผู้ใช้งาน'),
      element('small', 'index-role', roleNames[result.role]));
    const dashboard = link('เข้าสู่ Dashboard', result.redirect);
    dashboard.onclick = async event => {
      event.preventDefault();
      const current = await checkAuth();
      if (current && sameSession(snapshot)) window.location.assign(current.redirect);
    };
    navAuth.replaceChildren(identity, dashboard, logoutButton(snapshot));
  }
  async function checkAuth() {
    const sequence = ++authSequence;
    authController?.abort(); authController = new AbortController();
    window.clearTimeout(authTimer);
    const current = sessions(), snapshot = current[0];
    const previousSession = verifiedSession;
    verifiedSession = previousSession && sameSession(previousSession) ? previousSession : null;
    navAuth.setAttribute('aria-busy', 'true');
    if (!current.length) { renderGuest(); navAuth.setAttribute('aria-busy', 'false'); onChange(verifiedSession); return null; }
    if (current.length !== 1) {
      authMessage('พบหลาย Session กรุณาเข้าสู่ระบบใหม่');
      navAuth.append(link('เข้าสู่ระบบ', '/login.html')); navAuth.setAttribute('aria-busy', 'false'); onChange(verifiedSession); return null;
    }
    if (!previousSession || !sameSession(previousSession)) authMessage('กำลังตรวจสอบสถานะเข้าสู่ระบบ…');
    onChange(verifiedSession);
    let expiresAt = Date.now() + 30000;
    // Shape/expiry only; the response from the existing Backend guards authorizes the UI.
    try {
      const claims = JSON.parse(atob(snapshot.token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      expiresAt = claims.exp * 1000;
      authTimer = window.setTimeout(checkAuth, Math.max(1, Math.min(expiresAt - Date.now(), 2147483647)));
    } catch { /* Storage already handles malformed tokens. */ }
    try {
      const result = await getIndexSession(snapshot.token, authController.signal);
      if (sequence !== authSequence || !sameSession(snapshot)) return null;
      const expectedType = result.role === 'department_head' ? 'teacher' : result.role;
      if (!Object.hasOwn(destinations, result.role) || expectedType !== snapshot.type || result.redirect !== destinations[result.role] || !result.user) throw new Error('Invalid session response');
      verifiedSession = { ...snapshot, ...result };
      if (!previousSession || !sameSession(previousSession) || previousSession.role !== result.role
        || previousSession.user.first_name !== result.user.first_name || previousSession.user.last_name !== result.user.last_name) renderAccount(result, snapshot);
      return result;
    } catch (error) {
      if (sequence !== authSequence || !sameSession(snapshot)) return null;
      verifiedSession = null;
      if ([401, 403].includes(error.status)) {
        if (snapshot.type === 'student') clearStudentSession({ expectedToken: snapshot.token });
        else clearRoleSession(snapshot.type, { expectedToken: snapshot.token });
        renderGuest();
      } else if (error.status === 428 && error.data?.code === 'TEACHER_PASSWORD_CHANGE_REQUIRED' && snapshot.type === 'teacher') {
        authMessage('กรุณาเปลี่ยนรหัสผ่านเริ่มต้น');
        navAuth.append(link('เปลี่ยนรหัสผ่าน', '/src/teacher_coop/first_password_change.html'), logoutButton(snapshot));
      } else {
        authMessage('ยังตรวจสอบ Session ไม่ได้', true); navAuth.append(logoutButton(snapshot));
      }
      return null;
    } finally {
      if (sequence === authSequence) {
        navAuth.setAttribute('aria-busy', 'false'); onChange(verifiedSession);
        window.clearTimeout(authTimer);
        if (sameSession(snapshot)) authTimer = window.setTimeout(checkAuth, Math.max(1, Math.min(expiresAt - Date.now(), 30000)));
      }
    }
  }
  window.addEventListener('storage', event => {
    if (event.key === null || [STUDENT_AUTH_EVENT_KEY, 'token', 'teacherToken', 'staffToken', 'superAdminToken'].includes(event.key)) checkAuth();
  });
  window.addEventListener('focus', () => checkAuth());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkAuth(); });

  function updateActions(root) {
    root.querySelectorAll('.job-action').forEach(action => {
      const guest = sessions().length === 0;
      const authenticated = verifiedSession && sameSession(verifiedSession);
      const student = authenticated && verifiedSession.role === 'student';
      action.hidden = !guest && !authenticated;
      action.href = student ? '/src/student_coop/student_coop.html#panel-job-matching'
        : authenticated ? verifiedSession.redirect : '/login.html?next=student-job-search';
      action.textContent = student ? 'ดูรายละเอียดในระบบนักศึกษา' : authenticated ? 'เข้าสู่ Dashboard' : 'เข้าสู่ระบบเพื่อดูรายละเอียด';
    });
  }
  function bindActions(root) {
  root.addEventListener('click', async event => {
    const action = event.target.closest('.job-action');
    const snapshot = verifiedSession;
    if (action && snapshot && sameSession(snapshot) && snapshot.role !== 'student') {
      event.preventDefault();
      const current = await checkAuth();
      if (current && sameSession(snapshot)) window.location.assign(current.redirect);
      return;
    }
    if (action && sessions().length && !(verifiedSession?.role === 'student' && sameSession(verifiedSession))) {
      event.preventDefault(); showToast('กรุณารอการตรวจสอบ Session หรือใช้ Dashboard ตามบทบาทของคุณ', 'info'); checkAuth();
    }
  });
  }
  window.addEventListener('pagehide', () => { authSequence++; authController?.abort(); window.clearTimeout(authTimer); });
  return { checkAuth, sessions, sameSession, updateActions, bindActions, get verifiedSession() { return verifiedSession; } };
}
