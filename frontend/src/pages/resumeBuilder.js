import { resumeBuilderApi as api } from '../api/resumeBuilder.api.js';
import { getStudentProfileImage, getStudentResume } from '../api/studentProfile.api.js';
import { workspaceUi } from './coopWorkspaceUi.js';
import { showConfirmModal, showToast } from '../ui/feedback.js';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import '../styles/resume_builder.css';
GlobalWorkerOptions.workerSrc ||= workerUrl;

const clone = value => JSON.parse(JSON.stringify(value));
const emptyData = () => ({ personal: {}, contact: {}, about: {}, education: [], current_gpa: '', experience: [], technical_skills: [], language_skills: [], related_skills: [], training: [] });
const labels = {
  personal: ['ข้อมูลส่วนตัว', { first_name: 'ชื่อภาษาไทย', last_name: 'นามสกุลภาษาไทย', english_first_name: 'ชื่อภาษาอังกฤษ', english_last_name: 'นามสกุลภาษาอังกฤษ', job_title: 'ตำแหน่งงานที่สนใจ' }],
  contact: ['ข้อมูลติดต่อ', { phone: 'เบอร์โทรศัพท์', email: 'อีเมล', address: 'ที่อยู่', github_url: 'GitHub URL (HTTPS)', portfolio_url: 'Portfolio URL (HTTPS)' }],
  about: ['เกี่ยวกับฉัน', { introduction: 'ข้อความแนะนำตัว', goals: 'ความสนใจและเป้าหมายในการทำงาน' }],
  education: ['การศึกษา', { institution_name: 'สถานศึกษา', education_level: 'ระดับการศึกษา', qualification: 'วุฒิการศึกษา', major: 'สาขาวิชา', gpa: 'GPA (ถ้ามี)', start_year: 'ปีเริ่มศึกษา', graduation_year: 'ปีจบการศึกษา', education_status: 'สถานะการศึกษา' }],
  experience: ['ประสบการณ์ทำงาน', { job_title: 'ชื่อตำแหน่งงาน', company_name: 'สถานประกอบการ', start_month: 'เดือน/ปีเริ่มต้น', end_month: 'เดือน/ปีสิ้นสุด', responsibilities: 'หน้าที่รับผิดชอบ' }],
  training: ['การฝึกอบรม', { course_name: 'หลักสูตร', institution: 'สถาบัน', qualification: 'วุฒิ/ใบรับรอง', period_text: 'ช่วงเวลา' }],
};
export function mountResumeBuilder({ root, getToken, onUnauthorized }) {
  const ui = workspaceUi(document), { node } = ui;
  let current = null, persisted = false, dirty = false, busy = false, sequence = 0, session = null, page = 1, query = '';
  let previewSequence = 0, previewAbort = null, previewTimer = null, pdf = null, renderTask = null, pdfPage = 1, zoom = 1, renderSequence = 0;
  let pendingPhoto = null, photoUrl = null, photoKey = null, photoSequence = 0, photoImage, photoPlaceholder, photoStatus;
  let profileState = 'idle', profileNote = '', sourceContext = '', previewEmpty, previewHeading, modeEditor, modePreview, previousPage, nextPage;
  let toolbarObserver = null, resizeObserver = null, resizeTimer = null, inputId = 0;
  let form, message, list, editor, previewRoot, previewStatus, previewCanvas, previewText, badge, savedStatus, modal = null, pdfBlob = null, confirmation = null;
  const icon = name => { const i = node('i', '', `fa-solid fa-${name}`); i.setAttribute('aria-hidden', 'true'); return i; };
  const btn = (text, action, primary = false, glyph) => { const b = node('button', undefined, primary ? 'btn-primary' : 'btn-secondary'); b.type = 'button'; if (glyph) b.append(icon(glyph)); b.append(node('span', text)); b.addEventListener('click', action); return b; };
  const live = (ticket, token) => ticket === sequence && token === getToken();
  function notify(text = '', error = false) { if (!message) return; message.textContent = text; message.className = `message ${error ? 'error' : 'info'}`; }
  function payload() { return { id: current.id, resume_name: current.resume_name, language: current.language, resume_data: current.resume_data, ...(persisted ? { version: current.version } : {}) }; }
  function controls() {
    root.setAttribute('aria-busy', String(busy));
    root.querySelectorAll('button,input,textarea,select').forEach(control => { control.disabled = busy || control.dataset.pageDisabled === 'true' || (control.dataset.requiresPdf === 'true' && !pdf); });
    if (savedStatus && current) savedStatus.textContent = dirty ? 'มีการแก้ไขที่ยังไม่บันทึก · เก็บร่างขณะสลับเมนู' : persisted ? `บันทึกแล้ว · Draft v${current.version}` : 'ร่างใหม่ · ยังไม่บันทึก';
    savedStatus?.classList.toggle('rb-unsaved', dirty);
    if (badge && current) {
      const sections = ['personal', 'contact', 'about', 'education', 'experience', 'technical_skills', 'language_skills', 'related_skills', 'training'];
      const filled = sections.filter(key => { const value = current.resume_data[key]; return (key === 'education' && current.resume_data.current_gpa) || (Array.isArray(value) ? value.some(item => typeof item === 'string' ? item.trim() : Object.values(item).some(Boolean)) : Object.values(value || {}).some(Boolean)); }).length;
      badge.textContent = `มีข้อมูล ${filled}/${sections.length} ส่วน · ${current.is_matching ? `Active Matching Snapshot: revision ${current.selected_version}${dirty || current.selected_version !== current.version ? ' · Draft มีการแก้ไขภายหลัง' : ''}` : 'Draft นี้ยังไม่ได้เลือกใช้ Matching'}`;
    }
    for (const status of root.querySelectorAll('[data-section-status]')) {
      const key = status.dataset.sectionStatus, value = key === 'skills' ? [...current.resume_data.technical_skills, ...current.resume_data.language_skills, ...current.resume_data.related_skills] : current.resume_data[key];
      const values = Array.isArray(value) ? value.flatMap(item => typeof item === 'string' ? [item] : Object.values(item)) : Object.values(value || {});
      if (key === 'education') values.push(current.resume_data.current_gpa);
      const filled = values.filter(value => String(value || '').trim()).length;
      status.textContent = filled ? `มีข้อมูล ${filled} รายการ` : 'ยังไม่มีข้อมูล';
    }
    if (previousPage) previousPage.dataset.pageDisabled = String(!pdf || pdfPage <= 1);
    if (nextPage) nextPage.dataset.pageDisabled = String(!pdf || pdfPage >= pdf.numPages);
    for (const control of [previousPage, nextPage]) if (control) control.disabled = busy || control.dataset.pageDisabled === 'true';
  }
  function changed() { dirty = true; clearPreview(); if (previewEmpty) showPreviewState('waiting', 'กำลังเตรียม Preview ล่าสุด…'); controls(); schedulePreview(); }
  function errors(error) {
    if (error.status === 401) { reset(); onUnauthorized(); return; }
    const text = error.data?.message || 'ทำรายการไม่สำเร็จ กรุณาลองใหม่';
    notify(error.status === 409 ? `${text} · ร่างบนหน้าจอยังอยู่ กดโหลดฉบับล่าสุดเพื่อแก้ conflict` : text, true);
    const field = text.split(':')[0];
    for (const input of form?.querySelectorAll('[data-field]') || []) if (input.dataset.field === field) {
      input.setAttribute('aria-invalid', 'true'); input.parentElement.querySelector('.rb-field-error').textContent = text; input.focus(); break;
    }
    if (error.status === 409 && current && persisted) {
      const reload = btn('โหลดฉบับล่าสุด (เก็บร่างที่แก้ไว้)', () => run(async valid => {
        const local = clone(current), result = await api.get(current.id); if (!valid() || current?.id !== local.id) return;
        current = { ...result.resume, resume_data: local.resume_data, resume_name: local.resume_name, language: local.language }; dirty = true; renderEditor(); notify('โหลด version ล่าสุดแล้ว ร่างที่แก้ไว้ยังอยู่ กรุณาตรวจข้อมูลแล้วบันทึกอีกครั้ง');
      })); message.append(document.createTextNode(' '), reload);
    }
  }
  async function run(action) {
    if (busy || !getToken()) return;
    const ticket = ++sequence, token = getToken(); busy = true; controls();
    try { return await action(() => live(ticket, token)); }
    catch (error) { if (live(ticket, token)) errors(error); }
    finally { if (live(ticket, token)) { busy = false; controls(); } }
  }
  function base() {
    disconnectLayout();
    root.replaceChildren(); savedStatus = badge = form = null;
    const toolbar = node('div', undefined, 'rb-dashboard-toolbar');
    const search = node('input'); search.type = 'search'; search.value = query; search.placeholder = 'ค้นหาชื่อ Resume'; search.setAttribute('aria-label', 'ค้นหาชื่อ Resume'); search.maxLength = 120;
    const searchForm = node('form'); const submit = btn('ค้นหา', () => {}); submit.type = 'submit';
    searchForm.append(search, submit); searchForm.addEventListener('submit', event => { event.preventDefault(); query = search.value.trim(); page = 1; load(); });
    toolbar.append(searchForm, btn('รีเฟรช', load), btn('สร้าง Resume', () => openNew(), true));
    message = node('p', '', 'message'); message.setAttribute('role', 'status'); message.setAttribute('aria-live', 'polite');
    list = node('div', undefined, 'rb-list'); editor = node('div', undefined, 'rb-editor'); editor.hidden = true; root.append(toolbar, message, list, editor);
  }
  async function load({ create = false } = {}) {
    if (session !== getToken()) { reset(); session = getToken(); }
    if (current && (!create || dirty)) { controls(); if (create) showToast('เปิดร่างที่ยังไม่บันทึกไว้แล้ว กรุณาบันทึกหรือกลับรายการก่อนสร้าง Resume ใหม่', 'info'); return; }
    base();
    if (create) { openNew(); return; }
    return run(async isCurrent => {
      notify('กำลังโหลด Resume…'); const result = await api.list({ page, limit: 12, q: query }); if (!isCurrent()) return;
      notify(); list.replaceChildren();
      if (!result.items.length) {
        const state = node('div', undefined, 'rb-empty'); state.append(node('i', '', 'fa-regular fa-file-lines'), node('h3', 'ยังไม่มี Resume ตามรายการนี้'), node('p', 'สร้างร่างใหม่หรือนำเข้าข้อมูลจริงจาก Profile แล้วแก้ไขเฉพาะ Resume')); list.append(state);
      }
      for (const resume of result.items) {
        const duplicateId=crypto.randomUUID();
        const card = node('article', undefined, 'rb-list-card'), thumb = node('div', undefined, 'rb-template-thumb'); thumb.setAttribute('aria-hidden', 'true');
        thumb.append(node('i', '', 'fa-regular fa-file-lines'), node('span', 'Classic · A4'));
        const info = node('div'); info.append(node('h3', resume.resume_name), node('p', resume.resume_data.personal?.job_title || 'ยังไม่ระบุตำแหน่งที่สนใจ'), node('small', `แก้ไข ${new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(resume.updated_at))}`), node('p', `Draft v${resume.version}${resume.is_matching ? ` · ใช้ Matching revision ${resume.selected_version}` : ''}`, 'rb-state'));
        const actions = node('div', undefined, 'rb-card-actions');
        actions.append(btn('แก้ไข', () => openSaved(resume.id)), btn('Preview', () => openSaved(resume.id, true)), btn('ดาวน์โหลด', () => download(resume)), btn('สำเนา', () => run(async valid => { await api.duplicate(resume,duplicateId); if (valid()) { showToast('สร้างสำเนา Resume แล้ว','success'); busy = false; await load(); } })), btn('ใช้ Matching', () => choose(resume), true), btn('ลบ', () => confirmDelete(resume)));
        card.append(thumb, info, actions); list.append(card);
      }
      const pagination = node('div', undefined, 'rb-pagination');
      const previous = btn('ก่อนหน้า', () => { --page; load(); }), next = btn('ถัดไป', () => { ++page; load(); });
      previous.disabled = page <= 1; next.disabled = page >= result.pagination.totalPages;
      previous.dataset.pageDisabled = String(previous.disabled); next.dataset.pageDisabled = String(next.disabled);
      pagination.append(previous, node('span', `หน้า ${page} · ${result.pagination.totalItems} Resume`), next); list.append(pagination);
    });
  }
  function openNew() {
    if (dirty || busy) return;
    clearPhoto(); profileState = 'loading'; profileNote = ''; sourceContext = ''; pdfPage = 1; zoom = 1;
    current = { id: crypto.randomUUID(), resume_name: '', language: 'th', resume_data: emptyData(), version: 1, is_matching: false };
    persisted = false; dirty = true; renderEditor();
    return run(async valid => {
      try {
        const data = await api.autofill(); if (!valid()) return;
        current.resume_data = { ...emptyData(), ...clone(data.resume_data) };
        current.resume_data.training = clone(data.training || []);
        addRelatedSkills(data.related_skills);
        sourceContext = profileContext(data); profileState = 'success'; profileNote = 'นำเข้าข้อมูลจริงจาก Profile แล้ว · แก้ไขได้เฉพาะร่างนี้';
        if (data.profile_photo_available) {
          try { const file = await profilePhoto(); if (!valid()) return; stagePhoto(file); }
          catch (error) { if (!valid()) return; if (error.status === 401) throw error; profileNote += ' · โหลดรูปไม่สำเร็จ ใช้ปุ่มรูป Profile เพื่อลองใหม่'; }
        }
      } catch (error) {
        if (!valid()) return;
        if (error.status === 401) throw error;
        profileState = 'error'; profileNote = error.data?.message || 'นำเข้า Profile ไม่สำเร็จ กรอกเองหรือนำเข้าอีกครั้งได้';
      }
      if (!valid()) return; renderEditor();
    });
  }
  async function openSaved(id, showPreview = false) {
    return run(async valid => { const result = await api.get(id); if (!valid()) return; clearPhoto(); profileState = 'idle'; profileNote = ''; sourceContext = ''; current = result.resume; persisted = true; dirty = false; pdfPage = 1; renderEditor(); if (showPreview) setMode(true); });
  }
  function inputField(parent, key, value, setter, full = false, required = false) {
    const label = node('label', labels[key]?.[0] || ''), input = node(['introduction', 'goals', 'responsibilities', 'address'].includes(key) ? 'textarea' : 'input');
    label.textContent = value.label; if (required) label.append(node('span', ' *', 'rb-required'));
    input.dataset.field = key; input.value = value.value ?? ''; input.id = `rb-field-${++inputId}`; label.htmlFor = input.id;
    if (input.tagName === 'INPUT') input.type = key === 'email' ? 'email' : key === 'phone' ? 'tel' : ['gpa', 'current_gpa'].includes(key) ? 'number' : key.endsWith('_url') ? 'url' : key.endsWith('_month') ? 'month' : 'text';
    if (['gpa', 'current_gpa'].includes(key)) { input.min = '0'; input.max = '4'; input.step = '.01'; }
    input.maxLength = ['introduction', 'responsibilities'].includes(key) ? 5000 : key === 'goals' ? 3000 : key === 'address' ? 1500 : key === 'resume_name' ? 120 : key.endsWith('_url') ? 500 : key.endsWith('_year') ? 4 : 255;
    if (['first_name', 'last_name', 'english_first_name', 'english_last_name'].includes(key)) input.maxLength = 100;
    if (key === 'phone') input.maxLength = 32;
    if (required) input.required = true;
    const error = node('small', '', 'rb-field-error'); error.id = `${input.id}-error`; input.setAttribute('aria-describedby', error.id); input.addEventListener('input', () => { error.textContent = ''; input.removeAttribute('aria-invalid'); setter(input.value); changed(); });
    input.addEventListener('invalid', () => { error.textContent = input.validationMessage; input.setAttribute('aria-invalid','true'); });
    if (full || input.tagName === 'TEXTAREA') label.classList.add('rb-full'); label.append(input, error); parent.append(label); return input;
  }
  function renderEditor() {
    clearPreview();
    disconnectLayout();
    current.resume_data = { ...emptyData(), ...current.resume_data };
    if (!editor) base(); list.hidden = true; root.querySelector('.rb-dashboard-toolbar').hidden = true; editor.hidden = false; editor.replaceChildren();
    const bar = node('div', undefined, 'rb-editor-toolbar');
    savedStatus = node('span', '', 'rb-save-state'); badge = node('p', '', 'rb-completeness');
    const draftActions = node('div', undefined, 'rb-action-group'), outputActions = node('div', undefined, 'rb-action-group');
    draftActions.append(btn('บันทึกร่าง', save, true, 'floppy-disk'));
    outputActions.append(btn('Preview PDF', () => { setMode(true); previewNow(); }, false, 'eye'), btn('ดาวน์โหลด PDF', downloadCurrent, false, 'file-arrow-down'));
    bar.append(draftActions, outputActions, btn('ใช้ Resume สำหรับ Matching', async () => { const row = await save(); if (row) choose(row); }, false, 'circle-check'), savedStatus);
    const navigation = node('nav', undefined, 'rb-breadcrumb'); navigation.setAttribute('aria-label', 'ตำแหน่งใน Resume Builder');
    navigation.append(btn('Resume ที่บันทึกไว้', back, false, 'arrow-left'), node('span', persisted ? 'แก้ไขร่าง' : 'ร่างใหม่'));
    const modes = node('div', undefined, 'rb-mobile-tabs'); modes.setAttribute('role', 'group'); modes.setAttribute('aria-label', 'สลับพื้นที่ Resume');
    modeEditor = btn('Editor', () => setMode(false), false, 'pen-to-square'); modePreview = btn('Preview', () => { setMode(true); if (!pdf) schedulePreview(); }, false, 'file-pdf'); modes.append(modeEditor, modePreview);
    const panes = node('div', undefined, 'rb-panes'); form = node('form', undefined, 'rb-form'); form.addEventListener('submit', event => { event.preventDefault(); save(); });
    const basics = node('div', undefined, 'rb-fields');
    inputField(basics, 'resume_name', { label: 'ชื่อ Resume', value: current.resume_name }, value => current.resume_name = value, true, true);
    const languageLabel = node('label', 'ภาษาหลัก'), language = node('select'); for (const [value, text] of [['th', 'ไทย'], ['en', 'English']]) { const option = node('option', text); option.value = value; language.append(option); } language.value = current.language; language.addEventListener('change', () => { current.language = language.value; changed(); }); languageLabel.append(language); basics.append(languageLabel);
    const profile = node('div', undefined, `rb-profile-source rb-profile-${profileState}`); profile.setAttribute('role', 'status');
    profile.append(icon(profileState === 'loading' ? 'spinner' : profileState === 'error' ? 'circle-exclamation' : 'address-card'), node('span', profileState === 'loading' ? 'กำลังนำเข้าข้อมูล Profile…' : profileNote || 'นำเข้าเพิ่มเติมได้ · ไม่เปลี่ยน Profile ต้นฉบับ'));
    if (sourceContext) profile.append(node('small', sourceContext));
    const autofillButton = btn('นำเข้าข้อมูลจาก Profile', importProfile, false, 'file-import'); basics.append(autofillButton); form.append(basics, profile, badge);
    for (const key of ['personal', 'contact', 'about', 'education', 'experience']) {
      const [title, fields] = labels[key], section = makeSection(key, title, { personal: 'user', contact: 'address-book', about: 'align-left', education: 'graduation-cap', experience: 'briefcase' }[key]); section.open = ['personal', 'contact'].includes(key);
      const content = node('div', undefined, 'rb-section-body'); section.append(content); form.append(section);
      if (Array.isArray(current.resume_data[key])) {
        if (key === 'education') {
          const summary = node('div', undefined, 'rb-fields'); inputField(summary, 'current_gpa', { label: 'GPA ปัจจุบัน (ถ้ามี)', value: current.resume_data.current_gpa }, value => current.resume_data.current_gpa = value);
          content.append(summary, node('p', 'GPA ปัจจุบันแยกจาก GPA ของแต่ละประวัติการศึกษา ไม่เติมแทนกัน'));
        }
        const rows = node('div', undefined, 'rb-rows'); content.append(rows); renderRows(rows, key, fields);
      }
      else {
        const grid = node('div', undefined, 'rb-fields');
        for (const [field, label] of Object.entries(fields)) inputField(grid, field, { label, value: current.resume_data[key][field] }, value => current.resume_data[key][field] = value);
        content.append(grid);
        if (key === 'personal') renderPhotoCard(content);
      }
    }
    const skills = makeSection('skills', 'ทักษะ', 'tags'); skills.open = true; const skillBody = node('div', undefined, 'rb-section-body');
    for (const [key, title] of [['technical_skills', 'Technical Skills'], ['language_skills', 'Language Skills'], ['related_skills', 'Related Skills']]) {
      const area = node('div', undefined, 'rb-tags-area'); area.append(node('h4', title)); renderTags(area, key); skillBody.append(area);
    }
    skills.append(skillBody); form.append(skills);
    const training = makeSection('training', labels.training[0], 'certificate'); const trainingBody = node('div', undefined, 'rb-section-body'); renderRows(trainingBody, 'training', labels.training[1]); training.append(trainingBody); form.append(training);
    const preview = node('section', undefined, 'rb-preview'); preview.setAttribute('aria-label', 'Live A4 PDF Preview');
    const tools = node('div', undefined, 'rb-preview-toolbar'); previewStatus = node('span', 'Live PDF Preview'); previewStatus.setAttribute('role', 'status'); previewStatus.setAttribute('aria-live', 'polite');
    const zoomOut = btn('ย่อ', () => { zoom = Math.max(.5, zoom - .1); drawPage(); }, false, 'minus'), zoomIn = btn('ขยาย', () => { zoom = Math.min(1.8, zoom + .1); drawPage(); }, false, 'plus');
    zoomOut.dataset.requiresPdf = zoomIn.dataset.requiresPdf = 'true';
    previousPage = btn('ก่อนหน้า', () => { if (pdfPage > 1) { --pdfPage; drawPage(); } }, false, 'chevron-left'); nextPage = btn('ถัดไป', () => { if (pdf && pdfPage < pdf.numPages) { ++pdfPage; drawPage(); } }, false, 'chevron-right');
    tools.append(zoomOut, zoomIn, previousPage, nextPage, previewStatus);
    previewRoot = node('div', undefined, 'rb-preview-scroll'); previewCanvas = node('canvas'); previewCanvas.setAttribute('role', 'img');
    previewEmpty = node('div', undefined, 'rb-a4-empty'); previewHeading = node('h3'); previewEmpty.append(icon('file-lines'), previewHeading, node('p', 'Classic v1 · A4 · ข้อมูลที่ไม่มียังคงเว้นว่าง')); previewRoot.append(previewEmpty, previewCanvas);
    const accessible = node('details', undefined, 'rb-preview-text'); previewText = node('p'); accessible.append(node('summary', 'อ่านข้อความ PDF ในหน้านี้'), previewText); preview.append(tools, previewRoot, accessible);
    panes.append(form, preview); editor.append(navigation, bar, modes, panes); setMode(editor.classList.contains('rb-mobile-preview')); controls(); showPreviewState('empty', 'เพิ่มข้อมูลเพื่อเริ่ม Preview'); schedulePreview();
    // The toolbar can wrap at any text size; keep the sticky preview below its actual height.
    const header = document.querySelector('.navbar');
    toolbarObserver = new ResizeObserver(() => {
      if (!editor?.isConnected || !bar.isConnected) return;
      editor.style.setProperty('--rb-toolbar-height', `${bar.getBoundingClientRect().height}px`);
      editor.style.setProperty('--rb-sticky-top', `${(header?.getBoundingClientRect().height || 0) + 12}px`);
    }); toolbarObserver.observe(bar); if (header) toolbarObserver.observe(header);
    resizeObserver = new ResizeObserver(() => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (pdf) drawPage(); }, 120); }); resizeObserver.observe(previewRoot);
  }
  function disconnectLayout() { toolbarObserver?.disconnect(); resizeObserver?.disconnect(); clearTimeout(resizeTimer); }
  function setMode(preview) {
    editor.classList.toggle('rb-mobile-preview', preview);
    modeEditor?.setAttribute('aria-pressed', String(!preview)); modePreview?.setAttribute('aria-pressed', String(preview));
    if (preview && pdf) requestAnimationFrame(drawPage);
  }
  function makeSection(key, title, glyph) {
    const section = node('details', undefined, 'rb-section'), summary = node('summary'), status = node('span', '', 'rb-section-status'); status.dataset.sectionStatus = key;
    summary.append(icon(glyph), node('span', title), status, icon('chevron-down')); section.append(summary); return section;
  }
  function renderRows(area, key, fields) {
    area.replaceChildren();
    if (!current.resume_data[key].length) area.append(node('p', 'ยังไม่มีรายการ · เพิ่มเฉพาะข้อมูลที่มีจริง', 'rb-row-empty'));
    current.resume_data[key].forEach((row, index) => {
      const card = node('div', undefined, 'rb-entry'), grid = node('div', undefined, 'rb-fields');
      for (const [field, title] of Object.entries(fields)) {
        if (field === 'education_status') {
          const label = node('label', title), select = node('select'); for (const [value, text] of [['', 'ยังไม่ระบุ'], ['studying', 'กำลังศึกษา'], ['graduated', 'สำเร็จการศึกษา']]) { const option = node('option', text); option.value = value; select.append(option); }
          select.value = row[field] || ''; select.addEventListener('change', () => { current.resume_data[key][index][field] = select.value; changed(); }); label.append(select); grid.append(label);
        } else inputField(grid, field, { label: title, value: row[field] }, value => current.resume_data[key][index][field] = value);
      }
      card.append(node('h4', `${labels[key][0]} ${index + 1}`), grid, btn('ลบรายการนี้', () => { current.resume_data[key].splice(index, 1); renderRows(area, key, fields); changed(); area.querySelector('button')?.focus(); }, false, 'trash-can')); area.append(card);
    });
    area.append(btn('เพิ่มรายการ', () => { current.resume_data[key].push(Object.fromEntries(Object.keys(fields).map(field => [field, '']))); renderRows(area, key, fields); changed(); area.querySelector('.rb-entry:last-of-type input')?.focus(); }, false, 'plus'));
  }
  function renderTags(area, key) {
    const list = node('div', undefined, 'rb-tags');
    current.resume_data[key].forEach((text, index) => {
      const tag = node('div', undefined, 'rb-tag'), input = node('input'); input.value = text; input.maxLength = key === 'related_skills' ? 5000 : 255; input.setAttribute('aria-label', `แก้ไขทักษะ ${index + 1}`);
      input.addEventListener('input', () => { current.resume_data[key][index] = input.value; changed(); });
      const move = direction => { const target = index + direction; if (target < 0 || target >= current.resume_data[key].length) return; [current.resume_data[key][target], current.resume_data[key][index]] = [current.resume_data[key][index], current.resume_data[key][target]]; refresh(); changed(); area.querySelectorAll('.rb-tag input')[target]?.focus(); };
      const up = btn('', () => move(-1), false, 'arrow-up'), down = btn('', () => move(1), false, 'arrow-down'), remove = btn('', () => { current.resume_data[key].splice(index, 1); refresh(); changed(); area.querySelector('.rb-tag-add input')?.focus(); }, false, 'xmark');
      for (const [button, title] of [[up, 'เลื่อนทักษะขึ้น'], [down, 'เลื่อนทักษะลง'], [remove, 'ลบทักษะ']]) button.setAttribute('aria-label', `${title} ${index + 1}`);
      up.dataset.pageDisabled = String(index === 0); down.dataset.pageDisabled = String(index === current.resume_data[key].length - 1);
      tag.append(input, up, down, remove); list.append(tag);
    });
    const entered = node('input'); entered.maxLength = key === 'related_skills' ? 5000 : 255; entered.placeholder = 'เพิ่มทักษะ แล้วกด Enter'; entered.setAttribute('aria-label', `เพิ่ม ${key === 'technical_skills' ? 'Technical' : key === 'language_skills' ? 'Language' : 'Related'} Skill`);
    const add = () => { const value = entered.value.trim(); if (!value || current.resume_data[key].includes(value)) return; current.resume_data[key].push(value); refresh(); changed(); area.querySelector('.rb-tag-add input')?.focus(); };
    entered.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); add(); } });
    const controls = node('div', undefined, 'rb-tag-add'); controls.append(entered, btn('เพิ่ม', add, false, 'plus')); area.append(list, controls);
    function refresh() { area.querySelector('.rb-tags')?.remove(); area.querySelector('.rb-tag-add')?.remove(); renderTags(area, key); }
  }
  async function save() {
    if (!current || busy) return null;
    if (form && !form.reportValidity()) return null;
    if (!current.resume_name.trim()) { errors({ data: { message: 'resume_name: กรุณาระบุชื่อ Resume' } }); return null; }
    if (persisted && !dirty && !pendingPhoto) return current;
    return run(async valid => {
      const result = persisted ? await api.save(current.id, payload()) : await api.create(payload()); if (!valid()) return null;
      current = result.resume; persisted = true; dirty = Boolean(pendingPhoto);
      let cleanupPending = result.photo_cleanup === 'pending';
      if (pendingPhoto) {
        const savedPhoto = await api.photo(current, pendingPhoto); if (!valid()) return null;
        current = savedPhoto.resume; pendingPhoto = null; cleanupPending ||= savedPhoto.photo_cleanup === 'pending';
      }
      dirty = false; renderEditor(); notify(cleanupPending ? 'บันทึก Draft แล้ว แต่มีไฟล์รูปเดิมรอลบจาก Storage' : 'บันทึก Draft สำเร็จ · ไม่เปลี่ยนฉบับที่ใช้ Matching'); return current;
    });
  }
  async function choose(resume) {
    if (busy) return;
    const token = getToken(), expectedEditor=current?.id||null,expectedSequence=sequence; let previous;
    try { previous = await getStudentResume(); } catch (error) { if (token === getToken()) errors(error); return; }
    if (token !== getToken() || expectedSequence!==sequence || expectedEditor!==(current?.id||null)) return;
    confirmation = showConfirmModal({ title: 'ใช้ Resume ฉบับนี้สำหรับ Matching?', message: `${resume.resume_name} · revision ${resume.version}${previous.resume ? ` จะแทนไฟล์ที่ใช้อยู่: ${previous.resume.original_name}` : ''} การแก้ Draft ภายหลังจะไม่เปลี่ยนฉบับนี้โดยอัตโนมัติ`, confirmLabel: 'ยืนยันเลือกฉบับนี้',
      onClose: () => { confirmation = null; }, onConfirm: () => run(async valid => { const result = await api.select(resume, previous.resume?.version || null); if (!valid()) return; if (current?.id === resume.id) { current = result.resume; controls(); }
        document.dispatchEvent(new CustomEvent('student-resume-source', { detail: { outcome: 'selected' } })); notify('เลือก Resume revision สำหรับ Matching สำเร็จ'); showToast(result.storage_cleanup==='pending'?'เลือกฉบับใหม่แล้ว แต่ Storage ยังรอลบไฟล์เดิม':'เลือก Resume สำหรับ Matching แล้ว',result.storage_cleanup==='pending'?'warning':'success');
        if (!current) { busy = false; await load(); }
      }) });
  }
  function confirmDelete(resume) {
    confirmation = showConfirmModal({ title: 'ลบ Resume?', message: `${resume.resume_name}${resume.is_matching ? ' · ฉบับนี้ใช้ Matching อยู่ การลบจะล้างผลเดิมและกลับไปใช้ทักษะ Profile' : ''}`, confirmLabel: 'ลบ Resume', onClose: () => { confirmation = null; },
      onConfirm: () => run(async valid => { const result = await api.remove(resume); if (!valid()) return; if (resume.is_matching) document.dispatchEvent(new CustomEvent('student-resume-source', { detail: { outcome: 'deleted' } })); showToast(result.storage_cleanup === 'pending' || result.photo_cleanup==='pending' ? 'ลบรายการแล้ว แต่มีไฟล์ส่วนตัวรอลบจาก Storage' : 'ลบรายการ Resume แล้ว',result.storage_cleanup==='pending' || result.photo_cleanup==='pending'?'warning':'success'); current = null; dirty = false; busy = false; await load(); }) });
  }
  function downloadBlob(blob, name) { const url = URL.createObjectURL(blob), link = node('a'); link.href = url; link.download = name; document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
  async function download(resume) { return run(async valid => { const blob = await api.download(resume); if (valid()) downloadBlob(blob, `${resume.resume_name}.pdf`); }); }
  async function downloadCurrent() { const row = await save(); if (row) return download(row); }
  function stagePhoto(file) {
    if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 5 * 1024 * 1024) { notify('รูปถ่ายต้องเป็น PNG/JPEG ไม่เกิน 5 MB', true); return; }
    clearPhoto(); pendingPhoto = file; photoUrl = URL.createObjectURL(file); photoKey = 'pending';
    current.resume_data.personal.photo_id = ''; current.resume_data.personal.photo_ext = ''; changed(); refreshPhoto();
  }
  function clearPhoto() { ++photoSequence; if (photoUrl) URL.revokeObjectURL(photoUrl); photoUrl = photoKey = pendingPhoto = null; }
  async function profilePhoto() {
    const blob = await getStudentProfileImage(), bitmap = await createImageBitmap(blob), canvas = document.createElement('canvas');
      const ratio = Math.min(1, 900 / Math.max(bitmap.width, bitmap.height)); canvas.width = Math.max(1, Math.round(bitmap.width * ratio)); canvas.height = Math.max(1, Math.round(bitmap.height * ratio)); canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height); bitmap.close();
    const image = await new Promise(resolve => canvas.toBlob(resolve, 'image/png')); if (!image) throw new Error('PHOTO_CONVERSION_FAILED');
    return new File([image], 'profile-photo.png', { type: 'image/png' });
  }
  async function importPhoto() {
    const apply = () => run(async valid => { const file = await profilePhoto(); if (valid()) { stagePhoto(file); notify('นำรูป Profile มาไว้ในร่างแล้ว · กดบันทึกเพื่อเก็บรูป'); } });
    if (!pendingPhoto && !current.resume_data.personal.photo_id) return apply();
    confirmation = showConfirmModal({ title: 'ใช้รูป Profile แทนรูปใน Draft?', message: 'เปลี่ยนเฉพาะรูปในร่างนี้ กดบันทึกเพื่อเก็บรูปใหม่ โดย Matching Snapshot เดิมไม่เปลี่ยน', confirmLabel: 'ใช้รูป Profile', onClose: () => { confirmation = null; }, onConfirm: apply });
  }
  function renderPhotoCard(parent) {
    const card = node('div', undefined, 'rb-photo-card'), frame = node('div', undefined, 'rb-photo-frame'), actions = node('div', undefined, 'rb-photo-actions');
    photoImage = node('img'); photoImage.alt = 'รูปถ่ายที่ใช้ใน Resume Draft'; photoImage.width = 96; photoImage.height = 120; photoImage.hidden = true;
    const image = photoImage; photoImage.addEventListener('error', () => { if (image !== photoImage) return; image.hidden = true; photoPlaceholder.hidden = false; photoStatus.textContent = 'เปิดรูปไม่สำเร็จ · กรุณาเลือกรูป PNG/JPEG ใหม่'; });
    photoPlaceholder = icon('user'); photoStatus = node('p', '', 'rb-photo-status'); frame.append(photoPlaceholder, photoImage);
    const upload = node('input'); upload.id = `rb-photo-${++inputId}`; upload.type = 'file'; upload.accept = '.png,.jpg,.jpeg,image/png,image/jpeg'; upload.className = 'rb-photo-input';
    const uploadLabel = node('label', 'เลือกรูป / เปลี่ยนรูป'); uploadLabel.htmlFor = upload.id;
    upload.addEventListener('change', () => { const file = upload.files?.[0]; if (file) stagePhoto(file); upload.value = ''; });
    actions.append(uploadLabel, upload, btn('ใช้รูป Profile', importPhoto, false, 'address-card'), btn('ลบรูป', () => {
      clearPhoto(); current.resume_data.personal.photo_id = ''; current.resume_data.personal.photo_ext = ''; refreshPhoto(); changed();
    }, false, 'trash-can'), photoStatus, node('small', 'PNG/JPEG ≤5 MB · เก็บรูปเมื่อกดบันทึก · ไม่เปลี่ยน Profile'));
    card.append(frame, actions); parent.append(card); refreshPhoto();
  }
  async function refreshPhoto() {
    if (!photoImage || !current) return;
    const expected = current.resume_data.personal.photo_id || null, id = current.id, token = getToken(), ticket = ++photoSequence;
    photoImage.hidden = true; photoPlaceholder.hidden = false;
    if (!pendingPhoto && !expected) { photoStatus.textContent = 'ยังไม่มีรูปถ่าย'; return; }
    if (!pendingPhoto && photoKey !== expected) {
      photoStatus.textContent = 'กำลังโหลดรูป…';
      try { const blob = await api.photoPreview(id); if (ticket !== photoSequence || token !== getToken() || id !== current?.id) return;
        if (photoUrl) URL.revokeObjectURL(photoUrl); photoUrl = URL.createObjectURL(blob); photoKey = expected;
      } catch (error) { if (ticket !== photoSequence || token !== getToken()) return; photoStatus.textContent = 'โหลดรูปไม่สำเร็จ · ใช้รูป Profile หรือเลือกรูปใหม่'; if (error.status === 401) { reset(); onUnauthorized(); } return; }
    }
    photoImage.src = photoUrl; photoImage.hidden = false; photoPlaceholder.hidden = true; photoStatus.textContent = pendingPhoto ? 'รูปใหม่ในร่าง · ยังไม่บันทึก' : 'รูป Resume ที่บันทึกไว้';
  }
  function profileContext(data) { return Object.values(data.source_context || {}).filter(value => value != null && value !== '').join(' · '); }
  function addRelatedSkills(text) {
    // Related skills remain language-neutral display chips; never infer a job title or biography.
    const values = String(text || '').split(/[\n,;]+/u).map(value => value.trim()).filter(Boolean).flatMap(value => value.match(/[\s\S]{1,5000}/gu) || []);
    current.resume_data.related_skills = [...new Set([...current.resume_data.related_skills, ...values])];
  }
  async function importProfile() {
    return run(async valid => { const data = await api.autofill(); if (!valid()) return;
      const token = getToken(), id = current.id; let imported = false;
      modal ||= ui.modal(root.closest('section')?.querySelector('h2')); modal.panel.classList.add('rb-import-modal'); modal.open('เลือกข้อมูลจริงจาก Profile', document.activeElement);
      modal.body.append(node('p', 'รายการที่เลือกจะแทนข้อมูลในส่วนเดียวกันของ Draft รวมรายการว่าง · ไม่เปลี่ยน Profile หรือ Matching Snapshot'));
      const context=Object.values(data.source_context||{}).filter(value=>value!=null && value!=='').join(' · ');if(context)modal.body.append(node('p',`ข้อมูลการศึกษาจาก Profile เพื่ออ้างอิง: ${context} (ไม่ใช้คำนวณ Matching)`));
      const selected = {};
      for (const [key, title] of [['personal', 'ชื่อไทย/อังกฤษ'], ['contact', 'ข้อมูลติดต่อ'], ['education', 'ประวัติการศึกษา'], ['skills', 'ทักษะ'], ['training', 'การฝึกอบรม']]) {
        const label = node('label', title), input = node('input'); input.type = 'checkbox'; input.checked = key !== 'training'; selected[key] = input; label.prepend(input); modal.body.append(label);
      }
      const skillOptions = {};
      for (const key of ['technical_skills', 'language_skills']) {
        const group = node('fieldset'); group.append(node('legend', key === 'technical_skills' ? 'Technical Skills' : 'Language Skills')); skillOptions[key] = [];
        for (const value of data.resume_data[key]) { const input = node('input'), label = node('label', value); input.type = 'checkbox'; input.checked = true; skillOptions[key].push({ input, value }); label.prepend(input); group.append(label); } modal.body.append(group);
      }
      const supplements = [];
      for (const [key, title] of [['related_skills', 'Related Skills'], ['special_abilities', 'ความสามารถพิเศษ (เพิ่มใน Related Skills)']]) if (data[key]) { const input = node('input'), label = node('label', `${title}: ${data[key]}`); input.type = 'checkbox'; label.prepend(input); supplements.push({ input, text: data[key] }); modal.body.append(label); }
      const photo = node('input'); photo.type = 'checkbox'; photo.disabled = !data.profile_photo_available; const photoLabel = node('label', data.profile_photo_available ? 'ใช้รูป Profile (แทนรูปใน Draft)' : 'Profile ยังไม่มีรูปถ่าย'); photoLabel.prepend(photo); modal.body.append(photoLabel);
      modal.footer.append(ui.button('ยกเลิก', () => modal.close()), ui.button('นำเข้ารายการที่เลือก', () => {
        if (!Object.values(selected).some(input => input.checked) && !supplements.some(item => item.input.checked) && !photo.checked) { modal.message.textContent = 'เลือกรายการที่ต้องการนำเข้า'; return; }
        confirmation = showConfirmModal({ title: 'ยืนยันนำเข้าและเขียนทับส่วนที่เลือก?', message: 'ชื่อ/ติดต่อที่มีจริงและรายการที่เลือกจาก Profile จะแทนข้อมูลใน Draft ส่วนเดิม ประวัติการศึกษา ทักษะ และ Training ที่เลือกอาจเป็นรายการว่าง ข้อมูลส่วนอื่นยังคงเดิม', confirmLabel: 'ยืนยันนำเข้า', parentModal: modal.parent,
          onClose: () => { confirmation = null; if (imported) queueMicrotask(() => { if (token !== getToken() || id !== current?.id) return; modal.close(); renderEditor(); notify('นำเข้าข้อมูลที่เลือกใน Draft แล้ว กรุณาตรวจและบันทึก'); }); }, onConfirm: () => run(async isCurrent => {
            if (token !== getToken() || id !== current?.id) return;
            // Fetch the photo before mutating the draft; a failed request leaves all edits intact.
            let file = null;
            try { if (photo.checked) file = await profilePhoto(); } catch (error) { if (isCurrent()) modal.message.textContent = error.data?.message || 'นำรูป Profile ไม่สำเร็จ ลองอีกครั้งหรือไม่เลือกนำรูปเข้า'; throw error; }
            if (!isCurrent()) return;
            for (const [key, fields] of [['personal', ['first_name', 'last_name', 'english_first_name', 'english_last_name']], ['contact', ['phone', 'email', 'address']]]) if (selected[key].checked) for (const field of fields) if (data.resume_data[key][field]) current.resume_data[key][field] = data.resume_data[key][field];
            if (selected.education.checked) { current.resume_data.education = clone(data.resume_data.education); current.resume_data.current_gpa = data.resume_data.current_gpa || ''; }
            if (selected.skills.checked) for (const key of ['technical_skills', 'language_skills']) current.resume_data[key] = skillOptions[key].filter(item => item.input.checked).map(item => item.value);
            if (selected.training.checked) current.resume_data.training = clone(data.training || []);
            supplements.filter(item => item.input.checked).forEach(item => addRelatedSkills(item.text));
            if (file) stagePhoto(file);
            sourceContext = profileContext(data); profileState = 'success'; profileNote = 'นำเข้าส่วนที่เลือกจาก Profile แล้ว · ยังไม่บันทึก';
            modal.dirty = false; dirty = true; imported = true;
          }) });
      }, true));
    });
  }
  function back() {
    if (busy) return;
    const leave = () => { current = null; dirty = false; clearPhoto(); clearPreview(); load(); };
    if (!dirty) return leave();
    confirmation = showConfirmModal({ title: 'กลับรายการโดยยังไม่บันทึก?', message: 'ร่างที่แก้บนหน้าจอจะถูกละทิ้ง ใช้ปุ่มบันทึกร่างก่อนกลับเพื่อเก็บข้อมูล', confirmLabel: 'ละทิ้งร่างและกลับ', onClose: () => { confirmation = null; }, onConfirm: leave });
  }
  function schedulePreview() { clearTimeout(previewTimer); previewTimer = setTimeout(previewNow, 650); }
  function clearPreview() { ++previewSequence; ++renderSequence; previewAbort?.abort(); previewAbort = null; renderTask?.cancel(); pdf?.destroy().catch(()=>{}); pdf = null; pdfBlob = null; clearTimeout(previewTimer); previewRoot?.setAttribute('aria-busy', 'false'); }
  function showPreviewState(state, text) {
    if (!previewEmpty) return;
    previewRoot.dataset.state = state; previewRoot.setAttribute('aria-busy', String(state === 'loading'));
    previewEmpty.hidden = false; previewCanvas.hidden = true; previewHeading.textContent = text; previewStatus.textContent = text; previewText.textContent = '';
    previewEmpty.querySelector('i').className = `fa-solid fa-${state === 'loading' ? 'spinner fa-spin' : state === 'error' ? 'triangle-exclamation' : 'file-lines'}`;
  }
  function previewReadiness() {
    if (profileState === 'loading') return 'กำลังนำเข้าข้อมูล Profile…';
    const d = current.resume_data;
    const hasContent = pendingPhoto || Object.entries(d).some(([key, value]) => {
      const values = typeof value === 'string' ? [value] : Array.isArray(value) ? value.flatMap(item => typeof item === 'string' ? [item] : Object.values(item)) : Object.entries(value).filter(([field]) => !['photo_id', 'photo_ext'].includes(field)).map(([, text]) => text);
      return values.some(value => String(value || '').trim()) || (key === 'personal' && value.photo_id);
    });
    if (!hasContent) return 'ยังไม่มีข้อมูล Resume · เริ่มกรอกหรือนำเข้า Profile';
    for (const input of form?.querySelectorAll('input,textarea,select') || []) {
      if (input.dataset.field !== 'resume_name' && !input.validity.valid) return `กรุณาตรวจ ${input.closest('label')?.firstChild?.textContent || 'ข้อมูลในฟอร์ม'} ก่อน Preview`;
    }
    const c = d.contact;
    if (c.phone && !/^[+\d ()-]{7,32}$/.test(c.phone.trim())) return 'กรุณาตรวจเบอร์โทรศัพท์ก่อน Preview';
    for (const key of ['github_url', 'portfolio_url']) if (c[key]) {
      try { const url = new URL(c[key]); if (url.protocol !== 'https:' || url.username || url.password) throw Error(); } catch { return 'GitHub / Portfolio ต้องเป็น HTTPS URL ที่ถูกต้อง'; }
    }
    for (const row of d.education) {
      if ([row.start_year, row.graduation_year].some(year => year && !/^[12]\d{3}$/.test(year))) return 'ระบุปีการศึกษา 4 หลักก่อน Preview';
      if (row.start_year && row.graduation_year && row.start_year > row.graduation_year) return 'ปีจบการศึกษาต้องไม่น้อยกว่าปีเริ่ม';
    }
    for (const row of d.experience) if (row.start_month && row.end_month && row.start_month > row.end_month) return 'เดือนสิ้นสุดงานต้องไม่น้อยกว่าเดือนเริ่ม';
    return '';
  }
  async function previewNow() {
    if (!current || !getToken()) return;
    clearPreview(); const reason = previewReadiness(); if (reason) { showPreviewState(profileState === 'loading' ? 'loading' : 'empty', reason); controls(); return; }
    const token = getToken(), ticket = previewSequence; previewAbort = new AbortController(); showPreviewState('loading', 'กำลังสร้าง PDF จาก Draft…'); controls();
    try {
      // A preview label is transient; opening the editor never creates or saves a DB draft.
      const blob = await api.preview({ ...payload(), resume_name: current.resume_name.trim() || 'Resume Preview' }, previewAbort.signal, pendingPhoto); if (ticket !== previewSequence || token !== getToken()) return;
      const doc = await getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false }).promise;
      if (ticket !== previewSequence || token !== getToken()) { doc.destroy(); return; }
      pdf = doc; pdfBlob = blob; pdfPage = Math.min(pdfPage, pdf.numPages); showPreviewState('ready', 'PDF พร้อมแล้ว · เลือก Preview เพื่อดู'); await drawPage(); controls();
    } catch (error) { if (ticket === previewSequence && token === getToken() && error.code !== 'ERR_CANCELED') {
      if (error.status === 401) { reset(); onUnauthorized(); return; }
      const detail = error.data?.message || (error.status ? `เซิร์ฟเวอร์ตอบกลับ ${error.status}` : 'เชื่อมต่อหรืออ่าน PDF ไม่สำเร็จ');
      showPreviewState('error', `${detail} · กด Preview PDF เพื่อลองใหม่`);
    } }
    finally { if (ticket === previewSequence && token === getToken()) previewRoot.setAttribute('aria-busy', 'false'); }
  }
  async function drawPage() {
    if (!pdf || !previewCanvas || !previewRoot.clientWidth) return;
    const ticket = ++renderSequence, token = getToken(); renderTask?.cancel();
    try { const page = await pdf.getPage(pdfPage); if (ticket !== renderSequence || token !== getToken()) return;
      const natural = page.getViewport({ scale: 1 }), scale = Math.min(1, Math.max(100, previewRoot.clientWidth - 32) / natural.width) * zoom, viewport = page.getViewport({ scale });
      const dpi = Math.min(window.devicePixelRatio || 1, 2); previewCanvas.width = Math.ceil(viewport.width * dpi); previewCanvas.height = Math.ceil(viewport.height * dpi); previewCanvas.style.width = `${viewport.width}px`; previewCanvas.style.height = `${viewport.height}px`;
      previewCanvas.setAttribute('aria-label', `A4 Resume หน้า ${pdfPage} จาก ${pdf.numPages}`);
      renderTask = page.render({ canvasContext: previewCanvas.getContext('2d'), viewport, transform: [dpi, 0, 0, dpi, 0, 0], annotationMode: 0 }); await renderTask.promise;
      if (ticket !== renderSequence || token !== getToken()) return; const text = await page.getTextContent(); if (ticket !== renderSequence || token !== getToken()) return;
      previewEmpty.hidden = true; previewCanvas.hidden = false; previewRoot.dataset.state = 'ready';
      previewText.textContent = text.items.map(item => (item.str || '') + (item.hasEOL ? '\n' : '')).join(''); previewStatus.textContent = `หน้า ${pdfPage}/${pdf.numPages} · Zoom ${Math.round(zoom * 100)}% · PDF จริง`; controls();
    } catch (error) { if (error.name !== 'RenderingCancelledException' && ticket === renderSequence && token === getToken()) showPreviewState('error', 'แสดง PDF ไม่สำเร็จ · กด Preview PDF อีกครั้งหรือดาวน์โหลด'); }
  }
  function reset() { ++sequence; clearPreview(); clearPhoto(); disconnectLayout(); confirmation?.(); confirmation = null; modal?.dispose(); modal = null; current = null; dirty = busy = false; persisted = false; session = null; profileState = 'idle'; profileNote = sourceContext = ''; root.replaceChildren(); editor = list = form = previewRoot = previewEmpty = previewCanvas = previewText = photoImage = photoStatus = photoPlaceholder = null; savedStatus = badge = previousPage = nextPage = null; }
  base();
  return { load, reset, hasChanges: () => dirty, isBusy: () => busy };
}
