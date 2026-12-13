export const searchFields = {
  q: 'searchInput', province: 'filterProvince', category: 'filterCategory', mode: 'filterWorkType',
  days: 'filterWorkDays', compensation: 'filterSalary', company: 'filterCompany', position: 'filterPosition',
};
export function parseSearchQuery(search) {
  const query = new URLSearchParams(search), params = {};
  for (const [key, value] of query) {
    const max = key === 'province' ? 100 : key === 'category' ? 64 : 255;
    if ((!Object.hasOwn(searchFields, key) && key !== 'page') || query.getAll(key).length !== 1
      || value.length > max || /[\u0000-\u001f\u007f]/u.test(value)) throw new Error('Invalid search query');
    if (value.trim()) params[key] = value.trim();
  }
  if (params.page && !/^(?:[1-9]\d{0,2}|1000)$/.test(params.page)
    || params.days && !/^[1-7]$/.test(params.days)) throw new Error('Invalid search query');
  params.page ||= '1';
  return params;
}
export function publicSearchUrl(params = {}) {
  const query = new URLSearchParams();
  for (const key of [...Object.keys(searchFields), 'page']) {
    const value = params[key];
    if (value && !(key === 'page' && String(value) === '1')) query.set(key, String(value).trim());
  }
  const value = query.toString();
  return `/jobs.html${value ? `?${value}` : ''}`;
}
export function pageNumbers(page, totalPages) {
  const values = new Set([1, totalPages]);
  for (let number = Math.max(1, page - 2); number <= Math.min(totalPages, page + 2); number++) values.add(number);
  return [...values].filter(number => number > 0).sort((a, b) => a - b);
}
