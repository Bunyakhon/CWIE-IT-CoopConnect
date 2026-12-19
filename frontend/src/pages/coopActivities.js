import * as api from '../api/coopActivities.api.js';
import { roleSessionStorage } from '../auth/roleAuthStorage.js';
import { getCurrentStaff } from '../api/staffDocuments.api.js';
import { showConfirmModal, showToast, setButtonLoading } from '../ui/feedback.js';
import { workspaceUi } from './coopWorkspaceUi.js';
import { renderAnnualSchedule } from './coopAnnualSchedule.js';
import { openActivityBatch } from './coopActivityBatch.js';
import { mountActivityDateRange } from './coopActivityDatePicker.js';
import '../styles/c04_f06_actions.css';
import { bangkokLocal, monthRange, calendarDays, node, renderActivity, statusLabels, activityDate, activityCalendarRange, activityDateButton, activityDayInput, parseActivityDay, shiftCalendarMonth, nextActivityDate } from './coopActivityView.js';

export function mountCoopActivities({ document, container, staff = false, services = api, confirm = showConfirmModal, toast = showToast, loading = setButtonLoading, storage = staff ? roleSessionStorage : localStorage } = {}) {
  if (!container) return;
  if (container.activityController) return container.activityController;
  container.classList.add('activity-widget','c04-f06-actions');
  container.innerHTML = `<div class="teacher-heading"><div><${staff ? 'h1 tabindex="-1"' : 'h2'}>ปฏิทินกิจกรรม</${staff ? 'h1' : 'h2'}><p>กิจกรรมสหกิจศึกษา</p><p id="activityYearContext" role="status"></p></div><div class="activity-header-actions">${staff ? '<button id="activityBatch" type="button">เพิ่มหลายกิจกรรม</button><button id="activityHistoryOpen" type="button">ประวัติกิจกรรม</button>' : ''}</div></div>
    <form id="activityFilters" class="activity-filters"><label>ปีการศึกษา (พ.ศ.)<select id="activityAcademicYear"></select></label>${staff ? '<label>เพิ่มปีการศึกษา (พ.ศ.)<input id="activityNewYear" type="number" min="544" max="9999" placeholder="2570"></label><button id="activityAddYear" type="button">เลือกปีนี้</button>' : ''}<label>ค้นหากิจกรรม<input id="activitySearch" maxlength="100"></label><label>ประเภท<select id="activityCategory"><option value="">ทุกประเภท</option><option value="orientation">ปฐมนิเทศ</option><option value="training">อบรม</option><option value="presentation">นำเสนอ</option><option value="other">อื่น ๆ</option></select></label><label>สถานะ<select id="activityStatus"><option value="">ทุกสถานะ</option>${staff ? '<option value="draft">ร่าง</option>' : ''}<option value="published">เผยแพร่</option><option value="canceled">ยกเลิก</option></select></label><label>รูปแบบ<select id="activityView"><option value="annual">กำหนดการประจำปี</option><option value="month">รายเดือน</option><option value="list">รายการตามเวลา</option></select></label><label id="activityMonthLabel">เลือกเดือน (ค.ศ.)<input id="activityMonth" type="month"></label><label id="activityFromLabel" hidden>รายการตั้งแต่<input id="activityFrom" type="date"></label><label id="activityToLabel" hidden>ถึงวันที่<input id="activityTo" type="date"></label><button class="teacher-button" type="submit">ค้นหา</button></form>
    <p id="activityMessage" role="status" aria-live="polite"></p><button id="activityRetry" type="button" hidden>ลองอีกครั้ง</button>
    ${staff ? `<section class="activity-group-manager" aria-labelledby="activityGroupHeading"><header class="activity-group-header"><div><h2 id="activityGroupHeading">กลุ่มปฏิทินประจำปี</h2><p id="activityGroupMeta" role="status">กำลังโหลดข้อมูลกลุ่ม…</p></div><button id="activityGroupAdd" type="button">เพิ่มกลุ่ม</button></header><div id="activityGroupList"></div>
      <form id="activityGroupForm" class="activity-form" hidden><p id="activityGroupContext"></p><label>ปีที่เข้าศึกษา (พ.ศ. เช่น 2565 = รหัส 65)<input name="cohort_year" type="number" min="544" max="9999" required></label><label>ชื่อกลุ่ม (เว้นว่างให้ระบบคำนวณ)<input name="display_name" maxlength="200"></label><div class="activity-form-actions"><button id="activityGroupSave" type="submit">เพิ่มกลุ่ม</button><button id="activityGroupClose" type="button">ยกเลิก</button></div></form></section><form id="activityForm" class="activity-form activity-simple-form">
      <h2 id="activityFormHeading" tabindex="-1">เพิ่มกิจกรรม</h2>
      <fieldset class="activity-field-wide"><legend>1. เลือกกลุ่มนักศึกษา</legend><div id="activityTargetChoices" class="activity-target-cards"></div></fieldset>
      <p id="activityLegacyNotice" hidden></p>
      <label>2. วันที่เริ่มต้น (พ.ศ.)<input name="starts_at" type="text" inputmode="numeric" placeholder="9/9/2569" maxlength="10" required aria-describedby="activityDateHelp"></label>
      <label>วันที่สิ้นสุด (พ.ศ. รวมวันนี้)<input name="ends_at" type="text" inputmode="numeric" placeholder="9/9/2569" maxlength="10" required aria-describedby="activityDateHelp"></label>
      <label class="activity-field-wide">ชื่อกิจกรรม<textarea name="title" rows="3" maxlength="200" required></textarea></label>
      <p id="activityDateHelp">กดช่องวันที่หรือไอคอนปฏิทินเพื่อเลือกวัน เดือน และปี พ.ศ. · รวมวันสิ้นสุด · ไม่ต้องระบุเวลา</p>
      <output id="activityDateSummary" aria-live="polite"></output>
      <section class="activity-field-wide" aria-label="การเผยแพร่"><p id="activityPublicationHelp">ฉบับร่างไม่แสดงหน้าแรก · กดเผยแพร่กิจกรรมเพื่อแสดงต่อผู้เข้าชมโดยไม่ต้องเข้าสู่ระบบ</p><label class="activity-checkbox" hidden><input name="show_on_index" type="checkbox" checked>แสดงบนปฏิทินหน้าแรก (นำเครื่องหมายออกและบันทึก เพื่อยกเลิกเผยแพร่เฉพาะหน้าแรก)</label></section>
      <p id="activityFormMessage" role="alert"></p>
      <div class="activity-form-actions"><button id="activityDiscard" type="button">ล้างฟอร์ม</button><button id="activitySaveDraft" type="submit" class="teacher-button teacher-button--primary">เพิ่มกิจกรรม</button><button id="activityPublish" type="button">เพิ่มและเผยแพร่</button></div>
    </form><section class="activity-management-card" aria-labelledby="activityManagementHeading">
      <header class="activity-management-header"><div><h2 id="activityManagementHeading">จัดการกิจกรรม</h2><p id="activityManagementMeta" role="status"></p></div><button id="activityNew" type="button" class="teacher-button teacher-button--primary">เพิ่มกิจกรรม</button></header>
      <div id="activityManagement"></div>
    </section>` : ''}
    <div class="activity-calendar-card"><nav id="activityMonthNavigation" class="activity-month-navigation" aria-label="เปลี่ยนเดือน"><strong id="activityMonthTitle" aria-live="polite"></strong><div class="activity-month-actions"><button id="activityMonthPrev" type="button" aria-label="เดือนก่อนหน้า">เดือนก่อนหน้า</button><button id="activityMonthNext" type="button" aria-label="เดือนถัดไป">เดือนถัดไป</button><button id="activityToday" type="button">วันนี้</button></div></nav><div class="activity-legend">${(staff ? ['draft','published','canceled'] : ['published','canceled']).map(status => `<span class="activity-status" data-status="${status}">${statusLabels[status]}</span>`).join('')}</div><div id="activityResults"></div><div class="activity-paging" hidden><button id="activityPrev" type="button">ก่อนหน้า</button><span id="activityPage"></span><button id="activityNext" type="button">ถัดไป</button></div></div>
    <section id="activityDetail" aria-labelledby="activityDetailHeading" hidden><h2 id="activityDetailHeading" tabindex="-1">รายละเอียดกิจกรรม</h2><button id="activityClose" type="button">ปิดรายละเอียด</button><div id="activityDetailBody"></div><div id="activityActions"></div><div id="activityHistory"></div></section>`;
  const get = id => container.querySelector('#'+id), form = get('activityForm');
  const tokenKey = staff ? 'staffToken' : 'token', token = storage.getItem(tokenKey);
  let active = true, busy = false, modal = false, authorized = !staff, offset = 0, total = 0, current = null, editing = null;
  let data = null, selectedGroups = [], creationKey = null, baseline = '', retryAction = refresh, confirmationClose = null, batchDialog = null, editingGroup = null, groupBaseline = '';
  let datePicker = null;
  let activityDateTrigger = null;
  const live = () => active && !!token && storage.getItem(tokenKey) === token;
  const field = name => form.elements.namedItem(name);
  const values = () => JSON.stringify({title:field('title').value,start:field('starts_at').value,end:field('ends_at').value,groups:[...selectedGroups].sort(),index:field('show_on_index').checked});
  const groupValues = () => JSON.stringify([...get('activityGroupForm').elements].filter(el=>el.name).map(el=>[el.name,el.value]));
  const dirty = () => staff && (!!baseline && (values() !== baseline || !!copySource) || !get('activityGroupForm').hidden && groupValues() !== groupBaseline);
  const say = message => get('activityMessage').textContent = message;
  const styleAction = (el,intent='neutral',icon) => { for (const cls of [...el.classList]) if (cls.startsWith('cwie-action--')) el.classList.remove(cls); el.classList.add('cwie-action',`cwie-action--${intent}`); if (icon && !el.querySelector('i')) { const mark=node(document,'i',undefined,'fa-solid fa-'+icon);mark.setAttribute('aria-hidden','true');el.prepend(mark); } return el; };
  const button = (text, action, intent = 'neutral', icon) => { const el = node(document,'button',text,'teacher-button'); el.type='button'; intent=intent===true ? 'delete' : intent; styleAction(el,intent,icon ?? {edit:'pen-to-square',delete:'trash-can',add:'plus'}[intent]); el.addEventListener('click',action); return el; };
  function controls() {
    if (!active) return;
    const blocked = busy || modal || !live() || !authorized || !!batchDialog?.isOpen;
    for (const el of container.querySelectorAll('button,input,select,textarea')) el.disabled = blocked;
    if (staff) {
      const noYear = !data || !data.academic_year && !editing || !get('activityGroupForm').hidden || !data.groups.length && !editing;
      get('activityManagement').setAttribute('aria-busy',String(busy));
      for (const el of form.querySelectorAll('button,input,select,textarea')) el.disabled ||= noYear;
      field('show_on_index').closest('label').hidden = !editing?.published_at;
      get('activityPublicationHelp').textContent=editing?.published_at ? 'กิจกรรมเผยแพร่แล้ว · เลือกการแสดงหน้าแรกแล้วบันทึกการแก้ไข โดยคงประวัติการเผยแพร่เดิม' : 'ฉบับร่างไม่แสดงหน้าแรก · กดเผยแพร่กิจกรรมเพื่อแสดงต่อผู้เข้าชมโดยไม่ต้องเข้าสู่ระบบ';
      get('activitySaveDraft').hidden = !!editing?.published_at;
      if (!busy) {
        get('activityPublish').textContent = editing ? editing.published_at ? 'บันทึกการแก้ไข' : 'เผยแพร่กิจกรรม' : 'เพิ่มและเผยแพร่';
        get('activitySaveDraft').textContent = editing ? 'บันทึกฉบับร่าง' : 'เพิ่มกิจกรรม';
        styleAction(get('activitySaveDraft'),editing ? 'primary' : 'add'); styleAction(get('activityPublish'),editing?.published_at ? 'primary' : 'publish');
        styleAction(get('activityGroupSave'),editingGroup ? 'primary' : 'add');
      }
      get('activityGroupAdd').disabled ||= !data?.academic_year || !get('activityGroupForm').hidden;
    }
    get('activityPrev').disabled ||= offset === 0; get('activityNext').disabled ||= offset+20 >= total;
    datePicker?.refresh();
  }
  function closeDetail() { current=null; activityDateTrigger=null; get('activityDetail').hidden=true; get('activityActions').replaceChildren(); }
  function handle(error, retry = refresh) {
    retryAction=retry; get('activityRetry').hidden=[401,403].includes(error.status);
    const message = !error.status && (error.code === 'ERR_NETWORK' || /^Unable to connect|^The request timed out/.test(error.message || '')) ? 'เชื่อมต่อระบบปฏิทินไม่ได้ กรุณาตรวจ Backend และการตั้งค่า API แล้วลองอีกครั้ง' : error.message || 'ดำเนินการปฏิทินไม่สำเร็จ';
    if ([401,403].includes(error.status)) {
      authorized=false; confirmationClose?.(); confirmationClose=null; batchDialog?.dispose(); data=null;
      for (const id of ['activityResults','activityManagement','activityDetailBody','activityHistory','activityGroupList']) get(id)?.replaceChildren();
      if (staff) {get('activityManagementMeta').textContent='';get('activityGroupForm').reset();get('activityGroupForm').hidden=true;editingGroup=null;groupBaseline='';}
      closeDetail(); form?.reset(); editing=null; copySource=null; selectedGroups=[]; baseline='';
    }
    say(message); if (staff) get('activityFormMessage').textContent=message; toast(message,'error');
  }
  function populateYears(result) {
    const year=get('activityAcademicYear'); year.replaceChildren();
    const years = [...new Set([...(result.years || []),...(staff ? [Number(bangkokLocal(new Date()).slice(0,4))+543] : []),...(result.academic_year ? [result.academic_year] : [])])].sort((a,b)=>b-a);
    for (const value of years) { const option=node(document,'option',String(value)); option.value=String(value); year.append(option); }
    const legacy=node(document,'option','กิจกรรมเดิม / ยังไม่ระบุปี'); legacy.value='legacy'; if (staff) year.append(legacy);
    if (!staff) { const all=node(document,'option','ทุกปี (รายเดือนและรายการ)'); all.value=''; year.append(all); }
    year.value=result.academic_year ? String(result.academic_year) : staff ? 'legacy' : '';
  }
  function renderTargets() {
    if (!staff) return;
    const root=get('activityTargetChoices'); root.replaceChildren();
    for (const group of data?.groups || []) {
      const el=button(group.display_name,()=>{ selectedGroups=selectedGroups.includes(group.id) ? selectedGroups.filter(id=>id!==group.id) : [...selectedGroups,group.id].sort();renderTargets(); });
      el.classList.add('activity-group-card');el.dataset.headerTone=group.header_tone;el.setAttribute('aria-pressed',String(selectedGroups.includes(group.id)));root.append(el);
    }
    if (data?.groups.length) root.append(button('เลือกทุกกลุ่ม',()=>{selectedGroups=data.groups.map(group=>group.id).sort();renderTargets();}));
    else root.append(node(document,'p','ยังไม่มีกลุ่ม กรุณาเพิ่มกลุ่มก่อนสร้างกิจกรรม'));
    root.append(node(document,'p',`เลือกแล้ว ${selectedGroups.length} กลุ่ม`));
    controls();
  }
  function resetForm(keepGroups = true) {
    if (!staff) return;
    datePicker?.close();
    const previous=keepGroups ? selectedGroups : [];
    form.reset(); editing=null; copySource=null; creationKey=crypto.randomUUID(); selectedGroups=previous.filter(id=>data?.groups.some(group=>group.id===id));
    if (!selectedGroups.length && data?.groups.length) {
      const fourth=data.groups.find(group=>group.year_level===4 && group.cohort_year===data.academic_year-3); if (fourth) selectedGroups=[fourth.id];
    }
    get('activityFormHeading').textContent='เพิ่มกิจกรรม'; get('activityFormMessage').textContent=''; get('activityLegacyNotice').hidden=true; get('activityDateSummary').textContent='';
    renderTargets(); baseline=values(); controls();
  }
  function dateSummary() {
    const start=parseActivityDay(field('starts_at').value), end=parseActivityDay(field('ends_at').value);
    get('activityDateSummary').textContent=start && end && end>=start ? activityCalendarRange({starts_at:start+'T00:00+07:00',ends_at:nextActivityDate(end)+'T00:00+07:00',is_all_day:true}) : '';
  }
  function renderGroupManagement() {
    const root=get('activityGroupList'); root.replaceChildren();
    get('activityGroupMeta').textContent=`${data.academic_year ? 'ปีการศึกษา '+data.academic_year : 'ยังไม่ระบุปีการศึกษา'} · ${data.groups.length} กลุ่ม`;
    const scroll=node(document,'div',undefined,'activity-management-scroll'), table=node(document,'table',undefined,'activity-group-table'), head=node(document,'thead'), heading=node(document,'tr'), body=node(document,'tbody');
    for (const text of ['ชื่อกลุ่ม','รุ่นนักศึกษา','จัดการ']) {const th=node(document,'th',text);th.scope='col';heading.append(th);} heading.lastElementChild.classList.add('activity-group-actions-cell'); head.append(heading);
    for (const group of data.groups) {
      const row=node(document,'tr'), cell=node(document,'td',undefined,'activity-group-actions-cell'),actions=node(document,'div',undefined,'activity-row-actions');cell.append(actions);
      const name=node(document,'td',undefined,'activity-group-name-cell'), label=node(document,'div',undefined,'activity-group-name'), dot=node(document,'span',undefined,'activity-group-dot');
      dot.dataset.headerTone=['yellow','blue'].includes(group.header_tone) ? group.header_tone : 'neutral';dot.setAttribute('aria-hidden','true');label.append(dot,node(document,'span',group.display_name));name.append(label);
      const cohort=node(document,'td',undefined,'activity-group-cohort');cohort.append(node(document,'strong',`รหัส ${String(group.cohort_year).slice(-2)}`),node(document,'span',`ปีเข้าศึกษา ${group.cohort_year}`));row.append(name,cohort);
      actions.append(button('แก้ไข',()=>openGroup(group),'edit'),button('ลบ',event=>deleteGroup(group,event.currentTarget),'delete'));row.append(cell);body.append(row);
    }
    if (!data.groups.length) {const row=node(document,'tr'), cell=node(document,'td','ยังไม่มีกลุ่ม กรุณาเพิ่มกลุ่มก่อนสร้างกิจกรรม');cell.colSpan=3;row.append(cell);body.append(row);}
    table.append(head,body);scroll.append(table);root.append(scroll);
  }
  function openGroup(group=null) {
    if (busy || modal || !live() || !authorized || !data?.academic_year) return;
    if (dirty()) {toast('กรุณาบันทึกหรือล้างฟอร์มที่ยังแก้ไขอยู่ก่อน','warning');return;}
    editingGroup=group; const editor=get('activityGroupForm');editor.reset();editor.hidden=false;
    editor.elements.namedItem('cohort_year').max=String(data.academic_year);
    editor.elements.namedItem('cohort_year').value=group?.cohort_year || '';
    editor.elements.namedItem('display_name').value=group?.display_name || '';
    get('activityGroupContext').textContent=`${group ? 'แก้ไข' : 'เพิ่ม'}กลุ่ม · ปีการศึกษา ${data.academic_year} · ระบบคำนวณชั้นปี สี และลำดับให้`;
    get('activityGroupSave').textContent=group ? 'บันทึก' : 'เพิ่มกลุ่ม';groupBaseline=groupValues();controls();editor.elements.namedItem('cohort_year').focus();
  }
  function closeGroup() {get('activityGroupForm').reset();get('activityGroupForm').hidden=true;editingGroup=null;groupBaseline='';controls();}
  async function saveGroup(event) {
    event.preventDefault(); const editor=get('activityGroupForm');
    if (busy || modal || !live() || !authorized || !data?.academic_year || !editor.reportValidity()) return;
    const body={academic_year:data.academic_year,cohort_year:Number(editor.elements.namedItem('cohort_year').value),display_name:editor.elements.namedItem('display_name').value.trim()};
    if (editingGroup) body.version=editingGroup.version;
    busy=true;loading(get('activityGroupSave'),true,'กำลังบันทึก…');controls();let saved=false;
    try {await services.saveActivityGroup(editingGroup?.id,body);if (live()) saved=true;}
    catch(error) {if (live()) handle(error);}
    finally {busy=false;loading(get('activityGroupSave'),false);controls();}
    if (saved && live()) {closeGroup();const refreshed=await refresh(true);if (live()) toast(refreshed ? 'บันทึกกลุ่มแล้ว' : 'บันทึกกลุ่มแล้ว แต่โหลดปฏิทินไม่สำเร็จ กรุณาลองอีกครั้ง',refreshed ? 'success' : 'warning');}
  }
  function deleteGroup(group,trigger) {
    if (busy || modal || !live() || !authorized) return;
    if (dirty() || !get('activityGroupForm').hidden) {toast('กรุณาบันทึกหรือล้างฟอร์มก่อนลบกลุ่ม','warning');return;}
    let saved=false;modal=true;controls();
    confirmationClose=confirm({className:'c04-f06-actions',variant:'danger',title:'ยืนยันลบกลุ่มปฏิทิน',confirmLabel:'ลบกลุ่ม',returnFocus:trigger,fallbackFocus:container.querySelector('h1,h2'),
      message:`ลบ “${group.display_name}” จากปีการศึกษา ${group.academic_year}? หากมีกิจกรรมอ้างอิง กรุณาจัดการกลุ่มเป้าหมายของกิจกรรมก่อน ประวัติเดิมยังคงอยู่`,
      onConfirm:async()=>{
        if (!live() || !authorized) throw Error('กรุณาเข้าสู่ระบบใหม่');busy=true;controls();
        try {await services.deleteActivityGroup(group.id,group.version);if (live()) saved=true;}
        catch(error) {if (live()) {handle(error);throw error;}}
        finally {busy=false;controls();}
      },onClose:()=>{confirmationClose=null;modal=false;controls();if (saved && live()) queueMicrotask(async()=>{selectedGroups=selectedGroups.filter(id=>id!==group.id);const refreshed=await refresh(true);if (live()) toast(refreshed ? 'ลบกลุ่มแล้ว' : 'ลบกลุ่มแล้ว แต่โหลดปฏิทินไม่สำเร็จ กรุณาลองอีกครั้ง',refreshed ? 'success' : 'warning');});}
    });
  }
  function managementAction(label, action, intent, icon) {
    const el=button('',action,intent,icon);
    el.classList.add('activity-management-icon');
    el.title=label; el.setAttribute('aria-label',label);
    return el;
  }
  function management(rows, academicYear) {
    const root=get('activityManagement'); if (!staff) return;
    get('activityManagementMeta').textContent=`${academicYear ? 'ปีการศึกษา '+academicYear : 'กิจกรรมเดิม / ยังไม่ระบุปี'} · ${rows.length} กิจกรรม`;
    const scroll=node(document,'div',undefined,'activity-management-table-scroll'), table=node(document,'table',undefined,'activity-management-table'), head=node(document,'thead'), tr=node(document,'tr'), body=node(document,'tbody');
    scroll.tabIndex=0; scroll.setAttribute('role','region'); scroll.setAttribute('aria-labelledby','activityManagementHeading');
    table.setAttribute('aria-labelledby','activityManagementHeading');
    for (const label of ['วัน / เดือน / ปี','ชื่อกิจกรรม','กลุ่มนักศึกษา','สถานะ','จัดการ']) { const th=node(document,'th',label); th.scope='col'; tr.append(th); } head.append(tr);
    for (const row of rows) {
      const line=node(document,'tr'), cell=node(document,'td'), actions=node(document,'div',undefined,'activity-row-actions');cell.append(actions);
      const groupCell=node(document,'td'), groups=node(document,'div',undefined,'activity-management-groups');
      for (const group of row.groups || []) {
        const chip=node(document,'span',group.display_name,'activity-management-group');
        chip.dataset.headerTone=group.header_tone; groups.append(chip);
      }
      if (!groups.childElementCount) groups.append(node(document,'span','ยังไม่ระบุ','activity-management-note'));
      groupCell.append(groups);
      const statusCell=node(document,'td'), badge=node(document,'span',statusLabels[row.status],'activity-status');
      badge.dataset.status=row.status; statusCell.append(badge);
      if (row.published_at) statusCell.append(node(document,'span',row.show_on_index ? 'แสดงหน้าแรก' : 'ไม่แสดงหน้าแรก','activity-management-note'));
      const dateRange=activityCalendarRange(row).replace(' - ',' – ');
      line.append(node(document,'td',dateRange,'activity-management-date'),node(document,'td',row.title,'activity-management-title'),groupCell,statusCell);
      if (row.status!=='canceled') actions.append(managementAction('แก้ไข',()=>openForm(row),'edit'));
      actions.append(managementAction('ลบ',event=>askDelete(row,event.currentTarget),'delete'),managementAction('รายละเอียด / ประวัติ',async event=>{
        const trigger=event.currentTarget;
        trigger.setAttribute('aria-busy','true');
        try { await detail(row.id); }
        finally { trigger.removeAttribute('aria-busy'); }
      },'neutral','clock-rotate-left')); line.append(cell); body.append(line);
    }
    if (!rows.length) { const line=node(document,'tr'), cell=node(document,'td','ยังไม่มีกิจกรรม'); cell.colSpan=5; line.append(cell); body.append(line); }
    table.append(head,body); scroll.append(table); root.replaceChildren(scroll);
  }
  async function refresh(force = false) {
    if (busy || modal || batchDialog?.isOpen || !live() || !authorized) return false;
    if ((dirty() || staff && !get('activityGroupForm').hidden) && !force) { say('กรุณาบันทึกหรือล้างฟอร์ม และปิดฟอร์มกลุ่มก่อนเปลี่ยนเงื่อนไข'); if (data) get('activityAcademicYear').value=data.academic_year ? String(data.academic_year) : 'legacy'; return false; }
    busy=true; controls(); closeDetail(); get('activityRetry').hidden=true; say('กำลังโหลดกิจกรรม…');
    const monthly=get('activityView').value==='month', annual=get('activityView').value==='annual';
    get('activityYearContext').hidden=annual;
    get('activityMonthLabel').hidden=!monthly; get('activityMonthNavigation').hidden=!monthly; for (const id of ['activityFromLabel','activityToLabel']) get(id).hidden=monthly || annual;
    get('activityResults').replaceChildren(); get('activityResults').setAttribute('aria-busy','true');
    try {
      const filters={search:get('activitySearch').value.trim(),category:get('activityCategory').value,status:get('activityStatus').value}, chosen=get('activityAcademicYear').value;
      let year=chosen;
      if (staff) {
        if (!year) { const initial=await services.getActivitySchedule({},true); if (!live()) return false; year=initial.academic_year ? String(initial.academic_year) : 'legacy'; }
        if (year!=='legacy') await services.ensureActivityGroups(Number(year));
        if (!live()) return false;
      }
      const query={...filters,...(year ? {academic_year:year} : {})};
      if (annual || staff) {
        const result=await services.getActivitySchedule(query,staff); if (!live()) return false;
        data=result; populateYears(result); get('activityYearContext').textContent=result.academic_year ? 'ปีการศึกษา '+result.academic_year : 'กิจกรรมเดิม / ยังไม่ระบุปี';
        if (staff) { if (editing && editing.academic_year !== result.academic_year) {editing=null;copySource=null;baseline='';} management(result.activities,result.academic_year); renderGroupManagement(); if (!editing) resetForm(); else renderTargets(); }
        if (annual) { renderAnnualSchedule(get('activityResults'),result,id=>detail(id),{ showAcademicYear:false, onDateSelect:staff ? showDateActivities : undefined }); total=result.activities.length; container.querySelector('.activity-paging').hidden=true; say('โหลดกำหนดการแล้ว'); return true; }
      }
      if (monthly) {
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(get('activityMonth').value)) throw Error('กรุณาเลือกเดือนที่ถูกต้อง');
        Object.assign(query,monthRange(get('activityMonth').value));
        get('activityMonthTitle').textContent=new Intl.DateTimeFormat('th-TH',{month:'long',year:'numeric',timeZone:'Asia/Bangkok'}).format(new Date(get('activityMonth').value+'-01T00:00+07:00'));
      } else {
        if (get('activityFrom').value) query.from=get('activityFrom').value+'T00:00+07:00';
        if (get('activityTo').value) query.to=nextActivityDate(get('activityTo').value)+'T00:00+07:00';
      }
      let result=await services.listActivities({...query,limit:monthly ? 200 : 20,offset:monthly ? 0 : offset},staff); if (!live()) return false;
      if (!monthly && offset && !result.activities.length) { offset=Math.max(0,Math.floor((result.total-1)/20)*20); result=await services.listActivities({...query,limit:20,offset},staff); }
      const rows=[...result.activities]; total=result.total;
      if (monthly) while (rows.length<total) { const page=await services.listActivities({...query,limit:200,offset:rows.length},staff); if (!live()) return false; if (!page.activities.length) throw Error('ข้อมูลปฏิทินเปลี่ยนระหว่างโหลด กรุณาลองอีกครั้ง'); rows.push(...page.activities); }
      if (!live()) return false;
      const root=get('activityResults');
      if (monthly) {
        const grid=node(document,'div',undefined,'activity-grid'); grid.tabIndex=0; grid.setAttribute('role','region'); grid.setAttribute('aria-label','ปฏิทินกิจกรรมรายเดือน');
        for (const [index,label] of ['อา.','จ.','อ.','พ.','พฤ.','ศ.','ส.'].entries()) grid.append(node(document,'div',label,'activity-weekday'+(index===0 || index===6 ? ' is-weekend' : '')));
        const start=new Date(get('activityMonth').value+'-01T00:00:00Z').getUTCDay();
        for (let i=0;i<start;i++) grid.append(node(document,'div',undefined,'activity-day activity-blank'));
        const today=bangkokLocal(new Date()).slice(0,10);
        for (const day of calendarDays(get('activityMonth').value,rows)) {
          const weekday=new Date(day.date+'T00:00:00Z').getUTCDay();
          const cell=node(document,'div',undefined,'activity-day'+(weekday===0 || weekday===6 ? ' is-weekend' : '')+(day.activities.length ? ' has-events' : '')+(day.date===today ? ' is-today' : ''));
          const date = staff ? activityDateButton(document, String(day.day),
            new Date(`${day.date}T00:00:00+07:00`).toLocaleDateString('th-TH-u-ca-buddhist', { dateStyle:'long', timeZone:'Asia/Bangkok' }),
            day.activities, showDateActivities) : node(document,'span',String(day.day));
          date.className='activity-day-number'; if (day.date===today) date.setAttribute('aria-current','date'); cell.append(date);
          for (const row of day.activities) { const el=button(row.title+' · '+statusLabels[row.status],()=>detail(row.id)); el.className='activity-event activity-'+row.status; el.title=activityCalendarRange(row)+' · '+row.title; cell.append(el); } grid.append(cell);
        }
        root.append(grid);
      } else for (const row of rows) { const card=node(document,'article',undefined,'activity-card'); renderActivity(card,row); card.append(button('รายละเอียด',()=>detail(row.id))); root.append(card); }
      if (!rows.length) root.append(node(document,'p','ไม่มีกิจกรรมตรงกับเงื่อนไข','activity-empty'));
      container.querySelector('.activity-paging').hidden=monthly || total<=20; get('activityPage').textContent=`หน้า ${offset/20+1}`; say('โหลดกิจกรรมแล้ว'); return true;
    } catch (error) { if (live()) { if (staff && data) get('activityAcademicYear').value=data.academic_year ? String(data.academic_year) : 'legacy'; handle(error); } return false; }
    finally { get('activityResults')?.removeAttribute('aria-busy'); busy=false; controls(); }
  }
  function showDetailPanel(title) {
    const heading=get('activityDetailHeading'); heading.textContent=title;
    get('activityDetail').hidden=false; heading.focus();
  }
  function showDateActivities(label, rows, trigger) {
    if (!staff || busy || modal || batchDialog?.isOpen || !live() || !authorized) return;
    closeDetail(); activityDateTrigger=trigger;
    const root=get('activityDetailBody'); root.replaceChildren(); get('activityHistory').replaceChildren();
    if (rows.length) {
      const list=node(document,'ul');
      for (const row of rows) {
        const item=node(document,'li');
        item.append(button(`${row.title} · ${statusLabels[row.status]}`,()=>detail(row.id,trigger))); list.append(item);
      }
      root.append(list);
    } else root.append(node(document,'p','ไม่มีกิจกรรมตรงกับเงื่อนไขในวันนี้'));
    showDetailPanel(`กิจกรรม · ${label}`);
  }
  function renderHistory(events) {
    const root=get('activityHistory'); root.replaceChildren(node(document,'h3','ประวัติการดำเนินการ (ล่าสุดไม่เกิน 100 รายการ)'));
    for (const event of events) {
      const section=node(document,'details'), label={created:'สร้าง',updated:'แก้ไข',canceled:'ยกเลิก',deleted:'ลบ'};
      section.append(node(document,'summary',`ฉบับ ${event.version} · ${event.admin_id ? 'Super Admin · ' : ''}${event.actor_name} · ${label[event.action] || event.action} · ${activityDate(event.created_at)}`),node(document,'p','เหตุผล: '+(event.reason || '-')));
      renderActivity(section,event.snapshot); section.append(node(document,'p','บันทึกภายใน: '+(event.snapshot.internal_notes || '-'))); root.append(section);
    }
    if (!events.length) root.append(node(document,'p','ยังไม่มีประวัติ'));
  }
  async function detail(id, returnFocus = null) {
    if (busy || modal || !live() || !authorized) return; busy=true; controls(); closeDetail();
    try {
      const result=await services.getActivity(id,staff); if (!live()) return; current=result.activity;
      const root=get('activityDetailBody'); root.replaceChildren(); renderActivity(root,current); get('activityHistory').replaceChildren();
      if (staff) {
        root.append(node(document,'p','บันทึกภายใน: '+(current.internal_notes || '-')));
        if (current.status!=='canceled') get('activityActions').append(button('แก้ไข',()=>openForm(current),'edit'),button('ยกเลิกกิจกรรม',event=>askCancel(current,event.currentTarget),true));
        get('activityActions').append(button('คัดลอกกิจกรรม',()=>openForm(current,true)),button('ลบ',event=>askDelete(current,event.currentTarget),true)); renderHistory(result.history || []);
      }
      activityDateTrigger=returnFocus; showDetailPanel('รายละเอียดกิจกรรม'); say('โหลดรายละเอียดแล้ว');
    } catch(error) { if (live()) handle(error,()=>detail(id,returnFocus)); }
    finally { busy=false; controls(); }
  }
  async function openForm(row = null, copying = false) {
    if (!staff || busy || modal || !live() || !authorized) return;
    if (row?.status==='canceled' && !copying) return;
    if (dirty()) { toast('กรุณาบันทึกหรือล้างฟอร์มก่อนเลือกกิจกรรมอื่น','warning'); return; }
    if (row && row.academic_year !== data?.academic_year) {
      get('activityAcademicYear').value=row.academic_year ? String(row.academic_year) : 'legacy';
      if (!await refresh()) return;
    }
    resetForm(!row); editing=copying ? null : row;
    if (row) {
      field('title').value=row.title; field('starts_at').value=activityDayInput(row.starts_at); field('ends_at').value=activityDayInput(new Date(Date.parse(row.ends_at)-(row.is_all_day ? 1 : 0)));
      field('show_on_index').checked=copying || !row.published_at ? true : !!row.show_on_index; selectedGroups=(row.groups || []).map(group=>group.id);
      // Copies retain optional legacy fields without copying actor/publication evidence.
      if (copying) copySource=row;
      else copySource=null;
      get('activityLegacyNotice').hidden=row.is_all_day || copying;
      get('activityLegacyNotice').textContent='กิจกรรมเดิมมีเวลา ระบบจะเก็บเวลาเดิมไว้เมื่อแก้วันที่หรือชื่อ · รายละเอียดและการตั้งค่าเดิมยังคงอยู่';
    } else copySource=null;
    get('activityFormHeading').textContent=copying ? 'คัดลอกกิจกรรม' : row ? 'แก้ไขกิจกรรม' : 'เพิ่มกิจกรรม';
    renderTargets(); dateSummary(); baseline=values(); controls(); get('activityFormHeading').focus(); form.scrollIntoView({block:'nearest'});
  }
  let copySource=null;
  async function saveForm(status, trigger) {
    if (!staff || busy || modal || !live() || !authorized || !data || !form.reportValidity()) return;
    const start=parseActivityDay(field('starts_at').value), end=parseActivityDay(field('ends_at').value);
    if (!data.academic_year && !editing) { get('activityFormMessage').textContent='กรุณาเลือกปีการศึกษา พ.ศ. ก่อนเพิ่มกิจกรรม'; return; }
    if (!start || !end || end<start) { get('activityFormMessage').textContent='กรุณากรอกวันที่ วัน/เดือน/ปี พ.ศ. ให้ถูกต้อง และวันสิ้นสุดต้องไม่น้อยกว่าวันเริ่ม'; return; }
    if (data.academic_year && !selectedGroups.length) { get('activityFormMessage').textContent='กรุณาเลือกกลุ่มนักศึกษา'; return; }
    const old=editing || copySource, allDay=old ? !!old.is_all_day : true;
    const timed = (name,day) => {
      const time=old && !allDay ? 'T'+new Date(Date.parse(old[name])+7*3600000).toISOString().slice(11,-1) : 'T00:00';
      return day+time+'+07:00'; // Preserve legacy clock time, including milliseconds, on either date.
    };
    const body={title:field('title').value.trim(),description:old?.description || '',category:old?.category || 'other',
      location:old?.location || '',meeting_url:old?.meeting_url || '',internal_notes:old?.internal_notes || '',
      academic_year:data.academic_year,is_all_day:allDay,show_on_index:status==='published' && (editing?.published_at ? field('show_on_index').checked : true),status,
      group_ids:[...selectedGroups],schedule_presentation:old?.schedule_presentation || {},
      starts_at:timed('starts_at',start),ends_at:allDay ? nextActivityDate(end)+'T00:00+07:00' : timed('ends_at',end)};
    // A changed audience must also move the display columns; old unrelated presentation remains stored.
    if (old && JSON.stringify([...selectedGroups].sort())!==JSON.stringify((old.groups || []).map(group=>group.id).sort())) { body.schedule_presentation={...body.schedule_presentation}; delete body.schedule_presentation.column_ids; }
    if (editing) Object.assign(body,{version:editing.version,reason:'แก้ไขวันที่ ชื่อกิจกรรม หรือกลุ่มนักศึกษา'}); else body.creation_key=creationKey;
    busy=true; loading(trigger,true,'กำลังบันทึก…'); controls(); let saved=null;
    try { const result=editing ? await services.editActivity(editing.id,body) : await services.createActivity(body); if (!live()) return; saved=result.activity; }
    catch(error) { if (live()) handle(error); }
    finally { busy=false; loading(trigger,false); controls(); }
    if (saved && live()) {
      copySource=null; editing=null; baseline=''; for (const id of ['activitySearch','activityCategory','activityStatus']) get(id).value='';
      resetForm(); const refreshed=await refresh(true);
      if (live()) { toast(refreshed ? 'บันทึกกิจกรรมแล้ว' : 'บันทึกแล้ว แต่โหลดปฏิทินไม่สำเร็จ กรุณาลองอีกครั้ง',refreshed ? 'success' : 'warning'); field('starts_at').focus(); }
    }
  }
  function askDelete(row, trigger) { askMutation(row,trigger,true); }
  function askCancel(row, trigger) { askMutation(row,trigger,false); }
  function askMutation(row, trigger, deleting) {
    if (!staff || busy || modal || !live() || !authorized) return;
    if (dirty()) { toast('กรุณาบันทึกหรือล้างฟอร์มก่อนดำเนินการ','warning'); return; }
    let saved=false; modal=true; controls();
    confirmationClose=confirm({className:'c04-f06-actions',title:deleting ? 'ยืนยันลบกิจกรรม' : 'ยืนยันยกเลิกกิจกรรม',variant:'danger',confirmLabel:deleting ? 'ลบกิจกรรม' : 'ยกเลิกกิจกรรม',
      message:deleting ? 'ลบ “'+row.title+'” ออกจากปฏิทินจริง โดยเก็บประวัติและ Snapshot เดิมไว้ หากมีข้อมูลอ้างอิงสำคัญ ระบบจะป้องกันการลบ' : 'กิจกรรมยังอยู่ในประวัติ และผู้มีสิทธิ์จะเห็นสถานะยกเลิกหากเคยเผยแพร่',
      reasonLabel:deleting ? '' : 'เหตุผลยกเลิก (บันทึกภายใน)',returnFocus:trigger,fallbackFocus:container.querySelector('h1,h2'),
      onConfirm:async reason=>{
        if (!live() || !authorized) throw Error('กรุณาเข้าสู่ระบบใหม่'); busy=true; controls();
        try { if (deleting) await services.deleteActivity(row.id,{version:row.version}); else await services.cancelActivity(row.id,{version:row.version,reason}); if (live()) saved=true; }
        catch(error) { if (live()) { handle(error); throw error; } }
        finally { busy=false; controls(); }
      },
      onClose:()=>{ confirmationClose=null; modal=false; controls(); if (saved && live()) queueMicrotask(async()=>{ resetForm(); const refreshed=await refresh(true); if (live()) toast(refreshed ? deleting ? 'ลบกิจกรรมแล้ว' : 'ยกเลิกกิจกรรมแล้ว' : 'ดำเนินการแล้ว แต่โหลดปฏิทินไม่สำเร็จ กรุณาลองอีกครั้ง',refreshed ? 'success' : 'warning'); }); }
    });
  }
  async function openBatch() {
    if (!staff || !canLeave() || !live() || !authorized) return;
    if (!data?.academic_year) { toast('กรุณาเลือกปีการศึกษา พ.ศ. ก่อน','warning'); return; }
    if (!data.groups.length) {toast('กรุณาเพิ่มกลุ่มก่อนสร้างกิจกรรม','warning');return;}
    batchDialog ||= workspaceUi(document).modal(container.querySelector('h1,h2')); batchDialog.panel.classList.add('c04-f06-actions'); busy=true; controls();
    try { await openActivityBatch({document,dialog:batchDialog,anchor:get('activityBatch'),academicYear:String(data.academic_year),services,isLive:()=>live() && authorized,
      onUnauthorized:error=>handle(error),confirm:options=>{ confirmationClose=confirm({...options,className:'c04-f06-actions',onClose:()=>{confirmationClose=null;options.onClose?.();}}); return confirmationClose; },
      onClosed:()=>{controls(); if (live()) queueMicrotask(()=>refresh());}}); }
    finally {busy=false;controls();}
  }
  for (const [id,step] of [['activityMonthPrev',-1],['activityMonthNext',1]]) get(id).addEventListener('click',()=>{if (!busy && !modal) {get('activityMonth').value=shiftCalendarMonth(get('activityMonth').value,step);offset=0;refresh();}});
  get('activityToday').addEventListener('click',()=>{get('activityMonth').value=bangkokLocal(new Date()).slice(0,7);offset=0;refresh();});
  get('activityFilters').addEventListener('submit',event=>{event.preventDefault();offset=0;refresh();});
  for (const id of ['activityView','activityMonth','activityAcademicYear']) get(id).addEventListener('change',()=>{offset=0;refresh();});
  get('activityPrev').addEventListener('click',()=>{offset-=20;refresh();}); get('activityNext').addEventListener('click',()=>{offset+=20;refresh();});
  get('activityRetry').addEventListener('click',()=>retryAction());
  get('activityClose').addEventListener('click',()=>{ const trigger=activityDateTrigger; closeDetail(); if (trigger?.isConnected) trigger.focus(); });
  if (staff) {
    for (const el of container.querySelectorAll('button')) styleAction(el,'neutral');
    styleAction(get('activityNew'),'add','plus');styleAction(get('activityBatch'),'add','plus');styleAction(get('activityGroupAdd'),'add','plus');
    get('activityGroupAdd').addEventListener('click',()=>openGroup());get('activityGroupClose').addEventListener('click',closeGroup);get('activityGroupForm').addEventListener('submit',saveGroup);
    get('activityNew').addEventListener('click',()=>openForm()); get('activityBatch').addEventListener('click',openBatch);
    get('activityAddYear').addEventListener('click',()=>{
      const year=Number(get('activityNewYear').value); if (!Number.isInteger(year) || year<544 || year>9999) {toast('กรุณาระบุปีการศึกษา พ.ศ. ให้ถูกต้อง','warning');return;}
      if (dirty()) {toast('กรุณาบันทึกหรือล้างฟอร์มก่อนเปลี่ยนปี','warning');return;}
      const select=get('activityAcademicYear'); if (![...select.options].some(option=>Number(option.value)===year)) {const option=node(document,'option',String(year));option.value=String(year);select.append(option);}
      select.value=String(year); refresh();
    });
    get('activityDiscard').addEventListener('click',()=>{copySource=null;resetForm();});
    datePicker=mountActivityDateRange({start:field('starts_at'),end:field('ends_at'),isLive:()=>live() && authorized});
    field('starts_at').addEventListener('change',dateSummary);
    field('ends_at').addEventListener('input',dateSummary); field('starts_at').addEventListener('input',dateSummary);
    form.addEventListener('submit',event=>{event.preventDefault();saveForm(editing?.published_at ? 'published' : 'draft',editing?.published_at ? get('activityPublish') : get('activitySaveDraft'));});
    get('activityPublish').addEventListener('click',event=>saveForm('published',event.currentTarget));
    get('activityHistoryOpen').addEventListener('click',async()=>{
      if (busy || modal || !live() || !authorized) return; busy=true;controls();closeDetail();
      try {const result=await services.getActivityHistory({academic_year:get('activityAcademicYear').value});if (!live()) return;get('activityDetailBody').replaceChildren();renderHistory(result.history);showDetailPanel('รายละเอียดกิจกรรม');}
      catch(error) {if (live()) handle(error);}
      finally {busy=false;controls();}
    });
  }
  const canLeave=()=>!busy && !modal && !batchDialog?.isOpen && !dirty() && (!staff || get('activityGroupForm').hidden);
  const staffPanel=staff ? document.getElementById('activities') : null; if (staffPanel) staffPanel.staffCanLeave=canLeave;
  function sessionChanged() {if (!live()) dispose();}
  function beforeUnload(event) {if (dirty() || busy && staff || batchDialog?.isOpen && (batchDialog.dirty || batchDialog.busy)) {event.preventDefault();event.returnValue='';}}
  function viewChanged(event) {if (event.detail?.view==='activities' && canLeave()) refresh();}
  function dispose() {
    if (!active) return;active=false;datePicker?.dispose();confirmationClose?.();batchDialog?.dispose();form?.reset();data=null;editing=null;editingGroup=null;groupBaseline='';copySource=null;current=null;selectedGroups=[];baseline='';container.replaceChildren();
    document.defaultView?.removeEventListener('storage',sessionChanged);document.defaultView?.removeEventListener('beforeunload',beforeUnload);document.removeEventListener('staff:viewchange',viewChanged);
    if (staffPanel?.staffCanLeave===canLeave) delete staffPanel.staffCanLeave;delete container.activityController;
  }
  document.defaultView?.addEventListener('storage',sessionChanged);document.defaultView?.addEventListener('beforeunload',beforeUnload);if (staff) document.addEventListener('staff:viewchange',viewChanged);
  get('activityMonth').value=bangkokLocal(new Date()).slice(0,7);
  async function initialize() {
    if (!live()) {say('กรุณาเข้าสู่ระบบเพื่อดูปฏิทิน');return false;}
    if (staff) {
      busy=true;controls();
      try {const response=await (services.getCurrentStaff || getCurrentStaff)();if (!live()) return false;if (response.data?.is_active!==true) throw Object.assign(Error('ไม่มีสิทธิ์จัดการกิจกรรม'),{status:403});authorized=true;}
      catch(error) {if (live()) handle(error,initialize);return false;}
      finally {busy=false;controls();}
    }
    return refresh();
  }
  controls(); const ready=initialize();
  return container.activityController={ready,refresh,detail,openForm,canLeave,dispose};
}
if (typeof document !== 'undefined' && document.body.dataset.workflowRole === 'department_staff') {
  mountCoopActivities({ document,container: document.getElementById('activityCalendar'),staff:true });
  if (!document.body.hasAttribute('data-staff-workspace')) {
    function navigate() { const calendar=location.hash==='#activities',account=location.hash==='#own-account';document.getElementById('documents').hidden=calendar || account;document.getElementById('activities').hidden=!calendar;for (const link of document.querySelectorAll('.sidebar-menu a')) {const selected=link.hash===(account ? '#own-account' : calendar ? '#activities' : '#documents');link.classList.toggle('active',selected);if (selected) link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');} }
    window.addEventListener('hashchange',navigate);navigate();
  }
}
