const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('Index.html', 'utf8');
const assignments = [...html.matchAll(/window\.renderReviewTable\s*=\s*function/g)];
assert.equal(assignments.length, 1, 'There must be one canonical Review renderer assignment.');
assert.equal([...html.matchAll(/window\.refreshReviewMutationV44_\s*=\s*function/g)].length, 1, 'There must be one canonical Review refresh assignment.');
assert.doesNotMatch(html, /(?:baseRenderReviewTableV15_|baseRenderReviewV16_|renderReviewBeforeV17|beforeRenderReviewV21_|renderBefore29_|baseRender38|previousRenderReviewV57_|previousRefreshMutationV57_|baseRefreshV58_)/);

const productSectionStart = html.indexOf('function renderProductSectionV28_(){');
const productSectionEnd = html.indexOf('\n  function itemsV28_', productSectionStart);
const productSection = html.slice(productSectionStart, productSectionEnd);
assert.match(productSection, /renderLegacyProductReview_\(\);[\s\S]*updateReviewMatrixGate_\(\);[\s\S]*unlockReviewMatrix_\(\);/);
assert.match(productSection, /if\(!window\.productReviewWorkbenchV58_\)window\.renderLegacyProductReview_\(\)/,
  'The modern Product Review must not build legacy cards only to replace them');

const matrixRenderStart = html.indexOf('function renderMatrixV28_(){');
const matrixRenderEnd = html.indexOf('\n  }\n\n  window.setReviewMatrixModeV28_', matrixRenderStart);
const matrixRender = html.slice(matrixRenderStart, matrixRenderEnd);
assert.match(matrixRender, /master&&master\.loaded[\s\S]*productReviewWorkbenchV58_\.render\(\)/,
  'Product Review rerenders after its historical Target OGM request completes');

const v29Start = html.indexOf('window.prepareReviewRender_=function(){');
const v29End = html.indexOf('\n  };', v29Start);
assert.match(html.slice(v29Start, v29End), /unlockReviewFilters29_\(\);[\s\S]*ensureGlobalProductActions29_\(\);[\s\S]*setupProductDrafts29_\(\);/);

const refreshViewsStart = html.indexOf('window.refreshReviewViews_=function(){');
const refreshViewsEnd = html.indexOf('\n  };', refreshViewsStart);
assert.match(html.slice(refreshViewsStart, refreshViewsEnd), /invalidateDashboardViewsV76_\(\);[\s\S]*window\.applyFilters\(\);[\s\S]*updateContextActions\('review'\);/);

const renderStart = html.lastIndexOf('window.renderReviewTable = function(){');
const renderEnd = html.indexOf('\n  };', renderStart) + '\n  };'.length;
const renderSource = html.slice(renderStart, renderEnd);
const queuedCallbacks = [];
const calls = [];
const window = {
  renderReviewDashboard_: () => calls.push('dashboard-v28'),
  prepareReviewRender_: () => calls.push('prepare-v29'),
  updateReviewDecisionUiV38_: () => calls.push('decision-v38')
};
const context = {
  window,
  reviewBoardService: { initializeControls: () => calls.push('controls-v57') },
  renderReviewWorkbench: () => calls.push('workbench-v58'),
  setTimeout: callback => {
    calls.push('schedule-decision-v38');
    queuedCallbacks.push(callback);
  }
};

vm.runInNewContext(renderSource, context);
window.renderReviewTable();
assert.deepEqual(calls, [
  'dashboard-v28',
  'prepare-v29',
  'schedule-decision-v38',
  'controls-v57',
  'workbench-v58'
]);
queuedCallbacks.forEach(callback => callback());
assert.equal(calls.at(-1), 'decision-v38');

const refreshStart = html.lastIndexOf('window.refreshReviewMutationV44_ = function(){');
const refreshEnd = html.indexOf('\n  };', refreshStart) + '\n  };'.length;
const refreshSource = html.slice(refreshStart, refreshEnd);
const refreshCalls = [];
const refreshQueue = [];
const refreshWindow = {
  refreshReviewViews_: () => {
    refreshCalls.push('refresh-views-v38');
    return 'refresh-result';
  }
};
vm.runInNewContext(refreshSource, {
  window: refreshWindow,
  reviewBoardService: { invalidate: () => refreshCalls.push('invalidate-cache-v57') },
  renderReviewWorkbench: () => refreshCalls.push('workbench-v58'),
  setTimeout: callback => {
    refreshCalls.push('schedule-workbench-v58');
    refreshQueue.push(callback);
  }
});
assert.equal(refreshWindow.refreshReviewMutationV44_(), 'refresh-result');
assert.deepEqual(refreshCalls, [
  'invalidate-cache-v57',
  'refresh-views-v38'
]);
refreshQueue.forEach(callback => callback());
assert.equal(refreshQueue.length, 0, 'Review refresh must not schedule a duplicate workbench render');

console.log('PASS: canonical Review render and refresh preserve component order and cache invalidation.');
