const fs = require('node:fs');
const path = require('node:path');
const {
  ROOT,
  loadEngineContext,
  runCurrentScenario
} = require('./lib/calculation-characterization-harness.cjs');

const PROMOS = ['TTM', 'RPM', 'HAP', 'PHPIN', 'JSM'];

function periodLookup() {
  const lookup = { _conflicts: [] };
  PROMOS.forEach(promo => {
    const rules = {};
    ['NASIONAL', 'TITIP'].forEach(area => {
      ['ALL', 'HIGH', 'MIDDLE', 'LOW', 'UNCLASSIFIED'].forEach(range => {
        rules[`${area}||${range}`] = {
          ruleId:`PERIOD_${promo}_${area}_${range}`,
          parsed:true,
          startOffsetDays:area === 'TITIP' ? -3 : -7,
          endOffsetDays:area === 'TITIP' ? 3 : 7,
          raw:`${area} ${range}`,
          ruleVersion:'RULESET_V1'
        };
      });
    });
    lookup[promo] = {
      _meta:{ promoType:promo, promoMinDays:1, promoMaxDays:30, promoRaw:'1 SAMPAI DENGAN 30 HARI' },
      _rules:rules,
      _conflicts:[]
    };
  });
  return lookup;
}

function emptyRuleSet() {
  return {
    categoryRules:[],
    normalizedCategoryRules:[],
    adjustCategoryRules:[],
    buyerConfirmationRules:[],
    noSettingTags:[],
    byJenisPromoLower:{},
    conflicts:[],
    adjustRuleParseError:''
  };
}

function targetRows(options) {
  const target = options.targetOgm;
  return [
    ['NO','BUYER','PLU','DESCP','MEKANISME_PROMO','C2','TAG','TARGET OGM','TOTAL'],
    ['','','','','','','T01','T01',''],
    [1,options.buyer || 'BUYER A',options.plu,options.product || `PRODUCT ${options.plu}`,
      'MEKANISME',options.c2 === undefined ? 1 : options.c2,options.tag || '',target,
      target === undefined || target === null ? '' : target]
  ];
}

function rawGrid(plu, stores, branch = 'B01') {
  const h1 = [
    'RANGE SALES','JENIS','TYPE','SPD','HK','TANGGAL_BUKA','KD BRANCH','KD STORE','NAMA STORE',
    `${plu} - PRODUCT ${plu}`,'','',''
  ];
  const h2 = ['','','','','','','','','','ASQ','CONT % ASQ','TARGET QTY','CONT X TARGET QTY'];
  const rows = stores.map((store, index) => [
    store.sourceRange || 'SOURCE',store.jenis || 'REGULER',store.type || 'A',
    store.spd === null || store.spd === undefined ? '' : store.spd,
    store.hk === undefined ? 30 : store.hk,'2026-01-01',branch,store.code || `S${index + 1}`,
    store.name || `STORE ${index + 1}`,
    store.asq === undefined ? 5 : store.asq,
    store.cont === undefined ? 0.05 : store.cont,
    store.target === undefined ? 100 : store.target,
    ''
  ]);
  return [h1, h2].concat(rows);
}

function categoryRule(promo, cfg) {
  const byJenisPromo = {};
  byJenisPromo[promo] = cfg;
  return {
    ruleId:`CATEGORY_${promo}_${cfg.type}`,
    sourceRow:2,
    buyer:'BUYER A',
    kodeKategori:'',
    kategori:'CAT A',
    divisi:'DIV A',
    byJenisPromo
  };
}

function buyerRule(promo) {
  const byJenisPromo = {};
  byJenisPromo[promo] = { type:'BUYER_CONFIRMATION', raw:'KONFIRMASI BUYER' };
  return {
    ruleId:`BUYER_${promo}`,
    sourceRow:2,
    buyer:'BUYER A',
    kategori:'ALL',
    divisi:'ALL',
    byJenisPromo
  };
}

let nextPlu = 100001;
function scenario(config) {
  const plu = config.plu || String(nextPlu++);
  const stores = config.stores || [{ code:'S1', spd:100, target:100, asq:5, cont:0.05 }];
  const tokoMap = {};
  if (!config.missingStore) {
    stores.forEach((store, index) => {
      const code = store.code || `S${index + 1}`;
      tokoMap[`B01||${code}`] = {
        branch:'B01', store:code, namaStore:store.name || `STORE ${index + 1}`,
        statusAreaToko:config.area || 'NASIONAL', rangeSales:'MASTER', branchName:'BRANCH ONE'
      };
    });
  }
  const itemMap = config.missingProduct ? {} : {
    [plu]:{
      plu,
      descp:`PRODUCT ${plu}`,
      kategori:'CAT A',
      subKategori:'SUB A',
      divisi:'DIV A',
      buyerHo:'BUYER A',
      prinsipal:'PRINCIPAL A'
    }
  };
  const rules = config.ruleSet || emptyRuleSet();
  return {
    id:config.id,
    coverage:config.coverage,
    project:{
      id:config.id,
      promoType:config.promo || 'TTM',
      promoName:`PROMO ${config.id}`,
      periodStart:'2026-01-10',
      periodEnd:'2026-01-15'
    },
    targetRows:targetRows({
      plu,
      targetOgm:config.targetOgm === undefined ? 80 : config.targetOgm,
      c2:config.c2 === undefined ? 1 : config.c2,
      tag:config.tag || ''
    }),
    rawSources:[{ fileName:`${config.id}.xls`, rows2D:rawGrid(plu, stores) }],
    masterRuntime:{
      branchMap:{ B01:'T01' },
      tokoMap,
      itemMap,
      ruleSet:rules,
      periodeLookup:periodLookup(),
      promoOptions:PROMOS.slice(),
      fullSheetReads:9
    }
  };
}

const scenarios = [];
scenarios.push(scenario({
  id:'normal_repeated_target_numeric_ogm_nasional',
  coverage:['normal calculation','identical repeated Target Qty','numeric Target OGM','NASIONAL'],
  stores:[
    {code:'S1',spd:100,target:100,asq:8,cont:0.08},
    {code:'S2',spd:80,target:100,asq:5,cont:0.05},
    {code:'S3',spd:60,target:100,asq:2,cont:0.02}
  ],
  targetOgm:80
}));
scenarios.push(scenario({
  id:'blank_target_qty',
  coverage:['blank Target Qty'],
  stores:[{code:'S1',spd:100,target:'',asq:4,cont:0.04}]
}));
scenarios.push(scenario({
  id:'inconsistent_target_qty',
  coverage:['inconsistent repeated Target Qty'],
  stores:[
    {code:'S1',spd:100,target:100,asq:5,cont:0.05},
    {code:'S2',spd:90,target:200,asq:4,cont:0.04}
  ]
}));
scenarios.push(scenario({
  id:'blank_target_ogm',
  coverage:['blank Target OGM'],
  targetOgm:'',
  stores:[{code:'S1',spd:100,target:100,asq:5,cont:0.05}]
}));
scenarios.push(scenario({
  id:'zero_target_ogm',
  coverage:['zero Target OGM'],
  targetOgm:0,
  stores:[{code:'S1',spd:100,target:100,asq:5,cont:0.05}]
}));
scenarios.push(scenario({
  id:'range_sales_boundaries_missing_spd',
  coverage:['Range Sales HIGH boundary','Range Sales MIDDLE boundary','Range Sales LOW boundary','missing SPD'],
  stores:[
    {code:'S1',spd:100},{code:'S2',spd:90},{code:'S3',spd:80},
    {code:'S4',spd:70},{code:'S5',spd:60},{code:'S6',spd:null}
  ]
}));
scenarios.push(scenario({
  id:'titip_classification',
  coverage:['TITIP'],
  area:'TITIP',
  stores:[{code:'S1',spd:100,target:100,asq:5,cont:0.05}]
}));

PROMOS.forEach(promo => {
  scenarios.push(scenario({
    id:`lower_rule_${promo.toLowerCase()}`,
    coverage:[`promo ${promo}`,'lower rule'],
    promo,
    stores:[{code:'S1',spd:100,target:100,asq:0,cont:0}]
  }));
});

{
  const rules = emptyRuleSet();
  const rule = categoryRule('TTM', {type:'MULTIPLIER', multiplier:0.5, raw:'0.5 KALI DARI C2'});
  rules.categoryRules = [rule]; rules.normalizedCategoryRules = [rule];
  scenarios.push(scenario({id:'upper_warning',coverage:['upper warning'],ruleSet:rules,c2:1}));
}
{
  const rules = emptyRuleSet();
  const rule = categoryRule('TTM', {type:'NOT_SET', raw:'TIDAK DISETTING N+'});
  rules.categoryRules = [rule]; rules.normalizedCategoryRules = [rule];
  scenarios.push(scenario({id:'category_rule',coverage:['category rule'],ruleSet:rules}));
}
{
  const rules = emptyRuleSet();
  rules.buyerConfirmationRules = [buyerRule('TTM')];
  scenarios.push(scenario({id:'buyer_warning',coverage:['buyer warning'],ruleSet:rules}));
}
{
  const rules = emptyRuleSet(); rules.noSettingTags = ['NOSET'];
  scenarios.push(scenario({id:'tag_rule',coverage:['tag rule'],ruleSet:rules,tag:'NOSET'}));
}
{
  const rules = emptyRuleSet();
  const normalized = categoryRule('TTM', {type:'MULTIPLIER', multiplier:1, raw:'1 KALI DARI C2'});
  const legacy = categoryRule('TTM', {type:'MULTIPLIER', multiplier:2, raw:'2 KALI DARI C2'});
  rules.categoryRules = [normalized]; rules.normalizedCategoryRules = [normalized]; rules.adjustCategoryRules = [legacy];
  scenarios.push(scenario({id:'rule_conflict',coverage:['rule conflict'],ruleSet:rules}));
}
scenarios.push(scenario({id:'missing_product_master',coverage:['missing product master'],missingProduct:true}));
scenarios.push(scenario({id:'missing_store_master',coverage:['missing store master'],missingStore:true}));

const fixtureDir = path.join(ROOT, 'scripts', 'fixtures');
fs.mkdirSync(fixtureDir, { recursive:true });
const inputPath = path.join(fixtureDir, 'calculation-characterization-input.json');
const expectedPath = path.join(fixtureDir, 'calculation-characterization-expected.json');
fs.writeFileSync(inputPath, JSON.stringify({version:1,scenarios}, null, 2) + '\n');

// Expected results must come from the audited pre-extraction implementation.
const context = loadEngineContext('38ce81c');
const expected = scenarios.map(item => ({
  id:item.id,
  coverage:item.coverage,
  result:runCurrentScenario(context, item)
}));
fs.writeFileSync(expectedPath, JSON.stringify({version:1,capturedFrom:'runProjectCalculation@38ce81c',scenarios:expected}, null, 2) + '\n');
console.log(`Captured ${scenarios.length} characterization scenarios.`);
