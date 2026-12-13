import { EditState, createDefaultEditState } from '../types/editor';

export interface SessionSnapshot {
  imageBlob: Blob | null;
  editState: EditState | null;
  photoName?: string;
  lutIntensity?: number;
}

export interface SaveSessionOptions {
  immediate?: boolean;
  photoName?: string;
  lutIntensity?: number;
}

interface StoredMetaRecord {
  editState: EditState;
  photoName?: string;
  lutIntensity?: number;
  updatedAt: number;
}

const DB_NAME = 'luminaraw_session_db';
const DB_VERSION = 1;
const STORE_NAME = 'session';
const IMAGE_KEY = 'active_image_blob';
const META_KEY = 'active_edit_meta';
const DEBOUNCE_MS = 400;

let cachedDb: IDBDatabase | null = null;
let openPromise: Promise<IDBDatabase | null> | null = null;
let debounceTimer: number | null = null;
let lastPersistedBlob: Blob | null | undefined = undefined;

function openSessionDb(): Promise<IDBDatabase | null> {
  if (cachedDb) {
    return Promise.resolve(cachedDb);
  }
  if (openPromise) {
    return openPromise;
  }
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }

  openPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          if (cachedDb === db) {
            cachedDb = null;
          }
        };
        cachedDb = db;
        openPromise = null;
        resolve(db);
      };

      request.onerror = () => {
        openPromise = null;
        resolve(null);
      };

      request.onblocked = () => {
        openPromise = null;
        resolve(null);
      };
    } catch {
      openPromise = null;
      resolve(null);
    }
  });

  return openPromise;
}

function writeSnapshotToDb(
  db: IDBDatabase,
  imageBlob: Blob | null,
  editState: EditState,
  photoName?: string,
  lutIntensity?: number,
): void {
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);

    if (imageBlob !== lastPersistedBlob) {
      if (imageBlob) {
        store.put(imageBlob, IMAGE_KEY);
      } else {
        store.delete(IMAGE_KEY);
      }
      lastPersistedBlob = imageBlob;
    }

    const meta: StoredMetaRecord = {
      editState,
      photoName,
      lutIntensity,
      updatedAt: Date.now(),
    };
    store.put(meta, META_KEY);
  } catch {
    cachedDb = null;
  }
}

function persistNow(
  imageBlob: Blob | null,
  editState: EditState,
  photoName?: string,
  lutIntensity?: number,
): void {
  if (cachedDb) {
    writeSnapshotToDb(cachedDb, imageBlob, editState, photoName, lutIntensity);
    return;
  }

  void openSessionDb().then((db) => {
    if (db) {
      writeSnapshotToDb(db, imageBlob, editState, photoName, lutIntensity);
    }
  });
}

export function saveSession(
  imageBlob: Blob | null,
  editState: EditState,
  options?: SaveSessionOptions,
): void {
  if (debounceTimer !== null) {
    window.clearTimeout(debounceTimer);
    debounceTimer = null;
  }

  if (options?.immediate) {
    persistNow(imageBlob, editState, options.photoName, options.lutIntensity);
    return;
  }

  debounceTimer = window.setTimeout(() => {
    debounceTimer = null;
    persistNow(imageBlob, editState, options?.photoName, options?.lutIntensity);
  }, DEBOUNCE_MS);
}

export async function loadSession(): Promise<SessionSnapshot> {
  const db = await openSessionDb();
  if (!db) {
    return { imageBlob: null, editState: null };
  }

  return new Promise<SessionSnapshot>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const imageReq = store.get(IMAGE_KEY);
      const metaReq = store.get(META_KEY);

      tx.oncomplete = () => {
        const rawBlob = imageReq.result instanceof Blob ? imageReq.result : null;
        const rawMeta = metaReq.result as StoredMetaRecord | undefined;

        lastPersistedBlob = rawBlob;

        const restoredState = rawMeta?.editState
          ? {
              ...createDefaultEditState(),
              ...rawMeta.editState,
            }
          : null;

        resolve({
          imageBlob: rawBlob,
          editState: restoredState,
          photoName: rawMeta?.photoName,
          lutIntensity: rawMeta?.lutIntensity,
        });
      };

      tx.onerror = () => {
        resolve({ imageBlob: null, editState: null });
      };
    } catch {
      resolve({ imageBlob: null, editState: null });
    }
  });
}

export async function clearSession(): Promise<void> {
  if (debounceTimer !== null) {
    window.clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  lastPersistedBlob = undefined;

  const db = await openSessionDb();
  if (!db) return;

  return new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
