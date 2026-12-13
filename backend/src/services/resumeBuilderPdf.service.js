// Classic v1, measured from resources/resume-templates/Resume.pdf.
// Reference bytes, text, images and embedded fonts are never loaded into generated PDFs.
const fs = require('node:fs/promises');
const path = require('node:path');
const lib = require('pdf-lib');
const kit = require('@pdf-lib/fontkit');
const storage = require('../config/storage');
const { uuid, WorkflowError } = require('../validators/roleWorkflow.validator');
const FORMAT = Object.freeze({ width: 595.28, height: 841.89, margin: 34, contentX: 140, size: 10, line: 15,
  photoTop: 44, photoWidth: 85.5, photoHeight: 107.3, nameX: 138, nameWidth: 166,
  nameTop: 86, nameSize: 24, nameLine: 33, titleX: 327, titleTop: 103, titleSize: 18.64,
  contactTop: 201, contactRightX: 330, sectionTop: 28, sectionGap: 18 });
let fontBytes;
const photoPath = (owner, id, ext) => path.join(storage.getStudentStoragePaths(owner).resume, `${uuid(id)}.${ext === 'png' ? 'png' : 'jpg'}`);
async function safePhoto(owner, personal) {
  if (!personal?.photo_id) return null;
  if (!['png', 'jpg'].includes(personal.photo_ext)) throw new WorkflowError('รูปถ่ายต้องเป็น PNG/JPEG');
  const file = photoPath(owner, personal.photo_id, personal.photo_ext);
  const [real, root, info] = await Promise.all([fs.realpath(file), fs.realpath(storage.STORAGE_ROOT), fs.lstat(file)]).catch(() => { throw new WorkflowError('ไม่พบรูปถ่ายส่วนตัว',404); });
  if (!info.isFile() || info.size > 5 * 1024 * 1024 || path.relative(root, real) !== path.relative(storage.STORAGE_ROOT, file)) throw new WorkflowError('ไม่พบรูปถ่ายส่วนตัวที่อนุญาต', 404);
  return { bytes: await fs.readFile(real), ext: personal.photo_ext };
}
async function render(owner, draft, previewPhoto = null) {
  const pdf = await lib.PDFDocument.create(); pdf.registerFontkit(kit);
  // Reuse the project's OFL-licensed Noto Sans Thai; do not extract reference subset fonts.
  fontBytes ||= await fs.readFile(path.join(__dirname, '../assets/fonts/noto-sans-thai/NotoSansThai-Variable.ttf'));
  const face = kit.create(fontBytes), font = await pdf.embedFont(fontBytes, { subset: false });
  const width = (value, size) => face.layout(value).positions.reduce((sum, item) => sum + item.xAdvance, 0) * size / face.unitsPerEm;
  // Emit shaped full-font CIDs like the existing consent PDF implementation.
  function draw(page, text, x, y, size = FORMAT.size, bold = false) {
    if (!text) return;
    const run = face.layout(text), scale = size / face.unitsPerEm;
    if (run.glyphs.some(glyph => glyph.id === 0)) throw new WorkflowError('มีอักขระที่ฟอนต์ PDF เดิมไม่รองรับ กรุณาปรับข้อความ');
    font.encodeText(text);
    const key = page.node.newFontDictionary(font.name, font.ref);
    page.pushOperators(lib.pushGraphicsState(), lib.setFillingRgbColor(0, 0, 0), lib.setStrokingRgbColor(0, 0, 0),
      lib.setLineWidth(bold ? .22 * size / FORMAT.size : 0), lib.beginText(),
      lib.setTextRenderingMode(bold ? lib.TextRenderingMode.FillAndOutline : lib.TextRenderingMode.Fill), lib.setFontAndSize(key, size));
    let advance = 0;
    run.glyphs.forEach((glyph, i) => { const position = run.positions[i];
      page.pushOperators(lib.setTextMatrix(1, 0, 0, 1, x + (advance + position.xOffset) * scale, y + position.yOffset * scale), lib.showText(lib.PDFHexString.of(glyph.id.toString(16).padStart(4, '0'))));
      advance += position.xAdvance;
    });
    page.pushOperators(lib.endText(), lib.popGraphicsState());
  }
  function wrap(text, maxWidth, size = FORMAT.size) {
    const result = [], words = new Intl.Segmenter('th', { granularity: 'word' }), graphemes = new Intl.Segmenter('th', { granularity: 'grapheme' });
    for (const paragraph of String(text).split('\n')) {
      let line = '';
      for (const { segment } of words.segment(paragraph)) {
        if (width(line + segment, size) <= maxWidth) { line += segment; continue; }
        if (line.trim()) result.push(line.trimEnd()); line = '';
        for (const { segment: part } of graphemes.segment(segment)) {
          if (line && width(line + part, size) > maxWidth) { result.push(line); line = ''; }
          if (width(part, size) > maxWidth) throw new WorkflowError('อักขระกว้างเกินพื้นที่ PDF');
          line += part;
        }
      }
      result.push(line.trimEnd());
    }
    return result;
  }
  let page, y;
  function nextPage() { if (pdf.getPageCount() >= 30) throw new WorkflowError('Resume ยาวเกิน 30 หน้า กรุณาย่อข้อมูล'); page = pdf.addPage([FORMAT.width, FORMAT.height]); y = FORMAT.height - FORMAT.margin - FORMAT.size; return page; }
  nextPage();
  const d = draft.resume_data, p = d.personal, contact = d.contact, english = draft.language === 'en';
  const label = (th, en) => english ? en : th;
  const thaiName = [p.first_name, p.last_name].filter(Boolean), englishName = [p.english_first_name, p.english_last_name].filter(Boolean);
  const names = english ? englishName.length ? englishName : thaiName : thaiName.length ? thaiName : englishName;
  const photo = previewPhoto || await safePhoto(owner, p), headerEnds = [];
  if (photo) {
    const image = await (photo.ext === 'png' ? pdf.embedPng(photo.bytes) : pdf.embedJpg(photo.bytes));
    const ratio = Math.min(FORMAT.photoWidth / image.width, FORMAT.photoHeight / image.height);
    page.drawImage(image, { x: FORMAT.margin, y: FORMAT.height - FORMAT.photoTop - image.height * ratio, width: image.width * ratio, height: image.height * ratio });
    headerEnds.push({ index: 0, bottom: FORMAT.height - FORMAT.photoTop - FORMAT.photoHeight });
  }
  // First/last name occupy separate lines, as in the reference. Long columns can continue safely.
  function headerColumn(rows, x, top, size, leading, maxWidth, bold) {
    let index = 0, baseline = FORMAT.height - top, target = pdf.getPage(0);
    for (const row of rows) for (const line of wrap(row, maxWidth, size)) {
      if (baseline < FORMAT.margin + size) { ++index; target = index < pdf.getPageCount() ? pdf.getPage(index) : nextPage(); baseline = FORMAT.height - FORMAT.margin - size; }
      draw(target, line, x, baseline, size, bold); baseline -= leading;
    }
    const end = rows.length ? { index, bottom: baseline + leading - size * .35 } : null;
    if (end) headerEnds.push(end);
    return end;
  }
  const nameEnd = headerColumn(names, FORMAT.nameX, FORMAT.nameTop, FORMAT.nameSize, FORMAT.nameLine, FORMAT.nameWidth, true);
  headerColumn(p.job_title ? [p.job_title] : [], FORMAT.titleX, FORMAT.titleTop, FORMAT.titleSize, 25, FORMAT.width - FORMAT.margin - FORMAT.titleX, false);
  if (!english && thaiName.length && englishName.length) {
    // Keep the optional English name inside the name column, never underneath the job title.
    const lines = wrap(englishName.join(' '), FORMAT.nameWidth);
    if (nameEnd) {
      let baseline = nameEnd.bottom - 17, index = nameEnd.index, target = pdf.getPage(index);
      for (const line of lines) {
        if (baseline < FORMAT.margin + FORMAT.size) { ++index; target = index < pdf.getPageCount() ? pdf.getPage(index) : nextPage(); baseline = FORMAT.height - FORMAT.margin - FORMAT.size; }
        draw(target, line, FORMAT.nameX, baseline); baseline -= FORMAT.line;
      }
      headerEnds.push({ index, bottom: baseline });
    }
  }
  page = pdf.getPage(pdf.getPageCount() - 1);
  if (headerEnds.length) {
    const last = pdf.getPageCount() - 1, bottom = Math.min(...headerEnds.filter(end => end.index === last).map(end => end.bottom));
    y = Math.min(last === 0 ? FORMAT.height - FORMAT.contactTop : y, bottom - 50);
  }
  const available = FORMAT.width - FORMAT.margin - FORMAT.contentX;
  function heading(text, rule = true) {
    if (y < FORMAT.margin + FORMAT.sectionTop + FORMAT.line * 3) nextPage();
    if (rule) {
      // The reference dividers run from the content column to the page edge.
      page.drawLine({ start: { x: FORMAT.contentX, y }, end: { x: FORMAT.width, y }, thickness: .75, color: lib.rgb(0, 0, 0) });
      y -= FORMAT.sectionTop;
    }
    const lines = wrap(text, FORMAT.contentX - FORMAT.margin - 10);
    lines.forEach((line, index) => draw(page, line, FORMAT.margin, y - index * FORMAT.line, FORMAT.size, true));
    return y - (lines.length - 1) * FORMAT.line;
  }
  function section(text, rows) {
    rows = rows.filter(row => row.text);
    if (!rows.length) return;
    let labelBottom = heading(text);
    for (const row of rows) {
      y -= row.before || 0;
      const indent = row.bullet ? 17 : 0, lines = wrap(row.text, available - indent);
      for (const [index, line] of lines.entries()) {
        if (y < FORMAT.margin + FORMAT.line) { nextPage(); labelBottom = heading(text); }
        if (row.bullet && index === 0) page.drawCircle({ x: FORMAT.contentX + 7, y: y + 3, size: 1.25, color: lib.rgb(0, 0, 0) });
        draw(page, line, FORMAT.contentX + indent, y, FORMAT.size, row.bold); y -= FORMAT.line;
      }
      y -= row.after || 0;
    }
    y = Math.min(y, labelBottom) - FORMAT.sectionGap;
  }
  function entries(values, build, gap = 10) {
    let populated = false;
    return values.flatMap(value => {
      const rows = build(value).filter(row => row.text);
      if (rows.length) { if (populated) rows[0].before = (rows[0].before || 0) + gap; populated = true; }
      return rows;
    });
  }
  const contactLeft = [contact.phone, contact.email].filter(Boolean).flatMap(text => wrap(text, FORMAT.contactRightX - FORMAT.contentX - 16));
  const contactRight = [contact.address, contact.github_url, contact.portfolio_url].filter(Boolean).flatMap(text => wrap(text, FORMAT.width - FORMAT.margin - FORMAT.contactRightX));
  if (contactLeft.length || contactRight.length) {
    const text = label('ติดต่อ', 'Contact'); let labelBottom = heading(text, false);
    for (let index = 0; index < Math.max(contactLeft.length, contactRight.length); index++) {
      if (y < FORMAT.margin + FORMAT.line) { nextPage(); labelBottom = heading(text); }
      draw(page, contactLeft[index], FORMAT.contentX, y); draw(page, contactRight[index], FORMAT.contactRightX, y); y -= FORMAT.line;
    }
    y = Math.min(y, labelBottom) - FORMAT.sectionGap;
  }
  section(label('เกี่ยวกับฉัน', 'About Me'), [d.about.introduction, d.about.goals].map(text => ({ text })));
  section(label('การศึกษา', 'Education'), [...(d.current_gpa ? [{ text: `${label('GPA ปัจจุบัน', 'Current GPA')}: ${d.current_gpa}` }] : []), ...entries(d.education, row => [
    { text: [row.institution_name, [row.start_year, row.graduation_year].filter(Boolean).join(' – ')].filter(Boolean).join(' · '), bold: true },
    { text: [row.education_level, row.qualification, row.major, row.education_status === 'studying' ? label('กำลังศึกษา', 'Studying') : row.education_status === 'graduated' ? label('สำเร็จการศึกษา', 'Graduated') : '', row.gpa ? `GPA ${row.gpa}` : ''].filter(Boolean).join(' · ') },
  ])]);
  section(label('ประสบการณ์ทำงาน', 'Work Experience'), entries(d.experience, row => [
    { text: [row.job_title, [row.start_month, row.end_month].filter(Boolean).join(' – ')].filter(Boolean).join(' · '), bold: true },
    { text: row.company_name },
    ...row.responsibilities.split('\n').filter(text => text.trim()).map((text, index) => ({ text: text.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, ''), bullet: true, before: index === 0 ? 8 : 0 })),
  ], 12));
  const technical = d.technical_skills.map(text => ({ text, bullet: true })), languages = d.language_skills.map(text => ({ text, bullet: true }));
  const related = (d.related_skills || []).map(text => ({ text, bullet: true }));
  section(label('ทักษะ', 'Skills'), [...technical, ...(languages.length && technical.length ? [{ text: label('ทักษะภาษา', 'Languages'), bold: true, before: 8 }] : []), ...languages,
    ...(related.length ? [{ text: label('ทักษะที่เกี่ยวข้อง', 'Related Skills'), bold: true, before: 8 }, ...related] : [])]);
  section(label('การฝึกอบรม', 'Training'), entries(d.training, row => [
    { text: [row.course_name, row.period_text].filter(Boolean).join(' · '), bold: true },
    { text: [row.institution, row.qualification].filter(Boolean).join(' · ') },
  ]));
  if (pdf.getPageCount() > 1) pdf.getPages().forEach((item, i) => draw(item, `${i + 1} / ${pdf.getPageCount()}`, FORMAT.width / 2 - 10, 18, 8));
  return Buffer.from(await pdf.save());
}
module.exports = { render, safePhoto, photoPath, FORMAT };
