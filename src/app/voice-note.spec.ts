import { TestBed } from '@angular/core/testing';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { VoiceNote } from './shared/voice-note';
import { AuthService } from './auth.service';
import { clock } from './shared/voice-recorder';

afterEach(() => {
  TestBed.resetTestingModule();
  vi.restoreAllMocks();
});
function setup(requestBlob: () => Promise<Blob>, play: () => Promise<void>) {
  let n = 0;
  (URL as any).createObjectURL = vi.fn(() => (n++ === 0 ? 'blob:silence' : 'blob:voice'));
  (URL as any).revokeObjectURL = vi.fn();
  const playSpy = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(play);
  TestBed.configureTestingModule({
    imports: [VoiceNote],
    providers: [{ provide: AuthService, useValue: { requestBlob } }],
  });
  const f = TestBed.createComponent(VoiceNote);
  return { f, playSpy };
}
describe('Voice notes', () => {
  it('starts the player inside the click, then plays the recording once it loads', async () => {
    let release!: (b: Blob) => void;
    const requestBlob = vi.fn(() => new Promise<Blob>((r) => (release = r)));
    const { f, playSpy } = setup(requestBlob, async () => undefined);
    f.componentRef.setInput('path', '/api/v1/leads/l1/voice-notes/v1/audio');
    f.componentRef.setInput('durationMs', 65000);
    f.detectChanges();
    const audio = f.nativeElement.querySelector('audio') as HTMLAudioElement;
    expect(audio.hidden).toBe(true);
    expect(f.nativeElement.textContent).toContain('Voice note');
    expect(f.nativeElement.textContent).toContain('1:05');
    f.nativeElement.querySelector('button').click();
    // Still inside the click: the player was already started (silence).
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(audio.getAttribute('src') ?? audio.src).toContain('blob:silence');
    release(new Blob(['audio'], { type: 'audio/mp4' }));
    await f.whenStable();
    f.detectChanges();
    expect(requestBlob).toHaveBeenCalledWith('/api/v1/leads/l1/voice-notes/v1/audio');
    expect(audio.src).toContain('blob:voice');
    expect(audio.hidden).toBe(false);
    expect(playSpy).toHaveBeenCalledTimes(2);
    expect(f.nativeElement.textContent).not.toContain('Press ▶ to play');
    f.destroy();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:voice');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:silence');
  });
  it('asks the user to press play when the browser blocks starting it', async () => {
    const { f } = setup(
      async () => new Blob(['audio'], { type: 'audio/mp4' }),
      () => Promise.reject(new DOMException('blocked', 'NotAllowedError')),
    );
    f.componentRef.setInput('path', '/x');
    f.detectChanges();
    f.nativeElement.querySelector('button').click();
    await f.whenStable();
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Press ▶ to play');
    expect((f.nativeElement.querySelector('audio') as HTMLAudioElement).hidden).toBe(false);
  });
  it('shows an error instead of a player when the recording cannot be loaded', async () => {
    const { f } = setup(
      () => Promise.reject(new Error('404')),
      async () => undefined,
    );
    f.componentRef.setInput('path', '/x');
    f.componentRef.setInput('ar', true);
    f.detectChanges();
    f.nativeElement.querySelector('button').click();
    await f.whenStable();
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('تعذر تشغيل الرسالة الصوتية');
    expect((f.nativeElement.querySelector('audio') as HTMLAudioElement).hidden).toBe(true);
  });
  it('formats recording times', () => {
    expect(clock(0)).toBe('0:00');
    expect(clock(9.4)).toBe('0:09');
    expect(clock(125)).toBe('2:05');
  });
});
