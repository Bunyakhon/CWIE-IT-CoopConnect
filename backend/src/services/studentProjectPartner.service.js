const { Op, QueryTypes, Transaction } = require('sequelize');
const { assertAccountAccess } = require('./adminAccountAccess.service');
const { authorizeActor } = require('./unifiedAuth.service');
const { PLACEMENT_STATUSES } = require('./studentPlacementAccess');
const { triggers, constraints, functions } = require('../db/coopProjectPartnerIntegrity');
const { parseTriggerContract } = require('../db/triggerVerification');
const { functionContract } = require('../db/functionVerification');

const SCHEMA_CODE = 'PARTNER_SCHEMA_REQUIRED';
const SCHEMA_MESSAGE = 'ยังไม่พร้อมใช้งานข้อมูลเพื่อนร่วมโครงการ กรุณาติดต่อผู้ดูแลระบบ';
const ACTIVE = ['pending', 'searching', 'placed', 'in_progress', 'completed'];
const IDENTITY_FIELDS = ['id', 'student_id', 'track', 'status', 'first_name', 'last_name'];
const ACTOR_FIELDS = [...IDENTITY_FIELDS, 'coop_advisor_teacher_id', 'supervisor_teacher_id'];
const PROJECT_FIELDS = ['id', 'student_id', 'topic', 'version'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const messages = {
  PARTNER_PROJECT_REQUIRED: 'กรุณาบันทึกหัวข้อโครงการก่อน',
  PARTNER_NOT_FOUND: 'ไม่พบรายการที่เข้าถึงได้',
  PARTNER_INVALID_INPUT: 'ข้อมูลเพื่อนร่วมโครงการไม่ถูกต้อง',
  PARTNER_VERSION_REQUIRED: 'กรุณาโหลดข้อมูลล่าสุดก่อนดำเนินการ',
  PARTNER_STALE: 'ข้อมูลเปลี่ยนแล้ว กรุณาโหลดข้อมูลล่าสุด',
  PARTNER_SELF_INVITE: 'ไม่สามารถเชิญตนเองได้',
  PARTNER_DUPLICATE_INVITATION: 'มีคำเชิญที่รอการตอบรับอยู่แล้ว',
  PARTNER_MEMBER_LIMIT: 'โครงการมีสมาชิกครบแล้ว',
  PARTNER_ALREADY_MEMBER: 'มีสมาชิกภาพอยู่แล้ว',
  PARTNER_COMPANY_UNVERIFIED: 'ยังยืนยันบริษัทจากข้อมูลการฝึกงานไม่ได้',
  PARTNER_COMPANY_MISMATCH: 'ข้อมูลบริษัทของผู้เข้าร่วมไม่ตรงกันแล้ว',
  PARTNER_ASSIGNMENT_MISMATCH: 'ต้องมีอาจารย์ที่ปรึกษาโครงงานและอาจารย์นิเทศคนเดียวกันทั้งคู่',
  PARTNER_PROJECT_CONFLICT: 'ยังไม่รองรับการรวมโครงการเดิม',
  PARTNER_LIFECYCLE_BLOCKED: 'ยังยืนยันได้ไม่ครบว่าเข้าร่วมได้โดยไม่กระทบประวัติเดิม',
  PARTNER_POLICY_PENDING: 'ยังไม่อนุญาตให้แก้ไขส่วนนี้ของโครงการร่วม',
  PARTNER_OUTCOME_UNKNOWN: 'ยังยืนยันผลไม่ได้ กรุณาอ่านสถานะล่าสุดก่อนดำเนินการอีกครั้ง',
};
function fail(status, code, message = messages[code]) {
  throw Object.assign(new Error(message), { status, code });
}
const schemaFail = () => fail(503, SCHEMA_CODE, SCHEMA_MESSAGE);
const conflict = code => fail(409, code);
const notFound = () => fail(404, 'PARTNER_NOT_FOUND');
const name = row => [row?.first_name, row?.last_name].filter(Boolean).join(' ').trim();
const active = row => row?.track === 'co_op' && ACTIVE.includes(row.status);
const hasAdvisor = row => Boolean(row?.coop_advisor_teacher_id && row.coop_advisor_teacher_id === row.supervisor_teacher_id);

function fields(input, allowed) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !allowed.includes(key))) fail(400, 'PARTNER_INVALID_INPUT');
}
function id(input) {
  if (typeof input !== 'string' || !UUID.test(input)) fail(400, 'PARTNER_INVALID_INPUT');
  return input.toLowerCase();
}
function version(input) {
  if (input === undefined) fail(400, 'PARTNER_VERSION_REQUIRED');
  if (!Number.isSafeInteger(input) || input < 1) fail(400, 'PARTNER_INVALID_INPUT');
  return input;
}
function pagination(query) {
  function integer(input, defaultValue, max) {
    if (input === undefined) return defaultValue;
    if (typeof input !== 'string' || !/^[1-9][0-9]*$/.test(input) || Number(input) > max) fail(400, 'PARTNER_INVALID_INPUT');
    return Number(input);
  }
  return { page: integer(query.page, 1, 100), limit: integer(query.limit, 10, 20) };
}
const pageResult = (rows, page, limit) => ({ items: rows.slice(0, limit), page, limit, has_next: page < 100 && rows.length > limit });

const partnerTables = ['coop_project_memberships', 'coop_project_partner_invitations', 'coop_project_partner_events'];
const integrationTables = ['admin_account_controls', 'coop_topic_submission_evidence', 'coop_topic_documents', 'coop_topic_exams', 'coop_final_exams', 'supervision_appointments'];
const uniqueIndexes = ['partner_pending_project_invitee', 'partner_pending_unordered_pair', 'partner_active_slot', 'partner_active_project_student', 'partner_active_student', 'partner_event_invitation_version'];
const manifests = triggers.map(item => ({ ...parseTriggerContract(item), body: functionContract(functions.find(fn => fn.name === item.name)).body }));
async function projectPartnerSchema(sequelize, transaction) {
  const [row] = await sequelize.query(`SELECT
    (SELECT count(*)::int FROM unnest($partner::text[]) n(name) WHERE to_regclass('public.' || n.name) IS NOT NULL) AS tables,
    EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.coop_projects')
      AND attname = 'version' AND attnum > 0 AND NOT attisdropped) AS version_present,
    EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.coop_projects')
      AND attname = 'version' AND attnum > 0 AND NOT attisdropped AND attnotnull AND atttypid = 'integer'::regtype) AS valid_version,
    EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.coop_project_partner_invitations')
      AND attname = 'expires_at' AND attnum > 0 AND NOT attisdropped) AS unsupported_expiry,
    (SELECT count(*)::int FROM jsonb_to_recordset($triggers::jsonb) AS r(table_name text, name text, type int, function_name text, body text)
      JOIN pg_trigger t ON t.tgrelid = to_regclass('public.' || r.table_name) AND t.tgname::text = r.name
      JOIN pg_proc p ON p.oid = t.tgfoid AND p.proname::text = r.function_name AND p.pronamespace = 'public'::regnamespace
      WHERE t.tgenabled = 'O' AND t.tgtype::int = r.type AND t.tgnargs = 0 AND t.tgqual IS NULL AND t.tgattr::text = '' AND NOT t.tgisinternal
        AND NOT p.prosecdef AND btrim(replace(p.prosrc, chr(13) || chr(10), chr(10)), ' ' || chr(9) || chr(10) || chr(13)) = r.body) AS guards,
    (SELECT count(*)::int FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
      WHERE c.relnamespace = 'public'::regnamespace AND c.relname::text = ANY($indexes::text[])
      AND i.indisunique AND i.indisvalid AND i.indisready) AS indexes,
    (SELECT count(*)::int FROM jsonb_to_recordset($checks::jsonb) AS r(table_name text, name text)
      JOIN pg_constraint c ON c.conrelid = to_regclass('public.' || r.table_name) AND c.conname::text = r.name
      WHERE c.contype = 'c' AND c.convalidated) AS checks,
    NOT EXISTS (SELECT 1 FROM unnest($integrations::text[]) n(name) WHERE to_regclass('public.' || n.name) IS NULL) AS integrations`, {
    bind: { partner: partnerTables, integrations: integrationTables, triggers: JSON.stringify(manifests), indexes: uniqueIndexes, checks: JSON.stringify(constraints) },
    type: QueryTypes.SELECT, transaction,
  });
  if (row.tables === 0 && !row.version_present && row.guards === 0 && row.indexes === 0 && row.checks === 0) return 'legacy';
  if (row.tables === partnerTables.length && row.valid_version && row.guards === manifests.length
    && row.indexes === uniqueIndexes.length && row.checks === constraints.length) {
    if (row.unsupported_expiry) return 'unsupported_expiry';
    return row.integrations ? 'ready' : 'storage';
  }
  schemaFail();
}

async function assertSoloProjectOperation(models, studentId, transaction, schema) {
  if ((schema ?? await projectPartnerSchema(models.sequelize, transaction)) === 'legacy') return;
  const [row] = await models.sequelize.query(`SELECT EXISTS (
    SELECT 1 FROM public.coop_project_memberships own WHERE own.state = 'active' AND own.slot = 2
      AND (own.student_id = $studentId OR EXISTS (SELECT 1 FROM public.coop_projects p
        WHERE p.id = own.project_id AND p.student_id = $studentId))) AS paired`, { bind: { studentId }, type: QueryTypes.SELECT, transaction });
  if (row.paired) conflict('PARTNER_POLICY_PENDING');
}

async function projectForStudent(models, studentId, transaction, schema) {
  if ((schema ?? await projectPartnerSchema(models.sequelize, transaction)) === 'legacy') {
    return models.CoopProject.findOne({ where: { student_id: studentId }, transaction });
  }
  const member = await models.CoopProjectMembership.findOne({ where: { student_id: studentId, state: 'active' }, transaction });
  const project = await models.CoopProject.unscoped().findOne({ where: member ? { id: member.project_id } : { student_id: studentId }, attributes: PROJECT_FIELDS, transaction });
  if (member && (!project || (member.slot === 1) !== (project.student_id === studentId))) schemaFail();
  return project;
}

// Shared by candidate filtering and authoritative rechecks. Join does not infer
// NOT_SUBMITTED from a missing row and does not touch supervision/exam history.
const clearLifecycle = student => `EXISTS (SELECT 1 FROM public.coop_topic_submission_evidence e WHERE e.student_id = ${student}.id AND e.classification = 'NOT_SUBMITTED')
  AND NOT EXISTS (SELECT 1 FROM public.coop_topic_submission_evidence e WHERE e.student_id = ${student}.id AND e.classification <> 'NOT_SUBMITTED')
  AND NOT EXISTS (SELECT 1 FROM public.coop_topic_documents d WHERE d.student_id = ${student}.id)
  AND NOT EXISTS (SELECT 1 FROM public.coop_topic_exams x WHERE x.student_id = ${student}.id)
  AND NOT EXISTS (SELECT 1 FROM public.coop_final_exams x WHERE x.student_id = ${student}.id)
  AND NOT EXISTS (SELECT 1 FROM public.supervision_appointments a WHERE a.student_id = ${student}.id)`;
const enabled = student => `NOT EXISTS (SELECT 1 FROM public.admin_account_controls a WHERE a.actor_type = 'student' AND a.actor_id = ${student}.id AND NOT a.enabled)`;

function createStudentProjectPartnerService(models) {
  const { Student, CoopProject, CoopRequest, Company, CoopProjectMembership: Member,
    CoopProjectPartnerInvitation: Invite, CoopProjectPartnerEvent: Event, sequelize } = models;
  const select = (sql, bind, transaction) => sequelize.query(sql, { bind, type: QueryTypes.SELECT, transaction });
  function assertSession(claims) {
    if (claims?.actor_type !== 'student' || claims.role !== 'student' || !UUID.test(claims.id || '')
      || !Number.isFinite(claims.iat) || !Number.isFinite(claims.exp) || claims.exp <= Date.now() / 1000) {
      fail(401, 'STUDENT_SESSION_REQUIRED', 'กรุณาเข้าสู่ระบบนักศึกษาอีกครั้ง');
    }
  }
  async function owner(claims, transaction, locked) {
    assertSession(claims);
    const student = locked === undefined ? await Student.findByPk(claims.id, { attributes: IDENTITY_FIELDS, transaction, useMaster: true }) : locked;
    if (!student || student.student_id !== claims.student_id) fail(401, 'STUDENT_SESSION_REQUIRED', 'สถานะเข้าสู่ระบบเปลี่ยนแล้ว');
    authorizeActor(student, 'student');
    await assertAccountAccess(models, 'student', student.id, { transaction, issuedAt: claims.iat });
    assertSession(claims);
    return student;
  }
  async function readSnapshot(claims, work) {
    const result = await sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ }, async transaction => {
      await sequelize.query('SET TRANSACTION READ ONLY', { transaction });
      const actor = await owner(claims, transaction);
      const schema = await projectPartnerSchema(sequelize, transaction);
      const principal = schema === 'ready' ? await Student.findByPk(actor.id, { attributes: ACTOR_FIELDS, transaction }) : actor;
      return work(principal, schema, transaction);
    });
    await owner(claims);
    return result;
  }
  async function write(claims, work) {
    let committing = false;
    try {
      return await sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED }, async transaction => {
        await sequelize.query("SET LOCAL lock_timeout = '5s'", { transaction });
        const actor = await owner(claims, transaction);
        const schema = await projectPartnerSchema(sequelize, transaction);
        if (schema === 'legacy' || schema === 'unsupported_expiry') schemaFail();
        const result = await work(actor, schema, transaction);
        await owner(claims, transaction);
        committing = true;
        return result;
      });
    } catch (error) {
      const pg = error.original?.code || error.parent?.code;
      if (committing && !['40001', '40P01', '55P03', '23505', '23503', '23514'].includes(pg)) fail(503, 'PARTNER_OUTCOME_UNKNOWN');
      throw error;
    }
  }
  const placementWhere = ids => ({ student_id: { [Op.in]: ids }, status: { [Op.in]: PLACEMENT_STATUSES } });
  function placementRows(ids, transaction, lock = false) {
    return CoopRequest.findAll({ where: placementWhere(ids), attributes: ['id', 'student_id', 'company_id', 'academic_period_id'],
      order: [['id', 'ASC']], transaction, ...(lock ? { lock: transaction.LOCK.UPDATE } : {}) });
  }
  const single = (rows, studentId) => {
    const owned = rows.filter(row => row.student_id === studentId);
    return owned.length === 1 && owned[0].company_id ? owned[0] : null;
  };
  async function verifiedPlacement(rows, studentId, transaction) {
    const row = single(rows, studentId);
    return row && await Company.findByPk(row.company_id, { attributes: ['id'], transaction }) ? row : null;
  }
  async function lifecycleClear(studentId, transaction) {
    const [row] = await select(`SELECT (${clearLifecycle('s')}) AS clear FROM public.students s WHERE s.id = $studentId`, { studentId }, transaction);
    return row?.clear === true;
  }
  function roster(projectId, transaction, lock = false) {
    return Member.findAll({ where: { project_id: projectId, state: 'active' }, order: [['slot', 'ASC']], transaction,
      ...(lock ? { lock: transaction.LOCK.UPDATE } : {}) });
  }
  function validateRoster(project, rows) {
    if (rows.length && (rows[0].slot !== 1 || rows[0].student_id !== project.student_id
      || rows.length > 2 || (rows.length === 2 && (rows[1].slot !== 2 || rows[1].student_id === project.student_id)))) schemaFail();
  }
  async function ownerEligibility(actor, placements, transaction) {
    const placement = await verifiedPlacement(placements, actor.id, transaction);
    if (!placement) return 'PARTNER_COMPANY_UNVERIFIED';
    if (!hasAdvisor(actor)) return 'PARTNER_ASSIGNMENT_MISMATCH';
    if (!placement.academic_period_id || !await lifecycleClear(actor.id, transaction)) return 'PARTNER_LIFECYCLE_BLOCKED';
    return null;
  }
  async function usableTarget(target, transaction) {
    if (!active(target)) return false;
    try { await assertAccountAccess(models, 'student', target.id, { transaction }); }
    catch (error) { if (error.code === 'ACCOUNT_UNAUTHORIZED') return false; throw error; }
    return true;
  }
  async function eligiblePair(inviter, invitee, placements, transaction, { scoped = true } = {}) {
    if (!await usableTarget(inviter, transaction)) notFound();
    const a = await verifiedPlacement(placements, inviter.id, transaction);
    if (!a) conflict('PARTNER_COMPANY_UNVERIFIED');
    if (!await usableTarget(invitee, transaction)) notFound();
    const b = await verifiedPlacement(placements, invitee.id, transaction);
    if (!b || a.company_id !== b.company_id) {
      if (!scoped) notFound();
      conflict(!b ? 'PARTNER_COMPANY_UNVERIFIED' : 'PARTNER_COMPANY_MISMATCH');
    }
    if (!hasAdvisor(inviter) || !hasAdvisor(invitee) || inviter.coop_advisor_teacher_id !== invitee.coop_advisor_teacher_id) conflict('PARTNER_ASSIGNMENT_MISMATCH');
    if (!a.academic_period_id || a.academic_period_id !== b.academic_period_id
      || !await lifecycleClear(inviter.id, transaction) || !await lifecycleClear(invitee.id, transaction)) conflict('PARTNER_LIFECYCLE_BLOCKED');
    return { a, b };
  }

  const read = claims => readSnapshot(claims, async (actor, schema, transaction) => {
    const project = await projectForStudent(models, actor.id, transaction, schema);
    if (!project) return { project_id: null, version: null, mode: 'solo', members: [], can_invite: false, eligibility_code: 'PARTNER_PROJECT_REQUIRED' };
    const rows = schema === 'legacy' ? [] : await roster(project.id, transaction);
    validateRoster(project, rows);
    if (rows.length ? !rows.some(row => row.student_id === actor.id) : project.student_id !== actor.id) schemaFail();
    const people = rows.length ? await Student.findAll({ attributes: ['id', 'first_name', 'last_name'],
      where: { id: { [Op.in]: rows.map(row => row.student_id) } }, transaction }) : [actor];
    const code = rows.length === 2 ? 'PARTNER_MEMBER_LIMIT' : schema !== 'ready' ? SCHEMA_CODE
      : await ownerEligibility(actor, await placementRows([actor.id], transaction), transaction);
    return { project_id: project.id, version: project.version ?? null, mode: rows.length === 2 ? 'pair' : 'solo',
      members: rows.length ? rows.map(row => ({ member_id: row.id, display_name: name(people.find(student => student.id === row.student_id)), slot: row.slot }))
        : [{ member_id: actor.id, display_name: name(actor), slot: 1 }], can_invite: !code, eligibility_code: code };
  });

  const readProject = (claims, projectData) => readSnapshot(claims, async (actor, schema, transaction) => {
    const project = await projectForStudent(models, actor.id, transaction, schema);
    const rows = project && schema !== 'legacy' ? await roster(project.id, transaction) : [];
    if (project) {
      validateRoster(project, rows);
      if (rows.length ? !rows.some(row => row.student_id === actor.id) : project.student_id !== actor.id) schemaFail();
    }
    const advisorOwner = schema === 'ready' ? actor : await Student.findByPk(actor.id, { attributes: ['coop_advisor_teacher_id'], transaction });
    return { ...await projectData(advisorOwner, project, transaction), can_edit_topic: rows.length < 2 };
  });

  function candidates(claims, query) {
    fields(query, ['search', 'page', 'limit']);
    const { page, limit } = pagination(query);
    const search = typeof query.search === 'string' ? query.search.trim() : '';
    if ([...search].length < 2 || [...search].length > 100 || /[\u0000-\u001f\u007f]/.test(search)) fail(400, 'PARTNER_INVALID_INPUT');
    return readSnapshot(claims, async (actor, schema, transaction) => {
      if (schema !== 'ready') schemaFail();
      const empty = pageResult([], page, limit);
      const project = await projectForStudent(models, actor.id, transaction, schema);
      if (!project || project.student_id !== actor.id) return empty;
      const rows = await roster(project.id, transaction);
      validateRoster(project, rows);
      if (rows.length === 2) return empty;
      const placements = await placementRows([actor.id], transaction);
      if (await ownerEligibility(actor, placements, transaction)) return empty;
      const placement = single(placements, actor.id);
      if (!placement.academic_period_id) return empty;
      const rowsFound = await select(`SELECT s.id AS target_id, btrim(concat_ws(' ',s.first_name,s.last_name)) AS display_name
        FROM public.students s
        JOIN LATERAL (SELECT min(r.company_id::text) AS company_id, min(r.academic_period_id::text) AS period_id, count(*) AS n
          FROM public.coop_requests r WHERE r.student_id = s.id AND r.status::text = ANY($statuses::text[])) p ON p.n = 1
        WHERE s.id <> $actorId AND s.track = 'co_op' AND s.status::text = ANY($active::text[])
          AND (s.student_id = $search OR strpos(lower(btrim(concat_ws(' ',s.first_name,s.last_name))), lower($search)) > 0)
          AND p.company_id = $company AND p.period_id = $period
          AND s.coop_advisor_teacher_id = $advisor AND s.supervisor_teacher_id = $advisor
          AND ${enabled('s')} AND ${clearLifecycle('s')}
          AND NOT EXISTS (SELECT 1 FROM public.coop_projects p WHERE p.student_id = s.id)
          AND NOT EXISTS (SELECT 1 FROM public.coop_project_memberships m WHERE m.student_id = s.id AND m.state = 'active')
          AND NOT EXISTS (SELECT 1 FROM public.coop_project_partner_invitations i WHERE i.status = 'pending'
            AND i.pair_low = least(s.id, $actorId::uuid) AND i.pair_high = greatest(s.id, $actorId::uuid))
        ORDER BY display_name, s.id LIMIT $limit OFFSET $offset`, {
        actorId: actor.id, search, company: placement.company_id, period: placement.academic_period_id,
        advisor: actor.coop_advisor_teacher_id, statuses: PLACEMENT_STATUSES, active: ACTIVE, limit: limit + 1, offset: (page - 1) * limit,
      }, transaction);
      return pageResult(rowsFound, page, limit);
    });
  }

  const scope = actorId => ({ [Op.or]: [{ inviter_id: actorId }, { invitee_id: actorId }] });
  async function invitationDTO(row, actor, schema, transaction) {
    const incoming = row.invitee_id === actor.id;
    const other = await Student.findByPk(incoming ? row.inviter_id : row.invitee_id, { attributes: ACTOR_FIELDS, transaction });
    const project = await CoopProject.unscoped().findOne({ where: { id: row.project_id, student_id: row.inviter_id }, attributes: PROJECT_FIELDS, transaction });
    const pending = row.status === 'pending';
    let accept = false;
    if (incoming && pending && project && schema === 'ready') {
      const a = row.inviter_id, b = row.invitee_id;
      const members = await Member.findAll({ where: { student_id: { [Op.in]: [a, b] }, state: 'active' }, transaction });
      const owned = await CoopProject.findOne({ where: { student_id: b }, attributes: ['id'], transaction });
      if (!owned && members.every(m => m.slot === 1 && m.student_id === a && m.project_id === project.id)) {
        try {
          await eligiblePair(other, actor, await placementRows([a, b], transaction), transaction);
          accept = true;
        } catch (error) { if (error.status !== 409 && error.status !== 404) throw error; }
      }
    }
    return { id: row.id, version: row.version, project_version: accept ? project.version : null,
      status: row.status, direction: incoming ? 'incoming' : 'outgoing', other_party: { display_name: name(other) },
      created_at: row.createdAt, updated_at: row.updatedAt,
      actions: { accept, reject: incoming && pending, cancel: !incoming && pending && Boolean(project) } };
  }

  function list(claims, query) {
    fields(query, ['direction', 'page', 'limit']);
    const { page, limit } = pagination(query);
    const direction = query.direction;
    if (!['incoming', 'outgoing'].includes(direction)) fail(400, 'PARTNER_INVALID_INPUT');
    return readSnapshot(claims, async (actor, schema, transaction) => {
      if (schema === 'legacy' || schema === 'unsupported_expiry') schemaFail();
      const rows = await Invite.findAll({ where: { [direction === 'incoming' ? 'invitee_id' : 'inviter_id']: actor.id },
        order: [['createdAt', 'DESC'], ['id', 'DESC']], offset: (page - 1) * limit, limit: limit + 1, transaction });
      const result = pageResult(rows, page, limit);
      result.items = await Promise.all(result.items.map(row => invitationDTO(row, actor, schema, transaction)));
      return result;
    });
  }
  function detail(claims, inputId) {
    const invitationId = id(inputId);
    return readSnapshot(claims, async (actor, schema, transaction) => {
      if (schema === 'legacy' || schema === 'unsupported_expiry') schemaFail();
      const row = await Invite.findOne({ where: { id: invitationId, ...scope(actor.id) }, transaction });
      if (!row) notFound();
      return invitationDTO(row, actor, schema, transaction);
    });
  }

  // Every partner mutation discovers IDs only, then locks in this order:
  // Students -> current Requests -> Projects -> Invitation -> Memberships.
  async function lockContext(claims, actor, peerId, transaction) {
    const ids = [actor.id, peerId].sort();
    const students = await Student.findAll({ where: { id: { [Op.in]: ids } }, attributes: ACTOR_FIELDS,
      order: [['id', 'ASC']], transaction, lock: transaction.LOCK.UPDATE });
    await owner(claims, transaction, students.find(row => row.id === actor.id) || null);
    const placements = await placementRows(ids, transaction, true);
    const projects = await CoopProject.unscoped().findAll({ where: { student_id: { [Op.in]: ids } }, attributes: PROJECT_FIELDS,
      order: [['id', 'ASC']], transaction, lock: transaction.LOCK.UPDATE });
    return { ids, students, placements, projects };
  }
  async function lockedMemberships(context, project, transaction) {
    const members = await Member.findAll({ where: { state: 'active', [Op.or]: [
      { project_id: project.id }, { student_id: { [Op.in]: context.ids } },
    ] }, order: [['id', 'ASC']], transaction, lock: transaction.LOCK.UPDATE });
    const ownRoster = members.filter(row => row.project_id === project.id).sort((a, b) => a.slot - b.slot);
    validateRoster(project, ownRoster);
    if (ownRoster.length === 2) conflict('PARTNER_MEMBER_LIMIT');
    if (members.some(row => row.project_id !== project.id)) conflict('PARTNER_ALREADY_MEMBER');
    return ownRoster;
  }
  async function append(row, actor, action, evidence, transaction) {
    await Event.create({ invitation_id: row.id, actor_id: actor.id, actor_role: 'student', action,
      invitation_version: row.version, evidence: { project_id: row.project_id, prior_invitation_version: row.version - 1, ...evidence } }, { transaction });
  }
  function invite(claims, body) {
    fields(body, ['target_id', 'expected_project_version']);
    const target = id(body.target_id);
    const expected = version(body.expected_project_version);
    return write(claims, async (actor, schema, transaction) => {
      if (schema !== 'ready') schemaFail();
      if (actor.id === target) conflict('PARTNER_SELF_INVITE');
      const context = await lockContext(claims, actor, target, transaction);
      const project = context.projects.find(row => row.student_id === actor.id);
      if (!project) conflict('PARTNER_PROJECT_REQUIRED');
      if (project.version !== expected) conflict('PARTNER_STALE');
      const inviter = context.students.find(row => row.id === actor.id);
      const invitee = context.students.find(row => row.id === target);
      const { a, b } = await eligiblePair(inviter, invitee, context.placements, transaction, { scoped: false });
      const [pair_low, pair_high] = context.ids;
      if (await Invite.findOne({ where: { pair_low, pair_high, status: 'pending' }, transaction, lock: transaction.LOCK.UPDATE })) conflict('PARTNER_DUPLICATE_INVITATION');
      await lockedMemberships(context, project, transaction);
      if (context.projects.some(row => row.student_id === target)) conflict('PARTNER_PROJECT_CONFLICT');
      const row = await Invite.create({ project_id: project.id, inviter_id: actor.id, invitee_id: target,
        pair_low, pair_high, company_id: a.company_id, inviter_request_id: a.id, invitee_request_id: b.id, status: 'pending', version: 1 }, { transaction });
      await append(row, actor, 'invite', { reason: 'student_invited', project_version: project.version,
        advisor_id: inviter.coop_advisor_teacher_id, company_id: a.company_id, inviter_request_id: a.id, invitee_request_id: b.id }, transaction);
      const data = await invitationDTO(row, actor, schema, transaction);
      if (!await usableTarget(invitee, transaction)) notFound();
      return data;
    });
  }
  function transition(claims, inputId, action, body) {
    const invitationId = id(inputId);
    const accept = action === 'accept';
    const cancel = action === 'cancel';
    fields(body, accept ? ['expected_version', 'expected_project_version'] : ['expected_version']);
    const expected = version(body.expected_version);
    const expectedProject = accept ? version(body.expected_project_version) : null;
    return write(claims, async (actor, schema, transaction) => {
      if (accept && schema !== 'ready') schemaFail();
      const where = { id: invitationId, [cancel ? 'inviter_id' : 'invitee_id']: actor.id };
      const known = await Invite.findOne({ where, transaction });
      if (!known) notFound();
      const context = await lockContext(claims, actor, cancel ? known.invitee_id : known.inviter_id, transaction);
      const row = await Invite.findOne({ where, transaction, lock: transaction.LOCK.UPDATE });
      if (!row || row.project_id !== known.project_id || row.inviter_id !== known.inviter_id || row.invitee_id !== known.invitee_id) notFound();
      const project = context.projects.find(p => p.id === row.project_id && p.student_id === row.inviter_id);
      if (!project) notFound();
      if (row.version !== expected || row.status !== 'pending' || (accept && project.version !== expectedProject)) conflict('PARTNER_STALE');
      let evidence = { reason: `student_${action}`, project_version: project.version };
      if (accept) {
        const members = await lockedMemberships(context, project, transaction);
        if (context.projects.some(p => p.student_id === row.invitee_id)) conflict('PARTNER_PROJECT_CONFLICT');
        const inviter = context.students.find(s => s.id === row.inviter_id);
        const invitee = context.students.find(s => s.id === row.invitee_id);
        const { a, b } = await eligiblePair(inviter, invitee, context.placements, transaction);
        const joined_at = new Date();
        const origin = members[0] ?? await Member.create({ project_id: project.id, student_id: inviter.id,
          slot: 1, state: 'active', joined_at }, { transaction });
        await row.update({ status: 'accepted', version: row.version + 1 }, { transaction });
        const partner = await Member.create({ project_id: project.id, student_id: invitee.id, slot: 2, state: 'active', joined_at,
          source_invite_id: row.id }, { transaction });
        await project.update({ version: project.version + 1 }, { transaction });
        evidence = { ...evidence, next_project_version: project.version, owner_member_id: origin.id, partner_member_id: partner.id,
          advisor_id: inviter.coop_advisor_teacher_id, company_id: a.company_id, inviter_request_id: a.id, invitee_request_id: b.id };
      } else {
        await row.update({ status: cancel ? 'cancelled' : 'rejected', version: row.version + 1 }, { transaction });
      }
      await append(row, actor, action, evidence, transaction);
      const data = await invitationDTO(row, actor, schema, transaction);
      if (accept && !await usableTarget(context.students.find(student => student.id === row.inviter_id), transaction)) notFound();
      return data;
    });
  }
  return { read, readProject, candidates, list, detail, invite, transition };
}

module.exports = { createStudentProjectPartnerService, projectPartnerSchema, projectForStudent,
  assertSoloProjectOperation, SCHEMA_CODE, SCHEMA_MESSAGE };
