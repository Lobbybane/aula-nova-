// NOVA75 Configurator, version 1, step 2: identify, read and back up. Nothing is written.

import { initLog, log, logText, clearLog, hex16 } from './log.js';
import { describe, logDescription, openVendorInterfaces, collectionText, roleOf, ROLE_LABEL } from './hid.js';
import { EXPECTED, evaluate } from './identity.js';
import { Nova75 } from './protocol.js';
import { readAll, buildBackup } from './reads.js';
import { renderKeyboard } from './keyboard.js';
import { KEYS, KEY_BY_INDEX, keyName } from './layout.js';
import { USER_LIGHT } from './parse.js';

const $ = (sel) => document.querySelector(sel);

const state = {
  devices: [], // HIDDevice objects of the one keyboard being shown
  verdict: 'none',
  kb: null, // Nova75 protocol wrapper on the configuration interface, when allowed
  busy: false,
  reads: null, // last readAll() result
};

// ---------------------------------------------------------------- startup

initLog($('#log-list'), $('#log-count'));
log('INFO', 'page loaded; version 1 step 2 (identify, read and back up; nothing is written)');
setupTabs();

const unsupported = !('hid' in navigator) ? 'WebHID is not available in this browser. Use desktop Chrome or Edge.'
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
$('#btn-read').addEventListener('click', readSettings);
$('#btn-backup').addEventListener('click', downloadBackup);
$('#btn-save-log').addEventListener('click', saveLog);
$('#btn-clear-log').addEventListener('click', () => { clearLog(); log('INFO', 'log cleared'); });
setupCopy();

// ---------------------------------------------------------------- tabs

function setupTabs() {
  const list = $('.tablist');
  const tabs = [...list.querySelectorAll('button')];
  const panels = tabs.map((t) => document.querySelector(`[role="tabpanel"][aria-labelledby="${t.id}"]`));
  const nativeFocusgroup = 'focusGroup' in HTMLElement.prototype;
  if (!nativeFocusgroup) {
    // Fallback for browsers without focusgroup: roles and a roving tabindex with arrow keys.
    list.setAttribute('role', 'tablist');
    for (const t of tabs) t.setAttribute('role', 'tab');
  }

  function select(tab, focus = false) {
    tabs.forEach((t, i) => {
      const on = t === tab;
      t.setAttribute('aria-selected', String(on));
      t.toggleAttribute('focusgroupstart', on);
      if (!nativeFocusgroup) t.tabIndex = on ? 0 : -1;
      panels[i].hidden = on ? false : 'until-found';
    });
    if (focus) tab.focus();
    tab.scrollIntoView({ block: 'nearest', inline: 'nearest', container: 'nearest' });
  }
  state.selectTab = (id) => select(document.getElementById(id));

  // Selection follows focus.
  list.addEventListener('focusin', (e) => { if (tabs.includes(e.target)) select(e.target); });
  list.addEventListener('click', (e) => { const t = e.target.closest('button'); if (t) select(t); });
  if (!nativeFocusgroup) {
    list.addEventListener('keydown', (e) => {
      const i = tabs.indexOf(document.activeElement);
      if (i < 0) return;
      const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (next === undefined) return;
      e.preventDefault();
      select(tabs[(next + tabs.length) % tabs.length], true);
    });
  }
  // Find-in-page can reveal a hidden panel: keep the tabs in step with it.
  panels.forEach((p, i) => p.addEventListener('beforematch', () => select(tabs[i])));
  select(tabs.find((t) => t.getAttribute('aria-selected') === 'true') ?? tabs[0]);
}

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
  await refresh('connect', picked[0]);
}

let refreshTimer = 0;
function scheduleRefresh() {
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
  // Same keyboard objects as before (e.g. another interface reconnected): keep the protocol wrapper.
  const sameDevices = devs.length === state.devices.length && devs.every((d) => state.devices.includes(d));
  state.devices = devs;
  if (!sameDevices) state.kb = null;
  const infos = devs.map(describe);
  const result = evaluate(infos);
  state.verdict = result.verdict;

  if (devs.length) {
    log('INFO', `device: "${devs[0].productName}" VID ${hex16(devs[0].vendorId)} PID ${hex16(devs[0].productId)}, ${devs.length} interface(s) visible`);
    logDescription(devs);
    for (const c of result.checks) {
      log(c.status === 'fail' ? 'WARN' : 'INFO', `check ${c.status.toUpperCase()}: ${c.label}: expected ${c.expected}; got ${c.actual}`);
    }
  } else {
    state.kb = null;
  }

  if (result.verdict === 'match') {
    log('INFO', 'verdict: MATCHES the documented wired NOVA75');
    // Opening an interface sends nothing; it lets us log anything the keyboard volunteers.
    const failed = await openVendorInterfaces(devs);
    if (failed.length) {
      state.verdict = 'open-failed';
      result.reasons = failed.map((f) => `${ROLE_LABEL[f.role]}: ${f.error.name}: ${f.error.message}`);
      log('ERROR', 'verdict: could not open the vendor interfaces; see the notes in the safety check');
    } else if (!state.kb) {
      const cfg = devs.find((d) => roleOf(describe(d).collections) === 'config');
      state.kb = new Nova75(cfg);
    }
  } else {
    state.kb = null;
    if (result.verdict !== 'none') {
      log('ERROR', `verdict: ${result.verdict.toUpperCase()}. Stopped: nothing will be read or written.`);
      for (const r of result.reasons) log('ERROR', '  ' + r);
    }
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

// ---------------------------------------------------------------- reading

async function readSettings() {
  if (!state.kb || state.busy) return;
  state.busy = true;
  updateReadControls();
  const wrap = $('#read-progress-wrap');
  const bar = $('#read-progress');
  const label = $('#read-progress-label');
  wrap.hidden = false;
  $('#read-verdict').hidden = true;
  log('INFO', 'reading all settings (read-only commands only)');
  try {
    state.reads = await readAll(state.kb, (done, total, what) => {
      bar.max = total;
      bar.value = done;
      label.textContent = what === 'done' ? 'Done' : `Reading ${what.toLowerCase()}…`;
    });
  } catch (err) {
    state.reads = { ok: false, sections: {}, problems: [err.message], warnings: [], readAt: new Date(), error: err };
    log('ERROR', `read failed: ${err.message}`);
  }
  state.busy = false;
  wrap.hidden = true;
  if (state.reads.ok) log('INFO', `read complete: every reply matches the docs${state.reads.warnings.length ? ` (${state.reads.warnings.length} warning(s))` : ''}`);
  renderReadout();
  updateReadControls();
}

function updateReadControls() {
  const btn = $('#btn-read');
  const hint = $('#read-hint');
  const ready = !!state.kb && state.verdict === 'match';
  btn.disabled = !ready || state.busy;
  btn.textContent = state.reads ? 'Read again' : 'Read settings';
  hint.textContent = state.busy ? 'Reading… keep the keyboard plugged in.'
    : ready ? 'Ready. Nothing will be changed.'
    : 'Connect a keyboard that passes the safety check first.';
  const canBackup = !state.busy && state.reads && Object.keys(state.reads.sections).length > 0;
  $('#btn-backup').disabled = !canBackup;
  $('#backup-hint').textContent = !state.reads ? 'Read the settings first.'
    : state.reads.ok ? '' : 'Some reads failed or looked wrong; the backup holds only what was read.';
}

// ---------------------------------------------------------------- rendering: device

const VERDICT = {
  none: { cls: 'neutral', pill: ['idle', 'Not connected'], text: 'Connect the keyboard with a USB cable, then click <strong>Connect keyboard</strong>.' },
  match: { cls: 'ok', pill: ['ok', 'NOVA75 (as documented)'], text: '<strong>Matches the documented NOVA75 (wired).</strong> All identity and interface checks passed. Open <strong>Current settings</strong> to read what is stored on the keyboard.' },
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
  if (result.reasons.length && state.verdict !== 'match') banner.append(list(result.reasons));
  const pill = $('#status');
  pill.dataset.state = v.pill[0];
  pill.textContent = v.pill[1];
  $('#btn-forget').hidden = !state.devices.length;
  $('#btn-connect').textContent = state.devices.length ? 'Connect another' : 'Connect keyboard';

  const rows = $('#identity-rows');
  rows.replaceChildren();
  if (!result.checks.length) {
    const td = rows.insertRow().insertCell();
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

  const ifaces = $('#iface-list');
  ifaces.replaceChildren();
  if (!infos.length) ifaces.append(el('p', 'No device yet.', 'muted'));
  const order = { config: 0, lcd: 1, other: 2 };
  infos.map((info, i) => ({ info, dev: state.devices[i] }))
    .sort((a, b) => order[a.info.role] - order[b.info.role])
    .forEach(({ info, dev }) => ifaces.append(ifaceCard(info, dev)));

  updateReadControls();
}

function ifaceCard(info, dev) {
  const box = el('div', null, 'iface');
  const head = el('div', null, 'iface-head');
  head.append(el('strong', ROLE_LABEL[info.role]), el('span', dev.opened ? 'open (listening)' : 'not opened', `tag ${dev.opened ? 'ok' : ''}`));
  box.append(head);
  const ul = document.createElement('ul');
  if (!info.collections.length) ul.append(el('li', 'no collections visible (hidden by the browser)'));
  for (const c of info.collections) ul.append(el('li', collectionText(c)));
  box.append(ul);
  return box;
}

// ---------------------------------------------------------------- rendering: readout

function renderReadout() {
  const r = state.reads;
  const banner = $('#read-verdict');
  banner.hidden = false;
  if (r.ok) {
    banner.className = 'banner ok';
    banner.innerHTML = '<strong>All replies match the documented format.</strong> Download a backup below before anything is changed in later steps.';
  } else {
    banner.className = 'banner bad';
    banner.innerHTML = '<strong>Stopped: a reply did not match the docs.</strong> Writing will stay locked. Copy the log and send it to me.'
      + (r.error ? ' If the keyboard stops responding, unplug it and plug it back in.' : '');
    banner.append(list(r.problems));
  }
  if (r.warnings.length) {
    const p = el('p', 'Notes:', 'note');
    banner.append(p, list(r.warnings));
  }

  const s = r.sections;
  $('#readout').hidden = !Object.keys(s).length;

  kv($('#dl-info'), s.info && [
    ['Firmware', s.info.value.versionText],
    ['VID:PID (reported)', `${hex16(s.info.value.vid)}:${hex16(s.info.value.pid)}`],
    ['Product', state.devices[0]?.productName ?? ''],
  ]);

  if (s.lighting) {
    const L = s.lighting.value;
    const isOff = L.mode === 0;
    const perKey = L.mode === USER_LIGHT;
    const rows = [['Effect', L.modeText]];
    if (!isOff) {
      if (!perKey) rows.push(['Colour', L.rainbow ? 'Rainbow' : colorNode(L.color)]);
      rows.push(['Brightness', meter(L.brightness, 5)]);
      if (!perKey) {
        rows.push(['Speed', meter(L.speed, 5)]);
        rows.push(['Direction', L.direction ? 'Reverse' : 'Forward']);
      }
    }
    kv($('#dl-light'), rows);
  } else kv($('#dl-light'), null);

  kv($('#dl-settings'), s.settings && [
    ['Sleep after', s.settings.value.sleepText],
    ['Key response', `Level ${s.settings.value.response} of 5`],
    ['Win key lock', onOff(s.settings.value.blockWin)],
    ['Alt+Tab lock', onOff(s.settings.value.blockAltTab)],
    ['Alt+F4 lock', onOff(s.settings.value.blockAltF4)],
    ['Fn switch', onOff(s.settings.value.fnSwitch)],
  ]);

  const kbEl = $('#kb-perkey');
  if (s.perkey) {
    const colors = s.perkey.value.colors;
    const active = s.lighting?.value.mode === USER_LIGHT;
    const lit = KEYS.filter((k) => colors.has(k.index)).length;
    $('#perkey-note').textContent = `${lit} of ${KEYS.length} keys have a stored colour. `
      + (active ? 'Per-key mode is active, so this is what the keyboard shows now.'
        : 'These are only shown when the lighting effect is set to per-key colours; it currently is not.');
    renderKeyboard(kbEl, (k) => {
      const c = colors.get(k.index);
      return c ? { color: c, title: `${k.label}: #${c.map((x) => x.toString(16).padStart(2, '0')).join('')}` } : { title: `${k.label}: no colour stored` };
    });
  } else {
    $('#perkey-note').textContent = 'Not read.';
    kbEl.replaceChildren();
  }

  const remapEl = $('#remap-list');
  remapEl.replaceChildren();
  if (!s.remap) remapEl.append(el('p', 'Not read.', 'muted'));
  else if (!s.remap.value.remaps.length) remapEl.append(el('p', 'No keys are remapped: every key does what is printed on it.'));
  else {
    remapEl.append(table(['Key', 'Now sends', 'Raw'], s.remap.value.remaps.map((m) => [
      KEY_BY_INDEX.has(m.index) ? keyName(KEY_BY_INDEX.get(m.index)) : `slot ${m.index} (not a key on this board)`, m.text, { text: m.slot, cls: 'mono' },
    ])));
  }

  const macroEl = $('#macro-list');
  macroEl.replaceChildren();
  if (!s.macros) macroEl.append(el('p', 'Not read.', 'muted'));
  else if (!s.macros.value.macros.length) macroEl.append(el('p', 'No macros stored.'));
  else {
    macroEl.append(table(['Macro', 'Events', 'Keys pressed'], s.macros.value.macros.map((m) => [
      `Macro ${m.number}`, String(m.events.length),
      String(m.events.filter((e) => e.kind === 'key down' || e.kind === 'mouse down').length),
    ])));
  }
}

function downloadBackup() {
  if (!state.reads) return;
  const backup = buildBackup(state.devices[0], state.reads);
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const t = state.reads.readAt.toISOString().replace(/[:.]/g, '-').slice(0, 19);
  download(blob, `nova75-backup-${t}.json`);
  log('INFO', `backup saved: ${Object.keys(backup.sections).length} section(s)`);
}

// ---------------------------------------------------------------- small DOM helpers

function el(tag, text, cls) {
  const e = document.createElement(tag);
  if (text != null) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}

function list(items) {
  const ul = document.createElement('ul');
  for (const t of items) ul.append(el('li', t));
  return ul;
}

function kv(dl, rows) {
  dl.replaceChildren();
  if (!rows) { dl.append(el('dt', 'Not read')); return; }
  for (const [k, v] of rows) {
    const dd = document.createElement('dd');
    v instanceof Node ? dd.append(v) : (dd.textContent = v);
    dl.append(el('dt', k), dd);
  }
}

function table(head, rows) {
  const wrap = el('div', null, 'table-wrap');
  const t = el('table', null, 'plain');
  const tr = t.createTHead().insertRow();
  for (const h of head) { const th = el('th', h); th.scope = 'col'; tr.append(th); }
  const body = t.createTBody();
  for (const r of rows) {
    const row = body.insertRow();
    for (const c of r) {
      const td = row.insertCell();
      if (typeof c === 'object') { td.textContent = c.text; td.className = c.cls; } else td.textContent = c;
    }
  }
  wrap.append(t);
  return wrap;
}

function colorNode(rgb) {
  const span = document.createElement('span');
  const sw = el('span', null, 'swatch');
  sw.style.background = `rgb(${rgb.join(' ')})`;
  span.append(sw, '#' + rgb.map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase());
  return span;
}

function meter(v, max) {
  const span = document.createElement('span');
  span.append(el('span', '●'.repeat(Math.min(v, max)) + '○'.repeat(Math.max(0, max - v)), 'meter'), ` ${v} of ${max}`);
  return span;
}

const onOff = (b) => (b ? 'On' : 'Off');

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
  const t = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  download(new Blob([logText()], { type: 'text/plain' }), `nova75-log-${t}.txt`);
}

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
