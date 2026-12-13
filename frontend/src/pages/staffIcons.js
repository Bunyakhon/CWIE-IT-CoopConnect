import { headIcon } from './departmentHeadIcons.js';

// Same outline, dimensions and stroke as the accepted Head icon system.
const extra = {
  userRoundCheck: ['M14 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z', 'M2 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 3 1', 'm16 19 2 2 4-5'],
  trash2: ['M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7'],
  key: ['M15 7a4 4 0 1 1-4 4L3 19v3h3v-3h3l4-4', 'M17 7h.01'],
  userRoundX: ['M14 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z', 'M2 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 3 1', 'm17 17 5 5m0-5-5 5'],
  save: ['M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h12l4 4v12a2 2 0 0 1-2 2Z', 'M7 3v6h10V3M7 21v-8h10v8'],
  documents: ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6ZM14 2v6h6M8 13h8M8 17h6'],
  catalog: ['M4 3h16v18H4zM8 3v18M12 8h5M12 12h5'],
  briefcase: ['M9 6V3h6v3M3 7h18v14H3zM3 12l9 3 9-3M12 12v5'],
  calendar: ['M4 5h16v16H4zM8 2v6M16 2v6M4 10h16M8 14h2M14 14h2M8 18h2'],
  more: ['M12 4v1M12 11v1M12 18v1'],
};
export function staffIcon(document, name) {
  const svg = headIcon(document, name);
  for (const d of extra[name] || []) { const path = document.createElementNS(svg.namespaceURI, 'path'); path.setAttribute('d', d); svg.append(path); }
  return svg;
}
