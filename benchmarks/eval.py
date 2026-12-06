"""`claude plugin eval` for this plugin, with a guard hook that works under mocks.

Runs against a throwaway copy of easyeda-plugin/ whose hooks call benchmarks/eval-hook.js, because the shipped hook
reads state that only the real MCP server writes, and its approval prompts are answered yes (nobody is there; the
tools are mocks). Refusals stay refusals. All other arguments are passed to `claude plugin eval`.
Passes --trust-plugin (the copy is a new folder holding this repo's own code). Results land in
easyeda-plugin/<eval dir>/results/ as usual.

  python -I benchmarks/eval.py --case pcb-layout --ablation none --runs 1 --no-publish
"""
import json, pathlib, shutil, subprocess, sys, tempfile, time

ROOT = pathlib.Path(__file__).resolve().parent.parent
PLUGIN = ROOT / "easyeda-plugin"
args = sys.argv[1:]
# The copy is only for mocked runs: never let it drive a real server.
if any(a.startswith(("--allow-real-servers", "--mocks")) for a in args):
    sys.exit("eval.py runs mocked evals only; call `claude plugin eval easyeda-plugin` directly for real servers.")
eval_dir = args[args.index("--eval-dir") + 1] if "--eval-dir" in args else "evals"
if "--output-dir" not in args:
    args += ["--output-dir", str(PLUGIN / eval_dir / "results" / time.strftime("%Y-%m-%dT%H-%M-%S"))]

with tempfile.TemporaryDirectory(prefix="easyeda-eval-", ignore_cleanup_errors=True) as tmp:
    copy = pathlib.Path(tmp) / "easyeda-plugin"
    shutil.copytree(PLUGIN, copy, ignore=shutil.ignore_patterns("results"))
    shutil.copy(ROOT / "benchmarks" / "eval-hook.js", copy / "hooks" / "eval-hook.js")
    hooks = json.loads((copy / "hooks" / "hooks.json").read_text(encoding="utf-8"))["hooks"]
    run = [{"type": "command", "command": 'node "${CLAUDE_PLUGIN_ROOT}/hooks/eval-hook.js"'}]
    pre = [{**h, "hooks": run} for h in hooks["PreToolUse"]]
    post = [{"matcher": "mcp__plugin_easyeda_easyeda__.*", "hooks": run}]
    (copy / "hooks" / "hooks.json").write_text(json.dumps({"hooks": {"PreToolUse": pre, "PostToolUse": post}}), encoding="utf-8")
    exe = shutil.which("claude") or sys.exit("claude is not on PATH")
    sys.exit(subprocess.run([exe, "plugin", "eval", str(copy), "--trust-plugin", *args]).returncode)
