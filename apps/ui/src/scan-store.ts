import type { Content, FileFacts } from "@vlm/core";

/**
 * What this PC remembers between scans, so that it opens only new and changed
 * files and reads no file records from the database. Losing it costs time and
 * nothing else.
 */
export interface ScanMemory {
  /** What is on disk, by placeKey. */
  facts: Map<string, FileFacts>;
  /** What the database holds, by file ID. */
  saved: Map<string, Content>;
}

export interface ScanStore {
  load(uid: string): Promise<ScanMemory>;
  save(uid: string, memory: ScanMemory): Promise<void>;
}

const NAME = "vlm-scans";

function request<T>(open: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    open.addEventListener("success", () => resolve(open.result));
    open.addEventListener("error", () =>
      reject(open.error ?? new Error("The browser's storage failed")),
    );
  });
}

async function withStore<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const opening = indexedDB.open(NAME, 1);
  opening.addEventListener("upgradeneeded", () => opening.result.createObjectStore("memory"));
  const database = await request(opening);
  try {
    return await request(work(database.transaction("memory", mode).objectStore("memory")));
  } finally {
    database.close();
  }
}

export const scanStore: ScanStore = {
  async load(uid) {
    const memory = (await withStore("readonly", (store) => store.get(uid))) as
      ScanMemory | undefined;
    return memory ?? { facts: new Map(), saved: new Map() };
  },
  async save(uid, memory) {
    await withStore("readwrite", (store) => store.put(memory, uid));
  },
};
