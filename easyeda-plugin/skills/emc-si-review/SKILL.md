---
name: emc-si-review
description: Use when auditing a schematic or PCB for electromagnetic compatibility (EMC/EMI), signal integrity (SI), power integrity (PI), ESD/surge protection, switching-regulator hot loops, return-path splits, crystal noise or RF keep-outs ("will this pass EMC", "why is my buck noisy", "check ESD and ground return"). For placement quality in general use layout-review; for antenna keep-out and matching use rf-antenna.
---

# EMC, signal integrity and power integrity review

Read-only. DRC checks geometric clearance and connectivity; this skill catches the physics faults that make boards fail radiated emissions, brown out on motor/radio transients, or die from ESD.

## Gather evidence first
1. `easyeda_bridge_status` (or `easyeda_review_file` for an offline `.enet`).
2. Schematic: `easyeda_review`, `easyeda_schematic_components`, `easyeda_schematic_nets`, `easyeda_verify_parts` (datasheets for switchers, TVS, RF modules, crystals).
3. PCB (if present): `easyeda_pcb_signal_check` (decoupling distance/orientation/opposite-layer/GND-via, diff-pair skew & return vias, dead pour islands, missing EPAD vias, via-in-pad, crystal distance/crosstalk), `easyeda_pcb_net_report`, `easyeda_pcb_components`, `easyeda_pcb_pin_sides`, `easyeda_pcb_nearby` around regulators/connectors/crystals/antennas, and `easyeda_canvas_image` (`fit: true`).

## Check these seven engineering areas (cite mm, nets and refs)

1. **Switching regulator hot loops (`di/dt` & `dv/dt`)**
   - *Buck*: `Cin(+) -> high-side switch (VIN) -> SW -> GND -> Cin(-)` is the highest-`di/dt` loop; *Boost*: `SW -> rectifier/sync FET -> Cout(+) -> Cout(-) -> GND`. `Cin`/`Cout` must sit on the **same layer** within `1-2 mm` of the IC pins with zero vias in the loop.
   - `SW`/`LX` copper polygon must be **as small as possible** (wide enough for current, never a giant pour—it is a high-`dv/dt` capacitive radiator).
   - `FB` sense trace must tap **after** `Cout` and route far away from `SW` and the inductor air gap; inductor must be shielded/molded (`SRP`/`XAL`/`IHLP` style) near sensors or RF.

2. **Return-path continuity & plane splits**
   - Every digital edge `< 5 ns` (modern 3.3 V MCU GPIOs, SPI, I2C fast-mode+, USB, PWM—even at 1 Hz!) returns directly underneath the trace in the adjacent reference plane.
   - **Never split GND** into disconnected `AGND`/`DGND` islands unless galvanic isolation exists; partition noisy (motors, switchers) and quiet (ADC, IMU, RF) circuits geographically over **one solid GND plane**.
   - Any signal changing layers (`Top <-> Bottom`) needs a `GND` return via within `2-3 mm` (`diff-return-via`). Flag isolated pour islands (`dead-copper-island`).

3. **ESD, surge & reverse-polarity topology**
   - External connector traces (`USB`, `UART`, `CAN`, `GPIO` headers, buttons on cables) must route **straight through the TVS pad first**: `Connector pad -> TVS pad (0 mm stub) -> series resistor/ferrite -> IC pin`. A T-stub to a TVS off to the side adds inductance that lets the first `1 ns` IEC 61000-4-2 spike hit the IC!
   - Check TVS capacitance (`< 1 pF` for USB HS, `< 5 pF` for USB FS) and clamping voltage `Vc` against IC abs-max. Check DC/battery input for reverse-polarity P-MOSFET / ideal diode and over-current fuse/PTC.

4. **Decoupling & PDN resonance**
   - Every IC supply pin has a local MLCC (`100 nF`) on the **same side**, supply pad facing the pin (`cap-backwards`), `< 2-3 mm` away (`cap-far`), with a local GND via (`cap-gnd-via`). Routing order: `Power source/via -> Cap pad -> IC pin`.
   - Account for **MLCC DC-bias derating**: a `10 uF 0402 6.3 V` X5R cap at `5 V` retains only `~2-3 uF` effective capacitance—step up to `0603`/`0805` `16-25 V` for buck `Cin`/`Cout`!
   - Warn on undamped **ferrite beads** (`FB`) in series with low-ESR MLCCs: high-Q `LC` resonance amplifies load-step ripple unless damped (`R_parallel` or bulk electrolytic/polymer ESR).

5. **Clocks, crystals & high-speed edges**
   - Crystal within `5-8 mm` of MCU (`crystal-far`), load caps tight to crystal + MCU GND, **zero** signal/PWM/power traces under the crystal (`crystal-crosstalk`).
   - Recommend `22-33 ohm` source series damping resistors at fast clock/SPI/SDIO driver pins when routed `> 30-40 mm`.

6. **RF & wireless module keep-outs**
   - Pre-certified modules (`ESP32-WROOM/MINI`, `nRF52`, `LoRa`, `GNSS`): antenna must overhang the board edge or sit over a **100% copper-free keep-out on ALL layers** (`>= 5-10 mm` from enclosure metal, mounting screws, USB connectors and battery wires), with a stitched GND via fence along the module GND pads.

7. **Thermal & high-current return (`epad-no-vias`, `via-in-smd-pad`)**
   - Exposed thermal/GND pads (`EP`) on QFNs, LDOs and motor drivers must have a `0.3 mm` via array (`>= 4-9` vias) into the internal/bottom GND plane (`epad-no-vias`), while avoiding unplugged vias inside small 0402/0603 SMD pads (`via-in-smd-pad`).

Report a table: `Severity (blocker / high / medium) | Location (ref/net/mm) | Physics mechanism | Evidence | Concrete fix`, followed by pre-compliance bench checks (near-field H-probe on buck loop, rail ripple with ground-spring tip, ESD gun / contact test points).

**Done when** each mechanism in the list has been checked or marked not applicable, every blocker has a concrete fix, and the bench pre-compliance checks are listed.
