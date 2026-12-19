const { QueryTypes } = require('sequelize');
const { constraints } = require('../db/staffWorkspaceActorIntegrity');

const actorCheck = constraints.find(item => item.name === 'coop_reviews_actor_check');
const transitionCheck = constraints.find(item => item.name === 'coop_reviews_transition_check');

// Compare only the known predicates for this review table. Normalize PostgreSQL's
// rendering of text casts and IN lists, and ignore redundant parentheses without
// discarding AND/OR precedence or accepting a matching fragment of a wider CHECK.
function predicate(definition = '') {
  // These contracts only contain lowercase enum literals. Reject other quoted
  // values rather than normalizing whitespace or operators inside literals.
  if (definition.replace(/'[a-z_]+'/g, '').includes("'")) return null;
  const expression = definition.replace(/^CHECK\s*/, '').replace(/\s+NOT VALID$/, '')
    .replace(/::(?:character varying|text)(?![\w\[])/g, '')
    .replace(/\((\w+|'[a-z_]+')\)/g, '$1')
    .replace(/=\s*ANY\s*\(\s*(?:ARRAY\[([^\]]+)\]|\(ARRAY\[([^\]]+)\]\))(?:\s*::(?:text|character varying)\[\])?\s*\)/g,
      (_, plain, wrapped) => ` IN (${plain ?? wrapped})`);
  function parse(input) {
    const text = input.trim();
    let depth = 0;
    let wrapped = text.startsWith('(');
    const operators = [];
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '(') depth++;
      if (text[i] === ')') depth--;
      if (depth !== 0) continue;
      if (i < text.length - 1) wrapped = false;
      const op = [' OR ', ' AND '].find(token => text.startsWith(token, i));
      if (op) operators.push([i, op]);
    }
    if (wrapped) return parse(text.slice(1, -1));
    const op = operators.some(([, token]) => token === ' OR ') ? ' OR ' : ' AND ';
    const splits = operators.filter(([, token]) => token === op);
    if (!splits.length) return text.replace(/\s+/g, '');
    let start = 0;
    const terms = splits.map(([i]) => {
      const term = parse(text.slice(start, i));
      start = i + op.length;
      return term;
    });
    terms.push(parse(text.slice(start)));
    return [op, ...terms.flatMap(term => Array.isArray(term) && term[0] === op ? term.slice(1) : [term])];
  }
  return parse(expression);
}

const expectedActor = JSON.stringify(predicate(actorCheck.definition));
const expectedTransition = predicate(transitionCheck.definition);
const expectedPostApproval = JSON.stringify(expectedTransition);
// The fresh contract appends F02 as the final OR branch; the preceding terms
// are the existing Staff workspace contract before the F02 transition is applied.
const expectedReview = JSON.stringify(expectedTransition.slice(0, -1));

async function coopCancellationReadiness(m, transaction) {
  const [row] = await m.sequelize.query(`
    SELECT EXISTS (
      SELECT 1 FROM pg_attribute admin
      JOIN pg_attribute staff ON staff.attrelid=admin.attrelid AND staff.attname='department_staff_id'
      JOIN pg_constraint fk ON fk.conrelid=admin.attrelid AND fk.contype='f'
        AND fk.conkey=ARRAY[admin.attnum] AND fk.confrelid=to_regclass('public.super_admins')
      JOIN pg_attribute target ON target.attrelid=fk.confrelid AND target.attname='id'
        AND fk.confkey=ARRAY[target.attnum]
      WHERE admin.attrelid=to_regclass('public.coop_request_reviews') AND admin.attname='super_admin_id'
        AND admin.atttypid='uuid'::regtype AND NOT admin.attnotnull AND NOT admin.attisdropped
        AND staff.atttypid='uuid'::regtype AND NOT staff.attnotnull AND NOT staff.attisdropped
        AND fk.convalidated AND NOT fk.condeferrable AND fk.confupdtype='c' AND fk.confdeltype='r'
    ) AS actor_columns,
    (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid=to_regclass('public.coop_request_reviews')
      AND conname='coop_reviews_actor_check' AND contype='c' AND convalidated AND conislocal AND coninhcount=0 AND NOT connoinherit) AS actor_check,
    (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid=to_regclass('public.coop_request_reviews')
      AND conname='coop_reviews_transition_check' AND contype='c' AND conislocal AND coninhcount=0 AND NOT connoinherit) AS transition_check`,
  { type: QueryTypes.SELECT, transaction });
  // NOT VALID is allowed for the transition: PostgreSQL still enforces the CHECK
  // on new rows, and the existing forward SQL preserves the previous validation state.
  const transition = JSON.stringify(predicate(row.transition_check ?? ''));
  return { typedActor: row.actor_columns && JSON.stringify(predicate(row.actor_check ?? '')) === expectedActor,
    review: transition === expectedReview || transition === expectedPostApproval,
    postApproval: transition === expectedPostApproval };
}

module.exports = { coopCancellationReadiness };
