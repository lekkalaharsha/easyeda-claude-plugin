
## Netted-slot fix, live (`easyeda_pcb_freeroute` with `slot_retry: true`)
- Start: the board restored to its failing state (two Slot Region errors from the earlier route).
- Route 1: verdict needs-work: the same two slot errors plus two hole-to-hole overlaps (via holes touching pad holes).
- The tool fenced the 2 places the DRC named (0.6 mm keep-out circles), cleared the routing, and routed again.
- Route 2: **clean, 0 errors, 0 unconnected**. No hand work. One checkpoint taken first (`...13-34-15-992Z.epcb`).
- Limits: one small 2-layer board, one slot type. The fence is a fixed size and could in principle seal a pad off; here it did not. Time: about the length of two routes.

## Placement planner (`easyeda_pcb_place_plan`), live
- 7-part USB-C test board, 30 x 20 mm: USB connector on the top edge (30 % along), IC at the centre, capacitors beside the IC, resistors under the connector.
- Run 1 (box assumed centred on the part origin): 0 pad conflicts but **2 body overlaps** (R1 and U1 against the USB connector): its origin sits at the pads, not the middle of its box.
- Fix: the extension (0.42.0) reports each box's offset from the origin; the solver places the box and converts to the origin. Run 2: **0 pad conflicts, 0 body overlaps**.
- Not yet covered: a rotated connector (direction of rotation vs the offset is untested live), a placement that then routes and passes DRC, boards with more than 7 parts.
