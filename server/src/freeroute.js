// Runs an external router (FreeRouting) as a separate program: DSN in, SES out. Never bundled with the plugin.
// The program comes only from the user's environment, never from a tool argument.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** The user's copy in ~/tools/freerouting, used when the variables are not set (a running session never sees new ones). */
function installed(home) {
  const dir = join(home, 'tools', 'freerouting');
  const list = d => { try { return readdirSync(d); } catch { return []; } };
  const jar = list(dir).filter(n => /^freerouting[-\d.]*\.jar$/i.test(n)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).pop();
  const java = list(join(dir, 'java')).map(n => join(dir, 'java', n, 'bin', process.platform === 'win32' ? 'java.exe' : 'java')).find(p => existsSync(p));
  return { jar: jar && join(dir, jar), java };
}

export function routerCommand(env, dsn, ses, passes, home = homedir(), opts = {}) {
  const local = installed(home);
  const jar = env.FREEROUTING_JAR || local.jar;
  if (!jar) throw new Error('FreeRouting is not set up: install Java, download the FreeRouting .jar from github.com/freerouting/freerouting/releases into ~/tools/freerouting, or set FREEROUTING_JAR to its path (FREEROUTING_JAVA if java is not on PATH).');
  // Releases before 2.2.3 failed to route boards with more than two copper layers (their release notes); the version is read from the file name.
  // from the file name only: a folder such as ...\v1.0.0\ must not decide it; two-part versions (2.1) count too
  const v = String(jar).split(/[\\/]/).pop().match(/(\d+)\.(\d+)(?:\.(\d+))?/)?.slice(1).map(x => Number(x ?? 0));
  if (v && (v[0] < 2 || (v[0] === 2 && (v[1] < 2 || (v[1] === 2 && v[2] < 3)))))
    throw new Error(`FreeRouting ${v.join('.')} is too old: 2.2.3 or newer is needed for boards with more than two layers. Download a newer .jar (github.com/freerouting/freerouting/releases).`);
  // Without --gui.enabled=false FreeRouting opens a window and never exits (seen with 2.6.0).
  const args = ['--gui.enabled=false', '-de', dsn, '-do', ses, `--router.autorouter.max_passes=${passes}`];
  // optimize:false skips the tidy-up stage after the route is complete (measured on the reference board: 122 s instead of 256 s)
  if (opts.optimize === false) args.push('--router.optimizer.enabled=false');
  if (Number.isInteger(opts.threads) && opts.threads > 0) args.push('-mt', String(opts.threads));
  return /\.m?js$/i.test(jar) ? [process.execPath, [jar, ...args]] : [env.FREEROUTING_JAVA || local.java || 'java', ['-jar', jar, ...args]];
}

/** What EasyEDA put in the DSN: check this before a first route (planes exported as signal layers, old wires). */
/**
 * C3: route only what is still open. Every wire and via already in the (wiring ...) section is marked (type protect), which the
 * Specctra format defines as "the router may not change it"; FreeRouting then routes only the open connections around them.
 * Returns {text, kept}: kept = number of wires and vias marked. A board with no wiring comes back unchanged.
 */
export function protectWiring(text) {
  const start = text.search(/\(wiring\b/);
  if (start < 0) return { text, kept: 0 };
  let depth = 0, end = start;
  for (; end < text.length; end++) { if (text[end] === '(') depth++; else if (text[end] === ')' && --depth === 0) break; }
  let kept = 0;
  // each top-level (wire ...) or (via ...) inside wiring: drop an existing (type x), then add (type protect) before its last ")"
  const body = text.slice(start, end + 1);
  let out = '', i = 0;
  while (i < body.length) {
    const m = /\((wire|via)\b/y; m.lastIndex = i;
    if (i > 0 && m.test(body)) {
      let d = 0, j = i;
      for (; j < body.length; j++) { if (body[j] === '(') d++; else if (body[j] === ')' && --d === 0) break; }
      const item = body.slice(i, j).replace(/\s*\(type\s+\w+\)/g, '');
      out += `${item} (type protect))`;
      kept++;
      i = j + 1;
      continue;
    }
    out += body[i++];
  }
  return { text: text.slice(0, start) + out + text.slice(end + 1), kept };
}

export function describeDsn(text) {
  const count = re => (text.match(re) ?? []).length;
  return {
    layers: [...text.matchAll(/\(layer\s+"?([^\s")]+)"?\s+\(type\s+(\w+)\)/g)].map(m => ({ name: m[1], type: m[2] })),
    boundary: (text.match(/\(boundary[^)]*\)/)?.[0] ?? '').slice(0, 300),
    planes: count(/\(plane\s/g), keepouts: count(/\(keepout\s/g), wires: count(/\(wire\s*\(/g), vias: count(/\(via\s+"?[^\s)"]+"?\s+-?\d/g),
  };
}

const INSET = 20; // mil, planes stay this far inside the outline

/**
 * EasyEDA exports inner copper areas as ordinary signal layers, so a router would cut them up and DRC could still pass.
 * Mark each given inner layer as power and declare its plane: {Inner1: 'GND', Inner2: '3V3'}.
 */
export function addPlanes(text, planes) {
  const entries = Object.entries(planes);
  if (!entries.length) return text;
  const layers = describeDsn(text).layers.map(l => l.name);
  const numbers = (text.match(/\(boundary\s*\(path\s+\S+\s+([^)]*)\)/)?.[1] ?? '').trim().split(/\s+/).slice(1).map(Number);
  const xs = numbers.filter((_, i) => i % 2 === 0), ys = numbers.filter((_, i) => i % 2 === 1);
  if (ys.length < 3 || numbers.some(Number.isNaN)) throw new Error('no board outline in the DSN, so no plane can be drawn');
  // ponytail: the plane is the outline's bounding rectangle; a non-rectangular board needs the real polygon.
  const [x0, x1, y0, y1] = [Math.min(...xs) + INSET, Math.max(...xs) - INSET, Math.min(...ys) + INSET, Math.max(...ys) - INSET];
  const network = text.slice(text.indexOf('(network'));
  let out = text;
  const added = [];
  for (const [layer, net] of entries) {
    const at = layers.indexOf(layer);
    if (at <= 0 || at === layers.length - 1) throw new Error(`${layer} is not an inner layer of this board (layers: ${layers.join(', ')})`);
    const token = [`"${net}"`, net].find(t => network.includes(`(net ${t}\n`) || network.includes(`(net ${t}\r`) || network.includes(`(net ${t} `) || network.includes(`(net ${t})`));
    if (!token) throw new Error(`there is no net ${net} in the DSN`);
    out = out.replace(new RegExp(`(\\(layer\\s+"?${layer}"?\\s+\\(type\\s+)\\w+`), '$1power');
    added.push(`(plane ${token} (polygon ${layer} 0 ${x0} ${y0} ${x1} ${y0} ${x1} ${y1} ${x0} ${y1} ${x0} ${y0}))`);
  }
  // after the last layer, so every layer is known where a plane names it
  const last = [...out.matchAll(/\(layer\s+"?[^\s")]+"?\s+\(type\s+\w+\)\s*\)/g)].pop();
  const end = last.index + last[0].length;
  return `${out.slice(0, end)}\n    ${added.join('\n    ')}${out.slice(end)}`;
}

/**
 * Keep copper away from drilled holes and slots that the router file does not carry (connector locating pegs: the DRC wants
 * 0.3 mm from their edge). holes: [{x_mm, y_mm, hole_mm}] in board coordinates (origin top-left, y negative downward), taken
 * from the DRC's "Slot Region" errors. Adds a round keepout on every signal layer.
 */
export function keepFromHoles(text, holes, edge_mm = 0.3) {
  if (!holes?.length) return text;
  const layers = describeDsn(text).layers.filter(l => l.type === 'signal').map(l => l.name);
  const numbers = (text.match(/\(boundary\s*\(path\s+\S+\s+([^)]*)\)/)?.[1] ?? '').trim().split(/\s+/).slice(1).map(Number);
  const top = Math.max(...numbers.filter((_, i) => i % 2 === 1));
  if (!layers.length || !Number.isFinite(top)) throw new Error('no board outline in the DSN, so no hole keepout can be drawn');
  // Only the plain board rule "(clear N)": typed ones such as "(clear 16 (type smd_smd))" and class rules must not raise every other clearance.
  const plain = [...text.matchAll(/\(clear\s+([\d.]+)\s*\)/g)].map(m => Number(m[1]));
  const board = plain.length ? plain : [...text.matchAll(/\(clear\s+([\d.]+)/g)].map(m => Number(m[1]));
  const router_mm = (board.length ? Math.max(...board) : 6) * 0.0254; // clearance the router adds by itself
  const round = v => Math.round(v * 100) / 100;
  const grow = Math.max(0, edge_mm - router_mm);
  const keepouts = holes.flatMap(h => {
    const cx = round(h.x_mm / 0.0254), cy = round(top + h.y_mm / 0.0254);
    if (h.w_mm === undefined) { // round hole given by its diameter (from a DRC message)
      const d = round((h.hole_mm + 2 * grow) / 0.0254);
      return layers.map(l => `(keepout "" (circle ${l} ${d} ${cx} ${cy}))`);
    }
    const rot = ((Number(h.rotation) || 0) % 360 + 360) % 360, square = Math.abs(h.w_mm - h.h_mm) < 1e-6, axis = rot % 90 === 0;
    if (square || !axis) { // round, or a slot at an angle: the circle around it is the safe side
      const d = round((Math.hypot(h.w_mm, h.h_mm) + 2 * grow) / 0.0254);
      return layers.map(l => `(keepout "" (circle ${l} ${d} ${cx} ${cy}))`);
    }
    const swap = rot % 180 === 90, hw = ((swap ? h.h_mm : h.w_mm) / 2 + grow) / 0.0254, hh = ((swap ? h.w_mm : h.h_mm) / 2 + grow) / 0.0254;
    return layers.map(l => `(keepout "" (rect ${l} ${round(cx - hw)} ${round(cy - hh)} ${round(cx + hw)} ${round(cy + hh)}))`);
  });
  const last = [...text.matchAll(/\(layer\s+"?[^\s")]+"?\s+\(type\s+\w+\)\s*\)/g)].pop();
  const end = last.index + last[0].length;
  return `${text.slice(0, end)}\n    ${keepouts.join('\n    ')}${text.slice(end)}`;
}

/**
 * Which pad holes become router keep-outs. Holes of pads that carry no net (locating pegs, unused pins) need no wire, so copper
 * may be kept away from them completely. A hole in a pad that HAS a net stays open: a keep-out over it would cut that pad off
 * from its wire (seen live: 6 pads disconnected). Those are returned in `skipped` so the report can say so.
 * holes: [{x_mm, y_mm, w_mm, h_mm, rotation, plated, net}] from the extension.
 */
export function selectHoleKeepouts(holes) {
  const keep = [], skipped = [];
  for (const h of holes ?? []) (String(h.net ?? '').trim() ? skipped : keep).push(h);
  return { keep, skipped };
}

const MARGIN = 0.1; // mil, for the router's rounding (live: 0.151 mm where 0.152 is required)

/**
 * EasyEDA writes net clearances (4.02 mil) below the board rule its DRC applies near pads (6.03 mil). Raise every
 * smaller value to the largest board rule plus a margin; larger ones stay.
 */
export function fitClearance(text) {
  // Only the plain board rule "(clear N)": typed ones such as "(clear 16 (type smd_smd))" and class rules must not raise every other clearance.
  const plain = [...text.matchAll(/\(clear\s+([\d.]+)\s*\)/g)].map(m => Number(m[1]));
  const board = plain.length ? plain : [...text.matchAll(/\(clear\s+([\d.]+)/g)].map(m => Number(m[1]));
  if (!board.length) return text;
  const least = Math.round((Math.max(...board) + MARGIN) * 100) / 100;
  return text.replace(/(\((?:clear|clearance)\s+)([\d.]+)/g, (all, head, value) => (Number(value) < least ? `${head}${least}` : all));
}

/**
 * Keep copper this far (mm, edge of the track to the board outline) from the outline: EasyEDA's DRC wants 0.3 mm but the
 * router file only carries the net clearance. Adds four thin keepout strips just inside the (rectangular) boundary on
 * every signal layer. Copper that must reach a pad inside a strip cannot be routed: use only when no pad sits that close.
 */
export function keepFromEdge(text, edge_mm) {
  const layers = describeDsn(text).layers.filter(l => l.type === 'signal').map(l => l.name);
  const numbers = (text.match(/\(boundary\s*\(path\s+\S+\s+([^)]*)\)/)?.[1] ?? '').trim().split(/\s+/).slice(1).map(Number);
  const xs = numbers.filter((_, i) => i % 2 === 0), ys = numbers.filter((_, i) => i % 2 === 1);
  if (!layers.length || ys.length < 3 || numbers.some(Number.isNaN)) throw new Error('no board outline in the DSN, so no edge keepout can be drawn');
  // Only the plain board rule "(clear N)": typed ones such as "(clear 16 (type smd_smd))" and class rules must not raise every other clearance.
  const plain = [...text.matchAll(/\(clear\s+([\d.]+)\s*\)/g)].map(m => Number(m[1]));
  const board = plain.length ? plain : [...text.matchAll(/\(clear\s+([\d.]+)/g)].map(m => Number(m[1]));
  const strip = Math.max(0, Math.round((edge_mm / 0.0254 - (board.length ? Math.max(...board) : 6)) * 100) / 100); // mil; the router adds its own clearance
  if (strip <= 0) return text;
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const rects = [[x0, y0, x1, y0 + strip], [x0, y1 - strip, x1, y1], [x0, y0, x0 + strip, y1], [x1 - strip, y0, x1, y1]];
  const keepouts = layers.flatMap(l => rects.map(r => `(keepout "" (rect ${l} ${r.join(' ')}))`));
  const last = [...text.matchAll(/\(layer\s+"?[^\s")]+"?\s+\(type\s+\w+\)\s*\)/g)].pop();
  const end = last.index + last[0].length;
  return `${text.slice(0, end)}\n    ${keepouts.join('\n    ')}${text.slice(end)}`;
}

let active = null; // the router run in progress: { child, since, limitMinutes, cancelled }

/** Is a router running, and for how long. Safe to call while the routing call is still waiting. */
export const routerStatus = () => (active ? { running: true, seconds: Math.round((Date.now() - active.since) / 1000), limitMinutes: active.limitMinutes } : { running: false });

/** Stop the running router. The routing call then fails with "cancelled" and imports nothing. */
export function cancelRouter() {
  if (!active) return false;
  active.cancelled = true;
  active.child.kill();
  return true;
}

/** Route dsn -> ses. Resolves with the session text; rejects unless the router really wrote one. */
export function runRouter(dsn, ses, passes, timeoutMs, env = process.env, opts = {}) {
  const [cmd, args] = routerCommand(env, dsn, ses, passes, undefined, opts);
  if (active) return Promise.reject(new Error('a router run is already in progress: wait for it or cancel it (easyeda_pcb_freeroute_cancel)'));
  if (existsSync(ses)) unlinkSync(ses);
  return new Promise((resolve, reject) => {
    const child = execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 20e6, windowsHide: true }, (err, stdout, stderr) => {
      const was = active;
      active = null;
      if (was?.cancelled) return reject(new Error('FreeRouting was cancelled, nothing was imported'));
      const out = existsSync(ses) ? readFileSync(ses, 'utf8') : '';
      if (out.includes('(session')) return resolve(out);
      const why = err?.code === 'ENOENT' ? `"${cmd}" was not found: install Java or set FREEROUTING_JAVA`
        : err?.killed ? `no result after ${timeoutMs / 60000} minutes`
          : `${err?.message ?? 'it wrote no session file'}\n${String(stderr || stdout).slice(-600)}`;
      reject(new Error(`FreeRouting failed, nothing was imported: ${why}`));
    });
    active = { child, since: Date.now(), limitMinutes: timeoutMs / 60000, cancelled: false };
  });
}
