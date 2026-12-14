import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { describe, expect, it } from 'vitest';
import { Leads } from './pages/company-shell/leads/leads';
import { AuthService } from './auth.service';
import { SalesApi } from './sales-api.service';
import { RUNTIME_CONFIG } from './runtime-config';

const lead = (id: string, project: any) => ({
  id,
  reference: 'L-' + id,
  name: { en: 'Buyer ' + id, ar: 'مشتري ' + id },
  phone: '+20101234567' + id.length,
  segment: 'res',
  want: { en: 'Apartment', ar: 'شقة' },
  budgetMinor: '125050',
  currency: 'EGP',
  source: 'manual',
  owner: { id: 'owner', name: 'Actual Owner' },
  stage: 'new',
  score: null,
  version: 1,
  archivedAt: null,
  createdAt: '2026-10-29T10:00:00Z',
  updatedAt: '2026-10-29T10:00:00Z',
  sample: false,
  opportunity: null,
  project,
});

describe('Leads list', () => {
  it('shows a Project column right after Wants, and a dash when there is none', async () => {
    const api = {
      get: async (path: string) => {
        if (path === 'leads')
          return {
            items: [
              lead('a', { id: 'p1', name: { en: 'Mivida Gardens', ar: 'ميفيدا جاردنز' } }),
              lead('b', null),
            ],
            total: 2,
          };
        if (path === 'leads/options') return { owners: [] };
        return { items: [], total: 0 };
      },
      write: async () => ({}),
    };
    await TestBed.configureTestingModule({
      imports: [Leads],
      providers: [
        { provide: SalesApi, useValue: api },
        {
          provide: AuthService,
          useValue: { user: signal({ id: 'owner', permissions: ['leads.read', 'leads.manage'] }) },
        },
        { provide: RUNTIME_CONFIG, useValue: { apiUrl: 'https://api.example.test' } },
      ],
    }).compileComponents();
    const f = TestBed.createComponent(Leads);
    await f.whenStable();
    f.detectChanges();
    const heads = [...f.nativeElement.querySelectorAll('thead th')].map((th: any) =>
      th.textContent.trim(),
    );
    expect(heads.indexOf('Project')).toBe(heads.indexOf('Wants') + 1);
    const cells = [...f.nativeElement.querySelectorAll('td.project-cell')].map((td: any) =>
      td.textContent.trim(),
    );
    expect(cells).toEqual(['Mivida Gardens', '—']);
  });
});
