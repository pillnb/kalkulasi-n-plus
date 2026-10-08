const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { performance } = require('node:perf_hooks');

const ROOT = process.cwd();
const CORE_PATH = path.join(ROOT, 'CalculationCore.js');
const FIXTURE_PATH = path.join(ROOT, 'scripts', 'fixtures', 'calculation-characterization-input.json');

if (!fs.existsSync(CORE_PATH)) {
  throw new Error('CalculationCore.js tidak ditemukan. Jalankan script dari root repository.');
}
if (!fs.existsSync(FIXTURE_PATH)) {
  throw new Error('Fixture characterization tidak ditemukan: ' + FIXTURE_PATH);
}

const fixture = JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8'));
const baseScenario = fixture.scenarios && fixture.scenarios[0];
if (!baseScenario) throw new Error('Fixture characterization tidak memiliki scenarios[0].');

const coreSource = fs.readFileSync(CORE_PATH, 'utf8');
const context = {
  console,
  JSON, Math, Number, String, Boolean, Array, Object, RegExp, Error, Date, Set, Map
};
vm.createContext(context);
vm.runInContext(coreSource, context, { filename:'CalculationCore.js' });

if (typeof context.calculateProjectCore !== 'function') {
  throw new Error('calculateProjectCore tidak tersedia dari CalculationCore.js.');
}

const FIXED_ISO = '2026-10-08T00:00:00.000Z';

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function parseArgs() {
  const args = process.argv.slice(2);
  const out = {
    requestedScales:[1000, 5000, 15000, 30000, 60000, 102372],
    repetitions:3,
    write:false
  };

  args.forEach(arg => {
    if (arg === '--write') out.write = true;
    else if (arg.startsWith('--scales=')) {
      out.requestedScales = arg.slice('--scales='.length)
        .split(',')
        .map(Number)
        .filter(Number.isFinite);
    } else if (arg.startsWith('--reps=')) {
      out.repetitions = Math.max(1, Number(arg.slice('--reps='.length)) || 1);
    }
  });
  return out;
}

function buildScenario(requestedCount) {
  // Real observed project shape: 38 PLU, 11 branches.
  const pluCount = 38;
  const branchCount = 11;
  const storeCount = Math.max(1, Math.ceil(requestedCount / pluCount));
  const actualRecords = storeCount * pluCount;

  const plus = Array.from({length:pluCount}, (_, i) => String(100001 + i));
  const branches = Array.from({length:branchCount}, (_, i) => `B${String(i + 1).padStart(2, '0')}`);

  // TARGET layout compatible with parseTargetV2_:
  // fixed cols 0..5, TAG block begins at col 6, TARGET OGM block follows.
  const mainHeader = ['NO','BUYER','PLU','DESCP','MEKANISME_PROMO','C2','TAG']
    .concat(Array(branchCount - 1).fill(''), ['TARGET OGM'])
    .concat(Array(branchCount - 1).fill(''), ['TOTAL']);
  const subHeader = Array(6).fill('').concat(branches, branches, ['']);
  const targetRows = [mainHeader, subHeader];

  const originalRuntime = clone(baseScenario.masterRuntime || {});
  const originalItems = Object.values(originalRuntime.itemMap || {});
  const itemTemplates = originalItems.length ? originalItems : [{
    kategori:'CAT A', subKategori:'SUB A', divisi:'DIV A', buyerHo:'BUYER A', prinsipal:'PRINCIPAL A'
  }];
  const noSettingTags = (((originalRuntime.ruleSet || {}).noSettingTags) || []).filter(Boolean);

  plus.forEach((plu, i) => {
    const item = itemTemplates[i % itemTemplates.length] || {};
    const tagValues = branches.map((_, branchIndex) =>
      noSettingTags.length && (i + branchIndex) % 31 === 0
        ? noSettingTags[(i + branchIndex) % noSettingTags.length]
        : ''
    );
    const ogmValues = branches.map((_, branchIndex) => 800 + ((i * 17 + branchIndex * 13) % 500));
    targetRows.push([
      i + 1,
      item.buyerHo || item.buyer || 'BUYER A',
      plu,
      `PRODUCT ${plu}`,
      'MEKANISME',
      12
    ].concat(tagValues, ogmValues, [ogmValues.reduce((a,b) => a + b, 0)]));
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
    const store = `S${String(storeIndex + 1).padStart(6, '0')}`;
    const row = [
      'SOURCE',
      storeIndex % 12 === 0 ? 'SUPERMARKET' : 'REGULER',
      'A',
      50 + (storeIndex % 500),
      30,
      '2026-01-01',
      branch,
      store,
      `STORE ${storeIndex + 1}`
    ];

    plus.forEach((plu, pluIndex) => {
      const asq = (storeIndex + pluIndex) % 20;
      const cont = ((storeIndex % 20) + 1) / 1000;
      const targetQty = 1000 + (pluIndex % 7) * 10;
      row.push(asq, cont, targetQty, '');
    });

    rawRows.push(row);
    tokoMap[`${branch}||${store}`] = {
      branch,
      store,
      namaStore:`STORE ${storeIndex + 1}`,
      statusAreaToko:storeIndex % 8 === 0 ? 'TITIP' : 'NASIONAL',
      rangeSales:'MASTER',
      branchName:`BRANCH ${branch}`
    };
  }

  const itemMap = {};
  plus.forEach((plu, i) => {
    const template = itemTemplates[i % itemTemplates.length] || {};
    itemMap[plu] = {
      plu,
      descp:`PRODUCT ${plu}`,
      kategori:template.kategori || 'CAT A',
      subKategori:template.subKategori || 'SUB A',
      divisi:template.divisi || 'DIV A',
      buyerHo:template.buyerHo || template.buyer || 'BUYER A',
      prinsipal:template.prinsipal || 'PRINCIPAL A'
    };
  });

  const masterRuntime = clone(originalRuntime);
  masterRuntime.branchMap = {};
  masterRuntime.tokoMap = tokoMap;
  masterRuntime.itemMap = itemMap;
  masterRuntime.fullSheetReads = 0;

  const promoOptions = masterRuntime.promoOptions || [];
  const preferredPromo = ['TTM','RPM','PHPIN','HAP','JSM'].find(x => promoOptions.includes(x))
    || promoOptions[0]
    || 'TTM';

  return {
    requestedCount,
    actualRecords,
    storeCount,
    pluCount,
    branchCount,
    targetRows,
    rawSources:[{fileName:`scale_${actualRecords}.xls`, rows2D:rawRows}],
    masterRuntime,
    project:{
      id:`scale_${actualRecords}`,
      promoType:preferredPromo,
      promoName:'SCALE BENCHMARK',
      periodStart:'2026-01-10',
      periodEnd:'2026-01-15'
    }
  };
}

function memoryMB() {
  const m = process.memoryUsage();
  return {
    heapUsedMB:Number((m.heapUsed / 1048576).toFixed(1)),
    heapTotalMB:Number((m.heapTotal / 1048576).toFixed(1)),
    rssMB:Number((m.rss / 1048576).toFixed(1))
  };
}

function runOnce(scenario) {
  if (global.gc) global.gc();
  const memoryBefore = memoryMB();

  const started = performance.now();
  const result = context.calculateProjectCore({
    targetRows:scenario.targetRows,
    rawSources:scenario.rawSources,
    masterRuntime:scenario.masterRuntime,
    project:scenario.project,
    clock:() => FIXED_ISO,
    nowMs:() => performance.now(),
    profileStages:true
  });
  const elapsedMs = performance.now() - started;

  const memoryAfterLiveResult = memoryMB();

  if (!result || result.success !== true) {
    throw new Error(`Calculation gagal untuk ${scenario.actualRecords} records.`);
  }
  if ((result.records || []).length !== scenario.actualRecords) {
    throw new Error(
      `Record mismatch: expected ${scenario.actualRecords}, got ${(result.records || []).length}`
    );
  }

  const nPlusFinalTotal = result.records.reduce(
    (sum, row) => sum + (Number(row.nPlusFinal) || 0), 0
  );

  return {
    elapsedMs,
    coreTotalMs:Number((result.stats && result.stats.coreTotalMs || elapsedMs)),
    stageTimings:Object.assign({}, result.stats && result.stats.stageTimings || {}),
    memoryBefore,
    memoryAfterLiveResult,
    nPlusFinalTotal
  };
}

function median(values) {
  const arr = values.slice().sort((a,b) => a - b);
  return arr[Math.floor(arr.length / 2)];
}

function medianStage(runs, name) {
  return median(runs.map(run => Number(run.stageTimings[name] || 0)));
}

const args = parseArgs();
const rows = [];

for (const requested of args.requestedScales) {
  const scenario = buildScenario(requested);

  // Warmup on a small copy only once per scale. Avoid doubling 100k work.
  if (scenario.actualRecords <= 15000) runOnce(scenario);

  const repetitions = scenario.actualRecords >= 60000
    ? Math.min(args.repetitions, 2)
    : args.repetitions;

  const runs = [];
  for (let i = 0; i < repetitions; i++) runs.push(runOnce(scenario));

  const elapsedMedian = median(runs.map(r => r.elapsedMs));
  const coreMedian = median(runs.map(r => r.coreTotalMs));
  const memoryPeakObserved = Math.max(...runs.map(r => r.memoryAfterLiveResult.heapUsedMB));
  const rssPeakObserved = Math.max(...runs.map(r => r.memoryAfterLiveResult.rssMB));

  const stageNames = Array.from(new Set(
    runs.flatMap(r => Object.keys(r.stageTimings))
  ));
  const stageMedians = {};
  stageNames.forEach(name => {
    stageMedians[name] = Number(medianStage(runs, name).toFixed(2));
  });

  const topStages = Object.entries(stageMedians)
    .sort((a,b) => b[1] - a[1])
    .slice(0, 12)
    .map(([stage, ms]) => ({stage, ms}));

  rows.push({
    requestedRecords:requested,
    actualRecords:scenario.actualRecords,
    stores:scenario.storeCount,
    plus:scenario.pluCount,
    branches:scenario.branchCount,
    repetitions,
    elapsedMedianMs:Number(elapsedMedian.toFixed(2)),
    coreMedianMs:Number(coreMedian.toFixed(2)),
    observedHeapWithLiveResultMB:memoryPeakObserved,
    observedRssWithLiveResultMB:rssPeakObserved,
    nPlusFinalTotal:runs[0].nPlusFinalTotal,
    topStages,
    stageMedians
  });

  // Help GC release the scenario before the next scale.
  if (global.gc) global.gc();
}

const report = {
  generatedAt:new Date().toISOString(),
  environment:`Node ${process.version}; ${global.gc ? 'GC exposed' : 'GC not exposed'}; synthetic project-shaped fixture`,
  note:'Observed memory is Node memory, not browser memory. Browser must be measured separately before cutover.',
  shape:'38 PLUs, 11 branches, store count scaled to requested records; 102,372 = 2,694 x 38 exactly.',
  results:rows
};

console.table(rows.map(r => ({
  records:r.actualRecords,
  stores:r.stores,
  medianMs:r.elapsedMedianMs,
  heapMB:r.observedHeapWithLiveResultMB,
  rssMB:r.observedRssWithLiveResultMB,
  top1:r.topStages[0] ? `${r.topStages[0].stage} ${r.topStages[0].ms}ms` : ''
})));

for (const row of rows) {
  console.log(`\n=== ${row.actualRecords.toLocaleString()} records ===`);
  console.table(row.topStages);
}

if (args.write) {
  const outPath = path.join(ROOT, 'docs', 'calculation-core-scale-benchmark.json');
  fs.mkdirSync(path.dirname(outPath), {recursive:true});
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n');
  console.log(`\nWritten: ${outPath}`);
}
