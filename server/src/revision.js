// Revision tools: what changed between two netlists, and the power tree with its current budget. Pure functions, no EasyEDA calls.
import { LDO_DROPOUT, REG_RE, indexDesign, isRegulator, railVoltage, regulatorPins } from './engine.js';

const pinOf = raw => String(raw).split(' ')[0];
const natural = (a, b) => String(a).localeCompare(String(b), 'en', { numeric: true });

/** A design (netlist + parts) reduced to what a revision compares. Unnamed nets (N$12) are kept but matched by their pins. */
export function netlistSnapshot(netlist, parts) {
  const nets = {};
  for (const n of netlist?.nets ?? []) {
    const pins = [...new Set((n.pins ?? []).map(pinOf))].sort(natural);
    if (pins.length) nets[n.net] = [...(nets[n.net] ?? []), ...pins].sort(natural);
  }
  const ps = {};
  for (const p of parts ?? []) if (p.designator) ps[p.designator] = { value: String(p.otherProperty?.Value ?? p.name ?? ''), lcsc: String(p.supplierId ?? ''), footprint: String(p.footprint ?? '') };
  return { nets, parts: ps };
}

/**
 * Differences between two snapshots (netlistSnapshot or the .netlist.json this plugin writes):
 * parts added / removed / changed (value, LCSC, footprint); nets renamed (same pins, new name), added, removed; pins that moved to
 * another net. A net that is only renamed is not also reported as pins moving; unnamed nets (N$..) never count as renames.
 */
export function diffNetlists(before, after) {
  const A = before, B = after;
  const unnamed = n => /^N\$\d+$/.test(n) || /^\$\d/.test(n) || /^Net-\(/.test(n) || /^unconnected-/.test(n);
  const partsAdded = Object.keys(B.parts).filter(r => !(r in A.parts)).sort(natural);
  const partsRemoved = Object.keys(A.parts).filter(r => !(r in B.parts)).sort(natural);
  const partsChanged = Object.keys(B.parts).filter(r => r in A.parts).flatMap(r => {
    const ch = ['value', 'lcsc', 'footprint'].filter(k => A.parts[r][k] !== B.parts[r][k]).map(k => ({ field: k, from: A.parts[r][k], to: B.parts[r][k] }));
    return ch.length ? [{ ref: r, changes: ch }] : [];
  }).sort((x, y) => natural(x.ref, y.ref));

  // pin -> net on each side
  const where = s => { const m = new Map(); for (const [net, pins] of Object.entries(s.nets)) for (const p of pins) m.set(p, net); return m; };
  const wa = where(A), wb = where(B);
  // rename: the same pin set under another name (both sides named, the old name gone from the new side)
  const key = pins => pins.join('|');
  const bByPins = new Map(Object.entries(B.nets).map(([n, pins]) => [key(pins), n]));
  const renamed = [];
  const renameMap = new Map();
  for (const [net, pins] of Object.entries(A.nets)) {
    const to = bByPins.get(key(pins));
    if (to && to !== net && !(net in B.nets)) {
      if (!unnamed(net) || !unnamed(to)) renamed.push({ from: net, to });
      renameMap.set(net, to);
    }
  }
  const mapName = n => renameMap.get(n) ?? n;
  const named = n => !unnamed(n);
  const netsAdded = Object.keys(B.nets).filter(n => !(n in A.nets) && ![...renameMap.values()].includes(n) && named(n)).sort(natural);
  const netsRemoved = Object.keys(A.nets).filter(n => !(n in B.nets) && !renameMap.has(n) && named(n)).sort(natural);
  // pins whose net changed, on parts present on both sides; an unnamed net on both sides is compared by its other pins
  const label = (side, net) => (named(net) ? net : `(unnamed: ${side.nets[net].slice(0, 4).join(' ')}${side.nets[net].length > 4 ? ' ...' : ''})`);
  const pinsMoved = [];
  const partOf = p => p.replace(/-[^-]+$/, '');
  for (const [pin, netB] of wb) {
    const netA = wa.get(pin);
    if (netA === undefined || !(partOf(pin) in A.parts)) continue;
    if (mapName(netA) === netB) continue;
    if (!named(netA) && !named(netB)) {
      // unnamed on both sides (numbers change between exports): the same group when it still shares another pin
      const oa = A.nets[netA].filter(x => x !== pin), ob = new Set(B.nets[netB].filter(x => x !== pin));
      if (oa.some(x => ob.has(x)) || (!oa.length && !ob.size)) continue;
    }
    pinsMoved.push({ pin, from: label(A, netA), to: label(B, netB) });
  }
  const pinsDisconnected = [...wa.keys()].filter(p => !wb.has(p) && partOf(p) in B.parts).sort(natural);
  const pinsConnected = [...wb.keys()].filter(p => !wa.has(p) && partOf(p) in A.parts).sort(natural);
  pinsMoved.sort((x, y) => natural(x.pin, y.pin));
  const same = !partsAdded.length && !partsRemoved.length && !partsChanged.length && !renamed.length && !netsAdded.length && !netsRemoved.length && !pinsMoved.length && !pinsDisconnected.length && !pinsConnected.length;
  return { same, partsAdded, partsRemoved, partsChanged, netsRenamed: renamed, netsAdded, netsRemoved, pinsMoved, pinsDisconnected, pinsConnected };
}

// Rated output current of common regulators (amps, datasheet headline figures). Unknown parts get no current check.
export const REG_MAX_A = [[/AMS1117|NCP1117/i, 1.0], [/LM1117|LD1117/i, 0.8], [/AP2112/i, 0.6], [/XC6206/i, 0.2], [/ME6211|RT9013/i, 0.5], [/LP5907|MCP170\d/i, 0.25]];
// Rough junction-to-air figures by package for a hand estimate only (real values depend on copper area; the datasheet wins).
const THETA_JA = [[/SOT-?223/i, 90], [/SOT-?89/i, 120], [/SOT-?23|SOT-?25|SOT-?353|SC-?70/i, 220]];
const SWITCHER = /TPS[567]\w+|MP[12]\d{3}|SY80\w+|LM2596|LM2576|MT3608|XL\d{4}|buck|boost|DC-?DC/i;
const CHARGER = /TP4056|BQ2[45]\w+|MCP738\w+|charger/i;

/**
 * Power tree: rails, the regulators between them and, when loads are given ({rail: mA}), the current each regulator delivers and
 * draws, LDO heat and checks against rated current and dropout. options: {loads, efficiency (switchers, default 0.85),
 * ambient_c (default 25)}. Voltages come from the rail names (3V3, 5V, VBUS); a rail without a voltage in its name stops the
 * calculation at that regulator and says so.
 */
export function powerTree(netlist, parts, { loads = {}, efficiency = 0.85, ambient_c = 25 } = {}) {
  const d = indexDesign(netlist, parts);
  const volts = n => { const v = railVoltage(n); return typeof v === 'object' ? v.nominal : v; };
  const railNets = d.nets.filter(n => d.isRail(n.net)).map(n => n.net);
  const unknownLoads = Object.keys(loads).filter(r => !railNets.includes(r));
  if (unknownLoads.length) throw new Error(`loads name rails that are not in the design: ${unknownLoads.join(', ')} (rails: ${railNets.join(', ') || 'none found'})`);

  const regs = [], unresolved = [];
  for (const p of d.info.values()) {
    if (!['U', 'IC'].includes(p.kind) || !isRegulator(d, p)) continue;
    let { vin, vout } = regulatorPins(d, p.designator);
    if (!(vin && vout)) {
      // pins not named IN/OUT: two rails on the part, the higher voltage is the input
      const rails = [...new Set(d.byPart.get(p.designator)?.values() ?? [])].filter(n => d.isRail(n));
      const withV = rails.filter(n => typeof volts(n) === 'number');
      if (rails.length === 2 && withV.length === 2 && volts(rails[0]) !== volts(rails[1])) [vin, vout] = volts(rails[0]) > volts(rails[1]) ? rails : [rails[1], rails[0]];
      else { unresolved.push({ ref: p.designator, part: p.name ?? '', why: `cannot tell input from output (rails on it: ${rails.join(', ') || 'none'})` }); continue; }
    }
    const text = p.text;
    const kind = CHARGER.test(text) ? 'charger' : SWITCHER.test(text) ? 'switcher' : REG_RE.test(text) || /LDO/i.test(text) ? 'ldo' : 'unknown';
    regs.push({ ref: p.designator, part: p.name ?? '', kind, vin, vout, footprint: p.footprint ?? '', text });
  }

  // current budget, outputs first (a regulator fed by another adds its input current to that one's output)
  const has = Object.keys(loads).length > 0;
  const inMa = new Map(), outMa = new Map(), notes = [];
  const visiting = new Set();
  const inputOf = r => {
    if (inMa.has(r.ref)) return inMa.get(r.ref);
    if (visiting.has(r.ref)) { notes.push(`${r.ref}: regulators feed each other in a loop; budget stops there`); return 0; }
    visiting.add(r.ref);
    const out = (loads[r.vout] ?? 0) + regs.filter(c => c.vin === r.vout && c !== r).reduce((s, c) => s + inputOf(c), 0);
    outMa.set(r.ref, out);
    let input = out;
    if (r.kind === 'switcher') {
      const [vi, vo] = [volts(r.vin), volts(r.vout)];
      if (typeof vi === 'number' && typeof vo === 'number' && vi > 0) input = (vo * out) / (efficiency * vi);
      else notes.push(`${r.ref}: no voltage in the name of ${typeof vi === 'number' ? r.vout : r.vin}; its input current is taken equal to its output`);
    }
    inMa.set(r.ref, input);
    visiting.delete(r.ref);
    return input;
  };
  if (has) regs.forEach(inputOf);

  const round = (x, n = 1) => Math.round(x * 10 ** n) / 10 ** n;
  const findings = [];
  const regulators = regs.map(r => {
    const vi = volts(r.vin), vo = volts(r.vout);
    const o = { ref: r.ref, part: r.part, kind: r.kind, from: r.vin, to: r.vout, vin: vi ?? null, vout: vo ?? null };
    const maxA = REG_MAX_A.find(([re]) => re.test(r.text))?.[1];
    if (maxA) o.rated_ma = maxA * 1000;
    const drop = LDO_DROPOUT.find(([re]) => re.test(r.text))?.[1];
    if (r.kind === 'ldo' && typeof vi === 'number' && typeof vo === 'number' && drop !== undefined && vi - vo < drop)
      findings.push({ severity: 'error', where: r.ref, message: `${r.part || r.ref}: ${vi} V in, ${vo} V out leaves ${round(vi - vo, 2)} V, below its ~${drop} V dropout`, fix: 'feed it from a higher rail or use a lower-dropout regulator' });
    if (has) {
      o.out_ma = round(outMa.get(r.ref)); o.in_ma = round(inMa.get(r.ref));
      if (maxA && o.out_ma > maxA * 1000) findings.push({ severity: 'error', where: r.ref, message: `${r.part}: ${o.out_ma} mA asked, rated ${maxA * 1000} mA`, fix: 'a larger regulator, or split the load' });
      else if (maxA && o.out_ma > 0.8 * maxA * 1000) findings.push({ severity: 'warning', where: r.ref, message: `${r.part}: ${o.out_ma} mA is over 80 % of its ${maxA * 1000} mA rating`, fix: 'leave margin for start-up and radio bursts' });
      if (r.kind === 'ldo' && typeof vi === 'number' && typeof vo === 'number') {
        o.dissipation_w = round(((vi - vo) * o.out_ma) / 1000, 3);
        const theta = THETA_JA.find(([re]) => re.test(r.footprint))?.[1];
        if (theta) {
          o.junction_c_rough = round(ambient_c + o.dissipation_w * theta, 0);
          o.theta_ja_rough = theta;
          if (o.junction_c_rough > 125) findings.push({ severity: 'error', where: r.ref, message: `${r.part}: ${o.dissipation_w} W in ${r.footprint} is about ${o.junction_c_rough} °C at the junction (rough, ${theta} °C/W)`, fix: 'a switcher, a larger package with copper, or a lower input voltage' });
          else if (o.junction_c_rough > 100) findings.push({ severity: 'warning', where: r.ref, message: `${r.part}: about ${o.junction_c_rough} °C at the junction (rough, ${theta} °C/W)`, fix: 'add copper under the tab or check with the datasheet thermal figure' });
        }
      }
    }
    return o;
  });

  const rails = railNets.map(net => {
    const fedBy = regs.filter(r => r.vout === net).map(r => r.ref);
    const feeds = regs.filter(r => r.vin === net).map(r => r.ref);
    const connectors = [...(d.byNet.get(net)?.parts ?? [])].filter(x => ['J', 'P', 'CN', 'USB', 'BT'].includes(d.kindOf(x)));
    const row = { net, volts: volts(net) ?? null, fedBy: fedBy.length ? fedBy : connectors.length ? connectors : [], feeds };
    if (has) row.load_ma = loads[net] ?? 0, row.total_ma = round((loads[net] ?? 0) + feeds.reduce((s, ref) => s + (inMa.get(ref) ?? 0), 0));
    return row;
  });
  const roots = rails.filter(r => !regs.some(x => x.vout === r.net)).map(r => r.net);
  if (has) for (const r of rails) if (roots.includes(r.net) && /VBUS|USB/i.test(r.net) && r.total_ma > 500) findings.push({ severity: 'warning', where: r.net, message: `${r.total_ma} mA from ${r.net}: more than a USB 2.0 port gives without negotiation (500 mA)`, fix: 'USB-C 5.1 k CC pull-downs allow 1.5 A or 3 A only from a charger that advertises it; plan for 500 mA from a PC port' });

  // indented text tree from the roots
  const lines = [];
  const walk = (net, depth, seen) => {
    const r = rails.find(x => x.net === net);
    lines.push(`${'  '.repeat(depth)}${net}${r?.volts ? ` (${r.volts} V)` : ''}${has ? ` ${r.total_ma} mA` : ''}`);
    if (seen.has(net)) return;
    for (const ref of r?.feeds ?? []) {
      const g = regulators.find(x => x.ref === ref);
      lines.push(`${'  '.repeat(depth + 1)}-> ${ref} ${g.part} [${g.kind}]${g.dissipation_w !== undefined ? ` ${g.dissipation_w} W` : ''}`);
      walk(g.to, depth + 2, new Set([...seen, net]));
    }
  };
  for (const root of roots) walk(root, 0, new Set());
  return {
    rails, regulators, unresolved, roots, tree: lines.join('\n'), findings, notes,
    ...(has ? {} : { note: 'no loads given: structure only. Pass loads {"3V3": 120} (mA per rail) for the budget, heat and rating checks' }),
    limits: 'voltages from rail names; LDO input current = output current (quiescent current left out); switcher efficiency assumed; junction temperatures are rough package figures, the datasheet and copper area decide',
  };
}
