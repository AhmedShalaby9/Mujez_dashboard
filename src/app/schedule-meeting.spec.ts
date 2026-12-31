import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { vi } from 'vitest';
import { Calendar } from './pages/company-shell/calendar/calendar';
import { CalendarApi } from './calendar-api.service';
import { AuthService } from './auth.service';

describe('Schedule from a lead', () => {
  it('opens a new meeting in the calendar with the lead picked', async () => {
    const navigate = vi.fn(async () => true);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: CalendarApi,
          useValue: {
            list: async () => ({ items: [] }),
            options: async () => ({ owners: [], contacts: [], leads: [] }),
          },
        },
        {
          provide: AuthService,
          useValue: {
            user: signal({ id: 'u', permissions: ['calendar.read', 'calendar.manage', 'leads.read'] }),
            request: async () => ({ id: 'lead-9', reference: 'L-9', name: { en: 'Ahmed Gamal', ar: 'أحمد جمال' } }),
          },
        },
        { provide: Router, useValue: { navigate, navigateByUrl: navigate, createUrlTree: () => ({}), serializeUrl: () => '' } },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { queryParamMap: convertToParamMap({ new: 'meeting', leadId: 'lead-9' }) } },
        },
      ],
    });
    const c = TestBed.runInInjectionContext(() => new Calendar());
    await vi.waitFor(() => expect(c.newOpen()).toBe(true));
    expect(c.draft.type).toBe('meeting');
    expect(c.draft.leadId).toBe('lead-9');
    expect(c.draft.title).toBe('Meeting · Ahmed Gamal');
    expect(c.leadOptions()[0].id).toBe('lead-9');
  });
});
