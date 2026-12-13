const { Op } = require('sequelize');
const { object } = require('../validators/roleWorkflow.validator');
const { publishedJobWhere } = require('./jobEligibility');
const { companyVisibilityWhere, JOB_IDS, COMPANY_IDS } = require('./internthDevelopmentData');
const { jobSearchConditions, CATEGORIES } = require('./jobSearchFilters');
const { attachCapacity } = require('./jobCapacity.service');

const MODES = [...require('../validators/jobSubmission.validator').WORK_MODES];
const PAGE_SIZE = 12;
const invalid = () => { throw Object.assign(new Error('ตัวกรองค้นหาประกาศไม่ถูกต้อง'), { status: 400 }); };
const pattern = value => `%${value.replace(/[\\%_]/g, '\\$&')}%`;
function publicJobFilters(query = {}) {
  object(query, ['q', 'company', 'position', 'category', 'province', 'mode', 'days', 'compensation', 'page'], { empty: true });
  for (const [key, value] of Object.entries(query)) {
    const max = key === 'province' ? 100 : key === 'category' ? 64 : 255;
    if (typeof value !== 'string' || value.length > max || /[\u0000-\u001f\u007f]/u.test(value)) invalid();
  }
  if (query.mode && !MODES.includes(query.mode) || query.days && !/^[1-7]$/.test(query.days)
    || query.page !== undefined && !/^[1-9]\d{0,2}$|^1000$/.test(query.page)) invalid();
  const conditions = jobSearchConditions({ category: query.category, province: query.province });
  const q = query.q?.trim();
  if (q) conditions.push({ [Op.or]: [{ title: { [Op.iLike]: pattern(q) } }, { '$company.name$': { [Op.iLike]: pattern(q) } }] });
  for (const [key, field] of [['company', '$company.name$'], ['position', 'title'], ['compensation', 'compensation_text']]) {
    if (query[key]?.trim()) conditions.push({ [field]: { [Op.iLike]: pattern(query[key].trim()) } });
  }
  if (query.days) conditions.push({ work_days_per_week: Number(query.days) });
  return { conditions, mode: query.mode || '', page: Number(query.page || 1) };
}
function createPublicJobsService(m) {
  const database = m.sequelize;
  // Public recommendations never use the development sample dataset, even locally.
  const jobsWhere = now => ({ [Op.and]: [publishedJobWhere(now, database), { id: { [Op.notIn]: JOB_IDS } }] });
  const companiesWhere = () => ({ [Op.and]: [companyVisibilityWhere(database), { id: { [Op.notIn]: COMPANY_IDS } },
    { email: { [Op.notIRegexp]: '@([^@]*\\.)?(example\\.(com|org|net)|test|example|invalid|localhost)$' } }] });
  async function list(query = {}) {
    const f = publicJobFilters(query);
    return database.transaction({ isolationLevel: 'REPEATABLE READ', readOnly: true }, async transaction => {
      const include = [{ model: m.Company, as: 'company', required: true, where: companiesWhere(), attributes: ['id', 'name', 'province', 'district'] }];
      if (f.mode) include.push({ model: m.JobPostingWorkMode, as: 'workModes', required: true,
        attributes: [], where: { mode: f.mode }, duplicating: false });
      const result = await m.JobPosting.findAndCountAll({ where: { [Op.and]: [jobsWhere(new Date()), ...f.conditions] },
        attributes: ['id', 'title', 'category', 'quota', 'compensation_text', 'work_days_per_week', 'published_at'], include,
        distinct: true, subQuery: false, order: [['published_at', 'DESC'], ['id', 'ASC']],
        limit: PAGE_SIZE, offset: (f.page - 1) * PAGE_SIZE, transaction });
      const rows = await attachCapacity(m, result.rows, transaction);
      const modes = rows.length ? await m.JobPostingWorkMode.findAll({ where: { job_posting_id: { [Op.in]: rows.map(row => row.id) } },
        attributes: ['job_posting_id', 'mode'], order: [['mode', 'ASC']], raw: true, transaction }) : [];
      const jobs = rows.map(row => ({ id: row.id, title: row.title, category: row.category,
        company: { id: row.company.id, name: row.company.name, province: row.company.province, district: row.company.district },
        compensation_text: row.compensation_text, work_days_per_week: row.work_days_per_week,
        workModes: modes.filter(mode => mode.job_posting_id === row.id).map(mode => mode.mode),
        capacity: { total: row.capacity.total, remaining: row.capacity.remaining, availability: row.capacity.availability },
        status: row.capacity.remaining > 0 ? 'open' : 'full' }));
      return { jobs, pagination: { page: f.page, pageSize: PAGE_SIZE, totalItems: result.count, totalPages: Math.ceil(result.count / PAGE_SIZE) } };
    });
  }
  async function options() {
    const provinces = await m.Company.findAll({ attributes: ['province'], where: companiesWhere(),
      include: [{ model: m.JobPosting, as: 'jobPostings', required: true, attributes: [], where: jobsWhere(new Date()) }],
      group: ['Company.province'], order: [['province', 'ASC']], limit: 100, subQuery: false, raw: true });
    return { provinces: provinces.map(row => row.province).filter(Boolean), categories: CATEGORIES, modes: MODES };
  }
  return { list, options };
}
module.exports = { createPublicJobsService, publicJobFilters };
