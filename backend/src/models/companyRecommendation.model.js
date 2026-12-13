const { DataTypes, Model, literal } = require('sequelize');
module.exports = sequelize => {
  class CompanyRecommendation extends Model {
    static associate(m) {
      this.belongsTo(m.CoopRequest,{as:'request',foreignKey:'coop_request_id',onDelete:'RESTRICT',onUpdate:'CASCADE'});
      this.belongsTo(m.Company,{as:'company',foreignKey:'company_id',onDelete:'RESTRICT',onUpdate:'CASCADE'});
      this.hasMany(m.CompanyRecommendationReview,{as:'reviews',foreignKey:'recommendation_id',onDelete:'RESTRICT',onUpdate:'CASCADE'});
    }
  }
  CompanyRecommendation.init({
    id:{type:DataTypes.UUID,primaryKey:true,defaultValue:DataTypes.UUIDV4},coop_request_id:{type:DataTypes.UUID,allowNull:false},company_id:{type:DataTypes.UUID,allowNull:false},
    recommendation:{type:DataTypes.TEXT,allowNull:false,validate:{isIn:[['recommended','not_recommended','unsure']]}},
    reason:{type:DataTypes.TEXT,allowNull:false,validate:{content(value){require('../validators/recommendationReason').recommendationReason(value);}}},
    publication_consent:{type:DataTypes.BOOLEAN,allowNull:false,defaultValue:false},consented_at:{type:DataTypes.DATE,allowNull:true},
    moderation_status:{type:DataTypes.TEXT,allowNull:false,defaultValue:'private'},approved_version:{type:DataTypes.INTEGER,allowNull:true},moderated_at:{type:DataTypes.DATE,allowNull:true},
    version:{type:DataTypes.INTEGER,allowNull:false,defaultValue:1,validate:{min:1}},
    createdAt:{type:DataTypes.DATE,field:'created_at',allowNull:false,defaultValue:literal('CURRENT_TIMESTAMP')},updatedAt:{type:DataTypes.DATE,field:'updated_at',allowNull:false,defaultValue:literal('CURRENT_TIMESTAMP')},
  }, {sequelize,modelName:'CompanyRecommendation',tableName:'company_recommendations',underscored:true,timestamps:true});
  return CompanyRecommendation;
};
