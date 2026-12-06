---
name: dfm-review
description: Use before ordering or exporting fabrication files for an EasyEDA PCB - "is it ready for JLCPCB", "manufacturing check", "DFM", "can I order this board", "does it meet JLC limits", or before easyeda_pcb_export_fab. Make sure to use this skill whenever a board is about to go to a fab.
---

# DFM review (JLCPCB defaults)

Read-only. Start with `easyeda_dfm_check`: the numeric JLCPCB FR4 limits (layers, size, copper weight, thinnest track, via drill and outer diameter, slots). What it cannot measure it reports as "not-checked" (track spacing, annular ring, silkscreen, BGA, SMT): list those as open, never as a pass, and point to the order page's own check. Then gather: `easyeda_drc_run`, `easyeda_pcb_components`, `easyeda_bom_generate` (JLCPCB-format CSV), `easyeda_verify_parts` on every distinct LCSC number (basic/extended class: extended parts add a fee per part type), `easyeda_pcb_overlap_check`, `easyeda_canvas_image` with `fit: true`.
Through-hole parts (connectors, headers: footprints starting `CONN-TH`, `HDR-TH`) are not placed by JLCPCB standard SMT assembly: say so and list them.

1. **DRC**: 0 clearance and 0 unconnected errors. Anything else blocks fab export (the plugin's hook enforces this).
2. **Fab limits** (JLC standard; 4 layers have their own rules table, check it on the order page): track/space >= 0.127 mm (0.15 safer), via drill >= 0.3 mm / pad 0.6 mm,
   copper to board edge **and to slots and non-plated holes (connector locating pegs)** >= 0.3 mm (seen live: an autorouter left 6 such errors on a board whose router file did not carry them), silkscreen text >= 1.0 mm high, line >= 0.15 mm.
3. **Copper** (4+ layers: confirm each inner plane carries the net you intend and has no routed tracks across it): pours rebuilt (`easyeda_pcb_rebuild_pours` is a write: ask first; Shift+B on EasyEDA 3.x; run `easyeda_drc_run` after it, since any edit clears the recorded DRC), no isolated copper islands, thermal reliefs on GND pads,
   power tracks wide enough for their current (pcb-layout skill rule of thumb).
4. **Mechanical**: mounting holes present (`easyeda_pcb_find_free_spots` shows whether any fit) and clear of copper, connectors overhang/flush with the edge as intended,
   antenna keep-out (no copper or parts under/near the antenna on any layer), tall parts not under modules.
5. **Assembly**: every SMT part has an LCSC number in the BOM; polarised parts (LEDs, diodes, electrolytics, ICs) have
   clear polarity marks; parts on one side if possible (cheaper); fiducials not needed for JLC standard assembly.
6. **Testing**: test points or a header for power rails, UART/USB for flashing, a way to measure battery voltage.

Report: blockers (must fix) / warnings / bench checks. For the export itself and checking the exported files, continue with the order-handoff skill. Never call the board "ready for manufacturing"; say "no DFM blockers found".

**Done when** every JLCPCB limit in the list has been checked against this board, blockers are listed first, and nothing is called "ready for manufacturing".
