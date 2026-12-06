import assert from 'node:assert/strict';
import { boardManifest, bomCompare, bomHtml, bomLines, checkRequirements, readKicadNet, testPointPlan } from '../src/boardtools.js';
import { reviewDesign } from '../src/engine.js';

// A small KiCad 8 netlist: USB-C power, LDO, ESP32 with I2C and UART, one unconnected pin, hierarchical net names
const kicad = `(export (version "E")
  (design (source "demo.kicad_sch") (tool "Eeschema 8.0.4"))
  (components
    (comp (ref "J1") (value "USB_C_Receptacle") (footprint "Connector_USB:USB_C_Receptacle_HRO_TYPE-C-31-M-12")
      (fields (field (name "LCSC") "C165948")) (libsource (lib "Connector") (part "USB_C_Receptacle")))
    (comp (ref "U1") (value "AMS1117-3.3") (footprint "Package_TO_SOT_SMD:SOT-223-3_TabPin2") (fields (field (name "LCSC") "C6186")))
    (comp (ref "U2") (value "ESP32-C3-MINI-1") (footprint "RF_Module:ESP32-C3-MINI-1") (fields (field (name "LCSC") "C2838502")))
    (comp (ref "C1") (value "10uF") (footprint "Capacitor_SMD:C_0805") (fields (field (name "LCSC") "C15850")))
    (comp (ref "C2") (value "10uF") (footprint "Capacitor_SMD:C_0805") (fields (field (name "LCSC") "C15850")))
    (comp (ref "R1") (value "4.7k") (footprint "Resistor_SMD:R_0402")))
  (nets
    (net (code "1") (name "GND") (node (ref "J1") (pin "A1") (pinfunction "GND")) (node (ref "U1") (pin "1") (pinfunction "GND")) (node (ref "C1") (pin "2")) (node (ref "C2") (pin "2")) (node (ref "U2") (pin "1") (pinfunction "GND")))
    (net (code "2") (name "/VBUS") (node (ref "J1") (pin "A4") (pinfunction "VBUS")) (node (ref "U1") (pin "3") (pinfunction "VI")) (node (ref "C1") (pin "1")))
    (net (code "3") (name "/+3V3") (node (ref "U1") (pin "2") (pinfunction "VO")) (node (ref "C2") (pin "1")) (node (ref "U2") (pin "3") (pinfunction "3V3")) (node (ref "R1") (pin "1")))
    (net (code "4") (name "/sensors/SDA") (node (ref "U2") (pin "5") (pinfunction "IO4")) (node (ref "R1") (pin "2")))
    (net (code "5") (name "/TXD0") (node (ref "U2") (pin "30") (pinfunction "TXD0")))
    (net (code "6") (name "unconnected-(U2-IO9-Pad15)") (node (ref "U2") (pin "15") (pinfunction "IO9") (pintype "bidirectional+no_connect")))))`;
const k = readKicadNet(kicad);
assert.equal(k.components, 6);
assert.deepEqual(k.netlist.nets.map(n => n.net), ['GND', 'VBUS', '+3V3', 'SDA', 'TXD0'], 'hierarchical paths dropped, unconnected pins left out');
assert.deepEqual(k.unconnected, [{ ref: 'U2', pin: '15', name: 'IO9' }]);
assert.equal(k.parts.find(p => p.designator === 'U1').supplierId, 'C6186');
assert.ok(k.netlist.nets.find(n => n.net === 'VBUS').pins.includes('U1-3 AMS1117-3.3-VI Passive'), 'pin function kept for the engine');
assert.throws(() => readKicadNet('{"components":{}}'), /KiCad netlist/);
{
  // two sheets with a local SDA each stay two nets (full path kept); a unique short name is shortened
  const two = readKicadNet(`(export (components (comp (ref "U1") (value "A")) (comp (ref "U2") (value "B")))
    (nets (net (code "1") (name "/left/SDA") (node (ref "U1") (pin "1"))) (net (code "2") (name "/right/SDA") (node (ref "U2") (pin "1"))) (net (code "3") (name "/left/SCL") (node (ref "U1") (pin "2")))))`);
  assert.deepEqual(two.netlist.nets.map(n => n.net), ['/left/SDA', '/right/SDA', 'SCL']);
}
assert.throws(() => readKicadNet('(export (components'), /unbalanced/);
// the engine reviews it like any netlist
const rv = reviewDesign(k.netlist, k.parts);
assert.ok(Array.isArray(rv.findings));

// board manifest
const m = boardManifest(k.netlist, k.parts, { project: 'demo', generated: 'T' });
assert.equal(m.schema, 'easyeda-board-manifest/1');
assert.deepEqual(m.mcus.map(x => x.ref), ['U2']);
assert.deepEqual(m.mcuPins.map(p => `${p.pin}:${p.net}`), ['5:SDA', '30:TXD0'], 'signal pins only, no rails or ground');
assert.deepEqual(m.buses.i2c, ['SDA']); assert.deepEqual(m.buses.uart, ['TXD0']);
assert.ok(m.rails.some(r => r.net === 'VBUS' && r.volts === 5));

// test points
const tp = testPointPlan(k.netlist, k.parts);
assert.deepEqual(tp.missing.filter(x => x.priority === 1).map(x => x.net).sort(), ['+3V3', 'GND', 'VBUS']);
assert.ok(tp.missing.some(x => x.net === 'SDA' && x.priority === 2));
const withTp = testPointPlan({ nets: [{ net: 'GND', pins: ['TP1-1', 'U1-1'] }] }, [{ designator: 'TP1', name: 'TestPoint' }]);
assert.equal(withTp.missing.length, 0); assert.deepEqual(withTp.existing, ['TP1']);
// the placed Keystone 5019 is known by its LCSC number whatever its name and designator (second run must not place again)
const keystone = testPointPlan({ nets: [{ net: 'GND', pins: ['X7-1', 'U1-1'] }] }, [{ designator: 'X7', name: '5019', supplierId: 'C238131' }]);
assert.equal(keystone.missing.length, 0); assert.deepEqual(keystone.existing, ['X7']);

// requirements
const req = checkRequirements({ rails: [{ net: 'VBUS', volts: 5 }, { net: '+3V3', volts: 3.3 }, { net: '1V8' }], interfaces: ['USB-C', 'I2C', 'SWD', 'Ethernet'], mcu: 'ESP32-C3', parts: [{ lcsc: 'C15850', count: 2 }], max_parts: 5, board: { max_w_mm: 30, max_h_mm: 50, layers: 2 }, colour: 'red' },
  k.netlist, k.parts, { w_mm: 45, h_mm: 25, layers: 2 });
const res = Object.fromEntries(req.results.map(r => [r.item, r.ok]));
assert.equal(res['rail VBUS'], true); assert.equal(res['rail +3V3'], true); assert.equal(res['rail 1V8'], false);
assert.equal(res['interface USB-C'], true); assert.equal(res['interface I2C'], true); assert.equal(res['interface SWD'], false); assert.equal(res['interface Ethernet'], null);
assert.equal(res['MCU ESP32-C3'], true); assert.equal(res['part C15850 x2'], true);
assert.equal(res['at most 5 parts'], false);
assert.equal(res['board size'], true, '45 x 25 fits 50 x 30 turned round');
assert.equal(res['2 copper layers'], true);
assert.equal(req.ok, false); assert.deepEqual(req.ignoredKeys, ['colour']);
assert.equal(checkRequirements({ board: { max_w_mm: 10 } }, k.netlist, k.parts).results[0].ok, null, 'no PCB read: not checked, not passed');
assert.throws(() => checkRequirements([], k.netlist, k.parts), /JSON object/);

// BOM lines, compare, page
const lines = bomLines(k.parts);
assert.equal(lines.find(l => l.lcsc === 'C15850').qty, 2);
assert.equal(lines.find(l => l.refs[0] === 'R1').lcsc, '');
const before = { generated: 'a', lines };
const after = { generated: 'b', lines: bomLines([...k.parts.filter(p => p.designator !== 'R1').map(p => p.designator === 'U1' ? { ...p, supplierId: 'C347222', name: 'AP2112K-3.3' } : p), { designator: 'C3', name: '100nF', supplierId: 'C1525', footprint: '0402' }]) };
const cmp = bomCompare(before, after);
assert.deepEqual(cmp.added.map(x => x.ref), ['C3']); assert.deepEqual(cmp.removed.map(x => x.ref), ['R1']);
assert.deepEqual(cmp.changed.map(x => `${x.ref}:${x.from.lcsc}->${x.to.lcsc}`), ['U1:C6186->C347222']);
assert.equal(bomCompare(before, before).same, true);
const html = bomHtml(bomLines([...k.parts, { designator: 'X1', name: '<img src=x onerror=alert(1)>' }]), { title: 'demo' });
assert.ok(html.startsWith('<!DOCTYPE html>')); assert.ok(!html.includes('<img src=x'), 'design text escaped');
assert.match(html, /without an LCSC number/);
console.log('boardtools ok');
