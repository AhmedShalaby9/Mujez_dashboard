import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormsModule } from '@angular/forms';
import { afterEach } from 'vitest';
import { PersonPicker } from './shared/person-picker';
import { CompanyUiState } from './pages/company-shell/company-ui-state';

@Component({
  imports: [FormsModule, PersonPicker],
  template: `<app-person-picker
    [(ngModel)]="owner"
    [people]="people"
    [choices]="[{ id: '', name: 'Unassigned' }]"
    [disabled]="locked()"
  />`,
})
class Host {
  owner = 'b';
  locked = signal(false);
  people = [
    { id: 'a', name: 'Adel Samir' },
    { id: 'b', name: 'Sara Magdy', hint: '4 leads' },
    { id: 'c', name: 'Salma Nour' },
  ];
}
afterEach(() => TestBed.resetTestingModule());
async function setup() {
  TestBed.configureTestingModule({
    providers: [{ provide: CompanyUiState, useValue: { lang: signal('en'), dir: signal('ltr') } }],
  });
  const f = TestBed.createComponent(Host);
  f.autoDetectChanges();
  await f.whenStable();
  await new Promise((r) => setTimeout(r));
  await f.whenStable();
  const el = f.nativeElement as HTMLElement;
  const toggle = () => el.querySelector<HTMLButtonElement>('.pp__toggle')!;
  const items = () => [...el.querySelectorAll<HTMLButtonElement>('.pp__item')];
  return { f, el, toggle, items, host: f.componentInstance };
}

describe('person picker', () => {
  it('shows the chosen person and searches by name', async () => {
    const { el, toggle, items, f } = await setup();
    expect(toggle().textContent).toContain('Sara Magdy');
    toggle().click();
    await f.whenStable();
    expect(items().map((b) => b.textContent!.trim())).toEqual([
      'Unassigned',
      'Adel Samir',
      'Sara Magdy4 leads',
      'Salma Nour',
    ]);
    const input = el.querySelector<HTMLInputElement>('.pp__search input')!;
    input.value = 'sa';
    input.dispatchEvent(new Event('input'));
    await f.whenStable();
    // Fixed choices hide while searching; the name matches anywhere.
    expect(items().map((b) => b.querySelector('.pp__name')!.textContent)).toEqual([
      'Adel Samir',
      'Sara Magdy',
      'Salma Nour',
    ]);
  });
  it('writes the choice back to the model, by click or keyboard', async () => {
    const { el, toggle, items, host, f } = await setup();
    toggle().click();
    await f.whenStable();
    items()[1].click();
    await f.whenStable();
    expect(host.owner).toBe('a');
    expect(el.querySelector('.pp__panel')).toBeNull();
    toggle().click();
    await f.whenStable();
    const input = el.querySelector<HTMLInputElement>('.pp__search input')!;
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await f.whenStable();
    expect(host.owner).toBe('');
    expect(toggle().textContent).toContain('Unassigned');
  });
  it('stays closed when disabled and closes on an outside click', async () => {
    const { el, toggle, host, f } = await setup();
    toggle().click();
    await f.whenStable();
    document.body.click();
    await f.whenStable();
    expect(el.querySelector('.pp__panel')).toBeNull();
    host.locked.set(true);
    await f.whenStable();
    expect(toggle().disabled).toBe(true);
    toggle().click();
    await f.whenStable();
    expect(el.querySelector('.pp__panel')).toBeNull();
  });
});
