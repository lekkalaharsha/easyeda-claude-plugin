import assert from 'node:assert/strict';
import { designCheck, judgeFeasibility, judgeRoute, slotViolationPoints, netsToReroute } from '../src/check.js';

const r = designCheck({
	nets: [
		{ net: 'GND', pins: ['U1-1', 'C1-2'] },
		{ net: 'TXD0', pins: ['U8-35'] }, // single pin
		{ net: 'VBUS_5V', pins: ['U1-A9', 'C1-1'] },
		{ net: 'VBUS5V', pins: ['U2-4', 'U2-8'] }, // typo split
	],
	unconnected: ['U8-37', 'U8-32', 'SW1-2', 'U10-4'],
}, { allowOpen: ['U8-*', 'U10-4'] });

assert.equal(r.ok, false);
assert.equal(r.errors, 2);
assert.ok(r.findings.some(f => f.rule === 'single-pin net' && f.net === 'TXD0'));
assert.ok(r.findings.some(f => f.rule === 'near-duplicate net names' && f.nets.includes('VBUS5V')));
const open = r.findings.filter(f => f.rule === 'unconnected pins');
assert.deepEqual(open.map(f => f.part), ['SW1'], 'allowOpen wildcards hide intended open pins');
assert.equal(designCheck({ nets: [{ net: 'A', pins: ['R1-1', 'R2-1'] }], unconnected: [] }).ok, true);
assert.equal(designCheck({ nets: [{ net: 'BATT+', pins: ['J1-1', 'U2-5'] }, { net: 'BATT-', pins: ['J1-2', 'Q1-1'] }], unconnected: [] }).ok, true, 'BATT+ and BATT- are not near-duplicates');
console.log('check ok');

// route wrapper verdict: router success is not enough
const ok = judgeRoute({ successNetsCount: 2, totalNetsCount: 2, failedNets: [] }, []);
assert.equal(ok.verdict, 'clean');
const gap = judgeRoute({ successNetsCount: 6, totalNetsCount: 6, failedNets: [] }, [{ type: 'No Connection', x_mm: 3.3, y_mm: -12.6, obj1: 'SMD Pad d21' }]);
assert.equal(gap.verdict, 'needs-work', 'router said 6/6 but DRC has a gap');
assert.deepEqual(gap.drc, { total: 1, clearance: 0, unconnected: 1 });
assert.equal(gap.unconnectedAt[0].x_mm, 3.3);
const bad = judgeRoute({ failedNets: ['BATT+'] }, [{ type: 'Safe Spacing' }, { type: 'Clearance Error' }]);
assert.equal(bad.verdict, 'needs-work');
assert.equal(bad.drc.clearance, 2, 'any non-connection error counts as clearance');
assert.ok(bad.hints.length >= 2);
assert.equal(judgeRoute({}, { not: 'a list' }).verdict, 'unknown', 'unreadable DRC is never clean');
console.log('route verdict ok');

// feasibility: density, oversize part, connector edge, holes, suggestion
const r0603 = n => Array.from({ length: n }, (_, i) => ({ ref: `R${i + 1}`, footprint: 'R0603', w_mm: 2.2, h_mm: 1.2 }));
const roomy = judgeFeasibility(r0603(20), { width_mm: 40, height_mm: 40 });
assert.equal(roomy.verdict, 'ok');
assert.equal(roomy.suggestedBoard_mm, undefined, 'no suggestion when it fits');
const crowded = judgeFeasibility([...r0603(10), { ref: 'U1', footprint: 'WIRELM-SMD_ESP32-S3-WROOM-1', w_mm: 18, h_mm: 25.5 }, { ref: 'USB1', footprint: 'USB-C', w_mm: 9, h_mm: 7.5 }], { width_mm: 25, height_mm: 30 }, { holes: 4 });
assert.ok(['too-dense', 'impossible'].includes(crowded.verdict), crowded.verdict);
assert.ok(crowded.suggestedBoard_mm[0] > 25 && crowded.suggestedBoard_mm[1] > 30, 'suggests a bigger board');
assert.ok(crowded.notes.some(n => /U1: wireless module/.test(n)), 'antenna note');
const huge = judgeFeasibility([{ ref: 'U1', footprint: 'X', w_mm: 50, h_mm: 10 }], { width_mm: 40, height_mm: 40 });
assert.equal(huge.verdict, 'impossible');
assert.match(huge.problems[0], /larger than the board: U1/);
const edges = judgeFeasibility(Array.from({ length: 12 }, (_, i) => ({ ref: `CN${i + 1}`, footprint: 'PH2', w_mm: 6, h_mm: 4.5 })), { width_mm: 20, height_mm: 20 });
assert.match(edges.problems.join(), /connectors need/, 'connector edge length checked');
console.log('feasibility ok');

// slot-region violations get their own hint (spare-project run)
{
  const { judgeRoute: jr } = await import('../src/check.js');
  const r = jr({ failedNets: [] }, [{ type: 'Safe Spacing', obj1: 'Track 1', obj2: 'Slot Region 07a8e41' }]);
  assert.ok(r.hints.some(h => /Slot Region violations/.test(h)), 'slot hint present');
  console.log('slot hint ok');
}
// places the DRC names for slot errors, nearby ones merged
assert.deepEqual(slotViolationPoints([
  { obj1: 'Track a', obj2: 'Slot Region x', x_mm: 9.04, y_mm: -9.05 }, { obj1: 'Track b', obj2: 'Slot Region x', x_mm: 9.1, y_mm: -9.1 },
  { obj1: 'Track c', obj2: 'Slot Region x', x_mm: 12, y_mm: -3 }, { obj1: 'Track d', obj2: 'Pad e', x_mm: 1, y_mm: 1 }, { obj1: 'Track f', obj2: 'Slot Region x' }]),
  [{ x_mm: 9.04, y_mm: -9.05 }, { x_mm: 12, y_mm: -3 }]);
assert.deepEqual(slotViolationPoints(undefined), []);
console.log('slot points ok');
{
  // C2: nets at the error points; pads count only for unconnected errors; kept nets are skipped; points without coordinates ignored
  const drc = [{ type: 'Safe Spacing', x_mm: 1, y_mm: 1 }, { type: 'Connection', x_mm: 5, y_mm: 5 }, { type: 'Rule' }];
  const near = [{ tracks: [{ net: 'SDA' }, { net: 'GND' }], pads: [{ net: 'U1_PAD' }] }, { pads: [{ net: 'VBUS' }], vias: [{ net: 'SCL' }] }];
  assert.deepEqual(netsToReroute(drc, near, ['GND']), { nets: ['SCL', 'SDA', 'VBUS'], points: 2, skipped: ['GND'] });
  assert.deepEqual(netsToReroute([], []).nets, []);
  console.log('nets to reroute ok');
}
{
  // #92: one supply spelled two ways on two pages
  const two = (a, b) => designCheck({ nets: [{ net: a, pins: ['U1-1', 'C1-1'] }, { net: b, pins: ['U2-1', 'C2-1'] }] }).findings.filter(f => f.rule === 'same rail, two names');
  assert.equal(two('+3V3', '3V3').length, 1);
  assert.equal(two('3.3V', '3V3').length, 1);
  assert.equal(two('5V', '5.0V').length, 1);
  assert.equal(two('3V3', '3V3_A').length, 0, 'a suffixed rail is a different rail');
  assert.equal(two('5V', '3V3').length, 0);
  assert.equal(two('BATT+', 'BATT-').length, 0);
  console.log('rail names ok');
}

