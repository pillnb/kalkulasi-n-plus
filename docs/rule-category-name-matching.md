# Category-name matching correction

The supplied RULE_CATEGORY_PROMO file parses into 69 active rules. Reproduction with its PALM COOKING OIL / TTM rule and C2=12 returned upper=null when REKAP ITEM supplied only `PALM COOKING OIL`, while `1521` and `1521 - PALM COOKING OIL` correctly returned 144.

The matcher required the item to contain a category code whenever the rule supplied KODE_KATEGORI. It now uses exact normalized category-name matching when a code is unavailable. When both sides have codes, the codes must agree; name matching cannot override a different explicit code. Buyer, division, promo and ACTIVE checks remain enforced. N+ values are not capped automatically.

The review panel distinguishes CATEGORY_NOT_SET, C2_MISSING, RULE_CONFLICT and absence of a matching numeric bound. For unmatched products it displays only "Tidak ada rule batas atas untuk produk ini.", per the user clarification that the selected product legitimately has no upper rule.

The attachment also has no active 1112/TTM rule: CAT009-TTM-A is FALSE and specifies 10x, with no active 12x row. `rule-category-promo-1112-ttm.tsv` contains a proposed active 12x row based on the user's earlier confirmation. The spreadsheet itself has not been edited. An inactive rule is never automatically activated.

Validation: all 69 active rules in three category formats (207 cases), exact-code precedence, no fuzzy matching, division mismatch, inactive TTM preservation, server-result mapping to review bounds, contextual UI messages, and existing architecture/calculation regression suites.

Historical snapshots are not silently recalculated. A new Calculate is required to apply this matcher to existing project data.
