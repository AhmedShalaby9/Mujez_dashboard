import { Component, ElementRef, OnDestroy, inject, input, signal, viewChild } from '@angular/core';
import { AuthService } from '../auth.service';
import { clock } from './voice-recorder';

/** A voice comment's recording: loads it with the signed-in session on the
 * first tap, then plays it in the browser's audio player. */
@Component({
  selector: 'app-voice-note',
  template: `
    <!-- Always in the page, so it can be started inside the click itself:
         browsers like Brave block audio that starts after a download. -->
    <audio
      #player
      class="vn__audio"
      controls
      preload="none"
      [hidden]="!url()"
      (playing)="hint.set(false)"
    ></audio>
    @if (!url()) {
      <button type="button" class="vn" [disabled]="loading()" (click)="load()">
        <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
          <path fill="currentColor" d="M8 5v14l11-7z" />
        </svg>
        <span>{{
          loading() ? (ar() ? 'جار التحميل…' : 'Loading…') : ar() ? 'رسالة صوتية' : 'Voice note'
        }}</span>
        @if (durationMs()) {
          <span class="vn__len">{{ length() }}</span>
        }
      </button>
    }
    @if (hint()) {
      <small class="vn__hint" role="status">{{
        ar() ? 'اضغط ▶ للتشغيل' : 'Press ▶ to play'
      }}</small>
    }
    @if (error()) {
      <small class="vn__err" role="alert">{{ error() }}</small>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 4px;
      margin-top: 4px;
    }
    .vn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      align-self: flex-start;
      padding: 5px 12px;
      border: 1px solid var(--border-card, #e2e2dc);
      border-radius: 999px;
      background: var(--surface, #fff);
      color: inherit;
      font: inherit;
      font-size: 12.5px;
      cursor: pointer;
    }
    .vn:disabled {
      opacity: 0.6;
      cursor: default;
    }
    .vn__len {
      color: var(--ink-muted, #6e6e73);
      font-variant-numeric: tabular-nums;
    }
    .vn__audio {
      width: 100%;
      max-width: 320px;
      height: 36px;
    }
    .vn__err {
      color: #b4442f;
    }
    .vn__hint {
      color: var(--ink-muted, #6e6e73);
    }
  `,
})
export class VoiceNote implements OnDestroy {
  /** API path of the recording, e.g. /api/v1/leads/:id/voice-notes/:voiceId/audio */
  readonly path = input.required<string>();
  readonly durationMs = input<number | null | undefined>(null);
  readonly ar = input(false);
  readonly url = signal<string | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');
  /** The browser refused to start it by itself: the user presses play. */
  readonly hint = signal(false);
  private readonly player = viewChild.required<ElementRef<HTMLAudioElement>>('player');
  private readonly auth = inject(AuthService);
  private silence: string | null = null;
  length() {
    return clock((this.durationMs() ?? 0) / 1000);
  }
  async load() {
    if (this.loading()) return;
    const audio = this.player().nativeElement;
    // Start the player inside the click (a moment of silence), so the
    // browser lets it play the recording once it has downloaded.
    this.silence ??= silentWav();
    audio.src = this.silence;
    audio.play().catch(() => undefined);
    this.loading.set(true);
    this.error.set('');
    this.hint.set(false);
    try {
      const src = URL.createObjectURL(await this.auth.requestBlob(this.path()));
      this.url.set(src);
      audio.src = src;
      try {
        await audio.play();
      } catch {
        this.hint.set(true);
      }
    } catch {
      this.error.set(this.ar() ? 'تعذر تشغيل الرسالة الصوتية.' : 'Could not play the voice note.');
    } finally {
      this.loading.set(false);
    }
  }
  ngOnDestroy() {
    for (const u of [this.url(), this.silence]) if (u) URL.revokeObjectURL(u);
  }
}

/** A 50 ms silent WAV, to start the audio player inside a click. */
function silentWav() {
  const samples = 400;
  const b = new DataView(new ArrayBuffer(44 + samples * 2));
  const text = (at: number, v: string) =>
    [...v].forEach((c, i) => b.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  b.setUint32(4, 36 + samples * 2, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  b.setUint32(16, 16, true);
  b.setUint16(20, 1, true);
  b.setUint16(22, 1, true);
  b.setUint32(24, 8000, true);
  b.setUint32(28, 16000, true);
  b.setUint16(32, 2, true);
  b.setUint16(34, 16, true);
  text(36, 'data');
  b.setUint32(40, samples * 2, true);
  return URL.createObjectURL(new Blob([b.buffer], { type: 'audio/wav' }));
}
