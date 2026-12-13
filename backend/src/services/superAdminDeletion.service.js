const fs = require('node:fs/promises');
const path = require('node:path');
const { QueryTypes } = require('sequelize');
const p = require('./superAdmin.policy');
const storage = require('../config/storage');
const TABLES = { student: 'students', teacher: 'teachers', department_staff: 'department_staffs', super_admin: 'super_admins' };
const quote = value => '"' + value.replace(/"/g, '""') + '"';
function createSuperAdminDeletion({ models: m, privileged, detail, expected, audit, protectGovernance, notSelf }) {
  const db = m.sequelize;
  const teacherInspector = require('./staffTeacherDeletion.service').createStaffTeacherDeletionInspector(m);
  const select = (sql, replacements, transaction) => db.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
  function table(type) { if (!Object.hasOwn(TABLES, type)) p.fail('ประเภทบัญชีไม่ถูกต้อง'); return TABLES[type]; }
  async function references(type, transaction) {
    return select(`SELECT con.oid::text AS id,ns.nspname AS schema_name,c.relname AS table_name,
      array_agg(a.attname::text ORDER BY pair.ord) AS columns,array_agg(pa.attname::text ORDER BY pair.ord) AS targets
      FROM pg_constraint con JOIN pg_class c ON c.oid=con.conrelid JOIN pg_namespace ns ON ns.oid=c.relnamespace
      CROSS JOIN LATERAL unnest(con.conkey,con.confkey) WITH ORDINALITY AS pair(child,parent,ord)
      JOIN pg_attribute a ON a.attrelid=con.conrelid AND a.attnum=pair.child
      JOIN pg_attribute pa ON pa.attrelid=con.confrelid AND pa.attnum=pair.parent
      WHERE con.contype='f' AND con.confrelid=to_regclass(:target)
      GROUP BY con.oid,ns.nspname,c.relname ORDER BY ns.nspname,c.relname,con.oid`, { target: 'public.' + table(type) }, transaction);
  }
  async function storageBlockers(type, id, record) {
    const blockers = [];
    if (record.profile_image) blockers.push({ kind: 'storage', message: 'บัญชียังอ้างอิงรูปโปรไฟล์ ต้องรักษาไฟล์และข้อมูลอ้างอิง' });
    const roots = type === 'student' ? [storage.getStudentStoragePaths(id).root, storage.resolveStoragePath(`co09/${id}`)]
      : type === 'teacher' ? [storage.resolveStoragePath(`teachers/${id}`)] : [];
    async function empty(directory) {
      // Walk only the known owner roots. Symlinks, files, missing parent proofs
      // and any read failure block deletion; this service never unlinks files.
      try {
        const stat = await fs.lstat(directory);
        if (!stat.isDirectory() || stat.isSymbolicLink()) return false;
        const [real, realRoot] = await Promise.all([fs.realpath(directory), fs.realpath(storage.STORAGE_ROOT)]);
        const relative = path.relative(realRoot, real);
        if (!relative || relative.startsWith('..') || path.isAbsolute(relative) || relative !== path.relative(storage.STORAGE_ROOT, directory)) return false;
        for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
          if (!entry.isDirectory() || entry.isSymbolicLink() || !await empty(path.join(directory, entry.name))) return false;
        }
        return true;
      } catch (error) {
        if (error.code !== 'ENOENT') return false;
        // An absent owner directory is safe only under an existing, canonical
        // storage root. Do not mistake an unavailable storage mount for empty.
        try {
          const realRoot = await fs.realpath(storage.STORAGE_ROOT);
          if (!(await fs.stat(realRoot)).isDirectory()) return false;
          let parent = path.dirname(directory);
          while (parent !== storage.STORAGE_ROOT) {
            try { const stat = await fs.lstat(parent), real = await fs.realpath(parent); return stat.isDirectory() && !stat.isSymbolicLink() && path.relative(realRoot, real) === path.relative(storage.STORAGE_ROOT, parent); }
            catch (parentError) { if (parentError.code !== 'ENOENT') return false; parent = path.dirname(parent); }
          }
          return true;
        } catch { return false; }
      }
    }
    for (const root of roots) if (!await empty(root)) blockers.push({ kind: 'storage', message: 'พบไฟล์หรือยังยืนยันพื้นที่จัดเก็บของบัญชีไม่ได้ ระบบไม่ลบไฟล์และไม่บังคับลบบัญชี' });
    return blockers;
  }
  async function inspect(type, id, transaction, locked = false, admin) {
    p.uuid(id); const target = table(type);
    if (locked) {
      // The parent table lock also prevents adding new FKs while inspecting.
      await db.query(`LOCK TABLE public.${quote(target)} IN SHARE ROW EXCLUSIVE MODE`, { transaction });
    }
    const refs = await references(type, transaction);
    if (locked) for (const name of [...new Set(refs.map(ref => `${quote(ref.schema_name)}.${quote(ref.table_name)}`))].sort()) await db.query(`LOCK TABLE ${name} IN SHARE ROW EXCLUSIVE MODE`, { transaction });
    const current = await detail(type, id, transaction), blockers = [];
    if (admin) notSelf(admin, type, id);
    // Schema is verified by db:verify. Inspect live dependents here; native FKs
    // remain authoritative rather than repeating the Model/schema comparator.
    if (type === 'teacher') {
      const teacherPlan = await teacherInspector.inspect({ row: current.row, control: current.control,
        data: { protected: !!current.row.is_department_head || !!current.grant } }, transaction, locked, { adminDeletion: true });
      for (const item of teacherPlan.blockers) if (!blockers.some(existing => existing.message === item.message)) blockers.push(item);
    }
    if (type === 'student' && (current.row.advisor_teacher_id || current.row.coop_advisor_teacher_id)) blockers.push({ kind: 'relationship', message: 'บัญชีนักศึกษายังมีการมอบหมายอาจารย์ที่ปรึกษา เก็บความสัมพันธ์เดิมไว้และใช้การระงับบัญชีแทนการลบ' });
    for (const ref of refs) {
      const join = ref.columns.map((column, index) => `c.${quote(column)}=p.${quote(ref.targets[index])}`).join(' AND ');
      const [result] = await select(`SELECT count(*)::int AS count FROM ${quote(ref.schema_name)}.${quote(ref.table_name)} c JOIN public.${quote(target)} p ON ${join} WHERE p.id=:id`, { id }, transaction);
      if (result.count) blockers.push({ kind: 'relationship', table: ref.table_name, count: result.count, message: `มีข้อมูลที่ต้องเก็บใน ${ref.table_name} ${result.count} รายการ ไม่ลบแบบ Cascade หรือถอด Ownership` });
    }
    const triggers = await select(`SELECT tgname FROM pg_trigger WHERE tgrelid=to_regclass(:target) AND NOT tgisinternal AND tgenabled<>'D' AND (tgtype & 8)=8`, { target: 'public.' + target }, transaction);
    if (triggers.length) blockers.push({ kind: 'trigger', message: 'มี Delete Trigger ที่ยังไม่ได้กำหนดกระบวนการลบอย่างปลอดภัย ไม่ปิดหรือข้าม Trigger' });
    blockers.push(...await storageBlockers(type, id, current.row));
    return { current, blockers, allowed: !blockers.length, confirm_identifier: current.data.email || current.data.student_id || current.data.id, version: current.version };
  }
  async function plan(claims, type, id) {
    // Route auth is repeated here, including a same-identity guard, before
    // revealing dependency counts. No plan endpoint performs writes or cleanup.
    const { resolveAdminPrincipal } = require('./teacherAdminGrant.service');
    if (!Number.isFinite(claims?.exp) || claims.exp <= Date.now() / 1000) p.fail('Admin Session หมดอายุ กรุณาเข้าสู่ระบบใหม่', 401);
    const admin = await resolveAdminPrincipal(m, claims); if (!admin) p.fail('Admin Session ถูกเพิกถอนแล้ว', 401);
    for (const permission of ['accounts.read', 'accounts.write', 'accounts.status', 'permissions.write']) p.requirePermission(admin, permission);
    notSelf(admin, type, id);
    const { current, ...result } = await inspect(type, id);
    const latest = await resolveAdminPrincipal(m, claims);
    if (!latest || claims.exp <= Date.now() / 1000) p.fail('Admin Session เปลี่ยนหรือหมดอายุ กรุณาเข้าสู่ระบบใหม่', 401);
    for (const permission of ['accounts.read', 'accounts.write', 'accounts.status', 'permissions.write']) p.requirePermission(latest, permission);
    return { ...result, account: Object.fromEntries(['id', 'actor_type', 'role', 'first_name', 'last_name', 'email', 'student_id'].filter(key => current.data[key] !== undefined).map(key => [key, current.data[key]])) };
  }
  async function remove(claims, type, id, body, version) {
    return privileged(claims, 'accounts.status', body, ['confirm_identifier'], async (admin, transaction) => {
      for (const permission of ['accounts.read', 'accounts.write', 'permissions.write']) p.requirePermission(admin, permission);
      await db.query("SET LOCAL statement_timeout = '15s'", { transaction });
      notSelf(admin, type, id);
      // All relationships (including CASCADE/SET NULL and composite FKs) must
      // have zero dependents under locks. No account-owned data is purged.
      const plan = await inspect(type, id, transaction, true, admin); expected(plan.version, version);
      if (typeof body.confirm_identifier !== 'string' || body.confirm_identifier !== plan.confirm_identifier) p.fail('ข้อความยืนยันไม่ตรงกับบัญชีที่จะลบ');
      if (!plan.allowed) { const error = Object.assign(Error('ไม่สามารถลบถาวรได้: ' + plan.blockers.map(item => item.message).join(' · ')), { status: 409 }); throw error; }
      const now = Math.floor(Date.now() / 1000);
      const [control] = await m.AdminAccountControl.findOrCreate({ where: { actor_type: type, actor_id: id }, transaction });
      await control.update({ enabled: false, revoked_before: Math.max(Number(control.revoked_before), now), version: control.version + 1 }, { transaction });
      await plan.current.row.destroy({ transaction });
      await protectGovernance(transaction);
      // Keep the UUID target in append-only Audit and retain the revocation
      // tombstone. No hashes, emails, passwords or deleted profile in payload.
      await audit(admin, 'account.delete', type, id, { deleted: true, preserved_audit: true, files_deleted: false }, transaction);
      return { deleted: true, mode: 'hard_delete', preserved_audit: true, files_deleted: false };
    });
  }
  return { deletionPlan: plan, remove };
}
module.exports = { createSuperAdminDeletion };
