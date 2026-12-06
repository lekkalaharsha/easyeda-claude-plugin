---
name: custom-part-verification
description: Use when auditing placed or candidate EasyEDA library parts against datasheets - especially C99... community symbols, parts with suffixes (-3.3 vs -ADJ, QFN vs TSSOP), MOSFETs, diodes, USB/JST connectors, QFNs with exposed pads, or parts missing from the EasyEDA library. Not for checking the circuit around a part against its application notes (use datasheet-check).
---

# Custom and library part verification (symbol, pinout and footprint)

Read-only unless placing a red note (`easyeda_schematic_add_note`) or swapping a bad part (`easyeda_schematic_replace_part` after checkpoint). A wrong symbol-to-footprint pin number is the costliest PCB bug because ERC and DRC both report **0 errors** while the board is wired wrong.

## 1. Triage every non-trivial part on the schematic
Gather `easyeda_schematic_components` and run `easyeda_verify_parts` (batches of up to 12 LCSC numbers). Put every part in one bucket:
- **High risk (MUST verify pin-by-pin)**: every MCU, regulator, charger, transceiver, sensor, MOSFET, diode/TVS, multi-pin connector, crystal/oscillator, any `C99...` unofficial LCSC number, any part with `warning` from `easyeda_find_part`, and any part with missing `supplierId` or `footprint`.
- **Low risk (spot-check value, voltage rating & package)**: standard 2-pin non-polarised passives (`0402`/`0603`/`0805` resistors, MLCCs, ferrites) with verified JLC Basic LCSC numbers.

## 2. Symbol-to-datasheet pinout check (`easyeda_check_pinout`)
For each high-risk part:
1. Obtain the **exact full MPN including package and voltage suffix** (e.g. `AMS1117-3.3` vs `AMS1117-ADJ`, `STM32G431CBU6` UFQFPN-48 vs `STM32G431CBT6` LQFP-48—never use a pin table from a different package!).
2. Read the pin table from the datasheet PDF (`datasheet` URL from `easyeda_verify_parts`, or user-supplied PDF). If you cannot read the datasheet, mark the part **UNVERIFIED — user must check pinout**; never invent a pin table from memory.
3. Call `easyeda_check_pinout` with `designator` and the full `table` (`[{pin, name}, ...]`, including exposed pad `EP`/`PAD` such as pin `9` on ESOP-8 or `25` on QFN-24).
4. Inspect every `mismatched`, `missingInSymbol` (e.g. missing power sub-part or hidden EPAD!) and `notInTable` pin.

## 3. Classic footprint & pin-mapping traps to verify explicitly
1. **3-pin SOT-23 / SOT-89 / TO-252 parts (MOSFETs, BJTs, LDOs, voltage references)**:
   - Standard SOT-23 MOSFET is usually `1=G, 2=S, 3=D`, **not** `1=G, 2=D, 3=S`; BJT is `1=B, 2=E, 3=C`, **not** `E-B-C`.
   - LDO pin orders vary wildly across families (`MCP1700` SOT-23: `1=GND, 2=VOUT, 3=VIN` vs `XC6206`: `1=VSS, 2=VOUT, 3=VIN` vs `AMS1117` SOT-223: `1=GND/ADJ, 2=VOUT(tab), 3=VIN`). Confirm both symbol pin numbers **and** PCB pad positions (`easyeda_pcb_pin_sides` / `easyeda_pcb_nearby`).
2. **Diodes, LEDs, Schottky, Zener & polarised capacitors**:
   - Confirm which pad number (`1` or `2`, `A` or `K`, `+` or `-`) carries the silkscreen cathode bar / bevelled corner—tantalum capacitors mark the **positive (`+`)** end with a bar, whereas diodes/LEDs mark the **cathode (`-`)**!
3. **Exposed thermal / centre pads (`EP` / `TAB`)**:
   - Check what net the datasheet requires on the exposed pad: usually `GND`/`VSS`, **but** some DCDC converters/LED drivers tie the tab to `VIN`, `VOUT` or `SW`, and some isolated/analog ICs require `V-` or floating!
4. **Connectors (USB-C, microSD, FPC/FFC, JST-PH/SH, RJ45)**:
   - Top-contact vs bottom-contact FPC connectors mirror pin `1..N`!
   - Check mounting/locating pegs and slots (`pcb_dfm_holes`, `easyeda_pcb_overlap_check`) and board-edge overhang direction (`easyeda_pcb_components` rotation).

## 4. Handling missing or broken library parts
- **Discontinued (`停产`) or `C99...` clone**: find an active JLC Basic/Extended orderable part with `part-finder` (`easyeda_find_part` + `easyeda_verify_parts`), confirm pin compatibility, and swap via `easyeda_schematic_replace_part` (after `easyeda_checkpoint`).
- **Online-only / not in EasyEDA library**: never substitute a different chip silently. Either ask the user to switch EasyEDA Pro from offline to online library mode, guide them to EasyEDA's **AI Library Builder** extension (`Advanced > Extensions`), or place a red placeholder note at the schematic location (`easyeda_schematic_add_note`) naming the exact MPN, LCSC `#`, URL and pin hookup.

Report: `Ref | MPN | LCSC # | Package | Pinout Check (pass / mismatch / unverified) | Trap Checks | Action`.

**Done when** every audited part has a pinout result (pass, mismatch or unverified with the reason) and every mismatch has an action the user agreed to.
