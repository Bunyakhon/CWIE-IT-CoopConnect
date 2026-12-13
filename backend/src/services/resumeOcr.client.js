const { getNlpMatchingConfig } = require("../config/nlp");

const OCR_TIMEOUT_MS = Number(process.env.NLP_OCR_TIMEOUT_MS) > 0
  ? Number(process.env.NLP_OCR_TIMEOUT_MS)
  : 20_000;

async function requestResumeText(pdfBytes, query = "") {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), OCR_TIMEOUT_MS);
  let failureCode = "CONNECTION_ERROR";
  try {
    const form = new FormData();
    form.append("file", new Blob([pdfBytes], { type: "application/pdf" }), "resume.pdf");
    const { baseUrl } = getNlpMatchingConfig();
    const response = await fetch(`${baseUrl}/api/v1/resume-ocr${query}`, {
      method: "POST",
      body: form,
      signal: controller.signal,
    });
    failureCode = "RESPONSE_ERROR";
    if (!response.ok) {
      console.warn("[Resume OCR]", { code: "HTTP_ERROR", status: response.status });
      return null;
    }
    const data = await response.json();
    return typeof data?.text === "string" ? data : null;
  } catch {
    console.warn("[Resume OCR]", { code: controller.signal.aborted ? "TIMEOUT" : failureCode });
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

const extractResumeWithOcr = async pdfBytes => (await requestResumeText(pdfBytes))?.text || '';
const extractResumeWithLayout = async pdfBytes => (await requestResumeText(pdfBytes, '?text_only=true'))?.text || '';

async function extractResumeLayout(pdfBytes) {
  const result = await requestResumeText(pdfBytes, '?layout=true');
  if (!result || result.text.length > 20_000) return null;
  const fields = result.resume_structured;
  if (!fields || Object.keys(fields).length !== 3 || !Array.isArray(fields.technical_skills)
    || fields.technical_skills.some(value => typeof value !== 'string' || value.length > 255)
    || typeof fields.job_title !== 'string' || fields.job_title.length > 255
    || typeof fields.about_me !== 'string' || fields.about_me.length > 8001
    || fields.technical_skills.join('').length + fields.job_title.length + fields.about_me.length > 20_000) return null;
  const diagnostics = result.layout_diagnostics;
  const counts = ['pages', 'headings', 'accepted_lines', 'rejected_lines'];
  const layoutDiagnostics = diagnostics && counts.every(key => Number.isInteger(diagnostics[key]) && diagnostics[key] >= 0)
    ? Object.fromEntries(counts.map(key => [key, diagnostics[key]])) : undefined;
  return { text: result.text, layout_diagnostics: layoutDiagnostics, resume_structured: {
    technical_skills: fields.technical_skills, job_title: fields.job_title, about_me: fields.about_me,
  } };
}

module.exports = { extractResumeWithOcr, extractResumeWithLayout, extractResumeLayout };
