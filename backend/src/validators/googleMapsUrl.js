const { fail } = require('../services/studentPlacementAccess');
function googleMapsUrl(input) {
  if (typeof input !== 'string' || /[\u0000-\u001f\u007f\\]/u.test(input)) fail(400, 'WORK_LOCATION_URL_INVALID', 'กรุณากรอก HTTPS Google Maps Link ที่ถูกต้อง');
  const value = input.trim();
  if (!value || value.length > 2048 || /\s/u.test(value) || /%(?:0[0-9a-f]|1[0-9a-f]|7f)/i.test(value)) fail(400, 'WORK_LOCATION_URL_INVALID', 'ลิงก์ต้องไม่เกิน 2,048 ตัวอักษรและไม่มีอักขระควบคุม');
  let url; try { url = new URL(value); } catch { fail(400, 'WORK_LOCATION_URL_INVALID', 'รูปแบบลิงก์ไม่ถูกต้อง'); }
  const authority = value.match(/^https:\/\/([^/?#]*)/i)?.[1] || '';
  if (url.protocol !== 'https:' || authority.includes('@') || url.username || url.password || url.port || url.hostname.endsWith('.') || url.origin.includes('%') || url.href.length > 2048) fail(400, 'WORK_LOCATION_URL_INVALID', 'รองรับเฉพาะ HTTPS Google Maps ที่ไม่มี Userinfo หรือ Port พิเศษ และยาวไม่เกิน 2,048 ตัวอักษร');
  const host = url.hostname;
  const direct = ['www.google.com', 'google.com', 'www.google.co.th', 'google.co.th'].includes(host) && /^\/maps(?:\/|$)/.test(url.pathname);
  const mapsHost = host === 'maps.google.com' && (url.pathname === '/' || /^\/maps(?:\/|$)/.test(url.pathname));
  const short = host === 'maps.app.goo.gl' && /^\/[A-Za-z0-9_-]+\/?$/.test(url.pathname);
  const legacy = host === 'goo.gl' && /^\/maps\/[A-Za-z0-9_-]+\/?$/.test(url.pathname);
  const redirect = [...url.searchParams].some(([key, value]) => ['url', 'qurl', 'continue', 'redirect', 'redirect_uri', 'redirect_url', 'dest', 'link'].includes(key.toLowerCase())
    || (['q', 'query', 'destination', 'origin'].includes(key.toLowerCase()) && /^(?:https?:|javascript:|data:|\/\/)/i.test(value.trim())));
  if ((!direct && !mapsHost && !short && !legacy) || redirect || /(?:^|\/)url(?:\/|$)/i.test(url.pathname)) fail(400, 'WORK_LOCATION_URL_INVALID', 'ลิงก์ต้องเป็นเส้นทาง Google Maps ที่อนุญาต ไม่ใช่ลิงก์เปลี่ยนเส้นทาง');
  return url.href;
}
module.exports = { googleMapsUrl };
