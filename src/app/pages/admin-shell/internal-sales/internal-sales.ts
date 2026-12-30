import { Component, HostListener, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { AdminUiState } from '../admin-ui-state';
import {
  InternalSalesApi,
  type ActivityKind,
  type SalesActivity,
  type SalesLead,
  type SalesOptions,
  type SalesStage,
} from '../../../internal-sales-api.service';

type View = 'leads' | 'pipeline' | 'calendar';
const STAGE_NAMES: Record<SalesStage, [string, string]> = {
  new: ['New', 'جديد'],
  contacted: ['Contacted', 'تم التواصل'],
  demo_scheduled: ['Demo booked', 'ديمو محجوز'],
  demo_done: ['Demo done', 'تم الديمو'],
  proposal: ['Proposal', 'عرض سعر'],
  won: ['Won', 'تم البيع'],
  lost: ['Lost', 'خسارة'],
};
const SOURCE_NAMES: Record<string, [string, string]> = {
  campaign: ['Campaign', 'حملة'],
  website: ['Website', 'الموقع'],
  referral: ['Referral', 'ترشيح'],
  event: ['Event', 'فعالية'],
  cold_outreach: ['Cold outreach', 'تواصل مباشر'],
  manual: ['Added by hand', 'إضافة يدوية'],
};
const TYPE_NAMES: Record<string, [string, string]> = {
  brokerage: ['Brokerage', 'وساطة عقارية'],
  office: ['Real estate office', 'مكتب عقارات'],
  developer: ['Developer', 'مطوّر'],
  other: ['Other', 'أخرى'],
};
const KIND_NAMES: Record<ActivityKind, [string, string]> = {
  call: ['Call', 'مكالمة'],
  meeting: ['Meeting', 'اجتماع'],
  demo: ['Demo', 'ديمو'],
  follow_up: ['Follow-up', 'متابعة'],
};
const SKIP_NAMES: Record<string, [string, string]> = {
  duplicate: ['already a lead', 'موجود بالفعل'],
  missing_name: ['no name', 'بدون اسم'],
  missing_contact: ['no phone or email', 'بدون هاتف أو بريد'],
  invalid_phone: ['phone not valid', 'رقم غير صحيح'],
};
/** CSV header → lead field. Campaign exports (Meta, Google, sheets) name columns differently. */
const HEADERS: [RegExp, string][] = [
  [/^(full[ _]?name|name|الاسم|اسم)/i, 'fullName'],
  [/(phone|mobile|whats|رقم|موبايل|هاتف)/i, 'phone'],
  [/(e-?mail|بريد)/i, 'email'],
  [/(company|business|شركة)/i, 'companyName'],
  [/(city|مدينة)/i, 'city'],
  [/(campaign|حملة)/i, 'campaign'],
  [/(team|size|agents|عدد)/i, 'teamSize'],
  [/(type|نوع)/i, 'companyType'],
  [/(note|comment|ملاحظ)/i, 'notes'],
];

const emptyLead = () => ({
  fullName: '',
  companyName: '',
  phone: '',
  email: '',
  city: '',
  companyType: '',
  teamSize: '' as string | number,
  source: 'campaign',
  campaign: '',
  notes: '',
  ownerId: '' as string,
  stage: 'new' as SalesStage,
});

/** Mujez's internal sales: leads, pipeline and calendar (route data `view`). */
@Component({
  selector: 'app-internal-sales',
  imports: [FormsModule],
  templateUrl: './internal-sales.html',
  styleUrls: ['../admin-ui.scss', '../admin-table.scss', './internal-sales.scss'],
})
export class InternalSales {
  readonly ui = inject(AdminUiState);
  private readonly api = inject(InternalSalesApi);
  readonly view = signal<View>(
    (inject(ActivatedRoute).snapshot.data['view'] as View | undefined) ?? 'leads',
  );
  readonly ar = computed(() => this.ui.lang() === 'ar');
  readonly options = signal<SalesOptions | null>(null);
  readonly leads = signal<SalesLead[]>([]);
  readonly stageCounts = signal<Record<string, number>>({});
  readonly total = signal(0);
  readonly page = signal(1);
  readonly limit = 50;
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly toast = signal('');
  readonly stage = signal<SalesStage | ''>('');
  ownerFilter = '';
  sourceFilter = '';
  search = '';
  private generation = 0;
  readonly pages = computed(() => Math.max(1, Math.ceil(this.total() / this.limit)));
  readonly stages = computed(
    () => this.options()?.stages ?? (Object.keys(STAGE_NAMES) as SalesStage[]),
  );
  readonly can = computed(
    () => this.options()?.can ?? { leads: false, pipeline: false, calendar: false },
  );

  constructor() {
    void this.init();
  }
  private async init() {
    try {
      this.options.set(await this.api.options());
    } catch (e) {
      this.error.set((e as Error).message);
      return;
    }
    if (this.view() === 'calendar') await this.loadWeek();
    else await this.load();
  }
  t(en: string, ar: string) {
    return this.ar() ? ar : en;
  }
  stageName(s: string) {
    return STAGE_NAMES[s as SalesStage]?.[this.ar() ? 1 : 0] ?? s;
  }
  sourceName(s: string) {
    return SOURCE_NAMES[s]?.[this.ar() ? 1 : 0] ?? s;
  }
  typeName(s: string | null) {
    return s ? (TYPE_NAMES[s]?.[this.ar() ? 1 : 0] ?? s) : '';
  }
  kindName(s: string) {
    return KIND_NAMES[s as ActivityKind]?.[this.ar() ? 1 : 0] ?? s;
  }
  skipName(s: string) {
    return SKIP_NAMES[s]?.[this.ar() ? 1 : 0] ?? s;
  }
  date(v: string | null, withTime = true) {
    if (!v) return '—';
    return new Date(v).toLocaleString(this.ar() ? 'ar-EG' : 'en-GB', {
      timeZone: 'Africa/Cairo',
      day: 'numeric',
      month: 'short',
      ...(withTime ? { hour: '2-digit', minute: '2-digit' } : { year: 'numeric' }),
    });
  }
  time(v: string) {
    return new Date(v).toLocaleTimeString(this.ar() ? 'ar-EG' : 'en-GB', {
      timeZone: 'Africa/Cairo',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  private fail(e: unknown) {
    this.error.set((e as Error).message);
  }
  private flash(msg: string) {
    this.toast.set(msg);
    setTimeout(() => this.toast() === msg && this.toast.set(''), 4000);
  }

  // ---------- Leads & pipeline ----------
  async load() {
    const n = ++this.generation;
    this.loading.set(true);
    this.error.set('');
    try {
      const board = this.view() === 'pipeline';
      const r = await this.api.leads({
        search: this.search.trim(),
        stage: board ? undefined : this.stage() || undefined,
        ownerId: this.ownerFilter || undefined,
        source: this.sourceFilter || undefined,
        page: board ? 1 : this.page(),
        limit: board ? 500 : this.limit,
      });
      if (n !== this.generation) return;
      this.leads.set(r.items);
      this.total.set(r.total);
      this.stageCounts.set(r.stages);
    } catch (e) {
      if (n === this.generation) this.fail(e);
    } finally {
      if (n === this.generation) this.loading.set(false);
    }
  }
  allCount() {
    return Object.values(this.stageCounts()).reduce((a, b) => a + b, 0);
  }
  filterStage(s: SalesStage | '') {
    this.stage.set(s);
    this.page.set(1);
    void this.load();
  }
  applyFilters() {
    this.page.set(1);
    void this.load();
  }
  paginate(d: number) {
    const next = this.page() + d;
    if (next < 1 || next > this.pages() || this.loading()) return;
    this.page.set(next);
    void this.load();
  }
  column(s: SalesStage) {
    return this.leads().filter((l) => l.stage === s);
  }

  // Drag a card to another column; "lost" asks why first.
  dragging: SalesLead | null = null;
  readonly overStage = signal<SalesStage | null>(null);
  drag(l: SalesLead) {
    this.dragging = l;
  }
  async drop(s: SalesStage) {
    const l = this.dragging;
    this.dragging = null;
    this.overStage.set(null);
    if (l && l.stage !== s) await this.moveStage(l, s);
  }
  readonly lostFor = signal<{ lead: SalesLead } | null>(null);
  lostReason = '';
  async moveStage(l: SalesLead, s: SalesStage) {
    if (s === 'lost') {
      this.lostReason = '';
      this.lostFor.set({ lead: l });
      return;
    }
    await this.saveLead(l, { stage: s });
  }
  /** Cancelled: re-render the drawer so its stage select shows the real stage again. */
  cancelLost() {
    this.lostFor.set(null);
    const s = this.selected();
    if (s) this.selected.set({ ...s });
  }
  async confirmLost() {
    const f = this.lostFor();
    if (!f || this.lostReason.trim().length < 2) return;
    if (await this.saveLead(f.lead, { stage: 'lost', lostReason: this.lostReason.trim() }))
      this.lostFor.set(null);
  }
  private async saveLead(l: SalesLead, body: Record<string, unknown>) {
    if (this.saving()) return false;
    this.saving.set(true);
    this.error.set('');
    try {
      const r = await this.api.update(l.id, { ...body, version: l.version });
      this.leads.update((xs) => xs.map((x) => (x.id === r.id ? { ...x, ...r } : x)));
      if (this.selected()?.id === r.id) this.selected.set({ ...this.selected()!, ...r });
      void this.load();
      return true;
    } catch (e) {
      this.fail(e);
      return false;
    } finally {
      this.saving.set(false);
    }
  }

  // ---------- Lead drawer ----------
  readonly selected = signal<SalesLead | null>(null);
  readonly editing = signal(false);
  form = emptyLead();
  async open(l: SalesLead) {
    this.selected.set(l);
    this.editing.set(false);
    this.error.set('');
    try {
      this.selected.set(await this.api.lead(l.id));
    } catch (e) {
      this.fail(e);
    }
  }
  close() {
    if (this.saving()) return;
    this.selected.set(null);
    this.editing.set(false);
  }
  @HostListener('document:keydown.escape') escape() {
    if (this.lostFor()) this.cancelLost();
    else if (this.activityDialog()) this.activityDialog.set(null);
    else if (this.creating()) this.creating.set(false);
    else if (this.importing()) this.importing.set(false);
    else this.close();
  }
  startEdit(l: SalesLead) {
    this.form = {
      fullName: l.fullName,
      companyName: l.companyName ?? '',
      phone: l.phone ?? '',
      email: l.email ?? '',
      city: l.city ?? '',
      companyType: l.companyType ?? '',
      teamSize: l.teamSize ?? '',
      source: l.source,
      campaign: l.campaign ?? '',
      notes: l.notes ?? '',
      ownerId: l.ownerId ?? '',
      stage: l.stage,
    };
    this.editing.set(true);
  }
  private body(f: ReturnType<typeof emptyLead>, edit: boolean) {
    const v = (s: string) => s.trim() || (edit ? null : undefined);
    const size = String(f.teamSize).trim();
    return {
      fullName: f.fullName.trim(),
      companyName: v(f.companyName),
      phone: v(f.phone),
      email: v(f.email),
      city: v(f.city),
      companyType: f.companyType || (edit ? null : undefined),
      teamSize: size ? Number(size) : edit ? null : undefined,
      source: f.source,
      campaign: v(f.campaign),
      notes: v(f.notes),
    };
  }
  async saveEdit() {
    const l = this.selected();
    if (!l || !this.form.fullName.trim()) return;
    if (await this.saveLead(l, this.body(this.form, true))) this.editing.set(false);
  }
  async assign(l: SalesLead, ownerId: string) {
    await this.saveLead(l, { ownerId: ownerId || null });
  }
  async archive(l: SalesLead) {
    if (this.saving()) return;
    this.saving.set(true);
    try {
      await this.api.archive(l.id, l.version);
      this.selected.set(null);
      this.flash(this.t('Lead archived.', 'تمت أرشفة العميل.'));
      await this.load();
    } catch (e) {
      this.fail(e);
    } finally {
      this.saving.set(false);
    }
  }
  readonly confirmArchive = signal(false);

  // ---------- New lead ----------
  readonly creating = signal(false);
  newForm = emptyLead();
  openCreate() {
    this.newForm = emptyLead();
    this.error.set('');
    this.creating.set(true);
  }
  async create() {
    const f = this.newForm;
    if (!f.fullName.trim() || (!f.phone.trim() && !f.email.trim()) || this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    try {
      const body: Record<string, unknown> = { ...this.body(f, false), stage: f.stage };
      if (this.options()?.canSeeAll) body['ownerId'] = f.ownerId || null;
      const r = await this.api.create(body);
      this.creating.set(false);
      this.flash(this.t(`${r.fullName} added.`, `تمت إضافة ${r.fullName}.`));
      await this.load();
    } catch (e) {
      this.fail(e);
    } finally {
      this.saving.set(false);
    }
  }

  // ---------- CSV import ----------
  readonly importing = signal(false);
  readonly importRows = signal<Record<string, string>[]>([]);
  readonly importColumns = signal<string[]>([]);
  readonly importResult = signal<{
    created: number;
    skipped: { row: number; reason: string }[];
  } | null>(null);
  importCampaign = '';
  importFile = '';
  openImport() {
    this.importRows.set([]);
    this.importColumns.set([]);
    this.importResult.set(null);
    this.importCampaign = '';
    this.importFile = '';
    this.error.set('');
    this.importing.set(true);
  }
  async readCsv(ev: Event) {
    const file = (ev.target as HTMLInputElement).files?.[0];
    if (!file) return;
    this.importFile = file.name;
    this.importResult.set(null);
    const rows = parseCsv(await file.text());
    if (rows.length < 2) {
      this.importRows.set([]);
      this.error.set(
        this.t('The file has no rows under the header.', 'الملف ليس به صفوف تحت العناوين.'),
      );
      return;
    }
    const map = rows[0].map((h) => HEADERS.find(([re]) => re.test(h.trim()))?.[1] ?? '');
    this.importColumns.set([...new Set(map.filter(Boolean))]);
    this.importRows.set(
      rows
        .slice(1)
        .filter((r) => r.some((c) => c.trim()))
        .slice(0, 1000)
        .map((r) => {
          const o: Record<string, string> = {};
          map.forEach((k, i) => {
            if (k && !o[k] && r[i]?.trim()) o[k] = r[i].trim();
          });
          return o;
        }),
    );
    this.error.set(
      this.importColumns().includes('fullName')
        ? ''
        : this.t(
            'No name column found. Name the first row’s columns, e.g. Name, Phone, Email, Company.',
            'لم يتم العثور على عمود الاسم. اكتب عناوين الأعمدة في أول صف، مثل: الاسم، الهاتف، البريد، الشركة.',
          ),
    );
  }
  async runImport() {
    if (!this.importRows().length || this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    try {
      this.importResult.set(
        await this.api.import({
          rows: this.importRows(),
          campaign: this.importCampaign.trim() || undefined,
          source: 'campaign',
        }),
      );
      await this.load();
    } catch (e) {
      this.fail(e);
    } finally {
      this.saving.set(false);
    }
  }

  // ---------- Calendar ----------
  readonly weekStart = signal(startOfWeek(new Date()));
  readonly activities = signal<SalesActivity[]>([]);
  calendarOwner = '';
  readonly days = computed(() =>
    Array.from({ length: 7 }, (_, i) => {
      const d = new Date(this.weekStart());
      d.setDate(d.getDate() + i);
      return d;
    }),
  );
  dayLabel(d: Date) {
    return d.toLocaleDateString(this.ar() ? 'ar-EG' : 'en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    });
  }
  isToday(d: Date) {
    return d.toDateString() === new Date().toDateString();
  }
  onDay(d: Date) {
    return this.activities().filter(
      (a) => new Date(a.startsAt).toDateString() === d.toDateString(),
    );
  }
  async loadWeek() {
    const n = ++this.generation;
    this.loading.set(true);
    this.error.set('');
    const to = new Date(this.weekStart());
    to.setDate(to.getDate() + 7);
    try {
      const r = await this.api.calendar(
        this.weekStart().toISOString(),
        to.toISOString(),
        this.calendarOwner || undefined,
      );
      if (n === this.generation) this.activities.set(r.items);
    } catch (e) {
      if (n === this.generation) this.fail(e);
    } finally {
      if (n === this.generation) this.loading.set(false);
    }
  }
  shiftWeek(d: number) {
    const s = new Date(this.weekStart());
    s.setDate(s.getDate() + d * 7);
    this.weekStart.set(d === 0 ? startOfWeek(new Date()) : s);
    void this.loadWeek();
  }

  // Book or edit an activity: from the calendar (pick a lead) or from a lead.
  readonly activityDialog = signal<{ activity?: SalesActivity; lead?: SalesLead } | null>(null);
  act = { leadId: '', kind: 'call' as ActivityKind, title: '', at: '', duration: 30, notes: '' };
  leadSearch = '';
  readonly leadMatches = signal<SalesLead[]>([]);
  openActivity(opts: { activity?: SalesActivity; lead?: SalesLead; day?: Date }) {
    this.error.set('');
    const a = opts.activity;
    const at = a ? new Date(a.startsAt) : nextSlot(opts.day);
    this.act = {
      leadId: a?.leadId ?? opts.lead?.id ?? '',
      kind: a?.kind ?? 'call',
      title: a?.title ?? '',
      at: toLocalInput(at),
      duration: a?.durationMinutes ?? 30,
      notes: a?.notes ?? '',
    };
    this.leadSearch = '';
    this.leadMatches.set([]);
    this.activityDialog.set({ activity: a, lead: opts.lead });
  }
  async findLeads() {
    const q = this.leadSearch.trim();
    if (q.length < 2) return this.leadMatches.set([]);
    try {
      this.leadMatches.set((await this.api.leads({ search: q, limit: 8 })).items);
    } catch {
      this.leadMatches.set([]);
    }
  }
  pickLead(l: SalesLead) {
    this.act.leadId = l.id;
    this.leadSearch = l.fullName + (l.companyName ? ' · ' + l.companyName : '');
    this.leadMatches.set([]);
  }
  async saveActivity() {
    const d = this.activityDialog();
    if (!d || this.saving() || !this.act.leadId || !this.act.at) return;
    const title = this.act.title.trim() || this.kindName(this.act.kind);
    this.saving.set(true);
    this.error.set('');
    try {
      const body = {
        title,
        startsAt: new Date(this.act.at).toISOString(),
        durationMinutes: Number(this.act.duration) || 30,
        notes: this.act.notes.trim() || null,
      };
      if (d.activity)
        await this.api.changeActivity(d.activity.id, { ...body, version: d.activity.version });
      else await this.api.addActivity({ ...body, leadId: this.act.leadId, kind: this.act.kind });
      this.activityDialog.set(null);
      this.flash(this.t('Saved to the calendar.', 'تم الحفظ في التقويم.'));
      await this.refreshAfterActivity();
    } catch (e) {
      this.fail(e);
    } finally {
      this.saving.set(false);
    }
  }
  async setActivityStatus(a: SalesActivity, status: 'done' | 'cancelled' | 'open') {
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    try {
      await this.api.changeActivity(a.id, { version: a.version, status });
      this.activityDialog.set(null);
      await this.refreshAfterActivity();
    } catch (e) {
      this.fail(e);
    } finally {
      this.saving.set(false);
    }
  }
  private async refreshAfterActivity() {
    if (this.view() === 'calendar') await this.loadWeek();
    else await this.load();
    const s = this.selected();
    if (s) this.selected.set(await this.api.lead(s.id).catch(() => s));
  }
  ownerName(id: string | null) {
    return (
      this.options()?.owners.find((o) => o.id === id)?.name ?? this.t('Unassigned', 'غير مسند')
    );
  }
}

function startOfWeek(d: Date) {
  // Egypt's week starts on Saturday.
  const s = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  s.setDate(s.getDate() - ((s.getDay() + 1) % 7));
  return s;
}
function nextSlot(day?: Date) {
  const d = day ? new Date(day) : new Date();
  if (day) d.setHours(11, 0, 0, 0);
  else d.setHours(d.getHours() + 1, 0, 0, 0);
  return d;
}
function toLocalInput(d: Date) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
/** Small RFC 4180 reader: quoted fields, escaped quotes, commas/semicolons/tabs, CRLF. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const first = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows: string[][] = [];
  let row: string[] = [],
    cell = '',
    quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}
