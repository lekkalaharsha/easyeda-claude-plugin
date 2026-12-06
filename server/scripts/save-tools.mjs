// Saves the real server's tools/list into the eval mocks, so mocked runs advertise the real schemas.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { devNull } from 'node:os';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const client = new Client({ name: 'save-tools', version: '0' });
await client.connect(new StdioClientTransport({
  command: 'node',
  args: [fileURLToPath(new URL('../../easyeda-plugin/server/index.mjs', import.meta.url))],
  env: { ...process.env, EASYEDA_BRIDGE_LOG: devNull, EASYEDA_BRIDGE_PORT: '52798' },
  stderr: 'ignore',
}));
const out = new URL('../../easyeda-plugin/evals/mocks/easyeda/_tools.json', import.meta.url);
const { tools } = await client.listTools();
writeFileSync(out, JSON.stringify({ tools }, null, 2) + '\n');
console.log(`saved ${tools.length} tools -> ${fileURLToPath(out)}`);
await client.close();
process.exit(0);
