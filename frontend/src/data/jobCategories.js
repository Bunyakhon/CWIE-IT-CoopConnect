import { apiRequest } from '../api/client.js';

// Backend owns the write catalog across both independently packaged services.
export const JOB_CATEGORIES = [];
let catalogRequest;
export function loadJobCategories() {
  if (!catalogRequest) catalogRequest = apiRequest('/api/job-submissions/job-categories', { auth: false }).then(result => {
    if (!Array.isArray(result.categories) || !result.categories.length || result.categories.some(value => typeof value !== 'string')) throw Error('โหลดหมวดหมู่งานไม่สำเร็จ');
    JOB_CATEGORIES.splice(0, JOB_CATEGORIES.length, ...result.categories);
    return JOB_CATEGORIES;
  }).catch(error => { catalogRequest = null; throw error; });
  return catalogRequest;
}

// Display/search compatibility only. Never offer these for a new posting.
export const LEGACY_JOB_CATEGORIES = Object.freeze({
  information_technology: 'เทคโนโลยีสารสนเทศ',
  business: 'ธุรกิจและการจัดการ',
  design: 'ออกแบบและสื่อดิจิทัล',
  engineering: 'วิศวกรรม',
  other: 'อื่น ๆ',
});

export const isJobCategory = value => JOB_CATEGORIES.includes(value);
export const jobCategoryLabel = value => Object.hasOwn(LEGACY_JOB_CATEGORIES, value)
  ? LEGACY_JOB_CATEGORIES[value] : value;

export async function populateJobCategorySelect(select) {
  select.disabled = true;
  try { await loadJobCategories(); }
  catch {
    select.setCustomValidity('โหลดหมวดหมู่งานไม่สำเร็จ กรุณาโหลดหน้าใหม่');
    select.options[0].textContent = 'โหลดหมวดหมู่งานไม่สำเร็จ กรุณาโหลดหน้าใหม่';
    select.disabled = false;
    return false;
  }
  const previous = select.value;
  const doc = select.ownerDocument;
  // Preserve the caller's empty placeholder and its selection on reset.
  select.querySelectorAll('optgroup').forEach(group => group.remove());
  for (const option of [...select.options]) if (option.value) option.remove();
  for (const label of JOB_CATEGORIES) {
    const option = doc.createElement('option'); option.value = label; option.textContent = label;
    select.append(option);
  }
  select.value = previous;
  if (select.selectedIndex < 0) select.value = '';
  select.setCustomValidity(''); select.disabled = false;
  return true;
}
