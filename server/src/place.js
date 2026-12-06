// Deterministic placement: Claude states the intent (this connector on the top edge, these small parts on the right side of that IC),
// this module computes the coordinates. Claude's own coordinate arithmetic caused overlaps and pads on the board edge (docs/gaps.md G13),
// so nothing here is guessed: rectangles are tested against each other and the board, and every part gets the nearest free spot.
//
// Units mm. Board: x from 0 to width, y from 0 down to -height (the plugin's convention, the same as easyeda_pcb_place).
// Part sizes are bounding boxes (they include silkscreen and connector bodies). The extension also reports where the middle of the box
// lies relative to the part origin (off_x_mm, off_y_mm, measured at rotation rot0; connectors often have their origin at the pads, not the
// middle); without it the box is assumed centred. Run easyeda_pcb_overlap_check after placing, it tests the real pads.

const STEP = 0.5;      // search grid, mm
const MAX_RADIUS = 60; // how far from the wanted spot a free place is searched, mm

// offset of the box middle from the part origin once the part is turned to `rotation` (it was measured at rot0)
const offset = (p, rotation) => {
  const a = (((rotation ?? 0) - (p.rot0 ?? 0)) * Math.PI) / 180, ox = p.off_x_mm ?? 0, oy = p.off_y_mm ?? 0;
  return { x: ox * Math.cos(a) - oy * Math.sin(a), y: ox * Math.sin(a) + oy * Math.cos(a) };
};
// w_mm and h_mm were measured at rot0, so the box is turned only by the difference between the wanted rotation and rot0
// any other angle: the box that holds the turned box (a 45 degree part needs more room, it is never treated as unturned)
const dims = (p, rotation) => {
  const turn = ((((rotation ?? 0) - (p.rot0 ?? 0)) % 180) + 180) % 180;
  if (turn < 1e-6 || Math.abs(turn - 180) < 1e-6) return { w: p.w_mm, h: p.h_mm };
  if (Math.abs(turn - 90) < 1e-6) return { w: p.h_mm, h: p.w_mm };
  const a = (turn * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  return { w: p.w_mm * c + p.h_mm * s, h: p.w_mm * s + p.h_mm * c };
};

// Turn a part so its body faces the board edge. The pads of a connector sit at the back, the mouth is on the far side of the body, so the vector
// from the pad centre to the middle of the box must point out of the board. Needs pad_x_mm/pad_y_mm (extension 0.45.0); returns undefined without
// them or when the box middle and the pads coincide (symmetrical part). rotation is counter-clockwise, y up: the convention of offset().
const OUT = { left: [-1, 0], right: [1, 0], top: [0, 1], bottom: [0, -1] };
export function facingRotation(p, edge) {
  const want = OUT[edge];
  if (!want || !Number.isFinite(p?.pad_x_mm) || !Number.isFinite(p?.pad_y_mm)) return undefined;
  const vx = (p.off_x_mm ?? 0) - p.pad_x_mm, vy = (p.off_y_mm ?? 0) - p.pad_y_mm;
  if (Math.hypot(vx, vy) < 1) return undefined;
  const rot0 = p.rot0 ?? 0;
  let best, bestDot = -Infinity;
  for (const turn of [0, 90, 180, 270]) {
    const a = (turn * Math.PI) / 180, rx = vx * Math.cos(a) - vy * Math.sin(a), ry = vx * Math.sin(a) + vy * Math.cos(a);
    const dot = (rx * want[0] + ry * want[1]) / Math.hypot(vx, vy);
    if (dot > bestDot + 1e-9) { bestDot = dot; best = turn; }
  }
  return (((rot0 + best) % 360) + 360) % 360;
}

// ring-ordered offsets, nearest first (computed once)
const OFFSETS = (() => {
  const n = Math.round(MAX_RADIUS / STEP), out = [];
  for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) out.push([i * STEP, j * STEP, Math.hypot(i, j)]);
  return out.sort((a, b) => a[2] - b[2]);
})();

const collide = (a, b, gap) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 + gap - 1e-9 && Math.abs(a.y - b.y) < (a.h + b.h) / 2 + gap - 1e-9;
const inside = (r, board, margin) => r.x - r.w / 2 >= margin - 1e-9 && r.x + r.w / 2 <= board.width_mm - margin + 1e-9 && r.y + r.h / 2 <= -margin + 1e-9 && r.y - r.h / 2 >= -(board.height_mm - margin) - 1e-9;

/** Nearest position to (x, y) where a w x h part fits inside the board and clears every placed rectangle, or undefined. */
export function nearestFree(x, y, w, h, placed, board, gap, margin) {
  for (const [dx, dy] of OFFSETS) {
    const r = { x: x + dx, y: y + dy, w, h };
    if (inside(r, board, margin) && !placed.some(q => collide(r, q, gap))) return r;
  }
  return undefined;
}

/**
 * input: {
 *   board: {width_mm, height_mm},
 *   parts: [{ref, w_mm, h_mm}],                      sizes from easyeda_pcb_feasibility's source (pcb_part_sizes)
 *   anchors: [{ref, x_mm?, y_mm?, edge?: 'top'|'bottom'|'left'|'right'|'centre', along?: 0..1, overhang_mm?, rotation?}],
 *   clusters: [{ref, near, side: 'left'|'right'|'top'|'bottom', rotation?}],   small part next to a placed part, on one side
 *   gap_mm?: 0.3, margin_mm?: 0.5
 * }
 * Returns {placements: [{part, x_mm, y_mm, rotation}], warnings: [...], unplaced: [ref]}. The placements go straight to easyeda_pcb_place.
 */
export function planPlacement(input) {
  const { board, parts = [], anchors = [], clusters = [], gap_mm: gap = 0.3, margin_mm: margin = 0.5 } = input ?? {};
  if (!board || !(board.width_mm > 0) || !(board.height_mm > 0)) throw new Error('board needs width_mm and height_mm');
  const size = new Map(parts.map(p => [p.ref, p]));
  const warnings = [], placed = [], done = new Map(), unplaced = [];
  const put = (ref, r, rotation) => { placed.push(r); done.set(ref, { ...r, rotation: rotation ?? 0 }); };

  for (let a of anchors) {
    const p = size.get(a.ref);
    if (!p) { warnings.push(`${a.ref}: no size known (not on the PCB yet?), not placed`); unplaced.push(a.ref); continue; }
    if (done.has(a.ref)) { warnings.push(`${a.ref}: placed twice in the plan, the first wins`); continue; }
    if (a.rotation === undefined && a.edge) { const r = facingRotation(p, a.edge); if (r !== undefined) a = { ...a, rotation: r, _auto: true }; }
    const { w, h } = dims(p, a.rotation), f = Math.min(1, Math.max(0, a.along ?? 0.5)), o = Math.max(0, a.overhang_mm ?? 0);
    const W = board.width_mm, H = board.height_mm;
    let x = a.x_mm, y = a.y_mm;
    if (a.edge === 'top') { y = o - h / 2; x = x ?? Math.min(W - w / 2 - margin, Math.max(w / 2 + margin, margin + f * (W - 2 * margin))); }
    else if (a.edge === 'bottom') { y = -H - o + h / 2; x = x ?? Math.min(W - w / 2 - margin, Math.max(w / 2 + margin, margin + f * (W - 2 * margin))); }
    else if (a.edge === 'left') { x = -o + w / 2; y = y ?? -Math.min(H - h / 2 - margin, Math.max(h / 2 + margin, margin + f * (H - 2 * margin))); }
    else if (a.edge === 'right') { x = W + o - w / 2; y = y ?? -Math.min(H - h / 2 - margin, Math.max(h / 2 + margin, margin + f * (H - 2 * margin))); }
    else if (a.edge === 'centre' || a.edge === 'center') { x = x ?? W / 2; y = y ?? -H / 2; }
    if (!Number.isFinite(x) || !Number.isFinite(y)) { warnings.push(`${a.ref}: give x_mm and y_mm, or an edge`); unplaced.push(a.ref); continue; }
    if (!a.edge && Number.isFinite(a.x_mm) && Number.isFinite(a.y_mm)) { const q = offset(p, a.rotation); x += q.x; y += q.y; }
    const r = { x, y, w, h };
    if (!o && !inside(r, board, 0)) warnings.push(`${a.ref}: its ${w} x ${h} mm box does not fit the board at that spot`);
    const hit = placed.find(q => collide(r, q, 0));
    if (hit) warnings.push(`${a.ref}: overlaps another anchor, move one of them`);
    if (a._auto) warnings.push(`${a.ref}: turned to ${a.rotation} degrees so its body faces the ${a.edge} edge (from its pad positions); check it in the preview`);
    put(a.ref, r, a.rotation);
  }

  const free = (ref, wantX, wantY, rotation, why) => {
    const p = size.get(ref);
    const { w, h } = dims(p, rotation);
    const r = nearestFree(wantX, wantY, w, h, placed, board, gap, margin);
    if (!r) { warnings.push(`${ref}: no free place on the board (${why}); the board is too small or too full`); unplaced.push(ref); return; }
    if (Math.hypot(r.x - wantX, r.y - wantY) > 6) warnings.push(`${ref}: the wanted spot (${why}) was taken, placed ${Math.round(Math.hypot(r.x - wantX, r.y - wantY))} mm away`);
    put(ref, r, rotation);
  };

  // the host pin a cluster part shares a net with (ground excluded), as a board position; needs pins (extension 0.46.0)
  const GROUND = /^(A|D|P|S)?GND\w*$|^VSS\w*$|^0V$/i;
  const sharedPin = (part, hostRef, host) => {
    const pp = size.get(part)?.pins, hp = size.get(hostRef)?.pins;
    if (!Array.isArray(pp) || !Array.isArray(hp)) return undefined;
    const nets = new Set(pp.map(q => q.net).filter(n => n && !GROUND.test(n)));
    const pin = hp.find(q => nets.has(q.net));
    if (!pin) return undefined;
    const hs = size.get(hostRef), a = (((host.rotation ?? 0) - (hs.rot0 ?? 0)) * Math.PI) / 180;
    const o = offset(hs, host.rotation), ox = host.x - o.x, oy = host.y - o.y; // host origin
    return { x: ox + pin.dx_mm * Math.cos(a) - pin.dy_mm * Math.sin(a), y: oy + pin.dx_mm * Math.sin(a) + pin.dy_mm * Math.cos(a), pin: pin.n };
  };

  for (const c of clusters) {
    const p = size.get(c.ref), host = done.get(c.near);
    if (!p) { warnings.push(`${c.ref}: no size known, not placed`); unplaced.push(c.ref); continue; }
    if (done.has(c.ref)) { warnings.push(`${c.ref}: placed twice in the plan, the first wins`); continue; }
    if (!host) { warnings.push(`${c.ref}: ${c.near} is not placed (list it as an anchor or earlier cluster)`); unplaced.push(c.ref); continue; }
    const { w, h } = dims(p, c.rotation);
    const at = sharedPin(c.ref, c.near, host); // line up with the supply pin when it is known
    const wx = c.side === 'right' ? host.x + host.w / 2 + gap + w / 2 : c.side === 'left' ? host.x - host.w / 2 - gap - w / 2 : at ? at.x : host.x;
    const wy = c.side === 'top' ? host.y + host.h / 2 + gap + h / 2 : c.side === 'bottom' ? host.y - host.h / 2 - gap - h / 2 : at ? at.y : host.y;
    free(c.ref, wx, wy, c.rotation, `${c.side} of ${c.near}`);
  }

  // everything else: biggest first, around the middle of the board (the anchors sit on the edges)
  const rest = parts.filter(p => !done.has(p.ref) && !unplaced.includes(p.ref)).sort((a, b) => b.w_mm * b.h_mm - a.w_mm * a.h_mm);
  for (const p of rest) free(p.ref, board.width_mm / 2, -board.height_mm / 2, 0, 'no constraint');

  // the plan works on box middles; easyeda_pcb_place wants part origins
  const placements = [...done].map(([part, r]) => { const q = offset(size.get(part), r.rotation); return { part, x_mm: Math.round((r.x - q.x) * 1000) / 1000, y_mm: Math.round((r.y - q.y) * 1000) / 1000, rotation: r.rotation }; });
  return { placements, warnings, unplaced };
}
