---
description: Run a JLCPCB DFM/DFA manufacturing and order-handoff check on the open EasyEDA PCB
model: sonnet
argument-hint: [board options, e.g. "4 layers, 1 oz copper, 1.6 mm, JLC04161H-3313, single-side SMT"]
---

Run a full manufacturing and assembly check on the open EasyEDA PCB using the `dfm-review` skill (and `order-handoff` if the user asked to export fabrication files). Read-only unless the user explicitly asks to rebuild pours or export.
Order options from the user: $ARGUMENTS
