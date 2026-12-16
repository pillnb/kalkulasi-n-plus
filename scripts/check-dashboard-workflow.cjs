const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {loadFrontend} = require('./lib/load-frontend.cjs');
const source = fs.readFileSync('Index.html','utf8');

function element(id) {
  const classes = new Set();
  return {id, innerHTML:'', textContent:'', style:{}, disabled:false, attributes:{},
    classList:{add:x=>classes.add(x),remove:x=>classes.delete(x),contains:x=>classes.has(x),toggle(x,on){on?classes.add(x):classes.delete(x);}},
    setAttribute(key,value){this.attributes[key]=value;},
    insertBefore(child){elements.set(child.id,child);}, addEventListener(){}, dataset:{}};
}
const elements = new Map();
async function main(){
  // Exercise the actual calculation orchestrator's terminal routing in isolation.
  const calcStart=source.indexOf('  window.processCalculations = async function () {');
  const calcSource=source.slice(calcStart,source.indexOf('\n  };',calcStart)+6);
  for(const succeeds of [true,false]){
    const events=[],context={console:{error(){}},document:{getElementById:()=>null},
      state:{rows:[],currentProjectId:'P',currentProjectMeta:{promoType:'PROMO'}},
      callServer:async()=>({}),fetchFinalCalculationProgressV2_:async()=>null,
      dashboardDataLoadingV100_:{begin:()=>({}),end(){},active:()=>[],markup:()=>''},
      callCalculationEndpointV48_:async()=>succeeds?{success:true,records:[{branch:'B',branchCode:'B',plu:'100'}]}:{success:false,message:'Expected failure'},
      clearWorkingState(){context.state.rows=[];},mapServerRecordToClientRow:r=>r,
      mapCalculationResponseRowsV49_:(result,mapRecord)=>(result.records||[]).map(mapRecord),
      formatNumber:String,showStatus(){},switchView:view=>events.push(view),
      sessionWorkflowV55_:{afterCalculation:()=>events.push('session-ready')}};
    for(const name of ['setProcessing','startCalculationProgressV2_','setLocalCalculationProgressV2_',
      'buildBranchSelector','buildFilters','invalidateDashboardViewsV76_','setElementDisabled',
      'updateContextActions','markProjectDirty','renderCalculationProgressV2_',
      'stopCalculationProgressPollingV2_','updateSaveButtonUI'])context[name]=()=>{};
    context.window=context;vm.createContext(context);vm.runInContext(calcSource,context);
    await context.processCalculations();
    assert.deepEqual(events,succeeds?['session-ready','overview']:['session-ready']);
    assert.equal(context.state.calculationBusyV48,false);
  }
  const app=loadFrontend(source.replace('  function period28(r){',
    '  window.testMatrixRowsV76_=reviewMatrixStoreRowsHtmlV45_;\n  function period28(r){'));
  app.document.body={classList:{toggle(){}},setAttribute(){},removeAttribute(){}};
  app.setTimeout=setTimeout;app.clearTimeout=clearTimeout;
  const state=vm.runInContext('state',app);
  const originalConsolidate=app.runConsolidation,originalDownload=app.downloadStageExcelV13_;
  for(const id of ['view-overview','view-review','view-calculation','view-validation','view-consolidation',
    'btnRunConsolidation','btnDownloadAllStage','btnDownloadSplitStage','validationList',
    'validationRecordsV76_0','validationRecordsV76_1','allSummaryPanel','calculationBranchDetail'])elements.set(id,element(id));
  app.document.getElementById=id=>elements.get(id)||null;
  app.document.createElement=()=>element('');
  app.document.querySelectorAll=selector=>selector==='.view'?[...elements.values()].filter(e=>e.id.startsWith('view-')):[];
  const errors=[];app.showStatus=(msg,level)=>{if(level==='danger')errors.push(msg);};
  state.currentProjectId='P';state.currentProjectMeta={};state.saveRevisionV71=0;
  state.rows=Array.from({length:102372},(_,i)=>({id:'R'+i,branchCode:i%2?'B1':'B2',plu:i%2?'100':'200',
    base:{kdStore:'S'+i,namaStore:'Store '+i,rangeSales:'HIGH'},desc:'Item',targetOgm:i%2?null:0,
    targetQtyToko:15,nPlusContrib:3,matrixNPlus:2,nCalculated:7,nFinal:7,status:'NORMAL',
    calculationWindowStart:'2026-10-13T00:00:00.000Z',calculationWindowEnd:'2026-10-19T00:00:00.000Z'}));

  // Navigation paints first, cancels obsolete requests, and reuses unchanged DOM.
  const calls=[];
  app.updateOverview=()=>calls.push('overview');app.applyFilters=()=>calls.push('review');
  app.renderCalculationView=()=>calls.push('calculation');
  app.switchView('review');
  assert.ok(elements.get('view-review').classList.contains('active'));
  assert.deepEqual(calls,[]);
  app.switchView('overview');
  await new Promise(r=>setTimeout(r,20));
  assert.deepEqual(calls,['overview']);
  await app.scheduleDashboardViewV76_('review');
  await app.scheduleDashboardViewV76_('overview');
  await app.scheduleDashboardViewV76_('review');
  assert.deepEqual(calls,['overview','review']);
  state.saveRevisionV71++;
  await app.scheduleDashboardViewV76_('review');
  assert.deepEqual(calls,['overview','review','review']);
  state.activeViewV76='overview';app.updateAllViews();
  await new Promise(r=>setTimeout(r,20));
  assert.equal(calls.at(-1),'overview');
  assert.equal(calls.includes('calculation'),false,'Hidden Calculation must not render during updateAllViews');

  // Visible acknowledgement and duplicate-click guard apply until async completion.
  let resolveAction,actionCalls=0;
  app.runConsolidation=()=>{actionCalls++;return new Promise(resolve=>{resolveAction=resolve;});};
  const button=elements.get('btnRunConsolidation');button.innerHTML='Run Consolidation';
  const action=app.runDashboardActionV76_('CONSOLIDATION');
  assert.equal(button.disabled,true);assert.match(button.innerHTML,/Memproses/);assert.equal(actionCalls,0);
  await app.runDashboardActionV76_('CONSOLIDATION');
  await new Promise(r=>setTimeout(r,20));
  assert.equal(actionCalls,1);assert.equal(button.disabled,true);
  resolveAction();await action;
  assert.equal(button.disabled,false);assert.equal(button.innerHTML,'Run Consolidation');
  app.downloadStageExcelV13_=async stage=>{assert.equal(stage,'ALL');throw new Error('export failure');};
  await app.runDashboardActionV76_('ALL');
  assert.equal(elements.get('btnDownloadAllStage').disabled,false);
  assert.match(errors.pop(),/export failure/);

  // A historical RPC must remain awaited and locked until its response arrives.
  app.runConsolidation=originalConsolidate;
  app.renderConsolidationView=()=>{};app.renderConsolidationFlow_=()=>{};app.updateProjectBarUI=()=>{};
  state.hasLiveCalculationSession=false;state.isDirty=false;
  let releaseRpc;
  app.callServer=(name)=>{assert.equal(name,'consolidateProject');return new Promise(resolve=>{releaseRpc=resolve;});};
  const historical=app.runDashboardActionV76_('CONSOLIDATION');
  await new Promise(r=>setTimeout(r,20));
  assert.equal(state.consolidationRunning,true);assert.equal(button.disabled,true);
  releaseRpc({success:true,project:{consolidationStatus:'COMPLETED'},national:2,titip:0,unclassified:0});
  await historical;
  assert.equal(state.consolidationRunning,false);assert.equal(button.disabled,false);
  assert.equal(state.currentProjectMeta.consolidationStatus,'COMPLETED');

  // Indonesian dates retain the source calendar days, including month/year edges.
  assert.equal(app.formatSettingPeriodV76_('2026-10-13T00:00:00.000Z','2026-10-19T00:00:00.000Z'),'13 sd 19 Oktober 2026');
  assert.equal(app.formatSettingPeriodV76_('2026-10-29','2026-11-03'),'29 Oktober sd 3 November 2026');
  assert.equal(app.formatSettingPeriodV76_('2026-12-29','2027-01-03'),'29 Desember 2026 sd 3 Januari 2027');
  assert.equal(app.formatSettingPeriodV76_('bad','2026-02-30'),'-');
  const row=state.rows[0];
  const matrix=app.testMatrixRowsV76_([{base:row.base,first:row,branch:'B2',rows:{200:row}}],[{plu:'200'},{plu:'missing'}],'COMPARE',false);
  assert.match(matrix,/13 sd 19 Oktober 2026/);
  assert.equal((matrix.match(/<td\b/g)||[]).length,16,'11 identities + 4 product fields + missing-product span');
  assert.match(matrix,/colspan="4"/);

  // Every store remains reachable via pagination; inputs are never truncated.
  const stores=Array.from({length:181},(_,i)=>i),sort={key:'store'};
  let page=app.workbookPageV76_(stores,'calculation','B',sort);
  assert.equal(page.rows.length,60);
  state.workbookPagesV76['calculation|B|'+JSON.stringify(sort)]=3;
  page=app.workbookPageV76_(stores,'calculation','B',sort);
  assert.deepEqual(Array.from(page.rows),[180]);assert.equal(stores.length,181);

  const largeRows=state.rows;
  state.rows=largeRows.slice(0,181).map(r=>({...r,branchCode:'B',distributionType:'NASIONAL',asq:1,contAsqPct:0,c2:1}));
  state.branchRows={B:state.rows};
  app.renderAllSummaryPanel();app.renderCalculationBranchDetailV4_('B');
  for(const id of ['allSummaryPanel','calculationBranchDetail']){
    const html=elements.get(id).innerHTML;
    assert.equal((html.slice(html.indexOf('<tbody>')).match(/<tr>/g)||[]).length,60);
    assert.match(html,/dari 181/);
  }
  const books=[];
  app.XLSX={utils:{book_new:()=>({sheets:[]}),aoa_to_sheet:rows=>({rows}),
    book_append_sheet:(book,sheet,name)=>book.sheets.push({sheet,name})},writeFile:(book,name)=>books.push({book,name})};
  app.downloadStageExcelV13_=originalDownload;
  await app.runDashboardActionV76_('ALL');
  await app.runDashboardActionV76_('NAS_TITIP');
  assert.equal(books.length,2);
  for(const {book} of books)assert.ok(book.sheets[0].sheet.rows.some(row=>row.includes('S180')),'Exports retain records beyond the visible page');
  state.rows=largeRows;

  // Drill-down checks predicates and actual paginated/escaped markup on 102k rows.
  state.validationResults=[{title:'Target OGM missing',level:'error',detail:'B1 -> BKS / PLU 100 tidak memiliki Target OGM yang valid pada Target.'}];
  state.rows[1].base.namaStore='<script>unsafe</script>';
  app.renderValidation();assert.match(elements.get('validationList').innerHTML,/Lihat detail records terkait/);
  await app.showValidationRecordsV76_(0,0);
  let detail=elements.get('validationRecordsV76_0').innerHTML;
  assert.match(detail,/51.186/);assert.match(detail,/&lt;script&gt;/);
  assert.equal((detail.match(/<tr>/g)||[]).length,51);
  assert.match(detail,/R1/);assert.doesNotMatch(detail,/R101'/);
  await app.showValidationRecordsV76_(0,1);
  detail=elements.get('validationRecordsV76_0').innerHTML;
  assert.match(detail,/R101/);assert.doesNotMatch(detail,/unsafe/);
  state.validationResults=[{title:'Duplicate Branch + Store + PLU',level:'warning'}];
  state.validationDuplicatesV76=[{branch:'B',store:'S',plu:'P',firstSource:'first.xlsx',duplicateSource:'second.xlsx'}];
  await app.showValidationRecordsV76_(0,0);
  assert.match(elements.get('validationRecordsV76_0').innerHTML,/first.xlsx.*second.xlsx/);
  assert.deepEqual(errors,[]);
  console.log('PASS: 102,372-row dashboard navigation/cache, click acknowledgement and lock, date formatting, matrix columns, workbook pagination and validation drill-down.');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
