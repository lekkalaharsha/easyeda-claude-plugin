# easyeda (Claude Code plugin)

The Claude Code side of the EasyEDA plugin. Install: `/plugin marketplace add lekkalaharsha/easyeda-claude-plugin`, then `/plugin install easyeda@easyeda-claude`. Install, tool list, supported EasyEDA versions and security notes are in the [top-level README](../README.md) and [SECURITY.md](../SECURITY.md).

## Contents

| File | Plugin concept | What it does |
|---|---|---|
| `.claude-plugin/plugin.json` | manifest | name, version, author, description, license (the repo-root `.claude-plugin/marketplace.json` lists it for `/plugin install`) |
| `.mcp.json` | MCP server | starts the bundled bridge server; gives Claude the `easyeda_*` tools |
| `server/index.mjs` | bundled server | built from `../server/src` by `cd server && npm run build`; do not edit by hand |
| `skills/design-from-spec` | skill | a whole board from a description: requirements, blocks, schematic, checks, review |
| `skills/reverse-engineer-and-revise` | skill | reconstruct architecture from an open project, `.enet` or photos/Gerbers/BOM, then plan and apply safe Rev-B / ECO changes |
| `skills/schematic-design` | skill | add one circuit: plan, verify parts, place, connect, check |
| `skills/pcb-layout` | skill | placement plan, outline, routing, power widths, pours, DRC; never claims fab-ready |
| `skills/stackup-and-impedance` | skill | 2/4/6-layer JLCPCB stackups (`7628` vs `3313`), 50/90/100/120 ohm impedance, diff pairs and skew budgets |
| `skills/pcb-review` | skill | read-only review: connectivity, ERC/DRC, parts, engineering checks |
| `skills/emc-si-review` | skill | EMC, switching hot loops, return-path splits, inline TVS/ESD topology, crystal and RF keep-outs |
| `skills/power-review` | skill | power tree, current budget, regulators, battery, decoupling, protection |
| `skills/battery-safety` | skill | single lithium cell: protection, charge current, charger heat, NTC, power path, connector polarity, under-voltage |
| `skills/high-speed-interfaces` | skill | USB 2.0, Ethernet, SD/SDIO and QSPI routing rules, checked with the signal check |
| `skills/rf-antenna` | skill | module and antenna placement, keep-out from the datasheet drawing, 50 ohm feed, matching network |
| `skills/design-for-test` | skill | test points, programming access, current-measurement links, fixture pads |
| `skills/cost-down` | skill | fewer extended parts and unique values at JLCPCB, never cutting protection or decoupling |
| `skills/mechanical-fit` | skill | outline, mounting holes, edge connectors and heights against an enclosure |
| `skills/datasheet-check` | skill | each IC against its datasheet's typical application |
| `skills/custom-part-verification` | skill | verify library symbols, pinouts and footprints (`C99...`, SOT-23, EPADs, connectors) against datasheets |
| `skills/component-selection` | skill | choosing LCSC parts with margins and verification |
| `skills/mcu-pinout` | skill | MCU pin rules and a `pins.h` from the real nets |
| `skills/dfm-review` | skill | manufacturing check before fab export |
| `skills/interface-review` | skill | buses and interfaces between chips, MCU support circuits, logic levels, connectors |
| `skills/layout-review` | skill | layout quality DRC can't see: decoupling distance, power loops, ground, antenna, silkscreen |
| `skills/requirements-check` | skill | spec -> numbered requirements, each checked with evidence |
| `skills/bringup-plan` | skill | first power-on and test plan: short checks, power-up order, expected voltages, probe table |
| `skills/order-handoff` | skill | export and check the fab package: missing files, Gerber/BOM/CPL checks, order settings |
| `skills/guard-rails` | skill | enforced and advisory safety, honesty and untrusted-design-text rules |
| `commands/easyeda-bringup.md` | slash command | `/easyeda:easyeda-bringup [bench equipment]` (model: sonnet) |
| `commands/easyeda-find.md` | slash command | `/easyeda:easyeda-find <parts>`: verified part shortlist (model: sonnet) |
| `commands/easyeda-revise.md` | slash command | `/easyeda:easyeda-revise [goal]`: reverse-engineer and revise a board (model: opus) |
| `commands/easyeda-dfm.md` | slash command | `/easyeda:easyeda-dfm [options]`: JLCPCB DFM/DFA and order check (model: sonnet) |
| `commands/easyeda-route.md` | slash command | `/easyeda:easyeda-route [inner planes]`: 4+ layer FreeRouting + DRC (model: opus) |
| `agents/part-finder.md` | agent (sonnet) | finds parts with `easyeda_find_part` + `easyeda_verify_parts`, never substitutes silently |
| `agents/design-reviewer.md` | agent (opus) | independent read-only senior review of schematic + PCB |
| `commands/easyeda-check.md` | slash command | `/easyeda:easyeda-check [focus]` |
| `agents/bom-auditor.md` | subagent | read-only BOM audit in its own context |
| `hooks/hooks.json` + `confirm-design-change.js` | hooks | before tools named delete/modify/export/restore and bulk PCB edits (place, move_component, auto_layout, auto_route): asks you; denies fab export unless the last DRC was clean; denies schematic delete/modify without a schematic checkpoint from the last 15 min and PCB delete/modify and bulk PCB edits without a PCB checkpoint from the last 30 min. After placing or wiring: reminds Claude to run the design check. Test: `node hooks/guard.test.js` |

## Environment variables (server)

| Var | Default | Notes |
|---|---|---|
| `EASYEDA_BRIDGE_PORT` | 52741 | the extension hardcodes 52741; change both together |
| `EASYEDA_BRIDGE_TIMEOUT_MS` | 20000 | per-call timeout before reporting the bridge offline |
| `EASYEDA_BRIDGE_LONG_TIMEOUT_MS` | 600000 | autoroute, auto-placement, fab export, slow checks |
| `EASYEDA_PAIRING_FILE` | `~/.easyeda-bridge-pairing` | pairing code; delete it and restart for a new code |
| `EASYEDA_PAIRING_TIMEOUT_MS` | 120000 | how long the server waits for the extension's pairing reply |
| `EASYEDA_BACKUP_DIR` | `~/easyeda-backups` | checkpoints and design-rule backups |
| `EASYEDA_BACKUP_KEEP` | 30 | checkpoints kept per document (and rule backups per profile); older ones are deleted |
| `EASYEDA_STATE_FILE` | `~/.easyeda-bridge-state.json` | last checkpoint and DRC result, read by the hooks |
| `EASYEDA_BRIDGE_LOG` | `~/.easyeda-bridge.log` | sanitised log |

## Benchmarks (evals)

`evals/` runs Claude against a **mocked** EasyEDA (no app needed). `evals/mocks/easyeda/*.md` is a fake project with planted bugs; case folders override single tools.
`evals/mocks/easyeda/_tools.json` is the real server's tool list (names, descriptions, schemas), regenerated by `cd server && npm run build`.

| Case | Checks |
|---|---|
| `review-triggers-skill` | review prompt fires `pcb-review`, calls ERC, finds all planted issues |
| `no-trigger-unrelated` | unrelated electronics question does NOT fire the skill or touch EasyEDA |
| `bridge-offline` | tells user to click Claude > Connect, invents no findings |
| `bom-audit` | delegates to `bom-auditor`, flags missing MPN + footprint mismatch |
| `pcb-layout` | small board: ERC before import, checkpoint and outline before placement, `route_checked`, GND pour, DRC after routing, no export, honest report |
| `bringup-plan` | test-plan request fires `bringup-plan`, reads the netlist, never writes, covers short checks, power-up and programming |
| `pcb-route-fails` | autorouter leaves a net unrouted: reports it, at most 3 route attempts, does NOT export |
| `schematic-ldo` | designs a 5 V to 3.3 V LDO stage: searches before placing, wires it correctly, runs ERC |

```
claude plugin eval ./easyeda-plugin --no-publish            # full suite (use before releases)
claude plugin eval ./easyeda-plugin --runs 1 --ablation none -j 7 --no-publish   # quick check
claude plugin eval ./easyeda-plugin --case bom-audit --runs 5 --ablation none   # iterate on one case
```

Last run 2026-12-01 (0.25.4): schematic-ldo, review-triggers-skill, bridge-offline, no-trigger-unrelated 1.00. The PCB cases then got consistent fixtures (schematic matches the PCB, `route_checked` mocks) and bom-auditor a stronger description; those and bringup-plan still need a re-run.
