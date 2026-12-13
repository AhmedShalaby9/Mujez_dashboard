import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { Reports } from './reports';
import { CompanyInsightsApi, type CompanyReport } from '../../../company-insights-api.service';
import { AuthService } from '../../../auth.service';

const report: CompanyReport = {
  asOf: '2026-12-13T00:00:00.000Z',
  from: '2026-12-01',
  to: '2026-12-13',
  timeZone: 'Africa/Cairo',
  volume: [{ month: '2026-12', deals: 2, valueMinor: '1000000' }],
  funnel: [{ key: 'won', count: 2 }],
  funnelKind: 'stage',
  sources: [{ key: 'website', leads: 3, won: 2, conversion: 66.7 }],
  owners: [{ id: 'u1', name: 'Real agent', leads: 3, deals: 2, saleValueMinor: '1000000' }],
  summary: {
    leads: 3,
    signedSales: 2,
    signedSaleValueMinor: '1000000',
    recordedPaidCommissionMinor: null,
  },
  coldCalls: null,
};

async function setup(canExport = true) {
  const api = {
    get: vi.fn(async () => report),
    exportReportPdf: vi.fn(async () => ({
      fileName: 'mujez-report-2026-12-01-2026-12-13.pdf',
      content: btoa('%PDF-1.4 fixture'),
    })),
    exportReport: vi.fn(async () => ({
      fileName: 'mujez-report-2026-12-01-2026-12-13.csv',
      content: 'csv',
    })),
    money: (v: string | null) => (v === null ? '—' : 'EGP ' + v),
  };
  await TestBed.configureTestingModule({
    imports: [Reports],
    providers: [
      { provide: CompanyInsightsApi, useValue: api },
      {
        provide: AuthService,
        useValue: { user: () => ({ permissions: canExport ? ['reports.export'] : [] }) },
      },
    ],
  }).compileComponents();
  const f = TestBed.createComponent(Reports);
  await f.whenStable();
  f.detectChanges();
  return { f, c: f.componentInstance, api };
}

describe('Reports PDF export', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });
  it('downloads the server-rendered PDF as a blob with the server file name', async () => {
    const { c, api } = await setup();
    let blobArg: Blob | undefined;
    (URL as any).createObjectURL = vi.fn((b: Blob) => {
      blobArg = b;
      return 'blob:pdf';
    });
    (URL as any).revokeObjectURL = vi.fn();
    const clicked: string[] = [];
    const realCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = realCreate(tag);
      if (tag === 'a') el.click = () => clicked.push((el as HTMLAnchorElement).download);
      return el;
    });
    await c.exportPdf();
    expect(api.exportReportPdf).toHaveBeenCalledWith('quarter', 'en', undefined);
    expect(blobArg?.type).toBe('application/pdf');
    expect(clicked).toEqual(['mujez-report-2026-12-01-2026-12-13.pdf']);
    expect(c.error()).toBe('');
    expect(c.exportingPdf()).toBe(false);
  });
  it('does nothing without reports.export permission', async () => {
    const { c, api } = await setup(false);
    await c.exportPdf();
    expect(api.exportReportPdf).not.toHaveBeenCalled();
  });
});
