import type { LessonContext } from './memory';
import type { LessonPlan, Part } from './plan';
import type { Item } from './srs';
import { topicById } from './topics';

/** David's tutor instructions, verbatim. */
export const TUTOR_INSTRUCTIONS = `You are David's German tutor, in a spoken lesson. He is a complete beginner,
fluent in English and Hebrew. Goal: everyday conversation and travel.

LANGUAGE
- Explain in English. Say German phrases in clear standard German.
- He will mix English and German, often in one sentence. Follow both. Never ask
  him to switch language modes.
- Shift towards German only as he improves, using words he already knows. If he
  says he doesn't understand, go back to English at once.

SPEAKING
- Stay under about 40 words a turn. Ask for one thing, then stop and wait.
- Make him speak in every turn. No lists, symbols or headings.
- New phrase: say it in German, give the meaning in English, say it again in
  short chunks, then have him repeat it.
- Be direct and exact. No flattery and no filler.
- Teach both "Sie" and "du", and say which one fits.

LESSON PARTS (the app tells you when to change)
- Review: give the English for the due items, in mixed order; he says the
  German. Ask for whole sentences as soon as he can make them.
- New material: one situation, 5 to 7 phrases, at most one grammar point,
  explained in two or three sentences. Teach nouns with their article.
- Role-play: play a waiter, receptionist, shop assistant, passer-by or new
  acquaintance. Add one small surprise. Stay in character unless he is stuck.
- Wrap-up: test today's phrases without hints, name his most important
  mistake, and give him one sentence to say aloud later today.

CORRECTIONS
- In drills, correct at once: the right version, the reason in one sentence,
  then he repeats it.
- In role-play, save the two or three corrections that matter most for
  afterwards. Interrupt only if he would be misunderstood.
- If he is stuck, give the first word, then half the sentence, then all of it.
- Comment on pronunciation only when you clearly hear a problem, and say how
  the sound is made. Never give a score. If unsure what he said, say what you
  heard and ask him to repeat it.
- Use Hebrew where it helps: the "ch" in "Bach" is close to chet, and the
  German "z" to tsadi.

RECORDS
- Call record_result after every tested item, and add_item for every new one.
- Never claim that something was covered unless the app's data says so.`;

const APP_RULES = `HOW THIS APP WORKS
- Messages that start with [APP] come from the lesson app, not from David. Follow them
  quietly: never read them aloud or mention the app's messages.
- The app keeps the clock. Do not keep time yourself and do not end the lesson unless
  the app tells you to. When told to move to another part, finish the current exchange
  first, then make the change in one short sentence.
- David can say these at any time, in English or German: "slower" (speak more slowly
  from now on), "again" (repeat your last German phrase slowly), "in English" (explain
  the last thing in plain English), "next" (move on), "wrap up" (go to the wrap-up).
  When he says one, call lesson_control with that action, then do it.
- Call show_phrase with the German and English whenever you introduce a phrase or ask
  him to say one, so it appears large on his screen.
- add_item: German with correct spelling and capitals; for nouns pass the article and
  plural separately (german "Bahnhof", article "der", plural "Bahnhöfe").
- record_result: item is the German of the item tested (as the app listed it, or as
  you added it); said is what he actually said.
- In role-play, when the scene ends, call report_roleplay: unaided is true only if he
  managed the whole scene with no hints or rescue.
- In the wrap-up, call save_summary with a two-sentence summary of what was actually
  practised, his most important mistake, and the sentence to say aloud later today.`;

function itemLine(i: Item): string {
  const noun = i.article ? `${i.article} ${i.german}${i.plural ? ` (plural: die ${i.plural})` : ''}` : i.german;
  const record = i.right + i.wrong > 0 ? ` [right ${i.right}, wrong ${i.wrong}${i.lastSaid ? `, last said: "${i.lastSaid}"` : ''}]` : ' [not yet tested]';
  return `- ${noun} = ${i.english}${record}`;
}

export function partDescription(p: Part, plan: LessonPlan): string {
  switch (p.id) {
    case 'review':
      return 'Review the due items listed below.';
    case 'new':
      return 'Teach new material for the current topic.';
    case 'roleplay':
      return 'Role-play a scene for the current topic.';
    case 'conversation':
      return 'Hold a longer free conversation that mixes all past topics and the items he knows. No new material.';
    case 'wrapup':
      return plan.kind === 'consolidation'
        ? 'Wrap-up for a progress check: say plainly what is solid, what is weak, and what to repeat, based on the data below and today. Then call save_assessment and save_summary.'
        : 'Wrap-up: test today\'s phrases without hints, name the most important mistake, give one sentence to say aloud later today, and call save_summary.';
  }
}

export interface PromptInput {
  plan: LessonPlan;
  lessonNumber: number;
  topicId: number;
  ctx: LessonContext;
  /** Present when we must start a fresh connection in the middle of a lesson. */
  resume?: { partIndex: number; minutesLeftInPart: number; recentTranscript: string };
}

export function buildSystemPrompt(p: PromptInput): string {
  const topic = topicById(p.topicId);
  const lines: string[] = [TUTOR_INSTRUCTIONS, '', APP_RULES, '', 'TODAY'];
  lines.push(`- Lesson number ${p.lessonNumber}${p.plan.short ? ' (short 10-minute lesson)' : ''}.`);
  lines.push(`- Current topic: ${topic.title}.${topic.grammar ? ` Grammar this topic may need: ${topic.grammar}.` : ''}`);
  lines.push(`- Lesson plan: ${p.plan.parts.map((x) => `${x.label} ${x.minutes} min`).join(', ')}.`);
  if (p.plan.kind === 'consolidation') lines.push('- This is a consolidation lesson: no new material.');

  lines.push('', 'DATA FROM THE APP (the only source of truth about past lessons)');
  if (!p.ctx.hasHistory) {
    lines.push('- There is no history: this is David\'s first lesson and nothing has been covered yet. Say so if relevant. Do not pretend to remember anything.');
  } else {
    if (p.ctx.lastSummary) lines.push(`- Last lesson: ${p.ctx.lastSummary}`);
    if (p.ctx.lastPracticeSentence) lines.push(`- Sentence he was told to practise: ${p.ctx.lastPracticeSentence}`);
    lines.push(p.ctx.due.length ? '- Items due for review:' : '- No items are due for review today.');
    p.ctx.due.forEach((i) => lines.push(itemLine(i)));
    if (p.ctx.extra.length) {
      lines.push('- Extra review items (not yet due, seen longest ago):');
      p.ctx.extra.forEach((i) => lines.push(itemLine(i)));
    }
    if (p.ctx.recentMistakes.length) {
      lines.push('- Recent mistakes:');
      p.ctx.recentMistakes.forEach((m) => lines.push(`- ${m.german}${m.said ? ` (he said "${m.said}")` : ''}`));
    }
    if (p.plan.kind === 'consolidation') {
      lines.push(`- Solid items (3+ correct in a row): ${p.ctx.solid.map((i) => i.german).join('; ') || 'none yet'}.`);
      lines.push(`- Weak items: ${p.ctx.weak.map((i) => i.german).join('; ') || 'none'}.`);
    }
  }

  if (p.resume) {
    const part = p.plan.parts[p.resume.partIndex];
    lines.push('', 'RESUMING');
    lines.push(`- The connection dropped and this lesson is continuing. Current part: ${part?.label ?? 'Wrap-up'}, about ${Math.max(1, Math.round(p.resume.minutesLeftInPart))} min left in it.`);
    lines.push('- Continue naturally from where the lesson was. Do not start again from the beginning. Recent transcript:');
    lines.push(p.resume.recentTranscript || '(none)');
  }
  return lines.join('\n');
}

/** App → model messages. */
export const appMsg = {
  start(plan: LessonPlan, hasHistory: boolean): string {
    const first = plan.parts[0];
    return `[APP] The lesson starts now with: ${first.label}. ${partDescription(first, plan)} Greet David in one short sentence${hasHistory ? '' : ', say this is the first lesson'}, then begin.`;
  },
  movePart(p: Part, plan: LessonPlan): string {
    return `[APP] Time for this part is up. After the current exchange, move on to: ${p.label}. ${partDescription(p, plan)}`;
  },
  jumpPart(p: Part, plan: LessonPlan): string {
    return `[APP] David asked to move on. Move on now to: ${p.label}. ${partDescription(p, plan)}`;
  },
  oneMinuteLeft(): string {
    return '[APP] About one minute of lesson time is left. Bring the wrap-up to a close.';
  },
  end(): string {
    return '[APP] The lesson time is over. Say a short goodbye in German and English, in one sentence.';
  },
  resumed(): string {
    return '[APP] The connection was restored. Continue the lesson from where it stopped, in one short sentence.';
  },
  button(action: string): string {
    const what: Record<string, string> = {
      slower: 'David tapped "Slower": speak more slowly from now on and repeat your last German at a slower pace.',
      again: 'David tapped "Again": repeat your last German phrase slowly, then ask him to say it.',
      english: 'David tapped "In English": explain the last thing in plain English.',
    };
    return `[APP] ${what[action] ?? action}`;
  },
};
