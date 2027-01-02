import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { vi, afterEach } from 'vitest';
import { Deals } from './pages/company-shell/deals/deals';
import { DocumentViewer } from './pages/company-shell/document-viewer/document-viewer';
import { AuthService } from './auth.service';
import { BrokerageDealsApi } from './brokerage-deals-api.service';
import { DealCommissionsApi } from './deal-commissions-api.service';
import { CompanyUiState } from './pages/company-shell/company-ui-state';
import { RUNTIME_CONFIG } from './runtime-config';

const deal = {
  id: 'd1',
  clientName: 'Buyer',
  clientPhone: '+201000000000',
  sellingType: 'primary',
  status: 'reservation',
  approvalStatus: 'approved',
  project: 'badya',
  developer: 'Sodic',
  lead: 'Lead',
  agent: 'Agent',
  details: { unitNumber: 'U-1' },
  documents: [
    { id: 'doc1', kind: 'reservation', fileName: 'form.pdf', mimeType: 'application/pdf' },
  ],
  events: [{ action: 'created', createdAt: '2026-11-28T10:00:00Z' }],
};
afterEach(() => {
  TestBed.resetTestingModule();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function setup(
  params: Record<string, string>,
  query: Record<string, string> = {},
  shown: any = deal,
) {
  const list = vi.fn(async (_q?: Record<string, string>): Promise<any> => ({
    items: [deal],
    total: 1,
    summary: {},
  }));
  const detail = vi.fn(async (): Promise<any> => shown);
  const decide = vi.fn(async (): Promise<any> => ({ ...shown, approvalStatus: 'approved' }));
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, blob: async () => new Blob(['%PDF-']) })),
  );
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      {
        provide: AuthService,
        useValue: {
          user: signal({
            id: 'u',
            scope: 'company',
            company: { type: 'brokerage' },
            permissions: ['leads.manage'],
          }),
        },
      },
      {
        provide: BrokerageDealsApi,
        useValue: {
          options: async () => ({ leads: [], agents: [], projects: [], developers: [] }),
          leads: async () => [],
          list,
          detail,
          decide,
          deleteDocument: vi.fn(async () => ({ deleted: true, version: 1 })),
        },
      },
      { provide: DealCommissionsApi, useValue: { list: async () => ({ items: [] }) } },
      { provide: CompanyUiState, useValue: { lang: signal('en'), dir: signal('ltr') } },
      { provide: RUNTIME_CONFIG, useValue: { apiUrl: 'https://api.test' } },
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { params, queryParamMap: convertToParamMap(query) } },
      },
    ],
  });
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const f = TestBed.createComponent(Deals);
  await f.whenStable();
  await new Promise((r) => setTimeout(r));
  f.detectChanges();
  return {
    f,
    c: f.componentInstance,
    el: f.nativeElement as HTMLElement,
    navigate,
    list,
    detail,
    decide,
  };
}

describe('deal page', () => {
  it('confirms file deletion, restricts it to approvers and reloads the deal', async () => {
    const { c, f } = await setup({ id: 'd1' });
    const api = TestBed.inject(BrokerageDealsApi);
    const showModal = vi.fn();
    const dialog = c.deleteDialog()!.nativeElement;
    dialog.showModal = showModal;
    dialog.close = vi.fn();
    const doc = deal.documents[0] as any;
    await c.deleteDocument(doc);
    expect(api.deleteDocument).not.toHaveBeenCalled();
    c.options.set({ canApprove: true } as any);
    c.requestDeleteDocument(doc);
    expect(showModal).toHaveBeenCalled();
    expect(c.documentToDelete()?.fileName).toBe('form.pdf');
    c.closeDeleteDialog();
    expect(c.documentToDelete()).toBeNull();
    expect(api.deleteDocument).not.toHaveBeenCalled();
    c.selected.set({ ...deal, version: 2 } as any);
    c.tab.set('files');
    await c.deleteDocument(doc);
    expect(api.deleteDocument).toHaveBeenCalledWith('d1', 'doc1', 2);
    expect(c.tab()).toBe('files');
    expect(c.deletingDocument()).toBe(false);
    f.detectChanges();
  });
  it('opens a list row on its own page', async () => {
    const { el, navigate } = await setup({});
    el.querySelector<HTMLButtonElement>('.deal-row')!.click();
    expect(navigate).toHaveBeenCalledWith(['/company/deals', 'd1']);
  });
  it('shows one deal as a page and opens documents in the viewer', async () => {
    const { el, f, list } = await setup({ id: 'd1' });
    expect(list).not.toHaveBeenCalled();
    expect(el.querySelector('.overlay')).toBeNull();
    expect(el.textContent).toContain('U-1');
    [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
      .find((b) => b.textContent?.includes('Files'))!
      .click();
    f.detectChanges();
    el.querySelector<HTMLButtonElement>('.doc-link')!.click();
    f.detectChanges();
    expect(el.querySelector('app-document-viewer')?.textContent).toContain('form.pdf');
  });
  it('opens a linked document directly', async () => {
    const { c } = await setup({ id: 'd1' }, { doc: 'doc1' });
    expect(c.viewing()?.id).toBe('doc1');
    expect(c.documentLink('d1', 'doc1')).toContain('/company/deals/d1?doc=doc1');
  });
});

describe('agent filter', () => {
  it('filters the list by agent for managers only', async () => {
    const { c, f, el, list } = await setup({});
    c.options.set({
      leads: [],
      agents: [
        { id: 'a1', name: 'Adel' },
        { id: 'a2', name: 'Sara' },
      ],
      projects: [],
      developers: [],
    } as any);
    f.detectChanges();
    expect(el.querySelector('.agent-filter')).not.toBeNull();
    c.filterAgent('a2');
    await f.whenStable();
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ agentId: 'a2' }));
  });
});

describe('deal filters', () => {
  it('combines statuses, date ranges and my deals, and shows the project column', async () => {
    const { c, f, el, list } = await setup({});
    list.mockResolvedValue({
      items: [deal],
      total: 1,
      summary: { eoi: 4, reservation: 21, contracted: 94, cancelled: 67 },
      periods: { month: 14, year: 53, lastYear: 39 },
    } as any);
    await c.reload();
    f.detectChanges();
    const text = el.querySelector('.deal-filters')!.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('This month 14');
    expect(text).toContain('Last year 39');
    expect(text).toContain('All 186');
    expect(el.querySelector('.row.header')!.textContent).toContain('Project');
    expect(el.querySelector('.deal-row')!.textContent).toContain('Sodic');
    c.toggleStatus('reservation');
    c.toggleStatus('contracted');
    await f.whenStable();
    expect(list).toHaveBeenLastCalledWith(
      expect.objectContaining({ statuses: 'reservation,contracted' }),
    );
    c.toggleMyMonth();
    await f.whenStable();
    expect(list).toHaveBeenLastCalledWith(
      expect.objectContaining({ mine: 'true', period: 'month' }),
    );
    // From my month, "This month" widens to everyone's month.
    c.togglePeriod('month');
    await f.whenStable();
    const last = list.mock.calls.at(-1)![0] as Record<string, string>;
    expect(last['period']).toBe('month');
    expect(last['mine']).toBeUndefined();
    c.togglePeriod('month');
    await f.whenStable();
    expect((list.mock.calls.at(-1)![0] as Record<string, string>)['period']).toBeUndefined();
  });
});

describe('convert to contract', () => {
  const ready = {
    leadId: 'l',
    agentId: 'a',
    developerId: 'dev',
    projectId: 'pro',
    unitValueMinor: '100',
    details: {
      developerSalesperson: 'Rep',
      developerSalespersonMobile: '+201000000001',
      area: '120',
      finishing: 'Finished',
      deliveryYears: '2',
      paymentPlanYears: '5',
      downPaymentPercent: '10',
      expectedContractDate: '2026-12-01',
      reservationPrice: '1000',
      reservationDate: '2026-11-20',
    },
  };
  it('jumps to the documents step and will not pass without a contract file', async () => {
    const { el, c, f, detail } = await setup({ id: 'd1' });
    detail.mockResolvedValue({ ...deal, ...ready });
    await c.open('d1');
    f.detectChanges();
    el.querySelector<HTMLButtonElement>('.deal-convert')!.click();
    f.detectChanges();
    expect(c.form.status).toBe('contracted');
    expect(c.step()).toBe(4);
    c.next();
    f.detectChanges();
    expect(c.step()).toBe(4);
    expect(el.querySelector('.nd-rule--bad')?.textContent).toContain('Contract file');
    c.form.documents.push({
      kind: 'contract',
      fileName: 'c.pdf',
      mimeType: 'application/pdf',
      data: 'x',
    });
    c.next();
    expect(c.step()).toBe(5);
  });
  it('stops earlier when required details are missing, and hides once contracted', async () => {
    const { el, c, f, detail } = await setup({ id: 'd1' });
    detail.mockResolvedValue({ ...deal, ...ready, details: {} });
    await c.open('d1');
    c.convertToContract();
    expect(c.step()).toBe(2);
    c.closeWizard();
    detail.mockResolvedValue({ ...deal, status: 'contracted' });
    await c.open('d1');
    f.detectChanges();
    expect(el.querySelector('.deal-convert')).toBeNull();
  });
});

describe('document viewer', () => {
  async function viewer(mimeType: string) {
    const request = vi.fn(async () => ({ ok: true, blob: async () => new Blob(['x']) }));
    vi.stubGlobal('fetch', request);
    const f = TestBed.createComponent(DocumentViewer);
    f.componentRef.setInput('source', 'https://api.test/doc');
    f.componentRef.setInput('fileName', 'file');
    f.componentRef.setInput('mimeType', mimeType);
    f.componentRef.setInput('link', 'https://app.test/company/deals/d1?doc=doc1');
    f.detectChanges();
    await new Promise((r) => setTimeout(r));
    f.detectChanges();
    return { f, c: f.componentInstance, el: f.nativeElement as HTMLElement, request };
  }
  const stubNavigator = (props: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(props))
      Object.defineProperty(window.navigator, k, { value: v, configurable: true });
  };
  it('previews a PDF fetched with the session and shares the file', async () => {
    const share = vi.fn(async (_: ShareData) => {});
    stubNavigator({ share, canShare: () => true });
    const { c, el, request } = await viewer('application/pdf');
    expect(request).toHaveBeenCalledWith('https://api.test/doc', { credentials: 'include' });
    expect(el.querySelector('iframe')?.getAttribute('src')).toMatch(/^blob:/);
    await c.share();
    expect(share.mock.calls[0][0].files?.[0].name).toBe('file');
  });
  it('offers download only for Word files and copies a sign-in link without file sharing', async () => {
    const writeText = vi.fn(async (_: string) => {});
    stubNavigator({ share: undefined, canShare: undefined, clipboard: { writeText } });
    const { c, el } = await viewer('application/msword');
    expect(el.querySelector('iframe')).toBeNull();
    expect(el.textContent).toContain('cannot be previewed');
    await c.share();
    expect(writeText).toHaveBeenCalledWith('https://app.test/company/deals/d1?doc=doc1');
    expect(c.note()).toContain('sign-in');
  });
});

describe('approving a contract', () => {
  const contract = {
    ...deal,
    status: 'contracted',
    approvalStatus: 'pending',
    version: 3,
    unitValueMinor: '500000000',
    developerCommissionBps: null,
    suggestedDeveloperCommissionBps: 250,
  };
  it('asks for the developer commission, pre-filled from the suggestion, and sends it', async () => {
    const { c, f, el, decide } = await setup({ id: 'd1' }, {}, contract);
    c.options.set({ leads: [], agents: [], projects: [], developers: [], canApprove: true } as any);
    f.detectChanges();
    expect(el.textContent).toContain('Developer commission (%)');
    expect(c.devPct).toBe('2.5');
    // 5,000,000 EGP at 2.5% = 125,000 EGP.
    expect(el.textContent).toContain('125,000');
    const approve = [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      b.textContent?.includes('Approve deal'),
    )!;
    const input = el.querySelector<HTMLInputElement>('input[aria-describedby="dev-pct-hint"]')!;
    const type = async (v: string) => {
      input.value = v;
      input.dispatchEvent(new Event('input'));
      await f.whenStable();
      f.detectChanges();
    };
    await type('');
    expect(approve.disabled).toBe(true);
    await c.decide('approved');
    expect(decide).not.toHaveBeenCalled();
    expect(c.error()).toContain('developer commission percentage');
    await type('3.25');
    expect(approve.disabled).toBe(false);
    await c.decide('approved');
    expect(decide).toHaveBeenCalledWith('d1', 3, 'approved', undefined, 325);
  });
  it('a reservation is approved without it', async () => {
    const { c, f, el } = await setup({ id: 'd1' }, {}, {
      ...contract,
      status: 'reservation',
    });
    c.options.set({ leads: [], agents: [], projects: [], developers: [], canApprove: true } as any);
    f.detectChanges();
    expect(el.textContent).not.toContain('Developer commission (%)');
  });
});

describe('developer commission in Money', () => {
  it('shows only the percentage to approvers, "Not set" when missing, and nothing to agents', async () => {
    const approved = { ...deal, status: 'contracted', unitValueMinor: '500000000', developerCommissionBps: 375 };
    let { el } = await setup({ id: 'd1' }, {}, approved);
    expect(el.textContent).toContain('Developer commission');
    expect(el.textContent).toContain('3.75%');
    // The percentage only, not the amount (5,000,000 × 3.75% = 187,500).
    expect(el.textContent).not.toContain('187,500');
    TestBed.resetTestingModule();
    ({ el } = await setup({ id: 'd1' }, {}, { ...approved, developerCommissionBps: null }));
    expect(el.textContent).toContain('Not set');
    TestBed.resetTestingModule();
    ({ el } = await setup({ id: 'd1' }, {}, { ...deal }));
    expect(el.textContent).not.toContain('Developer commission');
  });
});

describe('deal from a cold call', () => {
  it('lists Pipeline cold calls in the client picker and saves with coldCallId', async () => {
    const { c, f, el } = await setup({});
    const api = TestBed.inject(BrokerageDealsApi) as any;
    api.leads = async () => [
      {
        id: 'cc1',
        name: 'Cold Client',
        phone: '+201000000009',
        ownerId: 'u',
        kind: 'cold_call',
        pipelineStatus: 'potential',
      },
      { id: 'l1', name: 'Lead Client', phone: '+201000000008', ownerId: 'u', kind: 'lead' },
    ];
    api.save = vi.fn(async () => ({ id: 'new' }));
    api.detail = vi.fn(async () => deal);
    c.newDeal();
    await new Promise((r) => setTimeout(r));
    f.detectChanges();
    const rows = [...el.querySelectorAll('.nd-li')].map((x) =>
      x.textContent?.replace(/\s+/g, ' ').trim(),
    );
    expect(rows.length).toBe(2);
    expect(rows[0]).toContain('Cold call');
    expect(rows[0]).toContain('Potential');
    expect(rows[1]).not.toContain('Cold call');
    c.pickLead('cc1');
    expect(c.pickedColdCall()).toBe(true);
    await c.save();
    const body = api.save.mock.calls[0][0];
    expect(body.coldCallId).toBe('cc1');
    expect('leadId' in body).toBe(false);
    c.pickLead('l1');
    expect(c.pickedColdCall()).toBe(false);
    await c.save();
    expect(api.save.mock.calls[1][0].leadId).toBe('l1');
    expect(api.save.mock.calls[1][0].coldCallId).toBeUndefined();
  });
  it('shows the result screen with what happened, and maps save errors to their screens', async () => {
    const { c, f, el } = await setup({});
    const api = TestBed.inject(BrokerageDealsApi) as any;
    api.leads = async () => [
      { id: 'cc1', name: 'Cold Client', phone: '+201000000009', ownerId: 'u', kind: 'cold_call', pipelineStatus: 'potential' },
    ];
    api.detail = vi.fn(async () => deal);
    c.newDeal();
    await new Promise((r) => setTimeout(r));
    c.pickLead('cc1');
    c.step.set(5);
    api.save = vi.fn(async () => {
      throw new Error('Company storage limit reached');
    });
    await c.save();
    f.detectChanges();
    expect(c.serr()).toBe('storage');
    expect(el.querySelector('.nd-serr')?.textContent).toContain('Company storage is full');
    api.save = vi.fn(async () => {
      throw new Error('Choose an active lead');
    });
    await c.save();
    expect(c.serr()).toBe('archived');
    api.save = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    await c.save();
    expect(c.serr()).toBe('offline');
    api.save = vi.fn(async () => ({ ...deal, id: 'new', status: 'reservation', approvalStatus: 'approved' }));
    await c.save();
    f.detectChanges();
    expect(c.serr()).toBeNull();
    const text = el.querySelector('.nd-done')?.textContent ?? '';
    expect(text).toContain('Deal saved and approved');
    expect(text).toContain('Cold call became a lead');
    expect(text).toContain('Lead status → Reserved');
  });
});

describe('deals pager', () => {
  it('pages like the design: range, numbers with gaps, next cue, rows per page', async () => {
    const { c, f, el, list } = await setup({});
    c.total.set(312);
    c.rows.set(Array.from({ length: 25 }, (_, i) => ({ ...(c.rows()[0] as any), id: 'd' + i })));
    c.page.set(4);
    f.detectChanges();
    expect(el.querySelector('.pg-info')?.textContent).toContain('76–100 of 312');
    const nums = [...el.querySelectorAll('.pg-n, .pg-gap')].map((x) => x.textContent!.trim());
    expect(nums).toEqual(['1', '·', '3', '4', '5', '·', '13']);
    expect(el.querySelector('.pg-n[aria-current="page"]')?.textContent?.trim()).toBe('4');
    expect(el.querySelector('.pg-endcue')?.textContent).toContain('End of page 4 · 212 more deals');
    (el.querySelector('.pg-next') as HTMLButtonElement).click();
    await f.whenStable();
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: '5', limit: '25' }));
    (el.querySelector('.pg-per') as HTMLButtonElement).click();
    await f.whenStable();
    // 101st row stays on screen: 50 per page → page 3.
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: '3', limit: '50' }));
  });
});
