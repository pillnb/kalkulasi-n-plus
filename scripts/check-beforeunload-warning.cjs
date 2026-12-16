const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('Index.html', 'utf8');
const listener = html.match(
  /window\.addEventListener\("beforeunload", function \(event\) \{[\s\S]*?\n  \}\);/
);
assert.ok(listener, 'The app must register a beforeunload guard');

function runGuard(state) {
  let handler;
  const context = {
    state,
    window: {
      addEventListener(name, callback) {
        assert.equal(name, 'beforeunload');
        handler = callback;
      }
    }
  };
  vm.runInNewContext(listener[0], context);
  let prevented = false;
  const event = {
    preventDefault() {
      prevented = true;
    },
    returnValue: undefined
  };
  handler(event);
  return { prevented, returnValue: event.returnValue };
}

assert.deepEqual(runGuard({ isDirty: false, saveInProgress: false }), {
  prevented: false,
  returnValue: undefined
}, 'A clean, idle app should allow refresh without a warning');
for (const state of [
  { isDirty: true, saveInProgress: false },
  { isDirty: false, saveInProgress: true },
  { isDirty: false, saveInProgress: false, reviewAcceptBusyV78: true }
]) {
  const result = runGuard(state);
  assert.equal(result.prevented, true, 'Unsaved or in-progress work must trigger the browser warning');
  assert.ok(result.returnValue, 'Set returnValue for browsers that require the legacy trigger');
}

console.log('PASS: Refresh warns for unsaved/in-progress work and is quiet when the app is clean.');
