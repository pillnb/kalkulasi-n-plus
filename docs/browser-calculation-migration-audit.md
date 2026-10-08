# Browser calculation migration audit

Audit date: 2026-10-08  
Repository: `Kalkulasi N Plus`  
Scope: local, read-only architecture audit. No application behavior, remote Apps
Script, spreadsheet data, deployment, or `clasp` state was changed.

## 1. Executive finding

The active calculation engine is already mostly deterministic in-memory
JavaScript. The expensive boundary is architectural: `Index.html` reads TARGET
and RAW locally, serializes them to Apps Script, the server reads nine master
sheets, calculates, serializes the full result, and sends it back to the same
browser that originally held the source files.

The safe extraction boundary is therefore:

```text
Browser file adapters + preloaded master runtime
  -> pure normalization and calculation engine
  -> session calculation result
  -> existing state.rows mapping and UI
```

Spreadsheet/Drive/Cache/Lock/progress/result-transfer code must remain outside
that engine. The browser should receive a compact, versioned master-runtime DTO,
then execute the same pure functions against TARGET and RAW. During migration,
the current server engine should remain available behind a rollback flag and a
differential test must compare every output field on representative fixtures.

The proposed historical contract is deliberately smaller than the current
record schema. One project snapshot sheet should contain a store-level workflow
table and a compact Branch + PLU metadata table. It should not pretend to restore
ASQ, contribution, Matrix N+, source cells, branch statistics, or Calculation
Detail after reopening a project.

## 2. Baseline measurements

### Source and contracts

| Measure | Current baseline |
| --- | ---: |
| `Code.js` lines | 8,376 |
| `Index.html` lines | 18,155 |
| Application source lines | 26,531 |
| Top-level backend functions whose name does not end in `_` | 60 |
| Those referenced by the HTML/template | 44, including `include`; 43 runtime/browser references |
| Inline scripts in `Index.html` | 12 |
| Physical project-record columns | 76 |
| Fields sent by the current compact Save | 47 |
| Contiguous column runs used to commit those 47 fields | 8 |
| Save staging chunk size | 600 records |
| Review Matrix virtualization threshold/window | 150 stores / 120 store rows |
| Review text-search debounce | 250 ms |

The 60 public-style signatures are:

```text
finalizeAllSummary(partials)
doGet()
include(filename)
getBootstrapInfo()
getDatabaseInfo()
createProject(promoName, periodStart, periodEnd, userName, promoType)
listProjects()
deleteProjectV9(projectId, userName)
getProject(projectId)
loadProjectData(projectId)
saveProjectRecordsBatch(projectId, records, userName, opts)
updateProjectMetadata(projectId, patch, userName)
updateProjectSummary(projectId)
writeAuditLog(entry)
saveSourceFileMetadata(projectId, targetFile, rawFiles)
saveCalculationSourceSnapshotAfterSaveV50(projectId, sourcePayload)
commitCalculationSourceTransferAfterSaveV50(projectId, token)
getCalculationSourceStatus(projectId)
recalculateProjectFromArchivedSource(projectId)
getProjectTargetOgmSummaryV24(projectId)
getClassification()
saveClassificationBatch(rows, userName)
saveMasterData(key, rows2D, userName)
getMasterDataStatus()
getPromoTypeOptions()
setProjectPromoType(projectId, promoType, userName)
resolveProjectPromoTypeForRecalculation(projectId, targetRows2D)
getBranchMapText()
getUnclassifiedDiagnostics(projectId)
beginCalculationSourceTransferV48(projectId, totalChunks, encoding)
uploadCalculationSourceChunkV48(projectId, token, index, chunkText)
runProjectCalculationCompressedV51(projectId, compressedBase64)
runProjectCalculationFromTransferV48(projectId, token)
getLatestCalculationResultTransferV48(projectId)
getCalculationResultChunkV48(projectId, token, index)
finishCalculationResultTransferV48(projectId, token)
finishCalculationSourceTransferV48(projectId, token)
getCalculationProgress(projectId)
clearCalculationProgress(projectId)
runProjectCalculation(payload)
saveProjectSnapshot(projectId, records, auditEntries, userName)
saveProjectRecord(projectId, record, auditEntry, userName)
consolidateProject(projectId, userName)
markResumeReviewed(projectId, userName)
getFinalizationStatus(projectId)
finalizeProject(projectId, updatedRecords, userName)
exportProject(projectId, userName)
markSndNotRequired(projectId, reason, userName)
getResumeBranchSummary(projectId)
getProjectExportData(projectId)
beginProjectSnapshotSaveV7(projectId, totalRecords, userName)
appendProjectSnapshotChunkV7(projectId, saveToken, offset, fieldKeys, compactRows, userName)
stageProjectCalculationMetaV50(projectId, saveToken, compactRows)
finishProjectSnapshotSaveV7(projectId, saveToken, totalRecords, auditEntries, userName)
abortProjectSnapshotSaveV7(projectId, saveToken)
syncWorkbookViewsAfterSaveV7(projectId, userName)
uploadSndFeedback(projectId, feedbackRows, feedbackArea, sourceFileName, userName)
matchSndFeedback(projectId, feedbackArea, userName)
applySndFeedbackActions(projectId, feedbackArea, userName)
getSndFeedbackSummary(projectId)
```

Some are compatibility endpoints rather than active browser calls. Migration
must preserve their signatures until the dual-read/rollback period ends.

### Calculate I/O and transport

The standard new-project Calculate path performs:

- one workbook sheet-index enumeration;
- nine master `getDataRange().getValues()` calls;
- zero Spreadsheet writes before the dashboard is ready;
- repeated CacheService progress writes and polling reads;
- no ScriptLock on the normal calculation path;
- one direct source request if compressed input is at most 2,000,000 characters,
  otherwise a Drive-backed chunk transfer;
- one direct compact result when it fits the result threshold, otherwise a
  Drive-backed staged result and result-chunk requests.

There is one exception to the zero-write statement. If a historical project has
an invalid/missing PromoType, `runProjectCalculation` calls
`resolveProjectPromoTypeForRecalculation`, which can update PROJECTS and append an
AUDIT_LOG row under ScriptLock before calculation continues.

The existing synthetic fixture excludes Google network/Sheets latency but is a
useful payload/CPU baseline:

| Records | Core calculation | Compact response chars | Original response chars | Reduction |
| ---: | ---: | ---: | ---: | ---: |
| 1,000 | 24.53 ms | 166,915 | 886,467 | 81.17% |
| 5,000 | 117.96 ms | 721,872 | 4,316,044 | 83.27% |
| 15,000 | 389.91 ms | 2,114,730 | 12,885,472 | 83.59% |

Serialization still costs 54.57 / 268.29 / 763.87 ms for those fixtures before
Apps Script transport. A separate transport fixture currently round-trips a
15,000-record result from 8,561,865 raw JSON characters to 1,887,533 compact
characters. The two fixtures use different generated data, so their sizes must
not be compared as the same dataset.

### Save I/O

The current browser Save is `begin + N chunks + metadata + finish`, where
`N = ceil(recordCount / 600)`. For 15,000 records that is 28 blocking RPCs. The
chunks are staged in Drive, then the finish call rereads them and writes 47
fields into eight non-adjacent Spreadsheet column runs per chunk.

| Save item | Current behavior |
| --- | --- |
| Store-level payload | `recordCount x 47` values |
| Branch + PLU metadata | one row per Branch + PLU, 7 client values / 9 sheet columns |
| Project sheet physical width | 76 columns, including blank legacy columns |
| 15k record commit writes | 25 chunks x 8 runs = about 200 record `setValues()` calls |
| Other blocking writes | clear old record cells; one CALC_META write; optional audit batch; one PROJECTS row; flushes |
| Post-confirmation work | CALC workbook sheets and source archives start asynchronously |

The benchmark estimates 705,900 persisted cells for 15,000 records versus
1,140,000 for the old full-width contract. This is smaller, but it is not yet the
target architecture's small-number-of-writes Save.

### Historical load I/O

`loadProjectData` currently:

1. runs core schema assurance;
2. finds and reads the PROJECTS row;
3. reads the entire project sheet through its physical last column (currently up
   to all 76 columns);
4. reads `CALC_META_<ProjectId>`;
5. reads and filters the entire AUDIT_LOG;
6. rereads PERIODE N+ to validate/infer PromoType.

On an existing, populated schema this is normally about 12 `getValues()` calls
when header/schema reads are included. Five are substantive payload reads:
PROJECTS row, project records, CALC_META, AUDIT_LOG, and PERIODE N+. AUDIT_LOG is
read globally then filtered in memory, so its cost grows with all projects.

### Browser render baseline

- Calculation results are mapped into `state.rows`, then indexed into
  `state.branchRows` and `state.branches`.
- `updateAllViews()` renders Overview, Calculation, Validation, History, then
  applies Review filters; a deferred area restoration applies filters again.
- Review Matrix prepares a render-local context for products, store groups, and
  summary groups. Above 150 stores it renders a 120-store window per visible
  matrix. Compare therefore keeps about 120 store rows in the DOM; split mode can
  keep about 240 plus spacer/header rows.
- Product Review uses its existing pagination/draft flow. Search is debounced by
  250 ms.
- Calculation branch detail still has an explicit 650-store rendering slice.
  That is acceptable only for current-session detail if the UI clearly exposes
  the complete downloadable dataset; it must not silently affect calculation or
  Review state.
- TARGET preview is intentionally capped at 500 preview rows; this is display
  only.

## 3. Current architecture and complete path

```text
File input
  Index.readFileAsync / File.text / SheetJS sheet_to_json
  -> TARGET rows2D + RAW rows2D or rawHtmlText
  -> normalizeForAppsScript
  -> JSON + CompressionStream gzip/base64 when useful
  -> direct RPC or Drive-backed source chunks

Apps Script
  runProjectCalculationCompressedV51 / FromTransferV48
  -> runProjectCalculation
  -> getDb_(true)
  -> parseTargetV2_
  -> loadCalculationMasterContextV50_ (9 bulk sheet reads)
  -> RAW ingest/merge
  -> project-wide SPD 40/40/20 Range Sales
  -> Branch + PLU groups
  -> branchTargetQtyV2_ (one repeated branch target; never sum duplicates)
  -> calcBranchPluV2_
  -> applyLowerBoundV16_
  -> REKAP TOKO classification
  -> PERIODE N+ resolution
  -> evaluateRuleV16_ / anomaly fields
  -> partials / ALL summary / validation
  -> compact + gzip result or Drive result staging

Browser
  -> decode/expand result
  -> mapServerRecordToClientRow
  -> state.rows / branchRows / branches
  -> filters + dashboard/review/detail renderers
  -> dirty session state
  -> manual Save

Persistence and reopen
  -> Drive-staged Save chunks
  -> project record sheet + separate CALC_META sheet + PROJECTS + AUDIT_LOG
  -> loadProjectData reads all records/meta/audit
  -> mapServerRecordToClientRow
  -> historical state.rows
```

## 4. Proposed architecture

### Current session

```text
TARGET + RAW files
  + versioned master-runtime DTO loaded once
  -> browser adapters normalize source rows
  -> pure engine calculates in memory
  -> full session result in state.rows
  -> Dashboard / Review / Calculation Detail / downloads immediately available
  -> explicit manual Save
```

The master-runtime DTO should contain parsed lookup data rather than Spreadsheet
objects or raw presentation-only columns. It needs an immutable fingerprint:
`schemaVersion`, formula/rule versions, source sheet update/version identifiers,
and a deterministic content hash. It should be operation-local in the browser;
there should be no unversioned persistent cache.

### Historical session

```text
PROJECTS row + one lightweight project snapshot sheet + project audit/SND ledger
  -> minimal workflow records + compact Branch/PLU metadata
  -> Overview / Review / SND / Resume / Finalization / lightweight exports
```

Historical Calculation Detail must display an explicit “available only in the
calculation session” state. Missing fields must stay blank; they must never be
reconstructed as zero.

The preferred one-sheet layout is two versioned sections in the same project
sheet:

1. `STORE_SNAPSHOT` — one row per RecordID with identity, calculation/final
   values, review and SND decisions, and audit pointers;
2. `BRANCH_PLU_META` — one row per Branch + PLU with TargetBranch, Product,
   Target Qty, Target OGM, C2, and any compact period metadata proven necessary.

This removes the separate CALC_META sheet without repeating branch targets on
every store row. Target Qty remains one Branch + PLU value. Target OGM remains a
separate optional TARGET value. Blank Target OGM stays blank and non-blocking.

## 5. Pure-engine extraction boundary

### Direct helper classification for `runProjectCalculation`

Built-ins (`Number`, `String`, `Date`, `JSON`, `Math`) are omitted.

| Classification | Direct helpers | Reason |
| --- | --- | --- |
| PURE | `aggregateAllSummary_`, `applyLowerBoundV16_`, `branchTargetQtyV2_`, `buildRangeSales402020V17_`, `buildRekapTokoNameIndexV14_`, `buildTargetLookup_`, `buildValidationV2_`, `calcBranchPluV2_`, `diagnoseStoreClassificationV14_`, `evaluateRuleV16_`, `getPromoDurationRuleV2_`, `inclusiveDaysV2_`, `ingestRawFile_`, `ingestRawGrid_`, `isWorkflowStageValueV2_`, `jsonSafeForClient_`, `normalizeRangeSalesV17_`, `normalizeStoreNameV14_`, `normV2_`, `nowIso_`, `parsePromoStartV2_`, `parseTargetV2_`, `resolveTargetQtyForLowerV16_`, `resolveWindowV3_`, `roundNPlusV2_` | Deterministic input/output and no Apps Script service. `nowIso_` should be injected as a clock for deterministic tests. |
| SERVER-BOUND | `getDb_`, `loadCalculationMasterContextV50_`, `resetCalculationResultTransferV48_`, `setCalculationProgress_`, `stageCalculationResultV48_` | Spreadsheet, Properties, Cache, Drive, Utilities sleep/gzip, or result transport. |
| MIXED | `resolveProjectPromoTypeForRecalculation`, `friendlyError_` | Promo inference is pure but the endpoint reads/writes PROJECTS and AUDIT under Lock; error formatting logs through Apps Script. Split inference from persistence. |
| UI-BOUND | none | UI work currently happens after the RPC returns. |

`runProjectCalculation` itself is MIXED. Its core loop is pure, while master
loading, progress, historical promo repair, error logging, and result staging
are server infrastructure.

### Pure transitive dependencies to move with the engine

- Normalization/parser primitives: `activeRuleV3_`, `headerIndexV3_`, `cellV3_`,
  `parseCategoryCodeV3_`, `normalizeAreaV3_`, `parseMultiplierRule_`,
  `parseHtmlTableToGrid_`, `ingestRawFromGrid_`.
- Master parsers: `parseBranchMapV2_`, `parseRekapTokoV2_`,
  `parseRekapItemV2_`, `parsePeriodeNPlusV3_`, `parseRuleCategoryPromoV3_`,
  `parseRuleTagV3_`, `parseRulePromoParameterV3_`, `parseRuleBuyerV3_`,
  `parseAdjustRulesV2_`, `buildRuleSetV3_`, `buildRuleSetV16_`.
- Formula/rule primitives: `medianV2_`, `c2PatternV16_`,
  `matchingCategoryRulesV2_`, `matchingBuyerWarningsV2_`,
  `upperRuleCandidatesV16_`, `ruleConfigSignatureV2_`.
- Classification/summary primitives: `distributionFromAreaV14_`,
  `classificationIssueLabelV14_`, `diagnosticCandidateV14_`,
  `mergeRawFiles_`.

Do not move `readCalculationMasterRowsV52_`, `indexCalculationMasterSheetsV52_`,
`readSheet2DV2_`, or any persistence/transport wrapper into the pure module.

## 6. Current master dependencies

| Master | Required | Calculation use | Browser-runtime representation |
| --- | --- | --- | --- |
| REKAP TOKO | Yes | exact Branch + Store classification, store diagnostic metadata | keyed map by normalized `Branch||Store`; retain area and fields needed for diagnostics |
| REKAP ITEM | Yes | Buyer, Kategori, SubKategori, Divisi, Prinsipal enrichment | keyed map by PLU |
| RULE_CATEGORY_PROMO | Yes | upper/C2 warning selection | normalized, active rules with deterministic specificity |
| RULE_TAG | Yes | tag exclusion/warning | normalized tag set/rules |
| RULE_PROMO_PARAMETER | Yes | promo lower/parameter configuration | keyed map by promo |
| RULE_BUYER | Yes | buyer confirmation warning | normalized buyer rules |
| ADJUST N+ FINAL | Optional cross-check | legacy category upper-rule parity/conflict detection | parsed legacy rules or explicit absent marker |
| PERIODE N+ | Yes | promo options, duration, NASIONAL/TITIP windows by Range Sales | keyed promo/area/range rules plus conflict list |
| BRANCH_MAP | Optional | RAW branch -> TARGET branch alias | normalized key/value map; absence means exact code |

The server can build this runtime in one endpoint. It should read each master at
most once, parse and validate it, strip unused columns, attach a fingerprint,
and return it. Calculation then performs no server call. A manual “reload
master” action or project-level fingerprint mismatch is safer than a global
cache with ambiguous invalidation.

## 7. Calculation dependency tree

```text
runProjectCalculation [MIXED]
├─ transport/progress [SERVER-BOUND]
│  ├─ resetCalculationResultTransferV48_
│  ├─ setCalculationProgress_
│  └─ stageCalculationResultV48_
├─ database/master load [SERVER-BOUND]
│  ├─ getDb_(true)
│  └─ loadCalculationMasterContextV50_
│     ├─ indexCalculationMasterSheetsV52_
│     ├─ readCalculationMasterRowsV52_ x 9
│     ├─ validateMasterHeaderV2_
│     └─ pure master parsers/buildRuleSetV16_
├─ input parsing [PURE]
│  ├─ parseTargetV2_
│  ├─ ingestRawFile_ / ingestRawGrid_
│  └─ mergeRawFiles_
├─ project-wide preparation [PURE]
│  ├─ buildRangeSales402020V17_
│  ├─ buildTargetLookup_
│  └─ group normalized rows by Branch||PLU
├─ each Branch + PLU [PURE]
│  ├─ branchTargetQtyV2_          (one repeated target; never sum duplicates)
│  ├─ calcBranchPluV2_
│  │  ├─ N+ By Contrib
│  │  ├─ Matrix N+
│  │  └─ formula N+ Final
│  ├─ resolveTargetQtyForLowerV16_
│  ├─ applyLowerBoundV16_
│  ├─ REKAP TOKO exact classification / diagnostics
│  ├─ resolveWindowV3_ for NASIONAL and TITIP
│  ├─ evaluateRuleV16_ / anomaly fields
│  └─ record + Branch/PLU partial construction
├─ final in-memory output [PURE]
│  ├─ buildValidationV2_
│  ├─ aggregateAllSummary_
│  └─ jsonSafeForClient_
└─ error/promo repair [MIXED]
   ├─ resolveProjectPromoTypeForRecalculation
   └─ friendlyError_
```

The browser engine should accept one explicit object:

```text
calculateProject({
  targetRows,
  rawSources,
  masterRuntime,
  project: { id, promoType, periodStart, periodEnd },
  clock
}) -> { records, partials, summary, validation, warnings, stats, meta }
```

It must not know about `google.script.run`, Spreadsheet ranges, Drive files,
locks, progress caches, DOM nodes, or `state`.

## 8. Persistence field classification

Classification meanings:

- **HISTORICAL_REQUIRED**: required to reopen and continue a supported workflow.
- **SESSION_ONLY**: full calculation/source detail intentionally ends with the
  active browser session.
- **DERIVABLE**: should be reconstructed from retained values or compact
  Branch + PLU metadata, not stored per store.
- **LEGACY_COMPATIBILITY**: read for old projects/endpoints during migration but
  should not be written into the new snapshot.
- **UNKNOWN / NEEDS REVIEW**: current UI or diagnostics use it, but the business
  requirement does not yet justify permanent per-store storage.

### Project record schema: all 76 fields

| # | Field | Classification | Current historical dependency / decision |
| ---: | --- | --- | --- |
| 1 | RecordID | HISTORICAL_REQUIRED | stable record identity, Save diff, audit, SND |
| 2 | Branch | HISTORICAL_REQUIRED | Review grouping, SND key, Resume/export |
| 3 | KdStore | HISTORICAL_REQUIRED | record/SND identity and store review |
| 4 | NamaStore | HISTORICAL_REQUIRED | human review and SND double-check |
| 5 | PLU | HISTORICAL_REQUIRED | product grouping, SND key, Resume/export |
| 6 | Product | DERIVABLE | retain once in Branch + PLU/product metadata, not per store |
| 7 | RangeSales | HISTORICAL_REQUIRED | Review filters, area exports, Resume context |
| 8 | Jenis | SESSION_ONLY | formula/detail/export intermediate; historical Calculation Detail is out of scope |
| 9 | Type | SESSION_ONLY | calculation/detail attribute |
| 10 | SPD | SESSION_ONLY | Range Sales/formula source; result rank is already fixed |
| 11 | HK | SESSION_ONLY | calculation/detail source |
| 12 | TanggalBuka | SESSION_ONLY | calculation/detail source |
| 13 | ASQ | SESSION_ONLY | calculation input/detail |
| 14 | ContAsqPct | SESSION_ONLY | calculation input/detail |
| 15 | TargetQtyCabang | DERIVABLE | retain once per Branch + PLU; never sum store copies |
| 16 | TargetQtyToko | SESSION_ONLY | calculation input/detail |
| 17 | NPlusContrib | SESSION_ONLY | calculation intermediate |
| 18 | MatrixNPlus | SESSION_ONLY | calculation intermediate |
| 19 | DeviasiPct | DERIVABLE | derive from retained totals and branch Target Qty |
| 20 | Gap | DERIVABLE | derive only when Target OGM exists; otherwise `-` |
| 21 | C2 | DERIVABLE | retain once in compact Branch + PLU/product metadata |
| 22 | NPlusCalculated | HISTORICAL_REQUIRED | immutable calculated checkpoint |
| 23 | NPlusFinal | HISTORICAL_REQUIRED | active final value |
| 24 | Adjustment | DERIVABLE | `NPlusFinal - NPlusCalculated`; audit remains authoritative |
| 25 | Status | HISTORICAL_REQUIRED | record workflow state |
| 26 | Anomaly | DERIVABLE | presentation fallback from flags/rule explanation |
| 27 | IsWhAllocation | HISTORICAL_REQUIRED | Alokasi WH must remain zero and visible |
| 28 | AdjustmentReason | HISTORICAL_REQUIRED | review/audit explanation |
| 29 | FormulaVersion | DERIVABLE | project/snapshot header can carry one pinned version |
| 30 | RuleVersion | DERIVABLE | project/snapshot header/master fingerprint can carry it once |
| 31 | UpdatedAt | HISTORICAL_REQUIRED | record traceability/concurrency |
| 32 | UpdatedBy | HISTORICAL_REQUIRED | record traceability |
| 33 | DistributionType | HISTORICAL_REQUIRED | NASIONAL/TITIP workflow and gating |
| 34 | NPlusAfterReview | HISTORICAL_REQUIRED | SND Setting N+ input and Resume fallback |
| 35 | NPlusAfterSND | HISTORICAL_REQUIRED | Resume/final value after SND |
| 36 | ReviewStatus | HISTORICAL_REQUIRED | Pending/Resolved/Confirmed gating |
| 37 | SndAction | HISTORICAL_REQUIRED | Setting N+ / Alokasi WH history |
| 38 | SndMatchStatus | HISTORICAL_REQUIRED | SND workflow/result visibility |
| 39 | RuleBoundsJson | HISTORICAL_REQUIRED | historical Review warning/bound explanation |
| 40 | StaticFlagsJson | HISTORICAL_REQUIRED | unresolved anomaly semantics and Review display |
| 41 | RuleMatched | HISTORICAL_REQUIRED | exact rule trace shown in Review |
| 42 | RuleExplanation | HISTORICAL_REQUIRED | user-facing reason and double-check |
| 43 | TargetOGM | DERIVABLE | optional compact Branch + PLU TARGET metadata; blank stays blank |
| 44 | NPlusAdjusted | HISTORICAL_REQUIRED | Finalization/Resume choose adjusted value explicitly |
| 45 | OriginalNPlusFinal | LEGACY_COMPATIBILITY | formula-before-lower value; not required by supported historical flow |
| 46 | PreSndNPlusFinal | LEGACY_COMPATIBILITY | current code initializes/maps it but workflow uses AfterReview/AfterSND |
| 47 | CalculationWindowNasStart | SESSION_ONLY | detailed calculation trace |
| 48 | CalculationWindowNasEnd | SESSION_ONLY | detailed calculation trace |
| 49 | CalculationWindowTitipStart | SESSION_ONLY | detailed calculation trace |
| 50 | CalculationWindowTitipEnd | SESSION_ONLY | detailed calculation trace |
| 51 | CalculationWindowPromo | DERIVABLE | project PromoType |
| 52 | SourceRangeSales | SESSION_ONLY | source audit/detail |
| 53 | SourceJenis | SESSION_ONLY | source audit/detail |
| 54 | SourceType | SESSION_ONLY | source audit/detail |
| 55 | SourceSPD | SESSION_ONLY | source audit/detail |
| 56 | SourceHK | SESSION_ONLY | source audit/detail |
| 57 | SourceTanggalBuka | SESSION_ONLY | source audit/detail |
| 58 | SourceASQ | SESSION_ONLY | source audit/detail |
| 59 | SourceContAsqPct | SESSION_ONLY | source audit/detail |
| 60 | SourceTargetQty | SESSION_ONLY | source cell detail; Branch target is compact metadata |
| 61 | ClassificationSource | UNKNOWN / NEEDS REVIEW | useful diagnostic text; exact classification result is already retained |
| 62 | Buyer | HISTORICAL_REQUIRED | Product Review filters/grouping |
| 63 | Kategori | HISTORICAL_REQUIRED | Product Review filters/grouping |
| 64 | SubKategori | UNKNOWN / NEEDS REVIEW | displayed/enriched but not a current gate |
| 65 | Divisi | HISTORICAL_REQUIRED | Product Review filters/rule context |
| 66 | Prinsipal | UNKNOWN / NEEDS REVIEW | descriptive enrichment only in current workflow |
| 67 | Tag | UNKNOWN / NEEDS REVIEW | exact tag useful for audit; resolved warning is retained in flags |
| 68 | TargetBranch | DERIVABLE | compact Branch + PLU metadata/branch alias |
| 69 | MasterRangeSales | SESSION_ONLY | project-wide calculated Range Sales is authoritative |
| 70 | MasterAreaToko | UNKNOWN / NEEDS REVIEW | display diagnostic; DistributionType is authoritative snapshot |
| 71 | CalculationWindowStart | UNKNOWN / NEEDS REVIEW | used by historical period display/export filename; could live in Branch + PLU metadata |
| 72 | CalculationWindowEnd | UNKNOWN / NEEDS REVIEW | same as start |
| 73 | PeriodRuleKey | LEGACY_COMPATIBILITY | detailed trace; not required for historical workflow continuation |
| 74 | ProductMasterFound | DERIVABLE | persist validation blocker summary/diagnostic instead of every row |
| 75 | RangeSalesRank | SESSION_ONLY | calculation detail/sort; bucket remains persisted |
| 76 | RangeSalesMethod | DERIVABLE | pinned snapshot/engine version states `SPD_40_40_20` once |

The UNKNOWN rows need a product decision before the new snapshot header is
frozen. They do not block extracting the engine.

### Compact Branch + PLU metadata

| Field | Classification | Decision |
| --- | --- | --- |
| ProjectID | DERIVABLE | sheet/project identity, retain in section header for validation |
| Branch | HISTORICAL_REQUIRED | metadata grain |
| TargetBranch | HISTORICAL_REQUIRED | TARGET lookup/alias proof |
| PLU | HISTORICAL_REQUIRED | metadata grain |
| Product | HISTORICAL_REQUIRED | product description without per-store repetition |
| TargetQty | HISTORICAL_REQUIRED | one RAW Branch target, never summed across stores |
| TargetOGM | HISTORICAL_REQUIRED | optional TARGET value; blank is valid/non-blocking |
| C2 | HISTORICAL_REQUIRED | Review summary/rule context |
| UpdatedAt | HISTORICAL_REQUIRED | snapshot traceability |

### PROJECTS schema

| Classification | Fields |
| --- | --- |
| HISTORICAL_REQUIRED | `ProjectID`, `PromoName`, `PeriodStart`, `PeriodEnd`, `Status`, `ProjectStage`, `ConsolidationStatus`, `SndStatus`, `ResumeStatus`, `FinalStatus`, `FormulaVersion`, `RuleVersion`, `CreatedAt`, `LastUpdated`, `CreatedBy`, `LastUpdatedBy`, `PromoType`, `ResumeGeneratedAt`, `ExportGeneratedAt` |
| DERIVABLE / denormalized list index | `TotalRecords`, `TotalStore`, `TotalPLU`, `TotalBranch`, `Normal`, `NeedReview`, `Adjusted`, `Finalized`, `ReviewProgress`, `NPlusCalculated`, `NPlusFinal`, `NPlusChange`, `FinalizationProgress`, `NationalRecords`, `TitipRecords`, `UnclassifiedRecords`, `SndTotalFeedback`, `SndMatched`, `SndUnmatched`, `SndDuplicate`, `SndConflict`, `FinalizationBlockedReasons`, `TargetOGMReady`, `RawComplete`, `CalculationComplete`, `AllReady`, `ClassificationComplete`, `ValidationBlockingCount`, `UnresolvedAnomalyCount`, `AdjustmentCount` |
| LEGACY_COMPATIBILITY | `TargetFileId`, `RawFileIds`, `CalculationSourceFileId`, `CalculationSourceUpdatedAt` |

Derived PROJECTS fields should remain stored as a lightweight list/index for
fast project history, but the snapshot/ledger is the source used to verify them.
`TargetOGMReady` must not become a Finalization blocker; only malformed numeric
Target OGM is an error. A legitimately blank value remains non-blocking.

### Shared durable ledgers

All AUDIT_LOG fields are HISTORICAL_REQUIRED:
`Timestamp`, `ProjectID`, `RecordID`, `User`, `Field`, `OldValue`, `NewValue`,
`Delta`, `Action`, `Reason`, `FormulaVersion`, `RuleVersion`, `PreviousStatus`,
`NewStatus`.

All SND_FEEDBACK fields are HISTORICAL_REQUIRED because they prove uploaded
batches, latest-batch matching, processed actions, and the user's requested
double-check history: `ProjectID`, `FeedbackID`, `UploadedAt`, `Branch`, `Store`,
`PLU`, `SndAction`, `RawValue`, `MatchStatus`, `RecordID`, `ProcessedAt`,
`ProcessedBy`, `FeedbackArea`, `SourceFileName`, `UploadBatchID`, `MatchLevel`,
`MatchedStoreCount`, `MatchNote`.

The five legacy CLASSIFICATION fields (`Branch`, `Store`, `DistributionType`,
`UpdatedAt`, `UpdatedBy`) are LEGACY_COMPATIBILITY. Active classification comes
from REKAP TOKO. The chunked MASTER_DATA schema is also LEGACY_COMPATIBILITY;
active masters are named sheets and should remain server-owned configuration.

## 9. Historical feature dependency matrix

| Feature after reopen | Required data | Supported target behavior |
| --- | --- | --- |
| Project list / Overview | PROJECTS index, store snapshot totals | Full |
| Review list and filters | identity, area, Range Sales, product dimensions, calculated/final/review values, warnings | Full |
| Confirm Reviewed / adjustment | RecordID, calculated/final/adjusted values, review status, reason, audit | Full |
| Target OGM / Gap / Deviasi | compact Branch + PLU Target OGM and totals | Full; blank Target gives `- / - / -` |
| SND upload/match | Branch + Store + PLU + area, latest feedback batch | Full |
| SND process | AfterReview/Adjusted/Calculated fallback, action/status, WH flag | Full and idempotent |
| SND history/double-check | SND_FEEDBACK ledger + snapshot action/final | Full |
| Resume | branch/product/area and AfterSND -> AfterReview -> Adjusted -> Calculated fallback | Full |
| Finalization | classification/review/SND/resume/project gates and final values | Full; missing Target OGM non-blocking |
| Lightweight workflow export | snapshot + compact metadata | Full for retained fields |
| Full Calculation export | full session state | Current session only |
| Calculation Detail / formula intermediates | RAW/source/intermediate fields | Intentionally unavailable historically |
| Recalculate from archived source | TARGET + RAW source archive | Intentionally removed from new historical contract; user supplies source again |
| Old projects | 76-column sheet + optional CALC_META/source archive | Dual reader remains until migration retirement |

## 10. Frontend state and presentation boundary

Keep these outside the pure engine:

- `state.rows`, `state.branchRows`, `state.branches`, filters, sort, paging,
  selection, dirty/save state, audit drafts, and current project state;
- `mapServerRecordToClientRow` / `mapRowToServerRecord` compatibility adapters;
- Overview, Review, Matrix, Product Review, Calculation Detail, SND, Resume,
  Finalization, History, and download renderers;
- DOM virtualization, search debounce, busy states, progress text, modals, and
  event handlers.

The browser engine should return canonical server-shaped records first. Reuse
the existing mapper so calculation migration does not simultaneously change the
presentation model. A later commit may remove the word “Server” from that mapper
only after differential fixtures pass.

## 11. Server infrastructure boundary

Keep server-side:

- Spreadsheet ownership and master reads;
- PROJECTS, AUDIT_LOG, SND_FEEDBACK, and snapshot writes;
- Drive source/legacy compatibility readers during transition;
- `PropertiesService` configuration and save-session tokens;
- `LockService` around concurrency-critical workflow writes;
- user identity via `Session`;
- finalization enforcement and workflow authorization;
- export generation that explicitly targets Spreadsheet/Drive.

Remove from the initial Calculate critical path after browser cutover:

- CacheService progress transport and polling;
- source chunk upload and temporary Drive staging;
- server result compaction/gzip/staging/chunk retrieval;
- server-side formula execution;
- calculation-source archive creation;
- conditional historical PromoType write-back.

## 12. Migration risks and required controls

| Risk | Why it matters | Control before cutover |
| --- | --- | --- |
| Formula drift | duplicated browser/server engines could diverge | one extracted pure source plus golden differential fixtures for every field |
| Target Qty regression | summing repeated store values changes deviation/lower behavior | explicit invariant tests for one repeated Branch + PLU target and inconsistent-source warning |
| Target OGM regression | zero/default substitution changes Review and Finalization | fixtures for blank, zero, and numeric Target OGM; blank renders `-` and never blocks |
| Sort/tie determinism | Range Sales 40/40/20 rank uses ordering/ties | fixed comparator fixtures across Node, Apps Script V8, Chrome; avoid locale-dependent defaults |
| Date/timezone differences | browser timezone can differ from Apps Script project timezone | normalize project dates as date-only Asia/Jakarta inputs; compare period windows |
| Browser memory | TARGET/RAW + parsed records + UI state coexist | profile 1k/5k/15k and avoid duplicate deep copies; release workbook objects after normalization |
| Master staleness | browser runtime can outlive a master edit | version/fingerprint every runtime and show loaded time; explicit reload |
| Master exposure | rules/master subsets move to client | send only calculation-required fields; confirm deployment access model |
| Session loss | detailed calculation is intentionally ephemeral | clear warning, dirty indicator, unload protection; Save preserves workflow snapshot only |
| Save payload/RPC limits | one giant RPC can still fail with HTTP 0 | compressed snapshot endpoint with a tested direct limit and at most a small fallback chunk count |
| Snapshot concurrency | stale browser could overwrite a newer save | expected project version/lastUpdated and idempotency token checked inside short lock |
| Historical blank fields | old renderers coerce blank to zero | explicit historical-mode capability flags and blank-safe render tests |
| SND/finalization authority | browser state cannot be trusted for gates | keep matching/process/finalization enforcement on server and reread snapshot under lock |
| 20M cell limit | legacy/output sheets still consume workbook capacity | one compact sheet per new project; inventory/retire derived output sheets separately after approval |
| Rollback incompatibility | new snapshot may not satisfy old code | schema version, dual reader, server engine fallback, no destructive old-sheet migration initially |

## 13. Proposed commit sequence

Each commit should be locally validated and independently revertible.

1. **test: add browser-engine characterization fixtures**  
   Freeze TARGET/RAW/master fixtures for blank Target OGM, repeated Target Qty,
   all promo/area/range cases, lower rule, upper warning, conflicts, and SND-ready
   output. Assert current server engine results field by field.

2. **refactor: extract pure calculation engine without changing callers**  
   Move only the PURE functions and one orchestration function into a testable
   browser-compatible source. Keep `runProjectCalculation` calling it on the
   server. No formula edits.

3. **feat: expose versioned compact master runtime**  
   Add one server endpoint that bulk-reads/parses masters and returns a compact
   DTO plus fingerprint. No calculation move yet.

4. **test: compare browser and server calculation engines**  
   Run both paths against 1k/5k/15k fixtures. Compare records, warnings,
   validation, partials, summaries, ordering, and missing/null/blank values.

5. **feat: run browser calculation behind a local feature flag**  
   Use existing file readers, the master runtime, and the extracted engine.
   Populate the existing mapper/state path. Retain the server path as fallback.

6. **perf: make browser calculation the default critical path**  
   Remove source/result/progress transport from the default path. Measure time
   from file selection to usable dashboard separately from Save.

7. **feat: introduce snapshot schema vNext in one project sheet**  
   Define STORE_SNAPSHOT and BRANCH_PLU_META sections, schema version, project
   version, and checksum. Write via one compressed request and a small number of
   contiguous `setValues()` calls.

8. **feat: add dual historical reader**  
   Read vNext first; retain the 76-column + CALC_META path for old projects.
   Return `historicalDetailAvailable:false` for vNext projects.

9. **refactor: point Review/SND/Resume/Finalization at snapshot context**  
   Preserve server gates, latest SND batch, audit, and idempotent writes. Add
   concurrency/version tests.

10. **perf: stop generating derived workbook/source outputs on Save**  
    Keep explicit exports only. Do not delete legacy outputs yet.

11. **cleanup: retire default server calculation transport**  
    Only after production-equivalent smoke tests and a rollback window. Keep a
    tagged fallback release and legacy readers.

## 14. Rollback strategy

1. Keep a runtime feature flag choosing `BROWSER_ENGINE` or `SERVER_ENGINE`.
2. Keep the existing server calculation endpoints unchanged until browser
   differential tests and a production-equivalent soak period pass.
3. Stamp every result/snapshot with `snapshotSchemaVersion`, formula version,
   rule version, engine build, and master fingerprint.
4. Add the vNext writer; do not rewrite/delete old project or CALC_META sheets.
5. Use a dual reader: vNext snapshot first, legacy schema second.
6. Reject unknown snapshot versions without modifying data.
7. Use idempotency tokens and optimistic project version checks so retrying Save
   cannot duplicate audit/SND effects.
8. If browser results differ, flip the flag back to the server engine. New
   snapshots remain readable because persistence is versioned independently.
9. If snapshot writes fail, retain dirty browser state and allow retry; never
   report a committed save as lost.
10. Delay physical cleanup of legacy source archives, CALC_META, CALC/ALL/NAS/
    TITIP/RESUME sheets until a separate, explicitly approved migration.

## 15. Acceptance gates before implementation can remove the old path

- Exact result equality for all formula, Range Sales, period, classification,
  rule, warning, review-initialization, and summary fields on frozen fixtures.
- 1k, 5k, and 15k browser measurements for parse, engine, mapping, first usable
  dashboard, memory, and DOM rows.
- No network request between master-runtime completion and dashboard readiness.
- New Save uses a bounded small number of Spreadsheet writes independent of
  record count, apart from a documented fallback forced by Apps Script payload
  limits.
- Historical Review, SND, Resume, Finalization, audit, and lightweight export
  pass; historical Calculation Detail explicitly reports unavailable.
- Blank Target OGM remains `- / - / -` and does not block Finalization.
- Pending Review, classification, required SND, unresolved SND, and Resume gates
  remain enforced on the server.
- No `clasp push`, deployment, remote write, or destructive schema migration is
  part of the audit or extraction commits.
