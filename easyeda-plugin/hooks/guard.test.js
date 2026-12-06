// node hooks/guard.test.js
const assert = require("assert");
const { decide } = require("./confirm-design-change.js");
const P = "mcp__plugin_easyeda_easyeda__";
const pre = (t, state, now) => decide({ hook_event_name: "PreToolUse", tool_name: P + t, tool_input: {} }, state, now).hookSpecificOutput.permissionDecision;
const now = Date.parse("2026-11-29T10:00:00Z");

assert.equal(pre("easyeda_pcb_export_fab", {}), "deny");
assert.equal(pre("easyeda_pcb_export_fab", { lastDrc: { clearance: 7, unconnected: 4 } }), "deny");
assert.equal(pre("easyeda_pcb_export_fab", { lastDrc: { clearance: 0, unconnected: 0 } }), "ask");
assert.equal(pre("easyeda_schematic_delete", {}, now), "deny");
assert.equal(pre("easyeda_schematic_delete", { lastCheckpoint: { at: "2026-11-29T09:30:00Z" } }, now), "deny");
assert.equal(pre("easyeda_schematic_modify_component", { lastCheckpoint: { at: "2026-11-29T09:55:00Z" } }, now), "ask");
assert.equal(pre("easyeda_schematic_replace_part", { lastCheckpoint: { at: "2026-11-29T09:55:00Z" } }, now), "ask", "replace is gated like modify");
assert.equal(pre("easyeda_schematic_replace_part", {}, now), "deny", "replace without a checkpoint is denied");
assert.equal(pre("easyeda_restore_checkpoint", {}, now), "ask");
assert.equal(pre("easyeda_pcb_export_fab", { lastDrc: { total: 2, clearance: 0, unconnected: 0 } }), "deny", "unknown error types still block export");
assert.equal(pre("easyeda_pcb_delete_tracks", {}, now), "deny", "pcb delete needs a PCB checkpoint");
assert.equal(pre("easyeda_pcb_delete_objects", { lastPcbCheckpoint: { at: "2026-11-29T09:20:00Z" } }, now), "deny", "40 min old is too old");
assert.equal(pre("easyeda_pcb_modify_track_width", { lastPcbCheckpoint: { at: "2026-11-29T09:45:00Z" } }, now), "ask");
assert.equal(pre("easyeda_pcb_delete_tracks", { lastCheckpoint: { at: "2026-11-29T09:59:00Z" } }, now), "deny", "a schematic checkpoint does not cover the PCB");
assert.equal(pre("easyeda_pcb_restore_checkpoint", {}, now), "ask");
assert.match(decide({ hook_event_name: "PostToolUse", tool_name: P + "easyeda_schematic_connect" }, {}).hookSpecificOutput.additionalContext, /design_check/);
for (const t of ["easyeda_pcb_place", "easyeda_pcb_move_component", "easyeda_pcb_auto_layout", "easyeda_pcb_auto_route", "easyeda_pcb_clear_routing", "easyeda_pcb_set_layers"]) {
  assert.equal(pre(t, {}, now), "deny", `${t} needs a PCB checkpoint`);
  assert.equal(pre(t, { lastPcbCheckpoint: { at: "2026-11-29T09:50:00Z" } }, now), "ask", `${t} asks with a checkpoint`);
}
const preIn = (t, input, state) => decide({ hook_event_name: "PreToolUse", tool_name: P + t, tool_input: input }, state, now).hookSpecificOutput.permissionDecision;
assert.equal(preIn("easyeda_pcb_route_checked", {}, {}), "ask", "route_checked takes its own checkpoint");
assert.equal(preIn("easyeda_pcb_fix_drc", {}, {}), "ask", "fix_drc takes its own checkpoint, the user still approves");
assert.equal(preIn("easyeda_pcb_route_checked", { checkpoint: false }, {}), "deny", "route_checked without checkpoint needs one");
assert.equal(pre("easyeda_pcb_export_fab", { lastDrc: null }), "deny", "a DRC cleared by a later edit blocks export");
assert.equal(preIn("easyeda_pcb_freeroute", {}, {}), "ask", "freeroute takes its own checkpoint and still asks");
assert.equal(preIn("easyeda_project_open", {}, {}), "ask", "opening another project always asks");
for (const t of ["easyeda_pcb_freeroute_status", "easyeda_pcb_freeroute_cancel", "easyeda_pcb_place_plan"]) assert.equal(preIn(t, {}, {}), "allow", `${t} is never held up`);
for (const t of ["easyeda_pcb_freeroute", "easyeda_pcb_clear_routing", "easyeda_pcb_set_layers"])
  assert.ok(new RegExp(`^(?:${JSON.parse(require("fs").readFileSync(require("path").join(__dirname, "hooks.json"), "utf8")).hooks.PreToolUse[0].matcher})$`).test(P + t), `${t} is gated`);
const matcher = new RegExp(`^(?:${JSON.parse(require("fs").readFileSync(require("path").join(__dirname, "hooks.json"), "utf8")).hooks.PreToolUse[0].matcher})$`);
for (const t of ["easyeda_pcb_place", "easyeda_pcb_auto_route", "easyeda_pcb_route_checked", "easyeda_pcb_delete_tracks", "easyeda_pcb_export_fab", "easyeda_restore_checkpoint"]) assert.ok(matcher.test(P + t), `matcher covers ${t}`);
for (const t of ["easyeda_pcb_components", "easyeda_drc_run", "easyeda_pcb_checkpoint"]) assert.ok(!matcher.test(P + t), `matcher skips read ${t}`);
console.log("guard ok");
