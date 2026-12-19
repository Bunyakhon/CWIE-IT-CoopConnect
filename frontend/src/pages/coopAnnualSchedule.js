import { node, activityCalendarRange, activityDateButton, statusLabels, renderActivityText, renderActivity } from './coopActivityView.js';
import '../styles/coop_annual_schedule.css';

let instance = 0;
// Read-only presentation. Every audience receives data from its own authorized API.
export function renderAnnualSchedule(root, data, onDetail, { showAcademicYear = true, onDateSelect } = {}) {
  const document = root.ownerDocument, prefix = `annual-${++instance}`;
  const groups = [...data.groups].sort((a,b) => a.display_order-b.display_order || a.id.localeCompare(b.id));
  const rows = [...data.activities].sort((a,b) => Date.parse(a.starts_at)-Date.parse(b.starts_at) || Date.parse(a.ends_at)-Date.parse(b.ends_at) || a.id.localeCompare(b.id));
  const dateLabels = new Map(), rowsByDate = new Map();
  for (const row of rows) {
    const label = activityCalendarRange(row); dateLabels.set(row, label);
    if (onDateSelect) {
      if (!rowsByDate.has(label)) rowsByDate.set(label, []);
      rowsByDate.get(label).push(row);
    }
  }
  root.replaceChildren(); root.classList.add('annual-schedule');
  const heading = node(document,'header',undefined,'annual-document-heading');
  heading.id = `${prefix}-heading`;
  heading.append(node(document,'h2','ปฏิทินการดำเนินงานสหกิจศึกษา'),node(document,'p','ภาควิชาเทคโนโลยีสารสนเทศ'));
  if (showAcademicYear) heading.append(node(document,'p',data.academic_year ? `ปีการศึกษา ${data.academic_year}` : 'ยังไม่ระบุปีการศึกษา'));
  root.append(heading);
  const scroller = node(document,'div',undefined,'annual-schedule-scroll'); scroller.tabIndex = 0; scroller.setAttribute('role','region'); scroller.setAttribute('aria-label','ตารางกำหนดการ เลื่อนแนวนอนเพื่อดูกลุ่มทั้งหมด');
  const table = node(document,'table'), head = node(document,'thead'), body = node(document,'tbody'), first = node(document,'tr');
  const columns = node(document,'colgroup'); columns.append(node(document,'col',undefined,'annual-date-column'));
  for (let i=0;i<Math.max(1,groups.length);i++) columns.append(node(document,'col'));
  table.setAttribute('aria-labelledby',heading.id);
  table.append(columns);
  const date = node(document,'th','วัน / เดือน / ปี'); date.scope = 'col'; if (groups.length) date.rowSpan = 2;
  const activities = node(document,'th','กิจกรรม'); activities.scope = groups.length ? 'colgroup' : 'col'; activities.colSpan = Math.max(1,groups.length);
  first.append(date,activities); head.append(first);
  if (groups.length) { const second = node(document,'tr'); for (const group of groups) { const cell = node(document,'th',group.display_name); cell.scope = 'col'; cell.dataset.headerTone=['yellow','blue'].includes(group.header_tone) ? group.header_tone : 'neutral'; second.append(cell); } head.append(second); }
  const placement = row => {
    const ids = new Set((row.groups || []).map(group=>group.id));
    const selected = groups.map((group,index)=>ids.has(group.id) ? index : -1).filter(index=>index>=0);
    return selected.length ? selected : Array.from({length:Math.max(1,groups.length)},(_,index)=>index);
  };
  // Equal dates share a line when their display columns do not overlap.
  // Overlaps use another line so no activity or date is hidden/overwritten.
  const lines = [], bundles = new Map();
  for (const row of rows) {
    const key=JSON.stringify([row.starts_at,row.ends_at]), positions=placement(row);
    if (!bundles.has(key)) bundles.set(key,[]);
    const bundle=bundles.get(key);
    let line=bundle.find(item=>positions.every(index=>!item.cells[index]));
    if (!line) { line={rows:[],cells:[]}; bundle.push(line); lines.push(line); }
    line.rows.push(row); for (const index of positions) line.cells[index]=row;
  }
  function articleFor(row, showDates) {
    const article = node(document,'article'), title = node(document,onDetail ? 'button' : 'h3',row.title);
    if (onDetail) { title.type = 'button'; title.className = 'annual-detail-button'; title.addEventListener('click',() => onDetail(row.id)); }
    article.id = `${prefix}-${row.id}`; article.tabIndex=-1;
    article.append(title);
    if (row.status !== 'published' && (onDetail || row.status === 'canceled')) { const badge=node(document,'span',statusLabels[row.status] || row.status,'annual-status'); badge.dataset.status=row.status; article.append(badge); }
    if (showDates) article.append(node(document,'p',activityCalendarRange(row),'annual-cell-date'));
    if (row.description) { const description=node(document,'p'); renderActivityText(description,row.description,row.schedule_presentation?.text_format); article.append(description); }
    if (row.location) article.append(node(document,'p',`สถานที่: ${row.location}`));
    if (onDetail && !row.groups?.length) article.append(node(document,'small','ยังไม่กำหนดกลุ่มเป้าหมาย'));
    return article;
  }
  for (const entry of lines) {
    const line=node(document,'tr'), dates=[...new Set(entry.rows.map(row => dateLabels.get(row)))], when=node(document,'th'); when.scope='row';
    if (onDateSelect) for (const date of dates) {
      const button = activityDateButton(document, date, date, rowsByDate.get(date), onDateSelect);
      button.className = 'annual-detail-button'; when.append(button);
    }
    else if (dates.length===1) when.textContent=dates[0];
    else for (const row of entry.rows) when.append(node(document,'p',`${row.title}\n${dateLabels.get(row)}`));
    line.append(when); const shown=new Map();
    for (let i=0;i<Math.max(1,groups.length);) {
      const cell=node(document,'td'), row=entry.cells[i];
      if (!row) { cell.className='annual-empty-cell'; cell.textContent='—'; cell.setAttribute('aria-label',`ไม่มีกิจกรรมสำหรับ ${groups[i]?.display_name || 'กลุ่มนี้'}`); i++; }
      else {
        let end=i+1; while (end<Math.max(1,groups.length) && entry.cells[end]===row) end++;
        cell.colSpan=end-i; cell.dataset.tone=['exam','practice'].includes(row.schedule_presentation?.tone) ? row.schedule_presentation.tone : 'neutral';
        if (!shown.has(row.id)) { const article=articleFor(row,dates.length>1); cell.append(article); shown.set(row.id,article); }
        else { const article=shown.get(row.id), link=node(document,'a','ร่วมกิจกรรมเดียวกัน'); link.href='#'+article.id; link.setAttribute('aria-label',`ร่วมกิจกรรม ${row.title}`); link.addEventListener('click',event=>{ event.preventDefault(); article.focus(); article.scrollIntoView({block:'nearest'}); }); cell.append(link); }
        i=end;
      }
      line.append(cell);
    }
    body.append(line);
  }
  if (!rows.length) { const line = node(document,'tr'), cell = node(document,'td','ยังไม่มีกำหนดการตรงกับเงื่อนไข'); cell.colSpan = Math.max(1,groups.length)+1; line.append(cell); body.append(line); }
  table.append(head,body); scroller.append(table); root.append(scroller);
}

// Student-only shell; the shared annual table and its presentation rules stay unchanged.
export function mountStudentAnnualCalendar({ root, loadPeriod, load, isLive, onUnauthorized }) {
  if (!root) return;
  root.activityController?.dispose();
  const document = root.ownerDocument;
  const status = node(document,'p',undefined,'student-calendar-state'), retry = node(document,'button','ลองโหลดกำหนดการอีกครั้ง','btn-secondary');
  const body = node(document,'div'), details = node(document,'section',undefined,'student-calendar-detail');
  const close = node(document,'button','ปิดรายละเอียด','btn-secondary'), detailBody = node(document,'div');
  const footer = node(document,'footer','กำหนดการอาจเปลี่ยนแปลงตามประกาศของภาควิชา','student-calendar-footer');
  status.setAttribute('role','status'); status.setAttribute('aria-live','polite');
  retry.type = close.type = 'button'; retry.hidden = details.hidden = true;
  details.setAttribute('aria-label','รายละเอียดกิจกรรม'); details.tabIndex = -1;
  details.append(close,detailBody); root.replaceChildren(status,retry,body,details,footer); root.classList.add('student-annual-calendar');
  let active = true, busy = false, sequence = 0, data = null, opener = null;
  const live = () => active && isLive();
  function closeDetail() { details.hidden = true; detailBody.replaceChildren(); if (opener?.isConnected) opener.focus(); opener = null; }
  function showDetail(id) {
    if (!live() || busy) return;
    const row = data?.activities.find(activity => activity.id === id); if (!row) return;
    opener = document.activeElement; detailBody.replaceChildren(); renderActivity(detailBody,row); details.hidden = false; details.focus();
  }
  async function refresh() {
    if (!live()) { dispose(); return false; }
    if (busy) return false;
    const request = ++sequence; busy = true; data = null; closeDetail(); body.replaceChildren();
    root.setAttribute('aria-busy','true'); retry.hidden = true; retry.disabled = true; status.textContent = 'กำลังโหลดกำหนดการและปีการศึกษา…';
    try {
      // Approved source: the explicitly configured coop.request_period, never dates/list order.
      const period = await loadPeriod();
      if (!live() || request !== sequence) return false;
      const year = period?.academic_year;
      if (!Number.isInteger(year) || year < 1 || year > 9999) throw Error('ยังไม่ได้กำหนดปีการศึกษาสำหรับปฏิทิน กรุณาติดต่อเจ้าหน้าที่');
      const result = await load({ academic_year: year });
      if (!live() || request !== sequence) return false;
      if (result.academic_year !== year || !Array.isArray(result.groups) || !Array.isArray(result.activities)
        || result.activities.some(row => row.academic_year !== year)) throw Error('ปีการศึกษาของกำหนดการไม่ตรงกับรอบที่ตั้งค่าไว้ กรุณาลองอีกครั้ง');
      data = result; renderAnnualSchedule(body,data,showDetail);
      if (!data.activities.length) {
        const cell = body.querySelector('tbody td'), icon = node(document,'i',undefined,'fa-solid fa-calendar-days'); icon.setAttribute('aria-hidden','true');
        cell.className = 'student-calendar-empty';
        cell.replaceChildren(icon,node(document,'strong','ยังไม่มีกำหนดการ'),node(document,'p','ยังไม่มีกิจกรรมที่เผยแพร่สำหรับปีการศึกษานี้'));
      }
      status.textContent = 'โหลดกำหนดการแล้ว';
      return true;
    } catch (error) {
      if (live() && request === sequence) {
        body.replaceChildren(); data = null;
        if ([401,403].includes(error.status)) { dispose(); onUnauthorized?.(error); }
        else { status.textContent = error.message || 'โหลดกำหนดการไม่สำเร็จ กรุณาลองอีกครั้ง'; retry.hidden = false; }
      }
      return false;
    } finally {
      busy = false;
      if (active && !isLive()) dispose();
      if (active) { root.removeAttribute('aria-busy'); retry.disabled = false; }
    }
  }
  function sessionChanged() { if (!isLive()) dispose(); }
  function dispose() {
    if (!active) return;
    active = false; sequence++; data = null; opener = null;
    document.defaultView?.removeEventListener('storage',sessionChanged);
    root.replaceChildren(); root.removeAttribute('aria-busy'); delete root.activityController;
  }
  close.addEventListener('click',closeDetail);
  details.addEventListener('keydown',event => { if (event.key === 'Escape') { event.preventDefault(); closeDetail(); } });
  retry.addEventListener('click',refresh); document.defaultView?.addEventListener('storage',sessionChanged);
  const controller = { refresh, dispose }; root.activityController = controller;
  controller.ready = refresh();
  return controller;
}

export function mountAnnualSchedule({ root, load, isLive = () => true, homepage = false }) {
  if (!root) return;
  const document = root.ownerDocument, toolbar = node(document,homepage ? 'p' : 'div',undefined,homepage ? 'annual-schedule-year' : 'annual-schedule-toolbar'), year = homepage ? null : node(document,'select');
  if (year) { const label = node(document,'label','ปีการศึกษา'); year.setAttribute('aria-label','ปีการศึกษาของกำหนดการ'); label.append(year); toolbar.append(label); }
  const heading=node(document,'h2','ปฏิทินกิจกรรมสหกิจศึกษา'), status = node(document,'p'), retry = node(document,'button','ลองโหลดกำหนดการอีกครั้ง','btn-secondary'), body = node(document,'div'); retry.type = 'button'; retry.hidden = toolbar.hidden = true; status.setAttribute('role','status'); status.setAttribute('aria-live','polite');
  root.replaceChildren(heading,toolbar,status,retry,body); root.classList.add('annual-schedule-widget');
  let active=true, busy=false, sequence=0;
  function valid(data) {
    if (!data || !Array.isArray(data.years) || !Array.isArray(data.groups) || !Array.isArray(data.activities)
      || data.years.some(value=>!Number.isInteger(value) || value<1 || value>9999)
      || data.activities.some(row=>!['published','canceled'].includes(row.status) || row.academic_year!==data.academic_year)
      || data.activities.length && (!data.years.includes(data.academic_year) || !data.groups.length)) throw Error('INVALID_PUBLIC_SCHEDULE');
    return data;
  }
  async function refresh() {
    if (!active || !isLive() || busy) return;
    const request=++sequence, selected=year?.value; busy=true; if (year) year.disabled=true; retry.disabled=true; retry.hidden=toolbar.hidden=true; heading.hidden=status.hidden=false; root.dataset.state='loading'; root.setAttribute('aria-busy','true'); status.textContent='กำลังโหลดกำหนดการ…'; body.replaceChildren();
    try {
      let data=valid(await load(selected ? { academic_year:selected } : {}));
      if (!active || !isLive() || request!==sequence) return;
      // The last public event in a selected year may have been unpublished/deleted.
      // Ask the API for its latest available year rather than retaining a blank table.
      if (selected && data.years.length && !data.years.includes(Number(selected))) data=valid(await load({}));
      if (!active || !isLive() || request!==sequence) return;
      if (year) {
        year.replaceChildren(); for (const value of [...new Set(data.years)].sort((a,b)=>b-a)) { const option=node(document,'option',String(value)); option.value=String(value); year.append(option); }
        if (data.academic_year) year.value=String(data.academic_year);
      } else toolbar.textContent=`ปีการศึกษา ${data.academic_year}`;
      if (!data.activities.length) { root.dataset.state='empty';status.textContent='ยังไม่มีกำหนดการที่เผยแพร่';return; }
      renderAnnualSchedule(body,data,undefined,{ showAcademicYear:false }); root.dataset.state='ready';heading.hidden=true;toolbar.hidden=false;status.hidden=true;status.textContent='';
    } catch (error) {
      if (active && isLive()) {
        root.dataset.state='error'; year?.replaceChildren(); body.replaceChildren();
        status.textContent=error.status===503 ? 'ระบบปฏิทินยังไม่พร้อมใช้งาน กรุณาลองอีกครั้ง' : !error.status && error.code ? 'เชื่อมต่อระบบปฏิทินไม่ได้ กรุณาลองอีกครั้ง' : 'โหลดกำหนดการไม่สำเร็จ กรุณาลองอีกครั้ง'; retry.hidden=false;
      }
    }
    finally { busy=false; if (active) { root.removeAttribute('aria-busy');if (year) year.disabled=!isLive() || !year.options.length; retry.disabled=!isLive(); } }
  }
  year?.addEventListener('change',refresh); retry.addEventListener('click',refresh);
  const ready=refresh();
  return { ready, refresh, dispose() { active=false; sequence++; root.replaceChildren(); } };
}
