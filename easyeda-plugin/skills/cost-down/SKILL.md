---
name: cost-down
description: Use when the user wants an EasyEDA board to cost less to build at JLCPCB - fewer extended parts, fewer unique values, cheaper equivalents, smaller or simpler board - or asks "make it cheaper", "reduce the BOM cost", "which parts are extended", "why is assembly expensive". For picking one specific part use component-selection.
---

# Cost-down

Load `guard-rails` first. Gather: `easyeda_bom_report` (lines, quantities, parts without an LCSC number; keep the `.bom.json` snapshot), `easyeda_verify_parts` for each line (basic or extended, stock, datasheet), and for alternatives `easyeda_find_part` with `basic_only: true`. The plugin has no live prices yet (it would need a distributor API key): say which savings are certain (fewer extended parts, fewer unique lines) and which need a price check on the order page.

## Where the money is (JLCPCB assembly)
1. **Extended parts**: each unique extended part adds a loading fee per order (check the current fee on JLCPCB). Replace an extended passive, diode or common transistor with a basic one of the same value, package and rating.
2. **Unique lines**: merge near values where the circuit allows (10k and 12k pull-ups -> 10k; 0.1 uF in 0402 and 0603 -> one of them). Never change a value that sets a voltage, current, frequency or filter without recomputing it (`easyeda_calc`).
3. **Assembly sides**: parts on both sides cost more than one side.
4. **Board**: size, layer count, thickness other than 1.6 mm, surface finish, colour, castellated edges and impedance control all add cost; ask whether each is needed.
5. **Through-hole parts**: hand or wave soldering extra; an SMD version is often cheaper to assemble.

## Never cut
Protection (ESD, fuse, reverse polarity), decoupling, pull-ups the interface needs, regulator capacitors from the datasheet, or the parts the battery-safety checks require. Say so when a user asks.

## Doing it
1. Show a table `ref(s) | now | proposed | basic/extended | why it is safe | saving (certain / check price)`; wait for the user's yes per line.
2. Apply agreed swaps with `easyeda_schematic_replace_part` (checkpoint first).
3. `easyeda_bom_report` with `compare_with` set to the first snapshot to show exactly what changed, then `easyeda_review` and `easyeda_design_check` to confirm nothing broke.

**Done when** every extended part and every near-duplicate value has a decision, agreed swaps are applied and shown in the BOM comparison, and the review shows no new findings.
