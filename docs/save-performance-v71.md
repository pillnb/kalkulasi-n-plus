# Simple Save V71

The capacity behavior below describes V71. The current V72 adds a dedicated
project spreadsheet fallback; see [Save capacity V72](save-capacity-v72.md).

The active Save handler still uses the V70 endpoints and six-column snapshot
layout. Its transfer/commit implementation now reports `NPLUS_SIMPLE_V71`.
Update Code.js and Index.html together. This change has not been deployed.

## Performance changes

For 102,372 records, baseline upload uses 21 batches of up to 5,000 rows.
The smaller batches reduce the amount of browser-side row serialization and
the size of each Apps Script request. This increases RPC count; actual latency
depends on the deployed spreadsheet and should be measured there.

New V80 baseline rows encode repeated context property names with short
versioned keys and store flags/rule bounds as nested JSON values rather than
escaped JSON strings. Historical loading expands this representation; existing
V78 context JSON remains readable.

- Preparation creates an empty six-column staging sheet. It neither clears the
  entire existing project sheet nor scans workbook capacity or legacy outputs.
- All baseline writes and sheet growth occur outside ScriptLock. The browser
  yields and updates visible progress every 500 collected records, then reports
  that it is waiting for server confirmation while each batch is written.
- Target and override sections are written in one batch instead of four writes.
- Finish updates the manifest and flushes the staging data before commit. Under
  the lock it revalidates the session, project status and previous sheet/Drive
  reference, renames sheets and updates the project registry.
- Backup and old Drive cleanup happen after the success response. Pending jobs
  are retained and retried by cleanup after the next successful Save.
- The console logs `[SAVE SIMPLE V71]` with begin, upload, finish and total times.

The full baseline is still sent on every Save. This version does not implement
incremental baseline reuse. The older V66 performance report/test describes a
different implementation and is not the active V71 acceptance test.

## Data handling and limits

Abort removes only its staging sheet. A failed upload, insufficient staging
capacity or registry update preserves the previous committed project sheet.
Concurrent Save for the same project is rejected; locked projects and replaced
tokens are checked again inside commit. A staging session with no server
activity for 10 minutes is reclaimed on the next Save attempt; recent sessions
remain protected from concurrent attempts. Reclamation is limited to that
project and does not scan the workbook.

A successful Save temporarily requires room for the previous and new snapshots.
If there is insufficient space, Save fails without clearing the old snapshot.
Cleanup may be delayed if the browser closes before sending its cleanup RPC.
Legacy derived output sheets are not automatically deleted on this Save path.

The storage layout is unchanged: detailed anomaly/review context and audit
history limitations from the existing V70 format are not resolved here. New
audit entries are no longer incorrectly marked as persisted by this Save.
Edits that call markProjectDirty during Save remain dirty afterward.

## Validation

Run `npm test` (or `npm run test:save`) before releasing changes to Save.

- `node scripts/check-simple-save-ui.cjs`: loads every inline script with its
  original scope and executes the active Save handler, real progress renderer,
  button/status helpers and RPC bridge against a minimal DOM and mocked Apps
  Script service. Covers 102,372 rows, progress through 100%, begin/upload/finish
  failures, abort and retry. Static scope analysis checks unresolved identifiers
  throughout the Save script, including its legacy functions. Mutation checks
  verify detection of both a missing helper and the original cross-scope call.
  This test reproduced `formatElapsedV2_ is not defined` before the fix; Save
  now uses its own local `formatSaveElapsedV71_` helper. Earlier collector tests
  mocked the progress renderer and could not detect that missing dependency.
- `node scripts/check-simple-save-start.cjs`: 102,372 records collected and
  transferred in 21 batches, correct counts/values/summary, no animation-frame
  dependency, duplicate-click guard and initialization error handling.
- `node scripts/check-simple-save-storage.cjs`: full-size backend round trip,
  Target/override batch, no whole-workbook scans or clears, staging isolation,
  cell-growth failure, interrupted upload, commit rollback, locked project and
  replaced session rejection, deferred cleanup/retry and expired-session cleanup.
- Backend syntax, all inline scripts, and `git diff --check`.

Google Sheets/Apps Script calls are mocked in these checks. Measure actual
timings on the deployed application before claiming a wall-clock speedup.
