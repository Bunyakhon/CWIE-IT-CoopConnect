// Preserve the existing company-page import while both entry points share one
// provider/config/token lifecycle implementation.
export { mountRecruitmentCaptcha as mountCompanyCaptcha } from './recruitmentCaptcha.js';
