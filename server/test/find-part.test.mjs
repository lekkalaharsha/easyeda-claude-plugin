import assert from 'node:assert/strict';
import { partQueries, rankParts } from '../src/engine.js';

// Queries: full number first, then family prefixes, then with package.
const q = partQueries('STM32F405RGT6', 'LQFP-64');
assert.equal(q[0], 'STM32F405RGT6');
assert.ok(q.includes('STM32F405RG') && q.includes('STM32F405'), JSON.stringify(q));
assert.ok(q.includes('STM32F405RGT6 LQFP-64'));
assert.ok(partQueries('ICM-42688-P').includes('ICM-42688'));
assert.ok(partQueries('AMS1117-3.3').includes('AMS1117'));
assert.deepEqual(partQueries('100nF 0402'), ['100nF 0402'], 'free text is not chopped');

// Shapes copied from the live EasyEDA 4.1.117 search for "STM32F405RGT6" (no F405 came back).
const item = (mpn, lcsc, fp, cls = 'Extended Part') => ({ uuid: `u-${lcsc}`, libraryUuid: 'lib', manufacturer: 'ST', manufacturerId: mpn, supplierId: lcsc, footprintName: fp, otherProperty: { 'JLCPCB Part Class': cls, 'Supplier Footprint': fp, Datasheet: `https://x/${lcsc}.pdf` }, symbol: { big: 'blob' } });
const live = [item('STM32F407ZGT6', 'C19156', 'LQFP-144'), item('STM32F429IGT6', 'C54328', 'LQFP-176'), item('STM32F401RCT6', 'C74524', 'LQFP-64'), item('STM32F105RBT6', 'C8349', 'LQFP-64')];
let r = rankParts('STM32F405RGT6', live, { pkg: 'LQFP-64' });
assert.equal(r.verdict, 'only-alternatives', 'no exact match is reported honestly');
assert.ok(r.candidates.every(c => c.match !== 'exact'));
assert.ok(!('symbol' in r.candidates[0]), 'compact output');

// Exact match wins, duplicates collapse, package and basic class add points.
r = rankParts('STM32F405RGT6', [...live, item('STM32F405RGT6', 'C99999', 'LQFP-64'), item('STM32F405RGT6', 'C99999', 'LQFP-64'), item('STM32F405VGT6', 'C88888', 'LQFP-100')], { pkg: 'LQFP-64' });
assert.equal(r.verdict, 'found');
assert.equal(r.candidates[0].lcsc, 'C99999');
assert.equal(r.candidates[0].match, 'exact');
assert.equal(r.candidates.filter(c => c.lcsc === 'C99999').length, 1, 'deduplicated');
assert.equal(r.candidates[1].mpn, 'STM32F405VGT6', 'same family ranks next');
// Separators don't matter: ICM-42688-P == ICM42688P
r = rankParts('ICM-42688-P', [item('ICM42688P', 'C1', 'LGA-14')]);
assert.equal(r.verdict, 'found');
// basicOnly filters extended parts
r = rankParts('100nF', [item('CL05B104KO5NNNC', 'C1525', 'C0402', 'Basic Part'), item('X100', 'C2', 'C0402')], { basicOnly: true });
assert.ok(r.candidates.every(c => /basic/i.test(c.class)));
// LCSC number as the query
r = rankParts('C19156', live);
assert.equal(r.candidates[0].mpn, 'STM32F407ZGT6');
assert.equal(r.verdict, 'found');
// Nothing useful
assert.equal(rankParts('ZZZ999', live).verdict, 'not-found');
assert.equal(rankParts('ZZZ999', live).candidates.length, 0, 'unrelated parts are not returned');
// Real part beats an unofficial copy (C99... number, no manufacturer/class), discontinued parts sink and are flagged.
r = rankParts('IST8310', [{ uuid: 'a', manufacturerId: 'IST8310', supplierId: 'C9900047266', footprintName: 'LGA-16', otherProperty: {} }, item('IST8310', 'C2683055', 'LGA-16')]);
assert.equal(r.candidates[0].lcsc, 'C2683055', 'real LCSC part first');
assert.match(r.candidates[1].warning, /unofficial/);
const disc = item('QMC5883L', 'C976032', 'LGA-16'); disc.otherProperty['LCSC Part Name'] = '三轴磁传感器 停产';
r = rankParts('QMC5883L', [disc, item('QMC5883L-TR', 'C192585', 'LGA-16')]);
assert.equal(r.candidates[0].lcsc, 'C192585', 'discontinued exact match ranks below an active variant');
assert.match(r.candidates.find(c => c.lcsc === 'C976032').warning, /discontinued/);
console.log('find-part ok');
