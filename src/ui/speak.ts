/** Say a German word with the phone's own voice (offline, free, nothing sent anywhere). */
let voice: SpeechSynthesisVoice | null | undefined;

function germanVoice(): SpeechSynthesisVoice | null {
  if (voice !== undefined && voice) return voice;
  const all = speechSynthesis.getVoices();
  voice = all.find((v) => v.lang === 'de-DE' && /premium|enhanced|anna|helena/i.test(v.name)) ?? all.find((v) => v.lang === 'de-DE') ?? all.find((v) => v.lang.startsWith('de')) ?? null;
  return voice;
}

export function canSpeak(): boolean {
  return 'speechSynthesis' in window;
}

export function sayGerman(text: string, slow = false): void {
  if (!canSpeak() || !text.trim()) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'de-DE';
  const v = germanVoice();
  if (v) u.voice = v;
  u.rate = slow ? 0.7 : 0.9;
  speechSynthesis.speak(u);
}
