import assert from 'node:assert/strict';
import { bundleProblems, scanDiff, versionProblems } from './precommit-check.mjs';

const diff = `diff --git a/a.md b/a.md
+++ b/a.md
@@ -0,0 +1,3 @@
+nothing here
+the code is ABCD-EFGH-JKLM-NPQR
+contact someone@example.org
-removed line with someone@example.org
`;
const hits = scanDiff(diff, ['abcd-efgh-jklm-npqr', 'someone@example.org']);
assert.equal(hits.length, 2, 'two added lines hit; the removed line does not count');
assert.ok(hits.every(h => h.file === 'a.md'));
assert.ok(hits.every(h => !JSON.stringify(h).includes('someone@example.org')), 'the report never repeats the private string');
assert.deepEqual(scanDiff('+++ b/x\n+clean line\n', ['secret1']), []);
assert.deepEqual(versionProblems(), [], 'plugin.json and SERVER_VERSION agree in the repository');
assert.equal(bundleProblems(['server/src/engine.js']).length, 1);
assert.deepEqual(bundleProblems(['server/src/engine.js', 'easyeda-plugin/server/index.mjs']), []);
assert.deepEqual(bundleProblems(['docs/gaps.md']), []);
assert.equal(bundleProblems(['extension/src/index.ts']).length, 1);
assert.deepEqual(bundleProblems(['extension/src/index.ts', 'easyeda-plugin/server/cli-handlers.js']), []);
console.log('precommit-check ok');
{
  // the repository owner is public on purpose: the OS user name inside it is not a hit, a bare user name still is
  const { scanDiff: scan } = await import('./precommit-check.mjs');
  const nl = String.fromCharCode(10), u = 'har' + 'sh', owner = 'lekkala' + u + 'a'; // built from parts so this file holds no private string itself
  assert.deepEqual(scan('+++ b/README.md' + nl + '+install ' + owner + '/easyeda-claude-plugin', [u]), []);
  assert.equal(scan('+++ b/README.md' + nl + '+path C:/Users/' + u + '/x', [u]).length, 1);
  console.log('public strings ok');
}
