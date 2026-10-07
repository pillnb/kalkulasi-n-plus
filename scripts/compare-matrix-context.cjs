const assert = require('node:assert/strict');
const vm = require('node:vm');
const { baseline, current, loadFrontend } = require('./check-refactor.cjs');

function expose(html) {
  const comment = html.indexOf('<!-- V28: Review Data simplified');
  assert.ok(comment > 0);
  const close = html.lastIndexOf('})();', comment);
  assert.ok(close > 0);
  const injection = `
  window.__testRenderWorkbookV44_=function(rows,mode){
    if(typeof prepareReviewMatrixContextV44_==='function')reviewMatrixRenderContextV44_=prepareReviewMatrixContextV44_(rows);
    var html=renderWorkbookV28_(rows,mode,false);
    if(typeof reviewMatrixRenderContextV44_!=='undefined')reviewMatrixRenderContextV44_=null;
    return html;
  };
  window.__testPrepareMatrixV44_=typeof prepareReviewMatrixContextV44_==='function'?prepareReviewMatrixContextV44_:null;
`;
  return html.slice(0, close) + injection + html.slice(close);
}
function prepare(html) {
  const context = loadFrontend(expose(html));
  context.branchFilter = '';
  context.document.getElementById = id => id === 'filterBranch' ? { value: context.branchFilter } : null;
  return context;
}
const before = prepare(baseline), after = prepare(current);
const rows = [];
for (const area of ['NASIONAL', 'TITIP']) for (let store = 0; store < 6; store++) for (const plu of ['100', '200', '300']) {
  rows.push({ id: `${area}-${store}-${plu}`, distributionType: area, branchCode: store % 2 ? 'B1' : 'B2', targetBranch: store % 2 ? 'T1' : 'T2',
    plu, desc: 'Product ' + plu, targetOgm: store < 2 ? 60 : '', c2: 4, nCalculated: store + 1,
    nFinal: store + (plu === '200' ? 2 : 1), status: store % 3 ? 'NORMAL' : 'NEED_REVIEW', reviewStatus: store % 3 ? '' : 'PENDING',
    staticFlags: store % 3 ? [] : [{ code: 'C2_MISSING', label: 'Missing' }],
    asq: store, contAsqPct: store / 10, targetQtyToko: 10, nPlusContrib: 1, matrixNPlus: 2,
    calculationWindowStart: '2026-01-01', calculationWindowEnd: '2026-01-07', rangeSalesRank: store + 1,
    base: { kdStore: 'S' + store, namaStore: 'Store ' + store, jenis: 'REGULER', type: 'A', rangeSales: 'HIGH', spd: store, hk: 7 } });
}
let cases = 0;
for (const branch of ['', 'B1']) for (const mode of ['COMPARE', 'BEFORE', 'AFTER']) for (const key of ['store', 'final', 'status']) {
  for (const context of [before, after]) {
    context.fixture = rows; context.branchFilter = branch; context.mode = mode; context.key = key;
    vm.runInContext(`state.rows=fixture; state.reviewAreaMode='NASIONAL'; state.reviewMatrixV28Sort={key:key,direction:'asc',plu:key==='final'?'200':''}; state.reviewTargetMasterV36={projectId:'P',byPlu:{'100':{targetOgm:120,targetOgmByBranch:{T1:60,T2:60}},'200':{targetOgm:90,targetOgmByBranch:{T1:40,T2:50}}}}; state.currentProjectId='P';`, context);
  }
  assert.equal(after.__testRenderWorkbookV44_(rows, mode), before.__testRenderWorkbookV44_(rows, mode));
  cases++;
}

const scaleRows = [];
for (let i = 0; i < 15000; i++) scaleRows.push({ plu: String(i % 40), branchCode: 'B' + (i % 10), base: { kdStore: 'S' + (i % 1500) } });
after.fixture = scaleRows;
after.branchFilter = '';
vm.runInContext('state.rows=fixture;', after);
const context = after.__testPrepareMatrixV44_(scaleRows);
assert.equal(Object.values(context.groups).reduce((sum, group) => sum + group.length, 0), 15000);
assert.equal(Object.values(context.summaryRowsByPlu).reduce((sum, group) => sum + group.length, 0), 15000);
console.log(`${cases} Matrix HTML comparisons passed; 15,000 rows grouped in two linear passes.`);
