# Pure calculation engine extraction

Baseline: `38ce81c` (`docs: audit browser calculation migration`). This phase
extracts calculation behavior only. `runProjectCalculation` remains the active
production entry point. No browser-primary calculation, master-runtime API,
persistence/schema change, Save redesign, deployment, `clasp push`, or remote
Apps Script change was performed.

## Result

The canonical calculation implementation now lives in
`CalculationCore.js`. It is plain ES JavaScript and has no Spreadsheet, Drive,
Cache, Properties, Lock, Session, RPC, transfer, or DOM dependency. A scope
test also verifies that the file has no undeclared runtime dependency other
than standard JavaScript built-ins.

The pure API is:

```js
calculateProjectCore({
  targetRows,
  rawSources,
  masterRuntime,
  project,
  clock,
  nowMs
}, optionalObserver)
```

It returns `records`, `partials`, `summary`, `validation`, `warnings`, `stats`,
and `meta`, plus the existing duplicate, branch, and Branch+PLU diagnostic
data. The optional observer receives plain progress descriptions. It is inert
when omitted and contains no server transport logic.

The server path is now:

```text
runProjectCalculation
  -> validate request and project metadata
  -> read and prepare masters once
  -> calculateProjectCore
  -> map pure result names to the existing server response contract
  -> existing result transport
```

The response seen by `Index.html` is unchanged: `allPartials`, `allSummary`,
and `validationResults` are still returned under their established names.

## Files changed

Application source:

- `CalculationCore.js`: new canonical pure engine.
- `Code.js`: server orchestration remains; extracted helpers and formulas were
  removed from this file.
- `Index.html`: unchanged.

Characterization, parity, regression, and benchmark support:

- `scripts/capture-calculation-characterization.cjs`
- `scripts/check-calculation-characterization.cjs`
- `scripts/check-calculation-core-parity.cjs`
- `scripts/lib/calculation-characterization-harness.cjs`
- `scripts/fixtures/calculation-characterization-input.json`
- `scripts/fixtures/calculation-characterization-expected.json`
- `scripts/benchmark-calculation-core.cjs`
- `docs/calculation-core-benchmark.json`
- existing checks updated to load the two Apps Script source files as one
  Apps Script global namespace.

## Functions extracted

Fifty-three existing helpers moved without a second formula implementation.

Parsing and normalization:

- `parseHtmlTableToGrid_`, `ingestRawFile_`, `ingestRawGrid_`,
  `ingestRawFromGrid_`, `mergeRawFiles_`, `parseTargetV2_`,
  `buildTargetLookup_`, `parseBranchMapV2_`, `parseRekapTokoV2_`,
  `parseRekapItemV2_`, `normV2_`, and `jsonSafeForClient_`.

Range, periods, and classification:

- `normalizeRangeSalesV17_`, `buildRangeSales402020V17_`,
  `normalizeAreaV3_`, `parsePeriodeNPlusV3_`, `resolveWindowV3_`,
  `getPromoDurationRuleV2_`, `inclusiveDaysV2_`, `parsePromoStartV2_`,
  `normalizeStoreNameV14_`, `distributionFromAreaV14_`,
  `buildRekapTokoNameIndexV14_`, `classificationIssueLabelV14_`,
  `diagnosticCandidateV14_`, and `diagnoseStoreClassificationV14_`.

Rules and anomaly evaluation:

- `parseMultiplierRule_`, `activeRuleV3_`, `headerIndexV3_`, `cellV3_`,
  `parseCategoryCodeV3_`, `parseRuleCategoryPromoV3_`, `parseRuleTagV3_`,
  `parseRulePromoParameterV3_`, `parseRuleBuyerV3_`, `buildRuleSetV3_`,
  `ruleConfigSignatureV2_`, `parseAdjustRulesV2_`,
  `matchingCategoryRulesV2_`, `matchingBuyerWarningsV2_`,
  `buildRuleSetV16_`, `c2PatternV16_`, `resolveTargetQtyForLowerV16_`,
  `rangeBucketV16_`, `applyLowerBoundV16_`, `upperRuleCandidatesV16_`, and
  `evaluateRuleV16_`.

Calculation and output construction:

- `roundNPlusV2_`, `medianV2_`, `calcBranchPluV2_`,
  `branchTargetQtyV2_`, `aggregateAllSummary_`, and `buildValidationV2_`.

The new `calculateProjectCore` composes those helpers. It receives prepared
master lookups and injected time functions. Target Qty continues to use one
representative repeated Branch value; it is never summed across stores.

## Server-bound responsibilities retained

The following remain in `Code.js`:

- database and schema access: `getDb_` and sheet assurance;
- master reads and retry behavior: `readCalculationMasterRowsV52_` and
  `loadCalculationMasterContextV50_`;
- historical promo repair: `resolveProjectPromoTypeForRecalculation`;
- source/input transport: `runProjectCalculationCompressedV51` and
  `runProjectCalculationFromTransferV48`;
- result staging/transport: `resetCalculationResultTransferV48_` and
  `stageCalculationResultV48_`;
- progress cache APIs: `setCalculationProgress_`, `getCalculationProgress`,
  and `clearCalculationProgress`;
- production orchestration and error conversion: `runProjectCalculation` and
  `friendlyError_`;
- persistence, audit, SND, Resume, Finalization, Export, and Save behavior.

`clock` is injected into the core for record timestamps. The server-only
`nowIso_` and workflow-stage repair helper remain in `Code.js`.

## Characterization and parity

Nineteen frozen scenarios were captured from baseline commit `38ce81c` before
the extracted engine was used. The generator uses numeric production-style PLU
values, and every scenario produces records rather than exercising an empty
parse path.

Coverage includes:

- normal output, identical repeated Target Qty, blank and inconsistent Target
  Qty;
- numeric, blank, and zero Target OGM;
- HIGH/MIDDLE/LOW boundaries and missing SPD;
- NASIONAL and TITIP;
- TTM, RPM, HAP, PHPIN, and JSM;
- lower rule, upper warning, category rule, buyer warning, tag rule, and rule
  conflict;
- missing product master and missing store master.

All 19 scenarios pass exact deep comparison across:

1. the frozen baseline output;
2. the current server wrapper; and
3. direct `calculateProjectCore` execution.

The comparison retains distinctions among `null`, blank strings, zero, and
missing fields. It covers complete records, ordering, warnings, validation,
partials, ALL summary, rule output, classification, periods, Range Sales,
Target Qty, Target OGM, and every N+ result field.

Result: **19/19 exact parity**.

## Benchmark

The matched benchmark uses the same synthetic input shape on both sides: ten
PLUs, ten branches, project-wide stores, prepared masters, and all output
materialization. Values are medians of three warm Node.js runs and exclude
Apps Script, network, Spreadsheet, and transport latency.

| Records | Baseline server wrapper | Pure core | Delta |
| ---: | ---: | ---: | ---: |
| 1,000 | 223.96 ms | 224.05 ms | +0.04% |
| 5,000 | 1,008.39 ms | 1,032.63 ms | +2.40% |
| 15,000 | 3,035.36 ms | 3,005.90 ms | -0.97% |

This is statistically neutral for an extraction whose algorithm is unchanged.
The 5,000-record variation is reported rather than hidden.

The earlier audit figures (24.53 / 117.96 / 389.91 ms) measured the narrower
calculation kernel. Re-running that same kernel benchmark after extraction
produced 22.41 / 106.40 / 349.77 ms. Those numbers are useful for regression
tracking but are not directly comparable to the full-core table above.

Raw benchmark data is stored in `docs/calculation-core-benchmark.json`.

## Source line impact

Counts use `text.split('\n').length` against `38ce81c`.

| Source | Before | After | Delta |
| --- | ---: | ---: | ---: |
| `Code.js` | 8,376 | 6,674 | -1,702 |
| `CalculationCore.js` | 0 | 1,902 | +1,902 |
| `Index.html` | 18,155 | 18,155 | 0 |
| Application source total | 26,531 | 26,731 | +200 |

The small net increase comes from the explicit core boundary, server adapter,
documentation, and dependency injection. Formula logic is present once.

## Validation

- `node --check Code.js`: passed.
- `node --check CalculationCore.js`: passed.
- all 12 inline scripts: passed.
- `git diff --check`: passed.
- existing regression suite: passed.
- 19 frozen characterization scenarios: passed.
- 19 exact server/core/baseline parity scenarios: passed.
- 1k/5k/15k benchmark: completed.
- 60 existing public server signatures: preserved with parameter order.
- calculation critical path: nine one-time master reads and zero persistence
  writes before response, unchanged from the audited baseline.
- frontend source and behavior: unchanged in this phase.

## Known risks and deliberate limits

- The engine has not been wired into the browser. Actual Chrome execution,
  worker scheduling, payload loading, and UI state integration belong to a
  later phase.
- The requested benchmark stops at 15,000 records. Production-scale
  102,372-record browser memory and responsiveness still require measurement
  before browser-primary calculation.
- Node and Apps Script parity is proven with frozen fixtures. A later phase
  should run the same fixtures in Chrome to cover runtime-specific Date,
  sorting, and memory behavior.
- The core currently uses Apps Script-style global declarations so the server
  can load it without a build system. Browser delivery must reuse this file,
  not copy its formulas into a separate implementation.
- Prepared master-runtime creation remains server-bound and was intentionally
  not exposed as a new endpoint.
- Existing persistence and the current large-project Save limitation remain
  unchanged. No row-per-RecordID snapshot design was introduced.

## Commits

- `965ce06 test: add calculation characterization fixtures`
- `e0cb0d5 refactor: extract pure calculation core`

The benchmark/report commit follows these two implementation commits. Nothing
was pushed or deployed.
