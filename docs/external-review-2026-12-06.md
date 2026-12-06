# External review of 2026-12-06: what was found and what we did

A second model (not Claude) read the repository and returned 42 numbered findings plus a list of skill gaps and missing rules. The reviewer read the source and ran the offline tests; it could not run EasyEDA. We checked each finding against the code before acting. Status after this round (plugin 0.45.0):

**Fixed and tested**
| ID | What | Fix |
|---|---|---|
| F-01 | the command-line route bypassed pairing and Disconnect | default transport is now `bridge`; `auto`/`cli` is opt-in and documented in SECURITY.md and the README |
| F-02 | `easyeda_review_file` accepted network paths (credential-hash leak) | network paths refused |
| F-03 | `easyeda_pcb_import_changes` forces the import yet was ungated | gated by hook and server: needs a fresh PCB checkpoint |
| F-04, F-14 | `route_checked` with `checkpoint:false` and old or deleted checkpoints passed the server | server checks age, file and document for every gate |
| F-06, F-07 | state, log, backups readable by other users; CLI ran in the shared temp folder | files `0600`, folders `0700`, CLI runs in a private folder |
| F-08 | spreadsheet formulas in CSV cells | cells starting `= + - @` are made text |
| F-09 | the guard-rails test counted PostToolUse (after the edit) as a gate | test counts PreToolUse only; `place_block` and `connect` are listed as additive with reasons |
| F-10, F-11 | `verify_parts pins:true` kept the DRC; `define_groups` skipped the router lock | DRC cleared; added to the router lock (it already needed a checkpoint) |
| F-12 | hook matcher only matched the plugin prefix | matches both prefixes |
| F-15 | export after a schematic edit without PCB import | `schDirty` flag: export refused until `import_changes` |
| F-16 | an unreadable DRC/ERC result with positive counts read as clean | now an error, never "clean" |
| F-17 | rail names (AVDD, SYS_3.3V, VREF+), `4k7` notation | recognised |
| F-19, F-20, F-21, F-23, F-25 | USB-PD CC false error, BOOT0 target, ESP32-C3 strap, active-high reset, crystal with no load caps, oscillator decoupling counted as load caps, gate wired to a GPIO | rule changes with tests |
| F-27, F-28 | 2-layer via drill and round holes | warnings against JLCPCB's standard minimums (0.3 mm via on 2 layers, 0.2/0.5 mm holes); **numbers come from the reviewer and the public capability page and are not verified here: confirm on the order page** |
| F-29 | one wide clearance rule raised every clearance | only the plain board rule counts |
| F-32, F-37, F-38, F-40, F-41 | eval hook regex, version parsing, node engine and test script, release zip without LICENSE/NOTICE and with eval files, CI missed `cli-handlers.js` | fixed |
| F-33, F-39, F-42 (part) | README claims, release lists, SDK template READMEs and author | README rewritten to what is proven; `docs/release-files.md` and a CI check; template READMEs removed |

**Open (recorded in `docs/gaps.md`)**
F-05 origin rule for EasyEDA's https origins (needs a live check of which origin the desktop client sends before narrowing); F-13, F-18, F-22 done in 0.48.0 (rule backups name their PCB; per-supply-pin decoupling note; regulators also found by VIN/VOUT pins); F-35 schematic part move made all-or-nothing in extension 0.47.0 (not run live); F-24 board-wide ESD check; F-26 the held-out runner shares rail and ground helpers with the engine and all 12 boards have now been used for tuning (the B3 gate needs new boards and a second person); F-30, F-31 inner planes and DSN units are assumed; F-34 some live tests ran on the real board, not a copy; F-36 `MIN_EXTENSION` is old (raising it would lock out installed 0.36 extensions); the SDK logo in the extension must be replaced by our own before a public release; I2C pull-up value and voltage checks; resistor arrays.

**Second list (skills and rules)**: skill fixes done (4-layer preparation, guard-rails loaded first, fresh project, reviewer tools, more MCU families, transport note). Not built, kept as backlog: new skills `schematic-refactor`, `stackup-and-impedance`, `custom-part-verification`, `emc-si-review`, a `/easyeda-dfm` command; automatic rules for copper under an antenna keep-out, missing thermal-pad vias, isolated copper islands, via-in-pad, annular ring, drill spacing, flyback diodes, switching-converter parts, MOSFET orientation, open-drain pull-ups, shared SPI chip select, reverse-polarity capacitors and TVS, ADC reference decoupling.

**Not accepted as stated**: F-39 said pushing `main` publishes the internal files. The repository is private, the internal list is in the manifest and excluded from release archives; going public uses a fresh export (see `docs/release-files.md`).
