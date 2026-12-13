const { Op, fn, col, where } = require('sequelize');
const p = require('./superAdmin.policy');
const { teacherValues } = require('../validators/staffTeachers.validator');
const { studentRegistrationValues } = require('../validators/studentRegistration.validator');
const passwordPolicy = require('./teacherPassword.policy');
const { credentialStamp, stampMatches } = require('./teacherAdminGrant.service');
function createSuperAdminManagement({ models: m, privileged, detail, publicDetail, expected, audit, protectGovernance, revokeTeacher }) {
  const db = m.sequelize;
  function notSelf(admin, type, id) {
    if (type === 'super_admin' && id === admin.id || type === 'teacher' && id === admin.teacher_id) p.fail('ไม่อนุญาตเปลี่ยนบทบาท ระงับ หรือลบบัญชีของตนเอง', 409);
  }
  async function create(claims, type, body) {
    if (!['student', 'teacher', 'department_staff'].includes(type)) p.fail('สร้าง Super Admin ผ่าน Teacher membership ของบัญชีเดิมเท่านั้น', 409);
    return privileged(claims, 'accounts.write', body, ['account'], async (admin, tx) => {
      for (const permission of ['accounts.read', 'permissions.write']) p.requirePermission(admin, permission);
      let values;
      if (type === 'student') values = studentRegistrationValues(body.account);
      else {
        p.object(body.account, ['first_name', 'last_name', 'email', 'department', ...(type === 'department_staff' ? ['password'] : [])]);
        const basic = teacherValues(Object.fromEntries(['first_name', 'last_name', 'email'].map(key => [key, body.account[key]])), true);
        if (!basic.email.endsWith('@itm.kmutnb.ac.th')) p.fail('กรุณาใช้อีเมลบุคลากร @itm.kmutnb.ac.th');
        values = { ...basic, department: p.text(body.account.department, 'department', 255) };
        if (type === 'teacher') { await passwordPolicy.requireRevocationStorage(m, tx); Object.assign(values, { is_department_head: false, status: 'active', password: passwordPolicy.INITIAL_TEACHER_PASSWORD }); }
        else Object.assign(values, { is_active: true, password: p.strongPassword(body.account.password) });
      }
      if (type === 'student') p.strongPassword(values.password);
      // Serialize cross-actor email checks with all account writers. No email
      // auto-linking, token minting or switching the caller's identity.
      await db.query('LOCK TABLE public.students, public.teachers, public.department_staffs, public.super_admins IN SHARE ROW EXCLUSIVE MODE', { transaction: tx });
      for (const Model of [m.Student, m.Teacher, m.DepartmentStaff, m.SuperAdmin]) {
        if (await Model.findOne({ where: where(fn('lower', col('email')), values.email), attributes: ['id'], transaction: tx })) p.fail('อีเมลนี้มีบัญชีในระบบแล้ว ไม่สร้าง Actor ซ้ำ', 409);
      }
      const Model = { student: m.Student, teacher: m.Teacher, department_staff: m.DepartmentStaff }[type];
      const row = await Model.create(values, { transaction: tx });
      await m.AdminAccountControl.create({ actor_type: type, actor_id: row.id }, { transaction: tx });
      await audit(admin, 'account.create', type, row.id, { created: true }, tx);
      return { ...publicDetail(await detail(type, row.id, tx)), ...(type === 'teacher' ? { activation: 'password_change_required' } : {}) };
    });
  }
  async function roles(claims, type, id, body, version) {
    return privileged(claims, 'permissions.write', body, ['role', 'enabled', 'teacher_id', 'target_password'], async (admin, tx) => {
      p.requirePermission(admin, 'accounts.read'); notSelf(admin, type, id);
      if (typeof body.enabled !== 'boolean') p.fail('ต้องระบุการให้หรือถอดบทบาท');
      if (!['student', 'teacher'].includes(type)) p.fail('Fixed Actor นี้ไม่รองรับการย้ายประเภทบัญชี', 409);
      if (type === 'teacher') await db.query('LOCK TABLE public.students IN EXCLUSIVE MODE', { transaction: tx });
      await db.query('LOCK TABLE public.teachers IN SHARE ROW EXCLUSIVE MODE', { transaction: tx });
      const current = await detail(type, id, tx); expected(current.version, version);
      if (type === 'student') {
        p.requirePermission(admin, 'accounts.write');
        if (body.role === 'project_advisor') p.fail('ที่ปรึกษาโครงการต้องผ่านคำขอของนักศึกษาและการยอมรับของอาจารย์ ไม่มอบหมายข้ามกระบวนการนี้', 409);
        if (body.role !== 'class_advisor') p.fail('บทบาทนี้ไม่ใช่ความสัมพันธ์ที่นักศึกษารองรับ');
        if (await m.CoopRequest.count({ where: { student_id: id, status: { [Op.notIn]: ['cancelled', 'rejected'] } }, transaction: tx })) p.fail('มีคำร้องหรือประวัติที่ยังใช้งาน ต้องรักษาขอบเขตที่ปรึกษาเดิม', 409);
        let teacherId = null;
        if (body.enabled) { p.uuid(body.teacher_id); const teacher = await m.Teacher.findByPk(body.teacher_id, { transaction: tx, lock: tx.LOCK.SHARE });
          if (!teacher || teacher.status !== 'active' || (await m.AdminAccountControl.findOne({ where: { actor_type: 'teacher', actor_id: teacher.id }, transaction: tx }))?.enabled === false) p.fail('อาจารย์ไม่พร้อมรับการมอบหมาย', 409); teacherId = teacher.id; }
        if (teacherId === current.row.advisor_teacher_id) p.fail('การมอบหมายตรงกับปัจจุบันแล้ว', 409);
        const before = current.row.advisor_teacher_id;
        await require('./coopClassAdvisor.service').assertClassAdvisorChange(m, id, tx);
        await current.row.update({ advisor_teacher_id: teacherId, profile_data_revision: Number(current.row.profile_data_revision) + 1 }, { transaction: tx });
        await require('./coopClassAdvisor.service').recordClassAdvisorChange(m, current.row, before, { actor_admin_id: admin.id }, tx);
        await audit(admin, 'account.roles', type, id, { advisor_teacher_id: { before: before ?? null, after: teacherId } }, tx);
      } else if (body.role === 'department_head') {
        if (current.row.is_department_head === body.enabled) p.fail('บทบาทตรงกับปัจจุบันแล้ว', 409);
        if (!current.row.department?.trim()) p.fail('ต้องมีภาควิชาจริงก่อนกำหนดหัวหน้าภาค', 409);
        if (body.enabled) {
          if (!current.data.active || current.grant?.is_active) p.fail('บัญชีต้องใช้งานอยู่และไม่มี Admin membership ที่เปิดใช้งาน', 409);
          await passwordPolicy.requireChangedPassword(current.row);
          if (await m.Teacher.count({ where: { department: current.row.department, is_department_head: true, id: { [Op.ne]: id } }, transaction: tx })) p.fail('ภาควิชามีหัวหน้าภาคอยู่แล้ว ไม่แทนที่บัญชีเดิมอัตโนมัติ', 409);
        } else {
          const teachers = await m.Teacher.findAll({ where: { department: current.row.department }, attributes: ['id'], transaction: tx });
          if (await m.CoopRequest.count({ where: { status: 'department_head_review' }, include: [{ model: m.Student, as: 'student', required: true, where: { advisor_teacher_id: { [Op.in]: teachers.map(row => row.id) } } }], transaction: tx })) p.fail('มีคำร้องรอหัวหน้าภาค ต้องจัดการก่อนถอดบทบาท', 409);
        }
        await current.row.update({ is_department_head: body.enabled }, { transaction: tx }); await revokeTeacher(id, tx);
        await audit(admin, 'account.roles', type, id, { is_department_head: { before: !body.enabled, after: body.enabled } }, tx);
      } else if (body.role === 'super_admin') {
        if (body.enabled) {
          if (!current.data.active || current.row.is_department_head) p.fail('ต้องใช้ Teacher ที่ใช้งานอยู่และไม่เป็น Head ตาม Identity policy เดิม', 409);
          p.strongPassword(body.target_password); await passwordPolicy.requireChangedPassword(current.row);
          if (!await current.row.comparePassword(body.target_password)) p.fail('ยืนยันรหัสผ่านเจ้าของ Teacher ไม่สำเร็จ', 403);
          if (current.grant && (await m.AdminAccountControl.findOne({ where: { actor_type: 'super_admin', actor_id: current.grant.id }, transaction: tx }))?.enabled === false) p.fail('Membership ถูกระงับจาก Account Control ต้องแก้สถานะผ่านกระบวนการเดิมก่อน', 409);
          const stamp = credentialStamp(current.row);
          if (current.grant) { if (current.grant.is_active && stampMatches(current.grant, current.row)) p.fail('บัญชีมีบทบาท Super Admin อยู่แล้ว', 409); await current.grant.update({ is_active: true, credential_stamp: stamp, session_version: current.grant.session_version + 1 }, { transaction: tx }); }
          else await m.SuperAdmin.create({ teacher_id: id, credential_stamp: stamp, is_active: true, permissions: [] }, { transaction: tx });
        } else { if (!current.grant?.is_active) p.fail('บัญชีไม่มีบทบาท Super Admin ที่เปิดอยู่', 409); await current.grant.update({ is_active: false, session_version: current.grant.session_version + 1 }, { transaction: tx }); }
        await revokeTeacher(id, tx); await protectGovernance(tx);
        await audit(admin, 'membership.status', type, id, { enabled: { before: !body.enabled, after: body.enabled } }, tx);
      } else p.fail('ไม่รองรับบทบาทนี้');
      await protectGovernance(tx);
      return publicDetail(await detail(type, id, tx));
    });
  }
  return { create, roles, notSelf };
}
module.exports = { createSuperAdminManagement };
