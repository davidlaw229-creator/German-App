import { describe, expect, it } from 'vitest';
import { pickCards } from '../src/ui/cardsView';
import type { Item } from '../src/lesson/srs';

const now = new Date('2026-12-22T10:00:00Z');
const item = (id: string, due: string, wrong = 0, streak = 0): Item => ({ id, german: id, english: id, topic: 1, kind: 'word', right: 0, wrong, streak, intervalDays: 1, due, createdAt: '2026-12-01T00:00:00Z', lastSeen: '2026-12-10T00:00:00Z' });

describe('quick flashcards', () => {
  it('missed and due words first, at most 10 cards, no repeats', () => {
    const items = [item('later', '2027-01-30T00:00:00Z'), item('missed', '2026-12-21T00:00:00Z', 1), ...Array.from({ length: 14 }, (_, i) => item(`w${i}`, '2027-01-01T00:00:00Z'))];
    const deck = pickCards(items, now);
    expect(deck[0].id).toBe('missed');
    expect(deck.length).toBe(10);
    expect(new Set(deck.map((d) => d.id)).size).toBe(10);
  });
  it('a small vocabulary uses every word', () => {
    expect(pickCards([item('a', '2027-01-01T00:00:00Z'), item('b', '2027-01-01T00:00:00Z')], now).length).toBe(2);
  });
});
