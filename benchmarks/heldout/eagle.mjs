// Reads an EagleCAD .sch (XML) into the {parts, nets} shape that reviewDesign() takes. No dependencies: the file is
// regular enough to read with a small tag scanner. Pins are written like the EasyEDA netlist: "U1-44 DEVICESET-PA11 Passive".
const attrs = tag => Object.fromEntries([...tag.matchAll(/([\w:.-]+)="([^"]*)"/g)].map(m => [m[1], m[2].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')]));
const tags = (xml, name) => [...xml.matchAll(new RegExp('<' + name + '(?=[\\s/>])([^>]*?)(/?)>', 'g'))].map(m => ({ ...attrs(m[1]), _at: m.index }));
const between = (xml, open, close) => { const a = xml.indexOf(open); if (a < 0) return ''; const b = xml.indexOf(close, a); return xml.slice(a, b < 0 ? undefined : b); };

export function readEagle(xml) {
  const libs = new Map(); // "lib|deviceset|device" -> { connects: Map("gate|pin" -> pad) }
  for (const lib of xml.match(/<library name="[^"]*">[\s\S]*?<\/library>/g) ?? []) {
    const libName = attrs(lib.match(/<library\b([^>]*)>/)[1]).name;
    for (const ds of lib.match(/<deviceset name="[^"]*"[\s\S]*?<\/deviceset>/g) ?? []) {
      const dsName = attrs(ds.match(/<deviceset\b([^>]*)>/)[1]).name;
      for (const dev of ds.match(/<device name="[^"]*"[\s\S]*?<\/device>/g) ?? []) {
        const devName = attrs(dev.match(/<device\b([^>]*)>/)[1]).name;
        const connects = new Map(tags(between(dev, '<connects>', '</connects>'), 'connect').map(c => [`${c.gate}|${c.pin}`, c.pad]));
        // supply symbols (GND, VBUS, 3V3) have no pads; they only name a net, so they are not parts
        libs.set(`${libName}|${dsName}|${devName}`, { connects, power: connects.size === 0 });
      }
    }
  }
  const parts = [], info = new Map();
  for (const p of tags(between(xml, '<parts>', '</parts>'), 'part')) {
    const lib = libs.get(`${p.library}|${p.deviceset}|${p.device ?? ''}`);
    // Eagle names unlabelled parts "U$12": give them a plain reference the review engine can read
    const ref = /^U\$(\d+)$/.test(p.name) ? `U${100 + Number(p.name.slice(2))}` : p.name;
    info.set(p.name, { ...p, ref, lib });
    if (lib?.power) continue;
    // Eagle keeps the package in the library; the device name alone is empty for default devices, so use deviceset + device
    parts.push({ designator: ref, name: p.value || p.deviceset, footprint: `${p.deviceset}${p.device ?? ''}`, otherProperty: { Value: p.value || p.deviceset, Deviceset: p.deviceset } });
  }
  const nets = {};
  for (const sheet of xml.match(/<sheet>[\s\S]*?<\/sheet>/g) ?? []) {
    for (const net of sheet.match(/<net name="[^"]*"[\s\S]*?<\/net>/g) ?? []) {
      const name = attrs(net.match(/<net\b([^>]*)>/)[1]).name;
      for (const r of tags(net, 'pinref')) {
        const part = info.get(r.part);
        if (!part || part.lib?.power) continue;
        const pad = part.lib?.connects.get(`${r.gate}|${r.pin}`) ?? r.pin;
        (nets[name] ??= []).push(`${part.ref}-${pad} ${part.deviceset}-${r.pin} Passive`);
      }
    }
  }
  for (const k of Object.keys(nets)) if (!nets[k].length) delete nets[k];
  return { parts, nets };
}
