// NOVA75 Configurator, version 1, step 1: connect and identify.
// This step sends NOTHING to the keyboard. It only reads what the browser already knows
// from the USB descriptors, and logs any input reports the vendor interfaces produce.

import { initLog, log, logText, clearLog, hex16 } from './log.js';
import { describe, logDescription, openVendorInterfaces, collectionText, ROLE_LABEL } from './hid.js';
import { EXPECTED, evaluate } from './identity.js';

const $ = (sel) => document.querySelector(sel);

const state = {
  devices: [], // HIDDevice objects of the one keyboard being shown
  verdict: 'none',
};

// ---------------------------------------------------------------- startup

initLog($('#log-list'), $('#log-count'));
log('INFO', 'page loaded; version 1 step 1 (identify only, nothing is sent to the keyboard)');

const unsupported = !('hid' in navigator) ? 'WebHID is not available in this browser. Use a desktop Chromium browser (Chrome, Edge, Brave, Opera).'
  : !window.isSecureContext ? 'WebHID needs a secure page. Open this over https:// or http://localhost, not a file:// path or a LAN address.'
  : null;

if (unsupported) {
  $('#unsupported').hidden = false;
  $('#unsupported').textContent = unsupported;
  $('#btn-connect').disabled = true;
  log('ERROR', unsupported);
} else {
  navigator.hid.addEventListener('connect', (e) => {
    if (e.device.vendorId !== EXPECTED.vendorId) return;
    log('EVENT', `USB connect: "${e.device.productName}" ${hex16(e.device.vendorId)}:${hex16(e.device.productId)}`);
    scheduleRefresh();
  });
  navigator.hid.addEventListener('disconnect', (e) => {
    if (e.device.vendorId !== EXPECTED.vendorId) return;
    log('EVENT', `USB disconnect: "${e.device.productName}" ${hex16(e.device.vendorId)}:${hex16(e.device.productId)}`);
    scheduleRefresh();
  });
  refresh('startup');
}

$('#btn-connect').addEventListener('click', connect);
$('#btn-forget').addEventListener('click', forget);
$('#btn-save-log').addEventListener('click', saveLog);
$('#btn-clear-log').addEventListener('click', () => { clearLog(); log('INFO', 'log cleared'); });
setupCopy();

// ---------------------------------------------------------------- connection

async function connect() {
  log('INFO', `opening the browser's device chooser (filter: vendor ${hex16(EXPECTED.vendorId)})`);
  let picked;
  try {
    picked = await navigator.hid.requestDevice({ filters: [{ vendorId: EXPECTED.vendorId }] });
  } catch (err) {
    log('ERROR', `requestDevice failed: ${err.name}: ${err.message}`);
    return;
  }
  if (!picked.length) {
    log('WARN', 'chooser closed without picking a device');
    return;
  }
  log('INFO', `browser granted ${picked.length} interface(s)`);
  // The chooser grants one physical device; reload the full list so every interface of it is included.
  await refresh('connect', picked[0]);
}

let refreshTimer = 0;
function scheduleRefresh() {
  // Interfaces connect and disconnect one by one; wait for them to settle.
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => refresh('usb event'), 400);
}

/** Load the authorised devices, pick one keyboard and show it. */
async function refresh(why, prefer) {
  const all = (await navigator.hid.getDevices()).filter((d) => d.vendorId === EXPECTED.vendorId);
  const groups = new Map();
  for (const d of all) {
    const key = `${d.vendorId}:${d.productId}:${d.productName}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(d);
  }
  let chosen = [];
  if (prefer) {
    chosen = groups.get(`${prefer.vendorId}:${prefer.productId}:${prefer.productName}`) ?? [prefer];
  } else if (groups.size) {
    chosen = [...groups.values()].find((g) => /nova\s*75/i.test(g[0].productName ?? '')) ?? [...groups.values()][0];
  }
  if (groups.size > 1) {
    log('WARN', `${groups.size} different Sonix devices are authorised in this browser; showing "${chosen[0].productName}". Use "Forget device" on the others if this is the wrong one.`);
  }
  if (why === 'startup' && chosen.length) log('INFO', 'found a previously authorised device');
  await show(chosen);
}

async function show(devs) {
  state.devices = devs;
  const infos = devs.map(describe);
  const result = evaluate(infos);
  state.verdict = result.verdict;

  if (devs.length) {
    log('INFO', `device: "${devs[0].productName}" VID ${hex16(devs[0].vendorId)} PID ${hex16(devs[0].productId)}, ${devs.length} interface(s) visible`);
    logDescription(devs);
    for (const c of result.checks) {
      const kind = c.status === 'fail' ? 'WARN' : 'INFO';
      log(kind, `check ${c.status.toUpperCase()}: ${c.label}: expected ${c.expected}; got ${c.actual}`);
    }
  }

  if (result.verdict === 'match') {
    log('INFO', 'verdict: MATCHES the documented wired NOVA75');
    // Opening an interface sends nothing; it lets us log anything the keyboard volunteers.
    const failed = await openVendorInterfaces(devs);
    if (failed.length) {
      state.verdict = 'open-failed';
      result.reasons = failed.map((f) => `${ROLE_LABEL[f.role]}: ${f.error.name}: ${f.error.message}`);
      log('ERROR', 'verdict: could not open the vendor interfaces; see the notes in the safety check');
    }
  } else if (result.verdict !== 'none') {
    log('ERROR', `verdict: ${result.verdict.toUpperCase()}. Stopped: nothing will be read or written.`);
    for (const r of result.reasons) log('ERROR', '  ' + r);
  }

  render(infos, result);
}

async function forget() {
  const devs = state.devices;
  for (const d of devs) {
    try {
      if (d.opened) await d.close();
      await d.forget();
    } catch (err) {
      log('ERROR', `forget failed: ${err.name}: ${err.message}`);
    }
  }
  log('INFO', `removed this browser's permission for ${devs.length} interface(s)`);
  await refresh('forget');
}

// ---------------------------------------------------------------- rendering

const VERDICT = {
  none: { cls: 'neutral', pill: ['idle', 'Not connected'], text: 'Connect the keyboard with a USB cable, then click <strong>Connect keyboard</strong>.' },
  match: { cls: 'ok', pill: ['ok', 'NOVA75 (as documented)'], text: '<strong>Matches the documented NOVA75 (wired).</strong> All identity and interface checks passed. Reading settings comes in step 2. Writing stays locked until you confirm those reads.' },
  variant: { cls: 'warn', pill: ['warn', 'Unknown NOVA75 variant'], text: '<strong>Stopped.</strong> This looks like a NOVA75, but not the one the docs describe (an ALT FN edition, perhaps). Nothing will be read or written. Click <strong>Copy</strong> on the log and send it to me so we can check it against the docs.' },
  mismatch: { cls: 'bad', pill: ['bad', 'Not a NOVA75'], text: '<strong>Stopped.</strong> This device does not match the documented NOVA75. Nothing will be read or written.' },
  bootloader: { cls: 'bad', pill: ['bad', 'Firmware-update mode'], text: '<strong>Stopped.</strong> The keyboard is in firmware-update (ISP) mode. This tool will not talk to it. Unplug it, plug it back in normally and reconnect.' },
  'open-failed': { cls: 'bad', pill: ['bad', 'Cannot open'], text: '<strong>The device matches, but the browser could not open its vendor interfaces.</strong> Close the official AULA driver and other tabs using the keyboard. On Linux, the hidraw devices need a udev rule (see the README).' },
};

function render(infos, result) {
  const v = VERDICT[state.verdict];
  const banner = $('#verdict');
  banner.className = `banner ${v.cls}`;
  banner.innerHTML = v.text; // static strings from VERDICT only
  if (result.reasons.length && state.verdict !== 'match') {
    const ul = document.createElement('ul');
    for (const r of result.reasons) {
      const li = document.createElement('li');
      li.textContent = r;
      ul.append(li);
    }
    banner.append(ul);
  }
  const pill = $('#status');
  pill.dataset.state = v.pill[0];
  pill.textContent = v.pill[1];
  $('#btn-forget').hidden = !state.devices.length;
  $('#btn-connect').textContent = state.devices.length ? 'Connect another' : 'Connect keyboard';

  // Identity table
  const rows = $('#identity-rows');
  rows.replaceChildren();
  if (!result.checks.length) {
    const tr = rows.insertRow();
    const td = tr.insertCell();
    td.colSpan = 4;
    td.className = 'muted';
    td.textContent = 'No device yet.';
  }
  for (const c of result.checks) {
    const tr = rows.insertRow();
    tr.insertCell().textContent = c.label;
    tr.insertCell().textContent = c.expected;
    tr.insertCell().textContent = c.actual;
    const td = tr.insertCell();
    td.className = 'result';
    td.dataset.status = c.status;
    td.textContent = { pass: '✓ pass', fail: '✗ fail', warn: '! check', info: 'info' }[c.status];
  }

  // Interfaces
  const list = $('#iface-list');
  list.replaceChildren();
  if (!infos.length) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = 'No device yet.';
    list.append(p);
  }
  const order = { config: 0, lcd: 1, other: 2 };
  infos.map((info, i) => ({ info, dev: state.devices[i] }))
    .sort((a, b) => order[a.info.role] - order[b.info.role])
    .forEach(({ info, dev }) => list.append(ifaceCard(info, dev)));
}

function ifaceCard(info, dev) {
  const box = document.createElement('div');
  box.className = 'iface';
  const head = document.createElement('div');
  head.className = 'iface-head';
  const title = document.createElement('strong');
  title.textContent = ROLE_LABEL[info.role];
  const opened = document.createElement('span');
  opened.className = `tag ${dev.opened ? 'ok' : ''}`;
  opened.textContent = dev.opened ? 'open (listening)' : 'not opened';
  head.append(title, opened);
  box.append(head);
  const ul = document.createElement('ul');
  if (!info.collections.length) {
    const li = document.createElement('li');
    li.textContent = 'no collections visible (hidden by the browser)';
    ul.append(li);
  }
  for (const c of info.collections) {
    const li = document.createElement('li');
    li.textContent = collectionText(c);
    ul.append(li);
  }
  box.append(ul);
  return box;
}

// ---------------------------------------------------------------- log tools

function setupCopy() {
  const button = $('#btn-copy-log');
  const run = () => copyLog(button);
  if ('command' in HTMLButtonElement.prototype) {
    // Invoker command; `command` events don't bubble, so listen in the capture phase.
    document.addEventListener('command', (e) => { if (e.command === '--copy-log') run(); }, true);
  } else {
    button.addEventListener('click', run);
  }
}

let copyTimer = 0;
async function copyLog(button) {
  const tip = button.nextElementSibling;
  let ok = true;
  try {
    await navigator.clipboard.writeText(logText());
  } catch {
    ok = false;
  }
  clearTimeout(copyTimer);
  tip.textContent = '';
  requestAnimationFrame(() => { tip.textContent = ok ? 'Copied' : 'Copy failed. Use Save .txt'; });
  copyTimer = setTimeout(() => { tip.textContent = ''; }, 2000);
}

function saveLog() {
  const blob = new Blob([logText()], { type: 'text/plain' });
  const a = document.createElement('a');
  const t = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  a.href = URL.createObjectURL(blob);
  a.download = `nova75-log-${t}.txt`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
