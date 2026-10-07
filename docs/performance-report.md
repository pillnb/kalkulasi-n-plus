# Kalkulasi N Plus performance optimization

Baseline: `2d7c024`. All work was local. No `clasp push`, deployment, remote
Apps Script change, data migration, or schema change was performed.

## Bottlenecks found

| Hotspot | Baseline cost | Result |
| --- | --- | --- |
| Finalize record commit | `4N` record writes plus `N` audit writes under ScriptLock | Four record-column writes plus one audit write |
| Review Matrix | Every store row rendered; Split rendered two full tables | More than 150 stores use a 120-row window per table |
| Matrix derived data | Repeated product and business-summary scans | One render-local grouping/context preparation |
| Review text search | Full filter/render on every keystroke | 250 ms debounce; selects/actions remain immediate |
| Review mutations | Full `updateAllViews()` after local review changes | Overview, History, Review, and action state only |
| Finalization status | Project 5 times, records 3 times, SND rollup 3 times | One request-local project/record/SND context |
| Project summary SND state | Repeated project and feedback metadata/range reads | One project row and one operation-local SND snapshot |
| Finalize / Final Output feedback | Long calls could be started more than once | Busy button, duplicate guard, and restored idle state |

The ranked baseline and protected paths are recorded in
`docs/performance-audit.md`.

## Implemented changes

### Spreadsheet I/O

- Finalization builds all record values and audit rows in memory, then writes
  four record columns and the audit block in five calls. The 15,000-record
  fixture reduces 75,000 per-row writes to 5 batch writes. Values, timestamps,
  audit fields, header lookup, and the server gate remain unchanged.
- Project summary reuses its first project lookup. Its SND rollup receives one
  operation-local snapshot. The measured snapshot path reduces sheet
  metadata/range method calls from 10 to 6, and project-row reads from 2 to 1.
- Finalization status uses one operation-local context. Differential fixtures
  show project reads `5 -> 1`, record snapshots `3 -> 1`, and SND rollups
  `3 -> 1`, with identical checklist, reasons, summary, and diagnostics.
- Finalize reuses the gate's record snapshot for the atomic write. It still
  rereads records after the write to calculate the final persisted summary.
  That reread is required for correctness.

No global or persistent cache was added. Each snapshot lives for one server
operation.

### Frontend rendering and filtering

- Large Review Matrix tables now render 120 store rows plus at most two spacer
  rows. Spacer height represents the complete sorted/filtered dataset, so no
  record cap was introduced. Compare, Before, and After all use the complete
  store set. Split mode uses one 120-row window in each synchronized panel.
- The large-data fixture contains 15,000 records, 1,500 stores, and 10 PLUs.
  Every store is reachable across the generated windows. Initial Matrix DOM
  rows fall from 1,500 to 120 per table. The same 120-row bound applies at
  5,000 and 15,000-record scales whenever the result exceeds 150 stores;
  smaller results keep the original exact HTML path.
- Product groups, store maps, and branch-scoped summary rows are prepared in
  linear passes once per render context. Eighteen baseline HTML comparisons
  confirm unchanged small-table output.
- Review search uses a 250 ms debounce. Three rapid keystrokes produce one
  filter/render; dropdowns, Clear, Apply, and direct `applyFilters()` calls are
  immediate.
- Review-only mutations no longer rebuild Calculation, Validation,
  Consolidation, SND, Resume, and Finalization views. They refresh Overview,
  History, the active Review result, and Review action state. Full refreshes
  remain for project load, calculation, SND reload, and finalization.

### ScriptLock and writes

The Finalize lock still encloses its server gate and atomic commit. Its write
work falls from a linear number of Spreadsheet calls to five batch writes,
which materially shortens lock occupancy without weakening concurrency checks.
SND Match and Process retain their existing precomputation outside the lock,
short `tryLock` commit, concurrency rereads, and column-specific batch writes.
Consolidation output generation remains outside ScriptLock.

Moving Finalization, Save, or Resume validation outside their locks without a
versioned compare-and-swap would create a stale-validation race, so those lock
boundaries were retained.

### Loading and perceived performance

Finalize and Final Output now disable their initiating button, expose
`aria-busy`, show concise activity text, and reject duplicate execution.
Calculation progress, Save busy state, project-open loading, and SND busy state
already existed and were retained. No fake progress percentages were added.

## Deferred and lazy operations

The active V7 Save path already commits the normalized snapshot first and
starts CALC workbook synchronization asynchronously. ALL/NAS/TITIP outputs are
generated by explicit Consolidation, and Resume is generated by its explicit
checkpoint. Those boundaries were preserved.

Automatic CALC synchronization after Save and post-SND consolidation refresh
were not removed. The application has no durable output-dirty field or explicit
CALC-sheet refresh endpoint; removing those calls would leave spreadsheet
outputs stale with no guaranteed regeneration path. Adding a job system or new
schema solely for this was disproportionate.

## Risks intentionally left unchanged

- The legacy `saveProjectSnapshot` and `saveProjectRecordsBatch` endpoints are
  not called by the current frontend, but remain public compatibility paths.
  Replacing their transaction model without a live caller and concurrency test
  would be high risk.
- Resume generation remains within its workflow lock because its output and
  checkpoint must describe the same record snapshot.
- SND Process lock-time rereads and idempotency checks remain intact.
- Matrix virtualization uses measured row height after first render and a
  conservative initial estimate. Browser smoke testing should cover unusually
  tall custom content, horizontal scroll, and Split synchronization.
- No production Apps Script timing was available locally. Reported gains are
  deterministic service-call, DOM-row, and refresh-count reductions.

## Source line counts

Counts use `text.split('\n').length` at baseline and after implementation.
Test and documentation files are excluded.

| File | Before | After | Change |
| --- | ---: | ---: | ---: |
| Code.js | 7,582 | 7,631 | +49 |
| Index.html | 17,574 | 17,712 | +138 |
| Application source | 25,156 | 25,343 | +187 |

The added lines are bounded windowing, request-local contexts, busy-state
guards, and their integration. No framework or runtime dependency was added.

## Validation

Run `node scripts/run-refactor-checks.cjs`.

- Code.js and all 12 inline scripts pass `node --check`.
- HTML and CSS outside script tags remain byte-identical to the conservative
  refactor baseline.
- All 49 public backend signatures remain present.
- `git diff --check` passes.
- Existing differential suites still cover numeric behavior, mapping,
  filtering, view ordering, SND summaries, and audit serialization.
- New suites cover 15,000-record Finalization batching, 15,000-record Matrix
  access/window bounds, render-context HTML equivalence, SND snapshot I/O,
  Finalization context equivalence, search debounce, targeted refreshes, and
  duplicate-action guards.

## Performance commits

```text
86034a0 perf: guard long finalization and export actions
90548d3 perf: reuse finalization operation context
30e9627 perf: reuse SND snapshot in project summaries
c993989 perf: window large review matrices
73f483b perf: precompute review matrix render context
a8841a5 perf: target review mutation refreshes
74aeb5f perf: debounce review text search
24da05b perf: batch finalization record and audit writes
c13ec1f docs: baseline performance hotspots and optimization plan
```

## Manual smoke test before deployment

- Create, save, reopen, and reopen a historical project; verify dirty/saved
  state, audit history, source snapshot, and CALC sheet synchronization.
- Calculate and recalculate 1,000, 5,000, and 15,000-record projects; compare
  RAW branch Target Qty, N+ Final, totals, and deviation with baseline.
- Scroll Matrix from start to end in Compare and Split; test sticky headers,
  synchronized panels, horizontal scroll, sorting, branch/area filters,
  Product Review, and opening an adjustment cell near the last window.
- Type rapidly in Review search, then test dropdowns, Clear, Apply, sorting,
  Confirm Reviewed, Confirm All Remaining, and Save Adjustment.
- Verify Target OGM blank displays `-` for Target/Gap/Deviasi and remains
  non-blocking; verify invalid numeric Target OGM and all other hard blockers.
- Run successive TITIP/NASIONAL SND batches through Upload, Match, Process,
  aliases, Setting N+, Alokasi WH, retry/idempotency, PARTIAL/PROCESSED, and
  preview. Confirm no per-cell write regression.
- Generate and confirm Resume totals and date-only title.
- Double-click Finalize and Final Output during slow calls; verify one server
  operation, busy text, restored state, and identical output workbook sheets.

## Deliberately unimplemented over-engineering

No React/Vue/Angular, worker service, WebSocket, queue, external database,
IndexedDB cache, service worker, TypeScript, bundler, or state-management
library was introduced. A persistent cross-request cache and background output
job system were also rejected because safe invalidation and recovery would cost
more complexity than the measured bottlenecks justify.
