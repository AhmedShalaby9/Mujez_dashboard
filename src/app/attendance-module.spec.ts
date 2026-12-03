import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter, Router, UrlTree } from '@angular/router';
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  AuthService,
  attendanceEnabled,
  attendanceForEveryone,
  companyGuard,
  managesAttendance,
} from './auth.service';
import { CompanyShell } from './pages/company-shell/company-shell';
import { CompanyUiState } from './pages/company-shell/company-ui-state';

const company = { id: 'co', slug: 'co', name: { en: 'Office', ar: 'مكتب' }, status: 'active' };
const owner = (modules: { hrEnabled: boolean; attendanceEnabled: boolean }) => ({
  id: 'owner',
  name: 'Owner',
  email: 'owner@example.test',
  pool: 'company_admin',
  role: 'company_owner',
  permissions: ['workspace.view', 'leads.read', 'team.manage'],
  companyId: 'co',
  company: { ...company, ...modules },
});
const agent = (modules: { hrEnabled: boolean; attendanceEnabled: boolean }) => ({
  id: 'agent',
  name: 'Agent',
  email: 'agent@example.test',
  pool: 'company_user',
  role: 'agent',
  roles: ['agent'],
  permissions: ['leads.read'],
  companyId: 'co',
  company: { ...company, ...modules },
});
const attendanceOnly = { hrEnabled: false, attendanceEnabled: true };
afterEach(() => TestBed.resetTestingModule());

function setup(user: ReturnType<typeof signal<any>>) {
  const request = vi.fn(async (path: string) =>
    path.includes('announcements') ? [] : { items: [], unread: 0, self: { id: 'person' } },
  );
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      {
        provide: AuthService,
        useValue: { user, restore: async () => true, request, watched: signal(0) },
      },
      { provide: CompanyUiState, useValue: { lang: signal('en'), dir: signal('ltr') } },
    ],
  });
  return request;
}
const guard = (data: Record<string, unknown>) =>
  TestBed.runInInjectionContext(() => companyGuard({ data } as any, {} as any));

describe('Attendance module without HR', () => {
  it('works out who records and who manages attendance', () => {
    expect(attendanceEnabled(agent(attendanceOnly) as any)).toBe(true);
    expect(attendanceForEveryone(agent(attendanceOnly) as any)).toBe(true);
    expect(managesAttendance(agent(attendanceOnly) as any)).toBe(false);
    expect(managesAttendance(owner(attendanceOnly) as any)).toBe(true);
    const off = { hrEnabled: false, attendanceEnabled: false };
    expect(attendanceEnabled(agent(off) as any)).toBe(false);
    expect(managesAttendance(owner(off) as any)).toBe(false);
  });

  it('shows agents My attendance only, and opens it without the rest of HR', async () => {
    const user = signal<any>(agent(attendanceOnly));
    const request = setup(user);
    const f = TestBed.createComponent(CompanyShell);
    await f.whenStable();
    f.detectChanges();
    const paths = f.componentInstance
      .visibleNav()
      .filter((x) => x.kind === 'item')
      .map((x: any) => x.path);
    expect(paths).toContain('my-attendance');
    expect(paths).not.toContain('hr/attendance');
    expect(paths).not.toContain('my-leave');
    expect(paths).not.toContain('hr/employees');
    expect(request.mock.calls.some(([p]) => p === '/api/v1/attendance/context')).toBe(true);
    expect(request.mock.calls.some(([p]) => p === '/api/v1/leave/context')).toBe(false);

    expect(await guard({ attendanceView: 'my' })).toBe(true);
    for (const data of [
      { attendanceView: 'company', hrAccess: true },
      { attendanceView: 'schedules', hrAccess: true },
      { leaveView: 'my' },
      { hrAccess: true },
    ]) {
      const denied = await guard(data);
      expect(denied).toBeInstanceOf(UrlTree);
    }
  });

  it('gives the company admin the attendance overview and schedules without HR roles', async () => {
    const user = signal<any>(owner(attendanceOnly));
    setup(user);
    const f = TestBed.createComponent(CompanyShell);
    await f.whenStable();
    f.detectChanges();
    const paths = f.componentInstance
      .visibleNav()
      .filter((x) => x.kind === 'item')
      .map((x: any) => x.path);
    expect(paths).toContain('hr/attendance');
    expect(paths).toContain('hr/work-schedules');
    expect(paths).not.toContain('hr/employees');
    expect(paths).not.toContain('hr/leave');
    expect(await guard({ attendanceView: 'company', hrAccess: true })).toBe(true);
    expect(await guard({ attendanceView: 'schedules', hrAccess: true })).toBe(true);
    const denied = await guard({ hrAccess: true, hrView: 'employees' });
    expect(denied).toBeInstanceOf(UrlTree);
    expect(TestBed.inject(Router).serializeUrl(denied as UrlTree)).toBe('/company/dashboard');
  });
});
