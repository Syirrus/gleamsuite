import type { FileKind } from "@gleamsuite/core";

/**
 * Edits the server has not confirmed, kept in this browser so closing the tab does not lose them. One record per open
 * document: the whole document as the person had it, so it can also become a file of its own when it can no longer
 * be added to the original. Written only while edits cannot reach the server, and deleted once they have.
 */
export interface UnsentCopy {
  /** File, person and tab, so two tabs never overwrite each other's copy. */
  key: string;
  fileId: string;
  /** Null for a guest on a share link. */
  userId: string | null;
  name: string;
  kind: FileKind;
  /** Which edition of the document this belongs to; a restored version starts a new one. */
  epoch: number;
  state: Uint8Array;
  savedAt: number;
}

const DB = "gleamsuite-unsent";
const STORE = "copies";

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "key" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    // Some private windows never answer.
    setTimeout(() => reject(new Error("This browser did not open its storage")), 3000);
  }).catch((err) => {
    opening = null;
    throw err;
  });
  return opening;
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const request = work(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = tx.onerror = () => reject(tx.error ?? request.error);
    // Do not wait for this page to come round again: it may be closing.
    if (mode === "readwrite") tx.commit?.();
  });
}

/** Stores a copy. False when this browser cannot (storage full or turned off). */
export async function keepCopy(copy: UnsentCopy): Promise<boolean> {
  try {
    await run("readwrite", (store) => store.put(copy));
    return true;
  } catch {
    return false;
  }
}

export async function dropCopies(keys: string[]): Promise<void> {
  for (const key of keys) await run("readwrite", (store) => store.delete(key)).catch(() => {});
}

/** Every copy this person may see here: their own, and those a guest made in this browser. Newest first. */
export async function listCopies(userId: string | null): Promise<UnsentCopy[]> {
  try {
    const all = await run<UnsentCopy[]>("readonly", (store) => store.getAll());
    return all.filter((c) => c.userId === null || c.userId === userId).sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return [];
  }
}

export const copiesOf = async (fileId: string, userId: string | null) => (await listCopies(userId)).filter((c) => c.fileId === fileId);
