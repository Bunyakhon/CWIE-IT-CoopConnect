const crypto = require('node:crypto');
const { Op } = require('sequelize');

const COOKIE_NAME = 'company_management';
const COOKIE_PATH = '/api/company-management';
const LINK_TTL_MS = 15 * 60 * 1000;
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const PURPOSE = 'management_access';
const fail = (status, code, message) => { throw Object.assign(new Error(message), { status, code }); };
const unauthorized = () => fail(401, 'COMPANY_SESSION_INVALID', 'สิทธิ์จัดการหมดอายุหรือใช้ไม่ได้ กรุณาขอลิงก์ใหม่');
const parse = raw => {
  if (typeof raw !== 'string' || !/^[a-f0-9-]{36}\.[a-f0-9]{64}$/.test(raw)) return null;
  const [id, secret] = raw.split('.');
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)) return null;
  return { id, secret };
};
// Domain separation prevents a link, session, verification token or recovery JWT
// from being substituted for another credential. Bind to the verified mailbox.
const digest = (kind, raw, company) => crypto.createHash('sha256')
  .update(JSON.stringify(['company-management.v1', kind, company.id, raw, company.email.toLowerCase().trim()])).digest('hex');
const equal = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length
  && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const cookieOptions = () => ({ httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: COOKIE_PATH });
function readSessionCookie(req) {
  const item = String(req.headers.cookie || '').split(';').map(value => value.trim()).find(value => value.startsWith(`${COOKIE_NAME}=`));
  try { return item ? decodeURIComponent(item.slice(COOKIE_NAME.length + 1)) : ''; } catch { return ''; }
}
function setSessionCookie(res, raw, expiresAt) { res.cookie(COOKIE_NAME, raw, { ...cookieOptions(), expires: expiresAt }); }
function clearSessionCookie(res) { res.clearCookie(COOKIE_NAME, cookieOptions()); }

function createCompanyManagementSessions(m) {
  async function issue(company, kind, tx) {
    const id = crypto.randomUUID(), raw = `${id}.${crypto.randomBytes(32).toString('hex')}`, now = new Date();
    const expiresAt = new Date(now.getTime() + (kind === 'link' ? LINK_TTL_MS : SESSION_TTL_MS));
    await m.CompanyAccessToken.create({ id, company_id: company.id, job_submission_id: null, purpose: PURPOSE,
      token_hash: digest(kind, raw, company), expires_at: expiresAt, used_at: kind === 'session' ? now : null }, { transaction: tx });
    return { raw, expiresAt };
  }
  function usable(record, raw, company, kind) {
    return record && company?.email_verified_at && !company.archived_at && record.company_id === company.id
      && record.purpose === PURPOSE && record.job_submission_id == null && !record.revoked_at
      && new Date(record.expires_at).getTime() > Date.now()
      && (kind === 'link' ? !record.used_at : !!record.used_at) && equal(record.token_hash, digest(kind, raw, company));
  }
  async function locked(raw, kind, tx) {
    const parts = parse(raw); if (!parts) unauthorized();
    const initial = await m.CompanyAccessToken.findByPk(parts.id, { transaction: tx });
    if (!initial || initial.purpose !== PURPOSE) unauthorized();
    // Consistent order for management requests: Company -> Token -> Job.
    const company = await m.Company.findByPk(initial.company_id, { transaction: tx, lock: tx.LOCK.UPDATE });
    const record = await m.CompanyAccessToken.findByPk(parts.id, { transaction: tx, lock: tx.LOCK.UPDATE });
    if (!usable(record, raw, company, kind)) unauthorized();
    return { company, record };
  }
  async function requestLink(email, send) {
    const links = await m.sequelize.transaction(async tx => {
      // Never choose one Company on behalf of a shared mailbox. Send separate,
      // explicitly labelled Company links only inside that verified mailbox.
      const companies = await m.Company.findAll({ where: { email, email_verified_at: { [Op.ne]: null }, archived_at:null },
        order: [['id', 'ASC']], transaction: tx, lock: tx.LOCK.UPDATE });
      const issued = [];
      for (const company of companies) issued.push({
        name: company.name, province: company.province,
        address: { addressNo: company.address_no, moo: company.moo, subdistrict: company.subdistrict, district: company.district },
        ...(await issue(company, 'link', tx)),
      });
      return issued;
    });
    if (links.length) await send({ to: email, links });
  }
  async function exchange(raw, previousRaw) {
    return m.sequelize.transaction(async tx => {
      const { company, record } = await locked(raw, 'link', tx);
      // Replacing a same-company browser session revokes that credential. An
      // active session for a different Company must be logged out explicitly.
      const previous = parse(previousRaw);
      if (previous) {
        const old = await m.CompanyAccessToken.findByPk(previous.id, { transaction: tx });
        if (old?.company_id !== company.id && old?.purpose === PURPOSE && !old.revoked_at && old.used_at
          && new Date(old.expires_at).getTime() > Date.now()) {
          fail(409, 'COMPANY_SESSION_ACTIVE', 'กรุณาออกจากพื้นที่จัดการบริษัทปัจจุบันก่อนเปิดลิงก์บริษัทอื่น');
        }
        if (old?.company_id === company.id) {
          const current = await m.CompanyAccessToken.findByPk(old.id, { transaction: tx, lock: tx.LOCK.UPDATE });
          if (usable(current, previousRaw, company, 'session')) await current.update({ revoked_at: new Date() }, { transaction: tx });
        }
      }
      await record.update({ used_at: new Date() }, { transaction: tx });
      return issue(company, 'session', tx);
    });
  }
  async function withSession(raw, action, existingTransaction) {
    const execute = async tx => {
      const context = await locked(raw, 'session', tx);
      return action({ ...context, tx });
    };
    return existingTransaction ? execute(existingTransaction) : m.sequelize.transaction(execute);
  }
  async function logout(raw) {
    try { await withSession(raw, ({ record, tx }) => record.update({ revoked_at: new Date() }, { transaction: tx })); }
    catch (error) { if (error.status !== 401) throw error; }
  }
  return { requestLink, exchange, withSession, logout };
}
module.exports = { createCompanyManagementSessions, readSessionCookie, setSessionCookie, clearSessionCookie, fail };
