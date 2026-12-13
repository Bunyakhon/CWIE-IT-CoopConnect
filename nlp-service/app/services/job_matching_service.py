"""S04/S19 hybrid ranking over allowlisted evidence, with deterministic degradation."""
from app.nlp.matching.evidence import (
    RELATIONS, ROLES, job_evidence, normalized_title_score, profile_evidence, resume_evidence, structured_resume_evidence,
)
from app.nlp.matching.local_semantic import CALIBRATION, encode_pairs
from app.schemas.job_matching import JobMatchRequest, JobMatchResponse, JobMatchResult

PROFILE_WEIGHT = 0.30
RESUME_WEIGHT = 0.70
PROFILE_COMPONENTS = {"skills": 0.70, "semantic": 0.30}
RESUME_COMPONENTS = {"skills": 0.45, "title": 0.35, "semantic": 0.20}
EXCLUDED = ["education", "major", "GPAX", "work experience", "projects", "portfolio", "certifications", "personal/contact information"]


def _component(score, weight, available):
    return {"score": round(score, 6) if available else None, "weight": weight,
            "effective_weight": weight if available else 0.0,
            "contribution": round(score * weight, 6) if available else 0.0,
            "available": bool(available)}


def _score(source, job, weights, semantic_scores, model):
    matched = sorted(set(source['skills']) & set(job['skills']))
    skills_available = bool(source['skills'] and job['skills'])
    coverage = len(matched) / len(job['skills']) if skills_available else 0.0
    components = {'skills': _component(coverage, weights['skills'], skills_available)}
    pair = (source['semantic_text'], job['semantic_text'])
    semantic_available = bool(pair[0] and pair[1] and model['available'] and pair in semantic_scores)
    components['semantic'] = _component(semantic_scores.get(pair, 0.0), weights['semantic'], semantic_available)
    if 'title' in weights:
        title_available = bool(source['target_titles'] and job['titles'])
        title_scores = []
        for target in source['target_titles']:
            for title in job['titles']:
                lexical = normalized_title_score(target, title)
                # Opposing explicit specializations are not made equivalent by generic embedding similarity.
                conflict = {ROLES[target][1], ROLES[title][1]} == {'frontend', 'backend'}
                semantic = semantic_scores.get((target, title), 0.0) if not conflict else 0.0
                title_scores.append(max(lexical, semantic))
        components['title'] = _component(max(title_scores, default=0.0), weights['title'], title_available)
    # Do not redistribute missing weights. In particular, no skills => no skills contribution.
    total = sum(item['contribution'] for item in components.values())
    return {'score': round(total, 6), 'components': components,
            'available_weight': round(sum(item['effective_weight'] for item in components.values()), 6),
            'missing_components': [key for key, value in components.items() if not value['available']],
            'matched_skills': matched,
            'unmatched_skills': sorted(set(job['skills']) - set(source['skills'])),
            'job_skill_count': len(job['skills'])}


def match_jobs(request: JobMatchRequest) -> JobMatchResponse:
    candidate = request.candidate
    profile = profile_evidence(candidate.profile_skills, candidate.profile_text) if candidate.mode != 'resume' else {'skills': [], 'semantic_text': '', 'unrecognized_skill_count': 0}
    resume = {'skills': [], 'semantic_text': '', 'target_titles': [], 'sections': [], 'ignored_lines': 0}
    if candidate.mode != 'skills':
        if candidate.resume_structured is not None:
            structured = candidate.resume_structured
            resume = structured_resume_evidence(structured.technical_skills, structured.job_title, structured.about_me)
        else:
            resume = resume_evidence(candidate.resume_text)
    has_profile = bool(profile['skills'] or profile['semantic_text'])
    has_resume = bool(resume['skills'] or resume['semantic_text'] or resume['target_titles'])
    mode, fallback = candidate.mode, None
    if mode == 'combined':
        if has_profile and not has_resume:
            mode = 'skills'
            fallback = 'resume_no_allowed_evidence' if candidate.resume_text else 'resume_' + candidate.resume_status
        elif has_resume and not has_profile:
            mode, fallback = 'resume', 'profile_no_allowed_evidence' if candidate.profile_text else 'profile_missing'
    source_weights = {'profile': PROFILE_WEIGHT, 'resume': RESUME_WEIGHT} if mode == 'combined' else {'profile' if mode == 'skills' else 'resume': 1.0}
    jobs = [job_evidence(job.title, job.description) for job in request.jobs]
    pairs = []
    for job in jobs:
        for name, source in [('profile', profile), ('resume', resume)]:
            if name not in source_weights:
                continue
            if source['semantic_text'] and job['semantic_text']:
                pairs.append((source['semantic_text'], job['semantic_text']))
        if 'resume' in source_weights:
            pairs.extend((target, title) for target in resume['target_titles'] for title in job['titles'])
    semantic_scores, model = encode_pairs(pairs)
    analysis = {
        'mode': mode, 'requested_mode': candidate.mode, 'computed': bool(jobs),
        'fallback_reason': fallback, 'resume_status': candidate.resume_status,
        'algorithm': 'normalized skills + desired job title + local semantic (hybrid.local.v1)',
        'weights': source_weights, 'component_weights': {'profile': PROFILE_COMPONENTS, 'resume': RESUME_COMPONENTS},
        'model': model, 'calibration': CALIBRATION,
        'missing_component_policy': 'keep_nominal_weights_missing_contributes_zero_no_renormalization',
        'title_method': 'max(exact alias=1, related role family=0.6, calibrated E5); conflicting frontend/backend=0',
        'skills_method': 'candidate evidence intersection / all recognized job skills; no inferred prerequisites or proficiency weighting',
        'score_name': 'Job Compatibility Score', 'score_range': [0, 1],
        'top_k': request.options.top_k, 'min_score': request.options.min_score,
        'candidate_job_count': len(jobs), 'excluded_sources': EXCLUDED,
        'candidate_has_evidence': has_profile or has_resume,
        'normalized_skills': {'profile': profile['skills'], 'resume': resume['skills']},
        'target_titles': resume['target_titles'],
        'resume_extraction': {**{key: resume[key] for key in ['sections', 'ignored_lines']}, 'layout': candidate.resume_layout},
        'unrecognized_profile_skill_count': profile['unrecognized_skill_count'],
        'relationship_groups': {key: [skill for skill in group if skill in set(profile['skills'] + resume['skills'])] for key, group in RELATIONS.items()},
        'limitations': [
            'คะแนนเป็นดัชนีความเข้ากันได้จากหลักฐาน ไม่ใช่โอกาสได้งานหรือผลตัดสินคุณสมบัติ',
            'รับเฉพาะส่วน Resume ที่ระบุหัวข้อ Skills/About Me/ตำแหน่งที่สนใจชัดเจน; ส่วนที่แยกไม่ได้จะไม่ใช้',
            'Semantic ใช้เฉพาะชื่อทักษะและแนวคิดทางเทคนิคที่ตรวจพบจากส่วนที่อนุญาต ไม่ส่งประวัติหรือ Resume ทั้งฉบับเข้าโมเดล',
            'Alias/role/concept catalog มีขอบเขต; คำที่ไม่รู้จักไม่ถูกเดาเป็นทักษะหรือเป้าหมายตำแหน่ง',
            'ทักษะในประกาศเป็นหลักฐานข้อความ ไม่ใช่ Required Skills ที่บันทึกหรือรับรองโดยบริษัท',
            'องค์ประกอบที่ขาดมีค่า 0 ตามน้ำหนักเดิม ไม่แจกน้ำหนักให้ส่วนที่เหลือ; ไม่มีทักษะ Resume จึงได้ไม่เกิน 55%',
            'จุดอ้างอิง cosine 0.70→0 และ 1.00→1 เป็นวิธีแปลงค่าที่กำหนดชัดเจน ยังไม่ได้ fit ด้วยผลรับงานจริง',
            'โมเดลไม่พร้อม: ใช้ชื่อทักษะ/ตำแหน่งที่ normalize ได้เท่านั้น ส่วน Semantic เป็น 0 โดยไม่เพิ่มน้ำหนักส่วนอื่น',
            'สกัดข้อความ Resume ตามขอบเขต 20,000 ตัวอักษรเดิม; ไม่ใช้ระดับ proficiency เพิ่มคะแนน; E5 จำกัด 512 tokens ต่อข้อความ',
        ],
    }
    matches = []
    for posting, job in zip(request.jobs, jobs):
        sources = {}
        if 'profile' in source_weights:
            sources['profile'] = _score(profile, job, PROFILE_COMPONENTS, semantic_scores, model)
        if 'resume' in source_weights:
            sources['resume'] = _score(resume, job, RESUME_COMPONENTS, semantic_scores, model)
        score = sum(source_weights[key] * value['score'] for key, value in sources.items())
        if score < request.options.min_score:
            continue
        matched = sorted(set(skill for source in sources.values() for skill in source['matched_skills']))
        matches.append({'job_posting_id': str(posting.job_posting_id), 'score': round(score, 4),
                        'breakdown': {'source_weights': source_weights, 'sources': sources},
                        'matched_skills': matched, 'unmatched_skills': sorted(set(job['skills']) - set(matched))})
    matches.sort(key=lambda match: (-match['score'], match['job_posting_id']))
    return JobMatchResponse(matches=[JobMatchResult(**match, rank=index) for index, match in enumerate(matches[:request.options.top_k], start=1)], analysis=analysis)
