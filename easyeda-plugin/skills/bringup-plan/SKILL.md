---
name: bringup-plan
description: Use when the user asks how to test, bring up, power on for the first time, debug or validate a board designed in EasyEDA - "bring-up plan", "test plan", "first power-on", "how do I test this board", "what should I measure", "smoke test", "board doesn't work". Also offer it after a fab export.
---

# Board bring-up and test plan

Read-only. You are writing the plan an engineer follows at the bench on the first board. Every step must say **what to do, what to measure, the expected value, and what to do if it is wrong**.

## Gather (read-only tools only)
0. **`easyeda_bringup_plan` first**: it returns the rails with expected voltages and what feeds them, the short-check list, the power-up order, the programming interfaces it found, the probe table and known issues. Build the plan from it, and add what it cannot know (values, datasheet limits). Its voltages come from rail names: confirm each one.
1. `easyeda_bridge_status`. Offline: say so and stop.
2. `easyeda_schematic_components`, `easyeda_schematic_nets`, and `easyeda_design_check`. If it finds open pins or single-pin nets, list them first as "known issues before power-on".
3. Use `easyeda_verify_parts` on every regulator, charger, MCU and power switch to get the part and its datasheet link. For values from memory, mark them "verify in datasheet".
4. If a PCB exists, also run `easyeda_pcb_components` and `easyeda_drc_run`. The DRC result should be recorded in the plan header.
5. `easyeda_test_points`: the rails, ground and key signals with no test point. Put them in the plan ("probe at C5 pad, no test point") and suggest adding them before the next revision.

## Build the plan

**0. Before power: inspection and resistance checks**
- Visual: check the orientation of polarised parts (diodes, LEDs, electrolytics, ICs, pin 1 marks) and the battery connector polarity.
- Measure resistance from every power rail to GND, unpowered. Expect more than about 100 ohms (more than 1 k for most digital rails). Less than about 10 ohms means a short: stop. List each rail net by name.

**1. Power-up order**, one rail at a time, starting from the source. Work out the order from the power tree: source -> protection -> regulator -> loads.
- Use a bench supply with a current limit. Give the limit for each stage, for example about 50-100 mA for a first 5 V input with the MCU idle. Never apply a battery first.
- For each rail: expected voltage with tolerance (for example 3.3 V ±3%), idle current, and what high current or no voltage means (a reversed part, a short, an EN pin not pulled up).
- Chargers: measure the charge current against what the PROG resistor sets, and check the status LEDs.

**2. Clocks and reset**: check the crystal or oscillator (only if a scope is available) and the reset/EN pin level after power-up. ESP32 boards also need the EN RC and the IO0 boot level checked.

**3. Programming and first firmware**: name the flashing interface found in the netlist (SWD header, UART pins, USB) and give the exact pins. The first firmware should blink an LED and print over UART.

**4. Bring up each interface separately**: I2C (scan; expected addresses from the strap pins), SPI, UART, ADC (expected count at a known input, for example a battery divider), PWM and motor outputs (test with a resistor load first), and USB enumeration.

**5. Load and stress**: test at maximum load (motors, radio TX). Measure rail droop and regulator temperature against its theta-JA estimate, and check brown-out resets.

**6. Probe list**: a table of `net | where to probe (test point / pad / pin) | expected | instrument`. If a critical rail has no test point, flag it as a design improvement.

## Output
1. Header: board name, parts count, DRC result, and the known issues from step 2 of Gather.
2. The numbered plan above.
3. The probe table.
4. "Design changes that would make testing easier": missing test points, missing current-sense points, no UART header, no LED on a rail, and so on.

Never say the board "works": the plan is a prediction until it has been measured.

**Done when** every rail has a measure step with its expected value and limit, the power-on order is written, and each test names the instrument and the pass value.
