import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { CompanySettings } from './pages/company-shell/settings/company-settings';
import { AuthService } from './auth.service';
import { CompanyUiState } from './pages/company-shell/company-ui-state';
import { RUNTIME_CONFIG } from './runtime-config';

afterEach(() => TestBed.resetTestingModule());

async function setup(opts: { cold?: boolean; attendance?: boolean } = {}) {
  const { cold = true, attendance = true } = opts;
  let coldSettings = {
    potentialCommentRequired: false,
    pullEnabled: false,
    pullBatchSize: 40,
    version: 1,
  };
  let att = { checkoutRequired: true, version: 1, location: { mode: 'off', site: null } };
  const request = vi.fn(async (path: string, body?: any): Promise<any> => {
    if (path === '/api/v1/cold-calls/options')
      return { canConfigure: cold, settings: coldSettings };
    if (path === '/api/v1/cold-calls/settings' && body) {
      coldSettings = { ...coldSettings, ...body, version: coldSettings.version + 1 };
      delete (coldSettings as any).requestId;
      return coldSettings;
    }
    if (path === '/api/v1/attendance/context') return { canManage: attendance };
    if (path === '/api/v1/attendance/settings' && body) {
      att = { ...att, checkoutRequired: body.checkoutRequired, version: att.version + 1 };
      return att;
    }
    if (path === '/api/v1/attendance/settings') return att;
    return {};
  });
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: AuthService, useValue: { request } },
      { provide: CompanyUiState, useValue: { lang: signal('en') } },
      { provide: RUNTIME_CONFIG, useValue: { apiUrl: 'https://api.example.test' } },
    ],
  });
  const f = TestBed.createComponent(CompanySettings);
  await f.componentInstance.load();
  f.detectChanges();
  return { f, c: f.componentInstance, request };
}

describe('Company settings', () => {
  it('holds the cold-call rules and saves only what changed, with the version', async () => {
    const { f, c, request } = await setup();
    const text = () => f.nativeElement.textContent;
    expect(text()).toContain('Comment to mark Potential');
    expect(text()).toContain('Pull from the Team Leader');
    await c.setPotentialRequired(true);
    expect(
      request.mock.calls.find(([p, b]) => p === '/api/v1/cold-calls/settings' && b)![1],
    ).toMatchObject({
      potentialCommentRequired: true,
      version: 1,
    });
    await c.setPull(true);
    f.detectChanges();
    expect(c.cold()?.pullEnabled).toBe(true);
    expect(f.nativeElement.querySelector('.size input')).toBeTruthy();
    await c.setPullSize(600);
    expect(c.error()).toContain('1 to 500');
    await c.setPullSize(25);
    expect(c.cold()?.pullBatchSize).toBe(25);
  });
  it('holds check-out and the company location for whoever manages attendance', async () => {
    const { f, c, request } = await setup({ cold: false });
    const text = () => f.nativeElement.textContent;
    expect(text()).not.toContain('Pull from the Team Leader');
    expect(text()).toContain('Company location');
    expect(text()).toContain('Check-out required');
    await c.setCheckoutRequired(false);
    expect(
      request.mock.calls.find(([p, b]) => p === '/api/v1/attendance/settings' && b)![1],
    ).toMatchObject({
      checkoutRequired: false,
    });
    f.detectChanges();
    expect(text()).toContain('Check-out is optional');
    await c.setLocationMode('block');
    expect(c.error()).toContain('Set the company location first');
  });
  it('says so when there is nothing this person can change', async () => {
    const { f } = await setup({ cold: false, attendance: false });
    expect(f.nativeElement.textContent).toContain('There are no settings you can change');
  });
});
