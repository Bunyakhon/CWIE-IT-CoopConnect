import { node, parseActivityDay } from './coopActivityView.js';
import { renderAnnualSchedule } from './coopAnnualSchedule.js';
import { activityDraftPayload, submitActivityDraftRows, activityPreviewActivity } from './coopActivityDrafts.js';
import { mountActivityDateRange } from './coopActivityDatePicker.js';

export async function openActivityBatch({ document, dialog, anchor, academicYear, services, isLive, onUnauthorized, onClosed, confirm }) {
  const rows = [], controls = [], list = node(document,'div',undefined,'activity-batch-rows');
  const preview = node(document,'section',undefined,'activity-unsaved-preview'), summary = node(document,'p'); summary.setAttribute('role','status'); preview.hidden = true;
  dialog.open('เพิ่มหลายกิจกรรม',anchor,()=>{rows.forEach(row=>row.datePicker?.dispose());onClosed?.();}); dialog.panel.classList.add('activity-widget','activity-management-dialog','activity-batch-dialog');
  dialog.busy = true; dialog.message.textContent = 'กำลังโหลดปีและกลุ่มนักศึกษา…';
  let data, running = false, confirming = false;
  try { if (academicYear && academicYear !== 'legacy') await services.ensureActivityGroups(Number(academicYear)); data = await services.getActivitySchedule(academicYear ? { academic_year: academicYear } : {},true); if (!isLive()) return; }
  catch(error) { if ([401,403].includes(error.status)) onUnauthorized(error); else dialog.message.textContent = error.message || 'โหลดกลุ่มไม่สำเร็จ ปิดหน้าต่างแล้วลองอีกครั้ง'; return; }
  finally { dialog.busy = false; }
  const yearLabel = node(document,'label','ปีการศึกษา'), year = node(document,'select'); year.setAttribute('aria-label','ปีการศึกษาสำหรับเพิ่มหลายกิจกรรม');
  for (const value of data.years) { const option = node(document,'option',String(value)); option.value = value; year.append(option); }
  year.value = data.academic_year || ''; yearLabel.append(year); controls.push(year);
  dialog.message.textContent = 'บันทึกทีละรายการ ไม่ใช่ธุรกรรมเดียวกัน · ทุกแถวเป็นร่างและปิด Public Index · แถวที่ส่งแล้วล็อกข้อมูลเพื่อ Retry ด้วย key เดิม';
  dialog.body.append(yearLabel,list,summary,preview);
  function state() {
    for (const control of controls) control.disabled = running || confirming || !isLive();
    year.disabled ||= rows.some(row => row.attempt);
    dialog.busy = running || confirming; dialog.dirty = rows.some(row => row.status !== 'saved');
    for (const row of rows) {
      for (const control of row.inputs) control.disabled = running || confirming || !isLive() || !!row.attempt;
      row.datePicker.refresh();
      row.copy.disabled = running || confirming || !isLive(); row.remove.disabled ||= !!row.attempt;
      row.errorNode.textContent = `${row.status === 'saved' ? 'บันทึกแล้ว' : row.status === 'saving' ? 'กำลังบันทึก…' : row.status === 'failed' ? 'บันทึกไม่สำเร็จ' : 'ยังไม่บันทึก'}${row.error ? ': '+row.error : ''}`;
    }
  }
  function addRow(copy) {
    const item = { key: crypto.randomUUID(), status: 'pending', inputs: [], fields: {}, section: node(document,'fieldset',undefined,'activity-batch-row') };
    const legend = node(document,'legend'), grid = node(document,'div',undefined,'activity-editor-grid'); item.section.append(legend,grid);
    const fields = [['starts_at','วันที่เริ่มต้น (วัน/เดือน/ปี พ.ศ.)','text'],['ends_at','วันที่สิ้นสุด (พ.ศ. รวมวันนี้)','text'],['title','ชื่อกิจกรรม','textarea']];
    for (const [name,label,type] of fields) {
      const wrapper = node(document,'label',label), control = node(document,type === 'select' || type === 'textarea' ? type : 'input');
      if (type !== 'select' && type !== 'textarea') control.type = type;
      if (name === 'title') control.maxLength = 200;
      if (name.endsWith('_at')) { control.placeholder='9/9/2569'; control.inputMode='numeric'; control.maxLength=10; }
      control.value = copy?.[name] ?? '';
      item.fields[name] = control; item.inputs.push(control); wrapper.append(control); grid.append(wrapper);
    }
    const targets = node(document,'fieldset'), targetLegend = node(document,'legend','กลุ่มเป้าหมาย'); targets.append(targetLegend);
    item.targets = data.groups.map(group => { const label = node(document,'label',undefined,'activity-checkbox activity-group-card'), checkbox = node(document,'input'); checkbox.type = 'checkbox'; checkbox.value = group.id; checkbox.checked = !!copy?.group_ids?.includes(group.id); label.dataset.headerTone = group.header_tone; label.append(checkbox,node(document,'span',group.display_name)); targets.append(label); item.inputs.push(checkbox); return checkbox; });
    if (!data.groups.length) targets.append(node(document,'p','ยังไม่มีกลุ่มในปีนี้ กรุณาเลือกปีการศึกษาเพื่อโหลดกลุ่มอัตโนมัติอีกครั้ง'));
    item.section.append(targets); item.errorNode = node(document,'p'); item.errorNode.setAttribute('role','status'); item.section.append(item.errorNode);
    const both=node(document,'button','เลือกทุกกลุ่ม','cwie-action cwie-action--neutral'); both.type='button'; both.addEventListener('click',()=>{ if (running || confirming || item.attempt) return; item.targets.forEach(input=>{input.checked=true;});item.payload=null;item.error='';preview.hidden=true;summary.textContent='มีข้อมูลแก้ไข กรุณาตรวจสอบก่อนบันทึก';state(); }); targets.append(both); item.inputs.push(both);
    item.datePicker=mountActivityDateRange({start:item.fields.starts_at,end:item.fields.ends_at,isLive:()=>isLive() && dialog.isOpen && !running && !confirming && !item.attempt});
    const read = () => ({ ...Object.fromEntries(Object.entries(item.fields).map(([name,control]) => [name,control.value])), group_ids:item.targets.filter(input=>input.checked).map(input=>input.value) }); item.read = read;
    item.copy = action('คัดลอกแถว',() => addRow(read()),item.section);
    item.remove = action('ลบแถว',() => { if (item.attempt) return; item.datePicker.dispose();rows.splice(rows.indexOf(item),1); item.section.remove(); renumber(); state(); },item.section,'delete');
    item.section.addEventListener('input',() => { item.error = ''; item.payload = null; preview.hidden = true; dialog.dirty = true; summary.textContent='มีข้อมูลแก้ไข กรุณาตรวจสอบก่อนบันทึก'; state(); });
    rows.push(item); list.append(item.section); renumber(); state();
  }
  function renumber() { rows.forEach((row,index)=>{ row.section.querySelector('legend').textContent = `แถว ${index+1}`; }); }
  function action(label,handler,root = dialog.footer,intent='neutral') { const button = node(document,'button',label,`cwie-action cwie-action--${intent}`); button.type = 'button'; button.addEventListener('click',handler); root.append(button); controls.push(button); return button; }
  function validate() {
    if (!isLive() || running || confirming) return false;
    const duplicates = new Map(); let valid = rows.length > 0;
    for (const row of rows) {
      if (row.attempt) row.payload = row.attempt;
      else {
        const values = row.read(), result = activityDraftPayload({ ...values, starts_at:parseActivityDay(values.starts_at) || '',ends_at:parseActivityDay(values.ends_at) || '',category:'other',academic_year:Number(year.value), is_all_day:true,
          schedule_presentation:{} },row.key,data.groups);
        if (!values.group_ids.length) { result.errors.push('กรุณาเลือกกลุ่มนักศึกษา'); delete result.payload; }
        row.payload = result.payload; row.error = result.errors.join(' · ');
      }
      if (row.payload) {
        const key = JSON.stringify([row.payload.title.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim(),row.payload.starts_at,row.payload.ends_at]);
        if (duplicates.has(key) && !row.attempt) { row.error = 'ชื่อและช่วงวันซ้ำกับแถวอื่น กรุณาแก้ไขก่อนบันทึก'; row.payload = null; }
        else duplicates.set(key,row);
      }
      valid &&= !!row.payload;
    }
    summary.textContent = valid ? 'ข้อมูลทุกแถวพร้อมบันทึกเป็นฉบับร่าง' : 'กรุณาแก้ไขข้อผิดพลาดรายแถวก่อนบันทึก'; state(); return valid;
  }
  action('เพิ่มแถว',() => addRow(),dialog.footer,'add'); action('ตรวจสอบข้อมูล',validate);
  action('ดูตัวอย่าง',() => { if (!validate()) return; renderAnnualSchedule(preview,{academic_year:Number(year.value),groups:data.groups,activities:[...data.activities.map(activityPreviewActivity),...rows.map(row=>activityPreviewActivity({...row.payload,id:row.id || row.key,groups:data.groups.filter(group=>row.payload.group_ids.includes(group.id))}))]}); preview.prepend(node(document,'p','ตัวอย่างภายใน รวมร่างและกิจกรรมเดิม · ไม่เผยแพร่หรือบันทึกข้อมูล')); preview.hidden = false; preview.tabIndex = -1; preview.focus(); });
  const save = action('บันทึกทั้งหมดเป็นฉบับร่าง',() => {
    if (!validate()) return; confirming = true; state();
    confirm({ title:'บันทึกหลายกิจกรรมเป็นฉบับร่าง',message:'ส่งแยกทีละรายการ รายการที่สำเร็จจะไม่ส่งซ้ำ กรณีล้มเหลวให้ลองใหม่ในหน้าต่างนี้ด้วยข้อมูลเดิม', parentModal:dialog.parent, returnFocus:save,
      onClose:()=>{ confirming = false; state(); }, onConfirm:async()=>{
        if (!isLive()) throw Error('กรุณาเข้าสู่ระบบใหม่'); running = true; state();
        try { const result = await submitActivityDraftRows(rows,body=>services.createActivity(body),isLive,state); if (isLive()) summary.textContent = `บันทึกแล้ว ${result.saved} · ไม่สำเร็จ ${result.failed} · ยังไม่ส่ง ${result.pending} รายการ`; }
        catch(error) { if ([401,403].includes(error.status)) onUnauthorized(error); else throw error; }
        finally { running = false; if (isLive()) state(); }
      } });
  });
  save.classList.remove('cwie-action--neutral');save.classList.add('teacher-button--primary','cwie-action--primary');
  year.addEventListener('change',async()=>{
    if (running || confirming || rows.some(row=>row.attempt)) return;
    if (rows.some(row=>{const value=row.read();return value.title || value.starts_at || value.ends_at || value.group_ids.length;})) { year.value=data.academic_year || ''; dialog.message.textContent='มีร่างที่ยังไม่บันทึก กรุณาบันทึกหรือลบแถวที่แก้ไขก่อนเปลี่ยนปี'; return; }
    running = true; state(); preview.hidden = true;
    try { await services.ensureActivityGroups(Number(year.value)); const next = await services.getActivitySchedule({academic_year:year.value},true); if (!isLive()) return; data = next; rows.forEach(row=>row.datePicker.dispose());rows.splice(0); list.replaceChildren(); addRow(); }
    catch(error) { if ([401,403].includes(error.status)) onUnauthorized(error); else { year.value=data.academic_year || ''; dialog.message.textContent=error.message; } }
    finally { running = false; if (isLive()) state(); }
  });
  addRow();
}
