// Circuit simulation with ngspice (an external program the user installs). Builds a SPICE deck from an explicit circuit or from nets
// of the schematic, runs ngspice in batch mode, reads the data it writes (wrdata) and measures it here. No EasyEDA calls.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const GROUND = /^(?:0|GND|AGND|DGND|PGND|GROUND|VSS|0V)$/i;
// Any net name EasyEDA can give (N$3, /SHEET/NET, VBUS(USB)) is accepted and mapped to a safe SPICE id; only spaces, control
// characters and quotes are refused, since they could break a deck line.
const NODE_BAD = /[\s\x00-\x1f"'`]/;
const NUM = '[-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[-+]?\\d+)?(?:meg|[fpnumkgt])?';
// Source specifications: only these forms, numbers only inside. A deck can run shell commands from a .control block, so nothing
// free-form from a design or a caller ever reaches it.
const SOURCE_OK = new RegExp(`^(?:(?:DC\\s+)?${NUM}|AC\\s+${NUM}(?:\\s+${NUM})?|DC\\s+${NUM}\\s+AC\\s+${NUM}|(?:PULSE|SIN|EXP|PWL)\\s*\\(\\s*${NUM}(?:[\\s,]+${NUM}){0,40}\\s*\\))$`, 'i');

/** "10kΩ" "4k7" "100nF" "2.2uH" "1M" (mega) "0R" -> SPICE number text ("10k", "4.7k", "100n", "2.2u", "1meg", "0"), or undefined. */
export function spiceValue(v) {
  let s = String(v ?? '').trim().replace(/Ω|ohms?|Ohm/gi, '').replace(/µ/g, 'u');
  const rkm = s.match(/^(\d+)([RKMkmunp])(\d+)$/); // 4k7, 2R2, 1M5, 4n7
  if (rkm) s = `${rkm[1]}.${rkm[3]}${rkm[2] === 'R' ? '' : rkm[2]}`;
  const m = s.match(/^([-+]?\d+(?:\.\d+)?(?:e[-+]?\d+)?)\s*(meg|[fpnuµmkKMGT])?\s*(?:F|H|V|A|R)?\s*$/i);
  if (!m) return undefined;
  const unit = m[2] ?? '';
  // In parts lists "M" is mega (1M resistor); in SPICE "m" is milli. Capital M -> meg, lower-case m stays milli.
  const spice = unit === 'M' || /^meg$/i.test(unit) ? 'meg' : unit === 'K' ? 'k' : unit;
  return `${m[1]}${spice}`;
}
const number = s => { // SPICE number text -> Number
  const m = String(s).trim().match(/^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(meg|[fpnumkgt])?$/i);
  if (!m) return NaN;
  const mult = { f: 1e-15, p: 1e-12, n: 1e-9, u: 1e-6, m: 1e-3, k: 1e3, meg: 1e6, g: 1e9, t: 1e12 }[(m[2] ?? '').toLowerCase()] ?? 1;
  return Number(m[1]) * mult;
};

const MODELS = {
  DGEN: '.model DGEN D(Is=1e-14 N=1.05 Rs=0.1 BV=100)',
  DSCHOTTKY: '.model DSCHOTTKY D(Is=1e-6 N=1.05 Rs=0.05 BV=40)',
  DLED: '.model DLED D(Is=1e-19 N=1.6 Rs=5 BV=5)',
};

/**
 * circuit: { parts: [{ref, type: R|C|L|D|V|I, nodes:[a,b], value, model?: DGEN|DSCHOTTKY|DLED}] }
 * analysis: {type:'op'} | {type:'tran', stop_s, step_s?} | {type:'ac', fstart_hz, fstop_hz, points?}
 * probes: node names to measure. Returns {deck, nodes: Map(original -> spice name)}; throws on anything unsafe or unknown.
 */
export function buildDeck(circuit, analysis, probes, dataFile, title = 'easyeda simulation') {
  const parts = circuit?.parts ?? [];
  if (!parts.length) throw new Error('the circuit has no parts');
  if (!parts.some(p => /^[VI]$/i.test(p.type))) throw new Error('the circuit has no source: add a V or I part (for example {"ref":"VIN","type":"V","nodes":["VIN","0"],"value":"DC 5"})');
  const names = new Map(); // user's net name -> SPICE id
  const ids = new Set();
  const node = n => {
    const s = String(n ?? '');
    if (GROUND.test(s)) return '0';
    if (!s || s.length > 60 || NODE_BAD.test(s)) throw new Error(`net name "${s.slice(0, 40)}" cannot be used: no spaces, quotes or control characters`);
    if (!names.has(s)) {
      // readable id when it is plain and not taken (SPICE ignores case, so VIN and vin would collide), otherwise n1, n2...
      const plain = s.replace(/[+\-.]/g, c => ({ '+': 'p', '-': 'n', '.': 'd' })[c]).toLowerCase();
      let id = /^[a-z0-9_]+$/.test(plain) && plain !== '0' && !ids.has(plain) && !/^n\d+$/.test(plain) ? plain : '';
      for (let k = names.size + 1; !id; k++) if (!ids.has(`n${k}`)) id = `n${k}`;
      ids.add(id);
      names.set(s, id);
    }
    return names.get(s);
  };
  const lines = [`* ${title.replace(/[\r\n]/g, ' ').slice(0, 80)}`];
  const used = new Set();
  const refs = new Set();
  for (const p of parts) {
    const type = String(p.type ?? '').toUpperCase();
    const ref = String(p.ref ?? '');
    if (!/^[A-Za-z][A-Za-z0-9_]{0,20}$/.test(ref)) throw new Error(`part name "${ref.slice(0, 30)}" cannot be used`);
    if (refs.has(ref.toUpperCase())) throw new Error(`part ${ref} is listed twice`);
    refs.add(ref.toUpperCase());
    if (!Array.isArray(p.nodes) || p.nodes.length !== 2) throw new Error(`${ref}: give exactly two nodes`);
    const [a, b] = p.nodes.map(node);
    const name = `${type}${ref.toUpperCase().startsWith(type) ? ref.slice(1) : `_${ref}`}`;
    if (type === 'R' || type === 'C' || type === 'L') {
      const v = spiceValue(p.value);
      if (v === undefined) throw new Error(`${ref}: value "${String(p.value).slice(0, 20)}" is not a number with a unit`);
      if (type === 'R' && number(v) === 0) { lines.push(`${name} ${a} ${b} 1m`); continue; } // 0 ohm links: 1 milliohm (SPICE dislikes 0)
      lines.push(`${name} ${a} ${b} ${v}`);
    } else if (type === 'D') {
      const model = String(p.model ?? 'DGEN').toUpperCase();
      if (!MODELS[model]) throw new Error(`${ref}: diode model must be one of ${Object.keys(MODELS).join(', ')}`);
      used.add(model);
      lines.push(`${name} ${a} ${b} ${model}`);
    } else if (type === 'V' || type === 'I') {
      const v = String(p.value ?? '').trim().replace(/,/g, ' ');
      if (!SOURCE_OK.test(v)) throw new Error(`${ref}: source "${v.slice(0, 40)}" is not one of DC n, AC n, PULSE(...), SIN(...), EXP(...), PWL(...) with numbers`);
      lines.push(`${name} ${a} ${b} ${v}`);
    } else throw new Error(`${ref}: type ${type} is not simulated (R, C, L, D, V, I only; ICs need a model)`);
  }
  for (const m of used) lines.push(MODELS[m]);
  const circuitNodes = new Set(names.values()); // before the probes are mapped: mapping a probe must not make it a node
  const probeNodes = (probes ?? []).map(n => {
    const s = node(n);
    if (s === '0') throw new Error('ground is the reference, not a probe');
    if (!circuitNodes.has(s)) throw new Error(`probe ${String(n).slice(0, 40)} is not a node of the circuit`);
    return s;
  });
  if (!probeNodes.length) throw new Error('give at least one net to measure (probes)');
  const vec = analysis.type === 'ac' ? probeNodes.map(n => `vdb(${n})`) : probeNodes.map(n => `v(${n})`);
  let run;
  if (analysis.type === 'op') run = 'op';
  else if (analysis.type === 'tran') {
    const stop = Number(analysis.stop_s), step = Number(analysis.step_s ?? stop / 1000);
    if (!(stop > 0 && stop <= 10 && step > 0 && step <= stop)) throw new Error('tran needs stop_s between 0 and 10 s and a step below it');
    run = `tran ${step} ${stop}`;
  } else if (analysis.type === 'ac') {
    const f1 = Number(analysis.fstart_hz), f2 = Number(analysis.fstop_hz), pts = Math.round(Number(analysis.points ?? 50));
    if (!(f1 > 0 && f2 > f1 && f2 <= 1e10 && pts >= 5 && pts <= 500)) throw new Error('ac needs 0 < fstart_hz < fstop_hz <= 10 GHz and 5-500 points per decade');
    if (!parts.some(p => /^AC\b|\bAC\s/i.test(String(p.value ?? '')))) throw new Error('an AC analysis needs a source with an AC part, for example "DC 0 AC 1"');
    run = `ac dec ${pts} ${f1} ${f2}`;
  } else throw new Error('analysis type must be op, tran or ac');
  if (/[\r\n"]/.test(dataFile)) throw new Error('bad data file path');
  lines.push('.control', 'set wr_singlescale', 'set wr_vecnames', 'set noaskquit', run, `wrdata "${dataFile.replace(/\\/g, '/')}" ${vec.join(' ')}`, 'quit', '.endc', '.end');
  return { deck: lines.join('\n') + '\n', nodes: names, probes: probeNodes, vectors: vec };
}

const SCALES = /^(?:time|frequency|v-sweep|i-sweep|temp-sweep|res-sweep|sweep|index)$/i;
/**
 * wrdata text -> {names, rows, x, cols, by}. Columns are found by the header names (set wr_vecnames), never assumed:
 * a complex scale (AC frequency) may take two columns (real, imaginary) and an operating point may have no scale at all.
 * x = column of the scale (null when there is none); cols[i] = column of vectors[i]; by = 'name' or 'position'.
 * Any other layout is an error that shows what ngspice wrote, so a wrong column is never read silently.
 */
export function readWrdata(text, vectors) {
  const lines = String(text).split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (!lines.length) throw new Error('ngspice wrote no data');
  if (/^[-+]?(?:\d|\.\d)/.test(lines[0])) throw new Error('ngspice wrote no column names (wr_vecnames), so the columns cannot be matched');
  const names = lines.shift().split(/\s+/);
  const rows = lines.map(l => l.split(/\s+/).map(Number)).filter(r => r.every(Number.isFinite));
  if (!rows.length) throw new Error('ngspice wrote no numbers');
  const width = rows[0].length;
  if (rows.some(r => r.length !== width)) throw new Error('ngspice rows have different lengths');
  const scaleFirst = SCALES.test(names[0]) && !vectors.some(v => v.toLowerCase() === names[0].toLowerCase());
  const extra = width - names.length;
  const layout = `columns named ${names.join(' ')} but ${width} numbers per row`;
  if (!(extra === 0 || (extra === 1 && scaleFirst))) throw new Error(`unexpected ngspice data layout: ${layout}`);
  const shift = extra; // a complex scale pushes every later column one to the right
  const at = i => (i === 0 || !scaleFirst ? i : i + shift);
  let by = 'name';
  let cols = vectors.map(v => names.findIndex(n => n.toLowerCase() === v.toLowerCase()));
  const valueNames = names.length - (scaleFirst ? 1 : 0);
  if (cols.some(c => c < 0)) {
    if (valueNames !== vectors.length) throw new Error(`ngspice data does not name ${vectors.filter((_, i) => cols[i] < 0).join(', ')}: ${layout}`);
    cols = vectors.map((_, i) => (scaleFirst ? 1 : 0) + i); // wrdata writes the vectors in the order asked
    by = 'position';
  }
  return { names, rows, x: scaleFirst ? 0 : null, cols: cols.map(at), by };
}

const r4 = v => (Number.isFinite(v) ? Number(v.toPrecision(4)) : v);
/** Measurements per probe column. tran: min, max, average (time-weighted), peak-to-peak, final, 10-90 % rise time. ac: peak dB, its frequency, -3 dB frequency. op: value. */
export function measure(type, data, probes) {
  if (type !== 'op' && data.x === null) throw new Error(`a ${type} result needs a scale column (time or frequency) and ngspice wrote none`);
  const xs = data.rows.map(r => (data.x === null ? 0 : r[data.x]));
  return Object.fromEntries(probes.map((p, i) => {
    const ys = data.rows.map(r => r[data.cols[i]]);
    if (type === 'op') return [p, { volts: r4(ys[ys.length - 1]) }];
    if (type === 'ac') {
      let k = 0; ys.forEach((y, j) => { if (y > ys[k]) k = j; });
      const j3 = ys.findIndex((y, j) => j > k && y <= ys[k] - 3);
      const below = ys.findIndex((y, j) => j < k && y >= ys[k] - 3);
      return [p, { peak_db: r4(ys[k]), peak_hz: r4(xs[k]), f3db_hz: j3 > 0 ? r4(xs[j3 - 1] + (xs[j3] - xs[j3 - 1]) * ((ys[j3 - 1] - (ys[k] - 3)) / (ys[j3 - 1] - ys[j3]))) : null, ...(below > 0 && k > 0 ? { low_f3db_hz: r4(xs[below]) } : {}), at_fstart_db: r4(ys[0]), at_fstop_db: r4(ys[ys.length - 1]) }];
    }
    let area = 0;
    for (let j = 1; j < xs.length; j++) area += ((ys[j] + ys[j - 1]) / 2) * (xs[j] - xs[j - 1]);
    const span = xs[xs.length - 1] - xs[0];
    const min = Math.min(...ys), max = Math.max(...ys), start = ys[0], end = ys[ys.length - 1];
    let rise = null;
    if (Math.abs(end - start) > 1e-9) {
      const lo = start + 0.1 * (end - start), hi = start + 0.9 * (end - start), up = end > start;
      const t10 = xs.find((_, j) => (up ? ys[j] >= lo : ys[j] <= lo)), t90 = xs.find((_, j) => (up ? ys[j] >= hi : ys[j] <= hi));
      if (t10 !== undefined && t90 !== undefined) rise = r4(t90 - t10);
    }
    // ripple: peak-to-peak over the last 20 % of the run (after start-up)
    const tail = ys.filter((_, j) => xs[j] >= xs[0] + 0.8 * span);
    return [p, { min: r4(min), max: r4(max), average: r4(span > 0 ? area / span : end), peak_to_peak: r4(max - min), final: r4(end), rise_10_90_s: rise, ripple_last20pct: r4(Math.max(...tail) - Math.min(...tail)) }];
  }));
}

/** Where ngspice is: NGSPICE_PATH, then the usual Windows install folders, then the PATH. A .mjs/.js path runs with node (tests). */
export function ngspiceCommand(env = process.env, home = homedir()) {
  const p = env.NGSPICE_PATH;
  if (p) return /\.m?js$/i.test(p) ? [process.execPath, [p]] : [p, []];
  for (const f of [join(home, 'tools', 'ngspice', 'Spice64', 'bin', 'ngspice_con.exe'), 'C:/Spice64/bin/ngspice_con.exe', 'C:/Program Files/Spice64/bin/ngspice_con.exe']) if (existsSync(f)) return [f, []];
  return ['ngspice', []];
}
export const INSTALL_HINT = 'ngspice is not installed: download the Windows zip from ngspice.sourceforge.io (Download > MS Windows, ngspice-NN_64.7z), unpack it into ~/tools/ngspice (so ~/tools/ngspice/Spice64/bin/ngspice_con.exe exists) or C:\\Spice64, or set NGSPICE_PATH to ngspice_con.exe (Linux: apt install ngspice; macOS: brew install ngspice)';

/** Run a deck file; resolves with the wrdata text. */
export function runNgspice(deckFile, dataFile, timeoutMs = 60000, env = process.env) {
  const [cmd, pre] = ngspiceCommand(env);
  if (existsSync(dataFile)) unlinkSync(dataFile);
  return new Promise((resolve, reject) => {
    execFile(cmd, [...pre, '-b', deckFile], { timeout: timeoutMs, maxBuffer: 20e6, windowsHide: true }, (err, stdout, stderr) => {
      if (err?.code === 'ENOENT') return reject(new Error(INSTALL_HINT));
      const log = `${stdout ?? ''}\n${stderr ?? ''}`;
      if (existsSync(dataFile)) return resolve({ data: readFileSync(dataFile, 'utf8'), log });
      const why = log.split(/\r?\n/).filter(l => /error|fatal|singular|not found|unknown/i.test(l)).slice(0, 6).join(' | ');
      reject(new Error(err?.killed ? `ngspice did not finish in ${timeoutMs / 1000} s` : `ngspice wrote no results${why ? `: ${why}` : ''}`));
    });
  });
}

/**
 * Circuit from schematic nets: resistors, capacitors, inductors, diodes and LEDs whose every pin is on one of `nets` (ground nets
 * always count); anything else touching those nets is left out and named. parts = the engine's part list, netlist = {nets}.
 */
export function circuitFromNets(netlist, parts, nets) {
  const wanted = new Set(nets);
  const pinsOf = new Map();
  for (const n of netlist.nets ?? []) for (const raw of n.pins ?? []) {
    const [pin, label = ''] = String(raw).split(' '), ref = pin.replace(/-[^-]+$/, ''), num = pin.split('-').pop();
    if (!pinsOf.has(ref)) pinsOf.set(ref, []);
    pinsOf.get(ref).push({ num, name: label.split('-').pop(), net: n.net }); // "D1-1 LED-K Passive": pin name K
  }
  const out = [], left = [], assumed = [];
  for (const [ref, pins] of pinsOf) {
    const touches = pins.some(p => wanted.has(p.net));
    if (!touches) continue;
    const inside = pins.every(p => wanted.has(p.net) || GROUND.test(p.net));
    const part = parts.find(p => p.designator === ref) ?? {};
    const text = `${part.name ?? ''} ${part.otherProperty?.Value ?? ''}`;
    const kind = ref.match(/^[A-Za-z]+/)?.[0].toUpperCase();
    if (!inside || pins.length !== 2 || !['R', 'C', 'L', 'D', 'LED', 'FB'].includes(kind)) { left.push({ ref, why: pins.length !== 2 ? `${pins.length} pins (an IC needs a model)` : !inside ? 'has a pin on a net not in the list' : 'not a two-pin passive or diode' }); continue; }
    const sorted = [...pins].sort((a, b) => a.num.localeCompare(b.num, 'en', { numeric: true }));
    if (kind === 'D' || kind === 'LED') {
      // named pins (A/K, anode/cathode) win; otherwise pin 1 = cathode, the common symbol convention, and the result says so
      const cathode = pins.find(p => /^(?:K|C|CATHODE|-)$/i.test(p.name)), anode = pins.find(p => /^(?:A|ANODE|\+)$/i.test(p.name));
      const [an, ka] = cathode && anode && cathode !== anode ? [anode, cathode] : [sorted[1], sorted[0]];
      if (!(cathode && anode)) assumed.push(`${ref}: pin 1 taken as the cathode (no A/K pin names)`);
      out.push({ ref, type: 'D', nodes: [an.net, ka.net], model: kind === 'LED' || /LED/i.test(text) ? 'DLED' : /schottky|SS\d|BAT\d|SB\d|1N58/i.test(text) ? 'DSCHOTTKY' : 'DGEN' });
      continue;
    }
    const value = spiceValue(part.otherProperty?.Value) ?? spiceValue(part.name) ?? spiceValue(String(part.name ?? '').match(/\d+(?:\.\d+)?\s*(?:meg|[pnuµmkKMG])?[FHΩR]?/)?.[0]);
    if (!value) { left.push({ ref, why: `no value could be read ("${String(part.otherProperty?.Value ?? part.name ?? '').slice(0, 30)}")` }); continue; }
    out.push({ ref, type: kind === 'FB' ? 'L' : kind, nodes: [sorted[0].net, sorted[1].net], value });
  }
  return { parts: out, leftOut: left, assumed };
}

/** Self-contained HTML page with one SVG plot per probe (no scripts, no network). */
export function plotHtml(title, type, data, probes) {
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const W = 640, H = 220, P = 40;
  const logx = type === 'ac';
  const raw = data.rows.map(r => r[data.x]);
  const xs = raw.map(x => (logx ? Math.log10(x) : x));
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const plots = probes.map((p, i) => {
    const ys = data.rows.map(r => r[data.cols[i]]);
    let [y0, y1] = [Math.min(...ys), Math.max(...ys)];
    if (y1 - y0 < 1e-12) { y0 -= 1; y1 += 1; }
    const pts = xs.map((x, j) => `${(P + ((x - x0) / (x1 - x0 || 1)) * (W - 2 * P)).toFixed(1)},${(H - P - ((ys[j] - y0) / (y1 - y0)) * (H - 2 * P)).toFixed(1)}`).join(' ');
    return `<h2>${esc(p)} (${type === 'ac' ? 'dB' : 'V'})</h2><svg width="${W}" height="${H}" role="img" aria-label="${esc(p)}"><rect x="${P}" y="${P}" width="${W - 2 * P}" height="${H - 2 * P}" fill="none" stroke="#bbb"/><polyline fill="none" stroke="#1565c0" stroke-width="1.5" points="${pts}"/><text x="2" y="${P + 4}" font-size="11">${esc(r4(y1))}</text><text x="2" y="${H - P}" font-size="11">${esc(r4(y0))}</text><text x="${P}" y="${H - 8}" font-size="11">${esc(r4(raw[0]))}${logx ? ' Hz' : ' s'}</text><text x="${W - P - 60}" y="${H - 8}" font-size="11">${esc(r4(raw[raw.length - 1]))}${logx ? ' Hz' : ' s'}</text></svg>`;
  }).join('\n');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${esc(title)}</title><style>body{font:14px system-ui,sans-serif;margin:24px}</style></head><body><h1>${esc(title)}</h1><p>${type === 'ac' ? 'AC sweep, log frequency' : 'Transient'}; ideal parts unless a model was given; no layout parasitics.</p>${plots}</body></html>`;
}
