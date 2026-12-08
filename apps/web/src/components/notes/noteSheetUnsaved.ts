/**
 * The device's own copy of note ink the server has not confirmed, kept in IndexedDB so a reload,
 * a crash or a sheet too big for localStorage never loses it. Cleared only after a save answers.
 */
const DB_NAME = "kotrai-note-sheets";
const STORE = "unsaved";

let opened: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  opened ??= new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return opened;
}

function run(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => { readonly result: unknown },
): Promise<unknown> {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        if (!db) return reject(new Error("IndexedDB unavailable"));
        try {
          const transaction = db.transaction(STORE, mode);
          const request = operation(transaction.objectStore(STORE));
          transaction.oncomplete = () => resolve(request.result);
          transaction.onerror = () => reject(transaction.error);
          transaction.onabort = () => reject(transaction.error);
        } catch (error) {
          reject(error);
        }
      }),
  );
}

interface Queue {
  next: string | null | undefined;
  drained: Promise<void>;
}
// One queue per sheet across engines, so a remounted sheet reads only after older writes land.
const queues = new Map<string, Queue>();

async function drain(threadKey: string, queue: Queue): Promise<void> {
  while (queue.next !== undefined) {
    const value = queue.next;
    queue.next = undefined;
    await run("readwrite", (store) =>
      value === null ? store.delete(threadKey) : store.put(value, threadKey),
    ).catch(() => undefined);
  }
  queues.delete(threadKey);
}

export interface UnsavedNoteInk {
  /** Rejects when the store can't be read, so a caller never mistakes that for "nothing kept". */
  readonly read: () => Promise<string | null>;
  /** The newest unconfirmed document, or null once the server has it; the latest call wins. */
  readonly write: (document: string | null) => void;
}

export function unsavedNoteInk(threadKey: string): UnsavedNoteInk {
  return {
    read: async () => {
      await queues.get(threadKey)?.drained;
      const value = await run("readonly", (store) => store.get(threadKey));
      return typeof value === "string" ? value : null;
    },
    write: (document) => {
      const queued = queues.get(threadKey);
      if (queued) {
        queued.next = document;
        return;
      }
      const queue: Queue = { next: document, drained: Promise.resolve() };
      queues.set(threadKey, queue);
      queue.drained = drain(threadKey, queue);
    },
  };
}
