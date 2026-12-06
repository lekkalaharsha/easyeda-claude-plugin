---
name: stackup-and-impedance
description: Use when choosing layer count (2, 4 or 6 layers), planning a JLCPCB PCB stackup, sizing controlled-impedance traces (50 ohm RF/SPI, 90 ohm USB, 100 ohm Ethernet, 120 ohm CAN), or configuring differential pairs, net classes and inner power/ground planes before routing. For per-interface routing rules (USB, Ethernet, SDIO) use high-speed-interfaces.
---

# Layer stackup, impedance and differential pairs

Load `guard-rails` before editing. Every impedance formula in `easyeda_calc` (`microstrip`, `diff_pair`) is a first-order IPC-2141 estimate: always verify final trace/gap numbers in JLCPCB's controlled-impedance stackup calculator on the order page.

## 1. Choose the layer count honestly
- **2 layers** (`Top Signal/Components` + `Bottom Solid GND Pour`): good for `< 0.45` density (`easyeda_pcb_feasibility`), low-speed I2C/UART/SPI, and short (`< 35 mm`) USB 2.0 Full-Speed (12 Mbps). **Limit**: on 1.6 mm FR4 (`h ≈ 1.53 mm`), true 50 ohm microstrip (~2.8 mm wide) and 90 ohm edge-coupled pairs are impractical—keep 2-layer high-speed traces short over an unbroken bottom GND pour.
- **4 layers** (`L1 Top Sig` / `L2 Inner1 Solid GND` / `L3 Inner2 Power or GND` / `L4 Bottom Sig`): choose whenever density `> 0.50`, QFN/BGA fanout is tight, USB High-Speed (480 Mbps) / Ethernet / CAN / SDIO / RF (`50 ohm`) is present, or noisy motor/buck currents share the board with an IMU/ADC.
  - **Preferred 4-layer stackup A (`Sig / GND / PWR / Sig`)**: `Inner1 = GND` (unbroken reference under Top), `Inner2 = main 3V3` (or split rails). Fast signals belong on `Top` referenced to `Inner1 GND`; any signal jumping `Top <-> Bottom` changes reference plane from `Inner1 (GND)` to `Inner2 (PWR)` and needs a nearby decoupling cap or `Inner2 = GND`!
  - **Preferred 4-layer stackup B (`Sig / GND / GND / Sig`)**: both `Inner1` and `Inner2` pour `GND`; route power as wide traces/polygons (`easyeda_pcb_set_net_width`). Best EMI/SI: any `Top <-> Bottom` signal via + adjacent `GND` stitch via keeps a continuous `GND` return.
- **6 layers** (`L1 Sig / L2 GND / L3 Inner Sig / L4 PWR / L5 GND / L6 Sig`): for dense MCUs/FPGAs (`> 100` pins) or multiple high-speed buses.

## 2. JLCPCB 4-layer 1.6 mm FR4 stackup reference (1 oz outer, 0.5 oz inner)
Use `easyeda_calc` (`microstrip`, `diff_pair`) with the real prepreg height `height_mm`, **never** total board thickness `1.6 mm`:
- **JLC04161H-7628** (default low-cost 4L): L1-to-L2 prepreg `height_mm ≈ 0.2104`, `er ≈ 4.6`
  - `~50 ohm` single-ended (RF, fast SPI/QSPI): `width_mm ≈ 0.34 mm`
  - `~90 ohm` differential (USB 2.0 D+/D-): `width_mm ≈ 0.27 mm`, `gap_mm ≈ 0.18 mm`
  - `~100 ohm` differential (Ethernet, LVDS): `width_mm ≈ 0.21 mm`, `gap_mm ≈ 0.20 mm`
- **JLC04161H-3313** (thin prepreg — best for 0.5 mm-pitch QFN/LQFP & USB-C): L1-to-L2 prepreg `height_mm ≈ 0.1078`, `er ≈ 4.1`
  - `~50 ohm` single-ended: `width_mm ≈ 0.18 mm`
  - `~90 ohm` differential (USB): `width_mm ≈ 0.15 mm`, `gap_mm ≈ 0.15 mm` (enters USB-C and QFN pads cleanly without wide neck-down)
  - `~100 ohm` differential: `width_mm ≈ 0.13 mm`, `gap_mm ≈ 0.16 mm`

## 3. Skew & routing budgets by interface
| Interface | Target Z | Intra-pair skew (`max_skew_mm`) | Key layout rules |
|---|---|---|---|
| USB 2.0 FS (12 Mbps) | `90 ohm ±15%` | `<= 5.0 mm` | Route symmetrically; ESD pad inline (zero stub); `<= 2` vias per line |
| USB 2.0 HS (480 Mbps) | `90 ohm ±10%` | `<= 1.25 mm` | 4-layer mandatory; 0 stubs; GND return via within `2 mm` of any layer change |
| Ethernet 100BASE-TX / 1G | `100 ohm ±10%` | `<= 1.25 mm` | Void all copper planes under magnetics / RJ45 transformer secondary (`>= 2 mm` gap) |
| CAN / RS-485 | `120 ohm` | `<= 10 mm` | `120 ohm` termination at physical bus ends; TVS right at connector |
| RF feed (2.4 GHz / GNSS) | `50 ohm ±10%` | n/a | Short straight microstrip/CPWG on L1 over unbroken L2 GND; stitch GND vias alongside |
| SPI / QSPI / SDIO (>25 MHz) | `50 ohm` | `<= 5 mm` (CLK vs DATA) | `22-33 ohm` series damping resistor within `3 mm` of driver pin; no plane splits |

## 4. Configure EasyEDA BEFORE routing
1. `easyeda_pcb_checkpoint` (`before-stackup`), then `easyeda_pcb_set_layers` (`2`, `4` or `6`).
2. Create copper pours (`easyeda_pcb_create_pour`) matching the board outline: on 4 layers create `inner1` (`GND`) and `inner2` (`3V3` or `GND`) **before** FreeRouting—`.ses` import does not create pours in EasyEDA!
3. Size power rails with `easyeda_calc` (`track_width`, `rise_c: 10`) and apply `easyeda_pcb_set_net_width` (`min_mm` allows pad neck-down).
4. Register differential pairs, net classes and equal-length groups with `easyeda_pcb_define_groups`: run with `dry_run: true` first, show the plan to the user, then `dry_run: false`.
5. Route (`easyeda_pcb_freeroute` with `planes` and `edge_mm: 0.3` on 4+ layers; `easyeda_pcb_route_checked` on 2 layers), rebuild pours (`easyeda_pcb_rebuild_pours`), run `easyeda_drc_run`, and verify skew + return vias with `easyeda_pcb_signal_check` and `easyeda_pcb_net_report`.

**Done when** the layer count and stack-up are chosen with the reason, each controlled-impedance net class has a width (and gap) from the JLCPCB calculator for that stack-up, and the groups are registered.
