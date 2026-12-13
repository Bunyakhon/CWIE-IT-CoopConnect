const { DataTypes, Model, literal } = require('sequelize');
module.exports = sequelize => {
  class CompanyRecommendationReview extends Model {
    static associate(m){for(const [model,as,foreignKey] of [[m.CompanyRecommendation,'recommendation','recommendation_id'],[m.DepartmentStaff,'staff','department_staff_id'],[m.SuperAdmin,'superAdmin','super_admin_id']])this.belongsTo(model,{as,foreignKey,onDelete:'RESTRICT',onUpdate:'CASCADE'});}
  }
  CompanyRecommendationReview.init({id:{type:DataTypes.UUID,primaryKey:true,defaultValue:DataTypes.UUIDV4},recommendation_id:{type:DataTypes.UUID,allowNull:false},revision:{type:DataTypes.INTEGER,allowNull:false},
    department_staff_id:{type:DataTypes.UUID,allowNull:true},super_admin_id:{type:DataTypes.UUID,allowNull:true},decision:{type:DataTypes.TEXT,allowNull:false},reason:{type:DataTypes.TEXT,allowNull:true},
    createdAt:{type:DataTypes.DATE,field:'created_at',allowNull:false,defaultValue:literal('CURRENT_TIMESTAMP')},
  }, {sequelize,modelName:'CompanyRecommendationReview',tableName:'company_recommendation_reviews',underscored:true,timestamps:true,updatedAt:false,
    validate:{actor(){if(Boolean(this.department_staff_id)===Boolean(this.super_admin_id))throw Error('Exactly one moderator required');}}});
  return CompanyRecommendationReview;
};
