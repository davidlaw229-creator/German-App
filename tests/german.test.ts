import { describe, expect, it } from 'vitest';
import { isConfused, isRepeatRequest, pickGermanPhrase } from '../src/lesson/german';

describe('confusion detection', () => {
  it.each([
    "Sorry, I don't understand",
    'I dont understand what you said',
    'what does that mean',
    'ich verstehe nicht',
    'Wie bitte?',
    'לא הבנתי',
    "Hmm I didn't get that",
  ])('detects "%s"', (s) => expect(isConfused(s)).toBe(true));
  it.each(['Guten Tag', 'How do I say good day?', 'Ich verstehe', 'I understand now'])('ignores "%s"', (s) => expect(isConfused(s)).toBe(false));
});

describe('German phrase picking', () => {
  it('finds the quoted German', () => {
    expect(pickGermanPhrase('Yes — "Guten Tag" means good day. Say it again.')).toBe('Guten Tag');
  });
});

describe('go-over requests', () => {
  it.each(['Can you go over that again?', 'say it again please', 'what was that word', 'Noch einmal bitte', 'explain that', 'תחזור על זה'])('detects "%s"', (s) => expect(isRepeatRequest(s)).toBe(true));
  it.each(['Guten Tag', 'I want to order a coffee', 'Ich heiße David'])('ignores "%s"', (s) => expect(isRepeatRequest(s)).toBe(false));
});

import { hasRealWords, untaughtGerman } from '../src/lesson/german';

describe('noise is not an answer', () => {
  it('needs real words, not a noise or "hmm"', () => {
    expect(hasRealWords('')).toBe(false);
    expect(hasRealWords(' . ')).toBe(false);
    expect(hasRealWords('Hmm')).toBe(false);
    expect(hasRealWords('uh, mm')).toBe(false);
    expect(hasRealWords('Guten Tag')).toBe(true);
    expect(hasRealWords('danke')).toBe(true);
    expect(hasRealWords('תודה')).toBe(true);
  });
});

describe('untaught German words', () => {
  it('flags clear German words that are not in his learnt items, never English', () => {
    const known = [' Guten Tag', ' Danke', ' Ich heiße'];
    expect(untaughtGerman('Great! Now say: Guten Tag, ich heiße David.', known)).toEqual([]);
    expect(untaughtGerman('Möchten Sie einen Kaffee mit Milch?', known)).toEqual(['möchten', 'sie', 'einen', 'kaffee', 'mit']);
    expect(untaughtGerman('Good, you said it well, try again please', known)).toEqual([]);
  });
});
