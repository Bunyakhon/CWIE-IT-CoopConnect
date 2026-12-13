const { DataTypes, Model, literal } = require('sequelize');
module.exports = sequelize => {
  class CoopWorkLocation extends Model {
    static associate(m) { this.belongsTo(m.CoopRequest, {as:'request',foreignKey:'coop_request_id',onDelete:'RESTRICT',onUpdate:'CASCADE'}); this.belongsTo(m.Student, {as:'student',foreignKey:'student_id',onDelete:'RESTRICT',onUpdate:'CASCADE'}); }
  }
  CoopWorkLocation.init({
    id:{type:DataTypes.UUID,primaryKey:true,defaultValue:DataTypes.UUIDV4},
    student_id:{type:DataTypes.UUID,allowNull:false}, coop_request_id:{type:DataTypes.UUID,allowNull:true}, address:{type:DataTypes.TEXT,allowNull:true},
    address_components:{type:DataTypes.JSONB,allowNull:true,validate:{components(value){require('../validators/workLocationAddress').addressComponents(value);}}},
    google_maps_url:{type:DataTypes.TEXT,allowNull:false,validate:{maps(value){require('../validators/googleMapsUrl').googleMapsUrl(value);}}},
    version:{type:DataTypes.INTEGER,allowNull:false,defaultValue:1,validate:{min:1}},
    createdAt:{type:DataTypes.DATE,field:'created_at',allowNull:false,defaultValue:literal('CURRENT_TIMESTAMP')},
    updatedAt:{type:DataTypes.DATE,field:'updated_at',allowNull:false,defaultValue:literal('CURRENT_TIMESTAMP')},
  }, {sequelize,modelName:'CoopWorkLocation',tableName:'coop_work_locations',underscored:true,timestamps:true,
    validate:{addressLength(){if(this.address!=null&&[...this.address].length>2000)throw Error('Address too long');}}});
  return CoopWorkLocation;
};
