const assert = require('node:assert/strict');
const { after } = require('./check-refactor.cjs');

let nextId = 0, timers = new Map(), cleared = [], applied = 0;
after.setTimeout = (fn, delay) => { const id = ++nextId; timers.set(id, { fn, delay }); return id; };
after.clearTimeout = id => { cleared.push(id); timers.delete(id); };
after.applyFilters = () => { applied++; };

after.scheduleReviewSearchV44_();
after.scheduleReviewSearchV44_();
after.scheduleReviewSearchV44_();
assert.deepEqual(cleared, [1, 2]);
assert.equal(timers.size, 1);
const pending = Array.from(timers.values())[0];
assert.equal(pending.delay, 250);
assert.equal(applied, 0);
pending.fn();
assert.equal(applied, 1);

after.applyFilters();
assert.equal(applied, 2);
console.log('Review text search coalesces three keystrokes into one 250 ms filter; immediate filters remain immediate.');
