const nodemailer = require("nodemailer");

const MENTOR_PAGE_PATH = "/src/mentor_coop/mentor_verify_user.html";
const EMAIL_SUBJECT = "ยืนยันข้อมูลพี่เลี้ยงนักศึกษาสหกิจศึกษา";
const COMPANY_VERIFICATION_PAGE_PATH =
  "/src/recruit_student/recruit_verify_email.html";
const COMPANY_VERIFICATION_SUBJECT =
  "ยืนยันอีเมลสำหรับลงประกาศรับสมัครนักศึกษาสหกิจศึกษา | CWIE-IT CoopConnect";

function getRequiredSmtpConfig() {
  const {
    SMTP_HOST,
    SMTP_PORT,
    SMTP_SECURE,
    SMTP_USER,
    SMTP_PASS,
    SMTP_FROM,
    SMTP_FROM_NAME,
  } = process.env;

  if (!SMTP_HOST || !SMTP_PORT || !SMTP_USER || !SMTP_PASS || !SMTP_FROM) {
    throw new Error(
      "SMTP configuration is incomplete. Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, and SMTP_FROM.",
    );
  }

  const port = Number(SMTP_PORT);

  if (!Number.isInteger(port) || port <= 0) {
    throw new Error("SMTP_PORT must be a valid positive number.");
  }

  return {
    transporter: {
      host: SMTP_HOST,
      port,
      secure: SMTP_SECURE === "true",
      auth: {
        user: SMTP_USER,
        pass: SMTP_PASS,
      },
    },
    from: SMTP_FROM,
    fromName: SMTP_FROM_NAME || "CWIE-IT CoopConnect",
  };
}

function createTransporter(overrides = {}) {
  const { transporter } = getRequiredSmtpConfig();
  return nodemailer.createTransport({ ...transporter, ...overrides });
}

async function verifyEmailConnection() {
  const transporter = createTransporter();
  return transporter.verify();
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildMentorVerificationUrl(token) {
  const configured = process.env.FRONTEND_URL || "";
  if (!/^https?:\/\//i.test(configured) || /[\s\\]/.test(configured) || /[?#]/.test(configured)) {
    throw new Error("Invalid frontend URL for mentor verification");
  }
  let url;
  try { url = new URL(configured); }
  catch { throw new Error("Invalid frontend URL for mentor verification"); }
  if (url.username || url.password) throw new Error("Invalid frontend URL for mentor verification");

  // Preserve deployments under a frontend path prefix, but never send the
  // capability to the hosting server with the initial page request.
  url.pathname = url.pathname.replace(/\/$/, "") + MENTOR_PAGE_PATH;
  url.hash = new URLSearchParams({ token }).toString();
  return url.toString();
}

async function sendMentorVerificationEmail({ to, firstName, lastName, token, student }) {
  if (!to || !token) {
    throw new Error("Recipient email and verification token are required.");
  }
  if (!student || typeof student !== "object" || Array.isArray(student)) {
    throw new Error("Student details are required for a mentor verification email.");
  }

  const verificationUrl = buildMentorVerificationUrl(token);
  const mentorName =
    [firstName, lastName].filter(Boolean).join(" ") || "พี่เลี้ยง";
  const safeMentorName = escapeHtml(mentorName);
  const safeVerificationUrl = escapeHtml(verificationUrl);
  const value = raw => String(raw ?? "").trim();
  const unspecified = "ยังไม่ระบุ";
  const names = [value(student.firstName), value(student.lastName)];
  const studentName = names.filter(Boolean).join(" ") || unspecified;

  const text = `เรียน คุณ${mentorName}

นักศึกษาได้ระบุข้อมูลของท่านเป็นพี่เลี้ยงสหกิจศึกษา กรุณาตรวจสอบ แก้ไข และยืนยันข้อมูล

ข้อมูลนักศึกษาที่ท่านจะดูแล

ชื่อ–นามสกุล: ${studentName}

ตรวจสอบและยืนยันข้อมูล:
${verificationUrl}

ลิงก์นี้มีอายุจำกัดและใช้สำหรับการยืนยันข้อมูลเท่านั้น

CWIE-IT CoopConnect`;

  const html = `
    <div lang="th" style="max-width:600px;margin:0 auto;padding:24px 16px;font-family:Tahoma,Arial,sans-serif;font-size:16px;line-height:1.7;color:#1f2937;background-color:#ffffff;overflow-wrap:anywhere;">
      <p style="margin:0 0 16px;">เรียน คุณ${safeMentorName}</p>
      <p style="margin:0 0 20px;">นักศึกษาได้ระบุข้อมูลของท่านเป็นพี่เลี้ยงสหกิจศึกษา กรุณาตรวจสอบ แก้ไข และยืนยันข้อมูล</p>
      <div style="border:1px solid #d1d5db;border-radius:8px;padding:16px;margin:0 0 20px;">
        <h2 style="font-size:18px;line-height:1.5;margin:0 0 12px;">ข้อมูลนักศึกษาที่ท่านจะดูแล</h2>
        <p style="margin:0 0 8px;"><strong>ชื่อ–นามสกุล:</strong> ${escapeHtml(studentName)}</p>
      </div>
      <p style="margin:0 0 20px;"><a href="${safeVerificationUrl}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;padding:12px 16px;border-radius:6px;">ตรวจสอบและยืนยันข้อมูล</a></p>
      <p style="margin:0 0 16px;">ลิงก์นี้มีอายุจำกัดและใช้สำหรับการยืนยันข้อมูลเท่านั้น</p>
      <p style="margin:0;">CWIE-IT CoopConnect</p>
    </div>
  `;

  const { from, fromName } = getRequiredSmtpConfig();
  const transporter = createTransporter();

  return transporter.sendMail({
    from: `"${fromName}" <${from}>`,
    to,
    subject: EMAIL_SUBJECT,
    text,
    html,
  });
}

function buildCompanyVerificationUrl(token) {
  const frontendUrl = process.env.FRONTEND_URL;
  if (!frontendUrl) {
    throw new Error(
      "FRONTEND_URL is required to send a company verification email.",
    );
  }
  const base = new URL(frontendUrl);
  if (!["http:", "https:"].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
    throw new Error("FRONTEND_URL must be an HTTP(S) URL without credentials or query parameters");
  }
  const url = new URL(COMPANY_VERIFICATION_PAGE_PATH, base);
  url.searchParams.set("token", token);
  return url.toString();
}

async function sendCompanyVerificationEmail({ to, companyName, province, token }) {
  if (!to || !token) {
    throw new Error("Recipient email and verification token are required.");
  }
  const verificationUrl = buildCompanyVerificationUrl(token);
  const safeCompanyName = escapeHtml(companyName || "สถานประกอบการ");
  const safeVerificationUrl = escapeHtml(verificationUrl);
  const heading = 'ยืนยันอีเมลสำหรับลงประกาศรับสมัครนักศึกษาสหกิจศึกษา';
  const introduction = 'ระบบได้รับข้อมูลการลงประกาศรับสมัครนักศึกษาสหกิจศึกษาของท่านเรียบร้อยแล้ว';
  const instruction = 'กรุณายืนยันอีเมลของสถานประกอบการผ่านปุ่มด้านล่าง เพื่อส่งประกาศเข้าสู่กระบวนการตรวจสอบโดยเจ้าหน้าที่ภาควิชา';
  const notices = ['ลิงก์ยืนยันอีเมลมีอายุ 24 ชั่วโมง', 'ลิงก์สามารถใช้งานได้เพียงครั้งเดียว',
    'โปรดเก็บลิงก์เป็นความลับและไม่ส่งต่อให้บุคคลอื่น', 'หากลิงก์หมดอายุ กรุณาขอส่งอีเมลยืนยันใหม่ผ่านระบบ'];
  const footer = ['CWIE-IT CoopConnect', 'ระบบจัดการสหกิจศึกษา', 'ภาควิชาเทคโนโลยีสารสนเทศ',
    'คณะเทคโนโลยีและการจัดการอุตสาหกรรม', 'มหาวิทยาลัยเทคโนโลยีพระจอมเกล้าพระนครเหนือ',
    'อีเมลฉบับนี้ส่งจากระบบอัตโนมัติ กรุณาอย่าตอบกลับ'];
  // A labelled plain-text link preserves the fallback without printing a raw
  // credential as a separate visible field. HTML exposes only the CTA label.
  const text = `CWIE-IT CoopConnect\nระบบจัดการสหกิจศึกษา\n\n${heading}\n\nเรียน ${companyName || 'สถานประกอบการ'}\n\n${introduction}\n\n${instruction}\n\nชื่อสถานประกอบการ: ${companyName || 'สถานประกอบการ'}${province ? `\nจังหวัด: ${province}` : ''}\nสถานะ: รอยืนยันอีเมล\n\nยืนยันอีเมลสถานประกอบการ:\n${verificationUrl}\n\nข้อมูลความปลอดภัย\n${notices.map(item => `- ${item}`).join('\n')}\n\nหากท่านไม่ได้ดำเนินการลงประกาศรับสมัคร สามารถละเว้นอีเมลฉบับนี้ได้\n\n${footer.join('\n')}`;
  const html = `<!doctype html>
<html lang="th"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${heading} | CWIE-IT CoopConnect</title></head>
<body style="margin:0;padding:0;background-color:#F4F6FA;color:#1E293B;font-family:Tahoma,'Leelawadee UI',Arial,sans-serif;font-size:16px;line-height:1.8;-webkit-text-size-adjust:100%;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#F4F6FA" style="width:100%;background-color:#F4F6FA;border-spacing:0;">
<tr><td align="center" style="padding:24px 12px;">
<!--[if mso]><table role="presentation" width="600" align="center" cellspacing="0" cellpadding="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#FFFFFF" style="width:100%;max-width:600px;table-layout:fixed;background-color:#FFFFFF;border:1px solid #E2E8F0;border-radius:12px;border-spacing:0;">
<tr><td bgcolor="#123B70" style="padding:24px;background-color:#123B70;border-radius:12px 12px 0 0;overflow-wrap:anywhere;word-wrap:break-word;">
<p style="margin:0;color:#FFFFFF;font-size:24px;font-weight:700;line-height:1.5;">CWIE-IT CoopConnect</p>
<p style="margin:6px 0 0;color:#DCE6F2;font-size:14px;">ระบบจัดการสหกิจศึกษา</p></td></tr>
<tr><td style="padding:24px;overflow-wrap:anywhere;word-wrap:break-word;">
<h1 style="margin:0 0 16px;font-size:22px;line-height:1.6;">${heading}</h1>
<p style="margin:0 0 12px;">เรียน ${safeCompanyName}</p><p style="margin:0 0 12px;">${introduction}</p><p style="margin:0;">${instruction}</p></td></tr>
<tr><td style="padding:0 24px 24px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;table-layout:fixed;border:1px solid #E2E8F0;border-radius:12px;border-spacing:0;">
<tr><td style="padding:20px;overflow-wrap:anywhere;word-wrap:break-word;">
<h2 style="margin:0 0 8px;font-size:18px;line-height:1.6;">ข้อมูลสถานประกอบการ</h2>
<p style="margin:0 0 8px;">ชื่อสถานประกอบการ: ${safeCompanyName}</p>
${province ? `<p style="margin:0 0 8px;color:#64748B;">จังหวัด: ${escapeHtml(province)}</p>` : ''}
<p style="margin:0;color:#64748B;">สถานะ: รอยืนยันอีเมล</p></td></tr></table></td></tr>
<tr><td style="padding:0 24px 24px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;table-layout:fixed;border-spacing:0;">
<tr><td align="center" bgcolor="#174B89" style="background-color:#174B89;border-radius:8px;mso-padding-alt:12px 16px;">
<a href="${safeVerificationUrl}" style="display:block;padding:12px 16px;color:#FFFFFF;font-size:16px;font-weight:700;text-decoration:none;line-height:24px;">ยืนยันอีเมลสถานประกอบการ</a></td></tr></table></td></tr>
<tr><td style="padding:0 24px 24px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#F4F6FA" style="width:100%;table-layout:fixed;background-color:#F4F6FA;border:1px solid #E2E8F0;border-radius:10px;border-spacing:0;">
<tr><td style="padding:18px;overflow-wrap:anywhere;word-wrap:break-word;">
<h2 style="margin:0 0 10px;color:#123B70;font-size:16px;">ข้อมูลความปลอดภัย</h2>
<ul style="margin:0;padding-left:20px;color:#64748B;font-size:14px;line-height:1.9;">${notices.map(item => `<li>${item}</li>`).join('')}</ul>
<p style="margin:12px 0 0;color:#64748B;font-size:14px;">หากท่านไม่ได้ดำเนินการลงประกาศรับสมัคร สามารถละเว้นอีเมลฉบับนี้ได้</p></td></tr></table></td></tr>
<tr><td align="center" style="padding:20px 24px;border-top:1px solid #E2E8F0;color:#64748B;font-size:12px;line-height:1.9;overflow-wrap:anywhere;word-wrap:break-word;">${footer.map(escapeHtml).join('<br>')}</td></tr>
</table><!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
  const { from } = getRequiredSmtpConfig();
  const transporter = createTransporter({ connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 10000 });
  const delivery = await transporter.sendMail({
    from: { name: 'CWIE-IT CoopConnect', address: from },
    to,
    subject: COMPANY_VERIFICATION_SUBJECT,
    text,
    html,
  });
  if (!Array.isArray(delivery.accepted) || !delivery.accepted.length)
    throw Object.assign(new Error('Verification email was not accepted by SMTP'), { code: 'SMTP_RECIPIENT_NOT_ACCEPTED' });
  return delivery;
}

function buildCompanyManagementEmailContent(entries) {
  const year = new Intl.DateTimeFormat('en-US', { year: 'numeric', timeZone: 'Asia/Bangkok' }).format(new Date());
  const labelKey = entry => JSON.stringify([entry.name.trim().normalize('NFC'), entry.province.trim().normalize('NFC')]);
  const labelCounts = new Map();
  for (const entry of entries) {
    const key = labelKey(entry); labelCounts.set(key, (labelCounts.get(key) || 0) + 1);
  }
  const cards = entries.map((entry, index) => {
    // Address is presentation-only and shown when the name/province collide.
    // Keep every authorized entry and its own URL in the original order.
    const address = labelCounts.get(labelKey(entry)) > 1
      ? [['เลขที่', entry.address.addressNo], ['หมู่', entry.address.moo], ['ตำบล / แขวง', entry.address.subdistrict], ['อำเภอ / เขต', entry.address.district]]
        .filter(([, value]) => value !== null && value !== undefined && value !== '').map(([label, value]) => `${label} ${value}`).join(' ') || 'ไม่มีข้อมูลที่อยู่เพิ่มเติม'
      : '';
    return {
      text: `สถานประกอบการที่ ${index + 1}\n${entry.name}\nจังหวัด: ${entry.province}${address ? `\nที่อยู่: ${address}` : ''}\nเข้าสู่ระบบจัดการสถานประกอบการ:\n${entry.url}`,
      html: `<tr><td style="padding:0 0 16px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;table-layout:fixed;border:1px solid #E2E8F0;border-radius:12px;border-spacing:0;">
          <tr><td style="padding:20px;overflow-wrap:anywhere;word-wrap:break-word;word-break:break-word;">
            <p style="margin:0 0 6px;color:#64748B;font-size:13px;line-height:1.6;">สถานประกอบการที่ ${index + 1}</p>
            <h2 style="margin:0 0 8px;color:#1E293B;font-size:18px;font-weight:700;line-height:1.6;">${escapeHtml(entry.name)}</h2>
            <p style="margin:0;color:#64748B;font-size:15px;line-height:1.8;">จังหวัด: ${escapeHtml(entry.province)}</p>
            ${address ? `<p style="margin:6px 0 0;color:#64748B;font-size:14px;line-height:1.8;">ที่อยู่: ${escapeHtml(address)}</p>` : ''}
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;table-layout:fixed;border-spacing:0;margin-top:16px;">
              <tr><td align="center" bgcolor="#174B89" style="background-color:#174B89;border-radius:8px;mso-padding-alt:12px 16px;">
                <a href="${escapeHtml(entry.url)}" style="display:block;padding:12px 16px;border-radius:8px;color:#FFFFFF;font-size:15px;font-weight:700;line-height:24px;text-align:center;text-decoration:none;overflow-wrap:anywhere;word-wrap:break-word;">เข้าสู่ระบบจัดการสถานประกอบการ</a>
              </td></tr>
            </table>
          </td></tr>
        </table>
      </td></tr>`,
    };
  });
  const text = `CWIE-IT CoopConnect
ระบบจัดการสหกิจศึกษา

ลิงก์จัดการสถานประกอบการ

คุณได้ร้องขอลิงก์สำหรับเข้าถึงระบบจัดการข้อมูลสถานประกอบการและประกาศรับสมัครนักศึกษาสหกิจศึกษา
กรุณาเลือกสถานประกอบการที่คุณต้องการจัดการจากรายการด้านล่าง

${cards.map(card => card.text).join('\n\n')}

ข้อมูลความปลอดภัย
- ลิงก์มีอายุ 15 นาที
- แต่ละลิงก์สามารถใช้งานได้เพียงครั้งเดียว
- โปรดเก็บลิงก์เป็นความลับและไม่ส่งต่อให้บุคคลอื่น
- หากลิงก์หมดอายุ กรุณาขอลิงก์ใหม่ผ่านหน้าจัดการสถานประกอบการ

หากคุณไม่ได้ร้องขอลิงก์นี้ สามารถละเว้นอีเมลฉบับนี้ได้

ภาควิชาเทคโนโลยีสารสนเทศ
คณะเทคโนโลยีและการจัดการอุตสาหกรรม
มหาวิทยาลัยเทคโนโลยีพระจอมเกล้าพระนครเหนือ
© ${year} CWIE-IT CoopConnect
อีเมลฉบับนี้ถูกส่งโดยระบบอัตโนมัติ กรุณาอย่าตอบกลับอีเมลฉบับนี้`;
  const html = `<!doctype html>
<html lang="th"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ลิงก์จัดการสถานประกอบการ | CWIE-IT CoopConnect</title></head>
<body style="margin:0;padding:0;background-color:#F4F6FA;color:#1E293B;font-family:Tahoma,'Leelawadee UI',Arial,sans-serif;font-size:16px;line-height:1.8;-webkit-text-size-adjust:100%;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#F4F6FA" style="width:100%;background-color:#F4F6FA;border-spacing:0;">
    <tr><td align="center" style="padding:24px 12px;">
      <!--[if mso]><table role="presentation" width="600" align="center" cellspacing="0" cellpadding="0" border="0"><tr><td><![endif]-->
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#FFFFFF" style="width:100%;max-width:600px;table-layout:fixed;background-color:#FFFFFF;border:1px solid #E2E8F0;border-radius:12px;border-spacing:0;font-family:Tahoma,'Leelawadee UI',Arial,sans-serif;">
        <tr><td bgcolor="#123B70" style="padding:24px;background-color:#123B70;border-radius:12px 12px 0 0;overflow-wrap:anywhere;word-wrap:break-word;">
          <p style="margin:0;color:#FFFFFF;font-size:24px;font-weight:700;line-height:1.5;">CWIE-IT CoopConnect</p>
          <p style="margin:6px 0 0;color:#DCE6F2;font-size:14px;line-height:1.7;">ระบบจัดการสหกิจศึกษา</p>
        </td></tr>
        <tr><td style="padding:24px 24px 16px;overflow-wrap:anywhere;word-wrap:break-word;">
          <h1 style="margin:0 0 14px;color:#1E293B;font-size:22px;font-weight:700;line-height:1.6;">ลิงก์จัดการสถานประกอบการ</h1>
          <p style="margin:0 0 12px;color:#1E293B;font-size:16px;line-height:1.8;">คุณได้ร้องขอลิงก์สำหรับเข้าถึงระบบจัดการข้อมูลสถานประกอบการและประกาศรับสมัครนักศึกษาสหกิจศึกษา</p>
          <p style="margin:0;color:#64748B;font-size:15px;line-height:1.8;">กรุณาเลือกสถานประกอบการที่คุณต้องการจัดการจากรายการด้านล่าง</p>
        </td></tr>
        <tr><td style="padding:0 24px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;table-layout:fixed;border-spacing:0;">${cards.map(card => card.html).join('')}</table>
        </td></tr>
        <tr><td style="padding:0 24px 24px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#F4F6FA" style="width:100%;table-layout:fixed;background-color:#F4F6FA;border:1px solid #E2E8F0;border-radius:10px;border-spacing:0;">
            <tr><td style="padding:18px;overflow-wrap:anywhere;word-wrap:break-word;">
              <h2 style="margin:0 0 10px;color:#123B70;font-size:16px;font-weight:700;line-height:1.7;">ข้อมูลความปลอดภัย</h2>
              <ul style="margin:0;padding:0 0 0 20px;color:#64748B;font-size:14px;line-height:1.9;">
                <li>ลิงก์มีอายุ 15 นาที</li><li>แต่ละลิงก์สามารถใช้งานได้เพียงครั้งเดียว</li><li>โปรดเก็บลิงก์เป็นความลับและไม่ส่งต่อให้บุคคลอื่น</li><li>หากลิงก์หมดอายุ กรุณาขอลิงก์ใหม่ผ่านหน้าจัดการสถานประกอบการ</li>
              </ul>
              <p style="margin:12px 0 0;color:#64748B;font-size:14px;line-height:1.8;">หากคุณไม่ได้ร้องขอลิงก์นี้ สามารถละเว้นอีเมลฉบับนี้ได้</p>
            </td></tr>
          </table>
        </td></tr>
        <tr><td align="center" style="padding:20px 24px;border-top:1px solid #E2E8F0;color:#64748B;font-size:12px;line-height:1.9;overflow-wrap:anywhere;word-wrap:break-word;">
          <p style="margin:0;">ภาควิชาเทคโนโลยีสารสนเทศ<br>คณะเทคโนโลยีและการจัดการอุตสาหกรรม<br>มหาวิทยาลัยเทคโนโลยีพระจอมเกล้าพระนครเหนือ</p>
          <p style="margin:12px 0 0;">© ${year} CWIE-IT CoopConnect</p>
          <p style="margin:8px 0 0;">อีเมลฉบับนี้ถูกส่งโดยระบบอัตโนมัติ กรุณาอย่าตอบกลับอีเมลฉบับนี้</p>
        </td></tr>
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
    </td></tr>
  </table>
</body></html>`;
  return { text, html };
}

async function sendCompanyManagementEmail({ to, links }) {
  if (!to || !Array.isArray(links) || !links.length) throw new Error('Management email recipient and links required');
  const base = new URL(process.env.FRONTEND_URL);
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash)
    throw new Error('Invalid company management frontend URL');
  const entries = links.map(link => {
    const url = new URL('/src/company_management/company_management.html', base);
    url.hash = new URLSearchParams({ management_token: link.raw }).toString();
    return { name: String(link.name || 'สถานประกอบการ'), province: String(link.province || 'ไม่ระบุจังหวัด'), address: link.address || {}, url: url.toString() };
  });
  const { from } = getRequiredSmtpConfig();
  return createTransporter().sendMail({ from: { name: 'CWIE-IT CoopConnect', address: from }, to,
    subject: 'ลิงก์จัดการสถานประกอบการ | CWIE-IT CoopConnect',
    ...buildCompanyManagementEmailContent(entries),
  });
}

async function sendMentorReviewEmail({ to, token }) {
  const base = new URL(process.env.FRONTEND_URL);
  if (!["http:", "https:"].includes(base.protocol) || base.username || base.password) throw new Error("Invalid frontend URL");
  const url = new URL(MENTOR_PAGE_PATH, base);
  url.hash = new URLSearchParams({ review_token: token }).toString();
  const { from, fromName } = getRequiredSmtpConfig();
  return createTransporter().sendMail({ from: `"${fromName}" <${from}>`, to, subject: "ตรวจบันทึกฝึกงานประจำสัปดาห์", text: `บันทึกประจำสัปดาห์พร้อมตรวจ โปรดเก็บลิงก์นี้เป็นความลับ ลิงก์มีอายุ 7 วัน\n${url}` });
}

async function sendSupervisionEmail({ to, token }) {
  const base = new URL(process.env.FRONTEND_URL);
  if (!["http:", "https:"].includes(base.protocol) || base.username || base.password || base.search || base.hash) throw Error("Invalid frontend URL");
  const url = new URL(MENTOR_PAGE_PATH, base);
  url.hash = new URLSearchParams({ appointment_token: token }).toString();
  const { from, fromName } = getRequiredSmtpConfig();
  return createTransporter().sendMail({ from: `"${fromName}" <${from}>`, to, subject: "ตรวจสอบข้อมูลและยืนยันนัดนิเทศสหกิจศึกษา", text: `กรุณาตรวจสอบข้อมูลส่วนบุคคลและนัดนิเทศก่อนยืนยัน ลิงก์ใช้ได้เฉพาะนัดฉบับนี้ มีอายุไม่เกิน 7 วันหรือเวลานัด และใช้ยืนยันได้ครั้งเดียว หากข้อมูลไม่ถูกต้องกรุณาติดต่ออาจารย์ โปรดเก็บลิงก์เป็นความลับ\n${url}` });
}

module.exports = {
  sendCompanyManagementEmail,
  sendSupervisionEmail,
  sendMentorReviewEmail,
  buildCompanyVerificationUrl,
  verifyEmailConnection,
  sendCompanyVerificationEmail,
  sendMentorVerificationEmail,
};
