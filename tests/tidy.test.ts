import { describe, expect, it } from 'vitest';
import type { LessonRecord } from '../src/data/db';
import { planTidy } from '../src/data/tidy';

const T0 = Date.parse('2026-12-01T10:00:00Z');
function l(id: string, number: number, minutes: number, opts: Partial<LessonRecord> = {}): LessonRecord {
  const startedAt = new Date(T0 + number * 86_400_000).toISOString();
  return {
    id, number, fullNumber: number, short: false, kind: 'normal', topic: 1, startedAt,
    endedAt: new Date(Date.parse(startedAt) + minutes * 60_000).toISOString(),
    completed: false, partsReached: [], results: [], itemsAdded: [], transcript: [], ...opts,
  };
}
const learnt = { itemsAdded: ['x'] };

describe('lesson numbers stay in order', () => {
  it('removes false starts and renumbers 1, 2, 3 in date order', () => {
    const p = planTidy([l('c', 5, 20, learnt), l('a', 1, 20, learnt), l('f', 2, 1), l('b', 3, 25, learnt)]);
    expect(p.remove).toEqual(['f']);
    const num = Object.fromEntries(p.changed.map((x) => [x.id, x.number]));
    expect(num).toEqual({ b: 2, c: 3 });
    expect(p.lessonCount).toBe(3);
  });
  it('keeps a long lesson even with nothing recorded, and the lesson in progress', () => {
    const p = planTidy([l('a', 1, 20), l('b', 2, 0, { endedAt: undefined })], 'b');
    expect(p.remove).toEqual([]);
  });
  it('a repeat points at the renumbered lesson and does not count as a full lesson', () => {
    const p = planTidy([l('f', 1, 1), l('a', 2, 20, learnt), l('r', 3, 20, { ...learnt, redoOf: { id: 'a', number: 2 } })]);
    const r = p.changed.find((x) => x.id === 'r')!;
    expect(r.redoOf).toEqual({ id: 'a', number: 1 });
    expect(r.fullNumber).toBeNull();
    expect(p.fullLessonCount).toBe(1);
  });
});
