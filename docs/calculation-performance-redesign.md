# Calculation / persistence performance redesign

Baseline: `4438efb` (`fix: reduce calculation result transport overhead`).
Implementation date: 2026-10-08. All work is local; no `clasp push`, deployment,
remote Apps Script change, Spreadsheet migration, or production-data write was
performed.

## Root cause

The calculation formula was already in memory, but the request did not end when
the formula ended. Before the dashboard received the result it also:

- serialized all normalized TARGET and RAW rows;
- replaced `_CALC_SOURCE_V17.json` in Drive;
- updated calculation-source metadata in PROJECTS;
- sometimes staged a large result in Drive and downloaded many pieces;
- competed with a browser-triggered `getMasterDataStatus` request that reread
  and reparsed the same master sheets;
- reread PERIODE N+ for promo validation and then again for calculation;
- called the historical promo-repair endpoint for every uploaded TARGET even
  when a new project already had a valid PromoType.

The progress label could remain on master validation while these later server
and transport operations were still running, making a persistence/transport
delay appear to be a twenty-minute validation operation.

## Before and after architecture

Before:

`input → promo request → competing master-status request → 10 master reads →`
`calculate → source Drive snapshot → PROJECTS update → result Drive staging → dashboard`

After:

`input → 9 one-time master reads → in-memory lookup/validation →`
`in-memory calculation → compact response → dashboard`

Explicit Save now performs:

`minimal workflow rows → compact Branch+PLU metadata → commit → Save confirmed →`
`normalized source archive → original-file archive`

The source archives run after Save confirmation and never run during initial
Calculate.

## Spreadsheet and Drive I/O

| Critical-path operation | Before | After |
| --- | ---: | ---: |
| Full master `getValues()` calls | 10 | 9 |
| PERIODE N+ reads | 2 | 1 |
| Spreadsheet record writes | 0 | 0 |
| PROJECTS source-metadata writes | 1 | 0 |
| Normalized source Drive replacements | 1 large file plus old-file cleanup | 0 |
| Concurrent master-status refresh | 1 competing request | 0 |
| Typical 15k result requests | 22 at the original 400k transport | 1 compact response |

`getDb_` still performs its existing schema assurance. Exact metadata reads
there depend on the deployed sheet state and were not changed because removing
schema assurance would add migration risk.

## Persistence contract

The physical legacy record columns remain intact for compatibility. New manual
Save payloads persist 47 record fields instead of the full 76-field record
contract:

`recordId`, `branch`, `kdStore`, `namaStore`, `plu`, `product`, `rangeSales`,
`nPlusCalculated`, `nPlusFinal`, `nPlusAdjusted`, `originalNPlusFinal`,
`preSndNPlusFinal`, `adjustment`, `status`, `anomaly`, `isWhAllocation`,
`adjustmentReason`, `formulaVersion`, `ruleVersion`, `updatedAt`, `updatedBy`,
`distributionType`, `nPlusAfterReview`, `nPlusAfterSND`, `reviewStatus`,
`sndAction`, `sndMatchStatus`, `ruleBoundsJson`, `staticFlagsJson`,
`ruleMatched`, `ruleExplanation`, `classificationSource`, `buyer`, `kategori`,
`subKategori`, `divisi`, `prinsipal`, `tag`, `targetBranch`, `masterAreaToko`,
`calculationWindowStart`, `calculationWindowEnd`, `calculationWindowPromo`,
`periodRuleKey`, `productMasterFound`, `rangeSalesRank`, `rangeSalesMethod`.

The staging sheet writes only these fields. Commit copies eight contiguous
column batches into the compatible project sheet. Existing obsolete values are
cleared on a replacement Save; old columns are not physically deleted.

### Compact calculation metadata

`CALC_META_<ProjectID>` stores one row per **Project + RAW Branch + PLU**:

`ProjectID`, `Branch`, `TargetBranch`, `PLU`, `Product`, `TargetQty`,
`TargetOGM`, `C2`, `UpdatedAt`.

- Target Qty is therefore stored once at its real Branch+PLU grain and is never
  summed across repeated store rows.
- Target OGM is stored at the matching TARGET-branch grain. Product Target OGM
  is derived by summing its available branch targets once each.
- Blank Target OGM stays blank. It produces `-` for Target/Gap/Deviasi and is
  not a Finalization blocker.

Historical loaders enrich the legacy frontend record contract in memory from
this compact sheet. Existing full-width historical projects remain readable.

## Session and historical fields

Current browser sessions retain the complete calculation records, including
ASQ, CONT % ASQ, N+ By Contrib, Matrix N+, source cells, rule detail,
calculation windows, and Branch+PLU statistics. `branchStats` is transported
once per Branch+PLU and reattached before frontend mapping.

After reload, persisted Review/workflow identity, calculated/final values,
review decisions, warnings, adjustments, SND state, classification, compact
Target Qty/Target OGM/C2, and period identity remain available. Formula
intermediate fields are intentionally blank rather than reconstructed.

Review summary continues to expose the decision fields: description, Target
OGM, TITIP/NASIONAL/combined totals, Gap, Deviasi, C2, min/max N+, calculated
and final values, and Review status. Current-session Calculation/Matrix detail
still has its full source fields; historical mode does not fabricate them.

## Export behavior

- Current session: exports continue to use the complete in-memory result and do
  not require Save.
- Historical session: exports use persisted workflow fields and compact
  metadata. Unpersisted formula intermediates remain blank. No automatic
  recalculation is started merely to export.

## Response optimization

The response uses canonical records only. Repeated record keys are replaced by
one header array, repeated string columns use per-column dictionaries, and
Branch+PLU statistics are returned once. The browser restores the exact object
shape, including the distinction between missing, blank, and null fields.
Responses up to four million compact characters return directly. Larger results
retain the tested Drive/chunk fallback and HTTP 0 recovery path.

## Benchmarks

Synthetic Node/V8 measurements exclude Google network, Drive, and Spreadsheet
latency. They measure the calculation core and response serialization with the
same active functions. Raw data is in `calculation-performance-benchmark.json`.

| Records | Master lookup prep | Validation | Calculation | Serialization | Save payload prep | Response reduction | Persisted cells before / after |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000 | 0.08 ms | 0.37 ms | 24.53 ms | 54.57 ms | 6.40 ms | 81.17% | 76,000 / 47,900 |
| 5,000 | 0.39 ms | 2.13 ms | 117.96 ms | 268.29 ms | 29.12 ms | 83.27% | 380,000 / 235,900 |
| 15,000 | 0.98 ms | 3.14 ms | 389.91 ms | 763.87 ms | 75.94 ms | 83.59% | 1,140,000 / 705,900 |

Master lookup preparation and validation use synthetic Maps with the same
record/store/PLU scale; they do not include the nine Google Sheets reads.
Save payload preparation measures construction and serialization of the 47-field
rows plus Branch+PLU metadata. Spreadsheet Save latency is recorded as `null`
because a local benchmark cannot measure the Google service. Compact response
sizes for 1k/5k/15k are 166,915 / 721,872 / 2,114,730 characters, respectively;
all three fit one result request under the active four-million-character limit.

These CPU numbers do not predict deployed wall time. The deployed `meta.performance`
object now records input validation, master read/lookup, RAW ingestion,
calculation/rules, and total server time before response so the next live smoke
test can identify Google-service latency separately.

## Compatibility and intentionally retained risks

- Formula functions, Range Sales, lower-bound rules, anomaly evaluation,
  classification, and Target Qty calculation functions are byte-identical to
  baseline and checked automatically.
- Existing public endpoint parameter order is preserved. New endpoints are
  additive.
- Old source snapshots, result transfers, and full record sheets remain usable.
- Physical schema deletion was intentionally deferred.
- Master data still requires nine full-sheet reads. REKAP TOKO/REKAP ITEM upload
  is not recommended yet: bulk reads and in-memory maps should be measured in a
  test deployment first.
- Input payloads above two million characters still use temporary Drive chunks;
  this avoids the prior HTTP 0 failure.
- A result above four million compact characters still uses Drive result staging.
- Apps Script execution startup, Spreadsheet backend latency, and Drive latency
  cannot be reproduced by the local benchmark.

## Validation

- `node --check Code.js`
- all 12 inline scripts pass `node --check`
- calculation critical-path test: nine one-time master reads, zero persistence
  writes, unchanged formula functions
- transport round trips: direct, dictionary, chunked, Unicode, missing/null,
  and HTTP 0 recovery
- minimal persistence: 47 fields, eight column batches, Branch+PLU metadata,
  blank Target OGM, non-duplicated Target Qty
- `git diff --check`

## Manual smoke test before deployment

1. Create a new project and Calculate uploaded TARGET + RAW; record
   `state.lastCalculationPerformanceV50` and elapsed UI time.
2. Verify Calculation, Product Review, Matrix, Compare, Before/After, filters,
   warnings, and full current-session export before Save.
3. Save, wait for the nonblocking source-archive messages, close the browser,
   and reopen the project.
4. Verify N+ Calculated/Final, Review status, adjustments, Target OGM, C2,
   product totals, Gap, Deviasi, and branch Target Qty.
5. Confirm blank Target OGM remains `-` and does not block Finalization.
6. Exercise Confirm Reviewed, Confirm All Remaining, and adjusted-value audit.
7. Upload/match/process TITIP and NASIONAL SND, including aliases, Setting N+,
   Alokasi WH, latest batch, idempotent retry, and processed history.
8. Verify Resume totals and Finalization blockers.
9. Compare current-session full export and reopened historical export.
10. Recalculate the saved project from its archived normalized source.

No framework, queue, worker, external database, persistent server cache, or
master-upload workflow was introduced.

## Source size and commit review

Relative to baseline `4438efb`, application source changed from 7,907 to 8,165
lines in `Code.js` and from 17,985 to 18,096 lines in `Index.html`: a net
increase of 369 lines. The increase is the explicit compact persistence,
transport compatibility, timing, and historical-load support; the physical
legacy schema was retained for migration safety.

Use `git log --oneline 4438efb..HEAD` for the isolated implementation commits
and `git diff 4438efb..HEAD --stat` for the complete local change set.
