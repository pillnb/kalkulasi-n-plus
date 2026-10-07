const fs = require('node:fs');
const assert = require('node:assert/strict');
const { after } = require('./check-refactor.cjs');

const calls = [];
for (const name of ['updateOverview', 'renderHistory', 'applyFilters', 'updateContextActions',
  'renderCalculationView', 'renderValidation', 'renderConsolidationView',
  'renderSndFeedbackView', 'renderResumeBranchView', 'renderFinalizationView']) {
  after[name] = (...args) => calls.push([name, ...args]);
}
after.refreshReviewMutationV44_();
assert.deepEqual(calls, [
  ['updateOverview'], ['renderHistory'], ['applyFilters'], ['updateContextActions', 'review']
]);

const source = fs.readFileSync('Index.html', 'utf8');
for (const marker of [
  "if(newValue===oldValue){row.reviewStatus='RESOLVED'",
  "markProjectDirty('Status record berubah menjadi FINALIZED.",
  'window.applyBulkPreviewV15_=function', 'window.applyProductCapV16_=function',
  'window.confirmProductNoAdjustmentV16_=async function',
  'window.confirmAllRemainingProjectV38_=async function'
]) {
  const start = source.indexOf(marker);
  assert.ok(start >= 0, marker);
  const excerpt = source.slice(start, start + 7000);
  assert.ok(excerpt.includes('refreshReviewMutationV44_'), marker + ' uses targeted refresh');
}
console.log('Review mutations refresh only Overview, History, Review and Review action state.');
