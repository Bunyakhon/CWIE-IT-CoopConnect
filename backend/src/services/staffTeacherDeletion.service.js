const fs = require('node:fs/promises');
const path = require('node:path');
const { QueryTypes } = require('sequelize');
const storage = require('../config/storage');
const quote = name => '"' + name.replace(/"/g, '""') + '"';

// Shared conservative Teacher preflight. All references/files are retained.
// Both roles use live dependency checks without a per-account clearance.
function createStaffTeacherDeletionInspector(m, durableAudit) {
  const select = (sql, replacements, transaction) => m.sequelize.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
  async function inspect(state, transaction, locked = false, { adminDeletion = false } = {}) {
    const { row, data } = state, id = row.id, blockers = [];
    const block = (kind, message, extra = {}) => {
      const previous = blockers.find(item => item.kind === kind && item.message === message);
      if (!previous) blockers.push({ kind, message, ...extra });
      else if (extra.count) previous.count = (previous.count || 0) + extra.count;
    };
    if (row.status !== 'inactive') block('status', 'ต้องปิดใช้งานบัญชีก่อนพิจารณาลบถาวร');
    if (data.protected) block('protected', 'บัญชีหัวหน้าภาควิชาหรือผู้ดูแลระบบอ่านได้เท่านั้น');
    if (!adminDeletion && state.control?.enabled !== true) block('control', data.account_control_condition === 'central_hold'
      ? 'มีการระงับจากส่วนกลาง เจ้าหน้าที่ไม่มีสิทธิ์ลบบัญชีนี้'
      : 'ยังยืนยันข้อมูลควบคุมบัญชีไม่ได้ ต้องให้ผู้ดูแลตรวจสอบก่อนลบ');
    const refs = await select(`SELECT con.oid::text AS id, con.convalidated, ns.nspname AS schema_name, c.relname AS table_name,
      array_agg(a.attname::text ORDER BY pair.ord) AS columns, array_agg(pa.attname::text ORDER BY pair.ord) AS targets
      FROM pg_constraint con JOIN pg_class c ON c.oid=con.conrelid JOIN pg_namespace ns ON ns.oid=c.relnamespace
      CROSS JOIN LATERAL unnest(con.conkey,con.confkey) WITH ORDINALITY AS pair(child,parent,ord)
      JOIN pg_attribute a ON a.attrelid=con.conrelid AND a.attnum=pair.child
      JOIN pg_attribute pa ON pa.attrelid=con.confrelid AND pa.attnum=pair.parent
      WHERE con.contype='f' AND con.confrelid=to_regclass('public.teachers')
      GROUP BY con.oid,con.convalidated,ns.nspname,c.relname ORDER BY ns.nspname,c.relname,con.oid`, {}, transaction);
    const columns = await select(`SELECT c.table_name,c.column_name,c.data_type FROM information_schema.columns c
      JOIN information_schema.tables t ON t.table_schema=c.table_schema AND t.table_name=c.table_name
      WHERE c.table_schema='public' AND t.table_type='BASE TABLE'`, {}, transaction);
    // These are retained evidence/tombstones, not disposable account dependents.
    const retainedTables = new Set(['admin_account_controls','admin_audit_logs','staff_account_audit_logs','staff_teacher_retention_clearances']);
    const appColumns = columns.filter(c => !retainedTables.has(c.table_name) && !(c.table_name === 'teachers' && c.column_name === 'id')
      && (['uuid','ARRAY','json','jsonb'].includes(c.data_type) || /_id$|_by$/.test(c.column_name)));
    if (locked) {
      const tables = new Set(refs.map(r => `${quote(r.schema_name)}.${quote(r.table_name)}`));
      for (const c of appColumns) tables.add(`public.${quote(c.table_name)}`);
      // Stabilize application data and retained evidence until the final
      // dependency recheck and deletion commit.
      const publicTables = await select(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relkind IN ('r','p')`, {}, transaction);
      for (const table of publicTables) tables.add(`public.${quote(table.relname)}`);
      for (const table of retainedTables) if (columns.some(c => c.table_name === table)) tables.add(`public.${quote(table)}`);
      for (const table of [...tables].sort()) await m.sequelize.query(`LOCK TABLE ${table} IN SHARE ROW EXCLUSIVE MODE`, { transaction });
    }
    const readiness = adminDeletion ? null : await durableAudit.ready(transaction);
    if (!adminDeletion && !readiness.audit) block('audit', 'Staff Durable Audit ยังไม่พร้อม ต้องอนุมัติและติดตั้ง Schema พร้อมข้อกำหนด Append-only');
    const [visibility] = await select(`SELECT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE c.relrowsecurity AND (n.nspname='public' OR c.oid IN (SELECT conrelid FROM pg_constraint
        WHERE contype='f' AND confrelid=to_regclass('public.teachers')))) AS restricted`, {}, transaction);
    if (visibility.restricted) block('schema', 'มีข้อจำกัดการมองเห็นข้อมูลที่ยังยืนยันความสัมพันธ์ทั้งหมดไม่ได้');
    // Inspect live retained data; schema definition verification belongs to db:verify.
    for (const ref of refs) {
      if (!ref.convalidated) block('schema', 'มี Foreign Key ที่ยังไม่ยืนยันความสมบูรณ์ จึงไม่อนุญาตให้ลบ');
      const join = ref.columns.map((column, i) => `c.${quote(column)}=p.${quote(ref.targets[i])}`).join(' AND ');
      const [result] = await select(`SELECT count(*)::int AS count FROM ${quote(ref.schema_name)}.${quote(ref.table_name)} c
        JOIN public.teachers p ON ${join} WHERE p.id=:id`, { id }, transaction);
      if (result.count) block(ref.table_name === 'google_identities' ? 'identity' : 'relationship',
        ref.table_name === 'google_identities' ? 'บัญชียังมี Google Identity ที่ต้องรักษาไว้จนกว่านโยบายลบจะได้รับอนุมัติ'
          : 'พบความสัมพันธ์หรือประวัติที่อ้างอิงบัญชีนี้ ต้องเก็บข้อมูลไว้และใช้การปิดใช้งานแทน', { count: result.count });
    }
    // IDs in polymorphic actors, document approvals and JSON snapshots need not
    // have an FK. Return only presence/counts, never snapshots or another actor.
    for (const c of appColumns) {
      const [result] = await select(`SELECT EXISTS(SELECT 1 FROM public.${quote(c.table_name)}
        WHERE lower(CAST(${quote(c.column_name)} AS text)) LIKE :pattern) AS present`, { pattern: `%${id.toLowerCase()}%` }, transaction);
      if (result.present) block(['json','jsonb'].includes(c.data_type) ? 'snapshot' : 'application',
        'พบข้อมูลอ้างอิงบัญชีในประวัติ การอนุมัติ Snapshot หรือสถานะยืนยันตัวตน ต้องเก็บรักษาไว้');
    }
    const triggers = await select(`SELECT tgname FROM pg_trigger WHERE tgrelid=to_regclass('public.teachers')
      AND NOT tgisinternal AND tgenabled<>'D' AND (tgtype & 8)=8`, {}, transaction);
    if (triggers.length) block('trigger', 'มีข้อกำหนดการลบจากฐานข้อมูลที่ต้องรักษา ระบบไม่ปิดหรือข้ามข้อกำหนดนี้');
    const [rules] = await select(`SELECT EXISTS(SELECT 1 FROM pg_rewrite WHERE ev_class=to_regclass('public.teachers')
      AND ev_type='4') AS present`, {}, transaction);
    if (rules.present) block('trigger', 'มี Delete Rule ที่ยังไม่รองรับการลบอย่างปลอดภัย ระบบไม่ปิดหรือข้ามข้อกำหนดนี้');
    const imageColumn = columns.some(c => c.table_name === 'teachers' && c.column_name === 'profile_image');
    if (imageColumn) {
      const [image] = await select('SELECT profile_image IS NOT NULL AS present FROM public.teachers WHERE id=:id', { id }, transaction);
      if (image?.present) block('storage', 'บัญชียังมีรูปโปรไฟล์ที่ต้องเก็บไว้ตามนโยบายเดิม');
    }
    const owner = storage.resolveStoragePath(`teachers/${id}`);
    try {
      const root = await fs.realpath(storage.STORAGE_ROOT);
      async function retained(directory) {
        const stat = await fs.lstat(directory), real = await fs.realpath(directory);
        if (stat.isSymbolicLink() || !stat.isDirectory() || path.relative(root, real) !== path.relative(storage.STORAGE_ROOT, directory)) return true;
        for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
          if (!entry.isDirectory() || entry.isSymbolicLink()) return true;
          try { if (await retained(path.join(directory, entry.name))) return true; } catch { return true; }
        }
        return false;
      }
      try { if (await retained(owner)) block('storage', 'พบไฟล์ของบัญชีที่ยังต้องรักษาไว้ ระบบไม่ลบไฟล์เพื่อบังคับลบบัญชี'); }
      catch (error) {
        if (error.code !== 'ENOENT') throw error;
        // Prove existing ancestors are canonical, not an unavailable mount/symlink.
        let parent = path.dirname(owner);
        while (parent !== storage.STORAGE_ROOT) {
          try { const stat = await fs.lstat(parent); if (!stat.isDirectory() || stat.isSymbolicLink() || path.relative(root, await fs.realpath(parent)) !== path.relative(storage.STORAGE_ROOT, parent)) throw Error('Unverified owner root'); break; }
          catch (parentError) { if (parentError.code !== 'ENOENT') throw parentError; parent = path.dirname(parent); }
        }
      }
    } catch { block('storage', 'ยังยืนยันพื้นที่จัดเก็บส่วนตัวของบัญชีไม่ได้ จึงไม่อนุญาตให้ลบ'); }
    const checks = [
      ['status','บัญชีปิดใช้งานแล้ว',['status']], ['protected','อยู่ในขอบเขตและไม่ใช่บัญชีที่ได้รับการป้องกัน',['protected']],
      ['control','ข้อมูลควบคุมบัญชีไม่มีการระงับที่เจ้าหน้าที่ปลดไม่ได้',['control']],
      ['audit','Durable Audit พร้อมใช้งาน',['audit']],
      ['schema','ยืนยัน Schema และข้อกำหนดการลบ',['schema','trigger']],
      ['dependencies','ไม่มีความสัมพันธ์ ประวัติ หรือข้อมูลยืนยันตัวตนที่ต้องเก็บ',['relationship','identity','application','snapshot']],
      ['storage','ไม่มีรูปหรือไฟล์ส่วนตัวที่ต้องเก็บ',['storage']],
    ].filter(([kind]) => !adminDeletion || !['control','audit'].includes(kind)).map(([kind, label, kinds]) => ({ kind, label, passed: !blockers.some(item => kinds.includes(item.kind)),
      reasons: blockers.filter(item => kinds.includes(item.kind)).map(item => item.message) }));
    return { id, department: row.department, status: row.status, allowed: blockers.length === 0, ...(adminDeletion ? {} : { durable_audit_available: readiness.audit }),
      checks, blockers, cleanup: { status: 'not_started', files_deleted: false },
      retained_resources: ['revocation_tombstone','admin_audit','staff_audit','retention_clearance','private_bytes_if_staged'], recommendation: blockers.length ? 'deactivate' : null };
  }
  return { inspect };
}
module.exports = { createStaffTeacherDeletionInspector };
