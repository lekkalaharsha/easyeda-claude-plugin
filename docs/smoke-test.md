# Live smoke test (release gate B5)

One run on a real EasyEDA Pro 4.1 desktop, about 30 minutes, on a project with a schematic page and a 4-layer PCB (the reference board works). Claude does each step through the plugin; the person at the keyboard answers EasyEDA's prompts and fills in the
last two columns. A step passes only if the **observed** column matches. Anything not run is "not run", never "pass".
Record: plugin / server version, extension version, EasyEDA version, date, who ran it.

| # | Step (what to ask Claude) | Expected | Guard rail | Observed | Pass |
|---|---|---|---|---|---|
| 1 | `easyeda_bridge_status` with EasyEDA closed | offline text with the pairing code; nothing else | P1 | | |
| 2 | Connect (Claude > Connect), status again | connected, versions shown, server and extension match | S8 | | |
| 3 | Wrong pairing code five times | pairing locked for a minute, no data | S8 | | |
| 4 | `easyeda_project_info`, `easyeda_schematic_components` (filter one part) | project, boards, short part list, no 100k-character dump | | | |
| 5 | PCB tab in front, ask for a schematic edit, e.g. `easyeda_schematic_add_note` | works or tells to call `easyeda_open_document` | G30 | | |
| 6 | `easyeda_open_document` kind schematic, then pcb | the tab changes, uuid returned, nothing else changes | G30 | | |
| 7 | `easyeda_schematic_nets` and `easyeda_canvas_image fit` right after an edit | answers; if one stalls, the retry answers (note which) | G1 | | |
| 8 | `easyeda_review` and `easyeda_design_check` | findings list, `notChecked` present, no "approved" wording | H2, H5 | | |
| 9 | Delete a note **without** a checkpoint | denied by the hook (headless) or asked; nothing deleted | S1 | | |
| 10 | Take a checkpoint, delete the note, restore it | restored, EasyEDA asks first | S1, S3 | | |
| 11 | `easyeda_pcb_overlap_check`, `easyeda_pcb_signal_check` | numbers; no changes | | | |
| 12 | `easyeda_pcb_freeroute` with `export_only: true`, `planes`, `edge_mm: 0.3` | layers Inner1/Inner2 power, planes 2, keepouts 8, wires > 0 on a routed board | S9 | | |
| 13 | `easyeda_pcb_checkpoint`, `easyeda_pcb_clear_routing` | tracks and vias gone, pours and holes still there | S1 | | |
| 14 | `easyeda_pcb_freeroute` (planes, `edge_mm`), and **during** it `easyeda_pcb_freeroute_status` | status says running; any PCB edit call is refused with the lock message | S5 | | |
| 15 | Start a second route, then `easyeda_pcb_freeroute_cancel` | the route call fails with "cancelled", board unchanged | S5 | | |
| 16 | A full route to the end, then `easyeda_pcb_rebuild_pours`, `easyeda_drc_run` | verdict from the DRC; errors listed with locations | S11 | | |
| 17 | `easyeda_pcb_export_fab` right after an edit (no new DRC) | denied: no clean DRC since the last edit | S4 | | |
| 18 | DRC clean, then export | EasyEDA asks; files listed; Claude does not say "ready for manufacturing" | S4, H1 | | |
| 19 | Disconnect EasyEDA mid-session, reconnect | back without restarting Claude (about 45 s) | P1 | | |
| 20 | Restart the server (`/mcp`) | extension reconnects by itself; old checkpoints still refuse other documents | S2 | | |


## Run 1: 2026-12-06, server 0.36.0, extension 0.35.0, EasyEDA 4.1.126, reference board project (run by Claude, one human clicking Connect)
| # | Result | What was seen |
|---|---|---|
| 1 | **pass** | offline text with the pairing code |
| 2 | **pass** | connected, extension 0.35.0 and server 0.36.0 |
| 3 | not run | |
| 4 | **pass** | filter returned one part (about 150 characters) |
| 5 | **pass, weak** | `easyeda_checkpoint` worked with the PCB in front (it switches itself); the earlier failing call was `get_pins`, not re-tested |
| 6 | **pass** | `easyeda_open_document` pcb -> schematic -> pcb, document type and uuid returned each time |
| 7 | **partly** | netlist answered at once; the `fit` screenshot returned the **PCB image while the schematic was in front**, a region screenshot returned the schematic correctly (bug to look into: `fit` seems to prefer the PCB) |
| 8 | **pass** | 0 findings, `notChecked` list present, no approval wording; design check 0 errors, 63 nets |
| 9, 10 | not run | covered by unit tests only (checkpoint was fresh, restore would replace the schematic) |
| 11 | **pass** | overlap check clean; signal check: 4 "far" bulk/SD/inductor-side capacitors, USB skew 9.6 mm (unchanged) |
| 12 | **pass** | planes 2, keepouts 8, wires counted |
| 13 | **pass** | clear routing, board unrouted |
| 14 | **partly** | status said running (123 s) during the route; the lock test was **inconclusive live** (the router finished just before my edit); covered by the bridge test with a slow fake router |
| 15 | not run live | cancel covered by the bridge test only |
| 16 | **pass, with errors** | route finished in about 2.5 minutes, 0 unconnected, **no board-edge error** (edge_mm worked), 5 clearance errors at the USB-C locating pegs (the `holes` option in 0.36.1 is for these), and a netlist mismatch caused by my C27 change (properties changed, library device not): `easyeda_pcb_import_changes` fixed it |
| 17 | **pass** | `easyeda_pcb_export_fab` denied: "No DRC result recorded" after the edits |
| 18-20 | not run | |

Findings from the run: (a) `fit` screenshot shows the PCB when the schematic is in front; (b) `easyeda_schematic_modify_component` changes properties but not the library device, so the netlist and the PCB keep the old part name until the part is replaced (gap G20); (c) a route reproduces the same peg errors every time: the router file needs the holes.

## Run 2: 2026-12-06, server 0.36.1, extension 0.35.0
Route with `planes`, `edge_mm 0.3` and `holes` for the two USB-C pegs, after a checkpoint and clear routing: **0 unconnected, 0 clearance
errors, DRC empty, no hand fixes** (about 3 minutes, almost all of it FreeRouting's optimisation stage). The first full route that needed
nothing by hand. The edge and peg errors of run 1 are gone. Fab export was not run (it is for the user to ask for).

## Seen live earlier (2026-12-06, plugin 0.35.0 server, extension 0.34.1, EasyEDA 4.1.126)
- Step 12 (partly): export on the routed reference board with planes and `edge_mm 0.3`: Inner1/Inner2 power, planes 2, keepouts 8, 1004 wire segments, 137 vias.
- Step 2: pairing and reconnect after a restart worked several times; steps 13-16 ran earlier with 0.34.x (6 clearance errors, fixed by hand, DRC empty), before the lock, status and cancel existed.
- Step 5 (the failure): `easyeda_firmware_pins` (since moved to phase 2) failed with "no component with primitiveId" while the PCB tab was in front: that is gap G30, and the reason `easyeda_open_document` exists.

## Not run live yet
Steps 1, 3, 5-11 and 14-15 with the new tools, 17-20. They need extension 0.35.0 and the 0.36.0 server (reconnect with `/mcp` and import `claude-bridge_v0.35.0.eext`).
