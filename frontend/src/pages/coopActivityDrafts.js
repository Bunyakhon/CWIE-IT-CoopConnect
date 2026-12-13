import { bangkokLocal, nextActivityDate } from './coopActivityView.js';

// Editable data only. Identity, publication and audit evidence never belong to a copy.
export function duplicateActivityDraft(row) {
  return { title: row.title, description: row.description || '', category: row.category,
    starts_at: row.is_all_day ? bangkokLocal(row.starts_at).slice(0,10) : bangkokLocal(row.starts_at),
    ends_at: row.is_all_day ? bangkokLocal(new Date(Date.parse(row.ends_at)-1)).slice(0,10) : bangkokLocal(row.ends_at),
    academic_year: row.academic_year, is_all_day: !!row.is_all_day, show_on_index: false,
    group_ids: (row.groups || []).map(group => group.id), schedule_presentation: JSON.parse(JSON.stringify(row.schedule_presentation || {})),
    location: row.location || '', meeting_url: row.meeting_url || '', internal_notes: row.internal_notes || '' };
}

export function activityDraftPayload(values, creationKey, groups) {
  const errors = [], title = values.title?.trim();
  const date = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
  if (!title || title.length > 200) errors.push('ระบุชื่อกิจกรรมไม่เกิน 200 ตัวอักษร');
  if (!Number.isInteger(values.academic_year) || values.academic_year < 1 || values.academic_year > 9999) errors.push('เลือกปีการศึกษา');
  if (!['orientation','training','presentation','other'].includes(values.category)) errors.push('เลือกประเภทกิจกรรม');
  let starts_at, ends_at;
  if (values.is_all_day) {
    if (!date(values.starts_at) || !date(values.ends_at)) errors.push('วันที่ไม่ถูกต้อง');
    else { starts_at = values.starts_at+'T00:00+07:00'; ends_at = nextActivityDate(values.ends_at)+'T00:00+07:00'; }
  } else { starts_at = values.starts_at+'+07:00'; ends_at = values.ends_at+'+07:00'; }
  if (!Number.isFinite(Date.parse(starts_at)) || !Number.isFinite(Date.parse(ends_at)) || Date.parse(ends_at) <= Date.parse(starts_at)) errors.push('วันสิ้นสุดต้องไม่ก่อนวันเริ่ม และเวลาสิ้นสุดต้องหลังเวลาเริ่ม');
  const group_ids = values.group_ids || [], presentation = values.schedule_presentation || {};
  if (!Array.isArray(group_ids) || group_ids.length > 200 || new Set(group_ids).size !== group_ids.length || group_ids.some(id => !groups.some(group => group.id === id && group.academic_year === values.academic_year))) errors.push('กลุ่มเป้าหมายไม่ตรงกับปีการศึกษา');
  if (presentation.row_order !== undefined && (!Number.isInteger(presentation.row_order) || presentation.row_order < 0 || presentation.row_order > 2147483647)) errors.push('ลำดับแถวต้องเป็นจำนวนเต็มตั้งแต่ 0');
  if (presentation.tone !== undefined && !['neutral','exam','practice'].includes(presentation.tone)) errors.push('สีเน้นไม่ถูกต้อง');
  if (presentation.text_format !== undefined && !['plain','marks'].includes(presentation.text_format)) errors.push('รูปแบบข้อความไม่ถูกต้อง');
  if (presentation.column_ids && (!Array.isArray(presentation.column_ids) || !presentation.column_ids.length || new Set(presentation.column_ids).size !== presentation.column_ids.length || presentation.column_ids.some(id => !groups.some(group => group.id === id && group.academic_year === values.academic_year)))) errors.push('คอลัมน์แสดงผลไม่ตรงกับปีการศึกษา');
  for (const [field,max] of [['description',10000],['location',500],['meeting_url',1000],['internal_notes',5000]]) if (String(values[field] || '').length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(values[field] || '')) errors.push(`ข้อมูล ${field} ยาวเกินกำหนดหรือมีอักขระที่ไม่รองรับ`);
  if (values.meeting_url?.trim()) { try { const url = new URL(values.meeting_url.trim()); if (url.protocol !== 'https:' || url.username || url.password) errors.push('ลิงก์ประชุมต้องใช้ https'); } catch { errors.push('ลิงก์ประชุมไม่ถูกต้อง'); } }
  if (errors.length) return { errors };
  return { errors, payload: { title, description: values.description || '', category: values.category, starts_at, ends_at,
    academic_year: values.academic_year, is_all_day: !!values.is_all_day, show_on_index: false, status: 'draft',
    group_ids: [...group_ids], schedule_presentation: JSON.parse(JSON.stringify(presentation)), location: values.location || '',
    meeting_url: values.meeting_url || '', internal_notes: values.internal_notes || '', creation_key: creationKey } };
}

// Independent requests, never an atomic batch. Retrying a failed request reuses identical bytes/key.
export async function submitActivityDraftRows(rows, create, isLive, changed = () => {}) {
  if (rows.some(row => !row.payload)) throw Error('ตรวจสอบข้อมูลทุกแถวก่อนบันทึก');
  for (const row of rows) {
    if (!isLive()) break;
    if (row.status === 'saved') continue;
    row.attempt ||= JSON.parse(JSON.stringify(row.payload));
    row.status = 'saving'; row.error = ''; changed();
    try { const result = await create(row.attempt); if (!result?.activity?.id) throw Error('ผลการบันทึกไม่ครบ กรุณาลองซ้ำด้วยข้อมูลเดิม'); row.status = 'saved'; row.id = result.activity.id; }
    catch (error) { row.status = 'failed'; row.error = error.message || 'บันทึกไม่สำเร็จ'; if ([401,403].includes(error.status)) { changed(); throw error; } }
    changed();
  }
  return { saved: rows.filter(row => row.status === 'saved').length, failed: rows.filter(row => row.status === 'failed').length, pending: rows.filter(row => !['saved','failed'].includes(row.status)).length };
}

export function activityPreviewActivity(row) {
  return Object.fromEntries(['id','title','description','category','starts_at','ends_at','academic_year','is_all_day','status','location','schedule_presentation','groups'].map(key => [key,row[key]]));
}

export function activityEditorMarkup() {
  return `<form id="activityForm" class="activity-form" hidden>
    <fieldset class="activity-editor-section"><legend>ข้อมูลกิจกรรม</legend><div class="activity-editor-grid">
      <label>ปีการศึกษา<select name="academic_year"><option value="">ยังไม่ระบุปีการศึกษา (Legacy)</option></select></label>
      <label>ชื่อกิจกรรม<input name="title" maxlength="200" required></label>
      <label>ประเภท<select name="category"><option value="orientation">ปฐมนิเทศ</option><option value="training">อบรม</option><option value="presentation">นำเสนอ</option><option value="other">อื่น ๆ</option></select></label>
      <label class="activity-checkbox"><input name="is_all_day" type="checkbox">เต็มวัน / ไม่ระบุเวลา</label>
      <label>วันเริ่ม / เวลาเริ่ม (ประเทศไทย)<input name="starts_at" type="datetime-local" required></label>
      <label>วันสิ้นสุด / เวลาสิ้นสุด (ประเทศไทย)<input name="ends_at" type="datetime-local" required></label>
    </div><p>กิจกรรมเต็มวันรวมวันสิ้นสุดที่ระบุ · Asia/Bangkok</p></fieldset>
    <fieldset id="activityTargetGroups" class="activity-editor-section"><legend>กลุ่มนักศึกษา</legend>
      <button id="activitySelectAllGroups" type="button">เลือกทั้งหมด</button><button id="activityClearGroups" type="button">ล้างการเลือก</button>
      <p id="activitySelectedGroups" role="status"></p><div id="activityTargetChoices"></div></fieldset>
    <fieldset class="activity-editor-section"><legend>รายละเอียดกิจกรรม</legend>
      <label>รูปแบบข้อความ<select name="schedule_text_format"><option value="plain">ข้อความธรรมดา</option><option value="marks">ข้อความจัดรูปแบบ</option></select></label>
      <div id="activityDescriptionTools" class="activity-format-tools" role="group" aria-label="จัดรูปแบบรายละเอียด"><button type="button" data-mark="bold">ตัวหนา</button><button type="button" data-mark="italic">ตัวเอียง</button><button type="button" data-mark="important">สำคัญสีแดง</button></div>
      <label>รายละเอียด<textarea name="description" maxlength="10000" rows="4"></textarea></label>
      <p>เลือกข้อความเพื่อจัดรูปแบบ · HTML/CSS แสดงเป็นข้อความเท่านั้น</p><div id="activityDescriptionPreview" class="activity-description-preview" aria-label="ตัวอย่างข้อความที่จัดรูปแบบ"></div>
    </fieldset>
    <details id="activityAdvanced" class="activity-editor-section"><summary>ตั้งค่าขั้นสูง</summary><div class="activity-editor-grid">
      <label>ลำดับแถวตามเอกสาร<input name="schedule_row_order" type="number" min="0" max="2147483647" placeholder="เว้นว่างเพื่อเรียงตามวันที่"></label>
      <label>สีเน้น<select name="schedule_tone"><option value="neutral">ไม่เน้นสี</option><option value="exam">ช่วงสอบ — เขียวอ่อน</option><option value="practice">ออกฝึก — เหลืองอ่อน</option></select></label>
      <label class="activity-checkbox"><input name="custom_columns" type="checkbox">กำหนดคอลัมน์แยกจากกลุ่มเป้าหมาย</label>
      <div class="activity-field-wide"><p>เลขแถวเดียวกันใช้แถวร่วมเมื่อคอลัมน์ไม่ทับกัน; คอลัมน์ติดกันรวมเซลล์ และไม่ติดกันเชื่อมกิจกรรมเดียวกัน ไม่เปลี่ยนกลุ่มเป้าหมายหรือสิทธิ์</p><div id="activityPresentationChoices"></div></div>
      <label>สถานที่<input name="location" maxlength="500"></label><label>ลิงก์ประชุม (https)<input name="meeting_url" type="url" maxlength="1000"></label>
      <label class="activity-field-wide">บันทึกภายในเจ้าหน้าที่<textarea name="internal_notes" maxlength="5000" rows="3"></textarea></label>
    </div></details>
    <fieldset class="activity-editor-section"><legend>การเผยแพร่</legend><p>บันทึกร่างเพื่อตรวจสอบ หรือเผยแพร่เมื่อปีและกลุ่มเป้าหมายครบ</p><label class="activity-checkbox"><input name="show_on_index" type="checkbox">อนุญาตเผยแพร่บน Public Index</label>
      <label id="activityReasonLabel" hidden>เหตุผลแก้ไข (จำเป็น)<textarea name="reason" maxlength="2000"></textarea></label></fieldset>
    <section id="activityUnsavedPreview" class="activity-unsaved-preview" aria-label="ตัวอย่างก่อนบันทึก" hidden></section>
    <div class="activity-form-actions"><button id="activityDiscard" type="button" class="teacher-button teacher-button--neutral">ยกเลิก</button><button id="activityFormPreview" type="button">ดูตัวอย่าง</button><button id="activitySaveDraft" type="button">บันทึกฉบับร่าง</button><button id="activityPublish" type="submit" class="teacher-button teacher-button--primary">เผยแพร่กิจกรรม</button></div>
  </form>`;
}
