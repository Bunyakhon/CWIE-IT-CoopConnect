import { jobCapacityNode } from './jobCapacityView.js';
import { jobCategoryLabel } from '../data/jobCategories.js';
import '../styles/student_matching.css';
function element(tag, text, className = "") {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  node.className = className;
  return node;
}

function sourceLink(url) {
  if (typeof url !== "string" || !/^https:\/\/internth\.com\/job\/\d+$/.test(url)) return null;
  const link = element("a", "Internth", "job-source-link");
  link.href = url; link.target = "_blank"; link.rel = "noopener noreferrer";
  return link;
}

function contactSection(job) {
  const section = element("section", null, "job-contact-details");
  const contact = job.contact || {};
  section.setAttribute("aria-label", "ติดต่อสถานประกอบการ");
  section.append(element("h5", "ติดต่อสถานประกอบการ"));
  if (contact.synthetic && contact.samples_visible) {
    section.append(element("p", "ข้อมูลจำลองสำหรับ Development", "job-contact-synthetic-label"));
  }
  const fields = element("dl", null, "job-contact-fields");
  const row = (label, value) => {
    if (!value) value = "ยังไม่มีข้อมูล";
    const description = element("dd");
    if (typeof value === "string") description.textContent = value;
    else description.append(value);
    fields.append(element("dt", label), description);
  };
  row("บริษัท", job.company?.name || "ไม่ระบุสถานประกอบการ");
  const unavailable = field => contact.provenance?.[field] === "UNVERIFIED"
    ? "ข้อมูลติดต่อยังไม่ได้รับการยืนยัน"
    : contact.provenance?.[field] === "SYNTHETIC" ? "ข้อมูลจำลองสำหรับ Development" : "ยังไม่มีข้อมูล";
  const canShowContact = !contact.synthetic || contact.samples_visible === true;
  if (canShowContact && contact.phone) {
    let phone = contact.phone;
    if (!contact.synthetic && (contact.phone_source_verified || contact.phone_verified)) {
      phone = element("a", contact.phone);
      phone.href = `tel:${contact.phone.replace(/[^+\d]/g, "")}`;
    }
    row("โทร", phone);
  } else row("โทร", unavailable("phone"));
  if (canShowContact && contact.email) {
    let email = contact.email;
    if (!contact.synthetic && (contact.email_source_verified || contact.email_verified)) {
      email = element("a", contact.email);
      email.href = `mailto:${encodeURIComponent(contact.email)}`;
    }
    row("อีเมลทั่วไป", email);
  } else row("อีเมลทั่วไป", unavailable("email"));
  let shownWebsite = false;
  if (!contact.synthetic && contact.source?.type === "company_website") {
    try {
      const website = new URL(contact.website);
      if (website.protocol === "https:") {
        const link = element("a", website.hostname);
        link.href = website.href; link.target = "_blank"; link.rel = "noopener noreferrer";
        row("เว็บไซต์", link);
        shownWebsite = true;
      }
    } catch { /* Omit malformed URLs without adding debug text. */ }
  }
  row("ที่อยู่สำนักงาน", canShowContact && contact.office_address || unavailable("office_address"));
  const originalPosting = sourceLink(job.source_url);
  if (originalPosting) row("ประกาศต้นฉบับ", originalPosting);
  section.append(fields);
  if (contact.source?.type === "company_website") section.append(element("p", "ข้อมูลติดต่อทั่วไปอ้างอิงจากเว็บไซต์บริษัท ไม่ใช่การยืนยัน Email Ownership, ผู้ติดต่อ HR หรือการเปิดรับนักศึกษาปัจจุบัน", "job-matching-note"));
  else if (!contact.synthetic && Object.values(contact.provenance || {}).includes("UNVERIFIED")) section.append(element("p", "ข้อมูลติดต่อยังไม่ได้รับการยืนยัน", "job-matching-note"));
  if (!contact.phone && !contact.email) section.append(element("p", "ยังไม่มีข้อมูลติดต่อที่ยืนยันแหล่งที่มา", "job-matching-note"));
  section.append(element("p", "แนะนำให้ติดต่อสถานประกอบการเพื่อสอบถามการรับนักศึกษาสหกิจศึกษาก่อนเขียนคำร้อง", "job-matching-note"));
  return section;
}

export function semanticStatusLabel(model) {
  if (model?.available) return `Local Model: ${model.name} · CPU · ไม่มี Paid API`;
  if (model?.status === 'not_called_no_jobs') return 'ยังไม่ได้เรียกโมเดล เพราะไม่มีประกาศที่พร้อมวิเคราะห์';
  if (model?.status === 'no_semantic_inputs') return 'ยังไม่มีคู่หลักฐานที่ใช้คำนวณ Semantic จึงยังไม่ได้เรียกโมเดล (ส่วนนี้เป็น 0)';
  if (model?.status === 'local_model_missing') return 'ไม่พบ Local Model สำหรับ Semantic (ส่วนนี้เป็น 0)';
  if (model?.status === 'local_inference_failed') return 'Local Model คำนวณ Semantic ไม่สำเร็จ (ส่วนนี้เป็น 0)';
  return 'Local Model ยังไม่พร้อมสำหรับ Semantic (ส่วนนี้เป็น 0)';
}

export function renderMatchingAnalysis(target, analysis) {
  if (!target) return;
  target.replaceChildren(); target.hidden = !analysis;
  if (!analysis) return;
  const modes = { skills: 'ทักษะ Profile', resume: 'Resume', combined: 'Profile + Resume' };
  const weights = Object.entries(analysis.weights || {}).map(([source, weight]) => `${source === 'profile' ? 'Profile' : 'Resume'} ${Math.round(weight * 100)}%`).join(' + ');
  target.append(element('p', `${analysis.computed ? 'โหมดที่ใช้จริง' : 'ยังไม่ได้คำนวณ'}: ${modes[analysis.mode] || 'ยังไม่มีข้อมูล'} · ${weights}`, 'job-matching-note'));
  const reasons = {
    profile_missing: 'ยังไม่มีทักษะ Profile จึงใช้ Resume 100%',
    profile_no_allowed_evidence: 'ไม่พบหลักฐานทางเทคนิคที่รู้จักจาก Profile จึงใช้ Resume 100%',
    resume_no_allowed_evidence: 'ยังแยกหลักฐานที่อนุญาตจาก Resume ไม่ได้ จึงใช้ Profile 100%',
    resume_missing: 'ยังไม่มี Resume จึงใช้ Profile 100%',
    resume_pending: 'Resume ยังอยู่ระหว่างอ่านข้อความ จึงใช้ Profile 100%',
    resume_failed: 'อ่านข้อความ Resume ไม่สำเร็จ จึงใช้ Profile 100%',
    resume_invalid: 'ข้อความ Resume ยังไม่พร้อมใช้ จึงใช้ Profile 100%',
  };
  if (analysis.fallback_reason) target.append(element('p', reasons[analysis.fallback_reason] || 'ใช้เฉพาะแหล่งข้อมูลที่พร้อมใช้งานตามผลจากระบบ', 'job-matching-note'));
  const model = analysis.model;
  target.append(element('p', semanticStatusLabel(model), 'job-matching-note'));
  target.append(element('p', 'ปรับเทียบ Semantic: clamp((cosine − 0.70) / 0.30, 0, 1) · 0.70 cosine = 0 คะแนน ไม่ใช่คะแนนขั้นต่ำ 70% และไม่ใช่โอกาสได้งาน', 'job-matching-note'));
  for (const [source, skills] of Object.entries(analysis.normalized_skills || {})) target.append(element('p', `${source === 'profile' ? 'Profile' : 'Resume'} · ทักษะที่ Normalize ได้: ${skills.join(', ') || 'ยังไม่พบหลักฐาน'}`, 'job-matching-note'));
  if (analysis.target_titles) target.append(element('p', `ตำแหน่งที่ระบุว่าสนใจ: ${analysis.target_titles.join(', ') || 'ไม่พบหัวข้อหรือข้อความระบุความสนใจชัดเจน'}`, 'job-matching-note'));
  if (analysis.resume_origin?.kind === 'builder') target.append(element('p', `Resume Builder · revision ${analysis.resume_origin.revision} ที่เลือกไว้ (ไม่อ่าน PDF ซ้ำ)`, 'job-matching-note'));
  if (analysis.unrecognized_profile_skill_count) target.append(element('p', `มีทักษะ Profile ${analysis.unrecognized_profile_skill_count} รายการที่ Catalog ยังไม่รู้จัก จึงไม่เดาทักษะเพิ่ม`, 'job-matching-note'));
  if (analysis.resume_extraction?.layout === 'legacy_flat_text') target.append(element('p', 'ข้อความ Resume เดิมไม่มีขอบเขตบรรทัดและยังอ่านขอบเขตจาก PDF ไม่สำเร็จ อาจต้องเปลี่ยนไฟล์เพื่ออ่านข้อความใหม่ ระบบจะไม่ใช้ Resume ทั้งฉบับแทน', 'job-matching-note'));
  for (const limitation of analysis.limitations || []) target.append(element('p', limitation, 'job-matching-note'));
}

function scoreBreakdown(job) {
  const details = element('details', null, 'job-score-breakdown');
  details.append(element('summary', 'Score Breakdown'));
  const labels = { skills: 'Technical Skills', title: 'Job Title Matching', semantic: 'Semantic Matching' };
  for (const [source, breakdown] of Object.entries(job.score_breakdown?.sources || {})) {
    const weight = job.score_breakdown.source_weights[source];
    details.append(element('h5', `${source === 'profile' ? 'Profile' : 'Resume'} · น้ำหนัก ${Math.round(weight * 100)}%`));
    const list = element('dl', null, 'job-score-components');
    for (const [component, value] of Object.entries(breakdown.components)) {
      list.append(element('dt', `${labels[component] || component} (${Math.round(value.weight * 100)}%)`),
        element('dd', value.available ? `${(value.score * 100).toFixed(1)}/100 → ${(value.contribution * weight * 100).toFixed(2)} คะแนนรวม` : 'ไม่มีข้อมูลที่ใช้ได้ · 0 คะแนน'));
    }
    details.append(list, element('p', `รวมจาก ${source === 'profile' ? 'Profile' : 'Resume'}: ${(breakdown.score * weight * 100).toFixed(2)} คะแนน · ส่วนที่ขาดคิดเป็น 0 ตามน้ำหนักเดิม`, 'job-matching-note'));
  }
  return details;
}

export function createJobCard(job, { recommendation = true, canWrite = false, onCompanyDetails } = {}) {
  const card = element("article", null, "job-matching-card job-recommendation-card");
  if (recommendation && job.rank === 1) card.classList.add("is-top-ranked");
  const header = element("div", null, "job-recommendation-heading");
  if (recommendation && Number.isInteger(job.rank)) header.append(element("span", `#${job.rank}`, "job-matching-rank"));
  const identity = element("div", null, "job-recommendation-identity");
  identity.append(element("h4", job.title || "ไม่ระบุตำแหน่ง", "job-matching-title"),
    element("p", job.company?.name || "ไม่ระบุสถานประกอบการ", "job-matching-company"));
  identity.append(element('span', jobCategoryLabel(job.category) || 'ไม่ระบุหมวดหมู่', 'job-card-category'));
  if (job.source_name) identity.append(element("span", `แหล่งข้อมูล ${job.source_name}`, "job-source-label"));
  header.append(identity);
  card.append(header);

  if (recommendation && typeof job.score === "number" && Number.isFinite(job.score) && job.score >= 0 && job.score <= 1) {
    const percent = job.score * 100;
    const score = element("div", null, "job-recommendation-score");
    score.append(element("span", "Job Compatibility Score"), element("strong", `${percent.toFixed(1)}/100`));
    const bar = element("div", null, "job-score-track");
    bar.setAttribute("role", "progressbar"); bar.setAttribute("aria-label", "Job Compatibility Score");
    bar.setAttribute("aria-valuemin", "0"); bar.setAttribute("aria-valuemax", "100"); bar.setAttribute("aria-valuenow", percent.toFixed(1));
    const fill = element("span"); fill.style.width = `${percent}%`; bar.append(fill);
    card.append(score, bar);
  }
  if (job.development_data) card.append(element("p", job.development_label || "ชุดข้อมูล Development · ยังไม่ยืนยันการเปิดรับจริง", "job-development-label"));
  if (job.hiring_status === "UNKNOWN / UNVERIFIED") card.append(element("p", "สถานะเปิดรับนักศึกษายังไม่ได้รับการยืนยัน กรุณาตรวจสอบกับสถานประกอบการ", "job-matching-note"));
  const metadata = element("div", null, "job-matching-metadata");
  const fact = (iconName, label, value) => {
    const row = element('div', null, 'job-card-fact'), icon = element('i', null, `fa-solid ${iconName}`), copy = element('div');
    icon.setAttribute('aria-hidden', 'true'); copy.append(element('small', label));
    if (typeof value === 'string') copy.append(element('span', value)); else copy.append(value);
    row.append(icon, copy); metadata.append(row);
  };
  const modes = { onsite: "On-site", hybrid: "Hybrid", work_from_home: "Work from home" };
  metadata.classList.add('job-matching-metadata--facts');
  fact('fa-location-dot', 'จังหวัด', job.company?.province || 'ไม่ระบุ');
  fact('fa-coins', 'ค่าตอบแทน', job.compensation_text || 'ไม่ระบุ');
  const days = job.work_days_per_week ? `${job.work_days_per_week} วัน/สัปดาห์${job.work_schedule_synthetic ? ' (จำลอง)' : ''}` : '';
  fact('fa-calendar-days', 'วันทำงาน', [days, job.work_schedule].filter(Boolean).join(' · ') || 'ไม่ระบุ');
  fact('fa-house-laptop', 'รูปแบบการทำงาน', (job.workModes || []).map(({ mode }) => modes[mode] || mode).join(' · ') || 'ไม่ระบุ');
  fact('fa-user-group', 'จำนวนรับคงเหลือ / ทั้งหมด', jobCapacityNode(document, job));
  card.append(metadata);
  if (recommendation) {
    const evidence = element('div', null, 'job-card-evidence');
    if (job.score_breakdown) evidence.append(scoreBreakdown(job));
    const skills = job.explanation?.exact_skill_matches || [];
    const chips = element("div", null, "job-skill-chips");
    chips.setAttribute("aria-label", "ทักษะที่ตรวจพบในข้อความประกาศ");
    skills.forEach((skill) => chips.append(element("span", skill.skill_name, "job-skill-chip")));
    if (skills.length) evidence.append(element("p", "ทักษะที่ตรวจพบในประกาศ", "job-card-label"), chips);
    else evidence.append(element("p", "ยังไม่พบหลักฐานทักษะที่ตรงกับประกาศ ไม่ใช่การตัดสินคุณสมบัติ", "job-matching-note"));
    const missing = job.unmatched_skills || [];
    if (missing.length) {
      const absent = element('div', null, 'job-skill-chips job-skill-chips--unproven');
      missing.forEach(skill => absent.append(element('span', skill, 'job-skill-chip')));
      evidence.append(element('p', 'ทักษะในประกาศที่ยังไม่พบหลักฐาน', 'job-card-label'), absent);
    }
    if (job.explanation?.reason) evidence.append(element("p", job.explanation.reason, "job-matching-note"));
    card.append(evidence);
  }
  const details = element("details", null, "job-card-details");
  details.append(element("summary", "รายละเอียดงาน"), element("p", job.display_description || job.description || "ยังไม่มีรายละเอียด"));
  card.append(details);

  const actions = element("div", null, "job-card-actions");
  const contact = contactSection(job);
  contact.hidden = true;
  contact.id = `job-contact-${recommendation ? "recommended" : "browse"}-${job.job_posting_id}`;
  const contactButton = element("button", "ดูช่องทางติดต่อสถานประกอบการ", "btn-secondary");
  contactButton.type = "button"; contactButton.setAttribute("aria-controls", contact.id); contactButton.setAttribute("aria-expanded", "false");
  contactButton.addEventListener("click", () => { contact.hidden = !contact.hidden; contactButton.setAttribute("aria-expanded", String(!contact.hidden)); });
  const write = element("button", "เขียนคำร้องสหกิจศึกษา", "btn-primary job-matching-coop-request");
  write.type = "button"; write.dataset.jobPostingId = job.job_posting_id;
  write.dataset.companyName = job.company?.name || ""; write.dataset.jobTitle = job.title || "";
  write.disabled = !canWrite || !job.company?.id || job.selectable !== true;
  if(job.capacity?.remaining===0){write.disabled=true;write.textContent='จำนวนรับเต็มแล้ว';}
  if (onCompanyDetails && job.company?.id) {
    const companyDetails = element('button', 'ดูรายละเอียดสถานประกอบการ', 'btn-secondary'); companyDetails.type = 'button';
    companyDetails.addEventListener('click', () => onCompanyDetails(job.company, companyDetails)); actions.append(companyDetails);
  }
  actions.append(contactButton, write); card.append(actions, contact);
  return card;
}
