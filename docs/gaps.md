# Open gaps (status 2026-12-06, plugin 0.46.2, extension 0.45.0)

Only gaps that are not closed are listed; closed ones are in the git history and `CHANGELOG.md`.

Sources: live use on EasyEDA 4.1 (an STM32H743 4-layer board), `benchmarks/`, evals, `landscape.md`, `easyeda-org-survey.md`.
`#` = `TASK.md`. P0 blocks release, P1 blocks "replaces a role", P2 later.

**Status words** (only what the evidence in the last column supports):
- **partly**: some of it built, the rest named
- **open**: not done, planned (task number)
- **deferred**: not for phase 1, with the reason

| ID | Gap | P | Status | Evidence, or why not |
|---|---|---|---|---|
| G3 | Delete-then-reconnect can half-apply; no atomic edit | P0 | **partly** | replace_part removes the usual reason (swap a part); rule P2 and the checkpoint cover the rest; a true transaction needs an EasyEDA API that does not exist |
| G6 | Extension handlers have no tests | P0 | **partly** | fake-EasyEDA tests (`extension/test/handlers.test.mjs`): delete, clear routing, layers, switch document, replace part, define groups, add track, add via, create pour, wait barriers, no generic dispatcher: 9 write handlers. About 30 other write handlers and the reads are untested |
| G10 | No recorded pass of any reference board R1-R5 | P0 | **open** | needs live runs; plan in `docs/test-plan.md` (L4); the reference board is one recorded complete board, not R1-R5 |
| G13 | Placement is hand-planned; capacitor orientation unchecked | P1 | **partly** | `pcb_signal_check` seen live (found 2 backwards, several far); automatic placement not built |
| G14 | No differential pairs, length match, stitching, keep-out | P2 | **partly** | skew measured live; board-edge and peg keepouts seen live; `easyeda_pcb_define_groups` writes pairs, classes and equal-length groups (0.42.0, fake-tested, dry run seen live, not created on the real board); length matching (#88) and stitching vias: open |
| G15 | Review cannot see pin functions | P1 | **partly** | pin-name rules (USB swap, VCAP, SWD) seen live; held-out run found and fixed four name problems; the rest depends on datasheets |
| G16 | No datasheet pin or value check or fetch | P1 | **partly** | `easyeda_check_pinout` (symbol against a datasheet pin table) is built and unit-tested, not run live; no datasheet fetch (reading PDFs stays with Claude) |
| G18 | Benchmark boards self-written | P1 | **partly** | 12 open boards from two designers (`docs/heldout.md`); first-look results weak; second-person triage and a fresh set still needed |
| G19 | Claude starts a 4-layer layout before stating the limit | P1 | **partly** | the limit is gone for routing (FreeRouting does 4 and 6 layers); the pcb-layout skill now says to state what the tools can and cannot do before the first placement (2026-12-06); the effect is unmeasured: evals need the owner's cost OK (#104) |
| G22 | Labels and power flags overlap | P2 | **deferred** | cosmetic; no effect on connectivity |
| G24 | No datasheet-to-symbol/footprint | P2 | **deferred** | EasyEDA ships an official AI library builder extension (`docs/easyeda-org-survey.md` #13): hand off, do not rebuild |
| G25 | No test points | P2 | **deferred** | rev B of the reference board (`docs/private-revB.md`); firmware target is phase 2 |
| G26 | No stock/price, Gerber/CPL check | P2 | **partly** | `easyeda_dfm_check` (0.39.0) checks JLC FR4 limits (8 pass on the real board, 6 not checked); stock and price need a web source we do not trust without a page; Gerber and pick-and-place file checks not built |
| G27 | No simulation, SI or thermal analysis | P2 | **deferred** | hand-off to EasyEDA's NGspice and SimulIDE extensions (#98) |
| G28 | One project size: no multi-board choice | P2 | **partly** | paged and filtered lists done; choosing between several boards in one project: open |
| G32 | No differential-pair skew repair | P2 | **open** | #88 |
- G-slot: other-net copper next to a slot in a netted pad is fixed by `slot_retry`; its fence size is fixed (0.6 mm) and proven on one board.
