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
