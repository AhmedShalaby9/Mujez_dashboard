import { signal } from '@angular/core';

export interface VoiceRecording {
  blob: Blob;
  durationMs: number;
  fileName: string;
}

/** Records one voice comment with the browser's MediaRecorder. */
export class VoiceRecorder {
  readonly recording = signal(false);
  /** Seconds recorded so far, for the live timer. */
  readonly seconds = signal(0);
  private recorder?: MediaRecorder;
  private stream?: MediaStream;
  private chunks: Blob[] = [];
  private startedAt = 0;
  private timer?: ReturnType<typeof setInterval>;
  private done?: (r: VoiceRecording | null) => void;

  static supported() {
    return !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
  }

  /** Asks for the microphone and starts recording. */
  async start() {
    if (this.recording()) return;
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    // MP4/AAC first: it plays everywhere, including iPhones (WebM does not).
    const type = [
      'audio/mp4;codecs=mp4a.40.2',
      'audio/mp4',
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/ogg',
    ].find((t) => MediaRecorder.isTypeSupported(t));
    this.chunks = [];
    this.recorder = new MediaRecorder(this.stream, type ? { mimeType: type } : undefined);
    this.recorder.ondataavailable = (e) => {
      if (e.data.size) this.chunks.push(e.data);
    };
    this.recorder.onstop = () => {
      const mime = (this.recorder?.mimeType || 'audio/webm').split(';')[0];
      const blob = new Blob(this.chunks, { type: mime });
      const durationMs = Date.now() - this.startedAt;
      this.release();
      this.done?.(
        blob.size
          ? {
              blob,
              durationMs,
              fileName: 'voice-note.' + (mime.includes('mp4') ? 'm4a' : mime.split('/')[1]),
            }
          : null,
      );
      this.done = undefined;
    };
    this.startedAt = Date.now();
    this.seconds.set(0);
    this.timer = setInterval(
      () => this.seconds.set(Math.floor((Date.now() - this.startedAt) / 1000)),
      500,
    );
    this.recorder.start();
    this.recording.set(true);
  }

  /** Stops and returns the recording (null if nothing was captured). */
  stop(): Promise<VoiceRecording | null> {
    if (!this.recorder || !this.recording()) return Promise.resolve(null);
    return new Promise((resolve) => {
      this.done = resolve;
      this.recorder!.stop();
    });
  }

  /** Stops and throws the recording away. */
  cancel() {
    this.done = undefined;
    if (this.recorder && this.recording()) {
      this.recorder.onstop = () => this.release();
      this.recorder.stop();
    } else this.release();
  }

  private release() {
    clearInterval(this.timer);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = undefined;
    this.recorder = undefined;
    this.recording.set(false);
  }
}

export function clock(seconds: number) {
  const s = Math.max(0, Math.round(seconds));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
