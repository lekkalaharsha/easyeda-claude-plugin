// Advanced-board checks that need only pad, track, via and pour data. No EasyEDA calls.
import { isGround, isRail } from './engine.js';

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const round = v => Math.round(v * 100) / 100;
const refOf = pad => pad.slice(0, pad.lastIndexOf('-'));

const segDist = (pt, a, b) => {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy) / len2)) : 0;
  return Math.hypot(pt[0] - (a[0] + t * dx), pt[1] - (a[1] + t * dy));
};

/** Supply capacitors against the IC supply pin they are nearest to. pads: [{pad:"C7-1", net, layer?, at:[x,y]}] in mm. */
export function judgeDecoupling(pads, { max_mm = 3, vias = [] } = {}) {
  const byRef = new Map();
  for (const p of pads) byRef.set(refOf(p.pad), [...(byRef.get(refOf(p.pad)) ?? []), p]);
  const icPads = pads.filter(p => /^U\d/.test(refOf(p.pad)));
  const gndVias = vias.filter(v => isGround(v.net ?? '') && Array.isArray(v.at));
  const pwrVias = vias.filter(v => isRail(v.net ?? '') && Array.isArray(v.at));
  const findings = [];
  let checked = 0;
  for (const [ref, two] of byRef) {
    if (!/^C\d/.test(ref) || two.length !== 2) continue;
    const power = two.find(p => isRail(p.net ?? '')), ground = two.find(p => isGround(p.net ?? ''));
    if (!power || !ground) continue;
    const pins = icPads.filter(p => p.net === power.net);
    if (!pins.length) continue;
    checked++;
    const pin = pins.reduce((a, b) => (dist(power.at, a.at) <= dist(power.at, b.at) ? a : b));
    const d = dist(power.at, pin.at);
    const oppLayer = power.layer && pin.layer && power.layer !== 'multi' && pin.layer !== 'multi' && power.layer !== pin.layer;
    if (d > max_mm) findings.push({ rule: 'cap-far', where: ref, message: `${ref} (${power.net}) is ${round(d)} mm from the nearest supply pin ${pin.pad}; keep it within ${max_mm} mm.` });
    else if (dist(ground.at, pin.at) < d) findings.push({ rule: 'cap-backwards', where: ref, message: `${ref} faces ${pin.pad} with its ground pad: rotate it 180 so the ${power.net} pad is next to the pin.` });
    else if (oppLayer && !pwrVias.some(v => v.net === power.net && dist(v.at, power.at) <= 1.5))
      findings.push({ rule: 'cap-opposite-layer', where: ref, message: `${ref} (${power.layer}) is on the opposite board side from ${pin.pad} (${pin.layer}) with no nearby ${power.net} via within 1.5 mm.` });
    if (vias.length && d <= max_mm) {
      const icGndNear = icPads.some(p => isGround(p.net ?? '') && dist(ground.at, p.at) <= 2.5);
      const viaGndNear = gndVias.some(v => dist(ground.at, v.at) <= 2.5);
      if (!icGndNear && !viaGndNear)
        findings.push({ rule: 'cap-gnd-via', where: ref, message: `${ref} ground pad has no GND via or IC GND pin within 2.5 mm: add a local GND via to shrink the return loop.` });
    }
  }
  return { checked, findings, note: 'Each capacitor is judged against its nearest same-net IC pin; a bulk capacitor may rightly be farther away.' };
}

/** Routed length of each differential pair (nets ending DP/DM, DP/DN, _P/_N). tracks: [{net, from:[x,y], to:[x,y]}]. */
export function judgeDiffPairs(tracks, { max_skew_mm = 2, vias = [] } = {}) {
  const length = new Map();
  for (const t of tracks) if (t.net) length.set(t.net, (length.get(t.net) ?? 0) + dist(t.from, t.to));
  const pairs = [];
  const findings = [];
  const gndVias = vias.filter(v => isGround(v.net ?? '') && Array.isArray(v.at));
  for (const p of [...length.keys()].sort()) {
    let base, n;
    if (p.endsWith('DP')) { base = p.slice(0, -1); n = [`${base}M`, `${base}N`].find(x => length.has(x)) ?? `${base}M`; }
    else if (p.endsWith('_P') && length.has(`${p.slice(0, -1)}N`)) { base = p.slice(0, -2); n = `${p.slice(0, -1)}N`; }
    else continue;
    const a = round(length.get(p)), b = round(length.get(n) ?? 0), skew = round(Math.abs(a - b));
    pairs.push({ pair: base, p, n, p_mm: a, n_mm: b, skew_mm: skew, ok: b > 0 && skew <= max_skew_mm });
    if (vias.length) {
      for (const v of vias.filter(x => (x.net === p || x.net === n) && Array.isArray(x.at))) {
        if (!gndVias.some(gv => dist(v.at, gv.at) <= 3))
          findings.push({ rule: 'diff-return-via', where: v.net, at: v.at, message: `Differential net ${v.net} transitions layers via at (${v.at.join(', ')}) with no GND return via within 3 mm.` });
      }
    }
  }
  return { pairs, max_skew_mm, ...(findings.length ? { findings } : {}), note: 'Straight segment lengths only (no via height or arcs). Check spacing and impedance separately; allowed skew comes from the interface standard.' };
}

/**
 * Layout & SI/PI integrity checks from PCB geometry:
 * 1. dead-copper-island: unconnected copper pour islands (main === false)
 * 2. epad-no-vias: IC exposed GND thermal pad (>= 1.5 x 1.5 mm) with zero thermal vias
 * 3. via-in-smd-pad: via drilled inside an SMD signal/passive pad (solder wicking / tombstoning risk)
 * 4. crystal-far / crystal-crosstalk: crystal far from IC (> 10 mm) or non-GND signal tracks routed under crystal
 */
export function judgeLayoutIntegrity({ pads = [], tracks = [], vias = [], fills = [] } = {}) {
  const findings = [];
  for (const isl of fills) {
    if (isl.main === false) {
      const pt = isl.outlineNear_mm?.[0];
      findings.push({ severity: 'warning', rule: 'dead-copper-island', where: `${isl.layer ?? '?'} pour ${isl.pour ?? ''}`.trim(), ...(pt ? { at: pt } : {}), message: `Isolated copper pour island (${isl.island ?? 'island'}) on ${isl.layer ?? 'layer'}: stitch it with a via or remove dead copper.` });
    }
  }
  for (const p of pads) {
    const [w = 0, h = 0] = p.size_mm ?? [];
    if (!Array.isArray(p.at) || !w || !h) continue;
    const ref = refOf(p.pad ?? '');
    const isEpad = /^U\d/i.test(ref) && isGround(p.net ?? '') && w >= 1.5 && h >= 1.5;
    if (isEpad) {
      const inside = vias.filter(v => Array.isArray(v.at) && isGround(v.net ?? '') && Math.abs(v.at[0] - p.at[0]) <= w / 2 + 0.3 && Math.abs(v.at[1] - p.at[1]) <= h / 2 + 0.3);
      if (!inside.length)
        findings.push({ severity: 'warning', rule: 'epad-no-vias', where: p.pad, at: p.at, message: `Exposed ground pad ${p.pad} (${round(w)} x ${round(h)} mm) has no GND thermal vias: add a 0.3 mm via grid for heat and low-inductance return.` });
      continue;
    }
    if ((p.layer === 'top' || p.layer === 'bottom') && Math.max(w, h) < 2.5) {
      const hit = vias.find(v => Array.isArray(v.at) && Math.abs(v.at[0] - p.at[0]) <= w / 2 && Math.abs(v.at[1] - p.at[1]) <= h / 2);
      if (hit)
        findings.push({ severity: 'warning', rule: 'via-in-smd-pad', where: p.pad, at: hit.at, message: `Via at (${hit.at.join(', ')}) sits inside SMD pad ${p.pad}: wicks solder and causes tombstoning unless epoxy-filled & capped (POFV) vias are ordered.` });
    }
  }
  const xtalByRef = new Map();
  for (const p of pads) {
    const ref = refOf(p.pad ?? '');
    if (/^[XY]\d/i.test(ref) && Array.isArray(p.at)) xtalByRef.set(ref, [...(xtalByRef.get(ref) ?? []), p]);
  }
  const icPads = pads.filter(p => /^U\d/i.test(refOf(p.pad ?? '')) && Array.isArray(p.at));
  for (const [ref, xpads] of xtalByRef) {
    const cx = xpads.reduce((s, q) => s + q.at[0], 0) / xpads.length;
    const cy = xpads.reduce((s, q) => s + q.at[1], 0) / xpads.length;
    if (icPads.length) {
      const nearest = Math.min(...icPads.map(ip => dist([cx, cy], ip.at)));
      if (nearest > 10)
        findings.push({ severity: 'warning', rule: 'crystal-far', where: ref, at: [round(cx), round(cy)], message: `Crystal ${ref} is ${round(nearest)} mm from the nearest IC pad: place crystals within 5-8 mm of the oscillator pins.` });
    }
    const xNets = new Set(xpads.map(q => q.net).filter(Boolean));
    const layer = xpads[0]?.layer;
    const radius = Math.max(1.5, ...xpads.map(q => dist([cx, cy], q.at)));
    const under = tracks.find(t => t.net && !isGround(t.net) && !xNets.has(t.net) && (!layer || layer === 'multi' || t.layer === layer) && Array.isArray(t.from) && Array.isArray(t.to) && segDist([cx, cy], t.from, t.to) < radius * 0.8);
    if (under)
      findings.push({ severity: 'warning', rule: 'crystal-crosstalk', where: ref, net: under.net, message: `Signal net ${under.net} routes directly under crystal ${ref} on ${under.layer ?? 'the same layer'}: keep signal traces out from under crystals and pour a quiet GND guard.` });
  }
  return { findings };
}

const norm = s => String(s ?? '').trim().toUpperCase();
const tokens = s => [norm(s), ...norm(s).split(/[-()/\s]+/).filter(Boolean)];

/** Library symbol pins against a table copied from the datasheet. */
export function checkPinout(symbolPins, table) {
  const sym = new Map(symbolPins.map(p => [norm(p.number), p.name]));
  const ds = new Map(table.map(p => [norm(p.pin), p.name]));
  const mismatched = [], missingInSymbol = [];
  for (const [pin, name] of ds) {
    if (!sym.has(pin)) missingInSymbol.push(pin);
    else if (!tokens(sym.get(pin)).includes(norm(name)) && !tokens(name).includes(norm(sym.get(pin)))) mismatched.push({ pin, symbol: sym.get(pin), datasheet: name });
  }
  const notInTable = [...sym.keys()].filter(p => !ds.has(p));
  return { ok: !mismatched.length && !missingInSymbol.length && !notInTable.length, compared: ds.size, mismatched, missingInSymbol, notInTable };
}

/**
 * Differential pairs by net NAME: USB_DP/USB_DM, TX_P/TX_N, CLK+/CLK-, D+/D-. Both nets must exist. Returns [{name, positive, negative}].
 * Names are a guess: the caller shows them before anything is created.
 */
export function findDiffPairs(netNames) {
  const set = new Set(netNames);
  const rules = [[/DP$/i, 'DM'], [/DP$/i, 'DN'], [/_P$/i, '_N'], [/P$/i, 'N'], [/\+$/, '-']];
  const out = [], used = new Set();
  for (const p of [...set].sort()) {
    for (const [re, neg] of rules) {
      if (!re.test(p) || used.has(p)) continue;
      const base = p.replace(re, '');
      const n = re.source === 'P$' ? `${base}N` : re.source === '\\+$' || p.endsWith('+') ? `${base}-` : `${base}${neg}`;
      const cand = [n, n.toLowerCase(), n.toUpperCase()].find(x => set.has(x));
      if (cand && cand !== p && base.length) {
        // "P"/"N" alone is too loose: only accept when the base also ends in a separator or a letter group such as TX/RX/CLK/USB
        if (re.source === 'P$' && !/(?:[_-]|^)(?:TX|RX|CLK|USB|D|DATA|LANE\d*|SD\d*|ETH\w*|HDMI\w*)$/i.test(base)) continue;
        out.push({ name: (base.replace(/[_-]$/, '') || p) + '_pair', positive: p, negative: cand }); used.add(p); used.add(cand); break;
      }
    }
  }
  return out;
}

/**
 * Per-net routed length, via count and widths from the PCB's tracks and vias (task #90). Straight segment lengths only (no arcs, no via
 * height), the same limit as the pair skew check. Differential pairs are found by net name. Returns { nets, pairs, csv }.
 */
export function netReport(all, { pairs = true } = {}) {
  const nets = new Map();
  const get = n => { if (!nets.has(n)) nets.set(n, { net: n, segments: 0, length_mm: 0, vias: 0, layers: new Set(), widths: new Set() }); return nets.get(n); };
  for (const t of all.tracks ?? []) {
    if (!t.net) continue;
    const r = get(t.net);
    r.segments++; r.length_mm += dist(t.from, t.to); r.layers.add(t.layer ?? '?'); if (t.width_mm) r.widths.add(t.width_mm);
  }
  for (const v of all.vias ?? []) if (v.net) get(v.net).vias++;
  const rows = [...nets.values()].map(r => ({ net: r.net, segments: r.segments, length_mm: round(r.length_mm), vias: r.vias, layers: [...r.layers].sort().join('+'), widths_mm: [...r.widths].sort((a, b) => a - b).join('/') }))
    .sort((a, b) => b.length_mm - a.length_mm || a.net.localeCompare(b.net));
  const pairRows = [];
  if (pairs) for (const p of findDiffPairs(rows.map(r => r.net))) {
    const a = rows.find(r => r.net === p.positive), b = rows.find(r => r.net === p.negative);
    pairRows.push({ pair: p.name, positive: p.positive, negative: p.negative, p_mm: a.length_mm, n_mm: b.length_mm, skew_mm: round(Math.abs(a.length_mm - b.length_mm)), vias_p: a.vias, vias_n: b.vias });
  }
  // a cell starting with = + - or @ runs as a formula in Excel and LibreOffice: net names come from the design, so they are made text
  const safe = v => { const t = String(v ?? ''); return /^[=+\-@\t\r]/.test(t) && !/^[+-]?\d+(\.\d+)?$/.test(t) ? `'${t}` : t; };
  const q = v => { const t = safe(v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const csv = ['Net,Segments,Length(mm),Length(mil),Vias,Layers,Widths(mm)', ...rows.map(r => [r.net, r.segments, r.length_mm, round(r.length_mm / 0.0254), r.vias, r.layers, r.widths_mm].map(q).join(',')),
    '', 'Differential pair,Positive,Negative,P length(mm),N length(mm),Skew(mm),Vias P,Vias N', ...pairRows.map(r => [r.pair, r.positive, r.negative, r.p_mm, r.n_mm, r.skew_mm, r.vias_p, r.vias_n].map(q).join(','))].join('\n') + '\n';
  return { nets: rows, pairs: pairRows, csv, note: 'straight segment lengths only; via height and arcs are not counted' };
}
