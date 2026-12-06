# Features (plugin 0.27.0)

This file lists what the EasyEDA Claude plugin does today. For what comes next, see [TASK.md](../TASK.md) (roadmap section D). For how it compares with other tools, see [landscape.md](landscape.md).

Status: ✅ tested live in EasyEDA · 🧪 unit/end-to-end tested with a fake EasyEDA, not yet live · ⚠️ known limits

## How it fits together
- **Claude Code plugin** (`easyeda-plugin/`): MCP server, skills, hooks, an agent, slash commands, and evals.
- **EasyEDA Pro extension** (`extension/`, installed as a `.eext`): runs inside EasyEDA and is the only part that touches the design.
- **Link**: a local WebSocket on `127.0.0.1:52741`, protected by a pairing code (HMAC challenge in both directions). The extension serves only the paired session and only a fixed list of methods.
- **Supported**: EasyEDA Pro 3.2 and 4.1 (4.1.93 or later for DRC locations).

## Schematic
| Tool | What it does | Status |
|---|---|---|
| `easyeda_find_part` | Smart part search: tries the exact number, family prefixes and package, ranks exact > same family > similar, JLC basic bonus; says `found` / `only-alternatives` / `not-found` and returns a compact shortlist | 🧪 |
| `easyeda_schematic_search_device` | Find parts by LCSC number (keyword search is broken on 3.x) | ✅ |
| `easyeda_verify_parts` | LCSC lookup: part, footprint, JLC basic/extended class, datasheet; optional real pin probe | ✅ (pin probe ⚠️ on 4.1) |
| `easyeda_schematic_create_component`, `_get_pins`, `_modify_component` | Place a part, read its pins, edit its fields | ✅ |
| `easyeda_schematic_connect` | **Preferred wiring**: batch pin → net with a stub plus a real net label; refuses to land a stub on another pin | ✅ |
| `easyeda_schematic_create_pin_net`, `_create_wire`, `_create_net_flag`, `_add_label` | Lower-level wiring | ✅ |
| `easyeda_list_blocks`, `easyeda_schematic_place_block` | 12 proven circuit blocks (USB-C in, TP4056, protection, AP2112K LDO, MPU-6050, SPL06, brushed motor driver, VBAT sense, ...) | ✅ (verified on 3.2) |
| `easyeda_schematic_modify_placement` | Move parts without breaking nets (re-makes stubs and labels; refuses unsafe cases) | 🧪 hardened in 0.25.3 |
| `easyeda_schematic_modify_sheet_size` | A4 / A3 / A2 / A1 frame | ✅ |
| `easyeda_schematic_delete`, `_delete_all` | Delete by id; clear the open page (needs the exact confirm phrase) | ✅ |
| `easyeda_schematic_wires`, `_components`, `_nets`, `_save` | Read wires, components and nets; save | ✅ |

## Checks (read-only)
| Tool | What it does | Status |
|---|---|---|
| `easyeda_review` | Rule-based review from the netlist and part list: decoupling per rail, I2C pull-ups, USB-C CC, LED resistors, ESP32/STM32 reset and boot, regulator capacitors. Findings carry evidence and a fix; heuristic on names, so leads to verify | 🧪 |
| `easyeda_bringup_plan` | Rails with expected voltages, short checks, power-up order, programming interfaces (SWD/USB/UART), probe table, known issues (for example no way to load firmware) | 🧪 |
| `easyeda_design_check` | Our own connectivity check: single-pin nets, near-duplicate (typo-split) net names, unconnected pins, with `allowOpen` | ✅ |
| `easyeda_erc_run`, `easyeda_drc_run` | EasyEDA ERC/DRC; DRC has locations, actual and required gap on 4.1.93+; a failed check is never reported as clean | ✅ |
| `easyeda_bom_generate` | JLCPCB-format BOM built from the schematic | ✅ |
| `easyeda_pcb_feasibility` | Will the footprints fit and route on this board size? Density, connector edge, holes, antenna, suggested size | ✅ |
| `easyeda_pcb_overlap_check` | Pad-to-pad gaps and body overlaps before routing | ✅ |
| `easyeda_pcb_pin_sides` | Which edge of each IC every pin and net is on | ✅ |
| `easyeda_pcb_nearby` | Copper, pads, vias and pour islands around a point | ✅ |
| `easyeda_pcb_find_free_spots` | Where a mounting hole fits | ✅ |
| `easyeda_pcb_design_rules` | Read the rule configuration | ✅ |
| `easyeda_canvas_image` | Screenshot of the canvas as an image Claude can see | ✅ |

## PCB
| Tool | What it does | Status |
|---|---|---|
| `easyeda_pcb_import_changes` | Schematic → PCB (blocks until the import is done) | ✅ |
| `easyeda_pcb_create_board_outline`, `_create_pour`, `_add_hole` | Outline, copper pour, mounting hole | ✅ |
| `easyeda_pcb_place`, `_move_component`, `_auto_layout` | Placement plan in one call, single moves, EasyEDA auto-place | ✅ |
| `easyeda_pcb_route_checked` | **Checkpoint → autoroute → rebuild pours → DRC**; the verdict comes from the DRC, not from the router | ✅ |
| `easyeda_pcb_auto_route`, `_rebuild_pours` | Raw router; Shift+B | ✅ |
| `easyeda_pcb_set_net_width`, `_restore_design_rules` | Power-net widths as design rules (backed up before the change, undone if refused) | 🧪 0.25.3 |
| `easyeda_pcb_modify_track_width`, `_delete_tracks`, `_add_track`, `_add_via`, `_delete_objects` | Hand fixes | ✅ |
| `easyeda_pcb_export_fab` | Gerber, pick-and-place and BOM to downloads; reports missing files | ✅ (missing-file report 🧪) |

## Undo and safety
- **Checkpoints**: `easyeda_checkpoint` / `easyeda_restore_checkpoint` (schematic page) and `easyeda_pcb_checkpoint` / `easyeda_pcb_restore_checkpoint`. Saved to `~/easyeda-backups`. A restore is refused onto a different page or PCB than the checkpoint came from (0.25.3).
- **Hooks**:
  - Ask before any delete/modify/export/restore and before bulk PCB edits.
  - Schematic delete/modify needs a schematic checkpoint less than 15 minutes old.
  - PCB delete/modify, place, move, auto-layout and auto-route need a PCB checkpoint less than 30 minutes old.
  - Fab export is **denied** unless the last DRC was clean, and any edit clears the recorded DRC.
  - The server also checks identity (0.25.4): a checkpoint only unlocks edits on the page or PCB it was taken of, and a clean DRC only unlocks export of the PCB it was run on.
  - After wiring, Claude is reminded to run the design check.
- **Pairing**: an 80-bit code, a lockout after 5 wrong codes, an origin filter, and session-bound requests. The heartbeat and auto-reconnect survive server restarts.

## Skills (how Claude works)
| Role | Skills |
|---|---|
| Designer | `design-from-spec`, `schematic-design`, `component-selection`, `mcu-pinout`, `pcb-layout` |
| Reviewer | `pcb-review` (entry point), `power-review`, `interface-review`, `datasheet-check`, `layout-review`, `dfm-review`, `requirements-check` |
| Tester and handoff | `bringup-plan`, `order-handoff` |

**Agents** (each runs on the model that fits its job):
| Agent | Model | Job |
|---|---|---|
| `design-reviewer` | opus | independent senior review of schematic + PCB, read-only |
| `part-finder` | sonnet | find and verify parts by number, shortlist per part |
| `bom-auditor` | haiku | mechanical BOM audit table |

**Commands**: `/easyeda-check [focus]` (full review, opus), `/easyeda-bringup [bench equipment]` (test plan, sonnet), `/easyeda-find <parts>` (part shortlist, sonnet).

## Quality
- CI runs the extension type-check, unit tests (parsers, pairing crypto, reconnect logic) and package build. It also runs the server tests (hook, blocks, design check, routing verdict, feasibility) and an end-to-end bridge test against a fake extension. Finally it checks that the bundled server is up to date.
- Evals: 9 cases against a mocked EasyEDA (`easyeda-plugin/evals`), covering skill triggering, honest reporting, never writing during a review, the BOM agent, and a failed route.

- **Version gate** (0.25.4): the server refuses to work with an extension older than 0.25.4 and says to install the matching `.eext`, instead of failing tool by tool.
- **Backup retention**: the newest 30 checkpoints per document are kept.

## Known limits
- Only the first board of a multi-board project is handled. Tool output is not paged.
- The port is fixed at 52741, so a second Claude session can't run the bridge.
- 2-layer assumptions throughout. No high-speed, RF or high-voltage rules yet.
- Circuit blocks were verified on 3.2. Pin probing hangs on 4.1.
