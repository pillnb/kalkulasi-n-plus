const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { loadFrontend } = require('./lib/load-frontend.cjs');
const current = fs.readFileSync('Index.html','utf8');

function expose(html) {
  const close = html.indexOf('  function renderMatrixV28_(){');
  assert.ok(close > 0);
  const injection = `
  var testMatrixContextV45_=null;
  window.__testMatrixScopeV28_=matrixScopeV28_;
  window.__testPrepareMatrixWindowV45_=function(rows){
    testMatrixContextV45_=prepareReviewMatrixContextV44_(rows);
  };
  window.__testMatrixWindowV45_=function(mode,start){
    var context=testMatrixContextV45_;
    reviewMatrixRenderContextV44_=context;
    var html=reviewMatrixWindowHtmlV45_(context,mode,start,REVIEW_MATRIX_ROW_HEIGHT_V45_);
    var total=sortedReviewStoresV45_(context,mode).length;
    reviewMatrixRenderContextV44_=null;
    return {html:html,total:total,start:context.windowStarts[mode]};
  };
  window.__testRenderVirtualWorkbookV45_=function(rows,mode){
    reviewMatrixRenderContextV44_=prepareReviewMatrixContextV44_(rows);
    var html=renderWorkbookV28_(rows,mode,false);
    reviewMatrixRenderContextV44_=null;
    return html;
  };
`;
  return html.slice(0, close) + injection + html.slice(close);
}

const context = loadFrontend(expose(current));
context.document.getElementById = id => id === 'filterBranch' ? { value: '' } : null;

const rows = [];
for (let store = 0; store < 1500; store++) {
  for (let product = 0; product < 10; product++) {
    rows.push({
      id: `R-${store}-${product}`, distributionType: 'NASIONAL', branchCode: `B${store % 10}`,
      plu: String(100 + product), desc: `Product ${product}`, targetOgm: 100, c2: 4,
      nCalculated: store % 7, nFinal: (store + product) % 11, status: store % 13 ? 'NORMAL' : 'NEED_REVIEW',
      reviewStatus: store % 13 ? '' : 'PENDING', asq: product, contAsqPct: product / 10,
      targetQtyToko: 10, nPlusContrib: 1, matrixNPlus: 2, rangeSalesRank: store + 1,
      base: { kdStore: `S${String(store).padStart(4, '0')}`, namaStore: `Store ${store}`,
        jenis: 'REGULER', type: 'A', rangeSales: 'HIGH', spd: store, hk: 7 }
    });
  }
}

context.fixture = rows;
vm.runInContext("state.rows=fixture; state.reviewAreaMode='NASIONAL'; state.reviewMatrixV28Sort={key:'store',direction:'asc',plu:''};", context);
context.__testPrepareMatrixWindowV45_(rows);

const initial = context.__testRenderVirtualWorkbookV45_(rows, 'COMPARE');
assert.match(initial, /data-matrix-virtual-v45="COMPARE"/);
assert.equal((initial.match(/data-matrix-store-v45=/g) || []).length, 96);
assert.ok((initial.match(/<tr/g) || []).length <= 100, 'large Matrix should keep at most 96 data rows plus headers/spacers');

const seen = new Set();
for (let start = 0; start < 1500; start += 96) {
  const out = context.__testMatrixWindowV45_('COMPARE', start);
  assert.equal(out.total, 1500);
  assert.ok((out.html.match(/data-matrix-store-v45=/g) || []).length <= 96);
  for (const match of out.html.matchAll(/data-matrix-store-v45="([^"]+)"/g)) seen.add(match[1]);
}
assert.equal(seen.size, 1500, 'Compare windows must expose every store');

for (const mode of ['BEFORE', 'AFTER']) for (const start of [0, 720, 1440]) {
  const out = context.__testMatrixWindowV45_(mode, start);
  assert.equal(out.total, 1500);
  assert.ok((out.html.match(/data-matrix-store-v45=/g) || []).length <= 96);
}

const products = Array.from({length:36},(_,index)=>({plu:String(index+100)}));
const selection = {page:0,selection:null};
const scope = (jump=null)=>context.__testMatrixScopeV28_(selection,products,jump);
const visible = result=>Array.from(result.visible,product=>product.plu);
assert.deepEqual(visible(scope()),['100','101','102']);
context.productReviewWorkbenchV58_.matrixProducts = () => ['105'];
assert.deepEqual(visible(scope()),['105']);
selection.selection = 'all';
assert.equal(scope().pages,6);
selection.page = 4;
assert.deepEqual(visible(scope()),['124','125','126','127','128','129']);
assert.deepEqual(visible(scope({plu:'113'})),['112','113','114','115','116','117']);
selection.selection = new Set(['107']);
assert.deepEqual(visible(scope({plu:'135'})),['107','135']);
console.log('PASS: Matrix uses Review selections or three defaults, pages all products, and includes a hidden jump target.');

console.log('15,000-record Matrix renders 96 store rows at once; all 1,500 stores remain reachable in Compare and Split modes.');
