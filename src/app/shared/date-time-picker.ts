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
  output,
  signal,
  viewChild,
} from '@angular/core';
import { type ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { CompanyUiState } from '../pages/company-shell/company-ui-state';

export type PickerMode = 'date' | 'time' | 'datetime' | 'month';
/** [before, highlighted part, after], e.g. ['In ', '2', ' days']. */
type Rel = [string, string, string];
type Unit = 'd' | 'w' | 'mo' | 'y' | 'h' | 'mi';

const DAY = 86_400_000;
const MON = [
  ['January', 'يناير'],
  ['February', 'فبراير'],
  ['March', 'مارس'],
  ['April', 'أبريل'],
  ['May', 'مايو'],
  ['June', 'يونيو'],
  ['July', 'يوليو'],
  ['August', 'أغسطس'],
  ['September', 'سبتمبر'],
  ['October', 'أكتوبر'],
  ['November', 'نوفمبر'],
  ['December', 'ديسمبر'],
];
const WD = [
  ['Sunday', 'الأحد'],
  ['Monday', 'الإثنين'],
  ['Tuesday', 'الثلاثاء'],
  ['Wednesday', 'الأربعاء'],
  ['Thursday', 'الخميس'],
  ['Friday', 'الجمعة'],
  ['Saturday', 'السبت'],
];
const WD2 = [
  ['Su', 'ح'],
  ['Mo', 'ن'],
  ['Tu', 'ث'],
  ['We', 'ر'],
  ['Th', 'خ'],
  ['Fr', 'ج'],
  ['Sa', 'س'],
];
/** The Egyptian week starts on Saturday; Friday is the weekend. */
const WEEK = [6, 0, 1, 2, 3, 4, 5];

export interface DayCell {
  o: number;
  t: string;
  st: 'out' | 'past' | 'today' | 'in';
  trail: 'none' | 'start' | 'mid' | 'end';
  we: boolean;
  sel: boolean;
  off: boolean;
  inMonth: boolean;
  aria: string;
}

/**
 * Date, time, date + time, or month picker. Works with ngModel, or with
 * [value] and (valueChange):
 * - date: "2027-01-04"
 * - time: "14:30"
 * - datetime: "2027-01-04T14:30" (wall-clock time in `timeZone`)
 * - month: "2027-01"
 *
 * It always says how far the pick is from now ("In 2 days", "بعد يومين").
 * Wide screens get a popover under the field; narrow ones get a bottom sheet.
 */
@Component({
  selector: 'app-date-time-picker',
  templateUrl: './date-time-picker.html',
  styleUrl: './date-time-picker.scss',
  providers: [
    { provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => DateTimePicker), multi: true },
  ],
  host: { class: 'date-time-picker', '[class.dtp-compact]': "look() === 'compact'" },
})
export class DateTimePicker implements ControlValueAccessor, OnDestroy {
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly ui = inject(CompanyUiState, { optional: true });
  readonly mode = input<PickerMode>('date');
  /** Names the dialog and the sheet title. */
  readonly label = input('');
  readonly placeholder = input('');
  /** Past dates can be picked (filters, birth dates, signed dates…). */
  readonly allowPast = input(false);
  /** Earliest and latest allowed value, same format as the value (the date part is used). */
  readonly min = input<string | null | undefined>(null);
  readonly max = input<string | null | undefined>(null);
  readonly clearable = input(true);
  /** false for a time of day with no "from now" meaning, e.g. a shift start. */
  readonly relative = input(true);
  /** For time mode: the day the time belongs to ("YYYY-MM-DD"), so the gap is right. */
  readonly day = input<string | null | undefined>(null);
  /** "field" for forms (the design's field), "compact" for toolbars and filters. */
  readonly look = input<'field' | 'compact'>('field');
  readonly timeZone = input('Africa/Cairo');
  readonly disabledInput = input(false, { alias: 'disabled' });
  /** Overrides the shell language, for pages outside the company shell. */
  readonly langInput = input<'en' | 'ar' | null>(null, { alias: 'lang' });
  /** Without ngModel: the value to show, and the event when a new one is set. */
  readonly valueIn = input<string | null | undefined>(undefined, { alias: 'value' });
  readonly valueChange = output<string>();

  private readonly cur = signal('');
  /** The committed value: [value] when it is bound, otherwise the ngModel value. */
  readonly value = computed(() => {
    const v = this.valueIn();
    return v === undefined ? this.cur() : (v ?? '');
  });
  readonly open = signal(false);
  /** Today's date (UTC midnight of the local day) and minutes since midnight, in `timeZone`. */
  readonly now = signal({ t0: 0, min: 0 });
  readonly off = signal(0);
  readonly h = signal(9);
  readonly m = signal(0);
  /** Month shown, as months after the current one. In month mode it is also the pick. */
  readonly vm = signal(0);
  readonly tab = signal<'date' | 'time'>('date');
  readonly seg = signal<'h' | 'm'>('h');
  readonly view = signal<'days' | 'months' | 'years'>('days');
  readonly at = signal<{ top: number; left: number; width: number } | null>(null);
  readonly narrow = signal(false);
  private readonly formDisabled = signal(false);
  readonly disabled = computed(() => this.disabledInput() || this.formDisabled());
  private readonly layerEl = viewChild<ElementRef<HTMLElement>>('layer');
  private anchor: DOMRect | null = null;
  private readonly follow = (e: Event) => {
    if (this.layerEl()?.nativeElement.contains(e.target as Node)) return;
    this.reposition();
  };
  private onChange: (v: string) => void = () => {};
  private onTouched: () => void = () => {};

  readonly ar = computed(() => (this.langInput() ?? this.ui?.lang()) === 'ar');
  t(en: string, ar: string) {
    return this.ar() ? ar : en;
  }

  constructor() {
    this.now.set(this.clock());
    // Opens in the top layer, so dialogs and scrolling areas never clip it.
    effect(() => {
      const el = this.layerEl()?.nativeElement as
        (HTMLElement & { showPopover?: () => void }) | undefined;
      if (!el) return;
      try {
        if (!el.matches(':popover-open')) el.showPopover?.();
      } catch {
        /* older browsers keep it as a fixed element */
      }
      requestAnimationFrame(() => {
        this.fit();
        const target = el.querySelector(
          '.pk-d[aria-selected=true], .pk-mc[aria-selected=true], .pk-seg[aria-pressed=true], .pk-set',
        ) as HTMLElement | null;
        target?.focus({ preventScroll: true });
      });
    });
    window.addEventListener('scroll', this.follow, true);
  }
  ngOnDestroy() {
    window.removeEventListener('scroll', this.follow, true);
  }

  // ---- ControlValueAccessor
  writeValue(v: unknown) {
    this.cur.set(v == null ? '' : String(v));
    this.now.set(this.clock());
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

  // ---- clock and value
  private clock() {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: this.timeZone(),
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date());
    const p = (k: string) => Number(parts.find((x) => x.type === k)?.value ?? 0);
    return {
      t0: Date.UTC(p('year'), p('month') - 1, p('day')),
      min: (p('hour') % 24) * 60 + p('minute'),
    };
  }
  private parse(v: string | null | undefined) {
    const s = v ?? '';
    const d = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    const mo = /^(\d{4})-(\d{2})$/.exec(s);
    const tm = /(?:^|T)(\d{2}):(\d{2})/.exec(s);
    const today = new Date(this.now().t0);
    return {
      off: d ? Math.round((Date.UTC(+d[1], +d[2] - 1, +d[3]) - this.now().t0) / DAY) : null,
      mon: mo
        ? (+mo[1] - today.getUTCFullYear()) * 12 + (+mo[2] - 1 - today.getUTCMonth())
        : d
          ? (+d[1] - today.getUTCFullYear()) * 12 + (+d[2] - 1 - today.getUTCMonth())
          : null,
      h: tm ? +tm[1] : null,
      m: tm ? +tm[2] : null,
    };
  }
  private ymd(off: number) {
    return new Date(this.now().t0 + off * DAY).toISOString().slice(0, 10);
  }
  private ym(mon: number) {
    const t = new Date(this.now().t0);
    const d = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + mon, 1));
    return d.toISOString().slice(0, 7);
  }
  private hm(h: number, m: number) {
    return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
  }
  private format() {
    const mode = this.mode();
    if (mode === 'date') return this.ymd(this.off());
    if (mode === 'time') return this.hm(this.h(), this.m());
    if (mode === 'month') return this.ym(this.vm());
    return this.ymd(this.off()) + 'T' + this.hm(this.h(), this.m());
  }
  monthOf(off: number) {
    const d = new Date(this.now().t0 + off * DAY);
    const n = new Date(this.now().t0);
    return (d.getUTCFullYear() - n.getUTCFullYear()) * 12 + d.getUTCMonth() - n.getUTCMonth();
  }
  /** Offset in days of the first day of a month (months after the current one). */
  private monthStart(mon: number) {
    const t = new Date(this.now().t0);
    return Math.round(
      (Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + mon, 1) - this.now().t0) / DAY,
    );
  }

  // ---- allowed range
  /** Earliest and latest day offsets that can be picked. */
  readonly range = computed(() => {
    const lo = this.parse(this.min()).off;
    const hi = this.parse(this.max()).off;
    let minOff = this.allowPast() ? -Infinity : 0;
    if (lo != null) minOff = Math.max(minOff, lo);
    return { minOff, maxOff: hi ?? Infinity };
  });
  /** Earliest and latest months that can be picked (month mode). */
  readonly monRange = computed(() => {
    const lo = this.parse(this.min()).mon;
    const hi = this.parse(this.max()).mon;
    let minMon = this.allowPast() ? -Infinity : 0;
    if (lo != null) minMon = Math.max(minMon, lo);
    return { minMon, maxMon: hi ?? Infinity };
  });
  private inRange(o: number) {
    const r = this.range();
    return o >= r.minOff && o <= r.maxOff;
  }
  /** Time mode with a `day`: that day's offset from today. */
  private readonly baseOff = computed(() => (this.day() ? (this.parse(this.day()).off ?? 0) : 0));

  // ---- words
  N(n: number) {
    return n.toLocaleString(this.ar() ? 'ar-EG' : 'en-US', { useGrouping: false });
  }
  N2(n: number) {
    return this.ar() ? this.N(n).padStart(2, '٠') : String(n).padStart(2, '0');
  }
  fmtT(h: number, m: number) {
    const am = h < 12;
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return this.ar()
      ? `${this.N(h12)}:${this.N2(m)} ${am ? 'ص' : 'م'}`
      : `${h12}:${String(m).padStart(2, '0')} ${am ? 'AM' : 'PM'}`;
  }
  /** short: "Mon 4 Jan"; mid: "Mon 4 Jan 2027"; long: "Monday, 4 January 2027". */
  fmtD(off: number, size: boolean | 'short' | 'mid' | 'long' = 'short') {
    const long = size === true || size === 'long';
    const d = new Date(this.now().t0 + off * DAY);
    const L = this.ar() ? 1 : 0;
    const w = WD[d.getUTCDay()][L];
    const mo = MON[d.getUTCMonth()][L];
    const yr = this.N(d.getUTCFullYear());
    if (long)
      return this.ar()
        ? `${w}، ${this.N(d.getUTCDate())} ${mo} ${yr}`
        : `${w}, ${d.getUTCDate()} ${mo} ${yr}`;
    const short = this.ar()
      ? `${w} ${this.N(d.getUTCDate())} ${mo}`
      : `${w.slice(0, 3)} ${d.getUTCDate()} ${mo.slice(0, 3)}`;
    return size === 'mid' ? `${short} ${yr}` : short;
  }
  fmtMonth(mon: number) {
    const t = new Date(this.now().t0);
    const d = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + mon, 1));
    return `${MON[d.getUTCMonth()][this.ar() ? 1 : 0]} ${this.N(d.getUTCFullYear())}`;
  }
  /** Arabic counting: يوم / يومين / ٣ أيام / ١١ يوم. */
  private cnt(n: number, u: Unit): [string, string] {
    if (!this.ar()) {
      if (n === 1 && (u === 'w' || u === 'mo' || u === 'y'))
        return ['a', u === 'w' ? ' week' : u === 'mo' ? ' month' : ' year'];
      const E = {
        d: ['day', 'days'],
        w: ['week', 'weeks'],
        mo: ['month', 'months'],
        y: ['year', 'years'],
        h: ['h', 'h'],
        mi: ['min', 'min'],
      }[u];
      return [this.N(n), ' ' + (n === 1 ? E[0] : E[1])];
    }
    const A = {
      d: ['يوم', 'يومين', 'أيام', 'يوم'],
      w: ['أسبوع', 'أسبوعين', 'أسابيع', 'أسبوع'],
      mo: ['شهر', 'شهرين', 'شهور', 'شهر'],
      y: ['سنة', 'سنتين', 'سنين', 'سنة'],
      h: ['ساعة', 'ساعتين', 'ساعات', 'ساعة'],
      mi: ['دقيقة', 'دقيقتين', 'دقايق', 'دقيقة'],
    }[u];
    if (n === 1) return ['', A[0]];
    if (n === 2) return ['', A[1]];
    return [this.N(n), ' ' + (n <= 10 ? A[2] : A[3])];
  }
  private join(p: [string, string]) {
    return this.ar() ? (p[0] ? p[0] + p[1] : p[1]) : p[0] + p[1];
  }
  private relOf(c: [string, string], fut: boolean): Rel {
    if (this.ar()) return [fut ? 'بعد ' : 'من ', this.join(c), ''];
    return [fut ? 'In ' : '', c[0], c[1] + (fut ? '' : ' ago')];
  }
  relDay(o: number): Rel {
    if (o === 0) return ['', this.t('Today', 'النهارده'), ''];
    if (o === 1) return ['', this.t('Tomorrow', 'بكرة'), ''];
    if (o === -1) return ['', this.t('Yesterday', 'امبارح'), ''];
    const a = Math.abs(o);
    const c =
      a < 14
        ? this.cnt(a, 'd')
        : a < 28
          ? this.cnt(Math.round(a / 7), 'w')
          : a < 365
            ? this.cnt(Math.max(1, Math.round(a / 30.4)), 'mo')
            : this.cnt(Math.max(1, Math.round(a / 365.25)), 'y');
    return this.relOf(c, o > 0);
  }
  relMonth(k: number): Rel {
    if (k === 0) return ['', this.t('This month', 'الشهر ده'), ''];
    if (k === 1) return ['', this.t('Next month', 'الشهر الجاي'), ''];
    if (k === -1) return ['', this.t('Last month', 'الشهر اللي فات'), ''];
    const a = Math.abs(k);
    return this.relOf(a < 12 ? this.cnt(a, 'mo') : this.cnt(Math.round(a / 12), 'y'), k > 0);
  }
  relMin(mins: number): Rel {
    const a = Math.abs(mins);
    const fut = mins > 0;
    if (a < 1) return ['', this.t('Right now', 'دلوقتي'), ''];
    const h = Math.floor(a / 60);
    const m = a % 60;
    const hp = h ? this.join(this.cnt(h, 'h')) : '';
    const mp = m ? this.join(this.cnt(m, 'mi')) : '';
    const key = hp && mp ? hp + this.t(' ', ' و') + mp : hp || mp;
    if (this.ar()) return [fut ? 'بعد ' : 'من ', key, ''];
    return [fut ? 'In ' : '', key, fut ? '' : ' ago'];
  }
  private span(t: number) {
    const d = Math.floor(t / 1440);
    const h = Math.floor((t % 1440) / 60);
    const m = t % 60;
    const parts: string[] = [];
    if (d) parts.push(this.join(this.cnt(d, 'd')));
    if (h) parts.push(this.join(this.cnt(h, 'h')));
    if (m) parts.push(this.join(this.cnt(m, 'mi')));
    return this.ar() ? 'بعد ' + parts.join(' و') + ' من دلوقتي' : parts.join(', ') + ' from now';
  }
  private diffMin(off: number, h: number, m: number) {
    return off * 1440 + h * 60 + m - this.now().min;
  }

  // ---- the field
  readonly shown = computed(() => {
    const v = this.value();
    if (!v) return null;
    const p = this.parse(v);
    const mode = this.mode();
    const compact = this.look() === 'compact';
    const rel = this.relative();
    if (mode === 'month' && p.mon != null)
      return {
        text: this.fmtMonth(p.mon),
        rel: rel ? this.relMonth(p.mon).join('') : '',
        past: false,
      };
    if (mode === 'date' && p.off != null)
      return {
        text: this.fmtD(p.off, compact ? 'mid' : 'long'),
        rel: rel ? this.relDay(p.off).join('') : '',
        past: !this.allowPast() && p.off < 0,
      };
    if (mode === 'time' && p.h != null) {
      const base = this.baseOff();
      const dm = this.diffMin(base, p.h, p.m!);
      return {
        text: this.fmtT(p.h, p.m!),
        rel: !rel ? '' : base === 0 ? this.relMin(dm).join('') : this.relDay(base).join(''),
        past: !!this.day() && !this.allowPast() && dm < 0,
      };
    }
    if (mode === 'datetime' && p.off != null && p.h != null) {
      const dm = this.diffMin(p.off, p.h, p.m!);
      return {
        text: this.fmtD(p.off, compact ? 'mid' : 'short') + ' · ' + this.fmtT(p.h, p.m!),
        rel: rel ? (p.off === 0 ? this.relMin(dm) : this.relDay(p.off)).join('') : '',
        past: !this.allowPast() && dm < 0,
      };
    }
    return { text: v, rel: '', past: false };
  });
  readonly emptyText = computed(() => this.placeholder() || this.t('Not set', 'مش محدد'));

  // ---- the hero card
  readonly hero = computed(() => {
    const mode = this.mode();
    const off = this.off();
    const h = this.h();
    const m = this.m();
    const nowMin = this.now().min;
    const nowT = this.fmtT(Math.floor(nowMin / 60), nowMin % 60);
    const quiet = this.allowPast();
    let rel: Rel;
    let sub: string;
    let meta: string;
    let tone: 'fut' | 'now' | 'past';
    let dotsTo = 0;
    if (!this.relative()) {
      const text =
        mode === 'time'
          ? this.fmtT(h, m)
          : mode === 'month'
            ? this.fmtMonth(this.vm())
            : this.setSub();
      return {
        pre: '',
        key: text,
        post: '',
        sub: '',
        meta: '',
        tone: 'fut' as const,
        dots: [] as string[],
        more: '',
      };
    }
    if (mode === 'month') {
      const k = this.vm();
      rel = this.relMonth(k);
      sub = this.fmtMonth(k);
      meta = '';
      tone = k < 0 && !quiet ? 'past' : k === 0 ? 'now' : 'fut';
    } else if (mode === 'date') {
      rel = this.relDay(off);
      sub = this.fmtD(off, true);
      meta =
        off === 0
          ? this.t('That’s today', 'ده النهارده')
          : Math.abs(off) > 60
            ? ''
            : off > 0
              ? this.t(
                  `${this.N(off)} ${off === 1 ? 'day' : 'days'} from today`,
                  `${this.join(this.cnt(off, 'd'))} من النهارده`,
                )
              : quiet
                ? this.t(
                    `${this.N(-off)} ${off === -1 ? 'day' : 'days'} ago`,
                    `من ${this.join(this.cnt(-off, 'd'))}`,
                  )
                : this.t('In the past', 'فات');
      tone = off < 0 && !quiet ? 'past' : off === 0 ? 'now' : 'fut';
      dotsTo = off;
    } else if (mode === 'time' && this.baseOff() === 0) {
      const dm = h * 60 + m - nowMin;
      rel = this.relMin(dm);
      sub = this.t('Today · ', 'النهارده · ') + this.fmtT(h, m);
      meta =
        dm < 0
          ? this.t('This time has passed today', 'الوقت ده عدّى النهارده')
          : this.t(`Now it’s ${nowT}`, `الساعة دلوقتي ${nowT}`);
      tone = dm < 0 && !quiet && !!this.day() ? 'past' : dm >= 0 && dm < 30 ? 'now' : 'fut';
    } else {
      const d = mode === 'time' ? this.baseOff() : off;
      const dm = this.diffMin(d, h, m);
      if (d === 0) {
        rel = this.relMin(dm);
        sub = this.t('Today · ', 'النهارده · ') + this.fmtT(h, m);
      } else {
        rel = this.relDay(d);
        sub = this.fmtD(d) + ' · ' + this.fmtT(h, m);
      }
      meta =
        dm < 0
          ? quiet
            ? ''
            : this.t('This time has passed', 'الوقت ده عدّى')
          : d === 0
            ? this.t(`Now it’s ${nowT}`, `الساعة دلوقتي ${nowT}`)
            : this.span(Math.abs(dm));
      tone = dm < 0 && !quiet ? 'past' : dm >= 0 && dm < 30 ? 'now' : 'fut';
      dotsTo = d;
    }
    const dots: string[] = [];
    let more = '';
    if (dotsTo >= 1) {
      const n = Math.min(dotsTo, 14);
      dots.push('today');
      for (let i = 1; i < n; i++) dots.push('mid');
      dots.push('sel');
      if (dotsTo > 14)
        more = this.t(`+${dotsTo - 14} more days`, `+${this.N(dotsTo - 14)} يوم كمان`);
    }
    return { pre: rel[0], key: rel[1], post: rel[2], sub, meta, tone, dots, more };
  });
  readonly pastBlock = computed(() => {
    const mode = this.mode();
    if (mode === 'month') {
      const r = this.monRange();
      return this.vm() < r.minMon || this.vm() > r.maxMon;
    }
    if (mode === 'time') {
      if (!this.day() || this.allowPast()) return false;
      return this.diffMin(this.baseOff(), this.h(), this.m()) < 0;
    }
    if (!this.inRange(this.off())) return true;
    if (mode === 'datetime' && !this.allowPast())
      return this.diffMin(this.off(), this.h(), this.m()) < 0;
    return false;
  });
  readonly setSub = computed(() => {
    const mode = this.mode();
    if (mode === 'date') return this.fmtD(this.off());
    if (mode === 'time') return this.fmtT(this.h(), this.m());
    if (mode === 'month') return this.fmtMonth(this.vm());
    return this.fmtD(this.off()) + ' · ' + this.fmtT(this.h(), this.m());
  });

  // ---- calendar
  readonly weekdays = computed(() =>
    WEEK.map((i) => ({ t: WD2[i][this.ar() ? 1 : 0], we: i === 5 })),
  );
  readonly month = computed(() => {
    const t0 = this.now().t0;
    const today = new Date(t0);
    const first = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + this.vm(), 1));
    const mIdx = first.getUTCMonth();
    const yr = first.getUTCFullYear();
    const startOff = Math.round((first.getTime() - t0) / DAY);
    const lead = (first.getUTCDay() + 1) % 7;
    const dim = new Date(Date.UTC(yr, mIdx + 1, 0)).getUTCDate();
    const total = Math.ceil((lead + dim) / 7) * 7;
    const sel = this.off();
    const showSel = this.mode() !== 'time';
    const cells: DayCell[] = Array.from({ length: total }, (_, i) => {
      const o = startOff - lead + i;
      const d = new Date(t0 + o * DAY);
      const inMonth = d.getUTCMonth() === mIdx;
      const off = !this.inRange(o);
      const st = !inMonth ? 'out' : o === 0 ? 'today' : off ? 'past' : 'in';
      let trail: DayCell['trail'] = 'none';
      if (sel > 0 && o >= 0 && o <= sel && inMonth)
        trail = o === 0 ? 'start' : o === sel ? 'end' : 'mid';
      return {
        o,
        t: this.N(d.getUTCDate()),
        st,
        trail,
        we: d.getUTCDay() === 5,
        sel: showSel && o === sel,
        off,
        inMonth,
        aria: this.fmtD(o, true),
      };
    });
    return {
      label: `${MON[mIdx][this.ar() ? 1 : 0]} ${this.N(yr)}`,
      year: this.N(yr),
      cells,
      first: startOff,
      last: startOff + dim - 1,
    };
  });
  readonly prevOff = computed(() => {
    if (this.mode() === 'month' || this.view() !== 'days')
      return this.view() === 'years'
        ? this.yearPage().start <= this.yearOf(this.monRange().minMon, this.range().minOff)
        : this.viewYear() <= this.yearOf(this.monRange().minMon, this.range().minOff);
    return this.month().first <= this.range().minOff;
  });
  readonly nextOff = computed(() => {
    if (this.mode() === 'month' || this.view() !== 'days')
      return this.view() === 'years'
        ? this.yearPage().start + 11 >= this.yearOf(this.monRange().maxMon, this.range().maxOff)
        : this.viewYear() >= this.yearOf(this.monRange().maxMon, this.range().maxOff);
    return this.month().last >= this.range().maxOff;
  });
  /** The calendar year of a month or day limit (±Infinity stays infinite). */
  private yearOf(mon: number, off: number) {
    const y0 = new Date(this.now().t0).getUTCFullYear();
    if (this.mode() === 'month') {
      if (!isFinite(mon)) return mon;
      return y0 + Math.floor((new Date(this.now().t0).getUTCMonth() + mon) / 12);
    }
    if (!isFinite(off)) return off;
    return new Date(this.now().t0 + off * DAY).getUTCFullYear();
  }
  readonly viewYear = computed(() => {
    const t = new Date(this.now().t0);
    return t.getUTCFullYear() + Math.floor((t.getUTCMonth() + this.vm()) / 12);
  });
  readonly dateChips = computed(() => {
    const list: [number, string][] = this.allowPast()
      ? [
          [0, this.t('Today', 'النهارده')],
          [-1, this.t('Yesterday', 'امبارح')],
          [-7, this.t('A week ago', 'من أسبوع')],
          [-30, this.t('A month ago', 'من شهر')],
          [1, this.t('Tomorrow', 'بكرة')],
        ]
      : [
          [0, this.t('Today', 'النهارده')],
          [1, this.t('Tomorrow', 'بكرة')],
          [7, this.t('Next week', 'الأسبوع الجاي')],
          [14, this.t('In 2 weeks', 'بعد أسبوعين')],
          [30, this.t('In a month', 'بعد شهر')],
        ];
    return list.filter(([o]) => this.inRange(o)).map(([o, t]) => ({ o, t, on: this.off() === o }));
  });
  pickDay(c: DayCell) {
    if (c.off) return;
    this.off.set(c.o);
    if (!c.inMonth) this.vm.set(this.monthOf(c.o));
  }
  pickDateChip(o: number) {
    this.off.set(o);
    this.vm.set(this.monthOf(o));
  }
  goToday() {
    this.vm.set(0);
    if (this.mode() !== 'month' && this.inRange(0)) this.off.set(0);
    this.view.set(this.mode() === 'month' ? 'months' : 'days');
  }
  /** ‹ and › move a month, a year, or twelve years depending on the view. */
  step(dir: 1 | -1) {
    if (dir === -1 ? this.prevOff() : this.nextOff()) return;
    const v = this.view();
    this.vm.set(this.vm() + dir * (v === 'days' ? 1 : v === 'months' ? 12 : 144));
  }
  /** Clicking the title zooms out: days → months → years. */
  zoomOut() {
    this.view.set(this.view() === 'days' ? 'months' : 'years');
  }

  // ---- months and years views
  readonly monthCells = computed(() => {
    const t = new Date(this.now().t0);
    const y = this.viewYear();
    const r = this.monRange();
    const dr = this.range();
    const isMonth = this.mode() === 'month';
    const selMon = isMonth ? this.vm() : this.monthOf(this.off());
    return MON.map((names, i) => {
      const mon = (y - t.getUTCFullYear()) * 12 + i - t.getUTCMonth();
      const out = isMonth
        ? mon < r.minMon || mon > r.maxMon
        : this.monthStart(mon + 1) - 1 < dr.minOff || this.monthStart(mon) > dr.maxOff;
      return {
        mon,
        t: this.ar() ? names[1] : names[0].slice(0, 3),
        on: mon === selMon,
        now: mon === 0,
        off: out,
      };
    });
  });
  readonly yearPage = computed(() => {
    const start = Math.floor(this.viewYear() / 12) * 12;
    const lo = this.yearOf(this.monRange().minMon, this.range().minOff);
    const hi = this.yearOf(this.monRange().maxMon, this.range().maxOff);
    const y0 = new Date(this.now().t0).getUTCFullYear();
    const selY =
      this.mode() === 'month'
        ? this.viewYear()
        : new Date(this.now().t0 + this.off() * DAY).getUTCFullYear();
    return {
      start,
      label: `${this.N(start)} – ${this.N(start + 11)}`,
      cells: Array.from({ length: 12 }, (_, i) => {
        const y = start + i;
        return { y, t: this.N(y), on: y === selY, now: y === y0, off: y < lo || y > hi };
      }),
    };
  });
  pickMonth(c: { mon: number; off: boolean }) {
    if (c.off) return;
    this.vm.set(c.mon);
    if (this.mode() !== 'month') this.view.set('days');
  }
  pickYear(c: { y: number; off: boolean }) {
    if (c.off) return;
    const t = new Date(this.now().t0);
    const monthIdx = (((t.getUTCMonth() + this.vm()) % 12) + 12) % 12;
    this.vm.set((c.y - t.getUTCFullYear()) * 12 + monthIdx - t.getUTCMonth());
    this.view.set('months');
  }
  readonly monthChips = computed(() => {
    const r = this.monRange();
    return (
      [
        [0, this.t('This month', 'الشهر ده')],
        [-1, this.t('Last month', 'الشهر اللي فات')],
        [1, this.t('Next month', 'الشهر الجاي')],
      ] as [number, string][]
    )
      .filter(([k]) => k >= r.minMon && k <= r.maxMon)
      .map(([k, t]) => ({ k, t, on: this.vm() === k }));
  });

  // ---- time
  private readonly todaySel = computed(() => {
    if (this.allowPast()) return false;
    if (this.mode() === 'datetime') return this.off() === 0;
    return this.mode() === 'time' && !!this.day() && this.baseOff() === 0;
  });
  readonly isPM = computed(() => this.h() >= 12);
  readonly h12 = computed(() => (this.h() % 12 === 0 ? 12 : this.h() % 12));
  readonly amOff = computed(() => this.todaySel() && this.now().min >= 720);
  readonly timeCells = computed(() => {
    const nowMin = this.now().min;
    const today = this.todaySel();
    if (this.seg() === 'h')
      return Array.from({ length: 12 }, (_, i) => {
        const hv = i + 1;
        const h24 = (hv % 12) + (this.isPM() ? 12 : 0);
        return {
          v: h24,
          t: this.N(hv),
          on: hv === this.h12(),
          off: today && h24 * 60 + 55 < nowMin,
        };
      });
    return Array.from({ length: 12 }, (_, i) => {
      const mv = i * 5;
      return {
        v: mv,
        t: this.N2(mv),
        on: mv === this.m(),
        off: today && this.h() * 60 + mv <= nowMin,
      };
    });
  });
  pickTime(c: { v: number; off: boolean }) {
    if (c.off) return;
    if (this.seg() === 'h') {
      this.h.set(c.v);
      this.seg.set('m');
    } else this.m.set(c.v);
  }
  toAM() {
    if (!this.amOff()) this.h.set(this.h() % 12);
  }
  toPM() {
    this.h.set((this.h() % 12) + 12);
  }
  readonly track = computed(() => {
    const pct = (mins: number) => (Math.max(0, Math.min(1440, mins)) / 1440) * 100;
    const nowMin = this.now().min;
    const sel = this.h() * 60 + this.m();
    const showNow =
      this.relative() && (this.mode() === 'time' ? this.baseOff() === 0 : this.off() === 0);
    const a = showNow ? Math.min(sel, nowMin) : 0;
    const b = showNow ? Math.max(sel, nowMin) : sel;
    return {
      fillL: pct(a),
      fillW: pct(Math.max(0, b - a)),
      past: showNow && sel < nowMin && !this.allowPast(),
      now: pct(nowMin),
      showNow,
      pin: pct(sel),
      ticks: this.ar()
        ? ['١٢ ص', '٦ ص', '١٢ م', '٦ م', '١٢ ص']
        : ['12 AM', '6 AM', '12 PM', '6 PM', '12 AM'],
    };
  });
  readonly timeChips = computed(() => {
    const mode = this.mode();
    const nowMin = this.now().min;
    const fixed = (h: number, t: string) => ({ t, off: mode === 'time' ? 0 : this.off(), h, m: 0 });
    // A time of day with no "now" (another day, or no day at all): plain times.
    const plain =
      !this.relative() ||
      (mode === 'time' && this.baseOff() !== 0) ||
      (mode === 'datetime' && this.off() !== 0 && this.allowPast());
    let list: { t: string; off: number; h: number; m: number }[];
    if (plain) {
      list = [
        fixed(9, this.t('9 AM', '٩ ص')),
        fixed(12, this.t('12 PM', '١٢ م')),
        fixed(15, this.t('3 PM', '٣ م')),
        fixed(18, this.t('6 PM', '٦ م')),
      ];
    } else {
      const add = (mins: number) => {
        let t = Math.ceil((nowMin + mins) / 5) * 5;
        const o = Math.floor(t / 1440);
        t %= 1440;
        return { off: mode === 'time' ? 0 : o, h: Math.floor(t / 60), m: t % 60 };
      };
      list = [
        { t: this.t('In 30 min', 'بعد نص ساعة'), ...add(30) },
        { t: this.t('In 1 hour', 'بعد ساعة'), ...add(60) },
        { t: this.t('In 2 hours', 'بعد ساعتين'), ...add(120) },
        fixed(18, this.t('Evening 6 PM', 'بالليل ٦ م')),
      ];
      if (mode === 'datetime')
        list.push({ t: this.t('Tomorrow 10 AM', 'بكرة ١٠ ص'), off: 1, h: 10, m: 0 });
    }
    return list
      .filter((c) => mode !== 'datetime' || this.inRange(c.off))
      .map((c) => ({
        ...c,
        on: c.h === this.h() && c.m === this.m() && (mode === 'time' || c.off === this.off()),
      }));
  });
  pickTimeChip(c: { off: number; h: number; m: number }) {
    this.h.set(c.h);
    this.m.set(c.m);
    if (this.mode() === 'datetime') {
      this.off.set(c.off);
      this.vm.set(this.monthOf(c.off));
    }
  }

  // ---- open / close
  toggle() {
    if (this.open()) return this.close();
    if (this.disabled()) return;
    this.now.set(this.clock());
    const mode = this.mode();
    const p = this.parse(this.value());
    const nowMin = this.now().min;
    const next = Math.ceil((nowMin + 30) / 60) * 60;
    const r = this.range();
    const clampOff = (o: number) => Math.min(Math.max(o, r.minOff), r.maxOff);
    const firstOff = isFinite(clampOff(0)) ? clampOff(0) : 0;
    this.off.set(p.off ?? (mode === 'datetime' && next >= 1440 && this.inRange(1) ? 1 : firstOff));
    this.h.set(p.h ?? (mode === 'date' ? 9 : Math.floor(next / 60) % 24));
    this.m.set(p.m ?? 0);
    if (mode === 'month') {
      const mr = this.monRange();
      const k = p.mon ?? 0;
      this.vm.set(Math.min(Math.max(k, mr.minMon), mr.maxMon));
      this.view.set('months');
    } else {
      this.vm.set(this.monthOf(this.off()));
      this.view.set('days');
    }
    this.tab.set(mode === 'time' ? 'time' : 'date');
    this.seg.set('h');
    this.place();
    this.open.set(true);
  }
  close() {
    if (!this.open()) return;
    this.open.set(false);
    this.onTouched();
    (this.host.nativeElement.querySelector('.pk-field') as HTMLElement | null)?.focus({
      preventScroll: true,
    });
  }
  private commit(v: string) {
    if (v !== this.value()) {
      this.cur.set(v);
      this.onChange(v);
      this.valueChange.emit(v);
    }
  }
  confirm() {
    if (this.pastBlock()) return;
    this.commit(this.format());
    this.close();
  }
  clear() {
    this.commit('');
    this.close();
  }
  escape(e: Event) {
    if (!this.open()) return;
    e.stopPropagation();
    e.preventDefault();
    if (this.view() !== 'days' && this.mode() !== 'month') return this.view.set('days');
    this.close();
  }
  /** Clicking the dimmed area around the sheet closes it. */
  layerClick(e: MouseEvent) {
    // The picker often sits inside a <label>: without this, a click anywhere in
    // the popover would "click" the field again and close it.
    e.preventDefault();
    if (e.target === this.layerEl()?.nativeElement) this.close();
  }

  private place() {
    const button = this.host.nativeElement.querySelector('.pk-field') as HTMLElement | null;
    if (!button) return;
    const r = button.getBoundingClientRect();
    this.anchor = r;
    this.narrow.set(window.innerWidth < 640);
    const width = Math.min(this.mode() === 'datetime' ? 644 : 348, window.innerWidth - 16);
    const left = this.ar()
      ? Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8))
      : Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    this.at.set({ top: r.bottom + 8, left, width });
  }
  /** Flip above the field, or slide up, when the popover would run off the screen. */
  private fit() {
    const el = this.layerEl()?.nativeElement;
    const a = this.at();
    if (!el || !a || this.narrow() || !this.anchor) return;
    const h = el.offsetHeight;
    const room = window.innerHeight - 8;
    let top = this.anchor.bottom + 8;
    if (top + h > room) {
      const above = this.anchor.top - 8 - h;
      top = above >= 8 ? above : Math.max(8, room - h);
    }
    if (top !== a.top) this.at.set({ ...a, top });
  }
  @HostListener('window:resize')
  reposition() {
    if (!this.open()) return;
    this.place();
    requestAnimationFrame(() => this.fit());
  }
  @HostListener('document:click', ['$event'])
  outside(e: MouseEvent) {
    if (this.open() && !e.composedPath().includes(this.host.nativeElement)) this.close();
  }
}
