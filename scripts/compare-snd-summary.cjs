const fs = require('node:fs');
const cp = require('node:child_process');
const vm = require('node:vm');
const assert = require('node:assert/strict');
require('./check-refactor.cjs');
const baseline = cp.execFileSync('git', ['show', '38ce81c:Code.js'], { encoding: 'utf8', maxBuffer: 4e6 });
const current = fs.readFileSync('Code.js', 'utf8') + '\n' +
  fs.readFileSync('CalculationCore.js', 'utf8');
function environment(source, records, sndStatus, requiredAreas) {
  const ctx = vm.createContext({ console, Logger: { log() {} } });
  vm.runInContext(source, ctx);
  // Reordered columns and an unknown column exercise real header lookup.
  const headers = ['Unknown'].concat(Array.from(ctx.SND_FEEDBACK_HEADERS).reverse());
  const values = records.map(r => headers.map(h => r[h] === undefined ? '' : r[h]));
  let reads = 0;
  const sheet = {
    getLastRow: () => values.length + 1, getLastColumn: () => headers.length,
    getRange: row => ({ getValues: () => {
      if (row === 1) return [headers];
      reads++;
      return values;
    } })
  };
  const ss = { getSheetByName: () => sheet };
  ctx.getDb_ = () => ss;
  ctx.ensureSndFeedbackSchema_ = () => sheet;
  ctx.findProjectRow_ = () => ({ data: { sndStatus } });
  ctx.sndAreaRequiredV17_ = () => requiredAreas;
  return { ctx, reads: () => reads, ss };
}
function plain(value) { return JSON.parse(JSON.stringify(value)); }
const variants = [[]];
for (const status of ['PENDING', 'MATCHED', 'UNMATCHED', 'DUPLICATE', 'CONFLICT', 'PROCESSED', 'unknown']) {
  variants.push([
    { ProjectID: 'P', FeedbackArea: 'TITIP', UploadBatchID: 'old', MatchStatus: 'CONFLICT' },
    { ProjectID: 'P', FeedbackArea: 'TITIP', UploadBatchID: 'new', MatchStatus: status, MatchNote: 'Diagnostic' },
    { ProjectID: 'P', FeedbackArea: 'NASIONAL', UploadBatchID: 'nas', MatchStatus: 'PROCESSED' },
    { ProjectID: 'P', FeedbackArea: '', UploadBatchID: '', MatchStatus: 'PROCESSED' },
    { ProjectID: 'Other', FeedbackArea: 'TITIP', UploadBatchID: 'other', MatchStatus: 'UNMATCHED' }
  ]);
}
let cases = 0, oldReads = 0, newReads = 0;
for (const records of variants) {
  for (const status of ['', 'NOT_REQUIRED', 'PROCESSED']) {
    for (const requiredAreas of [{ NASIONAL: false, TITIP: false }, { NASIONAL: true, TITIP: false }, { NASIONAL: true, TITIP: true }]) {
      const before = environment(baseline, records, status, requiredAreas);
      const after = environment(current, records, status, requiredAreas);
      const expected = plain(before.ctx.getSndFeedbackSummary('P'));
      const actual = plain(after.ctx.getSndFeedbackSummary('P'));
      assert.equal(actual.success, true);
      assert.deepEqual(actual, expected);
      assert.equal(after.reads(), records.length ? 1 : 0);
      oldReads += before.reads(); newReads += after.reads();
      // Non-summary callers retain independent reads and return contracts.
      assert.deepEqual(plain(after.ctx.computeSndRollup_(after.ss, 'P')), plain(before.ctx.computeSndRollup_(before.ss, 'P')));
      cases++;
    }
  }
}
console.log(`${cases} SND summary comparisons passed; feedback data reads ${oldReads} -> ${newReads}.`);
