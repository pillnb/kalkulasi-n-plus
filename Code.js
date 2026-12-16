/**
 * =====================================================================
 * ALFAMIDI N+ STOCK ANALYTICS — BACKEND (Code.gs)
 * =====================================================================
 * Persistent Project Database for the N+ Review Management System.
 *
 *   Dashboard (Index.html)  = operational control tower + calculation UI
 *   Google Spreadsheet      = persistent project database (source of truth)
 *   Google Drive            = source file archive (TARGET / RAW uploads)
 *   Record ID                = primary identifier (never row number)
 *   Audit Log                = append-only change history
 *   N+ Calculated             = algorithm output (never overwritten)
 *   N+ Final                  = human decision
 *   Project                   = one N+ unit of work: start it, save it,
 *                               close the browser, resume it later.
 *
 * IMPORTANT — BUSINESS LOGIC OWNERSHIP:
 * N+ formula logic is evaluated server-side. Source values are preserved
 * separately from normalized numeric values used by the formula engine.
 * Anomaly rules are loaded from the named master sheets, not from client
 * thresholds. The client is a presentation/state layer only.
 * =====================================================================
 */

// =========================================================
// CONSTANTS
// =========================================================

var FORMULA_VERSION = 'BASELINE_V1'; // Business formula baseline; project-pinned.
var RULE_VERSION = 'RULESET_V1';
var DATABASE_SPREADSHEET_ID = '1NUE5I30y2wZO2wQA_9Kc89bAFPsBZl_GvCwc9IEIIj0';

var SHEET_PROJECTS = 'PROJECTS';
var SHEET_AUDIT = 'AUDIT_LOG';
var SHEET_CLASSIFICATION = 'CLASSIFICATION';
var SHEET_SND_FEEDBACK = 'SND_FEEDBACK';
var SHEET_EMAIL_TEMPLATE = 'EMAIL_TEMPLATE';
var DRIVE_ROOT_FOLDER_NAME = 'N+ Projects';
var LOCK_TIMEOUT_MS = 30000;

// Project-level workflow stage (source of truth for workflow position).
// Order matters: it is the enforced progression of the N+ business flow.
var PROJECT_STAGES = [
  'DRAFT', 'INPUT_READY', 'CALCULATED', 'ALL_READY', 'CLASSIFIED', 'IN_REVIEW',
  'PARTIALLY_ADJUSTED', 'SND_PROCESSED', 'RESUME_READY', 'READY_TO_FINALIZE',
  'FINALIZED', 'EXPORTED'
];

var SND_ACTION_SETTING = 'Setting N+';
var SND_ACTION_ALOKASI_WH = 'Alokasi WH';

var SND_MATCH_PENDING = 'PENDING';
var SND_MATCH_MATCHED = 'MATCHED';
var SND_MATCH_UNMATCHED = 'UNMATCHED';
var SND_MATCH_DUPLICATE = 'DUPLICATE';
var SND_MATCH_CONFLICT = 'CONFLICT';
var SND_MATCH_PROCESSED = 'PROCESSED';

// PROJECTS_HEADERS: original 25 columns are untouched (index 0-24).
// Everything from 'ProjectStage' onward is additive — old projects rows
// simply read back as '' / 0 for these until they go through the new flow.
var PROJECTS_HEADERS = [
  'ProjectID', 'PromoName', 'PeriodStart', 'PeriodEnd', 'Status',
  'TotalRecords', 'TotalStore', 'TotalPLU', 'TotalBranch',
  'Normal', 'NeedReview', 'Adjusted', 'Finalized', 'ReviewProgress',
  'NPlusCalculated', 'NPlusFinal', 'NPlusChange',
  'FormulaVersion', 'RuleVersion',
  'CreatedAt', 'LastUpdated', 'CreatedBy', 'LastUpdatedBy',
  'TargetFileId', 'RawFileIds',
  // --- additive (N+ workflow) ---
  'ProjectStage', 'FinalizationProgress',
  'ConsolidationStatus', 'NationalRecords', 'TitipRecords', 'UnclassifiedRecords',
  'SndStatus', 'SndTotalFeedback', 'SndMatched', 'SndUnmatched', 'SndDuplicate', 'SndConflict',
  'ResumeStatus', 'FinalizationBlockedReasons', 'FinalStatus',
  'TargetOGMReady', 'RawComplete', 'CalculationComplete', 'AllReady',
  'ClassificationComplete', 'ValidationBlockingCount', 'UnresolvedAnomalyCount',
  'AdjustmentCount', 'ResumeGeneratedAt', 'ExportGeneratedAt',
  // --- additive (promo configuration) ---
  'PromoType',
  // --- additive V17 (persistent recalculation source) ---
  'CalculationSourceFileId', 'CalculationSourceUpdatedAt',
  // --- additive V78 (per-project Save file pointer) ---
  'ProjectSpreadsheetId', 'ProjectSpreadsheetUrl', 'ProjectSpreadsheetSheetId',
  // --- additive V79 (Create Project idempotency) ---
  'CreateRequestId'
];

var AUDIT_HEADERS = [
  'Timestamp', 'ProjectID', 'RecordID', 'User', 'Field',
  'OldValue', 'NewValue', 'Delta', 'Action', 'Reason',
  'FormulaVersion', 'RuleVersion', 'PreviousStatus', 'NewStatus', 'RequestId'
];

var CLASSIFICATION_HEADERS = ['Branch', 'Store', 'DistributionType', 'UpdatedAt', 'UpdatedBy'];

var SND_FEEDBACK_HEADERS = [
  'ProjectID', 'FeedbackID', 'UploadedAt', 'Branch', 'Store', 'PLU',
  'SndAction', 'RawValue', 'MatchStatus', 'RecordID', 'ProcessedAt', 'ProcessedBy',
  // --- additive V17: SND TITIP and NASIONAL arrive independently ---
  'FeedbackArea', 'SourceFileName', 'UploadBatchID',
  // --- additive V32: matrix feedback is Branch x PLU, not Store x PLU ---
  'MatchLevel', 'MatchedStoreCount', 'MatchNote'
];

// RECORD_HEADERS (sheet column labels) <-> RECORD_FIELD_KEYS (camelCase
// keys used in the JSON objects exchanged with the client) are kept in
// parallel arrays so mapping is a single zip operation.
// RECORD_HEADERS: original 32 columns (index 0-31) are untouched — this
// keeps every existing project sheet readable/writable with zero migration.
// Columns from 'DistributionType' onward are additive N+ workflow fields.
var RECORD_HEADERS = [
  'RecordID', 'Branch', 'KdStore', 'NamaStore', 'PLU', 'Product',
  'RangeSales', 'Jenis', 'Type', 'SPD', 'HK', 'TanggalBuka',
  'ASQ', 'ContAsqPct', 'TargetQtyCabang', 'TargetQtyToko',
  'NPlusContrib', 'MatrixNPlus', 'DeviasiPct', 'Gap', 'C2',
  'NPlusCalculated', 'NPlusFinal', 'Adjustment',
  'Status', 'Anomaly', 'IsWhAllocation', 'AdjustmentReason',
  'FormulaVersion', 'RuleVersion', 'UpdatedAt', 'UpdatedBy',
  // --- additive (N+ workflow) ---
  'DistributionType', 'NPlusAfterReview', 'NPlusAfterSND',
  'ReviewStatus', 'SndAction', 'SndMatchStatus',
  // --- additive (rule engine / source traceability / period traceability) ---
  'RuleBoundsJson', 'StaticFlagsJson', 'RuleMatched', 'RuleExplanation',
  'TargetOGM', 'NPlusAdjusted', 'OriginalNPlusFinal', 'PreSndNPlusFinal',
  'CalculationWindowNasStart', 'CalculationWindowNasEnd',
  'CalculationWindowTitipStart', 'CalculationWindowTitipEnd', 'CalculationWindowPromo',
  'SourceRangeSales', 'SourceJenis', 'SourceType', 'SourceSPD', 'SourceHK',
  'SourceTanggalBuka', 'SourceASQ', 'SourceContAsqPct', 'SourceTargetQty',
  'ClassificationSource',
  // --- additive (product master snapshot / resolved period) ---
  'Buyer', 'Kategori', 'SubKategori', 'Divisi', 'Prinsipal', 'Tag',
  'TargetBranch', 'MasterRangeSales', 'MasterAreaToko',
  'CalculationWindowStart', 'CalculationWindowEnd', 'PeriodRuleKey',
  'ProductMasterFound',
  // --- additive V17 (computed Range Sales traceability) ---
  'RangeSalesRank', 'RangeSalesMethod'
];

var RECORD_FIELD_KEYS = [
  'recordId', 'branch', 'kdStore', 'namaStore', 'plu', 'product',
  'rangeSales', 'jenis', 'type', 'spd', 'hk', 'tanggalBuka',
  'asq', 'contAsqPct', 'targetQtyCabang', 'targetQtyToko',
  'nPlusContrib', 'matrixNPlus', 'deviasiPct', 'gap', 'c2',
  'nPlusCalculated', 'nPlusFinal', 'adjustment',
  'status', 'anomaly', 'isWhAllocation', 'adjustmentReason',
  'formulaVersion', 'ruleVersion', 'updatedAt', 'updatedBy',
  // --- additive (N+ workflow) ---
  'distributionType', 'nPlusAfterReview', 'nPlusAfterSND',
  'reviewStatus', 'sndAction', 'sndMatchStatus',
  // --- additive (rule engine / source traceability / period traceability) ---
  'ruleBoundsJson', 'staticFlagsJson', 'ruleMatched', 'ruleExplanation',
  'targetOgm', 'nPlusAdjusted', 'originalNPlusFinal', 'preSndNPlusFinal',
  'calculationWindowNasStart', 'calculationWindowNasEnd',
  'calculationWindowTitipStart', 'calculationWindowTitipEnd', 'calculationWindowPromo',
  'sourceRangeSales', 'sourceJenis', 'sourceType', 'sourceSpd', 'sourceHk',
  'sourceTanggalBuka', 'sourceAsq', 'sourceContAsqPct', 'sourceTargetQty',
  'classificationSource',
  // --- additive (product master snapshot / resolved period) ---
  'buyer', 'kategori', 'subKategori', 'divisi', 'prinsipal', 'tag',
  'targetBranch', 'masterRangeSales', 'masterAreaToko',
  'calculationWindowStart', 'calculationWindowEnd', 'periodRuleKey',
  'productMasterFound',
  // --- additive V17 (computed Range Sales traceability) ---
  'rangeSalesRank', 'rangeSalesMethod'
];

var PROJECT_FIELD_KEYS = [
  'projectId', 'promoName', 'periodStart', 'periodEnd', 'status',
  'totalRecords', 'totalStore', 'totalPLU', 'totalBranch',
  'normal', 'needReview', 'adjusted', 'finalized', 'reviewProgress',
  'nPlusCalculated', 'nPlusFinal', 'nPlusChange',
  'formulaVersion', 'ruleVersion',
  'createdAt', 'lastUpdated', 'createdBy', 'lastUpdatedBy',
  'targetFileId', 'rawFileIds',
  // --- additive (N+ workflow) ---
  'projectStage', 'finalizationProgress',
  'consolidationStatus', 'nationalRecords', 'titipRecords', 'unclassifiedRecords',
  'sndStatus', 'sndTotalFeedback', 'sndMatched', 'sndUnmatched', 'sndDuplicate', 'sndConflict',
  'resumeStatus', 'finalizationBlockedReasons', 'finalStatus',
  'targetOgmReady', 'rawComplete', 'calculationComplete', 'allReady',
  'classificationComplete', 'validationBlockingCount', 'unresolvedAnomalyCount',
  'adjustmentCount', 'resumeGeneratedAt', 'exportGeneratedAt',
  // --- additive (promo configuration) ---
  'promoType',
  // --- additive V17 (persistent recalculation source) ---
  'calculationSourceFileId', 'calculationSourceUpdatedAt',
  // --- additive V78 (per-project Save file pointer) ---
  'projectSpreadsheetId', 'projectSpreadsheetUrl', 'projectSpreadsheetSheetId',
  // --- additive V79 (Create Project idempotency) ---
  'createRequestId'
];

var CLASSIFICATION_FIELD_KEYS = ['branch', 'store', 'distributionType', 'updatedAt', 'updatedBy'];

var SND_FEEDBACK_FIELD_KEYS = [
  'projectId', 'feedbackId', 'uploadedAt', 'branch', 'store', 'plu',
  'sndAction', 'rawValue', 'matchStatus', 'recordId', 'processedAt', 'processedBy',
  // --- additive V17 ---
  'feedbackArea', 'sourceFileName', 'uploadBatchId',
  // --- additive V32 ---
  'matchLevel', 'matchedStoreCount', 'matchNote'
];

// Compact persisted calculation metadata. Target Qty is one RAW branch target
// repeated across stores, so it is stored once per Project + Branch + PLU.
// Target OGM is stored at the matching TARGET branch grain and can remain blank.
var CALC_META_HEADERS_V50_ = [
  'ProjectID', 'Branch', 'TargetBranch', 'PLU', 'Product',
  'TargetQty', 'TargetOGM', 'C2', 'UpdatedAt'
];


// =========================================================
// CALCULATION ENGINE (server-side baseline). The previous client-side
// target-qty ratio placeholder has been removed. Active formulas implement
// the business rules supplied with this upgrade; keep workbook/source files
// as the authoritative reference for future formula revisions.
//
// Per record BKS provides (per Branch, repeated 6-col block J..O):
//   J=ASQ  K=CONT%ASQ  L=TargetQty  M=N+ByContrib  N=MatrixN+  O=N+Final
// Per branch block also provides:
//   L3 MEDIAN ASQ, L4 MAX ASQ, M4 GROWTH
//   L7 MIN N+CONTRIB, L8 MEDIAN N+CONTRIB, L9 MAX N+CONTRIB
//   O7 TOKO ASQ>0, O8 TOKO AKTIF, O9 %RATIO
//   L12 MIN SPD CABANG, L13 AVG SPD CABANG (both computed from column D = SPD,
//        confirmed distinct from ASQ)
//
// IMPORTANT: this engine does NOT recompute ASQ, CONT%ASQ or Target Qty —
// those must arrive as-is from RAW ingestion (see ingestRawRecords_ TODO).
// This engine only implements the BKS calculation formulas on top of them.
// =========================================================

/**
 * Runs the full per-branch calculation engine over a flat array of source
 * records for ONE branch. Each input record must already carry the
 * untouched source fields:
 *   { plu, jenis (toko type, e.g. "SUPERMARKET"), asq, contAsqPct,
 *     targetQty, spd (toko SPD, source of truth, distinct from ASQ) }
 *
 * Returns the same records enriched with:
 *   { nPlusByContrib, matrixNPlus, nPlusFinal, ruleFlags:{...} }
 * plus a `branchStats` object with every Step1-3 aggregate, for transparency
 * / detail-view display (section 15: "Semua intermediate calculation harus
 * dapat dilihat saat user membuka detail record").
 *
 * NOTE: BKS runs this per Branch × PLU group (grouped by PLU within the
 * branch, since MEDIAN/MAX ASQ etc. are computed across all stores for a
 * given branch+PLU). Call this once per (branch, plu) group.
 */
/**
 * calculateBranchPluGroup_ — legacy entry point (Code.js).
 *
 * Delegates entirely to calcBranchPluV2_ (CalculationCore.js), which is the
 * single canonical implementation of the Branch+PLU calculation engine.
 * Do NOT re-implement formula logic here; all fixes must go to calcBranchPluV2_.
 *
 * Differences that were previously present in this copy (and are now fixed
 * by delegating to the canonical version):
 *   - storeCount used records.length instead of Excel COUNTA semantics
 *     (rs.filter(r => !!normV2_(r.store)).length with fallback)
 *   - maxContrib used Math.round instead of roundNPlusV2_
 *   - SPD values included non-finite numbers instead of filtering them out
 *   - ASQ null-guard missed empty string ''
 *   - nPlusFinal lacked Math.max(0, ...) guard
 */
function calculateBranchPluGroup_(records) {
  if (!records || !records.length) {
    return { records: [], branchStats: null };
  }
  return calcBranchPluV2_(records);
}

/** MEDIAN with Excel-like semantics (even count -> average of two middles).
 *  Canonical implementation lives in CalculationCore.js as medianV2_.
 *  This alias keeps any direct callers inside Code.js working unchanged. */
function median_(values) {
  return medianV2_(values);
}

/**
 * Entry point: runs calculateBranchPluGroup_ over every Branch+PLU group in
 * a project's ingested source records, and writes nPlusByContrib /
 * matrixNPlus / nPlusFinal (as NPlusCalculated) back onto each record.
 *
 * `sourceRecords` must already be the untouched RAW+Target merged rows
 * (see ingestRawRecords_ — TODO, not yet built: needs a real RAW Portal IT
 * export sample to map actual ASQ / CONT%ASQ / Target Qty / SPD columns).
 */
function runCalculationEngine_(sourceRecords) {
  var groups = {};
  sourceRecords.forEach(function (r) {
    var key = r.branch + '||' + r.plu;
    if (!groups[key]) groups[key] = [];
    groups[key].push(r);
  });

  var allResults = [];
  var statsByGroup = {};
  Object.keys(groups).forEach(function (key) {
    var result = calculateBranchPluGroup_(groups[key]);
    statsByGroup[key] = result.branchStats;
    allResults = allResults.concat(result.records);
  });

  return { records: allResults, statsByGroup: statsByGroup };
}

// =========================================================
// RAW INGESTION  (NEW)
// Source: "Portal IT" export, saved with a .xls extension but is actually
// an HTML <table> (verified against uploaded sample
// "cetak_categorysettingN (cat1-5).xls"). One file = one branch.
//
// Verified layout:
//   <thead> has 2 header rows (rowspan/colspan grid):
//     Row1: 9 identity columns (rowspan=2, so they only occupy row1 visibly)
//           + per-PLU group header "<PLU> - <DESCP>" (colspan spanning its
//           4 data sub-columns) + 2 blank spacer sub-columns per PLU group.
//     Row2: under each PLU group -> ASQ | CONT % ASQ | TARGET QTY |
//           CONT X TARGET QTY | (blank) | (blank)
//   Identity columns (in order): Range sales, Jenis, Type, SPD, HK,
//   Tanggal_buka, Kd Branch, Kd Store, Nama Store
//   <tbody> rows are the store-level data.
//   TARGET QTY may literally be the text "-" for PLU/store combos with no
//   target — this must be treated as 0/absent, never recalculated.
//   The page title also carries "PROMO : <name>" and
//   "PERIODE : <start> S.D <end>" — useful for auto-filling project
//   metadata, but never used to override user-entered project period.
//
// Per section 3 / 6: values below are taken as-is. No recalculation of
// ASQ, CONT % ASQ or Target Qty happens anywhere in this ingestion path.
// =========================================================

/**
 * Generic rowspan/colspan-aware HTML <table> -> 2D grid parser.
 * Works on the malformed-but-common HTML that Portal IT exports (unclosed
 * tags, stray <font>/<strong>, etc.) by extracting only <tr>/<th>/<td>
 * structure via regex rather than requiring well-formed XML.
 */


/** Parses "12 KALI DARI C2" -> 12, "TIDAK DISETTING N+" -> null, etc. */


/**
 * Ingests one RAW file (raw HTML text) for one branch into flat
 * Branch+Store+PLU records. Untouched source values only.
 *
 * Returns { branchCode, promoName, periodeText, records: [...],
 *           warnings: [...] }
 */


/**
 * Merges multiple ingested RAW files (possibly multiple branches, possibly
 * accidental duplicate branch files) into one logical dataset.
 * Duplicate key = Branch + Store + PLU. Duplicates are NEVER silently
 * overwritten — they are reported so the user can decide (section 6).
 */



// =========================================================
// RANGE SALES V17 — project-wide SPD ranking 40 / 40 / 20
// =========================================================
// Source Range Sales from RAW / REKAP TOKO is retained for audit, but it is
// NOT the calculation source of truth. A store is ranked exactly once across
// the whole project (all uploaded RAW branches combined) by SPD descending.
// HIGH = first 40%, MIDDLE = next 40%, LOW = remaining 20%.




// =========================================================
// PERIODE N+ PARSER  (NEW)
// Source of truth: sheet "PERIODE N+". Values are natural-language Bahasa
// Indonesia descriptions, e.g.:
//   "-7 HARI SEBELUM TANGGAL AWAL PROMO SAMPAI DENGAN +7 HARI SETELAH
//    TANGGAL AWAL PROMO"
// Parsed into a structured calculation window: { startOffsetDays: -7,
//   startRef: 'TANGGAL AWAL PROMO', endOffsetDays: 7,
//   endRef: 'TANGGAL AWAL PROMO' } so the calling code can resolve actual
// dates once it knows the promo's start date. A value of "-" means "not
// applicable" (seen in PERIODE N+ TITIP column for RANGE SALES other than
// the first row) and must NOT be defaulted to any hardcoded window.
// =========================================================

function parsePeriodeWindow_(text) {
  if (text === null || text === undefined) return null;
  var raw = String(text).trim();
  if (!raw || raw === '-') return null;

  var t = normV2_(raw)
    .replace(/TANGAL/g, 'TANGGAL')
    .replace(/\s+/g, ' ');

  var parts = t.split(/\s+SAMPAI DENGAN\s+/i);
  if (parts.length !== 2) return { raw: raw, parsed: false, reason: 'FORMAT_RANGE_TIDAK_DIKENALI' };

  function parseSide_(side) {
    var s = String(side || '').trim().toUpperCase();

    if (/^(HARI\s+)?TANGGAL\s+AWAL\s+PROMO$/.test(s) ||
        /^(HARI\s+)?TANGGAL\s+PROMO$/.test(s)) {
      return { offsetDays: 0, ref: 'TANGGAL AWAL PROMO' };
    }

    var m = s.match(/([+\-]?\d+)\s*HARI(?:\s+(SEBELUM|SETELAH))?\s+(.+)/i);
    if (!m) return null;

    var absN = Math.abs(parseInt(m[1], 10));
    var direction = String(m[2] || '').toUpperCase();
    var signed = parseInt(m[1], 10);
    var offset = direction === 'SEBELUM' ? -absN :
      direction === 'SETELAH' ? absN : signed;

    return {
      offsetDays: offset,
      ref: String(m[3] || 'TANGGAL AWAL PROMO').trim().toUpperCase()
    };
  }

  var left = parseSide_(parts[0]);
  var right = parseSide_(parts[1]);
  if (!left || !right) return { raw: raw, parsed: false, reason: 'OPERAND_PERIODE_TIDAK_DIKENALI' };

  return {
    raw: raw,
    parsed: true,
    startOffsetDays: left.offsetDays,
    startRef: left.ref,
    endOffsetDays: right.offsetDays,
    endRef: right.ref
  };
}

/**
 * Reads the PERIODE N+ sheet (already loaded as a 2D array with header
 * row = ['JENIS PROMO','RANGE SALES','PERIODE N+ NAS','PERIODE N+ TITIP',
 * 'PERIODE PROMO']) into a lookup keyed by JenisPromo -> RangeSales.
 * JENIS PROMO / RANGE SALES cells are only populated on the row where they
 * change (merged-cell style export) — this fills them forward, same as a
 * human reading the sheet would.
 */
function parsePeriodeNPlusSheet_(rows2D) {
  var lookup = {}; // jenisPromo -> { rangeSales -> {nas, titip, periodePromoDays} }
  var currentJenis = null;

  rows2D.forEach(function (row) {
    var jenis = row[0] ? String(row[0]).trim() : '';
    var rangeSales = row[1] ? String(row[1]).trim() : '';
    if (jenis) currentJenis = jenis.toUpperCase();
    if (!currentJenis || !rangeSales) return;

    var nas = parsePeriodeWindow_(row[2]);
    var titip = parsePeriodeWindow_(row[3]);
    var periodePromoRaw = row[4] !== undefined ? String(row[4]).trim() : '';
    var periodePromoDaysMatch = periodePromoRaw.match(/(\d+)\s*HARI/i);

    if (!lookup[currentJenis]) lookup[currentJenis] = {};
    lookup[currentJenis][rangeSales.toUpperCase()] = {
      nas: nas,
      titip: titip,
      periodePromoDays: periodePromoDaysMatch ? parseInt(periodePromoDaysMatch[1], 10) : null,
      periodePromoRaw: periodePromoRaw
    };
  });

  return lookup;
}

/**
 * Resolves an actual calculation window (real dates) for a given jenis
 * promo + range sales + promo start date, using the parsed PERIODE N+
 * lookup. distribution = 'NAS' | 'TITIP'.
 * Returns null (never a guessed/default window) if the combination is not
 * found or the sheet value was "-" / unparseable — caller must surface
 * this as a validation BLOCKING issue (section 41: "promo tidak memiliki
 * PERIODE N+").
 */
function resolveCalculationWindow_(periodeLookup, jenisPromo, rangeSales, distribution, promoStartDate) {
  var byRange = periodeLookup[String(jenisPromo).toUpperCase()];
  if (!byRange) return null;
  var entry = byRange[String(rangeSales).toUpperCase()];
  if (!entry) return null;
  var window = distribution === 'TITIP' ? entry.titip : entry.nas;
  if (!window || !window.parsed) return null;

  var start = new Date(promoStartDate);
  start.setDate(start.getDate() + window.startOffsetDays);
  var end = new Date(promoStartDate);
  end.setDate(end.getDate() + window.endOffsetDays);

  return { startDate: start, endDate: end, raw: window.raw };
}

// =========================================================
// CLASSIFICATION ENGINE  (NEW)
// Source of truth: sheet "REKAP TOKO". Classification prefers the supplied
// "STATUS AREA TOKO" / "AREA TOKO" field and keys data by Branch + Store.
// Exact workbook column variants are normalized by the parser.
// =========================================================

function buildStoreClassificationMap_(rekapTokoRows2D, headerRow) {
  var idx = headerIndexByLabel_(headerRow, {
    branch: 'KODE BRANCH', store: 'KODE STORE', namaStore: 'NAMA STORE',
    spd: 'SPD', rangeSales: 'RANGE SALES', jenis: 'JENIS LOKASI',
    tipe: 'TIPE', status: 'STATUS', areaToko: 'AREA TOKO',
    wilayah: 'WILAYAH', keterangan: 'KETERANGAN', branchName: 'BRANCH'
  });

  var map = {};
  rekapTokoRows2D.forEach(function (row) {
    var branch = idx.branch !== undefined ? String(row[idx.branch] || '').trim() : '';
    var store = idx.store !== undefined ? String(row[idx.store] || '').trim() : '';
    if (!branch || !store) return;
    var key = branch + '||' + store;
    var area = idx.areaToko !== undefined ? String(row[idx.areaToko] || '').trim() : '';
    map[key] = {
      branch: branch, store: store,
      namaStore: idx.namaStore !== undefined ? row[idx.namaStore] : '',
      spd: idx.spd !== undefined ? row[idx.spd] : null,
      rangeSales: idx.rangeSales !== undefined ? row[idx.rangeSales] : '',
      jenis: idx.jenis !== undefined ? row[idx.jenis] : '',
      tipe: idx.tipe !== undefined ? row[idx.tipe] : '',
      status: idx.status !== undefined ? row[idx.status] : '',
      areaToko: area, // 'Nasional' | 'Titip' | '' (missing)
      wilayah: idx.wilayah !== undefined ? row[idx.wilayah] : '',
      keterangan: idx.keterangan !== undefined ? row[idx.keterangan] : ''
    };
  });
  return map;
}

/** Classifies one record's distribution type using the REKAP TOKO map.
 *  Never guesses from Range Sales alone (section 18). */
function classifyDistribution_(classificationMap, branch, store) {
  var entry = classificationMap[branch + '||' + store];
  if (!entry) return { distributionType: DISTRIBUTION_UNCLASSIFIED, matched: false };
  // Real AREA TOKO values in REKAP TOKO: "Nasional" and "Toko Titip".
  var area = String(entry.areaToko || '').toUpperCase();
  if (area.indexOf('TITIP') !== -1) return { distributionType: DISTRIBUTION_TITIP, matched: true, entry: entry };
  if (area.indexOf('NASIONAL') !== -1) return { distributionType: DISTRIBUTION_NASIONAL, matched: true, entry: entry };
  return { distributionType: DISTRIBUTION_UNCLASSIFIED, matched: true, entry: entry }; // found but AREA TOKO blank/unknown value
}

function headerIndexByLabel_(headerRow, labelMap) {
  var normalized = headerRow.map(function (h) { return String(h || '').trim().toUpperCase(); });
  var result = {};
  Object.keys(labelMap).forEach(function (key) {
    var idx = normalized.indexOf(labelMap[key]);
    if (idx !== -1) result[key] = idx;
  });
  return result;
}

// =========================================================
// ANOMALY / RULE ENGINE  (NEW)
// Source of truth: sheet "ADJUST N+ FINAL". Correction vs. original brief:
// this is NOT one flat rule table — it is 3 independently-keyed blocks
// confirmed from the workbook:
//   BLOCK A (cols A-H): BUYER, KATEGORI, DIVISI, then ONE "BATAS ATAS N+
//     FINAL" column PER JENIS PROMO (col D=TTM, E=RPM, F=HAP, G=PHPIN,
//     H=JSM — headers read dynamically from row 2, never hardcoded).
//   BLOCK B (col J): flat list of TAG values that mean "not set" for N+.
//   BLOCK C (cols L-O): keyed by JENIS PROMO only -> BATAS BAWAH N+
//     FINAL, PARAMETER 1, PARAMETER 2 (these are promo-level, not
//     category-level).
// This engine NEVER changes N+ Final — it only classifies each record's
// status per section 26 (Normal / Need Review / Warning / Exception /
// Confirmation Required) with a human-readable explanation.
// =========================================================

function loadAdjustRuleSheet_(blockA2D, blockAJenisPromoHeaderRow, blockBTagColumn2D, blockC2D) {
  // ---- Block A: category x jenis-promo upper-bound multiplier table ----
  // blockAJenisPromoHeaderRow = row 2 of columns D..H, e.g. ['TTM','RPM','HAP','PHPIN','JSM']
  var jenisPromoCols = blockAJenisPromoHeaderRow; // dynamic list, index-aligned to blockA2D data columns 3.. (0-based offset from col D)
  var upperBoundRules = []; // { buyer, kategori, divisi, byJenisPromo: { TTM: {type,multiplier}, ... } }

  blockA2D.forEach(function (row) {
    var buyer = row[0] ? String(row[0]).trim() : '';
    var kategori = row[1] ? String(row[1]).trim() : '';
    var divisi = row[2] ? String(row[2]).trim() : '';
    if (!buyer && !kategori) return;
    var byJenisPromo = {};
    jenisPromoCols.forEach(function (jp, i) {
      var cellValue = row[3 + i]; // columns D.. onward
      byJenisPromo[String(jp).trim().toUpperCase()] = parseMultiplierRule_(cellValue);
    });
    upperBoundRules.push({ buyer: buyer, kategori: kategori, divisi: divisi, byJenisPromo: byJenisPromo });
  });

  // ---- Block B: tag "not set" list ----
  var noSettingTags = blockBTagColumn2D
    .map(function (row) { return row[0]; })
    .filter(function (v) { return v !== null && v !== undefined && String(v).trim() !== ''; })
    .map(function (v) { return String(v).trim().toUpperCase(); });

  // ---- Block C: promo-level lower bound + parameters ----
  var byJenisPromo = {}; // JENIS PROMO -> { lowerBound, parameter1, parameter2 }
  blockC2D.forEach(function (row) {
    var jenis = row[0] ? String(row[0]).trim().toUpperCase() : '';
    if (!jenis) return;
    byJenisPromo[jenis] = {
      lowerBound: (row[1] !== undefined && row[1] !== null && row[1] !== '') ? Number(row[1]) : null,
      parameter1: row[2] !== undefined ? String(row[2]).trim() : '',
      parameter2: row[3] !== undefined ? String(row[3]).trim() : ''
    };
  });

  return { upperBoundRules: upperBoundRules, noSettingTags: noSettingTags, byJenisPromoLower: byJenisPromo };
}

function findUpperBoundRule_(ruleSet, buyer, kategori, divisi) {
  // BUYER row with KATEGORI='ALL' & DIVISI='ALL' = buyer-level confirmation warning rule.
  // Otherwise most specific match: buyer+kategori+divisi, then kategori-only ('ALL' buyer).
  var rules = ruleSet.upperBoundRules;
  var exact = rules.filter(function (r) {
    return (r.buyer === buyer || r.buyer === 'ALL') && r.kategori === kategori &&
      (r.divisi === divisi || r.divisi === 'ALL' || !r.divisi);
  });
  if (exact.length) return exact[0];
  var buyerLevel = rules.filter(function (r) {
    return r.buyer === buyer && r.kategori === 'ALL' && r.divisi === 'ALL';
  });
  if (buyerLevel.length) return buyerLevel[0];
  return null;
}

/**
 * Parameter 1: "ASQ 0 DAN CONT% ASQ 0" — checks the record itself.
 * IMPORTANT: ASQ=0 is NOT the same condition as N+=0 (section 23).
 */
function checkParameter1_(record) {
  var asq = Number(record.asq) || 0;
  var contAsqPct = Number(record.contAsqPct) || 0;
  return asq === 0 && contAsqPct === 0;
}

/**
 * Parameter 2: "JIKA TARGET BRANCH DIBAGI JUMLAH TOKO BRANCH HASILNYA
 * TIDAK MELEBIHI TARGET ATAU DEVIASI TIDAK LEBIH DARI 0%"
 * branchTargetQty = sum of Target Qty for this Branch+PLU group.
 * storeCountInBranch = count of active stores in that group.
 * deviasiPct = from ALL sheet-equivalent Deviasi computation.
 * This is WARNING/NEED REVIEW guidance only — never auto-adjusts
 * (confirmed with user: section 26 applies, no auto-adjust cases).
 */
function checkParameter2_(branchTargetQty, storeCountInBranch, targetPerStoreActual, deviasiPct) {
  if (!storeCountInBranch) return false;
  var avgPerStore = branchTargetQty / storeCountInBranch;
  var notExceeding = avgPerStore <= targetPerStoreActual;
  var deviasiNotAbove0 = (Number(deviasiPct) || 0) <= 0;
  return notExceeding || deviasiNotAbove0;
}

/**
 * Evaluates one calculated record against the rule set. Returns a guidance
 * object — NEVER mutates N+ Final (section 26).
 *   status: 'NORMAL' | 'NEED_REVIEW' | 'WARNING' | 'EXCEPTION' | 'CONFIRMATION_REQUIRED'
 *   bounds: { upper, lower } numeric limits derived from the rules (or null), so the
 *           client can re-check a manually adjusted N+ without any hardcoded threshold.
 *   staticFlags: flags that do not depend on the N+ value (tag/category/buyer/param1).
 */
function evaluateRecordAnomaly_(ruleSet, record, jenisPromo, branchAggregate) {
  var explanation = [];
  var staticFlags = [];
  var status = 'NORMAL';
  var ruleMatched = null;
  var jp = String(jenisPromo).trim().toUpperCase();
  var bounds = { upper: null, lower: null };

  function raise_(newStatus) {
    var order = { NORMAL: 0, WARNING: 1, NEED_REVIEW: 2, CONFIRMATION_REQUIRED: 3, EXCEPTION: 4 };
    if (order[newStatus] > order[status]) status = newStatus;
  }

  // TAG exception (section 22).
  if (record.tag !== null && record.tag !== undefined && String(record.tag).trim() !== '' &&
      ruleSet.noSettingTags.indexOf(String(record.tag).trim().toUpperCase()) !== -1) {
    var tagMsg = 'TAG "' + record.tag + '" termasuk daftar TAG YANG TIDAK DISETTING N+ (ADJUST N+ FINAL).';
    staticFlags.push({ code: 'TAG_NOT_SET', label: tagMsg });
    explanation.push(tagMsg);
    ruleMatched = 'TAG:' + record.tag;
    raise_('EXCEPTION');
  }

  var upperRule = findUpperBoundRule_(ruleSet, record.buyer, record.kategori, record.divisi);
  var lowerRule = ruleSet.byJenisPromoLower[jp];

  if (upperRule) {
    var upperCfg = upperRule.byJenisPromo[jp];
    if (upperCfg) {
      if (upperCfg.type === 'BUYER_CONFIRMATION') {
        var bMsg = 'Rule ADJUST N+ FINAL: BUYER CONFIRMATION WARNING (' + record.buyer + ', ' + jp + '). Tidak diubah otomatis — perlu konfirmasi buyer.';
        staticFlags.push({ code: 'BUYER_CONFIRMATION', label: bMsg });
        explanation.push(bMsg);
        ruleMatched = ruleMatched || ('BUYER:' + record.buyer);
        raise_('CONFIRMATION_REQUIRED');
      } else if (upperCfg.type === 'NOT_SET') {
        var nMsg = 'Kategori "' + record.kategori + '" TIDAK DISETTING N+ untuk promo ' + jp + '.';
        staticFlags.push({ code: 'CATEGORY_NOT_SET', label: nMsg });
        explanation.push(nMsg);
        ruleMatched = ruleMatched || ('CATEGORY:' + record.kategori + '/' + jp);
        raise_('EXCEPTION');
      } else if (upperCfg.type === 'MULTIPLIER' && record.c2) {
        bounds.upper = upperCfg.multiplier * Number(record.c2);
        var rText = upperCfg.multiplier + ' KALI DARI C2 (' + jp + ')';
        ruleMatched = ruleMatched || rText;
        bounds.upperRule = rText;
        if (Number(record.nPlusFinal) > bounds.upper) {
          explanation.push('N+ Final (' + record.nPlusFinal + ') melebihi batas atas ' + rText + ' = ' + bounds.upper + '.');
          raise_('NEED_REVIEW');
        }
      }
    }
  }

  if (lowerRule && lowerRule.lowerBound !== null && lowerRule.lowerBound !== undefined && !isNaN(lowerRule.lowerBound)) {
    bounds.lower = lowerRule.lowerBound;
    if (Number(record.nPlusFinal) < bounds.lower) {
      explanation.push('N+ Final (' + record.nPlusFinal + ') di bawah batas bawah (' + bounds.lower + ') untuk promo ' + jp + '.');
      ruleMatched = (ruleMatched ? ruleMatched + '; ' : '') + 'BATAS BAWAH:' + bounds.lower;
      raise_('NEED_REVIEW');
    }
  }

  if (checkParameter1_(record)) {
    var p1 = 'PARAMETER 1: ASQ=0 dan CONT%ASQ=0 (toko tidak berkontribusi historis).';
    staticFlags.push({ code: 'PARAM1_ASQ0', label: p1 });
    explanation.push(p1);
    raise_('WARNING');
  }

  // PARAMETER 2 stays disabled unless a branchAggregate is supplied (definition of
  // "tidak melebihi target" still needs confirmation).
  if (branchAggregate && lowerRule && lowerRule.parameter2) {
    if (checkParameter2_(branchAggregate.branchTargetQty, branchAggregate.storeCountInBranch,
        branchAggregate.targetPerStoreActual, branchAggregate.deviasiPct)) {
      explanation.push('PARAMETER 2 terpenuhi.');
      raise_('WARNING');
    }
  }

  return { status: status, ruleMatched: ruleMatched, explanation: explanation, bounds: bounds, staticFlags: staticFlags };
}

// =========================================================
// TARGET SHEET PARSER  (NEW)
// Source of truth: sheet "Target". Confirmed layout from the uploaded
// workbook: real header spans TWO rows (row6 + row7 in the source file),
// with branch codes read dynamically from row7 — never hardcoded.
//   Row6: NO | BUYER | PLU | DESCP | MEKANISME_PROMO | C2 | TAG (group
//         start) | ... | TARGET OGM (group start) | ... | TOTAL
//   Row7: (blank for the fixed cols) | <branch1> <branch2> ... (TAG group)
//         | <branch1> <branch2> ... (TARGET OGM group, same branch order)
//   Data rows follow immediately after.
// The TAG group and TARGET OGM group are assumed to list branches in the
// SAME order (confirmed in the sample workbook) — this is verified at
// parse time and flagged as a TODO/validation issue if it ever isn't.
// =========================================================

function parseTargetSheet_(headerRow6, headerRow7, dataRows2D) {
  var warnings = [];

  var idxNo = headerRow6.indexOf('NO');
  var idxBuyer = headerRow6.indexOf('BUYER');
  var idxPlu = headerRow6.indexOf('PLU');
  var idxDescp = headerRow6.indexOf('DESCP');
  var idxMekanisme = headerRow6.indexOf('MEKANISME_PROMO');
  var idxC2 = headerRow6.indexOf('C2');
  var idxTagStart = headerRow6.indexOf('TAG');
  var idxTotal = headerRow6.indexOf('TOTAL');

  // TARGET OGM group start: first cell in row6 containing "TARGET OGM"
  var idxOgmStart = -1;
  for (var i = 0; i < headerRow6.length; i++) {
    if (String(headerRow6[i] || '').toUpperCase().indexOf('TARGET OGM') !== -1) { idxOgmStart = i; break; }
  }

  if (idxTagStart === -1 || idxOgmStart === -1) {
    throw new Error('Sheet Target: kolom TAG atau TARGET OGM tidak ditemukan pada header row6. Periksa struktur file.');
  }

  // Collect branch codes for TAG group: contiguous non-empty cells in row7
  // starting at idxTagStart, until we hit the OGM group start column.
  var tagBranches = [];
  for (var c = idxTagStart; c < idxOgmStart; c++) {
    var v = String(headerRow7[c] || '').trim();
    if (v) tagBranches.push({ col: c, branch: v });
  }
  // Collect branch codes for OGM group: from idxOgmStart until idxTotal
  // (or end of row if TOTAL not found).
  var ogmEnd = idxTotal !== -1 ? idxTotal : headerRow7.length;
  var ogmBranches = [];
  for (var c2 = idxOgmStart; c2 < ogmEnd; c2++) {
    var v2 = String(headerRow7[c2] || '').trim();
    if (v2) ogmBranches.push({ col: c2, branch: v2 });
  }

  if (tagBranches.length !== ogmBranches.length) {
    warnings.push({
      level: 'warning',
      title: 'Jumlah branch TAG dan TARGET OGM tidak sama',
      detail: 'TAG: ' + tagBranches.length + ' kolom, TARGET OGM: ' + ogmBranches.length + ' kolom. Periksa header row7 sheet Target.'
    });
  } else {
    for (var k = 0; k < tagBranches.length; k++) {
      if (tagBranches[k].branch !== ogmBranches[k].branch) {
        warnings.push({
          level: 'warning',
          title: 'Urutan branch TAG vs TARGET OGM tidak sinkron',
          detail: 'Posisi ' + k + ': TAG="' + tagBranches[k].branch + '" vs OGM="' + ogmBranches[k].branch + '"'
        });
      }
    }
  }

  var items = dataRows2D.map(function (row) {
    if (!row || (idxPlu !== -1 && !row[idxPlu])) return null;
    var tagByBranch = {};
    var targetOgmByBranch = {};
    tagBranches.forEach(function (b) { tagByBranch[b.branch] = row[b.col]; });
    ogmBranches.forEach(function (b) {
      var v = row[b.col];
      targetOgmByBranch[b.branch] = (v === '-' || v === '' || v === undefined) ? null : Number(v);
    });
    return {
      no: idxNo !== -1 ? row[idxNo] : null,
      buyer: idxBuyer !== -1 ? String(row[idxBuyer] || '').trim() : '',
      plu: idxPlu !== -1 ? String(row[idxPlu] || '').trim() : '',
      descp: idxDescp !== -1 ? String(row[idxDescp] || '').trim() : '',
      mekanismePromo: idxMekanisme !== -1 ? row[idxMekanisme] : '',
      c2: idxC2 !== -1 ? Number(row[idxC2]) || null : null,
      tagByBranch: tagByBranch,
      targetOgmByBranch: targetOgmByBranch,
      total: idxTotal !== -1 ? row[idxTotal] : null
    };
  }).filter(function (x) { return x !== null; });

  return { items: items, branches: tagBranches.map(function (b) { return b.branch; }), warnings: warnings };
}

/** Builds a PLU -> Target-sheet-item lookup for O(1) joins during calc. */


// =========================================================
// REKAP ITEM PARSER  (NEW)
// Source of truth: sheet "REKAP ITEM" — product master (category, division,
// buyer). Header confirmed: PLU | BARCODE | DESCP | KATEGORI |
// SUB KATAGORI | DIVISI | BUYER HO | MD MGR HO | PRINSIPAL.
// Used to enrich each record with BUYER/KATEGORI/DIVISI so the Rule Engine
// (ADJUST N+ FINAL, keyed by Buyer+Kategori+Divisi) can match it.
// =========================================================

function parseRekapItemSheet_(headerRow, dataRows2D) {
  var idx = headerIndexByLabel_(headerRow, {
    plu: 'PLU', barcode: 'BARCODE', descp: 'DESCP', kategori: 'KATEGORI',
    subKategori: 'SUB KATAGORI', divisi: 'DIVISI', buyerHo: 'BUYER HO',
    mdMgrHo: 'MD MGR HO', prinsipal: 'PRINSIPAL'
  });
  var map = {};
  dataRows2D.forEach(function (row) {
    if (idx.plu === undefined) return;
    var plu = String(row[idx.plu] || '').trim();
    if (!plu) return;
    map[plu] = {
      plu: plu,
      barcode: idx.barcode !== undefined ? row[idx.barcode] : '',
      descp: idx.descp !== undefined ? row[idx.descp] : '',
      kategori: idx.kategori !== undefined ? String(row[idx.kategori] || '').trim() : '',
      subKategori: idx.subKategori !== undefined ? row[idx.subKategori] : '',
      divisi: idx.divisi !== undefined ? String(row[idx.divisi] || '').trim() : '',
      buyerHo: idx.buyerHo !== undefined ? String(row[idx.buyerHo] || '').trim() : '',
      mdMgrHo: idx.mdMgrHo !== undefined ? row[idx.mdMgrHo] : '',
      prinsipal: idx.prinsipal !== undefined ? row[idx.prinsipal] : ''
    };
  });
  return map;
}

// =========================================================
// FULL ORCHESTRATION  (NEW)
// Ties RAW ingestion -> Target join -> Classification -> Calculation
// Engine -> Anomaly evaluation into one pass, producing records in the
// shape the EXISTING record persistence layer (RECORD_HEADERS /
// saveProjectSnapshot / saveProjectRecordsBatch) already expects, so it
// plugs into the current save/audit/SND/resume pipeline without changing
// that pipeline's contract.
//
// This function does NOT read files from Drive/Sheets itself — it takes
// already-parsed inputs so it stays testable in isolation. The thin
// wrapper that loads the actual Target/RAW/REKAP TOKO/REKAP ITEM/
// PERIODE N+/ADJUST N+ FINAL source files and calls this is
// `runProjectCalculation` below.
// =========================================================

function computeProjectRecords_(opts) {
  // opts: {
  //   rawIngestedFiles: [ ingestRawFile_() results, one per branch file ],
  //   targetItems: parseTargetSheet_().items,
  //   rekapItemMap: parseRekapItemSheet_() result,
  //   classificationMap: buildStoreClassificationMap_() result,
  //   ruleSet: loadAdjustRuleSheet_() result,
  //   jenisPromo: 'PHPIN' | 'TTM' | ... (from project metadata, never hardcoded)
  // }
  var merged = mergeRawFiles_(opts.rawIngestedFiles);
  var targetLookup = buildTargetLookup_(opts.targetItems);
  var warnings = merged.warnings.slice();

  // Group RAW records by Branch+PLU (calculation engine unit).
  var groups = {};
  merged.records.forEach(function (r) {
    var key = r.branch + '||' + r.plu;
    if (!groups[key]) groups[key] = [];
    groups[key].push(r);
  });

  var finalRecords = [];
  var allPartials = [];
  var branchWarned = {};
  warnings.push({
    level: 'info', title: 'PARAMETER 2 belum diaktifkan (NEED CONFIRMATION)',
    detail: 'Definisi Deviasi/Gap pada sheet ALL merujuk sel kosong (V4/V5); kondisi PARAMETER 2 tidak dievaluasi sampai definisinya dikonfirmasi.'
  });

  Object.keys(groups).forEach(function (key) {
    var groupRecords = groups[key];
    var samplePlu = groupRecords[0].plu;
    var targetItem = targetLookup[samplePlu];
    var rawBranch = groupRecords[0].branch;
    var targetBranch = (opts.branchMap && opts.branchMap[rawBranch]) || rawBranch;
    if (targetItem && targetItem.targetOgmByBranch[targetBranch] === undefined && !branchWarned[rawBranch]) {
      branchWarned[rawBranch] = true;
      warnings.push({
        level: 'error', title: 'Branch RAW tidak terpetakan ke branch Target',
        detail: 'Branch RAW "' + rawBranch + '" tidak ada di header Target (' + Object.keys(targetItem.targetOgmByBranch).join(', ') + '). Upload master BRANCH_MAP (RAW code -> Target code). NEED CONFIRMATION.'
      });
    }

    if (!targetItem) {
      warnings.push({
        level: 'error', title: 'PLU tidak ditemukan di sheet Target',
        detail: 'PLU ' + samplePlu + ' ada di RAW tapi tidak ada di Target.'
      });
    }

    // Inject C2 (from Target, master parameter — never derived) into each
    // record before running the calculation engine, since Matrix N+/
    // N+Final formulas don't need C2 but the anomaly engine does.
    groupRecords.forEach(function (r) {
      r.c2 = targetItem ? targetItem.c2 : null;
      var item = opts.rekapItemMap[samplePlu];
      r.buyer = item ? item.buyerHo : (targetItem ? targetItem.buyer : '');
      r.kategori = item ? item.kategori : '';
      r.divisi = item ? item.divisi : '';
      r.tag = targetItem ? targetItem.tagByBranch[targetBranch] : null;
      r.targetOgm = targetItem ? targetItem.targetOgmByBranch[targetBranch] : null;
    });

    var calcResult = calculateBranchPluGroup_(groupRecords);

    // Branch-level aggregate for Parameter 2 (evaluated once per group,
    // reused per record).
    // Target Qty in RAW is the BRANCH target repeated on every store row (verified:
    // BKS!L19:L424 all = 1320). Use the source value as-is; never sum it.
    var branchTargetQtySum = groupRecords.reduce(function (m, r) { return Math.max(m, Number(r.targetQty) || 0); }, 0);
    var ogmForBranch = targetItem ? targetItem.targetOgmByBranch[targetBranch] : null;
    if (ogmForBranch === undefined) ogmForBranch = null;
    // Business definitions (confirmed by owner):
    //   Gap      = Target OGM - Total Qty N+ Final (all stores)
    //   Deviasi  = (Total Qty - Target Qty) / Target Qty
    var groupTotalQty = calcResult.records.reduce(function (sum, x) { return sum + (Number(x.nPlusFinal) || 0); }, 0);
    var groupGap = ogmForBranch === null ? 0 : ogmForBranch - groupTotalQty;
    var deviasiPct = branchTargetQtySum > 0 ? (groupTotalQty - branchTargetQtySum) / branchTargetQtySum * 100 : 0;
    var partial = { plu: samplePlu, deskripsi: targetItem ? targetItem.descp : '', c2: targetItem ? targetItem.c2 : null,
      branch: rawBranch, targetBranch: targetBranch,
      targetOgmBranch: ogmForBranch, targetOgmTotal: targetItem && targetItem.total !== undefined && targetItem.total !== '' && targetItem.total !== '-' ? Number(targetItem.total) : null,
      targetQtyBranch: branchTargetQtySum, totalTitip: 0, totalReguler: 0, unclassified: 0,
      maxNPlus: null, minNPlus: null };
    allPartials.push(partial);
    var branchAggregate = {
      branchTargetQty: branchTargetQtySum,
      storeCountInBranch: groupRecords.length,
      targetPerStoreActual: groupRecords.length ? branchTargetQtySum / groupRecords.length : 0,
      deviasiPct: deviasiPct
    };

    calcResult.records.forEach(function (r) {
      var classification = classifyDistribution_(opts.classificationMap, r.branch, r.store);
      if (!classification.matched) {
        warnings.push({
          level: 'warning', title: 'Store tidak ditemukan di REKAP TOKO',
          detail: 'Branch ' + r.branch + ' / Store ' + r.store + ' -> CLASSIFICATION MISSING'
        });
      }

      // PARAMETER 2 is NOT evaluated: its wording is ambiguous vs. workbook data
      // (ALL!J3/J4 Deviasi/Gap reference empty cells V4/V5). NEED CONFIRMATION.
      var anomaly = evaluateRecordAnomaly_(opts.ruleSet, r, opts.jenisPromo, null);

      var pv = Number(r.nPlusFinal) || 0;
      if (classification.distributionType === DISTRIBUTION_TITIP) partial.totalTitip += pv;
      else if (classification.distributionType === DISTRIBUTION_NASIONAL) partial.totalReguler += pv;
      else partial.unclassified += pv;
      partial.maxNPlus = partial.maxNPlus === null ? pv : Math.max(partial.maxNPlus, pv);
      partial.minNPlus = partial.minNPlus === null ? pv : Math.min(partial.minNPlus, pv);

      var whAllocation = false; // SND can still override this later per section 31

      finalRecords.push({
        recordId: r.branch + '_' + r.store + '_' + r.plu,
        branch: r.branch,
        kdStore: r.store,
        namaStore: r.namaStore,
        plu: r.plu,
        product: (targetItem ? targetItem.descp : (opts.rekapItemMap[r.plu] ? opts.rekapItemMap[r.plu].descp : '')),
        targetOgm: ogmForBranch,
        targetBranch: targetBranch,
        rangeSales: r.rangeSales,
        jenis: r.jenis,
        type: r.type,
        spd: r.spd,
        hk: r.hk,
        tanggalBuka: r.tanggalBuka,
        asq: r.asq,
        contAsqPct: r.contAsqPct,
        targetQtyCabang: branchTargetQtySum,
        targetQtyToko: r.targetQty, // untouched source value — never derived via ASQ ratio
        nPlusContrib: r.nPlusByContrib,
        matrixNPlus: r.matrixNPlus,
        deviasiPct: deviasiPct,
        gap: groupGap,
        c2: r.c2,
        nPlusCalculated: r.nPlusFinal,
        nPlusFinal: r.nPlusFinal, // may be overwritten later by manual adjustment / SND
        adjustment: 0,
        status: anomaly.status,
        anomaly: anomaly.ruleMatched || '',
        isWhAllocation: whAllocation,
        adjustmentReason: '',
        formulaVersion: FORMULA_VERSION,
        ruleVersion: RULE_VERSION,
        updatedAt: nowIso_(),
        updatedBy: '',
        distributionType: classification.distributionType,
        nPlusAfterReview: '',
        nPlusAfterSND: '',
        reviewStatus: anomaly.status,
        sndAction: '',
        sndMatchStatus: '',
        ruleExplanation: anomaly.explanation.join(' | '),
        ruleBounds: anomaly.bounds || null,
        staticFlags: anomaly.staticFlags || [],
        branchStats: calcResult.branchStats
      });
    });
  });

  return {
    records: finalRecords, warnings: warnings, duplicates: merged.duplicates,
    allPartials: allPartials,
    allSummary: aggregateAllSummary_(allPartials)
  };
}

/**
 * ALL sheet per-PLU summary (section 16), aggregated from per Branch x PLU
 * partials so it works across several RAW files / several calls.
 *   Target OGM   = sum of Target OGM of the branches included
 *   Target Qty   = sum of RAW Target Qty (branch level) of the branches included
 *   Total Qty    = SUM N+ Final of all stores (titip + reguler [+ unclassified])
 *   Gap          = Target OGM - Total Qty
 *   Deviasi      = (Total Qty - Target Qty) / Target Qty
 * `complete` is true only when the included branches cover the Target sheet's
 * TOTAL OGM (i.e. every branch in Target has been processed).
 */


/** Client-callable: aggregate partials collected from one or more runProjectCalculation calls. */
function finalizeAllSummary(partials) {
  return jsonSafeForClient_(aggregateAllSummary_(partials));
}

// =========================================================
// LEGACY MASTER DATA CACHE.
// ACTIVE processing reads named master sheets directly from "N Plus Database".
// The web app never uploads or overwrites master data.
// =========================================================

var SHEET_MASTER_DATA = 'MASTER_DATA';
// One master data source is split across MANY rows (chunks) because a Google
// Sheets cell holds at most 50,000 characters and REKAP ITEM alone is ~23k rows.
var MASTER_DATA_HEADERS = ['Key', 'ChunkIndex', 'UpdatedAt', 'UpdatedBy', 'RowCount', 'PayloadChunk'];
var MASTER_DATA_KEYS = ['REKAP_TOKO', 'REKAP_ITEM', 'ADJUST_N_PLUS_FINAL', 'PERIODE_N_PLUS', 'BRANCH_MAP'];
// BRANCH_MAP (optional): rows of [RAW/REKAP TOKO branch code, TARGET sheet branch code],
// e.g. ['SCZ1','BKS']. NOT present in the source workbook -> NEED CONFIRMATION from user.
var MASTER_CHUNK_SIZE_ = 45000;

// Default RAW/REKAP-TOKO branch code -> Target-sheet branch code. Provided by the
// business owner (by branch name); used ONLY when no BRANCH_MAP master data has
// been uploaded, and overridable from the Data Preparation page.
// Configuration fallback supplied by the business owner. Once BRANCH_MAP exists,
// the spreadsheet configuration wins and this object is not treated as a rule.
var DEFAULT_BRANCH_MAP_ = {
  SCZ1: 'BKS',  // Bekasi
  SEZ1: 'MKS',  // Makassar
  SFZ1: 'MDN',  // Medan
  SGZ1: 'SMD',  // Samarinda
  SHZ1: 'BTG',  // Bitung
  SLZ1: 'PSN',  // Pasuruan
  SNZ1: 'ABN',  // Ambon
  SOZ1: 'PLU2', // Palu
  SQZ1: 'BYL',  // Boyolali
  SRZ1: 'KDR2', // Kendari
  SSZ1: 'MDO2'  // Manado
};

/** Client-callable: current branch map as "RAW=TARGET" lines (uploaded map, else defaults). */

function ensureMasterDataSchema_(ss) {
  ensureSheetWithHeaders_(ss, SHEET_MASTER_DATA, MASTER_DATA_HEADERS);
}

/**
 * Saves one master data source (2D array from XLSX.utils.sheet_to_json(...,{header:1}))
 * replacing any previous version of the same key.
 */

/** Loads one master data source back as a 2D array, or null if never uploaded. */

/** Client-callable: status of all master data sources (uploaded? when? how many rows?). */

// =========================================================
// PROJECT CALCULATION ENTRY POINT  (NEW — callable from Index.html)
// This is the ONLY function the client should call to run calculation.
// It takes the already-parsed Target 2D array and RAW 2D arrays (client
// still uses XLSX.utils.sheet_to_json(sheet,{header:1}) exactly as it
// does today for file reading — no file-parsing changes needed client
// side), pulls the cached master data, and runs the full engine
// server-side per section 46 ("business logic harus berada di
// Code.gs/service layer, Index.html hanya menangani UI").
//
// rawFilesPayload: [ { branchCodeHint, fileName, rows2D } ] — rows2D is
// EXACTLY what XLSX.utils.sheet_to_json(sheet,{header:1,defval:""}) gives
// for the RAW file's first sheet (SheetJS already resolves the source
// HTML table's rowspan/colspan into a flat grid, same shape our
// ingestRawFile_ grid parser produces for the .xls-as-HTML case — if the
// client instead has the raw file TEXT, rawFilesPayload can carry
// { rawHtmlText } instead and this function will run it through
// ingestRawFile_ itself).
// =========================================================


/**
 * Same grid-interpretation logic as ingestRawFile_, but for a 2D array
 * that's already been parsed (e.g. by SheetJS client-side) instead of raw
 * HTML text. Shares all column-detection logic via a common helper.
 */




// =========================================================
// WEB APP ENTRY POINTS (existing — unchanged)
// =========================================================

function doGet() {
  var evaluated = HtmlService.createTemplateFromFile('Index').evaluate();
  var compactContent = trimRenderedHtmlComments_(evaluated.getContent());
  return HtmlService.createHtmlOutput(compactContent)
    .setTitle('Kalkulasi N Plus')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function trimRenderedHtmlComments_(html) {
  var content = String(html || '');
  var output = '';
  var cursor = 0;
  var protectedBlocks = /<script\b[^>]*>[\s\S]*?<\/script\s*>|<style\b[^>]*>[\s\S]*?<\/style\s*>/gi;
  var blockMatch;
  while ((blockMatch = protectedBlocks.exec(content))) {
    output += content.slice(cursor, blockMatch.index).replace(/<!--[\s\S]*?-->/g, '');
    if (/^<style\b/i.test(blockMatch[0])) {
      output += blockMatch[0].replace(/\/\*[\s\S]*?\*\//g, '');
    } else {
      output += blockMatch[0];
    }
    cursor = blockMatch.index + blockMatch[0].length;
  }
  output += content.slice(cursor).replace(/<!--[\s\S]*?-->/g, '');
  return output;
}

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

function getBootstrapInfo() {
  return {
    success: true,
    formulaVersion: FORMULA_VERSION,
    ruleVersion: RULE_VERSION,
    databaseName: getDb_().getName()
  };
}

function getDatabaseInfo() {
  try {
    var ss = getDb_();
    return {
      success: true,
      name: ss.getName(),
      url: ss.getUrl(),
      id: ss.getId()
    };
  } catch (err) {
    return friendlyError_('getDatabaseInfo', err);
  }
}


// =========================================================
// DATABASE BOOTSTRAP
// =========================================================

function getDb_(skipSchemaAssurance) {
  // Use the same container in editor, triggers and deployed web apps.
  // An active spreadsheet or stale BOUND_SPREADSHEET_ID must not redirect saves.
  // Permission/access failures propagate; never fall back to another workbook.
  var ss = SpreadsheetApp.openById(DATABASE_SPREADSHEET_ID);
  if (!skipSchemaAssurance) ensureCoreSheets_(ss);
  return ss;
}

function ensureCoreSheets_(ss) {
  ensureProjectsSchema_(ss);
  ensureAuditSchema_(ss);
  // Classification master is read directly from REKAP TOKO. The legacy
  // CLASSIFICATION sheet is no longer created/maintained by the web app.
  ensureSndFeedbackSchema_(ss);

  // Remove the blank default "Sheet1" the first time the DB spreadsheet
  // is created, so PROJECTS is not confusingly hidden behind it.
  var defaultSheet = ss.getSheetByName('Sheet1');
  if (defaultSheet && ss.getSheets().length > 1 && defaultSheet.getLastRow() === 0) {
    try { ss.deleteSheet(defaultSheet); } catch (e) { /* ignore */ }
  }
}

function ensureSheetWithHeaders_(ss, name, headers) {
  var sh = ss.getSheetByName(name);

  if (!sh) {
    sh = ss.insertSheet(name);
    sh.appendRow(headers);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  } else if (sh.getLastRow() === 0) {
    sh.appendRow(headers);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  }

  return sh;
}

function ensureAuditSchema_(ss) {
  var sh = ensureSheetWithHeaders_(ss, SHEET_AUDIT, AUDIT_HEADERS);
  migrateSheetHeaders_(sh, ['PreviousStatus', 'NewStatus', 'RequestId']);
  return sh;
}

// Generic, additive-only header migration: appends any column in
// `expectedExtraHeaders` that is missing from the sheet, WITHOUT touching
// any existing column, order, or data. Safe to call every time a sheet is
// opened — a no-op once the sheet is already up to date. This is how old
// PROJECTS rows / old per-project record sheets pick up the new N+
// workflow columns the first time they are read after this deploy.
function migrateSheetHeaders_(sh, expectedExtraHeaders) {
  var lastCol = Math.max(1, sh.getLastColumn());
  var headers = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(function (v) { return String(v || '').trim(); });
  var changed = false;

  (expectedExtraHeaders || []).forEach(function (header) {
    if (headers.indexOf(header) === -1) {
      sh.getRange(1, sh.getLastColumn() + 1).setValue(header);
      headers.push(header);
      changed = true;
    }
  });

  if (changed) {
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, sh.getLastColumn()).setFontWeight('bold');
  }
  return sh;
}

function ensureProjectsSchema_(ss) {
  var sh = ensureSheetWithHeaders_(ss, SHEET_PROJECTS, PROJECTS_HEADERS);
  return migrateSheetHeaders_(sh, PROJECTS_HEADERS);
}

function ensureClassificationSchema_(ss) {
  return ensureSheetWithHeaders_(ss, SHEET_CLASSIFICATION, CLASSIFICATION_HEADERS);
}

function ensureSndFeedbackSchema_(ss) {
  var sh = ensureSheetWithHeaders_(ss, SHEET_SND_FEEDBACK, SND_FEEDBACK_HEADERS);
  return migrateSheetHeaders_(sh, SND_FEEDBACK_HEADERS);
}

// Ensures a per-project record sheet has every current RECORD_HEADERS
// column, additive-only. Call before reading/writing any project sheet
// that may have been created by an older deploy.
function ensureRecordSchema_(ss, projectId) {
  if (simpleV70ReadExternalRef_(projectId)) {
    throw new Error('Project memakai snapshot Simple di file project. Gunakan Save Project, bukan penulisan record format lama.');
  }
  var sh = ss.getSheetByName(projectId);
  // During the short staging-sheet rename, a concurrent legacy reader must
  // not create a new empty project sheet and obstruct the commit/rollback.
  if (!sh && PropertiesService.getScriptProperties().getProperty(simpleV70ActiveKey_(projectId))) {
    throw new Error('Snapshot project sedang disimpan. Coba buka kembali setelah Save selesai.');
  }
  if (!sh) return ensureSheetWithHeaders_(ss, projectId, RECORD_HEADERS);
  if (isProjectSimpleV70_(sh)) {
    throw new Error('Project memakai snapshot ringkas. Buka kembali project dan jalankan workflow dari state aktif; format record lama tidak dapat ditulis ke sheet ini.');
  }
  return migrateSheetHeaders_(sh, RECORD_HEADERS);
}


// =========================================================
// GENERIC HELPERS
// =========================================================

function nowIso_() {
  return new Date().toISOString();
}

function isWorkflowStageValueV2_(value) {
  var v = normV2_(value || '');
  return [
    'DRAFT','INPUT_READY','CALCULATED','ALL_READY','CLASSIFIED','IN_REVIEW',
    'PARTIALLY_ADJUSTED','SND_PROCESSED','RESUME_READY','READY_TO_FINALIZE',
    'FINALIZED','EXPORTED','CONSOLIDATED','WAITING_SND','WAITING SND',
    'IN REVIEW','READY TO FINALIZE','RESUME READY','SND PROCESSED'
  ].indexOf(v) >= 0;
}


function getCurrentUser_(fallbackName) {
  try {
    var email = Session.getActiveUser().getEmail();
    if (email) return email;
  } catch (e) { /* ignore */ }
  return fallbackName || 'Dashboard User';
}

function headerIndexMap_(sh) {
  var lastCol = sh.getLastColumn();
  var headers = sh.getRange(1, 1, 1, lastCol).getValues()[0];
  var map = {};
  headers.forEach(function (h, i) { map[String(h)] = i; });
  return map;
}

function zipToObject_(keys, headers, rowValues) {
  var obj = {};
  headers.forEach(function (header, i) {
    var idx = keys.indexOf(header);
    // not used directly; see specific mappers below
  });
  return obj;
}

function recordRowToObject_(headerMap, rowValues) {
  var obj = {};
  RECORD_HEADERS.forEach(function (header, i) {
    var key = RECORD_FIELD_KEYS[i];
    var colIdx = headerMap[header];
    obj[key] = (colIdx === undefined) ? '' : rowValues[colIdx];
  });
  return obj;
}

function recordObjectToRowArray_(record) {
  return RECORD_HEADERS.map(function (header, i) {
    var key = RECORD_FIELD_KEYS[i];
    var val = record[key];
    return (val === undefined || val === null) ? '' : val;
  });
}

function projectRowToObject_(headerMap, rowValues) {
  var obj = {};
  PROJECTS_HEADERS.forEach(function (header, i) {
    var key = PROJECT_FIELD_KEYS[i];
    var colIdx = headerMap[header];
    obj[key] = (colIdx === undefined) ? '' : rowValues[colIdx];
  });
  return obj;
}

// PROJECTS is an additive schema. Historical databases may have the same
// columns in a different physical order depending on which app version first
// appended them. Never write project rows by PROJECT_FIELD_KEYS position.
// Always map logical fields back to the ACTUAL header row so fields such as
// PromoType cannot accidentally receive ProjectStage/Status values.
function projectFieldKeyByHeaderV2_(header) {
  var idx = PROJECTS_HEADERS.indexOf(String(header || '').trim());
  return idx >= 0 ? PROJECT_FIELD_KEYS[idx] : '';
}

function buildProjectRowForActualHeadersV2_(sh, projectObj, existingValues) {
  var lastCol = Math.max(1, sh.getLastColumn());
  var headers = sh.getRange(1, 1, 1, lastCol).getValues()[0];
  var existing = existingValues || [];
  return headers.map(function (header, colIdx) {
    var key = projectFieldKeyByHeaderV2_(header);
    if (!key) return existing[colIdx] === undefined ? '' : existing[colIdx];
    var value = projectObj ? projectObj[key] : '';
    return value === undefined || value === null ? '' : value;
  });
}





function friendlyError_(context, err) {
  var detail = '';
  try {
    detail = err && err.message ? String(err.message) : String(err || 'Unknown error');
    Logger.log(context + ' :: ' + (err && err.stack ? err.stack : detail));
  } catch (e) {
    detail = 'Unknown server error';
  }
  return {
    success: false,
    message: 'Proses gagal: ' + detail
  };
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(LOCK_TIMEOUT_MS);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}


// =========================================================
// PROJECT ID GENERATION
// =========================================================

function generateProjectId_(ss) {
  var sh = ss.getSheetByName(SHEET_PROJECTS);
  var today = new Date();
  var datePart = Utilities.formatDate(today, Session.getScriptTimeZone() || 'Asia/Jakarta', 'yyyyMMdd');
  var prefix = 'PRJ_' + datePart + '_';

  var lastRow = sh.getLastRow();
  var maxSeq = 0;

  if (lastRow > 1) {
    var ids = sh.getRange(2, 1, lastRow - 1, 1).getValues();
    ids.forEach(function (r) {
      var id = String(r[0] || '');
      if (id.indexOf(prefix) === 0) {
        var seq = parseInt(id.substring(prefix.length), 10);
        if (!isNaN(seq) && seq > maxSeq) maxSeq = seq;
      }
    });
  }

  var next = maxSeq + 1;
  var seqStr = (next < 10 ? '00' : (next < 100 ? '0' : '')) + next;
  return prefix + seqStr;
}


// =========================================================
// PROJECT CRUD
// =========================================================

function validatePromoPeriodV100_(promoType, periodStart, periodEnd) {
  var promo = normV2_(promoType);
  var start = parsePromoStartV2_(periodStart);
  var end = parsePromoStartV2_(periodEnd);
  if (!promo || !start || !end || end < start) return { valid: true, warning: '', durationDays: 0 };

  var durationDays = Math.floor((end.getTime() - start.getTime()) / 86400000) + 1;
  var expected = '';
  var valid = true;
  if (promo === 'TTM') {
    expected = '2 pekan (14 hari)';
    valid = durationDays === 14;
  } else if (promo === 'RPM' || promo === 'HAP' || promo === 'PHPIN') {
    expected = '1 pekan (7 hari)';
    valid = durationDays === 7;
  } else if (promo === 'JSM') {
    expected = '3 sampai 5 hari';
    valid = durationDays >= 3 && durationDays <= 5;
  } else {
    return { valid: true, warning: '', durationDays: durationDays };
  }

  return {
    valid: valid,
    durationDays: durationDays,
    expected: expected,
    warning: valid ? '' : 'Peringatan periode promo: ' + promo + ' seharusnya ' + expected +
      ', tetapi periode dipilih ' + durationDays + ' hari.'
  };
}

function createProject(promoName, periodStart, periodEnd, userName, promoType, requestId) {
  try {
    if (!promoName || !String(promoName).trim()) {
      return { success: false, message: 'Promo Name wajib diisi.' };
    }
    if (!promoType || !String(promoType).trim()) {
      return { success: false, message: 'Jenis Promo wajib dipilih dari master PERIODE N+.' };
    }
    if (!periodStart || !periodEnd) {
      return { success: false, message: 'Period Start dan Period End wajib diisi.' };
    }
    if (String(periodEnd) < String(periodStart)) {
      return { success: false, message: 'Period End tidak boleh lebih awal dari Period Start.' };
    }
    var promoPeriodValidation = validatePromoPeriodV100_(promoType, periodStart, periodEnd);
    requestId = String(requestId || '').trim();
    if (requestId && !/^[A-Za-z0-9_-]{16,128}$/.test(requestId)) {
      return {success:false, message:'Create Request ID tidak valid.'};
    }

    return withLock_(function () {
      var ss = getDb_(true);
      ensureProjectsSchema_(ss);
      var sh = ss.getSheetByName(SHEET_PROJECTS);
      var user = getCurrentUser_(userName);
      var now = nowIso_();
      var properties = requestId ? PropertiesService.getScriptProperties() : null;
      var pendingKey = requestId ? 'NPLUS_CREATE_PROJECT_V79_' + requestId : '';
      var existing = requestId ? findProjectByCreateRequestV79_(ss, requestId) : null;
      if (existing) {
        ensureSheetWithHeaders_(ss, existing.data.projectId, RECORD_HEADERS);
        ensureProjectCreatedAuditV79_(ss, existing.data, user, requestId);
        if (pendingKey) properties.deleteProperty(pendingKey);
          return {
            success:true,
            project:existing.data,
            reused:true,
            periodWarning:promoPeriodValidation.warning,
            periodValidation:promoPeriodValidation
          };
      }

      var projectId = pendingKey
        ? String(properties.getProperty(pendingKey) || '') : '';
      if (!projectId) {
        projectId = generateProjectId_(ss);
        if (pendingKey) properties.setProperty(pendingKey, projectId);
      }
      var existingProject = requestId ? findProjectRow_(ss, projectId) : null;
      if (existingProject && String(existingProject.data.createRequestId || '') !== requestId) {
        throw new Error('Project ID hasil pemulihan sudah digunakan oleh permintaan lain.');
      }

      var row = {
        projectId: projectId,
        promoName: String(promoName).trim(),
        periodStart: periodStart,
        periodEnd: periodEnd,
        status: 'DRAFT',
        totalRecords: 0, totalStore: 0, totalPLU: 0, totalBranch: 0,
        normal: 0, needReview: 0, adjusted: 0, finalized: 0,
        reviewProgress: 0, nPlusCalculated: 0, nPlusFinal: 0, nPlusChange: 0,
        formulaVersion: FORMULA_VERSION, ruleVersion: RULE_VERSION,
        createdAt: now, lastUpdated: now,
        createdBy: user, lastUpdatedBy: user,
        targetFileId: '', rawFileIds: '',
        promoType: normV2_(promoType),
        createRequestId:requestId
      };

      ensureSheetWithHeaders_(ss, projectId, RECORD_HEADERS);
      if (!existingProject) {
        // Header-aware append preserves historical PROJECTS column order.
        var rowArray = buildProjectRowForActualHeadersV2_(sh, row, []);
        sh.appendRow(rowArray);
      } else {
        row = existingProject.data;
      }
      if (requestId) {
        ensureProjectCreatedAuditV79_(ss, row, user, requestId);
      } else {
        writeAuditRow_(ss, {
          projectId:projectId, recordId:'', user:user, field:'PROJECT',
          oldValue:'', newValue:'DRAFT', delta:'', action:'PROJECT_CREATED',
          reason:'Project dibuat: ' + row.promoName
        });
      }
      if (pendingKey) properties.deleteProperty(pendingKey);
      return {
        success: true,
        project: row,
        periodWarning:promoPeriodValidation.warning,
        periodValidation:promoPeriodValidation
      };
    });
  } catch (err) {
    return friendlyError_('createProject', err);
  }
}

function listProjects() {
  try {
    var ss = getDb_();
    var sh = ss.getSheetByName(SHEET_PROJECTS);
    var lastRow = sh.getLastRow();

    if (lastRow <= 1) {
      return { success: true, projects: [] };
    }

    var headerMap = headerIndexMap_(sh);
    var values = sh.getRange(2, 1, lastRow - 1, sh.getLastColumn()).getValues();

    var promoOptions = getPromoTypeOptionsInternalV2_(ss);
    var projects = values
      .filter(function (r) { return String(r[headerMap['ProjectID']] || '').trim() !== ''; })
      .map(function (r) {
        var p = projectRowToObject_(headerMap, r);
        var storedPromo = normV2_(p.promoType || '');
        if (!storedPromo || isWorkflowStageValueV2_(storedPromo) || (promoOptions.length && promoOptions.indexOf(storedPromo) === -1)) {
          p.promoType = inferPromoTypeFromTextV2_(p.promoName || '', promoOptions) || '';
        }
        return p;
      })
      .sort(function (a, b) {
        return String(b.lastUpdated).localeCompare(String(a.lastUpdated));
      });

    return { success: true, projects: jsonSafeForClient_(projects) };
  } catch (err) {
    return friendlyError_('listProjects', err);
  }
}

function deleteRowsForProjectV9_(sh, projectId) {
  if (!sh || sh.getLastRow() <= 1) return 0;
  var map = headerIndexMap_(sh);
  var idx = map['ProjectID'];
  if (idx === undefined) return 0;

  var lastRow = sh.getLastRow();
  var lastCol = sh.getLastColumn();
  var values = sh.getRange(2, 1, lastRow - 1, lastCol).getValues();
  var keep = [];
  var deleted = 0;
  values.forEach(function(row) {
    if (String(row[idx] || '').trim() === String(projectId || '').trim()) deleted++;
    else keep.push(row);
  });

  if (!deleted) return 0;
  sh.getRange(2, 1, lastRow - 1, lastCol).clearContent();
  if (keep.length) sh.getRange(2, 1, keep.length, lastCol).setValues(keep);
  return deleted;
}

function deleteProjectOutputSheetsV9_(ss, projectId) {
  var safeProject = String(projectId || '').replace(/[\\\/\?\*\[\]:]/g, '_');
  var suffix = '_' + safeProject;
  var removed = [];
  var allowedPrefixes = ['ALL_', 'NAS_', 'TITIP_', 'ALL_SUM_', 'RESUME_', 'CALC_', 'SND_STATE_'];

  ss.getSheets().slice().forEach(function(sh) {
    var name = sh.getName();
    var isProjectRecord = name === String(projectId);
    var isOutput = allowedPrefixes.some(function(prefix) {
      return name.indexOf(prefix) === 0 && name.slice(-suffix.length) === suffix;
    });
    if (!isProjectRecord && !isOutput) return;
    try {
      ss.deleteSheet(sh);
      removed.push(name);
    } catch (e) {
      Logger.log('deleteProjectOutputSheetsV9_: ' + name + ': ' + e.message);
    }
  });
  return removed;
}

function trashProjectSourceFolderV9_(projectId) {
  try {
    var roots = DriveApp.getRootFolder().getFoldersByName(DRIVE_ROOT_FOLDER_NAME);
    if (!roots.hasNext()) return 0;
    var root = roots.next();
    var folders = root.getFoldersByName(String(projectId));
    var count = 0;
    while (folders.hasNext()) {
      folders.next().setTrashed(true);
      count++;
    }
    return count;
  } catch (e) {
    Logger.log('trashProjectSourceFolderV9_: ' + e.message);
    return 0;
  }
}

/**
 * Permanently removes a Historical Calculation project from the N+ database.
 * Master sheets (REKAP TOKO / REKAP ITEM / rules / PERIODE N+) are never touched.
 */
function deleteProjectV9(projectId, userName) {
  try {
    if (!projectId) return { success:false, message:'Project ID wajib diisi.' };

    return withLock_(function() {
      var ss = getDb_();
      var found = findProjectRow_(ss, projectId);
      if (!found) return { success:false, message:'Project tidak ditemukan atau sudah dihapus.' };

      simpleV70DeleteProjectFiles_(ss, projectId);

      // Clear any unfinished chunked-save staging state for this project first.
      try { cleanupSaveV7Sessions_(ss, projectId); } catch (cleanupErr) {
        Logger.log('deleteProjectV9 cleanup save session: ' + cleanupErr.message);
      }

      var removedSheets = deleteProjectOutputSheetsV9_(ss, projectId);
      var removedAudit = deleteRowsForProjectV9_(ss.getSheetByName(SHEET_AUDIT), projectId);
      var removedSnd = deleteRowsForProjectV9_(ss.getSheetByName(SHEET_SND_FEEDBACK), projectId);

      // Delete the project registry row last so the operation remains discoverable
      // until all project-owned data has been cleaned up.
      found.sheet.deleteRow(found.rowNum);
      var trashedFolders = trashProjectSourceFolderV9_(projectId);
      try { deleteProjectLiteV64Ref_(projectId); } catch (ignoreLiteRef) {}
      SpreadsheetApp.flush();

      return {
        success:true,
        projectId:String(projectId),
        deletedBy:getCurrentUser_(userName),
        removedSheets:removedSheets,
        removedAuditRows:removedAudit,
        removedSndRows:removedSnd,
        trashedSourceFolders:trashedFolders
      };
    });
  } catch (err) {
    return friendlyError_('deleteProjectV9', err);
  }
}

function getProject(projectId) {
  try {
    var found = findProjectRow_(getDb_(), projectId);
    if (!found) return { success: false, message: 'Project tidak ditemukan.' };
    return { success: true, project: jsonSafeForClient_(found.data) };
  } catch (err) {
    return friendlyError_('getProject', err);
  }
}

function findProjectRow_(ss, projectId) {
  var sh = ss.getSheetByName(SHEET_PROJECTS);
  var lastRow = sh.getLastRow();
  if (lastRow <= 1) return null;

  var finder = sh.getRange(2, 1, lastRow - 1, 1)
    .createTextFinder(String(projectId))
    .matchEntireCell(true)
    .findNext();

  if (!finder) return null;

  var rowNum = finder.getRow();
  var headerMap = headerIndexMap_(sh);
  var values = sh.getRange(rowNum, 1, 1, sh.getLastColumn()).getValues()[0];

  return { sheet: sh, rowNum: rowNum, headerMap: headerMap, data: projectRowToObject_(headerMap, values) };
}

function loadProjectData(projectId) {
  try {
    var ss = getDb_();
    var projectInfo = findProjectRow_(ss, projectId);

    if (!projectInfo) {
      return { success: false, message: 'Project tidak ditemukan.' };
    }

    var records = [];
    var lightweightSnapshotV60_ = false;
    var liteDataV60_ = null;
    var liteDataV64_ = null;
    var simpleDataV70_ = null;

    // V70 first: one compact project sheet, no Drive snapshot.
    try {
      var simpleSheetV70_ = simpleV70ProjectSheet_(ss, projectId);
      if (simpleSheetV70_ && isProjectSimpleV70_(simpleSheetV70_)) {
        simpleDataV70_ = readProjectSimpleV70_(simpleSheetV70_, projectId);
        records = simpleDataV70_.rows || [];
        lightweightSnapshotV60_ = true;
        try { recoverSimpleSnapshotClassificationV70_(ss, records); } catch (simpleClassErrV70_) {
          Logger.log('Simple V70 historical classification recovery: ' + simpleClassErrV70_.message);
        }
      }
    } catch (simpleReadErrV70_) {
      // An unavailable committed external snapshot must never become an empty/stale load.
      if (simpleV70ReadExternalRef_(projectId) || (simpleSheetV70_ && isProjectSimpleV70_(simpleSheetV70_))) throw simpleReadErrV70_;
      Logger.log('Simple V70 historical snapshot read failed: ' + simpleReadErrV70_.message);
      simpleDataV70_ = null;
    }

    // V64 fallback: durable lightweight baseline in Drive from older migration builds.
    // 100k-row spreadsheet sheet. This avoids the 20M-cell workbook limit.
    try {
      if (!simpleDataV70_ && hasProjectLiteV64_(projectId)) {
        liteDataV64_ = readProjectLiteSnapshotV64_(projectId);
        records = liteDataV64_.rows || [];
        lightweightSnapshotV60_ = true;
      }
    } catch (v64Err) {
      Logger.log('V64 historical snapshot read failed; falling back to sheet snapshot: ' + v64Err.message);
      liteDataV64_ = null;
    }

    if (!simpleDataV70_ && !liteDataV64_) {
      var dataSheet = ss.getSheetByName(String(projectId || ''));
      if (dataSheet && isProjectLiteV60_(dataSheet)) {
        liteDataV60_ = readProjectLiteSnapshotV60_(dataSheet, projectId);
        records = liteDataV60_.rows || [];
        lightweightSnapshotV60_ = true;
        // V60/V61 snapshots predate persisted review context. Recover Area from
        // current REKAP TOKO so Product Review and Matrix are not empty after load.
        if (!liteDataV60_.reviewContextAvailable) {
          try { recalcClassificationV2_(ss, projectId, records); } catch (liteClassErr) {
            Logger.log('Lite historical classification recovery: ' + liteClassErr.message);
          }
        }
      } else {
        dataSheet = ensureRecordSchema_(ss, projectId);
        if (dataSheet && dataSheet.getLastRow() > 1) {
          var headerMap = headerIndexMap_(dataSheet);
          var values = dataSheet.getRange(2, 1, dataSheet.getLastRow() - 1, dataSheet.getLastColumn()).getValues();
          records = values
            .filter(function (r) { return String(r[headerMap['RecordID']] || '').trim() !== ''; })
            .map(function (r) { return recordRowToObject_(headerMap, r); });
        }

        enrichMinimalRecordsFromCalculationMetaV50_(ss, projectId, records);
      }
    }

    var auditLog = readAuditLogForProject_(ss, projectId);

    // Read the promo master only when the saved project actually needs recovery.
    var storedPromoForLoad = normV2_(projectInfo.data.promoType || '');
    var needsPromoRecoveryForLoad = !storedPromoForLoad ||
      isWorkflowStageValueV2_(storedPromoForLoad);
    if (needsPromoRecoveryForLoad) {
      var promoOptionsForLoad = getPromoTypeOptionsInternalV2_(ss);
      var inferredPromo = inferPromoTypeFromTextV2_(projectInfo.data.promoName || '', promoOptionsForLoad);
      if (inferredPromo) {
        projectInfo.data = updateProjectRow_(ss, projectId, { promoType: inferredPromo }, getCurrentUser_('Dashboard User')) || projectInfo.data;
      } else if (isWorkflowStageValueV2_(storedPromoForLoad)) {
        projectInfo.data.promoType = '';
      }
    }

    var activeLite = simpleDataV70_ || liteDataV64_ || liteDataV60_;
    return {
      success: true,
      project: jsonSafeForClient_(projectInfo.data),
      records: jsonSafeForClient_(records),
      workflow: simpleDataV70_ ? jsonSafeForClient_(simpleDataV70_.workflow || null) : null,
      auditLog: jsonSafeForClient_(auditLog),
      projectTargetSummary: simpleDataV70_ && simpleDataV70_.meta
        ? {
          source:'SIMPLE_V70_PROJECT_SHEET',
          sourceLabel:'Project sheet (Target OGM + C2)',
          byPlu:jsonSafeForClient_(simpleDataV70_.meta.byPlu || {})
        }
        : null,
      lightweightSnapshot: lightweightSnapshotV60_,
      lightweightSnapshotVersion: activeLite ? activeLite.snapshotVersion : '',
      reviewContextAvailable: !lightweightSnapshotV60_ || !!(activeLite && activeLite.reviewContextAvailable),
      calculationDetailAvailable: !lightweightSnapshotV60_,
      simpleProjectSheet: !!simpleDataV70_
    };
  } catch (err) {
    return friendlyError_('loadProjectData', err);
  }
}

function recoverSimpleSnapshotClassificationV70_(ss, records) {
  var needsRecovery = (records || []).filter(function(record) {
    var area = normV2_(record.distributionType);
    return area !== DISTRIBUTION_NASIONAL &&
      area !== DISTRIBUTION_TITIP &&
      area !== DISTRIBUTION_UNCLASSIFIED;
  });
  if (!needsRecovery.length) return {records:records,missing:0};

  var rows = readMasterSourceRowsV2_(ss, 'REKAP_TOKO') || [];
  var tokoMap = parseRekapTokoV2_(rows);
  var branchMap = getActiveBranchMapV2_(ss);
  var missing = 0;
  needsRecovery.forEach(function(record) {
    var branch = normV2_(record.branch);
    var store = normV2_(record.kdStore);
    var mappedBranch = branchMap[branch] || branch;
    var entry = tokoMap[branch + '||' + store] ||
      tokoMap[mappedBranch + '||' + store];
    if (!entry) {
      record.distributionType = DISTRIBUTION_UNCLASSIFIED;
      record.classificationSource = 'REKAP TOKO: STORE_NOT_FOUND';
      missing++;
      return;
    }

    var area = normV2_(entry.statusAreaToko);
    if (area.indexOf('TITIP') >= 0) {
      record.distributionType = DISTRIBUTION_TITIP;
    } else if (area.indexOf('NASIONAL') >= 0) {
      record.distributionType = DISTRIBUTION_NASIONAL;
    } else {
      record.distributionType = DISTRIBUTION_UNCLASSIFIED;
      record.classificationSource = 'REKAP TOKO: AREA_TOKO_INVALID';
      missing++;
      return;
    }
    record.classificationSource = 'REKAP TOKO';
  });
  return {records:records,missing:missing};
}

function readAuditLogForProject_(ss, projectId) {
  var out = [];
  var sh = ss.getSheetByName(SHEET_AUDIT);
  var lastRow = sh ? sh.getLastRow() : 0;
  if (sh && lastRow > 1) {
    var headerMap = headerIndexMap_(sh);
    var projectColumn = headerMap['ProjectID'];
    if (projectColumn !== undefined) {
      var lastColumn = sh.getLastColumn();
      var matches = sh.getRange(2, projectColumn + 1, lastRow - 1, 1)
        .createTextFinder(String(projectId))
        .matchEntireCell(true)
        .findAll();
      var rowNumbers = matches.map(function(match) {
        return match.getRow();
      }).sort(function(a, b) { return a - b; });
      var groups = [];
      rowNumbers.forEach(function(rowNumber) {
        var lastGroup = groups[groups.length - 1];
        if (lastGroup && rowNumber === lastGroup.start + lastGroup.count) {
          lastGroup.count++;
        } else {
          groups.push({start:rowNumber,count:1});
        }
      });
      groups.forEach(function(group) {
        var values = sh.getRange(
          group.start,
          1,
          group.count,
          lastColumn
        ).getValues();
        values.forEach(function(r) {
          if (String(r[projectColumn] || '') !== String(projectId)) return;
          out.push({
            timestamp: r[headerMap['Timestamp']],
            projectId: r[headerMap['ProjectID']],
            recordId: r[headerMap['RecordID']],
            user: r[headerMap['User']],
            field: r[headerMap['Field']],
            oldValue: r[headerMap['OldValue']],
            newValue: r[headerMap['NewValue']],
            delta: r[headerMap['Delta']],
            action: r[headerMap['Action']],
            reason: r[headerMap['Reason']],
            formulaVersion: r[headerMap['FormulaVersion']],
            ruleVersion: r[headerMap['RuleVersion']],
            previousStatus: headerMap['PreviousStatus'] === undefined ? '' : r[headerMap['PreviousStatus']],
            newStatus: headerMap['NewStatus'] === undefined ? '' : r[headerMap['NewStatus']]
          });
        });
      });
    }
  }

  // New V64 saves keep new audit entries with the Drive snapshot so Save does
  // not need to grow the already-full spreadsheet workbook.
  try {
    var driveAudit = readProjectLiteAuditV64_(projectId);
    if (driveAudit && driveAudit.length) out = out.concat(driveAudit);
  } catch (auditErr) {
    Logger.log('V64 audit read: ' + auditErr.message);
  }
  return out;
}


// =========================================================
// MANUAL PROJECT SNAPSHOT SAVE — used by "Save to Spreadsheet"
// Writes the complete client-side snapshot in bulk, then recomputes
// the project summary once. This is the primary persistence endpoint
// for the manual-save workflow.
// =========================================================


// =========================================================
// RECORD-LEVEL SAVE (SINGLE) — used for interactive adjustments
// =========================================================



// =========================================================
// RECORD-LEVEL SAVE (BATCH) — used after Calculate & after bulk finalize
// =========================================================

function saveProjectRecordsBatch(projectId, records, userName, opts) {
  try {
    if (!projectId || !records || !records.length) {
      return { success: false, message: 'Tidak ada record untuk disimpan.' };
    }

    return withLock_(function () {
      var ss = getDb_();
      var sh = ensureRecordSchema_(ss, projectId);

      var user = getCurrentUser_(userName);
      var now = nowIso_();

      var headerMap = headerIndexMap_(sh);
      var lastRow = sh.getLastRow();
      var existingIds = {};

      if (lastRow > 1) {
        var idCol = headerMap['RecordID'] + 1;
        var idValues = sh.getRange(2, idCol, lastRow - 1, 1).getValues();
        idValues.forEach(function (r, i) { existingIds[String(r[0])] = i + 2; });
      }

      var toAppend = [];

      records.forEach(function (record) {
        record.updatedAt = now;
        record.updatedBy = user;
        record.formulaVersion = record.formulaVersion || FORMULA_VERSION;
        record.ruleVersion = record.ruleVersion || RULE_VERSION;

        var rowNum = existingIds[String(record.recordId)];
        var rowArray = recordObjectToRowArray_(record);

        if (rowNum) {
          sh.getRange(rowNum, 1, 1, rowArray.length).setValues([rowArray]);
        } else {
          toAppend.push(rowArray);
        }
      });

      if (toAppend.length) {
        var startRow = sh.getLastRow() + 1;
        sh.getRange(startRow, 1, toAppend.length, RECORD_HEADERS.length).setValues(toAppend);
      }

      if (opts && opts.action) {
        writeAuditRow_(ss, {
          projectId: projectId, recordId: '', user: user, field: 'BATCH',
          oldValue: '', newValue: records.length + ' records', delta: '',
          action: opts.action, reason: 'Batch update ' + records.length + ' record.'
        });
      }

      var summary = recomputeProjectSummary_(ss, projectId);

      var statusPatch = {};
      if (opts && opts.isInitialCalculation) {
        statusPatch.status = summary.derivedStatus;
      }

      var updatedProject = updateProjectRow_(ss, projectId, Object.assign({}, summary, statusPatch), user);

      return { success: true, count: records.length, lastUpdated: now, project: updatedProject };
    });
  } catch (err) {
    return friendlyError_('saveProjectRecordsBatch', err);
  }
}

function upsertRecordRow_(sh, record) {
  var headerMap = headerIndexMap_(sh);
  var lastRow = sh.getLastRow();
  var rowArray = recordObjectToRowArray_(record);

  var existingRange = null;
  if (lastRow > 1) {
    existingRange = sh.getRange(2, headerMap['RecordID'] + 1, lastRow - 1, 1)
      .createTextFinder(String(record.recordId))
      .matchEntireCell(true)
      .findNext();
  }

  if (existingRange) {
    var rowNum = existingRange.getRow();
    sh.getRange(rowNum, 1, 1, rowArray.length).setValues([rowArray]);
  } else {
    sh.getRange(sh.getLastRow() + 1, 1, 1, rowArray.length).setValues([rowArray]);
  }
}


// =========================================================
// PROJECT SUMMARY (recomputed from the project's data sheet)
// =========================================================


function deriveProjectStatus_(summary) {
  if (!summary.totalRecords) return 'DRAFT';
  if (summary.finalized === summary.totalRecords) return 'FINALIZED';
  if (summary.needReview === 0 && (summary.adjusted > 0 || summary.finalized > 0)) return 'READY TO FINALIZE';
  if (summary.needReview === 0) return 'READY TO FINALIZE';
  if (summary.adjusted > 0 || summary.finalized > 0) return 'PARTIALLY ADJUSTED';
  if (summary.needReview > 0) return 'IN REVIEW';
  return 'CALCULATED';
}

// =========================================================
// PROJECT STAGE ENGINE (source of truth for workflow position)
// =========================================================
//
// ProjectStage is NOT derived from record status counts alone (that is
// RECORD STATUS, kept separate per spec section O). It is derived from
// explicit, user-confirmed checkpoint flags stored on the PROJECTS row
// (ConsolidationStatus, SndStatus, ResumeStatus, FinalStatus) PLUS the
// record-level completeness counts. Nothing here invents a business rule:
// every condition is a structural "is this stage's own output complete?"
// check, not a new threshold or heuristic.


// The single checklist used by BOTH the Overview/Finalization UI and the
// backend finalize gate, so the two can never drift apart.
function computeFinalizationChecklist_(summary, projectRow, sndRollup) {
  var consolidationStatus = (projectRow && projectRow.consolidationStatus) || '';
  var sndStatus = (projectRow && projectRow.sndStatus) || '';
  var resumeStatus = (projectRow && projectRow.resumeStatus) || '';

  var calculationDone = summary.totalRecords > 0;
  var consolidationDone = consolidationStatus === 'COMPLETED';
  var splitDone = consolidationDone && summary.unclassifiedRecords === 0;
  var reviewDone = calculationDone && summary.needReview === 0;
  var sndDone = sndStatus === 'PROCESSED' || sndStatus === 'NOT_REQUIRED';
  var noUnresolvedSnd = sndRollup.unmatched === 0 && sndRollup.duplicate === 0 && sndRollup.conflict === 0;
  var resumeDone = resumeStatus === 'READY';

  return [
    { key: 'calculation', label: 'Calculation Completed', met: calculationDone },
    { key: 'consolidation', label: 'Consolidation Completed', met: consolidationDone },
    { key: 'split', label: 'National/Titip Split Completed', met: splitDone },
    { key: 'review', label: 'Review & Manual Adjustment Completed', met: reviewDone },
    { key: 'snd', label: 'SND Feedback Processed (atau ditandai Tidak Perlu SND)', met: sndDone },
    { key: 'sndUnresolved', label: 'Tidak Ada Unmatched/Duplicate/Conflict SND', met: sndDone ? noUnresolvedSnd : false },
    { key: 'resume', label: 'Resume Branch Completed', met: resumeDone }
  ];
}

function deriveProjectStage_(ss, projectId, summary) {
  var found = findProjectRow_(ss, projectId);
  var projectRow = found ? found.data : {};
  var sndRollup = computeSndRollup_(ss, projectId);
  var checklist = computeFinalizationChecklist_(summary, projectRow, sndRollup);
  var allMet = checklist.every(function (c) { return c.met; });
  var metCount = checklist.filter(function (c) { return c.met; }).length;

  var finalStatus = projectRow.finalStatus || '';
  var consolidationStatus = projectRow.consolidationStatus || '';
  var sndStatus = projectRow.sndStatus || '';
  var resumeStatus = projectRow.resumeStatus || '';

  var projectStage;
  if (finalStatus === 'EXPORTED') projectStage = 'EXPORTED';
  else if (finalStatus === 'LOCKED') projectStage = 'FINALIZED';
  else if (allMet) projectStage = 'READY TO FINALIZE';
  else if (resumeStatus === 'READY') projectStage = 'RESUME READY';
  else if (sndStatus === 'PROCESSED' || sndStatus === 'NOT_REQUIRED') projectStage = 'SND PROCESSED';
  else if (sndStatus === 'WAITING' || (consolidationStatus === 'COMPLETED' && summary.totalRecords > 0 && summary.needReview === 0)) projectStage = 'WAITING SND';
  else if (consolidationStatus === 'COMPLETED' && summary.needReview > 0 && summary.needReview < summary.totalRecords) projectStage = 'IN REVIEW';
  else if (consolidationStatus === 'COMPLETED') projectStage = 'CONSOLIDATED';
  else if (summary.totalRecords > 0) projectStage = 'CALCULATED';
  else projectStage = 'DRAFT';

  return {
    projectStage: projectStage,
    consolidationStatus: consolidationStatus,
    sndStatus: sndStatus,
    sndTotalFeedback: sndRollup.total,
    sndMatched: sndRollup.matched,
    sndUnmatched: sndRollup.unmatched,
    sndDuplicate: sndRollup.duplicate,
    sndConflict: sndRollup.conflict,
    resumeStatus: resumeStatus,
    finalizationProgress: checklist.length ? Math.round((metCount / checklist.length) * 1000) / 10 : 0,
    checklist: checklist
  };
}

// =========================================================
// FINALIZATION GATE — enforced in the BACKEND, not just the UI.
// finalizeProject() calls this itself; the frontend also calls it to show
// live reasons, but neither can bypass this check.
// =========================================================

// Exposed to the client so the Finalization workspace can render the
// checklist live without duplicating gate logic in JS.



function updateProjectMetadata(projectId, patch, userName) {
  try {
    return withLock_(function () {
      var ss = getDb_();
      var user = getCurrentUser_(userName);
      var allowedKeys = ['status', 'targetFileId', 'rawFileIds', 'promoName', 'periodStart', 'periodEnd', 'promoType'];
      var safePatch = {};

      allowedKeys.forEach(function (k) {
        if (patch && patch[k] !== undefined) safePatch[k] = patch[k];
      });

      var updated = updateProjectRow_(ss, projectId, safePatch, user);
      if (!updated) return { success: false, message: 'Project tidak ditemukan.' };

      return { success: true, project: jsonSafeForClient_(updated) };
    });
  } catch (err) {
    return friendlyError_('updateProjectMetadata', err);
  }
}

function updateProjectSummary(projectId) {
  try {
    return withLock_(function () {
      var ss = getDb_();
      var user = getCurrentUser_();
      var summary = recomputeProjectSummary_(ss, projectId);
      var updated = updateProjectRow_(ss, projectId, Object.assign({}, summary, { status: summary.derivedStatus }), user);
      if (!updated) return { success: false, message: 'Project tidak ditemukan.' };
      return { success: true, project: jsonSafeForClient_(updated) };
    });
  } catch (err) {
    return friendlyError_('updateProjectSummary', err);
  }
}


// =========================================================
// AUDIT LOG (append-only)
// =========================================================

function auditEntryToRow_(entry, context) {
  return [
    context.timestamp,
    context.projectId,
    entry.recordId || '',
    context.user,
    entry.field || '',
    (entry.oldValue === undefined || entry.oldValue === null) ? '' : entry.oldValue,
    (entry.newValue === undefined || entry.newValue === null) ? '' : entry.newValue,
    context.delta,
    entry.action || '',
    entry.reason || '',
    entry.formulaVersion || context.formulaVersion,
    entry.ruleVersion || context.ruleVersion,
    entry.previousStatus || '',
    entry.newStatus || '',
    entry.requestId || ''
  ];
}

function writeAuditRow_(ss, entry) {
  var sh = ensureAuditSchema_(ss);
  var values = auditEntryToRow_(entry, {
    timestamp: nowIso_(), projectId: entry.projectId || '',
    user: entry.user || 'Dashboard User',
    delta: entry.delta === undefined || entry.delta === null ? '' : entry.delta,
    formulaVersion: FORMULA_VERSION, ruleVersion: RULE_VERSION
  });
  var headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  var row = headers.map(function(header) {
    var index = AUDIT_HEADERS.indexOf(String(header || '').trim());
    return index < 0 ? '' : values[index];
  });
  sh.getRange(sh.getLastRow() + 1, 1, 1, row.length).setValues([row]);
}

function findProjectByCreateRequestV79_(ss, requestId) {
  var sh = ss.getSheetByName(SHEET_PROJECTS);
  if (!sh || sh.getLastRow() < 2) return null;
  var headerMap = headerIndexMap_(sh);
  var requestColumn = headerMap.CreateRequestId;
  if (requestColumn === undefined) return null;
  var finder = sh.getRange(2, requestColumn + 1, sh.getLastRow() - 1, 1)
    .createTextFinder(String(requestId))
    .matchEntireCell(true)
    .findNext();
  if (!finder) return null;
  var rowNum = finder.getRow();
  var values = sh.getRange(rowNum, 1, 1, sh.getLastColumn()).getValues()[0];
  var data = projectRowToObject_(headerMap, values);
  return {sheet:sh, rowNum:rowNum, headerMap:headerMap, data:data};
}

function ensureProjectCreatedAuditV79_(ss, project, user, requestId) {
  var sh = ensureAuditSchema_(ss);
  var headerMap = headerIndexMap_(sh);
  var requestColumn = headerMap.RequestId;
  if (requestId && requestColumn !== undefined && sh.getLastRow() > 1) {
    var existing = sh.getRange(2, requestColumn + 1, sh.getLastRow() - 1, 1)
      .createTextFinder(String(requestId))
      .matchEntireCell(true)
      .findNext();
    if (existing) return;
  }
  writeAuditRow_(ss, {
    projectId:project.projectId, recordId:'', user:user, field:'PROJECT',
    oldValue:'', newValue:'DRAFT', delta:'', action:'PROJECT_CREATED',
    reason:'Project dibuat: ' + project.promoName, requestId:requestId || ''
  });
}

function writeAuditLog(entry) {
  try {
    if (!entry || !entry.projectId) {
      return { success: false, message: 'Audit entry tidak lengkap.' };
    }
    return withLock_(function () {
      var ss = getDb_();
      entry.user = getCurrentUser_(entry.user);
      writeAuditRow_(ss, entry);
      return { success: true };
    });
  } catch (err) {
    return friendlyError_('writeAuditLog', err);
  }
}


// =========================================================
// SOURCE FILE ARCHIVE (Google Drive)
// =========================================================

function saveSourceFileMetadata(projectId, targetFile, rawFiles) {
  try {
    if (!projectId) return { success: false, message: 'Project ID wajib diisi.' };

    // Do not hold the global ScriptLock while decoding/uploading files to Drive.
    // Drive upload can take tens of seconds and used to block Run Consolidation.
    var ss = getDb_();
    var found = findProjectRow_(ss, projectId);
    if (!found) return { success: false, message: 'Project tidak ditemukan.' };

    var rootFolder = getOrCreateFolder_(DRIVE_ROOT_FOLDER_NAME, DriveApp.getRootFolder());
    var projectFolder = getOrCreateFolder_(projectId, rootFolder);
    var targetFileId = '';
    var rawFileIds = [];

    if (targetFile && targetFile.base64 && targetFile.name) {
      targetFileId = uploadBase64File_(projectFolder, targetFile);
    }

    (rawFiles || []).forEach(function (f) {
      if (f && f.base64 && f.name) rawFileIds.push(uploadBase64File_(projectFolder, f));
    });

    // Only the small PROJECTS metadata update needs serialization.
    var updated = withLock_(function () {
      var db = getDb_();
      var patch = {};
      if (targetFileId) patch.targetFileId = targetFileId;
      if (rawFileIds.length) patch.rawFileIds = rawFileIds.join(',');
      return updateProjectRow_(db, projectId, patch, getCurrentUser_());
    });

    return {
      success: true,
      targetFileId: targetFileId,
      rawFileIds: rawFileIds,
      project: jsonSafeForClient_(updated)
    };
  } catch (err) {
    return friendlyError_('saveSourceFileMetadata', err);
  }
}

function getOrCreateFolder_(name, parent) {
  var it = parent.getFoldersByName(name);
  if (it.hasNext()) return it.next();
  return parent.createFolder(name);
}

function uploadBase64File_(folder, fileObj) {
  var mime = fileObj.mimeType || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  var bytes = Utilities.base64Decode(fileObj.base64);
  var blob = Utilities.newBlob(bytes, mime, fileObj.name);
  var file = folder.createFile(blob);
  return file.getId();
}


// =========================================================
// CALCULATION SOURCE SNAPSHOT V17
// =========================================================
// Stores the already-parsed TARGET + RAW payload as JSON in the project Drive
// folder. This is intentionally separate from the manual project-result Save:
// it is a source cache/archive that makes Recalculate reproducible.
function saveCalculationSourceSnapshotV17_(ss, projectId, sourcePayload) {
  if (!projectId || !sourcePayload || !sourcePayload.targetRows2D || !sourcePayload.rawFilesPayload) return null;
  var rootFolder = getOrCreateFolder_(DRIVE_ROOT_FOLDER_NAME, DriveApp.getRootFolder());
  var projectFolder = getOrCreateFolder_(projectId, rootFolder);
  var name = '_CALC_SOURCE_V17.json';

  // Keep exactly one current normalized-source snapshot per project.
  var oldFiles = projectFolder.getFilesByName(name);
  while (oldFiles.hasNext()) {
    try { oldFiles.next().setTrashed(true); } catch (e) { /* keep going */ }
  }

  var json = JSON.stringify({
    version: 'CALC_SOURCE_V17',
    savedAt: nowIso_(),
    projectId: projectId,
    targetRows2D: sourcePayload.targetRows2D,
    rawFilesPayload: sourcePayload.rawFilesPayload
  });
  var file = projectFolder.createFile(Utilities.newBlob(json, 'application/json', name));
  updateProjectRow_(ss || getDb_(), projectId, {
    calculationSourceFileId: file.getId(),
    calculationSourceUpdatedAt: nowIso_()
  }, getCurrentUser_());
  return file.getId();
}

// Explicit-Save source persistence. Initial Calculate keeps TARGET/RAW only in
// browser memory; this endpoint is invoked after the workflow snapshot has been
// committed so Drive serialization cannot delay the first dashboard result.
function saveCalculationSourceSnapshotAfterSaveV50(projectId, sourcePayload) {
  try {
    if (!projectId || !sourcePayload || !sourcePayload.targetRows2D || !sourcePayload.rawFilesPayload) {
      return { success:false, message:'Calculation Source Snapshot tidak lengkap.' };
    }
    var ss = getDb_();
    if (!findProjectRow_(ss, projectId)) return { success:false, message:'Project tidak ditemukan.' };
    var fileId = saveCalculationSourceSnapshotV17_(ss, projectId, sourcePayload);
    return { success:true, fileId:fileId, updatedAt:nowIso_() };
  } catch (err) {
    return friendlyError_('saveCalculationSourceSnapshotAfterSaveV50', err);
  }
}

function commitCalculationSourceTransferAfterSaveV50(projectId, token) {
  var transfer = null;
  try {
    transfer = readCalculationSourceTransferV48_(projectId, token);
    var payload = transfer.payload || {};
    payload.projectId = String(projectId || '');
    return saveCalculationSourceSnapshotAfterSaveV50(projectId, payload);
  } catch (err) {
    return friendlyError_('commitCalculationSourceTransferAfterSaveV50', err);
  } finally {
    if (transfer && transfer.folder) {
      try { transfer.folder.setTrashed(true); } catch (e) { /* stale cleanup remains available */ }
    }
  }
}

function loadCalculationSourceSnapshotV17_(ss, projectId) {
  var found = findProjectRow_(ss || getDb_(), projectId);
  if (!found) throw new Error('Project tidak ditemukan.');
  var fileId = String(found.data.calculationSourceFileId || '').trim();
  if (!fileId) {
    throw new Error('Project ini belum memiliki Calculation Source Snapshot. Untuk project lama, upload TARGET + RAW satu kali lalu jalankan Calculate; setelah itu Recalculate berikutnya tidak membutuhkan upload ulang.');
  }
  var file = DriveApp.getFileById(fileId);
  var parsed = JSON.parse(file.getBlob().getDataAsString('UTF-8'));
  if (!parsed || !parsed.targetRows2D || !parsed.rawFilesPayload || !parsed.rawFilesPayload.length) {
    throw new Error('Calculation Source Snapshot tidak lengkap atau rusak. Upload TARGET + RAW satu kali untuk memperbaruinya.');
  }
  return parsed;
}

function getCalculationSourceStatus(projectId) {
  try {
    var ss = getDb_();
    var found = findProjectRow_(ss, projectId);
    if (!found) return { success: false, available: false, message: 'Project tidak ditemukan.' };
    var fileId = String(found.data.calculationSourceFileId || '').trim();
    return jsonSafeForClient_({
      success: true,
      available: !!fileId,
      fileId: fileId,
      updatedAt: found.data.calculationSourceUpdatedAt || ''
    });
  } catch (err) { return friendlyError_('getCalculationSourceStatusV17', err); }
}

function recalculateProjectFromArchivedSource(projectId) {
  try {
    if (!projectId) return { success: false, message: 'Project ID wajib diisi.' };
    var ss = getDb_();
    var found = findProjectRow_(ss, projectId);
    if (!found) return { success: false, message: 'Project tidak ditemukan.' };
    var source = loadCalculationSourceSnapshotV17_(ss, projectId);
    source.projectId = projectId;
    source.jenisPromo = found.data.promoType || '';
    source.promoType = found.data.promoType || '';
    source.promoName = found.data.promoName || '';
    source.promoStartDate = found.data.periodStart || '';
    source.periodStart = found.data.periodStart || '';
    source.promoEndDate = found.data.periodEnd || '';
    source.periodEnd = found.data.periodEnd || '';
    return runProjectCalculation(source);
  } catch (err) { return friendlyError_('recalculateProjectFromArchivedSourceV17', err); }
}


// =========================================================
// TARGET OGM SOURCE OF TRUTH V24
// =========================================================
// Bulk Adjustment Preview must compare Project Before/After against TARGET OGM
// from the original TARGET file, not against a client-side default of zero.
function targetOgmSummaryFromTargetRowsV24_(targetRows2D) {
  var parsed = parseTargetV2_(targetRows2D || []);
  var byPlu = {};
  (parsed.items || []).forEach(function (it) {
    var plu = String(it.plu || '').trim();
    if (!plu) return;

    var branchSum = 0;
    var branchFound = false;
    var branchValues = {};
    var ogm = it.targetOgmByBranch || {};

    Object.keys(ogm).forEach(function (branch) {
      var v = ogm[branch];
      if (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v))) {
        branchFound = true;
        branchValues[normV2_(branch)] = Number(v);
        branchSum += Number(v);
      }
    });

    // Prefer the explicit per-branch TARGET OGM values because they are the
    // same values used by Calculation. TOTAL is only a fallback.
    var total = null;
    if (branchFound) {
      total = branchSum;
    } else if (it.total !== null && it.total !== undefined && it.total !== '' && Number.isFinite(Number(it.total))) {
      total = Number(it.total);
    }

    byPlu[plu] = {
      plu: plu,
      product: it.descp || '',
      targetOgm: total,
      targetOgmByBranch: branchValues
    };
  });
  return byPlu;
}

function targetOgmSummaryFromPersistedRecordsV24_(ss, projectId) {
  var data = getProjectRecordsV2_(ss, projectId);
  var byPlu = {};
  var seen = {};
  (data.rows || []).forEach(function (r) {
    var plu = String(r.plu || '').trim();
    var rawBranch = normV2_(r.branch || '');
    var targetBranch = normV2_(r.targetBranch || rawBranch);
    if (!plu) return;

    if (!byPlu[plu]) {
      byPlu[plu] = {
        plu: plu,
        product: r.product || '',
        targetOgm: null,
        targetOgmByBranch: {}
      };
    }

    var key = rawBranch + '||' + plu;
    if (seen[key]) return;
    if (r.targetOgm !== '' && r.targetOgm !== null && r.targetOgm !== undefined && Number.isFinite(Number(r.targetOgm))) {
      seen[key] = true;
      var v = Number(r.targetOgm);
      if (byPlu[plu].targetOgm === null) byPlu[plu].targetOgm = 0;
      byPlu[plu].targetOgm += v;
      byPlu[plu].targetOgmByBranch[targetBranch] = v;
    }
  });
  return byPlu;
}

function getProjectTargetOgmSummaryV24(projectId) {
  try {
    if (!projectId) return { success: false, message: 'Project ID wajib diisi.' };
    var ss = getDb_();
    var found = findProjectRow_(ss, projectId);
    if (!found) return { success: false, message: 'Project tidak ditemukan.' };

    // Simple V70 keeps Target OGM/C2 in the same project sheet.
    var simpleSheetV70_ = simpleV70ProjectSheet_(ss, projectId);
    if (simpleSheetV70_ && isProjectSimpleV70_(simpleSheetV70_)) {
      var simpleManifestV70_ = simpleV70Manifest_(simpleSheetV70_);
      var simpleMetaV70_ = readProjectSimpleTargetMetaV70_(
        simpleSheetV70_,
        simpleManifestV70_
      );
      var simpleByPluV70_ = simpleMetaV70_.byPlu;
      function hasTargetV70_(item) {
        var value = item && item.targetOgm;
        return value !== null && value !== undefined && value !== '' &&
          Number.isFinite(Number(value));
      }
      function needsTargetRecoveryV70_() {
        return !Object.keys(simpleByPluV70_).length ||
          Object.keys(simpleByPluV70_).some(function(plu) {
            return !hasTargetV70_(simpleByPluV70_[plu]);
          });
      }
      function mergeMissingTargetsV70_(sourceByPlu) {
        Object.keys(sourceByPlu || {}).forEach(function(plu) {
          var sourceItem = sourceByPlu[plu] || {};
          var targetItem = simpleByPluV70_[plu];
          if (!targetItem) {
            simpleByPluV70_[plu] = sourceItem;
            return;
          }
          var targetValue = targetItem.targetOgm;
          if (targetValue === null || targetValue === undefined ||
              targetValue === '' || !Number.isFinite(Number(targetValue))) {
            targetItem.targetOgm = sourceItem.targetOgm;
          }
          targetItem.targetOgmByBranch = targetItem.targetOgmByBranch || {};
          Object.keys(sourceItem.targetOgmByBranch || {}).forEach(function(branch) {
            var current = targetItem.targetOgmByBranch[branch];
            if (current === null || current === undefined || current === '' ||
                !Number.isFinite(Number(current))) {
              targetItem.targetOgmByBranch[branch] =
                sourceItem.targetOgmByBranch[branch];
            }
          });
          if (!targetItem.product && sourceItem.product) {
            targetItem.product = sourceItem.product;
          }
        });
      }

      // A legacy Simple snapshot can contain C2 while its Target OGM column is
      // blank. Recover missing values from the archived TARGET before returning
      // the summary, then fall back to target values on persisted records.
      if (needsTargetRecoveryV70_()) {
        try {
          var simpleSourceV70_ = loadCalculationSourceSnapshotV17_(ss, projectId);
          mergeMissingTargetsV70_(
            targetOgmSummaryFromTargetRowsV24_(simpleSourceV70_.targetRows2D || [])
          );
        } catch (simpleSourceErrV70_) {
          Logger.log('Simple V70 archived TARGET fallback: ' + simpleSourceErrV70_.message);
        }
      }
      return jsonSafeForClient_({
        success:true,
        source:'SIMPLE_V70_PROJECT_SHEET',
        sourceLabel:'Project sheet (Target OGM + C2)',
        byPlu:simpleByPluV70_
      });
    }

    // Primary source: normalized TARGET saved in Calculation Source Snapshot.
    try {
      var source = loadCalculationSourceSnapshotV17_(ss, projectId);
      var byPlu = targetOgmSummaryFromTargetRowsV24_(source.targetRows2D || []);
      // A readable snapshot may still lack a numeric target for a historical PLU.
      // Preserve snapshot values; recover only missing targets from saved records.
      try {
        var historical = targetOgmSummaryFromPersistedRecordsV24_(ss, projectId);
        Object.keys(historical).forEach(function(plu) {
          var value = byPlu[plu] && byPlu[plu].targetOgm;
          if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) {
            byPlu[plu] = historical[plu];
          }
        });
      } catch (recordErr) {
        Logger.log('Target OGM historical fallback: ' + recordErr.message);
      }
      return jsonSafeForClient_({
        success: true,
        source: 'TARGET_SOURCE_SNAPSHOT',
        sourceLabel: 'File TARGET (Calculation Source Snapshot)',
        byPlu: byPlu
      });
    } catch (snapshotErr) {
      // Compact V50 metadata is the preferred fallback for new minimal
      // snapshots. Historical full-width projects continue to use RECORDS.
      var compactMeta = readCalculationMetaV50_(ss, projectId);
      var fallback = Object.keys(compactMeta.byPlu || {}).length
        ? compactMeta.byPlu
        : targetOgmSummaryFromPersistedRecordsV24_(ss, projectId);
      var hasAny = Object.keys(fallback).some(function (plu) {
        return fallback[plu] && fallback[plu].targetOgm !== null &&
          fallback[plu].targetOgm !== undefined &&
          Number.isFinite(Number(fallback[plu].targetOgm));
      });

      return jsonSafeForClient_({
        success: true,
        source: hasAny ? (Object.keys(compactMeta.byPlu || {}).length ? 'CALC_META_V50' : 'PERSISTED_RECORDS_FALLBACK') : 'UNAVAILABLE',
        sourceLabel: hasAny ? (Object.keys(compactMeta.byPlu || {}).length ? 'Data kalkulasi tersimpan' : 'Data project tersimpan') : 'Target OGM belum tersedia',
        byPlu: fallback,
        warning: hasAny
          ? (Object.keys(compactMeta.byPlu || {}).length
            ? 'Data sumber kalkulasi tidak tersedia; Target OGM dibaca dari data project tersimpan.'
            : 'Data sumber kalkulasi tidak tersedia; Target OGM dibaca dari data project tersimpan.')
          : 'Target OGM tidak ditemukan pada data project tersimpan.'
      });
    }
  } catch (err) {
    return friendlyError_('getProjectTargetOgmSummaryV24', err);
  }
}


// =========================================================
// F/AA. MASTER CLASSIFICATION (Branch/Store -> Nasional/Titip)
// =========================================================

function getClassification() {
  try {
    var ss = getDb_();
    var sh = ensureClassificationSchema_(ss);
    var lastRow = sh.getLastRow();
    if (lastRow <= 1) return { success: true, rows: [] };

    var headerMap = headerIndexMap_(sh);
    var values = sh.getRange(2, 1, lastRow - 1, sh.getLastColumn()).getValues();
    var rows = values
      .filter(function (r) { return String(r[headerMap['Branch']] || '').trim() !== ''; })
      .map(function (r) {
        var obj = {};
        CLASSIFICATION_HEADERS.forEach(function (h, i) {
          var key = CLASSIFICATION_FIELD_KEYS[i];
          var idx = headerMap[h];
          obj[key] = idx === undefined ? '' : r[idx];
        });
        return obj;
      });

    return { success: true, rows: jsonSafeForClient_(rows) };
  } catch (err) {
    return friendlyError_('getClassification', err);
  }
}

// Upserts Branch+Store -> DistributionType master rows. Structure only:
// this NEVER invents which stores are Titip — it persists whatever the
// user supplies (e.g. imported from an existing master list file).
function saveClassificationBatch(rows, userName) {
  return {
    success: false,
    code: 'CLASSIFICATION_READ_ONLY',
    message: 'Classification Nasional/Titip dikelola melalui sheet REKAP TOKO. Dashboard tidak menyimpan master classification manual.'
  };
}

function loadClassificationMap_(ss) {
  var sh = ensureClassificationSchema_(ss);
  var lastRow = sh.getLastRow();
  var map = {};
  if (lastRow <= 1) return map;

  var headerMap = headerIndexMap_(sh);
  var values = sh.getRange(2, 1, lastRow - 1, sh.getLastColumn()).getValues();
  values.forEach(function (r) {
    var branch = String(r[headerMap['Branch']] || '').trim();
    var store = String(r[headerMap['Store']] || '').trim();
    var dist = String(r[headerMap['DistributionType']] || '').trim().toUpperCase();
    if (!branch) return;
    // Two lookup granularities: exact Branch+Store, and Branch-level fallback
    // (a store-less row classifies the whole branch, useful when Titip is
    // tracked at branch level rather than per store).
    map[branch + '|' + store] = dist;
    if (!map.hasOwnProperty(branch + '|')) map[branch + '|'] = map[branch + '|'] || null;
  });
  return map;
}


// =========================================================
// E. NATIONAL + TITIP CONSOLIDATION
// =========================================================
//
// Consolidation NEVER recalculates the formula and NEVER lets the user
// hand-edit numbers here — it only (a) confirms the branch results in the
// project sheet as the consolidated N+ Final dataset and (b) auto-splits
// each record into NASIONAL / TITIP / UNCLASSIFIED using the master
// REKAP TOKO snapshot. Requires Calculation to already be complete.

function projectOutputSheetNameV2_(prefix, projectId) {
  var safeProject = String(projectId || '').replace(/[\\\/\?\*\[\]:]/g, '_');
  var name = String(prefix || 'OUT') + '_' + safeProject;
  return name.substring(0, 100);
}


function assertWorkflowV2_(ss, projectId, action) {
  var found=findProjectRow_(ss,projectId);
  if(!found) return {ok:false,message:'Project tidak ditemukan.'};
  var row=found.data||{};
  var actionUpper=String(action||'').toUpperCase();

  // V97 safety net for historical compact projects created before the
  // workflow-sync fix. If Product Review was already fully accepted but the
  // PROJECTS checkpoint is stale, reconcile from the compact snapshot before
  // evaluating the SND gate. This lets SND arrive days/weeks after calculation
  // without forcing a recalculation or a manual project repair.
  if (actionUpper==='SND_PROCESS' &&
      (Number(row.needReview)||Number(row.unresolvedAnomalyCount)||0) > 0) {
    try {
      var simpleV97 = simpleV70ProjectSheet_(ss, projectId);
      if (simpleV97 && isProjectSimpleV70_(simpleV97)) {
        beginProjectHistoricalLazyV88(projectId);
        found=findProjectRow_(ss,projectId) || found;
        row=found.data||row;
      }
    } catch (syncErrV97) {
      Logger.log('SND workflow sync V97 :: '+syncErrV97.message);
    }
  }

  var summary=recomputeProjectSummary_(ss,projectId);
  if(row.finalStatus==='LOCKED'||String(row.status)==='FINALIZED'||String(row.projectStage)==='FINALIZED'||String(row.projectStage)==='EXPORTED') return {ok:false,message:'Project sudah FINALIZED/EXPORTED dan tidak dapat menjalankan workflow ini.'};
  if(actionUpper==='CONSOLIDATE' && (!summary.calculationComplete || !summary.totalRecords)) return {ok:false,message:'Calculation belum selesai.'};
  if((actionUpper==='SND_PROCESS' || actionUpper==='SND_NOT_REQUIRED') && row.consolidationStatus!=='COMPLETED') return {ok:false,message:'Consolidation/Classification belum selesai.'};
  if(actionUpper==='SND_PROCESS' || actionUpper==='SND_NOT_REQUIRED') {
    if(!summary.classificationComplete || summary.unclassifiedRecords>0) return {ok:false,message:'Classification Nasional/Titip belum lengkap.'};
    if(summary.unresolvedAnomalyCount>0) return {
      ok:false,
      message:'Masih ada '+summary.unresolvedAnomalyCount+' record Pending Review. Adjust nilainya atau Confirm Reviewed/Accepted, lalu Save project sebelum lanjut ke SND.'
    };
  }
  if(actionUpper==='RESUME' && !(row.sndStatus==='PROCESSED'||row.sndStatus==='NOT_REQUIRED')) return {ok:false,message:'SND belum diproses atau ditandai NOT_REQUIRED.'};
  if(actionUpper==='RESUME' && (!summary.classificationComplete || summary.unclassifiedRecords>0 || summary.unresolvedAnomalyCount>0)) return {
    ok:false,
    message: summary.unresolvedAnomalyCount>0
      ? 'Resume belum dapat dibuat: masih ada '+summary.unresolvedAnomalyCount+' record Pending Review.'
      : 'Resume belum dapat dibuat karena classification belum selesai.'
  };
  return {ok:true,summary:summary};
}

function consolidateProjectLegacy_(projectId, userName) {
  try {
    if (!projectId) return { success: false, message: 'Project ID wajib diisi.' };

    return withLock_(function () {
      var ss = getDb_();
      var user = getCurrentUser_(userName);
      var sh = ensureRecordSchema_(ss, projectId);
      var lastRow = sh.getLastRow();

      if (lastRow <= 1) {
        return { success: false, message: 'Belum ada hasil Calculation untuk dikonsolidasikan.' };
      }

      var headerMap = headerIndexMap_(sh);
      var classificationMap = loadClassificationMap_(ss);
      var distCol = headerMap['DistributionType'] + 1;

      var values = sh.getRange(2, 1, lastRow - 1, sh.getLastColumn()).getValues();
      var national = 0, titip = 0, unclassified = 0;

      var updates = values.map(function (r) {
        var branch = String(r[headerMap['Branch']] || '').trim();
        var store = String(r[headerMap['KdStore']] || '').trim();
        // REKAP TOKO classification (set at calculation time) is the master; the manual
        // classification table is only a fallback for records that are still unclassified.
        var existing = String(r[headerMap['DistributionType']] || '').trim();
        var dist = (existing === DISTRIBUTION_NASIONAL || existing === DISTRIBUTION_TITIP) ? existing : undefined;
        if (dist === undefined) dist = classificationMap[branch + '|' + store];
        if (dist === undefined) dist = classificationMap[branch + '|'];
        if (dist !== DISTRIBUTION_NASIONAL && dist !== DISTRIBUTION_TITIP) dist = DISTRIBUTION_UNCLASSIFIED;

        if (dist === DISTRIBUTION_NASIONAL) national++;
        else if (dist === DISTRIBUTION_TITIP) titip++;
        else unclassified++;

        return [dist];
      });

      sh.getRange(2, distCol, updates.length, 1).setValues(updates);

      writeAuditRow_(ss, {
        projectId: projectId, recordId: '', user: user, field: 'PROJECT',
        oldValue: '', newValue: 'CONSOLIDATED',
        action: 'CONSOLIDATION',
        reason: 'National Consolidation: ' + national + ' national, ' + titip + ' titip, ' + unclassified + ' unclassified.'
      });

      var summary = recomputeProjectSummary_(ss, projectId);
      var updated = updateProjectRow_(ss, projectId, Object.assign({}, summary, {
        consolidationStatus: 'COMPLETED'
      }), user);

      return {
        success: true,
        national: national, titip: titip, unclassified: unclassified,
        project: jsonSafeForClient_(updated)
      };
    });
  } catch (err) {
    return friendlyError_('consolidateProject', err);
  }
}


// =========================================================
// K/L. SND FEEDBACK — upload, match, and process (Setting N+ / Alokasi WH)
// =========================================================
//
// This stage only activates conceptually after review adjustment; the
// backend does not hard-block the upload itself (uploading/reading a file
// is harmless), but MATCHING and PROCESSING never touch NPlusAfterReview,
// and the finalize gate below independently requires review to be done
// before SND can count as resolved. SND is an override/decision input,
// never a recalculation of the formula.


// MATCH DATA: Branch + Store + PLU against the project's record sheet.
// Never auto-overwrites on unmatched/duplicate/conflict.

// PROCESS ACTION: applies only MATCHED feedback rows to NPlusAfterSND.
// RULE (fixed, not recalculated):
//   Setting N+  -> NPlusAfterSND = NPlusAfterReview (falls back to NPlusCalculated)
//   Alokasi WH  -> NPlusAfterSND = 0

// Explicit escape hatch for projects that genuinely don't need SND (per
// spec P.6: "ATAU project memang dinyatakan tidak membutuhkan SND"). This
// is a user decision, recorded and audited — never inferred silently.



// =========================================================
// Q. RESUME BRANCH — per-branch recap checkpoint before Finalization
// =========================================================


// User-confirmed checkpoint: "I reviewed the Resume Branch recap, results
// are consistent." Recorded explicitly, not inferred.


// =========================================================
// P/R. FINALIZATION — backend-enforced gate (see canFinalizeProject_)
// =========================================================



// =========================================================
// S. OUTPUT — "Generate Final Output" is only reachable once FINALIZED.
// =========================================================



// =====================================================================
// KALKULASI N PLUS — WORKFLOW UPGRADE V2
// =====================================================================
// This section is intentionally additive. Existing sheets, project IDs,
// record IDs, historical data and UI contracts remain usable. The V2
// functions below are the active service-layer implementations for the
// upgraded workflow.
//
// SOURCE OWNERSHIP
//   Target                -> Target OGM, C2, TAG, promo fields
//   RAW                   -> ASQ, CONT% ASQ, Target Qty, store identity
//   BKS                   -> calculation behavior
//   PERIODE N+            -> calculation-window configuration (normalized offset table)
//   REKAP TOKO            -> National/Titip classification
//   REKAP ITEM            -> buyer/category/division product enrichment
//   RULE_CATEGORY_PROMO   -> category/promo upper-limit & exception rules
//   RULE_TAG              -> tag exception rules
//   RULE_PROMO_PARAMETER  -> lower-limit & parameter rules per promo
//   RULE_BUYER            -> buyer confirmation rules
//   SND Feedback          -> operational override
//   Resume Branch Final   -> post-SND output
//
// NOTE: The workbook itself was not available as a mounted attachment in
// this execution. Therefore no unsupported workbook-only formula is invented
// here. Any ambiguous source expression is surfaced as NEED CONFIRMATION.
// =====================================================================

var PROJECT_STAGE_ORDER_V2_ = [
  'DRAFT', 'INPUT_READY', 'CALCULATED', 'ALL_READY', 'CLASSIFIED', 'IN_REVIEW',
  'PARTIALLY_ADJUSTED', 'SND_PROCESSED', 'RESUME_READY', 'READY_TO_FINALIZE',
  'FINALIZED', 'EXPORTED'
];

var V2_MASTER_SHEET_NAMES_ = {
  'REKAP_TOKO': 'REKAP TOKO',
  'REKAP_ITEM': 'REKAP ITEM',
  'RULE_CATEGORY_PROMO': 'RULE_CATEGORY_PROMO',
  'RULE_TAG': 'RULE_TAG',
  'RULE_PROMO_PARAMETER': 'RULE_PROMO_PARAMETER',
  'RULE_BUYER': 'RULE_BUYER',
  'PERIODE_N_PLUS': 'PERIODE N+',
  'BRANCH_MAP': 'BRANCH_MAP',
  // Legacy only. Active calculation no longer reads this sheet.
  'ADJUST_N_PLUS_FINAL': 'ADJUST N+ FINAL'
};



function findSheetV2_(ss, name) {
  var wanted = normV2_(name);
  var sheets = ss.getSheets();
  for (var i = 0; i < sheets.length; i++) {
    if (normV2_(sheets[i].getName()) === wanted) return sheets[i];
  }
  return null;
}

function masterHeaderRowV2_(key, rows) {
  if (!rows || !rows.length) return -1;
  var tests = {
    REKAP_TOKO: ['KODE BRANCH', 'KODE STORE'],
    REKAP_ITEM: ['PLU', 'KATEGORI'],
    RULE_CATEGORY_PROMO: ['RULE_ID', 'JENIS_PROMO', 'RULE_TYPE'],
    RULE_TAG: ['RULE_ID', 'TAG', 'RULE_TYPE'],
    RULE_PROMO_PARAMETER: ['RULE_ID', 'JENIS_PROMO', 'LOWER_LIMIT'],
    RULE_BUYER: ['RULE_ID', 'BUYER', 'RULE_TYPE'],
    PERIODE_N_PLUS: ['RULE_ID', 'JENIS_PROMO', 'AREA_TOKO', 'START_OFFSET', 'END_OFFSET'],
    ADJUST_N_PLUS_FINAL: ['BUYER', 'BATAS ATAS N+ FINAL']
  };
  var expected = tests[key] || [];
  for (var r = 0; r < Math.min(rows.length, 30); r++) {
    var line = (rows[r] || []).map(normV2_);
    var ok = expected.every(function (needle) { return line.indexOf(needle) !== -1; });
    if (ok) return r;
  }
  return 0;
}

function normalizeMasterRowsV2_(key, rows) {
  if (!rows || !rows.length) return rows;
  var h = masterHeaderRowV2_(key, rows);
  return h < 0 ? [] : rows.slice(h);
}

function readSheet2DV2_(sh) {
  if (!sh || sh.getLastRow() < 1 || sh.getLastColumn() < 1) return [];
  return sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
}

function readMasterSourceRowsV2_(ss, key) {
  var sheetName = V2_MASTER_SHEET_NAMES_[key] || key;
  var sh = findSheetV2_(ss, sheetName);
  if (!sh || sh.getLastRow() < 1) return null;
  var rows = readSheet2DV2_(sh);
  return rows && rows.length ? normalizeMasterRowsV2_(key, rows) : null;
}

// Operation-local calculation context. Each master sheet is bulk-read at most
// once for one Calculate request, then every lookup/validation stays in memory.
// Do not turn this into a global cache: Apps Script instances are not durable
// and master invalidation would be unsafe across requests.
function indexCalculationMasterSheetsV52_(ss) {
  var indexed = {};
  ss.getSheets().forEach(function (sh) {
    indexed[normV2_(sh.getName())] = sh;
  });
  return indexed;
}

function readCalculationMasterRowsV52_(sh, key) {
  if (!sh) return null;
  var attempts = 3;
  for (var attempt = 0; attempt < attempts; attempt++) {
    try {
      var rows = sh.getDataRange().getValues();
      var hasValue = rows.some(function (row) {
        return (row || []).some(function (value) { return value !== '' && value !== null && value !== undefined; });
      });
      return hasValue ? normalizeMasterRowsV2_(key, rows) : null;
    } catch (err) {
      var message = String(err && err.message || err || '');
      var transient = /DEADLINE_EXCEEDED|READING FROM STORAGE|SERVICE TIMED OUT|INTERNAL ERROR/i.test(message);
      if (!transient || attempt === attempts - 1) {
        throw new Error('Gagal membaca master ' + (V2_MASTER_SHEET_NAMES_[key] || key) +
          ' setelah ' + (attempt + 1) + ' percobaan: ' + message);
      }
      Utilities.sleep(250 * (attempt + 1));
    }
  }
  return null;
}

function loadCalculationMasterContextV50_(ss, progressProjectId) {
  var keys = [
    'REKAP_TOKO', 'REKAP_ITEM',
    'RULE_CATEGORY_PROMO', 'RULE_TAG', 'RULE_PROMO_PARAMETER', 'RULE_BUYER',
    'ADJUST_N_PLUS_FINAL', 'PERIODE_N_PLUS', 'BRANCH_MAP'
  ];
  var rows = {};
  var sheetsByName = indexCalculationMasterSheetsV52_(ss);
  keys.forEach(function (key, index) {
    var sheetName = V2_MASTER_SHEET_NAMES_[key] || key;
    setCalculationProgress_(progressProjectId, {
      status:'RUNNING', stage:'MASTER_VALIDATION', stageIndex:3,
      percent:20 + Math.round(((index + 1) / keys.length) * 8),
      message:'Membaca master ' + (index + 1) + '/' + keys.length + ': ' + sheetName + '...'
    });
    rows[key] = readCalculationMasterRowsV52_(sheetsByName[normV2_(sheetName)], key);
  });

  var required = [
    'REKAP_TOKO', 'REKAP_ITEM',
    'RULE_CATEGORY_PROMO', 'RULE_TAG', 'RULE_PROMO_PARAMETER', 'RULE_BUYER',
    'PERIODE_N_PLUS'
  ];
  required.forEach(function (key) {
    var sourceRows = rows[key];
    var sheetName = V2_MASTER_SHEET_NAMES_[key] || key;
    if (!sourceRows || !sourceRows.length) throw new Error('Sheet ' + sheetName + ' belum tersedia.');
    var check = validateMasterHeaderV2_(key, sourceRows);
    if (!check.valid) {
      throw new Error(sheetName + ': struktur/header tidak sesuai. Missing: ' + check.missing.join(', ') + '.');
    }
  });

  var periodeLookup = parsePeriodeNPlusV3_(rows.PERIODE_N_PLUS);
  return {
    rows: rows,
    branchMap: parseBranchMapV2_(rows.BRANCH_MAP || []),
    tokoMap: parseRekapTokoV2_(rows.REKAP_TOKO),
    itemMap: parseRekapItemV2_(rows.REKAP_ITEM),
    ruleSet: buildRuleSetV16_(
      rows.RULE_CATEGORY_PROMO,
      rows.RULE_TAG,
      rows.RULE_PROMO_PARAMETER,
      rows.RULE_BUYER,
      rows.ADJUST_N_PLUS_FINAL
    ),
    periodeLookup: periodeLookup,
    promoOptions: Object.keys(periodeLookup).filter(function (key) { return key.charAt(0) !== '_'; }).sort(),
    fullSheetReads: keys.length
  };
}

function loadMasterDataLegacyV2_(ss, key) {
  var sh = ss.getSheetByName(SHEET_MASTER_DATA);
  if (!sh || sh.getLastRow() < 2) return null;
  var data = sh.getRange(2, 1, sh.getLastRow() - 1, MASTER_DATA_HEADERS.length).getValues();
  var chunks = data.filter(function (r) { return String(r[0]) === String(key); })
    .sort(function (a, b) { return Number(a[1]) - Number(b[1]); });
  if (!chunks.length) return null;
  try {
    return JSON.parse(chunks.map(function (r) { return r[5]; }).join(''));
  } catch (e) {
    return null;
  }
}

function ensureMasterSheetV2_(ss, key, rowCountHint) {
  var name = V2_MASTER_SHEET_NAMES_[key] || key;
  var sh = findSheetV2_(ss, name);
  if (!sh) sh = ss.insertSheet(name);
  return sh;
}

function saveMasterDataLegacyV2_(ss, key, rows2D, userName) {
  ensureMasterDataSchema_(ss);
  var sh = ss.getSheetByName(SHEET_MASTER_DATA);
  var last = sh.getLastRow();
  if (last > 1) {
    var keys = sh.getRange(2, 1, last - 1, 1).getValues();
    for (var i = keys.length - 1; i >= 0; i--) {
      if (keys[i][0] === key) sh.deleteRow(i + 2);
    }
  }
  var payload = JSON.stringify(rows2D || []);
  var now = nowIso_();
  var user = getCurrentUser_(userName);
  var out = [];
  for (var pos = 0, idx = 0; pos < payload.length || idx === 0; pos += MASTER_CHUNK_SIZE_, idx++) {
    out.push([key, idx, now, user, (rows2D || []).length, payload.substr(pos, MASTER_CHUNK_SIZE_)]);
    if (pos + MASTER_CHUNK_SIZE_ >= payload.length) break;
  }
  sh.getRange(sh.getLastRow() + 1, 1, out.length, MASTER_DATA_HEADERS.length).setValues(out);
}

// ACTIVE MASTER-DATA API.
// Master/configuration sheets are maintained manually in "N Plus Database".
// The dashboard is read-only for these sheets.
function saveMasterData(key, rows2D, userName) {
  return {
    success: false,
    code: 'MASTER_READ_ONLY',
    message: 'Master data dikelola langsung di spreadsheet N Plus Database. Dashboard tidak mengupload atau menimpa master sheet.'
  };
}

function loadMasterData_(ss, key) {
  return readMasterSourceRowsV2_(ss, key);
}

function validateMasterHeaderV2_(key, rows) {
  if (!rows || !rows.length) return { valid: false, missing: ['SHEET EMPTY'] };
  var h = (rows[0] || []).map(normV2_);
  var requirements = {
    REKAP_TOKO: [
      ['KODE BRANCH','KD BRANCH','BRANCH CODE'],
      ['KODE STORE','KD STORE','STORE'],
      ['STATUS AREA TOKO','AREA TOKO'],
      ['RANGE SALES']
    ],
    REKAP_ITEM: [['PLU'], ['KATEGORI','CATEGORY'], ['DIVISI'], ['BUYER HO','BUYER']],
    RULE_CATEGORY_PROMO: [
      ['RULE_ID'], ['ACTIVE'], ['BUYER'], ['KATEGORI'], ['DIVISI'],
      ['JENIS_PROMO','JENIS PROMO'], ['RULE_TYPE','RULE TYPE'],
      ['C2_MULTIPLIER','C2 MULTIPLIER'], ['RULE_VERSION','RULE VERSION']
    ],
    RULE_TAG: [
      ['RULE_ID'], ['ACTIVE'], ['TAG'], ['RULE_TYPE','RULE TYPE'], ['ACTION'], ['RULE_VERSION','RULE VERSION']
    ],
    RULE_PROMO_PARAMETER: [
      ['RULE_ID'], ['ACTIVE'], ['JENIS_PROMO','JENIS PROMO'], ['LOWER_LIMIT','LOWER LIMIT'],
      ['PARAMETER_1','PARAMETER 1'], ['PARAMETER_2','PARAMETER 2'], ['RULE_VERSION','RULE VERSION']
    ],
    RULE_BUYER: [
      ['RULE_ID'], ['ACTIVE'], ['BUYER'], ['KATEGORI'], ['DIVISI'],
      ['JENIS_PROMO','JENIS PROMO'], ['RULE_TYPE','RULE TYPE'], ['ACTION'], ['RULE_VERSION','RULE VERSION']
    ],
    PERIODE_N_PLUS: [
      ['RULE_ID'], ['ACTIVE'], ['JENIS_PROMO','JENIS PROMO'], ['AREA_TOKO','AREA TOKO'],
      ['RANGE_SALES','RANGE SALES'], ['START_OFFSET','START OFFSET'], ['END_OFFSET','END OFFSET'],
      ['PROMO_MIN_DAYS','PROMO MIN DAYS'], ['PROMO_MAX_DAYS','PROMO MAX DAYS'], ['RULE_VERSION','RULE VERSION']
    ]
  };
  var groups = requirements[key] || [], missing = [];
  groups.forEach(function (alts) {
    var ok = alts.some(function (name) {
      var n = normV2_(name);
      return h.some(function (cell) { return cell === n; });
    });
    if (!ok) missing.push(alts[0]);
  });
  return { valid: missing.length === 0, missing: missing };
}


// ---------------------------------------------------------------------
// NORMALIZED MASTER RULES V3
// Active rule source is split into four sheets for clear ownership:
// RULE_CATEGORY_PROMO, RULE_TAG, RULE_PROMO_PARAMETER, RULE_BUYER.
// ---------------------------------------------------------------------
























function getMasterDataStatus() {
  try {
    var ss = getDb_();
    var keys = [
      'REKAP_TOKO', 'REKAP_ITEM',
      'RULE_CATEGORY_PROMO', 'RULE_TAG', 'RULE_PROMO_PARAMETER', 'RULE_BUYER',
      'PERIODE_N_PLUS'
    ];
    var now = nowIso_();
    var out = keys.map(function (key) {
      var sheetName = V2_MASTER_SHEET_NAMES_[key] || key;
      var sh = findSheetV2_(ss, sheetName);
      if (!sh || sh.getLastRow() < 1) {
        return { key:key, sheet:sheetName, connected:false, uploaded:false, rowCount:0, headerValid:false, missingHeaders:['SHEET MISSING'], checkedAt:now };
      }
      var rows = normalizeMasterRowsV2_(key, readSheet2DV2_(sh)) || [];
      var check = validateMasterHeaderV2_(key, rows);
      var item = { key:key, sheet:sh.getName(), connected:true, uploaded:true, rowCount:Math.max(0, rows.length-1), headerValid:check.valid, missingHeaders:check.missing, checkedAt:now };
      try {
        if (check.valid && key === 'RULE_CATEGORY_PROMO') {
          var cat = parseRuleCategoryPromoV3_(rows); item.ruleCount=cat.rules.length; item.ruleConflicts=cat.conflicts.length;
        } else if (check.valid && key === 'RULE_TAG') {
          var tag = parseRuleTagV3_(rows); item.ruleCount=tag.tags.length; item.ruleConflicts=tag.conflicts.length;
        } else if (check.valid && key === 'RULE_PROMO_PARAMETER') {
          var prm = parseRulePromoParameterV3_(rows); item.ruleCount=Object.keys(prm.map).length; item.ruleConflicts=prm.conflicts.length;
        } else if (check.valid && key === 'RULE_BUYER') {
          var buy = parseRuleBuyerV3_(rows); item.ruleCount=buy.rules.length; item.ruleConflicts=buy.conflicts.length;
        } else if (check.valid && key === 'PERIODE_N_PLUS') {
          var period = parsePeriodeNPlusV3_(rows);
          item.promoTypes = Object.keys(period).filter(function(k){ return k.charAt(0) !== '_'; }).length;
          item.ruleConflicts = (period._conflicts || []).length;
        }
      } catch (e) { item.headerValid=false; item.parseError=e.message; }
      return item;
    });
    return jsonSafeForClient_(out);
  } catch (err) {
    return [{ key:'ERROR', connected:false, uploaded:false, rowCount:0, headerValid:false, missingHeaders:[], checkedAt:nowIso_(), error:err.message }];
  }
}

function getPromoTypeOptions() {
  try {
    var ss=getDb_(), rows=readMasterSourceRowsV2_(ss,'PERIODE_N_PLUS');
    if(!rows||!rows.length) return {success:false,promoTypes:[],message:'Sheet PERIODE N+ tidak tersedia.'};
    var check=validateMasterHeaderV2_('PERIODE_N_PLUS',rows);
    if(!check.valid) return {success:false,promoTypes:[],message:'Header PERIODE N+ tidak sesuai. Missing: '+check.missing.join(', ')};
    var lookup=parsePeriodeNPlusV3_(rows);
    return {success:true,promoTypes:Object.keys(lookup).filter(function(k){return k.charAt(0)!=='_';}).sort()};
  } catch(err) { return friendlyError_('getPromoTypeOptions',err); }
}


function getPromoTypeOptionsInternalV2_(ss) {
  ss = ss || getDb_();
  var rows = readMasterSourceRowsV2_(ss, 'PERIODE_N_PLUS');
  if (!rows || !rows.length) return [];
  var check = validateMasterHeaderV2_('PERIODE_N_PLUS', rows);
  if (!check.valid) return [];
  var lookup = parsePeriodeNPlusV3_(rows);
  return Object.keys(lookup).filter(function (k) { return k.charAt(0) !== '_'; }).sort();
}

function inferPromoTypeFromTextV2_(textValue, promoTypes) {
  var text = normV2_(textValue || '');
  if (!text) return '';
  var matches = (promoTypes || []).filter(function (promo) {
    var p = normV2_(promo);
    if (!p) return false;
    if (text === p) return true;
    var escaped = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp('(^|[^A-Z0-9])' + escaped + '([^A-Z0-9]|$)', 'i').test(text);
  });
  return matches.length === 1 ? matches[0] : '';
}

function inferPromoTypeFromTargetRowsV2_(rows2D, promoTypes) {
  if (!rows2D || !rows2D.length || !promoTypes || !promoTypes.length) return '';
  var hits = {};
  var maxRows = Math.min(rows2D.length, 60);

  for (var r = 0; r < maxRows; r++) {
    var row = rows2D[r] || [];
    var maxCols = Math.min(row.length, 60);
    for (var c = 0; c < maxCols; c++) {
      var value = normV2_(row[c]);
      if (!value) continue;

      promoTypes.forEach(function (promo) {
        var p = normV2_(promo);
        if (!p) return;
        if (value === p) {
          hits[promo] = true;
          return;
        }
        if (value.indexOf('PROMO') >= 0) {
          var escaped = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          if (new RegExp('(^|[^A-Z0-9])' + escaped + '([^A-Z0-9]|$)', 'i').test(value)) hits[promo] = true;
        }
      });
    }
  }

  var found = Object.keys(hits);
  return found.length === 1 ? found[0] : '';
}

function setProjectPromoType(projectId, promoType, userName) {
  try {
    return withLock_(function () {
      var ss = getDb_();
      var requested = normV2_(promoType || '');
      if (!requested) return { success: false, message: 'Jenis Promo wajib dipilih.' };

      var options = getPromoTypeOptionsInternalV2_(ss);
      if (options.indexOf(requested) === -1) {
        return { success: false, message: 'Jenis Promo "' + requested + '" tidak ditemukan pada master PERIODE N+.', promoTypes: options };
      }

      var found = findProjectRow_(ss, projectId);
      if (!found) return { success: false, message: 'Project tidak ditemukan.' };

      var oldPromo = normV2_(found.data.promoType || '');
      var user = getCurrentUser_(userName);
      var updated = updateProjectRow_(ss, projectId, { promoType: requested }, user);

      if (oldPromo !== requested) {
        writeAuditRow_(ss, {
          projectId: projectId, recordId: '', user: user, field: 'PromoType',
          oldValue: oldPromo, newValue: requested, delta: '', action: 'PROJECT_PROMO_TYPE_SET',
          reason: oldPromo ? 'Jenis Promo project diperbarui.' : 'Jenis Promo project dilengkapi agar dapat dihitung ulang.'
        });
      }

      return { success: true, project: jsonSafeForClient_(updated), promoType: requested };
    });
  } catch (err) {
    return friendlyError_('setProjectPromoType', err);
  }
}

function resolveProjectPromoTypeForRecalculation(projectId, targetRows2D) {
  try {
    return withLock_(function () {
      var ss = getDb_();
      var found = findProjectRow_(ss, projectId);
      if (!found) return { success: false, resolved: false, message: 'Project tidak ditemukan.' };

      var options = getPromoTypeOptionsInternalV2_(ss);
      if (!options.length) return { success: false, resolved: false, message: 'Master PERIODE N+ tidak memiliki Jenis Promo yang valid.', promoTypes: [] };

      var current = normV2_(found.data.promoType || '');
      if (current && options.indexOf(current) !== -1) {
        return { success: true, resolved: true, source: 'PROJECT', promoType: current, project: jsonSafeForClient_(found.data), promoTypes: options };
      }

      var inferred = inferPromoTypeFromTextV2_(found.data.promoName || '', options);
      var source = inferred ? 'PROMO_NAME' : '';
      if (!inferred) {
        inferred = inferPromoTypeFromTargetRowsV2_(targetRows2D || [], options);
        if (inferred) source = 'TARGET';
      }

      if (!inferred) {
        return {
          success: true,
          resolved: false,
          message: 'Jenis Promo belum tersimpan pada project ini. Pilih Jenis Promo satu kali agar project dapat dihitung ulang; project tidak perlu dibuat ulang.',
          promoTypes: options,
          project: jsonSafeForClient_(found.data)
        };
      }

      var user = getCurrentUser_('Dashboard User');
      var updated = updateProjectRow_(ss, projectId, { promoType: inferred }, user);
      writeAuditRow_(ss, {
        projectId: projectId, recordId: '', user: user, field: 'PromoType',
        oldValue: current, newValue: inferred, delta: '', action: 'PROJECT_PROMO_TYPE_BACKFILLED',
        reason: 'Jenis Promo project ditemukan otomatis dari ' + source + ' agar project dapat dihitung ulang.'
      });

      return { success: true, resolved: true, source: source, promoType: inferred, project: jsonSafeForClient_(updated), promoTypes: options };
    });
  } catch (err) {
    return friendlyError_('resolveProjectPromoTypeForRecalculation', err);
  }
}

function getBranchMapText() {
  try {
    var ss = getDb_();
    var rows = readMasterSourceRowsV2_(ss, 'BRANCH_MAP');
    var map = {};
    if (rows && rows.length) {
      rows.slice(1).forEach(function (r) {
        if (r && r[0] && r[1]) map[String(r[0]).trim().toUpperCase()] = String(r[1]).trim().toUpperCase();
      });
    }
    if (!Object.keys(map).length) map = DEFAULT_BRANCH_MAP_;
    return Object.keys(map).sort().map(function (k) { return k + '=' + map[k]; }).join('\n');
  } catch (err) {
    return Object.keys(DEFAULT_BRANCH_MAP_).sort().map(function (k) { return k + '=' + DEFAULT_BRANCH_MAP_[k]; }).join('\n');
  }
}



function getActiveBranchMapV2_(ss) {
  // BRANCH_MAP is optional configuration maintained in N Plus Database.
  // No hard-coded alias fallback: when no mapping exists, RAW branch code is
  // matched directly to TARGET. Missing mappings surface as Target OGM/branch
  // validation issues instead of being guessed silently.
  var rows = readMasterSourceRowsV2_(ss, 'BRANCH_MAP');
  return parseBranchMapV2_(rows ? rows : []);
}






// =====================================================================
// CLASSIFICATION DIAGNOSTICS V14
// Classification decision remains STRICT: Branch + Store from REKAP TOKO.
// Nama Store is used only to explain why an exact key failed; it never
// auto-classifies a record by itself.
// =====================================================================












function getUnclassifiedDiagnostics(projectId) {
  try {
    if (!projectId) return { success: false, message: 'Project ID wajib diisi.' };
    var ss = getDb_();
    var projectData = getProjectRecordsV2_(ss, projectId);
    var rows = projectData.rows || [];
    var rekapRows = readMasterSourceRowsV2_(ss, 'REKAP_TOKO') || [];
    var tokoMap = parseRekapTokoV2_(rekapRows);
    var nameIndex = buildRekapTokoNameIndexV14_(tokoMap);
    var branchMap = getActiveBranchMapV2_(ss);

    var grouped = {};
    rows.forEach(function (r) {
      var dist = normV2_(r.distributionType);
      if (dist === DISTRIBUTION_NASIONAL || dist === DISTRIBUTION_TITIP) return;
      var key = normV2_(r.branch) + '||' + normV2_(r.kdStore) + '||' + normalizeStoreNameV14_(r.namaStore);
      if (!grouped[key]) grouped[key] = { record: r, records: 0, plus: {} };
      grouped[key].records++;
      if (r.plu) grouped[key].plus[String(r.plu)] = true;
    });

    var summary = {};
    var diagnostics = Object.keys(grouped).sort().map(function (key) {
      var g = grouped[key];
      var d = diagnoseStoreClassificationV14_(g.record, tokoMap, nameIndex, branchMap);
      d.recordCount = g.records;
      d.pluCount = Object.keys(g.plus).length;
      summary[d.code] = (summary[d.code] || 0) + 1;
      return d;
    });

    return jsonSafeForClient_({
      success: true,
      totalRecords: rows.filter(function (r) {
        var d = normV2_(r.distributionType);
        return d !== DISTRIBUTION_NASIONAL && d !== DISTRIBUTION_TITIP;
      }).length,
      totalStores: diagnostics.length,
      summary: summary,
      diagnostics: diagnostics,
      note: 'Classification tetap ditentukan oleh exact Branch + Store. Nama Store hanya dipakai sebagai diagnostic lookup dan tidak mengubah classification otomatis.'
    });
  } catch (err) {
    return friendlyError_('getUnclassifiedDiagnosticsV14', err);
  }
}



function parsePeriodeNPlusV2_(rows) {
  if (!rows || !rows.length) return {};
  var headerIdx = -1, header = null;
  for (var i = 0; i < Math.min(rows.length, 30); i++) {
    var h = (rows[i] || []).map(normV2_);
    var hasPromo = h.indexOf('JENIS PROMO') >= 0;
    var hasRange = h.indexOf('RANGE SALES') >= 0;
    var hasNas = h.some(function(x){ return x.indexOf('PERIODE N+') >= 0 && x.indexOf('NAS') >= 0; });
    var hasTitip = h.some(function(x){ return x.indexOf('PERIODE N+') >= 0 && x.indexOf('TITIP') >= 0; });
    if (hasPromo && hasRange && (hasNas || hasTitip)) { headerIdx = i; header = h; break; }
  }
  if (headerIdx < 0) return {};

  var idxPromo = header.indexOf('JENIS PROMO'), idxRange = header.indexOf('RANGE SALES');
  var idxNas = -1, idxTitip = -1, idxPromoPeriod = -1;
  for (var c = 0; c < header.length; c++) {
    if (idxNas < 0 && header[c].indexOf('PERIODE N+') >= 0 && header[c].indexOf('NAS') >= 0) idxNas = c;
    if (idxTitip < 0 && header[c].indexOf('PERIODE N+') >= 0 && header[c].indexOf('TITIP') >= 0) idxTitip = c;
    if (idxPromoPeriod < 0 && header[c].indexOf('PERIODE PROMO') >= 0) idxPromoPeriod = c;
  }
  if (idxPromo < 0 || idxRange < 0) return {};

  var lookup = {}, currentPromo = '';
  rows.slice(headerIdx + 1).forEach(function(row) {
    if (row[idxPromo] !== '' && row[idxPromo] !== null && row[idxPromo] !== undefined) currentPromo = normV2_(row[idxPromo]);
    var range = row[idxRange] === '' || row[idxRange] === null || row[idxRange] === undefined ? '' : normV2_(row[idxRange]);
    if (!currentPromo || !range) return;

    if (!lookup[currentPromo]) {
      lookup[currentPromo] = {
        _meta: { promoType: currentPromo, promoMinDays: null, promoMaxDays: null, promoRaw: '' },
        _titipDefault: null
      };
    }

    var nas = idxNas >= 0 ? parsePeriodeWindow_(row[idxNas]) : null;
    var titip = idxTitip >= 0 ? parsePeriodeWindow_(row[idxTitip]) : null;
    var promoRaw = idxPromoPeriod >= 0 ? String(row[idxPromoPeriod] || '').trim() : '';

    if (promoRaw) {
      var rangeMatch = promoRaw.match(/(\d+)\s*SAMPAI DENGAN\s*(\d+)\s*HARI/i);
      var singleMatch = promoRaw.match(/(\d+)\s*HARI/i);
      if (rangeMatch) {
        lookup[currentPromo]._meta.promoMinDays = parseInt(rangeMatch[1], 10);
        lookup[currentPromo]._meta.promoMaxDays = parseInt(rangeMatch[2], 10);
      } else if (singleMatch) {
        lookup[currentPromo]._meta.promoMinDays = parseInt(singleMatch[1], 10);
        lookup[currentPromo]._meta.promoMaxDays = parseInt(singleMatch[1], 10);
      }
      lookup[currentPromo]._meta.promoRaw = promoRaw;
    }

    if (titip && titip.parsed && !lookup[currentPromo]._titipDefault) {
      lookup[currentPromo]._titipDefault = titip;
    }

    lookup[currentPromo][range] = {
      nas: nas,
      titip: titip,
      periodePromoMinDays: lookup[currentPromo]._meta.promoMinDays,
      periodePromoMaxDays: lookup[currentPromo]._meta.promoMaxDays,
      periodePromoRaw: lookup[currentPromo]._meta.promoRaw
    };
  });
  return lookup;
}













function ruleConflictForRecordV2_(ruleSet, buyer, kategori, divisi, promo) {
  var b = normV2_(buyer), k = normV2_(kategori), kc = parseCategoryCodeV3_(kategori), d = normV2_(divisi), p = normV2_(promo);
  return (ruleSet.conflicts || []).filter(function (c) {
    if (String(c.key || '').indexOf('TAG||') === 0 || String(c.key || '').indexOf('PROMO_PARAMETER||') === 0) return false;
    var cb = normV2_(c.buyer), ck = normV2_(c.kategori), ckc = String(c.kodeKategori || '').trim(), cd = normV2_(c.divisi);
    var promoOk = !c.promo || c.promo === p || c.promo === 'ALL';
    var categoryOk = (!ckc || ckc === 'ALL' || ckc === kc) && (!ck || ck === 'ALL' || ck === k || (ckc && ckc === kc));
    return promoOk && (!cb || cb === 'ALL' || cb === b) && categoryOk && (!cd || cd === 'ALL' || cd === d);
  });
}

function evaluateParameter1V2_(parameter1, record) {
  var p = normV2_(parameter1);
  if (!p) return { applicable: false, matched: false, supported: true };
  if (p.indexOf('ASQ 0') >= 0 && p.indexOf('CONT% ASQ 0') >= 0) {
    var asq = Number(record.asq), cont = Number(record.contAsqPct);
    return { applicable: true, matched: Number.isFinite(asq) && Number.isFinite(cont) && asq === 0 && cont === 0, supported: true };
  }
  return { applicable: true, matched: false, supported: false };
}

function evaluateRuleV2_(ruleSet, record, promo) {
  var jp = normV2_(promo);
  var explanation = [], flags = [];
  var bounds = { upper: null, lower: null, categoryRuleApplied: false, buyerWarningApplied: false, parameter1Matched: false };
  var status = 'NORMAL';
  var order = { NORMAL: 0, WARNING: 1, NEED_REVIEW: 2, CONFIRMATION_REQUIRED: 3, EXCEPTION: 4 };
  function raise(s) { if (order[s] > order[status]) status = s; }
  var ruleLabels = [];

  var conflicts = ruleConflictForRecordV2_(ruleSet, record.buyer, record.kategori, record.divisi, jp);
  if (conflicts.length) {
    var cMsg = 'Konflik RULE_CATEGORY_PROMO untuk ' + (record.kategori || record.divisi || '-') + ' / ' + jp + '. Terdapat lebih dari satu nilai rule pada key yang sama.';
    flags.push({ code: 'RULE_CONFLICT', label: cMsg }); explanation.push(cMsg); raise('NEED_REVIEW');
  } else {
    var categoryMatches = matchingCategoryRulesV2_(ruleSet, record.buyer, record.kategori, record.divisi, jp);
    if (categoryMatches.length) {
      var chosen = categoryMatches[0], cfg = chosen.cfg;
      bounds.categoryRuleApplied = true;
      bounds.categoryRuleRow = chosen.rule.sourceRow || '';

      if (cfg.type === 'MULTIPLIER') {
        var label = String(cfg.multiplier) + ' KALI DARI C2';
        ruleLabels.push(label);
        if (record.c2 === null || record.c2 === undefined || !Number.isFinite(Number(record.c2))) {
          flags.push({ code: 'C2_MISSING', label: 'C2 tidak tersedia dari Target untuk evaluasi batas atas.' });
          explanation.push('Batas atas tidak dapat dihitung karena C2 dari Target kosong.'); raise('NEED_REVIEW');
        } else {
          bounds.upper = Number(cfg.multiplier) * Number(record.c2);
          bounds.upperRule = label;
          if (Number(record.nPlusFinal) > bounds.upper) {
            var m = 'N+ Final ' + record.nPlusFinal + ' melebihi batas atas ' + bounds.upper + ' (' + label + ', C2 ' + record.c2 + ').';
            flags.push({ code: 'UPPER_LIMIT_EXCEEDED', label: m }); explanation.push(m); raise('NEED_REVIEW');
          }
        }
      } else if (cfg.type === 'NOT_SET') {
        ruleLabels.push('TIDAK DISETTING N+');
        var nMsg = 'Kategori/divisi memiliki rule TIDAK DISETTING N+ untuk promo ' + jp + '.';
        flags.push({ code: 'CATEGORY_NOT_SET', label: nMsg }); explanation.push(nMsg); raise('EXCEPTION');
      } else if (cfg.type === 'UNKNOWN') {
        var uMsg = 'Expression batas atas tidak dikenali: ' + String(cfg.raw || '') + '.';
        flags.push({ code: 'RULE_UNKNOWN', label: uMsg }); explanation.push(uMsg); raise('NEED_REVIEW');
      }
    }
  }

  var buyerWarnings = matchingBuyerWarningsV2_(ruleSet, record.buyer, jp, record.kategori, record.divisi);
  if (buyerWarnings.length) {
    bounds.buyerWarningApplied = true;
    ruleLabels.push('BUYER CONFIRMATION');
    var bw = 'Rule meminta konfirmasi ke Buyer ' + (record.buyer || '-') + ' untuk promo ' + jp + '.';
    flags.push({ code: 'BUYER_CONFIRMATION', label: bw }); explanation.push(bw); raise('CONFIRMATION_REQUIRED');
  }

  var tag = normV2_(record.tag);
  if (tag && (ruleSet.noSettingTags || []).indexOf(tag) >= 0) {
    ruleLabels.push('TAG:' + tag);
    var t = 'TAG "' + record.tag + '" termasuk daftar TAG YANG TIDAK DISETTING N+.';
    flags.push({ code: 'TAG_NOT_SET', label: t }); explanation.push(t); raise('EXCEPTION');
  }

  var lower = (ruleSet.byJenisPromoLower || {})[jp];
  if (lower) {
    var p1 = evaluateParameter1V2_(lower.parameter1, record);
    bounds.parameter1Matched = !!p1.matched;
    if (p1.applicable && !p1.supported) {
      flags.push({ code: 'PARAM1_UNSUPPORTED', label: 'PARAMETER 1 belum dapat dievaluasi otomatis: ' + lower.parameter1 });
      explanation.push('PARAMETER 1 membutuhkan parser tambahan: "' + lower.parameter1 + '".'); raise('WARNING');
    }
    if (p1.matched) {
      explanation.push('PARAMETER 1 terpenuhi: ASQ = 0 dan CONT% ASQ = 0.');
      if (lower.parameter2) {
        flags.push({ code: 'PARAM2_NEED_CONFIRMATION', label: 'Perlu Konfirmasi Batas Bawah N+: sistem mencoba nilai batas bawah N+ dan perlu memastikan total N+ hasil uji tidak melebihi Target Qty sebelum batas bawah digunakan.' });
        explanation.push('PARAMETER 2: "' + lower.parameter2 + '".'); raise('WARNING');
      } else if (lower.lowerBound !== null && Number.isFinite(Number(lower.lowerBound))) {
        bounds.lower = Number(lower.lowerBound);
        if (Number(record.nPlusFinal) < bounds.lower) {
          var l = 'N+ Final ' + record.nPlusFinal + ' lebih kecil dari batas bawah ' + bounds.lower + ' untuk promo ' + jp + '.';
          flags.push({ code: 'LOWER_LIMIT_VIOLATION', label: l }); explanation.push(l); raise('NEED_REVIEW');
        }
      }
    }
  }

  return { status: status, ruleMatched: ruleLabels.join('; '), explanation: explanation, bounds: bounds, staticFlags: flags };
}










function resolveWindowV2_(periodeLookup, promo, rangeSales, dist, promoStart) {
  var p = periodeLookup && periodeLookup[normV2_(promo)];
  if (!p || !promoStart) return null;
  var window = null, ruleKey = '';

  if (dist === DISTRIBUTION_TITIP || normV2_(dist) === 'TITIP') {
    var byRangeTitip = p[normV2_(rangeSales)];
    window = byRangeTitip && byRangeTitip.titip && byRangeTitip.titip.parsed ?
      byRangeTitip.titip : p._titipDefault;
    ruleKey = normV2_(promo) + '|TITIP|ALL';
  } else {
    var byRange = p[normV2_(rangeSales)];
    window = byRange ? byRange.nas : null;
    ruleKey = normV2_(promo) + '|NASIONAL|' + normV2_(rangeSales);
  }

  if (!window || !window.parsed) return null;
  var start = new Date(promoStart), end = new Date(promoStart);
  start.setDate(start.getDate() + Number(window.startOffsetDays || 0));
  end.setDate(end.getDate() + Number(window.endOffsetDays || 0));
  return {
    startDate: start, endDate: end, raw: window.raw,
    startOffsetDays: window.startOffsetDays, endOffsetDays: window.endOffsetDays,
    ruleKey: ruleKey
  };
}





// =========================================================
// CALCULATION PROGRESS — real backend checkpoints via CacheService
// =========================================================
var CALC_PROGRESS_TTL_SECONDS_ = 21600; // 6 hours
function calculationTransferChunkCharsV48_() {
  return 2000000;
}

function calculationDirectJsonLimitV48_() {
  // Compact calculation rows are substantially smaller than the original
  // object response. Keep source uploads at 2M, but allow a measured 4M compact
  // result to return directly and avoid Drive staging for a typical 15k run.
  return 4000000;
}

function calculationTransferFolderNameV48_(kind, token) {
  var safe = String(token || '').replace(/[^A-Za-z0-9_-]/g, '');
  return '_CALC_' + String(kind || '').toUpperCase() + '_TRANSFER_V48_' + safe;
}

function calculationProjectFolderV48_(projectId) {
  var roots = DriveApp.getRootFolder().getFoldersByName(DRIVE_ROOT_FOLDER_NAME);
  var root = roots.hasNext() ? roots.next() : DriveApp.getRootFolder().createFolder(DRIVE_ROOT_FOLDER_NAME);
  var projects = root.getFoldersByName(String(projectId));
  return projects.hasNext() ? projects.next() : root.createFolder(String(projectId));
}

function findCalculationTransferFolderV48_(projectId, kind, token) {
  var folders = calculationProjectFolderV48_(projectId).getFoldersByName(calculationTransferFolderNameV48_(kind, token));
  return folders.hasNext() ? folders.next() : null;
}

function cleanupCalculationTransfersV48_(projectFolder) {
  var now = new Date().getTime(), maxAge = 24 * 60 * 60 * 1000;
  var folders = projectFolder.getFolders();
  while (folders.hasNext()) {
    var folder = folders.next(), name = String(folder.getName() || '');
    if (name.indexOf('_CALC_SOURCE_TRANSFER_V48_') !== 0 && name.indexOf('_CALC_RESULT_TRANSFER_V48_') !== 0) continue;
    try {
      var created = folder.getDateCreated();
      if (created && now - created.getTime() > maxAge) folder.setTrashed(true);
    } catch (e) { /* cleanup must not block calculation */ }
  }
}

function splitCalculationTransferTextV48_(text) {
  text = String(text || '');
  var chunks = [], start = 0, limit = calculationTransferChunkCharsV48_();
  while (start < text.length) {
    var end = Math.min(start + limit, text.length);
    // Do not encode half of a UTF-16 surrogate pair in a separate Drive file.
    if (end < text.length && end > start && /[\uD800-\uDBFF]/.test(text.charAt(end - 1))) end--;
    chunks.push(text.substring(start, end));
    start = end;
  }
  return chunks.length ? chunks : [''];
}

// Large calculation responses repeat the same record keys thousands of times.
// Transport them once as headers plus value arrays, then restore the objects in
// the browser. This changes only the wire format, not the calculation result.
function compactCalculationResponseV49_(response) {
  var records = response && Array.isArray(response.records) ? response.records : null;
  if (!records || !records.length) return response;

  var headers = [], seen = {};
  records.forEach(function (record) {
    Object.keys(record || {}).forEach(function (key) {
      if (seen[key]) return;
      seen[key] = true;
      headers.push(key);
    });
  });

  var compact = {};
  Object.keys(response).forEach(function (key) {
    if (key !== 'records') compact[key] = response[key];
  });
  compact.recordTransport = 'COMPACT_ROWS_V49';
  compact.recordHeaders = headers;
  compact.recordRows = records.map(function (record) {
    return headers.map(function (key) {
      return Object.prototype.hasOwnProperty.call(record, key)
        ? record[key]
        : '~NPLUS_MISSING_V49~';
    });
  });
  // Repetitive string columns (status, product, area, rule labels, etc.) are
  // dictionary encoded per column. Numeric calculation values remain direct.
  // Only use a dictionary when at least half the rows reuse an existing value.
  var dictionaries = [];
  headers.forEach(function (header, columnIndex) {
    var values = [], indexByValue = Object.create(null), allStrings = true;
    compact.recordRows.forEach(function (row) {
      var value = row[columnIndex];
      if (typeof value !== 'string') { allStrings = false; return; }
      if (indexByValue[value] === undefined) {
        indexByValue[value] = values.length;
        values.push(value);
      }
    });
    if (!allStrings || values.length > Math.floor(compact.recordRows.length / 2)) {
      dictionaries[columnIndex] = null;
      return;
    }
    dictionaries[columnIndex] = values;
    compact.recordRows.forEach(function (row) { row[columnIndex] = indexByValue[row[columnIndex]]; });
  });
  if (dictionaries.some(function (dictionary) { return !!dictionary; })) {
    compact.recordDictionaries = dictionaries;
  }
  return compact;
}

function resetCalculationResultTransferV48_(projectId) {
  if (!projectId) return;
  try {
    var props = PropertiesService.getScriptProperties();
    var key = 'CALC_RESULT_TRANSFER_V48_' + calculationProgressKey_(projectId);
    var raw = props.getProperty(key), current = raw ? JSON.parse(raw) : null;
    if (current && current.token) {
      var folder = findCalculationTransferFolderV48_(projectId, 'RESULT', current.token);
      if (folder) folder.setTrashed(true);
    }
    props.deleteProperty(key);
  } catch (e) { /* stale transfer cleanup handles it later */ }
}

function normalizeCalculationSourceEncodingV51_(encoding) {
  var value = String(encoding || 'RAW_JSON_V48').toUpperCase();
  return value === 'GZIP_BASE64_V51' ? value : 'RAW_JSON_V48';
}

function decodeCalculationSourceTextV51_(text, encoding) {
  if (normalizeCalculationSourceEncodingV51_(encoding) !== 'GZIP_BASE64_V51') return String(text || '');
  var compressedBytes = Utilities.base64Decode(String(text || ''));
  return Utilities.ungzip(Utilities.newBlob(compressedBytes, 'application/gzip'))
    .getDataAsString('UTF-8');
}

function beginCalculationSourceTransferV48(projectId, totalChunks, encoding) {
  try {
    if (!projectId) return { success:false, message:'Project ID wajib diisi.' };
    totalChunks = Number(totalChunks) || 0;
    if (totalChunks <= 0 || totalChunks > 1000) return { success:false, message:'Jumlah chunk source Calculate tidak valid.' };
    var ss = getDb_();
    if (!findProjectRow_(ss, projectId)) return { success:false, message:'Project tidak ditemukan.' };
    var projectFolder = calculationProjectFolderV48_(projectId);
    cleanupCalculationTransfersV48_(projectFolder);
    var token = Utilities.getUuid().replace(/-/g, '');
    var folder = projectFolder.createFolder(calculationTransferFolderNameV48_('SOURCE', token));
    folder.createFile(Utilities.newBlob(JSON.stringify({
      version:'CALC_SOURCE_TRANSFER_V48', projectId:String(projectId), totalChunks:totalChunks,
      encoding:normalizeCalculationSourceEncodingV51_(encoding), createdAt:nowIso_()
    }), 'application/json', '_MANIFEST.json'));
    return { success:true, token:token, totalChunks:totalChunks, chunkChars:calculationTransferChunkCharsV48_() };
  } catch (err) { return friendlyError_('beginCalculationSourceTransferV48', err); }
}

function uploadCalculationSourceChunkV48(projectId, token, index, chunkText) {
  try {
    index = Number(index);
    if (!isFinite(index) || Math.floor(index) !== index || index < 0) return { success:false, message:'Index chunk source tidak valid.' };
    chunkText = String(chunkText == null ? '' : chunkText);
    if (chunkText.length > calculationTransferChunkCharsV48_()) return { success:false, message:'Chunk source melebihi batas transport.' };
    var folder = findCalculationTransferFolderV48_(projectId, 'SOURCE', token);
    if (!folder) return { success:false, message:'Sesi transfer source Calculate tidak ditemukan atau sudah kedaluwarsa.' };
    var name = 'SRC_' + ('00000' + index).slice(-5) + '.txt';
    var old = folder.getFilesByName(name);
    while (old.hasNext()) old.next().setTrashed(true);
    folder.createFile(Utilities.newBlob(chunkText, 'text/plain', name));
    return { success:true, index:index, chars:chunkText.length };
  } catch (err) { return friendlyError_('uploadCalculationSourceChunkV48', err); }
}

function readCalculationSourceTransferV48_(projectId, token) {
  var folder = findCalculationTransferFolderV48_(projectId, 'SOURCE', token);
  if (!folder) throw new Error('Sesi transfer source Calculate tidak ditemukan atau sudah kedaluwarsa.');
  var manifestFiles = folder.getFilesByName('_MANIFEST.json');
  if (!manifestFiles.hasNext()) throw new Error('Manifest transfer source Calculate tidak ditemukan.');
  var manifest = JSON.parse(manifestFiles.next().getBlob().getDataAsString('UTF-8'));
  var chunks = [];
  for (var i = 0; i < Number(manifest.totalChunks || 0); i++) {
    var name = 'SRC_' + ('00000' + i).slice(-5) + '.txt';
    var files = folder.getFilesByName(name);
    if (!files.hasNext()) throw new Error('Transfer source Calculate belum lengkap pada chunk ' + (i + 1) + '/' + manifest.totalChunks + '.');
    chunks.push(files.next().getBlob().getDataAsString('UTF-8'));
  }
  var sourceText = decodeCalculationSourceTextV51_(chunks.join(''), manifest.encoding);
  return { folder:folder, payload:JSON.parse(sourceText) };
}

function runProjectCalculationCompressedV51(projectId, compressedBase64) {
  try {
    if (!projectId) return { success:false, message:'Project ID wajib diisi.' };
    compressedBase64 = String(compressedBase64 || '');
    if (!compressedBase64 || compressedBase64.length > calculationTransferChunkCharsV48_()) {
      return { success:false, message:'Data kalkulasi tidak dapat dibaca.' };
    }
    var payload = JSON.parse(decodeCalculationSourceTextV51_(compressedBase64, 'GZIP_BASE64_V51'));
    payload.projectId = String(projectId);
    return runProjectCalculation(payload);
  } catch (err) {
    return friendlyError_('runProjectCalculationCompressedV51', err);
  }
}

function runProjectCalculationFromTransferV48(projectId, token) {
  var transfer = null;
  try {
    transfer = readCalculationSourceTransferV48_(projectId, token);
    transfer.payload.projectId = String(projectId);
    return runProjectCalculation(transfer.payload);
  } catch (err) {
    return friendlyError_('runProjectCalculationFromTransferV48', err);
  } finally {
    if (transfer && transfer.folder) {
      try { transfer.folder.setTrashed(true); } catch (e) { /* stale transfer cleanup handles it later */ }
    }
  }
}

function encodeCalculationResultGzipV53_(json) {
  var blob = Utilities.gzip(Utilities.newBlob(String(json || ''), 'application/json'));
  return Utilities.base64Encode(blob.getBytes());
}

function stageCalculationResultV48_(projectId, response, allowCompressedResult) {
  var originalJson = JSON.stringify(response);
  if (!projectId || originalJson.length <= calculationDirectJsonLimitV48_()) return response;

  // Normalize through JSON first so the compact form matches the exact payload
  // the direct google.script.run response would have delivered.
  var transportResponse = compactCalculationResponseV49_(JSON.parse(originalJson));
  var json = JSON.stringify(transportResponse);
  if (json.length <= calculationDirectJsonLimitV48_()) return transportResponse;

  var resultEncoding = 'RAW_JSON_V48';
  if (allowCompressedResult) {
    var compressedResult = encodeCalculationResultGzipV53_(json);
    if (compressedResult.length <= calculationDirectJsonLimitV48_()) {
      return {
        success:true, resultTransport:'GZIP_BASE64_V53', data:compressedResult,
        totalChars:json.length, compressedChars:compressedResult.length,
        recordCount:response && response.records ? response.records.length : 0
      };
    }
    json = compressedResult;
    resultEncoding = 'GZIP_BASE64_V53';
  }

  var totalChunks = Math.ceil(json.length / calculationTransferChunkCharsV48_());
  var projectFolder = calculationProjectFolderV48_(projectId);
  cleanupCalculationTransfersV48_(projectFolder);
  var token = Utilities.getUuid().replace(/-/g, '');
  var folder = projectFolder.createFolder(calculationTransferFolderNameV48_('RESULT', token));
  if (resultEncoding === 'GZIP_BASE64_V53') {
    // Compressed results need only a few pieces. Store those pieces separately
    // so each browser request reads its own 2M file instead of rereading the
    // entire result blob for every chunk.
    splitCalculationTransferTextV48_(json).forEach(function (chunk, index) {
      folder.createFile(Utilities.newBlob(
        chunk, 'text/plain', 'OUT_' + ('00000' + index).slice(-5) + '.txt'
      ));
    });
  } else {
    // Compatibility path for browsers without result decompression support.
    folder.createFile(Utilities.newBlob(json, 'application/json', '_RESULT.json'));
  }
  folder.createFile(Utilities.newBlob(JSON.stringify({
    version:'CALC_RESULT_TRANSFER_V49', projectId:String(projectId), totalChunks:totalChunks,
    totalChars:json.length, resultEncoding:resultEncoding,
    recordCount:response && response.records ? response.records.length : 0, createdAt:nowIso_()
  }), 'application/json', '_MANIFEST.json'));
  try {
    PropertiesService.getScriptProperties().setProperty(
      'CALC_RESULT_TRANSFER_V48_' + calculationProgressKey_(projectId),
      JSON.stringify({ token:token, totalChunks:totalChunks, totalChars:json.length,
        resultEncoding:resultEncoding, recordCount:response && response.records ? response.records.length : 0 })
    );
  } catch (e) { /* returned manifest remains sufficient */ }
  return {
    success:true, resultTransport:'CHUNKED_V48', transferToken:token,
    totalChunks:totalChunks, totalChars:json.length, resultEncoding:resultEncoding,
    recordCount:response && response.records ? response.records.length : 0
  };
}

function getLatestCalculationResultTransferV48(projectId) {
  try {
    var key = 'CALC_RESULT_TRANSFER_V48_' + calculationProgressKey_(projectId);
    var raw = PropertiesService.getScriptProperties().getProperty(key);
    if (!raw) return { success:true, available:false };
    var manifest = JSON.parse(raw), folder = findCalculationTransferFolderV48_(projectId, 'RESULT', manifest.token);
    if (!folder) return { success:true, available:false };
    return {
      success:true, available:true, resultTransport:'CHUNKED_V48', transferToken:manifest.token,
      totalChunks:Number(manifest.totalChunks)||0, totalChars:Number(manifest.totalChars)||0,
      resultEncoding:manifest.resultEncoding || 'RAW_JSON_V48',
      recordCount:Number(manifest.recordCount)||0
    };
  } catch (err) { return friendlyError_('getLatestCalculationResultTransferV48', err); }
}

function getCalculationResultChunkV48(projectId, token, index) {
  try {
    index = Number(index);
    if (!isFinite(index) || Math.floor(index) !== index || index < 0) return { success:false, message:'Index chunk hasil tidak valid.' };
    var folder = findCalculationTransferFolderV48_(projectId, 'RESULT', token);
    if (!folder) return { success:false, message:'Hasil Calculate bertahap tidak ditemukan atau sudah kedaluwarsa.' };

    var resultFiles = folder.getFilesByName('_RESULT.json');
    if (resultFiles.hasNext()) {
      var text = resultFiles.next().getBlob().getDataAsString('UTF-8');
      var start = index * calculationTransferChunkCharsV48_();
      if (start >= text.length) return { success:false, message:'Chunk hasil Calculate ' + (index + 1) + ' tidak ditemukan.' };
      return {
        success:true,
        index:index,
        data:text.substring(start, Math.min(start + calculationTransferChunkCharsV48_(), text.length))
      };
    }

    // Compatibility with an unfinished transfer created by V48.
    var files = folder.getFilesByName('OUT_' + ('00000' + index).slice(-5) + '.txt');
    if (!files.hasNext()) return { success:false, message:'Chunk hasil Calculate ' + (index + 1) + ' tidak ditemukan.' };
    return { success:true, index:index, data:files.next().getBlob().getDataAsString('UTF-8') };
  } catch (err) { return friendlyError_('getCalculationResultChunkV48', err); }
}

function finishCalculationResultTransferV48(projectId, token) {
  try {
    var folder = findCalculationTransferFolderV48_(projectId, 'RESULT', token);
    if (folder) folder.setTrashed(true);
    try {
      var props = PropertiesService.getScriptProperties();
      var key = 'CALC_RESULT_TRANSFER_V48_' + calculationProgressKey_(projectId);
      var raw = props.getProperty(key), current = raw ? JSON.parse(raw) : null;
      if (current && String(current.token) === String(token)) props.deleteProperty(key);
    } catch (e) { /* stale pointer expires with folder cleanup */ }
    return { success:true };
  } catch (err) { return friendlyError_('finishCalculationResultTransferV48', err); }
}

function finishCalculationSourceTransferV48(projectId, token) {
  try {
    var folder = findCalculationTransferFolderV48_(projectId, 'SOURCE', token);
    if (folder) folder.setTrashed(true);
    return { success:true };
  } catch (err) { return friendlyError_('finishCalculationSourceTransferV48', err); }
}

function calculationProgressKey_(projectId) {
  var id = String(projectId || '').trim().replace(/[^A-Za-z0-9_.-]/g, '_');
  return id ? 'NPLUS_CALC_PROGRESS_' + id : '';
}

function setCalculationProgress_(projectId, patch) {
  var key = calculationProgressKey_(projectId);
  if (!key) return;
  var cache = CacheService.getScriptCache();
  var current = {};
  try {
    var raw = cache.get(key);
    if (raw) current = JSON.parse(raw) || {};
  } catch (e) { current = {}; }
  var next = {};
  Object.keys(current).forEach(function (k) { next[k] = current[k]; });
  Object.keys(patch || {}).forEach(function (k) { next[k] = patch[k]; });
  next.projectId = String(projectId || '');
  next.updatedAt = new Date().toISOString();
  if (next.percent !== undefined && next.percent !== null) {
    next.percent = Math.max(0, Math.min(100, Number(next.percent) || 0));
  }
  try {
    cache.put(key, JSON.stringify(next), CALC_PROGRESS_TTL_SECONDS_);
  } catch (e2) {
    // Progress reporting must never break the calculation itself.
  }
}

function getCalculationProgress(projectId) {
  var key = calculationProgressKey_(projectId);
  if (!key) return { success: false, message: 'Project ID tidak tersedia.', progress: null };
  try {
    var raw = CacheService.getScriptCache().get(key);
    return { success: true, progress: raw ? JSON.parse(raw) : null };
  } catch (e) {
    return { success: false, message: e.message || String(e), progress: null };
  }
}

function clearCalculationProgress(projectId) {
  var key = calculationProgressKey_(projectId);
  if (key) {
    try { CacheService.getScriptCache().remove(key); } catch (e) { /* ignore */ }
  }
  return { success: true };
}

// ACTIVE calculation entry point. Promo always comes from the web Project field.
function runProjectCalculation(payload) {
  var progressProjectId = String(payload && payload.projectId || '').trim();
  var calculationStartedMsV50_ = Date.now();
  var performanceV50_ = {};
  resetCalculationResultTransferV48_(progressProjectId);
  try {
    setCalculationProgress_(progressProjectId, { status:'RUNNING', stage:'INITIALIZING', stageIndex:3, percent:16, message:'Menyiapkan data kalkulasi...' });
    if (!payload || !payload.targetRows2D) throw new Error('Data TARGET belum tersedia.');
    if (!payload.rawFilesPayload || !payload.rawFilesPayload.length) throw new Error('Data RAW belum tersedia.');

    var ss = getDb_(true);
    var targetParsed = parseTargetV2_(payload.targetRows2D);
    performanceV50_.inputValidationMs = Date.now() - calculationStartedMsV50_;
    setCalculationProgress_(progressProjectId, { status:'RUNNING', stage:'MASTER_VALIDATION', stageIndex:3, percent:20, message:'Membaca setiap master satu kali dari N Plus Database...' });
    var masterStartedMsV50_ = Date.now();
    var masterContextV50_ = loadCalculationMasterContextV50_(ss, progressProjectId);
    performanceV50_.masterReadAndLookupMs = Date.now() - masterStartedMsV50_;

    var promo = normV2_(payload.jenisPromo || payload.promoType || '');
    var promoOptions = masterContextV50_.promoOptions;
    var promoInvalidAgainstMaster = promoOptions.length > 0 && promoOptions.indexOf(promo) === -1;
    if ((!promo || promoInvalidAgainstMaster || isWorkflowStageValueV2_(promo)) && progressProjectId) {
      var promoResolution = resolveProjectPromoTypeForRecalculation(progressProjectId, payload.targetRows2D || []);
      if (promoResolution && promoResolution.resolved) promo = normV2_(promoResolution.promoType || '');
    }
    if (!promo || (promoOptions.length > 0 && promoOptions.indexOf(promo) === -1)) {
      throw new Error('Jenis Promo project belum valid. Pilih Jenis Promo pada Data Preparation, simpan, lalu jalankan Calculation kembali. Project tidak perlu dibuat ulang.');
    }
    var projectStart = parsePromoStartV2_(payload.promoStartDate || payload.periodStart);
    var projectEnd = parsePromoStartV2_(payload.promoEndDate || payload.periodEnd);
    if (!projectStart) throw new Error('Tanggal awal promo Project tidak valid.');
    if (!projectEnd) throw new Error('Tanggal akhir promo Project tidak valid.');

    var coreResponse = calculateProjectCore({
      targetRows:payload.targetRows2D,
      targetParsed:targetParsed,
      rawSources:payload.rawFilesPayload,
      masterRuntime:masterContextV50_,
      project:{
        id:progressProjectId,
        promoType:promo,
        promoName:payload.promoName || '',
        periodStart:payload.promoStartDate || payload.periodStart,
        periodEnd:payload.promoEndDate || payload.periodEnd
      },
      clock:nowIso_,
      nowMs:function () { return Date.now(); }
    }, function (progress) {
      setCalculationProgress_(progressProjectId, progress);
    });

    var coreStats = coreResponse.stats || {};
    var calculationResponse = {
      success:coreResponse.success,
      records:coreResponse.records,
      warnings:coreResponse.warnings,
      duplicates:coreResponse.duplicates,
      allPartials:coreResponse.partials,
      allSummary:coreResponse.summary,
      branches:coreResponse.branches,
      branchStatsByGroup:coreResponse.branchStatsByGroup,
      validationResults:coreResponse.validation,
      meta:coreResponse.meta
    };
    calculationResponse.meta = calculationResponse.meta || {};
    calculationResponse.meta.performance = {
      inputValidationMs:performanceV50_.inputValidationMs,
      masterReadAndLookupMs:performanceV50_.masterReadAndLookupMs,
      rawIngestMs:coreStats.rawIngestMs,
      calculationAndRulesMs:coreStats.calculationAndRulesMs,
      serverBeforeResponseMs:Date.now() - calculationStartedMsV50_,
      masterFullSheetReads:masterContextV50_.fullSheetReads,
      spreadsheetWritesBeforeResponse:0,
      sourceSnapshotWritesBeforeResponse:0
    };

    setCalculationProgress_(progressProjectId, { status: 'RUNNING', stage: 'RESULT_PREPARATION', stageIndex: 9, percent: 98, message: 'Menyiapkan hasil Calculation untuk ditampilkan...', processed: calculationResponse.records.length, total: calculationResponse.records.length });
    var stagedResponse = stageCalculationResultV48_(progressProjectId, calculationResponse,
      payload.resultCompressionSupportedV53 === true);
    setCalculationProgress_(progressProjectId, { status: 'COMPLETED', stage: 'COMPLETED', stageIndex: 9, percent: 100, message: 'Calculation selesai. Hasil siap direview dan disimpan.', processed: calculationResponse.records.length, total: calculationResponse.records.length });
    return stagedResponse;
  } catch (err) {
    setCalculationProgress_(progressProjectId, { status:'FAILED', stage:'FAILED', percent:100, message:'Calculation gagal: ' + (err && err.message ? err.message : String(err)), error:err && err.message ? err.message : String(err) });
    return friendlyError_('runProjectCalculationV2', err);
  }
}

function rowObjByRecordHeaderV2_(sh) {
  var map = headerIndexMap_(sh);
  var rows = [];
  if (sh.getLastRow() <= 1) return { map: map, rows: rows };
  var values = sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues();
  values.forEach(function (r, i) { rows.push({ rowNum: i + 2, values: r, id: String(r[map['RecordID']] || '') }); });
  return { map: map, rows: rows };
}

function getProjectRecordsV2_(ss, projectId) {
  var simpleSheetV70_ = simpleV70ProjectSheet_(ss, projectId);
  if (simpleSheetV70_ && isProjectSimpleV70_(simpleSheetV70_)) {
    var simpleDataV70_ = readProjectSimpleV70_(simpleSheetV70_, projectId);
    try { recalcClassificationV2_(ss, projectId, simpleDataV70_.rows || []); } catch (simpleClassErrV70_) {
      Logger.log('Simple V70 classification recovery: ' + simpleClassErrV70_.message);
    }
    return simpleDataV70_;
  }
  if (hasProjectLiteV64_(projectId)) {
    return readProjectLiteSnapshotV64_(projectId);
  }
  var liteSheetV60_ = ss.getSheetByName(String(projectId || ''));
  if (liteSheetV60_ && isProjectLiteV60_(liteSheetV60_)) {
    return readProjectLiteSnapshotV60_(liteSheetV60_, projectId);
  }
  var sh = ensureRecordSchema_(ss, projectId);
  var info = rowObjByRecordHeaderV2_(sh), out = [];
  info.rows.forEach(function (x) { if (x.id) out.push(recordRowToObject_(info.map, x.values)); });
  enrichMinimalRecordsFromCalculationMetaV50_(ss, projectId, out);
  return { sheet: sh, map: info.map, rows: out };
}

function recalcClassificationV2_(ss, projectId, records) {
  var rows = readMasterSourceRowsV2_(ss, 'REKAP_TOKO') || [];
  var cmap = parseRekapTokoV2_(rows);
  var nameIndex = buildRekapTokoNameIndexV14_(cmap);
  var branchMap = getActiveBranchMapV2_(ss);
  var missing = 0;
  (records || []).forEach(function (r) {
    var rawBranch = normV2_(r.branch), mappedBranch = branchMap[rawBranch] || rawBranch;
    var entry = cmap[rawBranch + '||' + normV2_(r.kdStore)] || cmap[mappedBranch + '||' + normV2_(r.kdStore)];
    if (!entry) {
      r.distributionType = DISTRIBUTION_UNCLASSIFIED;
      var diagMissing = diagnoseStoreClassificationV14_(r, cmap, nameIndex, branchMap);
      r.classificationSource = 'REKAP TOKO: ' + diagMissing.code;
      missing++;
      return;
    }
    var area = normV2_(entry.statusAreaToko);
    if (area.indexOf('TITIP') >= 0) r.distributionType = DISTRIBUTION_TITIP;
    else if (area.indexOf('NASIONAL') >= 0) r.distributionType = DISTRIBUTION_NASIONAL;
    else { r.distributionType = DISTRIBUTION_UNCLASSIFIED; missing++; }
    if (r.distributionType === DISTRIBUTION_UNCLASSIFIED) {
      var diagArea = diagnoseStoreClassificationV14_(r, cmap, nameIndex, branchMap);
      r.classificationSource = 'REKAP TOKO: ' + diagArea.code;
    } else {
      r.classificationSource = 'REKAP TOKO';
    }
  });
  return { records: records, missing: missing };
}

function recomputeProjectSummary_(ss, projectId, operationContext) {
  try {
    var simpleSheet = simpleV70ProjectSheet_(ss, projectId);
    if (simpleSheet && isProjectSimpleV70_(simpleSheet)) {
      return projectSummaryFromStoredRowV64_(ss, projectId, operationContext);
    }
    if (hasProjectLiteV64_(projectId)) {
      return projectSummaryFromStoredRowV64_(ss, projectId, operationContext);
    }
    var liteSheetV60_ = ss.getSheetByName(String(projectId || ''));
    if (liteSheetV60_ && isProjectLiteV60_(liteSheetV60_)) {
      return recomputeProjectSummaryLiteV60_(ss, projectId, liteSheetV60_, operationContext);
    }
    var found = operationContext && operationContext.found !== undefined ? operationContext.found : findProjectRow_(ss, projectId);
    var sh = operationContext && operationContext.recordSheet ? operationContext.recordSheet : ensureRecordSchema_(ss, projectId);
    var info = operationContext && operationContext.recordInfo ? operationContext.recordInfo : rowObjByRecordHeaderV2_(sh), rows = info.rows;
    var summary = {totalRecords:0,totalStore:0,totalPLU:0,totalBranch:0,normal:0,needReview:0,adjusted:0,finalized:0,reviewProgress:0,nPlusCalculated:0,nPlusFinal:0,nPlusChange:0,nationalRecords:0,titipRecords:0,unclassifiedRecords:0,finalizationProgress:0,targetOgmReady:true,targetOgmInvalidCount:0,rawComplete:true,calculationComplete:false,allReady:false,classificationComplete:true,validationBlockingCount:0,unresolvedAnomalyCount:0,adjustmentCount:0,resumeGeneratedAt:found&&found.data?found.data.resumeGeneratedAt||'':'',exportGeneratedAt:found&&found.data?found.data.exportGeneratedAt||'':''};
    if (!rows.length) { summary.derivedStatus='DRAFT'; return summary; }
    var stores={},plus={},branches={},calculationMetaV50_=readCalculationMetaV50_(ss,projectId).byBranchPlu;
    rows.forEach(function(x){
      var r=recordRowToObject_(info.map,x.values); summary.totalRecords++;
      var compactMetaV50_=calculationMetaV50_[normV2_(r.branch)+'||'+String(r.plu||'')] || null;
      if(r.branch)branches[r.branch]=true;
      if(r.branch||r.kdStore)stores[normV2_(r.branch)+'|'+normV2_(r.kdStore)]=true;
      if(r.plu)plus[r.plu]=true;
      var status=normV2_(r.status).replace(/_/g,' '), review=normV2_(r.reviewStatus).replace(/_/g,' ');
      var resolved=review==='RESOLVED'||review==='CONFIRMED'||status==='FINALIZED';
      if(status==='NORMAL')summary.normal++; else if(status==='ADJUSTED')summary.adjusted++; else if(status==='FINALIZED')summary.finalized++;
      var anomalyStatus=status==='NEED REVIEW'||status==='WARNING'||status==='EXCEPTION'||status==='CONFIRMATION REQUIRED';
      var requiresReview=review==='PENDING'||anomalyStatus;
      if(requiresReview&&!resolved){summary.needReview++;summary.unresolvedAnomalyCount++;}
      var nCalc=Number(r.nPlusCalculated)||0,nFinal=Number(r.nPlusFinal)||0;
      summary.nPlusCalculated+=nCalc;summary.nPlusFinal+=nFinal;summary.nPlusChange+=nFinal-nCalc;
      if(r.adjustment!==''&&Number(r.adjustment)!==0)summary.adjustmentCount++;
      var dist=normV2_(r.distributionType);
      if(dist===DISTRIBUTION_NASIONAL)summary.nationalRecords++; else if(dist===DISTRIBUTION_TITIP)summary.titipRecords++; else {summary.unclassifiedRecords++;summary.classificationComplete=false;summary.validationBlockingCount++;}
      var targetOgmForSummaryV50_=r.targetOgm;
      if((targetOgmForSummaryV50_===''||targetOgmForSummaryV50_===null||targetOgmForSummaryV50_===undefined)&&compactMetaV50_)targetOgmForSummaryV50_=compactMetaV50_.targetOgm;
      if(targetOgmForSummaryV50_===''||targetOgmForSummaryV50_===null||targetOgmForSummaryV50_===undefined){summary.targetOgmReady=false;}
      else if(!Number.isFinite(Number(targetOgmForSummaryV50_))){summary.targetOgmReady=false;summary.targetOgmInvalidCount++;summary.validationBlockingCount++;}
      if(r.branch===''||r.kdStore===''||r.plu===''){summary.rawComplete=false;summary.validationBlockingCount++;}
      var rawTq=r.sourceTargetQty===undefined||r.sourceTargetQty===''?r.targetQtyToko:r.sourceTargetQty;
      if((rawTq===undefined||rawTq===null||rawTq==='')&&compactMetaV50_)rawTq=compactMetaV50_.targetQty;
      var tqText=rawTq==null?'':String(rawTq).trim();
      if(tqText===''||(tqText!=='-'&&!Number.isFinite(Number(tqText.replace(/,/g,''))))){summary.rawComplete=false;summary.validationBlockingCount++;}
      var rawAsq=r.sourceAsq===undefined?r.asq:r.sourceAsq, asqText=rawAsq==null?'':String(rawAsq).trim();
      if(asqText!==''&&asqText!=='-'&&!Number.isFinite(Number(asqText.replace(/,/g,'')))){summary.rawComplete=false;summary.validationBlockingCount++;}
      if(Number.isFinite(Number(r.nPlusFinal))&&Number(r.nPlusFinal)<0)summary.validationBlockingCount++;
      var flags=[];try{flags=r.staticFlagsJson?JSON.parse(r.staticFlagsJson):[];}catch(e){flags=[];summary.validationBlockingCount++;}
      if((flags||[]).some(function(f){return ['C2_MISSING','RULE_UNKNOWN','RULE_CONFLICT'].indexOf(f.code)>=0;}))summary.validationBlockingCount++;
      if (String(r.productMasterFound || '').toUpperCase() !== 'YES') summary.validationBlockingCount++;
      var periodMissing=!r.calculationWindowPromo || !r.calculationWindowStart || !r.calculationWindowEnd;
      if(periodMissing)summary.validationBlockingCount++;
    });
    summary.totalStore=Object.keys(stores).length;summary.totalPLU=Object.keys(plus).length;summary.totalBranch=Object.keys(branches).length;
    summary.reviewProgress=summary.totalRecords?Math.round(((summary.totalRecords-summary.needReview)/summary.totalRecords)*1000)/10:0;
    summary.calculationComplete=summary.totalRecords>0&&rows.every(function(x){var v=x.values[info.map['NPlusCalculated']];return v!==''&&v!==null&&Number.isFinite(Number(v));});
    var fp=found,sndStatus=fp&&fp.data?String(fp.data.sndStatus||''):'',consolidationStatus=fp&&fp.data?String(fp.data.consolidationStatus||''):'',resumeStatus=fp&&fp.data?String(fp.data.resumeStatus||''):'';
    var sndSnapshot=operationContext&&operationContext.sndSnapshot?operationContext.sndSnapshot:readSndFeedbackSnapshot_(ss.getSheetByName(SHEET_SND_FEEDBACK));
    var sndRollup=operationContext&&operationContext.sndRollup?operationContext.sndRollup:computeSndRollup_(ss,projectId,sndSnapshot),sndDone=sndStatus==='PROCESSED'||sndStatus==='NOT_REQUIRED';
    summary.allReady=summary.calculationComplete&&consolidationStatus==='COMPLETED';
    summary.finalizationProgress=[summary.targetOgmInvalidCount===0,summary.rawComplete,summary.calculationComplete,summary.allReady,summary.classificationComplete,summary.unresolvedAnomalyCount===0,sndDone&&sndRollup.unmatched===0&&sndRollup.duplicate===0&&sndRollup.conflict===0,resumeStatus==='READY'].filter(Boolean).length*100/8;
    summary.derivedStatus=deriveProjectStageV2_(fp?fp.data:{},summary);
    return summary;
  }catch(err){Logger.log('recomputeProjectSummaryV2 :: '+err.message);return{totalRecords:0,derivedStatus:'DRAFT'};}
}

function deriveProjectStageV2_(projectRow, summary) {
  if (!summary || !summary.totalRecords) return 'DRAFT';
  if (String(projectRow.finalStatus || '') === 'EXPORTED') return 'EXPORTED';
  if (String(projectRow.finalStatus || '') === 'LOCKED') return 'FINALIZED';
  if (String(projectRow.resumeStatus || '') === 'READY' && summary.targetOgmInvalidCount === 0 && summary.classificationComplete && summary.unresolvedAnomalyCount === 0) return 'READY_TO_FINALIZE';
  if (String(projectRow.resumeStatus || '') === 'READY') return 'RESUME_READY';
  if (String(projectRow.sndStatus || '') === 'PROCESSED' || String(projectRow.sndStatus || '') === 'NOT_REQUIRED') return 'SND_PROCESSED';
  if (summary.adjustmentCount > 0) return 'PARTIALLY_ADJUSTED';
  if (summary.classificationComplete && summary.allReady) return 'IN_REVIEW';
  if (summary.allReady) return 'ALL_READY';
  if (summary.calculationComplete) return 'CALCULATED';
  return 'INPUT_READY';
}

function updateProjectRowV2_(ss, projectId, patch, user, knownProject) {
  // Reuse only a lookup from the caller's current lock, never a cross-request cache.
  var found = knownProject === undefined ? findProjectRow_(ss, projectId) : knownProject;
  if (!found) return null;
  var merged = Object.assign({}, found.data, patch || {});
  merged.projectStage = merged.projectStage || merged.status || 'DRAFT';
  merged.status = merged.status || merged.projectStage;
  merged.formulaVersion = merged.formulaVersion || FORMULA_VERSION_V2;
  merged.ruleVersion = merged.ruleVersion || RULE_VERSION_V2;
  merged.lastUpdated = nowIso_();
  merged.lastUpdatedBy = user || merged.lastUpdatedBy;

  // IMPORTANT: write according to the physical header order in PROJECTS.
  // Older deployments appended PromoType at a different position; positional
  // writes could therefore store CALCULATED in PromoType and break historical
  // recalculation. Preserve unknown columns and update known fields by header.
  var existingValues = found.sheet.getRange(found.rowNum, 1, 1, found.sheet.getLastColumn()).getValues()[0];
  var row = buildProjectRowForActualHeadersV2_(found.sheet, merged, existingValues);
  found.sheet.getRange(found.rowNum, 1, 1, row.length).setValues([row]);
  return merged;
}

function updateProjectRow_(ss, projectId, patch, user) {
  return updateProjectRowV2_(ss, projectId, patch, user);
}

function buildRecordAuditV2_(ss, projectId, oldObj, newObj, user) {
  if (!oldObj || !newObj) return;
  var pairs = [
    ['NPlusFinal', oldObj.nPlusFinal, newObj.nPlusFinal],
    ['NPlusAdjusted', oldObj.nPlusAdjusted, newObj.nPlusAdjusted],
    ['NPlusAfterReview', oldObj.nPlusAfterReview, newObj.nPlusAfterReview],
    ['NPlusAfterSND', oldObj.nPlusAfterSND, newObj.nPlusAfterSND],
    ['DistributionType', oldObj.distributionType, newObj.distributionType],
    ['Status', oldObj.status, newObj.status],
    ['ReviewStatus', oldObj.reviewStatus, newObj.reviewStatus],
    ['SndAction', oldObj.sndAction, newObj.sndAction]
  ];
  pairs.forEach(function (p) {
    if (String(p[1] == null ? '' : p[1]) === String(p[2] == null ? '' : p[2])) return;
    var field = p[0];
    writeAuditRow_(ss, {
      projectId: projectId, recordId: newObj.recordId, user: user, field: field,
      oldValue: p[1] == null ? '' : p[1], newValue: p[2] == null ? '' : p[2],
      delta: ['NPlusFinal','NPlusAdjusted','NPlusAfterReview','NPlusAfterSND'].indexOf(field) >= 0 ? (Number(p[2]) || 0) - (Number(p[1]) || 0) : '',
      action: field === 'Status' || field === 'ReviewStatus' ? 'STATUS_CHANGE' : 'FIELD_CHANGE',
      reason: 'Backend snapshot diff.', formulaVersion: newObj.formulaVersion || FORMULA_VERSION_V2, ruleVersion: newObj.ruleVersion || RULE_VERSION_V2,
      previousStatus: field === 'Status' || field === 'ReviewStatus' ? p[1] : oldObj.status,
      newStatus: field === 'Status' || field === 'ReviewStatus' ? p[2] : newObj.status
    });
  });
}

function saveProjectSnapshot(projectId, records, auditEntries, userName) {
  try {
    if (!projectId || !Array.isArray(records) || !records.length) return { success: false, message: 'Project atau records tidak lengkap.' };
    return withLock_(function () {
      var ss = getDb_(), foundProject = findProjectRow_(ss, projectId);
      if (!foundProject) return { success: false, message: 'Project tidak ditemukan.' };
      if (String(foundProject.data.finalStatus || '') === 'LOCKED' || String(foundProject.data.projectStage || '') === 'FINALIZED' || String(foundProject.data.projectStage || '') === 'EXPORTED') {
        return { success: false, message: 'Project sudah FINALIZED/EXPORTED. Snapshot dan adjustment dikunci.' };
      }
      var sh = ensureRecordSchema_(ss, projectId), user = getCurrentUser_(userName), now = nowIso_();
      var before = rowObjByRecordHeaderV2_(sh);
      var oldById = {};
      before.rows.forEach(function (x) { if (x.id) oldById[x.id] = recordRowToObject_(before.map, x.values); });
      var clean = records.map(function (r) {
        var c = Object.assign({}, r);
        c.updatedAt = now; c.updatedBy = user; c.formulaVersion = c.formulaVersion || FORMULA_VERSION_V2; c.ruleVersion = c.ruleVersion || RULE_VERSION_V2;
        if (c.nPlusAdjusted === undefined || c.nPlusAdjusted === '') c.nPlusAdjusted = c.nPlusAfterReview === '' || c.nPlusAfterReview === undefined ? c.nPlusCalculated : c.nPlusAfterReview;
        if (c.originalNPlusFinal === undefined || c.originalNPlusFinal === '') c.originalNPlusFinal = c.nPlusCalculated;
        return c;
      });
      var arrays = clean.map(recordObjectToRowArray_);
      sh.getRange(2, 1, arrays.length, RECORD_HEADERS.length).setValues(arrays);
      var oldCount = Math.max(0, sh.getLastRow() - 1);
      if (oldCount > arrays.length) sh.getRange(2 + arrays.length, 1, oldCount - arrays.length, RECORD_HEADERS.length).clearContent();
      SpreadsheetApp.flush();

      // WORKBOOK FLOW V4: create/update one calculation output tab per branch.
      // The project record sheet remains the normalized source of truth.
      writeBranchCalculationSheetsV4_(ss, projectId, clean);

      // Infer field/status changes even if older UI audit objects omit status fields.
      clean.forEach(function (r) { if (oldById[r.recordId]) buildRecordAuditV2_(ss, projectId, oldById[r.recordId], r, user); });
      (auditEntries || []).forEach(function (a) {
        if (!a) return;
        if (!a.previousStatus || !a.newStatus) {
          var nr = clean.filter(function (x) { return String(x.recordId) === String(a.recordId); })[0];
          var or = oldById[a.recordId];
          if (nr && or && String(nr.status) !== String(or.status)) { a.previousStatus = or.status; a.newStatus = nr.status; }
        }
        a.formulaVersion = a.formulaVersion || FORMULA_VERSION_V2; a.ruleVersion = a.ruleVersion || RULE_VERSION_V2; a.user = user; a.projectId = projectId;
        writeAuditRow_(ss, a);
      });
      var summary = recomputeProjectSummary_(ss, projectId);
      var fpForOutputs = findProjectRow_(ss, projectId);
      if (fpForOutputs && fpForOutputs.data && fpForOutputs.data.consolidationStatus === 'COMPLETED') writeConsolidationOutputsV2_(ss, projectId);
      var patch = Object.assign({}, summary, { status: summary.derivedStatus, projectStage: summary.derivedStatus, formulaVersion: FORMULA_VERSION_V2, ruleVersion: RULE_VERSION_V2 });
      var updated = updateProjectRowV2_(ss, projectId, patch, user);
      return { success: true, count: clean.length, lastUpdated: now, project: jsonSafeForClient_(updated) };
    });
  } catch (err) { return friendlyError_('saveProjectSnapshotV2', err); }
}

function saveProjectRecord(projectId, record, auditEntry, userName) {
  // Keep the old endpoint compatible, but infer missing status-transition fields.
  try {
    if (!projectId || !record || !record.recordId) return { success: false, message: 'Data record tidak lengkap.' };
    return withLock_(function () {
      var ss = getDb_(), sh = ensureRecordSchema_(ss, projectId), user = getCurrentUser_(userName);
      var info = rowObjByRecordHeaderV2_(sh), old = null;
      info.rows.forEach(function (x) { if (x.id === String(record.recordId)) old = recordRowToObject_(info.map, x.values); });
      var c = Object.assign({}, record, { updatedAt: nowIso_(), updatedBy: user, formulaVersion: record.formulaVersion || FORMULA_VERSION_V2, ruleVersion: record.ruleVersion || RULE_VERSION_V2 });
      if (c.nPlusAdjusted === undefined || c.nPlusAdjusted === '') c.nPlusAdjusted = c.nPlusAfterReview === '' || c.nPlusAfterReview === undefined ? c.nPlusFinal : c.nPlusAfterReview;
      upsertRecordRow_(sh, c);
      if (old) buildRecordAuditV2_(ss, projectId, old, c, user);
      if (auditEntry) {
        var a = Object.assign({}, auditEntry);
        a.previousStatus = a.previousStatus || (old ? old.status : '');
        a.newStatus = a.newStatus || c.status || '';
        a.formulaVersion = a.formulaVersion || FORMULA_VERSION_V2; a.ruleVersion = a.ruleVersion || RULE_VERSION_V2;
        a.projectId = projectId; a.user = user; writeAuditRow_(ss, a);
      }
      var summary = recomputeProjectSummary_(ss, projectId);
      var updated = updateProjectRowV2_(ss, projectId, Object.assign({}, summary, { status: summary.derivedStatus, projectStage: summary.derivedStatus }), user);
      return { success: true, updatedAt: c.updatedAt, summary: jsonSafeForClient_(summary), project: jsonSafeForClient_(updated) };
    });
  } catch (err) { return friendlyError_('saveProjectRecordV2', err); }
}

function consolidateProject(projectId, userName) {
  try {
    if (!projectId) return { success: false, message: 'Project ID wajib diisi.' };

    // Read/validate first without holding the global lock. The expensive matrix
    // generation writes dedicated ALL/NAS/TITIP sheets and must not block Save,
    // source-file archive, or another short metadata operation.
    var ss = getDb_();
    var guard = assertWorkflowV2_(ss, projectId, 'CONSOLIDATE');
    if (!guard.ok) return { success: false, message: guard.message };

    var data = getProjectRecordsV2_(ss, projectId);
    if (!data.rows.length) return { success: false, message: 'Calculation belum tersedia.' };

    var national = 0, titip = 0, unclassified = 0;
    data.rows.forEach(function (r) {
      var d = normV2_(r.distributionType);
      if (d === DISTRIBUTION_NASIONAL) national++;
      else if (d === DISTRIBUTION_TITIP) titip++;
      else unclassified++;
    });

    // Heavy workbook output is deliberately outside ScriptLock.
    // Save sync only writes CALC_* sheets, so these outputs do not overlap it.
    var outputResult = writeConsolidationOutputsV2_(ss, projectId);
    SpreadsheetApp.flush();

    // Serialize only the small audit + PROJECTS metadata commit.
    var committed = withLock_(function () {
      var db = getDb_();
      var recheck = assertWorkflowV2_(db, projectId, 'CONSOLIDATE');
      if (!recheck.ok) return { success: false, message: recheck.message };

      var user = getCurrentUser_(userName);
      writeAuditRow_(db, {
        projectId: projectId, recordId: '', user: user, field: 'DistributionType',
        oldValue: '', newValue: 'SNAPSHOT_REKAP_TOKO', action: 'CONSOLIDATION',
        reason: 'Consolidation memakai snapshot klasifikasi REKAP TOKO dari Calculation.'
      });

      var summary = recomputeProjectSummary_(db, projectId);
      var status = unclassified ? summary.derivedStatus : 'CLASSIFIED';
      var updated = updateProjectRowV2_(db, projectId, Object.assign({}, summary, {
        consolidationStatus: 'COMPLETED',
        projectStage: status,
        status: status,
        allReady: unclassified === 0
      }), user);

      return { success: true, project: jsonSafeForClient_(updated) };
    });

    if (!committed || !committed.success) {
      return committed || { success:false, message:'Status Consolidation gagal disimpan.' };
    }

    return {
      success:true,
      all:data.rows.length,
      national:national,
      titip:titip,
      unclassified:unclassified,
      sheets:outputResult && outputResult.sheets ? outputResult.sheets : null,
      project:committed.project
    };
  } catch (err) {
    return friendlyError_('consolidateProjectV4', err);
  }
}



function markResumeReviewed(projectId, userName) {
  try {
    return withLock_(function () {
      var ss = getDb_(), user = getCurrentUser_(userName);
      var guard=assertWorkflowV2_(ss,projectId,'RESUME');
      if(!guard.ok)return{success:false,message:guard.message};
      var generated = writeResumeBranchSheetV2_(ss, projectId, user);
      writeAuditRow_(ss, { projectId: projectId, recordId: '', user: user, field: 'ResumeStatus', oldValue: '', newValue: 'READY', action: 'RESUME', reason: 'Resume Branch Final generated from post-SND N+ Final.' });
      var summary = recomputeProjectSummary_(ss, projectId);
      var updated = updateProjectRowV2_(ss, projectId, Object.assign({}, summary, { resumeStatus: 'READY', resumeGeneratedAt: generated.generatedAt, projectStage: 'READY_TO_FINALIZE', status: 'READY_TO_FINALIZE' }), user);
      return { success: true, generated: generated, project: jsonSafeForClient_(updated) };
    });
  } catch (err) { return friendlyError_('markResumeReviewedV2', err); }
}

function buildFinalizationContextV46_(ss, projectId) {
  var found = findProjectRow_(ss, projectId);
  if (!found) return { found:null, recordSheet:null, recordInfo:{map:{},rows:[]}, records:[], sndSnapshot:null, sndRollup:null };
  var recordSheet = ensureRecordSchema_(ss, projectId);
  var recordInfo = rowObjByRecordHeaderV2_(recordSheet);
  var records = recordInfo.rows.map(function(x){ return recordRowToObject_(recordInfo.map, x.values); });
  var sndSnapshot = readSndFeedbackSnapshot_(ss.getSheetByName(SHEET_SND_FEEDBACK));
  return {
    found:found, recordSheet:recordSheet, recordInfo:recordInfo, records:records,
    sndSnapshot:sndSnapshot, sndRollup:computeSndRollup_(ss, projectId, sndSnapshot)
  };
}

function buildFinalizationDiagnosticsV12_(ss, projectId, operationContext) {
  var context = operationContext || buildFinalizationContextV46_(ss, projectId);
  var found = context.found;
  var row = found ? found.data : {};
  var rows = context.records || [];
  var d = {
    totalRecords: rows.length,
    targetMissingRecords: 0, targetMissingPlu: {}, targetInvalidRecords: 0,
    rawIdentityMissing: 0, targetQtyInvalid: 0, asqInvalid: 0,
    calculationMissingRecords: 0,
    unclassifiedRecords: 0, unclassifiedStores: {},
    unresolvedAnomalyCount: 0,
    adjustedDecisionCount: 0, adjustmentPendingCount: 0,
    negativeNPlus: 0, staticFlagsInvalid: 0, c2Missing: 0,
    ruleUnknown: 0, ruleConflict: 0, productMasterMissing: 0, periodMissing: 0,
    snd: context.sndRollup || computeSndRollup_(ss, projectId),
    sndStatus: String(row.sndStatus || ''),
    resumeStatus: String(row.resumeStatus || ''),
    consolidationStatus: String(row.consolidationStatus || '')
  };

  rows.forEach(function(r) {
    var targetMissing = r.targetOgm === '' || r.targetOgm === null || r.targetOgm === undefined;
    if (!targetMissing && !Number.isFinite(Number(r.targetOgm))) d.targetInvalidRecords++;
    if (targetMissing) {
      d.targetMissingRecords++;
      if (r.plu) d.targetMissingPlu[String(r.plu)] = true;
    }

    if (r.branch === '' || r.kdStore === '' || r.plu === '') d.rawIdentityMissing++;

    var rawTq = r.sourceTargetQty === undefined ? r.targetQtyToko : r.sourceTargetQty;
    var tqText = rawTq == null ? '' : String(rawTq).trim();
    if (tqText === '' || (tqText !== '-' && !Number.isFinite(Number(tqText.replace(/,/g,''))))) d.targetQtyInvalid++;

    var rawAsq = r.sourceAsq === undefined ? r.asq : r.sourceAsq;
    var asqText = rawAsq == null ? '' : String(rawAsq).trim();
    if (asqText !== '' && asqText !== '-' && !Number.isFinite(Number(asqText.replace(/,/g,'')))) d.asqInvalid++;

    if (r.nPlusCalculated === '' || r.nPlusCalculated === null || r.nPlusCalculated === undefined || !Number.isFinite(Number(r.nPlusCalculated))) d.calculationMissingRecords++;

    var dist = normV2_(r.distributionType);
    if (dist !== DISTRIBUTION_NASIONAL && dist !== DISTRIBUTION_TITIP) {
      d.unclassifiedRecords++;
      d.unclassifiedStores[normV2_(r.branch) + '|' + normV2_(r.kdStore)] = true;
    }

    var status = normV2_(r.status).replace(/_/g,' ');
    var review = normV2_(r.reviewStatus).replace(/_/g,' ');
    var anomalyStatus = ['NEED REVIEW','WARNING','EXCEPTION','CONFIRMATION REQUIRED'].indexOf(status) >= 0;
    var resolved = review === 'RESOLVED' || review === 'CONFIRMED' || status === 'FINALIZED';
    if (anomalyStatus && !resolved) d.unresolvedAnomalyCount++;

    // Adjustment is intentionally separate from anomaly review. A resolved
    // anomaly may legitimately keep the calculated value. Only records that
    // are explicitly ADJUSTED must have an adjusted value and a reason.
    if (status === 'ADJUSTED') {
      d.adjustedDecisionCount++;
      var adjustedValid = r.nPlusAdjusted !== '' && r.nPlusAdjusted !== null && r.nPlusAdjusted !== undefined && Number.isFinite(Number(r.nPlusAdjusted));
      var reasonValid = String(r.adjustmentReason || '').trim() !== '';
      if (!adjustedValid || !reasonValid) d.adjustmentPendingCount++;
    }

    if (Number.isFinite(Number(r.nPlusFinal)) && Number(r.nPlusFinal) < 0) d.negativeNPlus++;

    var flags = [];
    try { flags = r.staticFlagsJson ? JSON.parse(r.staticFlagsJson) : []; }
    catch (e) { flags = []; d.staticFlagsInvalid++; }
    (flags || []).forEach(function(f) {
      var code = String((f && f.code) || '').toUpperCase();
      if (code === 'C2_MISSING') d.c2Missing++;
      else if (code === 'RULE_UNKNOWN') d.ruleUnknown++;
      else if (code === 'RULE_CONFLICT') d.ruleConflict++;
    });

    if (String(r.productMasterFound || '').toUpperCase() !== 'YES') d.productMasterMissing++;
    if (!r.calculationWindowPromo || !r.calculationWindowStart || !r.calculationWindowEnd) d.periodMissing++;
  });

  d.targetMissingPluCount = Object.keys(d.targetMissingPlu).length;
  d.unclassifiedStoreCount = Object.keys(d.unclassifiedStores).length;
  d.rawIssueCount = d.rawIdentityMissing + d.targetQtyInvalid + d.asqInvalid;
  d.sndIssueCount = Number(d.snd.unmatched || 0) + Number(d.snd.duplicate || 0) + Number(d.snd.conflict || 0);
  // Additional data-quality blockers that are not already represented by
  // Target / RAW / Classification / Review / Adjustment checklist items.
  d.additionalBlockingIssueCount = d.negativeNPlus + d.staticFlagsInvalid + d.c2Missing + d.ruleUnknown + d.ruleConflict + d.productMasterMissing + d.periodMissing;
  return d;
}

function computeFinalizationChecklistV2_(ss, projectId, operationContext) {
  var context = operationContext || buildFinalizationContextV46_(ss, projectId);
  var d = context.finalizationDiagnostics || buildFinalizationDiagnosticsV12_(ss, projectId, context);
  context.finalizationDiagnostics = d;
  var sndDone = d.sndStatus === 'PROCESSED' || d.sndStatus === 'NOT_REQUIRED';
  var checklist = [
    {
      key:'target', label:'Target OGM', met:d.targetMissingRecords === 0 && d.targetInvalidRecords === 0,
      blocking:d.targetInvalidRecords > 0,
      detail:d.targetInvalidRecords > 0 ? (d.targetInvalidRecords + ' record memiliki Target OGM terisi tetapi tidak numerik. Perbaiki data tersebut.') :
        (d.targetMissingRecords === 0 ? 'Semua record memiliki Target OGM numerik.' : (d.targetMissingRecords + ' record / ' + d.targetMissingPluCount + ' PLU tidak memiliki Target OGM. Gap dan Deviasi OGM tidak dihitung untuk data tersebut.')),
      actionKey:'validation', actionLabel:'Lihat Data Quality'
    },
    {
      key:'raw', label:'Data RAW siap', met:d.totalRecords > 0 && d.rawIssueCount === 0,
      detail:d.rawIssueCount === 0 && d.totalRecords > 0 ? 'Identitas store, Target Qty, dan ASQ sudah lengkap.' : ('Identitas belum lengkap ' + d.rawIdentityMissing + ' • Target Qty tidak valid ' + d.targetQtyInvalid + ' • ASQ tidak valid ' + d.asqInvalid + '.'),
      actionKey:'validation', actionLabel:'Lihat RAW Issue'
    },
    {
      key:'calculation', label:'Calculation selesai', met:d.totalRecords > 0 && d.calculationMissingRecords === 0,
      detail:d.totalRecords > 0 && d.calculationMissingRecords === 0 ? (d.totalRecords + ' record mempunyai N+ Calculated.') : (d.calculationMissingRecords + ' record belum mempunyai hasil N+ Calculated.'),
      actionKey:'calculation', actionLabel:'Buka Calculation'
    },
    {
      key:'all', label:'Consolidation selesai', met:d.consolidationStatus === 'COMPLETED',
      detail:d.consolidationStatus === 'COMPLETED' ? 'Consolidation sudah selesai.' : 'Consolidation belum selesai atau belum dijalankan.',
      actionKey:'consolidation', actionLabel:'Buka Consolidation'
    },
    {
      key:'classification', label:'Klasifikasi Nasional/Titip lengkap', met:d.unclassifiedRecords === 0 && d.totalRecords > 0,
      detail:d.unclassifiedRecords === 0 && d.totalRecords > 0 ? 'Semua store sudah masuk ke Nasional atau Titip.' : (d.unclassifiedRecords + ' record dari ' + d.unclassifiedStoreCount + ' store masih UNCLASSIFIED.'),
      actionKey:'unclassified', actionLabel:'Lihat Unclassified'
    },
    {
      key:'anomaly', label:'Review anomaly selesai', met:d.unresolvedAnomalyCount === 0,
      detail:d.unresolvedAnomalyCount === 0 ? 'Tidak ada anomaly yang masih menunggu keputusan.' : (d.unresolvedAnomalyCount + ' anomaly masih menunggu keputusan.'),
      actionKey:'review_anomaly', actionLabel:'Buka Review'
    },
    {
      key:'adjustment', label:'Adjustment lengkap', met:d.adjustmentPendingCount === 0,
      detail:d.adjustmentPendingCount > 0 ? (d.adjustmentPendingCount + ' record berstatus ADJUSTED belum memiliki nilai After Adjust atau alasan adjustment.') : (d.adjustedDecisionCount > 0 ? (d.adjustedDecisionCount + ' adjustment sudah lengkap dengan nilai dan alasan.') : 'Tidak ada adjustment yang pending. Anomaly yang valid boleh diselesaikan tanpa mengubah N+.'),
      actionKey:'review_adjustment', actionLabel:'Lihat Adjustment'
    },
    {
      key:'snd', label:'Feedback SND selesai', met:sndDone,
      detail:sndDone ? ('Status SND: ' + d.sndStatus + '.') : 'Belum diproses. Upload feedback SND atau pilih Tidak Perlu SND jika memang tidak dibutuhkan.',
      actionKey:'snd', actionLabel:'Buka SND Feedback'
    },
    {
      key:'snd_conflict', label:'Matching SND bersih', met:sndDone && d.sndIssueCount === 0,
      detail:sndDone && d.sndIssueCount === 0 ? 'Tidak ada data unmatched, duplikat, atau konflik pada SND.' : ('Unmatched ' + Number(d.snd.unmatched || 0) + ' • Duplicate ' + Number(d.snd.duplicate || 0) + ' • Conflict ' + Number(d.snd.conflict || 0) + '.'),
      actionKey:'snd', actionLabel:'Periksa Matching'
    },
    {
      key:'resume', label:'Resume Branch siap', met:d.resumeStatus === 'READY',
      detail:d.resumeStatus === 'READY' ? 'Resume Branch final sudah dibuat dan dikonfirmasi.' : (sndDone ? 'Resume Branch belum dibuat atau belum dikonfirmasi.' : 'Menunggu SND selesai sebelum Resume Branch dapat dibuat.'),
      actionKey:'resume', actionLabel:'Buka Resume Branch'
    },
    {
      key:'blocking', label:'Tidak ada masalah penghambat', met:d.additionalBlockingIssueCount === 0,
      detail:d.additionalBlockingIssueCount === 0 ? 'Tidak ada masalah tambahan dari C2, rule, master produk, periode, atau nilai N+.' : ('N+ negatif ' + d.negativeNPlus + ' • C2 missing ' + d.c2Missing + ' • Rule unknown ' + d.ruleUnknown + ' • Rule conflict ' + d.ruleConflict + ' • Product master missing ' + d.productMasterMissing + ' • Periode missing ' + d.periodMissing + ' • Flag invalid ' + d.staticFlagsInvalid + '.'),
      actionKey:'validation', actionLabel:'Buka Validation'
    }
  ];
  return checklist;
}

function canFinalizeProject_(ss, projectId) {
  var context = buildFinalizationContextV46_(ss, projectId);
  var found = context.found;
  if (!found) return { ok:false, reasons:['Project tidak ditemukan.'], checklist:[] };
  var checklist = computeFinalizationChecklistV2_(ss, projectId, context);
  var reasons = checklist.filter(function(c){return !c.met && c.blocking !== false;}).map(function(c){return 'BLOCKED: ' + c.label + (c.detail ? ' — ' + c.detail : '');});
  return { ok:reasons.length===0, reasons:reasons, checklist:checklist, summary:recomputeProjectSummary_(ss, projectId, context), diagnostics:context.finalizationDiagnostics, operationContext:context };
}

function getFinalizationStatus(projectId) {
  try {
    var ss=getDb_(), gate=canFinalizeProject_(ss, projectId);
    return {success:true,ok:gate.ok,reasons:gate.reasons,checklist:jsonSafeForClient_(gate.checklist),summary:jsonSafeForClient_(gate.summary),diagnostics:jsonSafeForClient_(gate.diagnostics)};
  } catch(err){ return friendlyError_('getFinalizationStatusV12',err); }
}

function finalizeRecordRowsBatchV44_(ss, sh, info, projectId, user, now) {
  var finalValues = [], statusValues = [], updatedAtValues = [], updatedByValues = [];
  var auditEntries = [];

  info.rows.forEach(function(x) {
    var r = recordRowToObject_(info.map, x.values);
    var value = r.nPlusAfterSND === '' || r.nPlusAfterSND === undefined
      ? (r.nPlusAdjusted === '' || r.nPlusAdjusted === undefined ? r.nPlusCalculated : r.nPlusAdjusted)
      : r.nPlusAfterSND;
    value = roundNPlusV2_(value);

    finalValues.push([value]);
    statusValues.push(['FINALIZED']);
    updatedAtValues.push([now]);
    updatedByValues.push([user]);
    auditEntries.push({
      timestamp: nowIso_(), recordId: r.recordId, field: 'NPlusFinal',
      oldValue: r.nPlusFinal, newValue: value,
      delta: (Number(value) || 0) - (Number(r.nPlusFinal) || 0),
      action: 'FINALIZE', reason: 'Finalization lock dari Post-SND / Adjusted / Calculated.',
      formulaVersion: FORMULA_VERSION_V2, ruleVersion: RULE_VERSION_V2,
      previousStatus: r.status, newStatus: 'FINALIZED'
    });
  });

  if (!info.rows.length) return 0;
  var firstRow = info.rows[0].rowNum;
  sh.getRange(firstRow, info.map['NPlusFinal'] + 1, finalValues.length, 1).setValues(finalValues);
  sh.getRange(firstRow, info.map['Status'] + 1, statusValues.length, 1).setValues(statusValues);
  sh.getRange(firstRow, info.map['UpdatedAt'] + 1, updatedAtValues.length, 1).setValues(updatedAtValues);
  sh.getRange(firstRow, info.map['UpdatedBy'] + 1, updatedByValues.length, 1).setValues(updatedByValues);
  appendAuditEntriesBulkV7_(ss, projectId, auditEntries, user, now);
  return info.rows.length;
}

function finalizeProject(projectId, updatedRecords, userName) {
  try {
    return withLock_(function () {
      var ss = getDb_(), user=getCurrentUser_(userName), gate=canFinalizeProject_(ss,projectId), context=gate.operationContext, found=context&&context.found;
      if (!found) return {success:false,message:'Project tidak ditemukan.'};
      if (!gate.ok) return {success:false,message:'Belum dapat final:\n'+gate.reasons.join('\n'),reasons:gate.reasons,checklist:gate.checklist};
      var sh=context.recordSheet, info=context.recordInfo, now=nowIso_();
      finalizeRecordRowsBatchV44_(ss, sh, info, projectId, user, now);
      var summary=recomputeProjectSummary_(ss,projectId,{found:found,sndSnapshot:context.sndSnapshot,sndRollup:context.sndRollup});
      var updated=updateProjectRowV2_(ss,projectId,Object.assign({},summary,{status:'FINALIZED',projectStage:'FINALIZED',finalStatus:'LOCKED'}),user);
      return {success:true,project:jsonSafeForClient_(updated)};
    });
  } catch(err){return friendlyError_('finalizeProjectV2',err);}
}

function exportProject(projectId, userName) {
  try {
    return withLock_(function () {
      var ss=getDb_(), found=findProjectRow_(ss,projectId), user=getCurrentUser_(userName);
      if(!found) return {success:false,message:'Project tidak ditemukan.'};
      if(String(found.data.finalStatus||'')!=='LOCKED') return {success:false,message:'Generate Final Output hanya tersedia setelah project di-Finalize.'};
      writeAuditRow_(ss,{projectId:projectId,recordId:'',user:user,field:'PROJECT',oldValue:'',newValue:'EXPORTED',action:'EXPORT',reason:'Structured final output generated.'});
      var now=nowIso_();
      var updated=updateProjectRowV2_(ss,projectId,{status:'EXPORTED',projectStage:'EXPORTED',finalStatus:'EXPORTED',exportGeneratedAt:now},user);
      return {success:true,project:jsonSafeForClient_(updated)};
    });
  } catch(err){return friendlyError_('exportProjectV2',err);}
}

function buildAllSummaryFromPersistedRecordsV2_(rows) {
  var by = {};
  var branchPluSeen = {};
  (rows || []).forEach(function(r){
    var plu=String(r.plu||'').trim(); if(!plu) return;
    if(!by[plu]) by[plu]={PLU:plu,Deskripsi:r.product||'',C2:r.c2,TargetOGM:0,'Total Qty N+ Final':0,'Total Qty Toko Titip':0,'Total Qty Toko Reguler':0,'Max Qty N+':null,'Min Qty N+':null,'Target Qty':0};
    var b=by[plu], n=roundNPlusV2_(r.nPlusFinal);
    var bp=normV2_(r.branch)+'||'+plu;
    if(!branchPluSeen[bp]) {
      branchPluSeen[bp]=true;
      if(r.targetOgm!==''&&r.targetOgm!==null&&r.targetOgm!==undefined&&Number.isFinite(Number(r.targetOgm))) b.TargetOGM+=Number(r.targetOgm);
      // RAW Target Qty is one Branch+PLU target repeated on every store row.
      // Count it once per branch; never sum the repeated store copies.
      if(r.targetQtyCabang!==''&&r.targetQtyCabang!==null&&r.targetQtyCabang!==undefined&&Number.isFinite(Number(r.targetQtyCabang))) b['Target Qty']+=Number(r.targetQtyCabang);
    }
    b['Total Qty N+ Final']+=n;
    if(normV2_(r.distributionType)===DISTRIBUTION_TITIP)b['Total Qty Toko Titip']+=n;
    if(normV2_(r.distributionType)===DISTRIBUTION_NASIONAL)b['Total Qty Toko Reguler']+=n;
    b['Max Qty N+']=b['Max Qty N+']===null?n:Math.max(b['Max Qty N+'],n);
    b['Min Qty N+']=b['Min Qty N+']===null?n:Math.min(b['Min Qty N+'],n);
  });
  return Object.keys(by).sort().map(function(k){
    var b=by[k];
    b.Gap=b.TargetOGM-b['Total Qty N+ Final'];
    b.Deviasi=b['Target Qty']>0?(b['Total Qty N+ Final']-b['Target Qty'])/b['Target Qty']:'';
    delete b['Target Qty'];
    return b;
  });
}


// Improved SND action processor. It preserves reviewed/adjusted values and
// records Pre-SND/Post-SND operational values without deleting history.

function markSndNotRequired(projectId, reason, userName) {
  try { return withLock_(function(){var ss=getDb_(),user=getCurrentUser_(userName);var guard=assertWorkflowV2_(ss,projectId,'SND_NOT_REQUIRED');if(!guard.ok)return{success:false,message:guard.message};writeAuditRow_(ss,{projectId:projectId,recordId:'',user:user,field:'SndStatus',oldValue:'',newValue:'NOT_REQUIRED',action:'SND_NOT_REQUIRED',reason:reason||'Project dinyatakan tidak membutuhkan SND.'});var summary=recomputeProjectSummary_(ss,projectId);var updated=updateProjectRowV2_(ss,projectId,Object.assign({},summary,{sndStatus:'NOT_REQUIRED',projectStage:'SND_PROCESSED',status:'SND_PROCESSED'}),user);return{success:true,project:jsonSafeForClient_(updated)};}); } catch(err){return friendlyError_('markSndNotRequiredV2',err);}
}

// =====================================================================
// END WORKFLOW UPGRADE V2
// =====================================================================

// =====================================================================
// WORKBOOK FLOW V4 OUTPUT BUILDERS
// =====================================================================

function nV4_(v) {
  var n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function beforeNPlusV4_(r) {
  return nV4_(r.nPlusCalculated);
}

function afterReviewNPlusV4_(r) {
  if (r.nPlusAfterReview !== '' && r.nPlusAfterReview !== null && r.nPlusAfterReview !== undefined && Number.isFinite(Number(r.nPlusAfterReview))) return Number(r.nPlusAfterReview);
  if (r.nPlusAdjusted !== '' && r.nPlusAdjusted !== null && r.nPlusAdjusted !== undefined && Number.isFinite(Number(r.nPlusAdjusted))) return Number(r.nPlusAdjusted);
  return beforeNPlusV4_(r);
}

function postSndNPlusV4_(r) {
  if (r.nPlusAfterSND !== '' && r.nPlusAfterSND !== null && r.nPlusAfterSND !== undefined && Number.isFinite(Number(r.nPlusAfterSND))) return Number(r.nPlusAfterSND);
  return afterReviewNPlusV4_(r);
}

function itemOrderV4_(rows) {
  var map = {};
  (rows || []).forEach(function(r) {
    var p = String(r.plu || '').trim();
    if (!p || map[p]) return;
    map[p] = { plu: p, desc: r.product || '', c2: r.c2 };
  });
  return Object.keys(map).sort(function(a,b){ return a.localeCompare(b, undefined, {numeric:true, sensitivity:'base'}); }).map(function(k){ return map[k]; });
}

function targetOgmMapV4_(rows) {
  var out = {}, seen = {};
  (rows || []).forEach(function(r) {
    var p = String(r.plu || '').trim(), b = normV2_(r.branch);
    if (!p) return;
    var key = b + '||' + p;
    if (seen[key]) return;
    seen[key] = true;
    if (r.targetOgm !== '' && r.targetOgm !== null && r.targetOgm !== undefined && Number.isFinite(Number(r.targetOgm))) {
      out[p] = (out[p] || 0) + Number(r.targetOgm);
    }
  });
  return out;
}

function productSummaryV4_(rows, allRows, valueFn) {
  var basis = allRows && allRows.length ? allRows : rows;
  var items = itemOrderV4_(basis), target = targetOgmMapV4_(basis), out = {};
  items.forEach(function(it){ out[it.plu] = { target: target[it.plu] || 0, total:0, nasional:0, titip:0, max:null, min:null, c2:it.c2 }; });
  (rows || []).forEach(function(r){
    var p=String(r.plu||'').trim(); if(!out[p]) return;
    var v=nV4_(valueFn(r)), x=out[p], d=normV2_(r.distributionType);
    x.total += v;
    if(d===DISTRIBUTION_NASIONAL)x.nasional += v;
    if(d===DISTRIBUTION_TITIP)x.titip += v;
    x.max = x.max===null?v:Math.max(x.max,v);
    x.min = x.min===null?v:Math.min(x.min,v);
    if((x.c2===''||x.c2===null||x.c2===undefined)&&r.c2!==''&&r.c2!==null&&r.c2!==undefined)x.c2=r.c2;
  });
  Object.keys(out).forEach(function(p){var x=out[p];x.gap=x.total-x.target;x.deviasi=x.target?x.gap/x.target:0;if(x.max===null)x.max=0;if(x.min===null)x.min=0;});
  return {items:items,summary:out};
}

function writeMatrixRowsV4_(ss, name, rows, frozenRows, frozenCols) {
  var sh=findSheetV2_(ss,name)||ss.insertSheet(name);
  var width=(rows||[]).reduce(function(m,r){return Math.max(m,(r||[]).length);},1),height=Math.max(1,(rows||[]).length);
  if(sh.getMaxRows()<height)sh.insertRowsAfter(sh.getMaxRows(),height-sh.getMaxRows());
  if(sh.getMaxColumns()<width)sh.insertColumnsAfter(sh.getMaxColumns(),width-sh.getMaxColumns());
  sh.clearContents();
  if(rows&&rows.length){var padded=rows.map(function(r){var a=(r||[]).slice();while(a.length<width)a.push('');return a;});sh.getRange(1,1,padded.length,width).setValues(padded);sh.getRange(1,1,padded.length,width).setFontSize(9);}
  if(frozenRows)sh.setFrozenRows(frozenRows);if(frozenCols)sh.setFrozenColumns(frozenCols);
  return sh.getName();
}

function medianV4_(a){a=(a||[]).filter(function(v){return Number.isFinite(Number(v));}).map(Number).sort(function(x,y){return x-y;});if(!a.length)return 0;var m=Math.floor(a.length/2);return a.length%2?a[m]:(a[m-1]+a[m])/2;}

function buildBranchCalculationMatrixRowsV4_(branchRows, branch) {
  var items=itemOrderV4_(branchRows),byPlu={};items.forEach(function(it){byPlu[it.plu]=(branchRows||[]).filter(function(r){return String(r.plu)===String(it.plu);});});
  function stats(rs){
    var asq=rs.map(function(r){return Number(r.asq);}).filter(Number.isFinite),medAsq=medianV4_(asq),maxAsq=asq.length?Math.max.apply(null,asq):0,growth=medAsq?(maxAsq-medAsq)/medAsq:0;
    var c=rs.map(function(r){return r.nPlusContrib;}).filter(function(v){return v!==''&&v!==null&&v!==undefined&&Number.isFinite(Number(v));}).map(Number),minC=c.length?Math.min.apply(null,c):0,medC=medianV4_(c),maxC=Math.round(medC*(1+growth));
    var asqGt=rs.filter(function(r){return nV4_(r.asq)>0;}).length,active=rs.filter(function(r){return nV4_(r.targetQtyToko)>0;}).length,ratio=active?asqGt/active:0;
    var spd=rs.map(function(r){return nV4_(r.spd);}),avg=spd.length?spd.reduce(function(a,b){return a+b;},0)/spd.length:0,minSpd=avg*.5,total=rs.reduce(function(s,r){return s+beforeNPlusV4_(r);},0),maxQty=rs.reduce(function(m,r){return Math.max(m,beforeNPlusV4_(r));},0);
    var p=String(rs[0]&&rs[0].plu||''),target=targetOgmMapV4_(rs)[p]||0,gap=total-target,dev=target?gap/target:0;
    return {medianAsq:medAsq,maxAsq:maxAsq,growth:growth,minC:minC,medC:medC,maxC:maxC,asqGt:asqGt,active:active,ratio:ratio,minSpd:minSpd,avgSpd:avg,total:total,maxQty:maxQty,gap:gap,dev:dev};
  }
  var st={};items.forEach(function(it){st[it.plu]=stats(byPlu[it.plu]||[]);});
  var rows=[['BRANCH '+branch],['METRIC'].concat(items.map(function(it){return it.plu+' - '+(it.desc||'');}))];
  [['STEP 1 - MEDIAN ASQ','medianAsq'],['STEP 1 - MAX ASQ','maxAsq'],['GROWTH','growth'],['STEP 2 - MIN N+ CONTRIB','minC'],['MEDIAN N+ CONTRIB','medC'],['MAX N+ CONTRIB','maxC'],['TOKO ASQ >0','asqGt'],['TOKO AKTIF','active'],['%RATIO','ratio'],['STEP 3 - MIN SPD CABANG','minSpd'],['AVG SPD CABANG','avgSpd'],['MAX QTY','maxQty'],['TOTAL','total'],['DEVIASI','dev'],['GAP','gap']].forEach(function(m){rows.push([m[0]].concat(items.map(function(it){return st[it.plu][m[1]];})));});
  rows.push([]);
  var top=['Range sales','Jenis','Type','SPD','HK','Tanggal_buka','Kd Branch','Kd Store','Nama Store'];items.forEach(function(it){top=top.concat([it.plu+' - '+(it.desc||''),'','','','','']);});rows.push(top);
  var sub=['','','','','','','','',''];items.forEach(function(){sub=sub.concat(['ASQ','CONT % ASQ','Target Qty','N+ By Contrib','Matrix N+','N+ Final']);});rows.push(sub);
  var stores={},keys=[];branchRows.forEach(function(r){var k=String(r.kdStore||'');if(!stores[k]){stores[k]={base:r,items:{}};keys.push(k);}stores[k].items[String(r.plu)]=r;});
  keys.sort().forEach(function(k){var x=stores[k],b=x.base,row=[b.rangeSales,b.jenis,b.type,b.spd,b.hk,b.tanggalBuka,branch,k,b.namaStore];items.forEach(function(it){var r=x.items[it.plu];row=row.concat(r?[r.asq,r.contAsqPct,r.targetQtyToko,r.nPlusContrib,r.matrixNPlus,r.nPlusCalculated]:['','','','','','']);});rows.push(row);});
  return rows;
}

function writeBranchCalculationSheetsV4_(ss, projectId, rows) {
  var by={},names={};(rows||[]).forEach(function(r){var b=String(r.branch||'').trim();if(!b)return;if(!by[b])by[b]=[];by[b].push(r);});
  Object.keys(by).sort().forEach(function(b){var name=projectOutputSheetNameV2_('CALC_'+b,projectId);names[b]=writeMatrixRowsV4_(ss,name,buildBranchCalculationMatrixRowsV4_(by[b],b),18,9);});
  return names;
}

function buildAllMatrixRowsV4_(allRows) {
  var built=productSummaryV4_(allRows,allRows,beforeNPlusV4_),items=built.items,sum=built.summary,rows=[];

  // Match Review Matrix geometry: 9 identity columns, then one column per PLU.
  // This keeps Deskripsi..Min qty N+ vertically aligned with the product values
  // for every store below instead of starting from column B.
  var group=new Array(9+items.length).fill('');
  if(items.length) group[9]='NILAI N+ FINAL BY RUMUS SEBELUM ADJUST';
  rows.push(group);

  [['Deskripsi',function(it){return it.desc||'';}],['Deviasi',function(it){return sum[it.plu].deviasi;}],['Gap',function(it){return sum[it.plu].gap;}],['Target OGM',function(it){return sum[it.plu].target||'';}],['Total qty toko titip',function(it){return sum[it.plu].titip;}],['Total qty toko reguler',function(it){return sum[it.plu].nasional;}],['C2',function(it){return sum[it.plu].c2==null?'':sum[it.plu].c2;}],['Max qty N+',function(it){return sum[it.plu].max;}],['Min qty N+',function(it){return sum[it.plu].min;}]].forEach(function(m){
    var row=[m[0],'','','','','','','',''];
    items.forEach(function(it){row.push(m[1](it));});
    rows.push(row);
  });

  rows.push(['Range sales','Jenis','Type','SPD','HK','Tanggal_buka','Kd Branch','Kd Store','Nama Store'].concat(items.map(function(it){return it.plu;})));
  var stores={},keys=[];
  allRows.forEach(function(r){var k=r.branch+'||'+r.kdStore;if(!stores[k]){stores[k]={base:r,items:{}};keys.push(k);}stores[k].items[String(r.plu)]=r;});
  keys.sort().forEach(function(k){var x=stores[k],b=x.base,row=[b.rangeSales,b.jenis,b.type,b.spd,b.hk,b.tanggalBuka,b.branch,b.kdStore,b.namaStore];items.forEach(function(it){var r=x.items[it.plu];row.push(r?beforeNPlusV4_(r):'');});rows.push(row);});
  return rows;
}

function buildAreaReviewMatrixRowsV4_(areaRows, allRows) {
  var items=itemOrderV4_(allRows),before=productSummaryV4_(areaRows,allRows,beforeNPlusV4_).summary,after=productSummaryV4_(areaRows,allRows,afterReviewNPlusV4_).summary,rows=[];
  var group=new Array(9+items.length+1+items.length).fill('');group[9]='NILAI N+ FINAL BY RUMUS SEBELUM ADJUST';group[10+items.length]='NILAI N+ FINAL SETELAH ADJUST';rows.push(group);
  ['Deskripsi','Deviasi','Gap','Target OGM','Total qty toko titip','Total qty toko reguler','C2','Max qty N+','Min qty N+'].forEach(function(name){var row=[name,'','','','','','','',''];items.forEach(function(it){var x=before[it.plu],v=name==='Deskripsi'?(it.desc||''):name==='Deviasi'?x.deviasi:name==='Gap'?x.gap:name==='Target OGM'?(x.target||''):name==='Total qty toko titip'?x.titip:name==='Total qty toko reguler'?x.nasional:name==='C2'?(x.c2==null?'':x.c2):name==='Max qty N+'?x.max:x.min;row.push(v);});row.push('');items.forEach(function(it){var x=after[it.plu],v=name==='Deskripsi'?(it.desc||''):name==='Deviasi'?x.deviasi:name==='Gap'?x.gap:name==='Target OGM'?(x.target||''):name==='Total qty toko titip'?x.titip:name==='Total qty toko reguler'?x.nasional:name==='C2'?(x.c2==null?'':x.c2):name==='Max qty N+'?x.max:x.min;row.push(v);});rows.push(row);});
  rows.push(['Range sales','Jenis','Type','SPD','HK','Periode Setting','Kd Branch','Kd Store','Nama Store'].concat(items.map(function(it){return it.plu;})).concat(['']).concat(items.map(function(it){return it.plu;})));
  var stores={},keys=[];areaRows.forEach(function(r){var k=r.branch+'||'+r.kdStore;if(!stores[k]){stores[k]={base:r,items:{}};keys.push(k);}stores[k].items[String(r.plu)]=r;});
  keys.sort().forEach(function(k){var x=stores[k],b=x.base,period=[b.calculationWindowStart||'',b.calculationWindowEnd||''].filter(Boolean).join(' s/d '),row=[b.rangeSales,b.jenis,b.type,b.spd,b.hk,period,b.branch,b.kdStore,b.namaStore];items.forEach(function(it){var r=x.items[it.plu];row.push(r?beforeNPlusV4_(r):'');});row.push('');items.forEach(function(it){var r=x.items[it.plu];row.push(r?afterReviewNPlusV4_(r):'');});rows.push(row);});return rows;
}

function writeObjectRowsV4_(ss,name,objects){var headers=objects&&objects.length?Object.keys(objects[0]):[];var rows=headers.length?[headers].concat(objects.map(function(o){return headers.map(function(h){return o[h]===undefined?'':o[h];});})):[];return writeMatrixRowsV4_(ss,name,rows,1,0);}

function writeConsolidationOutputsV2_(ss, projectId) {
  var data=getProjectRecordsV2_(ss,projectId),allRows=data.rows||[],nasRows=allRows.filter(function(r){return normV2_(r.distributionType)===DISTRIBUTION_NASIONAL;}),titipRows=allRows.filter(function(r){return normV2_(r.distributionType)===DISTRIBUTION_TITIP;});
  var names={all:writeMatrixRowsV4_(ss,projectOutputSheetNameV2_('ALL',projectId),buildAllMatrixRowsV4_(allRows),11,9),nas:writeMatrixRowsV4_(ss,projectOutputSheetNameV2_('NAS',projectId),buildAreaReviewMatrixRowsV4_(nasRows,allRows),11,9),titip:writeMatrixRowsV4_(ss,projectOutputSheetNameV2_('TITIP',projectId),buildAreaReviewMatrixRowsV4_(titipRows,allRows),11,9),summary:writeObjectRowsV4_(ss,projectOutputSheetNameV2_('ALL_SUM',projectId),buildAllSummaryFromPersistedRecordsV2_(allRows))};
  return {success:true,allCount:allRows.length,nationalCount:nasRows.length,titipCount:titipRows.length,summaryCount:itemOrderV4_(allRows).length,sheets:names};
}

function formatResumeDateV42_(value) {
  if (value === null || value === undefined || value === '') return '';

  var tz = Session.getScriptTimeZone() || 'Asia/Jakarta';

  // Native Date from Spreadsheet / project metadata.
  if (Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, tz, 'dd/MM/yyyy');
  }

  var raw = String(value).trim();
  if (!raw) return '';

  // ISO yyyy-MM-dd is handled directly so timezone conversion cannot shift date.
  var iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s]|$)/);
  if (iso) return iso[3] + '/' + iso[2] + '/' + iso[1];

  // Handles strings such as:
  // Mon Oct 19 2026 00:00:00 GMT+0700 (Waktu Indonesia Barat)
  var parsed = new Date(raw);
  if (!isNaN(parsed.getTime())) {
    return Utilities.formatDate(parsed, tz, 'dd/MM/yyyy');
  }

  // Last-resort cleanup if the source cannot be parsed as Date.
  return raw
    .replace(/\s+00:00:00\s+GMT[^\n]*$/i, '')
    .replace(/T00:00:00(?:\.000)?(?:Z|[+-]\d{2}:?\d{2})?$/i, '');
}

function buildResumePivotV4_(ss, projectId) {
  var project=findProjectRow_(ss,projectId),data=getProjectRecordsV2_(ss,projectId),rows=data.rows||[],items=itemOrderV4_(rows),nas={},tit={},grand={};items.forEach(function(it){grand[it.plu]=0;});
  rows.forEach(function(r){var b=String(r.branch||'').trim(),p=String(r.plu||'').trim();if(!b||!p)return;var v=Math.max(0,roundNPlusV2_(postSndNPlusV4_(r))),d=normV2_(r.distributionType),bucket=d===DISTRIBUTION_TITIP?tit:(d===DISTRIBUTION_NASIONAL?nas:null);if(!bucket)return;if(!bucket[b])bucket[b]={};bucket[b][p]=(bucket[b][p]||0)+v;grand[p]=(grand[p]||0)+v;});
  function pack(map){return Object.keys(map).sort().map(function(b){return{branch:b,values:map[b]};});}
  var meta=project&&project.data?project.data:{};
  var startDate=formatResumeDateV42_(meta.periodStart);
  var endDate=formatResumeDateV42_(meta.periodEnd);
  var periodText=startDate&&endDate?(startDate+' s/d '+endDate):'';
  var title=[meta.promoName||meta.promoType||'RESUME BRANCH',periodText].filter(Boolean).join(' • ');
  return{title:title,items:items,national:pack(nas),titip:pack(tit),grandTotal:grand};
}

function resumeRowsFromPivotV4_(pivot){var items=pivot.items||[],rows=[[pivot.title||'RESUME BRANCH'],['BRANCH'].concat(items.map(function(i){return i.plu;})).concat(['TOTAL']),[''].concat(items.map(function(i){return i.desc||'';})).concat(['']),['NASIONAL']];(pivot.national||[]).forEach(function(x){var t=0,row=[x.branch];items.forEach(function(i){var v=nV4_((x.values||{})[i.plu]);t+=v;row.push(v||'-');});row.push(t);rows.push(row);});rows.push(['TOKO TITIP']);(pivot.titip||[]).forEach(function(x){var t=0,row=[x.branch];items.forEach(function(i){var v=nV4_((x.values||{})[i.plu]);t+=v;row.push(v||'-');});row.push(t);rows.push(row);});var gt=0,grow=['GRAND TOTAL'];items.forEach(function(i){var v=nV4_((pivot.grandTotal||{})[i.plu]);gt+=v;grow.push(v);});grow.push(gt);rows.push(grow);return rows;}

function writeResumeBranchSheetV2_(ss, projectId, user){var pivot=buildResumePivotV4_(ss,projectId),rows=resumeRowsFromPivotV4_(pivot),name=projectOutputSheetNameV2_('RESUME',projectId);writeMatrixRowsV4_(ss,name,rows,3,1);return{sheetName:name,rowCount:rows.length,generatedAt:nowIso_()};}

function getResumeBranchSummary(projectId){try{var ss=getDb_(),p=buildResumePivotV4_(ss,projectId);return jsonSafeForClient_({success:true,title:p.title,items:p.items,national:p.national,titip:p.titip,grandTotal:p.grandTotal});}catch(err){return friendlyError_('getResumeBranchSummaryV4',err);}}

function getProjectExportData(projectId){
  try{
    var ss=getDb_(),data=getProjectRecordsV2_(ss,projectId),rows=data.rows||[],all=[],nas=[],titip=[],final=[];
    rows.forEach(function(r){var obj={PLU:r.plu,Deskripsi:r.product,'Range Sales':r.rangeSales,Jenis:r.jenis,Type:r.type,SPD:r.spd,HK:r.hk,'Tanggal Buka':r.tanggalBuka,'Kd Branch':r.branch,'Kd Store':r.kdStore,'Nama Store':r.namaStore,ASQ:r.asq,'CONT % ASQ':r.contAsqPct,'Target Qty':r.targetQtyToko,'Target OGM':r.targetOgm,C2:r.c2,'N+ By Contrib':r.nPlusContrib,'Matrix N+':r.matrixNPlus,'N+ Calculated':r.nPlusCalculated,'N+ Adjusted':r.nPlusAdjusted,'N+ Final':r.nPlusFinal,Distribution:r.distributionType,Status:r.status,Anomaly:r.anomaly,Rule:r.ruleMatched,'Rule Explanation':r.ruleExplanation};all.push(obj);if(normV2_(r.distributionType)===DISTRIBUTION_NASIONAL)nas.push(obj);if(normV2_(r.distributionType)===DISTRIBUTION_TITIP)titip.push(obj);if(normV2_(r.status)==='FINALIZED')final.push(obj);});
    var audit=[],auditSh=ss.getSheetByName(SHEET_AUDIT);if(auditSh&&auditSh.getLastRow()>1){var hm=headerIndexMap_(auditSh),vals=auditSh.getRange(2,1,auditSh.getLastRow()-1,auditSh.getLastColumn()).getValues();vals.forEach(function(r){if(String(r[hm['ProjectID']]||'')!==String(projectId))return;var o={};AUDIT_HEADERS.forEach(function(h){o[h]=r[hm[h]];});audit.push(o);});}
    var resume=buildResumePivotV4_(ss,projectId),allSummary=buildAllSummaryFromPersistedRecordsV2_(rows),nasRows=rows.filter(function(r){return normV2_(r.distributionType)===DISTRIBUTION_NASIONAL;}),titipRows=rows.filter(function(r){return normV2_(r.distributionType)===DISTRIBUTION_TITIP;});
    return jsonSafeForClient_({success:true,ALL_SUMMARY:allSummary,ALL:all,NASIONAL:nas,TITIP:titip,RESUME_BRANCH:resumeRowsFromPivotV4_(resume),ADJUSTMENT_HISTORY:audit,FINAL:final,WORKBOOK_ALL:buildAllMatrixRowsV4_(rows),WORKBOOK_NAS:buildAreaReviewMatrixRowsV4_(nasRows,rows),WORKBOOK_TITIP:buildAreaReviewMatrixRowsV4_(titipRows,rows),WORKBOOK_RESUME:resumeRowsFromPivotV4_(resume)});
  }catch(err){return friendlyError_('getProjectExportDataV4',err);}
}

// =====================================================================
// SEND EMAIL — draft Gmail berisi file N+ Final (Nasional HIGH/MIDDLE/LOW + Titip)
// Web App berjalan sebagai user yang mengakses agar draft dibuat di mailbox user.
// =====================================================================

var EMAIL_TEMPLATE_VARIABLES_ = ['promoName', 'promoType', 'periodStart', 'periodEnd', 'settingPeriodNas', 'settingPeriodTitip', 'totalPlu', 'totalToko', 'fileCount', 'fileList'];
var EMAIL_DRAFT_MAX_ATTACHMENTS_ = 4;
var EMAIL_DRAFT_MAX_BYTES_ = 20 * 1024 * 1024;
var EMAIL_DRAFT_MIME_TYPE_ = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
var EMAIL_DEFAULT_TO_V2_ = [
  'willibrordus.pf.dhanurendra@btg.mu.co.id', 'rinda.safitri@mu.co.id',
  'soemarno.soemarno@mu.co.id', 'pad_staff.mdo@mu.co.id',
  'Sri.delvi@mu.co.id', 'mkt_staff.bks@bks.mu.co.id',
  'pad_staff.mdo@mdo.mu.co.id', 'alya.a.kaloa@mu.co.id',
  'katagori.mdo@mdo.mu.co.id', 'pad_staff@mdo.mu.co.id',
  'mkt_staff.plu@plu.mu.co.id', 'katagori.mdn@mdn.mu.co.id',
  'abdul.rahman@mu.co.id', 'pratama.a.nugroho@mu.co.id',
  'yusuf.w.hidayat@mu.co.id', 'muh.fa.hanafid@mu.co.id',
  'muhammad.k.syafan@mu.co.id', 'reghi.ginanjar@abn.mu.co.id',
  'indra.s.gunawan@mu.co.id', 'febri.kurniawan@mu.co.id',
  'erwin.wijaya@mu.co.id', 'mohammad.noor@mu.co.id',
  'rudi.a.lubis@mu.co.id', 'abd.rahman@mu.co.id',
  'retno.n.yulia@mu.co.id', 'randy.e.putra@btg.mu.co.id',
  'reynard.j.sumarandak@mu.co.id', 'sultani.sultani@mu.co.id',
  'aktry.s.husni@plu.mu.co.id', 'esy.susanti@mu.co.id',
  'frismala.hidayah@mu.co.id', 'mkt_staff.mks@mks.mu.co.id',
  'raemra.rh.girsang@mu.co.id', 'rudy.irwansyah@mu.co.id',
  'mkt_staff.mdn@mdn.mu.co.id', 'irwan.irwan@mu.co.id',
  'mkt01_staff.btg@btg.mu.co.id', 'bachry.baharuddin@mu.co.id',
  'irwan@mu.co.id', 'irwan.7445@mu.co.id',
  'pad_staff.mdn@mdn.mu.co.id', 'reddy.sintara@mu.co.id'
];
var EMAIL_DEFAULT_CC_V2_ = [
  'mu_mkt_cat_mgr_ho@mu.co.id', 'mu_snd_ho@mu.co.id',
  'danang.a.romadhoni@mu.co.id', 'rida.firmansyah@mu.co.id',
  'erik.s.manurung@mu.co.id', 'mari.mari@mu.co.id',
  'deny.aryanto@mu.co.id', 'adya.nugraha@mu.co.id',
  'aditya.ramadhan@mu.co.id', 'mfazri@mu.co.id',
  'hsarwono@mu.co.id', 'rini.dianawati@mu.co.id',
  'emawarti@mu.co.id', 'pharjanto@mu.co.id',
  'bogi.hermawan@mu.co.id', 'sanapto@mu.co.id',
  'syaiful.alim@mu.co.id', 'rini.hestrinalia@mu.co.id',
  'indra.hermawan@mu.co.id', 'anda.n.raditiyo@mu.co.id',
  'adhe.nugroho@mu.co.id', 'ngesti.p.rahayu@mu.co.id',
  'mustafa.i.maulana@mu.co.id', 'aliskha.zuhra@mu.co.id',
  'christina.wati@mu.co.id', 'mu_md_manager_ho@mu.co.id',
  'mu_md_ho@mu.co.id', 'mu_md_branch_all@mu.co.id',
  'mu_md_support_ho@mu.co.id', 'mu_mkt_planogram_ho@mu.co.id',
  'admindc_bkl.mdn@mdn.mu.co.id', 'admindc_receiving.abn@abn.mu.co.id',
  'admindc_receiving.bks@bks.mu.co.id', 'admindc_receiving.kdr@kdr.mu.co.id',
  'admindc_receiving.mdo@mdo.mu.co.id', 'admindc_receiving.plu@plu.mu.co.id',
  'admindc_receiving.smd@smd.mu.co.id', 'admindc_receiving.btg@btg.mu.co.id',
  'erfan.novianto@btg.mu.co.id',
  'admindc_receiving.mdn@mdn.mu.co.id', 'admindc_receiving.yga@yga.mu.co.id',
  'admindc_receiving.mks@mks.mu.co.id', 'admindc.sby@sby.mu.co.id',
  'mu_area_manager_bks@mu.co.id', 'mu_area_manager_mdn@mu.co.id',
  'mu_area_manager_btg@mu.co.id', 'mu_area_manager_sby@mu.co.id',
  'mu_area_manager_byl@mu.co.id', 'mu_area_manager_smd@mu.co.id',
  'mu_area_manager_mdo@mu.co.id', 'mu_area_manager_plu@mu.co.id',
  'mu_area_manager_mks@mu.co.id', 'mu_area_manager_kdr@mu.co.id',
  'mu_area_manager_abn@mu.co.id', 'idin.johidin@mu.co.id',
  'm.romli@mu.co.id', 'anton.widiyanto@mu.co.id',
  'anton.widyanto@mu.co.id', 'sukarwanto.sukarwanto@mu.co.id',
  'dhanie.i.yunianto@sby.mu.co.id', 'subchan.wijaya@mu.co.id',
  'ersaf.fitrian@plu.mu.co.id', 'hilman.m.tanjung@plu.mu.co.id',
  'budi.suhelmi@mks.mu.co.id', 'mu_dc_manager_all@mu.co.id',
  'mu_mkt_promotion_ho@mu.co.id', 'mu_mkt_promo_branch@mu.co.id',
  'mu_mkt_promo_coord_branch@mu.co.id', 'dhanie.i.yunianto@mu.co.id',
  'marasonang.siregar@mdn.mu.co.id', 'wahyu.somantri@mu.co.id',
  'firdaus.fajri@btg.mu.co.id', 'maulana.affan@mu.co.id',
  'willy.alex.saputra@mu.co.id',
  'eki.haryono@mdo.mu.co.id', 'irma.rahmadewi@smd.mu.co.id',
  'rustamin.rustamin@mu.co.id', 'nuryanto.nuryanto@mu.co.id',
  'joni.arifin@mu.co.id', 'nicholas.m.sandag@mdo.mu.co.id',
  'andri.prasetiyo@mu.co.id', 'hendra.sucipto@mu.co.id',
  'md_support.ho@mu.co.id', 'angga.erlangga@mu.co.id',
  'fiqri.f.tiras@mu.co.id', 'muhammad.farhan@mu.co.id',
  'mu_katagori_ho@mu.co.id', 'arya.suastana@mu.co.id',
  'admindc_receiving.btg@mu.co.id', 'firdaus.firdaus@mu.co.id',
  'aziz.huzaji@mu.co.id', 'admindc.bks@mu.co.id',
  'rara.g.sari@mu.co.id', 'admin_stock_claim.yga@mu.co.id',
  'officer_rec_dc.yga@mu.co.id', 'erfan.novianto@mu.co.id',
  'admindc.sby@mu.co.id', 'rizal.a.saputro@mu.co.id',
  'Admindc_receiving.abn@mu.co.id', 'Abdul.kodir@mu.co.id',
  'dila.y.abdullah@mu.co.id', 'admin_po.kdr@mu.co.id',
  'admindc_receiving.kdr@mu.co.id', 'dwi.ratwoko@mu.co.id',
  'admin_po.mks@mu.co.id', 'muhammad.kf.nasution@mu.co.id',
  'norisma.sajow@mu.co.id', 'maryani.a.mokodongan@mu.co.id',
  'admin_po.mdo@mu.co.id', 'admindc_receiving.mdo@mu.co.id',
  'desy.i.sadurante@mu.co.id', 'admindc_receiving.mdn@mu.co.id',
  'admin_po.plu@mu.co.id', 'admindc_receiving.plu@mu.co.id',
  'eki.haryono@mu.co.id', 'Muhammad.sadri@mu.co.id',
  'Admindc_receiving.smd@mu.co.id', 'vivi.n.wijayanti@mu.co.id',
  'bambang.j.purnomo@mu.co.id', 'admin_cdc.sby@mu.co.id',
  'rhyzal.d.agungmunandar@mu.co.id', 'fitri.f.dewi@mu.co.id',
  'aldy.kurniawan@mu.co.id', 'erwan.setyawan@mu.co.id',
  'rizaldy.a.muzakky@mu.co.id'
];

function normalizeEmailRecipientsV2_(value, label, required, reserved) {
  if (typeof value !== 'string' || value.length > 15000) {
    throw new Error(label + ' harus berupa teks maksimal 15.000 karakter.');
  }
  var seen = reserved || Object.create(null), recipients = [];
  value.split(/[,\n;]+/).forEach(function(part) {
    var email = String(part || '').trim();
    if (!email) return;
    if (!/^[^\s@,;<>]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(email)) {
      throw new Error('Alamat email tidak valid pada kolom ' + label + ': ' + email);
    }
    var key = email.toLowerCase();
    if (seen[key]) return;
    seen[key] = true;
    recipients.push(email);
  });
  if (required && !recipients.length) throw new Error(label + ' minimal harus memiliki satu alamat email.');
  if (recipients.length > 200) throw new Error(label + ' maksimal memiliki 200 penerima.');
  return recipients;
}

function emailRecipientDefaultsV2_() {
  var to = normalizeEmailRecipientsV2_(EMAIL_DEFAULT_TO_V2_.join('\n'), 'TO', true);
  var reserved = Object.create(null);
  to.forEach(function(email) { reserved[email.toLowerCase()] = true; });
  var cc = normalizeEmailRecipientsV2_(EMAIL_DEFAULT_CC_V2_.join('\n'), 'CC', false, reserved);
  return {to:to, cc:cc};
}

function emailTemplateDefaults_() {
  return {
    subject: 'N+ Final {{promoName}} | Periode {{periodStart}} - {{periodEnd}}',
    body: [
      'Yth. Bapak/Ibu,',
      '',
      'Berikut kami lampirkan file hasil periode setting N+ Final dengan informasi promo sebagai berikut:',
      '',
      'Promo: {{promoName}}',
      'Jenis promo: {{promoType}}',
      'Periode promo: {{periodStart}} s/d {{periodEnd}}',
      'Periode setting Nasional: {{settingPeriodNas}}',
      'Periode setting Titip: {{settingPeriodTitip}}',
      'Jumlah PLU: {{totalPlu}}',
      'Jumlah toko: {{totalToko}}',
      '',
      'Daftar lampiran ({{fileCount}} file):',
      '{{fileList}}',
      '',
      'Mohon dicek dan ditindaklanjuti. Terima kasih.'
    ].join('\n')
  };
}

function validateEmailTemplate_(subject, body) {
  if (typeof subject !== 'string' || typeof body !== 'string') return 'Subject dan isi email wajib berupa teks.';
  subject = subject.trim();
  body = body.trim();
  if (!subject || subject.length > 250) return 'Subject wajib diisi dan maksimal 250 karakter.';
  if (!body || body.length > 20000) return 'Isi email wajib diisi dan maksimal 20.000 karakter.';
  var tokens = (subject + '\n' + body).match(/\{\{[^{}]*\}\}/g) || [];
  var unknown = [];
  tokens.forEach(function (token) {
    var key = token.slice(2, -2).trim();
    if (EMAIL_TEMPLATE_VARIABLES_.indexOf(key) < 0 && unknown.indexOf(token) < 0) unknown.push(token);
  });
  if (unknown.length) return 'Variabel template tidak dikenal: ' + unknown.join(', ');
  return '';
}

function readSavedEmailTemplate_(ss) {
  var sh = ss.getSheetByName(SHEET_EMAIL_TEMPLATE);
  if (!sh || sh.getLastRow() < 2) return null;
  var values = sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues();
  var saved = {};
  values.forEach(function (row) { saved[String(row[0] || '').toUpperCase()] = String(row[1] == null ? '' : row[1]); });
  if (!saved.SUBJECT || !saved.BODY) return null;
  return { subject: saved.SUBJECT, body: saved.BODY };
}

function getEmailTemplate() {
  try {
    var ss = getDb_();
    var defaults = emailTemplateDefaults_();
    var saved = readSavedEmailTemplate_(ss);
    return {
      success: true,
      subject: saved ? saved.subject : defaults.subject,
      body: saved ? saved.body : defaults.body,
      isCustom: !!saved,
      defaults: defaults,
      variables: EMAIL_TEMPLATE_VARIABLES_,
      recipients:emailRecipientDefaultsV2_()
    };
  } catch (err) {
    return friendlyError_('getEmailTemplate', err);
  }
}

function saveEmailTemplate(subject, body) {
  try {
    var problem = validateEmailTemplate_(subject, body);
    if (problem) return { success: false, message: problem };
    subject = subject.trim();
    body = body.trim();
    var user = getCurrentUser_('Dashboard User');
    withLock_(function () {
      var ss = getDb_();
      var sh = ensureSheetWithHeaders_(ss, SHEET_EMAIL_TEMPLATE, ['Key', 'Value', 'UpdatedAt', 'UpdatedBy']);
      var stamp = nowIso_();
      // Format teks agar isi yang diawali "=", "+" atau "-" tidak dibaca sebagai formula.
      sh.getRange(2, 2, 2, 1).setNumberFormat('@');
      sh.getRange(2, 1, 2, 4).setValues([
        ['SUBJECT', subject, stamp, user],
        ['BODY', body, stamp, user]
      ]);
    });
    return { success: true, message: 'Template email disimpan dan berlaku untuk semua user.' };
  } catch (err) {
    return friendlyError_('saveEmailTemplate', err);
  }
}

function createFinalEmailDraft(projectId, subject, body, files, to, cc) {
  try {
    projectId = String(projectId || '').trim();
    if (!projectId || projectId.length > 200) return { success: false, message: 'Project tidak valid.' };
    var templateProblem = validateEmailTemplate_(subject, body);
    if (templateProblem) return { success: false, message: templateProblem };
    if (!Array.isArray(files) || files.length !== EMAIL_DRAFT_MAX_ATTACHMENTS_) {
      return { success: false, message: 'Draft harus memiliki empat file Excel: Nasional High, Middle, Low, dan Titip.' };
    }
    var defaults = emailRecipientDefaultsV2_();
    var toRecipients = normalizeEmailRecipientsV2_(
      to === undefined || to === null ? defaults.to.join('\n') : to,
      'TO', true
    );
    var reservedRecipients = Object.create(null);
    toRecipients.forEach(function(email) { reservedRecipients[email.toLowerCase()] = true; });
    var ccRecipients = normalizeEmailRecipientsV2_(
      cc === undefined || cc === null ? defaults.cc.join('\n') : cc,
      'CC', false, reservedRecipients
    );

    var ss = getDb_();
    var found = findProjectRow_(ss, projectId);
    if (!found) return { success: false, message: 'Project tidak ditemukan.' };

    var attachments = [], totalBytes = 0, allowedNames = {};
    files.forEach(function (file) {
      if (!file || typeof file.name !== 'string' || typeof file.base64 !== 'string') {
        throw new Error('Data lampiran tidak valid.');
      }
      var name = file.name.trim();
      if (!/^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,179}\.xlsx$/i.test(name) || name.indexOf('..') >= 0) {
        throw new Error('Nama file lampiran tidak valid.');
      }
      if (allowedNames[name.toLowerCase()]) throw new Error('Nama file lampiran harus unik.');
      allowedNames[name.toLowerCase()] = true;
      if (!file.base64 || file.base64.length > Math.ceil(EMAIL_DRAFT_MAX_BYTES_ * 4 / 3) + 8 ||
          !/^[A-Za-z0-9+/]+={0,2}$/.test(file.base64)) {
        throw new Error('Isi file lampiran tidak valid atau terlalu besar.');
      }
      var bytes = Utilities.base64Decode(file.base64);
      totalBytes += bytes.length;
      if (totalBytes > EMAIL_DRAFT_MAX_BYTES_) throw new Error('Total lampiran melebihi batas aman 20 MB.');
      attachments.push(Utilities.newBlob(bytes, EMAIL_DRAFT_MIME_TYPE_, name));
    });

    var options = {attachments:attachments};
    if (ccRecipients.length) options.cc = ccRecipients.join(',');
    var draft = GmailApp.createDraft(toRecipients.join(','), subject.trim(), body.trim(), options);
    var mailbox = Session.getActiveUser().getEmail() || '';
    var messageId = draft.getMessageId();
    var draftUrl = 'https://mail.google.com/mail/' +
      (mailbox ? '?authuser=' + encodeURIComponent(mailbox) : '') +
      '#drafts' + (messageId ? '?compose=' + encodeURIComponent(messageId) : '');
    return {
      success: true,
      mailbox: mailbox,
      attachmentCount: attachments.length,
      recipientCount:{to:toRecipients.length,cc:ccRecipients.length},
      draftUrl: draftUrl
    };
  } catch (err) {
    return friendlyError_('createFinalEmailDraft', err);
  }
}

// =====================================================================
// END WORKBOOK FLOW V4 OUTPUT BUILDERS
// =====================================================================

// =====================================================================
// SAVE V7 — CHUNKED / TRANSACTIONAL SNAPSHOT SAVE
// =====================================================================
// Manual Save used to send every Store×PLU object in one RPC and then build
// every workbook-style output before responding. On large projects that could
// take longer than the old 60-second client watchdog, producing a false
// "Request Save tidak mendapat respons" message even while Apps Script was
// still working.
//
// V7 fixes that in two ways:
// 1) client sends compact rows in small chunks to a staging sheet;
// 2) the normalized project snapshot is committed first and responds quickly;
//    expensive CALC / ALL / NAS / TITIP workbook views are refreshed by a
//    separate non-blocking RPC after the Save is already confirmed.
// =====================================================================

var SAVE_V7_PROP_PREFIX_ = 'NPLUS_SAVE_V7_';
var SAVE_V7_CHUNK_SIZE_ = 600;
var SAVE_V7_MAX_AGE_MS_ = 6 * 60 * 60 * 1000;

function calculationMetaSheetNameV50_(projectId) {
  return projectOutputSheetNameV2_('CALC_META', projectId);
}

function writeCalculationMetaV50_(ss, projectId, compactRows) {
  var name = calculationMetaSheetNameV50_(projectId);
  var sh = findSheetV2_(ss, name);
  if (!sh) sh = ss.insertSheet(name);
  sh.clearContents();

  var now = nowIso_();
  var rows = (compactRows || []).map(function (row) {
    row = row || [];
    return [
      String(projectId || ''), String(row[0] || ''), String(row[1] || ''),
      String(row[2] || ''), row[3] || '',
      row[4] === null || row[4] === undefined ? '' : row[4],
      row[5] === null || row[5] === undefined ? '' : row[5],
      row[6] === null || row[6] === undefined ? '' : row[6],
      now
    ];
  });
  var output = [CALC_META_HEADERS_V50_].concat(rows);
  if (sh.getMaxColumns() < CALC_META_HEADERS_V50_.length) {
    sh.insertColumnsAfter(sh.getMaxColumns(), CALC_META_HEADERS_V50_.length - sh.getMaxColumns());
  }
  if (sh.getMaxRows() < output.length) {
    sh.insertRowsAfter(sh.getMaxRows(), output.length - sh.getMaxRows());
  }
  sh.getRange(1, 1, output.length, CALC_META_HEADERS_V50_.length).setValues(output);
  sh.setFrozenRows(1);
  return { sheetName:name, rows:rows.length };
}

function readCalculationMetaV50_(ss, projectId) {
  var liteSheetV60_ = ss.getSheetByName(String(projectId || ''));
  if (liteSheetV60_ && isProjectLiteV60_(liteSheetV60_)) {
    return readProjectLiteMetaV60_(liteSheetV60_, projectId);
  }
  var sh = findSheetV2_(ss, calculationMetaSheetNameV50_(projectId));
  var byBranchPlu = {}, byPlu = {};
  if (!sh || sh.getLastRow() <= 1) return { rows:[], byBranchPlu:byBranchPlu, byPlu:byPlu };
  var values = sh.getRange(1, 1, sh.getLastRow(), Math.min(sh.getLastColumn(), CALC_META_HEADERS_V50_.length)).getValues();
  var header = values[0].map(String), index = {};
  header.forEach(function (name, i) { index[name] = i; });
  var rows = [];
  values.slice(1).forEach(function (row) {
    var item = {
      branch:String(row[index.Branch] || ''), targetBranch:String(row[index.TargetBranch] || ''),
      plu:String(row[index.PLU] || ''), product:row[index.Product] || '',
      targetQty:row[index.TargetQty] === '' ? null : Number(row[index.TargetQty]),
      targetOgm:row[index.TargetOGM] === '' ? null : Number(row[index.TargetOGM]),
      c2:row[index.C2] === '' ? null : Number(row[index.C2])
    };
    if (!item.branch || !item.plu) return;
    rows.push(item);
    byBranchPlu[normV2_(item.branch) + '||' + item.plu] = item;
    if (!byPlu[item.plu]) byPlu[item.plu] = { plu:item.plu, product:item.product, targetOgm:null, targetOgmByBranch:{}, c2:item.c2 };
    var product = byPlu[item.plu];
    if (product.c2 === null && item.c2 !== null) product.c2 = item.c2;
    if (item.targetOgm !== null && Number.isFinite(item.targetOgm)) {
      if (product.targetOgm === null) product.targetOgm = 0;
      product.targetOgm += item.targetOgm;
      product.targetOgmByBranch[normV2_(item.targetBranch || item.branch)] = item.targetOgm;
    }
  });
  return { rows:rows, byBranchPlu:byBranchPlu, byPlu:byPlu };
}

function enrichMinimalRecordsFromCalculationMetaV50_(ss, projectId, records) {
  var meta = readCalculationMetaV50_(ss, projectId);
  (records || []).forEach(function (record) {
    var item = meta.byBranchPlu[normV2_(record.branch) + '||' + String(record.plu || '')];
    if (!item) return;
    if (record.targetQtyCabang === '' || record.targetQtyCabang === null || record.targetQtyCabang === undefined) record.targetQtyCabang = item.targetQty;
    if (record.targetOgm === '' || record.targetOgm === null || record.targetOgm === undefined) record.targetOgm = item.targetOgm;
    if (record.c2 === '' || record.c2 === null || record.c2 === undefined) record.c2 = item.c2;
    if (!record.targetBranch) record.targetBranch = item.targetBranch;
    if (!record.product) record.product = item.product;
  });
  return meta;
}

function saveV7SessionKey_(token) {
  return SAVE_V7_PROP_PREFIX_ + String(token || '');
}

function readSaveV7Session_(token) {
  var raw = PropertiesService.getScriptProperties().getProperty(saveV7SessionKey_(token));
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}

function writeSaveV7Session_(token, session) {
  PropertiesService.getScriptProperties().setProperty(saveV7SessionKey_(token), JSON.stringify(session || {}));
}

function deleteSaveV7Session_(token) {
  PropertiesService.getScriptProperties().deleteProperty(saveV7SessionKey_(token));
}

function saveV54FolderName_(token) {
  return '_SAVE_TRANSFER_V54_' + String(token || '').replace(/[^A-Za-z0-9_-]/g, '');
}

function findSaveV54Folder_(projectId, token) {
  var projectFolder = calculationProjectFolderV48_(projectId);
  var folders = projectFolder.getFoldersByName(saveV54FolderName_(token));
  return folders.hasNext() ? folders.next() : null;
}

function deleteSaveV54Storage_(ss, session) {
  if (!session) return;
  if (session.storageKind === 'DRIVE_V54') {
    var folder = findSaveV54Folder_(session.projectId, session.token);
    if (folder) folder.setTrashed(true);
    return;
  }
  if (session.sheetName) {
    var sh = findSheetV2_(ss, session.sheetName);
    if (sh) ss.deleteSheet(sh);
  }
}

function cleanupSaveV7Sessions_(ss, projectId) {
  var props = PropertiesService.getScriptProperties();
  var all = props.getProperties();
  var now = Date.now();
  Object.keys(all).forEach(function(key) {
    if (key.indexOf(SAVE_V7_PROP_PREFIX_) !== 0) return;
    var session = null;
    try { session = JSON.parse(all[key]); } catch (e) { session = null; }
    var stale = !session || !session.createdAtMs || (now - Number(session.createdAtMs) > SAVE_V7_MAX_AGE_MS_);
    var sameProject = session && String(session.projectId || '') === String(projectId || '');
    if (!stale && !sameProject) return;
    try {
      deleteSaveV54Storage_(ss, session);
    } catch (deleteErr) {
      Logger.log('cleanupSaveV7Sessions_ sheet cleanup: ' + deleteErr.message);
    }
    try { props.deleteProperty(key); } catch (propErr) {}
  });

  // A failed legacy begin call could create `_SAVE_*` and then fail while
  // expanding its rows, before its ScriptProperty was written. Such orphan
  // sheets permanently consume workbook cells and can make every later Save
  // hit the 20-million-cell limit. Preserve only staging sheets referenced by
  // a still-active session.
  var activeSheetNames = {};
  var remaining = props.getProperties();
  Object.keys(remaining).forEach(function (key) {
    if (key.indexOf(SAVE_V7_PROP_PREFIX_) !== 0) return;
    try {
      var live = JSON.parse(remaining[key]);
      if (live && live.sheetName) activeSheetNames[String(live.sheetName)] = true;
    } catch (e) {}
  });
  ss.getSheets().slice().forEach(function (sh) {
    var name = String(sh.getName() || '');
    if (name.indexOf('_SAVE_') !== 0 || activeSheetNames[name]) return;
    try { ss.deleteSheet(sh); } catch (e) { Logger.log('cleanup orphan Save sheet: ' + e.message); }
  });
}

function beginProjectSnapshotSaveV7(projectId, totalRecords, userName) {
  try {
    if (!projectId) return { success:false, message:'Project ID wajib diisi.' };
    totalRecords = Number(totalRecords) || 0;
    if (totalRecords <= 0) return { success:false, message:'Tidak ada record untuk disimpan.' };

    return withLock_(function() {
      var ss = getDb_(true);
      var found = findProjectRow_(ss, projectId);
      if (!found) return { success:false, message:'Project tidak ditemukan.' };
      if (String(found.data.finalStatus || '') === 'LOCKED' || String(found.data.projectStage || '') === 'FINALIZED' || String(found.data.projectStage || '') === 'EXPORTED') {
        return { success:false, message:'Project sudah FINALIZED/EXPORTED. Snapshot dan adjustment dikunci.' };
      }

      cleanupSaveV7Sessions_(ss, projectId);

      setLiteSaveProgressV65_(projectId,{stage:'BEGIN_CREATE_STAGING',stageLabel:liteSaveStageLabelV65_('BEGIN_CREATE_STAGING'),percent:4,message:'Menyiapkan folder staging Drive...'});
      var token = Utilities.getUuid();
      var projectFolder = calculationProjectFolderV48_(projectId);
      var stagingFolder = projectFolder.createFolder(saveV54FolderName_(token));
      stagingFolder.createFile(Utilities.newBlob(JSON.stringify({
        version:'SAVE_TRANSFER_V54', projectId:String(projectId), token:token,
        totalRecords:totalRecords, createdAt:nowIso_()
      }), 'application/json', '_MANIFEST.json'));

      var now = nowIso_();
      var session = {
        token: token,
        projectId: String(projectId),
        storageKind: 'DRIVE_V54',
        totalRecords: totalRecords,
        createdAt: now,
        createdAtMs: Date.now(),
        updatedAt: now,
        writtenUntil: 0,
        fieldKeys: [],
        user: getCurrentUser_(userName)
      };
      writeSaveV7Session_(token, session);

      setLiteSaveProgressV65_(projectId,{stage:'BEGIN_READY',stageLabel:liteSaveStageLabelV65_('BEGIN_READY'),percent:6,message:'Staging Drive siap. Mulai upload baseline.',processed:0,total:totalRecords});

      return {
        success:true,
        implementationVersion:LITE_SAVE_IMPL_V65_,
        saveToken:token,
        chunkSize:SAVE_V7_CHUNK_SIZE_,
        totalRecords:totalRecords
      };
    });
  } catch (err) {
    return friendlyError_('beginProjectSnapshotSaveV7', err);
  }
}

function compactChunkToRecordRowsV7_(fieldKeys, compactRows, now, user) {
  if (!Array.isArray(fieldKeys) || !fieldKeys.length) throw new Error('Field key snapshot kosong.');
  if (!Array.isArray(compactRows) || !compactRows.length) return [];

  var allowed = {};
  RECORD_FIELD_KEYS.forEach(function(k) { allowed[k] = true; });
  var index = {}, outputKeys = [];
  fieldKeys.forEach(function(k, i) {
    k = String(k || '');
    if (allowed[k] && index[k] === undefined) { index[k] = i; outputKeys.push(k); }
  });
  if (index.recordId === undefined) throw new Error('Field RecordID tidak ditemukan pada snapshot.');

  ['formulaVersion', 'ruleVersion', 'updatedAt', 'updatedBy'].forEach(function(k) {
    if (outputKeys.indexOf(k) === -1) outputKeys.push(k);
  });

  var rows = compactRows.map(function(values) {
    var obj = {};
    outputKeys.forEach(function(k) {
      if (index[k] !== undefined) obj[k] = values[index[k]];
    });
    obj.updatedAt = now;
    obj.updatedBy = user;
    obj.formulaVersion = obj.formulaVersion || FORMULA_VERSION_V2;
    obj.ruleVersion = obj.ruleVersion || RULE_VERSION_V2;
    if (obj.nPlusAdjusted === undefined || obj.nPlusAdjusted === '') {
      obj.nPlusAdjusted = obj.nPlusAfterReview === '' || obj.nPlusAfterReview === undefined ? obj.nPlusCalculated : obj.nPlusAfterReview;
    }
    if (obj.originalNPlusFinal === undefined || obj.originalNPlusFinal === '') obj.originalNPlusFinal = obj.nPlusCalculated;
    if (obj.preSndNPlusFinal === undefined || obj.preSndNPlusFinal === '') obj.preSndNPlusFinal = obj.nPlusAfterReview;
    return outputKeys.map(function(k) {
      var value = obj[k];
      return value === undefined || value === null ? '' : value;
    });
  });
  return { fieldKeys:outputKeys, rows:rows };
}

function appendProjectSnapshotChunkV7(projectId, saveToken, offset, fieldKeys, compactRows, userName) {
  try {
    offset = Number(offset) || 0;
    if (offset < 0) return { success:false, message:'Offset Save tidak valid.' };
    if (!Array.isArray(compactRows) || !compactRows.length) return { success:false, message:'Chunk Save kosong.' };

    return withLock_(function() {
      var ss = getDb_(true);
      var session = readSaveV7Session_(saveToken);
      if (!session || String(session.projectId) !== String(projectId)) {
        return { success:false, message:'Sesi Save tidak ditemukan atau sudah kedaluwarsa. Klik Save lagi.' };
      }
      if (offset + compactRows.length > Number(session.totalRecords || 0)) {
        return { success:false, message:'Chunk Save melebihi jumlah record snapshot.' };
      }

      var driveStaging = session.storageKind === 'DRIVE_V54';
      var stagingFolder = driveStaging ? findSaveV54Folder_(projectId, saveToken) : null;
      var sh = driveStaging ? null : findSheetV2_(ss, session.sheetName);
      if (driveStaging && !stagingFolder) return { success:false, message:'Folder staging Save tidak ditemukan. Klik Save lagi.' };
      if (!driveStaging && !sh) return { success:false, message:'Staging Save tidak ditemukan. Klik Save lagi.' };
      if (driveStaging && offset !== Number(session.writtenUntil || 0)) {
        return { success:false, message:'Urutan chunk Save tidak sesuai. Klik Save lagi.' };
      }

      var user = getCurrentUser_(userName || session.user);
      var packed = compactChunkToRecordRowsV7_(fieldKeys, compactRows, session.createdAt || nowIso_(), user);
      var arrays = packed.rows;
      if (!session.fieldKeys || !session.fieldKeys.length) {
        session.fieldKeys = packed.fieldKeys.slice();
        if (!driveStaging) {
          if (sh.getMaxColumns() < session.fieldKeys.length) {
            sh.insertColumnsAfter(sh.getMaxColumns(), session.fieldKeys.length - sh.getMaxColumns());
          }
          sh.getRange(1, 1, 1, session.fieldKeys.length).setValues([session.fieldKeys]);
        }
      } else if (JSON.stringify(session.fieldKeys) !== JSON.stringify(packed.fieldKeys)) {
        return { success:false, message:'Struktur field Save berubah di tengah proses. Klik Save lagi.' };
      }
      if (driveStaging) {
        var chunkName = 'ROWS_' + ('000000000' + offset).slice(-9) + '.json';
        var oldFiles = stagingFolder.getFilesByName(chunkName);
        while (oldFiles.hasNext()) oldFiles.next().setTrashed(true);
        stagingFolder.createFile(Utilities.newBlob(JSON.stringify({
          offset:offset, count:arrays.length, rows:arrays
        }), 'application/json', chunkName));
      } else {
        if (sh.getMaxRows() < offset + arrays.length + 1) {
          sh.insertRowsAfter(sh.getMaxRows(), offset + arrays.length + 1 - sh.getMaxRows());
        }
        sh.getRange(offset + 2, 1, arrays.length, session.fieldKeys.length).setValues(arrays);
      }

      session.writtenUntil = Math.max(Number(session.writtenUntil || 0), offset + arrays.length);
      session.updatedAt = nowIso_();
      writeSaveV7Session_(saveToken, session);

      return {
        success:true,
        saved:arrays.length,
        writtenUntil:session.writtenUntil,
        totalRecords:session.totalRecords
      };
    });
  } catch (err) {
    return friendlyError_('appendProjectSnapshotChunkV7', err);
  }
}

function stageProjectCalculationMetaV50(projectId, saveToken, compactRows) {
  try {
    if (!Array.isArray(compactRows)) return {success:false,message:'Data kalkulasi tidak valid.'};
    return withLock_(function() {
      var ss=getDb_(true),session=readSaveV7Session_(saveToken);
      if(!session||String(session.projectId)!==String(projectId))return{success:false,message:'Proses Save sudah kedaluwarsa. Coba Save kembali.'};
      var driveStaging=session.storageKind==='DRIVE_V54';
      var folder=driveStaging?findSaveV54Folder_(projectId,saveToken):null;
      var sh=driveStaging?null:findSheetV2_(ss,session.sheetName);
      if(driveStaging&&!folder)return{success:false,message:'Folder staging Save tidak ditemukan.'};
      if(!driveStaging&&!sh)return{success:false,message:'Staging Save tidak ditemukan.'};
      var startRow=Number(session.totalRecords||0)+3,width=7;
      var normalizedMeta=compactRows.map(function(row){
        var out=(row||[]).slice(0,width);while(out.length<width)out.push('');return out;
      });
      if(driveStaging){
        var old=folder.getFilesByName('_CALC_META.json');while(old.hasNext())old.next().setTrashed(true);
        folder.createFile(Utilities.newBlob(JSON.stringify(normalizedMeta),'application/json','_CALC_META.json'));
      }else{
        if(sh.getMaxColumns()<width)sh.insertColumnsAfter(sh.getMaxColumns(),width-sh.getMaxColumns());
        if(sh.getMaxRows()<startRow+compactRows.length)sh.insertRowsAfter(sh.getMaxRows(),startRow+compactRows.length-sh.getMaxRows());
        if(compactRows.length)sh.getRange(startRow,1,compactRows.length,width).setValues(normalizedMeta);
      }
      session.calculationMetaStartRow=startRow;
      session.calculationMetaCount=compactRows.length;
      writeSaveV7Session_(saveToken,session);
      return{success:true,rows:compactRows.length};
    });
  } catch(err){return friendlyError_('stageProjectCalculationMetaV50',err);}
}

function appendAuditEntriesBulkV7_(ss, projectId, auditEntries, user, now) {
  if (!Array.isArray(auditEntries) || !auditEntries.length) return 0;
  var rows = [];
  auditEntries.forEach(function(entry) {
    if (!entry) return;
    rows.push(auditEntryToRow_(entry, {
      timestamp: entry.timestamp || now, projectId: projectId, user: user,
      delta: entry.delta === undefined || entry.delta === null ? (entry.adjustment === undefined || entry.adjustment === null ? '' : entry.adjustment) : entry.delta,
      formulaVersion: FORMULA_VERSION_V2, ruleVersion: RULE_VERSION_V2
    }));
  });
  if (!rows.length) return 0;
  var sh = ensureAuditSchema_(ss);
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, AUDIT_HEADERS.length).setValues(rows);
  return rows.length;
}

function snapshotColumnRunsV50_(fieldKeys, targetHeaderMap) {
  var runs = [];
  (fieldKeys || []).forEach(function (key, sourceIndex) {
    var headerIndex = RECORD_FIELD_KEYS.indexOf(key);
    if (headerIndex < 0) return;
    var header = RECORD_HEADERS[headerIndex];
    var targetIndex = targetHeaderMap[header];
    if (targetIndex === undefined) return;
    var last = runs.length ? runs[runs.length - 1] : null;
    if (last && last.sourceStart + last.width === sourceIndex && last.targetStart + last.width === targetIndex) {
      last.width++;
    } else {
      runs.push({ sourceStart:sourceIndex, targetStart:targetIndex, width:1 });
    }
  });
  return runs;
}

function readSaveV54Chunk_(folder, offset) {
  var name = 'ROWS_' + ('000000000' + Number(offset || 0)).slice(-9) + '.json';
  var files = folder.getFilesByName(name);
  if (!files.hasNext()) throw new Error('Chunk staging Save tidak ditemukan pada offset ' + offset + '.');
  var data = JSON.parse(files.next().getBlob().getDataAsString('UTF-8'));
  if (Number(data.offset) !== Number(offset) || !Array.isArray(data.rows) || Number(data.count) !== data.rows.length) {
    throw new Error('Chunk staging Save rusak pada offset ' + offset + '.');
  }
  return data.rows;
}

function finishProjectSnapshotSaveV7(projectId, saveToken, totalRecords, auditEntries, userName) {
  var committed = false;
  try {
    totalRecords = Number(totalRecords) || 0;
    if (!projectId || !saveToken || totalRecords <= 0) return { success:false, message:'Parameter commit Save tidak lengkap.' };

    return withLock_(function() {
      var ss = getDb_(true);
      var session = readSaveV7Session_(saveToken);
      if (!session || String(session.projectId) !== String(projectId)) {
        return { success:false, message:'Sesi Save tidak ditemukan atau sudah kedaluwarsa. Klik Save lagi.' };
      }
      if (Number(session.totalRecords || 0) !== totalRecords) {
        return { success:false, message:'Jumlah record commit tidak sama dengan sesi Save.' };
      }

      var found = findProjectRow_(ss, projectId);
      if (!found) return { success:false, message:'Project tidak ditemukan.' };
      if (String(found.data.finalStatus || '') === 'LOCKED' || String(found.data.projectStage || '') === 'FINALIZED' || String(found.data.projectStage || '') === 'EXPORTED') {
        return { success:false, message:'Project sudah FINALIZED/EXPORTED. Snapshot dan adjustment dikunci.' };
      }

      var driveStaging = session.storageKind === 'DRIVE_V54';
      var stagingFolder = driveStaging ? findSaveV54Folder_(projectId, saveToken) : null;
      var staging = driveStaging ? null : findSheetV2_(ss, session.sheetName);
      if (driveStaging && !stagingFolder) return { success:false, message:'Folder staging Save tidak ditemukan.' };
      if (!driveStaging && !staging) return { success:false, message:'Staging Save tidak ditemukan.' };
      if (Number(session.writtenUntil || 0) < totalRecords) {
        return { success:false, message:'Data Save belum lengkap: ' + Number(session.writtenUntil || 0) + ' / ' + totalRecords + ' data.' };
      }

      var stagedFieldKeys = Array.isArray(session.fieldKeys) ? session.fieldKeys : [];
      var recordIdIndex = stagedFieldKeys.indexOf('recordId');
      if (recordIdIndex < 0) return {success:false,message:'Field RecordID tidak ditemukan pada staging Save.'};

      // Verify RecordID exists for every staged record before touching the
      // current project snapshot.
      if (driveStaging) {
        for (var verifyOffset = 0; verifyOffset < totalRecords; verifyOffset += SAVE_V7_CHUNK_SIZE_) {
          var verifyRows = readSaveV54Chunk_(stagingFolder, verifyOffset);
          var expectedCount = Math.min(SAVE_V7_CHUNK_SIZE_, totalRecords - verifyOffset);
          if (verifyRows.length !== expectedCount) {
            return {success:false,message:'Verifikasi snapshot gagal: jumlah record chunk '+verifyOffset+' tidak sesuai.'};
          }
          for (var verifyIndex = 0; verifyIndex < verifyRows.length; verifyIndex++) {
            if (!String(verifyRows[verifyIndex][recordIdIndex] || '').trim()) {
              return {success:false,message:'Verifikasi snapshot gagal pada record ke-'+(verifyOffset+verifyIndex+1)+': RecordID kosong.'};
            }
          }
        }
      } else {
        var ids = staging.getRange(2, recordIdIndex + 1, totalRecords, 1).getDisplayValues();
        for (var i = 0; i < ids.length; i++) {
          if (!String(ids[i][0] || '').trim()) {
            return { success:false, message:'Verifikasi snapshot gagal pada record ke-' + (i + 1) + ': RecordID kosong.' };
          }
        }
      }

      var target = ensureRecordSchema_(ss, projectId);
      if (target.getMaxRows() < totalRecords + 1) {
        target.insertRowsAfter(target.getMaxRows(), totalRecords + 1 - target.getMaxRows());
      }
      if (target.getMaxColumns() < RECORD_HEADERS.length) {
        target.insertColumnsAfter(target.getMaxColumns(), RECORD_HEADERS.length - target.getMaxColumns());
      }

      var oldCount = Math.max(0, target.getLastRow() - 1);
      if (oldCount > 0) {
        target.getRange(2, 1, oldCount, Math.min(RECORD_HEADERS.length, target.getLastColumn())).clearContent();
      }
      var targetHeaderMap = headerIndexMap_(target);
      var runs = snapshotColumnRunsV50_(stagedFieldKeys, targetHeaderMap);
      if (!runs.length) return {success:false,message:'Tidak ada field snapshot yang dapat ditulis.'};
      if (driveStaging) {
        for (var writeOffset = 0; writeOffset < totalRecords; writeOffset += SAVE_V7_CHUNK_SIZE_) {
          var stagedRows = readSaveV54Chunk_(stagingFolder, writeOffset);
          runs.forEach(function(run) {
            var values = stagedRows.map(function(row) {
              return row.slice(run.sourceStart, run.sourceStart + run.width);
            });
            target.getRange(writeOffset + 2, run.targetStart + 1, values.length, run.width).setValues(values);
          });
        }
      } else {
        runs.forEach(function(run) {
          staging.getRange(2, run.sourceStart + 1, totalRecords, run.width)
            .copyTo(target.getRange(2, run.targetStart + 1, totalRecords, run.width), SpreadsheetApp.CopyPasteType.PASTE_VALUES, false);
        });
      }
      SpreadsheetApp.flush();
      committed = true;

      var warnings = [];
      try {
        var stagedCalculationMetaV50_=[];
        if(Number(session.calculationMetaCount||0)>0){
          if(driveStaging){
            var metaFiles=stagingFolder.getFilesByName('_CALC_META.json');
            if(!metaFiles.hasNext())throw new Error('Metadata Calculation staging tidak ditemukan.');
            stagedCalculationMetaV50_=JSON.parse(metaFiles.next().getBlob().getDataAsString('UTF-8'));
          }else{
            stagedCalculationMetaV50_=staging.getRange(Number(session.calculationMetaStartRow),1,Number(session.calculationMetaCount),7).getValues();
          }
        }
        writeCalculationMetaV50_(ss, projectId, stagedCalculationMetaV50_);
      } catch (metaErr) {
        warnings.push('Project tersimpan, tetapi informasi Target Qty/Target OGM belum lengkap: ' + metaErr.message);
      }
      var user = getCurrentUser_(userName || session.user);
      var now = nowIso_();
      var auditCount = 0;
      try {
        auditCount = appendAuditEntriesBulkV7_(ss, projectId, auditEntries || [], user, now);
      } catch (auditErr) {
        warnings.push('Snapshot tersimpan, tetapi audit tambahan gagal ditulis: ' + auditErr.message);
      }

      var updated = null;
      try {
        var summary = recomputeProjectSummary_(ss, projectId);
        updated = updateProjectRowV2_(ss, projectId, Object.assign({}, summary, {
          status: summary.derivedStatus,
          projectStage: summary.derivedStatus,
          formulaVersion: FORMULA_VERSION_V2,
          ruleVersion: RULE_VERSION_V2
        }), user);
        SpreadsheetApp.flush();
      } catch (summaryErr) {
        warnings.push('Snapshot tersimpan, tetapi summary project belum ter-refresh: ' + summaryErr.message);
        var refetch = findProjectRow_(ss, projectId);
        updated = refetch ? refetch.data : null;
      }

      try { deleteSaveV54Storage_(ss, session); } catch (deleteErr) { warnings.push('Pembersihan file sementara belum selesai.'); }
      deleteSaveV7Session_(saveToken);

      return {
        success:true,
        committed:true,
        count:totalRecords,
        auditCount:auditCount,
        lastUpdated:now,
        warnings:warnings,
        project:jsonSafeForClient_(updated)
      };
    });
  } catch (err) {
    // If commit already happened, never tell the client that the data itself
    // was lost. This avoids duplicate manual saves caused by a post-commit
    // metadata/output error.
    if (committed) {
      return {
        success:true,
        committed:true,
        count:Number(totalRecords) || 0,
        warnings:['Snapshot sudah tersimpan, tetapi proses setelah commit mengalami error: ' + (err && err.message ? err.message : String(err))]
      };
    }
    return friendlyError_('finishProjectSnapshotSaveV7', err);
  }
}

function abortProjectSnapshotSaveV7(projectId, saveToken) {
  try {
    return withLock_(function() {
      var ss = getDb_(true);
      var session = readSaveV7Session_(saveToken);
      if (session && String(session.projectId) === String(projectId)) {
        try { deleteSaveV54Storage_(ss, session); } catch (e) {}
        deleteSaveV7Session_(saveToken);
      }
      return { success:true };
    });
  } catch (err) {
    return friendlyError_('abortProjectSnapshotSaveV7', err);
  }
}

function syncWorkbookViewsAfterSaveV7(projectId, userName) {
  try {
    if (!projectId) return { success:false, message:'Project ID wajib diisi.' };

    // IMPORTANT: no global ScriptLock here. This is a derived/read-only-style
    // workbook refresh on dedicated CALC_* sheets after the snapshot has already
    // committed. Holding ScriptLock during this expensive step caused
    // Run Consolidation to time out while waiting for the same lock.
    var ss = getDb_();
    var found = findProjectRow_(ss, projectId);
    if (!found) return { success:false, message:'Project tidak ditemukan.' };

    var data = getProjectRecordsV2_(ss, projectId);
    var rows = data.rows || [];
    if (!rows.length) return { success:false, message:'Belum ada snapshot record.' };

    // Save is responsible only for the project snapshot + CALC branch views.
    // ALL / NAS / TITIP are created only by Run Consolidation.
    var calcSheets = writeBranchCalculationSheetsV4_(ss, projectId, rows);
    SpreadsheetApp.flush();

    return jsonSafeForClient_({
      success:true,
      calculationSheets:calcSheets,
      consolidation:null,
      syncedAt:nowIso_(),
      user:getCurrentUser_(userName)
    });
  } catch (err) {
    return friendlyError_('syncWorkbookViewsAfterSaveV8', err);
  }
}

// =====================================================================
// END SAVE V7
// =====================================================================

// V8 client pairing note: source-file base64 helper / save archive isolation lives in Index.html.


// =====================================================================
// V16 — PRODUCT ANOMALY REVIEW / LOWER-BOUND ENGINE
// =====================================================================
// Business behavior implemented here:
// 1) UPPER limit is WARNING ONLY. It never changes N+ automatically.
// 2) LOWER limit may alter the calculated value at Branch+PLU group level.
// 3) C2 packaging pattern warning accepts exactly 1/4 C2, 1/2 C2,
//    1x C2, 2x C2, 3x C2, ... (0 is treated as neutral/no warning).
// 4) TAG and BUYER remain warning/review signals; no automatic adjustment.
// 5) RULE_CATEGORY_PROMO is the normalized upper-rule source. If the legacy
//    ADJUST N+ FINAL contains the same rule, it is accepted. If both sources
//    disagree, the record receives RULE_CONFLICT and no source is silently
//    selected.
// =====================================================================















// =====================================================================
// END V16
// =====================================================================


// =====================================================================
// SND FEEDBACK V17 — independent TITIP / NASIONAL batches
// =====================================================================
function normalizeSndAreaV17_(value) {
  var v = normV2_(value);
  if (!v) return '';
  if (v === DISTRIBUTION_TITIP || v.indexOf('TITIP') >= 0) return DISTRIBUTION_TITIP;
  if (v === DISTRIBUTION_NASIONAL || v.indexOf('NASIONAL') >= 0 || v.indexOf('REGULER') >= 0) return DISTRIBUTION_NASIONAL;
  return '';
}

function normalizeSndPluV35_(value) {
  var s = String(value === null || value === undefined ? '' : value).trim();
  s = s.replace(/^'+/, '').replace(/\.0+$/, '');
  return s;
}

// Operation-local snapshot for read-only summaries. Write workflows continue
// to perform their own reads, including revalidation inside ScriptLock.
function readSndFeedbackSnapshot_(sh) {
  if (!sh) return { headerMap: {}, values: [] };
  var lastRow = sh.getLastRow();
  if (lastRow <= 1) return { headerMap: {}, values: [] };
  var lastColumn = sh.getLastColumn();
  var headers = sh.getRange(1, 1, 1, lastColumn).getValues()[0];
  var headerMap = {};
  headers.forEach(function (header, index) { headerMap[String(header)] = index; });
  return {
    headerMap: headerMap,
    values: sh.getRange(2, 1, lastRow - 1, lastColumn).getValues()
  };
}

function latestSndBatchByAreaV35_(ss, projectId, snapshot) {
  var sh = (ss || getDb_()).getSheetByName(SHEET_SND_FEEDBACK);
  var out = { NASIONAL: '', TITIP: '' };
  if (!sh || (snapshot ? !snapshot.values.length : sh.getLastRow() <= 1)) return out;

  var hm = snapshot ? snapshot.headerMap : headerIndexMap_(sh);
  var vals = snapshot ? snapshot.values : sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues();

  vals.forEach(function (r) {
    if (String(r[hm['ProjectID']] || '') !== String(projectId)) return;
    var area = normalizeSndAreaV17_(r[hm['FeedbackArea']]);
    if (!area) return;
    var batch = String(r[hm['UploadBatchID']] || '');
    if (batch) out[area] = batch; // rows are chronological; last batch wins
  });

  return out;
}

function normalizeSndActionV32_(value) {
  var v = normV2_(value).replace(/\s+/g, ' ');
  if (v === 'SETTING N+' || v === 'SETTING N PLUS' || v === 'SETTING NPLUS') return SND_ACTION_SETTING;
  if (v === 'ALOKASI WH' || v === 'ALOKASI WAREHOUSE') return SND_ACTION_ALOKASI_WH;
  return '';
}

function sndScopeV32_(row) {
  var explicit = normV2_(row && row.matchLevel || '');
  if (explicit === 'STORE_PLU') return 'STORE_PLU';
  if (explicit === 'BRANCH_PLU') return 'BRANCH_PLU';
  return String(row && row.store || '').trim() ? 'STORE_PLU' : 'BRANCH_PLU';
}

function sndBranchPluKeyV32_(area, branch, plu) {
  return normalizeSndAreaV17_(area) + '|' + normV2_(branch) + '|' + normalizeSndPluV35_(plu);
}

function sndStorePluKeyV32_(area, branch, store, plu) {
  return normalizeSndAreaV17_(area) + '|' + normV2_(branch) + '|' + normV2_(store) + '|' + normalizeSndPluV35_(plu);
}


function getEffectiveSndBranchMapV37_(ss) {
  // SND files use business branch aliases (MKS, MDN, SMD, etc.).
  // Always start from the known default RAW -> business mapping, then
  // overlay an uploaded BRANCH_MAP if the project/database has one.
  // This keeps historical projects matchable even if BRANCH_MAP was not
  // explicitly uploaded when those records were calculated.
  var map = {};
  Object.keys(DEFAULT_BRANCH_MAP_ || {}).forEach(function (k) {
    map[normV2_(k)] = normV2_(DEFAULT_BRANCH_MAP_[k]);
  });

  try {
    var active = getActiveBranchMapV2_(ss) || {};
    Object.keys(active).forEach(function (k) {
      map[normV2_(k)] = normV2_(active[k]);
    });
  } catch (e) {
    // Defaults remain usable even if optional master BRANCH_MAP is unavailable.
  }
  return map;
}

function sndBranchAliasesV36_(rawBranch, targetBranch, branchMap) {
  var raw = normV2_(rawBranch || '');
  var persistedTarget = normV2_(targetBranch || '');
  var mappedTarget = normV2_(((branchMap || {})[raw]) || '');
  var set = {};

  function add(v) {
    v = normV2_(v || '');
    if (v) set[v] = true;
  }

  // Add ALL known representations instead of trusting persisted TargetBranch
  // blindly. Historical projects can have TargetBranch == RAW code even when
  // the business mapping is known (e.g. SEZ1 -> MKS).
  add(raw);
  add(persistedTarget);
  add(mappedTarget);

  // SND files supplied by the business use aliases such as MDO/KDR/PLU,
  // while TARGET/BRANCH_MAP can use MDO2/KDR2/PLU2. Keep both forms.
  [persistedTarget, mappedTarget].forEach(function(v) {
    if (/2$/.test(v)) add(v.replace(/2$/, ''));
  });

  // V41 — Boyolali alias compatibility.
  // TARGET/branch master uses BYL for SQZ1, while the SND business file
  // supplied by the user uses BYI. Treat both as the same SND alias.
  // The existing ambiguity guard in matchSndFeedback will still block
  // matching if BYL/BYI ever resolve to more than one RAW branch.
  [raw, persistedTarget, mappedTarget].forEach(function(v) {
    if (v === 'BYL') add('BYI');
    if (v === 'BYI') add('BYL');
  });

  return Object.keys(set);
}

function sndIndexRecordAliasesV36_(indexes, area, rawBranch, targetBranch, store, plu, recordId, branchMap) {
  var aliases = sndBranchAliasesV36_(rawBranch, targetBranch, branchMap);
  aliases.forEach(function(alias) {
    var bKey = sndBranchPluKeyV32_(area, alias, plu);
    if (!indexes.branchIndex[bKey]) indexes.branchIndex[bKey] = [];
    indexes.branchIndex[bKey].push({
      recordId: recordId,
      store: store,
      rawBranch: normV2_(rawBranch),
      targetBranch: normV2_(targetBranch || ''),
      matchedAlias: alias
    });

    var sKey = sndStorePluKeyV32_(area, alias, store, plu);
    if (!indexes.storeIndex[sKey]) indexes.storeIndex[sKey] = [];
    indexes.storeIndex[sKey].push({
      recordId: recordId,
      store: store,
      rawBranch: normV2_(rawBranch),
      targetBranch: normV2_(targetBranch || ''),
      matchedAlias: alias
    });

    var aliasKey = normalizeSndAreaV17_(area) + '|' + alias;
    if (!indexes.aliasRawBranches[aliasKey]) indexes.aliasRawBranches[aliasKey] = {};
    indexes.aliasRawBranches[aliasKey][normV2_(rawBranch)] = true;
    indexes.sndBranchSet[alias] = alias;
  });
}

function uploadSndFeedback(projectId, feedbackRows, feedbackArea, sourceFileName, userName) {
  try {
    if (!projectId) return { success: false, message: 'Project ID wajib diisi.' };
    if (!Array.isArray(feedbackRows) || !feedbackRows.length) {
      return { success: false, message: 'File feedback SND kosong atau tidak terbaca.' };
    }

    var area = normalizeSndAreaV17_(feedbackArea);
    if (!area) {
      userName = feedbackArea || userName;
      area = '';
    }
    if (!area) return { success: false, message: 'Area feedback SND wajib dipilih: TITIP atau NASIONAL.' };

    return withLock_(function () {
      var ss = getDb_();
      var user = getCurrentUser_(userName);
      var sh = ensureSndFeedbackSchema_(ss);
      var now = nowIso_();
      var batchId = projectId + '_SND_' + area + '_' + now.replace(/[^0-9]/g, '');
      var actualHeaders = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];

      var normalizedRows = [];
      feedbackRows.forEach(function (row, i) {
        var action = normalizeSndActionV32_(row.sndAction);
        var branch = String(row.branch || '').trim();
        var store = String(row.store || '').trim();
        var plu = normalizeSndPluV35_(row.plu);
        var matchLevel = sndScopeV32_(row);

        if (!branch || !plu) return;

        var obj = {
          ProjectID: projectId,
          FeedbackID: batchId + '_' + i,
          UploadedAt: now,
          Branch: branch,
          Store: store,
          PLU: plu,
          SndAction: action,
          RawValue: row.rawValue === undefined ? row.sndAction || '' : row.rawValue,
          MatchStatus: SND_MATCH_PENDING,
          RecordID: '',
          ProcessedAt: '',
          ProcessedBy: '',
          FeedbackArea: area,
          SourceFileName: String(sourceFileName || ''),
          UploadBatchID: batchId,
          MatchLevel: matchLevel,
          MatchedStoreCount: 0,
          MatchNote: 'CURRENT_BATCH'
        };
        normalizedRows.push(actualHeaders.map(function (h) {
          return obj[h] === undefined ? '' : obj[h];
        }));
      });

      if (!normalizedRows.length) {
        return { success: false, message: 'Tidak ada kombinasi Branch + PLU yang valid pada file feedback.' };
      }

      sh.getRange(sh.getLastRow() + 1, 1, normalizedRows.length, actualHeaders.length).setValues(normalizedRows);

      writeAuditRow_(ss, {
        projectId: projectId,
        recordId: '',
        user: user,
        field: 'SND_FEEDBACK',
        oldValue: '',
        newValue: area + ' ' + normalizedRows.length + ' decisions uploaded',
        action: 'SND_UPLOAD_' + area,
        reason: 'SND feedback matrix ' + area + ' uploaded dari ' + (sourceFileName || 'file') +
          '. Matching menggunakan Area + Branch + PLU ke seluruh store.'
      });

      var summary = recomputeProjectSummary_(ss, projectId);
      var updated = updateProjectRow_(
        ss,
        projectId,
        Object.assign({}, summary, { sndStatus: computeSndOverallStatusV17_(ss, projectId) }),
        user
      );

      return {
        success: true,
        count: normalizedRows.length,
        feedbackArea: area,
        batchId: batchId,
        matchLevel: 'BRANCH_PLU',
        project: jsonSafeForClient_(updated)
      };
    });
  } catch (err) {
    return friendlyError_('uploadSndFeedbackV32', err);
  }
}


// =====================================================================
// V96 — HISTORICAL SND FOR COMPACT PROJECT SNAPSHOTS
// =====================================================================
// Compact V78/V82 project snapshots intentionally do not expose the legacy
// RECORD_HEADERS sheet. SND therefore reads the compact BASE rows directly.
// Post-SND record state is stored in a small sidecar sheet so shared V82
// ContextJSON references are never mutated/corrupted by row-specific SND data.
// =====================================================================
var SIMPLE_SND_STATE_HEADERS_V96_ = [
  'RecordID','PreSndNPlusFinal','NPlusAfterSND','SndAction','SndMatchStatus',
  'IsWhAllocation','UpdatedAt','UpdatedBy'
];

function simpleSndStateSheetNameV96_(projectId) {
  var safe = String(projectId || '').replace(/[\\\/\?\*\[\]:]/g, '_');
  return ('SND_STATE_' + safe).substring(0, 100);
}

function simpleSndStateSheetV96_(projectSheet, projectId, create) {
  if (!projectSheet) return null;
  var book = projectSheet.getParent();
  var name = simpleSndStateSheetNameV96_(projectId);
  var sh = book.getSheetByName(name);
  if (!sh && create) {
    sh = book.insertSheet(name);
    sh.getRange(1, 1, 1, SIMPLE_SND_STATE_HEADERS_V96_.length)
      .setValues([SIMPLE_SND_STATE_HEADERS_V96_]);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, SIMPLE_SND_STATE_HEADERS_V96_.length).setFontWeight('bold');
  }
  if (sh && create) {
    if (sh.getMaxColumns() < SIMPLE_SND_STATE_HEADERS_V96_.length) {
      sh.insertColumnsAfter(sh.getMaxColumns(), SIMPLE_SND_STATE_HEADERS_V96_.length - sh.getMaxColumns());
    }
    var headers = sh.getRange(1, 1, 1, SIMPLE_SND_STATE_HEADERS_V96_.length).getValues()[0];
    var mismatch = SIMPLE_SND_STATE_HEADERS_V96_.some(function(h, i){ return String(headers[i] || '') !== h; });
    if (mismatch) sh.getRange(1, 1, 1, SIMPLE_SND_STATE_HEADERS_V96_.length).setValues([SIMPLE_SND_STATE_HEADERS_V96_]);
  }
  return sh;
}

function simpleSndStateMapV96_(projectSheet, projectId) {
  var sh = simpleSndStateSheetV96_(projectSheet, projectId, false);
  var out = Object.create(null);
  if (!sh || sh.getLastRow() <= 1) return out;
  var vals = sh.getRange(2, 1, sh.getLastRow() - 1, SIMPLE_SND_STATE_HEADERS_V96_.length).getValues();
  vals.forEach(function(r) {
    var id = String(r[0] || '').trim();
    if (!id) return;
    out[id] = {
      preSndNPlusFinal:r[1], nPlusAfterSND:r[2], sndAction:String(r[3] || ''),
      sndMatchStatus:String(r[4] || ''), isWhAllocation:!!r[5],
      updatedAt:r[6] || '', updatedBy:String(r[7] || '')
    };
  });
  return out;
}

function simpleSndUpsertStateV96_(projectSheet, projectId, entries) {
  entries = Array.isArray(entries) ? entries : [];
  if (!entries.length) return 0;
  var map = simpleSndStateMapV96_(projectSheet, projectId);
  entries.forEach(function(e) {
    var id = String(e && e.recordId || '').trim();
    if (!id) return;
    map[id] = {
      preSndNPlusFinal:e.preSndNPlusFinal,
      nPlusAfterSND:e.nPlusAfterSND,
      sndAction:String(e.sndAction || ''),
      sndMatchStatus:String(e.sndMatchStatus || ''),
      isWhAllocation:!!e.isWhAllocation,
      updatedAt:e.updatedAt || nowIso_(),
      updatedBy:String(e.updatedBy || '')
    };
  });
  var ids = Object.keys(map).sort();
  var rows = ids.map(function(id) {
    var x = map[id] || {};
    return [id, x.preSndNPlusFinal, x.nPlusAfterSND, x.sndAction, x.sndMatchStatus,
      !!x.isWhAllocation, x.updatedAt || '', x.updatedBy || ''];
  });
  var sh = simpleSndStateSheetV96_(projectSheet, projectId, true);
  var needRows = rows.length + 1;
  if (sh.getMaxRows() < needRows) sh.insertRowsAfter(sh.getMaxRows(), needRows - sh.getMaxRows());
  if (rows.length) sh.getRange(2, 1, rows.length, SIMPLE_SND_STATE_HEADERS_V96_.length).setValues(rows);
  var old = Math.max(0, sh.getLastRow() - 1);
  if (old > rows.length) sh.getRange(rows.length + 2, 1, old - rows.length, SIMPLE_SND_STATE_HEADERS_V96_.length).clearContent();
  // V100 perf: Rotate the shared cache revision after durable SND writes.
  historicalV98AdvanceSndRevisionV100_(projectId, projectSheet);
  return entries.length;
}

function simpleSndApplyStateToRecordV96_(record, stateRow) {
  if (!record || !stateRow) return record;
  record.preSndNPlusFinal = stateRow.preSndNPlusFinal;
  record.nPlusAfterSND = stateRow.nPlusAfterSND;
  if (stateRow.nPlusAfterSND !== '' && stateRow.nPlusAfterSND !== null && stateRow.nPlusAfterSND !== undefined && Number.isFinite(Number(stateRow.nPlusAfterSND))) {
    record.nPlusFinal = Number(stateRow.nPlusAfterSND);
  }
  record.sndAction = String(stateRow.sndAction || '');
  record.sndMatchStatus = String(stateRow.sndMatchStatus || '');
  record.isWhAllocation = stateRow.isWhAllocation ? 'YES' : 'NO';
  return record;
}

function simpleSndSnapshotIndexV96_(ss, projectId, area, includeValues) {
  var bundle = historicalV88GetProjectSheet_(projectId);
  var sh = bundle.sh, manifest = bundle.manifest;
  if (['NPLUS_SIMPLE_V78','NPLUS_SIMPLE_V82'].indexOf(String(manifest.version)) < 0) {
    throw new Error('Format project belum mendukung SND dari Historical Calculation.');
  }
  var total = Number(manifest.totalRecords) || 0;
  var identity = total ? sh.getRange(3, 2, total, 4).getValues() : []; // B:E
  var values = includeValues && total ? sh.getRange(3, 6, total, 4).getValues() : []; // F:I
  var contextValues = total ? sh.getRange(3, 12, total, 1).getValues() : [];
  var targetMeta = readProjectSimpleTargetMetaV70_(sh, manifest);
  var branchMap = getEffectiveSndBranchMapV37_(ss);
  var indexes = {branchIndex:{},storeIndex:{},aliasRawBranches:{},sndBranchSet:{}};
  var projectBranchSet = {}, projectPluSet = {}, recordMap = Object.create(null);
  var contextCache = [];
  var finalValues = includeValues ? values.map(function(r){ return [r[3]]; }) : [];
  var calcTotal = includeValues ? values.reduce(function(sum, r){
    var n = Number(r && r[0]);
    return sum + (Number.isFinite(n) ? n : 0);
  }, 0) : 0;

  identity.forEach(function(r, index) {
    var id = String(r[0] || '').trim();
    var branch = String(r[1] || '').trim();
    var store = String(r[2] || '').trim();
    var plu = normalizeSndPluV35_(r[3]);
    if (!id || !branch || !plu) return;
    var reviewSnd = historicalV88ResolveGroup_(contextValues, index, 3, contextCache, {});
    var recordArea = normalizeSndAreaV17_(reviewSnd.distributionType);
    if (!recordArea || (area && recordArea !== area)) return;
    var meta = targetMeta.byBranchPlu[normV2_(branch) + '||' + plu] || null;
    var targetBranch = meta ? String(meta.targetBranch || '') : '';
    projectBranchSet[normV2_(branch)] = branch;
    projectPluSet[plu] = plu;
    sndIndexRecordAliasesV36_(indexes, recordArea, branch, targetBranch, store, plu, id, branchMap);
    if (includeValues) {
      var v = values[index] || [];
      var calc = Number(v[0]); if (!Number.isFinite(calc)) calc = 0;
      var adjusted = Number(v[2]); if (!Number.isFinite(adjusted)) adjusted = calc;
      var finalValue = Number(v[3]); if (!Number.isFinite(finalValue)) finalValue = adjusted;
      recordMap[id] = {recordId:id,index:index,sheetRow:index+3,branch:branch,store:store,plu:plu,
        area:recordArea,calc:calc,adjusted:adjusted,finalValue:finalValue};
    }
  });

  return {
    bundle:bundle, sh:sh, manifest:manifest, total:total, indexes:indexes,
    projectBranchSet:projectBranchSet, projectPluSet:projectPluSet,
    recordMap:recordMap, finalValues:finalValues, calcTotal:calcTotal
  };
}

function matchSndFeedbackSimpleV96_(ss, projectId, area, user) {
  var snap = simpleSndSnapshotIndexV96_(ss, projectId, area, false);
  var feedbackSh = ensureSndFeedbackSchema_(ss);
  var latest = latestSndBatchByAreaV35_(ss, projectId);
  var latestBatch = area ? latest[area] : '';
  if (area && !latestBatch) return {success:false,message:'Belum ada batch feedback '+area+' yang aktif.'};
  if (feedbackSh.getLastRow() <= 1) return {success:false,message:'Belum ada feedback SND yang diupload.'};

  var fbMap = headerIndexMap_(feedbackSh);
  var vals = feedbackSh.getRange(2,1,feedbackSh.getLastRow()-1,feedbackSh.getLastColumn()).getValues();
  var activeRows=[], feedbackBranchSet={}, feedbackPluSet={};
  vals.forEach(function(r,i){
    if(String(r[fbMap['ProjectID']]||'')!==String(projectId))return;
    var rowArea=normalizeSndAreaV17_(r[fbMap['FeedbackArea']]); if(area&&rowArea!==area)return;
    var batch=String(r[fbMap['UploadBatchID']]||''); if(area&&batch!==latestBatch)return;
    if(String(r[fbMap['MatchStatus']]||'')===SND_MATCH_PROCESSED)return;
    var branch=String(r[fbMap['Branch']]||'').trim(),plu=normalizeSndPluV35_(r[fbMap['PLU']]);
    if(branch)feedbackBranchSet[normV2_(branch)]=branch;if(plu)feedbackPluSet[plu]=plu;
    activeRows.push({row:r,originalRowNum:i+2,feedbackId:String(r[fbMap['FeedbackID']]||'')});
  });
  if(!activeRows.length)return{success:false,message:'Tidak ada feedback pending pada batch terbaru '+(area||'')+'.'};

  var duplicateCounter={};
  activeRows.forEach(function(x){var r=x.row,rowArea=normalizeSndAreaV17_(r[fbMap['FeedbackArea']]),branch=String(r[fbMap['Branch']]||'').trim(),store=String(r[fbMap['Store']]||'').trim(),plu=normalizeSndPluV35_(r[fbMap['PLU']]),batch=String(r[fbMap['UploadBatchID']]||''),scope=String(r[fbMap['MatchLevel']]||'').trim()||(store?'STORE_PLU':'BRANCH_PLU');var key=batch+'|'+scope+'|'+(scope==='STORE_PLU'?sndStorePluKeyV32_(rowArea,branch,store,plu):sndBranchPluKeyV32_(rowArea,branch,plu));duplicateCounter[key]=(duplicateCounter[key]||0)+1;});

  var matched=0,unmatched=0,duplicate=0,conflict=0,matchedStores=0,resultByFeedbackId={};
  activeRows.forEach(function(x){
    var r=x.row,rowArea=normalizeSndAreaV17_(r[fbMap['FeedbackArea']]),branch=String(r[fbMap['Branch']]||'').trim(),store=String(r[fbMap['Store']]||'').trim(),plu=normalizeSndPluV35_(r[fbMap['PLU']]),batch=String(r[fbMap['UploadBatchID']]||''),scope=String(r[fbMap['MatchLevel']]||'').trim()||(store?'STORE_PLU':'BRANCH_PLU'),action=normalizeSndActionV32_(r[fbMap['SndAction']]);
    var key=scope==='STORE_PLU'?sndStorePluKeyV32_(rowArea,branch,store,plu):sndBranchPluKeyV32_(rowArea,branch,plu);
    var countKey=batch+'|'+scope+'|'+key;
    var matches=scope==='STORE_PLU'?(snap.indexes.storeIndex[key]||[]):(snap.indexes.branchIndex[key]||[]);
    var aliasKey=rowArea+'|'+normV2_(branch), rawCandidates=Object.keys(snap.indexes.aliasRawBranches[aliasKey]||{}), ambiguous=rawCandidates.length>1;
    var status,note;
    if(!branch||!plu||!rowArea){status=SND_MATCH_CONFLICT;note='KEY_KOSONG';conflict++;}
    else if(duplicateCounter[countKey]>1){status=SND_MATCH_DUPLICATE;note='DUPLICATE_DI_BATCH_TERBARU';duplicate++;}
    else if(!action){status=SND_MATCH_CONFLICT;note='ACTION_TIDAK_VALID';conflict++;}
    else if(ambiguous){status=SND_MATCH_CONFLICT;note='BRANCH_ALIAS_AMBIGUOUS_'+rawCandidates.join('_');conflict++;}
    else if(!matches.length){status=SND_MATCH_UNMATCHED;var be=!!snap.indexes.sndBranchSet[normV2_(branch)],pe=!!snap.projectPluSet[plu];note=!be&&!pe?'BRANCH_DAN_PLU_TIDAK_ADA_DI_PROJECT':(!be?'BRANCH_TIDAK_ADA_DI_PROJECT':(!pe?'PLU_TIDAK_ADA_DI_PROJECT':'KOMBINASI_BRANCH_PLU_TIDAK_ADA_DI_AREA_'+rowArea));unmatched++;}
    else{status=SND_MATCH_MATCHED;var rawMatched=matches[0].rawBranch||'',aliasMatched=matches[0].matchedAlias||normV2_(branch);note='MATCHED_'+matches.length+'_STORE'+(rawMatched&&aliasMatched!==rawMatched?'_VIA_'+aliasMatched+'_TO_'+rawMatched:'');matched++;matchedStores+=matches.length;}
    resultByFeedbackId[x.feedbackId||('ROW_'+x.originalRowNum)]={status:status,recordId:scope==='STORE_PLU'&&matches.length?matches[0].recordId:'',matchedStoreCount:matches.length,scope:scope,note:note};
  });

  var lock=LockService.getScriptLock(),acquired=false;for(var a=0;a<3&&!acquired;a++){acquired=lock.tryLock(5000);if(!acquired&&a<2)Utilities.sleep(500+a*500);}if(!acquired)return{success:false,busy:true,retryable:true,message:'Database sedang dipakai proses lain. Pemeriksaan belum disimpan; coba lagi setelah proses lain selesai.'};
  try{
    var current=feedbackSh.getRange(2,1,feedbackSh.getLastRow()-1,feedbackSh.getLastColumn()).getValues(),writeCount=0;
    current.forEach(function(r,idx){if(String(r[fbMap['ProjectID']]||'')!==String(projectId))return;var ar=normalizeSndAreaV17_(r[fbMap['FeedbackArea']]);if(area&&ar!==area)return;var batch=String(r[fbMap['UploadBatchID']]||'');if(area&&batch!==latestBatch)return;if(String(r[fbMap['MatchStatus']]||'')===SND_MATCH_PROCESSED)return;var stable=String(r[fbMap['FeedbackID']]||'')||('ROW_'+(idx+2)),res=resultByFeedbackId[stable];if(!res)return;r[fbMap['MatchStatus']]=res.status;r[fbMap['RecordID']]=res.recordId;if(fbMap['MatchLevel']!==undefined)r[fbMap['MatchLevel']]=res.scope;if(fbMap['MatchedStoreCount']!==undefined)r[fbMap['MatchedStoreCount']]=res.matchedStoreCount;if(fbMap['MatchNote']!==undefined)r[fbMap['MatchNote']]=res.note;writeCount++;});
    feedbackSh.getRange(2,1,current.length,feedbackSh.getLastColumn()).setValues(current);
    writeAuditRow_(ss,{projectId:projectId,recordId:'',user:user,field:'SND_FEEDBACK',oldValue:'',newValue:'batch='+latestBatch+' matched='+matched+' stores='+matchedStores+' unmatched='+unmatched+' duplicate='+duplicate+' conflict='+conflict,action:'SND_MATCH_'+(area||'ALL'),reason:'Pemeriksaan feedback SND pada project historical.'});
    SpreadsheetApp.flush();
    var missingBranches=Object.keys(feedbackBranchSet).filter(function(k){return !snap.indexes.sndBranchSet[k];}).map(function(k){return feedbackBranchSet[k];}).sort();
    var missingPlus=Object.keys(feedbackPluSet).filter(function(p){return !snap.projectPluSet[p];}).sort();
    return{success:true,feedbackArea:area||'ALL',currentBatchId:latestBatch,currentBatchRows:activeRows.length,matched:matched,matchedStores:matchedStores,unmatched:unmatched,duplicate:duplicate,conflict:conflict,writtenRows:writeCount,diagnostics:{feedbackBranches:Object.keys(feedbackBranchSet).map(function(k){return feedbackBranchSet[k];}).sort(),projectBranches:Object.keys(snap.projectBranchSet).map(function(k){return snap.projectBranchSet[k];}).sort(),projectSndBranches:Object.keys(snap.indexes.sndBranchSet).map(function(k){return snap.indexes.sndBranchSet[k];}).sort(),missingBranches:missingBranches,feedbackPlus:Object.keys(feedbackPluSet).sort(),projectPlus:Object.keys(snap.projectPluSet).sort(),missingPlus:missingPlus},project:null,implementationVersion:'HIST_SND_MATCH_V96'};
  }finally{lock.releaseLock();}
}

function applySndFeedbackActionsSimpleV96_(ss, projectId, area, user) {
  var lock=LockService.getScriptLock(),acquired=false;for(var a=0;a<3&&!acquired;a++){acquired=lock.tryLock(5000);if(!acquired&&a<2)Utilities.sleep(500+a*500);}if(!acquired)return{success:false,busy:true,retryable:true,message:'Database sedang dipakai proses lain. Belum ada perubahan SND yang ditulis; coba lagi setelah proses lain selesai.'};
  var result=null, snap=null;
  try{
    snap=simpleSndSnapshotIndexV96_(ss,projectId,area,true);
    var fbSh=ensureSndFeedbackSchema_(ss),fbMap=headerIndexMap_(fbSh),latestMap=latestSndBatchByAreaV35_(ss,projectId),latestBatch=area?latestMap[area]:'';
    if(area&&!latestBatch)return{success:false,message:'Belum ada batch feedback '+area+' yang aktif.'};
    if(fbSh.getLastRow()<=1)return{success:false,message:'Belum ada feedback SND untuk diproses.'};
    var fbVals=fbSh.getRange(2,1,fbSh.getLastRow()-1,fbSh.getLastColumn()).getValues();
    var now=nowIso_(),processedFeedback=0,processedRecords=0,whZeroed=0,settingKept=0,changedFinalRecords=0,alreadyProcessedFeedback=0,touched={},decisionForRecord={},auditEntries=[],sndStateEntries=[];
    fbVals.forEach(function(row){
      if(String(row[fbMap['ProjectID']]||'')!==String(projectId))return;var rowArea=normalizeSndAreaV17_(row[fbMap['FeedbackArea']]);if(area&&rowArea!==area)return;var rowBatch=String(row[fbMap['UploadBatchID']]||'');if(area&&rowBatch!==latestBatch)return;var ms=String(row[fbMap['MatchStatus']]||'');if(ms===SND_MATCH_PROCESSED){alreadyProcessedFeedback++;return;}if(ms!==SND_MATCH_MATCHED)return;
      var branch=String(row[fbMap['Branch']]||'').trim(),store=String(row[fbMap['Store']]||'').trim(),plu=normalizeSndPluV35_(row[fbMap['PLU']]),scope=String(row[fbMap['MatchLevel']]||'').trim()||(store?'STORE_PLU':'BRANCH_PLU'),action=normalizeSndActionV32_(row[fbMap['SndAction']]);if(!action)return;
      var key=scope==='STORE_PLU'?sndStorePluKeyV32_(rowArea,branch,store,plu):sndBranchPluKeyV32_(rowArea,branch,plu);var entries=scope==='STORE_PLU'?(snap.indexes.storeIndex[key]||[]):(snap.indexes.branchIndex[key]||[]);if(!entries.length)return;
      var oldTotal=0,newTotal=0,decisionChanged=0;
      entries.forEach(function(entry){var rec=snap.recordMap[entry.recordId];if(!rec)return;var recordKey=rec.recordId,prior=decisionForRecord[recordKey];if(prior&&prior!==action+'|'+branch+'|'+plu)throw new Error('Conflict SND: record '+recordKey+' terkena lebih dari satu keputusan pada batch yang sama.');decisionForRecord[recordKey]=action+'|'+branch+'|'+plu;if(touched[recordKey])return;touched[recordKey]=true;var oldFinal=Number(rec.finalValue);if(!Number.isFinite(oldFinal))oldFinal=0;var adjusted=Number(rec.adjusted);if(!Number.isFinite(adjusted))adjusted=Number(rec.calc)||0;var preSnd=roundNPlusV2_(adjusted),isWh=action===SND_ACTION_ALOKASI_WH,post=isWh?0:preSnd;oldTotal+=oldFinal;newTotal+=post;if(oldFinal!==post){decisionChanged++;changedFinalRecords++;}rec.finalValue=post;snap.finalValues[rec.index][0]=post;sndStateEntries.push({recordId:recordKey,preSndNPlusFinal:preSnd,nPlusAfterSND:post,sndAction:action,sndMatchStatus:SND_MATCH_PROCESSED,isWhAllocation:isWh,updatedAt:now,updatedBy:user});processedRecords++;if(isWh)whZeroed++;else settingKept++;});
      row[fbMap['MatchStatus']]=SND_MATCH_PROCESSED;row[fbMap['ProcessedAt']]=now;row[fbMap['ProcessedBy']]=user;if(fbMap['MatchedStoreCount']!==undefined)row[fbMap['MatchedStoreCount']]=entries.length;if(fbMap['MatchNote']!==undefined)row[fbMap['MatchNote']]='PROCESSED_'+entries.length+'_STORE'+(action===SND_ACTION_ALOKASI_WH?'_ALOKASI_WH_TO_ZERO':'_SETTING_N_PLUS');auditEntries.push({timestamp:now,recordId:'',field:'NPlusFinal',oldValue:oldTotal,newValue:newTotal,delta:newTotal-oldTotal,action:'SND_ADJUSTMENT_'+(rowArea||'AREA'),reason:action+' • Branch '+branch+' • PLU '+plu+' • '+entries.length+' store diproses • '+decisionChanged+' nilai N+ Final berubah • Batch '+rowBatch+'.',formulaVersion:FORMULA_VERSION_V2,ruleVersion:RULE_VERSION_V2,previousStatus:'MATCHED',newStatus:'PROCESSED'});processedFeedback++;
    });
    if(!processedFeedback){if(alreadyProcessedFeedback>0){result={success:true,alreadyProcessed:true,feedbackArea:area||'ALL',processedFeedback:0,processedRecords:0,whZeroed:0,settingKept:0,changedFinalRecords:0,latestBatch:latestBatch,message:'Batch terbaru sudah pernah diproses.'};}else return{success:false,message:'Tidak ada feedback MATCHED '+(area||'')+' pada batch terbaru. Jalankan Periksa terlebih dahulu.'};}
    else{
      snap.sh.getRange(3,9,snap.total,1).setValues(snap.finalValues);
      simpleSndUpsertStateV96_(snap.sh,projectId,sndStateEntries);
      fbSh.getRange(2,1,fbVals.length,fbSh.getLastColumn()).setValues(fbVals);
      appendAuditEntriesBulkV7_(ss,projectId,auditEntries,user,now);SpreadsheetApp.flush();
      result={success:true,alreadyProcessed:false,feedbackArea:area||'ALL',processedFeedback:processedFeedback,processedRecords:processedRecords,whZeroed:whZeroed,settingKept:settingKept,changedFinalRecords:changedFinalRecords,auditEntries:auditEntries.length,latestBatch:latestBatch};
    }
  } finally { lock.releaseLock(); }

  var warnings=[];try{writeConsolidationOutputsV2_(ss,projectId);}catch(outputErr){warnings.push('Output belum direfresh: '+(outputErr&&outputErr.message?outputErr.message:outputErr));}
  var overall='',updated=null;
  try{
    overall=computeSndOverallStatusV17_(ss,projectId);
    var summary=recomputeProjectSummary_(ss,projectId), finalTotal=0;
    (snap&&snap.finalValues||[]).forEach(function(r){var n=Number(r[0]);if(Number.isFinite(n))finalTotal+=n;});
    summary.nPlusFinal=finalTotal;summary.nPlusCalculated=snap?snap.calcTotal:(Number(summary.nPlusCalculated)||0);summary.nPlusChange=summary.nPlusFinal-summary.nPlusCalculated;
    var patch=Object.assign({},summary,{sndStatus:overall});if(overall==='PROCESSED'){patch.projectStage='SND_PROCESSED';patch.status='SND_PROCESSED';}else{patch.projectStage='WAITING_SND';patch.status='WAITING SND';}
    var metaLock=LockService.getScriptLock();if(metaLock.tryLock(5000)){try{updated=updateProjectRowV2_(ss,projectId,patch,user);}finally{metaLock.releaseLock();}}else warnings.push('Data SND sudah tersimpan, tetapi status project belum sempat diperbarui karena database sedang sibuk.');
  }catch(metaErr){warnings.push('Data SND sudah tersimpan, tetapi ringkasan project gagal diperbarui: '+(metaErr&&metaErr.message?metaErr.message:metaErr));try{overall=computeSndOverallStatusV17_(ss,projectId);}catch(ignore){}}
  result.sndStatus=overall||'';result.rollup=computeSndRollup_(ss,projectId);result.project=updated?jsonSafeForClient_(updated):null;result.warnings=warnings;result.implementationVersion='HIST_SND_APPLY_V96';return result;
}

function matchSndFeedback(projectId, feedbackArea, userName) {
  try {
    if (!projectId) return { success: false, message: 'Project ID wajib diisi.' };

    var area = normalizeSndAreaV17_(feedbackArea);
    if (!area) {
      userName = feedbackArea || userName;
      area = '';
    }

    var ss = getDb_();
    var user = getCurrentUser_(userName);
    var compactProjectV96_ = simpleV70ProjectSheet_(ss, projectId);
    if (compactProjectV96_ && isProjectSimpleV70_(compactProjectV96_)) {
      return matchSndFeedbackSimpleV96_(ss, projectId, area, user);
    }
    var recordSh = ensureRecordSchema_(ss, projectId);
    var feedbackSh = ensureSndFeedbackSchema_(ss);

    var latest = latestSndBatchByAreaV35_(ss, projectId);
    var latestBatch = area ? latest[area] : '';
    if (area && !latestBatch) {
      return { success: false, message: 'Belum ada batch feedback ' + area + ' yang aktif.' };
    }

    var recMap = headerIndexMap_(recordSh);
    var recLast = recordSh.getLastRow();
    var branchMapV36 = getEffectiveSndBranchMapV37_(ss);
    var branchIndex = {};
    var storeIndex = {};
    var aliasRawBranches = {};
    var projectBranchSet = {};
    var projectSndBranchSet = {};
    var projectPluSet = {};

    if (recLast > 1) {
      var recVals = recordSh.getRange(2, 1, recLast - 1, recordSh.getLastColumn()).getValues();

      recVals.forEach(function (r) {
        var recordArea = normalizeSndAreaV17_(r[recMap['DistributionType']]);
        var branch = String(r[recMap['Branch']] || '').trim();
        var targetBranch = recMap['TargetBranch'] !== undefined
          ? String(r[recMap['TargetBranch']] || '').trim()
          : '';
        var store = String(r[recMap['KdStore']] || '').trim();
        var plu = normalizeSndPluV35_(r[recMap['PLU']]);
        var recordId = String(r[recMap['RecordID']] || '');

        if (!recordArea || !branch || !plu || !recordId) return;
        if (area && recordArea !== area) return;

        projectBranchSet[normV2_(branch)] = branch;
        projectPluSet[plu] = plu;

        sndIndexRecordAliasesV36_({
          branchIndex: branchIndex,
          storeIndex: storeIndex,
          aliasRawBranches: aliasRawBranches,
          sndBranchSet: projectSndBranchSet
        }, recordArea, branch, targetBranch, store, plu, recordId, branchMapV36);
      });
    }

    var fbMap = headerIndexMap_(feedbackSh);
    var last = feedbackSh.getLastRow();
    if (last <= 1) return { success: false, message: 'Belum ada feedback SND yang diupload.' };

    var vals = feedbackSh.getRange(2, 1, last - 1, feedbackSh.getLastColumn()).getValues();
    var activeRows = [];
    var feedbackBranchSet = {};
    var feedbackPluSet = {};

    vals.forEach(function (r, i) {
      if (String(r[fbMap['ProjectID']] || '') !== String(projectId)) return;

      var rowArea = normalizeSndAreaV17_(r[fbMap['FeedbackArea']]);
      if (area && rowArea !== area) return;

      var batch = String(r[fbMap['UploadBatchID']] || '');
      if (area && batch !== latestBatch) return; // V35: only latest batch is active

      if (String(r[fbMap['MatchStatus']] || '') === SND_MATCH_PROCESSED) return;

      var branch = String(r[fbMap['Branch']] || '').trim();
      var plu = normalizeSndPluV35_(r[fbMap['PLU']]);
      if (branch) feedbackBranchSet[normV2_(branch)] = branch;
      if (plu) feedbackPluSet[plu] = plu;

      activeRows.push({
        row: r,
        originalRowNum: i + 2,
        feedbackId: String(r[fbMap['FeedbackID']] || '')
      });
    });

    if (!activeRows.length) {
      return {
        success: false,
        message: 'Tidak ada feedback pending pada batch terbaru ' + (area || '') + '.'
      };
    }

    var duplicateCounter = {};
    activeRows.forEach(function (x) {
      var r = x.row;
      var rowArea = normalizeSndAreaV17_(r[fbMap['FeedbackArea']]);
      var branch = String(r[fbMap['Branch']] || '').trim();
      var store = String(r[fbMap['Store']] || '').trim();
      var plu = normalizeSndPluV35_(r[fbMap['PLU']]);
      var batch = String(r[fbMap['UploadBatchID']] || '');
      var scope = String(r[fbMap['MatchLevel']] || '').trim() || (store ? 'STORE_PLU' : 'BRANCH_PLU');

      var key = batch + '|' + scope + '|' +
        (scope === 'STORE_PLU'
          ? sndStorePluKeyV32_(rowArea, branch, store, plu)
          : sndBranchPluKeyV32_(rowArea, branch, plu));

      duplicateCounter[key] = (duplicateCounter[key] || 0) + 1;
    });

    var matched = 0, unmatched = 0, duplicate = 0, conflict = 0, matchedStores = 0;
    var resultByFeedbackId = {};

    activeRows.forEach(function (x) {
      var r = x.row;
      var rowArea = normalizeSndAreaV17_(r[fbMap['FeedbackArea']]);
      var branch = String(r[fbMap['Branch']] || '').trim();
      var store = String(r[fbMap['Store']] || '').trim();
      var plu = normalizeSndPluV35_(r[fbMap['PLU']]);
      var batch = String(r[fbMap['UploadBatchID']] || '');
      var scope = String(r[fbMap['MatchLevel']] || '').trim() || (store ? 'STORE_PLU' : 'BRANCH_PLU');
      var action = normalizeSndActionV32_(r[fbMap['SndAction']]);

      var key = scope === 'STORE_PLU'
        ? sndStorePluKeyV32_(rowArea, branch, store, plu)
        : sndBranchPluKeyV32_(rowArea, branch, plu);

      var countKey = batch + '|' + scope + '|' + key;
      var matches = scope === 'STORE_PLU'
        ? (storeIndex[key] || [])
        : (branchIndex[key] || []);

      var aliasKeyV36 = rowArea + '|' + normV2_(branch);
      var rawBranchCandidatesV36 = Object.keys(aliasRawBranches[aliasKeyV36] || {});
      var ambiguousAliasV36 = rawBranchCandidatesV36.length > 1;

      var status, note;

      if (!branch || !plu || !rowArea) {
        status = SND_MATCH_CONFLICT;
        note = 'KEY_KOSONG';
        conflict++;
      } else if (duplicateCounter[countKey] > 1) {
        status = SND_MATCH_DUPLICATE;
        note = 'DUPLICATE_DI_BATCH_TERBARU';
        duplicate++;
      } else if (!action) {
        status = SND_MATCH_CONFLICT;
        note = 'ACTION_TIDAK_VALID';
        conflict++;
      } else if (ambiguousAliasV36) {
        status = SND_MATCH_CONFLICT;
        note = 'BRANCH_ALIAS_AMBIGUOUS_' + rawBranchCandidatesV36.join('_');
        conflict++;
      } else if (!matches.length) {
        status = SND_MATCH_UNMATCHED;
        var branchExists = !!projectSndBranchSet[normV2_(branch)];
        var pluExists = !!projectPluSet[plu];

        if (!branchExists && !pluExists) note = 'BRANCH_DAN_PLU_TIDAK_ADA_DI_PROJECT';
        else if (!branchExists) note = 'BRANCH_TIDAK_ADA_DI_PROJECT';
        else if (!pluExists) note = 'PLU_TIDAK_ADA_DI_PROJECT';
        else note = 'KOMBINASI_BRANCH_PLU_TIDAK_ADA_DI_AREA_' + rowArea;

        unmatched++;
      } else {
        status = SND_MATCH_MATCHED;
        var rawMatchedV36 = matches.length ? matches[0].rawBranch : '';
        var aliasMatchedV36 = matches.length ? matches[0].matchedAlias : normV2_(branch);
        note = 'MATCHED_' + matches.length + '_STORE' +
          (rawMatchedV36 && aliasMatchedV36 !== rawMatchedV36
            ? '_VIA_' + aliasMatchedV36 + '_TO_' + rawMatchedV36
            : '');
        matched++;
        matchedStores += matches.length;
      }

      var stableId = x.feedbackId || ('ROW_' + x.originalRowNum);
      resultByFeedbackId[stableId] = {
        status: status,
        recordId: scope === 'STORE_PLU' && matches.length ? matches[0].recordId : '',
        matchedStoreCount: matches.length,
        scope: scope,
        note: note
      };
    });

    var missingBranches = Object.keys(feedbackBranchSet)
      .filter(function (k) { return !projectSndBranchSet[k]; })
      .map(function (k) { return feedbackBranchSet[k]; })
      .sort();

    var missingPlus = Object.keys(feedbackPluSet)
      .filter(function (p) { return !projectPluSet[p]; })
      .sort();

    var projectBranches = Object.keys(projectBranchSet).map(function (k) { return projectBranchSet[k]; }).sort();
    var projectSndBranches = Object.keys(projectSndBranchSet).map(function (k) { return projectSndBranchSet[k]; }).sort();
    var projectPlus = Object.keys(projectPluSet).sort();

    var lock = LockService.getScriptLock();
    var acquired = false;
    for (var attempt = 0; attempt < 3 && !acquired; attempt++) {
      acquired = lock.tryLock(5000);
      if (!acquired && attempt < 2) Utilities.sleep(500 + (attempt * 500));
    }

    if (!acquired) {
      return {
        success: false,
        busy: true,
        retryable: true,
        message: 'Database sedang dipakai proses lain. Matching batch terbaru belum mengubah data; klik Match lagi setelah proses lain selesai.'
      };
    }

    try {
      var currentLast = feedbackSh.getLastRow();
      var currentVals = feedbackSh
        .getRange(2, 1, currentLast - 1, feedbackSh.getLastColumn())
        .getValues();

      var writeCount = 0;

      currentVals.forEach(function (r, idx) {
        if (String(r[fbMap['ProjectID']] || '') !== String(projectId)) return;

        var currentArea = normalizeSndAreaV17_(r[fbMap['FeedbackArea']]);
        if (area && currentArea !== area) return;

        var batch = String(r[fbMap['UploadBatchID']] || '');
        if (area && batch !== latestBatch) return;

        if (String(r[fbMap['MatchStatus']] || '') === SND_MATCH_PROCESSED) return;

        var feedbackId = String(r[fbMap['FeedbackID']] || '');
        var stableId = feedbackId || ('ROW_' + (idx + 2));
        var result = resultByFeedbackId[stableId];
        if (!result) return;

        r[fbMap['MatchStatus']] = result.status;
        r[fbMap['RecordID']] = result.recordId;
        if (fbMap['MatchLevel'] !== undefined) r[fbMap['MatchLevel']] = result.scope;
        if (fbMap['MatchedStoreCount'] !== undefined) r[fbMap['MatchedStoreCount']] = result.matchedStoreCount;
        if (fbMap['MatchNote'] !== undefined) r[fbMap['MatchNote']] = result.note;

        writeCount++;
      });

      feedbackSh
        .getRange(2, 1, currentVals.length, feedbackSh.getLastColumn())
        .setValues(currentVals);

      writeAuditRow_(ss, {
        projectId: projectId,
        recordId: '',
        user: user,
        field: 'SND_FEEDBACK',
        oldValue: '',
        newValue:
          'batch=' + latestBatch +
          ' matched=' + matched +
          ' stores=' + matchedStores +
          ' unmatched=' + unmatched +
          ' duplicate=' + duplicate +
          ' conflict=' + conflict,
        action: 'SND_MATCH_' + (area || 'ALL'),
        reason: 'V35: hanya batch terbaru. Diagnosis Branch/PLU disimpan di MatchNote.'
      });

      SpreadsheetApp.flush();

      return {
        success: true,
        feedbackArea: area || 'ALL',
        currentBatchId: latestBatch,
        currentBatchRows: activeRows.length,
        matched: matched,
        matchedStores: matchedStores,
        unmatched: unmatched,
        duplicate: duplicate,
        conflict: conflict,
        writtenRows: writeCount,
        diagnostics: {
          feedbackBranches: Object.keys(feedbackBranchSet).map(function (k) { return feedbackBranchSet[k]; }).sort(),
          projectBranches: projectBranches,
          projectSndBranches: projectSndBranches,
          missingBranches: missingBranches,
          feedbackPlus: Object.keys(feedbackPluSet).sort(),
          projectPlus: projectPlus,
          missingPlus: missingPlus
        },
        project: null
      };
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return friendlyError_('matchSndFeedbackV35', err);
  }
}

function computeSndRollup_(ss, projectId, snapshot) {
  ss = ss || getDb_();
  var sh = ss.getSheetByName(SHEET_SND_FEEDBACK);

  function blank() {
    return { total:0, pending:0, matched:0, unmatched:0, duplicate:0, conflict:0, processed:0 };
  }

  var rollup = blank();
  rollup.byArea = { NASIONAL: blank(), TITIP: blank() };

  if (!sh || (snapshot ? !snapshot.values.length : sh.getLastRow() <= 1)) return rollup;

  var latest = latestSndBatchByAreaV35_(ss, projectId, snapshot);
  var hm = snapshot ? snapshot.headerMap : headerIndexMap_(sh);
  var vals = snapshot ? snapshot.values : sh.getRange(2,1,sh.getLastRow()-1,sh.getLastColumn()).getValues();

  vals.forEach(function (r) {
    if (String(r[hm['ProjectID']] || '') !== String(projectId)) return;

    var area = normalizeSndAreaV17_(r[hm['FeedbackArea']]);
    if (!area) return;

    var batch = String(r[hm['UploadBatchID']] || '');
    if (!latest[area] || batch !== latest[area]) return; // V35 latest batch only

    var bucket = rollup.byArea[area] || null;
    var ms = String(r[hm['MatchStatus']] || '');

    function inc(o) {
      o.total++;
      if (ms === SND_MATCH_PENDING) o.pending++;
      else if (ms === SND_MATCH_MATCHED) o.matched++;
      else if (ms === SND_MATCH_UNMATCHED) o.unmatched++;
      else if (ms === SND_MATCH_DUPLICATE) o.duplicate++;
      else if (ms === SND_MATCH_CONFLICT) o.conflict++;
      else if (ms === SND_MATCH_PROCESSED) o.processed++;
    }

    inc(rollup);
    if (bucket) inc(bucket);
  });

  rollup.currentBatchByArea = latest;
  return rollup;
}

function sndAreaRequiredV17_(ss, projectId) {
  ss=ss||getDb_();
  var out={NASIONAL:false,TITIP:false};
  var compact=simpleV70ProjectSheet_(ss,projectId);
  if(compact&&isProjectSimpleV70_(compact)){
    var found=findProjectRow_(ss,projectId),meta=found&&found.data?found.data:{};
    out.NASIONAL=Number(meta.nationalRecords||0)>0;
    out.TITIP=Number(meta.titipRecords||0)>0;
    if(out.NASIONAL||out.TITIP)return out;
    var manifest=simpleV70Manifest_(compact),total=manifest?Number(manifest.totalRecords)||0:0;
    if(!total)return out;
    var contexts=compact.getRange(3,12,total,1).getValues(),cache=[];
    for(var i=0;i<contexts.length;i++){
      var ctx=historicalV88ResolveGroup_(contexts,i,3,cache,{}),d=normalizeSndAreaV17_(ctx.distributionType);
      if(d)out[d]=true;
      if(out.NASIONAL&&out.TITIP)break;
    }
    return out;
  }
  var sh=ss.getSheetByName(projectId);
  if(!sh||sh.getLastRow()<=1)return out;
  var hm=headerIndexMap_(sh), vals=sh.getRange(2,1,sh.getLastRow()-1,sh.getLastColumn()).getValues();
  vals.some(function(r){var d=normalizeSndAreaV17_(r[hm['DistributionType']]);if(d)out[d]=true;return out.NASIONAL&&out.TITIP;});
  return out;
}

function sndAreaDoneV17_(bucket) {
  return !!(bucket && bucket.total>0 && bucket.processed===bucket.total && bucket.unmatched===0 && bucket.duplicate===0 && bucket.conflict===0 && bucket.matched===0 && bucket.pending===0);
}

function computeSndOverallStatusV17_(ss, projectId, snapshot) {
  var found=findProjectRow_(ss||getDb_(),projectId);
  if(found&&String(found.data.sndStatus||'')==='NOT_REQUIRED')return 'NOT_REQUIRED';
  var roll=computeSndRollup_(ss,projectId,snapshot);
  // Backward compatibility: historical SND rows created before FeedbackArea
  // existed remain valid when every row was already processed cleanly.
  if(found&&String(found.data.sndStatus||'')==='PROCESSED'&&roll.total>0&&roll.processed===roll.total&&roll.unmatched===0&&roll.duplicate===0&&roll.conflict===0&&roll.matched===0&&roll.pending===0)return 'PROCESSED';
  var req=sndAreaRequiredV17_(ss,projectId), required=[];
  if(req.TITIP)required.push('TITIP'); if(req.NASIONAL)required.push('NASIONAL');
  if(!required.length)return 'WAITING';
  var done=required.filter(function(a){return sndAreaDoneV17_(roll.byArea[a]);}).length;
  if(done===required.length)return 'PROCESSED';
  if(roll.total>0)return 'PARTIAL';
  return 'WAITING';
}

function applySndFeedbackActions(projectId, feedbackArea, userName) {
  try {
    if (!projectId) return { success:false, message:'Project ID wajib diisi.' };

    var area = normalizeSndAreaV17_(feedbackArea);
    if (!area) {
      userName = feedbackArea || userName;
      area = '';
    }

    var ss = getDb_();
    var user = getCurrentUser_(userName);

    // Validate workflow BEFORE taking the global write lock.
    var guard = assertWorkflowV2_(ss, projectId, 'SND_PROCESS');
    if (!guard.ok) return { success:false, message:guard.message };

    var compactProjectV96_ = simpleV70ProjectSheet_(ss, projectId);
    if (compactProjectV96_ && isProjectSimpleV70_(compactProjectV96_)) {
      return applySndFeedbackActionsSimpleV96_(ss, projectId, area, user);
    }

    // V39: acquire lock only for the atomic database commit.
    // Do not wait 30s only to throw a lock-timeout exception.
    var lock = LockService.getScriptLock();
    var acquired = false;
    for (var attempt = 0; attempt < 3 && !acquired; attempt++) {
      acquired = lock.tryLock(5000);
      if (!acquired && attempt < 2) Utilities.sleep(500 + (attempt * 500));
    }

    if (!acquired) {
      return {
        success:false,
        busy:true,
        retryable:true,
        message:
          'Database sedang dipakai proses lain (Save, Calculate, Match, atau Process SND). ' +
          'Belum ada perubahan SND yang ditulis. Tunggu proses tersebut selesai lalu klik Process ' +
          (area || 'SND') + ' lagi.'
      };
    }

    var commitResult = null;

    try {
      var recSh = ensureRecordSchema_(ss, projectId);
      var fbSh = ensureSndFeedbackSchema_(ss);
      var recMap = headerIndexMap_(recSh);
      var fbMap = headerIndexMap_(fbSh);

      var latestMap = latestSndBatchByAreaV35_(ss, projectId);
      var latestBatch = area ? latestMap[area] : '';
      if (area && !latestBatch) {
        return { success:false, message:'Belum ada batch feedback ' + area + ' yang aktif.' };
      }

      if (fbSh.getLastRow() <= 1) {
        return { success:false, message:'Belum ada feedback SND untuk diproses.' };
      }

      // One read for the record database, one read for SND feedback.
      var recRowCount = Math.max(0, recSh.getLastRow() - 1);
      var recColCount = recSh.getLastColumn();
      var recVals = recRowCount
        ? recSh.getRange(2, 1, recRowCount, recColCount).getValues()
        : [];

      var fbRowCount = Math.max(0, fbSh.getLastRow() - 1);
      var fbColCount = fbSh.getLastColumn();
      var fbVals = fbRowCount
        ? fbSh.getRange(2, 1, fbRowCount, fbColCount).getValues()
        : [];

      var branchMap = getEffectiveSndBranchMapV37_(ss);
      var branchIndex = {};
      var storeIndex = {};

      // Index records by all recognized RAW / TARGET / SND aliases.
      recVals.forEach(function (r, idx) {
        var recordArea = normalizeSndAreaV17_(r[recMap['DistributionType']]);
        if (!recordArea || (area && recordArea !== area)) return;

        var rawBranch = String(r[recMap['Branch']] || '').trim();
        var targetBranch = recMap['TargetBranch'] !== undefined
          ? String(r[recMap['TargetBranch']] || '').trim()
          : '';
        var store = String(r[recMap['KdStore']] || '').trim();
        var plu = normalizeSndPluV35_(r[recMap['PLU']]);
        var recordId = String(r[recMap['RecordID']] || '');

        if (!rawBranch || !plu || !recordId) return;

        sndBranchAliasesV36_(rawBranch, targetBranch, branchMap).forEach(function(alias) {
          var entry = {
            idx: idx,
            recordId: recordId,
            rawBranch: normV2_(rawBranch),
            store: store
          };

          var bKey = sndBranchPluKeyV32_(recordArea, alias, plu);
          if (!branchIndex[bKey]) branchIndex[bKey] = [];
          branchIndex[bKey].push(entry);

          var sKey = sndStorePluKeyV32_(recordArea, alias, store, plu);
          if (!storeIndex[sKey]) storeIndex[sKey] = [];
          storeIndex[sKey].push(entry);
        });
      });

      var now = nowIso_();
      var processedFeedback = 0;
      var processedRecords = 0;
      var whZeroed = 0;
      var settingKept = 0;
      var changedFinalRecords = 0;
      var alreadyProcessedFeedback = 0;
      var touchedRecordIds = {};
      var decisionForRecord = {};
      var auditEntries = [];

      fbVals.forEach(function(row, fbIdx) {
        if (String(row[fbMap['ProjectID']] || '') !== String(projectId)) return;

        var rowArea = normalizeSndAreaV17_(row[fbMap['FeedbackArea']]);
        if (area && rowArea !== area) return;

        var rowBatch = String(row[fbMap['UploadBatchID']] || '');
        if (area && rowBatch !== latestBatch) return;

        var matchStatus = String(row[fbMap['MatchStatus']] || '');
        if (matchStatus === SND_MATCH_PROCESSED) {
          alreadyProcessedFeedback++;
          return;
        }
        if (matchStatus !== SND_MATCH_MATCHED) return;

        var branch = String(row[fbMap['Branch']] || '').trim();
        var store = String(row[fbMap['Store']] || '').trim();
        var plu = normalizeSndPluV35_(row[fbMap['PLU']]);
        var scope = String(row[fbMap['MatchLevel']] || '').trim() ||
          (store ? 'STORE_PLU' : 'BRANCH_PLU');
        var action = normalizeSndActionV32_(row[fbMap['SndAction']]);

        if (!action) return;

        var key = scope === 'STORE_PLU'
          ? sndStorePluKeyV32_(rowArea, branch, store, plu)
          : sndBranchPluKeyV32_(rowArea, branch, plu);

        var entries = scope === 'STORE_PLU'
          ? (storeIndex[key] || [])
          : (branchIndex[key] || []);

        if (!entries.length) return;

        var decisionOldTotal = 0;
        var decisionNewTotal = 0;
        var decisionChanged = 0;

        entries.forEach(function(entry) {
          var recordKey = entry.recordId || String(entry.idx);
          var priorDecision = decisionForRecord[recordKey];

          // Protect against two different feedback decisions targeting the same
          // persisted store record through different branch aliases.
          if (priorDecision && priorDecision !== action + '|' + branch + '|' + plu) {
            throw new Error(
              'Conflict SND: record ' + recordKey +
              ' terkena lebih dari satu keputusan pada batch yang sama.'
            );
          }
          decisionForRecord[recordKey] = action + '|' + branch + '|' + plu;

          // If the exact same record was already handled by this same decision,
          // do not count/write it twice.
          if (touchedRecordIds[recordKey]) return;
          touchedRecordIds[recordKey] = true;

          var r = recVals[entry.idx];
          var oldFinal = Number(r[recMap['NPlusFinal']]);
          if (!Number.isFinite(oldFinal)) oldFinal = 0;

          var adjusted = Number(r[recMap['NPlusAdjusted']]);
          if (!Number.isFinite(adjusted)) {
            adjusted = r[recMap['NPlusAfterReview']] !== ''
              ? Number(r[recMap['NPlusAfterReview']])
              : Number(r[recMap['NPlusCalculated']]);
          }
          if (!Number.isFinite(adjusted)) adjusted = 0;

          var preSnd = roundNPlusV2_(adjusted);
          var isWh = action === SND_ACTION_ALOKASI_WH;
          var post = isWh ? 0 : preSnd;

          decisionOldTotal += oldFinal;
          decisionNewTotal += post;
          if (Number(oldFinal) !== Number(post)) {
            decisionChanged++;
            changedFinalRecords++;
          }

          // Mutate in-memory rows only. They are persisted below in bulk.
          r[recMap['PreSndNPlusFinal']] = preSnd;
          r[recMap['NPlusAfterSND']] = post;
          r[recMap['NPlusFinal']] = post;
          r[recMap['SndAction']] = action;
          r[recMap['SndMatchStatus']] = SND_MATCH_PROCESSED;
          r[recMap['IsWhAllocation']] = isWh;
          r[recMap['UpdatedAt']] = now;
          r[recMap['UpdatedBy']] = user;

          processedRecords++;
          if (isWh) whZeroed++;
          else settingKept++;
        });

        row[fbMap['MatchStatus']] = SND_MATCH_PROCESSED;
        row[fbMap['ProcessedAt']] = now;
        row[fbMap['ProcessedBy']] = user;
        if (fbMap['MatchedStoreCount'] !== undefined) {
          row[fbMap['MatchedStoreCount']] = entries.length;
        }
        if (fbMap['MatchNote'] !== undefined) {
          row[fbMap['MatchNote']] =
            'PROCESSED_' + entries.length + '_STORE' +
            (action === SND_ACTION_ALOKASI_WH ? '_ALOKASI_WH_TO_ZERO' : '_SETTING_N_PLUS');
        }

        auditEntries.push({
          timestamp: now,
          recordId: '',
          field: 'NPlusFinal',
          oldValue: decisionOldTotal,
          newValue: decisionNewTotal,
          delta: decisionNewTotal - decisionOldTotal,
          action: 'SND_ADJUSTMENT_' + (rowArea || 'AREA'),
          reason:
            action + ' • Branch ' + branch + ' • PLU ' + plu +
            ' • ' + entries.length + ' store diproses' +
            ' • ' + decisionChanged + ' nilai N+ Final berubah' +
            ' • Batch ' + rowBatch + '.',
          formulaVersion: FORMULA_VERSION_V2,
          ruleVersion: RULE_VERSION_V2,
          previousStatus: 'MATCHED',
          newStatus: 'PROCESSED'
        });

        processedFeedback++;
      });

      // Idempotent retry: if the previous attempt completed but the browser
      // never received its response, do not treat a second click as failure.
      if (!processedFeedback) {
        if (alreadyProcessedFeedback > 0) {
          commitResult = {
            success:true,
            alreadyProcessed:true,
            feedbackArea:area || 'ALL',
            processedFeedback:0,
            processedRecords:0,
            whZeroed:0,
            settingKept:0,
            changedFinalRecords:0,
            latestBatch:latestBatch,
            message:'Batch terbaru sudah pernah diproses.'
          };
        } else {
          return {
            success:false,
            message:'Tidak ada feedback MATCHED ' + (area || '') +
              ' pada batch terbaru. Jalankan Match terlebih dahulu.'
          };
        }
      } else {
        // Persist only the columns changed by SND. This avoids thousands of
        // setValue() calls while also avoiding rewriting the full record sheet.
        var changedColumns = [
          'PreSndNPlusFinal',
          'NPlusAfterSND',
          'NPlusFinal',
          'SndAction',
          'SndMatchStatus',
          'IsWhAllocation',
          'UpdatedAt',
          'UpdatedBy'
        ];

        changedColumns.forEach(function(header) {
          var col = recMap[header];
          if (col === undefined || !recVals.length) return;
          recSh.getRange(2, col + 1, recVals.length, 1)
            .setValues(recVals.map(function(r){ return [r[col]]; }));
        });

        // SND feedback is small (dozens/hundreds of rows), so one complete
        // batch write is faster and safer than cell-by-cell updates.
        if (fbVals.length) {
          fbSh.getRange(2, 1, fbVals.length, fbColCount).setValues(fbVals);
        }

        // One compact audit row per SND decision, not thousands per store.
        appendAuditEntriesBulkV7_(ss, projectId, auditEntries, user, now);

        SpreadsheetApp.flush();

        commitResult = {
          success:true,
          alreadyProcessed:false,
          feedbackArea:area || 'ALL',
          processedFeedback:processedFeedback,
          processedRecords:processedRecords,
          whZeroed:whZeroed,
          settingKept:settingKept,
          changedFinalRecords:changedFinalRecords,
          auditEntries:auditEntries.length,
          latestBatch:latestBatch
        };
      }
    } finally {
      lock.releaseLock();
    }

    // Heavy derived workbook generation must NOT hold ScriptLock.
    var warnings = [];
    try {
      writeConsolidationOutputsV2_(ss, projectId);
    } catch (outputErr) {
      warnings.push('Output workbook belum direfresh: ' + (outputErr && outputErr.message ? outputErr.message : outputErr));
    }

    var overall = '';
    var summary = null;
    var updated = null;

    try {
      overall = computeSndOverallStatusV17_(ss, projectId);
      summary = recomputeProjectSummary_(ss, projectId);

      var patch = Object.assign({}, summary, { sndStatus: overall });
      if (overall === 'PROCESSED') {
        patch.projectStage = 'SND_PROCESSED';
        patch.status = 'SND_PROCESSED';
      } else {
        patch.projectStage = 'WAITING_SND';
        patch.status = 'WAITING SND';
      }

      // Small metadata update gets a short, independent lock.
      var metaLock = LockService.getScriptLock();
      if (metaLock.tryLock(5000)) {
        try {
          updated = updateProjectRowV2_(ss, projectId, patch, user);
        } finally {
          metaLock.releaseLock();
        }
      } else {
        warnings.push('Data SND sudah tersimpan, tetapi status project belum sempat diperbarui karena database sedang sibuk.');
      }
    } catch (metaErr) {
      warnings.push('Data SND sudah tersimpan, tetapi summary project gagal direfresh: ' +
        (metaErr && metaErr.message ? metaErr.message : metaErr));
      try { overall = computeSndOverallStatusV17_(ss, projectId); } catch (ignore) {}
    }

    commitResult.sndStatus = overall || '';
    commitResult.rollup = computeSndRollup_(ss, projectId);
    commitResult.project = updated ? jsonSafeForClient_(updated) : null;
    commitResult.warnings = warnings;

    return commitResult;
  } catch (err) {
    return friendlyError_('applySndFeedbackActionsV39', err);
  }
}

function getSndFeedbackSummary(projectId) {
  try {
    var ss = getDb_();
    var sh = ensureSndFeedbackSchema_(ss);
    var last = sh.getLastRow();
    var snapshot = readSndFeedbackSnapshot_(sh);
    var rows = [];
    var processedHistoryRows = [];
    var historyCount = 0;
    var latest = latestSndBatchByAreaV35_(ss, projectId, snapshot);

    if (last > 1) {
      var hm = snapshot.headerMap;
      var vals = snapshot.values;

      vals.forEach(function (r) {
        if (String(r[hm['ProjectID']] || '') !== String(projectId)) return;

        var area = normalizeSndAreaV17_(r[hm['FeedbackArea']]);
        var batch = String(r[hm['UploadBatchID']] || '');
        var o = {};
        SND_FEEDBACK_HEADERS.forEach(function (h, i) {
          o[SND_FEEDBACK_FIELD_KEYS[i]] = r[hm[h]];
        });

        if (String(r[hm['MatchStatus']] || '') === SND_MATCH_PROCESSED) {
          processedHistoryRows.push(o);
        }

        if (!area || !latest[area] || batch !== latest[area]) {
          historyCount++;
          return;
        }

        rows.push(o);
      });
    }

    processedHistoryRows.sort(function (a, b) {
      var aTime = String(a.processedAt || a.uploadedAt || '');
      var bTime = String(b.processedAt || b.uploadedAt || '');
      return bTime.localeCompare(aTime);
    });

    return jsonSafeForClient_({
      success: true,
      rows: rows,
      processedHistoryRows: processedHistoryRows,
      historyCount: historyCount,
      currentBatchByArea: latest,
      rollup: computeSndRollup_(ss, projectId, snapshot),
      overallStatus: computeSndOverallStatusV17_(ss, projectId, snapshot),
      requiredAreas: sndAreaRequiredV17_(ss, projectId)
    });
  } catch(err) {
    return friendlyError_('getSndFeedbackSummaryV35', err);
  }
}

// V24: Bulk Preview TARGET OGM source-of-truth helpers added.

// V25: Upper limit is warning-only; lower limit auto-adjusts by system using ALL -> HIGH+MIDDLE -> HIGH -> formula original.

// V26: Deviasi uses one repeated Target Qty as Target Branch, never SUM across stores.

// V30: ASQ=0 & CONT=0 => Target Qty 0 forces N+=0; Target Qty >0 forces TTM=2, RPM/HAP/PHPIN/JSM=1. No lower/C2 review.

// V32: SND matrix feedback parses Area + Branch + PLU; Alokasi WH sets all matching store N+ Final to 0 and flags IsWhAllocation.

// V34: SND matching reads/computes outside ScriptLock and batch-writes results under a short lock.

// V35: SND uses latest upload batch per area, exposes MatchNote diagnostics, and normalizes PLU/area values.

// V36: Review Target OGM exposes branch detail; SND matching resolves RAW/Target/SND branch aliases through BRANCH_MAP.

// V37: SND always merges DEFAULT_BRANCH_MAP_ with uploaded BRANCH_MAP overrides; historical raw branches now resolve to business aliases.

// V38: workflow gate follows ReviewStatus PENDING/RESOLVED; accepted warnings can proceed without changing N+.

// V39: Process SND uses batched record/feedback writes, compact decision-level audit, short lock, and idempotent retry.

// V40: backend unchanged from V39; frontend adds SND busy-state protection and topbar save shortcut.

// V41: SND recognizes BYI and BYL as Boyolali aliases (SQZ1) while preserving ambiguity protection.

// V42: Resume Branch title formats promo period as dd/MM/yyyy without time/timezone text.

// V43: backend unchanged from V42; SND Alokasi WH preview is rendered client-side from active batch summary.


// =====================================================================
// LIGHTWEIGHT PROJECT SAVE V60
// =====================================================================
// Goal: make explicit Save proportional to the data that must be durable,
// not to the full browser calculation object. New projects persist:
//   1) record identity + N+ Calculated baseline (dense, 5 columns),
//   2) Target OGM + C2 metadata once per Branch x PLU (small block),
//   3) sparse review/SND overrides only when a record diverges from baseline,
//   4) normal append-only audit entries.
// Full ASQ / formula intermediates / rule-detail rows intentionally stay in the
// active browser session. Legacy V7 snapshots remain readable and untouched.
// =====================================================================

var LITE_V60_VERSION_ = 'NPLUS_LITE_V60'; // readable legacy V60/V61 marker
var LITE_V63_VERSION_ = 'NPLUS_LITE_V63';
var LITE_V60_PROP_PREFIX_ = 'NPLUS_LITE_V60_';
var LITE_V60_CHUNK_SIZE_ = 10000;
var LITE_V60_MAX_AGE_MS_ = 2 * 60 * 60 * 1000;
var LITE_V60_BASE_HEADERS_ = ['RecordID','Branch','KdStore','PLU','NPlusCalculated'];
// V63 keeps only the minimum review context needed after reopening a project.
// No ASQ/formula intermediates are persisted. The extra 3 columns let
// historical Review + Matrix recover Area, Range Sales and system warning state.
var LITE_V63_BASE_HEADERS_ = ['RecordID','Branch','KdStore','PLU','NPlusCalculated','DistributionType','RangeSales','SystemStatus'];
var LITE_V60_META_HEADERS_ = ['MetaBranch','TargetBranch','MetaPLU','Product','TargetOGM','C2'];
var LITE_V60_OVERRIDE_HEADERS_ = [
  'OverrideRecordID','NPlusFinal','NPlusAdjusted','NPlusAfterReview','NPlusAfterSND',
  'ReviewStatus','Status','AdjustmentReason','SndAction','SndMatchStatus','IsWhAllocation'
];

function liteV60SessionKey_(token) {
  return LITE_V60_PROP_PREFIX_ + String(token || '');
}

function liteV60TempSheetName_(token) {
  return '_L60_' + String(token || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 20);
}

function readLiteV60Session_(token) {
  var raw = PropertiesService.getScriptProperties().getProperty(liteV60SessionKey_(token));
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}

function writeLiteV60Session_(token, session) {
  PropertiesService.getScriptProperties().setProperty(liteV60SessionKey_(token), JSON.stringify(session || {}));
}

function deleteLiteV60Session_(token) {
  PropertiesService.getScriptProperties().deleteProperty(liteV60SessionKey_(token));
}

function liteV60DriveFolderName_(token) {
  return '_LITE_SAVE_V61_' + String(token || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
}

function findLiteV60DriveFolder_(projectId, token) {
  var projectFolder = calculationProjectFolderV48_(projectId);
  var folders = projectFolder.getFoldersByName(liteV60DriveFolderName_(token));
  return folders.hasNext() ? folders.next() : null;
}

function deleteLiteV60Storage_(ss, session) {
  if (!session) return;
  if (session.storageKind === 'DRIVE_V61') {
    try {
      var folder = findLiteV60DriveFolder_(session.projectId, session.token);
      if (folder) folder.setTrashed(true);
    } catch (ignoreDrive) {}
    return;
  }
  if (session.sheetName) {
    try {
      var temp = ss.getSheetByName(session.sheetName);
      if (temp) ss.deleteSheet(temp);
    } catch (ignoreSheet) {}
  }
}

function cleanupLiteV60Sessions_(ss, projectId) {
  var props = PropertiesService.getScriptProperties();
  var all = props.getProperties();
  var now = Date.now();

  Object.keys(all).forEach(function(key) {
    if (key.indexOf(LITE_V60_PROP_PREFIX_) !== 0) return;
    var session = null;
    try { session = JSON.parse(all[key]); } catch (e) { session = null; }
    var stale = !session || !session.createdAtMs || now - Number(session.createdAtMs) > LITE_V60_MAX_AGE_MS_;
    var sameProject = session && String(session.projectId || '') === String(projectId || '');
    if (!stale && !sameProject) return;
    try { deleteLiteV60Storage_(ss, session); } catch (ignoreStorage) {}
    try { props.deleteProperty(key); } catch (ignoreProp) {}
  });

  // Clean abandoned sheet-based V60 staging created by an older build.
  var activeLiteSheetsV60_ = {};
  var remainingLitePropsV60_ = props.getProperties();
  Object.keys(remainingLitePropsV60_).forEach(function(key) {
    if (key.indexOf(LITE_V60_PROP_PREFIX_) !== 0) return;
    try {
      var live = JSON.parse(remainingLitePropsV60_[key]);
      if (live && live.sheetName) activeLiteSheetsV60_[String(live.sheetName)] = true;
    } catch (e) {}
  });
  ss.getSheets().slice().forEach(function(sh) {
    var name = String(sh.getName() || '');
    if (name.indexOf('_L60_') !== 0 || activeLiteSheetsV60_[name]) return;
    try { ss.deleteSheet(sh); } catch (e) {}
  });

  // Old SAVE V7 orphan sheets can consume millions of workbook cells.
  // The lightweight path supersedes them, so clean stale/same-project V7
  // staging before attempting any new Save.
  try { cleanupSaveV7Sessions_(ss, projectId); } catch (ignoreV7) {}

  // Clean orphan Drive folders from failed lightweight saves for this project.
  try {
    var projectFolder = calculationProjectFolderV48_(projectId);
    var folders = projectFolder.getFolders();
    while (folders.hasNext()) {
      var folder = folders.next();
      var name = String(folder.getName() || '');
      if (name.indexOf('_LITE_SAVE_V61_') !== 0) continue;
      var keep = false;
      var propsNow = props.getProperties();
      Object.keys(propsNow).some(function(key) {
        if (key.indexOf(LITE_V60_PROP_PREFIX_) !== 0) return false;
        try {
          var live = JSON.parse(propsNow[key]);
          if (live && live.storageKind === 'DRIVE_V61' &&
              String(live.projectId || '') === String(projectId || '') &&
              liteV60DriveFolderName_(live.token) === name) {
            keep = true;
            return true;
          }
        } catch (e) {}
        return false;
      });
      if (!keep) {
        try { folder.setTrashed(true); } catch (ignoreFolder) {}
      }
    }
  } catch (ignoreFolderCleanup) {}
}

function isProjectLiteV63_(sh) {
  if (!sh || sh.getLastColumn() < 9) return false;
  try {
    var head = sh.getRange(1, 1, 1, LITE_V63_BASE_HEADERS_.length).getDisplayValues()[0];
    for (var i = 0; i < LITE_V63_BASE_HEADERS_.length; i++) {
      if (String(head[i] || '').trim() !== LITE_V63_BASE_HEADERS_[i]) return false;
    }
    return String(sh.getRange('I1').getDisplayValue() || '').trim() === LITE_V63_VERSION_;
  } catch (e) {
    return false;
  }
}

function isProjectLiteV60_(sh) {
  if (isProjectLiteV63_(sh)) return true;
  if (!sh || sh.getLastColumn() < LITE_V60_BASE_HEADERS_.length) return false;
  try {
    var head = sh.getRange(1, 1, 1, LITE_V60_BASE_HEADERS_.length).getDisplayValues()[0];
    for (var i = 0; i < LITE_V60_BASE_HEADERS_.length; i++) {
      if (String(head[i] || '').trim() !== LITE_V60_BASE_HEADERS_[i]) return false;
    }
    var verticalMarker = sh.getLastColumn() >= 6 ? String(sh.getRange('F1').getDisplayValue() || '').trim() : '';
    if (verticalMarker === LITE_V60_VERSION_) return true;
    var legacyMarker = sh.getLastColumn() >= 26 ? String(sh.getRange('Z1').getDisplayValue() || '').trim() : '';
    return legacyMarker === LITE_V60_VERSION_;
  } catch (e) {
    return false;
  }
}

function isProjectLiteVerticalV60_(sh) {
  if (!sh || sh.getLastColumn() < 6) return false;
  try {
    return String(sh.getRange('F1').getDisplayValue() || '').trim() === LITE_V60_VERSION_;
  } catch (e) {
    return false;
  }
}

function readProjectLiteMetaV60_(sh, projectId) {
  var rows = [], byBranchPlu = {}, byPlu = {};
  if (!sh || !isProjectLiteV60_(sh)) return { rows:rows, byBranchPlu:byBranchPlu, byPlu:byPlu };

  var count = 0, values = [];
  if (isProjectLiteV63_(sh)) {
    count = Number(sh.getRange('I4').getValue()) || 0;
    var startRowV63 = Number(sh.getRange('I6').getValue()) || 0;
    if (count > 0 && startRowV63 > 0) {
      values = sh.getRange(startRowV63, 1, count, LITE_V60_META_HEADERS_.length).getValues();
    }
  } else if (isProjectLiteVerticalV60_(sh)) {
    count = Number(sh.getRange('F4').getValue()) || 0;
    var startRow = Number(sh.getRange('F6').getValue()) || 0;
    if (count > 0 && startRow > 0) {
      values = sh.getRange(startRow, 1, count, LITE_V60_META_HEADERS_.length).getValues();
    }
  } else {
    count = Number(sh.getRange('Z4').getValue()) || 0;
    if (count > 0) values = sh.getRange(2, 7, count, LITE_V60_META_HEADERS_.length).getValues();
  }

  values.forEach(function(row) {
    var item = {
      branch:String(row[0] || ''), targetBranch:String(row[1] || ''),
      plu:String(row[2] || ''), product:row[3] || '', targetQty:null,
      targetOgm:row[4] === '' || row[4] === null ? null : Number(row[4]),
      c2:row[5] === '' || row[5] === null ? null : Number(row[5])
    };
    if (!item.branch || !item.plu) return;
    rows.push(item);
    byBranchPlu[normV2_(item.branch) + '||' + item.plu] = item;
    if (!byPlu[item.plu]) {
      byPlu[item.plu] = { plu:item.plu, product:item.product, targetOgm:null, targetOgmByBranch:{}, c2:item.c2 };
    }
    var p = byPlu[item.plu];
    if (!p.product && item.product) p.product = item.product;
    if ((p.c2 === null || p.c2 === undefined) && item.c2 !== null) p.c2 = item.c2;
    if (item.targetOgm !== null && Number.isFinite(item.targetOgm)) {
      if (p.targetOgm === null) p.targetOgm = 0;
      p.targetOgm += item.targetOgm;
      p.targetOgmByBranch[normV2_(item.targetBranch || item.branch)] = item.targetOgm;
    }
  });
  return { rows:rows, byBranchPlu:byBranchPlu, byPlu:byPlu };
}

function readProjectLiteOverridesV60_(sh) {
  var out = {};
  if (!sh || !isProjectLiteV60_(sh)) return out;

  if (isProjectLiteV63_(sh)) {
    var countV63 = Number(sh.getRange('I5').getValue()) || 0;
    var startRowV63 = Number(sh.getRange('I7').getValue()) || 0;
    if (!countV63 || !startRowV63) return out;
    var valuesV63 = sh.getRange(startRowV63, 1, countV63, 2).getValues();
    valuesV63.forEach(function(row) {
      var id = String(row[0] || '').trim();
      if (!id) return;
      var payload = {};
      try { payload = row[1] ? JSON.parse(String(row[1])) : {}; } catch (e) { payload = {}; }
      out[id] = {
        nPlusFinal:payload.nPlusFinal,
        nPlusAdjusted:payload.nPlusAdjusted,
        nPlusAfterReview:payload.nPlusAfterReview,
        nPlusAfterSND:payload.nPlusAfterSND,
        reviewStatus:payload.reviewStatus || '',
        status:payload.status || '',
        adjustmentReason:payload.adjustmentReason || '',
        sndAction:payload.sndAction || '',
        sndMatchStatus:payload.sndMatchStatus || '',
        isWhAllocation:payload.isWhAllocation || ''
      };
    });
    return out;
  }

  if (isProjectLiteVerticalV60_(sh)) {
    var count = Number(sh.getRange('F5').getValue()) || 0;
    var startRow = Number(sh.getRange('F7').getValue()) || 0;
    if (!count || !startRow) return out;
    var verticalValues = sh.getRange(startRow, 1, count, 2).getValues();
    verticalValues.forEach(function(row) {
      var id = String(row[0] || '').trim();
      if (!id) return;
      var payload = {};
      try { payload = row[1] ? JSON.parse(String(row[1])) : {}; } catch (e) { payload = {}; }
      out[id] = {
        nPlusFinal:payload.nPlusFinal,
        nPlusAdjusted:payload.nPlusAdjusted,
        nPlusAfterReview:payload.nPlusAfterReview,
        nPlusAfterSND:payload.nPlusAfterSND,
        reviewStatus:payload.reviewStatus || '',
        status:payload.status || '',
        adjustmentReason:payload.adjustmentReason || '',
        sndAction:payload.sndAction || '',
        sndMatchStatus:payload.sndMatchStatus || '',
        isWhAllocation:payload.isWhAllocation || ''
      };
    });
    return out;
  }

  var legacyCount = Number(sh.getRange('Z5').getValue()) || 0;
  if (!legacyCount) return out;
  var values = sh.getRange(2, 14, legacyCount, LITE_V60_OVERRIDE_HEADERS_.length).getValues();
  values.forEach(function(row) {
    var id = String(row[0] || '').trim();
    if (!id) return;
    out[id] = {
      nPlusFinal:row[1], nPlusAdjusted:row[2], nPlusAfterReview:row[3], nPlusAfterSND:row[4],
      reviewStatus:row[5] || '', status:row[6] || '', adjustmentReason:row[7] || '',
      sndAction:row[8] || '', sndMatchStatus:row[9] || '', isWhAllocation:row[10] || ''
    };
  });
  return out;
}

function readProjectLiteSnapshotV60_(sh, projectId) {
  var v63 = isProjectLiteV63_(sh);
  var count = v63
    ? (Number(sh.getRange('I3').getValue()) || Math.max(0, sh.getLastRow() - 1))
    : (isProjectLiteVerticalV60_(sh)
      ? (Number(sh.getRange('F3').getValue()) || Math.max(0, sh.getLastRow() - 1))
      : (Number(sh.getRange('Z3').getValue()) || Math.max(0, sh.getLastRow() - 1)));
  var meta = readProjectLiteMetaV60_(sh, projectId);
  var overrides = readProjectLiteOverridesV60_(sh);
  var rows = [];
  if (count > 0) {
    var width = v63 ? LITE_V63_BASE_HEADERS_.length : LITE_V60_BASE_HEADERS_.length;
    var values = sh.getRange(2, 1, count, width).getValues();
    values.forEach(function(row) {
      var id = String(row[0] || '').trim();
      if (!id) return;
      var branch = String(row[1] || '').trim();
      var store = String(row[2] || '').trim();
      var plu = String(row[3] || '').trim();
      var calc = Number(row[4]);
      if (!Number.isFinite(calc)) calc = 0;
      var distribution = v63 ? String(row[5] || '').trim() : '';
      var rangeSales = v63 ? String(row[6] || '').trim() : '';
      var systemStatus = v63 ? String(row[7] || '').trim() : '';
      var m = meta.byBranchPlu[normV2_(branch) + '||' + plu] || null;
      var ov = overrides[id] || null;
      var finalValue = ov && ov.nPlusFinal !== '' && ov.nPlusFinal !== null && ov.nPlusFinal !== undefined
        ? Number(ov.nPlusFinal) : calc;
      if (!Number.isFinite(finalValue)) finalValue = calc;
      var effectiveStatus = ov && ov.status ? ov.status : (systemStatus || 'NORMAL');
      var normalizedSystemStatus = normV2_(systemStatus || effectiveStatus).replace(/_/g, ' ');
      var historicalAnomaly = ['NEED REVIEW','WARNING','EXCEPTION','CONFIRMATION REQUIRED'].indexOf(normalizedSystemStatus) >= 0;
      rows.push({
        recordId:id, branch:branch, kdStore:store, namaStore:'', plu:plu,
        product:m ? m.product : (meta.byPlu[plu] ? meta.byPlu[plu].product : ''),
        rangeSales:rangeSales, jenis:'', type:'', spd:'', hk:'', tanggalBuka:'',
        asq:'', contAsqPct:'', targetQtyCabang:'', targetQtyToko:'',
        nPlusContrib:'', matrixNPlus:'', deviasiPct:'', gap:'',
        c2:m ? m.c2 : (meta.byPlu[plu] ? meta.byPlu[plu].c2 : ''),
        targetOgm:m ? m.targetOgm : null,
        targetBranch:m ? m.targetBranch : branch,
        nPlusCalculated:calc,
        nPlusFinal:finalValue,
        originalNPlusFinal:calc,
        nPlusAdjusted:ov && ov.nPlusAdjusted !== '' && ov.nPlusAdjusted !== undefined ? ov.nPlusAdjusted : finalValue,
        nPlusAfterReview:ov && ov.nPlusAfterReview !== '' && ov.nPlusAfterReview !== undefined ? ov.nPlusAfterReview : finalValue,
        nPlusAfterSND:ov && ov.nPlusAfterSND !== '' && ov.nPlusAfterSND !== undefined ? ov.nPlusAfterSND : '',
        preSndNPlusFinal:'',
        adjustment:finalValue - calc,
        status:effectiveStatus,
        anomaly:historicalAnomaly ? ('Historical ' + (systemStatus || effectiveStatus)) : '',
        isWhAllocation:ov && String(ov.isWhAllocation).toUpperCase() === 'YES' ? 'YES' : 'NO',
        adjustmentReason:ov ? ov.adjustmentReason : '',
        distributionType:distribution,
        reviewStatus:ov ? ov.reviewStatus : '',
        sndAction:ov ? ov.sndAction : '',
        sndMatchStatus:ov ? ov.sndMatchStatus : '',
        ruleBoundsJson:'', staticFlagsJson:'', ruleMatched:historicalAnomaly ? (systemStatus || effectiveStatus) : '',
        ruleExplanation:historicalAnomaly
          ? 'Historical lightweight snapshot menyimpan status anomaly, tetapi tidak menyimpan detail formula/rule explanation.'
          : 'Detail calculation tidak disimpan pada lightweight snapshot.',
        formulaVersion:FORMULA_VERSION_V2, ruleVersion:RULE_VERSION_V2,
        lightweightSnapshot:'YES', lightweightSnapshotVersion:v63 ? LITE_V63_VERSION_ : LITE_V60_VERSION_
      });
    });
  }
  return {
    sheet:sh, map:{}, rows:rows, lightweightSnapshot:true, meta:meta,
    reviewContextAvailable:v63,
    snapshotVersion:v63 ? LITE_V63_VERSION_ : LITE_V60_VERSION_
  };
}

function recomputeProjectSummaryLiteV60_(ss, projectId, sh, operationContext) {
  var found = operationContext && operationContext.found !== undefined
    ? operationContext.found : findProjectRow_(ss, projectId);
  var existing = found && found.data ? found.data : {};
  var data = readProjectLiteSnapshotV60_(sh, projectId);
  var stores = {}, plus = {}, branches = {};
  var nCalc = 0, nFinal = 0, adjustments = 0;
  (data.rows || []).forEach(function(r) {
    if (r.branch) branches[r.branch] = true;
    if (r.branch || r.kdStore) stores[normV2_(r.branch) + '|' + normV2_(r.kdStore)] = true;
    if (r.plu) plus[r.plu] = true;
    nCalc += Number(r.nPlusCalculated) || 0;
    nFinal += Number(r.nPlusFinal) || 0;
    if ((Number(r.nPlusFinal) || 0) !== (Number(r.nPlusCalculated) || 0)) adjustments++;
  });
  var total = (data.rows || []).length;
  var needReview = Number(existing.needReview) || 0;
  return {
    totalRecords:total,
    totalStore:Object.keys(stores).length,
    totalPLU:Object.keys(plus).length,
    totalBranch:Object.keys(branches).length,
    normal:Number(existing.normal) || Math.max(0, total - needReview),
    needReview:needReview,
    adjusted:Number(existing.adjusted) || adjustments,
    finalized:Number(existing.finalized) || 0,
    reviewProgress:total ? Math.round(((total - needReview) / total) * 1000) / 10 : 0,
    nPlusCalculated:nCalc,
    nPlusFinal:nFinal,
    nPlusChange:nFinal - nCalc,
    nationalRecords:Number(existing.nationalRecords) || 0,
    titipRecords:Number(existing.titipRecords) || 0,
    unclassifiedRecords:Number(existing.unclassifiedRecords) || 0,
    finalizationProgress:Number(existing.finalizationProgress) || 0,
    targetOgmReady:existing.targetOgmReady !== false,
    targetOgmInvalidCount:Number(existing.targetOgmInvalidCount) || 0,
    rawComplete:existing.rawComplete !== false,
    calculationComplete:total > 0,
    allReady:!!existing.allReady,
    classificationComplete:existing.classificationComplete !== false,
    validationBlockingCount:Number(existing.validationBlockingCount) || 0,
    unresolvedAnomalyCount:Number(existing.unresolvedAnomalyCount) || needReview,
    adjustmentCount:adjustments,
    resumeGeneratedAt:existing.resumeGeneratedAt || '',
    exportGeneratedAt:existing.exportGeneratedAt || '',
    derivedStatus:existing.projectStage || existing.status || (total ? 'CALCULATED' : 'DRAFT')
  };
}

function liteV60ChunkFileName_(offset) {
  return 'BASE_' + ('000000000' + Number(offset || 0)).slice(-9) + '.json';
}

function readLiteV60DriveChunk_(folder, offset) {
  var name = liteV60ChunkFileName_(offset);
  var files = folder.getFilesByName(name);
  if (!files.hasNext()) throw new Error('Chunk baseline tidak ditemukan pada offset ' + offset + '.');
  var payload = JSON.parse(files.next().getBlob().getDataAsString('UTF-8'));
  if (!payload || Number(payload.offset) !== Number(offset) || !Array.isArray(payload.rows)) {
    throw new Error('Chunk baseline rusak pada offset ' + offset + '.');
  }
  if (Number(payload.count) !== payload.rows.length) {
    throw new Error('Jumlah record chunk tidak sesuai pada offset ' + offset + '.');
  }
  return payload.rows;
}

function workbookCellCountV60_(ss) {
  return ss.getSheets().reduce(function(sum, sh) {
    return sum + (Number(sh.getMaxRows()) || 0) * (Number(sh.getMaxColumns()) || 0);
  }, 0);
}

function normalizeLiteMetaRowsV60_(metaRows) {
  return (Array.isArray(metaRows) ? metaRows : []).map(function(row) {
    row = row || [];
    return [
      String(row[0] || ''),
      String(row[1] || ''),
      String(row[2] || ''),
      row[3] || '',
      row[4] === '' || row[4] === null || row[4] === undefined ? '' : Number(row[4]),
      row[5] === '' || row[5] === null || row[5] === undefined ? '' : Number(row[5])
    ];
  });
}

function normalizeLiteOverrideRowsV60_(overrideRows) {
  return (Array.isArray(overrideRows) ? overrideRows : []).map(function(row) {
    row = row || [];
    var id = String(row[0] || '').trim();
    var payload = {
      nPlusFinal:row[1],
      nPlusAdjusted:row[2],
      nPlusAfterReview:row[3],
      nPlusAfterSND:row[4],
      reviewStatus:row[5] || '',
      status:row[6] || '',
      adjustmentReason:row[7] || '',
      sndAction:row[8] || '',
      sndMatchStatus:row[9] || '',
      isWhAllocation:row[10] || ''
    };
    return [id, JSON.stringify(payload)];
  }).filter(function(row) { return !!row[0]; });
}

function prepareProjectLiteTargetV60_(ss, projectId, totalRecords, metaCount, overrideCount) {
  var sh = ss.getSheetByName(String(projectId || ''));
  if (!sh) {
    // Normally the project sheet already exists. If it does not, create the
    // smallest possible sheet first, then immediately shrink it before growth.
    sh = ss.insertSheet(String(projectId));
  }

  // The old normalized snapshot can be 70+ columns wide. Shrinking to six
  // columns FIRST frees millions of workbook cells before we add any rows.
  if (sh.getMaxColumns() > 9) {
    sh.deleteColumns(10, sh.getMaxColumns() - 9);
  } else if (sh.getMaxColumns() < 9) {
    sh.insertColumnsAfter(sh.getMaxColumns(), 9 - sh.getMaxColumns());
  }

  var metaMarkerRow = totalRecords + 3;
  var metaHeaderRow = metaMarkerRow + 1;
  var metaDataStart = metaHeaderRow + 1;
  var overrideMarkerRow = metaDataStart + metaCount + 1;
  var overrideHeaderRow = overrideMarkerRow + 1;
  var overrideDataStart = overrideHeaderRow + 1;
  var requiredRows = Math.max(totalRecords + 1, overrideDataStart + Math.max(0, overrideCount) - 1);

  if (sh.getMaxRows() < requiredRows) {
    sh.insertRowsAfter(sh.getMaxRows(), requiredRows - sh.getMaxRows());
  }

  // Clear only the compact nine-column storage area. The sheet dimensions are
  // already reduced, so this is ~9/76 of the old wide clear cost.
  sh.getRange(1, 1, sh.getMaxRows(), 9).clearContent();

  return {
    sheet:sh,
    metaMarkerRow:metaMarkerRow,
    metaHeaderRow:metaHeaderRow,
    metaDataStart:metaDataStart,
    overrideMarkerRow:overrideMarkerRow,
    overrideHeaderRow:overrideHeaderRow,
    overrideDataStart:overrideDataStart,
    requiredRows:requiredRows
  };
}


// =====================================================================
// SIMPLE SAVE V70 — ONE SHEET PER PROJECT
// =====================================================================
// Business requirement: one project-specific sheet, minimum durable data.
// No JSON/Drive staging, no CALC_META/output generation, no wide record snapshot.
// Physical sheet width is fixed at 6 columns. Sections are stacked vertically:
//   row 1            : manifest
//   row 2..          : BASE rows (RecordID / Branch / Store / PLU / N+ Calculated)
//   after BASE       : TARGET rows (Branch / PLU / Product / Target OGM / C2)
//   after TARGET     : sparse OVERRIDE rows only for analyst/SND changes
// Everything else is recomputed in the browser or recovered from master data.
// V71 writes a temporary six-column sheet, then swaps names at commit. Only
// the active project sheet remains after deferred backup cleanup completes.
// New saves prefer the database. When its cell limit blocks staging, a
// dedicated per-project spreadsheet is used and linked from the PROJECTS row.
// =====================================================================
var SIMPLE_V70_VERSION_ = 'NPLUS_SIMPLE_V82';
var SIMPLE_V70_PREVIOUS_VERSION_ = 'NPLUS_SIMPLE_V73';
var SIMPLE_V70_LEGACY_VERSION_ = 'NPLUS_SIMPLE_V70';
var SIMPLE_V70_COLUMNS_ = 12;
var SIMPLE_V70_LEGACY_COLUMNS_ = 6;
var SIMPLE_V70_CHUNK_SIZE_ = 10000; // Bounded transport; V82 shares repeated context values.
var SIMPLE_V70_SESSION_IDLE_TIMEOUT_MS_ = 10 * 60 * 1000;
var SIMPLE_V70_ZERO_PROGRESS_IDLE_TIMEOUT_MS_ = 45 * 1000;
var SIMPLE_V70_SESSION_PREFIX_ = 'NPLUS_SIMPLE_SAVE_V70_';
var SIMPLE_V70_ACTIVE_PREFIX_ = 'NPLUS_SIMPLE_ACTIVE_V70_';

function simpleV70SessionKey_(token) {
  return SIMPLE_V70_SESSION_PREFIX_ + String(token || '');
}
function simpleV70ActiveKey_(projectId) {
  return SIMPLE_V70_ACTIVE_PREFIX_ + String(projectId || '');
}
function simpleV70CompletedKey_(token) {
  return 'NPLUS_SIMPLE_COMPLETED_V82_' + String(token || '');
}
function simpleV70ExternalRefKey_(projectId) {
  return 'NPLUS_SIMPLE_FILE_V72_' + String(projectId || '');
}
function simpleV70ReadExternalRef_(projectId, ss, found) {
  ss = ss || getDb_(true);
  if (found === undefined) found = findProjectRow_(ss, projectId);
  var projectIdFromRegistry = found && String(found.data.projectSpreadsheetId || '');
  if (projectIdFromRegistry) {
    var rawSheetId = found.data.projectSpreadsheetSheetId;
    var sheetIdFromRegistry = rawSheetId === '' || rawSheetId === null || rawSheetId === undefined ? NaN : Number(rawSheetId);
    if (!Number.isInteger(sheetIdFromRegistry) || sheetIdFromRegistry < 0) {
      throw new Error('ID tab pada referensi file project tidak valid. Snapshot lama tidak diubah.');
    }
    return {
      projectId:String(projectId),
      spreadsheetId:projectIdFromRegistry,
      sheetId:sheetIdFromRegistry,
      url:String(found.data.projectSpreadsheetUrl || '')
    };
  }
  var raw = PropertiesService.getScriptProperties().getProperty(simpleV70ExternalRefKey_(projectId));
  if (!raw) return null;
  var ref = JSON.parse(raw);
  if (!ref || !ref.spreadsheetId || !Number.isInteger(ref.sheetId) || ref.sheetId < 0 || String(ref.projectId) !== String(projectId)) {
    throw new Error('Referensi file project tidak valid. Snapshot lama tidak diubah.');
  }
  return ref;
}
function simpleV70ProjectSheet_(ss, projectId, ref) {
  if (ref === undefined) ref = simpleV70ReadExternalRef_(projectId, ss);
  if (!ref) return ss.getSheetByName(String(projectId || ''));
  var sh = SpreadsheetApp.openById(ref.spreadsheetId).getSheetByName(String(projectId));
  if (!sh || sh.getSheetId() !== ref.sheetId) throw new Error('Snapshot file project tidak ditemukan.');
  var manifest = simpleV70Manifest_(sh);
  if (!manifest || manifest.projectId !== String(projectId) || manifest.savedAt === 'SAVING') {
    throw new Error('Snapshot file project belum lengkap atau tidak sesuai.');
  }
  return sh;
}
function simpleV70SessionBook_(ss, session) {
  return session.externalSpreadsheetId ? SpreadsheetApp.openById(session.externalSpreadsheetId) : ss;
}
function simpleV70ContextFieldsV82_() {
  return [["namaStore","rangeSales","jenis","type","hk","tanggalBuka"],["staticFlagsJson","ruleBoundsJson","ruleMatched","ruleExplanation"],["calculationWindowStart","calculationWindowEnd","rangeSalesMethod"],["status","distributionType","sndAction","sndMatchStatus","isWhAllocation"],["spd","nPlusAfterSND","preSndNPlusFinal","rangeSalesRank","nPlusContrib","matrixNPlus","asq","contAsqPct","deviasiPct","gap"]];
}
function simpleV70ValidateContextV82_(context, recordIndex) {
  var fields = simpleV70ContextFieldsV82_();
  if (!context || context.v !== 82 || !Array.isArray(context.g) || context.g.length !== fields.length) {
    throw new Error('Format shared context tidak valid.');
  }
  context.g.forEach(function(part, groupIndex) {
    if (Number.isInteger(part) && part >= 0 && part < recordIndex) return;
    if (!Array.isArray(part)) throw new Error('Referensi shared context tidak valid.');
    var mask = part[0], count = 0;
    if (!Number.isInteger(mask) || mask < 0 || mask >= Math.pow(2,fields[groupIndex].length)) throw new Error('Mask shared context tidak valid.');
    for (var bits = mask; bits; bits >>= 1) count += bits & 1;
    if (part.length !== count + 1) throw new Error('Nilai shared context tidak lengkap.');
  });
}
function simpleV70DecodeSharedContextV82_(context, index, baseValues, cache) {
  if (!context || context.v !== 82) return simpleV70DecodeContextV80_(context);
  simpleV70ValidateContextV82_(context,index);
  var fields = simpleV70ContextFieldsV82_(), decoded = {};
  context.g.forEach(function(part, groupIndex) {
    if (typeof part === 'number') {
      var key = groupIndex + ':' + part;
      if (cache.has(key)) { Object.assign(decoded,cache.get(key)); return; }
      var original = JSON.parse(String(baseValues[part][11] || '{}'));
      simpleV70ValidateContextV82_(original,part);
      var inline = original.g[groupIndex];
      if (!Array.isArray(inline)) throw new Error('Referensi context harus menunjuk nilai asli.');
      var resolved = {}, cursor = 1;
      fields[groupIndex].forEach(function(field, bit) {
        if (inline[0] & (1 << bit)) {
          var value = inline[cursor++];
          resolved[field] = field === 'staticFlagsJson' || field === 'ruleBoundsJson' ? JSON.stringify(value) : value;
        }
      });
      if (cache.size < 20000) cache.set(key,resolved);
      Object.assign(decoded,resolved);
    } else {
      var cursor = 1;
      fields[groupIndex].forEach(function(field, bit) {
        if (part[0] & (1 << bit)) {
          var value = part[cursor++];
          decoded[field] = field === 'staticFlagsJson' || field === 'ruleBoundsJson' ? JSON.stringify(value) : value;
        }
      });
    }
  });
  return decoded;
}
function simpleV70DecodeWorkflowV82_(workflow) {
  if (!workflow || !workflow.snd || !workflow.snd.byArea) return workflow;
  Object.keys(workflow.snd.byArea).forEach(function(area) {
    var table = workflow.snd.byArea[area];
    if (!table || table.encoding !== 'SND_TABLE_V82') return;
    if (!Array.isArray(table.fields) || !Array.isArray(table.values) || !Array.isArray(table.rows) ||
        table.fields.some(function(field){return typeof field !== 'string';}) ||
        new Set(table.fields).size !== table.fields.length) throw new Error('Schema SND ringkas tidak valid.');
    workflow.snd.byArea[area] = table.rows.map(function(row) {
      if (!Array.isArray(row) || row.length % 2) throw new Error('Record SND ringkas tidak lengkap.');
      var record = {}, seen = new Set();
      for (var i = 0; i < row.length; i += 2) {
        var fieldIndex = row[i], valueIndex = row[i+1];
        if (!Number.isInteger(fieldIndex) || fieldIndex < 0 || fieldIndex >= table.fields.length ||
            !Number.isInteger(valueIndex) || valueIndex < 0 || valueIndex >= table.values.length || seen.has(fieldIndex)) {
          throw new Error('Referensi SND ringkas tidak valid.');
        }
        seen.add(fieldIndex);
        Object.defineProperty(record,table.fields[fieldIndex],{value:table.values[valueIndex] && typeof table.values[valueIndex] === 'object' ? JSON.parse(JSON.stringify(table.values[valueIndex])) : table.values[valueIndex],enumerable:true,writable:true,configurable:true});
      }
      return record;
    });
  });
  return workflow;
}
function simpleV70DecodeContextV80_(context) {
  if (!context || context.__simpleContextV80 !== 1) return context || {};
  var keys = {
    a:'status', b:'distributionType', c:'staticFlagsJson',
    d:'ruleBoundsJson', e:'sndAction', f:'sndMatchStatus',
    g:'isWhAllocation', h:'nPlusAfterSND', i:'preSndNPlusFinal',
    j:'namaStore', k:'rangeSales', l:'jenis', m:'type', n:'spd',
    o:'hk', p:'tanggalBuka', q:'ruleMatched', r:'ruleExplanation',
    s:'calculationWindowStart', t:'calculationWindowEnd',
    u:'rangeSalesRank', v:'rangeSalesMethod', w:'nPlusContrib',
    x:'matrixNPlus', y:'asq', z:'contAsqPct', A:'deviasiPct', B:'gap'
  };
  var decoded = {};
  Object.keys(keys).forEach(function(alias) {
    if (!Object.prototype.hasOwnProperty.call(context, alias)) return;
    var value = context[alias];
    if (alias === 'c' || alias === 'd') value = JSON.stringify(value);
    decoded[keys[alias]] = value;
  });
  return decoded;
}
function simpleV70DeleteProjectFiles_(ss, projectId) {
  // Called only by the explicit Delete Project operation while holding its lock.
  var props = PropertiesService.getScriptProperties();
  var active = props.getProperty(simpleV70ActiveKey_(projectId));
  if (active && readSimpleV70Session_(active)) throw new Error('Save project masih berjalan. Selesaikan atau batalkan Save sebelum menghapus project.');
  var queueKey = 'NPLUS_SIMPLE_PENDING_V71_' + String(projectId);
  var queue = JSON.parse(props.getProperty(queueKey) || '[]');
  queue.forEach(function(token) {
    var result = cleanupSimpleSaveJobV71_(projectId, token);
    if (!result.success || result.skipped) throw new Error(result.message || 'Backup project belum dapat dibersihkan.');
  });
  var ref = simpleV70ReadExternalRef_(projectId);
  if (ref) {
    if (ref.spreadsheetId === ss.getId()) throw new Error('Referensi file project tidak boleh menunjuk database utama.');
    DriveApp.getFileById(ref.spreadsheetId).setTrashed(true);
    props.deleteProperty(simpleV70ExternalRefKey_(projectId));
  }
  props.deleteProperty(queueKey);
}
function simpleV70CellLimitError_(err) {
  return /number of cells.*(?:above|limit)|cell limit|batas.*sel/i.test(String(err && err.message || err));
}
function simpleV70DatabaseCapacityError_(ss, requiredExtraCells, cause) {
  var detail = '';
  try {
    var usage = ss.getSheets().map(function(sh) {
      return {name:sh.getName(), cells:sh.getMaxRows() * sh.getMaxColumns()};
    }).sort(function(a,b) { return b.cells - a.cells; });
    var allocated = usage.reduce(function(sum,item) { return sum + item.cells; },0);
    var limitMatch = String(cause && cause.message || '').match(/limit of ([\d,]+)/i);
    var limit = limitMatch ? Number(limitMatch[1].replace(/,/g,'')) : null;
    function qty(value) { return String(value).replace(/\B(?=(\d{3})+(?!\d))/g,'.'); }
    detail = ' Teralokasi ' + qty(allocated) + ' cell.';
    if(limit) detail += ' Sisa menurut batas server ' + qty(Math.max(0,limit-allocated)) + ' cell.';
    if(requiredExtraCells) detail += ' Tahap ini memerlukan tambahan sekitar ' + qty(requiredExtraCells) + ' cell (metadata dapat menambah kebutuhan).';
    detail += ' Sheet terbesar: ' + usage.slice(0,3).map(function(item) {
      return item.name + ' (' + qty(item.cells) + ')';
    }).join(', ') + '.';
  } catch (ignoreDiagnostics) {}
  return new Error('Kapasitas sel spreadsheet database tidak cukup untuk Save.' + detail +
    ' Jalankan debugWorkbookCellUsageV61() untuk inventarisasi spreadsheet ' +
    DATABASE_SPREADSHEET_ID + '. Snapshot sebelumnya dan state dashboard tetap tersedia; jangan reload tab sebelum data berhasil disimpan atau dicadangkan.');
}

function simpleV70ReclaimEmptyGrid_(ss, projectId, saveToken) {
  // Only committed application snapshots qualify. Never delete records, footer
  // metadata, other sheets, or header-bearing columns left by legacy migration.
  // The lock prevents another application Save from starting during inspection.
  return withLock_(function() {
    var props = PropertiesService.getScriptProperties();
    var reclaimed = 0;
    ss.getSheets().forEach(function(sh) {
      try {
        var manifest = simpleV70Manifest_(sh);
        if(!manifest || manifest.savedAt === 'SAVING' || !manifest.savedAt ||
          !manifest.projectId || sh.getName() !== manifest.projectId ||
          simpleV70ReadExternalRef_(manifest.projectId)) return;
        var active = props.getProperty(simpleV70ActiveKey_(manifest.projectId));
        if(active && !(manifest.projectId === String(projectId) && active === String(saveToken))) return;
        var header = sh.getRange(2,1,1,2).getValues()[0];
        if(header[0] !== 'TYPE' || header[1] !== 'RecordID') return;
        var schemaColumns = ['NPLUS_SIMPLE_V78','NPLUS_SIMPLE_V82'].indexOf(manifest.version) >= 0 ? 12 :
          manifest.version === 'NPLUS_SIMPLE_V74' ? 9 :
          manifest.version === 'NPLUS_SIMPLE_V73' ? 8 : 6;
        var keepColumns = Math.max(schemaColumns,sh.getLastColumn(),
          typeof sh.getFrozenColumns === 'function' ? sh.getFrozenColumns() : 0);
        var keepRows = Math.max(2,sh.getLastRow(),
          manifest.totalRecords + manifest.targetCount + manifest.overrideCount + manifest.workflowChunks + 4,
          typeof sh.getFrozenRows === 'function' ? sh.getFrozenRows() : 0);
        var before = sh.getMaxRows() * sh.getMaxColumns();
        if(sh.getMaxColumns() > keepColumns) sh.deleteColumns(keepColumns+1,sh.getMaxColumns()-keepColumns);
        if(sh.getMaxRows() > keepRows) sh.deleteRows(keepRows+1,sh.getMaxRows()-keepRows);
        reclaimed += before - sh.getMaxRows() * sh.getMaxColumns();
      } catch (skipProtectedOrInvalidSheet) {
        // A protected/invalid snapshot must not prevent trying other safe candidates.
      }
    });
    if(reclaimed) SpreadsheetApp.flush();
    return reclaimed;
  });
}
function simpleV70InitSheet_(sh, projectId, totalRecords) {
  if (sh.getMaxColumns() < SIMPLE_V70_COLUMNS_) {
    sh.insertColumnsAfter(sh.getMaxColumns(), SIMPLE_V70_COLUMNS_ - sh.getMaxColumns());
  }
  sh.getRange(1, 1, 2, SIMPLE_V70_COLUMNS_).setValues([
    [SIMPLE_V70_VERSION_, String(projectId || ''), Number(totalRecords) || 0, 0, 0, 'SAVING', 0, '', '', '', '', ''],
    ['TYPE', 'RecordID', 'Branch', 'Store', 'PLU', 'NPlusCalculated', 'TargetQtyToko', 'NPlusAdjusted', 'NPlusFinal', 'ReviewStatus', 'Reason', 'ContextJSON']
  ]);
  sh.setFrozenRows(2);
  return sh;
}
function readSimpleV70Session_(token) {
  var raw = PropertiesService.getScriptProperties().getProperty(simpleV70SessionKey_(token));
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}
function writeSimpleV70Session_(token, session) {
  PropertiesService.getScriptProperties().setProperty(simpleV70SessionKey_(token), JSON.stringify(session || {}));
}
function deleteSimpleV70Session_(projectId, token) {
  var props = PropertiesService.getScriptProperties();
  try { props.deleteProperty(simpleV70SessionKey_(token)); } catch (e) {}
  try {
    var active = props.getProperty(simpleV70ActiveKey_(projectId));
    if (!active || String(active) === String(token)) props.deleteProperty(simpleV70ActiveKey_(projectId));
  } catch (e2) {}
}

function isProjectSimpleV70_(sh) {
  if (!sh || sh.getLastColumn() < SIMPLE_V70_LEGACY_COLUMNS_) return false;
  try {
    var version = String(sh.getRange(1, 1).getDisplayValue() || '').trim();
    return version === SIMPLE_V70_VERSION_ || version === 'NPLUS_SIMPLE_V78' || version === 'NPLUS_SIMPLE_V74' || version === SIMPLE_V70_PREVIOUS_VERSION_ ||
      version === SIMPLE_V70_LEGACY_VERSION_;
  }
  catch (e) { return false; }
}

function simpleV70Manifest_(sh) {
  if (!isProjectSimpleV70_(sh)) return null;
  var row = sh.getRange(1, 1, 1, Math.min(sh.getLastColumn(), SIMPLE_V70_COLUMNS_)).getValues()[0];
  return {
    version:String(row[0] || ''), projectId:String(row[1] || ''),
    totalRecords:Number(row[2]) || 0, targetCount:Number(row[3]) || 0,
    overrideCount:Number(row[4]) || 0, savedAt:row[5] || '',
    workflowChunks:['NPLUS_SIMPLE_V78','NPLUS_SIMPLE_V82'].indexOf(row[0]) >= 0 ? Number(row[6]) || 0 : 0
  };
}

function readProjectSimpleTargetMetaV70_(sh, manifest) {
  manifest = manifest || simpleV70Manifest_(sh);
  if (!manifest || manifest.savedAt === 'SAVING') {
    throw new Error('Snapshot Save belum selesai.');
  }
  var targetCount = Number(manifest.targetCount) || 0;
  var targetDataStart = Number(manifest.totalRecords) + 4;
  var storedColumns = Math.min(sh.getLastColumn(), SIMPLE_V70_COLUMNS_);
  var metaRows = targetCount > 0
    ? sh.getRange(targetDataStart, 1, targetCount, storedColumns).getValues()
    : [];
  var byBranchPlu = {}, byPlu = {};
  metaRows.forEach(function(row) {
    if (String(row[0] || '') !== 'TARGET') return;
    var legacy = manifest.version === SIMPLE_V70_LEGACY_VERSION_;
    var branch = String(row[1] || '');
    var targetBranch = legacy ? branch : String(row[2] || branch);
    var plu = String(row[legacy ? 2 : 3] || '');
    if (!plu) return;
    var targetOgm = row[legacy ? 4 : 5] === '' || row[legacy ? 4 : 5] === null
      ? null
      : Number(row[legacy ? 4 : 5]);
    var item = {
      branch:branch,
      targetBranch:targetBranch,
      plu:plu,
      product:row[legacy ? 3 : 4] || '',
      targetOgm:targetOgm,
      c2:row[legacy ? 5 : 6] === '' || row[legacy ? 5 : 6] === null
        ? null
        : Number(row[legacy ? 5 : 6]),
      targetQtyCabang:legacy || row[7] === undefined || row[7] === '' ||
        row[7] === null ? null : Number(row[7])
    };
    byBranchPlu[normV2_(branch) + '||' + plu] = item;
    if (!byPlu[plu]) {
      byPlu[plu] = {
        plu:plu,
        product:item.product,
        targetOgm:null,
        targetOgmByBranch:{},
        c2:item.c2
      };
    }
    var product = byPlu[plu];
    if (!product.product && item.product) product.product = item.product;
    if ((product.c2 === null || product.c2 === undefined) &&
        item.c2 !== null) product.c2 = item.c2;
    if (item.targetOgm !== null && Number.isFinite(item.targetOgm)) {
      if (product.targetOgm === null) product.targetOgm = 0;
      product.targetOgm += item.targetOgm;
      product.targetOgmByBranch[normV2_(targetBranch)] = item.targetOgm;
    }
  });
  return {rows:metaRows,byBranchPlu:byBranchPlu,byPlu:byPlu};
}

function simpleV70DeleteLegacyOutputs_(ss, projectId) {
  var safeProject = String(projectId || '').replace(/[\\\/\?\*\[\]:]/g, '_');
  var suffix = '_' + safeProject;
  var prefixes = ['ALL_', 'NAS_', 'TITIP_', 'ALL_SUM_', 'RESUME_', 'CALC_', 'SND_STATE_'];
  var removed = [];
  ss.getSheets().slice().forEach(function(sh) {
    var name = String(sh.getName() || '');
    if (name === String(projectId || '')) return;
    var owned = prefixes.some(function(prefix) {
      return name.indexOf(prefix) === 0 && name.slice(-suffix.length) === suffix;
    });
    if (!owned) return;
    try { ss.deleteSheet(sh); removed.push(name); } catch (e) {}
  });
  return removed;
}

function simpleV70PrepareSheet_(ss, projectId, totalRecords, sheetName) {
  // Build in a fresh sheet: no full-sheet clear, legacy cleanup, or capacity scan.
  // A growth failure leaves the last committed project sheet untouched.
  var sh = ss.insertSheet(sheetName);
  return simpleV70SizeAndInitSheet_(sh, projectId, totalRecords);
}
function simpleV70SizeAndInitSheet_(sh, projectId, totalRecords) {
  if (sh.getMaxColumns() > SIMPLE_V70_COLUMNS_) sh.deleteColumns(SIMPLE_V70_COLUMNS_ + 1, sh.getMaxColumns() - SIMPLE_V70_COLUMNS_);
  if (sh.getMaxColumns() < SIMPLE_V70_COLUMNS_) sh.insertColumnsAfter(sh.getMaxColumns(), SIMPLE_V70_COLUMNS_ - sh.getMaxColumns());
  var required = Number(totalRecords) + 4;
  if (sh.getMaxRows() < required) sh.insertRowsAfter(sh.getMaxRows(), required - sh.getMaxRows());
  else if (sh.getMaxRows() > required) sh.deleteRows(required + 1, sh.getMaxRows() - required);
  return simpleV70InitSheet_(sh, projectId, totalRecords);
}
function simpleV70CreateProjectFile_(projectId, totalRecords, session) {
  var book = SpreadsheetApp.create('N Plus Project - ' + String(projectId), 4, SIMPLE_V70_COLUMNS_);
  var sheets = book.getSheets();
  if (!sheets || !sheets.length) {
    var missingSheetError = new Error('Spreadsheet khusus project berhasil dibuat tanpa tab awal.');
    try { DriveApp.getFileById(book.getId()).setTrashed(true); }
    catch (cleanupErr) {
      throw new Error(missingSheetError.message + ' Gagal menghapus file ' +
        book.getId() + ': ' + String(cleanupErr && cleanupErr.message || cleanupErr));
    }
    throw missingSheetError;
  }
  session.externalSpreadsheetId = book.getId();
  session.createdExternalFile = true;
  try {
    writeSimpleV70Session_(session.token, session);
    var sh = sheets[0];
    sh.setName(session.sheetName);
    simpleV70SizeAndInitSheet_(sh, projectId, totalRecords);
    session.sheetId = sh.getSheetId();
    session.updatedAt = nowIso_();
    writeSimpleV70Session_(session.token, session);
    return sh;
  } catch (err) {
    var cleanupErrors = [];
    try { DriveApp.getFileById(book.getId()).setTrashed(true); }
    catch (cleanupErr) { cleanupErrors.push(cleanupErr); }
    session.externalSpreadsheetId = '';
    session.createdExternalFile = false;
    session.sheetId = null;
    try { writeSimpleV70Session_(session.token, session); }
    catch (restoreErr) { cleanupErrors.push(restoreErr); }
    if (cleanupErrors.length) {
      throw new Error(String(err && err.message || err) +
        '. Gagal membersihkan file staging ' + book.getId() + ': ' +
        cleanupErrors.map(function(item) {
          return String(item && item.message || item);
        }).join('; '));
    }
    throw err;
  }
}

function beginProjectSimpleSaveV70(projectId, totalRecords, userName) {
  var token = '', ss = null, session = null, staleToken = '';
  try {
    if (!projectId) return {success:false, message:'Project ID wajib diisi.'};
    totalRecords = Number(totalRecords) || 0;
    if (totalRecords <= 0 || totalRecords % 1) return {success:false, message:'Jumlah record tidak valid.'};
    ss = getDb_(true);
    ensureProjectsSchema_(ss);
    session = withLock_(function() {
      var found = findProjectRow_(ss, projectId);
      if (!found) return {success:false, message:'Project tidak ditemukan.'};
      if (String(found.data.finalStatus || '') === 'LOCKED' ||
          String(found.data.projectStage || '') === 'FINALIZED' ||
          String(found.data.projectStage || '') === 'EXPORTED') {
        return {success:false, message:'Project sudah FINALIZED/EXPORTED dan dikunci.'};
      }

      var props = PropertiesService.getScriptProperties();
      var previous = props.getProperty(simpleV70ActiveKey_(projectId));
      var previousSession = previous ? readSimpleV70Session_(previous) : null;
      if (previousSession) {
        var previousActivity = new Date(
          previousSession.updatedAt || previousSession.createdAt
        ).getTime();
        var idleFor = Date.now() - previousActivity;
        var writtenUntil = Number(previousSession.writtenUntil || 0);
        var zeroProgressExpired = writtenUntil === 0 &&
          Number.isFinite(previousActivity) &&
          idleFor >= SIMPLE_V70_ZERO_PROGRESS_IDLE_TIMEOUT_MS_;
        var stagingMissing = false;
        if (writtenUntil === 0 && previousSession.sheetName) {
          try {
            var previousBook = simpleV70SessionBook_(ss, previousSession);
            var previousSheet = previousBook.getSheetByName(previousSession.sheetName);
            stagingMissing = !previousSheet ||
              (previousSession.sheetId !== undefined && previousSession.sheetId !== null &&
                previousSheet.getSheetId() !== previousSession.sheetId);
          } catch (stagingCheckError) {
            stagingMissing = true;
          }
        }
        var expired = Number.isFinite(previousActivity) &&
          (writtenUntil === 0
            ? (zeroProgressExpired || stagingMissing)
            : idleFor >= SIMPLE_V70_SESSION_IDLE_TIMEOUT_MS_);
        if (!expired) {
          var lastProgress = Number(previousSession.writtenUntil || 0);
          var previousTotal = Number(previousSession.totalRecords || 0);
          var progressMessage = previousTotal > 0
            ? ' Progress terakhir ' + lastProgress + ' / ' + previousTotal + ' record.'
            : '';
          var waitMessage = writtenUntil === 0
            ? ' Tunggu paling lama 45 detik tanpa aktivitas Save; sesi belum ada progress akan dibersihkan otomatis.'
            : ' Tunggu 10 menit tanpa aktivitas Save lalu coba lagi; sesi yang tertinggal akan dibersihkan otomatis.';
          throw new Error(
            'Save project ini masih aktif atau baru terputus di sesi lain.' +
            progressMessage +
            waitMessage
          );
        }
        staleToken = previous;
      }
      token = Utilities.getUuid();
      var now = nowIso_();
      var externalRef = simpleV70ReadExternalRef_(projectId, ss, found);
      var current = simpleV70ProjectSheet_(ss, projectId, externalRef);
      var oldRef = readProjectLiteV64Ref_(projectId);
      var reserved = {
        token:token, projectId:String(projectId), totalRecords:totalRecords,
        sheetName:'_NPS71_' + token.replace(/-/g, ''),
        externalSpreadsheetId:externalRef ? externalRef.spreadsheetId : '',
        createdExternalFile:false,
        expectedExternalId:externalRef ? externalRef.spreadsheetId : '',
        expectedSheetId:current ? current.getSheetId() : null,
        expectedDriveId:oldRef ? String(oldRef.folderId || '') : '',
        writtenUntil:0, chunkHashes:{}, createdAt:now, updatedAt:now, user:getCurrentUser_(userName)
      };
      writeSimpleV70Session_(token, reserved);
      props.setProperty(simpleV70ActiveKey_(projectId), token);
      return reserved;
    });
    if (!session || !session.token) return session;
    // Only an expired session of this project is reclaimed. No workbook scan.
    if (staleToken) abortProjectSimpleSaveV70(projectId, staleToken);
    // Retry previously committed cleanup before allocating another snapshot.
    if (PropertiesService.getScriptProperties().getProperty('NPLUS_SIMPLE_PENDING_V71_' + String(projectId))) {
      cleanupProjectSimpleSaveV71(projectId, '');
    }
    var stagingBook = simpleV70SessionBook_(ss, session), sh;
    try {
      sh = simpleV70PrepareSheet_(stagingBook, projectId, totalRecords, session.sheetName);
    } catch (capacityErr) {
      if (!simpleV70CellLimitError_(capacityErr)) throw capacityErr;
      var partial = stagingBook.getSheetByName(session.sheetName);
      if (partial) stagingBook.deleteSheet(partial);
      if (!session.externalSpreadsheetId) {
        var reclaimed = simpleV70ReclaimEmptyGrid_(stagingBook,projectId,token);
        if (reclaimed > 0) {
          try { sh = simpleV70PrepareSheet_(stagingBook,projectId,totalRecords,session.sheetName); }
          catch (retryErr) {
            if (!simpleV70CellLimitError_(retryErr)) throw retryErr;
            partial = stagingBook.getSheetByName(session.sheetName);
            if (partial) stagingBook.deleteSheet(partial);
          }
        }
      }
      if (!sh) sh = simpleV70CreateProjectFile_(projectId,totalRecords,session);
    }
    session.sheetId = sh.getSheetId();
    writeSimpleV70Session_(token, session);
    var projectSpreadsheetUrl = session.externalSpreadsheetId
      ? SpreadsheetApp.openById(session.externalSpreadsheetId).getUrl() : '';
    return {success:true, saveToken:token, chunkSize:SIMPLE_V70_CHUNK_SIZE_,
      baselineEncoding:'JSON_ROWS_V80', maxChunkChars:4000000,
      gzipTransport:true, contextEncoding:'SHARED_CONTEXT_V82',
      totalRecords:totalRecords, implementationVersion:SIMPLE_V70_VERSION_, sheetName:String(projectId),
      projectSpreadsheetUrl:projectSpreadsheetUrl,
      storagePolicy:'PROJECT_FILE_FALLBACK_V79',
      storageKind:session.externalSpreadsheetId ? 'PROJECT_FILE' : 'DATABASE_SHEET'};
  } catch (err) {
    if (token) {
      abortProjectSimpleSaveV70(projectId, token);
    }
    return friendlyError_('beginProjectSimpleSaveV70', err);
  }
}

function appendProjectSimpleSaveV70(projectId, saveToken, offset, baselineRows) {
  var started = Date.now(), timings = {};
  try {
    // New clients may gzip the bounded JSON payload before crossing the RPC bridge.
    if (typeof baselineRows === 'string') {
      if (baselineRows.length > 4000000) throw new Error('Payload batch Save terlalu besar.');
      if (baselineRows.indexOf('GZIP_JSON_ROWS_V81:') === 0) {
        var compressed = Utilities.base64Decode(
          baselineRows.substring('GZIP_JSON_ROWS_V81:'.length)
        );
        baselineRows = Utilities.ungzip(
          Utilities.newBlob(compressed, 'application/gzip')
        ).getDataAsString('UTF-8');
        if (baselineRows.length > 4000000) {
          throw new Error('Payload hasil dekompresi melewati batas Save.');
        }
      }
      baselineRows = JSON.parse(baselineRows);
    }
    timings.decodeMs = Date.now() - started;
    offset = Number(offset) || 0;
    if (!Array.isArray(baselineRows) || !baselineRows.length) return {success:false, message:'Chunk baseline kosong.'};
    var props = PropertiesService.getScriptProperties();
    if (String(props.getProperty(simpleV70ActiveKey_(projectId)) || '') !== String(saveToken || '')) {
      return {success:false, message:'Sesi Save sudah digantikan oleh proses Save lain.'};
    }
    var session = readSimpleV70Session_(saveToken);
    if (!session || String(session.projectId) !== String(projectId)) return {success:false, message:'Sesi Save tidak ditemukan.'};
    if (offset + baselineRows.length > Number(session.totalRecords || 0)) return {success:false, message:'Chunk melebihi jumlah baseline.'};
    var writtenUntil = Number(session.writtenUntil || 0);
    var chunkHash = '';
    try {
      var digest = Utilities.computeDigest(
        Utilities.DigestAlgorithm.SHA_256,
        JSON.stringify(baselineRows),
        Utilities.Charset.UTF_8
      );
      chunkHash = Utilities.base64Encode(digest);
    } catch (hashError) {
      chunkHash = String(JSON.stringify(baselineRows).length);
    }
    if (offset < writtenUntil) {
      var hashes = session.chunkHashes || {};
      if (String(hashes[offset] || '') !== chunkHash) {
        return {success:false, message:'Urutan chunk Save tidak sesuai atau payload chunk berbeda.'};
      }
      return {success:true, saved:baselineRows.length, writtenUntil:writtenUntil,
        totalRecords:session.totalRecords, timings:{idempotentMs:Date.now()-started},
        implementationVersion:SIMPLE_V70_VERSION_};
    }
    if (offset !== writtenUntil) return {success:false, message:'Urutan chunk Save tidak sesuai.'};

    var openedAt = Date.now();
    var ss = session.externalSpreadsheetId ? null : getDb_(true);
    if (!session.sheetName) return {success:false, message:'Sesi Save lama. Muat ulang aplikasi sebelum Save.'};
    var sh = simpleV70SessionBook_(ss, session).getSheetByName(session.sheetName);
    if (!sh || sh.getSheetId() !== session.sheetId) return {success:false, message:'Sheet project Simple V70 tidak ditemukan.'};
    // Validate only the fixed staging header, never query the used grid extent
    // for every upload. A committed/wrong-project sheet cannot accept chunks.
    var header = sh.getRange(1, 1, 1, 6).getValues()[0];
    if (header[0] !== SIMPLE_V70_VERSION_ || String(header[1]) !== String(projectId) ||
        Number(header[2]) !== Number(session.totalRecords) || header[5] !== 'SAVING') {
      throw new Error('Header staging Save tidak sesuai sesi.');
    }

    timings.openMs = Date.now() - openedAt;
    var mappedAt = Date.now();
    var out = baselineRows.map(function(row, index) {
      row = row || [];
      if (row[10]) {
        var context = JSON.parse(String(row[10]));
        if (context && context.v === 82) simpleV70ValidateContextV82_(context, offset + index);
      }
      var calc = Number(row[4]);
      if (!Number.isFinite(calc)) calc = 0;
      var targetQty = row[5] === '' || row[5] === null || row[5] === undefined ? '' : Number(row[5]);
      if (targetQty !== '' && !Number.isFinite(targetQty)) targetQty = '';
      var adjusted = row[6] === '' || row[6] === null || row[6] === undefined ? calc : Number(row[6]);
      if (!Number.isFinite(adjusted)) adjusted = calc;
      var finalValue = row[7] === '' || row[7] === null || row[7] === undefined ? adjusted : Number(row[7]);
      if (!Number.isFinite(finalValue)) finalValue = adjusted;
      return ['BASE', String(row[0] || ''), String(row[1] || ''), String(row[2] || ''), String(row[3] || ''), calc, targetQty, adjusted, finalValue,
        String(row[8] || ''), String(row[9] || ''), String(row[10] || '')];
    });
    timings.mapMs = Date.now() - mappedAt;
    var writtenAt = Date.now();
    sh.getRange(offset + 3, 1, out.length, SIMPLE_V70_COLUMNS_).setValues(out);
    timings.writeMs = Date.now() - writtenAt;

    session.writtenUntil = offset + out.length;
    session.chunkHashes = session.chunkHashes || {};
    session.chunkHashes[offset] = chunkHash;
    session.updatedAt = nowIso_();
    writeSimpleV70Session_(saveToken, session);
    timings.totalMs = Date.now() - started;
    return {success:true, saved:out.length, writtenUntil:session.writtenUntil, totalRecords:session.totalRecords,
      timings:timings, implementationVersion:SIMPLE_V70_VERSION_};
  } catch (err) {
    return friendlyError_('appendProjectSimpleSaveV70', err);
  }
}

function normalizeSimpleTargetRowsV70_(rows) {
  return (Array.isArray(rows) ? rows : []).map(function(row) {
    row = row || [];
    return [
      'TARGET', String(row[0] || ''), String(row[1] || ''), String(row[2] || ''), String(row[3] || ''),
      row[4] === '' || row[4] === null || row[4] === undefined ? '' : Number(row[4]),
      row[5] === '' || row[5] === null || row[5] === undefined ? '' : Number(row[5]),
      row[6] === '' || row[6] === null || row[6] === undefined ? '' : Number(row[6]),
      ''
    ];
  }).filter(function(row) { return !!row[2]; });
}

function normalizeSimpleOverrideRowsV70_(rows) {
  return (Array.isArray(rows) ? rows : []).map(function(row) {
    row = row || [];
    return [
      'OVERRIDE', String(row[0] || ''),
      row[1] === '' || row[1] === null || row[1] === undefined ? '' : Number(row[1]),
      String(row[2] || ''), String(row[3] || ''), String(row[4] || ''), '', '', ''
    ];
  }).filter(function(row) { return !!row[1]; });
}

function simpleV70MoveStagingToProjectFile_(ss, projectId, session, sourceSheet) {
  var sourceBook = simpleV70SessionBook_(ss, session);
  var previousExternalId = String(session.externalSpreadsheetId || '');
  var previousCreatedFile = !!session.createdExternalFile;
  var projectBook = SpreadsheetApp.create(
    'N Plus Project - ' + String(projectId), 4, SIMPLE_V70_COLUMNS_
  );
  try {
    var sourceId = sourceSheet.getSheetId();
    var copied = sourceSheet.copyTo(projectBook);
    copied.setName(session.sheetName);
    var manifest = simpleV70Manifest_(copied);
    if (!manifest || manifest.projectId !== String(projectId) ||
        manifest.totalRecords !== Number(session.totalRecords) ||
        manifest.savedAt !== 'SAVING') {
      throw new Error('Salinan snapshot project tidak lolos verifikasi.');
    }
    projectBook.getSheets().forEach(function(sheet) {
      if (sheet.getSheetId() !== copied.getSheetId()) projectBook.deleteSheet(sheet);
    });
    session.externalSpreadsheetId = projectBook.getId();
    session.createdExternalFile = true;
    session.sheetId = copied.getSheetId();
    session.updatedAt = nowIso_();
    writeSimpleV70Session_(session.token, session);
    sourceBook.deleteSheet(sourceSheet);
    if (previousCreatedFile && previousExternalId &&
        previousExternalId !== projectBook.getId()) {
      DriveApp.getFileById(previousExternalId).setTrashed(true);
    }
    return copied;
  } catch (err) {
    session.externalSpreadsheetId = previousExternalId;
    session.createdExternalFile = previousCreatedFile;
    session.sheetId = sourceSheet.getSheetId();
    var rollbackErrors = [];
    try { writeSimpleV70Session_(session.token, session); }
    catch (restoreErr) { rollbackErrors.push(restoreErr); }
    try { DriveApp.getFileById(projectBook.getId()).setTrashed(true); }
    catch (cleanupErr) { rollbackErrors.push(cleanupErr); }
    if (rollbackErrors.length) {
      throw new Error(String(err && err.message || err) +
        '. Gagal membersihkan file staging ' + projectBook.getId() + ': ' +
        rollbackErrors.map(function(item) {
          return String(item && item.message || item);
        }).join('; '));
    }
    throw err;
  }
}

function finishProjectSimpleSaveV70(projectId, saveToken, targetRows, overrideRows, clientSummary, userName) {
  var committed = false;
  try {
    var props = PropertiesService.getScriptProperties();
    var completedRaw = props.getProperty(simpleV70CompletedKey_(saveToken));
    if (completedRaw) {
      try {
        var completed = JSON.parse(completedRaw);
        if (completed && String(completed.projectId) === String(projectId)) {
          return Object.assign({success:true, recovered:true}, completed);
        }
      } catch (completedParseError) {}
    }
    var session = readSimpleV70Session_(saveToken);
    if (!session || String(session.projectId) !== String(projectId) || !session.sheetName) throw new Error('Sesi Save tidak ditemukan atau memakai versi lama.');
    if (String(props.getProperty(simpleV70ActiveKey_(projectId)) || '') !== String(saveToken)) throw new Error('Sesi Save sudah tidak aktif.');
    if (Number(session.writtenUntil) !== Number(session.totalRecords)) throw new Error('Baseline belum lengkap.');
    var ss = getDb_(true), sh = simpleV70SessionBook_(ss, session).getSheetByName(session.sheetName);
    if (!sh || sh.getSheetId() !== session.sheetId) throw new Error('Sheet sementara tidak ditemukan.');
    var targets = normalizeSimpleTargetRowsV70_(targetRows), overrides = normalizeSimpleOverrideRowsV70_(overrideRows);
    var footer = [['TARGET','Branch','TargetBranch','PLU','Product','TargetOGM','C2','TargetQtyCabang','']].concat(targets,
      [['OVERRIDE','RecordID','NPlusFinal','ReviewStatus','Reason','ContextJSON','','','']], overrides);
    // Old clients may still send sparse overrides. Current clients put decisions
    // directly in BASE. Keep the legacy footer readable during rolling upgrades.
    var workflowJson = clientSummary && clientSummary.workflow
      ? JSON.stringify(clientSummary.workflow) : '';
    // Validate the compact feedback table before writing/committing a snapshot.
    if (workflowJson) simpleV70DecodeWorkflowV82_(JSON.parse(workflowJson));
    var workflowChunks = 0;
    for (var chunkOffset = 0; chunkOffset < workflowJson.length; chunkOffset += 30000) {
      footer.push(['WORKFLOW', workflowChunks++, workflowJson.slice(chunkOffset, chunkOffset + 30000)]);
    }
    footer = footer.map(function(row) {
      while (row.length < SIMPLE_V70_COLUMNS_) row.push('');
      return row;
    });
    var footerStart = Number(session.totalRecords) + 3;
    var requiredRows = footerStart + footer.length - 1;
    if (sh.getMaxRows() < requiredRows) {
      try { sh.insertRowsAfter(sh.getMaxRows(), requiredRows - sh.getMaxRows()); }
      catch (capacityErr) {
        if (!simpleV70CellLimitError_(capacityErr)) throw capacityErr;
        if (!session.externalSpreadsheetId) {
          var reclaimed = simpleV70ReclaimEmptyGrid_(ss,projectId,saveToken);
          if (reclaimed > 0) {
            try { sh.insertRowsAfter(sh.getMaxRows(),requiredRows-sh.getMaxRows()); }
            catch (retryErr) {
              if (!simpleV70CellLimitError_(retryErr)) throw retryErr;
            }
          }
        }
        if (sh.getMaxRows() < requiredRows) {
          sh = simpleV70MoveStagingToProjectFile_(ss,projectId,session,sh);
          try { sh.insertRowsAfter(sh.getMaxRows(),requiredRows-sh.getMaxRows()); }
          catch (externalCapacityErr) {
            if (!simpleV70CellLimitError_(externalCapacityErr)) throw externalCapacityErr;
            throw new Error('Snapshot project melebihi kapasitas satu spreadsheet khusus. Kurangi jumlah record atau pecah project sebelum Save.');
          }
        }
      }
    }
    // One batch for both sections; all large writes occur outside the global lock.
    sh.getRange(footerStart, 1, footer.length, SIMPLE_V70_COLUMNS_).setValues(footer);
    var now = nowIso_();
    sh.getRange(1, 1, 1, SIMPLE_V70_COLUMNS_).setValues([[
      SIMPLE_V70_VERSION_, String(projectId), Number(session.totalRecords), targets.length, overrides.length, now, workflowChunks, '', '', '', '', ''
    ]]);
    SpreadsheetApp.flush();
    var result = withLock_(function() {
      if (String(props.getProperty(simpleV70ActiveKey_(projectId)) || '') !== String(saveToken)) throw new Error('Sesi Save digantikan sebelum commit.');
      var found = findProjectRow_(ss, projectId);
      if (!found) throw new Error('Project tidak ditemukan.');
      if (String(found.data.finalStatus || '') === 'LOCKED' || ['FINALIZED','EXPORTED'].indexOf(String(found.data.projectStage || '')) >= 0) throw new Error('Project sudah dikunci.');
      var oldExternalRef = simpleV70ReadExternalRef_(projectId, ss, found);
      var old = simpleV70ProjectSheet_(ss, projectId, oldExternalRef);
      var oldRef = readProjectLiteV64Ref_(projectId);
      var oldProjectData = Object.assign({projectSpreadsheetId:'',projectSpreadsheetUrl:'',projectSpreadsheetSheetId:''}, found.data);
      var oldExternalProperty = props.getProperty(simpleV70ExternalRefKey_(projectId));
      if (String(oldExternalRef && oldExternalRef.spreadsheetId || '') !== String(session.expectedExternalId || '') ||
          (old ? old.getSheetId() : null) !== session.expectedSheetId || String(oldRef && oldRef.folderId || '') !== session.expectedDriveId) throw new Error('Snapshot project berubah selama Save. Muat ulang sebelum mencoba kembali.');
      var backupName = '_NPB71_' + String(saveToken).replace(/-/g, '');
      var patch = Object.assign({}, clientSummary || {}, {totalRecords:Number(session.totalRecords), formulaVersion:FORMULA_VERSION_V2, ruleVersion:RULE_VERSION_V2});
      var projectSpreadsheetUrl = session.externalSpreadsheetId
        ? SpreadsheetApp.openById(session.externalSpreadsheetId).getUrl() : '';
      patch.projectSpreadsheetId = String(session.externalSpreadsheetId || '');
      patch.projectSpreadsheetUrl = projectSpreadsheetUrl;
      patch.projectSpreadsheetSheetId = session.externalSpreadsheetId ? sh.getSheetId() : '';
      delete patch.workflow;
      var renamedOld = false, renamedNew = false, updated, registryUpdated = false;
      try {
        if (old) { old.setName(backupName); renamedOld = true; }
        sh.setName(String(projectId)); renamedNew = true;
        registryUpdated = true; // A registry write can partially succeed before throwing.
        updated = updateProjectRowV2_(ss, projectId, patch, getCurrentUser_(userName), found);
        if (!updated) throw new Error('Registry project gagal diperbarui.');
        registryUpdated = true;
        if (session.externalSpreadsheetId) {
          props.setProperty(simpleV70ExternalRefKey_(projectId), JSON.stringify({
            projectId:String(projectId), spreadsheetId:String(session.externalSpreadsheetId),
            sheetId:sh.getSheetId(), url:projectSpreadsheetUrl
          }));
        } else {
          props.deleteProperty(simpleV70ExternalRefKey_(projectId));
        }
        SpreadsheetApp.flush();
      } catch (err) {
        // Restore the last committed sheet if rename/registry update fails.
        var rollbackErrors = [];
        try { if (renamedNew) sh.setName(session.sheetName); } catch (rollbackErr) { rollbackErrors.push(rollbackErr); }
        try { if (renamedOld) old.setName(String(projectId)); } catch (rollbackErr) { rollbackErrors.push(rollbackErr); }
        try {
          if (registryUpdated) {
            updateProjectRowV2_(ss, projectId, oldProjectData, getCurrentUser_(userName), found);
          }
        } catch (rollbackErr) { rollbackErrors.push(rollbackErr); }
        try {
          if (oldExternalProperty === null) props.deleteProperty(simpleV70ExternalRefKey_(projectId));
          else props.setProperty(simpleV70ExternalRefKey_(projectId), oldExternalProperty);
        } catch (rollbackErr) { rollbackErrors.push(rollbackErr); }
        if (rollbackErrors.length) {
          throw new Error('Commit gagal: ' + String(err && err.message || err) +
            '. Pemulihan otomatis juga gagal: ' + rollbackErrors.map(function(item) {
              return String(item && item.message || item);
            }).join('; '));
        }
        throw err;
      }
      committed = true;
      var cleanup = {projectId:String(projectId), committedSheetId:sh.getSheetId(),
        backupSpreadsheetId:oldExternalRef ? oldExternalRef.spreadsheetId : '',
        backupName:renamedOld ? backupName : '', backupId:old ? old.getSheetId() : null,
        driveIds:oldRef ? [oldRef.folderId, oldRef.baselineFolderId].concat(oldRef.retiredFolderIds || []).filter(Boolean) : []};
      // Cleanup failure must not turn a committed Save into a reported failure.
      var warnings = [], cleanupToken = '';
      try {
        props.setProperty('NPLUS_SIMPLE_CLEANUP_V71_' + saveToken, JSON.stringify(cleanup)); cleanupToken = saveToken;
        var queueKey = 'NPLUS_SIMPLE_PENDING_V71_' + String(projectId);
        var queue = JSON.parse(props.getProperty(queueKey) || '[]');
        if (queue.indexOf(saveToken) < 0) queue.push(saveToken);
        props.setProperty(queueKey, JSON.stringify(queue));
      }
      catch (err) { warnings.push('Data tersimpan; backup lama belum dijadwalkan untuk cleanup.'); }
      try { if (oldRef) deleteProjectLiteV64Ref_(projectId); }
      catch (err) { warnings.push('Pointer Drive lama belum terhapus.'); }
      var completedResult = {projectId:String(projectId), count:Number(session.totalRecords),
        targetCount:targets.length, overrideCount:overrides.length,
        sheetName:String(projectId), lastUpdated:now,
        project:result && result.updated ? jsonSafeForClient_(result.updated) : {},
        implementationVersion:SIMPLE_V70_VERSION_, cleanupToken:cleanupToken, warnings:warnings,
        projectSpreadsheetUrl:result && result.updated ? (result.updated.projectSpreadsheetUrl || '') : '',
        storagePolicy:'PROJECT_FILE_FALLBACK_V79',
        storageKind:session.externalSpreadsheetId ? 'PROJECT_FILE' : 'DATABASE_SHEET'};
      try {
        props.setProperty(simpleV70CompletedKey_(saveToken), JSON.stringify(completedResult));
      } catch (completionWriteError) {}
      deleteSimpleV70Session_(projectId, saveToken);
      return {updated:updated, cleanupToken:cleanupToken, warnings:warnings};
    });
    return {success:true, count:Number(session.totalRecords), targetCount:targets.length, overrideCount:overrides.length,
      sheetName:String(projectId), lastUpdated:now, project:jsonSafeForClient_(result.updated),
      implementationVersion:SIMPLE_V70_VERSION_, cleanupToken:result.cleanupToken, warnings:result.warnings,
      projectSpreadsheetUrl:result.updated.projectSpreadsheetUrl || '',
      storagePolicy:'PROJECT_FILE_FALLBACK_V79',
      storageKind:session.externalSpreadsheetId ? 'PROJECT_FILE' : 'DATABASE_SHEET'};
  } catch (err) {
    var failure = friendlyError_('finishProjectSimpleSaveV70', err);
    failure.committed = committed;
    return failure;
  }
}

function cleanupSimpleSaveJobV71_(projectId, cleanupToken) {
  try {
    var props = PropertiesService.getScriptProperties(), key = 'NPLUS_SIMPLE_CLEANUP_V71_' + String(cleanupToken);
    var raw = props.getProperty(key);
    if (!raw) return {success:true};
    var job = JSON.parse(raw);
    if (String(job.projectId) !== String(projectId)) throw new Error('Cleanup project tidak sesuai.');
    var ss = getDb_(true), current = simpleV70ProjectSheet_(ss, projectId);
    if (!current || !isProjectSimpleV70_(current)) return {success:true, skipped:true};
    // Delete only server-recorded backup IDs, never client-supplied sheet names.
    if (job.backupName && job.backupName.indexOf('_NPB71_') === 0) {
      var backupBook = job.backupSpreadsheetId ? SpreadsheetApp.openById(job.backupSpreadsheetId) : ss;
      var old = backupBook.getSheetByName(job.backupName);
      var liveExternal = simpleV70ReadExternalRef_(projectId);
      var sameBook = String(job.backupSpreadsheetId || '') === String(liveExternal && liveExternal.spreadsheetId || '');
      if (old && old.getSheetId() === job.backupId && (!sameBook || old.getSheetId() !== current.getSheetId())) {
        if (job.backupSpreadsheetId && !sameBook && backupBook.getSheets().length === 1) {
          DriveApp.getFileById(job.backupSpreadsheetId).setTrashed(true);
        } else backupBook.deleteSheet(old);
      }
    }
    var liveRef = readProjectLiteV64Ref_(projectId);
    (job.driveIds || []).forEach(function(id, i, all) {
      if (all.indexOf(id) !== i || (liveRef && (id === liveRef.folderId || id === liveRef.baselineFolderId))) return;
      DriveApp.getFolderById(id).setTrashed(true);
    });
    props.deleteProperty(key);
    props.deleteProperty(simpleV70CompletedKey_(cleanupToken));
    return {success:true};
  } catch (err) { return friendlyError_('cleanupSimpleSaveJobV71_', err); }
}

function cleanupProjectSimpleSaveV71(projectId, cleanupToken) {
  try {
    var props = PropertiesService.getScriptProperties();
    var queueKey = 'NPLUS_SIMPLE_PENDING_V71_' + String(projectId);
    var queue = JSON.parse(props.getProperty(queueKey) || '[]');
    if (cleanupToken && queue.indexOf(cleanupToken) < 0) queue.push(cleanupToken);
    var completed = [], warnings = [];
    queue.forEach(function(token) {
      var result = cleanupSimpleSaveJobV71_(projectId, token);
      if (result.success && !result.skipped) completed.push(token);
      else warnings.push(result.message || 'Cleanup menunggu snapshot project aktif.');
    });
    withLock_(function() {
      // A newer Save may have appended a job while cleanup was running.
      var latest = JSON.parse(props.getProperty(queueKey) || '[]');
      var pending = latest.filter(function(token) { return completed.indexOf(token) < 0; });
      if (pending.length) props.setProperty(queueKey, JSON.stringify(pending));
      else props.deleteProperty(queueKey);
    });
    return {success:!warnings.length, warnings:warnings};
  } catch (err) { return friendlyError_('cleanupProjectSimpleSaveV71', err); }
}

function abortProjectSimpleSaveV70(projectId, saveToken) {
  try {
    return withLock_(function() {
      var session = readSimpleV70Session_(saveToken);
      if (!session || String(session.projectId) !== String(projectId)) return {success:true};
      if (session.sheetName && session.sheetName.indexOf('_NPS71_') === 0) {
        var ss = getDb_(true), book = simpleV70SessionBook_(ss, session);
        var sh = book.getSheetByName(session.sheetName);
        if (session.createdExternalFile) {
          var live = simpleV70ReadExternalRef_(projectId);
          if (!live || live.spreadsheetId !== session.externalSpreadsheetId) {
            DriveApp.getFileById(session.externalSpreadsheetId).setTrashed(true);
          }
        } else if (sh && (session.sheetId === undefined || session.sheetId === null || sh.getSheetId() === session.sheetId)) book.deleteSheet(sh);
      }
      deleteSimpleV70Session_(projectId, saveToken);
      return {success:true};
    });
  } catch (err) { return friendlyError_('abortProjectSimpleSaveV70', err); }
}

function readProjectSimpleV70_(sh, projectId) {
  var manifest = simpleV70Manifest_(sh);
  if (!manifest) throw new Error('Format Simple V70 tidak valid.');
  if (manifest.savedAt === 'SAVING') throw new Error('Snapshot Save belum selesai.');
  var total = manifest.totalRecords, targetCount = manifest.targetCount, overrideCount = manifest.overrideCount;
  var targetHeaderRow = total + 3;
  var targetDataStart = targetHeaderRow + 1;
  var overrideHeaderRow = targetDataStart + targetCount;
  var overrideDataStart = overrideHeaderRow + 1;

  var storedColumns = Math.min(sh.getLastColumn(), SIMPLE_V70_COLUMNS_);
  var targetMetaV70 = readProjectSimpleTargetMetaV70_(sh, manifest);
  var metaRows = targetMetaV70.rows;
  var byBranchPlu = targetMetaV70.byBranchPlu;
  var byPlu = targetMetaV70.byPlu;

  var overrideMap = {};
  var overrideRows = overrideCount > 0 ? sh.getRange(overrideDataStart, 1, overrideCount, storedColumns).getValues() : [];
  overrideRows.forEach(function(row) {
    if (String(row[0] || '') !== 'OVERRIDE') return;
    var id = String(row[1] || '').trim();
    if (!id) return;
    var ctx = {};
    try { ctx = row[5] ? simpleV70DecodeContextV80_(JSON.parse(String(row[5]))) : {}; } catch (e) { ctx = {}; }
    overrideMap[id] = {
      nPlusFinal:row[2], reviewStatus:String(row[3] || ''), adjustmentReason:String(row[4] || ''), context:ctx || {}
    };
  });

  var sndStateMapV96_ = simpleSndStateMapV96_(sh, projectId);
  var rows = [];
  if (total > 0) {
    var baseValues = sh.getRange(3, 1, total, storedColumns).getValues();
    var sharedContextCache = new Map();
    baseValues.forEach(function(row, recordIndex) {
      if (String(row[0] || '') !== 'BASE') return;
      var id = String(row[1] || '').trim();
      if (!id) return;
      var branch = String(row[2] || ''), store = String(row[3] || ''), plu = String(row[4] || '');
      var calc = Number(row[5]); if (!Number.isFinite(calc)) calc = 0;
      var meta = byBranchPlu[normV2_(branch) + '||' + plu] || null;
      var productMeta = byPlu[plu] || null;
      var ov = overrideMap[id] || null;
      if (['NPLUS_SIMPLE_V78','NPLUS_SIMPLE_V82'].indexOf(manifest.version) >= 0 && (row[9] || row[10] || row[11])) {
        var baseContext = {};
        if (row[11]) baseContext = simpleV70DecodeSharedContextV82_(JSON.parse(String(row[11])),recordIndex,baseValues,sharedContextCache);
        ov = {nPlusFinal:row[8], reviewStatus:String(row[9] || ''),
          adjustmentReason:String(row[10] || ''), context:baseContext};
      }
      var storedAdjusted = row[7] === '' || row[7] === null || row[7] === undefined ? null : Number(row[7]);
      if (!Number.isFinite(storedAdjusted)) storedAdjusted = null;
      var storedFinal = row[8] === '' || row[8] === null || row[8] === undefined ? null : Number(row[8]);
      if (!Number.isFinite(storedFinal)) storedFinal = null;
      var overrideFinal = ov && ov.nPlusFinal !== '' && ov.nPlusFinal !== null && ov.nPlusFinal !== undefined ? Number(ov.nPlusFinal) : null;
      if (!Number.isFinite(overrideFinal)) overrideFinal = null;
      var adjustedValue = storedAdjusted === null ? (overrideFinal === null ? calc : overrideFinal) : storedAdjusted;
      var finalValue = storedFinal === null ? (overrideFinal === null ? calc : overrideFinal) : storedFinal;
      var ctx = ov ? (ov.context || {}) : {};
      var record = {
        recordId:id, branch:branch, kdStore:store, namaStore:'', plu:plu,
        product:meta ? meta.product : (productMeta ? productMeta.product : ''),
        rangeSales:'', jenis:'', type:'', spd:'', hk:'', tanggalBuka:'', asq:'', contAsqPct:'',
        targetQtyCabang:meta && meta.targetQtyCabang !== null ? meta.targetQtyCabang : '',
        targetQtyToko:row[6] === undefined ? '' : row[6],
        nPlusContrib:'', matrixNPlus:'', deviasiPct:'', gap:'',
        c2:meta ? meta.c2 : (productMeta ? productMeta.c2 : ''),
        targetOgm:meta ? meta.targetOgm : null, targetBranch:meta ? meta.targetBranch : branch,
        nPlusCalculated:calc, nPlusFinal:finalValue, originalNPlusFinal:calc,
        nPlusAdjusted:adjustedValue, nPlusAfterReview:adjustedValue,
        nPlusAfterSND:ctx.nPlusAfterSND === undefined ? '' : ctx.nPlusAfterSND,
        preSndNPlusFinal:'', adjustment:finalValue - calc,
        status:String(ctx.status || (ov && ['RESOLVED','CONFIRMED'].indexOf(ov.reviewStatus) >= 0 ? 'ADJUSTED' : 'NORMAL')),
        anomaly:'', isWhAllocation:ctx.isWhAllocation ? 'YES' : 'NO',
        adjustmentReason:ov ? ov.adjustmentReason : '', distributionType:'',
        reviewStatus:ov ? ov.reviewStatus : '', sndAction:String(ctx.sndAction || ''),
        sndMatchStatus:String(ctx.sndMatchStatus || ''), ruleBoundsJson:'', staticFlagsJson:'',
        ruleMatched:'', ruleExplanation:'Detail calculation/anomaly tidak disimpan pada Simple V70.',
        formulaVersion:FORMULA_VERSION_V2, ruleVersion:RULE_VERSION_V2,
        lightweightSnapshot:'YES', lightweightSnapshotVersion:manifest.version
      };
      // Only descriptive/calculation context can supplement canonical BASE values.
      var contextFields = ['namaStore','rangeSales','jenis','type','spd','hk','tanggalBuka',
        'distributionType','staticFlagsJson','ruleBoundsJson','ruleMatched','ruleExplanation',
        'preSndNPlusFinal','calculationWindowStart','calculationWindowEnd','rangeSalesRank',
        'rangeSalesMethod','nPlusContrib','matrixNPlus','asq','contAsqPct','deviasiPct','gap'];
      contextFields.forEach(function(key) {
        if (Object.prototype.hasOwnProperty.call(ctx, key)) record[key] = ctx[key];
      });
      simpleSndApplyStateToRecordV96_(record, sndStateMapV96_[id]);
      rows.push(record);
    });
  }

  var workflow = null;
  if (manifest.workflowChunks) {
    var chunks = sh.getRange(overrideDataStart + overrideCount, 1, manifest.workflowChunks, 3).getValues();
    workflow = JSON.parse(chunks.map(function(row, index) {
      if (row[0] !== 'WORKFLOW' || Number(row[1]) !== index) throw new Error('Workflow snapshot không đầy đủ.');
      return String(row[2] || '');
    }).join(''));
    workflow = simpleV70DecodeWorkflowV82_(workflow);
  }
  return {
    sheet:sh, map:{}, rows:rows, lightweightSnapshot:true,
    meta:{rows:metaRows, byBranchPlu:byBranchPlu, byPlu:byPlu},
    reviewContextAvailable:['NPLUS_SIMPLE_V78','NPLUS_SIMPLE_V82'].indexOf(manifest.version) >= 0 && !!workflow && workflow.reviewContextAvailable !== false, calculationDetailAvailable:false,
    snapshotVersion:manifest.version, manifest:manifest, workflow:workflow
  };
}

// =====================================================================
// SAVE V65 — OBSERVABLE PROGRESS / DIAGNOSTICS
// =====================================================================
// Save remains Drive-backed. These helpers only expose execution progress so
// the browser can show the exact stage that is running/failing. Progress uses
// CacheService and never participates in the save transaction itself.
var LITE_SAVE_PROGRESS_TTL_V65_ = 21600; // 6 hours
var LITE_SAVE_IMPL_V65_ = 'V65_DRIVE_PROGRESS';

function liteSaveProgressKeyV65_(projectId) {
  var id = String(projectId || '').trim().replace(/[^A-Za-z0-9_.-]/g, '_');
  return id ? 'NPLUS_LITE_SAVE_PROGRESS_V65_' + id : '';
}

function setLiteSaveProgressV65_(projectId, patch) {
  var key = liteSaveProgressKeyV65_(projectId);
  if (!key) return;
  try {
    var cache = CacheService.getScriptCache();
    var current = {};
    try {
      var raw = cache.get(key);
      if (raw) current = JSON.parse(raw) || {};
    } catch (ignoreRead) { current = {}; }
    var next = {};
    Object.keys(current).forEach(function(k) { next[k] = current[k]; });
    Object.keys(patch || {}).forEach(function(k) { next[k] = patch[k]; });
    next.projectId = String(projectId || '');
    next.implementationVersion = LITE_SAVE_IMPL_V65_;
    next.updatedAt = nowIso_();
    if (next.percent !== undefined && next.percent !== null) {
      next.percent = Math.max(0, Math.min(100, Number(next.percent) || 0));
    }
    cache.put(key, JSON.stringify(next), LITE_SAVE_PROGRESS_TTL_V65_);
  } catch (ignoreProgress) {
    // Progress reporting must never make Save fail.
  }
}

function getProjectLiteSaveProgressV65(projectId) {
  var key = liteSaveProgressKeyV65_(projectId);
  if (!key) return { success:false, message:'Project ID tidak tersedia.', progress:null };
  try {
    var raw = CacheService.getScriptCache().get(key);
    return { success:true, progress:raw ? JSON.parse(raw) : null, implementationVersion:LITE_SAVE_IMPL_V65_ };
  } catch (err) {
    return { success:false, message:err.message || String(err), progress:null, implementationVersion:LITE_SAVE_IMPL_V65_ };
  }
}

function clearProjectLiteSaveProgressV65(projectId) {
  var key = liteSaveProgressKeyV65_(projectId);
  if (key) {
    try { CacheService.getScriptCache().remove(key); } catch (ignoreClear) {}
  }
  return { success:true };
}

function liteSaveStageLabelV65_(stage) {
  var labels = {
    PREPARE_CLIENT:'Menyiapkan data di browser',
    BEGIN_VALIDATE:'Validasi project',
    BEGIN_CLEANUP:'Membersihkan staging lama',
    BEGIN_CREATE_STAGING:'Menyiapkan staging Drive',
    BEGIN_READY:'Staging Drive siap',
    UPLOAD_BASELINE:'Mengunggah baseline N+',
    FINISH_VALIDATE:'Memvalidasi baseline lengkap',
    PREPARE_METADATA:'Menyiapkan Target / override / audit',
    WRITE_META:'Menyimpan Target dan C2 ke Drive',
    WRITE_OVERRIDES:'Menyimpan adjustment / review override',
    WRITE_AUDIT:'Menyimpan audit trail',
    WRITE_SUMMARY:'Menyimpan summary project',
    WRITE_MANIFEST:'Menutup snapshot Drive',
    RENAME_SNAPSHOT:'Menandai snapshot siap commit',
    PROJECT_REGISTRY_VALIDATE:'Memvalidasi registry PROJECTS',
    PROJECT_REGISTRY_UPDATE:'Memperbarui summary pada PROJECTS',
    SNAPSHOT_POINTER:'Mengaktifkan pointer snapshot baru',
    CLEANUP_PROJECT_SHEET:'Menghapus sheet record lama',
    CLEANUP_CALC_META:'Menghapus CALC_META lama',
    RETIRE_OLD_SNAPSHOT:'Membersihkan snapshot lama',
    COMPLETE:'Save selesai',
    FAILED:'Save gagal'
  };
  return labels[String(stage || '')] || String(stage || 'Memproses Save').replace(/_/g, ' ');
}

function workbookCellDiagnosticsV65_(ss) {
  try {
    var sheets = (ss || getDb_(true)).getSheets().map(function(sh) {
      return {
        sheet:sh.getName(),
        rows:Number(sh.getMaxRows()) || 0,
        columns:Number(sh.getMaxColumns()) || 0,
        cells:(Number(sh.getMaxRows()) || 0) * (Number(sh.getMaxColumns()) || 0)
      };
    }).sort(function(a,b){ return b.cells - a.cells; });
    var total = sheets.reduce(function(sum,x){ return sum + x.cells; },0);
    return {
      totalCells:total,
      limit:20000000,
      remaining:20000000-total,
      topSheets:sheets.slice(0,5)
    };
  } catch (ignoreDiag) { return null; }
}

function beginProjectLiteSaveV60(projectId, totalRecords, userName) {
  setLiteSaveProgressV65_(projectId,{status:'RUNNING',stage:'BEGIN_VALIDATE',stageLabel:liteSaveStageLabelV65_('BEGIN_VALIDATE'),percent:2,message:'Memvalidasi project sebelum Save...',processed:0,total:Number(totalRecords)||0});
  try {
    if (!projectId) return { success:false, message:'Project ID wajib diisi.' };
    totalRecords = Number(totalRecords) || 0;
    if (totalRecords <= 0) return { success:false, message:'Tidak ada baseline N+ untuk disimpan.' };

    return withLock_(function() {
      var ss = getDb_(true);
      var found = findProjectRow_(ss, projectId);
      if (!found) return { success:false, message:'Project tidak ditemukan.' };
      if (String(found.data.finalStatus || '') === 'LOCKED' ||
          String(found.data.projectStage || '') === 'FINALIZED' ||
          String(found.data.projectStage || '') === 'EXPORTED') {
        return { success:false, message:'Project sudah FINALIZED/EXPORTED dan dikunci.' };
      }

      setLiteSaveProgressV65_(projectId,{stage:'BEGIN_CLEANUP',stageLabel:liteSaveStageLabelV65_('BEGIN_CLEANUP'),percent:3,message:'Membersihkan staging Save lama...'});

      // Important: clean failed V60 sheet staging and old V7 orphan staging
      // BEFORE starting. This can recover millions of cells from the workbook.
      cleanupLiteV60Sessions_(ss, projectId);

      var token = Utilities.getUuid();
      var projectFolder = calculationProjectFolderV48_(projectId);
      var folder = projectFolder.createFolder(liteV60DriveFolderName_(token));
      var now = nowIso_();
      folder.createFile(Utilities.newBlob(JSON.stringify({
        version:'NPLUS_LITE_SAVE_V61',
        projectId:String(projectId),
        token:token,
        totalRecords:totalRecords,
        createdAt:now
      }), 'application/json', '_MANIFEST.json'));

      var session = {
        token:token,
        projectId:String(projectId),
        storageKind:'DRIVE_V61',
        totalRecords:totalRecords,
        writtenUntil:0,
        createdAt:now,
        createdAtMs:Date.now(),
        updatedAt:now,
        user:getCurrentUser_(userName)
      };
      writeLiteV60Session_(token, session);

      return {
        success:true,
        saveToken:token,
        chunkSize:LITE_V60_CHUNK_SIZE_,
        totalRecords:totalRecords,
        storageKind:'DRIVE_V61',
        implementationVersion:LITE_SAVE_IMPL_V65_,
        workbookCellsBefore:workbookCellCountV60_(ss)
      };
    });
  } catch (err) {
    setLiteSaveProgressV65_(projectId,{status:'FAILED',stage:'BEGIN_VALIDATE',stageLabel:liteSaveStageLabelV65_('BEGIN_VALIDATE'),message:'Save gagal saat memulai: '+(err&&err.message?err.message:String(err)),error:err&&err.message?err.message:String(err)});
    var responseBeginV65_=friendlyError_('beginProjectLiteSaveV60', err);
    if(responseBeginV65_&&typeof responseBeginV65_==='object'){responseBeginV65_.stage='BEGIN_VALIDATE';responseBeginV65_.stageLabel=liteSaveStageLabelV65_('BEGIN_VALIDATE');responseBeginV65_.implementationVersion=LITE_SAVE_IMPL_V65_;}
    return responseBeginV65_;
  }
}

function appendProjectLiteSaveV60(projectId, saveToken, offset, baselineRows) {
  try {
    offset = Number(offset) || 0;
    if (!Array.isArray(baselineRows) || !baselineRows.length) {
      return { success:false, message:'Chunk baseline kosong.' };
    }

    var session = readLiteV60Session_(saveToken);
    if (!session || String(session.projectId) !== String(projectId)) {
      return { success:false, message:'Sesi lightweight Save tidak ditemukan.' };
    }
    if (session.storageKind !== 'DRIVE_V61') {
      return { success:false, message:'Sesi Save memakai format staging lama. Klik Save ulang.' };
    }
    if (offset !== Number(session.writtenUntil || 0)) {
      return { success:false, message:'Urutan chunk Save tidak sesuai.' };
    }
    if (offset + baselineRows.length > Number(session.totalRecords || 0)) {
      return { success:false, message:'Chunk melebihi total baseline.' };
    }

    var folder = findLiteV60DriveFolder_(projectId, saveToken);
    if (!folder) return { success:false, message:'Folder staging lightweight Save tidak ditemukan.' };

    var rows = baselineRows.map(function(row) {
      row = row || [];
      return [
        String(row[0] || ''),
        String(row[1] || ''),
        String(row[2] || ''),
        String(row[3] || ''),
        Number(row[4]) || 0,
        String(row[5] || ''),
        String(row[6] || ''),
        String(row[7] || '')
      ];
    });

    var fileName = liteV60ChunkFileName_(offset);
    var oldFiles = folder.getFilesByName(fileName);
    while (oldFiles.hasNext()) {
      try { oldFiles.next().setTrashed(true); } catch (ignoreOld) {}
    }
    folder.createFile(Utilities.newBlob(JSON.stringify({
      offset:offset,
      count:rows.length,
      rows:rows
    }), 'application/json', fileName));

    session.writtenUntil = offset + rows.length;
    session.updatedAt = nowIso_();
    writeLiteV60Session_(saveToken, session);
    var uploadRatioV65_ = Number(session.totalRecords || 0) > 0 ? session.writtenUntil / Number(session.totalRecords) : 0;
    setLiteSaveProgressV65_(projectId,{
      status:'RUNNING',stage:'UPLOAD_BASELINE',stageLabel:liteSaveStageLabelV65_('UPLOAD_BASELINE'),
      percent:6 + Math.round(uploadRatioV65_ * 64),
      message:'Mengunggah baseline N+ '+session.writtenUntil+' / '+session.totalRecords+' record...',
      processed:session.writtenUntil,total:session.totalRecords
    });

    return {
      success:true,
      implementationVersion:LITE_SAVE_IMPL_V65_,
      saved:rows.length,
      writtenUntil:session.writtenUntil,
      totalRecords:session.totalRecords
    };
  } catch (err) {
    setLiteSaveProgressV65_(projectId,{status:'FAILED',stage:'UPLOAD_BASELINE',stageLabel:liteSaveStageLabelV65_('UPLOAD_BASELINE'),message:'Upload baseline gagal: '+(err&&err.message?err.message:String(err)),error:err&&err.message?err.message:String(err)});
    var responseAppendV65_=friendlyError_('appendProjectLiteSaveV60', err);
    if(responseAppendV65_&&typeof responseAppendV65_==='object'){responseAppendV65_.stage='UPLOAD_BASELINE';responseAppendV65_.stageLabel=liteSaveStageLabelV65_('UPLOAD_BASELINE');responseAppendV65_.implementationVersion=LITE_SAVE_IMPL_V65_;}
    return responseAppendV65_;
  }
}

function finishProjectLiteSaveV60(projectId, saveToken, metaRows, overrideRows, auditEntries, clientSummary, userName) {
  var prepared = false;
  var currentStageV65_='FINISH_VALIDATE';
  setLiteSaveProgressV65_(projectId,{status:'RUNNING',stage:currentStageV65_,stageLabel:liteSaveStageLabelV65_(currentStageV65_),percent:72,message:'Memvalidasi baseline sebelum commit...'});
  try {
    var ss = getDb_(true);
    var session = readLiteV60Session_(saveToken);
    if (!session || String(session.projectId) !== String(projectId)) {
      return { success:false, message:'Sesi lightweight Save tidak ditemukan.' };
    }
    if (session.storageKind !== 'DRIVE_V61') {
      return { success:false, message:'Sesi lightweight Save memakai format lama. Klik Save ulang.' };
    }
    if (Number(session.writtenUntil || 0) !== Number(session.totalRecords || 0)) {
      return { success:false, message:'Baseline belum lengkap: ' + Number(session.writtenUntil || 0) + ' / ' + Number(session.totalRecords || 0) + '.' };
    }

    var found = findProjectRow_(ss, projectId);
    if (!found) return { success:false, message:'Project tidak ditemukan.' };
    if (String(found.data.finalStatus || '') === 'LOCKED' ||
        String(found.data.projectStage || '') === 'FINALIZED' ||
        String(found.data.projectStage || '') === 'EXPORTED') {
      return { success:false, message:'Project sudah FINALIZED/EXPORTED dan dikunci.' };
    }

    var folder = findLiteV60DriveFolder_(projectId, saveToken);
    if (!folder) return { success:false, message:'Folder staging lightweight Save tidak ditemukan.' };

    currentStageV65_='PREPARE_METADATA';
    setLiteSaveProgressV65_(projectId,{stage:currentStageV65_,stageLabel:liteSaveStageLabelV65_(currentStageV65_),percent:74,message:'Menyiapkan Target, override dan audit...'});
    var normalizedMeta = normalizeLiteMetaRowsV60_(metaRows);
    var normalizedOverrides = normalizeLiteOverrideRowsV60_(overrideRows);
    auditEntries = Array.isArray(auditEntries) ? auditEntries : [];
    var oldRef = readProjectLiteV64Ref_(projectId);
    var previousDriveAudit = [];
    if (oldRef && oldRef.folderId) {
      try { previousDriveAudit = readProjectLiteAuditV64_(projectId); } catch (ignoreOldAudit) {}
    }
    var mergedAudit = previousDriveAudit.concat(auditEntries);

    // Prepare all durable snapshot metadata in Drive. Baseline chunk files are
    // already present from appendProjectLiteSaveV60; no spreadsheet rows/cells
    // are added here.
    currentStageV65_='WRITE_META';
    setLiteSaveProgressV65_(projectId,{stage:currentStageV65_,stageLabel:liteSaveStageLabelV65_(currentStageV65_),percent:77,message:'Menyimpan '+normalizedMeta.length+' Target/C2 metadata ke Drive...'});
    replaceJsonFileInFolderV64_(folder, '_META.json', normalizedMeta);
    currentStageV65_='WRITE_OVERRIDES';
    setLiteSaveProgressV65_(projectId,{stage:currentStageV65_,stageLabel:liteSaveStageLabelV65_(currentStageV65_),percent:81,message:'Menyimpan '+normalizedOverrides.length+' adjustment/review override...'});
    replaceJsonFileInFolderV64_(folder, '_OVERRIDES.json', normalizedOverrides);
    currentStageV65_='WRITE_AUDIT';
    setLiteSaveProgressV65_(projectId,{stage:currentStageV65_,stageLabel:liteSaveStageLabelV65_(currentStageV65_),percent:84,message:'Menyimpan '+mergedAudit.length+' audit entry...'});
    replaceJsonFileInFolderV64_(folder, '_AUDIT.json', mergedAudit);
    currentStageV65_='WRITE_SUMMARY';
    setLiteSaveProgressV65_(projectId,{stage:currentStageV65_,stageLabel:liteSaveStageLabelV65_(currentStageV65_),percent:87,message:'Menyimpan summary project...'});
    replaceJsonFileInFolderV64_(folder, '_SUMMARY.json', clientSummary || {});
    currentStageV65_='WRITE_MANIFEST';
    setLiteSaveProgressV65_(projectId,{stage:currentStageV65_,stageLabel:liteSaveStageLabelV65_(currentStageV65_),percent:89,message:'Finalisasi manifest snapshot Drive...'});
    replaceJsonFileInFolderV64_(folder, '_MANIFEST.json', {
      version:LITE_V64_VERSION_,
      status:'COMMITTED',
      projectId:String(projectId),
      totalRecords:Number(session.totalRecords || 0),
      chunkSize:LITE_V60_CHUNK_SIZE_,
      metaCount:normalizedMeta.length,
      overrideCount:normalizedOverrides.length,
      auditCount:mergedAudit.length,
      createdAt:session.createdAt,
      committedAt:nowIso_()
    });
    currentStageV65_='RENAME_SNAPSHOT';
    setLiteSaveProgressV65_(projectId,{stage:currentStageV65_,stageLabel:liteSaveStageLabelV65_(currentStageV65_),percent:90,message:'Menandai snapshot Drive siap commit...'});
    try { folder.setName('_LITE_SNAPSHOT_V64_' + String(projectId).replace(/[^A-Za-z0-9_-]/g,'_') + '_' + String(saveToken).slice(0,8)); } catch (ignoreRename) {}
    prepared = true;

    var user = getCurrentUser_(userName || session.user);
    var now = nowIso_();
    currentStageV65_='PROJECT_REGISTRY_VALIDATE';
    setLiteSaveProgressV65_(projectId,{stage:currentStageV65_,stageLabel:liteSaveStageLabelV65_(currentStageV65_),percent:92,message:'Memvalidasi registry PROJECTS sebelum commit...',debug:workbookCellDiagnosticsV65_(ss)});
    var result = withLock_(function() {
      var ssLocked = getDb_(true);
      var foundLocked = findProjectRow_(ssLocked, projectId);
      if (!foundLocked) throw new Error('Project tidak ditemukan saat commit.');
      if (String(foundLocked.data.finalStatus || '') === 'LOCKED' ||
          String(foundLocked.data.projectStage || '') === 'FINALIZED' ||
          String(foundLocked.data.projectStage || '') === 'EXPORTED') {
        throw new Error('Project sudah FINALIZED/EXPORTED dan dikunci.');
      }

      var patch = Object.assign({}, clientSummary || {});
      patch.totalRecords = Number(session.totalRecords || 0);
      patch.formulaVersion = FORMULA_VERSION_V2;
      patch.ruleVersion = RULE_VERSION_V2;
      if (!patch.projectStage && !patch.status) patch.projectStage = foundLocked.data.projectStage || foundLocked.data.status || 'CALCULATED';
      if (patch.projectStage && !patch.status) patch.status = patch.projectStage;
      if (patch.status && !patch.projectStage) patch.projectStage = patch.status;

      // Update existing PROJECTS row only; this does not add workbook cells.
      currentStageV65_='PROJECT_REGISTRY_UPDATE';
      setLiteSaveProgressV65_(projectId,{stage:currentStageV65_,stageLabel:liteSaveStageLabelV65_(currentStageV65_),percent:94,message:'Memperbarui summary project pada sheet PROJECTS...',debug:workbookCellDiagnosticsV65_(ssLocked)});
      var updated = updateProjectRowV2_(ssLocked, projectId, patch, user);
      var ref = {
        version:LITE_V64_VERSION_,
        projectId:String(projectId),
        folderId:folder.getId(),
        totalRecords:Number(session.totalRecords || 0),
        metaCount:normalizedMeta.length,
        overrideCount:normalizedOverrides.length,
        updatedAt:now
      };
      currentStageV65_='SNAPSHOT_POINTER';
      setLiteSaveProgressV65_(projectId,{stage:currentStageV65_,stageLabel:liteSaveStageLabelV65_(currentStageV65_),percent:96,message:'Mengaktifkan pointer snapshot baru...'});
      writeProjectLiteV64Ref_(projectId, ref);
      return {updated:updated, ref:ref};
    });

    var warnings = [];

    // The Drive snapshot is now authoritative. Remove the old per-project
    // record sheet if present; this RETURNS workbook cells instead of consuming
    // more. Failure to delete is only a warning because the new snapshot is
    // already committed and referenced atomically above.
    currentStageV65_='CLEANUP_PROJECT_SHEET';
    setLiteSaveProgressV65_(projectId,{stage:currentStageV65_,stageLabel:liteSaveStageLabelV65_(currentStageV65_),percent:97,message:'Membersihkan sheet record project lama...'});
    try {
      var oldProjectSheet = ss.getSheetByName(String(projectId || ''));
      if (oldProjectSheet) ss.deleteSheet(oldProjectSheet);
    } catch (sheetCleanupErr) {
      warnings.push('Snapshot Drive sudah tersimpan, tetapi sheet record lama belum terhapus: ' + sheetCleanupErr.message);
    }
    currentStageV65_='CLEANUP_CALC_META';
    setLiteSaveProgressV65_(projectId,{stage:currentStageV65_,stageLabel:liteSaveStageLabelV65_(currentStageV65_),percent:98,message:'Membersihkan CALC_META lama...'});
    try {
      var oldMeta = findSheetV2_(ss, calculationMetaSheetNameV50_(projectId));
      if (oldMeta) ss.deleteSheet(oldMeta);
    } catch (metaCleanupErr) {
      warnings.push('CALC_META lama belum terhapus: ' + metaCleanupErr.message);
    }

    // Retire the previous V64 snapshot only after the new pointer is live.
    currentStageV65_='RETIRE_OLD_SNAPSHOT';
    setLiteSaveProgressV65_(projectId,{stage:currentStageV65_,stageLabel:liteSaveStageLabelV65_(currentStageV65_),percent:99,message:'Membersihkan snapshot Drive lama...'});
    if (oldRef && oldRef.folderId && String(oldRef.folderId) !== String(folder.getId())) {
      try { DriveApp.getFolderById(oldRef.folderId).setTrashed(true); } catch (oldFolderErr) {
        warnings.push('Snapshot Drive lama belum terhapus otomatis.');
      }
    }

    deleteLiteV60Session_(saveToken);
    currentStageV65_='COMPLETE';
    setLiteSaveProgressV65_(projectId,{status:'COMPLETED',stage:currentStageV65_,stageLabel:liteSaveStageLabelV65_(currentStageV65_),percent:100,message:'Project berhasil disimpan.',processed:Number(session.totalRecords||0),total:Number(session.totalRecords||0),debug:workbookCellDiagnosticsV65_(ss)});

    return {
      success:true,
      implementationVersion:LITE_SAVE_IMPL_V65_,
      lightweight:true,
      version:LITE_V64_VERSION_,
      storage:'DRIVE',
      count:Number(session.totalRecords || 0),
      metaCount:normalizedMeta.length,
      overrideCount:normalizedOverrides.length,
      auditCount:mergedAudit.length,
      lastUpdated:now,
      workbookCellsAfter:workbookCellCountV60_(ss),
      warnings:warnings,
      project:jsonSafeForClient_(result.updated)
    };
  } catch (err) {
    var diagV65_=null;
    try { diagV65_=workbookCellDiagnosticsV65_(typeof ss!=='undefined'&&ss?ss:null); } catch(ignoreDiagV65_) {}
    setLiteSaveProgressV65_(projectId,{
      status:'FAILED',stage:currentStageV65_,stageLabel:liteSaveStageLabelV65_(currentStageV65_),percent:null,
      message:'Gagal pada tahap '+liteSaveStageLabelV65_(currentStageV65_)+': '+(err&&err.message?err.message:String(err)),
      error:err&&err.message?err.message:String(err),debug:diagV65_
    });
    var response = friendlyError_('finishProjectLiteSaveV60', err);
    if (response && typeof response === 'object') {
      response.preparedInDrive = prepared;
      response.retryable = true;
      response.stage = currentStageV65_;
      response.stageLabel = liteSaveStageLabelV65_(currentStageV65_);
      response.implementationVersion = LITE_SAVE_IMPL_V65_;
      response.debug = diagV65_;
      response.message = (response.message || 'Lightweight Save gagal.') +
        ' [Tahap: ' + liteSaveStageLabelV65_(currentStageV65_) + ']' +
        (prepared ? ' Snapshot Drive sementara masih dipertahankan agar Save dapat dicoba ulang.' : '');
    }
    return response;
  }
}

function abortProjectLiteSaveV60(projectId, saveToken) {
  try {
    return withLock_(function() {
      var ss = getDb_(true);
      var session = readLiteV60Session_(saveToken);
      if (session && String(session.projectId) === String(projectId)) {
        try { deleteLiteV60Storage_(ss, session); } catch (ignoreStorage) {}
        deleteLiteV60Session_(saveToken);
      }
      return { success:true };
    });
  } catch (err) {
    return friendlyError_('abortProjectLiteSaveV60', err);
  }
}



// Diagnostic helper: safe/read-only. Run manually from Apps Script editor if
// Save ever reports the 20M-cell limit again.
function debugWorkbookCellUsageV61() {
  try {
    var ss = getDb_(true);
    var rows = ss.getSheets().map(function(sh) {
      var cells = (Number(sh.getMaxRows()) || 0) * (Number(sh.getMaxColumns()) || 0);
      return {
        sheet:sh.getName(),
        rows:sh.getMaxRows(),
        columns:sh.getMaxColumns(),
        cells:cells,
        usedRows:sh.getLastRow(),
        usedColumns:sh.getLastColumn(),
        emptyGridCells:cells - sh.getLastRow() * sh.getLastColumn(),
        compactProject:isProjectSimpleV70_(sh)
      };
    }).sort(function(a,b) { return b.cells - a.cells; });
    var total = rows.reduce(function(sum, item) { return sum + item.cells; }, 0);
    var report = {
      success:true,
      totalCells:total,
      limit:20000000,
      remaining:Math.max(0, 20000000 - total),
      sheetCount:rows.length,
      sheets:rows
    };
    var logReport = {
      success:report.success,
      totalCells:report.totalCells,
      limit:report.limit,
      remaining:report.remaining,
      sheetCount:report.sheetCount,
      topSheets:rows.slice(0,30),
      omittedSheetCount:Math.max(0,rows.length-30)
    };
    var serialized = JSON.stringify(logReport);
    Logger.log('Workbook cell usage: ' + serialized);
    if (typeof console !== 'undefined' && console.log) {
      console.log('Workbook cell usage: ' + serialized);
    }
    try {
      var ui = SpreadsheetApp.getUi();
      var lines = [
        'Allocated: ' + report.totalCells + ' / ' + report.limit,
        'Remaining: ' + report.remaining,
        'Sheets: ' + report.sheetCount,
        '',
        'Largest sheets:'
      ];
      logReport.topSheets.forEach(function(item) {
        lines.push(item.sheet + ': ' + item.cells + ' cells (' +
          item.rows + ' x ' + item.columns + '), used ' +
          item.usedRows + ' x ' + item.usedColumns);
      });
      if (logReport.omittedSheetCount) {
        lines.push('... ' + logReport.omittedSheetCount + ' more sheet(s); details are in the returned report.');
      }
      ui.alert('Workbook cell usage', lines.join('\n'), ui.ButtonSet.OK);
    } catch (uiError) {
      Logger.log('Workbook cell usage dialog unavailable: ' +
        String(uiError && uiError.message || uiError));
    }
    return report;
  } catch (err) {
    return friendlyError_('debugWorkbookCellUsageV61', err);
  }
}


// =====================================================================
// LIGHTWEIGHT SAVE V64 — DRIVE-BACKED BASELINE
// =====================================================================
// V63 still attempted to materialize ~100k baseline rows into the workbook.
// That can fail when N Plus Database is already close to Google Sheets' 20M
// cell cap. V64 keeps the lightweight baseline, target meta and sparse
// overrides inside the project Drive folder and stores only a tiny pointer in
// Script Properties. The PROJECTS registry row remains the spreadsheet summary.
// =====================================================================

var LITE_V64_VERSION_ = 'NPLUS_LITE_V64_DRIVE';
var LITE_V64_REF_PREFIX_ = 'NPLUS_LITE_V64_PROJECT_';

function liteV64RefKey_(projectId) {
  return LITE_V64_REF_PREFIX_ + String(projectId || '');
}

function readProjectLiteV64Ref_(projectId) {
  var raw = PropertiesService.getScriptProperties().getProperty(liteV64RefKey_(projectId));
  if (!raw) return null;
  try {
    var ref = JSON.parse(raw);
    return ref && ref.folderId ? ref : null;
  } catch (e) {
    return null;
  }
}

function writeProjectLiteV64Ref_(projectId, ref) {
  PropertiesService.getScriptProperties().setProperty(liteV64RefKey_(projectId), JSON.stringify(ref || {}));
}

function deleteProjectLiteV64Ref_(projectId) {
  PropertiesService.getScriptProperties().deleteProperty(liteV64RefKey_(projectId));
}

function hasProjectLiteV64_(projectId) {
  return !!readProjectLiteV64Ref_(projectId);
}

function replaceJsonFileInFolderV64_(folder, name, value) {
  var files = folder.getFilesByName(name);
  while (files.hasNext()) {
    try { files.next().setTrashed(true); } catch (ignore) {}
  }
  return folder.createFile(Utilities.newBlob(JSON.stringify(value === undefined ? null : value), 'application/json', name));
}

function readJsonFileFromFolderV64_(folder, name, fallbackValue) {
  var files = folder.getFilesByName(name);
  if (!files.hasNext()) return fallbackValue;
  try {
    return JSON.parse(files.next().getBlob().getDataAsString('UTF-8'));
  } catch (e) {
    return fallbackValue;
  }
}

function openProjectLiteFolderV64_(projectId) {
  var ref = readProjectLiteV64Ref_(projectId);
  if (!ref || !ref.folderId) return null;
  var folder = DriveApp.getFolderById(ref.folderId);
  return {ref:ref, folder:folder};
}

function buildLiteMetaIndexV64_(metaRows) {
  var rows = [], byBranchPlu = {}, byPlu = {};
  (metaRows || []).forEach(function(row) {
    row = row || [];
    var item = {
      branch:String(row[0] || ''), targetBranch:String(row[1] || ''),
      plu:String(row[2] || ''), product:row[3] || '', targetQty:null,
      targetOgm:row[4] === '' || row[4] === null || row[4] === undefined ? null : Number(row[4]),
      c2:row[5] === '' || row[5] === null || row[5] === undefined ? null : Number(row[5])
    };
    if (!item.branch || !item.plu) return;
    rows.push(item);
    byBranchPlu[normV2_(item.branch) + '||' + item.plu] = item;
    if (!byPlu[item.plu]) {
      byPlu[item.plu] = {plu:item.plu, product:item.product, targetOgm:null, targetOgmByBranch:{}, c2:item.c2};
    }
    var p = byPlu[item.plu];
    if (!p.product && item.product) p.product = item.product;
    if ((p.c2 === null || p.c2 === undefined) && item.c2 !== null) p.c2 = item.c2;
    if (item.targetOgm !== null && Number.isFinite(item.targetOgm)) {
      if (p.targetOgm === null) p.targetOgm = 0;
      p.targetOgm += item.targetOgm;
      p.targetOgmByBranch[normV2_(item.targetBranch || item.branch)] = item.targetOgm;
    }
  });
  return {rows:rows, byBranchPlu:byBranchPlu, byPlu:byPlu};
}

function buildLiteOverrideIndexV64_(overrideRows) {
  var out = {};
  (overrideRows || []).forEach(function(row) {
    var id = String(row && row[0] || '').trim();
    if (!id) return;
    var payload = {};
    try { payload = row[1] ? JSON.parse(String(row[1])) : {}; } catch (e) { payload = {}; }
    out[id] = payload || {};
  });
  return out;
}

function readProjectLiteMetaV64_(projectId) {
  var opened = openProjectLiteFolderV64_(projectId);
  if (!opened) return {rows:[],byBranchPlu:{},byPlu:{}};
  var metaRows = readJsonFileFromFolderV64_(opened.folder, '_META.json', []);
  return buildLiteMetaIndexV64_(metaRows);
}

function readProjectLiteAuditV64_(projectId) {
  var opened = openProjectLiteFolderV64_(projectId);
  if (!opened) return [];
  var rows = readJsonFileFromFolderV64_(opened.folder, '_AUDIT.json', []);
  return Array.isArray(rows) ? rows : [];
}

function readProjectLiteSnapshotV64_(projectId) {
  var opened = openProjectLiteFolderV64_(projectId);
  if (!opened) throw new Error('Snapshot V64 tidak ditemukan.');
  var folder = opened.folder;
  var manifest = readJsonFileFromFolderV64_(folder, '_MANIFEST.json', {});
  if (String(manifest.version || '') !== LITE_V64_VERSION_ || String(manifest.status || '') !== 'COMMITTED') {
    throw new Error('Snapshot V64 belum committed atau manifest tidak valid.');
  }
  var total = Number(manifest.totalRecords || opened.ref.totalRecords || 0);
  var chunkSize = Number(manifest.chunkSize || LITE_V60_CHUNK_SIZE_) || LITE_V60_CHUNK_SIZE_;
  var meta = buildLiteMetaIndexV64_(readJsonFileFromFolderV64_(folder, '_META.json', []));
  var overrides = buildLiteOverrideIndexV64_(readJsonFileFromFolderV64_(folder, '_OVERRIDES.json', []));
  var rows = [];

  for (var offset = 0; offset < total; offset += chunkSize) {
    var values = readLiteV60DriveChunk_(folder, offset);
    values.forEach(function(row) {
      var id = String(row[0] || '').trim();
      if (!id) return;
      var branch = String(row[1] || '').trim();
      var store = String(row[2] || '').trim();
      var plu = String(row[3] || '').trim();
      var calc = Number(row[4]);
      if (!Number.isFinite(calc)) calc = 0;
      var distribution = String(row[5] || '').trim();
      var rangeSales = String(row[6] || '').trim();
      var systemStatus = String(row[7] || '').trim();
      var m = meta.byBranchPlu[normV2_(branch) + '||' + plu] || null;
      var ov = overrides[id] || null;
      var finalValue = ov && ov.nPlusFinal !== '' && ov.nPlusFinal !== null && ov.nPlusFinal !== undefined ? Number(ov.nPlusFinal) : calc;
      if (!Number.isFinite(finalValue)) finalValue = calc;
      var effectiveStatus = ov && ov.status ? ov.status : (systemStatus || 'NORMAL');
      var normalizedSystemStatus = normV2_(systemStatus || effectiveStatus).replace(/_/g, ' ');
      var historicalAnomaly = ['NEED REVIEW','WARNING','EXCEPTION','CONFIRMATION REQUIRED'].indexOf(normalizedSystemStatus) >= 0;
      rows.push({
        recordId:id, branch:branch, kdStore:store, namaStore:'', plu:plu,
        product:m ? m.product : (meta.byPlu[plu] ? meta.byPlu[plu].product : ''),
        rangeSales:rangeSales, jenis:'', type:'', spd:'', hk:'', tanggalBuka:'',
        asq:'', contAsqPct:'', targetQtyCabang:'', targetQtyToko:'',
        nPlusContrib:'', matrixNPlus:'', deviasiPct:'', gap:'',
        c2:m ? m.c2 : (meta.byPlu[plu] ? meta.byPlu[plu].c2 : ''),
        targetOgm:m ? m.targetOgm : null,
        targetBranch:m ? m.targetBranch : branch,
        nPlusCalculated:calc, nPlusFinal:finalValue, originalNPlusFinal:calc,
        nPlusAdjusted:ov && ov.nPlusAdjusted !== '' && ov.nPlusAdjusted !== undefined ? ov.nPlusAdjusted : finalValue,
        nPlusAfterReview:ov && ov.nPlusAfterReview !== '' && ov.nPlusAfterReview !== undefined ? ov.nPlusAfterReview : finalValue,
        nPlusAfterSND:ov && ov.nPlusAfterSND !== '' && ov.nPlusAfterSND !== undefined ? ov.nPlusAfterSND : '',
        preSndNPlusFinal:'', adjustment:finalValue-calc,
        status:effectiveStatus,
        anomaly:historicalAnomaly ? ('Historical ' + (systemStatus || effectiveStatus)) : '',
        isWhAllocation:ov && String(ov.isWhAllocation || '').toUpperCase() === 'YES' ? 'YES' : 'NO',
        adjustmentReason:ov ? (ov.adjustmentReason || '') : '',
        distributionType:distribution,
        reviewStatus:ov ? (ov.reviewStatus || '') : '',
        sndAction:ov ? (ov.sndAction || '') : '',
        sndMatchStatus:ov ? (ov.sndMatchStatus || '') : '',
        ruleBoundsJson:'', staticFlagsJson:'',
        ruleMatched:historicalAnomaly ? (systemStatus || effectiveStatus) : '',
        ruleExplanation:historicalAnomaly
          ? 'Historical lightweight snapshot menyimpan status anomaly, tetapi tidak menyimpan detail formula/rule explanation.'
          : 'Detail calculation tidak disimpan pada lightweight snapshot.',
        formulaVersion:FORMULA_VERSION_V2, ruleVersion:RULE_VERSION_V2,
        lightweightSnapshot:'YES', lightweightSnapshotVersion:LITE_V64_VERSION_
      });
    });
  }

  return {
    sheet:null, map:{}, rows:rows, lightweightSnapshot:true, meta:meta,
    reviewContextAvailable:true, snapshotVersion:LITE_V64_VERSION_
  };
}

function projectSummaryFromStoredRowV64_(ss, projectId, operationContext) {
  var found = operationContext && operationContext.found !== undefined
    ? operationContext.found : findProjectRow_(ss, projectId);
  var p = found && found.data ? found.data : {};
  return {
    totalRecords:Number(p.totalRecords)||0,
    totalStore:Number(p.totalStore)||0,
    totalPLU:Number(p.totalPLU)||0,
    totalBranch:Number(p.totalBranch)||0,
    normal:Number(p.normal)||0,
    needReview:Number(p.needReview)||0,
    adjusted:Number(p.adjusted)||0,
    finalized:Number(p.finalized)||0,
    reviewProgress:Number(p.reviewProgress)||0,
    nPlusCalculated:Number(p.nPlusCalculated)||0,
    nPlusFinal:Number(p.nPlusFinal)||0,
    nPlusChange:Number(p.nPlusChange)||0,
    nationalRecords:Number(p.nationalRecords)||0,
    titipRecords:Number(p.titipRecords)||0,
    unclassifiedRecords:Number(p.unclassifiedRecords)||0,
    finalizationProgress:Number(p.finalizationProgress)||0,
    targetOgmReady:String(p.targetOgmReady).toUpperCase() !== 'FALSE',
    targetOgmInvalidCount:0,
    rawComplete:String(p.rawComplete).toUpperCase() !== 'FALSE',
    calculationComplete:String(p.calculationComplete).toUpperCase() !== 'FALSE',
    allReady:String(p.allReady).toUpperCase() === 'TRUE' || p.allReady === true,
    classificationComplete:String(p.classificationComplete).toUpperCase() !== 'FALSE',
    validationBlockingCount:Number(p.validationBlockingCount)||0,
    unresolvedAnomalyCount:Number(p.unresolvedAnomalyCount)||0,
    adjustmentCount:Number(p.adjustmentCount)||0,
    resumeGeneratedAt:p.resumeGeneratedAt||'', exportGeneratedAt:p.exportGeneratedAt||'',
    derivedStatus:p.projectStage||p.status||'CALCULATED'
  };
}

function getProjectLiteStorageInfoV64(projectId) {
  try {
    var ref = readProjectLiteV64Ref_(projectId);
    if (!ref) return {success:true,exists:false,projectId:String(projectId||'')};
    var folder = DriveApp.getFolderById(ref.folderId);
    var manifest = readJsonFileFromFolderV64_(folder, '_MANIFEST.json', {});
    return {success:true,exists:true,ref:ref,manifest:manifest,folderName:folder.getName(),workbookCells:workbookCellCountV60_(getDb_(true))};
  } catch (err) {
    return friendlyError_('getProjectLiteStorageInfoV64', err);
  }
}

// =====================================================================
// HISTORICAL LOAD V86 — CHUNKED SIMPLE V82/V78 LOADER + DIAGNOSTICS
// =====================================================================
// The legacy loadProjectData() reconstructs every historical row into a wide
// object and serializes the entire project in one RPC. Large (100k+) projects
// can therefore exceed the browser's 120s watchdog even though the saved
// Simple V82 snapshot itself is healthy. V86 keeps that legacy endpoint for
// old snapshots, but loads current Simple V78/V82 projects as:
//   metadata -> compact BASE chunks -> browser reconstruction -> async audit.
// =====================================================================
var HIST_LOAD_V86_TTL_SECONDS_ = 1800;
var HIST_LOAD_V86_CHUNK_SIZE_ = 5000;
var HIST_LOAD_V86_SESSION_PREFIX_ = 'NPLUS_HIST_LOAD_V86_';
var HIST_LOAD_V86_PROGRESS_PREFIX_ = 'NPLUS_HIST_PROGRESS_V86_';

function historicalLoadV86SessionKey_(token) {
  return HIST_LOAD_V86_SESSION_PREFIX_ + String(token || '');
}
function historicalLoadV86ProgressKey_(projectId) {
  return HIST_LOAD_V86_PROGRESS_PREFIX_ + String(projectId || '').replace(/[^A-Za-z0-9_.-]/g, '_');
}
function setHistoricalLoadProgressV86_(projectId, patch) {
  var key = historicalLoadV86ProgressKey_(projectId);
  if (!key) return;
  try {
    var cache = CacheService.getScriptCache();
    var current = {};
    try {
      var raw = cache.get(key);
      if (raw) current = JSON.parse(raw) || {};
    } catch (ignoreRead) {}
    Object.keys(patch || {}).forEach(function(k) { current[k] = patch[k]; });
    current.projectId = String(projectId || '');
    current.updatedAt = nowIso_();
    current.implementationVersion = 'HIST_LOAD_V86';
    cache.put(key, JSON.stringify(current), HIST_LOAD_V86_TTL_SECONDS_);
  } catch (ignoreProgress) {}
}
function getProjectHistoricalLoadProgressV86(projectId) {
  try {
    var raw = CacheService.getScriptCache().get(historicalLoadV86ProgressKey_(projectId));
    return {success:true, progress:raw ? JSON.parse(raw) : null, implementationVersion:'HIST_LOAD_V86'};
  } catch (err) {
    return {success:false, message:err.message || String(err), progress:null, implementationVersion:'HIST_LOAD_V86'};
  }
}
function readProjectSimpleWorkflowV86_(sh, manifest) {
  if (!manifest || !manifest.workflowChunks) return null;
  var total = Number(manifest.totalRecords) || 0;
  var targetCount = Number(manifest.targetCount) || 0;
  var overrideCount = Number(manifest.overrideCount) || 0;
  var targetDataStart = total + 4;
  var overrideHeaderRow = targetDataStart + targetCount;
  var overrideDataStart = overrideHeaderRow + 1;
  var workflowStart = overrideDataStart + overrideCount;
  var chunks = sh.getRange(workflowStart, 1, manifest.workflowChunks, 3).getValues();
  var text = chunks.map(function(row, index) {
    if (String(row[0] || '') !== 'WORKFLOW' || Number(row[1]) !== index) {
      throw new Error('Workflow snapshot tidak lengkap pada chunk ' + index + '.');
    }
    return String(row[2] || '');
  }).join('');
  if (!text) return null;
  return simpleV70DecodeWorkflowV82_(JSON.parse(text));
}
function beginProjectHistoricalLoadV86(projectId) {
  var started = Date.now();
  try {
    projectId = String(projectId || '').trim();
    if (!projectId) return {success:false, message:'Project ID wajib diisi.'};
    setHistoricalLoadProgressV86_(projectId, {stage:'OPEN_DATABASE', percent:2, message:'Membuka database project...'});

    var ss = getDb_();
    var projectInfo = findProjectRow_(ss, projectId);
    if (!projectInfo) return {success:false, message:'Project tidak ditemukan.'};

    setHistoricalLoadProgressV86_(projectId, {stage:'OPEN_SNAPSHOT', percent:6, message:'Membuka snapshot project...'});
    var ref = simpleV70ReadExternalRef_(projectId, ss, projectInfo);
    var sh = simpleV70ProjectSheet_(ss, projectId, ref);
    if (!sh || !isProjectSimpleV70_(sh)) {
      return {success:true, fastSupported:false, reason:'Snapshot bukan Simple V70/V78/V82.', project:jsonSafeForClient_(projectInfo.data)};
    }
    var manifest = simpleV70Manifest_(sh);
    if (!manifest || manifest.savedAt === 'SAVING') throw new Error('Snapshot Save belum selesai atau manifest tidak valid.');
    var fastVersions = ['NPLUS_SIMPLE_V78','NPLUS_SIMPLE_V82'];
    if (fastVersions.indexOf(manifest.version) < 0) {
      return {success:true, fastSupported:false, reason:'Snapshot ' + manifest.version + ' menggunakan legacy loader.', project:jsonSafeForClient_(projectInfo.data)};
    }

    setHistoricalLoadProgressV86_(projectId, {stage:'READ_METADATA', percent:10, message:'Membaca Target/C2 dan workflow...'});
    var targetMeta = readProjectSimpleTargetMetaV70_(sh, manifest);
    var workflow = readProjectSimpleWorkflowV86_(sh, manifest);
    var token = Utilities.getUuid();
    var session = {
      token:token,
      projectId:projectId,
      spreadsheetId:sh.getParent().getId(),
      sheetId:sh.getSheetId(),
      sheetName:sh.getName(),
      totalRecords:Number(manifest.totalRecords) || 0,
      storedColumns:Math.min(sh.getLastColumn(), SIMPLE_V70_COLUMNS_),
      snapshotVersion:String(manifest.version || ''),
      createdAt:Date.now()
    };
    CacheService.getScriptCache().put(
      historicalLoadV86SessionKey_(token),
      JSON.stringify(session),
      HIST_LOAD_V86_TTL_SECONDS_
    );

    setHistoricalLoadProgressV86_(projectId, {
      stage:'READY_FOR_CHUNKS', percent:12,
      message:'Metadata siap. Baseline akan dimuat per chunk.',
      total:session.totalRecords, processed:0
    });
    return {
      success:true,
      fastSupported:true,
      implementationVersion:'HIST_LOAD_V86',
      loadToken:token,
      chunkSize:HIST_LOAD_V86_CHUNK_SIZE_,
      totalRecords:session.totalRecords,
      snapshotVersion:session.snapshotVersion,
      project:jsonSafeForClient_(projectInfo.data),
      workflow:jsonSafeForClient_(workflow),
      projectTargetSummary:{
        source:'SIMPLE_V70_PROJECT_SHEET',
        sourceLabel:'Project sheet (Target OGM + C2)',
        byPlu:jsonSafeForClient_(targetMeta.byPlu || {})
      },
      targetMeta:{
        byBranchPlu:jsonSafeForClient_(targetMeta.byBranchPlu || {}),
        byPlu:jsonSafeForClient_(targetMeta.byPlu || {})
      },
      lightweightSnapshot:true,
      lightweightSnapshotVersion:session.snapshotVersion,
      reviewContextAvailable:!!workflow && workflow.reviewContextAvailable !== false,
      calculationDetailAvailable:false,
      simpleProjectSheet:true,
      timings:{beginMs:Date.now()-started}
    };
  } catch (err) {
    setHistoricalLoadProgressV86_(projectId, {stage:'FAILED_BEGIN', message:err.message || String(err)});
    return friendlyError_('beginProjectHistoricalLoadV86', err);
  }
}
function loadProjectHistoricalChunkV86(projectId, loadToken, offset, limit) {
  var started = Date.now();
  try {
    projectId = String(projectId || '').trim();
    offset = Math.max(0, Number(offset) || 0);
    limit = Math.max(1, Math.min(10000, Number(limit) || HIST_LOAD_V86_CHUNK_SIZE_));
    var rawSession = CacheService.getScriptCache().get(historicalLoadV86SessionKey_(loadToken));
    if (!rawSession) return {success:false, message:'Sesi historical load kedaluwarsa. Klik Continue Review kembali.'};
    var session = JSON.parse(rawSession);
    if (String(session.projectId) !== projectId) return {success:false, message:'Sesi historical load tidak sesuai project.'};
    if (offset >= session.totalRecords) return {success:true, rows:[], offset:offset, count:0, total:session.totalRecords, done:true};

    var count = Math.min(limit, session.totalRecords - offset);
    var percent = 12 + Math.round(((offset) / Math.max(1, session.totalRecords)) * 70);
    setHistoricalLoadProgressV86_(projectId, {
      stage:'READ_BASE_CHUNK', percent:percent,
      message:'Membaca baseline ' + (offset + 1) + ' - ' + (offset + count) + '...',
      processed:offset, total:session.totalRecords, offset:offset, count:count
    });

    var book = SpreadsheetApp.openById(session.spreadsheetId);
    var sh = book.getSheetByName(session.sheetName);
    if (!sh || sh.getSheetId() !== session.sheetId) throw new Error('Sheet snapshot berubah atau tidak ditemukan.');
    var values = sh.getRange(3 + offset, 1, count, session.storedColumns).getValues();
    var processed = offset + values.length;
    setHistoricalLoadProgressV86_(projectId, {
      stage:'READ_BASE_CHUNK',
      percent:12 + Math.round((processed / Math.max(1, session.totalRecords)) * 70),
      message:'Baseline terbaca ' + processed + ' / ' + session.totalRecords + '.',
      processed:processed, total:session.totalRecords, offset:offset, count:values.length
    });
    return {
      success:true,
      rows:jsonSafeForClient_(values),
      offset:offset,
      count:values.length,
      total:session.totalRecords,
      done:processed >= session.totalRecords,
      snapshotVersion:session.snapshotVersion,
      timingMs:Date.now()-started
    };
  } catch (err) {
    setHistoricalLoadProgressV86_(projectId, {stage:'FAILED_CHUNK', message:err.message || String(err), offset:offset});
    return friendlyError_('loadProjectHistoricalChunkV86', err);
  }
}
function finishProjectHistoricalLoadV86(projectId, loadToken) {
  try {
    if (loadToken) CacheService.getScriptCache().remove(historicalLoadV86SessionKey_(loadToken));
    setHistoricalLoadProgressV86_(projectId, {stage:'COMPLETE', percent:100, message:'Historical project selesai dimuat.'});
    return {success:true};
  } catch (err) {
    return friendlyError_('finishProjectHistoricalLoadV86', err);
  }
}
function loadProjectAuditV86(projectId) {
  try {
    return {success:true, auditLog:jsonSafeForClient_(readAuditLogForProject_(getDb_(), projectId))};
  } catch (err) {
    return friendlyError_('loadProjectAuditV86', err);
  }
}
function debugHistoricalProjectV86(projectId) {
  var started = Date.now();
  try {
    var ss = getDb_();
    var found = findProjectRow_(ss, projectId);
    if (!found) return {success:false, message:'Project tidak ditemukan.'};
    var ref = simpleV70ReadExternalRef_(projectId, ss, found);
    var sh = simpleV70ProjectSheet_(ss, projectId, ref);
    var manifest = sh && isProjectSimpleV70_(sh) ? simpleV70Manifest_(sh) : null;
    return {
      success:true,
      projectId:String(projectId),
      storageKind:ref ? 'PROJECT_FILE' : 'DATABASE_SHEET',
      spreadsheetId:sh ? sh.getParent().getId() : '',
      sheetName:sh ? sh.getName() : '',
      sheetId:sh ? sh.getSheetId() : null,
      lastRow:sh ? sh.getLastRow() : 0,
      lastColumn:sh ? sh.getLastColumn() : 0,
      maxRows:sh ? sh.getMaxRows() : 0,
      maxColumns:sh ? sh.getMaxColumns() : 0,
      manifest:manifest,
      elapsedMs:Date.now()-started,
      implementationVersion:'HIST_LOAD_V86'
    };
  } catch (err) {
    return friendlyError_('debugHistoricalProjectV86', err);
  }
}

// =====================================================================
// HISTORICAL LOAD V88 — PRODUCT SUMMARY + LAZY PRODUCT DETAIL
// =====================================================================
// Continue Review no longer needs to transfer/reconstruct the full BASE table.
// V88 scans compact columns once to build a product-level summary and caches
// contiguous BASE ranges per PLU. Store-level rows are returned only when the
// user opens a product. Historical review Save patches H:K in place so rows
// that were never loaded in the browser remain untouched.
// =====================================================================
var HIST_LOAD_V88_TTL_SECONDS_ = 1800;
var HIST_LOAD_V88_RANGE_PREFIX_ = 'NPLUS_HIST_V88_RANGE_';

function historicalV88RangeKey_(projectId, plu) {
  return HIST_LOAD_V88_RANGE_PREFIX_ + String(projectId || '').replace(/[^A-Za-z0-9_.-]/g, '_') + '_' +
    String(plu || '').replace(/[^A-Za-z0-9_.-]/g, '_');
}
function historicalV88Norm_(value) {
  return String(value == null ? '' : value).trim().toUpperCase().replace(/_/g, ' ').replace(/\s+/g, ' ');
}
function historicalV88Number_(value) {
  if (value === null || value === undefined || value === '') return null;
  var n = Number(value);
  return Number.isFinite(n) ? n : null;
}
function historicalV88DecodeInlineGroup_(part, groupIndex) {
  if (!Array.isArray(part)) return {};
  var fields = simpleV70ContextFieldsV82_()[groupIndex] || [];
  var out = {}, cursor = 1, mask = Number(part[0]) || 0;
  fields.forEach(function(field, bit) {
    if (!(mask & (1 << bit))) return;
    var value = part[cursor++];
    if (field === 'staticFlagsJson' || field === 'ruleBoundsJson') {
      // V82 stores native values; callers that need them can consume them directly.
      out[field] = value;
    } else {
      out[field] = value;
    }
  });
  return out;
}
function historicalV88ResolveGroup_(contextValues, rowIndex, groupIndex, cache, resolving) {
  cache = cache || [];
  cache[groupIndex] = cache[groupIndex] || Object.create(null);
  if (Object.prototype.hasOwnProperty.call(cache[groupIndex], rowIndex)) return cache[groupIndex][rowIndex];
  resolving = resolving || {};
  var guardKey = groupIndex + ':' + rowIndex;
  if (resolving[guardKey]) return {};
  resolving[guardKey] = true;
  var decoded = {};
  try {
    var raw = contextValues[rowIndex] && contextValues[rowIndex][0];
    var context = raw ? JSON.parse(String(raw)) : {};
    if (context && context.v === 82 && Array.isArray(context.g)) {
      var part = context.g[groupIndex];
      if (Number.isInteger(part) && part >= 0 && part < rowIndex) {
        decoded = historicalV88ResolveGroup_(contextValues, part, groupIndex, cache, resolving);
      } else if (Array.isArray(part)) {
        decoded = historicalV88DecodeInlineGroup_(part, groupIndex);
      }
    } else {
      var legacy = simpleV70DecodeContextV80_(context || {});
      var fields = simpleV70ContextFieldsV82_()[groupIndex] || [];
      fields.forEach(function(field) {
        if (Object.prototype.hasOwnProperty.call(legacy, field)) decoded[field] = legacy[field];
      });
    }
  } catch (ignoreContext) { decoded = {}; }
  delete resolving[guardKey];
  cache[groupIndex][rowIndex] = decoded;
  return decoded;
}
function historicalV88DecodeContext_(contextValues, rowIndex, cache) {
  var out = {};
  for (var groupIndex = 0; groupIndex < simpleV70ContextFieldsV82_().length; groupIndex++) {
    var group = historicalV88ResolveGroup_(contextValues, rowIndex, groupIndex, cache, {});
    Object.keys(group || {}).forEach(function(key) { out[key] = group[key]; });
  }
  return out;
}
function historicalV88Flags_(rulesGroup) {
  var flags = rulesGroup && rulesGroup.staticFlagsJson;
  if (Array.isArray(flags)) return flags;
  if (typeof flags === 'string' && flags) {
    try { var parsed = JSON.parse(flags); return Array.isArray(parsed) ? parsed : []; } catch (ignore) {}
  }
  return [];
}
function historicalV88C2Issue_(value, c2) {
  value = Number(value) || 0;
  c2 = Number(c2);
  if (!(c2 > 0) || !(value > 0)) return false;
  return Math.abs(value - c2 / 4) > 1e-9 &&
    Math.abs(value - c2 / 2) > 1e-9 &&
    Math.abs(value / c2 - Math.round(value / c2)) > 1e-9;
}
function historicalV88Band_(total, target) {
  if (target === null || target === undefined || target === '' || !Number.isFinite(Number(target))) return 'MISSING';
  target = Number(target);
  if (!(target > 0)) return 'INVALID';
  var deviation = (Number(total) - target) / target;
  if (deviation > 0.02) return 'ABOVE';
  if (deviation < -0.02) return 'BELOW';
  return 'WITHIN';
}
function historicalV88ProductStatus_(product) {
  if (product.reviewState === 'REVIEWED') return 'REVIEWED';
  if (product.band === 'MISSING') return 'TARGET MISSING';
  if (product.band === 'INVALID') return 'TARGET INVALID';
  if (product.band === 'WITHIN') return 'WITHIN ±2%';
  if (product.resolvedCount > 0) return 'ADJUSTING';
  return 'OUTSIDE TARGET';
}
function historicalV88SortProducts_(products) {
  products.sort(function(a, b) {
    function priority(product) {
      if (product.reviewState === 'REVIEWED') return 4;
      if (product.band === 'ABOVE' || product.band === 'BELOW') return 0;
      if (product.band === 'MISSING' || product.band === 'INVALID') return 1;
      return 2;
    }
    var ap = priority(a), bp = priority(b);
    if (ap !== bp) return ap - bp;
    if (ap === 0) {
      var ad = Math.abs(a.deviation || 0), bd = Math.abs(b.deviation || 0);
      if (ad !== bd) return bd - ad;
    }
    return String(a.plu).localeCompare(String(b.plu), undefined, {numeric:true,sensitivity:'base'});
  });
  return products;
}
function historicalV88Counts_(products) {
  var counts = {total:0,above:0,within:0,below:0,missing:0,reviewed:0,pending:0};
  (products || []).forEach(function(product) {
    counts.total++;
    if (product.band === 'ABOVE') counts.above++;
    else if (product.band === 'BELOW') counts.below++;
    else if (product.band === 'WITHIN') counts.within++;
    else counts.missing++;
    counts[product.reviewState === 'REVIEWED' ? 'reviewed' : 'pending']++;
  });
  return counts;
}
function historicalV88BuildRanges_(pluValues) {
  var ranges = Object.create(null);
  (pluValues || []).forEach(function(row, index) {
    var plu = String(row && row[0] || '').trim();
    if (!plu) return;
    var list = ranges[plu] || (ranges[plu] = []);
    var last = list[list.length - 1];
    if (last && last[0] + last[1] === index) last[1]++;
    else list.push([index, 1]);
  });
  return ranges;
}
function historicalV88GetProjectSheet_(projectId) {
  var ss = getDb_(true);
  var projectInfo = findProjectRow_(ss, projectId);
  if (!projectInfo) throw new Error('Project tidak ditemukan.');
  var ref = simpleV70ReadExternalRef_(projectId, ss, projectInfo);
  var sh = simpleV70ProjectSheet_(ss, projectId, ref);
  if (!sh || !isProjectSimpleV70_(sh)) throw new Error('Snapshot project tidak dikenali.');
  var manifest = simpleV70Manifest_(sh);
  if (!manifest || manifest.savedAt === 'SAVING') throw new Error('Snapshot project belum selesai disimpan.');
  return {ss:ss, projectInfo:projectInfo, sh:sh, manifest:manifest};
}

function beginProjectHistoricalLazyV88(projectId) {
  var started = Date.now(), timings = {};
  try {
    projectId = String(projectId || '').trim();
    if (!projectId) return {success:false, message:'Project ID wajib diisi.'};
    var opened = Date.now();
    var bundle = historicalV88GetProjectSheet_(projectId);
    timings.openMs = Date.now() - opened;
    var manifest = bundle.manifest, sh = bundle.sh;
    if (['NPLUS_SIMPLE_V78','NPLUS_SIMPLE_V82'].indexOf(String(manifest.version)) < 0) {
      return {success:true, lazySupported:false, reason:'Snapshot ' + manifest.version + ' menggunakan loader lama.'};
    }
    var total = Number(manifest.totalRecords) || 0;
    var metaStarted = Date.now();
    var targetMeta = readProjectSimpleTargetMetaV70_(sh, manifest);
    var workflow = readProjectSimpleWorkflowV86_(sh, manifest);
    timings.metadataMs = Date.now() - metaStarted;

    var scanStarted = Date.now();
    // Read only columns needed for product summary: E:J plus ContextJSON (L).
    var core = total > 0 ? sh.getRange(3, 5, total, 6).getValues() : [];
    var contextValues = total > 0 ? sh.getRange(3, 12, total, 1).getValues() : [];
    timings.sheetReadMs = Date.now() - scanStarted;

    var pluValues = core.map(function(row) { return [row[0]]; });
    var ranges = historicalV88BuildRanges_(pluValues);
    var productMap = Object.create(null);
    var contextCache = [];
    var aggregateStarted = Date.now();

    core.forEach(function(row, index) {
      var plu = String(row[0] || '').trim();
      if (!plu) return;
      var calc = historicalV88Number_(row[1]); if (calc === null) calc = 0;
      var adjusted = historicalV88Number_(row[3]); if (adjusted === null) adjusted = calc;
      var finalValue = historicalV88Number_(row[4]); if (finalValue === null) finalValue = adjusted;
      var reviewStatus = historicalV88Norm_(row[5]);
      var rules = historicalV88ResolveGroup_(contextValues, index, 1, contextCache, {});
      var reviewSnd = historicalV88ResolveGroup_(contextValues, index, 3, contextCache, {});
      var area = historicalV88Norm_(reviewSnd.distributionType);
      if (area !== 'NASIONAL' && area !== 'TITIP') return;

      var meta = targetMeta.byPlu[plu] || {};
      var product = productMap[plu];
      if (!product) {
        product = productMap[plu] = {
          plu:plu,
          product:String(meta.product || ''),
          c2:historicalV88Number_(meta.c2),
          currentTotal:0,
          recordCount:0,
          resolvedCount:0,
          anomalyCount:0,
          pendingCount:0,
          c2IssueCount:0,
          adjustedCount:0,
          lazyLoaded:false,
          rowIndexes:[], values:[], anomalyIndexes:[], pendingIndexes:[], upperIndexes:[], otherIndexes:[], c2Indexes:[],
          currentByBranch:{}, targetQtyByBranch:{}, targetOgmByBranch:meta.targetOgmByBranch || {}, targetBranchRows:[]
        };
      }
      product.currentTotal += finalValue;
      product.recordCount++;
      var status = historicalV88Norm_(reviewSnd.status || 'NORMAL');
      var resolved = reviewStatus === 'RESOLVED' || reviewStatus === 'CONFIRMED' || status === 'ADJUSTED' || status === 'FINALIZED';
      if (resolved) product.resolvedCount++;
      if (status === 'ADJUSTED' || finalValue !== calc) product.adjustedCount++;
      var c2Issue = historicalV88C2Issue_(finalValue, product.c2);
      if (c2Issue) product.c2IssueCount++;
      var flags = historicalV88Flags_(rules);
      var anomaly = false;
      if (flags.length) {
        anomaly = flags.some(function(flag) {
          if (!flag) return false;
          if (flag.code === 'C2_PATTERN_MISMATCH') return c2Issue;
          return true;
        });
      } else {
        anomaly = ['NEED REVIEW','WARNING','EXCEPTION','CONFIRMATION REQUIRED'].indexOf(status) >= 0;
      }
      if (anomaly) product.anomalyCount++;
      var pending = (anomaly || (c2Issue && historicalV88Norm_(reviewSnd.sndMatchStatus) !== 'PROCESSED') || (reviewStatus === 'PENDING' && !flags.length)) && !resolved;
      if (pending) product.pendingCount++;
    });

    var products = Object.keys(productMap).map(function(plu) {
      var product = productMap[plu];
      var meta = targetMeta.byPlu[plu] || {};
      product.target = historicalV88Number_(meta.targetOgm);
      product.gap = product.target === null ? null : product.currentTotal - product.target;
      product.deviation = product.target !== null && product.target > 0 ? product.gap / product.target : null;
      product.band = historicalV88Band_(product.currentTotal, product.target);
      product.lowerTolerance = product.target !== null && product.target > 0 ? product.target * 0.98 : null;
      product.upperTolerance = product.target !== null && product.target > 0 ? product.target * 1.02 : null;
      product.reviewState = product.pendingCount === 0 && product.recordCount ? 'REVIEWED' : (product.resolvedCount > 0 ? 'PARTIAL' : 'PENDING');
      product.status = historicalV88ProductStatus_(product);
      product.median = 0; product.p90 = 0; product.maximum = 0;
      return product;
    });
    historicalV88SortProducts_(products);
    timings.aggregateMs = Date.now() - aggregateStarted;

    // V97 historical workflow reconciliation.
    // Old V94 deployments could leave the PROJECTS row with an old
    // unresolvedAnomalyCount/projectStage after Accept Remaining. The compact
    // snapshot itself is authoritative here because we have just scanned every
    // record to build the product summary. Repair only the review checkpoint;
    // never regress SND/Resume/Finalized projects.
    var productCountsV97 = historicalV88Counts_(products);
    var pendingProductsV97 = Number(productCountsV97.pending) || 0;
    var currentProjectV97 = bundle.projectInfo.data || {};
    var currentStageV97 = historicalV88Norm_(currentProjectV97.projectStage || currentProjectV97.status);
    var currentSndV97 = historicalV88Norm_(currentProjectV97.sndStatus);
    var protectedStagesV97 = ['SND PROCESSED','RESUME READY','READY TO FINALIZE','FINALIZED','EXPORTED'];
    var consolidationDoneV97 = historicalV88Norm_(currentProjectV97.consolidationStatus) === 'COMPLETED';
    var storedPendingV97 = Number(currentProjectV97.needReview) || Number(currentProjectV97.unresolvedAnomalyCount) || 0;
    if (total > 0 && pendingProductsV97 === 0 && consolidationDoneV97 &&
        (storedPendingV97 > 0 || ['DRAFT','INPUT READY','CALCULATED','ALL READY','CLASSIFIED','CONSOLIDATED','IN REVIEW','PARTIALLY ADJUSTED'].indexOf(currentStageV97) >= 0)) {
      try {
        var repairedV97 = withLock_(function() {
          var freshV97 = findProjectRow_(bundle.ss, projectId);
          if (!freshV97) return null;
          var freshStageV97 = historicalV88Norm_(freshV97.data.projectStage || freshV97.data.status);
          if (protectedStagesV97.indexOf(freshStageV97) >= 0) return freshV97.data;
          var sndDoneV97 = ['PROCESSED','NOT REQUIRED','NOT_REQUIRED'].indexOf(historicalV88Norm_(freshV97.data.sndStatus)) >= 0;
          return updateProjectRow_(bundle.ss, projectId, {
            needReview:0,
            unresolvedAnomalyCount:0,
            reviewProgress:100,
            projectStage:sndDoneV97 ? 'SND_PROCESSED' : 'WAITING_SND',
            status:sndDoneV97 ? 'SND_PROCESSED' : 'WAITING SND',
            sndStatus:sndDoneV97 ? freshV97.data.sndStatus : 'WAITING'
          }, 'Dashboard System');
        });
        if (repairedV97) {
          bundle.projectInfo.data = repairedV97;
          currentProjectV97 = repairedV97;
          timings.workflowRepairV97 = true;
        }
      } catch (repairErrV97) {
        Logger.log('Historical workflow reconcile V97 :: ' + repairErrV97.message);
        timings.workflowRepairV97 = false;
      }
    }

    var cache = CacheService.getScriptCache();
    Object.keys(ranges).forEach(function(plu) {
      try { cache.put(historicalV88RangeKey_(projectId, plu), JSON.stringify(ranges[plu]), HIST_LOAD_V88_TTL_SECONDS_); } catch (ignoreRangeCache) {}
    });

    timings.totalMs = Date.now() - started;
    return {
      success:true,
      lazySupported:true,
      implementationVersion:'HIST_LOAD_V97_WORKFLOW_SYNC',
      project:jsonSafeForClient_(bundle.projectInfo.data),
      workflow:jsonSafeForClient_(workflow),
      productSummary:{products:jsonSafeForClient_(products), counts:productCountsV97},
      projectTargetSummary:{source:'SIMPLE_V70_PROJECT_SHEET',sourceLabel:'Project sheet (Target OGM + C2)',byPlu:jsonSafeForClient_(targetMeta.byPlu || {})},
      totalRecords:total,
      snapshotVersion:String(manifest.version || ''),
      lightweightSnapshot:true,
      reviewContextAvailable:!!workflow && workflow.reviewContextAvailable !== false,
      timings:timings
    };
  } catch (err) {
    return friendlyError_('beginProjectHistoricalLazyV88', err);
  }
}

function historicalV88RangesForPlu_(sh, manifest, projectId, plu) {
  var cache = CacheService.getScriptCache();
  var key = historicalV88RangeKey_(projectId, plu);
  try {
    var raw = cache.get(key);
    if (raw) return JSON.parse(raw) || [];
  } catch (ignoreCache) {}
  var total = Number(manifest.totalRecords) || 0;
  var plus = total > 0 ? sh.getRange(3, 5, total, 1).getValues() : [];
  var ranges = [], current = null;
  plus.forEach(function(row, index) {
    if (String(row[0] || '').trim() !== String(plu)) return;
    if (current && current[0] + current[1] === index) current[1]++;
    else { current = [index, 1]; ranges.push(current); }
  });
  try { cache.put(key, JSON.stringify(ranges), HIST_LOAD_V88_TTL_SECONDS_); } catch (ignorePut) {}
  return ranges;
}
function historicalV88RecordFromRaw_(raw, recordIndex, contextValues, contextCache, targetMeta, snapshotVersion, sndStateMap) {
  if (!raw || String(raw[0] || '') !== 'BASE') return null;
  var id = String(raw[1] || '').trim(); if (!id) return null;
  var branch = String(raw[2] || ''), store = String(raw[3] || ''), plu = String(raw[4] || '');
  var calc = historicalV88Number_(raw[5]); if (calc === null) calc = 0;
  var adjusted = historicalV88Number_(raw[7]); if (adjusted === null) adjusted = calc;
  var finalValue = historicalV88Number_(raw[8]); if (finalValue === null) finalValue = adjusted;
  var reviewStatus = String(raw[9] || '');
  var reason = String(raw[10] || '');
  var ctx = historicalV88DecodeContext_(contextValues, recordIndex, contextCache);
  var meta = targetMeta.byBranchPlu[historicalV88Norm_(branch) + '||' + plu] || null;
  var productMeta = targetMeta.byPlu[plu] || null;
  var resolved = ['RESOLVED','CONFIRMED'].indexOf(historicalV88Norm_(reviewStatus)) >= 0;
  var flags = ctx.staticFlagsJson;
  if (flags !== undefined && typeof flags !== 'string') flags = JSON.stringify(flags);
  var bounds = ctx.ruleBoundsJson;
  if (bounds !== undefined && typeof bounds !== 'string') bounds = JSON.stringify(bounds);
  var record = {
    __sheetRow:3 + recordIndex,
    __snapshotIndex:recordIndex,
    recordId:id, branch:branch, kdStore:store, namaStore:ctx.namaStore || '', plu:plu,
    product:meta ? meta.product : (productMeta ? productMeta.product : ''),
    rangeSales:ctx.rangeSales || '', jenis:ctx.jenis || '', type:ctx.type || '', spd:ctx.spd === undefined ? '' : ctx.spd,
    hk:ctx.hk || '', tanggalBuka:ctx.tanggalBuka || '', asq:ctx.asq === undefined ? '' : ctx.asq,
    contAsqPct:ctx.contAsqPct === undefined ? '' : ctx.contAsqPct,
    targetQtyCabang:meta && meta.targetQtyCabang !== null ? meta.targetQtyCabang : '', targetQtyToko:raw[6] === undefined ? '' : raw[6],
    nPlusContrib:ctx.nPlusContrib === undefined ? '' : ctx.nPlusContrib, matrixNPlus:ctx.matrixNPlus === undefined ? '' : ctx.matrixNPlus,
    deviasiPct:ctx.deviasiPct === undefined ? '' : ctx.deviasiPct, gap:ctx.gap === undefined ? '' : ctx.gap,
    c2:meta ? meta.c2 : (productMeta ? productMeta.c2 : ''), targetOgm:meta ? meta.targetOgm : null,
    targetBranch:meta ? meta.targetBranch : branch,
    nPlusCalculated:calc, nPlusFinal:finalValue, originalNPlusFinal:calc, nPlusAdjusted:adjusted,
    nPlusAfterReview:adjusted, nPlusAfterSND:ctx.nPlusAfterSND === undefined ? '' : ctx.nPlusAfterSND,
    preSndNPlusFinal:ctx.preSndNPlusFinal === undefined ? '' : ctx.preSndNPlusFinal,
    adjustment:finalValue - calc,
    status:String(ctx.status || (resolved ? 'ADJUSTED' : 'NORMAL')),
    anomaly:'', isWhAllocation:ctx.isWhAllocation ? 'YES' : 'NO', adjustmentReason:reason,
    distributionType:String(ctx.distributionType || ''), reviewStatus:reviewStatus,
    sndAction:String(ctx.sndAction || ''), sndMatchStatus:String(ctx.sndMatchStatus || ''),
    ruleBoundsJson:bounds || '', staticFlagsJson:flags || '', ruleMatched:ctx.ruleMatched || '',
    ruleExplanation:ctx.ruleExplanation || 'Historical lazy snapshot.',
    calculationWindowStart:ctx.calculationWindowStart || '', calculationWindowEnd:ctx.calculationWindowEnd || '',
    rangeSalesRank:ctx.rangeSalesRank === undefined ? '' : ctx.rangeSalesRank, rangeSalesMethod:ctx.rangeSalesMethod || '',
    formulaVersion:(typeof FORMULA_VERSION_V2!=='undefined'?FORMULA_VERSION_V2:FORMULA_VERSION), ruleVersion:(typeof RULE_VERSION_V2!=='undefined'?RULE_VERSION_V2:RULE_VERSION),
    lightweightSnapshot:'YES', lightweightSnapshotVersion:String(snapshotVersion || '')
  };
  simpleSndApplyStateToRecordV96_(record, sndStateMap && sndStateMap[id]);
  return record;
}
function loadProjectHistoricalProductV88(projectId, plu) {
  var started = Date.now();
  try {
    projectId = String(projectId || '').trim();
    plu = String(plu || '').trim();
    if (!projectId || !plu) return {success:false, message:'Project ID dan PLU wajib diisi.'};
    var bundle = historicalV88GetProjectSheet_(projectId);
    var manifest = bundle.manifest, sh = bundle.sh;
    if (['NPLUS_SIMPLE_V78','NPLUS_SIMPLE_V82'].indexOf(String(manifest.version)) < 0) {
      return {success:false, message:'Lazy product detail hanya tersedia untuk snapshot V78/V82.'};
    }
    var ranges = historicalV88RangesForPlu_(sh, manifest, projectId, plu);
    if (!ranges.length) return {success:true, plu:plu, records:[], count:0, timingMs:Date.now()-started};
    var total = Number(manifest.totalRecords) || 0;
    var storedColumns = Math.min(sh.getLastColumn(), SIMPLE_V70_COLUMNS_);
    var targetMeta = readProjectSimpleTargetMetaV70_(sh, manifest);
    var sndStateMapV96_ = simpleSndStateMapV96_(sh, projectId);
    var contextCache = [], records = [], contextValues = [];
    if (ranges.length > 120) {
      // Defensive fallback for non-grouped snapshots: one bulk read is much
      // cheaper than thousands of tiny getRange() calls. Context is reused
      // from that same bulk read, so there is no duplicate ContextJSON scan.
      var allValues = total > 0 ? sh.getRange(3, 1, total, storedColumns).getValues() : [];
      contextValues = allValues.map(function(row) { return [row[11]]; });
      allValues.forEach(function(raw, recordIndex) {
        if (String(raw[4] || '').trim() !== plu) return;
        var record = historicalV88RecordFromRaw_(raw, recordIndex, contextValues, contextCache, targetMeta, manifest.version, sndStateMapV96_);
        if (record) records.push(record);
      });
    } else {
      // Normal grouped snapshots only need one lightweight ContextJSON column
      // plus the handful of contiguous BASE ranges for this PLU.
      contextValues = total > 0 ? sh.getRange(3, 12, total, 1).getValues() : [];
      ranges.forEach(function(range) {
        var offset = Number(range[0]) || 0, count = Number(range[1]) || 0;
        if (!count) return;
        var values = sh.getRange(3 + offset, 1, count, storedColumns).getValues();
        values.forEach(function(raw, localIndex) {
          var recordIndex = offset + localIndex;
          var record = historicalV88RecordFromRaw_(raw, recordIndex, contextValues, contextCache, targetMeta, manifest.version, sndStateMapV96_);
          if (record && String(record.plu) === plu) records.push(record);
        });
      });
    }
    return {success:true, plu:plu, records:jsonSafeForClient_(records), count:records.length, timingMs:Date.now()-started, ranges:ranges.length};
  } catch (err) {
    return friendlyError_('loadProjectHistoricalProductV88', err);
  }
}


function acceptProjectHistoricalRemainingV94(projectId, userName) {
  try {
    projectId = String(projectId || '').trim();
    if (!projectId) return {success:false, message:'Project ID wajib diisi.'};

    var accepted = withLock_(function() {
      var bundle = historicalV88GetProjectSheet_(projectId);
      var sh = bundle.sh, manifest = bundle.manifest;
      if (['NPLUS_SIMPLE_V78','NPLUS_SIMPLE_V82'].indexOf(String(manifest.version)) < 0) {
        return {success:false, message:'Project ini belum mendukung Accept remaining langsung.'};
      }

      var total = Number(manifest.totalRecords) || 0;
      if (!total) return {success:true, count:0, productCount:0};

      // E:K = PLU, N+ Calc, Target Qty, N+ Adjusted, N+ Final, ReviewStatus, Reason.
      var core = sh.getRange(3, 5, total, 7).getValues();
      var contextValues = sh.getRange(3, 12, total, 1).getValues();
      var targetMeta = readProjectSimpleTargetMetaV70_(sh, manifest);
      var contextCache = [];
      var acceptedCount = 0;
      var acceptedProducts = Object.create(null);
      var reasonText = 'Warning diterima tanpa perubahan N+.';

      core.forEach(function(row, index) {
        var plu = String(row[0] || '').trim();
        if (!plu) return;
        var calc = historicalV88Number_(row[1]); if (calc === null) calc = 0;
        var adjusted = historicalV88Number_(row[3]); if (adjusted === null) adjusted = calc;
        var finalValue = historicalV88Number_(row[4]); if (finalValue === null) finalValue = adjusted;
        var reviewStatus = historicalV88Norm_(row[5]);
        var rules = historicalV88ResolveGroup_(contextValues, index, 1, contextCache, {});
        var reviewSnd = historicalV88ResolveGroup_(contextValues, index, 3, contextCache, {});
        var area = historicalV88Norm_(reviewSnd.distributionType);
        if (area !== 'NASIONAL' && area !== 'TITIP') return;

        var status = historicalV88Norm_(reviewSnd.status || 'NORMAL');
        var resolved = reviewStatus === 'RESOLVED' || reviewStatus === 'CONFIRMED' || status === 'ADJUSTED' || status === 'FINALIZED';
        if (resolved) return;

        var meta = targetMeta.byPlu[plu] || {};
        var c2 = historicalV88Number_(meta.c2);
        var c2Issue = historicalV88C2Issue_(finalValue, c2);
        var flags = historicalV88Flags_(rules);
        var anomaly = false;
        if (flags.length) {
          anomaly = flags.some(function(flag) {
            if (!flag) return false;
            if (flag.code === 'C2_PATTERN_MISMATCH') return c2Issue;
            return true;
          });
        } else {
          anomaly = ['NEED REVIEW','WARNING','EXCEPTION','CONFIRMATION REQUIRED'].indexOf(status) >= 0;
        }
        var pending = (anomaly || (c2Issue && historicalV88Norm_(reviewSnd.sndMatchStatus) !== 'PROCESSED') || (reviewStatus === 'PENDING' && !flags.length)) && !resolved;
        if (!pending) return;

        row[5] = 'RESOLVED';
        if (!String(row[6] || '').trim()) row[6] = reasonText;
        acceptedCount++;
        acceptedProducts[plu] = true;
      });

      if (acceptedCount) {
        // One compact write is much faster and safer than one write per record.
        sh.getRange(3, 10, total, 2).setValues(core.map(function(row) { return [row[5], row[6]]; }));
        SpreadsheetApp.flush();
      }

      // V97: accepting the last pending review must advance the durable project
      // checkpoint as well. Historical Product Review previously updated only
      // needReview, leaving unresolvedAnomalyCount/projectStage stale. SND guards
      // therefore still saw Pending Review even though the UI showed Pending = 0.
      var existingProject = bundle.projectInfo.data || {};
      var existingSnd = historicalV88Norm_(existingProject.sndStatus);
      var sndAlreadyDone = existingSnd === 'PROCESSED' || existingSnd === 'NOT REQUIRED' || existingSnd === 'NOT_REQUIRED';
      var nextStage = sndAlreadyDone ? 'SND_PROCESSED' : 'WAITING_SND';
      var nextStatus = sndAlreadyDone ? 'SND_PROCESSED' : 'WAITING SND';
      var patch = {
        needReview:0,
        unresolvedAnomalyCount:0,
        reviewProgress:100,
        projectStage:nextStage,
        status:nextStatus,
        sndStatus:sndAlreadyDone ? existingProject.sndStatus : 'WAITING',
        lastUpdated:nowIso_(),
        lastUpdatedBy:getCurrentUser_(userName || 'Dashboard User')
      };
      var updated = updateProjectRow_(bundle.ss, projectId, patch, userName || 'Dashboard User') || existingProject;
      return {
        success:true,
        count:acceptedCount,
        productCount:Object.keys(acceptedProducts).length,
        project:jsonSafeForClient_(updated)
      };
    });

    if (!accepted || accepted.success === false) return accepted || {success:false, message:'Accept remaining gagal.'};

    // Refresh the lightweight product summary so the browser immediately shows
    // Pending = 0 and every affected product as Reviewed.
    var refreshed = beginProjectHistoricalLazyV88(projectId);
    if (refreshed && refreshed.success && refreshed.lazySupported !== false) {
      accepted.project = refreshed.project || accepted.project;
      accepted.productSummary = refreshed.productSummary || null;
    }
    accepted.implementationVersion = 'HIST_ACCEPT_REMAINING_V94';
    return accepted;
  } catch (err) {
    return friendlyError_('acceptProjectHistoricalRemainingV94', err);
  }
}

function saveProjectHistoricalLazyV88(projectId, changes, projectSummary, userName) {
  try {
    projectId = String(projectId || '').trim();
    changes = Array.isArray(changes) ? changes : [];
    if (!projectId) return {success:false, message:'Project ID wajib diisi.'};
    if (!changes.length) return {success:true, count:0, message:'Tidak ada perubahan historical yang perlu disimpan.'};
    if (changes.length > 50000) return {success:false, message:'Terlalu banyak perubahan untuk partial historical save.'};
    return withLock_(function() {
      var bundle = historicalV88GetProjectSheet_(projectId);
      var sh = bundle.sh, manifest = bundle.manifest;
      if (['NPLUS_SIMPLE_V78','NPLUS_SIMPLE_V82'].indexOf(String(manifest.version)) < 0) {
        return {success:false, message:'Partial historical save hanya tersedia untuk snapshot V78/V82.'};
      }
      var total = Number(manifest.totalRecords) || 0;
      var normalized = changes.map(function(change) {
        var sheetRow = Number(change.sheetRow);
        if (!Number.isInteger(sheetRow) || sheetRow < 3 || sheetRow > total + 2) throw new Error('Posisi row historical tidak valid.');
        return {
          sheetRow:sheetRow,
          recordId:String(change.recordId || ''),
          adjusted:Math.max(0, Number(change.nPlusAdjusted) || 0),
          finalValue:Math.max(0, Number(change.nPlusFinal) || 0),
          reviewStatus:String(change.reviewStatus || ''),
          reason:String(change.reason || '')
        };
      }).sort(function(a,b){return a.sheetRow-b.sheetRow;});

      // Validate IDs in compact contiguous blocks, then update H:K only.
      var groups = [];
      normalized.forEach(function(item) {
        var last = groups[groups.length - 1];
        if (last && item.sheetRow === last.end + 1) { last.items.push(item); last.end = item.sheetRow; }
        else groups.push({start:item.sheetRow,end:item.sheetRow,items:[item]});
      });
      groups.forEach(function(group) {
        var ids = sh.getRange(group.start, 2, group.items.length, 1).getValues();
        group.items.forEach(function(item, index) {
          if (String(ids[index][0] || '') !== item.recordId) throw new Error('Record historical berubah pada row ' + item.sheetRow + '. Reload project sebelum Save.');
        });
        sh.getRange(group.start, 8, group.items.length, 4).setValues(group.items.map(function(item) {
          return [item.adjusted, item.finalValue, item.reviewStatus, item.reason];
        }));
      });
      SpreadsheetApp.flush();

      var patch = { lastUpdated:nowIso_(), lastUpdatedBy:getCurrentUser_(userName || 'Dashboard User') };
      projectSummary = projectSummary || {};
      ['needReview','adjusted','reviewProgress','nPlusFinal','nPlusChange','adjustmentCount'].forEach(function(key) {
        if (projectSummary[key] !== undefined && projectSummary[key] !== null && Number.isFinite(Number(projectSummary[key]))) patch[key] = Number(projectSummary[key]);
      });
      var updated = updateProjectRow_(bundle.ss, projectId, patch, userName || 'Dashboard User') || bundle.projectInfo.data;
      return {success:true, count:normalized.length, project:jsonSafeForClient_(updated), implementationVersion:'HIST_SAVE_V88_PARTIAL'};
    });
  } catch (err) {
    return friendlyError_('saveProjectHistoricalLazyV88', err);
  }
}


// =====================================================================
// V98 — HISTORICAL MATRIX BULK PRODUCT LOADER
// Loads several PLUs in one server execution so Data Review Matrix can
// show every product without forcing the initial Historical load to read
// the whole project.
// =====================================================================
var HISTORICAL_MATRIX_CACHE_CHUNK_SIZE_V98_ = 70000;
var HISTORICAL_MATRIX_CACHE_MAX_CHUNKS_V98_ = 200;
var HISTORICAL_MATRIX_CACHE_MAX_SOURCE_CHARS_V98_ = 8 * 1024 * 1024;

function historicalV98MatrixCachePrefix_(projectId, manifest) {
  var identity = [
    String(projectId || ''),
    String(manifest && manifest.version || ''),
    String(manifest && manifest.savedAt || ''),
    String(Number(manifest && manifest.totalRecords) || 0)
  ].join('|');
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, identity);
  return 'NPLUS_MATRIX_V98_' + Utilities.base64EncodeWebSafe(digest).replace(/=+$/g, '');
}

// V100 perf: Cache user-scoped derived maps by immutable snapshot identity.
function historicalV98SnapshotCacheKeyV100_(projectId, manifest, suffix) {
  return historicalV98MatrixCachePrefix_(projectId, manifest) + '_' + suffix;
}

function historicalV98ReadJsonCacheV100_(cache, key, validate) {
  var markerText = cache.get(key + '_M');
  if (!markerText) return null;
  var marker;
  try { marker = JSON.parse(markerText); }
  catch (err) {
    Logger.log('Historical Matrix derived cache marker invalid; reading project sheet: ' + err.message);
    return null;
  }
  var count = Number(marker && marker.count);
  if (marker.version !== 1 || !Number.isInteger(count) || count < 1 ||
      count > HISTORICAL_MATRIX_CACHE_MAX_CHUNKS_V98_) return null;
  var keys = [];
  for (var i = 0; i < count; i++) keys.push(key + '_' + i);
  var chunks = cache.getAll(keys), encoded = '';
  for (var j = 0; j < keys.length; j++) {
    if (!chunks || typeof chunks[keys[j]] !== 'string') return null;
    encoded += chunks[keys[j]];
  }
  try {
    var compressed = Utilities.base64Decode(encoded);
    var json = Utilities.ungzip(Utilities.newBlob(compressed, 'application/gzip')).getDataAsString('UTF-8');
    var value = JSON.parse(json);
    return !validate || validate(value) ? value : null;
  } catch (err) {
    Logger.log('Historical Matrix derived cache content invalid; reading project sheet: ' + err.message);
    return null;
  }
}

function historicalV98WriteJsonCacheV100_(cache, key, value) {
  try {
    var json = JSON.stringify(value);
    if (json.length > HISTORICAL_MATRIX_CACHE_MAX_SOURCE_CHARS_V98_) return false;
    var compressed = Utilities.gzip(Utilities.newBlob(json, 'application/json')).getBytes();
    var encoded = Utilities.base64Encode(compressed);
    var count = Math.ceil(encoded.length / HISTORICAL_MATRIX_CACHE_CHUNK_SIZE_V98_);
    if (count < 1 || count > HISTORICAL_MATRIX_CACHE_MAX_CHUNKS_V98_) return false;
    var entries = {};
    for (var i = 0; i < count; i++) {
      entries[key + '_' + i] = encoded.slice(
        i * HISTORICAL_MATRIX_CACHE_CHUNK_SIZE_V98_,
        (i + 1) * HISTORICAL_MATRIX_CACHE_CHUNK_SIZE_V98_
      );
    }
    cache.putAll(entries, HIST_LOAD_V88_TTL_SECONDS_);
    cache.put(key + '_M', JSON.stringify({version:1,count:count}), HIST_LOAD_V88_TTL_SECONDS_);
    return true;
  } catch (err) {
    Logger.log('Historical Matrix derived cache write failed; continuing without cache: ' + err.message);
    return false;
  }
}

function historicalV98RemoveJsonCacheV100_(cache, key) {
  try {
    var markerText = cache.get(key + '_M'), marker = markerText ? JSON.parse(markerText) : null;
    var count = Number(marker && marker.count), keys = [key + '_M'];
    if (Number.isInteger(count) && count > 0 &&
        count <= HISTORICAL_MATRIX_CACHE_MAX_CHUNKS_V98_) {
      for (var i = 0; i < count; i++) keys.push(key + '_' + i);
    }
    if (typeof cache.removeAll === 'function') cache.removeAll(keys);
    else keys.forEach(function(cacheKey) { cache.remove(cacheKey); });
  } catch (err) {
    Logger.log('Historical Matrix cache invalidation failed: ' + err.message);
  }
}

function historicalV98SndRevisionPropertyKeyV100_(projectId) {
  var digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(projectId || '')
  );
  return 'NPLUS_MATRIX_V100_SND_REV_' +
    Utilities.base64EncodeWebSafe(digest).replace(/=+$/g, '');
}

function historicalV98SndRevisionV100_(projectId) {
  try {
    return PropertiesService.getScriptProperties().getProperty(
      historicalV98SndRevisionPropertyKeyV100_(projectId)
    ) || '0';
  } catch (err) {
    Logger.log('Historical Matrix SND cache revision unavailable: ' + err.message);
    return null;
  }
}

function historicalV98SndCacheKeyV100_(projectId, manifest, revision) {
  var digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(revision || '0')
  );
  return historicalV98SnapshotCacheKeyV100_(projectId, manifest, 'SND') + '_' +
    Utilities.base64EncodeWebSafe(digest).replace(/=+$/g, '');
}

function historicalV98AdvanceSndRevisionV100_(projectId, projectSheet) {
  var propertyKey = historicalV98SndRevisionPropertyKeyV100_(projectId);
  try {
    var properties = PropertiesService.getScriptProperties();
    var previous = properties.getProperty(propertyKey) || '0';
    var next = typeof Utilities.getUuid === 'function'
      ? Utilities.getUuid()
      : String(Date.now()) + '_' + String(Math.random()).slice(2);
    properties.setProperty(propertyKey, next);
    try {
      historicalV98RemoveJsonCacheV100_(
        CacheService.getUserCache(),
        historicalV98SndCacheKeyV100_(projectId, simpleV70Manifest_(projectSheet), previous)
      );
    } catch (ignoreOldUserCache) {}
    return next;
  } catch (err) {
    Logger.log('Historical Matrix SND cache revision update failed: ' + err.message);
    return null;
  }
}

function historicalV98TargetMetaV100_(projectId, manifest, sh) {
  var key = historicalV98SnapshotCacheKeyV100_(projectId, manifest, 'TARGET');
  try {
    var cache = CacheService.getUserCache();
    var cached = historicalV98ReadJsonCacheV100_(cache, key, function(value) {
      return value && Array.isArray(value.rows) && value.byBranchPlu &&
        typeof value.byBranchPlu === 'object' && value.byPlu &&
        typeof value.byPlu === 'object';
    });
    if (cached) return {value:cached, cacheHit:true};
    var value = readProjectSimpleTargetMetaV70_(sh, manifest);
    historicalV98WriteJsonCacheV100_(cache, key, value);
    return {value:value, cacheHit:false};
  } catch (err) {
    Logger.log('Historical Matrix target metadata cache unavailable; reading project sheet: ' + err.message);
    return {value:readProjectSimpleTargetMetaV70_(sh, manifest), cacheHit:false};
  }
}

function historicalV98SndMapV100_(projectId, manifest, sh) {
  var revision = historicalV98SndRevisionV100_(projectId);
  if (revision === null) {
    return {value:simpleSndStateMapV96_(sh, projectId), cacheHit:false};
  }
  var key = historicalV98SndCacheKeyV100_(projectId, manifest, revision);
  try {
    var cache = CacheService.getUserCache();
    var cached = historicalV98ReadJsonCacheV100_(cache, key, function(value) {
      return value && typeof value === 'object' && !Array.isArray(value);
    });
    if (cached) return {value:cached, cacheHit:true};
    var value = simpleSndStateMapV96_(sh, projectId);
    historicalV98WriteJsonCacheV100_(cache, key, value);
    return {value:value, cacheHit:false};
  } catch (err) {
    Logger.log('Historical Matrix SND cache unavailable; reading project sheet: ' + err.message);
    return {value:simpleSndStateMapV96_(sh, projectId), cacheHit:false};
  }
}

function historicalV98ReadMatrixColumnsCache_(cache, prefix, total) {
  var markerText = cache.get(prefix + '_M');
  if (!markerText) return null;
  var marker;
  try { marker = JSON.parse(markerText); }
  catch (err) {
    Logger.log('Historical Matrix cache marker invalid; reading project sheet: ' + err.message);
    return null;
  }
  var count = Number(marker && marker.count);
  if (marker.version !== 1 || !Number.isInteger(count) || count < 1 ||
      count > HISTORICAL_MATRIX_CACHE_MAX_CHUNKS_V98_) return null;

  var keys = [];
  for (var i = 0; i < count; i++) keys.push(prefix + '_' + i);
  var chunks = cache.getAll(keys), encoded = '';
  for (var j = 0; j < keys.length; j++) {
    if (typeof chunks[keys[j]] !== 'string') return null;
    encoded += chunks[keys[j]];
  }

  try {
    var compressed = Utilities.base64Decode(encoded);
    var json = Utilities.ungzip(Utilities.newBlob(compressed, 'application/gzip')).getDataAsString('UTF-8');
    var payload = JSON.parse(json);
    if (!payload || !Array.isArray(payload.pluValues) || !Array.isArray(payload.contextValues) ||
        payload.pluValues.length !== total || payload.contextValues.length !== total) return null;
    return {
      pluValues: payload.pluValues.map(function(value) { return [value]; }),
      contextValues: payload.contextValues.map(function(value) { return [value]; }),
      cacheHit: true
    };
  } catch (err) {
    Logger.log('Historical Matrix cache content invalid; reading project sheet: ' + err.message);
    return null;
  }
}

function historicalV98MatrixColumns_(projectId, manifest, sh, total, cacheForLaterBatches) {
  var cache = null, prefix = '';
  try {
    cache = CacheService.getUserCache();
    prefix = historicalV98MatrixCachePrefix_(projectId, manifest);
    var cached = historicalV98ReadMatrixColumnsCache_(cache, prefix, total);
    if (cached) return cached;
  } catch (err) {
    Logger.log('Historical Matrix cache read failed; reading project sheet: ' + err.message);
    cache = null;
  }

  var pluValues = total > 0 ? sh.getRange(3, 5, total, 1).getValues() : [];
  var contextValues = total > 0 ? sh.getRange(3, 12, total, 1).getValues() : [];
  if (!total || !cacheForLaterBatches) {
    return { pluValues: pluValues, contextValues: contextValues, cacheHit: false };
  }

  try {
    if (!cache || !prefix) return { pluValues: pluValues, contextValues: contextValues, cacheHit: false };
    var sourceChars = 0;
    for (var rowIndex = 0; rowIndex < total; rowIndex++) {
      sourceChars += String(pluValues[rowIndex][0] == null ? '' : pluValues[rowIndex][0]).length;
      sourceChars += String(contextValues[rowIndex][0] == null ? '' : contextValues[rowIndex][0]).length;
      if (sourceChars > HISTORICAL_MATRIX_CACHE_MAX_SOURCE_CHARS_V98_) {
        Logger.log('Historical Matrix cache skipped; source columns exceed the safe serialization limit.');
        return { pluValues: pluValues, contextValues: contextValues, cacheHit: false };
      }
    }
    var payload = JSON.stringify({
      pluValues: pluValues.map(function(row) { return row[0]; }),
      contextValues: contextValues.map(function(row) { return row[0]; })
    });
    var compressed = Utilities.gzip(Utilities.newBlob(payload, 'application/json')).getBytes();
    var encoded = Utilities.base64Encode(compressed);
    var chunkCount = Math.ceil(encoded.length / HISTORICAL_MATRIX_CACHE_CHUNK_SIZE_V98_);
    if (chunkCount > 0 && chunkCount <= HISTORICAL_MATRIX_CACHE_MAX_CHUNKS_V98_) {
      var entries = {};
      for (var i = 0; i < chunkCount; i++) {
        entries[prefix + '_' + i] = encoded.slice(
          i * HISTORICAL_MATRIX_CACHE_CHUNK_SIZE_V98_,
          (i + 1) * HISTORICAL_MATRIX_CACHE_CHUNK_SIZE_V98_
        );
      }
      cache.putAll(entries, HIST_LOAD_V88_TTL_SECONDS_);
      cache.put(prefix + '_M', JSON.stringify({ version: 1, count: chunkCount }), HIST_LOAD_V88_TTL_SECONDS_);
    } else {
      Logger.log('Historical Matrix cache skipped; compressed source exceeds cache capacity.');
    }
  } catch (err) {
    Logger.log('Historical Matrix cache write failed; continuing without cache: ' + err.message);
  }
  return { pluValues: pluValues, contextValues: contextValues, cacheHit: false };
}

function loadProjectHistoricalProductsV98(projectId, plus, cacheColumnsForLaterBatches) {
  var started = Date.now(), timingMs = {
    openMs:0, metaMs:0, sndMapMs:0, columnsMs:0, recordsMs:0,
    matrixCacheHit:false, targetMetaCacheHit:false, sndMapCacheHit:false,
    columnsCacheHit:false
  };
  try {
    projectId = String(projectId || '').trim();
    plus = Array.isArray(plus) ? plus.map(function(v){ return String(v || '').trim(); }).filter(Boolean) : [];
    var unique = [], seen = {};
    plus.forEach(function(plu){ if (!seen[plu]) { seen[plu] = true; unique.push(plu); } });
    if (!projectId || !unique.length) return {success:false, message:'Project ID dan PLU wajib diisi.'};
    if (unique.length > 8) unique = unique.slice(0, 8);

    var openStarted = Date.now();
    var bundle = historicalV88GetProjectSheet_(projectId);
    timingMs.openMs = Date.now() - openStarted;
    var manifest = bundle.manifest, sh = bundle.sh;
    if (['NPLUS_SIMPLE_V78','NPLUS_SIMPLE_V82'].indexOf(String(manifest.version)) < 0) {
      return {success:false, message:'Project ini belum mendukung pemuatan Matrix bertahap.'};
    }

    var total = Number(manifest.totalRecords) || 0;
    var storedColumns = Math.min(sh.getLastColumn(), SIMPLE_V70_COLUMNS_);
    var metaStarted = Date.now();
    var targetMetaResult = historicalV98TargetMetaV100_(projectId, manifest, sh);
    var targetMeta = targetMetaResult.value;
    timingMs.metaMs = Date.now() - metaStarted;
    timingMs.targetMetaCacheHit = targetMetaResult.cacheHit;

    var sndStarted = Date.now();
    var sndMapResult = historicalV98SndMapV100_(projectId, manifest, sh);
    var sndStateMap = sndMapResult.value;
    timingMs.sndMapMs = Date.now() - sndStarted;
    timingMs.sndMapCacheHit = sndMapResult.cacheHit;

    var wanted = {};
    unique.forEach(function(plu){ wanted[plu] = true; });

    // Cache these two immutable snapshot columns per user between Matrix batches.
    // UserCache avoids sharing project data across different accessing users.
    var columnsStarted = Date.now();
    var matrixColumns = historicalV98MatrixColumns_(projectId, manifest, sh, total, cacheColumnsForLaterBatches === true);
    timingMs.columnsMs = Date.now() - columnsStarted;
    timingMs.columnsCacheHit = matrixColumns.cacheHit;
    var pluValues = matrixColumns.pluValues;
    var recordsStarted = Date.now();
    var rangesByPlu = {};
    unique.forEach(function(plu){ rangesByPlu[plu] = []; });
    var currentByPlu = {};
    pluValues.forEach(function(row, index){
      var plu = String(row[0] || '').trim();
      if (!wanted[plu]) return;
      var current = currentByPlu[plu];
      if (current && current[0] + current[1] === index) current[1]++;
      else {
        current = [index, 1];
        rangesByPlu[plu].push(current);
        currentByPlu[plu] = current;
      }
    });
    var totalRanges = unique.reduce(function(sum, plu){ return sum + rangesByPlu[plu].length; }, 0);
    var totalRanges = unique.reduce(function(sum, plu){ return sum + rangesByPlu[plu].length; }, 0);
    var contextCache = [], records = [], contextValues = matrixColumns.contextValues;
    if (totalRanges > 220) {
      // Defensive fallback for non-grouped snapshots: one contiguous read is
      // cheaper than hundreds of small reads.
      var allValues = total > 0 ? sh.getRange(3, 1, total, storedColumns).getValues() : [];
      var allValues = total > 0 ? sh.getRange(3, 1, total, storedColumns).getValues() : [];
      allValues.forEach(function(raw, recordIndex){
        var plu = String(raw[4] || '').trim();
        if (!wanted[plu]) return;
        var record = historicalV88RecordFromRaw_(raw, recordIndex, contextValues, contextCache, targetMeta, manifest.version, sndStateMap);
        if (record) records.push(record);
      });
    } else {
      unique.forEach(function(plu){
        (rangesByPlu[plu] || []).forEach(function(range){
          var offset = Number(range[0]) || 0, count = Number(range[1]) || 0;
          if (!count) return;
          var values = sh.getRange(3 + offset, 1, count, storedColumns).getValues();
          values.forEach(function(raw, localIndex){
            var recordIndex = offset + localIndex;
            var record = historicalV88RecordFromRaw_(raw, recordIndex, contextValues, contextCache, targetMeta, manifest.version, sndStateMap);
            if (record && wanted[String(record.plu || '')]) records.push(record);
          });
        });
      });
    }

    timingMs.recordsMs = Date.now() - recordsStarted;
    timingMs.matrixCacheHit = timingMs.targetMetaCacheHit &&
      timingMs.sndMapCacheHit && timingMs.columnsCacheHit;
    timingMs.totalMs = Date.now() - started;
    var response = {
      success:true,
      plus:unique,
      records:records,
      count:records.length,
      totalRecords:total,
      matrixCacheHit:timingMs.matrixCacheHit,
      timingMs:timingMs
    };
    return jsonSafeForClient_(response);
  } catch (err) {
    return friendlyError_('loadProjectHistoricalProductsV98', err);
  }
}
