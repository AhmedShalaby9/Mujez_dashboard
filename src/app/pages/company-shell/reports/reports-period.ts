import { DateTimePicker } from '../../../shared/date-time-picker';
import { Component, OnDestroy, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { SalesApi, STAGE_COLORS, STAGE_NAMES, SOURCE_NAMES } from '../../../sales-api.service';
import { compactMoney } from '../../../compact-numbers';
import { CompanyUiState } from '../company-ui-state';
import { GLOSSARY } from './reports-daily';

export interface PeriodNumbers {
  asg: number;
  wk: number;
  nw: number;
  cbd: number;
  calls: number;
  reached: number;
  moved: number;
  into: number;
  pulls: number;
  pulled: number;
  newl: number;
  openl: number;
  won: number;
  lost: number;
  pipe: string;
  signed: string;
  signedDeals: number;
  tOpen: number;
  tOver: number;
  tDone: number;
  leadCalls: number;
  ocb: number;
}
export interface PeriodAgent extends PeriodNumbers {
  id: string;
  name: string;
  teamId: string | null;
}
export interface PeriodTeam extends PeriodNumbers {
  id: string | null;
  name: string;
  leader: string | null;
  agents: number;
}
export interface PeriodReport {
  from: string;
  to: string;
  today: string;
  asOf: string;
  scope: 'company' | 'team';
  kind: 'brokerage' | 'stages';
  teamId: string | null;
  segment: 'res' | 'com' | null;
  pullEnabled: boolean;
  summary: PeriodNumbers;
  agents: PeriodAgent[];
  teams: PeriodTeam[];
  sales: {
    statuses: { status: string; count: number }[];
    funnel: { key: string; count: number }[];
    months: { month: string; res: string; com: string }[];
    unassigned: {
      total: number;
      oldestAt: string | null;
      items: {
        id: string;
        reference: string;
        name: { en: string; ar: string };
        source: string;
        createdAt: string;
      }[];
    };
  };
  cold: { outcomes: { outcome: string; count: number }[]; waiting: number; returned: number };
  filters: {
    teams: { id: string; name: string }[];
    agents: { id: string; name: string; teamId: string | null }[];
  };
}
export type PeriodTab = 'sales' | 'cold' | 'team';
type Range = 'today' | 'yesterday' | 'd7' | 'd30' | 'd90' | 'custom';
type Cell = { big: string; sm?: string; u?: string; warn?: boolean; muted?: boolean };
type Col = {
  key: string;
  en: string;
  ar: string;
  now?: boolean;
  tip?: string;
  cell: (r: PeriodNumbers) => Cell;
  sortVal: (r: PeriodNumbers) => number;
};
type Row = (PeriodAgent | PeriodTeam) & { kind: 'team' | 'agent'; key: string };

/** Definitions for these tabs, on top of the Daily ones. */
const DEFS: Record<string, { en: [string, string]; ar: [string, string] }> = {
  signed: {
    en: [
      'Signed sales',
      'Sum of recorded contract values for deals contracted in the period. Not cash collected.',
    ],
    ar: [
      'المبيعات الموقّعة',
      'مجموع قيم العقود المسجلة للصفقات المتعاقد عليها في الفترة. ليست النقد المحصّل.',
    ],
  },
  pipe: {
    en: [
      'Open pipeline',
      'Recorded sale value of open deals (EOI and reservation), as of now. Leases and unknown values are left out.',
    ],
    ar: [
      'الصفقات المفتوحة',
      'قيمة البيع المسجلة للصفقات المفتوحة (إبداء اهتمام وحجز) حتى الآن، دون الإيجارات والقيم غير المعروفة.',
    ],
  },
  conv: {
    en: [
      'Lead → closed deal',
      'Leads created in the period that reached Closed deal, divided by all leads created in the period.',
    ],
    ar: [
      'عميل ← صفقة مغلقة',
      'العملاء اللي اتعملوا في الفترة ووصلوا لصفقة مغلقة، مقسومين على كل العملاء اللي اتعملوا في الفترة.',
    ],
  },
  lost: {
    en: [
      'Lost',
      'Leads moved to a lost status in the period (Low budget, Non potential, Closed outside, Wrong number). We don’t record a reason beyond the status.',
    ],
    ar: [
      'الخاسر',
      'العملاء اللي اتنقلوا لحالة خسارة في الفترة (ميزانية منخفضة، غير محتمل، أُغلق خارجيًا، رقم خطأ). مش بنسجل سبب غير الحالة.',
    ],
  },
  unas: {
    en: ['Unassigned', 'Open leads with no owner, as of now.'],
    ar: ['غير مُسند', 'عملاء مفتوحين من غير مسؤول، حسب الوضع الحالي.'],
  },
  status: {
    en: ['Leads by status', 'Every lead that is not archived, by its status now.'],
    ar: ['العملاء حسب الحالة', 'كل العملاء غير المؤرشفين حسب حالتهم دلوقتي.'],
  },
  ccopen: {
    en: [
      'Open cold calls',
      'Cold calls not closed and not converted, as of now. Assigned now + waiting.',
    ],
    ar: [
      'كولد كولز مفتوحة',
      'كولد كولز مش مقفولة ولا اتحولت، حسب الوضع الحالي. المسندة + المنتظرة.',
    ],
  },
  ccasg: {
    en: [
      'Assigned now',
      'Open cold calls that have an agent right now. Worked on + not worked on.',
    ],
    ar: ['مسندة دلوقتي', 'كولد كولز مفتوحة مع موظف دلوقتي. اتعمل عليها + لم يُعمل عليها.'],
  },
  ccw: {
    en: [
      'Worked on',
      'Assigned cold calls that were ever called, given a status or a follow-up. As of now.',
    ],
    ar: ['اتعمل عليها', 'كولد كولز مسندة اتعمل لها اتصال أو حالة أو متابعة. حسب الوضع الحالي.'],
  },
  ccnw: {
    en: ['Not worked on', 'Assigned now but never touched. As of now.'],
    ar: ['لم يُعمل عليها', 'مسندة دلوقتي ومحدش لمسها. حسب الوضع الحالي.'],
  },
  ccwait: {
    en: [
      'Waiting',
      "Open cold calls with no agent: never distributed, or returned. For a team: untouched ones still in its Team Leader's queue. As of now.",
    ],
    ar: [
      'منتظرة',
      'كولد كولز مفتوحة من غير موظف: ما اتوزعتش أو رجعت. للفريق: اللي لسه في قائمة التيم ليدر ومتلمستش. حسب الوضع الحالي.',
    ],
  },
  cccb: {
    en: ['Callbacks due', 'Cold-call callbacks due today or already overdue, as of now.'],
    ar: ['متابعات مستحقة', 'متابعات الكولد كولز المستحقة النهارده أو المتأخرة، حسب الوضع الحالي.'],
  },
  moved: {
    en: ['Moved to pipeline', 'Cold calls marked Potential in the period. They stay cold calls.'],
    ar: ['اتنقلت للـPipeline', 'كولد كولز اتحددت كمحتمل في الفترة، وبتفضل كولد كولز.'],
  },
  into: {
    en: ['Into leads', 'Cold calls converted to a lead in the period.'],
    ar: ['اتحولت لعملاء', 'كولد كولز اتحولت لعميل في الفترة.'],
  },
  out: {
    en: [
      'Call outcomes',
      'Outcome of every cold call logged in the period. One cold call can have several calls.',
    ],
    ar: [
      'نتايج المكالمات',
      'نتيجة كل مكالمة كولد كول اتسجلت في الفترة. الكولد كول الواحدة ممكن يكون ليها كذا مكالمة.',
    ],
  },
  newl: {
    en: ['New leads', 'Leads created or assigned to the agent in the period.'],
    ar: ['عملاء جدد', 'عملاء اتعملوا أو اتسندوا للموظف في الفترة.'],
  },
  openl: {
    en: ['Open leads', 'Leads not closed, lost or archived, as of now.'],
    ar: ['عملاء مفتوحين', 'عملاء مش مقفولين ولا خسرانين ولا مؤرشفين، حسب الوضع الحالي.'],
  },
  wl: {
    en: [
      'Won / lost',
      'Deals contracted / leads marked Lost in the period. Win share = won ÷ (won + lost).',
    ],
    ar: [
      'مكسوب / خاسر',
      'صفقات اتعاقد عليها / عملاء اتحددوا خاسرين في الفترة. نسبة الفوز = المكسوب ÷ (المكسوب + الخاسر).',
    ],
  },
  tasks: {
    en: ['Tasks', 'Open and overdue are as of now. Done counts tasks completed in the period.'],
    ar: ['المهام', 'المفتوحة والمتأخرة حسب الوضع الحالي. المنجزة محسوبة على الفترة.'],
  },
  ocb: {
    en: [
      'Overdue callbacks',
      'Lead follow-up tasks and cold-call callbacks past their time, still open. As of now.',
    ],
    ar: [
      'متابعات متأخرة',
      'مهام متابعة العملاء ومتابعات الكولد كولز اللي ميعادها فات ولسه مفتوحة. حسب الوضع الحالي.',
    ],
  },
  logged: {
    en: ['Calls logged', 'Cold-call calls plus lead calls logged in the period.'],
    ar: ['المكالمات', 'مكالمات الكولد كولز + مكالمات العملاء المسجلة في الفترة.'],
  },
  pull: GLOSSARY['pull'],
  val: {
    en: ['Values', 'Recorded contract values, not cash collected.'],
    ar: ['القيم', 'قيم العقود المسجلة، مش النقد المحصّل.'],
  },
};
export const OUTCOMES: Record<string, [string, string]> = {
  answered: ['Answered', 'تم الرد'],
  no_answer: ['No answer', 'لا يرد'],
  whatsapp: ['WhatsApp', 'واتساب'],
  busy: ['Busy', 'مشغول'],
  switched_off: ['Switched off', 'الهاتف مغلق'],
  wrong_number: ['Wrong number', 'رقم خاطئ'],
  not_interested: ['Not interested', 'غير مهتم'],
  closed_outside: ['Closed outside', 'أُغلقت خارج المكتب'],
  interested: ['Interested', 'مهتم'],
  callback: ['Call back', 'إعادة اتصال'],
};
const BROKERAGE_ORDER = [
  'new_lead',
  'call_back',
  'hot_case',
  'potential',
  'meeting_scheduled',
  'meeting_done',
  'eoi',
  'reserved',
  'closed_deal',
  'closed_outside',
  'low_budget',
  'no_answer',
  'switched_off',
  'whatsapp',
  'wrong_number',
  'non_potential',
  'resale',
];

const cairoDay = (shift = 0) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(
    new Date(Date.now() + shift * 86400000),
  );
const big = (v: string | number) => BigInt(v || 0);
const tabOf = (p: string | null | undefined): PeriodTab =>
  p === 'cold-calls' ? 'cold' : p === 'team' ? 'team' : 'sales';

@Component({
  selector: 'app-reports-period',
  imports: [DateTimePicker, FormsModule, RouterLink],
  templateUrl: './reports-period.html',
  styleUrls: ['../company-ui.scss', './reports-daily.scss', './reports-period.scss'],
})
export class ReportsPeriod implements OnDestroy {
  private readonly api = inject(SalesApi);
  private readonly ui = inject(CompanyUiState);
  private readonly route = inject(ActivatedRoute, { optional: true });
  /** Sales, Cold calls and Team share this page and one request: switching
   * tabs only changes what is shown (the URL's tab), with no reload. */
  readonly tab = signal<PeriodTab>(tabOf(this.route?.snapshot.paramMap.get('tab')));
  private readonly tabSub = this.route?.paramMap?.subscribe((m) =>
    this.tab.set(tabOf(m.get('tab'))),
  );
  ngOnDestroy() {
    this.tabSub?.unsubscribe();
  }
  readonly ar = computed(() => this.ui.lang() === 'ar');
  t(en: string, ar: string) {
    return this.ar() ? ar : en;
  }

  readonly today = cairoDay();
  readonly range = signal<Range>('d30');
  readonly customFrom = signal(cairoDay(-29));
  readonly customTo = signal(cairoDay());
  readonly teamId = signal('');
  readonly agentId = signal('');
  readonly segment = signal<'' | 'res' | 'com'>('');
  readonly data = signal<PeriodReport | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly tip = signal('');
  readonly glossary = signal(false);
  readonly toast = signal('');
  readonly sorts = signal<Record<string, { k: string; dir: 1 | -1 }>>({});
  readonly open = signal<Record<string, boolean>>({});
  readonly ranges: { key: Range; en: string; ar: string }[] = [
    { key: 'today', en: 'Today', ar: 'النهارده' },
    { key: 'yesterday', en: 'Yesterday', ar: 'امبارح' },
    { key: 'd7', en: '7 days', ar: '7 أيام' },
    { key: 'd30', en: '30 days', ar: '30 يوم' },
    { key: 'd90', en: '90 days', ar: '90 يوم' },
    { key: 'custom', en: 'Custom', ar: 'مخصص' },
  ];
  readonly dates = computed(() => {
    switch (this.range()) {
      case 'today':
        return { from: this.today, to: this.today };
      case 'yesterday':
        return { from: cairoDay(-1), to: cairoDay(-1) };
      case 'd7':
        return { from: cairoDay(-6), to: this.today };
      case 'd90':
        return { from: cairoDay(-89), to: this.today };
      case 'custom': {
        const to = this.customTo() > this.today ? this.today : this.customTo();
        const from = this.customFrom() > to ? to : this.customFrom();
        return { from, to };
      }
      default:
        return { from: cairoDay(-29), to: this.today };
    }
  });

  constructor() {
    effect(() => {
      const q = {
        ...this.dates(),
        teamId: this.teamId(),
        agentId: this.agentId(),
        segment: this.segment(),
      };
      untracked(() => this.load(q));
    });
  }
  private seq = 0;
  async load(
    q = {
      ...this.dates(),
      teamId: this.teamId(),
      agentId: this.agentId(),
      segment: this.segment(),
    },
  ) {
    const n = ++this.seq;
    this.loading.set(true);
    this.error.set('');
    try {
      const query: Record<string, string> = { from: q.from, to: q.to };
      if (q.teamId) query['teamId'] = q.teamId;
      if (q.agentId) query['agentId'] = q.agentId;
      // Residential / Commercial only applies on Sales & pipeline and Team performance.
      if (q.segment && this.tab() !== 'cold') query['segment'] = q.segment;
      const r = (await this.api.get('reports/period', query)) as PeriodReport;
      if (n !== this.seq) return;
      this.data.set(r);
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
  setTeam(id: string) {
    this.teamId.set(id);
    this.agentId.set('');
  }

  readonly showSeg = computed(() => this.tab() !== 'cold');
  readonly leaderView = computed(() => this.data()?.scope === 'team');
  readonly grouped = computed(() => !this.leaderView() && !this.teamId() && !this.agentId());
  readonly agentOptions = computed(() => {
    const d = this.data();
    const team = this.teamId();
    return (d?.filters.agents ?? []).filter((a) => !team || a.teamId === team);
  });
  readonly nowSfx = computed(() => this.t(' · now', ' · حاليًا'));
  readonly rangeLabel = computed(() => {
    const { from, to } = this.dates();
    const f = (d: string) =>
      new Intl.DateTimeFormat(this.ar() ? 'ar-EG' : 'en-GB', {
        day: 'numeric',
        month: 'short',
        timeZone: 'UTC',
      }).format(new Date(d + 'T00:00:00Z'));
    return from === to ? f(from) : `${f(from)} – ${f(to)}`;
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
  readonly empty = computed(() => {
    const d = this.data();
    if (!d) return false;
    const s = d.summary;
    return this.tab() === 'cold'
      ? s.asg + s.calls + d.cold.waiting + s.pulled === 0
      : s.newl + s.openl + s.won + s.lost + s.tOpen + s.tDone === 0 &&
          big(s.signed) === 0n &&
          d.sales.statuses.length === 0;
  });

  money(v: string | null | undefined) {
    const s = compactMoney(v ?? '0');
    return this.ar() ? s.replace('EGP', 'ج.م') : s;
  }
  pct(a: number, b: number) {
    return b ? Math.round((a * 100) / b) + '%' : '—';
  }
  def(key: string) {
    const g = DEFS[key] ?? GLOSSARY[key];
    return g ? (this.ar() ? g.ar : g.en) : ['', ''];
  }
  showTip(id: string, ev?: Event) {
    ev?.stopPropagation();
    this.tip.set(this.tip() === id ? '' : id);
  }
  readonly glossaryKeys = computed(() =>
    this.tab() === 'sales'
      ? ['signed', 'pipe', 'conv', 'lost', 'unas', 'status', 'val']
      : this.tab() === 'cold'
        ? ['ccopen', 'ccasg', 'ccw', 'ccnw', 'ccwait', 'cccb', 'out', 'moved', 'into', 'pull']
        : ['newl', 'openl', 'wl', 'pipe', 'signed', 'tasks', 'logged', 'ocb', 'val'],
  );

  // ---- KPI cards
  readonly kpis = computed(() => {
    const d = this.data();
    if (!d) return [];
    const s = d.summary;
    const now = this.nowSfx();
    const range = this.rangeLabel();
    if (this.tab() === 'sales') {
      const f = d.sales.funnel;
      const created = f[0]?.count ?? 0,
        closed = f.at(-1)?.count ?? 0;
      const oldest = d.sales.unassigned.oldestAt
        ? Math.max(0, Math.floor((Date.now() - Date.parse(d.sales.unassigned.oldestAt)) / 86400000))
        : 0;
      return [
        {
          tip: 'signed',
          label: this.t('Signed sales', 'المبيعات الموقّعة'),
          value: this.money(s.signed),
          sub: this.t(
            `${s.signedDeals} deals contracted · ${range}`,
            `${s.signedDeals} صفقة · ${range}`,
          ),
        },
        {
          tip: 'pipe',
          label: this.t('Open pipeline', 'الصفقات المفتوحة') + now,
          value: this.money(s.pipe),
          sub: this.t(`${s.openl} open leads`, `${s.openl} عميل مفتوح`),
        },
        {
          tip: 'conv',
          label: this.t('Lead → closed deal', 'عميل ← صفقة مغلقة'),
          value: created ? Math.round((closed * 1000) / created) / 10 + '%' : '—',
          sub: this.t(`${closed} closed of ${created} leads`, `${closed} مغلقة من ${created}`),
        },
        {
          tip: 'lost',
          label: this.t('Lost', 'الخاسر'),
          value: String(s.lost),
          sub: this.t('leads marked Lost · ', 'عملاء اتحددوا خاسرين · ') + range,
        },
        ...(this.leaderView()
          ? []
          : [
              {
                tip: 'unas',
                label: this.t('Unassigned leads', 'عملاء غير مسندين') + now,
                value: String(d.sales.unassigned.total),
                sub: d.sales.unassigned.total
                  ? this.t(`Oldest waiting ${oldest} days`, `الأقدم مستني ${oldest} يوم`)
                  : this.t('Every open lead has an owner', 'كل العملاء المفتوحين ليهم مسؤول'),
                attention: d.sales.unassigned.total > 0,
              },
            ]),
      ];
    }
    if (this.tab() === 'cold') {
      return [
        {
          tip: 'ccopen',
          label: this.t('Open cold calls', 'كولد كولز مفتوحة') + now,
          value: String(s.asg + d.cold.waiting),
          sub: this.t(
            `${s.asg} assigned · ${d.cold.waiting} waiting`,
            `${s.asg} مسندة · ${d.cold.waiting} منتظرة`,
          ),
        },
        {
          tip: 'ccw',
          label: this.t('Worked on', 'اتعمل عليها') + now,
          value: this.pct(s.wk, s.asg),
          sub: this.t(`${s.wk} of ${s.asg} assigned`, `${s.wk} من ${s.asg} مسندة`),
        },
        {
          tip: 'ccnw',
          label: this.t('Not worked on', 'لم يُعمل عليها') + now,
          value: String(s.nw),
          sub: this.t('assigned but never touched', 'مسندة ومحدش لمسها'),
          attention: s.nw > 0,
        },
        {
          tip: 'ccwait',
          label: this.t('Waiting', 'منتظرة') + now,
          value: String(d.cold.waiting),
          sub: this.leaderView()
            ? this.t('in your queue, not pulled yet', 'في قائمتك ولسه ما اتسحبتش')
            : this.t(
                `${d.cold.waiting - d.cold.returned} unassigned · ${d.cold.returned} returned`,
                `${d.cold.waiting - d.cold.returned} غير مسندة · ${d.cold.returned} راجعة`,
              ),
          attention: d.cold.returned > 0,
        },
        {
          tip: 'cccb',
          label: this.t('Callbacks due', 'متابعات مستحقة') + now,
          value: String(s.cbd),
          sub: this.t('today or overdue', 'النهارده أو متأخرة'),
          attention: s.cbd > 0,
        },
        {
          tip: 'moved',
          label: this.t('Moved to pipeline', 'اتنقلت للـPipeline'),
          value: String(s.moved),
          sub: this.t(`${s.into} into leads · ${range}`, `${s.into} اتحولت لعملاء · ${range}`),
        },
        ...(d.pullEnabled
          ? [
              {
                tip: 'pull',
                label: this.t('Pulled', 'مسحوبة'),
                value: String(s.pulled),
                sub: this.t(`${s.pulls} pulls · ${range}`, `${s.pulls} مرة سحب · ${range}`),
              },
            ]
          : []),
      ];
    }
    return [
      {
        tip: 'signed',
        label: this.t('Signed sales', 'المبيعات الموقّعة'),
        value: this.money(s.signed),
        sub: range,
      },
      {
        tip: 'wl',
        label: this.t('Win share', 'نسبة الفوز'),
        value: this.pct(s.won, s.won + s.lost),
        sub: this.t(`${s.won} won · ${s.lost} lost`, `${s.won} مكسوب · ${s.lost} خاسر`),
      },
      {
        tip: 'pipe',
        label: this.t('Open pipeline', 'الصفقات المفتوحة') + now,
        value: this.money(s.pipe),
        sub: this.t(`${s.openl} open leads`, `${s.openl} عميل مفتوح`),
      },
      {
        tip: 'tasks',
        label: this.t('Overdue tasks', 'مهام متأخرة') + now,
        value: String(s.tOver),
        sub: this.t(`${s.tOpen} open · ${s.tDone} done`, `${s.tOpen} مفتوحة · ${s.tDone} منجزة`),
        attention: s.tOver > 0,
      },
      {
        tip: 'ocb',
        label: this.t('Overdue callbacks', 'متابعات متأخرة') + now,
        value: String(s.ocb),
        sub: this.t('leads and cold calls', 'عملاء وكولد كولز'),
        attention: s.ocb > 0,
      },
    ];
  });

  // ---- Sales charts
  readonly months = computed(() => {
    const m = this.data()?.sales.months ?? [];
    const tot = m.map((x) => big(x.res) + big(x.com));
    const max = tot.reduce((a, b) => (b > a ? b : a), 1n);
    const h = (v: bigint) => Number((v * 170n) / max) + 'px';
    return m.map((x, i) => ({
      label: new Intl.DateTimeFormat(this.ar() ? 'ar-EG' : 'en-GB', {
        month: 'short',
        timeZone: 'UTC',
      }).format(new Date(x.month + '-01T00:00:00Z')),
      total: this.money(tot[i].toString()),
      res: h(big(x.res)),
      com: h(big(x.com)),
    }));
  });
  readonly statuses = computed(() => {
    const d = this.data();
    if (!d) return [];
    const names = STAGE_NAMES[this.ar() ? 'ar' : 'en'] as Record<string, string>;
    const by = new Map(d.sales.statuses.map((x) => [x.status, x.count]));
    const keys =
      d.kind === 'brokerage'
        ? BROKERAGE_ORDER
        : [
            'new',
            'attempting',
            'contacted',
            'qualified',
            'nurturing',
            'unresponsive',
            'viewing',
            'offer',
            'contract',
            'won',
            'lost',
            'unqualified',
          ];
    const max = Math.max(1, ...d.sales.statuses.map((x) => x.count));
    return keys.map((k) => {
      const n = by.get(k) ?? 0;
      return {
        label: names[k] ?? k,
        n,
        color: STAGE_COLORS[k] ?? '#8a8a90',
        width: Math.max(2, Math.round((n * 100) / max)) + '%',
      };
    });
  });
  readonly funnel = computed(() => {
    const d = this.data();
    if (!d) return [];
    const names = STAGE_NAMES[this.ar() ? 'ar' : 'en'] as Record<string, string>;
    const f = d.sales.funnel;
    const top = Math.max(1, f[0]?.count ?? 0);
    return f.map((x, i) => ({
      label: i === 0 ? this.t('Leads', 'عملاء') : (names[x.key] ?? x.key),
      n: x.count,
      pct: i ? this.pct(x.count, f[i - 1].count) : '',
      width: Math.max(6, Math.round((x.count * 100) / top)) + '%',
    }));
  });
  readonly unassigned = computed(() =>
    (this.data()?.sales.unassigned.items ?? []).map((u) => {
      const days = Math.max(0, Math.floor((Date.now() - Date.parse(u.createdAt)) / 86400000));
      const src = SOURCE_NAMES[u.source];
      return {
        id: u.id,
        name: this.ar() ? u.name.ar || u.name.en : u.name.en || u.name.ar,
        source: src ? src[this.ar() ? 1 : 0] : u.source,
        age: this.t(`${days} day${days === 1 ? '' : 's'} waiting`, `مستني ${days} يوم`),
      };
    }),
  );
  readonly outcomes = computed(() => {
    const d = this.data();
    if (!d) return [];
    const by = new Map(d.cold.outcomes.map((x) => [x.outcome, x.count]));
    const max = Math.max(1, ...d.cold.outcomes.map((x) => x.count));
    return Object.entries(OUTCOMES).map(([k, [en, ar]]) => {
      const n = by.get(k) ?? 0;
      return { label: this.t(en, ar), n, width: Math.max(2, Math.round((n * 100) / max)) + '%' };
    });
  });

  // ---- Tables
  readonly cols = computed<Col[]>(() => {
    const now = this.nowSfx();
    const num = (k: keyof PeriodNumbers) => (r: PeriodNumbers) => Number(r[k] ?? 0);
    const txt = (v: number, warn = false): Cell => ({ big: String(v), warn });
    if (this.tab() === 'cold')
      return [
        {
          key: 'asg',
          en: 'Assigned' + now,
          ar: 'مسندة' + now,
          tip: 'ccasg',
          cell: (r) => txt(r.asg),
          sortVal: num('asg'),
        },
        {
          key: 'nw',
          en: 'Worked on',
          ar: 'اتعمل عليها',
          tip: 'ccw',
          cell: (r) => ({
            big: String(r.wk),
            sm: this.pct(r.wk, r.asg) + this.t(' worked · ', ' · '),
            u: r.nw + this.t(' not worked', ' لم يُعمل'),
            warn: r.nw > 0,
          }),
          sortVal: num('nw'),
        },
        {
          key: 'cbd',
          en: 'Callbacks due',
          ar: 'متابعات',
          tip: 'cccb',
          cell: (r) => txt(r.cbd, r.cbd > 0),
          sortVal: num('cbd'),
        },
        {
          key: 'calls',
          en: 'Calls',
          ar: 'مكالمات',
          tip: 'out',
          cell: (r) => txt(r.calls),
          sortVal: num('calls'),
        },
        {
          key: 'reached',
          en: 'Reached',
          ar: 'تم الرد',
          tip: 'out',
          cell: (r) => txt(r.reached),
          sortVal: num('reached'),
        },
        {
          key: 'moved',
          en: 'To pipeline',
          ar: 'للـPipeline',
          tip: 'moved',
          cell: (r) => txt(r.moved),
          sortVal: num('moved'),
        },
        {
          key: 'into',
          en: 'Into leads',
          ar: 'لعملاء',
          tip: 'into',
          cell: (r) => txt(r.into),
          sortVal: num('into'),
        },
        ...(this.data()?.pullEnabled
          ? [
              {
                key: 'pulled',
                en: 'Pulled',
                ar: 'مسحوبة',
                tip: 'pull',
                cell: (r: PeriodNumbers) => ({
                  big: String(r.pulled),
                  sm: r.pulls ? r.pulls + '×' : '',
                }),
                sortVal: num('pulled'),
              },
            ]
          : []),
      ];
    return [
      {
        key: 'newl',
        en: 'New leads',
        ar: 'جدد',
        tip: 'newl',
        cell: (r) => txt(r.newl),
        sortVal: num('newl'),
      },
      {
        key: 'openl',
        en: 'Open' + now,
        ar: 'مفتوحين' + now,
        tip: 'openl',
        cell: (r) => txt(r.openl),
        sortVal: num('openl'),
      },
      {
        key: 'won',
        en: 'Won / lost',
        ar: 'مكسوب / خاسر',
        tip: 'wl',
        cell: (r) => ({
          big: `${r.won} / ${r.lost}`,
          sm: this.t('win share ', 'نسبة الفوز '),
          u: this.pct(r.won, r.won + r.lost),
        }),
        sortVal: num('won'),
      },
      {
        key: 'pipe',
        en: 'Open pipeline',
        ar: 'المفتوحة',
        tip: 'pipe',
        cell: (r) => ({ big: this.money(r.pipe) }),
        sortVal: (r) => Number(big(r.pipe) / 100n),
      },
      {
        key: 'signed',
        en: 'Signed',
        ar: 'الموقّعة',
        tip: 'signed',
        cell: (r) => ({ big: this.money(r.signed), muted: big(r.signed) === 0n }),
        sortVal: (r) => Number(big(r.signed) / 100n),
      },
      {
        key: 'tOver',
        en: 'Tasks',
        ar: 'المهام',
        tip: 'tasks',
        cell: (r) => ({
          big: this.t(`${r.tOpen} open`, `${r.tOpen} مفتوحة`),
          sm: this.t(`${r.tDone} done · `, `${r.tDone} منجزة · `),
          u: this.t(`${r.tOver} overdue`, `${r.tOver} متأخرة`),
          warn: r.tOver > 0,
        }),
        sortVal: num('tOver'),
      },
      {
        key: 'calls',
        en: 'Calls logged',
        ar: 'المكالمات',
        tip: 'logged',
        cell: (r) => txt(r.calls + r.leadCalls),
        sortVal: (r) => r.calls + r.leadCalls,
      },
      {
        key: 'ocb',
        en: 'Overdue callbacks',
        ar: 'متابعات متأخرة',
        tip: 'ocb',
        cell: (r) => txt(r.ocb, r.ocb > 0),
        sortVal: num('ocb'),
      },
    ];
  });
  readonly gridCols = computed(
    () => `minmax(210px, 1.6fr) repeat(${this.cols().length}, minmax(96px, 1fr))`,
  );
  private sortOf(id: string) {
    return this.sorts()[id] ?? { k: this.tab() === 'cold' ? 'nw' : 'signed', dir: -1 as const };
  }
  private sorted<T extends PeriodAgent | PeriodTeam>(id: string, rows: T[]) {
    const so = this.sortOf(id);
    const col = this.cols().find((c) => c.key === so.k);
    return [...rows].sort((a, b) =>
      so.k === 'name'
        ? so.dir * a.name.localeCompare(b.name)
        : so.dir * ((col?.sortVal(a) ?? 0) - (col?.sortVal(b) ?? 0)) ||
          a.name.localeCompare(b.name),
    );
  }
  sortBy(id: string, k: string) {
    const so = this.sortOf(id);
    this.sorts.update((s) => ({
      ...s,
      [id]: { k, dir: so.k === k ? (-so.dir as 1 | -1) : k === 'name' ? 1 : -1 },
    }));
  }
  arrow(id: string, k: string) {
    const so = this.sortOf(id);
    return so.k === k ? (so.dir === -1 ? '↓' : '↑') : '';
  }
  private agentRow = (a: PeriodAgent): Row => ({ ...a, kind: 'agent', key: 'a' + a.id });
  private teamRow = (t: PeriodTeam): Row => ({ ...t, kind: 'team', key: 't' + (t.id ?? 'none') });
  private membersOf(t: PeriodTeam) {
    const d = this.data()!;
    return d.agents.filter((a) =>
      t.id === null ? !d.teams.some((x) => x.id !== null && x.id === a.teamId) : a.teamId === t.id,
    );
  }
  /** Tables to show: Cold calls has a Teams table and an Agents table; Team
   * performance has one table where teams open into agents. */
  readonly tables = computed(() => {
    const d = this.data();
    if (!d) return [];
    if (this.tab() === 'cold')
      return [
        ...(this.grouped()
          ? [
              {
                id: 'cc-teams',
                title: this.t('Teams', 'الفرق'),
                sub: this.t('Same columns as the agents table', 'نفس أعمدة جدول الموظفين'),
                rows: this.sorted('cc-teams', d.teams).map(this.teamRow),
              },
            ]
          : []),
        {
          id: 'cc-agents',
          title: this.t('Agents', 'الموظفين'),
          sub: this.t('Sorted by not worked on', 'مرتب حسب اللي لم يُعمل عليه'),
          rows: this.sorted('cc-agents', d.agents).map(this.agentRow),
        },
      ];
    if (!this.grouped())
      return [
        {
          id: 'tp',
          title: this.t('Agents', 'الموظفين'),
          sub: this.t('Sorted by signed sales', 'مرتب حسب المبيعات'),
          rows: this.sorted('tp', d.agents).map(this.agentRow),
        },
      ];
    const rows: Row[] = [];
    for (const t of this.sorted('tp', d.teams)) {
      rows.push(this.teamRow(t));
      if (this.open()[t.id ?? 'none'])
        rows.push(...this.sorted('tp', this.membersOf(t)).map(this.agentRow));
    }
    return [
      {
        id: 'tp',
        title: this.t('Teams and agents', 'الفرق والموظفين'),
        sub: this.t('Open a team to see its agents', 'افتح أي فريق علشان تشوف موظفينه'),
        rows,
      },
    ];
  });
  expandable(tableId: string, r: Row) {
    return tableId === 'tp' && r.kind === 'team';
  }
  toggle(r: Row) {
    const id = (r as PeriodTeam).id ?? 'none';
    this.open.update((o) => ({ ...o, [id]: !o[id] }));
  }
  isOpen(r: Row) {
    return !!this.open()[(r as PeriodTeam).id ?? 'none'];
  }
  teamName(r: Row) {
    if (r.kind === 'team')
      return (r as PeriodTeam).id === null ? this.t('No team', 'دون فريق') : r.name;
    return (
      this.data()?.teams.find((t) => t.id === (r as PeriodAgent).teamId)?.name ??
      this.t('No team', 'دون فريق')
    );
  }
  rowSub(r: Row, tableId: string) {
    if (r.kind === 'team') {
      const t = r as PeriodTeam;
      return t.id === null
        ? this.t(`${t.agents} agents`, `${t.agents} موظف`)
        : this.t(`${t.agents} agents`, `${t.agents} موظف`) +
            (t.leader ? this.t(` · leader ${t.leader}`, ` · القائد ${t.leader}`) : '');
    }
    return tableId === 'tp' && this.grouped() ? '' : this.teamName(r);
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

  exportCsv(tableId: string) {
    const d = this.data();
    const table = this.tables().find((t) => t.id === tableId);
    if (!d || !table) return;
    const rows =
      tableId === 'tp' && this.grouped()
        ? d.teams.flatMap((t) => [this.teamRow(t), ...this.membersOf(t).map(this.agentRow)])
        : table.rows;
    const plain = (c: Cell) =>
      [c.big, c.sm && c.u ? `${c.sm}${c.u}` : (c.sm ?? '')].filter(Boolean).join(' · ');
    const head = [
      this.t('Name', 'الاسم'),
      this.t('Team', 'الفريق'),
      ...this.cols().map((c) => this.t(c.en, c.ar)),
    ];
    const body = rows.map((r) => [
      r.kind === 'team' ? this.teamName(r) : r.name,
      r.kind === 'team' ? '' : this.teamName(r),
      ...this.cols().map((c) => plain(c.cell(r))),
    ]);
    const cell = (v: unknown) => {
      let s = String(v ?? '');
      if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const csv = '﻿' + [head, ...body].map((r) => r.map(cell).join(',')).join('\n');
    const name = `${tableId}-${d.from}_${d.to}.csv`;
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    this.toast.set(this.t(`${name} downloaded`, `تم تنزيل ${name}`));
    setTimeout(() => this.toast.set(''), 2500);
  }
}
