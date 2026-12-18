/** Tiny IndexedDB wrapper. All lesson data lives on the phone. The API key is NOT stored here. */
import type { Item } from '../lesson/srs';
import type { LessonKind, PartId } from '../lesson/plan';

export interface TranscriptLine {
  who: 'you' | 'tutor' | 'app';
  text: string;
  at: string;
}

export interface LessonRecord {
  id: string;
  number: number;
  fullNumber: number | null;
  short: boolean;
  kind: LessonKind;
  topic: number;
  /** Course lesson (1-42). Missing on records made before the fixed course. */
  unit?: number;
  /** id and number of the past lesson this one redoes */
  redoOf?: { id: string; number: number };
  startedAt: string;
  endedAt?: string;
  completed: boolean;
  partsReached: PartId[];
  summary?: string;
  mainMistake?: string;
  practiceSentence?: string;
  assessment?: { solid: string; weak: string; repeat: string };
  results: { itemId: string; german: string; correct: boolean; said?: string; at: string }[];
  itemsAdded: string[];
  transcript: TranscriptLine[];
}

export interface Meta {
  id: 'meta';
  currentTopic: number;
  lessonCount: number;
  fullLessonCount: number;
  topicsMastered: number[];
  /** Next course lesson; missing until the first lesson of the fixed course is finished. */
  currentUnit?: number;
  /** Finished course lessons. */
  unitsDone?: number[];
  lastBackupAt?: string;
  lastBackupReminderAt?: string;
  createdAt: string;
}

export interface ResumeState {
  id: 'resume';
  lessonId: string;
  elapsedMs: number;
  partIndex: number;
  partStartedAtMs: number;
  handle?: string;
  handleAt?: string;
  savedAt: string;
}

const DB_NAME = 'german-tutor';
const DB_VERSION = 1;
export const STORES = ['items', 'lessons', 'kv'] as const;
type StoreName = (typeof STORES)[number];

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDb(factory: IDBFactory = indexedDB): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = factory.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('items')) db.createObjectStore('items', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('lessons')) db.createObjectStore('lessons', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

/** For tests. */
export function resetDbForTests(): void {
  dbPromise = null;
}

function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(store: StoreName, mode: IDBTransactionMode): Promise<IDBObjectStore> {
  const db = await openDb();
  return db.transaction(store, mode).objectStore(store);
}

/** Resolves only once the write is committed, so a dropped connection loses nothing. */
async function putCommitted(store: StoreName, value: unknown): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction(store, 'readwrite');
    t.objectStore(store).put(value);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const db = {
  async allItems(): Promise<Item[]> {
    return wrap((await tx('items', 'readonly')).getAll());
  },
  async putItem(item: Item): Promise<void> {
    await putCommitted('items', item);
  },
  async allLessons(): Promise<LessonRecord[]> {
    const all: LessonRecord[] = await wrap((await tx('lessons', 'readonly')).getAll());
    return all.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  },
  async getLesson(id: string): Promise<LessonRecord | undefined> {
    return wrap((await tx('lessons', 'readonly')).get(id));
  },
  async putLesson(l: LessonRecord): Promise<void> {
    await putCommitted('lessons', l);
  },
  async deleteLesson(id: string): Promise<void> {
    const db0 = await openDb();
    await new Promise<void>((resolve, reject) => {
      const t = db0.transaction('lessons', 'readwrite');
      t.objectStore('lessons').delete(id);
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  },
  async getMeta(): Promise<Meta> {
    const m: Meta | undefined = await wrap((await tx('kv', 'readonly')).get('meta'));
    return (
      m ?? {
        id: 'meta',
        currentTopic: 1,
        lessonCount: 0,
        fullLessonCount: 0,
        topicsMastered: [],
        createdAt: new Date().toISOString(),
      }
    );
  },
  async putMeta(m: Meta): Promise<void> {
    await putCommitted('kv', m);
  },
  async getResume(): Promise<ResumeState | undefined> {
    return wrap((await tx('kv', 'readonly')).get('resume'));
  },
  async putResume(r: ResumeState): Promise<void> {
    await putCommitted('kv', r);
  },
  async clearResume(): Promise<void> {
    const db0 = await openDb();
    await new Promise<void>((resolve, reject) => {
      const t = db0.transaction('kv', 'readwrite');
      t.objectStore('kv').delete('resume');
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  },
  async clearAll(): Promise<void> {
    const db0 = await openDb();
    await new Promise<void>((resolve, reject) => {
      const t = db0.transaction([...STORES], 'readwrite');
      for (const s of STORES) t.objectStore(s).clear();
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  },
};

/** Ask the browser not to evict our data. */
export async function requestPersistence(): Promise<boolean> {
  try {
    if (navigator.storage?.persisted && (await navigator.storage.persisted())) return true;
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}
