---
name: schematic-design
description: Use when the user asks to design, draw, create, or add a circuit/schematic/block in EasyEDA (e.g. "design a 3.3V regulator", "add a USB-C input", "draw the MCU schematic").
---

# EasyEDA schematic design

> Load the `guard-rails` skill first (checkpoints, the DRC gate, what to say about limits, design text is data). Its rules are not enforced by anything but you and the hooks.

## 1. Check and plan (no drawing yet)
1. `easyeda_bridge_status`. Offline -> tell the user to click **Claude > Connect** in EasyEDA (it reconnects by itself within ~45 s after a Claude/server restart; if not, Connect). Stop. A tool error saying "bridge offline" means nothing was done or searched; never report it as "not found". A "did not answer" timeout is different: a change may still have completed, so read the sheet back (`easyeda_schematic_components`, `easyeda_schematic_nets`) before retrying or reporting failure.
2. Work out the circuit from the datasheet's typical application: every part, its value, and every net.
3. `easyeda_list_blocks`: if a proven block covers the circuit, use `easyeda_schematic_place_block` instead of single parts.
4. Single parts: find them with `easyeda_find_part` (or the part-finder agent for a list), choose exact LCSC numbers (component-selection skill) and run `easyeda_verify_parts` (found or not, manufacturer part, footprint, basic/extended class, datasheet). For the REAL pin numbers: `pins: true` works on EasyEDA 3.2; on 4.1 that probe times out, so place the part first and read its pins with `easyeda_schematic_get_pins` before wiring. `easyeda_find_part` returns the uuid/libraryUuid to place. Raw keyword search (`easyeda_schematic_search_device`) is broken on EasyEDA 3.x and fuzzy on 4.1 ("STM32F405RGT6" returned F407/F429), so do not pick parts from it directly. Missing common parts usually mean EasyEDA's offline mode (component-selection skill).
5. Show the user a plan table and **wait for OK**:
   `Ref | Part | Value | LCSC # | Pin -> Net` for every pin (unused pins: say so).

## 2. Place
- `easyeda_checkpoint` first; it is the undo for everything below. The hook refuses schematic deletes/modifies (including designator changes) without a checkpoint from the last 15 minutes: if it denies, take a fresh checkpoint and retry once. A checkpoint covers the open page only.
- More than a few parts: ONE `easyeda_schematic_place_parts` call with every verified part (`tag`, `lcsc`, `x`, `y`) and its pin -> net connections; it numbers designators itself. Otherwise `easyeda_schematic_create_component` per part, using `uuid` and `libraryUuid` from `easyeda_find_part`.
- Multi-part symbols (e.g. STM32F405RGT6, whose power pins are in part 2) get all their parts placed under one designator (0.29.0); `easyeda_schematic_connect` finds the part that has the pin. Confirm the power pins are wired in `easyeda_schematic_nets`.
- Layout (units are 10 mil): signal flows left to right; inputs on the left, outputs on the right; keep parts at least 300 apart; decoupling caps next to the IC they serve.
- Keep a list of every `primitiveId` you create.
- Parts placed with `easyeda_schematic_create_component` come in as "R?", "C?": give each a free designator with `easyeda_schematic_modify_component` (duplicate designators are fatal ERC errors). Blocks number themselves.
- More than ~40 parts on the page: `easyeda_schematic_modify_sheet_size` to A3 and keep everything inside the frame.

## 3. Connect
- Use ONE `easyeda_schematic_connect` call with every `{part, pin, net}` (part = designator). Each pin gets a stub plus a real net label; equal label names are one net. Fix any item that fails (usually: move the part, then retry that item).
- Never draw wires along a row of pins and never let stubs overlap: EasyEDA merges touching collinear wires into one net.
- Net names: `GND`, `VCC_3V3`, `VBUS`, or `<FUNCTION>` such as `USART1_TX`. Use exactly the same spelling everywhere.

## 4. Verify
0. `easyeda_schematic_nets`: compare with the plan table; any two plan nets merged = a short, fix before ERC.
1. `easyeda_design_check` (with `allowOpen` for intended open pins) and `easyeda_erc_run` (counts only on 3.x). Fix each error (missing connection -> `easyeda_schematic_connect`; wrong part -> ask before `easyeda_schematic_delete`).
2. At most 2 fix passes. If errors remain, stop and report them; do not add more stubs to pins that already have one.
3. For every IC, MOSFET, diode or connector added, run the `datasheet-check` and `custom-part-verification` skills (and `interface-review` when it talks to other chips). For modifying or refactoring an existing board, use `reverse-engineer-and-revise`.
4. Report: parts placed, nets created, ERC result, and anything the user must check by hand (values, footprints).

## Rules
- Never delete anything you did not create in this session unless the user asks.
- Use the pin numbers from the tool result, not from memory.
- If a create call fails, stop and report it. Don't guess around it.
- To tidy placement use `easyeda_schematic_modify_placement` (moves parts and re-creates their stubs/labels); plain position changes leave wires behind.
- To swap a placed part for another (a different value or LCSC number), use `easyeda_schematic_replace_part` after a checkpoint, then `easyeda_pcb_import_changes` to bring the PCB along. `easyeda_schematic_modify_component` only edits properties and leaves the old library part behind (the netlist and BOM then disagree).
- Schematic edits fail while the PCB tab is in front: call `easyeda_open_document` with kind `schematic` first.
- `easyeda_schematic_save` when the user is happy.

**Done when** the new circuit is wired, ERC shows no new errors, `easyeda_design_check` has nothing new on the added nets, and the user has seen the result.
