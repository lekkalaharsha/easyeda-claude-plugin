import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readZip, outlineClosed, parseCsv, verifyFabPackage, loadPackage, renderFabReport } from '../src/fabcheck.js';

// tiny zip writer for the test (deflate), mirroring what EasyEDA's Gerber export produces
function crc32(b) { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } let r = 0xFFFFFFFF; for (const x of b) r = t[(r ^ x) & 255] ^ (r >>> 8); return (r ^ 0xFFFFFFFF) >>> 0; }
function zip(entries) {
  const locals = [], cds = []; let off = 0;
  for (const [name, text] of entries) {
    const raw = Buffer.from(text), def = deflateRawSync(raw), nm = Buffer.from(name), crc = crc32(raw);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(def.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nm.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(def.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, nm, def); cds.push(ch, nm); off += 30 + nm.length + def.length;
  }
  const cd = Buffer.concat(cds), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, end]);
}

const draw = '%FSLAX33Y33*%\n%MOMM*%\nD10*\nX1000Y1000D02*\nX5000Y1000D01*\nX5000Y5000D01*\nX1000Y1000D03*\nM02*\n';
const box = '%FSLAX33Y33*%\n%MOMM*%\nD10*\nX0Y0D02*\nX45000Y0D01*\nX45000Y-45000D01*\nX0Y-45000D01*\nX0Y0D01*\nM02*\n';
const gap = box.replace('X0Y0D01*\nM02', 'X0Y-1000D01*\nM02');
const drill = 'M48\nMETRIC\nT1C0.3\n%\nT1\nX1000Y1000\nX2000Y2000\nM30\n';
const gerbers = (over = {}) => [['a.GTL', draw], ['a.GBL', draw], ['a.GTS', draw], ['a.GBS', draw], ['a.GKO', box], ['a.GTO', draw], ['a.DRL', drill]].filter(([n]) => !(n in over)).concat(Object.entries(over).filter(([, v]) => v !== null));
const bom = 'Comment,Designator,Footprint,LCSC Part #\n"10k","R1,R2",R0402,C25744\nSTM32,U1,LQFP-48,C8734\n';
const cpl = 'Designator,Mid X,Mid Y,Layer,Rotation\nR1,10mm,-5mm,T,0\nR2,12mm,-5mm,T,90\nU1,20mm,-20mm,T,180\n';
const files = (g, b = bom, c = cpl) => [...readZip(zip(g)), { name: 'BOM_x.csv', data: Buffer.from(b) }, { name: 'PickAndPlace_x.csv', data: Buffer.from(c) }];
const st = (r, id) => r.rows.find(x => x.id === id)?.status;

// zip round trip
assert.deepEqual(readZip(zip([['a.txt', 'hello'], ['b.txt', 'x'.repeat(5000)]])).map(f => f.data.length), [5, 5000]);
assert.throws(() => readZip(Buffer.from('not a zip at all, long enough to scan for a record....')), /not a zip/);

// outline
assert.equal(outlineClosed(box).closed, true);
assert.equal(outlineClosed(gap).closed, false);
assert.equal(outlineClosed('').closed, false);

// csv with quotes and a comma in a cell
assert.deepEqual(parseCsv('a,"b,c","d""e"\n1,2,3\n'), [['a', 'b,c', 'd"e'], ['1', '2', '3']]);

// a good package
let r = verifyFabPackage(files(gerbers()));
assert.equal(r.verdict, 'warn', 'only optional layers, pin 1 note: not a fail');
assert.ok(!r.rows.some(x => x.status === 'fail'), JSON.stringify(r.rows.filter(x => x.status === 'fail')));
assert.equal(st(r, 'outline-closed'), 'pass'); assert.equal(st(r, 'pin1'), 'not-checked');
assert.equal(r.preview.top.length, 3);

// each defect is caught
assert.equal(st(verifyFabPackage(files(gerbers({ 'a.GKO': gap }))), 'outline-closed'), 'fail');
assert.equal(st(verifyFabPackage(files(gerbers({ 'a.GBL': '%FSLAX33Y33*%\nM02*\n' }))), 'layer-bottom copper'), 'fail');
assert.equal(st(verifyFabPackage(files(gerbers({ 'a.GTS': null }))), 'layer-top solder mask'), 'fail');
assert.equal(st(verifyFabPackage(files(gerbers(), bom, cpl + 'C9,5mm,5mm,T,0\n')), 'cpl-in-bom'), 'fail');
assert.equal(st(verifyFabPackage(files(gerbers(), bom + 'D1,SS14,SMA,C8678\n')), 'bom-in-cpl'), 'warn');
assert.equal(st(verifyFabPackage(files(gerbers(), bom.replace('C8734', ''))), 'lcsc'), 'fail');
assert.equal(st(verifyFabPackage(files(gerbers(), bom, cpl + 'R1,1mm,1mm,T,0\n')), 'cpl-duplicates'), 'fail');
assert.equal(st(verifyFabPackage(files(gerbers(), bom, cpl.replace('180', '45'))), 'cpl-odd-rotation'), 'warn');
assert.equal(verifyFabPackage(files(gerbers(), bom, cpl.replace('180', 'x'))).verdict, 'fail');
assert.equal(verifyFabPackage([]).verdict, 'fail');

// a folder: newest zip, bom and placement files are picked up
const dir = mkdtempSync(join(tmpdir(), 'fab-'));
try {
  writeFileSync(join(dir, 'Gerber_x.zip'), zip(gerbers()));
  writeFileSync(join(dir, 'BOM_x.csv'), bom); writeFileSync(join(dir, 'PickAndPlace_x.csv'), cpl);
  const loaded = loadPackage(dir);
  assert.equal(verifyFabPackage(loaded).verdict, 'warn');
  assert.equal(verifyFabPackage(loadPackage(join(dir, 'Gerber_x.zip'))).rows.find(x => x.id === 'cpl-in-bom')?.status, 'pass', 'a zip given alone: BOM and placement files are taken from its folder');
  assert.throws(() => loadPackage('\\\\host\\share\\x'), /network/);
  assert.throws(() => loadPackage(join(dir, 'BOM_x.csv')), /zip/);
} finally { rmSync(dir, { recursive: true, force: true }); }

// real EasyEDA exports: UTF-16 with a byte-order mark, tab separated, quoted, units in the cells; the zip under a temporary name
{
  const u16 = text => Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from(text, 'utf16le')]);
  const T = rows => rows.map(r => r.join(String.fromCharCode(9))).join(String.fromCharCode(10)) + String.fromCharCode(10);
  const tbom = T([['No.', 'Quantity', 'Comment', 'Designator', 'Footprint', 'Value', 'Manufacturer Part', 'Manufacturer', 'Supplier Part', 'Supplier'], ['1', '2', '10k', 'R1,R2', 'R0402', '10k', 'X', 'Y', 'C25744', 'LCSC'], ['2', '1', 'MCU', 'U1', 'LQFP', 'MCU', 'Z', 'Y', 'C8734', 'LCSC']]);
  const q = (...v) => v.map(x => '"' + x + '"');
  const tcpl = T([['Designator', 'Device', 'Footprint', 'Mid X', 'Mid Y', 'Ref X', 'Ref Y', 'Pad X', 'Pad Y', 'Pins', 'Layer', 'Rotation', 'SMD'], q('R1', 'd', 'R0402', '10mm', '-5mm', '10mm', '-5mm', '9mm', '-5mm', '2', 'T', '0', 'Yes'), q('R2', 'd', 'R0402', '12mm', '-5mm', '12mm', '-5mm', '11mm', '-5mm', '2', 'T', '90', 'Yes'), q('U1', 'd', 'LQFP', '20mm', '-20mm', '20mm', '-20mm', '19mm', '-20mm', '48', 'T', '180', 'Yes')]);
  const d2 = mkdtempSync(join(tmpdir(), 'fab-'));
  try {
    writeFileSync(join(d2, 'c21fc8ac-fb32-4efe-a004-8cf3c9b950f5.tmp'), zip(gerbers()));
    writeFileSync(join(d2, 'unrelated.tmp'), 'not a zip');
    writeFileSync(join(d2, 'Export_BOM.csv'), u16(tbom)); writeFileSync(join(d2, 'Pick_Place.csv'), u16(tcpl));
    const real = verifyFabPackage(loadPackage(d2));
    assert.ok(!real.rows.some(x => x.status === 'fail'), JSON.stringify(real.rows.filter(x => x.status === 'fail')));
    assert.equal(st(real, 'lcsc'), 'pass'); assert.equal(real.preview.top.length, 3); assert.equal(real.preview.top[1].rotation, 90);
  } finally { rmSync(d2, { recursive: true, force: true }); }
}

// the report is plain HTML with escaped names
const html = renderFabReport(verifyFabPackage(files(gerbers(), bom, cpl.replace('R1', '<b>R1'))), 'x');
assert.ok(html.includes('<svg') && !html.includes('<b>R1'), 'designators are escaped');
console.log('fabcheck ok');
