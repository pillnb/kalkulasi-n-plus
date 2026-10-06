# Conservative local refactor

Baseline: `b8871bf`, the clean commit after the separately authorized removal of
the obsolete `markCurrentFinal` definition. No remote Apps Script changes,
`clasp push`, deployment, data migration, or schema changes were performed.

## Before and after

Source line counts use `text.split('\n').length`, consistently with the baseline.
Tests and documentation are counted separately from application source.

| Measure | Before | After | Reduction |
| --- | ---: | ---: | ---: |
| Code.js lines | 7,573 | 7,582 | -9 |
| Index.html lines | 19,245 | 17,574 | 1,671 |
| Application source lines | 26,818 | 25,156 | 1,662 (6.20%) |
| Repeated backend top-level names | 0 | 0 | 0 |
| Repeated frontend global names | 28 | 3 | 25 |
| jscpd clones | 54 | 42 | 12 |
| jscpd duplicate lines | 593 | 453 | 140 |
| jscpd duplicate tokens | 5,075 | 2,952 | 2,123 |
| jscpd line duplication | 2.214% | 1.803% | 0.411 percentage points |
| jscpd token duplication | 2.296% | 1.431% | 0.865 percentage points |

`jscpd` treats Index.html as markup; these are comparable whole-file metrics,
not a separate JavaScript-only clone analysis. Raw summary metrics are in
`refactor-baseline.json` and `refactor-after.json`.

## Removed and flattened

No backend duplicate declarations remained at baseline, so none were removed.

Removed obsolete frontend implementations of `processCalculations`,
`renderAllSummaryPanel`, `saveAdjustment`, `downloadExcel`, `resumeProject`,
`renderConsolidationSplitTable`, `updateSndFileName`, `uploadSndFeedbackFile`,
`runSndMatch`, `runSndProcess`, `markSndNotNeeded`, `renderResumeBranchView`,
`confirmResumeBranch`, `renderFinalizationView`, `finalizeProjectNow`, and
`renderCalculationBranchDetailV4_` after verifying their active replacements
and absence of live captures of their earlier implementations.

Removed the superseded `applyFilters`, `clearFilters`, `renderSndFeedbackView`,
`setTableMode`, and `setReviewAreaModeV4_` chains and their dead captures. Their
active implementation bodies were preserved. Inline handlers resolve these
globals at invocation; startup listeners and timers were retained.

Flattened both record mapping chains, preserving all enrichment fields, rank
normalization, method fallback, and adjusted-review resolution. Removed the
`mapperToClientV17` and `mapperToServerV17` captures.

Flattened `buildFilters`: populate options, restore area selection, refresh
the bulk toolbar. Removed `oldBuildFiltersV4_` and `baseBuildFiltersV15_`.

Flattened `updateAllViews`: refresh views, filter or render empty state, update
the timestamp, queue area-filter refresh, then queue decision UI refresh.
Removed `oldUpdateAllV4_` and `baseUpdateViews38`. Deferred ordering is unchanged.

## Shared behavior

- Numeric conversion: `nV4_`, `v15N_`, `numV16_`, `v17Num`, `num28`, `num29`
  now use `numberOrZero`. Conversion, non-finite fallback, negative zero, and
  thrown conversion errors remain equivalent.
- Review filters: shared input reading, identity/search checks, and N+ numeric
  comparison. Matrix retains status/anomaly/adjusted toggles; Product Review
  retains pending-only eligibility and ignores Matrix status/toggle policy.
  Warning, WH, and eligibility checks keep their selector-specific ordering.
  Business summary and project-wide decision selectors were not consolidated.
- SND summary: one operation-local feedback snapshot serves rows, latest-batch
  selection, rollup, and overall status. Nonempty summary calls use one feedback
  data read rather than four to six. Other callers retain independent reads;
  lock-time rereads, matching, processing, and column-specific writes are intact.
- Audit serialization: shared row layout with explicit per-call defaults.
  Bulk timestamp/user/version/adjustment fallback remains distinct from the
  single-record writer. Header order and batch writes are unchanged.

## Remaining duplicate definitions

Current definition locations are recorded in `refactor-after.json`.

| Chain | Definitions | Why retained |
| --- | ---: | --- |
| `renderReviewTable` | 8 | V15 toolbar refresh, V16 closure-local Product Review renderer, V17 matrix gate, V21 unlock, V28 dashboard, V29 drafts/action bar, and V38 decision refresh are still composed. `baseRenderReviewV28_` deliberately invokes the earlier renderer while temporarily selecting Product mode. Moving this chain across closure boundaries risks changing nested rendering and refresh order. |
| `downloadStageExcelV13_` | 2 | The active NAS/TITIP export delegates other stages through `oldDownloadStageV17` to serializers in an earlier closure. Export schemas and error/confirmation behavior were retained. |
| `sortProductReviewRowsV22_` | 2 | `sortBefore29_` invokes the original closure-local Product renderer, then schedules draft restoration in a different closure. Retained to preserve render/draft timing. |

These are live dependencies, not obsolete duplicates. This pass stops short of
rewiring closure-local rendering and export architecture without browser-level
coverage of those flows, as permitted by the conservative-refactor instructions.

## Retained legacy/versioned functions and organization

`retained-versioned-functions.json` lists every retained versioned declaration
and window function assignment, with current source locations (129 backend,
170 frontend entries, including live redefinitions). Public endpoints retain
their names and parameter order. Private versioned functions retain their names
where renaming would add churn without simplifying behavior; legacy functions
without a proof of unreachability are also retained.

The existing backend domain sections remain in place: constants/schema and
core database helpers; project CRUD and Save; master data; calculation/rules;
review/workflow diagnostics; SND; Resume; Finalization; Export. Added snapshot
and audit helpers sit beside their consumers. Frontend filter helpers sit with
the Review selectors. Files were not split or broadly reordered: that would
add initialization risk without removing a runtime dependency. The inventory
files provide a navigation index without changing Apps Script global semantics.

Escaping helpers were deliberately retained: `escapeHtml` emits `&#039;`,
whereas the versioned helpers emit `&#39;`. Normalizers, optional numeric values,
nonnegative rounding, actual-header writers, source snapshots, and export
serializers also retain their distinct policies. A visually equivalent value
is not assumed to be an identical serialized result.

## Preserved contracts and validation

Run `node scripts/run-refactor-checks.cjs` using the repository's development
dependencies. Tests use Node VM fixtures and mocked DOM/Sheets boundaries;
they do not require Apps Script runtime build tooling.

- Backend and all 12 inline scripts pass `node --check`.
- HTML and CSS outside script tags are byte-identical to baseline.
- All 49 public server signatures, backend constants/schema, and frontend
  globals are preserved.
- 229 backend function bodies remain identical. The six changed existing
  functions are the two audit writers and four SND summary/read functions.
- 204 active frontend function bodies remain identical after accounting for
  proven-equivalent numeric helper renames. The four explicit mapping/filter
  initialization/view-refresh replacements have differential tests.
- 126 primitive edge-case comparisons, 176 mapping round trips, 1,984 Review
  selector comparisons over 588 records, 12 filter-initialization traces,
  24 immediate/deferred view-refresh traces, 72 SND summary scenarios, and
  64 single/bulk audit scenarios pass against baseline.
- `git diff --check` passes. jscpd uses the same command/options before/after.

The untouched backend bodies include Calculation and branch Target Qty rules,
optional Target OGM diagnostics and server Finalization gates, SND matching
aliases and atomic processing, manual Save/source snapshots, Resume totals,
and Export. The active frontend implementations retain Review Target OGM,
Gap/Deviasi and ±2% indicators, review confirmation without changing N+, dirty
state and Save indicators, SND busy states/preview, and historical project load.

## Manual smoke test before deployment

No live Google Sheets/Drive or full-browser end-to-end test was performed.
Review these flows locally or in a separate test deployment before production:

- Create and reopen a historical project; edit, inspect dirty/top Save state,
  manually Save, and reopen to confirm persisted records and audit.
- Calculate/recalculate with repeated RAW branch targets; compare branch N+
  totals and deviation with baseline.
- Exercise Review Compare/Split and Product Review filters, sorting and draft
  restoration; test normal, pending, confirmed and adjusted rows.
- Verify blank Target OGM displays `-` for target/gap/deviation; test zero and
  numeric targets, both areas, explicit branch scope, and ±2% indicators.
- Confirm individual/current-filter/all-remaining review without changing N+;
  ensure warnings remain visible and pending review still blocks progression.
- Upload successive TITIP/NASIONAL SND batches; match RAW/target aliases,
  inspect diagnostics, process Setting N+/Alokasi WH, retry idempotently, and
  verify busy buttons, PARTIAL/PROCESSED states and WH preview.
- Check Resume post-SND branch totals and date-only title.
- Finalize with legitimately missing Target OGM; separately verify pending
  review, missing required classification and required SND still block.
- Compare all stage/export schemas, filenames, sheet contents and totals.

## Commit history

Use `git log --oneline b8871bf..HEAD` and
`git diff b8871bf..HEAD --stat` to review the isolated packages. The prerequisite
`markCurrentFinal` cleanup is commit `b8871bf`; use `40058a9` as the comparison
start if that separately authorized 91-line removal should also be included.
