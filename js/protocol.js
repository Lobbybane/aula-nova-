// NOVA75 configuration protocol over WebHID: 64-byte feature reports on interface 3
// (usage page 0xFF13, no report ID). Ported from codila125/nova75 (MIT), crates/nova75/src/device.rs.
//
// Version 1 step 2 is READ-ONLY. sendFeature() refuses any packet that isn't one of the
// begin / apply / read commands below, so nothing this file sends can change the keyboard.

import { log, hex } from './log.js?v=2026.12.16-4';

/** Delay after every send and every read, from the vendor config (`cmd_delaytime`). */
export const DELAY_MS = 35;
const TIMEOUT_MS = 2000;

export const OP = {
  APPLY: 0x02,
  READ_INFO: 0x05,
  READ_REMAP: 0x10,
  READ_LIGHT: 0x12,
  READ_MACRO: 0x14,
  READ_SETTINGS: 0x16,
  BEGIN: 0x18,
  READ_PERKEY: 0x22,
};

const OP_NAME = {
  0x02: 'apply (close transaction)',
  0x05: 'read device info',
  0x10: 'read key remaps',
  0x12: 'read lighting',
  0x14: 'read macros',
  0x16: 'read function settings',
  0x18: 'begin transaction',
  0x22: 'read per-key colours',
};

/** The only commands this version may send. Everything else is refused before it reaches USB. */
const ALLOWED_OPS = new Set(Object.values(OP));

export class ProtocolError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ProtocolError';
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function withTimeout(promise, what) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new ProtocolError(`${what} timed out after ${TIMEOUT_MS} ms`)), TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** A `04 <op>` command packet with optional byte 2 and byte 8 values. */
export function command(op, byte2 = 0, byte8 = 0) {
  const p = new Uint8Array(64);
  p[0] = 0x04;
  p[1] = op;
  p[2] = byte2;
  p[8] = byte8;
  return p;
}

const opName = (op) => OP_NAME[op] ?? `op 0x${op.toString(16).padStart(2, '0')}`;

export class Nova75 {
  /** @param {HIDDevice} dev the opened configuration interface (usage page 0xFF13) */
  constructor(dev) {
    this.dev = dev;
    this.queue = Promise.resolve();
    this.noted65 = false;
  }

  /** Run `fn` with the device to itself: transactions never interleave. */
  exclusive(fn) {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }

  async sendFeature(p, what) {
    if (p.length !== 64) throw new ProtocolError(`refusing to send a ${p.length}-byte packet`);
    if (p[0] !== 0x04 || !ALLOWED_OPS.has(p[1])) {
      log('ERROR', `blocked: ${hex(p.subarray(0, 2))} is not a read-only command; nothing sent`, { iface: 'cfg' });
      throw new ProtocolError('blocked a non-read command (this version is read-only)');
    }
    log('TX', `${what} · feature report`, { iface: 'cfg', bytes: p });
    await withTimeout(this.dev.sendFeatureReport(0, p), 'sendFeatureReport');
  }

  async getFeature(what) {
    const dv = await withTimeout(this.dev.receiveFeatureReport(0), 'receiveFeatureReport');
    let u = new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength).slice();
    // Some platforms hand back the report-ID byte (0) in front of the 64 data bytes.
    if (u.length === 65 && u[0] === 0) {
      if (!this.noted65) log('INFO', 'browser returns 65-byte feature reports (leading report ID 0); using the last 64', { iface: 'cfg' });
      this.noted65 = true;
      u = u.slice(1);
    } else if (u.length !== 64) {
      log('ERROR', `unexpected feature report length ${u.length}`, { iface: 'cfg', bytes: u });
      throw new ProtocolError(`expected a 64-byte reply, got ${u.length} bytes`);
    }
    log('RX', `${what} · feature report`, { iface: 'cfg', bytes: u });
    return u;
  }

  /** Send, wait, read the reply, wait. No ACK check. */
  async query(p, what) {
    await this.sendFeature(p, what);
    await sleep(DELAY_MS);
    const reply = await this.getFeature(`reply to ${what}`);
    await sleep(DELAY_MS);
    return reply;
  }

  /** query(), then require the ACK: the reply echoes the command with byte 3 = 01. */
  async command(p, what) {
    const reply = await this.query(p, what);
    if (reply[3] !== 0x01) {
      throw new ProtocolError(`no ACK for ${what}: reply starts ${hex(reply.subarray(0, 8))}`);
    }
    return reply;
  }

  begin() { return this.command(command(OP.BEGIN), opName(OP.BEGIN)); }
  apply() { return this.command(command(OP.APPLY), opName(OP.APPLY)); }

  /**
   * Framed read: 04 18 → 04 <op> (packet count in byte 8) → GET_REPORTs → 04 02.
   * The transaction is always closed with 04 02, even on error: a read left open makes the
   * keyboard refuse every later command.
   */
  read(op, packets) {
    return this.exclusive(async () => {
      log('INFO', `── ${opName(op)}: ${packets} packet(s) ──`, { iface: 'cfg' });
      await this.begin();
      let data;
      let failure;
      try {
        data = await this.readPackets(op, packets);
      } catch (err) {
        failure = err;
      }
      try {
        await this.apply();
      } catch (err) {
        failure ??= err;
      }
      if (failure) throw failure;
      return data;
    });
  }

  /**
   * The firmware only sometimes ACKs before the data (it depends on timing), so the first reply
   * counts as data unless it is exactly the ACK. No data packet can look like the ACK.
   */
  async readPackets(op, packets) {
    const request = command(op, 0, packets);
    const ack = request.slice();
    ack[3] = 0x01;
    const what = opName(op);
    const first = await this.query(request, what);
    const total = packets * 64;
    const chunks = [];
    const isAck = first.subarray(0, 16).every((b, i) => b === ack[i]);
    if (!isAck) {
      if (first[0] === request[0] && first[1] === request[1]) {
        throw new ProtocolError(`${what}: keyboard echoed the command without ACK (${hex(first.subarray(0, 8))})`);
      }
      chunks.push(first);
    }
    let have = chunks.length * 64;
    let n = chunks.length;
    while (have < total) {
      n += 1;
      const chunk = await this.getFeature(`${what} data ${n}/${packets}`);
      chunks.push(chunk);
      have += 64;
      await sleep(DELAY_MS);
    }
    const out = new Uint8Array(total);
    chunks.forEach((c, i) => out.set(c, i * 64));
    return out;
  }
}
