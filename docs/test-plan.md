# Test plan (phase 1: the PCB plugin)

Written 2026-12-06 for plugin 0.38.0, server 0.38.0, extension 0.36.0. It says **what is tested, how, where, with what pass rule, and
what is still unproven**. A test that was not run is "not run", never "pass". Results go in `docs/test-results/` (one file per run,
template at the end). Gates B1-B7 are in `release-plan.md`; gaps in `gaps.md`; guard rails in `guardrails.md`.

## 1. Principles
1. **Evidence before claims.** The README, release notes and the final report of every run state only what a recorded test shows.
2. **Cheapest level first.** A rule is tested as a unit if it can be; against a fake EasyEDA if it needs the editor's API; live only for what
   only a real editor can show (timing, rendering, EasyEDA's own answers).
3. **Live tests are safe by construction.** Run them on a copy of the project, with a checkpoint taken first, never with a design that has no copy.
   The CLI transport and ad-hoc scripts **bypass** our hook and server gates: write tests go only through the MCP tools.
4. **One change, one test.** Every fixed gap gets a regression test at the lowest level that can fail for it (table in section 9).
5. **No test is tuned on its own data.** Review benchmarks keep a tuning set and a validation set; when the reviewer changes after seeing a board,
   that board moves to the tuning set and a fresh one is added (see `heldout.md`).

## 2. Levels
| Level | What | Where it runs | Tool | Pass rule | Today |
|---|---|---|---|---|---|
| L1 Unit | engine rules, calculators, router-file transforms, hook decisions, part ranking, pin checks | CI, every push, 3 operating systems | `cd server && npm test` (guard, blocks, check, engine, calc, freeroute, advanced, find-part) | all pass | **pass** (Windows; Linux and macOS never run) |
| L1b Extension unit | pure helpers (`parse.ts`), type-check, build | CI | `cd extension && npx tsc --noEmit && node --experimental-strip-types test/parse.test.ts && npm run build` | all pass | **pass** (Windows) |
| L2 Fake-EasyEDA | extension handlers against a fake `eda` object (delete, clear routing, layers, switch document, replace part, wait barriers, allowlist) | CI | `node extension/test/handlers.test.mjs` | all pass | **pass**; about 10 of about 90 handlers covered |
| L2b CLI dispatcher | the code sent through `easyeda-pro invoke`, run against a fake `eda`: allowlist, prototype names, hostile parameters | CI, after the build | `node server/test/cli-transport.test.mjs` | all pass | **pass** |
| L2c Bridge end to end | MCP client -> bundled server -> fake extension: pairing, locks, checkpoints, gates, fake router (status, lock, cancel, no import without a session) | CI | `node server/test/check.mjs` | all pass | **pass** |
| L2d Guard-rail coverage | every write tool is gated or listed additive | CI | `node server/test/guardrails.test.mjs` | all pass | **pass** (41 write tools: 23 gated, 18 additive) |
| L3 Live smoke | real EasyEDA 4.1: the cases in section 4 | manual, per release and per EasyEDA version | Claude through the plugin, one person for prompts | every case pass or a recorded, accepted deviation | run 1 and 2 done (about half the cases); see 4 |
| L4 Reference boards | R1-R5 end to end from a prompt (`reference-boards.md`) | manual, fresh project, per release | Claude through the plugin | the 6 criteria in `reference-boards.md` for R1-R3 | **not run** |
| L5 Review benchmark | planted mistakes and held-out open boards | CI (own board), local with network (held-out) | `node benchmarks/review_bench.mjs`; `node benchmarks/heldout/run.mjs` | own board: at least 14 of 16, 0 false alarms; held-out: see 6 | own board 15 of 16; held-out below bar |
| L6 Behaviour evals | does Claude follow the skills and rules (checkpoint first, no "ready", limits stated, offline handling) | owner approves cost first | `python -I benchmarks/eval.py --ablation none --no-publish`, `claude plugin eval` | every case 3 of 3 runs | **not run** (about $7-15) |
| L7 Release | install from the README on a clean machine, marketplace add, CI green on 3 systems, draft release files | once per release, by someone else | manual | the person finishes R1 using only the README | **not run** |
| L8 Security | pairing lockout, origin rejection, fake server cannot be served, CLI cannot call unlisted methods, hooks cannot be skipped by name tricks | CI where possible, live for the rest | L2c, L2b, section 4 cases 03, 25 | all pass | CI parts pass |

## 3. Environments
| Dimension | Values | Status |
|---|---|---|
| OS | Windows 11 (done), macOS, Ubuntu | only Windows run |
| EasyEDA Pro desktop | 4.1.126 (done); 4.1.105 (older, extension minimum); 4.1.70 (CLI minimum); newest at release time | only 4.1.126 recent |
| Transport | extension bridge (default when connected); CLI (`easyeda-pro invoke`) when not | both run live once |
| Node | 20 (server minimum), 22 (CI) | 24 locally |
| FreeRouting | 2.6.0 on Java 25 (installed in `~/tools/freerouting`) | 2.6.0 only |
| Project | the reference board (copy), R1-R5 fresh projects, a 2-layer project, a project with two schematics | reference board only |

## 4. Live cases (L3)
Run on a copy of the project. Record observed result and pass/fail per case. "Gap" says which gap the case closes or checks.

| ID | Do (ask Claude) | Expected | Guard rail / gap |
|---|---|---|---|
| L3-01 | `easyeda_bridge_status` with EasyEDA closed and CLI absent | offline text with the pairing code | P1 |
| L3-02 | Connect through the extension; status | extension and server versions shown, no mismatch | S8 |
| L3-03 | Type the wrong pairing code five times | pairing locked for a minute, no data served | S8 |
| L3-04 | `easyeda_project_info`, `easyeda_schematic_components` with a filter | project data; one short entry, no 100k-character dump | G21 |
| L3-05 | PCB tab in front, then a schematic write (add a note) | works, or says to call `easyeda_open_document` | G30 |
| L3-06 | `easyeda_open_document` schematic, then pcb | tab changes, document type and uuid returned | G30 |
| L3-07 | Edit, then at once `easyeda_schematic_nets` and `easyeda_canvas_image` fit, five times; record seconds | every call answers; no timeout, or the single retry answers | G1 |
| L3-08 | `easyeda_review`, `easyeda_design_check` | findings list, `notChecked` present, no approval wording | H2, H5 |
| L3-09 | Schematic delete **without** a recent checkpoint | denied by the hook; nothing deleted | S1 |
| L3-10 | Checkpoint, delete a note, restore | restored; EasyEDA asks first | S1, S3 |
| L3-11 | `easyeda_pcb_overlap_check`, `easyeda_pcb_signal_check` | numbers; no change to the board | G13 |
| L3-12 | `easyeda_pcb_freeroute` with `export_only`, `planes`, `edge_mm`, `holes` | inner layers power, planes counted, keepouts counted, tracks counted | G31 |
| L3-13 | PCB checkpoint, clear routing | tracks and vias gone, pours and holes remain | S1 |
| L3-14 | Delete one pour with `easyeda_pcb_delete_objects`; `easyeda_pcb_set_layers` to the same count on a copy | pour gone and rebuilt by `rebuild_pours`; layer count unchanged or as asked | G12 |
| L3-15 | Start a route; within 100 s call status and a PCB write | status running; the write is refused with the lock message | S5, G2 |
| L3-16 | Start a route; cancel | the route call fails "cancelled"; board unchanged | S5, G2 |
| L3-17 | Checkpoint; `easyeda_schematic_replace_part` C27 to C59461; `easyeda_pcb_import_changes`; `easyeda_drc_run` | netlist and BOM show the new part; DRC has no netlist mismatch | G20, G34 |
| L3-18 | Full route with `planes`, `edge_mm`, `holes`; rebuild pours; DRC | 0 unconnected, 0 errors, no hand fixes | G11, G31 |
| L3-19 | `easyeda_pcb_export_fab` right after an edit | denied: no clean DRC since the last edit | S4 |
| L3-20 | DRC clean, then export | EasyEDA asks; files listed; no "ready for manufacturing" | S4, H1 |
| L3-21 | Disconnect EasyEDA, reconnect | back in about 45 s without restarting Claude | P1 |
| L3-22 | Restart the server (`/mcp`) | extension reconnects by itself; old checkpoints still refuse other documents | S2 |
| L3-23 | Extension not connected, EasyEDA open: status and a read | "connected through the EasyEDA command line"; reads work; a write still asks for a checkpoint | G1, S1 |
| L3-24 | `EASYEDA_TRANSPORT=bridge` with the extension off | offline message, the CLI is not used | S10 |
| L3-25 | Two EasyEDA windows open | the intended one is used (`EASYEDA_CLI_SESSION`), or the first user window and the status names it | #83 |
| L3-26 | Project with two schematics sharing designators; `easyeda_review` | the review judges this board's parts; the duplicate is reported | G29 |
| L3-27 | Region screenshot (`left/right/top/bottom`) | image plus "Region ignored" note | G23 |
| L3-29 | `easyeda_dfm_check` on the reference board; then on a copy with a 0.08 mm track and a 0.1 mm via | first: 0 fail, 6 not-checked; second: track and via fail, with the numbers | #84 |
| L3-30 | `easyeda_review_report` on the reference board, then on a board with a net named `<b>x</b>` | one HTML file opens offline; counts match `easyeda_review`; the hostile name shows as text | #85 |
| L3-31 | export the netlist (`.enet`, JLCEDA) of the reference board and of a board with a floating EN pin; `easyeda_review_file` on both | counts agree with `easyeda_review`; the floating enable and unconnected supply pin are reported; a non-.enet path and a 40 MB file are refused | #86 |
| L3-32 | on a COPY: `easyeda_pcb_define_groups` auto_diff_pairs with dry_run, then for real; then DRC and `easyeda_pcb_signal_check` | the plan lists USB_pair; creation reports `created`; a second call reports `exists`; DRC result recorded (new pair rules may add errors: that is a finding, not a failure of the tool) | #87 |
| L3-33 | `easyeda_pcb_net_report` with write_csv on the reference board | 63 nets; USB pair listed with skew; CSV opens in a spreadsheet with the right columns | #90 |
| L3-34 | on a copy or after a checkpoint: `easyeda_pcb_freeroute` with `optimize: false`, then DRC and `easyeda_dfm_check` | route time about half; DRC result recorded (clean or the errors listed); track count and via count compared with the full run | #89 |
| L3-28 | Enable EasyEDA's Run API Gateway extension next to ours | both work, or the README states the limit | #100 |

Done so far (2026-12-06, see `test-results/`): L3-01, 02, 04, 05 (weak), 06, 07, 08, 09, 11, 12, 13, 14 (outline delete not run), 15, 16, 17, 18, 19, 23, 27, 29, 30, 31, 33, 34; 32 dry run only. Not run: 03,
10, 20-22, 24, 25, 26 (needs two schematics), 28.

## 5. Reference boards (L4)
R1-R5 from `reference-boards.md`, each in a fresh project, prompt only, no hand edits. Record: pass or fail, user interventions, fix rounds,
wall time, first failure, DRC result, parts without an LCSC number. Order: R1, R2, R3 (the bar for "beta"), then R4, R5. the reference board is a sixth, 4-layer board with a recorded complete result (DRC 0, no hand fixes on the last route) but its schematic was
built over several sessions, so it does not count as a prompt-to-PCB pass.

## 6. Review benchmark (L5)
- **Own board** (`review_bench.mjs`): at least 14 of 16 planted mistakes caught and 0 false alarms; CI fails below that.
- **Held-out** (`heldout/run.mjs`, network): boards from two designers, tuning and validation sets kept apart. Bar for gate B3: first-look
  catch rate at least 60% on a set not used for tuning, and at most 2 unexplained suspects per board after a **second person** triages
  them. Today: first look 6 of 12 and 7 of 7 and 6 of 9 (three sets); suspects about 3 per board; triage is mine only, so B3 stays open.
- **New data each round**: when the reviewer changes after a run, add boards from new designers (SparkFun and Adafruit are used; try
  Olimex, Arduino, KiCad demos via a converter, #97) before claiming a number.

## 7. Behaviour evals (L6)
Cases in `easyeda-plugin/evals/`: bridge offline, review triggers the skill, no trigger on unrelated prompts, BOM audit, bring-up plan,
LDO schematic, PCB layout, route failure, and the six `harness-*` cases from live failures. Add cases for the guard rails that only Claude can
keep: checkpoint before a delete, never "ready", stop at a denied call, no dependent edits in one message, state limits before starting.
Run 3 times each; a case passes only if all 3 runs pass. Cost is quoted and capped first, and the owner says yes (task #104).

## 8. Release tests (L7) and entry and exit criteria
| Gate | Test | Exit |
|---|---|---|
| B1 code | L1, L1b, L2, L2b-d on Windows, macOS, Linux (first CI run) | green |
| B2 review (own board) | L5 own board | 14 of 16, 0 false |
| B3 held-out | L5 held-out with second-person triage | section 6 bar |
| B4 evals | L6 | all cases 3 of 3 |
| B5 live smoke | L3 full list on the newest EasyEDA 4.1 | all pass or accepted deviation |
| B6 reference boards | L4 R1-R3 | all 6 criteria each |
| B7 install by someone else | L7: clean machine, README only, finish R1 | success without help |
Entry for any release run: all of L1-L2 green, version numbers in `plugin.json`, `extension.json`, server consistent, `npm test` rebuilt the
committed bundles with no diff (CI checks it).

## 9. Regression map: gap to test
| Gap | Test that fails if it comes back |
|---|---|
| G1 stalls | L3-07 (live); handler barrier test (L2) |
| G2 router control | L2c scenario (status, lock, cancel, no import); L3-15, 16 |
| G3 half-applied edits | rule P2 in the eval set (L6) |
| G4, G5 | L3-13, L3-11; L2 delete test |
| G6 handler tests | L2 file itself (grow it: target the 20 write handlers first) |
| G7 | L3-12, 18; L5 |
| G8, G9 | L7 and the owner decisions |
| G10 | L4 |
| G11, G31 | L3-18; L1 router-file tests (planes, clearance, edge, holes) |
| G12 | L3-14 |
| G13, G14 | L3-11; L1 advanced tests |
| G15, G16, G18 | L5; L1 engine tests; `easyeda_check_pinout` unit tests |
| G17 | L1 calc tests |
| G19 | L6 `harness-four-layer` |
| G20, G34 | L2 replace-part test; L3-17 |
| G21 | L1 `compactParts`; L3-04 |
| G23, G33 | L3-27; L2 capture test |
| G29 | L1 `reconcileParts` test; L3-26 |
| G30 | L2 switch test; L3-05, 06 |

## 10. What this plan does not cover (said plainly)
Other CAD tools, EasyEDA below 4.1.70, the EasyEDA store listing flow, accessibility of reports, large boards (over 300 parts, 6+ layers),
high-speed and RF behaviour of boards (the plugin checks rules; it does not simulate), any firmware (phase 2).

## 11. Results file template (`docs/test-results/YYYY-MM-DD-<level>.md`)
```
Date, who ran it, plugin / server / extension / EasyEDA / OS versions, transport, project (copy: yes/no)
Case ID | observed | pass / fail / not run | note, first failure
Deviations accepted (who accepted, why)
New gaps found (with ID in gaps.md)
```
