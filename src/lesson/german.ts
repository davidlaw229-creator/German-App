/** Heuristic: pick the German phrase out of a tutor turn (fallback when no show_phrase call). */
const DE_WORDS = new Set(
  'ich du sie er es wir ihr bin bist ist sind haben habe hast hat der die das den dem des ein eine einen einem einer nicht und oder aber bitte danke guten gute tag morgen abend nacht wie was wo woher wohin wann warum heiße heißen heißt komme kommen kommt aus gern gerne entschuldigung verstehe langsamer sprechen kann können möchte möchten hätte gerne ja nein auf wiedersehen tschüss hallo zahlen rechnung wasser kaffee bier mit ohne zum zur im am vom noch einmal mal sehr gut schön'.split(' '),
);
const EN_WORDS = new Set('the you is are and to of say it that means in this a try now your how what please repeat again good'.split(' '));

export function germanScore(s: string): number {
  const words = s.toLowerCase().match(/[a-zäöüß]+/g) ?? [];
  if (!words.length) return 0;
  let de = 0;
  let en = 0;
  for (const w of words) {
    if (/[äöüß]/.test(w)) de += 2;
    else if (DE_WORDS.has(w)) de++;
    if (EN_WORDS.has(w)) en++;
  }
  return (de - en) / Math.sqrt(words.length);
}

export function pickGermanPhrase(turn: string): string | null {
  // Prefer quoted text.
  const quoted = [...turn.matchAll(/[„“"«]([^„“”"«»]{2,80})[“”"»]/g)].map((m) => m[1].trim());
  const candidates = quoted.length ? quoted : turn.split(/(?<=[.!?…])\s+|\s[–—-]\s|:\s/).map((x) => x.trim());
  let best: string | null = null;
  let bestScore = 0.9;
  for (const c of candidates) {
    if (c.length < 2 || c.length > 90) continue;
    const sc = germanScore(c);
    if (sc >= bestScore) {
      best = c;
      bestScore = sc;
    }
  }
  return best ? best.replace(/[.,]$/, '') : null;
}

/** Did the learner just say he doesn't understand (English, German or Hebrew)? */
export function isConfused(text: string): boolean {
  const t = text.toLowerCase().replace(/[’']/g, "'");
  return /\b(i don'?t understand|i didn'?t understand|don'?t understand|i don'?t get it|didn'?t get (it|that)|what do you mean|what does (that|it) mean|i'?m (lost|confused)|sorry\?|pardon|ich verstehe (das )?nicht|wie bitte|nicht verstanden)/.test(t) || /לא הבנתי|לא מבין|מה זאת אומרת/.test(t);
}

/** Did the learner ask to go over something again? */
export function isRepeatRequest(text: string): boolean {
  const t = text.toLowerCase().replace(/[’']/g, "'");
  return /\b(go over (it|that|this|them)|go through (it|that) again|say (it|that) again|repeat (it|that|please)|one more time|what was that( word)?|what's that word|which word|explain (it|that|again)|can you explain|noch (ein)?mal)\b/.test(t) || /תחזור|עוד פעם|תסביר/.test(t);
}

/** Did the learner say actual words (not just a noise, "hmm" or nothing)? */
export function hasRealWords(text: string): boolean {
  const words = text.toLowerCase().match(/[a-zäöüß\u0590-\u05ff]{2,}/g) ?? [];
  return words.some((w) => !/^(h+m+|m+h*|u+h+|u+m+|a+h+|e+h+|o+h+|e+r+m*)$/.test(w));
}

/**
 * German words in a tutor turn that are in none of David's learnt items. Only words that are
 * clearly German count (umlaut/ß, or a common German word), so English is never flagged.
 */
export function untaughtGerman(turn: string, knownPhrases: string[]): string[] {
  const known = new Set(knownPhrases.flatMap((p) => p.toLowerCase().match(/[a-zäöüß]+/g) ?? []));
  const out: string[] = [];
  for (const w of turn.toLowerCase().match(/[a-zäöüß]+/g) ?? []) {
    if (w.length < 2 || known.has(w) || out.includes(w) || EN_WORDS.has(w)) continue;
    if (/[äöüß]/.test(w) || DE_WORDS.has(w)) out.push(w);
  }
  return out;
}
