const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const worker = path.join(__dirname, 'benchmark-calculation-core-scale-worker.cjs');
const scales = [
  { records:1000, stores:100, plus:10 },
  { records:5000, stores:500, plus:10 },
  { records:15000, stores:1500, plus:10 },
  { records:30000, stores:1500, plus:20 },
  { records:60000, stores:2000, plus:30 },
  { records:102372, stores:2694, plus:38 },
  { records:150000, stores:3750, plus:40, optional:true }
];

const selected = process.argv.includes('--skip-150k')
  ? scales.filter(scale => !scale.optional)
  : scales;
const results = [];

for (const scale of selected) {
  process.stderr.write(`Benchmarking ${scale.records.toLocaleString('en-US')} records...\n`);
  const run = cp.spawnSync(process.execPath, [
    '--expose-gc', worker,
    `--records=${scale.records}`,
    `--stores=${scale.stores}`,
    `--plus=${scale.plus}`,
    '--branches=11',
    '--runs=3'
  ], {
    cwd:ROOT,
    encoding:'utf8',
    maxBuffer:4e6,
    timeout:15 * 60 * 1000,
    windowsHide:true
  });
  let parsed;
  try {
    parsed = JSON.parse(run.stdout || '{}');
  } catch (error) {
    parsed = { success:false, error:`Invalid worker output: ${error.message}`, stdout:run.stdout };
  }
  if (run.error) parsed = { success:false, error:run.error.stack || String(run.error) };
  if (run.status !== 0 && parsed.success !== false) {
    parsed = { success:false, error:run.stderr || `Worker exited ${run.status}` };
  }
  parsed.optional = !!scale.optional;
  results.push(parsed);
}

const firstSuccess = results.find(result => result.success);
results.forEach(result => {
  if (!result.success) return;
  result.msPerThousandRecords = Number((result.medianMs / result.fixture.records * 1000).toFixed(2));
  result.relativeTo1k = firstSuccess
    ? Number((result.medianMs / firstSuccess.medianMs).toFixed(2)) : null;
});

const report = {
  generatedAt:'2026-10-09',
  environment:`Node ${process.version}; isolated child process per scale; one warm run plus median of three measured runs; --expose-gc`,
  fixture:'Multi-branch synthetic project with NASIONAL/TITIP, project-wide SPD ranking, numeric and missing targets/C2, normalized and legacy category rules, buyer warnings, tag rules, lower rules, periods, anomalies and full record materialization.',
  results
};

const outputPath = path.join(ROOT, 'docs', 'calculation-core-scale-benchmark.json');
fs.writeFileSync(outputPath, JSON.stringify(report, null, 2) + '\n');
console.table(results.map(result => result.success ? {
  records:result.fixture.records,
  stores:result.fixture.stores,
  plus:result.fixture.plus,
  medianMs:result.medianMs,
  msPer1k:result.msPerThousandRecords,
  heapPeakMB:Number((result.profile.memory.calculationPeakHeapDeltaBytes / 1048576).toFixed(1)),
  finalHeapMB:Number((result.profile.memory.finalTotalHeapDeltaBytes / 1048576).toFixed(1)),
  resultJsonMB:Number((result.profile.memory.resultJsonBytes / 1048576).toFixed(1))
} : {
  records:result.fixture && result.fixture.records,
  error:String(result.error || 'unknown').split('\n')[0]
}));
if (results.some(result => !result.success && !result.optional)) process.exitCode = 1;
