const trimReason=value=>value.replace(/^[\p{White_Space}\uFEFF]+|[\p{White_Space}\uFEFF]+$/gu,'');
function recommendationReason(value){
  if(typeof value!=='string'||!trimReason(value)||[...value].length>2000||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value))throw Object.assign(Error('กรุณาระบุเหตุผลไม่เกิน 2,000 ตัวอักษร'),{status:400,code:'RECOMMENDATION_REASON_INVALID'});
  return trimReason(value);
}
module.exports={trimReason,recommendationReason};
