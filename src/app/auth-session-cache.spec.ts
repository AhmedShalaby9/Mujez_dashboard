import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { vi } from 'vitest';
import { AuthService } from './auth.service';
import { RUNTIME_CONFIG } from './runtime-config';

const u = { id: 'u1', name: 'Hala', email: 'h@x.test', role: 'owner', permissions: ['leads.read'], pool: 'company_admin' };
function make(fetchImpl: any) {
  vi.stubGlobal('fetch', vi.fn(fetchImpl));
  TestBed.resetTestingModule();
  const navigateByUrl = vi.fn(async () => true);
  TestBed.configureTestingModule({
    providers: [
      { provide: RUNTIME_CONFIG, useValue: { apiUrl: 'https://api.test' } },
      { provide: Router, useValue: { navigateByUrl } },
    ],
  });
  return { auth: TestBed.inject(AuthService), navigateByUrl };
}
const ok = async () => ({ ok: true, json: async () => u });

describe('cached session on reload', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());
  it('keeps the session so the next load has the user at once', async () => {
    const { auth } = make(ok);
    expect(auth.user()).toBeNull();
    expect(await auth.restore()).toBe(true);
    const { auth: next } = make(ok);
    expect(next.user()?.name).toBe('Hala');
    expect(await next.restore(true)).toBe(true);
  });
  it('signed out on the server: clears it and goes to login', async () => {
    localStorage.setItem('mujez.session', JSON.stringify(u));
    const { auth, navigateByUrl } = make(async () => ({ ok: false, status: 401, json: async () => ({}) }));
    expect(await auth.restore(true)).toBe(true);
    await vi.waitFor(() => expect(auth.user()).toBeNull());
    expect(localStorage.getItem('mujez.session')).toBeNull();
    expect(navigateByUrl).toHaveBeenCalledWith('/');
  });
  it('a network error keeps the page', async () => {
    localStorage.setItem('mujez.session', JSON.stringify(u));
    const { auth, navigateByUrl } = make(async () => {
      throw new TypeError('offline');
    });
    expect(await auth.restore(true)).toBe(true);
    await new Promise((r) => setTimeout(r));
    expect(auth.user()?.name).toBe('Hala');
    expect(navigateByUrl).not.toHaveBeenCalled();
  });
  it('logout clears it', async () => {
    localStorage.setItem('mujez.session', JSON.stringify(u));
    const { auth } = make(async () => ({ ok: true, json: async () => ({}) }));
    await auth.logout();
    expect(localStorage.getItem('mujez.session')).toBeNull();
  });
});
