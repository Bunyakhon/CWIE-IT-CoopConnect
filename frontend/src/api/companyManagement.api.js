import { recruitmentRequest } from './recruitStudent.api.js';

const root = '/api/company-management';
let companyContext = null;
export function setCompanyContext(id) { companyContext = id; }
// Company uses only its scoped HttpOnly cookie, never another actor's JWT.
export const companyRequest = (path, options = {}) => recruitmentRequest(`${root}${path}`, {
  ...options, headers: { ...options.headers, ...(companyContext ? { 'X-Company-Context': companyContext } : {}) }, auth: false, withCredentials: true,
}).catch(error => {
  if (error.data?.code === 'CAPTCHA_EXPIRED_OR_USED') error.message = 'การยืนยันหมดอายุหรือถูกใช้แล้ว กรุณายืนยันความปลอดภัยใหม่';
  else if (error.data?.code === 'CAPTCHA_INVALID') error.message = 'การยืนยันความปลอดภัยไม่ผ่าน กรุณายืนยันใหม่';
  else if (error.data?.code === 'CAPTCHA_UNAVAILABLE') error.message = 'ระบบยืนยันความปลอดภัยยังไม่พร้อม กรุณาลองใหม่ภายหลัง';
  throw error;
});
