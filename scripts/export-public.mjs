// Build the public repository content: a NEW folder holding only the files the manifest calls `release`, taken from the last commit
// (HEAD), so internal files and the private history never travel. It runs `git init` there and leaves everything uncommitted for a
// last look; it publishes nothing and talks to no server. Usage: node scripts/export-public.mjs <target-folder>
// A folder that is a clean clone of the public repository is updated in place (files removed upstream disappear); commit and push by hand.
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { classify, REQUIRED } from './release-files.mjs';
import { privateStrings, withoutPublic } from './precommit-check.mjs';

/** Export HEAD's release files into `target` (must be missing or empty). Returns {copied, internalSkipped, problems}. */
export function exportPublic(root, target, { init = true, secrets = privateStrings() } = {}) {
  const git = (...a) => execFileSync('git', a, { cwd: root, maxBuffer: 1 << 28 });
  const manifest = JSON.parse(readFileSync(join(root, 'scripts', 'release-manifest.json'), 'utf8'));
  const files = git('ls-tree', '-r', '--name-only', 'HEAD').toString('utf8').split('\n').filter(Boolean);
  const c = classify(files, manifest);
  const problems = [];
  for (const f of c.unclassified) problems.push(`not classified: ${f}`);
  for (const f of REQUIRED) if (!c.release.includes(f)) problems.push(`required file missing: ${f}`);
  // an existing clone of the PUBLIC repository (has .git, nothing uncommitted) is updated in place: every file except .git is replaced
  const update = existsSync(join(target, '.git'));
  if (update) {
    if (execFileSync('git', ['status', '--porcelain'], { cwd: target }).toString().trim()) problems.push(`${target} has uncommitted changes`);
  }
  else if (existsSync(target) && readdirSync(target).length) problems.push(`target ${target} is not empty`);
  if (problems.length) return { copied: 0, internalSkipped: c.internal.length, problems };
  const blobs = c.release.map(f => [f, git('show', `HEAD:${f}`)]);
  for (const [f, data] of blobs) { const text = withoutPublic(data.toString('utf8')).toLowerCase(); for (const s of secrets) if (s && text.includes(String(s).toLowerCase())) problems.push(`private string in ${f}`); }
  if (problems.length) return { copied: 0, internalSkipped: c.internal.length, problems }; // nothing written
  if (update) for (const e of readdirSync(target)) if (e !== '.git') rmSync(join(target, e), { recursive: true, force: true });
  for (const [f, data] of blobs) { mkdirSync(dirname(join(target, f)), { recursive: true }); writeFileSync(join(target, f), data); }
  if (!problems.length && init && !update) execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: target });
  return { copied: c.release.length, internalSkipped: c.internal.length, problems };
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === pathToFileURL(realpathSync(fileURLToPath(import.meta.url))).href) {
  const target = process.argv[2] && resolve(process.argv[2]);
  if (!target) { console.error('usage: node scripts/export-public.mjs <new-folder>'); process.exit(2); }
  const r = exportPublic(fileURLToPath(new URL('..', import.meta.url)), target);
  if (r.problems.length) { console.error(`export-public: STOP\n${r.problems.map(p => ` - ${p}`).join('\n')}`); process.exit(1); }
  console.log(`export-public ok: ${r.copied} files in ${target} (${r.internalSkipped} internal files left out). Nothing is committed or pushed: review, then commit and push by hand.`);
}
