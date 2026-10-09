const characterization = require('../fixtures/calculation-characterization-input.json');

const BASE_RUNTIME = characterization.scenarios[0].masterRuntime;
const PROMO = 'TTM';

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function categoryRule(index, multiplier) {
  const cfg = {
    type:'MULTIPLIER', multiplier,
    raw:`${multiplier} KALI DARI C2`
  };
  return {
    ruleId:`SCALE_CATEGORY_${index}_${multiplier}`,
    sourceRow:index + 2,
    buyer:'ALL', kodeKategori:'', kategori:`CAT ${index}`, divisi:'ALL',
    byJenisPromo:{ [PROMO]:cfg }
  };
}

function ruleSet() {
  const normalizedCategoryRules = [];
  const adjustCategoryRules = [];
  [0, 3].forEach(index => {
    const multiplier = index % 3 === 0 ? 0.5 : index % 3 === 1 ? 1 : 2;
    normalizedCategoryRules.push(categoryRule(index, multiplier));
    adjustCategoryRules.push(categoryRule(index, index === 3 ? 3 : multiplier));
  });
  const buyerConfirmationRules = [7].map(index => ({
    ruleId:`SCALE_BUYER_${index}`, sourceRow:index + 2,
    buyer:`BUYER ${index}`, kategori:'ALL', divisi:'ALL',
    byJenisPromo:{ [PROMO]:{ type:'BUYER_CONFIRMATION', raw:'KONFIRMASI BUYER' } }
  }));
  return {
    categoryRules:normalizedCategoryRules,
    normalizedCategoryRules,
    adjustCategoryRules,
    buyerConfirmationRules,
    noSettingTags:['NOSET'],
    byJenisPromoLower:{},
    conflicts:[],
    adjustRuleParseError:''
  };
}

function buildScaleFixture(options) {
  const storeCount = options.stores;
  const pluCount = options.plus;
  const branchCount = options.branches || 11;
  if (storeCount * pluCount !== options.records) {
    throw new Error(`Scale must be exact: ${storeCount} stores x ${pluCount} PLUs != ${options.records}`);
  }

  const plus = Array.from({ length:pluCount }, (_, index) => String(200001 + index));
  const branches = Array.from({ length:branchCount }, (_, index) => `B${String(index + 1).padStart(2, '0')}`);
  const mainHeader = ['NO','BUYER','PLU','DESCP','MEKANISME_PROMO','C2','TAG']
    .concat(Array(branchCount - 1).fill(''), ['TARGET OGM'])
    .concat(Array(branchCount - 1).fill(''), ['TOTAL']);
  const subHeader = Array(6).fill('').concat(branches, branches, ['']);
  const targetRows = [mainHeader, subHeader];

  plus.forEach((plu, pluIndex) => {
    const tags = branches.map((_branch, branchIndex) =>
      (pluIndex + branchIndex) % 37 === 0 ? 'NOSET' : '');
    const ogm = branches.map((_branch, branchIndex) =>
      (pluIndex + branchIndex) % 19 === 0 ? '' : 700 + pluIndex * 9 + branchIndex * 3);
    const numericTotal = ogm.reduce((sum, value) => sum + (value === '' ? 0 : value), 0);
    targetRows.push([
      pluIndex + 1, `BUYER ${pluIndex % 10}`, plu, `PRODUCT ${plu}`,
      'MEKANISME', pluIndex === 0 ? '' : (pluIndex % 9 === 0 ? 4 + (pluIndex % 8) : 1)
    ].concat(tags, ogm, [numericTotal]));
  });

  const header1 = [
    'RANGE SALES','JENIS','TYPE','SPD','HK','TANGGAL_BUKA',
    'KD BRANCH','KD STORE','NAMA STORE'
  ];
  const header2 = Array(9).fill('');
  plus.forEach(plu => {
    header1.push(`${plu} - PRODUCT ${plu}`, '', '', '');
    header2.push('ASQ', 'CONT % ASQ', 'TARGET QTY', 'CONT X TARGET QTY');
  });

  const rowsByBranch = Object.fromEntries(branches.map(branch => [branch, [header1.slice(), header2.slice()]]));
  const tokoMap = {};
  for (let storeIndex = 0; storeIndex < storeCount; storeIndex++) {
    const branch = branches[storeIndex % branchCount];
    const store = `S${String(storeIndex + 1).padStart(5, '0')}`;
    const spd = storeIndex % 101 === 0 ? '' : 25 + ((storeIndex * 17) % 900);
    const row = [
      'SOURCE', storeIndex % 13 === 0 ? 'SUPERMARKET' : 'REGULER',
      storeIndex % 3 === 0 ? 'A' : 'B', spd, 30, '2025-01-01',
      branch, store, `STORE ${storeIndex + 1}`
    ];
    plus.forEach((_plu, pluIndex) => {
      const zeroHistory = (storeIndex + pluIndex) % 29 === 0;
      const asq = zeroHistory ? 0 : (storeIndex * 3 + pluIndex * 5) % 40;
      const cont = zeroHistory ? 0 : ((storeIndex + pluIndex) % 35 + 1) / 1000;
      row.push(asq, cont, 900 + pluIndex * 11, '');
    });
    rowsByBranch[branch].push(row);
    tokoMap[`${branch}||${store}`] = {
      branch, store, namaStore:`STORE ${storeIndex + 1}`,
      statusAreaToko:storeIndex % 7 === 0 ? 'TITIP' : 'NASIONAL',
      rangeSales:'MASTER', branchName:`BRANCH ${branch}`
    };
  }

  const itemMap = {};
  plus.forEach((plu, index) => {
    itemMap[plu] = {
      plu, descp:`PRODUCT ${plu}`, kategori:`CAT ${index % 8}`,
      subKategori:`SUB ${index % 4}`, divisi:`DIV ${index % 3}`,
      buyerHo:`BUYER ${index % 10}`, prinsipal:`PRINCIPAL ${index % 6}`
    };
  });

  const runtime = clone(BASE_RUNTIME);
  runtime.branchMap = {};
  runtime.tokoMap = tokoMap;
  runtime.itemMap = itemMap;
  runtime.ruleSet = ruleSet();
  runtime.fullSheetReads = 9;

  return {
    targetRows,
    rawSources:branches.map(branch => ({ fileName:`RAW_${branch}.xls`, rows2D:rowsByBranch[branch] })),
    masterRuntime:runtime,
    project:{
      id:`scale_${options.records}`, promoType:PROMO, promoName:'SCALE BENCHMARK',
      periodStart:'2026-01-10', periodEnd:'2026-01-15'
    },
    fixtureMeta:{
      records:options.records, stores:storeCount, plus:pluCount,
      branches:branchCount, branchPluGroups:branchCount * pluCount
    }
  };
}

module.exports = { buildScaleFixture };
