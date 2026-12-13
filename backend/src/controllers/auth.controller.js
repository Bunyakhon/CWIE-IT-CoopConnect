const jwt = require("jsonwebtoken");
const models = require("../models");
const { Student, sequelize } = models;
const { assertAccountAccess } = require("../services/adminAccountAccess.service");
const { applicationSession, authorizeActor } = require("../services/unifiedAuth.service");
const { studentRegistrationValues } = require('../validators/studentRegistration.validator');

// ==============================
// Register Student
// ==============================

exports.registerStudent = async (req, res) => {
  try {
    const values = studentRegistrationValues(req.body);
    const { first_name, last_name, password, email: normalizedEmail, student_id: studentId } = values;

    // ตรวจอีเมลซ้ำ
    const existingEmail = await Student.findOne({
      where: {
        email: normalizedEmail,
      },
    });

    if (existingEmail) {
      return res.status(409).json({
        success: false,
        message: "อีเมลนี้ถูกใช้สมัครไปแล้ว",
      });
    }

    // ตรวจรหัสนักศึกษาซ้ำ
    const existingStudentId = await Student.findOne({
      where: {
        student_id: studentId,
      },
    });

    if (existingStudentId) {
      return res.status(409).json({
        success: false,
        message: "รหัสประจำตัวนักศึกษานี้มีอยู่ในระบบแล้ว",
      });
    }

    // สร้างนักศึกษาสหกิจ
    const session = await sequelize.transaction(async transaction => {
      const student = await Student.create({
        student_id: studentId,
        first_name: first_name.trim(),
        last_name: last_name.trim(),
        email: normalizedEmail,
        password,
        track: "co_op",
        status: "pending",
      }, { transaction });
      return applicationSession(student, "student");
    });

    return res.status(201).json({
      ...session,
      message: "สมัครสมาชิกสำเร็จ",
    });
  } catch (error) {
    if (error.status === 400) return res.status(400).json({ success: false, message: error.message });

    // Sequelize validation
    if (error.name === "SequelizeValidationError") {
      return res.status(400).json({
        success: false,
        message:
          "ข้อมูลสมัครสมาชิกไม่ถูกต้อง",
      });
    }

    // Sequelize unique
    if (error.name === "SequelizeUniqueConstraintError") {
      return res.status(409).json({
        success: false,
        message:
          "ข้อมูลนี้มีอยู่ในระบบแล้ว",
      });
    }

    return res.status(500).json({
      success: false,
      message: "เกิดข้อผิดพลาดภายในระบบ",
    });
  }
};

// ==============================
// Login Student
// ==============================

exports.loginStudent = async (req, res) => {
  try {
    const { email, password } = req.body || {};

    // ตรวจข้อมูล
    // Legacy Student passwords may exceed bcrypt's 72-byte input. Keep existing
    // login comparison compatible; new registrations above reject truncation.
    if (!req.body || Array.isArray(req.body) || Object.keys(req.body).some(key => !["email", "password"].includes(key)) ||
      typeof email !== "string" || !email.trim() || email.length > 254 ||
      typeof password !== "string" || !password || password.length > 100) {
      return res.status(400).json({
        success: false,
        message: "กรุณากรอกอีเมลและรหัสผ่าน",
      });
    }

    // หา student จาก email
    const student = await Student.findOne({
      where: {
        email: email.toLowerCase().trim(),
      },
    });

    // ถ้าไม่พบ email
    if (!student) {
      return res.status(401).json({
        success: false,
        message: "อีเมลหรือรหัสผ่านไม่ถูกต้อง",
      });
    }

    // ตรวจ password
    const isPasswordCorrect =
      await student.comparePassword(password);

    if (!isPasswordCorrect) {
      return res.status(401).json({
        success: false,
        message: "อีเมลหรือรหัสผ่านไม่ถูกต้อง",
      });
    }

    // The live Student row must satisfy the same eligibility as Unified Login.
    authorizeActor(student, "student");

    // New login: check central enablement before issuing a token. Do not pass
    // an old session's iat; revoked_before must not permanently block login.
    await assertAccountAccess(models, "student", student.id);

    // สร้าง JWT
    const token = jwt.sign(
      {
        id: student.id,
        student_id: student.student_id,
        email: student.email,
        track: student.track,
        actor_type: "student",
        role: "student",
      },
      process.env.JWT_SECRET,
      {
        expiresIn: process.env.JWT_EXPIRES_IN || "1d",
      }
    );

    // Login สำเร็จ
    return res.status(200).json({
      success: true,
      message: "เข้าสู่ระบบสำเร็จ",
      token,
      data: student,
    });
  } catch (error) {
    if (error.status === 403) return res.status(403).json({ success: false, code: error.code, message: error.message });
    return res.status(500).json({
      success: false,
      message: "เกิดข้อผิดพลาดภายในระบบ",
    });
  }
};
exports.getCurrentStudent = async (req, res) => {
  try {
    const student = await Student.findByPk(req.user.id);

    if (!student) {
      return res.status(404).json({
        success: false,
        message: "ไม่พบข้อมูลผู้ใช้งาน",
      });
    }

    return res.status(200).json({
      success: true,
      message: "ดึงข้อมูลผู้ใช้งานสำเร็จ",
      data: student,
    });
  } catch (error) {

    return res.status(500).json({
      success: false,
      message: "เกิดข้อผิดพลาดภายในระบบ",
    });
  }
};
