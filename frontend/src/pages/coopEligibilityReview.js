import { workspaceUi, dateText, coopStatuses as REQUEST_STATUS } from './coopWorkspaceUi.js';
import { renderEligibility, ELIGIBILITY_LABELS } from './coopEligibilityView.js';
import { showToast } from '../ui/feedback.js';
import '../styles/coop_prerequisite_catalog.css';
import { statusBadge } from './coopDocumentStatus.js';
const REQUEST_DECISION = { submit: 'ยื่นคำร้อง', approve: 'อนุมัติ', reject: 'ไม่อนุมัติ', cancel: 'ยกเลิก' };
export function mountEligibilityReview({ root, request, isLive, onUnauthorized = () => {}, onOpenRequest = () => {} }) {
  const doc = root.ownerDocument, ui = workspaceUi(doc), { node, button } = ui, dialog = ui.modal(root);
  root.classList.add('prerequisite-catalog', 'coop-workspace'); root.tabIndex = -1;
  dialog.panel.classList.add('prerequisite-catalog');
  let busy = false, page = 1, detail = null, disposed = false, serial = 0;
  const live = () => !disposed && isLive();
  const message = node('p'), tools = node('form', undefined, 'catalog-toolbar'), list = node('div'), pager = node('div'); message.setAttribute('role', 'status');
  const program = ui.field(tools, 'program', 'สาขา', [['', 'ทุกสาขาที่ได้รับสิทธิ์']]);
  const year = ui.field(tools, 'academic_year', 'ปีการศึกษา', [['', 'ทุกปี']]);
  const evaluation = ui.field(tools, 'evaluation', 'ผลคำนวณ', [['', 'ทุกผล'], ...['eligible', 'ineligible', 'pending_grades', 'incomplete', 'configuration_required'].map(v => [v, ELIGIBILITY_LABELS[v]])]);
  const reviewStatus = ui.field(tools, 'review_status', 'ประวัติผลตรวจเดิม', [['', 'ทุกสถานะ'], ...['unreviewed', 'staff_verified', 'returned', 'review_needed'].map(v => [v, ELIGIBILITY_LABELS[v]])]);
  const search = ui.field(tools, 'search', 'ค้นหารหัส / ชื่อนักศึกษา');
  const submit = node('button', 'ค้นหา', 'teacher-button'); submit.type = 'submit'; tools.append(submit);
  const retry = button('ลองโหลดอีกครั้ง', load); retry.hidden = true;
  root.append(node('h2', 'C04 · ติดตามคุณสมบัติคำร้อง'), node('p', 'คัดกรองคุณสมบัติอัตโนมัติ · ดูผลและประวัติตามสิทธิ์รายสาขา · ไม่มีขั้นตรวจยืนยันหรือส่งกลับ'), tools, message, retry, list, pager);
  function controls() { root.setAttribute('aria-busy', String(busy)); root.querySelectorAll('input,select,button').forEach(c => { c.disabled = busy || dialog.isOpen || !live() || c.dataset.locked === 'true'; }); }
  function error(e) { if (!live()) return; const text = e.status === 403 ? 'ไม่มีสิทธิ์เข้าถึงข้อมูล C04 กรุณาติดต่อผู้ดูแลสิทธิ์สาขา' : e.status === 409 ? 'ข้อมูลเปลี่ยนแล้ว กรุณาปิดหน้าต่างและโหลดข้อมูลล่าสุด' : e.message || 'โหลด C04 ไม่สำเร็จ'; message.textContent = text; message.setAttribute('role', 'alert'); retry.hidden = [401, 403].includes(e.status); if (dialog.isOpen) dialog.message.textContent = text; showToast(text, 'error');
    if ([401, 403].includes(e.status)) { detail = null; list.replaceChildren(); pager.replaceChildren(); dialog.dirty = false; dialog.busy = false; dialog.body.replaceChildren(dialog.message); dialog.close(); }
    if (e.status === 401) onUnauthorized(e);
  }
  async function load() {
    if (!live() || busy || dialog.isOpen) return;
    busy = true; const ticket = ++serial; retry.hidden = true; pager.hidden = true; message.setAttribute('role', 'status'); controls(); message.textContent = 'กำลังโหลดคิว C04...'; list.replaceChildren(); pager.replaceChildren();
    try {
      const query = new URLSearchParams({ page: String(page) }); for (const c of [program, year, evaluation, reviewStatus, search]) if (c.value.trim()) query.set(c.name, c.value.trim());
      const { data } = await request('?' + query); if (!live() || ticket !== serial) return;
      const options = (control, values, label) => { const value = control.value; control.replaceChildren(); for (const [v, text] of [['', label], ...values.map(v => [v, v])]) { const o = node('option', text); o.value = v; control.append(o); } control.value = value; };
      options(program, data.programs, 'ทุกสาขาที่ได้รับสิทธิ์'); options(year, data.years, 'ทุกปี');
      if (!data.programs.length) { message.textContent = 'ยังไม่ได้รับสิทธิ์ดูผล C04 ของสาขา กรุณาติดต่อผู้ดูแล'; list.append(node('p', 'ไม่มีสาขาที่ได้รับสิทธิ์เข้าถึง จึงยังไม่แสดงรายการคำร้อง', 'staff-permission-state')); return; }
      ui.table(list, ['นักศึกษา', 'สาขา / ปี', 'GPAX / เกณฑ์', 'ผลคำนวณ', 'ประวัติเดิม', 'สถานะคำร้อง', 'รายละเอียด'], data.rows.map(row => {
        const s = row.student, g = row.eligibility.gpax;
        return [`${s.student_id} ${s.first_name} ${s.last_name}`, `${s.major} / ${row.academic_year ?? 'ยังไม่ระบุ'}`, g ? `${g.actual ?? '—'} / > ${g.threshold}` : 'ยังไม่มีเกณฑ์', statusBadge(doc, ELIGIBILITY_LABELS[row.eligibility.status], row.eligibility.status === 'eligible' ? 'generated' : row.eligibility.status === 'ineligible' ? 'rejected' : 'submitted'), ELIGIBILITY_LABELS[row.review_status], statusBadge(doc, REQUEST_STATUS[row.status] || row.status, row.status), button('ดูผลคุณสมบัติ', () => open(row.id))];
      }), 'คิวตรวจคุณสมบัติ C04 ตามสาขาที่ได้รับสิทธิ์');
      message.textContent = data.programs.length ? `${data.total} คำร้องที่ตรงตัวกรอง · อ่านผลคุณสมบัติและประวัติเดิมเท่านั้น` : 'ยังไม่ได้รับสิทธิ์ดูผล C04 ของสาขา กรุณาติดต่อผู้ดูแล';
      if (!data.rows.length) { const row = node('tr'), cell = node('td', 'ไม่มีคำร้องตรงกับตัวกรอง', 'staff-list-state'); cell.colSpan = 7; row.append(cell); list.querySelector('tbody').append(row); }
      const previous = button('ก่อนหน้า', () => { page--; load(); }), next = button('ถัดไป', () => { page++; load(); });
      previous.dataset.locked = String(page <= 1); next.dataset.locked = String(page * data.page_size >= data.total);
      pager.append(previous, node('span', ` หน้า ${page} `), next);
      pager.hidden = data.total <= data.page_size;
    } catch (e) { error(e); }
    finally { if (live()) { busy = false; controls(); } }
  }
  async function open(id) {
    if (!live() || busy || dialog.isOpen) return;
    dialog.open('ผลคุณสมบัติ C04', doc.activeElement, controls); dialog.busy = true; controls(); dialog.message.textContent = 'กำลังโหลด...';
    try { const { data } = await request('/' + encodeURIComponent(id)); if (!live() || !dialog.isOpen) return; detail = data; renderDetail(); }
    catch (e) { error(e); } finally { dialog.busy = false; }
  }
  function renderDetail() {
    dialog.body.replaceChildren(dialog.message); dialog.message.textContent = '';
    const row = detail.request, s = row.student, academic = row.academic;
    ui.grid(dialog.body, [['นักศึกษา', `${s.student_id} ${s.first_name} ${s.last_name}`], ['สาขา', s.major], ['สถานประกอบการ', row.company_name], ['สถานะคำร้อง S05', REQUEST_STATUS[row.status] || row.status], ['ประวัติผลตรวจเดิม', ELIGIBILITY_LABELS[detail.review_status]]]);
    const result = node('section'); renderEligibility(result, academic.eligibility); dialog.body.append(result);
    const snapshot = node('details'); snapshot.append(node('summary', 'เกณฑ์ Snapshot ณวันยื่น'), node('pre', JSON.stringify(academic.criteria_snapshot, null, 2))); dialog.body.append(snapshot);
    dialog.body.append(node('h3', 'ประวัติการตรวจ C04'));
    for (const e of detail.history) dialog.body.append(node('p', `${dateText(e.createdAt)} · เจ้าหน้าที่ ${e.department_staff_id} · ${e.decision === 'verify' ? 'ตรวจยืนยันข้อมูล' : 'ส่งกลับตรวจข้อมูล'} · ${e.reason} · Review v${e.revision} / Academic v${e.academic_revision} / เกณฑ์ v${e.criteria_revision}`));
    if (!detail.history.length) dialog.body.append(node('p', 'ยังไม่มีผลตรวจ'));
    dialog.body.append(node('h3', 'ประวัติคำร้อง'));
    for (const e of detail.request_history || []) dialog.body.append(node('p', `${dateText(e.createdAt || e.created_at)} · ${REQUEST_DECISION[e.decision] || e.decision} · ${REQUEST_STATUS[e.from_status] || e.from_status} → ${REQUEST_STATUS[e.to_status] || e.to_status}${e.reason ? ` · ${e.reason}` : ''}`));
    if (!detail.request_history?.length) dialog.body.append(node('p', 'ยังไม่มีประวัติคำร้อง'));
    dialog.body.append(node('p', 'เจ้าหน้าที่ไม่มีสิทธิ์อนุมัติ ตรวจยืนยัน หรือส่งกลับคุณสมบัติ การอนุมัติคำร้องใช้อาจารย์ T16 และหัวหน้าภาค H06 เดิม'));
    dialog.body.append(button('รายละเอียดคำร้อง / ยกเลิกตามสิทธิ์เดิม', () => { dialog.close(); onOpenRequest(row.id); }));
  }
  tools.addEventListener('submit', e => { e.preventDefault(); page = 1; load(); });
  const unload = e => { if (dialog.dirty && live()) { e.preventDefault(); e.returnValue = ''; } };
  const session = () => { if (!isLive()) dispose(); };
  doc.defaultView.addEventListener('beforeunload', unload); doc.defaultView.addEventListener('storage', session);
  function dispose() { if (disposed) return; disposed = true; ++serial; dialog.dispose(); root.replaceChildren(); doc.defaultView.removeEventListener('beforeunload', unload); doc.defaultView.removeEventListener('storage', session); }
  controls(); return { load, canLeave: () => disposed || !busy && !dialog.isOpen, dispose };
}
