const assert=require('node:assert/strict'),fs=require('node:fs');
const {loadEngineContext}=require('./lib/calculation-characterization-harness.cjs');const c=loadEngineContext();
const rows=fs.readFileSync('scripts/fixtures/rule-category-promo-user.tsv','utf8').trim().split(/\r?\n/).map(r=>r.split('\t'));
const parsed=c.parseRuleCategoryPromoV3_(rows);
assert.equal(parsed.rules.length,69);
const rules={normalizedCategoryRules:parsed.rules,adjustCategoryRules:[],buyerConfirmationRules:[],noSettingTags:[]};
let cases=0;
for(const rule of parsed.rules){
 const promo=Object.keys(rule.byJenisPromo)[0],cfg=rule.byJenisPromo[promo];
 for(const kategori of [rule.kategori,rule.kodeKategori,rule.kodeKategori+' - '+rule.kategori]){
  const record={kategori,divisi:rule.divisi,buyer:'SOME BUYER',c2:12,nPlusFinal:999};
  const result=c.evaluateRuleV16_(rules,record,promo);
  if(cfg.type==='MULTIPLIER'){
   assert.equal(result.bounds.upper,cfg.multiplier*12,kategori+' / '+promo);
   assert.ok(result.staticFlags.some(f=>f.code==='UPPER_LIMIT_EXCEEDED'));
  }else assert.ok(result.staticFlags.some(f=>f.code==='CATEGORY_NOT_SET'));
  assert.equal(record.nPlusFinal,999);cases++;
 }
}
assert.equal(c.matchingCategoryRulesV2_({categoryRules:parsed.rules},'BUYER','9999 - PALM COOKING OIL','FOOD 1(SNACK & STAPLE NEED)','TTM').length,0,'Different explicit codes cannot match by name');
assert.equal(c.matchingCategoryRulesV2_({categoryRules:parsed.rules},'BUYER','PALM COOKING OIL','NON FOOD','TTM').length,0,'Division still required');
assert.equal(c.matchingCategoryRulesV2_({categoryRules:parsed.rules},'BUYER','PALM COOKING OIL EXTRA','FOOD 1(SNACK & STAPLE NEED)','TTM').length,0,'No fuzzy name match');
assert.equal(c.evaluateRuleV16_(rules,{kategori:'CARBONATED DRINK',divisi:'FOOD 2(MILK & BEVERAGE)',c2:12,nPlusFinal:999},'TTM').bounds.upper,null,'Inactive TTM row is not enabled implicitly');
const {loadFrontend}=require('./lib/load-frontend.cjs'),vm=require('node:vm');
const app=loadFrontend(fs.readFileSync('Index.html','utf8')),state=vm.runInContext('state',app);
const result=c.evaluateRuleV16_(rules,{kategori:'PALM COOKING OIL',divisi:'FOOD 1(SNACK & STAPLE NEED)',c2:12,nPlusFinal:145},'TTM');
const row=app.mapServerRecordToClientRow({recordId:'R',branch:'B',kdStore:'S',plu:'P',distributionType:'NASIONAL',nPlusFinal:145,nPlusCalculated:145,c2:12,status:result.status,ruleBoundsJson:JSON.stringify(result.bounds),staticFlagsJson:JSON.stringify(result.staticFlags)});
state.rows=[row];state.currentProjectId='CATEGORY_NAMES';const p=app.productReviewBoardV57_.buildSummary().byPlu.P;
assert.equal(p.upperRuleCount,1);assert.equal(p.upperMaximum,144);assert.equal(p.upperIndexes.length,1);
app.selectReviewProductV58_('P');app.setReviewProductVisibleV85_('P',true);
console.log('PASS: supplied 69 active rules / '+cases+' category forms; code precedence, exact names, division, inactive rule and server-to-review upper coverage.');
const wb=app.productReviewWorkbenchV58_;
for(const [code,pattern] of [['CATEGORY_NOT_SET',/Rule kategori terbaca: TIDAK DISETTING N\+/],['C2_MISSING',/C2 tidak tersedia\/valid/],['RULE_CONFLICT',/karena konflik rule/]]){
 row.ruleBounds={upper:null};row.staticFlags=[{code}];row.kategori='PALM COOKING OIL';row.divisi='FOOD 1(SNACK & STAPLE NEED)';
 app.productReviewBoardV57_.invalidate();assert.match(wb.renderHtml(wb.summary()),pattern);
}
row.staticFlags=[];app.productReviewBoardV57_.invalidate();assert.match(wb.renderHtml(wb.summary()),/Tidak ada rule batas atas untuk produk ini\./);
assert.doesNotMatch(wb.renderHtml(wb.summary()),/Calculate ulang diperlukan|Periksa master kategori/);
console.log('PASS: missing-bound UI distinguishes no-setting, missing C2, conflicts and unmatched category context.');
