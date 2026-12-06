# Roadmap: EasyEDA Claude plugin

Written 2026-12-05 at plugin 0.29.0. Numbers like #31 refer to `TASK.md`. A phase is finished when its exit test passes,
not when its code is written. Phases are in order; no dates, since every phase needs live EasyEDA time.

**Goal:** a plugin that reviews a real schematic reliably, builds a small board from requirements, and says plainly
what it cannot do.

## Where we are

- Works live: pairing, part search, multi-part symbols, batch place and wire, sense-net ports.
- Weak: screenshots and netlist calls time out (#70), USB-C block labels overlap (#69), dense labels unverified (#66).
- Unproven: no reference board (R1-R5) has a recorded full pass; review catch rate is unknown.
- Limits: 2-layer layout only; not released (no git remote or tag).

## Phase 1: make results trustworthy (0.30)

| Work | Ref |
|---|---|
| Done: timeout errors say "may still complete, check before retrying", not "bridge offline" | #70 |
| Find why screenshots stall after edits | #67, #70 |
| USB-C resistors moved clear of the connector (live check pending); flags on adjacent connector pins still stack; verify dense labels on screen | #69, #66 |
| Done: corrected stale text in `design-from-spec` (extra sub-parts, offline meaning) | |
| Done: safety hook testable in evals (`benchmarks/eval.py`) | |
| Fake `eda` object so extension handlers run in CI | #31 |
| Commit, merge `review-fixes-0.25.3` into `main` | |

**Exit:** unit tests and all eval cases pass 3 of 3 runs; a live session places, wires and screenshots without a timeout.

## Phase 2: prove the review (0.31)

| Work | Ref |
|---|---|
| Planted-bug suite: one open board, about 10 mistakes, plus a clean copy | #51 |
| Check licence and source files of each board before using it | |
| Add review rules for what gets missed: crystal load capacitors, per-pin decoupling, LDO dropout, strap pins | #39 |
| Datasheet pin-table check | #41 |
| Paged output for big boards (component list was 126k characters on 69 parts) | #34 |
| One `improve-harness` step per failing case; first: 4-layer limit raised too late | |

**Exit:** catch rate and false alarms published for 3 boards. Proposed bar, to confirm after the first board: at least
8 of 10 planted mistakes, at most 2 false alarms on the clean copy.

## Phase 3: rebuild and redesign small boards (0.32)

| Work | Ref |
|---|---|
| Rebuild a simple breakout, then an ESP32/Arduino-class board; compare net by net with the original | |
| Redesign the same boards from requirements only; check with `requirements-check` | #42 |
| Run reference boards R1-R5 and record them | #52 |
| Fix loop for DRC errors; rule-based placement, only where R1-R5 show the need | #2, #10 |
| Track-width and thermal calculator | #40 |

**Exit:** R1-R3 pass all criteria in `reference-boards.md` with no hand edits.

## Phase 4: first public beta (0.5)

| Work | Ref |
|---|---|
| Git remote, tag, GitHub release with the `.eext`, install instructions | #54 |
| Extension store listing | #55 |
| CI on Windows and macOS; privacy note | #56, #57 |
| Live smoke test per EasyEDA version | #32 |

**Exit:** someone else installs it from the instructions and finishes R1. Publishing needs your OK at each step.

## Phase 5: harder boards

4-layer support (#48), differential pairs (#46), Gerber check (#44), simulation (#50). Then the board sequence in
`designs.md`: BMS, MEMS IMU, fiber-optic gyro electronics; a larger rebuild with layout.

## Your reference board, alongside

| Step | Needs |
|---|---|
| Fix C22/C23 part numbers (#68), crystal capacitors, datasheet notes | your OK; phase 1 not required |
| Decide layers: 2 on a larger board, or 4 with inner layers set up by hand | your decision |
| Layout, DRC, bring-up plan | 2-layer: phase 1 first. 4-layer by hand: your time |

## Not planned

Raspberry Pi class boards (processor and memory routing), RF design, high voltage, claims of "prompt to PCB" beyond the
board classes that passed.

## Measures to track each release

Review catch rate and false alarms; R1-R5 pass count, hand edits and fix rounds; eval pass rate over 3 runs.
PCB-Bench is not tracked: it does not exercise the plugin (`benchmarks.md`).

## Replacing roles (added 2026-12-05, supersedes the phase order above; awaiting approval)

No role is replaced until its exit test passes. A human still signs off every board.

| Order | Role | Works today | Missing (seen live) | Build | Exit test |
|---|---|---|---|---|---|
| 0 | Reliability (all roles) | checkpoints, pairing | netlist/screenshot stalls; half-applied edits; router state unknown | #70, atomic reconnect, route status and cancel (#74) | a full session with no unexplained timeout |
| 1 | PCB layout / routing | placement, overlap check | native router unusable on 4 layers; pours and outline not deletable; layer count manual | FreeRouting round trip using `getDsnFile`, `importAutoRouteSesFile`, `clearRouting`, `setTheNumberOfCopperLayers`, pour/polyline delete (all in the API; untested) (#9) | R1-R3 and the reference board reach DRC 0 without hand edits |
| 2 | Verifier / reviewer | ERC, DRC, name heuristics; crystal-load and drive pull-down rules added | datasheet pin and value checks; regulator current and heat; reset-state pins | #41, #39, #40, planted-bug suite #51 | at least 8 of 10 planted bugs, at most 2 false alarms on 3 boards; findings cite net, pin, datasheet value and say what was not checked |
| 3 | Schematic designer | find parts, batch place/wire, blocks | replace part, rename net, paged output (#34), datasheet to library | `replace_part`, `rename_net` | the H743 swap in one call each |
| 4 | Test engineer | bring-up plan | test points (#43), firmware board target (#49) | firmware build target from the netlist | the reference board target builds |
| 5 | Manufacturing and purchasing | BOM, fab export | stock and price, Gerber/CPL check (#13, #44) | | JLC order accepted without manual fixes |

FreeRouting is run as a separate program, never bundled (GPL-3.0; version 2.6.0 runs on Java 25).
