const { object, text, uuid, WorkflowError } = require('../validators/roleWorkflow.validator');
const { hasPermission, resolvePermissions } = require('./permissionPolicy');
const FINAL_EXAM_PERMISSION = 'final-exams.manage';
const PERMISSIONS = Object.freeze({
  'student-resumes.read': 'อ่าน Resume Builder ของนักศึกษาตามสิทธิ์ผู้ดูแลโดยชัดแจ้ง',
  'student-resumes.manage': 'สร้าง/แก้ไข/สำเนา Resume โดยบันทึกผู้ดูแลจริง',
  'student-resumes.select': 'เลือก revision Resume สำหรับ Matching หลังยืนยัน',
  'student-resumes.delete': 'ลบ Resume ตาม lifecycle โดยรักษาไฟล์ที่อ้างอิงร่วมกัน',
  'week5.read': 'ค้นหาและอ่านข้อมูลที่ปรึกษา/อาจารย์นิเทศทุกขอบเขตพร้อมประวัติ Week 5',
  'week5.requests.manage': 'สร้างและแก้ไขคำขอที่ปรึกษา/อาจารย์นิเทศโดยบันทึก Admin ผู้กระทำจริง',
  'week5.confirmations.manage': 'จัดการการตอบรับและยืนยัน Week 5 โดยแสดงหลักฐานว่า Admin เป็นผู้ดำเนินการ',
  'week5.assignments.manage': 'กำหนด เปลี่ยน ยกเลิกและถอนที่ปรึกษา/อาจารย์นิเทศและ Class Advisor',
  'week5.chairmen.manage': 'จัดการประธานสหกิจศึกษาแยกภาควิชา สาขา และภาคการศึกษา',
  'week5.delete': 'ลบเฉพาะคำขอ Week 5 ที่ไม่มีประวัติหรือยกเลิกตาม lifecycle',
  'student-consent-documents.read': 'อ่านเอกสารยินยอมผู้ปกครองของนักศึกษาเท่านั้น ไม่แก้ไขหรือลงนามแทน',
  'coop-prerequisite-catalog.IT.manage': 'จัดการเกณฑ์และรายวิชาสหกิจศึกษา IT แยกตามปีการศึกษา',
  'coop-prerequisite-catalog.INE.manage': 'จัดการเกณฑ์และรายวิชาสหกิจศึกษา INE แยกตามปีการศึกษา',
  'companies.read': 'อ่านทะเบียนบริษัทและประกาศงาน F05',
  'companies.manage': 'เพิ่ม/แก้ไขทะเบียนบริษัทและประกาศ F05 รวมจำนวนรับ และตรวจความคิดเห็น S19 (ใช้ร่วมกับ companies.read)',
  'job-postings.review': 'พิจารณาประกาศ Public และเผยแพร่ประกาศ F05 จากพื้นที่จัดการด้วยผู้กระทำจริง',
  'companies.delete': 'ลบสถานประกอบการ F05 หรือเก็บถาวรเมื่อมีประวัติที่ต้องรักษา',
  'job-postings.delete': 'ลบประกาศ F05 ทุกสถานะ หรือเก็บถาวรเมื่อมีประวัติอ้างอิง',
  'job-postings.withdraw': 'ถอนประกาศ F05 ที่เผยแพร่ โดยรักษาคำร้องและประวัติ',
  'coop-search.read': 'ค้นหาข้อมูลสหกิจศึกษา T03 ในขอบเขตระบบ',
  'topic-exams.manage': 'จัดการเอกสารและตารางสอบหัวข้อโครงการ CO-09',
  [FINAL_EXAM_PERMISSION]: 'จัดการตารางสอบจบโครงการ 100%',
  'overview.read': 'ดูภาพรวมระบบ', 'accounts.read': 'ดูข้อมูลบัญชีพื้นฐาน',
  'accounts.write': 'เพิ่มและแก้ไขบัญชีที่รองรับ (การลบต้องใช้ accounts.status ร่วมด้วย)', 'accounts.status': 'เปิด/ปิดบัญชีและลบเฉพาะบัญชีที่ไม่มีข้อมูลผูกพัน',
  'permissions.write': 'จัดการสิทธิ์ Super Admin', 'settings.write': 'แก้ไขค่าระบบที่อนุญาต',
  'audit.read': 'ดูประวัติการดำเนินการ',
});
const ALL_PERMISSIONS = Object.freeze(Object.keys(PERMISSIONS));
// Keep the established bootstrap grant unchanged; Final is explicitly assigned.
const BOOTSTRAP_PERMISSIONS = Object.freeze(ALL_PERMISSIONS.filter(key => key !== FINAL_EXAM_PERMISSION));
const GOVERNANCE = ['accounts.read', 'accounts.status', 'permissions.write'];
const SETTINGS = Object.freeze({
  'admin.page_size': { label: 'จำนวนบัญชีต่อหน้าเริ่มต้น', type: 'integer', min: 10, max: 100, default: 25, activation: 'immediate' },
  'coop.request_period': { label: 'ภาคการศึกษาที่เปิดรับคำร้องสหกิจศึกษา', type: 'academic_period', default: { academic_period_id: null }, activation: 'immediate' },
});
const fail = (message, status = 400) => { throw new WorkflowError(message, status); };
function developmentOnly(env = process.env) { if (env.NODE_ENV !== 'development') fail('Super Admin ยังไม่เปิดนอก Local Development ต้องมี Strong Authentication/MFA ก่อน', 403); }
function permissions(value) {
  if (!Array.isArray(value) || value.length > ALL_PERMISSIONS.length || new Set(value).size !== value.length || value.some(key => !Object.hasOwn(PERMISSIONS, key))) fail('Permission ไม่อยู่ใน allowlist');
  return [...value].sort();
}
function allowed(admin, permission) { return hasPermission(resolvePermissions(admin, 'super_admin'), permission); }
function requirePermission(admin, permission) { if (!allowed(admin, permission)) fail('ไม่มีสิทธิ์ดำเนินการนี้', 403); }
function strongPassword(value) {
  if (typeof value !== 'string' || value.length < 14 || Buffer.byteLength(value, 'utf8') > 72 || value.trim() !== value || /^(.)(\1)+$/u.test(value) || /123456789|password|qwerty/i.test(value)) fail('ใช้รหัสผ่านเฉพาะบัญชีอย่างน้อย 14 ตัวอักษร ไม่เกิน 72 UTF-8 bytes และไม่ใช้รหัสผ่านทั่วไป');
  return value;
}
function settingValue(key, value) {
  const spec = Object.hasOwn(SETTINGS, key) ? SETTINGS[key] : null;
  if (spec?.type === 'academic_period') {
    object(value, ['academic_period_id']);
    if (!Object.hasOwn(value, 'academic_period_id')) fail('กรุณาระบุภาคการศึกษาหรือปิดรับคำร้อง');
    if (value.academic_period_id !== null) uuid(value.academic_period_id, 'academic_period_id');
    return { academic_period_id: value.academic_period_id?.toLowerCase() ?? null };
  }
  if (!spec || !Number.isInteger(value) || value < spec.min || value > spec.max) fail('ค่าการตั้งค่าไม่อยู่ในช่วงที่อนุญาต');
  return value;
}
function privilegedBody(body, extra = []) {
  object(body, ['password', 'confirmed', ...extra]);
  if (body.confirmed !== true || typeof body.password !== 'string' || !body.password || Buffer.byteLength(body.password, 'utf8') > 72) fail('ต้องยืนยันการดำเนินการและรหัสผ่านปัจจุบัน');
  return body;
}
function listQuery(query, defaultLimit = 25) {
  object(query, ['search', 'role', 'active', 'page', 'limit', 'actor', 'major', 'year', 'department', 'position'], { empty: true });
  const integer = (value, fallback, max) => { if (value === undefined) return fallback; if (typeof value !== 'string' || !/^[1-9]\d{0,5}$/.test(value) || Number(value) > max) fail('Pagination ไม่ถูกต้อง'); return Number(value); };
  const page = integer(query.page, 1, 10000), limit = integer(query.limit, defaultLimit, 100);
  if (query.search !== undefined && (typeof query.search !== 'string' || query.search.length > 100)) fail('คำค้นหายาวเกินกำหนด');
  const role = query.role || 'all', active = query.active || 'all';
  if (!['all', 'student', 'teacher', 'project_advisor', 'department_head', 'department_staff', 'super_admin'].includes(role) || !['all', 'true', 'false'].includes(active)) fail('ตัวกรองไม่ถูกต้อง');
  const actor = query.actor === undefined ? 'all' : query.actor, major = query.major === undefined ? 'all' : query.major, year = query.year === undefined ? 'all' : query.year;
  if (!['all', 'student', 'teacher', 'department_staff', 'super_admin'].includes(actor) || !['all', 'IT', 'INE'].includes(major) || !['all', '1', '2', '3', '4'].includes(year)) fail('ตัวกรองประเภทบัญชี/สาขา/ชั้นปีไม่ถูกต้อง');
  const filterText = key => { const value = query[key]; if (value === undefined) return ''; if (typeof value !== 'string' || value.length > 255) fail('ตัวกรองภาควิชาหรือตำแหน่งไม่ถูกต้อง'); return value.trim(); };
  return { page, limit, offset: (page - 1) * limit, search: query.search?.trim() || '', role, active, actor, major, year, department: filterText('department'), position: filterText('position') };
}
const safeAdmin = row => ({ ...Object.fromEntries(['id', 'email', 'first_name', 'last_name', 'is_active', 'permissions', 'createdAt', 'updatedAt'].map(key => [key, row[key]])), effective_permissions: resolvePermissions(row, 'super_admin') });
module.exports = { PERMISSIONS, ALL_PERMISSIONS, BOOTSTRAP_PERMISSIONS, FINAL_EXAM_PERMISSION, GOVERNANCE, SETTINGS, fail, developmentOnly, permissions, allowed, requirePermission, strongPassword, settingValue, privilegedBody, listQuery, safeAdmin, object, text, uuid };
