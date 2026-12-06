# EasyEDA plugin for Claude Code

Gives Claude tools to work in **EasyEDA Pro**: place proven circuit blocks, wire and check a schematic, import it to a PCB, route it (EasyEDA's router, or FreeRouting for 4+ layers) and judge the result by DRC, with guard rails (checkpoints, a clean-DRC gate before fabrication export, approval prompts). **It is not a one-prompt board generator:** a person checks every board; a small board built by prompt in a fresh project has not yet reached a clean DRC (see [docs/test-results](docs/test-results/)). Claude works on the project you have open, through a paired local connection.

> **Status: 0.x beta.** Used live on one real board (an STM32H743 4-layer board: routed with FreeRouting, DRC clean) and on small test boards. Live tests ran on Windows with EasyEDA Pro 4.1.126; the code tests also pass on Linux and macOS in CI, but nothing live has run there. Expect rough edges. See [Verified on](#verified-on) and [Security](#security).
>
> **Upgrading from 0.20 or older:** install the matching extension. The server and extension now pair with a code, and an older extension can no longer connect.

## What it can do

- **Schematic**: search parts by LCSC number, place parts and ready-made blocks (USB-C input, Li-ion charger, 3.3 V LDO, ESP32-S3, IMU, barometer, motor driver and more), connect pins to nets, move parts without leaving wires behind, resize the sheet, run ERC and a connectivity check, take undo checkpoints.
- **PCB**: import from the schematic, board outline, batch part placement, autoroute, copper pours (rebuilt from Claude), DRC with exact error locations (EasyEDA 4.1+), power track widths as design rules, hand fixes (track, via, hole, delete), overlap check before routing, a route-then-verify wrapper, free-spot search, undo checkpoints, fab export (Gerber, pick-and-place, BOM).
- **Review**: power budget, datasheet check, component selection, DFM review, MCU pin map, BOM audit.
- **Guard rails** (full list with how each is enforced: `docs/guardrails.md`): Claude asks before anything that deletes, modifies, restores or exports, and before bulk PCB edits (place, move, auto-layout, auto-route); any edit clears the recorded DRC; fab export is refused unless the last DRC was clean; schematic edits need a recent checkpoint.

## How it fits together

```
Claude Code --stdio--> server/index.mjs (MCP server) <--ws://127.0.0.1:52741-- "Claude Bridge" extension in EasyEDA Pro
```

The extension connects *to* the server (EasyEDA extensions can only be WebSocket clients) and answers a fixed allowlist of methods only; it never runs arbitrary code.

| Folder | What |
|---|---|
| `easyeda-plugin/` | the Claude Code plugin: skills, hooks, agent, slash command, bundled MCP server |
| `server/` | MCP server source (Node), tests |
| `extension/` | the EasyEDA Pro extension source (TypeScript), built on EasyEDA's SDK template |

## Install

Requirements: EasyEDA Pro **desktop client** (4.1.105 recommended), Node.js 20+ to run the server, Node 22.6+ to build the extension.

1. Build the extension: `cd extension && npm install && npm run build` (output: `extension/build/dist/claude-bridge_v<version>.eext`).
2. In EasyEDA Pro: **Advanced > Extension Manager > Import**, pick the `.eext`. In the Extension Manager, enable **Allow External Interaction** for Claude Bridge.
3. Install the plugin. From GitHub: `/plugin marketplace add lekkalaharsha/easyeda-claude-plugin`, then `/plugin install easyeda@easyeda-claude`. From a local clone: `claude --plugin-dir ./easyeda-plugin`.
4. Ask Claude "check the bridge status". While EasyEDA is not connected it shows your **pairing code** (`XXXX-XXXX-XXXX-XXXX`).
5. In EasyEDA open a project and click **Claude > Connect**. The first time, EasyEDA asks for the pairing code: enter the one Claude showed. After that it reconnects by itself.
6. Run `/easyeda:easyeda-check` for a first review, and `/easyeda:easyeda-bringup` for a first-power-on test plan.

Full feature list: [docs/FEATURES.md](docs/FEATURES.md). Comparison with other AI PCB tools: [docs/landscape.md](docs/landscape.md).

Only one Claude Code session can own the bridge port at a time.

## Typical flow

1. *"Design a 1S battery-powered motor-driver board with an ESP32-S3."* The `design-from-spec` skill picks blocks, shows the plan, waits for your OK, then builds and checks the schematic.
2. *"Make the PCB, 45 x 45 mm."* The `pcb-layout` skill plans placement, routes, rebuilds the fill and verifies with DRC.
3. *"Is it ready to order?"* The `dfm-review` skill checks the result; export only works with a clean DRC.

## Tools

Read-only: `easyeda_verify_fab_package` (checks the exported Gerber, BOM and placement files; needs no EasyEDA), `easyeda_bridge_status`, `easyeda_project_info`, `easyeda_schematic_components`, `easyeda_schematic_nets`, `easyeda_schematic_wires`, `easyeda_schematic_get_pins`, `easyeda_schematic_search_device`, `easyeda_verify_parts`, `easyeda_list_blocks`, `easyeda_design_check`, `easyeda_erc_run`, `easyeda_drc_run`, `easyeda_bom_generate`, `easyeda_canvas_image`, `easyeda_pcb_components`, `easyeda_pcb_nearby`, `easyeda_pcb_find_free_spots`, `easyeda_pcb_overlap_check`, `easyeda_pcb_feasibility`, `easyeda_pcb_pin_sides`, `easyeda_pcb_design_rules`.

Schematic edits: `easyeda_schematic_create_component`, `easyeda_schematic_place_block`, `easyeda_schematic_connect`, `easyeda_schematic_add_label`, `easyeda_schematic_create_pin_net`, `easyeda_schematic_create_wire`, `easyeda_schematic_create_net_flag`, `easyeda_schematic_modify_component`, `easyeda_schematic_modify_placement`, `easyeda_schematic_modify_sheet_size`, `easyeda_schematic_delete`, `easyeda_schematic_delete_all`, `easyeda_schematic_save`, `easyeda_checkpoint`, `easyeda_restore_checkpoint`.

PCB edits: `easyeda_pcb_import_changes`, `easyeda_pcb_create_board_outline`, `easyeda_pcb_place`, `easyeda_pcb_move_component`, `easyeda_pcb_auto_layout`, `easyeda_pcb_auto_route`, `easyeda_pcb_route_checked`, `easyeda_pcb_create_pour`, `easyeda_pcb_rebuild_pours`, `easyeda_pcb_set_net_width`, `easyeda_pcb_restore_design_rules`, `easyeda_pcb_add_track`, `easyeda_pcb_add_via`, `easyeda_pcb_add_hole`, `easyeda_pcb_delete_tracks`, `easyeda_pcb_delete_objects`, `easyeda_pcb_modify_track_width`, `easyeda_pcb_checkpoint`, `easyeda_pcb_restore_checkpoint`, `easyeda_pcb_export_fab`.

Checkpoints and rule backups are written to `~/easyeda-backups`.

## Verified on

| EasyEDA Pro | Status |
|---|---|
| **4.1.105** | PCB side verified live: DRC with locations, copper rebuild, tracks/vias, design rules and net widths, PCB checkpoint and restore, overlap check, fab export, LCSC lookup, BOM. `easyeda_pcb_route_checked`, `easyeda_pcb_find_free_spots`, `easyeda_pcb_feasibility`, `easyeda_pcb_pin_sides`, pairing (0.21+) and the schematic editing tools have not been run live yet. Placing a probe part to read pins hangs on 4.1 (that option is off by default). |
| **3.2.209** | Schematic side verified live through plugin 0.11 (placement, connect, nets, ERC counts, checkpoints). The newer PCB tools that need 4.1 APIs (DRC details, rebuild-all) are not available. |

The EasyEDA API differs between versions; the extension falls back where it can and reports plainly where it cannot.

## Security

- **Pairing:** server and extension prove a shared pairing code to each other (HMAC challenge-response) before any request is served; the code never crosses the socket. Covered by tests; first live run pending in 0.21.0.
- The server listens on `127.0.0.1` only, rejects ordinary web pages by Origin (EasyEDA's own https origins are accepted so the desktop client can connect), ignores replies from any connection that is not the admitted extension, and writes a sanitised log to `~/.easyeda-bridge.log`.
- **Command-line route (off by default):** `EASYEDA_TRANSPORT=auto` or `cli` lets the server drive the open editor through EasyEDA's own `easyeda-pro invoke` when the extension is not connected. That route does not ask for the pairing code and ignores **Claude > Disconnect**; turn it on only on a machine you trust.
- Auto-connect on EasyEDA start happens only after you have clicked **Connect** once.
- Pairing does not protect against malware running as your own user. See [SECURITY.md](SECURITY.md).

## Development

```
cd server && npm install && npm test      # unit tests + end-to-end bridge test against a mock extension
cd extension && npm install && npm run build
```

Evals against a mocked EasyEDA are in `easyeda-plugin/evals/` (see `easyeda-plugin/README.md`). `TASK.md` tracks what is built and what is next.

## License

Apache-2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE). Not affiliated with EasyEDA, JLCPCB or LCSC.

## Advanced routing with FreeRouting (optional)

For 4 or more layers or dense boards, `easyeda_pcb_freeroute` routes with [FreeRouting](https://github.com/freerouting/freerouting), a separate free program that is not bundled. Install Java 25 (FreeRouting 2.6.0 asks for it), download the FreeRouting `.jar` (for example into `~/tools/freerouting`), set the environment variable `FREEROUTING_JAR` to its full path (and `FREEROUTING_JAVA` if `java` is not on PATH), then restart Claude Code. The board is checkpointed first and the result is judged by DRC.
