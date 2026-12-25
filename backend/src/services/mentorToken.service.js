const crypto = require("crypto");

const {
  MentorToken,
  Mentor,
  Student,
  sequelize,
} = require("../models");
const { authorizeActor } = require("./unifiedAuth.service");
const { sendMentorVerificationEmail } = require("./email.service");

const TOKEN_EXPIRES_HOURS = 24;
const verificationTokenPattern = /^[a-f0-9]{64}$/;

function mentorProfileVersion(mentor) {
  const fields = [mentor.id, mentor.email, mentor.first_name, mentor.last_name,
    mentor.position, mentor.status, mentor.verified_at, mentor.updatedAt];
  return crypto.createHash("sha256").update(JSON.stringify(fields)).digest("hex");
}

async function sendVerificationForMentor(mentor, token) {
  // Keep the shared mail template and existing links; reject unsafe base URL forms.
  const url = process.env.FRONTEND_URL || "";
  if (!/^https?:\/\//i.test(url) || /[\s\\]/.test(url)) throw new Error("Invalid frontend URL for mentor verification");
  const base = new URL(url);
  if (base.username || base.password || url.includes("?") || url.includes("#")) {
    throw new Error("Invalid frontend URL for mentor verification");
  }
  // Ownership comes from the persisted Mentor FK, never from request data.
  const student = await Student.findByPk(mentor.student_id, {
    attributes: ["id", "first_name", "last_name"],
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
    },
  });
}

/**
 * สร้าง Verification Token แบบสุ่ม
 *
 * Plaintext token ใช้เฉพาะสำหรับ Verification Link
 * ห้ามบันทึก plaintext token ลง PostgreSQL
 */
function generateVerificationToken() {
  return crypto.randomBytes(32).toString("hex");
}

/**
 * Hash Token ด้วย SHA-256
 *
 * @param {string} token
 * @returns {string}
 */
function hashVerificationToken(token) {
  if (!token || typeof token !== "string") {
    throw new Error("Verification token is required");
  }

  return crypto
    .createHash("sha256")
    .update(token)
    .digest("hex");
}

/**
 * สร้าง Verification Token ใหม่ให้ Mentor
 *
 * ก่อนสร้าง Token ใหม่:
 * - Token เก่าที่ยังไม่ได้ใช้จะถูกทำให้ใช้ไม่ได้
 *
 * Database เก็บเฉพาะ token_hash
 *
 * @param {string} mentorId
 */
async function createMentorVerificationToken(
  mentorId,
  options = {},
) {
  if (!mentorId) {
    throw new Error("Mentor ID is required");
  }

  const replacement = options.replacementTokenHash;
  if (replacement !== undefined && (typeof replacement !== "string" || !verificationTokenPattern.test(replacement))) {
    throw new Error("Invalid replacement capability digest");
  }
  const ownsTransaction = !options.transaction;
  const transaction =
    options.transaction ||
    await sequelize.transaction();

  try {
    // Every writer locks Mentor before any token row, including resend/rotation.
    const mentor = await Mentor.findByPk(mentorId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!mentor) throw Object.assign(new Error("ไม่พบข้อมูลพี่เลี้ยง"), { status: 404 });
    const now = new Date();

    // ปิด Token เก่าที่ยังไม่ได้ใช้
    await MentorToken.update(
      {
        used_at: now,
      },
      {
        where: {
          mentor_id: mentorId,
          used_at: null,
        },
        transaction,
      },
    );

    // Only the digest of a same-mailbox replacement comes from the editor.
    const token = replacement === undefined ? generateVerificationToken() : null;
    const tokenHash = replacement ?? hashVerificationToken(token);

    const expiresAt = options.expiresAt || new Date(
      Date.now() +
        TOKEN_EXPIRES_HOURS * 60 * 60 * 1000,
    );

    const record = await MentorToken.create(
      {
        mentor_id: mentorId,
        token_hash: tokenHash,
        expires_at: expiresAt,
        used_at: null,
      },
      {
        transaction,
      },
    );

    if (ownsTransaction) {
      await transaction.commit();
    }

    return {
      token,
      record,
    };
  } catch (error) {
    if (ownsTransaction && !transaction.finished) {
      await transaction.rollback();
    }
    throw error;
  }
}

async function withMentorVerification(token, action) {
  const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
  if (typeof token !== "string" || !verificationTokenPattern.test(token)) fail(400, "ลิงก์ยืนยันข้อมูลไม่ถูกต้อง");
  const tokenHash = hashVerificationToken(token);
  // This lookup only locates the parent. Recheck the capability after acquiring locks.
  const candidate = await MentorToken.findOne({ where: { token_hash: tokenHash }, attributes: ["id", "mentor_id"] });
  if (!candidate) fail(404, "Verification Token ไม่ถูกต้อง");
  return sequelize.transaction(async transaction => {
    const mentor = await Mentor.findByPk(candidate.mentor_id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!mentor) fail(404, "ไม่พบข้อมูลพี่เลี้ยง");
    // No outer join under FOR UPDATE (PostgreSQL rejects locking its nullable side).
    const verification = await MentorToken.findOne({ where: { id: candidate.id, mentor_id: mentor.id, token_hash: tokenHash }, transaction, lock: transaction.LOCK.UPDATE });
    if (!verification) fail(404, "Verification Token ไม่ถูกต้อง");
    if (verification.used_at) fail(410, "Verification Token นี้ถูกใช้งานแล้วหรือถูกยกเลิก");
    const expiry = new Date(verification.expires_at).getTime();
    if (!Number.isFinite(expiry) || expiry <= Date.now()) fail(410, "Verification Token หมดอายุแล้ว");
    // Keep the Mentor -> token lock order; eligibility comes from the live owner.
    const student = await Student.findByPk(mentor.student_id, { attributes: ["id", "track", "status"], transaction });
    authorizeActor(student, "student");
    return action({ mentor, verification, transaction });
  });
}

module.exports = {
  generateVerificationToken,
  hashVerificationToken,
  createMentorVerificationToken,
  sendVerificationForMentor,
  withMentorVerification,
  mentorProfileVersion,
  verificationTokenPattern,
};
