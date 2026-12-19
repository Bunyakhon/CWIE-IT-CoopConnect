import { workspaceUi } from './coopWorkspaceUi.js';
import { mountStaffTeacherActions } from './staffTeacherActions.js';
import { showConfirmModal, showToast } from '../ui/feedback.js';
import '../styles/coop_prerequisite_catalog.css';
import '../styles/c04_f06_actions.css';

let fieldId = 0;
const dateTime = value => value && Number.isFinite(new Date(value).getTime())
  ? new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok' }).format(new Date(value)) : 'ไม่ระบุ';
// One workspace and API contract for Staff and explicitly scoped Admins.
export function mountEligibilityCriteria({ root, request, getToken, canOpenSettings = () => false, onUnauthorized = () => {} }) {
  const doc = root.ownerDocument, token = getToken(), ui = workspaceUi(doc), staff = doc.body.dataset.workflowRole === 'department_staff';
  const actionScope=staff ? 'c04-f06-actions c04-criteria-actions' : 'c04-f06-actions';
  const { node } = ui, hadClass = root.classList.contains('prerequisite-catalog'), hadWorkspaceClass = root.classList.contains('coop-workspace');
  const styleAction = (el,intent='neutral',symbol) => {for (const cls of [...el.classList]) if (cls.startsWith('cwie-action--')) el.classList.remove(cls);el.classList.add('cwie-action',`cwie-action--${intent}`);if (symbol && !el.querySelector('i')) el.prepend(icon(symbol));return el;};
  const button = (label,action,primary=false) => styleAction(ui.button(label,action,primary),primary ? 'add' : 'neutral');
  root.classList.add('prerequisite-catalog', 'coop-workspace', 'criteria-workspace','c04-f06-actions'); root.tabIndex = -1;
  if(staff)root.classList.add('c04-criteria-actions');
  const dialog = ui.modal(root);
  dialog.panel.classList.add('prerequisite-catalog', 'criteria-workspace','c04-f06-actions');
  if(staff)dialog.panel.classList.add('c04-criteria-actions');
  let disposed = false, busy = false, confirming = false, closeConfirm, serial = 0;
  let programs = [], grades = [], program = '', sets = [], selected = null, courses = [], search = '', filter = '', requestPeriod = null;
  const live = () => !disposed && !!token && getToken() === token;
  const rowMenuId = `criteria-row-menu-${++fieldId}`;
  const rowMenu = mountStaffTeacherActions({ document: doc, target: doc.defaultView, getToken, id: rowMenuId, className: 'coop-action-menu criteria-action-menu '+actionScope,
    available: () => live() && !busy && !confirming && !dialog.isOpen && !root.closest('[hidden]'), onError: e => error(e) });
  const programNames = { IT: 'เทคโนโลยีสารสนเทศ', INE: 'วิศวกรรมสารสนเทศและเครือข่าย' };
  const icon = name => { const el = node('i', undefined, `fa-solid fa-${name}`); el.setAttribute('aria-hidden', 'true'); return el; };
  let loadFailed = false;
  const status = item => item.is_active ? 'เปิดใช้งาน' : 'ปิดใช้งาน';
  const field = (label, control) => {
    const wrap = node('label'), text = node('span', label + (control.required ? ' *' : ''), 'criteria-field-label'), hint = node('span', undefined, 'criteria-field-error');
    control.id ||= `criteria-field-${++fieldId}`; hint.id = `${control.id}-error`; hint.hidden = true;
    wrap.htmlFor = control.id;
    control.setAttribute('aria-describedby', hint.id); wrap.classList.toggle('criteria-checkbox', control.type === 'checkbox');
    wrap.append(text, control, hint); return wrap;
  };
  const input = (type, props = {}) => Object.assign(node('input'), { type, ...props });
  const option = (select, value, label) => { const o = node('option', label); o.value = value; select.append(o); };
  const heading = node('header', undefined, 'criteria-heading'), tabs = node('div', undefined, 'criteria-tabs');
  const title = node(doc.body.dataset.workflowRole === 'department_staff' ? 'h1' : 'h2', 'จัดการเกณฑ์สหกิจศึกษา');
  title.id = root.id ? `${root.id}Heading` : `criteria-heading-${++fieldId}`;
  const headingText = node('div'); headingText.append(title, node('p', 'กำหนด GPAX และรายวิชาที่ต้องผ่าน แยกตามหลักสูตรและปีการศึกษา'));
  heading.append(icon('list-check'), headingText);
  tabs.setAttribute('role', 'group'); tabs.setAttribute('aria-label', 'หลักสูตรที่ได้รับสิทธิ์จัดการ');
  const summary = node('div', undefined, 'criteria-summary'), toolbar = node('div', undefined, 'catalog-toolbar');
  const opening = node('section', undefined, 'criteria-opening'), message = node('p', '', 'criteria-message'), content = node('div'); message.setAttribute('aria-live', 'polite');
  opening.hidden = true;
  const reload = button('รีเฟรชข้อมูล', () => load(true)), addSet = button('เพิ่มชุดเกณฑ์', () => editSet(null), true);
  reload.prepend(icon('arrow-rotate-right')); addSet.prepend(icon('plus')); if (!staff) heading.append(reload);
  const programHistory = button('ประวัติหลักสูตร', () => history()); programHistory.prepend(icon('clock-rotate-left'));
  if(staff)styleAction(programHistory,'history');
  toolbar.append(addSet, programHistory);
  root.replaceChildren(heading, tabs, opening, summary, toolbar, message, ...(staff ? [reload] : []), content);
  function controls() {
    if (busy || confirming || dialog.isOpen) rowMenu.close();
    root.setAttribute('aria-busy', String(busy));
    for (const c of root.querySelectorAll('button,input,select')) c.disabled = busy || confirming || dialog.isOpen || !programs.length || c.dataset.locked === 'true';
    reload.disabled = busy || confirming || dialog.isOpen;
    reload.hidden = staff && (!loadFailed || !live() || message.getAttribute('role') !== 'alert' || !message.textContent);
    reload.replaceChildren(icon('arrow-rotate-right'), doc.createTextNode(busy ? 'กำลังโหลด...' : staff || loadFailed ? 'ลองอีกครั้ง' : programs.length ? 'รีเฟรชข้อมูล' : 'ตรวจสอบสิทธิ์อีกครั้ง'));
    message.hidden = !message.textContent;
  }
  function error(e) {
    if (!live()) return;
    const text = e.status === 403 ? 'สิทธิ์จัดการหลักสูตรเปลี่ยนไป กรุณาตรวจสอบสิทธิ์อีกครั้งหรือติดต่อผู้ดูแล'
      : !e.status || e.status >= 500 && e.status !== 503 ? 'ติดต่อระบบเกณฑ์ไม่สำเร็จ กรุณาลองใหม่ ร่างที่กรอกยังอยู่' : e.message || 'ดำเนินการไม่สำเร็จ กรุณาลองใหม่';
    message.textContent = text; message.setAttribute('role', 'alert'); if (dialog.isOpen) dialog.message.textContent = text;
    showToast(text, 'error');
    if (e.status === 409 && e.data?.code === 'C04_STALE_REVISION' && dialog.isOpen) offerLatestDraft();
    if ([401, 403].includes(e.status)) { programs = []; sets = []; courses = []; selected = null;
      dialog.dirty = false; dialog.busy = false; dialog.close(); render(); onUnauthorized(e); }
  }
  function confirm(title, text, action, danger = false) {
    if (busy || confirming || dialog.isOpen || !live()) return;
    confirming = true; controls();
    closeConfirm = showConfirmModal({ className:actionScope, title, message: text, fallbackFocus: root, variant: danger ? 'danger' : 'primary', confirmLabel: danger ? 'ลบ' : 'ยืนยัน', onConfirm: async () => { confirming = false; if (live()) await action(); },
      onClose: () => { confirming = false; closeConfirm = undefined; controls(); } });
  }
  function submitForm(form, description, action) {
    if (busy || confirming || dialog.busy || !live()) return;
    if (form.dataset.conflict === 'true') { dialog.message.textContent = 'กรุณาโหลดและตรวจสอบข้อมูลล่าสุดก่อนใช้ร่างนี้บันทึก'; return; }
    const invalid = [...form.querySelectorAll('input,select')].filter(c => {
      c.setCustomValidity(c.required && c.type === 'text' && !c.value.trim() ? 'กรุณาระบุข้อมูล' : '');
      const valid = c.checkValidity(), hint = doc.getElementById(`${c.id}-error`);
      c.setAttribute('aria-invalid', String(!valid));
      if (hint) { hint.hidden = valid; hint.textContent = valid ? '' : c.validationMessage; }
      return !valid;
    });
    const errors = form.querySelector('.criteria-form-errors'); errors.replaceChildren(); errors.hidden = !invalid.length;
    if (invalid.length) {
      errors.append(node('strong', 'กรุณาตรวจสอบข้อมูลก่อนบันทึก'));
      for (const c of invalid) {
        const link = node('a', c.closest('label').firstChild.textContent); link.href = `#${c.id}`;
        link.addEventListener('click', e => { e.preventDefault(); c.focus(); }); errors.append(link);
      }
      errors.focus(); return;
    }
    let accepted = false;
    confirming = true; dialog.busy = true; controls();
    closeConfirm = showConfirmModal({ className:actionScope, title: 'ยืนยันการบันทึกเกณฑ์', message: description + ' ระบบจะบันทึกประวัติ โดยเกณฑ์ในคำร้องที่ยื่นแล้วคงเดิม', parentModal: dialog.parent,
      onConfirm: async () => { accepted = true; },
      onClose: () => {
        confirming = false; closeConfirm = undefined; dialog.busy = false; controls();
        // Resume the parent modal before saving so success can close it and refresh.
        if (accepted) queueMicrotask(() => { if (live() && dialog.isOpen) action(); });
      } });
  }
  async function load(permissions = false) {
    if (!live() || busy || dialog.isOpen || confirming) return;
    busy = true; loadFailed = false; const ticket = ++serial; message.setAttribute('role', 'status'); message.textContent = 'กำลังโหลดเกณฑ์...'; controls();
    try {
      if (permissions) {
        const { data } = await request('/permissions'); if (!live() || ticket !== serial) return;
        if (!Array.isArray(data.grade_options) || data.default_minimum_grade !== 'C' || data.grade_options.length !== 5 || data.grade_options.some(g => !['A', 'B+', 'B', 'C+', 'C'].includes(g))) throw Error('ตัวเลือกเกรดขั้นต่ำยังไม่พร้อม');
        programs = data.programs; grades = data.grade_options; if (!programs.includes(program)) program = programs[0] || '';
      }
      if (!programs.length) { selected = null; sets = []; courses = []; render(); message.textContent = ''; return; }
      const { data } = await request('?' + new URLSearchParams({ program })); if (!live() || ticket !== serial) return;
      sets = data.sets; requestPeriod = data.request_period; const next = sets.find(s => s.id === selected?.id);
      if (next) { const detail = await request('/' + encodeURIComponent(next.id)); if (!live() || ticket !== serial) return; selected = detail.data.set; courses = detail.data.courses; }
      else { selected = null; courses = []; }
      render(); message.textContent = '';
      message.setAttribute('role', 'status');
    } catch (e) {
      if (!live() || ticket !== serial) return;
      loadFailed = true; sets = []; courses = []; selected = null; requestPeriod = null; render(); summary.hidden = true;
      content.replaceChildren(emptyState('triangle-exclamation', 'ยังโหลดชุดเกณฑ์ไม่ได้', 'ลองอีกครั้งเพื่อโหลดข้อมูลล่าสุด'));
      error(e);
    }
    finally { if (live() && ticket === serial) { busy = false; controls(); } }
  }
  async function mutate(path, method, body) {
    if (busy || !live()) return false;
    busy = true; dialog.busy = true; controls();
    const save = dialog.panel.querySelector('button[type="submit"]'); if (save) save.textContent = 'กำลังบันทึก...';
    dialog.panel.querySelectorAll('input,select,button').forEach(c => { c.disabled = true; });
    try {
      const { data } = await request(path, { method, body }); if (!live()) return false;
      if (method === 'DELETE' && selected?.id === data.id) { selected = null; courses = []; }
      if (data.set && (selected?.id === data.set.id || path === '' && method === 'POST')) selected = data.set;
      dialog.dirty = false; dialog.busy = false; dialog.close();
      showToast(method === 'DELETE' ? 'ลบข้อมูลแล้ว' : 'บันทึกข้อมูลแล้ว', 'success'); busy = false; await load();
      if (live() && doc.activeElement === doc.body) root.focus(); return true;
    } catch (e) { error(e); if(path==='/request-period' && e.status===409 && !dialog.isOpen){busy=false;await load();} return false; }
    finally { if (live()) { busy = false; dialog.busy = false; if (save) save.textContent = 'บันทึก'; dialog.panel.querySelectorAll('input,select,button').forEach(c => { c.disabled = false; }); controls(); } }
  }
  function editableButton(label, action, intent = 'neutral') {
    return styleAction(button(label, action),intent===true ? 'add' : intent,{edit:'pen-to-square',activate:'toggle-on',deactivate:'toggle-off',add:'plus'}[intent===true ? 'add' : intent]);
  }
  function emptyState(symbol, title, description, action) {
    const state = node('section', undefined, 'criteria-empty');
    state.append(icon(symbol), node('h3', title), node('p', description));
    if (action) state.append(action); return state;
  }
  function render() {
    tabs.replaceChildren(); opening.replaceChildren(); summary.replaceChildren(); content.replaceChildren();
    opening.hidden = !programs.length;
    summary.hidden = !sets.length; toolbar.hidden = !programs.length; addSet.hidden = !sets.length;
    for (const p of programs) {
      const b = button('', () => { program = p; selected = null; search = filter = ''; load(); }); b.classList.add('criteria-program');
      const text = node('span', undefined, 'criteria-program-text');
      text.append(node('span', `หลักสูตร ${p}`, 'criteria-program-code'), node('strong', programNames[p] || p));
      const check = icon('circle-check'); check.classList.add('criteria-program-check'); check.hidden = p !== program;
      b.append(icon('graduation-cap'), text, check);
      b.setAttribute('aria-pressed', String(p === program)); tabs.append(b);
    }
    if (programs.length) {
      opening.append(node('h3', 'ภาคการศึกษาที่เปิดรับคำร้อง'), node('p', requestPeriod?.period
        ? `ปีการศึกษา ${requestPeriod.period.academic_year} / ภาค ${requestPeriod.period.semester}`
        : loadFailed ? 'ยังโหลดภาคการศึกษาไม่ได้' : requestPeriod?.state === 'missing_period' ? 'ภาคที่กำหนดไม่อยู่ในระบบ กรุณาติดต่อผู้ดูแล' : 'ยังไม่ได้กำหนดภาคหรือปิดรับคำร้อง'));
      const readiness = { ready: 'เกณฑ์พร้อมใช้งาน', missing_criteria: 'ยังไม่มีชุดเกณฑ์เปิดใช้งาน', incomplete: 'ชุดเกณฑ์ยังไม่สมบูรณ์' };
      for (const item of requestPeriod?.programs || []) opening.append(node('span', `${item.program}: ${readiness[item.state]}`, 'criteria-readiness'));
      if(staff) {
        opening.append(node('p','นักศึกษาดูเกณฑ์และตรวจคุณสมบัติเบื้องต้นได้แม้ปิดรับคำร้อง โดยคำร้องที่ยื่นแล้วคงเดิม'));
        if(requestPeriod?.can_configure) {
          const actions=node('div',undefined,'criteria-actions');
          actions.append(editableButton(requestPeriod.period ? 'เปลี่ยนภาคเปิดรับ' : 'กำหนดภาคและเปิดรับ',editRequestPeriod,requestPeriod.period ? 'edit' : 'activate'));
          if(['open','missing_period'].includes(requestPeriod.state)) actions.append(editableButton('ปิดรับคำร้อง',()=>confirm('ปิดรับคำร้องใหม่','คำร้องและ Snapshot เดิมคงอยู่ นักศึกษายังดูเกณฑ์และตรวจคุณสมบัติได้',()=>mutate('/request-period','PUT',{expected_version:requestPeriod.version,academic_period_id:null})),'deactivate'));
          opening.append(actions);
        } else opening.append(node('p',requestPeriod?.schema_ready===false ? 'รอเปิดใช้ SQL c04-request-period-staff เพื่อบันทึกตัวตนเจ้าหน้าที่จริง' : 'ยังโหลดสิทธิ์จัดการภาคเปิดรับไม่ได้ กรุณาลองอีกครั้ง'));
      } else if (requestPeriod?.can_configure && canOpenSettings()) {
        const link = node('a', 'กำหนดภาคในตั้งค่าระบบ'); link.href = '#settings';
        link.addEventListener('click', event => { if (!live() || !canOpenSettings()) event.preventDefault(); });
        opening.append(link);
      }
    }
    summary.append(node('p', `${sets.length} ชุดเกณฑ์ · เปิดใช้งาน ${sets.filter(s => s.is_active).length} ชุด`));
    if (sets.length) {
      const list = node('section', undefined, 'criteria-sets'); list.append(node('h3', `ชุดเกณฑ์หลักสูตร ${program}`));
      const wrap = node('div', undefined, 'catalog-table-wrap'); list.append(wrap); content.append(list);
      ui.table(wrap, ['ปีการศึกษา', 'GPAX', 'วิชาเปิด / ทั้งหมด', 'สถานะ', 'แก้ไขล่าสุด', 'การดำเนินการ'], sets.map(s => {
        const actions = node('div', undefined, 'criteria-actions');
        const action = (label, callback) => button(label, callback);
        const manage = action('จัดการรายวิชา', async () => {
          selected = s; search = filter = ''; await load();
          if (live() && selected?.id === s.id) content.querySelector('.criteria-courses > h3')?.focus();
        }); manage.setAttribute('aria-current', String(selected?.id === s.id)); manage.classList.add('teacher-button--primary');styleAction(manage,'primary','book-open');
        const more = action('', () => rowMenu.open(more, () => [
          { label: s.is_active ? 'ปิดใช้งาน' : 'เปิดใช้งาน', icon: 'clipboardCheck',tone:s.is_active ? 'deactivate' : 'activate',
            run: () => { more.focus(); confirm('เปลี่ยนสถานะชุดเกณฑ์', `${program} ปี ${s.academic_year} → ${s.is_active ? 'ปิดใช้งาน' : 'เปิดใช้งาน'}`, () => mutate('/' + s.id, 'PATCH', { expected_revision: s.revision, is_active: !s.is_active })); } },
          { label: 'ประวัติ', icon: 'documents', ...(staff ? {tone:'history'} : {}), run: () => { more.focus(); return history(s); } },
        ]));
        more.append(icon('ellipsis-vertical')); more.classList.add('criteria-more'); more.title = `การดำเนินการชุดเกณฑ์ ${program} ปี ${s.academic_year}`;
        more.setAttribute('aria-label', more.title); more.setAttribute('aria-haspopup', 'menu'); more.setAttribute('aria-expanded', 'false'); more.setAttribute('aria-controls', rowMenuId);
        more.addEventListener('keydown', e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); more.click(); } });
        const remove = action('ลบ', () => confirm('ลบชุดเกณฑ์', `ลบหลักสูตร ${program} ปี ${s.academic_year} พร้อมรายวิชา ${s.course_count} วิชาออกจากฐานข้อมูล? ลบได้เฉพาะชุดที่ไม่มีข้อมูลอ้างอิง ประวัติเดิมยังคงอยู่`, () => mutate('/' + s.id, 'DELETE', { expected_revision: s.revision }), true));
        remove.classList.add('criteria-delete');styleAction(remove,'delete','trash-can');
        actions.append(manage, styleAction(action('แก้ไข', () => editSet(s)),'edit','pen-to-square'), remove, more);
        const badge = node('span', status(s), 'criteria-badge'); badge.dataset.status = s.is_active ? 'active' : 'inactive';
        if (s.is_active && s.academic_year === requestPeriod?.period?.academic_year) badge.title = 'ใช้กับภาคที่เปิดรับคำร้อง';
        return [s.academic_year, `> ${s.gpax_threshold}`, `${s.active_course_count} / ${s.course_count}`, badge, dateTime(s.updatedAt), actions];
      }), `ชุดเกณฑ์ทั้งหมดของหลักสูตร ${program}`);
      wrap.querySelector('.teacher-table-scroll').setAttribute('aria-label', `ชุดเกณฑ์ทั้งหมดของหลักสูตร ${program}`);
      for (const [selector, role] of [['table', 'table'], ['thead,tbody', 'rowgroup'], ['tr', 'row'], ['thead th', 'columnheader'], ['tbody th', 'rowheader'], ['td', 'cell']]) {
        wrap.querySelectorAll(selector).forEach(el => el.setAttribute('role', role));
      }
    }
    if (!selected) {
      if (sets.length) { content.append(node('p', 'เลือกจัดการรายวิชาจากชุดเกณฑ์ที่ต้องการ')); return; }
      const create = button('สร้างชุดเกณฑ์แรก', () => editSet(null), true); create.prepend(icon('plus'));
      content.append(programs.length ? emptyState('folder-open', 'ยังไม่มีชุดเกณฑ์', `เริ่มกำหนดเกณฑ์สำหรับหลักสูตร ${program} หรือคัดลอกจากปีที่ผ่านมา`, create)
        : emptyState('lock', 'ยังไม่ได้รับสิทธิ์จัดการ', 'ติดต่อผู้ดูแลเพื่อมอบสิทธิ์หลักสูตร แล้วกดตรวจสอบสิทธิ์อีกครั้ง'));
      return;
    }
    const set = selected, card = node('section', undefined, 'criteria-gpax');
    const badge = node('span', status(set), 'criteria-badge'); badge.dataset.status = set.is_active ? 'active' : 'inactive';
    const setHeading = node('header', undefined, 'criteria-set-heading'), metric = node('div', undefined, 'criteria-set-metric');
    setHeading.append(node('h3', `ชุดเกณฑ์ปีการศึกษา ${set.academic_year}`), badge);
    metric.append(node('span', 'GPAX ต้องมากกว่า'), node('strong', `> ${set.gpax_threshold}`, 'criteria-threshold'), node('span', 'ประเมินรายวิชาแยกตามเกรดขั้นต่ำ'));
    card.append(setHeading, metric);
    content.append(card);
    const courseSection = node('section', undefined, 'criteria-courses'), courseHeading = node('h3', 'รายวิชาที่ต้องผ่าน'); courseHeading.prepend(icon('book-open'));
    courseHeading.tabIndex = -1;
    content.append(courseSection); courseSection.append(courseHeading);
    const tools = node('div', undefined, 'catalog-toolbar criteria-course-toolbar'), q = input('search', { value: search, placeholder: 'รหัสหรือชื่อรายวิชา', maxLength: 255 }), f = node('select');
    for (const [v, label] of [['', 'ทุกสถานะ'], ['active', 'เปิดใช้งาน'], ['inactive', 'ปิดใช้งาน']]) option(f, v, label); f.value = filter;
    tools.append(field('ค้นหารายวิชา', q), field('สถานะรายวิชา', f), editableButton('เพิ่มรายวิชา', () => editCourse(null), true)); courseSection.append(tools);
    const matched = node('p'); matched.setAttribute('aria-live', 'polite');
    const table = node('div', undefined, 'catalog-table-wrap'); courseSection.append(matched, table);
    const draw = () => {
      table.replaceChildren();
      const rows = courses.filter(c => `${c.course_code} ${c.course_name} ${c.english_name || ''}`.toLocaleLowerCase().includes(search.toLocaleLowerCase()) && (!filter || (c.is_active ? 'active' : 'inactive') === filter));
      matched.textContent = `แสดง ${rows.length} จาก ${courses.length} รายวิชา · เปิดใช้งาน ${courses.filter(c => c.is_active).length} วิชา`;
      ui.table(table, ['รหัสวิชา', 'ชื่อรายวิชา', 'เกรดขั้นต่ำ', 'สถานะ', 'จัดการ'], rows.map(c => {
        const actions = node('div', undefined, 'criteria-actions');
        const remove = editableButton('ลบ', () => confirm('ลบรายวิชา', `ลบ ${c.course_code} ${c.course_name} ออกจากชุดเกณฑ์? หากเคยใช้อ้างอิงประวัตินักศึกษา ระบบจะป้องกันการลบ กรุณาปิดใช้งานแทน`, () => mutate(`/${set.id}/courses/${c.id}`, 'DELETE', { expected_revision: set.revision }), true));
        remove.classList.add('criteria-delete');styleAction(remove,'delete','trash-can');
        actions.append(editableButton('แก้ไข', () => editCourse(c),'edit'),
          editableButton(c.is_active ? 'ปิดใช้งาน' : 'เปิดใช้งาน', () => confirm('เปลี่ยนสถานะรายวิชา', c.course_code + ' ' + c.course_name, () => mutate(`/${set.id}/courses/${c.id}`, 'PATCH', { expected_revision: set.revision, is_active: !c.is_active })),c.is_active ? 'deactivate' : 'activate'), remove);
        const state = node('span', status(c), 'criteria-badge'); state.dataset.status = c.is_active ? 'active' : 'inactive';
        return [c.course_code, `${c.course_name}${c.english_name ? ' / ' + c.english_name : ''}`, c.minimum_grade, state, actions];
      }), `รายวิชา ${program} ปี ${set.academic_year}`);
      if (!rows.length) table.append(emptyState('book-open', courses.length ? 'ไม่พบรายวิชาที่ค้นหา' : 'ยังไม่มีรายวิชาในชุดนี้', courses.length ? 'ลองเปลี่ยนคำค้นหรือตัวกรองสถานะ' : 'กดเพิ่มรายวิชาเพื่อกำหนดเงื่อนไขและเกรดขั้นต่ำ'));
      controls();
    };
    q.addEventListener('input', () => { search = q.value.trim(); draw(); }); f.addEventListener('change', () => { filter = f.value; draw(); }); draw();
  }
  function openForm(title) {
    if (!live() || busy || dialog.isOpen) return null;
    dialog.open(title, doc.activeElement, controls); controls();
    const form = node('form'), fields = node('div', undefined, 'catalog-fields'), errors = node('div', undefined, 'criteria-form-errors');
    form.id = `criteria-form-${++fieldId}`; form.noValidate = true; errors.hidden = true; errors.tabIndex = -1; errors.setAttribute('role', 'alert'); form.append(errors, fields); dialog.body.append(form);
    form.addEventListener('input', () => { dialog.dirty = true; });
    const actions = node('div', undefined, 'criteria-actions'), save = node('button', 'บันทึก', 'teacher-button teacher-button--primary cwie-action cwie-action--primary'); save.type = 'submit';
    save.setAttribute('form', form.id); actions.append(save, button('ยกเลิก', () => dialog.close())); dialog.footer.append(actions);
    return { form, fields, save };
  }
  function editRequestPeriod() {
    if(!staff || !requestPeriod?.can_configure)return;
    const view=openForm('กำหนดภาคการศึกษาและเปิดรับคำร้อง');if(!view)return;
    const {form,fields}=view;
    form.dataset.expectedVersion=String(requestPeriod.version);
    const academicYear=input('number',{value:requestPeriod.period?.academic_year ?? '',min:1,max:9999,step:1,required:true}), semester=node('select');semester.required=true;
    option(semester,'','เลือกภาคเรียน');option(semester,'1','ภาคเรียนที่ 1');option(semester,'2','ภาคเรียนที่ 2');semester.value=String(requestPeriod.period?.semester || '');
    fields.append(field('ปีการศึกษา (พ.ศ.)',academicYear),field('ภาคเรียน',semester));
    dialog.body.append(node('p','กำหนดปี/ภาคปัจจุบันสำหรับรับคำร้องใหม่ เจ้าหน้าที่ดำเนินการได้เอง โดยคำร้องและเกณฑ์ที่บันทึกในคำร้องเดิมยังคงอยู่'));
    const latest=node('section'), reload=button('โหลดภาคล่าสุดโดยเก็บร่างนี้ไว้',async()=>{
      if(dialog.busy || !live())return;dialog.busy=true;reload.disabled=true;
      try {
        const {data}=await request('/request-period');if(!live() || !dialog.isOpen)return;
        latest.replaceChildren(node('p',data.period ? `ภาคล่าสุด: ปี ${data.period.academic_year} / ภาค ${data.period.semester}` : 'ภาคล่าสุด: ปิดรับคำร้อง'));
        latest.append(button('ตรวจสอบแล้ว ใช้เวอร์ชันภาคล่าสุดกับร่างนี้',()=>{form.dataset.expectedVersion=String(data.version);latest.replaceChildren(node('p','อัปเดตเวอร์ชันแล้ว กรุณาตรวจร่างและกดบันทึก'));}));
      } catch(e){error(e);}finally{dialog.busy=false;reload.disabled=false;}
    });dialog.body.append(reload,latest);
    form.addEventListener('submit',event=>{event.preventDefault();submitForm(form,`เปิดรับคำร้องปี ${academicYear.value} / ภาค ${semester.value}`,()=>mutate('/request-period','PUT',{expected_version:Number(form.dataset.expectedVersion),academic_year:Number(academicYear.value),semester:Number(semester.value)}));});
  }
  function offerLatestDraft() {
    const form = dialog.body.querySelector('form');
    if (!form?.dataset.setId) return;
    form.dataset.conflict = 'true';
    dialog.body.querySelector('.criteria-conflict')?.remove();
    const panel = node('section', undefined, 'criteria-conflict');
    const reload = button('โหลดข้อมูลล่าสุดโดยเก็บร่างนี้ไว้', async () => {
      if (dialog.busy || !live()) return;
      dialog.busy = true; reload.disabled = true;
      try {
        const { data } = await request('/' + form.dataset.setId); if (!live() || !dialog.isOpen) return;
        panel.replaceChildren(node('h3', 'ข้อมูลล่าสุดจากระบบ — ร่างด้านบนยังคงเดิม'));
        ui.grid(panel, [['ปีการศึกษา', data.set.academic_year], ['GPAX ต้องมากกว่า', data.set.gpax_threshold], ['สถานะชุดเกณฑ์', status(data.set)]]);
        const currentCourse = form.dataset.courseId ? data.courses.find(c => c.id === form.dataset.courseId) : null;
        if (currentCourse) ui.table(panel, ['รหัส', 'ชื่อ', 'เกรดขั้นต่ำ', 'สถานะ'], [[currentCourse.course_code, currentCourse.course_name, currentCourse.minimum_grade, status(currentCourse)]], 'รายวิชาล่าสุด');
        if (form.dataset.courseId && !currentCourse) { panel.append(node('p', 'รายวิชาถูกลบแล้ว ไม่สามารถใช้ร่างนี้บันทึกทับได้')); return; }
        panel.append(button('ตรวจสอบแล้ว ใช้ร่างนี้กับข้อมูลล่าสุด', () => {
          if (confirming || dialog.busy) return;
          confirming = true; dialog.busy = true;
          closeConfirm = showConfirmModal({ className:actionScope, title: 'ใช้ร่างกับข้อมูลล่าสุด?', message: 'ค่าที่คุณกรอกจะคงเดิม กรุณาเปรียบเทียบกับข้อมูลล่าสุดก่อนยืนยัน แล้วกดบันทึกอีกครั้ง', parentModal: dialog.parent,
            onConfirm: async () => { form.dataset.expectedRevision = String(data.set.revision); form.dataset.academicYear = String(data.set.academic_year); form.dataset.conflict = 'false'; panel.replaceChildren(node('p', 'ตรวจสอบข้อมูลล่าสุดแล้ว กรุณาตรวจร่างและกดบันทึกอีกครั้ง')); },
            onClose: () => { confirming = false; dialog.busy = false; closeConfirm = undefined; controls(); } });
        }));
    } catch (e) { if ([401, 403].includes(e.status)) error(e); else dialog.message.textContent = e.message || 'โหลดข้อมูลล่าสุดไม่สำเร็จ ร่างยังอยู่'; reload.disabled = false; }
      finally { dialog.busy = false; }
    });
    panel.append(reload); dialog.body.append(panel);
  }
  function editSet(set) {
    const view = openForm(set ? 'แก้ไขชุดเกณฑ์' : 'เพิ่มชุดเกณฑ์รายปี'); if (!view) return;
    const { form, fields, save } = view;
    const year = input('number', { value: set?.academic_year ?? requestPeriod?.period?.academic_year ?? '', min: '1', max: '9999', step: '1', required: true }); fields.append(field('ปีการศึกษา', year));
    if (set) {
      form.dataset.setId = set.id; form.dataset.expectedRevision = String(set.revision);
      const gpax = input('number', { value: set.gpax_threshold, min: '0', max: '4', step: '.01', required: true }), active = input('checkbox', { checked: set.is_active });
      fields.append(field('GPAX ต้องมากกว่า (>)', gpax), field('เปิดใช้งานชุดเกณฑ์', active));
      form.addEventListener('submit', e => { e.preventDefault(); submitForm(form, `${program} ปี ${year.value} · GPAX > ${gpax.value} · ${active.checked ? 'เปิดใช้งาน' : 'ปิดใช้งาน'}`, () => mutate('/' + set.id, 'PATCH', { academic_year: Number(year.value), gpax_threshold: gpax.value, is_active: active.checked, expected_revision: Number(form.dataset.expectedRevision) })); });
    } else {
      const copy = node('select'), preview = node('div', undefined, 'criteria-copy-preview'); let copyRevision = null, ticket = 0;
      option(copy, '', 'ไม่คัดลอก'); option(copy, 'legacy', 'คัดลอกจากข้อมูลรายวิชาเดิม — ขั้นต่ำ C');
      for (const s of sets) option(copy, s.id, `${s.academic_year} · ${status(s)}`);
      const reloadCopy = button('โหลดตัวอย่างล่าสุด', () => loadCopy()); reloadCopy.hidden = true;
      fields.append(field('คัดลอกรายวิชาจาก', copy)); fields.after(preview, reloadCopy);
      async function loadCopy() {
        const current = ++ticket; copyRevision = null; preview.replaceChildren(); save.disabled = !!copy.value;
        reloadCopy.hidden = !copy.value;
        if (!copy.value) { dialog.busy = false; return; }
        preview.append(node('p', 'กำลังโหลดตัวอย่าง...')); dialog.busy = true;
        try {
          const result = await request('/copy-preview?' + new URLSearchParams({ program, source: copy.value }));
          if (!live() || current !== ticket || !dialog.isOpen) return;
          copyRevision = result.data.revision;
          preview.replaceChildren();
          ui.table(preview, ['รหัส', 'รายวิชา', 'ขั้นต่ำ', 'สถานะ'], result.data.courses.map(c => [c.course_code, c.course_name, c.minimum_grade, c.is_active ? 'เปิดใช้งาน' : 'ปิดใช้งาน']), 'ตัวอย่างก่อนคัดลอก');
          preview.prepend(node('p', `คัดลอก ${result.data.courses.length} วิชา โดยคงข้อมูลต้นทางเดิม`));
          save.disabled = false;
        } catch (e) { if (current === ticket) { preview.replaceChildren(node('p', 'โหลดตัวอย่างไม่สำเร็จ กรุณาเลือกต้นทางใหม่')); error(e); } }
        finally { if (current === ticket) dialog.busy = false; }
      }
      copy.addEventListener('change', loadCopy);
      form.addEventListener('submit', e => { e.preventDefault(); if (copy.value && !copyRevision) return;
        submitForm(form, `เพิ่มชุดเกณฑ์ ${program} ปี ${year.value}${copy.value ? ' · คัดลอกจาก ' + copy.selectedOptions[0].textContent : ''}`, () => mutate('', 'POST', { program, academic_year: Number(year.value), copy_from: copy.value || null, copy_revision: copyRevision })); });
    }
    year.focus();
  }
  function editCourse(course) {
    const view = openForm(course ? 'แก้ไขรายวิชา' : 'เพิ่มรายวิชา'); if (!view) return;
    const { form, fields } = view, set = selected;
    form.dataset.setId = set.id; form.dataset.expectedRevision = String(set.revision); form.dataset.academicYear = String(set.academic_year); if (course) form.dataset.courseId = course.id;
    const code = input('text', { value: course?.course_code || '', pattern: '[0-9]{9}', maxLength: 9, required: true }); code.inputMode = 'numeric';
    const name = input('text', { value: course?.course_name || '', maxLength: 255, required: true }), english = input('text', { value: course?.english_name || '', maxLength: 255 });
    const grade = node('select'), active = input('checkbox', { checked: course?.is_active ?? true });
    for (const g of grades) option(grade, g, g); grade.value = course?.minimum_grade || 'C'; grade.required = true;
    fields.append(field('รหัสรายวิชา 9 หลัก', code), field('เกรดขั้นต่ำ C ขึ้นไป', grade), field('ชื่อรายวิชา', name), field('ชื่อภาษาอังกฤษ (ไม่บังคับ)', english), field('เปิดใช้งานรายวิชา', active));
    for (const control of [name, english]) control.closest('label').classList.add('criteria-field-wide');
    form.addEventListener('submit', e => { e.preventDefault();
      submitForm(form, `${program} ปี ${form.dataset.academicYear} · ${code.value} ${name.value.trim()} · เกรดขั้นต่ำ ${grade.value}`, () => mutate(`/${set.id}/courses${course ? '/' + course.id : ''}`, course ? 'PATCH' : 'POST', { expected_revision: Number(form.dataset.expectedRevision), course_code: code.value.trim(), course_name: name.value.trim(), english_name: english.value.trim() || null, minimum_grade: grade.value, is_active: active.checked })); });
    code.focus();
  }
  async function history(set) {
    if (!live() || busy || dialog.isOpen) return;
    dialog.open('ประวัติการเปลี่ยนแปลง · ' + (set?.academic_year || program), doc.activeElement, controls); controls(); dialog.busy = true;
    dialog.message.textContent = 'กำลังโหลดประวัติ...';
    try {
      const result = await request(set ? `/${set.id}/history` : '/history?' + new URLSearchParams({ program })); if (!live() || !dialog.isOpen) return;
      dialog.message.textContent = 'ประวัติล่าสุดไม่เกิน ' + result.data.limit + ' รายการ · ไม่แก้ไขประวัติย้อนหลัง';
      const list = node('ol', undefined, 'criteria-history');
      const operations = { OPEN_REQUEST_PERIOD:'กำหนดภาคและเปิดรับคำร้อง', CLOSE_REQUEST_PERIOD:'ปิดรับคำร้องใหม่', CREATE_SET: 'เพิ่มชุดเกณฑ์', UPDATE_SET: 'แก้ไขชุดเกณฑ์', DELETE_SET: 'ลบชุดเกณฑ์', ARCHIVE_SET: 'เก็บชุดเกณฑ์ถาวร (ประวัติเดิม)', CREATE_COURSE: 'เพิ่มรายวิชา', UPDATE_COURSE: 'แก้ไขรายวิชา', DELETE_COURSE: 'ลบรายวิชา', ARCHIVE_COURSE: 'เก็บรายวิชาถาวร (ประวัติเดิม)' };
      for (const event of result.data.events) {
        const item = node('li'), changes = event.changes || {};
        item.append(node('strong', operations[changes.operation] || 'แก้ไขเกณฑ์'), node('p', `${dateTime(event.createdAt)} · ${event.actor_type === 'super_admin' ? 'Super Admin' : 'เจ้าหน้าที่ภาควิชา'} · ${event.actor_name || 'ไม่พบข้อมูลผู้ดำเนินการ'}`));
        if(changes.resource_type==='coop_request_period') {
          const display=value=>value?.period ? `ปี ${value.period.academic_year} / ภาค ${value.period.semester}` : 'ปิดรับคำร้อง';
          item.append(node('p',`${display(changes.before)} → ${display(changes.after)}`));list.append(item);continue;
        }
        const context = changes.after?.set || changes.before?.set || changes.after;
        if (!set && context?.academic_year) item.append(node('p', `หลักสูตร ${context.program || program} ปี ${context.academic_year}`));
        const isCourse = changes.operation?.includes('COURSE'), before = changes.before?.[isCourse ? 'course' : 'set'] || changes.before || {}, after = changes.after?.[isCourse ? 'course' : 'set'] || changes.after || {};
        const labels = isCourse ? [['course_code', 'รหัสรายวิชา'], ['course_name', 'ชื่อรายวิชา'], ['english_name', 'ชื่อภาษาอังกฤษ'], ['minimum_grade', 'เกรดขั้นต่ำ'], ['display_order', 'ลำดับ'], ['is_active', 'เปิดใช้งาน'], ['archived_at', 'เก็บถาวรเมื่อ']]
          : [['program', 'หลักสูตร'], ['academic_year', 'ปีการศึกษา'], ['gpax_threshold', 'GPAX ต้องมากกว่า'], ['gpax_operator', 'เงื่อนไข GPAX'], ['is_active', 'เปิดใช้งาน'], ['archived_at', 'เก็บถาวรเมื่อ']];
        const value = (key, raw) => raw == null || raw === '' ? '—' : key === 'archived_at' ? dateTime(raw) : typeof raw === 'boolean' ? raw ? 'ใช่' : 'ไม่ใช่' : key === 'gpax_operator' && raw === 'gt' ? 'มากกว่า (>)' : String(raw);
        const fields = labels.filter(([key]) => Object.hasOwn(before, key) || Object.hasOwn(after, key));
        const details = node('div', undefined, 'catalog-table-wrap');
        ui.table(details, ['ข้อมูล', 'ก่อนเปลี่ยน', 'หลังเปลี่ยน'], fields.map(([key, label]) => [label, value(key, before[key]), value(key, after[key])]), 'รายละเอียดการเปลี่ยนแปลง');
        details.querySelectorAll('tbody tr').forEach((row, i) => { const key = fields[i][0]; row.dataset.changed = String(value(key, before[key]) !== value(key, after[key])); });
        item.append(details);
        const recordedCourses = changes.after?.courses || changes.before?.courses;
        if (Array.isArray(recordedCourses) && recordedCourses.length) {
          const copied = node('div', undefined, 'catalog-table-wrap');
          ui.table(copied, ['รหัส', changes.operation === 'DELETE_SET' ? 'รายวิชาที่ลบพร้อมชุด' : 'รายวิชาที่คัดลอก', 'เกรดขั้นต่ำ', 'สถานะ'], recordedCourses.map(c => [c.course_code, c.course_name, c.minimum_grade, status(c)]), 'รายวิชาตามประวัติชุดเกณฑ์'); item.append(copied);
        }
        list.append(item);
      }
      if (!result.data.events.length) list.append(node('li', 'ยังไม่มีประวัติ')); dialog.body.append(list);
    } catch (e) { error(e); } finally { dialog.busy = false; }
  }
  const beforeUnload = e => { if (live() && dialog.dirty) { e.preventDefault(); e.returnValue = ''; } };
  const sessionChanged = () => { if (!live()) dispose(); };
  function dispose() { if (disposed) return; disposed = true; ++serial; closeConfirm?.(); rowMenu.dispose(); dialog.dispose(); doc.defaultView.removeEventListener('beforeunload', beforeUnload); doc.defaultView.removeEventListener('storage', sessionChanged); root.replaceChildren(); root.classList.remove('criteria-workspace'); if(staff)root.classList.remove('c04-criteria-actions'); if (!hadClass) root.classList.remove('prerequisite-catalog'); if (!hadWorkspaceClass) root.classList.remove('coop-workspace'); }
  doc.defaultView.addEventListener('beforeunload', beforeUnload); doc.defaultView.addEventListener('storage', sessionChanged);
  return { load: () => load(true), setActive(value) { rowMenu.close(); if (value) return load(true); }, canLeave: () => !busy && !confirming && !dialog.isOpen, dispose };
}
