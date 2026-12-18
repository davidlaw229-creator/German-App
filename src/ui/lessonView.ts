import { BACKUP_REMINDER_DAYS } from '../config';
import { backupReminderDue } from '../data/backup';
import { db, type TranscriptLine } from '../data/db';
import { getApiKey, getSettings, saveSettings } from '../data/settings';
import { LessonController, type Snapshot } from '../lesson/controller';
import { formatClock } from '../lesson/plan';
import { UNITS } from '../lesson/curriculum';
import { currentUnit } from '../lesson/memory';
import { h } from './dom';
import { backupNow } from './settingsView';

let controller: LessonController | null = null;
let pendingUnit: number | null = null;
let shownNext = 0;

/** Called from Progress: choose this lesson on the Lesson screen. */
export function choosePendingUnit(n: number): void {
  pendingUnit = n;
}
let ui: ReturnType<typeof buildUI> | null = null;

function buildUI() {
  const partText = h('span', {}, 'Ready');
  const partSelect = h('select', { class: 'part-select', 'aria-label': 'Go to part' }) as HTMLSelectElement;
  const part = h('div', { class: 'part' }, partText, partSelect);
  partSelect.addEventListener('change', () => {
    if (!lessonRunning()) {
      // Front page: the title picks the lesson.
      syncTitle();
      return;
    }
    const i = Number(partSelect.value);
    if (!Number.isNaN(i)) controller?.goToPart(i);
  });
  const clock = h('div', { class: 'clock' }, '30:00');
  const sub = h('div', { class: 'sub' }, h('span', {}, ''), h('span', {}, ''));
  const level = h('div', { class: 'level' }, h('div'));
  const de = h('div', { class: 'de' }, 'Guten Tag!');
  const en = h('div', { class: 'en' }, 'Tap Start and speak — English, German or both.');
  const phrase = h('div', { class: 'phrase' }, de, en);
  const transcript = h('div', { class: 'transcript', 'aria-live': 'polite' });
  const btn = (label: string, action: Parameters<LessonController['button']>[0]) =>
    h('button', { 'data-action': action, onclick: () => controller?.button(action) }, label);
  const controls = h('div', { class: 'controls' }, btn('Slower', 'slower'), btn('Again', 'again'), btn('In English', 'english'), btn('Next', 'next'), btn('Wrap up', 'wrap_up'), h('button', {
      'data-action': 'restart',
      onclick: () => {
        if (confirm('End this lesson (it is saved) and start a new one?')) void controller?.restart();
      },
    }, 'Restart'));
  const shortBox = h('input', { type: 'checkbox', id: 'short' }) as HTMLInputElement;
  const shortChip = h('label', { class: 'chip', for: 'short' }, shortBox, 'Short lesson (10 min)');
  const msg = h('div', { class: 'msg' });
  const big = h('button', { class: 'big go' }, 'Start');
  // Hold-to-talk (Settings): the tutor hears David only while this is held.
  const talkBtn = h('button', { class: 'big talk', style: 'display:none' }, 'Hold to talk') as HTMLButtonElement;
  const press = (e: Event) => {
    e.preventDefault();
    controller?.talkStart();
    talkBtn.classList.add('on');
    talkBtn.textContent = 'Listening… let go when done';
  };
  const release = () => {
    if (!talkBtn.classList.contains('on')) return;
    controller?.talkEnd();
    talkBtn.classList.remove('on');
    talkBtn.textContent = 'Hold to talk';
  };
  talkBtn.addEventListener('pointerdown', press);
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) talkBtn.addEventListener(ev, release);
  talkBtn.addEventListener('contextmenu', (e) => e.preventDefault());
  // Choose how to talk right here on the main screen, before or during a lesson.
  const modeBtn = (mode: 'handsfree' | 'hold', label: string) =>
    h('button', { 'data-mode': mode, onclick: () => setTalkMode(mode) }, label);
  const talkMode = h('div', { class: 'talkmode', role: 'group', 'aria-label': 'How I talk' }, modeBtn('handsfree', '🎙 Hands-free'), modeBtn('hold', '✋ Hold to talk'));
  const resumeBtn = h('button', { class: 'big go', style: 'display:none' }, 'Resume');
  const banners = h('div', { class: 'stack' });
  const root = h('div', { class: 'lesson' }, banners, h('div', { class: 'top' }, part, clock), sub, level, phrase, transcript, msg, controls, talkMode, h('div', { class: 'row' }, shortChip), resumeBtn, talkBtn, big, h('div', { class: 'version' }, `Version: ${typeof __BUILD__ === 'string' ? __BUILD__ : 'dev'}`));
  return { root, part, partText, partSelect, clock, sub, level, de, en, transcript, controls, shortBox, shortChip, msg, big, resumeBtn, banners, talkBtn, talkMode };
}

export async function lessonView(): Promise<HTMLElement> {
  if (!ui) {
    ui = buildUI();
    const u = ui;
    controller = new LessonController({
      update: (s) => render(s),
      transcript: (lines) => renderTranscript(lines),
      phrase: (g, e) => {
        u.de.textContent = g;
        u.en.textContent = e ?? '';
      },
      micLevel: (l) => ((u.level.firstChild as HTMLElement).style.width = `${Math.min(100, l * 220)}%`),
    });
    let lastTap = 0;
    u.big.addEventListener('click', () => {
      if (Date.now() - lastTap < 1000) return;
      lastTap = Date.now();
      const st = controller!.currentState;
      if (st === 'live' || st === 'reconnecting' || st === 'connecting' || st === 'ending' || st === 'paused') void controller!.end();
      else {
        void controller!.start(u.shortBox.checked, { unit: Number(u.partSelect.value) || undefined });
      }
    });
    u.resumeBtn.addEventListener('click', () => void controller!.resume());
  }
  await refreshIdleExtras();
  return ui.root;
}

export function lessonRunning(): boolean {
  const s = controller?.currentState;
  return s === 'live' || s === 'reconnecting' || s === 'connecting' || s === 'ending' || s === 'paused';
}

async function refreshIdleExtras(): Promise<void> {
  const u = ui!;
  if (lessonRunning()) return;
  u.banners.replaceChildren();
  if (!getApiKey()) {
    u.banners.append(h('div', { class: 'banner' }, 'No API key yet. ', h('a', { href: '#/settings' }, 'Open Settings to add it.')));
  }
  const resume = await db.getResume();
  u.resumeBtn.style.display = resume ? '' : 'none';
  if (resume) u.msg.textContent = 'A lesson was interrupted. Tap Resume to continue it, or Start for a new one.';
  const meta = await db.getMeta();
  const items = await db.allItems();
  const now = new Date();
  if (backupReminderDue(meta, items.length > 0, now, BACKUP_REMINDER_DAYS)) {
    const b = h(
      'div',
      { class: 'banner' },
      'Weekly reminder: back up your lessons. Phone browsers can delete saved data.',
      h(
        'div',
        { class: 'row' },
        h('button', { onclick: async () => { await backupNow(); b.remove(); } }, 'Back up now'),
        h('button', { onclick: async () => { await db.putMeta({ ...(await db.getMeta()), lastBackupReminderAt: new Date().toISOString() }); b.remove(); } }, 'Later'),
      ),
    );
    u.banners.append(b);
  }
  u.controls.style.display = 'none'; // lesson buttons appear once a lesson starts
  syncTalkMode(false);
  // Lesson picker: every lesson, by number only. The next one is chosen unless David picked another.
  const next = currentUnit(meta);
  const showingLessons = u.partSelect.dataset.sig === 'lessons';
  const keep = pendingUnit ?? (showingLessons && shownNext === next ? Number(u.partSelect.value) : next);
  u.partSelect.replaceChildren(...UNITS.map((x) => h('option', { value: String(x.n) }, `Lesson ${x.n}`)));
  u.partSelect.dataset.sig = 'lessons';
  u.partSelect.setAttribute('aria-label', 'Choose lesson');
  u.partSelect.style.display = '';
  u.partSelect.value = String(keep);
  shownNext = next;
  pendingUnit = null;
  syncTitle();
}

function render(s: Snapshot): void {
  const u = ui!;
  const running = s.state === 'live' || s.state === 'reconnecting' || s.state === 'ending';
  const busy = running || s.state === 'connecting';
  u.big.textContent = busy ? 'End' : s.state === 'paused' ? 'End lesson' : 'Start';
  u.big.className = `big ${busy || s.state === 'paused' ? 'stop' : 'go'}`;
  u.resumeBtn.style.display = s.state === 'paused' ? '' : u.resumeBtn.style.display;
  if (busy) u.resumeBtn.style.display = 'none';
  u.shortChip.style.display = busy || s.state === 'paused' ? 'none' : '';
  if (busy || s.state === 'paused') {
    u.controls.style.display = '';
    u.banners.replaceChildren();
  }
  syncTalkMode(running);
  // Part picker: tap the part name to jump to any part.
  const parts = controller?.parts ?? [];
  u.partSelect.style.display = s.state === 'live' && parts.length ? '' : 'none';
  const sig = parts.map((p) => `${p.label}${p.current ? '*' : ''}`).join('|');
  if (u.partSelect.dataset.sig !== sig) {
    u.partSelect.dataset.sig = sig;
    u.partSelect.setAttribute('aria-label', 'Go to part');
    u.partSelect.replaceChildren(...parts.map((p, i) => h('option', { value: String(i), selected: p.current }, `${p.current ? '▸ ' : ''}${p.label}`)));
  }
  u.controls.querySelectorAll('button').forEach((b) => {
    const restart = (b as HTMLElement).dataset.action === 'restart';
    (b as HTMLButtonElement).disabled = restart ? !(running || s.state === 'paused' || s.state === 'connecting') : s.state !== 'live';
  });
  u.controls.querySelector('[data-action="slower"]')?.classList.toggle('on', s.slower);
  if (s.partLabel) u.partText.textContent = s.state === 'live' ? `${s.partLabel} ▾` : s.partLabel;
  if (busy || s.state === 'paused') {
    u.clock.textContent = formatClock(s.partRemainingMs);
    const dot = h('span', { class: `dot ${s.state === 'live' ? '' : 'wait'}` });
    u.sub.replaceChildren(h('span', {}, dot, s.state === 'live' ? 'Listening' : s.state === 'paused' ? 'Paused' : 'Connecting'), h('span', {}, `Lesson ${formatClock(s.lessonRemainingMs)} left`));
  }
  u.msg.textContent = s.message;
  u.msg.className = `msg ${s.state === 'error' ? 'err' : ''}`;
  if (s.state === 'ended' || s.state === 'error') {
    u.sub.replaceChildren();
    void refreshIdleExtras();
  }
}

/** Incremental render: only the last line changes while text streams in. */
function renderTranscript(lines: TranscriptLine[]): void {
  const box = ui!.transcript;
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
  while (box.children.length > lines.length) box.lastChild!.remove();
  for (let i = Math.max(0, box.children.length - 1); i < lines.length; i++) {
    let el = box.children[i] as HTMLElement | undefined;
    if (!el) {
      el = h('div');
      box.append(el);
    }
    el.className = `line ${lines[i].who}`;
    if (el.textContent !== lines[i].text) el.textContent = lines[i].text;
  }
  if (atBottom) box.scrollTop = box.scrollHeight;
}

/** Top left on the front page: the chosen lesson. */
function syncTitle(): void {
  const u = ui!;
  if (!lessonRunning()) u.partText.textContent = `Lesson ${u.partSelect.value} ▾`;
}

function setTalkMode(mode: 'handsfree' | 'hold'): void {
  if (controller) controller.setTalkMode(mode);
  else saveSettings({ ...getSettings(), talkMode: mode });
  syncTalkMode(lessonRunning());
}

function syncTalkMode(running: boolean): void {
  const u = ui!;
  const mode = getSettings().talkMode;
  for (const b of u.talkMode.querySelectorAll('button')) b.classList.toggle('on', b.dataset.mode === mode);
  u.talkBtn.style.display = running && mode === 'hold' ? '' : 'none';
}
