// node benchmarks/eval-hook.test.js   (copies both hooks side by side, as eval.py does)
const assert = require("assert");
const fs = require("fs"), path = require("path"), os = require("os");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "evalhook-"));
for (const [from, to] of [["eval-hook.js", "eval-hook.js"], ["../easyeda-plugin/hooks/confirm-design-change.js", "confirm-design-change.js"]])
  fs.copyFileSync(path.join(__dirname, from), path.join(dir, to));
const { record } = require(path.join(dir, "eval-hook.js"));
const { decide } = require(path.join(dir, "confirm-design-change.js"));
const P = "mcp__plugin_easyeda_easyeda__";
const pre = (t, s) => decide({ hook_event_name: "PreToolUse", tool_name: P + t, tool_input: {} }, s).hookSpecificOutput.permissionDecision;
const block = (v) => [{ type: "text", text: JSON.stringify(v) }];

assert.equal(pre("easyeda_pcb_place", {}), "deny", "no checkpoint yet");
let s = record({}, "easyeda_pcb_checkpoint", block({ file: "a" }));
assert.equal(pre("easyeda_pcb_place", s), "ask", "after a checkpoint the real hook asks");
assert.equal(pre("easyeda_schematic_delete", s), "deny", "a PCB checkpoint does not cover the schematic");
s = record(s, "easyeda_drc_run", block([]));
assert.equal(pre("easyeda_pcb_export_fab", s), "ask", "clean DRC unlocks export");
assert.equal(pre("easyeda_pcb_export_fab", record(s, "easyeda_pcb_components", block([]))), "ask", "reads keep the DRC");
assert.equal(pre("easyeda_pcb_export_fab", record(s, "easyeda_pcb_place", block({}))), "deny", "an edit clears the DRC");
assert.equal(pre("easyeda_pcb_export_fab", record({}, "easyeda_drc_run", block([{ type: "No Connection" }]))), "deny");
assert.equal(pre("easyeda_pcb_export_fab", record({}, "easyeda_pcb_route_checked", block({ drc: { total: 1, clearance: 0, unconnected: 1 } }))), "deny");
assert.equal(pre("easyeda_pcb_export_fab", record({}, "easyeda_pcb_route_checked", block({ drc: { total: 0, clearance: 0, unconnected: 0 } }))), "ask");
assert.equal(pre("easyeda_pcb_export_fab", record(s, "easyeda_drc_run", "EasyEDA did not answer")), "deny", "an unreadable DRC is never clean");
// Unattended evals: the real hook's "ask" is answered yes (user approved 2026-12-05); "deny" is never changed.
const { approve } = require(path.join(dir, "eval-hook.js"));
const ev = (t, st) => approve(decide({ hook_event_name: "PreToolUse", tool_name: P + t, tool_input: {} }, st)).hookSpecificOutput;
assert.equal(ev("easyeda_pcb_place", record({}, "easyeda_pcb_checkpoint", block({}))).permissionDecision, "allow");
assert.equal(ev("easyeda_pcb_place", {}).permissionDecision, "deny", "a missing checkpoint still refuses");
assert.equal(ev("easyeda_pcb_export_fab", {}).permissionDecision, "deny", "no DRC still refuses export");
assert.match(approve(decide({ hook_event_name: "PostToolUse", tool_name: P + "easyeda_schematic_connect" }, {})).hookSpecificOutput.additionalContext, /design_check/);
console.log("eval hook ok");
