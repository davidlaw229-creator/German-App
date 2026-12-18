import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeBackup, parseBackup, restoreBackup, backupReminderDue } from '../src/data/backup';
import { db, resetDbForTests, type LessonRecord } from '../src/data/db';
import { progressMarkdown } from '../src/data/report';
import { buildContext, LessonMemory } from '../src/lesson/memory';
import { buildPlan } from '../src/lesson/plan';
import { buildSystemPrompt } from '../src/lesson/prompt';

// A minimal localStorage for settings tests.
const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => store.set(k, v),
  removeItem: (k: string) => store.delete(k),
};

function lesson(id: string, n: number): LessonRecord {
  return { id, number: n, fullNumber: n, short: false, kind: 'normal', topic: 1, startedAt: new Date(2026, 11, n).toISOString(), completed: false, partsReached: ['review'], results: [], itemsAdded: [], transcript: [] };
}

beforeEach(async () => {
  resetDbForTests();
  (globalThis as any).indexedDB = new IDBFactory();
  store.clear();
});

describe('saving data', () => {
  it('each tool call is saved before it returns (nothing lost if the connection drops)', async () => {
    const l = lesson('L1', 1);
    await db.putLesson(l);
    const m = new LessonMemory(l, () => new Date('2026-12-01T10:00:00Z'));
    await m.addItem({ german: 'Bahnhof', english: 'station', article: 'Der', plural: 'Bahnhöfe' });
    await m.recordResult({ item: 'der Bahnhof', correct: false, said: 'Banhof' });
    // simulate a crash: new memory, read straight from IndexedDB
    resetDbForTests();
    const items = await db.allItems();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ german: 'Bahnhof', article: 'der', plural: 'Bahnhöfe', wrong: 1, lastSaid: 'Banhof', topic: 1 });
    const saved = await db.getLesson('L1');
    expect(saved?.results).toHaveLength(1);
    expect(saved?.itemsAdded).toHaveLength(1);
  });

  it('add_item does not duplicate, record_result creates unknown items', async () => {
    const l = lesson('L1', 1);
    const m = new LessonMemory(l);
    await m.addItem({ german: 'Danke', english: 'thanks' });
    const r = await m.addItem({ german: 'danke!', english: 'thank you' });
    expect(r.existed).toBe(true);
    const r2 = await m.recordResult({ item: 'Bitte', correct: true, said: 'Bitte', english: 'please' });
    expect(r2.created).toBe(true);
    expect(await db.allItems()).toHaveLength(2);
  });

  it('a missed item shows up in the next lesson\'s review context', async () => {
    const day1 = new Date('2026-12-01T10:00:00Z');
    const m = new LessonMemory(lesson('L1', 1), () => day1);
    for (const g of ['Hallo', 'Danke', 'Bitte']) await m.addItem({ german: g, english: g });
    await m.recordResult({ item: 'Danke', correct: true, said: 'Danke' });
    await m.recordResult({ item: 'Bitte', correct: false, said: 'Bitter' });
    await m.recordResult({ item: 'Hallo', correct: true, said: 'Hallo' });
    await m.recordResult({ item: 'Bitte', correct: true, said: 'Bitte' });
    const ctx = await buildContext(new Date('2026-12-02T10:00:00Z'));
    expect(ctx.due[0].german).toBe('Bitte');
    expect(ctx.recentMistakes).toEqual([{ german: 'Bitte', said: 'Bitter' }]);
    const prompt = buildSystemPrompt({ plan: buildPlan(2, 2, false), lessonNumber: 2, topicId: 1, ctx });
    expect(prompt).toContain('- Bitte = Bitte');
    expect(prompt).not.toContain('There is no history');
  });

  it('redoing a past lesson reviews exactly that lesson\'s words', async () => {
    const m1 = new LessonMemory(lesson('L1', 1));
    await db.putLesson(m1.lesson);
    await m1.addItem({ german: 'Hallo', english: 'hello' });
    await m1.addItem({ german: 'Danke', english: 'thanks' });
    const m2 = new LessonMemory(lesson('L2', 2));
    await db.putLesson(m2.lesson);
    await m2.addItem({ german: 'Kaffee', english: 'coffee', article: 'der' });
    const { buildContext: bc, lessonItemIds } = await import('../src/lesson/memory');
    const ctx = await bc(new Date(), lessonItemIds(m1.lesson));
    expect(ctx.due.map((i) => i.german).sort()).toEqual(['Danke', 'Hallo']);
    const prompt = buildSystemPrompt({ plan: buildPlan(3, 0, false, true), lessonNumber: 3, topicId: 1, ctx, redoOf: 1 });
    expect(prompt).toContain('redo lesson 1');
    expect(prompt).not.toContain('- der Kaffee =');
    expect(prompt).toContain('- Hallo = hello');
  });

  it('with no history the prompt says so', async () => {
    const ctx = await buildContext();
    expect(ctx.hasHistory).toBe(false);
    expect(buildSystemPrompt({ plan: buildPlan(1, 1, false), lessonNumber: 1, topicId: 1, ctx })).toContain('There is no history');
  });

  it('role-play without help advances the topic', async () => {
    const m = new LessonMemory(lesson('L1', 1));
    expect(await m.reportRoleplay(false)).toEqual({});
    expect(await m.reportRoleplay(true)).toEqual({ advancedTo: 2 });
    const meta = await db.getMeta();
    expect(meta.currentTopic).toBe(2);
    expect(meta.topicsMastered).toEqual([1]);
  });

  it('backup round-trips and never contains the API key', async () => {
    store.set('gt.apiKey', 'AIzaSyTESTKEY_should_never_appear_123456');
    const m = new LessonMemory(lesson('L1', 1));
    await db.putLesson(m.lesson);
    await m.addItem({ german: 'Tschüss', english: 'bye' });
    const b = await makeBackup();
    const text = JSON.stringify(b);
    expect(text).not.toContain('AIza');
    expect(text).not.toContain('apiKey');
    await db.clearAll();
    expect(await db.allItems()).toHaveLength(0);
    await restoreBackup(parseBackup(text));
    expect((await db.allItems())[0].german).toBe('Tschüss');
    expect(await db.allLessons()).toHaveLength(1);
    expect(() => parseBackup('{"foo":1}')).toThrow();
  });

  it('weekly backup reminder', () => {
    const meta = { id: 'meta' as const, currentTopic: 1, lessonCount: 3, fullLessonCount: 3, topicsMastered: [], createdAt: '2026-12-01T00:00:00Z' };
    expect(backupReminderDue(meta, true, new Date('2026-12-05T00:00:00Z'), 7)).toBe(false);
    expect(backupReminderDue(meta, true, new Date('2026-12-09T00:00:00Z'), 7)).toBe(true);
    expect(backupReminderDue(meta, false, new Date('2026-12-09T00:00:00Z'), 7)).toBe(false);
    expect(backupReminderDue({ ...meta, lastBackupAt: '2026-12-08T00:00:00Z' }, true, new Date('2026-12-09T00:00:00Z'), 7)).toBe(false);
    expect(backupReminderDue({ ...meta, lastBackupReminderAt: '2026-12-08T12:00:00Z' }, true, new Date('2026-12-09T00:00:00Z'), 7)).toBe(false);
  });

  it('markdown export lists topics, weak items and history', async () => {
    const m = new LessonMemory(lesson('L1', 1));
    await db.putLesson(m.lesson);
    await m.addItem({ german: 'Kaffee', english: 'coffee', article: 'der' });
    await m.recordResult({ item: 'Kaffee', correct: false, said: 'Kafe' });
    await m.saveSummary({ summary: 'Ordered coffee.' });
    const md = progressMarkdown(await db.getMeta(), await db.allItems(), await db.allLessons());
    expect(md).toContain('## Weak items');
    expect(md).toContain('der Kaffee — coffee');
    expect(md).toContain('Summary: Ordered coffee.');
    expect(md).toContain('[ ] ← next Lesson 1.');
  });
});
