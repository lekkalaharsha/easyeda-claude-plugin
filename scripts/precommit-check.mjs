// Run before every commit: node scripts/precommit-check.mjs   (exit 1 when something must be fixed)
// 1. No private strings in the lines about to be committed: the pairing code, the git author e-mail, the OS user name in a path.
//    The strings are read from this machine at run time and never written into the repository.
// 2. The plugin version and the server version agree.
// 3. If server sources are staged, the rebuilt bundle is staged too (CI fails on a stale bundle).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const git = (...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8', maxBuffer: 100e6 });

/** Names that are public on purpose (the repository owner in the install command); they are blanked before a line is scanned, so the OS user name
 *  buried inside them is not a hit. Add only what is already visible to everyone. */
export const PUBLIC_STRINGS = ['lekkalaharsha'];
export const withoutPublic = text => PUBLIC_STRINGS.reduce((t, p) => t.split(new RegExp(p, 'gi')).join(' '.repeat(p.length)), String(text));

/** Private strings of this machine (lower case, at least 4 characters). */
export function privateStrings() {
  const out = new Set();
  const add = s => { s = String(s ?? '').trim().toLowerCase(); if (s.length >= 4) out.add(s); };
  const pair = join(homedir(), '.easyeda-bridge-pairing');
  if (existsSync(pair)) { const code = readFileSync(pair, 'utf8').trim(); add(code); add(code.replace(/-/g, '')); }
  try { add(git('log', '-1', '--format=%ae')); } catch {}
  try { add(git('config', 'user.email')); } catch {}
  add(userInfo().username);
  return [...out];
}

/** text with every occurrence of str (compared in lower case) replaced by ***; no regular expression, so nothing to escape */
function mask(text, str) {
  const low = text.toLowerCase();
  let out = '', i = 0;
  for (;;) {
    const j = low.indexOf(str, i);
    if (j < 0) return out + text.slice(i);
    out += text.slice(i, j) + '***';
    i = j + str.length;
  }
}

/** Lines (added ones only) of a unified diff that contain a private string. Returns [{file, line, hit}]. */
export function scanDiff(diff, strings) {
  const hits = [];
  let file = '';
  for (const raw of diff.split('\n')) {
    if (raw.startsWith('+++ ')) { file = raw.slice(6); continue; }
    if (!raw.startsWith('+') || raw.startsWith('+++')) continue;
    const low = withoutPublic(raw).toLowerCase();
    const hit = strings.find(s => low.includes(s));
    if (!hit) continue;
    // show the line with every private string masked: the report must never repeat what it found
    let shown = raw.slice(1);
    for (const str of strings) shown = mask(shown, str);
    hits.push({ file, line: shown.slice(0, 80), hit: hit.length > 6 ? `${hit.slice(0, 3)}...` : '(short string)' });
  }
  return hits;
}

export function versionProblems() {
  const plugin = JSON.parse(readFileSync(join(root, 'easyeda-plugin/.claude-plugin/plugin.json'), 'utf8')).version;
  const server = readFileSync(join(root, 'server/src/index.js'), 'utf8').match(/SERVER_VERSION = '([^']+)'/)?.[1];
  return plugin === server ? [] : [`plugin.json says ${plugin} but SERVER_VERSION is ${server}: bump both together`];
}

export function bundleProblems(stagedFiles) {
  // server sources build index.mjs; extension sources build cli-handlers.js (each bundle only changes when its own sources do)
  const out = [];
  if (stagedFiles.some(f => /^server\/src\//.test(f)) && !stagedFiles.includes('easyeda-plugin/server/index.mjs')) out.push('server sources are staged but easyeda-plugin/server/index.mjs is not: run `cd server && npm test` and stage the rebuilt bundles');
  if (stagedFiles.some(f => /^extension\/src\//.test(f)) && !stagedFiles.includes('easyeda-plugin/server/cli-handlers.js')) out.push('extension sources are staged but easyeda-plugin/server/cli-handlers.js is not: run `cd server && npm test` and stage the rebuilt bundles');
  return out;
}

// Run as a script only when this file is the entry point. Compare real paths as URLs: a plain string compare fails on Windows (drive-letter case,
// junctions) and the checks would then silently do nothing and exit 0.
if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === pathToFileURL(realpathSync(fileURLToPath(import.meta.url))).href) {
  const problems = [];
  const staged = git('diff', '--cached', '--name-only').split('\n').filter(Boolean);
  const hits = scanDiff(git('diff', '--cached', '--unified=0'), privateStrings());
  for (const h of hits) problems.push(`private string (${h.hit}) in ${h.file}: ${h.line}`);
  problems.push(...versionProblems(), ...bundleProblems(staged));
  if (problems.length) { console.error('precommit-check: FIX BEFORE COMMITTING\n - ' + problems.join('\n - ')); process.exit(1); }
  console.log(`precommit-check ok (${staged.length} staged file(s), no private strings, versions agree)`);
}
