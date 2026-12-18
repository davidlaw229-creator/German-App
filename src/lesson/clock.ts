/** App-owned lesson clock. Pure state machine; time is injected so it can be tested. */
import { position, wrapUpIndex, type LessonPlan, type Part } from './plan';

export type ClockEvent =
  | { type: 'part'; part: Part; index: number; reason: 'time' | 'next' | 'wrapup' }
  | { type: 'oneMinute' }
  | { type: 'finished' };

export class LessonClock {
  elapsedMs: number;
  partIndex: number;
  partStartedAtMs: number;
  private running = false;
  private lastTick = 0;
  private warned = false;
  private done = false;

  constructor(
    public plan: LessonPlan,
    init?: { elapsedMs: number; partIndex: number; partStartedAtMs: number },
  ) {
    this.elapsedMs = init?.elapsedMs ?? 0;
    this.partIndex = init?.partIndex ?? 0;
    this.partStartedAtMs = init?.partStartedAtMs ?? 0;
  }

  start(nowMs: number): void {
    this.running = true;
    this.lastTick = nowMs;
  }

  pause(nowMs: number): void {
    if (this.running) this.elapsedMs += nowMs - this.lastTick;
    this.running = false;
  }

  get isRunning(): boolean {
    return this.running;
  }

  /** Advance time and return what happened. */
  tick(nowMs: number): ClockEvent[] {
    if (this.running) {
      this.elapsedMs += nowMs - this.lastTick;
      this.lastTick = nowMs;
    }
    const ev: ClockEvent[] = [];
    if (this.done) return ev;
    const pos = position(this.plan, this.partIndex, this.partStartedAtMs, this.elapsedMs);
    if (pos.finished) {
      this.partIndex = this.plan.parts.length;
      this.done = true;
      ev.push({ type: 'finished' });
      return ev;
    }
    if (pos.partIndex !== this.partIndex) {
      this.partIndex = pos.partIndex;
      this.partStartedAtMs = this.elapsedMs - pos.partElapsedMs;
      ev.push({ type: 'part', part: this.plan.parts[pos.partIndex], index: pos.partIndex, reason: 'time' });
    }
    // A one-minute wrap-up needs no extra warning: moving into it is the warning.
    if (!this.warned && pos.lessonRemainingMs <= 60_000 && this.plan.parts[this.partIndex].minutes > 1) {
      this.warned = true;
      ev.push({ type: 'oneMinute' });
    }
    return ev;
  }

  /** "Next": jump to the following part now. Returns null if already in the last part. */
  next(): ClockEvent | null {
    if (this.partIndex >= this.plan.parts.length - 1) return null;
    this.partIndex++;
    this.partStartedAtMs = this.elapsedMs;
    return { type: 'part', part: this.plan.parts[this.partIndex], index: this.partIndex, reason: 'next' };
  }

  /** Jump to any part (forward or back); it gets its full time. */
  goTo(index: number): ClockEvent | null {
    if (index < 0 || index >= this.plan.parts.length || index === this.partIndex || this.done) return null;
    this.partIndex = index;
    this.partStartedAtMs = this.elapsedMs;
    this.warned = false;
    return { type: 'part', part: this.plan.parts[index], index, reason: 'next' };
  }

  /** "Wrap up": jump to the wrap-up part now. */
  wrapUp(): ClockEvent | null {
    const w = wrapUpIndex(this.plan);
    if (this.partIndex >= w) return null;
    this.partIndex = w;
    this.partStartedAtMs = this.elapsedMs;
    return { type: 'part', part: this.plan.parts[w], index: w, reason: 'wrapup' };
  }

  get currentPart(): Part | undefined {
    return this.plan.parts[this.partIndex];
  }

  remaining(): { part: number; lesson: number } {
    const pos = position(this.plan, this.partIndex, this.partStartedAtMs, this.elapsedMs);
    return { part: pos.partRemainingMs, lesson: pos.lessonRemainingMs };
  }

  get finished(): boolean {
    return this.done;
  }
}
