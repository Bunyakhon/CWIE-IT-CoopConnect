import { workspaceUi, coopStatuses, dateText } from './coopWorkspaceUi.js';
import { renderWorkLocation, safeMapsUrl } from './workLocationView.js';
import { showToast, showConfirmModal } from '../ui/feedback.js';
import '../styles/student_placements.css';
import { mountWorkLocationAddress } from './workLocationAddressForm.js';

const choices = { recommended: ['แนะนำ', 'เช่น พี่เลี้ยงให้คำแนะนำดี ได้ทำงานจริง และเรียนรู้เทคโนโลยีใหม่'],
  not_recommended: ['ไม่แนะนำ', 'เช่น งานไม่ตรงกับสาขาที่เรียน หรือได้รับการดูแลไม่เพียงพอ'], unsure: ['ไม่แน่ใจ', 'เช่น ได้เรียนรู้งานจริง แต่การมอบหมายงานยังไม่สม่ำเสมอ จึงอยากให้ศึกษารายละเอียดเพิ่มเติม'] };
function choiceIcon(document, value) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [key, content] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'aria-hidden': 'true' })) svg.setAttribute(key, content);
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', value === 'location' ? 'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0ZM12 13a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z' : value === 'recommended' ? 'M7 10v11H3V10h4Zm0 1 5-8c2 0 3 1 2 4l-1 3h6c2 0 2 2 1 5l-2 6H7' : value === 'not_recommended' ? 'M7 14V3H3v11h4Zm0-1 5 8c2 0 3-1 2-4l-1-3h6c2 0 2-2 1-5l-2-6H7' : 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Zm-3-14c0-4 7-4 6 0 0 2-3 2-3 5m0 3v1'); svg.append(path); return svg;
}
export function mountStudentPlacementWorkspace({ root, kind, request, getToken, onUnauthorized, onOpenRequest }) {
  const document = root.ownerDocument, target = document.defaultView, { node, button, grid } = workspaceUi(document), location = kind === 'work-location';
  root.classList.add('coop-workspace', 'student-placement-workspace');
  if (!location) root.classList.add('student-recommendation-workspace');
  const heading = node('h3', location ? 'สถานที่ปฏิบัติงาน' : 'แนะนำสถานประกอบการ');
  if (location) {
    const image = node('span', undefined, 'student-work-section-icon'); image.append(choiceIcon(document, 'location')); heading.prepend(image);
    heading.id = 'studentWorkLocationHeading'; heading.tabIndex = -1; root.setAttribute('aria-labelledby', heading.id);
  }
  root.replaceChildren(heading, node('p', location ? 'ระบุสถานที่จริงสำหรับการเดินทางและการนิเทศสหกิจศึกษา' : 'แบ่งปันประสบการณ์จากการปฏิบัติงานจริงเพื่อประกอบการตัดสินใจของรุ่นน้อง', 'coop-workspace-note'));
  const context = node('section', undefined, 'section-card student-placement-context'), message = node('p'), retry = location ? null : button('โหลดข้อมูลล่าสุดเพื่อตรวจร่าง', () => reload()), view = node('section', undefined, 'student-placement-saved'), form = node('form', undefined, 'section-card student-placement-form');
  const toolbar = node('div', undefined, 'student-placement-actions'), state = node('section', undefined, 'section-card student-placement-state');
  const stateIcon = node('span', undefined, 'student-placement-state-icon'), stateTitle = node('h3'), stateDescription = node('p'), stateActions = node('div', undefined, 'student-placement-actions');
  const requestAction = button('ไปที่คำร้องสหกิจศึกษา', () => onOpenRequest?.());
  stateIcon.append(choiceIcon(document, location ? 'location' : 'recommended'));
  state.append(stateIcon, stateTitle, stateDescription, stateActions);
  message.setAttribute('role', 'status'); message.setAttribute('aria-live', 'polite'); state.setAttribute('aria-live', 'polite');
  root.append(...(location ? [message,context,form] : [message,state,context,toolbar,view,form]));
  let data = null, loaded = false, loading = false, saving = false, deleting = false, allowLocationDefaults = true, editing = true, serial = 0, session = null, dirty = false, clearConfirm = null, phase = 'idle';
  const live = () => !!session && session === getToken();
  let addressEditor, maps, mapSearch, savedMap, linkButton, reason, counter, checkMessage, consent, example, exampleText, saveHint, locationBaseline; const radios = [];
  const changed = () => { dirty = location ? JSON.stringify({address:addressEditor.signature(),maps:maps.value.trim()}) !== locationBaseline : JSON.stringify(values()) !== JSON.stringify(baseline()); controls(); };
  if (location) {
    const addressRoot = node('section'); addressEditor = mountWorkLocationAddress({root:addressRoot,onChange:changed});
    const mapLabel = node('label', 'ลิงก์ Google Maps *'); maps = node('input'); maps.type = 'url'; maps.name = 'google_maps_url'; maps.required = true; maps.maxLength = 2048; maps.placeholder = 'https://maps.app.goo.gl/...'; mapLabel.append(maps);
    checkMessage = node('p'); checkMessage.setAttribute('role', 'status');
    mapSearch = button('ค้นหาบน Google Maps', () => { const text = addressEditor.values().address; if (text) target.open(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer'); });
    const mapIcon = node('i'); mapIcon.className = 'fa-solid fa-map-location-dot'; mapIcon.setAttribute('aria-hidden','true'); mapSearch.prepend(mapIcon);
    savedMap = node('a','เปิดแผนที่จากลิงก์ที่บันทึกไว้','teacher-button'); savedMap.target = '_blank'; savedMap.rel = 'noopener noreferrer'; savedMap.hidden = true;
    const mapActions = node('div', undefined, 'student-placement-actions');
    mapActions.append(mapSearch, savedMap, button('ตรวจสอบรูปแบบลิงก์', () => { const url = safeMapsUrl(maps.value.trim()); checkMessage.replaceChildren(node('span', url ? 'รูปแบบลิงก์รองรับ ยังไม่ได้ยืนยันสถานที่จริง กรุณาเปิดตรวจสอบด้วยตนเอง ' : 'กรุณากรอก HTTPS Google Maps Link ที่รองรับ')); if (url) { const a = node('a', 'เปิดสถานที่จากลิงก์ที่กรอก'); a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; checkMessage.append(a); } }));
    const instructions = node('aside', undefined, 'student-placement-notice'), steps = node('ol');
    for (const text of ['เปิด Google Maps และค้นหาสถานที่ปฏิบัติงาน', 'กดแชร์และคัดลอกลิงก์สถานที่', 'นำลิงก์มาวางในช่องที่กำหนด', 'บันทึกข้อมูล']) steps.append(node('li', text));
    instructions.append(node('h4', 'วิธีเพิ่มสถานที่ปฏิบัติงาน'), steps);
    form.append(addressRoot, node('h4','Google Maps'), mapLabel, mapActions, checkMessage, instructions);
  } else {
    const fieldset = node('fieldset', undefined, 'student-recommendation-choices'); fieldset.append(node('legend', 'คุณจะแนะนำสถานประกอบการนี้ให้รุ่นน้องหรือไม่?'));
    for (const [value, [label]] of Object.entries(choices)) {
      const control = node('label', undefined, 'student-recommendation-card'), input = node('input'); input.type = 'radio'; input.name = 'recommendation'; input.value = value; input.required = true;
      const face = node('span'); face.append(choiceIcon(document, value), node('strong', label)); const selected = node('small', 'เลือกแล้ว'); selected.hidden = true; face.append(selected); control.dataset.choice = value; control.append(input, face); fieldset.append(control); radios.push({ input, selected });
    }
    const label = node('label', 'เหตุผลประกอบความคิดเห็น *'); reason = node('textarea'); reason.name = 'reason'; reason.required = true; reason.maxLength = 4000; reason.rows = 5; reason.setAttribute('aria-describedby', 'studentRecommendationReasonHint studentRecommendationCounter'); label.append(reason);
    counter = node('p', '0/2000', 'student-recommendation-counter'); counter.id = 'studentRecommendationCounter'; counter.setAttribute('aria-live', 'polite');
    const hint = node('p', 'กรุณาระบุเหตุผลจากประสบการณ์จริง และไม่ระบุข้อมูลส่วนบุคคล ข้อมูลลับ หรือข้อมูลที่ระบุตัวบุคคลอื่นโดยไม่จำเป็น', 'coop-workspace-note'); hint.id = 'studentRecommendationReasonHint';
    const consentLabel = node('label', undefined, 'student-publication-consent'); consent = node('input'); consent.type = 'checkbox'; consent.name = 'publication_consent'; consent.checked = false;
    consentLabel.append(consent, node('span', 'ยินยอมให้เผยแพร่ความคิดเห็นและเหตุผลโดยไม่แสดงชื่อหรือรหัสนักศึกษา หลังผ่านการตรวจข้อความและมีผู้แสดงความคิดเห็นที่ไม่ซ้ำกันอย่างน้อย 5 คน'));
    const privacy = node('aside', undefined, 'student-placement-notice'); privacy.append(node('h4', 'ความยินยอมและความเป็นส่วนตัว'), consentLabel, node('p', 'บันทึกเป็นส่วนตัวได้โดยไม่ต้องยินยอมเผยแพร่ ต้องยินยอมก่อนส่งตรวจเพื่อเผยแพร่ การแก้ไขความคิดเห็นที่ยินยอมเผยแพร่จะยกเลิกผลอนุมัติเดิมและส่งตรวจข้อความใหม่ สามารถถอนความยินยอมเพื่อยุติการเผยแพร่ได้', 'coop-workspace-note'));
    example = node('aside',undefined,'student-placement-notice student-recommendation-example'); exampleText = node('p'); exampleText.setAttribute('aria-live','polite');
    example.append(node('h4','ตัวอย่างการกรอกเหตุผล'),exampleText,node('p','ใช้เป็นแนวทางและเขียนจากประสบการณ์จริงของคุณ','coop-workspace-note'));
    form.append(fieldset, label, counter, hint, example, privacy);
  }
  const cancel = button('ยกเลิก', () => { restore(); editing = !stored(); if (location && phase === 'conflict') return load({ force: true }); draw(); }), save = node('button', location ? 'บันทึกข้อมูล' : 'บันทึกความคิดเห็น', 'teacher-button teacher-button--primary'); save.type = 'submit';
  const actions = node('div', undefined, 'student-placement-actions student-placement-actions--end');
  if (!location) { saveHint = node('p',undefined,'coop-workspace-note student-recommendation-save-hint'); saveHint.id = 'studentRecommendationSaveHint'; save.setAttribute('aria-describedby',saveHint.id); actions.append(saveHint); }
  let deleteButton, deleteLabel;
  if (location) {
    actions.classList.add('student-work-location-footer');
    deleteButton = button('', deleteLocation);
    deleteButton.classList.add('student-work-location-delete'); deleteButton.hidden = true;
    const icon = node('i'); icon.className = 'fa-solid fa-trash-can'; icon.setAttribute('aria-hidden', 'true');
    deleteLabel = node('span', 'ลบสถานที่ปฏิบัติงาน'); deleteButton.append(icon, deleteLabel);
    const mainActions = node('div', undefined, 'student-work-location-footer-main'); mainActions.append(cancel, save);
    actions.append(deleteButton, mainActions);
  } else actions.append(cancel, save);
  form.append(actions);
  function stored() { return location ? data?.location : data?.recommendation; }
  function values() { return location ? { ...addressEditor.values(), google_maps_url: maps.value.trim() } : { recommendation: radios.find(r => r.input.checked)?.input.value || '', reason: reason.value.replace(/^[\p{White_Space}\uFEFF]+|[\p{White_Space}\uFEFF]+$/gu,''), publication_consent: consent.checked }; }
  function baseline() { const row = stored(); return location ? { address: row?.address || '', google_maps_url: row?.google_maps_url || '' } : { recommendation: row?.recommendation || '', reason: row?.reason || '', publication_consent: row?.publication_consent === true }; }
  function restore() { const row = baseline(); if (location) { addressEditor.restore(stored() || (allowLocationDefaults ? data?.company_address_defaults : null)); maps.value = row.google_maps_url; maps.setCustomValidity(''); checkMessage.textContent = ''; locationBaseline = JSON.stringify({address:addressEditor.signature(),maps:maps.value.trim()}); } else { for (const r of radios) r.input.checked = r.input.value === row.recommendation; reason.value = row.reason; consent.checked = row.publication_consent; } dirty = false; controls(); }
  function controls() {
    const enabled = loaded && live() && !!data?.can_save && !loading && !saving && (!location || ['ready','validation'].includes(phase));
    for (const input of form.querySelectorAll('input,textarea,button')) input.disabled = location ? !enabled : !getToken() || loading || saving || phase === 'unauthorized';
    if (!location) {
      const length = [...reason.value].length; counter.textContent = `${length}/2000`; counter.dataset.invalid = String(length > 2000); reason.setCustomValidity(length > 2000 ? 'เหตุผลต้องไม่เกิน 2,000 ตัวอักษร' : !values().reason ? 'กรุณาระบุเหตุผลที่ไม่ใช่ช่องว่าง' : /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(reason.value) ? 'เหตุผลมีอักขระควบคุมที่ไม่รองรับ' : '');
      const chosen = radios.find(r => r.input.checked)?.input.value; reason.placeholder = choices[chosen]?.[1] || 'เล่าประสบการณ์และเหตุผลที่เลือกความคิดเห็นนี้';
      example.dataset.choice = chosen || ''; exampleText.textContent = choices[chosen]?.[1] || 'เลือกความคิดเห็นด้านบนเพื่อดูตัวอย่างเหตุผล';
      saveHint.textContent = loading || phase === 'idle' ? 'กำลังตรวจสอบสิทธิ์บันทึก...'
        : !loaded || !live() || ['error','unauthorized'].includes(phase) ? 'ยังยืนยันสิทธิ์บันทึกไม่ได้ กรุณาโหลดข้อมูลอีกครั้ง'
        : !data?.can_save ? 'ลองกรอกตัวอย่างได้ จะบันทึกได้เมื่อมีรอบสหกิจศึกษาที่เข้าเงื่อนไข' : '';
      saveHint.hidden = !saveHint.textContent;
      for (const r of radios) r.selected.hidden = !r.input.checked;
    }
    save.disabled = !enabled || !dirty; cancel.disabled = loading || saving || !loaded; if (retry) retry.disabled = loading || saving;
    if (!location) { save.disabled ||= ['error','unauthorized'].includes(phase); cancel.disabled = loading || saving || !dirty; }
    if (location) {
      deleteButton.hidden = !loaded || !live() || !data?.can_delete || !stored() || stored().coop_request_id !== null;
      deleteButton.disabled = !enabled || deleteButton.hidden;
      deleteLabel.textContent = deleting ? 'กำลังลบ...' : 'ลบสถานที่ปฏิบัติงาน';
      addressEditor.setDisabled(!enabled); mapSearch.disabled = !live() || loading || saving || !addressEditor.values().address;
      if (linkButton) linkButton.disabled = !data?.can_link || dirty || loading || saving || !live() || phase !== 'ready';
      const icon = node('i'); icon.className = 'fa-solid fa-floppy-disk'; icon.setAttribute('aria-hidden','true'); save.replaceChildren(icon,node('span',saving&&!deleting?'กำลังบันทึก...':'บันทึกสถานที่ปฏิบัติงาน'));
    } else save.textContent = saving ? 'กำลังบันทึก...' : 'บันทึกความคิดเห็น';
    form.setAttribute('aria-busy', String(saving)); root.setAttribute('aria-busy', String(loading));
  }
  function draw() {
    if (location) { drawLocation(); return; }
    context.replaceChildren(); view.replaceChildren();
    const pending = phase === 'idle' || loading, failed = ['error', 'unauthorized'].includes(phase), available = !pending && !failed;
    const eligible = available && !!data?.can_save, hasPlacement = available && !!data?.placement;
    context.hidden = !hasPlacement; view.hidden = !available || !stored(); toolbar.hidden = location ? phase !== 'conflict' : !available || (!eligible && !stored());
    if (!location) { toolbar.hidden = !failed || !dirty; toolbar.replaceChildren(retry); }
    state.hidden = !location || (available && eligible);
    if (!state.hidden) {
      state.dataset.state = pending ? 'loading' : failed ? phase : 'empty';
      stateTitle.textContent = pending ? 'กำลังโหลดข้อมูล...' : failed ? phase === 'unauthorized' ? 'ไม่สามารถเข้าถึงข้อมูลได้' : 'โหลดข้อมูลไม่สำเร็จ' : 'ยังไม่มีรอบสหกิจศึกษาที่เข้าเงื่อนไข';
      stateDescription.textContent = pending ? 'กรุณารอสักครู่' : failed ? 'เปิดหน้านี้อีกครั้ง หากสิทธิ์หมดอายุให้เข้าสู่ระบบใหม่' : (location ? 'คุณจะสามารถบันทึกสถานที่ปฏิบัติงานได้เมื่อมีรอบสหกิจศึกษาที่ผ่านการอนุมัติและตรงตามเงื่อนไขของระบบ' : 'คุณจะสามารถแบ่งปันความคิดเห็นเกี่ยวกับสถานประกอบการได้เมื่อมีรอบสหกิจศึกษาที่ตรงตามเงื่อนไขและเริ่มปฏิบัติงานจริงตามที่ระบบกำหนด') + (data?.message ? `\n${data.message}` : '');
      stateActions.hidden = pending; stateActions.replaceChildren();
      if (failed && dirty) stateActions.append(retry);
      else if (!failed) stateActions.append(requestAction);
    } else toolbar.replaceChildren(retry);
    if (hasPlacement) { const p = data.placement; context.append(node('h4', 'ข้อมูลสถานประกอบการและรอบสหกิจศึกษา')); grid(context, [['สถานประกอบการตามคำร้อง', p.company_name], ['ตำแหน่งงาน', p.job_title], ['รอบสหกิจศึกษา (ปี / ภาคเรียน)', p.academic_year ? `${p.academic_year} / ${p.semester}` : null], ['สถานะ', coopStatuses[p.status]], ['ช่วงฝึกงาน', `${p.work_start_date || 'ไม่ระบุ'} – ${p.work_end_date || 'ไม่ระบุ'}`], ...(location ? [['จังหวัด', p.company_province], ['ที่อยู่ตามคำร้อง', p.company_address]] : [])]); }
    if (stored() && !editing) {
      if (location) renderWorkLocation(view, { state: 'saved', location: stored() });
      else { grid(view, [['ความคิดเห็น', choices[stored().recommendation]?.[0]], ['เหตุผล', stored().reason], ['การเผยแพร่', ({private:'ส่วนตัว',pending_review:'รอตรวจข้อความ',approved:'ผ่านการตรวจข้อความ (แสดงเมื่อถึงเกณฑ์จำนวนผู้แนะนำ)',rejected:'ไม่อนุมัติการเผยแพร่'})[stored().moderation_status]], ['แก้ไขล่าสุด', dateText(stored().updated_at)]]); }
      if (eligible && location) view.append(button('แก้ไขข้อมูล', () => { editing = true; draw(); }));
    }
    if (!location && data?.can_withdraw) { const withdraw = button('ถอนความยินยอมเผยแพร่', () => {
      if (saving || loading || clearConfirm) return;
      clearConfirm = showConfirmModal({ title:'ถอนความยินยอมเผยแพร่?', message:'ความคิดเห็นจะกลับเป็นส่วนตัวและยุติการเผยแพร่ ร่างที่ยังไม่บันทึกจะถูกแทนที่ด้วยข้อมูลล่าสุด', onClose:()=>{clearConfirm=null;}, onConfirm:async()=>{
        const ticket=++serial;saving=true;controls();
        try {await request('/api/student-coop/company-recommendation/consent',{method:'PUT',body:{request_id:data.placement.id,version:data.version}});if(!live()||ticket!==serial)return;dirty=false;loaded=false;saving=false;showToast('ถอนความยินยอมแล้ว','success');await load({force:true});}
        catch(error){if(ticket===serial)failure(error);throw error;}finally{if(ticket===serial){saving=false;controls();}}
      }});
    }); withdraw.disabled=saving||loading;view.append(withdraw); }
    form.hidden = location && (!eligible || (!!stored() && !editing)); controls();
  }
  function drawLocation() {
    state.hidden = true; form.hidden = false; view.hidden = true; context.hidden = false; context.replaceChildren(); linkButton = null;
    if (phase === 'idle' || loading) {
      context.append(node('p','กำลังโหลดข้อมูลสถานที่ปฏิบัติงาน...','coop-workspace-note')); controls(); return;
    }
    if (!data) { context.hidden = true; controls(); return; }
    const preliminary = data?.location_mode !== 'linked';
    context.append(node('span',preliminary?'ข้อมูลสถานที่ปฏิบัติงานเบื้องต้น':'ข้อมูลสถานที่ปฏิบัติงานที่ผูกกับรอบสหกิจศึกษา','work-location-status'));
    if (!preliminary && data?.preliminary_location) context.append(node('p','รอบนี้มีสถานที่บันทึกไว้แล้ว ข้อมูลเบื้องต้นยังเก็บแยกไว้และไม่ได้นำมาเขียนทับ','coop-workspace-note'));
    const p = data.placement || data.request_company;
    if (p) {
      grid(context,[['สถานประกอบการตามคำร้อง',p.company_name],['ตำแหน่งงาน',p.job_title],['รอบสหกิจศึกษา (ปี / ภาคเรียน)',p.academic_year?`${p.academic_year} / ${p.semester}`:null],['สถานะคำร้อง',coopStatuses[p.status]],['ช่วงปฏิบัติงาน',`${p.work_start_date||'ไม่ระบุ'} – ${p.work_end_date||'ไม่ระบุ'}`],['ที่อยู่ตามคำร้อง',p.company_address],['จังหวัด',p.company_province]]);
      if (!stored() && allowLocationDefaults && data.company_address_defaults) context.append(node('p','เติมที่อยู่จากสถานประกอบการตามคำร้องให้แล้ว กรุณาตรวจสอบสถานที่จริงและเพิ่มลิงก์ Google Maps ก่อนบันทึก','coop-workspace-note'));
      if (!data.placement) context.append(node('p','คำร้องยังอยู่ระหว่างพิจารณา สามารถบันทึกสถานที่เบื้องต้นได้ การเชื่อมรอบยังใช้เงื่อนไขอนุมัติเดิม','coop-workspace-note'));
      else if (preliminary) {
        context.append(node('p','ข้อมูลเบื้องต้นยังไม่ใช่สถานที่ของรอบนี้ บันทึกก่อนแล้วกดยืนยันการเชื่อมข้อมูล','coop-workspace-note'));
        linkButton = button('ยืนยันเชื่อมสถานที่กับบริษัทและรอบนี้', linkLocation); context.append(linkButton);
      }
    } else context.append(node('p', stored()
      ? 'แสดงสถานที่ที่คุณบันทึกไว้ สามารถแก้ไขได้โดยยังไม่ผูกรอบสหกิจศึกษา'
      : `${data.message || 'ยังไม่มีข้อมูลสถานที่ปฏิบัติงาน'} · สามารถกรอกและบันทึกสถานที่เบื้องต้นได้`,'coop-workspace-note'));
    const url = safeMapsUrl(stored()?.google_maps_url); savedMap.hidden = !url; if (url) savedMap.href = url; else savedMap.removeAttribute('href');
    controls();
  }
  function deleteLocation() {
    if (!loaded || !live() || !data?.can_delete || !stored() || stored().coop_request_id !== null || loading || saving || clearConfirm || !['ready', 'validation'].includes(phase)) return;
    const token = session, body = { location_id: stored().id, version: stored().version,
      context_request_id: data.placement?.id || data.request_company?.id || null };
    let removed = false;
    clearConfirm = showConfirmModal({ title: 'ลบสถานที่ปฏิบัติงาน?',
      message: 'ข้อมูลสถานที่ปฏิบัติงานเบื้องต้น ที่อยู่ และลิงก์แผนที่ที่บันทึกไว้จะถูกลบ รวมถึงร่างในฟอร์มนี้ โดยไม่กระทบประวัติคำร้องหรือข้อมูลสถานประกอบการหลัก',
      variant: 'danger', confirmLabel: 'ลบสถานที่ปฏิบัติงาน', loadingLabel: 'กำลังลบ...', returnFocus: deleteButton, fallbackFocus: heading,
      onClose: () => {
        clearConfirm = null;
        if (!removed || session !== token || !live()) return;
        reset(); allowLocationDefaults = false;
        void load({ force: true });
      },
      onConfirm: async () => {
        if (!live() || session !== token) throw new Error('สิทธิ์การใช้งานเปลี่ยนแล้ว กรุณาเปิดข้อมูลล่าสุด');
        if (loading || saving) throw new Error('กรุณารอการโหลดหรือบันทึกข้อมูลให้เสร็จก่อนลบ');
        const ticket = ++serial; saving = deleting = true; controls();
        try {
          const result = await request('/api/student-coop/work-location', { method: 'DELETE', body });
          if (!live() || ticket !== serial) return;
          if (result.deleted !== true) throw new Error('ยังไม่ได้รับการยืนยันการลบ กรุณาเปิดข้อมูลล่าสุด');
          removed = true; showToast('ลบสถานที่ปฏิบัติงานสำเร็จ', 'success');
        } catch (error) { if (ticket === serial) failure(error); throw error; }
        finally { if (ticket === serial) { saving = deleting = false; controls(); } }
      } });
  }
  function linkLocation() {
    if (!data?.can_link || dirty || loading || saving || clearConfirm) return;
    const p = data.placement;
    clearConfirm = showConfirmModal({title:'ยืนยันเชื่อมข้อมูลสถานที่?',message:`สถานประกอบการ: ${p.company_name}\nตำแหน่ง: ${p.job_title||'ไม่ระบุ'}\nปี/ภาคเรียน: ${p.academic_year||'ไม่ระบุ'} / ${p.semester||'ไม่ระบุ'}\nช่วงปฏิบัติงาน: ${p.work_start_date||'ไม่ระบุ'} – ${p.work_end_date||'ไม่ระบุ'}\nข้อมูลเบื้องต้นจะผูกกับคำร้องนี้ โดยไม่เขียนทับสถานที่ของรอบอื่น`,
      onClose:()=>{clearConfirm=null;},onConfirm:async()=>{
        const ticket = ++serial; saving = true; controls();
        try { const result = await request('/api/student-coop/work-location/link',{method:'POST',body:{request_id:p.id,location_id:stored().id,version:data.version}}); if(!live()||ticket!==serial)return; data=result;phase='ready';restore();draw();showToast('เชื่อมข้อมูลสถานที่กับรอบสหกิจศึกษาแล้ว','success'); }
        catch(error){if(ticket===serial)failure(error);throw error;} finally{if(ticket===serial){saving=false;draw();}}
      }});
  }
  function failure(error) {
    if (session !== getToken()) { reset(); return; }
    if ([401, 403].includes(error.status)) { reset(); phase = 'unauthorized'; draw(); onUnauthorized(error); return; }
    if (error.status === 409) phase = 'conflict';
    else if (error.status === 400) phase = 'validation';
    else phase = 'error';
    message.textContent = [400, 409].includes(error.status) ? error.message || 'กรุณาตรวจสอบข้อมูล'
      : location ? !error.status && ['ERR_NETWORK','ECONNABORTED','ETIMEDOUT'].includes(error.code)
        ? 'เชื่อมต่อข้อมูลไม่ได้ กรุณาตรวจสอบการเชื่อมต่อ แล้วกลับเข้าหน้านี้อีกครั้ง'
        : error.data?.message || 'โหลดข้อมูลสถานที่ปฏิบัติงานไม่สำเร็จ กรุณากลับเข้าหน้านี้อีกครั้ง'
      : 'เชื่อมต่อข้อมูลไม่ได้ กรุณาลองโหลดข้อมูลใหม่'; message.setAttribute('role', 'alert');
    if (phase === 'conflict') message.textContent += location
      ? ' ร่างยังอยู่ กรุณาคัดลอกข้อมูลที่ต้องการเก็บก่อนกดยกเลิกเพื่อเปิดข้อมูลล่าสุด'
      : ' ร่างยังอยู่ กรุณาคัดลอกข้อมูลที่ต้องการเก็บก่อนโหลดข้อมูลล่าสุด';
    draw();
  }
  async function load({ force = false } = {}) {
    if (loading || saving || !getToken()) return;
    if (loaded && session === getToken() && !force) return;
    session = getToken(); const ticket = ++serial; loading = true; phase = 'loading'; message.textContent = ''; draw();
    try {
      const result = await request(`/api/student-coop/${kind}`); if (!live() || ticket !== serial) return;
      data = result; loaded = true; phase = 'ready'; editing = !stored(); message.textContent = ''; message.setAttribute('role', 'status'); restore();
    } catch (e) { if (ticket === serial) failure(e); }
    finally { if (ticket === serial) { loading = false; draw(); } }
  }
  function reload() {
    if (loading || saving || clearConfirm) return;
    if (!dirty) return load({ force: true });
    clearConfirm = showConfirmModal({ title: 'โหลดข้อมูลล่าสุด?', message: 'ร่างที่ยังไม่ได้บันทึกจะถูกแทนที่ด้วยข้อมูลล่าสุด', onConfirm: () => load({ force: true }), onClose: () => { clearConfirm = null; } });
  }
  form.addEventListener('input', event => { if (location && event.target === maps) maps.setCustomValidity(''); if (!location || event.target === maps) changed(); });
  form.addEventListener('change', event => { if (!location || event.target === maps) changed(); });
  form.addEventListener('submit', async event => {
    event.preventDefault(); controls(); if (saving || !data?.can_save || !dirty || !live()) return;
    if (!location && (!loaded || loading || ['error','unauthorized'].includes(phase))) return;
    if (location && (!loaded || loading || !['ready','validation'].includes(phase))) return;
    if (location) { maps.setCustomValidity(safeMapsUrl(maps.value.trim())?'':'กรุณาระบุ HTTPS Google Maps Link ที่รองรับ'); if (!addressEditor.validate()) return; }
    if (!form.reportValidity()) { phase = 'validation'; message.textContent = 'กรุณาตรวจสอบข้อมูลในช่องที่ระบุ'; message.setAttribute('role', 'alert'); return; }
    const ticket = ++serial, body = { ...values(), request_id: location ? stored()?.coop_request_id || null : data.placement.id, version: data.version };
    if (location) { body.context_request_id = data.placement?.id || data.request_company?.id || null; body.location_id = stored()?.id || null; }
    saving = true; controls(); message.textContent = 'กำลังบันทึก...';
    try {
      const result = await request(`/api/student-coop/${kind}`, { method: 'PUT', body }); if (!live() || ticket !== serial) return;
      data = result; phase = 'ready'; dirty = false; editing = false; restore(); draw(); message.textContent = 'บันทึกข้อมูลแล้ว'; message.setAttribute('role', 'status'); showToast('บันทึกข้อมูลแล้ว', 'success');
    } catch (e) { if (ticket === serial) failure(e); }
    finally { if (ticket === serial) { saving = false; controls(); } }
  });
  function reset() { ++serial; session = null; loaded = loading = saving = deleting = dirty = false; allowLocationDefaults = true; data = null; phase = 'idle'; editing = true; clearConfirm?.(); clearConfirm = null; message.textContent = ''; form.reset(); if (location) { restore(); savedMap.hidden = true; savedMap.removeAttribute('href'); } draw(); }
  function invalidateCancelledRequest(requestId) {
    if (!location) return;
    const contextId = data?.placement?.id || data?.request_company?.id || stored()?.coop_request_id;
    if (contextId !== requestId) return;
    if (dirty || saving) {
      // The context is stale, not the student's independent form data.
      ++serial;
      loading = saving = deleting = false;
      clearConfirm?.(); clearConfirm = null;
      failure({ status: 409, message: 'คำร้องถูกยกเลิกแล้ว กรุณาเปิดข้อมูลสถานที่ล่าสุดก่อนบันทึก' });
    } else {
      reset();
    }
  }
  target.addEventListener('beforeunload', event => { if (dirty || saving) { event.preventDefault(); event.returnValue = ''; } });
  draw();
  return { load, reset, invalidateCancelledRequest, hasChanges: () => dirty, isBusy: () => loading || saving, isSaving: () => saving };
}
