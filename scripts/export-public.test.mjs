import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportPublic } from './export-public.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const base = mkdtempSync(join(tmpdir(), 'pub-'));
try {
  const target = join(base, 'out');
  const r = exportPublic(root, target, { secrets: [] }); // the real list depends on the machine (the OS user name is a word in CI)
  assert.deepEqual(r.problems, [], r.problems.join('; '));
  assert.ok(r.copied > 100); // internalSkipped is 0 in the public repository itself
  for (const f of ['LICENSE', 'NOTICE', 'README.md', 'easyeda-plugin/server/index.mjs', 'extension/images/logo.png']) assert.ok(existsSync(join(target, f)), f);
  for (const f of ['TASK.md', 'phase2-firmware', 'docs/release-plan.md']) assert.ok(!existsSync(join(target, f)), `${f} must stay internal`);
  assert.ok(existsSync(join(target, '.git')), 'git init was run, nothing committed');
  // the private-string scan stops the export (no folder is left half written)
  const leak = exportPublic(root, join(base, 'leak'), { secrets: ['Apache License'], init: false });
  assert.ok(leak.problems.some(p => /private string in LICENSE/.test(p)), 'a private string in a release file is reported');
  assert.ok(!existsSync(join(base, 'leak')), 'and nothing is written');
  // an existing clone is updated in place: stale files go, .git stays; uncommitted work is refused
  {
    const { execFileSync } = await import('node:child_process');
    const git = (...x) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...x], { cwd: target, stdio: 'pipe' });
    git('add', '-A'); git('commit', '-q', '-m', 'first');
    writeFileSync(join(target, 'stale.txt'), 'x'); git('add', '-A'); git('commit', '-q', '-m', 'stale');
    const u = exportPublic(root, target, { secrets: [] });
    assert.deepEqual(u.problems, []); assert.ok(!existsSync(join(target, 'stale.txt')), 'a file that is not released any more is removed'); assert.ok(existsSync(join(target, 'LICENSE')));
    writeFileSync(join(target, 'LICENSE'), 'edited');
    assert.ok(exportPublic(root, target, { secrets: [] }).problems.some(p => /uncommitted/.test(p)));
  }
  // a folder that is not empty is refused
  mkdirSync(join(base, 'full')); writeFileSync(join(base, 'full', 'x'), '1');
  assert.ok(exportPublic(root, join(base, 'full'), { secrets: [] }).problems.some(p => /not empty/.test(p)));
  console.log('export-public ok');
} finally { rmSync(base, { recursive: true, force: true }); }
