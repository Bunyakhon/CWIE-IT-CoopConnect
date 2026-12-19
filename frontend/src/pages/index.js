import '../ui/coopAssistant.js';
import { getPublicJobs, getPublicJobOptions } from '../api/index.api.js';
import { mountContentModal } from '../ui/feedback.js';

import { createPublicSession } from '../auth/publicSession.js';
import { element, modeNames, createPublicJobCard } from '../ui/publicJobCards.js';
import { publicSearchUrl } from './publicSearchQuery.js';
import { mountAnnualSchedule } from './coopAnnualSchedule.js';
import { getPublicActivitySchedule } from '../api/coopActivities.api.js';

mountAnnualSchedule({ root: document.getElementById('publicAnnualSchedule'), load: getPublicActivitySchedule, homepage: true });

const byId = id => document.getElementById(id);
let verifiedSession = null;
const publicSession = createPublicSession({ onChange: session => { verifiedSession = session; updateJobActions(); } });
const { checkAuth, sessions, sameSession } = publicSession;
const cards = byId('cardsContainer'), dots = byId('dotsContainer');
const previous = byId('prevBtn'), next = byId('nextBtn');
let jobs = [], activeFilters = {}, jobSequence = 0, jobController;
let stops = [], activeStop = 0;
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
function updateJobActions() { publicSession.updateActions(cards); }
function renderJobs() {
  cards.classList.remove('is-centered'); cards.replaceChildren(); cards.scrollLeft = 0;
  for (const job of jobs) {
    const card = createPublicJobCard(job);
    // A completely vacant one-place job is open, rather than nearly full (Index presentation only).
    if (job.status === 'open' && job.capacity?.total === 1 && job.capacity?.remaining === 1) {
      const badge = card.querySelector('.job-status');
      badge.className = 'job-status job-status--success'; badge.textContent = 'เปิดรับสมัคร';
    }
    cards.append(card);
  }
  updateJobActions(); requestAnimationFrame(layoutCarousel);
}
function layoutCarousel() {
  // Center only a fitting row; centering an overflowing flex track clips its start.
  cards.classList.remove('is-centered');
  const nodes = [...cards.children];
  const maximum = Math.max(0, cards.scrollWidth - cards.clientWidth);
  stops = [0];
  const stride = nodes.length > 1 ? nodes[1].offsetLeft - nodes[0].offsetLeft : cards.clientWidth;
  const perView = Math.max(1, Math.floor((cards.clientWidth + stride - (nodes[0]?.offsetWidth || 0) + 2) / Math.max(1, stride)));
  for (let index = perView; index < nodes.length; index += perView) {
    const card = nodes[index];
    const offset = Math.min(maximum, Math.max(0, card.offsetLeft - nodes[0].offsetLeft));
    if (offset > stops.at(-1) + 2) stops.push(offset);
  }
  if (maximum > 2 && maximum - stops.at(-1) > 2) stops.push(maximum);
  if (!nodes.length || maximum <= 2) stops = [0];
  dots.replaceChildren();
  stops.forEach((_, index) => {
    const button = element('button', 'slider-dot'); button.type = 'button';
    button.setAttribute('aria-label', `ชุดตำแหน่งงานที่ ${index + 1} จาก ${stops.length}`);
    button.onclick = () => moveCarousel(index); dots.append(button);
  });
  const unnecessary = stops.length <= 1;
  cards.classList.toggle('is-centered', unnecessary);
  previous.hidden = next.hidden = dots.hidden = unnecessary;
  syncCarousel();
}
function syncCarousel() {
  activeStop = stops.reduce((best, value, index) => Math.abs(value - cards.scrollLeft) < Math.abs(stops[best] - cards.scrollLeft) ? index : best, 0);
  previous.disabled = activeStop === 0; next.disabled = activeStop >= stops.length - 1;
  [...dots.children].forEach((dot, index) => { dot.classList.toggle('active', index === activeStop); dot.setAttribute('aria-current', index === activeStop ? 'true' : 'false'); });
}
function moveCarousel(index) {
  const target = Math.min(Math.max(0, index), stops.length - 1);
  cards.scrollTo({ left: stops[target] || 0, behavior: reducedMotion() ? 'instant' : 'smooth' });
}
previous.onclick = () => moveCarousel(activeStop - 1); next.onclick = () => moveCarousel(activeStop + 1);
cards.addEventListener('scroll', syncCarousel, { passive: true });
cards.addEventListener('keydown', event => {
  if (event.target !== cards || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault(); moveCarousel(event.key === 'Home' ? 0 : event.key === 'End' ? stops.length - 1 : activeStop + (event.key === 'ArrowRight' ? 1 : -1));
});
new ResizeObserver(layoutCarousel).observe(cards);
const status = byId('jobsStatus'), retry = byId('retryJobs');
function jobState(text, error = false) {
  status.textContent = text; status.setAttribute('role', error ? 'alert' : 'status');
  retry.hidden = !error;
}
async function loadJobs() {
  const sequence = ++jobSequence; jobController?.abort(); jobController = new AbortController();
  jobs = []; renderJobs();
  byId('jobListings').setAttribute('aria-busy', 'true'); jobState('กำลังโหลดตำแหน่งงาน…');
  try {
    const result = await getPublicJobs({ page: '1' }, jobController.signal);
    if (sequence !== jobSequence) return;
    if (!Array.isArray(result.jobs) || !result.pagination || result.jobs.some(job => !job.capacity
      || !Number.isFinite(job.capacity.total) || job.capacity.total < 0 || !Number.isFinite(job.capacity.remaining) || job.capacity.remaining < 0)) throw new Error('Invalid jobs response');
    jobs = result.jobs;
    renderJobs();
    jobState(jobs.length ? `แสดง ${jobs.length} ตำแหน่งล่าสุด` : 'ยังไม่มีประกาศที่เปิดรับสมัคร');
  } catch {
    if (sequence === jobSequence) jobState('โหลดตำแหน่งงานไม่สำเร็จ กรุณาลองใหม่', true);
  } finally { if (sequence === jobSequence) byId('jobListings').setAttribute('aria-busy', 'false'); }
}
retry.onclick = () => loadJobs();
function search() { window.location.assign(publicSearchUrl({ ...activeFilters, q: byId('searchInput').value.trim() })); }
byId('btnSearch').onclick = search;
byId('searchInput').addEventListener('keydown', event => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); search(); } });

const overlay = byId('filterModal'), panel = overlay.querySelector('[role="dialog"]');
overlay.classList.remove('hidden'); overlay.hidden = true; overlay.removeAttribute('aria-hidden'); panel.tabIndex = -1;
const filterModal = mountContentModal({ overlay, panel, initialFocus: byId('filterCompany'), returnFocus: byId('btnOpenFilter') });
const filterFields = { company: 'filterCompany', position: 'filterPosition', category: 'filterCategory', province: 'filterProvince', mode: 'filterWorkType', days: 'filterWorkDays', compensation: 'filterSalary' };
byId('btnOpenFilter').onclick = () => {
  for (const [key, id] of Object.entries(filterFields)) byId(id).value = activeFilters[key] || '';
  filterModal.open();
};
byId('btnCloseFilter').onclick = () => filterModal.close();
byId('btnResetFilter').onclick = () => {
  activeFilters = {}; byId('searchInput').value = '';
  for (const id of Object.values(filterFields)) byId(id).value = '';
  filterModal.close(); loadJobs();
};
byId('btnApplyFilter').onclick = () => {
  activeFilters = { q: byId('searchInput').value.trim() };
  for (const [key, id] of Object.entries(filterFields)) activeFilters[key] = byId(id).value.trim();
  filterModal.close(); window.location.assign(publicSearchUrl(activeFilters));
};
async function loadOptions() {
  byId('retryOptions').hidden = true;
  try {
    const result = await getPublicJobOptions();
    for (const [id, values] of [['filterProvince', result.provinces], ['filterCategory', result.categories], ['filterWorkType', result.modes]]) {
      const select = byId(id), selected = select.value;
      select.replaceChildren(new Option('ทั้งหมด', ''), ...values.map(value => new Option(modeNames[value] || value, value)));
      select.value = selected; select.disabled = false;
    }
    byId('filterOptionsStatus').textContent = '';
  } catch {
    byId('filterOptionsStatus').textContent = 'โหลดตัวเลือกไม่สำเร็จ ยังค้นหาด้วยข้อความได้';
    byId('retryOptions').hidden = false;
  }
}
byId('retryOptions').onclick = loadOptions;
publicSession.bindActions(cards);
checkAuth(); loadJobs(); loadOptions();
window.addEventListener('pagehide', () => { jobController?.abort(); filterModal.close(); });
window.addEventListener('pageshow', event => { if (event.persisted) { checkAuth(); loadJobs(); } });
