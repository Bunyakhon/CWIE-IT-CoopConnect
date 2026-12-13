import { workspaceUi } from './coopWorkspaceUi.js';
import { createTeacherTable, appendTeacherTableRow } from './teacherListView.js';
import { organizationIcon } from './organizationUi.js';
import '../styles/company_directory.css';

// F05 presentation uses the existing table/field/modal primitives. A dedicated
// table class prevents student-list nth-child widths and full-width buttons
// from leaking into Staff and Super Admin company tables.
const widths = { companies: [5, 28, 24, 15, 8, 14, 6], jobs: [5, 31, 20, 19, 17, 8], recommendations: [5, 28, 17, 20, 10, 14, 6], companyJobs: [32, 24, 20, 16, 8] };
export function companyDirectoryUi(document) {
  const ui = workspaceUi(document), { node } = ui;
  const icon = name => {
    const svg = organizationIcon(document, name);
    if (name === 'phone') {
      const path = document.createElementNS(svg.namespaceURI, 'path');
      path.setAttribute('d', 'M22 17v3a2 2 0 0 1-2 2A20 20 0 0 1 2 4a2 2 0 0 1 2-2h3l2 6-3 2a16 16 0 0 0 8 8l2-3 6 2Z'); svg.append(path);
    }
    return svg;
  };
  function decorate(control, name) { control.prepend(icon(name)); return control; }
  function stack(primary, secondary, note) {
    const root = node('div', undefined, 'f05-cell-stack');
    root.append(primary?.nodeType ? primary : node('strong', primary || 'ไม่ระบุ'));
    if (secondary) root.append(node('span', secondary, 'f05-cell-secondary'));
    if (note) root.append(node('small', note, 'f05-cell-secondary'));
    return root;
  }
  function badge(label, tone = 'neutral', name = 'info') {
    const badge = node('span', undefined, 'f05-badge'); badge.dataset.tone = tone;
    badge.append(icon(name), node('span', label)); return badge;
  }
  function table(root, headers, rows, caption, kind) {
    const body = createTeacherTable(document, root, caption, headers), table = body.parentElement, scroll = table.parentElement;
    table.className = 'f05-data-table'; scroll.className = 'f05-table-scroll';
    table.querySelector('caption').className = 'f05-sr-only';
    if (widths[kind]) {
      table.dataset.kind = kind;
      const columns = node('colgroup');
      for (const width of widths[kind]) { const column = node('col'); column.style.width = `${width}%`; columns.append(column); }
      table.insertBefore(columns, table.querySelector('thead'));
    }
    for (const cells of rows) {
      const row = appendTeacherTableRow(document, body, cells);
      [...row.children].forEach((cell, index) => cell.dataset.label = headers[index]);
    }
    if (table.querySelector('.job-capacity')) { scroll.tabIndex=0; scroll.setAttribute('role','region'); scroll.setAttribute('aria-label',caption); }
  }
  function state(root, { title, description, kind = 'empty', name = 'info', actions = [] }) {
    const card = node('section', undefined, 'f05-state'); card.dataset.state = kind;
    const image = node('span', undefined, 'f05-state-icon'); image.append(icon(name));
    const buttons = node('div', undefined, 'f05-state-actions'); buttons.append(...actions);
    card.append(image, node('h3', title), node('p', description));
    if (actions.length) card.append(buttons);
    root.replaceChildren(card);
  }
  function moreButton(label, action) {
    const control = ui.button('', action); control.classList.add('f05-icon-button');
    control.title = label; control.setAttribute('aria-label', label); control.setAttribute('aria-haspopup', 'menu'); control.setAttribute('aria-expanded', 'false');
    return decorate(control, 'more');
  }
  function modal(fallback) {
    const dialog = ui.modal(fallback), header = dialog.panel.querySelector('header');
    const heading = header.querySelector('h2'), close = header.querySelector('button'), text = node('div', undefined, 'f05-modal-heading'), context = node('p');
    const image = node('span', undefined, 'f05-modal-heading-icon'); image.append(icon('building'));
    header.classList.add('f05-modal-header'); text.append(heading, context); header.prepend(image, text);
    close.replaceChildren(icon('close')); close.classList.add('f05-icon-button');
    return { ...dialog,
      // Preserve the shared controller/getters and its focus/scroll/draft rules.
      get isOpen() { return dialog.isOpen; }, get busy() { return dialog.busy; }, set busy(value) { dialog.busy = value; },
      get dirty() { return dialog.dirty; }, set dirty(value) { dialog.dirty = value; },
      open(...args) { context.textContent = ''; image.replaceChildren(icon('building')); dialog.open(...args); },
      setContext(value, name = 'building') { context.textContent = value || ''; image.replaceChildren(icon(name)); },
    };
  }
  return { ...ui, table, icon, decorate, stack, badge, state, moreButton, modal };
}
