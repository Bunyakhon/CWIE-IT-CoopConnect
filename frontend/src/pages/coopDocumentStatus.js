import { showToast, setButtonLoading } from '../ui/feedback.js';
import '../styles/coop_document_tracking.css';

export const LETTER_TITLES = { cooperation: 'หนังสือขอความอนุเคราะห์', placement: 'หนังสือส่งตัว' };
export const LETTER_STATUS = { draft: 'ร่าง', generated: 'มีฉบับตัวอย่าง', cancelled: 'ยกเลิกแล้ว' };
export function statusBadge(document, label, status) {
  const badge = document.createElement('span'); badge.className = 'coop-document-badge'; badge.textContent = label;
  badge.dataset.tone = ['cancelled', 'canceled', 'rejected'].includes(status) ? 'danger' : ['approved', 'generated', 'published', 'document_issued', 'in_progress'].includes(status) ? 'success' : ['submitted', 'staff_review', 'advisor_review', 'department_head_review'].includes(status) ? 'warning' : 'neutral';
  return badge;
}
const STATUS = { submitted: 'ยื่นคำร้องแล้ว', staff_review: 'รอตรวจสอบ (เดิม)', advisor_review: 'รออาจารย์ที่ปรึกษา',
  department_head_review: 'รอหัวหน้าภาควิชา', approved: 'อนุมัติแล้ว', document_issued: 'ออกเอกสารแล้ว',
  in_progress: 'กำลังปฏิบัติงาน', rejected: 'ไม่อนุมัติ', cancelled: 'ยกเลิกแล้ว' };
const ACTIONS = { create: 'สร้างร่าง', edit: 'แก้ไขร่าง', generate: 'สร้างฉบับตัวอย่าง', regenerate: 'สร้างฉบับใหม่', cancel: 'ยกเลิกฉบับเดิม' };
export const trackingDate = value => value && Number.isFinite(Date.parse(value))
  ? new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok' }).format(new Date(value)) : 'ยังไม่มีข้อมูล';

export function renderTrackingSummary(root, summary) {
  const labels = [['total', 'คำร้องทั้งหมด', 'file-lines', 'neutral'], ['pending', 'รอพิจารณา', 'clock', 'warning'], ['cancelled', 'ยกเลิก', 'circle-xmark', 'danger'],
    ['cooperation', 'มีฉบับขอความอนุเคราะห์', 'envelope-open-text', 'success'], ['placement', 'มีฉบับส่งตัว', 'file-circle-check', 'success']];
  if (!labels.every(([key]) => Number.isInteger(summary?.[key]) && summary[key] >= 0)) throw Error('ข้อมูลสรุปไม่ครบ');
  root.replaceChildren();
  for (const [key, title, icon, tone] of labels) {
    const card = root.ownerDocument.createElement('article'), count = root.ownerDocument.createElement('strong'), label = root.ownerDocument.createElement('span');
    const symbol = root.ownerDocument.createElement('i'); symbol.className = `fa-solid fa-${icon}`; symbol.setAttribute('aria-hidden', 'true'); card.dataset.tone = tone;
    count.textContent = String(summary[key]); label.textContent = title; card.append(symbol, count, label); root.append(card);
  }
}

// Uses authenticated blob requests. No public file URLs, token query strings or HTML insertion.
export function mountCoopDocumentStatus({ root, request, revisions = [], content, isLive, onUnauthorized, stepper = true, studentView = false }) {
  const document = root.ownerDocument;
  let active = true, busy = false, previewUrl = null, previewOpener = null;
  const downloads = new Set();
  const node = (tag, text, className) => {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  };
  root.replaceChildren(); root.classList.add('coop-document-tracking');
  if (studentView) root.classList.add('coop-document-tracking--student');
  root.append(node('h3', 'ติดตามคำร้องและเอกสาร'));
  if (stepper) {
    const steps = node('ol', undefined, 'coop-document-steps'); steps.setAttribute('aria-label', 'ขั้นตอนคำร้อง');
    const stage = { submitted: 1, staff_review: 1, advisor_review: 2, department_head_review: 3, approved: 4, document_issued: 4, in_progress: 4 }[request.status];
    ['ยื่นคำร้อง', 'อาจารย์ที่ปรึกษา', 'หัวหน้าภาควิชา', 'อนุมัติ'].forEach((label, index) => {
      const item = node('li', label);
      if (stage && index + 1 < stage) item.className = 'is-complete';
      if (stage === index + 1) { item.className = 'is-current'; item.setAttribute('aria-current', 'step'); }
      steps.append(item);
    });
    root.append(steps);
  }
  const grid = node('div', undefined, 'coop-document-grid');
  const requestCard = node('article', undefined, 'coop-document-card coop-request-status');
  requestCard.append(node('h4', 'สถานะคำร้องขอออกฝึกสหกิจศึกษา'), statusBadge(document, STATUS[request.status] || 'ไม่ทราบสถานะ', request.status),
    node('small', `อัปเดต ${trackingDate(request.updatedAt || request.updated_at || request.submitted_at)}`));
  grid.append(requestCard);
  const status = node('p'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
  const preview = node('section', undefined, 'coop-document-preview'); preview.hidden = true;
  const close = node('button', 'ปิดตัวอย่าง', 'btn-secondary'); close.type = 'button';
  const frame = node('iframe'); frame.setAttribute('sandbox', ''); frame.title = 'ฉบับตัวอย่างเอกสารสหกิจศึกษา';
  function clearPreview() { if (previewUrl) URL.revokeObjectURL(previewUrl); previewUrl = null; frame.removeAttribute('src'); preview.hidden = true; }
  function clearResources() { clearPreview(); for (const url of downloads) URL.revokeObjectURL(url); downloads.clear(); }
  function sessionChanged() { if (!isLive()) dispose(); }
  function dispose() {
    active = false; clearResources(); root.replaceChildren();
    document.defaultView?.removeEventListener('storage', sessionChanged);
    document.defaultView?.removeEventListener('pagehide', clearResources);
  }
  document.defaultView?.addEventListener('storage', sessionChanged);
  document.defaultView?.addEventListener('pagehide', clearResources);
  close.addEventListener('click', () => { clearPreview(); if (previewOpener?.isConnected) previewOpener.focus(); });
  preview.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); close.click(); } });
  preview.append(close, frame);
  function button(label, type, mode, version, available = true) {
    const control = node('button', label, studentView && mode === 'download' ? 'btn-primary' : 'btn-secondary'); control.type = 'button';
    control.dataset.documentAvailable = String(available); control.disabled = !available || !isLive();
    control.setAttribute('aria-label', `${label} ${LETTER_TITLES[type]}${version ? ` ฉบับ ${version}` : ''}`);
    control.addEventListener('click', async () => {
      if (!available || control.disabled || !active || !isLive() || busy) return;
      let openedPreview = false;
      busy = true; root.setAttribute('aria-busy', 'true'); status.textContent = 'กำลังโหลดเอกสาร...';
      if (studentView) setButtonLoading(control, true, mode === 'download' ? 'กำลังดาวน์โหลด...' : 'กำลังโหลด...');
      for (const item of root.querySelectorAll('button')) item.disabled = true;
      try {
        const blob = await content(request.id, type, mode, version);
        if (!active || !isLive()) { clearPreview(); return; }
        if (!(blob instanceof Blob) || !blob.size) throw Error('ไม่พบเนื้อหาเอกสาร');
        if (mode === 'download') {
          const url = URL.createObjectURL(blob), link = node('a'); downloads.add(url);
          const current = request.documents?.find(row => row.document_type === type);
          link.href = url; link.download = `${current?.status !== 'generated' || current?.version !== version ? 'historical-' : ''}${type}-${request.id}-v${version}.html`; document.body.append(link); link.click(); link.remove();
          setTimeout(() => { URL.revokeObjectURL(url); downloads.delete(url); }, 30000);
        } else { clearPreview(); previewOpener = control; previewUrl = URL.createObjectURL(blob); frame.src = previewUrl; preview.hidden = false; openedPreview = true; if (!studentView) close.focus(); }
        const current = request.documents?.find(row => row.document_type === type);
        status.textContent = `${mode === 'download' ? 'ส่งไฟล์ให้ดาวน์โหลดแล้ว' : 'เปิดตัวอย่างแล้ว'} · v${version} · ${current?.status === 'generated' && current?.version === version ? 'ฉบับปัจจุบัน' : 'ประวัติ ไม่ใช่ฉบับปัจจุบัน'}`;
      } catch (error) {
        if (!active || !isLive()) return;
        if (error.status === 401) { clearPreview(); onUnauthorized?.(error); }
        else { status.textContent = error.status === 403 ? 'ไม่มีสิทธิ์เปิดเอกสารนี้' : error.message || 'โหลดเอกสารไม่สำเร็จ กรุณาลองใหม่'; showToast(status.textContent, 'error'); }
      } finally {
        busy = false;
        if (studentView) setButtonLoading(control, false);
        if (active) {
          root.setAttribute('aria-busy', 'false'); for (const item of root.querySelectorAll('button')) item.disabled = !isLive() || item.dataset.documentAvailable === 'false';
          if (studentView && openedPreview && isLive()) { close.focus(); preview.scrollIntoView({ block: 'nearest' }); }
        }
      }
    });
    return control;
  }
  const history = revisions.length ? node('details') : null;
  for (const [type, title] of Object.entries(LETTER_TITLES)) {
    const doc = request.documents?.find(row => row.document_type === type), card = node('article', undefined, studentView ? 'coop-document-card coop-letter-card' : 'coop-document-card');
    if (studentView) {
      card.dataset.state = doc?.status || 'missing';
      const heading = node('div', undefined, 'coop-document-card-heading'), icon = node('i', undefined, `coop-document-icon fa-solid fa-${type === 'cooperation' ? 'envelope-open-text' : 'file-lines'}`);
      icon.setAttribute('aria-hidden', 'true'); heading.append(icon, node('h4', title)); card.append(heading);
    } else card.append(node('h4', title));
    card.append(statusBadge(document, LETTER_STATUS[doc?.status] || (doc ? 'ไม่ทราบสถานะ' : 'ยังไม่มีเอกสาร'), doc?.status));
    card.append(node('small', doc ? `ฉบับ ${doc.version} · อัปเดต ${trackingDate(doc.updatedAt || doc.generated_at)}` : 'ยังไม่มีวันที่อัปเดต'));
    if (studentView) card.append(node('p', !doc ? 'ยังไม่มีฉบับที่อัปเดต' : doc.status === 'generated' ? 'ฉบับตัวอย่าง HTML พร้อมให้ดูและดาวน์โหลด ยังไม่ใช่หนังสือทางการ'
      : doc.status === 'cancelled' ? 'ฉบับนี้ยกเลิกแล้ว เปิดฉบับเดิมได้จากประวัติตามสิทธิ์เดิม ไม่ใช่ฉบับปัจจุบัน'
      : 'เอกสารยังไม่พร้อมให้ดูหรือดาวน์โหลด กรุณารอเจ้าหน้าที่จัดทำฉบับตัวอย่าง', 'coop-document-card-help'));
    if (studentView || doc?.status === 'generated') {
      const available = doc?.status === 'generated' && Number.isSafeInteger(doc.version) && doc.version > 0;
      const actions = node('div', undefined, 'coop-document-actions');
      actions.append(button('ดูตัวอย่าง', type, 'preview', doc?.version, available), button('ดาวน์โหลด HTML', type, 'download', doc?.version, available));
      if (studentView && history && revisions.some(revision => revision.document_type === type || (doc && revision.coop_document_id === doc.id))) {
        const viewHistory = node('button', 'ดูประวัติ', 'btn-secondary'); viewHistory.type = 'button'; viewHistory.disabled = !isLive(); viewHistory.setAttribute('aria-label', `ดูประวัติ ${title}`);
        viewHistory.addEventListener('click', () => { if (viewHistory.disabled || !active || !isLive() || busy) return; history.open = true; history.querySelector('summary').focus(); history.scrollIntoView({ block: 'nearest' }); });
        actions.append(viewHistory);
      }
      card.append(actions);
    }
    if (!studentView && doc?.status === 'cancelled') card.append(node('small', 'ฉบับนี้ยกเลิกแล้ว เปิดฉบับเดิมได้จากประวัติด้านล่าง'));
    grid.append(card);
  }
  root.append(grid, node('p', 'หนังสือที่สร้างในระบบเป็นฉบับตัวอย่าง HTML ยังไม่ใช่หนังสือราชการที่ออกอย่างเป็นทางการ', 'coop-document-note'), status, preview);
  if (history) {
    const heading = node('summary', 'ประวัติฉบับเอกสาร'), list = node('ol', undefined, 'coop-document-timeline');
    for (const revision of revisions) {
      const type = revision.document_type || request.documents?.find(doc => doc.id === revision.coop_document_id)?.document_type;
      const item = node('li'); item.append(node('p', `${LETTER_TITLES[type] || 'เอกสาร'} · ฉบับ ${revision.version} · ${ACTIONS[revision.action] || revision.action}${request.documents?.some(doc => doc.document_type === type && doc.status === 'generated' && doc.version === revision.version) ? ' · ฉบับปัจจุบัน' : ' · ประวัติ ไม่ใช่ฉบับปัจจุบัน'}`), node('small', trackingDate(revision.createdAt)));
      if (revision.status === 'generated' && LETTER_TITLES[type]) item.append(button('ดูฉบับนี้', type, 'preview', revision.version), button('ดาวน์โหลดฉบับนี้', type, 'download', revision.version));
      list.append(item);
    }
    history.append(heading, list); root.append(history);
  }
  return { dispose };
}
