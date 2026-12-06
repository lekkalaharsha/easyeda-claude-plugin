---
name: high-speed-interfaces
description: Use when placing or routing fast interfaces on an EasyEDA PCB - USB 2.0 D+/D-, Ethernet (RMII and the MDI pairs to the RJ45), SD/SDIO, QSPI flash or PSRAM - or when the user asks "how do I route USB", "is my Ethernet layout OK", "SD card is unreliable". For choosing the layer stack and computing trace widths use stackup-and-impedance; for EMC and ESD in general use emc-si-review.
---

# High-speed interfaces

Load `guard-rails` first. Read the facts before advising: `easyeda_schematic_nets` (which nets belong to the interface), `easyeda_pcb_components` (where the chip and connector sit), `easyeda_pcb_net_report` and `easyeda_pcb_signal_check` (lengths, skew, return vias). Widths come from `easyeda_calc` (`diff_pair`, `microstrip`) for the actual stack-up, never from memory. The chip's own hardware design guide wins over every number below; quote it when you have it.

## Rules per interface
1. **USB 2.0** (D+/D-): a differential pair, 90 ohm differential. Full speed (12 Mbit/s, most MCUs) tolerates a lot: keep the pair together, short and over solid ground. High speed (480 Mbit/s) needs the 90 ohm width, intra-pair length matched (vendor guides allow about 1.25 mm; tighter costs nothing), no stubs, at most two vias per line with a ground via beside each, and no plane split under the pair. ESD protection with low capacitance (for example USBLC6-2) sits right at the connector, the pair passes through its pads. Series resistors only where the chip's datasheet asks for them.
2. **Ethernet 10/100**: MDI pairs (TX+/-, RX+/-) at 100 ohm differential, PHY to magnetics short, magnetics (or a jack with built-in magnetics) at the edge. No ground plane under the isolation gap between magnetics and RJ45 except the chassis/shield area the PHY guide shows; Bob Smith termination as the reference design shows. RMII: the 50 MHz REF_CLK is the critical line (short, series resistor at the source, no stubs); data lines loosely matched to it.
3. **SD / SDIO**: 50 ohm single-ended, CLK with a series resistor (22-33 ohm) at the host, CMD and DAT matched to CLK within a few mm at 50 MHz, pull-ups on CMD and DAT (the SD spec allows 10-90 kohm), card-detect pulled up. Supply decoupling right at the socket.
4. **QSPI flash / PSRAM**: as short as the placement allows (the memory next to the MCU), series resistor on CLK, no vias on CLK if avoidable.
5. **Every interface**: an unbroken reference plane under the whole route, the layer change only with a stitching ground via next to the signal via, and other fast signals at least three trace widths away.

## Doing it
1. Register the pairs and match groups with `easyeda_pcb_define_groups` (`dry_run: true` first, show the plan, then `dry_run: false`).
2. Route (pcb-layout skill), then `easyeda_pcb_signal_check` with `max_skew_mm` from the chip's guide and `easyeda_drc_run`.
3. Report `interface | net | rule | measured | limit | fix`.

**Done when** every fast net of the interfaces on the board has its impedance target, length or skew result and reference-plane check in the report, each against the chip's guide or marked "from general practice".
