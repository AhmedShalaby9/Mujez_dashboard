import { Component, OnDestroy, inject, input, signal } from '@angular/core';
import { AuthService } from '../auth.service';
import { clock } from './voice-recorder';

/** A voice comment's recording: loads it with the signed-in session on the
 * first tap, then plays it in the browser's audio player. */
@Component({
  selector: 'app-voice-note',
  template: `
    @if (url(); as src) {
      <audio class="vn__audio" controls autoplay [src]="src"></audio>
    } @else {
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
  private readonly auth = inject(AuthService);
  length() {
    return clock((this.durationMs() ?? 0) / 1000);
  }
  async load() {
    if (this.loading()) return;
    this.loading.set(true);
    this.error.set('');
    try {
      this.url.set(URL.createObjectURL(await this.auth.requestBlob(this.path())));
    } catch {
      this.error.set(this.ar() ? 'تعذر تشغيل الرسالة الصوتية.' : 'Could not play the voice note.');
    } finally {
      this.loading.set(false);
    }
  }
  ngOnDestroy() {
    const u = this.url();
    if (u) URL.revokeObjectURL(u);
  }
}
