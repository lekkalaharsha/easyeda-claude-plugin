---
name: rf-antenna
description: Use when a board has a radio or antenna - Wi-Fi/Bluetooth modules (ESP32 and similar), chip or PCB-trace antennas, u.FL/SMA connectors, LoRa or GNSS - and the user asks about antenna placement, keep-out, the matching network, the 50 ohm feed line or range problems ("bad Wi-Fi range", "where do I put the module", "antenna keep-out"). For EMC and noise in general use emc-si-review.
---

# RF and antenna

Load `guard-rails` first. Gather: `easyeda_pcb_components` (where the module or antenna and every other part sit), `easyeda_pcb_nearby` around the antenna, `easyeda_schematic_nets` for the feed net, and `easyeda_verify_parts` for the module or antenna datasheet link. **The module's or antenna's datasheet layout drawing gives the keep-out and placement; follow it, quote it, and do not replace it with a general rule.**

## Pre-certified modules (most boards)
1. The antenna end of the module sits at the board edge, ideally hanging over it; the datasheet drawing shows the copper-free area. Under that area: no copper on any layer, no tracks, no parts, no ground pour.
2. Nothing tall or metal next to the antenna: batteries, displays, shields, screws, USB connectors, metal enclosures. A hand or a case changes the tuning; say so.
3. Ground: solid ground plane under the rest of the module with many vias to its GND pads, as the drawing shows.
4. Certification: a module's certificate holds only when its antenna is used as its guide says. A change of antenna or layout outside the guide may need new testing.

## Chip antennas, PCB-trace antennas and connectors
1. **Feed line** 50 ohm: width from `easyeda_calc` (`microstrip`) for the real stack-up, as short and straight as possible, ground on the layer below without splits, ground stitching vias along both sides (spacing of a few mm; at 2.4 GHz a twentieth of the wavelength in FR-4 is about 3 mm).
2. **Matching network**: a pi network (series pad between two shunt pads) right at the antenna feed, as the antenna datasheet shows. Fit 0 ohm in series and leave the shunts empty at first; the values come from a network-analyser measurement on the built board, never from a guess.
3. **Ground clearance** exactly as the antenna datasheet drawing (chip antennas need a defined ground-free area and a defined ground length).
4. **Connectors** (u.FL, SMA): the connector's footprint ground pads stitched to the plane, 50 ohm line to the radio.

## Checking
- The plugin has no keep-out tool yet: draw the keep-out region in EasyEDA by hand from the datasheet drawing, then check with `easyeda_pcb_nearby` at the antenna that no pad, track or pour is inside it, and with `easyeda_canvas_image` (`fit: true`).
- Report `item | datasheet requirement | board | pass/fail | fix`.

**Done when** the module or antenna datasheet drawing has been compared with the board point by point (keep-out, edge position, ground, feed line, matching pads), every difference is listed with a fix, and the user knows the matching values need a measurement.
