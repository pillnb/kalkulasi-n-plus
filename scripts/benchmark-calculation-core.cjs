const fs = require('node:fs');
const cp = require('node:child_process');
const vm = require('node:vm');
const { performance } = require('node:perf_hooks');

const FIXED_ISO = '2026-10-08T00:00:00.000Z';
const baseScenario = require('./fixtures/calculation-characterization-input.json').scenarios[0];

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function createContext(source) {
  const context = {
    console,
    Logger: { log() {} },
    Utilities: { sleep() {} },
    JSON, Math, Number, String, Boolean, Array, Object, RegExp, Error, Date
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  context.getDb_ = () => ({});
  context.resetCalculationResultTransferV48_ = () => {};
  context.setCalculationProgress_ = () => {};
  context.stageCalculationResultV48_ = (_projectId, response) => response;
  context.resolveProjectPromoTypeForRecalculation = () => ({ success:false, resolved:false });
  context.nowIso_ = () => FIXED_ISO;
  context.friendlyError_ = (_name, error) => { throw error; };
  return context;
}

const baselineSource = cp.execFileSync('git', ['show', '38ce81c:Code.js'], {
  encoding:'utf8', maxBuffer:8e6
});
const currentSource = fs.readFileSync('Code.js', 'utf8') + '\n' +
  fs.readFileSync('CalculationCore.js', 'utf8');
const baselineContext = createContext(baselineSource);
const coreContext = createContext(currentSource);

function scenarioForSize(count) {
  const pluCount = 10;
  const branchCount = 10;
  const storeCount = Math.ceil(count / pluCount);
  const plus = Array.from({ length:pluCount }, (_, index) => String(100001 + index));
  const branches = Array.from({ length:branchCount }, (_, index) => `B${String(index).padStart(2, '0')}`);
  const mainHeader = ['NO','BUYER','PLU','DESCP','MEKANISME_PROMO','C2','TAG']
    .concat(Array(branchCount - 1).fill(''), ['TARGET OGM'])
    .concat(Array(branchCount - 1).fill(''), ['TOTAL']);
  const subHeader = Array(6).fill('').concat(branches, branches, ['']);
  const targetRows = [mainHeader, subHeader];
  plus.forEach((plu, index) => {
    targetRows.push([
      index + 1, 'BUYER A', plu, `PRODUCT ${plu}`, 'MEKANISME', 1
    ].concat(Array(branchCount).fill(''), Array(branchCount).fill(800), [800 * branchCount]));
  });

  const rawHeader1 = [
    'RANGE SALES','JENIS','TYPE','SPD','HK','TANGGAL_BUKA',
    'KD BRANCH','KD STORE','NAMA STORE'
  ];
  const rawHeader2 = Array(9).fill('');
  plus.forEach(plu => {
    rawHeader1.push(`${plu} - PRODUCT ${plu}`, '', '', '');
    rawHeader2.push('ASQ', 'CONT % ASQ', 'TARGET QTY', 'CONT X TARGET QTY');
  });
  const rawRows = [rawHeader1, rawHeader2];
  const tokoMap = {};
  for (let storeIndex = 0; storeIndex < storeCount; storeIndex++) {
    const branch = branches[storeIndex % branchCount];
    const store = `S${String(storeIndex + 1).padStart(5, '0')}`;
    const row = [
      'SOURCE', storeIndex % 12 === 0 ? 'SUPERMARKET' : 'REGULER', 'A',
      50 + (storeIndex % 500), 30, '2026-01-01', branch, store, `STORE ${storeIndex + 1}`
    ];
    plus.forEach((plu, pluIndex) => {
      row.push((storeIndex + pluIndex) % 20, ((storeIndex % 20) + 1) / 1000,
        1000 + pluIndex * 10, '');
    });
    rawRows.push(row);
    tokoMap[`${branch}||${store}`] = {
      branch, store, namaStore:`STORE ${storeIndex + 1}`,
      statusAreaToko:storeIndex % 8 === 0 ? 'TITIP' : 'NASIONAL',
      rangeSales:'MASTER', branchName:`BRANCH ${branch}`
    };
  }
  const itemMap = {};
  plus.forEach(plu => {
    itemMap[plu] = {
      plu, descp:`PRODUCT ${plu}`, kategori:'CAT A', subKategori:'SUB A',
      divisi:'DIV A', buyerHo:'BUYER A', prinsipal:'PRINCIPAL A'
    };
  });
  const masterRuntime = clone(baseScenario.masterRuntime);
  masterRuntime.branchMap = {};
  masterRuntime.tokoMap = tokoMap;
  masterRuntime.itemMap = itemMap;
  masterRuntime.ruleSet = clone(baseScenario.masterRuntime.ruleSet);
  return {
    id:`benchmark_${count}`,
    project:{ id:`benchmark_${count}`, promoType:'TTM', promoName:'BENCHMARK', periodStart:'2026-01-10', periodEnd:'2026-01-15' },
    targetRows,
    rawSources:[{ fileName:`benchmark_${count}.xls`, rows2D:rawRows }],
    masterRuntime
  };
}

function payloadFor(scenario) {
  return {
    projectId:`benchmark_${scenario.rawSources[0].rows2D.length - 2}`,
    targetRows2D:scenario.targetRows,
    rawFilesPayload:scenario.rawSources,
    jenisPromo:scenario.project.promoType,
    promoType:scenario.project.promoType,
    promoName:scenario.project.promoName,
    promoStartDate:scenario.project.periodStart,
    periodStart:scenario.project.periodStart,
    promoEndDate:scenario.project.periodEnd,
    periodEnd:scenario.project.periodEnd
  };
}

function runBaseline(count) {
  const scenario = scenarioForSize(count);
  baselineContext.loadCalculationMasterContextV50_ = () => scenario.masterRuntime;
  return baselineContext.runProjectCalculation(payloadFor(scenario));
}

function runCore(count) {
  const scenario = scenarioForSize(count);
  return coreContext.calculateProjectCore({
    targetRows:scenario.targetRows,
    rawSources:scenario.rawSources,
    masterRuntime:scenario.masterRuntime,
    project:scenario.project,
    clock:() => FIXED_ISO,
    nowMs:() => performance.now()
  });
}

function measure(fn, count, repetitions) {
  const times = [];
  let result;
  for (let index = 0; index < repetitions; index++) {
    const started = performance.now();
    result = fn(count);
    times.push(performance.now() - started);
  }
  times.sort((a, b) => a - b);
  return { medianMs:times[Math.floor(times.length / 2)], result };
}

// Warm both V8 paths before recording medians.
runBaseline(1000);
runCore(1000);

const results = [1000, 5000, 15000].map(records => {
  const before = measure(runBaseline, records, 3);
  const after = measure(runCore, records, 3);
  if (!before.result.success || !after.result.success ||
      before.result.records.length !== records || after.result.records.length !== records) {
    throw new Error(`Unexpected calculation result at ${records} records: baseline=${before.result.records && before.result.records.length}, core=${after.result.records && after.result.records.length}`);
  }
  const baselineTotal = before.result.records.reduce((sum, row) => sum + Number(row.nPlusFinal || 0), 0);
  const coreTotal = after.result.records.reduce((sum, row) => sum + Number(row.nPlusFinal || 0), 0);
  if (baselineTotal !== coreTotal) throw new Error(`N+ total mismatch at ${records} records`);
  return {
    records,
    baselineServerWrapperMedianMs:Number(before.medianMs.toFixed(2)),
    pureCoreMedianMs:Number(after.medianMs.toFixed(2)),
    deltaPct:Number(((after.medianMs / before.medianMs - 1) * 100).toFixed(2)),
    nPlusFinalTotal:coreTotal
  };
});

const report = {
  generatedAt:'2026-10-08',
  baselineCommit:'38ce81c',
  environment:`Node ${process.version}; median of 3 warm runs; synthetic in-memory input; excludes Apps Script, network, Spreadsheet and transport latency`,
  interpretation:'Extraction parity benchmark. This phase changes ownership and reuse boundaries, not the calculation algorithm.',
  results
};
if (process.argv.includes('--write')) {
  fs.writeFileSync('docs/calculation-core-benchmark.json', JSON.stringify(report, null, 2) + '\n');
}
console.table(results);
