const assert = require('node:assert/strict');
const vm = require('node:vm');
const { current, loadFrontend } = require('./check-refactor.cjs');

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

(async function () {
const context = loadFrontend(current);
const appState = vm.runInContext('state', context);
context.markProjectDirty = () => {};
context.showStatus = () => {};
const rows = [];

for (let productIndex = 0; productIndex < 180; productIndex++) {
  const plu = String(100000 + productIndex);
  for (let storeIndex = 0; storeIndex < 84; storeIndex++) {
    const kind = productIndex % 6;
    const calculated = (kind === 0 || kind === 1 || kind === 5) ? 7 : 10;
    const row = {
      id: `${plu}_${storeIndex}`,
      branchCode: 'BKS',
      base: { kdStore: `S${storeIndex}`, namaStore: `Store ${storeIndex}` },
      plu,
      desc: `Product ${productIndex}`,
      distributionType: 'NASIONAL',
      c2: 5,
      nCalculated: calculated,
      nFinal: calculated,
      status: 'NORMAL',
      reviewStatus: '',
      staticFlags: []
    };
    if (kind === 0) {
      row.status = 'NEED REVIEW';
      row.reviewStatus = 'PENDING';
      row.staticFlags = [{ code: 'UPPER_LIMIT_EXCEEDED', label: 'Upper warning' }];
    } else if (kind === 3 || kind === 5) {
      row.reviewStatus = 'RESOLVED';
    } else if (kind === 4 && storeIndex < 42) {
      row.reviewStatus = 'RESOLVED';
    }
    rows.push(row);
  }
}

appState.rows = rows;
appState.auditLog = [];
appState.reviewAreaMode = 'NASIONAL';
appState.reviewBoardRevisionV57 = 0;
context.productReviewBoardV57_.invalidate();

const started = Date.now();
const summary = plain(context.productReviewBoardV57_.buildSummary());
const elapsed = Date.now() - started;
assert.equal(summary.products.length, 180);
assert.equal(summary.counts.total, 180);
assert.equal(summary.counts.anomaly + summary.counts.c2 + summary.counts.clean, 180,
  'anomaly, C2-only and clean are mutually exclusive product categories');
assert.equal(summary.counts.anomaly, 30);
assert.equal(summary.counts.c2, 60);
assert.equal(summary.counts.clean, 90);
assert.equal(summary.byPlu['100000'].category, 'ANOMALY',
  'pending anomaly takes precedence over simultaneous C2 mismatch');
assert.equal(summary.byPlu['100001'].category, 'C2');
assert.equal(summary.byPlu['100002'].category, 'CLEAN');
assert.equal(summary.byPlu['100004'].status, 'PARTIAL');
assert.equal(summary.byPlu['100003'].status, 'REVIEWED');
assert.equal(summary.byPlu['100000'].anomalyCount, 84);
assert.equal(summary.byPlu['100000'].resolvedCount, 0);
assert.equal(summary.byPlu['100000'].rowIndexes.length, 84);
assert.equal(Object.prototype.hasOwnProperty.call(summary.byPlu['100000'], 'rows'), false,
  'summary retains indexes rather than cloning store records');

appState.reviewBoardV57.filter = 'C2';
appState.reviewBoardV57.search = 'Product 1';
const filtered = plain(context.productReviewBoardV57_.filteredProducts(context.productReviewBoardV57_.buildSummary()));
assert.ok(filtered.length > 0);
assert.ok(filtered.every(product => product.category === 'C2' && /Product 1/.test(product.product)));
appState.reviewBoardV57.filter = 'ALL';
appState.reviewBoardV57.search = '';

assert.equal(context.productReviewBoardV57_.c2Mismatch({ c2: 5, nFinal: 10 }), false);
assert.equal(context.productReviewBoardV57_.c2Mismatch({ c2: 5, nFinal: 7 }), true);
assert.equal(context.productReviewBoardV57_.c2Mismatch({ c2: 0, nFinal: 7 }), false);
assert.equal(context.productReviewBoardV57_.c2Mismatch({ c2: 5, nFinal: 0 }), false);
assert.equal(context.productReviewBoardV57_.candidate(7, 5, 'NEAREST'), 5);
assert.equal(context.productReviewBoardV57_.candidate(7, 5, 'DOWN'), 5);
assert.equal(context.productReviewBoardV57_.candidate(7, 5, 'UP'), 10);

context.toggleReviewBoardProductV57_('100000');
context.toggleReviewBoardGroupV57_('100000', 'ANOMALY', 7, true);
context.toggleReviewBoardValueV57_('100000', 'ANOMALY', 7);
assert.equal(Object.keys(appState.reviewBoardV57.anomalySelected['100000']).length, 84,
  'anomaly value group selects its underlying stores');
let expandedHtml = context.productReviewBoardV57_.renderHtml(context.productReviewBoardV57_.buildSummary());
assert.equal((expandedHtml.match(/class="rb57-store"/g) || []).length, 84,
  'opened value group drills down only to its store rows');

const adjustmentIndex = summary.byPlu['100000'].rowIndexes[0];
const originalCalculated = appState.rows[adjustmentIndex].nCalculated;
const originalFlags = JSON.stringify(appState.rows[adjustmentIndex].staticFlags);
assert.equal(context.productReviewBoardV57_.setRows([adjustmentIndex], 5, 'test adjustment', 'TEST_ADJUSTMENT'), 1);
assert.equal(appState.rows[adjustmentIndex].nCalculated, originalCalculated,
  'NPlusCalculated remains immutable');
assert.equal(appState.rows[adjustmentIndex].nFinal, 5);
assert.equal(appState.rows[adjustmentIndex].nAfterReview, 5);
assert.equal(appState.rows[adjustmentIndex].status, 'ADJUSTED');
assert.equal(appState.rows[adjustmentIndex].reviewStatus, 'RESOLVED');
assert.equal(JSON.stringify(appState.rows[adjustmentIndex].staticFlags), originalFlags,
  'warning evidence remains available after adjustment');

const acceptedIndex = summary.byPlu['100000'].rowIndexes[1];
const acceptedBefore = plain(appState.rows[acceptedIndex]);
assert.equal(context.productReviewBoardV57_.acceptRows([acceptedIndex], 'accepted unchanged', 'TEST_ACCEPT'), 1);
assert.equal(appState.rows[acceptedIndex].nFinal, acceptedBefore.nFinal);
assert.equal(appState.rows[acceptedIndex].nCalculated, acceptedBefore.nCalculated);
assert.equal(appState.rows[acceptedIndex].status, acceptedBefore.status);
assert.equal(appState.rows[acceptedIndex].reviewStatus, 'RESOLVED');
assert.deepEqual(plain(appState.rows[acceptedIndex].staticFlags), acceptedBefore.staticFlags);
assert.equal(appState.auditLog.length, 2);

context.productReviewBoardV57_.invalidate();
const html = context.productReviewBoardV57_.renderHtml(context.productReviewBoardV57_.buildSummary());
assert.equal((html.match(/class="rb57-row"/g) || []).length, 180,
  'all 180 products remain present on the default board');
assert.equal(appState.reviewBoardV57.expanded['100000'], true);

const c2Source = context.previewReviewBoardC2V57_.toString();
assert.ok(c2Source.indexOf('appConfirmV2_') < c2Source.indexOf('setRows57'),
  'C2 preview confirmation occurs before mutation');
const c2Product = context.productReviewBoardV57_.buildSummary().byPlu['100001'];
const c2Before = appState.rows[c2Product.c2Indexes[0]].nFinal;
const auditBeforeCancel = appState.auditLog.length;
context.document.getElementById = id => id === 'rb57C2Scope_100001' ? { value: 'ALL' } : null;
context.appConfirmV2_ = async () => false;
await context.previewReviewBoardC2V57_('100001');
assert.equal(appState.rows[c2Product.c2Indexes[0]].nFinal, c2Before,
  'cancelled C2 preview does not mutate values');
assert.equal(appState.auditLog.length, auditBeforeCancel,
  'cancelled C2 preview does not write audit entries');
assert.match(context.openReviewBoardMatrixV57_.toString(), /setTableMode/);
assert.equal(typeof context.openEditModal, 'function');

const liveSummary = plain(context.productReviewBoardV57_.buildSummary());
appState.hasLiveCalculationSession = false;
context.productReviewBoardV57_.invalidate();
const historicalSummary = plain(context.productReviewBoardV57_.buildSummary());
assert.deepEqual(historicalSummary.products, liveSummary.products,
  'board semantics are identical for current session and historical rows');

console.log(`Product Review Board: 180 products / ${rows.length.toLocaleString()} records summarized in ${elapsed} ms; category precedence, C2 modes, audit and immutable calculated values pass.`);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
