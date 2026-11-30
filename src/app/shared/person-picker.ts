import {
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  computed,
  effect,
  forwardRef,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { type ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { CompanyUiState } from '../pages/company-shell/company-ui-state';

export interface PickerPerson {
  id: string;
  name: string;
  /** Shown at the end of the row, e.g. "12 leads". */
  hint?: string;
}

/** The app's way to choose a salesperson: a button that opens a searchable
 * list. Works with ngModel like a select. `choices` are fixed rows shown
 * above the people, such as "Unassigned" or "Everyone". */
@Component({
  selector: 'app-person-picker',
  templateUrl: './person-picker.html',
  styleUrl: './person-picker.scss',
  providers: [
    { provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => PersonPicker), multi: true },
  ],
  host: { class: 'person-picker' },
})
export class PersonPicker implements ControlValueAccessor, OnDestroy {
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly ui = inject(CompanyUiState, { optional: true });
  readonly people = input<readonly PickerPerson[] | null | undefined>([]);
  readonly choices = input<readonly PickerPerson[]>([]);
  /** Shown when nothing matches the value. */
  readonly placeholder = input('');
  readonly ariaLabel = input('');
  readonly disabledInput = input(false, { alias: 'disabled' });
  /** "pill" for toolbars, "field" for forms. */
  readonly look = input<'field' | 'pill'>('field');

  readonly value = signal('');
  readonly open = signal(false);
  readonly query = signal('');
  readonly active = signal(0);
  readonly panel = signal<{ top: number; left: number; width: number; up: boolean } | null>(null);
  private readonly formDisabled = signal(false);
  readonly disabled = computed(() => this.disabledInput() || this.formDisabled());
  private readonly searchEl = viewChild<ElementRef<HTMLInputElement>>('search');
  private readonly panelEl = viewChild<ElementRef<HTMLElement>>('panel');
  /** Scrolling a dialog or the page moves the button, so follow it. */
  private readonly follow = () => this.reposition();
  constructor() {
    // The list opens in the browser's top layer, above dialogs and outside
    // their scrolling and transforms, so nothing clips or shifts it.
    effect(() => {
      const el = this.panelEl()?.nativeElement as
        (HTMLElement & { showPopover?: () => void }) | undefined;
      if (!el) return;
      try {
        if (!el.matches(':popover-open')) el.showPopover?.();
      } catch {
        /* older browsers keep it as a fixed element */
      }
      this.searchEl()?.nativeElement.focus({ preventScroll: true });
    });
    window.addEventListener('scroll', this.follow, true);
  }
  ngOnDestroy() {
    window.removeEventListener('scroll', this.follow, true);
  }
  private onChange: (v: string) => void = () => {};
  private onTouched: () => void = () => {};

  readonly ar = computed(() => this.ui?.lang() === 'ar');
  t(en: string, ar: string) {
    return this.ar() ? ar : en;
  }
  readonly rows = computed(() => {
    const q = this.query().trim().toLowerCase();
    const people = (this.people() ?? []).filter((p) => !q || p.name.toLowerCase().includes(q));
    return [...(q ? [] : this.choices()), ...people];
  });
  readonly label = computed(() => {
    const v = this.value();
    const found = [...this.choices(), ...(this.people() ?? [])].find((p) => p.id === v);
    return found?.name ?? (this.placeholder() || this.t('Choose a person', 'اختر شخصًا'));
  });
  readonly empty = computed(
    () => ![...this.choices(), ...(this.people() ?? [])].some((p) => p.id === this.value()),
  );

  writeValue(v: unknown) {
    this.value.set(v == null ? '' : String(v));
  }
  registerOnChange(fn: (v: string) => void) {
    this.onChange = fn;
  }
  registerOnTouched(fn: () => void) {
    this.onTouched = fn;
  }
  setDisabledState(disabled: boolean) {
    this.formDisabled.set(disabled);
  }

  toggle() {
    if (this.open()) return this.close();
    if (this.disabled()) return;
    this.query.set('');
    this.place();
    this.open.set(true);
    const at = this.rows().findIndex((r) => r.id === this.value());
    this.active.set(Math.max(0, at));
  }
  close() {
    if (!this.open()) return;
    this.open.set(false);
    this.onTouched();
  }
  pick(id: string) {
    if (id !== this.value()) {
      this.value.set(id);
      this.onChange(id);
    }
    this.close();
    (this.host.nativeElement.querySelector('.pp__toggle') as HTMLElement | null)?.focus({
      preventScroll: true,
    });
  }
  /** The list floats over the page so dialogs and tables never clip it. */
  private place() {
    const button = this.host.nativeElement.querySelector('.pp__toggle') as HTMLElement | null;
    if (!button) return;
    const r = button.getBoundingClientRect();
    const width = Math.max(r.width, 260);
    const below = window.innerHeight - r.bottom;
    const up = below < 330 && r.top > below;
    const left = this.ar()
      ? Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8))
      : Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    this.panel.set({ top: up ? r.top - 6 : r.bottom + 6, left, width, up });
  }
  keydown(e: KeyboardEvent) {
    const rows = this.rows();
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      this.active.set((this.active() + step + rows.length) % Math.max(rows.length, 1));
      this.host.nativeElement
        .querySelectorAll('.pp__item')
        [this.active()]?.scrollIntoView?.({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const row = rows[this.active()];
      if (row) this.pick(row.id);
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      this.close();
    } else if (e.key === 'Tab') this.close();
  }
  find(q: string) {
    this.query.set(q);
    this.active.set(0);
  }
  @HostListener('document:click', ['$event'])
  outside(e: MouseEvent) {
    if (this.open() && !this.host.nativeElement.contains(e.target as Node)) this.close();
  }
  @HostListener('window:resize')
  reposition() {
    if (this.open()) this.place();
  }
}
