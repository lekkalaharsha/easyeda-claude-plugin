// Offline board tools (no EasyEDA calls): KiCad netlist reader, board manifest, test-point plan, requirements check, BOM page and
// BOM compare. Every function takes the netlist + part list shape the review engine uses ({nets:[{net,pins}]}, [{designator,...}]).
import { TEST_POINT_LCSC, bringupPlan, isRail, railVoltage } from './engine.js';

const partOf = p => String(p).split(' ')[0].replace(/-[^-]+$/, '');
const pinOf = p => String(p).split(' ')[0].split('-').pop();
const pinNameOf = p => { const parts = String(p).split(' '); if (parts.length < 3) return ''; const label = parts.slice(1, -1).join(' '); return label.slice(label.lastIndexOf('-') + 1); };
const GROUND = /^(?:[ADP]?GND\w*|VSS\w*|GROUND|0V)$/i;
const natural = (a, b) => String(a).localeCompare(String(b), 'en', { numeric: true });
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const MCU_RE = /ESP32|ESP8266|STM32|GD32|CH32|RP2040|RP2350|NRF5|ATMEGA|ATTINY|ATSAM|SAMD|PIC\d|EFM32|LPC\d|MSP430|CC26|W806|MCU/i;

// ---------- KiCad netlist (.net, s-expression, KiCad 6-9) ----------
function sexpr(text) {
  const out = [], stack = [out];
  const re = /\s*(?:(\()|(\))|"((?:[^"\\]|\\.)*)"|([^\s()"]+))/gy;
  let m;
  while (re.lastIndex < text.length && (m = re.exec(text))) {
    if (m[1]) { const l = []; stack[stack.length - 1].push(l); stack.push(l); }
    else if (m[2]) { if (stack.length < 2) throw new Error('unbalanced brackets'); stack.pop(); }
    else if (m[3] !== undefined) stack[stack.length - 1].push(m[3].replace(/\\(.)/g, '$1'));
    else if (m[4] !== undefined) stack[stack.length - 1].push(m[4]);
    else break;
  }
  if (stack.length !== 1) throw new Error('unbalanced brackets');
  return out;
}
const kids = (l, key) => (Array.isArray(l) ? l.filter(x => Array.isArray(x) && x[0] === key) : []);
const val = (l, key) => kids(l, key)[0]?.[1];

/** KiCad netlist text -> { netlist, parts, unconnected, components } (the .enet reader's shape). */
export function readKicadNet(text) {
  let root;
  try { root = sexpr(String(text))[0]; } catch (e) { throw new Error(`not a KiCad netlist (${e.message})`); }
  if (!Array.isArray(root) || root[0] !== 'export') throw new Error('not a KiCad netlist: export it with KiCad (File > Export > Netlist, KiCad format) or kicad-cli sch export netlist');
  const parts = [];
  const names = new Map();
  for (const c of kids(kids(root, 'components')[0], 'comp')) {
    const ref = val(c, 'ref');
    if (!ref) continue;
    const fields = Object.fromEntries(kids(kids(c, 'fields')[0], 'field').map(f => [val(f, 'name'), f[f.length - 1]]));
    const lcsc = Object.entries(fields).find(([k]) => /^(LCSC|LCSC Part|JLCPCB Part|Supplier Part)$/i.test(k))?.[1];
    const value = val(c, 'value') ?? '';
    const mpn = Object.entries(fields).find(([k]) => /^(MPN|Manufacturer Part|Manufacturer_Part_Number)$/i.test(k))?.[1];
    const lib = kids(c, 'libsource')[0];
    const name = mpn || value || val(lib, 'part') || ref;
    names.set(ref, name);
    parts.push({ designator: ref, name, footprint: val(c, 'footprint') ?? '', manufacturerId: mpn || undefined, supplierId: lcsc || undefined, otherProperty: { Value: value } });
  }
  const raw = [], unconnected = [];
  for (const n of kids(kids(root, 'nets')[0], 'net')) {
    const net = val(n, 'name');
    const nodes = kids(n, 'node').map(x => ({ ref: val(x, 'ref'), pin: val(x, 'pin'), fn: val(x, 'pinfunction') ?? '' })).filter(x => x.ref && x.pin);
    if (/^unconnected-/i.test(net ?? '') && nodes.length === 1) { unconnected.push({ ref: nodes[0].ref, pin: nodes[0].pin, name: nodes[0].fn }); continue; }
    if (net && nodes.length) raw.push({ net, nodes });
  }
  // KiCad names nets "/SDA" or "/sensors/SDA" (sheet path): drop the path so the rules see SDA, but only when no other net has the
  // same short name (two sheets each with a local SDA are two nets and must stay apart)
  const short = n => n.replace(/^.*\//, '') || n;
  const count = new Map();
  for (const r of raw) count.set(short(r.net), (count.get(short(r.net)) ?? 0) + 1);
  const nets = raw.map(r => ({ net: count.get(short(r.net)) === 1 ? short(r.net) : r.net, pins: r.nodes.map(x => `${x.ref}-${x.pin} ${names.get(x.ref) ?? x.ref}-${x.fn || x.pin} Passive`) }));
  return { netlist: { nets }, parts, unconnected, components: parts.length };
}

// ---------- board manifest (phase 2 hand-off: a file, no firmware is generated here) ----------
/** A plain description of the board for other tools: parts, rails, MCU pins and the buses found on net names. */
export function boardManifest(netlist, parts, { project, generated = new Date().toISOString() } = {}) {
  const bring = bringupPlan(netlist, parts);
  const mcus = parts.filter(p => /^(U|IC|MOD|M)\d/i.test(p.designator) && MCU_RE.test(`${p.name} ${p.manufacturerId ?? ''}`));
  const pins = [];
  for (const n of netlist.nets ?? []) for (const raw of n.pins ?? []) {
    const ref = partOf(raw);
    if (!mcus.some(m => m.designator === ref)) continue;
    if (GROUND.test(n.net) || isRail(n.net)) continue;
    pins.push({ mcu: ref, pin: pinOf(raw), function: pinNameOf(raw) || undefined, net: n.net });
  }
  pins.sort((a, b) => natural(a.mcu, b.mcu) || natural(a.pin, b.pin));
  const netNames = (netlist.nets ?? []).map(n => n.net);
  const pick = re => netNames.filter(n => re.test(n));
  const buses = {
    i2c: pick(/(^|_)(SDA|SCL)\d*$|I2C\d*_(SDA|SCL)/i),
    spi: pick(/(^|_)(MOSI|MISO|SCK|SCLK|CS\d*|NSS|SDI|SDO)\d*$/i),
    uart: pick(/(^|_)(U?TXD?|U?RXD?)\d*$|UART\d*_(TX|RX)/i),
    usb: pick(/(^|_)(USB_)?D[PM+-]$|USB_D[PN]|^D[+-]$/i),
    can: pick(/CAN[_-]?(H|L|TX|RX)/i),
    swd: pick(/SWDIO|SWCLK|SWO/i),
  };
  return {
    schema: 'easyeda-board-manifest/1',
    generated, ...(project ? { project } : {}),
    parts: parts.map(p => ({ ref: p.designator, name: p.name, lcsc: p.supplierId || undefined, footprint: p.footprint || undefined })).sort((a, b) => natural(a.ref, b.ref)),
    mcus: mcus.map(m => ({ ref: m.designator, name: m.name })),
    rails: bring.rails.map(r => ({ net: r.rail, volts: r.nominal_v, fedBy: r.fedBy })),
    programming: bring.programming,
    buses: Object.fromEntries(Object.entries(buses).filter(([, v]) => v.length)),
    mcuPins: pins,
    note: 'Read from net and pin names of the schematic; check pin functions against the MCU datasheet before writing firmware.',
  };
}

// ---------- test points ----------
const KEY_SIGNALS = [
  [/^(N?RST|NRESET|RESET|EN|CHIP_PU)$/i, 'reset / enable'],
  [/SWDIO|SWCLK/i, 'debug (SWD)'],
  [/(^|_)(U?TXD?|U?RXD?)\d*$|UART\d*_(TX|RX)/i, 'UART'],
  [/(^|_)(SDA|SCL)\d*$/i, 'I2C'],
  [/^BOOT\d?$|^IO0$|^GPIO0$/i, 'boot mode'],
  [/(^|_)(SW|LX)\d*$/i, 'switch node (scope only, short ground lead)'],
  [/(^|_)FB\d*$/i, 'regulator feedback'],
];
/** Nets that should have a test point and do not: every rail and ground, plus key signals. Placement is left to the user. */
export function testPointPlan(netlist, parts) {
  const ref = new Set(parts.filter(p => /^TP\d/i.test(p.designator) || /TEST[-_ ]?POINT|TESTPOINT/i.test(p.name ?? '') || TEST_POINT_LCSC.has(String(p.supplierId ?? '').toUpperCase())).map(p => p.designator));
  const hasTp = n => (n.pins ?? []).some(p => ref.has(partOf(p)));
  const out = [];
  for (const n of netlist.nets ?? []) {
    if (hasTp(n)) continue;
    if (GROUND.test(n.net)) { out.push({ net: n.net, why: 'ground reference for every probe', priority: 1 }); continue; }
    if (isRail(n.net)) { const v = railVoltage(n.net); out.push({ net: n.net, why: `power rail${typeof v === 'number' ? ` (${v} V)` : ''}: measure it at first power-on`, priority: 1 }); continue; }
    const k = KEY_SIGNALS.find(([re]) => re.test(n.net));
    if (k) out.push({ net: n.net, why: k[1], priority: 2 });
  }
  out.sort((a, b) => a.priority - b.priority || natural(a.net, b.net));
  return {
    missing: out, existing: [...ref].sort(natural),
    suggestion: 'A 1.0-1.5 mm round SMD pad (or a test-point part) on each net, on one side of the board, at least 2.54 mm apart, away from tall parts. Ground: at least one near each rail.',
  };
}

// ---------- requirements ----------
/**
 * spec (JSON): { rails?: [{net, volts?}], interfaces?: ["USB-C","SWD","UART","I2C","SPI","CAN","USB"], parts?: [{lcsc?|name?, count?}],
 *   board?: {max_w_mm?, max_h_mm?, layers?}, max_parts?, mcu? }  board facts: {w_mm, h_mm, layers} when a PCB was read.
 * Returns {ok, results:[{item, ok, detail}]}: every line of the spec is answered, "not checked" when the design gives no answer.
 */
export function checkRequirements(spec, netlist, parts, board) {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) throw new Error('the requirements file must be a JSON object (see the tool description for the keys)');
  const known = ['rails', 'interfaces', 'parts', 'board', 'max_parts', 'mcu', 'title', 'notes'];
  const unknown = Object.keys(spec).filter(k => !known.includes(k));
  const results = [];
  const add = (item, ok, detail) => results.push({ item, ok, detail });
  const netNames = new Set((netlist.nets ?? []).map(n => n.net));
  const man = boardManifest(netlist, parts, { generated: '' });
  for (const r of spec.rails ?? []) {
    const name = String(r.net ?? r);
    const found = netNames.has(name) ? name : [...netNames].find(n => n.toUpperCase() === name.toUpperCase());
    if (!found) { add(`rail ${name}`, false, 'no net of that name'); continue; }
    const v = railVoltage(found);
    if (r.volts !== undefined && typeof v === 'number' && Math.abs(v - r.volts) > 0.05) add(`rail ${name}`, false, `net name says ${v} V, the spec says ${r.volts} V`);
    else add(`rail ${name}`, true, r.volts !== undefined && typeof v !== 'number' ? `net ${found} found; its voltage cannot be read from the name` : `net ${found}`);
  }
  const iface = {
    'USB-C': () => parts.some(p => /USB[-_ ]?C|TYPE[-_ ]?C/i.test(`${p.name} ${p.footprint}`)),
    USB: () => !!man.buses.usb,
    SWD: () => !!man.buses.swd || man.programming.some(p => p.kind === 'SWD'),
    UART: () => !!man.buses.uart,
    I2C: () => !!man.buses.i2c,
    SPI: () => !!man.buses.spi,
    CAN: () => !!man.buses.can,
  };
  for (const i of spec.interfaces ?? []) {
    const k = Object.keys(iface).find(x => x.toUpperCase() === String(i).toUpperCase());
    if (!k) add(`interface ${i}`, null, `not checked: known interfaces are ${Object.keys(iface).join(', ')}`);
    else add(`interface ${k}`, iface[k](), iface[k]() ? 'found on the schematic (part or net names)' : 'not found on the schematic');
  }
  if (spec.mcu) { const m = man.mcus.find(x => String(x.name).toUpperCase().includes(String(spec.mcu).toUpperCase())); add(`MCU ${spec.mcu}`, !!m, m ? `${m.ref} ${m.name}` : `MCUs on the board: ${man.mcus.map(x => x.name).join(', ') || 'none found'}`); }
  for (const q of spec.parts ?? []) {
    const hits = parts.filter(p => (q.lcsc && String(p.supplierId ?? '').toUpperCase() === String(q.lcsc).toUpperCase()) || (q.name && `${p.name} ${p.manufacturerId ?? ''}`.toUpperCase().includes(String(q.name).toUpperCase())));
    const want = q.count ?? 1;
    add(`part ${q.lcsc ?? q.name}${want > 1 ? ` x${want}` : ''}`, hits.length >= want, hits.length ? `${hits.length} on the board (${hits.slice(0, 6).map(h => h.designator).join(', ')})` : 'not on the board');
  }
  if (spec.max_parts !== undefined) add(`at most ${spec.max_parts} parts`, parts.length <= spec.max_parts, `${parts.length} parts`);
  const b = spec.board ?? {};
  if (b.max_w_mm !== undefined || b.max_h_mm !== undefined) {
    if (!board?.w_mm) add('board size', null, 'not checked: no PCB outline was read');
    else {
      const [w, h] = [board.w_mm, board.h_mm].sort((x, y) => y - x), [mw, mh] = [b.max_w_mm ?? Infinity, b.max_h_mm ?? Infinity].sort((x, y) => y - x);
      add('board size', w <= mw + 1e-6 && h <= mh + 1e-6, `${board.w_mm} x ${board.h_mm} mm (limit ${b.max_w_mm ?? '-'} x ${b.max_h_mm ?? '-'} mm, either way round)`);
    }
  }
  if (b.layers !== undefined) add(`${b.layers} copper layers`, board?.layers === undefined ? null : board.layers === b.layers, board?.layers === undefined ? 'not checked: no PCB was read' : `${board.layers} layers`);
  return {
    ok: results.every(r => r.ok !== false), passed: results.filter(r => r.ok === true).length, failed: results.filter(r => r.ok === false).length, notChecked: results.filter(r => r.ok === null).length,
    results, ...(unknown.length ? { ignoredKeys: unknown } : {}),
    note: 'Checked from net, part and pin names; a pass here does not replace reading the schematic.',
  };
}

// ---------- BOM ----------
/** Parts grouped into BOM lines: same LCSC number (or same name + footprint when there is none). */
export function bomLines(parts) {
  const map = new Map();
  for (const p of parts) {
    if (!p.designator) continue;
    const value = p.otherProperty?.Value ?? '';
    const key = p.supplierId ? `L:${String(p.supplierId).toUpperCase()}` : `N:${p.name}|${p.footprint ?? ''}`;
    const line = map.get(key) ?? { lcsc: p.supplierId || '', name: p.name ?? '', value, footprint: p.footprint ?? '', refs: [] };
    line.refs.push(p.designator);
    map.set(key, line);
  }
  return [...map.values()].map(l => ({ ...l, refs: l.refs.sort(natural), qty: l.refs.length })).sort((a, b) => natural(a.refs[0], b.refs[0]));
}

/** Two BOM snapshots ({lines}) -> what was added, removed, changed (per designator: part number or name). */
export function bomCompare(before, after) {
  const index = lines => { const m = new Map(); for (const l of lines ?? []) for (const r of l.refs ?? []) m.set(r, l); return m; };
  const a = index(before?.lines), b = index(after?.lines);
  const added = [...b.keys()].filter(r => !a.has(r)).sort(natural).map(r => ({ ref: r, lcsc: b.get(r).lcsc, name: b.get(r).name }));
  const removed = [...a.keys()].filter(r => !b.has(r)).sort(natural).map(r => ({ ref: r, lcsc: a.get(r).lcsc, name: a.get(r).name }));
  const changed = [...b.keys()].filter(r => a.has(r) && (a.get(r).lcsc !== b.get(r).lcsc || a.get(r).name !== b.get(r).name || a.get(r).footprint !== b.get(r).footprint)).sort(natural)
    .map(r => ({ ref: r, from: { lcsc: a.get(r).lcsc, name: a.get(r).name, footprint: a.get(r).footprint }, to: { lcsc: b.get(r).lcsc, name: b.get(r).name, footprint: b.get(r).footprint } }));
  return { same: !added.length && !removed.length && !changed.length, added, removed, changed, before: before?.generated, after: after?.generated };
}

/** One self-contained HTML page: BOM table with a filter box and sortable columns, no network, every design string escaped. */
export function bomHtml(lines, { title = 'BOM', generated = '' } = {}) {
  const rows = lines.map(l => `<tr><td>${l.qty}</td><td>${esc(l.refs.join(', '))}</td><td>${esc(l.name)}</td><td>${esc(l.value)}</td><td>${esc(l.footprint)}</td><td>${l.lcsc ? `<a href="https://www.lcsc.com/product-detail/${encodeURIComponent(l.lcsc)}.html" rel="noreferrer">${esc(l.lcsc)}</a>` : '<b class="miss">none</b>'}</td></tr>`).join('\n');
  const missing = lines.filter(l => !l.lcsc).reduce((s, l) => s + l.qty, 0);
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>${esc(title)}</title><style>body{font:14px system-ui,sans-serif;margin:24px;color:#222}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccc;padding:4px 8px;text-align:left;vertical-align:top}th{background:#f3f3f3;cursor:pointer}tr:nth-child(even){background:#fafafa}.miss{color:#b00}input{padding:6px;width:320px;margin:8px 0}</style></head><body>
<h1>${esc(title)}</h1><p>${lines.length} lines, ${lines.reduce((s, l) => s + l.qty, 0)} parts${missing ? `, <b class="miss">${missing} without an LCSC number</b>` : ''}. ${esc(generated)}</p>
<input id="f" placeholder="Filter: designator, value, part number" aria-label="Filter"><table id="t"><thead><tr><th>Qty</th><th>Designators</th><th>Part</th><th>Value</th><th>Footprint</th><th>LCSC</th></tr></thead><tbody>
${rows}
</tbody></table><script>
const f=document.getElementById('f'),tb=document.querySelector('#t tbody');
f.oninput=()=>{const q=f.value.toLowerCase();for(const r of tb.rows)r.style.display=r.textContent.toLowerCase().includes(q)?'':'none'};
document.querySelectorAll('th').forEach((h,i)=>{let up=true;h.onclick=()=>{const rs=[...tb.rows];rs.sort((a,b)=>a.cells[i].textContent.localeCompare(b.cells[i].textContent,'en',{numeric:true})*(up?1:-1));up=!up;rs.forEach(r=>tb.appendChild(r))}});
</script></body></html>`;
}
