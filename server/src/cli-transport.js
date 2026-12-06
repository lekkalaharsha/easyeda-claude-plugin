// Second way to reach EasyEDA: the desktop client's own command line (`easyeda-pro invoke`, client 4.1.70+).
// No extension install, no pairing, no "Claude > Connect" click: the CLI talks to the editor window the user already has open.
//
// What runs in the editor is NOT arbitrary code: it is the same bundle of fixed handlers the extension uses (cli-handlers.js,
// built from extension/src), and the dispatcher below refuses any method that is not in that list. Our server-side rules
// (checkpoint gates, DRC gate, router lock) sit in front of this transport exactly as they do in front of the extension.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const CLI = () => process.env.EASYEDA_CLI || 'easyeda-pro';
export const transportMode = () => (['bridge', 'cli', 'auto'].includes(process.env.EASYEDA_TRANSPORT) ? process.env.EASYEDA_TRANSPORT : 'bridge');

/** Run the CLI; resolves {code, stdout}. Rejects with err.noCli when the program is not installed. */
function run(args, input, timeoutMs) {
  return new Promise((resolve, reject) => {
    let child;
    // cwd: the client writes a debug.log into its working folder
    let cwd = join(homedir(), '.easyeda-bridge-run');
    try { mkdirSync(cwd, { recursive: true, mode: 0o700 }); } catch { cwd = homedir(); }
    try { child = spawn(CLI(), args, { windowsHide: true, cwd }); } catch (e) { return reject(Object.assign(new Error(`EasyEDA CLI not usable: ${e.message}`), { noCli: true })); }
    let out = '', err = '', done = false;
    const finish = fn => { if (!done) { done = true; clearTimeout(timer); fn(); } };
    const timer = setTimeout(() => { child.kill(); finish(() => reject(Object.assign(new Error(`EasyEDA CLI did not answer within ${Math.round(timeoutMs / 1000)}s. The call may still complete in the editor: check before repeating it.`), { timedOut: true }))); }, timeoutMs);
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('error', e => finish(() => reject(Object.assign(new Error(e.code === 'ENOENT' ? 'EasyEDA CLI (easyeda-pro) is not installed or not on PATH' : e.message), { noCli: true }))));
    child.on('close', code => finish(() => resolve({ code, stdout: out, stderr: err })));
    // The CLI may exit before it has read all of the code (bad session, not connected): the write then fails with EPIPE, and an
    // unhandled 'error' on the stream would crash the whole server. The 'close' event above reports the outcome.
    child.stdin.on('error', () => {});
    if (input !== undefined) child.stdin.end(input); else child.stdin.end();
  });
}

const parse = stdout => { try { return JSON.parse(stdout.trim().split('\n').filter(l => l.startsWith('{')).pop() ?? ''); } catch { return undefined; } };

let sessionCache; // { id, at }
/** The editor window to talk to: EASYEDA_CLI_SESSION, else the first live window the user opened. */
export async function pickSession() {
  if (process.env.EASYEDA_CLI_SESSION) return process.env.EASYEDA_CLI_SESSION;
  if (sessionCache && Date.now() - sessionCache.at < 20000) return sessionCache.id;
  const r = parse((await run(['session', 'list'], undefined, 15000)).stdout);
  const alive = (r?.value ?? []).filter(s => s.status === 'alive');
  const pick = alive.find(s => s.origin === 'user') ?? alive[0];
  if (!pick) throw Object.assign(new Error('EasyEDA is running its CLI but no editor window with a project is open'), { noCli: true });
  sessionCache = { id: pick.sessionId, at: Date.now() };
  return pick.sessionId;
}

let bundle;
function handlersCode() {
  if (bundle) return bundle;
  const here = [new URL('./cli-handlers.js', import.meta.url), new URL('../../easyeda-plugin/server/cli-handlers.js', import.meta.url)].map(u => fileURLToPath(u)).find(existsSync);
  if (!here) throw Object.assign(new Error('cli-handlers.js is missing: run npm run build in server/'), { noCli: true });
  return (bundle = readFileSync(here, 'utf8'));
}

/** The code the editor runs: our handlers, then ONE call of an allowlisted method with these params. */
export function buildInvokeCode(method, params) {
  return `const __A = ${JSON.stringify({ method, params: params ?? {} })};\n${handlersCode()}\nconst __h = Object.prototype.hasOwnProperty.call(__ext.HANDLERS, __A.method) ? __ext.HANDLERS[__A.method] : undefined;\nif (typeof __h !== 'function') throw new Error('method not allowed: ' + __A.method);\nreturn await __h(__A.params);`;
}

/** One handler call through the CLI. Same result and error shapes as the extension path. */
export async function cliCall(method, params, timeoutMs) {
  const session = await pickSession();
  const budget = Math.max(5000, timeoutMs);
  const { stdout, stderr } = await run(['invoke', '--session', String(session), '--code-file', '-', '--timeout', String(budget)], buildInvokeCode(method, params), budget + 10000);
  const r = parse(stdout);
  if (!r) throw new Error(`EasyEDA CLI gave no answer (${(stderr || stdout).slice(0, 300) || 'empty output'})`);
  if (r.ok) return r.value;
  const code = r.error?.code ?? '';
  if (/SESSION|NOT_FOUND|NO_SESSION/.test(code)) sessionCache = undefined;
  throw Object.assign(new Error(r.error?.message ?? `EasyEDA CLI error ${code}`), /TIMEOUT/.test(code) ? { timedOut: true } : {});
}

let usable; // { ok, at }
/** Is the CLI installed and connected to an editor? Cached for a few seconds so a status call does not spawn it every time. */
export async function cliUsable() {
  if (usable && Date.now() - usable.at < 8000) return usable.ok;
  let ok = false;
  try {
    const d = parse((await run(['doctor'], undefined, 8000)).stdout);
    ok = !!d?.ok && d.value?.connected === true;
    if (ok) await pickSession();
  } catch { ok = false; }
  usable = { ok, at: Date.now() };
  return ok;
}
export const resetCliCache = () => { usable = undefined; sessionCache = undefined; };
