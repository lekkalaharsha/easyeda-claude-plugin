// B7: a second Claude session finds the first port taken and listens on the next one, and says so in bridge_status.
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import { devNull, tmpdir } from 'node:os';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import net from 'node:net';

const [A, B] = [52791, 52792];
const dir = mkdtempSync(join(tmpdir(), 'easyeda-ports-'));
writeFileSync(join(dir, 'pairing'), 'abcd-efgh-jklm-npqr\n');
const squatter = net.createServer().listen(A, '127.0.0.1');
await new Promise(res => squatter.on('listening', res));
const start = async env => {
  const client = new Client({ name: 'ports', version: '0' });
  await client.connect(new StdioClientTransport({
    command: 'node', args: [fileURLToPath(new URL('../../easyeda-plugin/server/index.mjs', import.meta.url))],
    env: { ...process.env, EASYEDA_BRIDGE_LOG: devNull, EASYEDA_BACKUP_DIR: dir, EASYEDA_STATE_FILE: join(dir, 'state.json'), EASYEDA_TRANSPORT: 'bridge', EASYEDA_PAIRING_FILE: join(dir, 'pairing'), EASYEDA_BRIDGE_PORT: '', ...env },
    stderr: 'ignore',
  }));
  await new Promise(res => setTimeout(res, 500));
  return client;
};
const status = async c => (await c.callTool({ name: 'easyeda_bridge_status', arguments: {} })).content[0].text;

let c = await start({ EASYEDA_BRIDGE_PORTS: `${A},${B}` });
assert.match(await status(c), new RegExp(`listens on port ${B}.*Choose Port`), 'fell back to the second port and tells the user');
// the server really listens there
await new Promise((res, rej) => { const s = net.connect(B, '127.0.0.1', () => { s.end(); res(); }); s.on('error', rej); });
await c.close();

c = await start({ EASYEDA_BRIDGE_PORTS: `${A}` });
assert.match(await status(c), /in use/, 'every port taken: a clear error');
await c.close();

c = await start({ EASYEDA_BRIDGE_PORT: String(A), EASYEDA_BRIDGE_PORTS: `${A},${B}` });
assert.match(await status(c), /in use/, 'a fixed port does not fall back');
await c.close();
squatter.close();
console.log('ports ok');
process.exit(0);
