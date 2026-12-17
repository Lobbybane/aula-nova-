// Remembers the last picture sent to the keyboard's screen from this browser, so the home page can
// show it on later visits. The keyboard can't send its screen back, so this is only what this
// browser last uploaded: it is kept in the browser (IndexedDB) and never sent anywhere.

const DB = 'nova75';
const STORE = 'screen';
const KEY = 'last';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run(mode, work) {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = work(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/** @param {{name: string, frames: {image: ImageData, ms: number}[], sentAt: number}} screen */
export function saveLastScreen(screen) {
  return run('readwrite', (s) => s.put(screen, KEY));
}

/** @returns {Promise<{name: string, frames: {image: ImageData, ms: number}[], sentAt: number} | undefined>} */
export async function loadLastScreen() {
  const v = await run('readonly', (s) => s.get(KEY));
  if (!v || !Array.isArray(v.frames) || !v.frames.length || !v.frames.every((f) => f.image instanceof ImageData)) return undefined;
  return v;
}

export function forgetLastScreen() {
  return run('readwrite', (s) => s.delete(KEY));
}
