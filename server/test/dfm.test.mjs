import assert from 'node:assert/strict';
import { judgeDfm, limitsFr4, readDsnFacts } from '../src/dfm.js';
// limits, from the JLC DFM Checker's standards (FR4)
assert.deepEqual(limitsFr4(2, 1).viaHoleMm, [0.15, 6.3]);
assert.equal(limitsFr4(1, 1).viaHoleMm[0], 0.3);
assert.equal(limitsFr4(4, 1).trackMm, 0.09, '1 oz multilayer 0.09');
assert.equal(limitsFr4(2, 1).trackMm, 0.10, '1 oz double-sided 0.10');
assert.equal(limitsFr4(4, 2).trackMm, 0.15);
assert.deepEqual(limitsFr4(4).maxSizeMm, [663, 593]);
assert.deepEqual(limitsFr4(4).slotCopperMm, { width: 0.35, length: 0.7 });
assert.deepEqual(limitsFr4(2).slotCopperMm, { width: 0.5, length: 1.0 });

const dsn = `(PCB "p"
  (structure
    (boundary(path signal 0 0 0 0 2165.35 2165.35 2165.35 2165.35 0 0 0 )
    )
    (layer TopLayer
      (type signal)
    )
    (layer Inner1
      (type power)
    )
    (layer Inner2
      (type power)
    )
    (layer BottomLayer
      (type signal)
    )
  )
  (library
    (padstack via0
      (shape(circle TopLayer 24))
    )
    (padstack via1
      (shape(circle TopLayer 19.7))
    )
  )
  (wiring
    (wire(path TopLayer 9.84 1 1 2 2)
      (net A)
    )
    (wire(path TopLayer 10.05 1 1 2 2)
      (net B)
    )
  )
)`;
const facts = readDsnFacts(dsn);
assert.equal(facts.layers, 4);
assert.deepEqual(facts.sizeMm, [55, 55]);
assert.equal(facts.minTrackMm, 0.25);
assert.equal(facts.viaOuterMinMm, 0.5);
assert.equal(facts.tracks, 2);

const holes = { vias: [{ hole_mm: 0.3, pad_mm: 0.61 }, { hole_mm: 0.3, pad_mm: 0.5 }], pads: [{ w_mm: 3.2, h_mm: 3.2, plated: false }, { w_mm: 1.0, h_mm: 0.5, plated: true }] };
let r = judgeDfm({ ...facts }, holes);
const st = id => r.checks.find(c => c.id === id).status;
assert.equal(st('layers'), 'pass'); assert.equal(st('size'), 'pass'); assert.equal(st('track'), 'pass');
assert.equal(st('via-hole'), 'pass'); assert.equal(st('via-outer'), 'pass');
assert.equal(st('via-ring'), 'pass', '0.2 mm of ring is above the recommended 0.15');
assert.equal(st('slots'), 'pass', 'a 0.5 x 1.0 plated slot is fine on four layers; the round 3.2 mm hole is not a slot');
// failures: thin track, small via, bad slot, size, layers
r = judgeDfm({ layers: 2, sizeMm: [700, 40], minTrackMm: 0.08, tracks: 3 }, { vias: [{ hole_mm: 0.1, pad_mm: 0.18 }], pads: [{ w_mm: 0.4, h_mm: 0.8, plated: true }, { w_mm: 0.8, h_mm: 3, plated: false }] });
for (const id of ['size', 'track', 'via-hole', 'via-outer', 'via-ring', 'slots']) assert.equal(st(id), 'fail', id);
assert.match(r.checks.find(c => c.id === 'slots').value, /plated slot 0.4 x 0.8.*non-plated slot 0.8 x 3/);
// not-checked is never a pass
r = judgeDfm({ layers: 4, tracks: 0 });
assert.equal(st('size'), 'not-checked'); assert.equal(st('track'), 'not-checked'); assert.equal(st('via-hole'), 'not-checked'); assert.equal(st('annular'), 'not-checked');
assert.equal(r.summary.fail, 0);
assert.ok(r.summary.notChecked >= 6);
console.log('dfm ok');
// review F-27/F-28: finer than the standard minimum is a warning on 2 layers; round component holes are checked
{
  const base = { layers: 2, sizeMm: [50, 50], minTrackMm: 0.2, tracks: 5 };
  let r = judgeDfm(base, { vias: [{ hole_mm: 0.2, pad_mm: 0.45 }], pads: [] });
  assert.equal(r.checks.find(c => c.id === 'via-hole').status, 'warn', '0.2 mm via on 2 layers is below the standard 0.3 mm');
  r = judgeDfm(base, { vias: [{ hole_mm: 0.3, pad_mm: 0.6 }], pads: [] });
  assert.equal(r.checks.find(c => c.id === 'via-hole').status, 'pass');
  r = judgeDfm(base, { vias: [], pads: [{ w_mm: 0.15, h_mm: 0.15, plated: true }, { w_mm: 0.3, h_mm: 0.3, plated: false }, { w_mm: 1, h_mm: 1, plated: true }] });
  assert.equal(r.checks.find(c => c.id === 'round-holes').status, 'warn', 'a 0.15 mm plated and a 0.3 mm non-plated hole are below the standard');
  r = judgeDfm(base, { vias: [], pads: [{ w_mm: 1, h_mm: 1, plated: true }] });
  assert.equal(r.checks.find(c => c.id === 'round-holes').status, 'pass');
  // PTH annular ring + 2-layer surcharge track tier + DSN mm resolution
  r = judgeDfm({ layers: 2, sizeMm: [30, 30], minTrackMm: 0.11, tracks: 4 }, { vias: [], pads: [{ w_mm: 0.8, h_mm: 0.8, plated: true, pad_w_mm: 0.95, pad_h_mm: 0.95 }] });
  assert.equal(r.checks.find(c => c.id === 'track').status, 'warn', '0.11 mm on 2 layers is below standard 0.127 mm');
  assert.equal(r.checks.find(c => c.id === 'annular').status, 'fail', '0.15 mm pad-minus-hole fails 0.25 mm minimum');
  r = judgeDfm(base, { vias: [], pads: [{ w_mm: 0.8, h_mm: 0.8, plated: true, pad_w_mm: 1.4, pad_h_mm: 1.4 }] });
  assert.equal(r.checks.find(c => c.id === 'annular').status, 'pass');
  // a slot pad rotated against its hole (pad 1.2 x 2.2, hole 0.6 x 1.7 stored the other way round) is fine: short side against short side
  r = judgeDfm(base, { vias: [], pads: [{ w_mm: 1.7, h_mm: 0.6, plated: true, pad_w_mm: 1.2, pad_h_mm: 2.2 }] });
  assert.equal(r.checks.find(c => c.id === 'annular').status, 'pass', 'rotated slot pad is not a false annular failure');
  // impossible reading (copper 0.03 wide around a 0.6 drill): not a failure, not counted, named in the note
  r = judgeDfm(base, { vias: [], pads: [{ w_mm: 0.6, h_mm: 1.7, plated: true, pad_w_mm: 0.03, pad_h_mm: 1.6 }] });
  assert.equal(r.checks.find(c => c.id === 'annular').status, 'not-checked');
  assert.match(r.checks.find(c => c.id === 'annular').note, /smaller than their drill/);
  r = judgeDfm(base, { vias: [], pads: [{ w_mm: 0.6, h_mm: 1.7, plated: true, pad_w_mm: 0.03, pad_h_mm: 1.6 }, { w_mm: 0.8, h_mm: 0.8, plated: true, pad_w_mm: 0.95, pad_h_mm: 0.95 }] });
  assert.equal(r.checks.find(c => c.id === 'annular').status, 'fail', 'a real 0.15 mm ring is still found next to an unreadable pad');
  const mmDsn = readDsnFacts('(PCB "m" (resolution mm 1000) (structure (boundary (path signal 0 0 0 40 0 40 25 0 25 0 0)) (layer Top (type signal)) (layer Bot (type signal))) (wiring (wire (path Top 0.2 0 0 5 0))))');
  assert.deepEqual(mmDsn.sizeMm, [40, 25]);
  assert.equal(mmDsn.minTrackMm, 0.2);
}
console.log('dfm warn levels ok');