---
name: mechanical-fit
description: Use when an EasyEDA board has to fit an enclosure, mount, or mate with other hardware - board outline and size, mounting holes, connector positions at the edge, component heights, buttons and LEDs lining up with openings - or the user asks "will it fit my case", "add mounting holes", "where should the USB connector go". For layout quality in general use layout-review.
---

# Mechanical fit

Load `guard-rails` first. Ask for the mechanical facts before changing anything: enclosure inside size, mounting hole positions and screw size, where each opening is (USB, buttons, LEDs, display), height limit above and below the board, and the board thickness. Gather: `easyeda_pcb_components` (positions, sides), `easyeda_pcb_nearby` around holes and edges, `easyeda_dfm_check`.

## Checks
1. **Outline**: size and corner radius from the enclosure drawing, with clearance to the enclosure walls (typically 0.5 mm or what the drawing says). `easyeda_pcb_create_board_outline` sets it (after the user agrees). Importing a DXF outline is not supported yet: take numbers from the drawing.
2. **Mounting holes**: position and size from the enclosure (M2 -> 2.2 mm, M2.5 -> 2.7 mm, M3 -> 3.2 mm clearance holes). Keep copper, tracks and parts away from the screw head and standoff (at least the head diameter plus 1 mm). Plated holes tied to GND only if the enclosure is meant to be grounded. `easyeda_pcb_add_hole` adds them.
3. **Edge connectors**: each connector's footprint position against the opening, including the overhang or set-back its datasheet drawing shows (USB-C receptacles differ: mid-mount, top-mount). Copper and tracks kept back from the board edge (`easyeda_dfm_check` reports edge clearance).
4. **Heights**: the tallest parts (electrolytic capacitors, inductors, connectors, headers, modules) against the height limit on each side; parts under a lid or display.
5. **User parts**: buttons, LEDs (light pipes), switches and displays at the positions of their openings; rotation and the side they face.
6. **Assembly and use**: nothing tall next to a connector the user grips; strain on connectors that take cables (mounting tabs soldered, holes near them).

Check visually with `easyeda_canvas_image` (`fit: true`) and give the user the positions as numbers. EasyEDA's 3D view or a STEP export opened in a CAD program (for example FreeCAD) is the real fit check: recommend it before ordering.

Report `item | enclosure says | board | pass/fail | fix`.

**Done when** the outline, every hole and every edge or user-facing part has been compared with the enclosure numbers, the height limits are checked, and the user knows a 3D check is still recommended.
