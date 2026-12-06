---
name: layout-review
description: Use when reviewing the PCB layout quality of an EasyEDA board (not just DRC) - "review my layout", "is my placement good", "check decoupling placement", "check the antenna / thermal / return paths", or after placement and before routing. For a general "review my design/PCB" request use pcb-review, which calls this skill. For EMC, ESD and return-path physics use emc-si-review; for antennas use rf-antenna.
---

# PCB layout review

Read-only. A clean DRC does not mean a good layout: this skill checks what DRC cannot see.

Gather:
- `easyeda_pcb_components`, `easyeda_pcb_pin_sides` (which edge every IC pin is on), `easyeda_pcb_overlap_check`
- `easyeda_schematic_nets` (which capacitor serves which pin)
- `easyeda_drc_run`
- `easyeda_pcb_net_report`: routed length, vias and widths per net and the length and skew of each differential pair (straight segments only; say so)
- `easyeda_pcb_signal_check`: capacitor distance to the pin it serves, capacitors facing the pin with their ground pad, routed length and skew of differential pairs. It judges against the nearest IC pin only: bulk capacitors, capacitors for connectors (an SD card) and a buck output capacitor next to its inductor show as "far" legitimately, so say which ones you accept and why.
- `easyeda_canvas_image` with `fit: true` to see the board

Then check pads that matter with `easyeda_pcb_nearby` at those coordinates.

Check the following, giving numbers (mm) as evidence:

1. **Decoupling**: every 100 nF sits within about 2 mm of the power pin it serves, on that pin's side (`pin_sides`), with a short path to GND (a via next to the pad, or the pour). Bulk capacitors go near the regulator output and the motor drivers.
   USB D+/D-: a full-speed link tolerates several mm of skew, high speed does not (`easyeda_calc` `diff_pair` gives the impedance); say which speed the design uses. To make the router and DRC aware of a pair, `easyeda_pcb_define_groups` with `auto_diff_pairs` (dry run first: show the list, and warn that a pair adds spacing and length rules that can add DRC errors).
2. **Power path**: regulator input and output capacitors are tight to the regulator, and high-current loops (switcher, motor, battery) are small. Track width matches the current (see the pcb-layout and power-review skills). Check the copper area for regulator heat.
3. **Ground**: one continuous GND pour, no big islands, and no slot that cuts under a fast signal. Stitching vias go along the edges and near ICs. Use `easyeda_pcb_rebuild_pours` first if the pours are stale (that one is a write: ask).
4. **Antenna and RF**: the module antenna sits at the board edge or overhanging it, with no copper or parts under or beside it on any layer, per the module datasheet's keep-out.
5. **Sensitive parts**: the IMU and barometer stay away from motors, switchers and heat. The crystal goes next to the MCU with no traces under it. ADC dividers sit near the MCU pin and away from switching nodes.
6. **Connectors and mechanics**: connectors at the edges and facing out, mounting holes clear, nothing tall where an enclosure or module sits, and the USB connector flush with the edge.
7. **Assembly and test**: parts on one side where possible, polarity marks visible, test points on the rails (see the bringup-plan skill), and the programming header reachable.
8. **Silkscreen**: designators readable and not on pads, and a board name/version/date present.

Report `severity | parts/nets | issue | measurement | fix (which part to move where)`. Suggest moves as an `easyeda_pcb_place` plan, but do not run it. Any change needs the user's OK and a checkpoint (`easyeda_pcb_checkpoint`) first.

**Done when** each point above has a result for this board, moves are proposed as an `easyeda_pcb_place` plan but not run, and DRC was not the only evidence.
