import { describe, expect, it } from 'vitest';
import { LessonClock } from '../src/lesson/clock';
import { buildPlan, formatClock, position } from '../src/lesson/plan';

const MIN = 60_000;
const ids = (n: number, f: number, s: boolean) => buildPlan(n, f, s).parts.map((p) => `${p.id}:${p.minutes}`);

describe('lesson plan', () => {
  it('full lesson: review 7, new 8, role-play 10, wrap-up 5 = 30 min', () => {
    expect(ids(2, 2, false)).toEqual(['review:7', 'new:8', 'roleplay:10', 'wrapup:5']);
    expect(buildPlan(2, 2, false).totalMs).toBe(30 * MIN);
  });
  it('short lesson: review 4, role-play 6 = 10 min', () => {
    expect(ids(5, 3, true)).toEqual(['review:4', 'roleplay:6']);
    expect(buildPlan(5, 3, true).totalMs).toBe(10 * MIN);
  });
  it('lesson 1 skips review and gives its time to new material', () => {
    expect(ids(1, 1, false)).toEqual(['new:15', 'roleplay:10', 'wrapup:5']);
    expect(ids(1, 0, true)).toEqual(['new:4', 'roleplay:6']);
    expect(buildPlan(1, 1, false).totalMs).toBe(30 * MIN);
  });
  it('every seventh full lesson has no new material', () => {
    for (const f of [7, 14, 21]) {
      const p = buildPlan(f + 2, f, false);
      expect(p.kind).toBe('consolidation');
      expect(p.parts.some((x) => x.id === 'new')).toBe(false);
      expect(p.totalMs).toBe(30 * MIN);
    }
    expect(buildPlan(8, 6, false).kind).toBe('normal');
    expect(buildPlan(7, 7, true).kind).toBe('normal'); // short lessons never consolidate
  });
  it('position moves through parts by elapsed time', () => {
    const p = buildPlan(2, 2, false);
    expect(position(p, 0, 0, 6 * MIN).partIndex).toBe(0);
    expect(position(p, 0, 0, 7 * MIN).partIndex).toBe(1);
    expect(position(p, 0, 0, 16 * MIN).partIndex).toBe(2);
    expect(position(p, 0, 0, 26 * MIN).partIndex).toBe(3);
    expect(position(p, 0, 0, 30 * MIN).finished).toBe(true);
    expect(position(p, 0, 0, 10 * MIN).lessonRemainingMs).toBe(20 * MIN);
  });
  it('formats the countdown', () => {
    expect(formatClock(7 * MIN)).toBe('7:00');
    expect(formatClock(61_500)).toBe('1:02');
    expect(formatClock(-5)).toBe('0:00');
  });
});

describe('lesson clock (app-controlled)', () => {
  it('emits part changes when time is up, a one-minute warning, then finished', () => {
    const c = new LessonClock(buildPlan(2, 2, false));
    c.start(0);
    expect(c.tick(6 * MIN)).toEqual([]);
    const e1 = c.tick(7 * MIN + 1);
    expect(e1).toEqual([{ type: 'part', part: expect.objectContaining({ id: 'new' }), index: 1, reason: 'time' }]);
    expect(c.tick(15 * MIN + 1)[0]).toMatchObject({ type: 'part', index: 2 });
    expect(c.tick(25 * MIN + 1)[0]).toMatchObject({ type: 'part', index: 3 });
    expect(c.tick(29 * MIN + 1)).toEqual([{ type: 'oneMinute' }]);
    expect(c.tick(30 * MIN)).toEqual([{ type: 'finished' }]);
    expect(c.tick(31 * MIN)).toEqual([]);
  });
  it('does not count time while paused (call / app switch)', () => {
    const c = new LessonClock(buildPlan(2, 2, false));
    c.start(0);
    c.tick(3 * MIN);
    c.pause(3 * MIN);
    c.tick(50 * MIN);
    expect(c.elapsedMs).toBe(3 * MIN);
    c.start(100 * MIN);
    c.tick(101 * MIN);
    expect(c.elapsedMs).toBe(4 * MIN);
    expect(c.remaining().lesson).toBe(26 * MIN);
  });
  it('restores from saved state and continues', () => {
    const c = new LessonClock(buildPlan(2, 2, false), { elapsedMs: 20 * MIN, partIndex: 2, partStartedAtMs: 15 * MIN });
    c.start(0);
    expect(c.currentPart?.id).toBe('roleplay');
    expect(c.remaining().part).toBe(5 * MIN);
    expect(c.tick(5 * MIN + 1)[0]).toMatchObject({ type: 'part', index: 3 });
  });
  it('Next jumps one part; Wrap up jumps to the wrap-up', () => {
    const c = new LessonClock(buildPlan(2, 2, false));
    c.start(0);
    c.tick(2 * MIN);
    expect(c.next()).toMatchObject({ index: 1, reason: 'next' });
    expect(c.remaining().part).toBe(8 * MIN); // new part gets its full time
    expect(c.wrapUp()).toMatchObject({ index: 3, reason: 'wrapup' });
    expect(c.next()).toBeNull();
    expect(c.wrapUp()).toBeNull();
    expect(c.tick(7 * MIN + 1)).toEqual([{ type: 'finished' }]); // 2 + 5 min
  });
});

describe('choosing lessons and parts', () => {
  it('a repeated lesson starts from the beginning (its words taught again) and fits the length', () => {
    const full = buildPlan(9, 0, false, true);
    expect(full.kind).toBe('redo');
    expect(full.parts.map((p) => p.id)).toEqual(['new', 'roleplay', 'wrapup']);
    expect(buildPlan(9, 0, true, true).parts[0].id).toBe('new');
    expect(full.totalMs).toBe(30 * MIN);
    expect(buildPlan(9, 0, true, true).totalMs).toBe(10 * MIN);
  });
  it('with almost nothing learnt yet, a lesson starts with new material, not review', () => {
    expect(buildPlan(4, 4, false, false, 0).parts[0].id).toBe('new');
    expect(buildPlan(4, 4, true, false, 2).parts[0].id).toBe('new');
    expect(buildPlan(4, 4, false, false, 12).parts[0].id).toBe('review');
  });
  it('can jump to any part, forward or back; the part gets its full time', () => {
    const c = new LessonClock(buildPlan(2, 2, false));
    c.start(0);
    c.tick(2 * MIN);
    expect(c.goTo(2)).toMatchObject({ index: 2 });
    expect(c.currentPart?.id).toBe('roleplay');
    expect(c.remaining().part).toBe(10 * MIN);
    expect(c.goTo(0)).toMatchObject({ index: 0 });
    expect(c.remaining().part).toBe(7 * MIN);
    expect(c.goTo(0)).toBeNull();
    expect(c.goTo(9)).toBeNull();
  });
});
