# Contributing

Thanks for helping. The plugin is Apache-2.0; by contributing you license your work under the same terms.

## Ground rules
- **Say what was tested.** A change that was only read, not run, is labelled "not run live" in the commit and in `docs/gaps.md`.
- **Claims follow evidence.** Do not write "ready", "approved" or "replaces a designer" anywhere; the benchmarks in `docs/` say what is measured.
- **Safety first.** Anything that deletes or changes a design needs the checkpoint gate (`easyeda-plugin/hooks`). New tools are read-only unless there is a reason.
- **No private data** in commits: pairing codes, e-mail addresses, local paths, customer designs.

## Setup
```
cd extension && npm ci && npx tsc --noEmit && node --experimental-strip-types --no-warnings test/parse.test.ts && node test/handlers.test.mjs
cd server && npm ci && npm test        # also rebuilds easyeda-plugin/server/index.mjs: commit it with your change
node benchmarks/review_bench.mjs
```
Live testing needs EasyEDA Pro 4.1 desktop and the built `.eext` (`npm run build` in `extension/`).

Before every commit run `node scripts/precommit-check.mjs`: it stops private strings (pairing code, your e-mail, your user name) and a plugin/server version mismatch.
A change goes through: plan, design checks, build, test, review, commit, release. Run `cd server && npm test` before every commit and `node scripts/release-files.mjs` when you add files.

## What to work on
`docs/gaps.md` lists every known gap with a priority. `docs/release-action-plan.md` shows the order.
