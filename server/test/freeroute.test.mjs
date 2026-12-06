import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addPlanes, describeDsn, fitClearance, keepFromEdge, keepFromHoles, routerCommand, selectHoleKeepouts, protectWiring } from '../src/freeroute.js';
const dsn = '(pcb x (structure (layer TopLayer (type signal)) (layer Inner1 (type power)) (boundary (path pcb 0 0 0 55 0)) (plane GND (polygon Inner1 0)) (keepout "" (circle TopLayer 1)))\n (wiring (wire (path TopLayer 10 0 0 1 1)) (wire (path TopLayer 10 0 0 1 1)) (via V 1 1)))';
assert.deepEqual(describeDsn(dsn), { layers: [{ name: 'TopLayer', type: 'signal' }, { name: 'Inner1', type: 'power' }], boundary: '(boundary (path pcb 0 0 0 55 0)', planes: 1, keepouts: 1, wires: 2, vias: 1 });
const empty = mkdtempSync(join(tmpdir(), 'fr-none-'));
assert.throws(() => routerCommand({}, 'a.dsn', 'a.ses', 60, empty), /FREEROUTING_JAR/);
// no environment variables: use the copy in ~/tools/freerouting (newest jar, bundled java if present)
const home = mkdtempSync(join(tmpdir(), 'fr-home-'));
const bin = join(home, 'tools', 'freerouting', 'java', 'jre-25', 'bin');
mkdirSync(bin, { recursive: true });
const exe = join(bin, process.platform === 'win32' ? 'java.exe' : 'java');
writeFileSync(exe, '');
for (const n of ['freerouting-2.6.0.jar', 'freerouting-2.10.0.jar', 'notes.txt']) writeFileSync(join(home, 'tools', 'freerouting', n), '');
const [cmd, args] = routerCommand({}, 'a', 'b', 5, home);
assert.equal(cmd, exe);
assert.equal(args[1], join(home, 'tools', 'freerouting', 'freerouting-2.10.0.jar'), 'newest version by number');
assert.equal(routerCommand({ FREEROUTING_JAR: 'mine.jar' }, 'a', 'b', 5, home)[1][1], 'mine.jar', 'the variable wins');
assert.deepEqual(routerCommand({ FREEROUTING_JAR: 'C:/x/freerouting.jar' }, 'a.dsn', 'a.ses', 60, empty), ['java', ['-jar', 'C:/x/freerouting.jar', '--gui.enabled=false', '-de', 'a.dsn', '-do', 'a.ses', '--router.autorouter.max_passes=60']]);
assert.equal(routerCommand({ FREEROUTING_JAR: 'f.jar', FREEROUTING_JAVA: 'C:/jdk/bin/java.exe' }, 'a', 'b', 5)[0], 'C:/jdk/bin/java.exe');
// EasyEDA writes "(wire(path" without a space and exports inner planes as plain signal layers
assert.equal(describeDsn('(wiring (wire(path TopLayer 9 0 0 1 1)\n (net A)) (grid wire   0.25))').wires, 1);
const easy = `(PCB "p"
  (structure
    (boundary(path signal 0 0 0 0 2000 2000 2000 2000 0 0 0 )
    )
    (layer TopLayer
      (type signal)
    )
    (layer Inner1
      (type signal)
    )
    (layer Inner2
      (type signal)
    )
    (layer BottomLayer
      (type signal)
    )
  )
  (network
    (net GND
      (pins a-1)
    )
    (net 3V3
      (pins a-2)
    )
  )
)`;
const planed = addPlanes(easy, { Inner1: 'GND', Inner2: '3V3' });
assert.deepEqual(describeDsn(planed).layers.map(l => l.type), ['signal', 'power', 'power', 'signal']);
assert.equal(describeDsn(planed).planes, 2);
assert.ok(planed.includes('(plane GND (polygon Inner1 0 20 20 1980 20 1980 1980 20 1980 20 20))'), planed);
assert.ok(planed.indexOf('(plane') > planed.lastIndexOf('(layer '), 'planes come after the layers');
assert.equal(addPlanes(easy, {}), easy);
assert.throws(() => addPlanes(easy, { Inner1: 'NOPE' }), /no net NOPE/);
assert.throws(() => addPlanes(easy, { TopLayer: 'GND' }), /inner layer/);
assert.throws(() => addPlanes(easy, { Inner9: 'GND' }), /inner layer/);
// EasyEDA gives nets less clearance than its own DRC wants near pads (live: 311 errors from 4.02 vs 6.03 mil)
const tight = '(structure (rule(clear 6.03)) (rule(clear 6.03 (type smd_smd)))) (network (class A (rule (width 10) (clearance 4.02))) (class B (rule (clearance 20))))';
assert.equal(fitClearance(tight), '(structure (rule(clear 6.13)) (rule(clear 6.13 (type smd_smd)))) (network (class A (rule (width 10) (clearance 6.13))) (class B (rule (clearance 20))))');
assert.equal(fitClearance('(pcb)'), '(pcb)');
// edge keepout: 0.3 mm = 11.81 mil, minus the 6.13 mil the router already keeps = 5.68 mil strips on each signal layer
const edged = keepFromEdge(planed.replace('(structure', '(structure (rule(clear 6.13))'), 0.3);
assert.equal(describeDsn(edged).keepouts, 8, '2 signal layers x 4 edges (the planes are power layers)');
assert.ok(edged.includes('(keepout "" (rect TopLayer 0 0 2000 5.68))'), edged);
assert.ok(edged.indexOf('(keepout') > edged.lastIndexOf('(layer '), 'keepouts come after the layers');
assert.equal(keepFromEdge(planed, 0.1), planed, 'a distance the router already keeps adds nothing');
assert.throws(() => keepFromEdge('(structure (layer A (type signal)))', 0.3), /no board outline/);
// connector pegs: 0.7 mm hole at (5.3, -11.1) on a 2000 mil high board, router clearance 6.13 mil, edge 0.3 mm
const holed = keepFromHoles(planed.replace('(structure', '(structure (rule(clear 6.13))'), [{ x_mm: 5.3, y_mm: -11.1, hole_mm: 0.7 }]);
assert.equal(describeDsn(holed).keepouts, 2, 'one hole on each signal layer');
assert.ok(holed.includes('(keepout "" (circle TopLayer 38.92 208.66 1562.99))'), holed);
assert.equal(keepFromHoles(planed, []), planed);
// slots read from the board: an upright slot (0.6 x 1.6 mm) becomes a rectangle, a turned one swaps its sides, an odd angle a circle
const withRule = planed.replace('(structure', '(structure (rule(clear 6.13))');
const slotA = keepFromHoles(withRule, [{ x_mm: 5, y_mm: -10, w_mm: 0.6, h_mm: 1.6, rotation: 0 }]);
assert.equal(describeDsn(slotA).keepouts, 2);
assert.ok(/\(keepout "" \(rect TopLayer [\d.]+ [\d.]+ [\d.]+ [\d.]+\)\)/.test(slotA), slotA);
const rectOf = t => t.match(/\(rect TopLayer ([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+)\)/).slice(1).map(Number);
const [a0, b0, a1, b1] = rectOf(slotA), [c0, d0, c1, d1] = rectOf(keepFromHoles(withRule, [{ x_mm: 5, y_mm: -10, w_mm: 0.6, h_mm: 1.6, rotation: 90 }]));
assert.ok(Math.abs((a1 - a0) - (d1 - d0)) < 0.02 && Math.abs((b1 - b0) - (c1 - c0)) < 0.02 && (a1 - a0) < (b1 - b0), 'a quarter turn swaps width and height');
assert.ok(keepFromHoles(withRule, [{ x_mm: 5, y_mm: -10, w_mm: 0.6, h_mm: 1.6, rotation: 33 }]).includes('(circle TopLayer'), 'slot at an odd angle: circle around it');
assert.ok(keepFromHoles(withRule, [{ x_mm: 5, y_mm: -10, w_mm: 1, h_mm: 1, rotation: 0 }]).includes('(circle TopLayer'), 'round hole');
// only holes of pads without a net get keep-outs: a keep-out over a wired pad would cut it off
{
  const { keep, skipped } = selectHoleKeepouts([{ net: '' }, { net: 'GND' }, { net: ' ' }, {}]);
  assert.equal(keep.length, 3); assert.equal(skipped.length, 1);
  assert.deepEqual(selectHoleKeepouts(undefined), { keep: [], skipped: [] });
}
// router options: optimizer off, thread count
{
  const base = routerCommand({ FREEROUTING_JAR: 'f.jar' }, 'a.dsn', 'a.ses', 60, empty)[1];
  assert.ok(!base.includes('--router.optimizer.enabled=false'), 'full optimisation is the default');
  const quick = routerCommand({ FREEROUTING_JAR: 'f.jar' }, 'a.dsn', 'a.ses', 60, empty, { optimize: false, threads: 4 })[1];
  assert.ok(quick.includes('--router.optimizer.enabled=false'));
  assert.deepEqual(quick.slice(quick.indexOf('-mt'), quick.indexOf('-mt') + 2), ['-mt', '4']);
  assert.ok(!routerCommand({ FREEROUTING_JAR: 'f.jar' }, 'a', 'b', 5, empty, { threads: 0 })[1].includes('-mt'), 'a zero thread count is ignored');
}
// minimum FreeRouting version (research 2026-12-06: releases before 2.2.3 fail on more than two layers)
{
  for (const bad of ['freerouting-2.1.0.jar', 'freerouting-1.9.0.jar', 'C:/x/freerouting-2.2.2.jar']) assert.throws(() => routerCommand({ FREEROUTING_JAR: bad }, 'a', 'b', 5, empty), /2\.2\.3 or newer/, bad);
  for (const ok of ['freerouting-2.2.3.jar', 'freerouting-2.6.0.jar', 'freerouting-10.0.1.jar', 'mine.jar', 'freerouting.jar']) assert.doesNotThrow(() => routerCommand({ FREEROUTING_JAR: ok }, 'a', 'b', 5, empty), ok);
}
console.log('freeroute ok');

// router status and cancel (gap G2): a sleeping fake router that never writes a session
{
  const { cancelRouter, routerStatus, runRouter } = await import('../src/freeroute.js');
  const { writeFileSync: w, mkdtempSync: mk } = await import('node:fs');
  const dir = mk(join(tmpdir(), 'fr-cancel-'));
  const sleeper = join(dir, 'sleeper.js');
  w(sleeper, 'setTimeout(() => {}, 60000);');
  assert.deepEqual(routerStatus(), { running: false });
  assert.equal(cancelRouter(), false, 'nothing to cancel');
  const run = runRouter(join(dir, 'a.dsn'), join(dir, 'a.ses'), 1, 60000, { FREEROUTING_JAR: sleeper });
  assert.equal(routerStatus().running, true);
  await assert.rejects(runRouter('x', 'y', 1, 1000, { FREEROUTING_JAR: sleeper }), /already in progress/);
  assert.equal(cancelRouter(), true);
  await assert.rejects(run, /cancelled, nothing was imported/);
  assert.equal(routerStatus().running, false);
  console.log('router status and cancel ok');
}
// review 2026-12-06 F-29: one typed or class rule with a big clearance must not raise every other clearance
{
  const dsn = '(structure (rule(clear 6.13)) (rule(clear 6.13 (type default_smd))) (rule(clear 16 (type smd_smd)))) (class a (rule (clearance 4.02)))';
  const out = fitClearance(dsn);
  assert.match(out, /\(clearance 6\.23\)/, 'net clearance raised to the plain board rule plus the margin, not to 16');
  assert.match(out, /\(clear 16 \(type smd_smd\)/, 'the typed rule stays as it is');
  // F-37: the version is read from the file name, two-part versions count, a folder name does not
  const empty2 = mkdtempSync(join(tmpdir(), 'fr-'));
  assert.doesNotThrow(() => routerCommand({ FREEROUTING_JAR: 'C:\\tools\\v1.0.0\\freerouting-2.6.0.jar' }, 'a', 'b', 5, empty2));
  assert.throws(() => routerCommand({ FREEROUTING_JAR: 'freerouting-2.1.jar' }, 'a', 'b', 5, empty2), /too old/);
}
console.log('router clearance and version ok');
{
  // C3: existing wires and vias are marked protected, their old type dropped; nothing outside wiring changes
  const dsn = '(pcb x (structure (layer Top (type signal))) (network (net A)) (wiring (wire (path Top 200 0 0 100 0) (net A) (type route)) (via "Via[0-1]" 100 0 (net A)) (wire (path Top 200 100 0 100 50)(net B))))';
  const r = protectWiring(dsn);
  assert.equal(r.kept, 3);
  assert.equal((r.text.match(/\(type protect\)/g) ?? []).length, 3);
  assert.ok(!/type route/.test(r.text), 'old type removed');
  assert.ok(r.text.includes('(layer Top (type signal))'), 'layer types untouched');
  assert.equal(r.text.split('(').length, r.text.split(')').length, 'brackets balanced');
  assert.equal(r.text.split('(').length, dsn.split('(').length + 2, 'one (type) dropped, three added');
  assert.deepEqual(protectWiring('(pcb y (structure))'), { text: '(pcb y (structure))', kept: 0 });
  console.log('protect wiring ok');
}

