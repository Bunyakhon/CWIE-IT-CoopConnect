import { node, safeLink, reviewLabels, examLabels, roleLabels, name, date } from './coopTopicExamView.js';
import { setButtonLoading } from '../ui/feedback.js';
import { documentUrl, httpsDocumentUrl } from '../validators/projectDocumentUrl.js';
import '../styles/student_coop_project.css';

// This view is supplied only by the student project panel. Management keeps its existing view.
const icon = type => `<i class="fa-solid fa-${type}" aria-hidden="true"></i>`;
const loadingMarkup = new WeakMap();
export const studentTopicExamView = {
  template: `<button type="button" data-co09="refresh" class="coop-secondary" hidden>${icon('rotate-right')} ลองโหลดข้อมูลอีกครั้ง</button>
    <p data-co09="message" class="coop-operation-message" role="status" aria-live="polite" aria-atomic="true"></p>
    <section data-co09="workspace"><div data-co09="identity" hidden></div><div data-co09="detail" class="coop-exam-grid"></div>
      <div data-co09="fileActions" class="co09-actions coop-file-actions" hidden><button type="button" data-co09="preview" class="coop-secondary">${icon('eye')} เปิดดู PDF</button><button type="button" data-co09="download" class="coop-secondary">${icon('download')} ดาวน์โหลด PDF</button></div>
      <form data-co09="upload"><fieldset><legend>${icon('upload')} อัปโหลด PDF</legend><label class="coop-pdf-upload">เลือกไฟล์เอกสาร<input name="file" type="file" accept=".pdf,application/pdf" aria-describedby="co09StudentPdfHelp" required></label><p id="co09StudentPdfHelp" class="coop-help">PDF ไม่เกิน 10MB · เปลี่ยนไฟล์แล้วเริ่มรอตรวจใหม่</p><button type="submit" class="coop-primary">${icon('upload')} อัปโหลด PDF</button></fieldset></form>
      <form data-co09="url"><fieldset><legend>${icon('link')} Overleaf</legend><label>ลิงก์เอกสาร<input name="document_url" type="url" maxlength="2000" placeholder="https://www.overleaf.com/..." aria-describedby="co09StudentUrlHelp"></label><p id="co09StudentUrlHelp" class="coop-help">บันทึกแยกจาก PDF · เปิดสิทธิ์แชร์ให้อาจารย์เข้าถึงได้</p><button type="submit" class="coop-primary">${icon('floppy-disk')} บันทึกลิงก์</button></fieldset></form>
    </section>`,
  renderDetail: renderStudentTopicExam,
  clear(document) { document.getElementById('studentProjectExamSchedule')?.replaceChildren(); },
  loadError(document) {
    const slot = document.getElementById('studentProjectExamSchedule');
    if (slot) slot.replaceChildren(node(document, 'p', 'โหลดกำหนดการสอบไม่สำเร็จ กรุณาลองโหลด CO-09 อีกครั้ง', 'coop-help'));
  },
  setBusy(container, busy) {
    // Use the shared spinner without replacing form nodes or file selections.
    const active = container.ownerDocument.activeElement;
    const button = busy ? active?.closest('button') || active?.closest('form')?.querySelector('button[type="submit"]') : container.querySelector('[data-coop-loading]');
    if (!button || !container.contains(button)) return;
    if (busy) { button.dataset.coopLoading = 'true'; loadingMarkup.set(button, button.innerHTML); }
    setButtonLoading(button, busy, 'กำลังดำเนินการ...');
    if (!busy) {
      button.innerHTML = loadingMarkup.get(button); loadingMarkup.delete(button); delete button.dataset.coopLoading;
      if (active === container.ownerDocument.body && button.isConnected) button.focus({ preventScroll: true });
    }
  },
};

export function renderStudentTopicExam(document, root, detail) {
  const el = (tag, text, cls) => node(document, tag, text, cls);
  const heading = (text, type) => {
    const h = el('h3'), i = el('i', undefined, `fa-solid fa-${type}`);
    i.setAttribute('aria-hidden', 'true'); h.append(i, el('span', text)); return h;
  };
  const badge = (label, status) => {
    const p = el('p', label, 'coop-state-chip'); p.dataset.state = status; return p;
  };
  const linked = (parent, url, text) => { const a = safeLink(document, url, text); if (a) parent.append(a); };
  const note = (parent, label, text) => { if (text) parent.append(el('p', `${label}: ${text}`, 'coop-detail-note')); };
  const doc = detail.document, exam = detail.exam;
  const documentCard = el('section', undefined, 'co09-card coop-co09-document-card');
  const examCard = el('section', undefined, 'co09-card coop-schedule-card');
  const schedule = document.getElementById('studentProjectExamSchedule');
  root.replaceChildren(documentCard);
  if (schedule) schedule.replaceChildren(examCard); else root.append(examCard);
  documentCard.append(heading('CO-09 — ใบยื่นสอบหัวข้อโครงการสหกิจศึกษา', 'file-lines'));
  const columns = el('div', undefined, 'coop-document-columns');
  const uploadTarget = el('div', undefined, 'coop-document-column'), urlTarget = el('div', undefined, 'coop-document-column');
  columns.append(uploadTarget, urlTarget);
  uploadTarget.append(badge(`PDF: ${reviewLabels[doc.review_status] || '-'}`, doc.review_status));
  const file = el('div', undefined, 'coop-document-file');
  file.append(el('p', doc.file?.original_name || 'ยังไม่ได้อัปโหลด PDF', 'coop-file-name'));
  if (doc.file) file.append(el('p', `อัปโหลด ${date(doc.file.uploaded_at)}`, 'coop-help'));
  uploadTarget.append(file);
  if (doc.document_url) {
    try { linked(urlTarget, documentUrl(doc.document_url, 'overleaf'), 'เปิดเอกสารใน Overleaf'); }
    catch {
      // Legacy HTTPS links remain readable/openable after a safe URL check.
      // This presentation never rewrites stored URLs or review/version metadata.
      try { linked(urlTarget, httpsDocumentUrl(doc.document_url), 'เปิดลิงก์เดิมของเอกสาร CO-09 (HTTPS)'); }
      catch { note(urlTarget, 'ลิงก์เดิม (ไม่เปิดเป็นลิงก์)', doc.document_url); }
      note(urlTarget, 'ข้อมูลเดิม', 'ลิงก์เดิมยังคงอยู่ การบันทึกใหม่ต้องใช้ลิงก์ Overleaf');
    }
  }
  note(documentCard, 'เหตุผลการตรวจ', doc.review_reason);
  documentCard.append(columns);

  examCard.append(heading('กำหนดการสอบหัวข้อโครงการ', 'calendar-days'));
  {
    const info = el('dl', undefined, 'coop-exam-facts');
    const fact = (label, text, type) => {
      const row = el('div'), dt = el('dt'), i = el('i', undefined, `fa-solid fa-${type}`);
      i.setAttribute('aria-hidden', 'true'); dt.append(i, el('span', label)); const dd = el('dd'); dd.append(text?.nodeType ? text : document.createTextNode(text)); row.append(dt, dd); info.append(row);
    };
    const formatted = (value, options) => value && Number.isFinite(new Date(value).getTime()) ? new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', ...options }).format(new Date(value)) : 'ยังไม่กำหนด';
    fact('วันที่สอบ', formatted(exam.starts_at, { dateStyle: 'medium' }), 'calendar-days');
    fact('เวลาสอบ', exam.starts_at ? `${formatted(exam.starts_at, { timeStyle: 'short' })} – ${formatted(exam.ends_at, { timeStyle: 'short' })}` : 'ยังไม่กำหนด', 'clock');
    fact('สถานที่สอบ', exam.location || 'ยังไม่กำหนด', 'location-dot');
    fact('สถานะการสอบ', badge(exam.status === 'unscheduled' ? 'ยังไม่กำหนด' : examLabels[exam.status] || 'ยังไม่กำหนด', exam.status), 'circle-info');
    examCard.append(info, el('p', 'เวลาประเทศไทย · Asia/Bangkok', 'coop-help'));
    if (exam.mode) note(examCard, 'รูปแบบสอบ', exam.mode === 'online' ? 'ออนไลน์' : exam.mode === 'onsite' ? 'ที่สถานที่สอบ (On-site)' : exam.mode);
    if (exam.meeting_url) linked(examCard, exam.meeting_url, 'เปิดห้องประชุมออนไลน์');
  }
  note(examCard, 'เหตุผล', exam.reason);
  note(examCard, 'หมายเหตุ', exam.notes);
  examCard.append(el('h4', 'คณะกรรมการสอบ', 'coop-committee-title'));
  {
    const list = el('ul', undefined, 'coop-committee-list');
    const members = exam.committee || [];
    for (let index = 0; index < Math.max(2, members.length); index++) {
      const member = members[index], item = el('li'), person = el('span', undefined, 'coop-committee-person'), i = el('i', undefined, 'fa-solid fa-user'); i.setAttribute('aria-hidden', 'true');
      person.append(i, el('span', member?.teacher ? name(member.teacher) : 'ยังไม่ระบุ'));
      item.append(person, el('span', member ? roleLabels[member.role] || member.role : 'ยังไม่ระบุ', 'coop-committee-role')); list.append(item);
    }
    examCard.append(list);
  }
  // The student endpoint may omit history. Show only entries actually provided by it.
  if (exam.history?.length) {
    const history = el('details', undefined, 'coop-exam-history'); history.append(el('summary', 'ประวัติกำหนดการสอบ'));
    const list = el('ol');
    for (const entry of exam.history) {
      const old = entry.snapshot;
      if (!old) continue;
      list.append(el('li', `ครั้งที่ ${entry.version} · ${examLabels[old.status] || '-'} · ${date(old.starts_at)} – ${date(old.ends_at)} · ${old.location || '-'}${old.reason ? ` · ${old.reason}` : ''}`));
    }
    history.append(list); examCard.append(history);
  }
  return { documentCard, examCard, uploadTarget, urlTarget };
}
