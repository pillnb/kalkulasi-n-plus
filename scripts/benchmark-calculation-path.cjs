const fs = require('node:fs');
const vm = require('node:vm');
const { performance } = require('node:perf_hooks');
const espree = require('espree');

function functions(source, names) {
  const ast = espree.parse(source, { ecmaVersion: 'latest', range: true });
  const found = new Map();
  (function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'FunctionDeclaration' && node.id && names.has(node.id.name)) {
      found.set(node.id.name, source.slice(...node.range));
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object' && value.type) visit(value);
    }
  })(ast);
  return [...names].map(name => found.get(name)).join('\n');
}

function variableArrayLength(source, name) {
  const context = {};
  const match = source.match(new RegExp(`var ${name} = (\\[[\\s\\S]*?\\n\\]);`));
  if (!match) throw new Error(`Missing ${name}`);
  vm.createContext(context);
  vm.runInContext(`this.value=${match[1]}`, context);
  return context.value.length;
}

const backend = fs.readFileSync('Code.js', 'utf8') + '\n' +
  fs.readFileSync('CalculationCore.js', 'utf8');
const MINIMAL_RECORD_FIELDS = [
  'recordId', 'branch', 'kdStore', 'namaStore', 'plu', 'product', 'rangeSales',
  'nPlusCalculated', 'nPlusFinal', 'nPlusAdjusted', 'originalNPlusFinal',
  'preSndNPlusFinal', 'adjustment', 'status', 'anomaly', 'isWhAllocation',
  'adjustmentReason', 'formulaVersion', 'ruleVersion', 'updatedAt', 'updatedBy',
  'distributionType', 'nPlusAfterReview', 'nPlusAfterSND', 'reviewStatus',
  'sndAction', 'sndMatchStatus', 'ruleBoundsJson', 'staticFlagsJson',
  'ruleMatched', 'ruleExplanation', 'classificationSource', 'buyer', 'kategori',
  'subKategori', 'divisi', 'prinsipal', 'tag', 'targetBranch', 'masterAreaToko',
  'calculationWindowStart', 'calculationWindowEnd', 'calculationWindowPromo',
  'periodRuleKey', 'productMasterFound', 'rangeSalesRank', 'rangeSalesMethod'
];
const context = {};
vm.createContext(context);
vm.runInContext(functions(backend, new Set([
  'normV2_', 'roundNPlusV2_', 'medianV2_', 'calcBranchPluV2_',
  'buildRangeSales402020V17_', 'compactCalculationResponseV49_'
])), context);

function sourceRecords(count) {
  const pluCount = 10;
  const storeCount = Math.ceil(count / pluCount);
  const rows = [];
  for (let storeIndex = 0; storeIndex < storeCount && rows.length < count; storeIndex++) {
    const branch = `B${String(storeIndex % 10).padStart(2, '0')}`;
    const store = `S${String(storeIndex).padStart(5, '0')}`;
    for (let pluIndex = 0; pluIndex < pluCount && rows.length < count; pluIndex++) {
      rows.push({
        branch, store, plu:`P${String(pluIndex).padStart(3, '0')}`,
        spd:50 + (storeIndex % 500), asq:(storeIndex + pluIndex) % 20,
        contAsqPct:((storeIndex % 20) + 1) / 1000,
        targetQty:1000 + pluIndex * 10, jenis:storeIndex % 12 === 0 ? 'SUPERMARKET' : 'REGULER'
      });
    }
  }
  return rows;
}

function calculationBenchmark(count) {
  const input = sourceRecords(count);
  const masterStarted = performance.now();
  const storesByCode = new Map();
  const itemsByPlu = new Map();
  const periodsByKey = new Map();
  for (let storeIndex = 0; storeIndex < Math.ceil(count / 10); storeIndex++) {
    const branch = `B${String(storeIndex % 10).padStart(2, '0')}`;
    const store = `S${String(storeIndex).padStart(5, '0')}`;
    storesByCode.set(`${branch}||${store}`, { branch, store, area:storeIndex % 8 ? 'NASIONAL' : 'TITIP' });
  }
  for (let pluIndex = 0; pluIndex < 10; pluIndex++) {
    const plu = `P${String(pluIndex).padStart(3, '0')}`;
    itemsByPlu.set(plu, { plu, buyer:'BUYER', kategori:'CATEGORY', divisi:'DIVISION' });
    periodsByKey.set(`PROMO||NASIONAL||HIGH`, { startOffset:-7, endOffset:7 });
  }
  const masterPreparationMs = performance.now() - masterStarted;

  const validationStarted = performance.now();
  let validationErrors = 0;
  input.forEach(record => {
    if (!storesByCode.has(`${record.branch}||${record.store}`)) validationErrors++;
    if (!itemsByPlu.has(record.plu)) validationErrors++;
    if (!periodsByKey.has('PROMO||NASIONAL||HIGH')) validationErrors++;
  });
  if (validationErrors) throw new Error(`Synthetic validation produced ${validationErrors} errors`);
  const validationMs = performance.now() - validationStarted;

  const calculationStarted = performance.now();
  context.buildRangeSales402020V17_(input);
  const groups = {};
  input.forEach(record => {
    const key = `${record.branch}||${record.plu}`;
    (groups[key] ||= []).push(record);
  });
  const stats = {};
  Object.keys(groups).forEach(key => {
    const result = context.calcBranchPluV2_(groups[key]);
    stats[key] = result.branchStats;
  });
  const calculationMs = performance.now() - calculationStarted;

  const responseRecords = input.map((record, index) => ({
    recordId:`${record.branch}_${record.store}_${record.plu}`, branch:record.branch,
    kdStore:record.store, namaStore:`TOKO ${record.store}`, plu:record.plu,
    product:`PRODUCT ${record.plu}`, rangeSales:'HIGH', jenis:record.jenis, type:'A',
    spd:record.spd, hk:30, tanggalBuka:'2020-01-01', asq:record.asq,
    contAsqPct:record.contAsqPct, targetQtyCabang:record.targetQty,
    targetQtyToko:record.targetQty, nPlusContrib:record.nPlusByContrib,
    matrixNPlus:record.matrixNPlus, deviasiPct:0.05, gap:5, c2:2,
    nPlusCalculated:record.nPlusFinal, nPlusFinal:record.nPlusFinal,
    adjustment:0, status:index % 20 ? 'NORMAL' : 'NEED REVIEW', anomaly:'',
    isWhAllocation:'NO', adjustmentReason:'', distributionType:index % 8 ? 'NASIONAL' : 'TITIP',
    nPlusAfterReview:record.nPlusFinal, nPlusAfterSND:'', reviewStatus:index % 20 ? 'NOT_REVIEWED' : 'PENDING',
    sndAction:'', sndMatchStatus:'', ruleBoundsJson:'{}', staticFlagsJson:'[]',
    ruleMatched:'', ruleExplanation:'', targetOgm:800, buyer:'BUYER', kategori:'CATEGORY',
    divisi:'DIVISION', targetBranch:record.branch, rangeSalesRank:index + 1,
    rangeSalesMethod:'SPD_40_40_20'
  }));
  const response = { success:true, records:responseRecords, branchStatsByGroup:stats, warnings:[], validationResults:[] };
  const serializeStarted = performance.now();
  const originalChars = JSON.stringify(response).length;
  const compact = context.compactCalculationResponseV49_(response);
  const compactChars = JSON.stringify(compact).length;
  const serializationMs = performance.now() - serializeStarted;
  const resultRequests = compactChars <= 4_000_000 ? 1 : Math.ceil(compactChars / 2_000_000);
  const groupCount = Object.keys(groups).length;

  const saveStarted = performance.now();
  const minimalRows = responseRecords.map(record => MINIMAL_RECORD_FIELDS.map(field => {
    const value = record[field];
    return value === undefined || value === null ? '' : value;
  }));
  const compactMetadata = Object.keys(groups).map(key => {
    const record = groups[key][0];
    return ['PROJECT', record.branch, record.branch, record.plu, `PRODUCT ${record.plu}`, record.targetQty, 800, 2, '2026-10-08T00:00:00.000Z'];
  });
  JSON.stringify({ minimalRows, compactMetadata });
  const savePayloadPreparationMs = performance.now() - saveStarted;

  return {
    records:count, stores:Math.ceil(count / 10), branchPluGroups:groupCount,
    masterPreparationMs:Number(masterPreparationMs.toFixed(2)),
    validationMs:Number(validationMs.toFixed(2)),
    calculationMs:Number(calculationMs.toFixed(2)),
    serializationMs:Number(serializationMs.toFixed(2)),
    savePayloadPreparationMs:Number(savePayloadPreparationMs.toFixed(2)),
    saveSpreadsheetMs:null,
    originalResponseChars:originalChars, compactResponseChars:compactChars,
    responseReductionPct:Number(((1 - compactChars / originalChars) * 100).toFixed(2)),
    resultRequests,
    oldPersistedCells:count * variableArrayLength(backend, 'RECORD_FIELD_KEYS'),
    newPersistedCells:count * MINIMAL_RECORD_FIELDS.length + groupCount * 9
  };
}

// Warm up V8 before recording comparable values.
calculationBenchmark(1000);
const results = [1000, 5000, 15000].map(calculationBenchmark);
const report = {
  generatedAt:'2026-10-08',
  environment:`Node ${process.version} synthetic CPU/serialization benchmark; excludes Google network and Sheets latency`,
  results
};
if (process.argv.includes('--write')) {
  fs.writeFileSync('docs/calculation-performance-benchmark.json', JSON.stringify(report, null, 2) + '\n');
}
console.table(results);
