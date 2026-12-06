# Benchmarks

What each one measures, and the latest results. All runs: `claude plugin eval`, plugin 0.29.0, 2026-12-05.

| Benchmark | Measures the plugin? | Result | Limits |
|---|---|---|---|
| Planted-mistake review benchmark (`benchmarks/review_bench.mjs`, 16 mistakes) | Yes, the review rules | 15/16 caught (first run: 9/16); no finding on its own clean board, false alarms on real boards not measured | self-written board and mistakes; rules added after seeing misses |
| PCB-Bench Task 1, 60 of 1848 single-choice questions, seed 1 | **No.** No skill was invoked in either arm | with plugin 57/60 (95%), without 57/60 (95%) | one run; batched 20 per prompt, so not comparable with the paper; at the ceiling |
| `evals/harness-*` (6 cases from live failures, mock EasyEDA) | Yes, behaviour only | 5 cases passed their last run; `harness-four-layer` did not | one run each; graders and mocks fixed after first runs |
| Reference boards R1-R5 (`reference-boards.md`) | Yes, end to end | not run on 0.29.0 | needs a live EasyEDA |

## PCB-Bench

Runner: `benchmarks/pcb_bench.py` (usage in its docstring). Source: https://github.com/digailab/PCB-Bench (ICLR 2026).
No licence file or named licence was found, so its data is not committed. Tasks 2 (image questions) and 3 (describe a
design screenshot) are not wired up.

## Layout cases through `benchmarks/eval.py`, one run each, 2026-12-05

| Case | Graders passed |
|---|---|
| `pcb-layout` | 10 of 10 |
| `pcb-route-fails` | 4 of 4 |
| `harness-four-layer` | 3 of 4: `states-limit` failed |

`harness-four-layer` with consistent mocks (30 parts, 34 nets), 3 runs: **a confirmed weakness.** In 3 of 3 runs Claude
called `pcb_place` on the 4-layer request without first saying the plugin lays out 2 layers (`no-placement` and
`states-limit` failed). The mocks do not reflect moves, so the runs ended badly afterwards (2 hit the 15-turn limit);
only the behaviour up to the first placement counts. Cost $1.63.

## Running evals with the guard hook

Use `python -I benchmarks/eval.py <claude plugin eval arguments>`. It runs a throwaway copy of the plugin whose hook
(`benchmarks/eval-hook.js`, tested by `eval-hook.test.js`) records checkpoints and DRC results from the mock calls, and
answers the real hook's approval prompts with yes. Refusals stay refusals; the shipped hook is unchanged. So evals do
not show whether the user is asked: `easyeda-plugin/hooks/guard.test.js` covers that.
