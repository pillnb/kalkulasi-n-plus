const cp = require('node:child_process');
for (const file of ['check-contracts', 'compare-primitives', 'compare-mappers',
  'compare-filters', 'compare-build-filters', 'compare-update-views',
  'compare-snd-summary', 'compare-audit', 'compare-finalize-batch',
  'check-search-debounce', 'check-targeted-review-refresh',
  'compare-matrix-context', 'check-matrix-windowing',
  'compare-snd-snapshot-io', 'compare-finalization-context',
  'check-long-action-busy', 'check-calculation-transport',
  'check-session-workflow', 'check-product-review-board']) {
  cp.execFileSync(process.execPath, ['scripts/' + file + '.cjs'], { stdio: 'inherit' });
}
cp.execFileSync('git', ['diff', '--check'], { stdio: 'inherit' });
