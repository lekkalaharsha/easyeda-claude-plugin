// Classifies every tracked file as `release` (goes public) or `internal` (stays in our system), using scripts/release-manifest.json.
// Internal wins over release (docs/ is release except the internal files listed). Fails when a tracked file matches neither list, so a new
// file can never reach the public repository by accident. `node scripts/release-files.mjs --list` prints both lists.
import { readFileSync, realpathSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

export function classify(files, manifest) {
  const hit = (list, f) => list.some(p => (p.endsWith('/') ? f.startsWith(p) : f === p));
  const out = { release: [], internal: [], unclassified: [] };
  for (const f of files) {
    if (hit(manifest.internal, f)) out.internal.push(f);
    else if (hit(manifest.release, f)) out.release.push(f);
    else out.unclassified.push(f);
  }
  return out;
}

// files a public release must contain, whatever else changes
export const REQUIRED = ['LICENSE', 'NOTICE', 'README.md', 'SECURITY.md', 'PRIVACY.md', 'easyeda-plugin/.claude-plugin/plugin.json', 'easyeda-plugin/server/index.mjs', 'easyeda-plugin/server/cli-handlers.js', '.claude-plugin/marketplace.json'];

// Run as a script only when this file is the entry point. Compare real paths as URLs: a plain string compare fails on Windows (drive-letter case,
// junctions) and the checks would then silently do nothing and exit 0.
if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === pathToFileURL(realpathSync(fileURLToPath(import.meta.url))).href) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const manifest = JSON.parse(readFileSync(new URL('./release-manifest.json', import.meta.url), 'utf8'));
  const files = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
  const c = classify(files, manifest);
  const missing = REQUIRED.filter(f => !c.release.includes(f));
  if (process.argv.includes('--list')) console.log(JSON.stringify({ internal: c.internal, releaseCount: c.release.length }, null, 1));
  if (c.unclassified.length || missing.length) {
    console.error(`release-files: FIX\n${c.unclassified.map(f => ` - not classified: ${f}`).join('\n')}${missing.map(f => ` - required for release but missing: ${f}`).join('\n')}`);
    process.exit(1);
  }
  console.log(`release-files ok (${c.release.length} release, ${c.internal.length} internal)`);
}
