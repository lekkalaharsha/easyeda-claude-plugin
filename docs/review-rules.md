# Review rules compared with the official EasyEDA review skill (2026-12-06)

EasyEDA's own `easyeda-schematic-review-skill` (Apache-2.0) lists 55 deterministic rules (R001-R060). The table maps each to our `easyeda_review`,
`easyeda_design_check` and the other tools. "Ours" means the rule exists and is tested; "added" means written on 2026-12-06 from their catalogue.
This is a comparison of **what each checks**, not a claim that ours are as good: theirs has a larger test file and annotated screenshots.

| Official | What | Ours |
|---|---|---|
| R001, R004 | single-pin nets, nets with no pins | `easyeda_design_check` |
| R002, R006, R015 | unconnected pins (signal, power, connector) | **added, file review only** (`easyeda_review_file` reads the unconnected pins that an exported `.enet` lists; the live netlist does not) |
| R003 | duplicate designators | ours (`duplicate-designator`, reconciled by netlist, G29) |
| R005 | DRC dangling net | `easyeda_drc_run`, `easyeda_erc_run` |
| R007 | power net with no source | **not covered** |
| R008, R053 | IC decoupling (per IC, per pin count) | ours per rail and per IC (`decoupling`); per supply pin count: not covered |
| R009 | I2C pull-ups | ours |
| R010 | reset pull-up | ours (STM32/ESP32 reset nets) |
| R011 | BOOT pin floating | ours (by net name) |
| R012 | crystal load capacitors | ours (when the library states the load) |
| R013, R056 | LED current-limiting resistor, current estimate | ours (resistor); current estimate not covered |
| R014 | incomplete differential pairs | partly: `easyeda_pcb_signal_check` measures pairs on the PCB |
| R016 | missing or placeholder value | **not covered** (our part list does not expose the raw value reliably) |
| R017 | missing footprint | **added** (`missing-footprint`) |
| R018, R026, R050 | BOM flags, BOM/netlist consistency, same part number with different values | **not covered** (`bom-auditor` agent covers part of it) |
| R019 | missing part number | **added** (`missing-part-number`, info) |
| R020 | near-duplicate net names | `easyeda_design_check` |
| R023 | power input protection | **not covered** (USB ESD hint only) |
| R025 | test points on rails | `easyeda_bringup_plan` lists rails without test points |
| R027, R028 | unused op-amp and logic inputs | **not covered** |
| R029 | power and ground conflict | **added** (`power-ground-conflict`) |
| R030, R031 | MOSFET gate pull-down, BJT base resistor | ours (`drive-pulldown`) |
| R032, R039 | relay flyback diode and its direction | **not covered** |
| R033 | regulator feedback divider | **added** (`feedback-divider`) |
| R034 | regulator enable floating | **added** (`enable-floating`) |
| R035 | two-pin part with both pins on one net | **added** (`shorted-part`) |
| R036, R042 | regulator output and input capacitors | ours (`regulator caps`) |
| R037, R038 | LED and electrolytic polarity | LED **added** (`led-polarity`); electrolytic not covered |
| R040 | isolated ground net | **not covered** |
| R041 | UART transmit to transmit | **added** (`uart-direction`) |
| R043 | optocoupler input resistor | **not covered** |
| R044, R045 | CAN/RS-485 termination, SWD pair | SWD names ours; termination not covered |
| R046 | reset pin tied to a rail or ground | **added** (`reset-fixed`) |
| R047 | two power outputs on one rail | **not covered** |
| R048 | USB-C CC resistors | ours, with value check (`usbc-cc`, `usbc-cc-value`) |
| R049 | MCU core regulator (VCAP) capacitor | ours (`vcap`) |
| R051 | power-select jumper default | **not covered** |
| R052 | VREF+ decoupling | **not covered** (our H743 board has it by hand) |
| R054 | ESD on connector data lines | USB only (info) |
| R055 | crossing power domains | **not covered** |
| R058, R060 | crystal on a connector, auto net names on connectors | **not covered** |

Beyond their list, ours also has: USB D+/D- swap by pin name, USB-C CC value, transistor drive pull-down, crystal-load maths, decimal rail names,
rails recognised by connection, and the manufacturing and layout tools (`easyeda_dfm_check`, `easyeda_pcb_signal_check`).

**Count (counted from the table by script, 2026-12-06):** of 55 official rules, 21 were covered or partly covered by us before today, 12 were added (9 in the live review, 3 only when reviewing a netlist file), 22 remain not covered.
The not-covered list is the backlog for the next round (most valuable first): unconnected power pins (needs ERC data), BOM consistency,
R047 power outputs in parallel, R040 isolated ground, flyback diodes, R007 unsupplied rail.

## Effect of the nine new rules (measured 2026-12-06)
Own board: 0 false alarms, 15 of 16 mistakes (unchanged). 12 open boards: **one** new suspect (a fixed-output LDO's ADJ/GND pin, fixed); no new
suspects remain. reference board: 0 findings. The held-out numbers in `heldout.md` were taken before these rules; validation2 first-look stays 6 of 9.
