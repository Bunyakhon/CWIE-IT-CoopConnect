import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// Exercise the actual matching/UI source with synthetic DOM/API; no browser or network.
const source = fs.readFileSync(new URL('../src/pages/student_coop.js', import.meta.url), 'utf8');
const block = source.slice(source.indexOf('const jobMatchingSkillsBtn ='), source.indexOf('// General browsing is independent'));
const cards = fs.readFileSync(new URL('../src/pages/studentJobRecommendations.js', import.meta.url), 'utf8').replace(/^export /gm, '');
const flatten = element => [element, ...element.children.flatMap(flatten)];
const saved = { computer_skills: [], related_skills: null, major: 'INE' };
function result(mode = 'combined', fallback = null) {
  return { matches: [], matching_source: saved, matching_analysis: { mode, requested_mode: 'combined', computed: true,
    candidate_job_count: 3, algorithm: 'TF-IDF + cosine similarity', fallback_reason: fallback,
    weights: mode === 'combined' ? { profile: 0.3, resume: 0.7 } : { [mode === 'skills' ? 'profile' : 'resume']: 1 } } };
}
function harness(reply = async () => result()) {
  class Element {
    constructor(tag = 'div') { this.tagName = tag.toUpperCase(); this.children = []; this.textContent = ''; this.className = ''; this.dataset = {}; this.attributes = {}; this.events = {}; this.style = {};
      this.classList = { contains: value => this.className.split(' ').includes(value), add() {}, remove() {} }; }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; this.textContent = ''; }
    setAttribute(key, value) { this.attributes[key] = value; }
    addEventListener(type, listener) { this.events[type] = listener; }
    querySelector(tag) { return this.children.find(child => child.tagName === tag.toUpperCase()); }
  }
  const nodes = new Map([...block.matchAll(/getElementById\("([^"]+)"\)/g)].map(([, id]) => [id, new Element()]));
  nodes.get('jobMatchingEmpty').append(new Element('h4'), new Element('p'));
  const document = { getElementById: id => nodes.get(id), events: {}, addEventListener(type, listener) { this.events[type] = listener; },
    createElement: tag => new Element(tag), createTextNode: text => Object.assign(new Element('#text'), { textContent: text }) };
  let token = 'owner-session'; const calls = [];
  const context = { document, currentStudent: {}, studentCompanyWorkspace: { openCompany() {} }, canUseCoopFeatures: () => true,
    getStudentToken: () => token, getMyJobMatchingSource: async () => ({ matching_source: saved }),
    getMyJobMatches: async options => { calls.push(options); return reply(options); },
    setText: (node, text) => { if (node) node.textContent = text; },
    showMessage: (node, text, tone) => { node.textContent = text; node.tone = tone; }, clearMessage: node => { node.textContent = ''; },
    setButtonLoading: (node, loading) => { node.disabled = loading; }, clearAuthentication() {}, redirectToLogin() {},
    window: { clearInterval() {}, clearTimeout() {} } };
  vm.runInNewContext(cards + '\n' + block, context);
  return { context, calls, document, node: id => nodes.get(id), text: id => flatten(nodes.get(id)).map(node => node.textContent).join(' '), setToken: value => { token = value; } };
}

test('Combined omits source, shows actual 30/70 metadata and serializes duplicate requests across all three buttons', async () => {
  let resolve; const h = harness(() => new Promise(done => { resolve = done; }));
  const pending = h.context.loadJobMatches('combined');
  for (const id of ['jobMatchingSkillsBtn', 'jobMatchingResumeBtn', 'jobMatchingCombinedBtn']) assert.equal(h.node(id).disabled, true);
  await h.context.loadJobMatches('resume'); assert.equal(h.calls.length, 1); assert.equal(h.calls[0].source, undefined);
  resolve(result()); await pending;
  assert.match(h.node('jobMatchingResultSource').textContent, /ทักษะและ Resume/);
  assert.match(h.text('jobMatchingAnalysis'), /ทักษะ 30% \+ Resume 70%/);
  assert.match(h.text('jobMatchingAnalysis'), /ไม่ใช่เปอร์เซ็นต์โอกาสได้งาน/);
  assert.equal(h.node('jobMatchingCombinedBtn').disabled, false);
});

test('Combined fallback shows actual source/100% and reason from the response', async () => {
  for (const [mode, reason, expected] of [['skills', 'resume_pending', 'ระหว่างอ่านข้อความ'], ['resume', 'profile_missing', 'ยังไม่มีทักษะ']]) {
    const h = harness(async () => result(mode, reason)); await h.context.loadJobMatches('combined');
    assert.equal(h.calls[0].source, undefined);
    assert.equal(h.node('jobMatchingResultSource').textContent, `วิเคราะห์จาก: ${mode === 'skills' ? 'ทักษะ' : 'Resume'}`);
    assert.match(h.text('jobMatchingAnalysis'), /100%/); assert.ok(h.text('jobMatchingAnalysis').includes(expected));
    assert.doesNotMatch(h.text('jobMatchingAnalysis'), /30%|70%/);
  }
});

test('pending and failed explicit Resume retain 422 UI validation and retry without a fallback success', async () => {
  for (const [status, expected] of [['pending', 'ระหว่างอ่านข้อความ'], ['failed', 'ไม่สำเร็จ']]) {
    const h = harness(async () => { throw Object.assign(new Error('unavailable'), { status: 422, data: { code: 'MATCH_RESUME_TEXT_REQUIRED', resume_status: status } }); });
    await h.context.loadJobMatches('resume'); assert.equal(h.calls[0].source, 'resume');
    assert.equal(h.node('jobMatchingMessage').tone, 'error'); assert.ok(h.node('jobMatchingMessage').textContent.includes(expected));
    assert.equal(h.node('jobMatchingRetry').hidden, false); assert.equal(h.node('jobMatchingResults').children.length, 0);
  }
});

test('session/profile invalidation prevents a stale Combined response from becoming the latest mode', async () => {
  for (const changed of ['session', 'saved']) {
    let resolve; const h = harness(() => new Promise(done => { resolve = done; }));
    const pending = h.context.loadJobMatches('combined');
    if (changed === 'session') h.setToken('different-session');
    else h.document.events['student-profile-state']({ detail: { outcome: 'saved' } });
    resolve(result()); await pending;
    assert.equal(h.node('jobMatchingResultSource').hidden, true); assert.equal(h.node('jobMatchingResults').children.length, 0);
  }
});

test('Combined API uses the existing no-query POST contract', async () => {
  const calls = [], context = { URLSearchParams, apiRequest: async (...args) => { calls.push(args); } };
  const adapter = fs.readFileSync(new URL('../src/api/jobMatching.api.js', import.meta.url), 'utf8').replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');
  vm.runInNewContext(adapter, context); await context.getMyJobMatches({ source: undefined });
  assert.equal(calls[0][0], '/api/job-matches/me'); assert.equal(calls[0][1].method, 'POST');
});
