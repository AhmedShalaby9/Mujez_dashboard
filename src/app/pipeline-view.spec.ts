import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Pipeline } from './pages/company-shell/pipeline/pipeline';
import { Leads } from './pages/company-shell/leads/leads';
import { ColdCalls } from './pages/company-shell/cold-calls/cold-calls';
import { SalesApi } from './sales-api.service';
import { AuthService } from './auth.service';
import { RUNTIME_CONFIG } from './runtime-config';

const owner = { id: 'u1', name: 'Nada' };
const leadDeal = {
  id: 'd1',
  kind: 'lead',
  leadId: 'l1',
  coldCallId: null,
  reference: 'L-1',
  segment: 'res',
  title: null,
  contact: { en: 'Omar Client', ar: 'عمر' },
  valueMinor: null,
  type: null,
  owner,
  stage: 'new',
  brokerageStatus: 'new_lead',
  version: 0,
  leadVersion: 1,
  sample: false,
  lastComment: 'Wants a corner villa',
};
const coldDeal = {
  ...leadDeal,
  id: 'c1',
  kind: 'cold_call',
  leadId: null,
  coldCallId: 'cc1',
  reference: 'C-1',
  contact: { en: 'Sara Cold', ar: 'سارة' },
  brokerageStatus: 'eoi',
  lastComment: 'Replied on WhatsApp',
};
afterEach(() => {
  TestBed.resetTestingModule();
  vi.restoreAllMocks();
  try {
    localStorage.removeItem('mujez.pipeline.view');
  } catch {
    /* ignore */
  }
});
async function render() {
  const get = vi.fn(async (path: string, _query?: Record<string, string>) => {
    if (path === 'pipeline')
      return {
        items: [leadDeal, coldDeal],
        total: 2,
        stats: [
          { stage: 'new_lead', count: 1, saleMinor: '0' },
          { stage: 'eoi', count: 1, saleMinor: '0' },
        ],
      };
    if (path === 'pipeline/filter-options')
      return {
        owners: [{ id: 'u2', name: 'Sara Agent' }],
        teams: [{ id: 't1', name: 'North' }],
        projects: [{ id: 'p1', name: { en: 'Mountain View', ar: 'ماونتن فيو' } }],
        sources: ['social', 'Saada'],
        campaigns: [],
        unitTypes: ['Apartment', 'Villa'],
      };
    return { items: [], total: 0, owners: [], teams: [] };
  });
  await TestBed.configureTestingModule({
    imports: [Pipeline],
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
            company: { type: 'brokerage' },
            permissions: ['leads.read', 'leads.manage', 'pipeline.read'],
          }),
          request: vi.fn(async () => ({ items: [], total: 0 })),
        },
      },
    ],
  }).compileComponents();
  const f = TestBed.createComponent(Pipeline);
  await f.componentInstance.reload();
  f.detectChanges();
  return { f, c: f.componentInstance, get };
}
describe('Pipeline list, filters and sidebars', () => {
  it('switches between board and list; the list shows the last comment beside the status', async () => {
    const { f, c } = await render();
    expect(f.nativeElement.querySelector('.board')).not.toBeNull();
    c.setView('list');
    f.detectChanges();
    expect(f.nativeElement.querySelector('.board')).toBeNull();
    const heads = [...f.nativeElement.querySelectorAll('th')].map((x: Element) =>
      x.textContent!.trim(),
    );
    expect(heads.indexOf('Last comment')).toBe(heads.indexOf('Lead status') + 1);
    expect(f.nativeElement.textContent).toContain('Wants a corner villa');
    expect(f.nativeElement.textContent).toContain('Replied on WhatsApp');
    expect(localStorage.getItem('mujez.pipeline.view')).toBe('list');
  });
  it('filters by status and by lead / cold call', async () => {
    const { f, c } = await render();
    c.setView('list');
    c.stageFilter.set('eoi');
    f.detectChanges();
    let rows = f.nativeElement.querySelectorAll('tr.pipe-row');
    expect(rows.length).toBe(1);
    expect(rows[0].textContent).toContain('Sara Cold');
    c.stageFilter.set('');
    c.kindFilter.set('lead');
    f.detectChanges();
    rows = f.nativeElement.querySelectorAll('tr.pipe-row');
    expect(rows.length).toBe(1);
    expect(rows[0].textContent).toContain('Omar Client');
    // The board shows only the chosen status, counted from the loaded cards.
    c.setView('board');
    c.kindFilter.set('all');
    c.stageFilter.set('new_lead');
    f.detectChanges();
    expect(c.columns().map((x) => [x.stage, x.count])).toEqual([['new_lead', 1]]);
  });
  it("a lead opens the Leads page's own sidebar; a cold call opens the Cold calls sidebar", async () => {
    const openLead = vi.spyOn(Leads.prototype, 'open').mockResolvedValue(undefined);
    const openCold = vi.spyOn(ColdCalls.prototype, 'openDetail').mockResolvedValue(undefined);
    const { f, c } = await render();
    (f.nativeElement.querySelector('article.cardx') as HTMLElement).click();
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
    expect(f.nativeElement.querySelector('app-leads')).not.toBeNull();
    expect(openLead).toHaveBeenCalledWith('l1');
    // Embedded: the leads list itself isn't shown.
    expect(f.nativeElement.querySelector('app-leads .pg')).toBeNull();
    c.openItem(coldDeal as never);
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
    expect(f.nativeElement.querySelector('app-cold-calls')).not.toBeNull();
    expect(openCold).toHaveBeenCalledWith({ id: 'cc1' });
    expect(f.nativeElement.querySelector('app-cold-calls .toolbar')).toBeNull();
  });
});

describe('Pipeline Filters panel', () => {
  it('sends the chosen filters, shows them as chips, and clears them', async () => {
    const { f, c, get } = await render();
    await c.openFilters();
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('No activity for');
    expect(f.nativeElement.textContent).toContain('Mountain View');
    c.filterDraft = {
      ownerId: 'u2',
      projectId: 'p1',
      source: 'Saada',
      idleDays: '7',
      followUp: 'due',
      unitType: 'Villa',
      budgetMin: '3m',
      createdFrom: '2026-12-01',
      hasDeal: 'false',
    };
    c.applyFilters();
    await Promise.resolve();
    const params = get.mock.calls.filter(([p]) => p === 'pipeline').at(-1)![1];
    expect(params).toMatchObject({
      ownerId: 'u2',
      projectId: 'p1',
      source: 'Saada',
      idleDays: '7',
      followUp: 'due',
      unitType: 'Villa',
      budgetMinMinor: '300000000',
      createdFrom: '2026-12-01',
      hasDeal: 'false',
    });
    f.detectChanges();
    const text = f.nativeElement.textContent;
    expect(text).toContain('Salesperson: Sara Agent');
    expect(text).toContain('Project: Mountain View');
    expect(text).toContain('Idle: no activity 7+ days');
    // Removing one chip reloads without it; Clear all removes the rest.
    c.removeFilter('source');
    await Promise.resolve();
    expect(get.mock.calls.filter(([p]) => p === 'pipeline').at(-1)![1]).not.toHaveProperty('source');
    c.clearFilters();
    await Promise.resolve();
    f.detectChanges();
    expect(c.chips()).toEqual([]);
    // "Unassigned" is sent as unassigned=true.
    c.filterDraft = { ownerId: 'unassigned' };
    c.applyFilters();
    await Promise.resolve();
    expect(get.mock.calls.filter(([p]) => p === 'pipeline').at(-1)![1]).toMatchObject({ unassigned: 'true' });
  });
});
