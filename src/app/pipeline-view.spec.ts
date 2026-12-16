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
    localStorage.removeItem('mujez.pipeline.views');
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
  it('status and type are chips: choosing them asks the server again', async () => {
    const { f, c, get } = await render();
    const last = () => get.mock.calls.filter(([p, q]) => p === 'pipeline' && q?.['limit'] === '100').at(-1)![1]!;
    c.toggleOpen('status');
    f.detectChanges();
    expect(f.nativeElement.querySelector('.pf-pop')?.textContent).toContain('EOI');
    c.pick('status', 'eoi');
    c.pick('status', 'potential');
    await Promise.resolve();
    expect(last()).toMatchObject({ leadStatuses: 'eoi,potential' });
    c.pick('type', 'cold_call');
    await Promise.resolve();
    expect(last()).toMatchObject({ kind: 'cold_call' });
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Status: 2 statuses');
    expect(f.nativeElement.textContent).toContain('Type: Cold calls');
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

describe('Pipeline filters (design)', () => {
  it('saved views, More filters, tags and clear all', async () => {
    const { f, c, get } = await render();
    await Promise.resolve();
    await Promise.resolve();
    const last = () => get.mock.calls.filter(([p, q]) => p === 'pipeline' && q?.['limit'] === '100').at(-1)![1]!;
    f.detectChanges();
    const tabs = [...f.nativeElement.querySelectorAll('.pf-tab')].map((b: any) => b.textContent.trim());
    expect(tabs.join('|')).toContain('All pipeline');
    expect(tabs.join('|')).toContain('My pipeline');
    expect(tabs.join('|')).toContain('No activity 7+ days');
    expect(tabs.join('|')).toContain('Cold calls to follow up');
    // A saved view sets its filters.
    c.setTab('idle');
    await Promise.resolve();
    expect(last()).toMatchObject({ idleDays: '7' });
    c.setTab('cc');
    await Promise.resolve();
    expect(last()).toMatchObject({ kind: 'cold_call', followUp: 'today' });
    c.setTab('mine');
    await Promise.resolve();
    expect(last()).toMatchObject({ ownerIds: 'u1' });
    // More filters adds a chip to the bar; choices apply at once.
    c.clearAll();
    c.addFilter('prj');
    c.pick('prj', 'p1');
    c.addFilter('budget');
    c.setBudget('bmin', '3');
    c.addFilter('created');
    c.pick('created', 30);
    c.pick('fu', 'overdue');
    await Promise.resolve();
    expect(last()).toMatchObject({ projectIds: 'p1', budgetMinMinor: '300000000', followUp: 'overdue' });
    expect(last()['createdFrom']).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    f.detectChanges();
    const text = f.nativeElement.textContent;
    expect(text).toContain('Filtered by');
    expect(text).toContain('Project: Mountain View');
    expect(text).toContain('Budget: 3–∞M');
    expect(text).toContain('Follow-up: Overdue');
    // The current filters can be saved as a view.
    expect(c.canSave()).toBe(true);
    c.saveView();
    expect(c.views().some((v) => v.label === 'My view 1')).toBe(true);
    // Removing a tag, then clearing everything.
    c.clearKey('prj');
    await Promise.resolve();
    expect(last()).not.toHaveProperty('projectIds');
    c.clearAll();
    await Promise.resolve();
    expect(c.activeKeys()).toEqual([]);
    expect(last()).not.toHaveProperty('followUp');
  });
  it('the list shows idle days and the follow-up', async () => {
    const { f, c } = await render();
    c.setView('list');
    f.detectChanges();
    const yesterday = new Date(Date.now() - 2 * 86400000).toISOString();
    expect(c.idle({ ...(c.rows()[0] as any), lastActivityAt: yesterday })).toBe('2d idle');
    expect(c.followUp({ ...(c.rows()[0] as any), followUpOn: '2000-01-01' })[0]).toBe('Overdue');
    expect(c.followUp({ ...(c.rows()[0] as any), followUpOn: null })[0]).toBe('No follow-up');
    expect(f.nativeElement.querySelector('thead')?.textContent).toContain('Follow-up');
  });
});
