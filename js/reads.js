// Read everything the keyboard can report, check it against the docs, and build a backup file.
// Read-only: only begin (04 18), apply (04 02) and the six read commands are sent.

import { log, hex } from './log.js?v=2026.12.21-3';
import { OP } from './protocol.js?v=2026.12.21-3';
import { parseInfo, parseSettings, parseLighting, parsePerKey, parseRemap, parseMacros } from './parse.js?v=2026.12.21-3';

/** In order: identity first, so a wrong answer stops everything after it. */
export const SECTIONS = [
  { key: 'info', label: 'Device info', op: OP.READ_INFO, packets: 1, parse: parseInfo, required: true },
  { key: 'settings', label: 'Function settings', op: OP.READ_SETTINGS, packets: 1, parse: parseSettings, required: true },
  { key: 'lighting', label: 'Lighting effect', op: OP.READ_LIGHT, packets: 1, parse: parseLighting, required: true },
  { key: 'perkey', label: 'Per-key colours', op: OP.READ_PERKEY, packets: 9, parse: parsePerKey, required: true },
  { key: 'remap', label: 'Key remaps (normal layer)', op: OP.READ_REMAP, packets: 9, parse: parseRemap, required: true },
  { key: 'macros', label: 'Macros', op: OP.READ_MACRO, packets: 48, parse: parseMacros, required: false },
];

/**
 * @param {import('./protocol.js').Nova75} kb
 * @param {(done: number, total: number, label: string) => void} onProgress
 * @returns {Promise<{ok: boolean, sections: object, problems: string[], warnings: string[], error?: Error}>}
 */
export async function readAll(kb, onProgress) {
  const result = { ok: false, sections: {}, problems: [], warnings: [], readAt: new Date() };
  const totalPackets = SECTIONS.reduce((n, s) => n + s.packets, 0);
  let done = 0;
  for (const s of SECTIONS) {
    onProgress(done, totalPackets, s.label);
    let data;
    try {
      data = await kb.read(s.op, s.packets);
    } catch (err) {
      result.error = err;
      result.problems.push(`${s.label}: ${err.message}`);
      log('ERROR', `${s.label} read failed: ${err.message}. Stopped; no further commands sent.`);
      return result;
    }
    const parsed = s.parse(data);
    result.sections[s.key] = { ...parsed, raw: data };
    for (const p of parsed.problems) result.problems.push(`${s.label}: ${p}`);
    for (const w of parsed.warnings) result.warnings.push(`${s.label}: ${w}`);
    for (const p of parsed.problems) log('ERROR', `${s.label}: ${p}`);
    for (const w of parsed.warnings) log('WARN', `${s.label}: ${w}`);
    if (!parsed.problems.length) log('INFO', `${s.label}: reply matches the documented format`);
    done += s.packets;
    if (s.required && parsed.problems.length) {
      log('ERROR', `${s.label} does not match the docs. Stopped; no further commands sent.`);
      return result;
    }
  }
  onProgress(totalPackets, totalPackets, 'done');
  result.ok = !result.problems.length;
  return result;
}

/** Plain JSON backup of every raw read, one hex line per 64-byte packet, plus decoded values. */
export function buildBackup(device, result) {
  const sections = {};
  for (const s of SECTIONS) {
    const sec = result.sections[s.key];
    if (!sec) continue;
    const packets = [];
    for (let i = 0; i < sec.raw.length; i += 64) packets.push(hex(sec.raw.subarray(i, i + 64)));
    sections[s.key] = {
      label: s.label,
      readCommand: hex([0x04, s.op]),
      packets,
      decoded: toJson(sec.value),
      problems: sec.problems,
      warnings: sec.warnings,
    };
  }
  return {
    format: 'nova75-configurator-backup',
    formatVersion: 1,
    createdAt: result.readAt.toISOString(),
    createdBy: 'aula-nova- configurator (version 1, step 2)',
    device: {
      productName: device.productName,
      vendorId: '0x' + device.vendorId.toString(16).padStart(4, '0'),
      productId: '0x' + device.productId.toString(16).padStart(4, '0'),
      firmware: result.sections.info?.value.versionText ?? null,
    },
    notIncluded: [
      'Fn-layer key remaps: the keyboard has no command to read them back',
      'Screen image or animation: the keyboard has no command to read it back',
    ],
    sections,
  };
}

function toJson(v) {
  return JSON.parse(JSON.stringify(v, (_, x) => (x instanceof Map ? Object.fromEntries(x) : x)));
}
