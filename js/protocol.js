// NOVA75 configuration protocol over WebHID: 64-byte feature reports on interface 3
// (usage page 0xFF13, no report ID). Ported from codila125/nova75 (MIT), crates/nova75/src/device.rs
// and crates/nova75/src/lcd.rs.
//
// sendFeature() refuses any packet that isn't one of the begin / apply / read commands below.
// Writes are only sendable from inside their own method, after their data has been checked
// against the documented format (see each module):
// - the screen upload (04 72), from uploadScreen(): screen.js checkBuffer(), max 107 frames;
// - a built-in lighting effect (04 13), from setLighting(): lighting.js;
// - key remaps (04 11 normal layer, 04 27 Fn layer), from setRemap(): remap.js;
// - macros (04 19, 04 15), from setMacros(): macros.js;
// - function settings (04 17) and the screen clock (04 28), from setSettings() / setClock():
//   settings.js.
// While a write sends its data, sendFeature() accepts only the exact packets that write declared.

import { log, hex } from './log.js?v=2026.12.21-2';
import { checkBuffer, PAGE_SIZE } from './screen.js?v=2026.12.21-2';
import { muteInput } from './hid.js?v=2026.12.21-2';
import { LIGHT_OP, FINALIZE_OP, checkLightPacket } from './lighting.js?v=2026.12.21-2';
import { SETTINGS_OP, CLOCK_OP, checkSettingsPacket, checkClockPacket } from './settings.js?v=2026.12.21-2';
import { REMAP_OP, checkRemapTable } from './remap.js?v=2026.12.21-2';
import { MACRO_BEGIN_OP, MACRO_OP, checkMacroBuffer } from './macros.js?v=2026.12.21-2';

/** Delay after every send and every read, from the vendor config (`cmd_delaytime`). */
export const DELAY_MS = 35;
const TIMEOUT_MS = 2000;
/** Waits before asking again when the keyboard answers "busy" (04 18 00 ff). */
const BUSY_WAITS_MS = [250, 500, 1000, 2000];
const SCREEN_OP = 0x72;
const SCREEN_SLOT = 1; // the user image slot (nova75 and the official driver use 1)
/** nova75 waits 300 ms for each page's ACK; allow more for slower USB stacks. */
const PAGE_ACK_MS = 1000;
const MAX_MISSED_IN_A_ROW = 3;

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
  0x11: 'key remaps (normal layer)',
  0x13: 'lighting effect',
  0x15: 'macro upload',
  0x17: 'function settings',
  0x19: 'begin macro upload',
  0x27: 'key remaps (Fn layer)',
  0x28: 'screen clock',
  0x72: 'screen upload header',
  0xf0: 'finalize',
};

/** The only commands this version may send. Everything else is refused before it reaches USB. */
const ALLOWED_OPS = new Set(Object.values(OP));

export class ProtocolError extends Error {
  constructor(message, { busy = false } = {}) {
    super(message);
    this.name = 'ProtocolError';
    this.busy = busy;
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
    this.writeOps = new Set(); // commands a write method allows, only while it runs
    this.pending = null; // the exact data packets a write method is sending, in order
  }

  /** Run `fn` with the device to itself: transactions never interleave. */
  exclusive(fn) {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }

  async sendFeature(p, what) {
    if (p.length !== 64) throw new ProtocolError(`refusing to send a ${p.length}-byte packet`);
    if (this.pending) {
      // Data packets have no 04 header; only the next packet the running write declared is accepted.
      const next = this.pending[0];
      if (!next || !this.writeOps.size || next.some((b, i) => b !== p[i])) {
        log('ERROR', 'blocked a data packet that the running write didn’t declare; nothing sent', { iface: 'cfg', bytes: p });
        throw new ProtocolError('blocked an unexpected data packet');
      }
      this.pending.shift();
    } else if (p[0] !== 0x04 || !(ALLOWED_OPS.has(p[1]) || this.writeOps.has(p[1]))) {
      log('ERROR', `blocked: ${hex(p.subarray(0, 2))} is not an allowed command here; nothing sent`, { iface: 'cfg' });
      throw new ProtocolError('blocked a command this page doesn’t send');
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

  /**
   * Begin a transaction. A reply of 04 18 00 ff means the keyboard is busy (seen on a real board
   * right after a full read); wait and ask again a few times before giving up.
   */
  async begin(op = OP.BEGIN) {
    const what = opName(op);
    for (let attempt = 0; ; attempt++) {
      const reply = await this.query(command(op), what);
      if (reply[3] === 0x01) return reply;
      const busy = reply[0] === 0x04 && reply[1] === op && reply[3] === 0xff;
      if (!busy) throw new ProtocolError(`no ACK for ${what}: reply starts ${hex(reply.subarray(0, 8))}`);
      if (attempt >= BUSY_WAITS_MS.length) {
        throw new ProtocolError(`the keyboard stayed busy (reply ${hex(reply.subarray(0, 4))}) after ${attempt + 1} tries`, { busy: true });
      }
      log('WARN', `keyboard is busy (reply ${hex(reply.subarray(0, 4))}); waiting ${BUSY_WAITS_MS[attempt]} ms and asking again`, { iface: 'cfg' });
      await sleep(BUSY_WAITS_MS[attempt]);
    }
  }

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

  /**
   * One write transaction, as in nova75's send() functions:
   *   opener (04 18 begin, or 04 19 for macros; busy replies retried) → 04 <op> (ACK required)
   *   → data packets (the reply read after the last one if `readLast`) → 04 02 (ACK)
   *   → optional 04 F0 (`finalize`: 'send' or 'query').
   * Once opened, the transaction is always closed with 04 02. 04 F0 is only sent on success.
   * Only `op` (and 04 F0) can be sent, and only the packets in `data`, in order.
   * @returns the reply read after the last data packet, if `readLast`
   */
  #write({ what, problems, op, byte2 = 0, byte8, data, readLast = false, finalize = null, opener = OP.BEGIN }) {
    return this.exclusive(async () => {
      if (problems.length) {
        log('ERROR', `refusing to send ${what}: ${problems.join('; ')}`, { iface: 'cfg' });
        throw new ProtocolError(`refusing to send ${what}: ${problems.join('; ')}`);
      }
      const chunks = [];
      for (let i = 0; i < data.length; i += 64) chunks.push(data.slice(i, i + 64));
      log('INFO', `── ${what}: ${chunks.length} data packet(s) ──`, { iface: 'cfg' });
      this.writeOps = new Set([opener]);
      try {
        await this.begin(opener);
      } finally {
        this.writeOps = new Set();
      }
      let failure;
      let reply = null;
      try {
        this.writeOps = new Set([op]);
        await this.command(command(op, byte2, byte8), opName(op));
        this.pending = chunks.slice();
        for (let i = 0; i < chunks.length; i++) {
          await this.sendFeature(chunks[i], `${what} data ${i + 1}/${chunks.length}`);
          await sleep(DELAY_MS);
        }
        if (readLast) {
          reply = await this.getFeature(`reply to ${what} data`);
          await sleep(DELAY_MS);
        }
      } catch (err) {
        failure = err;
      } finally {
        this.pending = null;
        this.writeOps = new Set();
      }
      try {
        await this.apply();
      } catch (err) {
        failure ??= err;
      }
      if (failure) throw failure;
      if (finalize) {
        this.writeOps = new Set([FINALIZE_OP]);
        try {
          if (finalize === 'query') await this.query(command(FINALIZE_OP), opName(FINALIZE_OP));
          else {
            await this.sendFeature(command(FINALIZE_OP), opName(FINALIZE_OP));
            await sleep(DELAY_MS);
          }
        } finally {
          this.writeOps = new Set();
        }
      }
      return reply;
    });
  }

  /** Built-in lighting effect (light.rs): data with no reply, then 04 F0. */
  setLighting(packet) {
    return this.#write({ what: 'lighting effect', problems: checkLightPacket(packet), op: LIGHT_OP, byte8: 0x01, data: packet, finalize: 'send' });
  }

  /** Function settings (settings.rs): 04 17 with byte 2 = 01, data with no reply. */
  setSettings(packet) {
    return this.#write({ what: 'function settings', problems: checkSettingsPacket(packet), op: SETTINGS_OP, byte2: 0x01, byte8: 0x01, data: packet });
  }

  /** Screen clock (clock.rs): the keyboard echoes the time packet; the echo is returned. */
  setClock(packet) {
    return this.#write({ what: 'screen clock', problems: checkClockPacket(packet), op: CLOCK_OP, byte8: 0x01, data: packet, readLast: true });
  }

  /**
   * Key remaps for one layer (remap.rs): 9 packets, reply after the last, then 04 F0 with a reply.
   * @param {'normal'|'fn'} layer
   * @param {Uint8Array} table from buildRemapTable()
   * @param {Uint8Array|null} kept the table read back from the keyboard (normal layer), whose
   *   existing slots may be sent back unchanged
   */
  setRemap(layer, table, kept = null) {
    return this.#write({
      what: `key remaps (${layer === 'fn' ? 'Fn' : 'normal'} layer)`, problems: checkRemapTable(table, kept),
      op: REMAP_OP[layer], byte8: 0x09, data: table, readLast: true, finalize: 'query',
    });
  }

  /** Every macro at once (macros.rs): opened with 04 19 instead of 04 18. */
  setMacros(buffer) {
    return this.#write({
      what: 'macros', problems: checkMacroBuffer(buffer), opener: MACRO_BEGIN_OP,
      op: MACRO_OP, byte8: buffer.length / 64, data: buffer, readLast: true,
    });
  }

  /**
   * Upload a screen image: 04 18 → 04 72 (slot 1, page count in bytes 8–9) → one 4096-byte output
   * report per page on the screen interface, each answered by a 64-byte input report (01 5a 02 00)
   * → 04 02. Pages go as output reports (interrupt OUT), never as feature reports: nova75 notes that
   * SET_REPORT pages crash the firmware. Once begun, the transaction is always closed with 04 02.
   * @param {HIDDevice} lcd the opened screen interface (usage page 0xFF68)
   * @param {Uint8Array} buffer from buildBuffer()
   * @param {(sent: number, total: number) => void} onProgress
   */
  uploadScreen(lcd, buffer, onProgress = () => {}) {
    return this.exclusive(async () => {
      const problems = checkBuffer(buffer);
      if (problems.length) {
        log('ERROR', `refusing to upload: ${problems.join('; ')}`, { iface: 'lcd' });
        throw new ProtocolError(`refusing to upload: ${problems.join('; ')}`);
      }
      if (!lcd?.opened) throw new ProtocolError('the screen interface is not open');
      const pages = buffer.length / PAGE_SIZE;
      log('INFO', `── screen upload: ${buffer[0]} frame(s), ${pages} pages of ${PAGE_SIZE} B, slot ${SCREEN_SLOT} ──`, { iface: 'cfg' });

      await this.begin();
      const acks = ackQueue(lcd);
      let failure;
      let missed = 0;
      try {
        const header = command(SCREEN_OP, SCREEN_SLOT, 0);
        header[8] = pages & 0xff;
        header[9] = pages >> 8;
        this.writeOps = new Set([SCREEN_OP]);
        try {
          await this.command(header, opName(SCREEN_OP));
        } finally {
          this.writeOps = new Set();
        }
        let inARow = 0;
        for (let i = 0; i < pages; i++) {
          const page = buffer.subarray(i * PAGE_SIZE, (i + 1) * PAGE_SIZE);
          const t0 = performance.now();
          await withTimeout(lcd.sendReport(0, page), 'sendReport');
          const ack = await acks.next(PAGE_ACK_MS);
          const ms = Math.round(performance.now() - t0);
          const where = `page ${i + 1}/${pages}`;
          if (!ack) {
            missed++;
            inARow++;
            log('WARN', `${where}: sent, but no reply within ${PAGE_ACK_MS} ms`, { iface: 'lcd' });
            if (inARow >= MAX_MISSED_IN_A_ROW) throw new ProtocolError(`the screen stopped answering after ${where}`);
          } else {
            inARow = 0;
            if (ack[0] !== 0x01 || ack[1] !== 0x5a) {
              log('ERROR', `${where}: unexpected reply`, { iface: 'lcd', bytes: ack });
              throw new ProtocolError(`${where}: the reply starts ${hex(ack.subarray(0, 4))}, expected 01 5a`);
            }
            const usual = ack[2] === 0x02 && ack.subarray(3).every((b) => b === 0);
            // One line per page keeps the log readable; the first page also carries the header bytes.
            log('TX', `${where} · output report ${PAGE_SIZE} B → reply ${hex(ack.subarray(0, 4))}${usual ? '' : ' (unusual, below)'} · ${ms} ms`,
              { iface: 'lcd', bytes: i === 0 ? page.subarray(0, 256) : usual ? null : ack });
          }
          onProgress(i + 1, pages);
        }
      } catch (err) {
        failure = err;
      } finally {
        acks.stop();
      }
      try {
        await this.apply();
      } catch (err) {
        failure ??= err;
      }
      if (failure) throw failure;
      log('INFO', `screen upload finished: ${pages} pages${missed ? `, ${missed} without a reply` : ''}`, { iface: 'lcd' });
      return { pages, missed };
    });
  }
}


/** Collect the screen interface's input reports (page ACKs), muting the general input log meanwhile. */
function ackQueue(dev) {
  const got = [];
  let waiter = null;
  const onReport = (e) => {
    const bytes = new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength).slice();
    if (waiter) { waiter(bytes); waiter = null; } else got.push(bytes);
  };
  const unmute = muteInput(dev);
  dev.addEventListener('inputreport', onReport);
  return {
    next(timeout) {
      if (got.length) return Promise.resolve(got.shift());
      return new Promise((resolve) => {
        const timer = setTimeout(() => { waiter = null; resolve(null); }, timeout);
        waiter = (b) => { clearTimeout(timer); resolve(b); };
      });
    },
    stop() {
      dev.removeEventListener('inputreport', onReport);
      unmute();
    },
  };
}
