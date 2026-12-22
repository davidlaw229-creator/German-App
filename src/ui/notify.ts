/**
 * A phone notification after each lesson with the words to learn. It is made on the phone by
 * the app itself (no server, nothing leaves the phone). On iPhone this needs the app added to
 * the Home Screen and notifications allowed once.
 */
import type { LessonRecord } from '../data/db';
import type { Item } from '../lesson/srs';

const PREF = 'gt.notifyAfterLesson';

export interface WordsToLearn {
  fresh: Item[];
  missed: Item[];
}

/** New words taught in this lesson, and words he got wrong in it (not counting the new ones). */
export function wordsToLearn(lesson: LessonRecord, items: Item[]): WordsToLearn {
  const byId = new Map(items.map((i) => [i.id, i]));
  const fresh = [...new Set(lesson.itemsAdded)].map((id) => byId.get(id)).filter((i): i is Item => !!i);
  const missedIds = [...new Set(lesson.results.filter((r) => !r.correct).map((r) => r.itemId))].filter((id) => !lesson.itemsAdded.includes(id));
  const missed = missedIds.map((id) => byId.get(id)).filter((i): i is Item => !!i);
  return { fresh, missed };
}

const name = (i: Item) => `${i.article ? `${i.article} ` : ''}${i.german} – ${i.english}`;

export function notificationText(lessonNumber: number, w: WordsToLearn): { title: string; body: string } | null {
  if (!w.fresh.length && !w.missed.length) return null;
  const parts: string[] = [];
  if (w.fresh.length) parts.push(`New: ${w.fresh.map(name).join('; ')}`);
  if (w.missed.length) parts.push(`Practise: ${w.missed.map(name).join('; ')}`);
  return { title: `Lesson ${lessonNumber} done — words to learn`, body: parts.join('\n') };
}

export function notifySupported(): boolean {
  return 'Notification' in window && 'serviceWorker' in navigator;
}
export function notifyOn(): boolean {
  return notifySupported() && Notification.permission === 'granted' && localStorage.getItem(PREF) !== 'off';
}
/** Call from a tap. Returns true when notifications are now on. */
export async function enableNotify(): Promise<boolean> {
  if (!notifySupported()) return false;
  const p = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  localStorage.setItem(PREF, p === 'granted' ? 'on' : 'off');
  return p === 'granted';
}
export function disableNotify(): void {
  localStorage.setItem(PREF, 'off');
}
/** True once he has said yes or no, so the front page stops offering it. */
export function notifyAsked(): boolean {
  return localStorage.getItem(PREF) !== null || (notifySupported() && Notification.permission === 'denied');
}

export async function notifyLessonDone(lesson: LessonRecord, items: Item[]): Promise<void> {
  if (!notifyOn()) return;
  const t = notificationText(lesson.number, wordsToLearn(lesson, items));
  if (!t) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    await reg.showNotification(t.title, { body: t.body, tag: `lesson-${lesson.id}`, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png' });
  } catch {
    /* notifications unavailable right now */
  }
}
