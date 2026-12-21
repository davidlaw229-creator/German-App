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
  const keptIds = new Set(kept.map((l) => l.id));
  // Only original lessons get new numbers; a repeat (another go at a lesson) keeps that lesson's number.
  const byId = new Map(kept.map((l) => [l.id, l]));
  const rootOf = (l: LessonRecord): LessonRecord => {
    let r = l;
    for (let i = 0; i < 20 && r.redoOf && keptIds.has(r.redoOf.id); i++) r = byId.get(r.redoOf.id)!;
    return r;
  };
  const isRepeat = (l: LessonRecord) => rootOf(l) !== l;
  const numberOf = new Map<string, number>();
  let n = 0;
  for (const l of kept) if (!isRepeat(l)) numberOf.set(l.id, ++n);
  let full = 0;
  const changed: LessonRecord[] = [];
  for (const l of kept) {
    const repeat = isRepeat(l);
    const root = rootOf(l);
    const number = numberOf.get(root.id)!;
    const fullNumber = !l.short && !repeat ? ++full : null;
    const redoOf = repeat ? { id: root.id, number } : undefined;
    if (number !== l.number || fullNumber !== (l.fullNumber ?? null) || redoOf?.id !== l.redoOf?.id || redoOf?.number !== l.redoOf?.number) {
      changed.push({ ...l, number, fullNumber, redoOf });
    }
  }
  return { remove, changed, lessonCount: n, fullLessonCount: full };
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
