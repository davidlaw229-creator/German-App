import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, resetDbForTests, type LessonRecord } from '../src/data/db';
import { findWord, knownWords, unitByNumber, UNITS, unknownTokens } from '../src/lesson/curriculum';
import { buildContext, currentUnit, finishUnit, LessonMemory } from '../src/lesson/memory';
import { buildPlan } from '../src/lesson/plan';
import { buildSystemPrompt } from '../src/lesson/prompt';
import { newItem, normalizeGerman } from '../src/lesson/srs';

const lesson = (unit: number): LessonRecord => ({ id: `L${unit}`, number: 1, fullNumber: 1, short: false, kind: 'normal', topic: unitByNumber(unit).topic, unit, startedAt: new Date(2026, 11, 1).toISOString(), completed: false, partsReached: ['new'], results: [], itemsAdded: [], transcript: [] });

beforeEach(() => {
  resetDbForTests();
  (globalThis as any).indexedDB = new IDBFactory();
});

describe('course', () => {
  it('has 42 lessons; exactly every seventh is a review lesson, matching the lesson plan', () => {
    expect(UNITS).toHaveLength(42);
    for (const u of UNITS) {
      expect(u.review).toBe(u.n % 7 === 0);
      expect(buildPlan(u.n, u.n, true).totalMs).toBe(10 * 60_000);
      expect(buildPlan(u.n, u.n, true).parts.some((p) => p.id === 'new')).toBe(!u.review);
      if (!u.review) expect(u.words.length).toBeGreaterThanOrEqual(6);
    }
  });
  it('teaches each word once, and every word parsed', () => {
    const all = UNITS.flatMap((u) => u.words);
    const keys = all.map((w) => normalizeGerman(w.german));
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
    for (const w of all) {
      expect(w.german && w.english).toBeTruthy();
      expect(w.german).not.toMatch(/^(der|die|das) /);
    }
  });
  it('reads nouns and phrases', () => {
    const find = (g: string) => UNITS.flatMap((u) => u.words).find((w) => w.german === g);
    expect(find('Bahnhof')).toEqual({ german: 'Bahnhof', article: 'der', plural: 'Bahnhöfe', english: 'station' });
    expect(find('Das stimmt')?.article).toBeUndefined();
    expect(find('Einen Tisch für zwei, bitte')?.plural).toBeUndefined();
  });
  it('known words: finished lessons and saved course words, never later lessons', () => {
    const saved = [newItem({ german: 'Bahnhof', english: 'station', topic: 5 }, new Date()), newItem({ german: 'Schmetterling', english: 'butterfly', topic: 1 }, new Date())];
    const g = knownWords(unitByNumber(3), [1], saved).map((w) => w.german);
    expect(g).toContain('Hallo');
    expect(g).toContain('Bahnhof');
    expect(g).not.toContain('danke');
    expect(g).not.toContain('Schmetterling');
  });
  it('finds the course word in what was said, and spots untaught words', () => {
    const w = unitByNumber(4).words;
    expect(findWord(w, 'Ich heiße David.')?.german).toBe('Ich heiße');
    expect(findWord(w, 'Schmetterling')).toBeUndefined();
    expect(unknownTokens('Ich heiße David', w)).toEqual([]);
    expect(unknownTokens('Ich heiße David, willkommen!', w)).toEqual(['willkommen']);
  });
});

describe('the app keeps the tutor to the course', () => {
  it('refuses words outside the lesson and saves the course spelling', async () => {
    const m = new LessonMemory(lesson(1));
    await expect(m.addItem({ german: 'Willkommen', english: 'welcome' })).rejects.toThrow('not in this lesson');
    await expect(m.recordResult({ item: 'Willkommen', correct: true })).rejects.toThrow('not in this lesson');
    expect(await db.allItems()).toHaveLength(0);
    await m.addItem({ german: 'guten tag!', english: 'x' });
    expect((await db.allItems())[0]).toMatchObject({ german: 'Guten Tag', english: 'good day' });
    expect(await m.untaught('Guten Tag, Anna')).toEqual([]);
    expect(await m.untaught('Herzlich willkommen')).toEqual(['herzlich', 'willkommen']);
  });
  it('old free-form words and later lessons never reach the prompt', async () => {
    await db.putItem(newItem({ german: 'Schmetterling', english: 'butterfly', topic: 1 }, new Date()));
    await db.putItem(newItem({ german: 'Hallo', english: 'hello', topic: 1 }, new Date()));
    const unit = unitByNumber(2);
    const ctx = await buildContext(new Date(), undefined, unit);
    expect(ctx.due.map((i) => i.german)).toEqual(['Hallo']);
    const prompt = buildSystemPrompt({ plan: buildPlan(2, 2, false), lessonNumber: 2, topicId: 1, unit, ctx });
    expect(prompt).toContain('- Danke schön = thank you very much');
    expect(prompt).toContain('Hallo = hello');
    expect(prompt).not.toContain('Schmetterling');
    expect(prompt).not.toContain('Ich verstehe nicht =');
  });
  it('finishing a lesson moves on; repeating an earlier one does not move back', async () => {
    const meta = await db.getMeta();
    expect(currentUnit(meta)).toBe(1);
    const a = finishUnit(finishUnit(meta, 1), 2);
    expect(currentUnit(a)).toBe(3);
    expect(currentUnit(finishUnit(a, 1))).toBe(3);
    expect(currentUnit(finishUnit(a, 42))).toBe(42);
    expect(currentUnit({ ...meta, currentTopic: 3 })).toBe(9); // carried over from the old version
    expect(await new LessonMemory(lesson(1)).reportRoleplay(true)).toEqual({ advancedTo: 2 });
  });
});
