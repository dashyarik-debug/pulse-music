// Minimal promise-based IndexedDB wrapper for full-length offline audio blobs.
const DB_NAME = 'pulse-music-full-v2';
const DB_VERSION = 1;
const STORE = 'tracks';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('IndexedDB недоступен'));
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = () => {
        const handle = req.result;
        handle.onversionchange = () => {
          handle.close();
          dbPromise = null;
        };
        handle.onclose = () => {
          dbPromise = null;
        };
        resolve(handle);
      };
      req.onerror = () => {
        dbPromise = null;
        reject(req.error ?? new Error('IDB error'));
      };
    });
  }
  return dbPromise;
}

export async function idbPutTrack(id: string, blob: Blob): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(blob, id);
    tx.onabort = () => reject(tx.error ?? new Error('IDB abort'));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IDB put error'));
  });
}

export async function idbGetTrack(id: string): Promise<Blob | undefined> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).get(id);
    req.onsuccess = () => resolve((req.result as Blob | undefined) ?? undefined);
    req.onerror = () => reject(req.error ?? new Error('IDB get error'));
  });
}

export async function idbDeleteTrack(id: string): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(id);
    tx.onabort = () => reject(tx.error ?? new Error('IDB abort'));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IDB delete error'));
  });
}

export async function idbHasTrack(id: string): Promise<boolean> {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).getKey(id);
      req.onsuccess = () => resolve(req.result !== undefined);
      req.onerror = () => reject(req.error ?? new Error('IDB key error'));
    });
  } catch {
    return false;
  }
}
