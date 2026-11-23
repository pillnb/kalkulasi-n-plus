const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {loadFrontend} = require('./lib/load-frontend.cjs');

(async function(){
  const app = loadFrontend(fs.readFileSync('Index.html','utf8'));
  const state = vm.runInContext('state',app);
  const messages = [];
  let yields=0, refreshes=0, confirms=0;
  app.showStatus=(message,level)=>messages.push({message,level});
  app.markProjectDirty=()=>{state.isDirty=true;};
  app.refreshReviewMutationV44_=()=>{app.productReviewBoardV57_.invalidate();refreshes++;};
  app.yieldDashboardV76_=async()=>{yields++;await new Promise(resolve=>setImmediate(resolve));};
  app.appConfirmV2_=async()=>{confirms++;return true;};
  state.currentProjectId='ALL_REVIEW';
  state.currentProjectMeta={};
  state.reviewAreaMode='NASIONAL';
  state.auditLog=[];
  state.rows=Array.from({length:10001},(_,i)=>({
    id:'R'+i,branchCode:i%2?'B':'T',base:{kdStore:'S'+i},plu:'P'+(i%4),
    distributionType:i%2?'NASIONAL':'TITIP',
    nCalculated:7,nAdjusted:7,nFinal:7,status:i%3?'NEED REVIEW':'NORMAL',
    reviewStatus:i%3?'PENDING':'',staticFlags:i%3?[{code:'HIGH',label:'High'}]:[],
    targetOgm:100,c2:2
  }));
  const before=state.rows.map(row=>row.nFinal);
  const expected=state.rows.filter(app.sessionWorkflowV55_.pendingReview).length;
  await Promise.all([app.confirmAllRemainingProjectV38_(),app.confirmAllRemainingProjectV38_()]);
  assert.equal(confirms,1,'Double click starts only one accept');
  assert.ok(yields>5,'Browser receives frames between acceptance batches');
  assert.equal(refreshes,1,'One final refresh for the complete batch');
  assert.equal(state.rows.filter(app.sessionWorkflowV55_.pendingReview).length,0);
  assert.equal(state.rows.filter(row=>row.reviewStatus==='RESOLVED').length,expected);
  assert.deepEqual(state.rows.map(row=>row.nFinal),before);
  assert.ok(state.rows.every(row=>row.nCalculated===7));
  assert.ok(state.auditLog.length<100,'Batch audit avoids thousands of DOM/audit entries');
  assert.ok(state.isDirty);
  assert.equal(state.reviewAcceptBusyV78,false);
  const summary=app.productReviewBoardV57_.buildSummary();
  assert.ok(summary.products.every(product=>product.reviewState==='REVIEWED'),
    'Normal unreviewed rows do not block a product after all anomalies are accepted');
  assert.ok(summary.products.every(product=>product.c2IssueCount===0),'Accepted C2 warnings are reviewed too');
  assert.ok(!messages.some(message=>message.level==='danger'));

  // Old sheets already contain processed decisions in OVERRIDE context.
  const previous=state.rows;
  state.currentProjectId='LEGACY_SND';
  state.currentProjectMeta={projectStage:'CLASSIFIED'};
  state.rows=[
    {id:'N',branchCode:'B',base:{kdStore:'S'},plu:'P',distributionType:'NASIONAL',
      nCalculated:5,nAdjusted:5,nFinal:5,nAfterSND:5,status:'NORMAL',reviewStatus:'NOT_REVIEWED',
      sndAction:'Setting N+',sndMatchStatus:'PROCESSED'},
    {id:'T',branchCode:'T',base:{kdStore:'S'},plu:'P',distributionType:'TITIP',
      nCalculated:3,nAdjusted:3,nFinal:0,nAfterSND:0,status:'NORMAL',
      sndAction:'Alokasi WH',sndMatchStatus:'PROCESSED',isWhAllocation:true}
  ];
  state.loadedWorkflowV78=null;
  app.sessionWorkflowV55_.afterProjectResume(previous,'LEGACY_SND');
  assert.equal(app.sessionWorkflowV55_.sndSummary().overallStatus,'PROCESSED');
  assert.equal(state.currentProjectMeta.projectStage,'SND_PROCESSED');
  assert.equal(app.sessionWorkflowV56_.buildResume().grandTotal.P,5);
  const partialPrevious=state.rows;
  state.rows=state.rows.concat([{id:'PENDING',branchCode:'T',base:{kdStore:'S2'},plu:'P',
    distributionType:'TITIP',nCalculated:3,nFinal:3,status:'NORMAL'}]);
  state.loadedWorkflowV78=null;
  app.sessionWorkflowV55_.afterProjectResume(partialPrevious,'LEGACY_SND');
  assert.notEqual(app.sessionWorkflowV55_.sndSummary().overallStatus,'PROCESSED',
    'Partial legacy groups are never treated as completed feedback');
  const omittedGroupPrevious=state.rows;
  state.rows=state.rows.slice(0,2).concat([{id:'OMITTED',branchCode:'T',base:{kdStore:'S2'},plu:'OTHER',
    distributionType:'TITIP',nCalculated:3,nFinal:3,status:'NORMAL'}]);
  state.loadedWorkflowV78=null;
  app.sessionWorkflowV55_.afterProjectResume(omittedGroupPrevious,'LEGACY_SND');
  assert.notEqual(app.sessionWorkflowV55_.sndSummary().overallStatus,'PROCESSED',
    'A different group with missing decisions must not be hidden by a processed group in the same area');
  console.log('PASS: global batched accept, double-click guard, unchanged values, Reviewed/C2 semantics, complete/partial historical SND recovery.');
})().catch(error=>{console.error(error);process.exitCode=1;});
