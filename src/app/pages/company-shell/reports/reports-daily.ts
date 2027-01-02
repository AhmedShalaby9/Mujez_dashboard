import { DateTimePicker } from '../../../shared/date-time-picker';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { SalesApi } from '../../../sales-api.service';
import { CompanyUiState } from '../company-ui-state';

export interface DailyNumbers {
  pulls: number;
  pulled: number;
  coldReceived: number;
  coldHeld: number;
  coldWorked: number;
  coldUntouched: number;
  coldActioned: number;
  coldActions: number;
  leadsReceived: number;
  leadsHeld: number;
  leadsWorked: number;
  leadsUntouched: number;
  leadsActioned: number;
  leadActions: number;
  overdueFollowUps: number;
  calls: number;
  reached: number;
  interested: number;
  intoLeads: number;
  totalActions: number;
}
export interface DailyAgent extends DailyNumbers {
  id: string;
  name: string;
  teamId: string | null;
  lastActionAt: string | null;
}
export interface DailyTeam extends DailyNumbers {
  id: string | null;
  name: string;
  agents: number;
}
export interface DailyReport {
  date: string;
  today: boolean;
  asOf: string;
  scope: 'company' | 'team';
  teamId: string | null;
  pullEnabled: boolean;
  summary: DailyNumbers;
  hours: { hour: number; actions: number }[];
  teams: DailyTeam[];
  agents: DailyAgent[];
  filters: {
    teams: { id: string; name: string }[];
    agents: { id: string; name: string; teamId: string | null }[];
  };
}
type Col = {
  key: string;
  en: string;
  ar: string;
  group?: 'cold' | 'leads';
  now?: boolean;
  tip: string;
  pulls?: boolean;
};
type Row = (DailyAgent | DailyTeam) & { kind: 'team' | 'agent'; key: string };

/** Glossary: one definition per number, used by every ⓘ and the side panel. */
export const GLOSSARY: Record<string, { en: [string, string]; ar: [string, string] }> = {
  held: {
    en: ['Held now', 'Assigned to the agent now and still open. Worked on + untouched.'],
    ar: ['معاه دلوقتي', 'المسند للموظف حاليًا ولسه مفتوح. تم العمل عليه + لم يُلمس.'],
  },
  actioned: {
    en: [
      'Actioned',
      'Called, status changed, note or follow-up set on the chosen day. It can be more or less than Held: an item can be worked today and then converted or closed.',
    ],
    ar: [
      'اتعمل عليه',
      'اتصال أو تغيير حالة أو ملاحظة أو متابعة في اليوم المختار. ممكن يكون أكتر أو أقل من «معاه دلوقتي»؛ ممكن يتعمل عليه النهارده وبعدين يتحول أو يتقفل.',
    ],
  },
  coldUntouched: {
    en: [
      'Untouched cold calls',
      'Held now but never called, no status and no follow-up. As of now.',
    ],
    ar: [
      'كولد كولز لم تُلمس',
      'معاه دلوقتي ولم يتم الاتصال بها ولا حالة ولا متابعة. حسب الوضع الحالي.',
    ],
  },
  leadsUntouched: {
    en: ['Untouched leads', 'Held now with no activity since it was assigned. As of now.'],
    ar: ['عملاء لم يُلمسوا', 'معاه دلوقتي ومفيش أي نشاط عليه من وقت ما اتسند. حسب الوضع الحالي.'],
  },
  overdue: {
    en: [
      'Overdue follow-ups',
      'Lead follow-up tasks and cold-call callbacks past their time, still open. As of now.',
    ],
    ar: [
      'متابعات متأخرة',
      'مهام متابعة العملاء ومتابعات الكولد كولز اللي ميعادها فات ولسه مفتوحة. حسب الوضع الحالي.',
    ],
  },
  pull: {
    en: ['Pull', "An agent takes a batch of cold calls from their Team Leader's queue."],
    ar: ['سحب', 'الموظف بياخد مجموعة كولد كولز من قائمة التيم ليدر بتاعه.'],
  },
  received: {
    en: ['Received', 'Cold calls given to the agent, and leads assigned to them, on that day.'],
    ar: ['استلم', 'الكولد كولز اللي اتسندت للموظف والعملاء اللي اتسندوا له في اليوم ده.'],
  },
  calls: {
    en: [
      'Calls → into leads',
      'Cold calls logged that day; reached = answered, WhatsApp, interested, call back, not interested or closed outside; into leads = moved to the pipeline or converted.',
    ],
    ar: [
      'المكالمات ← لعملاء',
      'مكالمات الكولد كولز المسجلة في اليوم؛ تم الرد = رد أو واتساب أو مهتم أو إعادة اتصال أو غير مهتم أو أُغلقت خارج المكتب؛ لعملاء = اتنقلت للـPipeline أو اتحولت.',
    ],
  },
  total: {
    en: ['Total actions', 'Every cold-call action plus every lead action on that day.'],
    ar: ['إجمالي الإجراءات', 'كل إجراء على الكولد كولز + كل إجراء على العملاء في اليوم ده.'],
  },
  last: {
    en: ['Last action', "Time of the agent's most recent action that day, Cairo time."],
    ar: ['آخر إجراء', 'وقت آخر إجراء للموظف في اليوم ده، بتوقيت القاهرة.'],
  },
};

const COLS: Col[] = [
  { key: 'pulled', en: 'Pulls', ar: 'سحب', tip: 'pull', pulls: true },
  { key: 'coldReceived', en: 'Received', ar: 'استلم', group: 'cold', tip: 'received' },
  { key: 'coldActioned', en: 'Actioned', ar: 'اتعمل عليه', group: 'cold', tip: 'actioned' },
  { key: 'coldHeld', en: 'Held', ar: 'معاه', group: 'cold', now: true, tip: 'held' },
  { key: 'leadsReceived', en: 'Received', ar: 'استلم', group: 'leads', tip: 'received' },
  { key: 'leadsActioned', en: 'Actioned', ar: 'اتعمل عليه', group: 'leads', tip: 'actioned' },
  { key: 'leadsHeld', en: 'Held', ar: 'معاه', group: 'leads', now: true, tip: 'held' },
  { key: 'overdueFollowUps', en: 'Overdue F/U', ar: 'متابعات متأخرة', now: true, tip: 'overdue' },
  { key: 'calls', en: 'Calls', ar: 'مكالمات', tip: 'calls' },
  { key: 'intoLeads', en: 'Into leads', ar: 'لعملاء', tip: 'calls' },
  { key: 'totalActions', en: 'Total actions', ar: 'الإجراءات', tip: 'total' },
  { key: 'lastActionAt', en: 'Last action', ar: 'آخر إجراء', tip: 'last' },
];

const cairoDay = (shift = 0) => {
  const d = new Date(Date.now() + shift * 86400000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(d);
};

@Component({
  selector: 'app-reports-daily',
  imports: [DateTimePicker, FormsModule],
  templateUrl: './reports-daily.html',
  styleUrls: ['../company-ui.scss', './reports-daily.scss'],
})
export class ReportsDaily {
  private readonly api = inject(SalesApi);
  private readonly ui = inject(CompanyUiState);
  readonly ar = computed(() => this.ui.lang() === 'ar');
  t(en: string, ar: string) {
    return this.ar() ? ar : en;
  }

  readonly date = signal(cairoDay());
  readonly teamId = signal('');
  readonly agentId = signal('');
  readonly data = signal<DailyReport | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly sort = signal('untouched');
  readonly dir = signal<1 | -1>(-1);
  readonly open = signal<Record<string, boolean>>({});
  readonly tip = signal('');
  readonly glossary = signal(false);
  readonly toast = signal('');
  readonly today = cairoDay();
  readonly yesterday = cairoDay(-1);
  readonly glossaryKeys = Object.keys(GLOSSARY);

  constructor() {
    effect(() => {
      const q = { date: this.date(), teamId: this.teamId(), agentId: this.agentId() };
      untracked(() => this.load(q));
    });
  }
  private seq = 0;
  async load(q = { date: this.date(), teamId: this.teamId(), agentId: this.agentId() }) {
    const n = ++this.seq;
    this.loading.set(true);
    this.error.set('');
    try {
      const query: Record<string, string> = { date: q.date };
      if (q.teamId) query['teamId'] = q.teamId;
      if (q.agentId) query['agentId'] = q.agentId;
      const r = (await this.api.get('reports/daily', query)) as DailyReport;
      if (n !== this.seq) return;
      this.data.set(r);
      if (r.scope === 'company' && Object.keys(this.open()).length === 0) {
        // Open the team with the most untouched work, so problems show first.
        const top = [...r.teams].sort((a, b) => untouched(b) - untouched(a))[0];
        if (top) this.open.set({ [top.id ?? 'none']: true });
      }
    } catch (e: any) {
      if (n !== this.seq) return;
      this.error.set(
        e?.status === 403
          ? this.t("You don't have access to this report.", 'مش متاح لك تشوف التقرير ده.')
          : e?.message || this.t('Could not load the report.', 'تعذّر تحميل التقرير.'),
      );
    } finally {
      if (n === this.seq) this.loading.set(false);
    }
  }

  setDate(d: string) {
    if (!d || d > this.today) return;
    this.date.set(d);
  }
  setTeam(id: string) {
    this.teamId.set(id);
    this.agentId.set('');
  }
  readonly isToday = computed(() => this.date() === this.today);
  readonly showPulls = computed(() => !!this.data()?.pullEnabled);
  readonly leaderView = computed(() => this.data()?.scope === 'team');
  readonly cols = computed(() => COLS.filter((c) => !c.pulls || this.showPulls()));
  readonly gridCols = computed(
    () => `minmax(220px, 1.6fr) repeat(${this.cols().length}, minmax(84px, 1fr))`,
  );
  readonly agentOptions = computed(() => {
    const d = this.data();
    if (!d) return [];
    const team = this.teamId();
    return d.filters.agents.filter((a) => !team || a.teamId === team);
  });
  readonly updated = computed(() => {
    const d = this.data();
    return d
      ? new Intl.DateTimeFormat(this.ar() ? 'ar-EG' : 'en-GB', {
          hour: '2-digit',
          minute: '2-digit',
          timeZone: 'Africa/Cairo',
        }).format(new Date(d.asOf))
      : '';
  });
  readonly dayLabel = computed(() =>
    new Intl.DateTimeFormat(this.ar() ? 'ar-EG' : 'en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    }).format(new Date(this.date() + 'T00:00:00Z')),
  );
  readonly empty = computed(() => {
    const d = this.data();
    return (
      !!d &&
      d.summary.totalActions === 0 &&
      d.summary.coldHeld === 0 &&
      d.summary.leadsHeld === 0 &&
      d.summary.pulls === 0
    );
  });

  readonly kpis = computed(() => {
    const d = this.data();
    if (!d) return [];
    const s = d.summary;
    const pct = (a: number, b: number) => (b ? Math.round((a * 100) / b) + '%' : '0%');
    const now = this.isToday() ? '' : this.t(' · now', ' · حاليًا');
    return [
      this.showPulls() && {
        key: 'pull',
        label: this.t('Cold calls pulled', 'كولد كولز مسحوبة'),
        value: s.pulled,
        sub: s.pulls + this.t(' pulls', ' مرة سحب'),
      },
      {
        key: 'actioned',
        label: this.t('Cold calls actioned', 'كولد كولز اتعمل عليها'),
        value: s.coldActioned,
        sub: this.t(`${s.coldHeld} held${now}`, `من ${s.coldHeld} معاهم${now}`),
      },
      {
        key: 'coldUntouched',
        label: this.t('Cold calls untouched', 'كولد كولز لم تُلمس') + now,
        value: s.coldUntouched,
        sub: this.t(
          `${pct(s.coldUntouched, s.coldHeld)} of held`,
          `${pct(s.coldUntouched, s.coldHeld)} من اللي معاهم`,
        ),
        attention: s.coldUntouched > 0,
      },
      {
        key: 'actioned',
        label: this.t('Leads actioned', 'عملاء اتعمل عليهم'),
        value: s.leadsActioned,
        sub: this.t(`${s.leadsHeld} held${now}`, `من ${s.leadsHeld} معاهم${now}`),
      },
      {
        key: 'leadsUntouched',
        label: this.t('Leads untouched', 'عملاء لم يُلمسوا') + now,
        value: s.leadsUntouched,
        sub: this.t(
          `+ ${s.overdueFollowUps} overdue follow-ups`,
          `+ ${s.overdueFollowUps} متابعة متأخرة`,
        ),
        attention: s.leadsUntouched + s.overdueFollowUps > 0,
      },
      {
        key: 'total',
        label: this.t('Total actions', 'إجمالي الإجراءات'),
        value: s.totalActions,
        sub: this.t(
          `${s.coldActions} cold calls · ${s.leadActions} leads`,
          `${s.coldActions} كولد كولز · ${s.leadActions} عملاء`,
        ),
      },
    ].filter((k): k is Exclude<typeof k, false> => !!k);
  });
  readonly funnel = computed(() => {
    const s = this.data()?.summary;
    if (!s) return [];
    const steps = [
      { en: 'Calls made', ar: 'مكالمات', n: s.calls },
      { en: 'Reached', ar: 'تم الرد', n: s.reached },
      { en: 'Interested', ar: 'مهتم', n: s.interested },
      { en: 'Into leads', ar: 'لعملاء', n: s.intoLeads },
    ];
    const top = Math.max(s.calls, 1);
    return steps.map((x, i) => ({
      label: this.t(x.en, x.ar),
      n: x.n,
      width: Math.max(2, Math.round((x.n * 100) / top)) + '%',
      pct: i && steps[i - 1].n ? Math.round((x.n * 100) / steps[i - 1].n) + '%' : '',
    }));
  });
  readonly hours = computed(() => {
    const h = this.data()?.hours ?? [];
    const shown = h.filter((x) => x.hour >= 8 && x.hour <= 23);
    const max = Math.max(1, ...shown.map((x) => x.actions));
    return shown.map((x) => ({
      ...x,
      height: Math.round((x.actions * 100) / max) + '%',
      label: String(x.hour).padStart(2, '0'),
    }));
  });

  private value(r: DailyAgent | DailyTeam, key: string): number {
    if (key === 'untouched') return untouched(r);
    if (key === 'lastActionAt') {
      const at = (r as DailyAgent).lastActionAt;
      return at ? Date.parse(at) : 0;
    }
    return Number((r as any)[key] ?? 0);
  }
  private sorted<T extends DailyAgent | DailyTeam>(rows: T[]) {
    const k = this.sort(),
      d = this.dir();
    return [...rows].sort(
      (a, b) => d * (this.value(a, k) - this.value(b, k)) || a.name.localeCompare(b.name),
    );
  }
  readonly rows = computed<Row[]>(() => {
    const d = this.data();
    if (!d) return [];
    const agentRow = (a: DailyAgent): Row => ({ ...a, kind: 'agent', key: 'a' + a.id });
    if (d.scope === 'team' || this.agentId()) return this.sorted(d.agents).map(agentRow);
    const out: Row[] = [];
    for (const team of this.sorted(d.teams)) {
      const id = team.id ?? 'none';
      out.push({ ...team, kind: 'team', key: 't' + id });
      if (this.open()[id])
        out.push(
          ...this.sorted(
            d.agents.filter((a) =>
              team.id === null
                ? !d.teams.some((t) => t.id !== null && t.id === a.teamId)
                : a.teamId === team.id,
            ),
          ).map(agentRow),
        );
    }
    return out;
  });
  toggle(r: Row) {
    const id = (r as DailyTeam).id ?? 'none';
    this.open.update((o) => ({ ...o, [id]: !o[id] }));
  }
  isOpen(r: Row) {
    return !!this.open()[(r as DailyTeam).id ?? 'none'];
  }
  sortBy(key: string) {
    if (this.sort() === key) this.dir.set(this.dir() === 1 ? -1 : 1);
    else {
      this.sort.set(key);
      this.dir.set(-1);
    }
  }
  arrow(key: string) {
    return this.sort() === key ? (this.dir() === -1 ? '↓' : '↑') : '';
  }
  colLabel(c: Col) {
    return this.t(c.en, c.ar) + (c.now && !this.isToday() ? this.t(' · now', ' · حاليًا') : '');
  }
  num(r: Row, key: string) {
    return Number((r as any)[key] ?? 0);
  }
  held(r: Row, group: 'cold' | 'leads') {
    return group === 'cold'
      ? { held: r.coldHeld, worked: r.coldWorked, untouched: r.coldUntouched }
      : { held: r.leadsHeld, worked: r.leadsWorked, untouched: r.leadsUntouched };
  }
  time(at: string | null) {
    return at
      ? new Intl.DateTimeFormat(this.ar() ? 'ar-EG' : 'en-GB', {
          hour: '2-digit',
          minute: '2-digit',
          timeZone: 'Africa/Cairo',
        }).format(new Date(at))
      : '—';
  }
  initials(name: string) {
    return name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0])
      .join('')
      .toUpperCase();
  }
  teamName(r: Row) {
    if (r.kind === 'team')
      return (r as DailyTeam).id === null ? this.t('No team', 'دون فريق') : r.name;
    const a = r as DailyAgent;
    return this.data()?.teams.find((t) => t.id === a.teamId)?.name ?? this.t('No team', 'دون فريق');
  }
  def(key: string) {
    const g = GLOSSARY[key];
    return g ? (this.ar() ? g.ar : g.en) : ['', ''];
  }
  showTip(id: string, ev?: Event) {
    ev?.stopPropagation();
    this.tip.set(this.tip() === id ? '' : id);
  }

  exportCsv() {
    const d = this.data();
    if (!d) return;
    const head = [
      'Agent',
      'Team',
      ...(d.pullEnabled ? ['Pulls', 'Cold calls pulled'] : []),
      'Cold calls received',
      'Cold calls actioned',
      'Cold calls held now',
      'Cold calls worked on',
      'Cold calls untouched',
      'Leads received',
      'Leads actioned',
      'Leads held now',
      'Leads worked on',
      'Leads untouched',
      'Overdue follow-ups',
      'Calls',
      'Reached',
      'Interested',
      'Into leads',
      'Total actions',
      'Last action (Cairo)',
    ];
    const rows = d.agents.map((a) => [
      a.name,
      d.teams.find((t) => t.id === a.teamId)?.name ?? 'No team',
      ...(d.pullEnabled ? [a.pulls, a.pulled] : []),
      a.coldReceived,
      a.coldActioned,
      a.coldHeld,
      a.coldWorked,
      a.coldUntouched,
      a.leadsReceived,
      a.leadsActioned,
      a.leadsHeld,
      a.leadsWorked,
      a.leadsUntouched,
      a.overdueFollowUps,
      a.calls,
      a.reached,
      a.interested,
      a.intoLeads,
      a.totalActions,
      a.lastActionAt ? this.time(a.lastActionAt) : '',
    ]);
    const cell = (v: unknown) => {
      let s = String(v ?? '');
      if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const csv = '﻿' + [head, ...rows].map((r) => r.map(cell).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `daily-activity-${d.date}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    this.toast.set(
      this.t(`daily-activity-${d.date}.csv downloaded`, `تم تنزيل daily-activity-${d.date}.csv`),
    );
    setTimeout(() => this.toast.set(''), 2500);
  }
}

export function untouched(r: DailyNumbers) {
  return r.coldUntouched + r.leadsUntouched;
}
