# Save destinations: database and per-project spreadsheets

The database is explicitly configured in `Code.js` as
`1NUE5I30y2wZO2wQA_9Kc89bAFPsBZl_GvCwc9IEIIj0`.
`getDb_()` opens that ID for project creation, registry/master reads and project
registry updates.
It ignores the active spreadsheet and the old `BOUND_SPREADSHEET_ID` property.
Failure to access the configured file stops the operation.

Simple Save first stages in the configured database. If the workbook cell limit
prevents allocating the new snapshot (including metadata growth), Save creates
or reuses a dedicated `N Plus Project - <projectId>` spreadsheet and stages the
snapshot there. The database remains the source for project registry and master
data; each `PROJECTS` row stores `ProjectSpreadsheetId`,
`ProjectSpreadsheetUrl`, and `ProjectSpreadsheetSheetId`.

The previous snapshot stays active until the new snapshot is complete. Commit
updates the project registry pointer and then schedules the old snapshot for
cleanup. A failed commit restores the old registry pointer and preserves the
previous snapshot. On later saves, the existing project file is reused; if it
cannot hold both snapshots during staging, a new project file is created and
the link is rotated only after a successful commit. The database backup is
removed after the first successful external Save, releasing its allocated cells.

Historical external snapshots referenced by the legacy
`NPLUS_SIMPLE_FILE_V72_<projectId>` property remain readable. Their links are
copied into `PROJECTS` on the next successful Save. No bulk migration runs.
The project spreadsheet is created in the deploying account's Drive; the
individual project file still has Google's per-spreadsheet cell limit and
Drive/storage quotas apply.
Keep Code.js and Index.html on the same deployment. Incomplete/incompatible
sessions are rejected without changing the committed snapshot.

Validation uses mocked Google services: database selection with missing/wrong
active context and stale properties, project-ID sheet creation, 102,372-record
save/load, database and metadata cell-limit fallback, external history,
registry-link persistence, pointer failure rollback, abort and deferred cleanup.
Run `npm.cmd run test:save` on Windows.

The code must be pushed and the Apps Script web-app deployment updated before
this behavior applies live. `getDatabaseInfo()` reports the configured database
ID and URL. Local tests mock Google services; they do not verify live Drive
permissions, spreadsheet creation quotas, or the script deployment.

## Save and exports in the current dashboard

The current stored format is `NPLUS_SIMPLE_V82` (the same 12 BASE columns plus
TARGET and WORKFLOW sections). Repeated ContextJSON groups reference their first
BASE record within the same snapshot; SND feedback uses a compact value table
when smaller. V70/V73/V74/V78 and legacy compact contexts remain readable. Begin/Finish identify the storage behavior separately
as `PROJECT_FILE_FALLBACK_V79`. V80 upload negotiates `JSON_ROWS_V80`: at most
10,000 records and 4,000,000 serialized JSON characters per request. Dense
contexts split into smaller batches; older array uploads remain supported.
The progress label identifies whether chunks go to the database or a project
file. The completion banner offers **Buka spreadsheet project** for external
saves; PROJECTS retains the link after the banner disappears.

Registry rollback also covers a write that applies its patch and then throws.
A missing ProjectSpreadsheetSheetId is rejected; numeric sheet ID zero is valid.

Resume Excel uses the same active workflow readiness check and pivot as the
visible Resume preview. Unsaved changes do not force a server read. Real pending
reviews, incomplete SND, or classification problems still prevent export.
Review's Export menu uses the same ALL and NAS/TITIP handlers as Consolidation.
Current Final columns use active NPlusFinal. Processed Alokasi WH is stored as
numeric zero and displayed/exported as an empty final cell. Explicit Before
comparison columns retain NPlusCalculated.

Additional checks: `node scripts/check-snd-exports.cjs` validates active Resume,
readiness failures, current final quantities and blank WH exports.

Upload performance audit and timing interpretation: [Save performance V80](save-performance-v80.md).

V82 preserves all context fields, including explicit null/empty/zero values.
Older servers receive full context objects when SHARED_CONTEXT_V82 is not
advertised. See [Shared context V82](save-schema-v82.md) for encoding, profiling,
compatibility and measured fixture reductions. Deploy Code.js and Index.html
together before creating V82 snapshots; older backend deployments cannot read
the new version.
