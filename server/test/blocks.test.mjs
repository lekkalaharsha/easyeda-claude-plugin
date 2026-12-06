// Block library self-check: every block is internally consistent and expands without collisions.
import assert from 'node:assert/strict';
import { BLOCKS, expandBlock } from '../src/blocks.js';

for (const [name, b] of Object.entries(BLOCKS)) {
	const tags = new Set(b.parts.map(p => p.tag));
	assert.equal(tags.size, b.parts.length, `${name}: duplicate part tag`);
	for (const pin of Object.keys(b.nets)) assert.ok(tags.has(pin.slice(0, pin.lastIndexOf('.'))), `${name}: net on unknown part ${pin}`);
	for (const n of Object.values(b.nets)) if (n.startsWith('$')) assert.ok(b.ports.includes(n), `${name}: undeclared port ${n}`);
	for (const p of b.ports) assert.ok(Object.values(b.nets).includes(p), `${name}: port ${p} not used`);
	for (const p of b.parts) assert.match(p.lcsc, /^C\d+$/, `${name}: bad LCSC ${p.lcsc}`);
	// parts at least 60 units apart (bodies + stubs must not overlap)
	for (const a of b.parts) for (const c of b.parts) if (a !== c) assert.ok(Math.hypot(a.dx - c.dx, a.dy - c.dy) >= 60, `${name}: ${a.tag} too close to ${c.tag}`);
}

const e = expandBlock('tp4056_charger', { x: 1000, y: 500, instance: 'CHG', ports: { VIN: 'VBUS_5V', BAT: 'BATT+' } });
assert.deepEqual(e.parts[0], { tag: 'CHG.U', lcsc: 'C16581', x: 1000, y: 500, rotation: 0 });
assert.ok(e.connections.some(c => c.tag === 'CHG.U' && c.pin === '4' && c.net === 'VBUS_5V'), 'port mapped');
assert.ok(e.connections.some(c => c.tag === 'CHG.U' && c.pin === '2' && c.net === 'CHG_PROG'), 'internal net prefixed');
assert.ok(e.connections.some(c => c.tag === 'CHG.U' && c.pin === '3' && c.net === 'GND'), 'unmapped port keeps its name');
assert.throws(() => expandBlock('tp4056_charger', { x: 0, y: 0, ports: { NOPE: 'X' } }), /no port/);
// F69 (seen live): the CC resistors' net ports landed on the connector's right-hand ground flag
for (const p of BLOCKS.usbc_power_in.parts) if (p.tag !== 'J') assert.ok(p.dx >= 280, `usbc_power_in: ${p.tag} too close to the connector's right-hand flags`);
assert.throws(() => expandBlock('nope', { x: 0, y: 0 }), /unknown block/);
console.log(`blocks ok (${Object.keys(BLOCKS).length} blocks)`);

// off-sheet blocks are refused (spare-project run: x=1000 ran off the A4 sheet)
{
  const { expandBlock: eb, offSheetParts: off } = await import('../src/blocks.js');
  assert.ok(off(eb('ldo_3v3_ap2112k', { x: 1000, y: 100 })).length > 0, 'x=1000 runs off the sheet');
  assert.ok(off(eb('usbc_power_in', { x: 100, y: 100 })).length > 0, 'a part sits above y=100 minus 120');
  assert.deepEqual(off(eb('usbc_power_in', { x: 300, y: 300 })), [], 'inside the sheet is fine');
  for (const b of Object.keys(BLOCKS)) assert.deepEqual(off(eb(b, { x: 600, y: 400 })), [], `${b} fits at 600,400`);
  console.log('off-sheet check ok');
}
