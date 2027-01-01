import { TestBed } from '@angular/core/testing';
import { Component, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DateTimePicker, type PickerMode } from './shared/date-time-picker';

@Component({
  imports: [DateTimePicker, FormsModule],
  template: `<app-date-time-picker [mode]="mode()" [lang]="lang()" label="Due" [(ngModel)]="value" />`,
})
class Host {
  readonly mode = signal<PickerMode>('date');
  readonly lang = signal<'en' | 'ar'>('en');
  value = '';
}

async function setup(mode: PickerMode, value: string, lang: 'en' | 'ar' = 'en') {
  await TestBed.configureTestingModule({ imports: [Host] }).compileComponents();
  const f = TestBed.createComponent(Host);
  f.componentInstance.mode.set(mode);
  f.componentInstance.lang.set(lang);
  f.componentInstance.value = value;
  f.detectChanges();
  await f.whenStable();
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  const p = f.debugElement.children[0].componentInstance as DateTimePicker;
  const open = () => {
    (el.querySelector('.pk-field') as HTMLButtonElement).click();
    f.detectChanges();
  };
  return { f, el, p, open };
}

describe('date time picker', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // Friday 1 Jan 2027, 10:50 in Cairo (UTC+2).
    vi.setSystemTime(new Date('2027-01-01T08:50:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('shows the date and how far it is, and picks a day with the chips', async () => {
    const { f, el, p, open } = await setup('date', '2027-01-03');
    expect(el.querySelector('.pk-fv b')?.textContent).toContain('Sunday, 3 January 2027');
    expect(el.querySelector('.pk-fv small')?.textContent).toContain('In 2 days');
    open();
    expect(el.querySelector('.pk-hl')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('In 2 days');
    expect(el.querySelectorAll('.pk-dots i').length).toBe(3);
    // The week starts on Saturday; 1 Jan 2027 is a Friday, so six December days lead.
    expect(el.querySelectorAll('.pk-wd')[0].textContent).toBe('Sa');
    const cells = [...el.querySelectorAll('.pk-d')];
    expect(cells[0].getAttribute('aria-disabled')).toBe('true');
    expect(cells[6].getAttribute('data-st')).toBe('today');
    expect(cells[7].getAttribute('data-trail')).toBe('mid');
    expect(cells[8].getAttribute('aria-selected')).toBe('true');
    const chip = [...el.querySelectorAll<HTMLButtonElement>('.pk-chip')].find((c) => c.textContent?.includes('Next week'))!;
    chip.click();
    f.detectChanges();
    (el.querySelector('.pk-set') as HTMLButtonElement).click();
    f.detectChanges();
    await f.whenStable();
    expect(f.componentInstance.value).toBe('2027-01-08');
    expect(p.open()).toBe(false);
  });

  it('counts in Arabic with singular, dual and plural forms', async () => {
    const { p } = await setup('date', '', 'ar');
    expect(p.relDay(2).join('')).toBe('بعد يومين');
    expect(p.relDay(3).join('')).toBe('بعد ٣ أيام');
    expect(p.relDay(11).join('')).toBe('بعد ١١ يوم');
    expect(p.relDay(1).join('')).toBe('بكرة');
    expect(p.relMin(220).join('')).toBe('بعد ٣ ساعات و٤٠ دقيقة');
  });

  it('date + time: says the gap, blocks a time that has passed', async () => {
    const { f, el, p, open } = await setup('datetime', '2027-01-01T14:30');
    expect(el.querySelector('.pk-fv small')?.textContent).toContain('In 3 h 40 min');
    open();
    expect(p.pastBlock()).toBe(false);
    // 9 AM today has passed; the 9 o'clock cell is struck out.
    p.h.set(9);
    f.detectChanges();
    expect(p.pastBlock()).toBe(true);
    expect(el.querySelector('.pk-hero')?.getAttribute('data-tone')).toBe('past');
    expect(el.querySelector('.pk-set')?.getAttribute('aria-disabled')).toBe('true');
    const nine = [...el.querySelectorAll('.pk-t')].find((c) => c.textContent?.trim() === '9')!;
    expect(nine.getAttribute('aria-disabled')).toBe('true');
    p.confirm();
    expect(f.componentInstance.value).toBe('2027-01-01T14:30');
    // Tomorrow 10 AM is fine.
    const chip = [...el.querySelectorAll<HTMLButtonElement>('.pk-chip')].find((c) => c.textContent?.includes('Tomorrow 10 AM'))!;
    chip.click();
    f.detectChanges();
    p.confirm();
    f.detectChanges();
    await f.whenStable();
    expect(f.componentInstance.value).toBe('2027-01-02T10:00');
  });

  it('time only: tap the hour, then the minutes', async () => {
    const { f, el, p, open } = await setup('time', '');
    open();
    expect(el.querySelector('.pk-grid')).toBeNull();
    const cell = (t: string) => [...el.querySelectorAll<HTMLButtonElement>('.pk-t')].find((c) => c.textContent?.trim() === t)!;
    cell('4').click();
    f.detectChanges();
    expect(p.seg()).toBe('m');
    cell('15').click();
    (el.querySelector('.pk-ap button[role=radio]:last-child') as HTMLButtonElement).click();
    f.detectChanges();
    p.confirm();
    f.detectChanges();
    await f.whenStable();
    expect(f.componentInstance.value).toBe('16:15');
    expect(el.querySelector('.pk-fv b')?.textContent).toContain('4:15 PM');
  });
});
