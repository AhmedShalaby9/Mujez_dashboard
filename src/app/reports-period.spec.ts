import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ReportsPeriod,
  type PeriodReport,
  type PeriodTab,
} from './pages/company-shell/reports/reports-period';
import { SalesApi } from './sales-api.service';
import { AuthService } from './auth.service';
import { RUNTIME_CONFIG } from './runtime-config';

const zero = {
  asg: 0,
  wk: 0,
  nw: 0,
  cbd: 0,
  calls: 0,
  reached: 0,
  moved: 0,
  into: 0,
  pulls: 0,
  pulled: 0,
  newl: 0,
  openl: 0,
  won: 0,
  lost: 0,
  pipe: '0',
  signed: '0',
  signedDeals: 0,
  tOpen: 0,
  tOver: 0,
  tDone: 0,
  leadCalls: 0,
  ocb: 0,
};
const mona = {
  ...zero,
  asg: 20,
  wk: 14,
  nw: 6,
  cbd: 2,
  calls: 30,
  reached: 12,
  moved: 3,
  into: 1,
  pulls: 2,
  pulled: 40,
  newl: 8,
  openl: 5,
  won: 2,
  lost: 1,
  pipe: '300000000',
  signed: '500000000',
  signedDeals: 2,
  tOpen: 4,
  tOver: 1,
  tDone: 3,
  leadCalls: 5,
  ocb: 2,
};
const omar = { ...zero, asg: 10, nw: 10, newl: 1, openl: 3 };
function report(more: Partial<PeriodReport> = {}): PeriodReport {
  const sum = Object.fromEntries(
    Object.keys(zero).map((k) => [
      k,
      typeof (zero as any)[k] === 'string'
        ? String(BigInt((mona as any)[k]) + BigInt((omar as any)[k]))
        : (mona as any)[k] + (omar as any)[k],
    ]),
  ) as any;
  return {
    from: '2026-11-17',
    to: '2026-12-16',
    today: '2026-12-16',
    asOf: '2026-12-16T08:42:00Z',
    scope: 'company',
    kind: 'brokerage',
    teamId: null,
    segment: null,
    pullEnabled: true,
    summary: sum,
    agents: [
      { id: 'a1', name: 'Mona Ezzat', teamId: 't1', ...mona },
      { id: 'a2', name: 'Omar Khaled', teamId: 't1', ...omar },
    ],
    teams: [{ id: 't1', name: 'Alpha', leader: 'Heba', agents: 2, ...sum }],
    sales: {
      statuses: [
        { status: 'potential', count: 4 },
        { status: 'closed_deal', count: 2 },
      ],
      funnel: [
        { key: 'leads', count: 9 },
        { key: 'meeting_scheduled', count: 4 },
        { key: 'meeting_done', count: 3 },
        { key: 'eoi', count: 2 },
        { key: 'reserved', count: 2 },
        { key: 'closed_deal', count: 2 },
      ],
      months: [
        { month: '2026-07', res: '0', com: '0' },
        { month: '2026-12', res: '400000000', com: '100000000' },
      ],
      unassigned: {
        total: 1,
        oldestAt: '2026-12-13T08:00:00Z',
        items: [
          {
            id: 'l9',
            reference: 'L-9',
            name: { en: 'Reem Gaber', ar: 'ريم' },
            source: 'referral',
            createdAt: '2026-12-13T08:00:00Z',
          },
        ],
      },
    },
    cold: { outcomes: [{ outcome: 'answered', count: 9 }], waiting: 7, returned: 2 },
    filters: { teams: [{ id: 't1', name: 'Alpha' }], agents: [] },
    ...more,
  };
}
afterEach(() => {
  TestBed.resetTestingModule();
  vi.restoreAllMocks();
});
let params: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
async function render(tab: PeriodTab, r = report()) {
  params = new BehaviorSubject(
    convertToParamMap(tab === 'sales' ? {} : { tab: tab === 'cold' ? 'cold-calls' : 'team' }),
  );
  const get = vi.fn(async (_path: string, _query?: Record<string, string>) => r);
  await TestBed.configureTestingModule({
    imports: [ReportsPeriod],
    providers: [
      provideRouter([]),
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { paramMap: params.value }, paramMap: params },
      },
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
  const f = TestBed.createComponent(ReportsPeriod);
  f.detectChanges();
  await f.componentInstance.load();
  f.detectChanges();
  return { f, c: f.componentInstance, get, el: f.nativeElement as HTMLElement };
}
const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();

describe('Reports · Sales & pipeline, Cold calls, Team performance', () => {
  it('sales: cards, months, statuses, funnel with step %, unassigned with Assign', async () => {
    const { el, get } = await render('sales');
    expect(get).toHaveBeenCalledWith(
      'reports/period',
      expect.objectContaining({ from: expect.any(String), to: expect.any(String) }),
    );
    const cards = [...el.querySelectorAll('.rd-kpi')].map(text);
    expect(cards[0]).toContain('Signed sales');
    expect(cards[2]).toContain('22.2%'); // 2 closed of 9
    expect(el.querySelector('.rd-kpi.attention')!.textContent).toContain('Unassigned leads');
    expect(el.querySelectorAll('.rp-month').length).toBe(2);
    expect(text(el)).toContain('Potential');
    expect(el.querySelectorAll('.rp-bar-row').length).toBe(17); // every brokerage status
    expect(text(el)).toContain('Meeting Scheduled');
    expect(text(el)).toContain('44%'); // 4 of 9
    const assign = el.querySelector('.rp-unas a') as HTMLAnchorElement;
    expect(assign.getAttribute('href')).toContain('leadId=l9');
  });

  it('cold calls: outcomes, a Teams and an Agents table, sorted by not worked on', async () => {
    const { el } = await render('cold');
    expect(text(el)).toContain('Answered');
    expect(text(el)).toContain('Closed outside');
    const titles = [...el.querySelectorAll('.rd-table-head h2')].map(text);
    expect(titles).toEqual(['Teams', 'Agents']);
    const agentRows = [...el.querySelectorAll('.rd-table-card')[1].querySelectorAll('.rd-row')].map(
      text,
    );
    expect(agentRows[0]).toContain('Omar Khaled'); // 10 not worked before 6
    expect(text(el)).toContain('Pulled');
    expect(text(el)).not.toContain('Residential');
  });

  it('team performance: teams open into agents; the segment applies', async () => {
    const { el, c, f, get } = await render('team');
    let rows = [...el.querySelectorAll('.rd-row')].map(text);
    expect(rows.length).toBe(1);
    (el.querySelector('.rd-exp') as HTMLButtonElement).click();
    f.detectChanges();
    rows = [...el.querySelectorAll('.rd-row')].map(text);
    expect(rows.length).toBe(3);
    expect(rows[1]).toContain('Mona Ezzat'); // most signed first
    expect(rows[1]).toContain('1 overdue');
    c.segment.set('com');
    f.detectChanges();
    await c.load();
    expect(get).toHaveBeenLastCalledWith(
      'reports/period',
      expect.objectContaining({ segment: 'com' }),
    );
  });

  it('a Team Leader sees a note instead of unassigned leads', async () => {
    const { el } = await render(
      'sales',
      report({ scope: 'team', teamId: 't1', filters: { teams: [], agents: [] } }),
    );
    expect(text(el)).toContain('Unassigned leads are handled by Sales Admin.');
    expect(el.querySelector('.rd-locked')).not.toBeNull();
  });

  it('switching tabs keeps the page and its data: no new request', async () => {
    const { el, f, get } = await render('sales');
    const calls = get.mock.calls.length;
    params.next(convertToParamMap({ tab: 'cold-calls' }));
    f.detectChanges();
    expect(get.mock.calls.length).toBe(calls);
    expect(text(el)).toContain('Call outcomes');
    expect(el.querySelector('[aria-busy]')).toBeNull();
  });
});
