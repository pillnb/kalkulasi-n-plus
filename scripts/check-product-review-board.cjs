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
const storeCount = 560;

for (let productIndex = 0; productIndex < 180; productIndex++) {
  const plu = String(100000 + productIndex);
  for (let storeIndex = 0; storeIndex < storeCount; storeIndex++) {
    const kind = productIndex % 6;
    const calculated = (kind === 0 || kind === 1 || kind === 5) ? 7 : 10;
    const row = {
      id: `${plu}_${storeIndex}`,
      branchCode: 'BKS',
      base: { kdStore: `S${storeIndex}`, namaStore: `Store ${storeIndex}` },
      plu,
      desc: `Product ${productIndex}`,
      distributionType: 'NASIONAL',
      targetQtyCabang: 999999,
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
appState.currentProjectId = 'P_DEVIATION';
appState.reviewTargetMasterV36 = { projectId: 'P_DEVIATION', loaded: true, loading: false, source: 'TARGET_FILE_CURRENT', byPlu: {} };
for (let productIndex = 0; productIndex < 180; productIndex++) {
  const plu = String(100000 + productIndex);
  const kind = productIndex % 6;
  const target = kind === 0 ? 3333 : kind === 1 ? 4000 : kind === 2 ? 5333 : kind === 3 ? 5667 : kind === 4 ? 6667 : null;
  if (target !== null) appState.reviewTargetMasterV36.byPlu[plu] = { targetOgm: target, targetOgmByBranch: { BKS: target } };
}
context.productReviewBoardV57_.invalidate();

const started = Date.now();
const summary = plain(context.productReviewBoardV57_.buildSummary());
const elapsed = Date.now() - started;
assert.equal(summary.products.length, 180);
assert.equal(summary.counts.total, 180);
assert.equal(summary.counts.above, 60);
assert.equal(summary.counts.within, 60);
assert.equal(summary.counts.below, 30);
assert.equal(summary.counts.missing, 30);
assert.equal(summary.counts.reviewed, 60);
assert.equal(summary.counts.pending, 120);
assert.equal(summary.byPlu['100000'].band, 'ABOVE');
assert.equal(summary.byPlu['100001'].band, 'WITHIN');
assert.equal(summary.byPlu['100004'].band, 'BELOW');
assert.equal(summary.byPlu['100005'].band, 'MISSING');
assert.equal(summary.byPlu['100005'].target, null);
assert.equal(summary.byPlu['100005'].gap, null);
assert.equal(summary.byPlu['100005'].deviation, null);
assert.notEqual(summary.byPlu['100005'].target, rows[summary.byPlu['100005'].rowIndexes[0]].targetQtyCabang,
  'missing Target OGM is never replaced with RAW Target Qty');
assert.equal(summary.byPlu['100004'].reviewState, 'PARTIAL');
assert.equal(summary.byPlu['100003'].reviewState, 'REVIEWED');
assert.equal(summary.byPlu['100000'].anomalyCount, storeCount);
assert.equal(summary.byPlu['100000'].c2IssueCount, 0,
  'unresolved anomaly records do not enter C2 cleanup');
assert.equal(summary.byPlu['100000'].resolvedCount, 0);
assert.equal(summary.byPlu['100000'].rowIndexes.length, storeCount);
assert.equal(Object.prototype.hasOwnProperty.call(summary.byPlu['100000'], 'rows'), false,
  'summary retains indexes rather than cloning store records');

appState.reviewBoardV57.filter = 'ABOVE';
appState.reviewBoardV57.search = 'Product 1';
const filtered = plain(context.productReviewBoardV57_.filteredProducts(context.productReviewBoardV57_.buildSummary()));
assert.ok(filtered.length > 0);
assert.ok(filtered.every(product => product.band === 'ABOVE' && /Product 1/.test(product.product)));
appState.reviewBoardV57.filter = 'ALL';
appState.reviewBoardV57.search = '';

assert.equal(context.productReviewBoardV57_.c2Mismatch({ c2: 5, nFinal: 10 }), false);
assert.equal(context.productReviewBoardV57_.c2Mismatch({ c2: 5, nFinal: 7 }), true);
assert.equal(context.productReviewBoardV57_.c2Mismatch({ c2: 0, nFinal: 7 }), false);
assert.equal(context.productReviewBoardV57_.c2Mismatch({ c2: 5, nFinal: 0 }), false);
assert.equal(context.productReviewBoardV57_.candidate(7, 5, 'NEAREST'), 5);
assert.equal(context.productReviewBoardV57_.candidate(7, 5, 'DOWN'), 5);
assert.equal(context.productReviewBoardV57_.candidate(7, 5, 'UP'), 10);
assert.equal(context.productReviewBoardV57_.deviation(5240, 4500), 740 / 4500);
assert.equal(context.productReviewBoardV57_.band(5240, 4500), 'ABOVE');
assert.equal(context.productReviewBoardV57_.band(8310, 8200), 'WITHIN');
assert.equal(context.productReviewBoardV57_.band(5120, 5600), 'BELOW');
assert.equal(context.productReviewBoardV57_.band(5120, null), 'MISSING');
const impact = plain(context.productReviewBoardV57_.impact({ currentTotal: 5240, target: 4500 }, -481));
assert.equal(impact.after, 4759);
assert.equal(impact.gapAfter, 259);
assert.equal(impact.deviationAfter, 259 / 4500);
assert.equal(impact.bandAfter, 'ABOVE');
assert.equal(impact.minimumToTolerance, 169);
const withinImpact = plain(context.productReviewBoardV57_.impact({ currentTotal: 5240, target: 4500 }, -665));
assert.equal(withinImpact.after, 4575);
assert.equal(withinImpact.bandAfter, 'WITHIN');

context.selectReviewBoardProductV57_('100000');
context.toggleReviewBoardGroupV57_('100000', 'ANOMALY', 7, true);
context.toggleReviewBoardValueV57_('100000', 'ANOMALY', 7);
assert.equal(Object.keys(appState.reviewBoardV57.anomalySelected['100000']).length, storeCount,
  'anomaly value group selects its underlying stores');
let expandedHtml = context.productReviewBoardV57_.renderHtml(context.productReviewBoardV57_.buildSummary());
assert.equal((expandedHtml.match(/class="rb57-store"/g) || []).length, storeCount,
  'opened value group drills down only to its store rows');

let previewDetail = '';
context.document.getElementById = id => {
  if (id === 'rb57AnomalyScope_100000') return { value: 'ALL' };
  if (id === 'rb57AnomalyValue_100000') return { value: '5' };
  if (id === 'rb57AnomalyReason_100000') return { value: 'fixture preview' };
  return null;
};
context.appConfirmV2_ = async (title, message, detail) => {
  previewDetail = `${title} | ${message} | ${detail}`;
  return false;
};
const previewBefore = appState.rows[summary.byPlu['100000'].rowIndexes[0]].nFinal;
await context.applyReviewBoardAnomalyV57_('100000');
assert.match(previewDetail, /PRODUCT IMPACT/);
assert.match(previewDetail, /Gap/);
assert.match(previewDetail, /Deviation/);
assert.equal(appState.rows[summary.byPlu['100000'].rowIndexes[0]].nFinal, previewBefore,
  'cancelled adjustment impact preview does not mutate rows');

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
assert.equal((html.match(/class="rb57-row(?:\s|\")/g) || []).length, 180,
  'all 180 products remain present on the default board');
assert.match(html, /<th>Target<\/th><th>N\+ Final<\/th><th>Gap<\/th><th>Deviation<\/th>/,
  'the master table is deviation-first');
assert.match(html, /<th>Action<\/th>/, 'the master table exposes an explicit product action');
assert.equal(appState.reviewBoardV57.selectedPlu, '100000');

const c2Source = context.previewReviewBoardC2V57_.toString();
assert.ok(c2Source.indexOf('appConfirmV2_') < c2Source.indexOf('setRows57'),
  'C2 preview confirmation occurs before mutation');
let c2Product = context.productReviewBoardV57_.buildSummary().byPlu['100001'];
appState.rows[c2Product.c2Indexes[0]].nFinal = 3;
appState.reviewBoardV57.c2Mode['100001'] = 'DOWN';
context.productReviewBoardV57_.invalidate();
c2Product = context.productReviewBoardV57_.buildSummary().byPlu['100001'];
const c2Before = appState.rows[c2Product.c2Indexes[0]].nFinal;
const auditBeforeCancel = appState.auditLog.length;
context.document.getElementById = id => id === 'rb57C2Scope_100001' ? { value: 'ALL' } : null;
let c2PreviewDetail = '';
context.appConfirmV2_ = async (title, message, detail) => { c2PreviewDetail = `${title} | ${message} | ${detail}`; return false; };
await context.previewReviewBoardC2V57_('100001');
assert.match(c2PreviewDetail, /records become zero/);
assert.match(c2PreviewDetail, /PRODUCT IMPACT/);
assert.equal(appState.rows[c2Product.c2Indexes[0]].nFinal, c2Before,
  'cancelled C2 preview does not mutate values');
assert.equal(appState.auditLog.length, auditBeforeCancel,
  'cancelled C2 preview does not write audit entries');
assert.match(context.openReviewBoardMatrixV57_.toString(), /setTableMode/);
assert.equal(typeof context.openEditModal, 'function');
assert.match(current, /Advanced Bulk Adjustment/, 'Advanced Bulk Adjustment remains available');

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
