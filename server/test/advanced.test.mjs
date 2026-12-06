import assert from 'node:assert/strict';
import { calc } from '../src/calc.js';
import { checkPinout, judgeDecoupling, judgeDiffPairs } from '../src/advanced.js';

// IPC-2141 microstrip: 0.35 mm over 0.2 mm FR4 (er 4.4), 35 um copper is about 48 ohm; coupled at 0.2 mm about 79 ohm
const z = calc('microstrip', { width_mm: 0.35, height_mm: 0.2 });
assert.ok(Math.abs(z.z0_ohm - 48.2) < 0.5, `z0 ${z.z0_ohm}`);
const dz = calc('diff_pair', { width_mm: 0.35, height_mm: 0.2, gap_mm: 0.2 });
assert.ok(Math.abs(dz.zdiff_ohm - 78.7) < 1, `zdiff ${dz.zdiff_ohm}`);

// decoupling placement (seen live: capacitors under an MCU with the supply pad facing away from the pin)
const pad = (p, net, x, y) => ({ pad: p, net, at: [x, y] });
const ic = pad('U2-11', '3V3', 28, -37.5);
const cap = (ref, powerY, gndY, x = 28) => [pad(`${ref}-1`, '3V3', x, powerY), pad(`${ref}-2`, 'GND', x, gndY)];
assert.deepEqual(judgeDecoupling([ic, ...cap('C7', -39.4, -40.2)]).findings, [], 'supply pad faces the pin');
const back = judgeDecoupling([ic, ...cap('C7', -40.2, -39.4)]).findings;
assert.equal(back[0].rule, 'cap-backwards'); assert.equal(back[0].where, 'C7');
assert.equal(judgeDecoupling([ic, ...cap('C8', -45, -46)]).findings[0].rule, 'cap-far');
assert.equal(judgeDecoupling([ic, ...cap('C9', -39.4, -40.2)]).checked, 1);
assert.equal(judgeDecoupling([pad('R1-1', '3V3', 0, 0), pad('R1-2', 'GND', 1, 0)]).checked, 0, 'only capacitors');

// differential pairs: routed length per net and the skew between the two
const seg = (net, a, b) => ({ net, from: a, to: b });
const d = judgeDiffPairs([seg('USB_DP', [0, 0], [10, 0]), seg('USB_DM', [0, 1], [10, 1]), seg('USB_DM', [10, 1], [10, 5])], { max_skew_mm: 2 });
assert.deepEqual(d.pairs[0], { pair: 'USB_D', p: 'USB_DP', n: 'USB_DM', p_mm: 10, n_mm: 14, skew_mm: 4, ok: false });
assert.equal(judgeDiffPairs([seg('CAN_P', [0, 0], [5, 0]), seg('CAN_N', [0, 1], [5, 1])]).pairs[0].ok, true);
assert.equal(judgeDiffPairs([seg('USB_DP', [0, 0], [1, 0])]).pairs[0].ok, false, 'one side unrouted is not ok');
assert.deepEqual(judgeDiffPairs([seg('SDA', [0, 0], [1, 0])]).pairs, []);

// symbol pins against a datasheet table
const sym = [{ number: '1', name: 'EN' }, { number: '2', name: 'GND' }, { number: '3', name: 'SW' }, { number: '4', name: 'VIN' }, { number: '5', name: 'FB' }];
assert.equal(checkPinout(sym, [{ pin: 1, name: 'EN' }, { pin: 2, name: 'GND' }, { pin: 3, name: 'SW' }, { pin: 4, name: 'VIN' }, { pin: 5, name: 'FB' }]).ok, true);
const bad = checkPinout(sym, [{ pin: 1, name: 'FB' }, { pin: 2, name: 'GND' }, { pin: 6, name: 'PG' }]);
assert.equal(bad.ok, false);
assert.deepEqual(bad.mismatched, [{ pin: '1', symbol: 'EN', datasheet: 'FB' }]);
assert.deepEqual(bad.missingInSymbol, ['6']);
assert.deepEqual(bad.notInTable, ['3', '4', '5']);
// decorated symbol names still match
assert.equal(checkPinout([{ number: '13', name: 'PH1-OSC_OUT' }, { number: '72', name: 'PA13(JTMS-SWDIO)' }], [{ pin: 13, name: 'PH1' }, { pin: 72, name: 'PA13' }]).ok, true);
assert.equal(checkPinout([{ number: '1', name: 'PA1' }], [{ pin: 1, name: 'PA13' }]).ok, false, 'PA1 is not PA13');
console.log('advanced ok');

// differential pairs by net name (task #87)
{
  const { findDiffPairs } = await import('../src/advanced.js');
  const nets = ['USB_DP', 'USB_DM', 'TX_P', 'TX_N', 'CLK+', 'CLK-', 'SDA', 'SCL', 'PWM1', 'GND', 'HSE_IN', 'PA', 'PB', 'ONLYP_P'];
  const pairs = findDiffPairs(nets);
  assert.deepEqual(pairs.map(p => [p.positive, p.negative]), [['CLK+', 'CLK-'], ['TX_P', 'TX_N'], ['USB_DP', 'USB_DM']]);
  assert.equal(pairs.find(p => p.positive === 'USB_DP').name, 'USB_pair');
  assert.deepEqual(findDiffPairs(['SDA', 'SCL', 'PWM1', 'PWM2']), [], 'ordinary signals are not pairs');
  assert.deepEqual(findDiffPairs(['USB_DP']), [], 'both nets must exist');
  console.log('diff pair detection ok');
}

// net length report (task #90)
{
  const { netReport } = await import('../src/advanced.js');
  const r = netReport({
    tracks: [{ net: 'USB_DP', layer: 'top', width_mm: 0.254, from: [0, 0], to: [3, 4] }, { net: 'USB_DP', layer: 'bottom', width_mm: 0.254, from: [3, 4], to: [3, 14] }, { net: 'USB_DM', layer: 'top', width_mm: 0.254, from: [0, 0], to: [6, 8] }, { net: 'A,B', layer: 'top', width_mm: 0.2, from: [0, 0], to: [1, 0] }, { layer: 'top', from: [0, 0], to: [1, 1] }],
    vias: [{ net: 'USB_DP' }, { net: 'USB_DP' }, { net: 'USB_DM' }],
  });
  assert.deepEqual(r.nets.map(n => n.net), ['USB_DP', 'USB_DM', 'A,B'], 'longest first; a track without a net is ignored');
  assert.equal(r.nets[0].length_mm, 15); assert.equal(r.nets[0].vias, 2); assert.equal(r.nets[0].layers, 'bottom+top');
  assert.deepEqual(r.pairs.map(p => [p.pair, p.p_mm, p.n_mm, p.skew_mm]), [['USB_pair', 15, 10, 5]]);
  assert.match(r.csv, /^Net,Segments,Length\(mm\),Length\(mil\),Vias,Layers,Widths\(mm\)\n/);
  assert.match(r.csv, /"A,B",1,1,39\.37,0,top,0\.2\n/, 'a comma in a net name is quoted');
  assert.match(r.csv, /Differential pair,Positive,Negative.*\nUSB_pair,USB_DP,USB_DM,15,10,5,2,1\n$/s);
  console.log('net report ok');
}
// review F-08: a net named like a formula must not run in a spreadsheet
{
  const { netReport: nr } = await import('../src/advanced.js');
  const out = nr({ tracks: [{ net: '=HYPERLINK("http://x","y")', layer: 'top', from: [0, 0], to: [1, 0], width_mm: 0.2 }], vias: [] });
  assert.ok(out.csv.includes(`"'=HYPERLINK(""http://x"",""y"")"`) || out.csv.includes("'=HYPERLINK"), 'formula text is prefixed with a quote');
  assert.ok(!/^=HYPERLINK|,=HYPERLINK/m.test(out.csv), 'no cell starts with =');
}
console.log('csv formula ok');

// Layout & SI/PI integrity checks: opposite-layer decoupling, missing GND via, diff-pair return via, dead island, EPAD vias, via-in-pad, crystal
{
  const { judgeLayoutIntegrity } = await import('../src/advanced.js');
  const dec = judgeDecoupling(
    [{ pad: 'U1-1', net: '3V3', layer: 'top', at: [10, 10] }, { pad: 'C1-1', net: '3V3', layer: 'bottom', at: [10.5, 10] }, { pad: 'C1-2', net: 'GND', layer: 'bottom', at: [11.5, 10] }],
    { vias: [{ net: 'GND', at: [20, 20] }] },
  );
  assert.ok(dec.findings.some(f => f.rule === 'cap-opposite-layer'), 'opposite-layer cap without power via');
  assert.ok(dec.findings.some(f => f.rule === 'cap-gnd-via'), 'cap without local GND via');

  const dp = judgeDiffPairs(
    [{ net: 'USB_DP', from: [0, 0], to: [5, 0] }, { net: 'USB_DM', from: [0, 0.2], to: [5, 0.2] }],
    { vias: [{ net: 'USB_DP', at: [2.5, 0] }, { net: 'GND', at: [15, 15] }] },
  );
  assert.ok(dp.findings?.some(f => f.rule === 'diff-return-via'), 'diff pair via missing nearby GND return via');

  const li = judgeLayoutIntegrity({
    fills: [{ layer: 'top', pour: 'P1', island: 'isl-2', main: false, outlineNear_mm: [[5, -5]] }],
    pads: [
      { pad: 'U1-9', net: 'GND', layer: 'top', at: [20, -20], size_mm: [3, 3] },
      { pad: 'R1-1', net: 'SIG', layer: 'top', at: [5, -5], size_mm: [0.8, 0.8] },
      { pad: 'X1-1', net: 'HSE_IN', layer: 'top', at: [40, -40], size_mm: [1, 1] },
      { pad: 'X1-2', net: 'HSE_OUT', layer: 'top', at: [42, -40], size_mm: [1, 1] },
      { pad: 'U1-1', net: '3V3', layer: 'top', at: [18, -20], size_mm: [0.5, 1] },
    ],
    vias: [{ net: 'SIG', at: [5, -5] }],
    tracks: [{ net: 'PWM1', layer: 'top', from: [39, -40], to: [43, -40] }],
  });
  for (const rule of ['dead-copper-island', 'epad-no-vias', 'via-in-smd-pad', 'crystal-far', 'crystal-crosstalk'])
    assert.ok(li.findings.some(f => f.rule === rule), `missing layout rule ${rule}`);
  console.log('layout integrity rules ok');
}