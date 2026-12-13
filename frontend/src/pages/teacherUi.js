import { headIcon } from './departmentHeadIcons.js';

// Presentation primitives only; status mapping and workflow decisions stay with their owners.
const shapes = {
  clock: ['M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z', 'M12 6v6l4 2'],
  circleCheck: ['M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z', 'm7 12 3 3 7-7'],
  circleX: ['M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z', 'm8 8 8 8m0-8-8 8'],
  check: ['m5 12 4 4L19 6'], x: ['m6 6 12 12m0-12L6 18'],
  search: ['M21 21l-5-5M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z'],
  reset: ['M3 10a9 9 0 1 1 1 8M3 4v6h6'],
  more: ['M12 4v1m0 6v1m0 6v1'],
  building: ['M4 22V3h12v19M16 9h4v13M2 22h20M8 7h4M8 11h4M8 15h4M9 22v-3h2v3'],
  briefcase: ['M8 7V3h8v4M3 7h18v14H3zM3 12l9 3 9-3M12 12v5'],
  graduationCap: ['m2 9 10-5 10 5-10 5L2 9ZM6 11v6c4 3 8 3 12 0v-6M22 9v8'],
  filter: ['M3 4h18l-7 8v7l-4 2v-9L3 4Z'],
};
export function teacherIcon(document, name) {
  const svg = headIcon(document, name);
  for (const d of shapes[name] || []) { const path = document.createElementNS(svg.namespaceURI, 'path'); path.setAttribute('d', d); svg.append(path); }
  return svg;
}
export function decorateTeacherButton(document, control, icon) {
  if (document.body.dataset.workflowRole !== 'teacher') return control;
  const label = document.createElement('span'); label.textContent = control.textContent;
  control.replaceChildren(teacherIcon(document, icon), label); return control;
}
