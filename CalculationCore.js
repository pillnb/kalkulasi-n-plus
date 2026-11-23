/**
 * N+ calculation core.
 *
 * This file is intentionally browser-compatible ES JavaScript. It must not
 * access platform services, RPC clients, or DOM APIs. Apps Script
 * loads it as a global server script; later browser delivery must use this
 * file as the canonical source rather than reimplementing formulas.
 */

var DISTRIBUTION_NASIONAL = 'NASIONAL';
var DISTRIBUTION_TITIP = 'TITIP';
var DISTRIBUTION_UNCLASSIFIED = 'UNCLASSIFIED';
var FORMULA_VERSION_V2 = 'BASELINE_V1';
var RULE_VERSION_V2 = 'RULESET_V84';

var RAW_IDENTITY_LABELS_ = [
  'RANGE SALES', 'JENIS', 'TYPE', 'SPD', 'HK', 'TANGGAL_BUKA',
  'KD BRANCH', 'KD STORE', 'NAMA STORE'
];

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

function buildTargetLookup_(targetItems) {
  var map = {};
  targetItems.forEach(function (item) { map[String(item.plu).trim()] = item; });
  return map;
}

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

function clientDateValue_(value) {
  if (value instanceof Date) return isNaN(value.getTime()) ? '' : value.toISOString();
  return value;
}

function normV2_(v) {
  return String(v == null ? '' : v).trim().toUpperCase().replace(/\s+/g, ' ');
}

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

// Approved correction: category 1112 TTM is 12 x C2; normalize the legacy duplicate 10 x entry.
function canonicalCategoryUpperV84_(category, promo, cfg) {
  if (parseCategoryCodeV3_(category) === '1112' && normV2_(promo) === 'TTM' && cfg && cfg.type === 'MULTIPLIER' && Number(cfg.multiplier) === 10) {
    return {type:'MULTIPLIER',multiplier:12,raw:'12 KALI DARI C2',correction:'1112_TTM_12_C2'};
  }
  return cfg;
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
    cfg = canonicalCategoryUpperV84_(kodeKategori || kategori, promo, cfg);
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

function parseTargetTextV75_(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&nbsp;|&#(?:160|32);|&#x(?:a0|20);/gi, ' ')
    .replace(/[\s\u200B\uFEFF]+/g, ' ').trim();
}

function parseTargetNumberV75_(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  var text = parseTargetTextV75_(value).replace(/\s/g, '');
  if (!text || /^[-\u2013\u2014]$/.test(text)) return null;
  // Excel numeric cells stay numeric. Text cells use Indonesian separators.
  if (/^[+-]?\d{1,3}(\.\d{3})+(,\d+)?$/.test(text)) text = text.replace(/\./g, '').replace(',', '.');
  else if (/^[+-]?\d+(,\d+)$/.test(text)) text = text.replace(',', '.');
  else if (/^[+-]?\d{1,3}(,\d{3})+\.\d+$/.test(text)) text = text.replace(/,/g, '');
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(text)) return null;
  var number = Number(text);
  return Number.isFinite(number) ? number : null;
}

function resolveTargetBranchV75_(rawBranch, branchMap, available) {
  var raw = parseTargetTextV75_(rawBranch).toUpperCase();
  var configured = branchMap && branchMap[raw];
  var defaults = {SCZ1:'BKS',SEZ1:'MKS',SFZ1:'MDN',SGZ1:'SMD',SHZ1:'BTG',SLZ1:'PSN',
    SNZ1:'ABN',SOZ1:'PLU2',SQZ1:'BYL',SRZ1:'KDR2',SSZ1:'MDO2'};
  var desired = parseTargetTextV75_(configured || raw).toUpperCase();
  function match(code) {
    if (Object.prototype.hasOwnProperty.call(available || {}, code)) return code;
    var alias = /^(MDO|KDR|PLU)2?$/.test(code) ? code.replace(/2$/, '') : '';
    if (alias && Object.prototype.hasOwnProperty.call(available || {}, alias)) return alias;
    if (alias && Object.prototype.hasOwnProperty.call(available || {}, alias + '2')) return alias + '2';
    return '';
  }
  // Explicit BRANCH_MAP overrides win, even if their destination is missing.
  return match(desired) || (!configured && match(defaults[raw] || '')) || desired;
}

function parseTargetV2_(rows2D) {
  if (!rows2D || !rows2D.length) throw new Error('Target kosong.');
  function header(value) { return parseTargetTextV75_(value).toUpperCase(); }
  var h = -1;
  for (var r = 0; r < Math.min(rows2D.length, 30); r++) {
    var row = (rows2D[r] || []).map(header);
    if (row.indexOf('PLU') !== -1 && row.some(function (x) { return x.indexOf('TARGET OGM') !== -1; })) { h = r; break; }
  }
  if (h < 0 || !rows2D[h + 1]) throw new Error('Header Target (PLU / TARGET OGM) tidak ditemukan.');
  var main = rows2D[h], sub = rows2D[h + 1];
  var idxPlu = main.map(header).indexOf('PLU');
  var idxDesc = main.map(header).indexOf('DESCP');
  var idxBuyer = main.map(header).indexOf('BUYER');
  var idxMech = main.map(header).indexOf('MEKANISME_PROMO');
  var idxC2 = main.map(header).indexOf('C2');
  var idxTotal = main.map(header).findIndex(function (x) { return x === 'TOTAL' || x.indexOf('TOTAL TARGET OGM') >= 0; });
  var tagStart = -1, ogmStart = -1;
  main.forEach(function (v, i) {
    var n = header(v);
    if (tagStart < 0 && n === 'TAG') tagStart = i;
    if (ogmStart < 0 && n.indexOf('TARGET OGM') !== -1) ogmStart = i;
  });
  if (idxPlu < 0 || tagStart < 0 || ogmStart < 0) throw new Error('Target: kolom PLU/TAG/TARGET OGM belum lengkap.');
  var tagBranches = [];
  for (var c = tagStart; c < ogmStart; c++) if (header(sub[c])) tagBranches.push({ col: c, branch: header(sub[c]) });
  var ogmEnd = idxTotal >= 0 ? idxTotal : sub.length;
  var ogmBranches = [];
  for (var c2 = ogmStart; c2 < ogmEnd; c2++) if (header(sub[c2])) ogmBranches.push({ col: c2, branch: header(sub[c2]) });

  // Also accept a flattened two-row export only when both branch lists match
  // exactly and data width proves where TAG, OGM and TOTAL actually start.
  if (ogmStart === tagStart + 1 && idxTotal === ogmStart + 1) {
    var compact = sub.filter(function(value) { return !!header(value); }).map(header);
    var half = compact.length / 2;
    if (half > 1 && half % 1 === 0 && compact.slice(0, half).every(function(value, index) { return value === compact[index + half]; }) &&
        rows2D.slice(h + 2).some(function(row) { return row && row.length >= tagStart + half * 2 + 1; })) {
      ogmStart = tagStart + half;
      idxTotal = ogmStart + half;
      tagBranches = compact.slice(0, half).map(function(branch, index) { return {col:tagStart + index, branch:branch}; });
      ogmBranches = compact.slice(half).map(function(branch, index) { return {col:ogmStart + index, branch:branch}; });
    }
  }
  if (!ogmBranches.length || tagBranches.length !== ogmBranches.length ||
      tagBranches.some(function(item, index) { return item.branch !== ogmBranches[index].branch; })) {
    throw new Error('Header TAG/TARGET OGM tidak sinkron. Periksa dua baris header dan posisi kolom cabang.');
  }

  var warnings = [];
  var items = [];
  rows2D.slice(h + 2).forEach(function (row) {
    var plu = idxPlu >= 0 ? String(row[idxPlu] || '').trim() : '';
    if (!plu) return;
    var tags = {}, ogm = {};
    tagBranches.forEach(function (b) { tags[b.branch] = row[b.col]; });
    ogmBranches.forEach(function (b) {
      var raw = row[b.col];
      var n = parseTargetNumberV75_(raw);
      ogm[b.branch] = n;
    });
    var c2raw = idxC2 >= 0 ? row[idxC2] : '';
    var c2 = parseTargetNumberV75_(c2raw);
    items.push({
      plu: plu,
      descp: idxDesc >= 0 ? String(row[idxDesc] || '').trim() : '',
      buyer: idxBuyer >= 0 ? String(row[idxBuyer] || '').trim() : '',
      mekanismePromo: idxMech >= 0 ? row[idxMech] : '',
      c2: Number.isFinite(c2) ? c2 : null,
      c2Source: c2raw,
      tagByBranch: tags,
      targetOgmByBranch: ogm,
      total: idxTotal >= 0 ? (parseTargetNumberV75_(row[idxTotal]) === null ? '' : parseTargetNumberV75_(row[idxTotal])) : ''
    });
  });
  var branchColumns = {};
  ogmBranches.forEach(function(item) { branchColumns[item.branch] = item.col; });
  return { items: items, branches: ogmBranches.map(function (x) { return x.branch; }), warnings: warnings,
    headerRow:h, branchColumns:branchColumns };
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
  // Compare meaning, not display text: normalized and wide sheets format the same rule differently.
  if (cfg.type === 'MULTIPLIER') return 'MULTIPLIER|' + Number(cfg.multiplier);
  if (['EMPTY','NOT_SET','BUYER_CONFIRMATION'].indexOf(cfg.type) >= 0) return cfg.type;
  return [cfg.type || '', normV2_(cfg.raw || '')].join('|');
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
        h.indexOf('KATEGORI') >= 0 && h.indexOf('DIVISI') >= 0) {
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
  if (upper < 0) throw new Error('ADJUST N+ FINAL: block batas atas tidak lengkap.');

  var promoCols = [];
  for (var c = upper; c < (tag >= 0 ? tag : Math.max(main.length, sub.length)); c++) {
    var promo = normV2_(sub[c] || main[c]);
    if (['TTM','RPM','HAP','PHPIN','JSM'].indexOf(promo) >= 0) {
      promoCols.push({ col: c, promo: promo });
    }
  }

  if (!promoCols.length) throw new Error('ADJUST N+ FINAL: kolom promo TTM/RPM/HAP/PHPIN/JSM tidak ditemukan.');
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
      promoCols.forEach(function (pc) { byPromo[pc.promo] = canonicalCategoryUpperV84_(curKat, pc.promo, parseMultiplierRule_(row[pc.col])); });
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
    var rb = normV2_(r.buyer), rk = normV2_(r.kategori), rkc = String(r.kodeKategori || parseCategoryCodeV3_(r.kategori) || '').trim(), rd = normV2_(r.divisi);
    var cfg = r.byJenisPromo && (r.byJenisPromo[p] || r.byJenisPromo.ALL);
    if (!cfg || cfg.type === 'EMPTY') return;
    // REKAP ITEM may contain a code, a code + name, or just the category name.
    // Explicit codes are authoritative: never match conflicting codes by name.
    var ruleName = rk.replace(/^\d+\s*[-.:]?\s*/, '').trim();
    var itemName = k.replace(/^\d+\s*[-.:]?\s*/, '').trim();
    var specificCode = rkc && rkc !== 'ALL';
    var categoryOk = specificCode && kc ? rkc === kc
      : (!specificCode && (!rk || rk === 'ALL')) ||
        (!!itemName && !!ruleName && ruleName !== 'ALL' && itemName === ruleName);
    if ((!rb || rb === 'ALL' || rb === b) && categoryOk && (!rd || rd === 'ALL' || rd.replace(/\s/g,'') === d.replace(/\s/g,''))) {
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
  // Use the same authoritative Branch+PLU target as the formula and review.
  if (fallbackTotal !== null && fallbackTotal !== undefined && String(fallbackTotal).trim() !== "" && Number.isFinite(Number(fallbackTotal))) return Number(fallbackTotal);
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
  var rs = records || [], jp = normV2_(promo);
  var minimum = jp === 'TTM' ? 2 : (['RPM','HAP','PHPIN','JSM'].indexOf(jp) >= 0 ? 1 : null);
  var bases = rs.map(function(r){
    var base = Math.max(0,roundNPlusV2_(r.nPlusFinal));
    if (r.formulaNPlusFinalV16 === undefined) r.formulaNPlusFinalV16 = base;
    return base;
  });
  function zero(v){return v !== null && v !== undefined && String(v).trim() !== '' && Number(v) === 0;}
  var eligible = rs.map(function(r){return !r.tagForcedZeroV83 && minimum !== null && zero(r.asq) && zero(r.contAsqPct) && Number(r.targetQty) > 0;});
  var scenario = 'FORMULA_ORIGINAL', result = bases.slice();
  if (eligible.some(function(value){return value;}) && targetQty !== null && targetQty !== undefined && Number.isFinite(Number(targetQty)) && Number(targetQty) > 0) {
    ['ALL','HIGH_MID','HIGH'].some(function(scope){
      var candidate = bases.map(function(base,i){
        var range = rangeBucketV16_(rs[i].rangeSales);
        var selected = scope === 'ALL' || range === 'HIGH' || (scope === 'HIGH_MID' && range === 'MID');
        return eligible[i] && selected ? Math.max(base,minimum) : base;
      });
      if (candidate.reduce(function(sum,v){return sum+v;},0) <= Number(targetQty)) {
        result=candidate; scenario=scope; return true;
      }
      return false;
    });
  }
  var changed=0;
  rs.forEach(function(r,i){
    r.nPlusFinal=result[i];
    var applied=result[i]!==bases[i];
    if(applied) changed++;
    r.lowerBoundMetaV16={applied:applied,autoAdjustedBySystem:applied,noReviewRequired:applied,
      suppressC2Review:false,eligible:eligible[i],promo:jp,actualLower:minimum,scenario:scenario,
      targetQty:Number(r.targetQty),groupTargetQty:targetQty,formulaValue:r.formulaNPlusFinalV16,
      calculatedValue:result[i],reason:applied?'GROUP_MINIMUM_WITHIN_TARGET':'FORMULA_ORIGINAL'};
  });
  return {applied:changed>0,changed:changed,zeroTargetCount:0,promoValueCount:changed,
    unchanged:rs.length-changed,scenario:scenario,promo:jp,actualLower:minimum,reason:'GROUP_MINIMUM_WITHIN_TARGET'};
}

function ruleMatchCacheKeyV16_(record, promo) {
  return [
    normV2_(promo), normV2_(record.buyer), normV2_(record.kategori),
    parseCategoryCodeV3_(record.kategori), normV2_(record.divisi)
  ].join('\u001f');
}

function upperRuleCandidatesV16_(ruleSet, record, promo, matchCache) {
  var cacheKey = matchCache ? ruleMatchCacheKeyV16_(record, promo) : '';
  if (matchCache && Object.prototype.hasOwnProperty.call(matchCache, cacheKey)) {
    return matchCache[cacheKey];
  }
  var normalizedSet = { categoryRules:(ruleSet.normalizedCategoryRules || ruleSet.categoryRules || []) };
  var adjustSet = { categoryRules:(ruleSet.adjustCategoryRules || []) };
  var result = {
    normalized: matchingCategoryRulesV2_(normalizedSet, record.buyer, record.kategori, record.divisi, promo),
    adjust: matchingCategoryRulesV2_(adjustSet, record.buyer, record.kategori, record.divisi, promo)
  };
  if (matchCache) matchCache[cacheKey] = result;
  return result;
}

function evaluateRuleV16_(ruleSet, record, promo, matchCache) {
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

  var candidates = upperRuleCandidatesV16_(ruleSet, record, jp, matchCache && matchCache.upper);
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

  // Equal-specificity rules within one source must not silently use the first row.
  var ambiguous = [candidates.normalized, candidates.adjust].some(function(matches){
    if (!matches.length) return false;
    var signatures = {};
    matches.filter(function(match){return match.score === matches[0].score;}).forEach(function(match){
      signatures[ruleConfigSignatureV2_(match.cfg)] = true;
    });
    return Object.keys(signatures).length > 1;
  });
  if (ambiguous) {
    chosen = null;
    add('RULE_CONFLICT','Lebih dari satu batas atas berbeda dengan prioritas sama untuk '+(record.kategori||record.divisi||'-')+' / '+jp+'. Periksa baris master rule.','NEED_REVIEW');
  }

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

  // C2 pattern is evaluated independently of the automatic minimum.
  if (
      record.c2 !== null && record.c2 !== undefined &&
      Number.isFinite(Number(record.c2)) && Number(record.c2)>0) {
    var pattern = c2PatternV16_(record.nPlusFinal, record.c2);
    if (!pattern.valid) {
      add('C2_PATTERN_MISMATCH','N+ Final '+record.nPlusFinal+' tidak mengikuti pola C2 yang diizinkan: ¼ C2, ½ C2, 1 C2, 2 C2, 3 C2, dst. (C2 '+record.c2+').','WARNING',{
        actual:Number(record.nPlusFinal), c2:Number(record.c2)
      });
    }
  }

  var tag = normV2_(record.tag);
  if (tag && (ruleSet.noSettingTags||[]).indexOf(tag)>=0) {
    labels.push('TAG:'+tag);
    explanation.push('TAG '+record.tag+' tidak disetting N+: sistem menetapkan N+ = 0.');
  }

  var buyerCacheKey = matchCache ? ruleMatchCacheKeyV16_(record, jp) : '';
  var buyerWarnings;
  if (matchCache && Object.prototype.hasOwnProperty.call(matchCache.buyer, buyerCacheKey)) {
    buyerWarnings = matchCache.buyer[buyerCacheKey];
  } else {
    buyerWarnings = matchingBuyerWarningsV2_(ruleSet, record.buyer, jp, record.kategori, record.divisi);
    if (matchCache) matchCache.buyer[buyerCacheKey] = buyerWarnings;
  }
  if (buyerWarnings.length) {
    bounds.buyerWarningApplied = true;
    labels.push('KONFIRMASI BUYER');
    add('BUYER_CONFIRMATION','Konfirmasi ke Buyer '+(record.buyer||'-')+'.','CONFIRMATION_REQUIRED',{buyer:record.buyer||''});
  }

  // V30 lower rule is fixed business logic and no longer depends on
  // RULE_PROMO_PARAMETER. It is a system calculation, not a review warning.
  bounds.lower = jp==='TTM'?2:(['RPM','HAP','PHPIN','JSM'].indexOf(jp)>=0?1:null);
  var lbMeta = record.lowerBoundMetaV16 || null;
  if (lbMeta && lbMeta.reason === 'GROUP_MINIMUM_WITHIN_TARGET') explanation.push('Minimum '+lbMeta.actualLower+' diterapkan dengan skenario '+lbMeta.scenario+'; total cabang/PLU tidak melebihi target.');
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

/**
 * Pure, reusable N+ project engine.
 *
 * The first argument fully owns every calculation dependency. The optional
 * observer receives inert progress descriptions; it is deliberately not part
 * of the result and the normal one-argument API performs no side effects.
 */
function calculateProjectCore(input, observer) {
  input = input || {};
  var clock_ = typeof input.clock === 'function' ? input.clock : function () { return new Date().toISOString(); };
  var nowMs_ = typeof input.nowMs === 'function' ? input.nowMs : function () { return Date.now(); };
  var report_ = typeof observer === 'function' ? observer : function () {};
  var profileStages_ = input.profileStages === true;
  var stageTimings_ = {};
  function profileStart_() { return profileStages_ ? nowMs_() : 0; }
  function profileEnd_(name, started) {
    if (!profileStages_) return;
    stageTimings_[name] = (stageTimings_[name] || 0) + (nowMs_() - started);
  }
  var coreStartedMs_ = nowMs_();
  var performanceV50_ = {};
  var project = input.project || {};
  var targetRows = input.targetRows;
  var rawSources = input.rawSources;
  var masterContextV50_ = input.masterRuntime;

  if (!targetRows) throw new Error('Payload Target tidak tersedia.');
  if (!rawSources || !rawSources.length) throw new Error('Payload RAW tidak tersedia.');
  if (!masterContextV50_) throw new Error('Master runtime tidak tersedia.');

  var targetParseStarted_ = profileStart_();
  var targetParsed = input.targetParsed || parseTargetV2_(targetRows);
  profileEnd_('targetParsingMs', targetParseStarted_);
  var promo = normV2_(project.promoType || project.jenisPromo || '');
  var promoOptions = masterContextV50_.promoOptions || [];
  if (!promo || (promoOptions.length > 0 && promoOptions.indexOf(promo) === -1)) {
    throw new Error('Jenis Promo project historical belum valid. Pilih Jenis Promo dari master PERIODE N+ pada Data Preparation, simpan, lalu Calculate ulang. Project tidak perlu dibuat baru.');
  }
  var projectStart = parsePromoStartV2_(project.periodStart || project.promoStartDate);
  var projectEnd = parsePromoStartV2_(project.periodEnd || project.promoEndDate);
  if (!projectStart) throw new Error('Tanggal awal promo Project tidak valid.');
  if (!projectEnd) throw new Error('Tanggal akhir promo Project tidak valid.');

  var payload = { rawFilesPayload: rawSources };
  report_({ status:'RUNNING', stage:'BUILD_LOOKUPS', stageIndex:4, percent:30, message:'Master valid. Mapping Branch, Product, Store, Rule, dan Periode siap digunakan...' });
    var lookupStarted_ = profileStart_();
    var branchMap = masterContextV50_.branchMap;
    var targetLookup = buildTargetLookup_(targetParsed.items);
    var tokoMap = masterContextV50_.tokoMap;
    var tokoNameIndex = buildRekapTokoNameIndexV14_(tokoMap);
    var itemMap = masterContextV50_.itemMap;
    var ruleSet = masterContextV50_.ruleSet;
    var periodeLookup = masterContextV50_.periodeLookup;
    profileEnd_('lookupPreparationMs', lookupStarted_);
    if (!periodeLookup[promo]) throw new Error('Jenis Promo "' + promo + '" tidak ditemukan pada master PERIODE N+.');
    report_( { status: 'RUNNING', stage: 'PERIOD_CONFIG', stageIndex: 5, percent: 35, message: 'Jenis Promo ' + promo + ' ditemukan. Memvalidasi konfigurasi periode dan durasi promo...' });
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
    var rawStartedMsV50_ = nowMs_();
    payload.rawFilesPayload.forEach(function (f, rawIndex) {
      report_( {
        status: 'RUNNING', stage: 'RAW_INGEST', stageIndex: 6,
        percent: 36 + Math.round(((rawIndex + 1) / Math.max(rawFileTotal, 1)) * 8),
        message: 'Memproses RAW ' + (rawIndex + 1) + '/' + rawFileTotal + ': ' + String(f.fileName || '-'),
        processed: rawIndex + 1, total: rawFileTotal
      });
      if (f.rawHtmlText) ingested.push(ingestRawFile_(f.rawHtmlText, f.fileName));
      else ingested.push(ingestRawGrid_(f.rows2D, f.fileName));
    });
    performanceV50_.rawIngestMs = nowMs_() - rawStartedMsV50_;
    if (profileStages_) stageTimings_.rawIngestNormalizationMs = performanceV50_.rawIngestMs;
    var mergeStarted_ = profileStart_();
    var merged = mergeRawFiles_(ingested);
    profileEnd_('rawMergeMs', mergeStarted_);

    // V17: Range Sales is computed project-wide from SPD, NOT copied from RAW / REKAP TOKO.
    // The original value remains available in sourceRangeSales/masterRangeSales for audit.
    var rangeStarted_ = profileStart_();
    var rangeSales402020 = buildRangeSales402020V17_(merged.records);
    merged.records.forEach(function (r) {
      var rangeKey = normV2_(r.branch) + '||' + normV2_(r.store);
      var rangeInfo = rangeSales402020.map[rangeKey];
      r.rangeSales = rangeInfo ? rangeInfo.rangeSales : 'UNCLASSIFIED';
      r.rangeSalesRank = rangeInfo ? rangeInfo.rank : '';
      r.rangeSalesMethod = rangeInfo ? rangeInfo.method : 'SPD_40_40_20';
    });
    profileEnd_('rangeSales402020Ms', rangeStarted_);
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

    report_( { status: 'RUNNING', stage: 'GROUPING', stageIndex: 6, percent: 46, message: 'RAW digabung. Range Sales 40/40/20 dihitung dari SPD lalu record dikelompokkan Branch + PLU...', processed: merged.records.length, total: merged.records.length });

    var groupingStarted_ = profileStart_();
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
    profileEnd_('branchPluGroupingMs', groupingStarted_);

    var finalRecords = [], partials = [], seenBranchTarget = {}, branchStatsByGroupV50_ = {};
    var ruleMatchCacheV16_ = { upper:{}, buyer:{} };
    var periodWindowCacheV16_ = {};
    var classificationWarnedV14 = {};
    var missingStores = 0, missingPlu = 0, missingProductMaster = 0, missingC2 = 0, missingTargetOgm = 0,
      badTq = 0, badAsq = 0, missingPeriod = 0, negativeFinal = 0, param2Confirm = 0, ruleConflictRecords = 0;

    var groupKeys = Object.keys(groups);
    var groupTotal = groupKeys.length;
    var progressEvery = Math.max(1, Math.floor(groupTotal / 40));
    var formulaStartedMsV50_ = nowMs_();
    groupKeys.forEach(function (key, groupIndex) {
      var group = groups[key];
      var plu = group[0].plu;
      var rawBranch = group[0].branch;
      if (groupIndex === 0 || groupIndex === groupTotal - 1 || groupIndex % progressEvery === 0) {
        var calcPct = 48 + Math.round(((groupIndex + 1) / Math.max(groupTotal, 1)) * 38);
        report_( {
          status: 'RUNNING', stage: 'CALCULATING', stageIndex: 6, percent: calcPct,
          message: 'Menghitung N+, klasifikasi, periode, dan anomaly • Branch ' + rawBranch + ' • PLU ' + plu,
          branch: rawBranch, plu: plu, processed: groupIndex + 1, total: groupTotal
        });
      }
      var targetItem = targetLookup[plu];
      var targetBranch = resolveTargetBranchV75_(rawBranch, branchMap, targetItem && targetItem.targetOgmByBranch);
      var item = itemMap[plu] || null;
      var targetPreparationStarted_ = profileStart_();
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
      profileEnd_('targetQtyC2PreparationMs', targetPreparationStarted_);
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

      var branchCalculationStarted_ = profileStart_();
      var calc = calcBranchPluV2_(group);
      profileEnd_('branchPluCalculationMs', branchCalculationStarted_);
      branchStatsByGroupV50_[key] = calc.branchStats;
      // V16 LOWER BOUND: preserve the formula result, then evaluate the promo-specific
      // minimum as a Branch+PLU group against Target Qty, after forcing no-setting TAGs to zero.
      calc.records.forEach(function(r){
        r.formulaNPlusFinalV16 = r.nPlusFinal;
        if ((ruleSet.noSettingTags || []).indexOf(normV2_(r.tag)) >= 0 && normV2_(r.tag)) {
          r.tagForcedZeroV83 = true;
          r.nPlusFinal = 0;
        }
      });
      var lowerRuleStarted_ = profileStart_();
      var lowerTargetQtyV16 = resolveTargetQtyForLowerV16_(group, branchTargetQty);
      var lowerResultV16 = applyLowerBoundV16_(calc.records, promo, lowerTargetQtyV16);
      profileEnd_('lowerRuleProcessingMs', lowerRuleStarted_);
      var totalQty = calc.records.reduce(function (s, r) { return s + (Number(r.nPlusFinal) || 0); }, 0);
      var targetOgm = targetItem ? targetItem.targetOgmByBranch[targetBranch] : null;
      var gap = targetOgm === null || targetOgm === undefined ? null : Number(targetOgm) - totalQty;
      var deviasi = branchTargetQty !== null && Number(branchTargetQty) !== 0 ? (totalQty - Number(branchTargetQty)) / Number(branchTargetQty) : null;
      var classificationPartial = { totalTitip: 0, totalReguler: 0, unclassified: 0, maxNPlus: null, minNPlus: null };

      calc.records.forEach(function (r) {
        var classificationStarted_ = profileStart_();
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
        profileEnd_('classificationMs', classificationStarted_);

        var periodStarted_ = profileStart_();
        var periodRangeSales = normalizeRangeSalesV17_(r.rangeSales);
        var periodCacheKeyV16_ = normV2_(periodRangeSales) || 'ALL';
        var cachedWindowsV16_ = periodWindowCacheV16_[periodCacheKeyV16_];
        if (!cachedWindowsV16_) {
          cachedWindowsV16_ = {
            nas:resolveWindowV3_(periodeLookup, promo, periodRangeSales, DISTRIBUTION_NASIONAL, projectStart),
            titip:resolveWindowV3_(periodeLookup, promo, periodRangeSales, DISTRIBUTION_TITIP, projectStart)
          };
          periodWindowCacheV16_[periodCacheKeyV16_] = cachedWindowsV16_;
        }
        var winNas = cachedWindowsV16_.nas;
        var winTitip = cachedWindowsV16_.titip;
        var selectedWin = r.distributionType === DISTRIBUTION_TITIP ? winTitip :
          (r.distributionType === DISTRIBUTION_NASIONAL ? winNas : null);
        if (!selectedWin) {
          missingPeriod++;
          r.calcWindow = { nas: winNas, titip: winTitip, selected: null };
        } else r.calcWindow = { nas: winNas, titip: winTitip, selected: selectedWin };
        profileEnd_('periodLookupMs', periodStarted_);

        var formulaOriginalV16 = Math.max(0, roundNPlusV2_(
          r.formulaNPlusFinalV16 === undefined ? r.nPlusFinal : r.formulaNPlusFinalV16
        ));
        var n = Math.max(0, roundNPlusV2_(r.nPlusFinal));
        r.nPlusFinal = n;
        r.nPlusCalculated = n;
        r.nPlusAdjusted = n;
        r.originalNPlusFinal = formulaOriginalV16;
        r.preSndNPlusFinal = n;

        var ruleStarted_ = profileStart_();
        var anomaly = evaluateRuleV16_(ruleSet, r, promo, ruleMatchCacheV16_);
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
        profileEnd_('upperC2RuleAnomalyMs', ruleStarted_);
       var rawTq = r.sourceTargetQty;
       var rawTqText = rawTq === null || rawTq === undefined ? '' : String(rawTq).trim();
       if (rawTqText === '') badTq++;
       else if (rawTqText !== '-' && !Number.isFinite(Number(String(rawTqText).replace(/,/g, '')))) badTq++;
       var rawAsq = r.sourceAsq;
       var rawAsqText = rawAsq === null || rawAsq === undefined ? '' : String(rawAsq).trim();
       if (rawAsqText !== '-' && rawAsqText !== '' && !Number.isFinite(Number(String(rawAsqText).replace(/,/g, '')))) badAsq++;
        if (Number(r.nPlusFinal) < 0) negativeFinal++;
        var partialAggregationStarted_ = profileStart_();
        if (r.distributionType === DISTRIBUTION_TITIP) classificationPartial.totalTitip += n;
        else if (r.distributionType === DISTRIBUTION_NASIONAL) classificationPartial.totalReguler += n;
        else classificationPartial.unclassified += n;
        classificationPartial.maxNPlus = classificationPartial.maxNPlus === null ? n : Math.max(classificationPartial.maxNPlus, n);
        classificationPartial.minNPlus = classificationPartial.minNPlus === null ? n : Math.min(classificationPartial.minNPlus, n);
        profileEnd_('partialSummaryConstructionMs', partialAggregationStarted_);
        var materializationStarted_ = profileStart_();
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
          updatedAt: clock_(), updatedBy: '',
          distributionType: r.distributionType,
          nPlusAfterReview: n, nPlusAfterSND: '', reviewStatus: r.status === 'NORMAL' ? 'NOT_REVIEWED' : 'PENDING', sndAction: '', sndMatchStatus: '',
          ruleBoundsJson: JSON.stringify(anomaly.bounds || {}), staticFlagsJson: JSON.stringify(anomaly.staticFlags || []),
          ruleMatched: anomaly.ruleMatched || '', ruleExplanation: anomaly.explanation.join(' | '), targetOgm: targetOgm,
          calculationWindowNasStart: r.calcWindow && r.calcWindow.nas ? clientDateValue_(r.calcWindow.nas.startDate) : '',
          calculationWindowNasEnd: r.calcWindow && r.calcWindow.nas ? clientDateValue_(r.calcWindow.nas.endDate) : '',
          calculationWindowTitipStart: r.calcWindow && r.calcWindow.titip ? clientDateValue_(r.calcWindow.titip.startDate) : '',
          calculationWindowTitipEnd: r.calcWindow && r.calcWindow.titip ? clientDateValue_(r.calcWindow.titip.endDate) : '',
          calculationWindowPromo: promo,
          sourceRangeSales: r.sourceRangeSales, sourceJenis: r.sourceJenis, sourceType: r.sourceType, sourceSpd: r.sourceSpd, sourceHk: r.sourceHk, sourceTanggalBuka: r.sourceTanggalBuka,
          sourceAsq: r.sourceAsq, sourceContAsqPct: r.sourceContAsqPct, sourceTargetQty: r.sourceTargetQty,
          classificationSource: r.classificationSource,
          buyer: r.buyer || '', kategori: r.kategori || '', subKategori: r.subKategori || '',
          divisi: r.divisi || '', prinsipal: r.prinsipal || '', tag: r.tag || '',
          targetBranch: targetBranch, masterRangeSales: r.masterRangeSales || '', masterAreaToko: r.masterAreaToko || '',
          calculationWindowStart: r.calcWindow && r.calcWindow.selected ? clientDateValue_(r.calcWindow.selected.startDate) : '',
          calculationWindowEnd: r.calcWindow && r.calcWindow.selected ? clientDateValue_(r.calcWindow.selected.endDate) : '',
          periodRuleKey: r.calcWindow && r.calcWindow.selected ? r.calcWindow.selected.ruleKey : '',
          productMasterFound: r.productMasterFound || 'NO',
          rangeSalesRank: r.rangeSalesRank === undefined ? '' : r.rangeSalesRank,
          rangeSalesMethod: r.rangeSalesMethod || 'SPD_40_40_20'
        });
        profileEnd_('recordMaterializationMs', materializationStarted_);
      });
      var partialRowStarted_ = profileStart_();
      partials.push({
        plu: plu, deskripsi: targetItem ? targetItem.descp : '', c2: targetItem ? targetItem.c2 : null,
        branch: rawBranch, targetBranch: targetBranch, targetOgmBranch: targetOgm,
        targetOgmTotal: targetItem && targetItem.total !== '' && targetItem.total !== '-' ? Number(targetItem.total) : null,
        targetQtyBranch: branchTargetQty, totalTitip: classificationPartial.totalTitip, totalReguler: classificationPartial.totalReguler, unclassified: classificationPartial.unclassified,
        maxNPlus: classificationPartial.maxNPlus, minNPlus: classificationPartial.minNPlus
      });
      profileEnd_('partialSummaryConstructionMs', partialRowStarted_);
    });
    performanceV50_.calculationAndRulesMs = nowMs_() - formulaStartedMsV50_;

    report_( { status: 'RUNNING', stage: 'VALIDATION', stageIndex: 7, percent: 91, message: 'Kalkulasi selesai. Menjalankan final validation dan pengecekan blocking issue...', processed: finalRecords.length, total: finalRecords.length });
    var validationStarted_ = profileStart_();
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
    profileEnd_('validationMs', validationStarted_);
    warnings = warnings.concat(merged.warnings || []);
    report_( { status: 'RUNNING', stage: 'CONSOLIDATION', stageIndex: 8, percent: 96, message: 'Menyusun ALL Summary serta hasil Nasional / Titip...' });
    var allSummaryStarted_ = profileStart_();
    var allSummaryResult = aggregateAllSummary_(partials);
    profileEnd_('allSummaryMs', allSummaryStarted_);
    performanceV50_.inputValidationMs = 0;
    performanceV50_.masterReadAndLookupMs = 0;
    performanceV50_.serverBeforeResponseMs = nowMs_() - coreStartedMs_;

    var resultNormalizationStarted_ = profileStart_();
    var calculationResponse = {
      success: true, records: finalRecords, warnings: warnings, duplicates: merged.duplicates,
      partials: partials, summary: allSummaryResult, branches: targetParsed.branches,
      branchStatsByGroup: branchStatsByGroupV50_,
      validation: validations,
      meta: { promoType: promo, targetItems: targetParsed.items.length, rawCount: merged.records.length,
        missingStores: missingStores, missingPlu: missingPlu, missingProductMaster: missingProductMaster,
        missingC2: missingC2, missingTargetOgm: missingTargetOgm, missingPeriod: missingPeriod,
        ruleConflicts: ruleConflictRecords,
        masterRuleConflictsTotal: (ruleSet.conflicts || []).length,
        promoDurationDays: promoDurationDays, promoDurationValid: promoDurationValid,
        rangeSalesMethod: 'SPD_40_40_20', rangeSalesHighStores: rangeSales402020.highCount,
        rangeSalesMiddleStores: rangeSales402020.middleCount, rangeSalesLowStores: rangeSales402020.lowCount,
        rangeSalesMissingSpdStores: rangeSales402020.missingSpdStores,
        calculationPersistence: 'SESSION_ONLY_UNTIL_SAVE',
        performance: {
          inputValidationMs: performanceV50_.inputValidationMs,
          masterReadAndLookupMs: performanceV50_.masterReadAndLookupMs,
          rawIngestMs: performanceV50_.rawIngestMs,
          calculationAndRulesMs: performanceV50_.calculationAndRulesMs,
          serverBeforeResponseMs: performanceV50_.serverBeforeResponseMs,
          masterFullSheetReads: masterContextV50_.fullSheetReads,
          spreadsheetWritesBeforeResponse: 0,
          sourceSnapshotWritesBeforeResponse: 0
        },
        blockingValidationCount: validations.filter(function (x) { return x.level === 'error'; }).length }
    };
  profileEnd_('resultNormalizationMs', resultNormalizationStarted_);
  calculationResponse.stats = {
    rawIngestMs: performanceV50_.rawIngestMs,
    calculationAndRulesMs: performanceV50_.calculationAndRulesMs,
    coreTotalMs: nowMs_() - coreStartedMs_
  };
  if (profileStages_) calculationResponse.stats.stageTimings = stageTimings_;
  return calculationResponse;
}
