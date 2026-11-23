const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const espree = require('espree');
const {loadFrontend} = require('./lib/load-frontend.cjs');

async function main() {
  // Read a real compact project layout, including deliberately different OGM metadata.
  const code = fs.readFileSync('Code.js','utf8');
  const names = new Set(['isProjectSimpleV70_', 'simpleV70Manifest_',
    'readProjectSimpleTargetMetaV70_', 'readProjectSimpleV70_']);
  const functions = espree.parse(code,{ecmaVersion:'latest',range:true}).body
    .filter(node => node.type === 'FunctionDeclaration' && names.has(node.id.name));
  const server = {
    SIMPLE_V70_VERSION_:'NPLUS_SIMPLE_V74', SIMPLE_V70_PREVIOUS_VERSION_:'NPLUS_SIMPLE_V73',
    SIMPLE_V70_LEGACY_VERSION_:'NPLUS_SIMPLE_V70', SIMPLE_V70_COLUMNS_:9, SIMPLE_V70_LEGACY_COLUMNS_:6,
    FORMULA_VERSION_V2:'F', RULE_VERSION_V2:'R', normV2_:v=>String(v||'').trim().toUpperCase(),
    simpleSndStateMapV96_:()=>Object.create(null), simpleSndApplyStateToRecordV96_:()=>{}
  };
  vm.createContext(server);
  vm.runInContext(functions.map(node=>code.slice(...node.range)).join('\n'),server);
  const cells = [
    ['NPLUS_SIMPLE_V74','HISTORY',4,3,0,'2026-10-19'],
    ['TYPE','RecordID','Branch','Store','PLU','NPlusCalculated','TargetQtyToko','NPlusAdjusted','NPlusFinal'],
    ['BASE','r1','B1','S1','P',8,12,8,8],
    ['BASE','r2','B1','S2','P',9,18,9,9],
    ['BASE','r3','B2','S1','P',10,7,10,10],
    ['BASE','r4','B2','S2','ZERO',0,0,0,0],
    ['TARGET','Branch','TargetBranch','PLU','Product','TargetOGM','C2','TargetQtyCabang'],
    ['TARGET','B1','BKS','P','Product',999,4,888],
    ['TARGET','B2','MDO','P','Product',888,4,999],
    ['TARGET','B2','MDO','ZERO','Zero product',0,4,0],
    ['OVERRIDE','RecordID','NPlusFinal','ReviewStatus','Reason','ContextJSON']
  ];
  const sheet = {
    getLastColumn:()=>9,
    getRange(row,col,height=1,width=1) {
      return {
        getDisplayValue:()=>String(cells[row-1]?.[col-1]??''),
        getValues:()=>Array.from({length:height},(_,i)=>
          Array.from({length:width},(_,j)=>cells[row-1+i]?.[col-1+j]??''))
      };
    }
  };
  const records = server.readProjectSimpleV70_(sheet,'HISTORY').rows;
  assert.deepEqual(Array.from(records,r=>r.targetQtyToko),[12,18,7,0]);
  records.forEach(row=>{row.distributionType='NASIONAL';});

  // Expose existing private helpers only in this test's loaded source.
  const html = fs.readFileSync('Index.html','utf8').replace(
    '  async function ensureReviewTargetMasterV36_(){',
    '  window.testEnsureTarget=ensureReviewTargetMasterV36_;\n' +
    '  window.testMatrixSummary=reviewBusinessSummaryV31_;\n' +
    '  async function ensureReviewTargetMasterV36_(){');
  const app = loadFrontend(html);
  const state = vm.runInContext('state',app);
  const messages = [], calls = [];
  ['buildBranchSelector','buildFilters','updateAllViews','updateProjectBarUI',
    'updateSaveButtonUI','setSaveStatus','switchView','refreshProjectsList'].forEach(name=>{app[name]=()=>{};});
  app.showStatus=(message,level)=>messages.push({message,level});
  app.setTimeout=setTimeout; app.clearTimeout=clearTimeout;
  app.callServer=async(name,args)=>{
    calls.push(name);
    if(name==='beginProjectHistoricalLazyV88')return {
      success:true,lazySupported:true,project:{projectId:args[0],promoType:'REGULAR'},
      workflow:{},totalRecords:records.length,snapshotVersion:'NPLUS_SIMPLE_V74',
      lightweightSnapshot:true,reviewContextAvailable:true,
      productSummary:{products:[{plu:'P',product:'Product',currentTotal:27,recordCount:3,
        target:1887,targetQtyCabang:1887,reviewState:'PENDING',band:'BELOW',pendingCount:0,
        targetBranchRows:[]}],counts:{total:1,below:1,pending:1}},
      projectTargetSummary:{
        source:'SIMPLE_V70_PROJECT_SHEET',
        byPlu:server.readProjectSimpleTargetMetaV70_(sheet).byPlu
      }
    };
    if(name==='loadProjectHistoricalProductV88')return {
      success:true,records:records.filter(record=>record.plu==='P').map((record,index)=>Object.assign({},record,{
        __sheetRow:index+3,__snapshotIndex:index
      }))
    };
    assert.fail('Unexpected historical server call: '+name);
  };
  await app.resumeProject('HISTORY');
  assert.equal(messages.some(item=>item.level==='danger'),false,JSON.stringify(messages));
  assert.equal(state.rows.length,0,'Historical Resume defers store rows until a product is opened');
  await app.selectReviewProductV58_('P');
  assert.deepEqual(Array.from(state.rows,r=>r.targetQtyToko),[12,18,7]);
  assert.deepEqual(Array.from(state.rows,r=>r.targetQtyCabang),[888,888,999]);
  assert.deepEqual(Array.from(state.rows,r=>r.targetOgm),[999,999,888]);
  const master=await app.testEnsureTarget();
  assert.equal(master.source,'SIMPLE_V70_PROJECT_SHEET');
  assert.equal(master.byPlu.P.targetOgm,1887,'OGM is counted once per branch, never summed across stores');
  assert.equal(master.byPlu.P.targetOgmByBranch.BKS,999);
  assert.equal(master.byPlu.P.targetOgmByBranch.MDO,888);
  assert.equal(master.byPlu.ZERO.targetOgm,0);
  assert.equal(await app.testEnsureTarget(),master);
  app.productReviewBoardV57_.invalidate();
  const product=app.productReviewBoardV57_.buildSummary().byPlu.P;
  assert.equal(product.target,1887);
  assert.equal(product.targetQtyCabang,1887,
    'historical Target Qty Cabang is summed once per Branch + PLU, not per store');
  assert.equal(product.gap,27-1887);
  assert.equal(product.deviation,(27-1887)/1887);
  app.setReviewProductVisibleV85_('P',true);
  const reviewHtml=app.productReviewWorkbenchV58_.renderHtml(app.productReviewWorkbenchV58_.summary());
  assert.ok(reviewHtml.includes(
    '<span>Target OGM</span><b>'+app.formatNumber(1887)+'</b>'
  ));
  assert.ok(reviewHtml.includes(
    '<span>Target Qty</span><b>'+app.formatNumber(1887)+'</b>'
  ));
  assert.ok(reviewHtml.includes('<td>BKS</td><td>999</td><td>888</td><td>17</td><td>-982</td>'));
  assert.ok(reviewHtml.includes('<td>MDO</td><td>888</td><td>999</td><td>10</td><td>-878</td>'));
  state.reviewBoardV57.selectedPlu='P';
  const boardHtml=app.productReviewBoardV57_.renderHtml(app.productReviewBoardV57_.buildSummary());
  assert.ok(boardHtml.includes(
    '<span>Total Target OGM</span><b>'+app.formatNumber(1887)+'</b>'
  ));
  assert.ok(boardHtml.includes(
    '<span>Total Target Qty</span><b>'+app.formatNumber(1887)+'</b>'
  ));
  assert.ok(boardHtml.includes('<td>BKS</td><td>999</td><td>888</td><td>17</td><td>-982</td>'));
  assert.ok(boardHtml.includes('<td>MDO</td><td>888</td><td>999</td><td>10</td><td>-878</td>'));
  let branch='';
  app.document.getElementById=id=>id==='filterBranch'?{value:branch}:null;
  assert.equal(app.testMatrixSummary('P').target,1887);
  branch='B1'; assert.equal(app.testMatrixSummary('P').target,999);
  branch='B2'; assert.equal(app.testMatrixSummary('P').target,888);
  assert.deepEqual(calls,['beginProjectHistoricalLazyV88','loadProjectHistoricalProductV88'],
    'historical target metadata is reused from the lazy load response instead of another Spreadsheet read');

  // Missing OGM remains missing despite available store and branch quantities.
  cells[7][5]=''; cells[8][5]='';
  state.rows.forEach(row=>{if(row.plu==='P')row.targetOgm=null;});
  state.reviewTargetMasterV36.byPlu.P.targetOgm=null;
  const missing=await app.testEnsureTarget();
  assert.equal(missing.byPlu.ZERO.targetOgm,0);
  branch=''; assert.equal(app.testMatrixSummary('P').target,null);
  app.productReviewBoardV57_.invalidate();
  assert.equal(app.productReviewBoardV57_.buildSummary().byPlu.P.target,null);
  state.targetDataParsed={items:['P','ZERO'].map(plu=>({plu,total:500}))};
  const live=await app.testEnsureTarget();
  assert.equal(live.source,'TARGET_FILE_CURRENT');
  assert.equal(live.byPlu.P.targetOgm,500);
  app.clearWorkingState();
  assert.equal(state.reviewTargetMasterV36,null);
  console.log('PASS: historical Review restores OGM and branch quantities from project TARGET metadata, preserves store quantities, zero/missing values and branch aliases.');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
