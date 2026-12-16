// The Screen page (#/screen): choose a GIF, crop it to 240 × 135, adjust its look and timing,
// upload. The page can be used without a keyboard to prepare a GIF; uploading needs a keyboard
// whose identity checks passed and whose settings read back as documented.
//
// Every option here only changes the pixels and frame times that are prepared in the browser.
// The upload itself (protocol.js uploadScreen) and its checks are the same whatever is chosen.

import { log } from './log.js?v=2026.12.16-9';
import { openMedia, MediaError, timingTest } from './media.js?v=2026.12.16-9';
import { Cropper, drawCropped, orientInto, turnedSize, MAX_ZOOM } from './cropper.js?v=2026.12.16-9';
import {
  WIDTH, HEIGHT, MAX_FRAMES, MIN_MS, MAX_MS, PAGE_SIZE, pagesFor, pickFrames, sequence, shownMs, quantize, dither, buildBuffer,
} from './screen.js?v=2026.12.16-9';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
/** Rough guess before the first upload measures it: about 80 ms per 4096-byte page. */
const GUESS_MS_PER_PAGE = 80;
const SPEEDS = [0.25, 1 / 3, 0.5, 2 / 3, 0.75, 1, 1.25, 1.5, 2, 3, 4];
const SPEED_TEXT = ['¼×', '⅓×', '½×', '⅔×', '¾×', '1× (as in the GIF)', '1¼×', '1½×', '2×', '3×', '4×'];

const LOOK_DEFAULTS = { rotate: 0, flipH: false, flipV: false, fit: 'fill', background: '#000000', brightness: 100, contrast: 100, saturation: 100, sharp: false, dither: false };
const TIMING_DEFAULTS = { direction: 'forward', timing: 'gif', speed: 5, fixedMs: 100, trim: 'spread' };

let ctx; // { context(), setBusy(on, what), onUploaded(result) } from app.js
let media = null;
let cropper;
let opts = { ...LOOK_DEFAULTS, ...TIMING_DEFAULTS, from: 0, to: 0 };
let selection = []; // [{ index, ms }] source frames that will be sent, with their time
let playToken = 0;
let playing = !reducedMotion.matches;
let uploading = false;
let measuredMsPerPage = 0;

const work = document.createElement('canvas'); // 240 × 135 scratch canvas
work.width = WIDTH;
work.height = HEIGHT;
const workCtx = work.getContext('2d', { willReadFrequently: true });
const turned = document.createElement('canvas'); // the current frame, turned and mirrored

export function initScreenView(hooks) {
  ctx = hooks;
  cropper = new Cropper($('#crop-canvas'), { onChange: onCropChange });

  const input = $('#file-input');
  input.addEventListener('change', () => { if (input.files[0]) loadFile(input.files[0]); input.value = ''; });
  const drop = $('#drop');
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.dataset.over = ''; });
  drop.addEventListener('dragleave', () => { delete drop.dataset.over; });
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    delete drop.dataset.over;
    const file = e.dataTransfer.files[0];
    if (file) loadFile(file);
  });
  $('#btn-timing-test').addEventListener('click', () => loadFile({ name: 'Timing test' }, timingTest()));

  // Crop
  $('#zoom').max = String(MAX_ZOOM);
  $('#zoom').addEventListener('input', (e) => cropper.setZoom(Number(e.target.value)));
  $('#btn-center').addEventListener('click', () => cropper.center());
  $('#btn-play').addEventListener('click', () => { playing = !playing; restartPlayback(); });
  $('#btn-rotate-left').addEventListener('click', () => setOrientation({ rotate: (opts.rotate + 270) % 360 }));
  $('#btn-rotate-right').addEventListener('click', () => setOrientation({ rotate: (opts.rotate + 90) % 360 }));
  $('#btn-flip-h').addEventListener('click', () => setOrientation({ flipH: !opts.flipH }));
  $('#btn-flip-v').addEventListener('click', () => setOrientation({ flipV: !opts.flipV }));
  for (const r of $$('input[name="fit"]')) r.addEventListener('change', () => { opts.fit = r.value; cropper.setMode(opts.fit); syncControls(); });
  $('#background').addEventListener('input', (e) => { opts.background = e.target.value; applyLook(); });

  // Look
  for (const id of ['brightness', 'contrast', 'saturation']) {
    $(`#${id}`).addEventListener('input', (e) => { opts[id] = Number(e.target.value); applyLook(); });
  }
  $('#sharp').addEventListener('change', (e) => { opts.sharp = e.target.checked; applyLook(); });
  $('#dither').addEventListener('change', (e) => { opts.dither = e.target.checked; applyLook(); });
  $('#btn-reset-look').addEventListener('click', resetLook);

  // Frames and timing
  $('#from').addEventListener('input', (e) => { opts.from = Number(e.target.value) - 1; if (opts.to < opts.from) opts.to = opts.from; recompute(); });
  $('#to').addEventListener('input', (e) => { opts.to = Number(e.target.value) - 1; if (opts.from > opts.to) opts.from = opts.to; recompute(); });
  for (const name of ['direction', 'timing', 'trim']) {
    for (const r of $$(`input[name="${name}"]`)) r.addEventListener('change', () => { opts[name] = r.value; recompute(); });
  }
  $('#speed').addEventListener('input', (e) => { opts.speed = Number(e.target.value); recompute(); });
  $('#fixed-ms').addEventListener('input', (e) => { opts.fixedMs = Number(e.target.value); recompute(); });
  $('#btn-reset-timing').addEventListener('click', () => {
    Object.assign(opts, TIMING_DEFAULTS, { from: 0, to: media ? media.durations.length - 1 : 0 });
    recompute();
  });

  $('#btn-upload').addEventListener('click', upload);
  window.addEventListener('beforeunload', (e) => { if (uploading) e.preventDefault(); });
  syncControls();
  update();
}

/** Called by app.js whenever the keyboard's state changes. */
export function update() {
  if (!ctx) return;
  const c = ctx.context();
  const btn = $('#btn-upload');
  const reason = !media ? 'Choose a GIF first.' : uploading ? '' : c.reason;
  btn.disabled = uploading || !media || !c.ready;
  btn.hidden = uploading;
  $('#upload-blocked').textContent = reason;
  $('#upload-blocked').hidden = !reason;
  for (const el of $$('#view-screen input, #view-screen select, #view-screen .step button:not(#btn-upload):not(#btn-play)')) el.disabled = uploading;
  $('#drop').toggleAttribute('data-disabled', uploading);
}

// ------------------------------------------------------------------ loading

/** Load a file, or (with `made`) a picture made by the page, such as the timing test. */
async function loadFile(file, made = null) {
  if (uploading) return;
  stopPlayback();
  cropper.clear();
  media?.close();
  media = null;
  $('#screen-work').hidden = true;
  setStatus('');
  const status = $('#file-status');
  status.textContent = `Reading ${file.name}…`;
  update();
  try {
    media = made ?? await openMedia(file, (done, total) => {
      if (total > 1 && (done % 10 === 0 || done === total)) status.textContent = `Reading ${file.name}… frame ${done} of ${total}`;
    });
  } catch (err) {
    status.textContent = err instanceof MediaError ? err.message : `This file couldn’t be opened: ${err.message}`;
    log('WARN', `screen: could not open "${file.name}": ${err.message}`);
    update();
    return;
  }
  const n = media.durations.length;
  status.textContent = '';
  $('#file-name').textContent = file.name;
  $('#file-meta').textContent = made ? `${n} numbered frames, ${media.durations[0]} ms each`
    : `${media.width} × ${media.height} pixels · ${n === 1 ? 'still picture' : `${n} frames`}`;
  $('#timing-test-help').hidden = !made;
  log('INFO', `screen: opened "${file.name}" (${media.type}, ${media.width}×${media.height}, ${n} frame(s), ${(sum(media.durations) / 1000).toFixed(2)} s)`);
  $('#screen-work').hidden = false;
  // A new picture starts upright, uncropped and with all its frames; look and speed choices stay.
  Object.assign(opts, { rotate: 0, flipH: false, flipV: false, from: 0, to: n - 1 });
  cropper.setMode(opts.fit);
  cropper.setMedia(media.width, media.height);
  applyLook(false);
  recompute();
  update();
}

// ------------------------------------------------------------------ look

/** The canvas filter for brightness, contrast and colour. */
const filterText = () => (opts.brightness === 100 && opts.contrast === 100 && opts.saturation === 100 ? 'none'
  : `brightness(${opts.brightness}%) contrast(${opts.contrast}%) saturate(${opts.saturation}%)`);
const look = () => ({ filter: filterText(), background: opts.background, smooth: !opts.sharp });

function applyLook(redraw = true) {
  cropper.setLook(look());
  syncControls();
  if (redraw) renderPreview();
}

function setOrientation(change) {
  Object.assign(opts, change);
  if (!media) return syncControls();
  const [w, h] = turnedSize(media.width, media.height, opts.rotate);
  cropper.setMedia(w, h);
  syncControls();
  restartPlayback();
}

function resetLook() {
  Object.assign(opts, LOOK_DEFAULTS);
  cropper.setMode(opts.fit);
  if (media) setOrientation({});
  applyLook();
}

/** Put every control in step with `opts`. */
function syncControls() {
  const pressed = (id, on) => $(id).setAttribute('aria-pressed', String(on));
  pressed('#btn-flip-h', opts.flipH);
  pressed('#btn-flip-v', opts.flipV);
  for (const name of ['fit', 'direction', 'timing', 'trim']) {
    for (const r of $$(`input[name="${name}"]`)) r.checked = r.value === opts[name];
  }
  $('#bg-row').hidden = opts.fit !== 'fit';
  $('#background').value = opts.background;
  for (const id of ['brightness', 'contrast', 'saturation']) setSlider(id, opts[id], `${opts[id]}%`);
  $('#sharp').checked = opts.sharp;
  $('#dither').checked = opts.dither;
  setSlider('speed', opts.speed, SPEED_TEXT[opts.speed]);
  setSlider('fixed-ms', opts.fixedMs, `${opts.fixedMs} ms · ${(1000 / opts.fixedMs).toFixed(opts.fixedMs > 100 ? 1 : 0)} frames a second`, 'fixed-out');
  $('#speed-row').hidden = opts.timing !== 'gif';
  $('#fixed-row').hidden = opts.timing !== 'fixed';
  if (media) {
    const n = media.durations.length;
    for (const [id, v] of [['from', opts.from], ['to', opts.to]]) {
      $(`#${id}`).max = String(n);
      setSlider(id, v + 1, `frame ${v + 1} of ${n}`, `${id}-out`, String(v + 1));
    }
  }
  $('#zoom').min = String(cropper.minZoom);
  $('#zoom').value = String(cropper.zoom);
}

/** Set a slider, its visible value and the value read out by screen readers. */
function setSlider(id, value, spoken, outId = `${id}-out`, shown = spoken) {
  const input = $(`#${id}`);
  input.value = String(value);
  input.setAttribute('aria-valuetext', spoken);
  $(`#${outId}`).textContent = shown;
}

// ------------------------------------------------------------------ frames and timing

function recompute() {
  if (!media) return syncControls();
  const n = media.durations.length;
  const still = n === 1;
  const seq = sequence(media.durations, { from: opts.from, to: opts.to, direction: opts.direction });
  const picked = pickFrames(seq.map((f) => f.ms), opts.trim);
  const speed = SPEEDS[opts.speed];
  selection = picked.map((f) => ({ index: seq[f.index].src, ms: opts.timing === 'fixed' ? opts.fixedMs : f.ms / speed }));

  const loop = sum(selection.map((f) => shownMs(f.ms)));
  const pages = pagesFor(selection.length);
  const facts = [
    ['Frames', still ? 'One still picture'
      : seq.length > MAX_FRAMES ? `${selection.length} of ${seq.length} (the keyboard’s limit is ${MAX_FRAMES})`
      : seq.length === n ? String(n) : `${seq.length} (of ${n} in the file)`],
  ];
  if (!still) facts.push(['One loop', `${(loop / 1000).toFixed(1)} seconds`]);
  facts.push(['To send', `${fmt(pages)} blocks (${(pages * PAGE_SIZE / 1048576).toFixed(1)} MB)`]);
  kv($('#gif-facts'), facts);

  $('#anim-controls').hidden = still;
  $('#btn-play').hidden = still;
  $('#trim').hidden = still || seq.length <= MAX_FRAMES;
  $('#trim-count').textContent = String(seq.length);

  const notes = [];
  if (!still && selection.some((f) => f.ms < MIN_MS)) notes.push(`Some frames are quicker than the keyboard’s shortest frame time (${MIN_MS} ms), so they’ll play a little slower.`);
  if (!still && selection.some((f) => f.ms > MAX_MS)) notes.push(`Some frames are longer than the keyboard’s longest frame time (${MAX_MS / 1000} s), so they’ll be cut to ${MAX_MS / 1000} s.`);
  $('#timing-note').textContent = notes.join(' ');

  const minutes = (pages * (measuredMsPerPage || GUESS_MS_PER_PAGE)) / 60000;
  $('#upload-summary').textContent = `Sends ${fmt(pages)} blocks to the keyboard. ${minutes < 1 ? 'Takes under a minute' : `Takes about ${Math.ceil(minutes)} minute${Math.ceil(minutes) > 1 ? 's' : ''}`}${measuredMsPerPage ? '' : ' (estimate)'}; keep the cable plugged in until it finishes.`;
  syncControls();
  restartPlayback();
}

// ------------------------------------------------------------------ frames and preview

/** Decode frame `index` and turn/mirror it as chosen, into `canvas`. */
async function preparedFrame(index, canvas) {
  const f = await media.frame(index);
  orientInto(canvas, f.source, media.width, media.height, opts);
  f.release();
  return canvas;
}

/** The final 240 × 135 pixels for a prepared frame, as the keyboard gets them (before RGB565). */
function finalPixels(source) {
  drawCropped(workCtx, source, cropper.crop, cropper.w, cropper.h, look());
  const img = workCtx.getImageData(0, 0, WIDTH, HEIGHT);
  if (opts.dither) dither(img.data);
  return img;
}

function stopPlayback() {
  playToken++;
}

function restartPlayback() {
  stopPlayback();
  $('#btn-play').textContent = playing ? 'Pause' : 'Play';
  $('#btn-play').setAttribute('aria-pressed', String(!playing));
  if (!media || uploading) return;
  play(playToken);
}

async function play(token) {
  let k = 0;
  do {
    const f = selection[k];
    if (!f) return;
    await preparedFrame(f.index, turned);
    if (token !== playToken) return;
    cropper.setFrame({ source: turned, release() {} });
    renderPreview();
    if (!playing || selection.length === 1) return;
    await sleep(shownMs(f.ms));
    k = (k + 1) % selection.length;
  } while (token === playToken);
}

function onCropChange() {
  $('#zoom').min = String(cropper.minZoom);
  $('#zoom').value = String(cropper.zoom);
  renderPreview();
}

/** The preview shows exactly the 240 × 135 pixels, in the 16-bit colour the screen uses. */
function renderPreview() {
  if (!cropper.frame || !media) return;
  const img = finalPixels(cropper.frame.source);
  quantize(img.data);
  $('#preview-canvas').getContext('2d').putImageData(img, 0, 0);
}

// ------------------------------------------------------------------ upload

async function upload() {
  const c = ctx.context();
  if (!media || uploading || !c.ready) return;
  const pages = pagesFor(selection.length);
  if (!(await confirmUpload(selection.length, pages))) {
    log('INFO', 'screen: upload cancelled at the confirmation');
    return;
  }
  uploading = true;
  stopPlayback();
  ctx.setBusy(true, 'upload');
  update();
  setStatus('');
  const bar = $('#upload-bar');
  const label = $('#upload-label');
  $('#upload-progress').hidden = false;
  bar.value = 0;

  const name = $('#file-name').textContent;
  const shown = []; // what the keyboard will show, for the picture on the home page
  const scratch = document.createElement('canvas');
  try {
    // 1. Draw every chosen frame at 240 × 135 with the crop and look.
    const frames = [];
    for (let i = 0; i < selection.length; i++) {
      label.textContent = `Preparing frame ${i + 1} of ${selection.length}…`;
      const img = finalPixels(await preparedFrame(selection[i].index, scratch));
      frames.push({ rgba: img.data.slice(), ms: selection[i].ms });
      quantize(img.data);
      shown.push({ image: img, ms: shownMs(selection[i].ms) });
      bar.value = (i + 1) / selection.length * 0.05;
    }
    const buffer = buildBuffer(frames);
    const cr = cropper.crop;
    log('INFO', `screen: built ${frames.length} frame(s) from "${name}", ${buffer.length / PAGE_SIZE} pages; crop scale ${cr.s.toFixed(3)} at (${cr.ox.toFixed(1)}, ${cr.oy.toFixed(1)}); options ${describeOptions()}`);

    // 2. Send it.
    const live = ctx.context();
    if (!live.ready) throw new Error(live.reason || 'the keyboard is no longer ready');
    const t0 = performance.now();
    const result = await live.kb.uploadScreen(live.lcd, buffer, (sent, total) => {
      bar.value = 0.05 + (sent / total) * 0.95;
      const rate = (performance.now() - t0) / sent;
      const left = Math.max(0, Math.round(((total - sent) * rate) / 1000));
      label.textContent = `Uploading… ${fmt(sent)} of ${fmt(total)} blocks · ${left > 59 ? `about ${Math.ceil(left / 60)} min` : `${left} s`} left`;
    });
    measuredMsPerPage = (performance.now() - t0) / result.pages;
    log('INFO', `screen: upload took ${((performance.now() - t0) / 1000).toFixed(1)} s (${measuredMsPerPage.toFixed(0)} ms per page)`);
    setStatus('ok', 'Uploaded. The keyboard now saves it: its screen shows a progress bar, then your GIF plays. If it doesn’t appear, switch the screen to its custom picture with the knob or the screen menu.');
    ctx.onUploaded({ name, frames: shown });
  } catch (err) {
    log('ERROR', `screen upload failed: ${err.message}`);
    const busy = err.busy ? 'The keyboard said it was busy. Wait a few seconds and try again. ' : '';
    setStatus('bad', `${busy}The upload didn’t finish (${err.message}). Nothing else on the keyboard was changed. If the screen looks wrong or the keyboard stops responding, unplug it, plug it back in, and upload again.`, true);
  } finally {
    uploading = false;
    $('#upload-progress').hidden = true;
    ctx.setBusy(false);
    recompute();
    update();
  }
}

/** One line for the log, so a pasted log says how the picture was prepared. */
function describeOptions() {
  const o = opts;
  return [
    `frames ${o.from + 1}-${o.to + 1}`, o.direction, o.timing === 'fixed' ? `${o.fixedMs} ms each` : `speed ${SPEEDS[o.speed].toFixed(2)}x`,
    `trim ${o.trim}`, `turn ${o.rotate}`, o.flipH && 'mirror', o.flipV && 'flip', o.fit, o.fit === 'fit' && `bg ${o.background}`,
    `filter ${filterText()}`, o.sharp && 'sharp', o.dither && 'dither',
  ].filter(Boolean).join(', ');
}

/** Ask before replacing the screen picture. Resolves true only for the Upload button. */
function confirmUpload(frames, pages) {
  const dialog = $('#confirm-upload');
  $('#confirm-text').textContent = `This sends ${frames === 1 ? 'your picture' : `${frames} frames`} (${fmt(pages)} blocks) to the keyboard and replaces what its screen shows now. The factory animation can’t be saved first, so this page can’t put it back.`;
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => {
      const ok = dialog.returnValue === 'upload';
      dialog.returnValue = '';
      resolve(ok);
    }, { once: true });
  });
}

function setStatus(kind, text = '', details = false) {
  const el = $('#upload-status');
  el.className = kind ? `notice ${kind}` : ''; // stays in the page so screen readers hear each change
  el.replaceChildren(text);
  if (details) {
    const a = document.createElement('a');
    a.href = '#/details';
    a.textContent = 'See the log';
    el.append(' ', a);
  }
}

// ------------------------------------------------------------------ helpers

const sum = (a) => a.reduce((x, y) => x + y, 0);
const fmt = (n) => n.toLocaleString('en');

function kv(dl, rows) {
  dl.replaceChildren();
  for (const [k, v] of rows) {
    const dt = document.createElement('dt');
    dt.textContent = k;
    const dd = document.createElement('dd');
    dd.textContent = v;
    dl.append(dt, dd);
  }
}
