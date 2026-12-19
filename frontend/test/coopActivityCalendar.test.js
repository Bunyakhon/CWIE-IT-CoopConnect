import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { activityCalendarRange, activityDateButton, calendarDays } from '../src/pages/coopActivityView.js';

// Load the actual renderer, bypassing only Vite's CSS import in Node.
const moduleUrl = new URL('../src/pages/coopAnnualSchedule.js', import.meta.url);
const rendererSource = fs.readFileSync(moduleUrl, 'utf8')
  .replace("'./coopActivityView.js'", JSON.stringify(new URL('./coopActivityView.js', moduleUrl).href))
  .replace(/^import '\.\.\/styles\/coop_annual_schedule\.css';\r?$/m, '');
const { renderAnnualSchedule } = await import('data:text/javascript,' + encodeURIComponent(rendererSource));

const document = {
  createElement(tag) {
    const children = [], attrs = {}, listeners = {};
    return { tag, children, attrs, ownerDocument: document, dataset: {}, classList: new Set(),
      append: (...nodes) => children.push(...nodes), replaceChildren: () => children.splice(0),
      setAttribute: (key, value) => { attrs[key] = value; },
      addEventListener: (type, listener) => { listeners[type] = listener; },
      click: () => listeners.click() };
  },
};
const find = (el, predicate) => [el, ...el.children.flatMap(child => find(child, () => true))].filter(predicate);
const activity = (id, start, end) => ({ id, title: id, status: 'published', is_all_day: true, starts_at: start, ends_at: end });
const crossing = activity('crossing', '2026-12-31T00:00+07:00', '2027-01-03T00:00+07:00');

test('monthly date buttons pass only overlapping Bangkok activities, including the visible end day', () => {
  const overlapping = activity('overlapping', '2027-01-02T00:00+07:00', '2027-01-03T00:00+07:00');
  const rows = [crossing, overlapping];
  const december = calendarDays('2026-12', rows), january = calendarDays('2027-01', rows);
  assert.deepEqual(december.at(-1).activities, [crossing]);
  assert.deepEqual(january[0].activities, [crossing]);
  const selected = [];
  for (const day of january.slice(1, 3)) {
    const date = activityDateButton(document, String(day.day), day.date, day.activities, (...args) => selected.push(args));
    assert.equal(date.type, 'button');
    assert.equal(date.attrs['aria-label'], `ดูกิจกรรม ${day.date}`);
    date.click();
    assert.equal(selected.at(-1)[2], date);
  }
  assert.deepEqual(selected.map(([date, activities]) => [date, activities.map(row => row.id)]), [
    ['2027-01-02', ['crossing', 'overlapping']], ['2027-01-03', []],
  ]);
});

test('annual Staff dates link all activities in the displayed range without changing public/Student dates', () => {
  const sameRange = { ...crossing, id: 'same-range', title: 'Same range' };
  const other = activity('other', '2027-01-03T00:00+07:00', '2027-01-04T00:00+07:00');
  const data = { academic_year: 2569, groups: [], activities: [other, sameRange, crossing] };
  const root = document.createElement('div'), selected = [], details = [];
  const dateButtons = () => find(root, el => el.tag === 'button' && el.attrs['aria-label']?.startsWith('ดูกิจกรรม '));
  renderAnnualSchedule(root, data, id => details.push(id), { onDateSelect: (...args) => selected.push(args) });
  const label = activityCalendarRange(crossing);
  const matching = dateButtons().filter(button => button.textContent === label);
  assert.equal(matching.length, 2); // Two overlapping rows, same displayed date range.
  matching[0].click();
  assert.deepEqual(selected[0], [label, [crossing, sameRange], matching[0]]);
  find(root, el => el.tag === 'button' && el.textContent === 'crossing').at(0).click();
  assert.deepEqual(details, ['crossing']);
  renderAnnualSchedule(root, data, id => details.push(id));
  assert.deepEqual(dateButtons(), []);
  renderAnnualSchedule(root, data);
  assert.equal(find(root, el => el.tag === 'button').length, 0);
});
