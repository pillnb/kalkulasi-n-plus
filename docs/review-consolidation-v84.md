# Review and consolidation V84

## Automatic consolidation

A successful Calculate initializes the consolidation summary immediately using its existing store classification. The Run Consolidation button is hidden for an active session; the legacy historical fallback remains available where needed. ALL, NASIONAL and TITIP previews/exports use current rows and active final quantities. Group membership can be calculated early without freezing N+ values. Previously downloaded workbooks are static and must be downloaded again after changes. SND readiness still requires review and classification to be complete.

## Multi-product review

Select products using the product-table checkboxes. The side panel groups their store/product records by current quantity, descending, labeled `N = value`. Expand a group to see branch, store and product, and select either a group or individual records. Details initially render at most 100 records per group, with a button for the next 100. Existing single-product review and warning layers remain accessible when the product selection is cleared.

`SET BATAS ATAS BARU` has explicit scopes: all stores in the selected products or selected records only. A preview reports affected record count and total reduction. It changes only values greater than the cap, preserves lower/equal values and N+ Calculated, skips WH allocations, records an audit, and marks changed records reviewed. The confirmation explicitly states that other warnings on those changed records are accepted too. Unchanged records remain in their previous review state. Cap zero is supported. Mutation yields between 500-record batches and guards repeated clicks and changes to the active project.

## Upper-rule audit

Three defects were found and corrected:

1. The wide rule parser required unrelated TAG and minimum blocks. A standalone upper-rule table with BUYER, KATEGORI, DIVISI and promo columns is now accepted.
2. Legacy wide rules matched full category names. They now match numeric category codes, tolerating different descriptions and whitespace in division names.
3. Rules from normalized and wide sheets were compared using raw display text. Identical multipliers could be marked conflicting and no upper limit evaluated. Known rules are now compared by meaning; genuinely different rules at the same priority still require review.

User-confirmed correction: `1112 / TTM = 12 x C2`. The runtime parsers normalize the legacy duplicate 10x entry to 12x in both schemas. The source spreadsheet itself has not been edited. Upper bounds remain warnings only, never automatic caps. The explicit cap action is a separate user decision.

The upper review tab reports how many records have a readable numeric bound and its range. Zero pending warnings must not be interpreted as successful rule coverage when no numeric bound is available. Existing historical snapshots preserve their saved quantities and rules; Calculate again after deploying V84 to apply the parser corrections.

## Validation

`check-review-multi-v84.cjs` tests the supplied 13 numeric category rows across all five promos (65 bounds), values exactly at and above each bound, the 1112 correction, buyer/category flags, real conflicts and equal rules across source formats. It also tests automatic consolidation, multi-product grouping and drill-down, selected/all cap scope, cancellation, zero cap, audit and unchanged formula values. Existing save, historical, SND/export, dashboard and characterization suites remain in use. The V84 characterization fixture differs from V83 only in the recorded rule version.

## Deployment

Apps Script version 52 deployed on 2026-10-23 to the existing dashboard deployment (URL unchanged). All four server files were pulled from version 52 and compared with the tested local source before activation.
