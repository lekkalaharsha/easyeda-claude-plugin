import assert from 'node:assert/strict';
import { reviewDesign } from '../src/engine.js';
import { readEnet, unconnectedFindings } from '../src/enet.js';
const pin = (number, name, net = '') => ({ name, number, net, pinClass: '', pinDifferentialPairClass: '', props: { 'Pin Number': number } });
const comp = (Designator, DeviceName, pins, extra = {}) => ({ props: { 'Unique ID': Designator, Designator, DeviceName, 'Supplier Part': 'C1', FootprintName: 'FP', Value: DeviceName, ...extra }, pinInfoMap: Object.fromEntries(pins.map(p => [p.number, p])) });
const file = JSON.stringify({
  version: '2.0.0', components: {
    a: comp('U1', 'AP2112K', [pin('1', 'VIN', '5V'), pin('2', 'GND', 'GND'), pin('3', 'EN', ''), pin('5', 'VOUT', '3V3')]),
    b: comp('C1', '100nF', [pin('1', '1', '3V3'), pin('2', '2', 'GND')]),
    c: comp('R1', '10k', [pin('1', '1', 'SDA'), pin('2', '2', 'SDA')]),   // shorted
    d: comp('U2', 'MCU', [pin('1', 'VDD', ''), pin('2', 'PA1', 'SDA'), pin('3', 'PA2', ''), pin('4', 'VSS', 'GND')]),
    e: { props: { Designator: '' }, pinInfoMap: {} },
  },
});
const data = readEnet(file);
assert.equal(data.components, 4, 'the part without a designator is ignored');
assert.equal(data.unconnected.length, 3);
assert.deepEqual(data.netlist.nets.map(n => n.net).sort(), ['3V3', '5V', 'GND', 'SDA']);
assert.ok(data.netlist.nets.find(n => n.net === 'GND').pins.includes('U1-2 AP2112K-GND Passive'), 'same pin text as the live netlist');
const review = reviewDesign(data.netlist, data.parts);
assert.ok(review.findings.some(f => f.rule === 'shorted-part' && f.where === 'R1'));
assert.ok(review.findings.some(f => f.rule === 'enable-floating') === false, 'an unconnected enable pin is not on a net, so only the file rule sees it');
const extra = unconnectedFindings(data.unconnected);
assert.deepEqual(extra.filter(f => f.rule === 'unconnected-power-pin').map(f => f.where), ['U2-1']);
assert.deepEqual(extra.filter(f => f.rule === 'enable-floating').map(f => f.where), ['U1-3']);
assert.equal(extra.find(f => f.rule === 'unconnected-pins' && f.where === 'U1'), undefined, 'nothing else left unconnected on U1');
assert.match(extra.find(f => f.rule === 'unconnected-pins' && f.where === 'U2').message, /PA2/);
assert.throws(() => readEnet('{"a":1}'), /no components list/);
assert.throws(() => readEnet('(export (version "D"))'), /not JSON/);
console.log('enet ok');
