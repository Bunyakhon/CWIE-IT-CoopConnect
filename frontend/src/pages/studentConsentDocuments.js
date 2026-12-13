import { consentApi } from '../api/studentConsent.api.js';
import { workspaceUi, dateText } from './coopWorkspaceUi.js';
import { showConfirmModal, showToast } from '../ui/feedback.js';
import '../styles/student_consent.css';

export function mountConsentDocuments({ root, role, studentId, isLive = () => true, parentModal = null }) {
  const doc = root.ownerDocument, win = doc.defaultView, ui = workspaceUi(doc), { node } = ui;
  const api = consentApi(role, studentId), token = api.getToken(), owner = role === 'student';
  const button = (label, action, primary = false) => { const control = ui.button(label, action, primary); if (owner) control.className = primary ? 'btn-primary' : 'btn-secondary'; return control; };
  const dialog = ui.modal(root), signatureDialog = ui.modal(root);
  dialog.panel.classList.add('consent-workspace'); signatureDialog.panel.classList.add('consent-workspace');
  root.classList.add('consent-documents'); root.tabIndex = -1;
  let disposed = false, busy = false, loading = false, serial = 0, data = null, viewer = null, signatureCleanup, closeConfirm, historyOpen = false;
  const live = () => !disposed && !!token && api.getToken() === token && isLive() && root.isConnected;
  const statusText = row => !row ? 'ยังไม่ได้กรอกเอกสาร' : row.status === 'signed' ? 'บันทึกลายเซ็นแล้ว · ยังไม่ยืนยันตัวตนผู้ปกครอง' : 'กรอกข้อมูลแล้ว · รอลงลายเซ็น';
  const message = node('p', undefined, 'consent-status-message'); message.setAttribute('role', 'status');
  const card = node('article', undefined, 'consent-card'), icon = node('span', undefined, 'consent-card-icon'), content = node('div', undefined, 'consent-card-content'), actions = node('div', undefined, 'consent-actions');
  icon.setAttribute('aria-hidden', 'true'); icon.append(node('i', undefined, 'fa-regular fa-file-lines'));
  card.append(icon, content); root.replaceChildren(node('h2', 'เอกสารประกอบสหกิจศึกษา'), card, message);
  if (owner) { card.classList.add('consent-card--student'); card.replaceChildren(content); root.replaceChildren(card, message); icon.replaceChildren(node('i', undefined, 'fa-solid fa-file-pdf')); }
  function error(e, destination = message) { if (!live()) return; destination.textContent = e.message || 'ดำเนินการเอกสารไม่สำเร็จ กรุณาลองใหม่'; destination.setAttribute('role', 'alert'); showToast(destination.textContent, 'error'); }
  function controls() {
    root.setAttribute('aria-busy', String(loading || busy));
    for (const b of root.querySelectorAll('.consent-actions button, .consent-revision-actions button')) b.disabled = loading || busy || dialog.isOpen || !live() || b.dataset.locked === 'true';
  }
  function drawStudentCard(row) {
    const signed = row?.status === 'signed', filled = row?.status === 'filled';
    const sectionHeading = node('div', undefined, 'consent-section-heading'), sectionTitle = node('h2', 'เอกสารประกอบสหกิจศึกษา'), folder = node('i', undefined, 'fa-solid fa-folder-open');
    folder.setAttribute('aria-hidden', 'true'); sectionTitle.prepend(folder); sectionHeading.append(sectionTitle);
    const header = node('header', undefined, 'consent-card-header'), title = node('div', undefined, 'consent-card-title');
    const metadata = node('div', undefined, 'consent-document-meta'); metadata.append(node('span', 'IT-FITM-CO-03-1', 'consent-document-code'), node('span', 'ให้นักศึกษาเข้าร่วมโครงการสหกิจศึกษา', 'consent-card-subtitle'));
    title.append(node('h3', 'หนังสือรับทราบและยินยอมของผู้ปกครอง'), metadata);
    const badge = node('span', !data ? 'กำลังโหลดสถานะ' : signed ? 'ลงลายเซ็นแล้ว' : filled ? 'รอลงลายเซ็น' : 'ยังไม่ได้กรอก', 'consent-badge'); badge.dataset.status = row?.status || 'empty'; badge.setAttribute('role', 'status');
    header.append(icon, title, badge);
    const body = node('div', undefined, 'consent-card-body');
    if (data) {
      const steps = node('ol', undefined, 'consent-stepper'); steps.setAttribute('aria-label', 'ขั้นตอนการจัดทำเอกสาร');
      const states = [signed || filled ? 'complete' : 'current', signed ? 'complete' : filled ? 'current' : 'pending', signed ? 'complete' : 'pending'];
      ['กรอกข้อมูล', 'ลงลายเซ็น', 'บันทึกเรียบร้อย'].forEach((label, index) => {
        const step = node('li', undefined, 'consent-step'), indicator = node('span', undefined, 'consent-step-indicator'); step.dataset.state = states[index];
        step.setAttribute('aria-label', `${label}: ${{ complete: 'เสร็จแล้ว', current: 'ขั้นตอนปัจจุบัน', pending: 'รอดำเนินการ' }[states[index]]}`);
        if (states[index] === 'current') step.setAttribute('aria-current', 'step');
        indicator.setAttribute('aria-hidden', 'true');
        if (states[index] === 'complete') indicator.append(node('i', undefined, 'fa-solid fa-check')); else indicator.textContent = String(index + 1);
        step.append(indicator, node('span', label, 'consent-step-label')); steps.append(step);
      });
      body.append(steps);
    } else body.append(node('p', 'กำลังตรวจสถานะเอกสาร...', 'consent-meta'));
    if (data?.schema_ready === false) body.append(node('p', 'เอกสารยังไม่พร้อมให้บันทึก กรุณาติดต่อผู้ดูแล', 'consent-note'));
    const footer = node('footer', undefined, 'consent-card-footer'), saved = node('div', undefined, 'consent-last-saved');
    if (row) {
      const time = node('time', new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok' }).format(new Date(row.created_at))); time.dateTime = row.created_at;
      saved.append(node('span', 'บันทึกล่าสุด'), time);
    } else saved.append(node('span', data ? 'ยังไม่มีเอกสารที่บันทึก' : 'กำลังตรวจสถานะจากระบบ'));
    const addAction = (label, iconName, action, primary = false, needsSchema = false) => {
      const control = button(label, action, primary), glyph = node('i', undefined, `fa-solid ${iconName}`); glyph.setAttribute('aria-hidden', 'true'); control.prepend(glyph);
      control.dataset.locked = String(!data || (needsSchema && data.schema_ready !== true)); actions.append(control);
    };
    if (!row) {
      addAction('ดูเอกสาร', 'fa-eye', e => openPdf(null, false, e.currentTarget));
      addAction('กรอกเอกสาร', 'fa-pen-to-square', e => editDocument(e.currentTarget), true, true);
    } else {
      addAction('เปิดดูเอกสาร', 'fa-eye', e => openPdf(row, false, e.currentTarget));
      addAction(signed ? 'แก้ไขเป็นฉบับใหม่' : 'แก้ไขข้อมูล', 'fa-pen-to-square', e => editDocument(e.currentTarget), false, true);
      if (filled) addAction('ลงลายเซ็น', 'fa-signature', e => openPdf(row, true, e.currentTarget), true, true);
      if (signed) addAction('ดาวน์โหลด PDF', 'fa-download', () => download(row), true);
    }
    footer.append(saved, actions); content.append(sectionHeading, header, body, footer);
  }
  function draw() {
    const previousHistory = content.querySelector('.consent-history'); if (previousHistory) historyOpen = previousHistory.open;
    content.replaceChildren(); actions.replaceChildren(); const row = data?.latest, template = data?.template;
    if (owner) drawStudentCard(row);
    else {
      const heading = node('div', undefined, 'consent-card-heading');
      heading.append(node('h3', template?.title || 'หนังสือรับทราบและยินยอมของผู้ปกครอง'));
      const badge = node('span', !data ? 'กำลังโหลดสถานะเอกสาร' : row?.status === 'signed' ? 'ลงลายเซ็นแล้ว' : row ? 'รอลงลายเซ็น' : 'ยังไม่ได้กรอก', 'consent-badge'); badge.dataset.status = row?.status || 'empty'; heading.append(badge); content.append(heading);
      content.append(node('p', 'IT-FITM-CO-03-1', 'consent-meta'));
      content.append(node('p', !data ? 'กำลังตรวจสถานะจากระบบ' : row ? `ฉบับที่ ${row.revision} · อัปเดต ${dateText(row.created_at)}` : 'ยังไม่มีเอกสารที่บันทึก', 'consent-meta'));
      const progress = node('progress'); progress.max = 2; progress.value = row?.status === 'signed' ? 2 : row ? 1 : 0; progress.setAttribute('aria-label', `กรอกข้อมูล ${row ? 'แล้ว' : 'ยังไม่เสร็จ'} / ลายเซ็น${row?.status === 'signed' ? 'บันทึกแล้วแต่ยังไม่ยืนยันตัวตน' : 'ยังไม่บันทึก'}`);
      const steps = node('div', undefined, 'consent-progress'); steps.hidden = !data;
      const labels = node('div', undefined, 'consent-progress-labels');
      for (const [label, done] of [['1. กรอกข้อมูล', !!row], ['2. ลงลายเซ็น', row?.status === 'signed']]) { const step = node('span', label); step.dataset.complete = String(done); labels.append(step); }
      steps.append(labels, progress); content.append(steps);
      actions.append(button(row ? 'ดูแบบฟอร์ม' : 'ดูเอกสาร', e => openPdf(null, false, e.currentTarget)));
      if (row) {
        actions.append(button('ดูเอกสารที่บันทึก', e => openPdf(row, false, e.currentTarget)), button('ดาวน์โหลดเอกสาร', () => download(row)));
      }
      content.append(actions);
      if (row?.status === 'signed') content.append(node('p', 'บันทึกลายเซ็นผ่านบัญชีนักศึกษา ยังไม่ได้ยืนยันตัวตนผู้ปกครอง', 'consent-note'));
      content.append(node('p', 'เอกสารนี้ไม่เปลี่ยนสถานะคำร้องและไม่มีขั้นอนุมัติเอกสารเพิ่มเติม', 'consent-note'));
      if (data?.schema_ready === false) content.append(node('p', 'เอกสารยังไม่พร้อมให้บันทึก กรุณาติดต่อผู้ดูแล', 'consent-note'));
    }
    if (data?.documents.length > (owner ? 0 : 1)) {
      const history = node('details', undefined, 'consent-history'); history.open = historyOpen; history.append(node('summary', `ประวัติเอกสาร (${data.documents.length} ฉบับ)`));
      history.addEventListener('toggle', () => { if (history.isConnected) historyOpen = history.open; });
      for (const item of data.documents) {
        const entry = node('div', undefined, owner ? 'consent-revision-row' : 'consent-actions');
        if (owner) {
          const meta = node('div', undefined, 'consent-revision-meta'), time = node('time', new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok' }).format(new Date(item.created_at))); time.dateTime = item.created_at;
          meta.append(node('strong', `ฉบับที่ ${item.revision}`), node('span', statusText(item)), time);
          const rowActions = node('div', undefined, 'consent-revision-actions'); rowActions.append(button('เปิดดู', e => openPdf(item, false, e.currentTarget)), button('ดาวน์โหลด', () => download(item)));
          if (item.can_hide === true) {
            const remove = button('', () => hideRevision(item)); remove.classList.add('consent-revision-delete'); remove.title = `ลบฉบับที่ ${item.revision} ออกจากประวัติ`;
            remove.setAttribute('aria-label', remove.title); const glyph = node('i', undefined, 'fa-solid fa-trash-can'); glyph.setAttribute('aria-hidden', 'true'); remove.append(glyph); rowActions.append(remove);
          }
          entry.append(meta, rowActions);
        } else entry.append(node('span', `ฉบับที่ ${item.revision} · ${statusText(item)} · ${dateText(item.created_at)}`), button('เปิดฉบับนี้', e => openPdf(item, false, e.currentTarget)), button('ดาวน์โหลด', () => download(item)));
        history.append(entry);
      }
      content.append(history);
    }
    controls();
  }
  async function load() {
    if (!live() || loading || busy || dialog.isOpen) return; loading = true; const ticket = ++serial; controls(); message.setAttribute('role', 'status'); message.textContent = 'กำลังโหลดเอกสาร...';
    try { const result = await api.request(); if (!live() || ticket !== serial) return; data = result.data; draw(); message.textContent = ''; }
    catch (e) { error(e); } finally { if (ticket === serial && live()) { loading = false; controls(); } }
  }
  function hideRevision(row) {
    if (!owner || !live() || busy || loading || dialog.isOpen || closeConfirm || row.can_hide !== true) return;
    closeConfirm = showConfirmModal({ title: 'ยืนยันการลบฉบับนี้?',
      message: `ฉบับที่ ${row.revision}: เมื่อลบแล้ว รายการนี้จะไม่แสดงในประวัติของคุณ ระบบยังเก็บเอกสารและหลักฐานไว้`, confirmLabel: 'ลบออกจากประวัติ',
      variant: 'danger', parentModal, fallbackFocus: root,
      onConfirm: async () => {
        if (!live()) throw Error('สถานะเข้าสู่ระบบเปลี่ยนแล้ว กรุณาเปิดเอกสารใหม่');
        busy = true; controls();
        try { await api.request(`/documents/${encodeURIComponent(row.id)}/hide`, { method: 'POST', body: { expected_revision: data.latest?.revision } });
          if (live()) showToast('นำฉบับนี้ออกจากประวัติแล้ว', 'success');
        } finally { busy = false; controls(); if (live()) await load(); }
      }, onClose: () => { closeConfirm = null; controls(); } });
  }
  async function bytes(row) {
    const blob = await api.request(row ? `/documents/${encodeURIComponent(row.id)}/pdf` : '/template.pdf', { responseType: 'blob' });
    const actual = [...new Uint8Array(await win.crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map(v => v.toString(16).padStart(2, '0')).join('');
    if (actual !== (row?.file_sha256 || data.template.sha256)) throw Error('เอกสารไม่ตรงกับฉบับที่เลือก กรุณาปิดแล้วเปิดเอกสารอีกครั้ง'); return blob;
  }
  async function download(row) {
    if (!live() || busy) return; busy = true; controls();
    try { const blob = await bytes(row); if (!live()) return; const url = win.URL.createObjectURL(blob), a = node('a'); a.href = url; a.download = `IT-FITM-CO-03-1-v${row.revision}.pdf`; doc.body.append(a); a.click(); a.remove(); win.setTimeout(() => win.URL.revokeObjectURL(url), 1000); }
    catch (e) { error(e); } finally { busy = false; controls(); if (!dialog.isOpen && live()) load(); }
  }
  function begin(title, opener) {
    parentModal?.suspend();
    dialog.open(title, opener, () => { viewer?.dispose(); viewer = null; parentModal?.resume(); controls(); if (live()) load(); });
    dialog.busy = true; controls(); dialog.message.textContent = 'กำลังเปิดเอกสาร...';
  }
  async function view(root, blob, options = {}) {
    let mountConsentPdfView;
    try { ({ mountConsentPdfView } = await import('./studentConsentPdfView.js')); } catch { throw Error('เครื่องมือดูเอกสารยังไม่พร้อม กรุณาติดต่อผู้ดูแลแล้วเปิดเอกสารอีกครั้ง'); }
    if (!live() || !dialog.isOpen) return null;
    viewer = mountConsentPdfView({ root, blob, template: data.template, isLive: () => live() && dialog.isOpen, ...options }); await viewer.ready; return viewer;
  }
  async function openPdf(row, signing, opener) {
    if (!live() || busy || dialog.isOpen || !data) return; begin(signing ? 'ลงลายเซ็น' : 'ดูเอกสาร', opener);
    try {
      const blob = await bytes(row); if (!live() || !dialog.isOpen) return;
      const target = node('div', undefined, 'consent-pdf-view'); dialog.body.append(target); await view(target, blob);
      if (!live() || !dialog.isOpen) return; dialog.message.textContent = row ? `ฉบับที่ ${row.revision} · ${statusText(row)}` : 'หนังสือรับทราบและยินยอมของผู้ปกครอง';
      if (row) dialog.footer.append(button('ดาวน์โหลดเอกสาร', () => download(row)));
      if (signing && owner && row?.status === 'filled' && row.id === data.latest?.id) dialog.footer.append(button('ผู้ปกครองตรวจครบแล้ว / ลงลายเซ็น', () => signDocument(row), true));
    } catch (e) { error(e, dialog.message); } finally { dialog.busy = false; }
  }
  async function editDocument(opener) {
    if (!live() || busy || dialog.isOpen || !data?.schema_ready) return;
    begin('กรอกเอกสาร', opener);
    let values, sizes, expected = data.latest?.revision || 0, operation, undo = [], redo = [];
    let completion, selectedLabel, fontSize, guardianSection, guardianFeedback, guardianAddress, autoFillChoices = [], manualGuardianEdit = false;
    const guardianInputs = new Map(), guardianNames = new Map();
    const guardianKeys = data.template.fields.filter(field => field.type === 'text' && field.editable).map(field => field.key);
    const guardianLabels = { father: 'บิดา', mother: 'มารดา', other: 'ผู้ปกครองอื่น ๆ' };
    const signature = () => JSON.stringify([values, sizes]);
    function applyAutoFill(source, fillGuardian = true) {
      for (const [key, value] of Object.entries(source.fields)) {
        if (typeof value === 'string' && value.trim() && (!String(values[key] || '').trim() || ['student_name', 'student_number'].includes(key))) values[key] = value;
      }
      autoFillChoices = source.guardian_choices;
      const choice = autoFillChoices.find(item => item.relationship === values.relationship);
      if (fillGuardian && choice) for (const key of guardianKeys) {
        if (!String(values[key] || '').trim() && choice.fields[key]) values[key] = choice.fields[key];
      }
    }
    const remember = () => { undo.push(signature()); if (undo.length > 100) undo.shift(); redo = []; operation = null; dialog.dirty = true; progress(); };
    function syncGuardian() {
      const choice = autoFillChoices.find(item => item.relationship === values.relationship);
      for (const [relationship, input] of guardianInputs) {
        input.checked = values.relationship === relationship;
        guardianNames.get(relationship).textContent = autoFillChoices.find(item => item.relationship === relationship)?.name || 'กรอกข้อมูลผู้ปกครองด้วยตนเอง';
      }
      if (guardianAddress) { guardianAddress.textContent = choice?.address_reference ? 'ที่อยู่ที่บันทึกไว้: ' + choice.address_reference : ''; guardianAddress.hidden = !guardianAddress.textContent; }
    }
    function chooseGuardian(relationship) {
      if (!live() || !dialog.isOpen || busy || closeConfirm) return;
      syncGuardian();
      if (relationship === values.relationship || !['', 'father', 'mother', 'other'].includes(relationship)) return;
      const apply = () => {
        if (!live() || !dialog.isOpen || busy) return;
        const choice = autoFillChoices.find(item => item.relationship === relationship);
        for (const key of guardianKeys) values[key] = choice?.fields[key] || '';
        values.relationship = relationship;
        values.relationship_other = relationship === 'other' ? choice?.fields.relationship_other || '' : '';
        manualGuardianEdit = false;
        remember(); viewer?.refresh();
        const available = Object.values(choice?.fields || {}).some(value => String(value || '').trim());
        guardianFeedback.textContent = (relationship === 'father' || relationship === 'mother') && available ? `ดึงข้อมูล${guardianLabels[relationship]}จากประวัตินักศึกษาแล้ว · กรุณากรอกข้อมูลเพิ่มเติมในช่องที่ยังว่าง`
          : (relationship === 'father' || relationship === 'mother') ? `ยังไม่มีข้อมูล${guardianLabels[relationship]}ที่เติมได้ กรุณากรอกข้อมูลเพิ่มเติมในช่องที่ยังว่าง`
          : relationship ? 'กรุณาตรวจข้อมูลผู้ปกครองและกรอกข้อมูลเพิ่มเติมในช่องที่ยังว่าง' : 'กรุณาเลือกผู้ปกครองที่ให้ความยินยอม';
      };
      const previous = autoFillChoices.find(item => item.relationship === values.relationship);
      const hasManualValues = guardianKeys.some(key => String(values[key] || '').trim() && String(values[key] || '').trim() !== String(previous?.fields[key] || '').trim());
      if (manualGuardianEdit || hasManualValues) closeConfirm = showConfirmModal({ title: 'เปลี่ยนผู้ปกครองที่ให้ความยินยอม?',
        message: 'ข้อมูลผู้ปกครองที่คุณกรอกหรือบันทึกไว้จะถูกแทนที่ด้วยข้อมูลของผู้ปกครองที่เลือก ช่องที่ไม่มีข้อมูลจะว่าง โดยคงข้อมูลนักศึกษาไว้',
        parentModal: dialog.parent, onConfirm: apply, onClose: () => { closeConfirm = null; syncGuardian(); } });
      else apply();
    }
    function progress() {
      if (!completion || !values) return;
      syncGuardian();
      const required = data.template.fields.filter(f => f.type === 'text' && f.required), done = required.filter(f => String(values[f.key] || '').trim()).length;
      completion.textContent = `กรอกช่องจำเป็น ${done}/${required.length} · เลือกความสัมพันธ์ ${values.relationship ? 'แล้ว' : 'ยังไม่เลือก'} · ยังไม่บันทึกลงระบบ`;
    }
    try {
      const [originalBlob, auto, fontData] = await Promise.all([bytes(null), api.request('/auto-fill'), api.request('/font', { responseType: 'arraybuffer' })]); if (!live() || !dialog.isOpen) return;
      const fontFace = new FontFace('ConsentSarabun', fontData); await fontFace.load(); if (!live() || !dialog.isOpen) return; doc.fonts.add(fontFace);
      values = { ...(data.latest?.fields || {}) }; applyAutoFill(auto.data, !data.latest); sizes = { ...(data.latest?.font_sizes || {}) }; undo = [signature()];
      guardianSection = node('fieldset', undefined, 'consent-guardian-selection'); guardianSection.append(node('legend', 'เลือกผู้ปกครองที่ให้ความยินยอม'));
      const guardianOptions = node('div', undefined, 'consent-guardian-options'), groupName = 'consent-guardian-' + win.crypto.randomUUID();
      for (const [relationship, label] of Object.entries(guardianLabels)) {
        const option = node('label', undefined, 'consent-guardian-option'), input = node('input'), text = node('span'), name = node('span', undefined, 'consent-guardian-name');
        input.type = 'radio'; input.name = groupName; input.value = relationship; input.required = true;
        text.append(node('strong', label), name); option.append(input, text); guardianOptions.append(option);
        guardianInputs.set(relationship, input); guardianNames.set(relationship, name);
        input.addEventListener('change', () => chooseGuardian(relationship));
      }
      guardianFeedback = node('p', data.latest ? 'ใช้ข้อมูลจากเอกสารที่บันทึกไว้ เลือกเปลี่ยนผู้ปกครองเมื่อต้องการแก้ไข' : 'กรุณาเลือกผู้ปกครองก่อนกรอกเอกสาร ข้อมูลที่ไม่มีสามารถกรอกเพิ่มเติมได้', 'consent-note'); guardianFeedback.setAttribute('role', 'status');
      guardianAddress = node('p', undefined, 'consent-note'); guardianSection.append(guardianOptions, guardianFeedback, guardianAddress); dialog.body.append(guardianSection);
      const grid = node('div', undefined, 'consent-editor-grid'), aside = node('aside', undefined, 'consent-editor-aside'), target = node('div', undefined, 'consent-pdf-view'); grid.append(aside, target); dialog.body.append(grid);
      aside.append(node('h3', 'ข้อมูลเอกสาร'), node('p', 'เติมข้อมูลที่มีให้แล้ว กรอกช่องสีฟ้าที่เหลือและตรวจข้อมูลก่อนบันทึก', 'consent-note'));
      completion = node('p'); completion.setAttribute('aria-live', 'polite'); aside.append(completion);
      aside.append(node('p', 'ที่อยู่ที่เติมได้มาจากประวัติของผู้ปกครองที่เลือก ช่องที่อยู่หรือข้อมูลติดต่อที่ยังว่างให้กรอกตามจริง', 'consent-note'));
      selectedLabel = node('p', 'ยังไม่ได้เลือกช่อง'); fontSize = node('select'); fontSize.setAttribute('aria-label', 'ขนาดตัวอักษรในช่องที่เลือก');
      for (let size = 11; size <= 16; size += .25) { const o = node('option', String(size)); o.value = String(size); fontSize.append(o); } fontSize.value = '15'; fontSize.disabled = true;
      aside.append(selectedLabel, fontSize);
      fontSize.addEventListener('change', () => { const field = viewer?.selected; if (!field?.editable || field.type !== 'text') return; sizes[field.key] = Number(fontSize.value); remember(); viewer.refresh(); });
      const tools = node('div', undefined, 'consent-edit-tools');
      tools.append(button('เติมข้อมูลที่มี', async () => {
        try { const result = await api.request('/auto-fill'); if (!live() || !dialog.isOpen || busy || closeConfirm) return;
          applyAutoFill(result.data);
          remember(); viewer?.refresh(); guardianFeedback.textContent = 'เติมเฉพาะข้อมูลจริงในช่องว่างแล้ว กรุณากรอกข้อมูลเพิ่มเติมในช่องที่ยังว่าง'; showToast('เติมเฉพาะข้อมูลจริงและช่องว่างแล้ว กรุณาตรวจข้อมูล', 'success');
        } catch (e) { error(e, dialog.message); }
      }), button('เพิ่มข้อความ', () => { const field = data.template.fields.find(f => f.editable && f.type === 'text' && !values[f.key]); if (field) viewer?.focusField(field); }),
      button('แก้ข้อความ', () => { if (viewer?.selected) viewer.focusField(viewer.selected); }),
      button('ล้างช่องที่เลือก', () => { const f = viewer?.selected; if (!f?.editable) return; if (f.type === 'checkbox') { chooseGuardian(''); return; } values[f.key] = ''; manualGuardianEdit = true; remember(); viewer.refresh(); }),
      button('เลือกความสัมพันธ์', () => guardianInputs.get(values.relationship || 'father')?.focus()),
      button('ย้อนกลับ', () => { if (undo.length < 2) return; redo.push(undo.pop()); const next = JSON.parse(undo.at(-1)); Object.keys(values).forEach(k => delete values[k]); Object.assign(values, next[0]); Object.keys(sizes).forEach(k => delete sizes[k]); Object.assign(sizes, next[1]); operation = null; dialog.dirty = true; viewer?.refresh(); progress(); }),
      button('ทำซ้ำ', () => { if (!redo.length) return; const next = redo.pop(); undo.push(next); const state = JSON.parse(next); Object.keys(values).forEach(k => delete values[k]); Object.assign(values, state[0]); Object.keys(sizes).forEach(k => delete sizes[k]); Object.assign(sizes, state[1]); operation = null; dialog.dirty = true; viewer?.refresh(); progress(); }));
      dialog.body.insertBefore(tools, grid);
      await view(target, originalBlob, { editable: true, values, fontSizes: sizes, onChange: () => { manualGuardianEdit = true; remember(); }, onRelationshipChange: chooseGuardian,
        onSelect: field => { selectedLabel.textContent = field.label; fontSize.disabled = !field.editable || field.type !== 'text'; fontSize.value = String(sizes[field.key] || field.font_size || 15); } });
      if (!live() || !dialog.isOpen) return;
      dialog.message.textContent = data.latest?.status === 'signed' ? 'การแก้ไขจะบันทึกเป็นเอกสารฉบับใหม่ที่ต้องลงลายเซ็นอีกครั้ง ฉบับเดิมยังอยู่ในประวัติ' : 'ตรวจข้อมูลให้ครบก่อนบันทึก แล้วจึงลงลายเซ็น'; progress();
      const save = button('บันทึกเอกสาร', async () => {
        if (!live() || busy || !viewer) return;
        if (!values.relationship) { dialog.message.textContent = 'กรุณาเลือกผู้ปกครองที่ให้ความยินยอม'; guardianInputs.get('father')?.focus(); return; }
        if (values.relationship === 'other' && !String(values.relationship_other || '').trim()) { dialog.message.textContent = 'กรุณาระบุความสัมพันธ์ของผู้ปกครอง'; viewer.focusField(data.template.fields.find(field => field.key === 'relationship_other')); return; }
        const missing = data.template.fields.find(f => f.required && f.type === 'text' && !String(values[f.key] || '').trim());
        if (missing || !values.relationship) { dialog.message.textContent = missing ? `กรุณาระบุ${missing.label}` : 'กรุณาเลือกความสัมพันธ์'; if (missing) viewer.focusField(missing); return; }
        operation ||= { operation_id: win.crypto.randomUUID(), expected_revision: expected, template_version: data.template.version, template_sha256: data.template.sha256, fields: structuredClone(values), font_sizes: structuredClone(sizes) };
        busy = true; dialog.busy = true; save.disabled = true; guardianSection.inert = tools.inert = grid.inert = true;
        try { await api.request('/filled', { method: 'POST', body: operation }); if (!live()) return; dialog.dirty = false; dialog.busy = false; dialog.close(); showToast('บันทึกเอกสารแล้ว', 'success'); }
        catch (e) { error(e, dialog.message);
          if (e.status === 409 && !dialog.footer.querySelector('[data-rebase]')) { const rebase = button('ตรวจฉบับล่าสุดโดยเก็บร่าง', async () => {
            try {
            const result = await api.request(); if (!live()) return;
            closeConfirm = showConfirmModal({ title: 'ใช้ร่างนี้ต่อจากฉบับล่าสุด?', message: `ระบบมีฉบับที่ ${result.data.latest?.revision || 0} ร่างในหน้าจอยังอยู่ การบันทึกครั้งถัดไปจะสร้างฉบับใหม่จากร่างนี้`, parentModal: dialog.parent,
              onConfirm: () => { expected = result.data.latest?.revision || 0; operation = null; data = result.data; dialog.message.textContent = 'ร่างยังอยู่ กรุณาตรวจข้อมูลก่อนบันทึกอีกครั้ง'; }, onClose: () => { closeConfirm = null; } });
            } catch (failure) { error(failure, dialog.message); }
          }); rebase.dataset.rebase = 'true'; dialog.footer.append(rebase); }
        } finally { busy = false; dialog.busy = false; save.disabled = false; guardianSection.inert = tools.inert = grid.inert = false; if (!dialog.isOpen && live()) load(); controls(); }
      }, true); dialog.footer.append(save);
    } catch (e) { error(e, dialog.message); } finally { dialog.busy = false; }
  }
  async function signDocument(row) {
    if (!live() || busy || signatureDialog.isOpen) return;
    dialog.parent.suspend(); signatureDialog.open('ลงลายเซ็น', doc.activeElement, () => { signatureCleanup?.(); signatureCleanup = null; dialog.parent.resume(); if (live()) load(); });
    signatureDialog.busy = true;
    try {
      const { default: SignaturePad } = await import('./studentConsentSignature.js'); if (!live() || !signatureDialog.isOpen) return;
      const wrap = node('div', undefined, 'consent-signature'), canvas = node('canvas'), preview = node('img'); preview.alt = 'ภาพตัวอย่างลายเซ็น'; preview.hidden = true;
      canvas.setAttribute('aria-label', 'พื้นที่วาดลายเซ็นด้วยเมาส์ สัมผัส หรือปากกา');
      wrap.append(node('p', 'ผู้ปกครองต้องตรวจเอกสารและวาดลายเซ็นด้วยตนเอง การบันทึกผ่านบัญชีนักศึกษายังไม่ใช่การยืนยันตัวตนผู้ปกครอง และไม่ใช่ลายเซ็นดิจิทัลแบบใบรับรอง', 'consent-warning'), canvas, preview);
      const name = node('input'); name.value = row.fields?.guardian_name || ''; name.maxLength = 150; name.required = true;
      const label = node('label', 'ชื่อผู้ปกครองผู้ลงนาม'); label.append(name); wrap.append(label);
      const reviewed = node('input'); reviewed.type = 'checkbox'; const intent = node('input'); intent.type = 'checkbox';
      for (const [input, text] of [[reviewed, 'ข้าพเจ้าได้อ่านเอกสารฉบับนี้ครบถ้วนแล้ว'], [intent, 'ข้าพเจ้าเป็นผู้ปกครองผู้ลงนาม วาดลายเซ็นนี้ด้วยตนเอง และตั้งใจลงนามรับทราบข้อความในเอกสาร']]) { const l = node('label', text); l.prepend(input); wrap.append(l); }
      signatureDialog.body.append(wrap);
      const ratio = Math.min(win.devicePixelRatio || 1, 2), width = Math.min(700, Math.max(260, canvas.getBoundingClientRect().width));
      canvas.style.width = width + 'px'; canvas.style.maxWidth = '100%';
      canvas.width = Math.round(width * ratio); canvas.height = Math.round(180 * ratio); canvas.getContext('2d').scale(ratio, ratio);
      const pad = new SignaturePad(canvas, { penColor: '#11294a', minWidth: 1, maxWidth: 2.5 }); let operation, signatureData;
      let logicalWidth = width;
      const resizePad = new ResizeObserver(() => {
        const nextWidth = Math.min(700, Math.max(260, wrap.clientWidth)); if (Math.abs(nextWidth - logicalWidth) < 1) return;
        const strokes = pad.toData(); for (const stroke of strokes) for (const point of stroke.points) point.x *= nextWidth / logicalWidth;
        logicalWidth = nextWidth; canvas.style.width = nextWidth + 'px'; canvas.width = Math.round(nextWidth * ratio); canvas.height = Math.round(180 * ratio); canvas.getContext('2d').scale(ratio, ratio);
        pad.clear(); pad.fromData(strokes); if (!pad.isEmpty()) { signatureData = pad.toDataURL('image/png'); preview.src = signatureData; operation = null; }
      }); resizePad.observe(wrap);
      const changed = () => { operation = null; signatureDialog.dirty = true; };
      pad.addEventListener('endStroke', () => { changed(); preview.src = pad.toDataURL('image/png'); preview.hidden = false; signatureData = preview.src; });
      for (const input of [name, reviewed, intent]) input.addEventListener('input', changed);
      signatureCleanup = () => { resizePad.disconnect(); pad.off(); preview.removeAttribute('src'); canvas.width = canvas.height = 0; };
      signatureDialog.footer.append(button('ล้าง / วาดใหม่', () => { pad.clear(); preview.removeAttribute('src'); preview.hidden = true; signatureData = null; changed(); }));
      const save = button('ยืนยันบันทึกลายเซ็น (ยังไม่ยืนยันตัวตน)', async () => {
        if (!live() || busy || pad.isEmpty() || !signatureData || !reviewed.checked || !intent.checked || !name.value.trim()) { signatureDialog.message.textContent = 'กรุณาวาดลายเซ็น ระบุชื่อ อ่านเอกสาร และยืนยันเจตนาให้ครบ'; return; }
        operation ||= { operation_id: win.crypto.randomUUID(), expected_revision: row.revision, file_sha256: row.file_sha256,
          signature_png: signatureData, signer_name: name.value.trim(), confirmed_intent: true, reviewed_document: true, declaration_version: 'guardian-intent-v1' };
        busy = true; signatureDialog.busy = true; wrap.inert = true; save.disabled = true;
        try { await api.request(`/documents/${row.id}/sign`, { method: 'POST', body: operation }); if (!live()) return; signatureDialog.dirty = false; signatureDialog.busy = false; signatureDialog.close(); dialog.close(); showToast('บันทึกเอกสารพร้อมลายเซ็นแล้ว · ยังไม่ยืนยันตัวตนผู้ปกครอง', 'success'); }
        catch (e) { error(e, signatureDialog.message); }
        finally { busy = false; signatureDialog.busy = false; save.disabled = false; wrap.inert = false; if (!dialog.isOpen && live()) load(); controls(); }
      }, true); signatureDialog.footer.append(save);
    } catch { error(Error('เครื่องมือลงลายเซ็นยังไม่พร้อม กรุณาติดต่อผู้ดูแลแล้วเปิดเอกสารอีกครั้ง'), signatureDialog.message); } finally { signatureDialog.busy = false; }
  }
  const beforeUnload = e => { if (live() && (dialog.dirty || signatureDialog.dirty || busy)) { e.preventDefault(); e.returnValue = ''; } };
  const session = () => { if (api.getToken() !== token) dispose(); };
  win.addEventListener('beforeunload', beforeUnload); win.addEventListener('storage', session);
  function dispose() { if (disposed) return; disposed = true; ++serial; closeConfirm?.(); signatureDialog.dispose(); dialog.dispose(); signatureCleanup?.(); viewer?.dispose(); win.removeEventListener('beforeunload', beforeUnload); win.removeEventListener('storage', session); root.replaceChildren(); }
  draw(); load();
  return { load, dispose, hasChanges: () => dialog.dirty || signatureDialog.dirty || busy, isBusy: () => busy,
    canLeave: () => !dialog.isOpen && !signatureDialog.isOpen && !busy && !closeConfirm };
}

// Existing Staff request search has no roster of students without a request.
// Keep this bounded document lookup inside that workspace, with no new menu.
export function mountStaffConsentSearch({ root, isLive = () => true }) {
  root.classList.add('staff-student-documents');
  const doc = root.ownerDocument, ui = workspaceUi(doc), { node, button } = ui, api = consentApi('staff'), token = api.getToken(), dialog = ui.modal(root);
  let disposed = false, busy = false, page = 1, total = 0, child, serial = 0;
  const live = () => !disposed && !!token && api.getToken() === token && isLive() && root.isConnected;
  const form = node('form', undefined, 'catalog-toolbar'), query = ui.field(form, 'search', 'ค้นหารหัส / ชื่อนักศึกษาเพื่อดูเอกสาร (รวมผู้ที่ยังไม่ยื่นคำร้อง)'), rows = node('div'), pager = node('div'), message = node('p');
  query.maxLength = 100; query.minLength = 2; query.required = true; message.setAttribute('role', 'status');
  const submit = node('button', 'ค้นหาเอกสารนักศึกษา', 'teacher-button teacher-button--primary'); submit.type = 'submit'; form.append(submit); message.textContent = 'ค้นหาด้วยชื่อหรือรหัสนักศึกษาอย่างน้อย 2 ตัวอักษร รวมผู้ที่ยังไม่ยื่นคำร้อง'; root.append(node('h2', 'เอกสารประกอบสหกิจศึกษาของนักศึกษา'), form, message, rows, pager);
  async function search() {
    if (!live() || busy || dialog.isOpen || !form.reportValidity()) return; busy = true; root.setAttribute('aria-busy', 'true'); message.setAttribute('role', 'status'); submit.disabled = true; query.disabled = true; const ticket = ++serial; message.textContent = 'กำลังค้นหานักศึกษา...'; rows.replaceChildren(); pager.replaceChildren();
    try {
      const result = await api.request('?' + new URLSearchParams({ search: query.value.trim(), page })); if (!live() || ticket !== serial) return;
      total = result.data.total; message.textContent = `${total} นักศึกษาที่ตรงตัวกรอง`;
      ui.table(rows, ['รหัสนักศึกษา', 'ชื่อ-นามสกุล', 'สาขา', 'เอกสาร'], result.data.students.map(s => [s.student_id, `${s.first_name} ${s.last_name}`, s.major, button('ดูเอกสาร (อ่านอย่างเดียว)', e => open(s, e.currentTarget))]), 'ผลค้นหาเอกสารนักศึกษา');
      if (!total) rows.append(node('p', 'ไม่พบนักศึกษาตามเงื่อนไข'));
      const prev = button('ก่อนหน้า', () => { page--; search(); }), next = button('ถัดไป', () => { page++; search(); }); prev.disabled = page <= 1; next.disabled = page * 20 >= total; pager.append(prev, node('span', ` หน้า ${page} `), next);
    } catch (e) { if (live()) { message.setAttribute('role', 'alert'); message.textContent = e.message || 'ค้นหาไม่สำเร็จ กรุณาลองใหม่'; } }
    finally { busy = false; root.setAttribute('aria-busy', 'false'); submit.disabled = query.disabled = !live(); }
  }
  function open(s, opener) {
    if (!live() || busy) return; dialog.open(`${s.student_id} · ${s.first_name} ${s.last_name}`, opener, () => { child?.dispose(); child = null; });
    const target = node('section'); dialog.body.append(target);
    child = mountConsentDocuments({ root: target, role: 'staff', studentId: s.id, isLive: () => live() && dialog.isOpen, parentModal: dialog.parent }); child.load();
  }
  form.addEventListener('submit', e => { e.preventDefault(); page = 1; search(); });
  return { load: search, canLeave: () => !busy && !dialog.isOpen && (!child || child.canLeave()), dispose() { if (disposed) return; disposed = true; ++serial; child?.dispose(); dialog.dispose(); root.replaceChildren(); } };
}
