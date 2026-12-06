---
name: power-review
description: Use when reviewing or planning the power tree of an EasyEDA design - regulators, batteries, chargers, current budget, decoupling, protection - or when the user asks "will my power supply work", "check the power", "current budget". For Li-ion protection, charging limits and cell safety use battery-safety.
---

# Power review

Start with `easyeda_power_tree` (read-only): it finds the rails, the regulators between them and draws the tree. Ask the user for the load on each rail in mA (peaks, not averages) and run it again with `loads`: it then gives each regulator's output and input current, LDO dissipation, a rough junction temperature, and findings for over-rated current, dropout, heat and more than 500 mA from USB. Regulators it lists under `unresolved` and rails without a voltage in the name need a manual look. Then gather the rest with `easyeda_schematic_components` and `easyeda_schematic_nets`, and `easyeda_verify_parts` on every regulator, charger and MOSFET for the datasheet link. Mark any number not taken from a datasheet as "verify" (the tool's junction temperatures are package estimates, the datasheet and copper area decide). Then answer, with numbers:

1. **Power tree**: source -> protection -> regulator -> loads, one line per rail with voltage range (Li-ion 3.0-4.2 V, USB 4.75-5.25 V).
2. **Current budget** per rail: sum of peaks (ESP32 Wi-Fi TX ~350 mA bursts, brushed motors at stall, LEDs) vs the regulator's rating.
3. **Regulators**: dropout at peak load at the lowest input (an LDO from a 3.3 V-sagging cell can't make 3.3 V);
   dissipation P = (Vin - Vout) x I and temperature rise from the package's theta-JA; input/output caps per datasheet.
4. **Battery / charger**: charge current vs cell capacity (<= 1C, set by the program resistor), protection IC + MOSFETs present,
   cell connector polarity, reverse-polarity protection.
5. **Decoupling**: every IC power pin has its cap (typically 100 nF + bulk); bulk cap at motor drivers; flyback diode on every motor/coil.
6. **Protection**: ESD on external connectors (USB D+/D-), fuse/PTC on inputs, TVS where cables are long.
7. **Brown-out**: does a motor surge drop the MCU rail below its reset threshold? Suggest separate filtering if so.

Do the arithmetic with `easyeda_calc` instead of by head: `ldo` (dissipation, junction temperature), `track_width` (copper for a current, outer or inner), `feedback_divider` (output voltage of a regulator from its two resistors and the datasheet reference). For a switching regulator also check the **inductor's saturation and rated current** against the peak current (not in the library data: read the datasheet) and the datasheet's input and output capacitor values.

Report a table: rail | source | max load | margin | issues. Say what must be measured on the bench (rail ripple under motor load, regulator temperature).

**Done when** every rail has a source and a load figure (or is marked "load unknown"), every regulator has a margin against its rating and dropout, and each `easyeda_power_tree` finding is either fixed or explained in the table.
