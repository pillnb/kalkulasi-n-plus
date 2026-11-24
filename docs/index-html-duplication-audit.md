# Index.html and duplication audit

## Scope and evidence

This audit describes the checked-in application source at the time of this
report. The machine-readable AST inventory is
[architecture-audit-current.json](./architecture-audit-current.json).

The inventory parses all inline JavaScript in `Index.html`, records function
source locations, public definitions, references captured from `window`,
event/observer registration sites, and SHA-256 fingerprints of function bodies.
The measurements below are source facts; fingerprints and repeated names are
leads for review, not proof that behavior is redundant. A repeated body can have
different callers or state contracts, and a public assignment can intentionally
dispatch to a compatibility path.

The older [architecture audit](./architecture-refactoring-report.md) and its
before/after inventories describe an earlier snapshot. They report 13 inline
scripts; the current file contains 17. Do not use the older zero-collision
summary as evidence about today's source.

## What the app needs to run

- Apps Script `doGet()` evaluates the `Index` HTML template and serves the
  application. Server operations are exposed through Apps Script RPCs in
  `Code.js`; browser calculation helpers are in `CalculationCore.js`.
- The HTML owns 11 navigation actions and their views, upload controls, review
  workspaces, project workflows, and dialogs.
- There are 17 inline JavaScript blocks and 18 style blocks in the current HTML.
  Bootstrap and Bootstrap Icons are external stylesheets. SheetJS is loaded
  on demand for spreadsheet input/output.
- Inline markup handlers, Apps Script callback names, DOM IDs, script ordering,
  state transitions, and old-project fallbacks are runtime contracts. A
  zero-reference result from a static parser is not enough to delete a public
  function.

## Current measurements

| Measure | Current source |
|---|---:|
| `Index.html` physical lines | 26,292 |
| `Index.html` bytes | 1,065,105 |
| Inline JavaScript blocks | 17 |
| AST functions including callbacks | 1,625 |
| Named/assigned AST functions | 797 |
| Public names with multiple definition sites | 0 |
| Captures of existing `window` properties | 2 |
| Event/observer registration sites | 43 |
| Exact function-body fingerprint groups, including callbacks | 53 |
| Exact fingerprint groups with multiple named functions in `Index.html` | 1 |
| Duplicate literal HTML `id` attributes | 0 |

The function and fingerprint counts include callbacks and are not counts of
business features. Repeated helper bodies with the same fingerprint are listed
in the JSON inventory.

## Evidence-ranked findings

### Work completed: public handlers and compatibility paths

The public handler layering has been removed. The active source now has one
public assignment each for `resumeProject`, `saveProjectManually`,
`selectReviewProductV58_`, `selectMultiProductV84_`,
`confirmAllRemainingProjectV38_`, `confirmResetSession`, and
`renderProjectsList`; the AST reports no repeated global definition sites.

Resume has one implementation. Supported snapshots use lazy product loading;
older snapshot formats use the `loadProjectData` response within that same
handler and share the same state setup, metrics, and UI lifecycle. The obsolete
chunked browser loader and the separate baseline Resume handler were removed.
Save, product selection, bulk acceptance, and reset also no longer call
registered `Base` handler copies; each public handler owns its active flow,
branching to the current save service or lazy-project RPC only when needed.
The overwritten project renderer was removed after its callback was changed to
resolve `window.renderProjectsList` at invocation time.

Since the preceding snapshot, this pass removed **353 physical lines** and
**21,211 bytes** from `Index.html` (about **1.3% of lines** and **2.0% of
bytes**). It also removed one inline script and 31 AST function entries. This
is measurable but not a large overall reduction; most of the file is still
application UI, styling, and distinct behavior rather than duplicate fallback
implementations.

### Work completed: shared helpers and Review resolution

Identical helpers for status normalization, rounding, nullable numbers, flags,
row keys, key decoding, formatting/escaping, element lookup, and lazy-project
state now use `reviewSharedV1_`. Existing tests cover null, zero, invalid
values, failed decoding, lazy state, and historical loading.

The Review modules shared the same resolved-state rule. A single helper now
defines `RESOLVED`, `CONFIRMED`, `ADJUSTED`, and `FINALIZED`; the V91 workbench
keeps its pre-existing special case that a missing row is treated as resolved.
The Review pending predicates were not collapsed: the Product Review Board
includes C2/SND conditions and special anomaly-flag handling, while earlier
modules retain fallbacks for script initialization order. The older
`isReviewResolvedV38_` also intentionally uses a narrower rule than the
cross-module resolved predicate. The save-summary projection in `Index.html`
has a separate persisted-count contract and is not a UI predicate.

The refreshed AST inventory still reports 53 repeated-body groups, but only
one group contains multiple named functions in `Index.html` (two local
test-oriented functions). The rest are callbacks or tiny scope-local patterns;
they are not evidence of duplicate business rules. Further consolidation
requires proving equivalent callers and edge-case behavior rather than
reducing the fingerprint count alone.

## Deletion and consolidation proof requirements

Before removing a function or branch:

1. Enumerate static references, HTML inline-handler strings, DOM IDs, event
   registrations, delayed callbacks, Apps Script RPC names, and persisted/
   serialized references.
2. Identify state reads/writes, server calls, return/throw behavior, error UI,
   and sequencing. The changed entry point must preserve each required effect.
3. Keep old-project and lazy-project paths separate in behavioral fixtures until
   the old path is proven obsolete by an explicit compatibility decision.
4. For a merge, compare input edge cases and outputs with differential tests;
   verify live and historical workflows, cancellation, failure, retry, and
   unsaved-state behavior.
5. Remove only private code with no references after recursively removing its
   proven-unreachable callers. Never delete a public handler based only on
   static reference counts because markup and Apps Script can invoke it
   indirectly.
6. Require one assignment site per public handler, no capture of prior public
   handlers, unchanged required DOM/API contracts, and passing `npm test` and
   `npm run test:dashboard`. Follow with a test deployment for Apps Script
   callbacks, real spreadsheets, and old project snapshots.

## Meaning of “no duplication”

Literal zero repeated lines, callbacks, or equivalent tiny expressions is not a
safe or useful application invariant. The enforceable target is:

- one active public definition for each handler;
- one implementation of each shared business rule and conversion policy;
- no parallel implementation that differs only by copy/paste;
- explicit, minimal compatibility adapters for behaviors that must remain;
- no dead private code without a documented reason.

Meeting that target is a behavior-preserving refactor, not a bulk deletion or a
file split. File extraction into included Apps Script HTML files can improve
navigation later; it does not itself remove duplicate logic or reduce the
browser payload.
