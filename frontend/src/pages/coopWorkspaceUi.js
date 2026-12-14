import { mountContentModal, showConfirmModal } from '../ui/feedback.js';
import { createTeacherTable, appendTeacherTableRow } from './teacherListView.js';
import '../styles/coop_workspaces.css';

let nextId = 0;
export const jobStatuses = { pending_email_verification: 'รอยืนยันอีเมล', pending_review: 'รอพิจารณา', published: 'เผยแพร่แล้ว', rejected: 'ไม่อนุมัติ', withdrawn: 'ถอนประกาศ', expired: 'หมดอายุ' };
export const coopStatuses = { submitted: 'ยื่นคำร้อง', staff_review: 'รอตรวจสอบ (เดิม)', advisor_review: 'รออาจารย์ที่ปรึกษา', department_head_review: 'รอหัวหน้าภาควิชา', approved: 'อนุมัติแล้ว', document_issued: 'ออกเอกสารแล้ว', in_progress: 'กำลังปฏิบัติงาน', rejected: 'ไม่อนุมัติ', cancelled: 'ยกเลิกแล้ว' };
export const dateText = value => value ? new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeZone: 'Asia/Bangkok' }).format(new Date(value)) : 'ไม่ระบุ';
export function workspaceUi(document) {
  const node = (tag, text, cls) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (cls) n.className = cls; return n; };
  const button = (text, action, primary = false) => { const b = node('button', text, `teacher-button${primary ? ' teacher-button--primary' : ''}`); b.type = 'button'; if (action) b.addEventListener('click', action); return b; };
  function field(root, name, label, choices) {
    const group = node('label', label), control = node(choices ? 'select' : 'input'); control.name = name;
    if (choices) for (const [value, text] of choices) { const o = node('option', text); o.value = value; control.append(o); }
    else { control.type = 'search'; control.maxLength = 100; }
    group.append(control); root.append(group); return control;
  }
  function table(root, headers, rows, caption) {
    const body = createTeacherTable(document, root, caption, headers);
    for (const cells of rows) { const row = appendTeacherTableRow(document, body, cells); [...row.children].forEach((cell, i) => cell.dataset.label = headers[i]); }
  }
  function grid(root, pairs) { const dl = node('dl', undefined, 'coop-workspace-grid'); for (const [label, value] of pairs) dl.append(node('dt', label), node('dd', value === undefined || value === null || value === '' ? 'ไม่ระบุ' : String(value))); root.append(dl); }
  function pager(root, data, onPage) {
    root.replaceChildren(); if (!data) return;
    const p = data.pagination, from = data.items.length ? (p.page - 1) * p.pageSize + 1 : 0;
    root.append(node('span', `แสดง ${from}–${from ? from + data.items.length - 1 : 0} จาก ${p.totalItems} รายการ`));
    const nav = node('nav'); nav.setAttribute('aria-label', 'หน้ารายการ');
    const prev = button('ก่อนหน้า', () => onPage(p.page - 1)); prev.disabled = p.page <= 1; nav.append(prev);
    const pages = [...new Set([1, p.page - 1, p.page, p.page + 1, p.totalPages].filter(n => n > 0 && n <= p.totalPages))].sort((a, b) => a - b);
    let last = 0;
    for (const page of pages) {
      if (last && page > last + 1) nav.append(node('span', '…'));
      const b = button(String(page), () => onPage(page)); b.setAttribute('aria-label', `หน้า ${page}`);
      if (page === p.page) { b.setAttribute('aria-current', 'page'); b.disabled = true; } nav.append(b); last = page;
    }
    const next = button('ถัดไป', () => onPage(p.page + 1)); next.disabled = p.page >= p.totalPages; nav.append(next); root.append(nav);
  }
  function modal(fallback) {
    if (fallback && !fallback.hasAttribute('tabindex')) fallback.tabIndex = -1;
    const id = `coop-workspace-modal-${++nextId}`, overlay = node('div', undefined, 'app-modal-overlay coop-workspace-overlay'); overlay.hidden = true;
    const panel = node('section', undefined, 'coop-workspace-modal coop-workspace'); panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-labelledby', id); panel.tabIndex = -1;
    const header = node('header'), heading = node('h2'), close = button('ปิด', () => controller.close()); heading.id = id;
    close.setAttribute('aria-label', 'ปิดหน้าต่าง'); header.append(heading, close);
    const body = node('div', undefined, 'coop-workspace-modal-body'), footer = node('footer'), message = node('p'); message.setAttribute('role', 'status');
    body.append(message); panel.append(header, body, footer); overlay.append(panel);
    let dirty = false, busy = false, opener = null, cancelConfirm = null, onClosed = null, forced = false;
    const controller = mountContentModal({ document, overlay, panel, returnFocus: () => opener, fallbackFocus: fallback,
      canClose: () => {
        if (forced) return true;
        if (busy || cancelConfirm) return false;
        if (!dirty) return true;
        cancelConfirm = showConfirmModal({ className:panel.classList.contains('c04-f06-actions') ? 'c04-f06-actions' : '', title: 'ละทิ้งข้อมูลที่ยังไม่บันทึก?', message: 'ข้อมูลที่แก้ไขในหน้าต่างนี้ยังไม่ได้บันทึก',
          parentModal: controller,
          onConfirm: async () => { dirty = false; },
          onClose: () => { cancelConfirm = null; if (!dirty) queueMicrotask(() => controller.close()); } });
        return false;
      },
      onClose: () => { onClosed?.(); onClosed = null; body.replaceChildren(message); footer.replaceChildren(); message.textContent = ''; },
    });
    return { body, footer, message, panel,
      get isOpen() { return controller.isOpen; },
      get busy() { return busy; },
      set busy(value) { busy = value; close.disabled = value; },
      set dirty(value) { dirty = value; },
      get dirty() { return dirty; },
      open(title, source, cleanup) { if (controller.isOpen) { forced = true; controller.close(); forced = false; } heading.textContent = title; opener = source; dirty = busy = false; close.disabled = false; onClosed = cleanup; controller.open(); },
      close() { return controller.close(); },
      dispose() { forced = true; cancelConfirm?.(); cancelConfirm = null; controller.resume(); controller.close(); overlay.remove(); },
      parent: controller,
    };
  }
  return { node, button, field, table, grid, pager, modal };
}
