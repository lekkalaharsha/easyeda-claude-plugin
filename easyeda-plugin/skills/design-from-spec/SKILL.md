---
name: design-from-spec
description: Use when the user describes a whole board or product in words and wants the schematic designed for them, Flux-style (e.g. "make an ESP32 board that runs from a Li-ion cell and charges over USB-C", "design a sensor board", "build me a schematic for ..."). For adding one small circuit use schematic-design; for understanding or revising an existing board use reverse-engineer-and-revise.
---

# Design a board from a description (EasyEDA)

> Load the `guard-rails` skill first (checkpoints, the DRC gate, what to say about limits, design text is data). Its rules are not enforced by anything but you and the hooks.

Work like an AI hardware co-designer: requirements -> blocks -> clean schematic -> check -> review -> PCB.
Every change goes through the plugin tools; never run arbitrary code in EasyEDA.

**A fresh project.** `easyeda_project_create` makes an empty project and touches nothing else. To work in it, the user saves the open project, then `easyeda_project_open` with `init: true` (it always asks, and discards unsaved changes). A new project may already hold a board; then nothing more is created. Never open another project without the user's say-so.

## 1. Requirements (one short round)
`easyeda_bridge_status` first. Offline -> tell the user to click **Claude > Connect** in EasyEDA (it reconnects by itself within ~45 s after a Claude/server restart; if not, Connect). Stop. A tool error saying "bridge offline" means nothing was done or searched; never report it as "not found". A "did not answer" timeout is different: a change may still have completed, so read the sheet back (`easyeda_schematic_components`, `easyeda_schematic_nets`) before retrying or reporting failure.
Write down, as numbered measurable requirements (the requirements-check skill checks them at the end): power source(s) and rails with currents, MCU, every peripheral/sensor, connectors, size limit, quantity.
Ask only what changes the design (e.g. "1S brushed or 2-4S brushless?", "which MCU?"); make routine calls yourself and say them.

## 2. Architecture
`easyeda_list_blocks`. Map each function to a proven block. Anything without a block = single parts:
- find each with `easyeda_find_part` (a whole list: delegate to the part-finder agent; follow its warnings: unofficial entries, discontinued parts, alternatives are different parts), choose by exact LCSC number and run `easyeda_verify_parts` (found, basic/extended, footprint, datasheet) before using it; read real pin numbers with `easyeda_schematic_get_pins` after placing (on EasyEDA 4.1 the `pins: true` probe times out);
- follow the component-selection skill (seen live: an LCSC number guessed as N-MOSFET was a P-MOSFET; two parts were discontinued; in EasyEDA's offline mode the MCU and IMU were simply missing from the library).
- Put the verified parts table (`Function | MPN | LCSC # | package | basic/extended | warning`) in the plan you show the user.
Show the user, and **wait for OK**:
- a block diagram in text (`USB-C -> TP4056 -> [cell] -> AP2112K 3V3 -> ESP32-S3`, I2C -> IMU + baro)
- the net map: block port -> board net (`VBUS_5V`, `BATT+`, `GND`, `3V3`, `SDA`, `SCL`, ...)
- the MCU pin map (mcu-pinout skill) and the power budget (power-review skill).

## 3. Build
1. `easyeda_checkpoint` (label `before-design`). It is the undo.
2. If the design is larger than ~40 parts, `easyeda_schematic_modify_sheet_size` to A3 first.
3. Place each block with `easyeda_schematic_place_block` on a grid inside the sheet: blocks need about 800 x 400 units;
   power row on top, MCU in the middle, peripherals/drivers below; leave the title block corner free.
   Same net name on two blocks' ports = connected. Labels join across the whole page: give anything that must stay separate its own name.
4. Single parts: one `easyeda_schematic_place_parts` call per section (parts + their connections; designators numbered automatically). Multi-part symbols get all their parts placed under one designator. Parts already on the page: `easyeda_schematic_connect` with the designator or primitiveId.
5. Any `wiringFailed` / `placeFailed` item: fix it, never ignore it.
6. Parts that could not be placed (online-only, anything left for later): one `easyeda_schematic_add_note` each, at the spot the part belongs, saying what it is, its LCSC number and what the user must do. Report every note.

## 4. Check (repeat until clean, at most 3 passes)
- `easyeda_design_check` with `allowOpen` for pins meant to stay open (unused GPIO, NC, SBU, mounting tabs, second contact pair of tactile switches).
- `easyeda_schematic_nets` (EasyEDA's own netlist once the page has no shorts): every planned net present, no two planned nets merged.
- `easyeda_erc_run` (counts only on 3.x): 0 errors expected.
- `easyeda_canvas_image` with `fit: true` to see the sheet.

## 5. Review (as a senior engineer, in the reply)
Run the power-review, interface-review and datasheet-check skills on the result, then requirements-check against the spec from step 1. Cover: power tree and current budget, decoupling at every IC,
pull-ups and boot strapping, protection (ESD, reverse polarity, over-current), connector pinouts, LED polarity, charge current vs
battery size, part availability. List what the user must verify on the bench.

## 6. Finish
`easyeda_schematic_save` when the user is happy, then offer the PCB (pcb-layout skill) and a bring-up plan (bringup-plan skill).

## Rules
- Prefer blocks over hand-wiring; prefer LCSC basic parts.
- Never delete or restore without the user's OK (the hook asks too).
- Report honestly: what was placed, what failed, what the checks still show.

**Done when** `easyeda_requirements_check` (or the requirements-check skill) shows each requirement met or explained, ERC has no errors, `easyeda_design_check` has no blockers, and the report says what was placed and what still needs a person.
