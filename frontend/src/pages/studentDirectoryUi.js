import { companyDirectoryUi } from './companyDirectoryUi.js';
import '../styles/student_directory.css';

// S16 presentation adapter: reuse the existing table, state, icon and pager primitives.
export function studentDirectoryUi(document) {
  const ui = companyDirectoryUi(document), { node, icon } = ui;
  function table(root, headers, rows, caption, kind, state) {
    root.replaceChildren();
    ui.table(root, headers, rows, caption);
    const table = root.querySelector('table'), scroll = table.parentElement;
    scroll.classList.add('s16-table-scroll'); table.classList.add('s16-data-table'); table.dataset.directoryKind = kind;
    const columns = node('colgroup'); headers.forEach(() => columns.append(node('col'))); table.insertBefore(columns, table.querySelector('thead'));
    if (!rows.length) {
      const row = node('tr'), cell = node('td'); cell.colSpan = headers.length; cell.className = 's16-table-state';
      ui.state(cell, state || { title: 'ยังไม่มีข้อมูล', description: 'รายการจะแสดงเมื่อมีข้อมูลที่เปิดให้ค้นหา', name: 'search' });
      row.append(cell); table.querySelector('tbody').append(row);
    }
  }
  function pager(root, data, onPage) {
    ui.pager(root, data, onPage); root.classList.add('s16-pager');
    if (!data.pagination.totalItems) root.querySelectorAll('button').forEach(button => { button.disabled = true; });
  }
  function toolbar(form) {
    form.classList.add('s16-toolbar');
    const search = form.querySelector('input[name="q"]');
    if (search && !search.closest('.s16-search')) {
      const wrap = node('span', undefined, 's16-search'); search.before(wrap); wrap.append(icon('search'), search);
    }
  }
  function modal(fallback) {
    const dialog = ui.modal(fallback);
    dialog.panel.classList.add('student-job-modal');
    const close = dialog.panel.querySelector('header button');
    const glyph = node('i'); glyph.className = 'fa-solid fa-xmark'; glyph.setAttribute('aria-hidden', 'true');
    close.replaceChildren(glyph); close.classList.add('student-job-modal-close'); close.title = 'ปิดหน้าต่าง';
    return dialog;
  }
  return { ...ui, table, pager, toolbar, modal };
}
