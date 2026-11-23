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
  }
};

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
  Utilities: {
    DigestAlgorithm: { SHA_256: 'sha256' },
    computeDigest: (_, value) => Array.from(require('node:crypto').createHash('sha256').update(value).digest()),
    base64Encode: bytes => Buffer.from(bytes).toString('base64'),
    base64EncodeWebSafe: bytes => Buffer.from(bytes).toString('base64url'),
    base64Decode: value => Array.from(Buffer.from(value, 'base64')),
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

const html = fs.readFileSync('Index.html', 'utf8');
assert.match(html, /batchSize=8/);
assert.match(html, /start\+batchSize<missing\.length/);
console.log('PASS: Matrix PLU/context columns are cached per user and snapshot only across multiple batches; changed snapshots reload; batches use the server-supported maximum.');
