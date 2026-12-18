import { shareOrDownload } from '../data/backup';
import { db } from '../data/db';
import { label, progressMarkdown } from '../data/report';
import { advanceTopic, lessonItemIds } from '../lesson/memory';
import { setPendingRedo } from './lessonView';
import { isWeak } from '../lesson/srs';
import { TOPICS } from '../lesson/topics';
import { h } from './dom';

export async function progressView(): Promise<HTMLElement> {
  const meta = await db.getMeta();
  const items = await db.allItems();
  const lessons = await db.allLessons();
  const weak = items.filter(isWeak);

  const topics = h(
    'section',
    { class: 'card' },
    h('h2', {}, `Topics (${meta.topicsMastered.length} of ${TOPICS.length} mastered)`),
    ...TOPICS.map((t) =>
      h('div', { class: `topic ${meta.topicsMastered.includes(t.id) ? 'done' : ''} ${t.id === meta.currentTopic ? 'cur' : ''}` }, `${t.id}. ${t.title}`),
    ),
    h('p', { class: 'small' }, 'You move on when a role-play goes without help. To move on yourself:'),
    h('button', {
      onclick: async () => {
        if (!confirm('Mark the current topic as mastered and move on?')) return;
        await db.putMeta(advanceTopic(await db.getMeta()));
        location.reload();
      },
    }, 'Mark current topic mastered'),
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
              h('summary', {}, `#${l.number} · ${new Date(l.startedAt).toLocaleDateString()}${l.short ? ' · short' : ''}${l.kind === 'consolidation' ? ' · progress check' : ''}${l.redoOf ? ` · redo of #${l.redoOf.number}` : ''} — ✓${l.results.filter((r) => r.correct).length} ✗${l.results.filter((r) => !r.correct).length}`),
              l.summary ? h('p', {}, l.summary) : null,
              l.mainMistake ? h('p', {}, `Main mistake: ${l.mainMistake}`) : null,
              l.practiceSentence ? h('p', {}, `Say aloud: ${l.practiceSentence}`) : null,
              l.assessment ? h('p', {}, `Solid: ${l.assessment.solid}. Weak: ${l.assessment.weak}. Repeat: ${l.assessment.repeat}.`) : null,
              lessonItemIds(l).size
                ? h('button', {
                    onclick: () => {
                      setPendingRedo({ id: l.redoOf?.id ?? l.id, number: l.redoOf?.number ?? l.number });
                      location.hash = '#/';
                    },
                  }, `Practise these ${lessonItemIds(l).size} words again`)
                : null,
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

  return h('main', {}, topics, weakCard, allCard, hist, exportBtn);
}
