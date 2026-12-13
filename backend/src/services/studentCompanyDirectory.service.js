const { Op, fn, col, where: sqlWhere } = require('sequelize');
const { object, uuid } = require('../validators/roleWorkflow.validator');
const { publishedJobWhere } = require('./jobEligibility');
const { companyVisibilityWhere, jobDisplayInformation } = require('./internthDevelopmentData');
const { jobSearchConditions, normalizeProvince } = require('./jobSearchFilters');
const { studentOwner, fail } = require('./studentPlacementAccess');
const COMPANY_FIELDS = ['id', 'name', 'province', 'district', 'email', 'email_verified_at', 'phone', 'address_no', 'moo', 'subdistrict'];
function filters(query = {}) {
  object(query, ['q', 'province', 'category', 'hiring', 'page'], { empty: true });
  jobSearchConditions({ q: query.q, province: query.province, category: query.category });
  if (query.hiring !== undefined && !['all', 'open'].includes(query.hiring)) fail(400, 'COMPANY_FILTER_INVALID', 'สถานะเปิดรับไม่ถูกต้อง');
  if (query.page !== undefined && (typeof query.page !== 'string' || !/^[1-9]\d{0,5}$/.test(query.page))) fail(400, 'COMPANY_PAGE_INVALID', 'หน้าไม่ถูกต้อง');
  return { q: (query.q || '').trim(), province: normalizeProvince(query.province), category: query.category || '', page: Number(query.page || 1) };
}
function createStudentCompanyDirectoryService(m) {
  const database = m.sequelize;
  const jobsWhere = (now, category = '') => ({ [Op.and]: [publishedJobWhere(now, database), ...(category ? [{ category }] : [])] });
  function directoryWhere(f) {
    const parts = [companyVisibilityWhere(database)];
    if (f.q) { const q = `%${f.q.replace(/[\\%_]/g, '\\$&')}%`; parts.push({ [Op.or]: ['name', 'province'].map(key => ({ [key]: { [Op.iLike]: q } })).concat([{ '$jobPostings.title$': { [Op.iLike]: q } }]) }); }
    if (f.province) {
      const names = f.province === 'กรุงเทพมหานคร' ? [f.province, 'กรุงเทพ', 'กรุงเทพฯ', 'กทม', 'กทม.'] : [f.province];
      parts.push(sqlWhere(fn('regexp_replace', fn('btrim', col('Company.province')), '^(จังหวัด[[:space:]]*|จ\\.[[:space:]]*)', '', 'i'), { [Op.in]: names }));
    }
    return { [Op.and]: parts };
  }
  async function read(claims, action) {
    const result = await m.sequelize.transaction({ isolationLevel: 'REPEATABLE READ', readOnly: true }, async transaction => {
      await m.sequelize.query('SET TRANSACTION READ ONLY', { transaction });
      await studentOwner(m, claims, transaction);
      return action(transaction, new Date());
    });
    await studentOwner(m, claims);
    return result;
  }
  const include = (now, category) => [{ model: m.JobPosting, as: 'jobPostings', attributes: [], required: true, where: jobsWhere(now, category) }];
  async function visibleCompany(id, transaction, now) {
    uuid(id);
    const company = await m.Company.findOne({ where: { [Op.and]: [{ id }, companyVisibilityWhere(database)] }, attributes: COMPANY_FIELDS, transaction });
    if (!company || !await m.JobPosting.count({ where: { company_id: id, ...jobsWhere(now) }, transaction })) fail(404, 'STUDENT_COMPANY_NOT_FOUND', 'ไม่พบสถานประกอบการที่เปิดให้ค้นหา');
    return company;
  }
  async function companyView(company, now, transaction, representative) {
    const rows = representative === undefined ? await m.JobPosting.findAll({ where: { company_id: company.id, ...jobsWhere(now) }, attributes: ['id', 'description'],
      order: [['published_at', 'DESC'], ['id', 'ASC']], limit: 1, transaction }) : [representative];
    const base = company.get({ plain: true });
    const display = jobDisplayInformation({ id: rows[0]?.id, description: rows[0]?.description, company: base }, database);
    return { id: base.id, name: base.name, province: base.province, district: base.district, contact: display.contact,
      development_data: display.development_data, development_label: display.development_label, hiring_status: display.hiring_status };
  }
  function summary(claims) {
    return read(claims, async (transaction, now) => {
      const companies = await m.Company.count({ distinct: true, col: 'id', where: companyVisibilityWhere(database), include: include(now), transaction });
      const provinces = await m.Company.findAll({ attributes: ['province'], where: companyVisibilityWhere(database), include: include(now),
        group: ['Company.province'], order: [['province', 'ASC']], raw: true, transaction });
      const jobs = await m.JobPosting.count({ where: jobsWhere(now), include: [{ model: m.Company, as: 'company', attributes: [], required: true, where: companyVisibilityWhere(database) }], transaction });
      const provinceOptions = [...new Set(provinces.map(row => normalizeProvince(row.province)).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'th'));
      return { companies, jobs, provinces: provinceOptions.length, province_options: provinceOptions,
        visibility: 'eligible_published_jobs_only', notice: 'ค้นหาเฉพาะบริษัทที่มีประกาศเผยแพร่และยังไม่หมดอายุตามสิทธิ์เดิม' };
    });
  }
  async function list(claims, query) {
    const f = filters(query);
    const result = await read(claims, async (transaction, now) => {
      const options = { where: directoryWhere(f), include: include(now, f.category), transaction, subQuery: false };
      const totalItems = await m.Company.count({ ...options, distinct: true, col: 'id' });
      const totalPages = Math.ceil(totalItems / 12), page = Math.min(f.page, totalPages || 1);
      const ids = await m.Company.findAll({ ...options, attributes: ['id', 'name'], group: ['Company.id'], order: [['name', 'ASC'], ['id', 'ASC']], limit: 12, offset: (page - 1) * 12 });
      // Hydrate only this page; the separate association limits provenance jobs
      // to one per company instead of fetching all jobs or querying each card.
      const selectedIds = ids.map(row => row.id), items = [];
      if (selectedIds.length) {
        const companies = await m.Company.findAll({ where: { [Op.and]: [{ id: { [Op.in]: selectedIds } }, companyVisibilityWhere(database)] },
          attributes: COMPANY_FIELDS, include: [{ model: m.JobPosting, as: 'jobPostings', separate: true, limit: 1,
            attributes: ['id', 'company_id', 'description'], where: jobsWhere(now), order: [['published_at', 'DESC'], ['id', 'ASC']] }], transaction });
        const capacityJobs = await require('./jobCapacity.service').attachCapacity(m, await m.JobPosting.findAll({
          where: { company_id: { [Op.in]: selectedIds }, ...jobsWhere(now) }, attributes: ['id', 'company_id', 'quota'], transaction }), transaction);
        const byId = new Map(companies.map(row => [row.id, row])), byCount = new Map();
        for (const job of capacityJobs) {
          const count = byCount.get(job.company_id) || { jobs: 0, quota: 0, reserved: 0, remaining: 0, overbooked: false };
          count.jobs++; count.quota += job.capacity.total; count.reserved += job.capacity.reserved;
          count.remaining += job.capacity.remaining; count.overbooked ||= job.capacity.overbooked; byCount.set(job.company_id, count);
        }
        for (const id of selectedIds) {
          const company = byId.get(id), count = byCount.get(id);
          if (!company || !count) fail(409, 'STUDENT_DIRECTORY_CHANGED', 'ข้อมูลเปลี่ยนแล้ว กรุณาค้นหาอีกครั้ง');
          items.push({ ...await companyView(company, now, transaction, company.jobPostings?.[0] || null), published_job_count: Number(count.jobs),
            announced_quota: Number(count.quota), capacity: { ...require('./jobCapacity.service').capacity(count.quota, count.reserved), remaining: count.remaining, overbooked: count.overbooked,
              availability: count.remaining === 0 ? 'full' : count.remaining === 1 ? 'last_place' : 'available' }, recommendation_state: 'not_loaded' });
        }
      }
      return { items, pagination: { page, pageSize: 12, totalItems, totalPages }, visibility: 'eligible_published_jobs_only' };
    });
    const summaries = await require('./companyRecommendation.service').publishedSummaries(m, result.items.map(row => row.id));
    for (const row of result.items) row.recommendations = summaries.get(row.id);
    await studentOwner(m, claims); return result;
  }
  function detail(claims, id) { return read(claims, async (transaction, now) => ({ company: await companyView(await visibleCompany(id, transaction, now), now, transaction) })); }
  function jobs(claims, id, query = {}) {
    object(query, ['page'], { empty: true }); const f = filters(query);
    return read(claims, async (transaction, now) => {
      await visibleCompany(id, transaction, now);
      const where = { company_id: id, ...jobsWhere(now) }, totalItems = await m.JobPosting.count({ where, transaction });
      const totalPages = Math.ceil(totalItems / 12), page = Math.min(f.page, totalPages || 1);
      const rows = await m.JobPosting.findAll({ where, attributes: ['id', 'title', 'description', 'category', 'quota', 'compensation_text', 'work_days_per_week'],
        include: [{ model: m.Company, as: 'company', attributes: COMPANY_FIELDS, required: true, where: companyVisibilityWhere(database) },
          { model: m.JobPostingWorkMode, as: 'workModes', attributes: ['mode'], separate: true }], order: [['published_at', 'DESC'], ['id', 'ASC']], limit: 12, offset: (page - 1) * 12, transaction });
      const capacityRows = await require('./jobCapacity.service').attachCapacity(m, rows, transaction);
      const items = require('../controllers/jobMatching.controller').enrichMatches(capacityRows.map(row => ({ job_posting_id: row.id })), capacityRows, database);
      return { items, pagination: { page, pageSize: 12, totalItems, totalPages } };
    });
  }
  return { summary, list, detail, jobs };
}
module.exports = { createStudentCompanyDirectoryService };
