import { teacherStatusBadge } from './teacherStatus.js';

export const teacherDirectoryFields = ['first_name', 'last_name', 'first_name_en', 'last_name_en', 'academic_title', 'major'];
export const teacherCatalogLoading = 'กำลังโหลดสาขา...';
export const teacherCatalogEmpty = 'ยังไม่มีสาขาใน Catalog จึงยังเปลี่ยนสาขาไม่ได้ สามารถคงค่าเดิมได้';
export const normalizeTeacherField = (key, raw) => ['first_name_en', 'last_name_en'].includes(key) ? String(raw ?? '').trim().toUpperCase() || null
  : ['major', 'academic_title'].includes(key) ? String(raw ?? '').trim() || null : String(raw ?? '').trim();

// The F07 form's validation and messages, shared with H04. Email creation remains Staff-only.
export function teacherDirectoryErrors(inputs) {
  const errors = {};
  for (const key of teacherDirectoryFields) {
    const input = inputs[key]; if (!input) continue;
    const value = normalizeTeacherField(key, input.value);
    if (input.required && !value) errors[key] = 'กรุณากรอกข้อมูลในช่องนี้';
    else if (input.maxLength > 0 && input.value.length > input.maxLength) errors[key] = `ข้อมูลต้องไม่เกิน ${input.maxLength} ตัวอักษร`;
    if (['first_name', 'last_name'].includes(key) && !/^[\u0e01-\u0e3a\u0e40-\u0e4e]+(?:[ '-][\u0e01-\u0e3a\u0e40-\u0e4e]+)*$/.test(value)) errors[key] = 'กรุณากรอกชื่อหรือนามสกุลภาษาไทย ไม่มีตัวเลขหรือคำนำหน้า';
    if (key.endsWith('_en') && input.value.trim() && !/^[A-Za-z]+(?:[ '-][A-Za-z]+)*$/.test(input.value.trim())) errors[key] = 'ใช้ A–Z คั่นด้วยช่องว่าง apostrophe หรือขีดกลางเท่านั้น';
    if (['academic_title', 'major'].includes(key) && value && /[\u0000-\u001f\u007f]/.test(value)) errors[key] = 'ข้อมูลมีอักขระที่ไม่รองรับ';
  }
  return errors;
}

export function teacherMajorOptions(document, select, majors, original, selected = original) {
  const option = (text, value) => { const item = document.createElement('option'); item.textContent = text; item.value = value; return item; };
  select.replaceChildren(option('ยังไม่ระบุ', ''));
  for (const value of new Set([...majors, ...(original ? [original] : [])])) select.append(option(value, value));
  if (selected && selected !== original && !majors.includes(selected)) { const stale = option(`${selected} (ไม่มีใน Catalog ปัจจุบัน)`, selected); stale.disabled = true; select.append(stale); }
  select.value = selected || '';
}

export function renderTeacherDirectoryInfo(document, row, info, access, roleLabel = row.is_department_head ? 'หัวหน้าภาควิชา / อาจารย์' : 'อาจารย์') {
  const append = (root, pairs) => { root.replaceChildren(); for (const [label, value] of pairs) { const item = document.createElement('div'), dt = document.createElement('dt'), dd = document.createElement('dd'); dt.textContent = label; dd.textContent = value || 'ยังไม่ระบุ'; item.append(dt, dd); root.append(item); } };
  append(info, [['คำนำหน้าทางวิชาการ', row.academic_title], ['ชื่อจริงภาษาไทย', row.first_name], ['นามสกุลภาษาไทย', row.last_name], ['ชื่อภาษาอังกฤษ', [row.first_name_en, row.last_name_en].filter(Boolean).join(' ')], ['อีเมลมหาวิทยาลัย', row.email], ['สาขาวิชา', row.major], ['ภาควิชา', row.department], ['ตำแหน่ง', row.position]]);
  append(access, [['บทบาท', roleLabel], ['สถานะบัญชี', row.status === 'active' ? 'ใช้งานอยู่' : 'ปิดใช้งาน'], ['สิทธิ์หัวหน้าภาควิชา', row.is_department_head ? 'ได้รับสิทธิ์' : 'ไม่ได้รับสิทธิ์'], ['สิทธิ์ผู้ดูแลระบบ', row.has_admin_membership ? 'ได้รับสิทธิ์' : 'ไม่ได้รับสิทธิ์']]);
}

export function renderTeacherDirectoryProfile(document, card, row, images, compact = false) {
  const identity = document.createElement('div'); identity.className = 'staff-teacher-profile-text';
  const text = (value, cls) => { const item = document.createElement('p'); item.textContent = value; if (cls) item.className = cls; identity.append(item); };
  text([row.academic_title, row.first_name, row.last_name].filter(Boolean).join(' '), 'staff-teacher-profile-name');
  if (!compact) text([row.first_name_en, row.last_name_en].filter(Boolean).join(' ') || 'ยังไม่ระบุชื่อภาษาอังกฤษ');
  text(compact ? row.email || 'ยังไม่ระบุอีเมล' : row.department);
  identity.append(teacherStatusBadge(document, row.status === 'active' ? 'ใช้งานอยู่' : 'ปิดใช้งาน', row.status === 'active' ? 'verified' : 'inactive'));
  card.replaceChildren(images.avatar(row.id, { eager: true }), identity); images.prune();
}
