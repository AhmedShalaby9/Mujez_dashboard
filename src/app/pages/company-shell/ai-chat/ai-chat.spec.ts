import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { aiChatAvailable, AuthService, type User } from '../../../auth.service';
import { CompanyUiState } from '../company-ui-state';
import { AiChat, answerParts, daysAgo, type AiChatSummary } from './ai-chat';

const iso = (daysBack: number) => new Date(Date.now() - daysBack * 864e5).toISOString();
const summary = (id: string, daysBack: number, extra: Partial<AiChatSummary> = {}) => ({
  id,
  title: 'Chat ' + id,
  pinned: false,
  createdAt: iso(daysBack),
  updatedAt: iso(daysBack),
  firstQuestion: 'Question ' + id,
  questionCount: 1,
  areas: ['team'],
  ...extra,
});

afterEach(() => TestBed.resetTestingModule());
async function setup(chats: AiChatSummary[] = [], params: Record<string, string> = {}) {
  const query = new BehaviorSubject(convertToParamMap(params));
  const details: Record<string, unknown> = {};
  const request = vi.fn(async (path: string, body?: any) => {
    if (path === '/api/v1/ai-chat/conversations' && body === undefined) return chats;
    if (path === '/api/v1/ai-chat/usage') return { daily: 3, dailyLimit: 150 };
    if (path === '/api/v1/ai-chat/conversations' && body)
      return {
        conversationId: 'new',
        message: {
          id: 'a1',
          role: 'assistant',
          content: 'Answer.',
          visual: null,
          areas: ['sales'],
        },
      };
    if (path === '/api/v1/ai-chat/conversations/delete') return { deleted: body.ids.length };
    const id = path.split('/').pop()!;
    if (details[id]) return details[id];
    throw new Error('unexpected ' + path);
  });
  const navigate = vi.fn(async (_: unknown, extras: any) => {
    const qp = Object.fromEntries(
      Object.entries(extras.queryParams).filter(([, v]) => v !== null),
    ) as Record<string, string>;
    query.next(convertToParamMap(qp));
    return true;
  });
  TestBed.configureTestingModule({
    imports: [AiChat],
    providers: [
      { provide: CompanyUiState, useValue: { lang: signal('en'), dir: signal('ltr') } },
      {
        provide: AuthService,
        useValue: {
          request,
          user: signal({
            name: 'Youssef Ibrahim',
            role: 'company_owner',
            pool: 'company_admin',
            company: { name: { en: 'Nile Realty', ar: 'النيل' } },
          }),
        },
      },
      { provide: ActivatedRoute, useValue: { queryParamMap: query } },
      { provide: Router, useValue: { navigate } },
    ],
  });
  const f = TestBed.createComponent(AiChat);
  f.autoDetectChanges();
  await f.whenStable();
  await new Promise((r) => setTimeout(r));
  const el = f.nativeElement as HTMLElement;
  return { f, el, c: f.componentInstance, request, navigate, details };
}
const tick = () => new Promise((r) => setTimeout(r));

describe('Ask Mujez AI page', () => {
  it('has no floating button and opens on the empty state with suggestions and history', async () => {
    const { el } = await setup([summary('a', 0), summary('b', 40, { pinned: true })]);
    expect(el.querySelector('.ai-chat__fab')).toBeNull();
    expect(el.querySelector('.ai-empty h2')!.textContent).toContain('Hi Youssef');
    expect(el.querySelectorAll('.ai-sugg button').length).toBe(6);
    const groups = [...el.querySelectorAll('.ai-gl')].map((g) => g.textContent!.trim());
    expect(groups).toEqual(['Pinned', 'Today']);
    expect(el.querySelector('.ai-usel b')!.textContent).toContain('3 / 150');
  });
  it('the first question creates a chat, shows the answer and the data it used', async () => {
    const { el, c, request, navigate } = await setup();
    c.draft = 'Who sold the most?';
    await c.send();
    await tick();
    expect(request).toHaveBeenCalledWith(
      '/api/v1/ai-chat/conversations',
      expect.objectContaining({ message: 'Who sold the most?' }),
    );
    expect(navigate).toHaveBeenCalled();
    expect(el.querySelector('.ai-meb')!.textContent).toContain('Who sold the most?');
    expect(el.querySelector('.ai-p')!.textContent).toContain('Answer.');
    expect(el.querySelector('.ai-src')!.textContent).toContain('Sales');
  });
  it('an old chat shows a banner and asks the same question again in a new chat', async () => {
    const { el, c, request, details } = await setup([summary('old', 20)]);
    details['old'] = {
      ...summary('old', 20),
      messages: [
        { id: 'u', role: 'user', content: 'Who sold the most?', visual: null, createdAt: iso(20) },
        {
          id: 'r',
          role: 'assistant',
          content: 'Nour.',
          visual: null,
          areas: [],
          createdAt: iso(20),
        },
      ],
    };
    c.go({ c: 'old' });
    await tick();
    await tick();
    const banner = el.querySelector('.ai-old')!;
    expect(banner.textContent).toContain('20 days ago');
    banner.querySelector('button')!.click();
    await tick();
    expect(request).toHaveBeenCalledWith(
      '/api/v1/ai-chat/conversations',
      expect.objectContaining({ message: 'Who sold the most?' }),
    );
  });
  it('the history page filters by date and pinned, and deletes several chats after a confirm', async () => {
    const { el, c, request } = await setup(
      [summary('a', 0), summary('b', 3, { pinned: true }), summary('c', 45)],
      { view: 'history' },
    );
    expect(el.querySelectorAll('.ai-hrow').length).toBe(3);
    expect(el.querySelector('.ai-hrm em')).not.toBeNull(); // "Old data" on the 45-day chat
    c.period.set('7');
    await tick();
    expect(el.querySelectorAll('.ai-hrow').length).toBe(2);
    c.pinnedOnly.set(true);
    await tick();
    expect(el.querySelectorAll('.ai-hrow').length).toBe(1);
    c.pinnedOnly.set(false);
    c.period.set('all');
    c.toggleSelect('a');
    c.toggleSelect('c');
    await tick();
    const danger = () => el.querySelector<HTMLButtonElement>('.ai-selbar .danger')!;
    danger().click();
    await tick();
    expect(request).not.toHaveBeenCalledWith(
      '/api/v1/ai-chat/conversations/delete',
      expect.anything(),
    );
    danger().click();
    await tick();
    expect(request).toHaveBeenCalledWith('/api/v1/ai-chat/conversations/delete', {
      ids: ['a', 'c'],
    });
    expect(el.querySelectorAll('.ai-hrow').length).toBe(1);
  });
});

describe('AI chat helpers', () => {
  it('turns light markdown into paragraphs and lists', () => {
    expect(answerParts('**Top agents**\n- Nour: 5\n- Omar: 3\n\nGood month.')).toEqual([
      { kind: 'p', text: 'Top agents' },
      { kind: 'list', items: ['Nour: 5', 'Omar: 3'] },
      { kind: 'p', text: 'Good month.' },
    ]);
  });
  it('counts calendar days', () => {
    expect(daysAgo(new Date().toISOString())).toBe(0);
    expect(daysAgo(iso(3))).toBe(3);
  });
  it('is available to the owner and to sales admins, never to agents or workspaces', () => {
    const base = { company: { aiEnabled: true } } as unknown as User;
    expect(aiChatAvailable({ ...base, pool: 'company_admin', role: 'company_owner' })).toBe(true);
    expect(
      aiChatAvailable({
        ...base,
        pool: 'company_user',
        role: 'employee',
        roles: ['employee', 'sales_admin'],
      }),
    ).toBe(true);
    expect(
      aiChatAvailable({ ...base, pool: 'company_user', role: 'agent', roles: ['agent'] }),
    ).toBe(false);
    expect(
      aiChatAvailable({
        ...base,
        pool: 'company_admin',
        role: 'company_owner',
        workspace: {} as any,
      }),
    ).toBe(false);
    expect(
      aiChatAvailable({
        ...base,
        company: { aiEnabled: false } as any,
        pool: 'company_admin',
        role: 'company_owner',
      }),
    ).toBe(false);
  });
});
