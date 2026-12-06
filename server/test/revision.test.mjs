import assert from 'node:assert/strict';
import { diffNetlists, netlistSnapshot, powerTree } from '../src/revision.js';

// ---- netlist diff
const partsA = [
  { designator: 'R1', name: '10kΩ', supplierId: 'C25804', footprint: 'R0603' },
  { designator: 'R2', name: '4.7kΩ', supplierId: 'C23162', footprint: 'R0603' },
  { designator: 'C1', name: 'CL10', otherProperty: { Value: '100nF' }, supplierId: 'C14663', footprint: 'C0603' },
  { designator: 'U1', name: 'ESP32-C3', supplierId: 'C2838500', footprint: 'QFN-32' },
];
const netsA = [
  { net: '3V3', pins: ['U1-1 ESP32-VDD Passive', 'C1-1 C-1 Passive', 'R1-1 R-1 Passive', 'R2-1 R-1 Passive'] },
  { net: 'GND', pins: ['U1-2 ESP32-GND Passive', 'C1-2 C-2 Passive'] },
  { net: 'SDA', pins: ['U1-5 ESP32-IO5 Passive', 'R1-2 R-2 Passive'] },
  { net: 'SCL', pins: ['U1-6 ESP32-IO6 Passive', 'R2-2 R-2 Passive'] },
  { net: 'N$4', pins: ['U1-7 ESP32-IO7 Passive', 'U1-8 ESP32-IO8 Passive'] },
];
const A = netlistSnapshot({ nets: netsA }, partsA);
assert.equal(diffNetlists(A, A).same, true, 'a design against itself: same');
assert.deepEqual(A.nets['3V3'], ['C1-1', 'R1-1', 'R2-1', 'U1-1'], 'pin labels stripped, sorted');

// revision B: R2 value changed, C2 added, SDA renamed I2C_SDA, SCL moved from IO6 to IO9, N$4 renumbered N$11 (same pins)
const partsB = [...partsA.map(p => (p.designator === 'R2' ? { ...p, name: '2.2kΩ', supplierId: 'C4190' } : p)), { designator: 'C2', name: '10uF', supplierId: 'C19702', footprint: 'C0603' }];
const netsB = [
  { net: '3V3', pins: ['U1-1', 'C1-1', 'R1-1', 'R2-1', 'C2-1'] },
  { net: 'GND', pins: ['U1-2', 'C1-2', 'C2-2'] },
  { net: 'I2C_SDA', pins: ['U1-5', 'R1-2'] },
  { net: 'SCL', pins: ['U1-9', 'R2-2'] },
  { net: 'N$11', pins: ['U1-7', 'U1-8'] },
];
const dff = diffNetlists(A, netlistSnapshot({ nets: netsB }, partsB));
assert.equal(dff.same, false);
assert.deepEqual(dff.partsAdded, ['C2']); assert.deepEqual(dff.partsRemoved, []);
assert.deepEqual(dff.partsChanged, [{ ref: 'R2', changes: [{ field: 'value', from: '4.7kΩ', to: '2.2kΩ' }, { field: 'lcsc', from: 'C23162', to: 'C4190' }] }]);
assert.deepEqual(dff.netsRenamed, [{ from: 'SDA', to: 'I2C_SDA' }], 'renumbered unnamed nets are not renames');
assert.deepEqual(dff.netsAdded, []); assert.deepEqual(dff.netsRemoved, []);
assert.deepEqual(dff.pinsMoved, [], 'a rename is not a pin move; U1-9 is newly connected, U1-6 lost its net');
assert.deepEqual(dff.pinsConnected, ['U1-9']); assert.deepEqual(dff.pinsDisconnected, ['U1-6']);

// a real move: IO5 swapped from SDA to SCL
const netsC = netsA.map(n => (n.net === 'SDA' ? { ...n, pins: ['R1-2'] } : n.net === 'SCL' ? { ...n, pins: [...n.pins, 'U1-5'] } : n));
const moved = diffNetlists(A, netlistSnapshot({ nets: netsC }, partsA));
assert.deepEqual(moved.pinsMoved, [{ pin: 'U1-5', from: 'SDA', to: 'SCL' }]);
// unnamed net split: one pin leaves the group and joins a different unnamed group
const netsD = [...netsA.filter(n => n.net !== 'N$4'), { net: 'N$4', pins: ['U1-7'] }, { net: 'N$9', pins: ['U1-8', 'R9-1'] }];
const split = diffNetlists(A, netlistSnapshot({ nets: netsD }, partsA));
assert.equal(split.pinsMoved.length, 1); assert.equal(split.pinsMoved[0].pin, 'U1-8'); assert.match(split.pinsMoved[0].to, /unnamed: R9-1 U1-8/);
// removed part and removed named net
const removed = diffNetlists(A, netlistSnapshot({ nets: netsA.filter(n => n.net !== 'SCL') }, partsA.filter(p => p.designator !== 'R2')));
assert.deepEqual(removed.partsRemoved, ['R2']); assert.deepEqual(removed.netsRemoved, ['SCL']);

// ---- power tree: USB VBUS -> AMS1117 -> 3V3 -> AP2112 -> 1V8
const pt = [
  { designator: 'J1', name: 'USB-C', footprint: 'USB-C-SMD' },
  { designator: 'U1', name: 'AMS1117-3.3', footprint: 'SOT-223-3' },
  { designator: 'U2', name: 'AP2112K-1.8', footprint: 'SOT-25-5' },
  { designator: 'U3', name: 'ESP32-C3', footprint: 'QFN-32' },
];
const ptNets = [
  { net: 'VBUS', pins: ['J1-1 USB-VBUS Passive', 'U1-3 AMS1117-VIN Passive'] },
  { net: '3V3', pins: ['U1-2 AMS1117-VOUT Passive', 'U2-1 AP2112-VIN Passive', 'U3-1 ESP32-VDD Passive'] },
  { net: '1V8', pins: ['U2-5 AP2112-VOUT Passive'] },
  { net: 'GND', pins: ['J1-2 USB-GND Passive', 'U1-1 AMS1117-GND Passive', 'U2-2 AP2112-GND Passive', 'U3-2 ESP32-GND Passive'] },
];
const s0 = powerTree({ nets: ptNets }, pt);
assert.deepEqual(s0.roots, ['VBUS']);
assert.deepEqual(s0.regulators.map(r => `${r.ref}:${r.kind}:${r.from}>${r.to}`), ['U1:ldo:VBUS>3V3', 'U2:ldo:3V3>1V8']);
assert.match(s0.note, /no loads given/); assert.equal(s0.findings.length, 0);
assert.match(s0.tree, /^VBUS \(5 V\)\n  -> U1 AMS1117-3\.3 \[ldo\]\n    3V3 \(3\.3 V\)\n      -> U2 AP2112K-1\.8 \[ldo\]\n        1V8 \(1\.8 V\)$/);

const s1 = powerTree({ nets: ptNets }, pt, { loads: { '3V3': 300, '1V8': 100 } });
const u1 = s1.regulators.find(r => r.ref === 'U1');
assert.equal(u1.out_ma, 400, '3V3 load plus what U2 draws'); assert.equal(u1.dissipation_w, 0.68); assert.equal(u1.junction_c_rough, 86);
assert.equal(s1.rails.find(r => r.net === 'VBUS').total_ma, 400);
assert.equal(s1.findings.length, 0, JSON.stringify(s1.findings));

const s2 = powerTree({ nets: ptNets }, pt, { loads: { '3V3': 800, '1V8': 100 } });
const msgs = s2.findings.map(f => `${f.severity}:${f.where}`);
assert.ok(msgs.includes('warning:U1'), 'over 80 % of 1 A'); assert.ok(msgs.includes('error:U1'), '1.53 W in SOT-223 is too hot');
assert.ok(msgs.includes('warning:VBUS'), 'more than 500 mA from USB');
assert.throws(() => powerTree({ nets: ptNets }, pt, { loads: { '5V0': 1 } }), /not in the design: 5V0/);

// a switcher: input current from efficiency; an LDO with too little headroom is an error
const sw = powerTree({ nets: [
  { net: '12V', pins: ['J1-1 DC-1 Passive', 'U5-1 TPS54331-VIN Passive'] },
  { net: '5V', pins: ['U5-8 TPS54331-VOUT Passive', 'U6-3 AMS1117-VIN Passive'] },
  { net: '4V5', pins: ['U6-2 AMS1117-VOUT Passive'] },
  { net: 'GND', pins: ['U5-7 TPS54331-GND Passive', 'U6-1 AMS1117-GND Passive'] },
] }, [{ designator: 'J1', name: 'DC jack' }, { designator: 'U5', name: 'TPS54331' }, { designator: 'U6', name: 'AMS1117-ADJ', footprint: 'SOT-223' }], { loads: { '5V': 1000 } });
const u5 = sw.regulators.find(r => r.ref === 'U5');
assert.equal(u5.kind, 'switcher'); assert.equal(u5.out_ma, 1000); assert.equal(u5.in_ma, 490.2, '5 V x 1 A / (0.85 x 12 V)');
assert.ok(sw.findings.some(f => f.where === 'U6' && /dropout/.test(f.message)), '5 V to 4.5 V through an AMS1117 is below its dropout');

// pins not named IN/OUT: the higher rail is the input; three rails: unresolved, named
const un = powerTree({ nets: [
  { net: '5V', pins: ['U7-1', 'J1-1'] }, { net: '3V3', pins: ['U7-2'] }, { net: 'GND', pins: ['U7-3'] },
] }, [{ designator: 'U7', name: 'XC6206P332MR' }, { designator: 'J1', name: 'conn' }]);
assert.deepEqual(un.regulators.map(r => `${r.from}>${r.to}`), ['5V>3V3']);
console.log('revision ok');
