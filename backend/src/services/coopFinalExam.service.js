const { Op, Transaction } = require('sequelize');
const { uuid } = require('../validators/roleWorkflow.validator');
const r = require('./coopTopicExam.rules');
const policy = require('./coopFinalExam.policy');
const { ADMIN_LOCK } = require('./superAdmin.service');
const { lockExamScheduling, assertNoExamConflict, locationKey } = require('./coopExamConflict.service');
const { finalEligibility } = require('./coopTopicResult.service');
const { assertSoloProjectOperation } = require('./studentProjectPartner.service');

const studentFields = ['id', 'student_id', 'first_name', 'last_name', 'major'];
const teacherFields = ['id', 'academic_title', 'first_name', 'last_name'];
const scheduleFields = ['id', 'student_id', 'project_id', 'version', 'status', 'starts_at', 'ends_at', 'mode', 'location', 'meeting_url', 'notes', 'reason'];
const coOpOnly = 'co_op';
const pageSize = 25;
const unavailableCodes = ['42P01', '42703'];
const pick = (item, fields) => Object.fromEntries(fields.map(key => [key, item[key]]));

function pageQuery(query, extra = []) {
  r.object(query, ['page', ...extra]);
  if (query.page === undefined) return 1;
  if (typeof query.page !== 'string' || !/^[1-9]\d{0,4}$/.test(query.page) || Number(query.page) > 10000) r.fail('หน้าข้อมูลไม่ถูกต้อง');
  return Number(query.page);
}

function searchFilter(query, fields) {
  const search = r.text(query.search, 100);
  const escaped = search.replace(/[\\%_]/g, '\\$&');
  return search ? { [Op.or]: fields.map(field => ({ [field]: { [Op.iLike]: `%${escaped}%` } })) } : {};
}

function pageOptions(page) { return { offset: (page - 1) * pageSize, limit: pageSize + 1 }; }
function pageResult(page, source, data) { return { data, page, has_next: page < 10000 && source.length > pageSize }; }

function evidenceOf(decision) {
  const result = decision?.result;
  if (decision?.eligible !== true || decision.reason !== 'PASSED' || result?.status !== 'PASSED'
    || !result.attempt_id || !Number.isInteger(result.result_revision) || result.result_revision < 1
    || !Number.isInteger(decision.topic_revision) || decision.topic_revision < 1
    || !Number.isInteger(result.required) || result.required < 1 || result.confirmed !== result.required) return null;
  try { uuid(decision.project_id); uuid(result.attempt_id); } catch { return null; }
  return { project_id: decision.project_id, topic_revision: decision.topic_revision, attempt_id: result.attempt_id,
    result_revision: result.result_revision, decision: 'PASSED', confirmed: result.confirmed, required: result.required };
}

function eligibilityView(decision, exam) {
  const effective = evidenceOf(decision);
  const saved = exam?.eligibility_snapshot;
  const decisionReason = effective ? 'PASSED' : !decision?.reason || decision.reason === 'PASSED' ? 'ELIGIBILITY_EVIDENCE_UNVERIFIED' : decision.reason;
  let reason = null;
  if (exam && !effective) reason = decisionReason;
  else if (exam && (!saved || saved.decision !== 'PASSED' || saved.student_id !== exam.student_id
    || saved.result_revision_id !== exam.eligibility_result_revision_id || effective.project_id !== exam.project_id || saved.project_id !== effective.project_id
    || saved.topic_revision !== effective.topic_revision || saved.attempt_id !== effective.attempt_id
    || saved.confirmed !== effective.confirmed || saved.required !== effective.required
    || exam.eligibility_attempt_id !== effective.attempt_id || saved.result_revision !== effective.result_revision)) reason = 'EVIDENCE_CHANGED';
  return { current: { eligible: Boolean(effective), reason: decisionReason, evidence: effective },
    review_required: Boolean(reason), review_state: reason ? 'ELIGIBILITY_REVIEW_REQUIRED' : null, review_reason: reason };
}

function createCoopFinalExamService(models) {
  const { sequelize, Student, Teacher, CoopProject, CoopFinalExam: Exam, CoopFinalExamCommitteeMember: Member, CoopFinalExamHistory: History } = models;

  async function ready(transaction) {
    const qi = sequelize.getQueryInterface();
    for (const model of [Exam, Member, History]) {
      if (!model || !await qi.tableExists(model.getTableName(), { transaction })) schemaError();
      const columns = await qi.describeTable(model.getTableName(), { transaction });
      if (!Object.values(model.getAttributes()).every(attribute => Object.hasOwn(columns, attribute.field))) schemaError();
    }
  }

  function schemaError() { r.fail('ระบบตารางสอบจบยังไม่พร้อมใช้งาน', 503, 'FINAL_EXAM_SCHEMA_NOT_READY'); }

  function readSnapshot(work) {
    return sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ, readOnly: true }, work);
  }

  async function managedWrite(context, work) {
    policy.assertSession(context);
    const transaction = await sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED });
    let committing = false;
    try {
      // Identical order to CO-09. Conflict reads use a fresh READ COMMITTED
      // snapshot after the advisory lock, never a snapshot from before waiting.
      await sequelize.query(ADMIN_LOCK, { transaction });
      await lockExamScheduling(sequelize, transaction);
      const actor = await policy.revalidate(context, models, transaction);
      await ready(transaction);
      const output = await work(transaction, actor);
      policy.assertSession(context);
      committing = true;
      await transaction.commit();
      return output;
    } catch (error) {
      if (!transaction.finished) await transaction.rollback().catch(() => {});
      if (committing) r.fail('ยังยืนยันผลบันทึกไม่ได้ กรุณาโหลดข้อมูลล่าสุดก่อนลองใหม่', 503, 'FINAL_EXAM_COMMIT_UNCERTAIN');
      throw error;
    }
  }

  function ownerContext(studentId, transaction, lock) {
    uuid(studentId);
    return Student.findByPk(studentId, { attributes: [...studentFields, 'track'], transaction, ...(lock ? { lock } : {}) });
  }

  function projectFor(studentId, transaction) {
    return CoopProject.findOne({ where: { student_id: studentId }, attributes: ['id', 'topic'], transaction });
  }

  async function current(studentId, project, transaction) {
    if (!project) return { eligible: false, reason: 'PROJECT_NOT_CURRENT' };
    const context = { studentId, projectId: project.id };
    if (transaction) return finalEligibility(models, context, { transaction });
    // The authoritative service owns its standalone read transaction. Do not
    // nest it inside our schedule snapshot or hold a pool connection waiting.
    try { return await finalEligibility(models, context, {}); }
    catch (error) {
      if (unavailableCodes.includes(error.original?.code || error.parent?.code)) return { eligible: false, reason: 'SCHEMA_NOT_READY' };
      throw error;
    }
  }

  async function committeeOf(examId, transaction) {
    const rows = await Member.findAll({ where: { exam_id: examId }, attributes: ['teacher_id', 'role', 'display_order'],
      include: [{ model: Teacher, as: 'teacher', attributes: teacherFields }], order: [['display_order', 'ASC'], ['teacher_id', 'ASC']], transaction });
    return rows.map(row => ({ ...pick(row, ['teacher_id', 'role', 'display_order']), teacher: row.teacher ? pick(row.teacher, teacherFields) : null }));
  }

  async function readSchedule(exam, transaction, manager = false, teacher = false) {
    if (!exam) return null;
    const fields = manager ? scheduleFields : scheduleFields.filter(field => !['notes', 'reason', ...(teacher ? ['student_id', 'project_id'] : [])].includes(field));
    return { ...pick(exam, fields), scheduled_topic: exam.eligibility_snapshot?.project_topic ?? null,
      timezone: 'Asia/Bangkok', committee: await committeeOf(exam.id, transaction),
      ...(manager ? { original_eligibility: exam.eligibility_snapshot } : {}) };
  }

  async function eligibleStudents(query) {
    const page = pageQuery(query, ['search']);
    const candidates = await readSnapshot(async transaction => {
      await ready(transaction);
      const rows = await Student.findAll({ where: { track: coOpOnly, ...searchFilter(query, ['student_id', 'first_name', 'last_name']) },
        attributes: studentFields, order: [['student_id', 'ASC'], ['id', 'ASC']], ...pageOptions(page), transaction });
      const projects = await CoopProject.findAll({ where: { student_id: { [Op.in]: rows.slice(0, pageSize).map(row => row.id) } },
        attributes: ['id', 'student_id', 'topic'], transaction });
      return { rows, projects: new Map(projects.map(project => [project.student_id, project])) };
    });
    const data = [];
    for (const student of candidates.rows.slice(0, pageSize)) {
      const project = candidates.projects.get(student.id);
      const decision = await current(student.id, project);
      if (decision.reason === 'SCHEMA_NOT_READY') schemaError();
      if (evidenceOf(decision)) data.push({ student: pick(student, studentFields), project: pick(project, ['id', 'topic']), eligibility: eligibilityView(decision, null) });
    }
    return pageResult(page, candidates.rows, data);
  }

  async function teachers(query) {
    const page = pageQuery(query, ['search']);
    return readSnapshot(async transaction => {
      await ready(transaction);
      const rows = await Teacher.findAll({ where: { status: 'active', ...searchFilter(query, ['first_name', 'last_name']) },
        attributes: teacherFields, order: [['first_name', 'ASC'], ['id', 'ASC']], ...pageOptions(page), transaction });
      return pageResult(page, rows, rows.slice(0, pageSize).map(row => pick(row, teacherFields)));
    });
  }

  async function detail(studentId, manager = false) {
    const snapshot = await readSnapshot(async transaction => {
      await ready(transaction);
      const student = await ownerContext(studentId, transaction);
      const exam = student && await Exam.findOne({ where: { student_id: student.id }, transaction });
      if (!student || (student.track !== coOpOnly && !exam)) r.fail('ไม่พบนักศึกษาในขอบเขตการสอบจบ', 404, 'FINAL_EXAM_NOT_FOUND');
      const project = await projectFor(student.id, transaction);
      return { student, exam, project, schedule: await readSchedule(exam, transaction, manager) };
    });
    const { student, exam, project, schedule } = snapshot;
    const eligibility = eligibilityView(await current(student.id, project), exam);
    return { student: pick(student, studentFields), project: project ? pick(project, ['id', 'topic']) : null,
      schedule, version: schedule?.version ?? 0, eligibility };
  }

  async function scheduleList(query, teacherId) {
    const page = pageQuery(query, teacherId ? [] : ['review']);
    if (teacherId) uuid(teacherId);
    if (query.review !== undefined && query.review !== 'required') r.fail('ตัวกรองการตรวจสอบไม่ถูกต้อง');
    const snapshot = await readSnapshot(async transaction => {
      await ready(transaction);
      const include = [{ model: Student, as: 'student', attributes: studentFields, required: true }];
      // The only Teacher query starts from real committee membership, not from
      // an Advisor/Supervisor role or from a filter supplied by the client.
      const assignments = teacherId ? await Member.findAll({ where: { teacher_id: teacherId }, attributes: ['exam_id'],
        include: [{ model: Exam, as: 'exam', required: true, include }],
        order: [[{ model: Exam, as: 'exam' }, 'starts_at', 'ASC'], ['exam_id', 'ASC']], ...pageOptions(page), transaction }) : null;
      const exams = assignments ? assignments.map(item => item.exam) : await Exam.findAll({ include,
        order: [['starts_at', 'ASC'], ['id', 'ASC']], ...pageOptions(page), transaction });
      const data = [];
      for (const exam of exams.slice(0, pageSize)) data.push({ exam, project: await projectFor(exam.student_id, transaction), schedule: await readSchedule(exam, transaction, !teacherId, Boolean(teacherId)) });
      return { exams, data };
    });
    const data = [];
    for (const { exam, project, schedule } of snapshot.data) {
      const eligibility = eligibilityView(await current(exam.student_id, project), exam);
      if (teacherId) delete eligibility.current.evidence;
      if (query.review !== 'required' || eligibility.review_required) data.push({ student: pick(exam.student, teacherId ? ['student_id', 'first_name', 'last_name'] : studentFields),
        project: teacherId ? { topic: schedule.scheduled_topic } : project ? pick(project, ['id', 'topic']) : null, schedule, eligibility });
    }
    return pageResult(page, snapshot.exams, data);
  }

  async function history(studentId, query) {
    uuid(studentId);
    const page = pageQuery(query);
    return readSnapshot(async transaction => {
      await ready(transaction);
      const exam = await Exam.findOne({ where: { student_id: studentId }, attributes: ['id'], transaction });
      if (!exam) r.fail('ไม่พบตารางสอบจบ', 404, 'FINAL_EXAM_NOT_FOUND');
      const rows = await History.findAll({ where: { exam_id: exam.id }, attributes: ['version', 'actor', 'snapshot', 'createdAt'],
        order: [['version', 'DESC']], ...pageOptions(page), transaction });
      return pageResult(page, rows, rows.slice(0, pageSize).map((row, index) => {
        const prior = rows[index + 1];
        return { ...row.toJSON(), previous_schedule: prior && prior.version === row.snapshot?.previous_version
          ? prior.snapshot?.schedule ?? null : null };
      }));
    });
  }

  async function writeHistory(exam, student, schedule, actor, previousVersion, action, eligibility, transaction) {
    const snapshot = { action, previous_version: previousVersion, version: exam.version, student: pick(student, studentFields),
      project_id: exam.project_id, eligibility_original: exam.eligibility_snapshot,
      eligibility_at_mutation: eligibility, schedule, committee: schedule.committee };
    await History.create({ exam_id: exam.id, version: exam.version, actor, snapshot }, { transaction });
  }

  async function save(studentId, body, header, context) {
    uuid(studentId);
    return managedWrite(context, async (transaction, actor) => {
      const student = await ownerContext(studentId, transaction, transaction.LOCK.UPDATE);
      if (!student) r.fail('ไม่พบนักศึกษา', 404, 'FINAL_EXAM_NOT_FOUND');
      await assertSoloProjectOperation(models, studentId, transaction);
      let exam = await Exam.findOne({ where: { student_id: studentId }, transaction, lock: transaction.LOCK.UPDATE });
      const previousVersion = exam?.version ?? 0;
      const previousStatus = exam?.status;
      r.revision(header, previousVersion);
      const values = r.schedule(body, exam?.status ?? 'unscheduled');
      if (values.status === 'cancelled') r.fail('ใช้ action ยกเลิกโดยเฉพาะ', 400, 'FINAL_EXAM_CANCEL_ACTION_REQUIRED');
      const project = await projectFor(studentId, transaction);
      const decision = await current(studentId, project, transaction); // rechecks under Student + Project locks
      const eligibility = eligibilityView(decision, exam);
      if (!eligibility.current.eligible || eligibility.review_required) {
        const schemaMissing = decision.reason === 'SCHEMA_NOT_READY';
        throw Object.assign(new Error('ผล CO-09 ปัจจุบันไม่ใช่หลักฐานที่ใช้ดำเนินการต่อได้'), {
          status: schemaMissing ? 503 : 409, finalEligibility: eligibility,
          code: schemaMissing ? 'FINAL_EXAM_ELIGIBILITY_NOT_READY' : exam ? 'ELIGIBILITY_REVIEW_REQUIRED' : 'FINAL_EXAM_NOT_ELIGIBLE',
        });
      }
      const { committee, ...changes } = values;
      for (const member of committee) member.teacher_id = member.teacher_id.toLowerCase();
      if (new Set(committee.map(item => item.teacher_id)).size !== committee.length) r.fail('กรรมการซ้ำในตารางสอบเดียวกัน');
      for (const teacherId of committee.map(item => item.teacher_id).sort()) {
        if (!await Teacher.findOne({ where: { id: teacherId, status: 'active' }, attributes: ['id'], lock: transaction.LOCK.SHARE, transaction })) {
          r.fail('ไม่พบอาจารย์กรรมการที่ใช้งานอยู่');
        }
      }
      await assertNoExamConflict(models, 'final', exam?.id, values, transaction);
      const evidence = eligibility.current.evidence;
      const revision = await models.CoopTopicResultRevision.findOne({ where: { attempt_id: evidence.attempt_id, revision: evidence.result_revision },
        attributes: ['id'], transaction });
      if (!revision || (exam && exam.eligibility_result_revision_id !== revision.id)) r.fail('ตรวจสอบหลักฐานผล CO-09 ไม่ได้', 409, 'ELIGIBILITY_REVIEW_REQUIRED');
      const updates = { ...changes, location_key: locationKey(values), updated_by: actor, version: previousVersion + 1 };
      if (!exam) {
        exam = await Exam.create({ student_id: student.id, project_id: project.id, eligibility_attempt_id: evidence.attempt_id,
          eligibility_result_revision_id: revision.id, eligibility_snapshot: { ...evidence, student_id: student.id, result_revision_id: revision.id,
            project_topic: project.topic, captured_at: new Date().toISOString() }, created_by: actor, ...updates }, { transaction });
      } else {
        await exam.update(updates, { transaction });
        await Member.destroy({ where: { exam_id: exam.id }, transaction });
      }
      if (committee.length) await Member.bulkCreate(committee.map(item => ({ ...item, exam_id: exam.id })), { validate: true, transaction });
      const schedule = await readSchedule(exam, transaction, true);
      const action = !previousVersion ? 'created' : previousStatus === 'cancelled' ? 'reopened'
        : values.status === 'rescheduled' || values.status === 'completed' ? values.status : 'updated';
      await writeHistory(exam, student, schedule, actor, previousVersion, action, evidence, transaction);
      return { schedule, version: exam.version, eligibility };
    });
  }

  async function cancel(studentId, body, header, context) {
    uuid(studentId);
    r.object(body, ['reason']);
    const reason = r.text(body.reason, 2000, true);
    return managedWrite(context, async (transaction, actor) => {
      const student = await ownerContext(studentId, transaction, transaction.LOCK.UPDATE);
      const exam = student && await Exam.findOne({ where: { student_id: studentId }, transaction, lock: transaction.LOCK.UPDATE });
      if (!exam) r.fail('ไม่พบตารางสอบจบ', 404, 'FINAL_EXAM_NOT_FOUND');
      const previousVersion = exam.version;
      r.revision(header, previousVersion);
      if (!r.TRANSITIONS[exam.status]?.includes('cancelled')) r.fail('ไม่อนุญาตให้ยกเลิกตารางสถานะนี้', 409, 'FINAL_EXAM_TRANSITION');
      // Cancellation is explicit and does not depend on the eligibility schema
      // or mutate old eligibility/committee/time evidence.
      await exam.update({ status: 'cancelled', reason, updated_by: actor, version: previousVersion + 1 }, { transaction });
      const schedule = await readSchedule(exam, transaction, true);
      await writeHistory(exam, student, schedule, actor, previousVersion, 'cancelled', null, transaction);
      return { schedule, version: exam.version };
    });
  }

  return { eligibleStudents, teachers, detail, scheduleList, history, save, cancel };
}

module.exports = { createCoopFinalExamService };
