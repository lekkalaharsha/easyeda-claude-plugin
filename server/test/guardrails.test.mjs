// Guard-rail coverage: every tool that can change a design is either gated by the safety hook or consciously listed here as
// additive (it only adds things, and the checkpoint is the undo). A new write tool fails this test until someone decides which.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const root = new URL('../../easyeda-plugin/', import.meta.url);
const tools = JSON.parse(readFileSync(new URL('evals/mocks/easyeda/_tools.json', root), 'utf8')).tools;
const hooks = JSON.parse(readFileSync(new URL('hooks/hooks.json', root), 'utf8')).hooks;
const pre = new RegExp(`^${hooks.PreToolUse[0].matcher}$`), post = new RegExp(`^${hooks.PostToolUse[0].matcher}$`);
const full = n => `mcp__plugin_easyeda_easyeda__${n}`;

// Not gated on purpose. The reason is the rule: additive, shown on screen, undone by a checkpoint restore, or UI focus only.
const ADDITIVE = {
  easyeda_schematic_create_component: 'adds one part', easyeda_schematic_create_pin_net: 'adds a net stub', easyeda_schematic_create_wire: 'adds a wire',
  easyeda_schematic_create_net_flag: 'adds a flag', easyeda_schematic_add_label: 'adds a label', easyeda_schematic_add_note: 'adds a note',
  easyeda_schematic_place_parts: 'adds parts and wires', easyeda_schematic_place_block: 'adds parts and wires (a reminder to check follows)', easyeda_schematic_connect: 'adds wires (a reminder to check follows)', easyeda_schematic_save: 'saves what is already on screen',
  easyeda_pcb_create_board_outline: 'adds an outline',
  easyeda_pcb_create_pour: 'adds a copper area', easyeda_pcb_add_track: 'adds one track', easyeda_pcb_add_via: 'adds one via', easyeda_pcb_add_hole: 'adds one hole',
  easyeda_pcb_rebuild_pours: 'refills copper areas from their own outlines', easyeda_pcb_set_net_width: 'backs up the design rules first (restore tool)',
  easyeda_test_points: 'lists nets; with place it adds test points and their wires only',   easyeda_board_manifest: 'writes one JSON file under ~/easyeda-backups/manifests; the design is untouched', easyeda_bom_report: 'writes an HTML page and a snapshot under ~/easyeda-backups/reports; the design is untouched',
  easyeda_netlist_diff: 'writes one snapshot JSON under ~/easyeda-backups/netlists; the design is untouched',
  easyeda_open_document: 'changes which tab is in front, nothing else', easyeda_pcb_freeroute_cancel: 'stops the router; the board is untouched', easyeda_review_report: 'writes one HTML file under the backups folder; the design is not changed', easyeda_verify_fab_package: 'reads exported files and writes one HTML report under the backups folder; the design is not changed', easyeda_project_create: 'creates a new empty project; the open one is untouched', easyeda_pcb_net_report: 'reads tracks; may write one CSV under the backups folder', easyeda_pcb_define_groups: 'only adds pairs, classes and groups, needs a PCB checkpoint, dry run by default', easyeda_review_file: 'reads one .enet file and may write one HTML report; no design is touched',
};
const writes = tools.filter(t => !t.annotations?.readOnlyHint).map(t => t.name);
for (const name of writes) {
  const gated = pre.test(full(name)); // PostToolUse runs after the edit: a reminder, never a gate
  assert.ok(gated || ADDITIVE[name], `${name} changes things but is neither gated by the hook nor listed as additive: decide which`);
  assert.ok(!(gated && ADDITIVE[name]), `${name} is gated and also listed as additive: remove it from the list`);
}
for (const name of Object.keys(ADDITIVE)) assert.ok(tools.some(t => t.name === name), `${name} is listed as additive but is not a tool any more`);
for (const t of tools) if (t.annotations?.readOnlyHint) assert.ok(!/delete|modify|export|restore/.test(t.name), `${t.name} claims read-only but its name says it changes things`);
// the destructive and expensive ones are gated by name
for (const n of ['easyeda_pcb_import_changes', 'easyeda_project_open', 'easyeda_schematic_delete', 'easyeda_schematic_delete_all', 'easyeda_pcb_delete_objects', 'easyeda_pcb_delete_tracks', 'easyeda_restore_checkpoint', 'easyeda_pcb_restore_checkpoint',
  'easyeda_pcb_export_fab', 'easyeda_pcb_place', 'easyeda_pcb_route_checked', 'easyeda_pcb_auto_route', 'easyeda_pcb_freeroute', 'easyeda_pcb_clear_routing', 'easyeda_pcb_set_layers'])
  assert.ok(pre.test(full(n)), `${n} must be gated by the hook`);
// the checkpoint tools and the status calls must stay free: the hook demands a checkpoint, so it cannot also gate making one
for (const n of ['easyeda_checkpoint', 'easyeda_pcb_checkpoint', 'easyeda_bridge_status']) assert.ok(!pre.test(full(n)), `${n} must not be gated`);
console.log(`guardrails ok (${writes.length} write tools: ${writes.filter(n => !ADDITIVE[n]).length} gated, ${writes.filter(n => ADDITIVE[n]).length} additive)`);
