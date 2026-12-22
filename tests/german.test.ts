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

import { notificationText, wordsToLearn } from '../src/ui/notify';

describe('words to learn after a lesson', () => {
  const item = (id: string, german: string, english: string, article?: string) => ({ id, german, english, article, topic: 1, kind: 'word' as const, right: 0, wrong: 0, streak: 0, intervalDays: 0, due: '', createdAt: '' });
  it('lists new words and the ones he got wrong, once each', () => {
    const items = [item('a', 'Guten Tag', 'good day'), item('b', 'Wasser', 'water', 'das'), item('c', 'Danke', 'thanks')];
    const lesson: any = { number: 3, itemsAdded: ['b'], results: [{ itemId: 'c', correct: false }, { itemId: 'c', correct: false }, { itemId: 'a', correct: true }, { itemId: 'b', correct: false }] };
    const t = notificationText(3, wordsToLearn(lesson, items))!;
    expect(t.title).toBe('Lesson 3 done — words to learn');
    expect(t.body).toBe('New: das Wasser – water\nPractise: Danke – thanks');
  });
  it('no notification when nothing was learnt', () => {
    expect(notificationText(1, { fresh: [], missed: [] })).toBeNull();
  });
});
