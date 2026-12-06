// Held-out review test (release gate B3): easyeda_review on real open-hardware boards that this project did not write.
//   node benchmarks/heldout/run.mjs [--json] [--board <id>]
// For every board: (1) the unmodified board is reviewed; every finding is listed as a SUSPECT (a human decides whether it is a
// real problem or a false alarm: see docs/heldout.md). (2) Generic mistakes are planted wherever the board has a place for
// them (an I2C pull-up to remove, a reset capacitor...); a mistake counts as caught when a finding appears that the
// unmodified board does not have, at one of the places the mistake touches.
// The boards are downloaded to a cache outside the repository (Adafruit, CC BY-SA); nothing from them is committed.
import { reviewDesign, isGround, isRail } from '../../server/src/engine.js';
import { BOARDS, fetchBoard, readBoardFile } from './fetch.mjs';
import { readEagle } from './eagle.mjs';

const refOf = pin => pin.slice(0, pin.indexOf('-'));
const clone = b => JSON.parse(JSON.stringify(b));
const nameOf = (b, ref) => { const p = b.parts.find(x => x.designator === ref); return `${p?.name ?? ''} ${p?.otherProperty?.Deviceset ?? ''}`; };
const kindOf = ref => (ref.match(/^[A-Z]+/) ?? [''])[0];
const netsOf = (b, ref) => Object.entries(b.nets).filter(([, pins]) => pins.some(p => refOf(p) === ref)).map(([n]) => n);
const onNet = (b, net, kinds) => [...new Set((b.nets[net] ?? []).map(refOf))].filter(r => kinds.includes(kindOf(r)));
const otherNets = (b, ref, net) => netsOf(b, ref).filter(n => n !== net);
const drop = (b, ...refs) => { b.parts = b.parts.filter(p => !refs.includes(p.designator)); for (const k of Object.keys(b.nets)) { b.nets[k] = b.nets[k].filter(x => !refs.includes(refOf(x))); if (!b.nets[k].length) delete b.nets[k]; } };
const move = (b, pin, from, to) => { b.nets[from] = b.nets[from].filter(x => x !== pin); (b.nets[to] ??= []).push(pin); };
const find = (b, re) => Object.keys(b.nets).filter(n => re.test(n));

// [name, find(board) -> null | { places, apply(board) }]
export const MUTATIONS = [
  ['I2C pull-up missing', b => {
    for (const n of find(b, /(^|_)(SDA|SCL)\d*$|I2C\d*_?(SDA|SCL)/i)) {
      const pull = onNet(b, n, ['R']).filter(r => otherNets(b, r, n).some(isRail));
      if (pull.length) return { places: [n], apply: x => drop(x, ...pull) };
    }
  }],
  ['all capacitors removed from a supply rail', b => {
    const rails = Object.keys(b.nets).filter(isRail).map(n => ({ n, ics: onNet(b, n, ['U', 'IC']), caps: onNet(b, n, ['C']).filter(c => otherNets(b, c, n).some(isGround)) })).filter(r => r.ics.length && r.caps.length >= 2);
    rails.sort((a, c) => c.caps.length - a.caps.length);
    if (rails[0]) return { places: [rails[0].n, ...rails[0].ics], apply: x => drop(x, ...rails[0].caps) };
  }],
  ['reset capacitor missing', b => {
    for (const n of find(b, /^N?RE?SE?T$|^N?RST$/i)) {
      const caps = onNet(b, n, ['C']).filter(c => otherNets(b, c, n).some(isGround));
      if (caps.length) return { places: [n], apply: x => drop(x, ...caps) };
    }
  }],
  ['boot-mode pull resistor missing', b => {
    for (const n of find(b, /BOOT/i)) {
      const r = onNet(b, n, ['R']);
      if (r.length) return { places: [n], apply: x => drop(x, ...r) };
    }
  }],
  ['LED without series resistor', b => {
    for (const led of b.parts.filter(p => /^LED\d*$/.test(p.designator)).map(p => p.designator)) {
      for (const n of netsOf(b, led)) {
        if (isGround(n) || isRail(n)) continue;
        const r = onNet(b, n, ['R'])[0];
        const far = r && otherNets(b, r, n)[0];
        if (r && far) return { places: [led], apply: x => { const pin = x.nets[n].find(p => refOf(p) === led); drop(x, r); x.nets[far] ??= []; if (pin) { x.nets[n] = x.nets[n].filter(p => p !== pin); x.nets[far].push(pin); } } };
      }
    }
  }],
  ['USB CC pull-down missing', b => {
    for (const n of find(b, /^CC[12]?$|USB.?CC/i)) {
      const r = onNet(b, n, ['R']).filter(x => otherNets(b, x, n).some(isGround));
      if (r.length) return { places: [n, ...onNet(b, n, ['J', 'USB', 'CN', 'X', 'P'])], apply: x => drop(x, ...r) };
    }
  }],
  ['USB ESD protection missing', b => {
    const esd = b.parts.filter(p => /USBLC|TPD\d|PRTR|ESD|IP4\d|NUP\d|SRV05|PESD/i.test(`${p.name} ${p.otherProperty?.Deviceset}`)).map(p => p.designator);
    const usb = find(b, /USB.*D[PM+-]|^D[PM+-]$|^USB_?D/i);
    if (esd.length && usb.length) return { places: [...new Set(usb.flatMap(n => onNet(b, n, ['J', 'USB', 'CN', 'X', 'P'])))], apply: x => drop(x, ...esd) };
  }],
  ['USB data lines swapped at the MCU', b => {
    const dp = find(b, /D(P|\+)$/i).find(n => /USB|^D/i.test(n)), dm = find(b, /D(M|-)$/i).find(n => /USB|^D/i.test(n));
    if (!dp || !dm) return;
    const ic = x => (x.nets[dp] ?? []).find(p => /^U\d|^IC\d/.test(p)) && (x.nets[dm] ?? []).find(p => /^U\d|^IC\d/.test(p));
    if (!ic(b)) return;
    const pp = b.nets[dp].find(p => /^U\d|^IC\d/.test(p)), pm = b.nets[dm].find(p => /^U\d|^IC\d/.test(p));
    return { places: [dp, dm, refOf(pp)], apply: x => { move(x, pp, dp, dm); move(x, pm, dm, dp); } };
  }],
];

const run = b => reviewDesign({ nets: Object.entries(b.nets).map(([net, pins]) => ({ net, pins })) }, b.parts).findings.filter(f => f.severity !== 'info' || f.rule === 'esd');

export async function scoreBoard(board) {
  const base = readEagle(readBoardFile(await fetchBoard(board)));
  const baseline = run(base);
  const seen = new Set(baseline.map(f => `${f.rule}|${f.where}`));
  const planted = [];
  for (const [name, plan] of MUTATIONS) {
    const m = plan(base);
    if (!m) { planted.push({ name, applicable: false }); continue; }
    const b = clone(base); m.apply(b);
    const fresh = run(b).filter(f => !seen.has(`${f.rule}|${f.where}`));
    const hit = fresh.find(f => m.places.includes(f.where));
    planted.push({ name, applicable: true, places: m.places, caught: !!hit, by: hit ? `${hit.rule} ${hit.where}` : undefined, otherNewFindings: fresh.filter(f => f !== hit).map(f => `${f.rule} ${f.where}`) });
  }
  const applicable = planted.filter(p => p.applicable);
  return { id: board.id, parts: base.parts.length, nets: Object.keys(base.nets).length, suspects: baseline.map(f => ({ severity: f.severity, rule: f.rule, where: f.where, message: f.message })), planted, applicable: applicable.length, caught: applicable.filter(p => p.caught).length };
}

if (process.argv[1]?.endsWith('run.mjs')) {
  const only = process.argv.includes('--board') ? process.argv[process.argv.indexOf('--board') + 1] : undefined;
  const set = process.argv.includes('--set') ? process.argv[process.argv.indexOf('--set') + 1] : undefined;
  const out = [];
  for (const b of BOARDS.filter(x => (!only || x.id === only) && (!set || x.set === set))) {
    try { out.push(await scoreBoard(b)); } catch (e) { out.push({ id: b.id, error: e.message }); }
  }
  if (process.argv.includes('--json')) console.log(JSON.stringify(out, null, 1));
  else {
    for (const r of out) {
      if (r.error) { console.log(`${r.id}: ERROR ${r.error}`); continue; }
      console.log(`
${r.id} [${BOARDS.find(x => x.id === r.id).set}]: ${r.parts} parts, ${r.nets} nets. Planted mistakes caught: ${r.caught}/${r.applicable}. Suspects on the unmodified board: ${r.suspects.length}`);
      for (const p of r.planted) console.log(`  ${!p.applicable ? 'n/a   ' : p.caught ? 'caught' : 'MISSED'}  ${p.name}${p.applicable ? ` [${p.places.join(', ')}]` : ''}${p.by ? ` <- ${p.by}` : ''}`);
      for (const s of r.suspects) console.log(`  suspect: ${s.severity} ${s.rule} ${s.where}: ${s.message.slice(0, 150)}`);
    }
    for (const group of ['tuning', 'validation', 'validation2']) {
      const rs = out.filter(r => !r.error && BOARDS.find(x => x.id === r.id).set === group);
      if (rs.length) console.log(`
${group} set: ${rs.reduce((a, r) => a + r.caught, 0)}/${rs.reduce((a, r) => a + r.applicable, 0)} planted mistakes caught on ${rs.length} boards; ${rs.reduce((a, r) => a + r.suspects.length, 0)} suspects on the unmodified boards`);
    }
  }
}
