import { Component, forwardRef, Input } from '@angular/core';
import { ControlValueAccessor, FormsModule, NG_VALUE_ACCESSOR } from '@angular/forms';
import { COUNTRIES, Country, flag, splitPhone } from './shared/countries';
/** Phone input with a country-code picker (Egypt by default). Stores/emits the
 * full international value "+<code><number>" via ControlValueAccessor, so
 * callers bind [(ngModel)] to the full phone string. No length rule: numbers
 * differ by country. */
@Component({
  selector: 'app-phone-input',
  standalone: true,
  imports: [FormsModule],
  template: `
    <span class="phone20" dir="ltr">
      <select
        class="cc"
        [ngModel]="country.iso"
        (ngModelChange)="onCountry($event)"
        [disabled]="disabled"
        [attr.aria-label]="'Country code'"
      >
        @for (c of countries; track c.iso) {
          <option [value]="c.iso">{{ flag(c.iso) }} {{ c.name }} +{{ c.dial }}</option>
        }
      </select>
      <span class="dial" aria-hidden="true">{{ flag(country.iso) }} +{{ country.dial }}</span
      ><input
        type="tel"
        inputmode="tel"
        autocomplete="tel-national"
        [ngModel]="local"
        (ngModelChange)="onLocalChange($event)"
        (blur)="onTouched()"
        [placeholder]="placeholder"
        [attr.aria-label]="ariaLabel || null"
        [disabled]="disabled"
    /></span>
  `,
  styles: `
    :host {
      display: block;
    }
    .phone20 {
      position: relative;
      display: flex;
      align-items: center;
      border: 1px solid var(--border-input);
      border-radius: var(--r-control);
      background: var(--surface);
      overflow: hidden;
    }
    .phone20:focus-within {
      outline: 2px solid var(--ink);
      outline-offset: 1px;
    }
    /* The native select sits invisibly over the compact "flag +code" label,
       so the full country list opens on click while the box stays narrow. */
    .cc {
      position: absolute;
      inset: 0 auto 0 0;
      width: 96px;
      opacity: 0;
      cursor: pointer;
      z-index: 1;
    }
    .dial {
      flex: 0 0 auto;
      width: 96px;
      box-sizing: border-box;
      padding: 0 8px;
      font-weight: 600;
      white-space: nowrap;
      color: var(--ink-muted);
      border-inline-end: 1px solid var(--border-card-alt);
    }
    .dial::after {
      content: ' ▾';
      font-size: 10px;
    }
    .phone20 input {
      border: 0;
      border-radius: 0;
      min-width: 0;
      flex: 1;
      direction: ltr;
      text-align: left;
      min-height: 36px;
      padding: 0 10px;
      font: inherit;
    }
  `,
  providers: [
    { provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => PhoneInput), multi: true },
  ],
})
export class PhoneInput implements ControlValueAccessor {
  @Input() placeholder = 'xxx xxx xxxx';
  @Input() ariaLabel = '';
  readonly countries = COUNTRIES;
  readonly flag = flag;
  country: Country = COUNTRIES[0];
  local = '';
  disabled = false;
  onChange: (value: string) => void = () => {};
  onTouched: () => void = () => {};
  writeValue(value: string | null): void {
    if (!value) {
      this.local = '';
      return;
    }
    const s = splitPhone(value, this.country.iso);
    this.country = s.country;
    this.local = s.local;
  }
  registerOnChange(fn: (value: string) => void): void {
    this.onChange = fn;
  }
  registerOnTouched(fn: (value: string) => void): void {
    this.onTouched = fn as any;
  }
  setDisabledState(isDisabled: boolean): void {
    this.disabled = isDisabled;
  }
  onCountry(iso: string) {
    this.country = COUNTRIES.find((c) => c.iso === iso) ?? COUNTRIES[0];
    this.emit();
  }
  onLocalChange(value: string) {
    this.local = value;
    // Someone pasting a full "+44…" number: take its country from it.
    if (/^\s*(\+|00)/.test(value)) {
      const s = splitPhone(value.trim().replace(/^00/, '+'), this.country.iso);
      this.country = s.country;
      this.local = s.local;
    }
    this.emit();
  }
  private emit() {
    // Digits only; a leading trunk 0 (e.g. Egyptian "010…") is dropped.
    const digits = this.local.replace(/\D/g, '').replace(/^0+/, '');
    this.onChange(digits ? '+' + this.country.dial + digits : '');
  }
}
