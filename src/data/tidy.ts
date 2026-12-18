/**
 * Keep lesson numbers 1, 2, 3… in the order the lessons happened, with no gaps: false starts
 * (nothing learnt, under 3 minutes, or a failed connection) are removed and the rest renumbered.
 */
import { db, type LessonRecord, type Meta } from './db';

const MIN_MS = 3 * 60_000;

export function isFalseStart(l: LessonRecord): boolean {
  if (l.results.length || l.itemsAdded.length) return false;
  if (l.endedAt) return Date.parse(l.endedAt) - Date.parse(l.startedAt) < MIN_MS;
  return l.transcript.length < 4;
}

export interface TidyPlan {
  remove: string[];
  changed: LessonRecord[];
  lessonCount: number;
  fullLessonCount: number;
}

/** Pure: what to delete and renumber. `keepId` is a lesson in progress, never removed. */
export function planTidy(lessons: LessonRecord[], keepId?: string): TidyPlan {
  const sorted = [...lessons].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const remove = sorted.filter((l) => l.id !== keepId && isFalseStart(l)).map((l) => l.id);
  const kept = sorted.filter((l) => !remove.includes(l.id));
  const numberOf = new Map<string, number>();
  kept.forEach((l, i) => numberOf.set(l.id, i + 1));
  let full = 0;
  const changed: LessonRecord[] = [];
  for (const l of kept) {
    const number = numberOf.get(l.id)!;
    const fullNumber = !l.short && !l.redoOf ? ++full : null;
    const redoOf = l.redoOf && numberOf.has(l.redoOf.id) ? { id: l.redoOf.id, number: numberOf.get(l.redoOf.id)! } : l.redoOf;
    if (number !== l.number || fullNumber !== (l.fullNumber ?? null) || redoOf?.number !== l.redoOf?.number) {
      changed.push({ ...l, number, fullNumber, redoOf });
    }
  }
  return { remove, changed, lessonCount: kept.length, fullLessonCount: full };
}

export async function tidyLessons(keepId?: string): Promise<void> {
  const plan = planTidy(await db.allLessons(), keepId);
  for (const id of plan.remove) await db.deleteLesson(id);
  for (const l of plan.changed) await db.putLesson(l);
  const meta: Meta = await db.getMeta();
  if (meta.lessonCount !== plan.lessonCount || meta.fullLessonCount !== plan.fullLessonCount) {
    await db.putMeta({ ...meta, lessonCount: plan.lessonCount, fullLessonCount: plan.fullLessonCount });
  }
}
