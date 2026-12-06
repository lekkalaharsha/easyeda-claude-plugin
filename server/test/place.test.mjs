import assert from 'node:assert/strict';
import { facingRotation, planPlacement, nearestFree } from '../src/place.js';

const board = { width_mm: 30, height_mm: 20 };
const parts = [
  { ref: 'J1', w_mm: 9, h_mm: 7 }, { ref: 'U1', w_mm: 6, h_mm: 6 }, { ref: 'ANT', w_mm: 12, h_mm: 4 },
  ...['C1', 'C2', 'C3', 'R1', 'R2'].map(ref => ({ ref, w_mm: 1.8, h_mm: 1 })),
  { ref: 'Y1', w_mm: 3.2, h_mm: 2.5 },
];
const box = (placements, size) => placements.map(p => { const s = size.find(x => x.ref === p.part); const sw = p.rotation % 180 === 90; return { part: p.part, x: p.x_mm, y: p.y_mm, w: sw ? s.h_mm : s.w_mm, h: sw ? s.w_mm : s.h_mm }; });
const overlap = (a, b) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 - 1e-6 && Math.abs(a.y - b.y) < (a.h + b.h) / 2 - 1e-6;

const plan = planPlacement({
  board, parts,
  anchors: [{ ref: 'J1', edge: 'top', along: 0.5 }, { ref: 'U1', edge: 'centre' }, { ref: 'ANT', edge: 'bottom', along: 0.5, overhang_mm: 2 }],
  clusters: ['C1', 'C2', 'C3'].map(ref => ({ ref, near: 'U1', side: 'right' })).concat(['R1', 'R2'].map(ref => ({ ref, near: 'U1', side: 'left', rotation: 90 }))),
});
assert.deepEqual(plan.unplaced, []);
assert.equal(plan.placements.length, parts.length, 'every part gets a place');
const b = box(plan.placements, parts);
for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) assert.ok(!overlap(b[i], b[j]), `${b[i].part} overlaps ${b[j].part}`);

const at = ref => plan.placements.find(p => p.part === ref);
assert.equal(at('J1').x_mm, 15, 'connector centred along the top edge');
assert.equal(at('J1').y_mm, -3.5, 'its top edge is on the board edge (y = 0)');
assert.equal(at('U1').x_mm, 15); assert.equal(at('U1').y_mm, -10);
assert.equal(at('ANT').y_mm, -20 - 2 + 2, 'antenna hangs 2 mm over the bottom edge: centre at -H - overhang + h/2');
assert.ok(at('C1').x_mm > at('U1').x_mm + 3, 'capacitors sit right of the IC');
assert.ok(at('R1').x_mm < at('U1').x_mm - 3, 'resistors sit left of the IC');
assert.equal(at('R1').rotation, 90);
// inside the board (anchor overhang excepted) and clear of each other by the gap
for (const r of b.filter(x => x.part !== 'ANT')) assert.ok(r.x - r.w / 2 >= 0.5 - 1e-6 && r.x + r.w / 2 <= 29.5 + 1e-6 && r.y + r.h / 2 <= -0.5 + 1e-6 + (r.part === 'J1' ? 0.5 : 0) && r.y - r.h / 2 >= -19.5 - 1e-6, `${r.part} on the board`);
for (const r of b.filter(x => /^[CR]/.test(x.part))) for (const q of b.filter(x => x.part !== r.part)) assert.ok(Math.abs(r.x - q.x) >= (r.w + q.w) / 2 + 0.3 - 1e-6 || Math.abs(r.y - q.y) >= (r.h + q.h) / 2 + 0.3 - 1e-6, `${r.part} keeps the gap to ${q.part}`);

// deterministic
assert.deepEqual(planPlacement({ board, parts, anchors: [{ ref: 'J1', edge: 'top' }] }), planPlacement({ board, parts, anchors: [{ ref: 'J1', edge: 'top' }] }));

// problems are reported, not hidden
let r = planPlacement({ board, parts, anchors: [{ ref: 'NOPE', edge: 'top' }, { ref: 'J1', edge: 'left' }, { ref: 'U1', x_mm: 4, y_mm: -8 }] });
assert.ok(r.warnings.some(w => /NOPE.*no size/.test(w)) && r.unplaced.includes('NOPE'));
assert.ok(r.warnings.some(w => /overlaps another anchor/.test(w)), 'two anchors on the same spot');
r = planPlacement({ board, parts, clusters: [{ ref: 'C1', near: 'U9', side: 'left' }] });
assert.ok(r.unplaced.includes('C1') && r.warnings.some(w => /U9 is not placed/.test(w)));
// a board too small: the part that cannot fit is named
r = planPlacement({ board: { width_mm: 8, height_mm: 8 }, parts: [{ ref: 'BIG', w_mm: 20, h_mm: 20 }, { ref: 'S', w_mm: 2, h_mm: 2 }] });
assert.deepEqual(r.unplaced, ['BIG']); assert.ok(r.placements.some(p => p.part === 'S'));
assert.throws(() => planPlacement({ board: { width_mm: 0, height_mm: 5 } }), /board needs/);
assert.equal(nearestFree(1, -1, 50, 50, [], board, 0.3, 0.5), undefined);
// a connector whose origin is not the middle of its box (origin at the pads): the box is placed, the origin follows
{
  const conn = { ref: 'J', w_mm: 9, h_mm: 8, off_x_mm: 0, off_y_mm: 3, rot0: 0 }; // the box middle is 3 mm above the origin
  const p = planPlacement({ board, parts: [conn], anchors: [{ ref: 'J', edge: 'top', along: 0.5 }] }).placements[0];
  assert.equal(p.y_mm, -4 - 3, 'box top on the edge (middle at -4), origin 3 mm below the middle');
  // turned a quarter: the offset turns with it (middle 3 mm above becomes 3 mm to the left or right), and the box swaps its sides
  const q = planPlacement({ board, parts: [conn], anchors: [{ ref: 'J', edge: 'top', along: 0.5, rotation: 90 }] }).placements[0];
  assert.equal(q.y_mm, -4.5, 'turned: box is 9 high, middle at -4.5'); assert.equal(Math.abs(q.x_mm - 15), 3);
  // an explicit origin is the part origin, as in easyeda_pcb_place
  const e = planPlacement({ board, parts: [conn], anchors: [{ ref: 'J', x_mm: 10, y_mm: -10 }] }).placements[0];
  assert.deepEqual([e.x_mm, e.y_mm], [10, -10]);
}
// a footprint already turned 90 degrees on the board: its measured box is the turned one, so asking for 90 again must not swap it twice
{
  const turned = { ref: 'R', w_mm: 1, h_mm: 4, rot0: 90 };
  const same = planPlacement({ board, parts: [turned], anchors: [{ ref: 'R', edge: 'top', along: 0.5, rotation: 90 }] }).placements[0];
  assert.equal(same.y_mm, -2, 'box stays 4 mm high at the rotation it was measured at');
  const back = planPlacement({ board, parts: [turned], anchors: [{ ref: 'R', edge: 'top', along: 0.5, rotation: 0 }] }).placements[0];
  assert.equal(back.y_mm, -0.5, 'turned back to 0: the box is 1 mm high');
}
console.log('place ok');
{
  // a connector: pads at the origin, body (and mouth) 2.5 mm further along +y at rotation 0
  const usb = { ref: 'USB1', w_mm: 9, h_mm: 7, off_x_mm: 0, off_y_mm: 2.5, rot0: 0, pad_x_mm: 0, pad_y_mm: 0 };
  assert.equal(facingRotation(usb, 'top'), 0);
  assert.equal(facingRotation(usb, 'left'), 90);
  assert.equal(facingRotation(usb, 'bottom'), 180);
  assert.equal(facingRotation(usb, 'right'), 270);
  assert.equal(facingRotation({ ...usb, rot0: 90 }, 'top'), 90, 'measured at 90 degrees: the answer is an absolute rotation');
  assert.equal(facingRotation({ ...usb, pad_x_mm: undefined }, 'left'), undefined, 'no pad data: no guess');
  assert.equal(facingRotation({ ...usb, off_y_mm: 0.2 }, 'left'), undefined, 'symmetrical part: no guess');
  const board = { width_mm: 30, height_mm: 20 };
  const auto = planPlacement({ board, parts: [usb], anchors: [{ ref: 'USB1', edge: 'left', along: 0.5 }] });
  assert.equal(auto.placements[0].rotation, 90);
  assert.ok(auto.warnings.some(w => /faces the left edge/.test(w)), 'the automatic turn is announced');
  const manual = planPlacement({ board, parts: [usb], anchors: [{ ref: 'USB1', edge: 'left', along: 0.5, rotation: 270 }] });
  assert.equal(manual.placements[0].rotation, 270, 'an explicit rotation is respected');
  console.log('place facing ok');
}
{
  // a decoupling capacitor lines up with the supply pin it shares a net with, not with the middle of the IC
  const board = { width_mm: 30, height_mm: 20 };
  const u = { ref: 'U1', w_mm: 3.2, h_mm: 3.4, off_x_mm: 0, off_y_mm: 0, rot0: 0, pins: [{ n: '1', net: 'VIN', dx_mm: -0.95, dy_mm: -1.3 }, { n: '2', net: 'GND', dx_mm: 0, dy_mm: -1.3 }, { n: '5', net: '3V3', dx_mm: -0.95, dy_mm: 1.3 }] };
  const c = { ref: 'C1', w_mm: 1.6, h_mm: 0.9, off_x_mm: 0, off_y_mm: 0, rot0: 0, pins: [{ n: '1', net: 'VIN', dx_mm: -0.75, dy_mm: 0 }, { n: '2', net: 'GND', dx_mm: 0.75, dy_mm: 0 }] };
  const plan = planPlacement({ board, parts: [u, c], anchors: [{ ref: 'U1', edge: 'centre' }], clusters: [{ ref: 'C1', near: 'U1', side: 'left' }] });
  const cy = plan.placements.find(p => p.part === 'C1').y_mm, uy = plan.placements.find(p => p.part === 'U1').y_mm;
  assert.ok(Math.abs(cy - (uy - 1.3)) < 0.6, `C1 sits level with pin 1 (VIN), not the IC middle: ${cy} vs ${uy - 1.3}`);
  // without pin data the old rule (middle of the side) stays
  const old = planPlacement({ board, parts: [{ ...u, pins: undefined }, { ...c, pins: undefined }], anchors: [{ ref: 'U1', edge: 'centre' }], clusters: [{ ref: 'C1', near: 'U1', side: 'left' }] });
  assert.equal(old.placements.find(p => p.part === 'C1').y_mm, old.placements.find(p => p.part === 'U1').y_mm);
  // a 45 degree part takes the room of its turned box, not of the unturned one
  const r45 = planPlacement({ board, parts: [{ ref: 'X', w_mm: 10, h_mm: 2, rot0: 0 }], anchors: [{ ref: 'X', edge: 'top', along: 0.5, rotation: 45 }] });
  assert.ok(Math.abs(r45.placements[0].y_mm + (10 * Math.SQRT1_2 + 2 * Math.SQRT1_2) / 2) < 0.01, 'top edge anchor uses the turned height');
  console.log('place pins ok');
}
