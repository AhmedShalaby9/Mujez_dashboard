import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReportsDaily, type DailyReport } from './pages/company-shell/reports/reports-daily';
import { SalesApi } from './sales-api.service';
import { AuthService } from './auth.service';
import { RUNTIME_CONFIG } from './runtime-config';

const zero = {
  pulls: 0,
  pulled: 0,
  coldReceived: 0,
  coldHeld: 0,
  coldWorked: 0,
  coldUntouched: 0,
  coldActioned: 0,
  coldActions: 0,
  leadsReceived: 0,
  leadsHeld: 0,
  leadsWorked: 0,
  leadsUntouched: 0,
  leadsActioned: 0,
  leadActions: 0,
  overdueFollowUps: 0,
  calls: 0,
  reached: 0,
  interested: 0,
  intoLeads: 0,
  totalActions: 0,
};
const busy = {
  ...zero,
  pulls: 1,
  pulled: 40,
  coldHeld: 30,
  coldWorked: 18,
  coldUntouched: 12,
  coldActioned: 9,
  coldActions: 11,
  leadsHeld: 5,
  leadsWorked: 4,
  leadsUntouched: 1,
  leadsActioned: 2,
  leadActions: 3,
  calls: 9,
  reached: 5,
  interested: 2,
  intoLeads: 1,
  totalActions: 14,
};
function report(more: Partial<DailyReport> = {}): DailyReport {
  return {
    date: '2026-12-16',
    today: true,
    asOf: '2026-12-16T08:42:00Z',
    scope: 'company',
    teamId: null,
    pullEnabled: true,
    summary: { ...busy },
    hours: Array.from({ length: 24 }, (_, hour) => ({ hour, actions: hour === 11 ? 6 : 0 })),
    teams: [
      { id: 't1', name: 'Alpha', agents: 2, ...busy },
      { id: null, name: 'No team', agents: 0, ...zero },
    ],
    agents: [
      { id: 'a1', name: 'Mona Ezzat', teamId: 't1', lastActionAt: '2026-12-16T09:10:00Z', ...busy },
      {
        id: 'a2',
        name: 'Omar Khaled',
        teamId: 't1',
        lastActionAt: null,
        ...zero,
        coldHeld: 3,
        coldUntouched: 3,
      },
    ],
    filters: {
      teams: [{ id: 't1', name: 'Alpha' }],
      agents: [
        { id: 'a1', name: 'Mona Ezzat', teamId: 't1' },
        { id: 'a2', name: 'Omar Khaled', teamId: 't1' },
      ],
    },
    ...more,
  };
}
afterEach(() => {
  TestBed.resetTestingModule();
  vi.restoreAllMocks();
});
async function render(r: DailyReport) {
  const get = vi.fn(async (_path: string, _query?: Record<string, string>) => r);
  await TestBed.configureTestingModule({
    imports: [ReportsDaily],
    providers: [
      provideRouter([]),
      {
        provide: RUNTIME_CONFIG,
        useValue: { apiUrl: 'https://api.example.test', dashboardUrl: 'https://app.example.test' },
      },
      { provide: SalesApi, useValue: { get, write: vi.fn() } },
      {
        provide: AuthService,
        useValue: {
          user: signal({
            id: 'u1',
            pool: 'company_admin',
            role: 'company_owner',
            company: { type: 'brokerage', modules: {} },
            permissions: ['reports.read', 'leads.read'],
          }),
          request: vi.fn(),
        },
      },
    ],
  }).compileComponents();
  const f = TestBed.createComponent(ReportsDaily);
  f.detectChanges();
  await f.componentInstance.load();
  f.detectChanges();
  return { f, c: f.componentInstance, get, el: f.nativeElement as HTMLElement };
}
const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();

describe('Reports · Daily activity', () => {
  it('asks for today, shows the cards with untouched flagged, and opens the busiest team', async () => {
    const { el, get } = await render(report());
    expect(get).toHaveBeenCalledWith(
      'reports/daily',
      expect.objectContaining({ date: expect.any(String) }),
    );
    const cards = [...el.querySelectorAll('.rd-kpi')].map(text);
    expect(cards[0]).toContain('Cold calls pulled');
    expect(cards[0]).toContain('40');
    expect(el.querySelector('.rd-kpi.attention')!.textContent).toContain('Cold calls untouched');
    const rows = [...el.querySelectorAll('.rd-row')].map(text);
    expect(rows[0]).toContain('Alpha');
    // Team open: its agents follow; the one with no actions is tagged.
    expect(rows.some((r) => r.includes('Omar Khaled') && r.includes('No activity today'))).toBe(
      true,
    );
    expect(rows.some((r) => r.includes('18 worked · 12 untouched'))).toBe(true);
  });

  it('hides pulls when pulling is off, and marks held numbers "now" on a past day', async () => {
    const { el, c, f } = await render(
      report({ pullEnabled: false, today: false, date: '2026-12-15' }),
    );
    expect(text(el)).not.toContain('Cold calls pulled');
    c.date.set('2026-12-15');
    f.detectChanges();
    expect(el.querySelector('.rd-note')).not.toBeNull();
    expect(text(el.querySelector('.rd-head-row')!)).toContain('Held · now');
  });

  it('a Team Leader sees their agents directly and their team is fixed', async () => {
    const { el } = await render(
      report({
        scope: 'team',
        teamId: 't1',
        teams: [report().teams[0]],
        filters: { teams: [], agents: report().filters.agents },
      }),
    );
    expect(text(el.querySelector('.rd-locked')!)).toContain('Alpha');
    const rows = [...el.querySelectorAll('.rd-row')].map(text);
    // Most untouched first: Mona (12 + 1) before Omar (3).
    expect(rows[0]).toContain('Mona Ezzat');
    expect(rows[1]).toContain('Omar Khaled');
    expect(rows.every((r) => !r.includes('agents'))).toBe(true);
  });

  it('shows the empty state when nothing is held or done', async () => {
    const { el } = await render(report({ summary: { ...zero }, teams: [], agents: [] }));
    expect(text(el)).toContain('Nothing to report for this day yet');
  });
});
