import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { vi, afterEach } from 'vitest';
import { Office } from './pages/company-shell/office/office';
import { AuthService } from './auth.service';
import { CompanyUiState } from './pages/company-shell/company-ui-state';
import { RUNTIME_CONFIG } from './runtime-config';

const property = {
  id: 'p1',
  code: 'OP-1',
  title: 'A-12',
  status: 'available',
  responsible: { name: 'Sales' },
  createdBy: { name: 'Sales' },
  data: {
    description: 'Nice flat',
    ownerName: 'Secret Owner',
    ownerPhones: ['+201000000000'],
    photos: ['https://api.test/api/v1/office/media/1', 'https://api.test/api/v1/office/media/2'],
    purpose: 'rent',
  },
};
afterEach(() => {
  TestBed.resetTestingModule();
  vi.restoreAllMocks();
});
async function setup(params: Record<string, string>, query: Record<string, string> = {}) {
  const request = vi.fn(async (path: string, _body?: unknown): Promise<any> => {
    if (path.endsWith('/share')) return { path: '/api/v1/shared/properties/c.t' };
    if (path.endsWith('/properties/p1')) return property;
    return { items: [], total: 0, staff: [], cities: [] };
  });
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      {
        provide: AuthService,
        useValue: { user: signal({ id: 'u', permissions: ['units.read'] }), request },
      },
      { provide: CompanyUiState, useValue: { lang: signal('en'), dir: signal('ltr') } },
      { provide: RUNTIME_CONFIG, useValue: { apiUrl: 'https://api.test' } },
      {
        provide: ActivatedRoute,
        useValue: {
          snapshot: {
            data: { officeView: 'properties' },
            params,
            queryParamMap: convertToParamMap(query),
          },
          queryParamMap: of(convertToParamMap(query)),
        },
      },
    ],
  });
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const f = TestBed.createComponent(Office);
  await f.whenStable();
  f.detectChanges();
  return { f, c: f.componentInstance, request, navigate, el: f.nativeElement as HTMLElement };
}

describe('office property page', () => {
  it('shows the property as a page with its photos, without a drawer or the list', async () => {
    const { el, request, f } = await setup({ id: 'p1' });
    expect(el.querySelector('.office-sheet')?.textContent).toContain('Nice flat');
    expect(el.textContent).toContain('Secret Owner');
    expect(el.textContent).toContain('+201000000000');
    expect(el.querySelector('.drawer')).toBeNull();
    expect(el.querySelector('.office-property-grid')).toBeNull();
    expect(request.mock.calls.some(([p]) => p.includes('/properties?'))).toBe(false);
    el.querySelectorAll<HTMLButtonElement>('.office-sheet__thumbs button')[1].click();
    f.detectChanges();
    expect(el.querySelector('.office-sheet__photo img')?.getAttribute('src')).toContain('/media/2');
  });
  it('sends older ?propertyId links and card clicks to the page', async () => {
    const { navigate, c } = await setup({}, { propertyId: 'p1' });
    expect(navigate).toHaveBeenCalledWith(['/company/office/properties', 'p1']);
    c.showProperty('p2');
    expect(navigate).toHaveBeenLastCalledWith(['/company/office/properties', 'p2']);
  });
  it('opens WhatsApp with the description and the public page link only', async () => {
    const tab = { opener: 1 as unknown, location: { href: '' }, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    const { c } = await setup({ id: 'p1' });
    await c.shareProperty(property);
    expect(tab.opener).toBeNull();
    expect(decodeURIComponent(tab.location.href)).toBe(
      'https://wa.me/?text=Nice flat\n\nhttps://api.test/api/v1/shared/properties/c.t',
    );
  });
  it('shares from a list card, only while the property is offered', async () => {
    const tab = { opener: 1 as unknown, location: { href: '' }, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    const { c, f, el } = await setup({});
    c.rows.set([property, { ...property, id: 'p2', status: 'sold' }]);
    f.detectChanges();
    const buttons = el.querySelectorAll<HTMLButtonElement>('.office-property .office-whatsapp');
    expect(buttons.length).toBe(1);
    buttons[0].click();
    await f.whenStable();
    expect(decodeURIComponent(tab.location.href)).toContain('/api/v1/shared/properties/c.t');
  });
  it('offers a link to tap when the new tab is blocked', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    const { c, f, el } = await setup({ id: 'p1' });
    await c.shareProperty(property);
    f.detectChanges();
    expect(el.textContent).toContain('Open WhatsApp');
  });
});
