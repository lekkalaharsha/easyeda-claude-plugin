// EDA-independent engine: works only on a netlist ({nets:[{net,pins:["U1-3"]}]}) and a part list
// ([{designator,name,footprint,supplierId}]). No EasyEDA calls, so it is unit-testable and reusable by other EDA adapters.
// Every rule is a heuristic on NAMES (nets, parts, footprints): findings say what was seen and are meant to be checked,
// never to replace the datasheet. Rules that cannot decide say so (severity 'info') instead of guessing.

const partOf = pin => String(pin).slice(0, String(pin).lastIndexOf('-'));
const pinOf = pin => String(pin).slice(String(pin).lastIndexOf('-') + 1);
const prefix = d => (String(d).match(/^[A-Za-z]+/) ?? [''])[0].toUpperCase();
const fpName = f => (f && typeof f === 'object' ? f.name : f) ?? '';

const GND = /^(?:[ADP]?GND\w*|VSS\w*|GROUND)$/i;
// Supply rails by NAME: VBUS/VCC/VDD/VIN/VSYS/VBAT/AVDD/DVDD/VREF prefixes, BATT/BAT(+/-), or a voltage token (3V3, 3.3V, SYS_3.3V, +5, 1V8).
// Sense/enable/power-good nets that merely mention a rail are not rails.
// Switch, feedback, bootstrap and phase nodes of a regulator are named after its rail (SW_3V3, FB_3V3, BST_5V) but are not rails.
const NOT_RAIL = /SENSE(?!R)|ADC|DIV|_EN$|PG$|PGOOD|FB$|^(?:SW|FB|LX|PH|BST|BOOT)_|_(?:SW|LX|BST|BOOT)$/i;
export const isGround = n => GND.test(n);
export const isRail = n => !GND.test(n) && !NOT_RAIL.test(n)
  && (/^(?:VBUS|VBAT|VSYS|VIN|[ADPS]?V(?:CC|DD)|VREF\+?)/i.test(n) || /^BATT?\+?$/i.test(n) || /(?:^|_)\+?\d+(?:\.\d+)?V\d*(?:$|_)/i.test(n) || /^\+\d/.test(n));

/** Nominal voltage from a rail name, or undefined. 'BATT'/'VBAT' = one Li-ion cell range. */
export function railVoltage(name) {
  const dec = name.match(/(?:^|_|\+)(\d+\.\d+)V(?:$|_)/i); // 3.3V, 1.8V, SYS_3.3V
  if (dec) return Number(dec[1]);
  const m = name.match(/(\d+)V(\d+)?/i);
  if (m) return Number(`${m[1]}.${m[2] ?? 0}`);
  if (/VBUS|USB/i.test(name)) return 5;
  if (/BATT|VBAT|^BAT/i.test(name)) return { min: 3.0, max: 4.2, nominal: 3.7 };
  const p = name.match(/^\+?(\d+(?:\.\d+)?)V?$/i);
  return p ? Number(p[1]) : undefined;
}

/** Index the design once: part info, which nets each part touches, and pin->net maps. */
export function indexDesign(netlist, parts = []) {
  const info = new Map(parts.map(p => [String(p.designator), { ...p, text: `${p.name ?? ''} ${fpName(p.footprint)} ${p.manufacturerId ?? ''}`, kind: prefix(p.designator) }]));
  const nets = (netlist?.nets ?? []).map(n => ({ net: n.net, pins: n.pins.map(p => String(p).split(' ')[0]) }));
  const byPart = new Map(); // designator -> Map(pin -> net)
  const byNet = new Map(); // net -> {pins, parts:Set}
  for (const n of nets) {
    byNet.set(n.net, { pins: n.pins, parts: new Set(n.pins.map(partOf)) });
    for (const p of n.pins) {
      const d = partOf(p);
      if (!byPart.has(d)) byPart.set(d, new Map());
      byPart.get(d).set(pinOf(p), n.net);
    }
  }
  const kindOf = d => info.get(d)?.kind ?? prefix(d);
  // Rails by CONNECTION, not only by name: a net that feeds an IC supply pin (VDD, VCC, VIO...) is a rail even when it is
  // called VSENSOR or N$12. Pin names come from the netlist form "U1-24 PART-NAME Passive".
  const SUPPLY_PIN = /^(?:A?D?VDD(?:IO|A)?\d?|VCC(?:IO)?\d?|VIO|VDDIO|VIN|V\+|VS|VPP)$/i;
  const supplied = new Set();
  const pinName = new Map(); // "U2-30" -> "PA6": the function name the symbol gives the pin
  for (const n of netlist?.nets ?? []) for (const raw of n.pins) {
    const [ref, ...rest] = String(raw).split(' ');
    if (rest.length < 2) continue;
    const label = rest.slice(0, -1).join(' ');
    const name = label.slice(label.lastIndexOf('-') + 1);
    pinName.set(ref, name);
    if (['U', 'IC'].includes(kindOf(partOf(ref))) && SUPPLY_PIN.test(name)) supplied.add(n.net);
  }
  const isRailNet = n => !isGround(n) && !NOT_RAIL.test(n) && (isRail(n) || supplied.has(n));
  const partsOn = (net, kinds) => [...(byNet.get(net)?.parts ?? [])].filter(d => kinds.includes(kindOf(d)));
  /** Nets reached by the OTHER pin of a two-pin part (resistor, capacitor, LED) when one pin is on `net`. */
  const otherNets = (d, net) => [...(byPart.get(d) ?? [])].filter(([, n]) => n !== net).map(([, n]) => n);
  return { info, nets, byPart, byNet, kindOf, partsOn, otherNets, pinName, isRail: isRailNet, text: d => info.get(d)?.text ?? '' };
}

/** "20pF", "6.8 pF", "100nF", "1uF" -> picofarads; anything else -> undefined. */
function picofarads(v) {
  const m = String(v ?? '').match(/^\s*(\d+(?:\.\d+)?)\s*([pnuµ])F/i);
  return m ? Number(m[1]) * { p: 1, n: 1e3, u: 1e6, 'µ': 1e6 }[m[2].toLowerCase()] : undefined;
}

/** "5.1k", "4k7", "5.1kΩ", "10 k", "100R", "330" -> ohms; anything else -> undefined. */
export function ohms(v) {
  const rkm = String(v ?? '').trim().match(/^(\d+)([rRkKmM])(\d+)$/);
  if (rkm) return Math.round(Number(`${rkm[1]}.${rkm[3]}`) * { r: 1, k: 1e3, m: 1e6 }[rkm[2].toLowerCase()]);
  const m = String(v ?? '').match(/^\s*(\d+(?:\.\d+)?)\s*([kKM])?\s*(?:Ω|ohm|R)?\s*$/i);
  return m ? Math.round(Number(m[1]) * (m[2] ? (m[2].toUpperCase() === 'M' ? 1e6 : 1e3) : 1)) : undefined;
}

// Test-point parts by LCSC number: their names ("5019") and designators do not say "test point". C238131 = Keystone 5019, placed by easyeda_test_points.
export const TEST_POINT_LCSC = new Set(['C238131', 'C5199798']);
const RES = ['R', 'RN', 'RP'];
export const REG_RE = /AMS1117|LD1117|NCP1117|LM1117|AP2112|LDO|XC6206|ME6211|RT9013|TLV7\d+|LP5907|MCP170\d|HT73\d+|MIC52\d+|TPS[567]\w+|MP[12]\d{3}|SY80\w+|LM2596|TP4056|BQ2[45]\w+|buck|boost|DC-?DC/i;
// F-22: a regulator is also known by its pins: named VIN/IN and VOUT/OUT pins on two different rails (an unnamed or new part)
const IN_PIN = /^(?:VIN\d*|IN|VI)$/i, OUT_PIN = /^(?:VOUT\d*|OUT|VO)$/i;
export function regulatorPins(d, ref) {
  const pins = [...(d.byPart.get(ref) ?? new Map())];
  const ins = [...new Set(pins.filter(([pin]) => IN_PIN.test(d.pinName.get(`${ref}-${pin}`) ?? '')).map(([, n]) => n))];
  const outs = [...new Set(pins.filter(([pin]) => OUT_PIN.test(d.pinName.get(`${ref}-${pin}`) ?? '')).map(([, n]) => n))];
  return { vin: ins.find(n => d.isRail(n)), vout: outs.find(n => d.isRail(n) && !ins.includes(n)) };
}
export const isRegulator = (d, p) => REG_RE.test(p.text) || (['U', 'IC'].includes(p.kind) && (() => { const r = regulatorPins(d, p.designator); return !!(r.vin && r.vout); })());
// LDO dropout near rated current (typical values from the datasheets); unknown parts are not judged
// Only parts whose dropout is well known; a lower figure misses a few cases rather than raising false warnings.
export const LDO_DROPOUT = [[/AMS1117|LM1117|LD1117|NCP1117/i, 1.1], [/AP2112/i, 0.25], [/XC6206/i, 0.25], [/ME6211/i, 0.1], [/RT9013/i, 0.25], [/LP5907/i, 0.12], [/MCP170\d/i, 0.35]];
const ESD_RE = /TVS|ESD|USBLC|PRTR|SRV05|PESD|TPD\d|IP4\d|NUP\d|RCLAMP|SMBJ/i;

const F = (severity, rule, where, message, fix, evidence) => ({ severity, rule, where, message, fix, ...(evidence ? { evidence } : {}) });

/**
 * Part reads cover every schematic of the project but the netlist covers one (gap G29): when a designator names several parts, keep
 * the one the netlist labels agree with ("U2-30 STM32H743VIT6_C114409-PA6" names the part). Parts that cannot be told apart stay (and
 * are reported by the duplicate-designator rule). Returns {parts, dropped}.
 */
export function reconcileParts(parts, nets) {
  const labels = new Map(); // designator -> lower-case label text of its pins
  for (const n of nets ?? []) for (const raw of n.pins ?? []) {
    const [pin, ...rest] = String(raw).split(' ');
    const ref = partOf(pin);
    labels.set(ref, `${labels.get(ref) ?? ''} ${rest.slice(0, -1).join(' ')}`.toLowerCase());
  }
  const groups = new Map();
  for (const p of parts ?? []) groups.set(p.designator, [...(groups.get(p.designator) ?? []), p]);
  const keep = [], dropped = [];
  for (const [ref, list] of groups) {
    if (list.length < 2) { keep.push(...list); continue; }
    const text = labels.get(ref) ?? '';
    const agree = list.filter(p => [p.manufacturerId, p.supplierId, p.name].some(t => t && String(t).length > 2 && text.includes(String(t).toLowerCase())));
    if (agree.length === 1) { keep.push(agree[0]); dropped.push(...list.filter(p => p !== agree[0]).map(p => ({ designator: ref, supplierId: p.supplierId, name: p.name }))); }
    else keep.push(...list);
  }
  return { parts: keep, dropped };
}

/** Rule-based schematic review. Returns {findings, counts, checked, notChecked}. */
export function reviewDesign(netlist, parts) {
  const d = indexDesign(netlist, parts);
  const findings = [];
  const railNets = d.nets.filter(n => d.isRail(n.net));
  const gndNets = new Set(d.nets.filter(n => isGround(n.net)).map(n => n.net));
  const ics = [...d.info.values()].filter(p => ['U', 'IC'].includes(p.kind));

  // 1. Decoupling: every rail that feeds an IC supply pin (or IC when pin names are absent) needs capacitors to ground.
  const SUPPLY_FILTER = /^(?:A?D?VDD(?:IO|A)?\d?|VCC(?:IO)?\d?|VIO|VDDIO|VIN|V\+|VS|VPP)$/i;
  for (const r of railNets) {
    const icOn = d.partsOn(r.net, ['U', 'IC']).filter(u => {
      if (ESD_RE.test(d.text(u))) return false;
      const uPins = (d.byNet.get(r.net)?.pins ?? []).filter(p => partOf(p) === u);
      const named = uPins.map(p => d.pinName.get(p)).filter(Boolean);
      return !named.length || named.some(nm => SUPPLY_FILTER.test(nm));
    });
    if (!icOn.length) continue;
    const caps = d.partsOn(r.net, ['C']).filter(c => d.otherNets(c, r.net).some(n => gndNets.has(n)));
    if (!caps.length)
      findings.push(F('error', 'decoupling', r.net, `Rail ${r.net} feeds ${icOn.join(', ')} but has no capacitor to ground.`, 'Add 100 nF next to each IC power pin plus a bulk capacitor on the rail.', { ics: icOn }));
    else if (caps.length < icOn.length)
      findings.push(F('warning', 'decoupling', r.net, `Rail ${r.net} feeds ${icOn.length} ICs (${icOn.join(', ')}) but only ${caps.length} capacitor(s) to ground (${caps.join(', ')}).`, 'One 100 nF per IC power pin, placed at the pin; check multi-pin ICs have one per VDD pin.', { ics: icOn, caps }));
    else {
      // F-18: per supply pin, when the symbol names them (an MCU with four VDD pins on one rail needs four, not one)
      const supplyPins = (d.byNet.get(r.net)?.pins ?? []).filter(p => icOn.includes(partOf(p)) && SUPPLY_FILTER.test(d.pinName.get(p) ?? '') && !/^VIN$/i.test(d.pinName.get(p) ?? ''));
      if (supplyPins.length > caps.length)
        findings.push(F('info', 'decoupling-per-pin', r.net, `Rail ${r.net} reaches ${supplyPins.length} IC supply pins (${supplyPins.slice(0, 8).join(', ')}) but has ${caps.length} capacitor(s) to ground.`, 'Datasheets usually ask for one 100 nF per supply pin, at the pin; check the IC datasheet.', { supplyPins, caps }));
    }
  }

  // 2. I2C: pull-ups to a compatible rail on SDA/SCL, plus pull-up value and 5 V -> 3.3 V domain check.
  for (const n of d.nets) {
    if (!/(^|_)(SDA|SCL)\d*$/i.test(n.net) && !/^(SDA|SCL)_[A-Za-z0-9]+$/i.test(n.net) && !/I2C\d*_(SDA|SCL)/i.test(n.net)) continue;
    const pull = d.partsOn(n.net, RES).filter(r => d.otherNets(r, n.net).some(d.isRail));
    if (!pull.length)
      findings.push(F('warning', 'i2c-pullup', n.net, `I2C line ${n.net} has no resistor to a supply rail.`, 'Add a 2.2-10 k pull-up to the bus voltage (unless another device on the bus has it: say so).', { pins: n.pins }));
    else {
      if (pull.length > 2)
        findings.push(F('info', 'i2c-pullup', n.net, `I2C line ${n.net} has ${pull.length} pull-ups (${pull.join(', ')}); in parallel they may be too strong.`, 'Keep the parallel value above ~1 k.'));
      for (const r of pull) {
        const ohm = ohms(d.info.get(r)?.otherProperty?.Value ?? d.info.get(r)?.name);
        if (ohm !== undefined && (ohm < 800 || ohm > 47000))
          findings.push(F('warning', 'i2c-pullup-value', r, `${r} on I2C line ${n.net} is ${ohm} ohm (typical I2C pull-up is 1.5-10 k).`, 'Fit 2.2-10 k sized for bus capacitance and speed.'));
        const pullRail = d.otherNets(r, n.net).find(d.isRail);
        const rv = pullRail ? railVoltage(pullRail) : undefined;
        const non5vPart = d.partsOn(n.net, ['U', 'IC']).find(u => /ESP32|RP2040|NRF52/i.test(d.text(u)));
        if (typeof rv === 'number' && rv >= 4.5 && non5vPart)
          findings.push(F('error', 'domain-mismatch', n.net, `I2C line ${n.net} is pulled up to ${pullRail} (${rv} V) through ${r}, but ${non5vPart} is not 5 V-tolerant.`, 'Pull SDA/SCL up to 3.3 V or add a bidirectional I2C level shifter.'));
      }
    }
  }

  // 3. USB-C: 5.1 k pull-downs on CC1 and CC2 (unless a USB-PD / UCPD controller IC manages CC).
  const checkedCcRes = new Set();
  const checkCcValue = (ccNet, r) => {
    if (checkedCcRes.has(`${ccNet}|${r}`)) return;
    checkedCcRes.add(`${ccNet}|${r}`);
    const ohm = ohms(d.info.get(r)?.otherProperty?.Value ?? d.info.get(r)?.name);
    if (ohm !== undefined && d.otherNets(r, ccNet).some(o => gndNets.has(o)) && (ohm < 4800 || ohm > 5400))
      findings.push(F('error', 'usbc-cc-value', r, `${r} on ${ccNet} is ${ohm} ohm; a USB-C sink needs 5.1 k.`, 'Fit 5.1 k 1 % from the CC pin to GND.'));
  };
  for (const p of d.info.values()) {
    if (!/USB[-_ ]?C|TYPE[-_ ]?C/i.test(p.text)) continue;
    const pins = d.byPart.get(p.designator) ?? new Map();
    const ccNets = [...new Set([...pins].filter(([pin, n]) => /^[AB]5$/i.test(pin) || /^CC\d?$/i.test(pin) || /(^|_)CC\d?$|CC[12]/i.test(n)).map(([, n]) => n))];
    if (!ccNets.length) {
      findings.push(F('warning', 'usbc-cc', p.designator, `${p.designator} is a USB-C connector but no CC net was found.`, 'A USB-C sink needs 5.1 k from CC1 and from CC2 to GND, each on its own net; name the nets CC1 / CC2.'));
      continue;
    }
    if (ccNets.length < 2)
      findings.push(F('error', 'usbc-cc', p.designator, `Only one CC net (${ccNets[0]}): CC1 and CC2 look joined.`, 'CC1 and CC2 each need their own 5.1 k to GND; one shared resistor is wrong.'));
    for (const cc of ccNets) {
      const rs = d.partsOn(cc, RES).filter(r => d.otherNets(r, cc).some(n => gndNets.has(n)));
      const pdController = d.partsOn(cc, ['U', 'IC']).filter(u => !ESD_RE.test(d.text(u)));
      if (!rs.length && !pdController.length)
        findings.push(F('error', 'usbc-cc', cc, `${cc} has no resistor to GND.`, 'Add 5.1 k from this CC pin to GND (unless driven by a USB-PD controller) or a C-to-C charger will not supply 5 V.'));
      for (const r of rs) checkCcValue(cc, r);
    }
  }

  // 4. LEDs: a series resistor on one side (skip addressable RGB LEDs with DIN/DOUT).
  for (const p of d.info.values()) {
    if (!['D', 'LED'].includes(p.kind) || !/\bLED\b|LED[-_]?\d|\d{4}.*LED/i.test(p.text) || /WS281\d|SK6812|APA102/i.test(p.text)) continue;
    const nets = [...(d.byPart.get(p.designator)?.values() ?? [])];
    if (nets.length < 2 || nets.length > 3) continue;
    // Only the LED's own signal nets count: GND and rails carry many unrelated resistors.
    if (!nets.filter(n => !d.isRail(n) && !isGround(n)).some(n => d.partsOn(n, RES).length))
      findings.push(F('warning', 'led-resistor', p.designator, `LED ${p.designator} has no resistor on either pin's net.`, 'Add a series resistor: (Vsupply - Vf) / 2-10 mA.', { nets }));
  }

  // 5. MCU support circuits (name-based; family-aware for ESP32 classic/S3 vs C3/C6/H2 and STM32).
  for (const p of ics) {
    const nets = d.byPart.get(p.designator);
    if (!nets) continue;
    if (/ESP32/i.test(p.text)) {
      const en = [...nets.values()].find(n => /^(EN|CHIP_PU|RESET|RST)$/i.test(n));
      const hasPullup = en && d.partsOn(en, RES).some(r => d.otherNets(r, en).some(d.isRail) || !d.otherNets(r, en).length);
      const hasCap = en && d.partsOn(en, ['C']).some(c => d.otherNets(c, en).some(n => gndNets.has(n)) || !d.otherNets(c, en).length);
      if (!en) findings.push(F('warning', 'mcu-reset', p.designator, `${p.designator} (ESP32): no EN / reset net found.`, 'EN needs 10 k pull-up to 3V3 and about 1 uF to GND (RC delay), plus a reset button if wanted.'));
      else if (!hasPullup || !hasCap)
        findings.push(F('warning', 'mcu-reset', en, `ESP32 EN net ${en}: ${hasPullup ? '' : 'no pull-up resistor to 3V3'}${!hasPullup && !hasCap ? ' and ' : ''}${hasCap ? '' : 'no capacitor to GND'}.`, '10 k to 3V3 and 1 uF to GND on EN.'));
      const riscv = /ESP32[-_ ]?(?:C[236]|H2)/i.test(p.text);
      const bootRe = riscv ? /^(IO9|GPIO9|BOOT)$/i : /^(IO0|GPIO0|BOOT)$/i;
      const bootPinLabel = riscv ? 'IO9/GPIO9' : 'IO0';
      if (![...nets.values()].find(n => bootRe.test(n)))
        findings.push(F('info', 'mcu-boot', p.designator, `${p.designator}: no ${bootPinLabel}/BOOT net found.`, `${bootPinLabel} is the strapping boot pin (pull-up + button to GND for manual bootloader entry, if needed alongside native USB).`));
    }
    if (/STM32/i.test(p.text)) {
      const bootOnGnd = [...nets.entries()].some(([pin, n]) => /^BOOT0\b/i.test(d.pinName.get(`${p.designator}-${pin}`) ?? '') && gndNets.has(n));
      const b0 = [...nets.values()].find(n => /^(?:\w+_)?BOOT0$/i.test(n));
      if (!b0 && !bootOnGnd) findings.push(F('warning', 'mcu-boot', p.designator, `${p.designator} (STM32): no BOOT0 net.`, 'BOOT0 must be pulled to GND (10 k) or tied to GND for normal flash boot.'));
      else if (b0) {
        const rs = d.partsOn(b0, RES);
        if (!rs.length) findings.push(F('warning', 'mcu-boot', b0, 'BOOT0 has no resistor: it floats or is hard-wired.', '10 k to GND, jumper to 3V3.'));
        else if (!rs.some(r => d.otherNets(r, b0).some(n => gndNets.has(n)) || !d.otherNets(r, b0).length))
          findings.push(F('error', 'mcu-boot', b0, `BOOT0 resistor(s) (${rs.join(', ')}) do not connect to GND: MCU will boot into ROM bootloader instead of flash.`, 'Pull BOOT0 to GND (10 k) for normal boot.'));
      }
    }
  }

  // 6. Regulators and chargers need their input and output caps (datasheet values still to be checked).
  for (const p of ics) {
    if (!isRegulator(d, p)) continue;
    const partPins = d.byPart.get(p.designator) ?? new Map();
    const touching = [...new Set([...partPins.values()])].filter(d.isRail);
    for (const r of touching) {
      if (!d.partsOn(r, ['C']).length)
        findings.push(F('error', 'regulator-caps', r, `${p.designator} (${p.text.trim().split(' ')[0]}) touches ${r} but that rail has no capacitor.`, 'Datasheet input and output capacitor values are required for stability.'));
    }
  }

  // 6b. LDO dropout: the input rail must sit above the output by the dropout (rail voltages from the net names)
  for (const p of ics) {
    const drop = LDO_DROPOUT.find(([re]) => re.test(p.text))?.[1];
    if (drop === undefined) continue;
    let { vin, vout } = regulatorPins(d, p.designator);
    if (!vin || !vout) { // no pin names: the highest and lowest rail it touches
      const rails = [...new Set((d.byPart.get(p.designator) ?? new Map()).values())].filter(d.isRail).map(n => ({ n, v: railVoltage(n) })).filter(x => x.v !== undefined);
      const lo = v => (typeof v === 'object' ? v.min : v);
      rails.sort((a, b) => lo(b.v) - lo(a.v));
      if (rails.length >= 2) { vin = rails[0].n; vout = rails[rails.length - 1].n; }
    }
    const vi = vin ? railVoltage(vin) : undefined, vo = vout ? railVoltage(vout) : undefined;
    if (vi === undefined || typeof vo !== 'number') continue;
    const viMin = typeof vi === 'object' ? vi.min : vi;
    if (viMin - vo < drop)
      findings.push(F('warning', 'ldo-dropout', p.designator, `${p.designator} makes ${vout} (${vo} V) from ${vin} (${typeof vi === 'object' ? `${vi.min}-${vi.max}` : vi} V): ${Math.round((viMin - vo) * 100) / 100} V of headroom, below its dropout of about ${drop} V${typeof vi === 'object' ? ' when the battery runs down' : ''}.`, typeof vi === 'object' ? 'Use a lower-dropout LDO, a buck-boost, or accept that the output sags as the cell discharges.' : 'Use a lower-dropout regulator or a higher input voltage; check the dropout at your load current in the datasheet.', { vin, vout, dropout_v: drop }));
  }

  // 6c. Logic levels: a signal net joining an IC powered only from 5 V and an IC that is not 5 V-tolerant (I2C is rule 2)
  const supplyOf = ref => {
    const pins = [...(d.byPart.get(ref) ?? new Map())];
    const named = pins.filter(([pin]) => SUPPLY_FILTER.test(d.pinName.get(`${ref}-${pin}`) ?? ''));
    return [...new Set((named.length ? named : pins).map(([, n]) => n))].filter(d.isRail).map(railVoltage).filter(v => typeof v === 'number');
  };
  const NOT_5V = /ESP32|ESP8266|RP2040|RP2350|NRF5|CH32V|EFM32|SAMD/i;
  for (const n of d.nets) {
    if (d.isRail(n.net) || gndNets.has(n.net) || /(^|_)(SDA|SCL)\d*$|I2C/i.test(n.net)) continue;
    const onNet = d.partsOn(n.net, ['U', 'IC']);
    const fiveV = onNet.filter(u => { const v = supplyOf(u); return v.length && v.every(x => x >= 4.5); });
    const low = onNet.filter(u => NOT_5V.test(d.text(u)) && supplyOf(u).every(x => x < 4));
    if (fiveV.length && low.length && !d.partsOn(n.net, RES).length)
      findings.push(F('warning', 'logic-level', n.net, `${n.net} joins ${fiveV.join(', ')} (5 V supply) and ${low.join(', ')} (not 5 V-tolerant) with no resistor or level shifter.`, 'Check the 5 V part\'s output high level: add a level shifter or a divider, or run it from 3.3 V.', { fiveV, low }));
  }

  // 7. Connectors: USB external pins with no protection part on USB nets (or unwired in synthetic netlists).
  const protParts = [...d.info.values()].filter(p => ESD_RE.test(p.text));
  for (const p of d.info.values()) {
    if (!/USB[-_ ]?C|TYPE[-_ ]?C/i.test(p.text)) continue;
    const usbNets = new Set([...(d.byPart.get(p.designator)?.values() ?? [])].filter(n => !gndNets.has(n)));
    const hasUsbProt = protParts.some(tvs => {
      const tvsNets = [...(d.byPart.get(tvs.designator)?.values() ?? [])];
      return !tvsNets.length || tvsNets.some(n => usbNets.has(n) || /USB|VBUS|^D[+-]$/i.test(n));
    });
    if (!hasUsbProt)
      findings.push(F('info', 'esd', p.designator, 'No ESD/TVS part found on the USB nets.', 'Add a USB ESD array on D+/D- and consider a TVS on VBUS.'));
  }

  // 8. Crystal load capacitors: check values when CL is stated (skipping supply rails on active oscillators), and warn if a passive crystal has 0 caps.
  for (const x of d.info.values()) {
    if (!['X', 'Y'].includes(x.kind)) continue;
    const xNets = [...new Set(d.byPart.get(x.designator)?.values() ?? [])].filter(n => !gndNets.has(n) && !d.isRail(n));
    const isOsc = /OSC|MEMS|TCXO|SIT\d/i.test(x.text) || [...(d.byPart.get(x.designator)?.values() ?? [])].some(d.isRail);
    if (!isOsc && xNets.length >= 2 && !xNets.some(net => d.partsOn(net, ['C']).some(c => d.otherNets(c, net).some(n => gndNets.has(n)))))
      findings.push(F('warning', 'crystal-load', x.designator, `Crystal ${x.designator} has no load capacitors to ground on ${xNets.join(', ')}.`, 'Add C0G load capacitors (~2 x (CL - stray)) from each crystal pin to GND, unless the IC integrates internal load caps.'));
    const cl = parseFloat(x.otherProperty?.['Load Capacitance']);
    if (!(cl > 5)) continue;
    const [lo, hi] = [2 * (cl - 5), 2 * (cl - 2)];
    for (const net of xNets) {
      for (const c of d.partsOn(net, ['C'])) {
        const pf = picofarads(d.info.get(c)?.otherProperty?.Value ?? d.info.get(c)?.name);
        if (pf === undefined || !d.otherNets(c, net).some(n => gndNets.has(n)) || (pf >= lo && pf <= hi)) continue;
        findings.push(F('warning', 'crystal-load', c, `${c} on ${net} is ${pf} pF; for ${x.designator} (stated load ${cl} pF) expect about ${lo}-${hi} pF.`, 'Fit 2 x (CL - stray capacitance); confirm CL in the crystal datasheet.', { crystal: x.designator, loadPf: cl, fittedPf: pf }));
      }
    }
  }

  // 9. A transistor base/gate fed from an IC (through a series resistor, or directly to a MOSFET gate) with nothing holding it off during reset.
  const MOSFET_RE = /MOSFET|NMOS|PMOS|[NP]-CH|AO34\d\d|SI23\d\d|2N7002|BSS138|IRLML|FDN\d|DM[NP]\d/i;
  for (const n of d.nets) {
    if (gndNets.has(n.net) || d.isRail(n.net) || !d.partsOn(n.net, ['Q']).length) continue;
    const qs = d.partsOn(n.net, ['Q']);
    const rs = d.partsOn(n.net, RES);
    const directIc = d.partsOn(n.net, ['U', 'IC']);
    const isMosfetGate = qs.some(q => MOSFET_RE.test(d.text(q)) || (d.byNet.get(n.net)?.pins ?? []).some(p => partOf(p) === q && /^(G|GATE|B|BASE)$/i.test(d.pinName.get(p) ?? '')));
    if (directIc.length && !isMosfetGate) continue;
    const fromIc = (directIc.length > 0 && isMosfetGate) || (!directIc.length && rs.some(r => d.otherNets(r, n.net).some(o => !gndNets.has(o) && !d.isRail(o) && d.partsOn(o, ['U', 'IC']).length)));
    const held = rs.some(r => d.otherNets(r, n.net).some(o => gndNets.has(o) || d.isRail(o)));
    if (fromIc && !held)
      findings.push(F('warning', 'drive-pulldown', n.net, `${n.net} drives ${qs.join(', ')} from an IC with no resistor holding it off.`, 'Add about 10-100 k from the base or gate to GND (or to the source rail for a high-side P-MOSFET).', { resistors: rs }));
  }

  // 12. USB data lines on the wrong pin, judged from pin names (native netlist only: "U1-44 PART-PA11 Passive").
  for (const n of netlist?.nets ?? []) {
    const want = /(USB_?D(P|\+)|_DP)$|^D\+$/i.test(n.net) ? 'P' : /(USB_?D(M|N|-)|_D[MN])$|^D-$/i.test(n.net) ? 'M' : undefined;
    if (!want) continue;
    for (const raw of n.pins) {
      const [ref, ...rest] = String(raw).split(' ');
      if (rest.length < 2) continue;
      const label = rest.slice(0, -1).join(' ');
      const name = label.slice(label.lastIndexOf('-') + 1);
      const mcu = /STM32|GD32|AT32/i.test(`${label} ${d.text(partOf(ref))}`);
      // Pin names like "IO20/D+", "PA12/CANTX/USBDP", "USB_D-": judge by the function names, one token at a time.
      const tokens = name.split(/[\/,]/);
      const isP = tokens.some(t => /^(USB_?)?D(P|\+)\d?$/i.test(t)) || (mcu && tokens[0] === 'PA12');
      const isM = tokens.some(t => /^(USB_?)?D(M|N|-)\d?$/i.test(t)) || (mcu && tokens[0] === 'PA11');
      const is = isP && !isM ? 'P' : isM && !isP ? 'M' : undefined;
      if (is && is !== want) { findings.push(F('error', 'usb-swap', n.net, `${n.net} goes to pin ${name} of ${partOf(ref)} (${ref}): D+ and D- look swapped.`, 'Swap the two data nets at this part.', { pin: ref })); break; }
    }
  }

  // 14-28. Deterministic engineering rules (EasyEDA official catalogue R035, R029, R046, R034, R033, R037, R038, R032, R040, R041, R047, R007, R017, R019 + switcher/MOSFET checks).
  const GROUND_PIN = /^(?:[ADP]?GND\w*|VSS\w*|GROUND)$/i;
  const SUPPLY_NAME = /^(?:A?D?VDD(?:IO|A)?\d?|VCC(?:IO)?\d?|VIO|VDDIO)$/i;
  const pinsOf = (net, re, kinds = ['U', 'IC']) => (d.byNet.get(net)?.pins ?? []).filter(p => kinds.includes(d.kindOf(partOf(p))) && re.test(d.pinName.get(p) ?? ''));
  for (const [ref, pins] of d.byPart) { // R035: both pins of a two-pin part on one net
    if (!['R', 'C', 'L', 'LED'].includes(d.kindOf(ref)) || pins.size !== 2) continue;
    const nets = [...new Set(pins.values())];
    if (nets.length === 1) findings.push(F('error', 'shorted-part', ref, `${ref} has both pins on ${nets[0]}: it does nothing (the net is shorted through it).`, 'Check the wiring: one of the two pins should go to a different net.', { pins: [...pins.keys()].map(p => `${ref}-${p}`) }));
  }
  for (const n of d.nets) {
    if (isGround(n.net)) { // R029: a supply pin on a ground net
      const bad = pinsOf(n.net, SUPPLY_NAME);
      if (bad.length) findings.push(F('error', 'power-ground-conflict', n.net, `Supply pin(s) ${bad.join(', ')} sit on ground net ${n.net}.`, 'Move the supply pin(s) to the rail.', { pins: bad }));
    } else if (d.isRail(n.net)) { // R029: a ground pin on a power net
      const bad = pinsOf(n.net, GROUND_PIN);
      if (bad.length) findings.push(F('error', 'power-ground-conflict', n.net, `Ground pin(s) ${bad.join(', ')} sit on power net ${n.net}.`, 'Move the ground pin(s) to GND.', { pins: bad }));
    }
    for (const p of pinsOf(n.net, /^(?:[~!\/]?N?RE?SE?T|N?RST|RE?SE?T_?N|RST_?N|NRESET)$/i)) { // R046: reset hard-wired
      const pinNm = d.pinName.get(p) ?? '';
      const activeLow = /^[~!\/nN]|[_#]N$|#$|^NRST$|^NRESET$/i.test(pinNm);
      if (isGround(n.net)) findings.push(F(activeLow ? 'error' : 'warning', 'reset-fixed', n.net, `Reset pin ${p} (${pinNm}) is tied to ground: ${activeLow ? 'the chip is held in reset' : 'confirm whether this reset pin is active-high or active-low'}.`, activeLow ? 'Release it through a pull-up (and a reset button or the programmer).' : 'Verify polarity in the datasheet; active-low reset needs a pull-up to a rail.', { pin: p }));
      else if (d.isRail(n.net) && !d.partsOn(n.net, RES).length) findings.push(F('warning', 'reset-fixed', n.net, `Reset pin ${p} is wired straight to ${n.net}: the chip can never be reset from outside.`, 'Use a pull-up resistor instead.', { pin: p }));
    }
    for (const p of pinsOf(n.net, /^(?:EN|ENABLE|SHDN|SHUTDOWN|CE)$/i)) // R034: enable pin alone on its net
      if ((d.byNet.get(n.net)?.pins ?? []).length === 1) findings.push(F('warning', 'enable-floating', p, `Enable pin ${p} is on net ${n.net} with nothing else: it floats.`, 'Tie it to the input rail (always on) or drive it from a signal, per the datasheet.', { pin: p }));
    for (const p of isGround(n.net) || d.isRail(n.net) ? [] : pinsOf(n.net, /^(?:FB|VFB|ADJ|FEEDBACK)$/i)) { // R033: feedback divider (ADJ on ground or FB tied directly to output rail = fixed-output regulator)
      const rs = d.partsOn(n.net, RES);
      if (rs.length < 2) findings.push(F('warning', 'feedback-divider', p, `Feedback pin ${p} has ${rs.length} resistor(s) on its net: a divider needs two (output to FB, FB to ground).`, 'Add the missing divider resistor, or confirm this regulator has an internal feedback or current-sense loop.', { pin: p }));
      else if (!rs.some(r => d.otherNets(r, n.net).some(isGround))) findings.push(F('warning', 'feedback-divider', p, `Feedback pin ${p}: none of its resistors goes to ground.`, 'Add the lower divider resistor to GND.', { pin: p }));
    }
    // R047: two regulator output pins shorted together on the same rail
    const regOuts = pinsOf(n.net, /^(?:VOUT\d*|OUT)$/i).filter(p => REG_RE.test(`${d.text(partOf(p))} ${d.pinName.get(p)}`) || (d.byPart.get(partOf(p)) ?? new Map()).size <= 8);
    if (new Set(regOuts.map(partOf)).size >= 2)
      findings.push(F('error', 'rail-short', n.net, `Multiple regulator output pins (${regOuts.join(', ')}) are tied directly together on ${n.net}.`, 'Isolate power outputs with ideal diodes, Schottky OR-ing diodes, load switches or solder jumpers.', { pins: regOuts }));
    // Switching converter inductor and bootstrap capacitor checks
    for (const p of pinsOf(n.net, /^(?:SW|LX|PH)\d*$/i)) {
      if (!d.partsOn(n.net, ['L']).length)
        findings.push(F('error', 'switcher-inductor', n.net, `Switching node ${p} on ${n.net} has no inductor (L) attached.`, 'Connect the power inductor to the SW/LX pin per the converter datasheet.', { pin: p }));
    }
    for (const p of pinsOf(n.net, /^(?:BST|BOOT)\d*$/i)) {
      const u = partOf(p);
      const hasSw = [...(d.byPart.get(u)?.keys() ?? [])].some(k => /^(?:SW|LX|PH)\d*$/i.test(d.pinName.get(`${u}-${k}`) ?? ''));
      if (hasSw && !d.partsOn(n.net, ['C']).length)
        findings.push(F('warning', 'switcher-boot-cap', n.net, `Bootstrap pin ${p} of switching converter ${u} has no bootstrap capacitor on ${n.net}.`, 'Add the datasheet bootstrap capacitor (typically 100 nF) between BST/BOOT and SW/LX.', { pin: p }));
    }
    // Open-drain power-good without pull-up
    for (const p of pinsOf(n.net, /^(?:PGOOD|PWRGD)$/i)) {
      if ((d.byNet.get(n.net)?.pins ?? []).length >= 2 && !d.partsOn(n.net, RES).some(r => d.otherNets(r, n.net).some(d.isRail)))
        findings.push(F('warning', 'open-drain-pullup', n.net, `Power-good pin ${p} on ${n.net} has no pull-up resistor to a rail.`, 'Most PGOOD/PWRGD pins are open-drain and require a 10-100 k pull-up resistor.', { pin: p }));
    }
  }
  // R007: unsupplied rail (only when symbol pin function names are present in the netlist)
  if (d.pinName.size > 0) {
    for (const r of railNets) {
      if (/VREF|VCAP/i.test(r.net)) continue;
      const loadPins = pinsOf(r.net, SUPPLY_NAME);
      if (!loadPins.length) continue;
      const hasSource = [...(d.byNet.get(r.net)?.parts ?? [])].some(x => {
        const k = d.kindOf(x);
        if (['J', 'P', 'CN', 'USB', 'X', 'H', 'BT', 'B', 'L', 'FB', 'F', 'D', 'Q', 'SW', 'JP', 'K', 'TP'].includes(k) || RES.includes(k)) return true;
        if (REG_RE.test(d.text(x))) return true;
        return [...(d.byPart.get(x)?.keys() ?? [])].some(pn => /^(?:VOUT\d*|OUT|SW|LX|VCC_OUT|3V3_OUT)$/i.test(d.pinName.get(`${x}-${pn}`) ?? ''));
      });
      if (!hasSource)
        findings.push(F('warning', 'unsupplied-rail', r.net, `Supply rail ${r.net} feeds ${loadPins.join(', ')} but connects to no regulator, connector, inductor or jumper.`, 'Verify the rail name for typos or connect a power source.', { pins: loadPins }));
    }
  }
  // R040: isolated ground nets (e.g. AGND / PGND with no net-tie, 0R or ferrite bead to GND; excludes protected battery cell minus)
  if (gndNets.size >= 2) {
    const gList = [...gndNets];
    const bridged = new Set();
    for (const g of gList) {
      for (const b of d.partsOn(g, [...RES, 'FB', 'L', 'JP', 'NT', 'Q'])) {
        for (const o of d.otherNets(b, g)) if (gndNets.has(o)) { bridged.add(g); bridged.add(o); }
      }
    }
    const unbridged = gList.filter(g => !bridged.has(g));
    if (unbridged.length >= 2 || (unbridged.length === 1 && bridged.size > 0))
      findings.push(F('warning', 'isolated-ground', unbridged[0], `Ground nets (${gList.join(', ')}) have no resistor, ferrite bead or net-tie joining ${unbridged.join(', ')} to the main ground.`, 'Join split grounds at a single star point (0 ohm resistor, net-tie or ferrite bead), unless galvanic isolation is intended.', { grounds: gList }));
  }
  for (const [ref, pins] of d.byPart) { // R037/R038: LED, diode, polarised cap and MOSFET polarity checks
    const kind = d.kindOf(ref);
    const pinNet = re => [...pins].find(([pin]) => re.test(d.pinName.get(`${ref}-${pin}`) ?? ''))?.[1];
    if (/^LED/.test(kind)) {
      const [a, k] = [pinNet(/^(?:A|ANODE|\+)$/i), pinNet(/^(?:K|C|CATHODE|-)$/i)];
      if (a && k && isGround(a) && d.isRail(k)) findings.push(F('error', 'led-polarity', ref, `${ref} looks reversed: anode on ${a}, cathode on ${k}.`, 'Swap the LED or its wiring.', { anode: a, cathode: k }));
    }
    if (kind === 'D' && !ESD_RE.test(d.text(ref)) && !/ZENER|BZT|MMBZ|1N47\d\d|BZX/i.test(d.text(ref))) {
      const [a, k] = [pinNet(/^(?:A|ANODE)$/i), pinNet(/^(?:K|CATHODE)$/i)];
      if (a && k && d.isRail(a) && isGround(k)) findings.push(F('error', 'diode-polarity', ref, `Diode ${ref} is forward-biased directly from rail ${a} to ground ${k} (dead short).`, 'Reverse the diode (cathode to positive rail for flyback protection).', { anode: a, cathode: k }));
    }
    if (kind === 'C') {
      const [pos, neg] = [pinNet(/^(?:\+|POS|POSITIVE|A)$/i), pinNet(/^(?:-|NEG|NEGATIVE|K|C)$/i)];
      if (pos && neg && isGround(pos) && d.isRail(neg)) findings.push(F('error', 'polarised-cap', ref, `Polarised capacitor ${ref} has its positive pin on ${pos} and negative pin on ${neg}.`, 'Reverse the capacitor polarity so + connects to the higher potential.', { positive: pos, negative: neg }));
    }
    if (kind === 'Q') {
      const [s, dr] = [pinNet(/^(?:S|SOURCE)$/i), pinNet(/^(?:D|DRAIN)$/i)];
      const txt = d.text(ref);
      if (s && dr && /NMOS|N-CH|AO3400|2N7002|BSS138|SI2302/i.test(txt) && isGround(dr) && !isGround(s) && !d.isRail(s))
        findings.push(F('error', 'mosfet-polarity', ref, `N-MOSFET ${ref} has Drain on ground (${dr}) and Source on switched load (${s}): it conducts continuously through its body diode.`, 'Connect Source to GND and Drain to the low-side load.', { source: s, drain: dr }));
      if (s && dr && /PMOS|P-CH|AO3401|SI2301|DMP/i.test(txt) && isGround(s))
        findings.push(F('error', 'mosfet-polarity', ref, `P-MOSFET ${ref} has Source on ground (${s}).`, 'Connect Source to the positive rail (or load side for reverse-polarity protection) per datasheet.', { source: s, drain: dr }));
    }
  }
  // R032: inductive loads (relay, solenoid, coil, motor) switched by Q without a flyback diode
  for (const n of d.nets) {
    if (isGround(n.net) || d.isRail(n.net) || !d.partsOn(n.net, ['Q']).length) continue;
    const inductive = [...(d.byNet.get(n.net)?.parts ?? [])].filter(x => /\b(?:RELAY|SOLENOID|VALVE|COIL|MOTOR)\b/i.test(d.text(x)));
    if (inductive.length && !d.partsOn(n.net, ['D']).length)
      findings.push(F('warning', 'flyback-diode', n.net, `Switched inductive load (${inductive.join(', ')}) on ${n.net} has no flyback diode.`, 'Add a flyback diode (cathode to positive supply, anode to switched node) across the coil/motor.', { loads: inductive }));
  }
  for (const n of d.nets) { // R041: two transmit pins on one net
    const tx = pinsOf(n.net, /^(?:\w+_)?TXD?\d*$/i, ['U', 'IC', 'J', 'CN', 'H', 'P', 'X']);
    const rx = pinsOf(n.net, /^(?:\w+_)?RXD?\d*$/i, ['U', 'IC', 'J', 'CN', 'H', 'P', 'X']);
    if (new Set(tx.map(partOf)).size >= 2 && !rx.length) findings.push(F('warning', 'uart-direction', n.net, `${tx.join(' and ')} are both transmit pins on ${n.net}: transmit must go to receive.`, 'Cross the lines (TX to RX), or confirm one of the pin names is written from the other side.', { pins: tx }));
  }
  const withFootprints = (parts ?? []).some(p => fpName(p.footprint)), withNumbers = (parts ?? []).some(p => p.supplierId || p.manufacturerId);
  for (const p of parts ?? []) { // R017, R019: only when the part list carries that data at all
    const k = prefix(p.designator);
    if (!['R', 'C', 'L', 'D', 'LED', 'Q', 'U', 'X', 'Y'].includes(k)) continue;
    if (withFootprints && !fpName(p.footprint)) findings.push(F('warning', 'missing-footprint', String(p.designator), `${p.designator} has no footprint: it cannot reach the PCB.`, 'Assign a footprint in the schematic.'));
    if (withNumbers && !p.supplierId && !p.manufacturerId) findings.push(F('info', 'missing-part-number', String(p.designator), `${p.designator} has no part number: it will be missing from the BOM and the assembly order.`, 'Pick a library part with an LCSC number.'));
  }

  // 13. One designator, two different parts: the review (and BOM) would silently keep only one.
  const ids = new Map();
  for (const p of parts ?? []) ids.set(p.designator, (ids.get(p.designator) ?? new Set()).add(p.supplierId ?? ''));
  for (const [ref, set] of ids)
    if (set.size > 1) findings.push(F('warning', 'duplicate-designator', String(ref), `${ref} names ${set.size} different parts (${[...set].join(', ')}).`, 'Renumber, or remove the extra schematic: part lists cover every schematic in the project.'));

  // 10. USB-C CC pull-downs must be 5.1 k (also cover named CC nets when the connector itself was not matched).
  for (const n of d.nets.filter(n => /(^|_)CC[12]?($|_)/i.test(n.net))) {
    for (const r of d.partsOn(n.net, RES)) checkCcValue(n.net, r);
  }

  // 11. Named MCU support nets (and VCAP pins by symbol pin name): core regulator (VCAP) and reset capacitors, programming lines that lead nowhere.
  for (const n of d.nets) {
    const mcu = d.partsOn(n.net, ['U', 'IC']).find(u => /STM32|GD32|AT32/i.test(d.text(u)));
    const vcapPin = pinsOf(n.net, /^VCAP_?\d*$/i)[0];
    if ((/VCAP/i.test(n.net) && mcu) || vcapPin) {
      if (!d.partsOn(n.net, ['C']).length)
        findings.push(F('error', 'core-cap', n.net, `${n.net} on ${mcu ?? partOf(vcapPin)} has no capacitor.`, 'The internal regulator needs the datasheet VCAP capacitor (typically 2.2-4.7 uF low-ESR MLCC) on every VCAP pin.'));
    }
    if (!mcu) continue;
    if (/^N?RST|NRST/i.test(n.net) && !d.partsOn(n.net, ['C']).length)
      findings.push(F('warning', 'reset-cap', n.net, `${n.net} on ${mcu} has no capacitor to ground.`, 'Add 100 nF from NRST to GND.'));
    if (/SWDIO|SWCLK/i.test(n.net) && d.byNet.get(n.net).pins.length < 2)
      findings.push(F('warning', 'swd-open', n.net, `${n.net} connects only to ${mcu}: nothing can program the board through it.`, 'Bring SWDIO and SWCLK to a header or test points.'));
  }

  // Evidence on EVERY finding (task #113): what it is about (nets, parts, pins), the datasheet link the part carries, and whether the
  // rule used names only or the pin function names of the symbol. Nothing is invented: only what the design itself says.
  const PIN_RULES = new Set(['usb-swap', 'power-ground-conflict', 'reset-fixed', 'enable-floating', 'feedback-divider', 'led-polarity', 'diode-polarity', 'polarised-cap', 'mosfet-polarity', 'rail-short', 'unsupplied-rail', 'switcher-inductor', 'switcher-boot-cap', 'open-drain-pullup', 'uart-direction', 'unconnected-power-pin', 'unconnected-pins', 'core-cap']);
  const datasheetOf = ref => { const u = d.info.get(ref)?.otherProperty?.Datasheet ?? d.info.get(ref)?.datasheet; return /^https?:\/\//i.test(String(u ?? '')) ? String(u) : undefined; };
  for (const f of findings) {
    const ev = { ...(f.evidence ?? {}) };
    const where = String(f.where ?? '');
    const netPins = d.byNet.get(where)?.pins;
    if (netPins) { ev.net ??= where; ev.pins ??= netPins.slice(0, 12); ev.parts ??= [...new Set(netPins.map(partOf))].slice(0, 12); }
    else if (d.byPart.has(where)) { ev.part ??= where; ev.nets ??= [...new Set(d.byPart.get(where).values())].slice(0, 12); }
    else if (/^[A-Za-z]+\d+-[\w+]+$/.test(where)) ev.pin ??= where;
    const partsCited = [...new Set([...(ev.parts ?? []), ...(ev.part ? [ev.part] : []), ...(typeof ev.pin === 'string' ? [partOf(ev.pin)] : []), ...(ev.pins ?? []).map(p => partOf(String(p)))])].slice(0, 8);
    const sheets = partsCited.map(ref => ({ part: ref, url: datasheetOf(ref) })).filter(x => x.url).slice(0, 4);
    if (sheets.length) ev.datasheets = sheets;
    ev.basis ??= PIN_RULES.has(f.rule) ? 'pin function names from the symbol' : 'net and part names';
    f.evidence = ev;
  }
  const order = { error: 0, warning: 1, info: 2 };
  findings.sort((a, b) => order[a.severity] - order[b.severity]);
  return {
    ok: !findings.some(f => f.severity === 'error'),
    counts: { error: findings.filter(f => f.severity === 'error').length, warning: findings.filter(f => f.severity === 'warning').length, info: findings.filter(f => f.severity === 'info').length },
    findings,
    checked: ['decoupling per rail and per named supply pin', 'regulators by name or by VIN/VOUT pins', 'LDO dropout from rail names (known parts)', '5 V to 3.3 V logic levels on signal nets', 'I2C pull-ups, values and 5V/3.3V domain check', 'USB-C CC resistors (PD-aware) and 5.1k value', 'LED series resistors', 'ESP32 (classic/S3/C3/C6/H2) and STM32 reset and boot nets', 'regulator capacitors and SOT-23-5 EN check', 'USB ESD (net-aware hint)', 'crystal load capacitors and missing crystal caps', 'transistor/MOSFET drive pull-down', 'USB D+/D- on the right pins (by pin name)', 'duplicate designators', 'STM32-type VCAP, reset and SWD nets', 'shorted two-pin parts', 'supply pins on ground and ground pins on rails', 'reset pin tied to a rail or ground', 'floating enable and open-drain PGOOD pins', 'feedback dividers', 'LED, diode, polarised cap and MOSFET polarity', 'inductive load flyback diodes', 'shorted regulator outputs and unsupplied rails', 'isolated ground domains', 'switching converter inductor and bootstrap capacitor', 'UART transmit-to-transmit', 'missing footprint and part number (only when the part list carries them)'],
    notChecked: ['values (resistor/capacitor sizes) other than crystal load capacitors, I2C pull-ups and CC resistors', 'other pin functions', 'pin-level decoupling placement (use easyeda_pcb_signal_check)', 'general logic levels beyond 5V I2C on 3.3V MCUs', 'LDO dropout and current budget (use the power-review skill)', 'anything that depends on a datasheet'],
    note: 'Heuristic rules on net and part NAMES. A clean result is not a design approval; findings are leads to verify.',
  };
}

/** Bring-up plan data from the netlist: rails, power-up order, short checks, programming interface, probe table. */
export function bringupPlan(netlist, parts) {
  const d = indexDesign(netlist, parts);
  const gnd = d.nets.find(n => isGround(n.net))?.net ?? 'GND';
  const sources = [...d.info.values()].filter(p => ['U', 'IC'].includes(p.kind) && isRegulator(d, p));
  const hasTestPoint = net => d.partsOn(net, ['TP']).length > 0 || [...d.byNet.get(net)?.parts ?? []].some(x => /TESTPOINT|TEST[-_ ]?POINT/i.test(d.text(x)) || TEST_POINT_LCSC.has(String(d.info.get(x)?.supplierId ?? '').toUpperCase()));

  const rails = d.nets.filter(n => d.isRail(n.net)).map(n => {
    const v = railVoltage(n.net);
    const loads = [...d.byNet.get(n.net).parts].filter(x => d.kindOf(x) === 'U');
    const driver = sources.find(s => [...(d.byPart.get(s.designator)?.values() ?? [])].includes(n.net));
    const connectors = [...d.byNet.get(n.net).parts].filter(x => ['J', 'P', 'CN', 'USB'].includes(d.kindOf(x)));
    const level = typeof v === 'object' ? 'battery' : v >= 4.5 ? 'input' : 'regulated';
    return {
      rail: n.net, nominal_v: typeof v === 'object' ? `${v.min}-${v.max} (Li-ion cell)` : v ?? 'unknown (not in the name)',
      tolerance: typeof v === 'number' ? (v === 5 ? '4.75-5.25 V' : `${(v * 0.95).toFixed(2)}-${(v * 1.05).toFixed(2)} V (±5%)`) : 'see datasheet',
      loads, fedBy: (level === 'input' || level === 'battery') && connectors.length ? connectors.join(', ') : driver ? driver.designator : connectors.length ? connectors.join(', ') : 'unknown', testPoint: hasTestPoint(n.net), level,
    };
  });

  // Power-up order: inputs and batteries first (applied by the bench supply), then regulated rails by voltage descending.
  const rank = r => (r.level === 'input' ? 0 : r.level === 'battery' ? 1 : 2);
  rails.sort((a, b) => rank(a) - rank(b) || (Number(b.nominal_v) || 0) - (Number(a.nominal_v) || 0));

  const interfaces = [];
  // programming steps only for a board that has something to program (a USB connector alone is a power input)
  const mcu = [...d.info.values()].some(p => ['U', 'IC', 'MOD', 'M'].includes(p.kind) && /ESP32|ESP8266|STM32|GD32|CH32|RP2040|RP2350|NRF5|ATMEGA|ATTINY|ATSAM|SAMD|PIC\d|EFM32|LPC\d|MSP430|CC26|W806|MCU/i.test(p.text));
  const has = re => (mcu ? d.nets.find(n => re.test(n.net)) : undefined);
  const swdio = has(/SWDIO|TMS/i), swclk = has(/SWCLK|TCK/i);
  if (swdio && swclk) interfaces.push({ kind: 'SWD', nets: [swdio.net, swclk.net], howTo: 'Connect an ST-Link/J-Link to SWDIO, SWCLK, GND and the target 3V3 reference.' });
  const usbdp = has(/USB_?D\+|USB_?DP|^D\+$/i);
  if (usbdp) interfaces.push({ kind: 'USB', nets: [usbdp.net], howTo: 'Native USB: hold BOOT/IO0 (IO9 on ESP32-C3/C6/H2), plug in, expect a new serial/DFU device.' });
  const tx = has(/UART\d*_?TX|USART\d*_?TX|^TXD?0?$/i), rx = has(/UART\d*_?RX|USART\d*_?RX|^RXD?0?$/i);
  if (tx && rx) interfaces.push({ kind: 'UART', nets: [tx.net, rx.net], howTo: 'USB-UART adapter: adapter TX -> board RX, adapter RX -> board TX, common GND.' });
  const swoOnly = has(/^SWO$/i);
  const programmable = interfaces.some(i => i.kind === 'SWD' || i.kind === 'USB' || i.kind === 'UART');

  const issues = [];
  if (mcu && !programmable) issues.push('No SWD, USB or UART programming interface found on named nets: the first firmware cannot be loaded as designed' + (swoOnly ? ' (only SWO is present, which is trace output, not programming)' : '') + '.');
  const noTp = rails.filter(r => !r.testPoint).map(r => r.rail);
  if (noTp.length) issues.push(`No test point on: ${noTp.join(', ')}. Probe at a decoupling capacitor or add test points.`);

  return {
    ground: gnd,
    shortChecks: rails.map(r => ({ between: `${r.rail} and ${gnd}`, expect: 'more than ~100 ohm (digital rails usually >1 k); under ~10 ohm = short, do not power up' })),
    powerUpOrder: rails.map((r, i) => ({ step: i + 1, rail: r.rail, how: r.level === 'input' ? 'Apply from a current-limited bench supply (start ~50-100 mA limit); no battery yet.' : r.level === 'battery' ? 'Only after the input rail is verified; limit current, check polarity at the connector first.' : `Should appear by itself from ${r.fedBy === 'unknown' ? 'its regulator (not identified from the part names)' : r.fedBy}; do not inject it.`, expectedVolts: r.tolerance, ifWrong: r.level === 'regulated' ? `Check ${r.fedBy === 'unknown' ? 'the regulator' : r.fedBy}: input present, enable pin, output capacitor, shorted load (${r.loads.join(', ') || 'none'}).` : 'Remove power; recheck polarity and the short-check.' })),
    rails,
    programming: interfaces.length ? interfaces : [],
    probeTable: rails.map(r => ({ net: r.rail, probe: r.testPoint ? 'test point' : 'decoupling capacitor pad / IC pin', expected: r.tolerance, instrument: 'multimeter (ripple: oscilloscope)' })),
    knownIssues: issues,
    note: 'Generated from net and part names. Voltages come from rail names; confirm every value against the datasheets. This is a plan, not a result.',
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Part finding: EasyEDA's keyword search is a fuzzy ranking (live 4.1.117: "STM32F405RGT6" returned F407/F429/F401,
// never an F405). So search several ways and rank the results ourselves by how well they match what was asked.
const normPart = s => String(s ?? '').toUpperCase().replace(/[\s_\-.,/()]/g, '');

/** Queries to try for a part number: the full MPN, then shorter family prefixes, then with the package. */
export function partQueries(part, pkg) {
  const p = String(part).trim();
  const qs = [p];
  const mpn = /^[A-Za-z0-9][A-Za-z0-9\-_.]{3,}$/.test(p) ? p : null;
  if (mpn) {
    // STM32F405RGT6 -> STM32F405RG -> STM32F405 ; ICM-42688-P -> ICM-42688 ; AMS1117-3.3 -> AMS1117
    const cut = mpn.replace(/[-_.][A-Za-z0-9.]{1,4}$/, '');
    if (cut !== mpn) qs.push(cut);
    for (let n = mpn.length - 2; n >= Math.max(5, mpn.length - 4); n -= 2) qs.push(mpn.slice(0, n));
    const family = mpn.match(/^[A-Za-z]+[-_]?\d+[A-Za-z]?\d*/)?.[0];
    if (family && family.length >= 4) qs.push(family);
  }
  if (pkg) qs.push(`${p} ${pkg}`);
  return [...new Set(qs.map(q => q.trim()).filter(q => q.length >= 3))];
}

/** Rank library search results against the requested part. Returns a short, compact list (no symbol/model blobs). */
export function rankParts(part, items, { pkg, basicOnly = false, limit = 5 } = {}) {
  const want = normPart(part);
  const wantPkg = normPart(pkg);
  // Base part number (STM32F405, ICM42688, AMS1117): a sibling with the same base beats another chip in the same package.
  const family = want.match(/^[A-Z]+\d+[A-Z]?\d*/)?.[0] ?? '';
  const seen = new Map();
  for (const it of items ?? []) {
    const o = it?.otherProperty ?? {};
    const lcsc = String(it?.supplierId || o['Supplier Part'] || '').toUpperCase();
    const mpn = String(it?.manufacturerId || o['Manufacturer Part'] || it?.name || '');
    const key = lcsc || `${mpn}|${it?.uuid}`;
    if (!mpn || seen.has(key)) continue;
    const footprint = String(it?.footprintName || it?.footprint?.name || o['Supplier Footprint'] || '');
    const cls = String(o['JLCPCB Part Class'] || '');
    const m = normPart(mpn);
    let common = 0;
    while (common < Math.min(m.length, want.length) && m[common] === want[common]) common++;
    const exact = m === want || (lcsc && lcsc === want);
    const startsWith = !exact && (m.startsWith(want) || want.startsWith(m));
    const sameFamily = !exact && family.length >= 4 && m.startsWith(family);
    let score = exact ? 100 : startsWith ? 60 + Math.round(30 * Math.min(m.length, want.length) / Math.max(m.length, want.length)) : Math.round(50 * common / Math.max(1, want.length)) + (sameFamily ? 20 : 0);
    const pkgMatch = wantPkg && (normPart(footprint).includes(wantPkg) || normPart(o['Supplier Footprint']).includes(wantPkg));
    if (pkgMatch) score += 10;
    if (/basic/i.test(cls)) score += 5;
    if (basicOnly && !/basic/i.test(cls)) continue;
    // Entries without manufacturer / JLC class / datasheet (C99... numbers, seen live for IST8310 and TF-01A) are
    // user-made library copies, not orderable LCSC stock: rank them below the real part.
    const unofficial = !(it?.manufacturer || o.Manufacturer) || !cls || /^C99\d{8,}$/.test(lcsc);
    if (unofficial) score -= 15;
    // LCSC marks end-of-life parts in the name ("停产" = discontinued; seen live on QMC5883L C976032).
    const discontinued = /停产|discontinued|obsolete|\bEOL\b|not recommended/i.test(`${o['LCSC Part Name'] ?? ''} ${it?.description ?? ''}`);
    if (discontinued) score -= 30;
    seen.set(key, {
      lcsc: lcsc || undefined, mpn, manufacturer: it?.manufacturer || o.Manufacturer, footprint, class: cls || undefined,
      datasheet: o.Datasheet, description: String(o['LCSC Part Name'] || '').slice(0, 80) || undefined,
      uuid: it?.uuid, libraryUuid: it?.libraryUuid,
      match: exact ? 'exact' : startsWith ? 'variant (same part, other suffix)' : sameFamily ? 'same family' : common >= Math.min(6, want.length) ? 'similar' : 'other',
      score,
      ...(unofficial || discontinued ? { warning: [unofficial && 'unofficial library entry (no manufacturer/class): prefer the real LCSC part', discontinued && 'marked discontinued by LCSC'].filter(Boolean).join('; ') } : {}),
    });
  }
  const ranked = [...seen.values()].sort((a, b) => b.score - a.score);
  const best = ranked[0];
  return {
    asked: part, ...(pkg ? { package: pkg } : {}),
    verdict: best?.match === 'exact' ? 'found' : ranked.some(r => r.match !== 'other') ? 'only-alternatives' : 'not-found',
    // Unrelated hits (resistors for "IST8310") are noise and could be mistaken for answers: never return them.
    candidates: ranked.filter(r => r.match !== 'other').slice(0, limit),
    considered: ranked.length,
  };
}
