---
name: battery-safety
description: Use when an EasyEDA design has a lithium cell (Li-ion, LiPo, LiFePO4) - charger, protection, power path, battery connector, fuel gauge - or the user asks "is my battery circuit safe", "check the charger", "what protection does the cell need", "TP4056 / DW01 circuit". For the rest of the power tree (regulators, current budget) use power-review.
---

# Battery safety (single cell)

Load `guard-rails` first. Read the facts: `easyeda_schematic_nets`, `easyeda_schematic_components`, `easyeda_power_tree` (where the cell sits in the tree), and `easyeda_verify_parts` on the charger, protection IC and MOSFETs for datasheet links. Ask the user for the cell's datasheet (capacity, maximum charge current, charge voltage, discharge current, whether it has its own protection board). Numbers below are typical for one Li-ion/LiPo cell; the cell's and the IC's datasheets win, and LiFePO4 uses different voltages (3.6 V charge).

## Checks
1. **Protection**: over-charge, over-discharge, over-current and short-circuit protection, either on the cell (protected cell or pack with a board: ask) or on this board (for example DW01A with a dual MOSFET such as FS8205A, wired exactly as its datasheet; the MOSFETs sit in the negative lead). A bare cell with no protection anywhere is a blocker.
2. **Charge current**: no more than the cell allows (often 0.5C-1C: a 500 mAh cell -> 250-500 mA). Read the charger's current-set resistor and compute the current from its datasheet formula (for TP4056, I = 1200 / R_PROG in mA with R in kohm, 1.2 kohm -> 1 A). A 1 A setting on a small cell is a blocker.
3. **Charger heat**: linear chargers dissipate (V_in - V_cell) x I: 5 V to a 3.0 V cell at 1 A is 2 W in an SOP-8. Compute with `easyeda_calc` `ldo`; the charger then throttles, so say what current it really reaches and give it copper.
4. **Temperature**: the charger's NTC input wired to a thermistor touching the cell (charging is usually allowed only between about 0 and 45 C) or deliberately disabled as its datasheet shows, with the reason written down.
5. **Power path**: a load connected straight to the cell while charging can stop the charger from ending the charge. Look for a power-path circuit (P-MOSFET plus Schottky from VBUS, or a charger with power path). If there is none, say what that means for this load.
6. **Connector polarity**: JST-PH cells are sold with both polarities. Mark + and - on the silkscreen and tell the user to check the cell's leads against the board before plugging in. Reverse-polarity protection if the cell is user-replaceable.
7. **Fuse or PTC** in the battery lead when the cell can deliver far more than the board needs.
8. **Under-voltage**: the system stops drawing current before the protection cut-off (firmware cut-off from a battery-voltage measurement, or a regulator with an enable threshold). A battery-voltage divider uses high values (hundreds of kohm, a capacitor at the ADC pin) or a switch, so it does not drain the cell in storage: compute the standing current.
9. **Layout**: wide tracks for the battery current (`easyeda_calc` `track_width`), the protection MOSFETs and sense resistor close to the cell connector.

Report `severity | item | found | cell/IC datasheet says | fix`, then bench checks: charge current and termination voltage measured, protection trip tested with a bench supply in place of a cell, thermistor response.

**Done when** each of the nine checks has a result for this board with the datasheet value it was compared against, and every blocker has a fix the user accepted.
