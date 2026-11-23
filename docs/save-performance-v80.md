# Save upload audit and optimization V80

V80/V81 are the transport baseline. The current V82 durable-context and SND
compaction is documented in [Shared context V82](save-schema-v82.md).

## Audit findings

The active Save uses beginProjectSimpleSaveV70, appendProjectSimpleSaveV70,
and finishProjectSimpleSaveV70. Every save uploads the complete baseline.
The durable NPLUS_SIMPLE_V78 format has 12 columns and per-record review,
calculation, and SND ContextJSON. Earlier minimal snapshots had six columns;
the same record count is therefore not the same amount of work. We have no
live timings proving when or by how much this caused the reported regression.
The user reports the slow stage is writing/uploading batches.

Before this change:

- Both frontend and backend capped chunks at 5,000 records: 21 sequential
  upload RPCs for 102,372 records, regardless of payload size.
- Each RPC passed thousands of nested row arrays through google.script.run.
- Each external-project upload opened the main database before opening the
  destination spreadsheet, even though it did not use the database.
- Upload validation queried the used column extent before reading the marker.
- Begin and commit repeated project registry lookups when resolving the
  external reference and then resolving its sheet.
- Only aggregate begin/upload/finish timings were available after success.

## Changes

The backend advertises baselineEncoding=JSON_ROWS_V80, chunkSize=10000 and
maxChunkChars=4000000. It also advertises optional gzip transport support.
When the browser supports CompressionStream, the frontend compresses each
serialized batch to GZIP_JSON_ROWS_V81 before crossing the Apps Script bridge.
The server decompresses and parses it, then writes the same twelve BASE cells.
Older clients continue to send plain JSON strings or row arrays.

A batch ends at either limit (rows or serialized characters). Escaped JSON
context and delimiters count toward that character budget. This is not a byte
or HTTP body limit; Unicode and RPC envelopes can increase actual wire size.
An individual row exceeding the negotiated budget fails without commit.
A row prepared beyond a batch boundary is carried to the next batch without
counting its summary/target values twice. Preparation still yields every 500
rows, and the independent progress clock is preserved.

Only one append runs at a time. Arrays are still accepted by the server, and
a new frontend uses arrays if the server does not advertise JSON transport.
No automatic retry or concurrent write can silently advance a failed chunk.

External uploads open only their destination book. Upload validation reads
one fixed six-cell header and checks version, project, total count, and SAVING
status, as well as sheet identity and session/offset ownership. It no longer
queries the used column extent. Begin/commit pass their existing registry
lookup and reference to the helpers. Nothing is cached between executions;
commit still revalidates the current registry and snapshot inside the lock.

The V78 storage layout, complete context, TargetOGM, adjusted/final quantities,
workflow checkpoint, rollback, and deferred cleanup are unchanged. This is
not incremental Save: the whole baseline is still written on every Save.

## Evidence and diagnostics

Mock tests verify that the 102,372-record UI fixture uses 11 upload RPCs,
down from 21 (about 48% fewer). Large Unicode/escaped context fixtures split
at the payload limit, preserve every record, and retain exact summary totals.
The backend round-trips 102,372 records through JSON in both the database and
an external file. An external-upload test makes any database open throw.
Malformed/oversize JSON and committed staging headers fail without advancing
writtenUntil. Existing rollback, capacity fallback, legacy array and historical
review/SND tests remain in the Save suite.

Run npm.cmd run test:save and npm.cmd run test:architecture.

Browser console entries [SAVE BATCH V80] report offset/count, compressed and
raw payload character counts, prepareMs, rpcMs, and server
decodeMs/openMs/mapMs/writeMs/totalMs.
[SAVE SIMPLE V78] retains aggregate beginMs/uploadMs/finishMs/totalMs and now
includes all batch timings, total preparation/RPC time and payload characters.
No record contents are logged by batch diagnostics.

Server writeMs measures setValues call duration, not guaranteed durable flush
time: Apps Script may defer spreadsheet writes. Browser rpcMs includes RPC
serialization, queueing, server work, and response delivery, so it is the
end-to-end batch latency. Compare it with server timings to locate the delay;
the difference cannot be attributed solely to network latency.

Push Code.js and Index.html together, update the web-app deployment, and reload
the dashboard to activate the new transport. Local mocked tests cannot verify
Google service latency. The reported earlier three-minute save is a comparison
target, not a performance guarantee or a result measured by these tests.

Current diagnostics use [SAVE SIMPLE V82] and add [SAVE SIZE V82] for context
size per group and original/packed workflow characters. [SAVE BATCH V80]
continues to report pre-gzip and actual transmitted characters per batch.
