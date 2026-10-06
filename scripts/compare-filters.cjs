const assert = require('node:assert/strict');
const vm = require('node:vm');
const { baseline, current, loadFrontend } = require('./check-refactor.cjs');

function prepare(html) {
  // Expose closure-local selectors only in the test VM, never in production.
  html = html.replace('  function updateAllStatus29_(){',
    'window.testSelectors = [computeMatrixRows29_, productReviewSource29_];\n  function updateAllStatus29_(){');
  const context = loadFrontend(html);
  context.document.getElementById = id => context.inputs[id] || null;
  return context;
}
const before = prepare(baseline), after = prepare(current);
const rows = [];
for (const area of ['NASIONAL', 'TITIP', 'UNCLASSIFIED']) {
  for (const status of ['NORMAL', 'NEED_REVIEW', 'WARNING', 'EXCEPTION', 'CONFIRMATION REQUIRED', 'ADJUSTED', 'FINALIZED']) {
    for (const reviewStatus of ['', 'PENDING', 'RESOLVED', 'CONFIRMED']) {
      for (const nFinal of [undefined, null, '', 0, '2', 5, 'bad']) {
        const i = rows.length;
        rows.push({ id: i, distributionType: area, status, reviewStatus, nFinal,
          branchCode: i % 2 ? 'SCZ1' : 'SGZ1', plu: i % 2 ? '123' : '456',
          desc: 'Test item', buyer: 'Buyer', kategori: 'Category', divisi: 'Division',
          sndAction: 'Setting N+', isWhAllocation: i % 2 === 0,
          staticFlags: i % 3 ? [{ code: 'C2_MISSING' }] : [],
          base: { kdStore: 'S1', namaStore: 'Toko', jenis: 'REGULER', type: 'A', rangeSales: 'HIGH' } });
      }
    }
  }
}
const variants = [{}];
const choices = {
  searchInput: ['test', 'TOKO', 'missing'], filterBranch: ['SCZ1', 'missing'],
  filterJenis: ['REGULER', 'missing'], filterType: ['A', 'missing'],
  filterBuyer: ['Buyer', 'missing'], filterCategory: ['Category', 'missing'],
  filterDivision: ['Division', 'missing'], filterSnd: ['Setting N+', 'missing'],
  filterPlu: ['123', 'missing'], filterRangeSales: ['HIGH', 'missing'],
  filterWarningV16: ['C2_MISSING', 'missing'], filterStatus: ['NORMAL', 'NEED REVIEW', 'ADJUSTED']
};
for (const [id, values] of Object.entries(choices)) {
  for (const value of values) variants.push({ [id]: { value } });
}
for (const op of ['ANY', 'EQ', 'GT', 'GTE', 'LT', 'LTE', 'UNKNOWN']) {
  for (const value of ['', '0', '2', 'bad', '  ']) {
    variants.push({ filterNPlusOp: { value: op }, filterNPlusValue: { value } });
  }
}
let comparisons = 0;
for (const area of ['NASIONAL', 'TITIP']) {
  for (let toggles = 0; toggles < 8; toggles++) {
    for (const variant of variants) {
      for (const context of [before, after]) {
        context.inputs = { ...variant, anomalyOnly: { checked: !!(toggles & 1) },
          adjustedOnly: { checked: !!(toggles & 2) }, whOnly: { checked: !!(toggles & 4) } };
        context.fixture = rows;
        context.area = area;
        vm.runInContext('state.rows=fixture; state.reviewAreaMode=area;', context);
      }
      for (let selector = 0; selector < 2; selector++) {
        const expected = Array.from(before.testSelectors[selector](), r => r.id);
        const actual = Array.from(after.testSelectors[selector](), r => r.id);
        assert.deepEqual(actual, expected, `selector ${selector}, area ${area}, toggles ${toggles}, ${JSON.stringify(variant)}`);
        comparisons++;
      }
    }
  }
}
console.log(`${comparisons} Matrix/Product selector comparisons passed across ${rows.length} records.`);
