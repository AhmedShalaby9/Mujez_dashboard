import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Pipeline } from './pages/company-shell/pipeline/pipeline';
import { SalesApi } from './sales-api.service';
import { AuthService } from './auth.service';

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
};
const coldDeal = {
  ...leadDeal,
  id: 'c1',
  kind: 'cold_call',
  leadId: null,
  coldCallId: 'cc1',
  reference: 'C-1',
  contact: { en: 'Sara Cold', ar: 'سارة' },
};
afterEach(() => {
  TestBed.resetTestingModule();
  try {
    localStorage.removeItem('mujez.pipeline.view');
  } catch {
    /* ignore */
  }
});
async function render() {
  const get = vi.fn(async (path: string) => {
    if (path === 'pipeline')
      return {
        items: [leadDeal, coldDeal],
        total: 2,
        stats: [{ stage: 'new_lead', count: 2, saleMinor: '0' }],
      };
    if (path === 'leads/l1')
      return {
        id: 'l1',
        reference: 'L-1',
        name: { en: 'Omar Client', ar: 'عمر' },
        phone: '+201000000001',
        want: { en: 'Villa', ar: 'فيلا' },
        budgetMinor: null,
        source: 'manual',
        owner,
        createdAt: '2026-12-01T10:00:00Z',
      };
    if (path === 'leads/l1/activities')
      return {
        items: [
          {
            id: 'a1',
            kind: 'lead.note_added',
            details: { note: 'Wants a corner villa' },
            at: '2026-12-02T10:00:00Z',
            actor: 'Nada',
          },
        ],
        total: 1,
      };
    if (path === 'cold-calls/cc1/history')
      return {
        item: {
          id: 'cc1',
          name: 'Sara Cold',
          phone: '+201000000002',
          project: 'Palm Hills',
          source: 'Import',
          outcome: 'whatsapp',
          followUpAt: null,
          lastCalledAt: null,
          pipelineStatus: 'new_lead',
          leadId: null,
        },
        history: [
          {
            id: 'h1',
            kind: 'call',
            outcome: 'whatsapp',
            notes: 'Replied on WhatsApp',
            followUpAt: null,
            details: null,
            createdAt: '2026-12-03T10:00:00Z',
            actor: 'Nada',
          },
        ],
      };
    throw new Error('unexpected ' + path);
  });
  await TestBed.configureTestingModule({
    imports: [Pipeline],
    providers: [
      provideRouter([]),
      { provide: SalesApi, useValue: { get, write: vi.fn() } },
      {
        provide: AuthService,
        useValue: {
          user: signal({
            id: 'u1',
            company: { type: 'brokerage' },
            permissions: ['leads.read', 'leads.manage', 'pipeline.read'],
          }),
        },
      },
    ],
  }).compileComponents();
  const f = TestBed.createComponent(Pipeline);
  await f.componentInstance.reload();
  f.detectChanges();
  return { f, c: f.componentInstance, get };
}
describe('Pipeline list view and details sidebar', () => {
  it('switches between board and list, and remembers the choice', async () => {
    const { f, c } = await render();
    expect(f.nativeElement.querySelector('.board')).not.toBeNull();
    c.setView('list');
    f.detectChanges();
    expect(f.nativeElement.querySelector('.board')).toBeNull();
    const rows = f.nativeElement.querySelectorAll('tr.pipe-row');
    expect(rows.length).toBe(2);
    expect(f.nativeElement.textContent).toContain('Sara Cold');
    expect(localStorage.getItem('mujez.pipeline.view')).toBe('list');
  });
  it('clicking a lead card opens the sidebar with its details and activity', async () => {
    const { f, get } = await render();
    (f.nativeElement.querySelector('article.cardx') as HTMLElement).click();
    await f.whenStable();
    f.detectChanges();
    expect(get).toHaveBeenCalledWith('leads/l1');
    const side = f.nativeElement.querySelector('aside.drawer') as HTMLElement;
    expect(side.textContent).toContain('Omar Client');
    expect(side.textContent).toContain('Wants a corner villa');
    expect(side.querySelector('a[href="https://wa.me/201000000001"]')).not.toBeNull();
  });
  it('a cold call row opens its history; Open in cold calls searches it', async () => {
    const { f, c, get } = await render();
    c.setView('list');
    f.detectChanges();
    (f.nativeElement.querySelectorAll('tr.pipe-row')[1] as HTMLElement).click();
    await f.whenStable();
    f.detectChanges();
    expect(get).toHaveBeenCalledWith('cold-calls/cc1/history', { page: '1' });
    const side = f.nativeElement.querySelector('aside.drawer') as HTMLElement;
    expect(side.textContent).toContain('Palm Hills');
    expect(side.textContent).toContain('Replied on WhatsApp');
    expect(side.textContent).toContain('WhatsApp');
    const nav = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    c.openFull(c.side()!);
    expect(nav).toHaveBeenCalledWith(['/company/cold-calls'], {
      queryParams: { q: '+201000000002' },
    });
    expect(c.side()).toBeNull();
  });
});
