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

export type PickerMode = 'date' | 'time' | 'datetime';
/** [before, highlighted part, after], e.g. ['In ', '2', ' days']. */
type Rel = [string, string, string];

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
 * Date, time, or date + time picker. Works with ngModel:
 * - date: "2027-01-04"
 * - time: "14:30"
 * - datetime: "2027-01-04T14:30" (wall-clock time in `timeZone`)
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
  host: { class: 'date-time-picker' },
})
export class DateTimePicker implements ControlValueAccessor, OnDestroy {
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly ui = inject(CompanyUiState, { optional: true });
  readonly mode = input<PickerMode>('date');
  /** Names the dialog and the sheet title. */
  readonly label = input('');
  readonly placeholder = input('');
  readonly allowPast = input(false);
  readonly clearable = input(true);
  readonly timeZone = input('Africa/Cairo');
  readonly disabledInput = input(false, { alias: 'disabled' });
  /** Overrides the shell language, for pages outside the company shell. */
  readonly langInput = input<'en' | 'ar' | null>(null, { alias: 'lang' });

  readonly value = signal('');
  readonly open = signal(false);
  /** Today's date (UTC midnight of the local day) and minutes since midnight, in `timeZone`. */
  readonly now = signal({ t0: 0, min: 0 });
  readonly off = signal(0);
  readonly h = signal(9);
  readonly m = signal(0);
  /** Months shown after the current one. */
  readonly vm = signal(0);
  readonly tab = signal<'date' | 'time'>('date');
  readonly seg = signal<'h' | 'm'>('h');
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
        | (HTMLElement & { showPopover?: () => void })
        | undefined;
      if (!el) return;
      try {
        if (!el.matches(':popover-open')) el.showPopover?.();
      } catch {
        /* older browsers keep it as a fixed element */
      }
      requestAnimationFrame(() => {
        this.fit();
        const target = el.querySelector<HTMLElement>(
          '.pk-d[aria-selected=true], .pk-seg[aria-pressed=true], .pk-set',
        );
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
    this.value.set(v == null ? '' : String(v));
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
    return { t0: Date.UTC(p('year'), p('month') - 1, p('day')), min: (p('hour') % 24) * 60 + p('minute') };
  }
  private parse(v: string) {
    const d = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
    const tm = /(?:^|T)(\d{2}):(\d{2})/.exec(v);
    return {
      off: d ? Math.round((Date.UTC(+d[1], +d[2] - 1, +d[3]) - this.now().t0) / DAY) : null,
      h: tm ? +tm[1] : null,
      m: tm ? +tm[2] : null,
    };
  }
  private ymd(off: number) {
    return new Date(this.now().t0 + off * DAY).toISOString().slice(0, 10);
  }
  private hm(h: number, m: number) {
    return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
  }
  private format() {
    const mode = this.mode();
    if (mode === 'date') return this.ymd(this.off());
    if (mode === 'time') return this.hm(this.h(), this.m());
    return this.ymd(this.off()) + 'T' + this.hm(this.h(), this.m());
  }
  monthOf(off: number) {
    const d = new Date(this.now().t0 + off * DAY);
    const n = new Date(this.now().t0);
    return (d.getUTCFullYear() - n.getUTCFullYear()) * 12 + d.getUTCMonth() - n.getUTCMonth();
  }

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
  fmtD(off: number, long = false) {
    const d = new Date(this.now().t0 + off * DAY);
    const L = this.ar() ? 1 : 0;
    const w = WD[d.getUTCDay()][L];
    const mo = MON[d.getUTCMonth()][L];
    if (!long)
      return this.ar()
        ? `${w} ${this.N(d.getUTCDate())} ${mo}`
        : `${w.slice(0, 3)} ${d.getUTCDate()} ${mo.slice(0, 3)}`;
    return this.ar()
      ? `${w}، ${this.N(d.getUTCDate())} ${mo} ${this.N(d.getUTCFullYear())}`
      : `${w}, ${d.getUTCDate()} ${mo} ${d.getUTCFullYear()}`;
  }
  /** Arabic counting: يوم / يومين / ٣ أيام / ١١ يوم. */
  private cnt(n: number, u: 'd' | 'w' | 'mo' | 'h' | 'mi'): [string, string] {
    if (!this.ar()) {
      if (n === 1 && (u === 'w' || u === 'mo')) return ['a', u === 'w' ? ' week' : ' month'];
      const E = { d: ['day', 'days'], w: ['week', 'weeks'], mo: ['month', 'months'], h: ['h', 'h'], mi: ['min', 'min'] }[u];
      return [this.N(n), ' ' + (n === 1 ? E[0] : E[1])];
    }
    const A = {
      d: ['يوم', 'يومين', 'أيام', 'يوم'],
      w: ['أسبوع', 'أسبوعين', 'أسابيع', 'أسبوع'],
      mo: ['شهر', 'شهرين', 'شهور', 'شهر'],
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
  relDay(o: number): Rel {
    if (o === 0) return ['', this.t('Today', 'النهارده'), ''];
    if (o === 1) return ['', this.t('Tomorrow', 'بكرة'), ''];
    if (o === -1) return ['', this.t('Yesterday', 'امبارح'), ''];
    const a = Math.abs(o);
    const fut = o > 0;
    const c =
      a < 14 ? this.cnt(a, 'd') : a < 28 ? this.cnt(Math.round(a / 7), 'w') : this.cnt(Math.max(1, Math.round(a / 30.4)), 'mo');
    if (this.ar()) return [fut ? 'بعد ' : 'من ', this.join(c), ''];
    return [fut ? 'In ' : '', c[0], c[1] + (fut ? '' : ' ago')];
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
    if (mode === 'date' && p.off != null)
      return { text: this.fmtD(p.off, true), rel: this.relDay(p.off).join(''), past: p.off < 0 };
    if (mode === 'time' && p.h != null)
      return {
        text: this.fmtT(p.h, p.m!),
        rel: this.relMin(p.h * 60 + p.m! - this.now().min).join(''),
        past: false,
      };
    if (mode === 'datetime' && p.off != null && p.h != null) {
      const dm = this.diffMin(p.off, p.h, p.m!);
      return {
        text: this.fmtD(p.off) + ' · ' + this.fmtT(p.h, p.m!),
        rel: (p.off === 0 ? this.relMin(dm) : this.relDay(p.off)).join(''),
        past: dm < 0,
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
    let rel: Rel;
    let sub: string;
    let meta: string;
    let tone: 'fut' | 'now' | 'past';
    let dotsTo = 0;
    if (mode === 'date') {
      rel = this.relDay(off);
      sub = this.fmtD(off, true);
      meta =
        off === 0
          ? this.t('That’s today', 'ده النهارده')
          : off > 0
            ? this.t(`${this.N(off)} ${off === 1 ? 'day' : 'days'} from today`, `${this.join(this.cnt(off, 'd'))} من النهارده`)
            : this.t('In the past', 'فات');
      tone = off < 0 ? 'past' : off === 0 ? 'now' : 'fut';
      dotsTo = off;
    } else if (mode === 'time') {
      const dm = h * 60 + m - nowMin;
      rel = this.relMin(dm);
      sub = this.t('Today · ', 'النهارده · ') + this.fmtT(h, m);
      meta = dm < 0 ? this.t('This time has passed today', 'الوقت ده عدّى النهارده') : this.t(`Now it’s ${nowT}`, `الساعة دلوقتي ${nowT}`);
      tone = dm < 0 ? 'past' : dm < 30 ? 'now' : 'fut';
    } else {
      const dm = this.diffMin(off, h, m);
      if (off === 0) {
        rel = this.relMin(dm);
        sub = this.t('Today · ', 'النهارده · ') + this.fmtT(h, m);
      } else {
        rel = this.relDay(off);
        sub = this.fmtD(off) + ' · ' + this.fmtT(h, m);
      }
      meta =
        dm < 0
          ? this.t('This time has passed', 'الوقت ده عدّى')
          : off === 0
            ? this.t(`Now it’s ${nowT}`, `الساعة دلوقتي ${nowT}`)
            : this.span(Math.abs(dm));
      tone = dm < 0 ? 'past' : dm < 30 ? 'now' : 'fut';
      dotsTo = off;
    }
    const dots: string[] = [];
    let more = '';
    if (dotsTo >= 1) {
      const n = Math.min(dotsTo, 14);
      dots.push('today');
      for (let i = 1; i < n; i++) dots.push('mid');
      dots.push('sel');
      if (dotsTo > 14) more = this.t(`+${dotsTo - 14} more days`, `+${this.N(dotsTo - 14)} يوم كمان`);
    }
    return { pre: rel[0], key: rel[1], post: rel[2], sub, meta, tone, dots, more };
  });
  readonly pastBlock = computed(() => {
    if (this.allowPast()) return false;
    const mode = this.mode();
    if (mode === 'datetime') return this.diffMin(this.off(), this.h(), this.m()) < 0;
    if (mode === 'date') return this.off() < 0;
    return false;
  });
  readonly setSub = computed(() => {
    const mode = this.mode();
    if (mode === 'date') return this.fmtD(this.off());
    if (mode === 'time') return this.fmtT(this.h(), this.m());
    return this.fmtD(this.off()) + ' · ' + this.fmtT(this.h(), this.m());
  });

  // ---- calendar
  readonly weekdays = computed(() => WEEK.map((i) => ({ t: WD2[i][this.ar() ? 1 : 0], we: i === 5 })));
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
    const past = !this.allowPast();
    const cells: DayCell[] = Array.from({ length: total }, (_, i) => {
      const o = startOff - lead + i;
      const d = new Date(t0 + o * DAY);
      const inMonth = d.getUTCMonth() === mIdx;
      const st = !inMonth ? 'out' : o === 0 ? 'today' : o < 0 && past ? 'past' : 'in';
      let trail: DayCell['trail'] = 'none';
      if (sel > 0 && o >= 0 && o <= sel && inMonth) trail = o === 0 ? 'start' : o === sel ? 'end' : 'mid';
      return {
        o,
        t: this.N(d.getUTCDate()),
        st,
        trail,
        we: d.getUTCDay() === 5,
        sel: showSel && o === sel,
        off: past && o < 0,
        inMonth,
        aria: this.fmtD(o, true),
      };
    });
    return { label: `${MON[mIdx][this.ar() ? 1 : 0]} ${this.N(yr)}`, cells };
  });
  readonly prevOff = computed(() => this.vm() <= 0 && !this.allowPast());
  readonly dateChips = computed(() =>
    (
      [
        [0, this.t('Today', 'النهارده')],
        [1, this.t('Tomorrow', 'بكرة')],
        [7, this.t('Next week', 'الأسبوع الجاي')],
        [14, this.t('In 2 weeks', 'بعد أسبوعين')],
        [30, this.t('In a month', 'بعد شهر')],
      ] as const
    ).map(([o, t]) => ({ o, t, on: this.off() === o })),
  );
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
    this.off.set(0);
  }

  // ---- time
  private readonly todaySel = computed(() => this.mode() === 'datetime' && this.off() === 0 && !this.allowPast());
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
        return { v: h24, t: this.N(hv), on: hv === this.h12(), off: today && h24 * 60 + 55 < nowMin };
      });
    return Array.from({ length: 12 }, (_, i) => {
      const mv = i * 5;
      return { v: mv, t: this.N2(mv), on: mv === this.m(), off: today && this.h() * 60 + mv <= nowMin };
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
    const showNow = this.mode() === 'time' || this.off() === 0;
    const a = showNow ? Math.min(sel, nowMin) : 0;
    const b = showNow ? Math.max(sel, nowMin) : sel;
    return {
      fillL: pct(a),
      fillW: pct(Math.max(0, b - a)),
      past: showNow && sel < nowMin,
      now: pct(nowMin),
      showNow,
      pin: pct(sel),
      ticks: this.ar() ? ['١٢ ص', '٦ ص', '١٢ م', '٦ م', '١٢ ص'] : ['12 AM', '6 AM', '12 PM', '6 PM', '12 AM'],
    };
  });
  readonly timeChips = computed(() => {
    const mode = this.mode();
    const nowMin = this.now().min;
    const add = (mins: number) => {
      let t = Math.ceil((nowMin + mins) / 5) * 5;
      const o = Math.floor(t / 1440);
      t %= 1440;
      return { off: mode === 'time' ? 0 : o, h: Math.floor(t / 60), m: t % 60 };
    };
    const list: { t: string; off: number; h: number; m: number }[] = [
      { t: this.t('In 30 min', 'بعد نص ساعة'), ...add(30) },
      { t: this.t('In 1 hour', 'بعد ساعة'), ...add(60) },
      { t: this.t('In 2 hours', 'بعد ساعتين'), ...add(120) },
      { t: this.t('Evening 6 PM', 'بالليل ٦ م'), off: mode === 'time' ? 0 : this.off(), h: 18, m: 0 },
    ];
    if (mode === 'datetime') list.push({ t: this.t('Tomorrow 10 AM', 'بكرة ١٠ ص'), off: 1, h: 10, m: 0 });
    return list.map((c) => ({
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
    const p = this.parse(this.value());
    const nowMin = this.now().min;
    const next = Math.ceil((nowMin + 30) / 60) * 60;
    this.off.set(p.off ?? (this.mode() === 'datetime' && next >= 1440 ? 1 : 0));
    this.h.set(p.h ?? (this.mode() === 'date' ? 9 : Math.floor(next / 60) % 24));
    this.m.set(p.m ?? 0);
    this.vm.set(Math.max(this.allowPast() ? -Infinity : 0, this.monthOf(this.off())));
    this.tab.set(this.mode() === 'time' ? 'time' : 'date');
    this.seg.set('h');
    this.place();
    this.open.set(true);
  }
  close() {
    if (!this.open()) return;
    this.open.set(false);
    this.onTouched();
    (this.host.nativeElement.querySelector('.pk-field') as HTMLElement | null)?.focus({ preventScroll: true });
  }
  confirm() {
    if (this.pastBlock()) return;
    const v = this.format();
    if (v !== this.value()) {
      this.value.set(v);
      this.onChange(v);
    }
    this.close();
  }
  clear() {
    if (this.value()) {
      this.value.set('');
      this.onChange('');
    }
    this.close();
  }
  escape(e: Event) {
    if (!this.open()) return;
    e.stopPropagation();
    e.preventDefault();
    this.close();
  }
  /** Clicking the dimmed area around the sheet closes it. */
  layerClick(e: MouseEvent) {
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
