import { getCatalogPermissions } from '../api/coopPrerequisiteCatalog.api.js';
import { readWithRecovery } from '../api/readWithRecovery.js';
import { mountEligibilityCriteria } from './coopEligibilityCriteria.js';
import { staffRequest } from '../api/staffDocuments.api.js';
import { getRoleToken } from '../auth/roleAuthStorage.js';

const root = document.getElementById('staffPrerequisiteCatalog');
if (root) {
  const criteria = mountEligibilityCriteria({ root: document.getElementById('staffEligibilityCriteria'),
    request: (path, options) => staffRequest('/api/staff/coop-prerequisite-catalog/criteria' + path, options), getToken: () => getRoleToken('department_staff') });
  root.staffCanLeave = () => criteria.canLeave();
  const summary = document.getElementById('staffCatalogAccess');
  let busy = false;
  async function refreshAccess() {
    if (busy) return;
    busy = true;
    const session = getRoleToken('department_staff');
    try {
      const result = await readWithRecovery(getCatalogPermissions, () => !!session && session === getRoleToken('department_staff') && summary.isConnected);
      if (session !== getRoleToken('department_staff')) return;
      if (!Array.isArray(result?.data?.programs)) throw Error('โหลดหลักสูตรไม่สำเร็จ');
      const programs = result.data.programs;
      summary.textContent = programs.length ? `หลักสูตร ${programs.join(' · ')}` : 'ยังโหลดหลักสูตรไม่ครบ กรุณาติดต่อผู้ดูแลระบบ';
      summary.setAttribute('role', 'status');
    } catch (error) {
      if (session !== getRoleToken('department_staff')) return;
      summary.textContent = error.message || 'โหลดหลักสูตรไม่สำเร็จ'; summary.setAttribute('role', 'alert');
    } finally { busy = false; }
  }
  document.addEventListener('staff:viewchange', event => { if (event.detail?.view === 'staffPrerequisiteCatalog') { criteria.load(); refreshAccess(); } });
  refreshAccess(); criteria.load();
}
