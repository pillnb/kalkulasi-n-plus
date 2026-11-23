const assert = require('node:assert/strict');
const vm = require('node:vm');
const current = require('node:fs').readFileSync('Index.html','utf8');
const { loadFrontend } = require('./lib/load-frontend.cjs');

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
assert.equal(summary.counts.reviewed, 120);
assert.equal(summary.counts.pending, 60);
assert.equal(summary.byPlu['100000'].band, 'ABOVE');
assert.equal(summary.byPlu['100001'].band, 'WITHIN');
assert.equal(summary.byPlu['100004'].band, 'BELOW');
assert.equal(summary.byPlu['100005'].band, 'MISSING');
assert.equal(summary.byPlu['100005'].target, null);
assert.equal(summary.byPlu['100005'].gap, null);
assert.equal(summary.byPlu['100005'].deviation, null);
assert.notEqual(summary.byPlu['100005'].target, rows[summary.byPlu['100005'].rowIndexes[0]].targetQtyCabang,
  'missing Target OGM is never replaced with RAW Target Qty');
assert.equal(summary.byPlu['100004'].reviewState, 'REVIEWED');
assert.equal(summary.byPlu['100003'].reviewState, 'REVIEWED');
assert.equal(summary.byPlu['100000'].anomalyCount, storeCount);
assert.equal(summary.byPlu['100000'].targetQtyCabang, 999999,
  'Target Qty Branch is counted once, not once per store record');
assert.equal(summary.byPlu['100000'].targetBranchRows.length, 1);
assert.equal(summary.byPlu['100000'].targetBranchRows[0].branch, 'BKS');
assert.equal(summary.byPlu['100000'].targetBranchRows[0].targetOgm, 3333);
assert.equal(summary.byPlu['100000'].targetBranchRows[0].targetQtyCabang, 999999);
assert.equal(summary.byPlu['100000'].targetBranchRows[0].currentNPlus, 3920);
assert.equal(summary.byPlu['100000'].targetBranchRows[0].gapOgm, 587);
assert.equal(summary.byPlu['100000'].c2IssueCount, storeCount,
  'Upper and C2 warnings may appear in both review layers');
assert.equal(summary.byPlu['100000'].resolvedCount, 0);
assert.equal(summary.byPlu['100000'].rowIndexes.length, storeCount);
assert.equal(Object.prototype.hasOwnProperty.call(summary.byPlu['100000'], 'rows'), false,
  'summary retains indexes rather than cloning store records');

appState.targetDataParsed = { items: [{ plu: '100001', c2: 12 }] };
context.productReviewBoardV57_.invalidate();
const targetC2Summary = plain(context.productReviewBoardV57_.buildSummary());
assert.equal(targetC2Summary.byPlu['100001'].c2, 12,
  'uploaded TARGET C2 takes precedence over persisted row values');
assert.equal(context.productReviewBoardV57_.c2Mismatch({
  plu: '100001', c2: 5, nFinal: 10
}), true, 'C2 mismatch evaluation uses the uploaded TARGET C2');
appState.reviewBoardV58.displayProjectV85 = appState.currentProjectId;
appState.reviewBoardV58.displayRowsV85 = appState.rows;
appState.reviewBoardV58.visibleProductsV85 = {'100001':true};
appState.reviewBoardV58.selectedPlu = '100001';
const reviewHtml = context.productReviewWorkbenchV58_.renderHtml(
  context.productReviewWorkbenchV58_.summary()
);
assert.match(reviewHtml, /C2 12/,
  'Product Review displays TARGET C2 in the selected product details');
assert.match(reviewHtml, /Pola C2/,
  'Product Review retains the C2 mismatch action tab');
const boardHtml = context.productReviewBoardV57_.renderHtml(
  context.productReviewBoardV57_.buildSummary()
);
assert.match(boardHtml, /<th>C2 Target<\/th>/);
assert.match(boardHtml, /<th>C2 Issues<\/th>/);
assert.match(boardHtml, /<th>Target OGM Total<\/th><th>Target Qty Total<\/th>/);
assert.match(boardHtml, /Target per Branch/);
assert.ok(boardHtml.includes(
  '<td>BKS</td><td>'+context.formatNumber(3333)+'</td><td>'+
  context.formatNumber(999999)+'</td><td>'+context.formatNumber(3920)+
  '</td><td>+'+context.formatNumber(587)+'</td>'
));
appState.targetDataParsed = null;
context.productReviewBoardV57_.invalidate();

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
assert.match(html, /<th>Target OGM Total<\/th><th>Target Qty Total<\/th><th>N\+ Final Total<\/th><th>Gap Total<\/th><th>Deviation Total<\/th>/,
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
const originalGetElementById = context.document.getElementById;
const originalSetTableMode = context.setTableMode;
const originalApplyFilters = context.applyFilters;
const matrixPluFilter = { value: '100001' };
let matrixFilterRefreshes = 0;
context.document.getElementById = id => id === 'filterPlu'
  ? matrixPluFilter
  : id === 'reviewMatrixSectionV28'
    ? { scrollIntoView() {} }
    : null;
context.setTableMode = () => {};
context.applyFilters = () => { matrixFilterRefreshes++; };
context.openReviewBoardMatrixV57_('100001');
assert.equal(matrixPluFilter.value, '',
  'opening Matrix from a product clears the single-PLU restriction');
assert.equal(matrixFilterRefreshes, 1,
  'the complete Matrix is refreshed after clearing the PLU restriction');
context.document.getElementById = originalGetElementById;
context.setTableMode = originalSetTableMode;
context.applyFilters = originalApplyFilters;
assert.equal(typeof context.openEditModal, 'function');
assert.match(current, /Advanced Bulk Adjustment/, 'Advanced Bulk Adjustment remains available');

const liveSummary = plain(context.productReviewBoardV57_.buildSummary());
appState.hasLiveCalculationSession = false;
context.productReviewBoardV57_.invalidate();
const historicalSummary = plain(context.productReviewBoardV57_.buildSummary());
assert.deepEqual(historicalSummary.products, liveSummary.products,
  'board semantics are identical for current session and historical rows');

// The All detail tab includes normal/resolved stores and uses isolated selection.
const allContext = loadFrontend(current);
const allState = vm.runInContext('state', allContext);
let dirtyCount = 0;
allContext.markProjectDirty = () => { dirtyCount++; };
allContext.showStatus = () => {};
allContext.refreshReviewMutationV44_ = () => {};
function reviewRow(id, value, status = 'NORMAL', reviewStatus = '') {
  return {
    id, plu:'ALL_PRODUCT', desc:'All tab product', branchCode:'BKS',
    base:{kdStore:id, namaStore:'Store ' + id}, distributionType:'NASIONAL',
    c2:4, nCalculated:99, nFinal:value, status, reviewStatus, staticFlags:status === 'NEED REVIEW' ? [{code:'UPPER_LIMIT_EXCEEDED'}] : []
  };
}
allState.rows = [
  reviewRow('normal', 60), reviewRow('resolved', 50, 'NORMAL', 'RESOLVED'),
  reviewRow('pending', 30, 'NEED REVIEW', 'PENDING'), reviewRow('same-value', 30),
  reviewRow('other-pending', 20, 'NEED REVIEW', 'PENDING'), reviewRow('zero', 0),
  ...Array.from({length:81}, (_, i) => reviewRow('bulk-' + i, 10)),
  {...reviewRow('other-product', 100), plu:'OTHER_PRODUCT'}
];
allState.auditLog = [];
allState.currentProjectId = 'ALL_TAB_PROJECT';
allState.reviewTargetMasterV36 = {
  projectId:'ALL_TAB_PROJECT', loaded:true, loading:false,
  byPlu:{ALL_PRODUCT:{targetOgm:1000}}
};
allContext.productReviewBoardV57_.invalidate();
const workbench = allContext.productReviewWorkbenchV58_;
const renderAll = () => workbench.renderHtml(workbench.summary());
await allContext.selectReviewProductV58_('ALL_PRODUCT');
allContext.setReviewProductVisibleV85_('ALL_PRODUCT', true);
allContext.setReviewTabV58_('ALL');
let allHtml = renderAll();
assert.match(allHtml, /Semua store <em>87<\/em>/);
assert.match(allHtml, /Store distribution by current N\+/);
assert.deepEqual([...allHtml.matchAll(/toggleReviewGroupV58_\('ALL_PRODUCT','ALL',(\d+),/g)]
  .map(match => Number(match[1])), [60,50,30,20,10,0],
  'All groups sort by current final N+, include zero, normal and resolved stores');
assert.match(allHtml, /<span>N = 30<\/span>[\s\S]*?<b>2<\/b> store[\s\S]*?<b>60<\/b> pcs/);
assert.equal((allHtml.match(/class="rw58-store-row"/g) || []).length, 0,
  'Collapsed groups do not render all store details');
allContext.toggleReviewGroupOpenV58_(encodeURIComponent('ALL|ALL_PRODUCT|30'));
allHtml = renderAll();
assert.match(allHtml, /Store pending/);
assert.match(allHtml, /Store same-value/);
assert.equal((allHtml.match(/class="rw58-store-row"/g) || []).length, 2);
allContext.toggleReviewGroupOpenV58_(encodeURIComponent('ALL|ALL_PRODUCT|10'));
assert.equal((renderAll().match(/class="rw58-store-row"/g) || []).length, 82);
allContext.toggleReviewGroupShowAllV58_(encodeURIComponent('ALL|ALL_PRODUCT|10'));
assert.equal((renderAll().match(/class="rw58-store-row"/g) || []).length, 83,
  'Large groups retain the existing Show all drill-down');

allContext.toggleReviewGroupV58_('ALL_PRODUCT', 'ALL', 30, true);
assert.deepEqual(Object.keys(allState.reviewBoardV58.allSelected.ALL_PRODUCT).sort(), ['pending','same-value']);
allContext.toggleReviewRecordV58_('ALL_PRODUCT', 'ALL', 3, false);
assert.deepEqual(Object.keys(allState.reviewBoardV58.allSelected.ALL_PRODUCT), ['pending']);
allContext.toggleReviewRecordV58_('ALL_PRODUCT', 'ALL', 3, true);
allContext.setReviewTabV58_('ANOMALY');
allContext.toggleReviewGroupV58_('ALL_PRODUCT', 'ANOMALY', 20, true);
assert.deepEqual(Object.keys(allState.reviewBoardV58.anomalySelected.ALL_PRODUCT), ['other-pending']);
assert.doesNotMatch(renderAll(), /toggleReviewGroupV58_\('ALL_PRODUCT','ANOMALY',60,/);
allContext.setReviewTabV58_('ALL');
let setValue = '8', allPreview = '';
allContext.document.getElementById = id => id === 'rw58Value_ALL_PRODUCT'
  ? {value:setValue} : id === 'rw58Reason_ALL_PRODUCT' ? {value:'All tab adjustment'} : null;
allContext.appConfirmV2_ = async (title, message, detail) => {
  allPreview = message + ' | ' + detail;
  return false;
};
await allContext.applyReviewSelectedV58_('ALL_PRODUCT');
assert.match(allPreview, /2 store/);
assert.match(allPreview, /Gap/);
assert.equal(allState.rows[2].nFinal, 30);
assert.equal(allState.auditLog.length, 0);
assert.equal(dirtyCount, 0);

allContext.appConfirmV2_ = async () => {
  allContext.setReviewTabV58_('ANOMALY');
  return true;
};
await allContext.applyReviewSelectedV58_('ALL_PRODUCT');
assert.equal(allState.rows[2].nFinal, 8);
assert.equal(allState.rows[3].nFinal, 8, 'All applies to normal stores too');
assert.equal(allState.rows[4].nFinal, 20, 'Anomaly selection must not leak into All');
assert.equal(allState.rows[2].nCalculated, 99);
assert.equal(allState.rows[3].nCalculated, 99);
assert.equal(allState.auditLog.length, 2);
assert.match(allState.auditLog[0].reason, /^\[REVIEW-BOARD-\d+\] All tab adjustment$/);
assert.equal(dirtyCount, 1);
assert.deepEqual(Object.keys(allState.reviewBoardV58.allSelected.ALL_PRODUCT), []);
assert.deepEqual(Object.keys(allState.reviewBoardV58.anomalySelected.ALL_PRODUCT), ['other-pending'],
  'Changing tabs during preview does not clear another tab selection');

allContext.appConfirmV2_ = async () => true;
setValue = '12';
await allContext.applyReviewAllV58_('ALL_PRODUCT');
assert.equal(allState.rows[4].nFinal, 12, 'Anomaly Apply all retains pending-only scope');
assert.equal(allState.rows[0].nFinal, 60);
allContext.setReviewTabV58_('ALL');
allContext.toggleReviewRecordV58_('ALL_PRODUCT', 'ALL', 0, true);
setValue = '0';
await allContext.applyReviewSelectedV58_('ALL_PRODUCT');
assert.equal(allState.rows[0].nFinal, 0, 'Individual normal store can be set to zero');
assert.equal(allState.rows[1].nFinal, 50, 'Unselected store remains unchanged');
assert.match(renderAll(), /toggleReviewGroupV58_\('ALL_PRODUCT','ALL',0,/);
setValue = '6';
await allContext.applyReviewAllV58_('ALL_PRODUCT');
assert.ok(allState.rows.slice(0,87).every(row => row.nFinal === 6));
assert.ok(allState.rows.every(row => row.nCalculated === 99));
assert.equal(allState.rows[87].nFinal, 100, 'Other products are outside All tab scope');
assert.match(renderAll(), /<span>N = 6<\/span>[\s\S]*?<b>87<\/b> store/);
console.log('PASS: All tab descending groups, store drill-down, isolated selection, preview cancellation, selected/all adjustments, audit and unchanged calculation baseline.');

console.log(`Product Review Board: 180 products / ${rows.length.toLocaleString()} records summarized in ${elapsed} ms; category precedence, C2 modes, audit and immutable calculated values pass.`);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
