---
name: requirements-check
description: Use when the user wants an EasyEDA design checked against its specification or requirements - "does it meet the spec", "check against my requirements", "traceability", "did we miss anything from the brief" - or at the end of design-from-spec before calling a design finished.
---

# Requirements check (traceability)

Read-only. This skill turns the user's spec into requirements that can be checked, and checks each one against the design with evidence.

1. **Get the spec**: from the conversation, a file the user names, or by asking. Rewrite it as numbered, measurable requirements, for example:
   - "R1 input: USB-C 5 V, sink only"
   - "R2 3V3 rail ≥ 500 mA"
   - "R3 battery 1S Li-ion, charge ≤ 1 A"
   - "R4 board ≤ 45 x 45 mm, 2 layers"
   - "R5 4 brushed motors ≥ 1.5 A each"
   - "R6 IMU on I2C"

   Show the list to the user before checking. Missing numbers ("long battery life") are a finding: ask for a target.
2. **Gather evidence** (read-only): `easyeda_schematic_components`, `easyeda_schematic_nets`, `easyeda_design_check`, `easyeda_verify_parts` for key parts, and the PCB tools if a PCB exists (`easyeda_pcb_components`, `easyeda_pcb_feasibility` for the size, `easyeda_drc_run`).
   When the requirements can be written as JSON (rails, interfaces, MCU, parts, part count, board size and layers), save them to a `.json` file and run `easyeda_requirements_check` with its path: it answers each line pass, fail or not checked. Lines it cannot judge (battery life, cost, EMC) stay for you.
3. **Check each requirement** and give it one status:
   - **met**: name the part, net or value that proves it.
   - **not met**: say why, then give the fix.
   - **can't tell from the design**: needs the datasheet or the bench; say what to measure (hand it to the bringup-plan skill).
4. **Look for implied requirements** the user did not write but the design needs:
   - reverse-polarity and ESD protection
   - a programming/debug interface
   - status LEDs
   - mounting
   - certification hints (an intentional radiator needs a pre-certified module)

Report a table `ID | requirement | status | evidence | action`, then the implied requirements, then open questions for the user. Never mark something "met" without naming the evidence.

**Done when** every requirement and implied requirement has a status with named evidence, and the open questions are listed.
