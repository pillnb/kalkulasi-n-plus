const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {loadEngineContext}=require('./lib/calculation-characterization-harness.cjs');
const core=loadEngineContext();
const categories=[['1521','PALM COOKING OIL','FOOD 1(SNACK & STAPLE NEED)',[12,8,8,8,6]],['3324','ADULT DIAPERS','NON FOOD',[4,3,3,3,2]],['3431','REGULAR DIAPERS','NON FOOD',[4,3,3,3,2]],['3432','PANTS DIAPERS','NON FOOD',[4,3,3,3,2]],['6254','CAKE','FRESH FOOD',[8,7,7,7,5]],['3272','TOOTH PASTE','NON FOOD',[12,8,8,8,6]],['3424','TOOTH PASTE KIDS','NON FOOD',[12,8,8,8,6]],['1112','CARBONATED DRINK','FOOD 2(MILK & BEVERAGE)',[12,8,8,8,6]],['1113','MINERAL WATER','FOOD 2(MILK & BEVERAGE)',[20,15,15,15,10]],['2011','FAMILY MILK','FOOD 2(MILK & BEVERAGE)',[8,6,6,6,3]],['3516','DISHWASHING CLEANER','NON FOOD',[12,8,8,8,6]],['3712','CREAM DETERGENT','NON FOOD',[12,8,8,8,6]],['1111','ENERGY DRINK','FOOD 2(MILK & BEVERAGE)',[12,8,8,8,6]]];
const promos=['TTM','RPM','HAP','PHPIN','JSM'];
const wide=[['BUYER','KATEGORI','DIVISI','BATAS ATAS N+ FINAL','','','',''],['','','',...promos],...categories.map(([code,name,division,m])=>['ALL',code+' - '+name,division,...m.map(v=>v+' KALI DARI C2')]),['ALL','1112 - CARBONATED DRINK','FOOD 2(MILK & BEVERAGE)','10 KALI DARI C2','8 KALI DARI C2','8 KALI DARI C2','8 KALI DARI C2','6 KALI DARI C2'],['ALL','6241 - TAKE HOME ICE CREAM','FRESH FOOD',...promos.map(()=> 'TIDAK DISETTING N+')],['WIDYA NURUL AINI','ALL','ALL',...promos.map(()=> 'BERIKAN WARNING KONFIRMASI KE BUYER')]];
const parsed=core.parseAdjustRulesV2_(wide);
assert.equal(parsed.conflicts.length,0,'Approved duplicate 1112 TTM uses 12x');
const rules={normalizedCategoryRules:[],adjustCategoryRules:parsed.categoryRules,buyerConfirmationRules:parsed.buyerConfirmationRules,noSettingTags:[]};
for(const [code,name,division,m] of categories){
 for(let p=0;p<promos.length;p++){
  for(const n of [m[p]*12,m[p]*12+1]){
   const row={kategori:code,divisi:division,buyer:'OTHER',c2:12,nPlusFinal:n};
   const result=core.evaluateRuleV16_(rules,row,promos[p]);
   assert.equal(result.bounds.upper,m[p]*12,code+' '+promos[p]);
   assert.equal(result.staticFlags.some(f=>f.code==='UPPER_LIMIT_EXCEEDED'),n>m[p]*12);
   assert.equal(row.nPlusFinal,n,'Upper is warning only');
  }
 }
}
assert.ok(core.evaluateRuleV16_(rules,{kategori:'1112',divisi:'FOOD 2(MILK & BEVERAGE)',buyer:'WIDYA NURUL AINI',c2:12,nPlusFinal:1},'TTM').staticFlags.some(f=>f.code==='BUYER_CONFIRMATION'));
assert.ok(core.evaluateRuleV16_(rules,{kategori:'6241',divisi:'FRESH FOOD',c2:12,nPlusFinal:1},'TTM').staticFlags.some(f=>f.code==='CATEGORY_NOT_SET'));
const conflicting=core.parseAdjustRulesV2_(wide.concat([['ALL','3324 - ADULT DIAPERS','NON FOOD','9 KALI DARI C2']]));
assert.ok(core.evaluateRuleV16_({...rules,adjustCategoryRules:conflicting.categoryRules},{kategori:'3324',divisi:'NON FOOD',c2:12,nPlusFinal:200},'TTM').staticFlags.some(f=>f.code==='RULE_CONFLICT'));
const normalized=core.parseRuleCategoryPromoV3_([['KODE_KATEGORI','JENIS_PROMO','RULE_TYPE','C2_MULTIPLIER'],['1112','TTM','UPPER_C2',10]]);
assert.equal(normalized.rules[0].byJenisPromo.TTM.multiplier,12);
console.log('PASS: supplied upper table, 65 category/promo bounds, exact boundary versus exceeded, numeric category matching, 1112 correction, buyer/category warnings and conflicts.');

(async()=>{
 const {loadFrontend}=require('./lib/load-frontend.cjs');const app=loadFrontend(fs.readFileSync('Index.html','utf8'));const state=vm.runInContext('state',app);
 state.currentProjectId='MULTI84';state.currentProjectMeta={};state.auditLog=[];
 state.rows=[['P',20],['P',8],['P',0],['Q',30],['Q',8],['OTHER',50]].map(([plu,n],i)=>({id:'R'+i,plu,desc:'Product '+plu,branchCode:'B',base:{kdStore:'S'+i,namaStore:'Store '+i},distributionType:i%2?'TITIP':'NASIONAL',c2:1,nCalculated:n,nFinal:n,status:'NORMAL',staticFlags:[]}));
 let dirty=0,yields=0;app.markProjectDirty=()=>{dirty++;};app.showStatus=()=>{};app.refreshReviewMutationV44_=()=>app.productReviewBoardV57_.invalidate();app.yieldDashboardV76_=async()=>{yields++;};
 app.sessionWorkflowV55_.afterCalculation([]);
 assert.equal(state.sessionWorkflow.consolidation.status,'COMPLETED');assert.equal(state.sessionWorkflow.consolidation.national,3);assert.equal(state.sessionWorkflow.consolidation.titip,3);
 const wb=app.productReviewWorkbenchV58_;wb.renderHtml(wb.summary());
 app.selectMultiProductV84_('P',true);app.selectMultiProductV84_('Q',true);
 let html=wb.renderHtml(wb.summary());assert.match(html,/2 produk dipilih/);assert.match(html,/N = 30/);assert.ok(html.indexOf('N = 30')<html.indexOf('N = 20'));
 app.openMultiGroupV84_(8);html=wb.renderHtml(wb.summary());assert.match(html,/Store 1/);assert.match(html,/Store 4/);assert.doesNotMatch(html,/Store 0<\/td>/);
 app.selectMultiGroupV84_(8,true);assert.deepEqual(Object.keys(state.reviewBoardV58.multiStoresV84).sort(),['R1','R4']);
 let cap='5';app.document.getElementById=id=>id==='multiCapV84'?{value:cap}:null;
 app.appConfirmV2_=async()=>false;await app.applyMultiCapV84_('SELECTED');assert.equal(state.rows[1].nFinal,8);assert.equal(dirty,0);
 app.appConfirmV2_=async()=>true;await app.applyMultiCapV84_('SELECTED');assert.equal(state.rows[1].nFinal,5);assert.equal(state.rows[4].nFinal,5);assert.equal(state.rows[0].nFinal,20);assert.equal(state.rows[3].nFinal,30);
 cap='10';await app.applyMultiCapV84_('ALL');assert.deepEqual(Array.from(state.rows,r=>r.nFinal),[10,5,0,10,5,50]);assert.deepEqual(Array.from(state.rows,r=>r.nCalculated),[20,8,0,30,8,50]);assert.equal(state.auditLog.length,4);assert.ok(yields>=2);
 assert.equal(app.activeFinalValueV79_(state.rows[3]),10,'Consolidation/export source is the adjusted active final');
 cap='0';await app.applyMultiCapV84_('ALL');assert.ok(state.rows.slice(0,5).every(r=>r.nFinal===0));assert.equal(state.rows[5].nFinal,50);
 state.currentProjectId='NEW';wb.renderHtml(wb.summary());assert.equal(Object.keys(state.reviewBoardV58.multiProductsV84).length,0);
 state.rows=Array.from({length:1001},(_,i)=>({id:'L'+i,plu:'LARGE',branchCode:'B',base:{kdStore:'L'+i,namaStore:'Large '+i},distributionType:'NASIONAL',c2:1,nCalculated:20,nFinal:20,status:'NORMAL'}));
 app.productReviewBoardV57_.invalidate();wb.renderHtml(wb.summary());app.selectMultiProductV84_('LARGE',true);app.openMultiGroupV84_(20);
 html=wb.renderHtml(wb.summary());assert.equal((html.match(/aria-label="Pilih record"/g)||[]).length,100,'Bounded store DOM');
 app.moreMultiGroupV84_(20);html=wb.renderHtml(wb.summary());assert.equal((html.match(/aria-label="Pilih record"/g)||[]).length,200);
 cap='10';const yieldsBefore=yields;await app.applyMultiCapV84_('ALL');assert.equal(yields-yieldsBefore,3);assert.ok(state.rows.every(r=>r.nFinal===10));
 console.log('PASS: automatic consolidation, multi-product/store groups, preview cancel, selected/all caps only decrease values, zero cap, immutable formula, audit and project isolation.');
})().catch(e=>{console.error(e);process.exitCode=1;});
const sameSources=core.evaluateRuleV16_({...rules,normalizedCategoryRules:[{buyer:'ALL',kodeKategori:'1521',kategori:'1521',divisi:'ALL',byJenisPromo:{TTM:{type:'MULTIPLIER',multiplier:12,raw:'12 KALI DARI C2'}}}]},{kategori:'1521',divisi:'FOOD 1(SNACK & STAPLE NEED)',c2:12,nPlusFinal:145},'TTM');
assert.equal(sameSources.bounds.upper,144);
assert.ok(!sameSources.staticFlags.some(f=>f.code==='RULE_CONFLICT'),'Equal rules with different text are not conflicting');
assert.ok(sameSources.staticFlags.some(f=>f.code==='UPPER_LIMIT_EXCEEDED'));
