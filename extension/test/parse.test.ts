// Run: node --experimental-strip-types test/parse.test.ts
import assert from 'node:assert/strict';
import { deletableKind, pourLayerId, buildNets, flattenDrc, hmacSha256Hex, labelKind, lcscOf, matchLcsc, mergePages, normalizePairingCode, parseProtelNets, portRotation, retryDecision, setSheetSize, sha256, stubEnd, staggeredStubEnd, utf8 } from '../src/parse.ts';

const netlist = '[\r\nU1\r\nSOT-223\r\nAMS1117\r\n]\r\n(\r\nGND\r\nU1-1\r\nC1-2\r\n)\r\n(\r\nN$5\r\nR1-1\r\n)\r\n';
assert.deepEqual(parseProtelNets(netlist), [
	{ net: 'GND', pins: ['U1-1', 'C1-2'] },
	{ net: 'N$5', pins: ['R1-1'] },
]);
assert.deepEqual(parseProtelNets(''), []);

const leaf = { type: 'fatalError', rule: 'Unconnected pin', primitives: [{ designator: 'U8', primitiveId: 'p' }] };
const hidden = { type: 'warn', count: 1 };
Object.defineProperty(hidden, 'children', { value: [{ type: 'warn', rule: 'Single-pin net', primitives: [] }], enumerable: false });
assert.deepEqual(flattenDrc([{ type: 'fatalError', count: 1, list: [leaf] }, hidden]).map(e => (e as { rule: string }).rule), ['Unconnected pin', 'Single-pin net']);
assert.deepEqual(flattenDrc([{ type: 'warn', count: 0 }]), []);
// Real EasyEDA 3.2 PCB DRC shape (trimmed from a live run)
const live = [{ name: 'Netlist Error', count: 1, list: [{ name: 'Netlist Error', list: [{ visible: true, errorType: 'Netlist Error', ruleName: 'Import Changes', obj1: { typeName: 'Schematic Netlist' }, obj2: { typeName: 'PCB Netlist' }, explanation: { str: 'PCB and schematic netlist does not match.' } }] }] }];
assert.deepEqual(flattenDrc(live), [{ type: 'Netlist Error', rule: 'Import Changes', objects: ['Schematic Netlist', 'PCB Netlist'], explanation: 'PCB and schematic netlist does not match.' }]);
// Geometry netlist: R1-1 wired to C1-1 via an L-shaped wire; C1-2 ends a wire that T-joins the middle of a GND
// wire reaching a GND flag; a second GND flag joins U1-4 by name; R1-2 touches nothing; U9-1 sits under the
// MIDDLE of the L wire and must NOT connect (EasyEDA only connects pins at wire ends).
const g = buildNets(
	[
		{ ref: 'R1-1', x: 0, y: 0 },
		{ ref: 'R1-2', x: 0, y: 50 },
		{ ref: 'C1-1', x: 100, y: 100 },
		{ ref: 'C1-2', x: 150, y: 200 },
		{ ref: 'GND', x: 300, y: 200, flagNet: 'GND' },
		{ ref: 'GND', x: 900, y: 900, flagNet: 'GND' },
		{ ref: 'U1-4', x: 900, y: 900 },
		{ ref: 'U9-1', x: 50, y: 0 },
	],
	[{ line: [0, 0, 100, 0, 100, 0, 100, 100] }, { line: [100, 200, 300, 200], net: '' }, { line: [150, 200, 150, 260] }],
);
assert.deepEqual(g.unconnected, ['R1-2', 'U9-1']);
assert.deepEqual(g.nets.map(n => [n.net, n.pins.sort()]).sort(), [['GND', ['C1-2', 'U1-4']], ['N$1', ['C1-1', 'R1-1']]].sort());
// Review regressions: NC markers must not merge pins into one net or count them as floating; a short symbol joins
// its two sides; same-named nets merge across pages while N$ nets stay per page.
const nc = buildNets(
	[
		{ ref: 'U1-5', x: 0, y: 0 },
		{ ref: 'NC-1', x: 0, y: 0, noConnect: true },
		{ ref: 'U1-6', x: 50, y: 0 },
		{ ref: 'NC-1', x: 50, y: 0, noConnect: true },
		{ ref: 'R1-1', x: 200, y: 0 },
		{ ref: 'SH-1', x: 200, y: 0, link: 's' },
		{ ref: 'R2-1', x: 400, y: 0 },
		{ ref: 'SH-2', x: 400, y: 0, link: 's' },
	],
	[],
);
assert.deepEqual(nc.unconnected, []);
assert.deepEqual(nc.nets.map(n => n.pins.sort()), [['R1-1', 'R2-1']]);
assert.deepEqual(mergePages([
	{ page: 'P1', nets: [{ net: 'GND', pins: ['U1-1'] }, { net: 'N$1', pins: ['R1-1'] }], unconnected: ['X1-1'] },
	{ page: 'P2', nets: [{ net: 'GND', pins: ['U2-1'] }, { net: 'N$1', pins: ['R9-1'] }], unconnected: [] },
]), { nets: [{ net: 'GND', pins: ['U1-1', 'U2-1'] }, { net: 'P1/N$1', pins: ['R1-1'] }, { net: 'P2/N$1', pins: ['R9-1'] }], unconnected: ['X1-1'] });
// Live EasyEDA 3.2 shape: one wire object = independent 4-number segments. (100,0)->(500,500) is NOT a link.
const seg = buildNets(
	[{ ref: 'A-1', x: 0, y: 0 }, { ref: 'B-1', x: 100, y: 0 }, { ref: 'C-1', x: 500, y: 500 }, { ref: 'D-1', x: 600, y: 500 }],
	[{ line: [0, 0, 100, 0, 500, 500, 600, 500], net: '' }],
);
assert.deepEqual(seg.nets.map(n => n.pins.sort()).sort(), [['A-1', 'B-1'], ['C-1', 'D-1']]);
// stubEnd: live ESP32 pin layout (two columns, tall). End-of-column pins must still go sideways, not vertical.
const esp = [{ x: 1440, y: 410 }, { x: 1440, y: 590 }, { x: 1440, y: 580 }, { x: 1560, y: 600 }, { x: 1560, y: 410 }];
assert.deepEqual(stubEnd({ x: 1440, y: 590 }, esp, 20), [1420, 590]);
assert.deepEqual(stubEnd({ x: 1440, y: 580 }, esp, 20), [1420, 580]);
assert.deepEqual(stubEnd({ x: 1560, y: 600 }, esp, 20), [1580, 600]);
// header: one column of pins -> left
const hdr = [{ x: 1730, y: 485 }, { x: 1730, y: 495 }, { x: 1730, y: 505 }, { x: 1730, y: 515 }];
assert.deepEqual(stubEnd({ x: 1730, y: 515 }, hdr, 20), [1710, 515]);
// two-pin resistor -> outward on each end
const r = [{ x: 360, y: 585 }, { x: 400, y: 585 }];
assert.deepEqual(stubEnd(r[0], r, 20), [340, 585]);
assert.deepEqual(stubEnd(r[1], r, 20), [420, 585]);
// label kinds for this board's nets
for (const n of ['GND', 'AGND', 'VSS']) assert.equal(labelKind(n), 'ground', n);
for (const n of ['VBUS_5V', 'BATT+', 'BATT-', '3V3', 'VCC', '+5V', 'VDD_IO']) assert.equal(labelKind(n), 'power', n);
for (const n of ['CC1', 'SDA', 'EN', 'IO0', 'LED_CHG', 'GNDA_SENSE_X'.slice(0, 0) || 'TXD0']) assert.equal(labelKind(n), 'port', n);
assert.equal(portRotation({ x: 10, y: 0 }, { x: -10, y: 0 }), 180);
assert.equal(portRotation({ x: 0, y: 0 }, { x: 20, y: 0 }), 0);
// setSheetSize: rewrites only the sheet frame's 3 attributes, with tickets above every existing one
const page = [
	'{"type":"DOCHEAD","ticket":1}||{"docType":"SCH_PAGE"}|',
	'{"type":"COMPONENT","ticket":31,"id":"sh"}||{"x":0,"y":0}|',
	'{"type":"ATTR","ticket":40,"id":"a1"}||{"key":"Page Size","value":"A4","parentId":"sh"}|',
	'{"type":"ATTR","ticket":41,"id":"a2"}||{"key":"Width","value":"1170","parentId":"sh"}|',
	'{"type":"ATTR","ticket":42,"id":"a3"}||{"key":"Height","value":"825","parentId":"sh"}|',
	'{"type":"ATTR","ticket":90,"id":"a4"}||{"key":"Company","value":"X","parentId":"sh"}|',
].join(String.fromCharCode(10));
const r3 = setSheetSize(page, 'A3');
assert.deepEqual(r3.changed, ['Page Size: A4 -> A3', 'Width: 1170 -> 1654', 'Height: 825 -> 1169']);
assert.ok(r3.source.includes('{"type":"ATTR","ticket":91,"id":"a1"}||{"key":"Page Size","value":"A3","parentId":"sh"}|'), 'ticket above max');
assert.ok(r3.source.includes('"key":"Company","value":"X"'), 'other attributes untouched');
assert.throws(() => setSheetSize(page, 'B5'), /unknown sheet size/);
assert.equal(lcscOf({ supplierId: 'c123' }), 'C123');
assert.equal(lcscOf({ otherProperty: { 'Supplier Part': 'C456', Name: 'x' } }), 'C456');
assert.equal(lcscOf({ otherProperty: { Name: 'x' } }), undefined);
const m = matchLcsc([{ supplierId: 'C2' }, { otherProperty: { s: 'C1' } }, { supplierId: 'C9' }], ['C1', 'C2']);
assert.equal([...m.keys()].sort().join(), 'C1,C2');
assert.equal(matchLcsc([{ name: 'no number' }], ['C1']).size, 0, 'no positional guessing');
for (const n of ['VBAT_SENSE', 'VBUS_ADC', 'VCC_EN', 'VBUS_DET'])
	assert.equal(labelKind(n), 'port', `${n} is a signal`);
for (const n of ['VBUS', 'VBUS_USB', 'VCC_3V3', '5V', 'BATT+'])
	assert.equal(labelKind(n), 'power', `${n} is a rail`);
console.log('parse ok');

// pairing crypto must match node:crypto exactly
const { createHash, createHmac } = await import('node:crypto');
const hex = (u: Uint8Array) => [...u].map(x => x.toString(16).padStart(2, '0')).join('');
for (const msg of ['', 'abc', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'x'.repeat(1000), 'ext|0123456789abcdef', 'Ω ünïcode ✓'])
	assert.equal(hex(sha256(new TextEncoder().encode(msg))), createHash('sha256').update(msg).digest('hex'), `sha256 ${msg.length}`);
for (const [key, msg] of [['K7QM2XPA9DRTW3HZ', 'ext|deadbeef'], ['', ''], ['k'.repeat(100), 'long key'], ['key', 'm'.repeat(300)]])
	assert.equal(hmacSha256Hex(key, msg), createHmac('sha256', key).update(msg).digest('hex'), `hmac key ${key.length}`);
assert.equal(normalizePairingCode(' k7qm-2xpa 9drt-w3hz '), 'K7QM2XPA9DRTW3HZ');
// manual UTF-8 path (EasyEDA may lack TextEncoder) must give the same bytes and HMACs
const TE = globalThis.TextEncoder;
const samples = ['', 'abc', 'Ω ünïcode ✓', '😀 astral', 'ext|0123456789abcdef'];
const withTE = samples.map(s => hex(utf8(s)));
const hmacTE = hmacSha256Hex('K7QM2XPA9DRTW3HZ', 'srv|😀');
// @ts-ignore
delete globalThis.TextEncoder;
try {
	assert.deepEqual(samples.map(s => hex(utf8(s))), withTE, 'manual utf8 matches TextEncoder');
	assert.equal(hmacSha256Hex('K7QM2XPA9DRTW3HZ', 'srv|😀'), hmacTE, 'hmac without TextEncoder');
}
finally {
	globalThis.TextEncoder = TE;
}
console.log('pairing crypto ok');

// reconnect decision
const T = 1_000_000;
assert.equal(retryDecision({ verified: true, lastSeen: T - 10000, prompting: false, helloAt: 0 }, T), 'wait', 'healthy link');
assert.equal(retryDecision({ verified: true, lastSeen: T - 60000, prompting: false, helloAt: 0 }, T), 'reconnect', 'paired but silent: server restarted');
assert.equal(retryDecision({ verified: true, lastSeen: T - 30000, prompting: false, helloAt: 0 }, T), 'wait', 'one heartbeat late is not dead');
assert.equal(retryDecision({ verified: true, lastSeen: T - 33000, prompting: false, helloAt: 0 }, T), 'reconnect', 'two heartbeats missed');
assert.equal(retryDecision({ verified: false, lastSeen: 0, prompting: false, helloAt: 0 }, T), 'reconnect', 'never connected');
assert.equal(retryDecision({ verified: false, lastSeen: T, prompting: true, helloAt: 0 }, T), 'wait', 'pairing dialog open');
assert.equal(retryDecision({ verified: false, lastSeen: T, prompting: false, helloAt: T - 3000 }, T), 'wait', 'waiting for welcome');
assert.equal(retryDecision({ verified: false, lastSeen: T, prompting: false, helloAt: T - 20000 }, T), 'reconnect', 'welcome never came');
console.log('reconnect decision ok');

// copper-area layers: EPCB_LayerId TOP 1, BOTTOM 2, INNER_1 15, INNER_2 16; an unknown name must never fall back to top
for (const [name, id] of [['top', 1], ['bottom', 2], ['inner1', 15], ['inner2', 16]] as const)
	assert.equal(pourLayerId(name), id, name);
assert.throws(() => pourLayerId('inner3'), /unknown copper layer/);
assert.throws(() => pourLayerId(undefined), /unknown copper layer/);
console.log('pour layers ok');

// delete by id: look the kind up, never guess (a line delete can report success for a via id)
const sets = { line: new Set(['a']), via: new Set(['b']), pad: new Set(['c']), pour: new Set(['d']), polyline: new Set(['e']) };
for (const [id, kind] of [['a', 'line'], ['b', 'via'], ['c', 'pad'], ['d', 'pour'], ['e', 'polyline']] as const)
	assert.equal(deletableKind(id, sets), kind, id);
assert.equal(deletableKind('zz', sets), undefined);
console.log('delete kinds ok');
// staggeredStubEnd (G22): the USB-C column, VBUS label already at 30 units; the GND pin 10 below would stack on it, so it goes out 70
{
  const col = [{ x: 0, y: 0 }, { x: 0, y: 10 }, { x: 0, y: 20 }];
  assert.deepEqual(staggeredStubEnd(col[1], col, new Set(['-30,0']), 30), [-70, 10]);
  assert.deepEqual(staggeredStubEnd(col[1], col, new Set(), 30), [-30, 10], 'nothing near: the normal stub');
  assert.deepEqual(staggeredStubEnd(col[2], col, new Set(['-30,10', '-70,10']), 30), [-110, 20], 'two neighbours: a further step');
  assert.deepEqual(staggeredStubEnd(col[1], col, new Set(['-30,10']), 30), [-30, 10], 'an exact clash is left for the caller to refuse');
}
console.log('stub stagger ok');

