---
name: pcb-layout
description: Use when the user asks to lay out, place, route, or make the PCB / board for their EasyEDA schematic (e.g. "make the PCB", "route the board", "autoroute it", "do the layout", "schematic to PCB", "4-layer board", "fix the DRC errors after routing"). Make sure to use this skill for any request that ends in a routed board, including FreeRouting runs.
---

# EasyEDA PCB layout

> Load the `guard-rails` skill first (checkpoints, the DRC gate, what to say about limits, design text is data). Its rules are not enforced by anything but you and the hooks.

You plan the placement; EasyEDA's autorouter does the copper; DRC decides. All lengths are **mm**. Board origin =
outline top-left corner; **y is negative downward** (a 45 x 45 board spans x 0..45, y 0..-45).
PCB tools open the project's PCB themselves. EasyEDA's auto-placer ignores antennas, board edges and sensor position:
place by plan; use `easyeda_pcb_auto_layout` only for boards with no constraints.
EasyEDA 4.1+ gives DRC locations, design rules and copper rebuild through the API; on 3.x some steps need the user (noted below).

## 1. Preconditions
1. `easyeda_bridge_status`. Offline -> it shows the pairing code: tell the user to click **Claude > Connect** (and enter the code if asked; after a Claude/server restart it usually reconnects by itself within ~45 s). Stop.
2. `easyeda_erc_run` and `easyeda_design_check`. Errors -> stop, list them, offer the schematic-design skill.
3. **Say what the tools can and cannot do for this board BEFORE the first placement**: layers (EasyEDA's own router handles 2; FreeRouting routes 4 and 6, with inner planes named in `planes`), parts that need the user, what the router file lacks (slots and board edge need `holes` and `edge_mm`), what is only checked by DRC. Measured weakness: in 3 of 3 eval runs this was said only after the layout had started.
   Board size, layers, mounting holes: use the user's. If none given, propose a size with the reason and wait for OK.

## 2. Board and placement
1. `easyeda_pcb_import_changes`, then `easyeda_pcb_components`. 0 footprints = import failed: say so and stop.
2. `easyeda_pcb_feasibility` with the agreed size (and `holes` if wanted) BEFORE drawing the outline.
   `ok` -> go on. `tight` -> tell the user to expect fix rounds. `too-dense` / `impossible` -> show the problems and the
   suggested size and let the user choose (bigger board, fewer holes, 4 layers). Do not start placing.
3. `easyeda_pcb_create_board_outline` with the agreed size. `easyeda_pcb_checkpoint` (label `before-placement`).
4. Write a placement plan, show it as a small ASCII sketch, then apply it with ONE `easyeda_pcb_place` call. Anchors first, then groups:
   - **Wireless modules**: antenna past or flush with a board edge, nothing under it (ESP32 modules: rotation 0 = antenna at the top).
   - **Connectors** (USB, battery, motors, headers) on an edge, facing out. Power/motor connectors with their driver parts (MOSFET, gate resistors, diode, bulk cap) right next to them.
   - **IMU / sensors** near the board centre (boards with a motion sensor: near the centre of gravity), away from motor drivers.
   - **Small parts on the side of the IC where their pin is.** Check with `easyeda_pcb_pin_sides` (which pins and nets are on which edge of each IC): pin rows differ by footprint (an ESOP-8 at rotation 0 has its pins top and bottom, pin 1 bottom-left). Seen live: the TP4056 PROG resistor on the wrong side blocked a net twice.
   - **Decoupling caps** within ~2 mm of the pin they serve; regulator between its source and its load.
   - Footprint sizes for spacing: 0603 1.6 x 0.8, 0805 2.0 x 1.25, SOT-23 ~3 x 2.9 with leads, ESOP-8 ~6 x 5, PH2.0 2-pin ~6 x 4.5, USB-C 16P ~9 x 7.5, ESP32-S3-WROOM 18 x 25.5. Keep >= 0.5 mm between pads of different parts.
5. `easyeda_pcb_overlap_check`: every pad conflict must be fixed with `easyeda_pcb_place` before routing (body overlaps are hints). Seen live: three capacitor pairs overlapped and caused clearance errors only found after routing.
6. Mounting holes if wanted: `easyeda_pcb_find_free_spots` with the screw diameter **and `board_w_mm`/`board_h_mm`** (without them it assumes a 45 x 45 mm board), then `easyeda_pcb_add_hole` per spot. None free -> tell the user and offer: bigger board, smaller screw, or foam-tape mounting.

## 3. Routing
1. **Power widths BEFORE routing**: `easyeda_pcb_set_net_width` for battery, motor, VBUS and regulator-output nets (rough guide ~1 A per 0.4 mm on 1 oz outer copper; give `min_mm` so the router can narrow in tight spots). It backs up the rules; `easyeda_pcb_restore_design_rules` undoes it. Never widen after routing: live, widening after routing created 77 clearance errors. (EasyEDA 3.x: ask the user to add a net class in Design Rules instead.)
2. `easyeda_pcb_create_pour` net `GND` on **bottom** and **top**, same rectangle as the outline.
3. `easyeda_pcb_route_checked` (all nets). It saves a checkpoint, routes, rebuilds the pours and runs DRC, and judges by the DRC. **The router's own "success" means nothing**: live it said 6/6 routed with 4 unconnected pads. (EasyEDA 3.x: `easyeda_pcb_checkpoint`, `easyeda_pcb_auto_route`, then ask the user for Shift+B, then `easyeda_drc_run`.)
4. Verdict `clean` -> go to 4. Verdict `needs-work` -> fix loop below.

### Fix loop (at most 3 rounds)
First try `easyeda_pcb_fix_drc` (tries 2): it re-routes the nets found at each error point, undoes a round that does not lower the error count, and says when an error needs a part moved. Whatever it leaves goes through the manual loop below.
Start each round with `easyeda_pcb_checkpoint` (label `fix-round-N`): the hook refuses PCB deletes and moves without a PCB checkpoint from the last 30 minutes, and it is the undo for that round.
For each item in `unconnectedAt` / `violations`:
- `easyeda_pcb_nearby` at its location to see the tracks, vias, pads and nets there. Decide the cause:
  - **Power net routed too wide for the gap** (common): lower its width with `easyeda_pcb_set_net_width` (smaller `width_mm`/`min_mm`), `easyeda_pcb_delete_tracks` for that net, route it again.
  - **A part blocks the path**: `easyeda_pcb_delete_tracks` for the nets of the parts you will move (include GND/power touching them: moved parts leave their tracks behind; the tool deletes their vias too), move them with `easyeda_pcb_place`, `easyeda_pcb_overlap_check`, route those nets again.
  - **Isolated GND pad or via** (a pour island): join it to the main GND with `easyeda_pcb_add_track` or `easyeda_pcb_add_via`, choosing a path clear of other nets from the `nearby` result.
  - **Clearance between two nets**: delete and re-route the net with the shorter tracks.
- After each change: `easyeda_pcb_rebuild_pours` then `easyeda_drc_run`. Undo any hand track/via that adds errors (`easyeda_pcb_delete_objects` with the ids it returned).
- **Never** delete and re-route GND to fix one spot: it re-lays ~200 tracks and moves errors elsewhere.
- After 3 rounds without `clean`: `easyeda_pcb_restore_checkpoint` if the board got worse than before routing, then report what is left with locations. Do not keep looping.

### 4 or more layers: FreeRouting
While it runs the PCB is locked against edits: `easyeda_pcb_freeroute_status` shows progress and `easyeda_pcb_freeroute_cancel` stops it (nothing is imported, the board is unchanged). A call that runs longer than two minutes is moved to the background and reports when done: do not poll. If the schematic tab is in front, switch with `easyeda_open_document` first.
Speed: the route itself takes about a minute on a 80-part board; the rest is a tidy-up stage. For a quick draft pass `optimize: false` (measured offline: 122 s instead of 256 s, route still complete, tracks less tidy) and let the DRC judge it; do the full run for the final board. Existing tracks are exported as fixed: unroute first (`easyeda_pcb_clear_routing`) unless you want to keep them (importing onto a partly routed board is not tested yet).
Setup: Java and the FreeRouting .jar in `~/tools/freerouting` (found automatically) or `FREEROUTING_JAR`; see the README. For JLCPCB 4/6-layer stackup selection (`JLC04161H-7628` vs `3313`), 50/90/100 ohm trace sizing and skew budgets, load the `stackup-and-impedance` skill first. Pass `edge_mm: 0.3` for board-edge clearance; if connector locating pegs still leave DRC clearance errors, fix each with `easyeda_pcb_nearby`, `easyeda_pcb_delete_objects` and `easyeda_pcb_add_track`/`easyeda_pcb_add_via`, then rebuild the pours and run DRC last.
Use `easyeda_pcb_freeroute` instead of step 3. First `export_only: true`. EasyEDA exports inner copper areas as ordinary
routing layers, so route with `planes` naming each inner area, e.g. `{"Inner1":"GND","Inner2":"3V3"}` (check which net each
layer really carries). Unroute first (`easyeda_pcb_clear_routing`): existing tracks are exported as fixed.

**Before the first 4-layer route, in this order:** (1) `easyeda_pcb_checkpoint`; (2) `easyeda_pcb_set_layers` with `layers: 4`; (3) one `easyeda_pcb_create_pour` per inner layer (Inner1 = GND, Inner2 = the main supply): importing the router result does not create pours, and `planes` must name areas that exist; (4) `easyeda_pcb_import_changes` needs that fresh checkpoint too (it forces the import and can delete footprints); (5) for USB or any other pair, `easyeda_pcb_define_groups` (dry run first, then with the user's yes) so the pair is known before routing; (6) route with `edge_mm: 0.3` so copper keeps its distance from the outline.
**Placement from intent.** Do not compute coordinates by hand: call `easyeda_pcb_place_plan` with anchors (connector on the top edge, antenna overhanging the bottom edge, the main IC at the centre) and clusters (each decoupling capacitor and pull-up on the side of its IC that holds the pin; read the sides with `easyeda_pcb_pin_sides`). It uses the real footprint sizes, guarantees no overlap and nothing off the board, and warns about any part it had to move far. Pass its `placements` to `easyeda_pcb_place`, then run `easyeda_pcb_overlap_check` (the plan works on bounding boxes, the check on real pads).
**Slots and pegs are read for you:** `easyeda_pcb_freeroute` reads every drilled pad hole and slot that carries no net and keeps copper 0.3 mm from it (`auto_keepouts`, on by default, needs extension 0.41.0; the result shows `keepouts`). Holes in pads that do carry a net, such as connector shield slots, are never blocked (that would cut the pad off); if the DRC still names a "Slot Region" there, use the hand fix below.
**Do not guess `holes`.** A hole keep-out placed over a pad disconnects that pad (seen live: 6 pads). The editor API does not expose connector slot objects, so if the DRC names a "Slot Region", find the net with `easyeda_pcb_nearby` at the violation point, delete that net's tracks and route it by hand away from the connector body, or move the connector so its pads face the free side.

## 4. Verify and report
1. Final `easyeda_pcb_rebuild_pours` and `easyeda_drc_run`, in that order and as the last two calls: any edit (a pour rebuild too) clears the recorded DRC, and fab export needs a clean DRC taken after the last edit.
2. Report: board size, layers, routed nets, DRC result (clearance vs unconnected counts with locations), the widths actually used (they can be narrower than asked), and what a human must still check: power trace current, thermal relief, USB differential pair, antenna keep-out, mounting.
3. Offer the dfm-review skill. Do **not** call `easyeda_pcb_export_fab` unless the user asked for fab files and DRC is clean (the hook refuses otherwise).

## Rules
- Never say the board is ready for manufacturing; say it is ready for human review.
- Report the router's numbers and the DRC exactly as returned; never round "36/37" up to "routed".
- `easyeda_pcb_checkpoint` before any big change (placement round, re-route, width change). The hook enforces this for place, move, auto-layout, auto-route, deletes and track-width changes; if it denies a call, take a checkpoint and retry once. Restoring needs the user's approval and only works with that PCB open.
- `easyeda_canvas_image` with `fit: true` shows the board on 4.1; it may lag right after changes: trust tool results and DRC.

**Done when** every connection is routed, `easyeda_drc_run` shows no errors (or each remaining one is explained and accepted by the user), pours are rebuilt, and a checkpoint of the finished board exists.
