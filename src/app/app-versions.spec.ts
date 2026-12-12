import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { AppVersions } from './pages/admin-shell/app-versions/app-versions';
import { AuthService } from './auth.service';

afterEach(() => TestBed.resetTestingModule());
const rows = [
  { platform: 'android', minBuild: 0, latestBuild: 0, updateUrl: null, version: 1, updatedAt: '' },
  {
    platform: 'ios',
    minBuild: 7,
    latestBuild: 8,
    updateUrl: 'https://testflight.apple.com/join/X',
    version: 3,
    updatedAt: '',
  },
];
async function render() {
  const request = vi.fn(async (path: string, body?: any) =>
    body ? { ...rows[1], ...body, version: 4 } : rows,
  );
  TestBed.configureTestingModule({
    imports: [AppVersions],
    providers: [{ provide: AuthService, useValue: { request } }],
  });
  const f = TestBed.createComponent(AppVersions);
  await f.componentInstance.reload();
  f.detectChanges();
  return { f, c: f.componentInstance, request };
}
describe('App versions admin', () => {
  it('shows each platform and saves the minimum and latest builds', async () => {
    const { f, c, request } = await render();
    expect(f.nativeElement.textContent).toContain('iPhone (iOS)');
    expect(f.nativeElement.textContent).toContain('Forcing below build 7');
    c.drafts.ios = {
      minBuild: 8,
      latestBuild: 9,
      updateUrl: 'https://testflight.apple.com/join/X',
    };
    await c.save(c.rows().find((r) => r.platform === 'ios')!);
    expect(request).toHaveBeenLastCalledWith('/admin/api/v1/app-versions/ios/update', {
      minBuild: 8,
      latestBuild: 9,
      updateUrl: 'https://testflight.apple.com/join/X',
      version: 3,
    });
    expect(c.notice()).toContain('Saved');
  });
  it('refuses a latest build below the minimum and forcing without a link', async () => {
    const { c, request } = await render();
    const android = c.rows().find((r) => r.platform === 'android')!;
    c.drafts.android = { minBuild: 9, latestBuild: 8, updateUrl: '' };
    await c.save(android);
    expect(c.error()).toContain("can't be lower");
    c.drafts.android = { minBuild: 5, latestBuild: 5, updateUrl: '' };
    await c.save(android);
    expect(c.error()).toContain('update link');
    expect(request.mock.calls.some(([path]) => path.endsWith('/update'))).toBe(false);
  });
});
