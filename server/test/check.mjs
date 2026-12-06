// End-to-end check: MCP client -> bundled server -> fake EasyEDA extension -> back.
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import WebSocket from 'ws';
import { fileURLToPath } from 'node:url';
import { devNull, tmpdir } from 'node:os';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { join } from 'node:path';
import net from 'node:net';

const PORT = '52799';
const BACKUPS = mkdtempSync(join(tmpdir(), 'easyeda-ckpt-'));
const KEY = 'ABCDEFGHJKLMNPQR';
writeFileSync(join(BACKUPS, 'pairing'), 'abcd-efgh-jklm-npqr\n'); // case and dashes must not matter
const hm = (key, m) => createHmac('sha256', key).update(m).digest('hex');
// A fake extension that does the pairing handshake; done resolves {ok} on welcome (server proof checked) or {reason} on rejection.
function connectPaired(origin, key = KEY) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}`, { origin });
  const nonce = 'ab'.repeat(16);
  const closed = new Promise(res => ws.on('close', code => res(code)));
  const info = {};
  const done = new Promise(res => {
    ws.on('message', d => {
      const m = JSON.parse(d);
      if (m.type === 'challenge') info.challenge = m.nonce, ws.send(JSON.stringify({ type: 'hello', nonce, proof: hm(key, `ext|${m.nonce}`) }));
      else if (m.type === 'welcome') res({ ok: m.proof === hm(KEY, `srv|${nonce}`) });
      else if (m.type === 'rejected') res({ ok: false, reason: m.reason });
    });
    closed.then(code => res({ ok: false, closed: code }));
  });
  return { ws, done, closed, info };
}
const client = new Client({ name: 'check', version: '0' });
await client.connect(new StdioClientTransport({
  command: 'node',
  args: [fileURLToPath(new URL('../../easyeda-plugin/server/index.mjs', import.meta.url))],
  env: { ...process.env, EASYEDA_BACKUP_KEEP: '3', EASYEDA_BRIDGE_LOG: devNull, EASYEDA_BACKUP_DIR: BACKUPS, EASYEDA_STATE_FILE: join(BACKUPS, 'state.json'), EASYEDA_TRANSPORT: 'bridge', EASYEDA_BRIDGE_PORT: PORT, EASYEDA_BRIDGE_TIMEOUT_MS: '1000', EASYEDA_PAIRING_FILE: join(BACKUPS, 'pairing'), EASYEDA_HEARTBEAT_MS: '200', FREEROUTING_JAR: fileURLToPath(new URL('./fake-freerouting.mjs', import.meta.url)), NGSPICE_PATH: fileURLToPath(new URL('./fake-ngspice.mjs', import.meta.url)) },
  stderr: 'ignore',
}));
const run = async (name, args = {}) => (await client.callTool({ name, arguments: args }));

const tools = (await client.listTools()).tools.map(t => t.name);
assert.ok(tools.includes('easyeda_erc_run') && tools.includes('easyeda_bridge_status'), 'tools registered');

// 1. offline -> clear error, no hang
let r = await run('easyeda_erc_run');
assert.equal(r.isError, true);
assert.match(r.content[0].text, /bridge offline/);
r = await run('easyeda_find_part', { part: 'STM32F405RGT6' });
assert.equal(r.isError, true, 'find_part offline is an error, not "not-found"');
assert.match(r.content[0].text, /nothing was searched.*bridge offline/);
assert.match((await run('easyeda_bridge_status')).content[0].text, /pairing code, enter: ABCD-EFGH-JKLM-NPQR/, 'status shows the pairing code while offline');

// 2. a random website must be rejected
const evil = new WebSocket(`ws://127.0.0.1:${PORT}`, { origin: 'https://evil.example' });
const evilClose = await new Promise(res => evil.on('close', code => res(code)));
assert.equal(evilClose, 1008, 'foreign origin rejected');
// F-05: an unknown subdomain of easyeda.com is a foreign origin too
{ const sub = new WebSocket(`ws://127.0.0.1:${PORT}`, { origin: 'https://files.easyeda.com' }); assert.equal(await new Promise(res => sub.on('close', code => res(code))), 1008, 'only known EasyEDA web hosts'); }

// 2b. a broken upgrade (no Sec-WebSocket-Key) gets a 400 and is closed, not left hanging
const bad = net.connect(Number(PORT), '127.0.0.1');
bad.write('GET / HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\n\r\n');
let badReply = '';
bad.on('data', d => { badReply += d; });
await new Promise((res, rej) => { bad.on('close', res); setTimeout(() => rej(new Error('bad handshake left open')), 1500); });
assert.match(badReply, /^HTTP\/1\.1 400/, 'bad handshake answered 400');

// 2c. a malformed proof (multibyte chars, right string length, wrong byte length) is rejected, not a server crash
{
  const mb = new WebSocket(`ws://127.0.0.1:${PORT}`, { origin: 'https://client' });
  mb.on('message', d => { const m = JSON.parse(d); if (m.type === 'challenge') mb.send(JSON.stringify({ type: 'hello', nonce: 'ab'.repeat(16), proof: 'é'.repeat(64) })); });
  assert.equal(await new Promise(res => mb.on('close', res)), 4401, 'multibyte proof rejected as a wrong code');
  assert.match((await run('easyeda_bridge_status')).content[0].text, /bridge offline/, 'server still alive after a malformed proof');
}

// 3. fake extension answers, with the real EasyEDA Pro desktop origin
const { ws: ext, done: extPaired, info: extInfo } = connectPaired('https://client');
const wrongSids = [];
const fake = { schUuid: 'page1', pcbUuid: 'pcb1', drc: undefined, calls: [] };
let heartbeats = 0;
ext.on('message', d => {
  const { id, method, params, type, sid } = JSON.parse(d);
  if (type === 'heartbeat') heartbeats++;
  if (type) return; // handshake and heartbeat messages
  if (sid !== extInfo.challenge) wrongSids.push(method);
  fake.calls.push({ method, params });
  if (method === 'erc') ext.send(JSON.stringify({ id, result: [{ type: 'error', rule: 'unconnected pin', primitives: [] }] }));
  else if (method === 'search_device') ext.send(JSON.stringify({ id, result: [{ key: params.query }] }));
  else if (method === 'pcb_clear_routing') ext.send(JSON.stringify({ id, result: { cleared: true } }));
  else if (method === 'drc') ext.send(JSON.stringify(fake.drcSeq?.length ? { id, result: fake.drcSeq.shift() } : fake.drc ? { id, result: fake.drc } : { id, error: 'no PCB open' }));
  else if (method === 'document_info') ext.send(JSON.stringify({ id, result: { uuid: fake.schUuid, documentType: 1 } }));
  else if (method === 'pcb_document_info') ext.send(JSON.stringify({ id, result: { uuid: fake.pcbUuid, documentType: 3 } }));
  else if (method === 'create_pin_net') ext.send(JSON.stringify({ id, result: { net: params.net, pin: params.pinNumber } }));
  else if (method === 'place_parts') ext.send(JSON.stringify({ id, result: { placed: Object.fromEntries(params.parts.map((q, i) => [q.tag, { id: `p${i}`, designator: `X${i}` }])), connected: params.connections.length, wiringFailed: [] } }));
  else if (method === 'document_source') ext.send(JSON.stringify({ id, result: { source: 'DOCHEAD-fake-source', document: { uuid: fake.schUuid } } }));
  else if (method === 'pcb_document_source') ext.send(JSON.stringify({ id, result: { source: 'PCBHEAD-fake-source', document: { uuid: fake.pcbUuid } } }));
  else if (method === 'pcb_rules_snapshot') ext.send(JSON.stringify({ id, result: { config: { Physics: { Track: {} } }, netRules: [{ type: 'net', name: 'BATT+' }] } }));
  else if (method === 'pcb_set_net_width') ext.send(JSON.stringify(fake.netWidthOk ? { id, result: { profile: 'Power', width_mm: params.width_mm, nets: params.nets } } : { id, error: 'EasyEDA refused the net rules' }));
  else if (method === 'verify_parts' && fake.verify) ext.send(JSON.stringify(fake.verify === 'down' ? { id, error: 'EasyEDA library offline' } : { id, result: fake.verify }));
  else if (method === 'nets' && fake.nets) ext.send(JSON.stringify({ id, result: fake.nets }));
  else if (method === 'pcb_nearby') ext.send(JSON.stringify({ id, result: fake.nearby ?? { tracks: [], vias: [] } }));
  else if (method === 'pcb_hole_keepouts') ext.send(JSON.stringify({ id, result: { holes: fake.holes ?? [] } }));
  else if (method === 'pcb_export_dsn') ext.send(JSON.stringify({ id, result: { dsn: fake.dsn ?? '(pcb demo)' } }));
  else if (method === 'pcb_import_ses') ext.send(JSON.stringify({ id, result: { imported: params.ses.startsWith('(session') } }));
  else if (method === 'components') ext.send(JSON.stringify({ id, result: fake.components ?? [{ primitiveId: 'c1', componentType: 'part' }] }));
  else if (method === 'wires') ext.send(JSON.stringify({ id, result: [] }));
  else if (method === 'pcb_set_document_source') ext.send(JSON.stringify({ id, result: { restored: params.source === 'PCBHEAD-fake-source' } }));
  else if (method === 'set_document_source') ext.send(JSON.stringify({ id, result: { restored: params.source === 'DOCHEAD-fake-source' } }));
  else if (method === 'canvas_image') ext.send(JSON.stringify({ id, result: { mimeType: 'image/png', data: 'iVBORw0KGgo=' } }));
  else if (method !== 'bom') ext.send(JSON.stringify({ id, result: { echo: method, params } }));
  // 'bom' deliberately never answered -> timeout path
});
assert.deepEqual(await extPaired, { ok: true }, 'extension paired; server proof checked');
await new Promise(res => setTimeout(res, 100));

// 4a. a local impostor without the pairing code (Origin null passes the origin filter) is rejected, never served
const wrong = connectPaired('null', 'WRONGCODE2345678');
assert.equal((await wrong.done).reason, 'wrong pairing code', 'wrong code rejected');
assert.equal(await wrong.closed, 4401, 'closed with 4401');
// 4b. a socket that never sends hello gets nothing and cannot settle calls
const silent = new WebSocket(`ws://127.0.0.1:${PORT}`, { origin: 'https://client' });
const silentMsgs = [];
silent.on('message', d => silentMsgs.push(JSON.parse(d).type ?? 'request'));
await new Promise(res => silent.on('open', res));
silent.send(JSON.stringify({ id: 1, result: 'forged' }));
// 4c. even a correctly paired second connection can't kick out the live one
const second = connectPaired('https://client');
assert.equal((await second.done).ok, true);
assert.equal(await second.closed, 1013, 'second paired connection refused while the first is alive');

assert.match((await run('easyeda_bridge_status')).content[0].text, /^connected \(extension /);
assert.deepEqual(silentMsgs, ['challenge'], 'unpaired socket only ever saw the challenge');
assert.deepEqual(wrongSids, [], 'every request carries the session id (the challenge) of its paired connection');
await new Promise(res => setTimeout(res, 500));
assert.ok(heartbeats >= 1, 'paired extension receives heartbeats (it reconnects when they stop)');
assert.ok(!silentMsgs.includes('heartbeat'), 'unpaired sockets get no heartbeat');
silent.close();
r = await run('easyeda_erc_run');
assert.ok(!r.isError);
assert.equal(JSON.parse(r.content[0].text)[0].rule, 'unconnected pin');
r = await run('easyeda_schematic_search_device', { query: '100nF 0402' });
assert.equal(JSON.parse(r.content[0].text)[0].key, '100nF 0402', 'params forwarded');
r = await run('easyeda_schematic_create_pin_net', { primitiveId: 'p1', pinNumber: 3, net: 'VBUS' });
assert.deepEqual(JSON.parse(r.content[0].text), { net: 'VBUS', pin: 3 }, 'write tool params forwarded');
r = await run('easyeda_schematic_create_component', { uuid: 'x', libraryUuid: 'y', x: 0, y: 0, rotation: 45 });
assert.equal(r.isError, true, 'bad rotation rejected by schema');
// Edits that delete/modify/move need a checkpoint of the open document (server check; the hook checks its age).
r = await run('easyeda_schematic_delete', { primitiveIds: ['p-x'] });
assert.equal(r.isError, true, 'schematic delete without a checkpoint refused');
assert.match(r.content[0].text, /checkpoint/);
r = await run('easyeda_pcb_place', { moves: [{ part: 'U3', x_mm: 1, y_mm: -1 }] });
assert.equal(r.isError, true, 'pcb_place without a PCB checkpoint refused');
await run('easyeda_checkpoint', { label: 'schema-tests' });
await run('easyeda_pcb_checkpoint', { label: 'schema-tests' });
// Exact argument shapes Claude used in the schematic-ldo eval: the REAL schemas must accept them (mocks don't validate).
for (const [tool, args] of [
  ['easyeda_schematic_create_component', { uuid: 'dev-ams1117', libraryUuid: 'lcsc', x: 600, y: 400 }],
  ['easyeda_schematic_create_pin_net', { primitiveId: 'p-dev-ams1117-600-400', pinNumber: 1, net: 'GND' }],
  ['easyeda_schematic_create_pin_net', { primitiveId: 'p-x', pinNumber: 'A1', net: 'GND' }],
  ['easyeda_schematic_create_net_flag', { type: 'Ground', net: 'GND', x: 600, y: 500 }],
  ['easyeda_schematic_create_wire', { points: [0, 0, 10, 0], net: 'GND' }],
  ['easyeda_schematic_delete', { primitiveIds: ['p-x'] }],
  ['easyeda_pcb_import_changes', {}],
  ['easyeda_pcb_create_board_outline', { width_mm: 30, height_mm: 20 }],
  ['easyeda_pcb_auto_layout', {}],
  ['easyeda_pcb_move_component', { primitiveId: 'e1', x_mm: 5, y_mm: 5, rotation: 90, layer: 'top' }],
  ['easyeda_pcb_create_pour', { net: 'GND', layer: 'bottom', x_mm: 0, y_mm: 0, width_mm: 30, height_mm: 20 }],
  ['easyeda_pcb_auto_route', { ignoreNets: ['GND'] }],
]) {
  r = await run(tool, args);
  assert.ok(!r.isError, `${tool} rejected ${JSON.stringify(args)}: ${r.content[0].text}`);
}
r = await run('easyeda_canvas_image');
assert.equal(r.content[0].type, 'image', 'canvas comes back as an image block');
r = await run('easyeda_schematic_modify_component', { primitiveId: 'p1', designator: 'J1', otherProperty: { Value: '10k' } });
assert.deepEqual(JSON.parse(r.content[0].text).params, { primitiveId: 'p1', designator: 'J1', otherProperty: { Value: '10k' } }, 'only given fields forwarded');
// checkpoint -> file on disk -> restore sends the same source back; bad names rejected
r = await run('easyeda_checkpoint', { label: 'before-layout' });
const ck = JSON.parse(r.content[0].text);
assert.match(ck.file, /^page1-before-layout-.*\.esch$/, 'checkpoint file written');
const state = JSON.parse(readFileSync(join(BACKUPS, 'state.json'), 'utf8'));
assert.equal(state.lastCheckpoint.file, ck.file, 'checkpoint recorded in the state file for hooks');
r = await run('easyeda_restore_checkpoint', { file: ck.file });
assert.equal(JSON.parse(r.content[0].text).restored, true, 'restore round-trips the source');
r = await run('easyeda_restore_checkpoint', { file: '../../etc/passwd' });
assert.equal(r.isError, true, 'path traversal rejected');
// a checkpoint of page1 must not overwrite another page that is open now
fake.schUuid = 'page2';
fake.calls.length = 0;
r = await run('easyeda_restore_checkpoint', { file: ck.file });
assert.equal(r.isError, true, 'restore onto a different page refused');
assert.match(r.content[0].text, /another document/);
assert.ok(!fake.calls.some(c => c.method === 'set_document_source'), 'nothing was sent to EasyEDA');
fake.schUuid = 'page1';
r = await run('easyeda_restore_checkpoint', { file: ck.file });
assert.equal(fake.calls.at(-1).params.expectUuid, 'page1', 'extension gets the uuid to re-check');
// long names (uuid + label + timestamp > 60 chars) must still restore
r = await run('easyeda_pcb_checkpoint', { label: 'a-long-label-for-a-checkpoint-name' });
const lck = JSON.parse(r.content[0].text);
assert.ok(lck.file.length > 60, 'name is longer than 60 chars');
r = await run('easyeda_pcb_restore_checkpoint', { file: lck.file });
assert.equal(JSON.parse(r.content[0].text).restored, true, 'long checkpoint name restores');
// PCB checkpoint: separate file type and state key, same safety
r = await run('easyeda_pcb_checkpoint', { label: 'before-reroute' });
const pck = JSON.parse(r.content[0].text);
assert.match(pck.file, /^pcb1-before-reroute-.*.epcb$/, 'pcb checkpoint file written');
assert.equal(JSON.parse(readFileSync(join(BACKUPS, 'state.json'), 'utf8')).lastPcbCheckpoint.file, pck.file, 'pcb checkpoint recorded');
r = await run('easyeda_pcb_restore_checkpoint', { file: pck.file });
assert.equal(JSON.parse(r.content[0].text).restored, true, 'pcb restore round-trips the source');
fake.pcbUuid = 'pcb2';
r = await run('easyeda_pcb_restore_checkpoint', { file: pck.file });
assert.equal(r.isError, true, 'pcb restore onto a different PCB refused');
fake.pcbUuid = 'pcb1';
// External router round trip: checkpoint, DSN out, router, SES back, fill, DRC decides
fake.drc = [];
fake.calls.length = 0;
r = await run('easyeda_pcb_freeroute', { passes: 5 });
assert.ok(!r.isError, r.content[0].text);
let fr = JSON.parse(r.content[0].text);
assert.equal(fr.verdict, 'clean'); assert.match(fr.checkpoint, /before-freeroute/);
assert.deepEqual(fr.keepouts, { fromUnnettedHoles: 0, skippedNettedHoles: 0 }, 'slot keep-outs are read and counted');
assert.deepEqual(fake.calls.map(x => x.method).filter(m => /dsn|ses|rebuild|^drc$/.test(m)), ['pcb_export_dsn', 'pcb_import_ses', 'pcb_rebuild_pours', 'drc'], 'order');
// slot_retry: a route that leaves Slot Region errors is cleared and routed again with a keep-out at each named place
fake.dsn = '(pcb demo (structure (layer TopLayer (type signal)) (layer BottomLayer (type signal)) (boundary(path signal 0 0 0 0 787.4 1181.1 787.4 1181.1 0 0 0 )) (rule(clear 6.13))))';
fake.calls.length = 0;
const slotErr = { type: 'Safe Spacing', x_mm: 9.04, y_mm: -9.05, obj1: 'Track a', obj2: 'Slot Region b', actual_mm: 0.17, required_mm: 0.3 };
fake.drcSeq = [[slotErr], []];
r = await run('easyeda_pcb_freeroute', { passes: 5 });
assert.ok(!r.isError, r.content[0].text);
fr = JSON.parse(r.content[0].text);
assert.notEqual(fr.verdict, 'clean', 'without slot_retry the slot error is reported, not hidden');
assert.ok(!fake.calls.some(x => x.method === 'pcb_clear_routing'), 'no retry unless asked');
fake.calls.length = 0;
r = await run('easyeda_pcb_freeroute', { passes: 5, slot_retry: true, keep_routed: true });
assert.equal(r.isError, true); assert.match(r.content[0].text, /cannot be used together/);
assert.ok(!fake.calls.some(x => /document_source|export_dsn|clear_routing/.test(x.method)), 'refused before touching the board');
fake.drcSeq = [[slotErr], []]; fake.calls.length = 0;
r = await run('easyeda_pcb_freeroute', { passes: 5, slot_retry: true });
assert.ok(!r.isError, r.content[0].text);
fr = JSON.parse(r.content[0].text);
assert.equal(fr.verdict, 'clean'); assert.equal(fr.keepouts.slotRetry.fencedPoints, 1);
assert.deepEqual(fake.calls.map(x => x.method).filter(m => /clear_routing|dsn|ses|^drc$/.test(m)), ['pcb_export_dsn', 'pcb_import_ses', 'drc', 'pcb_clear_routing', 'pcb_export_dsn', 'pcb_import_ses', 'drc'], 'route, clear, route again');
// B11: the fence size is a setting, and a spot named again after its fence gets a 1.5x bigger fence
fake.drcSeq = [[slotErr], [slotErr], []]; fake.calls.length = 0;
r = await run('easyeda_pcb_freeroute', { passes: 5, slot_retry: true, slot_fence_mm: 0.8 });
assert.ok(!r.isError, r.content[0].text);
fr = JSON.parse(r.content[0].text);
assert.equal(fr.verdict, 'clean'); assert.equal(fr.keepouts.slotRetry.fencedPoints, 1, 'the same spot is grown, not fenced twice');
assert.deepEqual(fr.keepouts.slotRetry.fenceMm, [1.2], '0.8 mm grown once to 1.2 mm');
// C2: fix_drc re-routes the nets at the error points; a round that does not help is undone
fake.calls.length = 0; fake.nearby = { tracks: [{ net: 'SDA', width_mm: 0.2 }], vias: [] };
fake.drcSeq = [[slotErr, slotErr], [slotErr]];
r = await run('easyeda_pcb_fix_drc', { tries: 1 });
assert.ok(!r.isError, r.content[0].text);
let fx = JSON.parse(r.content[0].text);
assert.deepEqual([fx.errorsBefore, fx.errorsAfter], [2, 1]); assert.deepEqual(fx.rounds[0].nets, ['SDA']);
assert.deepEqual(fake.calls.map(x => x.method).filter(m => /document_source|delete_tracks|auto_route|^drc$/.test(m)), ['pcb_document_source', 'drc', 'pcb_delete_tracks', 'pcb_auto_route', 'drc', 'pcb_document_source'], 'checkpoint, DRC, delete, route, DRC');
fake.calls.length = 0; fake.drcSeq = [[slotErr], [slotErr, slotErr], [slotErr]];
fx = JSON.parse((await run('easyeda_pcb_fix_drc', { tries: 3 })).content[0].text);
assert.equal(fx.rounds.length, 1); assert.equal(fx.rounds[0].undone, true); assert.match(fx.stopped, /undone/);
assert.ok(fake.calls.some(x => x.method === 'pcb_set_document_source'), 'worse result put back');
fake.calls.length = 0; fake.nearby = { tracks: [], vias: [] }; fake.drcSeq = [[slotErr]];
fx = JSON.parse((await run('easyeda_pcb_fix_drc', {})).content[0].text);
assert.match(fx.stopped, /part moved/); assert.ok(!fake.calls.some(x => x.method === 'pcb_delete_tracks'), 'nothing deleted when no net is found');
fake.nearby = undefined;
fake.drc = []; fake.drcSeq = undefined;
fake.dsn = '(pcb NOSES)'; fake.calls.length = 0;
r = await run('easyeda_pcb_freeroute');
assert.equal(r.isError, true, 'no session file is an error');
assert.ok(!fake.calls.some(x => x.method === 'pcb_import_ses'), 'nothing imported without a result');
// while the router works: status shows it, PCB edits are refused, cancel ends it and nothing is imported (gap G2)
fake.dsn = '(pcb SLOW)'; fake.calls.length = 0;
const slow = run('easyeda_pcb_freeroute');
await new Promise(res => setTimeout(res, 2500));
let st = JSON.parse((await run('easyeda_pcb_freeroute_status')).content[0].text);
assert.equal(st.running, true, 'status says the router is running');
r = await run('easyeda_pcb_add_via', { net: 'GND', x_mm: 1, y_mm: -1 });
assert.equal(r.isError, true, 'PCB edit refused while the router runs');
assert.match(r.content[0].text, /FreeRouting is routing/);
assert.ok(!fake.calls.some(x => x.method === 'pcb_add_via'), 'the edit never reached EasyEDA');
assert.equal(JSON.parse((await run('easyeda_pcb_freeroute_cancel')).content[0].text).cancelled, true);
r = await slow;
assert.equal(r.isError, true); assert.match(r.content[0].text, /cancelled/);
assert.ok(!fake.calls.some(x => x.method === 'pcb_import_ses'), 'a cancelled route imports nothing');
st = JSON.parse((await run('easyeda_pcb_freeroute_status')).content[0].text);
assert.equal(st.running, false, 'router state is clear after the cancel');
r = await run('easyeda_pcb_add_via', { net: 'GND', x_mm: 1, y_mm: -1 });
assert.ok(!r.isError, 'edits work again');
fake.dsn = undefined; fake.drc = undefined;
// any edit clears the recorded DRC, so the export gate cannot trust a DRC taken before the edit
const readState = () => JSON.parse(readFileSync(join(BACKUPS, 'state.json'), 'utf8'));
const saveState = patch => writeFileSync(join(BACKUPS, 'state.json'), JSON.stringify({ ...readState(), ...patch }));
writeFileSync(join(BACKUPS, 'state.json'), JSON.stringify({ ...readState(), lastDrc: { total: 0, clearance: 0, unconnected: 0 } }));
await run('easyeda_pcb_components');
assert.ok(readState().lastDrc, 'a read keeps the DRC');
await run('easyeda_pcb_move_component', { primitiveId: 'e1', x_mm: 1, y_mm: 1 });
assert.equal(readState().lastDrc, null, 'an edit clears the DRC');
// #29: records carry their document, so a checkpoint or DRC of one page/PCB never unlocks another
assert.equal(readState().lastCheckpoint.doc, 'page1', 'schematic checkpoint records its page');
assert.equal(readState().lastPcbCheckpoint.doc, 'pcb1', 'PCB checkpoint records its PCB');
fake.schUuid = 'page2';
fake.calls.length = 0;
r = await run('easyeda_schematic_modify_component', { primitiveId: 'p1', designator: 'R9' });
assert.equal(r.isError, true, 'checkpoint of page1 does not cover page2');
assert.ok(!fake.calls.some(c => c.method === 'modify_component'), 'nothing sent to EasyEDA');
r = await run('easyeda_schematic_delete_all', { confirm: 'DELETE ALL' });
assert.equal(r.isError, true, 'delete_all on another page refused');
fake.schUuid = 'page1';
fake.pcbUuid = 'pcb2';
r = await run('easyeda_pcb_delete_tracks', { nets: ['GND'] });
assert.equal(r.isError, true, 'PCB checkpoint of pcb1 does not cover pcb2');
fake.drc = [];
r = await run('easyeda_drc_run');
assert.ok(!r.isError);
assert.deepEqual([readState().lastDrc.pcb, readState().lastDrc.total], ['pcb2', 0], 'clean DRC recorded with its PCB');
fake.pcbUuid = 'pcb1';
r = await run('easyeda_pcb_export_fab');
assert.equal(r.isError, true, 'clean DRC of pcb2 does not unlock export of pcb1');
assert.match(r.content[0].text, /another PCB/);
r = await run('easyeda_drc_run');
// review 2026-12-06 F-15: a schematic edit without a PCB import makes the clean DRC stale
saveState({ schDirty: true });
r = await run('easyeda_pcb_export_fab');
assert.equal(r.isError, true, 'export refused while the schematic changed since the last PCB import');
assert.match(r.content[0].text, /pcb_import_changes/);
saveState({ lastPcbCheckpoint: null });
r = await run('easyeda_pcb_import_changes');
assert.equal(r.isError, true, 'import_changes needs a PCB checkpoint of the open PCB (it forces the import and can delete footprints)');
r = await run('easyeda_pcb_checkpoint');
assert.ok(!r.isError, r.content[0].text);
r = await run('easyeda_pcb_import_changes');
assert.ok(!r.isError, `import after a checkpoint: ${r.content[0].text}`);
assert.equal(readState().schDirty, false, 'a successful import clears the dirty flag');
r = await run('easyeda_drc_run');
r = await run('easyeda_pcb_export_fab');
assert.ok(!r.isError, `export after a clean DRC of this PCB: ${r.content[0].text}`);
// review F-14: the server repeats the age and file checks of the hook
saveState({ lastPcbCheckpoint: { ...readState().lastPcbCheckpoint, at: new Date(Date.now() - 31 * 60e3).toISOString() } });
r = await run('easyeda_pcb_route_checked', { checkpoint: false });
assert.equal(r.isError, true, 'a 31 minute old checkpoint does not unlock an uncheckpointed route');
assert.match(r.content[0].text, /older than 30 minutes/);
saveState({ lastPcbCheckpoint: { ...readState().lastPcbCheckpoint, at: new Date().toISOString(), file: 'deleted-file.epcb' } });
r = await run('easyeda_pcb_route_checked', { checkpoint: false });
assert.equal(r.isError, true, 'a checkpoint whose file is gone is no undo');
assert.match(r.content[0].text, /is gone/);
// processes on Windows can disagree by a few ms: a stamp 2 s in the future is not 'older than 30 minutes'
saveState({ lastPcbCheckpoint: { ...readState().lastPcbCheckpoint, at: new Date(Date.now() + 2000).toISOString(), file: 'deleted-file.epcb' } });
r = await run('easyeda_pcb_route_checked', { checkpoint: false });
assert.match(r.content[0].text, /is gone/, 'small clock skew is tolerated');
// review F-02: network paths are never read
for (const p of ['\\\\evil.example\\share\\x.enet', '//evil.example/share/x.enet']) {
  r = await run('easyeda_review_file', { path: p });
  assert.equal(r.isError, true, `${p} refused`);
  assert.match(r.content[0].text, /network paths/);
}
r = await run('easyeda_pcb_checkpoint'); // later cases need a valid checkpoint again
assert.ok(!r.isError, r.content[0].text);
fake.drc = [{ type: 'No Connection' }];
await run('easyeda_drc_run');
r = await run('easyeda_pcb_export_fab');
assert.equal(r.isError, true, 'dirty DRC blocks export in the server too');
fake.drc = undefined;
// set_net_width backs up the rules BEFORE changing them, so a refused change still has its backup
const before = readdirSync(BACKUPS).filter(f => f.endsWith('.rules.json')).length;
// C6/C9/C11/C14 tools run through the bridge (the fake has one unnamed part and no nets: empty but well-formed answers)
{
  let t = await run('easyeda_test_points', {}); assert.ok(!t.isError, t.content[0].text); assert.ok(Array.isArray(JSON.parse(t.content[0].text).missing));
  fake.nets = { nets: [{ net: '3V3', pins: ['U1-1', 'C1-1'] }, { net: 'GND', pins: ['U1-2', 'C1-2'] }, { net: 'SDA', pins: ['U1-3', 'R1-1'] }] };
  fake.calls.length = 0;
  t = await run('easyeda_test_points', { place: { x: 100, y: 100 } });
  assert.ok(!t.isError, t.content[0].text); assert.equal(JSON.parse(t.content[0].text).placed, 2, 'rails and ground only by default');
  const pp = fake.calls.find(x => x.method === 'place_parts').params;
  assert.deepEqual(pp.parts.map(q => `${q.tag}:${q.lcsc}:${q.y}`), ['TP1:C238131:100', 'TP2:C238131:140']);
  assert.deepEqual(pp.connections.map(c => c.net).sort(), ['3V3', 'GND']);
  t = await run('easyeda_test_points', { place: { x: 100, y: 800 }, all: true });
  assert.equal(t.isError, true, 'a column running off the sheet is refused'); assert.match(t.content[0].text, /off the sheet/);
  // easyeda_simulate: an explicit circuit needs no EasyEDA; schematic nets take the passives on them; injection refused
  t = await run('easyeda_simulate', { parts: [{ ref: 'VIN', type: 'V', nodes: ['IN', '0'], value: 'PULSE(0 5 0 1u 1u 10m 20m)' }, { ref: 'R1', type: 'R', nodes: ['IN', 'OUT'], value: '1k' }, { ref: 'C1', type: 'C', nodes: ['OUT', 'GND'], value: '1u' }], analysis: { type: 'tran', stop_s: 0.005 }, probes: ['OUT'] });
  assert.ok(!t.isError, t.content[0].text);
  let sim = JSON.parse(t.content[0].text);
  assert.equal(sim.ran, true); assert.ok(Math.abs(sim.results.OUT.final - 4.966) < 0.01, JSON.stringify(sim.results));
  assert.ok(existsSync(sim.plot) && existsSync(sim.deck) && sim.deck.startsWith(join(BACKUPS, 'sim')));
  fake.nets = { nets: [{ net: 'VIN', pins: ['R1-1', 'U1-3'] }, { net: 'OUT', pins: ['R1-2', 'C1-1'] }, { net: 'GND', pins: ['C1-2', 'U1-2'] }] };
  fake.components = [{ primitiveId: 'r', componentType: 'part', designator: 'R1', name: '10kΩ' }, { primitiveId: 'c', componentType: 'part', designator: 'C1', name: 'CL10', otherProperty: { Value: '100nF' } }, { primitiveId: 'u', componentType: 'part', designator: 'U1', name: 'AP2112K' }];
  t = await run('easyeda_simulate', { nets: ['VIN', 'OUT'], parts: [{ ref: 'VSRC', type: 'V', nodes: ['VIN', '0'], value: 'DC 0 AC 1' }], analysis: { type: 'ac', fstart_hz: 10, fstop_hz: 1e6 }, probes: ['OUT'] });
  assert.ok(!t.isError, t.content[0].text);
  sim = JSON.parse(t.content[0].text);
  assert.deepEqual(sim.parts.sort(), ['C1', 'R1', 'VSRC']); assert.deepEqual(sim.leftOut.map(l => l.ref), ['U1']);
  assert.match(readFileSync(sim.deck, 'utf8'), /^R1 vin out 10k$/m);
  t = await run('easyeda_simulate', { parts: [{ ref: 'V1', type: 'V', nodes: ['N$7', '0'], value: 'DC 5' }, { ref: 'RA', type: 'R', nodes: ['N$7', 'MID'], value: '10k' }, { ref: 'RB', type: 'R', nodes: ['MID', '0'], value: '10k' }], analysis: { type: 'op' }, probes: ['MID', 'N$7'] });
  assert.ok(!t.isError, t.content[0].text); sim = JSON.parse(t.content[0].text);
  assert.deepEqual(Object.keys(sim.results), ['MID', 'N$7'], 'results under the net names as given'); assert.equal(sim.plot, undefined, 'no plot for one point');
  t = await run('easyeda_simulate', { nets: ['VIN'], parts: [{ ref: 'R1', type: 'V', nodes: ['VIN', '0'], value: 'DC 5' }], analysis: { type: 'op' }, probes: ['VIN'] });
  assert.equal(t.isError, true); assert.match(t.content[0].text, /reuse schematic names R1/);
  t = await run('easyeda_simulate', { nets: ['NOPE'], analysis: { type: 'op' }, probes: ['VIN'] });
  assert.equal(t.isError, true); assert.match(t.content[0].text, /not in the schematic: NOPE/);
  t = await run('easyeda_simulate', { parts: [{ ref: 'V1', type: 'V', nodes: ['A', '0'], value: 'DC 5\n.control\nshell calc\n.endc' }, { ref: 'R1', type: 'R', nodes: ['A', '0'], value: '1k' }], analysis: { type: 'op' }, probes: ['A'] });
  assert.equal(t.isError, true, 'a control block hidden in a value is refused'); assert.match(t.content[0].text, /not one of/);
  // power tree and netlist diff through the bridge (same fake design: VIN -> R1 -> OUT, U1 has no IN/OUT pins)
  fake.nets = { nets: [{ net: 'VBUS', pins: ['J1-1 USB-VBUS Passive', 'U1-3 AMS1117-VIN Passive'] }, { net: '3V3', pins: ['U1-2 AMS1117-VOUT Passive', 'C1-1 C-1 Passive'] }, { net: 'GND', pins: ['U1-1 AMS1117-GND Passive', 'C1-2 C-2 Passive'] }] };
  fake.components = [{ primitiveId: 'j', componentType: 'part', designator: 'J1', name: 'USB-C' }, { primitiveId: 'u', componentType: 'part', designator: 'U1', name: 'AMS1117-3.3', footprint: 'SOT-223' }, { primitiveId: 'c', componentType: 'part', designator: 'C1', name: '10uF' }];
  t = await run('easyeda_power_tree', { loads: { '3V3': 200 } });
  assert.ok(!t.isError, t.content[0].text);
  const tree = JSON.parse(t.content[0].text);
  assert.equal(tree.regulators[0].out_ma, 200); assert.equal(tree.regulators[0].dissipation_w, 0.34); assert.deepEqual(tree.roots, ['VBUS']);
  t = await run('easyeda_power_tree', { loads: { NOPE: 1 } }); assert.equal(t.isError, true); assert.match(t.content[0].text, /not in the design: NOPE/);
  t = await run('easyeda_netlist_diff', {}); assert.ok(!t.isError, t.content[0].text);
  const snap = JSON.parse(t.content[0].text); assert.ok(snap.snapshot.startsWith(join(BACKUPS, 'netlists')) && existsSync(snap.snapshot)); assert.equal(snap.parts, 3);
  fake.components = [...fake.components.filter(c => c.designator !== 'C1'), { primitiveId: 'c', componentType: 'part', designator: 'C1', name: '22uF' }];
  t = await run('easyeda_netlist_diff', { compare_with: snap.snapshot }); assert.ok(!t.isError, t.content[0].text);
  assert.deepEqual(JSON.parse(t.content[0].text).partsChanged, [{ ref: 'C1', changes: [{ field: 'value', from: '10uF', to: '22uF' }] }]);
  // offline: two KiCad netlists, no EasyEDA call
  const kicad = (r2) => `(export (version "E") (components (comp (ref "R1") (value "10k") (footprint "R_0603")) (comp (ref "R2") (value "${r2}") (footprint "R_0603"))) (nets (net (code "1") (name "SDA") (node (ref "R1") (pin "1"))) (net (code "2") (name "SCL") (node (ref "R2") (pin "1")))))`;
  writeFileSync(join(BACKUPS, 'a.net'), kicad('4k7')); writeFileSync(join(BACKUPS, 'b.net'), kicad('2k2'));
  fake.calls.length = 0;
  t = await run('easyeda_netlist_diff', { before: join(BACKUPS, 'a.net'), after: join(BACKUPS, 'b.net') }); assert.ok(!t.isError, t.content[0].text);
  assert.equal(JSON.parse(t.content[0].text).partsChanged[0].ref, 'R2'); assert.equal(fake.calls.length, 0, 'offline mode makes no EasyEDA call');
  t = await run('easyeda_netlist_diff', { before: join(BACKUPS, 'a.net') }); assert.equal(t.isError, true); assert.match(t.content[0].text, /both before and after/);
  t = await run('easyeda_netlist_diff', { compare_with: join(BACKUPS, 'state.json') }); assert.equal(t.isError, true, 'only netlist files');
  fake.components = undefined;
  fake.nets = undefined;
  t = await run('easyeda_bom_report', {}); assert.ok(!t.isError, t.content[0].text);
  const bom = JSON.parse(t.content[0].text); assert.ok(bom.html.endsWith('.html') && bom.snapshot.endsWith('.bom.json'));
  t = await run('easyeda_bom_report', { compare_with: bom.snapshot }); assert.equal(JSON.parse(t.content[0].text).compare.same, true, 'compared with itself: same');
  t = await run('easyeda_bom_report', { compare_with: join(BACKUPS, 'x.json') }); assert.equal(t.isError, true, 'only .bom.json snapshots');
  t = await run('easyeda_board_manifest', { write: false }); assert.ok(!t.isError, t.content[0].text); assert.ok(!JSON.parse(t.content[0].text).file);
  const reqFile = join(BACKUPS, 'req.json'); writeFileSync(reqFile, JSON.stringify({ max_parts: 10 }));
  t = await run('easyeda_requirements_check', { path: reqFile }); assert.equal(JSON.parse(t.content[0].text).results[0].ok, true);
  writeFileSync(reqFile, '{oops'); t = await run('easyeda_requirements_check', { path: reqFile }); assert.equal(t.isError, true); assert.match(t.content[0].text, /not valid JSON/);
  t = await run('easyeda_requirements_check', { path: '//host/share/req.json' }); assert.equal(t.isError, true); assert.match(t.content[0].text, /network paths/);
}
// sweep 2026-12-06: free spots use the real board size, not 45 x 45 mm
fake.dsn = '(PCB "m" (resolution mm 1000) (structure (boundary (path signal 0 0 0 30 0 30 20 0 20 0 0)) (layer Top (type signal)) (layer Bot (type signal))))';
r = await run('easyeda_pcb_find_free_spots', {});
assert.ok(!r.isError, r.content[0].text);
assert.deepEqual([JSON.parse(r.content[0].text).params.board_w_mm, JSON.parse(r.content[0].text).params.board_h_mm], [30, 20], 'board size read from the outline');
// a net that is already routed narrower than the new width rule is named at once
fake.netWidthOk = true; fake.nearby = { tracks: [{ net: 'VBUS', width_mm: 0.254, from: [0, 0], to: [1, 0] }], vias: [] };
r = await run('easyeda_pcb_set_net_width', { nets: ['VBUS'], width_mm: 0.4 });
assert.match(JSON.parse(r.content[0].text).warning ?? '', /already routed narrower.*VBUS/);
rmSync(join(BACKUPS, JSON.parse(r.content[0].text).backup)); // the backup count is checked further down
fake.netWidthOk = false; fake.nearby = undefined; fake.dsn = undefined;

r = await run('easyeda_pcb_set_net_width', { nets: ['BATT+'], width_mm: 0.8 });
assert.equal(r.isError, true, 'refused change surfaced');
assert.equal(readdirSync(BACKUPS).filter(f => f.endsWith('.rules.json')).length, before + 1, 'backup written before the change');
{
  // F-13: the backup names its PCB; it is not restored onto another PCB, and old bare backups still restore
  const bf = readdirSync(BACKUPS).filter(f => f.endsWith('.rules.json')).sort().pop();
  const saved = JSON.parse(readFileSync(join(BACKUPS, bf), 'utf8'));
  assert.ok(saved.pcb, 'backup records the PCB');
  assert.ok(saved.snapshot?.config, 'and the rules');
  const prevPcb = fake.pcbUuid; fake.pcbUuid = 'pcb-other';
  let rr = await run('easyeda_pcb_restore_design_rules', { file: bf });
  assert.equal(rr.isError, true); assert.match(rr.content[0].text, /another PCB/);
  fake.pcbUuid = prevPcb;
  rr = await run('easyeda_pcb_restore_design_rules', { file: bf });
  assert.ok(!rr.isError, rr.content[0].text);
  assert.ok(fake.calls.some(c => c.method === 'pcb_restore_design_rules' && c.params.saved?.config), 'the snapshot itself is sent');
  const old = 'rules-Old-2026-01-01T00-00-00-000Z.rules.json';
  writeFileSync(join(BACKUPS, old), JSON.stringify({ config: { Physics: {} }, netRules: [] }));
  rr = await run('easyeda_pcb_restore_design_rules', { file: old });
  assert.ok(!rr.isError, 'an old backup without a PCB id still restores');
  rmSync(join(BACKUPS, old));
}
// delete_all only lists the open page's components
fake.calls.length = 0;
r = await run('easyeda_schematic_delete_all', { confirm: 'DELETE ALL' });
assert.equal(fake.calls.find(c => c.method === 'components').params.currentPage, true, 'delete_all asks for the open page only');
r = await run('easyeda_pcb_restore_checkpoint', { file: ck.file });
assert.equal(r.isError, true, 'a schematic checkpoint cannot be restored as a PCB');
r = await run('easyeda_pcb_restore_checkpoint', { file: '../../etc/passwd' });
assert.equal(r.isError, true, 'pcb path traversal rejected');
r = await run('easyeda_schematic_connect', { connections: [{ part: 'U2', pin: 4, net: 'VBUS_5V' }] });
assert.ok(!r.isError, 'connect schema accepts designator + numeric pin');
const tl = (await client.listTools()).tools;
assert.equal(tl.find(t => t.name === 'easyeda_schematic_nets').annotations.readOnlyHint, true, 'reads annotated');
assert.equal(tl.find(t => t.name === 'easyeda_schematic_delete').annotations.destructiveHint, true, 'deletes annotated');
// engine tools run end to end through the bridge (the fake extension has no parts, so the findings are empty)
for (const t of ['easyeda_review', 'easyeda_bringup_plan']) {
  r = await run(t);
  assert.ok(!r.isError, `${t}: ${r.content[0].text}`);
  assert.ok(JSON.parse(r.content[0].text), `${t} returns JSON`);
}
assert.equal(tl.find(t => t.name === 'easyeda_review').annotations.readOnlyHint, true, 'review is read-only');
// find_part searches several ways and returns a compact ranked list
fake.calls.length = 0;
r = await run('easyeda_find_part', { part: 'STM32F405RGT6', package: 'LQFP-64' });
assert.ok(!r.isError, r.content[0].text);
assert.ok(fake.calls.filter(c => c.method === 'search_device').length >= 3, 'several queries tried');
assert.equal(JSON.parse(r.content[0].text).verdict, 'not-found');
r = await run('easyeda_schematic_add_note', { x: 100, y: 200, text: 'U5 IST8310: not in library - LCSC C2683055' });
assert.ok(!r.isError && fake.calls.at(-1).method === 'add_note', 'note forwarded');
r = await run('easyeda_schematic_add_note', { x: 0, y: 0, text: 'x', color: 'red' });
assert.equal(r.isError, true, 'color must be #RRGGBB');
r = await run('easyeda_list_blocks');
assert.ok(JSON.parse(r.content[0].text).some(b => b.name === 'tp4056_charger'), 'blocks listed');
r = await run('easyeda_schematic_place_block', { block: 'ldo_3v3_ap2112k', x: 300, y: 300, instance: 'LDO', ports: { VIN: 'BATT+', VOUT: '3V3' } });
assert.equal(JSON.parse(r.content[0].text).connected, 8, 'block expanded to parts + 8 connections');
r = await run('easyeda_schematic_place_parts', { parts: [{ tag: 'C_A', lcsc: 'c1525', x: 10, y: 20 }, { tag: 'R_B', lcsc: 'C25744', x: 200, y: 20 }], connections: [{ tag: 'C_A', pin: 1, net: '3V3' }, { tag: 'R_B', pin: '2', net: 'GND' }] });
assert.equal(JSON.parse(r.content[0].text).connected, 2, 'place_parts forwards parts + connections');
assert.equal(fake.calls.at(-1).params.parts[0].lcsc, 'C1525', 'LCSC upper-cased');
{ const neg = await run('easyeda_schematic_place_parts', { parts: [{ tag: 'C_N', lcsc: 'C1525', x: 100, y: -20 }] }); assert.equal(neg.isError, true); assert.match(neg.content[0].text, /left of or above the sheet/); }
r = await run('easyeda_schematic_place_parts', { parts: [{ tag: 'C_A', lcsc: 'C1525', x: 0, y: 0 }], connections: [{ tag: 'U9', pin: 1, net: 'X' }] });
assert.equal(r.isError, true, 'connection to an unknown tag refused before touching EasyEDA');
r = await run('easyeda_schematic_place_parts', { parts: [{ tag: 'A', lcsc: 'C1', x: 0, y: 0 }, { tag: 'A', lcsc: 'C2', x: 0, y: 0 }] });
assert.equal(r.isError, true, 'duplicate tags refused');
r = await run('easyeda_schematic_place_block', { block: 'ldo_3v3_ap2112k', x: 0, y: 0, ports: { BOGUS: 'X' } });
assert.equal(r.isError, true, 'unknown port rejected before touching EasyEDA');
r = await run('easyeda_pcb_place', { moves: [{ part: 'U3', x_mm: 22.5, y_mm: -12.9, rotation: 0 }] });
assert.ok(!r.isError, 'pcb_place schema');
// C8: part facts are cached and served, marked as cached, when EasyEDA cannot answer
fake.verify = { C1525: { found: true, part: 'CL05B104KO5NNNC', class: 'Basic Part' } };
r = await run('easyeda_verify_parts', { lcsc: ['C1525'] }); assert.equal(JSON.parse(r.content[0].text).C1525.found, true);
fake.verify = 'down';
r = await run('easyeda_verify_parts', { lcsc: ['C1525', 'C2'] });
assert.ok(!r.isError, r.content[0].text);
{ const v = JSON.parse(r.content[0].text); assert.equal(v.C1525.cached, true); assert.ok(v.C1525.readAt); assert.match(v.note, /read earlier.*missing/); }
r = await run('easyeda_verify_parts', { lcsc: ['C2'] }); assert.equal(r.isError, true, 'nothing cached: the real error');
fake.verify = undefined;
r = await run('easyeda_verify_parts', { lcsc: ['nope'] });
assert.equal(r.isError, true, 'verify_parts rejects non-LCSC ids');
r = await run('easyeda_schematic_modify_sheet_size', { size: 'B5' });
assert.equal(r.isError, true, 'sheet size enum');
r = await run('easyeda_schematic_delete_all', { confirm: 'yes' });
assert.equal(r.isError, true, 'delete_all refuses without the exact confirm phrase');
r = await run('easyeda_drc_run');
assert.equal(r.isError, true);
assert.match(r.content[0].text, /no PCB open/, 'extension error surfaced');
r = await run('easyeda_bom_generate');
assert.equal(r.isError, true);
assert.match(r.content[0].text, /did not answer/, 'timeout instead of hang');
assert.match(r.content[0].text, /may still complete/, 'a timed-out call is not reported as never run');
assert.doesNotMatch(r.content[0].text, /bridge offline/, 'a timeout is not reported as offline');

// #35: only the newest EASYEDA_BACKUP_KEEP (3 here) checkpoints per document are kept
for (let i = 0; i < 4; i++) await run('easyeda_pcb_checkpoint', { label: `prune-${i}` });
assert.equal(readdirSync(BACKUPS).filter(f => f.startsWith('pcb1-') && f.endsWith('.epcb')).length, 3, 'old PCB checkpoints pruned');
assert.ok(readdirSync(BACKUPS).some(f => f.startsWith('page1-')), 'other documents untouched');

// 5. EasyEDA drops mid-call -> the call fails at once with 'offline', not after its timeout
const hung = run('easyeda_bom_generate'); // fake extension never answers 'bom'
await new Promise(res => setTimeout(res, 100));
const t0 = Date.now();
ext.close();
r = await hung;
assert.equal(r.isError, true);
assert.match(r.content[0].text, /bridge offline/, 'pending call rejected on disconnect');
assert.ok(Date.now() - t0 < 800, 'rejected before the 1 s timeout');

// 6. a silent holder (reloaded extension whose socket stayed open) is replaced by a working newcomer
const dead = connectPaired('https://client'); // pairs, then never answers anything
assert.equal((await dead.done).ok, true);
await new Promise(res => setTimeout(res, 100));
const fresh = connectPaired('https://client');
fresh.ws.on('message', d => { const { id, method, type } = JSON.parse(d); if (!type) fresh.ws.send(JSON.stringify({ id, result: { echo: method } })); });
assert.equal((await fresh.done).ok, true);
await new Promise(res => setTimeout(res, 2500)); // server's 2 s liveness ping on the dead holder
r = await run('easyeda_project_info');
assert.ok(!r.isError, `fresh connection serves calls: ${r.content[0].text}`);
assert.equal(JSON.parse(r.content[0].text).echo, 'project_info');
dead.ws.close(); fresh.ws.close();

// 6b. #30: an extension older than the server needs is refused with one clear message, not "method not allowed"
const oldExt = connectPaired('https://client');
oldExt.ws.on('message', d => { const { id, method, type } = JSON.parse(d); if (!type) oldExt.ws.send(JSON.stringify({ id, result: method === 'ping' ? { pong: true, version: '0.25.2' } : { echo: method } })); });
assert.equal((await oldExt.done).ok, true);
await new Promise(res => setTimeout(res, 2500)); // replaces the silent holder from 6
assert.match((await run('easyeda_bridge_status')).content[0].text, /too old.*0\.25\.2.*0\.25\.4/, 'status names both versions');
r = await run('easyeda_project_info');
assert.equal(r.isError, true, 'tools refused on a too-old extension');
assert.match(r.content[0].text, /Install the matching claude-bridge/);
oldExt.ws.close();

// 6c. inner-layer copper needs extension 0.30.0: an older build would silently draw it on TOP
await new Promise(res => setTimeout(res, 300));
const prev = connectPaired('https://client');
prev.ws.on('message', d => { const { id, method, type, params } = JSON.parse(d); if (!type) prev.ws.send(JSON.stringify({ id, result: method === 'ping' ? { pong: true, version: '0.29.0' } : { echo: method, params } })); });
assert.equal((await prev.done).ok, true);
await new Promise(res => setTimeout(res, 2500));
const pourArgs = layer => ({ net: 'GND', layer, x_mm: 0, y_mm: 0, width_mm: 30, height_mm: 20 });
r = await run('easyeda_pcb_create_pour', pourArgs('inner1'));
assert.equal(r.isError, true, 'inner pour refused on 0.29.0');
assert.match(r.content[0].text, /0\.30\.0/, 'names the version needed');
r = await run('easyeda_pcb_create_pour', pourArgs('bottom'));
assert.ok(!r.isError, `outer pour still works: ${r.content[0].text}`);
prev.ws.close();

// 7. repeated wrong codes lock pairing for a minute, even for the right code
for (let i = 0; i < 5; i++) await connectPaired('https://client', 'WRONGCODE2345678').done;
assert.match((await connectPaired('https://client').done).reason, /too many/, 'locked out after repeated wrong codes');
assert.match((await run('easyeda_bridge_status')).content[0].text, /Last connection attempt was rejected \(too many/, 'status explains the rejection');

await client.close();
console.log('all bridge checks passed');
process.exit(0);
