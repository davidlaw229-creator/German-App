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
