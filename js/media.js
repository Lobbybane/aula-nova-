// Open a GIF or still picture in the browser and hand out its frames, fully composited.
// Uses the browser's ImageDecoder (WebCodecs), which Chrome and Edge have on Windows, macOS and
// Linux; still pictures fall back to createImageBitmap(). Nothing here talks to the keyboard.

import { normalDelay, STILL_MS } from './screen.js?v=2026.12.16-5';

/** Recognise the file by its first bytes; file names and types can't be trusted. */
function sniff(b) {
  const ascii = (from, to) => String.fromCharCode(...b.subarray(from, to));
  if (ascii(0, 4) === 'GIF8') return 'image/gif';
  if (b[0] === 0x89 && ascii(1, 4) === 'PNG') return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

export class MediaError extends Error {}

/**
 * @param {File} file
 * @param {(done: number, total: number) => void} [onProgress]
 * @returns {Promise<{name, type, width, height, durations: number[], frame(i): Promise<{source, release()}>, close()}>}
 */
export async function openMedia(file, onProgress) {
  const data = await file.arrayBuffer();
  const type = sniff(new Uint8Array(data, 0, Math.min(16, data.byteLength)));
  if (!type) throw new MediaError('This file isn’t a picture this page can read. Choose a GIF, PNG, JPEG or WebP file.');

  if ('ImageDecoder' in window && (await ImageDecoder.isTypeSupported(type))) {
    let dec;
    try {
      dec = new ImageDecoder({ data, type });
      await dec.tracks.ready;
      await dec.completed;
    } catch (err) {
      dec?.close();
      throw new MediaError(`This file couldn’t be read (${err.message}). It may be damaged.`);
    }
    const count = dec.tracks.selectedTrack?.frameCount ?? 0;
    if (!count) {
      dec.close();
      throw new MediaError('This file has no pictures in it.');
    }
    // Read every frame once for its size and duration (GIFs only store timing per frame).
    const durations = [];
    let width = 0, height = 0;
    for (let i = 0; i < count; i++) {
      const { image } = await dec.decode({ frameIndex: i });
      if (i === 0) { width = image.displayWidth; height = image.displayHeight; }
      durations.push(count > 1 ? normalDelay((image.duration ?? 0) / 1000) : STILL_MS);
      image.close();
      onProgress?.(i + 1, count);
    }
    return {
      name: file.name, type, width, height, durations,
      async frame(i) {
        const { image } = await dec.decode({ frameIndex: i });
        return { source: image, release: () => image.close() };
      },
      close: () => dec.close(),
    };
  }

  if (type === 'image/gif') {
    throw new MediaError('This browser can’t read animated GIFs. Update Chrome or Edge to the latest version.');
  }
  let bitmap;
  try {
    bitmap = await createImageBitmap(new Blob([data], { type }));
  } catch (err) {
    throw new MediaError(`This picture couldn’t be read (${err.message}).`);
  }
  return {
    name: file.name, type, width: bitmap.width, height: bitmap.height, durations: [STILL_MS],
    async frame() { return { source: bitmap, release() {} }; },
    close: () => bitmap.close(),
  };
}
