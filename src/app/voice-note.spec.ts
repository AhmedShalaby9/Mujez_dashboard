import { TestBed } from '@angular/core/testing';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { VoiceNote } from './shared/voice-note';
import { AuthService } from './auth.service';
import { clock } from './shared/voice-recorder';

afterEach(() => TestBed.resetTestingModule());
describe('Voice notes', () => {
  it('loads the recording with the session on the first tap, then plays it', async () => {
    const blob = new Blob(['audio'], { type: 'audio/webm' });
    const requestBlob = vi.fn(async () => blob);
    (URL as any).createObjectURL = vi.fn(() => 'blob:voice');
    (URL as any).revokeObjectURL = vi.fn();
    TestBed.configureTestingModule({
      imports: [VoiceNote],
      providers: [{ provide: AuthService, useValue: { requestBlob } }],
    });
    const f = TestBed.createComponent(VoiceNote);
    f.componentRef.setInput('path', '/api/v1/leads/l1/voice-notes/v1/audio');
    f.componentRef.setInput('durationMs', 65000);
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Voice note');
    expect(f.nativeElement.textContent).toContain('1:05');
    expect(f.nativeElement.querySelector('audio')).toBeNull();
    f.nativeElement.querySelector('button').click();
    await f.whenStable();
    f.detectChanges();
    expect(requestBlob).toHaveBeenCalledWith('/api/v1/leads/l1/voice-notes/v1/audio');
    expect(f.nativeElement.querySelector('audio')?.getAttribute('src')).toBe('blob:voice');
    f.destroy();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:voice');
  });
  it('shows an error instead of a player when the recording cannot be loaded', async () => {
    TestBed.configureTestingModule({
      imports: [VoiceNote],
      providers: [
        {
          provide: AuthService,
          useValue: { requestBlob: async () => Promise.reject(new Error('404')) },
        },
      ],
    });
    const f = TestBed.createComponent(VoiceNote);
    f.componentRef.setInput('path', '/x');
    f.componentRef.setInput('ar', true);
    f.detectChanges();
    f.nativeElement.querySelector('button').click();
    await f.whenStable();
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('تعذر تشغيل الرسالة الصوتية');
    expect(f.nativeElement.querySelector('audio')).toBeNull();
  });
  it('formats recording times', () => {
    expect(clock(0)).toBe('0:00');
    expect(clock(9.4)).toBe('0:09');
    expect(clock(125)).toBe('2:05');
  });
});
