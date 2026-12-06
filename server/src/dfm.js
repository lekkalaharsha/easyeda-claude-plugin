// Manufacturing check against JLCPCB's published FR4 limits (task #84). Pure functions, no EasyEDA calls.
// The limits come from the Apache-2.0 EasyEDA "JLC DFM Checker" extension (src/dfm/standards.ts, doc/board standard) and JLC's process
// page; they are the SAME numbers that tool uses, plus standard (no-surcharge) thresholds and round PTH/NPTH & annular-ring checks.
// Only FR4 is covered. Anything this file cannot measure is reported as "not-checked", never as a pass.

/** [minLayers, value] tables, FR4. */
const MAX_SIZE = [[6, [656, 586]], [4, [663, 593]], [2, [670, 600]], [1, [606, 510]]];
const TRACE = { // outer copper oz -> [two-layer width/space, multilayer width/space]
  1: [0.10, 0.09], 2: [0.16, 0.15], 2.5: [0.20, 0.20], 3.5: [0.25, 0.25], 4.5: [0.30, 0.30], 5: [0.35, 0.35], 6: [0.45, 0.45],
};
const byLayers = (table, layers) => table.find(([min]) => layers >= min)?.[1] ?? table[table.length - 1][1];

export function limitsFr4(layers, outerOz = 1) {
  const copper = Object.keys(TRACE).map(Number).sort((a, b) => a - b).find(c => c >= outerOz) ?? 6;
  const [two, multi] = TRACE[copper];
  const t = layers >= 3 ? multi : two;
  return {
    layers: [1, 64],
    minSizeMm: [3, 3],
    maxSizeMm: byLayers(MAX_SIZE, layers),
    outerCopperOz: layers >= 3 ? [1, 2] : [1, 2, 2.5, 3.5, 4.5, 5, 6],
    trackMm: t,
    standardTrackMm: layers >= 3 ? Math.max(t, 0.09) : Math.max(t, 0.127),
    spaceMm: t,
    viaHoleMm: [layers >= 2 ? 0.15 : 0.3, 6.3],
    standardViaHoleMm: 0.3,
    viaOuterMinMm: layers >= 2 ? 0.25 : 0.5,
    standardViaOuterMm: 0.45,
    viaRingExtraMm: { minimum: 0.1, recommended: 0.15 }, // outer diameter minus hole diameter
    pthHoleMm: [0.20, 6.3],
    standardPthHoleMm: 0.30,
    npthHoleMm: [0.50, 6.3],
    pthRingExtraMm: { minimum: 0.25, recommended: 0.30 }, // pad size minus hole diameter
    slotCopperMm: layers >= 3 ? { width: 0.35, length: 0.7 } : { width: 0.5, length: 1.0 },
    slotNoCopperMinWidthMm: 1.0,
    padToLineMm: 0.1,
  };
}

const f2 = v => Math.round(v * 1000) / 1000;

function dsnUnitToMm(dsn) {
  const res = dsn.match(/\(resolution\s+(mil|mm|um|inch|in)\s+([\d.]+)\)/i);
  if (!res) return v => v * 0.0254; // Specctra / EasyEDA default: mil
  const unit = res[1].toLowerCase();
  const scale = unit === 'mm' ? 1 : unit === 'um' ? 0.001 : unit === 'mil' ? 0.0254 : 25.4;
  return v => v * scale;
}

/** What the router file says about the board: size, layer count, thinnest track, via outer diameters. */
export function readDsnFacts(dsn) {
  const mm = dsnUnitToMm(dsn);
  const nums = (dsn.match(/\(boundary\s*\(path\s+\S+\s+([^)]*)\)/)?.[1] ?? '').trim().split(/\s+/).slice(1).map(Number);
  const xs = nums.filter((_, i) => i % 2 === 0), ys = nums.filter((_, i) => i % 2 === 1);
  const layers = [...dsn.matchAll(/\(layer\s+"?[^\s")]+"?\s+\(type\s+\w+\)/g)].length;
  const widths = [...dsn.matchAll(/\(wire\s*\(path\s+"?[^\s")]+"?\s+([\d.]+)/g)].map(m => mm(Number(m[1])));
  const viaBlocks = dsn.match(/\(padstack\s+"?via[^)\s"]*"?(?:\s|\()[\s\S]*?\n\s*\)/gi) ?? [];
  const outer = viaBlocks.flatMap(b => [...b.matchAll(/\(shape\s*\(circle\s+"?[^\s")]+"?\s+([\d.]+)/g)].map(m => mm(Number(m[1]))));
  return {
    layers,
    sizeMm: ys.length >= 3 ? [f2(mm(Math.max(...xs) - Math.min(...xs))), f2(mm(Math.max(...ys) - Math.min(...ys)))] : undefined,
    minTrackMm: widths.length ? f2(Math.min(...widths)) : undefined,
    tracks: widths.length,
    viaOuterMinMm: outer.length ? f2(Math.min(...outer)) : undefined,
  };
}

const row = (id, name, status, value, limit, extra = {}) => ({ id, name, status, value, limit, ...extra });

/**
 * facts: { layers, sizeMm:[w,h], minTrackMm, tracks, viaOuterMinMm, outerCopperOz?, thicknessMm? }
 * holes: { vias: [{hole_mm, pad_mm}], pads: [{w_mm, h_mm, plated, pad_w_mm?, pad_h_mm?}] }
 */
export function judgeDfm(facts, holes = { vias: [], pads: [] }) {
  const oz = facts.outerCopperOz ?? 1;
  const L = limitsFr4(facts.layers, oz);
  const out = [];
  out.push(row('layers', 'Layer count', facts.layers >= L.layers[0] && facts.layers <= L.layers[1] ? 'pass' : 'fail', facts.layers, `${L.layers[0]}-${L.layers[1]}`));
  if (facts.sizeMm) {
    const [w, h] = facts.sizeMm, [sw, sh] = [Math.min(w, h), Math.max(w, h)];
    const [mw, mh] = [Math.min(...L.maxSizeMm), Math.max(...L.maxSizeMm)];
    out.push(row('size', 'Board size', sw >= 3 && sh >= 3 && sw <= mw && sh <= mh ? 'pass' : 'fail', `${w} x ${h} mm`, `3 x 3 to ${L.maxSizeMm.join(' x ')} mm`));
  } else out.push(row('size', 'Board size', 'not-checked', undefined, 'no outline found'));
  out.push(row('copper', 'Outer copper weight', L.outerCopperOz.includes(oz) ? 'pass' : 'fail', `${oz} oz${facts.outerCopperOz === undefined ? ' (assumed: say it if different)' : ''}`, L.outerCopperOz.join(', ') + ' oz'));
  if (facts.thicknessMm !== undefined) out.push(row('thickness', 'Board thickness', facts.thicknessMm >= 0.4 && facts.thicknessMm <= 4.8 ? 'pass' : 'fail', facts.thicknessMm, '0.4-4.8 mm'));
  else out.push(row('thickness', 'Board thickness', 'not-checked', undefined, '0.4-4.8 mm', { note: 'thickness is chosen on the order page; pass thickness_mm to check it' }));

  if (facts.minTrackMm === undefined) {
    out.push(row('track', 'Minimum track width', 'not-checked', undefined, `${L.trackMm} mm`, { note: 'no tracks yet' }));
  } else {
    const trStatus = facts.minTrackMm + 1e-9 < L.trackMm ? 'fail' : facts.minTrackMm + 1e-9 < L.standardTrackMm ? 'warn' : 'pass';
    out.push(row('track', 'Minimum track width', trStatus, `${facts.minTrackMm} mm`, `>= ${L.trackMm} mm (standard no-surcharge >= ${L.standardTrackMm} mm)`,
      trStatus === 'warn' ? { note: 'within precision capability, below standard 5 mil two-layer tier (may add fee)' } : {}));
  }
  out.push(row('space', 'Minimum track spacing', 'not-checked', undefined, `>= ${L.spaceMm} mm`, { note: 'spacing is measured by the design rule check: keep the rule at or above this value (the current rule is not read here)' }));

  const vh = holes.vias.map(v => v.hole_mm).filter(Number.isFinite), vp = holes.vias.map(v => v.pad_mm).filter(Number.isFinite);
  if (vh.length) {
    const minHole = Math.min(...vh), maxHole = Math.max(...vh), minPad = vp.length ? Math.min(...vp) : undefined;
    const holeSt = minHole + 1e-9 < L.viaHoleMm[0] || maxHole > L.viaHoleMm[1] ? 'fail' : minHole + 1e-9 < L.standardViaHoleMm ? 'warn' : 'pass';
    out.push(row('via-hole', 'Via drill', holeSt, `${f2(minHole)}-${f2(maxHole)} mm`, `${L.viaHoleMm[0]}-${L.viaHoleMm[1]} mm (standard >= ${L.standardViaHoleMm} mm)`,
      holeSt === 'warn' ? { note: facts.layers < 4 ? 'below 0.3 mm standard drill on 2-layer: verify JLC 2-layer drill capability or widen to 0.3 mm' : 'below 0.3 mm standard drill: adds JLC micro-via / Kelvin-test fee' } : {}));
    const padSt = minPad === undefined ? 'not-checked' : minPad + 1e-9 < L.viaOuterMinMm ? 'fail' : minPad + 1e-9 < L.standardViaOuterMm ? 'warn' : 'pass';
    out.push(row('via-outer', 'Via outer diameter', padSt, minPad === undefined ? undefined : `min ${f2(minPad)} mm`, `>= ${L.viaOuterMinMm} mm (standard >= ${L.standardViaOuterMm} mm)`));
    const ring = Math.min(...holes.vias.filter(v => Number.isFinite(v.hole_mm) && Number.isFinite(v.pad_mm)).map(v => v.pad_mm - v.hole_mm));
    out.push(row('via-ring', 'Via outer minus drill', ring + 1e-9 >= L.viaRingExtraMm.minimum ? (ring + 1e-9 >= L.viaRingExtraMm.recommended ? 'pass' : 'warn') : 'fail', `${f2(ring)} mm`, `>= ${L.viaRingExtraMm.minimum} mm (recommended ${L.viaRingExtraMm.recommended})`));
  } else out.push(row('via-hole', 'Via drill and outer diameter', 'not-checked', undefined, `${L.viaHoleMm[0]} mm drill, ${L.viaOuterMinMm} mm outer`, { note: 'no vias, or hole data not read' }));

  // Round component holes (review F-28) + PTH/NPTH capability limits
  const roundHoles = holes.pads.filter(p => p.w_mm === p.h_mm && Number.isFinite(p.w_mm));
  if (roundHoles.length) {
    const tooLarge = roundHoles.filter(h => h.w_mm > 6.3);
    const smallRound = roundHoles.filter(h => (h.plated ? h.w_mm + 1e-9 < L.pthHoleMm[0] : h.w_mm + 1e-9 < L.npthHoleMm[0]));
    const surchargePth = roundHoles.filter(h => h.plated && h.w_mm + 1e-9 >= L.pthHoleMm[0] && h.w_mm + 1e-9 < L.standardPthHoleMm);
    const status = tooLarge.length ? 'fail' : smallRound.length || surchargePth.length ? 'warn' : 'pass';
    const val = tooLarge.length ? `exceeds 6.3 mm (${f2(tooLarge[0].w_mm)} mm)`
      : smallRound.length ? `${smallRound.length} below the standard minimum (smallest ${f2(Math.min(...smallRound.map(p => p.w_mm)))} mm)`
        : surchargePth.length ? `${surchargePth.length} below 0.3 mm standard PTH (${f2(Math.min(...surchargePth.map(p => p.w_mm)))} mm)`
          : `${roundHoles.length} hole(s)`;
    out.push(row('round-holes', 'Round component holes', status, val, `plated >= ${L.pthHoleMm[0]} mm (standard ${L.standardPthHoleMm}), non-plated >= ${L.npthHoleMm[0]} mm`,
      status === 'warn' ? { note: 'confirm on the order page: smaller holes cost extra or are refused' } : {}));
  } else out.push(row('round-holes', 'Round component holes', 'not-checked', undefined, '', { note: 'no round component holes found' }));

  const slots = holes.pads.filter(p => p.w_mm !== p.h_mm && Number.isFinite(p.w_mm) && Number.isFinite(p.h_mm));
  const bad = [];
  for (const s of slots) {
    const w = Math.min(s.w_mm, s.h_mm), l = Math.max(s.w_mm, s.h_mm);
    if (s.plated ? (w < L.slotCopperMm.width || l < L.slotCopperMm.length) : w < L.slotNoCopperMinWidthMm) bad.push(`${s.plated ? 'plated' : 'non-plated'} slot ${f2(w)} x ${f2(l)} mm`);
  }
  out.push(slots.length ? row('slots', 'Slots', bad.length ? 'fail' : 'pass', bad.length ? bad.join('; ') : `${slots.length} slot(s)`, `plated >= ${L.slotCopperMm.width} x ${L.slotCopperMm.length} mm, non-plated width >= ${L.slotNoCopperMinWidthMm} mm`)
    : row('slots', 'Slots', 'not-checked', undefined, '', { note: 'no slots found' }));

  // Annular ring of plated through-hole pads when outer pad dimensions are supplied alongside drill dimensions
  const readable = holes.pads.filter(p => p.plated && Number.isFinite(p.pad_w_mm) && Number.isFinite(p.pad_h_mm) && Number.isFinite(p.w_mm) && Number.isFinite(p.h_mm));
  // a plated pad whose copper is narrower than its own drill cannot exist: EasyEDA gave a wrong pad size (seen on an oval shield pad: 0.03 mm), so
  // that pad is left out of the ring check and named in the note, not reported as a manufacturing failure
  const impossible = p => { const [ps, pl] = [p.pad_w_mm, p.pad_h_mm].sort((x, y) => x - y), [hs, hl] = [p.w_mm, p.h_mm].sort((x, y) => x - y); return ps < hs - 1e-9 || pl < hl - 1e-9; };
  const ringed = readable.filter(p => !impossible(p)), unreadable = readable.length - ringed.length;
  if (ringed.length) {
    const minExtra = Math.min(...ringed.map(p => {
      // a rotated slot pad has width and height swapped against its hole: compare short side with short side, long with long
      const [ps, pl] = [p.pad_w_mm, p.pad_h_mm].sort((a, b) => a - b), [hs, hl] = [p.w_mm, p.h_mm].sort((a, b) => a - b);
      return Math.min(ps - hs, pl - hl);
    }));
    const arSt = minExtra + 1e-9 < L.pthRingExtraMm.minimum ? 'fail' : minExtra + 1e-9 < L.pthRingExtraMm.recommended ? 'warn' : 'pass';
    out.push(row('annular', 'Annular ring of plated pads', arSt, `min ${f2(minExtra)} mm (pad minus hole)`, `>= ${L.pthRingExtraMm.minimum} mm (recommended ${L.pthRingExtraMm.recommended})`, unreadable ? { note: `${unreadable} pad(s) reported a copper size smaller than their drill (a wrong reading from EasyEDA): not counted; check them on the order page` } : {}));
  } else out.push(row('annular', 'Annular ring of plated pads', 'not-checked', undefined, '', { note: unreadable ? `${unreadable} pad(s) reported a copper size smaller than their drill (a wrong reading from EasyEDA): verify in the JLC DFM checker` : 'pad copper dimensions not provided; verify in JLC DFM checker' }));

  for (const [id, name] of [['silk', 'Silkscreen text'], ['bga', 'BGA pads'], ['smt', 'SMT assembly rules']])
    out.push(row(id, name, 'not-checked', undefined, '', { note: 'not implemented here; use EasyEDA\'s JLC DFM checker extension or the order page' }));
  const count = s => out.filter(r => r.status === s).length;
  return { standard: 'JLCPCB FR4 (limits from the JLC DFM Checker extension, Apache-2.0)', layers: facts.layers, checks: out, summary: { pass: count('pass'), warn: count('warn'), fail: count('fail'), notChecked: count('not-checked') } };
}
