// Stands in for ngspice in tests: reads the deck given after -b, writes wrdata output with known answers.
// Layouts chosen to be the awkward ones: AC frequency as two columns, operating point with no scale.
// tran: 5 V * (1 - exp(-t / 1 ms)) on every vector; ac: first-order low-pass at 1 kHz; op: 3.3 V. "FAILME" in the deck: no data.
import { readFileSync, writeFileSync } from 'node:fs';
const deck = readFileSync(process.argv[process.argv.indexOf('-b') + 1], 'utf8');
if (deck.includes('FAILME')) { console.log('Error: singular matrix: check node failme'); process.exit(1); }
const wr = deck.match(/^wrdata "([^"]+)" (.+)$/m);
const vecs = wr[2].trim().split(/\s+/);
let rows = [], scale;
const tran = deck.match(/^tran (\S+) (\S+)$/m), ac = deck.match(/^ac dec (\d+) (\S+) (\S+)$/m);
if (tran) {
  scale = 'time';
  const stop = Number(tran[2]);
  for (let i = 0; i <= 400; i++) { const t = (stop * i) / 400; rows.push([t, ...vecs.map(() => 5 * (1 - Math.exp(-t / 1e-3)))]); }
} else if (ac) {
  scale = 'frequency';
  const [f1, f2] = [Number(ac[2]), Number(ac[3])];
  for (let i = 0; i <= 200; i++) { const f = f1 * (f2 / f1) ** (i / 200); rows.push([f, 0, ...vecs.map(() => -10 * Math.log10(1 + (f / 1000) ** 2))]); } // complex scale: real and imaginary columns
} else { scale = ''; rows = [vecs.map(() => 3.3)]; } // operating point: no scale column
writeFileSync(wr[1], `${[scale, ...vecs].filter(Boolean).join(' ')}\n${rows.map(r => r.map(v => v.toExponential(6)).join(' ')).join('\n')}\n`);
console.log('fake ngspice done');
