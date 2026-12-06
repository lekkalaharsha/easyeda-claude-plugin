// Read an exported EasyEDA netlist (.enet, netlist type "JLCEDA", JSON) into the shape the review engine takes (task #86).
// No EasyEDA needed: review a design from a file. The format is described in EasyEDA's own review skill (references/netlist-format.md,
// Apache-2.0); this reader was written from that description. Unlike the live netlist it lists UNCONNECTED pins, which gives two more checks.
const SUPPLY = /^(?:A?D?VDD(?:IO|A)?\d?|VCC(?:IO)?\d?|VIO|VDDIO|VIN|V\+|VBAT|VBUS)$/i;
const GROUND = /^(?:[ADP]?GND\w*|VSS\w*|GROUND)$/i;
const ENABLE = /^(?:EN|ENABLE|SHDN|SHUTDOWN|CE)$/i;

/** text -> { netlist, parts, unconnected:[{ref,pin,name}], components } or throws a plain-language error. */
export function readEnet(text) {
  let j;
  try { j = JSON.parse(text); } catch { throw new Error('not an EasyEDA netlist file: it is not JSON (export the netlist with type JLCEDA, .enet)'); }
  if (!j || typeof j.components !== 'object' || j.components === null) throw new Error('not an EasyEDA .enet netlist: no components list (export it from EasyEDA with netlist type JLCEDA)');
  const parts = [], unconnected = [], nets = new Map();
  for (const c of Object.values(j.components)) {
    const p = c?.props ?? {};
    const ref = String(p.Designator ?? '').trim();
    if (!ref) continue;
    const device = String(p.DeviceName ?? p['Manufacturer Part'] ?? p['LCSC Part Name'] ?? '');
    const value = String(p.Value ?? p['LCSC Part Name'] ?? device);
    parts.push({ designator: ref, name: device || value, footprint: String(p.FootprintName ?? p['Supplier Footprint'] ?? p.Footprint ?? ''), manufacturerId: p['Manufacturer Part'] || undefined, supplierId: p['Supplier Part'] || undefined, otherProperty: { Value: value, 'LCSC Part Name': p['LCSC Part Name'] } });
    for (const [key, pin] of Object.entries(c.pinInfoMap ?? {})) {
      const number = String(pin?.number ?? key), name = String(pin?.name ?? '');
      if (!pin?.net) { unconnected.push({ ref, pin: number, name }); continue; }
      if (!nets.has(pin.net)) nets.set(pin.net, []);
      nets.get(pin.net).push(`${ref}-${number} ${device || ref}-${name} Passive`);
    }
  }
  return { netlist: { nets: [...nets].map(([net, pins]) => ({ net, pins })) }, parts, unconnected, components: parts.length };
}

/** Findings only a file with unconnected pins can give (official rules R002, R006, R015). */
export function unconnectedFindings(unconnected) {
  const out = [];
  const byPart = new Map();
  for (const u of unconnected) byPart.set(u.ref, [...(byPart.get(u.ref) ?? []), u]);
  for (const [ref, list] of byPart) {
    const power = list.filter(u => SUPPLY.test(u.name) || GROUND.test(u.name));
    for (const u of power) out.push({ severity: 'error', rule: 'unconnected-power-pin', where: `${ref}-${u.pin}`, message: `${ref} pin ${u.pin} (${u.name}) is a ${GROUND.test(u.name) ? 'ground' : 'supply'} pin with no net: the part is not powered through it.`, fix: 'Wire it to the rail or ground, or confirm the datasheet allows it to float.', evidence: { pin: `${ref}-${u.pin}`, name: u.name } });
    const enables = list.filter(u => ENABLE.test(u.name));
    for (const u of enables) out.push({ severity: 'warning', rule: 'enable-floating', where: `${ref}-${u.pin}`, message: `Enable pin ${u.pin} (${u.name}) of ${ref} has no net: it floats.`, fix: 'Tie it to the input rail (always on) or drive it from a signal, per the datasheet.', evidence: { pin: `${ref}-${u.pin}`, name: u.name } });
    const rest = list.filter(u => !power.includes(u) && !enables.includes(u));
    if (rest.length) out.push({ severity: 'info', rule: 'unconnected-pins', where: ref, message: `${ref} has ${rest.length} pin(s) with no net: ${rest.slice(0, 8).map(u => `${u.pin} ${u.name}`).join(', ')}${rest.length > 8 ? ', ...' : ''}.`, fix: 'Check each against the datasheet: no-connect pins are fine, unused inputs are not.', evidence: { pins: rest.map(u => `${ref}-${u.pin}`) } });
  }
  return out;
}
