const { PDFParse } = require("pdf-parse");

function normalizeExtractedText(value) {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isUsableResumeText(value) {
  const text = normalizeExtractedText(value);
  const meaningful = (text.match(/[A-Za-z0-9\u0E00-\u0E7F]/g) || []).length;
  return text.length >= 80 && meaningful >= 60;
}

function normalizeResumeSections(value) {
  return typeof value === 'string' ? value.normalize('NFKC').replace(/[\u200B\uFEFF\u00AD]/g, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim() : '';
}

async function extractResumeText(source, { preserveLines = false, nativeLayout = true } = {}) {
  if (nativeLayout && preserveLines && Buffer.isBuffer(source)) {
    const sorted = await require('./resumeOcr.client').extractResumeWithLayout(source);
    if (isUsableResumeText(sorted)) return normalizeResumeSections(sorted);
  }
  let parser;
  try {
    parser = Buffer.isBuffer(source)
      ? new PDFParse({ data: source })
      : new PDFParse({ url: source });
    const result = await parser.getText();
    return (preserveLines ? normalizeResumeSections : normalizeExtractedText)(result?.text);
  } catch {
    return "";
  } finally {
    try {
      if (parser) await parser.destroy();
    } catch {
      // Parser cleanup must not turn an extraction fallback into a request error.
    }
  }
}

module.exports = { extractResumeText, normalizeExtractedText, normalizeResumeSections, isUsableResumeText };
