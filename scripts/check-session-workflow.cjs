const assert = require('node:assert/strict');
const vm = require('node:vm');
const { current, loadFrontend } = require('./check-refactor.cjs');

function read(context, expression) {
  return vm.runInContext(expression, context);
}

function write(context, statement) {
  return vm.runInContext(statement, context);
}

(async function () {
  const context = loadFrontend(current);
  const messages = [];
  let serverCalls = 0;
  context.showStatus = (message, level) => messages.push({ message, level });
  context.renderConsolidationView = () => {};
  context.updateProjectBarUI = () => {};
  context.updateAllViews = () => {};
  context.renderSndDecisionHistoryV49_ = () => {};
  context.switchView = () => {};
  context.refreshProjectsList = () => {};
  context.appConfirmV2_ = async () => true;
  context.callServer = async () => { serverCalls++; throw new Error('Session workflow must not call server'); };

  const rows = [
    { id:'R1', branchCode:'SCZ1', targetBranch:'BKS', base:{kdStore:'S1'}, plu:'100', desc:'Item A', distributionType:'NASIONAL', nCalculated:5, nAdjusted:7, nAfterReview:'', nFinal:7, status:'ADJUSTED', reviewStatus:'RESOLVED', adjustmentReason:'approved', targetOgm:'' },
    { id:'R2', branchCode:'SCZ1', targetBranch:'BKS', base:{kdStore:'S2'}, plu:'100', desc:'Item A', distributionType:'NASIONAL', nCalculated:4, nAdjusted:'', nAfterReview:'', nFinal:4, status:'NORMAL', reviewStatus:'', adjustmentReason:'', targetOgm:20 },
    { id:'R3', branchCode:'SCZ1', targetBranch:'BKS', base:{kdStore:'S1'}, plu:'200', desc:'Item B', distributionType:'NASIONAL', nCalculated:8, nAdjusted:'', nAfterReview:'', nFinal:8, status:'NORMAL', reviewStatus:'', adjustmentReason:'', targetOgm:10 },
    { id:'R4', branchCode:'TG1', targetBranch:'TG1', base:{kdStore:'T1'}, plu:'100', desc:'Item A', distributionType:'TITIP', nCalculated:6, nAdjusted:'', nAfterReview:'', nFinal:6, status:'NORMAL', reviewStatus:'', adjustmentReason:'', targetOgm:20 }
  ];
  write(context, `state.currentProjectId='P_SESSION'; state.currentProjectMeta={promoName:'Promo',periodStart:'2026-10-01',periodEnd:'2026-10-07'}; state.rows=${JSON.stringify(rows)}; state.auditLog=[]; state.validationResults=[{level:'error',status:'BLOCKING',title:'Target OGM missing',detail:'1 record tidak memiliki Target OGM.'}]; state.isDirty=true;`);
  context.sessionWorkflowV55_.start();

  const consolidated = context.sessionWorkflowV55_.consolidate();
  assert.deepEqual(JSON.parse(JSON.stringify(consolidated)), {
    status:'COMPLETED', all:4, national:3, titip:1, unclassified:0,
    completedAt: consolidated.completedAt
  });
  assert.equal(read(context, 'state.isDirty'), true, 'session consolidation remains unsaved');
  assert.equal(serverCalls, 0);

  write(context, "state.rows[0].status='NEED REVIEW'; state.rows[0].reviewStatus='PENDING'; state.sessionWorkflow.snd.byArea.NASIONAL=[{feedbackArea:'NASIONAL',branch:'BKS',plu:'100',sndAction:'Setting N+',matchLevel:'BRANCH_PLU',matchStatus:'PENDING'}];");
  context.sessionWorkflowV55_.matchSnd('NASIONAL');
  assert.throws(() => context.sessionWorkflowV55_.processSnd('NASIONAL'), /Pending Review/);
  write(context, "state.rows[0].status='ADJUSTED'; state.rows[0].reviewStatus='RESOLVED';");

  write(context, `state.sessionWorkflow.snd.byArea.NASIONAL=[
    {feedbackArea:'NASIONAL',branch:'BKS',plu:'100',sndAction:'Setting N+',matchLevel:'BRANCH_PLU',matchStatus:'PENDING'},
    {feedbackArea:'NASIONAL',branch:'BKS',plu:'200',sndAction:'Alokasi WH',matchLevel:'BRANCH_PLU',matchStatus:'PENDING'}
  ]; state.sessionWorkflow.snd.byArea.TITIP=[
    {feedbackArea:'TITIP',branch:'TG1',plu:'100',sndAction:'Setting N+',matchLevel:'BRANCH_PLU',matchStatus:'PENDING'}
  ];`);
  const nasMatch = context.sessionWorkflowV55_.matchSnd('NASIONAL');
  const titipMatch = context.sessionWorkflowV55_.matchSnd('TITIP');
  assert.equal(nasMatch.matched, 2);
  assert.equal(nasMatch.matchedStores, 3, 'Branch + PLU applies to all stores');
  assert.equal(titipMatch.matched, 1);
  context.sessionWorkflowV55_.processSnd('NASIONAL');
  context.sessionWorkflowV55_.processSnd('TITIP');
  assert.equal(context.sessionWorkflowV55_.sndSummary().overallStatus, 'PROCESSED');
  assert.equal(read(context, 'state.rows[0].nFinal'), 7, 'Setting N+ preserves adjusted value');
  assert.equal(read(context, 'state.rows[1].nFinal'), 4, 'Setting N+ falls back to calculated value');
  assert.equal(read(context, 'state.rows[2].nFinal'), 0, 'Alokasi WH sets final value to zero');
  assert.equal(read(context, 'state.rows[2].nCalculated'), 8, 'NPlusCalculated remains immutable');
  assert.equal(read(context, 'state.rows[2].isWhAllocation'), true);
  assert.equal(serverCalls, 0);

  const pivot = context.sessionWorkflowV56_.buildResume();
  const national = Object.fromEntries(pivot.national.map(row => [row.branch, row.values]));
  const titip = Object.fromEntries(pivot.titip.map(row => [row.branch, row.values]));
  assert.deepEqual(JSON.parse(JSON.stringify(national.SCZ1)), {100:11,200:0});
  assert.deepEqual(JSON.parse(JSON.stringify(titip.TG1)), {100:6});
  assert.deepEqual(JSON.parse(JSON.stringify(pivot.grandTotal)), {100:17,200:0});
  assert.match(pivot.title, /01\/10\/2026 s\/d 07\/10\/2026/);

  await context.confirmResumeBranch();
  assert.equal(read(context, 'state.sessionWorkflow.resume.status'), 'READY');
  let gate = context.sessionWorkflowV56_.checklist();
  const targetCheck = gate.checklist.find(item => item.key === 'target');
  assert.equal(targetCheck.met, false);
  assert.equal(targetCheck.blocking, false, 'missing Target OGM remains non-blocking');
  assert.equal(gate.ok, true, 'all required session gates are ready');
  assert.equal(read(context, 'state.isDirty'), true, 'workflow never auto-saves');

  write(context, "state.sessionWorkflow.snd.byArea.NASIONAL[0].matchStatus='CONFLICT';");
  gate = context.sessionWorkflowV56_.checklist();
  assert.equal(gate.ok, false);
  assert.equal(gate.checklist.find(item => item.key === 'snd_conflict').met, false);

  write(context, "state.rows.push({id:'BAD',branchCode:'X',base:{kdStore:'X'},plu:'100',distributionType:'UNCLASSIFIED',nCalculated:1,nFinal:1,status:'NORMAL',reviewStatus:''});");
  assert.throws(() => context.sessionWorkflowV55_.processSnd('NASIONAL'), /Classification/);

  write(context, `state.rows=[];
    for(var storeIndexV55=0;storeIndexV55<2694;storeIndexV55++){
      for(var pluIndexV55=0;pluIndexV55<38;pluIndexV55++){
        state.rows.push({branchCode:'SCZ1',targetBranch:'BKS',base:{kdStore:'S'+storeIndexV55},plu:'P'+pluIndexV55,distributionType:'NASIONAL',nCalculated:1,nFinal:1,status:'NORMAL',reviewStatus:''});
      }
    }`);
  context.sessionWorkflowV55_.start();
  const firstLargeRow = read(context, 'state.rows[0]');
  const scaleStarted = Date.now();
  const largeIndex = context.sessionWorkflowV55_.buildSndIndex();
  const scaleElapsed = Date.now() - scaleStarted;
  assert.equal(read(context, 'state.rows.length'), 102372);
  assert.equal(largeIndex.branch['NASIONAL|BKS|P0'].length, 2694);
  assert.strictEqual(largeIndex.branch['NASIONAL|BKS|P0'][0], firstLargeRow, 'scale index stores row references, not cloned records');

  context.sessionWorkflowV55_.reset();
  assert.equal(context.sessionWorkflowV55_.isLive(), false);
  for (const name of ['runConsolidation','runSndMatch','runSndProcess','renderSndFeedbackView','renderResumeBranchView','confirmResumeBranch','renderFinalizationView','finalizeProjectNow']) {
    assert.match(context[name].toString(), /historical[A-Za-z0-9_]*V5[56]_/, name + ' retains historical fallback');
  }
  assert.equal(serverCalls, 0);
  console.log('Live session Consolidation, SND, Resume and Finalization Preview preserve gates, values, unsaved state and historical fallbacks; 102,372-row SND index built in '+scaleElapsed+' ms.');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
