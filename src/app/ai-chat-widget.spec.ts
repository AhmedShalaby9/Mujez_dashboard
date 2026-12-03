import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { AiChatWidget } from './ai-chat-widget';
import { CompanyUiState } from './pages/company-shell/company-ui-state';

afterEach(() => TestBed.resetTestingModule());
async function setup() {
  TestBed.configureTestingModule({
    imports: [AiChatWidget],
    providers: [{ provide: CompanyUiState, useValue: { lang: signal('en') } }],
  });
  const f = TestBed.createComponent(AiChatWidget);
  f.autoDetectChanges();
  await f.whenStable();
  const el = f.nativeElement as HTMLElement;
  return { f, el, c: f.componentInstance };
}
describe('AI chat widget', () => {
  it('starts closed and greets with a demo notice once opened, never calling an API', async () => {
    const { el, c } = await setup();
    expect(el.querySelector('.ai-chat__panel')).toBeNull();
    el.querySelector<HTMLButtonElement>('.ai-chat__fab')!.click();
    await new Promise((r) => setTimeout(r));
    expect(el.querySelector('.ai-chat__panel')).not.toBeNull();
    expect(c.messages().length).toBe(1);
    expect(c.messages()[0].text).toContain('Demo only');
  });
  it('echoes a canned reply after sending, without duplicating the greeting on reopen', async () => {
    const { el, c } = await setup();
    c.toggle(); // open: seeds the greeting
    c.toggle(); // close
    c.toggle(); // reopen: greeting must not be seeded twice
    await new Promise((r) => setTimeout(r));
    expect(c.messages().length).toBe(1);
    c.draft = 'Hello there';
    el.querySelector('form')!.dispatchEvent(new Event('submit'));
    await new Promise((r) => setTimeout(r));
    expect(c.draft).toBe('');
    expect(c.messages().at(-1)?.from).toBe('user');
    expect(c.thinking()).toBe(true);
    await new Promise((r) => setTimeout(r, 650));
    expect(c.thinking()).toBe(false);
    expect(c.messages().length).toBe(3);
    expect(c.messages().at(-1)?.from).toBe('bot');
  });
  it('ignores empty or whitespace-only input', async () => {
    const { c } = await setup();
    c.toggle();
    c.draft = '   ';
    c.send();
    expect(c.messages().length).toBe(1);
  });
});
