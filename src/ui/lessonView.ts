import { BACKUP_REMINDER_DAYS } from '../config';
import { backupReminderDue } from '../data/backup';
import { db, type TranscriptLine } from '../data/db';
import { getApiKey } from '../data/settings';
import { LessonController, type Snapshot } from '../lesson/controller';
import { formatClock } from '../lesson/plan';
import { TOPICS } from '../lesson/topics';
import { lessonItemIds } from '../lesson/memory';
import { h } from './dom';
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
      topicSelect.value = partSelect.value;
      syncTitle();
      return;
    }
    const i = Number(partSelect.value);
    if (!Number.isNaN(i)) controller?.goToPart(i);
  });
  // Front page: one clear list to choose the lesson — next one, any topic, or repeat a past lesson.
  const topicSelect = h('select', { 'aria-label': 'Choose lesson', class: 'lesson-pick' }) as HTMLSelectElement;
  topicSelect.addEventListener('change', () => syncTitle());
  const topicRow = h('section', { class: 'pick' }, h('div', { class: 'pick-title' }, 'Choose your lesson'), topicSelect);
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
  const resumeBtn = h('button', { class: 'big go', style: 'display:none' }, 'Resume');
  const banners = h('div', { class: 'stack' });
  const root = h('div', { class: 'lesson' }, banners, h('div', { class: 'top' }, part, clock), sub, level, phrase, transcript, msg, controls, topicRow, h('div', { class: 'row' }, shortChip), resumeBtn, big);
  return { root, part, partText, partSelect, topicSelect, topicRow, clock, sub, level, de, en, transcript, controls, shortBox, shortChip, msg, big, resumeBtn, banners };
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
        const v = u.topicSelect.value;
        const topic = v.startsWith('t:') ? Number(v.slice(2)) : undefined;
        const redoOf = v.startsWith('r:') ? v.slice(2) : undefined;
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
  const nextNo = meta.lessonCount + 1;
  u.partText.textContent = `Lesson ${nextNo}`;
  u.partText.dataset.next = `Lesson ${nextNo}`;
  u.topicRow.style.display = '';
  u.controls.style.display = 'none'; // lesson buttons appear once a lesson starts
  const keep = pendingRedo ? `r:${pendingRedo.id}` : u.topicSelect.value;
  const past = (await db.allLessons()).filter((l) => !l.redoOf && lessonItemIds(l).size > 0).reverse();
  const date = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const optionNodes: Node[] = ([
    h('option', { value: '' }, `▶ Next: lesson ${nextNo} — ${short(TOPICS[meta.currentTopic - 1].title)}`),
    h(
      'optgroup',
      { label: 'New lesson on a topic' },
      ...TOPICS.map((t) => h('option', { value: `t:${t.id}` }, `${t.id}. ${short(t.title)}${meta.topicsMastered.includes(t.id) ? ' ✓' : ''}`)),
    ),
    past.length
      ? h(
          'optgroup',
          { label: 'Repeat a past lesson (same words)' },
          ...past.map((l) => h('option', { value: `r:${l.id}` }, `Lesson ${l.number} · ${date(l.startedAt)} · ${short(TOPICS[l.topic - 1].title)}`)),
        )
      : null,
  ] as (Node | null)[]).filter((x): x is Node => !!x);
  u.topicSelect.replaceChildren(...optionNodes);
  // The "Lesson N ▾" title is the same list: tap it to change the lesson.
  u.partSelect.replaceChildren(...optionNodes.map((n) => n.cloneNode(true)));
  u.partSelect.dataset.sig = '';
  u.partSelect.style.display = '';
  u.topicSelect.value = keep;
  if (u.topicSelect.value !== keep) u.topicSelect.value = '';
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

function short(t: string): string {
  return t.length > 34 ? `${t.slice(0, 32)}…` : t;
}

/** Title on the front page shows the chosen lesson, with ▾ to say it can be tapped. */
function syncTitle(): void {
  const u = ui!;
  if (lessonRunning()) return;
  u.partSelect.value = u.topicSelect.value;
  const opt = u.topicSelect.selectedOptions[0];
  const v = u.topicSelect.value;
  const next = u.partText.dataset.next ?? 'Lesson';
  const label = v === '' ? next : v.startsWith('t:') ? `${next} · Topic ${v.slice(2)}` : `Repeat ${opt?.textContent?.split(' · ')[0] ?? 'lesson'}`;
  u.partText.textContent = `${label} ▾`;
}
