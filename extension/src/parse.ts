// Pure helpers, no `eda` access, so they run under plain Node: `node --experimental-strip-types test/parse.test.ts`.

/** Protel2 netlist -> [{net, pins: ['U1-3', ...]}]. Net blocks look like "(\nGND\nU1-4\nC1-2\n)". */
export function parseProtelNets(netlist: string): Array<{ net: string; pins: string[] }> {
	const nets: Array<{ net: string; pins: string[] }> = [];
	let block: string[] | null = null;
	for (const line of netlist.split(/\r?\n/).map(s => s.trim())) {
		if (line === '(') {
			block = [];
		}
		else if (line === ')' && block) {
			const [net, ...pins] = block;
			if (net)
				nets.push({ net, pins });
			block = null;
		}
		else if (block && line) {
			block.push(line);
		}
	}
	return nets;
}

/** flagNet: net label/port (joins by name). link: pins of one short symbol (joined together). noConnect: NC marker. */
export interface GeoPin { ref: string; x: number; y: number; flagNet?: string; link?: string; noConnect?: boolean }
export interface GeoWire { line: number[] | number[][]; net?: string }

/**
 * Connectivity from drawing geometry, for EasyEDA 3.x where every netlist API returns ''.
 * Connected = same point; a pin on a wire end/bend point; a wire end lying on another wire (T-junction). Net flags (flagNet) and wire net names
 * join groups with the same name across the sheet. Returns nets plus pins touching nothing.
 * shortcut: O(points x segments) scan - fine for a few thousand wires, grid-bucket it if sheets get bigger.
 */
export function buildNets(pins: GeoPin[], wires: GeoWire[]): { nets: Array<{ net: string; pins: string[] }>; unconnected: string[] } {
	const parent = new Map<string, string>();
	const find = (k: string): string => {
		if (!parent.has(k))
			parent.set(k, k);
		let r = k;
		while (parent.get(r) !== r) r = parent.get(r)!;
		parent.set(k, r);
		return r;
	};
	const union = (a: string, b: string): void => void parent.set(find(a), find(b));
	const key = (x: number, y: number): string => `${Math.round(x * 100) / 100},${Math.round(y * 100) / 100}`;

	const segs: Array<[number, number, number, number]> = [];
	const vertices = new Set<string>(); // every wire end and bend point
	const ends: Array<[number, number]> = [];
	const names = new Map<string, string>(); // net name -> a point key in that net
	const nameAt = (name: string | undefined, k: string): void => {
		if (!name)
			return;
		const other = names.get(name);
		other ? union(k, other) : names.set(name, k);
	};
	for (const w of wires) {
		// Flat line = independent segments, 4 numbers each [x1,y1,x2,y2, x3,y3,x4,y4, ...] (seen live on EasyEDA 3.2;
		// reading it as one polyline invented diagonal links that merged every net). Nested = one polyline per array.
		const flat = !Array.isArray(w.line[0]);
		const wireSegs: Array<[number, number, number, number]> = [];
		if (flat) {
			const l = w.line as number[];
			for (let i = 0; i + 3 < l.length; i += 4) wireSegs.push([l[i], l[i + 1], l[i + 2], l[i + 3]]);
		}
		else {
			for (const p of w.line as number[][]) {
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
	const onSeg = (x: number, y: number, [x1, y1, x2, y2]: [number, number, number, number]): boolean =>
		Math.abs((x2 - x1) * (y - y1) - (y2 - y1) * (x - x1)) < 0.01 * Math.hypot(x2 - x1, y2 - y1)
		&& x >= Math.min(x1, x2) - 0.01 && x <= Math.max(x1, x2) + 0.01 && y >= Math.min(y1, y2) - 0.01 && y <= Math.max(y1, y2) + 0.01;
	const touched = new Set<string>();
	const attach = (x: number, y: number): void => {
		const k = key(x, y);
		find(k);
		for (const s of segs) {
			if (onSeg(x, y, s)) {
				union(k, key(s[0], s[1]));
				touched.add(k);
			}
		}
	};
	for (const [x, y] of ends) attach(x, y); // a wire END on another wire = T-junction
	const ncPoints = new Set<string>();
	const links = new Map<string, string>();
	for (const p of pins) {
		if (p.noConnect) {
			ncPoints.add(key(p.x, p.y)); // a pin under an NC marker is intentionally unconnected
			continue;
		}
		// A pin connects only where a wire ends or bends on it. A wire that merely passes over a pin does not
		// connect it in EasyEDA (seen live: long wires crossing the ESP32 pin column merged every net into one).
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

	// A pin counts as connected if it touches a wire or shares its point with another pin.
	const atPoint = new Map<string, number>();
	for (const p of pins) {
		if (!p.noConnect)
			atPoint.set(key(p.x, p.y), (atPoint.get(key(p.x, p.y)) ?? 0) + 1);
	}
	const rootName = new Map<string, string>();
	for (const [name, k] of names) rootName.set(find(k), name);
	const groups = new Map<string, string[]>();
	const unconnected: string[] = [];
	for (const p of pins) {
		const k = key(p.x, p.y);
		if (p.flagNet || p.link || p.noConnect || ncPoints.has(k))
			continue;
		if (!touched.has(k) && (atPoint.get(k) ?? 0) < 2) {
			unconnected.push(p.ref);
			continue;
		}
		const r = find(k);
		groups.set(r, [...(groups.get(r) ?? []), p.ref]);
	}
	let n = 0;
	const nets = [...groups].map(([r, refs]) => ({ net: rootName.get(r) ?? `N$${++n}`, pins: refs }));
	return { nets, unconnected };
}

/**
 * sch_Drc.check(.., true) returns a grouped tree (top level = {type, count} per category); the leaf items
 * are ISCH_DrcError {type, rule, primitives, net}. The child key is undocumented, so walk every own property.
 */
export function flattenDrc(tree: unknown): unknown[] {
	const out: unknown[] = [];
	const seen = new Set<object>();
	const walk = (node: unknown): void => {
		if (!node || typeof node !== 'object' || seen.has(node))
			return;
		seen.add(node);
		// Leaf: typed ISCH_DrcError has `rule`; what EasyEDA 3.x actually returns (seen live in PCB DRC) has `ruleName`.
		const n = node as { rule?: unknown; ruleName?: unknown; explanation?: { str?: unknown }; obj1?: { typeName?: unknown }; obj2?: { typeName?: unknown }; errorType?: unknown };
		if (!Array.isArray(node) && typeof n.rule === 'string') {
			out.push(node);
			return;
		}
		if (!Array.isArray(node) && typeof n.ruleName === 'string') {
			// Keep what a reviewer needs; drop UI fields (visible, globalIndex, parentId...).
			out.push({ type: n.errorType, rule: n.ruleName, objects: [n.obj1?.typeName, n.obj2?.typeName].filter(Boolean), explanation: n.explanation?.str });
			return;
		}
		for (const key of Object.getOwnPropertyNames(node))
			walk((node as Record<string, unknown>)[key]);
	};
	walk(tree);
	return out;
}

/** Merge per-page results: named nets (labels, off-page connectors) join across pages; unnamed nets stay per page. */
export function mergePages(pages: Array<{ page: string; nets: Array<{ net: string; pins: string[] }>; unconnected: string[] }>): { nets: Array<{ net: string; pins: string[] }>; unconnected: string[] } {
	const byName = new Map<string, string[]>();
	for (const { page, nets } of pages) {
		for (const { net, pins } of nets) {
			const name = net.startsWith('N$') && pages.length > 1 ? `${page}/${net}` : net;
			byName.set(name, [...(byName.get(name) ?? []), ...pins]);
		}
	}
	return { nets: [...byName].map(([net, pins]) => ({ net, pins })), unconnected: pages.flatMap(p => p.unconnected) };
}

/**
 * Where a labelled stub from `pin` should end: outward from the edge of the part the pin sits on (leftmost pin column
 * goes left, rightmost right, top row up, bottom row down; a single column of pins, as on a header, goes left).
 * Replaces a centroid rule that, seen live on an ESP32 module, sent end-of-column pins vertical so their stubs
 * overlapped and EasyEDA merged them, shorting GND, 3V3 and EN.
 */
export function stubEnd(pin: { x: number; y: number }, pins: Array<{ x: number; y: number }>, len: number): [number, number] {
	const xs = pins.map(p => p.x);
	const ys = pins.map(p => p.y);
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

/**
 * B10 (gap G22): labels on neighbouring pins (10 units apart) stacked on each other. A label that would land within 25 units of an
 * occupied point gets a longer stub, staggered by 40 per step (three steps at most). The caller still refuses an exact clash.
 */
export function staggeredStubEnd(pin: { x: number; y: number }, pins: Array<{ x: number; y: number }>, occupied: Set<string>, len: number): [number, number] {
	const near = (x: number, y: number): boolean => [...occupied].some((k) => {
		const [ox, oy] = k.split(',').map(Number);
		return (ox !== x || oy !== y) && Math.abs(ox - x) < 25 && Math.abs(oy - y) < 25;
	});
	let end = stubEnd(pin, pins, len);
	for (let step = 1; step <= 3 && near(end[0], end[1]); step++)
		end = stubEnd(pin, pins, len + 40 * step);
	return end;
}

/** Which net-label symbol a net gets: GND-like -> ground flag, supply-like -> power flag, everything else -> net port. */
export function labelKind(net: string): 'ground' | 'power' | 'port' {
	if (/^[ADP]?GND\w*$/i.test(net) || /^VSS/i.test(net))
		return 'ground';
	// VBAT_SENSE, VBUS_ADC, VCC_EN... are signals that only mention a rail: a power flag there misleads (F4, seen live).
	if (/^(?:VBUS|VCC|VDD|VIN|VBAT|BATT|\+?\d+V\d*)/i.test(net) && !/SENSE|ADC|DIV|_EN$|PG$|PGOOD|DET/i.test(net))
		return 'power';
	return 'port';
}

/** Rotation that points a net port away from its pin (stub direction pin -> end). */
export function portRotation(pin: { x: number; y: number }, end: { x: number; y: number }): 0 | 90 | 180 | 270 {
	if (end.x < pin.x)
		return 180;
	if (end.x > pin.x)
		return 0;
	return end.y > pin.y ? 90 : 270;
}

/** Sheet sizes in schematic units (0.01 inch), as EasyEDA stores Width/Height on the sheet frame. */
/** EasyEDA copper layer id for a pour (EPCB_LayerId: TOP 1, BOTTOM 2, INNER_1 15, INNER_2 16). Never guesses. */
export function pourLayerId(layer: unknown): number {
	const id = ({ top: 1, bottom: 2, inner1: 15, inner2: 16 } as Record<string, number>)[String(layer)];
	if (!id)
		throw new Error(`unknown copper layer "${String(layer)}": use top, bottom, inner1 or inner2`);
	return id;
}

/** Which PCB object kind an id belongs to, from the id lists of each kind; undefined = not found. */
export function deletableKind<K extends string>(id: string, sets: Record<K, Set<string>>): K | undefined {
	return (Object.keys(sets) as K[]).find(k => sets[k].has(id));
}

/** Sheet-size table follows. */
export const SHEET_SIZES: Record<string, [number, number]> = { A4: [1170, 825], A3: [1654, 1169], A2: [2339, 1654], A1: [3311, 2339] };

/**
 * Change the sheet frame size inside a page's document source. EasyEDA refuses modify() on the sheet frame, but
 * editing its Page Size / Width / Height ATTR records (with tickets above every existing one) and restoring the
 * source works - verified live on 3.2.209 (A4 -> A3), followed by a save to redraw the frame.
 */
export function setSheetSize(source: string, size: string): { source: string; changed: string[] } {
	const dims = SHEET_SIZES[size];
	if (!dims)
		throw new Error(`unknown sheet size ${size}; known: ${Object.keys(SHEET_SIZES).join(', ')}`);
	const lines = source.split('\n');
	const head = (l: string): { id?: string; ticket?: number } | undefined => {
		const i = l.indexOf('||');
		if (i < 0)
			return undefined;
		try {
			return JSON.parse(l.slice(0, i));
		}
		catch {
			return undefined;
		}
	};
	let ticket = Math.max(0, ...lines.map(l => head(l)?.ticket ?? 0));
	const sizeAttr = lines.find(l => l.includes('"key":"Page Size"'));
	const sheetId = sizeAttr?.match(/"parentId":"([^"]+)"/)?.[1];
	if (!sheetId)
		throw new Error('no sheet frame with a Page Size attribute on this page');
	const want: Record<string, string> = { 'Page Size': size, 'Width': String(dims[0]), 'Height': String(dims[1]) };
	const changed: string[] = [];
	const out = lines.map((l) => {
		if (!l.includes(`"parentId":"${sheetId}"`))
			return l;
		const i = l.indexOf('||');
		const h = head(l);
		const raw = l.slice(i + 2).replace(/\|\s*$/, '');
		let body: { key?: string; value?: unknown };
		try {
			body = JSON.parse(raw);
		}
		catch {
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
	return { source: out.join('\n'), changed };
}

/** LCSC number of a library search item. EasyEDA 3.2 had it as `supplierId`; other versions may keep it in otherProperty. */
export function lcscOf(item: unknown): string | undefined {
	const it = item as { supplierId?: unknown, otherProperty?: Record<string, unknown> } | undefined;
	for (const v of [it?.supplierId, ...Object.values(it?.otherProperty ?? {})]) {
		if (typeof v === 'string' && /^C\d+$/i.test(v.trim()))
			return v.trim().toUpperCase();
	}
	return undefined;
}

/** Map requested LCSC numbers to the search items that carry that number (never guesses by position). */
export function matchLcsc<T>(devices: T[], ids: string[]): Map<string, T> {
	const out = new Map<string, T>();
	for (const d of devices) {
		const id = lcscOf(d);
		if (id && ids.includes(id) && !out.has(id))
			out.set(id, d);
	}
	return out;
}

// --- Pairing (bridge authentication) --------------------------------------------------------------------
// Dependency-free SHA-256/HMAC: the EasyEDA extension runtime is not guaranteed to expose Web Crypto.
// Verified against node:crypto in test/parse.test.ts.
const SHA256_K = [
	0x428A2F98, 0x71374491, 0xB5C0FBCF, 0xE9B5DBA5, 0x3956C25B, 0x59F111F1, 0x923F82A4, 0xAB1C5ED5,
	0xD807AA98, 0x12835B01, 0x243185BE, 0x550C7DC3, 0x72BE5D74, 0x80DEB1FE, 0x9BDC06A7, 0xC19BF174,
	0xE49B69C1, 0xEFBE4786, 0x0FC19DC6, 0x240CA1CC, 0x2DE92C6F, 0x4A7484AA, 0x5CB0A9DC, 0x76F988DA,
	0x983E5152, 0xA831C66D, 0xB00327C8, 0xBF597FC7, 0xC6E00BF3, 0xD5A79147, 0x06CA6351, 0x14292967,
	0x27B70A85, 0x2E1B2138, 0x4D2C6DFC, 0x53380D13, 0x650A7354, 0x766A0ABB, 0x81C2C92E, 0x92722C85,
	0xA2BFE8A1, 0xA81A664B, 0xC24B8B70, 0xC76C51A3, 0xD192E819, 0xD6990624, 0xF40E3585, 0x106AA070,
	0x19A4C116, 0x1E376C08, 0x2748774C, 0x34B0BCB5, 0x391C0CB3, 0x4ED8AA4A, 0x5B9CCA4F, 0x682E6FF3,
	0x748F82EE, 0x78A5636F, 0x84C87814, 0x8CC70208, 0x90BEFFFA, 0xA4506CEB, 0xBEF9A3F7, 0xC67178F2,
];
const ror = (x: number, n: number) => (x >>> n) | (x << (32 - n));

export function sha256(data: Uint8Array): Uint8Array {
	const padded = new Uint8Array(((data.length + 9 + 63) >> 6) << 6);
	padded.set(data);
	padded[data.length] = 0x80;
	const view = new DataView(padded.buffer);
	const bits = data.length * 8;
	view.setUint32(padded.length - 8, Math.floor(bits / 0x100000000));
	view.setUint32(padded.length - 4, bits >>> 0);
	const h = [0x6A09E667, 0xBB67AE85, 0x3C6EF372, 0xA54FF53A, 0x510E527F, 0x9B05688C, 0x1F83D9AB, 0x5BE0CD19];
	const w = new Uint32Array(64);
	for (let off = 0; off < padded.length; off += 64) {
		for (let i = 0; i < 16; i++)
			w[i] = view.getUint32(off + i * 4);
		for (let i = 16; i < 64; i++) {
			const s0 = ror(w[i - 15], 7) ^ ror(w[i - 15], 18) ^ (w[i - 15] >>> 3);
			const s1 = ror(w[i - 2], 17) ^ ror(w[i - 2], 19) ^ (w[i - 2] >>> 10);
			w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
		}
		let [a, b, c, d, e, f, g, k] = h;
		for (let i = 0; i < 64; i++) {
			const t1 = (k + (ror(e, 6) ^ ror(e, 11) ^ ror(e, 25)) + ((e & f) ^ (~e & g)) + SHA256_K[i] + w[i]) >>> 0;
			const t2 = ((ror(a, 2) ^ ror(a, 13) ^ ror(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
			k = g;
			g = f;
			f = e;
			e = (d + t1) >>> 0;
			d = c;
			c = b;
			b = a;
			a = (t1 + t2) >>> 0;
		}
		h[0] = (h[0] + a) >>> 0;
		h[1] = (h[1] + b) >>> 0;
		h[2] = (h[2] + c) >>> 0;
		h[3] = (h[3] + d) >>> 0;
		h[4] = (h[4] + e) >>> 0;
		h[5] = (h[5] + f) >>> 0;
		h[6] = (h[6] + g) >>> 0;
		h[7] = (h[7] + k) >>> 0;
	}
	const out = new Uint8Array(32);
	const ov = new DataView(out.buffer);
	h.forEach((v, i) => ov.setUint32(i * 4, v));
	return out;
}

/** UTF-8 bytes; TextEncoder when the runtime has it (not guaranteed inside EasyEDA), else a manual encoder. */
export function utf8(s: string): Uint8Array {
	if (typeof TextEncoder !== 'undefined')
		return new TextEncoder().encode(s);
	const out: number[] = [];
	for (const ch of s) {
		const c = ch.codePointAt(0)!;
		if (c < 0x80)
			out.push(c);
		else if (c < 0x800)
			out.push(0xC0 | (c >> 6), 0x80 | (c & 63));
		else if (c < 0x10000)
			out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
		else out.push(0xF0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
	}
	return new Uint8Array(out);
}

export function hmacSha256Hex(key: string, message: string): string {
	let k: Uint8Array = utf8(key);
	if (k.length > 64)
		k = sha256(k);
	const block = new Uint8Array(64);
	block.set(k);
	const msg = utf8(message);
	const inner = new Uint8Array(64 + msg.length);
	const outer = new Uint8Array(64 + 32);
	for (let i = 0; i < 64; i++) {
		inner[i] = block[i] ^ 0x36;
		outer[i] = block[i] ^ 0x5C;
	}
	inner.set(msg, 64);
	outer.set(sha256(inner), 64);
	return [...sha256(outer)].map(x => x.toString(16).padStart(2, '0')).join('');
}

/** Pairing codes are shown as XXXX-XXXX-XXXX-XXXX; case, spaces and dashes don't matter. */
export const normalizePairingCode = (s: unknown): string => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * Retry tick (every 5 s): reconnect or wait? EasyEDA keeps a dead socket "registered" after the server restarts,
 * so register() alone is a no-op and the bridge never came back (seen live several times). The server sends a
 * heartbeat every 15 s; a paired link silent for staleMs (two missed heartbeats, 32 s) is dead; measured live with 45 s: the bridge came back by itself after 97 s.
 */
export function retryDecision(s: { verified: boolean, lastSeen: number, prompting: boolean, helloAt: number }, now: number, staleMs = 32000, handshakeMs = 15000): 'wait' | 'reconnect' {
	if (s.verified && now - s.lastSeen < staleMs)
		return 'wait'; // healthy
	if (s.prompting)
		return 'wait'; // the user is typing the pairing code
	if (!s.verified && s.helloAt && now - s.helloAt < handshakeMs)
		return 'wait'; // hello sent, waiting for the server's proof
	return 'reconnect';
}
