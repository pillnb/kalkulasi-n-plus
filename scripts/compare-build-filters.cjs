const assert = require('node:assert/strict');
const vm = require('node:vm');
const { before, after } = require('./check-refactor.cjs');
function run(context, rows, area, hasSelect) {
  const calls = [], select = { value: 'old' };
  context.populateSelect = (...args) => calls.push(JSON.parse(JSON.stringify(args)));
  context.document.getElementById = () => hasSelect ? select : null;
  context.updateBulkToolbarV15_ = () => calls.push(['toolbar', select.value]);
  context.fixture = rows; context.area = area;
  vm.runInContext('state.rows=fixture; state.reviewAreaMode=area;', context);
  context.buildFilters();
  return calls;
}
let cases = 0;
for (const rows of [[], [{ branchCode: 'B', plu: 123, buyer: 'Buyer', base: { jenis: 'REGULER', type: 'A', rangeSales: 'HIGH' } }]]) {
  for (const area of ['', 'NASIONAL', 'TITIP']) {
    for (const hasSelect of [true, false]) {
      assert.deepEqual(run(after, rows, area, hasSelect), run(before, rows, area, hasSelect));
      cases++;
    }
  }
}
console.log(`${cases} buildFilters call-order comparisons passed.`);
