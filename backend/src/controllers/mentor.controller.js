const {
  Mentor,
  Student,
  StudentProfile,
  sequelize,
} = require("../models");

const {
  createMentorVerificationToken,
} = require("../services/mentorToken.service");

const {
  sendMentorVerificationEmail,
} = require("../services/email.service");

async function sendVerificationForMentor(mentor, token) {
  // Ownership comes from the persisted Mentor FK, never from request data.
  // Explicit attributes include faculty, which the Student default scope omits.
  const student = await Student.findByPk(mentor.student_id, {
    attributes: ["id", "first_name", "last_name", "major", "faculty"],
    include: [{ model: StudentProfile, as: "profile", attributes: ["prefix"], required: false }],
  });
  if (!student || student.id !== mentor.student_id) throw new Error("Mentor student owner not found");
  return sendMentorVerificationEmail({
    to: mentor.email,
    firstName: mentor.first_name,
    lastName: mentor.last_name,
    token,
    student: {
      firstName: student.first_name,
      lastName: student.last_name,
      major: student.major,
      faculty: student.faculty,
      prefix: student.profile?.prefix,
    },
  });
}

// ==============================
// Helper
// ตรวจข้อมูลพี่เลี้ยง
// ==============================

const validateMentorInput = ({
  email,
  first_name,
  last_name,
  position,
}) => {
  if (
    !email ||
    !first_name ||
    !last_name ||
    !position
  ) {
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
      data: mentor,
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
    } = req.body;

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
        mentor,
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

    const {
      email,
      first_name,
      last_name,
      position,
    } = req.body;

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

    transaction = await sequelize.transaction();
    const mentor =
      await Mentor.findOne({
        where: {
          student_id: studentId,
        },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });

    if (!mentor) {
      await transaction.rollback();
      transaction = null;
      return res.status(404).json({
        success: false,
        message:
          "ไม่พบข้อมูลพี่เลี้ยง",
      });
    }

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

    await mentor.save({ transaction });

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

    return res.status(200).json({
      success: true,
      message: verificationEmailSent
        ? "แก้ไขข้อมูลพี่เลี้ยงและส่งอีเมลยืนยันเรียบร้อยแล้ว"
        : "แก้ไขข้อมูลพี่เลี้ยงเรียบร้อยแล้ว แต่ไม่สามารถส่งอีเมลยืนยันได้",
      data: {
        mentor,
        verification_email_sent: verificationEmailSent,
      },
    });
  } catch (error) {
    if (transaction && !transaction.finished) {
      await transaction.rollback();
    }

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

    // Lock the owner before its child, consistently with owner-scoped writes.
    // Operational verification tokens use their existing CASCADE; retained
    // internship/supervision references remain protected by RESTRICT FKs.
    const deleted = await sequelize.transaction(async transaction => {
      await sequelize.query("SET LOCAL lock_timeout='5s'", { transaction });
      const owner = await Student.findByPk(studentId, {
        attributes: ['id'], transaction, lock: transaction.LOCK.UPDATE,
      });
      if (!owner) return false;
      const mentor = await Mentor.findOne({
        where: { student_id: owner.id }, transaction, lock: transaction.LOCK.UPDATE,
      });
      if (!mentor) return false;
      await mentor.destroy({ transaction });
      return true;
    });

    if (!deleted) {
      return res.status(404).json({
        success: false,
        message:
          "ไม่พบข้อมูลพี่เลี้ยง",
      });
    }

    return res.status(200).json({
      success: true,
      message:
        "ลบข้อมูลพี่เลี้ยงสำเร็จ",
    });
  } catch (error) {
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
