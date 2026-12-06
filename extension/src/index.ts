import type { GeoPin } from './parse';
/**
 * Claude Bridge - EasyEDA Pro side.
 * Connects as a WebSocket CLIENT to the local MCP server (easyeda-plugin/server).
 * Protocol: server sends {id, method, params}; we reply {id, result} or {id, error}.
 */
import manifest from '../extension.json';
import { buildNets, deletableKind, flattenDrc, hmacSha256Hex, labelKind, matchLcsc, mergePages, normalizePairingCode, parseProtelNets, portRotation, pourLayerId, retryDecision, staggeredStubEnd, setSheetSize, stubEnd } from './parse';

// LCSC numbers -> library devices. Matches by the number on each result; ids that no result carries are looked up
// one at a time, where a single result can only be that part (EasyEDA 4.1 stopped putting supplierId on results).
async function lookupLcsc(ids: string[]): Promise<{ found: Map<string, ILIB_DeviceSearchItem>, returned: number, sample?: string[] }> {
	const batch = (await eda.lib_Device.getByLcscIds(ids, undefined, true)) ?? [];
	const found = matchLcsc(batch, ids);
	for (const id of ids) {
		if (found.has(id))
			continue;
		const one = (await eda.lib_Device.getByLcscIds([id], undefined, true)) ?? [];
		if (one.length === 1)
			found.set(id, one[0]);
	}
	const first = batch[0] as unknown as { otherProperty?: Record<string, unknown> } | undefined;
	return { found, returned: batch.length, sample: first ? [...Object.keys(first), ...Object.keys(first.otherProperty ?? {}).map(k => `otherProperty.${k}`)] : undefined };
}

const WS_ID = 'claude-bridge';
// B7: 52741 unless the user chose another port of the server's list (a second Claude session listens on the next free one)
const PORT_KEY = 'bridgePort';
const BRIDGE_PORTS = [52741, 52742, 52743, 52744];
function serverUrl(): string {
	let p = 52741;
	try {
		const stored = Number(eda.sys_Storage.getExtensionUserConfig(PORT_KEY));
		if (BRIDGE_PORTS.includes(stored))
			p = stored;
	}
	catch {}
	return `ws://127.0.0.1:${p}`;
}

type Handler = (params: Record<string, unknown>) => Promise<unknown>;

// Security boundary: ONLY these methods are reachable from the socket. Read methods first, then schematic writes.
// Never dispatch arbitrary `eda.*` names - anything that grabs the port could then drive EasyEDA.
// Exported only so the tests can call handlers against a fake `eda` object; nothing here is reachable by name from the socket.
// A result that reports problems (a positive count or total anywhere in it) but yields no readable items must never read as clean:
// the fab-export gate trusts an empty list. Review of 2026-12-06 (F-16): a non-array object with counts and no rule leaves came back as [].
const positiveCount = (v: unknown, depth = 0): boolean => depth < 6 && v != null && typeof v === 'object'
	&& Object.entries(v as Record<string, unknown>).some(([k, x]) => (/count|total/i.test(k) && Number(x) > 0) || positiveCount(x, depth + 1));
export function settleCheck(tree: unknown, items: unknown[], label: string): void {
	if (!items.length && !Array.isArray(tree) && positiveCount(tree))
		throw new Error(`EasyEDA ${label} reported problems in a format this plugin cannot read; not reporting it as clean. Open the ${label} panel in EasyEDA.`);
}
// A cell that starts with = + - or @ is run as a formula by Excel and LibreOffice: design text must not reach a spreadsheet unescaped.
export const csvSafe = (v: unknown): string => {
	const t = String(v ?? '');
	return /^[=+\-@\t\r]/.test(t) && !/^[+-]?\d+(\.\d+)?$/.test(t) ? `'${t}` : t;
};
export const HANDLERS: Record<string, Handler> = {
	// liveness + which build is installed + the EasyEDA version (getEditorCurrentVersion exists from 3.2.176)
	ping: async () => {
		let edaVersion: string | undefined;
		try {
			edaVersion = eda.sys_Environment.getEditorCurrentVersion(); // synchronous; may be missing before 3.2.176
		}
		catch {}
		return { pong: true, version: manifest.version, eda: edaVersion };
	},
	project_info: async () => eda.dmt_Project.getCurrentProjectInfo(),
	// A new, EMPTY project (task: end-to-end runs in a fresh project). It is not opened and nothing in the open project changes; EasyEDA lists it in
	// the project tree. Documents inside it need project_open first.
	project_create: async (p) => {
		const name = String(p.name ?? '').trim().slice(0, 60);
		if (!name)
			throw new Error('give the project a name');
		const uuid = await eda.dmt_Project.createProject(name);
		if (!uuid)
			throw new Error('EasyEDA could not create the project');
		return { projectUuid: uuid, name, note: 'empty and not opened: use easyeda_project_open to work in it (that discards unsaved changes of the project open now)' };
	},
	// Open another project, which DISCARDS unsaved changes in the one open now (EasyEDA's own warning). With init, also create its board,
	// schematic, first page and PCB so the schematic and PCB tools can start.
	project_open: async (p) => {
		const uuid = String(p.projectUuid ?? '');
		if (!uuid)
			throw new Error('give the project uuid');
		if (!(await eda.dmt_Project.openProject(uuid)))
			throw new Error('EasyEDA could not open that project');
		const ready = eda.dmt_Project as unknown as { waitForReady?: (id?: string, ms?: number) => Promise<boolean> };
		if (typeof ready.waitForReady === 'function')
			await ready.waitForReady(uuid, 30000);
		if (p.init !== true)
			return { opened: uuid };
		// Live test 2026-12-06: EasyEDA 4.1.126 may already give a new project a board with a schematic, a page and a PCB. Creating more would
		// leave a second board and a stray page, so only create what is missing.
		// EasyEDA can add the default board a moment after the project opens (live 2026-12-06: init made a second board): look for up to 8 s
		let boards: unknown[] = [];
		for (let i = 0; i < 16 && !boards.length; i++) {
			boards = (await eda.dmt_Board.getAllBoardsInfo?.()) ?? [];
			if (!boards.length)
				await new Promise(r => setTimeout(r, 500));
		}
		if (boards.length > 0)
			return { opened: uuid, boards: boards.map((b: any) => b.name), note: 'the project already has a board; nothing was created' };
		const sch = await eda.dmt_Schematic.createSchematic();
		const pcb = await eda.dmt_Pcb.createPcb();
		if (!sch || !pcb)
			throw new Error('the project is open but EasyEDA could not create its schematic or PCB');
		const board = await eda.dmt_Board.createBoard(sch, pcb);
		const page = await eda.dmt_Schematic.createSchematicPage(sch);
		if (typeof ready.waitForReady === 'function')
			await ready.waitForReady(uuid, 30000);
		return { opened: uuid, board, schematic: sch, schematicPage: page, pcb };
	},
	// The FOCUSED document, without switching tabs: schematic write tools act on whatever page is focused, so the
	// server's checkpoint check must look at exactly that one.
	document_info: async () => {
		const d = await eda.dmt_SelectControl.getCurrentDocumentInfo();
		return { uuid: d?.documentType === 1 ? d.uuid : undefined, documentType: d?.documentType };
	},
	// Brings the schematic (first page, or `page` by uuid) or the PCB to the front and leaves it there: schematic edits
	// fail while the PCB tab is in front, and Claude had no way to change that (gap G30).
	switch_document: async (p) => {
		const want = p.kind === 'pcb' ? 3 : 1;
		if (p.board !== undefined) {
			chosenBoard = ''; // list every board, whatever was chosen before
			const names = (await projectDocs()).boards;
			if (!names.includes(String(p.board)))
				throw new Error(`no board "${String(p.board)}" in this project (boards: ${names.join(', ') || 'none'})`);
			chosenBoard = String(p.board);
		}
		const { pages, pcb, boards, board } = await projectDocs();
		const uuid = want === 3 ? pcb : (p.page ? pages.find(x => x.uuid === String(p.page))?.uuid : pages[0]?.uuid);
		if (!uuid)
			throw new Error(want === 3 ? 'This project has no PCB yet: Design > Convert to PCB first.' : (p.page ? `No schematic page ${String(p.page)} in this project.` : 'This project has no schematic.'));
		const now = await eda.dmt_SelectControl.getCurrentDocumentInfo();
		if (now?.documentType !== want || now?.uuid !== uuid)
			await open(uuid, want);
		const d = await eda.dmt_SelectControl.getCurrentDocumentInfo();
		return { documentType: d?.documentType, uuid: d?.uuid, pages: pages.map(x => ({ uuid: x.uuid, name: x.name })), pcb, board, boards };
	},
	// Swap the library device of a placed part for another one by LCSC number, keeping its place and wires (gaps G20, G34).
	// EasyEDA decides whether the swap is allowed (same pins within its tolerance) and changes nothing when it says no.
	replace_part: p => inDoc('sch', async () => {
		const lcsc = String(p.lcsc);
		const dev = (await lookupLcsc([lcsc])).found.get(lcsc) as unknown as { libraryUuid?: string, name?: string } | undefined;
		if (!dev?.libraryUuid || !dev.name)
			throw new Error(`${lcsc} was not found in the EasyEDA library (offline mode, or not a library part): nothing was changed`);
		const hits = (await eda.sch_PrimitiveComponent.getAll(undefined, false)).filter(c => c.getState_ComponentType() === 'part' && c.getState_Designator() === String(p.designator));
		if (hits.length !== 1)
			throw new Error(hits.length ? `${String(p.designator)} is a multi-part symbol (${hits.length} parts): replace it by hand` : `no part ${String(p.designator)} on the open page`);
		const now = await eda.dmt_SelectControl.getCurrentDocumentInfo();
		const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
		const page = pages.find(x => x.uuid === now?.uuid);
		const schematic = (await eda.dmt_Schematic.getAllSchematicsInfo()).find(x => x.uuid === (page as unknown as { parentSchematicUuid?: string } | undefined)?.parentSchematicUuid);
		if (!page || !schematic)
			throw new Error('cannot tell which schematic page is open');
		const api = eda.sch_SourcePrimitiveComponent as unknown as { replace?: (o: Record<string, unknown>) => Promise<{ ok: boolean, value?: unknown, error?: { code?: string, message?: string } }> };
		if (typeof api?.replace !== 'function')
			throw new Error('this EasyEDA is older than 4.1.83 and has no replace-part call');
		const project = await eda.dmt_Project.getCurrentProjectInfo();
		const res = await api.replace({ projectId: project?.uuid, schematicName: schematic.name, pageName: page.name, primitiveId: hits[0].getState_PrimitiveId(), libraryUuid: dev.libraryUuid, name: dev.name });
		if (!res?.ok)
			throw new Error(`EasyEDA refused the replacement (${res?.error?.code ?? 'unknown'}): ${res?.error?.message ?? ''}`.trim());
		return { replaced: true, designator: String(p.designator), lcsc, device: dev.name, result: res.value };
	}),
	// currentPage: only the open page (easyeda_schematic_delete_all must not reach other pages).
	components: async p =>
		(await eda.sch_PrimitiveComponent.getAll(undefined, p.currentPage !== true)).map(c => ({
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
			otherProperty: c.getState_OtherProperty(),
		})),
	// getAllNets() only sees wires and returns [] for net-flag-only designs; the netlist has every pin.
	nets: async (params) => {
		// EasyEDA 4.x: the netlist API works. On 3.2 it returns '' (and getNetlistFile never returns), so fall through.
		const raw = await inDoc('sch', () => eda.sch_Netlist.getNetlist('Protel2' as ESYS_NetlistType)).catch(() => '');
		const parsed = raw ? parseProtelNets(raw) : [];
		if (parsed.length)
			return parsed;
		// Derive connectivity from drawing geometry, one page at a time (wires are per page, coordinates too).
		const prev = await eda.dmt_SelectControl.getCurrentDocumentInfo();
		const { pages } = await projectDocs();
		const perPage: Array<{ page: string; nets: Array<{ net: string; pins: string[] }>; unconnected: string[] }> = [];
		const debug: unknown[] = []; // raw geometry per page when params.debug, to diagnose wrong connectivity
		try {
			for (const page of pages) {
				await open(page.uuid);
				const pins: GeoPin[] = [];
				for (const c of await eda.sch_PrimitiveComponent.getAll(undefined, false)) {
					const type = String(c.getState_ComponentType());
					// Net labels join by name; a short symbol ties its own pins; NC markers, diff-pair flags and the
					// sheet frame carry no connection. Parts and CBB blocks are ordinary pins.
					const isNet = type === 'netflag' || type === 'netport' || type === 'offPageConnector';
					if (!isNet && type !== 'part' && type !== 'block_symbol' && type !== 'short_symbol' && type !== 'nonElectrical_symbol')
						continue;
					const flagNet = isNet ? String((c.getState_OtherProperty() as Record<string, unknown> | undefined)?.['Global Net Name'] || c.getState_Name() || '') || undefined : undefined;
					for (const p of await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId()) ?? []) {
						pins.push({
							ref: `${c.getState_Designator() || flagNet || type}-${p.getState_PinNumber()}`,
							x: p.getState_X(),
							y: p.getState_Y(),
							flagNet,
							link: type === 'short_symbol' ? c.getState_PrimitiveId() : undefined,
							noConnect: type === 'nonElectrical_symbol' || undefined,
						});
					}
				}
				const wires = (await eda.sch_PrimitiveWire.getAll()).map(w => ({ id: w.getState_PrimitiveId(), line: w.getState_Line(), net: w.getState_Net() }));
				perPage.push({ page: page.name ?? page.uuid, ...buildNets(pins, wires) });
				if (params.debug)
					debug.push({ page: page.name ?? page.uuid, pins, wires });
			}
		}
		finally {
			if (prev?.tabId)
				await eda.dmt_EditorControl.activateDocument(prev.tabId).catch(() => {});
		}
		return { source: 'geometry', ...mergePages(perPage), ...(params.debug ? { debug } : {}) };
	},
	erc: async () => inDoc('sch', async () => {
		const tree = await eda.sch_Drc.check(true, false, true);
		if (tree == null || typeof tree !== 'object')
			throw new Error(`EasyEDA ERC returned no result (${describeError(tree)}); not reporting it as clean`);
		const items = flattenDrc(tree);
		settleCheck(tree, items, 'ERC');
		if (items.length || !Array.isArray(tree) || !tree.some(g => Number((g as { count?: unknown }).count) > 0))
			return items; // [] = clean, including groups that all report count 0
		// Counts but no leaves (EasyEDA 3.2): say so instead of pretending the list is empty.
		return { counts: tree, note: 'EasyEDA 3.x reports only counts; open Design > Check DRC in EasyEDA for the individual errors' };
	}),
	drc: async () => inDoc('pcb', async () => {
		// EasyEDA >= 4.1.93: per-violation position, objects and clearance. 3.x only has the grouped tree below (no locations).
		if (typeof eda.pcb_Drc.checkDetailed === 'function') {
			const r = await eda.pcb_Drc.checkDetailed();
			if (!Array.isArray(r?.violations))
				throw new Error('EasyEDA DRC returned no result; not reporting it as clean');
			return r.violations.map(v => ({
				type: v.errorType,
				rule: v.ruleName,
				x_mm: toMm(v.position.x),
				y_mm: toMm(v.position.y),
				layers: v.layerIds,
				obj1: `${v.obj1Type} ${v.obj1}`,
				...(v.obj2 ? { obj2: `${v.obj2Type} ${v.obj2}` } : {}),
				// Seen live on 4.1.105: these two are in 10-mil units, minDistance = actual gap (0 = overlapping pads), clearance = the rule.
				...(v.clearance !== undefined ? { actual_mm: toMm((v.minDistance ?? 0) * 10), required_mm: toMm(v.clearance * 10) } : {}),
				explanation: v.explanation,
			}));
		}
		const tree = await eda.pcb_Drc.check(true, false, true);
		// A failed check (false/undefined) must never read as an empty, clean DRC: the fab-export gate trusts it.
		if (tree == null || typeof tree !== 'object')
			throw new Error(`EasyEDA DRC returned no result (${describeError(tree)}); not reporting it as clean`);
		const items = flattenDrc(tree);
		settleCheck(tree, items, 'DRC');
		return items.length || !Array.isArray(tree) || !tree.some(g => Number((g as { count?: unknown }).count) > 0) ? items : tree;
	}),
	// Built from the schematic parts, grouped like JLCPCB's BOM upload (Comment, Designator, Footprint, LCSC Part #).
	// EasyEDA's own getBomFile returned null on 4.1.105, so the plugin no longer depends on it.
	bom: async () => {
		const rows = new Map<string, { comment: string, footprint: string, lcsc: string, refs: string[] }>();
		for (const c of await eda.sch_PrimitiveComponent.getAll(undefined, true)) {
			if (String(c.getState_ComponentType()) !== 'part' || c.getState_AddIntoBom() === false)
				continue;
			const other = (c.getState_OtherProperty() ?? {}) as Record<string, unknown>;
			const isTemplate = (s: unknown) => typeof s !== 'string' || !s || s.startsWith('=');
			const value = [other.Value, other['Manufacturer Part'], c.getState_ManufacturerId(), c.getState_Name()].find(s => !isTemplate(s)) as string | undefined;
			const row = { comment: value ?? '', footprint: String(c.getState_Footprint()?.name ?? ''), lcsc: String(c.getState_SupplierId() ?? ''), refs: [String(c.getState_Designator())] };
			const key = `${row.lcsc}|${row.footprint}|${row.comment}`;
			const hit = rows.get(key);
			if (hit)
				hit.refs.push(row.refs[0]);
			else rows.set(key, row);
		}
		const q = (s: string) => `"${csvSafe(s).replace(/"/g, '""')}"`;
		const natural = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });
		const lines = [...rows.values()]
			.map(r => ({ ...r, refs: r.refs.sort(natural) }))
			.sort((a, b) => natural(a.refs[0], b.refs[0]))
			.map(r => [q(r.comment), q(r.refs.join(',')), q(r.footprint), q(r.lcsc), String(r.refs.length)].join(','));
		return ['Comment,Designator,Footprint,LCSC Part #,Quantity', ...lines].join('\n');
	},
	search_device: async (p) => {
		// Verified live on EasyEDA 3.2.209: getByLcscIds([ids]) with NO library arg works (passing the system library
		// returned []); keyword lib_Device.search throws "[object Object]" (the official docs call keyword search broken
		// on this version); searchByProperties honours only supplierId. So: LCSC numbers are the reliable path.
		const limit = Math.min(Number(p.limit) || 10, 50);
		const query = String(p.query ?? '').trim();
		const ids = String(p.lcsc ?? (/^C\d+$/i.test(query) ? query : '')).split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
		if (ids.length)
			return ((await eda.lib_Device.getByLcscIds(ids, undefined, true)) ?? []).slice(0, limit);
		try {
			return await eda.lib_Device.search(query, undefined, undefined, undefined, limit, 1);
		}
		catch (err) {
			throw new Error(`Keyword search failed in this EasyEDA version (${describeError(err)}). Search by exact LCSC part number instead (lcsc: "C51118").`);
		}
	},

	// --- schematic write methods (stage 2) ---
	create_component: async (p) => {
		const comps = await placeDevice({ uuid: String(p.uuid), libraryUuid: String(p.libraryUuid) }, Number(p.x), Number(p.y), Number(p.rotation) || 0);
		const designator = await numberParts(comps, await usedDesignators());
		const ids = comps.map(c => c.getState_PrimitiveId());
		return {
			primitiveId: ids[0],
			...(ids.length > 1 ? { subParts: comps.map(c => ({ primitiveId: c.getState_PrimitiveId(), subPart: c.getState_SubPartName() })) } : {}),
			designator,
			name: comps[0].getState_Name(),
			pins: (await Promise.all(ids.map(async id => (await pinsOf(id)).map(q => ({ ...q, ...(ids.length > 1 ? { primitiveId: id } : {}) }))))).flat(),
		};
	},
	get_pins: async p => pinsOf(String(p.primitiveId)),
	modify_component: async (p) => {
		// Only whitelisted fields reach EasyEDA; the server schema already restricts them, this is the second fence.
		const allowed = ['designator', 'name', 'manufacturer', 'manufacturerId', 'supplier', 'supplierId', 'x', 'y', 'rotation', 'addIntoBom', 'otherProperty'];
		const props = Object.fromEntries(Object.entries(p).filter(([k, v]) => allowed.includes(k) && v !== undefined));
		const comp = await eda.sch_PrimitiveComponent.modify(String(p.primitiveId), props);
		if (!comp)
			throw new Error(`no schematic component with primitiveId ${p.primitiveId}`);
		return { primitiveId: comp.getState_PrimitiveId(), designator: comp.getState_Designator(), manufacturerId: comp.getState_ManufacturerId(), otherProperty: comp.getState_OtherProperty() };
	},
	canvas_image: async (p) => {
		// Optional view change first: fit everything, or jump to a schematic region (same x/y units as pin positions).
		await consistent((await eda.dmt_SelectControl.getCurrentDocumentInfo())?.documentType === 3 ? 'pcb' : 'sch');
		// EasyEDA 4.1.126: navigateToRegion answers false and the image is always the whole sheet, so a region cannot be honoured:
		// say so (regionApplied) instead of pretending. The tab is named so the image is of the document the caller sees (gap G33).
		const focus = await eda.dmt_SelectControl.getCurrentDocumentInfo();
		let regionApplied = false;
		if (p.fit)
			await eda.dmt_EditorControl.zoomToAllPrimitives();
		else if (p.left !== undefined)
			regionApplied = !!(await eda.sch_Document.navigateToRegion(Number(p.left), Number(p.right), Number(p.top), Number(p.bottom)));
		if (p.fit || p.left !== undefined)
			await new Promise(r => setTimeout(r, 700)); // let the canvas redraw before grabbing it
		const blob = await eda.dmt_EditorControl.getCurrentRenderedAreaImage(focus?.tabId);
		if (!blob)
			throw new Error('EasyEDA returned no canvas image (is a schematic or PCB tab focused?)');
		const bytes = new Uint8Array(await blob.arrayBuffer());
		let bin = '';
		for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
		return { mimeType: blob.type || 'image/png', data: btoa(bin), ...(p.left !== undefined ? { regionApplied } : {}) };
	},
	create_pin_net: async p => connectPin(String(p.primitiveId), String(p.pinNumber), String(p.net), await occupiedPoints()),
	// Batch version: [{part, pin, net}] where part is a primitiveId or a designator. Each pin gets a stub plus a real
	// net label at its end (EasyEDA joins labels by name). Items whose stub end would touch another pin/label fail alone.
	connect: async (p) => {
		const occupied = await occupiedPoints();
		// A multi-part symbol (e.g. STM32 I/O part + power part) has several primitives with ONE designator: keep all,
		// and connectPin picks the one that has the pin. (Keeping only the last one wired the wrong part, seen live.)
		const byDesignator = new Map<string, string[]>();
		for (const c of await eda.sch_PrimitiveComponent.getAll(undefined, false)) {
			if (c.getState_ComponentType() === 'part') {
				const d = String(c.getState_Designator());
				byDesignator.set(d, [...(byDesignator.get(d) ?? []), c.getState_PrimitiveId()]);
			}
		}
		const results = [];
		for (const item of (p.connections as Array<{ part: string; pin: string | number; net: string }>)) {
			try {
				const id = byDesignator.get(String(item.part)) ?? [String(item.part)];
				results.push({ ...item, ok: true, ...(await connectPin(id, String(item.pin), String(item.net), occupied)) });
			}
			catch (err) {
				results.push({ ...item, ok: false, error: describeError(err) });
			}
		}
		return { connected: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length, results };
	},
	// Move parts without breaking nets. On 3.2 EasyEDA won't move net labels and wire modify() drops the wire's net
	// name (both seen live), so for each part: read each pin's net from its stub/label, remove that part's own stubs
	// and labels, move the part, then re-connect every pin with a fresh stub + label. A pin wired straight to another
	// part's pin is refused (removing that wire would break a real connection).
	move_parts: async (p) => {
		const results = [];
		for (const mv of (p.moves as Array<{ part: string; x: number; y: number }>)) {
			try {
				results.push({ part: mv.part, ok: true, ...(await movePart(String(mv.part), Number(mv.x), Number(mv.y))) });
			}
			catch (err) {
				results.push({ part: mv.part, ok: false, error: describeError(err) });
			}
		}
		return { moved: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length, results };
	},
	// Generic "place these LCSC parts, then wire these pins" used by the server's circuit blocks.
	// parts: [{tag, lcsc, x, y, rotation}], connections: [{tag, pin, net}]. All parts are placed before any wiring
	// so stub-collision checks see every pin.
	place_parts: async (p) => {
		const parts = p.parts as Array<{ tag: string; lcsc: string; x: number; y: number; rotation?: number }>;
		const lcscIds = [...new Set(parts.map(x => x.lcsc))];
		const devices = (await lookupLcsc(lcscIds)).found;
		const placed = new Map<string, { id: string; ids?: string[]; designator: string }>();
		// Number new parts: "R?" -> next free R<n> on the page (duplicate designators are fatal ERC errors).
		const used = await usedDesignators();
		const failed: Array<{ tag: string; error: string }> = [];
		for (const part of parts) {
			const d = devices.get(part.lcsc);
			if (!d) {
				failed.push({ tag: part.tag, error: `LCSC ${part.lcsc} not found` });
				continue;
			}
			let comps: ISCH_PrimitiveComponent[];
			try {
				comps = await placeDevice({ uuid: d.uuid, libraryUuid: d.libraryUuid }, Number(part.x), Number(part.y), Number(part.rotation) || 0);
			}
			catch (err) {
				failed.push({ tag: part.tag, error: describeError(err) });
				continue;
			}
			const designator = await numberParts(comps, used);
			const ids = comps.map(c => c.getState_PrimitiveId());
			placed.set(part.tag, { id: ids[0], ...(ids.length > 1 ? { ids } : {}), designator });
		}
		const occupied = await occupiedPoints();
		const wiring: Array<{ tag: string; pin: string; net: string; error: string }> = [];
		let connected = 0;
		for (const cn of (p.connections as Array<{ tag: string; pin: string; net: string }>)) {
			const part = placed.get(cn.tag);
			if (!part)
				continue; // its placement already failed
			try {
				await connectPin(part.ids ?? part.id, String(cn.pin), String(cn.net), occupied);
				connected++;
			}
			catch (err) {
				wiring.push({ ...cn, error: describeError(err) });
			}
		}
		return { placed: Object.fromEntries(placed), placeFailed: failed, connected, wiringFailed: wiring };
	},
	add_label: async (p) => {
		const net = String(p.net);
		const kind = (p.kind as string | undefined) ?? labelKind(net);
		const c = kind === 'port'
			? await eda.sch_PrimitiveComponent.createNetPort('BI', net, Number(p.x), Number(p.y), Number(p.rotation) || 0)
			: await eda.sch_PrimitiveComponent.createNetFlag(kind === 'ground' ? 'Ground' : 'Power', net, Number(p.x), Number(p.y), Number(p.rotation) || 0);
		if (!c)
			throw new Error('EasyEDA could not create the label');
		return { primitiveId: c.getState_PrimitiveId(), kind, net };
	},
	// A visible note on the sheet (e.g. "U5 IST8310: not in the EasyEDA library, order LCSC C2683055"). Red by default so
	// it is not mistaken for a part value; removable with the delete tool like any other primitive.
	add_note: async (p) => {
		const t = await eda.sch_PrimitiveText.create(Number(p.x), Number(p.y), String(p.text).slice(0, 500), 0, (p.color as string | undefined) ?? '#D00000', null, Number(p.size) || null);
		if (!t)
			throw new Error('EasyEDA could not create the note (is a schematic page open?)');
		return { primitiveId: t.getState_PrimitiveId() };
	},
	wires: async () => (await eda.sch_PrimitiveWire.getAll()).map(w => ({ id: w.getState_PrimitiveId(), net: w.getState_Net(), line: w.getState_Line() })),
	save: async () => ({ saved: await eda.sch_Document.save() }),
	set_sheet_size: async p => inDoc('sch', async () => {
		const src = await eda.sys_FileManager.getDocumentSource();
		if (!src)
			throw new Error('no schematic page source');
		const { source, changed } = setSheetSize(src, String(p.size));
		if (!(await eda.sys_FileManager.setDocumentSource(source)))
			throw new Error('EasyEDA rejected the updated page source');
		await eda.sch_Document.save(); // the frame redraws on save
		return { changed };
	}),
	// Look up LCSC parts, place each far off-sheet, read real pin numbers/names/offsets, then delete it again.
	// Use before writing a new circuit block: symbols differ from datasheets (seen live: C10487 was P-channel).
	// Runs on the schematic page (live: with the PCB tab focused, placing the probe part never returned).
	verify_parts: async p => inDoc('sch', async () => {
		const ids = (p.lcsc as string[]).map(s => String(s).toUpperCase());
		const lookup = await lookupLcsc(ids);
		const out: Record<string, unknown> = {};
		let x = 20000;
		let probeBroken: string | undefined; // placing a probe part never returned on 4.1.105: give up after the first timeout
		for (const lcsc of ids) {
			const d = lookup.found.get(lcsc) as unknown as { uuid: string; libraryUuid: string; name?: string; description?: string; footprintName?: string; footprint?: { name?: string }; model3DName?: string; manufacturerId?: string; otherProperty?: Record<string, unknown> } | undefined;
			if (!d) {
				out[lcsc] = { found: false, apiReturned: lookup.returned, resultFields: lookup.sample };
				continue;
			}
			const o = d.otherProperty ?? {};
			// Field names differ between EasyEDA versions (3.2: manufacturerId/footprintName; 4.1: otherProperty['Manufacturer Part'], model3DName).
			const info = {
				found: true,
				part: d.manufacturerId ?? o['Manufacturer Part'] ?? d.name,
				manufacturer: o.Manufacturer,
				footprint: d.footprintName || d.footprint?.name || o['Supplier Footprint'] || d.model3DName,
				class: o['JLCPCB Part Class'],
				lcscName: o['LCSC Part Name'],
				datasheet: o.Datasheet,
				description: typeof d.description === 'string' ? d.description.slice(0, 160) : undefined,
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
				const c = await eda.sch_PrimitiveComponent.create({ uuid: d.uuid, libraryUuid: d.libraryUuid }, x, 20000, undefined, 0, false, true, true);
				if (!c)
					throw new Error('could not place the probe part');
				const id = c.getState_PrimitiveId();
				const pins = ((await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(id)) ?? []).map(q => `${q.getState_PinNumber()}:${q.getState_PinName()}@${q.getState_X() - x},${q.getState_Y() - 20000}`);
				await eda.sch_PrimitiveComponent.delete([id]);
				return pins;
			})();
			try {
				const pins = await Promise.race([probe, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timed out')), 20000))]);
				out[lcsc] = { ...info, pins };
			}
			catch (e) {
				probeBroken = `pin probe failed (${e instanceof Error ? e.message : String(e)}); check the schematic for a stray part off the right edge. Use easyeda_schematic_get_pins on a placed part instead.`;
				out[lcsc] = { ...info, pinsError: probeBroken };
			}
			x += 500;
		}
		return out;
	}),
	document_source: async () => inDoc('sch', async () => {
		const source = await eda.sys_FileManager.getDocumentSource();
		if (!source)
			throw new Error('EasyEDA returned no document source (is a schematic page open?)');
		return { source, document: await eda.dmt_SelectControl.getCurrentDocumentInfo() };
	}),
	set_document_source: async p => inDoc('sch', async () => {
		await assertDocument(p.expectUuid);
		if (!(await eda.sys_FileManager.setDocumentSource(String(p.source))))
			throw new Error('EasyEDA rejected the document source (bad format?)');
		return { restored: true, wires: (await eda.sch_PrimitiveWire.getAll()).length, components: (await eda.sch_PrimitiveComponent.getAll(undefined, false)).length };
	}),
	create_wire: async (p) => {
		const wire = await eda.sch_PrimitiveWire.create((p.points as number[]).map(Number), p.net ? String(p.net) : undefined);
		if (!wire)
			throw new Error('EasyEDA could not create the wire');
		return { wireId: wire.getState_PrimitiveId() };
	},
	create_net_flag: async (p) => {
		const flag = await eda.sch_PrimitiveComponent.createNetFlag(
			p.type as 'Power' | 'Ground',
			String(p.net),
			Number(p.x),
			Number(p.y),
			Number(p.rotation) || 0,
		);
		if (!flag)
			throw new Error('EasyEDA could not create the net flag');
		return { primitiveId: flag.getState_PrimitiveId() };
	},
	delete: async (p) => {
		const ids = (p.primitiveIds as string[]).map(String);
		// Component and wire deletes are separate APIs; an id of the wrong kind is simply not deleted.
		await Promise.allSettled([eda.sch_PrimitiveComponent.delete(ids), eda.sch_PrimitiveWire.delete(ids), eda.sch_PrimitiveText.delete(ids)]);
		// Report what is really gone: the API's boolean said "true" while items remained in an earlier live run.
		const left = new Set([
			...(await eda.sch_PrimitiveComponent.getAll(undefined, true)).map(c => c.getState_PrimitiveId()),
			...(await eda.sch_PrimitiveWire.getAll()).map(w => w.getState_PrimitiveId()),
			...(await eda.sch_PrimitiveText.getAllPrimitiveId()),
		]);
		const notDeleted = ids.filter(id => left.has(id));
		return { deleted: ids.length - notDeleted.length, notDeleted };
	},
};

// --- PCB methods (stage 3). Claude speaks millimetres; EasyEDA PCB canvas is mil. ---
// Every PCB handler runs inside inDoc('pcb'): it opens/focuses the project's PCB first and gives focus back after.
// (Live: an import with the schematic tab focused "succeeded" and placed 0 footprints.)
// Seen live (4.1.126): getPrimitivesBBox throws "reading 'length'" for some footprints instead of returning nothing.
// One such part must not fail the whole check; its body is skipped.
async function bboxOf(id: string) {
	try {
		return await eda.pcb_Primitive.getPrimitivesBBox([id]);
	}
	catch {
		return undefined;
	}
}

const PCB_HANDLERS: Record<string, Handler> = {
	// One call places many footprints from a plan: [{part: designator|primitiveId, x_mm, y_mm, rotation?, layer?}].
	pcb_move_components: async (p) => {
		const byDesignator = new Map<string, string>();
		for (const c of await eda.pcb_PrimitiveComponent.getAll()) byDesignator.set(String(c.getState_Designator()), c.getState_PrimitiveId());
		const results = [];
		for (const m of (p.moves as Array<{ part: string; x_mm: number; y_mm: number; rotation?: number; layer?: string }>)) {
			const id = byDesignator.get(String(m.part)) ?? String(m.part);
			const comp = await eda.pcb_PrimitiveComponent.modify(id, {
				x: toMil(Number(m.x_mm)),
				y: toMil(Number(m.y_mm)),
				...(m.rotation === undefined ? {} : { rotation: Number(m.rotation) }),
				...(m.layer === undefined ? {} : { layer: (m.layer === 'bottom' ? EPCB_LAYER.BOTTOM : EPCB_LAYER.TOP) as never }),
			}).catch((e: unknown) => describeError(e));
			results.push(comp && typeof comp !== 'string' ? { part: m.part, ok: true } : { part: m.part, ok: false, error: typeof comp === 'string' ? comp : 'no such footprint' });
		}
		return { moved: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok) };
	},
	// Remove the routed tracks of given nets (to re-place parts and re-route a failed net cleanly).
	pcb_delete_tracks: async (p) => {
		const out: Record<string, number> = {};
		const viaOut: Record<string, number> = {};
		for (const net of (p.nets as string[]).map(String)) {
			// Work on objects from getAll(net): on 3.2 the by-id path (modify) threw inside EasyEDA (seen live).
			// One object at a time: seen live (4.1), a batch delete threw "reading 'length'" and removed nothing.
			const lines = await eda.pcb_PrimitiveLine.getAll(net);
			for (const l of lines)
				await eda.pcb_PrimitiveLine.delete(l);
			// Vias too: leaving them behind showed up live as "Via disconnected" DRC errors after every re-route.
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
		const out: Record<string, number> = {};
		for (const net of (p.nets as string[]).map(String)) {
			// modify(id, {lineWidth}) threw "reading 'isAsync'" on 3.2.209; the object setter + done() path is used instead.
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
		// force = true (EasyEDA 4.1 docs): no confirmation dialog, full import, returns only when done. Without it,
		// live on 4.1.105 the call returned true while the dialog waited unseen in the PCB tab and nothing was imported.
		const importChanges = eda.pcb_Document.importChanges as unknown as (uuid?: string, force?: boolean) => Promise<boolean>;
		if (!(await importChanges.call(eda.pcb_Document, undefined, true)))
			throw new Error('Import failed: create or open the PCB for this schematic (Design > Convert to PCB, or a board linking both), open it, then retry.');
		return { imported: true };
	},
	pcb_components: async () =>
		(await eda.pcb_PrimitiveComponent.getAll()).map(c => ({
			primitiveId: c.getState_PrimitiveId(),
			designator: c.getState_Designator(),
			name: c.getState_Name(),
			footprint: c.getState_Footprint()?.name,
			x_mm: toMm(c.getState_X()),
			y_mm: toMm(c.getState_Y()),
			rotation: c.getState_Rotation(),
			layer: c.getState_Layer() === EPCB_LAYER.BOTTOM ? 'bottom' : 'top',
		})),
	// Read-only: which edge of each part every pin is on, with its net, so small parts go on the right side of an IC.
	// Seen live: an ESOP-8 at rotation 0 has its pins top/bottom; assuming left/right misplaced a resistor twice.
	pcb_pin_sides: async (p) => {
		const want = Array.isArray(p.parts) ? new Set((p.parts as unknown[]).map(String)) : undefined;
		const minPins = Number(p.min_pins ?? 5);
		const out: unknown[] = [];
		for (const c of await eda.pcb_PrimitiveComponent.getAll()) {
			const ref = String(c.getState_Designator());
			if (want && !want.has(ref))
				continue;
			const pads = (await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId())) ?? [];
			if (!want && pads.length < minPins)
				continue;
			const cx = c.getState_X();
			const cy = c.getState_Y();
			const spread = Math.max(1, ...pads.map(q => Math.hypot(q.getState_X() - cx, q.getState_Y() - cy)));
			const sides: Record<string, string[]> = { top: [], bottom: [], left: [], right: [], centre: [] };
			for (const q of pads) {
				const dx = q.getState_X() - cx;
				const dy = q.getState_Y() - cy; // y grows upward in PCB coordinates (board y is negative downward)
				const side = Math.hypot(dx, dy) < spread * 0.25 ? 'centre' : Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'top' : 'bottom');
				sides[side].push(`${q.getState_PadNumber()}${q.getState_Net() ? `:${q.getState_Net()}` : ''}`);
			}
			out.push({ ref, footprint: c.getState_Footprint()?.name, at_mm: [toMm(cx), toMm(cy)], rotation: c.getState_Rotation(), ...Object.fromEntries(Object.entries(sides).filter(([, v]) => v.length)) });
		}
		return out;
	},
	// Footprint sizes from their bounding boxes (pads + silkscreen, so slightly conservative), for the feasibility check.
	pcb_part_sizes: async () => {
		const out: Array<{ ref: string, footprint: string, w_mm: number, h_mm: number, off_x_mm: number, off_y_mm: number, rot0: number, pad_x_mm?: number, pad_y_mm?: number }> = [];
		for (const c of await eda.pcb_PrimitiveComponent.getAll()) {
			const b = await bboxOf(c.getState_PrimitiveId());
			if (b) {
				// where the pads are (centre of the pins without a drilled hole, else of all pins), relative to the part origin: lets the planner turn a connector so its mouth faces the board edge
				let pad: { pad_x_mm?: number, pad_y_mm?: number, pad_err?: string, pins?: Array<{ n: string, net: string, dx_mm: number, dy_mm: number }> } = {};
				try {
					const pins = (await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId())) ?? [];
					const smd = pins.filter(q => typeof (q as { getState_Hole?: unknown }).getState_Hole !== 'function' || !q.getState_Hole());
					const use = smd.length ? smd : pins;
					if (pins.length && pins.length <= 64)
						pad.pins = pins.map(q => ({ n: String(q.getState_PadNumber()), net: String(q.getState_Net() ?? ''), dx_mm: toMm(q.getState_X() - c.getState_X()), dy_mm: toMm(q.getState_Y() - c.getState_Y()) }));
					if (use.length)
						pad = { ...pad, pad_x_mm: toMm(use.reduce((s, q) => s + q.getState_X(), 0) / use.length - c.getState_X()), pad_y_mm: toMm(use.reduce((s, q) => s + q.getState_Y(), 0) / use.length - c.getState_Y()) };
				}
				catch (e) { pad = { pad_err: String((e as Error)?.message ?? e).slice(0, 120) }; /* sizes alone are still useful */ }
				out.push({ ...pad, ref: String(c.getState_Designator()), footprint: String(c.getState_Footprint()?.name ?? ''), w_mm: toMm(Math.abs(b.maxX - b.minX)), h_mm: toMm(Math.abs(b.maxY - b.minY)), off_x_mm: toMm((b.minX + b.maxX) / 2 - c.getState_X()), off_y_mm: toMm((b.minY + b.maxY) / 2 - c.getState_Y()), rot0: Number(c.getState_Rotation()) || 0 });
			}
		}
		return out;
	},
	pcb_create_board_outline: async (p) => {
		const poly = rect(p);
		const line = await eda.pcb_PrimitivePolyline.create('', EPCB_LAYER.BOARD_OUTLINE as never, poly);
		if (!line)
			throw new Error('EasyEDA could not create the board outline (is the PCB editor open?)');
		return { primitiveId: line.getState_PrimitiveId() };
	},
	pcb_auto_layout: async () => eda.pcb_Document.autoLayout(),
	pcb_move_component: async (p) => {
		const comp = await eda.pcb_PrimitiveComponent.modify(String(p.primitiveId), {
			x: toMil(Number(p.x_mm)),
			y: toMil(Number(p.y_mm)),
			...(p.rotation === undefined ? {} : { rotation: Number(p.rotation) }),
			...(p.layer === undefined ? {} : { layer: (p.layer === 'bottom' ? EPCB_LAYER.BOTTOM : EPCB_LAYER.TOP) as never }),
		});
		if (!comp)
			throw new Error(`no PCB component with primitiveId ${p.primitiveId}`);
		return { primitiveId: comp.getState_PrimitiveId(), x_mm: toMm(comp.getState_X()), y_mm: toMm(comp.getState_Y()), rotation: comp.getState_Rotation() };
	},
	pcb_create_pour: async (p) => {
		const pour = await eda.pcb_PrimitivePour.create(String(p.net), pourLayerId(p.layer) as never, rect(p));
		if (!pour)
			throw new Error('EasyEDA could not create the copper pour (for inner1/inner2 the board must have 4 copper layers)');
		return { primitiveId: pour.getState_PrimitiveId() };
	},
	// Hand touch-ups: a polyline track or a via on a net. Ids come back so easyeda_pcb_delete_objects can undo them.
	pcb_add_track: async (p) => {
		const pts = p.points as Array<{ x_mm: number, y_mm: number }>;
		const layer = (p.layer === 'bottom' ? EPCB_LAYER.BOTTOM : EPCB_LAYER.TOP) as never;
		const width = toMil(Number(p.width_mm ?? 0.254));
		const ids: string[] = [];
		for (let i = 1; i < pts.length; i++) {
			const line = await eda.pcb_PrimitiveLine.create(String(p.net), layer, toMil(pts[i - 1].x_mm), toMil(pts[i - 1].y_mm), toMil(pts[i].x_mm), toMil(pts[i].y_mm), width);
			if (!line)
				throw new Error(`EasyEDA refused segment ${i} (created so far: ${ids.join(', ') || 'none'})`);
			ids.push(line.getState_PrimitiveId());
		}
		return { ids };
	},
	pcb_add_via: async (p) => {
		const via = await eda.pcb_PrimitiveVia.create(String(p.net), toMil(Number(p.x_mm)), toMil(Number(p.y_mm)), toMil(Number(p.drill_mm ?? 0.3)), toMil(Number(p.diameter_mm ?? 0.6)));
		if (!via)
			throw new Error('EasyEDA could not create the via');
		return { id: via.getState_PrimitiveId() };
	},
	pcb_delete_objects: async (p) => {
		// One id at a time: seen live, a batch with one stale id (EasyEDA merges touching segments into a new id) deleted nothing.
		// Look the type up first: a line delete may report success for a via id (code review), so never guess.
		const ids = {
			line: new Set(await eda.pcb_PrimitiveLine.getAllPrimitiveId()),
			via: new Set(await eda.pcb_PrimitiveVia.getAllPrimitiveId()),
			pad: new Set(await eda.pcb_PrimitivePad.getAllPrimitiveId()), // free pads such as mounting holes from pcb_add_hole
			pour: new Set(await eda.pcb_PrimitivePour.getAllPrimitiveId()),
			polyline: new Set(await eda.pcb_PrimitivePolyline.getAllPrimitiveId()), // includes outline rectangles
		};
		const apis = { line: eda.pcb_PrimitiveLine, via: eda.pcb_PrimitiveVia, pad: eda.pcb_PrimitivePad, pour: eda.pcb_PrimitivePour, polyline: eda.pcb_PrimitivePolyline };
		const deleted: string[] = [];
		const notFound: string[] = [];
		const failed: Array<{ id: string, error: string }> = [];
		for (const id of (p.ids as string[]).map(String)) {
			const kind = deletableKind(id, ids);
			const api = kind ? apis[kind] : undefined;
			if (!api) {
				notFound.push(id);
				continue;
			}
			try {
				if (await api.delete(id))
					deleted.push(id);
				else failed.push({ id, error: 'EasyEDA returned false (locked?)' });
			}
			catch (e) {
				failed.push({ id, error: e instanceof Error ? e.message : String(e) });
			}
		}
		return { deleted, notFound, failed };
	},
	// Read-only placement check, meant for before routing: pads of different parts that touch or sit closer than min_gap,
	// and parts whose bounding boxes overlap. Pad boxes use the pad size swapped for 90/270 degree rotation (exact for 0/90).
	pcb_overlap_check: async (p) => {
		const minGap = toMil(Number(p.min_gap_mm ?? 0.15));
		const layerOf = (l: unknown) => ({ 1: 'top', 2: 'bottom', 12: 'multi' } as Record<number, string>)[Number(l)] ?? 'multi';
		type Box = { ref: string, name: string, net: string, layer: string, x1: number, y1: number, x2: number, y2: number };
		const pads: Box[] = [];
		const bodies: Box[] = [];
		let skippedPads = 0;
		for (const c of await eda.pcb_PrimitiveComponent.getAll()) {
			const ref = String(c.getState_Designator());
			const b = await bboxOf(c.getState_PrimitiveId());
			if (b)
				bodies.push({ ref, name: ref, net: '', layer: layerOf(c.getState_Layer()), x1: Math.min(b.minX, b.maxX), y1: Math.min(b.minY, b.maxY), x2: Math.max(b.minX, b.maxX), y2: Math.max(b.minY, b.maxY) });
			for (const pad of (await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId())) ?? []) {
				const s = pad.getState_Pad() as unknown as [string, number, number] | undefined;
				let w = Number(s?.[1]) || 0;
				let h = Number(s?.[2]) || 0;
				if (!w || !h) {
					skippedPads++; // polygon pads have no simple size
					continue;
				}
				const rot = (((Number(pad.getState_Rotation()) || 0) % 180) + 180) % 180;
				if (Math.abs(rot - 90) < 1)
					[w, h] = [h, w];
				const x = pad.getState_X();
				const y = pad.getState_Y();
				pads.push({ ref, name: `${ref}-${pad.getState_PadNumber()}`, net: pad.getState_Net() ?? '', layer: layerOf(pad.getState_Layer()), x1: x - w / 2, y1: y - h / 2, x2: x + w / 2, y2: y + h / 2 });
			}
		}
		const padConflicts: Array<{ a: string, b: string, gap_mm: number, overlapping: boolean, sameNet: boolean, at: number[] }> = [];
		for (let i = 0; i < pads.length; i++) {
			for (let j = i + 1; j < pads.length; j++) {
				const a = pads[i];
				const b = pads[j];
				if (a.ref === b.ref || !(a.layer === b.layer || a.layer === 'multi' || b.layer === 'multi'))
					continue;
				const gx = Math.max(a.x1 - b.x2, b.x1 - a.x2);
				const gy = Math.max(a.y1 - b.y2, b.y1 - a.y2);
				const gap = gx > 0 && gy > 0 ? Math.hypot(gx, gy) : Math.max(gx, gy); // negative = overlapping
				if (gap < minGap)
					padConflicts.push({ a: a.name, b: b.name, gap_mm: toMm(gap), overlapping: gap <= 0, sameNet: !!a.net && a.net === b.net, at: [toMm((a.x1 + a.x2 + b.x1 + b.x2) / 4), toMm((a.y1 + a.y2 + b.y1 + b.y2) / 4)] });
			}
		}
		padConflicts.sort((x, y) => x.gap_mm - y.gap_mm);
		const bodyOverlaps: Array<{ a: string, b: string, overlap_mm: number[] }> = [];
		for (let i = 0; i < bodies.length; i++) {
			for (let j = i + 1; j < bodies.length; j++) {
				const a = bodies[i];
				const b = bodies[j];
				const ix = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
				const iy = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
				if (ix > toMil(0.1) && iy > toMil(0.1) && (a.layer === b.layer || a.layer === 'multi' || b.layer === 'multi'))
					bodyOverlaps.push({ a: a.ref, b: b.ref, overlap_mm: [toMm(ix), toMm(iy)] });
			}
		}
		return { min_gap_mm: toMm(minGap), padsChecked: pads.length, skippedPads, padConflicts: padConflicts.slice(0, 50), padConflictCount: padConflicts.length, bodyOverlaps: bodyOverlaps.slice(0, 50), bodyOverlapCount: bodyOverlaps.length };
	},
	// PCB undo point: the whole PCB document source (parts, tracks, vias, pours, rules), like the schematic checkpoint.
	pcb_document_source: async () => {
		const source = await eda.sys_FileManager.getDocumentSource();
		if (!source)
			throw new Error('EasyEDA returned no document source (is the PCB open?)');
		return { source, document: await eda.dmt_SelectControl.getCurrentDocumentInfo() };
	},
	pcb_set_document_source: async (p) => {
		await assertDocument(p.expectUuid);
		if (!(await eda.sys_FileManager.setDocumentSource(String(p.source))))
			throw new Error('EasyEDA rejected the PCB document source (bad format?)');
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
		const boxes: Array<[number, number, number, number]> = [];
		for (const c of await eda.pcb_PrimitiveComponent.getAll()) {
			const b = await bboxOf(c.getState_PrimitiveId());
			if (b)
				boxes.push([Math.min(b.minX, b.maxX), Math.min(b.minY, b.maxY), Math.max(b.minX, b.maxX), Math.max(b.minY, b.maxY)]);
		}
		const segs = (await eda.pcb_PrimitiveLine.getAll())
			.filter(l => [1, 2].includes(Number(l.getState_Layer())))
			.map(l => [l.getState_StartX(), l.getState_StartY(), l.getState_EndX(), l.getState_EndY(), l.getState_LineWidth() / 2] as const);
		const vias = (await eda.pcb_PrimitiveVia.getAll()).map(v => [v.getState_X(), v.getState_Y(), v.getState_Diameter() / 2] as const);
		const segDist = (px: number, py: number, [x1, y1, x2, y2]: readonly number[]) => {
			const L = (x2 - x1) ** 2 + (y2 - y1) ** 2;
			const t = L ? Math.max(0, Math.min(1, ((px - x1) * (x2 - x1) + (py - y1) * (y2 - y1)) / L)) : 0;
			return Math.hypot(px - (x1 + t * (x2 - x1)), py - (y1 + t * (y2 - y1)));
		};
		const step = toMil(0.5);
		const free: Array<{ x: number, y: number, corner: number }> = [];
		for (let x = edge + r; x <= W - edge - r; x += step) {
			for (let y = -(edge + r); y >= -(H - edge - r); y -= step) {
				const m = r + keep;
				if (boxes.some(([x1, y1, x2, y2]) => x > x1 - m && x < x2 + m && y > y1 - m && y < y2 + m))
					continue;
				if (vias.some(([vx, vy, vr]) => Math.hypot(x - vx, y - vy) < m + vr))
					continue;
				if (segs.some(s => segDist(x, y, s) < m + s[4]))
					continue;
				free.push({ x, y, corner: Math.min(...[[0, 0], [W, 0], [0, -H], [W, -H]].map(([cx, cy]) => Math.hypot(x - cx, y - cy))) });
			}
		}
		free.sort((a, b) => a.corner - b.corner);
		const picked: typeof free = [];
		for (const f of free) {
			if (picked.length < 6 && picked.every(q => Math.hypot(f.x - q.x, f.y - q.y) >= apart))
				picked.push(f);
		}
		return { diameter_mm: toMm(d), candidates: free.length, spots: picked.map(f => ({ x_mm: toMm(f.x), y_mm: toMm(f.y), cornerDistance_mm: toMm(f.corner) })) };
	},
	// Mounting hole: a non-plated through-hole pad with no net (copper ring = hole size, so no copper to short).
	pcb_add_hole: async (p) => {
		const drill = toMil(Number(p.drill_mm ?? 2.2));
		const pad = await eda.pcb_PrimitivePad.create(12 as never, '', toMil(Number(p.x_mm)), toMil(Number(p.y_mm)), 0, ['ELLIPSE', drill, drill] as never, '', ['ROUND', drill] as never, 0, 0, 0, false, 0 as never);
		if (!pad)
			throw new Error('EasyEDA could not create the mounting hole');
		return { id: pad.getState_PrimitiveId() };
	},
	// Read-only: design rules. The format is undocumented (Record<string, any>), so look before writing anything.
	// Without `section` it returns the config's top-level keys and sizes; with it, that subtree.
	pcb_design_rules: async (p) => {
		const current = await eda.pcb_Drc.getCurrentRuleConfiguration() as { name?: string, config?: Record<string, unknown> } | undefined;
		const config = current?.config ?? {};
		const section = p.section === undefined ? undefined : String(p.section);
		return {
			name: current?.name ?? await eda.pcb_Drc.getCurrentRuleConfigurationName(),
			netClasses: await eda.pcb_Drc.getAllNetClasses(),
			netRules: await eda.pcb_Drc.getNetRules(),
			...(section
				? { section, value: section.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], config) }
				: { sections: Object.fromEntries(Object.entries(config).map(([k, v]) => [k, JSON.stringify(v)?.length ?? 0])) }),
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
		const current = await eda.pcb_Drc.getCurrentRuleConfiguration() as { config?: Record<string, unknown> } | undefined;
		if (!current?.config)
			throw new Error('could not read the PCB design rules');
		return { config: current.config, netRules: await eda.pcb_Drc.getNetRules() };
	},
	pcb_set_net_width: async (p) => {
		const current = await eda.pcb_Drc.getCurrentRuleConfiguration() as { config?: Record<string, any> } | undefined;
		const config = current?.config;
		const tracks = config?.Physics?.Track as Record<string, any> | undefined;
		if (!config || !tracks)
			throw new Error('design rules have no Physics.Track section (format differs from EasyEDA 4.1.105)');
		const before = { config: JSON.parse(JSON.stringify(config)), netRules: await eda.pcb_Drc.getNetRules() };
		const profile = String(p.profile);
		const width = Number(p.width_mm);
		const min = Number(p.min_mm ?? width);
		const template = tracks[Object.keys(tracks).find(k => tracks[k]?.isSetDefault) ?? Object.keys(tracks)[0]];
		const levels = template?.form?.data ?? { 1: {} };
		tracks[profile] = {
			...JSON.parse(JSON.stringify(template ?? {})),
			editName: profile,
			unit: 'mm',
			isSetDefault: false,
			form: { status: 1, data: Object.fromEntries(Object.keys(levels).map(k => [k, { minValue: min, defaultValue: width, maxValue: Math.max(width, Number(levels[k]?.maxValue) || 2.54) }])) },
		};
		if (!await eda.pcb_Drc.overwriteCurrentRuleConfiguration(config))
			throw new Error('EasyEDA refused the rule configuration');
		const nets = new Set((p.nets as string[]).map(String));
		const netRules = before.netRules.map(r => (r.type === 'net' && nets.has(String(r.name)) ? { ...r, Track: profile } : r));
		const missing = [...nets].filter(n => !netRules.some(r => r.type === 'net' && r.name === n));
		if (!await eda.pcb_Drc.overwriteNetRules(netRules)) {
			// Put the rule configuration back so a refused change leaves nothing half-applied.
			const rolledBack = await eda.pcb_Drc.overwriteCurrentRuleConfiguration(before.config).catch(() => false);
			throw new Error(`EasyEDA refused the net rules; ${rolledBack ? 'the added profile was removed again' : 'the profile was added and could not be removed: restore the backup with easyeda_pcb_restore_design_rules'}`);
		}
		return { profile, width_mm: width, min_mm: min, nets: [...nets].filter(n => !missing.includes(n)), missing, before };
	},
	pcb_restore_design_rules: async (p) => {
		const saved = p.saved as { config: Record<string, any>, netRules: Array<Record<string, any>> };
		const ok = await eda.pcb_Drc.overwriteCurrentRuleConfiguration(saved.config) && await eda.pcb_Drc.overwriteNetRules(saved.netRules);
		return { restored: ok };
	},
	// Read-only: copper near a point (tracks, vias, pads, filled pour islands), all in mm, so a hand fix can be planned.
	pcb_nearby: async (p) => {
		const cx = toMil(Number(p.x_mm));
		const cy = toMil(Number(p.y_mm));
		const r = toMil(Number(p.radius_mm ?? 3));
		const layerName = (l: unknown) => ({ 1: 'top', 2: 'bottom', 12: 'multi' } as Record<number, string>)[Number(l)];
		const near = (x: number, y: number, extra = 0) => Math.hypot(x - cx, y - cy) <= r + extra;
		const segNear = (x1: number, y1: number, x2: number, y2: number, extra: number) => {
			const L = (x2 - x1) ** 2 + (y2 - y1) ** 2;
			const t = L ? Math.max(0, Math.min(1, ((cx - x1) * (x2 - x1) + (cy - y1) * (y2 - y1)) / L)) : 0;
			return near(x1 + t * (x2 - x1), y1 + t * (y2 - y1), extra);
		};
		const tracks = (await eda.pcb_PrimitiveLine.getAll())
			.filter(l => layerName(l.getState_Layer()) && segNear(l.getState_StartX(), l.getState_StartY(), l.getState_EndX(), l.getState_EndY(), l.getState_LineWidth() / 2))
			.map(l => ({ id: l.getState_PrimitiveId(), net: l.getState_Net(), layer: layerName(l.getState_Layer()), width_mm: toMm(l.getState_LineWidth()), from: [toMm(l.getState_StartX()), toMm(l.getState_StartY())], to: [toMm(l.getState_EndX()), toMm(l.getState_EndY())] }));
		const vias = (await eda.pcb_PrimitiveVia.getAll())
			.filter(v => near(v.getState_X(), v.getState_Y(), v.getState_Diameter() / 2))
			.map(v => ({ id: v.getState_PrimitiveId(), net: v.getState_Net(), at: [toMm(v.getState_X()), toMm(v.getState_Y())], diameter_mm: toMm(v.getState_Diameter()) }));
		const pads: unknown[] = [];
		for (const c of await eda.pcb_PrimitiveComponent.getAll()) {
			for (const pad of (await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId())) ?? []) {
				// shape tuple is [kind, w, h, ...] in mil
				const s = pad.getState_Pad() as unknown as [string, number, number] | undefined;
				const w = Number(s?.[1]) || 0;
				const h = Number(s?.[2]) || 0;
				if (near(pad.getState_X(), pad.getState_Y(), Math.hypot(w, h) / 2))
					pads.push({ pad: `${c.getState_Designator()}-${pad.getState_PadNumber()}`, net: pad.getState_Net(), layer: layerName(pad.getState_Layer()) ?? pad.getState_Layer(), at: [toMm(pad.getState_X()), toMm(pad.getState_Y())], shape: s?.[0], size_mm: [toMm(w), toMm(h)], rotation: pad.getState_Rotation() });
			}
		}
		// Filled pour islands (after easyeda_pcb_rebuild_pours). A track ending inside the main island joins it.
		// ponytail: outline points are read as number pairs from the polygon source; arcs come out approximate.
		const fills: unknown[] = [];
		const allPoured = await eda.pcb_PrimitivePoured.getAll();
		if (p.debug) {
			// Raw look at the fill data: outline parsing returned nothing live on 4.1.105.
			const f0 = allPoured[0]?.getState_PourFills()?.[0];
			const path = f0?.path as unknown as { getSource?: () => unknown } | undefined;
			return { pouredCount: allPoured.length, fillsPerPoured: allPoured.map(q => q.getState_PourFills().length), firstFillKeys: f0 && Object.keys(f0), pathType: typeof f0?.path, pathKeys: path && typeof path === 'object' ? Object.keys(path).slice(0, 20) : undefined, sourceHead: JSON.stringify(path?.getSource?.() ?? f0?.path)?.slice(0, 600) };
		}
		for (const poured of allPoured) {
			const islands = poured.getState_PourFills().map((f) => {
				const src = (f.path as unknown as { getSource?: () => unknown[] }).getSource?.() ?? [];
				const nums = src.filter((t): t is number => typeof t === 'number');
				const pts: Array<[number, number]> = [];
				for (let i = 0; i + 1 < nums.length; i += 2) pts.push([nums[i], nums[i + 1]]);
				const xs = pts.map(q => q[0]);
				const ys = pts.map(q => q[1]);
				const area = pts.length ? (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys)) : 0;
				return { id: f.id, pts, area };
			});
			const mainArea = Math.max(0, ...islands.map(i => i.area));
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
		const file = await eda.pcb_ManufactureData.getDsnFile('claude-route');
		if (!file)
			throw new Error('EasyEDA could not create the DSN file');
		return { dsn: await file.text() };
	},
	pcb_import_ses: async p => ({ imported: await eda.pcb_Document.importAutoRouteSesFile(new File([String(p.ses)], 'claude-route.ses', { type: 'text/plain' })) }),
	pcb_clear_routing: async () => ({ cleared: await eda.pcb_Document.clearRouting('all') }),
	// Create differential pairs, net classes and equal-length groups (task #87). Only ever ADDS: a name that already exists is left as it is
	// (net classes get the missing nets added), nothing is deleted or renamed. Returns what happened to each entry.
	pcb_define_groups: async (p) => {
		const drc = eda.pcb_Drc as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
		const names = async (fn: string): Promise<Map<string, Record<string, unknown>>> => {
			const raw = await drc[fn]() as unknown;
			const list = Array.isArray(raw) ? raw : Object.values((raw ?? {}) as Record<string, unknown>);
			return new Map((list as Array<Record<string, unknown>>).map(x => [String(x?.name ?? ''), x]));
		};
		const out: { diffPairs: unknown[], netClasses: unknown[], equalLength: unknown[] } = { diffPairs: [], netClasses: [], equalLength: [] };
		const pairs = await names('getAllDifferentialPairs');
		for (const d of (p.diffPairs ?? []) as Array<{ name: string, positive: string, negative: string }>) {
			if (pairs.has(d.name)) { out.diffPairs.push({ name: d.name, status: 'exists' }); continue; }
			out.diffPairs.push({ name: d.name, status: await drc.createDifferentialPair(d.name, d.positive, d.negative) ? 'created' : 'refused' });
		}
		const classes = await names('getAllNetClasses');
		for (const c of (p.netClasses ?? []) as Array<{ name: string, nets: string[] }>) {
			const have = classes.get(c.name);
			if (!have) { out.netClasses.push({ name: c.name, status: await drc.createNetClass(c.name, c.nets, null) ? 'created' : 'refused' }); continue; }
			const already = new Set(((have.nets ?? []) as unknown[]).map(String));
			const missing = c.nets.filter(n => !already.has(n));
			out.netClasses.push({ name: c.name, status: missing.length ? (await drc.addNetToNetClass(c.name, missing) ? `added ${missing.length}` : 'refused') : 'exists' });
		}
		const groups = await names('getAllEqualLengthNetGroups');
		for (const g of (p.equalLength ?? []) as Array<{ name: string, nets: string[] }>) {
			if (groups.has(g.name)) { out.equalLength.push({ name: g.name, status: 'exists' }); continue; }
			out.equalLength.push({ name: g.name, status: await drc.createEqualLengthNetGroup(g.name, g.nets, null) ? 'created' : 'refused' });
		}
		return out;
	},
	// Read-only: drill and outer diameter of every via, and the hole of every pad that has one (round or slot, plated or not), for the
	// manufacturing check (task #84). Hole shape is [kind, width, height?]; a round hole has no height.
	pcb_dfm_holes: async () => {
		const vias = (await eda.pcb_PrimitiveVia.getAll()).map(v => ({ hole_mm: toMm(v.getState_HoleDiameter()), pad_mm: toMm(v.getState_Diameter()) }));
		const pads: Array<{ w_mm: number, h_mm: number, plated: boolean, pad_w_mm?: number, pad_h_mm?: number }> = [];
		for (const pad of await eda.pcb_PrimitivePad.getAll()) {
			const hole = pad.getState_Hole() as unknown as [string, number, number?] | null;
			if (!hole || !Number.isFinite(Number(hole[1])))
				continue;
			const w = toMm(Number(hole[1]));
			const shape = pad.getState_Pad?.() as unknown as [string, number, number?] | undefined;
			const pw = Number.isFinite(Number(shape?.[1])) ? toMm(Number(shape![1])) : undefined;
			const ph = Number.isFinite(Number(shape?.[2])) ? toMm(Number(shape![2])) : pw;
			pads.push({ w_mm: w, h_mm: hole[2] === undefined || !Number.isFinite(Number(hole[2])) ? w : toMm(Number(hole[2])), plated: pad.getState_Metallization() !== false, ...(pw !== undefined ? { pad_w_mm: pw, pad_h_mm: ph } : {}) });
		}
		return { vias, pads };
	},
	// Read-only: every drilled pad hole (round or slot) with position, size, rotation, plating and net. The router file lacks the slot
	// cutouts of connector pegs and shields, so the server turns the unconnected ones into keep-outs (no coordinates to guess).
	pcb_hole_keepouts: async () => {
		const holes: Array<{ x_mm: number, y_mm: number, w_mm: number, h_mm: number, rotation: number, plated: boolean, net: string }> = [];
		for (const pad of await eda.pcb_PrimitivePad.getAll()) {
			const hole = pad.getState_Hole() as unknown as [string, number, number?] | null;
			if (!hole || !Number.isFinite(Number(hole[1])))
				continue;
			const w = toMm(Number(hole[1]));
			const h = hole[2] === undefined || !Number.isFinite(Number(hole[2])) ? w : toMm(Number(hole[2]));
			holes.push({ x_mm: toMm(pad.getState_X()), y_mm: toMm(pad.getState_Y()), w_mm: w, h_mm: h, rotation: Number(pad.getState_Rotation?.() ?? 0) || 0, plated: pad.getState_Metallization() !== false, net: String(pad.getState_Net?.() ?? '') });
		}
		return { holes };
	},
	pcb_set_layers: async p => ({ ok: await eda.pcb_Layer.setTheNumberOfCopperLayers(Number(p.layers) as never) }),
	pcb_rebuild_pours: async () => {
		const api = eda.pcb_PrimitivePour as unknown as { rebuildAllCopperRegions?: () => Promise<unknown[]> };
		if (typeof api.rebuildAllCopperRegions === 'function') {
			try {
				return { method: 'all', filled: (await api.rebuildAllCopperRegions()).length };
			}
			catch {} // fall through to per-pour rebuild
		}
		const pours = await eda.pcb_PrimitivePour.getAll();
		const failed: Array<{ primitiveId: string, error: string }> = [];
		let filled = 0;
		for (const pour of pours) {
			try {
				if (await pour.rebuildCopperRegion())
					filled++;
			}
			catch (e) {
				failed.push({ primitiveId: pour.getState_PrimitiveId(), error: e instanceof Error ? e.message : String(e) });
			}
		}
		return { method: 'per-pour', pours: pours.length, filled, failed, ...(failed.length ? { hint: 'Press Shift+B on the PCB tab to rebuild by hand.' } : {}) };
	},
	pcb_auto_route: async p =>
		eda.pcb_Document.autoRouting({
			...(Array.isArray(p.nets) ? { RoutingNets: (p.nets as unknown[]).map(String) } : {}),
			...(Array.isArray(p.ignoreNets) ? { ignoreNets: (p.ignoreNets as unknown[]).map(String) } : {}),
		}),
	pcb_export_fab: async () => {
		// Saves through the normal EasyEDA/browser download - files go where the user's downloads go.
		const files: Array<[string, File | undefined]> = [
			['Gerber', await eda.pcb_ManufactureData.getGerberFile()],
			['pick-and-place', await eda.pcb_ManufactureData.getPickAndPlaceFile(undefined, 'csv')],
			['BOM', await eda.pcb_ManufactureData.getBomFile(undefined, 'csv')],
		];
		const saved: string[] = [];
		const missing: string[] = [];
		for (const [kind, f] of files) {
			if (f) {
				await eda.sys_FileSystem.saveFile(f);
				saved.push(f.name);
			}
			else {
				missing.push(kind);
			}
		}
		if (!saved.length)
			throw new Error('EasyEDA produced none of the fab files (Gerber, pick-and-place, BOM)');
		// A missing file must be visible: an order without Gerbers or placement data is not a finished export.
		return { saved, missing, ...(missing.length ? { warning: `EasyEDA returned no ${missing.join(', ')} file; export it by hand (File > Export).` } : {}) };
	},
};
for (const [name, fn] of Object.entries(PCB_HANDLERS)) HANDLERS[name] = p => inDoc('pcb', () => fn(p));

// Numeric layer ids from EPCB_LayerId (TOP = 1, BOTTOM = 2, BOARD_OUTLINE = 11); literal so the bundle needs no runtime enum.
const EPCB_LAYER = { TOP: 1, BOTTOM: 2, BOARD_OUTLINE: 11 } as const;
const toMil = (mm: number): number => Math.round((mm / 0.0254) * 100) / 100;
const toMm = (mil: number): number => Math.round(mil * 0.0254 * 1000) / 1000;

// Rectangle from {x_mm, y_mm, width_mm, height_mm} (top-left corner) as an EasyEDA polygon.
function rect(p: Record<string, unknown>): IPCB_Polygon {
	const poly = eda.pcb_MathPolygon.createPolygon(['R', toMil(Number(p.x_mm) || 0), toMil(Number(p.y_mm) || 0), toMil(Number(p.width_mm)), toMil(Number(p.height_mm)), 0, 0]);
	if (!poly)
		throw new Error('invalid rectangle');
	return poly;
}

// Canvas APIs (sch_Drc, sch_Netlist, pcb_Drc) only work on the open, active document; without it EasyEDA throws
// "指定的主题消息在对应的画布内没有相关订阅". So open (or focus) the project's first board's schematic/PCB first.
// shortcut: first board (or first standalone schematic/PCB) only - add a board param for multi-board projects.
interface Page { uuid: string; name?: string }
// B8 (gap G28): the board every later call works on; set by switch_document with a board name, first board otherwise
let chosenBoard = '';
async function projectDocs(): Promise<{ pages: Page[]; pcb?: string; boards: string[]; board?: string }> {
	interface Item { itemType?: string; name?: string; schematic?: { page?: Page[] }; pcb?: { uuid: string }; page?: Page[]; uuid?: string }
	const items = ((await eda.dmt_Project.getCurrentProjectInfo())?.data ?? []) as Item[];
	const all = items.filter(d => d.itemType === 'Board');
	const boards = all.map(b => String(b.name ?? ''));
	let board: Item | undefined = all[0];
	if (chosenBoard) {
		board = all.find(b => b.name === chosenBoard);
		if (!board) {
			chosenBoard = ''; // the board was renamed or the project changed: say so once, then fall back to the first
			throw new Error(`the chosen board is not in this project (boards: ${boards.join(', ') || 'none'}); choose one with easyeda_open_document board`);
		}
	}
	const sch = board?.schematic ?? items.find(d => /schematic/i.test(d.itemType ?? ''));
	const pcb = board?.pcb?.uuid ?? items.find(d => /^(?:cbb )?pcb$/i.test(d.itemType ?? ''))?.uuid;
	return { pages: sch?.page ?? [], pcb, boards, board: board?.name };
}

const settle = (): Promise<void> => new Promise(r => setTimeout(r, 1500));

// EasyEDA's own wait barriers (task #82, gap G1). The document barrier exists from 4.1.79, the read-model barrier from 4.1.118; on a
// client without them, or when they report "not ready", we fall back to the fixed pause. They never throw.
async function documentReady(tab: string): Promise<void> {
	const api = eda.dmt_EditorControl as unknown as { waitForDocumentReady?: (id: string, ms?: number) => Promise<boolean> };
	try {
		if (typeof api.waitForDocumentReady === 'function' && await api.waitForDocumentReady(tab, 15000))
			return;
	}
	catch {}
	await settle();
}
/** Wait until the netlist, DRC and region queries of the active editor reflect the last edit (no-op on older clients). */
async function consistent(kind: 'sch' | 'pcb'): Promise<void> {
	const api = (kind === 'pcb' ? eda.pcb_Document : eda.sch_Document) as unknown as { waitForAllDocsConsistent?: (o?: { timeoutMs?: number }) => Promise<unknown> };
	try {
		if (typeof api.waitForAllDocsConsistent === 'function')
			await api.waitForAllDocsConsistent({ timeoutMs: 20000 });
	}
	catch {}
}
// shortcut: fixed 1.5 s settle. waitForDocumentReady is EasyEDA >= 4.1.79 and never returns on 3.x;
// switch to it once 3.x support is dropped (a very large board may need longer).
async function open(uuid: string, wantType?: number): Promise<void> {
	const tab = await eda.dmt_EditorControl.openDocument(uuid);
	if (!tab)
		throw new Error('EasyEDA could not open the document for checking.');
	await documentReady(tab);
	if (wantType === undefined)
		return;
	// Confirm the switch actually happened. Live (4.1.105, fresh project): openDocument on a PCB that had never been
	// opened returned success without opening it, so PCB tools silently ran against the schematic (import did nothing,
	// components read []). Never act on the wrong document.
	for (let i = 0; i < 20; i++) {
		if ((await eda.dmt_SelectControl.getCurrentDocumentInfo())?.documentType === wantType)
			return;
		await new Promise(res => setTimeout(res, 250));
	}
	throw new Error(`EasyEDA did not switch to the ${wantType === 3 ? 'PCB' : 'schematic'}, so nothing was done. Open it once by hand (double-click it in the project tree), then retry.`);
}

/**
 * Run fn with the schematic (first page) or PCB active, then give focus back to the tab the user had, so a check
 * never leaves EasyEDA on a different editor (the pcb-layout skill runs ERC and then PCB tools).
 */
async function inDoc<T>(kind: 'sch' | 'pcb', fn: () => Promise<T>): Promise<T> {
	const prev = await eda.dmt_SelectControl.getCurrentDocumentInfo();
	const want = kind === 'pcb' ? 3 : 1; // EDMT_EditorDocumentType.PCB / SCHEMATIC_PAGE
	if (prev?.documentType !== want) {
		const { pages, pcb } = await projectDocs();
		const uuid = kind === 'pcb' ? pcb : pages[0]?.uuid;
		if (!uuid)
			throw new Error(kind === 'pcb' ? 'This project has no PCB yet: Design > Convert to PCB first.' : 'This project has no schematic.');
		await open(uuid, want);
	}
	try {
		await consistent(kind);
		return await fn();
	}
	finally {
		if (prev?.tabId && prev.documentType !== want)
			await eda.dmt_EditorControl.activateDocument(prev.tabId).catch(() => {});
	}
}

// Restores replace the WHOLE open document: refuse when it is not the one the checkpoint was taken from.
async function assertDocument(expectUuid: unknown): Promise<void> {
	if (expectUuid === undefined)
		return; // older server
	const doc = await eda.dmt_SelectControl.getCurrentDocumentInfo();
	if (doc?.uuid !== String(expectUuid))
		throw new Error(`the open document (${doc?.uuid ?? 'unknown'}) is not the one this checkpoint came from; nothing was restored`);
}

// Every pin and label connection point on the open page; a new stub end must not land on one (that would join nets).
async function occupiedPoints(): Promise<Set<string>> {
	const pts = new Set<string>();
	for (const c of await eda.sch_PrimitiveComponent.getAll(undefined, false)) {
		if (c.getState_ComponentType() === 'sheet')
			continue;
		for (const q of (await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId())) ?? [])
			pts.add(`${q.getState_X()},${q.getState_Y()}`);
	}
	return pts;
}

// Designators already on the page (all pages), for numbering new parts.
async function usedDesignators(): Promise<Set<string>> {
	return new Set((await eda.sch_PrimitiveComponent.getAll(undefined, true)).map(c => String(c.getState_Designator())));
}

/** "U?" -> next free "U<n>"; every sub-part of one device gets the same designator so EasyEDA keeps them one part. */
async function numberParts(comps: ISCH_PrimitiveComponent[], used: Set<string>): Promise<string> {
	let designator = String(comps[0].getState_Designator());
	if (designator.endsWith('?')) {
		const prefix = designator.slice(0, -1) || 'U';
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

const SUBPART_DX = 500; // sub-parts of a multi-part symbol go side by side, this far apart (10 mil units)
const withTimeout = <T>(p: Promise<T>, ms: number, what: string): Promise<T> =>
	Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`${what} did not return within ${ms / 1000}s`)), ms))]);

/**
 * Place a device with ALL its sub-parts. Live: STM32F405RGT6 is a 2-part symbol (I/O + power) and create() without a
 * sub-part name placed only part 1, so VDD/VSS were never on the sheet. lib_Device.get lists subPartNames.
 * Each create gets a timeout: live, one block placement never returned and the whole call hung for 10 minutes.
 */
async function placeDevice(dev: { uuid: string, libraryUuid: string }, x: number, y: number, rotation: number): Promise<ISCH_PrimitiveComponent[]> {
	const item = await withTimeout(eda.lib_Device.get(dev.uuid, dev.libraryUuid), 15000, 'reading the device').catch(() => undefined);
	const subs = item?.subPartNames ?? [];
	const names: Array<string | undefined> = subs.length > 1 ? subs : [undefined];
	const comps: ISCH_PrimitiveComponent[] = [];
	for (let i = 0; i < names.length; i++) {
		const c = await withTimeout(eda.sch_PrimitiveComponent.create(dev, x + i * SUBPART_DX, y, names[i], rotation, false, true, true), 30000, `placing ${names[i] ? `sub-part ${names[i]}` : 'the part'}`);
		if (!c)
			throw new Error(`EasyEDA could not place ${names[i] ? `sub-part ${names[i]}` : 'the part'} (bad uuid, or no schematic page open?)`);
		comps.push(c);
	}
	return comps;
}

// Stub out of the part's edge + a real net label at the end. Pins sharing a label name are one net in EasyEDA; the
// label is what makes the connection. The stub wire carries NO net name: EasyEDA draws a wire's net name as text on
// it, and on 20-unit stubs that text lay over the part's own pin names (seen live on the STM32, F5).
// partId: one primitive, or all primitives of a multi-part symbol (the one that has the pin is used).
async function connectPin(partId: string | string[], pinKey: string, net: string, occupied: Set<string>) {
	let pins: Awaited<ReturnType<typeof pinsOf>> = [];
	let pin: (typeof pins)[number] | undefined;
	const all: string[] = [];
	for (const id of Array.isArray(partId) ? partId : [partId]) {
		pins = await pinsOf(id);
		pin = pins.find(x => x.number === pinKey) ?? pins.find(x => x.name === pinKey);
		if (pin)
			break;
		all.push(...pins.map(x => `${x.number}:${x.name}`));
	}
	if (!pin)
		throw new Error(`pin "${pinKey}" not found. Pins: ${all.join(', ')}`);
	const [ex, ey] = staggeredStubEnd(pin, pins, occupied, STUB); // labels on neighbouring pins no longer stack (G22)
	if (occupied.has(`${ex},${ey}`))
		throw new Error(`stub end (${ex},${ey}) would touch another pin or label; move the part first`);
	const wire = await eda.sch_PrimitiveWire.create([pin.x, pin.y, ex, ey]);
	if (!wire)
		throw new Error('EasyEDA could not create the wire');
	const kind = labelKind(net);
	const label = kind === 'port'
		? await eda.sch_PrimitiveComponent.createNetPort('BI', net, ex, ey, portRotation(pin, { x: ex, y: ey }))
		: await eda.sch_PrimitiveComponent.createNetFlag(kind === 'ground' ? 'Ground' : 'Power', net, ex, ey, 0);
	if (!label)
		throw new Error('wire drawn but EasyEDA could not create the net label');
	occupied.add(`${ex},${ey}`);
	return { wireId: wire.getState_PrimitiveId(), labelId: label.getState_PrimitiveId(), net, from: [pin.x, pin.y], to: [ex, ey] };
}

async function resolvePart(part: string): Promise<string> {
	for (const c of await eda.sch_PrimitiveComponent.getAll(undefined, false)) {
		if (c.getState_ComponentType() === 'part' && (String(c.getState_Designator()) === part || c.getState_PrimitiveId() === part))
			return c.getState_PrimitiveId();
	}
	throw new Error(`no part "${part}" on the open page`);
}

async function movePart(part: string, x: number, y: number) {
	const id = await resolvePart(part);
	const key = (px: number, py: number): string => `${px},${py}`;
	const labels = new Map<string, { id: string; name: string }>();
	const otherPins = new Set<string>();
	for (const c of await eda.sch_PrimitiveComponent.getAll(undefined, false)) {
		const t = c.getState_ComponentType();
		if (t === 'sheet' || c.getState_PrimitiveId() === id)
			continue;
		// Only real net labels (same set as the nets handler) may be removed and re-made; parts, CBB blocks, short
		// symbols and NC markers are pins of their own and must never be deleted or turned into a net label.
		const isLabel = t === 'netflag' || t === 'netport' || t === 'offPageConnector';
		const name = isLabel ? String((c.getState_OtherProperty() as Record<string, unknown> | undefined)?.['Global Net Name'] || c.getState_Name() || '') : '';
		for (const q of (await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId())) ?? []) {
			if (isLabel && name)
				labels.set(key(q.getState_X(), q.getState_Y()), { id: c.getState_PrimitiveId(), name });
			else otherPins.add(key(q.getState_X(), q.getState_Y()));
		}
	}
	const wires = (await eda.sch_PrimitiveWire.getAll()).map((w) => {
		const raw = w.getState_Line() as number[] | number[][];
		const f = (Array.isArray(raw[0]) ? (raw as number[][]) : [raw as number[]]).flat();
		const pts: string[] = [];
		for (let i = 0; i + 1 < f.length; i += 2) pts.push(key(f[i], f[i + 1]));
		return { id: w.getState_PrimitiveId(), net: w.getState_Net(), pts };
	});
	const pins = await pinsOf(id);
	const plan: Array<{ pin: string; net: string }> = [];
	const remove = new Set<string>();
	for (const pin of pins) {
		const here = key(pin.x, pin.y);
		const nets = new Set<string>();
		if (labels.has(here)) {
			nets.add(labels.get(here)!.name);
			remove.add(labels.get(here)!.id);
		}
		if (otherPins.has(here))
			throw new Error(`pin ${pin.number} touches another part or symbol directly; not moving ${part}`);
		const pinWires = wires.filter(w => w.pts.includes(here));
		for (const w of pinWires) {
			if (w.pts.some(pt => pt !== here && otherPins.has(pt)))
				throw new Error(`pin ${pin.number} is wired directly to another part; not moving ${part}`);
			if (w.net)
				nets.add(w.net);
			remove.add(w.id);
			for (const pt of w.pts) {
				if (labels.has(pt)) {
					nets.add(labels.get(pt)!.name);
					remove.add(labels.get(pt)!.id);
				}
			}
		}
		if (nets.size > 1)
			throw new Error(`pin ${pin.number} touches several nets (${[...nets].join(', ')}); fix that before moving ${part}`);
		// Checked before anything is deleted: an unnamed wire would be removed with no net to reconnect to.
		if (pinWires.length && !nets.size)
			throw new Error(`pin ${pin.number} is on a wire with no net name or label, so it could not be reconnected; label that net first, then move ${part}`);
		if (nets.size)
			plan.push({ pin: pin.number, net: [...nets][0] });
	}
	// B3 (F-35): all or nothing. The page source is kept before anything is deleted; if the move or any reconnection fails, the
	// page is put back as it was, so a pin is never left without its net.
	const before = await eda.sys_FileManager.getDocumentSource().catch(() => undefined);
	const undo = async (why: string): Promise<never> => {
		const back = before ? await eda.sys_FileManager.setDocumentSource(before).catch(() => false) : false;
		throw new Error(`${why}; ${back ? `the page was put back as it was, ${part} did not move` : `the page could NOT be put back: check ${part}'s connections (or restore a schematic checkpoint)`}`);
	};
	if (remove.size) {
		await Promise.allSettled([eda.sch_PrimitiveWire.delete([...remove]), eda.sch_PrimitiveComponent.delete([...remove])]);
	}
	if (!(await eda.sch_PrimitiveComponent.modify(id, { x, y }).catch(() => false)))
		return undo(`EasyEDA could not move ${part}`);
	const occupied = await occupiedPoints();
	const reconnected: Array<{ pin: string, net: string, ok: boolean, error?: string }> = [];
	for (const { pin, net } of plan) reconnected.push({ pin, net, ...(await connectPin(id, pin, net, occupied).then(() => ({ ok: true }), e => ({ ok: false, error: describeError(e) }))) });
	const failed = reconnected.filter(r => !r.ok);
	if (failed.length)
		return undo(`pin ${failed.map(f => `${f.pin} (${f.net}): ${f.error}`).join('; ')} could not be reconnected`);
	return { to: [x, y], removed: remove.size, reconnected, atomic: !!before };
}

const STUB = 30; // stub wire length in schematic units (10 mil) = 300 mil; 20 put labels on top of pin names (F5)

async function pinsOf(primitiveId: string): Promise<Array<{ number: string; name: string; x: number; y: number }>> {
	const pins = await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(primitiveId);
	if (!pins)
		throw new Error(`no component with primitiveId ${primitiveId}`);
	return pins.map(p => ({ number: p.getState_PinNumber(), name: p.getState_PinName(), x: p.getState_X(), y: p.getState_Y() }));
}

// EasyEDA throws plain objects, or Errors whose message is "[object Object]" with the real detail in other own
// fields (code, cause, data...). Serialise every own property so the detail reaches Claude.
function describeError(err: unknown): string {
	if (err && typeof err === 'object') {
		const own = JSON.stringify(err, Object.getOwnPropertyNames(err));
		const msg = err instanceof Error ? err.message : '';
		return msg && msg !== '[object Object]' && own === '{}' ? msg : `${msg ? `${msg} ` : ''}${own}`;
	}
	return String(err);
}

function reply(msg: object): void {
	eda.sys_WebSocket.send(WS_ID, JSON.stringify(msg));
}

// --- Pairing -------------------------------------------------------------------------------------------
// The server proves it knows the pairing code before this extension handles any request, and vice versa.
const PAIR_KEY = 'pairCode';
// Verification is bound to a session, not to a flag: the server's challenge is the session id, the server stamps it
// on every request, and a request is served only if its sid is the challenge whose server proof was checked.
// A new connection (or a fake server) that skips the challenge or fails the proof never matches, whatever order
// EasyEDA runs its callbacks in (live, the open callback fired after the handshake).
let currentChallenge = '';
let verifiedSid = '';
let welcomeSeen = false;
let myNonce = '';
let prompting = false;

function randomHex(bytes: number): string {
	const buf = new Uint8Array(bytes);
	const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
	if (c?.getRandomValues)
		c.getRandomValues(buf);
	else for (let i = 0; i < bytes; i++) buf[i] = Math.floor(Math.random() * 256); // ponytail: only a nonce, not a key
	return [...buf].map(x => x.toString(16).padStart(2, '0')).join('');
}

function storedCode(): string {
	try {
		return normalizePairingCode(eda.sys_Storage.getExtensionUserConfig(PAIR_KEY));
	}
	catch {
		return '';
	}
}

function sendHello(challenge: string, code: string): void {
	myNonce = randomHex(16);
	helloAt = Date.now();
	reply({ type: 'hello', nonce: myNonce, proof: hmacSha256Hex(code, `ext|${challenge}`) });
}

function onChallenge(challenge: string): void {
	currentChallenge = challenge;
	verifiedSid = '';
	welcomeSeen = false;
	const code = storedCode();
	if (code)
		return sendHello(challenge, code);
	if (prompting)
		return;
	prompting = true;
	try {
		askForCode(challenge);
	}
	catch (err) {
		prompting = false;
		toast(`Cannot show the pairing dialog (${describeError(err)}). Please report this.`, 'error');
	}
}

function askForCode(challenge: string): void {
	eda.sys_Dialog.showInputDialog(
		'Enter the pairing code Claude shows (ask Claude: "check the bridge status").',
		'You only need to do this once.',
		'Pair Claude Bridge',
		'text',
		'',
		{ placeholder: 'XXXX-XXXX-XXXX-XXXX', maxlength: 24 },
		(value: unknown) => {
			prompting = false;
			const entered = normalizePairingCode(value);
			if (!entered)
				return;
			void eda.sys_Storage.setExtensionUserConfig(PAIR_KEY, entered);
			sendHello(challenge, entered);
		},
	);
}

// Handshake messages; returns true when the message was part of the handshake.
function onPairingMessage(msg: { type?: string, nonce?: string, proof?: string, reason?: string }): boolean {
	if (msg.type === 'heartbeat')
		return true;
	if (msg.type === 'challenge') {
		onChallenge(String(msg.nonce ?? ''));
		return true;
	}
	if (msg.type === 'welcome') {
		welcomeSeen = true;
		const code = storedCode();
		if (code && myNonce && currentChallenge && msg.proof === hmacSha256Hex(code, `srv|${myNonce}`)) {
			verifiedSid = currentChallenge;
			if (!announced)
				toast('Claude bridge connected', 'success');
			announced = true;
		}
		else {
			toast('The program on the Claude port failed the pairing check; not connecting. Restart Claude Code and click Claude > Connect.', 'error');
			stopRetrying();
			eda.sys_WebSocket.close(WS_ID, 1000, 'server failed pairing');
		}
		return true;
	}
	if (msg.type === 'rejected') {
		const reason = String(msg.reason ?? '');
		if (reason.includes('wrong pairing code'))
			void eda.sys_Storage.setExtensionUserConfig(PAIR_KEY, '');
		// Stop retrying only when retrying cannot help (wrong code, lockout); a slow first entry should just retry.
		if (/wrong pairing code|too many/.test(reason))
			stopRetrying();
		toast(`Claude bridge: ${msg.reason ?? 'rejected'}. Click Claude > Connect to try again.`, 'error');
		return true;
	}
	return false;
}

async function onMessage(event: MessageEvent): Promise<void> {
	let id: unknown;
	try {
		const msg = JSON.parse(String(event.data));
		lastSeen = Date.now(); // any message (heartbeat, request, handshake) shows the link is alive
		if (onPairingMessage(msg))
			return;
		id = msg.id;
		if (!verifiedSid || msg.sid !== verifiedSid) // never act for a server that has not proven the pairing code on this session; say why
			throw new Error(`not paired: ${verifiedSid ? 'request is not from the verified session' : `the server has not passed the pairing check (challenge ${myNonce ? 'answered' : 'not seen'}, welcome ${welcomeSeen ? 'seen but proof wrong' : 'not seen'})`}`);
		const handler = Object.prototype.hasOwnProperty.call(HANDLERS, msg.method) ? HANDLERS[msg.method] : undefined;
		if (!handler)
			throw new Error(`method not allowed: ${msg.method}`);
		reply({ id, result: await handler(msg.params ?? {}) });
	}
	catch (err) {
		// Always answer - an unanswered request looks like a timeout on the server.
		// EasyEDA sometimes throws plain objects; String() would turn those into "[object Object]".
		const msg = describeError(err);
		reply({ id, error: msg });
	}
}

function toast(message: string, type: 'success' | 'error' | 'info'): void {
	eda.sys_ToastMessage.showMessage(message, type as ESYS_ToastMessageType);
}

const RETRY_TIMER = 'claude-bridge-retry';
let announced = false; // toast once per Connect click, not on every silent 5 s reconnect
function register(): void {
	// "Connected" is announced only after the server passed the pairing check (onPairingMessage). Verification is
	// reset by each new challenge, NOT here: live (4.1.105) this open callback can run after the handshake finished,
	// which un-verified a paired server and made the extension silently ignore every request.
	return eda.sys_WebSocket.register(WS_ID, serverUrl(), onMessage, () => {});
}

// Every 3 s: keep the link alive. register() alone is a no-op once EasyEDA has the id, even when the server behind
// it restarted (live: the bridge often stayed down after /mcp until the user clicked Connect). So when the link is
// not healthy (see retryDecision), close the id explicitly and register again.
let lastSeen = 0;
let helloAt = 0;
function retryTick(): void {
	if (retryDecision({ verified: !!verifiedSid, lastSeen, prompting, helloAt }, Date.now()) === 'wait')
		return;
	verifiedSid = '';
	try {
		eda.sys_WebSocket.close(WS_ID, 1000, 'reconnect');
	}
	catch {}
	try {
		register();
	}
	catch {}
}

function startRetrying(): void {
	stopRetrying();
	eda.sys_Timer.setIntervalTimer(RETRY_TIMER, 3000, retryTick);
}

function stopRetrying(): void {
	try {
		eda.sys_Timer.clearIntervalTimer(RETRY_TIMER);
	}
	catch {}
}

// Start trying to reach Claude as soon as the extension loads, so a reinstall or EasyEDA restart needs no click
// (live: every reinstall needed Claude > Connect). Silent: no toast until a connection actually opens.
// Auto-connect on load is OPT-IN: only after the user clicked Claude > Connect at least once (stored consent);
// Disconnect withdraws it. Without consent a process squatting on the port must not get EasyEDA for free.
// shortcut: consent, not authentication - the planned pairing token is the real fix.
const CONSENT_KEY = 'autoConnect';
export function activate(): void {
	try {
		if (eda.sys_Storage.getExtensionUserConfig(CONSENT_KEY) !== true)
			return;
		startRetrying();
	}
	catch {}
}

export function connect(): void {
	try {
		// register() ignores changed params for an existing id, so drop any old connection first.
		try {
			eda.sys_WebSocket.close(WS_ID, 1000, 'reconnect');
		}
		catch {}
		announced = false;
		void eda.sys_Storage.setExtensionUserConfig(CONSENT_KEY, true);
		verifiedSid = '';
		helloAt = 0;
		register();
		// Claude restarts the server on /mcp, /reload-plugins and every new session; retryTick notices the silent
		// link (server heartbeat stops) and reconnects without another click.
		startRetrying();
		toast('Connecting to Claude... (is Claude Code running with the easyeda plugin?)', 'info');
	}
	catch (err) {
		toast(`Cannot connect. Enable "Allow External Interaction" for Claude Bridge in Extension Manager. (${err})`, 'error');
	}
}

// Claude > Reset Pairing Code: forget the stored code and reconnect, so the next challenge asks for it again
// (after the server's pairing file was deleted, or a wrong code was saved).
export function resetPairing(): void {
	try {
		void eda.sys_Storage.setExtensionUserConfig(PAIR_KEY, '');
	}
	catch {}
	toast('Pairing code cleared. Connecting: enter the code Claude shows.', 'info');
	connect();
}

// Claude > Choose Port: for a second Claude session (its bridge status names the port). Only the server's fixed list is accepted.
export function choosePort(): void {
	try {
		eda.sys_Dialog.showInputDialog(
			`Port of the Claude session to connect to: ${BRIDGE_PORTS.join(', ')}. 52741 is the first session; ask Claude "check the bridge status" to see its port.`,
			`Now: ${serverUrl().split(':').pop()}`,
			'Claude Bridge port',
			'text',
			'',
			{ placeholder: '52741', maxlength: 5 },
			(value: unknown) => {
				const p = Number(String(value ?? '').trim());
				if (!BRIDGE_PORTS.includes(p)) {
					if (String(value ?? '').trim())
						toast(`Not a Claude Bridge port. Use one of ${BRIDGE_PORTS.join(', ')}.`, 'error');
					return;
				}
				void Promise.resolve(eda.sys_Storage.setExtensionUserConfig(PORT_KEY, p)).then(() => connect());
			},
		);
	}
	catch (err) {
		toast(`Cannot show the port dialog (${describeError(err)}).`, 'error');
	}
}

export function disconnect(): void {
	try {
		eda.sys_Timer.clearIntervalTimer(RETRY_TIMER);
		void eda.sys_Storage.setExtensionUserConfig(CONSENT_KEY, false);
		eda.sys_WebSocket.close(WS_ID, 1000, 'user');
	}
	catch {}
	toast('Claude bridge disconnected', 'info');
}
