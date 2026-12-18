/** Function declarations given to the model (Gemini Live wire format). */

const S = (description: string) => ({ type: 'STRING', description });
const B = (description: string) => ({ type: 'BOOLEAN', description });
const I = (description: string) => ({ type: 'INTEGER', description });

export const TOOL_DECLARATIONS = [
  {
    name: 'record_result',
    description: 'Record the result of testing one item. Call after every tested item.',
    parameters: {
      type: 'OBJECT',
      properties: {
        item: S('The German of the item tested, e.g. "Guten Tag" or "Bahnhof".'),
        correct: B('True if David said it correctly.'),
        said: S('What David actually said, as you heard it.'),
        english: S('English meaning, in case the app does not know the item yet.'),
      },
      required: ['item', 'correct', 'said'],
    },
  },
  {
    name: 'add_item',
    description: 'Save a new word or phrase you have just taught. Call for every new item.',
    parameters: {
      type: 'OBJECT',
      properties: {
        german: S('German, correctly spelled and capitalised, without the article.'),
        english: S('English meaning.'),
        article: S('For nouns only: der, die or das.'),
        plural: S('For nouns only: the plural form without article, e.g. "Bahnhöfe".'),
        topic: I('Topic number 1-10, if different from the current topic.'),
      },
      required: ['german', 'english'],
    },
  },
  {
    name: 'show_phrase',
    description: 'Show a German phrase large on David\'s screen.',
    parameters: {
      type: 'OBJECT',
      properties: { german: S('The German phrase.'), english: S('Its English meaning.') },
      required: ['german'],
    },
  },
  {
    name: 'lesson_control',
    description: 'Call when David says one of: slower, again, in English, next, wrap up.',
    parameters: {
      type: 'OBJECT',
      properties: { action: { type: 'STRING', enum: ['slower', 'again', 'english', 'next', 'wrap_up'], description: 'What he asked for.' } },
      required: ['action'],
    },
  },
  {
    name: 'report_roleplay',
    description: 'Call when a role-play scene ends.',
    parameters: {
      type: 'OBJECT',
      properties: {
        unaided: B('True only if David managed the whole scene with no hints or rescue.'),
        notes: S('The two or three corrections that matter most.'),
      },
      required: ['unaided'],
    },
  },
  {
    name: 'save_summary',
    description: 'Call in the wrap-up.',
    parameters: {
      type: 'OBJECT',
      properties: {
        summary: S('Two sentences: what was actually practised today.'),
        main_mistake: S('His most important mistake today.'),
        practice_sentence: S('The German sentence he should say aloud later today.'),
      },
      required: ['summary'],
    },
  },
  {
    name: 'save_assessment',
    description: 'Progress-check lessons only: what is solid, what is weak, what to repeat.',
    parameters: {
      type: 'OBJECT',
      properties: { solid: S('What is solid.'), weak: S('What is weak.'), repeat: S('What to repeat.') },
      required: ['solid', 'weak', 'repeat'],
    },
  },
];
