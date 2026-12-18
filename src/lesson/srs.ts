/**
 * Simple spaced repetition. The APP decides what is due, not the model.
 * - A miss: due again at the next lesson (due = now), and stays due for the rest of that lesson
 *   even if a later attempt in the same lesson is correct.
 * - Correct: the gap grows 1 → 3 → 7 → 16 → 35 ... days.
 */

export interface Item {
  id: string;
  german: string;
  english: string;
  article?: string; // der / die / das, nouns only
  plural?: string; // nouns only
  topic: number;
  kind: 'word' | 'phrase';
  right: number;
  wrong: number;
  streak: number;
  intervalDays: number;
  lastSeen?: string; // ISO
  due: string; // ISO
  createdAt: string; // ISO
  lastSaid?: string; // what the learner actually said last time
  lastMissLessonId?: string;
  lastMissAt?: string;
}

const DAY = 86_400_000;

export function normalizeGerman(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFC')
    .replace(/^(der|die|das)\s+/, '')
    .replace(/[.,!?;:"'„“”‚‘’()¿¡-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function newItem(
  fields: { german: string; english: string; article?: string; plural?: string; topic: number; kind?: 'word' | 'phrase' },
  now: Date,
): Item {
  const article = fields.article?.trim().toLowerCase() || undefined;
  return {
    id: crypto.randomUUID(),
    german: fields.german.trim(),
    english: fields.english.trim(),
    article,
    plural: fields.plural?.trim() || undefined,
    topic: fields.topic,
    kind: fields.kind ?? (fields.german.trim().split(/\s+/).length > 1 && !article ? 'phrase' : 'word'),
    right: 0,
    wrong: 0,
    streak: 0,
    intervalDays: 0,
    due: now.toISOString(), // new items come up in the next lesson's review
    createdAt: now.toISOString(),
  };
}

export function nextInterval(prevDays: number, streak: number): number {
  if (streak <= 1) return 1;
  if (prevDays < 3) return 3;
  return Math.round(prevDays * 2.2);
}

/** Returns an updated copy. */
export function applyResult(item: Item, correct: boolean, said: string | undefined, lessonId: string, now: Date): Item {
  const it: Item = { ...item, lastSeen: now.toISOString(), lastSaid: said ?? item.lastSaid };
  if (!correct) {
    it.wrong++;
    it.streak = 0;
    it.intervalDays = 0;
    it.due = now.toISOString();
    it.lastMissLessonId = lessonId;
    it.lastMissAt = now.toISOString();
    return it;
  }
  it.right++;
  if (it.lastMissLessonId === lessonId) {
    // Corrected within the same lesson: good, but it still comes back next lesson.
    it.due = now.toISOString();
    return it;
  }
  it.streak++;
  it.intervalDays = nextInterval(it.intervalDays, it.streak);
  it.due = new Date(startOfDay(now).getTime() + it.intervalDays * DAY).toISOString();
  return it;
}

function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

export function isDue(item: Item, now: Date): boolean {
  return new Date(item.due).getTime() <= now.getTime();
}

/**
 * Pick items for review: due items first (missed-last-time first, then most overdue),
 * between min and max. If fewer are due, top up with the least recently seen items.
 */
export function selectForReview(items: Item[], now: Date, min = 8, max = 10): { due: Item[]; extra: Item[] } {
  const due = items
    .filter((i) => isDue(i, now))
    .sort((a, b) => {
      const ar = a.streak === 0 && a.wrong > 0 ? 1 : 0; // currently on a miss
      const br = b.streak === 0 && b.wrong > 0 ? 1 : 0;
      if (ar !== br) return br - ar;
      return new Date(a.due).getTime() - new Date(b.due).getTime();
    })
    .slice(0, max);
  let extra: Item[] = [];
  if (due.length < min) {
    const chosen = new Set(due.map((i) => i.id));
    extra = items
      .filter((i) => !chosen.has(i.id))
      .sort((a, b) => (a.lastSeen ?? a.createdAt).localeCompare(b.lastSeen ?? b.createdAt))
      .slice(0, min - due.length);
  }
  return { due, extra };
}

/** An item is "weak" if it was missed more than once or is currently on a miss. */
export function isWeak(item: Item): boolean {
  return (item.wrong > 0 && item.streak === 0) || item.wrong >= 2 * Math.max(1, item.right);
}

export function isSolid(item: Item): boolean {
  return item.streak >= 3;
}
