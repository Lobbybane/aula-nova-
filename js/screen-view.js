// The Screen page (#/screen): choose a GIF, crop it to 240 × 135, pick frames and speed, upload.
// The page can be used without a keyboard to prepare a GIF; uploading needs a keyboard whose
// identity checks passed and whose settings read back as documented.

import { log } from './log.js?v=2026.12.16-5';
import { openMedia, MediaError } from './media.js?v=2026.12.16-5';
import { Cropper, drawCropped, MAX_ZOOM } from './cropper.js?v=2026.12.16-5';
import {
  WIDTH, HEIGHT, MAX_FRAMES, MIN_MS, MAX_MS, PAGE_SIZE, pagesFor, pickFrames, shownMs, quantize, buildBuffer,
} from './screen.js?v=2026.12.16-5';

const $ = (sel) => document.querySelector(sel);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
/** Rough guess before the first upload measures it: about 80 ms per 4096-byte page. */
const GUESS_MS_PER_PAGE = 80;

let ctx; // { context(), setBusy(on, what), onUploaded(result) } from app.js
let media = null;
let cropper;
let selection = []; // [{ index, ms }] frames that will be sent, with their on-screen time
let playToken = 0;
let playing = !reducedMotion.matches;
let uploading = false;
let measuredMsPerPage = 0;

const work = document.createElement('canvas'); // 240 × 135 scratch canvas
work.width = WIDTH;
work.height = HEIGHT;
const workCtx = work.getContext('2d', { willReadFrequently: true });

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

  $('#zoom').max = String(MAX_ZOOM);
  $('#zoom').addEventListener('input', (e) => cropper.setZoom(Number(e.target.value)));
  $('#btn-center').addEventListener('click', () => cropper.center());
  $('#btn-play').addEventListener('click', () => { playing = !playing; restartPlayback(); });
  $('#speed').addEventListener('change', recompute);
  for (const r of document.querySelectorAll('input[name="trim"]')) r.addEventListener('change', recompute);
  $('#btn-upload').addEventListener('click', upload);
  window.addEventListener('beforeunload', (e) => { if (uploading) e.preventDefault(); });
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
  for (const el of [$('#file-input'), $('#speed'), $('#zoom'), $('#btn-center'), ...document.querySelectorAll('input[name="trim"]')]) el.disabled = uploading;
  $('#drop').toggleAttribute('data-disabled', uploading);
}

// ------------------------------------------------------------------ loading

async function loadFile(file) {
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
    media = await openMedia(file, (done, total) => {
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
  $('#file-meta').textContent = `${media.width} × ${media.height} pixels · ${n === 1 ? 'still picture' : `${n} frames`}`;
  log('INFO', `screen: opened "${file.name}" (${media.type}, ${media.width}×${media.height}, ${n} frame(s), ${(sum(media.durations) / 1000).toFixed(2)} s)`);
  $('#screen-work').hidden = false;
  $('#trim-count').textContent = String(n);
  $('#trim').hidden = n <= MAX_FRAMES;
  cropper.setMedia(media.width, media.height);
  $('#zoom').value = '1';
  recompute();
  update();
}

// ------------------------------------------------------------------ frames and timing

function recompute() {
  if (!media) return;
  const mode = document.querySelector('input[name="trim"]:checked')?.value ?? 'spread';
  const speed = Number($('#speed').value) || 1;
  selection = pickFrames(media.durations, mode).map((f) => ({ index: f.index, ms: f.ms / speed }));
  const n = media.durations.length;
  const still = n === 1;
  const loop = sum(selection.map((f) => shownMs(f.ms)));
  const pages = pagesFor(selection.length);

  const facts = [
    ['Frames', still ? 'One still picture' : n > MAX_FRAMES ? `${selection.length} of ${n} (the keyboard’s limit is ${MAX_FRAMES})` : String(n)],
  ];
  if (!still) facts.push(['One loop', `${(loop / 1000).toFixed(1)} seconds`]);
  facts.push(['To send', `${fmt(pages)} blocks (${(pages * PAGE_SIZE / 1048576).toFixed(1)} MB)`]);
  kv($('#gif-facts'), facts);

  const fast = selection.some((f) => f.ms < MIN_MS);
  const slow = selection.some((f) => f.ms > MAX_MS);
  const notes = [];
  if (!still && fast) notes.push(`Some frames are quicker than the keyboard’s shortest frame time (${MIN_MS} ms), so they’ll play a little slower.`);
  if (!still && slow) notes.push(`Some frames are longer than the keyboard’s longest frame time (${MAX_MS / 1000} s), so they’ll be cut to ${MAX_MS / 1000} s.`);
  $('#timing-note').textContent = notes.join(' ');
  $('#speed-row').hidden = still;
  $('#btn-play').hidden = still;

  const minutes = (pages * (measuredMsPerPage || GUESS_MS_PER_PAGE)) / 60000;
  $('#upload-summary').textContent = `Sends ${fmt(pages)} blocks to the keyboard. ${minutes < 1 ? 'Takes under a minute' : `Takes about ${Math.ceil(minutes)} minute${Math.ceil(minutes) > 1 ? 's' : ''}`}${measuredMsPerPage ? '' : ' (estimate)'}; keep the cable plugged in until it finishes.`;
  restartPlayback();
}

// ------------------------------------------------------------------ preview playback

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
    const frame = await media.frame(f.index);
    if (token !== playToken) { frame.release(); return; }
    cropper.setFrame(frame);
    renderPreview();
    if (!playing || selection.length === 1) return;
    await sleep(shownMs(f.ms));
    k = (k + 1) % selection.length;
  } while (token === playToken);
}

function onCropChange() {
  $('#zoom').value = String(cropper.zoom);
  renderPreview();
}

/** The preview shows exactly the 240 × 135 pixels, in the 16-bit colour the screen uses. */
function renderPreview() {
  if (!cropper.frame || !media) return;
  drawCropped(workCtx, cropper.frame.source, cropper.crop, media.width, media.height);
  const img = workCtx.getImageData(0, 0, WIDTH, HEIGHT);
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
  try {
    // 1. Draw every chosen frame at 240 × 135 with the crop.
    const frames = [];
    for (let i = 0; i < selection.length; i++) {
      label.textContent = `Preparing frame ${i + 1} of ${selection.length}…`;
      const f = await media.frame(selection[i].index);
      drawCropped(workCtx, f.source, cropper.crop, media.width, media.height);
      f.release();
      const img = workCtx.getImageData(0, 0, WIDTH, HEIGHT);
      frames.push({ rgba: img.data.slice(), ms: selection[i].ms });
      quantize(img.data);
      shown.push({ image: img, ms: shownMs(selection[i].ms) });
      bar.value = (i + 1) / selection.length * 0.05;
    }
    const buffer = buildBuffer(frames);
    const c = cropper.crop;
    log('INFO', `screen: built ${frames.length} frame(s) from "${name}", crop scale ${c.s.toFixed(3)} at (${c.ox.toFixed(1)}, ${c.oy.toFixed(1)}), ${buffer.length / PAGE_SIZE} pages`);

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
