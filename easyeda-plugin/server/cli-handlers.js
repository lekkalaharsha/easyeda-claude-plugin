"use strict";
var __ext = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // ../extension/src/index.ts
  var index_exports = {};
  __export(index_exports, {
    HANDLERS: () => HANDLERS,
    activate: () => activate,
    choosePort: () => choosePort,
    connect: () => connect,
    csvSafe: () => csvSafe,
    disconnect: () => disconnect,
    resetPairing: () => resetPairing,
    settleCheck: () => settleCheck
  });

  // ../extension/extension.json
  var extension_default = {
    name: "claude-bridge",
    uuid: "6fcaf6df69c5f4eb57138f601c06641c",
    displayName: "Claude Bridge",
    description: "Connects EasyEDA Pro to Claude Code over a paired local WebSocket (127.0.0.1) so Claude can read and edit your schematic and PCB, run ERC/DRC and export fab files.",
    version: "0.47.0",
    publisher: "easyeda-claude",
    engines: {
      eda: "^3.2.0"
    },
    license: "Apache-2.0",
    repository: {
      type: "extension-store",
      url: ""
    },
    categories: "Other",
    keywords: [
      "AI",
      "Claude",
      "MCP"
    ],
    images: {
      logo: "./images/logo.png"
    },
    homepage: "",
    bugs: "",
    activationEvents: {},
    entry: "./dist/index",
    dependentExtensions: {},
    headerMenus: {
      home: [
        {
          id: "claude-home",
          title: "Claude",
          menuItems: [
            {
              id: "connect",
              title: "Connect",
              registerFn: "connect"
            },
            {
              id: "disconnect",
              title: "Disconnect",
              registerFn: "disconnect"
            },
            {
              id: "reset-pairing",
              title: "Reset Pairing Code",
              registerFn: "resetPairing"
            },
            {
              id: "choose-port",
              title: "Choose Port",
              registerFn: "choosePort"
            }
          ]
        }
      ],
      sch: [
        {
          id: "claude-sch",
          title: "Claude",
          menuItems: [
            {
              id: "connect",
              title: "Connect",
              registerFn: "connect"
            },
            {
              id: "disconnect",
              title: "Disconnect",
              registerFn: "disconnect"
            },
            {
              id: "reset-pairing",
              title: "Reset Pairing Code",
              registerFn: "resetPairing"
            },
            {
              id: "choose-port",
              title: "Choose Port",
              registerFn: "choosePort"
            }
          ]
        }
      ],
      pcb: [
        {
          id: "claude-pcb",
          title: "Claude",
          menuItems: [
            {
              id: "connect",
              title: "Connect",
              registerFn: "connect"
            },
            {
              id: "disconnect",
              title: "Disconnect",
              registerFn: "disconnect"
            },
            {
              id: "reset-pairing",
              title: "Reset Pairing Code",
              registerFn: "resetPairing"
            },
            {
              id: "choose-port",
              title: "Choose Port",
              registerFn: "choosePort"
            }
          ]
        }
      ]
    }
  };

  // ../extension/src/parse.ts
  function parseProtelNets(netlist) {
    const nets = [];
    let block = null;
    for (const line of netlist.split(/\r?\n/).map((s) => s.trim())) {
      if (line === "(") {
        block = [];
      } else if (line === ")" && block) {
        const [net, ...pins] = block;
        if (net)
          nets.push({ net, pins });
        block = null;
      } else if (block && line) {
        block.push(line);
      }
    }
    return nets;
  }
  function buildNets(pins, wires) {
    const parent = /* @__PURE__ */ new Map();
    const find = (k) => {
      if (!parent.has(k))
        parent.set(k, k);
      let r = k;
      while (parent.get(r) !== r) r = parent.get(r);
      parent.set(k, r);
      return r;
    };
    const union = (a, b) => void parent.set(find(a), find(b));
    const key = (x, y) => `${Math.round(x * 100) / 100},${Math.round(y * 100) / 100}`;
    const segs = [];
    const vertices = /* @__PURE__ */ new Set();
    const ends = [];
    const names = /* @__PURE__ */ new Map();
    const nameAt = (name, k) => {
      if (!name)
        return;
      const other = names.get(name);
      other ? union(k, other) : names.set(name, k);
    };
    for (const w of wires) {
      const flat = !Array.isArray(w.line[0]);
      const wireSegs = [];
      if (flat) {
        const l = w.line;
        for (let i = 0; i + 3 < l.length; i += 4) wireSegs.push([l[i], l[i + 1], l[i + 2], l[i + 3]]);
      } else {
        for (const p of w.line) {
          for (let i = 0; i + 3 < p.length; i += 2) wireSegs.push([p[i], p[i + 1], p[i + 2], p[i + 3]]);
        }
      }
      for (const [x1, y1, x2, y2] of wireSegs) {
        segs.push([x1, y1, x2, y2]);
        vertices.add(key(x1, y1)).add(key(x2, y2));
        union(key(x1, y1), key(x2, y2));
        ends.push([x1, y1], [x2, y2]);
      }
      if (wireSegs.length)
        nameAt(w.net, key(wireSegs[0][0], wireSegs[0][1]));
    }
    const onSeg = (x, y, [x1, y1, x2, y2]) => Math.abs((x2 - x1) * (y - y1) - (y2 - y1) * (x - x1)) < 0.01 * Math.hypot(x2 - x1, y2 - y1) && x >= Math.min(x1, x2) - 0.01 && x <= Math.max(x1, x2) + 0.01 && y >= Math.min(y1, y2) - 0.01 && y <= Math.max(y1, y2) + 0.01;
    const touched = /* @__PURE__ */ new Set();
    const attach = (x, y) => {
      const k = key(x, y);
      find(k);
      for (const s of segs) {
        if (onSeg(x, y, s)) {
          union(k, key(s[0], s[1]));
          touched.add(k);
        }
      }
    };
    for (const [x, y] of ends) attach(x, y);
    const ncPoints = /* @__PURE__ */ new Set();
    const links = /* @__PURE__ */ new Map();
    for (const p of pins) {
      if (p.noConnect) {
        ncPoints.add(key(p.x, p.y));
        continue;
      }
      const k = key(p.x, p.y);
      find(k);
      if (vertices.has(k))
        touched.add(k);
      nameAt(p.flagNet, k);
      if (p.link) {
        const other = links.get(p.link);
        other ? union(key(p.x, p.y), other) : links.set(p.link, key(p.x, p.y));
      }
    }
    const atPoint = /* @__PURE__ */ new Map();
    for (const p of pins) {
      if (!p.noConnect)
        atPoint.set(key(p.x, p.y), (atPoint.get(key(p.x, p.y)) ?? 0) + 1);
    }
    const rootName = /* @__PURE__ */ new Map();
    for (const [name, k] of names) rootName.set(find(k), name);
    const groups = /* @__PURE__ */ new Map();
    const unconnected = [];
    for (const p of pins) {
      const k = key(p.x, p.y);
      if (p.flagNet || p.link || p.noConnect || ncPoints.has(k))
        continue;
      if (!touched.has(k) && (atPoint.get(k) ?? 0) < 2) {
        unconnected.push(p.ref);
        continue;
      }
      const r = find(k);
      groups.set(r, [...groups.get(r) ?? [], p.ref]);
    }
    let n = 0;
    const nets = [...groups].map(([r, refs]) => ({ net: rootName.get(r) ?? `N$${++n}`, pins: refs }));
    return { nets, unconnected };
  }
  function flattenDrc(tree) {
    const out = [];
    const seen = /* @__PURE__ */ new Set();
    const walk = (node) => {
      if (!node || typeof node !== "object" || seen.has(node))
        return;
      seen.add(node);
      const n = node;
      if (!Array.isArray(node) && typeof n.rule === "string") {
        out.push(node);
        return;
      }
      if (!Array.isArray(node) && typeof n.ruleName === "string") {
        out.push({ type: n.errorType, rule: n.ruleName, objects: [n.obj1?.typeName, n.obj2?.typeName].filter(Boolean), explanation: n.explanation?.str });
        return;
      }
      for (const key of Object.getOwnPropertyNames(node))
        walk(node[key]);
    };
    walk(tree);
    return out;
  }
  function mergePages(pages) {
    const byName = /* @__PURE__ */ new Map();
    for (const { page, nets } of pages) {
      for (const { net, pins } of nets) {
        const name = net.startsWith("N$") && pages.length > 1 ? `${page}/${net}` : net;
        byName.set(name, [...byName.get(name) ?? [], ...pins]);
      }
    }
    return { nets: [...byName].map(([net, pins]) => ({ net, pins })), unconnected: pages.flatMap((p) => p.unconnected) };
  }
  function stubEnd(pin, pins, len) {
    const xs = pins.map((p) => p.x);
    const ys = pins.map((p) => p.y);
    const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    if (pins.length > 1 && minX === maxX)
      return [pin.x - len, pin.y];
    if (pins.length > 1 && minY === maxY && minX !== maxX && pin.x !== minX && pin.x !== maxX)
      return [pin.x, pin.y + len];
    if (pin.x === minX)
      return [pin.x - len, pin.y];
    if (pin.x === maxX)
      return [pin.x + len, pin.y];
    if (pin.y === minY)
      return [pin.x, pin.y - len];
    return [pin.x, pin.y + len];
  }
  function staggeredStubEnd(pin, pins, occupied, len) {
    const near = (x, y) => [...occupied].some((k) => {
      const [ox, oy] = k.split(",").map(Number);
      return (ox !== x || oy !== y) && Math.abs(ox - x) < 25 && Math.abs(oy - y) < 25;
    });
    let end = stubEnd(pin, pins, len);
    for (let step = 1; step <= 3 && near(end[0], end[1]); step++)
      end = stubEnd(pin, pins, len + 40 * step);
    return end;
  }
  function labelKind(net) {
    if (/^[ADP]?GND\w*$/i.test(net) || /^VSS/i.test(net))
      return "ground";
    if (/^(?:VBUS|VCC|VDD|VIN|VBAT|BATT|\+?\d+V\d*)/i.test(net) && !/SENSE|ADC|DIV|_EN$|PG$|PGOOD|DET/i.test(net))
      return "power";
    return "port";
  }
  function portRotation(pin, end) {
    if (end.x < pin.x)
      return 180;
    if (end.x > pin.x)
      return 0;
    return end.y > pin.y ? 90 : 270;
  }
  function pourLayerId(layer) {
    const id = { top: 1, bottom: 2, inner1: 15, inner2: 16 }[String(layer)];
    if (!id)
      throw new Error(`unknown copper layer "${String(layer)}": use top, bottom, inner1 or inner2`);
    return id;
  }
  function deletableKind(id, sets) {
    return Object.keys(sets).find((k) => sets[k].has(id));
  }
  var SHEET_SIZES = { A4: [1170, 825], A3: [1654, 1169], A2: [2339, 1654], A1: [3311, 2339] };
  function setSheetSize(source, size) {
    const dims = SHEET_SIZES[size];
    if (!dims)
      throw new Error(`unknown sheet size ${size}; known: ${Object.keys(SHEET_SIZES).join(", ")}`);
    const lines = source.split("\n");
    const head = (l) => {
      const i = l.indexOf("||");
      if (i < 0)
        return void 0;
      try {
        return JSON.parse(l.slice(0, i));
      } catch {
        return void 0;
      }
    };
    let ticket = Math.max(0, ...lines.map((l) => head(l)?.ticket ?? 0));
    const sizeAttr = lines.find((l) => l.includes('"key":"Page Size"'));
    const sheetId = sizeAttr?.match(/"parentId":"([^"]+)"/)?.[1];
    if (!sheetId)
      throw new Error("no sheet frame with a Page Size attribute on this page");
    const want = { "Page Size": size, "Width": String(dims[0]), "Height": String(dims[1]) };
    const changed = [];
    const out = lines.map((l) => {
      if (!l.includes(`"parentId":"${sheetId}"`))
        return l;
      const i = l.indexOf("||");
      const h = head(l);
      const raw = l.slice(i + 2).replace(/\|\s*$/, "");
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        return l;
      }
      if (!body.key || !(body.key in want))
        return l;
      changed.push(`${body.key}: ${String(body.value)} -> ${want[body.key]}`);
      body.value = want[body.key];
      return `${JSON.stringify({ ...h, ticket: ++ticket })}||${JSON.stringify(body)}|`;
    });
    if (changed.length !== 3)
      throw new Error(`expected Page Size, Width and Height on the sheet frame, found ${changed.length}`);
    return { source: out.join("\n"), changed };
  }
  function lcscOf(item) {
    const it = item;
    for (const v of [it?.supplierId, ...Object.values(it?.otherProperty ?? {})]) {
      if (typeof v === "string" && /^C\d+$/i.test(v.trim()))
        return v.trim().toUpperCase();
    }
    return void 0;
  }
  function matchLcsc(devices, ids) {
    const out = /* @__PURE__ */ new Map();
    for (const d of devices) {
      const id = lcscOf(d);
      if (id && ids.includes(id) && !out.has(id))
        out.set(id, d);
    }
    return out;
  }
  var SHA256_K = [
    1116352408,
    1899447441,
    3049323471,
    3921009573,
    961987163,
    1508970993,
    2453635748,
    2870763221,
    3624381080,
    310598401,
    607225278,
    1426881987,
    1925078388,
    2162078206,
    2614888103,
    3248222580,
    3835390401,
    4022224774,
    264347078,
    604807628,
    770255983,
    1249150122,
    1555081692,
    1996064986,
    2554220882,
    2821834349,
    2952996808,
    3210313671,
    3336571891,
    3584528711,
    113926993,
    338241895,
    666307205,
    773529912,
    1294757372,
    1396182291,
    1695183700,
    1986661051,
    2177026350,
    2456956037,
    2730485921,
    2820302411,
    3259730800,
    3345764771,
    3516065817,
    3600352804,
    4094571909,
    275423344,
    430227734,
    506948616,
    659060556,
    883997877,
    958139571,
    1322822218,
    1537002063,
    1747873779,
    1955562222,
    2024104815,
    2227730452,
    2361852424,
    2428436474,
    2756734187,
    3204031479,
    3329325298
  ];
  var ror = (x, n) => x >>> n | x << 32 - n;
  function sha256(data) {
    const padded = new Uint8Array(data.length + 9 + 63 >> 6 << 6);
    padded.set(data);
    padded[data.length] = 128;
    const view = new DataView(padded.buffer);
    const bits = data.length * 8;
    view.setUint32(padded.length - 8, Math.floor(bits / 4294967296));
    view.setUint32(padded.length - 4, bits >>> 0);
    const h = [1779033703, 3144134277, 1013904242, 2773480762, 1359893119, 2600822924, 528734635, 1541459225];
    const w = new Uint32Array(64);
    for (let off = 0; off < padded.length; off += 64) {
      for (let i = 0; i < 16; i++)
        w[i] = view.getUint32(off + i * 4);
      for (let i = 16; i < 64; i++) {
        const s0 = ror(w[i - 15], 7) ^ ror(w[i - 15], 18) ^ w[i - 15] >>> 3;
        const s1 = ror(w[i - 2], 17) ^ ror(w[i - 2], 19) ^ w[i - 2] >>> 10;
        w[i] = w[i - 16] + s0 + w[i - 7] + s1 >>> 0;
      }
      let [a, b, c, d, e, f, g, k] = h;
      for (let i = 0; i < 64; i++) {
        const t1 = k + (ror(e, 6) ^ ror(e, 11) ^ ror(e, 25)) + (e & f ^ ~e & g) + SHA256_K[i] + w[i] >>> 0;
        const t2 = (ror(a, 2) ^ ror(a, 13) ^ ror(a, 22)) + (a & b ^ a & c ^ b & c) >>> 0;
        k = g;
        g = f;
        f = e;
        e = d + t1 >>> 0;
        d = c;
        c = b;
        b = a;
        a = t1 + t2 >>> 0;
      }
      h[0] = h[0] + a >>> 0;
      h[1] = h[1] + b >>> 0;
      h[2] = h[2] + c >>> 0;
      h[3] = h[3] + d >>> 0;
      h[4] = h[4] + e >>> 0;
      h[5] = h[5] + f >>> 0;
      h[6] = h[6] + g >>> 0;
      h[7] = h[7] + k >>> 0;
    }
    const out = new Uint8Array(32);
    const ov = new DataView(out.buffer);
    h.forEach((v, i) => ov.setUint32(i * 4, v));
    return out;
  }
  function utf8(s) {
    if (typeof TextEncoder !== "undefined")
      return new TextEncoder().encode(s);
    const out = [];
    for (const ch of s) {
      const c = ch.codePointAt(0);
      if (c < 128)
        out.push(c);
      else if (c < 2048)
        out.push(192 | c >> 6, 128 | c & 63);
      else if (c < 65536)
        out.push(224 | c >> 12, 128 | c >> 6 & 63, 128 | c & 63);
      else out.push(240 | c >> 18, 128 | c >> 12 & 63, 128 | c >> 6 & 63, 128 | c & 63);
    }
    return new Uint8Array(out);
  }
  function hmacSha256Hex(key, message) {
    let k = utf8(key);
    if (k.length > 64)
      k = sha256(k);
    const block = new Uint8Array(64);
    block.set(k);
    const msg = utf8(message);
    const inner = new Uint8Array(64 + msg.length);
    const outer = new Uint8Array(64 + 32);
    for (let i = 0; i < 64; i++) {
      inner[i] = block[i] ^ 54;
      outer[i] = block[i] ^ 92;
    }
    inner.set(msg, 64);
    outer.set(sha256(inner), 64);
    return [...sha256(outer)].map((x) => x.toString(16).padStart(2, "0")).join("");
  }
  var normalizePairingCode = (s) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  function retryDecision(s, now, staleMs = 32e3, handshakeMs = 15e3) {
    if (s.verified && now - s.lastSeen < staleMs)
      return "wait";
    if (s.prompting)
      return "wait";
    if (!s.verified && s.helloAt && now - s.helloAt < handshakeMs)
      return "wait";
    return "reconnect";
  }

  // ../extension/src/index.ts
  async function lookupLcsc(ids) {
    const batch = await eda.lib_Device.getByLcscIds(ids, void 0, true) ?? [];
    const found = matchLcsc(batch, ids);
    for (const id of ids) {
      if (found.has(id))
        continue;
      const one = await eda.lib_Device.getByLcscIds([id], void 0, true) ?? [];
      if (one.length === 1)
        found.set(id, one[0]);
    }
    const first = batch[0];
    return { found, returned: batch.length, sample: first ? [...Object.keys(first), ...Object.keys(first.otherProperty ?? {}).map((k) => `otherProperty.${k}`)] : void 0 };
  }
  var WS_ID = "claude-bridge";
  var PORT_KEY = "bridgePort";
  var BRIDGE_PORTS = [52741, 52742, 52743, 52744];
  function serverUrl() {
    let p = 52741;
    try {
      const stored = Number(eda.sys_Storage.getExtensionUserConfig(PORT_KEY));
      if (BRIDGE_PORTS.includes(stored))
        p = stored;
    } catch {
    }
    return `ws://127.0.0.1:${p}`;
  }
  var positiveCount = (v, depth = 0) => depth < 6 && v != null && typeof v === "object" && Object.entries(v).some(([k, x]) => /count|total/i.test(k) && Number(x) > 0 || positiveCount(x, depth + 1));
  function settleCheck(tree, items, label) {
    if (!items.length && !Array.isArray(tree) && positiveCount(tree))
      throw new Error(`EasyEDA ${label} reported problems in a format this plugin cannot read; not reporting it as clean. Open the ${label} panel in EasyEDA.`);
  }
  var csvSafe = (v) => {
    const t = String(v ?? "");
    return /^[=+\-@\t\r]/.test(t) && !/^[+-]?\d+(\.\d+)?$/.test(t) ? `'${t}` : t;
  };
  var HANDLERS = {
    // liveness + which build is installed + the EasyEDA version (getEditorCurrentVersion exists from 3.2.176)
    ping: async () => {
      let edaVersion;
      try {
        edaVersion = eda.sys_Environment.getEditorCurrentVersion();
      } catch {
      }
      return { pong: true, version: extension_default.version, eda: edaVersion };
    },
    project_info: async () => eda.dmt_Project.getCurrentProjectInfo(),
    // A new, EMPTY project (task: end-to-end runs in a fresh project). It is not opened and nothing in the open project changes; EasyEDA lists it in
    // the project tree. Documents inside it need project_open first.
    project_create: async (p) => {
      const name = String(p.name ?? "").trim().slice(0, 60);
      if (!name)
        throw new Error("give the project a name");
      const uuid = await eda.dmt_Project.createProject(name);
      if (!uuid)
        throw new Error("EasyEDA could not create the project");
      return { projectUuid: uuid, name, note: "empty and not opened: use easyeda_project_open to work in it (that discards unsaved changes of the project open now)" };
    },
    // Open another project, which DISCARDS unsaved changes in the one open now (EasyEDA's own warning). With init, also create its board,
    // schematic, first page and PCB so the schematic and PCB tools can start.
    project_open: async (p) => {
      const uuid = String(p.projectUuid ?? "");
      if (!uuid)
        throw new Error("give the project uuid");
      if (!await eda.dmt_Project.openProject(uuid))
        throw new Error("EasyEDA could not open that project");
      const ready = eda.dmt_Project;
      if (typeof ready.waitForReady === "function")
        await ready.waitForReady(uuid, 3e4);
      if (p.init !== true)
        return { opened: uuid };
      let boards = [];
      for (let i = 0; i < 16 && !boards.length; i++) {
        boards = await eda.dmt_Board.getAllBoardsInfo?.() ?? [];
        if (!boards.length)
          await new Promise((r) => setTimeout(r, 500));
      }
      if (boards.length > 0)
        return { opened: uuid, boards: boards.map((b) => b.name), note: "the project already has a board; nothing was created" };
      const sch = await eda.dmt_Schematic.createSchematic();
      const pcb = await eda.dmt_Pcb.createPcb();
      if (!sch || !pcb)
        throw new Error("the project is open but EasyEDA could not create its schematic or PCB");
      const board = await eda.dmt_Board.createBoard(sch, pcb);
      const page = await eda.dmt_Schematic.createSchematicPage(sch);
      if (typeof ready.waitForReady === "function")
        await ready.waitForReady(uuid, 3e4);
      return { opened: uuid, board, schematic: sch, schematicPage: page, pcb };
    },
    // The FOCUSED document, without switching tabs: schematic write tools act on whatever page is focused, so the
    // server's checkpoint check must look at exactly that one.
    document_info: async () => {
      const d = await eda.dmt_SelectControl.getCurrentDocumentInfo();
      return { uuid: d?.documentType === 1 ? d.uuid : void 0, documentType: d?.documentType };
    },
    // Brings the schematic (first page, or `page` by uuid) or the PCB to the front and leaves it there: schematic edits
    // fail while the PCB tab is in front, and Claude had no way to change that (gap G30).
    switch_document: async (p) => {
      const want = p.kind === "pcb" ? 3 : 1;
      if (p.board !== void 0) {
        chosenBoard = "";
        const names = (await projectDocs()).boards;
        if (!names.includes(String(p.board)))
          throw new Error(`no board "${String(p.board)}" in this project (boards: ${names.join(", ") || "none"})`);
        chosenBoard = String(p.board);
      }
      const { pages, pcb, boards, board } = await projectDocs();
      const uuid = want === 3 ? pcb : p.page ? pages.find((x) => x.uuid === String(p.page))?.uuid : pages[0]?.uuid;
      if (!uuid)
        throw new Error(want === 3 ? "This project has no PCB yet: Design > Convert to PCB first." : p.page ? `No schematic page ${String(p.page)} in this project.` : "This project has no schematic.");
      const now = await eda.dmt_SelectControl.getCurrentDocumentInfo();
      if (now?.documentType !== want || now?.uuid !== uuid)
        await open(uuid, want);
      const d = await eda.dmt_SelectControl.getCurrentDocumentInfo();
      return { documentType: d?.documentType, uuid: d?.uuid, pages: pages.map((x) => ({ uuid: x.uuid, name: x.name })), pcb, board, boards };
    },
    // Swap the library device of a placed part for another one by LCSC number, keeping its place and wires (gaps G20, G34).
    // EasyEDA decides whether the swap is allowed (same pins within its tolerance) and changes nothing when it says no.
    replace_part: (p) => inDoc("sch", async () => {
      const lcsc = String(p.lcsc);
      const dev = (await lookupLcsc([lcsc])).found.get(lcsc);
      if (!dev?.libraryUuid || !dev.name)
        throw new Error(`${lcsc} was not found in the EasyEDA library (offline mode, or not a library part): nothing was changed`);
      const hits = (await eda.sch_PrimitiveComponent.getAll(void 0, false)).filter((c) => c.getState_ComponentType() === "part" && c.getState_Designator() === String(p.designator));
      if (hits.length !== 1)
        throw new Error(hits.length ? `${String(p.designator)} is a multi-part symbol (${hits.length} parts): replace it by hand` : `no part ${String(p.designator)} on the open page`);
      const now = await eda.dmt_SelectControl.getCurrentDocumentInfo();
      const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
      const page = pages.find((x) => x.uuid === now?.uuid);
      const schematic = (await eda.dmt_Schematic.getAllSchematicsInfo()).find((x) => x.uuid === page?.parentSchematicUuid);
      if (!page || !schematic)
        throw new Error("cannot tell which schematic page is open");
      const api = eda.sch_SourcePrimitiveComponent;
      if (typeof api?.replace !== "function")
        throw new Error("this EasyEDA is older than 4.1.83 and has no replace-part call");
      const project = await eda.dmt_Project.getCurrentProjectInfo();
      const res = await api.replace({ projectId: project?.uuid, schematicName: schematic.name, pageName: page.name, primitiveId: hits[0].getState_PrimitiveId(), libraryUuid: dev.libraryUuid, name: dev.name });
      if (!res?.ok)
        throw new Error(`EasyEDA refused the replacement (${res?.error?.code ?? "unknown"}): ${res?.error?.message ?? ""}`.trim());
      return { replaced: true, designator: String(p.designator), lcsc, device: dev.name, result: res.value };
    }),
    // currentPage: only the open page (easyeda_schematic_delete_all must not reach other pages).
    components: async (p) => (await eda.sch_PrimitiveComponent.getAll(void 0, p.currentPage !== true)).map((c) => ({
      primitiveId: c.getState_PrimitiveId(),
      componentType: c.getState_ComponentType(),
      designator: c.getState_Designator(),
      name: c.getState_Name(),
      footprint: c.getState_Footprint(),
      manufacturer: c.getState_Manufacturer(),
      manufacturerId: c.getState_ManufacturerId(),
      supplier: c.getState_Supplier(),
      supplierId: c.getState_SupplierId(),
      addIntoBom: c.getState_AddIntoBom(),
      x: c.getState_X(),
      y: c.getState_Y(),
      rotation: c.getState_Rotation(),
      otherProperty: c.getState_OtherProperty()
    })),
    // getAllNets() only sees wires and returns [] for net-flag-only designs; the netlist has every pin.
    nets: async (params) => {
      const raw = await inDoc("sch", () => eda.sch_Netlist.getNetlist("Protel2")).catch(() => "");
      const parsed = raw ? parseProtelNets(raw) : [];
      if (parsed.length)
        return parsed;
      const prev = await eda.dmt_SelectControl.getCurrentDocumentInfo();
      const { pages } = await projectDocs();
      const perPage = [];
      const debug = [];
      try {
        for (const page of pages) {
          await open(page.uuid);
          const pins = [];
          for (const c of await eda.sch_PrimitiveComponent.getAll(void 0, false)) {
            const type = String(c.getState_ComponentType());
            const isNet = type === "netflag" || type === "netport" || type === "offPageConnector";
            if (!isNet && type !== "part" && type !== "block_symbol" && type !== "short_symbol" && type !== "nonElectrical_symbol")
              continue;
            const flagNet = isNet ? String(c.getState_OtherProperty()?.["Global Net Name"] || c.getState_Name() || "") || void 0 : void 0;
            for (const p of await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId()) ?? []) {
              pins.push({
                ref: `${c.getState_Designator() || flagNet || type}-${p.getState_PinNumber()}`,
                x: p.getState_X(),
                y: p.getState_Y(),
                flagNet,
                link: type === "short_symbol" ? c.getState_PrimitiveId() : void 0,
                noConnect: type === "nonElectrical_symbol" || void 0
              });
            }
          }
          const wires = (await eda.sch_PrimitiveWire.getAll()).map((w) => ({ id: w.getState_PrimitiveId(), line: w.getState_Line(), net: w.getState_Net() }));
          perPage.push({ page: page.name ?? page.uuid, ...buildNets(pins, wires) });
          if (params.debug)
            debug.push({ page: page.name ?? page.uuid, pins, wires });
        }
      } finally {
        if (prev?.tabId)
          await eda.dmt_EditorControl.activateDocument(prev.tabId).catch(() => {
          });
      }
      return { source: "geometry", ...mergePages(perPage), ...params.debug ? { debug } : {} };
    },
    erc: async () => inDoc("sch", async () => {
      const tree = await eda.sch_Drc.check(true, false, true);
      if (tree == null || typeof tree !== "object")
        throw new Error(`EasyEDA ERC returned no result (${describeError(tree)}); not reporting it as clean`);
      const items = flattenDrc(tree);
      settleCheck(tree, items, "ERC");
      if (items.length || !Array.isArray(tree) || !tree.some((g) => Number(g.count) > 0))
        return items;
      return { counts: tree, note: "EasyEDA 3.x reports only counts; open Design > Check DRC in EasyEDA for the individual errors" };
    }),
    drc: async () => inDoc("pcb", async () => {
      if (typeof eda.pcb_Drc.checkDetailed === "function") {
        const r = await eda.pcb_Drc.checkDetailed();
        if (!Array.isArray(r?.violations))
          throw new Error("EasyEDA DRC returned no result; not reporting it as clean");
        return r.violations.map((v) => ({
          type: v.errorType,
          rule: v.ruleName,
          x_mm: toMm(v.position.x),
          y_mm: toMm(v.position.y),
          layers: v.layerIds,
          obj1: `${v.obj1Type} ${v.obj1}`,
          ...v.obj2 ? { obj2: `${v.obj2Type} ${v.obj2}` } : {},
          // Seen live on 4.1.105: these two are in 10-mil units, minDistance = actual gap (0 = overlapping pads), clearance = the rule.
          ...v.clearance !== void 0 ? { actual_mm: toMm((v.minDistance ?? 0) * 10), required_mm: toMm(v.clearance * 10) } : {},
          explanation: v.explanation
        }));
      }
      const tree = await eda.pcb_Drc.check(true, false, true);
      if (tree == null || typeof tree !== "object")
        throw new Error(`EasyEDA DRC returned no result (${describeError(tree)}); not reporting it as clean`);
      const items = flattenDrc(tree);
      settleCheck(tree, items, "DRC");
      return items.length || !Array.isArray(tree) || !tree.some((g) => Number(g.count) > 0) ? items : tree;
    }),
    // Built from the schematic parts, grouped like JLCPCB's BOM upload (Comment, Designator, Footprint, LCSC Part #).
    // EasyEDA's own getBomFile returned null on 4.1.105, so the plugin no longer depends on it.
    bom: async () => {
      const rows = /* @__PURE__ */ new Map();
      for (const c of await eda.sch_PrimitiveComponent.getAll(void 0, true)) {
        if (String(c.getState_ComponentType()) !== "part" || c.getState_AddIntoBom() === false)
          continue;
        const other = c.getState_OtherProperty() ?? {};
        const isTemplate = (s) => typeof s !== "string" || !s || s.startsWith("=");
        const value = [other.Value, other["Manufacturer Part"], c.getState_ManufacturerId(), c.getState_Name()].find((s) => !isTemplate(s));
        const row = { comment: value ?? "", footprint: String(c.getState_Footprint()?.name ?? ""), lcsc: String(c.getState_SupplierId() ?? ""), refs: [String(c.getState_Designator())] };
        const key = `${row.lcsc}|${row.footprint}|${row.comment}`;
        const hit = rows.get(key);
        if (hit)
          hit.refs.push(row.refs[0]);
        else rows.set(key, row);
      }
      const q = (s) => `"${csvSafe(s).replace(/"/g, '""')}"`;
      const natural = (a, b) => a.localeCompare(b, "en", { numeric: true });
      const lines = [...rows.values()].map((r) => ({ ...r, refs: r.refs.sort(natural) })).sort((a, b) => natural(a.refs[0], b.refs[0])).map((r) => [q(r.comment), q(r.refs.join(",")), q(r.footprint), q(r.lcsc), String(r.refs.length)].join(","));
      return ["Comment,Designator,Footprint,LCSC Part #,Quantity", ...lines].join("\n");
    },
    search_device: async (p) => {
      const limit = Math.min(Number(p.limit) || 10, 50);
      const query = String(p.query ?? "").trim();
      const ids = String(p.lcsc ?? (/^C\d+$/i.test(query) ? query : "")).split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
      if (ids.length)
        return (await eda.lib_Device.getByLcscIds(ids, void 0, true) ?? []).slice(0, limit);
      try {
        return await eda.lib_Device.search(query, void 0, void 0, void 0, limit, 1);
      } catch (err) {
        throw new Error(`Keyword search failed in this EasyEDA version (${describeError(err)}). Search by exact LCSC part number instead (lcsc: "C51118").`);
      }
    },
    // --- schematic write methods (stage 2) ---
    create_component: async (p) => {
      const comps = await placeDevice({ uuid: String(p.uuid), libraryUuid: String(p.libraryUuid) }, Number(p.x), Number(p.y), Number(p.rotation) || 0);
      const designator = await numberParts(comps, await usedDesignators());
      const ids = comps.map((c) => c.getState_PrimitiveId());
      return {
        primitiveId: ids[0],
        ...ids.length > 1 ? { subParts: comps.map((c) => ({ primitiveId: c.getState_PrimitiveId(), subPart: c.getState_SubPartName() })) } : {},
        designator,
        name: comps[0].getState_Name(),
        pins: (await Promise.all(ids.map(async (id) => (await pinsOf(id)).map((q) => ({ ...q, ...ids.length > 1 ? { primitiveId: id } : {} }))))).flat()
      };
    },
    get_pins: async (p) => pinsOf(String(p.primitiveId)),
    modify_component: async (p) => {
      const allowed = ["designator", "name", "manufacturer", "manufacturerId", "supplier", "supplierId", "x", "y", "rotation", "addIntoBom", "otherProperty"];
      const props = Object.fromEntries(Object.entries(p).filter(([k, v]) => allowed.includes(k) && v !== void 0));
      const comp = await eda.sch_PrimitiveComponent.modify(String(p.primitiveId), props);
      if (!comp)
        throw new Error(`no schematic component with primitiveId ${p.primitiveId}`);
      return { primitiveId: comp.getState_PrimitiveId(), designator: comp.getState_Designator(), manufacturerId: comp.getState_ManufacturerId(), otherProperty: comp.getState_OtherProperty() };
    },
    canvas_image: async (p) => {
      await consistent((await eda.dmt_SelectControl.getCurrentDocumentInfo())?.documentType === 3 ? "pcb" : "sch");
      const focus = await eda.dmt_SelectControl.getCurrentDocumentInfo();
      let regionApplied = false;
      if (p.fit)
        await eda.dmt_EditorControl.zoomToAllPrimitives();
      else if (p.left !== void 0)
        regionApplied = !!await eda.sch_Document.navigateToRegion(Number(p.left), Number(p.right), Number(p.top), Number(p.bottom));
      if (p.fit || p.left !== void 0)
        await new Promise((r) => setTimeout(r, 700));
      const blob = await eda.dmt_EditorControl.getCurrentRenderedAreaImage(focus?.tabId);
      if (!blob)
        throw new Error("EasyEDA returned no canvas image (is a schematic or PCB tab focused?)");
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = "";
      for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode(...bytes.subarray(i, i + 32768));
      return { mimeType: blob.type || "image/png", data: btoa(bin), ...p.left !== void 0 ? { regionApplied } : {} };
    },
    create_pin_net: async (p) => connectPin(String(p.primitiveId), String(p.pinNumber), String(p.net), await occupiedPoints()),
    // Batch version: [{part, pin, net}] where part is a primitiveId or a designator. Each pin gets a stub plus a real
    // net label at its end (EasyEDA joins labels by name). Items whose stub end would touch another pin/label fail alone.
    connect: async (p) => {
      const occupied = await occupiedPoints();
      const byDesignator = /* @__PURE__ */ new Map();
      for (const c of await eda.sch_PrimitiveComponent.getAll(void 0, false)) {
        if (c.getState_ComponentType() === "part") {
          const d = String(c.getState_Designator());
          byDesignator.set(d, [...byDesignator.get(d) ?? [], c.getState_PrimitiveId()]);
        }
      }
      const results = [];
      for (const item of p.connections) {
        try {
          const id = byDesignator.get(String(item.part)) ?? [String(item.part)];
          results.push({ ...item, ok: true, ...await connectPin(id, String(item.pin), String(item.net), occupied) });
        } catch (err) {
          results.push({ ...item, ok: false, error: describeError(err) });
        }
      }
      return { connected: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results };
    },
    // Move parts without breaking nets. On 3.2 EasyEDA won't move net labels and wire modify() drops the wire's net
    // name (both seen live), so for each part: read each pin's net from its stub/label, remove that part's own stubs
    // and labels, move the part, then re-connect every pin with a fresh stub + label. A pin wired straight to another
    // part's pin is refused (removing that wire would break a real connection).
    move_parts: async (p) => {
      const results = [];
      for (const mv of p.moves) {
        try {
          results.push({ part: mv.part, ok: true, ...await movePart(String(mv.part), Number(mv.x), Number(mv.y)) });
        } catch (err) {
          results.push({ part: mv.part, ok: false, error: describeError(err) });
        }
      }
      return { moved: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results };
    },
    // Generic "place these LCSC parts, then wire these pins" used by the server's circuit blocks.
    // parts: [{tag, lcsc, x, y, rotation}], connections: [{tag, pin, net}]. All parts are placed before any wiring
    // so stub-collision checks see every pin.
    place_parts: async (p) => {
      const parts = p.parts;
      const lcscIds = [...new Set(parts.map((x) => x.lcsc))];
      const devices = (await lookupLcsc(lcscIds)).found;
      const placed = /* @__PURE__ */ new Map();
      const used = await usedDesignators();
      const failed = [];
      for (const part of parts) {
        const d = devices.get(part.lcsc);
        if (!d) {
          failed.push({ tag: part.tag, error: `LCSC ${part.lcsc} not found` });
          continue;
        }
        let comps;
        try {
          comps = await placeDevice({ uuid: d.uuid, libraryUuid: d.libraryUuid }, Number(part.x), Number(part.y), Number(part.rotation) || 0);
        } catch (err) {
          failed.push({ tag: part.tag, error: describeError(err) });
          continue;
        }
        const designator = await numberParts(comps, used);
        const ids = comps.map((c) => c.getState_PrimitiveId());
        placed.set(part.tag, { id: ids[0], ...ids.length > 1 ? { ids } : {}, designator });
      }
      const occupied = await occupiedPoints();
      const wiring = [];
      let connected = 0;
      for (const cn of p.connections) {
        const part = placed.get(cn.tag);
        if (!part)
          continue;
        try {
          await connectPin(part.ids ?? part.id, String(cn.pin), String(cn.net), occupied);
          connected++;
        } catch (err) {
          wiring.push({ ...cn, error: describeError(err) });
        }
      }
      return { placed: Object.fromEntries(placed), placeFailed: failed, connected, wiringFailed: wiring };
    },
    add_label: async (p) => {
      const net = String(p.net);
      const kind = p.kind ?? labelKind(net);
      const c = kind === "port" ? await eda.sch_PrimitiveComponent.createNetPort("BI", net, Number(p.x), Number(p.y), Number(p.rotation) || 0) : await eda.sch_PrimitiveComponent.createNetFlag(kind === "ground" ? "Ground" : "Power", net, Number(p.x), Number(p.y), Number(p.rotation) || 0);
      if (!c)
        throw new Error("EasyEDA could not create the label");
      return { primitiveId: c.getState_PrimitiveId(), kind, net };
    },
    // A visible note on the sheet (e.g. "U5 IST8310: not in the EasyEDA library, order LCSC C2683055"). Red by default so
    // it is not mistaken for a part value; removable with the delete tool like any other primitive.
    add_note: async (p) => {
      const t = await eda.sch_PrimitiveText.create(Number(p.x), Number(p.y), String(p.text).slice(0, 500), 0, p.color ?? "#D00000", null, Number(p.size) || null);
      if (!t)
        throw new Error("EasyEDA could not create the note (is a schematic page open?)");
      return { primitiveId: t.getState_PrimitiveId() };
    },
    wires: async () => (await eda.sch_PrimitiveWire.getAll()).map((w) => ({ id: w.getState_PrimitiveId(), net: w.getState_Net(), line: w.getState_Line() })),
    save: async () => ({ saved: await eda.sch_Document.save() }),
    set_sheet_size: async (p) => inDoc("sch", async () => {
      const src = await eda.sys_FileManager.getDocumentSource();
      if (!src)
        throw new Error("no schematic page source");
      const { source, changed } = setSheetSize(src, String(p.size));
      if (!await eda.sys_FileManager.setDocumentSource(source))
        throw new Error("EasyEDA rejected the updated page source");
      await eda.sch_Document.save();
      return { changed };
    }),
    // Look up LCSC parts, place each far off-sheet, read real pin numbers/names/offsets, then delete it again.
    // Use before writing a new circuit block: symbols differ from datasheets (seen live: C10487 was P-channel).
    // Runs on the schematic page (live: with the PCB tab focused, placing the probe part never returned).
    verify_parts: async (p) => inDoc("sch", async () => {
      const ids = p.lcsc.map((s) => String(s).toUpperCase());
      const lookup = await lookupLcsc(ids);
      const out = {};
      let x = 2e4;
      let probeBroken;
      for (const lcsc of ids) {
        const d = lookup.found.get(lcsc);
        if (!d) {
          out[lcsc] = { found: false, apiReturned: lookup.returned, resultFields: lookup.sample };
          continue;
        }
        const o = d.otherProperty ?? {};
        const info = {
          found: true,
          part: d.manufacturerId ?? o["Manufacturer Part"] ?? d.name,
          manufacturer: o.Manufacturer,
          footprint: d.footprintName || d.footprint?.name || o["Supplier Footprint"] || d.model3DName,
          class: o["JLCPCB Part Class"],
          lcscName: o["LCSC Part Name"],
          datasheet: o.Datasheet,
          description: typeof d.description === "string" ? d.description.slice(0, 160) : void 0
        };
        if (!p.pins) {
          out[lcsc] = info;
          continue;
        }
        if (probeBroken) {
          out[lcsc] = { ...info, pinsError: probeBroken };
          continue;
        }
        const probe = (async () => {
          const c = await eda.sch_PrimitiveComponent.create({ uuid: d.uuid, libraryUuid: d.libraryUuid }, x, 2e4, void 0, 0, false, true, true);
          if (!c)
            throw new Error("could not place the probe part");
          const id = c.getState_PrimitiveId();
          const pins = (await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(id) ?? []).map((q) => `${q.getState_PinNumber()}:${q.getState_PinName()}@${q.getState_X() - x},${q.getState_Y() - 2e4}`);
          await eda.sch_PrimitiveComponent.delete([id]);
          return pins;
        })();
        try {
          const pins = await Promise.race([probe, new Promise((_, rej) => setTimeout(() => rej(new Error("timed out")), 2e4))]);
          out[lcsc] = { ...info, pins };
        } catch (e) {
          probeBroken = `pin probe failed (${e instanceof Error ? e.message : String(e)}); check the schematic for a stray part off the right edge. Use easyeda_schematic_get_pins on a placed part instead.`;
          out[lcsc] = { ...info, pinsError: probeBroken };
        }
        x += 500;
      }
      return out;
    }),
    document_source: async () => inDoc("sch", async () => {
      const source = await eda.sys_FileManager.getDocumentSource();
      if (!source)
        throw new Error("EasyEDA returned no document source (is a schematic page open?)");
      return { source, document: await eda.dmt_SelectControl.getCurrentDocumentInfo() };
    }),
    set_document_source: async (p) => inDoc("sch", async () => {
      await assertDocument(p.expectUuid);
      if (!await eda.sys_FileManager.setDocumentSource(String(p.source)))
        throw new Error("EasyEDA rejected the document source (bad format?)");
      return { restored: true, wires: (await eda.sch_PrimitiveWire.getAll()).length, components: (await eda.sch_PrimitiveComponent.getAll(void 0, false)).length };
    }),
    create_wire: async (p) => {
      const wire = await eda.sch_PrimitiveWire.create(p.points.map(Number), p.net ? String(p.net) : void 0);
      if (!wire)
        throw new Error("EasyEDA could not create the wire");
      return { wireId: wire.getState_PrimitiveId() };
    },
    create_net_flag: async (p) => {
      const flag = await eda.sch_PrimitiveComponent.createNetFlag(
        p.type,
        String(p.net),
        Number(p.x),
        Number(p.y),
        Number(p.rotation) || 0
      );
      if (!flag)
        throw new Error("EasyEDA could not create the net flag");
      return { primitiveId: flag.getState_PrimitiveId() };
    },
    delete: async (p) => {
      const ids = p.primitiveIds.map(String);
      await Promise.allSettled([eda.sch_PrimitiveComponent.delete(ids), eda.sch_PrimitiveWire.delete(ids), eda.sch_PrimitiveText.delete(ids)]);
      const left = /* @__PURE__ */ new Set([
        ...(await eda.sch_PrimitiveComponent.getAll(void 0, true)).map((c) => c.getState_PrimitiveId()),
        ...(await eda.sch_PrimitiveWire.getAll()).map((w) => w.getState_PrimitiveId()),
        ...await eda.sch_PrimitiveText.getAllPrimitiveId()
      ]);
      const notDeleted = ids.filter((id) => left.has(id));
      return { deleted: ids.length - notDeleted.length, notDeleted };
    }
  };
  async function bboxOf(id) {
    try {
      return await eda.pcb_Primitive.getPrimitivesBBox([id]);
    } catch {
      return void 0;
    }
  }
  var PCB_HANDLERS = {
    // One call places many footprints from a plan: [{part: designator|primitiveId, x_mm, y_mm, rotation?, layer?}].
    pcb_move_components: async (p) => {
      const byDesignator = /* @__PURE__ */ new Map();
      for (const c of await eda.pcb_PrimitiveComponent.getAll()) byDesignator.set(String(c.getState_Designator()), c.getState_PrimitiveId());
      const results = [];
      for (const m of p.moves) {
        const id = byDesignator.get(String(m.part)) ?? String(m.part);
        const comp = await eda.pcb_PrimitiveComponent.modify(id, {
          x: toMil(Number(m.x_mm)),
          y: toMil(Number(m.y_mm)),
          ...m.rotation === void 0 ? {} : { rotation: Number(m.rotation) },
          ...m.layer === void 0 ? {} : { layer: m.layer === "bottom" ? EPCB_LAYER.BOTTOM : EPCB_LAYER.TOP }
        }).catch((e) => describeError(e));
        results.push(comp && typeof comp !== "string" ? { part: m.part, ok: true } : { part: m.part, ok: false, error: typeof comp === "string" ? comp : "no such footprint" });
      }
      return { moved: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok) };
    },
    // Remove the routed tracks of given nets (to re-place parts and re-route a failed net cleanly).
    pcb_delete_tracks: async (p) => {
      const out = {};
      const viaOut = {};
      for (const net of p.nets.map(String)) {
        const lines = await eda.pcb_PrimitiveLine.getAll(net);
        for (const l of lines)
          await eda.pcb_PrimitiveLine.delete(l);
        const vias = await eda.pcb_PrimitiveVia.getAll(net);
        for (const v of vias)
          await eda.pcb_PrimitiveVia.delete(v);
        out[net] = lines.length;
        viaOut[net] = vias.length;
      }
      return { deletedTracks: out, deletedVias: viaOut };
    },
    // Widen (or narrow) every track of the given nets, e.g. power and motor nets after autorouting.
    pcb_modify_track_width: async (p) => {
      const width = toMil(Number(p.width_mm));
      const out = {};
      for (const net of p.nets.map(String)) {
        const lines = await eda.pcb_PrimitiveLine.getAll(net);
        for (const line of lines) {
          line.setState_LineWidth(width);
          await line.done();
        }
        out[net] = lines.length;
      }
      return { width_mm: Number(p.width_mm), tracksChanged: out };
    },
    pcb_import_changes: async () => {
      const importChanges = eda.pcb_Document.importChanges;
      if (!await importChanges.call(eda.pcb_Document, void 0, true))
        throw new Error("Import failed: create or open the PCB for this schematic (Design > Convert to PCB, or a board linking both), open it, then retry.");
      return { imported: true };
    },
    pcb_components: async () => (await eda.pcb_PrimitiveComponent.getAll()).map((c) => ({
      primitiveId: c.getState_PrimitiveId(),
      designator: c.getState_Designator(),
      name: c.getState_Name(),
      footprint: c.getState_Footprint()?.name,
      x_mm: toMm(c.getState_X()),
      y_mm: toMm(c.getState_Y()),
      rotation: c.getState_Rotation(),
      layer: c.getState_Layer() === EPCB_LAYER.BOTTOM ? "bottom" : "top"
    })),
    // Read-only: which edge of each part every pin is on, with its net, so small parts go on the right side of an IC.
    // Seen live: an ESOP-8 at rotation 0 has its pins top/bottom; assuming left/right misplaced a resistor twice.
    pcb_pin_sides: async (p) => {
      const want = Array.isArray(p.parts) ? new Set(p.parts.map(String)) : void 0;
      const minPins = Number(p.min_pins ?? 5);
      const out = [];
      for (const c of await eda.pcb_PrimitiveComponent.getAll()) {
        const ref = String(c.getState_Designator());
        if (want && !want.has(ref))
          continue;
        const pads = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId()) ?? [];
        if (!want && pads.length < minPins)
          continue;
        const cx = c.getState_X();
        const cy = c.getState_Y();
        const spread = Math.max(1, ...pads.map((q) => Math.hypot(q.getState_X() - cx, q.getState_Y() - cy)));
        const sides = { top: [], bottom: [], left: [], right: [], centre: [] };
        for (const q of pads) {
          const dx = q.getState_X() - cx;
          const dy = q.getState_Y() - cy;
          const side = Math.hypot(dx, dy) < spread * 0.25 ? "centre" : Math.abs(dx) >= Math.abs(dy) ? dx > 0 ? "right" : "left" : dy > 0 ? "top" : "bottom";
          sides[side].push(`${q.getState_PadNumber()}${q.getState_Net() ? `:${q.getState_Net()}` : ""}`);
        }
        out.push({ ref, footprint: c.getState_Footprint()?.name, at_mm: [toMm(cx), toMm(cy)], rotation: c.getState_Rotation(), ...Object.fromEntries(Object.entries(sides).filter(([, v]) => v.length)) });
      }
      return out;
    },
    // Footprint sizes from their bounding boxes (pads + silkscreen, so slightly conservative), for the feasibility check.
    pcb_part_sizes: async () => {
      const out = [];
      for (const c of await eda.pcb_PrimitiveComponent.getAll()) {
        const b = await bboxOf(c.getState_PrimitiveId());
        if (b) {
          let pad = {};
          try {
            const pins = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId()) ?? [];
            const smd = pins.filter((q) => typeof q.getState_Hole !== "function" || !q.getState_Hole());
            const use = smd.length ? smd : pins;
            if (pins.length && pins.length <= 64)
              pad.pins = pins.map((q) => ({ n: String(q.getState_PadNumber()), net: String(q.getState_Net() ?? ""), dx_mm: toMm(q.getState_X() - c.getState_X()), dy_mm: toMm(q.getState_Y() - c.getState_Y()) }));
            if (use.length)
              pad = { ...pad, pad_x_mm: toMm(use.reduce((s, q) => s + q.getState_X(), 0) / use.length - c.getState_X()), pad_y_mm: toMm(use.reduce((s, q) => s + q.getState_Y(), 0) / use.length - c.getState_Y()) };
          } catch (e) {
            pad = { pad_err: String(e?.message ?? e).slice(0, 120) };
          }
          out.push({ ...pad, ref: String(c.getState_Designator()), footprint: String(c.getState_Footprint()?.name ?? ""), w_mm: toMm(Math.abs(b.maxX - b.minX)), h_mm: toMm(Math.abs(b.maxY - b.minY)), off_x_mm: toMm((b.minX + b.maxX) / 2 - c.getState_X()), off_y_mm: toMm((b.minY + b.maxY) / 2 - c.getState_Y()), rot0: Number(c.getState_Rotation()) || 0 });
        }
      }
      return out;
    },
    pcb_create_board_outline: async (p) => {
      const poly = rect(p);
      const line = await eda.pcb_PrimitivePolyline.create("", EPCB_LAYER.BOARD_OUTLINE, poly);
      if (!line)
        throw new Error("EasyEDA could not create the board outline (is the PCB editor open?)");
      return { primitiveId: line.getState_PrimitiveId() };
    },
    pcb_auto_layout: async () => eda.pcb_Document.autoLayout(),
    pcb_move_component: async (p) => {
      const comp = await eda.pcb_PrimitiveComponent.modify(String(p.primitiveId), {
        x: toMil(Number(p.x_mm)),
        y: toMil(Number(p.y_mm)),
        ...p.rotation === void 0 ? {} : { rotation: Number(p.rotation) },
        ...p.layer === void 0 ? {} : { layer: p.layer === "bottom" ? EPCB_LAYER.BOTTOM : EPCB_LAYER.TOP }
      });
      if (!comp)
        throw new Error(`no PCB component with primitiveId ${p.primitiveId}`);
      return { primitiveId: comp.getState_PrimitiveId(), x_mm: toMm(comp.getState_X()), y_mm: toMm(comp.getState_Y()), rotation: comp.getState_Rotation() };
    },
    pcb_create_pour: async (p) => {
      const pour = await eda.pcb_PrimitivePour.create(String(p.net), pourLayerId(p.layer), rect(p));
      if (!pour)
        throw new Error("EasyEDA could not create the copper pour (for inner1/inner2 the board must have 4 copper layers)");
      return { primitiveId: pour.getState_PrimitiveId() };
    },
    // Hand touch-ups: a polyline track or a via on a net. Ids come back so easyeda_pcb_delete_objects can undo them.
    pcb_add_track: async (p) => {
      const pts = p.points;
      const layer = p.layer === "bottom" ? EPCB_LAYER.BOTTOM : EPCB_LAYER.TOP;
      const width = toMil(Number(p.width_mm ?? 0.254));
      const ids = [];
      for (let i = 1; i < pts.length; i++) {
        const line = await eda.pcb_PrimitiveLine.create(String(p.net), layer, toMil(pts[i - 1].x_mm), toMil(pts[i - 1].y_mm), toMil(pts[i].x_mm), toMil(pts[i].y_mm), width);
        if (!line)
          throw new Error(`EasyEDA refused segment ${i} (created so far: ${ids.join(", ") || "none"})`);
        ids.push(line.getState_PrimitiveId());
      }
      return { ids };
    },
    pcb_add_via: async (p) => {
      const via = await eda.pcb_PrimitiveVia.create(String(p.net), toMil(Number(p.x_mm)), toMil(Number(p.y_mm)), toMil(Number(p.drill_mm ?? 0.3)), toMil(Number(p.diameter_mm ?? 0.6)));
      if (!via)
        throw new Error("EasyEDA could not create the via");
      return { id: via.getState_PrimitiveId() };
    },
    pcb_delete_objects: async (p) => {
      const ids = {
        line: new Set(await eda.pcb_PrimitiveLine.getAllPrimitiveId()),
        via: new Set(await eda.pcb_PrimitiveVia.getAllPrimitiveId()),
        pad: new Set(await eda.pcb_PrimitivePad.getAllPrimitiveId()),
        // free pads such as mounting holes from pcb_add_hole
        pour: new Set(await eda.pcb_PrimitivePour.getAllPrimitiveId()),
        polyline: new Set(await eda.pcb_PrimitivePolyline.getAllPrimitiveId())
        // includes outline rectangles
      };
      const apis = { line: eda.pcb_PrimitiveLine, via: eda.pcb_PrimitiveVia, pad: eda.pcb_PrimitivePad, pour: eda.pcb_PrimitivePour, polyline: eda.pcb_PrimitivePolyline };
      const deleted = [];
      const notFound = [];
      const failed = [];
      for (const id of p.ids.map(String)) {
        const kind = deletableKind(id, ids);
        const api = kind ? apis[kind] : void 0;
        if (!api) {
          notFound.push(id);
          continue;
        }
        try {
          if (await api.delete(id))
            deleted.push(id);
          else failed.push({ id, error: "EasyEDA returned false (locked?)" });
        } catch (e) {
          failed.push({ id, error: e instanceof Error ? e.message : String(e) });
        }
      }
      return { deleted, notFound, failed };
    },
    // Read-only placement check, meant for before routing: pads of different parts that touch or sit closer than min_gap,
    // and parts whose bounding boxes overlap. Pad boxes use the pad size swapped for 90/270 degree rotation (exact for 0/90).
    pcb_overlap_check: async (p) => {
      const minGap = toMil(Number(p.min_gap_mm ?? 0.15));
      const layerOf = (l) => ({ 1: "top", 2: "bottom", 12: "multi" })[Number(l)] ?? "multi";
      const pads = [];
      const bodies = [];
      let skippedPads = 0;
      for (const c of await eda.pcb_PrimitiveComponent.getAll()) {
        const ref = String(c.getState_Designator());
        const b = await bboxOf(c.getState_PrimitiveId());
        if (b)
          bodies.push({ ref, name: ref, net: "", layer: layerOf(c.getState_Layer()), x1: Math.min(b.minX, b.maxX), y1: Math.min(b.minY, b.maxY), x2: Math.max(b.minX, b.maxX), y2: Math.max(b.minY, b.maxY) });
        for (const pad of await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId()) ?? []) {
          const s = pad.getState_Pad();
          let w = Number(s?.[1]) || 0;
          let h = Number(s?.[2]) || 0;
          if (!w || !h) {
            skippedPads++;
            continue;
          }
          const rot = ((Number(pad.getState_Rotation()) || 0) % 180 + 180) % 180;
          if (Math.abs(rot - 90) < 1)
            [w, h] = [h, w];
          const x = pad.getState_X();
          const y = pad.getState_Y();
          pads.push({ ref, name: `${ref}-${pad.getState_PadNumber()}`, net: pad.getState_Net() ?? "", layer: layerOf(pad.getState_Layer()), x1: x - w / 2, y1: y - h / 2, x2: x + w / 2, y2: y + h / 2 });
        }
      }
      const padConflicts = [];
      for (let i = 0; i < pads.length; i++) {
        for (let j = i + 1; j < pads.length; j++) {
          const a = pads[i];
          const b = pads[j];
          if (a.ref === b.ref || !(a.layer === b.layer || a.layer === "multi" || b.layer === "multi"))
            continue;
          const gx = Math.max(a.x1 - b.x2, b.x1 - a.x2);
          const gy = Math.max(a.y1 - b.y2, b.y1 - a.y2);
          const gap = gx > 0 && gy > 0 ? Math.hypot(gx, gy) : Math.max(gx, gy);
          if (gap < minGap)
            padConflicts.push({ a: a.name, b: b.name, gap_mm: toMm(gap), overlapping: gap <= 0, sameNet: !!a.net && a.net === b.net, at: [toMm((a.x1 + a.x2 + b.x1 + b.x2) / 4), toMm((a.y1 + a.y2 + b.y1 + b.y2) / 4)] });
        }
      }
      padConflicts.sort((x, y) => x.gap_mm - y.gap_mm);
      const bodyOverlaps = [];
      for (let i = 0; i < bodies.length; i++) {
        for (let j = i + 1; j < bodies.length; j++) {
          const a = bodies[i];
          const b = bodies[j];
          const ix = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
          const iy = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
          if (ix > toMil(0.1) && iy > toMil(0.1) && (a.layer === b.layer || a.layer === "multi" || b.layer === "multi"))
            bodyOverlaps.push({ a: a.ref, b: b.ref, overlap_mm: [toMm(ix), toMm(iy)] });
        }
      }
      return { min_gap_mm: toMm(minGap), padsChecked: pads.length, skippedPads, padConflicts: padConflicts.slice(0, 50), padConflictCount: padConflicts.length, bodyOverlaps: bodyOverlaps.slice(0, 50), bodyOverlapCount: bodyOverlaps.length };
    },
    // PCB undo point: the whole PCB document source (parts, tracks, vias, pours, rules), like the schematic checkpoint.
    pcb_document_source: async () => {
      const source = await eda.sys_FileManager.getDocumentSource();
      if (!source)
        throw new Error("EasyEDA returned no document source (is the PCB open?)");
      return { source, document: await eda.dmt_SelectControl.getCurrentDocumentInfo() };
    },
    pcb_set_document_source: async (p) => {
      await assertDocument(p.expectUuid);
      if (!await eda.sys_FileManager.setDocumentSource(String(p.source)))
        throw new Error("EasyEDA rejected the PCB document source (bad format?)");
      return { restored: true, components: (await eda.pcb_PrimitiveComponent.getAll()).length, tracks: (await eda.pcb_PrimitiveLine.getAll()).length, vias: (await eda.pcb_PrimitiveVia.getAll()).length };
    },
    // Read-only: where could a mounting hole go? Grid search over the board for spots clear of every footprint's bounding
    // box, copper track and via, away from the board edge, preferring corners and spread apart.
    pcb_find_free_spots: async (p) => {
      const d = toMil(Number(p.diameter_mm ?? 2.4));
      const keep = toMil(Number(p.keepout_mm ?? 0.8));
      const W = toMil(Number(p.board_w_mm ?? 45));
      const H = toMil(Number(p.board_h_mm ?? 45));
      const edge = toMil(Number(p.edge_mm ?? 1.2));
      const apart = toMil(Number(p.min_apart_mm ?? 12));
      const r = d / 2;
      const boxes = [];
      for (const c of await eda.pcb_PrimitiveComponent.getAll()) {
        const b = await bboxOf(c.getState_PrimitiveId());
        if (b)
          boxes.push([Math.min(b.minX, b.maxX), Math.min(b.minY, b.maxY), Math.max(b.minX, b.maxX), Math.max(b.minY, b.maxY)]);
      }
      const segs = (await eda.pcb_PrimitiveLine.getAll()).filter((l) => [1, 2].includes(Number(l.getState_Layer()))).map((l) => [l.getState_StartX(), l.getState_StartY(), l.getState_EndX(), l.getState_EndY(), l.getState_LineWidth() / 2]);
      const vias = (await eda.pcb_PrimitiveVia.getAll()).map((v) => [v.getState_X(), v.getState_Y(), v.getState_Diameter() / 2]);
      const segDist = (px, py, [x1, y1, x2, y2]) => {
        const L = (x2 - x1) ** 2 + (y2 - y1) ** 2;
        const t = L ? Math.max(0, Math.min(1, ((px - x1) * (x2 - x1) + (py - y1) * (y2 - y1)) / L)) : 0;
        return Math.hypot(px - (x1 + t * (x2 - x1)), py - (y1 + t * (y2 - y1)));
      };
      const step = toMil(0.5);
      const free = [];
      for (let x = edge + r; x <= W - edge - r; x += step) {
        for (let y = -(edge + r); y >= -(H - edge - r); y -= step) {
          const m = r + keep;
          if (boxes.some(([x1, y1, x2, y2]) => x > x1 - m && x < x2 + m && y > y1 - m && y < y2 + m))
            continue;
          if (vias.some(([vx, vy, vr]) => Math.hypot(x - vx, y - vy) < m + vr))
            continue;
          if (segs.some((s) => segDist(x, y, s) < m + s[4]))
            continue;
          free.push({ x, y, corner: Math.min(...[[0, 0], [W, 0], [0, -H], [W, -H]].map(([cx, cy]) => Math.hypot(x - cx, y - cy))) });
        }
      }
      free.sort((a, b) => a.corner - b.corner);
      const picked = [];
      for (const f of free) {
        if (picked.length < 6 && picked.every((q) => Math.hypot(f.x - q.x, f.y - q.y) >= apart))
          picked.push(f);
      }
      return { diameter_mm: toMm(d), candidates: free.length, spots: picked.map((f) => ({ x_mm: toMm(f.x), y_mm: toMm(f.y), cornerDistance_mm: toMm(f.corner) })) };
    },
    // Mounting hole: a non-plated through-hole pad with no net (copper ring = hole size, so no copper to short).
    pcb_add_hole: async (p) => {
      const drill = toMil(Number(p.drill_mm ?? 2.2));
      const pad = await eda.pcb_PrimitivePad.create(12, "", toMil(Number(p.x_mm)), toMil(Number(p.y_mm)), 0, ["ELLIPSE", drill, drill], "", ["ROUND", drill], 0, 0, 0, false, 0);
      if (!pad)
        throw new Error("EasyEDA could not create the mounting hole");
      return { id: pad.getState_PrimitiveId() };
    },
    // Read-only: design rules. The format is undocumented (Record<string, any>), so look before writing anything.
    // Without `section` it returns the config's top-level keys and sizes; with it, that subtree.
    pcb_design_rules: async (p) => {
      const current = await eda.pcb_Drc.getCurrentRuleConfiguration();
      const config = current?.config ?? {};
      const section = p.section === void 0 ? void 0 : String(p.section);
      return {
        name: current?.name ?? await eda.pcb_Drc.getCurrentRuleConfigurationName(),
        netClasses: await eda.pcb_Drc.getAllNetClasses(),
        netRules: await eda.pcb_Drc.getNetRules(),
        ...section ? { section, value: section.split(".").reduce((o, k) => o?.[k], config) } : { sections: Object.fromEntries(Object.entries(config).map(([k, v]) => [k, JSON.stringify(v)?.length ?? 0])) }
      };
    },
    // Track width for a group of nets, as a design rule (so the autorouter uses it). Format seen live on 4.1.105:
    // config.Physics.Track.<profile> = { editName, unit:'mm', isSetDefault, form:{ status:1, data:{ '1': {minValue, defaultValue, maxValue} } } }
    // and each net rule's "Track" names a profile. Returns the rules from before the change so the server can back them up.
    // The project's PCB (opened by inDoc like every PCB tool), so DRC results and PCB checkpoints carry its uuid.
    pcb_document_info: async () => {
      const d = await eda.dmt_SelectControl.getCurrentDocumentInfo();
      return { uuid: d?.uuid, documentType: d?.documentType };
    },
    // Read-only: the full rule set, so the server can back it up BEFORE pcb_set_net_width changes anything.
    pcb_rules_snapshot: async () => {
      const current = await eda.pcb_Drc.getCurrentRuleConfiguration();
      if (!current?.config)
        throw new Error("could not read the PCB design rules");
      return { config: current.config, netRules: await eda.pcb_Drc.getNetRules() };
    },
    pcb_set_net_width: async (p) => {
      const current = await eda.pcb_Drc.getCurrentRuleConfiguration();
      const config = current?.config;
      const tracks = config?.Physics?.Track;
      if (!config || !tracks)
        throw new Error("design rules have no Physics.Track section (format differs from EasyEDA 4.1.105)");
      const before = { config: JSON.parse(JSON.stringify(config)), netRules: await eda.pcb_Drc.getNetRules() };
      const profile = String(p.profile);
      const width = Number(p.width_mm);
      const min = Number(p.min_mm ?? width);
      const template = tracks[Object.keys(tracks).find((k) => tracks[k]?.isSetDefault) ?? Object.keys(tracks)[0]];
      const levels = template?.form?.data ?? { 1: {} };
      tracks[profile] = {
        ...JSON.parse(JSON.stringify(template ?? {})),
        editName: profile,
        unit: "mm",
        isSetDefault: false,
        form: { status: 1, data: Object.fromEntries(Object.keys(levels).map((k) => [k, { minValue: min, defaultValue: width, maxValue: Math.max(width, Number(levels[k]?.maxValue) || 2.54) }])) }
      };
      if (!await eda.pcb_Drc.overwriteCurrentRuleConfiguration(config))
        throw new Error("EasyEDA refused the rule configuration");
      const nets = new Set(p.nets.map(String));
      const netRules = before.netRules.map((r) => r.type === "net" && nets.has(String(r.name)) ? { ...r, Track: profile } : r);
      const missing = [...nets].filter((n) => !netRules.some((r) => r.type === "net" && r.name === n));
      if (!await eda.pcb_Drc.overwriteNetRules(netRules)) {
        const rolledBack = await eda.pcb_Drc.overwriteCurrentRuleConfiguration(before.config).catch(() => false);
        throw new Error(`EasyEDA refused the net rules; ${rolledBack ? "the added profile was removed again" : "the profile was added and could not be removed: restore the backup with easyeda_pcb_restore_design_rules"}`);
      }
      return { profile, width_mm: width, min_mm: min, nets: [...nets].filter((n) => !missing.includes(n)), missing, before };
    },
    pcb_restore_design_rules: async (p) => {
      const saved = p.saved;
      const ok = await eda.pcb_Drc.overwriteCurrentRuleConfiguration(saved.config) && await eda.pcb_Drc.overwriteNetRules(saved.netRules);
      return { restored: ok };
    },
    // Read-only: copper near a point (tracks, vias, pads, filled pour islands), all in mm, so a hand fix can be planned.
    pcb_nearby: async (p) => {
      const cx = toMil(Number(p.x_mm));
      const cy = toMil(Number(p.y_mm));
      const r = toMil(Number(p.radius_mm ?? 3));
      const layerName = (l) => ({ 1: "top", 2: "bottom", 12: "multi" })[Number(l)];
      const near = (x, y, extra = 0) => Math.hypot(x - cx, y - cy) <= r + extra;
      const segNear = (x1, y1, x2, y2, extra) => {
        const L = (x2 - x1) ** 2 + (y2 - y1) ** 2;
        const t = L ? Math.max(0, Math.min(1, ((cx - x1) * (x2 - x1) + (cy - y1) * (y2 - y1)) / L)) : 0;
        return near(x1 + t * (x2 - x1), y1 + t * (y2 - y1), extra);
      };
      const tracks = (await eda.pcb_PrimitiveLine.getAll()).filter((l) => layerName(l.getState_Layer()) && segNear(l.getState_StartX(), l.getState_StartY(), l.getState_EndX(), l.getState_EndY(), l.getState_LineWidth() / 2)).map((l) => ({ id: l.getState_PrimitiveId(), net: l.getState_Net(), layer: layerName(l.getState_Layer()), width_mm: toMm(l.getState_LineWidth()), from: [toMm(l.getState_StartX()), toMm(l.getState_StartY())], to: [toMm(l.getState_EndX()), toMm(l.getState_EndY())] }));
      const vias = (await eda.pcb_PrimitiveVia.getAll()).filter((v) => near(v.getState_X(), v.getState_Y(), v.getState_Diameter() / 2)).map((v) => ({ id: v.getState_PrimitiveId(), net: v.getState_Net(), at: [toMm(v.getState_X()), toMm(v.getState_Y())], diameter_mm: toMm(v.getState_Diameter()) }));
      const pads = [];
      for (const c of await eda.pcb_PrimitiveComponent.getAll()) {
        for (const pad of await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId()) ?? []) {
          const s = pad.getState_Pad();
          const w = Number(s?.[1]) || 0;
          const h = Number(s?.[2]) || 0;
          if (near(pad.getState_X(), pad.getState_Y(), Math.hypot(w, h) / 2))
            pads.push({ pad: `${c.getState_Designator()}-${pad.getState_PadNumber()}`, net: pad.getState_Net(), layer: layerName(pad.getState_Layer()) ?? pad.getState_Layer(), at: [toMm(pad.getState_X()), toMm(pad.getState_Y())], shape: s?.[0], size_mm: [toMm(w), toMm(h)], rotation: pad.getState_Rotation() });
        }
      }
      const fills = [];
      const allPoured = await eda.pcb_PrimitivePoured.getAll();
      if (p.debug) {
        const f0 = allPoured[0]?.getState_PourFills()?.[0];
        const path = f0?.path;
        return { pouredCount: allPoured.length, fillsPerPoured: allPoured.map((q) => q.getState_PourFills().length), firstFillKeys: f0 && Object.keys(f0), pathType: typeof f0?.path, pathKeys: path && typeof path === "object" ? Object.keys(path).slice(0, 20) : void 0, sourceHead: JSON.stringify(path?.getSource?.() ?? f0?.path)?.slice(0, 600) };
      }
      for (const poured of allPoured) {
        const islands = poured.getState_PourFills().map((f) => {
          const src = f.path.getSource?.() ?? [];
          const nums = src.filter((t) => typeof t === "number");
          const pts = [];
          for (let i = 0; i + 1 < nums.length; i += 2) pts.push([nums[i], nums[i + 1]]);
          const xs = pts.map((q) => q[0]);
          const ys = pts.map((q) => q[1]);
          const area = pts.length ? (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys)) : 0;
          return { id: f.id, pts, area };
        });
        const mainArea = Math.max(0, ...islands.map((i) => i.area));
        for (const isl of islands) {
          const close = isl.pts.filter(([x, y]) => near(x, y));
          if (close.length)
            fills.push({ layer: layerName(poured.getState_Layer()), pour: poured.getState_PourPrimitiveId(), island: isl.id, main: isl.area === mainArea, outlineNear_mm: close.map(([x, y]) => [toMm(x), toMm(y)]) });
        }
      }
      return { tracks, vias, pads, fills };
    },
    // Same as Shift+B (Rebuild Copper Area). rebuildAllCopperRegions needs EasyEDA 4.1.103; older versions
    // only have the per-pour rebuildCopperRegion(), which the docs say can fail on pours created by the API.
    // External routing (FreeRouting): Specctra design out, session back in.
    pcb_export_dsn: async () => {
      const file = await eda.pcb_ManufactureData.getDsnFile("claude-route");
      if (!file)
        throw new Error("EasyEDA could not create the DSN file");
      return { dsn: await file.text() };
    },
    pcb_import_ses: async (p) => ({ imported: await eda.pcb_Document.importAutoRouteSesFile(new File([String(p.ses)], "claude-route.ses", { type: "text/plain" })) }),
    pcb_clear_routing: async () => ({ cleared: await eda.pcb_Document.clearRouting("all") }),
    // Create differential pairs, net classes and equal-length groups (task #87). Only ever ADDS: a name that already exists is left as it is
    // (net classes get the missing nets added), nothing is deleted or renamed. Returns what happened to each entry.
    pcb_define_groups: async (p) => {
      const drc = eda.pcb_Drc;
      const names = async (fn) => {
        const raw = await drc[fn]();
        const list = Array.isArray(raw) ? raw : Object.values(raw ?? {});
        return new Map(list.map((x) => [String(x?.name ?? ""), x]));
      };
      const out = { diffPairs: [], netClasses: [], equalLength: [] };
      const pairs = await names("getAllDifferentialPairs");
      for (const d of p.diffPairs ?? []) {
        if (pairs.has(d.name)) {
          out.diffPairs.push({ name: d.name, status: "exists" });
          continue;
        }
        out.diffPairs.push({ name: d.name, status: await drc.createDifferentialPair(d.name, d.positive, d.negative) ? "created" : "refused" });
      }
      const classes = await names("getAllNetClasses");
      for (const c of p.netClasses ?? []) {
        const have = classes.get(c.name);
        if (!have) {
          out.netClasses.push({ name: c.name, status: await drc.createNetClass(c.name, c.nets, null) ? "created" : "refused" });
          continue;
        }
        const already = new Set((have.nets ?? []).map(String));
        const missing = c.nets.filter((n) => !already.has(n));
        out.netClasses.push({ name: c.name, status: missing.length ? await drc.addNetToNetClass(c.name, missing) ? `added ${missing.length}` : "refused" : "exists" });
      }
      const groups = await names("getAllEqualLengthNetGroups");
      for (const g of p.equalLength ?? []) {
        if (groups.has(g.name)) {
          out.equalLength.push({ name: g.name, status: "exists" });
          continue;
        }
        out.equalLength.push({ name: g.name, status: await drc.createEqualLengthNetGroup(g.name, g.nets, null) ? "created" : "refused" });
      }
      return out;
    },
    // Read-only: drill and outer diameter of every via, and the hole of every pad that has one (round or slot, plated or not), for the
    // manufacturing check (task #84). Hole shape is [kind, width, height?]; a round hole has no height.
    pcb_dfm_holes: async () => {
      const vias = (await eda.pcb_PrimitiveVia.getAll()).map((v) => ({ hole_mm: toMm(v.getState_HoleDiameter()), pad_mm: toMm(v.getState_Diameter()) }));
      const pads = [];
      for (const pad of await eda.pcb_PrimitivePad.getAll()) {
        const hole = pad.getState_Hole();
        if (!hole || !Number.isFinite(Number(hole[1])))
          continue;
        const w = toMm(Number(hole[1]));
        const shape = pad.getState_Pad?.();
        const pw = Number.isFinite(Number(shape?.[1])) ? toMm(Number(shape[1])) : void 0;
        const ph = Number.isFinite(Number(shape?.[2])) ? toMm(Number(shape[2])) : pw;
        pads.push({ w_mm: w, h_mm: hole[2] === void 0 || !Number.isFinite(Number(hole[2])) ? w : toMm(Number(hole[2])), plated: pad.getState_Metallization() !== false, ...pw !== void 0 ? { pad_w_mm: pw, pad_h_mm: ph } : {} });
      }
      return { vias, pads };
    },
    // Read-only: every drilled pad hole (round or slot) with position, size, rotation, plating and net. The router file lacks the slot
    // cutouts of connector pegs and shields, so the server turns the unconnected ones into keep-outs (no coordinates to guess).
    pcb_hole_keepouts: async () => {
      const holes = [];
      for (const pad of await eda.pcb_PrimitivePad.getAll()) {
        const hole = pad.getState_Hole();
        if (!hole || !Number.isFinite(Number(hole[1])))
          continue;
        const w = toMm(Number(hole[1]));
        const h = hole[2] === void 0 || !Number.isFinite(Number(hole[2])) ? w : toMm(Number(hole[2]));
        holes.push({ x_mm: toMm(pad.getState_X()), y_mm: toMm(pad.getState_Y()), w_mm: w, h_mm: h, rotation: Number(pad.getState_Rotation?.() ?? 0) || 0, plated: pad.getState_Metallization() !== false, net: String(pad.getState_Net?.() ?? "") });
      }
      return { holes };
    },
    pcb_set_layers: async (p) => ({ ok: await eda.pcb_Layer.setTheNumberOfCopperLayers(Number(p.layers)) }),
    pcb_rebuild_pours: async () => {
      const api = eda.pcb_PrimitivePour;
      if (typeof api.rebuildAllCopperRegions === "function") {
        try {
          return { method: "all", filled: (await api.rebuildAllCopperRegions()).length };
        } catch {
        }
      }
      const pours = await eda.pcb_PrimitivePour.getAll();
      const failed = [];
      let filled = 0;
      for (const pour of pours) {
        try {
          if (await pour.rebuildCopperRegion())
            filled++;
        } catch (e) {
          failed.push({ primitiveId: pour.getState_PrimitiveId(), error: e instanceof Error ? e.message : String(e) });
        }
      }
      return { method: "per-pour", pours: pours.length, filled, failed, ...failed.length ? { hint: "Press Shift+B on the PCB tab to rebuild by hand." } : {} };
    },
    pcb_auto_route: async (p) => eda.pcb_Document.autoRouting({
      ...Array.isArray(p.nets) ? { RoutingNets: p.nets.map(String) } : {},
      ...Array.isArray(p.ignoreNets) ? { ignoreNets: p.ignoreNets.map(String) } : {}
    }),
    pcb_export_fab: async () => {
      const files = [
        ["Gerber", await eda.pcb_ManufactureData.getGerberFile()],
        ["pick-and-place", await eda.pcb_ManufactureData.getPickAndPlaceFile(void 0, "csv")],
        ["BOM", await eda.pcb_ManufactureData.getBomFile(void 0, "csv")]
      ];
      const saved = [];
      const missing = [];
      for (const [kind, f] of files) {
        if (f) {
          await eda.sys_FileSystem.saveFile(f);
          saved.push(f.name);
        } else {
          missing.push(kind);
        }
      }
      if (!saved.length)
        throw new Error("EasyEDA produced none of the fab files (Gerber, pick-and-place, BOM)");
      return { saved, missing, ...missing.length ? { warning: `EasyEDA returned no ${missing.join(", ")} file; export it by hand (File > Export).` } : {} };
    }
  };
  for (const [name, fn] of Object.entries(PCB_HANDLERS)) HANDLERS[name] = (p) => inDoc("pcb", () => fn(p));
  var EPCB_LAYER = { TOP: 1, BOTTOM: 2, BOARD_OUTLINE: 11 };
  var toMil = (mm) => Math.round(mm / 0.0254 * 100) / 100;
  var toMm = (mil) => Math.round(mil * 0.0254 * 1e3) / 1e3;
  function rect(p) {
    const poly = eda.pcb_MathPolygon.createPolygon(["R", toMil(Number(p.x_mm) || 0), toMil(Number(p.y_mm) || 0), toMil(Number(p.width_mm)), toMil(Number(p.height_mm)), 0, 0]);
    if (!poly)
      throw new Error("invalid rectangle");
    return poly;
  }
  var chosenBoard = "";
  async function projectDocs() {
    const items = (await eda.dmt_Project.getCurrentProjectInfo())?.data ?? [];
    const all = items.filter((d) => d.itemType === "Board");
    const boards = all.map((b) => String(b.name ?? ""));
    let board = all[0];
    if (chosenBoard) {
      board = all.find((b) => b.name === chosenBoard);
      if (!board) {
        chosenBoard = "";
        throw new Error(`the chosen board is not in this project (boards: ${boards.join(", ") || "none"}); choose one with easyeda_open_document board`);
      }
    }
    const sch = board?.schematic ?? items.find((d) => /schematic/i.test(d.itemType ?? ""));
    const pcb = board?.pcb?.uuid ?? items.find((d) => /^(?:cbb )?pcb$/i.test(d.itemType ?? ""))?.uuid;
    return { pages: sch?.page ?? [], pcb, boards, board: board?.name };
  }
  var settle = () => new Promise((r) => setTimeout(r, 1500));
  async function documentReady(tab) {
    const api = eda.dmt_EditorControl;
    try {
      if (typeof api.waitForDocumentReady === "function" && await api.waitForDocumentReady(tab, 15e3))
        return;
    } catch {
    }
    await settle();
  }
  async function consistent(kind) {
    const api = kind === "pcb" ? eda.pcb_Document : eda.sch_Document;
    try {
      if (typeof api.waitForAllDocsConsistent === "function")
        await api.waitForAllDocsConsistent({ timeoutMs: 2e4 });
    } catch {
    }
  }
  async function open(uuid, wantType) {
    const tab = await eda.dmt_EditorControl.openDocument(uuid);
    if (!tab)
      throw new Error("EasyEDA could not open the document for checking.");
    await documentReady(tab);
    if (wantType === void 0)
      return;
    for (let i = 0; i < 20; i++) {
      if ((await eda.dmt_SelectControl.getCurrentDocumentInfo())?.documentType === wantType)
        return;
      await new Promise((res) => setTimeout(res, 250));
    }
    throw new Error(`EasyEDA did not switch to the ${wantType === 3 ? "PCB" : "schematic"}, so nothing was done. Open it once by hand (double-click it in the project tree), then retry.`);
  }
  async function inDoc(kind, fn) {
    const prev = await eda.dmt_SelectControl.getCurrentDocumentInfo();
    const want = kind === "pcb" ? 3 : 1;
    if (prev?.documentType !== want) {
      const { pages, pcb } = await projectDocs();
      const uuid = kind === "pcb" ? pcb : pages[0]?.uuid;
      if (!uuid)
        throw new Error(kind === "pcb" ? "This project has no PCB yet: Design > Convert to PCB first." : "This project has no schematic.");
      await open(uuid, want);
    }
    try {
      await consistent(kind);
      return await fn();
    } finally {
      if (prev?.tabId && prev.documentType !== want)
        await eda.dmt_EditorControl.activateDocument(prev.tabId).catch(() => {
        });
    }
  }
  async function assertDocument(expectUuid) {
    if (expectUuid === void 0)
      return;
    const doc = await eda.dmt_SelectControl.getCurrentDocumentInfo();
    if (doc?.uuid !== String(expectUuid))
      throw new Error(`the open document (${doc?.uuid ?? "unknown"}) is not the one this checkpoint came from; nothing was restored`);
  }
  async function occupiedPoints() {
    const pts = /* @__PURE__ */ new Set();
    for (const c of await eda.sch_PrimitiveComponent.getAll(void 0, false)) {
      if (c.getState_ComponentType() === "sheet")
        continue;
      for (const q of await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId()) ?? [])
        pts.add(`${q.getState_X()},${q.getState_Y()}`);
    }
    return pts;
  }
  async function usedDesignators() {
    return new Set((await eda.sch_PrimitiveComponent.getAll(void 0, true)).map((c) => String(c.getState_Designator())));
  }
  async function numberParts(comps, used) {
    let designator = String(comps[0].getState_Designator());
    if (designator.endsWith("?")) {
      const prefix = designator.slice(0, -1) || "U";
      let n = 1;
      while (used.has(`${prefix}${n}`)) n++;
      designator = `${prefix}${n}`;
    }
    used.add(designator);
    for (const c of comps) {
      if (String(c.getState_Designator()) !== designator)
        await eda.sch_PrimitiveComponent.modify(c.getState_PrimitiveId(), { designator });
    }
    return designator;
  }
  var SUBPART_DX = 500;
  var withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} did not return within ${ms / 1e3}s`)), ms))]);
  async function placeDevice(dev, x, y, rotation) {
    const item = await withTimeout(eda.lib_Device.get(dev.uuid, dev.libraryUuid), 15e3, "reading the device").catch(() => void 0);
    const subs = item?.subPartNames ?? [];
    const names = subs.length > 1 ? subs : [void 0];
    const comps = [];
    for (let i = 0; i < names.length; i++) {
      const c = await withTimeout(eda.sch_PrimitiveComponent.create(dev, x + i * SUBPART_DX, y, names[i], rotation, false, true, true), 3e4, `placing ${names[i] ? `sub-part ${names[i]}` : "the part"}`);
      if (!c)
        throw new Error(`EasyEDA could not place ${names[i] ? `sub-part ${names[i]}` : "the part"} (bad uuid, or no schematic page open?)`);
      comps.push(c);
    }
    return comps;
  }
  async function connectPin(partId, pinKey, net, occupied) {
    let pins = [];
    let pin;
    const all = [];
    for (const id of Array.isArray(partId) ? partId : [partId]) {
      pins = await pinsOf(id);
      pin = pins.find((x) => x.number === pinKey) ?? pins.find((x) => x.name === pinKey);
      if (pin)
        break;
      all.push(...pins.map((x) => `${x.number}:${x.name}`));
    }
    if (!pin)
      throw new Error(`pin "${pinKey}" not found. Pins: ${all.join(", ")}`);
    const [ex, ey] = staggeredStubEnd(pin, pins, occupied, STUB);
    if (occupied.has(`${ex},${ey}`))
      throw new Error(`stub end (${ex},${ey}) would touch another pin or label; move the part first`);
    const wire = await eda.sch_PrimitiveWire.create([pin.x, pin.y, ex, ey]);
    if (!wire)
      throw new Error("EasyEDA could not create the wire");
    const kind = labelKind(net);
    const label = kind === "port" ? await eda.sch_PrimitiveComponent.createNetPort("BI", net, ex, ey, portRotation(pin, { x: ex, y: ey })) : await eda.sch_PrimitiveComponent.createNetFlag(kind === "ground" ? "Ground" : "Power", net, ex, ey, 0);
    if (!label)
      throw new Error("wire drawn but EasyEDA could not create the net label");
    occupied.add(`${ex},${ey}`);
    return { wireId: wire.getState_PrimitiveId(), labelId: label.getState_PrimitiveId(), net, from: [pin.x, pin.y], to: [ex, ey] };
  }
  async function resolvePart(part) {
    for (const c of await eda.sch_PrimitiveComponent.getAll(void 0, false)) {
      if (c.getState_ComponentType() === "part" && (String(c.getState_Designator()) === part || c.getState_PrimitiveId() === part))
        return c.getState_PrimitiveId();
    }
    throw new Error(`no part "${part}" on the open page`);
  }
  async function movePart(part, x, y) {
    const id = await resolvePart(part);
    const key = (px, py) => `${px},${py}`;
    const labels = /* @__PURE__ */ new Map();
    const otherPins = /* @__PURE__ */ new Set();
    for (const c of await eda.sch_PrimitiveComponent.getAll(void 0, false)) {
      const t = c.getState_ComponentType();
      if (t === "sheet" || c.getState_PrimitiveId() === id)
        continue;
      const isLabel = t === "netflag" || t === "netport" || t === "offPageConnector";
      const name = isLabel ? String(c.getState_OtherProperty()?.["Global Net Name"] || c.getState_Name() || "") : "";
      for (const q of await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId()) ?? []) {
        if (isLabel && name)
          labels.set(key(q.getState_X(), q.getState_Y()), { id: c.getState_PrimitiveId(), name });
        else otherPins.add(key(q.getState_X(), q.getState_Y()));
      }
    }
    const wires = (await eda.sch_PrimitiveWire.getAll()).map((w) => {
      const raw = w.getState_Line();
      const f = (Array.isArray(raw[0]) ? raw : [raw]).flat();
      const pts = [];
      for (let i = 0; i + 1 < f.length; i += 2) pts.push(key(f[i], f[i + 1]));
      return { id: w.getState_PrimitiveId(), net: w.getState_Net(), pts };
    });
    const pins = await pinsOf(id);
    const plan = [];
    const remove = /* @__PURE__ */ new Set();
    for (const pin of pins) {
      const here = key(pin.x, pin.y);
      const nets = /* @__PURE__ */ new Set();
      if (labels.has(here)) {
        nets.add(labels.get(here).name);
        remove.add(labels.get(here).id);
      }
      if (otherPins.has(here))
        throw new Error(`pin ${pin.number} touches another part or symbol directly; not moving ${part}`);
      const pinWires = wires.filter((w) => w.pts.includes(here));
      for (const w of pinWires) {
        if (w.pts.some((pt) => pt !== here && otherPins.has(pt)))
          throw new Error(`pin ${pin.number} is wired directly to another part; not moving ${part}`);
        if (w.net)
          nets.add(w.net);
        remove.add(w.id);
        for (const pt of w.pts) {
          if (labels.has(pt)) {
            nets.add(labels.get(pt).name);
            remove.add(labels.get(pt).id);
          }
        }
      }
      if (nets.size > 1)
        throw new Error(`pin ${pin.number} touches several nets (${[...nets].join(", ")}); fix that before moving ${part}`);
      if (pinWires.length && !nets.size)
        throw new Error(`pin ${pin.number} is on a wire with no net name or label, so it could not be reconnected; label that net first, then move ${part}`);
      if (nets.size)
        plan.push({ pin: pin.number, net: [...nets][0] });
    }
    const before = await eda.sys_FileManager.getDocumentSource().catch(() => void 0);
    const undo = async (why) => {
      const back = before ? await eda.sys_FileManager.setDocumentSource(before).catch(() => false) : false;
      throw new Error(`${why}; ${back ? `the page was put back as it was, ${part} did not move` : `the page could NOT be put back: check ${part}'s connections (or restore a schematic checkpoint)`}`);
    };
    if (remove.size) {
      await Promise.allSettled([eda.sch_PrimitiveWire.delete([...remove]), eda.sch_PrimitiveComponent.delete([...remove])]);
    }
    if (!await eda.sch_PrimitiveComponent.modify(id, { x, y }).catch(() => false))
      return undo(`EasyEDA could not move ${part}`);
    const occupied = await occupiedPoints();
    const reconnected = [];
    for (const { pin, net } of plan) reconnected.push({ pin, net, ...await connectPin(id, pin, net, occupied).then(() => ({ ok: true }), (e) => ({ ok: false, error: describeError(e) })) });
    const failed = reconnected.filter((r) => !r.ok);
    if (failed.length)
      return undo(`pin ${failed.map((f) => `${f.pin} (${f.net}): ${f.error}`).join("; ")} could not be reconnected`);
    return { to: [x, y], removed: remove.size, reconnected, atomic: !!before };
  }
  var STUB = 30;
  async function pinsOf(primitiveId) {
    const pins = await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(primitiveId);
    if (!pins)
      throw new Error(`no component with primitiveId ${primitiveId}`);
    return pins.map((p) => ({ number: p.getState_PinNumber(), name: p.getState_PinName(), x: p.getState_X(), y: p.getState_Y() }));
  }
  function describeError(err) {
    if (err && typeof err === "object") {
      const own = JSON.stringify(err, Object.getOwnPropertyNames(err));
      const msg = err instanceof Error ? err.message : "";
      return msg && msg !== "[object Object]" && own === "{}" ? msg : `${msg ? `${msg} ` : ""}${own}`;
    }
    return String(err);
  }
  function reply(msg) {
    eda.sys_WebSocket.send(WS_ID, JSON.stringify(msg));
  }
  var PAIR_KEY = "pairCode";
  var currentChallenge = "";
  var verifiedSid = "";
  var welcomeSeen = false;
  var myNonce = "";
  var prompting = false;
  function randomHex(bytes) {
    const buf = new Uint8Array(bytes);
    const c = globalThis.crypto;
    if (c?.getRandomValues)
      c.getRandomValues(buf);
    else for (let i = 0; i < bytes; i++) buf[i] = Math.floor(Math.random() * 256);
    return [...buf].map((x) => x.toString(16).padStart(2, "0")).join("");
  }
  function storedCode() {
    try {
      return normalizePairingCode(eda.sys_Storage.getExtensionUserConfig(PAIR_KEY));
    } catch {
      return "";
    }
  }
  function sendHello(challenge, code) {
    myNonce = randomHex(16);
    helloAt = Date.now();
    reply({ type: "hello", nonce: myNonce, proof: hmacSha256Hex(code, `ext|${challenge}`) });
  }
  function onChallenge(challenge) {
    currentChallenge = challenge;
    verifiedSid = "";
    welcomeSeen = false;
    const code = storedCode();
    if (code)
      return sendHello(challenge, code);
    if (prompting)
      return;
    prompting = true;
    try {
      askForCode(challenge);
    } catch (err) {
      prompting = false;
      toast(`Cannot show the pairing dialog (${describeError(err)}). Please report this.`, "error");
    }
  }
  function askForCode(challenge) {
    eda.sys_Dialog.showInputDialog(
      'Enter the pairing code Claude shows (ask Claude: "check the bridge status").',
      "You only need to do this once.",
      "Pair Claude Bridge",
      "text",
      "",
      { placeholder: "XXXX-XXXX-XXXX-XXXX", maxlength: 24 },
      (value) => {
        prompting = false;
        const entered = normalizePairingCode(value);
        if (!entered)
          return;
        void eda.sys_Storage.setExtensionUserConfig(PAIR_KEY, entered);
        sendHello(challenge, entered);
      }
    );
  }
  function onPairingMessage(msg) {
    if (msg.type === "heartbeat")
      return true;
    if (msg.type === "challenge") {
      onChallenge(String(msg.nonce ?? ""));
      return true;
    }
    if (msg.type === "welcome") {
      welcomeSeen = true;
      const code = storedCode();
      if (code && myNonce && currentChallenge && msg.proof === hmacSha256Hex(code, `srv|${myNonce}`)) {
        verifiedSid = currentChallenge;
        if (!announced)
          toast("Claude bridge connected", "success");
        announced = true;
      } else {
        toast("The program on the Claude port failed the pairing check; not connecting. Restart Claude Code and click Claude > Connect.", "error");
        stopRetrying();
        eda.sys_WebSocket.close(WS_ID, 1e3, "server failed pairing");
      }
      return true;
    }
    if (msg.type === "rejected") {
      const reason = String(msg.reason ?? "");
      if (reason.includes("wrong pairing code"))
        void eda.sys_Storage.setExtensionUserConfig(PAIR_KEY, "");
      if (/wrong pairing code|too many/.test(reason))
        stopRetrying();
      toast(`Claude bridge: ${msg.reason ?? "rejected"}. Click Claude > Connect to try again.`, "error");
      return true;
    }
    return false;
  }
  async function onMessage(event) {
    let id;
    try {
      const msg = JSON.parse(String(event.data));
      lastSeen = Date.now();
      if (onPairingMessage(msg))
        return;
      id = msg.id;
      if (!verifiedSid || msg.sid !== verifiedSid)
        throw new Error(`not paired: ${verifiedSid ? "request is not from the verified session" : `the server has not passed the pairing check (challenge ${myNonce ? "answered" : "not seen"}, welcome ${welcomeSeen ? "seen but proof wrong" : "not seen"})`}`);
      const handler = Object.prototype.hasOwnProperty.call(HANDLERS, msg.method) ? HANDLERS[msg.method] : void 0;
      if (!handler)
        throw new Error(`method not allowed: ${msg.method}`);
      reply({ id, result: await handler(msg.params ?? {}) });
    } catch (err) {
      const msg = describeError(err);
      reply({ id, error: msg });
    }
  }
  function toast(message, type) {
    eda.sys_ToastMessage.showMessage(message, type);
  }
  var RETRY_TIMER = "claude-bridge-retry";
  var announced = false;
  function register() {
    return eda.sys_WebSocket.register(WS_ID, serverUrl(), onMessage, () => {
    });
  }
  var lastSeen = 0;
  var helloAt = 0;
  function retryTick() {
    if (retryDecision({ verified: !!verifiedSid, lastSeen, prompting, helloAt }, Date.now()) === "wait")
      return;
    verifiedSid = "";
    try {
      eda.sys_WebSocket.close(WS_ID, 1e3, "reconnect");
    } catch {
    }
    try {
      register();
    } catch {
    }
  }
  function startRetrying() {
    stopRetrying();
    eda.sys_Timer.setIntervalTimer(RETRY_TIMER, 3e3, retryTick);
  }
  function stopRetrying() {
    try {
      eda.sys_Timer.clearIntervalTimer(RETRY_TIMER);
    } catch {
    }
  }
  var CONSENT_KEY = "autoConnect";
  function activate() {
    try {
      if (eda.sys_Storage.getExtensionUserConfig(CONSENT_KEY) !== true)
        return;
      startRetrying();
    } catch {
    }
  }
  function connect() {
    try {
      try {
        eda.sys_WebSocket.close(WS_ID, 1e3, "reconnect");
      } catch {
      }
      announced = false;
      void eda.sys_Storage.setExtensionUserConfig(CONSENT_KEY, true);
      verifiedSid = "";
      helloAt = 0;
      register();
      startRetrying();
      toast("Connecting to Claude... (is Claude Code running with the easyeda plugin?)", "info");
    } catch (err) {
      toast(`Cannot connect. Enable "Allow External Interaction" for Claude Bridge in Extension Manager. (${err})`, "error");
    }
  }
  function resetPairing() {
    try {
      void eda.sys_Storage.setExtensionUserConfig(PAIR_KEY, "");
    } catch {
    }
    toast("Pairing code cleared. Connecting: enter the code Claude shows.", "info");
    connect();
  }
  function choosePort() {
    try {
      eda.sys_Dialog.showInputDialog(
        `Port of the Claude session to connect to: ${BRIDGE_PORTS.join(", ")}. 52741 is the first session; ask Claude "check the bridge status" to see its port.`,
        `Now: ${serverUrl().split(":").pop()}`,
        "Claude Bridge port",
        "text",
        "",
        { placeholder: "52741", maxlength: 5 },
        (value) => {
          const p = Number(String(value ?? "").trim());
          if (!BRIDGE_PORTS.includes(p)) {
            if (String(value ?? "").trim())
              toast(`Not a Claude Bridge port. Use one of ${BRIDGE_PORTS.join(", ")}.`, "error");
            return;
          }
          void Promise.resolve(eda.sys_Storage.setExtensionUserConfig(PORT_KEY, p)).then(() => connect());
        }
      );
    } catch (err) {
      toast(`Cannot show the port dialog (${describeError(err)}).`, "error");
    }
  }
  function disconnect() {
    try {
      eda.sys_Timer.clearIntervalTimer(RETRY_TIMER);
      void eda.sys_Storage.setExtensionUserConfig(CONSENT_KEY, false);
      eda.sys_WebSocket.close(WS_ID, 1e3, "user");
    } catch {
    }
    toast("Claude bridge disconnected", "info");
  }
  return __toCommonJS(index_exports);
})();
