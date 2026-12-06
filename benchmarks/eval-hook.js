// Eval-only wrapper around the shipped guard hook. benchmarks/eval.py copies it into a THROWAWAY copy of the plugin;
// it is never part of the shipped plugin. Under mocks the MCP server does not run, so nothing records checkpoints or
// DRC results: this records them from the tool calls (as server/src/index.js does), in a per-session temp file, and
// then lets the real hook decide. Where the real hook would ASK the user, this answers yes: nobody is there during an
// eval and the tools are mocks. "deny" is passed through unchanged. Never install this in a plugin people use.
const { readFileSync, writeFileSync } = require("fs");
const { join } = require("path");
const { tmpdir } = require("os");
const { decide } = require("./confirm-design-change.js");

// Tools after which a recorded DRC is still valid (reads and the gate's own steps); any other call is a design edit.
const KEEPS_DRC = /(_run|_check|_components|_nets|_wires|_status|_info|_nearby|_sides|_feasibility|_rules|_spots|_image|_review|_plan|_generate|_part|_parts_verify|_pins|_device|_blocks|_checkpoint|_export_fab|_save)$/;
// replace_part changes the design (and is gated): the ending _part below is find_part, not replace_part
const NOT_KEEPS = /replace_part$/;

function drcOf(response) {
  // MCP responses arrive as content blocks or text; dig out the JSON the tool returned.
  const text = Array.isArray(response) ? response.map((b) => b.text ?? "").join("")
    : typeof response === "string" ? response : (response?.content?.map((b) => b.text ?? "").join("") ?? JSON.stringify(response));
  try { return JSON.parse(text); } catch { return undefined; }
}

/** State after a successful tool call. */
function record(state, tool, response, now = new Date().toISOString()) {
  const next = { ...state };
  if (tool === "easyeda_checkpoint") next.lastCheckpoint = { at: now };
  else if (tool === "easyeda_pcb_checkpoint") next.lastPcbCheckpoint = { at: now };
  else if (tool === "easyeda_drc_run") {
    const list = drcOf(response);
    if (Array.isArray(list)) {
      const unconnected = list.filter((v) => /connection/i.test(String(v?.type ?? ""))).length;
      next.lastDrc = { at: now, total: list.length, clearance: list.length - unconnected, unconnected };
    } else next.lastDrc = null;
  }
  else if (tool === "easyeda_pcb_route_checked") {
    next.lastPcbCheckpoint = { at: now };
    const d = drcOf(response)?.drc;
    next.lastDrc = d ? { at: now, ...d } : null;
  }
  else if ((NOT_KEEPS.test(tool) || !KEEPS_DRC.test(tool))) next.lastDrc = null;
  return next;
}

/** The eval's stand-in for the user: "ask" becomes "allow"; everything else is untouched. */
function approve(result) {
  const o = result.hookSpecificOutput;
  if (o?.permissionDecision !== "ask") return result;
  return { hookSpecificOutput: { ...o, permissionDecision: "allow", permissionDecisionReason: "eval: approval simulated" } };
}

if (require.main === module) {
  let input = "";
  process.stdin.on("data", (c) => (input += c));
  process.stdin.on("end", () => {
    const call = JSON.parse(input);
    const tool = String(call.tool_name).split("__").pop();
    const file = join(tmpdir(), `easyeda-eval-state-${String(call.session_id).replace(/\W/g, "")}.json`);
    let state = {};
    try { state = JSON.parse(readFileSync(file, "utf8")); } catch {}
    if (call.hook_event_name === "PostToolUse") {
      writeFileSync(file, JSON.stringify(record(state, tool, call.tool_response)));
      if (!/^easyeda_schematic_(place_block|connect|modify_placement)$/.test(tool)) return;
    }
    console.log(JSON.stringify(approve(decide(call, state))));
  });
}
module.exports = { record, approve };
