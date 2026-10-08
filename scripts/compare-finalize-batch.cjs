const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
require('./check-refactor.cjs');

const context = vm.createContext({ console, Logger: { log() {} } });
vm.runInContext(fs.readFileSync('Code.js', 'utf8'), context);
vm.runInContext(fs.readFileSync('CalculationCore.js', 'utf8'), context);
context.nowIso_ = (() => { let i = 0; return () => 'AUDIT-' + (++i); })();
const map = Object.fromEntries(context.RECORD_HEADERS.map((header, index) => [header, index]));
const rows = [];
const expected = [];
for (let i = 0; i < 15000; i++) {
  const record = {
    recordId: 'R' + i, nPlusCalculated: i % 7,
    nPlusAdjusted: i % 3 === 0 ? '' : i % 11,
    nPlusAfterSND: i % 5 === 0 ? 0 : (i % 5 === 1 ? '' : i % 13),
    nPlusFinal: i % 17, status: i % 2 ? 'ADJUSTED' : 'NEED_REVIEW'
  };
  const values = context.recordObjectToRowArray_(record);
  values.push('UNKNOWN-' + i); // Unknown columns must not be rewritten.
  rows.push({ rowNum: i + 2, values, id: record.recordId });
  let value = record.nPlusAfterSND === '' || record.nPlusAfterSND === undefined
    ? (record.nPlusAdjusted === '' || record.nPlusAdjusted === undefined ? record.nPlusCalculated : record.nPlusAdjusted)
    : record.nPlusAfterSND;
  expected.push(context.roundNPlusV2_(value));
}
const writes = [];
const sheet = { getRange: (...range) => ({ setValues: values => writes.push({ range, values }) }) };
let audit;
context.appendAuditEntriesBulkV7_ = (ss, projectId, entries, user, now) => { audit = { projectId, entries, user, now }; return entries.length; };
const count = context.finalizeRecordRowsBatchV44_({}, sheet, { map, rows }, 'P', 'USER', 'NOW');
assert.equal(count, rows.length);
assert.equal(writes.length, 4);
assert.deepEqual(writes.map(x => x.range), [
  [2, map.NPlusFinal + 1, rows.length, 1], [2, map.Status + 1, rows.length, 1],
  [2, map.UpdatedAt + 1, rows.length, 1], [2, map.UpdatedBy + 1, rows.length, 1]
]);
assert.deepEqual(Array.from(writes[0].values, x => x[0]), expected);
assert.ok(writes[1].values.every(x => x[0] === 'FINALIZED'));
assert.ok(writes[2].values.every(x => x[0] === 'NOW'));
assert.ok(writes[3].values.every(x => x[0] === 'USER'));
assert.equal(audit.entries.length, rows.length);
for (let i = 0; i < rows.length; i++) {
  assert.equal(audit.entries[i].recordId, 'R' + i);
  assert.equal(audit.entries[i].newValue, expected[i]);
  assert.equal(audit.entries[i].newStatus, 'FINALIZED');
  assert.equal(rows[i].values.at(-1), 'UNKNOWN-' + i);
}
console.log(`Finalization fixture: ${rows.length * 5} per-row writes -> 5 batch writes for ${rows.length} records.`);
