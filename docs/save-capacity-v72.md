# Save capacity fallback (current behavior)

The V72 endpoint/property names remain for compatibility. The current snapshot
format is V78 and the current storage policy is PROJECT_FILE_FALLBACK_V79.
See [save-container.md](save-container.md) for the complete contract.

1. A project without an external reference stages in the main database.
2. Only a cell-capacity failure triggers fallback. Existing deferred cleanup is
   retried first; eligible committed project snapshots may have unused trailing
   grid trimmed. Record contents, old snapshots and unrelated sheets are kept.
3. If the database still cannot allocate staging, Save creates a dedicated
   `N Plus Project - <projectId>` spreadsheet with a small initial grid.
4. Subsequent saves reuse that project spreadsheet. If it lacks space for both
   the current snapshot and staging, Save creates another project spreadsheet.
5. A capacity error while writing TARGET/WORKFLOW copies only the uncommitted
   staging snapshot to a dedicated file; baseline upload need not restart.
6. Commit verifies the active session and previous snapshot identity, then
   records ProjectSpreadsheetId, ProjectSpreadsheetUrl and
   ProjectSpreadsheetSheetId in PROJECTS. A failed commit restores the old
   names/pointers. Cleanup runs only after a successful commit.

The main database remains responsible for PROJECTS and master data. It must
still have enough capacity/access to update the registry. External files require
Drive creation access and each individual snapshot must fit in one spreadsheet.
Permission or quota failures are reported; they are not treated as cell-limit
failures. A failed save leaves the dashboard dirty and the last committed
snapshot readable. Do not reload a tab containing the only unsaved session.

The Save UI shows a running clock, uploads in chunks of at most 5,000 records,
identifies the storage destination, and offers **Buka spreadsheet project**
after successful external commit. debugWorkbookCellUsageV61() writes its report
to the Apps Script execution log; a log containing only Started/Completed does
not contain a capacity report (check that the deployed diagnostic has Logger.log).

## Validation

`npm.cmd run test:save` covers 102,372-record round trips, initial and footer
capacity failures, external reuse/rotation, PROJECTS links, partial registry
write rollback, pointer failures, abort and post-commit cleanup. Sheet ID zero is
valid and a blank ID is invalid. The UI suite covers successful/failed RPCs,
retry and the independent progress clock. Google services are mocked; deploy
Code.js and Index.html together and verify live permissions and latency.

## V80 upload optimization

The V78 durable format and V79 destination/rollback policy are unchanged.
New clients negotiate JSON batch transport with up to 10,000 rows and
4,000,000 serialized characters; existing clients can still send arrays.
External batch writes open only the session's project spreadsheet. Begin and
commit reuse the registry row/reference already read within their lock; they
still re-read and validate the committed snapshot independently at commit.
See [Save performance V80](save-performance-v80.md) for audit and measurements.

## V82 shared context

The destination, staging, commit, rollback, and cleanup policy remains V79.
The stored format is now NPLUS_SIMPLE_V82: twelve BASE columns with shared
ContextJSON groups and compact SND tables in WORKFLOW. This reduces stored
text and transfer size, not the number of allocated spreadsheet cells.
References remain wholly inside the newly staged snapshot; deleting the old
backup after commit cannot remove data needed by the new snapshot.
V78 and other legacy snapshots remain readable without migration. See
[Shared context V82](save-schema-v82.md).
