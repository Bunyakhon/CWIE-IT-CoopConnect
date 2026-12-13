import { workspaceUi, dateText } from './coopWorkspaceUi.js';
export function safeMapsUrl(value) {
  if (typeof value !== 'string' || value.length > 2048 || /[\u0000-\u0020\u007f\\]/u.test(value) || /\s/u.test(value) || /%(?:0[0-9a-f]|1[0-9a-f]|7f)/i.test(value)) return null;
  try {
    const u = new URL(value), authority = value.match(/^https:\/\/([^/?#]*)/i)?.[1] || '';
    if (u.protocol !== 'https:' || u.username || u.password || authority.includes('@') || u.port) return null;
    const regular = ['www.google.com', 'google.com', 'www.google.co.th', 'google.co.th'].includes(u.hostname) && /^\/maps(?:\/|$)/.test(u.pathname);
    const maps = u.hostname === 'maps.google.com' && (u.pathname === '/' || /^\/maps(?:\/|$)/.test(u.pathname));
    const short = u.hostname === 'maps.app.goo.gl' && /^\/[A-Za-z0-9_-]+\/?$/.test(u.pathname);
    const legacy = u.hostname === 'goo.gl' && /^\/maps\/[A-Za-z0-9_-]+\/?$/.test(u.pathname);
    if ((!regular && !maps && !short && !legacy) || /(?:^|\/)url(?:\/|$)/i.test(u.pathname)) return null;
    if ([...u.searchParams].some(([k, v]) => ['url', 'qurl', 'continue', 'redirect', 'redirect_uri', 'redirect_url', 'dest', 'link'].includes(k.toLowerCase())
      || ['q', 'query', 'origin', 'destination'].includes(k.toLowerCase()) && /^(?:https?:|javascript:|data:|\/\/)/i.test(v.trim()))) return null;
    return u.href.length <= 2048 ? u.href : null;
  } catch { return null; }
}
export function renderWorkLocation(root, projection) {
  const { node, grid } = workspaceUi(root.ownerDocument); root.replaceChildren(); root.classList.add('coop-workspace');
  const state = projection?.state, location = projection?.location, url = safeMapsUrl(location?.google_maps_url);
  if (state !== 'saved' || !url) {
    root.append(node('p', ['schema_not_ready', 'unavailable'].includes(state) ? 'ข้อมูลสถานที่ปฏิบัติงานยังไม่พร้อมใช้งาน' : 'ยังไม่มีข้อมูลสถานที่ปฏิบัติงาน')); return;
  }
  grid(root, [['ที่อยู่เพิ่มเติม', location.address], ['แก้ไขล่าสุด', dateText(location.updated_at)]]);
  const link = node('a', 'เปิด Google Maps', 'teacher-button'); link.href = url; link.target = '_blank'; link.rel = 'noopener noreferrer'; root.append(link);
  root.append(node('p', 'สถานที่ตามที่นักศึกษาบันทึก กรุณาตรวจสอบปลายทางด้วยตนเอง', 'coop-workspace-note'));
}
