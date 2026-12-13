// S04/S19 contract/display validation. Scores are computed only by the existing NLP service.
const { NlpMatchingResponseError } = require('./nlpMatching.client');
const COMBINED_WEIGHTS = Object.freeze({ profile: 0.30, resume: 0.70 });
const COMPONENT_WEIGHTS = { profile: { skills: 0.70, semantic: 0.30 }, resume: { skills: 0.45, title: 0.35, semantic: 0.20 } };
const finite = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
const names = values => Array.isArray(values) && values.every(value => typeof value === 'string' && value.length <= 255);
const sameWeights = (value, expected) => value && Object.keys(value).length === Object.keys(expected).length && Object.entries(expected).every(([key, weight]) => value[key] === weight);
function validateHybridAnalysis(analysis) {
  const expected = analysis?.mode === 'combined' ? COMBINED_WEIGHTS : analysis?.mode === 'skills' ? { profile: 1 } : analysis?.mode === 'resume' ? { resume: 1 } : null;
  if (!expected || !sameWeights(analysis.weights, expected) || analysis.algorithm !== 'normalized skills + desired job title + local semantic (hybrid.local.v1)'
    || analysis.model?.name !== 'intfloat/multilingual-e5-small' || analysis.model.local_only !== true || typeof analysis.model.available !== 'boolean'
    || analysis.missing_component_policy !== 'keep_nominal_weights_missing_contributes_zero_no_renormalization'
    || !names(analysis.normalized_skills?.profile) || !names(analysis.normalized_skills?.resume) || !names(analysis.target_titles)
    || !Array.isArray(analysis.limitations) || !analysis.limitations.every(value => typeof value === 'string')
    || !sameWeights(analysis.component_weights?.profile, COMPONENT_WEIGHTS.profile) || !sameWeights(analysis.component_weights?.resume, COMPONENT_WEIGHTS.resume)) throw new NlpMatchingResponseError();
}
function validateHybridMatch(match, analysis) {
  const breakdown = match.breakdown;
  if (!sameWeights(breakdown?.source_weights, analysis.weights) || !names(match.matched_skills) || !names(match.unmatched_skills)
    || !breakdown.sources || Object.keys(breakdown.sources).length !== Object.keys(analysis.weights).length) throw new NlpMatchingResponseError();
  let total = 0;
  for (const [key, weight] of Object.entries(analysis.weights)) {
    const source = breakdown.sources[key], expected = COMPONENT_WEIGHTS[key];
    if (!source || !finite(source.score) || !source.components || Object.keys(source.components).length !== Object.keys(expected).length
      || !names(source.matched_skills) || !names(source.unmatched_skills)) throw new NlpMatchingResponseError();
    let sum = 0;
    for (const [name, nominal] of Object.entries(expected)) {
      const item = source.components[name];
      if (!item || item.weight !== nominal || typeof item.available !== 'boolean'
        || item.effective_weight !== (item.available ? nominal : 0) || !finite(item.contribution)
        || (item.available ? !finite(item.score) || Math.abs(item.contribution - item.score * nominal) > 0.000002 : item.score !== null || item.contribution !== 0)) throw new NlpMatchingResponseError();
      sum += item.contribution;
    }
    if (Math.abs(sum - source.score) > 0.00001) throw new NlpMatchingResponseError();
    total += weight * source.score;
  }
  if (Math.abs(total - match.score) > 0.00011) throw new NlpMatchingResponseError();
}
function describeAnalysis({ candidate, topK, minScore, jobCount }) {
  const mode = candidate.mode === 'combined' && (!candidate.profile_text || !candidate.resume_text)
    ? candidate.profile_text ? 'skills' : 'resume' : candidate.mode;
  return { mode, requested_mode: candidate.mode, computed: false,
    algorithm: 'normalized skills + desired job title + local semantic (hybrid.local.v1)',
    weights: mode === 'combined' ? { ...COMBINED_WEIGHTS } : { [mode === 'skills' ? 'profile' : 'resume']: 1 },
    component_weights: COMPONENT_WEIGHTS, top_k: topK, min_score: minScore, candidate_job_count: jobCount,
    resume_status: candidate.resume_status, fallback_reason: null,
    model: { name: 'intfloat/multilingual-e5-small', available: false, local_only: true, status: 'not_called_no_jobs' },
    limitations: ['ยังไม่มีประกาศที่พร้อมวิเคราะห์ จึงยังไม่ได้สกัดหลักฐานหรือคำนวณคะแนน'] };
}
function explainJob(match, analysis) {
  return { kind: 'hybrid_evidence_and_score_breakdown',
    reason: 'คำนวณจากหลักฐานทักษะ ตำแหน่งที่ระบุว่าสนใจ และแนวคิดทางเทคนิคที่อนุญาตตามน้ำหนักจริง ไม่ใช้ประวัติการศึกษา/งานหรือข้อมูลส่วนตัว',
    exact_skill_matches: (match.matched_skills || []).map(skill_name => ({ skill_name })),
    other_computer_skills: (match.unmatched_skills || []).map(skill_name => ({ skill_name })),
    limitations: analysis.limitations };
}
module.exports = { describeAnalysis, explainJob, validateHybridAnalysis, validateHybridMatch, COMBINED_WEIGHTS };
