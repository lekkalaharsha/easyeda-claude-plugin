# Roadmap (phase 1: the PCB plugin)

Written 2026-12-06 after plugin 0.48.0 / extension 0.47.0; replaces the 0.29 roadmap (in the git history). Open work by area, in
the order it will be done. Tasks are tracked in `TASK.md` (section F for the items first listed here). Firmware stays in the
phase 2 plugin; bench automation is phase 3.

**Goal (unchanged):** a plugin that reviews a real schematic reliably, builds a small board from requirements, and says plainly
what it cannot do. A feature is finished when its live test passes, not when its code is written.

## Order
1. **Live test of 0.48.0** (`docs/live-test-0.48.md`): fourteen features built offline, none run in EasyEDA. Nothing below ships before it.
2. **Simulation with ngspice**: `easyeda_simulate` (started 2026-12-06) and a `simulate` skill.
3. **Gerber rendering**: look at the real fab output (silkscreen on pads, mask openings) and give the visual review a source that does not depend on the editor screenshot (B1).
4. **Price and stock** from a distributor API with a user key (Digi-Key or Mouser).
5. **Revision tools**: netlist diff and power tree **built** (fake-tested; in the power-review and reverse-engineer-and-revise skills).
6. **Skill quality**: description clean-up and "Done when" lines **done**, six new skills **written**; trigger tests wait for the eval approval (D3).

## 1. Outside software
| Software | Licence / access | Adds | Status |
|---|---|---|---|
| ngspice | free, open source, user installs | DC, transient and AC simulation of blocks and nets | **built** (`easyeda_simulate`, fake-tested); first real run pending |
| Vendor SPICE models (TI, ADI, onsemi...) | free downloads, per part | real regulator and MOSFET behaviour | planned: models passed by file; a model cache later |
| Qucs-S | free | RF / filter simulation | later |
| openEMS | free | field solver for track impedance, antenna keep-out | later, RF boards only |
| Elmer FEM | free | board heat maps | later; calculators cover first-order heat |
| kicad-cli | free | `.kicad_sch` to netlist without the user exporting; KiCad ERC/DRC on imported designs | planned |
| gerbv or tracespace | free | render exported Gerbers to images | planned (order step 3) |
| Digi-Key / Mouser API | free key on registration | price, stock, lifecycle | planned (order step 4) |
| JLCPCB parts API | approved account | JLC stock and part class | later |
| FreeCAD + StepUp | free | board and connectors against an enclosure | later |
| sigrok / PulseView, SCPI instruments | free | logic captures, measured rails during bring-up | phase 3 |
| Wokwi / Renode | free tiers | MCU simulation | phase 2 (firmware plugin) |

## 2. Features
**Design**: netlist diff between revisions; power tree with current budget and LDO heat; datasheet value check (recommended
component values against the schematic); designator renumbering by position.
**PCB**: net classes from net names; JLCPCB stack-up chooser with 50/90 ohm widths; placement hints per block; enclosure outline
from DXF; panelization and fiducials; stitching vias; length matching and diff-pair skew repair; fan-out; silkscreen clean-up.
**Review**: the remaining official rules (each kept only at 0 false alarms on the benchmark); EMC pre-check (return paths over
plane splits, unfiltered connectors); design-for-test score; cost-down report.
**Workflow**: one-command order pack (DRC, DFM, exports, fab check, report); project templates built from blocks.
**Blocks**: 24 V buck (values from the datasheet); USB-PD sink (CH224K is discontinued: choose another).

## 3. Skills
Improve: trigger tests and outcome evals for every skill (needs the eval spend approval); sharper descriptions where skills overlap
(design / pcb / layout review); an explicit "done when" at the end of each skill; point skills at the new tools; run the
`improve-harness` skill after every live failure.
New: `simulate`, `power-tree`, `revision`, `design-for-test`, `cost-down`, `rf-antenna`, `high-speed-interfaces`,
`battery-safety`, `mechanical-fit`.

## 4. Simulation design (`easyeda_simulate`)
- Input is either an explicit circuit (parts with nodes and values: works with no EasyEDA) or a set of nets from the open schematic
  (resistors, capacitors, inductors and diodes are taken by value; ICs need a model file or are left out and named).
- Analyses: operating point, transient, AC. Results are measurements (min, max, average, peak-to-peak, final value, rise time,
  -3 dB frequency) on the nets asked for, plus an HTML plot and the SPICE deck saved under `~/easyeda-backups/sim`.
- ngspice is found through `NGSPICE_PATH` or on the PATH; without it the tool says how to install it and writes the deck anyway.
- Limits stated in every result: ideal parts unless a model is given; no parasitics of the layout.
