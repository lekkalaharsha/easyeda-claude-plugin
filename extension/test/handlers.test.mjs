// Runs real extension handlers against a fake EasyEDA `eda` object (gap G6). The extension is bundled with esbuild first,
// so nothing here needs EasyEDA. Run: node test/handlers.test.mjs
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const out = join(mkdtempSync(join(tmpdir(), 'ext-')), 'ext.mjs');
await build({ entryPoints: [fileURLToPath(new URL('../src/index.ts', import.meta.url))], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent' });

const calls = [];
let current = { documentType: 3, uuid: 'pcb-1', tabId: 't1' }; // the PCB is open first
const prim = (kind, ids, { deleteResult = true, throws = false } = {}) => ({
  getAllPrimitiveId: async () => ids,
  delete: async id => { calls.push([kind, 'delete', id]); if (throws) throw new Error('boom'); return deleteResult; },
});
globalThis.eda = {
  pcb_PrimitiveLine: prim('line', ['L1', 'L2']),
  pcb_PrimitiveVia: prim('via', ['V1']),
  pcb_PrimitivePad: prim('pad', ['P1'], { deleteResult: false }),
  pcb_PrimitivePour: prim('pour', ['R1']),
  pcb_PrimitivePolyline: prim('polyline', ['O1'], { throws: true }),
  pcb_Document: { clearRouting: async what => { calls.push(['doc', 'clearRouting', what]); return true; } },
  pcb_Layer: { setTheNumberOfCopperLayers: async n => { calls.push(['layer', 'set', n]); return true; } },
  dmt_Project: { getCurrentProjectInfo: async () => ({ data: [{ itemType: 'Board', schematic: { page: [{ uuid: 'sch-1', name: 'Schematic1' }, { uuid: 'sch-2', name: 'Page2' }] }, pcb: { uuid: 'pcb-1' } }] }) },
  dmt_EditorControl: { openDocument: async uuid => { calls.push(['doc', 'open', uuid]); current = uuid.startsWith('pcb') ? { documentType: 3, uuid, tabId: 't1' } : { documentType: 1, uuid, tabId: 't2' }; return current.tabId; }, waitForDocumentReady: async tab => { calls.push(['doc', 'ready', tab]); return true; }, activateDocument: async () => true },
  dmt_SelectControl: { getCurrentDocumentInfo: async () => current },
  sys_Environment: { getEditorCurrentVersion: () => '4.1.126' },
};
const ext = await import(pathToFileURL(out).href);
const { HANDLERS } = ext;

// the allowlist: methods the tests rely on exist, and nothing resembling a generic dispatcher does
for (const m of ['ping', 'pcb_delete_objects', 'pcb_clear_routing', 'pcb_set_layers', 'pcb_export_dsn', 'pcb_import_ses']) assert.equal(typeof HANDLERS[m], 'function', m);
for (const m of ['eval', 'call', 'invoke', 'exec', 'run_script']) assert.equal(HANDLERS[m], undefined, `no generic ${m}`);

const ping = await HANDLERS.ping({});
assert.equal(ping.pong, true);
assert.equal(ping.eda, '4.1.126');

// delete: each id goes to the API of its own kind, one at a time; unknown ids are reported, failures do not stop the rest
const del = await HANDLERS.pcb_delete_objects({ ids: ['L1', 'V1', 'R1', 'P1', 'O1', 'NOPE'] });
assert.deepEqual(del.deleted, ['L1', 'V1', 'R1']);
assert.deepEqual(del.notFound, ['NOPE']);
assert.deepEqual(del.failed.map(f => f.id), ['P1', 'O1']);
assert.match(del.failed[0].error, /returned false/);
assert.match(del.failed[1].error, /boom/);
assert.deepEqual(calls.filter(c => c[1] === 'delete').map(c => c.slice(0, 1).concat(c[2]).join(':')), ['line:L1', 'via:V1', 'pour:R1', 'pad:P1', 'polyline:O1']);

assert.deepEqual(await HANDLERS.pcb_clear_routing({}), { cleared: true });
assert.deepEqual(calls.at(-1), ['doc', 'clearRouting', 'all']);
assert.deepEqual(await HANDLERS.pcb_set_layers({ layers: 4 }), { ok: true });
assert.deepEqual(calls.at(-1), ['layer', 'set', 4]);
// switching tabs (gap G30): to the schematic and back, a named page, and nothing to do when it is already in front
const sw = await HANDLERS.switch_document({ kind: 'sch' });
assert.deepEqual([sw.documentType, sw.uuid], [1, 'sch-1']);
assert.deepEqual(sw.pages.map(p => p.uuid), ['sch-1', 'sch-2']);
assert.equal((await HANDLERS.switch_document({ kind: 'sch', page: 'sch-2' })).uuid, 'sch-2');
await assert.rejects(HANDLERS.switch_document({ kind: 'sch', page: 'nope' }), /No schematic page nope/);
const opens = calls.filter(c => c[1] === 'open').length;
assert.equal((await HANDLERS.switch_document({ kind: 'sch', page: 'sch-2' })).uuid, 'sch-2');
assert.equal(calls.filter(c => c[1] === 'open').length, opens, 'already in front: no reopen');
assert.deepEqual((await HANDLERS.switch_document({ kind: 'pcb' })).documentType, 3);
// wait barriers (task #82): waited for the document after a switch; a PCB handler waits for the read model first; a broken or
// missing barrier never breaks the call
assert.ok(calls.some(c => c[1] === 'ready'), 'waited for the document to be ready after opening it');
let consistentCalls = 0;
globalThis.eda.pcb_Document.waitForAllDocsConsistent = async o => { consistentCalls++; assert.equal(o.timeoutMs, 20000); return { ok: true }; };
await HANDLERS.pcb_delete_objects({ ids: [] });
assert.equal(consistentCalls, 1, 'the PCB read model was awaited before the handler ran');
globalThis.eda.pcb_Document.waitForAllDocsConsistent = async () => { throw new Error('barrier broke'); };
assert.deepEqual((await HANDLERS.pcb_delete_objects({ ids: [] })).deleted, [], 'a throwing barrier is ignored');
delete globalThis.eda.pcb_Document.waitForAllDocsConsistent;
assert.deepEqual((await HANDLERS.pcb_delete_objects({ ids: [] })).deleted, [], 'no barrier on an older client: still works');
// replace_part (G20/G34): needs a single-part symbol on the open page; EasyEDA's own answer decides
globalThis.eda.lib_Device = { getByLcscIds: async ids => [{ uuid: 'dev-1', libraryUuid: 'lib-1', name: 'CL10A226MQ8NRNC', supplierId: ids[0], otherProperty: { 'Supplier Part': ids[0] } }] };
const comp = (id, des, type = 'part') => ({ getState_PrimitiveId: () => id, getState_Designator: () => des, getState_ComponentType: () => type });
let parts = [comp('c27id', 'C27'), comp('u2a', 'U2'), comp('u2b', 'U2')];
globalThis.eda.sch_PrimitiveComponent = { getAll: async () => parts };
globalThis.eda.dmt_Schematic = { getAllSchematicPagesInfo: async () => [{ uuid: 'sch-1', name: 'P1', parentSchematicUuid: 'S1' }], getAllSchematicsInfo: async () => [{ uuid: 'S1', name: 'Schematic1' }] };
let replaceArgs; let replaceResult = { ok: true, value: { designator: 'C27' } };
globalThis.eda.sch_SourcePrimitiveComponent = { replace: async o => { replaceArgs = o; return replaceResult; } };
await HANDLERS.switch_document({ kind: 'sch' });
const rep = await HANDLERS.replace_part({ designator: 'C27', lcsc: 'C59461' });
assert.equal(rep.replaced, true);
assert.deepEqual([replaceArgs.projectId, replaceArgs.schematicName, replaceArgs.pageName, replaceArgs.primitiveId, replaceArgs.libraryUuid, replaceArgs.name], [undefined, 'Schematic1', 'P1', 'c27id', 'lib-1', 'CL10A226MQ8NRNC']);
await assert.rejects(HANDLERS.replace_part({ designator: 'U2', lcsc: 'C59461' }), /multi-part symbol/);
await assert.rejects(HANDLERS.replace_part({ designator: 'X9', lcsc: 'C59461' }), /no part X9/);
replaceResult = { ok: false, error: { code: 'REPLACE_REJECTED', message: 'pins differ' } };
await assert.rejects(HANDLERS.replace_part({ designator: 'C27', lcsc: 'C59461' }), /refused the replacement \(REPLACE_REJECTED\)/);
globalThis.eda.lib_Device = { getByLcscIds: async () => [] };
await assert.rejects(HANDLERS.replace_part({ designator: 'C27', lcsc: 'C1' }), /not found in the EasyEDA library/);
// differential pairs, net classes, equal-length groups (task #87): only adds, never touches what exists
const made = [];
const store = { pairs: [{ name: 'USB_pair' }], classes: [{ name: 'Power', nets: ['5V'] }], groups: [] };
globalThis.eda.pcb_Drc = {
  getAllDifferentialPairs: async () => store.pairs, getAllNetClasses: async () => store.classes, getAllEqualLengthNetGroups: async () => store.groups,
  createDifferentialPair: async (n, a, b) => { made.push(['pair', n, a, b]); return true; },
  createNetClass: async (n, nets, color) => { made.push(['class', n, nets.join(','), color]); return n !== 'Refused'; },
  addNetToNetClass: async (n, nets) => { made.push(['add', n, nets.join(',')]); return true; },
  createEqualLengthNetGroup: async (n, nets) => { made.push(['group', n, nets.join(',')]); return true; },
};
const g = await HANDLERS.pcb_define_groups({
  diffPairs: [{ name: 'USB_pair', positive: 'USB_DP', negative: 'USB_DM' }, { name: 'TX_pair', positive: 'TX_P', negative: 'TX_N' }],
  netClasses: [{ name: 'Power', nets: ['5V', '3V3'] }, { name: 'Fast', nets: ['CLK'] }, { name: 'Refused', nets: ['X'] }],
  equalLength: [{ name: 'Bus', nets: ['D0', 'D1'] }],
});
assert.deepEqual(g.diffPairs.map(x => x.status), ['exists', 'created']);
assert.deepEqual(g.netClasses.map(x => x.status), ['added 1', 'created', 'refused']);
assert.deepEqual(g.equalLength.map(x => x.status), ['created']);
assert.deepEqual(made.find(m => m[0] === 'add'), ['add', 'Power', '3V3'], 'only the missing net is added to an existing class');
assert.ok(!made.some(m => m[0] === 'pair' && m[1] === 'USB_pair'), 'an existing pair is not recreated');
// hand touch-ups and copper areas (G6): conversion to mil, layer mapping, refusals reported with what was already created
globalThis.EPCB_LAYER = { TOP: 1, BOTTOM: 2 };
const created = [];
const prim2 = (kind, refuseAt = -1) => ({ n: 0, create: async function (...a) { created.push([kind, ...a]); return this.n++ === refuseAt ? undefined : { getState_PrimitiveId: () => `${kind}${this.n}` }; } });
Object.assign(globalThis.eda.pcb_PrimitiveLine, prim2('line', 2));
globalThis.eda.pcb_PrimitiveLine.n = 0;
const tr = await HANDLERS.pcb_add_track({ net: 'GND', layer: 'bottom', width_mm: 0.254, points: [{ x_mm: 0, y_mm: 0 }, { x_mm: 2.54, y_mm: 0 }, { x_mm: 2.54, y_mm: -2.54 }] });
assert.deepEqual(tr.ids, ['line1', 'line2']);
assert.deepEqual(created[0], ['line', 'GND', 2, 0, 0, 100, 0, 10], 'mm become mil (2.54 mm = 100 mil), bottom layer = 2, 0.254 mm = 10 mil');
await assert.rejects(HANDLERS.pcb_add_track({ net: 'GND', points: [{ x_mm: 0, y_mm: 0 }, { x_mm: 1, y_mm: 0 }] }), /refused segment 1/);
Object.assign(globalThis.eda.pcb_PrimitiveVia, { n: 0, create: async function (...a) { created.push(['via', ...a]); return a[0] === 'BAD' ? undefined : { getState_PrimitiveId: () => 'via1' }; } });
assert.deepEqual(await HANDLERS.pcb_add_via({ net: 'GND', x_mm: 2.54, y_mm: 2.54 }), { id: 'via1' });
assert.deepEqual(created.at(-1), ['via', 'GND', 100, 100, 11.81, 23.62], 'defaults: drill 0.3 mm, diameter 0.6 mm');
await assert.rejects(HANDLERS.pcb_add_via({ net: 'BAD', x_mm: 0, y_mm: 0 }), /could not create the via/);
globalThis.eda.pcb_MathPolygon = { createPolygon: (...a) => ({ polygon: a }) };
const pourArgs = [];
globalThis.eda.pcb_PrimitivePour = { ...globalThis.eda.pcb_PrimitivePour, create: async (net, layer) => { pourArgs.push([net, layer]); return net === 'NOPE' ? undefined : { getState_PrimitiveId: () => 'pourX' }; } };
for (const l of ['top', 'bottom', 'inner1', 'inner2']) await HANDLERS.pcb_create_pour({ net: 'GND', layer: l, x_mm: 0, y_mm: 0, width_mm: 10, height_mm: 10 });
assert.deepEqual(pourArgs.map(x => x[1]), [1, 2, 15, 16], 'pour layers: top 1, bottom 2, inner1 15, inner2 16');
await assert.rejects(HANDLERS.pcb_create_pour({ net: 'NOPE', layer: 'top', x_mm: 0, y_mm: 0, width_mm: 1, height_mm: 1 }), /could not create the copper pour/);
// new and opened projects (end-to-end runs in a fresh project)
{
  const calls2 = [];
  globalThis.eda.dmt_Project = { createProject: async n => { calls2.push(['create', n]); return n === 'refused' ? undefined : 'proj-1'; }, openProject: async u => { calls2.push(['open', u]); return u !== 'bad'; }, waitForReady: async u => { calls2.push(['ready', u]); return true; }, getCurrentProjectInfo: globalThis.eda.dmt_Project.getCurrentProjectInfo };
  globalThis.eda.dmt_Schematic = { ...globalThis.eda.dmt_Schematic, createSchematic: async () => 'sch-9', createSchematicPage: async s => `page-of-${s}` };
  globalThis.eda.dmt_Pcb = { createPcb: async () => 'pcb-9' };
  globalThis.eda.dmt_Board = { createBoard: async (s, p) => `board-${s}-${p}` };
  const c = await HANDLERS.project_create({ name: '  R1 test  ' });
  assert.deepEqual([c.projectUuid, c.name], ['proj-1', 'R1 test']);
  assert.ok(!calls2.some(x => x[0] === 'open'), 'creating a project never opens it');
  await assert.rejects(HANDLERS.project_create({ name: '   ' }), /name/);
  await assert.rejects(HANDLERS.project_create({ name: 'refused' }), /could not create/);
  assert.deepEqual(await HANDLERS.project_open({ projectUuid: 'proj-1' }), { opened: 'proj-1' });
  const o = await HANDLERS.project_open({ projectUuid: 'proj-1', init: true });
  assert.deepEqual([o.board, o.schematic, o.schematicPage, o.pcb], ['board-sch-9-pcb-9', 'sch-9', 'page-of-sch-9', 'pcb-9']);
  globalThis.eda.dmt_Board.getAllBoardsInfo = async () => [{ name: 'Board1' }];
  const again = await HANDLERS.project_open({ projectUuid: 'proj-1', init: true });
  assert.deepEqual(again.boards, ['Board1'], 'an existing board is kept, no second board');
  assert.ok(!again.schematic && !again.pcb, 'nothing created when a board exists');
  globalThis.eda.dmt_Board.getAllBoardsInfo = async () => [];
  await assert.rejects(HANDLERS.project_open({ projectUuid: 'bad' }), /could not open/);
  await assert.rejects(HANDLERS.project_open({}), /uuid/);
}
console.log('extension handlers ok');
// review F-16: a result that reports problems but yields no readable items must not read as clean
{
  const { settleCheck, csvSafe } = ext;
  assert.doesNotThrow(() => settleCheck([], [], 'DRC'), 'an empty list is clean');
  assert.doesNotThrow(() => settleCheck({ groups: [{ count: 0 }] }, [], 'DRC'), 'zero counts are clean');
  assert.throws(() => settleCheck({ totalCount: 4, groups: [{ name: 'x' }] }, [], 'DRC'), /not reporting it as clean/);
  assert.throws(() => settleCheck({ a: { b: { count: 2 } } }, [], 'ERC'), /ERC/);
  assert.doesNotThrow(() => settleCheck({ totalCount: 4 }, [{ rule: 'x' }], 'DRC'), 'readable items are returned, not hidden');
  assert.equal(csvSafe('=CMD|x'), "'=CMD|x");
  assert.equal(csvSafe('+5V_NET'), "'+5V_NET");
  assert.equal(csvSafe('-12'), '-12', 'plain numbers stay numbers');
  assert.equal(csvSafe('VCC'), 'VCC');
}
console.log('check settle and csv ok');
// slot keep-outs: every drilled pad hole is read with its shape, rotation, plating and net (units: mil -> mm)
{
  const keepPad = globalThis.eda.pcb_PrimitivePad;
  const pad = (hole, x, y, net, met, rot = 0) => ({ getState_Hole: () => hole, getState_X: () => x, getState_Y: () => y, getState_Net: () => net, getState_Metallization: () => met, getState_Rotation: () => rot });
  globalThis.eda.pcb_PrimitivePad = { ...keepPad, getAll: async () => [pad(['SLOT', 23.62, 62.99], 100, -200, 'GND', true, 90), pad(['ROUND', 27.56], 300, -400, '', false), pad(null, 1, 1, 'X', true)] };
  assert.equal(typeof HANDLERS.pcb_hole_keepouts, 'function');
  const { holes } = await HANDLERS.pcb_hole_keepouts({});
  assert.equal(holes.length, 2, 'a pad without a hole is skipped');
  assert.deepEqual(holes[0], { x_mm: 2.54, y_mm: -5.08, w_mm: 0.6, h_mm: 1.6, rotation: 90, plated: true, net: 'GND' });
  assert.equal(holes[1].plated, false); assert.equal(holes[1].net, ''); assert.equal(holes[1].w_mm, holes[1].h_mm);
  globalThis.eda.pcb_PrimitivePad = keepPad;
  console.log('hole keepouts ok');
}
{
  // B8: a project with two boards; a board is chosen by name and later calls stay on it; an unknown name is refused
  const keep = globalThis.eda.dmt_Project.getCurrentProjectInfo;
  globalThis.eda.dmt_Project.getCurrentProjectInfo = async () => ({ data: [
    { itemType: 'Board', name: 'Main', schematic: { page: [{ uuid: 'sch-1', name: 'P1' }] }, pcb: { uuid: 'pcb-1' } },
    { itemType: 'Board', name: 'Sensor', schematic: { page: [{ uuid: 'sch-9', name: 'S1' }] }, pcb: { uuid: 'pcb-9' } },
  ] });
  let r = await HANDLERS.switch_document({ kind: 'pcb' });
  assert.equal(r.uuid, 'pcb-1', 'first board by default'); assert.deepEqual(r.boards, ['Main', 'Sensor']);
  r = await HANDLERS.switch_document({ kind: 'pcb', board: 'Sensor' });
  assert.equal(r.uuid, 'pcb-9'); assert.equal(r.board, 'Sensor');
  assert.equal((await HANDLERS.switch_document({ kind: 'sch' })).uuid, 'sch-9', 'the choice is remembered');
  await assert.rejects(HANDLERS.switch_document({ kind: 'pcb', board: 'Nope' }), /no board "Nope".*Main, Sensor/);
  assert.equal((await HANDLERS.switch_document({ kind: 'pcb', board: 'Main' })).uuid, 'pcb-1');
  globalThis.eda.dmt_Project.getCurrentProjectInfo = keep;
  await assert.rejects(HANDLERS.switch_document({ kind: 'pcb' }), /chosen board is not in this project/, 'the chosen board vanished: said once');
  assert.equal((await HANDLERS.switch_document({ kind: 'pcb' })).uuid, 'pcb-1', 'then back to the first board');
  console.log('board choice ok');
}
{
  // B3 (F-35): a schematic part move is all or nothing. A fake page: C1 with two pins, a VCC power flag on a stub at pin 1.
  const keep = { c: globalThis.eda.sch_PrimitiveComponent, w: globalThis.eda.sch_PrimitiveWire, f: globalThis.eda.sys_FileManager };
  const world = () => {
    const comps = [
      { id: 'c1', type: 'part', des: 'C1', x: 100, y: 0, pins: [{ n: '1', name: '1', dx: 0, dy: 0 }, { n: '2', name: '2', dx: 20, dy: 0 }] },
      { id: 'f1', type: 'netflag', name: 'VCC', x: 70, y: 0, pins: [{ n: '1', name: '1', dx: 0, dy: 0 }] },
    ];
    const wires = [{ id: 'w1', net: 'VCC', line: [100, 0, 70, 0] }];
    return { comps, wires, source: 'PAGE-BEFORE', flagOk: true, restored: [] };
  };
  let W;
  const pin = (c, p) => ({ getState_X: () => c.x + p.dx, getState_Y: () => c.y + p.dy, getState_PinNumber: () => p.n, getState_PinName: () => p.name });
  const comp = c => ({ getState_ComponentType: () => c.type, getState_PrimitiveId: () => c.id, getState_Designator: () => c.des, getState_Name: () => c.name, getState_OtherProperty: () => (c.name ? { 'Global Net Name': c.name } : {}) });
  let n = 0;
  globalThis.eda.sch_PrimitiveComponent = {
    getAll: async () => W.comps.map(comp),
    getAllPinsByPrimitiveId: async id => W.comps.find(c => c.id === id)?.pins.map(p => pin(W.comps.find(c => c.id === id), p)),
    delete: async ids => { W.comps = W.comps.filter(c => !ids.includes(c.id)); return true; },
    modify: async (id, { x, y }) => { const c = W.comps.find(k => k.id === id); c.x = x; c.y = y; return true; },
    createNetFlag: async (kind, name, x, y) => { if (!W.flagOk) return undefined; const c = { id: `f${++n}x`, type: 'netflag', name, x, y, pins: [{ n: '1', name: '1', dx: 0, dy: 0 }] }; W.comps.push(c); return comp(c); },
    createNetPort: async (dir, name, x, y) => { const c = { id: `p${++n}x`, type: 'netport', name, x, y, pins: [{ n: '1', name: '1', dx: 0, dy: 0 }] }; W.comps.push(c); return comp(c); },
  };
  globalThis.eda.sch_PrimitiveWire = {
    getAll: async () => W.wires.map(w => ({ getState_PrimitiveId: () => w.id, getState_Net: () => w.net, getState_Line: () => w.line })),
    delete: async ids => { W.wires = W.wires.filter(w => !ids.includes(w.id)); return true; },
    create: async line => { const w = { id: `w${++n}x`, net: '', line }; W.wires.push(w); return { getState_PrimitiveId: () => w.id }; },
  };
  globalThis.eda.sys_FileManager = {
    getDocumentSource: async () => W.source,
    setDocumentSource: async src => { W.restored.push(src); return true; },
  };
  W = world();
  let r = await HANDLERS.move_parts({ moves: [{ part: 'C1', x: 300, y: 300 }] });
  assert.equal(r.moved, 1, JSON.stringify(r));
  assert.equal(r.results[0].atomic, true);
  assert.deepEqual(r.results[0].reconnected.map(x => `${x.pin}:${x.net}:${x.ok}`), ['1:VCC:true']);
  assert.ok(W.comps.some(c => c.type === 'netflag' && c.name === 'VCC' && c.x !== 70), 'a new VCC flag at the moved pin');
  assert.equal(W.restored.length, 0, 'nothing put back on success');
  // the label cannot be made again: the page is put back as it was
  W = world(); W.flagOk = false;
  r = await HANDLERS.move_parts({ moves: [{ part: 'C1', x: 300, y: 300 }] });
  assert.equal(r.failed, 1);
  assert.match(r.results[0].error, /could not be reconnected.*page was put back/);
  assert.deepEqual(W.restored, ['PAGE-BEFORE'], 'the saved page source was written back');
  // a pin wired straight to another part is refused before anything is deleted
  W = world(); W.comps.push({ id: 'r1', type: 'part', des: 'R1', x: 40, y: 0, pins: [{ n: '1', name: '1', dx: 0, dy: 0 }] }); W.wires[0].line = [100, 0, 40, 0];
  r = await HANDLERS.move_parts({ moves: [{ part: 'C1', x: 300, y: 300 }] });
  assert.match(r.results[0].error, /wired directly to another part/);
  assert.equal(W.wires.length, 1, 'nothing deleted');
  // connect: a stub and a label per pin (ground flag, net port), a wrong pin named with the real ones, the rest still done
  W = world(); W.comps = W.comps.filter(c => c.id === 'c1'); W.wires = [];
  r = await HANDLERS.connect({ connections: [{ part: 'C1', pin: 2, net: 'GND' }, { part: 'C1', pin: 1, net: 'SDA' }, { part: 'C1', pin: 9, net: 'X' }] });
  assert.equal(r.connected, 2); assert.equal(r.failed, 1);
  assert.match(r.results[2].error, /pin "9" not found. Pins: 1:1, 2:2/);
  assert.ok(W.comps.some(c => c.type === 'netflag' && c.name === 'GND'), 'ground flag');
  assert.ok(W.comps.some(c => c.type === 'netport' && c.name === 'SDA'), 'net port for a signal');
  assert.equal(W.wires.length, 2, 'one stub per connected pin');
  Object.assign(globalThis.eda, { sch_PrimitiveComponent: keep.c, sch_PrimitiveWire: keep.w, sys_FileManager: keep.f });
  console.log('atomic move ok');
}
