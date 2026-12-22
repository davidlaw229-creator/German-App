/**
 * One AudioContext for both mic and playback (one audio session on iOS).
 * Mic: echo cancellation on, chosen device if the browser allows, 16 kHz PCM16 out.
 * Playback: 24 kHz PCM chunks scheduled back to back; stop() silences at once (barge-in).
 */
import { OUTPUT_SAMPLE_RATE } from '../config';
import { base64ToInt16, bytesToBase64, int16ToFloat32 } from './pcm';

export class AudioEngine {
  ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: AudioWorkletNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private out: GainNode | null = null;
  private playing = new Set<AudioBufferSourceNode>();
  private nextTime = 0;
  private rate = 1;
  onChunk: (b64: string) => void = () => {};
  onLevel: (level: number) => void = () => {};
  onStateChange: (s: AudioContextState | 'interrupted') => void = () => {};
  onMicLost: () => void = () => {};
  /** Called when the microphone in use changes (e.g. AirPods put in). */
  onMicChange: () => void = () => {};
  private chosenDevice = '';
  private watchingDevices = false;

  /** Name of the microphone in use, e.g. "AirPods Pro" or "iPhone Microphone". */
  get micName(): string {
    return this.stream?.getAudioTracks()[0]?.label ?? '';
  }

  /** Must be called from a tap (user gesture). */
  async start(deviceId: string): Promise<void> {
    const nav = navigator as Navigator & { audioSession?: { type: string } };
    if (nav.audioSession) {
      try {
        nav.audioSession.type = 'play-and-record';
      } catch {
        /* ignore */
      }
    }
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.ctx.onstatechange = () => this.onStateChange(this.ctx!.state as AudioContextState | 'interrupted');
      await this.ctx.audioWorklet.addModule(new URL('mic-worklet.js', document.baseURI).href);
      this.out = this.ctx.createGain();
      this.out.connect(this.ctx.destination);
    }
    this.stopMic();
    await Promise.race([this.ctx.resume(), new Promise((r) => setTimeout(r, 1500))]);
    if (this.ctx.state !== 'running') {
      // iOS can leave the context "interrupted" after a call: start again with a new one.
      const old = this.ctx;
      this.ctx = null;
      void old.close().catch(() => {});
      return this.start(deviceId);
    }
    await this.openMic(deviceId);
  }

  private async openMic(deviceId: string): Promise<void> {
    this.chosenDevice = deviceId;
    if (!this.watchingDevices && navigator.mediaDevices?.addEventListener) {
      this.watchingDevices = true;
      // AirPods connected or removed while the app is open: move to the phone's current microphone.
      let t: number | undefined;
      navigator.mediaDevices.addEventListener('devicechange', () => {
        clearTimeout(t);
        t = window.setTimeout(() => {
          if (!this.stream || this.chosenDevice) return;
          this.stopMic();
          void this.openMic('')
            .then(() => this.onMicChange())
            .catch(() => this.onMicLost());
        }, 800);
      });
    }
    const audio: MediaTrackConstraints = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
    };
    if (deviceId) audio.deviceId = { exact: deviceId };
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio });
    } catch (e) {
      if (deviceId && (e as DOMException).name === 'OverconstrainedError') {
        delete audio.deviceId; // chosen mic gone (e.g. AirPods put away): use the default
        this.stream = await navigator.mediaDevices.getUserMedia({ audio });
      } else throw e;
    }
    const ctx = this.ctx!;
    this.source = ctx.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(ctx, 'mic-processor');
    this.node.port.onmessage = (ev: MessageEvent<ArrayBuffer>) => {
      const pcm = new Int16Array(ev.data);
      let peak = 0;
      for (let i = 0; i < pcm.length; i += 16) peak = Math.max(peak, Math.abs(pcm[i]));
      this.onLevel(peak / 0x8000);
      this.onChunk(bytesToBase64(ev.data));
    };
    this.source.connect(this.node);
    // AirPods connected/disconnected or mic taken by another app: reopen with the default mic.
    const track = this.stream.getAudioTracks()[0];
    track.onended = () => {
      if (this.stream?.getAudioTracks()[0] !== track) return;
      this.stopMic();
      void this.openMic('').then(() => this.onMicChange()).catch(() => this.onMicLost());
    };
    // Worklet must be pulled by the graph; route through a muted gain so nothing is heard.
    const mute = ctx.createGain();
    mute.gain.value = 0;
    this.node.connect(mute).connect(ctx.destination);
  }

  stopMic(): void {
    this.source?.disconnect();
    this.node?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.node = null;
    this.source = null;
  }

  /** "Slower" also slows playback very slightly as a backup to the model slowing down. */
  setPlaybackRate(r: number): void {
    this.rate = r;
  }

  play(b64: string): void {
    const ctx = this.ctx;
    if (!ctx || !this.out) return;
    const data = int16ToFloat32(base64ToInt16(b64));
    if (!data.length) return;
    const buf = ctx.createBuffer(1, data.length, OUTPUT_SAMPLE_RATE);
    buf.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = this.rate;
    src.connect(this.out);
    const t = Math.max(this.nextTime, ctx.currentTime + 0.04);
    src.start(t);
    this.nextTime = t + buf.duration / this.rate;
    this.playing.add(src);
    src.onended = () => this.playing.delete(src);
  }

  /** Barge-in: silence immediately and drop everything queued. */
  stopPlayback(): void {
    for (const s of this.playing) {
      try {
        s.stop();
      } catch {
        /* ignore */
      }
    }
    this.playing.clear();
    this.nextTime = 0;
  }

  get isPlaying(): boolean {
    return this.playing.size > 0;
  }

  async close(): Promise<void> {
    this.stopPlayback();
    this.stopMic();
  }
}

export async function listMicrophones(): Promise<MediaDeviceInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const all = await navigator.mediaDevices.enumerateDevices();
  return all.filter((d) => d.kind === 'audioinput');
}
