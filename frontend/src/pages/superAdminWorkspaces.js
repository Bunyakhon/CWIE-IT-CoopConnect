import { mountCompanyDirectory } from './companyDirectory.js';
import { mountCoopSearch } from './coopSearch.js';
import { mountEligibilityCriteria } from './coopEligibilityCriteria.js';
import { coopStatuses } from './coopWorkspaceUi.js';

export function mountAdminWorkspaces({ document, target, request, failure, has, getToken, onSelect = () => {} }) {
  const get = id => document.getElementById(id);
  const node = (tag, text, cls) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (cls) n.className = cls; return n; };
  const statusLabel = node('label', 'สถานะคำร้อง'), requestStatus = node('select');
  for (const [value, label] of [['', 'ทุกสถานะ'], ...Object.entries(coopStatuses)]) { const option = node('option', label); option.value = value; requestStatus.append(option); }
  statusLabel.append(requestStatus); statusLabel.hidden = true; get('adminWorkspaceSearch').querySelector('button').before(statusLabel);
  let workspace = 'teacher', resource = null, page = 1, serial = 0, detailSerial = 0;
  const urls = new Set();
  let shared = null, sharedModule = null;
  let requestedResource = null, moduleTitle = '';
  const sharedRoot = node('section'); get('adminWorkspaceRows').after(sharedRoot);
  function closeShared() { shared?.dispose(); shared = null; sharedModule = null; sharedRoot.replaceChildren(); }
  function sharedControls(value) {
    get('adminWorkspaceSearch').hidden = value;
    for (const id of ['adminWorkspacePrevious', 'adminWorkspaceNext', 'adminWorkspacePage']) get(id).hidden = value;
    const shortcut = get('adminCriteriaShortcut');
    if (value && resource === 'criteria') shortcut.setAttribute('aria-current', 'page'); else shortcut.removeAttribute('aria-current');
  }
  function clearFiles() { for (const url of urls) target.URL.revokeObjectURL(url); urls.clear(); }
  const run = action => Promise.resolve().then(action).catch(failure);
  function reset() { ++serial; ++detailSerial; clearFiles(); closeShared(); sharedControls(false); resource = requestedResource = null; moduleTitle = ''; page = 1; get('adminWorkspaceRows').replaceChildren(); get('adminWorkspaceDetail').replaceChildren(); get('adminWorkspaceModules').replaceChildren(); get('adminWorkspacePrevious').disabled = get('adminWorkspaceNext').disabled = true; get('adminWorkspacePage').textContent = ''; }
  function select(nextWorkspace, nextResource = null, status = '') {
    if (shared && !shared.canLeave()) return false;
    if (workspace !== nextWorkspace || nextResource && resource !== nextResource) { reset(); get('adminWorkspaceSearch').reset(); }
    workspace = nextWorkspace; get('adminWorkspace').value = workspace;
    if (nextResource) resource = nextResource;
    requestedResource = nextResource;
    requestStatus.value = Object.hasOwn(coopStatuses, status) ? status : '';
    return true;
  }
  function controls() { get('adminWorkspace').disabled = !(has('accounts.read') && has('overview.read')) && !has('companies.read') && !has('coop-search.read') && !['IT', 'INE'].some(p => has(`coop-prerequisite-catalog.${p}.manage`)); }
  async function detail(id, ticket) {
    const current = resource, detailTicket = ++detailSerial;
    get('adminWorkspaceDetail').replaceChildren(node('p', 'กำลังโหลดรายละเอียด...'));
    let result;
    try { result = await request(`/workspaces/${workspace}/${current}/${encodeURIComponent(id)}`); }
    catch (error) { if (ticket !== serial || detailTicket !== detailSerial) return; get('adminWorkspaceDetail').replaceChildren(node('p', 'โหลดรายละเอียดไม่ได้ กรุณาเลือกรายการอีกครั้ง', 'admin-pending')); throw error; }
    if (ticket !== serial || current !== resource || detailTicket !== detailSerial) return;
    clearFiles();
    const root = get('adminWorkspaceDetail'); root.className = 'admin-workspace-detail'; root.replaceChildren(node('h3', result.title || 'รายละเอียด'));
    const dl = node('dl');
    for (const field of result.fields || []) { const pair = node('div'); pair.append(node('dt', field.label), node('dd', field.value ?? 'ไม่ระบุ')); dl.append(pair); }
    root.append(dl);
    for (const section of result.sections || []) { root.append(node('h4', section.title)); for (const text of section.items) root.append(node('p', text)); }
    for (const link of result.links || []) {
      try { const url = new URL(link.url); if (url.protocol !== 'https:' || url.username || url.password) continue; const a = node('a', link.label, 'admin-button secondary'); a.href = url.href; a.target = '_blank'; a.rel = 'noopener noreferrer'; root.append(a); } catch { /* Invalid external links never become actions. */ }
    }
    for (const file of result.files || []) {
      const button = node('button', `ดาวน์โหลด ${file.kind} เพื่อตรวจสอบ`, 'admin-button secondary'); button.type = 'button'; root.append(button);
      button.addEventListener('click', () => run(async () => {
        button.disabled = true;
        try {
          const blob = await request(`/workspace-files/${file.student_id}/${file.kind}/${file.id}?` + new URLSearchParams({ revision: file.revision }), { responseType: 'blob' });
          if (detailTicket !== detailSerial || ticket !== serial) return;
          if (!['application/pdf', 'image/png', 'image/jpeg'].includes(blob.type)) throw Error('รูปแบบไฟล์ไม่ถูกต้อง');
          const url = target.URL.createObjectURL(blob), a = node('a'); urls.add(url); a.href = url; a.download = (file.name || 'document').replace(/[\\/\u0000-\u001f\u007f]/g, '_'); document.body.append(a); a.click(); a.remove();
          target.setTimeout(() => { target.URL.revokeObjectURL(url); urls.delete(url); }, 30000);
        } finally { button.disabled = false; }
      }));
    }
    for (const letter of result.letters || []) {
      const button = node('button', `อ่าน ${letter.type} ฉบับ ${letter.version}`, 'admin-button secondary'); button.type = 'button'; root.append(button);
      button.addEventListener('click', () => run(async () => {
        button.disabled = true;
        try {
          const value = await request(`/workspace-letters/${letter.request_id}/${letter.type}?` + new URLSearchParams({ version: letter.version }));
          if (detailTicket !== detailSerial || ticket !== serial) return;
          if (typeof value.html !== 'string') throw Error('ยังไม่มีเนื้อหาเอกสาร');
          root.querySelector('iframe')?.remove(); const frame = node('iframe'); frame.title = `เอกสาร ${letter.type}`; frame.className = 'admin-letter-preview'; frame.setAttribute('sandbox', ''); frame.referrerPolicy = 'no-referrer';
          frame.srcdoc = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">${value.html}`; root.append(frame);
        } finally { button.disabled = false; }
      }));
    }
    if (result.notice) root.append(node('p', result.notice, 'admin-pending'));
    root.focus({ preventScroll: true }); root.scrollIntoView({ block: 'start' });
  }
  async function rows() {
    if (!resource) return;
    statusLabel.hidden = resource !== 'requests'; get('adminWorkspaceSearch').classList.toggle('admin-request-filters', resource === 'requests');
    if (resource === 'f05' || resource === 't03' || resource === 'criteria') {
      ++serial; ++detailSerial; clearFiles(); sharedControls(true); get('adminWorkspaceRows').replaceChildren(); get('adminWorkspaceDetail').replaceChildren();
      if (sharedModule !== resource) {
        closeShared(); sharedModule = resource;
        const adapter = (path, options) => request((resource === 'criteria' ? '/coop-prerequisite-catalog/criteria' : `/${resource}`) + path, options);
        shared = resource === 'criteria' ? mountEligibilityCriteria({ root: sharedRoot, request: adapter, getToken, canOpenSettings: () => has('settings.write'), onUnauthorized: failure }) : resource === 'f05' ? mountCompanyDirectory({ root: sharedRoot, request: adapter, getToken, role: 'super_admin', canManage: () => has('companies.manage'), onUnauthorized: failure })
          : mountCoopSearch({ root: sharedRoot, request: adapter, getToken, onUnauthorized: failure });
        shared.setActive(true);
      } else await shared.load();
      return;
    }
    closeShared(); sharedControls(false);
    const ticket = ++serial, current = resource;
    ++detailSerial; clearFiles();
    const root = get('adminWorkspaceRows'); root.setAttribute('aria-busy', 'true'); root.replaceChildren(node('p', 'กำลังโหลดข้อมูล...', 'admin-empty')); get('adminWorkspaceDetail').replaceChildren(); get('adminWorkspacePrevious').disabled = get('adminWorkspaceNext').disabled = true; get('adminWorkspacePage').textContent = '';
    try {
      const result = await request(`/workspaces/${workspace}/${current}?` + new URLSearchParams({ search: get('adminWorkspaceQuery').value, page: String(page), ...(current === 'requests' && requestStatus.value ? { status: requestStatus.value } : {}) }));
      if (ticket !== serial || current !== resource) return;
      const wrapper = node('div', undefined, 'admin-table-wrap'), table = node('table', undefined, 'admin-table'), head = node('thead'), header = node('tr'), body = node('tbody'); wrapper.tabIndex = 0; wrapper.setAttribute('role', 'region'); wrapper.setAttribute('aria-label', 'ข้อมูลพื้นที่ทำงาน เลื่อนแนวนอนเพื่อดูทุกคอลัมน์');
      if (current === 'requests') { table.classList.add('admin-request-table'); wrapper.setAttribute('aria-label', 'รายการคำร้องสหกิจศึกษา'); }
      for (const column of [...result.columns, { label: 'รายละเอียด' }]) { const th = node('th', current === 'requests' ? { label: 'นักศึกษา', description: 'สถานประกอบการ', status: 'สถานะ' }[column.key] || column.label : column.label); th.scope = 'col'; header.append(th); } head.append(header);
      for (const row of result.rows) {
        const tr = node('tr');
        for (const column of result.columns) {
          const cell = node('td'); cell.dataset.label = current === 'requests' ? { label: 'นักศึกษา', description: 'สถานประกอบการ', status: 'สถานะ' }[column.key] || column.label : column.label;
          if (current === 'requests' && column.key === 'label' && row.student_name) cell.append(node('strong', row.student_name), node('small', row.student_code));
          else if (current === 'requests' && column.key === 'status') { const badge = node('span', row.status, 'admin-request-badge'); badge.dataset.status = row.status_key || 'unknown'; cell.append(badge); }
          else cell.textContent = row[column.key] ?? 'ไม่ระบุ';
          tr.append(cell);
        }
        const td = node('td'), button = node('button', undefined, 'admin-button secondary admin-row-action'); td.dataset.label = 'รายละเอียด'; button.type = 'button'; button.title = 'ดูรายละเอียด'; button.setAttribute('aria-label', `ดูรายละเอียด ${row.label || result.title}`); const icon = node('i', undefined, 'fa-regular fa-eye'); icon.setAttribute('aria-hidden', 'true'); button.append(icon); button.addEventListener('click', () => run(() => detail(row.id, ticket))); td.append(button); tr.append(td); body.append(tr);
      }
      if (!result.rows.length) { const tr = node('tr'), td = node('td', 'ไม่พบข้อมูลตามเงื่อนไข', 'admin-empty'); td.colSpan = result.columns.length + 1; tr.append(td); body.append(tr); }
      const caption = node('caption', result.title); caption.className = 'admin-sr-only'; table.append(caption, head, body); wrapper.append(table); root.replaceChildren(wrapper);
      const from = result.rows.length ? (result.page - 1) * result.limit + 1 : 0;
      get('adminWorkspacePage').textContent = `แสดง ${from}–${from ? from + result.rows.length - 1 : 0} จาก ${result.total} รายการ · หน้า ${result.page}/${Math.max(1, Math.ceil(result.total / result.limit))}`; get('adminWorkspacePrevious').disabled = result.page <= 1; get('adminWorkspaceNext').disabled = result.page * result.limit >= result.total;
    } catch (error) { if (ticket === serial) { root.replaceChildren(node('p', 'โหลดข้อมูลไม่ได้ กรุณาค้นหาหรือโหลดอีกครั้ง', 'admin-pending')); throw error; } }
    finally { if (ticket === serial) root.setAttribute('aria-busy', 'false'); }
  }
  async function load() {
    if (shared && !shared.canLeave()) return;
    const criteriaAccess = ['IT', 'INE'].some(p => has(`coop-prerequisite-catalog.${p}.manage`));
    workspace = get('adminWorkspace').value === 'system' ? (criteriaAccess ? 'department_staff' : has('coop-search.read') || !has('companies.read') ? 'teacher' : 'department_staff') : get('adminWorkspace').value;
    get('adminWorkspace').value = workspace;
    const ticket = ++serial; get('adminWorkspaceModules').replaceChildren(node('p', 'กำลังโหลดพื้นที่ทำงาน...'));
    let result;
    try { result = await request(`/workspaces/${workspace}`); }
    catch (error) { if (ticket !== serial) return; closeShared(); get('adminWorkspaceRows').replaceChildren(); get('adminWorkspaceDetail').replaceChildren(); get('adminWorkspaceModules').replaceChildren(node('p', 'เปิดพื้นที่ทำงานไม่ได้ กรุณาโหลดข้อมูลอีกครั้ง', 'admin-pending')); throw error; }
    if (ticket !== serial) return;
    get('adminWorkspaceTitle').textContent = result.title; get('adminWorkspaceModules').replaceChildren();
    const available = result.modules.filter(item => item.available);
    const refused = requestedResource && !available.some(item => item.id === requestedResource);
    if (!available.some(item => item.id === resource)) resource = refused ? null : available[0]?.id || null;
    moduleTitle = available.find(item => item.id === resource)?.label || result.title;
    const unavailable = node('details', undefined, 'admin-workspace-unavailable'), unavailableItems = node('div');
    unavailable.append(node('summary', 'ความสามารถที่ยังไม่เปิดใช้งาน'), unavailableItems);
    for (const item of result.modules) {
      if (!item.available) { const note = node('article'); note.append(node('strong', item.label), node('p', item.description, 'admin-muted')); unavailableItems.append(note); continue; }
      const button = node('button', item.label, 'admin-button secondary'); button.type = 'button'; button.title = `${item.access} · ${item.description}`; button.setAttribute('aria-pressed', String(item.id === resource));
      button.addEventListener('click', () => {
        if (shared && !shared.canLeave()) return;
        if (item.route === '#data') { target.location.hash = '#data'; return; }
        resource = item.id; requestedResource = null; moduleTitle = item.label; page = 1;
        for (const b of get('adminWorkspaceModules').querySelectorAll('[aria-pressed]')) b.setAttribute('aria-pressed', String(b === button));
        target.history.replaceState(null, '', `#workspace/${workspace}/${resource}`); onSelect(); run(rows);
      }); get('adminWorkspaceModules').append(button);
    }
    if (unavailableItems.childElementCount) get('adminWorkspaceModules').append(unavailable);
    if (refused) { get('adminWorkspaceRows').replaceChildren(); get('adminWorkspaceDetail').replaceChildren(); throw Object.assign(Error('ไม่มีสิทธิ์เข้าถึงโมดูลนี้'), { status: 403 }); }
    if (resource) await rows(); else get('adminWorkspaceRows').replaceChildren(node('p', 'ไม่มีโมดูลที่ได้รับสิทธิ์', 'admin-empty'));
  }
  get('adminWorkspace').addEventListener('change', () => {
    if (shared && !shared.canLeave()) { get('adminWorkspace').value = workspace; return; }
    if (get('adminWorkspace').value === 'department_staff') { target.location.assign('/src/department_staff/department_staff.html'); return; }
    reset(); page = 1; get('adminWorkspaceSearch').reset();
    if (get('adminWorkspace').value === 'system') target.location.hash = '#overview';
    else if (target.location.hash === '#workspaces') run(load); else target.location.hash = '#workspaces';
  });
  get('adminWorkspaceSearch').addEventListener('submit', event => { event.preventDefault(); page = 1; run(rows); });
  requestStatus.addEventListener('change', () => { page = 1; run(rows); });
  get('adminWorkspacePrevious').addEventListener('click', () => { if (page > 1) page--; run(rows); }); get('adminWorkspaceNext').addEventListener('click', () => { page++; run(rows); });
  return { load, reset, controls, select, get selection() { return { workspace, resource, title: moduleTitle }; }, selectCriteria() { return select('department_staff', 'criteria'); }, canLeave: () => !shared || shared.canLeave() };
}
