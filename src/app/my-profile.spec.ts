import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { Profile } from './pages/company-shell/profile/profile';
import { AuthService } from './auth.service';
import { CompanyUiState } from './pages/company-shell/company-ui-state';

const profile = {
  name: 'Mona Adel',
  email: 'mona@est8.test',
  phone: '+201012345678',
  birthDate: '1995-04-21',
  gender: 'female',
  hasAvatar: false,
  avatarUpdatedAt: null,
  canEdit: true,
};
async function setup(p: any = profile) {
  const request = vi.fn(async (path: string, body?: any) =>
    body === undefined ? p : { ...p, ...body, email: body.email ?? p.email },
  );
  const restore = vi.fn(async () => true);
  TestBed.configureTestingModule({
    imports: [Profile],
    providers: [
      { provide: AuthService, useValue: { request, restore, requestBlob: vi.fn() } },
      { provide: CompanyUiState, useValue: { lang: signal('en') } },
    ],
  });
  const f = TestBed.createComponent(Profile);
  await f.whenStable();
  f.detectChanges();
  return { f, c: f.componentInstance, request, restore };
}
afterEach(() => TestBed.resetTestingModule());
describe('My profile', () => {
  it('shows the editable profile and saves only what the API accepts', async () => {
    const { f, c, request, restore } = await setup();
    expect(f.nativeElement.textContent).toContain('My profile');
    expect(c.form.phone).toBe('+201012345678');
    expect(f.nativeElement.querySelector('input[name="currentPassword"]')).toBeNull();
    c.form.name = '  Mona A.  ';
    c.form.gender = '';
    await c.save();
    const body = request.mock.calls.find((x) => x[1] !== undefined)?.[1];
    expect(body).toEqual({
      name: 'Mona A.',
      phone: '+201012345678',
      birthDate: '1995-04-21',
      gender: null,
    });
    expect(restore).toHaveBeenCalled();
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Profile saved.');
  });
  it('asks for the current password only when the email changes', async () => {
    const { f, c, request } = await setup();
    const email = f.nativeElement.querySelector('input[name="email"]') as HTMLInputElement;
    await f.whenStable();
    email.value = 'New@Est8.test';
    email.dispatchEvent(new Event('input'));
    await f.whenStable();
    f.detectChanges();
    expect(c.emailChanged()).toBe(true);
    expect(f.nativeElement.querySelector('input[name="currentPassword"]')).not.toBeNull();
    c.form.currentPassword = 'secret-password';
    await c.save();
    const body = request.mock.calls.find((x) => x[1] !== undefined)?.[1];
    expect(body.email).toBe('New@Est8.test');
    expect(body.currentPassword).toBe('secret-password');
  });
  it('is read-only for the company admin', async () => {
    const { f, c, request } = await setup({ ...profile, canEdit: false });
    expect(f.nativeElement.textContent).toContain('managed from the company settings');
    expect(f.nativeElement.querySelector('button[type="submit"]')).toBeNull();
    await c.save();
    expect(request.mock.calls.every((x) => x[1] === undefined)).toBe(true);
  });
});
