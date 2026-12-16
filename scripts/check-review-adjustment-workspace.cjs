const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {performance} = require('node:perf_hooks');
const {loadFrontend} = require('./lib/load-frontend.cjs');

const html = fs.readFileSync('Index.html','utf8');
const toolbarCssStart = html.indexOf('/* action toolbar */');
const toolbarCssEnd = html.indexOf('/* review-accept row */',toolbarCssStart);
assert.ok(toolbarCssStart >= 0 && toolbarCssEnd > toolbarCssStart);
const toolbarCss = html.slice(toolbarCssStart,toolbarCssEnd);
assert.match(toolbarCss,/\.ra-actions \[role=status\]\{[^}]*flex:1 1 100%/,
  'The Review Data status must occupy its own toolbar row');
assert.match(toolbarCss,/\.ra-actions \[role=status\]\{[^}]*min-width:0/,
  'The Review Data status must be allowed to shrink within its container');
assert.match(toolbarCss,/\.ra-actions \[role=status\]\{[^}]*white-space:normal/,
  'The Review Data status must wrap long text instead of overflowing');
assert.match(toolbarCss,/\.ra-actions \[role=status\]\{[^}]*overflow-wrap:anywhere/,
  'Long unbroken status text must remain inside the Review Data toolbar');
assert.match(html,/\.ra-stores td\.ra-empty\{[^}]*text-align:center/,
  'The no-product-selected message in the store table must be centered');
const adjustmentRenderStart = html.indexOf('function adjustmentRender(container, ui){');
const adjustmentActionsStart = html.indexOf('function adjustmentRenderActions(container, ui, matchingCount, pendingProducts){',adjustmentRenderStart);
assert.ok(adjustmentRenderStart >= 0 && adjustmentActionsStart > adjustmentRenderStart);
assert.doesNotMatch(
  html.slice(adjustmentRenderStart,adjustmentActionsStart),
  /Daftar produk dan perhitungan bulk akan tersedia setelah seluruh data termuat/,
  'The Review Data product list must not be hidden while historical products are loading'
);
const productSelectionStart = html.indexOf('async function adjustmentSelectProducts(container, ui, products, checked){');
const productSelectionEnd = html.indexOf('\n  async function adjustmentAcceptSelected',productSelectionStart);
assert.ok(productSelectionStart >= 0 && productSelectionEnd > productSelectionStart);
const productSelectionSource = html.slice(productSelectionStart,productSelectionEnd);
assert.ok(
  productSelectionSource.indexOf('if(checked) products.forEach(plu=>ui.products.add(plu))') <
    productSelectionSource.indexOf('const results=await Promise.all(loads)'),
  'Products must become selected before historical records finish loading'
);
assert.match(productSelectionSource,/ui\.loadingProducts\.add\(plu\)/);
assert.doesNotMatch(productSelectionSource,/if\(ui\.loading\) return/);
const allRecordsStart = html.indexOf("function adjustmentRenderActions");
const allRecordsActionStart = html.indexOf("if(action==='record' || action==='allRecords')", allRecordsStart);
assert.ok(allRecordsStart >= 0 && allRecordsActionStart > allRecordsStart);
assert.doesNotMatch(
  html.slice(allRecordsStart,allRecordsActionStart),
  /adjustmentButton\('Pilih semua record hasil filter','allRecords',busy \|\| !matchingCount \|\| !matrixReady\)/,
  'Pilih semua record hasil filter must not be disabled while historical Matrix is still loading'
);
const allRecordsActionEnd = html.indexOf("\n    }else if(action==='clearRecords')",allRecordsActionStart);
const allRecordsActionSource = html.slice(allRecordsActionStart,allRecordsActionEnd);
assert.doesNotMatch(allRecordsActionSource,/Tunggu sampai seluruh produk historis selesai dimuat/,
  'Pilih semua record may select currently loaded matches without waiting for the full Matrix');
const excelPreviewStart = html.indexOf("async function preview(container,result,job)");
const excelPreviewEnd = html.indexOf("\n    function applyImport(ui,changes,products)",excelPreviewStart);
assert.ok(excelPreviewStart >= 0 && excelPreviewEnd > excelPreviewStart);
const excelPreviewSource = html.slice(excelPreviewStart,excelPreviewEnd);
assert.match(excelPreviewSource,/excel-review-preview-dialog/,
  'The upload review preview must use the modern themed dialog');
assert.match(excelPreviewSource,/excel-preview-metrics/,
  'The upload review preview must show a modern summary metric row');
assert.match(excelPreviewSource,/Dampak per produk/,
  'The upload review preview must show a clear per-product impact section');
const context = loadFrontend(html.replace('  window.productReviewWorkbenchV58_ = {',
  `  window.adjustmentTest = {adjustmentWorkspaceState, adjustmentMatchingRows,
    adjustmentProductRows, adjustmentStoreTable, adjustmentPreview, adjustmentApply,
    adjustmentUndo, adjustmentClearRecords, adjustmentProductTable, adjustmentProductDetail,
    adjustmentSelectedProductDetails, adjustmentTargetRange, adjustmentFeedback};
  window.productReviewWorkbenchV58_ = {`));
context.setTimeout = (callback,delay) =>
  delay ? global.setTimeout(callback,delay) : queueMicrotask(callback);
context.clearTimeout = timer => global.clearTimeout(timer);
const app = vm.runInContext('state',context);
const api = context.adjustmentTest;
const review = context.productReviewBoardV57_;
context.showStatus = () => {};
app.activeViewV76 = 'review';
const originalGetElementById = context.document.getElementById;
const staleEmptyState = {
  textContent:'Belum ada hasil kalkulasi.',
  classList:{add(){}},
  setAttribute(){},
  innerHTML:''
};
const activeView = {querySelectorAll:()=>[staleEmptyState]};
context.document.getElementById = id => id === 'view-calculation' ? activeView : null;
const loadingToken = context.dashboardDataLoadingV100_.begin('review');
assert.match(context.emptyState('Belum ada data','Hasil kosong'),/Loading data\.\.\./,
  'Starting a data request must make visible empty states loading-aware');
assert.match(context.emptyState('Belum ada data','Hasil kosong'),/Loading data\.\.\./,
  'An active data request must keep empty states in other tabs from claiming there is no data');
const allSummary = {innerHTML:''};
const classificationTable = {innerHTML:''};
context.document.getElementById = id => {
 if (id === 'allSummaryPanel') return allSummary;
 if (id === 'classificationTableContainer') return classificationTable;
 return null;
};
context.renderAllSummaryPanel();
assert.match(allSummary.innerHTML,/Loading data\.\.\./,
  'Consolidation must use the shared loading state while its rows are being hydrated');
context.loadClassificationTable();
assert.match(classificationTable.innerHTML,/Loading data\.\.\./,
 'Classification must not show a false empty state while project rows are loading');
context.dashboardDataLoadingV100_.end(loadingToken);
assert.match(context.emptyState('Belum ada data','Hasil kosong'),/Belum ada data/,
  'A genuinely empty result can be shown after its request finishes');
context.renderAllSummaryPanel();
assert.match(allSummary.innerHTML,/Belum ada hasil kalkulasi/,
  'Consolidation must restore its true empty state after loading finishes');
context.loadClassificationTable();
assert.match(classificationTable.innerHTML,/Belum ada classification/,
 'Classification must restore its true empty state after loading finishes');
context.document.getElementById = originalGetElementById;
let refreshes = 0;
context.refreshReviewMutationV44_ = () => { refreshes++; review.invalidate(); };

function row(id, plu, quantity, c2, extra = {}){
  return {
    id, plu, desc: 'Product '+plu, branchCode:'BKS', distributionType:'NASIONAL',
    base:{kdStore:id, spd:quantity, rangeSales:'MIDDLE'},
    nCalculated:quantity, nFinal:quantity, c2, status:'NORMAL', staticFlags:[], ...extra
  };
}

function load(rows, byPlu){
  app.rows = rows;
  app.currentProjectId = 'REVIEW-TEST';
  app.auditLog = [];
  app.lastUpdated = new Date();
  app.reviewTargetMasterV36 = {loaded:true, byPlu};
  review.invalidate();
  return api.adjustmentWorkspaceState();
}

function select(ui, indexes){
  ui.selected.clear();
  for(const index of indexes) ui.selected.set(app.rows[index].id,index);
  return ui.selected;
}

const rows = [
  row('S01','A',70,12,{staticFlags:[{code:'UPPER_LIMIT_EXCEEDED',label:'Upper',threshold:50}]}),
  row('S02','A',40,12),
  row('S03','A',80,12),
  row('S04','B',65,10,{ruleMatched:'UPPER; TAG:EXCLUDED'}),
  row('S05','C',60,0),
  row('S06','A',60,12,{isWhAllocation:true})
];
const ui = load(rows,{A:{targetOgm:150}, B:{targetOgm:80}, C:{targetOgm:60}});
let summary = review.buildSummary();
ui.products.add('A').add('B').add('C');
for(const [band, plu] of [['ABOVE','A'],['BELOW','B'],['WITHIN','C'],['WARNING','A']]){
  ui.band = band;
  assert.ok(api.adjustmentProductRows(summary,ui).some(product=>product.plu===plu));
}

function matching(filters){
  api.adjustmentClearRecords(ui);
  Object.assign(ui.filters,{scope:'',branch:'',range:'',operator:'',qty:'',warning:'',store:''},filters);
  return Array.from(api.adjustmentMatchingRows(summary,ui).matches);
}

assert.deepEqual(matching({scope:'A', operator:'gt', qty:'47',range:'MID'}),[2,0]);
assert.deepEqual(matching({operator:'ge',qty:'70'}),[2,0]);
assert.deepEqual(matching({operator:'lt',qty:'60',store:'S02',branch:'BKS'}),[1]);
assert.deepEqual(matching({operator:'le',qty:'40',scope:'B'}),[]);
assert.deepEqual(matching({operator:'eq',qty:'65'}),[3]);
assert.deepEqual(matching({warning:'upperIndexes'}),[0]);

ui.band = '';
assert.equal(api.adjustmentTargetRange(summary.byPlu.A),'147–153 pcs');
const overview = api.adjustmentProductTable(summary,ui);
assert.match(overview,/ra-required-action/);
assert.match(overview,/Kurangi (?:minimal )?37 pcs/);
assert.match(overview,/Tambah (?:minimal )?14 pcs/);
assert.match(overview,/Dalam toleransi|Tidak perlu adjustment/);
assert.match(api.adjustmentProductDetail(summary.byPlu.A),/Target OGM/);
ui.products.clear();
ui.products.add('A').add('B');
ui.activeProduct='B';
const selectedProductDetails=api.adjustmentSelectedProductDetails(summary,ui);
assert.match(selectedProductDetails,/2 produk dipilih/);
assert.match(selectedProductDetails,/Product A/);
assert.match(selectedProductDetails,/Product B/);
assert.match(selectedProductDetails,/studio-selected-product-card[^"]*\bis-active\b/);
ui.products.clear();
ui.products.add('A');
assert.match(api.adjustmentSelectedProductDetails(summary,ui),/Product A/);
app.currentProjectMeta = {sndStatus:'PROCESSED'};
assert.doesNotMatch(api.adjustmentProductTable(summary,ui),/ra-required-action/);
assert.doesNotMatch(api.adjustmentProductDetail(summary.byPlu.A),/Kurangi .*pcs/);
app.currentProjectMeta = {};

const original = JSON.stringify(rows);
const preview = api.adjustmentPreview(summary,select(ui,[0,3,4,5]),'c2','2','reduce');
assert.deepEqual(Array.from(preview.changes,change=>change.next),[24,20]);
assert.equal(preview.products.get('A').delta,-46);
assert.equal(review.impact(summary.byPlu.A,-46).after,144,'Includes the two unselected A stores');
assert.equal(review.impact(summary.byPlu.A,-46).bandAfter,'BELOW','Crosses above to below');
assert.equal(preview.excluded,1);
assert.equal(preview.selectedTotal,195);
assert.equal(preview.selectedProducts.get('A').count,2);
assert.equal(preview.c2,1);
assert.equal(preview.wh,1);
assert.equal(JSON.stringify(rows),original,'Preview is read-only');

let delta = api.adjustmentPreview(summary,select(ui,[0]),'delta','71','reduce');
assert.equal(delta.negative,1);
delta = api.adjustmentPreview(summary,ui.selected,'delta','3','increase');
assert.equal(delta.changes[0].next,73);
delta = api.adjustmentPreview(summary,ui.selected,'delta','3','reduce');
assert.equal(delta.changes[0].next,67);
assert.equal(api.adjustmentPreview(summary,ui.selected,'fixed','71','reduce').direction,1);
assert.equal(api.adjustmentPreview(summary,ui.selected,'fixed','69','increase').direction,1);
assert.equal(api.adjustmentPreview(summary,ui.selected,'fixed','1.5','reduce').changes[0].next,2);
assert.equal(api.adjustmentPreview(summary,ui.selected,'fixed','','reduce').valid,false);
assert.equal(api.adjustmentPreview(summary,ui.selected,'fixed','0','reduce').changes[0].next,0);

api.adjustmentApply(ui,preview);
assert.equal(refreshes,1);
assert.deepEqual(rows.map(r=>r.nFinal),[24,40,80,20,60,60]);
assert.equal(rows[0].reviewStatus,'RESOLVED');
assert.equal(rows[0].nCalculated,70);
assert.equal(review.buildSummary().byPlu.A.currentTotal,144);
assert.equal(app.auditLog.length,2);
assert.match(api.adjustmentFeedback(ui),/2 records updated/);
assert.match(context.productReviewWorkbenchV58_.recentCell('S01'),/70 → 24/);
api.adjustmentUndo(ui);
assert.equal(refreshes,2);
assert.equal(review.buildSummary().byPlu.A.currentTotal,190);
assert.equal(JSON.stringify(rows),original);
assert.equal(app.auditLog.length,0);
assert.equal(context.productReviewWorkbenchV58_.recentCell('S01'),'');

summary = review.buildSummary();
const fixed = api.adjustmentPreview(summary,select(ui,[0]),'fixed','50','reduce');
api.adjustmentApply(ui,fixed);
app.lastUpdated = new Date();
api.adjustmentUndo(ui);
assert.equal(rows[0].nFinal,50,'Undo stops at a Save boundary');
app.currentProjectId = 'OTHER-PROJECT';
assert.equal(api.adjustmentWorkspaceState().selected.size,0);
assert.equal(api.adjustmentWorkspaceState().undo,undefined);
app.currentProjectId = 'LAZY-PRODUCTS';
app.historicalLazyV88 = {
  active:true,projectId:'LAZY-PRODUCTS',loadedPlus:{},
  products:[{plu:'P1',product:'Spreadsheet Product',band:'WITHIN',reviewState:'PENDING'}]
};
review.invalidate();
const lazySummary = review.buildSummary();
assert.equal(context.historicalMatrixV98_.ready(),false,'Fixture represents products not yet fully loaded');
assert.equal(lazySummary.products.length,1,'Spreadsheet product metadata stays visible during lazy loading');
assert.equal(lazySummary.products[0].product,'Spreadsheet Product');
console.log('PASS: Review filters, per-product impact, adjustment methods, direction guards, exclusion visibility, shared mutations, safe undo and project isolation.');

if(process.argv.includes('--scale')){
  const records = 102372;
  const targets = {};
  const fixture = Array.from({length:records},(_,index)=>{
    const plu = String(Math.floor(index/569));
    targets[plu] = {targetOgm:30000};
    return row('STORE-'+index,plu,index%80,12);
  });
  const scaled = load(fixture,targets);
  const elapsed = {};
  function measure(label,callback){
    const start = performance.now();
    const result = callback();
    elapsed[label] = Math.round(performance.now()-start);
    return result;
  }
  const products = measure('summary',()=>review.buildSummary());
  for(const product of products.products) scaled.products.add(product.plu);
  scaled.filters.operator = 'gt';
  scaled.filters.qty = '47';
  const matches = measure('filter and sort',()=>api.adjustmentMatchingRows(products,scaled).matches);
  measure('select all matching',()=>select(scaled,matches));
  const table = measure('build store page HTML',()=>api.adjustmentStoreTable(products,scaled,matches));
  assert.equal((table.match(/data-review-action="record"/g)||[]).length,100);
  const changes = measure('preview',()=>api.adjustmentPreview(products,scaled.selected,'fixed','40','reduce'));
  measure('apply',()=>api.adjustmentApply(scaled,changes));
  measure('undo',()=>api.adjustmentUndo(scaled));
  assert.equal(changes.changes.length,matches.length);
  assert.equal(app.auditLog.length,0);
  console.log(JSON.stringify({records,products:products.counts.total,matching:matches.length,milliseconds:elapsed}));
}

async function checkHistoricalLoading(){
  app.currentProjectId = 'HISTORICAL';
  app.historicalLazyV88 = {active:true,projectId:'HISTORICAL',loadedPlus:{},products:[]};
  const calls = [];
  context.callServer = async (name,args) => {
    assert.equal(name,'loadProjectHistoricalProductsV98');
    calls.push({plus:Array.from(args[1]),cache:args[2]});
    return {success:true,records:[]};
  };
  const plus = Array.from({length:17},(_,index)=>String(index+1));
  await context.historicalMatrixV98_.ensureProducts(plus);
  assert.deepEqual(calls.map(call=>call.plus.length),[8,8,1]);
  assert.deepEqual(calls.map(call=>call.cache),[true,false,false]);
  assert.equal(Object.keys(app.historicalLazyV88.loadedPlus).length,17);
  await context.historicalMatrixV98_.ensureProducts(plus);
  assert.equal(calls.length,3,'Already loaded products bypass Apps Script');

  app.currentProjectId = 'MATRIX-FALLBACK';
  app.historicalLazyV88 = {
    active:true,projectId:'MATRIX-FALLBACK',loadedPlus:{},loadingPlus:{},
    products:[{plu:'FALLBACK',recordCount:2}],originalById:Object.create(null)
  };
  app.rows=[];
  app.branchRows={};
  app.branches={};
  context.callServer=async()=>({success:true,records:[],count:0});
  const originalEnsureProduct=context.historicalLoadV88_.ensureProduct;
  context.historicalLoadV88_.ensureProduct=async plu=>{
    if(app.historicalLazyV88.loadedPlus[plu])return true;
    app.rows.push(row('FALLBACK-1',plu,10,2));
    app.historicalLazyV88.loadedPlus[plu]=true;
  };
  await context.historicalMatrixV98_.ensureProducts(['FALLBACK']);
  assert.equal(app.rows.length,1,
    'A successful Matrix response with no rows must fall back when product metadata promises records');
  assert.equal(app.historicalLazyV88.loadedPlus.FALLBACK,true,
    'Fallback detail loader must mark the product as loaded');
  context.historicalLoadV88_.ensureProduct=originalEnsureProduct;

  let retryCount = 0;
  context.callServer = async () => {
    retryCount++;
    if(retryCount===1)throw new Error('Temporary batch failure');
    return {success:true,records:[]};
  };
  await context.historicalMatrixV98_.ensureProducts(['RETRY']);
  assert.equal(retryCount,2,'A failed batch is retried once');
  assert.equal(app.historicalLazyV88.loadedPlus.RETRY,true);

  app.currentProjectId = 'CONCURRENT';
  app.historicalLazyV88 = {
    active:true,projectId:'CONCURRENT',loadedPlus:{},products:
      Array.from({length:25},(_,index)=>({plu:'P'+index})),originalById:Object.create(null)
  };
  app.rows=[];
  app.branchRows={};
  app.branches={};
  let active=0,maxActive=0;
  const parallelCalls=[];
  context.callServer = async (name,args) => {
    active++;
    maxActive=Math.max(maxActive,active);
    parallelCalls.push({plus:Array.from(args[1]),cache:args[2],activeAtStart:active});
    await new Promise(resolve=>global.setTimeout(resolve,2));
    active--;
    return {success:true,plus:Array.from(args[1]),records:[],count:0};
  };
  const all=context.historicalMatrixV98_.ensureAll();
  assert.strictEqual(context.historicalMatrixV98_.ensureAll(),all,
    'Concurrent ensureAll callers share one in-flight promise');
  await all;
  assert.ok(maxActive<=3,'Apps Script batch concurrency must not exceed three');
  assert.deepEqual(parallelCalls.map(call=>call.cache),[true,false,false,false],
    'The cache-warming batch runs alone before parallel batches');
  assert.equal(parallelCalls[0].activeAtStart,1,
    'The first batch must warm the cache before parallel batches start');
  assert.equal(context.historicalMatrixV98_.ready(),true);

  app.currentProjectId = 'HISTORICAL';
  app.historicalLazyV88 = {active:true,projectId:'HISTORICAL',loadedPlus:{},products:[]};
  let resolve;
  const original = app.historicalLazyV88;
  context.callServer = () => new Promise(done=>{resolve=done;});
  const inFlight = context.historicalMatrixV98_.ensureProducts(['18','19']);
  await new Promise(resolve=>setImmediate(resolve));
  app.currentProjectId = 'NEXT-PROJECT';
  resolve({success:true,records:[]});
  await assert.rejects(inFlight,/Project aktif berubah/);
  assert.equal(original.loadedPlus['18'],undefined);
  console.log('PASS: Historical selection reuses existing 8-PLU batches and rejects stale responses after project switching.');
}

checkHistoricalLoading().catch(error=>{
  console.error(error);
  process.exitCode = 1;
});
