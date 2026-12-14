import { activityDayInput, bangkokLocal, node, parseActivityDay } from './coopActivityView.js';

// F06 date-only UI. Like the profile calendar, arithmetic uses UTC components;
// these dates never pass through the browser's local timezone or change event times.
const months = ['มกราคม','กุมภาพันธ์','มีนาคม','เมษายน','พฤษภาคม','มิถุนายน','กรกฎาคม','สิงหาคม','กันยายน','ตุลาคม','พฤศจิกายน','ธันวาคม'];
const weekdays = ['อา.','จ.','อ.','พ.','พฤ.','ศ.','ส.'];
const dateAt = (year, month, day) => { const date = new Date(0); date.setUTCFullYear(year,month-1,day); return date; };
const iso = date => date.toISOString().slice(0,10);
let sequence = 0;

function mountPicker(input, { minimum, isLive, closeOthers }) {
  const document = input.ownerDocument, id = `activity-date-${++sequence}`;
  const wrapper = node(document,'span',undefined,'activity-date-picker');
  // Keep the original field label associated with only the selected-date input,
  // not the popup's month/year controls or buttons.
  const label=input.closest('label');
  if (label) {
    const field=node(document,'div',undefined,'activity-date-field'); input.id ||= id+'-input'; label.htmlFor=input.id;
    label.before(field);field.append(label,wrapper);
  } else input.before(wrapper);
  wrapper.append(input); input.readOnly = true; input.autocomplete = 'off';
  const button = (text, label) => { const control = node(document,'button',text); control.type='button'; if (label) control.setAttribute('aria-label',label); return control; };
  const toggle = button(undefined,'เปิดปฏิทินเลือกวันที่'), icon = node(document,'i',undefined,'fa-solid fa-calendar-days');
  icon.setAttribute('aria-hidden','true'); toggle.className='activity-date-toggle'; toggle.append(icon);
  const popup = node(document,'span',undefined,'activity-date-popup'); popup.id=id; popup.hidden=true; popup.setAttribute('role','dialog'); popup.setAttribute('aria-modal','false');
  const heading = node(document,'span',undefined,'activity-date-heading'); heading.id=id+'-heading'; heading.setAttribute('aria-live','polite'); popup.setAttribute('aria-labelledby',heading.id);
  for (const control of [input,toggle]) { control.setAttribute('aria-controls',id); control.setAttribute('aria-haspopup','dialog'); control.setAttribute('aria-expanded','false'); }
  const navigation = node(document,'span',undefined,'activity-date-navigation'), previous=button('‹','เดือนก่อนหน้า'), next=button('›','เดือนถัดไป');
  const month = node(document,'select'), year = node(document,'input'); month.setAttribute('aria-label','เลือกเดือน'); year.setAttribute('aria-label','เลือกปี พ.ศ.');
  year.type='text'; year.inputMode='numeric'; year.maxLength=4; year.className='activity-date-year'; year.title='ปี พ.ศ. 544–9999';
  months.forEach((name,index)=>{ const option=node(document,'option',name); option.value=String(index+1); month.append(option); });
  navigation.append(previous,month,year,next);
  const grid=node(document,'span',undefined,'activity-date-grid'); grid.setAttribute('role','grid'); grid.setAttribute('aria-labelledby',heading.id);
  const help=node(document,'span','เลือกเดือนและพิมพ์ปี พ.ศ. ได้โดยตรง · ลูกศรเลื่อนวัน · Page Up/Down เปลี่ยนเดือน · Escape ปิด','activity-date-help');
  help.id=id+'-help'; popup.setAttribute('aria-describedby',help.id);
  const footer=node(document,'span',undefined,'activity-date-footer'), clear=button('ล้างวันที่'), close=button('ปิด'); footer.append(clear,close);
  popup.append(heading,navigation,grid,help,footer); wrapper.append(toggle,popup);
  let focused, view, rendering=false, active=true;
  const live = () => active && isLive() && !input.disabled && input.isConnected;
  const lower = () => minimum() || '0001-01-01';
  const allowed = value => value >= lower() && value <= '9456-12-31'; // BE input contract: 544–9999.
  function hide(returnFocus=false) {
    popup.hidden=true; for (const control of [input,toggle]) control.setAttribute('aria-expanded','false');
    if (returnFocus && live()) toggle.focus();
  }
  function commit(value) {
    if (!live() || value && !allowed(value)) return;
    input.value=value ? activityDayInput(value+'T00:00:00+07:00') : '';
    const EventClass=document.defaultView.Event;
    input.dispatchEvent(new EventClass('input',{bubbles:true})); input.dispatchEvent(new EventClass('change',{bubbles:true})); hide(true);
  }
  function render(focusDay=false) {
    if (!live()) { hide(); return; }
    rendering=true;
    const [viewYear,viewMonth]=view;
    month.value=String(viewMonth); year.value=String(viewYear+543); heading.textContent=`${months[viewMonth-1]} พ.ศ. ${viewYear+543}`;
    previous.disabled=iso(dateAt(viewYear,viewMonth,1))<=lower().slice(0,7)+'-01';
    next.disabled=viewYear===9456 && viewMonth===12;
    grid.replaceChildren();
    const headers=node(document,'span',undefined,'activity-date-week'); headers.setAttribute('role','row');
    weekdays.forEach(day=>{ const cell=node(document,'span',day); cell.setAttribute('role','columnheader'); headers.append(cell); }); grid.append(headers);
    const offset=dateAt(viewYear,viewMonth,1).getUTCDay(), count=dateAt(viewYear,viewMonth+1,0).getUTCDate(), selected=parseActivityDay(input.value), today=bangkokLocal(new Date()).slice(0,10);
    let current;
    for (let index=0; index<Math.ceil((offset+count)/7)*7; index++) {
      if (index%7===0) { const row=node(document,'span',undefined,'activity-date-week'); row.setAttribute('role','row'); grid.append(row); }
      const cell=node(document,'span'); cell.setAttribute('role','gridcell'); grid.lastElementChild.append(cell);
      const day=index-offset+1; if (day<1 || day>count) continue;
      const value=iso(dateAt(viewYear,viewMonth,day)), dayButton=button(String(day),`${day} ${months[viewMonth-1]} พ.ศ. ${viewYear+543}`);
      dayButton.dataset.date=value; dayButton.disabled=!allowed(value); dayButton.tabIndex=value===focused ? 0 : -1;
      cell.setAttribute('aria-selected',String(value===selected));
      if (value===selected) dayButton.className='is-selected';
      if (value===today) dayButton.setAttribute('aria-current','date');
      cell.append(dayButton); if (value===focused) current=dayButton;
    }
    if (focusDay) current?.focus(); rendering=false;
  }
  function show() {
    if (!live()) return;
    closeOthers();
    focused=parseActivityDay(input.value) || minimum() || bangkokLocal(new Date()).slice(0,10);
    if (!allowed(focused)) focused=focused<lower() ? lower() : '9456-12-31';
    view=focused.split('-').slice(0,2).map(Number); popup.hidden=false;
    for (const control of [input,toggle]) control.setAttribute('aria-expanded','true'); render(true);
  }
  function moveMonth(delta) {
    const [oldYear,oldMonth,day]=focused.split('-').map(Number), base=dateAt(oldYear,oldMonth+delta,1), y=base.getUTCFullYear(), m=base.getUTCMonth()+1;
    if (y<1 || y>9456) return;
    const value=iso(dateAt(y,m,Math.min(day,dateAt(y,m+1,0).getUTCDate())));
    focused=value<lower() ? lower() : value; view=focused.split('-').slice(0,2).map(Number);
  }
  function chooseMonth() {
    const be=Number(year.value);
    if (!/^\d{3,4}$/.test(year.value) || be<544 || be>9999) { year.value=String(view[0]+543); return; }
    moveMonth((be-543-view[0])*12+Number(month.value)-view[1]); render();
  }
  const listeners=[];
  function listen(target,type,handler,capture=false) { target.addEventListener(type,handler,capture); listeners.push(()=>target.removeEventListener(type,handler,capture)); }
  // The shared batch dialog handles Escape at document capture. Close this
  // nested picker first, without changing the shared modal's normal behavior.
  listen(document.defaultView,'keydown',event=>{
    if (event.key==='Escape' && !popup.hidden && wrapper.contains(event.target)) {event.preventDefault();event.stopPropagation();hide(true);}
  },true);
  listen(input,'click',show); listen(toggle,'click',()=>popup.hidden ? show() : hide());
  listen(previous,'click',()=>{if(live()){moveMonth(-1);render();}}); listen(next,'click',()=>{if(live()){moveMonth(1);render();}});
  listen(month,'change',event=>{event.stopPropagation();if(live())chooseMonth();}); listen(year,'change',event=>{event.stopPropagation();if(live())chooseMonth();});
  listen(year,'input',event=>event.stopPropagation());
  listen(grid,'click',event=>{ const value=event.target.closest('button[data-date]')?.dataset.date; if(value)commit(value); });
  listen(grid,'focusin',event=>{ const target=event.target.closest('button[data-date]'); if(!target)return; focused=target.dataset.date; for(const other of grid.querySelectorAll('button')) other.tabIndex=other===target ? 0 : -1; });
  listen(clear,'click',()=>commit('')); listen(close,'click',()=>hide(true));
  listen(wrapper,'keydown',event=>{
    if (event.key==='Escape' && !popup.hidden) { event.preventDefault();event.stopPropagation();hide(true);return; }
    if ([input,toggle].includes(event.target) && ['ArrowDown','Enter',' '].includes(event.key)) {event.preventDefault();show();return;}
    if (event.target===year && event.key==='Enter') {event.preventDefault();event.stopPropagation();chooseMonth();return;}
    if (!grid.contains(event.target) || !live()) return;
    const steps={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}, date=dateAt(...focused.split('-').map(Number));
    let delta=steps[event.key]; if(event.key==='Home')delta=-date.getUTCDay(); if(event.key==='End')delta=6-date.getUTCDay();
    if (event.key==='PageUp' || event.key==='PageDown') moveMonth((event.key==='PageUp' ? -1 : 1)*(event.shiftKey ? 12 : 1));
    else if (delta!==undefined) {date.setUTCDate(date.getUTCDate()+delta);const value=iso(date);if(allowed(value)){focused=value;view=value.split('-').slice(0,2).map(Number);}}
    else return;
    event.preventDefault();event.stopPropagation();render(true);
  });
  listen(wrapper,'focusout',event=>{if(!rendering && !wrapper.contains(event.relatedTarget))hide();});
  listen(document,'pointerdown',event=>{if(!wrapper.contains(event.target))hide();});
  return { close:hide, refresh() {toggle.disabled=!live();if(!live())hide();else if(!popup.hidden)render();}, dispose() {hide();active=false;listeners.forEach(remove=>remove());} };
}

export function mountActivityDateRange({ start, end, isLive=()=>true }) {
  let startPicker, endPicker;
  startPicker=mountPicker(start,{minimum:()=>null,isLive,closeOthers:()=>endPicker?.close()});
  endPicker=mountPicker(end,{minimum:()=>parseActivityDay(start.value),isLive,closeOthers:()=>startPicker.close()});
  function refresh() {
    const first=parseActivityDay(start.value), last=parseActivityDay(end.value);
    end.setCustomValidity(first && last && last<first ? 'วันที่สิ้นสุดต้องไม่น้อยกว่าวันเริ่มต้น' : '');
    startPicker.refresh();endPicker.refresh();
  }
  function changed() {
    if (!isLive() || start.disabled) return;
    if (!end.value && parseActivityDay(start.value)) {end.value=start.value;end.dispatchEvent(new start.ownerDocument.defaultView.Event('input',{bubbles:true}));}
    refresh();
  }
  start.addEventListener('change',changed); end.addEventListener('change',refresh);
  return { refresh, close() {startPicker.close();endPicker.close();}, dispose() {startPicker.dispose();endPicker.dispose();start.removeEventListener('change',changed);end.removeEventListener('change',refresh);} };
}
