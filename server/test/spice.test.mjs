import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDeck, circuitFromNets, measure, ngspiceCommand, plotHtml, readWrdata, runNgspice, spiceValue } from '../src/spice.js';

// values: units, R/k/M notation, mega vs milli
for (const [i, o] of [['10kΩ', '10k'], ['4k7', '4.7k'], ['100nF', '100n'], ['2.2uH', '2.2u'], ['1M', '1meg'], ['1MΩ', '1meg'], ['10mH', '10m'], ['4.7µF', '4.7u'], ['0R', '0'], ['2R2', '2.2'], ['330', '330'], ['1.5e-6', '1.5e-6']]) assert.equal(spiceValue(i), o, i);
for (const bad of ['', 'abc', '10k; .control', 'NC']) assert.equal(spiceValue(bad), undefined, bad);

const rc = { parts: [{ ref: 'VIN', type: 'V', nodes: ['IN', 'GND'], value: 'PULSE(0 5 0 1u 1u 10m 20m)' }, { ref: 'R1', type: 'R', nodes: ['IN', 'OUT'], value: '1k' }, { ref: 'C1', type: 'C', nodes: ['OUT', '0'], value: '1uF' }] };
const d = buildDeck(rc, { type: 'tran', stop_s: 5e-3 }, ['OUT'], 'C:/x/out.dat', 'RC');
assert.match(d.deck, /^R1 in out 1k$/m); assert.match(d.deck, /^C1 out 0 1u$/m); assert.match(d.deck, /^VIN in 0 PULSE\(0 5 0 1u 1u 10m 20m\)$/m);
assert.match(d.deck, /^tran 0\.000005 0\.005$/m); assert.match(d.deck, /^wrdata "C:\/x\/out\.dat" v\(out\)$/m);
assert.equal((d.deck.match(/^\.control$/gm) ?? []).length, 1, 'exactly one control block, ours');

// nothing from the caller can reach the control language
const inject = [
  [{ ref: 'R1', type: 'R', nodes: ['A', '0'], value: '1k\n.control\nshell calc\n.endc' }],
  [{ ref: 'V1', type: 'V', nodes: ['A', '0'], value: 'DC 5\nshell calc' }],
  [{ ref: 'V1', type: 'V', nodes: ['A', '0'], value: 'DC 5 ; shell calc' }],
  [{ ref: 'V1', type: 'V', nodes: ['A B', '0'], value: 'DC 5' }],
  [{ ref: 'V1\n.control', type: 'V', nodes: ['A', '0'], value: 'DC 5' }],
  [{ ref: 'V1', type: 'V', nodes: ['A', '0'], value: 'PULSE(0 5 0 1u 1u 1m 2m) shell' }],
];
for (const parts of inject) assert.throws(() => buildDeck({ parts: [...parts, { ref: 'R9', type: 'R', nodes: ['A', '0'], value: '1k' }, { ref: 'VS', type: 'I', nodes: ['A', '0'], value: 'DC 1m' }] }, { type: 'op' }, ['A'], 'C:/x/o.dat'), /cannot be used|not one of|not a number/, JSON.stringify(parts));
assert.throws(() => buildDeck({ parts: [{ ref: 'R1', type: 'R', nodes: ['A', '0'], value: '1k' }] }, { type: 'op' }, ['A'], 'x'), /no source/);
assert.throws(() => buildDeck(rc, { type: 'ac', fstart_hz: 10, fstop_hz: 1e6 }, ['OUT'], 'x'), /AC part/);
assert.throws(() => buildDeck(rc, { type: 'tran', stop_s: 100 }, ['OUT'], 'x'), /stop_s/);
assert.throws(() => buildDeck(rc, { type: 'op' }, ['NOPE'], 'x'), /not a node/);
assert.throws(() => buildDeck(rc, { type: 'op' }, ['GND'], 'x'), /reference/);
assert.throws(() => buildDeck({ parts: [...rc.parts, { ref: 'U1', type: 'X', nodes: ['A', 'B'], value: '' }] }, { type: 'op' }, ['OUT'], 'x'), /ICs need a model/);
assert.throws(() => buildDeck({ parts: [...rc.parts, { ref: 'R1', type: 'R', nodes: ['A', '0'], value: '1' }] }, { type: 'op' }, ['OUT'], 'x'), /twice/);
assert.match(buildDeck({ parts: [...rc.parts, { ref: 'D1', type: 'D', nodes: ['OUT', '0'], model: 'DLED' }] }, { type: 'op' }, ['OUT'], 'x').deck, /^\.model DLED D/m);
assert.match(buildDeck({ parts: [{ ref: 'VIN', type: 'V', nodes: ['+5V', '0'], value: 'DC 5' }, { ref: 'R1', type: 'R', nodes: ['+5V', '0'], value: '0R' }] }, { type: 'op' }, ['+5V'], 'x').deck, /^R1 p5v 0 1m$/m, '0 ohm becomes 1 milliohm; + in names mapped');

// wrdata reading and measurements on known curves
const tranText = `time v(out)\n${Array.from({ length: 401 }, (_, i) => { const t = 5e-3 * i / 400; return `${t} ${5 * (1 - Math.exp(-t / 1e-3))}`; }).join('\n')}`;
const m = measure('tran', readWrdata(tranText, ['v(out)']), ['OUT']).OUT;
assert.ok(Math.abs(m.final - 4.966) < 0.01, JSON.stringify(m));
assert.ok(Math.abs(m.rise_10_90_s - 2.197e-3) < 1e-4, `RC rise 10-90 = 2.2 tau: ${m.rise_10_90_s}`);
assert.equal(m.min, 0);
const lowpass = f => -10 * Math.log10(1 + (f / 1000) ** 2);
const freqs = Array.from({ length: 201 }, (_, i) => 10 * (1e6 / 10) ** (i / 200));
const acText = `frequency vdb(out)\n${freqs.map(f => `${f} ${lowpass(f)}`).join('\n')}`;
const a = measure('ac', readWrdata(acText, ['vdb(out)']), ['OUT']).OUT;
assert.ok(Math.abs(a.f3db_hz - 1000) / 1000 < 0.03, `-3 dB at 1 kHz: ${a.f3db_hz}`);
// complex frequency scale written as two columns (real, imaginary): the probe is the third column, not the second
const acComplex = readWrdata(`frequency vdb(out)\n${freqs.map(f => `${f} 0 ${lowpass(f)}`).join('\n')}`, ['vdb(out)']);
assert.deepEqual([acComplex.x, acComplex.cols], [0, [2]]);
assert.ok(Math.abs(measure('ac', acComplex, ['OUT']).OUT.f3db_hz - 1000) / 1000 < 0.03);
// operating point with no scale column; two probes, read by name whatever their order
const op = readWrdata('v(b) v(a)\n2.5 3.3', ['v(a)', 'v(b)']);
assert.deepEqual([op.x, op.cols, op.by], [null, [1, 0], 'name']);
assert.deepEqual(measure('op', op, ['A', 'B']), { A: { volts: 3.3 }, B: { volts: 2.5 } });
assert.throws(() => measure('tran', op, ['A', 'B']), /needs a scale column/);
// names written differently (db(v(out))): matched by position only when the count fits, and said so
const pos = readWrdata('frequency db(v(out))\n10 -0.1\n100 -1', ['vdb(out)']);
assert.deepEqual([pos.cols, pos.by], [[1], 'position']);
assert.throws(() => readWrdata('frequency x y\n10 1 2', ['vdb(out)']), /does not name vdb\(out\)/);
assert.throws(() => readWrdata('time v(out)\n1 2 3 4', ['v(out)']), /unexpected ngspice data layout: columns named time v\(out\) but 4 numbers/);
assert.throws(() => readWrdata('1 2\n3 4', ['v(out)']), /no column names/);
assert.throws(() => readWrdata('', ['v(out)']), /no data/);
// EasyEDA's unnamed nets (N$3) and names with / ( ) are accepted and mapped; case clashes get separate ids
const odd = buildDeck({ parts: [{ ref: 'VIN', type: 'V', nodes: ['N$3', '0'], value: 'DC 5' }, { ref: 'R1', type: 'R', nodes: ['N$3', '/P1/VBUS(USB)'], value: '1k' }, { ref: 'R2', type: 'R', nodes: ['/P1/VBUS(USB)', 'vin'], value: '1k' }, { ref: 'R3', type: 'R', nodes: ['vin', 'VIN'], value: '1k' }, { ref: 'R4', type: 'R', nodes: ['VIN', '0'], value: '1k' }] }, { type: 'op' }, ['N$3', '/P1/VBUS(USB)'], 'x');
assert.equal(odd.nodes.get('N$3'), 'n1'); assert.equal(odd.nodes.get('/P1/VBUS(USB)'), 'n2');
assert.notEqual(odd.nodes.get('vin'), odd.nodes.get('VIN'), 'SPICE ignores case: vin and VIN must not merge');
assert.deepEqual(odd.vectors, ['v(n1)', 'v(n2)']);
assert.ok(!/\$|\(USB/.test(odd.deck.split('.control')[0].split('\n').slice(1).join('\n')), 'no raw names in element lines');
assert.throws(() => buildDeck({ parts: [{ ref: 'V1', type: 'V', nodes: ['A B', '0'], value: 'DC 1' }] }, { type: 'op' }, ['A B'], 'x'), /no spaces/);

// runner with the fake ngspice; a missing program gives the install hint
const dir = mkdtempSync(join(tmpdir(), 'spice-'));
const env = { NGSPICE_PATH: fileURLToPath(new URL('./fake-ngspice.mjs', import.meta.url)) };
assert.equal(ngspiceCommand(env)[0], process.execPath);
const deckFile = join(dir, 'rc.cir'), dataFile = join(dir, 'rc.dat');
writeFileSync(deckFile, buildDeck(rc, { type: 'tran', stop_s: 5e-3 }, ['OUT'], dataFile).deck);
const out = await runNgspice(deckFile, dataFile, 20000, env);
assert.ok(Math.abs(measure('tran', readWrdata(out.data, ['v(out)']), ['OUT']).OUT.final - 4.966) < 0.01);
// a missing NGSPICE_PATH file does not fall back to another ngspice; ~/tools/ngspice is found when present
const fakeHome = mkdtempSync(join(tmpdir(), 'home-'));
assert.equal(ngspiceCommand({}, fakeHome)[0], 'ngspice', 'nothing installed: the PATH');
mkdirSync(join(fakeHome, 'tools', 'ngspice', 'Spice64', 'bin'), { recursive: true });
writeFileSync(join(fakeHome, 'tools', 'ngspice', 'Spice64', 'bin', 'ngspice_con.exe'), '');
assert.equal(ngspiceCommand({}, fakeHome)[0], join(fakeHome, 'tools', 'ngspice', 'Spice64', 'bin', 'ngspice_con.exe'));
writeFileSync(deckFile, '* FAILME\n' + buildDeck(rc, { type: 'op' }, ['OUT'], dataFile).deck);
await assert.rejects(runNgspice(deckFile, dataFile, 20000, env), /no results: .*singular/);
await assert.rejects(runNgspice(deckFile, dataFile, 20000, { NGSPICE_PATH: join(dir, 'no-such-ngspice.exe') }), /not installed/);

// circuit from schematic nets: passives inside the nets are taken, ICs and parts reaching outside are named
const netlist = { nets: [{ net: 'VIN', pins: ['R1-1', 'U1-3'] }, { net: 'OUT', pins: ['R1-2', 'C1-1', 'R2-1', 'D1-2'] }, { net: 'GND', pins: ['C1-2', 'D1-1', 'U1-2'] }, { net: 'X', pins: ['R2-2'] }] };
const parts = [{ designator: 'R1', name: '10kΩ' }, { designator: 'C1', name: 'CL10', otherProperty: { Value: '100nF' } }, { designator: 'R2', name: '1k' }, { designator: 'D1', name: 'LED red' }, { designator: 'U1', name: 'AP2112K' }];
const c = circuitFromNets(netlist, parts, ['VIN', 'OUT']);
assert.deepEqual(c.parts.map(p => `${p.ref}:${p.type}:${p.nodes.join('>')}:${p.value ?? p.model}`).sort(), ['C1:C:OUT>GND:100n', 'D1:D:OUT>GND:DLED', 'R1:R:VIN>OUT:10k']);
assert.deepEqual(c.leftOut.map(l => l.ref).sort(), ['R2', 'U1']);
assert.match(c.assumed.join(), /D1: pin 1 taken as the cathode/);
const named = circuitFromNets({ nets: [{ net: 'OUT', pins: ['D2-1 LED-A Passive', 'R1-1'] }, { net: 'K', pins: ['D2-2 LED-K Passive', 'R1-2'] }] }, [{ designator: 'D2', name: 'LED' }, { designator: 'R1', name: '1k' }], ['OUT', 'K']);
assert.deepEqual(named.parts.find(p => p.ref === 'D2').nodes, ['OUT', 'K'], 'named pins: anode first, even when the anode is pin 1');
assert.equal(named.assumed.length, 0);

// plot page: escaped, no scripts
const html = plotHtml('<b>x</b>', 'tran', readWrdata(tranText, ['v(out)']), ['<img>']);
assert.ok(!html.includes('<img>') && !html.includes('<b>x') && !/<script/i.test(html));
console.log('spice ok');
