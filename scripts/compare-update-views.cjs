const assert = require('node:assert/strict');
const vm = require('node:vm');
const { before, after } = require('./check-refactor.cjs');
function run(context, hasRows, lastUpdated, hasElement, area) {
  const calls = [], timers = [], elements = { filterDistribution: { value: 'old' }, lastUpdatedText: {} };
  for (const name of ['updateOverview', 'renderCalculationView', 'renderValidation', 'renderHistory', 'applyFilters', 'renderEmptyDashboard']) {
    context[name] = () => calls.push(name);
  }
  context.formatDateTime = value => 'DATE:' + value;
  context.document.getElementById = id => hasElement ? elements[id] : null;
  context.setTimeout = (fn, delay) => { timers.push(fn); calls.push(['timer', delay, fn.name || fn.toString()]); };
  context.fixture = hasRows ? [{ id: 1 }] : [];
  context.date = lastUpdated; context.area = area;
  vm.runInContext('state.rows=fixture; state.filteredRows=[]; state.lastUpdated=date; state.reviewAreaMode=area;', context);
  let error;
  try { context.updateAllViews(); } catch (e) { error = e.name; }
  // Execute the first deferred callback to compare area/filter effects.
  if (timers.length) timers[0]();
  return { calls, error, elements, filtered: vm.runInContext('JSON.stringify(state.filteredRows)', context) };
}
let cases = 0;
for (const hasRows of [false, true]) for (const lastUpdated of ['', '2026-01-01']) {
  for (const hasElement of [false, true]) for (const area of ['', 'NASIONAL', 'TITIP']) {
    assert.deepEqual(run(after, hasRows, lastUpdated, hasElement, area), run(before, hasRows, lastUpdated, hasElement, area));
    cases++;
  }
}
console.log(`${cases} updateAllViews immediate/deferred call-order comparisons passed.`);
