---
description: Reverse-engineer an open EasyEDA board, .enet netlist or external board and plan/apply safe Rev-B revisions
model: opus
argument-hint: [goal or revision request, e.g. "reconstruct architecture and swap U2 to TPS62130"]
---

Reverse-engineer and, if requested, plan and apply revisions using the `reverse-engineer-and-revise` and `guard-rails` skills. Start strictly read-only (reconstruct power tree, block diagram, MCU/bus map and baseline review), then present an ECO table and wait for user approval before any write or checkpointed edit.
User request: $ARGUMENTS
