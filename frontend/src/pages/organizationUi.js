import { staffIcon } from './staffIcons.js';

// Extend the existing outline icon renderer for organization screens only.
// Shared Staff/Head icon definitions and workspaces remain unchanged.
const paths = {
  building: ['M4 21V3h12v18M2 21h20M16 9h4v12M7 7h2m2 0h2M7 11h2m2 0h2M7 15h2m2 0h2M9 21v-3h2v3'],
  mail: ['M3 5h18v14H3zM3 6l9 7 9-7'],
  mailCheck: ['M21 11V5H3v14h9M3 6l9 7 9-7M15 19l2 2 5-6'],
  shieldCheck: ['M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11zM8 12l3 3 5-6'],
  clock: ['M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0zM12 6v6l4 2'],
  device: ['M3 3h18v14H3zM8 21h8M12 17v4'],
  check: ['M5 12l4 4L19 6'],
  circle: ['M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z'],
  circleCheck: ['M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0zM7 12l3 3 7-7'],
  warning: ['M12 3L2 21h20L12 3zM12 9v5m0 3v.5'],
  info: ['M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0zM12 11v6m0-10v.5'],
  refresh: ['M20 7V3m0 4h-4M4 17v4m0-4h4M20 7a9 9 0 0 0-15-2M4 17a9 9 0 0 0 15 2'],
  arrowRight: ['M4 12h16m-6-6 6 6-6 6'],
  logout: ['M9 3H3v18h6M9 12h12m-5-5 5 5-5 5'],
  search: ['M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0zM15 15l6 6'],
  plus: ['M12 5v14M5 12h14'],
};

export function organizationIcon(document, name) {
  const svg = staffIcon(document, name);
  svg.classList.add('org-icon');
  for (const d of paths[name] || []) {
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', d); svg.append(path);
  }
  return svg;
}

export function mountOrganizationIcons(root = document) {
  root.querySelectorAll('[data-org-icon]').forEach(element => {
    element.replaceChildren(organizationIcon(element.ownerDocument, element.dataset.orgIcon));
  });
}
