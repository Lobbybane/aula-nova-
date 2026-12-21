// The keyboard's 240 × 135 screen: frame choice, timing and the upload buffer.
// Format from codila125/nova75 (MIT), docs/PROTOCOL.md and crates/nova75/src/lcd.rs:
//
//   [0]        frame count (1–107)
//   [1..N]     per-frame delay in 20 ms units (the docs' "centiseconds / 2"), at least 1
//   [..255]    FF
//   [256..]    frames, 240 × 135 pixels each, RGB565 little-endian (64,800 bytes per frame)
//   padding    FF up to a whole number of 4096-byte pages
//
// The firmware does not check the size it is sent: more than 107 frames would overwrite other
// data in the keyboard's flash. buildBuffer() and checkBuffer() both refuse anything larger.

export const WIDTH = 240;
export const HEIGHT = 135;
export const MAX_FRAMES = 107; // the official driver's gif_maxframes for the NOVA75
export const PAGE_SIZE = 4096;
export const HEADER_LEN = 256;
export const FRAME_BYTES = WIDTH * HEIGHT * 2;
export const MIN_MS = 30; // the official driver's per-frame range
export const MAX_MS = 500;
export const STILL_MS = 100; // delay used for a still picture (as nova75 does)

/** Pages (4096 bytes each) needed for `frames` frames. */
export const pagesFor = (frames) => Math.ceil((HEADER_LEN + frames * FRAME_BYTES) / PAGE_SIZE);
export const MAX_PAGES = pagesFor(MAX_FRAMES); // 1,693

/** Browsers play GIF frames marked 0–10 ms at 100 ms; do the same so the timing matches. */
export const normalDelay = (ms) => (!ms || ms <= 10 ? 100 : ms);

/**
 * Choose which frames to send.
 * - 'spread': keep frames evenly spread over the whole animation; each kept frame stands in for
 *   the ones skipped after it, so one loop lasts as long as the original.
 * - 'first': keep the first `max` frames and drop the rest.
 * @param {number[]} durations milliseconds per source frame
 * @returns {{index: number, ms: number}[]}
 */
export function pickFrames(durations, mode = 'spread', max = MAX_FRAMES) {
  const n = durations.length;
  if (n <= max) return durations.map((ms, index) => ({ index, ms }));
  if (mode === 'first') return durations.slice(0, max).map((ms, index) => ({ index, ms }));
  const starts = Array.from({ length: max }, (_, k) => Math.floor((k * n) / max));
  return starts.map((index, k) => {
    const end = k + 1 < max ? starts[k + 1] : n;
    let ms = 0;
    for (let i = index; i < end; i++) ms += durations[i];
    return { index, ms };
  });
}

/**
 * The order frames play in, before the 107-frame limit: source frames `from`..`to` (inclusive),
 * played forwards, backwards, or forwards then back ('bounce', without repeating the end frames).
 * @returns {{src: number, ms: number}[]}
 */
export function sequence(durations, { from = 0, to = durations.length - 1, direction = 'forward' } = {}) {
  const lo = Math.max(0, Math.min(from, to)), hi = Math.min(durations.length - 1, Math.max(from, to));
  const fwd = [];
  for (let i = lo; i <= hi; i++) fwd.push({ src: i, ms: durations[i] });
  if (direction === 'reverse') return fwd.reverse();
  if (direction === 'bounce' && fwd.length > 2) return fwd.concat(fwd.slice(1, -1).reverse());
  return fwd;
}

/** Delay byte for a frame: 20 ms units, kept within the official driver's 30–500 ms. */
export const delayByte = (ms) => Math.max(1, Math.round(Math.min(MAX_MS, Math.max(MIN_MS, ms)) / 20));

/** How long the keyboard will really show a frame, in ms. */
export const shownMs = (ms) => delayByte(ms) * 20;

/**
 * On a real NOVA75 every frame showed for about 40 ms whatever delay byte it was given (the stock
 * animation is 40 ms a frame too), so a frame that should show longer is sent several times.
 */
export const KEYBOARD_FRAME_MS = 40;

/**
 * How many times to send each frame so the keyboard, showing every copy for about
 * KEYBOARD_FRAME_MS, plays close to the chosen times. If that's more than `max` frames in all,
 * every frame gets proportionally fewer copies (at least one each).
 * @param {number[]} msList the chosen time of each frame (at most `max` of them)
 * @returns {number[]} copies per frame, each at least 1
 */
export function repeatPlan(msList, max = MAX_FRAMES, pace = KEYBOARD_FRAME_MS) {
  const plan = (p) => msList.map((ms) => Math.max(1, Math.round(Math.max(MIN_MS, ms) / p)));
  const count = (p) => plan(p).reduce((a, b) => a + b, 0);
  if (count(pace) <= max) return plan(pace);
  // Too many: treat each copy as longer (the same for every frame, so frames keep their
  // proportions) until they fit.
  let lo = pace, hi = pace;
  while (count(hi) > max) hi *= 2;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (count(mid) > max) lo = mid; else hi = mid;
  }
  return plan(hi);
}

/** Write 240 × 135 RGBA pixels into `out` at `at` as RGB565 little-endian. */
export function packRgb565(rgba, out, at) {
  for (let i = 0, j = at; i < rgba.length; i += 4, j += 2) {
    const v = ((rgba[i] >> 3) << 11) | ((rgba[i + 1] >> 2) << 5) | (rgba[i + 2] >> 3);
    out[j] = v & 0xff;
    out[j + 1] = v >> 8;
  }
}

// 4 × 4 ordered-dither thresholds (Bayer).
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/**
 * Ordered dithering for RGB565 (in place): nudges each pixel by a position-dependent fraction of
 * one colour step, so gradients turn into fine patterns instead of visible bands.
 */
export function dither(rgba, width = WIDTH) {
  for (let i = 0, p = 0; i < rgba.length; i += 4, p++) {
    const t = (BAYER[((Math.floor(p / width) & 3) << 2) | (p % width & 3)] + 0.5) / 16;
    rgba[i] = Math.min(255, Math.floor(rgba[i] + t * 8));
    rgba[i + 1] = Math.min(255, Math.floor(rgba[i + 1] + t * 4));
    rgba[i + 2] = Math.min(255, Math.floor(rgba[i + 2] + t * 8));
  }
  return rgba;
}

/** Reduce RGBA pixels to the colours RGB565 can show (in place), for an honest preview. */
export function quantize(rgba) {
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i] >> 3, g = rgba[i + 1] >> 2, b = rgba[i + 2] >> 3;
    rgba[i] = (r << 3) | (r >> 2);
    rgba[i + 1] = (g << 2) | (g >> 4);
    rgba[i + 2] = (b << 3) | (b >> 2);
    rgba[i + 3] = 255;
  }
  return rgba;
}

/**
 * The upload buffer for frames of 240 × 135 RGBA pixels.
 * @param {{rgba: Uint8ClampedArray, ms: number}[]} frames
 */
export function buildBuffer(frames) {
  if (!frames.length) throw new Error('no frames to upload');
  if (frames.length > MAX_FRAMES) throw new Error(`${frames.length} frames; the keyboard holds at most ${MAX_FRAMES}`);
  const buf = new Uint8Array(pagesFor(frames.length) * PAGE_SIZE).fill(0xff);
  buf[0] = frames.length;
  frames.forEach((f, i) => {
    if (f.rgba.length !== WIDTH * HEIGHT * 4) throw new Error(`frame ${i + 1} is not ${WIDTH} × ${HEIGHT}`);
    buf[1 + i] = delayByte(f.ms);
    packRgb565(f.rgba, buf, HEADER_LEN + i * FRAME_BYTES);
  });
  return buf;
}

/** Check a buffer against the format above before anything is sent. Returns the problems found. */
export function checkBuffer(buf) {
  const problems = [];
  if (!(buf instanceof Uint8Array)) return ['not a byte buffer'];
  const pages = buf.length / PAGE_SIZE;
  const n = buf[0];
  if (!Number.isInteger(pages) || pages < 1) problems.push(`${buf.length} bytes is not a whole number of 4096-byte pages`);
  if (n < 1 || n > MAX_FRAMES) problems.push(`frame count ${n} is outside 1–${MAX_FRAMES}`);
  else if (pages !== pagesFor(n)) problems.push(`${pages} pages for ${n} frames; expected ${pagesFor(n)}`);
  if (pages > MAX_PAGES) problems.push(`${pages} pages is more than the ${MAX_PAGES} the screen area holds`);
  for (let i = 1; i <= n && i < HEADER_LEN; i++) {
    if (buf[i] < 1 || buf[i] > MAX_MS / 20 + 1) { problems.push(`frame ${i} delay byte ${buf[i]} is out of range`); break; }
  }
  for (let i = 1 + n; i < HEADER_LEN; i++) {
    if (buf[i] !== 0xff) { problems.push(`header byte ${i} is ${buf[i]}, expected ff`); break; }
  }
  return problems;
}

/**
 * Decode an upload buffer back into what the keyboard will show: 240 × 135 RGBA frames (RGB565
 * colours widened as quantize() does) and how long each is shown.
 * @returns {{image: ImageData, ms: number}[]}
 */
export function framesFromBuffer(buf, limit = buf[0]) {
  const out = [];
  for (let f = 0; f < Math.min(buf[0], limit); f++) {
    const image = new ImageData(WIDTH, HEIGHT);
    const d = image.data;
    for (let p = 0, j = HEADER_LEN + f * FRAME_BYTES; p < d.length; p += 4, j += 2) {
      const v = buf[j] | (buf[j + 1] << 8);
      const r = v >> 11, g = (v >> 5) & 63, b = v & 31;
      d[p] = (r << 3) | (r >> 2);
      d[p + 1] = (g << 2) | (g >> 4);
      d[p + 2] = (b << 3) | (b >> 2);
      d[p + 3] = 255;
    }
    out.push({ image, ms: buf[1 + f] * 20 });
  }
  return out;
}
