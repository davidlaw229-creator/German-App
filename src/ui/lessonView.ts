import { BACKUP_REMINDER_DAYS } from '../config';
import { backupReminderDue } from '../data/backup';
import { db, type TranscriptLine } from '../data/db';
import { getApiKey, getSettings, saveSettings } from '../data/settings';
import { LessonController, type Snapshot } from '../lesson/controller';
import { formatClock } from '../lesson/plan';
import { TOPICS } from '../lesson/topics';
import { h } from './dom';
import { tidyLessons } from '../data/tidy';
import { vocabWidget } from './vocab';
import { enableNotify, notifyAsked, notifySupported, notificationText, wordsToLearn } from './notify';
import { backupNow } from './settingsView';

let controller: LessonController | null = null;
let pendingRedo: { id: string; number: number } | null = null;

/** Called from Progress → History: the next Start redoes that lesson. */
export function setPendingRedo(r: { id: string; number: number } | null): void {
  pendingRedo = r;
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
  // Front page, top left: the title picks the lesson (next or a past one); the line below picks the topic.
  const topicText = h('span', {}, '');
  const topicSelect = h('select', { 'aria-label': 'Choose topic', class: 'part-select topic-select' }) as HTMLSelectElement;
  topicSelect.addEventListener('change', () => syncTitle());
  const topicRow = h('div', { class: 'topic-line' }, topicText, topicSelect);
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
  const root = h('div', { class: 'lesson' }, banners, h('div', { class: 'top' }, part, clock), topicRow, sub, level, phrase, transcript, msg, controls, talkMode, h('div', { class: 'row' }, shortChip), resumeBtn, talkBtn, big, vocabWidget(), h('div', { class: 'version' }, `Version: ${typeof __BUILD__ === 'string' ? __BUILD__ : 'dev'}`));
  return { root, part, partText, partSelect, topicSelect, topicRow, topicText, clock, sub, level, de, en, transcript, controls, shortBox, shortChip, msg, big, resumeBtn, banners, talkBtn, talkMode };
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
        const lv = u.partSelect.value;
        const tv = u.topicSelect.value;
        const redoOf = lv.startsWith('r:') ? lv.slice(2) : undefined;
        const topic = !redoOf && tv.startsWith('t:') ? Number(tv.slice(2)) : undefined;
        pendingRedo = null;
        void controller!.start(u.shortBox.checked, { topic, redoOf });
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

let lessonJustEnded = false;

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
  await tidyLessons(resume?.lessonId);
  const meta = await db.getMeta();
  const items = await db.allItems();
  // Straight after a lesson: the words to learn from it.
  if (lessonJustEnded) {
    const last = (await db.allLessons()).filter((l) => l.endedAt).at(-1);
    const t = last && notificationText(last.number, wordsToLearn(last, items));
    if (t) u.banners.append(h('div', { class: 'banner words' }, h('b', {}, t.title), ...t.body.split('\n').map((line) => h('div', {}, line))));
  }
  // Offer the phone notification once.
  if (!notifyAsked()) {
    if (notifySupported()) {
      const b: HTMLElement = h(
        'div',
        { class: 'banner' },
        '🔔 Get the words to learn as a phone notification after each lesson. ',
        h('button', {
          onclick: async () => {
            const on = await enableNotify();
            b.replaceChildren(on ? '🔔 Done: you will get a notification after each lesson.' : 'Notifications are off. You can turn them on in Settings.');
          },
        }, 'Turn on'),
      );
      u.banners.append(b);
    } else if (/iPhone|iPad/.test(navigator.userAgent) && !(navigator as Navigator & { standalone?: boolean }).standalone) {
      u.banners.append(h('div', { class: 'banner' }, '🔔 For a notification with your words after each lesson, add this app to your Home Screen (Share → Add to Home Screen) and open it from there.'));
    }
  }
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
  const nextNo = meta.lessonCount + 1;
  u.partText.textContent = `Lesson ${nextNo}`;
  u.partText.dataset.next = `Lesson ${nextNo}`;
  u.topicRow.style.display = '';
  u.controls.style.display = 'none'; // lesson buttons appear once a lesson starts
  syncTalkMode(false);
  u.clock.textContent = u.shortBox.checked ? '10:00' : '30:00'; // not the last lesson's time
  // After a lesson the choice goes back to the next lesson, so finishing lesson 1 moves you on to lesson 2.
  const keepLesson = pendingRedo ? `r:${pendingRedo.id}` : lessonJustEnded ? '' : u.partSelect.value.startsWith('r:') ? u.partSelect.value : '';
  const keepTopic = lessonJustEnded ? '' : u.topicSelect.value;
  lessonJustEnded = false;
  // Every lesson done so far (tap one to do it again), then the next one, in order: 1, 2, 3…
  const all = await db.allLessons();
  const past = all.filter((l) => !l.redoOf);
  const goes = (id: string) => all.filter((l) => l.id === id || l.redoOf?.id === id).length;
  u.partText.dataset.currentTopic = String(meta.currentTopic);
  u.partSelect.replaceChildren(
    ...past.map((l) => {
      const n = goes(l.id);
      return h('option', { value: `r:${l.id}`, 'data-topic': String(l.topic) }, `Lesson ${l.number} · ${short(TOPICS[l.topic - 1].title)} · ✓ done${n > 1 ? ` ${n}×` : ''}`);
    }),
    h('option', { value: '' }, `Lesson ${nextNo} · next ▶`),
  );
  u.topicSelect.replaceChildren(
    h('option', { value: '' }, `Next topic: ${meta.currentTopic}. ${short(TOPICS[meta.currentTopic - 1].title)}`),
    ...TOPICS.map((t) => h('option', { value: `t:${t.id}` }, `${t.id}. ${short(t.title)}${meta.topicsMastered.includes(t.id) ? ' ✓' : ''}`)),
  );
  u.partSelect.dataset.sig = '';
  u.partSelect.style.display = '';
  u.partSelect.value = keepLesson;
  if (u.partSelect.value !== keepLesson) u.partSelect.value = '';
  u.topicSelect.value = keepTopic;
  if (u.topicSelect.value !== keepTopic) u.topicSelect.value = '';
  syncTitle();
  pendingRedo = null;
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
    u.topicRow.style.display = 'none';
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
    u.sub.replaceChildren(h('span', {}, dot, s.state === 'live' ? `Listening${micShort()}` : s.state === 'paused' ? 'Paused' : 'Connecting'), h('span', {}, `Lesson ${formatClock(s.lessonRemainingMs)} left`));
  }
  u.msg.textContent = s.message;
  u.msg.className = `msg ${s.state === 'error' ? 'err' : ''}`;
  if (s.state === 'ended' || s.state === 'error') {
    if (s.state === 'ended') lessonJustEnded = true;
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

function short(t: string): string {
  return t.length > 34 ? `${t.slice(0, 32)}…` : t;
}

/** Top left on the front page: the chosen lesson (title) and topic (line below), each with ▾. */
function syncTitle(): void {
  const u = ui!;
  if (lessonRunning()) return;
  const lv = u.partSelect.value;
  const repeat = lv.startsWith('r:');
  const opt = u.partSelect.selectedOptions[0];
  u.partText.textContent = `${repeat ? `${opt?.textContent?.split(' · ')[0] ?? 'Lesson'} (again)` : (u.partText.dataset.next ?? 'Lesson')} ▾`;
  const tv = u.topicSelect.value;
  const topicId = repeat ? Number(opt?.dataset.topic ?? 1) : tv.startsWith('t:') ? Number(tv.slice(2)) : Number(u.partText.dataset.currentTopic ?? 1);
  u.topicText.textContent = `Topic ${topicId}: ${short(TOPICS[topicId - 1].title)}${repeat ? '' : ' ▾'}`;
  u.topicSelect.disabled = repeat; // a repeat keeps that lesson's topic
  u.topicRow.classList.toggle('locked', repeat);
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

/** " · AirPods Pro" — which microphone the lesson is using, so you can see it picked the right one. */
function micShort(): string {
  const n = (controller?.micName ?? '').replace(/\s*\(.*\)$/, '').trim();
  return n ? ` · 🎤 ${n.length > 14 ? `${n.slice(0, 13)}…` : n}` : '';
}
