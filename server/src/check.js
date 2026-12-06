// Our own schematic check for EasyEDA 3.x, whose ERC returns only counts. Works on the nets result
// ({nets:[{net,pins}], unconnected:[pin refs]}) so every finding names the exact net and pins.

// Keep + and -: BATT+ / BATT- are different nets, not a typo (seen live).
const norm = s => s.toUpperCase().replace(/[\s_.]/g, '');

/**
 * @param {{nets: Array<{net: string, pins: string[]}>, unconnected?: string[]}} r
 * @param {{allowOpen?: string[]}} opts  pins meant to stay open, e.g. ["U8-37", "U8-*"]
 */
export function designCheck(r, { allowOpen = [] } = {}) {
	const findings = [];
	const open = new RegExp(`^(?:${allowOpen.map(p => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')).join('|') || '(?!)'})$`);

	for (const n of r.nets) {
		if (n.pins.length === 1)
			findings.push({ severity: 'error', rule: 'single-pin net', net: n.net, pins: n.pins, fix: `Connect ${n.pins[0]} to the other end of "${n.net}", or check the label name for a typo.` });
	}
	// Names that differ only in case/punctuation are almost always a typo that splits one net into two.
	const byNorm = new Map();
	for (const n of r.nets) byNorm.set(norm(n.net), [...(byNorm.get(norm(n.net)) ?? []), n.net]);
	for (const names of byNorm.values()) {
		if (names.length > 1)
			findings.push({ severity: 'error', rule: 'near-duplicate net names', nets: names, fix: `Rename to one spelling; "${names.join('" and "')}" are separate nets now.` });
	}
	// #92: one supply written two ways on different pages ("+3V3" and "3V3", "3.3V" and "3V3") is two nets. Leading "+" and the
	// "3.3V"/"3V3" spelling are dropped for this check only; a suffix (3V3_A) still makes a different rail.
	const rail = s => norm(String(s).replace(/^\+/, '').replace(/(\d+)\.(\d+)V/i, '$1V$2')).replace(/(\d+)V0$/, '$1V');
	const byRail = new Map();
	for (const n of r.nets) if (/\dV|V\d/i.test(n.net)) byRail.set(rail(n.net), [...(byRail.get(rail(n.net)) ?? []), n.net]);
	for (const names of byRail.values()) {
		if (names.length > 1 && new Set(names.map(norm)).size > 1)
			findings.push({ severity: 'warning', rule: 'same rail, two names', nets: names, fix: `"${names.join('" and "')}" look like one supply written two ways, but they are separate nets: use one name (or join them on purpose).` });
	}
	const unconnected = (r.unconnected ?? []).filter(p => !open.test(p));
	const byPart = new Map();
	for (const p of unconnected) {
		const part = p.slice(0, p.lastIndexOf('-'));
		byPart.set(part, [...(byPart.get(part) ?? []), p]);
	}
	for (const [part, pins] of byPart)
		findings.push({ severity: 'warning', rule: 'unconnected pins', part, pins, fix: 'Connect them, or list them in allowOpen if they are meant to stay open (unused GPIO, NC, mounting tabs).' });

	return {
		ok: !findings.some(f => f.severity === 'error'),
		errors: findings.filter(f => f.severity === 'error').length,
		warnings: findings.filter(f => f.severity === 'warning').length,
		nets: r.nets.length,
		findings,
	};
}

/**
 * Where the DRC says copper is too close to a connector slot ("Slot Region"). The slot objects themselves cannot be read through the
 * API and a keep-out over a wired slot pad would cut the pad off, so the places the DRC names are what the router is told to avoid.
 * Returns [{x_mm, y_mm}] with points closer than 0.3 mm merged.
 */
export function slotViolationPoints(drc) {
  const pts = [];
  for (const v of Array.isArray(drc) ? drc : []) {
    if (!/slot region/i.test(`${v?.obj1 ?? ''} ${v?.obj2 ?? ''}`)) continue;
    const x = Number(v.x_mm), y = Number(v.y_mm);
    if (Number.isFinite(x) && Number.isFinite(y) && !pts.some(p => Math.hypot(p.x_mm - x, p.y_mm - y) < 0.3)) pts.push({ x_mm: x, y_mm: y });
  }
  return pts;
}

/**
 * Verdict for "route, fill, DRC". The autorouter reports success even when it leaves pads unconnected
 * (seen live: "6/6 routed" with 4 gaps), so only the DRC after the pour rebuild decides.
 */
export function judgeRoute(route, drc) {
	const isConn = v => /connection/i.test(String(v?.type ?? ''));
	const list = Array.isArray(drc) ? drc : [];
	const unconnected = list.filter(isConn);
	const other = list.filter(v => !isConn(v));
	const failedNets = Array.isArray(route?.failedNets) ? route.failedNets : [];
	const verdict = !Array.isArray(drc) ? 'unknown' : list.length === 0 && failedNets.length === 0 ? 'clean' : 'needs-work';
	const hints = [];
	if (failedNets.length) hints.push(`Router failed: ${failedNets.join(', ')}. Move parts that block them (easyeda_pcb_place), or relax their width (easyeda_pcb_set_net_width).`);
	if (unconnected.length) hints.push('Unconnected pads/vias even though the router said done: look at each location with easyeda_pcb_nearby; a net routed wider than the space allows is the usual cause (narrow it with easyeda_pcb_set_net_width, delete that net\'s tracks, route again).');
	if (other.length) hints.push('Clearance errors: see violations; delete the tracks of the nets involved and route them again, or restore the checkpoint.');
	// Spare-project run 2026-12-06: connector slot objects are not readable through the API, so the router cannot be told where they are.
	if (other.some(v => /slot region/i.test(`${v?.obj1 ?? ''} ${v?.obj2 ?? ''}`))) hints.push('Slot Region violations: the slot objects of a connector cannot be read through the API, so do not guess `holes` (a guess over a pad disconnected it in a live test). Find the net with easyeda_pcb_nearby at the violation point, delete the tracks of that net, and re-route it by hand away from the connector body, or move the connector so its pads face the free side.');
	return {
		verdict,
		routerSaid: { routed: route?.successNetsCount, total: route?.totalNetsCount, failedNets },
		drc: { total: list.length, clearance: other.length, unconnected: unconnected.length },
		unconnectedAt: unconnected.slice(0, 20).map(v => ({ x_mm: v.x_mm, y_mm: v.y_mm, at: v.obj1 })),
		violations: other.slice(0, 20),
		hints,
	};
}

/**
 * Will these parts fit on this board and still route? Run before placement.
 * parts: [{ref, footprint, w_mm, h_mm}] (bounding boxes); board: {width_mm, height_mm}.
 * Density = part area / usable area. ponytail: thresholds are rules of thumb for 2-layer autorouting
 * (calibrated on one real board), not physics; adjust ok/tight via opts if a board type disagrees.
 */
export function judgeFeasibility(parts, board, opts = {}) {
	const { holes = 0, hole_mm = 2.2, keepout_mm = 1, edge_mm = 0.5, target = 0.4, ok = 0.4, tight = 0.55, impossible = 0.85 } = opts;
	const W = Number(board.width_mm);
	const H = Number(board.height_mm);
	const uw = W - 2 * edge_mm;
	const uh = H - 2 * edge_mm;
	const holeSide = hole_mm + 2 * keepout_mm + edge_mm; // square kept free per corner hole
	const holeArea = holes * holeSide ** 2;
	const usable = uw * uh - holeArea;
	const area = p => p.w_mm * p.h_mm;
	const partArea = parts.reduce((s, p) => s + area(p), 0);
	const density = usable > 0 ? partArea / usable : Infinity;
	const round = (x, d = 1) => Math.round(x * 10 ** d) / 10 ** d;

	const tooBig = parts.filter(p => Math.max(p.w_mm, p.h_mm) > Math.max(uw, uh) || Math.min(p.w_mm, p.h_mm) > Math.min(uw, uh));
	const connectors = parts.filter(p => /^(CN|J|USB|P|XS|X)\d/i.test(p.ref));
	const edgeNeeded = connectors.reduce((s, p) => s + Math.max(p.w_mm, p.h_mm) + 1, 0);
	const edgeAvailable = 2 * (uw + uh) - Math.min(holes, 4) * 2 * holeSide;
	const antennas = parts.filter(p => /ESP32|WROOM|WROVER|NRF5|BLE|WIFI|LORA|ANTENNA|ANT-/i.test(p.footprint ?? ''));

	const problems = [];
	if (tooBig.length) problems.push(`larger than the board: ${tooBig.map(p => `${p.ref} (${round(p.w_mm)} x ${round(p.h_mm)} mm)`).join(', ')}`);
	if (edgeNeeded > edgeAvailable) problems.push(`connectors need ${round(edgeNeeded)} mm of board edge, only ${round(edgeAvailable)} mm free`);
	if (density > impossible) problems.push(`parts cover ${Math.round(density * 100)}% of the usable area`);
	const verdict = problems.length ? 'impossible' : density > tight ? 'too-dense' : density > ok ? 'tight' : 'ok';

	const notes = [];
	if (antennas.length) notes.push(`${antennas.map(p => p.ref).join(', ')}: wireless module, needs one board edge for the antenna and no copper under it`);
	if (holes && verdict !== 'ok') notes.push(`${holes} mounting hole(s) reserve ${round(holeArea)} mm2 at the corners; connectors in corners will compete with them`);
	if (verdict === 'tight') notes.push('expect several fix rounds after autorouting; place and check overlaps carefully');
	if (verdict === 'too-dense') notes.push('the EasyEDA autorouter will likely leave gaps on 2 layers: grow the board, use 4 layers, or smaller footprints');

	// Smallest board with the same aspect ratio that reaches the target density.
	let suggested;
	if (density > target || problems.length) {
		const s = Math.sqrt((partArea / target + holeArea) / (uw * uh));
		const minSide = Math.max(0, ...parts.map(p => Math.max(p.w_mm, p.h_mm))) + 2 * edge_mm;
		suggested = [Math.max(Math.ceil(W * s), Math.ceil(minSide)), Math.max(Math.ceil(H * s), Math.ceil(minSide))];
	}
	return {
		verdict,
		board_mm: [W, H],
		parts: parts.length,
		partArea_mm2: round(partArea),
		usableArea_mm2: round(usable),
		density: round(density, 2),
		edge: { connectors: connectors.map(p => p.ref), needed_mm: round(edgeNeeded), available_mm: round(edgeAvailable) },
		problems,
		notes,
		...(suggested ? { suggestedBoard_mm: suggested, suggestedFor: `density ${target}` } : {}),
	};
}

/**
 * C2: the nets to delete and route again for DRC errors. drc = EasyEDA DRC items; nearby(point) = the copper read around each
 * error point ({tracks, pads, vias} with nets). Nets in keep are never chosen. Returns {nets, points, skipped}.
 */
export function netsToReroute(drc, nearbyAt, keep = []) {
	const points = (Array.isArray(drc) ? drc : []).filter(v => Number.isFinite(v?.x_mm) && Number.isFinite(v?.y_mm)).slice(0, 10);
	const nets = new Set();
	const skipped = new Set();
	points.forEach((pt, i) => {
		const near = nearbyAt[i] ?? {};
		// tracks and vias are what a re-route changes; a pad's net counts only for unconnected errors (the pad itself cannot move)
		const found = [...(near.tracks ?? []), ...(near.vias ?? []), ...(/connection/i.test(String(pt.type ?? '')) ? near.pads ?? [] : [])].map(o => o?.net).filter(Boolean);
		for (const n of found) (keep.includes(n) ? skipped : nets).add(n);
	});
	return { nets: [...nets].sort(), points: points.length, skipped: [...skipped].sort() };
}
