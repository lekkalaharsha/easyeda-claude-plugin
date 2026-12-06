// EasyEDA guard hook. Claude Code sends the tool call as JSON on stdin.
// Reads the bridge state file (written by the MCP server) for the last checkpoint and DRC result.
// PreToolUse:  export  -> deny unless the last DRC had 0 errors (total, clearance and unconnected), else ask
//              schematic delete/modify -> deny unless a schematic checkpoint was made in the last 15 min, else ask
//              pcb delete/modify, place, move_component, auto_layout, auto_route (and route_checked without its own
//              checkpoint) -> deny unless a PCB checkpoint was made in the last 30 min, else ask
//              everything else matched (restore, design-rule restore) -> ask
// PostToolUse: after placing/wiring, remind Claude to run easyeda_design_check.
const { readFileSync } = require("fs");
const { join } = require("path");
const { homedir } = require("os");

const STATE_FILE = process.env.EASYEDA_STATE_FILE || join(homedir(), ".easyeda-bridge-state.json");
const CHECKPOINT_MAX_AGE_MS = 15 * 60 * 1000;
const PCB_CHECKPOINT_MAX_AGE_MS = 30 * 60 * 1000; // easyeda_pcb_route_checked refreshes it on every routing round

function decide({ hook_event_name, tool_name, tool_input }, state, now = Date.now()) {
  const tool = String(tool_name).split("__").pop();
  if (hook_event_name === "PostToolUse") {
    return { hookSpecificOutput: { hookEventName: "PostToolUse",
      additionalContext: `EasyEDA: ${tool} changed connectivity. Run easyeda_design_check (and easyeda_schematic_nets) before continuing.` } };
  }
  const out = (permissionDecision, permissionDecisionReason) =>
    ({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision, permissionDecisionReason } });
  const what = `${tool} ${JSON.stringify(tool_input ?? {})}`;

  // Looking at the router or stopping it must never wait for a checkpoint (the matcher may match the prefix "freeroute").
  // Opening another project throws away unsaved changes in the open one (EasyEDA's own warning): always the user's decision.
  if (tool === "easyeda_project_open") return out("ask", `Open another EasyEDA project? Unsaved changes in the project open now are LOST. Save first (easyeda_schematic_save, and Ctrl+S for the PCB). ${what}`);
  if (/^easyeda_pcb_freeroute_(status|cancel)$/.test(tool)) return out("allow", "router status and cancel are always allowed");
  // The matcher also matches the prefix "easyeda_pcb_place" of the read-only planner; it moves nothing, so it must not ask.
  if (tool === "easyeda_pcb_place_plan") return out("allow", "the placement planner is read-only");

  if (/export/.test(tool)) {
    const d = state.lastDrc;
    if (!d) return out("deny", "No DRC result recorded. Run easyeda_drc_run first; fab export needs a clean DRC.");
    // total too: error type names differ between EasyEDA versions, so the per-type counts alone could read 0.
    if (d.total || d.clearance || d.unconnected) return out("deny",
      `Last DRC (${d.at}) has ${d.total ?? "?"} errors (${d.unconnected} unconnected, ${d.clearance} other: spacing, netlist or rule). Fix them and re-run easyeda_drc_run before exporting.`);
    // The schematic was edited and not imported: the DRC judged an old board (the server sets schDirty and clears it on import).
    if (state.schDirty) return out("deny", "The schematic changed since the last PCB import. Run easyeda_pcb_import_changes, check the PCB, run easyeda_drc_run, then export.");
    // ponytail: a clean DRC followed by later edits still passes; compare timestamps with an edit log if that bites.
    return out("ask", `EasyEDA fab export (last DRC clean at ${d.at}): ${what}`);
  }
  if (/^easyeda_schematic_.*(delete|modify|replace)/.test(tool)) {
    const at = Date.parse(state.lastCheckpoint?.at ?? "");
    if (!(now - at < CHECKPOINT_MAX_AGE_MS)) return out("deny",
      "No EasyEDA checkpoint in the last 15 minutes. Call easyeda_checkpoint first (it is the undo), then retry.");
  }
  // Bulk PCB edits (move every part, auto-place, auto-route) are as hard to undo as a delete: same checkpoint rule.
  // route_checked takes its own checkpoint unless called with checkpoint: false.
  const bulkPcb = /^easyeda_pcb_(place|move_component|auto_layout|auto_route|clear_routing|set_layers|import_changes)$/.test(tool)
    || (tool === "easyeda_pcb_route_checked" && tool_input?.checkpoint === false);
  if (/^easyeda_pcb_.*(delete|modify)/.test(tool) || bulkPcb) {
    const at = Date.parse(state.lastPcbCheckpoint?.at ?? "");
    if (!(now - at < PCB_CHECKPOINT_MAX_AGE_MS)) return out("deny",
      "No PCB checkpoint in the last 30 minutes. Call easyeda_pcb_checkpoint first (it is the undo), then retry.");
  }
  return out("ask", `EasyEDA design change: ${what}`);
}

if (require.main === module) {
  let input = "";
  process.stdin.on("data", (c) => (input += c));
  process.stdin.on("end", () => {
    let state = {};
    try { state = JSON.parse(readFileSync(STATE_FILE, "utf8")); } catch {}
    console.log(JSON.stringify(decide(JSON.parse(input), state)));
  });
}
module.exports = { decide };
