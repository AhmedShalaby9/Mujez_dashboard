import { DateTimePicker } from '../../../shared/date-time-picker';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PersonPicker } from '../../../shared/person-picker';
import { Router } from '@angular/router';
import { AdminUiState } from '../admin-ui-state';
import {
  InternalSalesApi,
  type ActivityKind,
  type SalesActivity,
  type SalesLead,
  type SalesOptions,
} from '../../../internal-sales-api.service';

// Same week grid as the company calendar: local time (Africa/Cairo), Saturday–Friday.
function startOfWeek(d: Date): Date {
  const s = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  s.setDate(s.getDate() - ((d.getDay() + 1) % 7));
  return s;
}
function dateKey(d: Date): string {
  return (
    d.getFullYear() +
    '-' +
    String(d.getMonth() + 1).padStart(2, '0') +
    '-' +
    String(d.getDate()).padStart(2, '0')
  );
}
const end = (a: SalesActivity) =>
  new Date(new Date(a.startsAt).getTime() + a.durationMinutes * 60000);

/** Internal sales calendar: the company calendar's design, on the sales team's calls, meetings and demos. */
@Component({
  selector: 'app-sales-calendar',
  imports: [DateTimePicker, FormsModule, PersonPicker],
  templateUrl: './sales-calendar.html',
  styleUrls: [
    '../admin-ui.scss',
    '../admin-table.scss',
    '../../company-shell/company-ui.scss',
    '../../company-shell/calendar/calendar.scss',
    './sales-calendar.scss',
  ],
})
export class SalesCalendar {
  readonly ui = inject(AdminUiState);
  private readonly api = inject(InternalSalesApi);
  private readonly router = inject(Router);
  private readonly destroy = inject(DestroyRef);
  readonly ar = computed(() => this.ui.lang() === 'ar');
  t(en: string, ar: string) {
    return this.ar() ? ar : en;
  }

  readonly options = signal<SalesOptions | null>(null);
  readonly types: ActivityKind[] = ['call', 'meeting', 'demo', 'follow_up'];
  readonly typeNames = computed<Record<ActivityKind, string>>(() =>
    this.ar()
      ? { call: 'مكالمة', meeting: 'اجتماع', demo: 'ديمو', follow_up: 'متابعة' }
      : { call: 'Call', meeting: 'Meeting', demo: 'Demo', follow_up: 'Follow-up' },
  );
  readonly typeColor: Record<string, string> = {
    call: '#5B78E5',
    meeting: '#111113',
    demo: '#8BB33A',
    follow_up: '#D99A28',
  };
  readonly canManage = computed(() => this.options()?.can.calendar ?? false);
  readonly owner = signal('');

  readonly weekStart = signal(startOfWeek(new Date()));
  readonly days = computed(() =>
    Array.from({ length: 7 }, (_, i) => {
      const d = new Date(this.weekStart());
      d.setDate(d.getDate() + i);
      return d;
    }),
  );
  readonly weekLabel = computed(() => {
    const fmt = new Intl.DateTimeFormat(this.ar() ? 'ar-EG-u-nu-latn' : 'en-GB', {
      timeZone: 'Africa/Cairo',
      dateStyle: 'medium',
    });
    return fmt.format(this.days()[0]) + ' – ' + fmt.format(this.days()[6]);
  });
  readonly events = signal<SalesActivity[]>([]);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly toast = signal('');
  readonly typeFilter = signal<ActivityKind | 'all'>('all');
  readonly visible = computed(() =>
    this.events().filter(
      (e) =>
        e.status !== 'cancelled' && (this.typeFilter() === 'all' || e.kind === this.typeFilter()),
    ),
  );
  readonly eventsByDay = computed(() => {
    const byDay = new Map<string, SalesActivity[]>();
    for (const d of this.days()) byDay.set(dateKey(d), []);
    for (const e of this.visible()) byDay.get(dateKey(new Date(e.startsAt)))?.push(e);
    return byDay;
  });
  readonly weekCount = computed(() => this.visible().length);

  private serial = 0;
  constructor() {
    this.destroy.onDestroy(() => this.serial++);
    void this.init();
  }
  private async init() {
    try {
      this.options.set(await this.api.options());
    } catch (e) {
      this.error.set((e as Error).message);
    }
    await this.reload();
  }
  async reload() {
    const serial = ++this.serial;
    this.loading.set(true);
    this.error.set('');
    try {
      const to = new Date(this.weekStart());
      to.setDate(to.getDate() + 7);
      const now = new Date();
      const later = new Date(now.getTime() + 60 * 86400000);
      const [r, u] = await Promise.all([
        this.api.calendar(
          this.weekStart().toISOString(),
          to.toISOString(),
          this.owner() || undefined,
        ),
        this.api.calendar(now.toISOString(), later.toISOString(), this.owner() || undefined),
      ]);
      if (serial === this.serial) {
        this.events.set(r.items);
        this.upcoming.set(u.items);
      }
    } catch (e) {
      if (serial === this.serial) this.error.set((e as Error).message);
    } finally {
      if (serial === this.serial) this.loading.set(false);
    }
  }
  shift(weeks: number) {
    const d = weeks ? new Date(this.weekStart()) : startOfWeek(new Date());
    if (weeks) d.setDate(d.getDate() + weeks * 7);
    this.weekStart.set(d);
    this.selected.set(null);
    void this.reload();
  }
  setOwner(id: string) {
    this.owner.set(id);
    void this.reload();
  }

  dayKey(d: Date) {
    return dateKey(d);
  }
  time(s: string | Date) {
    return new Intl.DateTimeFormat(this.ar() ? 'ar-EG-u-nu-latn' : 'en-GB', {
      timeZone: 'Africa/Cairo',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(s));
  }

  // ---- week grid (company calendar design) ----
  readonly HOUR_PX = 48;
  readonly hourRange = computed(() => {
    let lo = 8,
      hi = 20;
    for (const e of this.visible()) {
      const s = new Date(e.startsAt),
        en = end(e);
      lo = Math.min(lo, s.getHours());
      hi = Math.max(hi, en.getHours() + (en.getMinutes() ? 1 : 0));
    }
    return { lo, hi: Math.min(24, Math.max(hi, lo + 1)) };
  });
  readonly hours = computed(() => {
    const { lo, hi } = this.hourRange();
    return Array.from({ length: hi - lo }, (_, i) => lo + i);
  });
  hourLabel(h: number) {
    return String(h).padStart(2, '0') + ':00';
  }
  box(e: SalesActivity) {
    const s = new Date(e.startsAt);
    const top = (s.getHours() + s.getMinutes() / 60 - this.hourRange().lo) * this.HOUR_PX;
    const mins = Math.max(20, e.durationMinutes);
    return {
      top: Math.max(0, top) + 'px',
      height: Math.max(22, (mins / 60) * this.HOUR_PX - 2) + 'px',
      short: mins < 50,
    };
  }
  isToday(d: Date) {
    return dateKey(d) === dateKey(new Date());
  }
  nowTop() {
    const n = new Date();
    const v = (n.getHours() + n.getMinutes() / 60 - this.hourRange().lo) * this.HOUR_PX;
    return v >= 0 && v <= this.hours().length * this.HOUR_PX ? v + 'px' : null;
  }
  dayCount(d: Date) {
    return this.eventsByDay().get(dateKey(d))?.length ?? 0;
  }
  dayName(d: Date) {
    return new Intl.DateTimeFormat(this.ar() ? 'ar-EG' : 'en-GB', { weekday: 'short' }).format(d);
  }
  /** Click an empty slot: book on that day at that hour. */
  slot(ev: MouseEvent, d: Date) {
    if (!this.canManage()) return;
    const box = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    const h = Math.floor((ev.clientY - box.top) / this.HOUR_PX) + this.hourRange().lo;
    this.openNew(d);
    this.draft.startTime = String(Math.min(23, h)).padStart(2, '0') + ':00';
    this.draft.endTime = String(Math.min(23, h + 1)).padStart(2, '0') + ':00';
  }
  /** What's next from now (the coming weeks), whatever week is on screen. */
  readonly upcoming = signal<SalesActivity[]>([]);
  readonly upNext = computed(() => {
    const now = Date.now();
    return this.upcoming()
      .filter((e) => this.typeFilter() === 'all' || e.kind === this.typeFilter())
      .filter((e) => e.status === 'open' && end(e).getTime() >= now)
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
      .slice(0, 5);
  });
  dayShort(s: string) {
    const d = new Date(s);
    if (dateKey(d) === dateKey(new Date())) return this.t('Today', 'اليوم');
    return new Intl.DateTimeFormat(this.ar() ? 'ar-EG-u-nu-latn' : 'en-GB', {
      weekday: 'short',
      day: 'numeric',
    }).format(d);
  }
  when(e: SalesActivity) {
    return (
      new Intl.DateTimeFormat(this.ar() ? 'ar-EG-u-nu-latn' : 'en-GB', {
        weekday: 'long',
        day: 'numeric',
        month: 'short',
      }).format(new Date(e.startsAt)) +
      ' · ' +
      this.time(e.startsAt) +
      '–' +
      this.time(end(e))
    );
  }
  statusName(s: SalesActivity['status']) {
    return s === 'done'
      ? this.t('Done', 'تم')
      : s === 'cancelled'
        ? this.t('Canceled', 'ملغى')
        : this.t('Scheduled', 'مجدول');
  }
  openLead() {
    void this.router.navigate(['/admin/sales-leads']);
  }

  // ---- event card ----
  readonly selected = signal<SalesActivity | null>(null);
  open(e: SalesActivity) {
    this.selected.set(e);
  }
  closeCard() {
    this.selected.set(null);
  }

  // ---- new / reschedule ----
  readonly newOpen = signal(false);
  readonly editing = signal<SalesActivity | null>(null);
  readonly formError = signal('');
  readonly saving = signal(false);
  draft = {
    kind: 'call' as ActivityKind,
    title: '',
    date: '',
    startTime: '10:00',
    endTime: '10:30',
    leadId: '',
    ownerId: '',
    notes: '',
  };
  leadSearch = '';
  readonly leadMatches = signal<SalesLead[]>([]);
  openNew(day?: Date, e?: SalesActivity) {
    this.editing.set(e ?? null);
    const base = day ?? (e ? new Date(e.startsAt) : new Date());
    this.draft = e
      ? {
          kind: e.kind,
          title: e.title,
          date: dateKey(new Date(e.startsAt)),
          startTime: this.time(e.startsAt),
          endTime: this.time(end(e)),
          leadId: e.leadId,
          ownerId: e.ownerId,
          notes: e.notes ?? '',
        }
      : {
          kind: 'call',
          title: '',
          date: dateKey(base),
          startTime: '10:00',
          endTime: '10:30',
          leadId: '',
          ownerId: '',
          notes: '',
        };
    this.leadSearch = e ? e.leadName + (e.leadCompany ? ' · ' + e.leadCompany : '') : '';
    this.leadMatches.set([]);
    this.formError.set('');
    this.selected.set(null);
    this.newOpen.set(true);
  }
  closeNew() {
    if (!this.saving()) this.newOpen.set(false);
  }
  async findLeads() {
    this.draft.leadId = '';
    const q = this.leadSearch.trim();
    if (q.length < 2) return this.leadMatches.set([]);
    try {
      this.leadMatches.set((await this.api.leads({ search: q, limit: 8 })).items);
    } catch {
      this.leadMatches.set([]);
    }
  }
  pickLead(l: SalesLead) {
    this.draft.leadId = l.id;
    this.leadSearch = l.fullName + (l.companyName ? ' · ' + l.companyName : '');
    this.leadMatches.set([]);
  }
  private at(date: string, time: string) {
    return new Date(date + 'T' + time + ':00');
  }
  async submit() {
    if (this.saving()) return;
    const start = this.at(this.draft.date, this.draft.startTime);
    const minutes = Math.round(
      (this.at(this.draft.date, this.draft.endTime).getTime() - start.getTime()) / 60000,
    );
    if (!this.draft.leadId) return this.formError.set(this.t('Pick a lead.', 'اختر عميلًا.'));
    if (isNaN(minutes) || minutes < 5 || minutes > 480)
      return this.formError.set(
        this.t(
          'End must be 5 minutes to 8 hours after the start.',
          'النهاية لازم تكون بعد البداية بـ 5 دقائق إلى 8 ساعات.',
        ),
      );
    this.saving.set(true);
    this.formError.set('');
    try {
      const body = {
        title: this.draft.title.trim() || this.typeNames()[this.draft.kind],
        startsAt: start.toISOString(),
        durationMinutes: minutes,
        notes: this.draft.notes.trim() || null,
      };
      const current = this.editing();
      if (current) await this.api.changeActivity(current.id, { ...body, version: current.version });
      else
        await this.api.addActivity({
          ...body,
          leadId: this.draft.leadId,
          kind: this.draft.kind,
          ...(this.draft.ownerId ? { ownerId: this.draft.ownerId } : {}),
        });
      this.newOpen.set(false);
      await this.reload();
      this.flash(this.t('Event saved', 'تم حفظ الحدث'));
    } catch (e) {
      this.formError.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
  async setStatus(e: SalesActivity, status: 'done' | 'cancelled' | 'open') {
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    try {
      await this.api.changeActivity(e.id, { version: e.version, status });
      this.selected.set(null);
      await this.reload();
    } catch (err) {
      this.error.set((err as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
  private flash(msg: string) {
    this.toast.set(msg);
    setTimeout(() => this.toast() === msg && this.toast.set(''), 3000);
  }
}
