import { TestBed } from '@angular/core/testing';
import { isStrongPassword, PasswordRules } from './password-rules';

describe('password rules', () => {
  it('needs 12+ characters with upper, lower, number and symbol', () => {
    for (const weak of [
      'short-A1',
      'alllowercase-123',
      'ALLUPPERCASE-123',
      'No-numbers-here',
      'NoSymbols12345',
    ])
      expect(isStrongPassword(weak)).toBe(false);
    expect(isStrongPassword('First-Agent-pass-2026')).toBe(true);
  });

  it('ticks met rules and warns when the confirmation differs', async () => {
    const f = TestBed.createComponent(PasswordRules);
    f.componentRef.setInput('password', 'abcdefghijkl');
    f.componentRef.setInput('confirm', 'abcdefghijkx');
    await f.whenStable();
    const el: HTMLElement = f.nativeElement;
    expect(el.querySelectorAll('li.ok').length).toBe(2);
    expect(el.textContent).toContain('Passwords do not match');
    f.componentRef.setInput('confirm', 'abcdefghijkl');
    await f.whenStable();
    expect(el.textContent).not.toContain('Passwords do not match');
  });
});
