const contract = require('../models/f05Mutation.schema');
module.exports = {
  constraints: Object.entries(contract.checks).flatMap(([table_name, checks]) => Object.entries(checks).map(([name, sql]) => ({ table_name, name, type: 'c', definition: `CHECK (${sql})` }))),
  functions: contract.functions,
  triggers: contract.triggers,
};
