import { saveStudentSession, clearStudentSession } from "./studentAuthStorage.js";
import { saveRoleSession, clearRoleSession } from "./roleAuthStorage.js";

export const destinations = {
  student: "/src/student_coop/student_coop.html", teacher: "/src/teacher_coop/teacher_coop.html",
  department_head: "/src/department_head/department_head.html", department_staff: "/src/department_staff/department_staff.html",
  super_admin: '/src/super_admin/super_admin.html',
};
export function acceptLoginSession(result, { remember = false, saveStudent = saveStudentSession,
  saveRole = saveRoleSession, clearStudent = clearStudentSession, clearRole = clearRoleSession } = {}) {
  const forced = result?.role === 'teacher' && result.must_change_password === true;
  const destination = forced ? '/src/teacher_coop/first_password_change.html' : destinations[result?.role];
  if (!Object.hasOwn(destinations, result?.role) || result.redirect !== destination
    || typeof result.token !== "string" || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(result.token)) throw new Error("ข้อมูลเข้าสู่ระบบไม่ถูกต้อง");
  let header, claims;
  try {
    [header, claims] = result.token.split(".").slice(0, 2).map(part => JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/"))));
  } catch { throw new Error("ข้อมูลเข้าสู่ระบบไม่ถูกต้อง"); }
  const type = result.role === "student" ? "student" : result.role === "department_staff" ? "department_staff" : result.role === 'super_admin' ? 'super_admin' : "teacher";
  if (header.alg !== "HS256" || claims.actor_type !== type || claims.role !== result.role
    || (result.actor_type !== undefined && result.actor_type !== type)
    || typeof claims.id !== "string" || !claims.id || !Number.isFinite(claims.exp) || claims.exp * 1000 <= Date.now()) throw new Error("ข้อมูลเข้าสู่ระบบหมดอายุหรือไม่ถูกต้อง");
  const profile = type === "student" ? result.data : type === "teacher" ? result.teacher : type === 'super_admin' ? result.admin : result.staff;
  if (profile?.id !== claims.id || (type === "student" && (typeof claims.student_id !== "string" || !claims.student_id || profile.student_id !== claims.student_id))
    || (type === "teacher" && (claims.teacher_id !== claims.id || profile.status !== "active"
      || (profile.is_department_head === true) !== (result.role === "department_head") || (result.role === "department_head" && !profile.department?.trim())))
    || (type === "department_staff" && (claims.staff_id !== claims.id || profile.is_active !== true))
    || (type === 'super_admin' && (claims.super_admin_id !== claims.id || profile.is_active !== true || !Number.isInteger(claims.session_version) || claims.session_version < 0))) throw new Error("บัญชีนี้ไม่มีสิทธิ์เข้าใช้งาน");
  // Revoke other actor sessions through the same generation event. Draft keys
  // are untouched. Only the selected, server-authorized actor gets a token.
  clearStudent(); clearRole("teacher"); clearRole("department_staff"); clearRole('super_admin');
  if (type === "student") saveStudent({ token: result.token, student: profile, remember });
  else saveRole(type, { token: result.token, profile, remember });
  // Only a fixed Student panel can follow a login request; never accept a URL.
  if (result.role === "student" && typeof window !== "undefined"
    && new URLSearchParams(window.location?.search || "").get("next") === "student-job-search") return `${destination}#panel-job-matching`;
  return destination;
}
