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
async function setup(params: Record<string, string>, query: Record<string, string> = {}) {
  const list = vi.fn(async () => ({ items: [deal], total: 1, summary: {} }));
  const detail = vi.fn(async () => deal);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, blob: async () => new Blob(['%PDF-']) })),
  );
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      {
        provide: AuthService,
        useValue: { user: signal({ id: 'u', scope: 'company', company: { type: 'brokerage' } }) },
      },
      {
        provide: BrokerageDealsApi,
        useValue: {
          options: async () => ({ leads: [], agents: [], projects: [], developers: [] }),
          leads: async () => [],
          list,
          detail,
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
  return { f, c: f.componentInstance, el: f.nativeElement as HTMLElement, navigate, list, detail };
}

describe('deal page', () => {
  it('opens a list row on its own page', async () => {
    const { el, navigate } = await setup({});
    el.querySelector<HTMLButtonElement>('.deal-row')!.click();
    expect(navigate).toHaveBeenCalledWith(['/company/deals', 'd1']);
  });
  it('shows one deal as a page and opens documents in the viewer', async () => {
    const { el, f, list } = await setup({ id: 'd1' });
    expect(list).not.toHaveBeenCalled();
    expect(el.querySelector('.overlay')).toBeNull();
    expect(el.querySelector('.deal-sheet')?.textContent).toContain('U-1');
    el.querySelector<HTMLButtonElement>('.deal-doc .doc-link')!.click();
    f.detectChanges();
    expect(el.querySelector('app-document-viewer')?.textContent).toContain('form.pdf');
  });
  it('opens a linked document directly', async () => {
    const { c } = await setup({ id: 'd1' }, { doc: 'doc1' });
    expect(c.viewing()?.id).toBe('doc1');
    expect(c.documentLink('d1', 'doc1')).toContain('/company/deals/d1?doc=doc1');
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
