# Shared context and compact feedback V82

The user approved measuring redundant data and reducing both transport and
stored context without dropping historical review/SND information. This change
implements those two options. Incremental/change-only Save is not implemented.

## Storage and negotiation

New snapshots use NPLUS_SIMPLE_V82. The twelve BASE columns remain TYPE,
RecordID, Branch, Store, PLU, NPlusCalculated, TargetQtyToko, NPlusAdjusted,
NPlusFinal, ReviewStatus, Reason, ContextJSON. TARGET remains once per
branch/product. Canonical quantities/status/reason keep their own columns.

Begin advertises contextEncoding=SHARED_CONTEXT_V82. A capable client uses
shared context and compact SND feedback; without this capability it sends full
context JSON. New backends also accept older object/alias contexts and array
uploads. Old V70/V73/V74/V78 sheets remain readable; no migration is needed.
Push/update Code.js and Index.html together. Do not roll back the backend to
an older version after creating V82 snapshots without a V82-capable reader.

## Shared ContextJSON

A compact context is {v:82,g:[store,rules,period,reviewSnd,metrics]}.
Each group is either an inline array or an integer reference to the zero-based
BASE-record index where that identical group was first stored (sheet row is
index + 3). References always point backwards to an inline group of the same
kind, within the same newly staged snapshot; they never depend on old backups.
BASE ordering is part of the snapshot format.

An inline array is [presenceMask,...presentValues] in the field order below.
Bit n indicates whether field n is present. Missing, null, empty string, false,
and numeric zero remain distinct. JSON strings containing flags and rule bounds
are encoded as native arrays/objects and reconstructed as JSON strings on read.

| Group | Fixed field order |
| --- | --- |
| store | namaStore, rangeSales, jenis, type, hk, tanggalBuka |
| rules | staticFlagsJson, ruleBoundsJson, ruleMatched, ruleExplanation |
| period | calculationWindowStart, calculationWindowEnd, rangeSalesMethod |
| reviewSnd | status, distributionType, sndAction, sndMatchStatus, isWhAllocation |
| metrics | spd, nPlusAfterSND, preSndNPlusFinal, rangeSalesRank, nPlusContrib, matrixNPlus, asq, contAsqPct, deviasiPct, gap |

Deduplication compares complete serialized group values, not store ID, product,
or a presumed common value. Any different value remains independently stored.
The browser dictionary is bounded to 20,000 entries / 8,000,000 key characters;
after that, existing references can still be used and uncached values stay
inline. Reader caching is bounded to 20,000 resolved groups. A group is never
shared merely because two rows belong to the same store.

Append validates the group shape, mask/value count, and backwards reference
bounds before writing. The reader also requires a reference to resolve to an
inline original group. The existing staging identity, offset, commit, and
rollback checks remain active. Context sharing does not add a giant final
metadata request or an auxiliary spreadsheet. Cell count is still 12 per row;
text content is smaller.

## Feedback checkpoint

WORKFLOW still omits matchedRowsV55_ and generated Resume pivots. Feedback
arrays may become {encoding:'SND_TABLE_V82',fields,values,rows}. Field names and
identical JSON values appear once per area; each row is a sequence of
[fieldIndex,valueIndex,...] pairs. This shares file names, timestamps, batch IDs,
actions and other repeated values while retaining all original feedback fields.
The table is used only if its serialized form is smaller than the original.

Packing creates a new wrapper and does not mutate live workflow. Finish
validates the table before commit. Load expands it into ordinary feedback
objects before historical workflow recovery. Object values are cloned per
record to avoid introducing shared mutable objects. No store-detail records
are reintroduced into the checkpoint.

## Measurement and validation

[SAVE SIZE V82] logs original/stored context characters, per-group character
counts and reference counts, plus original/stored workflow characters. These
are JSON character counts, not bytes or spreadsheet cell counts. Group totals
include their own object delimiters and need not sum exactly to the full-object
size. Only counters are logged, not record contents. [SAVE BATCH V80] reports
pre-gzip / transmitted characters and timing; [SAVE SIMPLE V82] includes the
aggregate timings and measurements.

The deterministic 11,003-row fixture includes repeated store/rule/period/SND
context, per-row metrics, Unicode, empty strings, null and zero. Its context
shrinks by approximately 98%; its 1,000-row feedback checkpoint by 78%.
The largest original context group is rule detail (8,527,325 characters in this
fixture). These are deliberately repetitive synthetic data, not measurements
of the user's live project or a universal compression ratio.

The real UI Save harness also processes 102,372 records in eleven bounded RPCs
with shared context and negotiated gzip; gzip reduces its already-compacted
JSON payload characters by approximately 89%. This is a separate measurement,
not a percentage to add to the storage-context reduction.

Tests compare every decoded context field and every loaded record between
ordinary and compact snapshots, along with the entire restored workflow.
They cover cross-chunk references, cache saturation fallback, malformed masks /
references / feedback tables, V78 reading, immutable NPlusCalculated, final WH
zero, review recovery, SND rebind, Resume preview and rollback. Existing capacity
fallback and old-snapshot protections remain tested.

Run npm.cmd run test:save and npm.cmd run test:architecture. Google services
are mocked. Live duration and project-specific reductions must be measured
after deployment; no three-minute Save guarantee is inferred from these tests.

## Collector and registry follow-up

The V82 collector now passes native flags and rule-bounds values directly to
shared-context encoding; it no longer stringifies and immediately parses them.
Legacy-server fallback still serializes these fields as strings. Size profiling
still serializes the original representation to preserve the meaning of
originalChars, but this diagnostic work does not feed a parse/storage round trip.
The stored V82 bytes and field order are unchanged.

Finish passes the registry lookup obtained inside its commit lock into
updateProjectRowV2_, including rollback. The helper accepts this optional lookup;
older callers still perform their own lookup. Existing physical-header mapping
and the read of the current row to preserve unknown columns are retained.
No registry data is cached between requests or reused outside that lock.

Regression tests make JSON.parse throw during compact collection, compare the
entire restored context, require one registry lookup during finish, and exercise
the actual update helper with supplied/omitted/null lookups and rollback. These
are CPU/read-call reductions; no live Save-duration improvement is claimed.
