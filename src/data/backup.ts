/** One-tap backup/restore. Backups contain lesson data only — never the API key. */
import { db, type LessonRecord, type Meta } from './db';
import type { Item } from '../lesson/srs';

export interface Backup {
  app: 'german-tutor';
  version: 1;
  exportedAt: string;
  meta: Meta;
  items: Item[];
  lessons: LessonRecord[];
}

export async function makeBackup(now = new Date()): Promise<Backup> {
  return {
    app: 'german-tutor',
    version: 1,
    exportedAt: now.toISOString(),
    meta: await db.getMeta(),
    items: await db.allItems(),
    lessons: await db.allLessons(),
  };
}

export function parseBackup(text: string): Backup {
  const b = JSON.parse(text);
  if (b?.app !== 'german-tutor' || b.version !== 1 || !Array.isArray(b.items) || !Array.isArray(b.lessons) || !b.meta) {
    throw new Error('This file is not a German Tutor backup.');
  }
  return b as Backup;
}

/** Replaces all lesson data with the backup's contents. */
export async function restoreBackup(b: Backup): Promise<void> {
  await db.clearAll();
  for (const i of b.items) await db.putItem(i);
  for (const l of b.lessons) await db.putLesson(l);
  await db.putMeta({ ...b.meta, id: 'meta' });
}

export async function markBackedUp(now = new Date()): Promise<void> {
  const m = await db.getMeta();
  await db.putMeta({ ...m, lastBackupAt: now.toISOString() });
}

/** True if there is data and no backup in the last `days` days (and we haven't nagged today). */
export function backupReminderDue(meta: Meta, hasData: boolean, now: Date, days: number): boolean {
  if (!hasData) return false;
  const last = meta.lastBackupAt ? new Date(meta.lastBackupAt).getTime() : new Date(meta.createdAt).getTime();
  const nagged = meta.lastBackupReminderAt ? new Date(meta.lastBackupReminderAt).getTime() : 0;
  const DAY = 86_400_000;
  return now.getTime() - last >= days * DAY && now.getTime() - nagged >= DAY;
}

export function downloadFile(name: string, content: string, type: string): void {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Use the share sheet on phones when possible (lets you save to Files / iCloud / Drive). */
export async function shareOrDownload(name: string, content: string, type: string): Promise<void> {
  const file = new File([content], name, { type });
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (nav.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name });
      return;
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') throw e;
    }
  }
  downloadFile(name, content, type);
}
