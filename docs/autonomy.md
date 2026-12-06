# How much Claude can run alone (phase 1, plugin 0.45.0)

"Full control" here means: Claude drives every stage through tools, and a person approves only the steps that cannot be undone. Each row says what is proven, not what is hoped.

| Stage | Tools | Claude alone? | Proof |
|---|---|---|---|
| New project, board, schematic, PCB | `easyeda_project_create`, `easyeda_project_open` (init) | create: yes. open: **asks**, it discards unsaved work | handler tests with a fake editor; **not yet run live** (needs a spare project) |
| Parts | `easyeda_find_part`, `easyeda_verify_parts` | yes | live 2026-12-06 (TLV62569 found, datasheet link) |
| Schematic | blocks, place parts, connect, labels | additive: yes. delete, modify, replace: checkpoint plus approval | live on the reference board |
| Checks | ERC, `easyeda_review`, review report | yes, read-only | live: ERC 0 errors, floating-pin warnings only |
| Feasibility, placement | `easyeda_pcb_feasibility`, place, overlap check | yes | live: 55x55 board "tight" |
| Routing | `easyeda_pcb_freeroute` (4+ layers) | yes, with checkpoint; edit lock while it runs | live: 0 unconnected, DRC clean |
| DRC, DFM | `easyeda_drc_run`, `easyeda_dfm_check` | yes | live: DRC clean, DFM 9 pass 0 fail |
| Export fab files | `easyeda_pcb_export_fab` | **only after a clean DRC following the last edit; asks** | blocked path tested; export itself not run live |
| Order | none | **no, a person orders** | by design |

## What stays human, and why
- Opening another project (loses unsaved work), restoring a checkpoint, exporting fab files, placing the order.
- Choosing parts for safety-critical or high-voltage functions, and signing off the board: the research found the best AI result building a whole board is 8.15% correct, so a person checks the result.

## Not proven yet
Creating a fresh project and running the whole chain in it (needs a spare project and your OK to open it), restore (L3-10), export (L3-20).
