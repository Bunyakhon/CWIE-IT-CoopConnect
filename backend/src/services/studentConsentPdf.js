const fs = require('node:fs/promises');
const path = require('node:path');
const { inflateSync } = require('node:zlib');
const { template } = require('./studentConsentTemplate');
const { hash } = require('./studentConsentStorage');
const { WorkflowError, object } = require('../validators/roleWorkflow.validator');
const fail = (text, status = 400) => { throw new WorkflowError(text, status); };
let fontBytes;
function tools() {
  try { return { lib: require('pdf-lib'), kit: require('@pdf-lib/fontkit') }; }
  catch { fail('PDF dependencies ยังไม่ติดตั้ง กรุณาติดต่อผู้ดูแล', 503); }
}
async function original() {
  const bytes = await fs.readFile(template.path);
  if (hash(bytes) !== template.sha256) fail('ไฟล์ต้นฉบับเปลี่ยน กรุณาตรวจ Template Version', 503);
  return bytes;
}
async function fonts(pdf, kit) {
  fontBytes ||= await fs.readFile(path.join(__dirname, '../assets/fonts/th-sarabun-new/THSarabunNew.ttf'));
  pdf.registerFontkit(kit);
  return { pdfFont: await pdf.embedFont(fontBytes, { subset: false }), shapedFont: kit.create(fontBytes) };
}
function layout(shapedFont, text, size) {
  const run = shapedFont.layout(text), scale = size / shapedFont.unitsPerEm;
  if (run.glyphs.some(g => g.id === 0)) fail('ข้อความมีอักขระที่ฟอนต์ไม่รองรับ กรุณาตรวจข้อความ');
  let advance = 0, min = 0, max = 0, bottom = 0, top = 0;
  const glyphs = run.glyphs.map((glyph, i) => {
    const position = run.positions[i], x = (advance + position.xOffset) * scale, y = position.yOffset * scale;
    const box = glyph.bbox;
    min = Math.min(min, x + box.minX * scale); max = Math.max(max, x + box.maxX * scale);
    bottom = Math.min(bottom, y + box.minY * scale); top = Math.max(top, y + box.maxY * scale);
    advance += position.xAdvance;
    return { id: glyph.id, x, y };
  });
  return { glyphs, width: Math.max(max, advance * scale) - min, min, bottom, top };
}
function draw(pdf, page, field, value, requestedSize, font, lib) {
  if (!value) return;
  let size = requestedSize || field.font_size, shaped;
  for (; size >= field.min_font_size; size -= 0.25) {
    shaped = layout(font.shapedFont, value, size);
    if (shaped.width <= field.width - 2 && shaped.top <= field.height - 3 && shaped.bottom >= -3) break;
  }
  if (size < field.min_font_size) fail(`${field.label}: ข้อความยาวเกินช่อง กรุณาย่อข้อความโดยไม่ตัดข้อมูลสำคัญ`);
  // pdf-lib's normal text operator omits GPOS mark offsets. Preserve fontkit's
  // Thai shaping/combining-mark positions by emitting each full-font glyph CID.
  font.pdfFont.encodeText(value);
  const key = page.node.newFontDictionary(font.pdfFont.name, font.pdfFont.ref);
  const { beginText, endText, setFontAndSize, setTextMatrix, showText, PDFHexString } = lib;
  page.pushOperators(lib.pushGraphicsState(), lib.setFillingRgbColor(0.05, 0.12, 0.22), beginText(), setFontAndSize(key, size));
  for (const glyph of shaped.glyphs) page.pushOperators(setTextMatrix(1, 0, 0, 1, field.x - shaped.min + glyph.x, field.y + glyph.y),
    showText(PDFHexString.of(glyph.id.toString(16).padStart(4, '0'))));
  page.pushOperators(endText(), lib.popGraphicsState());
  return size;
}
function validate(fields, sizes, identity) {
  const textFields = template.fields.filter(f => f.type === 'text'), keys = textFields.map(f => f.key);
  object(fields, [...keys, 'relationship']); object(sizes, textFields.filter(f => f.editable).map(f => f.key), { empty: true });
  const values = {}, normalizedSizes = {};
  for (const f of textFields) {
    const value = f.editable ? fields[f.key] ?? '' : identity[f.key];
    if (typeof value !== 'string' || [...value].length > f.max_length || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value)) fail(`${f.label}: ข้อมูลไม่ถูกต้อง`);
    values[f.key] = value.normalize('NFC').trim();
    if (!f.editable && fields[f.key] !== undefined && fields[f.key] !== value) fail('ข้อมูลนักศึกษาต้องตรงกับบัญชีจริง', 409);
    if (f.required && !values[f.key]) fail(`กรุณาระบุ${f.label}`);
    if (values[f.key] && f.pattern && !new RegExp(f.pattern).test(values[f.key])) fail(`${f.label}: รูปแบบไม่ถูกต้อง`);
    if (sizes[f.key] !== undefined) {
      if (!Number.isFinite(sizes[f.key]) || sizes[f.key] < f.min_font_size || sizes[f.key] > f.max_font_size) fail('ขนาดตัวอักษรต้องอยู่ระหว่าง 11–16');
      normalizedSizes[f.key] = sizes[f.key];
    }
  }
  if (!['father', 'mother', 'other'].includes(fields.relationship)) fail('กรุณาเลือกความสัมพันธ์กับนักศึกษา');
  values.relationship = fields.relationship;
  if (values.relationship === 'other' && !values.relationship_other) fail('กรุณาระบุความสัมพันธ์อื่น ๆ');
  if (values.relationship !== 'other' && values.relationship_other) fail('เลือกอื่น ๆ ก่อนระบุรายละเอียดความสัมพันธ์');
  if (!/^[+\d ()-]{7,32}$/.test(values.phone) || (values.phone.match(/\d/g) || []).length < 7) fail('เบอร์โทรศัพท์ไม่ถูกต้อง');
  if (values.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) fail('อีเมลผู้ปกครองไม่ถูกต้อง');
  return { fields: values, font_sizes: normalizedSizes };
}
async function load(bytes) {
  const { lib, kit } = tools(), pdf = await lib.PDFDocument.load(bytes, { updateMetadata: false });
  const pages = pdf.getPages(), p = pages[0], media = p?.getMediaBox(), crop = p?.getCropBox();
  if (pages.length !== template.page_count || p.getRotation().angle !== 0 || !media || !crop
    || [media.x, media.y, crop.x, crop.y].some(v => v !== 0)
    || [media.width, crop.width].some(v => Math.abs(v - 595.32) > 0.01)
    || [media.height, crop.height].some(v => Math.abs(v - 841.92) > 0.01)) fail('โครงสร้าง PDF ไม่ตรง Template ที่กำหนด', 503);
  return { pdf, lib, font: await fonts(pdf, kit) };
}
async function fill(values, sizes) {
  const { pdf, lib, font } = await load(await original()), page = pdf.getPage(0);
  for (const field of template.fields) {
    if (field.type === 'text') { const actualSize = draw(pdf, page, field, values[field.key], sizes[field.key], font, lib); if (actualSize && field.editable) sizes[field.key] = actualSize; }
    else if (values.relationship === field.value) {
      page.drawLine({ start: { x: field.x + 1, y: field.y + 2 }, end: { x: field.x + 9, y: field.y + 10 }, thickness: 1.2 });
      page.drawLine({ start: { x: field.x + 1, y: field.y + 10 }, end: { x: field.x + 9, y: field.y + 2 }, thickness: 1.2 });
    }
  }
  return Buffer.from(await pdf.save({ addDefaultPage: false }));
}
// Accept only bounded, non-interlaced RGBA PNGs generated by Signature Pad.
// Decode PNG filters to reject blank/transparent/white images before embedding.
function signaturePng(value) {
  if (typeof value !== 'string' || value.length > 280000 || !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) fail('ลายเซ็นต้องเป็นภาพ PNG ขนาดไม่เกิน 200 KiB');
  const encoded = value.slice(22), bytes = Buffer.from(encoded, 'base64');
  if (bytes.length > 200 * 1024 || bytes.toString('base64') !== encoded || !bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) fail('ข้อมูลลายเซ็นไม่ถูกต้อง');
  const chunks = []; let offset = 8, width, height, ended = false;
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset), type = bytes.toString('ascii', offset + 4, offset + 8);
    if (length > bytes.length - offset - 12) fail('ภาพลายเซ็นเสียหาย');
    const body = bytes.subarray(offset + 8, offset + 8 + length);
    let crc = 0xffffffff;
    for (const byte of bytes.subarray(offset + 4, offset + 8 + length)) { crc ^= byte; for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0); }
    if (((crc ^ 0xffffffff) >>> 0) !== bytes.readUInt32BE(offset + 8 + length)) fail('ภาพลายเซ็นเสียหาย');
    if (offset === 8 && type !== 'IHDR') fail('ภาพลายเซ็นไม่ถูกต้อง');
    if (type === 'IHDR') {
      if (width || length !== 13) fail('ภาพลายเซ็นไม่ถูกต้อง');
      width = body.readUInt32BE(0); height = body.readUInt32BE(4);
      if (width < 50 || width > 1600 || height < 20 || height > 600 || body[8] !== 8 || body[9] !== 6 || body[10] || body[11] || body[12]) fail('ขนาดหรือรูปแบบลายเซ็นไม่รองรับ');
    } else if (type === 'IDAT') chunks.push(body);
    else if (type === 'IEND') { if (length !== 0 || offset + 12 !== bytes.length) fail('ภาพลายเซ็นไม่ถูกต้อง'); ended = true; break; }
    else if (!Object.hasOwn({ sRGB: 1, gAMA: 4, cHRM: 32, pHYs: 9 }, type)
      || length !== { sRGB: 1, gAMA: 4, cHRM: 32, pHYs: 9 }[type]) fail('รูปแบบภาพลายเซ็นไม่รองรับ');
    offset += length + 12;
  }
  if (!ended || !chunks.length) fail('ภาพลายเซ็นไม่สมบูรณ์');
  const stride = width * 4, expected = (stride + 1) * height;
  let data; try { data = inflateSync(Buffer.concat(chunks), { maxOutputLength: expected }); } catch { fail('ภาพลายเซ็นไม่ถูกต้อง'); }
  if (data.length !== expected) fail('ภาพลายเซ็นไม่ถูกต้อง');
  let previous = Buffer.alloc(stride), ink = 0;
  for (let y = 0; y < height; y++) {
    const filter = data[y * (stride + 1)], row = Buffer.from(data.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    if (filter > 4) fail('ภาพลายเซ็นไม่ถูกต้อง');
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? row[x - 4] : 0, b = previous[x], c = x >= 4 ? previous[x - 4] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const predictor = filter === 1 ? a : filter === 2 ? b : filter === 3 ? Math.floor((a + b) / 2) : filter === 4 ? pa <= pb && pa <= pc ? a : pb <= pc ? b : c : 0;
      row[x] = (row[x] + predictor) & 255;
    }
    for (let x = 0; x < stride; x += 4) if (row[x + 3] > 60 && Math.min(row[x], row[x + 1], row[x + 2]) < 180) ink++;
    previous = row;
  }
  if (ink < 30) fail('กรุณาวาดลายเซ็นก่อนบันทึก');
  return bytes;
}
async function sign(filled, png, signerName, time) {
  if (typeof signerName !== 'string' || !signerName.trim() || signerName.length > 150 || /[\u0000-\u001f\u007f]/u.test(signerName)) fail('กรุณาระบุชื่อผู้ลงนาม');
  const { pdf, lib, font } = await load(filled), page = pdf.getPage(0), image = await pdf.embedPng(png), area = template.signature;
  const scale = Math.min(area.width / image.width, area.height / image.height), width = image.width * scale, height = image.height * scale;
  page.drawImage(image, { x: area.x + (area.width - width) / 2, y: area.y + (area.height - height) / 2, width, height });
  draw(pdf, page, template.signer, signerName.trim(), 15, font, lib);
  const date = new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'long', year: 'numeric' }).format(time);
  draw(pdf, page, template.signed_date, date, 15, font, lib);
  return Buffer.from(await pdf.save({ addDefaultPage: false }));
}
module.exports = { original, validate, fill, signaturePng, sign };
