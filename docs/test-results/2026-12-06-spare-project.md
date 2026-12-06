# Spare project run, 2026-12-06 (plugin 0.45.0, EasyEDA 4.1.126, extension 0.36.0 installed, so the command-line route)

Project "claude-spare-test", created and opened by the plugin. Board: USB-C input block plus 3.3 V LDO block, 30 x 20 mm, 2 layers.

| Step | Result |
|---|---|
| `easyeda_project_create` | works live; project empty, open project untouched |
| `easyeda_project_open` with init | works live, **but** EasyEDA had already given the new project a Board1 (schematic, page, PCB), so init added a second board and a stray page. Fixed in extension 0.39.0 (creates nothing when a board exists), tested with a fake editor, not re-run live |
| place two blocks | 12 parts placed, 26 wires, no failures; review 0 errors; ERC only unused-pin warnings |
| ERC "object outside sheet" | my x=1000 for an 800-wide block ran off the A4 sheet. Open: make place_block warn |
| PCB checkpoint rule | placing parts was refused until a checkpoint existed (hook works live) |
| overlap check | caught resistors overlapping a USB pad (0.03-0.08 mm) before routing; fixed by moving them |
| FreeRouting, 2 layers | first run: connector on the board edge gave 12 DRC items (my placement). After moving it in: 0 unconnected, 2 clearance |
| `holes` option | **made it worse**: I guessed a slot position that covered a GND pad (6 unconnected). A guess is not a measurement; the DRC names a slot object but not its place. Open: have the tool read slot positions |
| last state | 2 clearance errors: the 5 V track runs through the connector's slot area (0.167 mm, needs 0.3). Not fixed |
| export gate | refused while DRC had errors (L3-20 blocked path, proven live) |
| DFM | 8 pass, 0 fail, 6 not checked |

Not reached: clean DRC in the spare project, export after clean DRC, restore.
