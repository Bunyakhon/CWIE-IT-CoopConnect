import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

// No model registry, DB connection, SQL executor, or HTTP client is loaded.
const require = createRequire(import.meta.url);
const validator = require('../../backend/src/validators/roleWorkflow.validator.js');
const Op = { in: Symbol('in') };
function loadSource(filename, dependencies, edit = source => source) {
  const url = new URL(`../../backend/src/${filename}`, import.meta.url);
  const module = { exports: {} };
  vm.runInNewContext(edit(fs.readFileSync(url, 'utf8')), { module, exports: module.exports, console,
    require(name) {
      assert.ok(Object.hasOwn(dependencies, name), `Unexpected module: ${name}`);
      return dependencies[name];
    } }, { filename });
  return module.exports;
}

const requestId = '00000000-0000-4000-8000-000000000001';
const actorId = '00000000-0000-4000-8000-000000000002';
const updatedAt = '2026-12-19T03:00:00.000Z';
const body = { reason: 'fixture', expected_status: 'approved', expected_updated_at: updatedAt };
function workflowFixture({ role = 'department_staff', startedAt = null, typedActor = true, postApproval = true } = {}) {
  const trace = [], tx = { LOCK: { SHARE: 'share', UPDATE: 'update' } }, reviews = [];
  const row = { status: 'approved', updatedAt, started_at: startedAt, update: async (patch, options) => {
    assert.equal(options.transaction, tx); trace.push('write'); row.status = patch.status;
  } };
  const models = {
    sequelize: { transaction: async (_options, callback) => { trace.push('transaction'); return callback(tx); } },
    CoopRequest: { findByPk: async (id, options) => {
      assert.equal(id, requestId); assert.equal(options.transaction, tx);
      if (options.attributes) return { student_id: 'student-fixture' };
      assert.equal(options.lock, tx.LOCK.UPDATE); trace.push('request lock'); return row;
    } },
    Student: { findByPk: async (id, options) => {
      assert.equal(id, 'student-fixture'); assert.equal(options.transaction, tx);
      assert.equal(options.lock, tx.LOCK.UPDATE); return { id };
    } },
    CoopRequestReview: { create: async (review, options) => {
      assert.equal(options.transaction, tx); trace.push('audit'); reviews.push(review); return review;
    } },
  };
  const { createRoleWorkflowService } = loadSource('services/roleWorkflow.service.js', {
    '../models': models, sequelize: { Op }, '../validators/roleWorkflow.validator': validator,
    './teacherAuth.service': {}, './staffAuth.service': {}, './coopPrerequisites': {},
    './coopAcademic.service': { createAcademicService: () => ({}) }, './teacherSearch.service': {},
    './coopRequestApproval.rules': { ROLE_APPROVAL_STAGES: {} }, './coopRequestReview.compat': {}, './coopDocumentRead.service': {},
    './coopCancellationReadiness': { coopCancellationReadiness: async (_models, transaction) => {
      assert.equal(transaction, tx); trace.push('schema'); return { typedActor, review: true, postApproval };
    } },
    './coopWorkspaceAccess': { resolveStaffActor: async (_models, claims, transaction, locked) => {
      assert.equal(transaction, tx); assert.equal(locked, true);
      return { role, id: claims.id, record: { id: claims.id } };
    } },
    './jobCapacity.service': { lockRequestJob: async () => {} },
  });
  const service = createRoleWorkflowService(models, { staffClaims: { id: actorId } });
  return { cancel: payload => service.reviewRequest('department_staff', actorId, requestId, 'cancel', payload), trace, row, reviews };
}

test('F02 rejects missing preconditions before transaction and either stale value after row lock', async () => {
  const f = workflowFixture();
  for (const payload of [{ reason: body.reason }, { ...body, expected_updated_at: 'bad' }])
    await assert.rejects(f.cancel(payload), { status: 400, code: 'F02_INVALID_CANCEL_PAYLOAD' });
  assert.deepEqual(f.trace, []);
  for (const payload of [{ ...body, expected_status: 'advisor_review' }, { ...body, expected_updated_at: '2026-12-19T02:00:00.000Z' }])
    await assert.rejects(f.cancel(payload), { status: 409, code: 'F02_REQUEST_CHANGED' });
  assert.deepEqual(f.trace, ['transaction', 'request lock', 'transaction', 'request lock']);
  assert.equal(f.row.status, 'approved'); assert.equal(f.reviews.length, 0);
});

test('F02 preserves readiness and started guards, and writes the actual Staff or Admin actor', async () => {
  for (const [options, code] of [[{ typedActor: false }, 'F02_ACTOR_SCHEMA_NOT_READY'],
    [{ postApproval: false }, 'F02_TRANSITION_SCHEMA_NOT_READY'], [{ startedAt: updatedAt }, 'F02_WORK_STARTED']]) {
    const f = workflowFixture(options);
    await assert.rejects(f.cancel(body), { code });
    assert.equal(f.row.status, 'approved'); assert.equal(f.reviews.length, 0);
  }
  for (const role of ['department_staff', 'super_admin']) {
    const f = workflowFixture({ role }); await f.cancel(body);
    assert.deepEqual(f.trace, ['transaction', 'request lock', 'schema', 'write', 'audit']);
    assert.equal(f.reviews[0].actor_role, role);
    assert.equal(f.reviews[0].department_staff_id, role === 'department_staff' ? actorId : null);
    assert.equal(f.reviews[0].super_admin_id, role === 'super_admin' ? actorId : null);
  }
});

test('RBAC-05 document history resolves only the recorded typed actor and preserves unresolved records', async () => {
  const staff = { id: 'staff', first_name: 'Staff', last_name: null };
  const revisions = [{ id: 'staff-record', department_staff_id: 'staff', staff },
    { id: 'direct-admin', super_admin_id: 'admin-one', staff: null },
    { id: 'teacher-admin', super_admin_id: 'admin-two', staff: null },
    { id: 'ambiguous', super_admin_id: 'other', department_staff_id: 'staff', staff },
    { id: 'unresolved', department_staff_id: 'missing', staff: null }];
  const models = { DepartmentStaff: {}, CoopDocumentRevision: { findAll: async options => {
    assert.deepEqual(Array.from(options.where.coop_document_id[Op.in]), ['linked-document']);
    return revisions.map(row => ({ ...row, toJSON: () => row }));
  } }, SuperAdmin: { findAll: async options => {
    assert.deepEqual(Array.from(options.where.id[Op.in]), ['admin-one', 'admin-two']);
    return [{ id: 'admin-one', first_name: 'Admin', last_name: 'Direct' }, { id: 'admin-two', teacher_id: 'teacher' }];
  } }, Teacher: { findAll: async options => {
    assert.deepEqual(Array.from(options.where.id[Op.in]), ['teacher']);
    return [{ id: 'teacher', first_name: 'Teacher', last_name: 'Member' }];
  } } };
  const { createStaffDocumentsService } = loadSource('services/staffDocuments.service.js', {
    'node:crypto': {}, sequelize: { Op }, '../validators/roleWorkflow.validator': validator,
    './coopDocumentTemplate': {}, './companyResponseRules': {}, './coopRequestReview.compat': {},
    './coopApprovalSnapshot.compat': {}, './coopDocumentRead.service': {},
  }, source => source.replace('return { list, detail, mutate,', 'return { documentRevisionHistory, list, detail, mutate,'));
  const result = await createStaffDocumentsService(models).documentRevisionHistory([{ id: 'linked-document' }]);
  assert.deepEqual(Array.from(result, row => row.actor_name), ['Staff', 'Admin Direct', 'Teacher Member', null, null]);
  assert.deepEqual(Array.from(result, row => row.id), revisions.map(row => row.id));
  assert.ok(revisions.every(row => !Object.hasOwn(row, 'actor_name')));
});

test('S06 list/detail/content stay owner-scoped and use the shared document status projection', async () => {
  const owner = 'owner-fixture', foreign = 'foreign-fixture', contentReads = [];
  const documents = [{ document_type: 'cooperation', status: 'generated' }, { document_type: 'placement', status: 'draft' }];
  const stored = { id: requestId, student_id: owner, student: { id: owner }, status: 'approved', documents };
  const tx = {};
  const shared = loadSource('services/coopDocumentRead.service.js', {
    'node:crypto': {}, '../validators/roleWorkflow.validator': validator,
  });
  function matches({ where, transaction }) {
    assert.equal(transaction, tx);
    return where.student_id === stored.student_id && (!where.id || where.id === stored.id);
  }
  const models = {
    sequelize: { transaction: async (options, callback) => { assert.equal(options.readOnly, true); return callback(tx); } },
    CoopRequest: { findAll: async options => matches(options) ? [stored] : [], findOne: async options => matches(options) ? stored : null },
  };
  const controller = loadSource('controllers/coopRequest.controller.js', {
    '../models': models, '../services/coopPrerequisites': { prerequisiteInclude: () => ({}) },
    '../services/coopAcademic.rules': {}, '../services/coopEligibility.service': { createEligibilityService: () => ({}) },
    '../services/coopAcademic.service': { createAcademicService: () => ({ attach: async rows => rows.map(row => ({ ...row })) }) },
    sequelize: { Op }, '../services/jobEligibility': {}, '../services/internthDevelopmentData': {},
    '../services/coopClassAdvisor.service': {}, '../services/coopDepartmentHead.service': { readDepartmentHead: async () => null },
    '../services/unifiedAuth.service': {}, '../validators/roleWorkflow.validator': validator,
    '../services/coopDocumentRead.service': { documentInclude: shared.documentInclude, documentRevisions: async () => [],
      readDocumentContent: async (_models, id, type) => { contentReads.push([id, type]); return { html: '<p>fixture</p>', filename: 'fixture.html' }; } },
  });
  async function read(handler, studentId) {
    const res = { code: 200, set() {}, status(code) { this.code = code; return this; }, json(value) { this.body = value; }, send(value) { this.body = value; } };
    await handler({ user: { id: studentId }, params: { id: requestId, type: 'cooperation', mode: 'preview' }, query: {} }, res);
    return res;
  }
  const mine = await read(controller.getMyCoopRequests, owner);
  assert.equal(mine.body.data[0].documents, documents);
  assert.equal((await read(controller.getCoopRequestById, owner)).body.data.status, 'approved');
  assert.equal((await read(controller.getMyCoopRequests, foreign)).body.data.length, 0);
  assert.equal((await read(controller.getCoopRequestById, foreign)).code, 404);
  assert.equal((await read(controller.getMyDocumentContent, foreign)).code, 404);
  assert.equal(contentReads.length, 0);
  assert.equal((await read(controller.getMyDocumentContent, owner)).body, '<p>fixture</p>');
  assert.deepEqual(contentReads, [[requestId, 'cooperation']]);
});

test('F01 document filters use source status and reject unsupported filters', () => {
  const shared = loadSource('services/coopDocumentRead.service.js', {
    'node:crypto': {}, '../validators/roleWorkflow.validator': validator,
  });
  const m = { sequelize: { literal: source => source } };
  const filter = shared.trackingFilters(m, { academic_year: '2569', semester: '2', program: 'IT', document_type: 'placement', document_status: 'generated' });
  assert.equal(filter.studentWhere.major, 'IT'); assert.equal(filter.period.where.academic_year, 2569); assert.equal(filter.period.where.semester, 2);
  assert.match(filter.predicate, /d\.document_type='placement' AND d\.status='generated'/);
  assert.match(shared.trackingFilters(m, { document_status: 'missing' }).predicate, /^NOT EXISTS /);
  assert.throws(() => shared.trackingFilters(m, { document_status: 'official' }), { status: 400 });
});

test('F03 mockup content requires a generated revision of the selected request and verifies its stored digest', async () => {
  const crypto = require('node:crypto');
  const { readDocumentContent } = loadSource('services/coopDocumentRead.service.js', {
    'node:crypto': crypto, '../validators/roleWorkflow.validator': validator,
  });
  const html = '<p>Mockup fixture</p>', tx = {};
  const revision = { version: 1, status: 'generated', rendered_html: html, content_sha256: crypto.createHash('sha256').update(html).digest('hex') };
  const m = { CoopDocument: { findOne: async ({ where, transaction }) => {
    assert.equal(where.coop_request_id, requestId); assert.equal(where.document_type, 'cooperation'); assert.equal(transaction, tx);
    return { id: 'doc', version: 2, status: 'cancelled' };
  } }, CoopDocumentRevision: { findOne: async ({ where, transaction }) => {
    assert.equal(where.coop_document_id, 'doc'); assert.equal(where.version, 1); assert.equal(transaction, tx); return revision;
  } } };
  const read = () => readDocumentContent(m, requestId, 'cooperation', { version: '1' }, tx);
  const result = await read(); assert.equal(result.html, html); assert.equal(result.filename, 'historical-cooperation-doc-v1.html');
  revision.status = 'draft'; await assert.rejects(read(), { status: 409 });
  revision.status = 'generated'; revision.rendered_html = '<p>Changed fixture</p>'; await assert.rejects(read(), { status: 500 });
});
