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

var SHEET_PROJECTS = 'PROJECTS';
var SHEET_AUDIT = 'AUDIT_LOG';
var SHEET_CLASSIFICATION = 'CLASSIFICATION';
var SHEET_SND_FEEDBACK = 'SND_FEEDBACK';
var DRIVE_ROOT_FOLDER_NAME = 'N+ Projects';
var LOCK_TIMEOUT_MS = 30000;

// Project-level workflow stage (source of truth for workflow position).
// Order matters: it is the enforced progression of the N+ business flow.
var PROJECT_STAGES = [
  'DRAFT', 'INPUT_READY', 'CALCULATED', 'ALL_READY', 'CLASSIFIED', 'IN_REVIEW',
  'PARTIALLY_ADJUSTED', 'SND_PROCESSED', 'RESUME_READY', 'READY_TO_FINALIZE',
  'FINALIZED', 'EXPORTED'
];

var DISTRIBUTION_NASIONAL = 'NASIONAL';
var DISTRIBUTION_TITIP = 'TITIP';
var DISTRIBUTION_UNCLASSIFIED = 'UNCLASSIFIED';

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
  'CalculationSourceFileId', 'CalculationSourceUpdatedAt'
];

var AUDIT_HEADERS = [
  'Timestamp', 'ProjectID', 'RecordID', 'User', 'Field',
  'OldValue', 'NewValue', 'Delta', 'Action', 'Reason',
  'FormulaVersion', 'RuleVersion', 'PreviousStatus', 'NewStatus'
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
  'calculationSourceFileId', 'calculationSourceUpdatedAt'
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
function calculateBranchPluGroup_(records) {
  if (!records || !records.length) {
    return { records: [], branchStats: null };
  }

  // ---- STEP 1: MEDIAN ASQ, MAX ASQ, GROWTH ----
  // BKS!L3 =IFERROR(MEDIAN(asq_range),0)   BKS!L4 =IFERROR(MAX(asq_range),0)
  // BKS!M4 =IFERROR((MaxASQ-MedianASQ)/MedianASQ,0)
  var asqValues = records.map(function (r) { return Number(r.asq); }).filter(function (v) { return Number.isFinite(v); });
  var medianAsq = median_(asqValues);
  var maxAsq = asqValues.length ? Math.max.apply(null, asqValues) : 0;
  var growth = medianAsq !== 0 ? (maxAsq - medianAsq) / medianAsq : 0;

  // ---- N+ BY CONTRIB (BKS!M19 formula, per store) ----
  // =IF TargetQty=0 then blank/0; otherwise ROUND(ASQ*TargetQty,0), minimum 1.
  records.forEach(function (r) {
    var targetQty = Number(r.targetQty) || 0;
    if (targetQty === 0) {
      r.nPlusByContrib = null;
    } else {
      var raw = roundNPlusV2_((Number(r.contAsqPct) || 0) * targetQty);
      r.nPlusByContrib = raw < 1 ? 1 : raw;
    }
  });

  // ---- STEP 2: MIN/MEDIAN/MAX N+ CONTRIB, TOKO ASQ>0, TOKO AKTIF, %RATIO ----
  var contribValues = records
    .map(function (r) { return r.nPlusByContrib; })
    .filter(function (v) { return v !== null && v !== undefined; });
  var minContrib = contribValues.length ? Math.min.apply(null, contribValues) : 0;
  var medianContrib = median_(contribValues);
  // BKS!L9 =IFERROR(ROUND(MedianContrib*(1+Growth),0),0)
  var maxContrib = Math.round(medianContrib * (1 + growth)) || 0;

  var tokoAsqGtZero = records.filter(function (r) { return (Number(r.asq) || 0) > 0; }).length;
  var tokoAktif = records.filter(function (r) { return (Number(r.targetQty) || 0) > 0; }).length;
  var ratioPct = tokoAktif > 0 ? tokoAsqGtZero / tokoAktif : 0;

  // ---- STEP 3: MIN SPD CABANG, AVG SPD CABANG ----
  // BKS!L13 =IFERROR(AVERAGE(SPD_column),0)   BKS!L12 =IFERROR(L13*50%,0)
  var spdValues = records.map(function (r) { return Number(r.spd) || 0; });
  var avgSpdCabang = spdValues.length
    ? spdValues.reduce(function (a, b) { return a + b; }, 0) / spdValues.length
    : 0;
  var minSpdCabang = avgSpdCabang * 0.5;
  var totalSpdActive = records
    .filter(function (r) { return (Number(r.targetQty) || 0) > 0; })
    .reduce(function (sum, r) { return sum + (Number(r.spd) || 0); }, 0);

  // ---- MATRIX N+ (BKS!N19 formula, per store) ----
  records.forEach(function (r) {
    if (r.asq === '-' || r.asq === null || r.asq === undefined) {
      r.matrixNPlus = null;
      return;
    }
    var asqVal = Number(r.asq) || 0;
    var contrib = r.nPlusByContrib === null ? 0 : r.nPlusByContrib;

    if (String(r.jenis || '').toUpperCase() === 'SUPERMARKET') {
      // IF(M>MaxContrib, M, MaxContrib)
      r.matrixNPlus = contrib > maxContrib ? contrib : maxContrib;
      return;
    }

    if (asqVal >= avgSpdCabang) {
      if (contrib < medianContrib) {
        r.matrixNPlus = medianContrib;
      } else if (contrib >= medianContrib && contrib < maxContrib) {
        r.matrixNPlus = median_([medianContrib, maxContrib]);
      } else {
        r.matrixNPlus = maxContrib;
      }
    } else if (asqVal > minSpdCabang && asqVal < avgSpdCabang) {
      if (contrib < medianContrib) {
        r.matrixNPlus = median_([minContrib, medianContrib]);
      } else {
        r.matrixNPlus = median_([medianContrib, maxContrib]);
      }
    } else {
      r.matrixNPlus = contrib;
    }
  });

  var totalMatrixNPlus = records.reduce(function (sum, r) {
    return sum + (Number(r.matrixNPlus) || 0);
  }, 0);

  // ---- N+ FINAL (BKS!O19 formula, per store) ----
  // IF %RATIO<50%: ROUND(TargetQty * SPDtoko/SUM(SPDtoko where TargetQty>0),0)
  // ELSE:
  //   IF TargetQty <= tokoAktif*10%+tokoAktif: ASQ * TargetQty
  //   ELSE: ROUND(MatrixN+/SUM(MatrixN+)*TargetQty,0); if < MinContrib -> MinContrib
  var storeCount = records.length;
  var thresholdQty = storeCount * 0.1 + storeCount;
  records.forEach(function (r) {
    var targetQty = Number(r.targetQty) || 0;
    var spd = Number(r.spd) || 0;
    var nFinal;
    try {
      if (ratioPct < 0.5) {
        nFinal = totalSpdActive > 0
          ? Math.round(targetQty * (spd / totalSpdActive))
          : 0;
      } else {
        if (targetQty <= thresholdQty) {
          nFinal = roundNPlusV2_((Number(r.contAsqPct) || 0) * targetQty);
        } else {
          var share = totalMatrixNPlus > 0
            ? Math.round((Number(r.matrixNPlus) || 0) / totalMatrixNPlus * targetQty)
            : 0;
          nFinal = share < minContrib ? minContrib : share;
        }
      }
    } catch (e) {
      nFinal = 0;
    }
    r.nPlusFinal = Number.isFinite(nFinal) ? nFinal : 0;
  });

  var branchStats = {
    medianAsq: medianAsq, maxAsq: maxAsq, growth: growth,
    minContrib: minContrib, medianContrib: medianContrib, maxContrib: maxContrib,
    tokoAsqGtZero: tokoAsqGtZero, tokoAktif: tokoAktif, ratioPct: ratioPct,
    minSpdCabang: minSpdCabang, avgSpdCabang: avgSpdCabang,
    totalMatrixNPlus: totalMatrixNPlus, totalSpdActive: totalSpdActive,
    thresholdQty: thresholdQty
  };

  return { records: records, branchStats: branchStats };
}

/** MEDIAN with Excel-like semantics (even count -> average of two middles). */
function median_(values) {
  var arr = (values || [])
    .filter(function (v) { return v !== null && v !== undefined && Number.isFinite(Number(v)); })
    .map(Number)
    .sort(function (a, b) { return a - b; });
  if (!arr.length) return 0;
  var mid = Math.floor(arr.length / 2);
  return arr.length % 2 !== 0 ? arr[mid] : (arr[mid - 1] + arr[mid]) / 2;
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

var RAW_IDENTITY_LABELS_ = [
  'RANGE SALES', 'JENIS', 'TYPE', 'SPD', 'HK', 'TANGGAL_BUKA',
  'KD BRANCH', 'KD STORE', 'NAMA STORE'
];

/**
 * Generic rowspan/colspan-aware HTML <table> -> 2D grid parser.
 * Works on the malformed-but-common HTML that Portal IT exports (unclosed
 * tags, stray <font>/<strong>, etc.) by extracting only <tr>/<th>/<td>
 * structure via regex rather than requiring well-formed XML.
 */
function parseHtmlTableToGrid_(html) {
  var tableMatch = html.match(/<table[\s\S]*?<\/table>/i);
  if (!tableMatch) throw new Error('Tidak ditemukan elemen <table> pada file RAW.');
  var tableHtml = tableMatch[0];

  var rowMatches = tableHtml.match(/<tr[\s\S]*?<\/tr>/gi) || [];
  var grid = [];        // final 2D array of strings
  var rowSpanQueue = []; // { col, remaining, value } entries carried into future rows

  rowMatches.forEach(function (rowHtml, rowIdx) {
    var cellMatches = rowHtml.match(/<t[hd][\s\S]*?<\/t[hd]>/gi) || [];
    var gridRow = [];
    var col = 0;

    function placePending() {
      // fill any columns at current position that are occupied by a rowspan
      // carried over from a previous row
      for (var i = 0; i < rowSpanQueue.length; i++) {
        var entry = rowSpanQueue[i];
        if (entry && entry.col === col && entry.remaining > 0) {
          gridRow[col] = entry.value;
          entry.remaining -= 1;
          col += 1;
          i = -1; // restart scan since col advanced
        }
      }
    }

    placePending();

    cellMatches.forEach(function (cellHtml) {
      var colspan = parseInt((cellHtml.match(/colspan="?(\d+)"?/i) || [])[1] || '1', 10);
      var rowspan = parseInt((cellHtml.match(/rowspan="?(\d+)"?/i) || [])[1] || '1', 10);
      var text = cellHtml
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/\s+/g, ' ')
        .trim();

      for (var c = 0; c < colspan; c++) {
        gridRow[col] = text;
        if (rowspan > 1) {
          rowSpanQueue.push({ col: col, remaining: rowspan - 1, value: text });
        }
        col += 1;
        placePending();
      }
    });

    grid.push(gridRow);
  });

  return grid;
}

/** Parses "12 KALI DARI C2" -> 12, "TIDAK DISETTING N+" -> null, etc. */
function parseMultiplierRule_(text) {
  if (text === null || text === undefined) return { type: 'EMPTY', multiplier: null };
  var t = String(text).trim().toUpperCase();
  if (!t || t === '-') return { type: 'EMPTY', multiplier: null };
  if (t.indexOf('TIDAK DISETTING') !== -1) return { type: 'NOT_SET', multiplier: null };
  if (t.indexOf('BERIKAN WARNING') !== -1 || t.indexOf('KONFIRMASI') !== -1) {
    return { type: 'BUYER_CONFIRMATION', multiplier: null };
  }
  var m = t.match(/([\d.,]+)\s*KALI/);
  if (m) {
    var num = parseFloat(m[1].replace(',', '.'));
    if (Number.isFinite(num)) return { type: 'MULTIPLIER', multiplier: num };
  }
  return { type: 'UNKNOWN', multiplier: null, raw: text };
}

/**
 * Ingests one RAW file (raw HTML text) for one branch into flat
 * Branch+Store+PLU records. Untouched source values only.
 *
 * Returns { branchCode, promoName, periodeText, records: [...],
 *           warnings: [...] }
 */
function ingestRawFile_(htmlText, sourceFileName) {
  var promoMatch = htmlText.match(/PROMO\s*:\s*([^<\n\r]+)/i);
  var periodeMatch = htmlText.match(/PERIODE\s*:\s*([^<\n\r]+)/i);
  var promoName = promoMatch ? promoMatch[1].trim() : '';
  var periodeText = periodeMatch ? periodeMatch[1].trim() : '';

  var cleanedHtml = htmlText.replace(/<!--[\s\S]*?-->/g, ''); // strip comments (they can contain stray <th>/<td>)
  var grid = parseHtmlTableToGrid_(cleanedHtml);
  if (grid.length < 3) {
    throw new Error('File RAW "' + sourceFileName + '" tidak memiliki cukup baris header+data.');
  }

  var result = ingestRawFromGrid_(grid[0], grid[1], grid.slice(2), sourceFileName);
  result.promoName = promoName;
  result.periodeText = periodeText;

  var missingIdentity = RAW_IDENTITY_LABELS_.filter(function (l) {
    return grid[0].map(function (h) { return String(h || '').trim().toUpperCase(); }).indexOf(l) === -1;
  });
  if (missingIdentity.length) {
    result.warnings = [{
      level: 'error',
      title: 'Kolom identity tidak ditemukan di RAW',
      detail: sourceFileName + ' | missing: ' + missingIdentity.join(', ')
    }];
  }

  return result;
}

/**
 * Merges multiple ingested RAW files (possibly multiple branches, possibly
 * accidental duplicate branch files) into one logical dataset.
 * Duplicate key = Branch + Store + PLU. Duplicates are NEVER silently
 * overwritten — they are reported so the user can decide (section 6).
 */
function mergeRawFiles_(ingestedFiles) {
  var byKey = {};
  var duplicates = [];
  var allWarnings = [];

  ingestedFiles.forEach(function (file) {
    allWarnings = allWarnings.concat(file.warnings || []);
    (file.records || []).forEach(function (rec) {
      var key = rec.branch + '||' + rec.store + '||' + rec.plu;
      if (byKey[key]) {
        duplicates.push({
          key: key, branch: rec.branch, store: rec.store, plu: rec.plu,
          firstSource: byKey[key].sourceFile, duplicateSource: rec.sourceFile
        });
        // NOT overwritten — first occurrence kept, duplicate flagged only.
      } else {
        byKey[key] = rec;
      }
    });
  });

  if (duplicates.length) {
    allWarnings.push({
      level: 'warning',
      title: 'Duplicate Branch+Store+PLU terdeteksi',
      detail: duplicates.length + ' duplikat ditemukan. Data pertama dipakai; duplikat diabaikan.',
      duplicates: duplicates
    });
  }

  return {
    records: Object.keys(byKey).map(function (k) { return byKey[k]; }),
    duplicates: duplicates,
    warnings: allWarnings
  };
}


// =========================================================
// RANGE SALES V17 — project-wide SPD ranking 40 / 40 / 20
// =========================================================
// Source Range Sales from RAW / REKAP TOKO is retained for audit, but it is
// NOT the calculation source of truth. A store is ranked exactly once across
// the whole project (all uploaded RAW branches combined) by SPD descending.
// HIGH = first 40%, MIDDLE = next 40%, LOW = remaining 20%.
function normalizeRangeSalesV17_(value) {
  var v = normV2_(value).replace(/\s+/g, ' ');
  if (v === 'MID') return 'MIDDLE';
  if (v === 'HIGH' || v === 'MIDDLE' || v === 'LOW') return v;
  return v;
}

function buildRangeSales402020V17_(records) {
  var stores = {};
  (records || []).forEach(function (r) {
    var branch = normV2_(r.branch);
    var store = normV2_(r.store);
    if (!branch && !store) return;
    var key = branch + '||' + store;
    var spd = Number(r.spd);
    if (!stores[key]) {
      stores[key] = {
        key: key, branch: branch, store: store,
        spd: Number.isFinite(spd) ? spd : null,
        valid: Number.isFinite(spd)
      };
    } else if (!stores[key].valid && Number.isFinite(spd)) {
      stores[key].spd = spd;
      stores[key].valid = true;
    }
  });

  var validStores = Object.keys(stores).map(function (k) { return stores[k]; })
    .filter(function (x) { return x.valid; })
    .sort(function (a, b) {
      if (b.spd !== a.spd) return b.spd - a.spd;
      var byBranch = a.branch.localeCompare(b.branch, undefined, { numeric: true, sensitivity: 'base' });
      if (byBranch) return byBranch;
      return a.store.localeCompare(b.store, undefined, { numeric: true, sensitivity: 'base' });
    });

  var total = validStores.length;
  var highEnd = Math.ceil(total * 0.40);
  var middleEnd = Math.ceil(total * 0.80);
  var map = {};

  validStores.forEach(function (x, i) {
    var rank = i + 1;
    var range = rank <= highEnd ? 'HIGH' : (rank <= middleEnd ? 'MIDDLE' : 'LOW');
    map[x.key] = {
      rangeSales: range,
      rank: rank,
      spd: x.spd,
      method: 'SPD_40_40_20'
    };
  });

  var missing = Object.keys(stores).map(function (k) { return stores[k]; })
    .filter(function (x) { return !x.valid; });
  missing.forEach(function (x) {
    map[x.key] = { rangeSales: 'UNCLASSIFIED', rank: '', spd: null, method: 'SPD_40_40_20' };
  });

  return {
    map: map,
    totalStores: Object.keys(stores).length,
    rankedStores: total,
    missingSpdStores: missing.length,
    highCount: Math.min(highEnd, total),
    middleCount: Math.max(0, Math.min(middleEnd, total) - Math.min(highEnd, total)),
    lowCount: Math.max(0, total - Math.min(middleEnd, total))
  };
}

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
function buildTargetLookup_(targetItems) {
  var map = {};
  targetItems.forEach(function (item) { map[String(item.plu).trim()] = item; });
  return map;
}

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
function aggregateAllSummary_(partials) {
  var byPlu = {};
  (partials || []).forEach(function (p) {
    var b = byPlu[p.plu] || (byPlu[p.plu] = {
      plu: p.plu, deskripsi: p.deskripsi, c2: p.c2, branches: [],
      targetOgm: null, targetOgmAll: p.targetOgmTotal, targetQty: 0,
      totalTitip: 0, totalReguler: 0, unclassified: 0, maxNPlus: null, minNPlus: null
    });
    b.branches.push(p.branch);
    if (p.targetOgmBranch !== null && p.targetOgmBranch !== undefined) b.targetOgm = (b.targetOgm || 0) + p.targetOgmBranch;
    b.targetQty += Number(p.targetQtyBranch) || 0;
    b.totalTitip += p.totalTitip; b.totalReguler += p.totalReguler; b.unclassified += p.unclassified;
    if (p.maxNPlus !== null) b.maxNPlus = b.maxNPlus === null ? p.maxNPlus : Math.max(b.maxNPlus, p.maxNPlus);
    if (p.minNPlus !== null) b.minNPlus = b.minNPlus === null ? p.minNPlus : Math.min(b.minNPlus, p.minNPlus);
  });
  return Object.keys(byPlu).map(function (plu) {
    var b = byPlu[plu];
    b.totalQty = b.totalTitip + b.totalReguler + b.unclassified;
    b.gap = b.targetOgm === null ? null : b.targetOgm - b.totalQty;
    b.deviasi = b.targetQty > 0 ? (b.totalQty - b.targetQty) / b.targetQty : null;
    b.complete = b.targetOgm !== null && b.targetOgmAll !== null && Math.abs(b.targetOgm - b.targetOgmAll) < 1e-9;
    return b;
  });
}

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
function getBranchMapText() {
  var ss = getDb_();
  var rows = loadMasterData_(ss, 'BRANCH_MAP');
  var map = {};
  if (rows && rows.length) {
    rows.forEach(function (r) { if (r && r[0] && r[1]) map[String(r[0]).trim()] = String(r[1]).trim(); });
  } else {
    map = DEFAULT_BRANCH_MAP_;
  }
  return Object.keys(map).map(function (k) { return k + '=' + map[k]; }).join('\n');
}

function ensureMasterDataSchema_(ss) {
  ensureSheetWithHeaders_(ss, SHEET_MASTER_DATA, MASTER_DATA_HEADERS);
}

/**
 * Saves one master data source (2D array from XLSX.utils.sheet_to_json(...,{header:1}))
 * replacing any previous version of the same key.
 */
function saveMasterData(key, rows2D, userName) {
  return withLock_(function () {
    if (MASTER_DATA_KEYS.indexOf(key) === -1) {
      throw new Error('Master data key tidak dikenal: ' + key + '. Harus salah satu dari: ' + MASTER_DATA_KEYS.join(', '));
    }
    var ss = getDb_();
    ensureMasterDataSchema_(ss);
    var sh = ss.getSheetByName(SHEET_MASTER_DATA);

    // remove old chunks of this key
    var last = sh.getLastRow();
    if (last > 1) {
      var keys = sh.getRange(2, 1, last - 1, 1).getValues();
      for (var i = keys.length - 1; i >= 0; i--) {
        if (keys[i][0] === key) sh.deleteRow(i + 2);
      }
    }

    var payload = JSON.stringify(rows2D);
    var now = nowIso_();
    var user = getCurrentUser_(userName);
    var out = [];
    for (var pos = 0, idx = 0; pos < payload.length || idx === 0; pos += MASTER_CHUNK_SIZE_, idx++) {
      out.push([key, idx, now, user, rows2D.length, payload.substr(pos, MASTER_CHUNK_SIZE_)]);
      if (pos + MASTER_CHUNK_SIZE_ >= payload.length) break;
    }
    sh.getRange(sh.getLastRow() + 1, 1, out.length, MASTER_DATA_HEADERS.length).setValues(out);
    return jsonSafeForClient_({ key: key, rowCount: rows2D.length, chunks: out.length, updatedAt: now });
  });
}

/** Loads one master data source back as a 2D array, or null if never uploaded. */
function loadMasterData_(ss, key) {
  var sh = ss.getSheetByName(SHEET_MASTER_DATA);
  if (!sh || sh.getLastRow() < 2) return null;
  var data = sh.getRange(2, 1, sh.getLastRow() - 1, MASTER_DATA_HEADERS.length).getValues();
  var chunks = data.filter(function (r) { return r[0] === key; })
    .sort(function (a, b) { return Number(a[1]) - Number(b[1]); });
  if (!chunks.length) return null;
  try {
    return JSON.parse(chunks.map(function (r) { return r[5]; }).join(''));
  } catch (e) {
    return null;
  }
}

/** Client-callable: status of all master data sources (uploaded? when? how many rows?). */
function getMasterDataStatus() {
  var ss = getDb_();
  ensureMasterDataSchema_(ss);
  var sh = ss.getSheetByName(SHEET_MASTER_DATA);
  var byKey = {};
  if (sh.getLastRow() > 1) {
    sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues().forEach(function (r) {
      if (Number(r[1]) === 0) byKey[r[0]] = { updatedAt: r[2], updatedBy: r[3], rowCount: r[4] };
    });
  }
  return jsonSafeForClient_(MASTER_DATA_KEYS.map(function (k) {
    return { key: k, uploaded: !!byKey[k], info: byKey[k] || null };
  }));
}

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

function runProjectCalculation(payload) {
  // payload: { targetRows2D, rawFilesPayload, jenisPromo, promoStartDate }
  var ss = getDb_();
  var rekapTokoRows = loadMasterData_(ss, 'REKAP_TOKO');
  var rekapItemRows = loadMasterData_(ss, 'REKAP_ITEM');
  var adjustRows = loadMasterData_(ss, 'ADJUST_N_PLUS_FINAL');
  var periodeRows = loadMasterData_(ss, 'PERIODE_N_PLUS');

  var branchMapRows = loadMasterData_(ss, 'BRANCH_MAP');
  var branchMap = {};
  if (branchMapRows && branchMapRows.length) {
    branchMapRows.forEach(function (r) {
      if (r && r[0] && r[1]) branchMap[String(r[0]).trim()] = String(r[1]).trim();
    });
  } else {
    Object.keys(DEFAULT_BRANCH_MAP_).forEach(function (k) { branchMap[k] = DEFAULT_BRANCH_MAP_[k]; });
  }

  var missingMaster = [];
  if (!rekapTokoRows) missingMaster.push('REKAP TOKO');
  if (!rekapItemRows) missingMaster.push('REKAP ITEM');
  if (!adjustRows) missingMaster.push('ADJUST N+ FINAL');
  if (!periodeRows) missingMaster.push('PERIODE N+');
  if (missingMaster.length) {
    throw new Error('Master data belum diupload: ' + missingMaster.join(', ') + '. Upload dulu dari halaman Data Preparation.');
  }

  // ---- Target ----
  var targetHeaderRowIdx = payload.targetRows2D.findIndex(function (r) {
    return r && r.some(function (c) { return String(c || '').trim().toUpperCase() === 'PLU'; });
  });
  if (targetHeaderRowIdx === -1) {
    throw new Error('Header PLU tidak ditemukan di file Target.');
  }
  var targetHeader6 = payload.targetRows2D[targetHeaderRowIdx];
  var targetHeader7 = payload.targetRows2D[targetHeaderRowIdx + 1];
  var targetDataRows = payload.targetRows2D.slice(targetHeaderRowIdx + 2);
  var targetParsed = parseTargetSheet_(targetHeader6, targetHeader7, targetDataRows);

  // ---- REKAP ITEM ----
  var rekapItemHeader = rekapItemRows[0];
  var rekapItemData = rekapItemRows.slice(1);
  var rekapItemMap = parseRekapItemSheet_(rekapItemHeader, rekapItemData);

  // ---- REKAP TOKO ----
  var rekapTokoHeader = rekapTokoRows[0];
  var rekapTokoData = rekapTokoRows.slice(1);
  var classificationMap = buildStoreClassificationMap_(rekapTokoData, rekapTokoHeader);

  // ---- ADJUST N+ FINAL (3 independently-keyed blocks — see loadAdjustRuleSheet_) ----
  // adjustRows layout confirmed: row0=['BUYER','KATEGORI','DIVISI','BATAS ATAS N+ FINAL', <jenisPromo cols...>, ..., 'TAG YANG TIDAK DISETTING N+', ..., 'JENIS PROMO','BATAS BAWAH N+ FINAL','PARAMETER 1','PARAMETER 2']
  // row1 holds the per-jenis-promo sub-header for the BATAS ATAS group (D..H in the sample).
  var adjustHeaderMain = adjustRows[0];
  var adjustHeaderSub = adjustRows[1];
  var idxBatasAtasStart = adjustHeaderMain.indexOf('BATAS ATAS N+ FINAL');
  var idxTag = adjustHeaderMain.indexOf('TAG YANG TIDAK DISETTING N+');
  var idxJenisPromoBlockC = adjustHeaderMain.indexOf('JENIS PROMO');
  var idxBatasBawah = adjustHeaderMain.indexOf('BATAS BAWAH N+ FINAL');
  var idxParam1 = adjustHeaderMain.indexOf('PARAMETER 1');
  var idxParam2 = adjustHeaderMain.indexOf('PARAMETER 2');

  if (idxBatasAtasStart === -1 || idxTag === -1 || idxJenisPromoBlockC === -1) {
    throw new Error('Struktur sheet ADJUST N+ FINAL tidak sesuai yang diharapkan (kolom BATAS ATAS N+ FINAL / TAG YANG TIDAK DISETTING N+ / JENIS PROMO tidak ditemukan).');
  }

  // Jenis-promo sub-header for the BATAS ATAS group: contiguous non-empty
  // cells in row1 starting at idxBatasAtasStart, until TAG column.
  var jenisPromoCols = [];
  for (var c = idxBatasAtasStart; c < idxTag; c++) {
    var v = adjustHeaderSub[c];
    if (v) jenisPromoCols.push(v);
  }

  var adjustDataRows = adjustRows.slice(2);
  var blockA2D = adjustDataRows.map(function (row) {
    return [row[0], row[1], row[2]].concat(jenisPromoCols.map(function (jp, i) { return row[idxBatasAtasStart + i]; }));
  });
  var blockBTag2D = adjustDataRows.map(function (row) { return [row[idxTag]]; });
  var blockC2D = adjustDataRows.map(function (row) {
    return [row[idxJenisPromoBlockC], row[idxBatasBawah], row[idxParam1], row[idxParam2]];
  });

  var ruleSet = loadAdjustRuleSheet_(blockA2D, jenisPromoCols, blockBTag2D, blockC2D);

  // ---- RAW files ----
  var ingestedFiles = payload.rawFilesPayload.map(function (f) {
    if (f.rawHtmlText) {
      return ingestRawFile_(f.rawHtmlText, f.fileName);
    }
    // rows2D path (already parsed client-side via SheetJS)
    return ingestRawGrid_(f.rows2D, f.fileName);
  });

  var result = computeProjectRecords_({
    rawIngestedFiles: ingestedFiles,
    targetItems: targetParsed.items,
    rekapItemMap: rekapItemMap,
    classificationMap: classificationMap,
    ruleSet: ruleSet,
    branchMap: branchMap,
    jenisPromo: payload.jenisPromo
  });

  return jsonSafeForClient_({
    records: result.records,
    warnings: result.warnings.concat(targetParsed.warnings),
    duplicates: result.duplicates,
    allPartials: result.allPartials,
    allSummary: result.allSummary,
    branches: targetParsed.branches
  });
}

/**
 * Same grid-interpretation logic as ingestRawFile_, but for a 2D array
 * that's already been parsed (e.g. by SheetJS client-side) instead of raw
 * HTML text. Shares all column-detection logic via a common helper.
 */
function ingestRawGrid_(grid, sourceFileName) {
  if (!grid || grid.length < 3) {
    throw new Error('File RAW "' + sourceFileName + '" tidak memiliki cukup baris header+data.');
  }
  return ingestRawFromGrid_(grid[0], grid[1], grid.slice(2), sourceFileName);
}

function ingestRawFromGrid_(headerRow1, headerRow2, dataRows, sourceFileName) {
  var identityColIdx = {};
  var pluBlocks = [];
  var col = 0;
  var maxCol = Math.max(headerRow1.length, headerRow2.length);
  var currentBlock = null;
  var lastH1 = null;

  while (col < maxCol) {
    var h1 = String(headerRow1[col] || '').trim();
    var h2 = String(headerRow2[col] || '').trim();
    var h1Norm = h1.toUpperCase();

    if (RAW_IDENTITY_LABELS_.indexOf(h1Norm) !== -1) {
      identityColIdx[h1Norm] = col;
      col += 1;
      continue;
    }
    var pluMatch = h1.match(/^(\d+)\s*-\s*(.*)$/);
    if (pluMatch && h1 !== lastH1) {
      currentBlock = { plu: pluMatch[1], desc: pluMatch[2].trim(), cols: {} };
      pluBlocks.push(currentBlock);
      lastH1 = h1;
    }
    if (currentBlock) {
      var h2Norm = h2.toUpperCase();
      if (h2Norm === 'ASQ') currentBlock.cols.asq = col;
      else if (h2Norm.indexOf('CONT %') !== -1) currentBlock.cols.contAsqPct = col;
      else if (h2Norm === 'TARGET QTY') currentBlock.cols.targetQty = col;
      else if (h2Norm.indexOf('CONT X TARGET') !== -1) currentBlock.cols.contXTargetQty = col;
    }
    col += 1;
  }

  function num_(v) {
    if (v === null || v === undefined) return null;
    var s = String(v).trim();
    if (s === '' || s === '-') return null;
    var n = parseFloat(s.replace(/,/g, ''));
    return Number.isFinite(n) ? n : null;
  }

  var records = [];
  var branchCode = null;

  dataRows.forEach(function (row) {
    if (!row || !row.length) return;
    // RAW "Kd Branch" looks like "SGZ1 - BRANCH SAMARINDA"; the code is the
    // part before " - " (matches REKAP TOKO KODE BRANCH / RESUME BRANCH).
    var kdBranchFull = String(row[identityColIdx['KD BRANCH']] || '').trim();
    var kdBranch = kdBranchFull.split(/\s+-\s+/)[0].trim();
    var kdStore = String(row[identityColIdx['KD STORE']] || '').trim();
    if (!kdBranch && !kdStore) return;
    if (!branchCode) branchCode = kdBranch;

    pluBlocks.forEach(function (block) {
      if (block.cols.asq === undefined) return;
      records.push({
        branch: kdBranch,
        branchName: kdBranchFull,
        store: kdStore,
        namaStore: row[identityColIdx['NAMA STORE']] || '',
        rangeSales: row[identityColIdx['RANGE SALES']] || '',
        jenis: row[identityColIdx['JENIS']] || '',
        type: row[identityColIdx['TYPE']] || '',
        spd: num_(row[identityColIdx['SPD']]),
        hk: num_(row[identityColIdx['HK']]),
        tanggalBuka: row[identityColIdx['TANGGAL_BUKA']] || '',
        plu: block.plu,
        desc: block.desc,
        asq: num_(row[block.cols.asq]),
        contAsqPct: num_(row[block.cols.contAsqPct]),
        targetQty: num_(row[block.cols.targetQty]) || 0,
        contXTargetQty: num_(row[block.cols.contXTargetQty]),
        // Preserve exact source cells in parallel with numeric calculation values.
        sourceRangeSales: row[identityColIdx['RANGE SALES']],
        sourceJenis: row[identityColIdx['JENIS']],
        sourceType: row[identityColIdx['TYPE']],
        sourceSpd: row[identityColIdx['SPD']],
        sourceHk: row[identityColIdx['HK']],
        sourceTanggalBuka: row[identityColIdx['TANGGAL_BUKA']],
        sourceAsq: row[block.cols.asq],
        sourceContAsqPct: row[block.cols.contAsqPct],
        sourceTargetQty: row[block.cols.targetQty],
        sourceContXTargetQty: row[block.cols.contXTargetQty],
        sourceFile: sourceFileName
      });
    });
  });

  return { branchCode: branchCode, promoName: '', periodeText: '', records: records, warnings: [] };
}

// =========================================================
// WEB APP ENTRY POINTS (existing — unchanged)
// =========================================================

function doGet() {
  return HtmlService.createTemplateFromFile('Index')
    .evaluate()
    .setTitle('Kalkulasi N Plus')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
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

function getDb_() {
  // This project is container-bound to the Google Spreadsheet
  // "N Plus Database". Use that spreadsheet as the single source of truth.
  // Never create a separate database spreadsheet automatically.
  var props = PropertiesService.getScriptProperties();
  var ss = null;

  // First, capture the bound spreadsheet when this function is run from the
  // container-bound Apps Script context. Once known, persist its ID so the
  // deployed web app has a stable spreadsheet reference.
  try {
    var active = SpreadsheetApp.getActiveSpreadsheet();
    if (active) {
      ss = active;
      props.setProperty('BOUND_SPREADSHEET_ID', active.getId());
    }
  } catch (e) {
    // Web-app execution can have no active UI context; fall through to ID.
  }

  if (!ss) {
    var boundId = props.getProperty('BOUND_SPREADSHEET_ID');
    if (boundId) {
      try {
        ss = SpreadsheetApp.openById(boundId);
      } catch (e2) {
        ss = null;
      }
    }
  }

  if (!ss) {
    throw new Error(
      'Spreadsheet database belum terhubung. Buka Apps Script dari spreadsheet container "N Plus Database", jalankan fungsi apa pun sekali, lalu deploy ulang Web App.'
    );
  }

  ensureCoreSheets_(ss);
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
  migrateSheetHeaders_(sh, ['PreviousStatus', 'NewStatus']);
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
  var sh = ss.getSheetByName(projectId);
  if (!sh) return ensureSheetWithHeaders_(ss, projectId, RECORD_HEADERS);
  return migrateSheetHeaders_(sh, RECORD_HEADERS);
}


// =========================================================
// GENERIC HELPERS
// =========================================================

function nowIso_() {
  return new Date().toISOString();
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

function isWorkflowStageValueV2_(value) {
  var v = normV2_(value || '');
  return [
    'DRAFT','INPUT_READY','CALCULATED','ALL_READY','CLASSIFIED','IN_REVIEW',
    'PARTIALLY_ADJUSTED','SND_PROCESSED','RESUME_READY','READY_TO_FINALIZE',
    'FINALIZED','EXPORTED','CONSOLIDATED','WAITING_SND','WAITING SND',
    'IN REVIEW','READY TO FINALIZE','RESUME READY','SND PROCESSED'
  ].indexOf(v) >= 0;
}

function jsonSafeForClient_(value) {
  if (value instanceof Date) {
    return isNaN(value.getTime()) ? '' : value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map(jsonSafeForClient_);
  }
  if (value && typeof value === 'object') {
    var out = {};
    Object.keys(value).forEach(function (key) {
      out[key] = jsonSafeForClient_(value[key]);
    });
    return out;
  }
  if (typeof value === 'number' && !isFinite(value)) return null;
  return value;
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
    message: 'Proses gagal di server (' + context + '): ' + detail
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

function createProject(promoName, periodStart, periodEnd, userName, promoType) {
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

    return withLock_(function () {
      var ss = getDb_();
      var sh = ss.getSheetByName(SHEET_PROJECTS);
      var projectId = generateProjectId_(ss);
      var user = getCurrentUser_(userName);
      var now = nowIso_();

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
        promoType: normV2_(promoType)
      };

      // Header-aware append: historical PROJECTS sheets can have additive
      // columns in a different physical order. Writing positionally would
      // corrupt PromoType (for example with CALCULATED/ProjectStage).
      ensureProjectsSchema_(ss);
      sh = ss.getSheetByName(SHEET_PROJECTS);
      var rowArray = buildProjectRowForActualHeadersV2_(sh, row, []);
      sh.appendRow(rowArray);

      // Create the per-project data sheet up-front.
      ensureSheetWithHeaders_(ss, projectId, RECORD_HEADERS);

      writeAuditRow_(ss, {
        projectId: projectId, recordId: '', user: user, field: 'PROJECT',
        oldValue: '', newValue: 'DRAFT', delta: '', action: 'PROJECT_CREATED',
        reason: 'Project dibuat: ' + row.promoName
      });

      return { success: true, project: row };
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
  var allowedPrefixes = ['ALL_', 'NAS_', 'TITIP_', 'ALL_SUM_', 'RESUME_', 'CALC_'];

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

    var dataSheet = ensureRecordSchema_(ss, projectId);
    var records = [];

    if (dataSheet && dataSheet.getLastRow() > 1) {
      var headerMap = headerIndexMap_(dataSheet);
      var values = dataSheet.getRange(2, 1, dataSheet.getLastRow() - 1, dataSheet.getLastColumn()).getValues();
      records = values
        .filter(function (r) { return String(r[headerMap['RecordID']] || '').trim() !== ''; })
        .map(function (r) { return recordRowToObject_(headerMap, r); });
    }

    var auditLog = readAuditLogForProject_(ss, projectId);

    // Backward compatibility for projects created before PromoType existed.
    // Only infer from an explicit promo token already stored in PromoName.
    // If it cannot be resolved safely, the existing project remains valid and
    // the UI lets the user choose Jenis Promo once before recalculation.
    var promoOptionsForLoad = getPromoTypeOptionsInternalV2_(ss);
    var storedPromoForLoad = normV2_(projectInfo.data.promoType || '');
    if (!storedPromoForLoad || promoOptionsForLoad.indexOf(storedPromoForLoad) === -1 || isWorkflowStageValueV2_(storedPromoForLoad)) {
      var inferredPromo = inferPromoTypeFromTextV2_(projectInfo.data.promoName || '', promoOptionsForLoad);
      if (inferredPromo) {
        projectInfo.data = updateProjectRow_(ss, projectId, { promoType: inferredPromo }, getCurrentUser_('Dashboard User')) || projectInfo.data;
      } else if (isWorkflowStageValueV2_(storedPromoForLoad)) {
        // Do not expose known workflow states (e.g. CALCULATED) as Jenis Promo.
        // Leave it blank in the response so the historical-project repair UI
        // can ask for a valid master option instead of sending a bad payload.
        projectInfo.data.promoType = '';
      }
    }

    return {
      success: true,
      project: jsonSafeForClient_(projectInfo.data),
      records: jsonSafeForClient_(records),
      auditLog: jsonSafeForClient_(auditLog)
    };
  } catch (err) {
    return friendlyError_('loadProjectData', err);
  }
}

function readAuditLogForProject_(ss, projectId) {
  var sh = ss.getSheetByName(SHEET_AUDIT);
  var lastRow = sh.getLastRow();
  if (lastRow <= 1) return [];

  var headerMap = headerIndexMap_(sh);
  var values = sh.getRange(2, 1, lastRow - 1, sh.getLastColumn()).getValues();

  return values
    .filter(function (r) { return String(r[headerMap['ProjectID']] || '') === String(projectId); })
    .map(function (r) {
      return {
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
      };
    });
}


// =========================================================
// MANUAL PROJECT SNAPSHOT SAVE — used by "Save to Spreadsheet"
// Writes the complete client-side snapshot in bulk, then recomputes
// the project summary once. This is the primary persistence endpoint
// for the manual-save workflow.
// =========================================================

function saveProjectSnapshot(projectId, records, auditEntries, userName) {
  try {
    if (!projectId) {
      return { success: false, message: 'Project ID wajib diisi.' };
    }
    if (!Array.isArray(records) || !records.length) {
      return { success: false, message: 'Tidak ada record untuk disimpan.' };
    }

    var lock = LockService.getScriptLock();
    // Do not wait indefinitely. A manual save should fail fast and let the user retry.
    if (!lock.tryLock(5000)) {
      return { success: false, message: 'Spreadsheet sedang dipakai proses lain. Tunggu beberapa detik lalu klik Save lagi.' };
    }

    try {
      var ss = getDb_();
      var sh = ensureRecordSchema_(ss, projectId);

      var user = getCurrentUser_(userName);
      var now = nowIso_();

      // Build the complete snapshot in memory first. No row-by-row writes.
      var rows = records.map(function (record) {
        var copy = Object.assign({}, record);
        copy.updatedAt = now;
        copy.updatedBy = user;
        copy.formulaVersion = copy.formulaVersion || FORMULA_VERSION;
        copy.ruleVersion = copy.ruleVersion || RULE_VERSION;
        return recordObjectToRowArray_(copy);
      });

      // Replace the project's data body with ONE bulk write.
      // This makes the spreadsheet operation deterministic: the sheet becomes
      // an exact snapshot of what the user currently sees in the dashboard.
      var oldDataRows = Math.max(0, sh.getLastRow() - 1);

      // Write the new snapshot first. If this bulk write fails, the old data
      // is left intact and the browser keeps the project dirty for retry.
      sh.getRange(2, 1, rows.length, RECORD_HEADERS.length).setValues(rows);

      // Only after the new snapshot is written, remove stale rows from a
      // previous larger snapshot.
      if (oldDataRows > rows.length) {
        sh.getRange(2 + rows.length, 1, oldDataRows - rows.length, RECORD_HEADERS.length).clearContent();
      }

      // Make the write durable before returning success to the browser.
      SpreadsheetApp.flush();

      // Lightweight verification: the sheet must contain exactly the snapshot size.
      var savedDataRows = Math.max(0, sh.getLastRow() - 1);
      if (savedDataRows !== rows.length) {
        throw new Error('Verifikasi snapshot gagal: jumlah record di sheet tidak sesuai.');
      }

      // Audit is appended only after the snapshot itself has been written.
      if (Array.isArray(auditEntries) && auditEntries.length) {
        var auditSh = ensureAuditSchema_(ss);

        var auditRows = auditEntries.map(function (entry) {
          return [
            now,
            projectId,
            entry.recordId || '',
            user,
            entry.field || '',
            entry.oldValue == null ? '' : entry.oldValue,
            entry.newValue == null ? '' : entry.newValue,
            entry.delta == null ? '' : entry.delta,
            entry.action || '',
            entry.reason || '',
            entry.formulaVersion || FORMULA_VERSION,
            entry.ruleVersion || RULE_VERSION,
            entry.previousStatus || '',
            entry.newStatus || ''
          ];
        });

        auditSh.getRange(
          auditSh.getLastRow() + 1,
          1,
          auditRows.length,
          AUDIT_HEADERS.length
        ).setValues(auditRows);
      }

      // Summary is intentionally calculated ONCE, after the snapshot is saved.
      var summary = recomputeProjectSummary_(ss, projectId);
      var updatedProject = updateProjectRow_(
        ss,
        projectId,
        Object.assign({}, summary, { status: summary.derivedStatus }),
        user
      );

      SpreadsheetApp.flush();

      return {
        success: true,
        count: rows.length,
        verifiedCount: savedDataRows,
        lastUpdated: now,
        // SpreadsheetApp can return Date objects from PROJECTS.
        // google.script.run must receive JSON-safe values, so sanitize
        // the response as well as the request payload.
        project: jsonSafeForClient_(updatedProject)
      };
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return friendlyError_('saveProjectSnapshot', err);
  }
}

// =========================================================
// RECORD-LEVEL SAVE (SINGLE) — used for interactive adjustments
// =========================================================

function saveProjectRecord(projectId, record, auditEntry, userName) {
  try {
    if (!projectId || !record || !record.recordId) {
      return { success: false, message: 'Data record tidak lengkap.' };
    }

    return withLock_(function () {
      var ss = getDb_();
      var found = findProjectRow_(ss, projectId);
      if (!found) {
        return { success: false, message: 'Sheet project ' + projectId + ' tidak ditemukan.' };
      }
      var sh = ensureRecordSchema_(ss, projectId);

      var user = getCurrentUser_(userName);
      record.updatedAt = nowIso_();
      record.updatedBy = user;
      record.formulaVersion = record.formulaVersion || FORMULA_VERSION;
      record.ruleVersion = record.ruleVersion || RULE_VERSION;

      upsertRecordRow_(sh, record);

      if (auditEntry) {
        auditEntry.projectId = projectId;
        auditEntry.user = user;
        writeAuditRow_(ss, auditEntry);
      }

      var summary = recomputeProjectSummary_(ss, projectId);
      updateProjectRow_(ss, projectId, summary, user);

      return { success: true, updatedAt: record.updatedAt, summary: jsonSafeForClient_(summary) };
    });
  } catch (err) {
    return friendlyError_('saveProjectRecord', err);
  }
}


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

function recomputeProjectSummary_(ss, projectId) {
  var sh = ss.getSheetByName(projectId);
  var lastRow = sh ? sh.getLastRow() : 1;

  var summary = {
    totalRecords: 0, totalStore: 0, totalPLU: 0, totalBranch: 0,
    normal: 0, needReview: 0, adjusted: 0, finalized: 0,
    reviewProgress: 0, nPlusCalculated: 0, nPlusFinal: 0, nPlusChange: 0,
    // --- additive (N+ workflow) ---
    nationalRecords: 0, titipRecords: 0, unclassifiedRecords: 0,
    finalizationProgress: 0
  };

  if (!sh || lastRow <= 1) {
    summary.derivedStatus = 'DRAFT';
    return summary;
  }

  var headerMap = headerIndexMap_(sh);
  var values = sh.getRange(2, 1, lastRow - 1, sh.getLastColumn()).getValues();

  var stores = {}, plus = {}, branches = {};
  var distCol = headerMap['DistributionType'];
  var sndMatchCol = headerMap['SndMatchStatus'];

  values.forEach(function (r) {
    var recordId = String(r[headerMap['RecordID']] || '');
    if (!recordId) return;

    summary.totalRecords++;

    var branch = String(r[headerMap['Branch']] || '');
    var kdStore = String(r[headerMap['KdStore']] || '');
    var plu = String(r[headerMap['PLU']] || '');
    var status = String(r[headerMap['Status']] || '');
    var nCalc = Number(r[headerMap['NPlusCalculated']]) || 0;
    var nFinal = Number(r[headerMap['NPlusFinal']]) || 0;

    if (branch) branches[branch] = true;
    if (branch || kdStore) stores[branch + '|' + kdStore] = true;
    if (plu) plus[plu] = true;

    if (status === 'NORMAL') summary.normal++;
    else if (status === 'NEED REVIEW') summary.needReview++;
    else if (status === 'ADJUSTED') summary.adjusted++;
    else if (status === 'FINALIZED') summary.finalized++;

    summary.nPlusCalculated += nCalc;
    summary.nPlusFinal += nFinal;

    // --- additive (N+ workflow): National/Titip classification counts ---
    var dist = distCol === undefined ? '' : String(r[distCol] || '');
    if (dist === DISTRIBUTION_NASIONAL) summary.nationalRecords++;
    else if (dist === DISTRIBUTION_TITIP) summary.titipRecords++;
    else summary.unclassifiedRecords++;
  });

  summary.totalStore = Object.keys(stores).length;
  summary.totalPLU = Object.keys(plus).length;
  summary.totalBranch = Object.keys(branches).length;
  summary.nPlusChange = summary.nPlusFinal - summary.nPlusCalculated;

  var resolved = summary.totalRecords - summary.needReview;
  summary.reviewProgress = summary.totalRecords
    ? Math.round((resolved / summary.totalRecords) * 1000) / 10
    : 0;

  summary.derivedStatus = deriveProjectStatus_(summary);

  // --- additive: recompute Project Stage + SND rollup + Finalization Progress ---
  var stageInfo = deriveProjectStage_(ss, projectId, summary);
  summary.projectStage = stageInfo.projectStage;
  summary.consolidationStatus = stageInfo.consolidationStatus;
  summary.sndStatus = stageInfo.sndStatus;
  summary.sndTotalFeedback = stageInfo.sndTotalFeedback;
  summary.sndMatched = stageInfo.sndMatched;
  summary.sndUnmatched = stageInfo.sndUnmatched;
  summary.sndDuplicate = stageInfo.sndDuplicate;
  summary.sndConflict = stageInfo.sndConflict;
  summary.resumeStatus = stageInfo.resumeStatus;
  summary.finalizationProgress = stageInfo.finalizationProgress;

  return summary;
}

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

function computeSndRollup_(ss, projectId) {
  var sh = ss.getSheetByName(SHEET_SND_FEEDBACK);
  var rollup = { total: 0, matched: 0, unmatched: 0, duplicate: 0, conflict: 0, processed: 0 };
  if (!sh) return rollup;

  var lastRow = sh.getLastRow();
  if (lastRow <= 1) return rollup;

  var headerMap = headerIndexMap_(sh);
  var values = sh.getRange(2, 1, lastRow - 1, sh.getLastColumn()).getValues();

  values.forEach(function (r) {
    if (String(r[headerMap['ProjectID']] || '') !== String(projectId)) return;
    rollup.total++;
    var ms = String(r[headerMap['MatchStatus']] || '');
    if (ms === SND_MATCH_MATCHED) rollup.matched++;
    else if (ms === SND_MATCH_UNMATCHED) rollup.unmatched++;
    else if (ms === SND_MATCH_DUPLICATE) rollup.duplicate++;
    else if (ms === SND_MATCH_CONFLICT) rollup.conflict++;
    else if (ms === SND_MATCH_PROCESSED) rollup.processed++;
  });

  return rollup;
}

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
function canFinalizeProject_(ss, projectId) {
  var found = findProjectRow_(ss, projectId);
  if (!found) return { ok: false, reasons: ['Project tidak ditemukan.'], checklist: [] };

  var summary = recomputeProjectSummary_(ss, projectId);
  var sndRollup = computeSndRollup_(ss, projectId);
  var checklist = computeFinalizationChecklist_(summary, found.data, sndRollup);
  var unmet = checklist.filter(function (c) { return !c.met; });

  var reasons = unmet.map(function (c) {
    if (c.key === 'sndUnresolved' && !unmet.some(function (u) { return u.key === 'snd'; })) {
      return 'Masih ada SND feedback yang Unmatched/Duplicate/Conflict (' +
        sndRollup.unmatched + ' unmatched, ' + sndRollup.duplicate + ' duplicate, ' +
        sndRollup.conflict + ' conflict). Selesaikan atau resolve manual sebelum finalize.';
    }
    if (c.key === 'split' && summary.unclassifiedRecords > 0) {
      return 'Masih ada ' + summary.unclassifiedRecords + ' record belum terklasifikasi Nasional/Titip.';
    }
    if (c.key === 'review' && summary.needReview > 0) {
      return 'Masih ada ' + summary.needReview + ' record berstatus NEED REVIEW.';
    }
    return 'Belum dapat final: ' + c.label + ' belum terpenuhi.';
  });

  return { ok: unmet.length === 0, reasons: reasons, checklist: checklist, summary: summary };
}

// Exposed to the client so the Finalization workspace can render the
// checklist live without duplicating gate logic in JS.
function getFinalizationStatus(projectId) {
  try {
    var ss = getDb_();
    var gate = canFinalizeProject_(ss, projectId);
    return { success: true, ok: gate.ok, reasons: gate.reasons, checklist: gate.checklist };
  } catch (err) {
    return friendlyError_('getFinalizationStatus', err);
  }
}


function updateProjectRow_(ss, projectId, patch, user) {
  var found = findProjectRow_(ss, projectId);
  if (!found) return null;

  var sh = found.sheet;
  var current = found.data;

  var merged = Object.assign({}, current, patch);
  merged.lastUpdated = nowIso_();
  merged.lastUpdatedBy = user || current.lastUpdatedBy;

  if (patch.derivedStatus && !patch.status) {
    merged.status = patch.derivedStatus;
  }

  var existingValues = sh.getRange(found.rowNum, 1, 1, sh.getLastColumn()).getValues()[0];
  var rowArray = buildProjectRowForActualHeadersV2_(sh, merged, existingValues);
  sh.getRange(found.rowNum, 1, 1, rowArray.length).setValues([rowArray]);

  return merged;
}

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

function writeAuditRow_(ss, entry) {
  var sh = ensureAuditSchema_(ss);
  var row = [
    nowIso_(),
    entry.projectId || '',
    entry.recordId || '',
    entry.user || 'Dashboard User',
    entry.field || '',
    (entry.oldValue === undefined || entry.oldValue === null) ? '' : entry.oldValue,
    (entry.newValue === undefined || entry.newValue === null) ? '' : entry.newValue,
    (entry.delta === undefined || entry.delta === null) ? '' : entry.delta,
    entry.action || '',
    entry.reason || '',
    entry.formulaVersion || FORMULA_VERSION,
    entry.ruleVersion || RULE_VERSION,
    entry.previousStatus || '',
    entry.newStatus || ''
  ];
  sh.getRange(sh.getLastRow() + 1, 1, 1, AUDIT_HEADERS.length).setValues([row]);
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
    seen[key] = true;

    if (r.targetOgm !== '' && r.targetOgm !== null && r.targetOgm !== undefined && Number.isFinite(Number(r.targetOgm))) {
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

    // Primary source: normalized TARGET saved in Calculation Source Snapshot.
    try {
      var source = loadCalculationSourceSnapshotV17_(ss, projectId);
      var byPlu = targetOgmSummaryFromTargetRowsV24_(source.targetRows2D || []);
      return jsonSafeForClient_({
        success: true,
        source: 'TARGET_SOURCE_SNAPSHOT',
        sourceLabel: 'File TARGET (Calculation Source Snapshot)',
        byPlu: byPlu
      });
    } catch (snapshotErr) {
      // Historical projects created before the snapshot feature can still use
      // TARGET OGM persisted per Branch x PLU in RECORDS.
      var fallback = targetOgmSummaryFromPersistedRecordsV24_(ss, projectId);
      var hasAny = Object.keys(fallback).some(function (plu) {
        return fallback[plu] && fallback[plu].targetOgm !== null &&
          fallback[plu].targetOgm !== undefined &&
          Number.isFinite(Number(fallback[plu].targetOgm));
      });

      return jsonSafeForClient_({
        success: true,
        source: hasAny ? 'PERSISTED_RECORDS_FALLBACK' : 'UNAVAILABLE',
        sourceLabel: hasAny ? 'Historical record fallback' : 'Target OGM belum tersedia',
        byPlu: fallback,
        warning: hasAny
          ? 'Calculation Source Snapshot belum tersedia; Target OGM dibaca dari historical record.'
          : 'Target OGM tidak ditemukan pada snapshot maupun historical record.'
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

function writeConsolidationOutputsV2_(ss, projectId) {
  var data = getProjectRecordsV2_(ss, projectId), rows = data.rows || [];
  var allSummary = buildAllSummaryFromPersistedRecordsV2_(rows);
  var all = rows.map(function(r){ return {
    PLU:r.plu, Deskripsi:r.product, 'Range Sales':r.rangeSales, Jenis:r.jenis, Type:r.type,
    SPD:r.spd, HK:r.hk, 'Tanggal Buka':r.tanggalBuka, 'Kd Branch':r.branch, 'Kd Store':r.kdStore,
    'Nama Store':r.namaStore, ASQ:r.asq, 'CONT % ASQ':r.contAsqPct, 'Target Qty':r.targetQtyToko,
    'Target OGM':r.targetOgm, C2:r.c2, 'N+ By Contrib':r.nPlusContrib, 'Matrix N+':r.matrixNPlus,
    'N+ Calculated':r.nPlusCalculated, 'N+ Adjusted':r.nPlusAdjusted, 'N+ Final':r.nPlusFinal,
    Distribution:r.distributionType, Status:r.status, Anomaly:r.anomaly, Rule:r.ruleMatched,
    'Rule Explanation':r.ruleExplanation
  }; });
  var nas = all.filter(function(r){ return normV2_(r.Distribution)===DISTRIBUTION_NASIONAL; });
  var titip = all.filter(function(r){ return normV2_(r.Distribution)===DISTRIBUTION_TITIP; });
  function write(name, dataRows) {
    var sh=findSheetV2_(ss,name)||ss.insertSheet(name);
    var headers=dataRows.length?Object.keys(dataRows[0]):[];
    var values=[headers].concat(dataRows.map(function(o){return headers.map(function(h){return o[h]===undefined?'':o[h];});}));
    if(sh.getMaxRows()<Math.max(1,values.length))sh.insertRowsAfter(sh.getMaxRows(),Math.max(1,values.length)-sh.getMaxRows());
    if(sh.getMaxColumns()<Math.max(1,headers.length))sh.insertColumnsAfter(sh.getMaxColumns(),Math.max(1,headers.length)-sh.getMaxColumns());
    sh.clearContents();
    if(values.length&&headers.length)sh.getRange(1,1,values.length,headers.length).setValues(values);
    sh.setFrozenRows(1);
    return sh.getName();
  }
  var names = {
    all: write(projectOutputSheetNameV2_('ALL', projectId), all),
    nas: write(projectOutputSheetNameV2_('NAS', projectId), nas),
    titip: write(projectOutputSheetNameV2_('TITIP', projectId), titip),
    summary: write(projectOutputSheetNameV2_('ALL_SUM', projectId), allSummary)
  };
  return {success:true,allCount:all.length,nationalCount:nas.length,titipCount:titip.length,summaryCount:allSummary.length,sheets:names};
}

function assertWorkflowV2_(ss, projectId, action) {
  var found=findProjectRow_(ss,projectId);
  if(!found) return {ok:false,message:'Project tidak ditemukan.'};
  var row=found.data||{};
  var summary=recomputeProjectSummary_(ss,projectId);
  var actionUpper=String(action||'').toUpperCase();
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

function uploadSndFeedback(projectId, feedbackRows, userName) {
  try {
    if (!projectId) return { success: false, message: 'Project ID wajib diisi.' };
    if (!Array.isArray(feedbackRows) || !feedbackRows.length) {
      return { success: false, message: 'File feedback SND kosong atau tidak terbaca.' };
    }

    return withLock_(function () {
      var ss = getDb_();
      var user = getCurrentUser_(userName);
      var sh = ensureSndFeedbackSchema_(ss);
      var now = nowIso_();

      var rows = feedbackRows.map(function (row, i) {
        var action = String(row.sndAction || '').trim();
        if (action !== SND_ACTION_SETTING && action !== SND_ACTION_ALOKASI_WH) action = '';
        return [
          projectId,
          projectId + '_SND_' + now.replace(/[^0-9]/g, '') + '_' + i,
          now,
          String(row.branch || '').trim(),
          String(row.store || '').trim(),
          String(row.plu || '').trim(),
          action,
          row.rawValue === undefined ? '' : row.rawValue,
          SND_MATCH_PENDING,
          '', '', ''
        ];
      });

      sh.getRange(sh.getLastRow() + 1, 1, rows.length, SND_FEEDBACK_HEADERS.length).setValues(rows);

      writeAuditRow_(ss, {
        projectId: projectId, recordId: '', user: user, field: 'SND_FEEDBACK',
        oldValue: '', newValue: rows.length + ' rows uploaded',
        action: 'SND_UPLOAD', reason: 'SND feedback file uploaded (' + rows.length + ' baris).'
      });

      var updated = updateProjectRow_(ss, projectId, { sndStatus: 'WAITING' }, user);
      return { success: true, count: rows.length, project: jsonSafeForClient_(updated) };
    });
  } catch (err) {
    return friendlyError_('uploadSndFeedback', err);
  }
}

// MATCH DATA: Branch + Store + PLU against the project's record sheet.
// Never auto-overwrites on unmatched/duplicate/conflict.
function matchSndFeedback(projectId, userName) {
  try {
    if (!projectId) return { success: false, message: 'Project ID wajib diisi.' };

    return withLock_(function () {
      var ss = getDb_();
      var user = getCurrentUser_(userName);
      var recordSh = ensureRecordSchema_(ss, projectId);
      var feedbackSh = ensureSndFeedbackSchema_(ss);

      // Build Branch|Store|PLU -> RecordID index from the project sheet.
      var recHeaderMap = headerIndexMap_(recordSh);
      var recLastRow = recordSh.getLastRow();
      var recordIndex = {};
      if (recLastRow > 1) {
        var recValues = recordSh.getRange(2, 1, recLastRow - 1, recordSh.getLastColumn()).getValues();
        recValues.forEach(function (r) {
          var key = String(r[recHeaderMap['Branch']] || '').trim() + '|' +
            String(r[recHeaderMap['KdStore']] || '').trim() + '|' +
            String(r[recHeaderMap['PLU']] || '').trim();
          recordIndex[key] = String(r[recHeaderMap['RecordID']] || '');
        });
      }

      var fbHeaderMap = headerIndexMap_(feedbackSh);
      var fbLastRow = feedbackSh.getLastRow();
      if (fbLastRow <= 1) {
        return { success: false, message: 'Belum ada feedback SND yang diupload.' };
      }

      var fbValues = feedbackSh.getRange(2, 1, fbLastRow - 1, feedbackSh.getLastColumn()).getValues();
      var seenKeyCount = {};

      // First pass: count occurrences per key (for this project) to flag duplicates.
      fbValues.forEach(function (r) {
        if (String(r[fbHeaderMap['ProjectID']] || '') !== String(projectId)) return;
        var key = String(r[fbHeaderMap['Branch']] || '').trim() + '|' +
          String(r[fbHeaderMap['Store']] || '').trim() + '|' +
          String(r[fbHeaderMap['PLU']] || '').trim();
        seenKeyCount[key] = (seenKeyCount[key] || 0) + 1;
      });

      var matched = 0, unmatched = 0, duplicate = 0, conflict = 0;
      var matchStatusCol = fbHeaderMap['MatchStatus'] + 1;
      var recordIdCol = fbHeaderMap['RecordID'] + 1;
      var updates = [];

      fbValues.forEach(function (r, i) {
        if (String(r[fbHeaderMap['ProjectID']] || '') !== String(projectId)) {
          updates.push(null);
          return;
        }
        var key = String(r[fbHeaderMap['Branch']] || '').trim() + '|' +
          String(r[fbHeaderMap['Store']] || '').trim() + '|' +
          String(r[fbHeaderMap['PLU']] || '').trim();
        var action = String(r[fbHeaderMap['SndAction']] || '').trim();
        var recordId = recordIndex[key];

        var status;
        if (!recordId) {
          status = SND_MATCH_UNMATCHED; unmatched++;
        } else if (seenKeyCount[key] > 1) {
          status = SND_MATCH_DUPLICATE; duplicate++;
        } else if (action !== SND_ACTION_SETTING && action !== SND_ACTION_ALOKASI_WH) {
          status = SND_MATCH_CONFLICT; conflict++;
        } else {
          status = SND_MATCH_MATCHED; matched++;
        }

        updates.push({ row: i + 2, status: status, recordId: recordId || '' });
      });

      updates.forEach(function (u) {
        if (!u) return;
        feedbackSh.getRange(u.row, matchStatusCol).setValue(u.status);
        feedbackSh.getRange(u.row, recordIdCol).setValue(u.recordId);
      });

      writeAuditRow_(ss, {
        projectId: projectId, recordId: '', user: user, field: 'SND_FEEDBACK',
        oldValue: '', newValue: 'matched=' + matched + ' unmatched=' + unmatched + ' duplicate=' + duplicate + ' conflict=' + conflict,
        action: 'SND_MATCH', reason: 'SND feedback matching dijalankan.'
      });

      var summary = recomputeProjectSummary_(ss, projectId);
      var updated = updateProjectRow_(ss, projectId, summary, user);

      return {
        success: true,
        matched: matched, unmatched: unmatched, duplicate: duplicate, conflict: conflict,
        project: jsonSafeForClient_(updated)
      };
    });
  } catch (err) {
    return friendlyError_('matchSndFeedback', err);
  }
}

// PROCESS ACTION: applies only MATCHED feedback rows to NPlusAfterSND.
// RULE (fixed, not recalculated):
//   Setting N+  -> NPlusAfterSND = NPlusAfterReview (falls back to NPlusCalculated)
//   Alokasi WH  -> NPlusAfterSND = 0
function applySndFeedbackActions(projectId, userName) {
  try {
    if (!projectId) return { success: false, message: 'Project ID wajib diisi.' };

    return withLock_(function () {
      var ss = getDb_();
      var user = getCurrentUser_(userName);
      var recordSh = ensureRecordSchema_(ss, projectId);
      var feedbackSh = ensureSndFeedbackSchema_(ss);

      var fbHeaderMap = headerIndexMap_(feedbackSh);
      var fbLastRow = feedbackSh.getLastRow();
      if (fbLastRow <= 1) return { success: false, message: 'Belum ada feedback SND untuk diproses.' };

      var fbValues = feedbackSh.getRange(2, 1, fbLastRow - 1, feedbackSh.getLastColumn()).getValues();
      var matchedRows = [];
      fbValues.forEach(function (r, i) {
        if (String(r[fbHeaderMap['ProjectID']] || '') !== String(projectId)) return;
        if (String(r[fbHeaderMap['MatchStatus']] || '') !== SND_MATCH_MATCHED) return;
        matchedRows.push({
          rowNum: i + 2,
          recordId: String(r[fbHeaderMap['RecordID']] || ''),
          action: String(r[fbHeaderMap['SndAction']] || '')
        });
      });

      if (!matchedRows.length) {
        return { success: false, message: 'Tidak ada feedback berstatus MATCHED untuk diproses. Jalankan Match terlebih dahulu.' };
      }

      var recHeaderMap = headerIndexMap_(recordSh);
      var recLastRow = recordSh.getLastRow();
      var recValues = recordSh.getRange(2, 1, recLastRow - 1, recordSh.getLastColumn()).getValues();
      var recordRowById = {};
      recValues.forEach(function (r, i) {
        recordRowById[String(r[recHeaderMap['RecordID']] || '')] = { rowNum: i + 2, values: r };
      });

      var now = nowIso_();
      var processed = 0;

      matchedRows.forEach(function (mr) {
        var entry = recordRowById[mr.recordId];
        if (!entry) return;

        var afterReview = Number(entry.values[recHeaderMap['NPlusAfterReview']]) || 0;
        var calculated = Number(entry.values[recHeaderMap['NPlusCalculated']]) || 0;
        var baseline = entry.values[recHeaderMap['NPlusAfterReview']] !== '' && entry.values[recHeaderMap['NPlusAfterReview']] !== undefined
          ? afterReview : calculated;

        var newValue = mr.action === SND_ACTION_ALOKASI_WH ? 0 : baseline;
        var oldValue = entry.values[recHeaderMap['NPlusAfterSND']];
        oldValue = (oldValue === '' || oldValue === undefined) ? '' : oldValue;

        recordSh.getRange(entry.rowNum, recHeaderMap['NPlusAfterSND'] + 1).setValue(newValue);
        recordSh.getRange(entry.rowNum, recHeaderMap['SndAction'] + 1).setValue(mr.action);
        recordSh.getRange(entry.rowNum, recHeaderMap['SndMatchStatus'] + 1).setValue(SND_MATCH_PROCESSED);
        recordSh.getRange(entry.rowNum, recHeaderMap['UpdatedAt'] + 1).setValue(now);
        recordSh.getRange(entry.rowNum, recHeaderMap['UpdatedBy'] + 1).setValue(user);

        writeAuditRow_(ss, {
          projectId: projectId, recordId: mr.recordId, user: user, field: 'NPlusAfterSND',
          oldValue: oldValue, newValue: newValue, delta: (Number(newValue) || 0) - (Number(oldValue) || 0),
          action: 'SND_ADJUSTMENT',
          reason: mr.action === SND_ACTION_ALOKASI_WH ? 'Alokasi WH — N+ diset 0.' : 'Setting N+ — mempertahankan hasil review.'
        });

        feedbackSh.getRange(mr.rowNum, fbHeaderMap['MatchStatus'] + 1).setValue(SND_MATCH_PROCESSED);
        feedbackSh.getRange(mr.rowNum, fbHeaderMap['ProcessedAt'] + 1).setValue(now);
        feedbackSh.getRange(mr.rowNum, fbHeaderMap['ProcessedBy'] + 1).setValue(user);
        processed++;
      });

      var summary = recomputeProjectSummary_(ss, projectId);
      var updated = updateProjectRow_(ss, projectId, Object.assign({}, summary, { sndStatus: 'PROCESSED' }), user);

      return { success: true, processed: processed, project: jsonSafeForClient_(updated) };
    });
  } catch (err) {
    return friendlyError_('applySndFeedbackActions', err);
  }
}

// Explicit escape hatch for projects that genuinely don't need SND (per
// spec P.6: "ATAU project memang dinyatakan tidak membutuhkan SND"). This
// is a user decision, recorded and audited — never inferred silently.
function markSndNotRequired(projectId, reason, userName) {
  try {
    if (!projectId) return { success: false, message: 'Project ID wajib diisi.' };

    return withLock_(function () {
      var ss = getDb_();
      var user = getCurrentUser_(userName);

      writeAuditRow_(ss, {
        projectId: projectId, recordId: '', user: user, field: 'SndStatus',
        oldValue: '', newValue: 'NOT_REQUIRED', action: 'SND_NOT_REQUIRED',
        reason: reason || 'Project ditandai tidak membutuhkan SND feedback.'
      });

      var summary = recomputeProjectSummary_(ss, projectId);
      var updated = updateProjectRow_(ss, projectId, Object.assign({}, summary, { sndStatus: 'NOT_REQUIRED' }), user);
      return { success: true, project: jsonSafeForClient_(updated) };
    });
  } catch (err) {
    return friendlyError_('markSndNotRequired', err);
  }
}

function getSndFeedbackSummary(projectId) {
  try {
    var ss = getDb_();
    var sh = ensureSndFeedbackSchema_(ss);
    var lastRow = sh.getLastRow();
    if (lastRow <= 1) return { success: true, rows: [], rollup: computeSndRollup_(ss, projectId) };

    var headerMap = headerIndexMap_(sh);
    var values = sh.getRange(2, 1, lastRow - 1, sh.getLastColumn()).getValues();
    var rows = values
      .filter(function (r) { return String(r[headerMap['ProjectID']] || '') === String(projectId); })
      .map(function (r) {
        var obj = {};
        SND_FEEDBACK_HEADERS.forEach(function (h, i) {
          var key = SND_FEEDBACK_FIELD_KEYS[i];
          obj[key] = r[headerMap[h]];
        });
        return obj;
      });

    return { success: true, rows: jsonSafeForClient_(rows), rollup: computeSndRollup_(ss, projectId) };
  } catch (err) {
    return friendlyError_('getSndFeedbackSummary', err);
  }
}


// =========================================================
// Q. RESUME BRANCH — per-branch recap checkpoint before Finalization
// =========================================================

function getResumeBranchSummary(projectId) {
  try {
    var ss = getDb_();
    var sh = ensureRecordSchema_(ss, projectId);
    var lastRow = sh.getLastRow();
    if (lastRow <= 1) return { success: true, branches: [] };

    var headerMap = headerIndexMap_(sh);
    var values = sh.getRange(2, 1, lastRow - 1, sh.getLastColumn()).getValues();

    var byBranch = {};
    values.forEach(function (r) {
      var branch = String(r[headerMap['Branch']] || '').trim();
      if (!branch) return;
      if (!byBranch[branch]) {
        byBranch[branch] = {
          branch: branch, storeSet: {}, pluCount: 0,
          nPlusCalculated: 0, nPlusAfterReview: 0, nPlusAfterSND: 0, nPlusFinal: 0
        };
      }
      var b = byBranch[branch];
      b.storeSet[String(r[headerMap['KdStore']] || '')] = true;
      b.pluCount++;

      var calc = Number(r[headerMap['NPlusCalculated']]) || 0;
      var afterReviewRaw = r[headerMap['NPlusAfterReview']];
      var afterSndRaw = r[headerMap['NPlusAfterSND']];
      var afterReview = (afterReviewRaw === '' || afterReviewRaw === undefined) ? calc : Number(afterReviewRaw) || 0;
      var afterSnd = (afterSndRaw === '' || afterSndRaw === undefined) ? afterReview : Number(afterSndRaw) || 0;
      var finalVal = Number(r[headerMap['NPlusFinal']]) || afterSnd;

      b.nPlusCalculated += calc;
      b.nPlusAfterReview += afterReview;
      b.nPlusAfterSND += afterSnd;
      b.nPlusFinal += finalVal;
    });

    var branches = Object.keys(byBranch).sort().map(function (key) {
      var b = byBranch[key];
      return {
        branch: b.branch,
        totalStore: Object.keys(b.storeSet).length,
        totalPLU: b.pluCount,
        nPlusCalculated: b.nPlusCalculated,
        nPlusAfterReview: b.nPlusAfterReview,
        nPlusAfterSND: b.nPlusAfterSND,
        nPlusFinal: b.nPlusFinal,
        adjustmentImpact: b.nPlusAfterSND - b.nPlusCalculated
      };
    });

    return { success: true, branches: jsonSafeForClient_(branches) };
  } catch (err) {
    return friendlyError_('getResumeBranchSummary', err);
  }
}

// User-confirmed checkpoint: "I reviewed the Resume Branch recap, results
// are consistent." Recorded explicitly, not inferred.
function markResumeReviewed(projectId, userName) {
  try {
    if (!projectId) return { success: false, message: 'Project ID wajib diisi.' };

    return withLock_(function () {
      var ss = getDb_();
      var user = getCurrentUser_(userName);

      writeAuditRow_(ss, {
        projectId: projectId, recordId: '', user: user, field: 'ResumeStatus',
        oldValue: '', newValue: 'READY', action: 'RESUME', reason: 'Resume Branch checkpoint dikonfirmasi.'
      });

      var summary = recomputeProjectSummary_(ss, projectId);
      var updated = updateProjectRow_(ss, projectId, Object.assign({}, summary, { resumeStatus: 'READY' }), user);
      return { success: true, project: jsonSafeForClient_(updated) };
    });
  } catch (err) {
    return friendlyError_('markResumeReviewed', err);
  }
}


// =========================================================
// P/R. FINALIZATION — backend-enforced gate (see canFinalizeProject_)
// =========================================================

function finalizeProject(projectId, updatedRecords, userName) {
  try {
    if (!projectId) return { success: false, message: 'Project ID wajib diisi.' };

    return withLock_(function () {
      var ss = getDb_();
      var user = getCurrentUser_(userName);

      // HARD GATE — re-checked here regardless of what the frontend already
      // validated. This is what makes the workflow enforced by the system.
      var gate = canFinalizeProject_(ss, projectId);
      if (!gate.ok) {
        return {
          success: false,
          message: 'Belum dapat final:\n' + gate.reasons.join('\n'),
          reasons: gate.reasons,
          checklist: gate.checklist
        };
      }

      var sh = ensureRecordSchema_(ss, projectId);
      var lastRow = sh.getLastRow();
      if (lastRow > 1) {
        var headerMap = headerIndexMap_(sh);
        var values = sh.getRange(2, 1, lastRow - 1, sh.getLastColumn()).getValues();
        var now = nowIso_();

        values.forEach(function (r, i) {
          var recordId = String(r[headerMap['RecordID']] || '');
          if (!recordId) return;

          var calc = Number(r[headerMap['NPlusCalculated']]) || 0;
          var afterReviewRaw = r[headerMap['NPlusAfterReview']];
          var afterSndRaw = r[headerMap['NPlusAfterSND']];
          var afterReview = (afterReviewRaw === '' || afterReviewRaw === undefined) ? calc : Number(afterReviewRaw) || 0;
          var lockedValue = (afterSndRaw === '' || afterSndRaw === undefined) ? afterReview : Number(afterSndRaw) || 0;

          var previousStatus = String(r[headerMap['Status']] || '');
          var oldFinal = r[headerMap['NPlusFinal']];

          var rowNum = i + 2;
          sh.getRange(rowNum, headerMap['NPlusFinal'] + 1).setValue(lockedValue);
          sh.getRange(rowNum, headerMap['Status'] + 1).setValue('FINALIZED');
          sh.getRange(rowNum, headerMap['UpdatedAt'] + 1).setValue(now);
          sh.getRange(rowNum, headerMap['UpdatedBy'] + 1).setValue(user);

          writeAuditRow_(ss, {
            projectId: projectId, recordId: recordId, user: user, field: 'NPlusFinal',
            oldValue: (oldFinal === '' || oldFinal === undefined) ? '' : oldFinal, newValue: lockedValue,
            delta: lockedValue - ((Number(oldFinal) || 0)),
            action: 'FINALIZE', reason: 'Finalization: N+ Final locked from N+ After SND / After Review / Calculated.',
            previousStatus: previousStatus, newStatus: 'FINALIZED'
          });
        });
      }

      var summary = recomputeProjectSummary_(ss, projectId);
      var updated = updateProjectRow_(ss, projectId, Object.assign({}, summary, { finalStatus: 'LOCKED' }), user);

      return { success: true, project: jsonSafeForClient_(updated) };
    });
  } catch (err) {
    return friendlyError_('finalizeProject', err);
  }
}


// =========================================================
// S. OUTPUT — "Generate Final Output" is only reachable once FINALIZED.
// =========================================================

function exportProject(projectId, userName) {
  try {
    return withLock_(function () {
      var ss = getDb_();
      var user = getCurrentUser_(userName);

      var found = findProjectRow_(ss, projectId);
      if (!found) return { success: false, message: 'Project tidak ditemukan.' };
      if (found.data.finalStatus !== 'LOCKED') {
        return {
          success: false,
          message: 'Generate Final Output hanya tersedia setelah project di-Finalize.'
        };
      }

      writeAuditRow_(ss, {
        projectId: projectId, recordId: '', user: user, field: 'PROJECT',
        oldValue: '', newValue: 'EXPORTED', delta: '',
        action: 'EXPORT', reason: 'Final output generated by ' + user + '.'
      });

      var updated = updateProjectRow_(ss, projectId, { status: 'EXPORTED', finalStatus: 'EXPORTED' }, user);
      return { success: true, project: jsonSafeForClient_(updated) };
    });
  } catch (err) {
    return friendlyError_('exportProject', err);
  }
}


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

var FORMULA_VERSION_V2 = 'BASELINE_V1';
var RULE_VERSION_V2 = 'RULESET_V1';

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

function normV2_(v) {
  return String(v == null ? '' : v).trim().toUpperCase().replace(/\s+/g, ' ');
}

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
function activeRuleV3_(value) {
  var s = normV2_(value);
  if (value === false || s === 'FALSE' || s === 'NO' || s === 'N' || s === '0' || s === 'INACTIVE' || s === 'NONAKTIF') return false;
  // Blank is treated as active for migration safety; explicit FALSE disables a row.
  return true;
}

function headerIndexV3_(row) {
  var h = (row || []).map(normV2_);
  var out = {};
  h.forEach(function (x, i) { if (x) out[x] = i; });
  return out;
}

function cellV3_(row, idx, names) {
  for (var i = 0; i < names.length; i++) {
    var p = idx[normV2_(names[i])];
    if (p !== undefined) return row[p];
  }
  return '';
}

function parseCategoryCodeV3_(value) {
  var m = String(value == null ? '' : value).trim().match(/^(\d+)/);
  return m ? m[1] : '';
}

function normalizeAreaV3_(value) {
  var s = normV2_(value);
  if (s === 'NAS' || s === 'NASIONAL') return 'NASIONAL';
  if (s === 'TITIP') return 'TITIP';
  return s;
}

function parsePeriodeNPlusV3_(rows) {
  if (!rows || !rows.length) return {};
  var idx = headerIndexV3_(rows[0]);
  var lookup = {};
  var conflicts = [];

  rows.slice(1).forEach(function (row, offset) {
    if (!row || !activeRuleV3_(cellV3_(row, idx, ['ACTIVE']))) return;
    var ruleId = String(cellV3_(row, idx, ['RULE_ID']) || '').trim();
    var promo = normV2_(cellV3_(row, idx, ['JENIS_PROMO','JENIS PROMO']));
    var area = normalizeAreaV3_(cellV3_(row, idx, ['AREA_TOKO','AREA TOKO']));
    var range = normV2_(cellV3_(row, idx, ['RANGE_SALES','RANGE SALES']) || 'ALL') || 'ALL';
    var startOffset = Number(cellV3_(row, idx, ['START_OFFSET','START OFFSET']));
    var endOffset = Number(cellV3_(row, idx, ['END_OFFSET','END OFFSET']));
    var minDaysRaw = cellV3_(row, idx, ['PROMO_MIN_DAYS','PROMO MIN DAYS']);
    var maxDaysRaw = cellV3_(row, idx, ['PROMO_MAX_DAYS','PROMO MAX DAYS']);
    var minDays = String(minDaysRaw).trim() === '' ? null : Number(minDaysRaw);
    var maxDays = String(maxDaysRaw).trim() === '' ? null : Number(maxDaysRaw);
    var version = String(cellV3_(row, idx, ['RULE_VERSION','RULE VERSION']) || '').trim();

    if (!promo || !area || !Number.isFinite(startOffset) || !Number.isFinite(endOffset)) return;
    if (!lookup[promo]) lookup[promo] = {
      _meta: { promoType: promo, promoMinDays: null, promoMaxDays: null, promoRaw: '' },
      _rules: {}, _conflicts: []
    };

    if (minDays !== null && Number.isFinite(minDays)) lookup[promo]._meta.promoMinDays = minDays;
    if (maxDays !== null && Number.isFinite(maxDays)) lookup[promo]._meta.promoMaxDays = maxDays;
    if (lookup[promo]._meta.promoMinDays !== null && lookup[promo]._meta.promoMaxDays !== null) {
      lookup[promo]._meta.promoRaw = lookup[promo]._meta.promoMinDays === lookup[promo]._meta.promoMaxDays ?
        lookup[promo]._meta.promoMinDays + ' HARI' :
        lookup[promo]._meta.promoMinDays + ' SAMPAI DENGAN ' + lookup[promo]._meta.promoMaxDays + ' HARI';
    }

    var key = area + '||' + range;
    var rule = {
      ruleId: ruleId || ('PERIOD_ROW_' + (offset + 2)),
      promo: promo, area: area, rangeSales: range,
      startOffsetDays: startOffset, endOffsetDays: endOffset,
      promoMinDays: minDays, promoMaxDays: maxDays,
      ruleVersion: version, parsed: true,
      raw: 'START_OFFSET=' + startOffset + '; END_OFFSET=' + endOffset
    };
    var existing = lookup[promo]._rules[key];
    if (existing && (existing.startOffsetDays !== startOffset || existing.endOffsetDays !== endOffset)) {
      var conflict = { promo: promo, key: key, firstRuleId: existing.ruleId, secondRuleId: rule.ruleId };
      lookup[promo]._conflicts.push(conflict); conflicts.push(conflict);
    } else if (!existing) {
      lookup[promo]._rules[key] = rule;
    }
  });
  lookup._conflicts = conflicts;
  return lookup;
}

function resolveWindowV3_(periodeLookup, promo, rangeSales, dist, promoStart) {
  var p = periodeLookup && periodeLookup[normV2_(promo)];
  if (!p || !promoStart) return null;
  var area = normalizeAreaV3_(dist);
  if (area !== 'NASIONAL' && area !== 'TITIP') return null;
  var range = normV2_(rangeSales) || 'ALL';
  var rule = p._rules[area + '||' + range] || p._rules[area + '||ALL'];
  if (!rule || !rule.parsed) return null;
  var start = new Date(promoStart), end = new Date(promoStart);
  start.setDate(start.getDate() + Number(rule.startOffsetDays || 0));
  end.setDate(end.getDate() + Number(rule.endOffsetDays || 0));
  return {
    startDate: start, endDate: end,
    raw: rule.raw,
    startOffsetDays: rule.startOffsetDays,
    endOffsetDays: rule.endOffsetDays,
    ruleKey: rule.ruleId,
    ruleVersion: rule.ruleVersion || ''
  };
}

function parseRuleCategoryPromoV3_(rows) {
  var result = { rules: [], conflicts: [] };
  if (!rows || !rows.length) return result;
  var idx = headerIndexV3_(rows[0]);
  var seen = {};
  rows.slice(1).forEach(function (row, offset) {
    if (!row || !activeRuleV3_(cellV3_(row, idx, ['ACTIVE']))) return;
    var ruleId = String(cellV3_(row, idx, ['RULE_ID']) || '').trim() || ('CATEGORY_ROW_' + (offset + 2));
    var buyer = String(cellV3_(row, idx, ['BUYER']) || 'ALL').trim() || 'ALL';
    var kodeKategori = String(cellV3_(row, idx, ['KODE_KATEGORI','KODE KATEGORI']) || '').trim();
    var kategori = String(cellV3_(row, idx, ['KATEGORI']) || 'ALL').trim() || 'ALL';
    var divisi = String(cellV3_(row, idx, ['DIVISI']) || 'ALL').trim() || 'ALL';
    var promo = normV2_(cellV3_(row, idx, ['JENIS_PROMO','JENIS PROMO']) || 'ALL') || 'ALL';
    var type = normV2_(cellV3_(row, idx, ['RULE_TYPE','RULE TYPE']));
    var multiplierRaw = cellV3_(row, idx, ['C2_MULTIPLIER','C2 MULTIPLIER']);
    var multiplier = String(multiplierRaw).trim() === '' ? null : Number(multiplierRaw);
    var ruleText = String(cellV3_(row, idx, ['RULE_TEXT','RULE TEXT']) || '').trim();
    var ruleVersion = String(cellV3_(row, idx, ['RULE_VERSION','RULE VERSION']) || '').trim();
    var note = String(cellV3_(row, idx, ['CATATAN','NOTE']) || '').trim();

    var cfg;
    if (type === 'UPPER_C2' || type === 'UPPER C2' || type === 'MULTIPLIER') {
      if (!Number.isFinite(multiplier) && ruleText) {
        var parsed = parseMultiplierRule_(ruleText);
        multiplier = parsed && parsed.type === 'MULTIPLIER' ? parsed.multiplier : null;
      }
      cfg = Number.isFinite(multiplier) ? { type:'MULTIPLIER', multiplier:multiplier, raw:ruleText || (multiplier + ' KALI DARI C2') } : { type:'UNKNOWN', raw:ruleText || type };
    } else if (type === 'NO_NPLUS_SETTING' || type === 'NO NPLUS SETTING' || type === 'TIDAK_DISETTING_NPLUS' || normV2_(ruleText).indexOf('TIDAK DISETTING N+') >= 0) {
      cfg = { type:'NOT_SET', raw:ruleText || 'TIDAK DISETTING N+' };
    } else {
      var fallback = parseMultiplierRule_(ruleText || type);
      cfg = fallback && fallback.type !== 'EMPTY' ? fallback : { type:'UNKNOWN', raw:ruleText || type };
    }

    var rule = {
      ruleId:ruleId, sourceRow:offset + 2, buyer:buyer, kodeKategori:kodeKategori,
      kategori:kategori, divisi:divisi, byJenisPromo:{}, ruleVersion:ruleVersion, note:note
    };
    rule.byJenisPromo[promo] = cfg;
    result.rules.push(rule);

    var key = [normV2_(buyer || 'ALL'), normV2_(kodeKategori || kategori || 'ALL'), normV2_(divisi || 'ALL'), promo].join('||');
    var sig = ruleConfigSignatureV2_(cfg);
    if (!seen[key]) seen[key] = { sig:sig, ruleId:ruleId, cfg:cfg };
    else if (seen[key].sig !== sig) result.conflicts.push({ key:key, promo:promo, buyer:buyer, kategori:kategori, kodeKategori:kodeKategori, divisi:divisi, firstRuleId:seen[key].ruleId, secondRuleId:ruleId, firstRule:seen[key].cfg, secondRule:cfg });
  });
  return result;
}

function parseRuleTagV3_(rows) {
  var tags = [], conflicts = [], seen = {};
  if (!rows || !rows.length) return { tags:tags, conflicts:conflicts };
  var idx = headerIndexV3_(rows[0]);
  rows.slice(1).forEach(function (row, offset) {
    if (!row || !activeRuleV3_(cellV3_(row, idx, ['ACTIVE']))) return;
    var ruleId = String(cellV3_(row, idx, ['RULE_ID']) || '').trim() || ('TAG_ROW_' + (offset + 2));
    var tag = normV2_(cellV3_(row, idx, ['TAG']));
    var type = normV2_(cellV3_(row, idx, ['RULE_TYPE','RULE TYPE']));
    var action = normV2_(cellV3_(row, idx, ['ACTION']));
    if (!tag) return;
    var isNoSetting = type === 'TAG_EXCLUSION' || type === 'NO_NPLUS_SETTING' || action.indexOf('TIDAK') >= 0 || action.indexOf('NO_NPLUS') >= 0;
    var sig = type + '|' + action;
    if (seen[tag] && seen[tag].sig !== sig) conflicts.push({ key:'TAG||'+tag, tag:tag, firstRuleId:seen[tag].ruleId, secondRuleId:ruleId });
    else if (!seen[tag]) seen[tag] = { sig:sig, ruleId:ruleId };
    if (isNoSetting) tags.push(tag);
  });
  return { tags:Array.from(new Set(tags)), conflicts:conflicts };
}

function parseRulePromoParameterV3_(rows) {
  var map = {}, conflicts = [];
  if (!rows || !rows.length) return { map:map, conflicts:conflicts };
  var idx = headerIndexV3_(rows[0]);
  rows.slice(1).forEach(function (row, offset) {
    if (!row || !activeRuleV3_(cellV3_(row, idx, ['ACTIVE']))) return;
    var ruleId = String(cellV3_(row, idx, ['RULE_ID']) || '').trim() || ('PROMO_PARAM_ROW_' + (offset + 2));
    var promo = normV2_(cellV3_(row, idx, ['JENIS_PROMO','JENIS PROMO']));
    if (!promo) return;
    var lowerRaw = cellV3_(row, idx, ['LOWER_LIMIT','LOWER LIMIT']);
    var lower = String(lowerRaw).trim() === '' ? null : Number(lowerRaw);
    var item = {
      ruleId:ruleId,
      lowerBound:Number.isFinite(lower) ? lower : null,
      parameter1:String(cellV3_(row, idx, ['PARAMETER_1','PARAMETER 1']) || '').trim(),
      parameter2:String(cellV3_(row, idx, ['PARAMETER_2','PARAMETER 2']) || '').trim(),
      ruleVersion:String(cellV3_(row, idx, ['RULE_VERSION','RULE VERSION']) || '').trim()
    };
    var sig = [item.lowerBound, normV2_(item.parameter1), normV2_(item.parameter2)].join('|');
    if (map[promo]) {
      var prevSig = [map[promo].lowerBound, normV2_(map[promo].parameter1), normV2_(map[promo].parameter2)].join('|');
      if (prevSig !== sig) conflicts.push({ key:'PROMO_PARAMETER||'+promo, promo:promo, firstRuleId:map[promo].ruleId, secondRuleId:ruleId });
    } else map[promo] = item;
  });
  return { map:map, conflicts:conflicts };
}

function parseRuleBuyerV3_(rows) {
  var rules = [], conflicts = [], seen = {};
  if (!rows || !rows.length) return { rules:rules, conflicts:conflicts };
  var idx = headerIndexV3_(rows[0]);
  rows.slice(1).forEach(function (row, offset) {
    if (!row || !activeRuleV3_(cellV3_(row, idx, ['ACTIVE']))) return;
    var ruleId = String(cellV3_(row, idx, ['RULE_ID']) || '').trim() || ('BUYER_ROW_' + (offset + 2));
    var buyer = String(cellV3_(row, idx, ['BUYER']) || '').trim();
    if (!buyer) return;
    var kategori = String(cellV3_(row, idx, ['KATEGORI']) || 'ALL').trim() || 'ALL';
    var divisi = String(cellV3_(row, idx, ['DIVISI']) || 'ALL').trim() || 'ALL';
    var promo = normV2_(cellV3_(row, idx, ['JENIS_PROMO','JENIS PROMO']) || 'ALL') || 'ALL';
    var type = normV2_(cellV3_(row, idx, ['RULE_TYPE','RULE TYPE']));
    var action = String(cellV3_(row, idx, ['ACTION']) || '').trim();
    var isConfirm = type === 'BUYER_CONFIRMATION' || type === 'BUYER CONFIRMATION' || normV2_(action).indexOf('KONFIRMASI') >= 0;
    if (!isConfirm) return;
    var rule = { ruleId:ruleId, sourceRow:offset+2, buyer:buyer, kategori:kategori, divisi:divisi, byJenisPromo:{}, action:action };
    rule.byJenisPromo[promo] = { type:'BUYER_CONFIRMATION', raw:action || 'BERIKAN WARNING KONFIRMASI KE BUYER' };
    rules.push(rule);
    var key = [normV2_(buyer), normV2_(kategori), normV2_(divisi), promo].join('||');
    if (seen[key] && seen[key] !== action) conflicts.push({ key:key, firstRuleId:seen[key+'_ID'], secondRuleId:ruleId });
    else { seen[key] = action; seen[key+'_ID'] = ruleId; }
  });
  return { rules:rules, conflicts:conflicts };
}

function buildRuleSetV3_(categoryRows, tagRows, promoParamRows, buyerRows) {
  var cat = parseRuleCategoryPromoV3_(categoryRows);
  var tag = parseRuleTagV3_(tagRows);
  var prm = parseRulePromoParameterV3_(promoParamRows);
  var buy = parseRuleBuyerV3_(buyerRows);
  return {
    categoryRules:cat.rules,
    upperBoundRules:cat.rules,
    buyerConfirmationRules:buy.rules,
    noSettingTags:tag.tags,
    byJenisPromoLower:prm.map,
    conflicts:[].concat(cat.conflicts, tag.conflicts, prm.conflicts, buy.conflicts)
  };
}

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
          reason: oldPromo ? 'Jenis Promo project diperbarui.' : 'Jenis Promo project historical dilengkapi agar dapat dihitung ulang.'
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
          message: 'Project historical ini dibuat sebelum field Jenis Promo disimpan. Pilih Jenis Promo satu kali untuk project ini; project tidak perlu dibuat ulang.',
          promoTypes: options,
          project: jsonSafeForClient_(found.data)
        };
      }

      var user = getCurrentUser_('Dashboard User');
      var updated = updateProjectRow_(ss, projectId, { promoType: inferred }, user);
      writeAuditRow_(ss, {
        projectId: projectId, recordId: '', user: user, field: 'PromoType',
        oldValue: current, newValue: inferred, delta: '', action: 'PROJECT_PROMO_TYPE_BACKFILLED',
        reason: 'Jenis Promo project historical dipulihkan otomatis dari ' + source + ' agar project dapat dihitung ulang.'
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

function parseBranchMapV2_(rows) {
  var map = {};
  (rows || []).forEach(function (r) {
    if (!r || !r[0] || !r[1]) return;
    var a = normV2_(r[0]), b = normV2_(r[1]);
    if (a === 'RAW' || a === 'RAW BRANCH' || a === 'KODE RAW') return;
    map[a] = b;
  });
  return map;
}

function getActiveBranchMapV2_(ss) {
  // BRANCH_MAP is optional configuration maintained in N Plus Database.
  // No hard-coded alias fallback: when no mapping exists, RAW branch code is
  // matched directly to TARGET. Missing mappings surface as Target OGM/branch
  // validation issues instead of being guessed silently.
  var rows = readMasterSourceRowsV2_(ss, 'BRANCH_MAP');
  return parseBranchMapV2_(rows ? rows : []);
}

function parseTargetV2_(rows2D) {
  if (!rows2D || !rows2D.length) throw new Error('Target kosong.');
  var h = -1;
  for (var r = 0; r < Math.min(rows2D.length, 30); r++) {
    var row = (rows2D[r] || []).map(normV2_);
    if (row.indexOf('PLU') !== -1 && row.some(function (x) { return x.indexOf('TARGET OGM') !== -1; })) { h = r; break; }
  }
  if (h < 0 || !rows2D[h + 1]) throw new Error('Header Target (PLU / TARGET OGM) tidak ditemukan.');
  var main = rows2D[h], sub = rows2D[h + 1];
  var idxPlu = main.map(normV2_).indexOf('PLU');
  var idxDesc = main.map(normV2_).indexOf('DESCP');
  var idxBuyer = main.map(normV2_).indexOf('BUYER');
  var idxMech = main.map(normV2_).indexOf('MEKANISME_PROMO');
  var idxC2 = main.map(normV2_).indexOf('C2');
  var idxTotal = main.map(normV2_).findIndex(function (x) { return x === 'TOTAL' || x.indexOf('TOTAL TARGET OGM') >= 0; });
  var tagStart = -1, ogmStart = -1;
  main.forEach(function (v, i) {
    var n = normV2_(v);
    if (tagStart < 0 && n === 'TAG') tagStart = i;
    if (ogmStart < 0 && n.indexOf('TARGET OGM') !== -1) ogmStart = i;
  });
  if (idxPlu < 0 || tagStart < 0 || ogmStart < 0) throw new Error('Target: kolom PLU/TAG/TARGET OGM belum lengkap.');
  var tagBranches = [];
  for (var c = tagStart; c < ogmStart; c++) if (String(sub[c] || '').trim()) tagBranches.push({ col: c, branch: String(sub[c]).trim().toUpperCase() });
  var ogmEnd = idxTotal >= 0 ? idxTotal : sub.length;
  var ogmBranches = [];
  for (var c2 = ogmStart; c2 < ogmEnd; c2++) if (String(sub[c2] || '').trim()) ogmBranches.push({ col: c2, branch: String(sub[c2]).trim().toUpperCase() });

  var warnings = [];
  if (tagBranches.length !== ogmBranches.length) warnings.push({ level: 'error', title: 'Branch TAG/TARGET OGM tidak sinkron', detail: 'Jumlah kolom TAG dan TARGET OGM berbeda.' });
  var items = [];
  rows2D.slice(h + 2).forEach(function (row) {
    var plu = idxPlu >= 0 ? String(row[idxPlu] || '').trim() : '';
    if (!plu) return;
    var tags = {}, ogm = {};
    tagBranches.forEach(function (b) { tags[b.branch] = row[b.col]; });
    ogmBranches.forEach(function (b) {
      var raw = row[b.col];
      var n = raw === '' || raw === null || raw === undefined || normV2_(raw) === '-' ? null : Number(raw);
      ogm[b.branch] = Number.isFinite(n) ? n : null;
    });
    var c2raw = idxC2 >= 0 ? row[idxC2] : '';
    var c2 = c2raw === '' || c2raw === null || c2raw === undefined || normV2_(c2raw) === '-' ? null : Number(c2raw);
    items.push({
      plu: plu,
      descp: idxDesc >= 0 ? String(row[idxDesc] || '').trim() : '',
      buyer: idxBuyer >= 0 ? String(row[idxBuyer] || '').trim() : '',
      mekanismePromo: idxMech >= 0 ? row[idxMech] : '',
      c2: Number.isFinite(c2) ? c2 : null,
      c2Source: c2raw,
      tagByBranch: tags,
      targetOgmByBranch: ogm,
      total: idxTotal >= 0 ? row[idxTotal] : ''
    });
  });
  return { items: items, branches: ogmBranches.map(function (x) { return x.branch; }), warnings: warnings };
}

function parseRekapTokoV2_(rows) {
  if (!rows || !rows.length) return {};
  var h = rows[0].map(normV2_);
  function ix(names) { for (var i = 0; i < names.length; i++) { var p = h.indexOf(normV2_(names[i])); if (p >= 0) return p; } return -1; }
  var idx = {
    branch: ix(['KODE BRANCH', 'KD BRANCH', 'BRANCH CODE']), store: ix(['KODE STORE', 'KD STORE', 'STORE']),
    namaStore: ix(['NAMA STORE', 'NAMA TOKO']), spd: ix(['SPD']), range: ix(['RANGE SALES']),
    jenis: ix(['JENIS', 'JENIS LOKASI']), tipe: ix(['TIPE', 'TYPE']), statusArea: ix(['STATUS AREA TOKO', 'AREA TOKO']),
    wilayah: ix(['WILAYAH']), keterangan: ix(['KETERANGAN']), branchName: ix(['BRANCH'])
  };
  var out = {};
  rows.slice(1).forEach(function (r) {
    if (idx.branch < 0 || idx.store < 0) return;
    var b = String(r[idx.branch] || '').trim().toUpperCase();
    var s = String(r[idx.store] || '').trim().toUpperCase();
    if (!b || !s) return;
    out[b + '||' + s] = {
      branch: b, store: s,
      namaStore: idx.namaStore >= 0 ? r[idx.namaStore] : '',
      spd: idx.spd >= 0 ? r[idx.spd] : '',
      rangeSales: idx.range >= 0 ? r[idx.range] : '',
      jenis: idx.jenis >= 0 ? r[idx.jenis] : '',
      tipe: idx.tipe >= 0 ? r[idx.tipe] : '',
      statusAreaToko: idx.statusArea >= 0 ? String(r[idx.statusArea] || '').trim() : '',
      wilayah: idx.wilayah >= 0 ? r[idx.wilayah] : '',
      keterangan: idx.keterangan >= 0 ? r[idx.keterangan] : '',
      branchName: idx.branchName >= 0 ? r[idx.branchName] : ''
    };
  });
  return out;
}


// =====================================================================
// CLASSIFICATION DIAGNOSTICS V14
// Classification decision remains STRICT: Branch + Store from REKAP TOKO.
// Nama Store is used only to explain why an exact key failed; it never
// auto-classifies a record by itself.
// =====================================================================
function normalizeStoreNameV14_(value) {
  return normV2_(value);
}

function distributionFromAreaV14_(areaValue) {
  var area = normV2_(areaValue);
  if (area.indexOf('TITIP') >= 0) return DISTRIBUTION_TITIP;
  if (area.indexOf('NASIONAL') >= 0) return DISTRIBUTION_NASIONAL;
  return '';
}

function buildRekapTokoNameIndexV14_(tokoMap) {
  var byName = {};
  Object.keys(tokoMap || {}).forEach(function (key) {
    var x = tokoMap[key];
    if (!x) return;
    var nameKey = normalizeStoreNameV14_(x.namaStore);
    if (!nameKey) return;
    if (!byName[nameKey]) byName[nameKey] = [];
    byName[nameKey].push(x);
  });
  return byName;
}

function classificationIssueLabelV14_(code) {
  var labels = {
    BRANCH_MISMATCH: 'Branch mismatch',
    STORE_MISMATCH: 'Store mismatch',
    BRANCH_STORE_MISMATCH: 'Branch + Store mismatch',
    AREA_TOKO_MISSING: 'Area Toko missing',
    AREA_TOKO_INVALID: 'Area Toko invalid',
    NAME_AMBIGUOUS: 'Nama Store ambiguous',
    STORE_NOT_FOUND: 'Store tidak ditemukan',
    STALE_CLASSIFICATION: 'Classification snapshot perlu refresh'
  };
  return labels[code] || code || 'Unclassified';
}

function diagnosticCandidateV14_(x) {
  return {
    branch: x ? String(x.branch || '') : '',
    store: x ? String(x.store || '') : '',
    namaStore: x ? String(x.namaStore || '') : '',
    areaToko: x ? String(x.statusAreaToko || '') : '',
    rangeSales: x ? String(x.rangeSales || '') : '',
    branchName: x ? String(x.branchName || '') : ''
  };
}

function diagnoseStoreClassificationV14_(record, tokoMap, nameIndex, branchMap) {
  record = record || {};
  tokoMap = tokoMap || {};
  nameIndex = nameIndex || {};
  branchMap = branchMap || {};

  var rawBranch = normV2_(record.branch || record.branchCode || '');
  var mappedBranch = normV2_(record.targetBranch || branchMap[rawBranch] || rawBranch);
  var store = normV2_(record.kdStore || record.store || '');
  var rawName = String(record.namaStore || record.storeName || '').trim();
  var nameKey = normalizeStoreNameV14_(rawName);
  var exact = tokoMap[rawBranch + '||' + store] || tokoMap[mappedBranch + '||' + store] || null;

  if (exact) {
    var exactAreaText = String(exact.statusAreaToko || '').trim();
    var exactDistribution = distributionFromAreaV14_(exactAreaText);
    if (!exactAreaText) {
      return {
        code: 'AREA_TOKO_MISSING', label: classificationIssueLabelV14_('AREA_TOKO_MISSING'),
        detail: 'Branch + Store ditemukan exact di REKAP TOKO, tetapi AREA TOKO / STATUS AREA TOKO masih kosong.',
        rawBranch: rawBranch, rawStore: store, rawName: rawName,
        candidateCount: 1, candidates: [diagnosticCandidateV14_(exact)]
      };
    }
    if (!exactDistribution) {
      return {
        code: 'AREA_TOKO_INVALID', label: classificationIssueLabelV14_('AREA_TOKO_INVALID'),
        detail: 'Branch + Store ditemukan exact, tetapi nilai AREA TOKO "' + exactAreaText + '" tidak dikenali sebagai Nasional atau Titip.',
        rawBranch: rawBranch, rawStore: store, rawName: rawName,
        candidateCount: 1, candidates: [diagnosticCandidateV14_(exact)]
      };
    }
    return {
      code: 'STALE_CLASSIFICATION', label: classificationIssueLabelV14_('STALE_CLASSIFICATION'),
      detail: 'Branch + Store sekarang ditemukan exact di REKAP TOKO dengan AREA TOKO ' + exactAreaText + '. Jalankan Calculate / Recalculate untuk memperbarui snapshot classification project.',
      rawBranch: rawBranch, rawStore: store, rawName: rawName,
      candidateCount: 1, candidates: [diagnosticCandidateV14_(exact)]
    };
  }

  var candidates = nameKey && nameIndex[nameKey] ? nameIndex[nameKey].slice() : [];
  if (!candidates.length) {
    return {
      code: 'STORE_NOT_FOUND', label: classificationIssueLabelV14_('STORE_NOT_FOUND'),
      detail: rawName ? ('Nama Store "' + rawName + '" juga tidak ditemukan secara exact di REKAP TOKO.') : 'Nama Store kosong dan Branch + Store tidak ditemukan di REKAP TOKO.',
      rawBranch: rawBranch, rawStore: store, rawName: rawName,
      candidateCount: 0, candidates: []
    };
  }

  var sameStore = candidates.filter(function (x) { return normV2_(x.store) === store; });
  var sameBranch = candidates.filter(function (x) {
    var b = normV2_(x.branch);
    return b === rawBranch || b === mappedBranch;
  });

  if (sameStore.length === 1) {
    var c1 = sameStore[0];
    return {
      code: 'BRANCH_MISMATCH', label: classificationIssueLabelV14_('BRANCH_MISMATCH'),
      detail: 'Nama Store dan Kode Store cocok, tetapi Kode Branch berbeda. RAW: ' + rawBranch + ' / ' + store + '; REKAP TOKO: ' + c1.branch + ' / ' + c1.store + '.',
      rawBranch: rawBranch, rawStore: store, rawName: rawName,
      candidateCount: candidates.length, candidates: candidates.slice(0, 10).map(diagnosticCandidateV14_)
    };
  }

  if (sameBranch.length === 1) {
    var c2 = sameBranch[0];
    return {
      code: 'STORE_MISMATCH', label: classificationIssueLabelV14_('STORE_MISMATCH'),
      detail: 'Nama Store dan Kode Branch cocok, tetapi Kode Store berbeda. RAW: ' + rawBranch + ' / ' + store + '; REKAP TOKO: ' + c2.branch + ' / ' + c2.store + '.',
      rawBranch: rawBranch, rawStore: store, rawName: rawName,
      candidateCount: candidates.length, candidates: candidates.slice(0, 10).map(diagnosticCandidateV14_)
    };
  }

  if (candidates.length === 1) {
    var only = candidates[0];
    return {
      code: 'BRANCH_STORE_MISMATCH', label: classificationIssueLabelV14_('BRANCH_STORE_MISMATCH'),
      detail: 'Nama Store cocok, tetapi Kode Branch dan Kode Store berbeda. RAW: ' + rawBranch + ' / ' + store + '; REKAP TOKO: ' + only.branch + ' / ' + only.store + '.',
      rawBranch: rawBranch, rawStore: store, rawName: rawName,
      candidateCount: 1, candidates: [diagnosticCandidateV14_(only)]
    };
  }

  return {
    code: 'NAME_AMBIGUOUS', label: classificationIssueLabelV14_('NAME_AMBIGUOUS'),
    detail: 'Nama Store ditemukan pada ' + candidates.length + ' baris REKAP TOKO, sehingga nama saja tidak cukup aman untuk menentukan classification. Periksa kandidat Branch + Store.',
    rawBranch: rawBranch, rawStore: store, rawName: rawName,
    candidateCount: candidates.length, candidates: candidates.slice(0, 10).map(diagnosticCandidateV14_)
  };
}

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

function parseRekapItemV2_(rows) {
  if (!rows || !rows.length) return {};
  var h = rows[0].map(normV2_);
  function ix(names) { for (var i = 0; i < names.length; i++) { var p = h.indexOf(normV2_(names[i])); if (p >= 0) return p; } return -1; }
  var idx = {
    plu: ix(['PLU']), descp: ix(['DESCP', 'DESCRIPTION']), kategori: ix(['KATEGORI', 'CATEGORY']),
    subKategori: ix(['SUB KATAGORI', 'SUB KATEGORI']), divisi: ix(['DIVISI']), buyer: ix(['BUYER HO', 'BUYER']),
    barcode: ix(['BARCODE']), md: ix(['MD MGR HO']), prinsipal: ix(['PRINSIPAL'])
  };
  var map = {};
  rows.slice(1).forEach(function (r) {
    if (idx.plu < 0) return;
    var plu = String(r[idx.plu] || '').trim();
    if (!plu) return;
    map[plu] = {
      plu: plu,
      descp: idx.descp >= 0 ? r[idx.descp] : '',
      kategori: idx.kategori >= 0 ? String(r[idx.kategori] || '').trim() : '',
      subKategori: idx.subKategori >= 0 ? r[idx.subKategori] : '',
      divisi: idx.divisi >= 0 ? String(r[idx.divisi] || '').trim() : '',
      buyerHo: idx.buyer >= 0 ? String(r[idx.buyer] || '').trim() : '',
      barcode: idx.barcode >= 0 ? r[idx.barcode] : '',
      mdMgrHo: idx.md >= 0 ? r[idx.md] : '',
      prinsipal: idx.prinsipal >= 0 ? r[idx.prinsipal] : ''
    };
  });
  return map;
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

function getPromoDurationRuleV2_(periodeLookup, promo) {
  var p = periodeLookup && periodeLookup[normV2_(promo)];
  return p && p._meta ? p._meta : null;
}

function inclusiveDaysV2_(startDate, endDate) {
  if (!startDate || !endDate) return null;
  var a = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
  var b = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate());
  var diff = Math.round((b.getTime() - a.getTime()) / 86400000) + 1;
  return diff > 0 ? diff : null;
}

function ruleConfigSignatureV2_(cfg) {
  if (!cfg) return 'EMPTY';
  return [cfg.type || '', cfg.multiplier == null ? '' : cfg.multiplier, normV2_(cfg.raw || '')].join('|');
}

function parseAdjustRulesV2_(rows) {
  if (!rows || !rows.length) {
    return {
      categoryRules: [], upperBoundRules: [], buyerConfirmationRules: [],
      noSettingTags: [], byJenisPromoLower: {}, conflicts: []
    };
  }

  var mainRow = -1;
  for (var r = 0; r < Math.min(rows.length, 30); r++) {
    var h = (rows[r] || []).map(normV2_);
    if (h.indexOf('BUYER') >= 0 &&
        h.some(function (x) { return x.indexOf('BATAS ATAS N+ FINAL') >= 0; }) &&
        h.indexOf('TAG YANG TIDAK DISETTING N+') >= 0) {
      mainRow = r; break;
    }
  }
  if (mainRow < 0) throw new Error('ADJUST N+ FINAL: header rule tidak ditemukan.');

  var main = rows[mainRow].map(normV2_);
  var sub = rows[mainRow + 1] || [];
  function findLike(fragment) {
    for (var i = 0; i < main.length; i++) if (main[i].indexOf(fragment) >= 0) return i;
    return -1;
  }

  var upper = findLike('BATAS ATAS N+ FINAL');
  var tag = main.indexOf('TAG YANG TIDAK DISETTING N+');
  var jenis = main.indexOf('JENIS PROMO');
  var lower = main.indexOf('BATAS BAWAH N+ FINAL');
  var p1 = main.indexOf('PARAMETER 1');
  var p2 = main.indexOf('PARAMETER 2');
  if (upper < 0 || tag < 0 || jenis < 0) throw new Error('ADJUST N+ FINAL: block rule tidak lengkap.');

  var promoCols = [];
  for (var c = upper; c < tag; c++) {
    var promo = normV2_(sub[c] || main[c]);
    if (promo && promo.indexOf('BATAS ATAS') < 0 && promo !== 'TAG YANG TIDAK DISETTING N+') {
      promoCols.push({ col: c, promo: promo });
    }
  }

  var categoryRules = [], buyerRules = [], noSetting = [], lowerRules = {}, conflicts = [];
  var curBuyer = '', curKat = '', curDiv = '', curJenis = '';

  rows.slice(mainRow + 2).forEach(function (row, offset) {
    if (!row) return;
    if (row[0] !== '' && row[0] !== null && row[0] !== undefined) curBuyer = String(row[0]).trim();
    if (row[1] !== '' && row[1] !== null && row[1] !== undefined) curKat = String(row[1]).trim();
    if (row[2] !== '' && row[2] !== null && row[2] !== undefined) curDiv = String(row[2]).trim();

    var anyUpper = promoCols.some(function (pc) {
      return row[pc.col] !== '' && row[pc.col] !== null && row[pc.col] !== undefined;
    });
    var mainIdentityPresent =
      row[0] !== '' && row[0] !== null && row[0] !== undefined ||
      row[1] !== '' && row[1] !== null && row[1] !== undefined ||
      row[2] !== '' && row[2] !== null && row[2] !== undefined;

    if (mainIdentityPresent || anyUpper) {
      var byPromo = {};
      promoCols.forEach(function (pc) { byPromo[pc.promo] = parseMultiplierRule_(row[pc.col]); });
      var rule = { sourceRow: mainRow + 3 + offset, buyer: curBuyer, kategori: curKat, divisi: curDiv, byJenisPromo: byPromo };

      var isBuyerWide = normV2_(curBuyer) && normV2_(curBuyer) !== 'ALL' &&
        (!normV2_(curKat) || normV2_(curKat) === 'ALL') &&
        (!normV2_(curDiv) || normV2_(curDiv) === 'ALL');
      var hasBuyerConfirm = promoCols.some(function (pc) {
        return byPromo[pc.promo] && byPromo[pc.promo].type === 'BUYER_CONFIRMATION';
      });
      if (isBuyerWide && hasBuyerConfirm) buyerRules.push(rule);
      else categoryRules.push(rule);
    }

    var t = row[tag];
    if (t !== '' && t !== null && t !== undefined) noSetting.push(normV2_(t));

    if (jenis >= 0 && row[jenis] !== '' && row[jenis] !== null && row[jenis] !== undefined) curJenis = normV2_(row[jenis]);
    if (curJenis) {
      if (!lowerRules[curJenis]) lowerRules[curJenis] = { lowerBound: null, parameter1: '', parameter2: '' };
      if (lower >= 0 && row[lower] !== '' && row[lower] !== null && row[lower] !== undefined) {
        var lowerValue = Number(row[lower]);
        lowerRules[curJenis].lowerBound = Number.isFinite(lowerValue) ? lowerValue : null;
      }
      if (p1 >= 0 && row[p1] !== '' && row[p1] !== null && row[p1] !== undefined) lowerRules[curJenis].parameter1 = String(row[p1]).trim();
      if (p2 >= 0 && row[p2] !== '' && row[p2] !== null && row[p2] !== undefined) lowerRules[curJenis].parameter2 = String(row[p2]).trim();
    }
  });

  var seenTag = {};
  noSetting = noSetting.filter(function (x) {
    if (!x || x.indexOf('TAG YANG') >= 0 || seenTag[x]) return false;
    seenTag[x] = true; return true;
  });

  var seen = {};
  categoryRules.forEach(function (r) {
    promoCols.forEach(function (pc) {
      var cfg = r.byJenisPromo && r.byJenisPromo[pc.promo];
      if (!cfg || cfg.type === 'EMPTY') return;
      var key = [normV2_(r.buyer || 'ALL'), normV2_(r.kategori || 'ALL'), normV2_(r.divisi || 'ALL'), pc.promo].join('||');
      var sig = ruleConfigSignatureV2_(cfg);
      if (!seen[key]) seen[key] = { sig: sig, row: r.sourceRow, cfg: cfg };
      else if (seen[key].sig !== sig) {
        conflicts.push({
          key: key, promo: pc.promo, buyer: r.buyer, kategori: r.kategori, divisi: r.divisi,
          firstRow: seen[key].row, secondRow: r.sourceRow, firstRule: seen[key].cfg, secondRule: cfg
        });
      }
    });
  });

  return {
    categoryRules: categoryRules,
    upperBoundRules: categoryRules,
    buyerConfirmationRules: buyerRules,
    noSettingTags: noSetting,
    byJenisPromoLower: lowerRules,
    conflicts: conflicts
  };
}

function matchingCategoryRulesV2_(ruleSet, buyer, kategori, divisi, promo) {
  var b = normV2_(buyer), k = normV2_(kategori), kc = parseCategoryCodeV3_(kategori), d = normV2_(divisi), p = normV2_(promo);
  var matches = [];
  (ruleSet.categoryRules || ruleSet.upperBoundRules || []).forEach(function (r) {
    var rb = normV2_(r.buyer), rk = normV2_(r.kategori), rkc = String(r.kodeKategori || '').trim(), rd = normV2_(r.divisi);
    var cfg = r.byJenisPromo && (r.byJenisPromo[p] || r.byJenisPromo.ALL);
    if (!cfg || cfg.type === 'EMPTY') return;
    var categoryOk = (!rkc || rkc === 'ALL' || rkc === kc) && (!rk || rk === 'ALL' || rk === k || (rkc && rkc === kc));
    if ((!rb || rb === 'ALL' || rb === b) && categoryOk && (!rd || rd === 'ALL' || rd === d)) {
      var score = (rb && rb !== 'ALL' ? 4 : 0) + ((rkc && rkc !== 'ALL') || (rk && rk !== 'ALL') ? 2 : 0) + (rd && rd !== 'ALL' ? 1 : 0);
      matches.push({ rule: r, cfg: cfg, score: score });
    }
  });
  matches.sort(function (a, b2) { return b2.score - a.score; });
  return matches;
}

function matchingBuyerWarningsV2_(ruleSet, buyer, promo, kategori, divisi) {
  var b = normV2_(buyer), p = normV2_(promo), k = normV2_(kategori), d = normV2_(divisi);
  return (ruleSet.buyerConfirmationRules || []).filter(function (r) {
    var cfg = r.byJenisPromo && (r.byJenisPromo[p] || r.byJenisPromo.ALL);
    var rk = normV2_(r.kategori), rd = normV2_(r.divisi);
    return normV2_(r.buyer) === b && cfg && cfg.type === 'BUYER_CONFIRMATION' &&
      (!rk || rk === 'ALL' || rk === k) && (!rd || rd === 'ALL' || rd === d);
  });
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


function roundNPlusV2_(value) {
  var n = Number(value);
  if (!Number.isFinite(n)) return 0;
  if (n <= 0) return 0;
  return Math.floor(n + 0.5);
}

function medianV2_(values) {
  var a = (values || []).filter(function (v) { return v !== null && v !== undefined && Number.isFinite(Number(v)); }).map(Number).sort(function (a, b) { return a - b; });
  if (!a.length) return 0;
  var mid = Math.floor(a.length / 2);
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
}

function calcBranchPluV2_(records) {
  var rs = records || [];
  // Excel MEDIAN/MAX semantics: ignore non-numeric/text source cells instead of turning '-' into 0.
  var asqValues = rs.map(function (r) { return Number(r.asq); }).filter(function (v) { return Number.isFinite(v); });
  var medianAsq = medianV2_(asqValues);
  var maxAsq = asqValues.length ? Math.max.apply(null, asqValues) : 0;
  var growth = medianAsq === 0 ? 0 : (maxAsq - medianAsq) / medianAsq;

  rs.forEach(function (r) {
    var tq = Number(r.targetQty) || 0;
    var cont = Number(r.contAsqPct) || 0;
    if (tq === 0) r.nPlusByContrib = null;
    else r.nPlusByContrib = Math.max(roundNPlusV2_(cont * tq), 1);
  });

  var contribs = rs.map(function (r) { return r.nPlusByContrib; }).filter(function (v) { return v !== null && v !== undefined; });
  var minContrib = contribs.length ? Math.min.apply(null, contribs) : 0;
  var medianContrib = medianV2_(contribs);
  var maxContrib = roundNPlusV2_(medianContrib * (1 + growth));
  var tokoAsqGtZero = rs.filter(function (r) { return (Number(r.asq) || 0) > 0; }).length;
  var tokoAktif = rs.filter(function (r) { return (Number(r.targetQty) || 0) > 0; }).length;
  var ratioPct = tokoAktif > 0 ? tokoAsqGtZero / tokoAktif : 0;
  var spds = rs.map(function (r) { return Number(r.spd); }).filter(function (v) { return Number.isFinite(v); });
  var avgSpd = spds.length ? spds.reduce(function (a, b) { return a + b; }, 0) / spds.length : 0;
  var minSpd = avgSpd * 0.5;
  var totalSpdActive = rs.filter(function (r) { return (Number(r.targetQty) || 0) > 0; }).reduce(function (s, r) { return s + (Number(r.spd) || 0); }, 0);
  // Excel COUNTA semantics for the store threshold: count store rows in this Branch+PLU group,
  // not only stores whose Target Qty is > 0. This also fixes the previous undefined storeCount error.
  var storeCount = rs.filter(function (r) { return !!normV2_(r.store); }).length;
  if (!storeCount) storeCount = rs.length;

  rs.forEach(function (r) {
    var asqRaw = r.asq;
    if (asqRaw === '-' || asqRaw === null || asqRaw === undefined || asqRaw === '') { r.matrixNPlus = null; return; }
    var asq = Number(asqRaw) || 0;
    var contrib = r.nPlusByContrib === null ? 0 : Number(r.nPlusByContrib) || 0;
    if (normV2_(r.jenis) === 'SUPERMARKET') {
      r.matrixNPlus = Math.max(contrib, maxContrib);
    } else if (asq >= avgSpd) {
      if (contrib < medianContrib) r.matrixNPlus = medianContrib;
      else if (contrib < maxContrib) r.matrixNPlus = medianV2_([medianContrib, maxContrib]);
      else r.matrixNPlus = maxContrib;
    } else if (asq > minSpd && asq < avgSpd) {
      if (contrib < medianContrib) r.matrixNPlus = medianV2_([minContrib, medianContrib]);
      else r.matrixNPlus = medianV2_([medianContrib, maxContrib]);
    } else r.matrixNPlus = contrib;
  });

  var totalMatrix = rs.reduce(function (s, r) { return s + (Number(r.matrixNPlus) || 0); }, 0);
  var thresholdQty = storeCount * 0.1 + storeCount;
  rs.forEach(function (r) {
    var tq = Number(r.targetQty) || 0;
    var spd = Number(r.spd) || 0;
    var out = 0;
    if (ratioPct < 0.5) out = totalSpdActive > 0 ? roundNPlusV2_(tq * (spd / totalSpdActive)) : 0;
    else if (tq <= thresholdQty) out = (Number(r.contAsqPct) || 0) * tq;
    else {
      var share = totalMatrix > 0 ? roundNPlusV2_((Number(r.matrixNPlus) || 0) / totalMatrix * tq) : 0;
      out = share < minContrib ? minContrib : share;
    }
    r.nPlusFinal = Math.max(0, roundNPlusV2_(out));
  });

  return {
    records: rs,
    branchStats: {
      medianAsq: medianAsq, maxAsq: maxAsq, growth: growth,
      minContrib: minContrib, medianContrib: medianContrib, maxContrib: maxContrib,
      tokoAsqGtZero: tokoAsqGtZero, tokoAktif: tokoAktif, ratioPct: ratioPct,
      minSpdCabang: minSpd, avgSpdCabang: avgSpd, totalMatrixNPlus: totalMatrix,
      totalSpdActive: totalSpdActive, storeCount: storeCount, thresholdQty: thresholdQty
    }
  };
}

function parsePromoStartV2_(v) {
  if (!v) return null;
  var d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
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

function branchTargetQtyV2_(groupRecords) {
  // V26 BUSINESS DEFINITION:
  // Target Qty in RAW is the BRANCH target repeated on every store row for
  // the same Branch + PLU. Therefore NEVER SUM Target Qty across stores.
  // Use one representative numeric value and validate that repeated values
  // are consistent.
  var firstValue = null, valid = 0, invalid = 0, unique = {};

  (groupRecords || []).forEach(function (r) {
    var raw = r.sourceTargetQty !== undefined ? r.sourceTargetQty : r.targetQty;
    var text = raw === null || raw === undefined ? '' : String(raw).trim();

    if (text === '' || text === '-') {
      invalid++;
      return;
    }

    var n = Number(text.replace(/,/g, ''));
    if (!Number.isFinite(n)) {
      invalid++;
      return;
    }

    valid++;
    if (firstValue === null) firstValue = n;
    unique[String(n)] = n;
  });

  var keys = Object.keys(unique);
  return {
    value: firstValue,
    invalid: invalid,
    validCount: valid,
    inconsistent: keys.length > 1,
    uniqueValues: keys.map(function(k){ return unique[k]; })
  };
}

function buildValidationV2_(ctx) {
  var v = [];
  function add(level, title, detail) {
    v.push({ level:level, title:title, detail:detail, status:level==='error'?'BLOCKING':level==='warning'?'WARNING':'PASS' });
  }

  add(ctx.targetItems>0?'good':'error','Target OGM / Target PLU',ctx.targetItems+' PLU ditemukan pada Target.');
  if(ctx.missingTargetOgm>0) add('error','Target OGM missing',ctx.missingTargetOgm+' record tidak memiliki Target OGM valid dari Target.');
  else add('good','Target OGM','Target OGM tersedia dari Target.');

  add(ctx.rawCount>0?'good':'error','RAW',ctx.rawCount+' record RAW terbaca.');
  if(ctx.duplicates&&ctx.duplicates.length) add('warning','Duplicate Branch + Store + PLU',ctx.duplicates.length+' duplicate ditemukan; data pertama dipakai dan duplicate tidak silent overwrite.');
  else add('good','Duplicate Branch + Store + PLU','Tidak ada duplicate key.');

  if(ctx.missingStores>0) add('error','Store tidak ditemukan di REKAP TOKO',ctx.missingStores+' record berstatus CLASSIFICATION MISSING.');
  else add('good','REKAP TOKO','Semua store terklasifikasi dari master.');

  if(ctx.missingPlu>0) add('error','PLU tidak ditemukan di Target',ctx.missingPlu+' record RAW tidak punya PLU pada Target.');
  else add('good','PLU vs Target','Semua PLU RAW ditemukan pada Target.');

  if(ctx.missingProductMaster>0) add('error','PLU tidak ditemukan di REKAP ITEM',ctx.missingProductMaster+' record tidak dapat memperoleh Kategori/Divisi/Buyer untuk rule engine.');
  else add('good','REKAP ITEM','PLU promo berhasil diperkaya dengan Kategori/Divisi/Buyer dari REKAP ITEM.');

  if(ctx.missingC2>0) add('error','C2 missing',ctx.missingC2+' record tidak memiliki C2 dari Target.');
  else add('good','C2','C2 dibaca dari Target.');

  if(ctx.badTargetQty>0) add('error','Target Qty invalid',ctx.badTargetQty+' source Target Qty tidak valid untuk calculation.');
  else add('good','Target Qty source','Target Qty Branch menggunakan satu nilai RAW yang diulang pada seluruh store; nilai tidak dijumlahkan.');

  if(ctx.badAsq>0) add('warning','ASQ invalid',ctx.badAsq+' source ASQ tidak numerik / blank. Nilai source tetap disimpan.');
  else add('good','ASQ source','ASQ terbaca dari RAW.');

  if(ctx.missingRangeSalesStores>0) add('error','Range Sales SPD 40/40/20',ctx.missingRangeSalesStores+' store tidak memiliki SPD valid dan berstatus Range Sales UNCLASSIFIED.');
  else add('good','Range Sales SPD 40/40/20','Range Sales dihitung project-wide: HIGH '+ctx.highRangeStores+' • MIDDLE '+ctx.middleRangeStores+' • LOW '+ctx.lowRangeStores+'.');

  if(ctx.missingPeriod>0) add('error','PERIODE N+',ctx.missingPeriod+' record tidak memiliki calculation/order window yang dapat di-resolve.');
  else add('good','PERIODE N+','Calculation/order window berhasil ditentukan dari Jenis Promo + Area Toko + Range Sales.');

  if(ctx.promoDurationValid===false) add('warning','Durasi Promo','Durasi project '+ctx.promoDurationDays+' hari tidak sesuai master PERIODE N+ ('+ctx.promoDurationRule+').');
  else if(ctx.promoDurationValid===true) add('good','Durasi Promo','Durasi project sesuai master PERIODE N+ ('+ctx.promoDurationRule+').');

  if(ctx.ruleConflicts>0) add('error','Konflik Rule Master',ctx.ruleConflicts+' konflik ditemukan pada RULE_CATEGORY_PROMO / RULE_TAG / RULE_PROMO_PARAMETER / RULE_BUYER. Sistem tidak memilih rule secara diam-diam.');
  else add('good','Rule Master','Empat sheet rule berhasil diparse; kategori tanpa rule khusus dianggap tidak memiliki threshold khusus.');

  if(ctx.negativeFinal>0) add('error','N+ Final negative',ctx.negativeFinal+' record memiliki N+ Final < 0.');
  else add('good','N+ Final non-negative','Tidak ada N+ Final negatif.');

  if(ctx.param2Confirm>0) add('warning','PARAMETER 2 NEED CONFIRMATION',ctx.param2Confirm+' record memenuhi PARAMETER 1 dan memiliki PARAMETER 2 yang belum aman untuk dievaluasi otomatis.');
  return v;
}

// =========================================================
// CALCULATION PROGRESS — real backend checkpoints via CacheService
// =========================================================
var CALC_PROGRESS_TTL_SECONDS_ = 21600; // 6 hours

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
  try {
    setCalculationProgress_(progressProjectId, { status: 'RUNNING', stage: 'INITIALIZING', stageIndex: 3, percent: 16, message: 'Memulai proses server-side dan memvalidasi payload...' });
    if (!payload || !payload.targetRows2D) throw new Error('Payload Target tidak tersedia.');
    if (!payload.rawFilesPayload || !payload.rawFilesPayload.length) throw new Error('Payload RAW tidak tersedia.');
    var ss = getDb_();
    var promo = normV2_(payload.jenisPromo || payload.promoType || '');
    var promoOptions = getPromoTypeOptionsInternalV2_(ss);

    // Historical rows from older schema versions can contain a non-empty but
    // invalid PromoType (e.g. the workflow stage CALCULATED was written into
    // the PromoType column by an old positional PROJECTS writer). Therefore
    // validate the value against PERIODE N+ instead of trusting non-empty text.
    var promoInvalidAgainstMaster = promoOptions.length > 0 && promoOptions.indexOf(promo) === -1;
    if ((!promo || promoInvalidAgainstMaster || isWorkflowStageValueV2_(promo)) && progressProjectId) {
      var promoResolution = resolveProjectPromoTypeForRecalculation(progressProjectId, payload.targetRows2D || []);
      if (promoResolution && promoResolution.resolved) promo = normV2_(promoResolution.promoType || '');
    }
    if (!promo || (promoOptions.length > 0 && promoOptions.indexOf(promo) === -1)) {
      throw new Error('Jenis Promo project historical belum valid. Pilih Jenis Promo dari master PERIODE N+ pada Data Preparation, simpan, lalu Calculate ulang. Project tidak perlu dibuat baru.');
    }
    var projectStart = parsePromoStartV2_(payload.promoStartDate || payload.periodStart);
    var projectEnd = parsePromoStartV2_(payload.promoEndDate || payload.periodEnd);
    if (!projectStart) throw new Error('Tanggal awal promo Project tidak valid.');
    if (!projectEnd) throw new Error('Tanggal akhir promo Project tidak valid.');
    setCalculationProgress_(progressProjectId, { status: 'RUNNING', stage: 'MASTER_VALIDATION', stageIndex: 3, percent: 20, message: 'Membaca master data dari N Plus Database...' });

    var rekapTokoRows = readMasterSourceRowsV2_(ss, 'REKAP_TOKO');
    var rekapItemRows = readMasterSourceRowsV2_(ss, 'REKAP_ITEM');
    var ruleCategoryRows = readMasterSourceRowsV2_(ss, 'RULE_CATEGORY_PROMO');
    var ruleTagRows = readMasterSourceRowsV2_(ss, 'RULE_TAG');
    var rulePromoParamRows = readMasterSourceRowsV2_(ss, 'RULE_PROMO_PARAMETER');
    var ruleBuyerRows = readMasterSourceRowsV2_(ss, 'RULE_BUYER');
    // V16: ADJUST N+ FINAL remains an optional/legacy source for upper-bound rules.
    // Normalized master sheets remain the primary source; conflicts are surfaced, never silently resolved.
    var adjustRowsV16 = readMasterSourceRowsV2_(ss, 'ADJUST_N_PLUS_FINAL');
    var periodeRows = readMasterSourceRowsV2_(ss, 'PERIODE_N_PLUS');
    if (!rekapTokoRows || !rekapTokoRows.length) throw new Error('Sheet REKAP TOKO belum tersedia.');
    if (!rekapItemRows || !rekapItemRows.length) throw new Error('Sheet REKAP ITEM belum tersedia.');
    if (!ruleCategoryRows || !ruleCategoryRows.length) throw new Error('Sheet RULE_CATEGORY_PROMO belum tersedia.');
    if (!ruleTagRows || !ruleTagRows.length) throw new Error('Sheet RULE_TAG belum tersedia.');
    if (!rulePromoParamRows || !rulePromoParamRows.length) throw new Error('Sheet RULE_PROMO_PARAMETER belum tersedia.');
    if (!ruleBuyerRows || !ruleBuyerRows.length) throw new Error('Sheet RULE_BUYER belum tersedia.');
    if (!periodeRows || !periodeRows.length) throw new Error('Sheet PERIODE N+ belum tersedia.');
    setCalculationProgress_(progressProjectId, { status: 'RUNNING', stage: 'MASTER_VALIDATION', stageIndex: 3, percent: 25, message: 'Master ditemukan. Memeriksa struktur/header seluruh master...' });

    [
      ['REKAP_TOKO', rekapTokoRows],
      ['REKAP_ITEM', rekapItemRows],
      ['RULE_CATEGORY_PROMO', ruleCategoryRows],
      ['RULE_TAG', ruleTagRows],
      ['RULE_PROMO_PARAMETER', rulePromoParamRows],
      ['RULE_BUYER', ruleBuyerRows],
      ['PERIODE_N_PLUS', periodeRows]
    ].forEach(function (pair) {
      var check = validateMasterHeaderV2_(pair[0], pair[1]);
      if (!check.valid) {
        throw new Error((V2_MASTER_SHEET_NAMES_[pair[0]] || pair[0]) +
          ': struktur/header tidak sesuai. Missing: ' + check.missing.join(', ') + '.');
      }
    });

    setCalculationProgress_(progressProjectId, { status: 'RUNNING', stage: 'BUILD_LOOKUPS', stageIndex: 4, percent: 30, message: 'Header master valid. Menyiapkan mapping Branch, Product, Store, Rule, dan Periode...' });
    var branchMap = getActiveBranchMapV2_(ss);
    var targetParsed = parseTargetV2_(payload.targetRows2D);
    var targetLookup = buildTargetLookup_(targetParsed.items);
    var tokoMap = parseRekapTokoV2_(rekapTokoRows);
    var tokoNameIndex = buildRekapTokoNameIndexV14_(tokoMap);
    var itemMap = parseRekapItemV2_(rekapItemRows);
    var ruleSet = buildRuleSetV16_(ruleCategoryRows, ruleTagRows, rulePromoParamRows, ruleBuyerRows, adjustRowsV16);
    var periodeLookup = parsePeriodeNPlusV3_(periodeRows);
    if (!periodeLookup[promo]) throw new Error('Jenis Promo "' + promo + '" tidak ditemukan pada master PERIODE N+.');
    setCalculationProgress_(progressProjectId, { status: 'RUNNING', stage: 'PERIOD_CONFIG', stageIndex: 5, percent: 35, message: 'Jenis Promo ' + promo + ' ditemukan. Memvalidasi konfigurasi periode dan durasi promo...' });
    var durationRule = getPromoDurationRuleV2_(periodeLookup, promo);
    var promoDurationDays = inclusiveDaysV2_(projectStart, projectEnd);
    var promoDurationValid = null;
    var promoDurationRuleText = durationRule && durationRule.promoRaw ? durationRule.promoRaw : '';
    if (durationRule && durationRule.promoMinDays !== null && durationRule.promoMaxDays !== null && promoDurationDays !== null) {
      promoDurationValid = promoDurationDays >= durationRule.promoMinDays && promoDurationDays <= durationRule.promoMaxDays;
    }
    var warnings = (targetParsed.warnings || []).slice();
    var ingested = [];
    var rawFileTotal = payload.rawFilesPayload.length;
    payload.rawFilesPayload.forEach(function (f, rawIndex) {
      setCalculationProgress_(progressProjectId, {
        status: 'RUNNING', stage: 'RAW_INGEST', stageIndex: 6,
        percent: 36 + Math.round(((rawIndex + 1) / Math.max(rawFileTotal, 1)) * 8),
        message: 'Memproses RAW ' + (rawIndex + 1) + '/' + rawFileTotal + ': ' + String(f.fileName || '-'),
        processed: rawIndex + 1, total: rawFileTotal
      });
      if (f.rawHtmlText) ingested.push(ingestRawFile_(f.rawHtmlText, f.fileName));
      else ingested.push(ingestRawGrid_(f.rows2D, f.fileName));
    });
    var merged = mergeRawFiles_(ingested);

    // V17: Range Sales is computed project-wide from SPD, NOT copied from RAW / REKAP TOKO.
    // The original value remains available in sourceRangeSales/masterRangeSales for audit.
    var rangeSales402020 = buildRangeSales402020V17_(merged.records);
    merged.records.forEach(function (r) {
      var rangeKey = normV2_(r.branch) + '||' + normV2_(r.store);
      var rangeInfo = rangeSales402020.map[rangeKey];
      r.rangeSales = rangeInfo ? rangeInfo.rangeSales : 'UNCLASSIFIED';
      r.rangeSalesRank = rangeInfo ? rangeInfo.rank : '';
      r.rangeSalesMethod = rangeInfo ? rangeInfo.method : 'SPD_40_40_20';
    });
    if (rangeSales402020.missingSpdStores > 0) {
      warnings.push({
        level: 'error',
        title: 'SPD missing untuk Range Sales',
        detail: rangeSales402020.missingSpdStores + ' store tidak memiliki SPD numerik sehingga Range Sales 40/40/20 tidak dapat ditentukan.'
      });
    }
    warnings.push({
      level: 'info',
      title: 'Range Sales SPD 40/40/20',
      detail: 'HIGH ' + rangeSales402020.highCount + ' store • MIDDLE ' + rangeSales402020.middleCount + ' store • LOW ' + rangeSales402020.lowCount + ' store.'
    });

    setCalculationProgress_(progressProjectId, { status: 'RUNNING', stage: 'GROUPING', stageIndex: 6, percent: 46, message: 'RAW digabung. Range Sales 40/40/20 dihitung dari SPD lalu record dikelompokkan Branch + PLU...', processed: merged.records.length, total: merged.records.length });

    var groups = {};
    merged.records.forEach(function (r) {
      var rawBranch = normV2_(r.branch);
      r.branch = rawBranch;
      r.store = normV2_(r.store);
      r.plu = String(r.plu || '').trim();
      var key = rawBranch + '||' + r.plu;
      if (!groups[key]) groups[key] = [];
      groups[key].push(r);
    });

    var finalRecords = [], partials = [], seenBranchTarget = {};
    var classificationWarnedV14 = {};
    var missingStores = 0, missingPlu = 0, missingProductMaster = 0, missingC2 = 0, missingTargetOgm = 0,
      badTq = 0, badAsq = 0, missingPeriod = 0, negativeFinal = 0, param2Confirm = 0, ruleConflictRecords = 0;

    var groupKeys = Object.keys(groups);
    var groupTotal = groupKeys.length;
    var progressEvery = Math.max(1, Math.floor(groupTotal / 40));
    groupKeys.forEach(function (key, groupIndex) {
      var group = groups[key];
      var plu = group[0].plu;
      var rawBranch = group[0].branch;
      if (groupIndex === 0 || groupIndex === groupTotal - 1 || groupIndex % progressEvery === 0) {
        var calcPct = 48 + Math.round(((groupIndex + 1) / Math.max(groupTotal, 1)) * 38);
        setCalculationProgress_(progressProjectId, {
          status: 'RUNNING', stage: 'CALCULATING', stageIndex: 6, percent: calcPct,
          message: 'Menghitung N+, klasifikasi, periode, dan anomaly • Branch ' + rawBranch + ' • PLU ' + plu,
          branch: rawBranch, plu: plu, processed: groupIndex + 1, total: groupTotal
        });
      }
      var targetBranch = branchMap[rawBranch] || rawBranch;
      var targetItem = targetLookup[plu];
      var item = itemMap[plu] || null;
      var branchTargetInfo = branchTargetQtyV2_(group);
      var branchTargetQty = branchTargetInfo.value;

      group.forEach(function (r) {
        r.rawBranch = rawBranch;
        r.targetBranch = targetBranch;
        r.targetItem = targetItem;
        r.c2 = targetItem ? targetItem.c2 : null;
        r.buyer = item ? item.buyerHo : (targetItem ? targetItem.buyer : '');
        r.kategori = item ? item.kategori : '';
        r.subKategori = item ? item.subKategori : '';
        r.divisi = item ? item.divisi : '';
        r.prinsipal = item ? item.prinsipal : '';
        var productMasterComplete = !!(item && normV2_(item.kategori) && normV2_(item.divisi) && normV2_(item.buyerHo));
        r.productMasterFound = item ? (productMasterComplete ? 'YES' : 'INCOMPLETE') : 'NO';
        r.tag = targetItem ? targetItem.tagByBranch[targetBranch] : '';
        r.targetOgm = targetItem ? targetItem.targetOgmByBranch[targetBranch] : null;
      });
      if (!targetItem) { missingPlu += group.length; warnings.push({ level: 'error', title: 'PLU tidak ditemukan di Target', detail: 'PLU ' + plu + ' tidak ditemukan di Target.' }); }
      if (!item) {
        missingProductMaster += group.length;
        warnings.push({ level: 'error', title: 'PLU tidak ditemukan di REKAP ITEM', detail: 'PLU ' + plu + ' tidak memiliki product master Kategori/Divisi/Buyer.' });
      } else if (!normV2_(item.kategori) || !normV2_(item.divisi) || !normV2_(item.buyerHo)) {
        missingProductMaster += group.length;
        warnings.push({ level: 'error', title: 'REKAP ITEM tidak lengkap', detail: 'PLU ' + plu + ' ditemukan tetapi Kategori/Divisi/Buyer belum lengkap untuk rule engine.' });
      }
      if (targetItem && (targetItem.targetOgmByBranch[targetBranch] === undefined || targetItem.targetOgmByBranch[targetBranch] === null)) { missingTargetOgm += group.length; warnings.push({ level: 'error', title: 'Target OGM missing', detail: rawBranch + ' -> ' + targetBranch + ' / PLU ' + plu + ' tidak memiliki Target OGM yang valid pada Target.' }); }
      if (!targetItem || targetItem.c2 === null || targetItem.c2 === undefined) missingC2 += group.length;
      if (branchTargetInfo.invalid > 0) warnings.push({ level: 'error', title: 'Target Qty source invalid', detail: 'PLU ' + plu + ' / Branch ' + rawBranch + ' memiliki ' + branchTargetInfo.invalid + ' Target Qty source kosong/tidak valid.' });
      if (branchTargetInfo.inconsistent) warnings.push({
        level: 'warning',
        title: 'Target Qty Branch tidak konsisten',
        detail: 'PLU ' + plu + ' / Branch ' + rawBranch +
          ' memiliki lebih dari satu nilai Target Qty (' + branchTargetInfo.uniqueValues.join(', ') +
          '). Sistem memakai nilai pertama ' + branchTargetQty +
          ' sebagai Target Branch. Periksa RAW karena seharusnya nilainya sama di seluruh store.'
      });

      var calc = calcBranchPluV2_(group);
      // V16 LOWER BOUND: preserve the formula result, then evaluate the promo-specific
      // minimum as a Branch+PLU group against Target Qty. This is the only automatic
      // N+ change introduced by the new anomaly-review flow.
      var lowerTargetQtyV16 = resolveTargetQtyForLowerV16_(group, branchTargetQty);
      var lowerResultV16 = applyLowerBoundV16_(calc.records, promo, lowerTargetQtyV16);
      var totalQty = calc.records.reduce(function (s, r) { return s + (Number(r.nPlusFinal) || 0); }, 0);
      var targetOgm = targetItem ? targetItem.targetOgmByBranch[targetBranch] : null;
      var gap = targetOgm === null || targetOgm === undefined ? null : Number(targetOgm) - totalQty;
      var deviasi = branchTargetQty !== null && Number(branchTargetQty) !== 0 ? (totalQty - Number(branchTargetQty)) / Number(branchTargetQty) : null;
      var classificationPartial = { totalTitip: 0, totalReguler: 0, unclassified: 0, maxNPlus: null, minNPlus: null };

      calc.records.forEach(function (r) {
        var cls = tokoMap[rawBranch + '||' + normV2_(r.store)] || tokoMap[targetBranch + '||' + normV2_(r.store)];
        if (!cls) {
          missingStores++;
          r.distributionType = DISTRIBUTION_UNCLASSIFIED;
        } else {
          var area = normV2_(cls.statusAreaToko);
          r.distributionType = area.indexOf('TITIP') >= 0 ? DISTRIBUTION_TITIP : area.indexOf('NASIONAL') >= 0 ? DISTRIBUTION_NASIONAL : DISTRIBUTION_UNCLASSIFIED;
          r.masterAreaToko = cls.statusAreaToko || '';
          r.masterRangeSales = cls.rangeSales || '';
          if (r.distributionType === DISTRIBUTION_UNCLASSIFIED) missingStores++;
        }

        if (r.distributionType === DISTRIBUTION_UNCLASSIFIED) {
          var diagKeyV14 = rawBranch + '||' + normV2_(r.store) + '||' + normalizeStoreNameV14_(r.namaStore);
          var diagV14 = diagnoseStoreClassificationV14_({
            branch: rawBranch, targetBranch: targetBranch, kdStore: r.store, namaStore: r.namaStore,
            distributionType: DISTRIBUTION_UNCLASSIFIED
          }, tokoMap, tokoNameIndex, branchMap);
          r.classificationSource = 'REKAP TOKO: ' + diagV14.code;
          if (!classificationWarnedV14[diagKeyV14]) {
            classificationWarnedV14[diagKeyV14] = true;
            warnings.push({
              level: 'warning',
              title: 'Classification ' + diagV14.label,
              detail: diagV14.detail
            });
          }
        } else {
          r.classificationSource = 'REKAP TOKO';
        }

        var periodRangeSales = normalizeRangeSalesV17_(r.rangeSales);
        var winNas = resolveWindowV3_(periodeLookup, promo, periodRangeSales, DISTRIBUTION_NASIONAL, projectStart);
        var winTitip = resolveWindowV3_(periodeLookup, promo, periodRangeSales, DISTRIBUTION_TITIP, projectStart);
        var selectedWin = r.distributionType === DISTRIBUTION_TITIP ? winTitip :
          (r.distributionType === DISTRIBUTION_NASIONAL ? winNas : null);
        if (!selectedWin) {
          missingPeriod++;
          r.calcWindow = { nas: winNas, titip: winTitip, selected: null };
        } else r.calcWindow = { nas: winNas, titip: winTitip, selected: selectedWin };

        var formulaOriginalV16 = Math.max(0, roundNPlusV2_(
          r.formulaNPlusFinalV16 === undefined ? r.nPlusFinal : r.formulaNPlusFinalV16
        ));
        var n = Math.max(0, roundNPlusV2_(r.nPlusFinal));
        r.nPlusFinal = n;
        r.nPlusCalculated = n;
        r.nPlusAdjusted = n;
        r.originalNPlusFinal = formulaOriginalV16;
        r.preSndNPlusFinal = n;

        var anomaly = evaluateRuleV16_(ruleSet, r, promo);
        r.anomaly = anomaly.ruleMatched || '';
        r.ruleMatched = anomaly.ruleMatched || '';
        r.ruleExplanation = anomaly.explanation.join(' | ');
        r.ruleBounds = anomaly.bounds;
        r.staticFlags = anomaly.staticFlags;
        r.status = anomaly.status === 'NEED_REVIEW' ? 'NEED REVIEW' :
          anomaly.status === 'CONFIRMATION_REQUIRED' ? 'CONFIRMATION REQUIRED' :
          anomaly.status === 'EXCEPTION' ? 'EXCEPTION' :
          anomaly.status === 'WARNING' ? 'WARNING' : 'NORMAL';
        if ((anomaly.staticFlags || []).some(function (x) { return x.code === 'RULE_CONFLICT'; })) ruleConflictRecords++;
       var rawTq = r.sourceTargetQty;
       var rawTqText = rawTq === null || rawTq === undefined ? '' : String(rawTq).trim();
       if (rawTqText === '') badTq++;
       else if (rawTqText !== '-' && !Number.isFinite(Number(String(rawTqText).replace(/,/g, '')))) badTq++;
       var rawAsq = r.sourceAsq;
       var rawAsqText = rawAsq === null || rawAsq === undefined ? '' : String(rawAsq).trim();
       if (rawAsqText !== '-' && rawAsqText !== '' && !Number.isFinite(Number(String(rawAsqText).replace(/,/g, '')))) badAsq++;
        if (Number(r.nPlusFinal) < 0) negativeFinal++;
        if (r.distributionType === DISTRIBUTION_TITIP) classificationPartial.totalTitip += n;
        else if (r.distributionType === DISTRIBUTION_NASIONAL) classificationPartial.totalReguler += n;
        else classificationPartial.unclassified += n;
        classificationPartial.maxNPlus = classificationPartial.maxNPlus === null ? n : Math.max(classificationPartial.maxNPlus, n);
        classificationPartial.minNPlus = classificationPartial.minNPlus === null ? n : Math.min(classificationPartial.minNPlus, n);
        finalRecords.push({
          recordId: rawBranch + '_' + normV2_(r.store) + '_' + plu,
          branch: rawBranch,
          kdStore: normV2_(r.store),
          namaStore: r.namaStore,
          plu: plu,
          product: targetItem ? targetItem.descp : (item ? item.descp : ''),
          rangeSales: r.rangeSales, jenis: r.jenis, type: r.type, spd: r.spd, hk: r.hk, tanggalBuka: r.tanggalBuka,
          asq: r.asq, contAsqPct: r.contAsqPct,
          targetQtyCabang: branchTargetQty === null ? '' : branchTargetQty,
          targetQtyToko: r.targetQty,
          nPlusContrib: r.nPlusByContrib,
          matrixNPlus: r.matrixNPlus,
          deviasiPct: deviasi === null ? '' : deviasi,
          gap: gap === null ? '' : gap,
          c2: r.c2,
          nPlusCalculated: n, nPlusFinal: n, nPlusAdjusted: n, originalNPlusFinal: formulaOriginalV16, preSndNPlusFinal: n,
          adjustment: 0,
          status: r.status,
          anomaly: (anomaly.staticFlags || []).map(function (x) { return x.label || x.code || ''; }).filter(Boolean).join(' | '),
          isWhAllocation: 'NO', adjustmentReason: '',
          formulaVersion: FORMULA_VERSION_V2, ruleVersion: RULE_VERSION_V2,
          updatedAt: nowIso_(), updatedBy: '',
          distributionType: r.distributionType,
          nPlusAfterReview: n, nPlusAfterSND: '', reviewStatus: r.status === 'NORMAL' ? 'NOT_REVIEWED' : 'PENDING', sndAction: '', sndMatchStatus: '',
          ruleBoundsJson: JSON.stringify(anomaly.bounds || {}), staticFlagsJson: JSON.stringify(anomaly.staticFlags || []),
          ruleMatched: anomaly.ruleMatched || '', ruleExplanation: anomaly.explanation.join(' | '), targetOgm: targetOgm,
          calculationWindowNasStart: r.calcWindow && r.calcWindow.nas ? r.calcWindow.nas.startDate : '',
          calculationWindowNasEnd: r.calcWindow && r.calcWindow.nas ? r.calcWindow.nas.endDate : '',
          calculationWindowTitipStart: r.calcWindow && r.calcWindow.titip ? r.calcWindow.titip.startDate : '',
          calculationWindowTitipEnd: r.calcWindow && r.calcWindow.titip ? r.calcWindow.titip.endDate : '',
          calculationWindowPromo: promo,
          sourceRangeSales: r.sourceRangeSales, sourceJenis: r.sourceJenis, sourceType: r.sourceType, sourceSpd: r.sourceSpd, sourceHk: r.sourceHk, sourceTanggalBuka: r.sourceTanggalBuka,
          sourceAsq: r.sourceAsq, sourceContAsqPct: r.sourceContAsqPct, sourceTargetQty: r.sourceTargetQty,
          classificationSource: r.classificationSource,
          buyer: r.buyer || '', kategori: r.kategori || '', subKategori: r.subKategori || '',
          divisi: r.divisi || '', prinsipal: r.prinsipal || '', tag: r.tag || '',
          targetBranch: targetBranch, masterRangeSales: r.masterRangeSales || '', masterAreaToko: r.masterAreaToko || '',
          calculationWindowStart: r.calcWindow && r.calcWindow.selected ? r.calcWindow.selected.startDate : '',
          calculationWindowEnd: r.calcWindow && r.calcWindow.selected ? r.calcWindow.selected.endDate : '',
          periodRuleKey: r.calcWindow && r.calcWindow.selected ? r.calcWindow.selected.ruleKey : '',
          productMasterFound: r.productMasterFound || 'NO',
          rangeSalesRank: r.rangeSalesRank === undefined ? '' : r.rangeSalesRank,
          rangeSalesMethod: r.rangeSalesMethod || 'SPD_40_40_20',
          branchStats: calc.branchStats
        });
      });
      partials.push({
        plu: plu, deskripsi: targetItem ? targetItem.descp : '', c2: targetItem ? targetItem.c2 : null,
        branch: rawBranch, targetBranch: targetBranch, targetOgmBranch: targetOgm,
        targetOgmTotal: targetItem && targetItem.total !== '' && targetItem.total !== '-' ? Number(targetItem.total) : null,
        targetQtyBranch: branchTargetQty, totalTitip: classificationPartial.totalTitip, totalReguler: classificationPartial.totalReguler, unclassified: classificationPartial.unclassified,
        maxNPlus: classificationPartial.maxNPlus, minNPlus: classificationPartial.minNPlus
      });
    });

    setCalculationProgress_(progressProjectId, { status: 'RUNNING', stage: 'VALIDATION', stageIndex: 7, percent: 91, message: 'Kalkulasi selesai. Menjalankan final validation dan pengecekan blocking issue...', processed: finalRecords.length, total: finalRecords.length });
    var validations = buildValidationV2_({
      targetItems: targetParsed.items.length, rawCount: merged.records.length, duplicates: merged.duplicates,
      missingStores: missingStores, missingPlu: missingPlu, missingProductMaster: missingProductMaster,
      missingC2: missingC2, missingTargetOgm: missingTargetOgm, badTargetQty: badTq, badAsq: badAsq,
      missingPeriod: missingPeriod, negativeFinal: negativeFinal, param2Confirm: param2Confirm,
      ruleConflicts: (ruleSet.conflicts || []).length,
      promoDurationDays: promoDurationDays, promoDurationValid: promoDurationValid,
      promoDurationRule: promoDurationRuleText || 'tidak ditentukan',
      missingRangeSalesStores: rangeSales402020.missingSpdStores,
      highRangeStores: rangeSales402020.highCount, middleRangeStores: rangeSales402020.middleCount, lowRangeStores: rangeSales402020.lowCount
    });
    warnings = warnings.concat(merged.warnings || []);
    setCalculationProgress_(progressProjectId, { status: 'RUNNING', stage: 'CONSOLIDATION', stageIndex: 8, percent: 96, message: 'Menyusun ALL Summary serta hasil Nasional / Titip...' });
    var allSummaryResult = aggregateAllSummary_(partials);

    // V17: persist the normalized source payload so Run/Recalculate can work
    // after the browser is closed without asking the user to re-upload TARGET/RAW.
    if (progressProjectId) {
      try {
        saveCalculationSourceSnapshotV17_(ss, progressProjectId, {
          targetRows2D: payload.targetRows2D,
          rawFilesPayload: payload.rawFilesPayload,
          sourceVersion: 'CALC_SOURCE_V17'
        });
      } catch (sourceSnapshotErr) {
        warnings.push({ level: 'warning', title: 'Calculation source archive', detail: 'Calculation berhasil, tetapi source snapshot tidak dapat diperbarui: ' + (sourceSnapshotErr.message || sourceSnapshotErr) });
      }
    }

    setCalculationProgress_(progressProjectId, { status: 'COMPLETED', stage: 'COMPLETED', stageIndex: 9, percent: 100, message: 'Calculation selesai. Hasil siap direview dan disimpan.', processed: finalRecords.length, total: finalRecords.length });
    return jsonSafeForClient_({
      success: true, records: finalRecords, warnings: warnings, duplicates: merged.duplicates,
      allPartials: partials, allSummary: allSummaryResult, branches: targetParsed.branches,
      validationResults: validations,
      meta: { promoType: promo, targetItems: targetParsed.items.length, rawCount: merged.records.length,
        missingStores: missingStores, missingPlu: missingPlu, missingProductMaster: missingProductMaster,
        missingC2: missingC2, missingTargetOgm: missingTargetOgm, missingPeriod: missingPeriod,
        ruleConflicts: ruleConflictRecords,
        masterRuleConflictsTotal: (ruleSet.conflicts || []).length,
        promoDurationDays: promoDurationDays, promoDurationValid: promoDurationValid,
        rangeSalesMethod: 'SPD_40_40_20', rangeSalesHighStores: rangeSales402020.highCount,
        rangeSalesMiddleStores: rangeSales402020.middleCount, rangeSalesLowStores: rangeSales402020.lowCount,
        rangeSalesMissingSpdStores: rangeSales402020.missingSpdStores,
        blockingValidationCount: validations.filter(function (x) { return x.level === 'error'; }).length }
    });
  } catch (err) {
    setCalculationProgress_(progressProjectId, { status: 'FAILED', stage: 'FAILED', percent: 100, message: 'Calculation gagal: ' + (err && err.message ? err.message : String(err)), error: err && err.message ? err.message : String(err) });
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
  var sh = ensureRecordSchema_(ss, projectId);
  var info = rowObjByRecordHeaderV2_(sh), out = [];
  info.rows.forEach(function (x) { if (x.id) out.push(recordRowToObject_(info.map, x.values)); });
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

function recomputeProjectSummary_(ss, projectId) {
  try {
    var found = findProjectRow_(ss, projectId);
    var sh = ensureRecordSchema_(ss, projectId), info = rowObjByRecordHeaderV2_(sh), rows = info.rows;
    var summary = {totalRecords:0,totalStore:0,totalPLU:0,totalBranch:0,normal:0,needReview:0,adjusted:0,finalized:0,reviewProgress:0,nPlusCalculated:0,nPlusFinal:0,nPlusChange:0,nationalRecords:0,titipRecords:0,unclassifiedRecords:0,finalizationProgress:0,targetOgmReady:true,rawComplete:true,calculationComplete:false,allReady:false,classificationComplete:true,validationBlockingCount:0,unresolvedAnomalyCount:0,adjustmentCount:0,resumeGeneratedAt:found&&found.data?found.data.resumeGeneratedAt||'':'',exportGeneratedAt:found&&found.data?found.data.exportGeneratedAt||'':''};
    if (!rows.length) { summary.derivedStatus='DRAFT'; return summary; }
    var stores={},plus={},branches={};
    rows.forEach(function(x){
      var r=recordRowToObject_(info.map,x.values); summary.totalRecords++;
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
      if(r.targetOgm===''||r.targetOgm===null||r.targetOgm===undefined||!Number.isFinite(Number(r.targetOgm))){summary.targetOgmReady=false;summary.validationBlockingCount++;}
      if(r.branch===''||r.kdStore===''||r.plu===''){summary.rawComplete=false;summary.validationBlockingCount++;}
      var rawTq=r.sourceTargetQty===undefined?r.targetQtyToko:r.sourceTargetQty, tqText=rawTq==null?'':String(rawTq).trim();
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
    var fp=findProjectRow_(ss,projectId),sndStatus=fp&&fp.data?String(fp.data.sndStatus||''):'',consolidationStatus=fp&&fp.data?String(fp.data.consolidationStatus||''):'',resumeStatus=fp&&fp.data?String(fp.data.resumeStatus||''):'';
    var sndRollup=computeSndRollup_(ss,projectId),sndDone=sndStatus==='PROCESSED'||sndStatus==='NOT_REQUIRED';
    summary.allReady=summary.calculationComplete&&consolidationStatus==='COMPLETED';
    summary.finalizationProgress=[summary.targetOgmReady,summary.rawComplete,summary.calculationComplete,summary.allReady,summary.classificationComplete,summary.unresolvedAnomalyCount===0,sndDone&&sndRollup.unmatched===0&&sndRollup.duplicate===0&&sndRollup.conflict===0,resumeStatus==='READY'].filter(Boolean).length*100/8;
    summary.derivedStatus=deriveProjectStageV2_(fp?fp.data:{},summary);
    return summary;
  }catch(err){Logger.log('recomputeProjectSummaryV2 :: '+err.message);return{totalRecords:0,derivedStatus:'DRAFT'};}
}

function deriveProjectStageV2_(projectRow, summary) {
  if (!summary || !summary.totalRecords) return 'DRAFT';
  if (String(projectRow.finalStatus || '') === 'EXPORTED') return 'EXPORTED';
  if (String(projectRow.finalStatus || '') === 'LOCKED') return 'FINALIZED';
  if (String(projectRow.resumeStatus || '') === 'READY' && summary.targetOgmReady && summary.classificationComplete && summary.unresolvedAnomalyCount === 0) return 'READY_TO_FINALIZE';
  if (String(projectRow.resumeStatus || '') === 'READY') return 'RESUME_READY';
  if (String(projectRow.sndStatus || '') === 'PROCESSED' || String(projectRow.sndStatus || '') === 'NOT_REQUIRED') return 'SND_PROCESSED';
  if (summary.adjustmentCount > 0) return 'PARTIALLY_ADJUSTED';
  if (summary.classificationComplete && summary.allReady) return 'IN_REVIEW';
  if (summary.allReady) return 'ALL_READY';
  if (summary.calculationComplete) return 'CALCULATED';
  return 'INPUT_READY';
}

function updateProjectRowV2_(ss, projectId, patch, user) {
  var found = findProjectRow_(ss, projectId);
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
      return committed || { success:false, message:'Metadata Consolidation gagal disimpan.' };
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

function writeResumeBranchSheetV2_(ss, projectId, user) {
  var sh = ensureRecordSchema_(ss, projectId), info = rowObjByRecordHeaderV2_(sh);
  var byBranchPlu = {}, titip = {};
  info.rows.forEach(function (x) {
    var r = recordRowToObject_(info.map, x.values);
    var branch = String(r.branch || '').trim(), plu = String(r.plu || '').trim();
    if (!branch || !plu) return;
    var afterSnd = r.nPlusAfterSND === '' || r.nPlusAfterSND === undefined ? (r.nPlusAdjusted === '' || r.nPlusAdjusted === undefined ? r.nPlusCalculated : r.nPlusAdjusted) : r.nPlusAfterSND;
    afterSnd = roundNPlusV2_(afterSnd);
    var key = branch + '||' + plu;
    if (!byBranchPlu[key]) byBranchPlu[key] = { branch: branch, plu: plu, descp: r.product || '', postSndNPlusFinal: 0, targetOgm: r.targetOgm, c2: r.c2 };
    byBranchPlu[key].postSndNPlusFinal += afterSnd;
    if (normV2_(r.distributionType) === DISTRIBUTION_TITIP) {
      var tk = branch + '||' + plu;
      if (!titip[tk]) titip[tk] = { branch: branch, plu: plu, descp: r.product || '', postSndNPlusFinal: 0 };
      titip[tk].postSndNPlusFinal += afterSnd;
    }
  });
  var rows = [['SECTION', 'BRANCH', 'PLU', 'DESCP', 'POST-SND N+ FINAL', 'TARGET OGM', 'C2']];
  Object.keys(byBranchPlu).sort().forEach(function (k) { var x = byBranchPlu[k]; rows.push(['BRANCH', x.branch, x.plu, x.descp, roundNPlusV2_(x.postSndNPlusFinal), x.targetOgm == null ? '' : x.targetOgm, x.c2 == null ? '' : x.c2]); });
  rows.push([]); rows.push(['TOKO TITIP']);
  rows.push(['SECTION', 'BRANCH', 'PLU', 'DESCP', 'POST-SND N+ FINAL']);
  Object.keys(titip).sort().forEach(function (k) { var x = titip[k]; rows.push(['TOKO TITIP', x.branch, x.plu, x.descp, roundNPlusV2_(x.postSndNPlusFinal)]); });
  var resumeSheetName = projectOutputSheetNameV2_('RESUME', projectId);
  var out = findSheetV2_(ss, resumeSheetName) || ss.insertSheet(resumeSheetName);
  if (out.getMaxColumns() < 7) out.insertColumnsAfter(out.getMaxColumns(), 7 - out.getMaxColumns());
  if (out.getMaxRows() < rows.length) out.insertRowsAfter(out.getMaxRows(), rows.length - out.getMaxRows());
  out.getRange(1, 1, out.getMaxRows(), Math.max(7, out.getLastColumn())).clearContent();
  out.getRange(1, 1, rows.length, 7).setValues(rows.map(function (r) { var a = (r || []).slice(0,7); while(a.length<7)a.push(''); return a; }));
  out.setFrozenRows(1);
  return { sheetName: out.getName(), rowCount: rows.length, generatedAt: nowIso_() };
}

function getResumeBranchSummary(projectId) {
  try {
    var ss = getDb_();
    var info = getProjectRecordsV2_(ss, projectId), by = {};
    info.rows.forEach(function (r) {
      var branch = String(r.branch || '').trim(); if (!branch) return;
      if (!by[branch]) by[branch] = { branch: branch, storeSet: {}, totalPLU: 0, nPlusCalculated: 0, nPlusAfterReview: 0, nPlusAfterSND: 0 };
      var b = by[branch]; b.storeSet[String(r.kdStore || '')] = true; b.totalPLU++;
      var calc = Number(r.nPlusCalculated) || 0;
      var review = r.nPlusAfterReview === '' || r.nPlusAfterReview === undefined ? calc : Number(r.nPlusAfterReview) || 0;
      var snd = r.nPlusAfterSND === '' || r.nPlusAfterSND === undefined ? review : Number(r.nPlusAfterSND) || 0;
      b.nPlusCalculated += calc; b.nPlusAfterReview += review; b.nPlusAfterSND += snd;
    });
    var branches = Object.keys(by).sort().map(function (k) { var b=by[k]; return { branch:b.branch,totalStore:Object.keys(b.storeSet).length,totalPLU:b.totalPLU,nPlusCalculated:b.nPlusCalculated,nPlusAfterReview:b.nPlusAfterReview,nPlusAfterSND:b.nPlusAfterSND,nPlusFinal:b.nPlusAfterSND,adjustmentImpact:b.nPlusAfterSND-b.nPlusCalculated }; });
    return { success: true, branches: jsonSafeForClient_(branches) };
  } catch (err) { return friendlyError_('getResumeBranchSummaryV2', err); }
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

function buildFinalizationDiagnosticsV12_(ss, projectId) {
  var found = findProjectRow_(ss, projectId);
  var row = found ? found.data : {};
  var data = getProjectRecordsV2_(ss, projectId);
  var rows = data.rows || [];
  var d = {
    totalRecords: rows.length,
    targetMissingRecords: 0, targetMissingPlu: {},
    rawIdentityMissing: 0, targetQtyInvalid: 0, asqInvalid: 0,
    calculationMissingRecords: 0,
    unclassifiedRecords: 0, unclassifiedStores: {},
    unresolvedAnomalyCount: 0,
    adjustedDecisionCount: 0, adjustmentPendingCount: 0,
    negativeNPlus: 0, staticFlagsInvalid: 0, c2Missing: 0,
    ruleUnknown: 0, ruleConflict: 0, productMasterMissing: 0, periodMissing: 0,
    snd: computeSndRollup_(ss, projectId),
    sndStatus: String(row.sndStatus || ''),
    resumeStatus: String(row.resumeStatus || ''),
    consolidationStatus: String(row.consolidationStatus || '')
  };

  rows.forEach(function(r) {
    var targetMissing = r.targetOgm === '' || r.targetOgm === null || r.targetOgm === undefined || !Number.isFinite(Number(r.targetOgm));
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

function computeFinalizationChecklistV2_(ss, projectId) {
  var found = findProjectRow_(ss, projectId), row = found ? found.data : {};
  var d = buildFinalizationDiagnosticsV12_(ss, projectId);
  var sndDone = d.sndStatus === 'PROCESSED' || d.sndStatus === 'NOT_REQUIRED';
  var checklist = [
    {
      key:'target', label:'Target OGM tersedia', met:d.targetMissingRecords === 0,
      detail:d.targetMissingRecords === 0 ? 'Semua record memiliki Target OGM numerik.' : (d.targetMissingRecords + ' record / ' + d.targetMissingPluCount + ' PLU belum memiliki Target OGM numerik.'),
      actionKey:'validation', actionLabel:'Lihat Data Quality'
    },
    {
      key:'raw', label:'RAW lengkap', met:d.totalRecords > 0 && d.rawIssueCount === 0,
      detail:d.rawIssueCount === 0 && d.totalRecords > 0 ? 'Identity store, Target Qty, dan ASQ source lolos pengecekan.' : ('Identity missing ' + d.rawIdentityMissing + ' • Target Qty invalid ' + d.targetQtyInvalid + ' • ASQ invalid ' + d.asqInvalid + '.'),
      actionKey:'validation', actionLabel:'Lihat RAW Issue'
    },
    {
      key:'calculation', label:'Calculation selesai', met:d.totalRecords > 0 && d.calculationMissingRecords === 0,
      detail:d.totalRecords > 0 && d.calculationMissingRecords === 0 ? (d.totalRecords + ' record mempunyai N+ Calculated.') : (d.calculationMissingRecords + ' record belum mempunyai hasil N+ Calculated.'),
      actionKey:'calculation', actionLabel:'Buka Calculation'
    },
    {
      key:'all', label:'ALL berhasil', met:d.consolidationStatus === 'COMPLETED',
      detail:d.consolidationStatus === 'COMPLETED' ? 'Consolidation ALL sudah berhasil dibuat.' : 'Run Consolidation belum selesai atau belum dijalankan.',
      actionKey:'consolidation', actionLabel:'Buka Consolidation'
    },
    {
      key:'classification', label:'Classification Nasional/Titip lengkap', met:d.unclassifiedRecords === 0 && d.totalRecords > 0,
      detail:d.unclassifiedRecords === 0 && d.totalRecords > 0 ? 'Semua store sudah terklasifikasi sebagai Nasional atau Titip.' : (d.unclassifiedRecords + ' record dari ' + d.unclassifiedStoreCount + ' store masih UNCLASSIFIED.'),
      actionKey:'unclassified', actionLabel:'Lihat Unclassified'
    },
    {
      key:'anomaly', label:'Anomaly sudah direview', met:d.unresolvedAnomalyCount === 0,
      detail:d.unresolvedAnomalyCount === 0 ? 'Tidak ada anomaly yang masih menunggu keputusan review.' : (d.unresolvedAnomalyCount + ' anomaly masih menunggu keputusan analyst.'),
      actionKey:'review_anomaly', actionLabel:'Buka Review'
    },
    {
      key:'adjustment', label:'Adjustment selesai / tidak ada adjustment pending', met:d.adjustmentPendingCount === 0,
      detail:d.adjustmentPendingCount > 0 ? (d.adjustmentPendingCount + ' record berstatus ADJUSTED belum memiliki nilai After Adjust atau alasan adjustment.') : (d.adjustedDecisionCount > 0 ? (d.adjustedDecisionCount + ' adjustment sudah lengkap dengan nilai dan alasan.') : 'Tidak ada adjustment yang pending. Anomaly yang valid boleh diselesaikan tanpa mengubah N+.'),
      actionKey:'review_adjustment', actionLabel:'Lihat Adjustment'
    },
    {
      key:'snd', label:'SND feedback sudah diproses bila diperlukan', met:sndDone,
      detail:sndDone ? ('SND status: ' + d.sndStatus + '.') : 'Belum diproses. Upload feedback SND atau tandai Tidak Perlu SND bila memang tidak dibutuhkan.',
      actionKey:'snd', actionLabel:'Buka SND Feedback'
    },
    {
      key:'snd_conflict', label:'SND tidak memiliki unresolved match issue', met:sndDone && d.sndIssueCount === 0,
      detail:sndDone && d.sndIssueCount === 0 ? 'Tidak ada unmatched, duplicate, atau conflict pada SND.' : ('Unmatched ' + Number(d.snd.unmatched || 0) + ' • Duplicate ' + Number(d.snd.duplicate || 0) + ' • Conflict ' + Number(d.snd.conflict || 0) + '.'),
      actionKey:'snd', actionLabel:'Periksa Matching'
    },
    {
      key:'resume', label:'Resume Branch berhasil', met:d.resumeStatus === 'READY',
      detail:d.resumeStatus === 'READY' ? 'Resume Branch final sudah dibuat dan dikonfirmasi.' : (sndDone ? 'Resume Branch belum di-generate / dikonfirmasi.' : 'Menunggu SND selesai sebelum Resume Branch dapat dibuat.'),
      actionKey:'resume', actionLabel:'Buka Resume Branch'
    },
    {
      key:'blocking', label:'Tidak ada blocking issue tambahan', met:d.additionalBlockingIssueCount === 0,
      detail:d.additionalBlockingIssueCount === 0 ? 'Tidak ada blocker tambahan dari C2, rule, product master, periode, atau nilai N+.' : ('N+ negatif ' + d.negativeNPlus + ' • C2 missing ' + d.c2Missing + ' • Rule unknown ' + d.ruleUnknown + ' • Rule conflict ' + d.ruleConflict + ' • Product master missing ' + d.productMasterMissing + ' • Periode missing ' + d.periodMissing + ' • Flag invalid ' + d.staticFlagsInvalid + '.'),
      actionKey:'validation', actionLabel:'Buka Validation'
    }
  ];
  return checklist;
}

function canFinalizeProject_(ss, projectId) {
  var found = findProjectRow_(ss, projectId);
  if (!found) return { ok:false, reasons:['Project tidak ditemukan.'], checklist:[] };
  var checklist = computeFinalizationChecklistV2_(ss, projectId);
  var reasons = checklist.filter(function(c){return !c.met;}).map(function(c){return 'BLOCKED: ' + c.label + (c.detail ? ' — ' + c.detail : '');});
  return { ok:reasons.length===0, reasons:reasons, checklist:checklist, summary:recomputeProjectSummary_(ss, projectId), diagnostics:buildFinalizationDiagnosticsV12_(ss, projectId) };
}

function getFinalizationStatus(projectId) {
  try {
    var ss=getDb_(), gate=canFinalizeProject_(ss, projectId);
    return {success:true,ok:gate.ok,reasons:gate.reasons,checklist:jsonSafeForClient_(gate.checklist),summary:jsonSafeForClient_(gate.summary),diagnostics:jsonSafeForClient_(gate.diagnostics)};
  } catch(err){ return friendlyError_('getFinalizationStatusV12',err); }
}

function finalizeProject(projectId, updatedRecords, userName) {
  try {
    return withLock_(function () {
      var ss = getDb_(), found=findProjectRow_(ss,projectId), user=getCurrentUser_(userName), gate=canFinalizeProject_(ss,projectId);
      if (!found) return {success:false,message:'Project tidak ditemukan.'};
      if (!gate.ok) return {success:false,message:'Belum dapat final:\n'+gate.reasons.join('\n'),reasons:gate.reasons,checklist:gate.checklist};
      var sh=ensureRecordSchema_(ss,projectId), info=rowObjByRecordHeaderV2_(sh), now=nowIso_();
      info.rows.forEach(function(x){
        var r=recordRowToObject_(info.map,x.values);
        var value=r.nPlusAfterSND===''||r.nPlusAfterSND===undefined ? (r.nPlusAdjusted===''||r.nPlusAdjusted===undefined ? r.nPlusCalculated : r.nPlusAdjusted) : r.nPlusAfterSND;
        value=roundNPlusV2_(value);
        var oldFinal=r.nPlusFinal, oldStatus=r.status;
        sh.getRange(x.rowNum,info.map['NPlusFinal']+1).setValue(value);
        sh.getRange(x.rowNum,info.map['Status']+1).setValue('FINALIZED');
        sh.getRange(x.rowNum,info.map['UpdatedAt']+1).setValue(now); sh.getRange(x.rowNum,info.map['UpdatedBy']+1).setValue(user);
        writeAuditRow_(ss,{projectId:projectId,recordId:r.recordId,user:user,field:'NPlusFinal',oldValue:oldFinal,newValue:value,delta:(Number(value)||0)-(Number(oldFinal)||0),action:'FINALIZE',reason:'Finalization lock dari Post-SND / Adjusted / Calculated.',formulaVersion:FORMULA_VERSION_V2,ruleVersion:RULE_VERSION_V2,previousStatus:oldStatus,newStatus:'FINALIZED'});
      });
      var summary=recomputeProjectSummary_(ss,projectId);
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
    }
    // Target Qty is source data at STORE+PLU granularity, so every store
    // contributes to the product-level denominator used for Deviasi.
    if(r.targetQtyToko!==''&&r.targetQtyToko!==null&&r.targetQtyToko!==undefined&&Number.isFinite(Number(r.targetQtyToko))) b['Target Qty']+=Number(r.targetQtyToko);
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

function getProjectExportData(projectId) {
  try {
    var ss=getDb_(), data=getProjectRecordsV2_(ss,projectId), rows=data.rows, all=[], nas=[], titip=[], final=[];
    rows.forEach(function(r){
      var obj={
        PLU:r.plu, Deskripsi:r.product, 'Range Sales':r.rangeSales, Jenis:r.jenis, Type:r.type, SPD:r.spd, HK:r.hk, 'Tanggal Buka':r.tanggalBuka,
        'Kd Branch':r.branch,'Kd Store':r.kdStore,'Nama Store':r.namaStore,'ASQ':r.asq,'CONT % ASQ':r.contAsqPct,'Target Qty':r.targetQtyToko,'Target OGM':r.targetOgm,
        C2:r.c2,'N+ By Contrib':r.nPlusContrib,'Matrix N+':r.matrixNPlus,'N+ Calculated':r.nPlusCalculated,'N+ Adjusted':r.nPlusAdjusted,'N+ Final':r.nPlusFinal,
        'Distribution':r.distributionType,'Status':r.status,'Anomaly':r.anomaly,'Rule':r.ruleMatched,'Rule Explanation':r.ruleExplanation
      };
      all.push(obj);
      if(normV2_(r.distributionType)===DISTRIBUTION_NASIONAL) nas.push(obj);
      if(normV2_(r.distributionType)===DISTRIBUTION_TITIP) titip.push(obj);
      if(normV2_(r.status)==='FINALIZED') final.push(obj);
    });
    var audit=[];
    var auditSh=ss.getSheetByName(SHEET_AUDIT);
    if(auditSh && auditSh.getLastRow()>1){var hm=headerIndexMap_(auditSh), vals=auditSh.getRange(2,1,auditSh.getLastRow()-1,auditSh.getLastColumn()).getValues(); vals.forEach(function(r){if(String(r[hm['ProjectID']]||'')!==String(projectId))return; var o={}; AUDIT_HEADERS.forEach(function(h){o[h]=r[hm[h]];}); audit.push(o);});}
    var resume=getResumeBranchSummary(projectId);
    var allSummary=buildAllSummaryFromPersistedRecordsV2_(rows);
    return jsonSafeForClient_({success:true,ALL_SUMMARY:allSummary,ALL:all,NASIONAL:nas,TITIP:titip,RESUME_BRANCH:resume.branches||[],ADJUSTMENT_HISTORY:audit,FINAL:final});
  } catch(err){return friendlyError_('getProjectExportData',err);}
}

// Improved SND action processor. It preserves reviewed/adjusted values and
// records Pre-SND/Post-SND operational values without deleting history.
function applySndFeedbackActions(projectId, userName) {
  try {
    return withLock_(function () {
      var ss=getDb_(), user=getCurrentUser_(userName);
      var guard=assertWorkflowV2_(ss,projectId,'SND_PROCESS');
      if(!guard.ok)return{success:false,message:guard.message};
      var recSh=ensureRecordSchema_(ss,projectId), fbSh=ensureSndFeedbackSchema_(ss);
      var fbMap=headerIndexMap_(fbSh), recInfo=rowObjByRecordHeaderV2_(recSh), byId={};
      recInfo.rows.forEach(function(x){byId[x.id]={rowNum:x.rowNum,values:x.values};});
      if(fbSh.getLastRow()<=1) return {success:false,message:'Belum ada feedback SND untuk diproses.'};
      var fbVals=fbSh.getRange(2,1,fbSh.getLastRow()-1,fbSh.getLastColumn()).getValues(), processed=0, matchedIssues=0, now=nowIso_();
      fbVals.forEach(function(row,i){
        if(String(row[fbMap['ProjectID']]||'')!==String(projectId) || String(row[fbMap['MatchStatus']]||'')!==SND_MATCH_MATCHED) return;
        var rid=String(row[fbMap['RecordID']]||''), entry=byId[rid]; if(!entry)return;
        var action=String(row[fbMap['SndAction']]||'').trim();
        var oldAfterSnd=entry.values[recInfo.map['NPlusAfterSND']];
        var oldFinal=entry.values[recInfo.map['NPlusFinal']];
        var adjusted=Number(entry.values[recInfo.map['NPlusAdjusted']]);
        if(!Number.isFinite(adjusted)) adjusted=entry.values[recInfo.map['NPlusAfterReview']]!==''?Number(entry.values[recInfo.map['NPlusAfterReview']]):Number(entry.values[recInfo.map['NPlusCalculated']]);
        if(!Number.isFinite(adjusted)) adjusted=0;
        var post=action===SND_ACTION_ALOKASI_WH?0:roundNPlusV2_(adjusted);
        recSh.getRange(entry.rowNum,recInfo.map['PreSndNPlusFinal']+1).setValue(roundNPlusV2_(adjusted));
        recSh.getRange(entry.rowNum,recInfo.map['NPlusAfterSND']+1).setValue(post);
        recSh.getRange(entry.rowNum,recInfo.map['NPlusFinal']+1).setValue(post);
        recSh.getRange(entry.rowNum,recInfo.map['SndAction']+1).setValue(action);
        recSh.getRange(entry.rowNum,recInfo.map['SndMatchStatus']+1).setValue(SND_MATCH_PROCESSED);
        recSh.getRange(entry.rowNum,recInfo.map['UpdatedAt']+1).setValue(now); recSh.getRange(entry.rowNum,recInfo.map['UpdatedBy']+1).setValue(user);
        writeAuditRow_(ss,{projectId:projectId,recordId:rid,user:user,field:'NPlusAfterSND',oldValue:oldAfterSnd,newValue:post,delta:(Number(post)||0)-(Number(oldAfterSnd)||0),action:'SND_ADJUSTMENT',reason:action===SND_ACTION_ALOKASI_WH?'ALOKASI WAREHOUSE -> N+ Final operational = 0.':'SETTING N+ -> mempertahankan reviewed/adjusted value.',formulaVersion:FORMULA_VERSION_V2,ruleVersion:RULE_VERSION_V2,previousStatus:entry.values[recInfo.map['Status']]||'',newStatus:entry.values[recInfo.map['Status']]||''});
        writeAuditRow_(ss,{projectId:projectId,recordId:rid,user:user,field:'NPlusFinal',oldValue:oldFinal,newValue:post,delta:(Number(post)||0)-(Number(oldFinal)||0),action:'SND_ADJUSTMENT',reason:action===SND_ACTION_ALOKASI_WH?'ALOKASI WAREHOUSE -> N+ Final = 0.':'SETTING N+ -> menggunakan reviewed/adjusted value.',formulaVersion:FORMULA_VERSION_V2,ruleVersion:RULE_VERSION_V2,previousStatus:entry.values[recInfo.map['Status']]||'',newStatus:entry.values[recInfo.map['Status']]||''});
        fbSh.getRange(i+2,fbMap['MatchStatus']+1).setValue(SND_MATCH_PROCESSED); fbSh.getRange(i+2,fbMap['ProcessedAt']+1).setValue(now); fbSh.getRange(i+2,fbMap['ProcessedBy']+1).setValue(user);
        processed++;
      });
      writeConsolidationOutputsV2_(ss, projectId);
      var summary=recomputeProjectSummary_(ss,projectId), updated=updateProjectRowV2_(ss,projectId,Object.assign({},summary,{sndStatus:'PROCESSED',projectStage:'SND_PROCESSED',status:'SND_PROCESSED'}),user);
      return {success:true,processed:processed,project:jsonSafeForClient_(updated)};
    });
  } catch(err){return friendlyError_('applySndFeedbackActionsV2',err);}
}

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
      if (session && session.sheetName) {
        var sh = findSheetV2_(ss, session.sheetName);
        if (sh) ss.deleteSheet(sh);
      }
    } catch (deleteErr) {
      Logger.log('cleanupSaveV7Sessions_ sheet cleanup: ' + deleteErr.message);
    }
    try { props.deleteProperty(key); } catch (propErr) {}
  });
}

function beginProjectSnapshotSaveV7(projectId, totalRecords, userName) {
  try {
    if (!projectId) return { success:false, message:'Project ID wajib diisi.' };
    totalRecords = Number(totalRecords) || 0;
    if (totalRecords <= 0) return { success:false, message:'Tidak ada record untuk disimpan.' };

    return withLock_(function() {
      var ss = getDb_();
      var found = findProjectRow_(ss, projectId);
      if (!found) return { success:false, message:'Project tidak ditemukan.' };
      if (String(found.data.finalStatus || '') === 'LOCKED' || String(found.data.projectStage || '') === 'FINALIZED' || String(found.data.projectStage || '') === 'EXPORTED') {
        return { success:false, message:'Project sudah FINALIZED/EXPORTED. Snapshot dan adjustment dikunci.' };
      }

      cleanupSaveV7Sessions_(ss, projectId);

      var token = Utilities.getUuid();
      var sheetName = ('_SAVE_' + token.replace(/-/g, '').substring(0, 18)).substring(0, 99);
      var sh = ss.insertSheet(sheetName);
      try { sh.hideSheet(); } catch (hideErr) {}

      if (sh.getMaxColumns() < RECORD_HEADERS.length) {
        sh.insertColumnsAfter(sh.getMaxColumns(), RECORD_HEADERS.length - sh.getMaxColumns());
      }
      if (sh.getMaxRows() < totalRecords + 1) {
        sh.insertRowsAfter(sh.getMaxRows(), totalRecords + 1 - sh.getMaxRows());
      }
      sh.getRange(1, 1, 1, RECORD_HEADERS.length).setValues([RECORD_HEADERS]);

      var now = nowIso_();
      var session = {
        token: token,
        projectId: String(projectId),
        sheetName: sheetName,
        totalRecords: totalRecords,
        createdAt: now,
        createdAtMs: Date.now(),
        updatedAt: now,
        writtenUntil: 0,
        user: getCurrentUser_(userName)
      };
      writeSaveV7Session_(token, session);

      return {
        success:true,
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
  var index = {};
  fieldKeys.forEach(function(k, i) {
    k = String(k || '');
    if (allowed[k]) index[k] = i;
  });
  if (index.recordId === undefined) throw new Error('Field RecordID tidak ditemukan pada snapshot.');

  return compactRows.map(function(values) {
    var obj = {};
    RECORD_FIELD_KEYS.forEach(function(k) {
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
    return recordObjectToRowArray_(obj);
  });
}

function appendProjectSnapshotChunkV7(projectId, saveToken, offset, fieldKeys, compactRows, userName) {
  try {
    offset = Number(offset) || 0;
    if (offset < 0) return { success:false, message:'Offset Save tidak valid.' };
    if (!Array.isArray(compactRows) || !compactRows.length) return { success:false, message:'Chunk Save kosong.' };

    return withLock_(function() {
      var ss = getDb_();
      var session = readSaveV7Session_(saveToken);
      if (!session || String(session.projectId) !== String(projectId)) {
        return { success:false, message:'Sesi Save tidak ditemukan atau sudah kedaluwarsa. Klik Save lagi.' };
      }
      if (offset + compactRows.length > Number(session.totalRecords || 0)) {
        return { success:false, message:'Chunk Save melebihi jumlah record snapshot.' };
      }

      var sh = findSheetV2_(ss, session.sheetName);
      if (!sh) return { success:false, message:'Staging Save tidak ditemukan. Klik Save lagi.' };

      var user = getCurrentUser_(userName || session.user);
      var arrays = compactChunkToRecordRowsV7_(fieldKeys, compactRows, session.createdAt || nowIso_(), user);
      if (sh.getMaxRows() < offset + arrays.length + 1) {
        sh.insertRowsAfter(sh.getMaxRows(), offset + arrays.length + 1 - sh.getMaxRows());
      }
      sh.getRange(offset + 2, 1, arrays.length, RECORD_HEADERS.length).setValues(arrays);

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

function appendAuditEntriesBulkV7_(ss, projectId, auditEntries, user, now) {
  if (!Array.isArray(auditEntries) || !auditEntries.length) return 0;
  var rows = [];
  auditEntries.forEach(function(entry) {
    if (!entry) return;
    rows.push([
      entry.timestamp || now,
      projectId,
      entry.recordId || '',
      user,
      entry.field || '',
      entry.oldValue === undefined || entry.oldValue === null ? '' : entry.oldValue,
      entry.newValue === undefined || entry.newValue === null ? '' : entry.newValue,
      entry.delta === undefined || entry.delta === null ? (entry.adjustment === undefined || entry.adjustment === null ? '' : entry.adjustment) : entry.delta,
      entry.action || '',
      entry.reason || '',
      entry.formulaVersion || FORMULA_VERSION_V2,
      entry.ruleVersion || RULE_VERSION_V2,
      entry.previousStatus || '',
      entry.newStatus || ''
    ]);
  });
  if (!rows.length) return 0;
  var sh = ensureAuditSchema_(ss);
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, AUDIT_HEADERS.length).setValues(rows);
  return rows.length;
}

function finishProjectSnapshotSaveV7(projectId, saveToken, totalRecords, auditEntries, userName) {
  var committed = false;
  try {
    totalRecords = Number(totalRecords) || 0;
    if (!projectId || !saveToken || totalRecords <= 0) return { success:false, message:'Parameter commit Save tidak lengkap.' };

    return withLock_(function() {
      var ss = getDb_();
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

      var staging = findSheetV2_(ss, session.sheetName);
      if (!staging) return { success:false, message:'Staging Save tidak ditemukan.' };
      if (Number(session.writtenUntil || 0) < totalRecords) {
        return { success:false, message:'Snapshot belum lengkap: ' + Number(session.writtenUntil || 0) + ' / ' + totalRecords + ' record.' };
      }

      // Verify RecordID exists for every staged record before touching the
      // current project snapshot.
      var ids = staging.getRange(2, 1, totalRecords, 1).getDisplayValues();
      for (var i = 0; i < ids.length; i++) {
        if (!String(ids[i][0] || '').trim()) {
          return { success:false, message:'Verifikasi snapshot gagal pada record ke-' + (i + 1) + ': RecordID kosong.' };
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
      var sourceRange = staging.getRange(2, 1, totalRecords, RECORD_HEADERS.length);
      var destRange = target.getRange(2, 1, totalRecords, RECORD_HEADERS.length);
      sourceRange.copyTo(destRange, SpreadsheetApp.CopyPasteType.PASTE_VALUES, false);
      if (oldCount > totalRecords) {
        target.getRange(2 + totalRecords, 1, oldCount - totalRecords, RECORD_HEADERS.length).clearContent();
      }
      SpreadsheetApp.flush();
      committed = true;

      var warnings = [];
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

      try { ss.deleteSheet(staging); } catch (deleteErr) { warnings.push('Staging sheet belum terhapus otomatis.'); }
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
      var ss = getDb_();
      var session = readSaveV7Session_(saveToken);
      if (session && String(session.projectId) === String(projectId)) {
        try {
          var sh = findSheetV2_(ss, session.sheetName);
          if (sh) ss.deleteSheet(sh);
        } catch (e) {}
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

function buildRuleSetV16_(categoryRows, tagRows, promoParamRows, buyerRows, adjustRows) {
  var base = buildRuleSetV3_(categoryRows, tagRows, promoParamRows, buyerRows);
  base.normalizedCategoryRules = (base.categoryRules || []).slice();
  base.adjustCategoryRules = [];
  base.adjustRuleParseError = '';
  if (adjustRows && adjustRows.length) {
    try {
      var legacy = parseAdjustRulesV2_(adjustRows);
      base.adjustCategoryRules = (legacy.categoryRules || []).slice();
      // Do not import TAG/BUYER/lower from ADJUST here: those are owned by the
      // normalized RULE_TAG / RULE_BUYER / RULE_PROMO_PARAMETER sheets.
      base.conflicts = (base.conflicts || []).concat(legacy.conflicts || []);
    } catch (e) {
      base.adjustRuleParseError = e && e.message ? e.message : String(e);
    }
  }
  return base;
}

function c2PatternV16_(nPlus, c2) {
  var n = Number(nPlus), c = Number(c2);
  if (!Number.isFinite(n) || !Number.isFinite(c) || c <= 0) return { valid:false, reason:'C2_INVALID' };
  if (n === 0) return { valid:true, ratio:0, label:'0' };
  var tol = 1e-9;
  var q = c / 4;
  var h = c / 2;
  if (Math.abs(n - q) <= tol) return { valid:true, ratio:0.25, label:'¼ C2' };
  if (Math.abs(n - h) <= tol) return { valid:true, ratio:0.5, label:'½ C2' };
  var ratio = n / c;
  var whole = Math.round(ratio);
  if (whole >= 1 && Math.abs(ratio - whole) <= tol) return { valid:true, ratio:whole, label:String(whole) + ' × C2' };
  return { valid:false, ratio:ratio, label:'' };
}

function resolveTargetQtyForLowerV16_(records, fallbackTotal) {
  var values = [];
  (records || []).forEach(function(r) {
    var raw = r && r.targetQty;
    var text = raw == null ? '' : String(raw).trim();
    if (!text || text === '-') return;
    var n = Number(text.replace(/,/g,''));
    if (Number.isFinite(n) && n >= 0) values.push(n);
  });
  if (!values.length) return Number.isFinite(Number(fallbackTotal)) ? Number(fallbackTotal) : null;
  var uniq = {};
  values.forEach(function(v){ uniq[String(v)] = v; });
  var keys = Object.keys(uniq);
  // RAW workbooks commonly repeat the Branch+PLU Target Qty on every store.
  // If every valid row carries the same number, compare against that one target,
  // not the repeated sum. If source values genuinely differ, use their sum.
  if (keys.length === 1) return uniq[keys[0]];
  return values.reduce(function(a,b){ return a+b; },0);
}

function rangeBucketV16_(value) {
  var r = normV2_(value);
  if (r === 'MIDDLE') r = 'MID';
  if (r.indexOf('HIGH') >= 0) return 'HIGH';
  if (r.indexOf('MID') >= 0) return 'MID';
  if (r.indexOf('LOW') >= 0) return 'LOW';
  return r || 'OTHER';
}

function applyLowerBoundV16_(records, promo, targetQty) {
  var rs = records || [];
  var jp = normV2_(promo);

  // V30 FINAL LOWER-BOUND BUSINESS RULE
  // ---------------------------------------------------------
  // Condition is evaluated per store:
  //
  // ASQ = 0 AND CONT % ASQ = 0
  //   A) Target Qty = 0
  //      -> FORCE N+ Final = 0
  //      -> system-managed / no lower-bound review required
  //
  //   B) Target Qty > 0
  //      -> TTM               : FORCE N+ Final = 2
  //      -> RPM/HAP/PHPIN/JSM : FORCE N+ Final = 1
  //      -> system-managed / no lower-bound review required
  //
  // Other rows keep the original formula result.
  //
  // This function intentionally NO LONGER performs the previous
  // ALL -> HIGH+MIDDLE -> HIGH feasibility scenarios.
  var supported = ['TTM','RPM','HAP','PHPIN','JSM'].indexOf(jp) >= 0;
  var promoValue = jp === 'TTM' ? 2 :
    (['RPM','HAP','PHPIN','JSM'].indexOf(jp) >= 0 ? 1 : null);

  var changed = 0;
  var zeroTargetCount = 0;
  var promoValueCount = 0;
  var unchanged = 0;

  rs.forEach(function(r) {
    var base = Math.max(0, roundNPlusV2_(r.nPlusFinal));
    var asq = Number(r.asq);
    var cont = Number(r.contAsqPct);
    var tq = Number(r.targetQty);

    r.formulaNPlusFinalV16 = base;

    var asqContZero =
      Number.isFinite(asq) &&
      Number.isFinite(cont) &&
      asq === 0 &&
      cont === 0;

    var next = base;
    var handled = false;
    var reason = 'FORMULA_ORIGINAL';

    if (asqContZero && Number.isFinite(tq)) {
      if (tq === 0) {
        // Explicit business rule: ASQ=0, CONT=0, Target Qty=0 => N+ MUST be 0.
        next = 0;
        handled = true;
        reason = 'ASQ_CONT_TARGET_ZERO_FORCE_ZERO';
        zeroTargetCount++;
      } else if (tq > 0 && supported) {
        // Explicit business rule: force exact system value, not merely a minimum.
        next = promoValue;
        handled = true;
        reason = 'ASQ_CONT_ZERO_TARGET_POSITIVE_FORCE_PROMO_VALUE';
        promoValueCount++;
      }
    }

    r.nPlusFinal = Math.max(0, roundNPlusV2_(next));
    if (r.nPlusFinal !== base) changed++;
    if (!handled) unchanged++;

    r.lowerBoundMetaV16 = {
      applied: handled && r.nPlusFinal !== base,
      autoAdjustedBySystem: handled,
      noReviewRequired: handled,
      suppressC2Review: handled,
      eligible: handled,
      promo: jp,
      actualLower: handled ? r.nPlusFinal : promoValue,
      scenario: handled ? 'SYSTEM_FIXED_VALUE' : 'FORMULA_ORIGINAL',
      targetQty: Number.isFinite(tq) ? tq : null,
      groupTargetQty: Number.isFinite(Number(targetQty)) ? Number(targetQty) : null,
      formulaValue: base,
      calculatedValue: r.nPlusFinal,
      reason: reason
    };
  });

  return {
    applied: changed > 0,
    changed: changed,
    zeroTargetCount: zeroTargetCount,
    promoValueCount: promoValueCount,
    unchanged: unchanged,
    scenario: 'PER_STORE_FIXED_RULE',
    promo: jp,
    actualLower: promoValue,
    reason: 'V30_FIXED_LOWER_RULE'
  };
}

function upperRuleCandidatesV16_(ruleSet, record, promo) {
  var normalizedSet = { categoryRules:(ruleSet.normalizedCategoryRules || ruleSet.categoryRules || []) };
  var adjustSet = { categoryRules:(ruleSet.adjustCategoryRules || []) };
  return {
    normalized: matchingCategoryRulesV2_(normalizedSet, record.buyer, record.kategori, record.divisi, promo),
    adjust: matchingCategoryRulesV2_(adjustSet, record.buyer, record.kategori, record.divisi, promo)
  };
}

function evaluateRuleV16_(ruleSet, record, promo) {
  var jp = normV2_(promo);
  var explanation = [], flags = [], labels = [];
  var bounds = {
    upper:null, lower:null, categoryRuleApplied:false, buyerWarningApplied:false,
    lowerBoundApplied:!!(record.lowerBoundMetaV16 && record.lowerBoundMetaV16.applied),
    lowerBoundMeta:record.lowerBoundMetaV16 || null
  };
  var status = 'NORMAL';
  var order = { NORMAL:0, WARNING:1, NEED_REVIEW:2, CONFIRMATION_REQUIRED:3, EXCEPTION:4 };
  function raise(s){ if(order[s] > order[status]) status=s; }
  function add(code,label,nextStatus,meta){
    var f={code:code,label:label};
    if(meta) Object.keys(meta).forEach(function(k){f[k]=meta[k];});
    flags.push(f); explanation.push(label); raise(nextStatus||'NEED_REVIEW');
  }

  if (ruleSet.adjustRuleParseError) {
    add('ADJUST_RULE_PARSE_WARNING','ADJUST N+ FINAL tidak dapat diparse untuk cross-check batas atas: '+ruleSet.adjustRuleParseError,'WARNING');
  }

  var candidates = upperRuleCandidatesV16_(ruleSet, record, jp);
  var n = candidates.normalized.length ? candidates.normalized[0] : null;
  var a = candidates.adjust.length ? candidates.adjust[0] : null;
  var chosen = null;
  if (n && a) {
    var ns = ruleConfigSignatureV2_(n.cfg), as = ruleConfigSignatureV2_(a.cfg);
    if (ns !== as) {
      add('RULE_CONFLICT','Batas atas berbeda antara RULE_CATEGORY_PROMO dan ADJUST N+ FINAL untuk '+(record.kategori||record.divisi||'-')+' / '+jp+'.','NEED_REVIEW',{
        normalizedRule:n.cfg && n.cfg.raw || '', adjustRule:a.cfg && a.cfg.raw || ''
      });
    } else chosen = n;
  } else chosen = n || a;

  if (chosen) {
    var cfg = chosen.cfg;
    bounds.categoryRuleApplied = true;
    bounds.categoryRuleSource = n ? 'RULE_CATEGORY_PROMO' : 'ADJUST N+ FINAL';
    bounds.categoryRuleRow = chosen.rule && chosen.rule.sourceRow || '';
    if (cfg.type === 'MULTIPLIER') {
      var label = String(cfg.multiplier)+' × C2';
      labels.push(label);
      if (record.c2 === null || record.c2 === undefined || !Number.isFinite(Number(record.c2)) || Number(record.c2)<=0) {
        add('C2_MISSING','C2 tidak tersedia/valid dari Target sehingga batas atas tidak dapat dihitung.','NEED_REVIEW');
      } else {
        bounds.upper = Number(cfg.multiplier)*Number(record.c2);
        bounds.upperRule = label;
        // WARNING ONLY: do not change record.nPlusFinal here.
        if (Number(record.nPlusFinal) > bounds.upper) {
          // V25: BATAS ATAS/MAX IS WARNING ONLY.
          // Never cap / overwrite N+ Final automatically.
          bounds.upperWarningOnly = true;
          add('UPPER_LIMIT_EXCEEDED','N+ Final '+record.nPlusFinal+' melebihi batas atas '+bounds.upper+' ('+label+', C2 '+record.c2+'). Nilai N+ Final tidak diubah otomatis.','WARNING',{
            actual:Number(record.nPlusFinal), threshold:bounds.upper, multiplier:Number(cfg.multiplier), c2:Number(record.c2), warningOnly:true
          });
        }
      }
    } else if (cfg.type === 'NOT_SET') {
      add('CATEGORY_NOT_SET','Kategori/divisi memiliki rule TIDAK DISETTING N+ untuk promo '+jp+'.','NEED_REVIEW');
      labels.push('TIDAK DISETTING N+');
    } else if (cfg.type === 'UNKNOWN') {
      add('RULE_UNKNOWN','Expression batas atas tidak dikenali: '+String(cfg.raw||'')+'.','NEED_REVIEW');
    }
  }

  // C2 packaging-pattern warning is independent from the upper-limit rule,
  // EXCEPT for V30 system-managed ASQ=0 & CONT=0 lower-rule rows.
  // Those values (0 / 1 / 2) are final system decisions and do not require review.
  var lowerMetaV30 = record.lowerBoundMetaV16 || null;
  var suppressC2V30 = !!(lowerMetaV30 && lowerMetaV30.noReviewRequired && lowerMetaV30.suppressC2Review);
  if (!suppressC2V30 &&
      record.c2 !== null && record.c2 !== undefined &&
      Number.isFinite(Number(record.c2)) && Number(record.c2)>0) {
    var pattern = c2PatternV16_(record.nPlusFinal, record.c2);
    if (!pattern.valid) {
      add('C2_PATTERN_MISMATCH','N+ Final '+record.nPlusFinal+' tidak mengikuti pola C2 yang diizinkan: ¼ C2, ½ C2, 1 C2, 2 C2, 3 C2, dst. (C2 '+record.c2+').','NEED_REVIEW',{
        actual:Number(record.nPlusFinal), c2:Number(record.c2)
      });
    }
  }

  var tag = normV2_(record.tag);
  if (tag && (ruleSet.noSettingTags||[]).indexOf(tag)>=0) {
    labels.push('TAG:'+tag);
    add('TAG_NOT_SET','Tidak disetting N+ — TAG "'+record.tag+'" terdapat pada RULE_TAG.','NEED_REVIEW',{tag:record.tag});
  }

  var buyerWarnings = matchingBuyerWarningsV2_(ruleSet, record.buyer, jp, record.kategori, record.divisi);
  if (buyerWarnings.length) {
    bounds.buyerWarningApplied = true;
    labels.push('KONFIRMASI BUYER');
    add('BUYER_CONFIRMATION','Konfirmasi ke Buyer '+(record.buyer||'-')+'.','CONFIRMATION_REQUIRED',{buyer:record.buyer||''});
  }

  // V30 lower rule is fixed business logic and no longer depends on
  // RULE_PROMO_PARAMETER. It is a system calculation, not a review warning.
  bounds.lower = jp==='TTM'?2:(['RPM','HAP','PHPIN','JSM'].indexOf(jp)>=0?1:null);
  var lbMeta = record.lowerBoundMetaV16 || null;
  if (lbMeta && lbMeta.reason === 'ASQ_CONT_TARGET_ZERO_FORCE_ZERO') {
    explanation.push(
      'ASQ = 0, CONT % ASQ = 0, dan Target Qty = 0. Sistem menetapkan N+ Final = 0 dan record tidak memerlukan review batas bawah.'
    );
  } else if (lbMeta && lbMeta.reason === 'ASQ_CONT_ZERO_TARGET_POSITIVE_FORCE_PROMO_VALUE') {
    explanation.push(
      'ASQ = 0 dan CONT % ASQ = 0 dengan Target Qty > 0. Sistem menetapkan N+ Final = '+
      lbMeta.calculatedValue+' untuk promo '+jp+' dan record tidak memerlukan review batas bawah.'
    );
  }

  if (!flags.length) status='NORMAL';
  return { status:status, ruleMatched:labels.join('; '), explanation:explanation, bounds:bounds, staticFlags:flags };
}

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

function latestSndBatchByAreaV35_(ss, projectId) {
  var sh = (ss || getDb_()).getSheetByName(SHEET_SND_FEEDBACK);
  var out = { NASIONAL: '', TITIP: '' };
  if (!sh || sh.getLastRow() <= 1) return out;

  var hm = headerIndexMap_(sh);
  var vals = sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues();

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

function computeSndRollup_(ss, projectId) {
  ss = ss || getDb_();
  var sh = ss.getSheetByName(SHEET_SND_FEEDBACK);

  function blank() {
    return { total:0, pending:0, matched:0, unmatched:0, duplicate:0, conflict:0, processed:0 };
  }

  var rollup = blank();
  rollup.byArea = { NASIONAL: blank(), TITIP: blank() };

  if (!sh || sh.getLastRow() <= 1) return rollup;

  var latest = latestSndBatchByAreaV35_(ss, projectId);
  var hm = headerIndexMap_(sh);
  var vals = sh.getRange(2,1,sh.getLastRow()-1,sh.getLastColumn()).getValues();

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
  var sh=(ss||getDb_()).getSheetByName(projectId), out={NASIONAL:false,TITIP:false};
  if(!sh||sh.getLastRow()<=1)return out;
  var hm=headerIndexMap_(sh), vals=sh.getRange(2,1,sh.getLastRow()-1,sh.getLastColumn()).getValues();
  vals.some(function(r){var d=normalizeSndAreaV17_(r[hm['DistributionType']]);if(d)out[d]=true;return out.NASIONAL&&out.TITIP;});
  return out;
}

function sndAreaDoneV17_(bucket) {
  return !!(bucket && bucket.total>0 && bucket.processed===bucket.total && bucket.unmatched===0 && bucket.duplicate===0 && bucket.conflict===0 && bucket.matched===0 && bucket.pending===0);
}

function computeSndOverallStatusV17_(ss, projectId) {
  var found=findProjectRow_(ss||getDb_(),projectId);
  if(found&&String(found.data.sndStatus||'')==='NOT_REQUIRED')return 'NOT_REQUIRED';
  var roll=computeSndRollup_(ss,projectId);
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
        warnings.push('Data SND sudah tersimpan, tetapi metadata project belum sempat direfresh karena database sibuk.');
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
    var rows = [];
    var historyCount = 0;
    var latest = latestSndBatchByAreaV35_(ss, projectId);

    if (last > 1) {
      var hm = headerIndexMap_(sh);
      var vals = sh.getRange(2,1,last-1,sh.getLastColumn()).getValues();

      vals.forEach(function (r) {
        if (String(r[hm['ProjectID']] || '') !== String(projectId)) return;

        var area = normalizeSndAreaV17_(r[hm['FeedbackArea']]);
        var batch = String(r[hm['UploadBatchID']] || '');
        if (!area || !latest[area] || batch !== latest[area]) {
          historyCount++;
          return;
        }

        var o = {};
        SND_FEEDBACK_HEADERS.forEach(function (h, i) {
          o[SND_FEEDBACK_FIELD_KEYS[i]] = r[hm[h]];
        });
        rows.push(o);
      });
    }

    return jsonSafeForClient_({
      success: true,
      rows: rows,
      historyCount: historyCount,
      currentBatchByArea: latest,
      rollup: computeSndRollup_(ss, projectId),
      overallStatus: computeSndOverallStatusV17_(ss, projectId),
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
