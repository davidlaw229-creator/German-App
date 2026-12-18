/**
 * Lesson timing. The APP owns the clock, not the model.
 * Pure functions only, so they can be unit-tested.
 */

export type PartId = 'review' | 'new' | 'roleplay' | 'conversation' | 'wrapup';

export interface Part {
  id: PartId;
  label: string;
  minutes: number;
}

export type LessonKind = 'normal' | 'consolidation' | 'redo';

export interface LessonPlan {
  kind: LessonKind;
  short: boolean;
  parts: Part[];
  totalMs: number;
}

const LABEL: Record<PartId, string> = {
  review: 'Review',
  new: 'New material',
  roleplay: 'Role-play',
  conversation: 'Long conversation',
  wrapup: 'Wrap-up',
};

const part = (id: PartId, minutes: number): Part => ({ id, label: LABEL[id], minutes });

/**
 * @param lessonNumber 1-based number of this lesson (all lessons, full or short).
 * @param fullLessonNumber 1-based number of this lesson among FULL lessons (ignored when short).
 * @param short 10-minute lesson.
 */
/**
 * knownItems: how many words David has learnt so far. With almost nothing learnt there is
 * nothing to review, so the lesson starts with new material, like lesson 1.
 */
export function buildPlan(lessonNumber: number, fullLessonNumber: number, short: boolean, redo = false, knownItems = Infinity): LessonPlan {
  if (redo) {
    // Go through a past lesson again from the start: its words taught again, then the scene.
    const parts = short ? [part('new', 4), part('roleplay', 6)] : [part('new', 10), part('roleplay', 15), part('wrapup', 5)];
    return { kind: 'redo', short, parts, totalMs: parts.reduce((s, p) => s + p.minutes * 60_000, 0) };
  }
  const first = lessonNumber === 1 || knownItems < 3;
  let parts: Part[];
  let kind: LessonKind = 'normal';

  if (short) {
    // Review 4, role-play 6. Lesson 1: review time goes to new material.
    parts = first ? [part('new', 4), part('roleplay', 6)] : [part('review', 4), part('roleplay', 6)];
  } else if (!first && fullLessonNumber % 7 === 0) {
    // Every seventh full lesson: no new material; longer conversation, then an honest assessment.
    kind = 'consolidation';
    parts = [part('review', 7), part('conversation', 18), part('wrapup', 5)];
  } else if (first) {
    parts = [part('new', 15), part('roleplay', 10), part('wrapup', 5)];
  } else {
    parts = [part('review', 7), part('new', 8), part('roleplay', 10), part('wrapup', 5)];
  }
  const totalMs = parts.reduce((s, p) => s + p.minutes * 60_000, 0);
  return { kind, short, parts, totalMs };
}

export interface ClockPosition {
  partIndex: number;
  /** ms elapsed inside the current part */
  partElapsedMs: number;
  /** ms left in the current part */
  partRemainingMs: number;
  /** ms left in the whole lesson */
  lessonRemainingMs: number;
  finished: boolean;
}

/**
 * Where are we, given the plan, the part we were told we're in (Next/Wrap up can jump ahead),
 * and when that part started (in lesson-elapsed ms)?
 *
 * Parts end on their own budget; jumping ahead with "Next" gives the remaining time of skipped
 * parts to nobody (the lesson simply ends earlier), which keeps the end time predictable.
 */
export function position(plan: LessonPlan, partIndex: number, partStartedAtMs: number, elapsedMs: number): ClockPosition {
  let idx = Math.min(partIndex, plan.parts.length);
  let start = partStartedAtMs;
  // Advance through parts whose budget is used up.
  while (idx < plan.parts.length && elapsedMs - start >= plan.parts[idx].minutes * 60_000) {
    start += plan.parts[idx].minutes * 60_000;
    idx++;
  }
  if (idx >= plan.parts.length) {
    return { partIndex: plan.parts.length, partElapsedMs: 0, partRemainingMs: 0, lessonRemainingMs: 0, finished: true };
  }
  const partElapsedMs = elapsedMs - start;
  const partRemainingMs = plan.parts[idx].minutes * 60_000 - partElapsedMs;
  let rest = 0;
  for (let i = idx + 1; i < plan.parts.length; i++) rest += plan.parts[i].minutes * 60_000;
  return { partIndex: idx, partElapsedMs, partRemainingMs, lessonRemainingMs: partRemainingMs + rest, finished: false };
}

/** Index of the wrap-up part, or the last part if the plan has none. */
export function wrapUpIndex(plan: LessonPlan): number {
  const i = plan.parts.findIndex((p) => p.id === 'wrapup');
  return i >= 0 ? i : plan.parts.length - 1;
}

export function formatClock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
