import { describe, expect, it, vi } from 'vitest';
import { buildSetup, LiveSession, mintToken } from '../src/live/client';
import { MODEL } from '../src/config';

const KEY = 'AIzaSyFAKEKEYFORTESTS_000000000000000';

class FakeWS {
  static all: FakeWS[] = [];
  binaryType = '';
  readyState = 0;
  sent: any[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number; reason: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeWS.all.push(this);
    setTimeout(() => {
      this.readyState = 1;
      this.onopen?.();
    }, 0);
  }
  send(s: string) {
    this.sent.push(JSON.parse(s));
    if (this.sent.length === 1) setTimeout(() => this.recv({ setupComplete: {} }), 0);
  }
  recv(m: unknown) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
  close(code = 1000, reason = '') {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }
}

const okFetch = vi.fn(async (_url: string, init: any) => {
  expect(init.headers['x-goog-api-key']).toBe(KEY);
  return new Response(JSON.stringify({ name: `auth_tokens/tok${okFetch.mock.calls.length}` }), { status: 200 });
});

function callbacks() {
  return {
    onAudio: vi.fn(),
    onInterrupted: vi.fn(),
    onTurnComplete: vi.fn(),
    onInputText: vi.fn(),
    onOutputText: vi.fn(),
    onToolCall: vi.fn(async (calls: any[]) => calls.map((c) => ({ id: c.id, name: c.name, response: { result: 'ok' } }))),
    onStatus: vi.fn(),
    onNeedFreshSession: vi.fn(),
    onHandle: vi.fn(),
  };
}
const opts = { systemPrompt: 'sys', tools: [{ name: 'x' }], silenceMs: 800 };
const tick = () => new Promise((r) => setTimeout(r, 5));

describe('Live API setup', () => {
  it('uses the configured model, no language code, VAD silence from settings, resumption and compression', () => {
    const s = buildSetup(opts).setup as any;
    expect(s.model).toBe(`models/${MODEL}`);
    expect(JSON.stringify(s)).not.toMatch(/languageCode/i);
    expect(s.generationConfig.responseModalities).toEqual(['AUDIO']);
    expect(s.realtimeInputConfig.automaticActivityDetection.silenceDurationMs).toBe(800);
    expect(s.realtimeInputConfig.activityHandling).toBe('START_OF_ACTIVITY_INTERRUPTS');
    expect(s.sessionResumption).toEqual({});
    expect(s.contextWindowCompression.slidingWindow).toBeDefined();
    expect(s.inputAudioTranscription).toEqual({});
    expect(buildSetup({ ...opts, resumeHandle: 'h1' }).setup).toMatchObject({ sessionResumption: { handle: 'h1' } });
  });

  it('ignores background noise by default, and hold-to-talk turns automatic detection off', () => {
    const vad = (o: object) => (buildSetup({ ...opts, ...o }).setup as any).realtimeInputConfig.automaticActivityDetection;
    expect(vad({}).startOfSpeechSensitivity).toBe('START_SENSITIVITY_LOW');
    expect(vad({ ignoreNoise: false }).startOfSpeechSensitivity).toBe('START_SENSITIVITY_HIGH');
    expect(vad({ talkMode: 'hold' })).toEqual({ disabled: true });
  });

  it('the key goes only in a header to Google; the WebSocket URL carries a short-lived token', async () => {
    FakeWS.all = [];
    const s = new LiveSession(() => KEY, opts, callbacks(), (u) => new FakeWS(u) as any, okFetch as any);
    await s.connect();
    expect(okFetch.mock.calls[0][0]).toMatch(/^https:\/\/generativelanguage\.googleapis\.com\//);
    expect(okFetch.mock.calls[0][0]).not.toContain(KEY);
    expect(FakeWS.all[0].url).toMatch(/^wss:\/\/generativelanguage\.googleapis\.com\/.*access_token=auth_tokens/);
    expect(FakeWS.all[0].url).not.toContain(KEY);
    expect(JSON.stringify(FakeWS.all[0].sent)).not.toContain(KEY);
  });

  it('rejects a bad key with a clear message that does not echo the key', async () => {
    const bad = vi.fn(async () => new Response(JSON.stringify({ error: { message: `API key not valid: ${KEY}` } }), { status: 400 }));
    await expect(mintToken(KEY, bad as any)).rejects.toMatchObject({ kind: 'key' });
    await expect(mintToken(KEY, bad as any)).rejects.not.toThrow(KEY);
  });
});

describe('Live session events', () => {
  it('routes audio, transcripts, interruption and tool calls', async () => {
    FakeWS.all = [];
    const cb = callbacks();
    const s = new LiveSession(() => KEY, opts, cb, (u) => new FakeWS(u) as any, okFetch as any);
    await s.connect();
    const ws = FakeWS.all[0];
    ws.recv({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: 'AAAA' } }] }, outputTranscription: { text: 'Guten Tag' } } });
    ws.recv({ serverContent: { inputTranscription: { text: 'How do I say' } } });
    ws.recv({ serverContent: { interrupted: true } });
    ws.recv({ serverContent: { turnComplete: true } });
    ws.recv({ toolCall: { functionCalls: [{ id: 'c1', name: 'add_item', args: { german: 'Hallo' } }] } });
    await tick();
    expect(cb.onAudio).toHaveBeenCalledWith('AAAA');
    expect(cb.onOutputText).toHaveBeenCalledWith('Guten Tag');
    expect(cb.onInputText).toHaveBeenCalledWith('How do I say');
    expect(cb.onInterrupted).toHaveBeenCalled();
    expect(cb.onTurnComplete).toHaveBeenCalled();
    expect(ws.sent.at(-1)).toEqual({ toolResponse: { functionResponses: [{ id: 'c1', name: 'add_item', response: { result: 'ok' } }] } });
    s.sendAudio('QUJD');
    expect(ws.sent.at(-1)).toEqual({ realtimeInput: { audio: { data: 'QUJD', mimeType: 'audio/pcm;rate=16000' } } });
  });

  it('on goAway, switches to a new connection with the latest resumption handle (no break)', async () => {
    FakeWS.all = [];
    const cb = callbacks();
    const s = new LiveSession(() => KEY, opts, cb, (u) => new FakeWS(u) as any, okFetch as any);
    await s.connect();
    const first = FakeWS.all[0];
    first.recv({ sessionResumptionUpdate: { newHandle: 'H-9', resumable: true } });
    first.recv({ goAway: { timeLeft: '10s' } });
    await tick();
    await tick();
    const second = FakeWS.all[1];
    expect(second.sent[0].setup.sessionResumption).toEqual({ handle: 'H-9' });
    expect(first.readyState).toBe(3);
    s.sendAudio('AAAA');
    expect(second.sent.at(-1).realtimeInput).toBeDefined();
    expect(cb.onNeedFreshSession).not.toHaveBeenCalled();
    expect(cb.onStatus).not.toHaveBeenCalledWith('closed');
  });

  it('on an unexpected drop, resumes with the handle; if that keeps failing, asks for a fresh session', async () => {
    FakeWS.all = [];
    const cb = callbacks();
    const s = new LiveSession(() => KEY, opts, cb, (u) => new FakeWS(u) as any, okFetch as any);
    await s.connect();
    FakeWS.all[0].recv({ sessionResumptionUpdate: { newHandle: 'H-1', resumable: true } });
    FakeWS.all[0].close(1011, 'internal');
    await new Promise((r) => setTimeout(r, 700));
    expect(FakeWS.all[1].sent[0].setup.sessionResumption).toEqual({ handle: 'H-1' });
    expect(cb.onStatus).toHaveBeenLastCalledWith('live');

    // Now make every new socket fail before setupComplete.
    const failing = (u: string) => {
      const w = new FakeWS(u);
      w.send = () => setTimeout(() => w.close(1008, 'session not found'), 0);
      return w as any;
    };
    const cb2 = callbacks();
    let first = true;
    const s2 = new LiveSession(() => KEY, opts, cb2, (u) => (first ? ((first = false), new FakeWS(u) as any) : failing(u)), okFetch as any);
    await s2.connect();
    FakeWS.all.at(-1)!.recv({ sessionResumptionUpdate: { newHandle: 'H-2', resumable: true } });
    FakeWS.all.at(-1)!.close(1011, 'boom');
    await new Promise((r) => setTimeout(r, 17_000));
    expect(cb2.onNeedFreshSession).toHaveBeenCalledTimes(1);
  }, 25_000);
});

describe('tool call ordering', () => {
  it('handles tool calls one at a time, in order', async () => {
    FakeWS.all = [];
    const cb = callbacks();
    const order: string[] = [];
    cb.onToolCall = vi.fn(async (calls: any[]) => {
      order.push(`start ${calls[0].id}`);
      await new Promise((r) => setTimeout(r, calls[0].id === 'a' ? 30 : 1));
      order.push(`end ${calls[0].id}`);
      return calls.map((c) => ({ id: c.id, name: c.name, response: { result: 'ok' } }));
    });
    const s = new LiveSession(() => KEY, opts, cb, (u) => new FakeWS(u) as any, okFetch as any);
    await s.connect();
    FakeWS.all[0].recv({ toolCall: { functionCalls: [{ id: 'a', name: 'add_item', args: {} }] } });
    FakeWS.all[0].recv({ toolCall: { functionCalls: [{ id: 'b', name: 'record_result', args: {} }] } });
    await new Promise((r) => setTimeout(r, 80));
    expect(order).toEqual(['start a', 'end a', 'start b', 'end b']);
  });
});
