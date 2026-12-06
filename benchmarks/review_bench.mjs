// Planted-mistake benchmark for easyeda_review (TASK #51). node benchmarks/review_bench.mjs [--json]
// A small STM32F405 board that should be clean, then one mistake per case. A mistake counts as caught only if a finding
// appears that the clean board does not have, at one of the places the mistake touches. Findings on the clean board are
// false alarms. LIMIT: the board and mistakes are written by this project, so the score flatters the rules; it is a
// regression number, not a claim about real boards.
import { reviewDesign } from '../server/src/engine.js';

const DP = 'U1-45 STM32F405RGT6-PA12 Passive', DM = 'U1-44 STM32F405RGT6-PA11 Passive';
const P = (designator, name, extra = {}) => ({ designator, name, footprint: '', otherProperty: { Value: name, ...extra } });
const clean = () => ({
  parts: [P('U1', 'STM32F405RGT6'), P('U2', 'AP2112K-3.3 LDO'), P('U3', 'BMP388'), P('J1', 'TYPE-C 16PIN'), P('D1', 'USBLC6-2SC6'),
    P('X1', '8MHz', { 'Load Capacitance': '20pF' }), P('C1', '10uF'), P('C2', '10uF'), P('C3', '100nF'), P('C4', '100nF'), P('C5', '100nF'),
    P('C6', '2.2uF'), P('C7', '100nF'), P('C14', '30pF'), P('C15', '30pF'), P('R1', '5.1k'), P('R2', '5.1k'), P('R3', '4.7k'), P('R4', '4.7k'),
    P('R5', '1k'), P('R6', '10k'), P('R7', '1k'), P('R8', '10k'), P('LED1', 'red LED'), P('Q1', 'MMBT3904'), P('J2', 'SWD header'), P('H1', 'buzzer header')],
  nets: {
    VBUS: ['J1-A4', 'U2-1', 'U2-3', 'C1-1', 'D1-5'],
    '3V3': ['U2-5', 'C2-1', 'C3-1', 'C4-1', 'C5-1', 'U1-19', 'U1-32', 'U1-1', 'U3-1', 'R3-2', 'R4-2', 'J2-1', 'H1-1'],
    GND: ['J1-A1', 'U2-2', 'U1-18', 'U3-3', 'D1-2', 'C1-2', 'C2-2', 'C3-2', 'C4-2', 'C5-2', 'C6-2', 'C7-2', 'C14-2', 'C15-2', 'R1-2', 'R2-2', 'R6-2', 'R8-2', 'LED1-2', 'Q1-2', 'J2-4', 'X1-2'],
    CC1: ['J1-A5', 'R1-1'], CC2: ['J1-B5', 'R2-1'],
    USB_DP: ['J1-A6', 'D1-1', DP], USB_DM: ['J1-A7', 'D1-3', DM],
    HSE_IN: ['U1-5', 'X1-1', 'C14-1'], HSE_OUT: ['U1-6', 'X1-3', 'C15-1'],
    VCAP1: ['U1-31', 'C6-1'], NRST: ['U1-7', 'C7-1'], BOOT0: ['U1-60', 'R6-1'],
    I2C1_SCL: ['U1-58', 'U3-2', 'R3-1'], I2C1_SDA: ['U1-59', 'U3-4', 'R4-1'],
    LED_CTL: ['U1-11', 'R5-1'], LED_A: ['R5-2', 'LED1-1'],
    BUZZER: ['U1-2', 'R7-1'], BUZ_B: ['R7-2', 'Q1-1', 'R8-1'], BUZ_N: ['Q1-3', 'H1-2'],
    SWDIO: ['U1-46', 'J2-2'], SWCLK: ['U1-49', 'J2-3'],
  },
});

const drop = (b, ...refs) => { b.parts = b.parts.filter(p => !refs.includes(p.designator)); for (const k of Object.keys(b.nets)) b.nets[k] = b.nets[k].filter(x => !refs.includes(x.split('-')[0])); };
const set = (b, ref, v) => { const p = b.parts.find(x => x.designator === ref); p.name = v; p.otherProperty.Value = v; };
const move = (b, pin, from, to) => { b.nets[from] = b.nets[from].filter(x => x !== pin); (b.nets[to] ??= []).push(pin); };

// [name, places a correct finding may name, mutation]
export const CASES = [
  ['no capacitors on the 3V3 rail', ['3V3', 'U2'], b => drop(b, 'C2', 'C3', 'C4', 'C5')],
  ['regulator input capacitor missing', ['VBUS', 'U2'], b => drop(b, 'C1')],
  ['crystal capacitors too small', ['C14', 'C15'], b => { set(b, 'C14', '20pF'); set(b, 'C15', '20pF'); }],
  ['I2C pull-up missing', ['I2C1_SCL'], b => drop(b, 'R3')],
  ['CC pins joined', ['J1', 'CC1'], b => { b.nets.CC1.push('J1-B5'); delete b.nets.CC2; drop(b, 'R2'); }],
  ['CC pull-down missing', ['CC2', 'J1'], b => drop(b, 'R2')],
  ['CC resistor wrong value', ['CC1', 'R1'], b => set(b, 'R1', '51k')],
  ['LED without resistor', ['LED1'], b => { drop(b, 'R5'); move(b, 'LED1-1', 'LED_A', 'LED_CTL'); }],
  ['BOOT0 floating', ['BOOT0', 'U1'], b => drop(b, 'R6')],
  ['core regulator capacitor missing', ['VCAP1', 'U1'], b => drop(b, 'C6')],
  ['transistor drive with no pull-down', ['BUZ_B'], b => drop(b, 'R8')],
  ['no USB ESD protection', ['J1'], b => drop(b, 'D1')],
  ['USB data lines swapped at the MCU', ['USB_DP', 'USB_DM', 'U1'], b => { move(b, DP, 'USB_DP', 'USB_DM'); move(b, DM, 'USB_DM', 'USB_DP'); }],
  ['regulator enable left open', ['U2'], b => { b.nets.VBUS = b.nets.VBUS.filter(x => x !== 'U2-3'); }],
  ['programming data line not connected', ['SWDIO'], b => drop(b, 'J2')],
  ['reset capacitor missing', ['NRST'], b => drop(b, 'C7')],
];

const run = b => reviewDesign({ nets: Object.entries(b.nets).map(([net, pins]) => ({ net, pins })) }, b.parts).findings.filter(f => f.severity !== 'info' || f.rule === 'esd');

export function score() {
  const base = run(clean());
  const seen = new Set(base.map(f => `${f.rule}|${f.where}`));
  const results = CASES.map(([name, places, mutate]) => {
    const b = clean(); mutate(b);
    return { name, caught: run(b).some(f => !seen.has(`${f.rule}|${f.where}`) && places.includes(f.where)) };
  });
  return { planted: results.length, caught: results.filter(r => r.caught).length, falseAlarms: base.length, results, cleanFindings: base };
}

// The release gate (docs/release-plan.md B2). One threshold, here.
export const FLOOR = 14;

if (process.argv[1]?.endsWith('review_bench.mjs')) {
  const s = score();
  if (process.argv.includes('--json')) console.log(JSON.stringify(s, null, 1));
  else {
    for (const r of s.results) console.log(`${r.caught ? 'caught' : 'MISSED'}  ${r.name}`);
    console.log(`\n${s.caught}/${s.planted} planted mistakes caught, ${s.falseAlarms} false alarm(s) on the clean board`);
    for (const f of s.cleanFindings) console.log(`  false alarm: ${f.rule} ${f.where}: ${f.message}`);
  }
  if (s.caught < FLOOR || s.falseAlarms) process.exitCode = 1;
}
