/**
 * What this browser keeps for playing without a server. One database, opened
 * directly rather than through localforage, because saves need to be read and
 * changed in a single transaction.
 */
const NAME = "romstho-device";
const STORES = ["saves", "shelf", "roms"] as const;
type StoreName = (typeof STORES)[number];

let opening: Promise<IDBDatabase> | null = null;

function open() {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    let request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => {
      for (let store of STORES) request.result.createObjectStore(store);
    };
    request.onsuccess = () => {
      let db = request.result;
      // a newer version of the app, in another tab, wants to upgrade it
      db.onversionchange = () => {
        db.close();
        opening = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      opening = null;
      reject(request.error);
    };
  });
  return opening;
}

/**
 * Run one transaction. `work` may chain requests, but must not await anything
 * else: transactions end as soon as they have nothing to do. Resolves once the
 * data is really on disk.
 */
export async function transact<T>(
  storeName: StoreName,
  mode: "readonly" | "readwrite",
  work: (store: IDBObjectStore, done: (result: T) => void) => void
): Promise<T> {
  let db = await open();
  return await new Promise<T>((resolve, reject) => {
    let transaction = db.transaction(storeName, mode);
    let result: T;
    work(transaction.objectStore(storeName), (value) => {
      result = value;
    });
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

export function read<T>(storeName: StoreName, key: string) {
  return transact<T | null>(storeName, "readonly", (store, done) => {
    let request = store.get(key);
    request.onsuccess = () => done(request.result ?? null);
  });
}

export function readAll<T>(storeName: StoreName) {
  return transact<T[]>(storeName, "readonly", (store, done) => {
    let request = store.getAll();
    request.onsuccess = () => done(request.result);
  });
}

export function write(storeName: StoreName, key: string, value: unknown) {
  return transact<void>(storeName, "readwrite", (store) => {
    store.put(value, key);
  });
}

export function erase(storeName: StoreName, key: string) {
  return transact<void>(storeName, "readwrite", (store) => {
    store.delete(key);
  });
}
