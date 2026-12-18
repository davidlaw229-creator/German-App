import { shareOrDownload } from '../data/backup';
import { db } from '../data/db';
import { label, progressMarkdown } from '../data/report';
import { UNITS } from '../lesson/curriculum';
import { currentUnit, finishUnit } from '../lesson/memory';
import { choosePendingUnit } from './lessonView';
import { isWeak } from '../lesson/srs';
import { h } from './dom';

export async function progressView(): Promise<HTMLElement> {
  const meta = await db.getMeta();
  const items = await db.allItems();
  const lessons = await db.allLessons();
  const weak = items.filter(isWeak);

  const done = meta.unitsDone ?? [];
  const next = currentUnit(meta);
  const open = (n: number) => {
    choosePendingUnit(n);
    location.hash = '#/';
  };
  const course = h(
    'section',
    { class: 'card' },
    h('h2', {}, `Lessons (${done.length} of ${UNITS.length} done)`),
    ...UNITS.map((u) =>
      h(
        'details',
        { class: `topic ${done.includes(u.n) ? 'done' : ''} ${u.n === next ? 'cur' : ''}` },
        h('summary', {}, `Lesson ${u.n}${done.includes(u.n) ? ' ✓' : ''}`),
        h('p', {}, u.title),
        u.words.length
          ? h('ul', { class: 'items' }, ...u.words.map((w) => h('li', {}, h('span', {}, w.article ? `${w.article} ${w.german}` : w.german), h('span', {}, w.english))))
          : h('p', { class: 'small' }, 'No new words.'),
        h('button', { onclick: () => open(u.n) }, `Open lesson ${u.n}`),
      ),
    ),
    h('p', { class: 'small' }, 'A lesson is done when a full lesson reaches its wrap-up, or the role-play goes without help. To move on yourself:'),
    h('button', {
      onclick: async () => {
        if (!confirm(`Mark lesson ${next} as done and move on?`)) return;
        await db.putMeta(finishUnit(await db.getMeta(), next));
        location.reload();
      },
    }, `Mark lesson ${next} done`),
  );

  const weakCard = h(
    'section',
    { class: 'card' },
    h('h2', {}, `Weak items (${weak.length})`),
    weak.length
      ? h('ul', { class: 'items' }, ...weak.map((i) => h('li', {}, h('span', {}, label(i)), h('span', {}, `${i.english} · ✗${i.wrong} ✓${i.right}`))))
      : h('p', {}, items.length ? 'None right now.' : 'No items yet — they appear after your first lesson.'),
  );

  const allCard = h(
    'section',
    { class: 'card' },
    h('details', {}, h('summary', {}, `All items (${items.length})`), h('ul', { class: 'items' }, ...items.sort((a, b) => a.due.localeCompare(b.due)).map((i) => h('li', {}, h('span', {}, label(i)), h('span', {}, `${i.english} · next ${i.due.slice(5, 10)}`))))),
  );

  const hist = h(
    'section',
    { class: 'card' },
    h('h2', {}, `Lesson history (${lessons.length})`),
    lessons.length
      ? h(
          'div',
          { class: 'stack' },
          ...[...lessons].reverse().map((l) =>
            h(
              'details',
              {},
              h('summary', {}, `${l.unit ? `Lesson ${l.unit}` : `Earlier lesson #${l.number}`} · ${new Date(l.startedAt).toLocaleDateString()}${l.short ? ' · short' : ''}${l.kind === 'consolidation' ? ' · progress check' : ''}${l.redoOf ? ` · redo of #${l.redoOf.number}` : ''} — ✓${l.results.filter((r) => r.correct).length} ✗${l.results.filter((r) => !r.correct).length}`),
              l.summary ? h('p', {}, l.summary) : null,
              l.mainMistake ? h('p', {}, `Main mistake: ${l.mainMistake}`) : null,
              l.practiceSentence ? h('p', {}, `Say aloud: ${l.practiceSentence}`) : null,
              l.assessment ? h('p', {}, `Solid: ${l.assessment.solid}. Weak: ${l.assessment.weak}. Repeat: ${l.assessment.repeat}.`) : null,
              l.unit ? h('button', { onclick: () => open(l.unit!) }, `Repeat lesson ${l.unit}`) : null,
            ),
          ),
        )
      : h('p', {}, 'No lessons yet.'),
  );

  const exportBtn = h('button', {
    class: 'big',
    onclick: async () => {
      try {
        await shareOrDownload(`deutsch-progress-${new Date().toISOString().slice(0, 10)}.md`, progressMarkdown(meta, items, lessons), 'text/markdown');
      } catch {
        /* cancelled */
      }
    },
  }, 'Export to Markdown');

  return h('main', {}, course, weakCard, allCard, hist, exportBtn);
}
