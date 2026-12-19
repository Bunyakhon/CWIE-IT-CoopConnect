const { Op } = require('sequelize');
const { fail } = require('./coopTopicExam.rules');

const ACTIVE = ['scheduled', 'rescheduled'];
// Existing CO-09 advisory lock; both writers acquire it on the same connection
// before any conflict read. Never introduce a second lock key for Final.
const lockExamScheduling = (sequelize, transaction) => sequelize.query('SELECT pg_advisory_xact_lock(2140909)', { transaction });
const tableNames = { exam: 'coop_final_exams', member: 'coop_final_exam_committee_members', history: 'coop_final_exam_history' };

function locationKey(values) {
  return values.mode === 'onsite' ? values.location.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase() : '';
}

async function finalConflictState(models, transaction) {
  const qi = models.sequelize.getQueryInterface();
  const examExists = await qi.tableExists(tableNames.exam, { transaction });
  const memberExists = await qi.tableExists(tableNames.member, { transaction });
  if (!examExists && !memberExists) return 'absent';
  if (!examExists || !memberExists || !models.CoopFinalExam || !models.CoopFinalExamCommitteeMember) return 'partial';
  const exam = await qi.describeTable(tableNames.exam, { transaction });
  const member = await qi.describeTable(tableNames.member, { transaction });
  return ['id', 'status', 'starts_at', 'ends_at', 'location_key'].every(key => Object.hasOwn(exam, key))
    && ['exam_id', 'teacher_id'].every(key => Object.hasOwn(member, key)) ? 'ready' : 'partial';
}

async function assertNoExamConflict(models, type, currentId, values, transaction) {
  if (!ACTIVE.includes(values.status)) return;
  const namespace = type === 'topic' ? 'CO09' : 'FINAL_EXAM';
  const finalState = await finalConflictState(models, transaction);
  if (finalState === 'partial' || (type === 'final' && finalState !== 'ready')) {
    fail('ระบบยังตรวจเวลาชนกับตารางสอบจบไม่ได้', 503, `${namespace}_CROSS_EXAM_SCHEMA_NOT_READY`);
  }
  const sources = [{ type: 'topic', exam: models.CoopTopicExam, member: models.CoopTopicExamCommitteeMember }];
  if (finalState === 'ready') sources.push({ type: 'final', exam: models.CoopFinalExam, member: models.CoopFinalExamCommitteeMember });
  if (type === 'final') sources.reverse();
  const room = locationKey(values);
  const teacherIds = new Set(values.committee.map(item => item.teacher_id.toLowerCase()));
  for (const source of sources) {
    const overlaps = await source.exam.findAll({
      where: { status: { [Op.in]: ACTIVE }, starts_at: { [Op.lt]: values.ends_at }, ends_at: { [Op.gt]: values.starts_at },
        ...(currentId && source.type === type ? { id: { [Op.ne]: currentId } } : {}) },
      attributes: ['id', 'location_key'], transaction,
    });
    for (const other of overlaps) {
      if (room && room === other.location_key) fail('ห้องสอบมีตารางซ้อนในช่วงเวลานี้', 409, `${namespace}_ROOM_CONFLICT`);
      if (!teacherIds.size) continue;
      const others = await source.member.findAll({ where: { exam_id: other.id }, attributes: ['teacher_id'], transaction });
      if (others.some(item => teacherIds.has(item.teacher_id.toLowerCase()))) {
        fail('กรรมการมีตารางสอบซ้อนในช่วงเวลานี้', 409, `${namespace}_COMMITTEE_CONFLICT`);
      }
    }
  }
}

module.exports = { lockExamScheduling, assertNoExamConflict, locationKey, tableNames };
