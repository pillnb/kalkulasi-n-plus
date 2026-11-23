# Architecture refactoring: current working-tree baseline

The baseline is the working tree captured in `.refactor-baseline/architecture-v1`,
not an old Git commit: it already contains Save V72, session workflow changes,
and partial Review-render consolidation. `architecture-audit-before.json` records
every function/callback, lexical owner, source location, calls, effects, state
writes, event registrations and body hashes across all three application files.

## Audit and behavioral mapping

There are 13 inline scripts, 1,334 frontend functions (665 named/assigned), 644
backend functions/callbacks and 155 calculation-core functions/callbacks. Counting
only declarations would produce different numbers. Fifteen frontend global names
have repeated definitions; neither backend file repeats a top-level definition.
Names repeated in different closures are recorded separately, not treated as
collisions. Identical bodies are candidates, not automatic deletion evidence:
empty error callbacks, trivial accessors and numeric conversions have different
contracts and callers.

| Entry point | Existing behavior, in order | Canonical design |
| --- | --- | --- |
| `renderReviewTable` | Dashboard (legacy product/matrix section), draft/filter preparation, deferred decision UI, board controls, current workbench | Explicit component calls; remove uncaptured obsolete initial table dispatcher |
| `refreshReviewMutationV44_` | Invalidate board cache, refresh overview/history/filters/context, defer workbench | Retain order and return value; descriptive component dependencies |
| `sortProductReviewRowsV22_` | Toggle sort state, render legacy product cards, defer draft restoration | One implementation with both responsibilities explicit |
| `downloadStageExcelV13_` | Normalize stage; NAS/TITIP uses range-based serializers; other stages use Calculation/ALL/Resume serializers | Named stage-export service, one public dispatcher; preserve existing messages and workbook layouts |
| `runConsolidation`, SND upload/match/process/render/mark-not-needed | Choose browser session when live; otherwise call prior server-backed historical workflow with original arguments and receiver | Named historical workflow service; one public implementation per operation, no capture of prior globals |
| `finalizeReviewed`, Resume render/confirm, Finalization render/confirm | Choose live session or historical workflow; maintain gates, confirmations, dirty state and async return values | Same explicit historical service and canonical entry points |
| `saveProjectManually` | Final alias selects Simple Save V72; earlier V7 body is overwritten with no captured dependency | Remove only inaccessible earlier body; retain active aliases and server compatibility endpoints |

`resumeProject` already has one active implementation. No extra wrapper is
removed on the basis of the example counts in the request. Save/load formats,
server endpoints, old snapshot readers, numeric policies, N+ formulas and all
historical fallbacks remain unchanged. Backend services are already organized by
domain and CalculationCore owns the extracted formulas; do not rewrite those
services simply to create a backend diff.

## Controlled changes

1. Preserve baseline sources and execute the existing Save/session/Review suite.
2. Introduce small, explicit contracts for historical workflows and stage export.
   Implementations register once; they never capture or replace public handlers.
3. Consolidate sorting and remove the two proven overwritten, uncaptured bodies.
4. Give internal component dependencies descriptive names. Public versioned names
   remain where HTML callbacks, persisted contexts or API consumers use them.
5. Verify unchanged markup/styles, listener registration and calculation/backend
   source; compare behavior of changed dispatchers against the captured baseline.
6. Regenerate the inventory and require zero repeated public definitions and no
   captures of earlier public implementations. Document automated, static and
   deployment-only verification separately.

## Risks and mitigation

- **Closure access and startup order:** keep implementation bodies in their original
  closures and initialization positions. Preserve callbacks and timer ordering.
- **Historical/live divergence:** test both routes; retain `.apply(this, arguments)`
  forwarding where it existed rather than silently changing return/argument semantics.
- **UI and interaction regressions:** freeze HTML/CSS and generated markup contracts;
  preserve selector, handler and module-export names. The prior horizontal-scroll
  request is separate because this task explicitly prohibits visual changes.
- **Dynamic references:** expose existing public compatibility names once; do not
  delete unreferenced-looking public APIs merely because static analysis finds no caller.
- **External services:** mocks verify orchestration, not deployment permissions,
  Google quotas or real spreadsheet latency. Live smoke testing remains necessary.

The existing `npm.cmd test` suite passed before source changes. Legacy refactor
scripts anchored to older Git revisions are historical comparisons, not a valid
baseline for later authorized Save and session changes.
