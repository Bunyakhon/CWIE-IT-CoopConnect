const { Op, Transaction } = require('sequelize');
const r = require('./coopTopicExam.rules');
const { uuid } = require('../validators/roleWorkflow.validator');
const { createTopicDocumentStorage } = require('./coopTopicDocumentStorage');
const policy = require('./coopTopicExam.policy');
const results = require('./coopTopicResult.service');
const { assertAccountAccess } = require('./adminAccountAccess.service');
const { assertSoloProjectOperation } = require('./studentProjectPartner.service');
const { ADMIN_LOCK } = require('./superAdmin.service');
const { lockExamScheduling, assertNoExamConflict, locationKey } = require('./coopExamConflict.service');
const { authorizeActor } = require('./unifiedAuth.service');
const assignment = require('./coopAdvisorAssignmentPolicy');
const studentFields = ['id','student_id','first_name','last_name','major','coop_advisor_teacher_id'];
const teacherFields = ['id','academic_title','first_name','last_name'];
function topicDocumentName(value) {
  let original = typeof value === 'string' ? value : '';
  // Match project/profile multipart handling: explicit Unicode is already decoded.
  // Fatal decoding preserves real Latin-1 names and prevents replacement characters.
  if ([...original].every(character => character.codePointAt(0) <= 255)) {
    try { original = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(original, 'latin1')); }
    catch { /* Preserve the original when these are not valid UTF-8 bytes. */ }
  }
  return original.replaceAll('\\', '/').split('/').pop().replace(/[\x00-\x1f\x7f]/g, '').slice(0,255) || 'CO-09.pdf';
}
function createCoopTopicExamService(models, { storage = createTopicDocumentStorage() } = {}) {
  const { sequelize, Student, Teacher, CoopProject, CoopTopicDocument: Document, CoopTopicExam: Exam, CoopTopicExamCommitteeMember: Member, CoopTopicExamHistory: History } = models;
  async function tx(work, managerContext, teacherSession, studentSession) {
    const transaction = await sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED });
    let committing = false;
    try {
      await sequelize.query("SET LOCAL lock_timeout = '5s'", { transaction });
      await sequelize.query("SET LOCAL statement_timeout = '15s'", { transaction });
      // Match status/permission/logout/membership writers (including creation
      // of a previously absent account-control row): ADMIN before CO-09 locks.
      if (managerContext !== undefined || teacherSession || studentSession) await sequelize.query(ADMIN_LOCK, { transaction });
      // One common lock for scheduling/review/upload prevents cross-student room /
      // teacher phantoms across concurrent requests and application instances.
      await lockExamScheduling(sequelize, transaction);
      const actor = managerContext === undefined ? undefined : await policy.revalidateManager(managerContext, models, transaction);
      const result = await work(transaction, actor);
      if (managerContext !== undefined) policy.assertManagerSession(managerContext);
      if (teacherSession) assertTeacherSession(teacherSession);
      if (studentSession) assertStudentSession(studentSession);
      committing = true; await transaction.commit(); return result;
    } catch (error) {
      if (!transaction.finished) await transaction.rollback().catch(() => {});
      if (committing && studentSession) r.fail('ยังยืนยันผลการยื่นสอบไม่ได้ กรุณาโหลดสถานะการยื่นล่าสุดก่อนดำเนินการอีกครั้ง', 503, 'CO09_SUBMISSION_COMMIT_UNCERTAIN');
      if (committing) r.fail('ผลบันทึกยังไม่แน่ชัด กรุณาโหลดข้อมูลล่าสุดก่อนลองใหม่ ไฟล์ถูกเก็บไว้เพื่อตรวจสอบ', 503, 'CO09_COMMIT_UNCERTAIN');
      throw error;
    }
  }
  async function owner(studentId, transaction, lock = false) {
    uuid(studentId);
    const student = await Student.findOne({ where: { id: studentId, track: 'co_op' }, attributes: studentFields, transaction, ...(lock ? { lock: transaction.LOCK.UPDATE } : {}) });
    if (!student) r.fail('ไม่พบนักศึกษาสหกิจศึกษาในขอบเขต', 404, 'CO09_NOT_FOUND');
    return student;
  }
  const documentDTO = row => row ? {
    id: row.id, version: row.version, document_url: row.document_url, review_status: row.review_status,
    review_reason: row.review_reason, reviewed_at: row.reviewed_at,
    file: row.storage_path ? { original_name: topicDocumentName(row.original_name), file_size: Number(row.file_size), mime_type: row.mime_type, uploaded_at: row.uploaded_at } : null,
  } : { version: 0, document_url: '', review_status: 'missing', review_reason: '', reviewed_at: null, file: null };
  const submissionDTO = ({ classification, evidence }) => ({
    classification, locked: classification !== 'NOT_SUBMITTED',
    submitted_at: evidence?.source === 'official_submit' ? evidence.recorded_at : null,
  });
  function assertStudentSession(claims) {
    if (claims?.actor_type !== 'student' || claims.role !== 'student' || typeof claims.student_id !== 'string') r.fail('ต้องใช้บัญชีนักศึกษาเจ้าของรายการ', 403, 'CO09_FORBIDDEN');
    uuid(claims.id);
    if (!Number.isFinite(claims.iat) || !Number.isFinite(claims.exp) || claims.exp <= Date.now() / 1000) r.fail('Session หมดอายุ กรุณาเข้าสู่ระบบใหม่', 401, 'CO09_SESSION_REQUIRED');
  }
  async function submissionInputs(student, transaction) {
    const project = await CoopProject.findOne({ where: { student_id: student.id }, attributes: ['id', 'topic'], transaction });
    const document = await Document.findOne({ where: { student_id: student.id }, transaction });
    const advisor = student.coop_advisor_teacher_id === student.supervisor_teacher_id && student.coop_advisor_teacher_id
      ? await models.CoopProjectAdvisorRequest.findOne({ where: { student_id: student.id, assignment_type: 'project_advisor',
        status: 'confirmed', requested_advisor_teacher_id: student.coop_advisor_teacher_id }, transaction }) : null;
    return { project, document, advisor };
  }
  async function submissionStatus(studentId) {
    return sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ, readOnly: true }, async transaction => {
      const student = await Student.findOne({ where: { id: studentId, track: 'co_op' }, attributes: ['id','coop_advisor_teacher_id','supervisor_teacher_id'], transaction });
      if (!student) r.fail('ไม่พบนักศึกษาสหกิจศึกษาในขอบเขต', 404, 'CO09_NOT_FOUND');
      const state = await assignment.submissionState(models, studentId, transaction);
      if (state.classification !== 'NOT_SUBMITTED') return submissionDTO(state);
      const { project, document, advisor } = await submissionInputs(student, transaction);
      return { ...submissionDTO(state), version: document?.version ?? 0, project,
        has_document: !!(document?.storage_path || document?.document_url),
        advisor_request: advisor ? { id: advisor.id, version: advisor.version, teacher_id: advisor.requested_advisor_teacher_id } : null };
    });
  }
  async function submit(claims, body, header) {
    assertStudentSession(claims);
    r.object(body, ['expected_project_id', 'expected_topic', 'expected_advisor_request_id', 'expected_advisor_version']);
    uuid(body.expected_project_id); uuid(body.expected_advisor_request_id);
    if (typeof body.expected_topic !== 'string' || !body.expected_topic.trim() || body.expected_topic.length > 500
      || !Number.isSafeInteger(body.expected_advisor_version) || body.expected_advisor_version < 1) r.fail('ข้อมูลอ้างอิงการยื่นสอบไม่ถูกต้อง');
    return tx(async transaction => {
      const student = await Student.findOne({ where: { id: claims.id, track: 'co_op' },
        attributes: ['id','track','status','student_id','coop_advisor_teacher_id','supervisor_teacher_id'], transaction, lock: transaction.LOCK.UPDATE });
      if (!student || student.student_id !== claims.student_id) r.fail('ไม่พบนักศึกษาสหกิจศึกษาในขอบเขต', 404, 'CO09_NOT_FOUND');
      authorizeActor(student, 'student');
      assertStudentSession(claims);
      await assertAccountAccess(models, 'student', student.id, { transaction, issuedAt: claims.iat });
      await assertSoloProjectOperation(models, student.id, transaction);
      const { classification } = await assignment.submissionState(models, student.id, transaction);
      if (classification === 'SUBMITTED') assignment.fail('ADVISOR_SUBMISSION_LOCKED');
      if (classification !== 'NOT_SUBMITTED') assignment.fail('ADVISOR_SUBMISSION_UNKNOWN');
      assignment.assertPair(student);
      // Document, topic and advisor writers all serialize on Student. Snapshot
      // the specific reviewed inputs without mutating document review state.
      const { project, document, advisor } = await submissionInputs(student, transaction);
      r.revision(header, document?.version ?? 0);
      if (!document || !(document.storage_path || document.document_url)) r.fail('กรุณาบันทึกเอกสารสอบหัวข้อก่อนยื่นสอบ', 409, 'CO09_DOCUMENT_REQUIRED');
      if (!project?.topic?.trim()) r.fail('กรุณาบันทึกหัวข้อโครงการก่อนยื่นสอบ', 409, 'CO09_TOPIC_REQUIRED');
      if (!advisor?.confirmed_at) r.fail('ต้องมีหลักฐานการยืนยันอาจารย์ที่ปรึกษาโครงงานก่อนยื่นสอบ', 409, 'CO09_CONFIRMED_ADVISOR_REQUIRED');
      if (project.id !== body.expected_project_id || project.topic !== body.expected_topic || advisor.id !== body.expected_advisor_request_id
        || advisor.version !== body.expected_advisor_version) r.fail('หัวข้อหรือข้อมูลอาจารย์เปลี่ยนแล้ว กรุณาโหลดและตรวจสอบข้อมูลล่าสุด', 409, 'CO09_REVISION_CONFLICT');
      const teacher = await Teacher.findOne({ where: { id: advisor.requested_advisor_teacher_id, status: 'active' }, attributes: ['id'], transaction, lock: transaction.LOCK.SHARE });
      if (!teacher) r.fail('อาจารย์ที่ปรึกษาไม่พร้อม กรุณาติดต่อผู้ดูแลระบบ', 409, 'CO09_CONFIRMED_ADVISOR_REQUIRED');
      await assertAccountAccess(models, 'teacher', teacher.id, { transaction });
      const evidence = await models.CoopTopicSubmissionEvidence.create({ student_id: student.id, classification: 'SUBMITTED', source: 'official_submit', recorded_at: new Date(),
        snapshot: { actor: { id: student.id, role: 'student' }, project_id: project.id, topic: project.topic,
          document_id: document.id, document_version: document.version, advisor_request_id: advisor.id, advisor_request_version: advisor.version,
          advisor_teacher_id: teacher.id, supervisor_teacher_id: student.supervisor_teacher_id,
          advisor_confirmed_at: advisor.confirmed_at, confirmed_by_teacher_id: advisor.confirmed_by_teacher_id,
          confirmed_by_admin_id: advisor.confirmed_by_admin_id, student_confirmed_at: advisor.student_confirmed_at,
          student_confirmed_by_admin_id: advisor.student_confirmed_by_admin_id } }, { transaction });
      await assertAccountAccess(models, 'student', student.id, { transaction, issuedAt: claims.iat });
      return submissionDTO({ classification: 'SUBMITTED', evidence });
    }, undefined, undefined, claims);
  }
  async function examDTO(row, transaction, history = false) {
    if (!row) return { version: 0, status: 'unscheduled', committee: [] };
    const members = await Member.findAll({ where: { exam_id: row.id }, include: [{ model: Teacher, as: 'teacher', attributes: teacherFields }], order: [['display_order','ASC']], transaction });
    const data = Object.fromEntries(['id','version','status','starts_at','ends_at','mode','location','meeting_url','notes','reason'].map(key => [key, row[key]]));
    data.timezone = 'Asia/Bangkok';
    data.committee = members.map(item => ({ teacher_id: item.teacher_id, role: item.role, display_order: item.display_order, teacher: item.teacher }));
    if (history) {
      data.history = (await History.findAll({ where: { exam_id: row.id }, attributes: ['version','snapshot','createdAt','actor'], order: [['version','DESC']], transaction })).map(item => item.toJSON());
      data.committee_locked = await results.isScheduleLocked(models, row, transaction);
    }
    return data;
  }
  async function detail(studentId, history = false, transaction) {
    // Repeatable snapshot: schedule and committee cannot come from two revisions.
    if (!transaction) return sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ, readOnly: true }, t => detail(studentId, history, t));
    const student = await owner(studentId, transaction);
    const project = await CoopProject.findOne({ where: { student_id: studentId }, attributes: ['id','topic'], transaction });
    const advisor = student.coop_advisor_teacher_id ? await Teacher.findByPk(student.coop_advisor_teacher_id, { attributes: teacherFields, transaction }) : null;
    return { student, project, advisor, document: documentDTO(await Document.findOne({ where: { student_id: studentId }, transaction })), exam: await examDTO(await Exam.findOne({ where: { student_id: studentId }, transaction }), transaction, history) };
  }
  async function saveDocument(studentId, body, header, file) {
    r.object(body, file ? [] : ['document_url']);
    if (!file && !Object.hasOwn(body, 'document_url')) r.fail('กรุณาระบุ document_url ให้ชัดเจน');
    const url = file ? undefined : r.overleafUrl(body.document_url);
    if (file) r.pdf(file);
    return tx(async transaction => {
      await owner(studentId, transaction, true);
      let row = await Document.findOne({ where: { student_id: studentId }, transaction, lock: transaction.LOCK.UPDATE });
      r.revision(header, row?.version || 0);
      const changes = { review_reason: '', reviewed_at: null, reviewed_by: null, version: (row?.version || 0) + 1 };
      if (file) {
        changes.storage_path = await storage.write(studentId, file.buffer);
        // Avoid user-supplied path components in displayed/downloaded filenames.
        changes.original_name = topicDocumentName(file.originalname);
        Object.assign(changes, { file_size: file.buffer.length, mime_type: 'application/pdf', uploaded_at: new Date() });
      } else changes.document_url = url;
      changes.review_status = (file || row?.storage_path || url) ? 'pending' : 'missing';
      if (row) await row.update(changes, { transaction }); else row = await Document.create({ student_id: studentId, ...changes }, { transaction });
      return documentDTO(row);
    });
  }
  async function review(studentId, body, header, managerContext) {
    policy.assertManagerSession(managerContext);
    r.object(body, ['review_status','review_reason']);
    if (!['needs_revision','approved'].includes(body.review_status)) r.fail('สถานะตรวจเอกสารไม่ถูกต้อง');
    const reason = r.text(body.review_reason, 2000, body.review_status === 'needs_revision');
    return tx(async (transaction, actor) => {
      await owner(studentId, transaction, true);
      const row = await Document.findOne({ where: { student_id: studentId }, transaction, lock: transaction.LOCK.UPDATE });
      r.revision(header, row?.version || 0);
      if (!row || (!row.storage_path && !row.document_url)) r.fail('ยังไม่มีเอกสารให้ตรวจ', 409);
      policy.assertManagerSession(managerContext);
      await row.update({ review_status: body.review_status, review_reason: reason, reviewed_at: new Date(), reviewed_by: actor, version: row.version + 1 }, { transaction });
      return documentDTO(row);
    }, managerContext);
  }
  async function saveSchedule(studentId, body, header, managerContext, replacement) {
    policy.assertManagerSession(managerContext);
    return tx(async (transaction, actor) => {
      await owner(studentId, transaction, true);
      await assertSoloProjectOperation(models, studentId, transaction);
      let row = await Exam.findOne({ where: { student_id: studentId }, transaction, lock: transaction.LOCK.UPDATE });
      const previousVersion = row?.version || 0;
      r.revision(header, previousVersion);
      const values = r.schedule(body, replacement ? 'unscheduled' : row?.status || 'unscheduled');
      if (replacement && values.status !== 'scheduled') r.fail('กรุณากำหนดสถานะจัดสอบใหม่');
      const project = await CoopProject.findOne({ where: { student_id: studentId }, transaction, lock: transaction.LOCK.UPDATE });
      if (!project?.topic?.trim()) r.fail('กรุณาบันทึกหัวข้อโครงการก่อนจัดตารางสอบ', 409);
      const state = await results.prepareSchedule(models, row, project, values, replacement, transaction);
      for (const id of state?.locked ? [] : values.committee.map(item => item.teacher_id).sort()) {
        if (!await Teacher.findOne({ where: { id, status: 'active' }, attributes: ['id'], transaction, lock: transaction.LOCK.SHARE })) r.fail('ไม่พบอาจารย์กรรมการที่ใช้งานอยู่');
      }
      const location_key = locationKey(values);
      await assertNoExamConflict(models, 'topic', row?.id, values, transaction);
      const { committee, ...changes } = values;
      Object.assign(changes, { location_key, project_id: project.id, updated_by: actor, version: previousVersion + 1 });
      policy.assertManagerSession(managerContext);
      if (row) await row.update(changes, { transaction });
      else row = await Exam.create({ student_id: studentId, created_by: actor, ...changes }, { transaction });
      if (!state?.locked) {
        await Member.destroy({ where: { exam_id: row.id }, transaction });
        if (committee.length) await Member.bulkCreate(committee.map(item => ({ ...item, exam_id: row.id })), { transaction, validate: true });
      }
      const result = await examDTO(row, transaction);
      await results.captureSchedule(models, row, project, result, actor, transaction, state, replacement);
      const snapshot = { ...result, topic: project.topic, ...(replacement ? { action: replacement.kind,
        replacement_reason: replacement.kind === 'retake' ? 'RESULT_FAILED' : 'TOPIC_REVISION_CHANGED',
        previous_attempt_id: replacement.attempt_id, previous_result_revision: replacement.result_revision } : {}) };
      await History.create({ exam_id: row.id, version: row.version, actor, snapshot }, { transaction });
      return { ...result, committee_locked: Boolean(state?.locked) };
    }, managerContext);
  }
  async function scheduleReplacement(studentId, body, header, managerContext, kind) {
    const newTopic = kind === 'new-topic';
    r.object(body, ['attempt_id', 'result_revision', 'schedule', ...(newTopic ? ['topic_revision'] : [])]);
    if (newTopic && (!Number.isInteger(body.topic_revision) || body.topic_revision < 1)) r.fail('Revision หัวข้อโครงการไม่ถูกต้อง');
    return saveSchedule(studentId, body.schedule, header, managerContext, { ...expectedResult(body), kind, topic_revision: body.topic_revision });
  }
  function expectedResult(body, allowLegacy = false) {
    if (!allowLegacy || body.attempt_id !== null) uuid(body.attempt_id);
    if (!Number.isInteger(body.result_revision) || body.result_revision < 1) r.fail('Revision ผลสอบไม่ถูกต้อง');
    return { attempt_id: body.attempt_id, result_revision: body.result_revision };
  }
  function assertTeacherSession(claims) {
    if (claims?.actor_type !== 'teacher' || !['teacher', 'department_head'].includes(claims.role) || claims.teacher_id !== claims.id) r.fail('ไม่มีสิทธิ์ยืนยันผลสอบ', 403, 'CO09_FORBIDDEN');
    uuid(claims.id);
    if (!Number.isFinite(claims.iat) || !Number.isFinite(claims.exp) || claims.exp <= Date.now() / 1000) r.fail('Session หมดอายุหรือไม่ถูกต้อง', 401, 'CO09_SESSION_REQUIRED');
  }
  async function confirmResult(examId, body, header, claims) {
    assertTeacherSession(claims); uuid(examId);
    r.object(body, ['attempt_id', 'result_revision', 'decision']);
    const expected = expectedResult(body, true);
    if (!['PASS', 'FAIL'].includes(body.decision)) r.fail('ผลยืนยันต้องเป็น PASS หรือ FAIL');
    return tx(async transaction => {
      const found = await Exam.findByPk(examId, { attributes: ['student_id'], transaction });
      if (!found) r.fail('ไม่พบรอบสอบ', 404, 'CO09_NOT_FOUND');
      await owner(found.student_id, transaction, true);
      const exam = await Exam.findOne({ where: { id: examId, student_id: found.student_id }, transaction, lock: transaction.LOCK.UPDATE });
      if (!exam) r.fail('ไม่พบรอบสอบ', 404, 'CO09_NOT_FOUND');
      assertTeacherSession(claims);
      const teacher = await Teacher.findOne({ where: { id: claims.id, status: 'active' }, attributes: ['id', 'is_department_head'], transaction, lock: transaction.LOCK.SHARE });
      if (!teacher || (claims.role === 'department_head' && !teacher.is_department_head)) r.fail('ไม่มีสิทธิ์ยืนยันผลสอบ', 403, 'CO09_FORBIDDEN');
      await assertAccountAccess(models, 'teacher', teacher.id, { transaction, issuedAt: claims.iat });
      try { await assertSoloProjectOperation(models, found.student_id, transaction); }
      catch (error) {
        // The persisted committee is resolved by confirmResult below. Do not
        // disclose membership to a teacher before committee authorization.
        if (error.code === 'PARTNER_POLICY_PENDING') r.fail('ไม่มีสิทธิ์ยืนยันผลสอบ', 403, 'CO09_FORBIDDEN');
        throw error;
      }
      const project = await CoopProject.findOne({ where: { student_id: found.student_id }, transaction, lock: transaction.LOCK.UPDATE });
      if (!project || project.id !== exam.project_id) r.fail('ไม่พบโครงการปัจจุบันของรอบสอบ', 409, 'CO09_TOPIC_INVALIDATED');
      return results.confirmResult(models, { exam, project, teacherId: teacher.id, expected, decision: body.decision, header }, transaction);
    }, undefined, claims);
  }
  async function openResultRevision(studentId, body, header, managerContext) {
    policy.assertManagerSession(managerContext);
    r.object(body, ['attempt_id', 'result_revision', 'reason']);
    const expected = expectedResult(body), reason = r.text(body.reason, 2000, true);
    return tx(async (transaction, actor) => {
      await owner(studentId, transaction, true);
      await assertSoloProjectOperation(models, studentId, transaction);
      const exam = await Exam.findOne({ where: { student_id: studentId }, transaction, lock: transaction.LOCK.UPDATE });
      if (!exam) r.fail('ไม่พบรอบสอบ', 404, 'CO09_NOT_FOUND');
      r.revision(header, exam.version);
      const project = await CoopProject.findOne({ where: { student_id: studentId }, transaction, lock: transaction.LOCK.UPDATE });
      if (!project || project.id !== exam.project_id) r.fail('ไม่พบโครงการปัจจุบันของรอบสอบ', 409, 'CO09_TOPIC_INVALIDATED');
      return results.openRevision(models, { exam, project, expected, actor, reason }, transaction);
    }, managerContext);
  }
  async function list(query) {
    r.object(query, ['search','page']);
    const search = r.text(query.search, 100), page = query.page === undefined ? 1 : Number(query.page);
    if (!Number.isInteger(page) || page < 1 || page > 10000) r.fail('หน้าข้อมูลไม่ถูกต้อง');
    const where = { track: 'co_op' };
    if (search) where[Op.or] = ['student_id','first_name','last_name'].map(key => ({ [key]: { [Op.iLike]: `%${search.replace(/[\\%_]/g, '\\$&')}%` } }));
    return sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ, readOnly: true }, async transaction => {
      const rows = await Student.findAll({ where, attributes: studentFields, order: [['student_id','ASC']], offset: (page - 1) * 25, limit: 26, transaction });
      const data = [];
      for (const row of rows.slice(0,25)) data.push(await detail(row.id, false, transaction));
      return { data, page, has_next: rows.length > 25 };
    });
  }
  async function directory() { return { data: await Teacher.findAll({ where: { status: 'active' }, attributes: teacherFields, order: [['first_name','ASC'],['id','ASC']] }) }; }
  async function teacherSchedule(teacherId, query) {
    uuid(teacherId);
    r.object(query, ['page']);
    const page = query.page === undefined ? 1 : Number(query.page);
    if (!Number.isInteger(page) || page < 1 || page > 10000) r.fail('หน้าข้อมูลไม่ถูกต้อง');
    return sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ, readOnly: true }, async transaction => {
      const assignments = await Member.findAll({
        where: { teacher_id: teacherId }, attributes: ['exam_id'],
        include: [{ model: Exam, as: 'exam', required: true,
          attributes: ['id','status','starts_at','ends_at','mode','location','meeting_url'],
          include: [
            { model: Student, as: 'student', required: true, attributes: ['student_id','first_name','last_name'] },
            { model: CoopProject, as: 'project', required: true, attributes: ['topic'] },
          ],
        }],
        order: [[{ model: Exam, as: 'exam' }, 'starts_at', 'ASC NULLS LAST'], ['exam_id', 'ASC']],
        offset: (page - 1) * 25, limit: 26, transaction,
      });
      const exams = assignments.slice(0, 25).map(item => item.exam.toJSON());
      const members = exams.length ? await Member.findAll({
        where: { exam_id: { [Op.in]: exams.map(exam => exam.id) } },
        attributes: ['exam_id','role'], include: [{ model: Teacher, as: 'teacher', attributes: teacherFields.slice(1) }],
        order: [['display_order','ASC']], transaction,
      }) : [];
      const byExam = new Map(exams.map(exam => [exam.id, []]));
      for (const member of members) byExam.get(member.exam_id).push({ role: member.role, teacher: member.teacher });
      return { data: exams.map(exam => ({ ...exam, committee: byExam.get(exam.id) })), page, has_next: assignments.length > 25 && page < 10000 };
    });
  }
  async function file(studentId) {
    await owner(studentId);
    const row = await Document.findOne({ where: { student_id: studentId } });
    if (!row?.storage_path) r.fail('ไม่พบไฟล์ CO-09', 404);
    return { buffer: await storage.read(studentId, row.storage_path), name: topicDocumentName(row.original_name) };
  }
  return { detail, list, directory, teacherSchedule, saveDocument, submissionStatus, submit, review, saveSchedule, confirmResult, openResultRevision,
    scheduleRetake: (id, body, header, context) => scheduleReplacement(id, body, header, context, 'retake'),
    scheduleNewTopic: (id, body, header, context) => scheduleReplacement(id, body, header, context, 'new-topic'), file };
}
module.exports = { createCoopTopicExamService };
