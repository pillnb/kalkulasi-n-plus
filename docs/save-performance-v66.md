# Save performance V66

Save now reuses an unchanged calculation baseline. A SHA-256 fingerprint covers
record identity/order, calculated N+, distribution, Range Sales, and calculation
status. Human review status is stored separately in overrides. A changed
baseline, legacy snapshot without a fingerprint, or browser without Web Crypto
falls back to a full upload. The first Save after upgrading uploads the baseline.

## Changes

- Save sessions store the staging folder ID; upload and finish no longer search
  the Drive folder hierarchy for every request.
- Begin does not acquire ScriptLock or perform workbook/staging cleanup. Commit
  locks only the project validation, registry update, and snapshot pointer change.
- A pointer comparison before preparation and inside commit rejects overlapping
  saves when another session has committed first.
- Metadata, overrides, accumulated audit, summary, and manifest are written in
  one file. V66 readers also support the previous separate V64 metadata files.
- Reused snapshots point directly to the original baseline folder, with no
  chains of baseline references. Cleanup protects the current snapshot and its
  baseline and retires the old baseline only when a replacement is committed.
- Cleanup runs in a separate browser RPC after Save succeeds. Pending retired
  folders are retained in the project reference for the next cleanup attempt.
  Legacy workbook/staging scans are throttled to once per hour per project.
- Successful Save does not scan workbook capacity. Error diagnostics and the
  explicit workbook diagnostic helper remain available.
- Progress polling starts before begin, runs with a 1.5-second delay after each
  response, and ignores obsolete responses. Begin returns the correct version.
- Browser console entry `[SAVE V66] timings` includes client preparation, begin,
  upload, finish and total milliseconds, plus server stage timings. Server stage
  timings are best effort through CacheService, not durable telemetry.
- Edits/audit added during Save stay dirty and are not marked as persisted.

## Validation

`node scripts/check-lite-save.cjs` exercises full and reused baseline saves,
calculation changes, legacy reads, metadata and audit round trips, failed Drive
and registry writes, concurrent commit rejection, cleanup protection, active
session preservation, hashing fallback, client orchestration, and late polling.

The mocked three-record/two-chunk fixture writes three files for its first Save
(two baseline chunks plus one metadata file). A subsequent adjustment Save
writes one file and uploads zero baseline chunks. Neither successful Save scans
workbook capacity; all tested Drive mutations execute outside the commit lock.
These are operation counts, not measured Apps Script latency.

Also checked: backend and all inline script syntax, legacy minimal persistence,
and calculation transport. Older refactor regression checks currently stop at
their exact HTML comparison with commit `38ce81c`: the appended Save script
leaves four additional blank lines outside script blocks. Their later assertions
were not reached; their baseline was not rewritten for this change.

## Deployment and measurement

Update `Code.js` and `Index.html` together. This change has not been pushed or
deployed. New snapshots use `NPLUS_LITE_V66_DRIVE`; old deployed backends do not
understand the new format. Existing V60/V63 sheet and V64 Drive readers remain
available in the updated backend.

After deployment, compare console timings for a first Save, an adjustment-only
Save, and a Save after recalculation. Reopen each result and check N+ Final,
Target/C2, review status and audit history. The adjustment-only case should
report `reusedBaseline: true`. Full audit history is still rewritten, and the
browser still scans rows to prepare the snapshot/fingerprint. Closing the page
before the cleanup RPC is sent can delay cleanup until the next successful Save.
