import assert from 'node:assert/strict';
import { calc, compactParts } from '../src/calc.js';
const near = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol, `${m}: ${a} vs ${b}`);

// IPC-2221: 1 A, 10 C rise, 1 oz outer copper is about 0.30 mm; inner copper needs about 2.6x
const t = calc('track_width', { current_a: 1 });
near(t.width_mm, 0.30, 0.02, 'outer width');
near(calc('track_width', { current_a: 1, inner: true }).width_mm / t.width_mm, 2.6, 0.1, 'inner ratio');
// linear regulator: (5 - 3.3) V x 0.5 A = 0.85 W; at 200 C/W from 40 C that is 210 C: too hot
const l = calc('ldo', { vin: 5, vout: 3.3, current_a: 0.5, theta_ja: 200, ambient_c: 40 });
near(l.power_w, 0.85, 0.001, 'ldo power'); near(l.junction_c, 210, 0.1, 'junction'); assert.equal(l.ok, false);
assert.equal(calc('ldo', { vin: 5, vout: 3.3, current_a: 0.1, theta_ja: 200 }).ok, true);
near(calc('crystal_caps', { load_pf: 20, stray_pf: 5 }).cap_pf, 30, 0.001, 'crystal');
near(calc('feedback_divider', { vref: 0.6, r_top: 453000, r_bottom: 100000 }).vout, 3.318, 0.001, 'divider');
near(calc('led_resistor', { supply_v: 3.3, vf: 2, current_ma: 2 }).ohms, 650, 0.001, 'led');
assert.throws(() => calc('ldo', { vin: 3, vout: 3.3, current_a: 1, theta_ja: 100 }), /vin/);
assert.throws(() => calc('track_width', {}), /current_a/);
assert.throws(() => calc('nope', {}), /unknown calculation/);

// part lists: only parts by default, short fields, filter and paging
const raw = [{ componentType: 'netflag', name: 'GND' },
  ...['R2', 'C1', 'U10', 'U2'].map(designator => ({ componentType: 'part', designator, primitiveId: 'id' + designator, supplierId: 'C1', otherProperty: { Value: '10k', Description: 'x'.repeat(500), 'Load Capacitance': undefined }, x: 1, y: 2 }))];
const c = compactParts(raw);
assert.deepEqual(c.parts.map(p => p.designator), ['C1', 'R2', 'U2', 'U10'], 'parts only, natural order');
assert.equal(c.total, 4); assert.equal(c.parts[0].value, '10k'); assert.ok(!JSON.stringify(c).includes('xxxx'), 'long text dropped');
assert.deepEqual(compactParts(raw, { filter: 'U' }).parts.map(p => p.designator), ['U2', 'U10']);
assert.deepEqual(compactParts(raw, { filter: 'U2,C1' }).parts.map(p => p.designator), ['C1', 'U2'], 'exact designators');
const page = compactParts(raw, { limit: 2, offset: 2 });
assert.deepEqual(page.parts.map(p => p.designator), ['U2', 'U10']); assert.equal(page.next, undefined);
assert.equal(compactParts(raw, { limit: 2 }).next, 2);
// two different parts under one designator (seen live: a second schematic) is reported
assert.deepEqual(compactParts([...raw, { componentType: 'part', designator: 'U2', supplierId: 'C9' }]).duplicateDesignators, ['U2']);
console.log('calc ok');
{
  // a 0.3 mm via with 25 um plating carries roughly 1-2 A at 10 C rise and has a few milliohm (common calculators agree on that range)
  const v = calc('via_current', { drill_mm: 0.3 });
  assert.ok(v.current_a > 0.8 && v.current_a < 2.5, JSON.stringify(v));
  assert.ok(v.resistance_mohm > 0.5 && v.resistance_mohm < 5, JSON.stringify(v));
  assert.ok(calc('via_current', { drill_mm: 0.6 }).current_a > v.current_a, 'a bigger via carries more');
  // AO3400-class part: 30 mohm, 3 A, 100 C/W -> 0.27 W x 1.5 = 0.405 W, 65.5 C
  const m = calc('mosfet_thermal', { rds_on_mohm: 30, current_a: 3, theta_ja: 100 });
  assert.equal(m.power_w, 0.405); assert.equal(m.junction_c, 65.5); assert.equal(m.ok, true);
  assert.equal(calc('mosfet_thermal', { rds_on_mohm: 30, current_a: 10, theta_ja: 100 }).ok, false, '10 A through 30 mohm in SOT-23 overheats');
  assert.throws(() => calc('mosfet_thermal', { rds_on_mohm: 30, current_a: 3, theta_ja: 100, duty: 2 }), /duty/);
  console.log('calc via and mosfet ok');
}
