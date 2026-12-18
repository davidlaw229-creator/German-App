export interface Topic {
  id: number;
  title: string;
  grammar?: string;
}

/** Topics in order. The learner moves on when a role-play is done without help. */
export const TOPICS: Topic[] = [
  { id: 1, title: 'Greetings, names, please and thank you, "I don\'t understand", "slower please"' },
  { id: 2, title: "Introducing myself, where I'm from, what I study", grammar: 'verb endings and word order' },
  { id: 3, title: 'Numbers, prices, time' },
  { id: 4, title: 'Ordering food and drink, and asking what is in a dish', grammar: 'the accusative' },
  { id: 5, title: 'Directions, trains, buses and tickets', grammar: 'modal verbs' },
  { id: 6, title: 'Hotels, shopping, paying', grammar: 'separable verbs' },
  { id: 7, title: 'Family, hobbies, daily routine, small talk', grammar: 'the dative' },
  { id: 8, title: 'Making plans, invitations, opinions, the weather' },
  { id: 9, title: 'Talking about the past (Perfekt)', grammar: 'Perfekt' },
  { id: 10, title: 'Problems: lost items, delays, pharmacy, asking for help' },
];

export function topicById(id: number): Topic {
  return TOPICS.find((t) => t.id === id) ?? TOPICS[TOPICS.length - 1];
}
