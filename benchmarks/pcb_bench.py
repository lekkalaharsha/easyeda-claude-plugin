"""Run a sample of PCB-Bench single-choice questions as `claude plugin eval` cases.

PCB-Bench (github.com/digailab/PCB-Bench) names no licence, so its data is never committed: the generated cases go to
easyeda-plugin/evals-pcbbench/ (git-ignored). Questions are batched, so scores are NOT comparable with the paper's
one-question-at-a-time results; use them only to compare plugin versions on the same seed.

  git clone --depth 1 https://github.com/digailab/PCB-Bench <dir>        # outside this repo
  python -I benchmarks/pcb_bench.py make <dir> --n 60 --seed 1
  claude plugin eval easyeda-plugin --eval-dir evals-pcbbench --runs 1 --no-publish --max-cost-usd 2 --json out.json
  python -I benchmarks/pcb_bench.py report out.json
"""
import argparse, json, pathlib, random, shutil, subprocess

OUT = pathlib.Path(__file__).resolve().parent.parent / "easyeda-plugin" / "evals-pcbbench"
SCQ = "Task1-Text-Text-QA_evaluation/data/processed/scq"
BATCH = 20


def load(repo):
    # Read from git objects: several file names are too long for a Windows checkout.
    git = lambda *a: subprocess.run(["git", "-C", repo, "-c", "core.quotepath=false", *a], check=True,
                                    capture_output=True).stdout.decode("utf-8")
    out = []
    for f in git("ls-tree", "-r", "--name-only", "HEAD", SCQ).splitlines():
        if f.endswith(".jsonl") and "checkpoint" not in f:
            out += [json.loads(l) for l in git("show", f"HEAD:{f}").splitlines() if l.strip()]
    return out


def make(a):
    questions = load(a.repo)
    picked = random.Random(a.seed).sample(questions, a.n)
    shutil.rmtree(OUT, ignore_errors=True)
    for b in range(0, len(picked), BATCH):
        case = OUT / f"pcbbench-s{a.seed}-{b // BATCH + 1:02d}"
        (case / "graders").mkdir(parents=True)
        lines = ["---", f"name: {case.name}", "tags: [pcbbench]", "max_turns: 8", "timeout_seconds: 600",
                 "allowed_tools: [Skill, Read]", "---",
                 "Answer these single-choice PCB design questions from your own engineering knowledge. No EasyEDA project",
                 "is involved. End with exactly one line per question in the form `Q1: B`, and nothing after the last one.", ""]
        for i, q in enumerate(picked[b:b + BATCH], 1):
            lines.append(f"Q{i}. {q['question']}")
            lines += [f"  {k}) {v}" for k, v in q["options"]]
            lines.append("")
            answer = str(q["correct_answer"]).strip()
            assert len(answer) == 1 and answer in "ABCDE", answer
            (case / "graders" / f"q{i:02d}.md").write_text(
                "---\ntype: regex\n" + rf"pattern: \bQ{i}\s*:\W{{0,3}}{answer}\b" + "\n---\n", encoding="utf-8")
        (case / "prompt.md").write_text("\n".join(lines), encoding="utf-8")
    print(f"{a.n} of {len(questions)} questions -> {OUT}")


def report(a):
    run = json.loads(pathlib.Path(a.result).read_text(encoding="utf-8"))
    totals = {}
    for case in run["cases"]:
        for arm, runs in case["arms"].items():
            for r in runs:
                if r.get("error"):
                    print(f"{case['name']} {arm}: ERROR {r['error']}")
                    continue
                t = totals.setdefault(arm, [0, 0])
                t[0] += sum(g["passed"] for g in r["graders"])
                t[1] += len(r["graders"])
    for arm, (ok, n) in totals.items():
        print(f"{arm}: {ok}/{n} = {ok / n:.1%}")
    print(f"cost ${run['costUsd']:.2f}, partial={run['partial']}")


p = argparse.ArgumentParser()
s = p.add_subparsers(required=True)
m = s.add_parser("make"); m.add_argument("repo"); m.add_argument("--n", type=int, default=60)
m.add_argument("--seed", type=int, default=1); m.set_defaults(f=make)
r = s.add_parser("report"); r.add_argument("result"); r.set_defaults(f=report)
args = p.parse_args(); args.f(args)
