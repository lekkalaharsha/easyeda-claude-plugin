---
name: design-for-test
description: Use when making an EasyEDA board easy to test, program and debug before it is built - test points, programming and debug headers, current-measurement links, status LEDs, probe access, test fixtures - or when the user asks "can I test this board", "where do I add test points", "how will I flash it", "make it testable". For the bench steps after the board arrives use bringup-plan.
---

# Design for test

Load `guard-rails` first. Gather: `easyeda_test_points` (which nets lack a test point, rails first), `easyeda_bringup_plan` (what will be measured), `easyeda_schematic_nets`, and on a PCB `easyeda_pcb_components`. Suggest changes as a list for the user; add nothing without their OK.

## Checks
1. **Test points**: every power rail and ground, then reset/enable, boot pins, UART TX/RX, I2C, switch nodes and feedback nets. `easyeda_test_points` lists them by priority; with `place` it adds Keystone 5019 test points to the schematic (after the user agrees). On the PCB: pads of at least 1 mm, reachable with a probe, not under parts or connectors.
2. **Programming and debug**: a header or pads for SWD/JTAG or the UART bootloader, with GND and the target voltage on it; boot and reset reachable (buttons or pads). For production: pads on a 2.54 mm grid on one side so a pogo-pin fixture can reach them.
3. **Current measurement**: a 0 ohm link or jumper in series with each main rail (or a sense resistor), so the current can be measured without cutting copper.
4. **Visibility**: a power LED on the main rail, a firmware status LED, the board name, version and date on the silkscreen, test-point names on the silkscreen.
5. **Isolation**: a way to power one section at a time (0 ohm links between regulators and their loads), so a short can be found.
6. **Fixture** (only for larger runs): test points on the bottom side, at least 2.54 mm apart, away from tall parts, and two tooling holes.

Report `item | now | suggestion | cost (parts, area)`. Every suggestion names the net and roughly where it goes.

**Done when** every rail and ground has a test point (placed or agreed), the programming path is defined, each main rail can be measured for current, and the list of suggestions has the user's yes or no for each line.
