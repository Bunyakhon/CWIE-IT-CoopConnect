const { Transaction } = require("sequelize");
const models = require("../models");
const {
  Mentor,
  Student,
  sequelize,
} = models;
const { authorizeActor } = require("../services/unifiedAuth.service");
const { assertAccountAccess } = require("../services/adminAccountAccess.service");

const {
  createMentorVerificationToken,
  mentorProfileVersion,
  sendVerificationForMentor,
  verificationTokenPattern,
} = require("../services/mentorToken.service");

// ==============================
// Helper
// ตรวจข้อมูลพี่เลี้ยง
// ==============================

const mentorResponse = mentor => ({ ...mentor.toJSON(), profile_version: mentorProfileVersion(mentor) });
const mentorWriteOptions = { isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED };

const mentorError = (status, code, message) => Object.assign(new Error(message), { status, code });
const sendMentorError = (res, error) => res.status(error.status).json({ success: false, code: error.code, message: error.message });

function requireMentorPrecondition(input) {
  const { mentor_id, expected_version } = input ?? {};
  if (typeof mentor_id !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(mentor_id)
    || typeof expected_version !== "string" || !verificationTokenPattern.test(expected_version)) {
    throw mentorError(400, "MENTOR_REVIEW_REQUIRED", "กรุณาโหลดและตรวจสอบข้อมูลพี่เลี้ยงล่าสุดก่อนดำเนินการ");
  }
  return { mentor_id, expected_version };
}

function assertMentorPrecondition(mentor, { mentor_id, expected_version }) {
  if (!mentor || mentor.id !== mentor_id || mentorProfileVersion(mentor) !== expected_version) {
    throw mentorError(409, "MENTOR_CHANGED", "ข้อมูลพี่เลี้ยงเปลี่ยนแล้ว กรุณาโหลดและตรวจสอบข้อมูลล่าสุดก่อนดำเนินการ");
  }
}

async function assertMentorWriterSession(claims, transaction) {
  const expired = () => !Number.isFinite(claims.exp) || claims.exp <= Date.now() / 1000;
  const invalid = () => mentorError(401, "STUDENT_SESSION_REQUIRED", "กรุณาเข้าสู่ระบบนักศึกษาอีกครั้ง");
  if (expired()) throw invalid();
  const student = await Student.findByPk(claims.id, { attributes: ["id", "student_id", "status", "track"], transaction });
  if (!student || student.student_id !== claims.student_id) throw invalid();
  authorizeActor(student, "student");
  await assertAccountAccess(models, "student", student.id, { transaction, issuedAt: claims.iat });
  if (expired()) throw invalid();
}

const validateMentorInput = ({
  email,
  first_name,
  last_name,
  position,
}) => {
  if ([email, first_name, last_name, position].some(value => typeof value !== "string" || !value.trim())) {
    return "กรุณากรอกข้อมูลพี่เลี้ยงให้ครบถ้วน";
  }

  return null;
};

// ==============================
// GET Mentor
// ของนักศึกษาที่ Login อยู่
//
// GET /api/mentors/me
// ==============================

exports.getMyMentor = async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    const studentId = req.user.id;

    const mentor = await Mentor.findOne({
      where: {
        student_id: studentId,
      },
    });

    // การยังไม่มีพี่เลี้ยง
    // ถือเป็นสถานะปกติของหน้า
    if (!mentor) {
      return res.status(200).json({
        success: true,
        message: "ยังไม่มีข้อมูลพี่เลี้ยง",
        data: null,
      });
    }

    return res.status(200).json({
      success: true,
      message: "ดึงข้อมูลพี่เลี้ยงสำเร็จ",
      data: mentorResponse(mentor),
    });
  } catch (error) {
    console.error(
      "GET MENTOR ERROR:",
      error,
    );

    return res.status(500).json({
      success: false,
      message:
        "เกิดข้อผิดพลาดในการดึงข้อมูลพี่เลี้ยง",
    });
  }
};

// ==============================
// CREATE Mentor
//
// POST /api/mentors
// ==============================

exports.createMentor = async (req, res) => {
  let transaction;

  try {
    const studentId = req.user.id;

    const {
      email,
      first_name,
      last_name,
      position,
    } = req.body ?? {};

    // ==============================
    // ตรวจข้อมูล
    // ==============================

    const validationError =
      validateMentorInput({
        email,
        first_name,
        last_name,
        position,
      });

    if (validationError) {
      return res.status(400).json({
        success: false,
        message: validationError,
      });
    }

    // ==============================
    // นักศึกษา 1 คน
    // มีพี่เลี้ยงได้ 1 คน
    // ==============================

    const existingMentor =
      await Mentor.findOne({
        where: {
          student_id: studentId,
        },
      });

    if (existingMentor) {
      return res.status(409).json({
        success: false,
        message:
          "นักศึกษาคนนี้มีข้อมูลพี่เลี้ยงแล้ว",
      });
    }

    // ==============================
    // สร้างข้อมูลพี่เลี้ยง
    // เริ่มต้นเป็น pending
    // ==============================

    transaction = await sequelize.transaction();

    const mentor =
      await Mentor.create({
        student_id: studentId,

        email:
          email
            .toLowerCase()
            .trim(),

        first_name:
          first_name.trim(),

        last_name:
          last_name.trim(),

        position:
          position.trim(),

        status: "pending",

        verified_at: null,
      }, {
        transaction,
      });

    const { token } =
      await createMentorVerificationToken(
        mentor.id,
        { transaction },
      );

    await transaction.commit();
    transaction = null;

    let verificationEmailSent = true;

    try {
      await sendVerificationForMentor(mentor, token);
    } catch (emailError) {
      verificationEmailSent = false;
      console.error("MENTOR VERIFICATION EMAIL ERROR");
    }

    return res.status(201).json({
      success: true,
      message: verificationEmailSent
        ? "บันทึกข้อมูลพี่เลี้ยงและส่งอีเมลยืนยันเรียบร้อยแล้ว"
        : "บันทึกข้อมูลพี่เลี้ยงเรียบร้อยแล้ว แต่ไม่สามารถส่งอีเมลยืนยันได้",
      data: {
        mentor: mentorResponse(mentor),
        verification_email_sent: verificationEmailSent,
      },
    });
  } catch (error) {
    if (transaction && !transaction.finished) {
      await transaction.rollback();
    }

    console.error("CREATE MENTOR ERROR");

    // ==============================
    // Sequelize Validation
    // ==============================

    if (
      error.name ===
      "SequelizeValidationError"
    ) {
      return res.status(400).json({
        success: false,
        message:
          error.errors?.[0]?.message ||
          "ข้อมูลพี่เลี้ยงไม่ถูกต้อง",
      });
    }

    // ==============================
    // Unique Constraint
    // ==============================

    if (
      error.name ===
      "SequelizeUniqueConstraintError"
    ) {
      return res.status(409).json({
        success: false,
        message:
          error.errors?.[0]?.message ||
          "ข้อมูลพี่เลี้ยงนี้มีอยู่แล้ว",
      });
    }

    return res.status(500).json({
      success: false,
      message:
        "เกิดข้อผิดพลาดในการเพิ่มข้อมูลพี่เลี้ยง",
    });
  }
};

// ==============================
// UPDATE Mentor
//
// PUT /api/mentors/me
// ==============================

exports.updateMyMentor = async (
  req,
  res,
) => {
  let transaction;

  try {
    const studentId = req.user.id;
    const expected = requireMentorPrecondition(req.body);

    const {
      email,
      first_name,
      last_name,
      position,
    } = req.body ?? {};

    // ==============================
    // ตรวจข้อมูล
    // ==============================

    const validationError =
      validateMentorInput({
        email,
        first_name,
        last_name,
        position,
      });

    if (validationError) {
      return res.status(400).json({
        success: false,
        message: validationError,
      });
    }

    // ==============================
    // หา Mentor ของ Student
    // ==============================

    transaction = await sequelize.transaction(mentorWriteOptions);
    const mentor =
      await Mentor.findOne({
        where: {
          student_id: studentId,
        },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });

    await assertMentorWriterSession(req.user, transaction);
    assertMentorPrecondition(mentor, expected);

    // ==============================
    // Update
    //
    // เมื่อข้อมูลถูกแก้
    // ต้องกลับไปรอยืนยันใหม่
    // ==============================

    mentor.email =
      email
        .toLowerCase()
        .trim();

    mentor.first_name =
      first_name.trim();

    mentor.last_name =
      last_name.trim();

    mentor.position =
      position.trim();

    mentor.status = "pending";

    mentor.verified_at = null;

    // An unchanged pending profile is not a resend: no revision or link changes.
    if (!mentor.changed()) {
      await transaction.commit();
      transaction = null;
      return res.json({ success: true, message: "ข้อมูลพี่เลี้ยงไม่เปลี่ยนแปลง", data: { mentor: mentorResponse(mentor), unchanged: true } });
    }

    await mentor.save({ transaction });

    const { token } =
      await createMentorVerificationToken(
        mentor.id,
        { transaction },
      );

    await assertMentorWriterSession(req.user, transaction);
    await transaction.commit();
    transaction = null;

    let verificationEmailSent = true;

    try {
      await sendVerificationForMentor(mentor, token);
    } catch (emailError) {
      verificationEmailSent = false;
      console.error("MENTOR VERIFICATION EMAIL ERROR");
    }

    return res.status(200).json({
      success: true,
      message: verificationEmailSent
        ? "แก้ไขข้อมูลพี่เลี้ยงและส่งอีเมลยืนยันเรียบร้อยแล้ว"
        : "แก้ไขข้อมูลพี่เลี้ยงเรียบร้อยแล้ว แต่ไม่สามารถส่งอีเมลยืนยันได้",
      data: {
        mentor: mentorResponse(mentor),
        verification_email_sent: verificationEmailSent,
      },
    });
  } catch (error) {
    if (transaction && !transaction.finished) {
      await transaction.rollback();
    }

    if ([400, 401, 403, 409].includes(error.status)) return sendMentorError(res, error);
    console.error("UPDATE MENTOR ERROR");

    if (
      error.name ===
      "SequelizeValidationError"
    ) {
      return res.status(400).json({
        success: false,
        message:
          error.errors?.[0]?.message ||
          "ข้อมูลพี่เลี้ยงไม่ถูกต้อง",
      });
    }

    if (
      error.name ===
      "SequelizeUniqueConstraintError"
    ) {
      return res.status(409).json({
        success: false,
        message:
          error.errors?.[0]?.message ||
          "ข้อมูลนี้มีอยู่ในระบบแล้ว",
      });
    }

    return res.status(500).json({
      success: false,
      message:
        "เกิดข้อผิดพลาดในการแก้ไขข้อมูลพี่เลี้ยง",
    });
  }
};

// ==============================
// Resend only: never save contact data or change verification status.
// ==============================
exports.resendMyMentorVerification = async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  const input = req.body;
  if (!input || typeof input !== "object" || Array.isArray(input)
    || Object.keys(input).some(key => !["mentor_id", "expected_version"].includes(key))
    || typeof input.mentor_id !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(input.mentor_id)
    || typeof input.expected_version !== "string" || !/^[a-f0-9]{64}$/.test(input.expected_version)) {
    return res.status(400).json({ success: false, code: "INVALID_MENTOR_RESEND", message: "กรุณาโหลดข้อมูลพี่เลี้ยงล่าสุดก่อนส่งลิงก์ใหม่" });
  }

  try {
    const delivery = await sequelize.transaction(async transaction => {
      const mentor = await Mentor.findOne({ where: { student_id: req.user.id }, transaction, lock: transaction.LOCK.UPDATE });
      if (!mentor) return { status: 404, code: "MENTOR_NOT_FOUND", message: "ไม่พบข้อมูลพี่เลี้ยง" };
      if (mentor.id !== input.mentor_id || mentorProfileVersion(mentor) !== input.expected_version) {
        return { status: 409, code: "MENTOR_CHANGED", message: "ข้อมูลพี่เลี้ยงเปลี่ยนแล้ว กรุณาโหลดข้อมูลล่าสุดก่อนส่งลิงก์ใหม่" };
      }
      if (mentor.status !== "pending" || mentor.verified_at !== null) {
        return { status: 409, code: "MENTOR_NOT_PENDING", message: "ข้อมูลพี่เลี้ยงไม่ได้อยู่ในสถานะรอยืนยัน กรุณาโหลดสถานะล่าสุด" };
      }
      const { token } = await createMentorVerificationToken(mentor.id, { transaction });
      return { mentor, token };
    });
    if (delivery.status) {
      const { status, code, message } = delivery;
      return res.status(status).json({ success: false, code, message });
    }

    let verificationEmailSent = false;
    try {
      await sendVerificationForMentor(delivery.mentor, delivery.token);
      verificationEmailSent = true;
    } catch {
      console.error("MENTOR VERIFICATION EMAIL ERROR");
    }
    return res.json({ success: true, data: { mentor: mentorResponse(delivery.mentor), verification_email_sent: verificationEmailSent } });
  } catch {
    console.error("RESEND MENTOR VERIFICATION ERROR");
    return res.status(500).json({ success: false, message: "ไม่สามารถเตรียมลิงก์ยืนยันใหม่ได้ กรุณาลองใหม่" });
  }
};

// ==============================
// DELETE Mentor
//
// DELETE /api/mentors/me
// ==============================

exports.deleteMyMentor = async (
  req,
  res,
) => {
  try {
    const studentId = req.user.id;
    const expected = requireMentorPrecondition(req.body);

    // Lock the owner before its child, consistently with owner-scoped writes.
    // Operational verification tokens use their existing CASCADE; retained
    // internship/supervision references remain protected by RESTRICT FKs.
    await sequelize.transaction(mentorWriteOptions, async transaction => {
      await sequelize.query("SET LOCAL lock_timeout='5s'", { transaction });
      const owner = await Student.findByPk(studentId, {
        attributes: ['id'], transaction, lock: transaction.LOCK.UPDATE,
      });
      const mentor = owner && await Mentor.findOne({
        where: { student_id: owner.id }, transaction, lock: transaction.LOCK.UPDATE,
      });
      await assertMentorWriterSession(req.user, transaction);
      assertMentorPrecondition(mentor, expected);
      await mentor.destroy({ transaction });
      await assertMentorWriterSession(req.user, transaction);
    });

    return res.status(200).json({
      success: true,
      message:
        "ลบข้อมูลพี่เลี้ยงสำเร็จ",
    });
  } catch (error) {
    if ([400, 401, 403, 409].includes(error.status)) return sendMentorError(res, error);
    if (error.name === "SequelizeForeignKeyConstraintError") {
      return res.status(409).json({ success: false, code: "MENTOR_HISTORY_EXISTS", message: "พี่เลี้ยงมีประวัติบันทึกฝึกงานหรือนัดนิเทศแล้ว จึงลบข้อมูลผู้ดูแลไม่ได้" });
    }
    console.error("DELETE MENTOR ERROR");

    return res.status(500).json({
      success: false,
      message:
        "เกิดข้อผิดพลาดในการลบข้อมูลพี่เลี้ยง",
    });
  }
};
