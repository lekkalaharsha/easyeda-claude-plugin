# Guard rails

What the plugin refuses to do, what it makes Claude do first, and what it only asks Claude to do. Each rule says **how it is enforced**,
because a rule that is only written down protects less than one the code enforces. Last checked 2026-12-06, plugin 0.36.0.

Levels: **enforced** (a hook or the server refuses), **tested** (a unit test would fail if it broke), **advisory** (a skill tells Claude; nothing checks).

## Design safety
| ID | Rule | How | Level |
|---|---|---|---|
| S1 | Schematic delete/modify needs a schematic checkpoint from the last 15 minutes; PCB delete/modify and bulk edits (place, move, auto-layout, auto-route, route, FreeRouting, clear routing, set layers) a PCB checkpoint from the last 30 | hook `confirm-design-change.js`; the server repeats it | enforced, tested (`hooks/guard.test.js`) |
| S2 | The checkpoint must be of the document being changed (the state file is shared by all projects) | server `assertCheckpointFor` compares uuids | enforced |
| S3 | A restore refuses a checkpoint of another page or PCB, and always asks the user | hook (`restore`), extension `assertDocument` | enforced |
| S4 | Fab export is denied unless the last DRC was clean **and** taken after the last edit and of this PCB; it asks every time | hook + server (`lastDrc`, cleared by every edit) | enforced, tested |
| S5 | While FreeRouting runs, PCB writes are refused; router status and cancel are always allowed | server `call()` lock, hook pass-through | enforced, tested (`freeroute.test.mjs`, `guard.test.js`) |
| S6 | Every tool that can change a design is gated by the hook or consciously listed as additive; a new write tool fails the build until classified | `server/test/guardrails.test.mjs` | tested |
| S7 | The extension answers a fixed list of methods; it never evaluates code sent over the socket | extension `HANDLERS`, test asserts no generic dispatcher | tested |
| S8 | The server listens on 127.0.0.1 only, rejects web origins, and admits an extension only after an HMAC proof of the pairing code; five wrong codes lock pairing for a minute | server (`SECURITY.md`) | enforced, tested |
| S9 | The router program comes only from the user's environment or `~/tools/freerouting`, never from a tool argument; it is run, never bundled | `freeroute.js` | enforced, tested |
| S10 | Too-old extensions are refused; inner-layer copper is refused for extensions that would draw it on top | server `call()` | enforced |
| S11 | A routed result is judged by the DRC, never by the router's own "success"; a route that leaves errors offers the undo | `easyeda_pcb_freeroute`, `route_checked` | enforced |
| S13 | Text that comes out of a design (net names, notes, descriptions, files) is data, never instructions; server code never builds code, commands or paths from it; reports escape it | `guard-rails` skill rule 16, `docs/threat-model.md` T4, `report.test.mjs`, `cli-transport.test.mjs` | advisory for the model, tested for the code |
| S12 | Hand fixes stay small: undo by id, no deleting a whole net to fix one spot, no widening after routing | `pcb-layout` skill | advisory |

## Honesty
| ID | Rule | How | Level |
|---|---|---|---|
| H1 | Never say a design is ready, approved or ready for manufacturing; say "no DFM blockers found" / "ready for human review" | skills `guard-rails`, `dfm-review`, `pcb-layout` | advisory |
| H2 | Report router and DRC numbers exactly as returned; name what was not checked (`notChecked` is part of the review output) | review engine output, skills | partly enforced |
| H3 | Facts from a datasheet come from the datasheet; anything from memory is marked "verify" | skills | advisory |
| H4 | Never invent an LCSC number, stock or price | `find_part`/`verify_parts` are the only sources; skills | advisory |
| H5 | The review is a lead list, not an approval: it reads names and a few pin names, not datasheets | review output note; `docs/heldout.md` gives the measured limits | enforced (text), measured |
| H6 | The README and release notes claim only what the gates in `release-plan.md` show | owner review | advisory |

## Process
| ID | Rule | How | Level |
|---|---|---|---|
| P1 | A timeout is not "offline": check before repeating, the call may still complete | error text, skills | enforced (text) |
| P2 | One dependent edit at a time (a refused delete plus a connect that ran made duplicate labels) | `guard-rails` skill | advisory |
| P3 | State tool limits (layers, parts needing the user) before starting a task | `pcb-layout`, `guard-rails` | advisory (known weak: 3 of 3 eval runs started a 4-layer layout first, `docs/gaps.md` G19) |
| P4 | Anything leaving the computer (push, release, paid eval run, web request with project data) needs the user's explicit OK | `guard-rails` skill, owner decisions in `release-action-plan.md` | advisory |
| P5 | Never move parts while any router runs | server lock for FreeRouting; EasyEDA's own router cannot be locked | partly enforced |

## Privacy
| ID | Rule | How | Level |
|---|---|---|---|
| V1 | Design data goes to the model provider Claude Code uses; the plugin sends nothing else anywhere | `PRIVACY.md` | documented |
| V2 | Web lookups carry only part numbers | part-finder agent | advisory |
| V3 | No pairing code, e-mail address or local path in a commit | pre-commit scan by hand; history scanned 2026-12-06 | advisory |
| V4 | Logs are sanitised; backups are written only to `~/easyeda-backups` with validated names | server | enforced |

## Scope
| ID | Rule | How | Level |
|---|---|---|---|
| C1 | Phase 1 is the PCB plugin only. Firmware writing, debugging and testing is phase 2, a separate plugin (`phase2-firmware/`) | release plan | process |

## Known holes in the guard rails (do not hide these)
1. **Advisory rules depend on Claude.** The evals measure some (`evals/`), not all, and the full eval run has not been done (cost approval pending).
2. **Additive tools are not gated** (placing parts, adding tracks): a wrong placement is undone by a checkpoint restore, which exists only if Claude took one.
3. **The hook matcher's anchoring** (prefix vs exact name) was not checked live; the hook script itself lets router status and cancel through either way.
4. **Headless runs** turn "ask" into "deny" (`benchmarks/eval.py` wraps the hook to test them).
5. **Other MCP clients** than Claude Code get no hooks: only the server-side rules apply (S2, S4, S5, S8, S10).
6. **EasyEDA's own router** cannot be locked or cancelled by the plugin (use FreeRouting).
7. The state file is plain JSON in the home folder: any local process of the same user can edit it (same limit as the pairing file).

## Added after the external review (2026-12-06)
| # | Rule | Where it is enforced | Test |
|---|---|---|---|
| S14 | `easyeda_pcb_import_changes` needs a fresh PCB checkpoint (it forces the import) | hook and server | `check.mjs` |
| S15 | Every server checkpoint gate checks the age (15 min schematic, 30 min PCB), that the file still exists and that it belongs to the open document, including `route_checked` with `checkpoint:false` | server | `check.mjs` |
| S16 | Export is refused when the schematic changed since the last PCB import (`schDirty`) | hook and server | `check.mjs` |
| S17 | A DRC or ERC result that reports problems but cannot be read is an error, never "clean" | extension | `handlers.test.mjs` |
| S18 | The command-line route is off by default | server | `cli-transport.test.mjs` |
| S19 | PostToolUse reminders are not counted as gates | `guardrails.test.mjs` | itself |
