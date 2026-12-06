// Check an exported fabrication package (Gerber zip + BOM csv + pick-and-place csv) with no EasyEDA running and no dependencies.
// Catches the failures that cost a PCBA order: a missing or empty layer, an open board outline, BOM and placement files that
// disagree, parts without an LCSC number. It cannot see pin 1 (the files carry no pin data): the HTML preview shows the rotation
// each part will be placed with so a person can compare against JLCPCB's 3D preview. It does not replace that preview.
import { inflateRawSync } from 'node:zlib';
import { closeSync, openSync, readSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, basename, dirname, extname } from 'node:path';

const MAX_ZIP = 100e6, MAX_FILE = 60e6;

/** Minimal zip reader (store and deflate). Returns [{name, data: Buffer}]. Entries with unsafe names or too large are skipped. */
export function readZip(buf) {
  if (buf.length > MAX_ZIP) throw new Error('zip larger than 100 MB');
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a zip file (no end-of-archive record)');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = [];
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('damaged zip directory');
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    p += 46 + nlen + xlen + clen;
    if (name.endsWith('/') || usize > MAX_FILE || /(^|[\\/])\.\.([\\/]|$)/.test(name)) continue;
    const dataStart = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const raw = buf.subarray(dataStart, dataStart + csize);
    const data = method === 0 ? raw : method === 8 ? inflateRawSync(raw, { maxOutputLength: MAX_FILE }) : null;
    if (data) out.push({ name: basename(name), data });
  }
  return out;
}

const LAYERS = [
  ['top copper', /\.gtl$/i, true], ['bottom copper', /\.gbl$/i, true], ['top solder mask', /\.gts$/i, true], ['bottom solder mask', /\.gbs$/i, true],
  ['board outline', /\.gko$|outline.*\.(?:gm1|gbr)$/i, true], ['top silkscreen', /\.gto$/i, false], ['bottom silkscreen', /\.gbo$/i, false],
  ['top paste', /\.gtp$/i, false], ['bottom paste', /\.gbp$/i, false],
];

/** Count drawing operations in a Gerber file (D01 draw, D02 move, D03 flash) or drill hits in an Excellon file. */
export function layerContent(text, isDrill) {
  if (isDrill) return (text.match(/^X-?[\d.]+Y-?[\d.]+/gm) ?? []).length + (text.match(/^X-?[\d.]+\s*$/gm) ?? []).length;
  return (text.match(/D0[13]\*/g) ?? []).length + (text.match(/%AM|G36\*/g) ?? []).length;
}

/**
 * Is the board outline one or more closed loops? Every end point of the drawn segments (lines and arcs, both just point to point)
 * must be shared by an even number of segments. Returns { closed, segments, openPoints }.
 */
export function outlineClosed(text) {
  const segs = [];
  let x = 0, y = 0;
  for (const stmt of text.split(/\*/)) {
    const s = stmt.replace(/[\r\n%]/g, '').trim();
    if (!s || /^(?:FS|MO|AD|AM|TF|TA|TD|LP|LS|LM|LR|G04)/.test(s) || /^M0[0-2]/.test(s)) continue;
    const mx = s.match(/X(-?\d+)/), my = s.match(/Y(-?\d+)/), d = s.match(/D0?([123])$/);
    const nx = mx ? Number(mx[1]) : x, ny = my ? Number(my[1]) : y;
    if (d?.[1] === '1' && (nx !== x || ny !== y)) segs.push([[x, y], [nx, ny]]);
    if (mx || my) { x = nx; y = ny; }
  }
  const degree = new Map();
  for (const [a, b] of segs) for (const q of [a, b]) { const k = `${q[0]},${q[1]}`; degree.set(k, (degree.get(k) ?? 0) + 1); }
  const open = [...degree].filter(([, n]) => n % 2).map(([k]) => k);
  return { closed: segs.length > 0 && open.length === 0, segments: segs.length, openPoints: open.length };
}

/** EasyEDA writes its BOM and placement files as UTF-16 with a byte-order mark; Gerbers are plain text. */
export function decodeText(buf) {
  if (buf.length >= 2 && buf[0] === 0xFF && buf[1] === 0xFE) return buf.subarray(2).toString('utf16le');
  if (buf.length >= 2 && buf[0] === 0xFE && buf[1] === 0xFF) return Buffer.from(buf.subarray(2)).swap16().toString('utf16le');
  return buf.toString('utf8');
}

/** CSV reader (quoted cells, doubled quotes, separators and newlines inside quotes). The separator is a tab or a comma, whichever the header line uses. */
export function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  const t = text.replace(/^\uFEFF/, '');
  const head = t.split(/\r?\n/, 1)[0];
  const sep = (head.match(/\t/g) ?? []).length > (head.match(/,/g) ?? []).length ? '\t' : ',';
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some(v => v.trim())) rows.push(row); row = []; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); if (row.some(v => v.trim())) rows.push(row); }
  return rows;
}

const col = (header, re) => header.findIndex(h => re.test(h.trim()));
const num = v => { const m = String(v ?? '').match(/-?\d+(?:\.\d+)?/); return m ? Number(m[0]) : NaN; };
const status = (cond, failStatus = 'fail') => (cond ? 'pass' : failStatus);

/** Read the BOM: [{designators: [..], lcsc, footprint, comment}] or throws. */
export function readBom(text) {
  const rows = parseCsv(text);
  const hi = rows.findIndex(r => r.some(c => /designator/i.test(c)));
  if (hi < 0) throw new Error('no Designator column in the BOM');
  const h = rows[hi], di = col(h, /designator/i), li = col(h, /lcsc|supplier part|jlcpcb part|part\s*#/i), fi = col(h, /footprint/i), ci = col(h, /comment|value|name/i);
  return rows.slice(hi + 1).map(r => ({ designators: String(r[di] ?? '').split(/[,\s]+/).filter(Boolean), lcsc: li >= 0 ? String(r[li] ?? '').trim() : undefined, footprint: fi >= 0 ? r[fi] : undefined, comment: ci >= 0 ? r[ci] : undefined })).filter(r => r.designators.length);
}

/** Read the placement file: [{designator, x, y, layer: 'top'|'bottom', rotation}] or throws. */
export function readCpl(text) {
  const rows = parseCsv(text);
  const hi = rows.findIndex(r => r.some(c => /designator|ref/i.test(c)) && r.some(c => /rot/i.test(c)));
  if (hi < 0) throw new Error('no Designator and Rotation columns in the placement file');
  const h = rows[hi], di = col(h, /designator|ref/i), xi = col(h, /mid\s*x|pos\s*x|^x$/i), yi = col(h, /mid\s*y|pos\s*y|^y$/i), li = col(h, /layer|side/i), ri = col(h, /rot/i);
  return rows.slice(hi + 1).map(r => ({ designator: String(r[di] ?? '').trim(), x: num(r[xi]), y: num(r[yi]), layer: /^b/i.test(String(r[li] ?? '').trim()) ? 'bottom' : 'top', rotation: num(r[ri]) })).filter(r => r.designator);
}

const row = (id, name, st, value, note) => ({ id, name, status: st, ...(value !== undefined ? { value } : {}), ...(note ? { note } : {}) });
const list = (a, n = 12) => a.slice(0, n).join(', ') + (a.length > n ? ` and ${a.length - n} more` : '');

/**
 * files: [{name, data: Buffer}] (the Gerber zip already unpacked into entries, plus the two csv files).
 * Returns { rows, verdict: 'pass'|'warn'|'fail', preview: {top: [...], bottom: [...]} }.
 */
export function verifyFabPackage(files) {
  const rows = [];
  const text = f => decodeText(f.data);
  const gerbers = files.filter(f => /\.(?:g[a-z]{1,2}|g\d|gm\d)$/i.test(f.name) && !/\.csv$/i.test(f.name));
  const drills = files.filter(f => /\.(?:drl|xln|txt)$/i.test(f.name) && /M48|T\d+C/.test(text(f).slice(0, 4000)));
  if (!gerbers.length) rows.push(row('gerber', 'Gerber files', 'fail', undefined, 'no Gerber layer files found (expected .GTL .GBL .GTS .GBS .GKO and a drill file)'));
  for (const [name, re, required] of LAYERS) {
    const f = gerbers.find(g => re.test(g.name));
    if (!f) { rows.push(row(`layer-${name}`, `Layer: ${name}`, required ? 'fail' : 'warn', 'missing', required ? 'JLCPCB cannot make the board without it' : 'optional: no markings or no stencil data')); continue; }
    const n = layerContent(text(f), false);
    rows.push(row(`layer-${name}`, `Layer: ${name}`, n > 0 ? 'pass' : name.includes('copper') || name === 'board outline' ? 'fail' : 'warn', `${n} operations`, n > 0 ? undefined : 'the file has no drawing in it'));
  }
  const inner = gerbers.filter(g => /\.g\d$/i.test(g.name));
  if (inner.length) for (const f of inner) rows.push(row(`layer-${f.name}`, `Inner layer ${f.name}`, layerContent(text(f), false) > 0 ? 'pass' : 'warn', `${layerContent(text(f), false)} operations`));
  const outlineFile = gerbers.find(g => /\.gko$|outline/i.test(g.name));
  if (outlineFile) {
    const o = outlineClosed(text(outlineFile));
    rows.push(row('outline-closed', 'Board outline is closed', o.closed ? 'pass' : 'fail', `${o.segments} segments, ${o.openPoints} loose ends`, o.closed ? undefined : 'the outline has gaps or is empty: the fab cannot cut the board; close it in the PCB and export again'));
  }
  if (!drills.length) rows.push(row('drill', 'Drill file', 'warn', 'none', 'no Excellon drill file found: fine only if the board has no holes or vias'));
  else for (const f of drills) rows.push(row(`drill-${f.name}`, `Drill ${f.name}`, layerContent(text(f), true) > 0 ? 'pass' : 'warn', `${layerContent(text(f), true)} hits`));

  const tabular = /\.(?:csv|txt|tsv)$/i;
  const bomFile = files.find(f => /bom/i.test(f.name) && tabular.test(f.name));
  const cplFile = files.find(f => /pick|cpl|placement|position|centroid/i.test(f.name) && tabular.test(f.name));
  let preview = { top: [], bottom: [] };
  if (!bomFile) rows.push(row('bom', 'BOM file', 'fail', 'missing', 'no BOM csv found'));
  if (!cplFile) rows.push(row('cpl', 'Pick-and-place file', 'fail', 'missing', 'no pick-and-place csv found'));
  if (bomFile && cplFile) {
    let bom, cpl;
    try { bom = readBom(text(bomFile)); cpl = readCpl(text(cplFile)); } catch (e) { rows.push(row('csv', 'BOM and placement files', 'fail', undefined, e.message)); }
    if (bom && cpl) {
      const bomSet = new Set(bom.flatMap(r => r.designators)), cplSet = new Set(cpl.map(r => r.designator));
      const dup = [...new Set(cpl.map(r => r.designator).filter((d, i, a) => a.indexOf(d) !== i))];
      const onlyCpl = [...cplSet].filter(d => !bomSet.has(d)), onlyBom = [...bomSet].filter(d => !cplSet.has(d));
      rows.push(row('cpl-in-bom', 'Every placed part is in the BOM', status(!onlyCpl.length), `${cplSet.size} placed`, onlyCpl.length ? `placed but not in the BOM: ${list(onlyCpl)}` : undefined));
      rows.push(row('bom-in-cpl', 'Every BOM part is placed', status(!onlyBom.length, 'warn'), `${bomSet.size} in BOM`, onlyBom.length ? `in the BOM but not placed (fine for through-hole or parts you fit by hand): ${list(onlyBom)}` : undefined));
      rows.push(row('cpl-duplicates', 'No designator placed twice', status(!dup.length), undefined, dup.length ? list(dup) : undefined));
      const missing = bom.filter(r => r.lcsc !== undefined && !/^C\d{2,}$/i.test(r.lcsc) && r.designators.some(d => cplSet.has(d)));
      // No LCSC column at all is not a pass: nothing was checked.
      if (!bom.some(r => r.lcsc !== undefined)) rows.push(row('lcsc', 'LCSC part numbers on assembled parts', 'fail', 'no column', 'the BOM has no LCSC / supplier part number column, so no assembled part has a number'));
      else rows.push(row('lcsc', 'LCSC part numbers on assembled parts', status(!missing.length), undefined, missing.length ? `missing or not a C-number: ${list(missing.flatMap(r => r.designators))}` : undefined));
      const badRot = cpl.filter(r => !Number.isFinite(r.rotation) || r.rotation < 0 || r.rotation >= 360 || !Number.isFinite(r.x) || !Number.isFinite(r.y));
      rows.push(row('cpl-values', 'Placement coordinates and rotations are numbers', status(!badRot.length), undefined, badRot.length ? list(badRot.map(r => r.designator)) : undefined));
      const odd = cpl.filter(r => Number.isFinite(r.rotation) && r.rotation % 90 !== 0);
      if (odd.length) rows.push(row('cpl-odd-rotation', 'Rotations that are not multiples of 90', 'warn', `${odd.length} parts`, `check these in the 3D preview at JLCPCB: ${list(odd.map(r => `${r.designator} ${r.rotation}`))}`));
      const fp = new Map(bom.flatMap(r => r.designators.map(d => [d, r.footprint])));
      const polar = cpl.filter(r => /^(?:U|IC|D|LED|Q|J|CN|P|USB)\d/i.test(r.designator) || /^C\d+$/i.test(r.designator) && /tant|elec|case|CAP-?(?:A|B|C|D)/i.test(String(fp.get(r.designator) ?? '')));
      rows.push(row('pin1', 'Pin 1 orientation', 'not-checked', `${polar.length} parts to check`, 'the files carry no pin data: open the preview report and compare these rotations with the 3D view JLCPCB shows after upload'));
      preview = { top: cpl.filter(r => r.layer === 'top').map(r => ({ ...r, footprint: fp.get(r.designator), watch: polar.includes(r) })), bottom: cpl.filter(r => r.layer === 'bottom').map(r => ({ ...r, footprint: fp.get(r.designator), watch: polar.includes(r) })) };
    }
  }
  const verdict = rows.some(r => r.status === 'fail') ? 'fail' : rows.some(r => r.status === 'warn') ? 'warn' : 'pass';
  return { verdict, rows, preview };
}

const startsWithZip = file => { const fd = openSync(file, 'r'); try { const b = Buffer.alloc(4); readSync(fd, b, 0, 4, 0); return b.equals(Buffer.from([0x50, 0x4b, 3, 4])); } finally { closeSync(fd); } };

/** Collect the package from a folder or a zip: newest Gerber zip, BOM csv and placement csv. */
export function loadPackage(path) {
  if (/^[\\/]{2}/.test(path)) throw new Error('network paths are not read: copy the files to a local folder');
  const st = statSync(path);
  const files = [];
  const addZip = f => { for (const e of readZip(readFileSync(f))) files.push(e); };
  if (st.isFile()) {
    if (!/\.zip$/i.test(path)) throw new Error('give a .zip (the Gerber export) or a folder holding the exports');
    addZip(path);
    path = dirname(path); // the BOM and placement files sit beside it
    scanFolder(path, false);
  } else scanFolder(path, true);
  function scanFolder(path, withZip) {
    const names = readdirSync(path).map(n => { try { const st = statSync(join(path, n)); return st.isFile() ? { n, t: st.mtimeMs, size: st.size } : null; } catch { return null; } }).filter(Boolean).sort((a, b) => b.t - a.t);
    // EasyEDA can leave the Gerber zip under a temporary GUID name (.tmp), so a .zip name or a zip header (PK) both count; the newest one wins
    const isZip = x => extname(x.n).toLowerCase() === '.zip' || (/\.tmp$/i.test(x.n) && x.size < MAX_ZIP && startsWithZip(join(path, x.n)));
    const zip = names.find(isZip);
    const tabular = /\.(?:csv|txt|tsv)$/i;
    const bom = names.find(x => /bom/i.test(x.n) && tabular.test(x.n));
    const cpl = names.find(x => /pick|cpl|placement|position|centroid/i.test(x.n) && tabular.test(x.n));
    if (zip && withZip) addZip(join(path, zip.n));
    for (const x of [bom, cpl]) if (x) { if (statSync(join(path, x.n)).size > MAX_FILE) throw new Error(`${x.n} is too large`); files.push({ name: x.n, data: readFileSync(join(path, x.n)) }); }
  }
  // csv files inside the zip count too (EasyEDA can bundle them)
  return files;
}

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Offline HTML: the checks, then a top and bottom plot of every placed part with an arrow for its rotation. */
export function renderFabReport(result, title = 'Fabrication package') {
  const color = { pass: '#1a7f37', warn: '#9a6700', fail: '#cf222e', 'not-checked': '#57606a' };
  const plot = (side, parts) => {
    if (!parts.length) return `<h2>${side}</h2><p>No parts.</p>`;
    const xs = parts.map(p => p.x).filter(Number.isFinite), ys = parts.map(p => p.y).filter(Number.isFinite);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const W = 800, k = Math.min((W - 60) / Math.max(x1 - x0, 1), 600 / Math.max(y1 - y0, 1));
    const px = x => 30 + (x - x0) * k, py = y => 30 + (y1 - y) * k; // y up, as on the board
    const marks = parts.filter(p => Number.isFinite(p.x) && Number.isFinite(p.y)).map(p => {
      const a = (Number(p.rotation) || 0) * Math.PI / 180, cx = px(p.x), cy = py(p.y), ex = cx + 9 * Math.cos(a), ey = cy - 9 * Math.sin(a);
      return `<g><circle cx="${cx}" cy="${cy}" r="${p.watch ? 5 : 3}" fill="${p.watch ? '#cf222e' : '#8c959f'}"/><line x1="${cx}" y1="${cy}" x2="${ex}" y2="${ey}" stroke="#0969da" stroke-width="1.5"/><title>${esc(p.designator)} rotation ${esc(p.rotation)}</title>${p.watch ? `<text x="${cx + 6}" y="${cy - 6}" font-size="9">${esc(p.designator)} ${esc(p.rotation)}</text>` : ''}</g>`;
    }).join('');
    return `<h2>${side} (${parts.length} parts)</h2><svg width="${W}" height="${Math.round((y1 - y0) * k + 60)}" style="border:1px solid #d0d7de;background:#fff">${marks}</svg>`;
  };
  return `<!doctype html><meta charset="utf-8"><title>${esc(title)}</title><style>body{font:14px system-ui;margin:24px;max-width:900px}td,th{padding:3px 8px;text-align:left;vertical-align:top}</style>
<h1>${esc(title)}: ${esc(result.verdict.toUpperCase())}</h1>
<table>${result.rows.map(r => `<tr><td style="color:${color[r.status]};font-weight:600">${esc(r.status)}</td><td>${esc(r.name)}</td><td>${esc(r.value ?? '')}</td><td>${esc(r.note ?? '')}</td></tr>`).join('')}</table>
<p><b>How to read the plots.</b> Blue line = the rotation written in the placement file (0&deg; points right). Red dots are parts where orientation matters (ICs, diodes, LEDs, transistors, connectors, polarised capacitors). The files do not say where pin 1 is, so compare these with the 3D preview JLCPCB shows after upload, and fix any part there before paying.</p>
${plot('Top', result.preview.top)}${plot('Bottom', result.preview.bottom)}`;
}
