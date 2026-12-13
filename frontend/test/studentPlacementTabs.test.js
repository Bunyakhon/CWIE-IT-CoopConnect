import test from 'node:test';
import assert from 'node:assert/strict';
import { mountStudentPlacementTabs } from '../src/pages/studentPlacementTabs.js';

// Small in-memory DOM adapter: exercise movement/state/listeners without a browser.
function fixture() {
  const nodes = new Map();
  class Element {
    constructor() {
      this.children = []; this.attributes = {}; this.listeners = {}; this.hidden = false;
      const classes = new Set();
      this.classList = { add: (...names) => names.forEach(name => classes.add(name)), remove: name => classes.delete(name), contains: name => classes.has(name) };
    }
    set id(value) { this._id = value; nodes.set(value, this); }
    get id() { return this._id; }
    setAttribute(name, value) { this.attributes[name] = value; }
    addEventListener(name, action) { (this.listeners[name] ||= []).push(action); }
    append(...items) {
      for (const item of items) {
        if (item.parent) item.parent.children.splice(item.parent.children.indexOf(item), 1);
        item.parent = this; this.children.push(item);
      }
    }
    querySelector() { return this.children.find(child => child.classList.contains('panel-header')); }
    focus() { document.activeElement = this; }
    fire(name, event = {}) { for (const listener of this.listeners[name] || []) listener(event); }
  }
  const document = { createElement: () => new Element(), getElementById: id => nodes.get(id), activeElement: null };
  for (const [parentId, extraId, primaryId] of [['panel-evaluate', 'panel-company-recommendation', 'studentEvaluationTab'], ['panel-daily', 'panel-work-location', 'studentWorkLogTab']]) {
    const parent = new Element(), header = new Element(), form = new Element(), extra = new Element();
    parent.id = parentId; parent.classList.add('content-panel'); header.classList.add('panel-header');
    form.id = primaryId + 'ExistingForm'; form.draft = 'unsaved synthetic Unicode 🧑‍💻'; form.addEventListener('submit', () => {});
    parent.append(header, form); extra.id = extraId; extra.classList.add('content-panel'); extra.draft = 'existing placement draft';
  }
  let tabs; const navigations = [];
  tabs = mountStudentPlacementTabs({ document, onNavigate(id) { navigations.push(id); tabs.select(id); } });
  return { document, tabs, navigations, node: id => nodes.get(id) };
}

test('both groups default to their original workflow and retain original form nodes/listeners', () => {
  const f = fixture();
  for (const [parent, extra, primary] of [['panel-evaluate', 'panel-company-recommendation', 'studentEvaluationTab'], ['panel-daily', 'panel-work-location', 'studentWorkLogTab']]) {
    assert.equal(f.node(primary).hidden, false); assert.equal(f.node(extra).hidden, true);
    assert.equal(f.node(extra).parent, f.node(parent)); assert.equal(f.node(extra).classList.contains('content-panel'), false);
    const form = f.node(primary + 'ExistingForm'); assert.equal(form.parent, f.node(primary));
    assert.equal(form.draft, 'unsaved synthetic Unicode 🧑‍💻'); assert.equal(form.listeners.submit.length, 1);
    assert.equal(f.node(primary + 'Button').attributes['aria-selected'], 'true');
  }
});

test('legacy targets resolve to parent navigation; repeated switching preserves drafts and isolated selected state', () => {
  const f = fixture(); f.node('panel-evaluate').classList.add('active');
  assert.equal(f.tabs.resolve('panel-company-recommendation'), 'panel-evaluate'); assert.equal(f.tabs.resolve('panel-work-location'), 'panel-daily');
  assert.equal(f.tabs.resolve('panel-request'), 'panel-request');
  for (let i = 0; i < 3; i++) {
    f.node('panel-company-recommendationButton').fire('click'); assert.equal(f.tabs.isActive('panel-company-recommendation'), true);
    assert.equal(f.node('studentEvaluationTab').hidden, true); assert.equal(f.node('studentWorkLogTab').hidden, false);
    f.node('studentEvaluationTabButton').fire('click'); assert.equal(f.tabs.isActive('panel-company-recommendation'), false);
  }
  assert.equal(f.node('panel-company-recommendation').draft, 'existing placement draft');
  assert.equal(f.node('studentEvaluationTabExistingForm').listeners.submit.length, 1);
  assert.equal(f.node('panel-company-recommendationButton').listeners.click.length, 1);
});

test('tabs expose associated panels, roving focus, arrows and Home/End navigation', () => {
  const f = fixture(), primary = f.node('studentWorkLogTabButton'), extra = f.node('panel-work-locationButton');
  assert.equal(primary.attributes['aria-controls'], 'studentWorkLogTab');
  assert.equal(f.node('panel-work-location').attributes['aria-labelledby'], extra.id);
  let prevented = 0;
  primary.fire('keydown', { key: 'ArrowRight', preventDefault() { prevented++; } });
  assert.equal(f.document.activeElement, extra); assert.equal(extra.tabIndex, 0); assert.equal(primary.tabIndex, -1);
  extra.fire('keydown', { key: 'Home', preventDefault() { prevented++; } }); assert.equal(f.document.activeElement, primary);
  primary.fire('keydown', { key: 'End', preventDefault() { prevented++; } }); assert.equal(f.document.activeElement, extra);
  assert.equal(prevented, 3); assert.deepEqual(f.navigations, ['panel-work-location', 'panel-daily', 'panel-work-location']);
});
