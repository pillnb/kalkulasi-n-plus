# Performance audit baseline

Baseline commit: `2d7c024`. The worktree was clean before this audit. This is a
static service-call/render-path inventory; Apps Script production timings are
not available from the local repository.

| Hotspot | Type | Frequency / current cost | Expected impact | Risk |
| --- | --- | --- | ---: | ---: |
| Finalize record commit | Sheets writes + ScriptLock | For `N` records: `4N` record-cell writes and `N` audit writes while the script lock is held, followed by summary reads | Very High | Low/Medium |
| Review Matrix workbook render | DOM + repeated computation | Every filter/sort rebuilds every store row and all product cells; Split builds two complete tables. Product summaries repeatedly scan `state.rows` once per PLU | Very High | Medium/High |
| Text search | Filter + DOM | `oninput="applyFilters()"` filters and rebuilds Review immediately for every keystroke | High | Low |
| Record review actions | Rendering | Small record edits and confirmations call `updateAllViews()`, rebuilding Overview, Calculation, Validation, History, Product Review and Matrix | High | Medium |
| Finalization status | Sheets reads | Gate, checklist, summary and diagnostics independently reread project/record/SND data in one request | High | Medium |
| Project summary | Sheets reads | Reads project twice, records once, and SND feedback twice through latest-batch + rollup | Medium/High | Medium |
| Manual Save legacy endpoint | Sheets writes + lock | Full snapshot, output-sheet generation, per-field audit writes and derived reads occur inside one lock | High if invoked; V7 path is preferred | High |
| Manual Save V7 commit | Sheets I/O + lock | Snapshot copy is batched, but summary/project metadata and cleanup remain inside lock | Medium | Medium/High |
| Resume generation | Sheets I/O | Record snapshot is read for pivot, then output written in one batch; audit and summary add reads/writes | Medium | Low/Medium |
| SND summary | Sheets reads | Already optimized to one operation-local feedback read for summary derivations | Low remaining | Low |
| SND Process | Sheets writes + lock | Precomputation outside lock, concurrency rereads inside lock, column-specific batched record writes and one feedback batch write | Already optimized | High to change |
| Calculation progress polling | RPC/cache | One nonblocking progress RPC every 900 ms during calculation | Low/Medium perceived cost | Low |
| Output regeneration | Sheets writes | V7 Save already defers output refresh; Consolidation/Resume generate outputs when explicitly requested | Low remaining | Medium |

## Ranked implementation plan

1. Batch Finalization record columns and audit rows while preserving the exact
   server-side gate, final values, audit payloads, timestamps and lock boundary.
2. Add an operation-local record/project/SND context to Finalization status only
   if equivalent reread behavior can be proven with service-call fixtures.
3. Debounce only the Review text search; selects, checkboxes, Clear and explicit
   actions stay immediate.
4. Replace record-action global refreshes with a Review-focused refresh where
   dependent data is unchanged, backed by before/after call-trace tests.
5. Window Review Matrix store rows with spacer rows and a bounded visible range,
   while preserving complete sorting/filtering, full scroll extent, sticky
   headers, Compare/Split synchronization, and access to every store.
6. Precompute Review product groups and business summaries once per render cycle
   so window redraws do not rescan all rows per PLU.

## Deliberately protected paths

- SND lock-time rereads and column-specific writes are concurrency safeguards.
- Calculation formulas, RAW Target Qty semantics, Review Target OGM source and
  blank handling, workflow gates, Resume totals and export schemas are outside
  the optimization surface.
- No persistent/global data cache will be added. Any cache is scoped to a single
  operation or render and rebuilt after row/filter/sort changes.
