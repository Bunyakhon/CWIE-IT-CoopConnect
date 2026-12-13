const {
  Company,
  JobPosting,
  JobPostingWorkMode,
  Student,
  StudentProfile,
  StudentSkill,
} = require("../models");
const {
  NlpMatchingResponseError,
  requestJobMatches,
} = require("../services/nlpMatching.client");
const { isUsableResumeText, extractResumeText } = require("../services/resumeText.service");
const { publishedJobWhere } = require("../services/jobEligibility");
const { Op } = require("sequelize");
const { jobDisplayInformation, companyVisibilityWhere } = require("../services/internthDevelopmentData");
const { jobSearchConditions } = require("../services/jobSearchFilters");
const { matchingSource, readMatchingStudent } = require("../services/jobMatchingProfile.service");
const { describeAnalysis, explainJob, validateHybridAnalysis, validateHybridMatch } = require("../services/jobMatchingExplanation.service");

const SCHEMA_VERSION = "job-matching.v2";
const TOP_K = 10;
const MIN_SCORE = 0.05;

function normalizedText(...values) {
  return values
    .filter((value) => typeof value === "string" && value.trim())
    .map((value) => value.trim())
    .join(" ");
}

function cleanCandidatePart(value) {
  return typeof value === "string"
    ? value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim()
    : "";
}

// Preserve section boundaries for privacy-aware NLP parsing; never flatten a CV.
function resumeCandidatePart(value) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ').replace(/\r\n?/g, '\n').trim().slice(0, 20_000) : '';
}

function createCandidateSources(student, resumeText = "") {
  const saved = matchingSource(student);
  // The engine accepts text, not proficiency weights. Include saved skill names
  // once; preserve proficiency separately for display without inventing scores.
  const computerNames = [...new Set(saved.computer_skills.map((skill) => cleanCandidatePart(skill.skill_name)))];
  return {
    profile: normalizedText(...computerNames, cleanCandidatePart(saved.related_skills)).slice(0, 20_000),
    resume: resumeCandidatePart(resumeText),
  };
}

function createCandidateText(student, resumeText = "") {
  const { profile, resume } = createCandidateSources(student, resumeText);
  return [profile, resume].filter(Boolean).join(" ");
}

async function readStudentResumeState(studentId, StudentFileModel, { recoverLayout = true } = {}) {
  if (!StudentFileModel) return { text: "", status: "missing" };
  const file = await StudentFileModel.findOne({
    where: { student_id: studentId, file_type: "resume" },
    attributes: ["id", "storage_path", "updatedAt", "extracted_text", "extraction_status"],
    order: [["updatedAt", "DESC"], ["id", "DESC"]],
  });
  if (!file) return { text: "", status: "missing" };
  const revision=require('node:crypto').createHash('sha256').update(JSON.stringify([file.id,file.storage_path,file.updatedAt,file.extraction_status])).digest('hex');

  try {
    const resume = typeof file.get === "function" ? file.get({ plain: true }) : file;
    const builderSource = require('../services/resumeBuilderSource.service');
    const chosen = await builderSource.active(require('../models'), studentId);
    if (chosen && chosen.selected_file_id === resume.id && chosen.selected_storage_path === resume.storage_path) {
      return { text: builderSource.text(chosen.selected_data.resume_data), revision, layout: 'builder_structured', status: 'ready',
        structured: builderSource.structured(chosen.selected_data.resume_data), origin: { kind: 'builder', id: chosen.id, revision: chosen.selected_version } };
    }
    if (resume.extraction_status !== "ready") return { text: "", revision, status: ["pending", "failed"].includes(resume.extraction_status) ? resume.extraction_status : "invalid" };
    let extractedText = resumeCandidatePart(resume.extracted_text);
    let layout = extractedText.includes('\n') ? 'section_lines' : 'legacy_flat_text';
    let structured;
    if (recoverLayout) {
      // Multiline legacy text can also follow PDF drawing order rather than layout.
      // Recover from the owner's existing private PDF, read-only.
      // Do not mutate its metadata/version or revive a deleted/replaced Resume.
      try {
        const absolute = await require('../services/studentResume.service').ownedPath(studentId, resume.storage_path);
        const stat = await require('node:fs/promises').stat(absolute);
        if (stat.size <= 10 * 1024 * 1024) {
          const bytes = await require('node:fs/promises').readFile(absolute);
          const native = await require('../services/resumeOcr.client').extractResumeLayout(bytes);
          let recovered = native?.text;
          if (!isUsableResumeText(recovered)) recovered = await extractResumeText(bytes, { preserveLines: true, nativeLayout: false });
          if (!isUsableResumeText(recovered)) recovered = await require('../services/resumeOcr.client').extractResumeWithOcr(bytes);
          if (isUsableResumeText(recovered) && recovered.includes('\n')) { extractedText = resumeCandidatePart(recovered); layout = 'recovered_private_pdf'; }
          if (native && isUsableResumeText(native.text)) {
            extractedText = resumeCandidatePart(native.text);
            structured = native.resume_structured;
            layout = 'private_pdf_structured';
          }
        }
      } catch { /* Conservative parser will ignore unclassified legacy text; no unsafe whole-CV fallback. */ }
    }
    return isUsableResumeText(extractedText) ? { text: extractedText, revision, layout, status: "ready", ...(structured ? { structured } : {}) } : { text: "", revision, layout, status: "invalid" };
  } catch {
    console.warn("Resume text is unavailable for matching");
    return { text: "", revision, status: "invalid" };
  }
}

async function readStudentResume(studentId, StudentFileModel) {
  return (await readStudentResumeState(studentId, StudentFileModel)).text;
}

function toPlainJob(job) {
  return typeof job?.get === "function" ? job.get({ plain: true }) : job;
}

function normalizeJobs(jobPostings) {
  return jobPostings.map((jobPosting) => {
    const job = toPlainJob(jobPosting);
    return {
      job_posting_id: job.id,
      title: job.title,
      description: (job.description || '').slice(0, 20_000),
    };
  });
}

function validateNlpResponse(response, jobIds) {
  if (
    !response ||
    response.schema_version !== SCHEMA_VERSION ||
    !Array.isArray(response.matches) ||
    response.matches.length > TOP_K
  ) {
    throw new NlpMatchingResponseError();
  }

  validateHybridAnalysis(response.analysis);
  const seenIds = new Set();
  let previousMatch;

  response.matches.forEach((match, index) => {
    if (
      !match ||
      typeof match.job_posting_id !== "string" ||
      !jobIds.has(match.job_posting_id) ||
      seenIds.has(match.job_posting_id) ||
      typeof match.score !== "number" ||
      !Number.isFinite(match.score) ||
      match.score < MIN_SCORE ||
      match.score > 1 ||
      Number(match.score.toFixed(4)) !== match.score ||
      !Number.isInteger(match.rank) ||
      match.rank !== index + 1
    ) {
      throw new NlpMatchingResponseError();
    }

    if (
      previousMatch &&
      (match.score > previousMatch.score ||
        (match.score === previousMatch.score &&
          match.job_posting_id < previousMatch.job_posting_id))
    ) {
      throw new NlpMatchingResponseError();
    }

    validateHybridMatch(match, response.analysis);
    seenIds.add(match.job_posting_id);
    previousMatch = match;
  });

  return response.matches;
}

function enrichMatches(matches, jobPostings, database = JobPosting.sequelize) {
  const jobsById = new Map(
    jobPostings.map((jobPosting) => {
      const job = toPlainJob(jobPosting);
      return [job.id, job];
    }),
  );

  return matches.map((match) => {
    const job = jobsById.get(match.job_posting_id);
    return {
      job_posting_id: match.job_posting_id,
      score: match.score,
      rank: match.rank,
      ...(match.breakdown ? { score_breakdown: match.breakdown, matched_skills: match.matched_skills, unmatched_skills: match.unmatched_skills } : {}),
      title: job.title,
      description: job.description,
      category: job.category,
      quota: job.quota,
      capacity: job.capacity,
      compensation_text: job.compensation_text,
      work_days_per_week: job.work_days_per_week,
      company: {
        id: job.company?.id || null,
        name: job.company?.name || null,
        province: job.company?.province || null,
      },
      ...jobDisplayInformation(job, database),
      selectable: !!job.capacity && job.capacity.remaining > 0,
      workModes: (job.workModes || []).map((workMode) => ({
        mode: workMode.mode,
      })),
    };
  });
}

function createJobMatchingHandler(dependencies = {}) {
  const StudentModel = dependencies.StudentModel || Student;
  const JobPostingModel = dependencies.JobPostingModel || JobPosting;
  const callNlp = dependencies.callNlp || requestJobMatches;
  const StudentFileModel = dependencies.StudentFileModel || require("../models").StudentFile;

  return async function getMyJobMatches(req, res) {
    res.set("Cache-Control", "private, no-store");
    try {
      const source = req.query?.source;
      if (source !== undefined && source !== "skills" && source !== "resume") {
        return res.status(400).json({
          message: "Matching source must be skills or resume",
          code: "MATCH_SOURCE_INVALID",
        });
      }

      // Read saved profile data for transparent display even in Resume mode;
      // the Resume candidate below remains Resume text only.
      const student = await readMatchingStudent(req.user.id, {
          StudentModel, StudentProfileModel: dependencies.StudentProfileModel || StudentProfile,
          StudentSkillModel: dependencies.StudentSkillModel || StudentSkill,
        });

      if (!student) {
        return res.status(404).json({
          message: "Student was not found",
          code: "MATCH_STUDENT_NOT_FOUND",
        });
      }

      const savedSource = matchingSource(student);
      const sourcePayload = { matching_source: savedSource };

      const resumeState = source === "skills"
        ? { text: "", status: "not_requested" }
        : await readStudentResumeState(req.user.id, StudentFileModel);
      const { profile: profileText, resume } = createCandidateSources(student, resumeState.text);

      if (source === "skills") {
        if (!profileText) {
          return res.status(422).json({
            message: "Please save computer skills or related skills before matching by skills",
            code: "MATCH_PROFILE_TEXT_REQUIRED",
          });
        }
      } else if (source === "resume") {
        if (!resume) {
          return res.status(422).json({
            message: "Please upload a readable Resume before matching by Resume",
            code: "MATCH_RESUME_TEXT_REQUIRED",
            resume_status: resumeState.status,
          });
        }
      } else {
        const candidateText = profileText || resume;
        if (!candidateText) {
          return res.status(422).json({
            message: "Saved skills or a readable Resume are required for matching",
            code: "MATCH_CANDIDATE_TEXT_REQUIRED",
            resume_status: resumeState.status,
          });
        }
      }

      const candidate = { mode: source || 'combined',
        profile_text: source === 'resume' ? '' : profileText,
        profile_skills: source === 'resume' ? [] : savedSource.computer_skills.map(skill => skill.skill_name),
        resume_text: source === 'skills' ? '' : resume, resume_status: resumeState.status, resume_layout: resumeState.layout || 'not_used',
        ...(resumeState.structured ? { resume_structured: resumeState.structured } : {}) };

      const jobQuery = {
        attributes: [
          "id",
          "title",
          "description",
          "category",
          "quota",
          "compensation_text",
          "work_days_per_week",
        ],
        include: [
          {
            model: dependencies.CompanyModel || Company,
            as: "company",
            where: companyVisibilityWhere(JobPostingModel.sequelize),
            attributes: ["id", "name", "province", "email", "email_verified_at", "phone", "address_no", "moo", "subdistrict", "district"],
            required: true,
          },
          {
            model: dependencies.JobPostingWorkModeModel || JobPostingWorkMode,
            as: "workModes",
            attributes: ["mode"],
            required: false,
          },
        ],
      };
      const jobPostings = await require('../services/jobCapacity.service').attachCapacity(require('../models'), await JobPostingModel.findAll({ ...jobQuery, where: publishedJobWhere(new Date(), JobPostingModel.sequelize) }));
      let analysis = describeAnalysis({ candidate, topK: TOP_K, minScore: MIN_SCORE, jobCount: jobPostings.length });
      // Retain the response key for compatibility; browsing has its own endpoint.
      const developmentPayload = { development_listings: [] };

      if (!jobPostings.length) {
        return res.status(200).json({ matches: [], ...developmentPayload, ...sourcePayload, matching_analysis: analysis });
      }

      const response = await callNlp({
        schema_version: SCHEMA_VERSION,
        candidate,
        jobs: normalizeJobs(jobPostings),
        options: { top_k: TOP_K, min_score: MIN_SCORE },
      });
      // Deletion/replacement/extraction during NLP must not return stale Resume evidence.
      if(source!=='skills' && (await readStudentResumeState(req.user.id,StudentFileModel,{recoverLayout:false})).revision!==resumeState.revision){
        return res.status(409).json({code:'MATCH_SOURCE_CHANGED',message:'Resume เปลี่ยนระหว่างวิเคราะห์ กรุณาเลือกโหมดและวิเคราะห์ใหม่'});
      }
      const matches = validateNlpResponse(
        response,
        new Set(jobPostings.map((jobPosting) => toPlainJob(jobPosting).id)),
      );

      analysis = response.analysis;
      if (resumeState.origin) analysis.resume_origin = resumeState.origin;
      if (analysis.candidate_job_count !== jobPostings.length || analysis.top_k !== TOP_K || analysis.min_score !== MIN_SCORE || analysis.requested_mode !== candidate.mode
        || (candidate.mode !== 'combined' && analysis.mode !== candidate.mode)) throw new NlpMatchingResponseError();
      const explainedMatches = enrichMatches(matches, jobPostings, JobPostingModel.sequelize).map(match => ({ ...match,
        explanation: explainJob(match, analysis),
      }));
      return res.status(200).json({ matches: explainedMatches, ...developmentPayload, ...sourcePayload, matching_analysis: analysis });
    } catch (error) {
      if (error?.status === 503 || error?.status === 504 || error?.status === 502) {
        return res.status(error.status).json({
          message: error.message,
          code: error.code,
        });
      }

      console.error("Unable to get job matches");
      return res.status(500).json({
        message: "Unable to get job matches",
        code: "JOB_MATCHING_INTERNAL_ERROR",
      });
    }
  };
}

const getMyJobMatches = createJobMatchingHandler();

async function listPublishedJobs(req, res) {
  res.set("Cache-Control", "private, no-store");
  try {
    const page = /^\d+$/.test(req.query.page || "") ? Math.min(1000, Math.max(1, Number(req.query.page))) : 1;
    const limit = 12;
    const conditions = [publishedJobWhere(), ...jobSearchConditions(req.query)];
    if (req.query.company_id !== undefined) conditions.push({ company_id: require('../validators/roleWorkflow.validator').uuid(req.query.company_id, 'company_id') });
    const result = await JobPosting.findAndCountAll({
      where: { [Op.and]: conditions },
      attributes: ["id", "title", "company_id", "description", "category", "quota", "compensation_text", "work_days_per_week"],
      include: [{ model: Company, as: "company", required: true, where: companyVisibilityWhere(JobPosting.sequelize),
        attributes: ["id", "name", "province", "email", "email_verified_at", "phone", "address_no", "moo", "subdistrict", "district"] },
      { model: JobPostingWorkMode, as: "workModes", attributes: ["mode"], separate: true }],
      order: [["published_at", "DESC"], ["id", "ASC"]], limit, offset: (page - 1) * limit,
    });
    const rows = await require('../services/jobCapacity.service').attachCapacity(require('../models'), result.rows);
    const jobs = enrichMatches(rows.map(job => ({ job_posting_id: job.id })), rows);
    return res.json({ jobs, page, limit, total: result.count });
  } catch (error) {
    if (error.code === "JOB_FILTER_INVALID" || error.status === 400) return res.status(400).json({ message: error.message, code: 'JOB_FILTER_INVALID' });
    return res.status(500).json({ message: "ไม่สามารถค้นหาประกาศงานได้ กรุณาลองใหม่" });
  }
}

async function getMyJobMatchingSource(req, res) {
  res.set("Cache-Control", "private, no-store");
  try {
    const student = await readMatchingStudent(req.user.id, {
      StudentModel: Student, StudentProfileModel: StudentProfile, StudentSkillModel: StudentSkill,
    });
    if (!student) return res.status(404).json({ message: "Student was not found", code: "MATCH_STUDENT_NOT_FOUND" });
    return res.json({ matching_source: matchingSource(student) });
  } catch {
    return res.status(500).json({ message: "Unable to load saved matching skills", code: "MATCH_SOURCE_LOAD_FAILED" });
  }
}

module.exports = {
  MIN_SCORE,
  SCHEMA_VERSION,
  TOP_K,
  createCandidateSources,
  createCandidateText,
  createJobMatchingHandler,
  enrichMatches,
  getMyJobMatches,
  getMyJobMatchingSource,
  listPublishedJobs,
  normalizeJobs,
  readStudentResume,
  readStudentResumeState,
  validateNlpResponse,
};
