import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, AuthService } from '../../../auth.service';
import { CompanyUiState } from '../company-ui-state';
import { AiAction, egyptPhone, type AiChatAction } from './ai-action';

const LEAD = '11111111-1111-4111-8111-111111111111';
const AGENT = '22222222-2222-4222-8222-222222222222';
afterEach(() => TestBed.resetTestingModule());
const tick = () => new Promise((r) => setTimeout(r));

async function setup(action: AiChatAction, handler: (path: string, body?: any) => any) {
  const request = vi.fn(async (path: string, body?: any) => {
    if (path === '/api/v1/leads/options')
      return {
        owners: [{ id: AGENT, name: 'Mahmoud Gamal' }],
        wantTypes: ['Apartment', 'Villa', 'Pent House'],
      };
    if (path === '/api/v1/tasks/options')
      return { assignees: [{ id: AGENT, name: 'Mahmoud Gamal' }] };
    if (path.endsWith('/action')) return { action: { ...action, ...body } };
    return handler(path, body);
  });
  TestBed.configureTestingModule({
    imports: [AiAction],
    providers: [
      provideRouter([]),
      { provide: CompanyUiState, useValue: { lang: signal('en') } },
      { provide: AuthService, useValue: { request } },
    ],
  });
  const f = TestBed.createComponent(AiAction);
  f.componentRef.setInput('action', action);
  f.componentRef.setInput('messageId', 'm1');
  const changed = vi.fn();
  f.componentInstance.changed.subscribe(changed);
  f.autoDetectChanges();
  await f.whenStable();
  await tick();
  return { f, c: f.componentInstance, el: f.nativeElement as HTMLElement, request, changed };
}
const base = {
  agentName: null,
  agentMatched: null,
  leadQuery: null,
  leadMatches: [],
  status: 'pending' as const,
};

describe('AI action form', () => {
  it('prefills a new lead, lists what is still required, then saves through the leads API', async () => {
    const { c, el, request, changed } = await setup(
      {
        ...base,
        kind: 'create_lead',
        values: { name: 'Ahmed Samir', phone: '+201011223344', ownerId: AGENT },
        agentName: 'Mahmoud Gamal',
        agentMatched: 'Mahmoud Gamal',
      },
      (path) => (path === '/api/v1/leads' ? { id: LEAD } : null),
    );
    expect(el.querySelector('.act__missing')!.textContent).toContain('Source');
    expect(el.querySelector<HTMLButtonElement>('.act__btn--go')!.disabled).toBe(true);
    c.want = 'Apartment';
    c.source = 'social';
    c.budgetEgp = 5000000;
    await c.confirm();
    expect(request).toHaveBeenCalledWith(
      '/api/v1/leads',
      expect.objectContaining({
        name: 'Ahmed Samir',
        phone: '+201011223344',
        want: 'Apartment',
        source: 'social',
        ownerId: AGENT,
        budgetMinor: '500000000',
      }),
    );
    expect(request).toHaveBeenCalledWith('/api/v1/ai-chat/messages/m1/action', {
      status: 'done',
      resultId: LEAD,
      resultLabel: 'Ahmed Samir',
    });
    expect(changed).toHaveBeenCalledWith(expect.objectContaining({ status: 'done' }));
  });
  it('assigns with the lead’s fresh version, and shows a permission error from the CRM', async () => {
    let denied = true;
    const { c, el, request } = await setup(
      {
        ...base,
        kind: 'assign_lead',
        values: { leadId: LEAD },
        leadQuery: 'Ahmed',
        leadMatches: [
          { id: LEAD, version: 1, name: 'Ahmed Samir', phone: '+20101', ownerName: null },
        ],
        agentName: 'Nobody',
      },
      (path) => {
        if (path === '/api/v1/leads/' + LEAD) return { id: LEAD, version: 4, name: 'Ahmed Samir' };
        if (path === '/api/v1/leads/bulk/assign') {
          if (denied) throw new ApiError(403, { message: 'Forbidden' });
          return { updated: 1 };
        }
        return null;
      },
    );
    expect(el.querySelector('.act__note')!.textContent).toContain('Nobody');
    c.ownerId = AGENT;
    await c.confirm();
    await tick();
    expect(el.querySelector('.act__error')!.textContent).toContain('permission');
    denied = false;
    await c.confirm();
    expect(request).toHaveBeenCalledWith(
      '/api/v1/leads/bulk/assign',
      expect.objectContaining({ items: [{ id: LEAD, version: 4 }], ownerId: AGENT }),
    );
  });
  it('a saved action shows the result instead of the form', async () => {
    const { el } = await setup(
      { ...base, kind: 'create_task', values: {}, status: 'done', resultLabel: 'Call Ahmed' },
      () => null,
    );
    expect(el.querySelector('.act__grid')).toBeNull();
    expect(el.querySelector('.act__result')!.textContent).toContain('Call Ahmed');
  });
  it('uses the +20 phone field and the unit-type list, keeping the AI wording as the comment', async () => {
    const { c, el } = await setup(
      {
        ...base,
        kind: 'create_lead',
        values: { name: 'Ahmed Samir', phone: '01011223344', want: '3BR apartment in New Cairo' },
      },
      () => null,
    );
    expect(c.phone).toBe('+201011223344');
    expect(el.querySelector('app-phone-input')).not.toBeNull();
    expect(c.want).toBe('Apartment');
    expect(c.comment).toContain('Looking for: 3BR apartment in New Cairo');
    expect(el.querySelector('.act__missing')!.textContent).not.toContain('want');
  });
  it('normalizes Egyptian numbers', () => {
    expect(egyptPhone('01011223344')).toBe('+201011223344');
    expect(egyptPhone('+20 101 122 3344')).toBe('+201011223344');
    expect(egyptPhone('201011223344')).toBe('+201011223344');
    expect(egyptPhone('')).toBe('');
  });
});
