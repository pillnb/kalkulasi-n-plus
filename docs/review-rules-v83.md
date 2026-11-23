# Calculation and review rules V83

Rule version: `RULESET_V83`. Persistence remains `NPLUS_SIMPLE_V82`.

## Calculation

- Upper bounds continue to come from the category/promo spreadsheet rules. Exceeding a bound creates `UPPER_LIMIT_EXCEEDED` with WARNING severity; it never caps N+.
- A TAG in the configured no-setting list automatically sets N+ to zero before minimum evaluation. The minimum cannot raise that record again.
- For ASQ = 0 and CONT % ASQ = 0 with positive Target Qty, the minimum is 2 for TTM and 1 for RPM, HAP, PHPIN, JSM. A larger formula result is preserved.
- Evaluate each Branch x PLU using all records in that group, including records outside the minimum candidates. Try ALL eligible stores, then HIGH + MID/MIDDLE, then HIGH. Each trial starts from the original values, uses max(formula, minimum) for selected eligible stores, and must fit the Branch x PLU Target Qty. If no trial fits, retain the formula values.
- With zero ASQ, CONT % and Target Qty, retain the formula value. Blank numeric input is not treated as an explicit zero.
- The group target is the same authoritative Target Qty used by calculation/review, not Target OGM and not a sum of repeated store targets. Inconsistent source targets keep the existing validation warning and first-target convention.
- C2 permits zero, one quarter, one half, and positive integer multiples of C2. Thus C2=12 permits N+=3 and 6; N+=9 is a WARNING. Minimum adjustments do not suppress an independently applicable C2 warning.

## Review

Product detail has Batas Atas [WARNING], Pola C2 [WARNING], Validasi lain, and All. Upper and C2 layers may contain the same store; the total pending count counts it once. Other flags, including buyer confirmation and rule conflicts, remain mandatory review and block progression until accepted/adjusted.

Accept applies to the selected records and resolves all their warnings, as stated in the confirmation. Accept All Without Adjustment uses the same pending predicate as SND readiness. Accepted records leave the pending warning groups without changing their quantities. All retains every store.

Historical C2-only warnings for now-valid quarter/half values no longer block review. Other historical quantities and decisions are not silently recalculated: run Calculate again to apply the new automatic TAG/minimum rules to an existing project.

## Verification

`npm test` includes the V83 rule suite, persistence/reload checks and architecture/characterization checks. `npm run test:dashboard` covers workflow and panel interactions. The original characterization fixture remains frozen; a separate V83 fixture records the intentional rule changes. Independent assertions check all five promos, all four minimum scenarios, preservation of higher values, TAG priority, unchanged upper-warning quantities, C2 fractions and review gates.
