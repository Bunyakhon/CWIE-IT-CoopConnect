import '../ui/coopAssistant.js';
import { getPublicJobs, getPublicJobOptions } from '../api/index.api.js';
import { createPublicSession } from '../auth/publicSession.js';
import { element, modeNames, createPublicJobCard } from '../ui/publicJobCards.js';
import { searchFields, parseSearchQuery, publicSearchUrl, pageNumbers } from './publicSearchQuery.js';

const byId = id => document.getElementById(id);
const grid = byId('searchJobGrid'), results = byId('searchResults');
let activeQuery = { page: '1' }, sequence = 0, controller, pagination = null;
const session = createPublicSession({ onChange: () => session.updateActions(grid) });
session.bindActions(grid);

function syncForm() {
  for (const [key, id] of Object.entries(searchFields)) byId(id).value = activeQuery[key] || '';
  byId('advancedFilters').open = ['days', 'compensation', 'company', 'position'].some(key => activeQuery[key]);
  const labels = { q: 'คำค้น', province: 'จังหวัด', category: 'หมวดหมู่', mode: 'รูปแบบ', days: 'วัน/สัปดาห์', compensation: 'ค่าตอบแทน', company: 'บริษัท', position: 'ตำแหน่ง' };
  byId('querySummary').textContent = Object.entries(activeQuery).filter(([key, value]) => key !== 'page' && value)
    .map(([key, value]) => `${labels[key]}: ${key === 'mode' ? modeNames[value] || value : value}`).join(' · ');
}
function feedback(message, error = false) {
  byId('searchFeedback').hidden = false;
  byId('searchMessage').textContent = message;
  byId('searchMessage').setAttribute('role', error ? 'alert' : 'status');
  byId('retrySearch').hidden = !error;
}
function busy(value) {
  results.setAttribute('aria-busy', String(value));
  byId('searchSkeleton').hidden = !value;
}
function renderPagination() {
  const nav = byId('searchPagination'), numbers = byId('pageNumbers');
  numbers.replaceChildren();
  nav.hidden = !pagination || pagination.totalPages === 0;
  if (!pagination) return;
  const { page, totalPages, totalItems, pageSize } = pagination;
  byId('previousPage').disabled = page <= 1;
  byId('nextPage').disabled = page >= totalPages;
  let previous = 0;
  for (const number of pageNumbers(page, totalPages)) {
    if (previous && number - previous > 1) {
      const gap = element('span', 'public-page-gap', '…'); gap.setAttribute('aria-hidden', 'true'); numbers.append(gap);
    }
    const button = element('button', 'btn-login', String(number)); button.type = 'button';
    button.setAttribute('aria-label', `หน้าที่ ${number}`);
    if (number === page) button.setAttribute('aria-current', 'page');
    button.onclick = () => navigate({ ...activeQuery, page: String(number) }); numbers.append(button); previous = number;
  }
  const start = totalItems ? (page - 1) * pageSize + 1 : 0, end = Math.min(page * pageSize, totalItems);
  byId('pageStatus').textContent = `แสดง ${start}–${end} จาก ${totalItems} ตำแหน่ง · หน้า ${page} จาก ${totalPages}`;
}
function validResponse(result) {
  const p = result?.pagination;
  return Array.isArray(result?.jobs) && p && Number.isInteger(p.page) && p.page >= 1 && p.pageSize === 12
    && Number.isInteger(p.totalItems) && p.totalItems >= 0 && Number.isInteger(p.totalPages) && p.totalPages >= 0
    && result.jobs.length <= p.pageSize && result.jobs.every(job => job?.capacity && Number.isInteger(job.capacity.total)
      && job.capacity.total >= 0 && Number.isInteger(job.capacity.remaining) && job.capacity.remaining >= 0);
}
async function loadResults({ scroll = false } = {}) {
  const request = ++sequence;
  controller?.abort(); controller = new AbortController();
  grid.replaceChildren(); pagination = null; renderPagination(); busy(true);
  byId('searchFeedback').hidden = true;
  byId('resultsCount').textContent = 'กำลังโหลดตำแหน่งงาน…';
  try {
    const result = await getPublicJobs(activeQuery, controller.signal);
    if (request !== sequence) return;
    if (!validResponse(result) || result.pagination.page !== Number(activeQuery.page)) throw new Error('Invalid search response');
    if (result.pagination.totalPages > 0 && result.pagination.page > result.pagination.totalPages) {
      navigate({ ...activeQuery, page: String(result.pagination.totalPages) }, { replace: true, scroll }); return;
    }
    pagination = result.pagination;
    for (const job of result.jobs) grid.append(createPublicJobCard(job, { compact: true }));
    session.updateActions(grid); renderPagination();
    byId('resultsCount').textContent = `พบ ${pagination.totalItems} ตำแหน่ง · เรียงตามประกาศล่าสุด`;
    if (!result.jobs.length) feedback(Object.keys(activeQuery).some(key => key !== 'page')
      ? 'ไม่พบตำแหน่งงานตามเงื่อนไข ลองเปลี่ยนคำค้นหรือล้างเงื่อนไข' : 'ยังไม่มีประกาศที่เปิดรับสมัคร');
    if (scroll) {
      const title = byId('resultsTitle'); title.focus({ preventScroll: true });
      title.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    }
  } catch (error) {
    if (request !== sequence) return;
    byId('resultsCount').textContent = 'ยังโหลดผลการค้นหาไม่ได้';
    feedback(error.status === 400 ? 'เงื่อนไขค้นหาไม่ถูกต้อง กรุณาปรับตัวกรองหรือล้างเงื่อนไข' : 'โหลดตำแหน่งงานไม่สำเร็จ กรุณาลองใหม่', true);
  } finally { if (request === sequence) busy(false); }
}
function readLocation(options = {}) {
  try {
    activeQuery = parseSearchQuery(window.location.search); syncForm();
    return loadResults(options);
  } catch {
    sequence++; controller?.abort(); grid.replaceChildren(); pagination = null; renderPagination(); busy(false);
    byId('resultsCount').textContent = 'เงื่อนไขใน URL ไม่ถูกต้อง';
    feedback('ไม่สามารถใช้เงื่อนไขจาก URL นี้ได้ กรุณาล้างเงื่อนไขเพื่อค้นหาใหม่');
  }
}
function navigate(params, { replace = false, scroll = true } = {}) {
  const url = publicSearchUrl(params);
  if (`${window.location.pathname}${window.location.search}` !== url) window.history[replace ? 'replaceState' : 'pushState'](null, '', url);
  return readLocation({ scroll });
}
async function loadOptions() {
  byId('retryOptions').hidden = true;
  try {
    const options = await getPublicJobOptions();
    for (const [key, values] of [['province', options.provinces], ['category', options.categories], ['mode', options.modes]]) {
      if (!Array.isArray(values) || values.some(value => typeof value !== 'string')) throw new Error('Invalid filter options');
      const select = byId(searchFields[key]);
      select.replaceChildren(new Option('ทั้งหมด', ''), ...values.map(value => new Option(modeNames[value] || value, value)));
      select.value = activeQuery[key] || ''; select.disabled = false;
    }
    byId('filterOptionsStatus').textContent = '';
  } catch {
    byId('filterOptionsStatus').textContent = 'ยังโหลดตัวเลือกไม่ได้ ค้นหาด้วยข้อความหรือลองใหม่ได้';
    byId('retryOptions').hidden = false;
  }
}
byId('publicSearchForm').addEventListener('submit', event => {
  event.preventDefault();
  const query = { page: '1' };
  for (const [key, id] of Object.entries(searchFields)) {
    // An options outage must not silently remove an existing URL filter.
    query[key] = byId(id).disabled ? activeQuery[key] || '' : byId(id).value.trim();
  }
  navigate(query);
});
byId('resetSearch').onclick = () => navigate({ page: '1' });
byId('previousPage').onclick = () => { if (pagination?.page > 1) navigate({ ...activeQuery, page: String(pagination.page - 1) }); };
byId('nextPage').onclick = () => { if (pagination && pagination.page < pagination.totalPages) navigate({ ...activeQuery, page: String(pagination.page + 1) }); };
byId('retrySearch').onclick = () => readLocation();
byId('retryOptions').onclick = loadOptions;
window.addEventListener('popstate', () => readLocation());
window.addEventListener('pageshow', event => { if (event.persisted) { session.checkAuth(); readLocation(); } });
window.addEventListener('pagehide', () => { sequence++; controller?.abort(); });
for (let index = 0; index < 8; index++) {
  const skeleton = element('div', 'public-skeleton-card');
  for (let line = 0; line < 5; line++) skeleton.append(element('span', 'public-skeleton-line'));
  byId('searchSkeleton').append(skeleton);
}
session.checkAuth(); readLocation(); loadOptions();
