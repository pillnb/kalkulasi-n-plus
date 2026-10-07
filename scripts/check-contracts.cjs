const fs = require('node:fs');
const cp = require('node:child_process');
const assert = require('node:assert/strict');
const espree = require('espree');
const { before, after } = require('./check-refactor.cjs');

const original = cp.execFileSync('git', ['show', 'b8871bf:Code.js'], { encoding: 'utf8', maxBuffer: 4e6 });
const current = fs.readFileSync('Code.js', 'utf8');
function parse(source) {
  return espree.parse(source, { ecmaVersion: 'latest', range: true }).body;
}
const oldNodes = parse(original), newNodes = parse(current);
const changed = new Set(['writeAuditRow_', 'appendAuditEntriesBulkV7_',
  'readSndFeedbackSnapshot_', 'recomputeProjectSummary_',
  'buildFinalizationDiagnosticsV12_', 'computeFinalizationChecklistV2_', 'canFinalizeProject_',
  'latestSndBatchByAreaV35_', 'computeSndRollup_', 'computeSndOverallStatusV17_', 'getSndFeedbackSummary',
  'finalizeProject', 'runProjectCalculation']);
const functions = new Map(newNodes.filter(n => n.type === 'FunctionDeclaration').map(n => [n.id.name, n]));
const normalize = text => text.replace(/\r\n/g, '\n');
let unchanged = 0, endpoints = 0;
for (const node of oldNodes.filter(n => n.type === 'FunctionDeclaration')) {
  const next = functions.get(node.id.name);
  assert.ok(next, 'Lost backend function: ' + node.id.name);
  if (!node.id.name.endsWith('_')) {
    assert.deepEqual(next.params.map(p => p.name), node.params.map(p => p.name));
    endpoints++;
  }
  if (!changed.has(node.id.name)) {
    assert.equal(normalize(current.slice(...next.range)), normalize(original.slice(...node.range)), node.id.name);
    unchanged++;
  }
}
const constants = (nodes, source) => nodes.filter(n => n.type !== 'FunctionDeclaration').map(n => normalize(source.slice(...n.range)));
assert.deepEqual(constants(newNodes, current), constants(oldNodes, original), 'Backend constants/schema/initialization changed');

const explicit = new Set(['buildFilters', 'updateAllViews', 'applyFilters', 'mapRowToServerRecord', 'mapServerRecordToClientRow',
  'setProcessing',
  'saveAdjustment', 'markCurrentFinal', 'applyBulkPreviewV15_', 'applyProductCapV16_',
  'confirmProductNoAdjustmentV16_', 'saveAllProductAdjustmentsV29_',
  'confirmAllProductReviewedV29_', 'confirmAllRemainingProjectV38_',
  'renderFinalizationView', 'finalizeProjectNow', 'downloadExcel', 'processCalculations']);
const numericNames = /\b(nV4_|v15N_|numV16_|v17Num|num28|num29)\b/g;
let frontend = 0;
for (const name of Object.keys(before)) {
  if (typeof before[name] !== 'function' || explicit.has(name)) continue;
  assert.equal(normalize(after[name].toString()), normalize(before[name].toString()).replace(numericNames, 'numberOrZero'), name);
  frontend++;
}
console.log(`${endpoints} server signatures preserved; ${unchanged} backend bodies and ${frontend} active frontend bodies unchanged (apart from tested numeric helper names).`);
