/**
 * The app's memory. Every tool call from the model is saved immediately (committed to IndexedDB)
 * before we answer the model, so a dropped connection loses nothing.
 */
import { db, type LessonRecord, type Meta } from '../data/db';
import { applyResult, isSolid, isWeak, newItem, normalizeGerman, selectForReview, type Item } from './srs';
import { findWord, firstUnitOfTopic, knownWords, unitByNumber, unknownTokens, UNITS, type Unit, type Word } from './curriculum';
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

  /** Course words allowed in this lesson: today's plus those he has met. Null for old free-form lessons. */
  async allowedWords(): Promise<Word[] | null> {
    if (!this.lesson.unit) return null;
    const unit = unitByNumber(this.lesson.unit);
    const meta = await db.getMeta();
    return [...unit.words, ...knownWords(unit, meta.unitsDone ?? [], await db.allItems())];
  }

  /** German words in a phrase that he has not been taught. */
  async untaught(phrase: string): Promise<string[]> {
    const words = await this.allowedWords();
    return words ? unknownTokens(phrase, words) : [];
  }

  /** The course word behind what the model sent. Refuses anything outside the course. */
  private async courseWord(german: string): Promise<Word | null> {
    const words = await this.allowedWords();
    if (!words) return null;
    const w = findWord(words, german);
    if (!w) throw new Error(`Not saved: "${german}" is not in this lesson. Do not teach or test it. Go back to the lesson's word list.`);
    return w;
  }

  async recordResult(a: RecordArgs): Promise<{ ok: true; item: Item; created: boolean }> {
    const word = await this.courseWord(a.item);
    if (word) a = { ...a, item: word.german, english: word.english };
    const items = await db.allItems();
    let item = findItem(items, a.item);
    let created = false;
    if (!item) {
      // The model tested something it never added: keep it rather than lose the result.
      item = newItem({ german: a.item, english: a.english ?? '', article: word?.article, plural: word?.plural, topic: this.lesson.topic }, this.now());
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
    const word = await this.courseWord(a.german);
    if (word) a = { ...word };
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

  /** Role-play done without help → this lesson is done, move to the next one. */
  async reportRoleplay(unaided: boolean): Promise<{ advancedTo?: number }> {
    if (!unaided) return {};
    if (this.lesson.unit) {
      const before = await db.getMeta();
      const after = finishUnit(before, this.lesson.unit);
      await db.putMeta(after);
      return currentUnit(after) !== currentUnit(before) ? { advancedTo: currentUnit(after) } : {};
    }
    const meta = await db.getMeta();
    if (meta.currentTopic !== this.lesson.topic) return {};
    const next = advanceTopic(meta);
    await db.putMeta(next);
    return next.currentTopic !== meta.currentTopic ? { advancedTo: next.currentTopic } : {};
  }
}

/** The lesson offered next. */
export function currentUnit(meta: Meta): number {
  return meta.currentUnit ?? firstUnitOfTopic(meta.currentTopic);
}

/** Mark a course lesson as done. Repeating an earlier lesson never moves the next lesson back. */
export function finishUnit(meta: Meta, n: number): Meta {
  const done = [...new Set([...(meta.unitsDone ?? []), n])].sort((a, b) => a - b);
  return { ...meta, unitsDone: done, currentUnit: Math.max(currentUnit(meta), Math.min(n + 1, UNITS.length)) };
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
  /** Course words he has met, without today's new ones. */
  known: Word[];
}

/** Items a lesson taught or tested. */
export function lessonItemIds(l: LessonRecord): Set<string> {
  return new Set([...l.itemsAdded, ...l.results.map((r) => r.itemId)]);
}

/**
 * @param focusIds when resuming an old redo lesson: review exactly those items.
 * @param unit course lesson: only course words he has met can come up.
 */
export async function buildContext(now = new Date(), focusIds?: Set<string>, unit?: Unit): Promise<LessonContext> {
  const saved = await db.allItems();
  const known = unit ? knownWords(unit, (await db.getMeta()).unitsDone ?? [], saved) : [];
  const knownKeys = new Set(known.map((w) => normalizeGerman(w.german)));
  const inCourse = (german: string) => !unit || knownKeys.has(normalizeGerman(german));
  const items = saved.filter((i) => inCourse(i.german));
  const lessons = (await db.allLessons()).filter((l) => l.results.length || l.itemsAdded.length || l.summary);
  // About 2 minutes of review in a 10-minute lesson; review lessons have more time.
  let { due, extra } = unit && !unit.review ? selectForReview(items, now, 4, 5) : selectForReview(items, now);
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
      if (!r.correct && inCourse(r.german) && !recentMistakes.some((m) => m.german === r.german)) recentMistakes.push({ german: r.german, said: r.said });
    }
  }
  // Summaries of old free-form lessons may mention words outside the course.
  const last = lessons.filter((l) => !unit || l.unit).at(-1);
  return {
    hasHistory: saved.length > 0 || lessons.length > 0,
    due,
    extra,
    recentMistakes: recentMistakes.slice(0, 8),
    lastSummary: last ? last.summary ?? factualSummary(last, saved) : undefined,
    lastPracticeSentence: last?.practiceSentence,
    weak: items.filter(isWeak),
    solid: items.filter(isSolid),
    known,
  };
}
