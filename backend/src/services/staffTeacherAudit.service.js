const { randomUUID } = require('node:crypto');
const { QueryTypes } = require('sequelize');
const { WorkflowError } = require('../validators/roleWorkflow.validator');
const { guardBody, revisionBody } = require('../db/staffTeacherAuditIntegrity');
const { createAuditService } = require('./audit.service');
const AUDIT = 'staff_account_audit_logs', RETENTION = 'staff_teacher_retention_clearances';
const unavailable = () => Object.assign(new WorkflowError('ยังไม่พร้อมบันทึก Audit ของเจ้าหน้าที่ กรุณาให้ผู้ดูแลอนุมัติและติดตั้ง Staff Audit Schema ก่อนดำเนินการ', 503), { code: 'STAFF_AUDIT_NOT_READY' });
function createStaffTeacherAudit(m) {
  const audit = createAuditService(m);
  const select = (sql, replacements, transaction) => m.sequelize.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
  async function tableReady(table, transaction) {
    const Model = table === AUDIT ? m.StaffAccountAuditLog : m.StaffTeacherRetentionClearance;
    if (!Model) return false;
    const columns = await select(`SELECT column_name,udt_name,is_nullable,character_maximum_length FROM information_schema.columns
      WHERE table_schema='public' AND table_name=:table`, { table }, transaction);
    const expected = table === AUDIT ? { id: 'uuid', actor_id: 'uuid', actor_type: 32, target_id: 'uuid', department: 255,
      action: 80, request_id: 'uuid', result: 16, reason: 80, changes: 'jsonb', created_at: 'timestamptz' }
      : { id: 'uuid', target_id: 'uuid', department: 255, teacher_updated_at: 'timestamptz', control_version: 'int4',
        control_revoked_before: 'int8', policy_code: 80, dependency_revision: 64, approved_by: 'uuid', created_at: 'timestamptz' };
    if (columns.length !== Object.keys(expected).length || columns.some(c => c.is_nullable !== (table === AUDIT && c.column_name === 'department' ? 'YES' : 'NO')
      || (typeof expected[c.column_name] === 'number' ? c.udt_name !== 'varchar' || c.character_maximum_length !== expected[c.column_name] : c.udt_name !== expected[c.column_name]))) return false;
    const [relation] = await select(`SELECT c.relkind,c.relrowsecurity,has_table_privilege(c.oid,'SELECT') AS readable,
      has_table_privilege(c.oid,'INSERT') AS writable FROM pg_class c WHERE c.oid=to_regclass(:name)`, { name: `public.${table}` }, transaction);
    if (!relation || relation.relkind !== 'r' || relation.relrowsecurity || !relation.readable || table === AUDIT && !relation.writable) return false;
    const constraints = await select(`SELECT con.contype,con.conname,con.convalidated,con.confdeltype,con.confupdtype,
      con.confrelid::regclass::text AS referenced_table,
      ARRAY(SELECT a.attname::text FROM unnest(con.conkey) WITH ORDINALITY k(n,ord)
        JOIN pg_attribute a ON a.attrelid=con.conrelid AND a.attnum=k.n ORDER BY k.ord) AS columns,
      ARRAY(SELECT a.attname::text FROM unnest(con.confkey) WITH ORDINALITY k(n,ord)
        JOIN pg_attribute a ON a.attrelid=con.confrelid AND a.attnum=k.n ORDER BY k.ord) AS target_columns
      FROM pg_constraint con WHERE con.conrelid=to_regclass(:name)`, { name: `public.${table}` }, transaction);
    const exactColumns = (c, names) => Array.isArray(c.columns) && c.columns.join(',') === names;
    if (!constraints.some(c => c.contype === 'p' && exactColumns(c, 'id'))) return false;
    if (table === AUDIT) {
      const [index] = await select(`SELECT EXISTS(SELECT 1 FROM pg_index i
        WHERE i.indrelid=to_regclass('public.staff_account_audit_logs') AND i.indisunique AND i.indisvalid AND i.indisready
          AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnkeyatts=1
          AND (SELECT a.attname FROM pg_attribute a WHERE a.attrelid=i.indrelid AND a.attnum=i.indkey[0])='request_id') AS ready`, {}, transaction);
      if (!index.ready) return false;
    }
    const fks = constraints.filter(c => c.contype === 'f'), actor = table === AUDIT ? 'actor_id' : 'approved_by';
    if (fks.length !== 1 || !fks[0].convalidated || !exactColumns(fks[0], actor) || fks[0].target_columns?.join(',') !== 'id'
      || ![table === AUDIT ? 'department_staffs' : 'super_admins', table === AUDIT ? 'public.department_staffs' : 'public.super_admins'].includes(fks[0].referenced_table)
      || fks[0].confdeltype !== 'r' || fks[0].confupdtype !== 'r') return false;
    if (!constraints.some(c => c.contype === 'c' && c.convalidated && c.conname === (table === AUDIT ? 'staff_account_audit_values' : 'staff_teacher_retention_values'))) return false;
    const triggers = await select(`SELECT t.tgname,t.tgtype,t.tgenabled,t.tgnargs,t.tgqual IS NULL AS unqualified,
      p.prosrc,p.prosecdef,l.lanname FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_language l ON l.oid=p.prolang
      WHERE t.tgrelid=to_regclass(:name) AND NOT t.tgisinternal AND t.tgfoid=to_regprocedure('public.staff_account_history_guard()')`, { name: `public.${table}` }, transaction);
    for (const [suffix, type] of [['_immutable', 27], ['_no_truncate', 34]]) if (!triggers.some(t => t.tgname === table + suffix
      && t.tgtype === type && ['O','A'].includes(t.tgenabled) && t.tgnargs === 0 && t.unqualified
      && t.lanname === 'plpgsql' && !t.prosecdef && t.prosrc.trim() === guardBody)) return false;
    if (table === RETENTION) {
      const [revision] = await select(`SELECT p.prosrc,p.prosecdef,p.provolatile,l.lanname,p.prorettype::regtype::text AS return_type,
        has_function_privilege(p.oid,'EXECUTE') AS executable FROM pg_proc p JOIN pg_language l ON l.oid=p.prolang
        WHERE p.oid=to_regprocedure('public.staff_teacher_dependency_revision()')`, {}, transaction);
      if (!revision || revision.prosecdef || revision.provolatile !== 's' || revision.lanname !== 'plpgsql'
        || revision.return_type !== 'text' || !revision.executable || revision.prosrc.trim() !== revisionBody) return false;
    }
    return true;
  }
  async function ready(transaction) {
    // No cached readiness: removed/disabled history guards immediately close the gate.
    return { audit: await tableReady(AUDIT, transaction), retention: await tableReady(RETENTION, transaction) };
  }
  async function requireReady(transaction) {
    // Keep guards/schema stable until the audit insert and mutation commit.
    if (!await tableReady(AUDIT, transaction)) throw unavailable();
    await m.sequelize.query('LOCK TABLE public.staff_account_audit_logs IN ROW EXCLUSIVE MODE', { transaction });
    if (!await tableReady(AUDIT, transaction)) throw unavailable();
  }
  async function write({ transaction, claims, targetId, department, action, requestId, fields = [], before, after, clearanceId }) {
    await requireReady(transaction);
    // Construct from server-owned flags only. Never spread a Teacher/body/error into audit.
    const changes = { fields: fields.filter(key => ['first_name','last_name','first_name_en','last_name_en','academic_title','major','email','department','status','credential_changed','sessions_revoked','deleted'].includes(key)) };
    if (['active','inactive'].includes(before)) changes.status_before = before;
    if (['active','inactive'].includes(after)) changes.status_after = after;
    if (clearanceId) changes.retention_clearance_id = clearanceId;
    const actor = await require('./coopWorkspaceAccess').resolveStaffActor(m, claims, transaction, true);
    await audit.write(actor.role === 'super_admin' ? 'admin' : 'staff_account', { actor,
      resource: { type: 'teacher', id: targetId }, department, action, requestId: requestId || randomUUID(),
      result: 'SUCCESS', reason: clearanceId ? 'RETENTION_CLEARED' : 'STAFF_REQUEST', changes }, transaction);
  }
  async function clearance(id, transaction) {
    // Compare timestamps in PostgreSQL: JS Date loses PostgreSQL microseconds.
    const [row] = await select(`SELECT r.id FROM public.staff_teacher_retention_clearances r
      JOIN public.teachers t ON t.id=r.target_id AND t.department=r.department AND t.updated_at=r.teacher_updated_at
      JOIN public.admin_account_controls c ON c.actor_type='teacher' AND c.actor_id=t.id
        AND c.enabled AND c.version=r.control_version AND c.revoked_before=r.control_revoked_before
      JOIN public.super_admins a ON a.id=r.approved_by AND a.is_active
        AND a.permissions @> '["accounts.write","accounts.status"]'::jsonb
      WHERE t.id=:id AND t.status='inactive' AND r.policy_code='NO_RETAINED_DEPENDENCIES_V1'
        AND r.dependency_revision=public.staff_teacher_dependency_revision()
        AND NOT EXISTS (SELECT 1 FROM public.admin_account_controls ac WHERE ac.actor_type='super_admin' AND ac.actor_id=a.id AND NOT ac.enabled)
      ORDER BY r.created_at DESC,r.id DESC LIMIT 1`, { id }, transaction);
    return row?.id || null;
  }
  return { ready, requireReady, write, clearance };
}
module.exports = { createStaffTeacherAudit };
