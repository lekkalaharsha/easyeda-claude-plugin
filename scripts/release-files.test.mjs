import assert from 'node:assert/strict';
import { classify } from './release-files.mjs';
const m = { internal: ['TASK.md', 'docs/x.md', 'phase2/'], release: ['README.md', 'docs/', 'server/'] };
const c = classify(['README.md', 'TASK.md', 'docs/a.md', 'docs/x.md', 'phase2/x/y.js', 'server/a.js', 'stray.txt'], m);
assert.deepEqual(c.release, ['README.md', 'docs/a.md', 'server/a.js']);
assert.deepEqual(c.internal, ['TASK.md', 'docs/x.md', 'phase2/x/y.js'], 'internal wins over a release folder');
assert.deepEqual(c.unclassified, ['stray.txt'], 'a file on neither list is reported');
console.log('release-files test ok');
