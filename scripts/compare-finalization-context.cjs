const fs = require('node:fs');
const cp = require('node:child_process');
const vm = require('node:vm');
const assert = require('node:assert/strict');
require('./check-refactor.cjs');

const beforeSource = cp.execFileSync('git', ['show', '30e9627:Code.js'], { encoding: 'utf8', maxBuffer: 4e6 });
const afterSource = fs.readFileSync('Code.js', 'utf8') + '\n' +
  fs.readFileSync('CalculationCore.js', 'utf8');

function run(source) {
  const ctx = vm.createContext({ console, Logger: { log() {} } });
  vm.runInContext(source, ctx);
  const counters = { project: 0, records: 0, snd: 0 };
  const project = { sndStatus: 'PROCESSED', consolidationStatus: 'COMPLETED', resumeStatus: 'READY' };
  const record = {
    recordId: 'R1', branch: 'B', kdStore: 'S', plu: '1', status: 'NORMAL', reviewStatus: '',
    nPlusCalculated: 5, nPlusFinal: 5, adjustment: '', distributionType: 'NASIONAL', targetOgm: '',
    sourceTargetQty: 10, sourceAsq: 1, staticFlagsJson: '[]', productMasterFound: 'YES',
    calculationWindowPromo: 'P', calculationWindowStart: '2026-01-01', calculationWindowEnd: '2026-01-02'
  };
  const info = { map: { NPlusCalculated: 0 }, rows: [{ rowNum: 2, values: [5], record }] };
  const recordSheet = {};
  const ss = { getSheetByName: () => ({}) };

  ctx.findProjectRow_ = () => { counters.project++; return { data: project }; };
  ctx.ensureRecordSchema_ = () => recordSheet;
  ctx.rowObjByRecordHeaderV2_ = () => { counters.records++; return info; };
  ctx.recordRowToObject_ = (_map, values) => values === info.rows[0].values ? record : record;
  ctx.readCalculationMetaV50_ = () => ({ byBranchPlu: {} });
  ctx.getProjectRecordsV2_ = () => { counters.records++; return { rows: [record] }; };
  ctx.readSndFeedbackSnapshot_ = () => ({ headerMap: {}, values: [] });
  ctx.computeSndRollup_ = () => { counters.snd++; return { total:1, pending:0, matched:0, unmatched:0, duplicate:0, conflict:0, processed:1, byArea:{} }; };

  const gate = ctx.canFinalizeProject_(ss, 'P');
  const plain = JSON.parse(JSON.stringify({ ok:gate.ok, reasons:gate.reasons, checklist:gate.checklist, summary:gate.summary, diagnostics:gate.diagnostics }));
  return { plain, counters };
}

const before = run(beforeSource);
const after = run(afterSource);
assert.deepEqual(after.plain, before.plain);
assert.deepEqual(before.counters, { project: 5, records: 3, snd: 3 });
assert.deepEqual(after.counters, { project: 1, records: 1, snd: 1 });
console.log('Finalization context preserves gate output; project reads 5 -> 1, record snapshots 3 -> 1, SND rollups 3 -> 1.');
