const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const cp = require('node:child_process');
const { performance } = require('node:perf_hooks');
const { buildScaleFixture } = require('./lib/calculation-scale-fixture.cjs');

const ROOT = path.resolve(__dirname, '..');
const FIXED_ISO = '2026-10-09T00:00:00.000Z';

function argument(name, fallback) {
  const prefix = `--${name}=`;
  const match = process.argv.find(value => value.startsWith(prefix));
  return match ? Number(match.slice(prefix.length)) : fallback;
}

function stringArgument(name, fallback) {
  const prefix = `--${name}=`;
  const match = process.argv.find(value => value.startsWith(prefix));
  return match ? match.slice(prefix.length) : fallback;
}

const config = {
  records:argument('records', 1000),
  stores:argument('stores', 100),
  plus:argument('plus', 10),
  branches:argument('branches', 11),
  runs:argument('runs', 3),
  coreRef:stringArgument('core-ref', '')
};

function gc() {
  if (typeof global.gc === 'function') global.gc();
}

function heapUsed() {
  return process.memoryUsage().heapUsed;
}

function loadCore() {
  const context = {
    console:{ log() {}, warn() {}, error() {} },
    JSON, Math, Number, String, Boolean, Array, Object, RegExp, Error, Date, Set,
    isFinite, isNaN, parseFloat, parseInt
  };
  vm.createContext(context);
  const source = config.coreRef
    ? cp.execFileSync('git', ['show', `${config.coreRef}:CalculationCore.js`], { encoding:'utf8', maxBuffer:8e6 })
    : fs.readFileSync(path.join(ROOT, 'CalculationCore.js'), 'utf8');
  vm.runInContext(source, context, {
    filename:'CalculationCore.js'
  });
  if (typeof context.calculateProjectCore !== 'function') throw new Error('calculateProjectCore is unavailable');
  return context;
}

const context = loadCore();

function coreInput(fixture, profileStages) {
  return {
    targetRows:fixture.targetRows,
    rawSources:fixture.rawSources,
    masterRuntime:fixture.masterRuntime,
    project:fixture.project,
    clock:() => FIXED_ISO,
    nowMs:() => performance.now(),
    profileStages:profileStages === true
  };
}

function dispose(holder) {
  holder.result = null;
  holder.fixture = null;
  gc();
}

function timedRun() {
  const holder = { fixture:buildScaleFixture(config), result:null };
  const started = performance.now();
  holder.result = context.calculateProjectCore(coreInput(holder.fixture, false));
  const elapsedMs = performance.now() - started;
  if (!holder.result.success || holder.result.records.length !== config.records) {
    throw new Error(`Expected ${config.records} records, received ${holder.result.records && holder.result.records.length}`);
  }
  const total = holder.result.records.reduce((sum, row) => sum + Number(row.nPlusFinal || 0), 0);
  dispose(holder);
  return { elapsedMs, nPlusFinalTotal:total };
}

function profileRun() {
  gc();
  const baselineHeap = heapUsed();
  let fixture = buildScaleFixture(config);
  gc();
  const inputHeap = heapUsed();
  const inputJsonStarted = performance.now();
  let inputJson = JSON.stringify({
    targetRows:fixture.targetRows,
    rawSources:fixture.rawSources,
    masterRuntime:fixture.masterRuntime,
    project:fixture.project
  });
  const inputJsonBytes = Buffer.byteLength(inputJson);
  const inputSerializationMs = performance.now() - inputJsonStarted;
  inputJson = null;
  gc();

  let peakHeap = heapUsed();
  function observeHeap() {
    peakHeap = Math.max(peakHeap, heapUsed());
  }

  const started = performance.now();
  let result = context.calculateProjectCore(coreInput(fixture, true), observeHeap);
  const elapsedMs = performance.now() - started;
  observeHeap();
  gc();
  const finalHeap = heapUsed();
  const calculationPeakHeap = peakHeap;

  const serializationStarted = performance.now();
  let serialized = JSON.stringify(result);
  const resultJsonBytes = Buffer.byteLength(serialized);
  const serializationMs = performance.now() - serializationStarted;
  observeHeap();
  const serializationPeakHeap = peakHeap;
  serialized = null;

  const stageTimings = result.stats && result.stats.stageTimings || {};
  const warnings = result.warnings.length;
  const validationErrors = result.validation.filter(item => item.level === 'error').length;
  const statusCounts = {};
  result.records.forEach(record => {
    statusCounts[record.status] = (statusCounts[record.status] || 0) + 1;
  });
  const summaryFingerprint = crypto.createHash('sha256').update(JSON.stringify({
    records:result.records.length,
    partials:result.partials.length,
    summary:result.summary,
    warnings,
    validation:result.validation,
    statusCounts,
    nPlusFinalTotal:result.records.reduce((sum, row) => sum + Number(row.nPlusFinal || 0), 0)
  })).digest('hex');

  result = null;
  fixture = null;
  gc();

  return {
    elapsedMs,
    stageTimings,
    memory:{
      inputHeapBytes:Math.max(0, inputHeap - baselineHeap),
      calculationPeakHeapDeltaBytes:Math.max(0, calculationPeakHeap - inputHeap),
      serializationPeakHeapDeltaBytes:Math.max(0, serializationPeakHeap - inputHeap),
      finalResultHeapBytes:Math.max(0, finalHeap - inputHeap),
      finalTotalHeapDeltaBytes:Math.max(0, finalHeap - baselineHeap),
      inputJsonBytes,
      resultJsonBytes,
      maxRssBytes:process.resourceUsage().maxRSS * 1024
    },
    serialization:{ inputSerializationMs, resultSerializationMs:serializationMs },
    warnings,
    validationErrors,
    statusCounts,
    summaryFingerprint
  };
}

function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

try {
  // One unrecorded warm run, then the requested measured runs.
  timedRun();
  const measured = [];
  let nPlusFinalTotal = null;
  for (let index = 0; index < config.runs; index++) {
    const run = timedRun();
    measured.push(run.elapsedMs);
    nPlusFinalTotal = run.nPlusFinalTotal;
  }
  const profile = profileRun();
  process.stdout.write(JSON.stringify({
    success:true,
    coreRef:config.coreRef || 'WORKTREE',
    fixture:{ records:config.records, stores:config.stores, plus:config.plus, branches:config.branches },
    runsMs:measured.map(value => Number(value.toFixed(2))),
    medianMs:Number(median(measured).toFixed(2)),
    nPlusFinalTotal,
    profile
  }));
} catch (error) {
  process.stdout.write(JSON.stringify({
    success:false,
    fixture:config,
    error:error && error.stack ? error.stack : String(error)
  }));
  process.exitCode = 1;
}
