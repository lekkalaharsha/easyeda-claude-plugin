// EDA-independent helpers: design calculators and compact part lists. No EasyEDA calls.
const need = (p, ...keys) => { for (const k of keys) if (!Number.isFinite(p[k])) throw new Error(`calculation needs a number for ${k}`); return p; };
const round = (v, n = 3) => Math.round(v * 10 ** n) / 10 ** n;

const CALCS = {
  // IPC-2221 (older and more conservative than IPC-2152 for most outer traces): I = k * dT^0.44 * A^0.725, A in mil^2.
  track_width(p) {
    const { current_a, rise_c = 10, copper_oz = 1, inner = false } = need(p, 'current_a');
    const area = (current_a / ((inner ? 0.024 : 0.048) * rise_c ** 0.44)) ** (1 / 0.725);
    return { width_mm: round((area / (copper_oz * 1.378)) * 0.0254), basis: 'IPC-2221', rise_c, copper_oz, inner };
  },
  ldo(p) {
    const { vin, vout, current_a, theta_ja, ambient_c = 25, tj_max_c = 125 } = need(p, 'vin', 'vout', 'current_a', 'theta_ja');
    if (vin <= vout) throw new Error('vin must be above vout for a linear regulator');
    const power = (vin - vout) * current_a;
    const tj = ambient_c + power * theta_ja;
    return { power_w: round(power), junction_c: round(tj, 1), ok: tj <= tj_max_c, tj_max_c, note: 'theta_ja from the datasheet for your copper area' };
  },
  crystal_caps(p) {
    const { load_pf, stray_pf = 4 } = need(p, 'load_pf');
    return { cap_pf: round(2 * (load_pf - stray_pf), 1), note: 'each capacitor; pick the nearest C0G value' };
  },
  feedback_divider(p) {
    const { vref, r_top, r_bottom } = need(p, 'vref', 'r_top', 'r_bottom');
    return { vout: round(vref * (1 + r_top / r_bottom)) };
  },
  // IPC-2141 surface microstrip; a first estimate (use the fab's stack-up calculator before ordering).
  microstrip(p) {
    const { width_mm: w, height_mm: h, er = 4.4, thickness_mm: t = 0.035 } = need(p, 'width_mm', 'height_mm');
    return { z0_ohm: round((87 / Math.sqrt(er + 1.41)) * Math.log((5.98 * h) / (0.8 * w + t)), 1), basis: 'IPC-2141 microstrip', er, valid: w / h > 0.1 && w / h < 2 };
  },
  diff_pair(p) {
    need(p, 'gap_mm');
    const one = CALCS.microstrip(p);
    return { zdiff_ohm: round(2 * one.z0_ohm * (1 - 0.48 * Math.exp((-0.96 * p.gap_mm) / p.height_mm)), 1), z0_ohm: one.z0_ohm, basis: 'IPC-2141 edge-coupled microstrip', valid: one.valid };
  },
  // A via barrel is a copper tube: IPC-2221 (external constant, as common via calculators use) on its ring cross-section, plus its
  // resistance over the board thickness. A first estimate; several vias in parallel share the current.
  via_current(p) {
    const { drill_mm, plating_um = 25, rise_c = 10, board_mm = 1.6 } = need(p, 'drill_mm');
    const t = plating_um / 1000, area_mm2 = Math.PI * (drill_mm + t) * t, area_mil2 = area_mm2 / 0.0254 ** 2;
    const current = 0.048 * rise_c ** 0.44 * area_mil2 ** 0.725;
    const r_mohm = ((1.72e-8 * (board_mm / 1000)) / (area_mm2 / 1e6)) * 1000;
    return { current_a: round(current, 2), resistance_mohm: round(r_mohm, 2), basis: 'IPC-2221 on the barrel ring', rise_c, plating_um, board_mm, note: 'per via; use several vias for high current' };
  },
  // Conduction loss of a MOSFET that is fully on. RDS(on) rises with temperature: about 1.5x at 100-125 C for most silicon parts.
  mosfet_thermal(p) {
    const { rds_on_mohm, current_a, theta_ja, ambient_c = 25, tj_max_c = 150, duty = 1, hot_factor = 1.5 } = need(p, 'rds_on_mohm', 'current_a', 'theta_ja');
    if (!(duty > 0 && duty <= 1)) throw new Error('duty is a fraction from 0 to 1');
    const power = current_a ** 2 * (rds_on_mohm / 1000) * hot_factor * duty;
    const tj = ambient_c + power * theta_ja;
    return { power_w: round(power), junction_c: round(tj, 1), ok: tj <= tj_max_c, tj_max_c, hot_factor, note: 'conduction loss only (no switching loss); RDS(on) and theta_ja from the datasheet' };
  },
  led_resistor(p) {
    const { supply_v, vf, current_ma } = need(p, 'supply_v', 'vf', 'current_ma');
    if (supply_v <= vf) throw new Error('supply_v must be above the LED forward voltage');
    return { ohms: round((supply_v - vf) / (current_ma / 1000), 1) };
  },
};
export const CALC_TYPES = Object.keys(CALCS);
export function calc(type, params = {}) {
  if (!CALCS[type]) throw new Error(`unknown calculation "${type}". Known: ${CALC_TYPES.join(', ')}`);
  return CALCS[type](params);
}

const natural = (a, b) => a.localeCompare(b, 'en', { numeric: true });

/** Parts only, short fields, filtered and paged: the raw list was 127-139k characters on a 69-part board. */
export function compactParts(raw, { filter, limit = 200, offset = 0 } = {}) {
  const all = raw.filter(c => c.componentType === 'part' && c.designator);
  const seen = new Map();
  for (const c of all) seen.set(c.designator, (seen.get(c.designator) ?? new Set()).add(c.supplierId ?? ''));
  const duplicates = [...seen].filter(([, ids]) => ids.size > 1).map(([d]) => d).sort(natural);
  const wanted = String(filter ?? '').split(',').map(s => s.trim()).filter(Boolean);
  const match = c => !wanted.length || wanted.some(w => /\d/.test(w) ? c.designator === w : c.designator.replace(/\d.*$/, '') === w);
  const hits = all.filter(match).sort((a, b) => natural(a.designator, b.designator));
  const parts = hits.slice(offset, offset + limit).map(c => ({
    designator: c.designator, value: c.otherProperty?.Value, mpn: c.manufacturerId, lcsc: c.supplierId,
    footprint: c.footprint?.name ?? c.footprint, primitiveId: c.primitiveId, x: c.x, y: c.y,
    ...(c.addIntoBom === false ? { addIntoBom: false } : {}),
  }));
  return { total: hits.length, parts, ...(offset + limit < hits.length ? { next: offset + limit } : {}), ...(duplicates.length ? { duplicateDesignators: duplicates } : {}) };
}
