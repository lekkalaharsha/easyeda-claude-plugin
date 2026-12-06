// Downloads the open-hardware boards used for the held-out review test into a cache folder OUTSIDE the repository.
// The files are Adafruit's and SparkFun's, licensed Creative Commons Attribution-ShareAlike: they are never committed or redistributed here.
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const CACHE = process.env.HELDOUT_CACHE || join(tmpdir(), 'easyeda-heldout');
export const BOARDS = [
  // tuning set: the reviewer was improved after seeing these (2026-12-06), so they no longer measure it
  { id: 'feather-stm32f405', set: 'tuning', repo: 'Adafruit-Feather-STM32F405-Express-PCB', file: 'Adafruit Feather STM32F405 Express.sch' },
  { id: 'feather-esp32-s3', set: 'tuning', repo: 'Adafruit-Feather-ESP32-S3-PCB', file: null },
  { id: 'feather-m4', set: 'tuning', repo: 'Adafruit-Feather-M4-Express-PCB', file: 'Adafruit Feather M4 Express.sch' },
  { id: 'feather-rp2040', set: 'tuning', repo: 'Adafruit-Feather-RP2040-PCB', file: 'Adafruit Feather RP2040.sch' },
  // validation set: first run recorded in docs/heldout.md, the reviewer was not changed for them
  { id: 'qtpy-esp32-s3', set: 'validation', repo: 'Adafruit-QT-Py-ESP32-S3-PCB', file: null },
  { id: 'metro-esp32-s3', set: 'validation', repo: 'Adafruit-Metro-ESP32-S3-PCB', file: null },
  { id: 'itsybitsy-m4', set: 'validation', repo: 'Adafruit-ItsyBitsy-M4-Express-PCB', file: null },
  { id: 'esp32-s3-tft-feather', set: 'validation', repo: 'Adafruit-ESP32-S3-TFT-Feather-PCB', file: null },
  // second designer (SparkFun, CC BY-SA); first run 2026-12-06 recorded in docs/heldout.md, reviewer not changed for them
  { id: 'sf-stm32-thing-plus', set: 'validation2', owner: 'sparkfun', dir: 'Hardware', repo: 'STM32_Thing_Plus', file: 'SparkFun_STM32 Thing Plus.sch' },
  { id: 'sf-micromod-stm32', set: 'validation2', owner: 'sparkfun', dir: 'Hardware', repo: 'MicroMod_STM32_Processor', file: 'MicroMod_STM32_Processor.sch' },
  { id: 'sf-promicro-rp2040', set: 'validation2', owner: 'sparkfun', dir: 'Hardware', repo: 'SparkFun_Pro_Micro-RP2040', file: 'SparkFun_ProMicro-RP2040.sch' },
  { id: 'sf-micromod-stm32wb5', set: 'validation2', owner: 'sparkfun', dir: 'Hardware', repo: 'MicroMod_Processor_STM32WB5MMG', file: 'MicroMod_Processor_STM32WB5MMG.sch' },
];

const get = async url => { const r = await fetch(url, { headers: { 'user-agent': 'easyeda-claude-plugin-benchmark' } }); if (!r.ok) throw new Error(`${url}: ${r.status}`); return r; };

export async function fetchBoard(b) {
  mkdirSync(CACHE, { recursive: true });
  const path = join(CACHE, `${b.id}.sch`);
  if (existsSync(path)) return path;
  let file = b.file;
  if (!file) { // pick the newest-looking .sch in the repository root
    const list = await (await get(`https://api.github.com/repos/${b.owner ?? 'adafruit'}/${b.repo}/contents/${b.dir ?? ''}`)).json();
    const sch = list.filter(f => f.name.endsWith('.sch')).map(f => f.name).sort();
    if (!sch.length) throw new Error(`${b.repo}: no .sch file in the repository root`);
    file = sch[sch.length - 1];
  }
  const meta = await (await get(`https://api.github.com/repos/${b.owner ?? 'adafruit'}/${b.repo}`)).json();
  const url = `https://raw.githubusercontent.com/${b.owner ?? 'adafruit'}/${b.repo}/${meta.default_branch}/${b.dir ? `${b.dir}/` : ''}${encodeURIComponent(file)}`;
  writeFileSync(path, Buffer.from(await (await get(url)).arrayBuffer()));
  writeFileSync(join(CACHE, `${b.id}.source.txt`), `${b.repo} ${file} (${meta.default_branch}); licence: CC BY-SA, see the repository's license.txt`);
  return path;
}
export const readBoardFile = path => readFileSync(path, 'utf8');
