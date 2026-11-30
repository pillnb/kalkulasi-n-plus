const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {performance} = require('node:perf_hooks');
const {loadFrontend} = require('./lib/load-frontend.cjs');

const html = fs.readFileSync('Index.html','utf8');
const context = loadFrontend(html.replace('  window.productReviewWorkbenchV58_ = {',
  `  window.adjustmentTest = {adjustmentWorkspaceState, adjustmentMatchingRows,
    adjustmentProductRows, adjustmentStoreTable, adjustmentPreview, adjustmentApply,
    adjustmentUndo, adjustmentClearRecords, adjustmentProductTable, adjustmentProductDetail, adjustmentTargetRange, adjustmentFeedback};
  window.productReviewWorkbenchV58_ = {`));
const app = vm.runInContext('state',context);
const api = context.adjustmentTest;
const review = context.productReviewBoardV57_;
context.showStatus = () => {};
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
  assert.deepEqual(calls.map(call=>call.cache),[true,true,false]);
  assert.equal(Object.keys(app.historicalLazyV88.loadedPlus).length,17);
  await context.historicalMatrixV98_.ensureProducts(plus);
  assert.equal(calls.length,3,'Already loaded products bypass Apps Script');

  let resolve;
  const original = app.historicalLazyV88;
  context.callServer = () => new Promise(done=>{resolve=done;});
  const inFlight = context.historicalMatrixV98_.ensureProducts(['18','19']);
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
