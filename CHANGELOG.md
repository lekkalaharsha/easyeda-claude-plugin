# Changelog

Versions are plugin / server numbers; the bridge extension has its own (it changes less). "Live" = run on a real EasyEDA Pro 4.1.

## Unreleased (0.48.0, extension 0.47.0)

Built and tested offline (unit tests, the fake EasyEDA bridge, the fake extension); none of it has run in EasyEDA yet. Includes the 0.47.0 fixes below.
- New tools: `easyeda_pcb_fix_drc` (re-route the nets at DRC error points, undo a round that does not lower the count; asks first), `easyeda_test_points`, `easyeda_requirements_check` (JSON spec), `easyeda_bom_report` (interactive HTML BOM, snapshot, compare), `easyeda_board_manifest` (board-manifest.json).
- `easyeda_review_file` also reads KiCad `.net` netlists (tested on a hand-written fixture only). Sheet paths are dropped from net names only when the short name is unique.
- Review rules: decoupling per named supply pin (info), regulators known by VIN/VOUT pins, LDO dropout for well-known parts, 5 V output into a non-5 V-tolerant MCU. Benchmark unchanged: 15/16, 0 false alarms.
- Calculators `via_current` and `mosfet_thermal`.
- Rule backups record their PCB; restoring onto another PCB is refused (old backups still restore).
- `easyeda_pcb_freeroute` `slot_fence_mm`; a spot the DRC names again gets a 1.5x fence.
- Blocks `reverse_polarity_pfet`, `qwiic_i2c`, `usb_uart_ch340c` (part pins read from the library; not placed live yet).
- Part facts from `easyeda_verify_parts` are cached and served, marked cached, when EasyEDA does not answer.
- Six new skills: battery-safety, high-speed-interfaces, rf-antenna, design-for-test, cost-down, mechanical-fit. Every task skill now ends with a "Done when" line, and skills that share trigger words name each other ("for X use Y").
- `easyeda_power_tree`: rails, the regulators between them and an indented tree; with loads per rail it gives each regulator's current, LDO dissipation, a rough junction temperature and findings (over rating, over 80 %, below dropout, too hot, over 500 mA from USB).
- `easyeda_netlist_diff`: snapshot the schematic and compare revisions, or compare two .enet / KiCad .net files with no EasyEDA: parts added, removed or changed, nets renamed, added or removed, pins moved. Unnamed nets are matched by their pins.
- `easyeda_simulate`: ngspice simulation (operating point, transient, AC) of a circuit given as parts or taken from schematic nets; measurements per net, an HTML plot and the SPICE deck under `~/easyeda-backups/sim`. Values and sources are checked so nothing can reach ngspice's command language. Needs ngspice installed; tested with a stand-in, not yet with ngspice itself.
- More blocks with pins read from the library: `rs485_sp3485`, `can_tja1051`, `microsd_spi`, `swd_header_5p` (not placed live yet).
- `easyeda_test_points` `place`: adds Keystone 5019 test points on rails and ground (or every listed net); placed ones are recognised by LCSC number.
- `easyeda_pcb_freeroute` `keep_routed`: existing tracks and vias are marked protected so only open connections are routed; refused together with `slot_retry`.
- Design check: one supply written two ways ("+3V3" and "3V3", "3.3V" and "3V3") is flagged.
- Origin rule: the desktop app's `https://client` plus six known EasyEDA web hosts, no longer any subdomain. The web app's origin has never been seen, so web-app users could be refused: report it if so.
- Extension 0.47.0: a second Claude session listens on the next free port (52741-52744) and bridge status names it, Claude > Choose Port picks it in EasyEDA; `easyeda_open_document` `board` chooses a board in a multi-board project; schematic part moves are all-or-nothing; labels on neighbouring pins no longer stack.

Live checklist for this release: A1-A11 of TASK.md, then: second session port, board choice, a part move that fails halfway, USB-C block labels, fix_drc on a board with errors, the three new blocks, requirements check, BOM page, manifest, test points.

## 0.47.0 (extension 0.46.0)

Fixes from one full-feature sweep (every tool run live on 2026-12-06 in a fresh project and on the USB-C test board), delivered together:
- Planner: a decoupling capacitor lines up with the IC pin it shares a net with (was the middle of the IC side: 3.8 mm from the pin); any rotation angle gets its turned box (was: treated as unturned). Needs extension 0.46.0 for pin data.
- `easyeda_pcb_find_free_spots` reads the board size from the outline (it assumed 45 x 45 mm and offered spots off a 30 x 20 mm board).
- `easyeda_bringup_plan`: an input rail that reaches a connector is fed by the connector (it named the regulator that takes it in); no programming steps or "no programming interface" warning on a board with no MCU.
- `easyeda_pcb_set_net_width` warns when the nets are already routed narrower than the new rule (they show up as DRC errors until re-routed).
- `easyeda_schematic_place_parts` refuses parts at a negative x or y (off every sheet) and warns past the A4 edge.
- `easyeda_project_open` with init waits up to 8 s for EasyEDA's own default board before creating one (it made a second board).
- The export hook no longer calls every non-connection DRC error "clearance".

- DFM annular ring: a plated pad whose reported copper is narrower than its own drill (EasyEDA gave 0.03 mm for an oval shield pad) is no longer a failure; it is left out and named in the note. Found live on the USB-C board; the planner turn (270 degrees for a left-edge connector) was confirmed live in the same run.
- **Behaviour change:** the command-line route to EasyEDA is off by default (`EASYEDA_TRANSPORT=auto` or `cli` turns it on). Extensions older than 0.39.0 miss the newest handlers; install the new `.eext` or opt in.
- External review fixes (`docs/external-review-2026-12-06.md`): network paths refused by `easyeda_review_file`; PCB import gated; server checks checkpoint age and file; export blocked after an un-imported schematic edit; unreadable DRC never "clean"; private file modes; CSV formula text; clearance fit uses the board rule only; DFM warnings for 2-layer vias and round holes; electronics rule fixes (crystal load caps, USB-PD CC, BOOT0, ESP32-C3 strap, reset polarity, gate drive).
- `easyeda_verify_fab_package` (Gerber layers, closed outline, BOM and placement parity, LCSC numbers, HTML rotation plot); FreeRouting reads slots and holes of unwired pads as keep-outs by itself (`auto_keepouts`, extension 0.41.0).
- `easyeda_pcb_place_plan`: placement coordinates from intent (anchors on edges or at the centre, small parts clustered on an IC side), no overlaps, nothing off the board; `easyeda_pcb_freeroute` `slot_retry` for slot errors in wired pads.
- Extension 0.45.0 and the placement planner: an anchor on a board edge without a rotation is turned so the part faces the edge, from its pad positions (found live: a USB-C connector rotated the wrong way put its pads on the board edge, 12 edge errors and 5 unconnected pads). Also: the DFM annular-ring check compares short side with short side, so a rotated slot pad is no false failure.
- Extension 0.43.0: after a server restart (/mcp, new session) the bridge reconnects by itself in about 35 s (it took 97 s: stale window 45 s -> 32 s, retry tick 5 s -> 3 s). No click needed; measured live.
- `easyeda_project_create`, `easyeda_project_open`; `place_block` refuses off-sheet blocks; release file lists (`docs/release-files.md`).

## 0.44.x
- `docs/threat-model.md`; design text is treated as data (skill rule 16); FreeRouting older than 2.2.3 is refused; review rules from the official catalogue, `easyeda_review_file`, `easyeda_review_report`, `easyeda_pcb_net_report`, `easyeda_pcb_define_groups`, FreeRouting `optimize`/`threads`.

## 0.39.0
- `easyeda_dfm_check`: JLC FR4 manufacturing limits (limits from EasyEDA's Apache-2.0 JLC DFM Checker); `easyeda_schematic_replace_part`; CLI transport (`easyeda-pro invoke`) when the extension is not connected, and as a fallback for handlers an older extension lacks; router status, cancel and edit lock; `easyeda_open_document`; duplicate designators reconciled from the netlist; honest region screenshots.

## 0.36.0
- **Guard rails** written down and tested: `docs/guardrails.md`, the `guard-rails` skill, `server/test/guardrails.test.mjs` (every write tool is gated or consciously listed as additive).
- Reliability: `easyeda_open_document` (switch tab; extension 0.35.0), router status and cancel with an edit lock while FreeRouting runs, one retry for netlist and screenshot reads that time out.

- Review engine: rails recognised by connection, USB-C and D+/D- recognition fixes, decimal rail names (3.3V); held-out test on 12 open-hardware boards (`docs/heldout.md`).
- FreeRouting: optional `edge_mm` keeps copper away from the outline (tested offline only).
- Extension: handlers are tested against a fake EasyEDA object (`extension/test/handlers.test.mjs`); extension 0.34.2.
- Skills and agent use the calculators, signal check and pinout check; `/easyeda-route`.

## 0.34 (live)
- 0.34.4 router clearances raised to the board rule (first live route had 311 clearance errors; the second 6, all at the board edge and connector pegs). 0.34.3 inner copper areas declared as planes in the router file. 0.34.2 FreeRouting found in `~/tools/freerouting`. 0.34.1 two bugs from the live test.
- 0.34.0 capacitor distance and direction check, differential pair skew, impedance estimate, datasheet pin-table check.

## 0.31 to 0.33
- FreeRouting round trip (DSN export, router, SES import), unroute, layer count, delete pours and the outline, calculators (track width, LDO heat, crystal load, feedback divider, microstrip), compact paged part lists, review rules for crystal load, drive pull-down, CC resistor value, VCAP, reset and SWD, USB swap.
- `benchmarks/review_bench.mjs`: 15 of 16 planted mistakes found, 0 false alarms (on a board written for it).

## 0.30
- Copper areas on inner layers (live).

## 0.27 to 0.29
- Smart part finder with internet fallback, batch place and wire, multi-part symbols, schematic notes for parts that cannot be placed.

## 0.21 to 0.26
- Pairing with HMAC proof, reliable reconnect, safety hook with document-bound checkpoints, review engine and bring-up plan, extension version check.

## Earlier
- Schematic blocks, ERC and design check, PCB import, placement, overlap check, auto-route with DRC verdict, fab export gate.
