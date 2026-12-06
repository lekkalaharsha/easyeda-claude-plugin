# Live test plan: plugin 0.48.0, extension 0.47.0

Written 2026-12-06. Every item below is built and passes offline tests (unit, fake bridge, fake extension); none has run in EasyEDA.
This plan is one pass through all of them. Rules from `test-plan.md` apply: run on a copy, checkpoint first, a test not run is
"not run", never "pass". Record the result of each line (pass / fail / not run, plus what was seen) in
`docs/test-results/2026-12-xx-0.48.md`.

## 0. Setup (once)
| # | Step | Pass when |
|---|---|---|
| S1 | EasyEDA: Extension Manager, import `extension/build/dist/claude-bridge_v0.47.0.eext`, allow external interaction | listed as 0.47.0 |
| S2 | Start Claude Code with `claude --plugin-dir "<repo>/easyeda-plugin"` (no plugin cache) | `/mcp` shows easyeda connected |
| S3 | EasyEDA: Claude > Connect | `easyeda_bridge_status` says `connected (extension 0.47.0, server 0.48.0, ..., port 52741)` |
| S4 | Make a new project `live-048` (or copy `claude-sweep-test`): every write test runs there, never on a real board | project open |

## 1. Project and schematic
| # | Test | How | Pass when |
|---|---|---|---|
| T1 | A9 init waits for the default board | `easyeda_project_open` on a NEW project with init | `easyeda_project_info` lists ONE board |
| T2 | A1 negative position refused | `easyeda_schematic_place_parts` with one part at y -20 | error "left of or above the sheet", nothing placed |
| T3 | A1 past A4 warns | same with x 1200 | placed, result has a `warning` about A4 |
| T4 | B10 labels do not stack | `easyeda_schematic_place_block` usbc_power_in at 300,300; screenshot or look | VBUS and GND flags on neighbouring pins sit at different distances, none on top of another |
| T5 | New block reverse_polarity_pfet | place at 600,300 with ports VIN/VOUT/GND mapped; `easyeda_design_check` | no open pins; Q drain on VIN, source on VOUT, gate to GND through R |
| T6 | New block qwiic_i2c | place at 600,500 | pins 1-4 on GND/3V3/SDA/SCL, tabs on GND |
| T7 | New block usb_uart_ch340c | place at 850,300 | VCC and V3 on 3V3, D+/D- on the USB nets, 100 nF on 3V3 |
| T8 | B3 part move, normal | `easyeda_schematic_modify_placement`: move a capacitor 60 units | moved, nets unchanged (`easyeda_schematic_nets` before/after equal), result `atomic: true` |
| T9 | B3 part move that fails | move a part so a pin lands on another part's pin | error says "the page was put back"; nets unchanged |
| T10 | C7 review rules | `easyeda_review` on the page | findings make sense: no false `ldo-dropout` on 5 V to 3.3 V, `regulator-caps` only where a cap is missing |
| T11 | C9 requirements | write `req.json` {rails 3V3 and VBUS_5V, interfaces USB-C and I2C, max_parts 30}; `easyeda_requirements_check` | each line pass/fail as expected; a wrong rail name fails |
| T12 | C14 manifest | `easyeda_board_manifest` | file written under `~/easyeda-backups/manifests`; buses list SDA/SCL; rails listed |
| T13 | C6 test points | `easyeda_test_points` | rails and GND listed first, priority 1 |
| T14 | C11 BOM page | `easyeda_bom_report`; open the HTML | table shows all parts, filter box works, parts without LCSC marked |
| T15 | C11 BOM compare | replace one part (`easyeda_schematic_replace_part`), run `easyeda_bom_report` with `compare_with` = first snapshot | `changed` names that designator only |
| T16 | C8 part cache | `easyeda_verify_parts` C1525; Disconnect the bridge; run it again | second answer has `cached: true` and `readAt` |
| T18 | New blocks RS-485, CAN, microSD, SWD | place `rs485_sp3485`, `can_tja1051`, `microsd_spi`, `swd_header_5p`; `easyeda_design_check` | no open pins except the ones meant to be ports; pin functions match the block description |
| T19 | Test points placed | `easyeda_test_points` place {x 1000, y 100}; then again | first run places one per rail and GND; second run places nothing ("every listed net already has a test point") |
| T19b | Same rail, two names | add a net label "+3V3" on one pin of a 3V3 part; `easyeda_design_check` | warning "same rail, two names" |
| T17 | A4 bring-up | `easyeda_bringup_plan` | VBUS fed by the connector; no programming steps if there is no MCU |

## 2. PCB
| # | Test | How | Pass when |
|---|---|---|---|
| T20 | Import | save, `easyeda_pcb_import_changes`, outline 40 x 30 | parts on the PCB |
| T21 | A7 / A2 planner | `easyeda_pcb_place_plan` with a decoupling cluster near the LDO, then `easyeda_pcb_place` | each cap lines up with its supply pin; `easyeda_pcb_signal_check` distance below 3 mm |
| T22 | A3 free spots | `easyeda_pcb_find_free_spots` without a size | every spot inside 40 x 30 |
| T23 | Route | `easyeda_pcb_route_checked` | verdict clean (or the errors listed) |
| T24 | A10 net width warning | `easyeda_pcb_set_net_width` VBUS 0.6 mm after routing | result has `warning` naming VBUS |
| T25 | C2 fix DRC | with the T24 errors present, `easyeda_pcb_fix_drc` tries 2 (approve the prompt) | errors drop, or the round is undone and the reason given; board never worse than before |
| T26 | F-13 rule backup | `easyeda_pcb_restore_design_rules` with the T24 backup | restores; on another project's PCB it is refused |
| T26b | C3 keep_routed | route half the nets; `easyeda_pcb_freeroute` export_only and note `wires`; then freeroute keep_routed; export_only again | wire count grew; the kept tracks are not doubled (look at one with `easyeda_pcb_nearby`); DRC clean or listed |
| T26c | keep_routed with slot_retry | both true | refused, nothing changed |
| T27 | B11 slot fence | only on a board with a USB-C slot error: `easyeda_pcb_freeroute` slot_retry, slot_fence_mm 0.8 | `keepouts.slotRetry.fenceMm` shown; slot errors gone or listed |
| T28 | A5 DFM | `easyeda_dfm_check` on the spare board | annular ring not failed on impossible readings |
| T29 | A11 export guard | edit the schematic, try `easyeda_pcb_export_fab` | refused; the message says "unconnected ... other" |
| T30 | Fab | DRC clean, export, `easyeda_verify_fab_package` | pass |

## 3. Bridge
| # | Test | How | Pass when |
|---|---|---|---|
| T40 | B7 second session | keep session 1 open; start a second Claude Code; `easyeda_bridge_status` in session 2 | says it listens on 52742 and to use Claude > Choose Port |
| T41 | B7 choose port | EasyEDA: Claude > Choose Port, 52742 | session 2 status `connected ... port 52742`; session 1 offline |
| T42 | B7 back | Choose Port 52741 | session 1 connected again |
| T43 | B8 board choice | in a project with two boards (`claude-sweep-test` has Board1 and Board1_1): `easyeda_open_document` pcb, board "<second>" | result `board` is the second; `easyeda_pcb_components` lists that board's parts |
| T45 | F-05 web app | only if you use EasyEDA in a browser: connect from the web app | connects; if refused, the bridge log shows the origin: report it |
| T44 | B8 wrong name | board "Nope" | error lists the real board names |

## 4. Offline (no EasyEDA)
| # | Test | How | Pass when |
|---|---|---|---|
| T50 | C13 KiCad | export a real KiCad project: `kicad-cli sch export netlist -o board.net board.kicad_sch`; `easyeda_review_file` path board.net | parts and nets counted right; findings make sense |
| T51 | C12 calculators | `easyeda_calc` via_current drill 0.3; mosfet_thermal 30 mohm 3 A 100 C/W | about 1-2 A; 0.405 W, 65.5 C |
| T52 | F2 real ngspice, RC | `easyeda_simulate` parts VIN PULSE(0 5 0 1u 1u 10m 20m), R1 1k IN-OUT, C1 1u OUT-0; tran 5 ms; probe OUT | `ran: true`; final about 4.97 V; rise 10-90 % about 2.2 ms; plot opens |
| T53 | F2 real ngspice, AC | same R and C, source "DC 0 AC 1", ac 10 Hz to 1 MHz | `f3db_hz` about 159 Hz (1 / (2 pi R C)) |
| T54 | F2 schematic nets | on `claude-sweep-test`: nets of the USB-C CC resistors or an RC on the board, add a source part | the passives on those nets are listed in `parts`; ICs in `leftOut` with the reason |
| T55 | F2 no ngspice | set NGSPICE_PATH to a missing file | `ran: false` with install steps; deck written |
| T56 | F5 power tree | on `claude-sweep-test`: `easyeda_power_tree`, then with loads {"3V3": 250} | tree VBUS -> U1 (AP2112) -> 3V3; with loads: U1 out 250 mA of 600, about 0.43 W and a heat warning near 119 C (SOT-23-5 from 5 V is genuinely hot); nothing else |
| T57 | F5 netlist diff | `easyeda_netlist_diff` (snapshot); change one resistor value; run with compare_with | only that part under partsChanged; nothing else listed |

## 5. After the run
- Every fail: one line in `TASK.md` and a regression test at the lowest level that can show it.
- All fixes in one batch, one version, one more pass of the failed lines only.
- Update `gaps.md` statuses with the evidence (this file and the results file).
