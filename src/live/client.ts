/**
 * Gemini Live API client (raw WebSocket, no SDK).
 *
 * Key handling: the long-lived API key is sent ONLY in an HTTPS request header to Google to mint a
 * short-lived, single-use ephemeral token. The WebSocket URL carries that token, never the key.
 *
 * Long lessons: sessionResumption + contextWindowCompression. On goAway (connection ending soon)
 * we open a new connection with the latest resumption handle and switch over without a gap.
 */
import {
  COMPRESSION_TARGET_TOKENS,
  COMPRESSION_TRIGGER_TOKENS,
  LIVE_WS_URL,
  MAX_RECONNECT_ATTEMPTS,
  MODEL,
  TOKEN_URL,
} from '../config';

export interface FunctionCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface LiveCallbacks {
  onAudio(base64Pcm24k: string): void;
  onInterrupted(): void;
  onTurnComplete(): void;
  onInputText(chunk: string): void;
  onOutputText(chunk: string): void;
  onToolCall(calls: FunctionCall[]): Promise<{ id: string; name: string; response: Record<string, unknown> }[]>;
  onStatus(s: LiveStatus, detail?: string): void;
  /** Resumption failed repeatedly: the caller must start a fresh session from saved lesson state. */
  onNeedFreshSession(): void;
  onHandle?(handle: string): void;
}

export type LiveStatus = 'connecting' | 'live' | 'reconnecting' | 'closed' | 'error';

export interface SessionOptions {
  systemPrompt: string;
  tools: unknown[];
  silenceMs: number;
  voiceName?: string;
  resumeHandle?: string;
  /** 'hold': the app says when David speaks (Talk button); no automatic voice detection. */
  talkMode?: 'handsfree' | 'hold';
  /** Ignore short noises: only clear speech starts David's turn. */
  ignoreNoise?: boolean;
}

export class LiveError extends Error {
  constructor(
    message: string,
    public kind: 'key' | 'network' | 'model' | 'other',
  ) {
    super(message);
  }
}

/** Mint a single-use ephemeral token. The key travels only in a header, only to Google. */
export async function mintToken(apiKey: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  const now = Date.now();
  let res: Response;
  try {
    res = await fetchImpl(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        uses: 1,
        expireTime: new Date(now + 40 * 60_000).toISOString(),
        newSessionExpireTime: new Date(now + 2 * 60_000).toISOString(),
      }),
      referrerPolicy: 'no-referrer',
      credentials: 'omit',
    });
  } catch {
    throw new LiveError('Could not reach Google. Check your internet connection.', 'network');
  }
  if (!res.ok) {
    let msg = '';
    try {
      msg = (await res.json())?.error?.message ?? '';
    } catch {
      /* ignore */
    }
    // Never echo anything that could contain the key.
    msg = msg.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[key]');
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      throw new LiveError(`Google rejected the API key (${res.status}). ${msg}`.trim(), 'key');
    }
    throw new LiveError(`Google returned an error (${res.status}). ${msg}`.trim(), 'other');
  }
  const body = await res.json();
  if (typeof body?.name !== 'string') throw new LiveError('Google did not return a session token.', 'other');
  return body.name as string;
}

export function buildSetup(o: SessionOptions): Record<string, unknown> {
  const generationConfig: Record<string, unknown> = { responseModalities: ['AUDIO'] };
  // No languageCode anywhere: the native-audio model hears and speaks English and German freely.
  if (o.voiceName) generationConfig.speechConfig = { voiceConfig: { prebuiltVoiceConfig: { voiceName: o.voiceName } } };
  return {
    setup: {
      model: `models/${MODEL}`,
      generationConfig,
      systemInstruction: { parts: [{ text: o.systemPrompt }] },
      tools: [{ functionDeclarations: o.tools }],
      realtimeInputConfig: {
        automaticActivityDetection:
          o.talkMode === 'hold'
            ? { disabled: true }
            : {
                silenceDurationMs: o.silenceMs,
                prefixPaddingMs: o.ignoreNoise === false ? 200 : 300,
                startOfSpeechSensitivity: o.ignoreNoise === false ? 'START_SENSITIVITY_HIGH' : 'START_SENSITIVITY_LOW',
                endOfSpeechSensitivity: 'END_SENSITIVITY_LOW',
              },
        activityHandling: 'START_OF_ACTIVITY_INTERRUPTS',
      },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      sessionResumption: o.resumeHandle ? { handle: o.resumeHandle } : {},
      contextWindowCompression: {
        triggerTokens: String(COMPRESSION_TRIGGER_TOKENS),
        slidingWindow: { targetTokens: String(COMPRESSION_TARGET_TOKENS) },
      },
    },
  };
}

type WSFactory = (url: string) => WebSocket;

export class LiveSession {
  private ws: WebSocket | null = null;
  private handle: string | undefined;
  private closedByUs = false;
  private switching = false;
  private reconnectAttempts = 0;
  private readyResolvers: (() => void)[] = [];
  private toolQueue: Promise<unknown> = Promise.resolve();
  ready = false;

  constructor(
    private getKey: () => string,
    private opts: SessionOptions,
    private cb: LiveCallbacks,
    private wsFactory: WSFactory = (u) => new WebSocket(u),
    private fetchImpl: typeof fetch = (...a) => fetch(...a),
  ) {
    this.handle = opts.resumeHandle;
  }

  get resumptionHandle(): string | undefined {
    return this.handle;
  }

  async connect(): Promise<void> {
    this.closedByUs = false;
    this.cb.onStatus('connecting');
    this.ws = await this.open(this.handle);
    this.cb.onStatus('live');
  }

  /** Opens a socket, sends setup, resolves on setupComplete. */
  private async open(handle: string | undefined): Promise<WebSocket> {
    const token = await mintToken(this.getKey(), this.fetchImpl);
    const url = `${LIVE_WS_URL}?access_token=${encodeURIComponent(token)}`;
    return new Promise<WebSocket>((resolve, reject) => {
      const ws = this.wsFactory(url);
      ws.binaryType = 'arraybuffer';
      let setupDone = false;
      const timeout = setTimeout(() => {
        if (setupDone) return;
        try {
          ws.close();
        } catch {
          /* ignore */
        }
        reject(new LiveError('Google did not answer in time. Check your connection and tap Start again.', 'network'));
      }, 15_000);
      ws.onopen = () => ws.send(JSON.stringify(buildSetup({ ...this.opts, resumeHandle: handle })));
      ws.onmessage = (ev) => {
        const msg = parseMessage(ev.data);
        if (!msg) return;
        if (msg.setupComplete && !setupDone) {
          setupDone = true;
          clearTimeout(timeout);
          if (!this.switching) this.ws = ws;
          this.ready = true;
          this.reconnectAttempts = 0;
          resolve(ws);
          this.readyResolvers.splice(0).forEach((r) => r());
          return;
        }
        this.handleMessage(ws, msg);
      };
      ws.onerror = () => {
        /* onclose follows */
      };
      ws.onclose = (ev) => {
        if (!setupDone) {
          clearTimeout(timeout);
          reject(closeError(ev));
          return;
        }
        if (ws === this.ws) this.onSocketClosed(ev);
      };
    });
  }

  private handleMessage(ws: WebSocket, msg: any): void {
    if (msg.sessionResumptionUpdate) {
      const u = msg.sessionResumptionUpdate;
      if (u.resumable && u.newHandle) {
        this.handle = u.newHandle;
        this.cb.onHandle?.(u.newHandle);
      }
    }
    if (ws !== this.ws) return;
    if (msg.goAway) void this.switchConnection();
    const sc = msg.serverContent;
    if (sc) {
      if (sc.interrupted) this.cb.onInterrupted();
      if (sc.inputTranscription?.text) this.cb.onInputText(sc.inputTranscription.text);
      if (sc.outputTranscription?.text) this.cb.onOutputText(sc.outputTranscription.text);
      for (const part of sc.modelTurn?.parts ?? []) {
        if (part.inlineData?.data && String(part.inlineData.mimeType ?? '').startsWith('audio/')) this.cb.onAudio(part.inlineData.data);
      }
      if (sc.turnComplete) this.cb.onTurnComplete();
    }
    if (msg.toolCall?.functionCalls?.length) {
      const calls: FunctionCall[] = msg.toolCall.functionCalls.map((c: any) => ({ id: c.id, name: c.name, args: c.args ?? {} }));
      // Strictly one after another: a record_result must see the add_item that preceded it.
      this.toolQueue = this.toolQueue
        .then(() => this.cb.onToolCall(calls))
        .then((functionResponses) => this.send({ toolResponse: { functionResponses } }))
        .catch(() => {});
    }
  }

  /** Seamless handover: open the new socket with the latest handle, then close the old one. */
  private async switchConnection(): Promise<void> {
    if (this.switching || this.closedByUs) return;
    if (!this.handle) {
      // Nothing to resume from: let the lesson start a fresh session from its saved state.
      this.cb.onNeedFreshSession();
      return;
    }
    this.switching = true;
    const old = this.ws;
    try {
      const next = await this.open(this.handle);
      this.ws = next;
      try {
        old?.close(1000, 'handover');
      } catch {
        /* ignore */
      }
    } catch {
      // Leave the old socket; if it dies, onSocketClosed retries.
    } finally {
      this.switching = false;
    }
  }

  private async onSocketClosed(ev: CloseEvent): Promise<void> {
    this.ready = false;
    if (this.closedByUs) {
      this.cb.onStatus('closed');
      return;
    }
    if (this.switching) return;
    // Unexpected close: try to resume with the handle, with backoff.
    while (this.reconnectAttempts < MAX_RECONNECT_ATTEMPTS && !this.closedByUs) {
      this.reconnectAttempts++;
      this.cb.onStatus('reconnecting', closeError(ev).message);
      await sleep(Math.min(15_000, 500 * 2 ** (this.reconnectAttempts - 1)));
      await waitOnline(20_000);
      if (this.closedByUs) return;
      try {
        if (!this.handle) break;
        this.ws = await this.open(this.handle);
        this.cb.onStatus('live');
        return;
      } catch (e) {
        if (e instanceof LiveError && e.kind === 'key') {
          this.cb.onStatus('error', e.message);
          return;
        }
      }
    }
    if (!this.closedByUs) this.cb.onNeedFreshSession();
  }

  sendAudio(base64Pcm16k: string): void {
    if (!this.ready) return;
    this.send({ realtimeInput: { audio: { data: base64Pcm16k, mimeType: 'audio/pcm;rate=16000' } } });
  }

  /** Talk button (hold mode): David starts / stops speaking. */
  activityStart(): void {
    if (this.ready) this.send({ realtimeInput: { activityStart: {} } });
  }
  activityEnd(): void {
    if (this.ready) this.send({ realtimeInput: { activityEnd: {} } });
  }

  /** App instructions to the model mid-session. */
  sendText(text: string): void {
    this.send({ realtimeInput: { text } });
  }

  whenReady(): Promise<void> {
    return this.ready ? Promise.resolve() : new Promise((r) => this.readyResolvers.push(r));
  }

  private send(obj: unknown): void {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj));
  }

  close(): void {
    this.closedByUs = true;
    this.ready = false;
    try {
      this.ws?.close(1000, 'bye');
    } catch {
      /* ignore */
    }
    this.ws = null;
    this.cb.onStatus('closed');
  }
}

export function parseMessage(data: unknown): any | null {
  try {
    if (typeof data === 'string') return JSON.parse(data);
    if (data instanceof ArrayBuffer) return JSON.parse(new TextDecoder().decode(data));
  } catch {
    /* ignore */
  }
  return null;
}

function closeError(ev: CloseEvent): LiveError {
  const reason = ev.reason || '';
  if (/api key|permission|unauthori[sz]ed|token/i.test(reason)) return new LiveError(`Connection refused: ${reason}`, 'key');
  if (/model|not found|not supported/i.test(reason)) return new LiveError(`Model problem: ${reason}`, 'model');
  return new LiveError(`Connection closed (${ev.code}${reason ? `: ${reason}` : ''})`, 'network');
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** If the phone is offline (tunnel, lift), wait until it is back, up to maxMs. */
function waitOnline(maxMs: number): Promise<void> {
  if (typeof navigator === 'undefined' || navigator.onLine !== false || typeof window === 'undefined') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      window.removeEventListener('online', done);
      clearTimeout(t);
      resolve();
    };
    const t = setTimeout(done, maxMs);
    window.addEventListener('online', done);
  });
}
