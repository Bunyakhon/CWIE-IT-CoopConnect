// Safe read projection; no authorization or state mutation is performed here.
const { reviewStage: stageOf, actorLabel } = require('./coopRequestReview.compat');
function approvalHistorySections(reviews, currentStatus, formatDate) {
  return [['advisor_review', 'ขั้นที่ 1 · อาจารย์ที่ปรึกษาประจำชั้น'], ['department_head_review', 'ขั้นที่ 2 · หัวหน้าภาควิชา']].map(([stage, title]) => {
    const history = reviews.filter(review => stageOf(review) === stage && ['approve', 'reject'].includes(review.decision));
    return { title, items: history.length ? history.map(review =>
      `${review.decision === 'approve' ? 'อนุมัติ' : 'ไม่อนุมัติ'} · ${actorLabel(review)} · ${formatDate(review.createdAt)} · ${review.from_status} → ${review.to_status}${review.reason ? ` · เหตุผล: ${review.reason}` : ''}`)
      : [currentStatus === stage ? 'รอดำเนินการในขั้นนี้' : 'ยังไม่พบประวัติผลพิจารณาขั้นนี้'] };
  });
}
module.exports = { approvalHistorySections, reviewStage: stageOf };
