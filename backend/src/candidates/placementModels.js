// Compatibility entry for the former isolated candidate. Active discovery now
// owns these factories; do not register a second copy or call sync here.
function definePlacementCandidateModels(sequelize) {
  const define = (name,file) => sequelize.models[name] || require('../models/' + file)(sequelize);
  return {CoopWorkLocation:define('CoopWorkLocation','coopWorkLocation.model'),CompanyRecommendation:define('CompanyRecommendation','companyRecommendation.model')};
}
module.exports = {definePlacementCandidateModels};