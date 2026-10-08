const fs = require('node:fs');
const cp = require('node:child_process');
const vm = require('node:vm');
const assert = require('node:assert/strict');
require('./check-refactor.cjs');
const original = cp.execFileSync('git', ['show', 'b8871bf:Code.js'], { encoding: 'utf8', maxBuffer: 4e6 });
function prepare(source) {
  const context = vm.createContext({ console });
  vm.runInContext(source, context);
  context.writes = [];
  context.nowIso_ = () => 'NOW';
  context.ensureAuditSchema_ = () => ({
    getLastRow: () => 4,
    getRange: (...range) => ({ setValues: rows => context.writes.push({ range, rows }) })
  });
  // Distinct versions detect accidental merging of the two default policies.
  context.FORMULA_VERSION = 'SINGLE'; context.RULE_VERSION = 'SINGLE_RULE';
  context.FORMULA_VERSION_V2 = 'BULK'; context.RULE_VERSION_V2 = 'BULK_RULE';
  return context;
}
const current = fs.readFileSync('Code.js', 'utf8') + '\n' +
  fs.readFileSync('CalculationCore.js', 'utf8');
const before = prepare(original), after = prepare(current);
const values = [undefined, null, '', 0, false, '0', -2, 'value'];
let cases = 0;
for (const value of values) {
  for (const adjustment of values) {
    const entry = {};
    for (const key of ['timestamp', 'projectId', 'recordId', 'user', 'field', 'oldValue', 'newValue', 'delta', 'action', 'reason', 'formulaVersion', 'ruleVersion', 'previousStatus', 'newStatus']) entry[key] = value;
    entry.adjustment = adjustment;
    for (const context of [before, after]) {
      context.writes = [];
      context.writeAuditRow_({}, entry);
      assert.equal(context.appendAuditEntriesBulkV7_({}, 'P', [null, entry, false, entry], 'USER', 'BULK_NOW'), 2);
      assert.equal(context.appendAuditEntriesBulkV7_({}, 'P', [], 'USER', 'BULK_NOW'), 0);
    }
    assert.deepEqual(JSON.parse(JSON.stringify(after.writes)), JSON.parse(JSON.stringify(before.writes)));
    cases++;
  }
}
console.log(`${cases} audit single/bulk serialization comparisons passed.`);
