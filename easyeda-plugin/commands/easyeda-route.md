---
description: Route the open EasyEDA PCB with FreeRouting (4+ layers) and verify it with DRC
model: opus
argument-hint: [inner layers and nets, e.g. "Inner1 GND, Inner2 3V3"]
---

Route the PCB that is open right now with the pcb-layout skill, section "4 or more layers: FreeRouting": export-only first,
checkpoint, unroute, route with the inner planes, then rebuild the pours and run DRC last. Stop and ask before anything
leaves this computer. Inner planes given by the user: $ARGUMENTS
