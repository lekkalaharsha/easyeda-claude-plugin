# All known gaps (status 2026-12-06, plugin 0.38.0, server 0.38.0, extension 0.36.0)

Sources: live use on EasyEDA 4.1 (an STM32H743 4-layer board), `benchmarks/`, evals, `landscape.md`, `easyeda-org-survey.md`.
`#` = `TASK.md`. P0 blocks release, P1 blocks "replaces a role", P2 later.

**Status words** (only what the evidence in the last column supports):
- **closed, live**: fixed and seen working on a real EasyEDA
- **closed, tested**: fixed and covered by a unit, fake-EasyEDA or bridge test; not yet seen live (the live check is in `docs/test-plan.md`)
- **partly**: some of it built, the rest named
- **owner**: waits for a decision or action only the owner can take
- **open**: not done, planned (task number)
- **deferred**: not for phase 1, with the reason

| ID | Gap | P | Status | Evidence, or why not |
|---|---|---|---|---|
| G1 | Netlist and screenshot calls stall after edits | P0 | **closed, live** (watch item) | built: EasyEDA wait barriers (ext 0.35.1), one retry for timed-out reads, CLI transport (0.37.0). Live 2026-12-06: five rounds of PCB edit, then netlist, then screenshot, 15 calls, each 3-5 s, no stall and no timeout, plus four earlier sessions without one. The stall was intermittent: if it returns, reopen |
| G2 | A timed-out route keeps running; no status, cancel or edit lock | P0 | **closed, live** | 2026-12-06 live: status "running, 121 s", a PCB write refused with the lock message, cancel ended the route ("cancelled, nothing was imported"), board unchanged (0 tracks), lock released; also in the bridge test |
| G3 | Delete-then-reconnect can half-apply; no atomic edit | P0 | **partly** | replace_part removes the usual reason (swap a part); rule P2 and the checkpoint cover the rest; a true transaction needs an EasyEDA API that does not exist |
| G4 | `pcb_delete_tracks` throws (null length) | P0 | **closed, tested** | deletes one at a time since 0.31; `pcb_delete_objects` used live many times (smoke 2026-12-06) |
| G5 | `pcb_feasibility` crashed on one imported board | P0 | **closed, live** | ran on the real board ("tight"), bounding-box reads guarded since 0.34.1; the crash did not reproduce |
| G6 | Extension handlers have no tests | P0 | **partly** | fake-EasyEDA tests (`extension/test/handlers.test.mjs`): delete, clear routing, layers, switch document, replace part, define groups, add track, add via, create pour, wait barriers, no generic dispatcher: 9 write handlers. About 30 other write handlers and the reads are untested |
| G7 | 0.30.0 features and new review rules not run live | P0 | **closed, live** | inner pours seen live (0.30.0); review run on the real board 2026-12-06 (0 findings, notChecked present); crystal and drive rules also in unit tests |
| G8 | No git remote, tag, release, store listing or install proof | P0 | **owner** | CI, release workflow, templates written but never run on GitHub; needs D1 (`docs/release-action-plan.md`) |
| G9 | No privacy note; history carries the author's e-mail | P0 | **owner** | PRIVACY.md written; e-mail in commit metadata only (history scanned): decision D2 |
| G10 | No recorded pass of any reference board R1-R5 | P0 | **open** | needs live runs; plan in `docs/test-plan.md` (L4); the reference board is one recorded complete board, not R1-R5 |
| G11 | No usable router on 4 layers | P1 | **closed, live** | FreeRouting route of the 4-layer reference board: 0 unconnected, DRC empty, no hand fixes (smoke run 2) |
| G12 | Cannot delete copper areas or outline, or set layer count | P1 | **closed, live** | live 2026-12-06: a temporary pour was created and deleted (second delete: notFound), `set_layers` 4 on the 4-layer board answered ok, rebuild pours and DRC empty afterwards; unroute seen live. Outline delete not run (it would remove the real outline) |
| G13 | Placement is hand-planned; capacitor orientation unchecked | P1 | **partly** | `pcb_signal_check` seen live (found 2 backwards, several far); automatic placement not built |
| G14 | No differential pairs, length match, stitching, keep-out | P2 | **partly** | skew measured live; board-edge and peg keepouts seen live; `easyeda_pcb_define_groups` writes pairs, classes and equal-length groups (0.42.0, fake-tested, dry run seen live, not created on the real board); length matching (#88) and stitching vias: open |
| G15 | Review cannot see pin functions | P1 | **partly** | pin-name rules (USB swap, VCAP, SWD) seen live; held-out run found and fixed four name problems; the rest depends on datasheets |
| G16 | No datasheet pin or value check or fetch | P1 | **partly** | `easyeda_check_pinout` (symbol against a datasheet pin table) is built and unit-tested, not run live; no datasheet fetch (reading PDFs stays with Claude) |
| G17 | No regulator or track-width calculators | P1 | **closed, live** | `easyeda_calc` used during the reference board review (track widths, divider, LDO heat) |
| G18 | Benchmark boards self-written | P1 | **partly** | 12 open boards from two designers (`docs/heldout.md`); first-look results weak; second-person triage and a fresh set still needed |
| G19 | Claude starts a 4-layer layout before stating the limit | P1 | **partly** | the limit is gone for routing (FreeRouting does 4 and 6 layers); the pcb-layout skill now says to state what the tools can and cannot do before the first placement (2026-12-06); the effect is unmeasured: evals need the owner's cost OK (#104) |
| G20 | No replace-part or rename-net tool | P1 | **closed, live** (replace); **deferred** (rename) | `easyeda_schematic_replace_part` (0.38.0) uses EasyEDA's `replace` call; live 2026-12-06: C27 swapped to C59461, netlist names CL10A226MQ8NRNC on the same two nets, BOM agrees, DRC empty after import. Rename: delete and reconnect works (skill); the Source API call needs net-label ids that the plugin cannot list yet |
| G21 | Component list too large | P1 | **closed, live** | 12k vs 146k characters on the real board |
| G22 | Labels and power flags overlap | P2 | **deferred** | cosmetic; no effect on connectivity |
| G23 | Net labels cannot be modified; region screenshot ignored | P2 | **deferred** (labels); **closed, explained** (region) | EasyEDA 4.1.126: `navigateToRegion` returns false and the image is always the whole sheet; the tool now says "region ignored" instead of pretending |
| G24 | No datasheet-to-symbol/footprint | P2 | **deferred** | EasyEDA ships an official AI library builder extension (`docs/easyeda-org-survey.md` #13): hand off, do not rebuild |
| G25 | No test points | P2 | **deferred** | rev B of the reference board (`docs/private-revB.md`); firmware target is phase 2 |
| G26 | No stock/price, Gerber/CPL check | P2 | **partly** | `easyeda_dfm_check` (0.39.0) checks JLC FR4 limits (8 pass on the real board, 6 not checked); stock and price need a web source we do not trust without a page; Gerber and pick-and-place file checks not built |
| G27 | No simulation, SI or thermal analysis | P2 | **deferred** | hand-off to EasyEDA's NGspice and SimulIDE extensions (#98) |
| G28 | One project size: no multi-board choice | P2 | **partly** | paged and filtered lists done; choosing between several boards in one project: open |
| G29 | Part reads cover every schematic, netlist one | P0 | **closed, tested** | review and bring-up reconcile duplicated designators against the netlist labels (`reconcileParts`, unit-tested); the raw part list still shows all pages and warns |
| G30 | No tool to switch the open document | P0 | **closed, live** | `easyeda_open_document` pcb -> schematic -> pcb, seen live 2026-12-06 |
| G31 | Router file lacks board-edge and slot clearance | P1 | **closed, live** | `edge_mm` and `holes` options: 0 edge and 0 peg errors on the real board (smoke run 2) |
| G32 | No differential-pair skew repair | P2 | **open** | #88 |
| G33 | `fit` screenshot returned the PCB while the schematic was in front | P2 | **closed, explained** | not reproducible after the wait barrier; the capture now names the focused tab |
| G34 | A part changed with modify_component keeps the old library device | P1 | **closed, live** | replace_part fixed C27 live (see G20) |

## Counts (34 gaps)
- closed, live: 13 (G1 with a watch, G2, G5, G7, G11, G12, G17, G20 replace part, G21, G30, G31, G33 as explained, G34)
- closed, tested: 2 (G4, G29)
- partly: 10 (G3, G6, G13, G14, G15, G16, G18, G19, G26, G28)
- owner: 2 (G8, G9)
- open: 2 (G10, G32)
- deferred: 5 (G22, G23, G24, G25, G27), each with its reason; the rename half of G20 is deferred too

Release blockers left: the owner items G8 and G9; the proof items G10 (reference boards) and G6 (more handler tests). Items I cannot close alone: G8, G9 (owner decisions), G10 (needs fresh projects and prompts), G18 (second person), G19 (paid evals).

## Works well (seen live)
Pairing and reconnect; the CLI transport; tab switching; part search with warnings; batch place and wire; multi-part symbols;
checkpoints; the safety hook and the router lock; PCB batch placement and overlap check; inner-layer copper; FreeRouting round
trip with planes, edge and peg keepouts and a DRC verdict.

## 2026-12-06 (slots)
- G-slot (mostly closed): other-net copper next to a slot in a netted pad. `slot_retry` on easyeda_pcb_freeroute fences the DRC-named points and routes again: clean on the USB-C test board (docs/test-results/2026-12-06-slots-and-fab-check.md). Open: fence size is fixed (0.6 mm), tested on one board.
