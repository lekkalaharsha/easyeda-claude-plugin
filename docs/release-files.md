# What is released, what stays in our system, what is never committed

Three groups. The machine-readable source is `scripts/release-manifest.json`; `node scripts/release-files.mjs` fails when a tracked file is on neither list, and CI runs it. `.gitignore` covers group 3, `.gitattributes` (`export-ignore`) keeps group 2 out of release archives.

## 1. Released (public repository, Apache-2.0): 319 files
| What | Where |
|---|---|
| Legal and community | `LICENSE`, `NOTICE`, `README.md`, `CHANGELOG.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `PRIVACY.md`, `.github/` (workflows, issue and PR templates) |
| The plugin | `easyeda-plugin/` (skills, agents, commands, hooks, built server bundle `server/index.mjs`, `server/cli-handlers.js`, `.mcp.json`, evals and mocks) and `.claude-plugin/marketplace.json` |
| The MCP server source and tests | `server/` |
| The EasyEDA extension source and tests | `extension/` |
| Tooling | `scripts/` (pre-commit check, release file check), `benchmarks/` (review benchmark, held-out runner that downloads boards at run time, eval harness) |
| Public docs | `docs/` except the internal files below: `threat-model.md`, `guardrails.md`, `gaps.md`, `review-rules.md`, `heldout.md`, `benchmarks.md`, `roadmap.md`, `smoke-test.md`, `test-plan.md`, `autonomy.md`, `FEATURES.md`, `test-results/`, this file |

## 2. Stays in our system (tracked in the private repository, left out of the public one): 43 files
| File or folder | Why |
|---|---|
| `TASK.md`, `PLAN.md` | day-to-day working notes; the public backlog is `docs/gaps.md` and `docs/roadmap.md` |
| `phase2-firmware/` | phase 2, not shipped |
| `.claude/` | project-only skills (`sdlc`, `improve-harness`) and the harness library |
| `docs/private-h7-plan.md`, `docs/private-revB.md`, `docs/designs.md` | your own boards and product plans |
| `docs/easyeda-org-survey.md`, `docs/landscape.md` | research notes with unconfirmed claims |
| `docs/external-review-prompt.md`, `docs/release-action-plan.md`, `docs/release-plan.md`, `docs/reference-boards.md` | internal process; reference boards are your acceptance suite |

Decision D3 is yours: move any of these to the public list by editing the manifest and `.gitattributes`.

## 3. Never committed (`.gitignore`)
`node_modules/`, built `*.eext`, `*.log`, `.env*`, `.claude/settings.local.json`, `reports/`, `research_notes/`, eval results, and anything that is somebody's design or a secret: `*.epcb`, `*.eprj*`, `*.enet`, `*.dsn`, `*.ses`, Gerbers and drills, `*.zip`, pairing code and token files. Checkpoints and router files are written to `~/easyeda-backups`, outside the repository.

## 4. One thing the lists cannot fix: history
The private repository already contains group 2 in its history, and the author field of every commit carries your e-mail. Going public therefore needs a **fresh public repository** built from the release files only (a squashed export, or `git filter-repo` on a copy), not a flip of this one to public:

1. `git archive --format=tar HEAD | tar -x -C ../public-export` (honours `export-ignore`, so group 2 stays out).
2. In that folder: `git init`, one commit with the author address you choose (D2), push to the public repository.
3. Run `node scripts/precommit-check.mjs` and a search for your own strings in the export before pushing.
