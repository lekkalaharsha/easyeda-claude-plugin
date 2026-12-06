// The code the CLI transport sends into the editor, run here against a fake `eda` the way the editor runs it (task #83).
// Needs the built bundle (easyeda-plugin/server/cli-handlers.js), so it runs after `npm run build`.
import assert from 'node:assert/strict';
import { buildInvokeCode } from '../src/cli-transport.js';
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const deleted = [];
const prim = ids => ({ getAllPrimitiveId: async () => ids, delete: async id => { deleted.push(id); return true; } });
const eda = {
  sys_Environment: { getEditorCurrentVersion: () => '4.1.126' },
  dmt_SelectControl: { getCurrentDocumentInfo: async () => ({ documentType: 3, uuid: 'pcb-1', tabId: 't' }) },
  pcb_PrimitiveLine: prim(['L1']), pcb_PrimitiveVia: prim([]), pcb_PrimitivePad: prim([]), pcb_PrimitivePour: prim([]), pcb_PrimitivePolyline: prim([]),
};
const inEditor = (method, params) => new AsyncFunction('eda', buildInvokeCode(method, params))(eda);

const ping = await inEditor('ping', {});
assert.equal(ping.pong, true);
assert.equal(ping.eda, '4.1.126');
assert.match(ping.version, /^\d+\.\d+\.\d+$/);
// parameters travel inside the code, so a huge session file (hundreds of KB) is not limited by the command line
const big = 'x'.repeat(300000);
assert.ok(buildInvokeCode('pcb_import_ses', { ses: big }).length > 300000);
const del = await inEditor('pcb_delete_objects', { ids: ['L1', 'NOPE'] });
assert.deepEqual([del.deleted, del.notFound], [['L1'], ['NOPE']]);
assert.deepEqual(deleted, ['L1']);
// the allowlist is the same as the extension's: nothing else can be named
for (const m of ['eval', 'run_script', 'constructor', '__proto__', 'toString', 'hasOwnProperty'])
  await assert.rejects(inEditor(m, {}), /method not allowed/, m);
// quotes and line breaks in parameters cannot break out of the data
const tricky = await inEditor('pcb_delete_objects', { ids: ['"; throw new Error("pwned"); //', "a'b\nc"] });
assert.deepEqual(tricky.notFound.length, 2);
console.log('cli transport ok');
