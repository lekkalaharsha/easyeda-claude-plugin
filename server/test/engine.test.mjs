import assert from 'node:assert/strict';
import { bringupPlan, isRail, railVoltage, reviewDesign } from '../src/engine.js';

// Seen live: a buck converter's switch and feedback nets carry the rail's voltage in their name but are not rails
for (const n of ['SW_3V3', 'FB_3V3', 'LX_5V', 'BUCK_SW', 'PH_1V8']) assert.ok(!isRail(n), n);

// Rail names
for (const n of ['VBUS', 'VBUS_5V', 'VCC_3V3', '3V3', 'BATT+', 'VBAT', 'VDDA', '+5V']) assert.ok(isRail(n), n);
for (const n of ['GND', 'BATT-', 'BAT_SENSE', 'MOT1_MOT_N', 'CHG_N', 'EN', 'USB_DP', 'VBAT_ADC']) assert.ok(!isRail(n), n);
assert.equal(railVoltage('VCC_3V3'), 3.3);
assert.equal(railVoltage('VBUS'), 5);
assert.equal(railVoltage('BATT+').max, 4.2);

// A board with planted mistakes.
const parts = [
  { designator: 'J1', name: 'TYPE-C-31-M-12', footprint: 'USB-C-16P' },
  { designator: 'U1', name: 'ESP32-S3-WROOM-1', footprint: 'MODULE' },
  { designator: 'U2', name: 'AMS1117-3.3', footprint: 'SOT-223' },
  { designator: 'U3', name: 'MPU-6050', footprint: 'QFN-24' },
  { designator: 'C1', name: '10uF' }, { designator: 'C2', name: '100nF' },
  { designator: 'R1', name: '5.1k' },
  { designator: 'D1', name: 'LED red', footprint: 'LED0603' },
];
const nets = [
  { net: 'VBUS', pins: ['J1-1', 'U2-3', 'C1-1'] },
  { net: 'VCC_3V3', pins: ['U2-2', 'U1-2', 'U3-13'] }, // no capacitor on 3V3 at all
  { net: 'GND', pins: ['J1-12', 'C1-2', 'C2-2', 'R1-2', 'U1-1', 'U2-1', 'U3-18', 'D1-1'] },
  { net: 'CC', pins: ['J1-A5', 'J1-B5', 'R1-1'] }, // CC1 and CC2 joined
  { net: 'SDA', pins: ['U1-8', 'U3-24'] }, // no pull-up
  { net: 'SCL', pins: ['U1-9', 'U3-23'] },
  { net: 'LED_A', pins: ['U1-10', 'D1-2'] }, // no series resistor
];
const r = reviewDesign({ nets }, parts);
const has = (rule, where) => r.findings.some(f => f.rule === rule && (!where || f.where === where));
assert.ok(has('decoupling', 'VCC_3V3') && r.findings.find(f => f.rule === 'decoupling' && f.where === 'VCC_3V3').severity === 'error', 'rail with ICs and no cap');
assert.ok(has('i2c-pullup', 'SDA') && has('i2c-pullup', 'SCL'), 'missing I2C pull-ups');
assert.ok(has('usbc-cc'), 'joined CC nets');
assert.ok(has('led-resistor', 'D1'), 'LED without resistor');
assert.ok(has('mcu-reset'), 'ESP32 without EN net');
assert.equal(r.ok, false);
assert.ok(r.notChecked.length && /heuristic/i.test(r.note), 'states its limits');

// The same board, fixed: none of the planted rules fire.
const fixedParts = [...parts, { designator: 'C3', name: '10uF' }, { designator: 'R2', name: '4.7k' }, { designator: 'R3', name: '4.7k' }, { designator: 'R4', name: '5.1k' }, { designator: 'R5', name: '1k' }, { designator: 'R6', name: '10k' }, { designator: 'C4', name: '1uF' }, { designator: 'C5', name: '100nF' }, { designator: 'TVS1', name: 'USBLC6-2SC6' }];
const fixedNets = [
  { net: 'VBUS', pins: ['J1-1', 'U2-3', 'C1-1'] },
  { net: 'VCC_3V3', pins: ['U2-2', 'U1-2', 'U3-13', 'C2-1', 'C3-1', 'C5-1', 'R2-2', 'R3-2', 'R6-2'] },
  { net: 'GND', pins: ['J1-12', 'C1-2', 'C2-2', 'C3-2', 'C4-2', 'C5-2', 'R1-2', 'R4-2', 'U1-1', 'U2-1', 'U3-18', 'D1-1'] },
  { net: 'CC1', pins: ['J1-A5', 'R1-1'] }, { net: 'CC2', pins: ['J1-B5', 'R4-1'] },
  { net: 'SDA', pins: ['U1-8', 'U3-24', 'R2-1'] }, { net: 'SCL', pins: ['U1-9', 'U3-23', 'R3-1'] },
  { net: 'LED_A', pins: ['U1-10', 'R5-1'] }, { net: 'LED_K', pins: ['R5-2', 'D1-2'] },
  { net: 'EN', pins: ['U1-3', 'R6-1', 'C4-1'] },
];
const fixed = reviewDesign({ nets: fixedNets }, fixedParts);
assert.equal(fixed.counts.error, 0, JSON.stringify(fixed.findings.filter(f => f.severity === 'error')));
assert.ok(!fixed.findings.some(f => ['i2c-pullup', 'usbc-cc', 'led-resistor', 'decoupling'].includes(f.rule) && f.severity !== 'info'), JSON.stringify(fixed.findings));

// Bring-up plan on the planted board
const plan = bringupPlan({ nets }, parts);
assert.deepEqual(plan.powerUpOrder.map(s => s.rail), ['VBUS', 'VCC_3V3'], 'input first, then the regulated rail');
assert.match(plan.powerUpOrder[0].how, /current-limited/);
assert.match(plan.powerUpOrder[1].how, /U2/, 'regulated rail names the regulator that feeds it');
assert.equal(plan.shortChecks.length, 2);
assert.ok(plan.knownIssues.some(i => /programming interface/.test(i)), 'no SWD/USB/UART -> says firmware cannot be loaded');
assert.ok(plan.knownIssues.some(i => /No test point/.test(i)));
// Programming interfaces are detected, and SWO alone is not programming
const swd = bringupPlan({ nets: [...nets, { net: 'SWDIO', pins: ['U1-5', 'J2-2'] }, { net: 'SWCLK', pins: ['U1-6', 'J2-3'] }] }, parts);
assert.equal(swd.programming[0].kind, 'SWD');
assert.ok(!swd.knownIssues.some(i => /programming interface/.test(i)));
const swo = bringupPlan({ nets: [...nets, { net: 'SWO', pins: ['J2-3'] }] }, parts);
assert.ok(swo.knownIssues.some(i => /only SWO/.test(i)), 'SWO only is flagged');
// A USB-C power board with an LDO and no MCU: VBUS is fed by the connector, not by the regulator that takes it in; nothing to program
{
  const p2 = [{ designator: 'USB1', name: 'TYPE-C 16PIN 2MD(073)' }, { designator: 'U1', name: 'AP2112K-3.3TRG1' }, { designator: 'C1', name: '10uF' }, { designator: 'C2', name: '10uF' }];
  const n2 = [{ net: 'VBUS_5V', pins: ['USB1-A4B9', 'U1-1', 'U1-3', 'C1-1'] }, { net: '3V3', pins: ['U1-5', 'C2-1'] }, { net: 'GND', pins: ['USB1-A1B12', 'U1-2', 'C1-2', 'C2-2'] }, { net: 'USB_DP', pins: ['USB1-A6'] }];
  const b = bringupPlan({ nets: n2 }, p2);
  assert.equal(b.rails.find(r => r.rail === 'VBUS_5V').fedBy, 'USB1', 'input rail fed by the connector');
  assert.equal(b.rails.find(r => r.rail === '3V3').fedBy, 'U1', 'regulated rail fed by the regulator');
  assert.equal(b.programming.length, 0, 'no MCU: no programming steps');
  assert.ok(!b.knownIssues.some(i => /programming interface/.test(i)), 'no MCU: no missing-programming warning');
}
// New rules (C7): per-pin decoupling, regulator by pins, LDO dropout, logic levels
{
  const R = (nets, ps) => reviewDesign({ nets }, ps).findings;
  const has = (f, rule) => f.filter(x => x.rule === rule);
  // an MCU with four VDD pins on 3V3 and one cap: per-pin note (not a warning: one IC, one cap passes the rail rule)
  let f = R([{ net: '3V3', pins: ['U1-1 MCU-VDD Passive', 'U1-11 MCU-VDD Passive', 'U1-28 MCU-VDD Passive', 'U1-50 MCU-VDD Passive', 'C1-1 C-1 Passive'] }, { net: 'GND', pins: ['U1-2 MCU-VSS Passive', 'C1-2 C-2 Passive'] }],
    [{ designator: 'U1', name: 'STM32F103C8T6' }, { designator: 'C1', name: '100nF' }]);
  assert.equal(has(f, 'decoupling-per-pin').length, 1, 'four VDD pins, one cap');
  assert.equal(has(f, 'decoupling-per-pin')[0].severity, 'info');
  // an unknown regulator found by its VIN/VOUT pins: its rails need caps
  f = R([{ net: '5V', pins: ['U2-1 XYZ-VIN Passive', 'J1-1 CONN-1 Passive'] }, { net: '3V3', pins: ['U2-5 XYZ-VOUT Passive', 'U3-1 SENS-VDD Passive'] }, { net: 'GND', pins: ['U2-2 XYZ-GND Passive', 'J1-2 CONN-2 Passive'] }],
    [{ designator: 'U2', name: 'XYZ9000' }, { designator: 'U3', name: 'SENSOR' }, { designator: 'J1', name: 'HDR' }]);
  assert.ok(has(f, 'regulator-caps').length >= 1, 'regulator known by its pins: ' + JSON.stringify(f.map(x => x.rule)));
  // LDO dropout: AMS1117 from a Li-ion cell to 3.3 V, and from 5 V (fine)
  const ldo = vin => R([{ net: vin, pins: ['U4-3 AMS1117-VIN Passive', 'C1-1 C-1 Passive'] }, { net: '3V3', pins: ['U4-2 AMS1117-VOUT Passive', 'C2-1 C-1 Passive'] }, { net: 'GND', pins: ['U4-1 AMS1117-GND Passive', 'C1-2 C-2 Passive', 'C2-2 C-2 Passive'] }],
    [{ designator: 'U4', name: 'AMS1117-3.3' }, { designator: 'C1', name: '10uF' }, { designator: 'C2', name: '10uF' }]);
  assert.equal(has(ldo('VBAT'), 'ldo-dropout').length, 1, 'Li-ion to 3.3 V through an AMS1117 drops out');
  assert.equal(has(ldo('5V'), 'ldo-dropout').length, 0, '5 V to 3.3 V has 1.7 V of headroom');
  assert.equal(has(ldo('3V6'), 'ldo-dropout').length, 1, '3.6 V to 3.3 V is too little for an AMS1117');
  // logic levels: a 5 V-only sensor output straight into an ESP32 pin
  const lvl = extra => R([{ net: '5V', pins: ['U5-1 HCSR04-VCC Passive'] }, { net: '3V3', pins: ['U1-2 ESP32-3V3 Passive', 'U1-3 ESP32-VDD Passive'] }, { net: 'ECHO', pins: ['U5-3 HCSR04-ECHO Passive', 'U1-20 ESP32-IO5 Passive', ...extra] }, { net: 'GND', pins: ['U5-4 HCSR04-GND Passive', 'U1-1 ESP32-GND Passive'] }],
    [{ designator: 'U5', name: 'HC-SR04' }, { designator: 'U1', name: 'ESP32-S3-WROOM-1' }, { designator: 'R9', name: '10k' }]);
  assert.equal(has(lvl([]), 'logic-level').length, 1, '5 V output into an ESP32');
  assert.equal(has(lvl(['R9-1 R-1 Passive']), 'logic-level').length, 0, 'a divider resistor on the net: assumed handled');
  // bring-up counts a Keystone 5019 (by LCSC number) as a test point
  const tpb = bringupPlan({ nets: [{ net: '3V3', pins: ['U1-1', 'X7-1'] }, { net: 'GND', pins: ['U1-2'] }] }, [{ designator: 'U1', name: 'AP2112K-3.3' }, { designator: 'X7', name: '5019', supplierId: 'C238131' }]);
  assert.equal(tpb.rails.find(r => r.rail === '3V3').testPoint, true);
  console.log('review new rules ok');
}
// Empty input does not crash
assert.equal(reviewDesign({ nets: [] }, []).findings.length, 0);
assert.equal(bringupPlan({ nets: [] }, []).rails.length, 0);
console.log('engine ok');

// Planted-mistake benchmark must not get worse (TASK #51)
{
  const { score, FLOOR } = await import('../../benchmarks/review_bench.mjs');
  const s = score();
  assert.equal(s.falseAlarms, 0, 'clean benchmark board raises nothing');
  assert.ok(s.caught >= FLOOR, `benchmark catch count fell: ${s.caught}/${s.planted}`);
  console.log(`review benchmark ${s.caught}/${s.planted}, ${s.falseAlarms} false alarms`);
}

// Faults the review missed on the live reference board (2026-12-05)
{
  const part = (designator, name, otherProperty = {}) => ({ designator, name, footprint: '', otherProperty });
  const xtal = (c) => reviewDesign(
    { nets: [{ net: 'HSE_IN', pins: ['U2-12', 'X1-1', 'C14-1'] }, { net: 'HSE_OUT', pins: ['U2-13', 'X1-2', 'C15-1'] }, { net: 'GND', pins: ['U2-10', 'C14-2', 'C15-2'] }] },
    [part('U2', 'STM32H743VIT6'), part('X1', '8MHz', { 'Load Capacitance': '20pF' }), part('C14', c, { Value: c }), part('C15', c, { Value: c })],
  ).findings.filter(f => f.rule === 'crystal-load');
  assert.equal(xtal('20pF').length, 2, '20 pF on a 20 pF-load crystal is too small');
  assert.match(xtal('20pF')[0].message, /20 pF.*30-36 pF/, 'says fitted and expected values');
  assert.equal(xtal('30pF').length, 0, '30 pF is right');
  assert.equal(xtal('33pF').length, 0);
  assert.equal(xtal('100nF').length, 2, '100 nF is far too large');
  assert.equal(reviewDesign({ nets: [{ net: 'A', pins: ['X1-1', 'C1-1'] }, { net: 'GND', pins: ['C1-2'] }] }, [part('X1', '8MHz'), part('C1', '20pF', { Value: '20pF' })]).findings.filter(f => f.rule === 'crystal-load').length, 0, 'no stated load capacitance: no guess');

  const buz = (extra) => reviewDesign(
    { nets: [{ net: 'BUZZER', pins: ['U2-77', 'R6-1'] }, { net: 'BUZ_B', pins: ['R6-2', 'Q1-1', ...extra] }, { net: 'BUZ_N', pins: ['Q1-3', 'H2-2'] }, { net: 'GND', pins: ['Q1-2', 'R19-2', 'U2-10'] }] },
    [part('U2', 'STM32H743VIT6'), part('R6', '1k'), part('R19', '10k'), part('Q1', 'MMBT3904'), part('H2', 'header')],
  ).findings.filter(f => f.rule === 'drive-pulldown');
  assert.equal(buz([]).length, 1, 'base driven from the MCU with nothing holding it off during reset');
  assert.equal(buz([])[0].where, 'BUZ_B');
  assert.equal(buz(['R19-1']).length, 0, 'pull-down present');
  console.log('crystal and drive rules ok');
}

// Pin names from the native netlist: swapped USB data lines; one designator holding two different parts
{
  const r = reviewDesign({ nets: [{ net: 'USB_DP', pins: ['U1-44 STM32F405RGT6-PA11 Passive', 'J1-A6 TYPE-C 16PIN-Dp1 Passive'] }, { net: 'USB_DM', pins: ['U1-45 STM32F405RGT6-PA12 Passive'] }] },
    [{ designator: 'U1', name: 'STM32F405RGT6', supplierId: 'C1' }, { designator: 'U1', name: 'other', supplierId: 'C2' }, { designator: 'J1', name: 'TYPE-C' }]).findings;
  assert.deepEqual(r.filter(f => f.rule === 'usb-swap').map(f => f.where).sort(), ['USB_DM', 'USB_DP']);
  assert.equal(r.filter(f => f.rule === 'duplicate-designator')[0].where, 'U1');
  const ok = reviewDesign({ nets: [{ net: 'USB_DP', pins: ['U1-45 STM32F405RGT6-PA12 Passive', 'J1-A6 TYPE-C 16PIN-Dp1 Passive'] }] }, [{ designator: 'U1', name: 'STM32F405RGT6' }]).findings;
  assert.equal(ok.filter(f => f.rule === 'usb-swap').length, 0);
  console.log('pin name rules ok');
}

// Found by the held-out boards (benchmarks/heldout): names real designs use
{
  const { isRail, railVoltage } = await import('../src/engine.js');
  assert.ok(isRail('3.3V') && isRail('1.8V') && isRail('+3.3V'), 'decimal voltage names are rails');
  assert.equal(railVoltage('3.3V'), 3.3);
  assert.equal(railVoltage('1.8V'), 1.8);
  assert.equal(railVoltage('3V3'), 3.3);
  assert.ok(isRail('VSENSOR') === false, 'documented limit: a rail whose name only says SENSOR is not recognised by name');
  assert.ok(!isRail('VBUS_SENSE'), 'a sense net is not a rail');
  const usbC = reviewDesign({ nets: [{ net: 'CC1', pins: ['X6-A5 USB_C-A5 Passive', 'R6-2 R-2 Passive'] }, { net: 'CC2', pins: ['X6-B5 USB_C-B5 Passive', 'R7-2 R-2 Passive'] }, { net: 'GND', pins: ['R6-1 R-1 Passive', 'R7-1 R-1 Passive'] }] },
    [{ designator: 'X6', name: 'USB_C', otherProperty: { Value: 'USB_C' } }, { designator: 'R6', name: '5.1K', otherProperty: { Value: '5.1K' } }, { designator: 'R7', name: '5.1K', otherProperty: { Value: '5.1K' } }]).findings;
  assert.ok(usbC.every(f => f.rule !== 'usbc-cc'), 'USB_C (underscore) is a USB-C connector and a good CC resistor passes');
  const swapped = reviewDesign({ nets: [{ net: 'D+', pins: ['U1-23 ESP32-S3-MINI-1-IO19/D- Passive'] }, { net: 'D-', pins: ['U1-24 ESP32-S3-MINI-1-IO20/D+ Passive'] }] }, []).findings;
  assert.equal(swapped.filter(f => f.rule === 'usb-swap').length, 1, 'bare D+/D- nets against pins named IO20/D+');
  // G29: a second schematic reuses designators; the netlist decides which part is on this board
{
  const { reconcileParts } = await import('../src/engine.js');
  const nets = [{ net: 'A', pins: ['U2-30 STM32H743VIT6_C114409-PA6 Passive'] }, { net: 'B', pins: ['R1-1 0402WGF1002TCE-1 Input'] }];
  const parts = [{ designator: 'U2', name: 'ESP32-S3', supplierId: 'C2913202' }, { designator: 'U2', name: 'STM32H743VIT6', supplierId: 'C114409', manufacturerId: 'STM32H743VIT6' },
    { designator: 'R1', name: '10k', manufacturerId: '0402WGF1002TCE', supplierId: 'C25744' }, { designator: 'R1', name: '1k', manufacturerId: '0402WGF1001TCE', supplierId: 'C11702' }, { designator: 'C1', name: '1u' }];
  const r = reconcileParts(parts, nets);
  assert.deepEqual(r.parts.map(p => p.supplierId ?? p.name).sort(), ['1u', 'C114409', 'C25744']);
  assert.equal(r.dropped.length, 2);
  const unsure = reconcileParts([{ designator: 'U9', name: 'a', supplierId: 'C1' }, { designator: 'U9', name: 'b', supplierId: 'C2' }], []);
  assert.equal(unsure.parts.length, 2, 'parts that cannot be told apart both stay (the duplicate-designator rule reports them)');
  console.log('reconcile ok');
}
console.log('held-out name fixes ok');
}

// Rules adapted from the official review skill's catalogue (R035, R029, R046, R034, R033, R037, R041, R017, R019)
{
  const { reviewDesign } = await import('../src/engine.js');
  const P = (designator, name, extra = {}) => ({ designator, name, footprint: 'F', supplierId: 'C1', ...extra });
  const run = (nets, parts = []) => reviewDesign({ nets }, parts).findings;
  const rule = (fs, r) => fs.filter(f => f.rule === r);
  // shorted two-pin part
  let f = run([{ net: 'N1', pins: ['R1-1 RES-1 Input', 'R1-2 RES-2 Input', 'U1-3 IC-IO Passive'] }]);
  assert.equal(rule(f, 'shorted-part').length, 1);
  assert.equal(rule(run([{ net: 'N1', pins: ['R1-1 RES-1 Input'] }, { net: 'N2', pins: ['R1-2 RES-2 Input'] }]), 'shorted-part').length, 0);
  // supply pin on ground, ground pin on a rail
  f = run([{ net: 'GND', pins: ['U1-5 IC-VDD Passive', 'U1-6 IC-VSS Passive'] }, { net: '3V3', pins: ['U1-7 IC-GND Passive', 'U1-8 IC-VDD Passive'] }]);
  assert.equal(rule(f, 'power-ground-conflict').length, 2);
  assert.equal(rule(run([{ net: 'GND', pins: ['U1-6 IC-VSS Passive'] }, { net: '3V3', pins: ['U1-8 IC-VDD Passive'] }]), 'power-ground-conflict').length, 0);
  // reset tied
  assert.equal(rule(run([{ net: 'GND', pins: ['U1-7 STM32-NRST Passive'] }]), 'reset-fixed')[0].severity, 'error');
  assert.equal(rule(run([{ net: '3V3', pins: ['U1-7 IC-RESET Passive'] }]), 'reset-fixed')[0].severity, 'warning');
  assert.equal(rule(run([{ net: '3V3', pins: ['U1-7 IC-RESET Passive', 'R2-1 R-1 Input'] }, { net: 'X', pins: ['R2-2 R-2 Input'] }]), 'reset-fixed').length, 0, 'a resistor on the net is a pull-up');
  // enable floating
  assert.equal(rule(run([{ net: 'EN_NET', pins: ['U3-3 LDO-EN Passive'] }]), 'enable-floating').length, 1);
  assert.equal(rule(run([{ net: '5V', pins: ['U3-3 LDO-EN Passive', 'U3-1 LDO-VIN Passive'] }]), 'enable-floating').length, 0);
  // feedback divider
  assert.equal(rule(run([{ net: 'FB_3V3', pins: ['U6-5 BUCK-FB Passive', 'R20-2 R-2 Input'] }]), 'feedback-divider').length, 1);
  f = run([{ net: 'FB_3V3', pins: ['U6-5 BUCK-FB Passive', 'R20-2 R-2 Input', 'R21-1 R-1 Input'] }, { net: 'GND', pins: ['R21-2 R-2 Input'] }, { net: '3V3', pins: ['R20-1 R-1 Input'] }]);
  assert.equal(rule(f, 'feedback-divider').length, 0);
  assert.equal(rule(run([{ net: 'GND', pins: ['U1-1 NCP1117-ADJ Passive', 'R4-2 R-2 Input'] }]), 'feedback-divider').length, 0, 'ADJ on ground: fixed-output regulator');
  // LED polarity
  assert.equal(rule(run([{ net: 'GND', pins: ['LED1-1 KT-A Passive'] }, { net: '3V3', pins: ['LED1-2 KT-K Passive'] }]), 'led-polarity').length, 1);
  assert.equal(rule(run([{ net: '3V3', pins: ['LED1-1 KT-A Passive'] }, { net: 'GND', pins: ['LED1-2 KT-K Passive'] }]), 'led-polarity').length, 0);
  // UART directions
  assert.equal(rule(run([{ net: 'U', pins: ['U1-1 MCU-TXD0 Passive', 'J1-2 CONN-TX Passive'] }]), 'uart-direction').length, 1);
  assert.equal(rule(run([{ net: 'U', pins: ['U1-1 MCU-TXD0 Passive', 'J1-2 CONN-RX Passive'] }]), 'uart-direction').length, 0);
  // footprint and part number, only when the list carries that data
  f = reviewDesign({ nets: [] }, [P('R1', '10k'), P('R2', '10k', { footprint: '' }), P('C1', '1u', { supplierId: '' })]).findings;
  assert.equal(rule(f, 'missing-footprint').length, 1);
  assert.equal(rule(f, 'missing-part-number').length, 1);
  f = reviewDesign({ nets: [] }, [{ designator: 'R1', name: '10k' }, { designator: 'R2', name: '10k' }]).findings;
  assert.equal(rule(f, 'missing-footprint').length + rule(f, 'missing-part-number').length, 0, 'no data in the list: no complaint');
  console.log('official-catalogue rules ok');
}

// Evidence on every finding (task #113)
{
  const { reviewDesign } = await import('../src/engine.js');
  const sheet = 'https://example.org/ds/ap2112.pdf';
  const parts = [{ designator: 'U1', name: 'AP2112K', footprint: 'F', supplierId: 'C1', otherProperty: { Datasheet: sheet } }, { designator: 'R1', name: '10k', footprint: 'F', supplierId: 'C2', otherProperty: { Datasheet: 'javascript:alert(1)' } }, { designator: 'LED1', name: 'LED', footprint: '', supplierId: 'C3' }];
  const nets = [
    { net: '5V', pins: ['U1-1 AP2112K-VIN Passive', 'U1-3 AP2112K-EN Passive'] },
    { net: 'SDA', pins: ['U1-7 AP2112K-IO Passive', 'R1-1 R-1 Input', 'R1-2 R-2 Input'] },
    { net: 'GND', pins: ['U1-2 AP2112K-GND Passive', 'LED1-2 LED-K Passive'] },
    { net: 'LEDA', pins: ['LED1-1 LED-A Passive'] },
    { net: 'RESET', pins: ['U1-9 AP2112K-NRST Passive'] },
  ];
  const f = reviewDesign({ nets }, parts).findings;
  assert.ok(f.length >= 4, `expected several findings, got ${f.length}`);
  for (const x of f) {
    assert.ok(x.evidence && typeof x.evidence === 'object', `${x.rule} ${x.where}: no evidence`);
    assert.ok(['net', 'part', 'pin', 'pins', 'nets'].some(k => x.evidence[k] !== undefined), `${x.rule} ${x.where}: evidence names no net, part or pin`);
    assert.match(x.evidence.basis, /names|symbol/, `${x.rule}: evidence does not say what the rule relied on`);
  }
  const withSheet = f.find(x => x.evidence.datasheets);
  assert.ok(withSheet, 'a finding about a part with a datasheet link cites it');
  assert.deepEqual(withSheet.evidence.datasheets[0], { part: 'U1', url: sheet });
  assert.ok(!f.some(x => JSON.stringify(x.evidence.datasheets ?? []).includes('javascript:')), 'only http(s) links are cited');
  console.log('evidence ok');
}

// External review 2026-12-06: electronics rule fixes (F-17, F-19, F-20, F-21, F-23, F-25)
{
  const { reviewDesign, isRail } = await import('../src/engine.js');
  const has = (r, rule, sev) => r.findings.some(f => f.rule === rule && (!sev || f.severity === sev));
  assert.ok(isRail('AVDD') && isRail('DVDD') && isRail('VDDA') && isRail('SYS_3.3V') && isRail('VREF+'), 'F-17 rail names');
  assert.ok(!isRail('SENSE') && !isRail('GND'));

  // F-23: a crystal with no load capacitors at all is reported; a 4-pin oscillator on 3V3 is not judged by its decoupling caps
  const xt = [{ designator: 'X1', name: '8MHz', footprint: 'F', supplierId: 'C1', otherProperty: { 'Load Capacitance': '20pF' } }, { designator: 'U1', name: 'MCU', footprint: 'F', supplierId: 'C2' }];
  let r = reviewDesign({ nets: [{ net: 'XIN', pins: ['X1-1 X-1 Passive', 'U1-5 MCU-OSC_IN Passive'] }, { net: 'XOUT', pins: ['X1-3 X-3 Passive', 'U1-6 MCU-OSC_OUT Passive'] }, { net: 'GND', pins: ['X1-2 X-2 Passive', 'U1-9 MCU-VSS Passive'] }] }, xt);
  assert.ok(has(r, 'crystal-load'), 'crystal with no load capacitors is reported');
  const osc = [{ designator: 'X1', name: 'OSC', footprint: 'F', supplierId: 'C1', otherProperty: { 'Load Capacitance': '20pF' } }, { designator: 'C1', name: '100nF', footprint: 'F', supplierId: 'C3', otherProperty: { Value: '100nF' } }, { designator: 'U1', name: 'MCU', footprint: 'F', supplierId: 'C2' }];
  r = reviewDesign({ nets: [{ net: '3V3', pins: ['X1-4 OSC-VCC Passive', 'C1-1 C-1 Passive', 'U1-1 MCU-VDD Passive'] }, { net: 'CLK', pins: ['X1-3 OSC-OUT Passive', 'U1-5 MCU-OSC_IN Passive'] }, { net: 'GND', pins: ['X1-2 OSC-GND Passive', 'C1-2 C-2 Passive', 'U1-9 MCU-VSS Passive'] }] }, osc);
  assert.ok(!r.findings.some(f => f.rule === 'crystal-load' && f.where === 'C1'), 'a decoupling cap on 3V3 is not a crystal load cap');

  // F-19: a USB-PD controller on CC supplies the pull-down: warning, not error; value check follows pad names
  const cc = [{ designator: 'J1', name: 'USB-C', footprint: 'F', supplierId: 'C1' }, { designator: 'U2', name: 'STUSB4500', footprint: 'F', supplierId: 'C2' }];
  r = reviewDesign({ nets: [{ net: 'CC1', pins: ['J1-A5 USB-C-CC1 Passive', 'U2-1 STUSB4500-CC1 Passive'] }, { net: 'CC2', pins: ['J1-B5 USB-C-CC2 Passive', 'U2-2 STUSB4500-CC2 Passive'] }] }, cc);
  assert.ok(!has(r, 'usbc-cc', 'error') || !r.findings.some(f => f.rule === 'usbc-cc' && f.severity === 'error' && /no resistor/.test(f.summary ?? f.message ?? '')), 'PD controller on CC is not an error');
  const cc2 = [{ designator: 'J1', name: 'USB-C', footprint: 'F', supplierId: 'C1' }, { designator: 'R1', name: '10k', footprint: 'F', supplierId: 'C2', otherProperty: { Value: '10k' } }, { designator: 'R2', name: '5k1', footprint: 'F', supplierId: 'C3', otherProperty: { Value: '5k1' } }];
  r = reviewDesign({ nets: [{ net: 'N$4', pins: ['J1-A5 USB-C-CC1 Passive', 'R1-1 R-1 Passive'] }, { net: 'N$5', pins: ['J1-B5 USB-C-CC2 Passive', 'R2-1 R-1 Passive'] }, { net: 'GND', pins: ['R1-2 R-2 Passive', 'R2-2 R-2 Passive'] }] }, cc2);
  assert.ok(r.findings.some(f => f.rule === 'usbc-cc-value' && f.where === 'R1'), '10k on an unnamed CC net is caught (5k1 notation is read)');
  assert.ok(!r.findings.some(f => f.rule === 'usbc-cc-value' && f.where === 'R2'), '5k1 is fine');

  // F-20: BOOT0 pulled to a rail is an error; tied to GND is valid; ESP32-C3 uses GPIO9
  const st = [{ designator: 'U1', name: 'STM32H743', footprint: 'F', supplierId: 'C1' }, { designator: 'R1', name: '10k', footprint: 'F', supplierId: 'C2', otherProperty: { Value: '10k' } }];
  r = reviewDesign({ nets: [{ net: 'BOOT0', pins: ['U1-94 STM32H743-BOOT0 Passive', 'R1-1 R-1 Passive'] }, { net: '3V3', pins: ['R1-2 R-2 Passive', 'U1-1 STM32H743-VDD Passive'] }] }, st);
  assert.ok(has(r, 'mcu-boot', 'error'), 'BOOT0 to 3V3 through 10k is an error');
  r = reviewDesign({ nets: [{ net: 'GND', pins: ['U1-94 STM32H743-BOOT0 Passive', 'U1-9 STM32H743-VSS Passive'] }] }, [st[0]]);
  assert.ok(!has(r, 'mcu-boot'), 'BOOT0 tied straight to GND is valid');
  r = reviewDesign({ nets: [{ net: 'EN', pins: ['U1-3 ESP32-C3-EN Passive'] }, { net: 'IO8', pins: ['U1-5 ESP32-C3-IO8 Passive'] }] }, [{ designator: 'U1', name: 'ESP32-C3-MINI', footprint: 'F', supplierId: 'C1' }]);
  assert.ok(r.findings.some(f => f.rule === 'mcu-boot' && /IO9/.test(JSON.stringify(f))), 'ESP32-C3 is told about IO9, not IO0');

  // F-21: an active-high reset tied to GND is not an error
  r = reviewDesign({ nets: [{ net: 'GND', pins: ['U1-4 CD4017-RESET Passive'] }] }, [{ designator: 'U1', name: 'CD4017', footprint: 'F', supplierId: 'C1' }]);
  assert.ok(!has(r, 'reset-fixed', 'error'), 'bare RESET on GND is only a polarity note');

  // F-25: a MOSFET gate wired straight to an MCU pin
  const mos = [{ designator: 'Q1', name: 'AO3400', footprint: 'F', supplierId: 'C1' }, { designator: 'U1', name: 'MCU', footprint: 'F', supplierId: 'C2' }];
  r = reviewDesign({ nets: [{ net: 'PWM1', pins: ['Q1-1 AO3400-G Passive', 'U1-20 MCU-PA8 Passive'] }, { net: 'GND', pins: ['Q1-2 AO3400-S Passive'] }] }, mos);
  assert.ok(has(r, 'drive-pulldown'), 'gate straight on an MCU pin with no pull-down');
  console.log('review engine fixes ok');

  // Expanded hardware engineering rules: rail-short, unsupplied-rail, isolated-ground, switcher-inductor, switcher-boot-cap,
  // flyback-diode, diode-polarity, polarised-cap, mosfet-polarity, domain-mismatch, i2c-pullup-value, open-drain-pullup
  const P = (designator, name, extra = {}) => ({ designator, name, footprint: 'F', supplierId: 'C1', ...extra });
  // 1. Two regulator outputs shorted on 3V3
  r = reviewDesign({
    nets: [
      { net: '5V', pins: ['J1-1 USB-VBUS Passive', 'U1-1 AP2112K-VIN Passive', 'U2-1 AMS1117-VIN Passive', 'C1-1 C-1 Passive'] },
      { net: '3V3', pins: ['U1-5 AP2112K-VOUT Passive', 'U2-2 AMS1117-VOUT Passive', 'C2-1 C-1 Passive'] },
      { net: 'GND', pins: ['U1-2 AP2112K-GND Passive', 'U2-1 AMS1117-GND Passive', 'C1-2 C-2 Passive', 'C2-2 C-2 Passive'] },
    ],
  }, [P('J1', 'USB'), P('U1', 'AP2112K-3.3'), P('U2', 'AMS1117-3.3'), P('C1', '10uF'), P('C2', '10uF')]);
  assert.ok(has(r, 'rail-short', 'error'), 'two regulator VOUT pins shorted on 3V3');

  // 2. Unsupplied rail + isolated ground
  r = reviewDesign({
    nets: [
      { net: 'VDD_3V3_TYPO', pins: ['U1-1 STM32-VDD Passive', 'U2-1 SENSOR-VDD Passive', 'C1-1 C-1 Passive'] },
      { net: 'GND', pins: ['U1-2 STM32-VSS Passive', 'C1-2 C-2 Passive'] },
      { net: 'AGND', pins: ['U2-2 SENSOR-GND Passive'] },
    ],
  }, [P('U1', 'STM32F405'), P('U2', 'BMP388'), P('C1', '100nF')]);
  assert.ok(has(r, 'unsupplied-rail', 'warning'), 'orphan supply rail with no source');
  assert.ok(has(r, 'isolated-ground', 'warning'), 'AGND not tied to GND');

  // 3. Switching converter missing inductor and bootstrap cap + open-drain PGOOD without pull-up
  r = reviewDesign({
    nets: [
      { net: '12V', pins: ['J1-1 CONN-1 Passive', 'U1-2 TPS5430-VIN Passive', 'C1-1 C-1 Passive'] },
      { net: 'SW_NODE', pins: ['U1-8 TPS5430-SW Passive'] },
      { net: 'BST_NODE', pins: ['U1-1 TPS5430-BOOT Passive'] },
      { net: 'PG_NET', pins: ['U1-3 TPS5430-PGOOD Passive', 'U2-3 LDO-EN Passive'] },
      { net: 'GND', pins: ['U1-6 TPS5430-GND Passive', 'C1-2 C-2 Passive'] },
    ],
  }, [P('J1', 'DC_IN'), P('U1', 'TPS5430 buck'), P('U2', 'AP2112K'), P('C1', '10uF')]);
  assert.ok(has(r, 'switcher-inductor', 'error'), 'buck SW pin missing inductor');
  assert.ok(has(r, 'switcher-boot-cap', 'warning'), 'buck BOOT pin missing bootstrap cap');
  assert.ok(has(r, 'open-drain-pullup', 'warning'), 'PGOOD without pull-up');

  // 4. Polarity & inductive flyback checks + 5V I2C into ESP32
  r = reviewDesign({
    nets: [
      { net: '5V', pins: ['J1-1 CONN-1 Passive', 'D1-1 1N4148-A Passive', 'C1-2 ELEC-NEG Passive', 'R1-2 R-2 Passive', 'K1-1 RELAY-1 Passive'] },
      { net: 'GND', pins: ['D1-2 1N4148-K Passive', 'C1-1 ELEC-POS Passive', 'Q1-3 AO3400-D Passive', 'U1-1 ESP32-GND Passive'] },
      { net: 'RLY_SW', pins: ['K1-2 RELAY-2 Passive', 'Q1-2 AO3400-S Passive'] },
      { net: 'I2C_SDA', pins: ['U1-8 ESP32-SDA Passive', 'R1-1 R-1 Passive'] },
    ],
  }, [P('J1', 'CONN'), P('D1', '1N4148'), P('C1', '100uF'), P('Q1', 'AO3400 NMOS'), P('K1', '5V RELAY COIL'), P('U1', 'ESP32-S3'), P('R1', '200', { otherProperty: { Value: '200' } })]);
  assert.ok(has(r, 'diode-polarity', 'error'), 'diode forward-biased across 5V to GND');
  assert.ok(has(r, 'polarised-cap', 'error'), 'electrolytic cap reversed');
  assert.ok(has(r, 'mosfet-polarity', 'error'), 'N-MOSFET drain on GND, source on load');
  assert.ok(has(r, 'flyback-diode', 'warning'), 'relay coil switched without flyback diode');
  assert.ok(has(r, 'domain-mismatch', 'error'), '5V I2C pull-up into ESP32');
  assert.ok(has(r, 'i2c-pullup-value', 'warning'), '200 ohm I2C pull-up flagged');
  console.log('expanded hardware engineering rules ok');
}
