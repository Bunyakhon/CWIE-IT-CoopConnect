export const categoryLabels = { orientation: 'ปฐมนิเทศ', training: 'อบรม', presentation: 'นำเสนอ', other: 'อื่น ๆ' };
export const statusLabels = { draft: 'ร่าง', published: 'เผยแพร่', canceled: 'ยกเลิก' };
export function bangkokLocal(value, seconds = false) { return new Date(new Date(value).getTime() + 7 * 3600000).toISOString().slice(0, seconds ? 19 : 16); }
export function shiftCalendarMonth(month, step) {
  const date = new Date(`${month}-01T00:00:00Z`); date.setUTCMonth(date.getUTCMonth() + step);
  return date.toISOString().slice(0, 7);
}
export function activityDate(value) { return new Date(value).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'short' }); }
// Date-only form values are explicit Buddhist years; storage remains Gregorian Bangkok midnight.
export function parseActivityDay(value) {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(value).trim());
  if (!match || Number(match[3]) < 544) return null;
  const day = `${String(Number(match[3])-543).padStart(4,'0')}-${match[2].padStart(2,'0')}-${match[1].padStart(2,'0')}`;
  const date = new Date(day+'T00:00:00Z');
  return Number.isFinite(+date) && date.toISOString().slice(0,10) === day ? day : null;
}
export function activityDayInput(value) {
  const [year,month,day] = bangkokLocal(value).slice(0,10).split('-');
  return `${Number(day)}/${Number(month)}/${Number(year)+543}`;
}
export function activityCalendarRange(row) {
  const start = new Date(row.starts_at), end = new Date(Date.parse(row.ends_at)-(row.is_all_day ? 1 : 0));
  const parts = value => Object.fromEntries(new Intl.DateTimeFormat('th-TH-u-ca-buddhist', {day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Bangkok'}).formatToParts(value).map(part=>[part.type,part.value]));
  const a = parts(start), b = parts(end), short = value => `${value.day} ${value.month}`, year = value => value.year.slice(-2);
  if (bangkokLocal(start).slice(0,10) === bangkokLocal(end).slice(0,10)) return `${short(a)} ${year(a)}`;
  return a.year === b.year ? `${short(a)} - ${short(b)} ${year(b)}` : `${short(a)} ${year(a)} - ${short(b)} ${year(b)}`;
}
export function activityRange(row) {
  if (!row.is_all_day) return `${activityDate(row.starts_at)} – ${activityDate(row.ends_at)}`;
  const day = value => new Date(value).toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', dateStyle: 'long' });
  const end = new Date(new Date(row.ends_at).getTime() - 1);
  return day(row.starts_at) === day(end) ? day(row.starts_at) : `${day(row.starts_at)} – ${day(end)}`;
}
export function nextActivityDate(value) { const date = new Date(value+'T00:00:00Z'); date.setUTCDate(date.getUTCDate()+1); return date.toISOString().slice(0,10); }
export function monthRange(month) {
  const [year, number] = month.split('-').map(Number);
  const next = new Date(Date.UTC(year,number,1)).toISOString().slice(0,7);
  return { from: `${month}-01T00:00+07:00`, to: `${next}-01T00:00+07:00` };
}
export function calendarDays(month, activities) {
  const [year, number] = month.split('-').map(Number), length = new Date(Date.UTC(year,number,0)).getUTCDate();
  return Array.from({ length }, (_,i) => { const date = `${month}-${String(i+1).padStart(2,'0')}`, from = new Date(`${date}T00:00+07:00`).getTime(), to = from + 86400000; return { date, day: i+1, activities: activities.filter(row => new Date(row.starts_at) < to && new Date(row.ends_at) > from) }; });
}
export function node(document, tag, value, className) { const el = document.createElement(tag); if (value !== undefined) el.textContent = value; if (className) el.className = className; return el; }
export function activityDateButton(document, text, label, rows, onSelect) {
  const button = node(document, 'button', text);
  button.type = 'button';
  button.setAttribute('aria-label', `ดูกิจกรรม ${label}`);
  button.addEventListener('click', () => onSelect(label, rows, button));
  return button;
}
// Only these three marks create elements; HTML/CSS in stored text always stays literal.
export function renderActivityText(root, value, format = 'plain', depth = 0) {
  const text = String(value || '');
  if (format !== 'marks' || depth >= 8) { root.append(root.ownerDocument.createTextNode(text)); return; }
  const pattern = /\*\*\*([\s\S]+?)\*\*\*|\*\*([\s\S]+?)\*\*|\*([^*\n]+?)\*|\[\[red\]\]([\s\S]+?)\[\[\/red\]\]/g;
  let offset = 0;
  for (const match of text.matchAll(pattern)) {
    root.append(root.ownerDocument.createTextNode(text.slice(offset,match.index)));
    const part = node(root.ownerDocument,match[1] !== undefined || match[2] !== undefined ? 'strong' : match[3] !== undefined ? 'em' : 'span');
    if (match[4] !== undefined) part.className = 'activity-important';
    let content=part;
    if (match[1] !== undefined) { content=node(root.ownerDocument,'em'); part.append(content); }
    renderActivityText(content,match[1] ?? match[2] ?? match[3] ?? match[4],format,depth+1); root.append(part); offset=match.index+match[0].length;
  }
  root.append(root.ownerDocument.createTextNode(text.slice(offset)));
}
export function renderActivity(container, row) {
  const document = container.ownerDocument;
  const badge = node(document, 'span', statusLabels[row.status], 'activity-status'); badge.dataset.status = row.status;
  const fields = node(document,'dl',undefined,'activity-detail-fields');
  for (const [label, value] of [['ประเภท',categoryLabels[row.category]], ['ปีการศึกษา',row.academic_year || 'ยังไม่ระบุ (Legacy)'], ['กลุ่มนักศึกษา',(row.groups || []).map(group=>group.display_name).join(' / ') || 'ยังไม่ระบุกลุ่ม'], ['วันเวลา',activityRange(row)], ['สถานที่',row.location || 'ไม่ได้ระบุสถานที่']]) fields.append(node(document,'dt',label),node(document,'dd',value));
  const description = node(document,'p'); renderActivityText(description,row.description || 'ไม่ได้ระบุรายละเอียด',row.schedule_presentation?.text_format);
  container.append(node(document,'h3',row.title), badge, fields, node(document,'h4','รายละเอียด'),description);
  if (row.meeting_url) {
    try { const url = new URL(row.meeting_url); if (url.protocol === 'https:' && !url.username && !url.password) { const a = node(document,'a','เข้าร่วมประชุมออนไลน์','activity-meeting-link'); a.href = url.href; a.target = '_blank'; a.rel = 'noopener noreferrer'; container.append(a); } }
    catch { container.append(node(document,'p','ลิงก์ประชุมไม่พร้อมใช้งาน')); }
  }
}
