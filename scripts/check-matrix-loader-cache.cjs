const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const zlib = require('node:zlib');

const cacheValues = new Map();
const cache = {
  get(key) {
    return cacheValues.has(key) ? cacheValues.get(key) : null;
  },
  getAll(keys) {
    const result = {};
    keys.forEach(key => {
      if (cacheValues.has(key)) result[key] = cacheValues.get(key);
    });
    return result;
  },
  put(key, value) {
    cacheValues.set(key, value);
  },
  putAll(entries) {
    Object.entries(entries).forEach(([key, value]) => cacheValues.set(key, value));
  },
  remove(key) {
    cacheValues.delete(key);
  },
  removeAll(keys) {
    keys.forEach(key => cacheValues.delete(key));
  }
};
const scriptProperties = new Map();
let uuid = 0;

function blob(bytes, contentType) {
  const buffer = Buffer.isBuffer(bytes) || Array.isArray(bytes)
    ? Buffer.from(bytes)
    : Buffer.from(String(bytes), 'utf8');
  return {
    getBytes: () => Array.from(buffer),
    getDataAsString: () => buffer.toString('utf8'),
    contentType
  };
}

const context = {
  Logger: { log() {} },
  CacheService: { getUserCache: () => cache },
  PropertiesService: {
    getScriptProperties: () => ({
      getProperty: key => scriptProperties.get(key) || null,
      setProperty: (key, value) => scriptProperties.set(key, value)
    })
  },
  Utilities: {
    DigestAlgorithm: { SHA_256: 'sha256' },
    computeDigest: (_, value) => Array.from(require('node:crypto').createHash('sha256').update(value).digest()),
    base64Encode: bytes => Buffer.from(bytes).toString('base64'),
    base64EncodeWebSafe: bytes => Buffer.from(bytes).toString('base64url'),
    base64Decode: value => Array.from(Buffer.from(value, 'base64')),
    getUuid: () => `revision-${++uuid}`,
    newBlob: blob,
    gzip: value => blob(zlib.gzipSync(Buffer.from(value.getBytes()))),
    ungzip: value => blob(zlib.gunzipSync(Buffer.from(value.getBytes())))
  }
};
vm.createContext(context);
vm.runInContext(fs.readFileSync('Code.js', 'utf8'), context);

let sheetReads = 0;
const sheet = {
  getRange(row, column, count) {
    return {
      getValues() {
        sheetReads++;
        if (column === 5) return [['100'], ['200'], ['100']];
        if (column === 12) return [['{"context":1}'], ['{"context":2}'], ['{"context":3}']];
        throw new Error('Unexpected range read.');
      }
    };
  }
};
const manifest = { version: 'NPLUS_SIMPLE_V82', savedAt: '2026-11-04T10:00:00Z', totalRecords: 3 };

const first = context.historicalV98MatrixColumns_('P-CACHE', manifest, sheet, 3, true);
assert.equal(first.cacheHit, false);
assert.equal(sheetReads, 2, 'cache miss reads PLU and context once');

const cached = context.historicalV98MatrixColumns_('P-CACHE', manifest, {
  getRange() {
    throw new Error('Cache hit must not reread the spreadsheet columns.');
  }
}, 3, true);
assert.equal(cached.cacheHit, true);
assert.deepEqual(Array.from(cached.pluValues, row => row[0]), ['100', '200', '100']);
assert.deepEqual(Array.from(cached.contextValues, row => row[0]), [
  '{"context":1}', '{"context":2}', '{"context":3}'
]);
assert.equal(sheetReads, 2);

const changedManifest = { ...manifest, savedAt: '2026-11-04T10:01:00Z' };
const refreshed = context.historicalV98MatrixColumns_('P-CACHE', changedManifest, sheet, 3, true);
assert.equal(refreshed.cacheHit, false, 'a newly saved snapshot must not reuse stale cached columns');
assert.equal(sheetReads, 4);

let smallProjectReads = 0;
const uncached = context.historicalV98MatrixColumns_('P-SMALL', manifest, {
  getRange(row, column) {
    return {
      getValues() {
        smallProjectReads++;
        return column === 5 ? [['100'], ['200'], ['100']] : [['a'], ['b'], ['c']];
      }
    };
  }
}, 3, false);
assert.equal(uncached.cacheHit, false);
assert.equal(smallProjectReads, 2);

let targetReads = 0;
const targetMeta = { rows:[], byBranchPlu:{}, byPlu:{} };
context.readProjectSimpleTargetMetaV70_ = () => {
  targetReads++;
  return targetMeta;
};
const targetMiss = context.historicalV98TargetMetaV100_('P-DERIVED', manifest, {});
const targetHit = context.historicalV98TargetMetaV100_('P-DERIVED', manifest, {});
assert.equal(targetMiss.cacheHit, false);
assert.equal(targetHit.cacheHit, true);
assert.equal(targetReads, 1, 'target metadata should be reused from the per-user cache');
const targetKey = context.historicalV98SnapshotCacheKeyV100_('P-DERIVED', manifest, 'TARGET');
cacheValues.set(targetKey + '_M', '{corrupt');
assert.equal(context.historicalV98TargetMetaV100_('P-DERIVED', manifest, {}).cacheHit, false);
assert.equal(targetReads, 2, 'corrupt cache data should fall back to spreadsheet-derived metadata');
const legacyManifest = { ...manifest, version:'NPLUS_SIMPLE_V78' };
assert.equal(context.historicalV98TargetMetaV100_('P-DERIVED', legacyManifest, {}).cacheHit, false,
  'V78 and V82 snapshots must not share derived metadata cache entries');
assert.equal(targetReads, 3);

let sndReads = 0;
context.simpleSndStateMapV96_ = () => ({ record:++sndReads });
context.simpleV70Manifest_ = () => manifest;
const sndMiss = context.historicalV98SndMapV100_('P-DERIVED', manifest, {});
const sndHit = context.historicalV98SndMapV100_('P-DERIVED', manifest, {});
assert.equal(sndMiss.cacheHit, false);
assert.equal(sndHit.cacheHit, true);
assert.equal(sndReads, 1);
context.historicalV98AdvanceSndRevisionV100_('P-DERIVED', {});
const sndAfterUpdate = context.historicalV98SndMapV100_('P-DERIVED', manifest, {});
assert.equal(sndAfterUpdate.cacheHit, false, 'SND writes must change the cache revision');
assert.equal(sndReads, 2);

context.PropertiesService.getScriptProperties = () => { throw new Error('Unavailable'); };
const sndFallback = context.historicalV98SndMapV100_('P-DERIVED', manifest, {});
assert.equal(sndFallback.cacheHit, false);
assert.equal(sndReads, 3, 'unavailable revision metadata must bypass cached SND state');

const html = fs.readFileSync('Index.html', 'utf8');
const server = fs.readFileSync('Code.js', 'utf8');
assert.match(html, /var matrixBatchSizeV100_=8/);
assert.match(html, /var matrixConcurrencyV100_=3/);
assert.match(html, /onProgressCallbacks/);
assert.match(html, /matrixWarmRequestedV100_/);
assert.match(server, /NPLUS_SIMPLE_V78','NPLUS_SIMPLE_V82/);
console.log('PASS: Matrix columns and derived maps use per-user snapshot caching; corrupted cache falls back; SND revision invalidates; batch size and concurrency are bounded.');
