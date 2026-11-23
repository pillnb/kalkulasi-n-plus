const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {loadEngineContext}=require('./lib/calculation-characterization-harness.cjs');
const core=loadEngineContext();
for(const promo of ['TTM','RPM','HAP','PHPIN','JSM']){
 const m=promo==='TTM'?2:1;
 for(const [budget,scenario,expected] of [[1+3*m,'ALL',[m,m,m,1]],[1+2*m,'HIGH_MID',[m,m,0,1]],[1+m,'HIGH',[m,0,0,1]],[m,'FORMULA_ORIGINAL',[0,0,0,1]]]){
  const rows=['HIGH','MIDDLE','LOW'].map(rangeSales=>({rangeSales,asq:0,contAsqPct:0,targetQty:budget,nPlusFinal:0}));
  rows.push({asq:5,contAsqPct:.5,targetQty:budget,nPlusFinal:1});
  const result=core.applyLowerBoundV16_(rows,promo,budget);
  assert.equal(result.scenario,scenario);assert.deepEqual(rows.map(r=>r.nPlusFinal),expected);
 }
 const rows=[{rangeSales:'HIGH',asq:0,contAsqPct:0,targetQty:100,nPlusFinal:9}];
 core.applyLowerBoundV16_(rows,promo,100);assert.equal(rows[0].nPlusFinal,9);
 const zero=[{asq:0,contAsqPct:0,targetQty:0,nPlusFinal:7}];
 core.applyLowerBoundV16_(zero,promo,0);assert.equal(zero[0].nPlusFinal,7);
}
const rules={categoryRules:[],normalizedCategoryRules:[],adjustCategoryRules:[],buyerWarnings:[],noSettingTags:[]};
for(const n of [0,3,6,12,24]) assert.equal(core.c2PatternV16_(n,12).valid,true);
assert.equal(core.c2PatternV16_(9,12).valid,false);
const {loadFrontend}=require('./lib/load-frontend.cjs');const app=loadFrontend(fs.readFileSync('Index.html','utf8'));
const state=vm.runInContext('state',app);state.currentProjectId='RULE83';state.targetDataParsed=null;
state.rows=[3,6,9,25,12].map((n,i)=>({id:'R'+i,plu:'P',branchCode:'B',base:{kdStore:'S'+i},distributionType:'NASIONAL',c2:12,nCalculated:n,nFinal:n,status:i>1?'WARNING':'NORMAL',staticFlags:i===2?[{code:'C2_PATTERN_MISMATCH'}]:i===3?[{code:'UPPER_LIMIT_EXCEEDED'},{code:'C2_PATTERN_MISMATCH'}]:i===4?[{code:'BUYER_CONFIRMATION'}]:[]}));
app.productReviewBoardV57_.invalidate();const p=app.productReviewBoardV57_.buildSummary().byPlu.P;
assert.deepEqual(Array.from(p.upperIndexes),[3]);assert.deepEqual(Array.from(p.c2Indexes),[2,3]);assert.deepEqual(Array.from(p.otherIndexes),[4]);
assert.equal(p.pendingCount,3);
for(const n of [0,3,6,12,24])assert.equal(app.productReviewBoardV57_.c2Mismatch({c2:12,nFinal:n}),false);
assert.equal(app.productReviewBoardV57_.candidate(5,12,'UP'),6);assert.equal(app.productReviewBoardV57_.candidate(5,12,'DOWN'),3);
console.log('PASS: V83 all five promos / all four feasibility scenarios, minimum preservation, zero-target unchanged, allowed C2 fractions and separate required review layers.');
const {runCurrentScenario}=require('./lib/calculation-characterization-harness.cjs');
const input=JSON.parse(fs.readFileSync('scripts/fixtures/calculation-characterization-input.json','utf8'));
const legacy=JSON.parse(fs.readFileSync('scripts/fixtures/calculation-characterization-expected.json','utf8'));
for(const scenario of input.scenarios){
 const result=runCurrentScenario(core,scenario);
 if(scenario.id==='tag_rule'){
  assert.ok(result.records.every(r=>r.nPlusFinal===0));
  assert.ok(result.records.every(r=>!JSON.parse(r.staticFlagsJson||'[]').some(f=>f.code==='TAG_NOT_SET')));
 }else if(!scenario.id.startsWith('lower_rule_')){
  assert.deepEqual(result.records.map(r=>r.nPlusFinal),legacy.scenarios.find(s=>s.id===scenario.id).result.records.map(r=>r.nPlusFinal),'Formula unchanged: '+scenario.id);
 }
 if(scenario.id==='upper_warning'){
  assert.ok(result.records.some(r=>JSON.parse(r.staticFlagsJson).some(f=>f.code==='UPPER_LIMIT_EXCEEDED')));
 }
}
assert.equal(core.resolveTargetQtyForLowerV16_([{targetQty:100},{targetQty:200}],100),100);
const excluded=[{tagForcedZeroV83:true,asq:0,contAsqPct:0,targetQty:100,nPlusFinal:0,rangeSales:'HIGH'}];
core.applyLowerBoundV16_(excluded,'TTM',100);assert.equal(excluded[0].nPlusFinal,0);
const mismatch=core.evaluateRuleV16_(rules,{nPlusFinal:9,c2:12},'TTM');
assert.equal(mismatch.status,'WARNING');
for(const n of [3,6]){
 const stale={plu:'OLD',c2:12,nFinal:n,status:'WARNING',reviewStatus:'PENDING',staticFlags:[{code:'C2_PATTERN_MISMATCH'}]};
 assert.equal(app.productReviewBoardV57_.pendingReview(stale),false);
 assert.equal(app.sessionWorkflowV55_.pendingReview(stale),false);
}
for(const row of state.rows)assert.equal(app.sessionWorkflowV55_.pendingReview(row),app.productReviewBoardV57_.pendingReview(row));
console.log('PASS: end-to-end TAG zero, upper warning preserves formula, unrelated baseline quantities unchanged, authoritative group target and historical allowed-C2 gates.');
const processed={plu:'SND',c2:2,nFinal:5,status:'NORMAL',sndMatchStatus:'PROCESSED'};
assert.equal(app.sessionWorkflowV55_.pendingReview(processed),false,'Processed SND must not open a new dynamic C2 review');
processed.staticFlags=[{code:'BUYER_CONFIRMATION'}];
assert.equal(app.sessionWorkflowV55_.pendingReview(processed),true,'SND marker cannot hide an existing mandatory warning');
state.targetDataParsed={items:[{plu:'CACHE',c2:12}]};
assert.equal(app.sessionWorkflowV55_.pendingReview({plu:'CACHE',c2:5,nFinal:3,status:'NORMAL'}),false,'Gate reads new target before board render');
state.targetDataParsed={items:[{plu:'CACHE',c2:5}]};
assert.equal(app.sessionWorkflowV55_.pendingReview({plu:'CACHE',c2:12,nFinal:3,status:'NORMAL'}),true,'Gate invalidates previous target before board render');
