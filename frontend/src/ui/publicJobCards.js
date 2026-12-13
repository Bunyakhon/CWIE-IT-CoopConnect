export const modeNames = { onsite: 'On-site', hybrid: 'Hybrid', work_from_home: 'Work from Home' };
export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
export function link(text, href, className = 'btn-login') {
  const node = element('a', className, text); node.href = href; return node;
}
export function jobStatus(job) {
  if (job.status === 'full') return { label: 'เต็มแล้ว', tone: 'danger' };
  if (job.status !== 'open') return { label: 'ปิดรับสมัคร', tone: 'neutral' };
  return job.capacity?.availability === 'last_place'
    ? { label: 'เหลือ 1 อัตรา', tone: 'warning' } : { label: 'เปิดรับสมัคร', tone: 'success' };
}
export function capacityDisplay(capacity) {
  const total = Number.isInteger(capacity?.total) && capacity.total >= 0 ? capacity.total : null;
  const remaining = Number.isInteger(capacity?.remaining) && capacity.remaining >= 0 ? capacity.remaining : null;
  return { total, remaining, percent: total > 0 && remaining !== null ? Math.min(100, remaining / total * 100) : null };
}
export function jobDetail(icon, text) {
  const row = element('p', 'job-detail'), symbol = element('i', `fa-solid ${icon}`);
  symbol.setAttribute('aria-hidden', 'true'); row.append(symbol, element('span', '', text)); return row;
}
export function createPublicJobCard(job, { compact = false } = {}) {
    const card = element('article', 'job-card');
    const top = element('div', 'job-card-top'), companyIcon = element('span', 'company-logo-icon');
    const icon = element('i', 'fa-solid fa-building'); icon.setAttribute('aria-hidden', 'true'); companyIcon.append(icon);
    const status = jobStatus(job);
    top.append(companyIcon, element('span', `job-status job-status--${status.tone}`, status.label));
    const heading = element('div', 'job-card-heading');
    heading.append(element('h3', 'job-title', job.title || 'ไม่ระบุชื่อตำแหน่ง'),
      element('p', 'company-name', job.company?.name || 'ไม่ระบุสถานประกอบการ'));
    const details = element('div', 'job-details');
    details.append(jobDetail('fa-location-dot', job.company?.province || job.company?.district || 'ไม่ระบุสถานที่ปฏิบัติงาน'),
      jobDetail('fa-briefcase', job.workModes?.map(mode => modeNames[mode] || mode).join(' / ') || 'ไม่ระบุรูปแบบการทำงาน'),
      jobDetail('fa-calendar-days', job.work_days_per_week ? `${job.work_days_per_week} วัน/สัปดาห์` : 'ไม่ระบุวันปฏิบัติงาน'));
    const compensation = element('div', 'job-compensation');
    compensation.append(element('span', 'job-field-label', 'ค่าตอบแทน'), element('strong', '', job.compensation_text || 'ไม่ระบุ'));
    if (job.compensation_text && /^[\d,.\s]+$/.test(job.compensation_text)) compensation.append(element('small', 'job-field-label', 'ประกาศไม่ได้ระบุหน่วย'));
    const counts = capacityDisplay(job.capacity), capacity = element('div', 'job-capacity');
    const summary = element('div', 'job-capacity-counts');
    summary.append(element('span', '', `รับทั้งหมด ${counts.total ?? 'ไม่ระบุ'} อัตรา`), element('strong', '', `ยังว่าง ${counts.remaining ?? 'ไม่ระบุ'} อัตรา`));
    const progress = element('progress', 'job-capacity-progress'); progress.max = 100; progress.value = counts.percent ?? 0;
    progress.hidden = counts.percent === null;
    progress.setAttribute('aria-label', 'สัดส่วนอัตราที่ยังว่าง');
    progress.setAttribute('aria-valuetext', `ยังว่าง ${counts.remaining ?? 'ไม่ระบุ'} จาก ${counts.total ?? 'ไม่ระบุ'} อัตรา`);
    const progressLabel = element('small', 'job-field-label', 'สัดส่วนอัตราที่ยังว่าง'); progressLabel.hidden = progress.hidden;
    capacity.append(summary, progress, progressLabel);
    const action = link('', '#', 'btn-register job-action');
    if (compact) {
      const location = element('p', 'job-company-location', [job.company?.province, job.company?.district].filter(Boolean).join(' · ') || 'ไม่ระบุสถานที่');
      const company = element('div', 'job-company-heading');
      company.append(element('p', 'company-name', job.company?.name || 'ไม่ระบุสถานประกอบการ'), location);
      top.replaceChildren(companyIcon, company);
      heading.replaceChildren(element('h3', 'job-title', job.title || 'ไม่ระบุชื่อตำแหน่ง'));
      const tags = element('div', 'job-tags');
      tags.append(element('span', 'tag', job.category || 'ไม่ระบุหมวดหมู่'));
      for (const mode of job.workModes || []) tags.append(element('span', 'tag', modeNames[mode] || mode));
      if (!job.workModes?.length) tags.append(element('span', 'tag', 'ไม่ระบุรูปแบบการทำงาน'));
      tags.append(element('span', `job-status job-status--${status.tone}`, status.label));
      details.replaceChildren(jobDetail('fa-calendar-days', job.work_days_per_week ? `${job.work_days_per_week} วัน/สัปดาห์` : 'ไม่ระบุวันปฏิบัติงาน'));
      capacity.replaceChildren(summary);
      card.append(top, heading, tags, details, compensation, capacity, action);
    } else card.append(top, heading, details, compensation, capacity, action);
    return card;
}
