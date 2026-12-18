/** Progress data and Markdown export (pure). */
import type { LessonRecord, Meta } from './db';
import { isSolid, isWeak, type Item } from '../lesson/srs';
import { UNITS } from '../lesson/curriculum';
import { currentUnit } from '../lesson/memory';

export function progressMarkdown(meta: Meta, items: Item[], lessons: LessonRecord[], now = new Date()): string {
  const out: string[] = [`# German progress — ${now.toISOString().slice(0, 10)}`, ''];
  out.push(`Lessons: ${lessons.length}. Items learned: ${items.length}. Next lesson: ${currentUnit(meta)}.`, '');
  out.push('## Course', '');
  for (const u of UNITS) {
    const mark = meta.unitsDone?.includes(u.n) ? '[x]' : u.n === currentUnit(meta) ? '[ ] ← next' : '[ ]';
    out.push(`- ${mark} Lesson ${u.n}. ${u.title}`);
  }
  const weak = items.filter(isWeak);
  out.push('', '## Weak items', '');
  out.push(...(weak.length ? weak.map((i) => `- ${label(i)} — ${i.english} (right ${i.right}, wrong ${i.wrong}${i.lastSaid ? `, last said "${i.lastSaid}"` : ''})`) : ['None.']));
  const solid = items.filter(isSolid);
  out.push('', '## Solid items', '');
  out.push(...(solid.length ? solid.map((i) => `- ${label(i)} — ${i.english}`) : ['None yet.']));
  out.push('', '## All items', '', '| German | English | Topic | Right | Wrong | Next review |', '|---|---|---|---|---|---|');
  for (const i of [...items].sort((a, b) => a.topic - b.topic || a.german.localeCompare(b.german))) {
    out.push(`| ${esc(label(i))}${i.plural ? ` (pl. die ${esc(i.plural)})` : ''} | ${esc(i.english)} | ${i.topic} | ${i.right} | ${i.wrong} | ${i.due.slice(0, 10)} |`);
  }
  out.push('', '## Lesson history', '');
  if (!lessons.length) out.push('No lessons yet.');
  for (const l of [...lessons].reverse()) {
    out.push(`### ${l.unit ? `Lesson ${l.unit}` : `Earlier lesson #${l.number}`} — ${l.startedAt.slice(0, 10)}${l.short ? ' (short)' : ''}${l.kind === 'consolidation' ? ' (progress check)' : ''}${l.redoOf ? ` (redo of lesson ${l.redoOf.number})` : ''}`);
    out.push(`Topic ${l.topic}. ${l.results.filter((r) => r.correct).length} right, ${l.results.filter((r) => !r.correct).length} wrong, ${l.itemsAdded.length} new.${l.completed ? '' : ' Ended early.'}`);
    if (l.summary) out.push(`Summary: ${l.summary}`);
    if (l.mainMistake) out.push(`Main mistake: ${l.mainMistake}`);
    if (l.practiceSentence) out.push(`Practise: ${l.practiceSentence}`);
    if (l.assessment) out.push(`Solid: ${l.assessment.solid}`, `Weak: ${l.assessment.weak}`, `Repeat: ${l.assessment.repeat}`);
    out.push('');
  }
  return out.join('\n');
}

export function label(i: Item): string {
  return i.article ? `${i.article} ${i.german}` : i.german;
}

function esc(s: string): string {
  return s.replace(/\|/g, '\\|');
}
