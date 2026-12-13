const { createHash } = require("node:crypto");
const { Op } = require("sequelize");
const { profileRevision } = require("./studentProfileIntegrity");
const rules = require("./studentProfileValidation");
const specs = require("../models/studentProfileAggregate.schema");
const { CONTACT_FIELDS, LEGACY_FRIEND_FIELDS } = require("./studentProfileContacts");
const { createNationalIdStorage } = require("./studentProfileNationalId");
const { englishTitleColumnReady } = require("./studentProfileEnglishTitle");
const OWNER_ATTRIBUTES = ["id", "student_id", "first_name", "last_name", "email", "major", "year_level", "gpa", "profile_image", "track", "status", "advisor_teacher_id", "coop_advisor_teacher_id", "department", "faculty", "last_semester_gpa", "profile_data_revision"];
const PROFILE_ATTRIBUTES = ["id", "student_id", ...rules.EDITABLE_PROFILE_FIELDS, "createdAt", "updatedAt"];
const PROFILE_STORAGE_ATTRIBUTES = [...PROFILE_ATTRIBUTES.filter(field => field !== "national_id"), ...rules.PRIVATE_PROFILE_FIELDS];
const storageAttributes = (contacts, title) => PROFILE_STORAGE_ATTRIBUTES.filter(field => (contacts || !CONTACT_FIELDS.includes(field)) && (title || field !== "english_prefix"));
const FILE_ATTRIBUTES = ["id", "student_id", "file_type", "original_name", "mime_type", "file_size", "document_label", "content_sha256", "document_version", "supersedes_file_id", "is_current", "createdAt", "updatedAt"];
const TEACHER_ATTRIBUTES = ["id", "academic_title", "first_name", "last_name", "email", "department", "major", "position", "status"];
const plain = instance => instance?.get ? instance.get({ plain: true }) : instance;
const pick = (instance, fields) => Object.fromEntries(fields.map(field => [field, plain(instance)?.[field] ?? null]));
function difference(current, patch) {
  return Object.fromEntries(Object.entries(patch).filter(([field, value]) => {
    const existing = current?.[field] ?? null;
    if (value !== null && existing !== null && ["gpa", "last_semester_gpa", "height_cm", "weight_kg"].includes(field)) return Number(existing) !== Number(value);
    return existing !== value;
  }));
}
function aggregateRevision(snapshot) {
  const student = pick(snapshot.student, ["id", ...rules.STUDENT_FIELDS, "profile_image", "profile_data_revision"]);
  student.profile_data_revision = String(student.profile_data_revision ?? "0");
  for (const field of ["gpa", "last_semester_gpa"]) if (student[field] !== null) student[field] = Number(student[field]).toFixed(2);
  const profile = snapshot.profile ? pick(snapshot.profile, rules.EDITABLE_PROFILE_FIELDS) : null;
  if (profile) for (const field of ["height_cm", "weight_kg"]) if (profile[field] !== null) profile[field] = Number(profile[field]);
  const relations = Object.fromEntries(Object.keys(rules.RELATIONS).map(key => [key, snapshot[key].map(row => {
    const result = { ...row };
    if (result.gpa !== undefined && result.gpa !== null) result.gpa = Number(result.gpa).toFixed(2);
    return result;
  })]));
  return '"' + createHash("sha256").update(JSON.stringify(["student-profile-aggregate-v2", student, profileRevision(student.id, snapshot.profile), profile, relations, snapshot.documents])).digest("hex") + '"';
}
function createStudentProfileAggregateService(models, nationalId = createNationalIdStorage()) {
  const { Student, StudentProfile, Teacher, StudentFile, sequelize } = models;
  async function owner(id, transaction, lock) {
    if (!rules.UUID.test(id || "")) rules.fail("Student authorization is required", 403);
    const student = await Student.findByPk(id, { attributes: OWNER_ATTRIBUTES, transaction, lock });
    if (!student) rules.fail("ไม่พบข้อมูลนักศึกษา", 404);
    return student;
  }
  async function snapshot(student, transaction) {
    const studentId = student.id;
    // Source may be deployed before the separately authorized additive DDL. Keep
    // all existing profile operations available without selecting absent columns.
    const columns = await sequelize.getQueryInterface().describeTable("student_profiles", { transaction });
    const contactsAvailable = CONTACT_FIELDS.every(field => Object.hasOwn(columns, field));
    const titleAvailable = englishTitleColumnReady(columns.english_prefix);
    const attributes = storageAttributes(contactsAvailable, titleAvailable);
    const profile = await StudentProfile.findOne({ where: { student_id: studentId }, attributes, transaction });
    const data = { student: pick(student, OWNER_ATTRIBUTES.filter(field => field !== "profile_data_revision")), profile: profile ? pick(profile, PROFILE_ATTRIBUTES) : null };
    if (data.profile) data.profile.national_id = await nationalId.decrypt(plain(profile), studentId);
    if (data.profile && !titleAvailable) delete data.profile.english_prefix;
    data.profile_contacts_available = contactsAvailable;
    data.profile_english_prefix_available = titleAvailable;
    const educationColumns = await sequelize.getQueryInterface().describeTable("student_education_records", { transaction });
    const educationStatus = educationColumns.education_status;
    data.education_status_available = !!educationStatus && educationStatus.allowNull === true && /(?:CHARACTER VARYING|VARCHAR)\(16\)/i.test(educationStatus.type);
    const addressColumns = await sequelize.getQueryInterface().describeTable("student_addresses", { transaction });
    const moo = addressColumns.moo;
    data.address_moo_available = !!moo && moo.allowNull === true && /^(?:CHARACTER VARYING|VARCHAR)\(2\)$/i.test(moo.type) && moo.defaultValue == null;
    // A legacy layout requires an explicitly approved inspection/backfill plan.
    // Never infer that legacy columns are empty, or query PII just for readiness.
    data.close_friends_legacy_pending = LEGACY_FRIEND_FIELDS.some(field => Object.hasOwn(columns, field));
    const qi = sequelize.getQueryInterface();
    const friendTable = specs.tables.student_close_friends;
    const friendColumns = await qi.tableExists("student_close_friends", { transaction })
      ? await qi.describeTable("student_close_friends", { transaction }) : {};
    data.close_friends_available = !data.close_friends_legacy_pending
      && Object.keys(friendTable.columns).every(field => Object.hasOwn(friendColumns, field));
    // Counter is server-managed metadata and is used only to derive an opaque validator.
    const internal = { ...data, student: { ...data.student, profile_data_revision: student.profile_data_revision ?? "0" } };
    for (const [kind, spec] of Object.entries(rules.RELATIONS)) {
      const attributes = relationAttributes(kind, data);
      data[kind] = kind === "close_friends" && !Object.keys(friendTable.columns).every(field => Object.hasOwn(friendColumns, field)) ? []
        : (await models[spec.model].findAll({ where: { student_id: studentId }, attributes, transaction, order: [["id", "ASC"]] })).map(row => pick(row, attributes));
      internal[kind] = data[kind];
    }
    data.documents = (await StudentFile.findAll({ where: { student_id: studentId, file_type: { [Op.in]: specs.newFileTypes }, is_current: true }, attributes: FILE_ATTRIBUTES, transaction, order: [["id", "ASC"]] })).map(row => pick(row, FILE_ATTRIBUTES));
    internal.documents = data.documents;
    data.profile_revision = aggregateRevision(internal);
    for (const [foreign, alias] of [["advisor_teacher_id", "advisorTeacher"], ["coop_advisor_teacher_id", "coopAdvisorTeacher"]]) {
      data.student[alias] = student[foreign] ? plain(await Teacher.findByPk(student[foreign], { attributes: TEACHER_ATTRIBUTES, transaction })) : null;
    }
    data.student.profile = data.profile;
    return { ...data, data: data.student, success: true };
  }
  async function read(id, inspect) {
    return sequelize.transaction(async transaction => {
      const student = await owner(id, transaction, transaction.LOCK.SHARE);
      const data = await snapshot(student, transaction);
      // Import status must inspect its file receipt while this same owner lock
      // is held, after any in-flight writer has committed or rolled back.
      return inspect ? inspect({ student, snapshot: data, transaction }) : data;
    });
  }
  async function mutate(id, expected, operation) {
    rules.revision(expected);
    return sequelize.transaction(async transaction => {
      const student = await owner(id, transaction, transaction.LOCK.UPDATE);
      const before = await snapshot(student, transaction);
      if (before.profile_revision !== expected) {
        const error = Object.assign(new Error("ข้อมูลเปลี่ยนแล้ว กรุณาตรวจสอบประวัติล่าสุดก่อนบันทึก"), {
          status: 409, code: "STUDENT_PROFILE_CONFLICT", latest: before,
        });
        throw error;
      }
      const result = await operation({ student, before, transaction });
      if (result.changed) {
        // Keep BIGINT as decimal string; never coerce a revision counter to Number.
        const counter = BigInt(student.profile_data_revision ?? "0") + 1n;
        if (counter > 9223372036854775807n) rules.fail("Profile revision counter exhausted", 503);
        await student.update({ profile_data_revision: counter.toString() }, { transaction, fields: ["profile_data_revision"] });
      }
      return { status: result.status || 200, body: { ...(await snapshot(student, transaction)), ...result.response } };
    });
  }
  async function writeProfile(context, patch) {
    const { before, student, transaction } = context;
    if (Object.hasOwn(patch, "english_prefix") && !before.profile_english_prefix_available) {
      rules.fail("BLOCKED: ยังไม่พร้อมบันทึก Title (English) ต้องติดตั้งคอลัมน์ที่ได้รับอนุญาตก่อน Draft ยังอยู่", 503, "PROFILE_ENGLISH_TITLE_SCHEMA_PENDING");
    }
    if (!before.profile_contacts_available && CONTACT_FIELDS.some(field => Object.hasOwn(patch, field))) {
      rules.fail("ยังไม่เปิดบันทึกข้อมูลติดต่อเพิ่มเติม กรุณาติดต่อผู้ดูแลระบบ", 503, "PROFILE_CONTACTS_SCHEMA_PENDING");
    }
    const changes = difference(before.profile, patch);
    if (!Object.keys(changes).length) return false;
    rules.validateProfileState({ ...(before.profile || {}), ...changes });
    if (Object.hasOwn(changes, "national_id")) {
      Object.assign(changes, await nationalId.encrypt(changes.national_id, student.id));
      delete changes.national_id;
    }
    const attributes = storageAttributes(before.profile_contacts_available, before.profile_english_prefix_available);
    const profile = await StudentProfile.findOne({ where: { student_id: student.id }, attributes, transaction, lock: transaction.LOCK.UPDATE });
    if (profile) await profile.update(changes, { transaction, fields: Object.keys(changes) });
    else await StudentProfile.create({ student_id: student.id, ...changes }, { transaction, fields: ["student_id", ...Object.keys(changes), "id"] });
    return true;
  }
  async function writeStudent(context, patch) {
    const { student, transaction } = context;
    const changes = difference(student, patch);
    if (!Object.keys(changes).length) return false;
    const classAdvisorChanged = Object.hasOwn(changes, 'advisor_teacher_id');
    const previousClassAdvisor = student.advisor_teacher_id;
    if (classAdvisorChanged) await require('./coopClassAdvisor.service').assertClassAdvisorChange(models, student.id, transaction);
    if (changes.advisor_teacher_id && !await Teacher.findOne({ where: { id: changes.advisor_teacher_id, status: "active" }, attributes: ["id"], transaction })) rules.fail("ไม่พบอาจารย์ที่ปรึกษาที่ active");
    await student.update(changes, { transaction, fields: Object.keys(changes) });
    if (classAdvisorChanged) await require('./coopClassAdvisor.service').recordClassAdvisorChange(models, student, previousClassAdvisor, { actor_student_id: student.id }, transaction);
    return true;
  }
  async function ownedChild(context, kind, id) {
    if (!rules.UUID.test(id || "")) rules.fail("รหัสรายการไม่ถูกต้อง");
    const pending = kind === "education" && context.before.education_status_available === false || kind === "addresses" && context.before.address_moo_available === false;
    const attributes = pending ? relationAttributes(kind, context.before) : undefined;
    const record = await models[rules.RELATIONS[kind].model].findOne({ where: { id, student_id: context.student.id }, ...(attributes ? { attributes } : {}), transaction: context.transaction, lock: context.transaction.LOCK.UPDATE });
    if (!record) rules.fail("ไม่พบรายการของนักศึกษา", 404);
    return record;
  }
  function relationAttributes(kind, state) {
    return Object.keys(specs.tables[rules.RELATIONS[kind].table].columns).filter(field =>
      !(kind === "education" && state.education_status_available === false && field === "education_status")
      && !(kind === "addresses" && state.address_moo_available === false && field === "moo"));
  }
  async function childOperation(context, kind, action, id, patch) {
    if (kind === "close_friends" && !context.before.close_friends_available) {
      rules.fail(context.before.close_friends_legacy_pending ? "ต้องตรวจและรักษาข้อมูลเพื่อนสนิทเดิมก่อนเปิดบันทึก" : "ยังไม่เปิดบันทึกข้อมูลเพื่อนสนิท กรุณาติดต่อผู้ดูแลระบบ", 503,
        context.before.close_friends_legacy_pending ? "CLOSE_FRIENDS_LEGACY_REVIEW_REQUIRED" : "CLOSE_FRIENDS_SCHEMA_PENDING");
    }
    const model = models[rules.RELATIONS[kind].model];
    const educationPending = kind === "education" && context.before.education_status_available === false;
    if (educationPending && Object.hasOwn(patch, "education_status")) rules.fail("สถานะการศึกษายังไม่พร้อมใช้งาน Draft ยังอยู่", 503, "EDUCATION_STATUS_SCHEMA_PENDING");
    if (kind === "addresses" && context.before.address_moo_available === false && Object.hasOwn(patch, "moo")) rules.fail("ช่องหมู่ที่ยังไม่พร้อมใช้งาน Draft ยังอยู่ กรุณาติดตั้งคอลัมน์ moo ก่อนบันทึก", 503, "ADDRESS_MOO_SCHEMA_PENDING");
    if (action === "create") {
      const pending = educationPending || kind === "addresses" && context.before.address_moo_available === false;
      const attributes = pending ? relationAttributes(kind, context.before) : undefined;
      const record = await model.create({ ...patch, student_id: context.student.id }, { transaction: context.transaction, ...(attributes ? { fields: attributes, returning: attributes } : {}) });
      return { changed: true, status: 201, response: { record: plain(record) } };
    }
    const record = await ownedChild(context, kind, id);
    if (action === "delete") {
      await record.destroy({ transaction: context.transaction });
      return { changed: true, response: { deleted_id: id } };
    }
    const changes = difference(record, patch);
    if (Object.keys(changes).length) await record.update(changes, { transaction: context.transaction, fields: Object.keys(changes) });
    return { changed: !!Object.keys(changes).length, response: { record: plain(record) } };
  }
  function saveProfile(id, body, expected) {
    const patch = rules.normalizeProfile(body);
    return mutate(id, expected, async context => ({ changed: await writeProfile(context, patch), status: context.before.profile ? 200 : Object.values(patch).some(value => value !== null) ? 201 : 200 }));
  }
  function saveStudent(id, body, expected) {
    const patch = rules.normalizeStudent(body);
    return mutate(id, expected, async context => ({ changed: await writeStudent(context, patch) }));
  }
  function saveChild(id, kind, action, recordId, body, expected) {
    if (!rules.RELATIONS[kind]) rules.fail("ไม่พบประเภทข้อมูล", 404);
    const patch = action === "delete" ? (rules.object(body, []), {}) : rules.normalizeChild(kind, body, action === "create");
    return mutate(id, expected, context => childOperation(context, kind, action, recordId, patch));
  }
  function prepareAggregate(body) {
    rules.object(body, ["student", "profile", ...Object.keys(rules.RELATIONS)]);
    const profile = body.profile === undefined ? undefined : rules.normalizeProfile(body.profile);
    const student = body.student === undefined ? undefined : rules.normalizeStudent(body.student);
    const operations = [];
    for (const kind of Object.keys(rules.RELATIONS)) {
      if (body[kind] === undefined) continue;
      rules.object(body[kind], ["create", "update", "delete"]);
      for (const action of ["create", "update", "delete"]) {
        const entries = body[kind][action] === undefined ? [] : body[kind][action];
        if (!Array.isArray(entries)) rules.fail("Child operations ต้องเป็น array");
        for (const entry of entries) {
          if (action === "update") rules.object(entry, ["id", "changes"]);
          const recordId = action === "create" ? undefined : action === "delete" ? entry : entry.id;
          if (action !== "create" && !rules.UUID.test(recordId || "")) rules.fail("รหัสรายการไม่ถูกต้อง");
          const patch = action === "delete" ? {} : rules.normalizeChild(kind, action === "update" ? entry.changes : entry, action === "create");
          operations.push({ kind, action, id: recordId, patch });
        }
      }
    }
    if (operations.length > 100) rules.fail("แก้ไขได้ไม่เกิน 100 Child operations ต่อคำขอ");
    const targets = operations.filter(op => op.id).map(op => op.kind + ":" + op.id);
    if (new Set(targets).size !== targets.length) rules.fail("ไม่อนุญาตให้แก้หรือลบรายการเดียวกันซ้ำในคำขอ");
    return { student, profile, operations };
  }
  async function applyAggregate(context, { student, profile, operations }, receipts) {
      let changed = false;
      if (student) changed = await writeStudent(context, student) || changed;
      if (profile) changed = await writeProfile(context, profile) || changed;
      for (const op of operations) {
        const result = await childOperation(context, op.kind, op.action, op.id, op.patch);
        changed = result.changed || changed;
        receipts?.push({ kind: op.kind, action: op.action, id: result.response?.record?.id || op.id });
      }
      return changed;
  }
  function saveAggregate(id, body, expected) {
    const prepared = prepareAggregate(body);
    return mutate(id, expected, async context => {
      const receipts = [];
      const changed = await applyAggregate(context, prepared, receipts);
      return { changed, response: { aggregate_operations: receipts } };
    });
  }
  return { read, mutate, saveProfile, saveStudent, saveChild, saveAggregate, prepareAggregate, applyAggregate };
}
module.exports = { createStudentProfileAggregateService, aggregateRevision, OWNER_ATTRIBUTES, PROFILE_ATTRIBUTES, FILE_ATTRIBUTES, difference };
