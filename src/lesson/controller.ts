/**
 * Runs one lesson: app-owned clock, Gemini Live session, audio, memory, transcript, wake lock,
 * pause/resume and reconnection.
 */
import { AudioEngine } from '../audio/engine';
import { db, type LessonRecord, type ResumeState, type TranscriptLine } from '../data/db';
import { getApiKey, getSettings, saveSettings } from '../data/settings';
import { LiveError, LiveSession, type FunctionCall } from '../live/client';
import { LessonClock, type ClockEvent } from './clock';
import { hasRealWords, isConfused, isRepeatRequest, pickGermanPhrase, untaughtGerman } from './german';
import { buildContext, factualSummary, LessonMemory, lessonItemIds } from './memory';
import { buildPlan, type LessonPlan } from './plan';
import { tidyLessons } from '../data/tidy';
import { ITEMS_CHANGED } from '../ui/vocab';
import { notifyLessonDone } from '../ui/notify';
import { appMsg, buildSystemPrompt, partDescription } from './prompt';
import { TOOL_DECLARATIONS } from './tools';

export interface StartChoice {
  /** topic to practise; default: the next topic in order */
  topic?: number;
  /** id of a past lesson to redo */
  redoOf?: string;
}

export type LessonState = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'paused' | 'ending' | 'ended' | 'error';

export interface Snapshot {
  state: LessonState;
  partLabel: string;
  partRemainingMs: number;
  lessonRemainingMs: number;
  message: string;
  short: boolean;
  slower: boolean;
}

export interface LessonUI {
  update(s: Snapshot): void;
  transcript(lines: TranscriptLine[]): void;
  phrase(german: string, english?: string): void;
  micLevel(level: number): void;
}

export class LessonController {
  private audio = new AudioEngine();
  private live: LiveSession | null = null;
  private clock: LessonClock | null = null;
  private plan: LessonPlan | null = null;
  private memory: LessonMemory | null = null;
  private lesson: LessonRecord | null = null;
  private state: LessonState = 'idle';
  private message = '';
  private timer: number | undefined;
  private wakeLock: WakeLockSentinel | null = null;
  private lines: TranscriptLine[] = [];
  private curYou: TranscriptLine | null = null;
  /** what David said since the tutor's last finished turn ('' once the tutor has answered) */
  private lastYou = '';
  /** input transcription works on this connection (so the noise check can be trusted) */
  private heardTranscripts = false;
  private lastUnknownWarn = 0;
  private heardAtCall = new Map<string, boolean>();
  private curTutor: TranscriptLine | null = null;
  private phraseShownThisTurn = false;
  private confusionSent = false;
  private endingTimer: number | undefined;
  private lastSave = 0;
  private slower = false;
  private restarting = false;
  private holdMode = getSettings().talkMode === 'hold';
  private holding = false;

  constructor(private ui: LessonUI) {
    document.addEventListener('visibilitychange', () => this.onVisibility());
    window.addEventListener('pagehide', () => void this.saveResume());
    this.audio.onChunk = (b64) => {
      // Hold-to-talk: while the Talk button is not held, Google gets silence instead of the
      // microphone, so noises never reach the tutor and letting go ends the turn naturally.
      this.live?.sendAudio(this.holdMode && !this.holding ? silenceLike(b64) : b64);
    };
    this.audio.onLevel = (l) => this.ui.micLevel(l);
    this.audio.onMicChange = () => this.emit();
    this.audio.onMicLost = () => {
      if (this.isActive()) void this.pause('The microphone stopped. Tap Resume to continue.');
    };
    this.audio.onStateChange = (s) => {
      // iOS reports 'interrupted' during a phone call.
      if ((s === 'interrupted' || s === 'suspended') && this.isActive()) void this.pause('Interrupted. Tap Resume to continue.');
    };
  }

  /** Switch between hands-free and hold-to-talk; works any time, also mid-lesson. */
  setTalkMode(mode: 'handsfree' | 'hold'): void {
    this.holdMode = mode === 'hold';
    this.holding = false;
    saveSettings({ ...getSettings(), talkMode: mode });
  }
  /** Talk button pressed (hold mode): stop the tutor and listen. */
  talkStart(): void {
    if (!this.holdMode) return;
    this.holding = true;
    this.audio.stopPlayback();
  }
  /** Talk button released: silence follows, so Google ends David's turn. */
  talkEnd(): void {
    this.holding = false;
  }

  get micName(): string {
    return this.audio.micName;
  }

  get currentState(): LessonState {
    return this.state;
  }

  private isActive(): boolean {
    return this.state === 'live' || this.state === 'reconnecting' || this.state === 'connecting';
  }

  // ---------- starting ----------

  async start(short: boolean, choice: StartChoice = {}): Promise<void> {
    try {
      await this.startInner(short, choice);
    } catch (e) {
      // Never leave the screen stuck on "Connecting…".
      this.live?.close();
      this.live = null;
      this.audio.stopMic();
      this.fail(`Could not start: ${(e as Error).message}`);
    }
  }

  /**
   * Start this same lesson again from the beginning (same number, same topic, same length).
   * A real attempt is kept in the history; a false start is dropped.
   */
  async restart(): Promise<void> {
    const short = this.plan?.short ?? false;
    const l = this.lesson;
    const real = !!l && (l.results.length > 0 || l.itemsAdded.length > 0 || (this.clock?.elapsedMs ?? 0) >= 3 * 60_000);
    const choice: StartChoice = real ? { redoOf: l!.redoOf?.id ?? l!.id } : { topic: l?.topic, redoOf: l?.redoOf?.id };
    void this.audio.ctx?.resume(); // while still inside the tap, for iOS
    await this.end(!real);
    await this.start(short, choice);
  }

  private async startInner(short: boolean, choice: StartChoice): Promise<void> {
    if (!getApiKey()) {
      this.fail('Add your Gemini API key in Settings first.');
      return;
    }
    this.setState('connecting', 'Connecting…');
    try {
      await this.audio.start(getSettings().micDeviceId); // inside the tap gesture
    } catch (e) {
      this.fail(micError(e));
      return;
    }
    await this.finishAbandoned();
    await tidyLessons(); // numbers stay 1, 2, 3… with no false starts in between
    const meta = await db.getMeta();
    // A repeat always points at the original lesson and keeps its number.
    let redoSource = choice.redoOf ? await db.getLesson(choice.redoOf) : undefined;
    if (redoSource?.redoOf) redoSource = (await db.getLesson(redoSource.redoOf.id)) ?? redoSource;
    const number = redoSource ? redoSource.number : meta.lessonCount + 1;
    // Redo lessons don't count towards the every-seventh progress check.
    const fullNumber = short || redoSource ? null : meta.fullLessonCount + 1;
    this.plan = buildPlan(number, fullNumber ?? 0, short, !!redoSource, (await db.allItems()).length);
    await db.putMeta({ ...meta, lessonCount: redoSource ? meta.lessonCount : number, fullLessonCount: fullNumber ?? meta.fullLessonCount });
    this.lesson = {
      id: crypto.randomUUID(),
      number,
      fullNumber,
      short,
      kind: this.plan.kind,
      noReview: this.plan.parts[0].id !== 'review' || undefined,
      topic: redoSource?.topic ?? choice.topic ?? meta.currentTopic,
      redoOf: redoSource ? { id: redoSource.id, number: redoSource.number } : undefined,
      startedAt: new Date().toISOString(),
      completed: false,
      partsReached: [this.plan.parts[0].id],
      results: [],
      itemsAdded: [],
      transcript: [],
    };
    await db.putLesson(this.lesson);
    this.memory = new LessonMemory(this.lesson);
    this.clock = new LessonClock(this.plan);
    this.lines = [];
    this.ui.transcript(this.lines);
    this.ui.phrase('', ''); // clear the last lesson's phrase
    const ctx = await this.context();
    const ok = await this.openSession(undefined, false);
    if (!ok) return;
    this.live!.sendText(appMsg.start(this.plan, ctx.hasHistory));
    this.beginRunning();
  }

  /** Resume after an interruption or a reload. */
  async resume(): Promise<void> {
    const r = await db.getResume();
    if (!this.lesson || !this.clock) {
      if (!r) return;
      const lesson = await db.getLesson(r.lessonId);
      if (!lesson) {
        await db.clearResume();
        return;
      }
      this.lesson = lesson;
      this.plan = buildPlan(lesson.number, lesson.fullNumber ?? 0, lesson.short, lesson.kind === 'redo', lesson.noReview ? 0 : Infinity);
      this.clock = new LessonClock(this.plan, r);
      this.memory = new LessonMemory(lesson);
      this.lines = [...lesson.transcript];
      this.ui.transcript(this.lines);
    }
    this.setState('connecting', 'Resuming…');
    try {
      await this.audio.start(getSettings().micDeviceId);
    } catch (e) {
      this.fail(micError(e));
      return;
    }
    const handle = this.live?.resumptionHandle ?? r?.handle;
    let ok = false;
    if (handle) ok = await this.openSession(handle, false, true);
    if (!ok) ok = await this.openSession(undefined, true);
    if (!ok) return;
    this.live!.sendText(appMsg.resumed());
    this.beginRunning();
  }

  /**
   * Opens a Live session. withResumePrompt: fresh connection that carries the saved lesson state.
   * quiet: failures are not shown (we will fall back).
   */
  private async openSession(handle: string | undefined, withResumePrompt: boolean, quiet = false): Promise<boolean> {
    const plan = this.plan!;
    const ctx = await this.context();
    const clock = this.clock!;
    const systemPrompt = buildSystemPrompt({
      plan,
      lessonNumber: this.lesson!.number,
      topicId: this.lesson!.topic,
      ctx,
      redoOf: this.lesson!.redoOf?.number,
      resume: withResumePrompt
        ? {
            partIndex: Math.min(clock.partIndex, plan.parts.length - 1),
            minutesLeftInPart: clock.remaining().part / 60_000,
            recentTranscript: this.lines
              .slice(-14)
              .map((l) => `${l.who === 'you' ? 'David' : l.who === 'tutor' ? 'Tutor' : 'App'}: ${l.text}`)
              .join('\n'),
          }
        : undefined,
    });
    const s = getSettings();
    this.live?.close();
    this.live = new LiveSession(
      getApiKey,
      { systemPrompt, tools: TOOL_DECLARATIONS, silenceMs: s.silenceMs, ignoreNoise: s.ignoreNoise, voiceName: s.voiceName || undefined, resumeHandle: handle },
      {
        onAudio: (b) => this.audio.play(b),
        onInterrupted: () => {
          this.audio.stopPlayback();
          this.closeTutorLine();
        },
        onTurnComplete: () => this.onTurnComplete(),
        onInputText: (t) => this.onInputText(t),
        onOutputText: (t) => this.onOutputText(t),
        onToolCall: (calls) => this.onToolCalls(calls),
        onToolCallArrived: (calls) => {
          // Note now whether David had said real words: by the time the call runs the turn may be over.
          const heard = hasRealWords(`${this.curYou?.text ?? ''} ${this.lastYou}`);
          for (const c of calls) this.heardAtCall.set(c.id, heard);
        },
        onStatus: (st, detail) => {
          if (st === 'reconnecting') this.setState('reconnecting', ''); // no visible break
          else if (st === 'live' && this.state === 'reconnecting') this.setState('live', '');
          else if (st === 'error') void this.pause(detail ?? 'Connection problem.');
        },
        onNeedFreshSession: () => void this.restartFresh(),
        onHandle: () => void this.saveResume(),
      },
    );
    try {
      await this.live.connect();
      return true;
    } catch (e) {
      this.live = null;
      if (!quiet) {
        this.audio.stopMic();
        this.fail(e instanceof LiveError ? e.message : `Could not connect: ${(e as Error).message}`);
      }
      return false;
    }
  }

  /** Resumption failed: start a new connection from the saved lesson state. */
  private async restartFresh(): Promise<void> {
    if (this.restarting || !this.isActive()) return;
    this.restarting = true;
    this.setState('reconnecting', '');
    const ok = await this.openSession(undefined, true, true);
    this.restarting = false;
    if (ok) {
      this.live!.sendText(appMsg.resumed());
      this.setState('live', '');
    } else {
      await this.pause('Connection lost. Your place is saved — tap Resume.');
    }
  }

  private beginRunning(): void {
    this.clock!.start(performance.now());
    this.setState('live', '');
    void this.acquireWakeLock();
    clearInterval(this.timer);
    this.timer = window.setInterval(() => this.onTick(), 250);
    this.onTick();
  }

  // ---------- clock ----------

  private onTick(): void {
    if (!this.clock) return;
    const events = this.clock.tick(performance.now());
    for (const e of events) this.onClockEvent(e);
    this.emit();
    if (performance.now() - this.lastSave > 5000) void this.saveResume();
  }

  private onClockEvent(e: ClockEvent): void {
    const plan = this.plan!;
    if (e.type === 'part') {
      this.lesson!.partsReached.push(e.part.id);
      const msg = e.reason === 'time' ? appMsg.movePart(e.part, plan) : appMsg.jumpPart(e.part, plan);
      this.live?.sendText(msg);
      this.appLine(`${e.part.label}`);
      if (e.part.id === 'wrapup') void this.sendTodayItems();
    } else if (e.type === 'oneMinute') {
      this.live?.sendText(appMsg.oneMinuteLeft());
    } else if (e.type === 'finished') {
      this.lesson!.completed = true;
      this.live?.sendText(appMsg.end());
      this.setState('ending', 'Finishing…');
      // End after the goodbye turn, or after 25 s at most.
      this.endingTimer = window.setTimeout(() => void this.end(), 25_000);
    }
  }

  /** A lesson left paused and never resumed: give it a summary and clear the Resume. */
  private async finishAbandoned(): Promise<void> {
    const r = await db.getResume();
    if (!r) return;
    const old = await db.getLesson(r.lessonId);
    if (old && !old.endedAt) {
      old.endedAt = r.savedAt;
      if (!old.summary) old.summary = factualSummary(old, await db.allItems());
      await db.putLesson(old);
    }
    await db.clearResume();
  }

  private async context() {
    const srcId = this.lesson?.redoOf?.id;
    if (!srcId) return buildContext(new Date());
    // Words from the original lesson and every earlier go at it.
    const ids = new Set<string>();
    for (const l of await db.allLessons()) if (l.id === srcId || l.redoOf?.id === srcId) lessonItemIds(l).forEach((i) => ids.add(i));
    return buildContext(new Date(), ids.size ? ids : undefined);
  }

  // ---------- controls ----------

  /** Jump to any part of the lesson. */
  goToPart(index: number): void {
    if (!this.clock || !this.live) return;
    const ev = this.clock.goTo(index);
    if (ev) this.onClockEvent(ev);
    this.emit();
  }

  get parts(): { label: string; current: boolean }[] {
    return (this.plan?.parts ?? []).map((p, i) => ({ label: p.label, current: i === this.clock?.partIndex }));
  }

  button(action: 'slower' | 'again' | 'english' | 'next' | 'wrap_up'): void {
    if (!this.live || !this.clock) return;
    if (action === 'next' || action === 'wrap_up') {
      const ev = action === 'next' ? this.clock.next() : this.clock.wrapUp();
      if (ev) this.onClockEvent(ev);
      this.emit();
      return;
    }
    if (action === 'slower') {
      this.slower = true;
      this.audio.setPlaybackRate(0.92);
    }
    this.audio.stopPlayback();
    this.live.sendText(appMsg.button(action));
    this.emit();
  }

  async end(discard = false): Promise<void> {
    clearTimeout(this.endingTimer);
    clearInterval(this.timer);
    if (!this.lesson || !this.clock) {
      // Nothing running (e.g. stuck while connecting): reset fully so Start works again.
      this.live?.close();
      this.live = null;
      await this.audio.close();
      this.releaseWakeLock();
      this.setState('idle', '');
      return;
    }
    this.clock.pause(performance.now());
    this.live?.close();
    this.live = null;
    await this.audio.close();
    this.releaseWakeLock();
    this.closeYouLine();
    this.closeTutorLine();
    const lesson = this.lesson;
    lesson.endedAt = new Date().toISOString();
    lesson.transcript = this.lines;
    const items = await db.allItems();
    if (!lesson.summary) lesson.summary = factualSummary(lesson, items);
    const trivial = discard || (!lesson.results.length && !lesson.itemsAdded.length && this.clock.elapsedMs < 3 * 60_000);
    if (trivial) {
      // A false start or a restart: don't let it count as a lesson.
      await db.deleteLesson(lesson.id);
    } else {
      await db.putLesson(lesson);
    }
    await db.clearResume();
    await tidyLessons();
    if (!trivial) {
      const saved = await db.getLesson(lesson.id); // number may have been tidied
      void notifyLessonDone(saved ?? lesson, items);
    }
    this.lesson = null;
    this.clock = null;
    this.slower = false;
    this.audio.setPlaybackRate(1);
    this.setState('ended', discard ? '' : trivial ? 'Lesson cancelled (too short to count).' : 'Lesson saved.');
  }

  async pause(message: string): Promise<void> {
    if (!this.clock || !this.lesson) return;
    clearInterval(this.timer);
    this.clock.pause(performance.now());
    await this.saveResume();
    this.live?.close();
    this.audio.stopPlayback();
    this.audio.stopMic();
    this.releaseWakeLock();
    this.setState('paused', message);
  }

  private onVisibility(): void {
    if (document.visibilityState === 'hidden') {
      if (this.isActive() || this.state === 'ending') void this.pause('Paused. Tap Resume to continue.');
    } else if (this.state === 'live') {
      void this.acquireWakeLock();
    }
  }

  // ---------- model events ----------

  private async onToolCalls(calls: FunctionCall[]) {
    const out: { id: string; name: string; response: Record<string, unknown> }[] = [];
    for (const c of calls) {
      let response: Record<string, unknown> = { result: 'ok' };
      try {
        response = await this.runTool(c);
      } catch (e) {
        response = { error: (e as Error).message };
      }
      out.push({ id: c.id, name: c.name, response });
    }
    return out;
  }

  private async runTool(c: FunctionCall): Promise<Record<string, unknown>> {
    const a = c.args as Record<string, any>;
    const m = this.memory!;
    switch (c.name) {
      case 'record_result': {
        // The app checks that David actually said something: a noise is not an answer.
        const heard = this.heardAtCall.get(c.id) ?? true;
        this.heardAtCall.delete(c.id);
        if (this.heardTranscripts && !heard) {
          return {
            result: 'not saved',
            reason: 'The app heard no words from David since your last turn, only noise. Do not mark this as right or wrong. Ask him once, briefly, to say it again.',
          };
        }
        const r = await m.recordResult({ item: String(a.item ?? ''), correct: !!a.correct, said: a.said, english: a.english });
        this.showPhrase(r.item.article ? `${r.item.article} ${r.item.german}` : r.item.german, r.item.english);
        window.dispatchEvent(new Event(ITEMS_CHANGED));
        return { result: 'saved', created_new_item: r.created };
      }
      case 'add_item': {
        const r = await m.addItem({ german: String(a.german ?? ''), english: String(a.english ?? ''), article: a.article, plural: a.plural, topic: a.topic });
        this.showPhrase(r.item.article ? `${r.item.article} ${r.item.german}` : r.item.german, r.item.english);
        window.dispatchEvent(new Event(ITEMS_CHANGED));
        return { result: r.existed ? 'already known; not added again' : 'saved' };
      }
      case 'show_phrase':
        this.showPhrase(String(a.german ?? ''), a.english);
        return { result: 'shown' };
      case 'lesson_control': {
        const action = String(a.action);
        if (action === 'next' || action === 'wrap_up') {
          const ev = action === 'next' ? this.clock!.next() : this.clock!.wrapUp();
          if (!ev || ev.type !== 'part') return { result: 'Already in the last part; continue.' };
          this.lesson!.partsReached.push(ev.part.id);
          this.appLine(ev.part.label);
          this.emit();
          if (ev.part.id === 'wrapup') void this.sendTodayItems();
          return { result: `Moved to ${ev.part.label}. ${partDescription(ev.part, this.plan!)}` };
        }
        if (action === 'slower') {
          this.slower = true;
          this.audio.setPlaybackRate(0.92);
          this.emit();
        }
        return { result: 'ok' };
      }
      case 'report_roleplay': {
        const r = await m.reportRoleplay(!!a.unaided);
        if (a.notes) this.lesson!.mainMistake ??= String(a.notes);
        return r.advancedTo ? { result: `saved; the next lesson moves on to topic ${r.advancedTo}` } : { result: 'saved' };
      }
      case 'save_summary':
        await m.saveSummary(a);
        return { result: 'saved' };
      case 'save_assessment':
        await m.saveAssessment({ solid: String(a.solid ?? ''), weak: String(a.weak ?? ''), repeat: String(a.repeat ?? '') });
        return { result: 'saved' };
      default:
        return { error: `unknown tool ${c.name}` };
    }
  }

  /** The app, not the model's memory, says what was taught today (context may have been compressed). */
  private async sendTodayItems(): Promise<void> {
    if (!this.lesson) return;
    const items = await db.allItems();
    const ids = new Set([...this.lesson.itemsAdded, ...this.lesson.results.map((r) => r.itemId)]);
    const today = items.filter((i) => ids.has(i.id)).map((i) => `${i.article ? `${i.article} ` : ''}${i.german} = ${i.english}`);
    const missed = [...new Set(this.lesson.results.filter((r) => !r.correct).map((r) => r.german))];
    this.live?.sendText(
      `[APP] For the wrap-up, the items practised today are: ${today.join('; ') || 'none recorded'}.${missed.length ? ` Missed today: ${missed.join('; ')}.` : ''}`,
    );
  }

  private showPhrase(german: string, english?: string): void {
    if (!german) return;
    this.phraseShownThisTurn = true;
    this.ui.phrase(german, english);
  }

  private onInputText(t: string): void {
    this.closeTutorLine();
    if (!this.curYou) {
      this.curYou = { who: 'you', text: '', at: new Date().toISOString() };
      this.lines.push(this.curYou);
    }
    this.curYou.text += t;
    if (t.trim()) this.heardTranscripts = true;
    this.ui.transcript(this.lines);
    // App-level safety net: on any sign of confusion, tell the model to drop back to English.
    if (!this.confusionSent && isConfused(this.curYou.text)) {
      this.confusionSent = true;
      this.live?.sendText(appMsg.confused());
    } else if (!this.confusionSent && isRepeatRequest(this.curYou.text)) {
      this.confusionSent = true;
      this.live?.sendText(appMsg.goOver());
    }
  }

  private onOutputText(t: string): void {
    this.closeYouLine();
    if (!this.curTutor) {
      this.curTutor = { who: 'tutor', text: '', at: new Date().toISOString() };
      this.lines.push(this.curTutor);
    }
    this.curTutor.text += t;
    this.ui.transcript(this.lines);
  }

  private onTurnComplete(): void {
    const tutorText = this.curTutor?.text ?? '';
    this.closeTutorLine();
    this.lastYou = ''; // the tutor has answered; the next result needs new words from David
    void this.checkUnknownWords(tutorText);
    if (!this.phraseShownThisTurn && tutorText) {
      const p = pickGermanPhrase(tutorText);
      if (p) this.ui.phrase(p);
    }
    this.phraseShownThisTurn = false;
    if (this.state === 'ending') {
      clearTimeout(this.endingTimer);
      // let the goodbye finish playing
      this.endingTimer = window.setTimeout(() => void this.end(), 3500);
    }
  }

  private closeYouLine(): void {
    this.confusionSent = false;
    if (this.curYou) {
      this.curYou.text = this.curYou.text.trim();
      this.lastYou = `${this.lastYou} ${this.curYou.text}`.trim();
    }
    this.curYou = null;
  }
  /** Outside new material, warn the tutor when it uses German David hasn't been taught. */
  private async checkUnknownWords(tutorText: string): Promise<void> {
    if (!tutorText || !this.clock || !this.plan || !this.live) return;
    const part = this.clock.currentPart;
    if (!part || part.id === 'new') return;
    if (performance.now() - this.lastUnknownWarn < 120_000) return;
    const known = (await db.allItems()).map((i) => `${i.article ?? ''} ${i.german}`);
    const words = untaughtGerman(tutorText, known);
    if (words.length >= 2) {
      this.lastUnknownWarn = performance.now();
      this.live?.sendText(appMsg.unknownWords(words.slice(0, 5)));
    }
  }
  private closeTutorLine(): void {
    if (this.curTutor) this.curTutor.text = this.curTutor.text.trim();
    this.curTutor = null;
  }
  private appLine(text: string): void {
    this.closeYouLine();
    this.closeTutorLine();
    this.lines.push({ who: 'app', text, at: new Date().toISOString() });
    this.ui.transcript(this.lines);
  }

  // ---------- persistence ----------

  private async saveResume(): Promise<void> {
    if (!this.lesson || !this.clock || this.state === 'ended') return;
    this.lastSave = performance.now();
    const handle = this.live?.resumptionHandle;
    const r: ResumeState = {
      id: 'resume',
      lessonId: this.lesson.id,
      elapsedMs: this.clock.elapsedMs,
      partIndex: this.clock.partIndex,
      partStartedAtMs: this.clock.partStartedAtMs,
      handle,
      handleAt: handle ? new Date().toISOString() : undefined,
      savedAt: new Date().toISOString(),
    };
    this.lesson.transcript = this.lines;
    try {
      await db.putResume(r);
      await db.putLesson(this.lesson);
    } catch {
      /* storage full or closed; try again next tick */
    }
  }

  // ---------- misc ----------

  private async acquireWakeLock(): Promise<void> {
    try {
      if ('wakeLock' in navigator && !this.wakeLock) {
        this.wakeLock = await navigator.wakeLock.request('screen');
        this.wakeLock.addEventListener('release', () => (this.wakeLock = null));
      }
    } catch {
      /* not allowed right now */
    }
  }
  private releaseWakeLock(): void {
    void this.wakeLock?.release();
    this.wakeLock = null;
  }

  private fail(msg: string): void {
    this.setState('error', msg);
  }

  private setState(s: LessonState, message: string): void {
    this.state = s;
    this.message = message;
    this.emit();
  }

  private emit(): void {
    const rem = this.clock?.remaining() ?? { part: 0, lesson: 0 };
    this.ui.update({
      state: this.state,
      partLabel: this.clock?.currentPart?.label ?? (this.clock?.finished ? 'Goodbye' : ''),
      partRemainingMs: rem.part,
      lessonRemainingMs: rem.lesson,
      message: this.message,
      short: this.plan?.short ?? false,
      slower: this.slower,
    });
  }
}

function micError(e: unknown): string {
  const n = (e as DOMException)?.name;
  if (n === 'NotAllowedError') return 'Microphone permission was refused. Allow the microphone for this site in your browser settings, then try again.';
  if (n === 'NotFoundError') return 'No microphone found.';
  return `Microphone problem: ${(e as Error)?.message ?? e}`;
}

const silenceCache = new Map<number, string>();
/** Base64 PCM of the same length as the given chunk, all zeros (silence). */
function silenceLike(b64: string): string {
  let z = silenceCache.get(b64.length);
  if (!z) {
    const bytes = Math.floor((b64.length * 3) / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);
    z = btoa('\0'.repeat(bytes));
    silenceCache.set(b64.length, z);
  }
  return z;
}
