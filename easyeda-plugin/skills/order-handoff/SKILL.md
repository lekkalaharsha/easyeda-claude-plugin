---
name: order-handoff
description: Use when the user asks to generate/export the fab files or fill in the order for an EasyEDA board, or has just exported them - "export the Gerbers", "generate fab files", "I exported the Gerbers, anything else?", "what do I set on the JLCPCB order page". For "is it ready / can I order" questions use dfm-review first; this skill runs after it.
---

# Order handoff (export and check the fab package)

The dfm-review skill checks the design. This skill checks the **package that leaves the building**. Its writes are the pour rebuild (ask first) and the export (the hook gates it).

1. **Fresh gate**: any design edit clears the recorded DRC, so run `easyeda_pcb_rebuild_pours` (ask first), then `easyeda_drc_run`. Anything above 0 errors blocks the order. Run the dfm-review skill (it starts with `easyeda_dfm_check`) if it has not run since the last edit.
2. **Export** only when the user asked: use `easyeda_pcb_export_fab`. Read the result:
   - `missing` lists any file EasyEDA did not produce (Gerber, pick-and-place, BOM). A missing file blocks the order until the user exports it by hand.
   - The files land in the user's downloads folder: say where.
3. **Run `easyeda_verify_fab_package`** on the downloads folder (or the Gerber zip). It fails on a missing or empty layer, an open board outline, BOM and placement files that disagree, a part placed twice or without an LCSC number, and writes an HTML report with a plot of every part's rotation. It cannot see pin 1: that stays a human check in JLCPCB's 3D preview. Fix every `fail` before the order. Then check the rest with the user:
   - **Gerbers**: open in a Gerber viewer (JLCPCB's own viewer on the order page works). Check that the layer count matches, the board outline is closed and the size is right, the drill file is present, and the silkscreen is not on pads.
   - **BOM**: every SMT line has an LCSC number. Quantities match `easyeda_bom_generate`. Through-hole parts are listed separately if JLCPCB is not placing them.
   - **Pick-and-place (CPL)**: designators match the BOM. In JLCPCB's assembly preview, **check the rotation of every polarised part and IC** (rotation offsets between libraries are the most common assembly fault), and that bottom-side parts are marked bottom.
4. **Order settings to confirm**: layers, thickness (1.6 mm default), copper weight (2 oz if the power-review skill asked for it), surface finish (ENIG for fine-pitch or gold-finger parts), assembly side, and quantity. Extended parts each add a setup fee: list how many.
5. **Archive**: suggest a git tag or a copy of the project and exported files, labelled with the board version printed in the silkscreen.
6. **BOM page**: `easyeda_bom_report` writes a filterable HTML BOM and a `.bom.json` snapshot next to the reports. For a revision, pass the previous snapshot as `compare_with` to list what was added, removed and changed per designator. It has no prices or stock: check those on the order page.

Report a checklist with ✅ / ❌ / "user to confirm" per item. Never say the order "is correct": say which checks passed and which the user still has to do in the order page.

**Done when** the exported package passes `easyeda_verify_fab_package`, and each order-page setting is ticked or marked for the user to confirm.
