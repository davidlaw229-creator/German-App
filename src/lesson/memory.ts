/**
 * The app's memory. Every tool call from the model is saved immediately (committed to IndexedDB)
 * before we answer the model, so a dropped connection loses nothing.
 */
import { db, type LessonRecord, type Meta } from '../data/db';
import { applyResult, isSolid, isWeak, newItem, normalizeGerman, selectForReview, type Item } from './srs';
import { TOPICS } from './topics';

export function findItem(items: Item[], german: string): Item | undefined {
  const n = normalizeGerman(german);
  return items.find((i) => normalizeGerman(i.german) === n);
}

export interface RecordArgs {
  item: string;
  correct: boolean;
  said?: string;
  english?: string;
}

export interface AddArgs {
  german: string;
  english: string;
  article?: string;
  plural?: string;
  topic?: number;
}

export class LessonMemory {
  constructor(
    public lesson: LessonRecord,
    private now: () => Date = () => new Date(),
  ) {}

  async recordResult(a: RecordArgs): Promise<{ ok: true; item: Item; created: boolean }> {
    const items = await db.allItems();
    let item = findItem(items, a.item);
    let created = false;
    if (!item) {
      // The model tested something it never added: keep it rather than lose the result.
      item = newItem({ german: a.item, english: a.english ?? '', topic: this.lesson.topic }, this.now());
      created = true;
      this.lesson.itemsAdded.push(item.id);
    }
    const updated = applyResult(item, !!a.correct, a.said, this.lesson.id, this.now());
    await db.putItem(updated);
    this.lesson.results.push({
      itemId: updated.id,
      german: updated.german,
      correct: !!a.correct,
      said: a.said,
      at: this.now().toISOString(),
    });
    await db.putLesson(this.lesson);
    return { ok: true, item: updated, created };
  }

  async addItem(a: AddArgs): Promise<{ ok: true; item: Item; existed: boolean }> {
    const items = await db.allItems();
    const existing = findItem(items, a.german);
    if (existing) {
      // Fill in missing details, never overwrite the history.
      const merged: Item = {
        ...existing,
        english: existing.english || a.english,
        article: existing.article ?? (a.article?.toLowerCase() || undefined),
        plural: existing.plural ?? (a.plural || undefined),
      };
      await db.putItem(merged);
      return { ok: true, item: merged, existed: true };
    }
    const item = newItem({ ...a, topic: a.topic ?? this.lesson.topic }, this.now());
    await db.putItem(item);
    this.lesson.itemsAdded.push(item.id);
    await db.putLesson(this.lesson);
    return { ok: true, item, existed: false };
  }

  async saveSummary(s: { summary?: string; main_mistake?: string; practice_sentence?: string }): Promise<void> {
    if (s.summary) this.lesson.summary = s.summary;
    if (s.main_mistake) this.lesson.mainMistake = s.main_mistake;
    if (s.practice_sentence) this.lesson.practiceSentence = s.practice_sentence;
    await db.putLesson(this.lesson);
  }

  async saveAssessment(a: { solid: string; weak: string; repeat: string }): Promise<void> {
    this.lesson.assessment = a;
    await db.putLesson(this.lesson);
  }

  /** Role-play done without help → topic mastered, move to the next one. */
  async reportRoleplay(unaided: boolean): Promise<{ advancedTo?: number }> {
    if (!unaided) return {};
    const meta = await db.getMeta();
    if (meta.currentTopic !== this.lesson.topic) return {};
    const next = advanceTopic(meta);
    await db.putMeta(next);
    return next.currentTopic !== meta.currentTopic ? { advancedTo: next.currentTopic } : {};
  }
}

export function advanceTopic(meta: Meta): Meta {
  const mastered = meta.topicsMastered.includes(meta.currentTopic)
    ? meta.topicsMastered
    : [...meta.topicsMastered, meta.currentTopic];
  const nextTopic = Math.min(meta.currentTopic + 1, TOPICS.length);
  return { ...meta, topicsMastered: mastered, currentTopic: nextTopic };
}

/** Fallback summary built from real data when the model did not provide one. */
export function factualSummary(lesson: LessonRecord, items: Item[]): string {
  const byId = new Map(items.map((i) => [i.id, i]));
  const added = lesson.itemsAdded.map((id) => byId.get(id)?.german).filter(Boolean);
  const missed = [...new Set(lesson.results.filter((r) => !r.correct).map((r) => r.german))];
  const right = [...new Set(lesson.results.filter((r) => r.correct).map((r) => r.german))];
  const parts: string[] = [];
  if (added.length) parts.push(`New: ${added.join('; ')}.`);
  if (right.length) parts.push(`Correct: ${right.join('; ')}.`);
  if (missed.length) parts.push(`Missed: ${missed.join('; ')}.`);
  return parts.join(' ') || 'No items were recorded in this lesson.';
}

export interface LessonContext {
  hasHistory: boolean;
  due: Item[];
  extra: Item[];
  recentMistakes: { german: string; said?: string }[];
  lastSummary?: string;
  lastPracticeSentence?: string;
  weak: Item[];
  solid: Item[];
  /** every word or phrase David has been taught */
  known: Item[];
}

/** Items a lesson taught or tested. */
export function lessonItemIds(l: LessonRecord): Set<string> {
  return new Set([...l.itemsAdded, ...l.results.map((r) => r.itemId)]);
}

/** @param focusIds when redoing a past lesson: review exactly those items. */
export async function buildContext(now = new Date(), focusIds?: Set<string>): Promise<LessonContext> {
  const items = await db.allItems();
  const lessons = (await db.allLessons()).filter((l) => l.results.length || l.itemsAdded.length || l.summary);
  let { due, extra } = selectForReview(items, now);
  if (focusIds) {
    due = items
      .filter((i) => focusIds.has(i.id))
      .sort((a, b) => (b.streak === 0 && b.wrong > 0 ? 1 : 0) - (a.streak === 0 && a.wrong > 0 ? 1 : 0))
      .slice(0, 12);
    extra = [];
  }
  const recentMistakes: { german: string; said?: string }[] = [];
  for (const l of lessons.slice(-3).reverse()) {
    for (const r of l.results) {
      if (!r.correct && !recentMistakes.some((m) => m.german === r.german)) recentMistakes.push({ german: r.german, said: r.said });
    }
  }
  const last = lessons[lessons.length - 1];
  return {
    hasHistory: items.length > 0 || lessons.length > 0,
    due,
    extra,
    recentMistakes: recentMistakes.slice(0, 8),
    lastSummary: last ? last.summary ?? factualSummary(last, items) : undefined,
    lastPracticeSentence: last?.practiceSentence,
    weak: items.filter(isWeak),
    solid: items.filter(isSolid),
    known: items,
  };
}
