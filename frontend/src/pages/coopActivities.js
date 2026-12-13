import * as api from '../api/coopActivities.api.js';
import { roleSessionStorage } from '../auth/roleAuthStorage.js';
import { getCurrentStaff } from '../api/staffDocuments.api.js';
import { showConfirmModal, showToast, setButtonLoading } from '../ui/feedback.js';
import { workspaceUi } from './coopWorkspaceUi.js';
import { renderAnnualSchedule } from './coopAnnualSchedule.js';
import { activityEditorMarkup, activityDraftPayload, duplicateActivityDraft, activityPreviewActivity } from './coopActivityDrafts.js';
import { openActivityBatch } from './coopActivityBatch.js';
import { bangkokLocal, monthRange, calendarDays, node, renderActivity, renderActivityText, statusLabels, activityDate, shiftCalendarMonth, nextActivityDate } from './coopActivityView.js';
export function mountCoopActivities({ document, container, staff = false, services = api, confirm = showConfirmModal, toast = showToast, loading = setButtonLoading, storage = staff ? roleSessionStorage : localStorage } = {}) {
  if (!container) return;
  if (container.activityController) return container.activityController;
  container.classList.add('activity-widget');
  container.innerHTML = `<div class="teacher-heading"><div><${staff ? 'h1 tabindex="-1"' : 'h2'}>ปฏิทินกิจกรรม</${staff ? 'h1' : 'h2'}><p>กิจกรรมสหกิจศึกษา · วันเวลาประเทศไทย (Asia/Bangkok)</p><p id="activityYearContext" role="status"></p></div><div class="activity-header-actions">${staff ? '<button id="activityNew" type="button" class="teacher-button teacher-button--primary"><i class="fa-solid fa-plus" aria-hidden="true"></i>สร้างกิจกรรม</button><button id="activityBatch" type="button"><i class="fa-solid fa-list" aria-hidden="true"></i>เพิ่มหลายกิจกรรม</button><button id="activityGroups" type="button" class="teacher-button"><i class="fa-solid fa-users" aria-hidden="true"></i>จัดการกลุ่มนักศึกษา</button><button id="activityAnnualPreview" type="button"><i class="fa-solid fa-eye" aria-hidden="true"></i>ดูตัวอย่างปฏิทิน</button>' : ''}</div></div>
    <form id="activityFilters" class="activity-filters"><label>ปีการศึกษา<select id="activityAcademicYear"><option value="">ปีการศึกษาล่าสุด</option></select></label><label>ค้นหากิจกรรม<input id="activitySearch" maxlength="100"></label><label>ประเภท<select id="activityCategory"><option value="">ทุกประเภท</option><option value="orientation">ปฐมนิเทศ</option><option value="training">อบรม</option><option value="presentation">นำเสนอ</option><option value="other">อื่น ๆ</option></select></label><label>สถานะ<select id="activityStatus"><option value="">ทุกสถานะ</option>${staff ? '<option value="draft">ร่าง</option>' : ''}<option value="published">เผยแพร่</option><option value="canceled">ยกเลิก</option></select></label><label>รูปแบบ<select id="activityView"><option value="annual">กำหนดการประจำปี</option><option value="month">รายเดือน</option><option value="list">รายการตามเวลา</option></select></label><label id="activityMonthLabel">เลือกเดือน (ค.ศ.)<input id="activityMonth" type="month" required></label><label id="activityFromLabel" hidden>รายการตั้งแต่<input id="activityFrom" type="date"></label><label id="activityToLabel" hidden>ถึงวันที่<input id="activityTo" type="date"></label><button class="teacher-button" type="submit">ค้นหา</button></form>
    <div class="activity-calendar-card"><nav id="activityMonthNavigation" class="activity-month-navigation" aria-label="เปลี่ยนเดือน"><strong id="activityMonthTitle" aria-live="polite"></strong><div class="activity-month-actions"><button id="activityMonthPrev" type="button" aria-label="เดือนก่อนหน้า"><i class="fa-solid fa-chevron-left" aria-hidden="true"></i></button><button id="activityMonthNext" type="button" aria-label="เดือนถัดไป"><i class="fa-solid fa-chevron-right" aria-hidden="true"></i></button><button id="activityToday" type="button">วันนี้</button></div></nav><div class="activity-legend" aria-label="คำอธิบายสถานะกิจกรรม">${(staff ? ['draft','published','canceled'] : ['published','canceled']).map(status => `<span class="activity-status" data-status="${status}">${statusLabels[status]}</span>`).join('')}</div><p id="activityMessage" role="status" aria-live="polite"></p><button id="activityRetry" type="button" hidden>ลองอีกครั้ง</button><div id="activityResults"></div><div class="activity-paging" hidden><button id="activityPrev" type="button">ก่อนหน้า</button><span id="activityPage"></span><button id="activityNext" type="button">ถัดไป</button></div></div>
    <section id="activityDetail" aria-labelledby="activityDetailHeading" hidden><h2 id="activityDetailHeading" tabindex="-1">รายละเอียดกิจกรรม</h2><button id="activityClose" type="button">ปิดรายละเอียด</button><div id="activityDetailBody"></div><div id="activityActions"></div><div id="activityHistory"></div></section>
    ${staff ? activityEditorMarkup() : ''}`;
  const form = container.querySelector('#activityForm');
  const get = id => id === 'activityForm' ? form : container.querySelector(`#${id}`) || form?.querySelector(`#${id}`);
  const tokenKey = staff ? 'staffToken' : 'token', token = storage.getItem(tokenKey);
  let active = true, busy = false, modal = false, offset = 0, total = 0, current = null, editing = null, creationKey = null, authorized = !staff, retryAction = refresh, formBaseline = null, confirmationClose = null;
  const live = () => active && !!token && storage.getItem(tokenKey) === token;
  const formDialog = staff ? workspaceUi(document).modal(container.querySelector('h1,h2')) : null;
  formDialog?.panel.classList.add('activity-widget', 'activity-form-dialog', 'activity-management-dialog');
  formDialog?.message.setAttribute('role', 'alert');
  const fields = ['title','description','category','starts_at','ends_at','location','meeting_url','internal_notes'];
  const formValues = () => ({ ...Object.fromEntries([...fields, 'reason'].map(name => [name, form.elements.namedItem(name).value])),
    academic_year: Number(form.elements.namedItem('academic_year').value) || null,
    is_all_day: form.elements.namedItem('is_all_day').checked, show_on_index: form.elements.namedItem('show_on_index').checked,
    group_ids: [...form.querySelectorAll('[name="group_id"]:checked')].map(input => input.value).sort(),
    schedule_presentation: {
      ...(form.elements.namedItem('schedule_row_order').value !== '' ? { row_order:Number(form.elements.namedItem('schedule_row_order').value) } : {}),
      ...(form.elements.namedItem('custom_columns').checked ? { column_ids:[...form.querySelectorAll('[name="presentation_column"]:checked')].map(input=>input.value).sort() } : {}),
      tone:form.elements.namedItem('schedule_tone').value, text_format:form.elements.namedItem('schedule_text_format').value
    } });
  let groupDialog = null, batchDialog = null, previewDialog = null, editorSchedule = null;
  get('activityView').value = 'annual';
  get('activityMonth').value = bangkokLocal(new Date()).slice(0,7);
  const say = message => { get('activityMessage').textContent = message; };
  function controls() {
    if (!active) return;
    const blocked = busy || modal || !live() || !authorized;
    for (const el of container.querySelectorAll('button,input,select,textarea')) el.disabled = blocked || !!formDialog?.isOpen || !!groupDialog?.isOpen || !!batchDialog?.isOpen || !!previewDialog?.isOpen;
    if (form) { for (const el of form.querySelectorAll('button,input,select,textarea')) el.disabled = blocked; get('activitySaveDraft').disabled ||= !!editing?.published_at || editing?.status === 'published'; }
    if (form) for (const id of ['activitySelectAllGroups','activityClearGroups']) get(id).disabled ||= !get('activityTargetChoices').querySelectorAll('[name="group_id"]').length;
    if (form) for (const input of form.querySelectorAll('[name="presentation_column"]')) input.disabled ||= !form.elements.namedItem('custom_columns').checked;
    if (formDialog) formDialog.busy = blocked;
    get('activityRetry').disabled = busy || modal || !!formDialog?.isOpen || !!groupDialog?.isOpen || !live();
    get('activityPrev').disabled ||= offset === 0; get('activityNext').disabled ||= offset+20 >= total;
  }
  function handle(error, retry = refresh) {
    retryAction = retry; get('activityRetry').hidden = [401,403].includes(error.status); get('activityRetry').textContent = error.status === 409 ? 'โหลดรายละเอียดล่าสุด' : 'ลองอีกครั้ง';
    if ([401,403].includes(error.status)) { authorized = false; confirmationClose?.(); confirmationClose = null; get('activityResults').replaceChildren(); closeDetail(); get('activityDetailBody').replaceChildren(); get('activityHistory').replaceChildren(); formDialog?.dispose(); groupDialog?.dispose(); batchDialog?.dispose(); previewDialog?.dispose(); form?.reset(); editing = null; creationKey = null; editorSchedule = null; }
    if (formDialog?.isOpen) formDialog.message.textContent = error.message || 'บันทึกไม่สำเร็จ ร่างที่แก้ไขยังอยู่';
    say(error.message || 'โหลดกิจกรรมไม่สำเร็จ'); toast(error.message || 'ดำเนินการไม่สำเร็จ','error');
  }
  const button = (label, action, intent) => { const el = node(document,'button',label,'teacher-button'); el.type = 'button'; if (staff && intent) el.dataset.intent = intent; el.addEventListener('click',action); return el; };
  function populateYears(select, data, emptyValue='') {
    select.replaceChildren();
    if (select.id==='activityAcademicYear') { const all=node(document,'option','ทุกปี / กิจกรรมเดิม (รายเดือนและรายการ)'); all.value=''; select.append(all); }
    if (staff || !data.years.length) { const option=node(document,'option',staff ? 'ยังไม่ระบุปีการศึกษา (Legacy)' : 'ยังไม่มีปีการศึกษาที่เผยแพร่'); option.value=emptyValue; select.append(option); }
    for (const year of data.years) { const option=node(document,'option',String(year)); option.value=String(year); select.append(option); }
    select.value=data.academic_year ? String(data.academic_year) : emptyValue;
  }
  function selectYear(year) {
    const select=get('activityAcademicYear'), value=year ? String(year) : 'legacy';
    if (![...select.options].some(option=>option.value===value)) { const option=node(document,'option',year ? value : 'ยังไม่ระบุปีการศึกษา (Legacy)'); option.value=value; select.append(option); }
    select.value=value;
  }
  function populateTargets(groups, selected=[], presentation={}) {
    const root=get('activityTargetChoices'), display=get('activityPresentationChoices'); root.replaceChildren(); display.replaceChildren();
    for (const group of groups) {
      const label=node(document,'label',undefined,'activity-checkbox'), input=node(document,'input'); input.type='checkbox'; input.name='group_id'; input.value=group.id; input.checked=selected.includes(group.id);
      label.classList.add('activity-group-card'); label.dataset.headerTone=group.header_tone;
      label.append(input,node(document,'span',group.display_name)); root.append(label);
      const displayLabel=node(document,'label',undefined,'activity-checkbox'), column=node(document,'input'); column.type='checkbox'; column.name='presentation_column'; column.value=group.id; column.checked=presentation.column_ids?.includes(group.id) || false;
      displayLabel.append(column,node(document,'span',group.display_name)); display.append(displayLabel);
    }
    if (!groups.length) root.append(node(document,'p','ยังไม่มีกลุ่มของปีนี้ กรุณาจัดการกลุ่มประจำปีก่อนเผยแพร่'));
  }
  function allDayFields(allDay, row) {
    for (const name of ['starts_at','ends_at']) {
      const input=form.elements.namedItem(name), value=row ? bangkokLocal(new Date(new Date(row[name]).getTime() - (allDay && name==='ends_at' ? 1 : 0))) : input.value;
      input.type=allDay ? 'date' : 'datetime-local'; input.value=allDay ? value.slice(0,10) : value.length===10 ? value+'T00:00' : value;
    }
  }
  function closeDetail() { current = null; get('activityDetail').hidden = true; get('activityActions').replaceChildren(); }
  async function refresh() {
    if (busy || modal || formDialog?.isOpen || groupDialog?.isOpen || batchDialog?.isOpen || previewDialog?.isOpen || !live() || !authorized) return false;
    busy = true; controls(); closeDetail(); get('activityRetry').hidden = true; get('activityResults').replaceChildren(); get('activityResults').setAttribute('aria-busy','true'); say('กำลังโหลดกิจกรรม...');
    const monthly = get('activityView').value === 'month';
    get('activityMonth').required = monthly;
    get('activityMonthLabel').hidden = !monthly; get('activityMonthNavigation').hidden = !monthly; for (const id of ['activityFromLabel','activityToLabel']) get(id).hidden = monthly || get('activityView').value === 'annual';
    try {
      if (get('activityView').value === 'annual') {
        const query = { search: get('activitySearch').value.trim(), category: get('activityCategory').value, status: get('activityStatus').value };
        if (get('activityAcademicYear').value) query.academic_year = get('activityAcademicYear').value;
        const data = await services.getActivitySchedule(query,staff); if (!live()) return false;
        populateYears(get('activityAcademicYear'),data,staff ? 'legacy' : '');
        get('activityYearContext').textContent = `${data.academic_year ? 'ปีการศึกษา '+data.academic_year : 'กิจกรรมเดิม / ยังไม่ระบุปี'} · ${data.groups.map(group=>group.display_name).join(' / ') || 'ยังไม่มีกลุ่มนักศึกษา'}`;
        renderAnnualSchedule(get('activityResults'),data,id => detail(id)); total=data.activities.length;
        container.querySelector('.activity-paging').hidden=true; say(`พบ ${total} กิจกรรม`); return true;
      }
      get('activityYearContext').textContent = get('activityAcademicYear').value && get('activityAcademicYear').value !== 'legacy' ? `ปีการศึกษา ${get('activityAcademicYear').value} · ดูกลุ่มนักศึกษาในกำหนดการประจำปี` : 'ทุกปี / กิจกรรมเดิม · ดูกลุ่มนักศึกษาในกำหนดการประจำปี';
      if (monthly) { if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(get('activityMonth').value)) throw Error('กรุณาเลือกเดือนที่ถูกต้อง'); get('activityMonthTitle').textContent = new Intl.DateTimeFormat('th-TH', { month: 'long', year: 'numeric', timeZone: 'Asia/Bangkok' }).format(new Date(get('activityMonth').value + '-01T00:00+07:00')); }
      const query = { search: get('activitySearch').value.trim(), category: get('activityCategory').value, status: get('activityStatus').value };
      if (get('activityAcademicYear').value) query.academic_year=get('activityAcademicYear').value;
      if (monthly) Object.assign(query,monthRange(get('activityMonth').value));
      else { if (get('activityFrom').value) query.from = `${get('activityFrom').value}T00:00+07:00`; if (get('activityTo').value) { const next = new Date(`${get('activityTo').value}T00:00:00Z`); next.setUTCDate(next.getUTCDate()+1); query.to = `${next.toISOString().slice(0,10)}T00:00+07:00`; } }
      let result = await services.listActivities({ ...query, limit: monthly ? 200 : 20, offset: monthly ? 0 : offset },staff);
      if (!live()) return;
      if (!monthly && offset && !result.activities.length) { offset = Math.max(0, Math.floor((result.total-1)/20)*20); result = await services.listActivities({ ...query,limit:20,offset },staff); }
      const rows = [...result.activities]; total = result.total;
      if (monthly) { while (rows.length < total) { const page = await services.listActivities({ ...query,limit:200,offset:rows.length },staff); if (!live()) return; if (!page.activities.length) throw Error('ข้อมูลปฏิทินเปลี่ยนระหว่างโหลด กรุณารีเฟรช'); rows.push(...page.activities); } }
      if (!live()) return;
      const root = get('activityResults');
      if (monthly) {
        const grid = node(document,'div',undefined,'activity-grid');
        grid.tabIndex = 0; grid.setAttribute('role', 'region'); grid.setAttribute('aria-label', 'ปฏิทินกิจกรรมรายเดือน เลื่อนแนวนอนเพื่อดูวันทั้งหมด');
        for (const [index,label] of ['อา.','จ.','อ.','พ.','พฤ.','ศ.','ส.'].entries()) grid.append(node(document,'div',label,`activity-weekday${index === 0 || index === 6 ? ' is-weekend' : ''}`));
        const today = bangkokLocal(new Date()).slice(0,10);
        const start = new Date(`${get('activityMonth').value}-01T00:00:00Z`).getUTCDay(); for (let i=0;i<start;i++) grid.append(node(document,'div',undefined,'activity-day activity-blank'));
        for (const day of calendarDays(get('activityMonth').value,rows)) { const weekday = new Date(`${day.date}T00:00:00Z`).getUTCDay(), cell = node(document,'div',undefined,`activity-day${weekday === 0 || weekday === 6 ? ' is-weekend' : ''}${day.activities.length ? ' has-events' : ''}${day.date === today ? ' is-today' : ''}`), date = node(document,'span',String(day.day),'activity-day-number'); if (day.date === today) date.setAttribute('aria-current','date'); cell.append(date); for (const row of day.activities) { const label = `${row.is_all_day ? 'เต็มวัน' : bangkokLocal(row.starts_at).slice(11,16)} · ${row.title} · ${statusLabels[row.status]}`, el = button(label,() => detail(row.id)); el.title = `${activityDate(row.starts_at)} · ${label}`; el.setAttribute('aria-label',`${day.date} ${el.title}`); el.className = `activity-event activity-${row.status}`; cell.append(el); } grid.append(cell); }
        root.append(grid);
      } else for (const row of rows) { const card = node(document,'article',undefined,'activity-card'); renderActivity(card,row); card.append(button('รายละเอียด',() => detail(row.id))); root.append(card); }
      if (!rows.length) root.append(node(document,'p','ไม่มีกิจกรรมในช่วงเวลาหรือเงื่อนไขที่เลือก ลองเปลี่ยนเดือนหรือตัวกรอง','activity-empty'));
      container.querySelector('.activity-paging').hidden = monthly || total <= 20; get('activityPage').textContent = `หน้า ${offset/20+1} · ${total} กิจกรรม`;
      say(rows.length ? `พบ ${total} กิจกรรม` : 'ยังไม่มีกิจกรรมตรงกับตัวกรอง');
      return true;
    } catch (error) { if (live()) handle(error); return false; }
    finally { get('activityResults')?.removeAttribute('aria-busy'); busy = false; controls(); }
  }
  async function detail(id) {
    if (busy || modal || formDialog?.isOpen || groupDialog?.isOpen || !live() || !authorized) return; busy = true; closeDetail(); controls(); get('activityRetry').hidden = true; say('กำลังโหลดรายละเอียด...');
    try {
      const data = await services.getActivity(id,staff); if (!live()) return; current = data.activity;
      const root = get('activityDetailBody'); root.replaceChildren(); renderActivity(root,current); get('activityHistory').replaceChildren();
      if (staff) {
        root.append(node(document,'h3','บันทึกภายในเจ้าหน้าที่'),node(document,'p',current.internal_notes || '-'));
        if (current.status !== 'canceled') get('activityActions').append(button('แก้ไข',() => openForm(current)),button('ยกเลิกกิจกรรม',askCancel,'danger'));
        get('activityActions').append(button('คัดลอกกิจกรรม',() => openForm(current,true)),button('ดูประวัติ',() => { get('activityHistory').tabIndex=-1; get('activityHistory').focus(); }));
        get('activityHistory').append(node(document,'h3','ประวัติการแก้ไข'));
        for (const event of data.history) { const section = node(document,'details'), summary = node(document,'summary',`ฉบับ ${event.version} · ${event.admin_id ? 'Super Admin · ' : ''}${event.actor_name} · ${{ created: 'สร้างกิจกรรม', updated: 'แก้ไขกิจกรรม', canceled: 'ยกเลิกกิจกรรม' }[event.action] || event.action} · ${activityDate(event.created_at)}`); section.append(summary,node(document,'p',`เหตุผล: ${event.reason || '-'}`)); renderActivity(section,event.snapshot); section.append(node(document,'p',`บันทึกภายใน: ${event.snapshot.internal_notes || '-'}`)); get('activityHistory').append(section); }
      }
      get('activityDetail').hidden = false; get('activityDetailHeading').focus(); say('โหลดรายละเอียดแล้ว');
    } catch(error) { if (live()) handle(error,() => detail(id)); }
    finally { busy = false; controls(); }
  }
  async function openForm(row = null, copying = false) {
    if (!staff || busy || modal || formDialog.isOpen || groupDialog?.isOpen || batchDialog?.isOpen || previewDialog?.isOpen || !live() || !authorized || row?.status === 'canceled' && !copying) return;
    let data; busy=true; controls();
    try { const year=row ? row.academic_year || 'legacy' : get('activityAcademicYear').value; data=await services.getActivitySchedule(year ? {academic_year:year} : {},true); if (!live()) return; }
    catch(error) { if (live()) handle(error); return; }
    finally { busy=false; controls(); }
    editorSchedule = data;
    const copied = copying ? duplicateActivityDraft(row) : null;
    if (copying) row = { ...copied, groups:data.groups.filter(group=>copied.group_ids.includes(group.id)), starts_at:copied.starts_at+(copied.is_all_day ? 'T00:00' : '')+'+07:00', ends_at:(copied.is_all_day ? nextActivityDate(copied.ends_at)+'T00:00' : copied.ends_at)+'+07:00' };
    editing = copying ? null : row; creationKey = editing ? null : crypto.randomUUID(); form.reset();
    get('activityAdvanced').open = false; get('activityUnsavedPreview').hidden = true;
    for (const name of fields) form.elements.namedItem(name).value = row ? (name.endsWith('_at') ? bangkokLocal(row[name]) : row[name] || '') : (name === 'category' ? 'orientation' : '');
    get('activityReasonLabel').hidden = !editing; form.elements.namedItem('reason').required = !!editing;
    const published = !!row?.published_at || row?.status === 'published';
    get('activitySaveDraft').hidden = published;
    get('activityPublish').textContent = published ? 'บันทึกการแก้ไข' : 'เผยแพร่กิจกรรม';
    get('activityPublish').dataset.defaultLabel = get('activityPublish').textContent;
    populateYears(form.elements.namedItem('academic_year'),{...data, academic_year:row ? row.academic_year : data.academic_year});
    const presentation=row?.schedule_presentation || {};
    form.elements.namedItem('schedule_row_order').value=presentation.row_order ?? '';
    form.elements.namedItem('schedule_tone').value=presentation.tone || 'neutral';
    form.elements.namedItem('schedule_text_format').value=presentation.text_format || 'plain';
    form.elements.namedItem('custom_columns').checked=Array.isArray(presentation.column_ids);
    populateTargets(data.groups,(row?.groups || []).map(group=>group.id),presentation);
    form.elements.namedItem('is_all_day').checked=!!row?.is_all_day;
    form.elements.namedItem('show_on_index').checked=!!row?.show_on_index;
    allDayFields(!!row?.is_all_day,row);
    formBaseline = JSON.stringify(formValues());
    formDialog.open(copying ? 'คัดลอกกิจกรรม — ยังไม่บันทึก' : row ? 'แก้ไขกิจกรรม' : 'สร้างกิจกรรม', document.activeElement, () => {
      form.hidden = true; container.append(form); form.reset(); editing = null; creationKey = null; formBaseline = null; editorSchedule = null; controls();
    });
    if (copying) formDialog.message.textContent = 'สำเนายังไม่บันทึกและปิด Public Index · หากชื่อและช่วงวันซ้ำกับต้นฉบับ ต้องแก้ไขก่อนบันทึกตามกฎป้องกันกิจกรรมซ้ำ';
    formDialog.body.append(form); form.hidden = false; syncEditor(); controls(); form.elements.namedItem('title').focus();
  }
  function syncEditor() {
    const values = formValues(), preview = get('activityDescriptionPreview'); preview.replaceChildren();
    renderActivityText(preview,values.description,values.schedule_presentation.text_format);
    get('activitySelectedGroups').textContent = `เลือกแล้ว ${values.group_ids.length} กลุ่ม`;
    get('activityUnsavedPreview').hidden = true;
  }
  function previewForm() {
    if (!live() || !authorized || busy || modal || !formDialog.isOpen) return;
    if (!editorSchedule) { formDialog.message.textContent = 'กรุณาโหลดกลุ่มและกำหนดการของปีนี้ให้สำเร็จก่อนดูตัวอย่าง'; return; }
    const result = activityDraftPayload(formValues(),creationKey || editing.id,editorSchedule.groups);
    formDialog.message.textContent = result.errors.join(' · '); if (!result.payload) return;
    const row = activityPreviewActivity({ ...result.payload,id:editing?.id || creationKey,groups:editorSchedule.groups.filter(group=>result.payload.group_ids.includes(group.id)) });
    const root = get('activityUnsavedPreview');
    renderAnnualSchedule(root,{academic_year:row.academic_year,groups:editorSchedule.groups,activities:[...editorSchedule.activities.filter(activity=>activity.id!==editing?.id).map(activityPreviewActivity),row]});
    root.prepend(node(document,'p','ตัวอย่างภายในก่อนบันทึก รวมฉบับร่าง · ไม่เผยแพร่และไม่แสดงบันทึกภายใน'));
    root.hidden = false; root.tabIndex = -1; root.focus();
  }
  async function previewAnnual() {
    if (!staff || !canLeave() || !live() || !authorized) return;
    busy = true; controls();
    try {
      const year = get('activityAcademicYear').value, data = await services.getActivitySchedule(year ? {academic_year:year} : {},true); if (!live()) return;
      previewDialog ||= workspaceUi(document).modal(container.querySelector('h1,h2'));
      previewDialog.panel.classList.add('activity-widget','activity-management-dialog');
      previewDialog.open('ดูตัวอย่างปฏิทิน',document.activeElement,controls);
      previewDialog.message.textContent = 'ตัวอย่างภายในแบบอ่านอย่างเดียว รวมร่าง ไม่เผยแพร่หรือเปลี่ยนข้อมูล';
      const root = node(document,'div'); previewDialog.body.append(root); renderAnnualSchedule(root,{...data,activities:data.activities.map(activityPreviewActivity)});
    } catch(error) { if (live()) handle(error); }
    finally { busy = false; controls(); }
  }
  async function openBatch() {
    if (!staff || !canLeave() || !live() || !authorized) return;
    batchDialog ||= workspaceUi(document).modal(container.querySelector('h1,h2'));
    busy = true; controls();
    try { await openActivityBatch({ document,dialog:batchDialog,anchor:document.activeElement,academicYear:get('activityAcademicYear').value,
      services,isLive:()=>live() && authorized,onUnauthorized:error=>{ if (live()) handle(error); },
      confirm:options=>{ confirmationClose = confirm({...options,onClose:()=>{ confirmationClose=null; options.onClose?.(); }}); return confirmationClose; },
      onClosed:()=>{ controls(); if (live()) queueMicrotask(()=>refresh()); } }); }
    finally { busy = false; controls(); }
  }
  function saveForm(status, trigger) {
    if (!staff || busy || modal || !formDialog.isOpen || !live() || !authorized) return;
    if (!form.reportValidity()) return;
    const values = formValues();
    const starts_at=values.starts_at+(values.is_all_day ? 'T00:00' : '')+'+07:00';
    const ends_at=(values.is_all_day ? nextActivityDate(values.ends_at)+'T00:00' : values.ends_at)+'+07:00';
    const start = new Date(starts_at), end = new Date(ends_at);
    let error = '';
    if (!values.title.trim()) error = 'กรุณาระบุชื่อกิจกรรม';
    else if (!Number.isFinite(+start) || !Number.isFinite(+end) || end <= start) error = 'เวลาสิ้นสุดต้องหลังเวลาเริ่ม และวันเวลาต้องถูกต้อง';
    else if (editing && !values.reason.trim()) error = 'กรุณาระบุเหตุผลแก้ไข';
    else if (status === 'draft' && (editing?.published_at || editing?.status === 'published')) error = 'กิจกรรมเผยแพร่แล้ว ไม่สามารถย้อนเป็นฉบับร่าง';
    else if (status === 'published' && (!values.academic_year || !values.group_ids.length) && !(editing?.published_at && !editing.academic_year && !values.academic_year)) error='กรุณาเลือกปีการศึกษาและอย่างน้อยหนึ่งกลุ่มก่อนเผยแพร่';
    else if (values.show_on_index && !values.academic_year) error='กรุณาเลือกปีการศึกษาก่อนเผยแพร่บน Index';
    else if (values.schedule_presentation.column_ids && (!values.academic_year || !values.schedule_presentation.column_ids.length)) error='กรุณาเลือกปีการศึกษาและคอลัมน์แสดงผล หรือปิดการกำหนดคอลัมน์แยก';
    if (!error && values.meeting_url.trim()) {
      try { const link = new URL(values.meeting_url.trim()); if (link.protocol !== 'https:' || link.username || link.password) error = 'ลิงก์ประชุมต้องใช้ https และไม่มีรหัสผ่านใน URL'; }
      catch { error = 'ลิงก์ประชุมไม่ถูกต้อง'; }
    }
    formDialog.message.textContent = error;
    if (error) return;
    const { reason, ...body } = values;
    body.title = body.title.trim(); body.status = status; body.starts_at=starts_at; body.ends_at=ends_at;
    if (editing) Object.assign(body, { version: editing.version, reason: reason.trim() }); else body.creation_key = creationKey;
    ask('save', status === 'draft' ? 'ยืนยันบันทึกฉบับร่าง' : editing?.published_at ? 'ยืนยันแก้ไขกิจกรรมที่เผยแพร่' : 'ยืนยันเผยแพร่กิจกรรม', body, trigger);
  }
  function ask(operation, title, body, trigger) {
    if (!staff || busy || modal || !live() || !authorized) return;
    const record = operation === 'cancel' ? current : editing;
    if (operation === 'cancel' && (!record || record.status === 'canceled')) return;
    let saved = null; modal = true; controls();
    confirmationClose = confirm({ variant: operation === 'cancel' ? 'danger' : 'primary', title,
      message: operation === 'cancel' ? 'กิจกรรมจะยังอยู่ในประวัติ และนักศึกษาจะเห็นสถานะยกเลิกหากเคยเผยแพร่' : 'ตรวจสอบข้อมูลก่อนยืนยัน ระบบจะเก็บประวัติการดำเนินการ',
      reasonLabel: operation === 'cancel' ? 'เหตุผลยกเลิก (บันทึกภายใน)' : '', parentModal: formDialog.isOpen ? formDialog.parent : undefined,
      returnFocus: () => saved ? get('activityDetailHeading') : trigger, fallbackFocus: container.querySelector('h1,h2'),
      onClose: () => {
        confirmationClose = null; modal = false; controls();
        if (saved && live()) queueMicrotask(async () => {
          if (!live()) return;
          formDialog.dirty = false; formDialog.close();
          get('activityView').value = 'annual'; selectYear(saved.academic_year); get('activityMonth').value = bangkokLocal(saved.starts_at).slice(0,7);
          for (const id of ['activitySearch','activityCategory','activityStatus']) get(id).value = '';
          offset = 0;
          const refreshed = await refresh();
          if (!live()) return;
          await detail(saved.id);
          toast(refreshed ? 'บันทึกแล้ว แสดงปีการศึกษาของกิจกรรมล่าสุด' : 'บันทึกแล้ว แต่โหลดปฏิทินไม่สำเร็จ กรุณาลองอีกครั้ง', refreshed ? 'success' : 'warning');
        });
      },
      onConfirm: async reason => {
        if (!live() || !authorized) throw Error('กรุณาเข้าสู่ระบบใหม่');
        busy = true; loading(trigger, true, 'กำลังบันทึก...'); controls();
        try {
          const result = operation === 'cancel' ? await services.cancelActivity(record.id, { version: record.version, reason })
            : record ? await services.editActivity(record.id, body) : await services.createActivity(body);
          if (live()) saved = result.activity;
        } catch(error) {
          if (!live()) return;
          handle(error, record ? () => detail(record.id) : refresh);
          if (!authorized) return;
          if (error.status === 409) say(`${error.message} · ปิดแบบฟอร์มก่อนโหลดรายละเอียดล่าสุด ร่างยังไม่ถูกเขียนทับ`);
          throw error;
        } finally { busy = false; loading(trigger, false); controls(); }
      }
    });
  }
  function askCancel(event) { ask('cancel','ยืนยันยกเลิกกิจกรรม', null, event.currentTarget); }
  function openGroups() {
    if (!staff || !canLeave() || !live() || !authorized) return;
    groupDialog ||= workspaceUi(document).modal(container.querySelector('h1,h2'));
    groupDialog.panel.classList.add('activity-widget','activity-form-dialog'); groupDialog.message.setAttribute('role','alert');
    groupDialog.open('จัดการกลุ่มนักศึกษาประจำปี',get('activityGroups'),controls);
    const editor=node(document,'form',undefined,'activity-form'), records=node(document,'section');
    editor.innerHTML='<label>ปีการศึกษา (พ.ศ.)<input name="academic_year" type="number" min="1" max="9999" required></label><label>ปีที่เข้าศึกษา (พ.ศ.)<input name="cohort_year" type="number" min="1" max="9999" required></label><label>ชั้นปี<input name="year_level" type="number" min="1" required></label><label>ชื่อหัวคอลัมน์กลุ่ม<input name="display_name" maxlength="200" required></label><label>สีหัวคอลัมน์<select name="header_tone"><option value="neutral">สีพื้นมาตรฐาน</option><option value="yellow">สีเหลือง</option><option value="blue">สีฟ้า</option></select></label><label>ลำดับแสดง<input name="display_order" type="number" min="0" value="0" required></label><div class="activity-form-actions"><button type="button" class="teacher-button teacher-button--neutral">ย้อนกลับ</button><button type="submit" class="teacher-button teacher-button--primary">บันทึกกลุ่ม</button></div>';
    const values=()=>Object.fromEntries(['academic_year','cohort_year','year_level','display_name','display_order','header_tone'].map(name=>[name,['display_name','header_tone'].includes(name) ? editor.elements.namedItem(name).value.trim() : Number(editor.elements.namedItem(name).value)]));
    editor.elements.namedItem('academic_year').value=Number(get('activityAcademicYear').value) || '';
    let record=null, baseline=JSON.stringify(values());
    const dirty=()=>groupDialog.dirty=JSON.stringify(values())!==baseline;
    function lock(value) { groupDialog.busy=value; for (const input of editor.querySelectorAll('input,select,button')) input.disabled=value; editor.elements.namedItem('academic_year').disabled=value || !!record; controls(); }
    async function loadGroups() {
      const year=Number(editor.elements.namedItem('academic_year').value); records.replaceChildren(); if (!year) return;
      busy=true; lock(true);
      try {
        const data=await services.getActivitySchedule({academic_year:year},true); if (!live()) return;
        records.append(node(document,'h3',`กลุ่มปีการศึกษา ${year}`));
        if (!data.groups.length) records.append(node(document,'p','ยังไม่มีกลุ่ม สามารถเพิ่มด้วยฟอร์มด้านบน'));
        for (const group of data.groups) records.append(button(`แก้ไข ${group.display_name}`,() => {
          if (busy || modal || !live()) return;
          if (groupDialog.dirty) { toast('กรุณาบันทึกหรือย้อนกลับก่อนเลือกกลุ่มอื่น','warning'); return; }
          record=group; for (const name of Object.keys(values())) editor.elements.namedItem(name).value=group[name];
          baseline=JSON.stringify(values()); groupDialog.dirty=false; lock(false); editor.elements.namedItem('display_name').focus();
        }));
      } catch(error) { if (live()) { if ([401,403].includes(error.status)) { handle(error); return; } groupDialog.message.textContent=error.message || 'โหลดกลุ่มไม่สำเร็จ'; records.append(button('ลองโหลดกลุ่มอีกครั้ง',loadGroups)); } }
      finally { busy=false; if (live()) lock(false); }
    }
    editor.querySelector('[type="button"]').addEventListener('click',()=>groupDialog.close());
    editor.addEventListener('input',dirty); editor.addEventListener('change',dirty);
    editor.elements.namedItem('academic_year').addEventListener('change',loadGroups);
    editor.elements.namedItem('year_level').addEventListener('change',event=>{
      if (!record) editor.elements.namedItem('header_tone').value=Number(event.target.value)===4 ? 'yellow' : Number(event.target.value)===3 ? 'blue' : 'neutral';
      dirty();
    });
    editor.addEventListener('submit',event => {
      event.preventDefault(); if (busy || modal || !live() || !authorized || !editor.reportValidity()) return;
      const payload=values(), selected=record; if (selected) payload.version=selected.version;
      let saved=null; modal=true; lock(true);
      confirmationClose=confirm({ variant:'primary', title:selected ? 'ยืนยันแก้ไขกลุ่มนักศึกษา' : 'ยืนยันเพิ่มกลุ่มนักศึกษา', message:'ชื่อกลุ่มในประวัติกิจกรรมเดิมจะไม่ถูกแก้ไขย้อนหลัง', parentModal:groupDialog.parent,
        onConfirm:async()=>{
          if (!live() || !authorized) return;
          busy=true;
          try { const result=await services.saveActivityGroup(selected?.id,payload); if (live()) saved=result.group; }
          catch(error) { if (!live()) return; handle(error); if (!authorized) return; groupDialog.message.textContent=error.message; throw error; }
          finally { busy=false; if (live()) lock(true); }
        },
        onClose:()=>{
          confirmationClose=null; modal=false; if (live()) lock(false);
          if (saved && live()) queueMicrotask(async()=>{ groupDialog.dirty=false; groupDialog.close(); selectYear(saved.academic_year); get('activityView').value='annual'; await refresh(); if (live()) toast('บันทึกกลุ่มแล้ว','success'); });
        }
      });
    });
    groupDialog.body.append(editor,records); controls(); loadGroups();
  }
  for (const [id, step] of [['activityMonthPrev', -1], ['activityMonthNext', 1]]) get(id).addEventListener('click', () => { if (busy || modal || !live() || !authorized) return; if (!get('activityMonth').value) { say('กรุณาเลือกเดือนที่ถูกต้อง'); return; } get('activityMonth').value = shiftCalendarMonth(get('activityMonth').value, step); offset = 0; refresh(); });
  get('activityToday').addEventListener('click',() => { if (busy || modal || !live() || !authorized) return; get('activityMonth').value = bangkokLocal(new Date()).slice(0,7); offset = 0; refresh(); });
  get('activityRetry').addEventListener('click',() => retryAction()); get('activityFilters').addEventListener('submit',event => { event.preventDefault(); offset = 0; refresh(); });
  for (const id of ['activityView','activityMonth','activityAcademicYear']) get(id).addEventListener('change',() => { offset=0; refresh(); });
  get('activityPrev').addEventListener('click',() => { offset -= 20; refresh(); }); get('activityNext').addEventListener('click',() => { offset += 20; refresh(); }); get('activityClose').addEventListener('click',closeDetail);
  if (staff) {
    get('activityNew').addEventListener('click',() => openForm());
    get('activityBatch').addEventListener('click',openBatch);
    get('activityAnnualPreview').addEventListener('click',previewAnnual);
    get('activityFormPreview').addEventListener('click',previewForm);
    get('activityDiscard').addEventListener('click',() => formDialog.close());
    get('activitySaveDraft').addEventListener('click',event => saveForm('draft', event.currentTarget));
    for (const [id,checked] of [['activitySelectAllGroups',true],['activityClearGroups',false]]) get(id).addEventListener('click',() => { for (const input of form.querySelectorAll('[name="group_id"]')) input.checked=checked; syncEditor(); formDialog.dirty=JSON.stringify(formValues())!==formBaseline; });
    form.elements.namedItem('custom_columns').addEventListener('change',controls);
    get('activityDescriptionTools').addEventListener('click',event=>{
      const mark=event.target.closest('[data-mark]')?.dataset.mark;
      if (!mark || busy || modal || !live() || !authorized) return;
      const pair={bold:['**','**'],italic:['*','*'],important:['[[red]]','[[/red]]']}[mark]; if (!pair) return;
      const textarea=form.elements.namedItem('description'), start=textarea.selectionStart, end=textarea.selectionEnd;
      textarea.setRangeText(pair[0]+(textarea.value.slice(start,end) || 'ข้อความ')+pair[1],start,end,'select');
      form.elements.namedItem('schedule_text_format').value='marks'; syncEditor(); formDialog.dirty=JSON.stringify(formValues())!==formBaseline; textarea.focus();
    });
    form.elements.namedItem('is_all_day').addEventListener('change',event=>allDayFields(event.target.checked));
    form.elements.namedItem('academic_year').addEventListener('change',async event => {
      if (busy || modal || !live()) return;
      busy=true; controls();
      try { const data=await services.getActivitySchedule({academic_year:event.target.value || 'legacy'},true); if (live()) { editorSchedule=data; populateTargets(data.groups); syncEditor(); } }
      catch(error) { if (live()) { editorSchedule=null; populateTargets([]); handle(error); } }
      finally { busy=false; if (live()) formDialog.dirty=JSON.stringify(formValues())!==formBaseline; controls(); }
    });
    get('activityGroups').addEventListener('click',openGroups);
    form.addEventListener('input',() => { syncEditor(); formDialog.dirty = JSON.stringify(formValues()) !== formBaseline; });
    form.addEventListener('change',() => { syncEditor(); formDialog.dirty = JSON.stringify(formValues()) !== formBaseline; });
    form.addEventListener('submit',event => { event.preventDefault(); saveForm('published', event.submitter || get('activityPublish')); });
  }
  const canLeave = () => !busy && !modal && !formDialog?.isOpen && !groupDialog?.isOpen && !batchDialog?.isOpen && !previewDialog?.isOpen;
  const staffPanel = staff ? document.getElementById('activities') : null;
  if (staffPanel) staffPanel.staffCanLeave = canLeave;
  function sessionChanged() { if (!live()) dispose(); }
  function beforeUnload(event) { if (formDialog?.isOpen && formDialog.dirty || groupDialog?.isOpen && groupDialog.dirty || batchDialog?.isOpen && (batchDialog.dirty || batchDialog.busy) || busy && staff) { event.preventDefault(); event.returnValue = ''; } }
  function viewChanged(event) { if (event.detail?.view === 'activities' && canLeave()) refresh(); }
  function dispose() {
    if (!active) return;
    active = false; confirmationClose?.(); formDialog?.dispose(); groupDialog?.dispose(); batchDialog?.dispose(); previewDialog?.dispose(); form?.reset(); editorSchedule=null; container.replaceChildren();
    document.defaultView?.removeEventListener('storage',sessionChanged); document.defaultView?.removeEventListener('beforeunload',beforeUnload);
    document.removeEventListener('staff:viewchange',viewChanged); if (staffPanel?.staffCanLeave === canLeave) delete staffPanel.staffCanLeave;
    delete container.activityController;
  }
  document.defaultView?.addEventListener('storage',sessionChanged); document.defaultView?.addEventListener('beforeunload',beforeUnload);
  if (staff) document.addEventListener('staff:viewchange',viewChanged);
  async function initialize() {
    if (!live()) { say('กรุณาเข้าสู่ระบบเพื่อดูปฏิทิน'); return false; }
    if (staff) {
      busy = true; controls();
      try {
        const response = await (services.getCurrentStaff || getCurrentStaff)(); if (!live()) return false;
        if (response.data?.is_active !== true) throw Object.assign(new Error('ไม่มีสิทธิ์จัดการกิจกรรม'), { status: 403 });
        authorized = true;
      } catch(error) { if (live()) handle(error, initialize); return false; }
      finally { busy = false; controls(); }
    }
    return refresh();
  }
  controls(); const ready = initialize();
  return container.activityController = { ready,refresh,detail,openForm,canLeave,dispose };
}
if (typeof document !== 'undefined' && document.body.dataset.workflowRole === 'department_staff') {
  mountCoopActivities({ document,container: document.getElementById('activityCalendar'),staff:true });
  // The complete Staff workspace owns navigation; keep legacy pages compatible.
  if (!document.body.hasAttribute('data-staff-workspace')) {
  function navigate() { const calendar = location.hash === '#activities', account = location.hash === '#own-account'; document.getElementById('documents').hidden = calendar || account; document.getElementById('activities').hidden = !calendar; for (const link of document.querySelectorAll('.sidebar-menu a')) { const selected = link.hash === (account ? '#own-account' : calendar ? '#activities' : '#documents'); link.classList.toggle('active',selected); if (selected) link.setAttribute('aria-current','page'); else link.removeAttribute('aria-current'); } }
  window.addEventListener('hashchange',navigate); navigate();
  }
}
