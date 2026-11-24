const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const current = fs.readFileSync('Index.html', 'utf8');

function loadFrontend(html) {
  const context = {
    console,
    document: {
      readyState: 'loading', addEventListener() {},
      getElementById() { return null; }, querySelector() { return null; },
      querySelectorAll() { return []; }
    },
    setTimeout() {}, setInterval() {}, clearTimeout() {}, clearInterval() {},
    addEventListener() {}
  };
  context.window = context;
  vm.createContext(context);
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (!/\bsrc\s*=/.test(match[1])) vm.runInContext(match[2], context);
  }
  return context;
}

function read(context, expression) {
  return vm.runInContext(expression, context);
}

function write(context, statement) {
  return vm.runInContext(statement, context);
}

(async function () {
  const context = loadFrontend(current);
  const shared = context.reviewSharedV1_;
  assert.equal(shared.normalizeUpper(null), '');
  assert.equal(shared.normalizeUpper(0), '0');
  assert.equal(shared.normalizeUpperWhitespace(' a \t b '), 'A B');
  assert.equal(shared.normalizeUpperWhitespace('a_b'), 'A_B');
  assert.equal(shared.roundPositiveQuantity(2.5), 3);
  assert.equal(shared.roundPositiveQuantity(0), 0);
  assert.equal(shared.roundPositiveQuantity(-1), 0);
  assert.equal(shared.roundPositiveQuantity('not a number'), 0);
  assert.equal(shared.nullableNumber(null), null);
  assert.equal(shared.nullableNumber(undefined), null);
  assert.equal(shared.nullableNumber(''), null);
  assert.equal(shared.nullableNumber(0), 0);
  assert.equal(shared.nullableNumber(' '), 0);
  assert.equal(shared.nullableNumber('not a number'), null);
  const anomalyFlags = [{ code:'FLAG' }];
  const emptyStaticFlags = [];
  assert.equal(shared.flags({ staticFlags:emptyStaticFlags, anomalyFlags }), emptyStaticFlags);
  assert.equal(shared.flags({ anomalyFlags })[0].code, 'FLAG');
  assert.equal(shared.rowKey({ id:'ROW' }, 3), 'ROW');
  assert.equal(shared.rowKey({}, 3), 'ROW_3');
  assert.equal(shared.decodeKey('a%20b'), 'a b');
  assert.equal(shared.decodeKey('%E0%A4%A'), '%E0%A4%A');
  assert.equal(shared.activeHistoricalLazy({
    historicalLazyV88:{ active:true, projectId:'P1' }, currentProjectId:'P1'
  }).projectId, 'P1');
  assert.equal(shared.activeHistoricalLazy({
    historicalLazyV88:{ active:true, projectId:'P1' }, currentProjectId:'P2'
  }), null);
  for (const [row, expected] of [
    [{ reviewStatus:'PENDING', status:'WARNING' }, false],
    [{ reviewStatus:'RESOLVED', status:'WARNING' }, true],
    [{ reviewStatus:'CONFIRMED', status:'NORMAL' }, true],
    [{ reviewStatus:'', status:'ADJUSTED' }, true],
    [{ reviewStatus:'', status:'FINALIZED' }, true],
    [{ reviewStatus:'', status:'NORMAL' }, false],
    [null, false]
  ]) {
    assert.equal(context.reviewSharedV1_.isResolvedReview(row), expected,
      'Shared Review resolution semantics preserve review/status states');
  }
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

  const calculationRows = read(context, 'state.rows');
  context.sessionWorkflowV55_.start();
  write(context, "state.sessionWorkflow.consolidation={status:'COMPLETED'};");
  context.sessionWorkflowV55_.afterCalculation(calculationRows);
  assert.equal(read(context, 'state.sessionWorkflow.consolidation.status'), 'COMPLETED', 'unchanged rows do not restart a calculation session');
  write(context, "state.rows=[{id:'CALCULATED'}]; state.currentProjectMeta={consolidationStatus:'COMPLETED',sndStatus:'PROCESSED',resumeStatus:'READY'};");
  context.sessionWorkflowV55_.afterCalculation(calculationRows);
  assert.equal(context.sessionWorkflowV55_.isLive(), true, 'new calculation rows start a live session');
  assert.equal(read(context, 'state.sessionWorkflow.consolidation.status'), 'COMPLETED', 'Consolidation is available immediately after Calculate');
  assert.equal(read(context, 'state.currentProjectMeta.sndStatus'), '', 'new calculation clears stale SND status');
  context.sessionWorkflowV55_.afterWorkingStateClear();
  assert.equal(context.sessionWorkflowV55_.isLive(), false, 'clearing working state resets the session workflow');
  context.sessionWorkflowV55_.start();
  context.sessionWorkflowV55_.afterSessionReset();
  assert.equal(context.sessionWorkflowV55_.isLive(), false, 'confirming reset resets the session workflow');

  context.sessionWorkflowV55_.reset();
  assert.equal(context.sessionWorkflowV55_.isLive(), false);
  const originalProjectRows = read(context, 'state.rows');
  write(context, "state.currentProjectId='P_SAME'; state.sessionWorkflow.consolidation={status:'COMPLETED'};");
  context.sessionWorkflowV55_.start();
  write(context, "state.sessionWorkflow.consolidation={status:'COMPLETED'};");
  context.sessionWorkflowV55_.afterProjectResume(originalProjectRows, 'P_SAME');
  assert.equal(context.sessionWorkflowV55_.isLive(), true, 'same row array means the resume was cancelled or failed; preserve session state');

  write(context, "state.rows=[{id:'REPLACEMENT'}]; state.currentProjectId='P_OTHER';");
  context.sessionWorkflowV55_.start();
  context.sessionWorkflowV55_.afterProjectResume(originalProjectRows, 'P_REQUESTED');
  assert.equal(context.sessionWorkflowV55_.isLive(), true, 'a different loaded project id must not reset the live session');
  context.sessionWorkflowV55_.afterProjectResume(originalProjectRows, 'P_OTHER');
  assert.equal(context.sessionWorkflowV55_.isLive(), true, 'historical rows become the active working session');

  const frontend = current;
  const resumeStarts = [...frontend.matchAll(/window\.resumeProject\s*=\s*async function/g)];
  assert.equal(resumeStarts.length, 1, 'Historical Resume has one public handler');
  assert.equal(Object.prototype.hasOwnProperty.call(context,'workflowHandlersV1_'), false,
    'Obsolete handler fallback registry is not retained');
  const resumeStart = resumeStarts.at(-1).index;
  const resumeEnd = frontend.indexOf('\n  };', resumeStart);
  const resumeSource = frontend.slice(resumeStart, resumeEnd);
  assert.match(resumeSource, /beginProjectHistoricalLazyV88/);
  assert.match(resumeSource, /loadCompleteHistoricalProjectV88_/);
  assert.doesNotMatch(resumeSource, /resumeBase|resumeChunked|HistoricalLoadV86/);
  assert.doesNotMatch(frontend, /historicalLoadV86_|resumeChunked|resumeBase/);
  assert.ok(resumeSource.indexOf('var previousRows=state.rows;') < resumeSource.indexOf('finally{'));
  assert.ok(resumeSource.indexOf('refreshProjectsList();') < resumeSource.indexOf('afterProjectResume(previousRows,projectId);'));
  for (const name of ['saveProjectManually','selectReviewProductV58_','selectMultiProductV84_','confirmAllRemainingProjectV38_','confirmResetSession','renderProjectsList']) {
    assert.equal([...frontend.matchAll(new RegExp('window\\.' + name + '\\s*=', 'g'))].length, 1,
      name + ' has one public assignment');
  }
  assert.equal([...frontend.matchAll(/window\.processCalculations\s*=\s*async function/g)].length, 1, 'Calculation must have one canonical implementation');
  assert.doesNotMatch(frontend, /historical(?:ClearWorkingState|ConfirmResetSession|ProcessCalculations)V55_/);
  const clearStart = frontend.indexOf('function clearWorkingState(options)');
  const clearEnd = frontend.indexOf('\n  }', clearStart);
  assert.match(frontend.slice(clearStart, clearEnd), /updateSaveButtonUI\(\);[\s\S]*afterWorkingStateClear\(\);/);
  const resetStart = frontend.indexOf('window.confirmResetSession = function');
  const resetEnd = frontend.indexOf('\n  }', resetStart);
  assert.match(frontend.slice(resetStart, resetEnd), /closeResetModal\(\);[\s\S]*afterSessionReset\(\);/);
  assert.match(frontend.slice(resetStart, resetEnd), /historicalMatrixV98_\.reset\(\)/);
  const calculationStart = frontend.indexOf('window.processCalculations = async function');
  const calculationEnd = frontend.indexOf('// Manual adjustment:', calculationStart);
  assert.match(frontend.slice(calculationStart, calculationEnd), /updateSaveButtonUI\(\);[\s\S]*afterCalculation\(previousRows\);/);

  for (const name of ['runConsolidation','runSndMatch','runSndProcess','renderSndFeedbackView','renderResumeBranchView','confirmResumeBranch','renderFinalizationView','finalizeProjectNow']) {
    assert.match(context[name].toString(), new RegExp('historicalProjectWorkflow\\.' + name + '\\.apply'), name + ' retains explicit historical fallback');
  }
  const legacy = loadFrontend(current);
  const legacyCalls = [];
  const legacyStatuses = [];
  legacy.console = { log(){}, info(){}, warn(){}, error(){} };
  legacy.setTimeout = callback => setTimeout(callback, 0);
  legacy.clearTimeout = clearTimeout;
  for (const name of ['buildBranchSelector','buildFilters','updateAllViews','updateProjectBarUI',
    'updateSaveButtonUI','setSaveStatus','switchView','refreshProjectsList','clearWorkingState']) {
    legacy[name] = () => {};
  }
  legacy.showStatus = (message, level) => legacyStatuses.push({message,level});
  legacy.callServer = async name => {
    legacyCalls.push(name);
    if (name === 'beginProjectHistoricalLazyV88') return {success:true,lazySupported:false};
    if (name === 'loadProjectData') return {
      success:true,project:{projectId:'P_LEGACY',promoType:'REGULAR'},
      records:[{recordId:'R1',branch:'B1',kdStore:'S1',plu:'P1',nPlusCalculated:8,nPlusFinal:8,targetOgm:20,targetQtyCabang:10,distributionType:'NASIONAL'}],
      auditLog:[]
    };
    assert.fail('Unexpected legacy Resume RPC: '+name);
  };
  await legacy.resumeProject('P_LEGACY');
  assert.equal(read(legacy,'state.currentProjectId'),'P_LEGACY');
  assert.equal(read(legacy,'state.rows.length'),1);
  assert.equal(read(legacy,'state.rows[0].gap'),12);
  assert.equal(read(legacy,'state.projectResumeInProgressV63'),'');
  assert.equal(legacyStatuses.some(item=>item.level==='danger'),false);
  assert.deepEqual(legacyCalls,['beginProjectHistoricalLazyV88','loadProjectData']);
  assert.equal(serverCalls, 0);
  console.log('Live session Consolidation, SND, Resume and Finalization Preview preserve gates, values, unsaved state and legacy project loading; 102,372-row SND index built in '+scaleElapsed+' ms.');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
