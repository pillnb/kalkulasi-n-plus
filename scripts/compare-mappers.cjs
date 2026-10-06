const assert = require('node:assert/strict');
const { before, after } = require('./check-refactor.cjs');
const values = [undefined, null, '', 0, '0', 12, '12', 'bad', '-', '  ', -2];
function plain(value) { return JSON.parse(JSON.stringify(value)); }
let cases = 0;
for (const value of values) {
  for (const status of ['NORMAL', 'ADJUSTED', 'NEED_REVIEW', 'FINALIZED']) {
    for (const reviewStatus of ['', 'PENDING', 'CONFIRMED', 'RESOLVED']) {
      const record = {
        recordId: 'R1', branch: 'SCZ1', kdStore: 'S1', plu: '123',
        status, reviewStatus, targetOgm: value, c2: value,
        nPlusCalculated: value, nPlusFinal: value, nPlusAdjusted: value,
        nPlusAfterReview: value, nPlusAfterSND: value, preSndNPlusFinal: value,
        rangeSalesRank: value, rangeSalesMethod: value,
        staticFlagsJson: '[{"code":"C2_MISSING","label":"C2 missing"}]',
        ruleBoundsJson: '{"upper":24}', sourceTargetQty: value,
        calculationWindowStart: '2026-01-01', calculationWindowEnd: '2026-01-07'
      };
      const expected = before.mapServerRecordToClientRow(record);
      const actual = after.mapServerRecordToClientRow(record);
      assert.deepEqual(plain(actual), plain(expected));
      assert.deepEqual(plain(after.mapRowToServerRecord(actual)), plain(before.mapRowToServerRecord(expected)));
      cases++;
    }
  }
}
console.log(`${cases} mapper round trips match the baseline.`);
