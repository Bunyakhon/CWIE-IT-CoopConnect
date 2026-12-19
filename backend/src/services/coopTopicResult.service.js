const { Transaction, Op } = require('sequelize');
const { uuid } = require('../validators/roleWorkflow.validator');
const { fail, revision: assertScheduleVersion } = require('./coopTopicExam.rules');

const definitions = ['CoopTopicRevision', 'CoopTopicExamAttempt', 'CoopTopicResultRevision', 'CoopTopicResultConfirmation'];
const unavailable = () => ({ eligible: false, reason: 'SCHEMA_NOT_READY', result: null });
const decline = reason => ({ eligible: false, reason, result: null });
const revisionOrder = [['revision', 'DESC']];
const attemptOrder = [['attempt_no', 'DESC']];
const hasTeacher = (snapshot, teacherId) => Array.isArray(snapshot) && snapshot.some(member => member?.teacher_id === teacherId);
const eligibleSchedules = ['scheduled', 'rescheduled', 'completed'];
const committeeSnapshot = rows => rows.map(({ teacher_id, role }) => ({ teacher_id, role }));
const sameCommittee = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length
  && a.every((member, i) => member?.teacher_id === b[i]?.teacher_id && member?.role === b[i]?.role);
const instant = value => value == null ? NaN : new Date(value).getTime();
const clockOpen = (exam, now = Date.now()) => Number.isFinite(instant(exam.starts_at)) && now >= instant(exam.starts_at);
const sameSlot = (a, b) => instant(a.starts_at) === instant(b.starts_at) && instant(a.ends_at) === instant(b.ends_at)
  && ['mode', 'location', 'meeting_url'].every(key => a[key] === b[key]);
const topicMatches = (attempt, project, stamp) => Number.isInteger(stamp?.revision) && stamp.revision > 0
  && stamp.revision === attempt.topic_revision && stamp.topic === project.topic
  && attempt.project_id === project.id && attempt.topic === project.topic;
const schemaError = () => fail('ระบบผลสอบ CO-09 ยังไม่พร้อม', 503, 'CO09_RESULT_SCHEMA_NOT_READY');

async function modelReady(models, key, transaction) {
  const model = models[key];
  if (!model) return false;
  const qi = models.sequelize.getQueryInterface(), table = model.getTableName();
  if (!await qi.tableExists(table, { transaction })) return false;
  const columns = await qi.describeTable(table, { transaction });
  return Object.values(model.getAttributes()).every(attribute => Object.hasOwn(columns, attribute.field));
}

async function resultSchemaReady(models, transaction) {
  for (const key of definitions) if (!await modelReady(models, key, transaction)) return false;
  return true;
}

// Called by the existing topic writer under its Student/Project locks. A
// normalized no-op is not a change. A -> B -> A gets distinct revision numbers.
async function recordTopicChange(models, project, transaction) {
  const Stamp = models.CoopTopicRevision;
  if (!Stamp || !await models.sequelize.getQueryInterface().tableExists(Stamp.getTableName(), { transaction })) return;
  const stamp = await Stamp.findByPk(project.id, { transaction, lock: transaction.LOCK.UPDATE });
  if (!stamp) await Stamp.create({ project_id: project.id, revision: 1, topic: project.topic }, { transaction });
  else await stamp.update({ topic: project.topic, revision: stamp.revision + 1 }, { transaction });
}

function committeeIds(snapshot) {
  if (!Array.isArray(snapshot) || !snapshot.length) return null;
  const ids = new Set();
  for (const member of snapshot) {
    if (!member || !['chair', 'member', 'advisor'].includes(member.role)) return null;
    try { uuid(member.teacher_id); } catch { return null; }
    if (ids.has(member.teacher_id)) return null;
    ids.add(member.teacher_id);
  }
  return ids;
}

function aggregate(snapshot, confirmations) {
  const ids = committeeIds(snapshot);
  if (!ids) return { status: 'PENDING', valid: false, required: 0, confirmed: 0 };
  const seen = new Set();
  let unanimous = true;
  for (const confirmation of confirmations) {
    if (!ids.has(confirmation.teacher_id) || seen.has(confirmation.teacher_id) || !['PASS', 'FAIL'].includes(confirmation.decision)) {
      return { status: 'PENDING', valid: false, required: ids.size, confirmed: 0 };
    }
    seen.add(confirmation.teacher_id);
    unanimous &&= confirmation.decision === 'PASS';
  }
  const status = seen.size < ids.size ? 'PENDING' : unanimous ? 'PASSED' : 'FAILED';
  return { status, valid: true, required: ids.size, confirmed: seen.size };
}

async function latestAttempt(models, examId, transaction, lock) {
  return models.CoopTopicExamAttempt.findOne({ where: { exam_id: examId }, order: attemptOrder, transaction, lock });
}

async function latestRevision(models, attemptId, transaction, lock) {
  return models.CoopTopicResultRevision.findOne({ where: { attempt_id: attemptId }, order: revisionOrder, transaction, lock });
}

function revisionAggregate(attempt, revision, votes) {
  const result = aggregate(revision?.committee_snapshot, votes);
  const original = attempt.schedule_snapshot?.committee;
  const ids = committeeIds(original);
  if (!result.valid || !Number.isInteger(revision?.revision) || revision.revision < 1 || !ids || ids.size !== result.required
    || (revision.revision > 1) !== Boolean(revision.previous_revision_id)
    || votes.some(vote => !clockOpen(attempt.schedule_snapshot, instant(vote.createdAt)) || !(instant(vote.createdAt) >= instant(revision.createdAt)))
    || !original.every(member => revision.committee_snapshot.some(saved => saved.teacher_id === member.teacher_id && saved.role === member.role))) {
    return { ...result, status: 'PENDING', valid: false, confirmed: 0 };
  }
  return result;
}

async function evidence(models, attempt, revision, transaction) {
  const votes = revision ? await models.CoopTopicResultConfirmation.findAll({ where: { result_revision_id: revision.id }, transaction }) : [];
  return { ...revisionAggregate(attempt, revision, votes), votes };
}

function matchingSchedule(exam, attempt) {
  return exam && attempt && attempt.exam_id === exam.id && attempt.project_id === exam.project_id
    && attempt.status === exam.status && attempt.schedule_version === exam.version;
}

async function topicStamp(models, project, transaction) {
  return models.CoopTopicRevision.findByPk(project.id, { transaction });
}

async function ensureStamp(models, project, transaction) {
  const stamp = await topicStamp(models, project, transaction)
    || await models.CoopTopicRevision.create({ project_id: project.id, revision: 1, topic: project.topic }, { transaction });
  if (stamp.topic !== project.topic) fail('ไม่สามารถยืนยัน revision ของหัวข้อปัจจุบัน', 409, 'CO09_TOPIC_REVISION_MISMATCH');
  return stamp;
}

async function createAttempt(models, exam, project, snapshot, actor, attemptNo, transaction, scheduleActor = actor) {
  const stamp = await ensureStamp(models, project, transaction);
  const attempt = await models.CoopTopicExamAttempt.create({ exam_id: exam.id, project_id: project.id, attempt_no: attemptNo,
    topic_revision: stamp.revision, topic: project.topic, schedule_version: exam.version, status: exam.status,
    schedule_snapshot: snapshot, created_by: scheduleActor, updated_by: actor }, { transaction });
  if (eligibleSchedules.includes(exam.status)) await createRevision(models, attempt, committeeSnapshot(snapshot.committee), actor, transaction);
  return attempt;
}

function createRevision(models, attempt, committee, actor, transaction, previous, reason = '') {
  return models.CoopTopicResultRevision.create({ attempt_id: attempt.id, revision: (previous?.revision || 0) + 1,
    previous_revision_id: previous?.id ?? null, committee_snapshot: committee, created_by: actor, reason }, { transaction });
}

async function committeeLocked(models, attempt, transaction) {
  if (!attempt) return false;
  const revisions = await models.CoopTopicResultRevision.findAll({ where: { attempt_id: attempt.id }, attributes: ['id'], transaction });
  return revisions.length > 0 && Boolean(await models.CoopTopicResultConfirmation.findOne({
    where: { result_revision_id: { [Op.in]: revisions.map(row => row.id) } }, attributes: ['id'], transaction,
  }));
}

async function currentResult(models, exam, transaction, lock) {
  const attempt = exam && await latestAttempt(models, exam.id, transaction, lock);
  const revision = attempt && await latestRevision(models, attempt.id, transaction, lock);
  return { attempt, revision };
}

// All callers hold Student first, then Exam and Project before touching C0 rows.
async function prepareSchedule(models, exam, project, values, replacement, transaction) {
  if (!await resultSchemaReady(models, transaction)) {
    const Confirmation = models.CoopTopicResultConfirmation;
    if (replacement || (exam && Confirmation && await models.sequelize.getQueryInterface().tableExists(Confirmation.getTableName(), { transaction }))) schemaError();
    return null;
  }
  const state = await currentResult(models, exam, transaction, transaction.LOCK.UPDATE);
  state.originalStatus = exam?.status;
  const { attempt, revision } = state;
  if (replacement) {
    assertExpected(exam, attempt, revision, replacement);
    const proof = await evidence(models, attempt, revision, transaction);
    const stamp = await topicStamp(models, project, transaction);
    const allowed = replacement.kind === 'retake' ? proof.valid && proof.status === 'FAILED'
      : canReplaceTopic(exam, attempt, project, stamp, proof) && replacement.topic_revision === stamp?.revision;
    if (!allowed || !eligibleSchedules.includes(exam.status) || !clockOpen(exam) || !sameSlot(exam, attempt.schedule_snapshot)
      || !sameCommittee(revision.committee_snapshot, await liveCommittee(models, exam, transaction))) {
      fail('ไม่สามารถจัดสอบใหม่จากผลสอบหรือหัวข้อปัจจุบัน', 409, 'CO09_REPLACEMENT_NOT_ALLOWED');
    }
  } else if (await committeeLocked(models, attempt, transaction)) {
    const snapshot = attempt.schedule_snapshot;
    if (!matchingSchedule(exam, attempt) || !sameCommittee(snapshot?.committee, values.committee)) {
      fail('รายชื่อและบทบาทกรรมการถูกล็อกเมื่อมีการยืนยันผลครั้งแรก', 409, 'CO09_COMMITTEE_LOCKED');
    }
    if (!sameSlot(exam, values) || ![exam.status, 'completed'].includes(values.status)) {
      fail('ไม่สามารถเลื่อน ยกเลิก หรือเปลี่ยนกำหนดการหลังมีการยืนยันผล', 409, 'CO09_CONFIRMED_SCHEDULE_LOCKED');
    }
    state.locked = true;
  }
  return state;
}

async function captureSchedule(models, exam, project, snapshot, actor, transaction, state, replacement) {
  if (!state) return;
  const { attempt, revision, locked } = state;
  if (!attempt || replacement || (attempt.status === 'cancelled' && exam.status === 'scheduled')) {
    // Closing an existing untracked schedule does not re-bind it to a changed
    // topic; a later explicit confirmation can adopt verifiable legacy evidence.
    if (!attempt && !replacement && state.originalStatus && !(state.originalStatus === 'cancelled' && exam.status === 'scheduled')) return;
    await createAttempt(models, exam, project, snapshot, actor, (attempt?.attempt_no || 0) + 1, transaction);
    return;
  }
  if (attempt.status === 'completed' || attempt.status === 'cancelled' || attempt.project_id !== project.id || attempt.schedule_version !== exam.version - 1) return;
  await attempt.update({ status: exam.status, schedule_version: exam.version,
    ...(!locked ? { schedule_snapshot: snapshot } : {}), updated_by: actor }, { transaction });
  if (!eligibleSchedules.includes(exam.status)) return;
  const committee = committeeSnapshot(snapshot.committee);
  if (!revision) await createRevision(models, attempt, committee, actor, transaction);
  else if (!locked && revision.revision === 1 && !sameCommittee(revision.committee_snapshot, committee)) {
    // This is the still-empty initial revision, not a historical confirmation.
    await revision.update({ committee_snapshot: committee }, { transaction });
  }
}

function canReplaceTopic(exam, attempt, project, stamp, proof) {
  return exam.status === 'completed' && proof.valid && proof.status === 'PASSED' && attempt.project_id === project.id
    && Number.isInteger(stamp?.revision) && stamp.revision > attempt.topic_revision && stamp.topic === project.topic;
}

function assertExpected(exam, attempt, revision, expected) {
  if (!matchingSchedule(exam, attempt) || attempt.id !== expected.attempt_id || !revision || revision.revision !== expected.result_revision) {
    fail('รอบสอบหรือ Revision เปลี่ยนแล้ว กรุณาโหลดข้อมูลล่าสุด', 409, 'CO09_RESULT_REVISION_CONFLICT');
  }
}

async function liveCommittee(models, exam, transaction) {
  const rows = await models.CoopTopicExamCommitteeMember.findAll({ where: { exam_id: exam.id }, attributes: ['teacher_id', 'role'],
    order: [['display_order', 'ASC']], transaction });
  return committeeSnapshot(rows);
}

// Only a contiguous versioned history with demonstrable topic continuity may
// bootstrap a legacy attempt. Never create an historical confirmation.
async function legacyEvidence(models, project, exam, stamp, transaction) {
  if (exam.project_id !== project.id || !eligibleSchedules.includes(exam.status)) return null;
  const rows = await models.CoopTopicExamHistory.findAll({ where: { exam_id: exam.id }, order: [['version', 'DESC']], transaction });
  const first = rows[0], snapshot = first?.snapshot;
  const committee = await liveCommittee(models, exam, transaction);
  if (!snapshot || first.version !== exam.version || snapshot.id !== exam.id || snapshot.status !== exam.status
    || !sameSlot(snapshot, exam) || !committeeIds(committee) || !sameCommittee(snapshot.committee, committee)) return null;
  let oldest = null, expected = exam.version, foundBoundary = false;
  for (const row of rows) {
    if (row.version !== expected-- || row.snapshot?.id !== exam.id) return null;
    if (row.snapshot.status === 'cancelled') { foundBoundary = true; break; }
    if (!eligibleSchedules.includes(row.snapshot.status) || row.snapshot.topic !== project.topic) return null;
    oldest = row;
  }
  if (!foundBoundary && expected !== 0) return null;
  if (!oldest || oldest.snapshot.status !== 'scheduled' || !(instant(project.updatedAt) < instant(oldest.createdAt))
    || (stamp && (stamp.topic !== project.topic || !(instant(stamp.updatedAt) < instant(oldest.createdAt))))) return null;
  return { snapshot: { ...snapshot, legacy_claim: true }, scheduleActor: first.actor };
}

async function confirmResult(models, { exam, project, teacherId, expected, decision, header }, transaction) {
  const live = await liveCommittee(models, exam, transaction);
  if (!hasTeacher(live, teacherId)) fail('ไม่พบกรรมการในรอบสอบนี้', 403, 'CO09_RESULT_COMMITTEE_REQUIRED');
  assertScheduleVersion(header, exam.version);
  if (!await resultSchemaReady(models, transaction)) schemaError();
  if (!eligibleSchedules.includes(exam.status)) fail('สถานะตารางนี้ไม่อนุญาตให้ยืนยันผล', 409, 'CO09_RESULT_SCHEDULE_STATE');
  if (!clockOpen(exam)) fail('ยังไม่ถึงเวลาเริ่มสอบตามเวลาของระบบ', 409, 'CO09_BEFORE_EXAM_START');
  if (!committeeIds(live)) fail('หลักฐานรายชื่อกรรมการไม่สมบูรณ์', 409, 'CO09_RESULT_COMMITTEE_INVALID');
  const actor = `teacher:${teacherId}`;
  let { attempt, revision } = await currentResult(models, exam, transaction, transaction.LOCK.UPDATE);
  const stamp = await topicStamp(models, project, transaction);
  if (!attempt) {
    const legacy = await legacyEvidence(models, project, exam, stamp, transaction);
    if (expected.attempt_id !== null || expected.result_revision !== 1 || !legacy) {
      fail('ไม่สามารถยืนยันความต่อเนื่องของตารางเดิมและหัวข้อโครงการ', 409, 'CO09_LEGACY_RESULT_UNVERIFIED');
    }
    attempt = await createAttempt(models, exam, project, legacy.snapshot, actor, 1, transaction, legacy.scheduleActor);
    revision = await latestRevision(models, attempt.id, transaction, transaction.LOCK.UPDATE);
  } else {
    const sameLegacy = expected.attempt_id === null && attempt.attempt_no === 1 && attempt.schedule_snapshot?.legacy_claim === true;
    if (!matchingSchedule(exam, attempt) || (attempt.id !== expected.attempt_id && !sameLegacy)
      || (revision?.revision ?? 1) !== expected.result_revision) {
      fail('รอบสอบหรือ Revision เปลี่ยนแล้ว กรุณาโหลดข้อมูลล่าสุด', 409, 'CO09_RESULT_REVISION_CONFLICT');
    }
    if (!topicMatches(attempt, project, stamp)) fail('ผลสอบไม่ตรงกับหัวข้อปัจจุบัน', 409, 'CO09_TOPIC_INVALIDATED');
    if (!revision && sameCommittee(attempt.schedule_snapshot?.committee, live)) revision = await createRevision(models, attempt, live, actor, transaction);
  }
  const before = await evidence(models, attempt, revision, transaction);
  if (!before.valid || !sameSlot(exam, attempt.schedule_snapshot) || !sameCommittee(revision?.committee_snapshot, live)) {
    fail('หลักฐานกรรมการหรือกำหนดการไม่ตรงกับรอบสอบ', 409, 'CO09_RESULT_COMMITTEE_INVALID');
  }
  if (before.votes.some(vote => vote.teacher_id === teacherId)) fail('คุณยืนยันผลใน Revision นี้แล้ว', 409, 'CO09_RESULT_ALREADY_CONFIRMED');
  const vote = await models.CoopTopicResultConfirmation.create({ result_revision_id: revision.id, teacher_id: teacherId, decision }, { transaction });
  const after = revisionAggregate(attempt, revision, [...before.votes, vote]);
  if (!after.valid) fail('ข้อมูลยืนยันผลไม่สอดคล้องกับรอบสอบ', 409, 'CO09_RESULT_EVIDENCE_INVALID');
  return { attempt_id: attempt.id, result_revision: revision.revision, status: after.status, confirmed: after.confirmed, required: after.required, confirmed_at: vote.createdAt };
}

async function openRevision(models, { exam, project, expected, actor, reason }, transaction) {
  if (!await resultSchemaReady(models, transaction)) schemaError();
  const { attempt, revision } = await currentResult(models, exam, transaction, transaction.LOCK.UPDATE);
  assertExpected(exam, attempt, revision, expected);
  const proof = await evidence(models, attempt, revision, transaction);
  if (!eligibleSchedules.includes(exam.status) || !clockOpen(exam) || !proof.valid || proof.status === 'PENDING'
    || !topicMatches(attempt, project, await topicStamp(models, project, transaction))
    || !sameSlot(exam, attempt.schedule_snapshot)
    || !sameCommittee(revision.committee_snapshot, await liveCommittee(models, exam, transaction))) {
    fail('เปิด Revision ใหม่ได้เฉพาะผลที่สรุปแล้วของรอบและหัวข้อปัจจุบัน', 409, 'CO09_RESULT_REVISION_NOT_ALLOWED');
  }
  const next = await createRevision(models, attempt, revision.committee_snapshot, actor, transaction, revision, reason);
  return { attempt_id: attempt.id, result_revision: next.revision, previous_revision_id: revision.id, status: 'PENDING' };
}

async function resultContext(models, studentId, { projectId, transaction, lock = false } = {}) {
  const options = { transaction, ...(lock ? { lock: transaction.LOCK.UPDATE } : {}) };
  const student = await models.Student.findOne({ where: { id: studentId, track: 'co_op' }, attributes: ['id'], ...options });
  if (!student) return { reason: 'STUDENT_NOT_FOUND' };
  const project = await models.CoopProject.findOne({ where: { student_id: studentId }, attributes: ['id', 'topic', 'updatedAt'], ...options });
  if (!project || (projectId && project.id !== projectId)) return { reason: 'PROJECT_NOT_CURRENT' };
  const exam = await models.CoopTopicExam.findOne({ where: { student_id: studentId }, transaction });
  return { project, exam };
}

async function inspect(models, project, exam, transaction, audience) {
  if (!await resultSchemaReady(models, transaction)) return unavailable();
  if (!exam) return decline('NO_RESULT');
  const { attempt, revision } = await currentResult(models, exam, transaction);
  const stamp = await topicStamp(models, project, transaction);
  if (!attempt) {
    if (exam.status === 'cancelled') return decline('ATTEMPT_CANCELLED');
    const legacy = await legacyEvidence(models, project, exam, stamp, transaction);
    if (!legacy) return decline('LEGACY_RESULT_UNVERIFIED');
    const started = clockOpen(exam);
    const output = decline(started ? 'PENDING_RESULT' : 'BEFORE_EXAM_START');
    output.result = { attempt_id: null, attempt_no: 1, result_revision: 1, status: 'PENDING', confirmed: 0,
      required: legacy.snapshot.committee.length, committee_locked: false, schedule_version: exam.version };
    if (audience?.teacherId) Object.assign(output.result, { own_decision: null, can_confirm: started });
    return output;
  }
  if (!matchingSchedule(exam, attempt)) return decline('ATTEMPT_NOT_CURRENT');
  if (audience?.teacherId && revision && !hasTeacher(revision.committee_snapshot, audience.teacherId)) {
    fail('ไม่พบผลสอบในขอบเขตกรรมการของคุณ', 404, 'CO09_NOT_FOUND');
  }
  const proof = await evidence(models, attempt, revision, transaction);
  const live = await liveCommittee(models, exam, transaction), topicsCurrent = topicMatches(attempt, project, stamp);
  const committeeValid = Boolean(committeeIds(live) && sameCommittee(revision?.committee_snapshot ?? attempt.schedule_snapshot?.committee, live)
    && sameSlot(exam, attempt.schedule_snapshot) && (!revision || proof.valid));
  let reason;
  if (attempt.status === 'cancelled') reason = 'ATTEMPT_CANCELLED';
  else if (!topicsCurrent) reason = 'TOPIC_INVALIDATED';
  else if (!eligibleSchedules.includes(exam.status)) reason = 'NO_RESULT';
  else if (!clockOpen(exam)) reason = 'BEFORE_EXAM_START';
  else if (!committeeValid) reason = 'COMMITTEE_EVIDENCE_INVALID';
  else if (proof.status === 'PENDING') reason = revision?.revision > 1 ? 'PENDING_REVISION' : 'PENDING_RESULT';
  else reason = proof.status === 'PASSED' ? 'PASSED' : 'FAILED';
  const result = {
    attempt_id: attempt.id, attempt_no: attempt.attempt_no, attempt_status: attempt.status,
    result_revision: revision?.revision ?? (eligibleSchedules.includes(exam.status) ? 1 : null),
    status: proof.status, confirmed: proof.confirmed, required: revision ? proof.required : committeeIds(live)?.size ?? 0,
    topic_current: topicsCurrent, committee_locked: await committeeLocked(models, attempt, transaction), schedule_version: exam.version,
    ...(audience === 'manager' ? { can_retake: eligibleSchedules.includes(exam.status) && clockOpen(exam) && committeeValid && proof.status === 'FAILED',
      can_new_topic: committeeValid && canReplaceTopic(exam, attempt, project, stamp, proof), can_open_revision: ['PASSED', 'FAILED'].includes(reason),
      current_topic_revision: stamp?.revision ?? null, current_topic: project.topic } : {}),
  };
  const decision = { eligible: reason === 'PASSED', reason, result, project_id: project.id, topic_revision: stamp?.revision ?? null };
  if (audience?.teacherId) {
    const { teacherId } = audience;
    const own = proof.valid && proof.votes.find(vote => vote.teacher_id === teacherId);
    result.own_decision = own?.decision ?? null;
    result.own_confirmed_at = own?.createdAt ?? null;
    result.can_confirm = ['PENDING_RESULT', 'PENDING_REVISION'].includes(reason) && !own && hasTeacher(live, teacherId);
    const revisions = await models.CoopTopicResultRevision.findAll({ where: { attempt_id: attempt.id }, order: revisionOrder, transaction });
    const history = [];
    for (const row of revisions.filter(item => hasTeacher(item.committee_snapshot, teacherId))) {
      const entry = row.id === revision?.id ? proof : await evidence(models, attempt, row, transaction);
      history.push({ revision: row.revision, status: entry.status, confirmed: entry.confirmed, required: entry.required, created_at: row.createdAt,
        own_decision: entry.valid ? entry.votes.find(vote => vote.teacher_id === teacherId)?.decision ?? null : null });
    }
    if (history.length) decision.history = [{ attempt_no: attempt.attempt_no, topic: attempt.topic, revisions: history }];
  }
  return decision;
}

function snapshotRead(models, callback) {
  return models.sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ, readOnly: true }, callback);
}

// C1 must call inside its mutation transaction before taking project-specific
// resource locks. All CO-09 schedule writes and topic changes serialize on Student.
async function finalEligibility(models, { studentId, projectId }, { transaction } = {}) {
  uuid(studentId); uuid(projectId);
  const read = async tx => {
    const context = await resultContext(models, studentId, { projectId, transaction: tx, lock: Boolean(transaction) });
    if (context.reason) return decline(context.reason);
    return inspect(models, context.project, context.exam, tx);
  };
  return transaction ? read(transaction) : snapshotRead(models, read);
}

async function managerHistory(models, examId, project, transaction) {
  const stamp = await models.CoopTopicRevision.findByPk(project.id, { transaction });
  const attempts = await models.CoopTopicExamAttempt.findAll({ where: { exam_id: examId }, order: attemptOrder, transaction });
  const revisions = await models.CoopTopicResultRevision.findAll({ where: { attempt_id: { [Op.in]: attempts.map(a => a.id) } }, order: revisionOrder, transaction });
  const votes = await models.CoopTopicResultConfirmation.findAll({ where: { result_revision_id: { [Op.in]: revisions.map(r => r.id) } }, transaction });
  return attempts.map(attempt => ({ attempt_no: attempt.attempt_no, topic: attempt.topic, topic_revision: attempt.topic_revision,
    status: attempt.status, schedule_version: attempt.schedule_version,
    invalidation_reason: attempt.project_id !== project.id || attempt.topic_revision !== stamp?.revision || attempt.topic !== project.topic || stamp?.topic !== project.topic
      ? 'TOPIC_INVALIDATED' : null,
    revisions: revisions.filter(row => row.attempt_id === attempt.id).map(row => {
      const result = revisionAggregate(attempt, row, votes.filter(vote => vote.result_revision_id === row.id));
      return { revision: row.revision, status: result.status, confirmed: result.confirmed, required: result.required,
        actor: row.created_by, reason: row.reason, previous_revision_id: row.previous_revision_id, created_at: row.createdAt };
    }),
  }));
}

async function studentResult(models, studentId, manager = false) {
  uuid(studentId);
  return snapshotRead(models, async transaction => {
    const context = await resultContext(models, studentId, { transaction });
    if (context.reason === 'STUDENT_NOT_FOUND') fail('ไม่พบนักศึกษาสหกิจศึกษาในขอบเขต', 404, 'CO09_NOT_FOUND');
    if (context.reason) return decline(context.reason);
    const result = await inspect(models, context.project, context.exam, transaction, manager ? 'manager' : undefined);
    if (manager && context.exam && result.reason !== 'SCHEMA_NOT_READY') {
      result.history = await managerHistory(models, context.exam.id, context.project, transaction);
    }
    return result;
  });
}

async function teacherResult(models, teacherId, examId) {
  uuid(teacherId); uuid(examId);
  return snapshotRead(models, async transaction => {
    const membership = await models.CoopTopicExamCommitteeMember.findOne({ where: { exam_id: examId, teacher_id: teacherId }, attributes: ['id'], transaction });
    if (!membership) fail('ไม่พบตารางสอบในขอบเขตกรรมการของคุณ', 404, 'CO09_NOT_FOUND');
    const exam = await models.CoopTopicExam.findByPk(examId, { attributes: ['id', 'student_id'], transaction });
    if (!exam) fail('ไม่พบตารางสอบในขอบเขตกรรมการของคุณ', 404, 'CO09_NOT_FOUND');
    const context = await resultContext(models, exam.student_id, { transaction });
    if (context.reason) return decline(context.reason);
    return inspect(models, context.project, context.exam, transaction, { teacherId });
  });
}

async function isScheduleLocked(models, exam, transaction) {
  if (!await resultSchemaReady(models, transaction)) return false;
  return committeeLocked(models, await latestAttempt(models, exam.id, transaction), transaction);
}

module.exports = { captureSchedule, prepareSchedule, confirmResult, openRevision, isScheduleLocked, finalEligibility, recordTopicChange, studentResult, teacherResult };
