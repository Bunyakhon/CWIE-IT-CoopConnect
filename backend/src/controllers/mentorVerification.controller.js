const { Op } = require("sequelize");
const { MentorToken, Mentor, Student, CoopRequest } = require("../models");
const {
  hashVerificationToken,
  createMentorVerificationToken,
  sendVerificationForMentor,
  withMentorVerification,
  mentorProfileVersion,
  verificationTokenPattern,
} = require("../services/mentorToken.service");
const { authorizeActor } = require("../services/unifiedAuth.service");
const { PLACEMENT_STATUSES } = require("../services/studentPlacementAccess");

const publicFields = ["id", "email", "first_name", "last_name", "position", "status", "verified_at"];
const publicMentor = mentor => ({
  ...Object.fromEntries(publicFields.map(key => [key, mentor[key]])),
  ...(mentor.status === "pending" ? { profile_version: mentorProfileVersion(mentor) } : {}),
});
const fail = (status, code, message) => { throw Object.assign(new Error(message), { status, code }); };

function capability(req) {
  const value = req.headers.authorization;
  const token = typeof value === "string" && /^Bearer /i.test(value) ? value.slice(7) : null;
  if (!token || !verificationTokenPattern.test(token)) fail(400, "INVALID_MENTOR_LINK", "ลิงก์ยืนยันข้อมูลไม่ถูกต้อง");
  return token;
}

function assertDisplayedProfile(mentor, expectedVersion) {
  if (typeof expectedVersion !== "string" || !verificationTokenPattern.test(expectedVersion)) {
    fail(400, "MENTOR_REVIEW_REQUIRED", "กรุณาเปิดหน้าจากลิงก์ล่าสุดและตรวจสอบข้อมูลอีกครั้ง");
  }
  if (mentor.status !== "pending" || mentor.verified_at !== null || mentorProfileVersion(mentor) !== expectedVersion) {
    fail(409, "MENTOR_PROFILE_CHANGED", "ข้อมูลพี่เลี้ยงเปลี่ยนแล้ว กรุณาตรวจสอบข้อมูลล่าสุดก่อนดำเนินการ");
  }
}

function sendError(res, error, logMessage, message) {
  if (error.status) return res.status(error.status).json({ success: false, code: error.code, message: error.message });
  console.error(logMessage);
  return res.status(500).json({ success: false, message });
}

async function currentCompanyName(studentId) {
  // As in currentPlacement, a second eligible row is ambiguity, not a fallback.
  const rows = await CoopRequest.findAll({
    where: { student_id: studentId, status: { [Op.in]: PLACEMENT_STATUSES } },
    attributes: ["company_name"],
    limit: 2,
  });
  if (rows.length !== 1) return null;
  return rows[0].company_name?.trim() || null;
}

// Read-only preview: the URL never carries the capability to the API.
async function verifyMentorToken(req, res) {
  try {
    const verification = await MentorToken.findOne({
      where: { token_hash: hashVerificationToken(capability(req)) },
      include: [{ model: Mentor, as: "mentor", attributes: [...publicFields, "student_id", "updatedAt"] }],
    });
    if (!verification?.mentor) fail(404, "INVALID_MENTOR_LINK", "ลิงก์ยืนยันข้อมูลไม่ถูกต้อง");
    const expires = new Date(verification.expires_at).getTime();
    if (verification.used_at) fail(410, "MENTOR_LINK_CLOSED", "ลิงก์ยืนยันข้อมูลถูกใช้งานแล้วหรือถูกยกเลิก");
    if (!Number.isFinite(expires) || expires <= Date.now()) fail(410, "MENTOR_LINK_EXPIRED", "ลิงก์ยืนยันข้อมูลหมดอายุแล้ว");
    const mentor = verification.mentor;
    const student = await Student.findByPk(mentor.student_id, { attributes: ["id", "track", "status", "first_name", "last_name"] });
    authorizeActor(student, "student");
    if (mentor.status !== "pending" || mentor.verified_at !== null) fail(410, "MENTOR_LINK_CLOSED", "ลิงก์นี้ไม่สามารถใช้ยืนยันข้อมูลได้แล้ว");
    const companyName = await currentCompanyName(student.id);
    // Discard the preview if the capability was consumed or rotated during the lookup.
    const stillOpen = await MentorToken.findOne({ where: { id: verification.id, used_at: null }, attributes: ["id"] });
    if (!stillOpen) fail(410, "MENTOR_LINK_CLOSED", "ลิงก์ยืนยันข้อมูลถูกใช้งานแล้วหรือถูกยกเลิก");
    if (expires <= Date.now()) fail(410, "MENTOR_LINK_EXPIRED", "ลิงก์ยืนยันข้อมูลหมดอายุแล้ว");
    return res.json({ success: true, data: {
      mentor: { ...publicMentor(mentor), student: { first_name: student.first_name, last_name: student.last_name, company_name: companyName } },
    } });
  } catch (error) {
    return sendError(res, error, "VERIFY MENTOR LINK ERROR", "เกิดข้อผิดพลาดในการตรวจสอบลิงก์ยืนยันข้อมูล");
  }
}

async function updateMentorProfile(req, res) {
  try {
    const token = capability(req);
    const { email, first_name, last_name, position, expected_version, replacement_token_hash } = req.body ?? {};
    const clean = value => typeof value === "string" ? value.trim() : "";
    const profile = { email: clean(email).toLowerCase(), first_name: clean(first_name), last_name: clean(last_name), position: clean(position) };
    if (Object.values(profile).some(value => !value || value.length > 255)) {
      fail(400, "INVALID_MENTOR_PROFILE", "กรุณากรอกอีเมล ชื่อ นามสกุล และตำแหน่งให้ครบและไม่เกินความยาวที่กำหนด");
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email)) fail(400, "INVALID_MENTOR_EMAIL", "รูปแบบอีเมลไม่ถูกต้อง");

    const saved = await withMentorVerification(token, async ({ mentor, verification, transaction }) => {
      assertDisplayedProfile(mentor, expected_version);
      const emailChanged = profile.email !== mentor.email;
      if (emailChanged && replacement_token_hash !== undefined
        || !emailChanged && (typeof replacement_token_hash !== "string" || !verificationTokenPattern.test(replacement_token_hash)
          || replacement_token_hash === verification.token_hash)) {
        fail(400, "INVALID_MENTOR_ROTATION", "ไม่สามารถเตรียมลิงก์ยืนยันใหม่ได้ กรุณาเปิดหน้าจากลิงก์ล่าสุด");
      }
      await mentor.update({ ...profile, status: "pending", verified_at: null }, { transaction });
      const rotated = await createMentorVerificationToken(mentor.id, {
        transaction, expiresAt: verification.expires_at,
        ...(emailChanged ? {} : { replacementTokenHash: replacement_token_hash }),
      });
      return { mentor, emailChanged, rotated };
    });

    const data = saved.emailChanged ? { verification_delivery: "new_email" }
      : { verification_delivery: "in_page", mentor: publicMentor(saved.mentor) };
    if (saved.emailChanged) {
      // Only the new mailbox gets the new capability, after commit.
      data.verification_email_sent = false;
      try {
        await sendVerificationForMentor(saved.mentor, saved.rotated.token);
        data.verification_email_sent = true;
      } catch {
        console.error("MENTOR VERIFICATION EMAIL ERROR");
      }
    }
    return res.json({ success: true, message: "แก้ไขข้อมูลพี่เลี้ยงสำเร็จ", data });
  } catch (error) {
    if (error.name === "SequelizeUniqueConstraintError") {
      return res.status(409).json({ success: false, code: "MENTOR_ROTATION_CONFLICT", message: "ไม่สามารถใช้รหัสยืนยันฉบับใหม่ได้ ข้อมูลยังไม่ถูกแก้ไข กรุณาลองบันทึกอีกครั้ง" });
    }
    return sendError(res, error, "UPDATE MENTOR PROFILE ERROR", "เกิดข้อผิดพลาดในการแก้ไขข้อมูลพี่เลี้ยง");
  }
}

async function confirmMentor(req, res) {
  try {
    const mentor = await withMentorVerification(capability(req), async ({ mentor, verification, transaction }) => {
      assertDisplayedProfile(mentor, req.body?.expected_version);
      const now = new Date();
      await mentor.update({ status: "verified", verified_at: now }, { transaction });
      await verification.update({ used_at: now }, { transaction });
      return mentor;
    });
    return res.json({ success: true, message: "ยืนยันข้อมูลพี่เลี้ยงสำเร็จ", data: { mentor: publicMentor(mentor) } });
  } catch (error) {
    return sendError(res, error, "CONFIRM MENTOR PROFILE ERROR", "เกิดข้อผิดพลาดในการยืนยันข้อมูลพี่เลี้ยง");
  }
}

module.exports = { verifyMentorToken, updateMentorProfile, confirmMentor };
