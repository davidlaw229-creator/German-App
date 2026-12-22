/**
 * "My words": a floating list of every word David has learnt, newest first, that he can open
 * during a lesson, drag anywhere on the screen, and close. Position is remembered.
 */
import { db } from '../data/db';
import { isWeak, type Item } from '../lesson/srs';
import { TOPICS } from '../lesson/topics';
import { h } from './dom';
import { canSpeak, sayGerman } from './speak';

const POS_KEY = 'gt.vocabPos';
export const ITEMS_CHANGED = 'gt-items';

export function vocabWidget(): HTMLElement {
  const list = h('div', { class: 'vocab-list' });
  const count = h('span', { class: 'vocab-count' }, '');
  const close = h('button', { class: 'vocab-close', 'aria-label': 'Close word list' }, '✕');
  const head = h('div', { class: 'vocab-head' }, h('span', { class: 'vocab-grip' }, '⠿'), h('b', {}, 'My words'), count, close);
  const panel = h('div', { class: 'vocab-panel', role: 'dialog', 'aria-label': 'My words', style: 'display:none' }, head, list);
  const fab = h('button', { class: 'vocab-fab', 'aria-label': 'Show my words' }, '📖 Words');
  const root = h('div', {}, fab, panel);

  const place = (x: number, y: number) => {
    const w = panel.offsetWidth || 280;
    const hgt = panel.offsetHeight || 300;
    const nx = Math.min(Math.max(4, x), window.innerWidth - w - 4);
    const ny = Math.min(Math.max(4, y), window.innerHeight - Math.min(hgt, 120));
    panel.style.left = `${nx}px`;
    panel.style.top = `${ny}px`;
    return { x: nx, y: ny };
  };

  const open = async () => {
    panel.style.display = '';
    fab.style.display = 'none';
    await fill();
    let pos = { x: window.innerWidth - 292, y: 120 };
    try {
      pos = { ...pos, ...JSON.parse(localStorage.getItem(POS_KEY) ?? '{}') };
    } catch {
      /* default */
    }
    place(pos.x, pos.y);
  };
  const shut = () => {
    panel.style.display = 'none';
    fab.style.display = '';
  };

  const fill = async () => {
    const items = (await db.allItems()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    count.textContent = String(items.length);
    if (!items.length) {
      list.replaceChildren(h('p', { class: 'small' }, 'No words yet. Words appear here as soon as the tutor teaches them.'));
      return;
    }
    const today = new Date().toDateString();
    // Tap a word to hear it.
    const row = (i: Item) => {
      const text = `${i.article ? `${i.article} ` : ''}${i.german}`;
      return h(
        'div',
        { class: `vocab-row${isWeak(i) ? ' weak' : ''}`, title: TOPICS[i.topic - 1]?.title ?? '', onclick: () => sayGerman(text) },
        h('span', { class: 'de' }, text),
        h('span', { class: 'en' }, i.english),
        canSpeak() ? h('span', { class: 'vocab-say', 'aria-hidden': 'true' }, '🔊') : null,
      );
    };
    const fresh = items.filter((i) => new Date(i.createdAt).toDateString() === today);
    const older = items.filter((i) => !fresh.includes(i));
    list.replaceChildren(
      ...(fresh.length ? [h('div', { class: 'vocab-sec' }, 'New today'), ...fresh.map(row)] : []),
      ...(older.length ? [h('div', { class: 'vocab-sec' }, fresh.length ? 'Earlier' : 'All words'), ...older.map(row)] : []),
    );
  };

  fab.addEventListener('click', () => void open());
  close.addEventListener('click', shut);
  window.addEventListener(ITEMS_CHANGED, () => {
    if (panel.style.display !== 'none') void fill();
  });

  // Drag by the header.
  let drag: { dx: number; dy: number } | null = null;
  head.addEventListener('pointerdown', (e) => {
    if (e.target === close) return;
    const r = panel.getBoundingClientRect();
    drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    head.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  head.addEventListener('pointermove', (e) => {
    if (drag) place(e.clientX - drag.dx, e.clientY - drag.dy);
  });
  const drop = () => {
    if (!drag) return;
    drag = null;
    const r = panel.getBoundingClientRect();
    localStorage.setItem(POS_KEY, JSON.stringify({ x: Math.round(r.left), y: Math.round(r.top) }));
  };
  head.addEventListener('pointerup', drop);
  head.addEventListener('pointercancel', drop);
  return root;
}
