const fs = require('node:fs');
const cp = require('node:child_process');
const vm = require('node:vm');
const assert = require('node:assert/strict');
require('./check-refactor.cjs');

const beforeSource = cp.execFileSync('git', ['show', 'c993989:Code.js'], { encoding: 'utf8', maxBuffer: 4e6 });
const afterSource = fs.readFileSync('Code.js', 'utf8') + '\n' +
  fs.readFileSync('CalculationCore.js', 'utf8');

function fixture(source) {
  const ctx = vm.createContext({ console, Logger: { log() {} } });
  vm.runInContext(source, ctx);
  const headers = Array.from(ctx.SND_FEEDBACK_HEADERS);
  const records = [
    { ProjectID: 'P', FeedbackArea: 'TITIP', UploadBatchID: 'old', MatchStatus: 'CONFLICT' },
    { ProjectID: 'P', FeedbackArea: 'TITIP', UploadBatchID: 'new', MatchStatus: 'PROCESSED' },
    { ProjectID: 'P', FeedbackArea: 'NASIONAL', UploadBatchID: 'nas', MatchStatus: 'MATCHED' }
  ];
  const values = records.map(record => headers.map(header => record[header] || ''));
  let calls = 0;
  const sheet = {
    getLastRow() { calls++; return values.length + 1; },
    getLastColumn() { calls++; return headers.length; },
    getRange(row) {
      calls++;
      return { getValues() { calls++; return row === 1 ? [headers] : values; } };
    }
  };
  const ss = { getSheetByName: () => sheet };
  const snapshot = ctx.readSndFeedbackSnapshot_(sheet);
  const rollup = JSON.parse(JSON.stringify(ctx.computeSndRollup_(ss, 'P', snapshot)));
  return { calls, rollup };
}

function summaryFixture(source) {
  const ctx = vm.createContext({ console, Logger: { log() {} } });
  vm.runInContext(source, ctx);
  const headers = Array.from(ctx.SND_FEEDBACK_HEADERS);
  const feedback = { ProjectID: 'P', FeedbackArea: 'TITIP', UploadBatchID: 'latest', MatchStatus: 'PROCESSED' };
  const values = [headers.map(header => feedback[header] || '')];
  let sheetCalls = 0, projectReads = 0;
  const sndSheet = {
    getLastRow() { sheetCalls++; return 2; },
    getLastColumn() { sheetCalls++; return headers.length; },
    getRange(row) {
      sheetCalls++;
      return { getValues() { sheetCalls++; return row === 1 ? [headers] : values; } };
    }
  };
  const ss = { getSheetByName: name => name === ctx.SHEET_SND_FEEDBACK ? sndSheet : null };
  const project = { sndStatus: 'PROCESSED', consolidationStatus: 'COMPLETED', resumeStatus: 'READY', resumeGeneratedAt: '', exportGeneratedAt: '' };
  ctx.findProjectRow_ = () => { projectReads++; return { data: project }; };
  ctx.ensureRecordSchema_ = () => ({});
  ctx.rowObjByRecordHeaderV2_ = () => ({ map: { NPlusCalculated: 0 }, rows: [{ values: [5] }] });
  ctx.readCalculationMetaV50_ = () => ({ byBranchPlu: {} });
  ctx.recordRowToObject_ = () => ({ branch: 'B', kdStore: 'S', plu: '1', status: 'NORMAL', reviewStatus: '',
    nPlusCalculated: 5, nPlusFinal: 5, adjustment: '', distributionType: 'NASIONAL', targetOgm: '',
    sourceTargetQty: 10, sourceAsq: 1, staticFlagsJson: '[]', productMasterFound: 'YES',
    calculationWindowPromo: 'P', calculationWindowStart: '2026-01-01', calculationWindowEnd: '2026-01-02' });
  const summary = JSON.parse(JSON.stringify(ctx.recomputeProjectSummary_(ss, 'P')));
  return { summary, sheetCalls, projectReads };
}

const before = fixture(beforeSource);
const after = fixture(afterSource);
assert.deepEqual(after.rollup, before.rollup);
assert.equal(before.calls, 10);
assert.equal(after.calls, 6);
const beforeSummary = summaryFixture(beforeSource);
const afterSummary = summaryFixture(afterSource);
assert.deepEqual(afterSummary.summary, beforeSummary.summary);
assert.equal(beforeSummary.projectReads, 2);
assert.equal(afterSummary.projectReads, 1);
assert.ok(afterSummary.sheetCalls < beforeSummary.sheetCalls);
console.log(`Operation-local SND snapshot preserves rollup and project-summary output; snapshot calls ${before.calls} -> ${after.calls}, project row reads ${beforeSummary.projectReads} -> ${afterSummary.projectReads}.`);
