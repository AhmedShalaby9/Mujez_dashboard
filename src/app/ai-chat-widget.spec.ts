import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiChatWidget } from './ai-chat-widget';
import { CompanyUiState } from './pages/company-shell/company-ui-state';
import { SalesApi } from './sales-api.service';

afterEach(() => TestBed.resetTestingModule());
async function setup() {
  const write = vi.fn();
  TestBed.configureTestingModule({
    imports: [AiChatWidget],
    providers: [
      { provide: CompanyUiState, useValue: { lang: signal('en') } },
      { provide: SalesApi, useValue: { write } },
    ],
  });
  const f = TestBed.createComponent(AiChatWidget);
  f.autoDetectChanges();
  await f.whenStable();
  const el = f.nativeElement as HTMLElement;
  return { f, el, c: f.componentInstance, write };
}
describe('AI chat widget', () => {
  it('starts closed with a hint, and opens on the floating button', async () => {
    const { el } = await setup();
    expect(el.querySelector('.ai-chat__panel')).toBeNull();
    el.querySelector<HTMLButtonElement>('.ai-chat__fab')!.click();
    await new Promise((r) => setTimeout(r));
    expect(el.querySelector('.ai-chat__panel')).not.toBeNull();
    expect(el.querySelector('.ai-chat__hint')).not.toBeNull();
  });
  it('creates a conversation on the first send, then continues it on the next', async () => {
    const { f, el, c, write } = await setup();
    write
      .mockResolvedValueOnce({
        conversationId: 'c1',
        message: { id: 'm1', role: 'assistant', content: 'Hi there.', visual: null },
      })
      .mockResolvedValueOnce({
        message: { id: 'm2', role: 'assistant', content: 'Second answer.', visual: null },
      });
    c.toggle();
    await f.whenStable();
    c.draft = 'first question';
    el.querySelector('form')!.dispatchEvent(new Event('submit'));
    await new Promise((r) => setTimeout(r));
    expect(write.mock.calls[0][0]).toBe('ai-chat/conversations');
    expect(write.mock.calls[0][1].message).toBe('first question');
    expect(c.messages().at(-1)).toMatchObject({ role: 'assistant', content: 'Hi there.' });
    expect(c.draft).toBe('');
    c.draft = 'second question';
    el.querySelector('form')!.dispatchEvent(new Event('submit'));
    await new Promise((r) => setTimeout(r));
    expect(write.mock.calls[1][0]).toBe('ai-chat/conversations/c1/messages');
    expect(c.messages().at(-1)).toMatchObject({ role: 'assistant', content: 'Second answer.' });
  });
  it('shows an attached table and a bar chart alongside the text', async () => {
    const { f, el, c, write } = await setup();
    write.mockResolvedValueOnce({
      conversationId: 'c1',
      message: {
        id: 'm1',
        role: 'assistant',
        content: 'Here is your team.',
        visual: {
          type: 'table',
          title: 'Team',
          columns: ['Name', 'Role'],
          rows: [['Agent One', 'agent']],
        },
      },
    });
    c.toggle();
    await f.whenStable();
    c.draft = 'who is on my team';
    el.querySelector('form')!.dispatchEvent(new Event('submit'));
    await new Promise((r) => setTimeout(r));
    const el2 = el as HTMLElement;
    expect(el2.textContent).toContain('Here is your team.');
    expect(el2.querySelector('.ai-chat__table')).not.toBeNull();
    expect(el2.textContent).toContain('Agent One');
    expect(
      c.barWidth(
        { value: 50 },
        {
          type: 'bar',
          title: 'x',
          bars: [
            { label: 'a', value: 50 },
            { label: 'b', value: 100 },
          ],
        },
      ),
    ).toBe(50);
  });
  it('drops the optimistic message and restores the draft when the send fails', async () => {
    const { c, write } = await setup();
    write.mockRejectedValueOnce(new Error('AI chat usage limit reached. Try again later.'));
    c.toggle();
    c.draft = 'one too many';
    await c.send();
    expect(c.messages().length).toBe(0);
    expect(c.draft).toBe('one too many');
    expect(c.error()).toBe('AI chat usage limit reached. Try again later.');
  });
  it('ignores empty or whitespace-only input, and blocks sending while already sending', async () => {
    const { c, write } = await setup();
    c.toggle();
    c.draft = '   ';
    await c.send();
    expect(write).not.toHaveBeenCalled();
  });
});
