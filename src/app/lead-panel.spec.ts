import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Leads } from './pages/company-shell/leads/leads';
import { AuthService } from './auth.service';
import { SalesApi, type SalesLead } from './sales-api.service';

const base: SalesLead = {
  id: 'lead-1',
  reference: 'L-PANEL',
  name: { en: 'Panel Buyer', ar: 'مشتري' },
  phone: '+201012345678',
  segment: 'res',
  want: { en: 'Apartment', ar: 'شقة' },
  budgetMinor: '125050',
  currency: 'EGP',
  source: 'manual',
  owner: { id: 'owner', name: 'Owner One' },
  stage: 'new',
  version: 1,
  archivedAt: null,
  createdAt: '2026-10-29T10:00:00Z',
  updatedAt: '2026-10-29T10:00:00Z',
  sample: false,
  opportunity: null,
  tags: [],
};

async function setup(lead: SalesLead, permissions: string[]) {
  const calls: any[] = [];
  const api = {
    get: async (path: string) => {
      if (path === 'leads/options') return { owners: [] };
      if (path === 'leads') return { items: [lead], total: 1 };
      if (path.endsWith('/activities'))
        return {
          items: [
            {
              id: 'a1',
              kind: 'lead.note_added',
              details: { note: 'Prefers WhatsApp' },
              actor: 'Owner One',
              at: '2026-10-29T10:00:00Z',
            },
          ],
          total: 1,
        };
      return lead;
    },
    write: async (path: string, body: any) => {
      calls.push({ path, body });
      return lead;
    },
  };
  await TestBed.configureTestingModule({
    imports: [Leads],
    providers: [
      { provide: SalesApi, useValue: api },
      { provide: AuthService, useValue: { user: signal({ id: 'owner', permissions }) } },
    ],
  }).compileComponents();
  const f = TestBed.createComponent(Leads);
  await f.whenStable();
  const c = f.componentInstance;
  await c.open(lead.id);
  f.detectChanges();
  const panel = () => f.nativeElement.querySelector('aside.cp') as HTMLElement;
  return { f, c, calls, panel };
}

const manage = ['workspace.view', 'leads.read', 'leads.manage'];

describe('lead side panel', () => {
  it('has Overview / Activity tabs and a docked composer that logs and shows the timeline', async () => {
    const { f, c, calls, panel } = await setup(base, manage);
    const tabs = [...panel().querySelectorAll('.cp-tab')].map((t) => t.textContent!.trim());
    expect(tabs[0]).toBe('Overview');
    expect(tabs[1]).toContain('Activity');
    expect(panel().querySelector('.cp-quote')?.textContent).toContain('Prefers WhatsApp');
    expect(panel().querySelector('textarea')).toBeNull();
    (panel().querySelector('.cp-cbar') as HTMLButtonElement).click();
    f.detectChanges();
    c.actKind.set('call');
    c.callOutcome.set('answered');
    c.note.set('Wants 3 bedrooms');
    await c.logActivity();
    f.detectChanges();
    expect(calls.at(-1).body).toMatchObject({
      note: 'Wants 3 bedrooms',
      kind: 'call',
      outcome: 'answered',
    });
    expect(c.compOpen()).toBe(false);
    expect(c.panelTab()).toBe('activity');
    expect(panel().querySelector('.cp-tl')?.textContent).toContain('Prefers WhatsApp');
  });
  it('archives from the menu with a reason step', async () => {
    const { f, c, calls, panel } = await setup(base, manage);
    (panel().querySelector('.cp-menuw .cp-ib') as HTMLButtonElement).click();
    f.detectChanges();
    const items = [...panel().querySelectorAll('.cp-mitem')] as HTMLButtonElement[];
    expect(items.map((i) => i.textContent!.trim())).toEqual(['Edit lead', 'Archive lead']);
    items[1].click();
    f.detectChanges();
    expect(panel().querySelector('.cp-ask')).not.toBeNull();
    c.reason.set('Duplicate of another lead');
    await c.mutate('archive', 'archive');
    expect(calls.at(-1)).toMatchObject({
      path: 'leads/lead-1/archive',
      body: { action: 'archive' },
    });
    expect(c.archiveAsk()).toBe(false);
  });
  it('archived: notice with Restore, no actions or composer', async () => {
    const { panel } = await setup({ ...base, archivedAt: '2026-12-28T10:00:00Z' }, manage);
    expect(panel().querySelector('.cp-note')?.textContent).toContain('Archived on');
    expect(panel().querySelector('.cp-acts')).toBeNull();
    expect(panel().querySelector('.cp-comp')).toBeNull();
  });
  it('read-only: view-only notice, no menu, composer or status changes', async () => {
    const { panel } = await setup(base, ['workspace.view', 'leads.read']);
    expect(panel().querySelector('.cp-note')?.textContent).toContain('View only');
    expect(panel().querySelector('.cp-menuw')).toBeNull();
    expect(panel().querySelector('.cp-comp')).toBeNull();
    const chips = [...panel().querySelectorAll('.cp-chip')] as HTMLButtonElement[];
    expect(chips.length).toBeGreaterThan(0);
    expect(chips.every((x) => x.disabled)).toBe(true);
  });
});
