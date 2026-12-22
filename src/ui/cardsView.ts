/**
 * Quick flashcards: a few minutes of review with no tutor and no cost. English first; he says
 * the German (aloud or in his head), taps to check, and marks it. Results go into the same
 * memory, so missed words come back in the next lesson.
 */
import { db } from '../data/db';
import { applyResult, selectForReview, type Item } from '../lesson/srs';
import { h } from './dom';
import { canSpeak, sayGerman } from './speak';
import { ITEMS_CHANGED } from './vocab';

const ROUND = 10;

export function pickCards(items: Item[], now: Date): Item[] {
  const { due, extra } = selectForReview(items, now, ROUND, ROUND);
  const chosen = [...due, ...extra];
  for (const i of [...items].sort((a, b) => (a.lastSeen ?? '').localeCompare(b.lastSeen ?? ''))) {
    if (chosen.length >= ROUND) break;
    if (!chosen.includes(i)) chosen.push(i);
  }
  return chosen.slice(0, ROUND);
}

const de = (i: Item) => `${i.article ? `${i.article} ` : ''}${i.german}`;

export async function cardsView(): Promise<HTMLElement> {
  const main = h('main', { class: 'cards' });
  const items = await db.allItems();
  if (!items.length) {
    main.append(h('section', { class: 'card stack' }, h('h2', {}, 'Quick review'), h('p', {}, 'No words yet. Do a lesson first: every word the tutor teaches you appears here.')));
    return main;
  }
  const deck = pickCards(items, new Date());
  const session = `cards-${new Date().toISOString().slice(0, 10)}`;
  let idx = 0;
  let known = 0;
  const missed: Item[] = [];

  const show = () => {
    if (idx >= deck.length) return done();
    const it = deck[idx];
    const en = h('div', { class: 'card-en' }, it.english);
    const answer = h('div', { class: 'card-de', style: 'visibility:hidden' }, de(it));
    const hear = canSpeak() ? h('button', { class: 'card-hear', 'aria-label': 'Hear it again', onclick: () => sayGerman(de(it)) }, '🔊') : null;
    const mark = (ok: boolean) => async () => {
      const fresh = (await db.allItems()).find((x) => x.id === it.id) ?? it;
      await db.putItem(applyResult(fresh, ok, undefined, session, new Date()));
      window.dispatchEvent(new Event(ITEMS_CHANGED));
      if (ok) known++;
      else missed.push(it);
      idx++;
      show();
    };
    const reveal = h('button', { class: 'big go' }, 'Show German');
    const grade = h('div', { class: 'card-grade', style: 'display:none' }, h('button', { class: 'big stop', onclick: mark(false) }, '✗ Missed'), h('button', { class: 'big go', onclick: mark(true) }, '✓ Knew it'));
    reveal.addEventListener('click', () => {
      answer.style.visibility = '';
      reveal.style.display = 'none';
      grade.style.display = '';
      sayGerman(de(it));
    });
    main.replaceChildren(
      h('div', { class: 'card-count' }, `Card ${idx + 1} of ${deck.length}`),
      h('section', { class: 'flash' }, h('div', { class: 'small' }, 'How do you say…'), en, h('div', { class: 'row card-answer' }, answer, hear)),
      h('p', { class: 'small' }, 'Say it out loud, then check.'),
      reveal,
      grade,
    );
  };

  const done = () => {
    main.replaceChildren(
      h(
        'section',
        { class: 'card stack' },
        h('h2', {}, `Done: ${known} of ${deck.length} known`),
        missed.length ? h('p', {}, 'These come back in your next lesson:') : h('p', {}, 'Well done!'),
        ...missed.map((i) => h('div', { class: 'vocab-row' }, h('span', { class: 'de' }, de(i)), h('span', { class: 'en' }, i.english))),
        h('button', { class: 'big go', onclick: async () => main.replaceWith(await cardsView()) }, 'Another round'),
        h('a', { href: '#/', class: 'center' }, 'Back to lessons'),
      ),
    );
  };

  show();
  return main;
}
