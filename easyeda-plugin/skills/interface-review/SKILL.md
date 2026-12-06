---
name: interface-review
description: Use when reviewing the signal side of an EasyEDA schematic - buses and interfaces between chips (I2C, SPI, UART, USB, CAN, SWD/JTAG), MCU support circuits (reset, boot/strap pins, crystals), connectors and ESD, logic levels. Triggers - "check my I2C/UART/USB", "is the MCU wired right", "check the interfaces". For a general "review my design" request use pcb-review, which calls this skill. For assigning MCU pins or writing pins.h use mcu-pinout; for USB/Ethernet/SDIO routing use high-speed-interfaces.
---

# Interface and signal review

Read-only. Start with `easyeda_review`: its rule-based findings (I2C pull-ups, USB-C CC, LED resistors, ESP32/STM32 reset and boot, regulator caps) are leads with evidence, so verify each against the netlist and keep or drop it. It checks names only, so continue with the list below for everything it does not cover. Gather `easyeda_schematic_components`, `easyeda_schematic_nets` and `easyeda_design_check`. Use `easyeda_verify_parts` to get the datasheets of the MCU and every interface IC. The datasheet-check skill covers one IC against its datasheet; this skill covers **the connections between parts**.

For a part's own pins, `easyeda_check_pinout` compares the symbol with the pin table copied from the datasheet (a wrong symbol pinout is the costliest bug). CAN needs a transceiver, 120 ohm termination at the bus ends and protection on the connector; check that the MCU pins really have the CAN alternate function.

Check each item and write down the evidence (net name and pins) for every finding:

1. **I2C**: one pull-up per line per bus, 2.2-10 k, to the bus voltage. Too many pull-ups in parallel makes the effective value too low. Look for address conflicts from the strap pins and for a device powered from another rail (it back-powers through SDA/SCL).
2. **UART**: TX goes to RX across chips. Same-named TX-TX between an MCU and a USB-UART is the classic swap: check which side the net names describe. Check the levels (3.3 V against 5 V) and whether an idle pull-up is needed.
3. **SPI**: MOSI/MISO direction, one CS per device with a pull-up when it has to stay deselected at boot, and the clock length or series resistor on long runs.
4. **USB**: D+/D- not swapped. USB-C sink needs 5.1 k on CC1 and on CC2 separately (one resistor on both CC pins is wrong). Check ESD on D+/D-/VBUS, the VBUS bulk capacitor, and D+/D- routed as a pair (flag it for layout).
5. **MCU support**: decoupling on every VDD pin, reset/EN with an RC, boot and strap pins at defined levels (ESP32: IO0, IO45/IO46 on S3, flash-voltage straps; STM32: BOOT0). The crystal needs load capacitors that match its CL, and the programming header pins must be on the right nets.
6. **Logic levels**: any signal between two different supply domains needs a level shifter, or a datasheet saying the input tolerates the voltage (5 V-tolerant pins).
7. **Connectors**: pin 1 and polarity match the mating cable or part. Every external pin needs ESD protection or a series resistor. Check current per pin against the connector rating.
8. **Unused pins**: inputs not left floating where the datasheet forbids it. Unused outputs and NC pins are fine (list them for `allowOpen`).
9. **Motors, relays, inductive loads**: flyback diode, gate resistor and gate pull-down on the MOSFET, and a logic-level MOSFET (Vgs(th) and Rds(on) specified at the MCU voltage).

Report as `severity | nets/pins | issue | evidence | fix`, with blockers first. End with a short list of what to confirm on the bench (scope SDA/SCL rise time, USB enumeration).

**Done when** every bus and MCU support circuit on the schematic has a line in the report (fine, or the issue and fix), and the bench checks are listed.
