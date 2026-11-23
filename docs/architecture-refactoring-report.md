# Architecture audit, change log and verification

Baseline: the working tree at the start of this task, captured before source edits
in `.refactor-baseline/architecture-v1`. It includes the previously authorized Save
V72 and live-session changes. Comparing against HEAD alone would incorrectly
attribute those earlier changes to this refactor. No push or deployment occurred.

## Deliverables

- Complete production frontend: [Index.html](../Index.html).
- Complete backend: [Code.js](../Code.js), the repository's existing Apps Script
  backend filename. Creating an additional `Code.gs` would duplicate definitions.
- Formula service: [CalculationCore.js](../CalculationCore.js).
- [Refactoring plan and behavioral map](architecture-refactoring-plan.md).
- Machine-readable inventories: [before](architecture-audit-before.json) and
  [after](architecture-audit-after.json).
- [Internal rename map](architecture-renames.json) and
  [removed private helpers with proof category](architecture-removed-private.json).
- Repeatable checks: `npm test`, or `npm.cmd test` in this Windows environment.

## Audit method and results

The AST inventory covers every inline script and both backend files, including
declarations, function expressions and anonymous callbacks. It records lexical
owners, parameter contracts, direct calls, selected DOM/platform effects, state
assignments, initialization registrations and body fingerprints. Named functions
inside different scopes are distinguished from repeated public definitions.

| Measure | Before | After |
| --- | ---: | ---: |
| Inline scripts | 13 | 13 |
| Frontend functions including callbacks and IIFEs | 1,334 | 1,294 |
| Named/assigned frontend functions | 665 | 643 |
| Repeated frontend global names | 15 | 0 |
| Captures of earlier public function implementations | 13 | 0 |
| Capture of the already-canonical dashboard renderer | 1 | 0 |
| Module-object dependencies | 2 | 2 |
| Event/observer registration call sites | 23 | 23 |
| Frontend source lines | 24,396 | 23,318 |
| Frontend bytes | 855,751 | 822,730 |
| Repeated backend global names | 0 | 0 |

The retained dependencies are module objects `sessionWorkflowV55_` and
`productReviewBoardV57_`, each published once. They are not previous versions of
an overridden function. Backend and calculation sources remain unchanged from
this task's baseline; their existing domain separation and formula ownership did
not require another rewrite.

### Definition collisions and wrapper chains

All 15 repeated names and their source locations appear in the before inventory.
The changes are:

| Public entry point(s) | Before | After |
| --- | --- | --- |
| `renderReviewTable` | Uncaptured original dispatcher plus active component renderer | One component renderer; calls dashboard directly, then preparation, queued decision UI, board controls and workbench |
| `saveProjectManually` | Uncaptured V7 declaration overwritten by Simple Save alias | One active Simple Save alias; legacy backend endpoints remain available |
| `sortProductReviewRowsV22_` | Sort implementation captured by draft-restoration wrapper | One function: sort state, legacy card render, deferred draft restoration |
| `downloadStageExcelV13_` | Earlier global captured by later NAS/TITIP override | One dispatcher with a named `stageExporters.downloadStandard` service for other stages |
| `runConsolidation`, `uploadSndFeedbackFile`, `runSndMatch`, `runSndProcess`, `renderSndFeedbackView`, `markSndNotNeeded` | Live-session handlers captured earlier global handlers | One handler each, explicitly selecting live-session logic or `historicalProjectWorkflow` |
| `finalizeReviewed`, `renderResumeBranchView`, `confirmResumeBranch`, `renderFinalizationView`, `finalizeProjectNow` | Live-session handlers captured historical globals | One handler each, retaining named historical service operations and forwarding semantics |

`refreshReviewMutationV44_` and `resumeProject` already had one active assignment
in the actual baseline. Their business behavior was preserved. Review refresh
still invalidates the board cache before refreshing views, returns the original
refresh result, and queues the workbench update afterward.

The historical service contains the original bodies in their original closures.
It does not discover/capture the current public handler, build a wrapper chain,
or replace a public handler after initialization. The exported handlers keep
their names, argument order, promises/return values and `this` forwarding.

### Duplication versus compatibility

- **Accidental complexity removed:** captures of overwritten globals, superseded
  initial Review/Save bodies, sorting's nested wrapper and inaccessible private
  frontend Save implementations.
- **Intentional compatibility retained:** historical SND/Resume/Finalization,
  old snapshot readers, public versioned callbacks, export schemas and backend
  Save endpoints. There is no data migration.
- **Explicit composition retained:** dashboard, legacy Product Review, drafts,
  decision controls and the current workbench have different responsibilities.
  Their ordering and timer callbacks remain observable through DOM observers.
- **Legitimate locals retained:** helpers with similar names in separate closures
  are not considered duplicate globals.
- **Exact-body candidates:** the inventory reports 58 frontend identical-body
  groups before and 57 after, 17 backend groups and 4 core groups. Many are small
  callbacks/accessors. Identical text alone does not establish equivalent owners,
  defaults, side effects or contracts, so these counts are not claims of remaining
  duplicated business rules.
- **Different numeric/escaping policies retained:** nullable numbers, zero-default
  numbers, nonnegative rounded quantities, HTML attribute escaping and serialized
  output are not merged merely because they look similar.

Eighteen private declarations were removed iteratively only after lexical scope
analysis found zero references. There is no `eval`/`Function` construction in the
frontend that could reach those local bindings by name. Removing an inaccessible
caller exposed its now-inaccessible collector/polling helpers. No unreferenced
public API was deleted on that basis. The removed original global Review and Save
bodies were overwritten without captures before deferred UI handlers could run.

### State, events, DOM and coupling

The existing `state` object remains the application state contract. Live session,
historical project and Review selection/cache state are distinct representations,
not interchangeable stores. This refactor changes their dispatch dependencies;
it does not redesign persisted structures or rewrite their mutation policies.
Save revision/dirty tracking, session reset/resume hooks and review cache
invalidation retain their original ordering.

The 23 listener/observer registration expressions, including callback bodies and
options, match the baseline after internal renames. Matrix click/scroll bindings
use node/dataset guards; replacement nodes receive new bindings. Product draft
observers and staged DOMContentLoaded timers are retained, because combining them
without browser coverage would alter timing and observer-visible behavior.

Some Review renders intentionally execute the legacy Product section before the
current workbench replaces its contents. Draft restoration and decision-state
callbacks depend on this sequence. That sequence is now explicit in the canonical
renderer, rather than hidden behind captures. This is a documented compatibility
composition, not evidence that every repeated DOM write is removable.

There is no remaining captured-handler cycle. Deferred render/poll/observer flows
still exist. The inventory's direct call lists are a navigation aid, not a proof
that arbitrary dynamic property calls or all asynchronous cycles are absent.
Large serializers, SND match/process operations and the pure calculation loop
remain identifiable functions; they were not split merely to meet a line limit.

### Configuration and responsibility boundaries

Frontend boundaries are explicit services for historical workflow, stage export,
Review summary/selection/grouping, HTML construction, UI mutations and rendering.
Forty-three internal helper/local-binding rename entries describe the workbench
without patch-version names; two of those helpers were subsequently proven
unused and removed. Public versioned names remain compatibility contracts.

Backend responsibilities remain in their existing domain sections:

| Responsibility | Main entry points/helpers |
| --- | --- |
| Database/schema access | `getDb_`, schema/header helpers |
| Project API and history | project CRUD, `loadProjectData` |
| Calculation I/O | server calculation orchestration; pure formulas in CalculationCore |
| Review/workflow gates | project summary and Finalization checks |
| SND and Resume | matching, processing and branch summaries |
| Persistence | Simple V72 staging/commit, external-file resolver, legacy snapshot readers |
| Infrastructure | locks, audit serialization, friendly errors |

Formula/version constants shared by old and new storage contracts are retained;
display labels and persisted schema identifiers are not treated as duplicated
validation logic. No formula, threshold, sheet layout or RPC signature changed.

## Verification

### Verified by automated tests

`npm.cmd test` passes. The suite includes:

- **91 frozen characterization scenarios**, captured from the pre-edit working
  tree: historical workflow routing, no-project/dirty/busy/cancel/error cases,
  successful Resume/checklist reads, stage workbook contents/filenames, sort state
  and timer scheduling. Navigation and Google/XLSX service boundaries are mocked.
- **1,265 function bodies/contracts** match the baseline AST after documented
  internal renames. Historical service bodies are included, not exempted along
  with their public dispatchers.
- **Review composition:** immediate/deferred component ordering and cache invalidation.
- **Live session:** Consolidation, SND matching/processing, Resume, Finalization
  gates, immutable calculated values and unsaved-state transitions; 102,372-row index.
- **Product Review:** 180 products / 100,800 rows, category precedence, C2 modes,
  audit entries and immutable calculated values.
- **Calculation:** 19 frozen scenarios and exact server-wrapper/pure-core parity.
- **Save:** actual inline script scopes and progress renderer, 102,372-row transfer,
  duplicate-click/error/retry handling, local/external storage round trips,
  capacity fallback, commit rollback and cleanup.
- **Legacy persistence:** 47-field serialization, contiguous writes and compact
  Branch/PLU metadata fixtures.
- Syntax validation of all 13 inline scripts and both backend files.

### Verified by static/source checks

- No repeated frontend or backend global definitions, including bare-identifier
  assignments; no captures of prior public handlers.
- No zero-reference private function declarations remain in the frontend.
- Page markup, ordered page styles, runtime-generated style payloads, listener
  registration expressions and public global names match the captured baseline.
  Markup comparison ignores comments/whitespace and extracts CSS separately;
  empty CSS rules are treated as no-ops. Runtime CSS may live in inert `<template>`
  elements instead of JavaScript template literals, while its payload and
  insertion point before the original body styles are checked explicitly.
- Backend and CalculationCore sources match the baseline (line-ending normalized
  in the reusable test). Formula ownership and storage contracts are preserved.
- `git diff --check` passes.
- `.claspignore` admits only `Index.html`, `Code.js`, `CalculationCore.js` and
  `appsscript.json`. Its patterns were checked with the installed clasp matcher,
  including baseline copies, reports and fixture paths. The interactive
  `clasp status` invocation did not return and was stopped; no remote operation
  was performed. Pattern semantics follow the [clasp configuration documentation](https://github.com/google/clasp/blob/master/docs/config-files.md).

The older `run-refactor-checks.cjs` suite compares against historical Git commits
predating authorized Save/session changes. It is retained for historical use.
The Product Review behavioral test now imports a standalone frontend loader so
it can run against the current baseline without an unrelated old-markup assertion.

### Requires manual testing in an Apps Script deployment

Automated fixtures do not establish complete browser/deployment correctness.
Before production rollout, use a test deployment to exercise:

1. Every navigation button, Review matrix/product mode, filters, sorting, dialogs,
   scrolling, group expansion, preview/apply/accept actions and delayed target load.
2. TARGET/RAW/SND file input and parsing with real XLSX files and browser FileReader.
3. Calculation results for representative real branches against the prior deployment.
4. Save, reload and resume local-sheet and external-file projects, including historical
   projects, adjustment history and a failed/aborted save.
5. Consolidation, SND required/not-required, match/process, Resume confirmation,
   blocked and successful Finalization, and generated Excel files.
6. Live spreadsheet/Drive permissions, quota failures and asynchronous callback timing.

The earlier horizontal-scroll request was not included: this later task explicitly
requires unchanged UI/UX. This refactor does not claim to fix that separate layout
issue or to remove every remaining domain-level complexity in the application.
