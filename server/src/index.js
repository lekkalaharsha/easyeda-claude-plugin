// EasyEDA <-> Claude bridge server.
// stdio: MCP server for Claude Code.  ws://127.0.0.1:PORT: the EasyEDA "Claude Bridge" extension connects here.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { WebSocketServer } from 'ws';
import { z } from 'zod';
import { buildNets, mergePages } from '../../extension/src/parse.ts';
import { BLOCKS, expandBlock, offSheetParts } from './blocks.js';
import { designCheck, judgeFeasibility, judgeRoute, netsToReroute, slotViolationPoints } from './check.js';
import { bringupPlan, partQueries, rankParts, reconcileParts, reviewDesign } from './engine.js';
import { CALC_TYPES, calc, compactParts } from './calc.js';
import { cliCall, cliUsable, transportMode } from './cli-transport.js';
import { judgeDfm, readDsnFacts } from './dfm.js';
import { renderReport } from './report.js';
import { loadPackage, renderFabReport, verifyFabPackage } from './fabcheck.js';
import { planPlacement } from './place.js';
import { readEnet, unconnectedFindings } from './enet.js';
import { boardManifest, bomCompare, bomHtml, bomLines, checkRequirements, readKicadNet, testPointPlan } from './boardtools.js';
import { statSync } from 'node:fs';
import { diffNetlists, netlistSnapshot, powerTree } from './revision.js';
import { INSTALL_HINT, buildDeck, circuitFromNets, measure, plotHtml, readWrdata, runNgspice } from './spice.js';
import { addPlanes, cancelRouter, describeDsn, protectWiring, fitClearance, keepFromEdge, keepFromHoles, routerCommand, routerStatus, runRouter, selectHoleKeepouts } from './freeroute.js';
import { checkPinout, findDiffPairs, judgeDecoupling, judgeDiffPairs, judgeLayoutIntegrity, netReport } from './advanced.js';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, unlinkSync } from 'node:fs';
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';

// B7: 52741 first (every existing setup); a second Claude session falls back to the next free port of the list, and the user picks
// that port in EasyEDA (Claude > Choose Port). EASYEDA_BRIDGE_PORT fixes one port and turns the fallback off.
export const BRIDGE_PORTS = [52741, 52742, 52743, 52744];
const listed = String(process.env.EASYEDA_BRIDGE_PORTS ?? '').split(',').map(Number).filter(n => n > 1024 && n < 65536); // tests
const PORTS = Number(process.env.EASYEDA_BRIDGE_PORT) ? [Number(process.env.EASYEDA_BRIDGE_PORT)] : listed.length ? listed : BRIDGE_PORTS;
let PORT = PORTS[0];
const TIMEOUT_MS = Number(process.env.EASYEDA_BRIDGE_TIMEOUT_MS) || 20000;
// Claude Code only captures server stderr at startup, so also keep a file log for live debugging.
// In the user's home, not the shared temp dir (on Linux another user could plant a symlink at a /tmp path).
const LOG_FILE = process.env.EASYEDA_BRIDGE_LOG || join(homedir(), '.easyeda-bridge.log');
const log = (...a) => {
  // Strip control chars and cap length: header values come from any local client and must not forge log lines.
  const line = `[easyeda-bridge] ${a.join(' ').replace(/[\x00-\x1F\x7F]/g, '?').slice(0, 500)}`;
  console.error(line); // stdout is reserved for MCP protocol
  try { appendFileSync(LOG_FILE, `${new Date().toISOString()} ${line}\n`, { mode: 0o600 }); } catch {}
};

// State file for the plugin's hooks (they cannot call EasyEDA): last checkpoint, last DRC, versions.
const STATE_FILE = process.env.EASYEDA_STATE_FILE || join(homedir(), '.easyeda-bridge-state.json');
export function saveState(patch) {
  let cur = {};
  try { cur = JSON.parse(readFileSync(STATE_FILE, 'utf8')); } catch {}
  try { writeFileSync(STATE_FILE, JSON.stringify({ ...cur, ...patch, updatedAt: new Date().toISOString() }, null, 1), { mode: 0o600 }); } catch (e) { log(`state file: ${e.message}`); }
}

// --- WebSocket side -------------------------------------------------------
const TIMED_OUT = 'EasyEDA may be busy or showing a dialog, and the call may still complete there: after a change, read the sheet or board back before retrying. If every call times out, click Claude > Connect in the top menu.';
const OFFLINE = 'EasyEDA bridge offline: open EasyEDA Pro, open a project, then click Claude > Connect in the top menu.';
let sock = null;
let listenError = null;
let nextId = 1;
let lastRejectLog = 0;
const pending = new Map(); // id -> {resolve, reject, timer}

// Pairing: both sides prove they know a code shown to the user once (easyeda_bridge_status) and typed into EasyEDA.
// The code never crosses the socket: server sends a challenge, the extension answers HMAC(code, 'ext|'+challenge) plus
// its own challenge, the server answers HMAC(code, 'srv|'+that). Only then is the extension admitted, and the
// extension handles no request before it has checked the server's proof (a fake server on the port gets nothing).
const PAIR_FILE = process.env.EASYEDA_PAIRING_FILE || join(homedir(), '.easyeda-bridge-pairing');
const PAIR_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
const normalizeCode = s => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
function loadPairingCode() {
  try {
    const c = normalizeCode(readFileSync(PAIR_FILE, 'utf8'));
    if (c.length >= 12) return c;
  } catch {}
  const c = Array.from({ length: 16 }, () => PAIR_ALPHABET[randomInt(PAIR_ALPHABET.length)]).join(''); // 80 bits
  try { writeFileSync(PAIR_FILE, `${c.match(/.{4}/g).join('-')}\n`, { mode: 0o600 }); } catch (e) { log(`pairing file: ${e.message}`); }
  return c;
}
const PAIR_CODE = loadPairingCode();
const PAIR_DISPLAY = PAIR_CODE.match(/.{1,4}/g).join('-');
const HELLO_MS = Number(process.env.EASYEDA_PAIRING_TIMEOUT_MS) || 120000; // time to type the code on first pairing
const hmacHex = (msg) => createHmac('sha256', PAIR_CODE).update(msg).digest('hex');
// Hex only: a same-length string of multibyte chars has a different BYTE length, and timingSafeEqual would throw
// inside the message listener and kill the server (any local process could do that before pairing).
const sameHex = (a, b) => typeof a === 'string' && /^[0-9a-f]+$/i.test(a) && a.length === b.length && timingSafeEqual(Buffer.from(a.toLowerCase()), Buffer.from(b));
let pairFailures = []; // timestamps of wrong codes; 5 within a minute lock pairing for a minute
let pairLockedUntil = 0;
let lastRejection = null;
const reject = (ws, reason) => {
  lastRejection = { at: new Date().toISOString(), reason };
  try { ws.send(JSON.stringify({ type: 'rejected', reason })); } catch {}
  ws.close(4401, reason.slice(0, 120));
};

// Origin filter (defence in depth, the pairing above is the real check): rejects ordinary http(s) websites.
// `https://client` is the EasyEDA Pro desktop app's origin (seen live 2026-11-28); web app is *.easyeda.com / *.lceda.cn.
// F-05: the desktop client sent https://client on all 61 accepted connections in the bridge log (2026-12-01 to 12-06). The web app's
// origin was never seen, so only its known hosts are allowed, not every subdomain (a user-content subdomain must not pass).
const WEB_ORIGINS = new Set(['https://pro.easyeda.com', 'https://easyeda.com', 'https://www.easyeda.com', 'https://pro.lceda.cn', 'https://lceda.cn', 'https://www.lceda.cn']);
export const isAllowedOrigin = o => !o || !/^https?:/i.test(o) || o === 'https://client' || WEB_ORIGINS.has(String(o).toLowerCase());

function listen(i = 0) {
  PORT = PORTS[i];
  const wss = new WebSocketServer({ host: '127.0.0.1', port: PORT });
  wss.on('listening', () => { listenError = null; log(`waiting for EasyEDA on ws://127.0.0.1:${PORT}`); });
  wss.on('error', e => {
    if (e.code === 'EADDRINUSE' && i + 1 < PORTS.length) { log(`port ${PORT} is in use, trying ${PORTS[i + 1]}`); return listen(i + 1); }
    listenError = e.code === 'EADDRINUSE' ? `port${PORTS.length > 1 ? 's' : ''} ${PORTS.join(', ')} ${PORTS.length > 1 ? 'are' : 'is'} in use (other Claude sessions already run the bridge?)` : e.message;
    log(listenError);
  });
  // Failed WebSocket handshakes (bad upgrade request etc.) never reach 'connection'; log them too.
  // With this listener attached, ws leaves closing the socket to us - so answer 400 and close, or it hangs open.
  wss.on('wsClientError', (err, socket, req) => {
    log(`handshake rejected: ${err.message} (origin: ${req.headers.origin ?? 'none'}, ua: ${req.headers['user-agent'] ?? 'none'})`);
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
  });
  wss.on('connection', onConnection);
}
function onConnection(ws, req) {
  const origin = req.headers.origin;
  if (!isAllowedOrigin(origin)) {
    log(`rejected connection from origin ${origin}`);
    return ws.close(1008, 'origin not allowed');
  }
  const challenge = randomBytes(16).toString('hex');
  let paired = false;
  const helloTimer = setTimeout(() => { if (!paired) reject(ws, 'no pairing reply (is the Claude Bridge extension up to date?)'); }, HELLO_MS);
  ws.on('close', () => clearTimeout(helloTimer));
  ws.send(JSON.stringify({ type: 'challenge', nonce: challenge, v: 1 }));
  ws.on('message', data => {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (!paired) {
      if (msg?.type !== 'hello') return; // nothing but the handshake from an unpaired socket
      clearTimeout(helloTimer);
      const now = Date.now();
      if (pairLockedUntil > now) return reject(ws, 'too many wrong pairing codes; try again in a minute');
      const nonceOk = typeof msg.nonce === 'string' && /^[0-9a-f]{16,128}$/i.test(msg.nonce);
      if (!nonceOk || !sameHex(msg.proof, hmacHex(`ext|${challenge}`))) {
        pairFailures = [...pairFailures.filter(t => now - t < 60000), now];
        if (pairFailures.length >= 5) pairLockedUntil = now + 60000;
        log(`rejected extension: wrong pairing code (origin: ${origin ?? 'none'})`);
        return reject(ws, 'wrong pairing code');
      }
      paired = true;
      ws.sid = challenge; // session id: stamped on every request, the extension serves only this session
      ws.send(JSON.stringify({ type: 'welcome', proof: hmacHex(`srv|${msg.nonce}`) }));
      admit(ws, origin);
      return;
    }
    if (ws !== sock) return; // only the admitted extension may settle calls; a waiting newcomer must not forge replies
    if (msg.id === probeId && probeId) { probeId = 0; extensionVersion = msg.result?.version; return; }
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    clearTimeout(p.timer);
    msg.error ? p.reject(new Error(typeof msg.error === 'string' ? msg.error : JSON.stringify(msg.error))) : p.resolve(msg.result);
  });
  ws.on('close', () => {
    if (sock !== ws) return;
    sock = null;
    log('extension disconnected');
    failPending(); // fail in-flight calls now instead of letting them sit until their (up to 10 min) timeout
  });
}
listen();

// Heartbeat to the paired extension: EasyEDA does not tell the extension when its socket dies (server restart), so the
// extension treats a paired link that has been silent for 32 s as dead and reconnects (retryDecision in parse.ts).
const HEARTBEAT_MS = Number(process.env.EASYEDA_HEARTBEAT_MS) || 15000;
setInterval(() => {
  if (sock) try { sock.send(JSON.stringify({ type: 'heartbeat' })); } catch {}
}, HEARTBEAT_MS).unref();

const failPending = () => { for (const [id, p] of pending) { clearTimeout(p.timer); p.reject(new Error(OFFLINE)); pending.delete(id); } };

// First live connection wins, so an impostor can't silently kick out a working extension. But a reinstalled or
// reloaded extension leaves its old socket open with nobody answering; seen live: every call then timed out while
// the new extension was refused. So ping the holder first: any reply (even "method not allowed" from an older
// build) means alive -> refuse the newcomer; silence means dead -> replace it.
// #30: the server needs extension methods added in MIN_EXTENSION (document_info, pcb_rules_snapshot...). An older
// build would fail tool by tool with "method not allowed"; refuse up front with one clear message instead.
const MIN_EXTENSION = '0.25.4';
let probeId = 0; // id of the version ping sent right after admission
let extensionVersion; // from the ping right after admission; undefined = unknown (very old build or no answer yet)
const semver = v => String(v ?? '').split('.').map(n => parseInt(n, 10));
export const olderThan = (v, min) => {
  const a = semver(v), b = semver(min);
  if (a.length !== 3 || a.some(Number.isNaN)) return false; // unknown format: don't guess
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
};
const TOO_OLD = () => `The Claude Bridge extension in EasyEDA is ${extensionVersion}; this server needs ${MIN_EXTENSION} or newer. Install the matching claude-bridge .eext (Advanced > Extension Manager > Import), then click Claude > Connect.`;

let checking = false;
async function admit(ws, origin) {
  if (sock && !checking) {
    checking = true;
    // Busy (calls in flight, e.g. a 10 min autoroute) counts as alive: never kill a holder mid-job. If it is really
    // dead those calls time out, and the newcomer's next 5 s retry replaces it.
    // An error that is only "offline" (the holder closed meanwhile) is not an answer: that holder is gone.
    const alive = pending.size > 0 || await call('ping', {}, 2000).then(() => true, e => !e.timedOut && !String(e.message).includes(OFFLINE));
    checking = false;
    if (alive || ws.readyState !== ws.OPEN) {
      // A second EasyEDA window retries every 5 s; log that at most once a minute.
      if (Date.now() - lastRejectLog > 60000) { lastRejectLog = Date.now(); log(`rejected second connection (origin: ${origin ?? 'none'})`); }
      return ws.close(1013, 'bridge already connected');
    }
    log('current extension did not answer a ping; replacing it with the new connection');
    const old = sock;
    sock = null;
    failPending();
    old?.terminate();
  }
  else if (sock) {
    return ws.close(1013, 'bridge already connected');
  }
  log(`extension connected (origin: ${origin ?? 'none'})`);
  sock = ws;
  extensionVersion = undefined;
  // Not through call()/pending: pending calls make admit() treat the holder as busy and refuse its replacement.
  probeId = nextId++;
  try { ws.send(JSON.stringify({ id: probeId, method: 'ping', params: {}, sid: ws.sid })); } catch {}
}


// Methods that change the PCB. pcb_import_ses and pcb_rebuild_pours are the router tool's own, and run after the router has ended.
const PCB_WRITE = /^pcb_(place|move_component|add_|delete_|create_|set_|clear_|modify_|auto_|route_|restore|import_changes|define_groups)/;
// Two ways to reach EasyEDA: the paired extension (WebSocket) and the desktop client's CLI (task #83). The extension is used when it
// is connected. The CLI does NOT ask for the pairing code, so it is OFF unless the user turns it on: EASYEDA_TRANSPORT=auto (CLI when the
// extension is not connected, and for handlers an older extension lacks) or =cli (CLI only). Default: bridge (paired extension only).
export function call(method, params = {}, timeoutMs = TIMEOUT_MS) {
  // While FreeRouting works on an exported copy, any change to the PCB would be overwritten or clash with the import.
  if (routerStatus().running && PCB_WRITE.test(method)) return Promise.reject(new Error(`FreeRouting is routing the board (${routerStatus().seconds} s so far): PCB edits are locked until it finishes. Wait, or cancel it with easyeda_pcb_freeroute_cancel.`));
  const mode = transportMode();
  if (mode === 'cli' || (mode === 'auto' && !sock)) {
    return cliUsable().then(ok => {
      if (ok) return cliCall(method, params, timeoutMs).catch(e => { if (e.timedOut) e.message = `${e.message} ${TIMED_OUT}`; throw e; });
      if (mode === 'cli') throw new Error('EasyEDA CLI is not available: start EasyEDA Pro 4.1.70 or newer with a project open, or set EASYEDA_TRANSPORT=bridge');
      return bridgeCall(method, params, timeoutMs);
    });
  }
  // An extension build older than the server does not know the newest handlers; the CLI path carries the current ones.
  return bridgeCall(method, params, timeoutMs).catch(async e => {
    if (mode === 'bridge' || !/method not allowed/.test(e.message) || !(await cliUsable())) throw e;
    return cliCall(method, params, timeoutMs);
  });
}
function bridgeCall(method, params, timeoutMs) {
  if (listenError) return Promise.reject(new Error(listenError));
  if (!sock) return Promise.reject(new Error(OFFLINE));
  if (method !== 'ping' && olderThan(extensionVersion, MIN_EXTENSION)) return Promise.reject(new Error(TOO_OLD()));
  // Extensions before 0.30.0 put any layer that is not 'bottom' on TOP, so an inner pour must never reach them.
  if (method === 'pcb_create_pour' && /^inner/.test(params.layer) && olderThan(extensionVersion, '0.30.0'))
    return Promise.reject(new Error(`Inner-layer copper needs claude-bridge extension 0.30.0 or newer (installed: ${extensionVersion}). Install the matching .eext, then click Claude > Connect.`));
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(Object.assign(new Error(`EasyEDA did not answer "${method}" within ${timeoutMs / 1000}s. ${TIMED_OUT}`), { timedOut: true })); }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    try { sock.send(JSON.stringify({ id, method, params, sid: sock.sid })); }
    catch (e) { clearTimeout(timer); pending.delete(id); reject(new Error(`${e.message}. ${OFFLINE}`)); }
  });
}

// --- MCP side -------------------------------------------------------------
const SERVER_VERSION = '0.48.0';
// add_note (0.28.0) needs extension 0.28.0; older builds answer 'method not allowed' for it only.
const server = new McpServer({ name: 'easyeda', version: SERVER_VERSION });
const text = s => ({ content: [{ type: 'text', text: s }] });

const LONG_MS = Number(process.env.EASYEDA_BRIDGE_LONG_TIMEOUT_MS) || 600000; // autoroute/autolayout/export
const CHECK_MS = Math.max(TIMEOUT_MS, 60000); // erc/drc/nets may first open the document, then run
const RECT = {
  x_mm: z.number().default(0), y_mm: z.number().default(0),
  width_mm: z.number().positive(), height_mm: z.number().positive(),
};

// name -> [extension method, description, input schema, timeout ms]
const TOOLS = {
  easyeda_project_info: ['project_info', 'Current EasyEDA project: name and its boards/schematics/PCBs.'],
  easyeda_schematic_components: ['components', 'Parts of all schematic pages and schematics in the project: designator, value, part numbers, footprint, primitiveId, position. Short list, paged; duplicateDesignators warns when two different parts share a name (e.g. a second schematic). full: true returns every raw record (very large).', { filter: z.string().max(400).optional().describe('designator prefix ("U") or exact list ("U2,C14")'), limit: z.number().int().min(1).max(500).optional(), offset: z.number().int().min(0).optional(), full: z.boolean().optional() }],
  easyeda_schematic_nets: ['nets', 'All schematic nets from the netlist: [{net, pins: ["U1-3", ...]}]. A net with one pin is usually an unconnected pin. On EasyEDA 3.x returns {source: "geometry", nets, unconnected}: read `unconnected` for floating pins (pins under a no-connect marker are excluded).', { debug: z.boolean().optional().describe('also return raw pins and wires per page (diagnostics)') }, CHECK_MS],
  easyeda_erc_run: ['erc', 'Run schematic electrical rules check (opens the schematic). Returns [{type, rule, primitives, net}] (empty = clean).', {}, CHECK_MS],
  easyeda_drc_run: ['drc', 'Run PCB design rules check (opens the project PCB if needed). Returns violations as {type, rule, objects}. EasyEDA 3.x gives no locations; look at easyeda_canvas_image / the EasyEDA DRC panel to find them.', {}, CHECK_MS],
  easyeda_bom_generate: ['bom', 'Generate the bill of materials as CSV text.'],
  easyeda_schematic_search_device: ['search_device', 'Find devices. Prefer lcsc (exact LCSC numbers, the only reliable path on EasyEDA 3.x; keyword search is broken there). Returns devices with uuid + libraryUuid to pass to easyeda_schematic_create_component.', { query: z.string().optional().describe('search text, e.g. "STM32F103" or "100nF 0402"'), lcsc: z.string().optional().describe('exact LCSC part number(s), comma-separated, e.g. "C51118"; preferred when known'), limit: z.number().int().min(1).max(50).optional() }],

  // --- schematic writes (stage 2). The plugin's hook gates names containing delete/modify/export/restore (see hooks.json). ---
  easyeda_schematic_create_component: ['create_component', 'Place a library device on the open schematic page. Returns primitiveId, designator and pins (number, name, x, y). Units: 10 mil; keep parts >= 300 units apart.', {
    uuid: z.string().describe('uuid from easyeda_schematic_search_device'),
    libraryUuid: z.string().describe('libraryUuid from easyeda_schematic_search_device'),
    x: z.number(), y: z.number(),
    rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional(),
  }],
  easyeda_schematic_get_pins: ['get_pins', 'List the pins (number, name, x, y) of a placed component.', { primitiveId: z.string() }],
  // Name contains "modify" so the plugin hook asks the user before every change.
  easyeda_schematic_modify_component: ['modify_component', 'Change properties of a placed schematic part: designator (fix "R?", rename U4 -> J1), part numbers, position, BOM flag, or otherProperty such as {"Value": "10k"}. Pass only fields to change.', {
    primitiveId: z.string(),
    designator: z.string().optional(), name: z.string().optional(),
    manufacturer: z.string().optional(), manufacturerId: z.string().optional(),
    supplier: z.string().optional(), supplierId: z.string().optional(),
    x: z.number().optional(), y: z.number().optional(),
    rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional(),
    addIntoBom: z.boolean().optional(),
    otherProperty: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
  }],
  // ponytail: assumes EasyEDA joins separate wires that share a net name - confirm in the first live test
  easyeda_schematic_create_pin_net: ['create_pin_net', 'Connect one pin to a named net by drawing a short labelled stub wire out of the pin. Pins sharing a net name are connected. Preferred way to wire a schematic.', {
    primitiveId: z.string(), pinNumber: z.union([z.string(), z.number()]).describe('pin number from the create/get_pins result, e.g. 3 or "A1"; a pin name also works'), net: z.string().describe('net name, e.g. GND, VCC_3V3, USART1_TX'),
  }],
  easyeda_schematic_create_wire: ['create_wire', 'Draw a wire through explicit points [x1,y1,x2,y2,...]. Prefer easyeda_schematic_create_pin_net.', {
    points: z.array(z.number()).min(4), net: z.string().optional(),
  }],
  easyeda_schematic_create_net_flag: ['create_net_flag', 'Place a power or ground symbol for a net.', {
    type: z.enum(['Power', 'Ground']), net: z.string(), x: z.number(), y: z.number(),
    rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional(),
  }],
  easyeda_schematic_connect: ['connect', 'PREFERRED way to wire a schematic. Batch-connect pins to nets: each pin gets a short stub out of the part edge plus a real net label at its end (ground flag for GND-like nets, power flag for supply nets, net port for signals); EasyEDA joins equal label names. Items whose stub end would touch another pin/label fail individually. part = designator (e.g. "U2") or primitiveId.', {
    connections: z.array(z.object({ part: z.string(), pin: z.union([z.string(), z.number()]), net: z.string() })).min(1).max(300),
  }, CHECK_MS],
  easyeda_schematic_add_label: ['add_label', 'Place one net label (ground/power flag or net port) with its connection point at (x, y).', {
    net: z.string(), x: z.number(), y: z.number(),
    kind: z.enum(['ground', 'power', 'port']).optional().describe('default: inferred from the net name'),
    rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional(),
  }],
  // Not "create"/"delete" in the name on purpose: a note changes no connectivity, so it needs no approval.
  easyeda_schematic_add_note: ['add_note', 'Write a visible text note on the open schematic page, e.g. for a part that is not in the EasyEDA library: "U5 IST8310 not in library - order LCSC C2683055 (lcsc.com), place by hand". Red by default. Remove with easyeda_schematic_delete (primitiveId).', {
    x: z.number(), y: z.number(), text: z.string().min(1).max(500),
    size: z.number().min(5).max(100).optional().describe('font size in 0.01 inch (default EasyEDA default)'),
    color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional().describe('default #D00000 (red)'),
  }],
  easyeda_schematic_wires: ['wires', 'List wires on the open page: id, net name, line points.'],
  easyeda_schematic_save: ['save', 'Save the open schematic page in EasyEDA.'],
  // Name contains "modify" so the plugin hook asks once per batch: it removes and re-creates the parts' own stubs/labels.
  easyeda_schematic_modify_placement: ['move_parts', "Move parts to new (x, y) WITHOUT breaking nets: for each part it reads each pin's net, removes that part's own stubs and labels, moves the part, and re-connects every pin with a fresh stub + label. Refuses a part whose pin is wired directly to another part. Take easyeda_checkpoint first.", {
    moves: z.array(z.object({ part: z.string(), x: z.number(), y: z.number() })).min(1).max(100),
  }, LONG_MS],
  easyeda_schematic_delete: ['delete', 'Delete components or wires by primitiveId. Only delete things you created in this session unless the user asked.', { primitiveIds: z.array(z.string()).min(1) }],

  // --- PCB (stage 3). All PCB tools need the PCB editor open; all lengths are millimetres. ---
  // --- automation (0.10) ---
  easyeda_pcb_place: ['pcb_move_components', 'Place many PCB footprints in ONE call from a placement plan: [{part: designator, x_mm, y_mm, rotation?, layer?}]. Board origin is the outline top-left; y is negative downward. Use instead of one easyeda_pcb_move_component per part.', {
    moves: z.array(z.object({ part: z.string(), x_mm: z.number(), y_mm: z.number(), rotation: z.number().optional(), layer: z.enum(['top', 'bottom']).optional() })).min(1).max(400),
  }, LONG_MS],
  easyeda_pcb_delete_tracks: ['pcb_delete_tracks', 'Delete all routed tracks of the given nets (e.g. before moving parts to re-route a failed net).', { nets: z.array(z.string()).min(1) }],
  easyeda_pcb_modify_track_width: ['pcb_modify_track_width', 'Set the width of every track on the given nets, e.g. power/motor nets after autorouting (0.6-1.0 mm for ~1-2 A). Run DRC afterwards.', {
    nets: z.array(z.string()).min(1), width_mm: z.number().min(0.1).max(5),
  }],
  easyeda_schematic_modify_sheet_size: ['set_sheet_size', 'Change the schematic sheet frame size (A4, A3, A2, A1) and save. Take easyeda_checkpoint first.', { size: z.enum(['A4', 'A3', 'A2', 'A1']) }, CHECK_MS],
  easyeda_verify_parts: ['verify_parts', 'Verify LCSC parts: found or not, manufacturer part, footprint, JLCPCB basic/extended class, datasheet link. With pins: true it also places each part off-sheet to read the REAL symbol pin numbers/names/offsets and removes it again (use before wiring a new part by pin number; on EasyEDA 4.1 this can time out, then the info fields still come back).', {
    lcsc: z.array(z.string().regex(/^C\d+$/i)).min(1).max(12),
    pins: z.boolean().optional().describe('also read real pin numbers (slow; default false)'),
  }, LONG_MS],
  easyeda_pcb_import_changes: ['pcb_import_changes', 'Pull the schematic into the open PCB (Design > Update PCB). Run after the schematic is final.', {}, LONG_MS], // blocks until the import is done (force=true)
  easyeda_pcb_components: ['pcb_components', 'All PCB footprints: primitiveId, designator, footprint, x_mm, y_mm, rotation, layer.'],
  easyeda_pcb_create_board_outline: ['pcb_create_board_outline', 'Draw a rectangular board outline. (x_mm, y_mm) is the top-left corner.', RECT],
  easyeda_pcb_auto_layout: ['pcb_auto_layout', "Run EasyEDA's auto-placement on all footprints (can take minutes). Needs a board outline.", {}, LONG_MS],
  easyeda_pcb_move_component: ['pcb_move_component', 'Move/rotate/flip one footprint.', {
    primitiveId: z.string(), x_mm: z.number(), y_mm: z.number(),
    rotation: z.number().optional(), layer: z.enum(['top', 'bottom']).optional(),
  }],
  easyeda_pcb_create_pour: ['pcb_create_pour', 'Add a rectangular copper pour for a net (usually GND) on top, bottom, inner1 or inner2 (inner layers need a 4-layer board, set by the user, and extension 0.30.0). Use the board outline rectangle.', {
    net: z.string(), layer: z.enum(['top', 'bottom', 'inner1', 'inner2']), ...RECT,
  }],
  easyeda_pcb_add_track: ['pcb_add_track', 'Draw one track (polyline) on a net for a hand fix, e.g. linking an isolated GND pad. Coordinates in mm like easyeda_pcb_components (y negative downward). Run easyeda_drc_run after; undo with easyeda_pcb_delete_objects.', {
    net: z.string(), layer: z.enum(['top', 'bottom']).default('top'),
    points: z.array(z.object({ x_mm: z.number(), y_mm: z.number() })).min(2).max(20),
    width_mm: z.number().min(0.1).max(5).optional().describe('default 0.254'),
  }],
  easyeda_pcb_add_via: ['pcb_add_via', 'Place one via on a net (e.g. drop a GND pad to the bottom GND pour). Run easyeda_drc_run after; undo with easyeda_pcb_delete_objects.', {
    net: z.string(), x_mm: z.number(), y_mm: z.number(),
    drill_mm: z.number().min(0.2).max(2).optional().describe('default 0.3'), diameter_mm: z.number().min(0.4).max(3).optional().describe('default 0.6'),
  }],
  easyeda_pcb_design_rules: ['pcb_design_rules', 'Read-only: current PCB design rule configuration, net classes and net rules. Without section: top-level section names and sizes; with section (dot path): that part.', {
    section: z.string().max(200).optional(),
  }, LONG_MS],
  easyeda_pcb_overlap_check: ['pcb_overlap_check', 'Read-only placement check, run BEFORE routing: pads of different parts that touch or are closer than min_gap_mm (default 0.15, JLCPCB minimum spacing is 0.127), and parts whose bounding boxes overlap. Pad conflicts are real problems; body overlaps are hints (bounding boxes include silkscreen and connector bodies). Fix with easyeda_pcb_place.', {
    min_gap_mm: z.number().min(0).max(2).optional().describe('default 0.15'),
  }, LONG_MS],
  easyeda_pcb_pin_sides: ['pcb_pin_sides', 'Read-only: for each part (default: parts with 5+ pins), which pins and nets are on its top, bottom, left and right edge (and centre pads such as an exposed GND pad). Use BEFORE placing small parts next to an IC so each goes on the side of the pin it serves.', {
    parts: z.array(z.string()).optional().describe('designators, e.g. ["U1"]'),
    min_pins: z.number().int().min(1).max(500).optional().describe('when parts is omitted: only parts with at least this many pins (default 5)'),
  }, LONG_MS],
  easyeda_pcb_nearby: ['pcb_nearby', 'Read-only: copper tracks, vias, component pads (with nets, sizes in mm) and filled pour islands (main: true = the big connected one) within radius_mm of a point. Use before easyeda_pcb_add_track to plan a hand fix around other nets.', {
    x_mm: z.number(), y_mm: z.number(), radius_mm: z.number().min(0.5).max(15).optional().describe('default 3'),
    debug: z.boolean().optional().describe('raw fill data instead (diagnostics)'),
  }, LONG_MS],
  easyeda_pcb_find_free_spots: ['pcb_find_free_spots', 'Read-only: spots on the board clear of footprints, tracks and vias where a mounting hole of diameter_mm fits (board size read from the outline unless board_w_mm/board_h_mm are given; origin top-left, y negative downward). Prefers corners, spread apart.', {
    diameter_mm: z.number().min(1).max(8).optional().describe('hole diameter, default 2.4 (M2 screw)'),
    keepout_mm: z.number().min(0.2).max(5).optional().describe('extra clearance around the hole, default 0.8'),
    edge_mm: z.number().min(0).max(10).optional().describe('hole edge to board edge, default 1.2'),
    min_apart_mm: z.number().min(1).max(60).optional().describe('spread between suggested spots, default 12'),
    board_w_mm: z.number().min(5).max(500).optional(), board_h_mm: z.number().min(5).max(500).optional(),
  }, LONG_MS],
  easyeda_pcb_add_hole: ['pcb_add_hole', 'Add one non-plated mounting hole (no net, no copper ring). Use a spot from easyeda_pcb_find_free_spots, run easyeda_drc_run after; undo with easyeda_pcb_delete_objects.', {
    x_mm: z.number(), y_mm: z.number(), drill_mm: z.number().min(0.8).max(8).optional().describe('default 2.2 (M2 screw)'),
  }],
  easyeda_pcb_delete_objects: ['pcb_delete_objects', 'Delete PCB tracks, vias, mounting holes, copper pours or polylines (board outline) by id. Pours and polylines need extension 0.31.0. Take easyeda_pcb_checkpoint first.', { ids: z.array(z.string()).min(1).max(200) }, LONG_MS],
  easyeda_pcb_clear_routing: ['pcb_clear_routing', 'Remove ALL tracks and vias from the PCB (unroute). Needs extension 0.33.0 and a fresh easyeda_pcb_checkpoint.', {}, LONG_MS],
  easyeda_pcb_set_layers: ['pcb_set_layers', 'Set the number of copper layers (2, 4 or 6). Needs extension 0.33.0 and a fresh easyeda_pcb_checkpoint.', { layers: z.union([z.literal(2), z.literal(4), z.literal(6)]) }, LONG_MS],
  easyeda_pcb_rebuild_pours: ['pcb_rebuild_pours', 'Rebuild (fill) all copper pours, like Shift+B. Run after routing or moving parts, before DRC.', {}, LONG_MS],
  easyeda_pcb_auto_route: ['pcb_auto_route', "Run EasyEDA's autorouter (can take minutes). Returns routed/total nets and failedNets.", {
    nets: z.array(z.string()).optional().describe('only route these nets (default: all unrouted)'),
    ignoreNets: z.array(z.string()).optional().describe('e.g. ["GND"] when GND is handled by a pour'),
  }, LONG_MS],
  easyeda_pcb_export_fab: ['pcb_export_fab', 'Save Gerber, pick-and-place and BOM files for manufacturing to the user\'s downloads. Only after DRC is clean and the user asked.', {}, LONG_MS],
};

// Connectivity is computed HERE from the raw geometry the extension returns, so fixing the algorithm needs only a
// server restart (/mcp), not an extension reinstall in EasyEDA.
// A read that timed out is safe to ask again once (gap G1: netlist and screenshot calls stall after edits, then answer at once).
export async function readOnce(method, params, timeoutMs) {
  try { return await call(method, params, timeoutMs); }
  catch (e) {
    if (!e.timedOut) throw e;
    await new Promise(r => setTimeout(r, 2000));
    return call(method, params, timeoutMs);
  }
}
async function nets(args, timeoutMs) {
  const r = await readOnce('nets', { debug: true }, timeoutMs);
  if (!r?.debug) return r; // native netlist path (EasyEDA 4.x) or an older extension
  const merged = mergePages(r.debug.map(p => ({ page: p.page, ...buildNets(p.pins, p.wires) })));
  return { source: 'geometry', ...merged, ...(args.debug ? { debug: r.debug } : {}) };
}

// MCP annotations let clients auto-approve reads and warn on destructive calls (the hook still gates by name).
const READ_ONLY = new Set(['easyeda_verify_parts', 'easyeda_project_info', 'easyeda_schematic_components', 'easyeda_schematic_nets', 'easyeda_erc_run', 'easyeda_drc_run', 'easyeda_bom_generate', 'easyeda_schematic_search_device', 'easyeda_schematic_get_pins', 'easyeda_schematic_wires', 'easyeda_pcb_components', 'easyeda_pcb_nearby', 'easyeda_pcb_design_rules', 'easyeda_pcb_find_free_spots', 'easyeda_pcb_overlap_check', 'easyeda_pcb_pin_sides', 'easyeda_review', 'easyeda_bringup_plan', 'easyeda_find_part', 'easyeda_pcb_signal_check', 'easyeda_check_pinout', 'easyeda_dfm_check']);
const DESTRUCTIVE = new Set(['easyeda_pcb_delete_tracks', 'easyeda_pcb_delete_objects', 'easyeda_pcb_modify_track_width', 'easyeda_schematic_modify_sheet_size', 'easyeda_schematic_delete', 'easyeda_schematic_modify_placement', 'easyeda_schematic_modify_component', 'easyeda_pcb_auto_layout', 'easyeda_pcb_auto_route', 'easyeda_pcb_clear_routing', 'easyeda_pcb_set_layers', 'easyeda_pcb_export_fab']);
// Any edit makes the last DRC stale, so the fab-export gate (hook) must not trust it any more. Cleared BEFORE the call:
// an edit that fails halfway may still have changed the design.
const KEEPS_DRC = new Set(['easyeda_schematic_save', 'easyeda_pcb_export_fab']);
const invalidateDrc = () => saveState({ lastDrc: null });

// The state file is shared by every project, so each record carries the uuid of the document it is about, and the
// server (which, unlike the hook, can ask EasyEDA) refuses when that is not the document being changed now.
// Same tool sets as the hook; the hook keeps checking age, the server checks identity.
const readState = () => { try { return JSON.parse(readFileSync(STATE_FILE, 'utf8')); } catch { return {}; } };
const SCH_GATED = /^easyeda_schematic_.*(delete|modify|replace)/;
const PCB_GATED = /^easyeda_pcb_(.*(delete|modify).*|place|move_component|auto_layout|auto_route|clear_routing|set_layers|import_changes)$/;
async function docUuid(kind) {
  const d = await call(kind === 'pcb' ? 'pcb_document_info' : 'document_info', {}, CHECK_MS)
    .catch(e => { throw new Error(/method not allowed/.test(e.message) ? 'the Claude Bridge extension is older than this server: install the matching .eext (0.25.4+)' : e.message); });
  if (!d?.uuid && kind === 'sch' && d?.documentType === 3) throw new Error('the PCB is in front, so there is no schematic page to check: call easyeda_open_document with kind "schematic" first (nothing was changed)');
  if (!d?.uuid) throw new Error(`cannot tell which ${kind === 'pcb' ? 'PCB' : 'schematic page'} is open`);
  return d.uuid;
}
const CHECKPOINT_MAX_MS = { sch: 15 * 60e3, pcb: 30 * 60e3 };
async function assertCheckpointFor(kind) {
  const ck = readState()[kind === 'pcb' ? 'lastPcbCheckpoint' : 'lastCheckpoint'];
  // The hook checks the age for Claude Code, but another MCP client has no hook: the server repeats the age check and the file check.
  const age = Date.now() - Date.parse(ck?.at ?? ''); // a few ms of clock difference between processes is normal on Windows: only a stamp from the future (> 5 s) is refused
  if (ck?.doc && !(age >= -5000 && age <= CHECKPOINT_MAX_MS[kind])) throw new Error(`the last ${kind === 'pcb' ? 'PCB ' : ''}checkpoint is older than ${CHECKPOINT_MAX_MS[kind] / 60e3} minutes: take a fresh one (${kind === 'pcb' ? 'easyeda_pcb_checkpoint' : 'easyeda_checkpoint'}); nothing was changed`);
  if (ck?.doc && ck.file && !existsSync(join(BACKUP_DIR, ck.file))) throw new Error(`the checkpoint file ${ck.file} is gone from ${BACKUP_DIR}, so this change has no undo; take a fresh checkpoint; nothing was changed`);
  const uuid = await docUuid(kind);
  if (!ck?.doc || ck.doc !== uuid)
    throw new Error(`the last ${kind === 'pcb' ? 'PCB ' : ''}checkpoint is not of the ${kind === 'pcb' ? 'PCB' : 'page'} open now, so this change has no undo; nothing was changed. Call ${kind === 'pcb' ? 'easyeda_pcb_checkpoint' : 'easyeda_checkpoint'} first.`);
}
async function assertCleanDrcFor() {
  const d = readState().lastDrc;
  const uuid = await docUuid('pcb');
  if (!d || d.total || d.clearance || d.unconnected) throw new Error('no clean DRC recorded since the last edit: run easyeda_drc_run first; nothing was exported');
  if (d.pcb !== uuid) throw new Error('the last clean DRC was of another PCB than the one open now: run easyeda_drc_run on this PCB first; nothing was exported');
  // The schematic was edited and not imported into the PCB: the DRC judged an old board, and the BOM would come from the new schematic.
  if (readState().schDirty) throw new Error('the schematic changed since the last PCB import: run easyeda_pcb_import_changes, re-check the PCB, run easyeda_drc_run, then export; nothing was exported');
}
const markSchDirty = () => saveState({ schDirty: true });
async function recordDrc(result) {
  const unconnected = result.filter(v => /connection/i.test(String(v?.type ?? ''))).length;
  const pcb = await docUuid('pcb').catch(() => undefined); // unknown PCB -> export stays locked (d.pcb !== uuid)
  saveState({ lastDrc: { at: new Date().toISOString(), pcb, total: result.length, clearance: result.length - unconnected, unconnected } });
}
// C8: part facts read from EasyEDA are kept in ~/easyeda-backups/parts-cache.json (LCSC number -> facts and the date read), so a
// later check works offline. Served only when EasyEDA cannot answer, and marked as cached with its date.
const partsCacheFile = () => join(BACKUP_DIR, 'parts-cache.json'); // BACKUP_DIR is set further down
function readPartsCache() { try { return JSON.parse(readFileSync(partsCacheFile(), 'utf8')); } catch { return {}; } }
function savePartsCache(result) {
  if (!result || typeof result !== 'object') return;
  const cache = readPartsCache(), at = new Date().toISOString();
  for (const [lcsc, facts] of Object.entries(result)) if (/^C\d+$/.test(lcsc) && facts?.found) cache[lcsc] = { ...(cache[lcsc]?.pins && !facts.pins ? { pins: cache[lcsc].pins } : {}), ...facts, readAt: at };
  try { mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 }); writeFileSync(partsCacheFile(), JSON.stringify(cache), { mode: 0o600 }); } catch { /* a cache is a convenience */ }
}

for (const [name, [method, description, inputSchema = {}, timeoutMs]] of Object.entries(TOOLS)) {
  const readOnly = READ_ONLY.has(name);
  server.registerTool(name, { description, inputSchema, annotations: { readOnlyHint: readOnly, destructiveHint: !readOnly && DESTRUCTIVE.has(name) } }, async args => {
    try {
      if (SCH_GATED.test(name)) await assertCheckpointFor('sch');
      if (PCB_GATED.test(name)) await assertCheckpointFor('pcb');
      if (name === 'easyeda_pcb_export_fab') await assertCleanDrcFor();
      if (!readOnly && !KEEPS_DRC.has(name)) invalidateDrc();
      if (!readOnly && /^easyeda_schematic_/.test(name) && name !== 'easyeda_schematic_save') markSchDirty();
      if (name === 'easyeda_verify_parts' && args?.pins) invalidateDrc(); // pins: true places and removes parts on the schematic
      // ponytail: unpaged; add paging/summaries if real boards exceed Claude Code's MCP output limit
      if (name === 'easyeda_pcb_find_free_spots' && !(args?.board_w_mm && args?.board_h_mm)) {
        // the handler assumes 45 x 45 mm without a size: read the real outline from the board file
        const size = readDsnFacts((await call('pcb_export_dsn', {}, LONG_MS))?.dsn ?? '').sizeMm;
        if (!size) throw new Error('could not read the board outline size: give board_w_mm and board_h_mm');
        args = { ...args, board_w_mm: args?.board_w_mm ?? size[0], board_h_mm: args?.board_h_mm ?? size[1] };
      }
      let result;
      try { result = method === 'nets' ? await nets(args, timeoutMs) : await call(method, args, timeoutMs); }
      catch (e) {
        if (name !== 'easyeda_verify_parts') throw e;
        const cache = readPartsCache(), hits = Object.fromEntries((args.lcsc ?? []).filter(l => cache[l.toUpperCase()]).map(l => [l, { ...cache[l.toUpperCase()], cached: true }]));
        if (!Object.keys(hits).length) throw e;
        return text(JSON.stringify({ ...hits, note: `EasyEDA did not answer (${e.message.slice(0, 120)}): these are the facts read earlier (readAt), not checked now${(args.lcsc ?? []).length > Object.keys(hits).length ? '; parts not in the cache are missing' : ''}` }));
      }
      if (name === 'easyeda_verify_parts') savePartsCache(result);
      // Everything that isn't a connection error counts as "clearance", so an unfamiliar error type name
      // can never make the fab-export gate read a dirty board as clean.
      // Names: 3.x "Clearance Error"/"Connection Error", 4.1 "Safe Spacing"/"No Connection".
      // A result that is not a list (3.x counts only) must not leave an older clean record standing for a board that was edited by hand.
      if (method === 'drc') { if (Array.isArray(result)) await recordDrc(result); else invalidateDrc(); }
      if (name === 'easyeda_pcb_import_changes') saveState({ schDirty: false });
      if (method === 'components' && !args.full && Array.isArray(result)) return text(JSON.stringify(compactParts(result, args)));
      return text(JSON.stringify(result));
    } catch (e) {
      return { ...text(e.message), isError: true };
    }
  });
}

server.registerTool('easyeda_calc', {
  description: `Design calculations, no EasyEDA needed. type: ${CALC_TYPES.join(', ')}. params: track_width {current_a, rise_c?, copper_oz?, inner?}; ldo {vin, vout, current_a, theta_ja, ambient_c?, tj_max_c?}; crystal_caps {load_pf, stray_pf?}; feedback_divider {vref, r_top, r_bottom}; led_resistor {supply_v, vf, current_ma}; microstrip {width_mm, height_mm, er?, thickness_mm?}; diff_pair {same plus gap_mm}. via_current {drill_mm, plating_um?, rise_c?, board_mm?}; mosfet_thermal {rds_on_mohm, current_a, theta_ja, ambient_c?, tj_max_c?, duty?, hot_factor?}. Datasheet values must come from the datasheet.`,
  inputSchema: { type: z.enum(CALC_TYPES), params: z.record(z.string(), z.union([z.number(), z.boolean()])) },
  annotations: { readOnlyHint: true },
}, async ({ type, params }) => {
  try { return text(JSON.stringify(calc(type, params))); }
  catch (e) { return { ...text(e.message), isError: true }; }
});

server.registerTool('easyeda_pcb_signal_check', {
  description: 'Read-only layout and SI/PI check from pads, tracks, vias and pours: supply capacitors too far, backwards, on opposite side or missing a local GND via; differential pair length, skew and missing return vias; isolated pour islands, exposed thermal pads missing GND vias, vias inside SMD pads, and crystal distance/crosstalk.',
  inputSchema: { max_cap_mm: z.number().min(0.5).max(20).optional().describe('default 3'), max_skew_mm: z.number().min(0.01).max(50).optional().describe('default 2') },
  annotations: { readOnlyHint: true },
}, async ({ max_cap_mm, max_skew_mm }) => {
  try {
    const all = await call('pcb_nearby', { x_mm: 0, y_mm: 0, radius_mm: 2000 }, LONG_MS);
    return text(JSON.stringify({ decoupling: judgeDecoupling(all.pads ?? [], { max_mm: max_cap_mm, vias: all.vias ?? [] }), differential: judgeDiffPairs(all.tracks ?? [], { max_skew_mm, vias: all.vias ?? [] }), layout: judgeLayoutIntegrity(all) }));
  } catch (e) { return { ...text(e.message), isError: true }; }
});

server.registerTool('easyeda_schematic_replace_part', {
  description: 'Swap the library part of one placed schematic part for another by LCSC number (e.g. C27 10 uF -> 22 uF), keeping its place and wires, so the netlist, BOM and PCB name agree. EasyEDA refuses a swap whose pins do not match and then changes nothing. Single-part symbols only; needs extension 0.36.0 and EasyEDA 4.1.83. Take easyeda_checkpoint first, then easyeda_pcb_import_changes to update the PCB.',
  inputSchema: { designator: z.string().max(20), lcsc: z.string().regex(/^C\d{3,10}$/) },
  annotations: { destructiveHint: true },
}, async ({ designator, lcsc }) => {
  try {
    await assertCheckpointFor('sch');
    invalidateDrc();
    markSchDirty();
    return text(JSON.stringify(await call('replace_part', { designator, lcsc }, LONG_MS)));
  } catch (e) { return { ...text(/method not allowed/.test(e.message) ? 'the Claude Bridge extension is older than this server: install the 0.36.0 .eext' : e.message), isError: true }; }
});

server.registerTool('easyeda_dfm_check', {
  description: "Manufacturing check against JLCPCB's FR4 limits (the numbers of EasyEDA's own JLC DFM Checker): layer count, board size, copper weight, thinnest track, via drill and outer diameter, slots. Read-only. Everything it cannot measure (track spacing, annular ring, silkscreen, BGA, SMT rules) is reported as not-checked, never as a pass: finish with the order page's own check. Only FR4.",
  inputSchema: { outer_copper_oz: z.number().min(0.5).max(6).optional().describe('outer copper weight, default 1 (stated in the result)'), thickness_mm: z.number().min(0.1).max(10).optional() },
  annotations: { readOnlyHint: true },
}, async ({ outer_copper_oz, thickness_mm }) => {
  try { return text(JSON.stringify(await dfmFor({ outer_copper_oz, thickness_mm }))); }
  catch (e) { return { ...text(e.message), isError: true }; }
});

async function dfmFor({ outer_copper_oz, thickness_mm } = {}) {
  const { dsn } = await call('pcb_export_dsn', {}, LONG_MS);
  if (!dsn) throw new Error('EasyEDA returned no board data');
  const holes = await call('pcb_dfm_holes', {}, LONG_MS);
  return judgeDfm({ ...readDsnFacts(dsn), outerCopperOz: outer_copper_oz, thicknessMm: thickness_mm }, holes);
}

// Review a design from an exported netlist file (.enet, JLCEDA type), no EasyEDA needed (task #86). Reads one file the caller names:
// it must be a .enet no bigger than 30 MB and must parse as an EasyEDA netlist; nothing from the file is returned except review results.
server.registerTool('easyeda_review_file', {
  description: 'Review a design from an exported EasyEDA netlist file (.enet, export type JLCEDA) or a KiCad netlist (.net, from kicad-cli sch export netlist) with no EasyEDA running. Same rules as easyeda_review plus unconnected power pins and unconnected pins (the file lists them). write_report also saves the one-file HTML report. A list of leads, never an approval.',
  inputSchema: { path: z.string().min(5).max(500).describe('path of the .enet file'), write_report: z.boolean().optional() },
  annotations: { readOnlyHint: false, destructiveHint: false },
}, async ({ path, write_report = false }) => {
  try {
    if (!/\.(enet|net)$/i.test(path)) throw new Error('give the path of an .enet netlist (EasyEDA: export netlist, type JLCEDA) or a KiCad .net netlist (kicad-cli sch export netlist)');
    // A network path (\\host\share, //host/share, \\?\) would make Windows open a connection and send the user's credentials hash to that host.
    if (/^[\\/]{2}/.test(path)) throw new Error('network paths are not read: copy the .enet to a local folder and give that path');
    const st = statSync(path);
    if (!st.isFile() || st.size > 30e6) throw new Error('the file is missing, not a file, or larger than 30 MB');
    const data = /\.net$/i.test(path) ? readKicadNet(readFileSync(path, 'utf8')) : readEnet(readFileSync(path, 'utf8'));
    const review = reviewDesign(data.netlist, reconcileParts(data.parts, data.netlist.nets).parts);
    const extra = unconnectedFindings(data.unconnected);
    const findings = [...review.findings, ...extra];
    const counts = { error: 0, warning: 0, info: 0 };
    for (const f of findings) counts[f.severity === 'error' ? 'error' : f.severity === 'warning' ? 'warning' : 'info']++;
    const merged = { ...review, findings, counts, checked: [...review.checked, 'unconnected power and ground pins', 'unconnected pins per part (info)'] };
    let file;
    if (write_report) {
      const dir = join(BACKUP_DIR, 'reports');
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      file = join(dir, `${safeName(basename(path))}-review-${new Date().toISOString().replace(/[:.]/g, '-')}.html`);
      writeFileSync(file, renderReport({ title: basename(path), generated: new Date().toISOString(), versions: { plugin: SERVER_VERSION, source: 'netlist file' }, review: merged }));
    }
    return text(JSON.stringify({ source: basename(path), components: data.components, nets: data.netlist.nets.length, unconnectedPins: data.unconnected.length, counts, ...merged, ...(file ? { reportFile: file } : {}) }));
  } catch (e) { return { ...text(e.message), isError: true }; }
});

// Check an exported fabrication package with no EasyEDA running: reads local files only, writes only an HTML report under ~/easyeda-backups/reports.
server.registerTool('easyeda_verify_fab_package', {
  description: "Check the files EasyEDA exported for JLCPCB before you upload them: Gerber layers present and not empty, board outline closed, BOM and pick-and-place files agree (same designators, no part placed twice, LCSC numbers on assembled parts), coordinates and rotations valid. Writes an offline HTML report with a top and bottom plot of every placed part and its rotation. It cannot see pin 1 (the files hold no pin data): compare the plot with JLCPCB's 3D preview. Give the folder the files were saved to (default: your Downloads folder; the newest Gerber zip, BOM csv and placement csv are used) or one Gerber .zip. Read-only; needs no EasyEDA connection.",
  inputSchema: { path: z.string().min(2).max(500).optional().describe('folder holding the exports, or the Gerber .zip (default: your Downloads folder)'), write_report: z.boolean().optional() },
  annotations: { readOnlyHint: false, destructiveHint: false },
}, async ({ path, write_report = true }) => {
  try {
    const where = path ?? join(homedir(), 'Downloads');
    const result = verifyFabPackage(loadPackage(where));
    let file;
    if (write_report) {
      const dir = join(BACKUP_DIR, 'reports');
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      file = join(dir, `fab-package-${new Date().toISOString().replace(/[:.]/g, '-')}.html`);
      writeFileSync(file, renderFabReport(result, basename(where)), { mode: 0o600 });
    }
    return text(JSON.stringify({ source: basename(where), verdict: result.verdict, rows: result.rows, ...(file ? { reportFile: file } : {}), note: 'pin 1 is not checked: compare the report plots with the 3D preview at JLCPCB before paying' }));
  } catch (e) { return { ...text(e.message), isError: true }; }
});

// The review as one offline HTML file (task #85). Writes only under ~/easyeda-backups/reports; the design is not touched.
server.registerTool('easyeda_review_report', {
  description: 'Run the review and write it as ONE offline HTML file (severity filter, search, evidence per finding, what was not checked, optional JLC manufacturing limits and the last DRC). Returns the file path to give the user. A list of leads, never an approval. Writes only a report file; the design is not changed.',
  inputSchema: { include_dfm: z.boolean().optional().describe('add the manufacturing limits table (needs a PCB), default true') },
  annotations: { readOnlyHint: false, destructiveHint: false },
}, async ({ include_dfm = true }) => {
  try {
    const { netlist, parts } = await netsAndParts();
    const review = reviewDesign(netlist, parts);
    const info = await call('project_info', {}, CHECK_MS).catch(() => ({}));
    const dfm = include_dfm ? await dfmFor().catch(() => undefined) : undefined;
    const d = readState().lastDrc;
    const title = String(info?.friendlyName ?? info?.name ?? 'EasyEDA design');
    const html = renderReport({ title, generated: new Date().toISOString(), versions: { plugin: SERVER_VERSION, extension: extensionVersion ?? 'command line' }, review, dfm, drc: d ? { total: d.total, clearance: d.clearance, unconnected: d.unconnected } : undefined });
    const dir = join(BACKUP_DIR, 'reports');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = join(dir, `${safeName(title)}-review-${new Date().toISOString().replace(/[:.]/g, '-')}.html`);
    writeFileSync(file, html, { mode: 0o600 });
    return text(JSON.stringify({ file, counts: review.counts, findings: review.findings.length, dfm: dfm?.summary, note: 'a list of leads, not an approval' }));
  } catch (e) { return { ...text(e.message), isError: true }; }
});

server.registerTool('easyeda_pcb_define_groups', {
  description: "Create differential pairs, net classes and equal-length groups on the PCB so the router and DRC know them. auto_diff_pairs finds pairs by net name (USB_DP/USB_DM, TX_P/TX_N, CLK+/CLK-) and lists them; with dry_run (default true) nothing is created, so show the list to the user first. Only ADDS: existing pairs and classes are kept, an existing class gets only its missing nets. Needs a recent PCB checkpoint. Needs extension 0.38.0 (or the command-line route).",
  inputSchema: {
    auto_diff_pairs: z.boolean().optional(),
    diff_pairs: z.array(z.object({ name: z.string().max(40), positive: z.string().max(80), negative: z.string().max(80) })).max(40).optional(),
    net_classes: z.array(z.object({ name: z.string().max(40), nets: z.array(z.string().max(80)).min(1).max(200) })).max(20).optional(),
    equal_length: z.array(z.object({ name: z.string().max(40), nets: z.array(z.string().max(80)).min(2).max(60) })).max(20).optional(),
    dry_run: z.boolean().optional().describe('default true: only report what would be created'),
  },
  annotations: { readOnlyHint: false, destructiveHint: false },
}, async ({ auto_diff_pairs, diff_pairs = [], net_classes = [], equal_length = [], dry_run = true }) => {
  try {
    const { dsn } = await call('pcb_export_dsn', {}, LONG_MS);
    const known = new Set([...String(dsn).matchAll(/\(net\s+"?([^\s")]+)"?\s*\(pins/g)].map(m => m[1]));
    const wanted = [...diff_pairs, ...(auto_diff_pairs ? findDiffPairs([...known]) : [])];
    const unknown = [...wanted.flatMap(d => [d.positive, d.negative]), ...net_classes.flatMap(c => c.nets), ...equal_length.flatMap(g => g.nets)].filter(n => !known.has(n));
    if (unknown.length) throw new Error(`these nets are not on the PCB: ${[...new Set(unknown)].slice(0, 10).join(', ')}; nothing was created`);
    const plan = { diffPairs: wanted, netClasses: net_classes, equalLength: equal_length };
    if (dry_run) return text(JSON.stringify({ dryRun: true, plan, note: 'nothing created; call again with dry_run false after the user agrees' }));
    await assertCheckpointFor('pcb');
    invalidateDrc();
    return text(JSON.stringify({ dryRun: false, ...(await call('pcb_define_groups', plan, LONG_MS)) }));
  } catch (e) { return { ...text(/method not allowed/.test(e.message) ? 'the Claude Bridge extension is older than this server: install the 0.38.0 .eext' : e.message), isError: true }; }
});

server.registerTool('easyeda_pcb_net_report', {
  description: 'Routed length, via count, layers and track widths of every net, and the length and skew of differential pairs (found by net name), as a table and optionally as a CSV file. Straight segment lengths only (no via height, no arcs). Read-only apart from the optional CSV under the backups folder.',
  inputSchema: { write_csv: z.boolean().optional(), top: z.number().int().min(1).max(200).optional().describe('how many of the longest nets to return in the reply, default 25') },
  annotations: { readOnlyHint: false, destructiveHint: false },
}, async ({ write_csv = false, top = 25 }) => {
  try {
    const all = await call('pcb_nearby', { x_mm: 0, y_mm: 0, radius_mm: 2000 }, LONG_MS);
    const r = netReport({ tracks: all.tracks ?? [], vias: all.vias ?? [] });
    let file;
    if (write_csv) {
      const dir = join(BACKUP_DIR, 'reports');
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      file = join(dir, `net-lengths-${new Date().toISOString().replace(/[:.]/g, '-')}.csv`);
      writeFileSync(file, r.csv, { mode: 0o600 });
    }
    return text(JSON.stringify({ nets: r.nets.length, longest: r.nets.slice(0, top), pairs: r.pairs, note: r.note, ...(file ? { csvFile: file } : {}) }));
  } catch (e) { return { ...text(e.message), isError: true }; }
});

server.registerTool('easyeda_project_create', {
  description: 'Create a NEW, EMPTY EasyEDA project (for an end-to-end run in a fresh project). It is not opened and nothing in the project that is open changes; it appears in the EasyEDA project tree. Work in it only after easyeda_project_open. Needs extension 0.39.0 (or the command-line route).',
  inputSchema: { name: z.string().min(1).max(60).describe('friendly name of the project') },
  annotations: { readOnlyHint: false, destructiveHint: false },
}, async ({ name }) => {
  try { return text(JSON.stringify(await call('project_create', { name }, LONG_MS))); }
  catch (e) { return { ...text(e.message), isError: true }; }
});
server.registerTool('easyeda_project_open', {
  description: 'Open another EasyEDA project (and with init also create its board, schematic, first page and PCB). OPENING DISCARDS UNSAVED CHANGES in the project open now: save first (easyeda_schematic_save, Ctrl+S for the PCB). Always asks the user. confirm_saved must be true, and say so only after the user told you everything is saved.',
  inputSchema: { projectUuid: z.string().min(8).max(100), init: z.boolean().optional().describe('create board, schematic, page and PCB in a new empty project'), confirm_saved: z.boolean().describe('true only after the user confirmed that the open project is saved') },
  annotations: { destructiveHint: true },
}, async ({ projectUuid, init, confirm_saved }) => {
  try {
    if (confirm_saved !== true) throw new Error('nothing was opened: opening discards unsaved changes in the open project. Ask the user to save it, then call again with confirm_saved true');
    invalidateDrc();
    return text(JSON.stringify(await call('project_open', { projectUuid, init: init === true }, LONG_MS)));
  } catch (e) { return { ...text(e.message), isError: true }; }
});

server.registerTool('easyeda_check_pinout', {
  description: "Read-only: compare a placed part's symbol pins with the pin table you copied from its datasheet (every pin, number and name). Reports mismatched, missing and unlisted pins. A wrong symbol pinout is the most expensive bug; read the table from the datasheet, never from memory.",
  inputSchema: { designator: z.string().max(20), table: z.array(z.object({ pin: z.union([z.string(), z.number()]), name: z.string() })).min(1).max(600) },
  annotations: { readOnlyHint: true },
}, async ({ designator, table }) => {
  try {
    const hits = (await call('components', {}, CHECK_MS)).filter(c => c.componentType === 'part' && c.designator === designator);
    if (!hits.length) throw new Error(`no part ${designator} on the schematic`);
    if (new Set(hits.map(h => h.supplierId)).size > 1) throw new Error(`${designator} names different parts (another schematic page?): resolve that first`);
    const pins = [];
    for (const h of hits) pins.push(...await call('get_pins', { primitiveId: h.primitiveId }, CHECK_MS)); // multi-part symbols
    return text(JSON.stringify(checkPinout(pins, table)));
  } catch (e) { return { ...text(e.message), isError: true }; }
});

// --- Flux-style design: proven circuit blocks + our own design check -----------------------------------------
server.registerTool('easyeda_list_blocks', {
  description: 'List the proven circuit blocks (verified LCSC parts, layout and internal wiring) with their ports. Use these instead of placing single parts when a block fits.',
  annotations: { readOnlyHint: true },
}, async () => text(JSON.stringify(Object.entries(BLOCKS).map(([name, b]) => ({ name, description: b.description, ports: b.ports.map(p => p.slice(1)), parts: b.parts.map(p => `${p.tag}:${p.lcsc}`) })))));

// Batch placement for anything without a proven block: the same extension method the blocks use, with the plan
// given directly. One call instead of one create_component per part (a reference board has ~60 parts).
server.registerTool('easyeda_schematic_place_parts', {
  description: 'Place many verified LCSC parts AND wire them in one call. parts: [{tag, lcsc, x, y, rotation?}] (tag = your short name, e.g. "C_VCAP1"); connections: [{tag, pin, net}] (pin = number or name from the symbol). Every part is placed first, then each pin gets a stub plus a net label; equal net names are one net, also with parts placed earlier. Designators are numbered automatically (C?, R? -> next free). Returns placed {tag: {id, designator}}, placeFailed, connected, wiringFailed. Verify every LCSC number with easyeda_verify_parts / easyeda_find_part first; keep parts >= 150 units apart. Multi-part symbols (e.g. an MCU with a separate power part) are placed with all their parts side by side, under one designator; connections find the part that has the pin. Take easyeda_checkpoint first.',
  inputSchema: {
    parts: z.array(z.object({
      tag: z.string().regex(/^[A-Za-z][\w.]{0,23}$/), lcsc: z.string().regex(/^C\d+$/i),
      x: z.number(), y: z.number(), rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional(),
    })).min(1).max(80),
    connections: z.array(z.object({ tag: z.string(), pin: z.union([z.string(), z.number()]), net: z.string().min(1).max(40) })).max(400).default([]),
  },
}, async ({ parts, connections }) => {
  try {
    const tags = new Set();
    for (const p of parts) { if (tags.has(p.tag)) throw new Error(`duplicate tag ${p.tag}`); tags.add(p.tag); }
    const unknown = connections.filter(c => !tags.has(c.tag)).map(c => c.tag);
    if (unknown.length) throw new Error(`connections name tags that are not in parts: ${[...new Set(unknown)].join(', ')} (to wire parts already on the page use easyeda_schematic_connect)`);
    invalidateDrc();
    markSchDirty();
    const plan = { parts: parts.map(p => ({ ...p, lcsc: p.lcsc.toUpperCase(), rotation: p.rotation ?? 0 })), connections: connections.map(c => ({ ...c, pin: String(c.pin) })) };
    // the sheet starts at the top-left corner: a part at a negative x or y is off every sheet size (ERC flagged 22 objects so placed);
    // past the A4 edge is only a warning, because the page may have been made larger
    const off = offSheetParts(plan), before = off.filter(o => o.x < 0 || o.y < 0);
    if (before.length) throw new Error(`nothing was placed: ${before.length} part(s) are left of or above the sheet (${before.slice(0, 3).map(o => `${o.tag} at ${o.x},${o.y}`).join('; ')}); x and y start at 0 in the top-left corner and grow right and down`);
    const result = await call('place_parts', plan, LONG_MS);
    return text(JSON.stringify(off.length ? { ...result, warning: `${off.length} part(s) lie past the edge of an A4 sheet (1170 x 825): fine only if the page was made larger (easyeda_schematic_modify_sheet_size)` } : result));
  } catch (e) { return { ...text(e.message), isError: true }; }
});

server.registerTool('easyeda_schematic_place_block', {
  description: 'Place a whole proven circuit block on the open schematic page at (x, y): parts arranged, numbered and wired with net labels. Map ports to your nets, e.g. {"VIN":"VBUS_5V","BAT":"BATT+"}. Internal nets get the instance prefix. Blocks spread up to 440 units left, 420 right and 160 up and down from (x, y) on an A4 sheet of 1170 x 825 units: x 460-730 and y 180-640 is safe for every block, and a block that would run off the sheet is refused. Take easyeda_checkpoint first.',
  inputSchema: {
    block: z.string(), x: z.number(), y: z.number(),
    instance: z.string().regex(/^[A-Za-z][A-Za-z0-9]{0,7}$/).optional().describe('short prefix for internal nets, e.g. "CHG"'),
    ports: z.record(z.string(), z.string()).optional(),
  },
}, async ({ block, x, y, instance, ports }) => {
  try {
    const plan = expandBlock(block, { x, y, instance, ports });
    const off = offSheetParts(plan);
    if (off.length) throw new Error(`nothing was placed: ${off.length} part(s) of this block would land outside the A4 sheet (${off.slice(0, 3).map(o => `${o.tag} at ${o.x},${o.y}`).join('; ')}). The sheet is about 1170 x 825 units and blocks spread up to 440 units left, 420 right and 160 up and down from (x, y). x 460-730 and y 180-640 is safe for every block; smaller blocks need less.`);
    invalidateDrc();
    markSchDirty();
    return text(JSON.stringify(await call('place_parts', plan, LONG_MS)));
  } catch (e) { return { ...text(e.message), isError: true }; }
});

server.registerTool('easyeda_design_check', {
  description: 'Our schematic check (EasyEDA 3.x ERC gives only counts): single-pin nets, near-duplicate net names (typo-split nets) and unconnected pins, each with the exact net/pins and a fix. allowOpen lists pins meant to stay open; "*" wildcards allowed (e.g. "U8-*").',
  inputSchema: { allowOpen: z.array(z.string()).optional() },
  annotations: { readOnlyHint: true },
}, async ({ allowOpen }) => {
  try {
    const r = await nets({}, CHECK_MS);
    // EasyEDA's native netlist (pins like "U3-13 ESP32...-IO19 Passive") has no unconnected list; check nets only.
    const res = r?.nets ? r : { nets: (Array.isArray(r) ? r : []).map(n => ({ net: n.net, pins: n.pins.map(p => String(p).split(' ')[0]) })), unconnected: [] };
    const out = designCheck(res, { allowOpen });
    if (!r?.nets) out.note = 'checked EasyEDA native netlist: single-pin and near-duplicate nets only (no unconnected-pin list in this format)';
    return text(JSON.stringify(out));

  } catch (e) { return { ...text(e.message), isError: true }; }
});

// Engine tools (src/engine.js): read-only analysis of the netlist + part list. The engine knows nothing about EasyEDA.
async function netsAndParts() {
  const r = await nets({}, CHECK_MS);
  // Pins keep their "U1-44 PART-PA11 Passive" form: the engine strips it itself and reads pin names from it.
  const netlist = r?.nets ? r : { nets: Array.isArray(r) ? r : [] };
  const all = (await call('components', {}, CHECK_MS)).filter(c => c.componentType === 'part' && c.designator);
  const { parts } = reconcileParts(all, netlist.nets); // a second schematic with the same designators must not replace the real parts (G29)
  return { netlist, parts };
}
server.registerTool('easyeda_review', {
  description: 'Rule-based schematic review from the netlist and part list: decoupling per rail, I2C pull-ups, USB-C CC resistors, LED series resistors, ESP32/STM32 reset and boot nets, regulator capacitors, crystal load capacitors, transistor drive pull-down, ESD hint. Each finding has severity, rule, where, message, fix and evidence. Heuristic on net/part NAMES: findings are leads to verify; a clean result is not an approval. Read-only.',
  annotations: { readOnlyHint: true },
}, async () => {
  try { const { netlist, parts } = await netsAndParts(); return text(JSON.stringify(reviewDesign(netlist, parts))); }
  catch (e) { return { ...text(e.message), isError: true }; }
});
server.registerTool('easyeda_bringup_plan', {
  description: 'Bring-up plan data from the netlist: power rails with expected voltages and what feeds them, short-circuit checks, power-up order with current-limit advice, programming interfaces found (SWD/USB/UART), probe table and known issues such as no way to load firmware. Voltages come from rail names; verify against datasheets. Read-only. The bringup-plan skill turns this into the full plan.',
  annotations: { readOnlyHint: true },
}, async () => {
  try { const { netlist, parts } = await netsAndParts(); return text(JSON.stringify(bringupPlan(netlist, parts))); }
  catch (e) { return { ...text(e.message), isError: true }; }
});

// Local file reads shared by the new offline tools: no network paths, size limit
function readLocal(path, re, what, max = 5e6) {
  if (!re.test(path)) throw new Error(`give the path of ${what}`);
  if (/^[\\/]{2}/.test(path)) throw new Error('network paths are not read: copy the file to a local folder and give that path');
  const st = statSync(path);
  if (!st.isFile() || st.size > max) throw new Error('the file is missing, not a file, or too large');
  return readFileSync(path, 'utf8');
}
const nowStamp = () => new Date().toISOString().replace(/[:.]/g, '-');

server.registerTool('easyeda_board_manifest', {
  description: 'Write board-manifest.json for other tools (for example a firmware plugin): parts with LCSC numbers, MCUs, power rails, programming interfaces, buses found on net names (I2C, SPI, UART, USB, CAN, SWD) and every MCU signal pin with its net. Read from the open schematic; nothing in EasyEDA changes. The file goes to ~/easyeda-backups/manifests unless write is false.',
  inputSchema: { write: z.boolean().optional() },
  annotations: { readOnlyHint: false, destructiveHint: false },
}, async ({ write = true }) => {
  try {
    const { netlist, parts } = await netsAndParts();
    let project; try { project = (await call('project_info', {}, CHECK_MS))?.friendlyName ?? undefined; } catch { project = undefined; }
    const manifest = boardManifest(netlist, parts, { project });
    let file;
    if (write) {
      const dir = join(BACKUP_DIR, 'manifests');
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      file = join(dir, `${safeName(project ?? 'board')}-board-manifest.json`);
      writeFileSync(file, JSON.stringify(manifest, null, 2), { mode: 0o600 });
    }
    return text(JSON.stringify({ ...(file ? { file } : {}), parts: manifest.parts.length, mcus: manifest.mcus, rails: manifest.rails, buses: manifest.buses, mcuPins: manifest.mcuPins.length, note: manifest.note }));
  } catch (e) { return { ...text(e.message), isError: true }; }
});

server.registerTool('easyeda_test_points', {
  description: 'Which nets have no test point and should: every power rail and ground first, then reset/enable, SWD, UART, I2C, boot, switch-node and feedback nets. Without place it only lists them. With place {x, y} it puts a Keystone 5019 SMD test point (LCSC C238131, pin read from the library) on each listed net (priority 1 only unless all: true), in a column on the open schematic page starting at x, y, each wired by a stub and label. Import the changes to the PCB afterwards.',
  inputSchema: {
    place: z.object({ x: z.number(), y: z.number() }).optional().describe('schematic position of the first test point (column grows downward, 40 units apart)'),
    all: z.boolean().optional().describe('with place: also the key signals (priority 2), not only rails and ground'),
  },
  annotations: { readOnlyHint: false, destructiveHint: false },
}, async ({ place, all = false }) => {
  try {
    const { netlist, parts } = await netsAndParts();
    const plan = testPointPlan(netlist, parts);
    if (!place) return text(JSON.stringify(plan));
    const want = plan.missing.filter(m => all || m.priority === 1).slice(0, 40);
    if (!want.length) return text(JSON.stringify({ ...plan, placed: 0, note: 'every listed net already has a test point' }));
    const tp = { parts: want.map((m, i) => ({ tag: `TP${i + 1}`, lcsc: 'C238131', x: place.x, y: place.y + i * 40, rotation: 0 })), connections: want.map((m, i) => ({ tag: `TP${i + 1}`, pin: '1', net: m.net })) };
    const off = offSheetParts(tp);
    if (off.length) throw new Error(`nothing was placed: ${off.length} test point(s) would land off the sheet (the column is ${want.length * 40} units tall); choose another x, y`);
    invalidateDrc();
    markSchDirty();
    const result = await call('place_parts', tp, LONG_MS);
    return text(JSON.stringify({ placed: want.length, nets: want.map(m => m.net), result, next: 'easyeda_schematic_save, then easyeda_pcb_import_changes and place the test points on the PCB' }));
  } catch (e) { return { ...text(e.message), isError: true }; }
});

server.registerTool('easyeda_requirements_check', {
  description: 'Check the open design against a requirements file (JSON): {"rails":[{"net":"3V3","volts":3.3}], "interfaces":["USB-C","SWD","UART","I2C","SPI","CAN","USB"], "mcu":"ESP32-C3", "parts":[{"lcsc":"C6186","count":1}], "max_parts":60, "board":{"max_w_mm":50,"max_h_mm":30,"layers":2}}. Every line is answered pass, fail or not checked (board size and layers need an open PCB). Checked from names, so a pass is a lead, not a sign-off.',
  inputSchema: { path: z.string().min(5).max(500).describe('path of the requirements .json file') },
  annotations: { readOnlyHint: true },
}, async ({ path }) => {
  try {
    let spec;
    try { spec = JSON.parse(readLocal(path, /\.json$/i, 'a requirements .json file')); } catch (e) { throw new Error(/JSON/.test(e.message) ? `the requirements file is not valid JSON: ${e.message}` : e.message); }
    const { netlist, parts } = await netsAndParts();
    let board;
    if (spec?.board) try { const f = readDsnFacts((await call('pcb_export_dsn', {}, LONG_MS))?.dsn ?? ''); if (f.sizeMm) board = { w_mm: f.sizeMm[0], h_mm: f.sizeMm[1], layers: f.layers }; } catch { board = undefined; }
    return text(JSON.stringify(checkRequirements(spec, netlist, parts, board)));
  } catch (e) { return { ...text(e.message), isError: true }; }
});

server.registerTool('easyeda_bom_report', {
  description: 'BOM of the open schematic as an interactive HTML page (filter box, sortable columns, LCSC links, parts without an LCSC number marked) plus a snapshot file for later comparison. compare_with = an earlier snapshot (.bom.json) gives what was added, removed and changed per designator. Files go to ~/easyeda-backups/reports. Prices and stock are not included (no live supplier data).',
  inputSchema: { compare_with: z.string().min(5).max(500).optional().describe('path of an earlier .bom.json snapshot') },
  annotations: { readOnlyHint: false, destructiveHint: false },
}, async ({ compare_with }) => {
  try {
    const earlier = compare_with ? JSON.parse(readLocal(compare_with, /\.bom\.json$/i, 'a .bom.json snapshot written by this tool')) : undefined;
    const { parts } = await netsAndParts();
    const lines = bomLines(parts);
    const generated = new Date().toISOString();
    const dir = join(BACKUP_DIR, 'reports');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const base = join(dir, `bom-${nowStamp()}`);
    writeFileSync(`${base}.html`, bomHtml(lines, { title: 'Bill of materials', generated }), { mode: 0o600 });
    writeFileSync(`${base}.bom.json`, JSON.stringify({ generated, lines }), { mode: 0o600 });
    return text(JSON.stringify({ html: `${base}.html`, snapshot: `${base}.bom.json`, lines: lines.length, parts: parts.length, withoutLcsc: lines.filter(l => !l.lcsc).flatMap(l => l.refs), ...(earlier ? { compare: bomCompare(earlier, { generated, lines }) } : {}) }));
  } catch (e) { return { ...text(e.message), isError: true }; }
});

// Simulation runs in ngspice, an external program on the user's machine; the design is only read. Deck, data and plot stay on disk.
const simPart = z.object({
  ref: z.string().min(1).max(21), type: z.enum(['R', 'C', 'L', 'D', 'V', 'I']),
  nodes: z.array(z.string().min(1).max(40)).length(2), value: z.string().max(400).optional(),
  model: z.enum(['DGEN', 'DSCHOTTKY', 'DLED']).optional(),
});
server.registerTool('easyeda_simulate', {
  description: 'Simulate a circuit with ngspice (installed by the user; NGSPICE_PATH or ~/tools/ngspice): operating point, transient or AC sweep. The circuit is either given as parts (R, C, L, D, V, I with two nodes and a value: works with no EasyEDA) or taken from schematic nets (nets: two-pin resistors, capacitors, inductors, ferrite beads and diodes wholly on those nets; ICs and parts reaching other nets are left out and named) plus the sources and loads you add in parts. Returns measurements per probe net: tran min/max/average/final/10-90 % rise/ripple over the last 20 %; ac peak and -3 dB frequency; op volts. Also writes the SPICE deck, the data and an HTML plot under ~/easyeda-backups/sim. Ideal parts unless a diode model is chosen; no layout parasitics; regulators, MOSFETs and ICs need vendor models (not yet supported). Sources: "DC 5", "DC 0 AC 1", "PULSE(v1 v2 delay rise fall width period)", "SIN(offset amplitude freq)", "PWL(t1 v1 t2 v2 ...)". Ground is 0 or GND.',
  inputSchema: {
    parts: z.array(simPart).max(200).optional().describe('parts of the circuit, or the sources and loads added to the schematic nets'),
    nets: z.array(z.string().min(1).max(40)).max(40).optional().describe('schematic nets whose passives are simulated (EasyEDA must be connected)'),
    analysis: z.discriminatedUnion('type', [
      z.object({ type: z.literal('op') }),
      z.object({ type: z.literal('tran'), stop_s: z.number().positive().max(10), step_s: z.number().positive().optional() }),
      z.object({ type: z.literal('ac'), fstart_hz: z.number().positive(), fstop_hz: z.number().positive().max(1e10), points: z.number().int().min(5).max(500).optional() }),
    ]),
    probes: z.array(z.string().min(1).max(40)).min(1).max(12).describe('nets to measure'),
    timeout_s: z.number().int().min(5).max(600).optional().describe('ngspice time limit (default 60)'),
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
}, async ({ parts = [], nets: simNets, analysis, probes, timeout_s = 60 }) => {
  try {
    let fromSchematic;
    if (simNets?.length) {
      const { netlist, parts: sch } = await netsAndParts();
      const known = new Set((netlist.nets ?? []).map(n => n.net));
      const missing = simNets.filter(n => !known.has(n));
      if (missing.length) throw new Error(`net(s) not in the schematic: ${missing.join(', ')}`);
      fromSchematic = circuitFromNets(netlist, sch, simNets);
      const clash = [...fromSchematic.parts, ...fromSchematic.leftOut].filter(p => parts.some(q => q.ref.toUpperCase() === p.ref.toUpperCase())).map(p => p.ref); // left-out parts too: one name, one part
      if (clash.length) throw new Error(`added parts reuse schematic names ${clash.join(', ')}: name them differently (for example VSRC, RLOAD)`);
    }
    const circuit = { parts: [...(fromSchematic?.parts ?? []), ...parts] };
    const dir = join(BACKUP_DIR, 'sim');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const base = join(dir, `sim-${nowStamp()}`);
    const built = buildDeck(circuit, analysis, probes, `${base}.dat`, `easyeda_simulate ${analysis.type}`);
    writeFileSync(`${base}.cir`, built.deck, { mode: 0o600 });
    const limits = 'ideal parts unless a model was chosen; no layout parasitics; check against the datasheet before trusting a margin';
    const info = { deck: `${base}.cir`, parts: circuit.parts.map(p => p.ref), ...(fromSchematic ? { leftOut: fromSchematic.leftOut, assumed: fromSchematic.assumed } : {}) };
    let run;
    try { run = await runNgspice(`${base}.cir`, `${base}.dat`, timeout_s * 1000); }
    catch (e) {
      if (e.message === INSTALL_HINT) return text(JSON.stringify({ ran: false, ...info, why: INSTALL_HINT, next: 'install ngspice and run again; the deck above can also be opened in ngspice by hand' }));
      throw new Error(`${e.message} (deck kept at ${base}.cir)`);
    }
    const data = readWrdata(run.data, built.vectors);
    const results = measure(analysis.type, data, probes);
    const plot = analysis.type === 'op' ? undefined : `${base}.html`; // one point: nothing to plot
    if (plot) writeFileSync(plot, plotHtml(`Simulation ${analysis.type}: ${probes.join(', ')}`, analysis.type, data, probes), { mode: 0o600 });
    return text(JSON.stringify({ ran: true, analysis: analysis.type, results, points: data.rows.length, ...(plot ? { plot } : {}), data: `${base}.dat`, ...(data.by === 'position' ? { columns: `matched by position; ngspice named them ${data.names.join(' ')}` } : {}), ...info, limits }));
  } catch (e) { return { ...text(e.message), isError: true }; }
});

server.registerTool('easyeda_power_tree', {
  description: 'Power tree of the open schematic: rails (voltage from the name: 3V3, 5V, VBUS), the regulators between them (found by part name or by VIN/VOUT pins; LDO, switcher or charger) and an indented tree from the inputs. With loads (mA per rail) it adds the current budget: what each regulator delivers and draws (switchers by efficiency), LDO dissipation, a rough junction temperature for SOT-223/SOT-89/SOT-23 parts, and findings: over the rated current, over 80 % of it, below dropout, too hot, more than 500 mA from USB. Read-only.',
  inputSchema: {
    loads: z.record(z.string().max(40), z.number().min(0).max(100000)).optional().describe('mA drawn by the parts on each rail, e.g. {"3V3": 250, "1V8": 40}'),
    efficiency: z.number().min(0.3).max(1).optional().describe('switcher efficiency (default 0.85)'),
    ambient_c: z.number().min(-40).max(125).optional().describe('ambient temperature for the junction estimate (default 25)'),
  },
  annotations: { readOnlyHint: true },
}, async ({ loads, efficiency, ambient_c }) => {
  try { const { netlist, parts } = await netsAndParts(); return text(JSON.stringify(powerTree(netlist, parts, { loads, efficiency, ambient_c }))); }
  catch (e) { return { ...text(e.message), isError: true }; }
});

// A revision snapshot is a small JSON of nets and parts; files from EasyEDA (.enet) and KiCad (.net) are read the same way.
const readRevisionFile = path => {
  const raw = readLocal(path, /\.(?:enet|net|netlist\.json)$/i, 'a .netlist.json snapshot, an EasyEDA .enet or a KiCad .net file');
  if (/\.netlist\.json$/i.test(path)) {
    const j = JSON.parse(raw);
    if (!j?.snapshot?.nets || !j?.snapshot?.parts) throw new Error(`${basename(path)} is not a snapshot written by easyeda_netlist_diff`);
    return { snapshot: j.snapshot, from: j.generated ?? basename(path) };
  }
  const d = /\.net$/i.test(path) ? readKicadNet(raw) : readEnet(raw);
  return { snapshot: netlistSnapshot(d.netlist, d.parts), from: basename(path) };
};
server.registerTool('easyeda_netlist_diff', {
  description: 'What changed between two revisions: parts added, removed or changed (value, LCSC, footprint), nets renamed (same pins, new name), added or removed, pins moved to another net, pins newly connected or left open. Without before: snapshots the open schematic to ~/easyeda-backups/netlists (a .netlist.json) and, with compare_with, compares it against an earlier snapshot. With before and after: compares two files (.netlist.json, EasyEDA .enet, KiCad .net) with no EasyEDA needed. Unnamed nets (N$12) are matched by their pins, so renumbering between exports is not a change.',
  inputSchema: {
    compare_with: z.string().min(5).max(500).optional().describe('earlier snapshot or netlist file to compare the open schematic against'),
    before: z.string().min(5).max(500).optional().describe('older file (offline mode, with after)'),
    after: z.string().min(5).max(500).optional().describe('newer file (offline mode, with before)'),
  },
  annotations: { readOnlyHint: false, destructiveHint: false },
}, async ({ compare_with, before, after }) => {
  try {
    if (before || after) {
      if (!(before && after)) throw new Error('give both before and after, or neither');
      if (compare_with) throw new Error('compare_with is for the open schematic; with before and after leave it out');
      const [a, b] = [readRevisionFile(before), readRevisionFile(after)];
      return text(JSON.stringify({ before: a.from, after: b.from, ...diffNetlists(a.snapshot, b.snapshot) }));
    }
    const earlier = compare_with ? readRevisionFile(compare_with) : undefined;
    const { netlist, parts } = await netsAndParts();
    const snapshot = netlistSnapshot(netlist, parts);
    const generated = new Date().toISOString();
    const dir = join(BACKUP_DIR, 'netlists');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = join(dir, `net-${nowStamp()}.netlist.json`);
    writeFileSync(file, JSON.stringify({ generated, snapshot }), { mode: 0o600 });
    return text(JSON.stringify({ snapshot: file, parts: Object.keys(snapshot.parts).length, nets: Object.keys(snapshot.nets).length, ...(earlier ? { compared_with: earlier.from, ...diffNetlists(earlier.snapshot, snapshot) } : { next: 'keep this file; after the next revision run again with compare_with set to it' }) }));
  } catch (e) { return { ...text(e.message), isError: true }; }
});

// Smart part search: EasyEDA's keyword search is a fuzzy ranking, so try several queries server-side and rank the
// results ourselves. The raw results (kilobytes per part) never reach the conversation; only a short list does.
server.registerTool('easyeda_find_part', {
  description: 'Find the best library part for a manufacturer part number (or an LCSC number): tries the exact number, shorter family prefixes and the package, de-duplicates and ranks by exact match, same family, package and JLC basic class. Returns verdict found / only-alternatives / not-found and up to `limit` compact candidates (lcsc, mpn, footprint, class, datasheet, uuid, libraryUuid, match). Use this instead of easyeda_schematic_search_device for named parts; then easyeda_verify_parts on the pick. Never use an alternative without telling the user. Read-only.',
  inputSchema: {
    part: z.string().min(2).max(80).describe('manufacturer part number, e.g. "STM32F405RGT6", "ICM-42688-P", or an LCSC number "C19156"'),
    package: z.string().max(40).optional().describe('preferred package, e.g. "LQFP-64", "LGA-14"'),
    basic_only: z.boolean().optional().describe('only JLCPCB basic parts'),
    limit: z.number().int().min(1).max(10).optional().describe('candidates to return (default 5)'),
  },
  annotations: { readOnlyHint: true },
}, async ({ part, package: pkg, basic_only, limit }) => {
  try {
    const items = [];
    const tried = [];
    const errors = [];
    if (/^C\d+$/i.test(part.trim())) {
      items.push(...await call('search_device', { lcsc: part.trim() }, CHECK_MS));
      tried.push(`lcsc:${part.trim()}`);
    }
    else {
      for (const q of partQueries(part, pkg)) {
        tried.push(q);
        const r = await call('search_device', { query: q, limit: 50 }, CHECK_MS).catch(e => ({ error: e.message }));
        if (Array.isArray(r)) items.push(...r);
        else errors.push(r?.error ?? 'no result');
        if (rankParts(part, items, { pkg }).verdict === 'found') break; // exact hit: stop searching
      }
    }
    // A search that failed is not "not found": never report a missing part when no search actually ran.
    if (!items.length && errors.length && errors.length === tried.length) throw new Error(`part search failed, nothing was searched: ${errors[0]}`);
    const out = rankParts(part, items, { pkg, basicOnly: basic_only, limit: limit ?? 5 });
    const hint = out.verdict === 'found' ? 'Run easyeda_verify_parts on the chosen lcsc before placing it.'
      : out.verdict === 'only-alternatives' ? 'No exact match in the EasyEDA library search. Show the user these alternatives (they may differ in pins, memory or package) or ask for the LCSC number from lcsc.com; never substitute silently.'
        : 'Nothing similar found. Ask the user for the LCSC number, or for a different part. If several common parts are missing (seen live: STM32F405, ICM-42688-P, BMI088 all absent), EasyEDA Pro is probably in offline mode with a local library: ask the user to switch to online mode, reconnect, and search again.';
    return text(JSON.stringify({ ...out, queriesTried: tried, ...(errors.length ? { failedQueries: errors.length, firstError: errors[0] } : {}), next: hint }));
  }
  catch (e) { return { ...text(e.message), isError: true }; }
});

// Clear the open page (everything except the sheet frame). Name contains "delete" so the hook asks; the exact
// confirm phrase is a second fence against a model calling it by mistake.
server.registerTool('easyeda_schematic_delete_all', {
  description: 'Delete EVERY part, wire and label on the open schematic page (keeps the sheet frame). Only when the user asked to clear/start over. Take easyeda_checkpoint first. Requires confirm: "DELETE ALL".',
  inputSchema: { confirm: z.literal('DELETE ALL') },
  annotations: { destructiveHint: true },
}, async () => {
  try {
    // currentPage: components otherwise lists every page, but wires (and the checkpoint) cover only the open one.
    await assertCheckpointFor('sch');
    const comps = await call('components', { currentPage: true }, CHECK_MS);
    const wires = await call('wires', {}, CHECK_MS);
    const ids = [...comps.filter(c => c.componentType !== 'sheet').map(c => c.primitiveId), ...wires.map(w => w.id)];
    if (!ids.length) return text(JSON.stringify({ deleted: 0, note: 'page already empty' }));
    invalidateDrc();
    markSchDirty();
    return text(JSON.stringify(await call('delete', { primitiveIds: ids }, LONG_MS)));
  } catch (e) { return { ...text(e.message), isError: true }; }
});

// Checkpoints live on disk next to the user, not in Claude's context (a page source is hundreds of KB).
const BACKUP_DIR = process.env.EASYEDA_BACKUP_DIR || join(homedir(), 'easyeda-backups');
const safeName = s => String(s).replace(/[^\w.-]+/g, '_').slice(0, 60);
// Names we wrote ourselves can exceed safeName's 60-char cut (uuid + label + timestamp), so validate by shape, not by re-sanitising.
const validBackupName = n => /^[\w.-]{1,160}$/.test(n) && !n.includes('..');
// #35: keep only the newest KEEP backups per document (and per rules profile), so ~/easyeda-backups stops growing.
const KEEP = Math.max(1, Number(process.env.EASYEDA_BACKUP_KEEP) || 30);
// Names are <uuid>-<label>-<timestamp>.<ext>: a plain sort orders by label first, so "newest" must come from the timestamp.
const stamp = f => f.match(/\d{4}-\d{2}-\d{2}T[\d-]+Z/)?.[0] ?? '';
const oldestFirst = (a, b) => stamp(a).localeCompare(stamp(b)) || a.localeCompare(b);
function prune(prefix, ext) {
  try {
    const old = readdirSync(BACKUP_DIR).filter(f => f.startsWith(prefix) && f.endsWith(ext)).sort(oldestFirst).slice(0, -KEEP);
    for (const f of old) unlinkSync(join(BACKUP_DIR, f));
  } catch (e) { log(`backup cleanup: ${e.message}`); }
}
const listBackups = ext => { try { return readdirSync(BACKUP_DIR).filter(f => f.endsWith(ext)).sort(oldestFirst).slice(-20); } catch (e) { if (e.code === 'ENOENT') return []; throw e; } };
// Checkpoint names start with the document uuid. Restoring onto a different page/PCB would overwrite it with
// another document's content, so refuse unless the document that would be replaced is the one the file came from.
async function assertSameDocument(file, sourceMethod) {
  const { document } = await call(sourceMethod, {}, CHECK_MS);
  const uuid = document?.uuid;
  if (!uuid) throw new Error('cannot tell which document is open, so nothing was restored');
  if (!file.startsWith(`${safeName(uuid)}-`))
    throw new Error(`${file} was taken from another document than the one open now (${document?.name ?? uuid}); nothing was restored. Open the page/PCB the checkpoint came from, then retry.`);
  return uuid;
}
server.registerTool('easyeda_checkpoint', {
  description: "Save the open schematic page's full source to a checkpoint file before risky edits. Returns the file name to pass to easyeda_restore_checkpoint.",
  inputSchema: { label: z.string().optional().describe('short tag, e.g. "before-layout"') },
  annotations: { readOnlyHint: true },
}, async ({ label }) => {
  try {
    const { source, document } = await call('document_source', {}, CHECK_MS);
    mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });
    const name = `${safeName(document?.uuid ?? 'page')}-${safeName(label ?? 'checkpoint')}-${new Date().toISOString().replace(/[:.]/g, '-')}.esch`;
    writeFileSync(join(BACKUP_DIR, name), source, { mode: 0o600 });
    prune(`${safeName(document?.uuid ?? 'page')}-`, '.esch');
    saveState({ lastCheckpoint: { at: new Date().toISOString(), file: name, doc: document?.uuid } });
    return text(JSON.stringify({ file: name, dir: BACKUP_DIR, bytes: source.length }));
  } catch (e) { return { ...text(e.message), isError: true }; }
});
// "restore" is in the hook matcher: it replaces the whole page, so the user approves every restore.
server.registerTool('easyeda_restore_checkpoint', {
  description: 'Replace the open schematic page with a checkpoint taken by easyeda_checkpoint. Lists available checkpoints when file is omitted.',
  inputSchema: { file: z.string().optional() },
  annotations: { destructiveHint: true },
}, async ({ file }) => {
  try {
    if (!file) return text(JSON.stringify({ dir: BACKUP_DIR, checkpoints: listBackups('.esch') }));
    if (!validBackupName(file) || !file.endsWith('.esch')) throw new Error('invalid checkpoint name');
    const source = readFileSync(join(BACKUP_DIR, file), 'utf8');
    const expectUuid = await assertSameDocument(file, 'document_source');
    invalidateDrc();
    markSchDirty();
    return text(JSON.stringify(await call('set_document_source', { source, expectUuid }, CHECK_MS)));
  } catch (e) { return { ...text(e.message), isError: true }; }
});

// Before placement: will the parts fit and still route? Uses the footprints already imported into the PCB.
server.registerTool('easyeda_pcb_feasibility', {
  description: "Read-only, run BEFORE placing parts (after easyeda_pcb_import_changes): checks whether the footprints fit a board of width_mm x height_mm with room to route on 2 layers. Returns verdict ok / tight / too-dense / impossible, density (part area / usable area), edge length needed by connectors, mounting-hole reservation, antenna notes and a suggested board size. Bounding boxes include silkscreen, so it errs on the safe side.",
  inputSchema: {
    width_mm: z.number().min(5).max(500), height_mm: z.number().min(5).max(500),
    holes: z.number().int().min(0).max(8).optional().describe('mounting holes to reserve at the corners (default 0)'),
    hole_mm: z.number().min(1).max(8).optional().describe('hole diameter, default 2.2 (M2)'),
    target_density: z.number().min(0.1).max(0.9).optional().describe('density used for the suggested size, default 0.4'),
  },
  annotations: { readOnlyHint: true },
}, async ({ width_mm, height_mm, holes, hole_mm, target_density }) => {
  try {
    const parts = await call('pcb_part_sizes', {}, LONG_MS);
    if (!Array.isArray(parts) || !parts.length) throw new Error('no footprints in the PCB yet: run easyeda_pcb_import_changes first');
    return text(JSON.stringify(judgeFeasibility(parts, { width_mm, height_mm }, { holes, hole_mm, target: target_density })));
  } catch (e) { return { ...text(e.message), isError: true }; }
});

// Placement from intent: Claude says what goes where, the solver computes coordinates that cannot overlap. Read-only; nothing is moved.
server.registerTool('easyeda_pcb_place_plan', {
  description: "Compute PCB placement coordinates from intent, so you never do the coordinate arithmetic yourself. Reads the real size of every footprint. anchors: fixed parts, on an edge (edge top/bottom/left/right with along 0..1 and optional overhang_mm for an antenna hanging off the board) or at x_mm/y_mm or edge centre. clusters: small parts next to a placed part on one side (left/right/top/bottom; get the side from easyeda_pcb_pin_sides: put a decoupling capacitor on the side of its supply pin). Every other part is packed near the middle. Result: placements (give them to easyeda_pcb_place), warnings (a part that did not fit, a wanted spot that was taken) and unplaced. Sizes are bounding boxes (their offset from the part origin is read with the size, needs extension 0.42.0): always run easyeda_pcb_overlap_check after placing. An edge anchor without a rotation is turned so the part body (a connector's mouth) faces the board edge, read from the pad positions (needs extension 0.45.0; the plan then says it turned the part). A cluster part that shares a net with a host pin (a decoupling capacitor and its supply pin) is lined up with that pin (extension 0.46.0). Board origin is the outline top-left, y negative downward. Read-only.",
  inputSchema: {
    width_mm: z.number().min(5).max(500), height_mm: z.number().min(5).max(500),
    anchors: z.array(z.object({ ref: z.string(), edge: z.enum(['top', 'bottom', 'left', 'right', 'centre']).optional(), along: z.number().min(0).max(1).optional(), overhang_mm: z.number().min(0).max(20).optional(), x_mm: z.number().optional(), y_mm: z.number().optional(), rotation: z.number().optional() })).max(60).optional(),
    clusters: z.array(z.object({ ref: z.string(), near: z.string(), side: z.enum(['left', 'right', 'top', 'bottom']), rotation: z.number().optional() })).max(300).optional(),
    gap_mm: z.number().min(0.1).max(3).optional().describe('clearance between part boxes, default 0.3'), margin_mm: z.number().min(0).max(5).optional().describe('keep non-anchor parts this far from the board edge, default 0.5'),
  },
  annotations: { readOnlyHint: true },
}, async ({ width_mm, height_mm, anchors, clusters, gap_mm, margin_mm }) => {
  try {
    const parts = await call('pcb_part_sizes', {}, LONG_MS);
    if (!Array.isArray(parts) || !parts.length) throw new Error('no footprints in the PCB yet: run easyeda_pcb_import_changes first');
    const plan = planPlacement({ board: { width_mm, height_mm }, parts, anchors, clusters, gap_mm, margin_mm });
    return text(JSON.stringify({ ...plan, next: 'easyeda_pcb_place with these placements (after a checkpoint), then easyeda_pcb_overlap_check' }));
  } catch (e) { return { ...text(e.message), isError: true }; }
});

// Route -> rebuild pours -> DRC in one call; the verdict comes from the DRC, never from the router's own success flag.
server.registerTool('easyeda_pcb_route_checked', {
  description: "Autoroute, rebuild the copper pours and run DRC in one call, and judge the result by the DRC (the router itself reports success even when it leaves pads unconnected). Saves a PCB checkpoint first unless checkpoint is false. verdict 'clean' = DRC empty; 'needs-work' lists unconnected locations and violations. Can take several minutes.",
  inputSchema: {
    nets: z.array(z.string()).optional().describe('only route these nets (default: all unrouted)'),
    ignoreNets: z.array(z.string()).optional(),
    checkpoint: z.boolean().optional().describe('save a PCB checkpoint first (default true)'),
  },
  annotations: { destructiveHint: true },
}, async ({ nets, ignoreNets, checkpoint = true }) => {
  try {
    let saved;
    if (!checkpoint) await assertCheckpointFor('pcb'); // checkpoint:false is allowed only when a fresh one of THIS PCB exists
    if (checkpoint) {
      const { source, document } = await call('pcb_document_source', {}, CHECK_MS);
      mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });
      saved = `${safeName(document?.uuid ?? 'pcb')}-before-route-${new Date().toISOString().replace(/[:.]/g, '-')}.epcb`;
      writeFileSync(join(BACKUP_DIR, saved), source, { mode: 0o600 });
      prune(`${safeName(document?.uuid ?? 'pcb')}-`, '.epcb');
      saveState({ lastPcbCheckpoint: { at: new Date().toISOString(), file: saved, doc: document?.uuid } });
    }
    invalidateDrc();
    const route = await call('pcb_auto_route', { ...(nets && { nets }), ...(ignoreNets && { ignoreNets }) }, LONG_MS);
    const fill = await call('pcb_rebuild_pours', {}, LONG_MS);
    const drc = await call('drc', {}, LONG_MS);
    if (Array.isArray(drc)) await recordDrc(drc);
    const verdict = judgeRoute(route, drc);
    return text(JSON.stringify({ ...verdict, fill, checkpoint: saved, ...(saved && verdict.verdict !== 'clean' ? { undo: `easyeda_pcb_restore_checkpoint file=${saved}` } : {}) }));
  } catch (e) { return { ...text(e.message), isError: true }; }
});
// C2: fix DRC errors by re-routing the nets found at each error. Deletes tracks, so the hook asks first; a checkpoint is saved
// first and the board is put back after any try that does not lower the error count.
server.registerTool('easyeda_pcb_fix_drc', {
  description: "Try to clear DRC errors automatically: saves a PCB checkpoint, reads the copper at each error point, deletes the tracks of those nets and routes them again with EasyEDA's router, then runs DRC. At most `tries` rounds (default 2, max 3); a round that does not lower the error count is undone (the board goes back to the checkpoint) and the loop stops. It does not move parts: errors that need a part moved are reported back. keep: nets never to delete (default GND-like nets are allowed).",
  inputSchema: { tries: z.number().int().min(1).max(3).optional(), keep: z.array(z.string()).max(50).optional() },
  annotations: { destructiveHint: true },
}, async ({ tries = 2, keep = [] }) => {
  try {
    const { source, document } = await call('pcb_document_source', {}, CHECK_MS);
    mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });
    const saved = `${safeName(document?.uuid ?? 'pcb')}-before-fixdrc-${new Date().toISOString().replace(/[:.]/g, '-')}.epcb`;
    writeFileSync(join(BACKUP_DIR, saved), source, { mode: 0o600 });
    prune(`${safeName(document?.uuid ?? 'pcb')}-`, '.epcb');
    saveState({ lastPcbCheckpoint: { at: new Date().toISOString(), file: saved, doc: document?.uuid } });
    let drc = await call('drc', {}, LONG_MS);
    if (!Array.isArray(drc)) throw new Error('DRC gave no list, nothing was changed');
    const before = drc.length;
    const rounds = [];
    let good = source, stop;
    for (let round = 1; round <= tries && drc.length; round++) {
      const pts = drc.filter(v => Number.isFinite(v?.x_mm) && Number.isFinite(v?.y_mm)).slice(0, 10);
      const near = [];
      for (const v of pts) near.push(await call('pcb_nearby', { x_mm: v.x_mm, y_mm: v.y_mm, radius_mm: 0.5 }, LONG_MS).catch(() => ({})));
      const pick = netsToReroute(pts, near, keep);
      if (!pick.nets.length) { stop = 'no track or via of a net sits at the error points: the errors need a part moved or a rule changed'; break; }
      const now = await call('pcb_document_info', {}, CHECK_MS);
      if (document?.uuid && now?.uuid !== document.uuid) throw new Error('a different PCB is open now; stopped');
      invalidateDrc();
      await call('pcb_delete_tracks', { nets: pick.nets }, LONG_MS);
      const route = await call('pcb_auto_route', { nets: pick.nets }, LONG_MS);
      await call('pcb_rebuild_pours', {}, LONG_MS);
      const after = await call('drc', {}, LONG_MS);
      const n = Array.isArray(after) ? after.length : Infinity;
      rounds.push({ round, nets: pick.nets, skipped: pick.skipped, failedNets: route?.failedNets ?? [], errorsBefore: drc.length, errorsAfter: Array.isArray(after) ? after.length : 'unknown' });
      if (n >= drc.length) {
        await call('pcb_set_document_source', { source: good, expectUuid: document?.uuid }, CHECK_MS);
        await call('pcb_rebuild_pours', {}, LONG_MS).catch(() => undefined);
        rounds[rounds.length - 1].undone = true;
        drc = await call('drc', {}, LONG_MS);
        stop = 'the last round did not lower the error count, so it was undone';
        break;
      }
      drc = after;
      good = (await call('pcb_document_source', {}, CHECK_MS)).source;
    }
    if (Array.isArray(drc)) await recordDrc(drc);
    const verdict = judgeRoute({}, drc);
    return text(JSON.stringify({ errorsBefore: before, errorsAfter: Array.isArray(drc) ? drc.length : 'unknown', rounds, ...(stop ? { stopped: stop } : {}), verdict: verdict.verdict, violations: verdict.violations, unconnectedAt: verdict.unconnectedAt, checkpoint: saved, undo: `easyeda_pcb_restore_checkpoint file=${saved}` }));
  } catch (e) { return { ...text(e.message), isError: true }; }
});
server.registerTool('easyeda_pcb_freeroute_status', {
  description: 'Is FreeRouting running, and for how long. Read-only; works while the routing call is still waiting.',
  annotations: { readOnlyHint: true },
}, async () => text(JSON.stringify({ ...routerStatus(), note: routerStatus().running ? 'PCB edits are locked until it ends.' : 'PCB edits are not locked.' })));
server.registerTool('easyeda_pcb_freeroute_cancel', {
  description: 'Stop a running FreeRouting job. The routing call fails and nothing is imported; the board is unchanged.',
  annotations: { destructiveHint: false },
}, async () => text(JSON.stringify({ cancelled: cancelRouter() })));
server.registerTool('easyeda_open_document', {
  description: 'Bring the schematic (kind "schematic", optional page uuid) or the PCB (kind "pcb") to the front in EasyEDA and leave it there. Schematic edits fail while the PCB tab is in front. Needs extension 0.35.0. Changes only which tab is shown.',
  inputSchema: { kind: z.enum(['schematic', 'pcb']), page: z.string().max(64).optional(), board: z.string().min(1).max(80).optional().describe('board name in a project with several boards (easyeda_project_info lists them); every later call works on that board until another is chosen. Needs extension 0.47.0') },
  annotations: { readOnlyHint: false, destructiveHint: false },
}, async ({ kind, page, board }) => {
  try { return text(JSON.stringify(await call('switch_document', { kind: kind === 'pcb' ? 'pcb' : 'sch', page, board }, LONG_MS))); }
  catch (e) { return { ...text(/method not allowed/.test(e.message) ? 'the Claude Bridge extension is older than this server: install the 0.35.0 .eext, then click Claude > Connect' : e.message), isError: true }; }
});

// Advanced routing (multi-layer, dense) with FreeRouting: checkpoint -> DSN -> router -> SES import -> fill -> DRC.
server.registerTool('easyeda_pcb_freeroute', {
  description: "Route the PCB with FreeRouting, an external program the user installs (use for 4+ layers or dense boards, where EasyEDA's router stalls). Saves a PCB checkpoint, exports DSN, routes, imports the session, rebuilds pours and judges by DRC. Needs extension 0.33.0 and FREEROUTING_JAR. Can take many minutes.",
  inputSchema: { export_only: z.boolean().optional().describe('only export the DSN and report its layers, boundary and wire counts; route nothing. Do this before the first route of a board'), holes: z.array(z.object({ x_mm: z.number(), y_mm: z.number(), hole_mm: z.number().min(0.2).max(10) })).max(40).optional().describe('holes and slots the router file lacks (connector locating pegs), board mm, y negative downward: copper keeps 0.3 mm from their edge. Take them from the DRC "Slot Region" errors of a first route'), keep_routed: z.boolean().optional().describe('route only what is still open: tracks and vias already on the board are marked protected so the router leaves them as they are (default false). Not with slot_retry (its retry clears all routing). Not yet proven live: DRC cannot show duplicated tracks, so compare the track count (export_only wires) before and after'), slot_fence_mm: z.number().min(0.3).max(2).optional().describe('size of each slot_retry fence, default 0.6 mm; a spot the DRC names again in the second retry gets a fence 1.5 times bigger (at most 2 mm)'), slot_retry: z.boolean().optional().describe('default false. When the finished route leaves "Slot Region" DRC errors (copper too close to a connector slot in a wired pad), clear ALL routing and route again up to twice with a keep-out at each place the DRC named (up to 3 router runs, each up to `minutes`; the result lists every route so a worse retry is visible). Hand-routed tracks are lost too (the checkpoint taken first restores them). Use on boards that were routed by this tool'), auto_keepouts: z.boolean().optional().describe('default true. Read the drilled holes and slots of pads that carry no net (connector pegs, unused pins) and keep copper 0.3 mm from them, so no coordinates need guessing. Needs extension 0.41.0; holes in pads that do carry a net are never blocked and are reported as skipped. false turns it off'), optimize: z.boolean().optional().describe('default true. false skips the tidy-up stage after the route is complete: about half the time, tracks less tidy (more bends); the DRC still decides'), threads: z.number().int().min(1).max(64).optional(), edge_mm: z.number().min(0.1).max(2).optional().describe('keep copper at least this far from the board outline, e.g. 0.3 (EasyEDA DRC wants 0.3 mm; the router file does not carry it). Do not use when pads sit closer than this to the edge'), planes: z.record(z.string(), z.string()).optional().describe('inner copper areas as layer -> net, e.g. {"Inner1":"GND","Inner2":"3V3"}. Required on 4+ layers: EasyEDA exports them as routing layers. {} routes on every layer'), passes: z.number().int().min(1).max(500).optional().describe('router passes, default 60'), minutes: z.number().int().min(1).max(60).optional().describe('time limit, default 20') },
  annotations: { destructiveHint: true },
}, async ({ export_only = false, planes, edge_mm, holes, keep_routed = false, slot_retry = false, slot_fence_mm = 0.6, auto_keepouts = true, optimize, threads, passes = 60, minutes = 20 }) => {
  try {
    // slot_retry clears ALL routing before its second route, which would throw away the tracks keep_routed is meant to keep
    if (keep_routed && slot_retry) throw new Error('keep_routed and slot_retry cannot be used together: the slot retry clears all routing, including the tracks you asked to keep. Run one, then the other; nothing was changed');
    routerCommand(process.env, 'in', 'out', passes); // fail fast when not set up, before touching anything
    const { source, document } = await call('pcb_document_source', {}, CHECK_MS);
    mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });
    const base = `${safeName(document?.uuid ?? 'pcb')}-before-freeroute-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    writeFileSync(join(BACKUP_DIR, `${base}.epcb`), source, { mode: 0o600 });
    prune(`${safeName(document?.uuid ?? 'pcb')}-`, '.epcb');
    saveState({ lastPcbCheckpoint: { at: new Date().toISOString(), file: `${base}.epcb`, doc: document?.uuid } });
    const { dsn: exported } = await call('pcb_export_dsn', {}, LONG_MS);
    if (!exported) throw new Error('EasyEDA returned no DSN file');
    const dsnFile = join(BACKUP_DIR, `${base}.dsn`);
    writeFileSync(dsnFile, exported, { mode: 0o600 });
    const inner = describeDsn(exported).layers.slice(1, -1).map(l => l.name);
    if (!export_only && !planes && inner.length) throw new Error(`nothing routed: EasyEDA exported ${inner.join(', ')} as routing layers, so the router would cut up any copper plane there. Pass planes, e.g. {"${inner[0]}":"GND"}, or planes {} to route on every layer.`);
    const fitted = fitClearance(addPlanes(exported, planes ?? {}));
    let auto = { keep: [], skipped: [] }, autoNote;
    if (auto_keepouts) {
      try { auto = selectHoleKeepouts((await call('pcb_hole_keepouts', {}, CHECK_MS)).holes); }
      catch (e) { autoNote = `slot keep-outs not read (${String(e.message).slice(0, 120)}); install extension 0.41.0 or pass holes by hand`; }
    }
    const shaped = keepFromHoles(edge_mm ? keepFromEdge(fitted, edge_mm) : fitted, [...(holes ?? []), ...auto.keep], edge_mm ?? 0.3);
    const protectedWiring = keep_routed ? protectWiring(shaped) : { text: shaped, kept: 0 };
    const dsn = protectedWiring.text;
    const keepouts = { fromUnnettedHoles: auto.keep.length, skippedNettedHoles: auto.skipped.length, ...(keep_routed ? { keptRouted: protectedWiring.kept } : {}), ...(autoNote ? { note: autoNote } : {}) };
    writeFileSync(dsnFile, dsn, { mode: 0o600 });
    if (export_only) return text(JSON.stringify({ exported: `${base}.dsn`, ...describeDsn(dsn), keepouts, check: 'Inner plane layers should not be plain signal layers, wires should be 0 on an unrouted board, and the boundary should match the outline.' }));
    const ses = await runRouter(dsnFile, join(BACKUP_DIR, `${base}.ses`), passes, minutes * 60000, process.env, { optimize, threads });
    // Routing takes minutes: make sure the same PCB is still the one being changed.
    const now = await call('pcb_document_info', {}, CHECK_MS);
    if (document?.uuid && now?.uuid !== document.uuid) throw new Error(`a different PCB is open now, nothing imported; the routed session is ${base}.ses`);
    invalidateDrc();
    const { imported } = await call('pcb_import_ses', { ses }, LONG_MS);
    if (!imported) throw new Error(`EasyEDA refused the session file ${base}.ses`);
    let fill = await call('pcb_rebuild_pours', {}, LONG_MS);
    let drc = await call('drc', {}, LONG_MS);
    if (Array.isArray(drc)) await recordDrc(drc);
    let verdict = judgeRoute(undefined, drc);
    // Slot errors in wired pads: fence the places the DRC named and route again (at most twice; the checkpoint above is the undo)
    const extra = [], rounds = [{ route: 1, verdict: verdict.verdict, violations: verdict.violations, unconnected: verdict.unconnectedAt?.length ?? 0 }];
    let cleared = false;
    try {
      for (let round = 1; slot_retry && round <= 2 && verdict.verdict !== 'clean'; round++) {
        const named = slotViolationPoints(drc);
        // a spot named again although it was fenced: the fence was too small, make it bigger (proven size was 0.6 mm on one board only)
        let grown = 0;
        for (const e of extra) if (named.some(p => Math.hypot(e.x_mm - p.x_mm, e.y_mm - p.y_mm) < 0.3 + e.hole_mm / 2) && e.hole_mm < 2) { e.hole_mm = Math.min(2, Math.round(e.hole_mm * 1.5 * 100) / 100); grown++; }
        const pts = named.filter(p => !extra.some(e => Math.hypot(e.x_mm - p.x_mm, e.y_mm - p.y_mm) < 0.3 + e.hole_mm / 2));
        if ((!pts.length && !grown) || (holes?.length ?? 0) + auto.keep.length + extra.length + pts.length > 100) break;
        const same = await call('pcb_document_info', {}, CHECK_MS);
        if (document?.uuid && same?.uuid !== document.uuid) throw new Error('a different PCB is open now, nothing cleared');
        extra.push(...pts.map(p => ({ ...p, hole_mm: slot_fence_mm })));
        await call('pcb_clear_routing', {}, LONG_MS);
        cleared = true;
        const again = await call('pcb_export_dsn', {}, LONG_MS);
        if (!again.dsn) throw new Error(`EasyEDA returned no DSN file for route ${round + 1}`);
        const fitted2 = fitClearance(addPlanes(again.dsn, planes ?? {}));
        const retryFile = join(BACKUP_DIR, `${base}-retry${round}.dsn`);
        writeFileSync(retryFile, keepFromHoles(edge_mm ? keepFromEdge(fitted2, edge_mm) : fitted2, [...(holes ?? []), ...auto.keep, ...extra], edge_mm ?? 0.3), { mode: 0o600 });
        const ses2 = await runRouter(retryFile, join(BACKUP_DIR, `${base}-retry${round}.ses`), passes, minutes * 60000, process.env, { optimize, threads });
        const now2 = await call('pcb_document_info', {}, CHECK_MS);
        if (document?.uuid && now2?.uuid !== document.uuid) throw new Error(`a different PCB is open now, nothing imported; the routed session is ${base}-retry${round}.ses`);
        invalidateDrc();
        if (!(await call('pcb_import_ses', { ses: ses2 }, LONG_MS)).imported) throw new Error(`EasyEDA refused the session file of route ${round + 1}`);
        cleared = false;
        fill = await call('pcb_rebuild_pours', {}, LONG_MS);
        drc = await call('drc', {}, LONG_MS);
        if (Array.isArray(drc)) await recordDrc(drc);
        verdict = judgeRoute(undefined, drc);
      rounds.push({ route: round + 1, verdict: verdict.verdict, violations: verdict.violations, unconnected: verdict.unconnectedAt?.length ?? 0 });
      }
    } catch (e) {
      if (cleared) e.message += ` The routing was cleared for the retry and not replaced: restore it with easyeda_pcb_restore_checkpoint file=${base}.epcb`;
      throw e;
    }
    // A retry is not always better (it can trade a slot error for an unrouted net): show every route so the person can choose the checkpoint
    if (extra.length) keepouts.slotRetry = { fencedPoints: extra.length, fenceMm: [...new Set(extra.map(e => e.hole_mm))].sort((x, y) => x - y), rounds };
    return text(JSON.stringify({ ...verdict, routerSaid: undefined, keepouts, fill, checkpoint: `${base}.epcb`, ...(verdict.verdict !== 'clean' ? { undo: `easyeda_pcb_restore_checkpoint file=${base}.epcb` } : {}) }));
  } catch (e) { return { ...text(e.message), isError: true }; }
});

// PCB undo point. Same idea as the schematic checkpoint; "restore" is in the hook matcher, so every restore is approved.
server.registerTool('easyeda_pcb_checkpoint', {
  description: "Save the whole open PCB (parts, tracks, vias, pours, design rules) to a checkpoint file before risky edits such as moving parts, re-routing or widening tracks. Returns the file name for easyeda_pcb_restore_checkpoint.",
  inputSchema: { label: z.string().optional().describe('short tag, e.g. "before-reroute"') },
  annotations: { readOnlyHint: true },
}, async ({ label }) => {
  try {
    const { source, document } = await call('pcb_document_source', {}, CHECK_MS);
    mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });
    const name = `${safeName(document?.uuid ?? 'pcb')}-${safeName(label ?? 'checkpoint')}-${new Date().toISOString().replace(/[:.]/g, '-')}.epcb`;
    writeFileSync(join(BACKUP_DIR, name), source, { mode: 0o600 });
    prune(`${safeName(document?.uuid ?? 'pcb')}-`, '.epcb');
    saveState({ lastPcbCheckpoint: { at: new Date().toISOString(), file: name, doc: document?.uuid } });
    return text(JSON.stringify({ file: name, dir: BACKUP_DIR, bytes: source.length }));
  } catch (e) { return { ...text(e.message), isError: true }; }
});
server.registerTool('easyeda_pcb_restore_checkpoint', {
  description: 'Replace the open PCB with a checkpoint from easyeda_pcb_checkpoint. Lists available PCB checkpoints when file is omitted. Rebuild the copper pours (easyeda_pcb_rebuild_pours) and run DRC afterwards.',
  inputSchema: { file: z.string().optional() },
  annotations: { destructiveHint: true },
}, async ({ file }) => {
  try {
    if (!file) return text(JSON.stringify({ dir: BACKUP_DIR, checkpoints: listBackups('.epcb') }));
    if (!validBackupName(file) || !file.endsWith('.epcb')) throw new Error('invalid checkpoint name');
    const source = readFileSync(join(BACKUP_DIR, file), 'utf8');
    const expectUuid = await assertSameDocument(file, 'pcb_document_source');
    invalidateDrc();
    return text(JSON.stringify(await call('pcb_set_document_source', { source, expectUuid }, CHECK_MS)));
  } catch (e) { return { ...text(e.message), isError: true }; }
});

// Design rules: back up before every change, so a bad rule write can be undone (the API overwrites everything).
server.registerTool('easyeda_pcb_set_net_width', {
  description: 'Give nets a wider track width as an EasyEDA design rule (so the autorouter routes them that wide). Adds/updates a Track profile and points the nets at it. Backs up the previous rules first; undo with easyeda_pcb_restore_design_rules. Existing tracks keep their width until re-routed.',
  inputSchema: {
    nets: z.array(z.string()).min(1).max(100),
    width_mm: z.number().min(0.15).max(2.5),
    min_mm: z.number().min(0.127).max(2.5).optional().describe('narrowest the router may go; default = width_mm'),
    profile: z.string().regex(/^[\w-]{1,32}$/).default('Power'),
  },
  annotations: { destructiveHint: false },
}, async (args) => {
  try {
    // Back up BEFORE the change: if EasyEDA takes the profile but refuses the net rules, the backup must already exist.
    const snapshot = await call('pcb_rules_snapshot', {}, CHECK_MS);
    if (!snapshot?.config || !Array.isArray(snapshot?.netRules)) throw new Error('could not read the current design rules, so nothing was changed (update the Claude Bridge extension?)');
    mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });
    const file = `rules-${safeName(args.profile ?? 'Power')}-${new Date().toISOString().replace(/[:.]/g, '-')}.rules.json`;
    // F-13: the backup names the PCB it came from, so it is never put back onto another board
    let pcb; try { pcb = await docUuid('pcb'); } catch { pcb = undefined; }
    writeFileSync(join(BACKUP_DIR, file), JSON.stringify({ pcb, snapshot }), { mode: 0o600 });
    prune(`rules-${safeName(args.profile ?? 'Power')}-`, '.rules.json');
    invalidateDrc();
    const { before, ...result } = await call('pcb_set_net_width', args, CHECK_MS);
    // tracks drawn before the rule keep their width and now break it (15 DRC errors seen live 2026-12-06): say so at once
    let warning;
    try {
      const all = await call('pcb_nearby', { x_mm: 0, y_mm: 0, radius_mm: 2000 }, LONG_MS);
      const narrow = (args.nets ?? []).filter(n => (all?.tracks ?? []).some(t => t.net === n && Number(t.width_mm) + 1e-6 < (args.min_mm ?? args.width_mm)));
      if (narrow.length) warning = `already routed narrower than the new rule: ${narrow.join(', ')}. DRC reports them until they are re-routed (easyeda_pcb_delete_tracks for those nets, then easyeda_pcb_route_checked with nets)`;
    } catch { /* the rule itself was set; the warning is a convenience */ }
    return text(JSON.stringify({ ...result, backup: file, ...(warning ? { warning } : {}) }));
  } catch (e) { return { ...text(e.message), isError: true }; }
});
// "restore" is in the hook matcher, so the user approves it.
server.registerTool('easyeda_pcb_restore_design_rules', {
  description: 'Put back PCB design rules saved by easyeda_pcb_set_net_width. Lists backups when file is omitted.',
  inputSchema: { file: z.string().optional() },
  annotations: { destructiveHint: true },
}, async ({ file }) => {
  try {
    if (!file) return text(JSON.stringify({ dir: BACKUP_DIR, backups: listBackups('.rules.json') }));
    if (!validBackupName(file) || !file.endsWith('.rules.json')) throw new Error('invalid backup name');
    const raw = JSON.parse(readFileSync(join(BACKUP_DIR, file), 'utf8'));
    // new backups are {pcb, snapshot}; older ones are the bare snapshot (no board recorded)
    const saved = raw?.snapshot ?? raw;
    if (raw?.pcb) {
      const now = await docUuid('pcb');
      if (now !== raw.pcb) throw new Error(`that backup belongs to another PCB (${raw.pcb}); the open PCB is ${now}, so nothing was changed`);
    }
    invalidateDrc();
    return text(JSON.stringify(await call('pcb_restore_design_rules', { saved }, CHECK_MS)));
  } catch (e) { return { ...text(e.message), isError: true }; }
});

// Returns a real image block so Claude sees the canvas, not a base64 string.
server.registerTool('easyeda_canvas_image', {
  description: 'Screenshot of the focused EasyEDA canvas as an image. fit:true zooms to show everything; or give a schematic region (left,right,top,bottom in pin-coordinate units) to look at one area.',
  inputSchema: { fit: z.boolean().optional(), left: z.number().optional(), right: z.number().optional(), top: z.number().optional(), bottom: z.number().optional() },
  annotations: { readOnlyHint: true },
}, async (args) => {
  try {
    if (args.left !== undefined && [args.right, args.top, args.bottom].some(v => v === undefined)) throw new Error('give all four of left, right, top, bottom');
    const { mimeType, data, regionApplied } = await readOnce('canvas_image', args, TIMEOUT_MS);
    const note = args.left !== undefined && regionApplied === false ? [{ type: 'text', text: 'Region ignored: EasyEDA 4.1 cannot zoom the screenshot to a region; this is the whole sheet.' }] : [];
    return { content: [{ type: 'image', mimeType, data }, ...note] };
  } catch (e) {
    return { ...text(e.message), isError: true };
  }
});

server.registerTool('easyeda_bridge_status', { description: 'Check whether EasyEDA Pro is connected to Claude, and which Claude Bridge extension version is running. Call this first.', annotations: { readOnlyHint: true } }, async () => {
  if (listenError) return text(`error: ${listenError}`);
  if (!sock && transportMode() !== 'bridge' && await cliUsable()) {
    // No extension needed: the editor's own command line runs our fixed handlers (task #83).
    const ping = await call('ping', {}, 8000).then(r => r, e => ({ version: `not answering (${e.message.slice(0, 80)})` }));
    return text(`connected through the EasyEDA command line (no extension, no pairing): EasyEDA ${ping?.eda ?? '?'}, handlers ${ping?.version}, server ${SERVER_VERSION}`);
  }
  if (!sock) {
    const last = lastRejection ? ` Last connection attempt was rejected (${lastRejection.reason}, ${lastRejection.at}).` : '';
    const port = PORT !== PORTS[0] || PORT !== 52741 ? ` This session listens on port ${PORT} (the first port was taken by another session): in EasyEDA choose Claude > Choose Port and pick ${PORT}.` : ' If you picked another port in EasyEDA (Claude > Choose Port) for a second session, set it back to 52741.';
    return text(`${OFFLINE} When EasyEDA asks for the pairing code, enter: ${PAIR_DISPLAY} (stored in ${PAIR_FILE}; delete that file and restart to get a new code).${port}${last}`);
  }
  // Report the extension build so a stale install is visible (builds before 0.5.8 answer ping without a version).
  const ping = await call('ping', {}, 3000).then(r => r, e => ({ version: e.timedOut ? 'not answering' : 'older than 0.5.8' }));
  const v = ping?.version ?? 'older than 0.5.8';
  const eda = ping?.eda ? `, EasyEDA ${ping.eda}` : '';
  saveState({ versions: { extension: v, server: SERVER_VERSION, easyeda: ping?.eda } });
  if (typeof ping?.version === 'string') extensionVersion = ping.version;
  if (olderThan(extensionVersion, MIN_EXTENSION)) return text(`connected, but the extension is too old: ${TOO_OLD()}`);
  return text(`connected (extension ${v}, server ${SERVER_VERSION}${eda}, port ${PORT})`);
});

await server.connect(new StdioServerTransport());
