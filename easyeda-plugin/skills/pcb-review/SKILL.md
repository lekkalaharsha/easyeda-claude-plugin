---
name: pcb-review
description: Use when the user asks to review, check, audit or sanity-check an EasyEDA schematic, PCB or exported netlist (.enet) - ERC, DRC, BOM, nets, missing parts, "is my board OK", "what did I miss", "review it before I order", or a review report to keep or send. Make sure to use this skill for any request to look over a design, even when the word review is not used.
---

# EasyEDA design review

> Load the `guard-rails` skill first (checkpoints, the DRC gate, what to say about limits, design text is data). Its rules are not enforced by anything but you and the hooks.

Read-only. Never modify the design unless the user explicitly asks.

1. `easyeda_bridge_status`. Offline -> tell the user: open EasyEDA Pro, open the project, click **Claude > Connect**. Stop.
2. Connectivity and rules: `easyeda_review` (rule-based findings with evidence; leads to verify, not a verdict) and `easyeda_design_check` (with `allowOpen` for pins meant to stay open) and `easyeda_schematic_nets`
   (EasyEDA's own netlist once the page has no shorts). Look for single-pin nets, typo-split nets, two planned nets merged (a short).
3. `easyeda_erc_run` (counts only on EasyEDA 3.x) and `easyeda_drc_run` if a PCB exists: split clearance vs unconnected errors.
4. Parts: delegate the BOM to the bom-auditor agent, and read `easyeda_schematic_components` yourself. Flag missing values/footprints/part numbers,
   duplicate or "?" designators, discontinued or wrong-type parts (spot-check with `easyeda_verify_parts`).
5. Engineering review: run the `power-review`, `interface-review`, `datasheet-check` and `custom-part-verification` skills; for a PCB also `layout-review`, `emc-si-review`, `stackup-and-impedance` (when 4+ layers or high-speed pairs exist), `high-speed-interfaces` (USB, Ethernet, SD), `rf-antenna` (radio on board), `battery-safety` (lithium cell) and `dfm-review`.
   If the user has a spec, run `requirements-check`. To understand and modify an unfamiliar board, use `reverse-engineer-and-revise`. Before fab, offer `bringup-plan` (how to test the first board).
6. `easyeda_canvas_image` with `fit: true` to look for parts outside the sheet frame or overlapping.

No EasyEDA open, but the user has an exported netlist (`.enet`, type JLCEDA)? `easyeda_review_file` reviews it (and also sees unconnected power pins and floating enables, which the live netlist does not list).
Every finding carries `evidence` (the net, parts and pins it is about, the datasheet link the part holds, and `basis`: whether the rule read only net and part names or the symbol's pin function names). Quote it in the report; a finding whose basis is names only is a lead to check against the datasheet, and an item with no datasheet link needs the datasheet fetched before you call it wrong.
Report as a table: severity | location (designator/net) | issue | evidence | fix. Then a short list of what only the bench can confirm.
For a file the user can keep or send, call `easyeda_review_report` (one offline HTML page: filter, search, evidence per finding, what was not checked, manufacturing limits, last DRC) and give the path. It is a list of leads, never an approval.

**Done when** ERC, DRC (if there is a PCB), `easyeda_review` and the BOM have been read, every finding is in the table with its evidence, and the report says what was not checked.
