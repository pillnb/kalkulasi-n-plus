# Calculation core production-scale analysis

Date: 2026-10-09. Baseline for the matched optimization comparison:
`d8ef29f` (`perf: benchmark calculation core at production scale`).

This phase measures and profiles the pure engine. It does not implement
browser-primary calculation, a Web Worker, `MASTER_RUNTIME`, persistence or
historical redesign, deployment, or `clasp push`.

## Fixture

The production fixture uses the observed shape at the principal scale:

- 2,694 unique stores;
- 38 PLUs;
- 11 branches;
- 102,372 Store × PLU records.

Stores are distributed across every branch and include NASIONAL and TITIP.
SPD values exercise HIGH, MIDDLE, LOW, ties, and missing-SPD handling. Product
rows exercise repeated Branch Target Qty, Target OGM, C2, category upper rules,
legacy cross-check rules, buyer confirmation, tag rules, fixed lower rules,
period resolution, normal results, warnings, pending review, and confirmation
states.

The 102,372-record final distribution was:

| Status | Records |
| --- | ---: |
| NORMAL | 59,578 |
| NEED REVIEW | 21,487 |
| CONFIRMATION REQUIRED | 10,776 |
| WARNING | 10,531 |

The fixture therefore exercises anomaly paths without making every record an
anomaly. All reported record counts are exact.

## Scale curve

Each scale ran in an isolated Node process with `--expose-gc`, one warm run,
then three measured runs. The table reports the median. Node, Spreadsheet,
network, browser rendering, and transport are separate concerns.

| Records | Stores | PLUs | Median | ms / 1k records |
| ---: | ---: | ---: | ---: | ---: |
| 1,000 | 100 | 10 | 152.02 ms | 152.02 |
| 5,000 | 500 | 10 | 685.95 ms | 137.19 |
| 15,000 | 1,500 | 10 | 2.27 s | 151.26 |
| 30,000 | 1,500 | 20 | 3.64 s | 121.20 |
| 60,000 | 2,000 | 30 | 7.03 s | 117.19 |
| 102,372 | 2,694 | 38 | 12.10 s | 118.23 |
| 150,000 | 3,750 | 40 | 18.53 s | 123.54 |

The curve is close to linear after fixed startup cost. The final core is about
`O(R + S log S + G × group-sort)` where `R` is records, `S` unique stores,
and `G` Branch+PLU groups. There is no observed quadratic record-to-record
operation.

The 102,372 measured runs were 12.10, 10.66, and 12.60 seconds. The 12.10
second median is above the strongly acceptable 10-second target.

## Stage profile at 102,372 records

Stage profiling is opt-in and adds timer overhead, so its 12.80-second total
is used to rank work rather than replace the uninstrumented median.

| Stage | Time |
| --- | ---: |
| TARGET parsing | 1.73 ms |
| Lookup preparation | 10.66 ms |
| RAW ingest / normalization | 691.69 ms |
| RAW merge | 268.57 ms |
| Range Sales 40/40/20 | 691.73 ms |
| Branch + PLU grouping | 285.74 ms |
| Target Qty / C2 preparation | 594.47 ms |
| Branch + PLU statistics and formulas | 1,465.74 ms |
| Lower-rule processing | 804.64 ms |
| Classification | 506.17 ms |
| Period lookup | 342.84 ms |
| Upper/C2/rule/anomaly evaluation | 2,726.88 ms |
| Record materialization | 3,354.62 ms |
| Partial summaries | 156.93 ms |
| ALL summary | 0.80 ms |
| Validation | 0.11 ms |
| Final result normalization | 0.13 ms |

Result JSON serialization is outside the pure-core median and took another
4.42 seconds for a 237.8 MB JSON value. Browser-main-thread calculation would
not require that exact server serialization step, but Worker messaging or
duplicated UI state would introduce its own cloning and memory cost.

## Memory

These are Node measurements. They are useful for relative scale and do not
guarantee Chrome memory behavior.

| Records | Input heap | Calculation peak delta | Final retained heap delta | Result JSON | Serialization peak delta | Max RSS |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 15,000 | 1.6 MB | 46.4 MB | 24.2 MB | 34.9 MB | 94.4 MB | 281.1 MB |
| 60,000 | 4.7 MB | 159.6 MB | 94.8 MB | 139.1 MB | 376.2 MB | 899.1 MB |
| 102,372 | 6.7 MB | 261.5 MB | 161.7 MB | 237.8 MB | 644.1 MB | 1,488.0 MB |
| 150,000 | 9.5 MB | 385.4 MB | 235.8 MB | 347.0 MB | 940.2 MB | 2,132.4 MB |

The small input-heap delta reflects the compact matrix-like RAW grid. The
large output comes from materializing more than 70 store-level fields per
record. The browser would also hold TARGET, RAW, master runtime, intermediate
RAW record objects, calculation results, `state.rows`, indexes, and DOM data.
Avoiding another full copy is essential.

Major avoidable duplication still present:

- product, buyer, category, division, principal, tag, target-branch, period,
  rule text, and classification text repeat across many store records;
- RAW normalized records coexist with final response records;
- JSON strings for bounds and flags coexist with the object values used to
  create them;
- a Worker would structured-clone a very large result unless the later browser
  design uses a compact transfer representation.

## Complexity audit

| Area | Finding | Complexity / impact |
| --- | --- | --- |
| TARGET lookup | Built once and accessed by PLU key | `O(P)` preparation, `O(1)` lookup |
| RAW merge | One key insert per record; one final `Object.keys` traversal | `O(R)` |
| Range Sales | Unique stores are collected once and sorted once with deterministic Branch/Store tie-breaks | `O(R + S log S)` |
| Grouping | One Branch+PLU insertion per record | `O(R)` |
| Branch formulas | Several `map`/`filter`/`reduce` passes and local sorts per group | Linear passes plus group-local sort; no full-dataset rescan |
| Target Qty | Two group-local passes validate repeated values and fixed-lower input | `O(R)` total; Target Qty is never summed when repeated values agree |
| Rule matching | Previously scanned and normalized the same rule arrays for every store | Now cached operation-locally by promo/buyer/category/division |
| Period windows | Previously resolved dates twice for every record | Now cached per Range Sales bucket and reused |
| Classification | Two normalized object-key lookups per record | `O(R)`; repeated normalization remains measurable |
| Record creation | Creates a wide independent object and JSON text fields per record | `O(R)`, largest remaining CPU and retained-memory cost |
| Summaries | Partial aggregation occurs during the record pass; ALL summary scans only partial rows | `O(R + G)` |
| Validation | Constant-size validation construction after counters are collected | Negligible |
| Final normalization | Previously recursively cloned the entire result | Removed; only Date fields are normalized at materialization |

No `Array.find` over the full record set was found inside record loops. Rule
arrays were the meaningful repeated scans. Repeated `Object.keys` calls occur
on store/rule maps at bounded stages rather than per-record full-map scans.
There is no JSON parse/stringify of the entire result inside the core after
optimization; the required per-record bounds and flags JSON remain.

## Optimizations

### Avoid full result deep-copy

The old final `jsonSafeForClient_` traversal recursively copied every record,
array, bounds object, and explanation. Dates are now converted at the six
window fields while each record is created, allowing the core to return the
already-safe result directly.

At 102,372 records, final normalization dropped from 16.38 seconds to nearly
zero. The result JSON and field contract are unchanged.

### Cache rule matches

Category and buyer rule candidates depend on promo, buyer, category/code, and
division. Those values repeat by product. An operation-local cache now stores
the already ordered candidate lists for each unique combination. Formula
evaluation, thresholds, precedence, warning text, and per-record values remain
unchanged.

On the matched fixture, upper/C2/rule/anomaly evaluation fell from 4.46 to
2.73 seconds in the final profile. On the earlier rule-heavy stress fixture it
fell from 11.56 to 3.98 seconds.

### Cache period windows

The promo start and master period rule are project-level, while the resolved
window varies only by Range Sales and area. NASIONAL and TITIP windows are now
resolved once per Range Sales bucket. Period processing fell from 1.91 to
0.34 seconds.

## Matched before and after

The same balanced 2,694-store × 38-PLU fixture was executed against baseline
`d8ef29f` and the final worktree.

| Measure | Before | After | Change |
| --- | ---: | ---: | ---: |
| Median pure-core time | 33.11 s | 12.10 s | **-63.44%** |
| Calculation peak heap delta | 636.2 MB | 261.5 MB | -58.9% |
| Final retained heap delta | 409.3 MB | 161.7 MB | -60.5% |
| Max RSS | 2,106.3 MB | 1,488.0 MB | -29.4% |
| Result JSON | 237.8 MB | 237.8 MB | unchanged |
| N+ Final total | 469,624 | 469,624 | identical |
| Summary fingerprint | `1155c3…3310d` | `1155c3…3310d` | identical |

The unchanged JSON size is expected: required response fields were preserved.
The CPU and heap reductions come from avoiding transient copies and repeated
lookup work.

## Parity

- All 19 frozen characterization scenarios pass.
- Direct pure-core output, current server wrapper output, and frozen baseline
  output remain exact matches.
- The 102,372-record N+ total and SHA-256 summary fingerprint match before and
  after optimization.
- Null, blank, zero, ordering, rounding, warnings, rule text, periods,
  classification, partials, and ALL summary remain covered.

## Recommendation

**C — MORE OPTIMIZATION before browser integration.**

The core improved materially, but the 102,372-record median is still 12.10
seconds, above the strongly acceptable 10-second target and far above the
preferred 5 seconds. The result also retains about 162 MB of Node heap and
expands to about 238 MB as JSON.

A Web Worker would keep the UI responsive but would not reduce those 12.10
seconds. With the current wide result it could also add a costly structured
clone and another large live copy. A Worker is likely appropriate eventually,
but it should follow a compact browser-state/result design and further core
work.

Concrete next candidates, each requiring a separate parity-protected phase:

1. eliminate the simultaneous normalized-RAW and wide-final-record graphs, or
   materialize browser state directly;
2. intern product, period, classification, and rule metadata by PLU or
   Branch+PLU instead of repeating it on every Store×PLU row;
3. combine safe group-local passes in Target Qty, branch statistics, and lower
   processing after adding focused formula fixtures;
4. precompute more immutable per-PLU anomaly metadata while keeping
   N+-dependent thresholds and explanations per record;
5. design a compact Worker transfer format before implementing the Worker.

Browser-primary integration is therefore **not ready for production cutover**.
The canonical engine and its parity suite are ready for the next targeted
optimization/design phase.

Machine-readable measurements are in
`docs/calculation-core-scale-benchmark.json`.
