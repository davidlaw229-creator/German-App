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
 * @param lessonNumber course lesson number.
 * @param fullLessonNumber the number that decides the every-seventh review (the same course number).
 * @param short 10-minute lesson. Every new lesson is one; the 30-minute plans remain only so
 *   that a lesson paused in an older version can still be resumed.
 */
export function buildPlan(lessonNumber: number, fullLessonNumber: number, short: boolean, redo = false): LessonPlan {
  if (redo) {
    // Practise a past lesson's words again: no new material.
    const parts = short ? [part('review', 4), part('roleplay', 6)] : [part('review', 10), part('roleplay', 15), part('wrapup', 5)];
    return { kind: 'redo', short, parts, totalMs: parts.reduce((s, p) => s + p.minutes * 60_000, 0) };
  }
  const first = lessonNumber === 1;
  let parts: Part[];
  let kind: LessonKind = 'normal';

  if (short) {
    // The standard lesson: 10 minutes. Words are taught before the role-play uses them.
    if (first) parts = [part('new', 5), part('roleplay', 4), part('wrapup', 1)];
    else if (fullLessonNumber % 7 === 0) {
      kind = 'consolidation';
      parts = [part('review', 3), part('conversation', 5), part('wrapup', 2)];
    } else parts = [part('review', 2), part('new', 4), part('roleplay', 3), part('wrapup', 1)];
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
