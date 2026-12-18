import { describe, expect, it } from 'vitest';
import { applyResult, isDue, newItem, normalizeGerman, selectForReview, type Item } from '../src/lesson/srs';

const d = (s: string) => new Date(s);
const base = () => newItem({ german: 'Guten Tag', english: 'Good day', topic: 1 }, d('2026-12-01T10:00:00Z'));

describe('spaced repetition', () => {
  it('new items are due at the next lesson', () => {
    expect(isDue(base(), d('2026-12-01T18:00:00Z'))).toBe(true);
  });
  it('correct answers lengthen the gap', () => {
    let it0 = base();
    const gaps: number[] = [];
    let t = d('2026-12-01T10:00:00Z');
    for (let i = 0; i < 5; i++) {
      it0 = applyResult(it0, true, 'Guten Tag', `L${i}`, t);
      gaps.push(it0.intervalDays);
      t = new Date(it0.due);
    }
    expect(gaps).toEqual([1, 3, 7, 15, 33]);
    for (let i = 1; i < gaps.length; i++) expect(gaps[i]).toBeGreaterThan(gaps[i - 1]);
  });
  it('a miss today comes back in the next lesson, even if corrected later the same lesson', () => {
    let it0 = applyResult(base(), true, 'Guten Tag', 'L1', d('2026-12-01T10:00:00Z'));
    it0 = applyResult(it0, true, 'Guten Tag', 'L2', d('2026-12-02T10:00:00Z')); // interval 3
    const today = d('2026-12-05T10:00:00Z');
    it0 = applyResult(it0, false, 'Guten Dag', 'L3', today);
    expect(it0.streak).toBe(0);
    expect(it0.lastSaid).toBe('Guten Dag');
    it0 = applyResult(it0, true, 'Guten Tag', 'L3', new Date(today.getTime() + 60_000)); // repeated correctly after correction
    const nextLesson = d('2026-12-05T19:00:00Z');
    expect(isDue(it0, nextLesson)).toBe(true);
    const { due } = selectForReview([it0], nextLesson);
    expect(due.map((i) => i.german)).toEqual(['Guten Tag']);
  });
  it('review picks 8-10 due items with recent misses first, and tops up when few are due', () => {
    const now = d('2026-12-10T10:00:00Z');
    const items: Item[] = [];
    for (let i = 0; i < 14; i++) {
      const x = newItem({ german: `Wort${i}`, english: `w${i}`, topic: 1 }, d('2026-12-01T10:00:00Z'));
      items.push({ ...x, due: d(`2026-12-0${(i % 9) + 1}T10:00:00Z`).toISOString(), streak: 2, intervalDays: 3, right: 2 });
    }
    items[13] = applyResult(items[13], false, 'x', 'L', d('2026-12-09T10:00:00Z'));
    const { due, extra } = selectForReview(items, now);
    expect(due.length).toBe(10);
    expect(due[0].german).toBe('Wort13');
    expect(extra).toEqual([]);

    const few = items.slice(0, 12).map((i, k) => (k < 3 ? i : { ...i, due: d('2027-01-01T00:00:00Z').toISOString() }));
    const r = selectForReview(few, now);
    expect(r.due.length).toBe(3);
    expect(r.extra.length).toBe(5);
  });
  it('normalizes German for matching', () => {
    expect(normalizeGerman('Der Bahnhof!')).toBe('bahnhof');
    expect(normalizeGerman('  Guten   Tag. ')).toBe('guten tag');
  });
});
