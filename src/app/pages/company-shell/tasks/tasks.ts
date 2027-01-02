import { Pager } from '../../../shared/pager';
import { DateTimePicker } from '../../../shared/date-time-picker';
import { PersonPicker } from '../../../shared/person-picker';
import { Component, computed, inject, signal, DestroyRef } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { CompanyUiState } from '../company-ui-state';
import { AuthService, officeWorkspace } from '../../../auth.service';
import { TasksApi, TASK_GROUPS, type CompanyTask } from '../../../tasks-api.service';
@Component({
  selector: 'app-tasks',
  imports: [Pager, PersonPicker, DateTimePicker, FormsModule, RouterLink],
  templateUrl: './tasks.html',
  styleUrls: [
    '../../admin-shell/admin-ui.scss',
    '../../admin-shell/admin-table.scss',
    '../company-ui.scss',
    './tasks.scss',
  ],
})
export class Tasks {
  private readonly ui = inject(CompanyUiState);
  readonly auth = inject(AuthService);
  readonly api = inject(TasksApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroy = inject(DestroyRef);
  readonly lang = this.ui.lang;
  readonly ar = computed(() => this.lang() === 'ar');
  t(en: string, ar: string) {
    return this.ar() ? ar : en;
  }
  readonly canManage = computed(
    () => this.auth.user()?.permissions.includes('tasks.manage') ?? false,
  );
  readonly canReadLeads = computed(
    () => this.auth.user()?.permissions.includes('leads.read') ?? false,
  );
  readonly tasks = signal<CompanyTask[]>([]);
  readonly total = signal(0);
  readonly page = signal(1);
  readonly today = signal('');
  readonly asOf = signal('');
  readonly summary = signal<Record<string, number>>({});
  readonly workloadRows = signal<Array<{ id: string | null; name: string | null; open: number }>>(
    [],
  );
  readonly groups = TASK_GROUPS;
  readonly groupFilter = signal('all');
  readonly statusFilter = signal('open');
  readonly ownerFilter = signal('');
  readonly leadFilter = signal('');
  /** Tasks about one cold call (from its drawer). */
  readonly coldFilter = signal('');
  readonly contextCold = signal<{ id: string; name: string } | null>(null);
  /** The assignee's leads and cold calls for "Related to" (brokerage). */
  readonly linkOptions = signal<
    Array<{
      kind: 'lead' | 'cold_call';
      id: string;
      name: { en: string; ar: string };
      reference: string | null;
      phone: string;
    }>
  >([]);
  readonly linkSearch = signal('');
  readonly linksLoading = signal(false);
  private linksSerial = 0;
  private linkTimer?: ReturnType<typeof setTimeout>;
  readonly contextLead = signal<{
    id: string;
    name: { en: string; ar: string };
    reference?: string;
  } | null>(null);
  readonly search = signal('');
  readonly quickAdd = signal('');
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly formError = signal('');
  readonly dialog = signal(false);
  readonly editing = signal<CompanyTask | null>(null);
  readonly assignees = signal<Array<{ id: string; name: string }>>([]);
  /** Sales (own-scope) users can only keep tasks on themselves. */
  readonly canAssign = signal(true);
  readonly isOffice = computed(() => officeWorkspace(this.auth.user()));
  clientPath() {
    return this.isOffice() ? '/company/office/clients' : '/company/leads';
  }
  clientQuery(id: string) {
    return this.isOffice() ? { clientId: id } : { leadId: id };
  }
  readonly leadOptions = signal<
    Array<{ id: string; name: { en: string; ar: string }; reference: string }>
  >([]);
  readonly leadTotal = signal(0);
  readonly leadPage = signal(1);
  readonly leadSearch = signal('');
  readonly leadsLoading = signal(false);
  readonly selected = signal<CompanyTask | null>(null);
  readonly history = signal<any[]>([]);
  readonly historyTotal = signal(0);
  readonly historyPage = signal(1);
  readonly detailLoading = signal(false);
  readonly detailError = signal('');
  readonly cancelReason = signal('');
  draft = {
    title: '',
    titleAr: '',
    description: '',
    leadId: '',
    /** "lead:<id>" or "cold:<id>" (brokerage). */
    link: '',
    assigneeId: '',
    dueDate: '',
    priority: 'med',
  };
  readonly grouped = computed(() =>
    this.groups
      .map((group) => ({ group, items: this.tasks().filter((task) => task.group === group) }))
      .filter((g) => g.items.length),
  );
  private serial = 0;
  private detailSerial = 0;
  private optionsSerial = 0;
  private routeSerial = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private formId = crypto.randomUUID();
  private quickId = crypto.randomUUID();
  constructor() {
    void this.loadOptions();
    const subscription = this.route.queryParamMap.subscribe(async (params) => {
      const serial = ++this.routeSerial;
      const id = params.get('leadId') ?? '';
      const cold = this.isOffice() ? '' : (params.get('coldCallId') ?? '');
      this.leadFilter.set(id);
      this.coldFilter.set(id ? '' : cold);
      this.contextLead.set(null);
      this.contextCold.set(null);
      if (!id && cold && this.canReadLeads()) {
        try {
          const r = await this.api.sales.get('cold-calls/' + cold + '/history', { page: '1' });
          if (serial === this.routeSerial) this.contextCold.set({ id: cold, name: r.item.name });
        } catch (e) {
          if (serial === this.routeSerial) this.error.set((e as Error).message);
        }
      }
      if (id && this.canReadLeads()) {
        try {
          const l = await this.api.sales.get((this.isOffice() ? 'office/clients/' : 'leads/') + id);
          if (serial === this.routeSerial)
            this.contextLead.set({
              id: l.id,
              name: this.isOffice() ? { en: l.name, ar: l.name } : l.name,
              reference: l.reference ?? l.code,
            });
        } catch (e) {
          if (serial === this.routeSerial) this.error.set((e as Error).message);
        }
      }
      await this.reload();
      if (
        serial === this.routeSerial &&
        params.get('new') === '1' &&
        this.canManage() &&
        this.today()
      )
        await this.openForm();
    });
    this.destroy.onDestroy(() => {
      subscription.unsubscribe();
      this.serial++;
      this.detailSerial++;
      this.optionsSerial++;
      this.routeSerial++;
      clearTimeout(this.timer);
      clearTimeout(this.linkTimer);
      this.linksSerial++;
    });
  }
  groupName(g: string) {
    return (
      {
        overdue:
          this.statusFilter() === 'open'
            ? this.t('Overdue', 'متأخرة')
            : this.t('Past due dates', 'تواريخ سابقة'),
        today: this.t('Today', 'اليوم'),
        tomorrow: this.t('Tomorrow', 'غدًا'),
        week: this.t('Next 7 days', 'خلال 7 أيام'),
        later: this.t('Later', 'لاحقًا'),
      } as Record<string, string>
    )[g];
  }
  priority(p: string) {
    return (
      {
        high: this.t('High', 'عالية'),
        med: this.t('Medium', 'متوسطة'),
        low: this.t('Low', 'منخفضة'),
      } as Record<string, string>
    )[p];
  }
  status(s: string) {
    return (
      {
        open: this.t('Open', 'مفتوحة'),
        done: this.t('Completed', 'مكتملة'),
        cancelled: this.t('Cancelled', 'ملغاة'),
      } as Record<string, string>
    )[s];
  }
  date(s: string) {
    return new Intl.DateTimeFormat(this.ar() ? 'ar-EG-u-nu-latn' : 'en-GB', {
      timeZone: 'Africa/Cairo',
      dateStyle: 'medium',
    }).format(new Date(s.length === 10 ? s + 'T12:00:00Z' : s));
  }
  async loadOptions() {
    try {
      const r = await this.api.sales.get('tasks/options');
      this.assignees.set(r.assignees);
      this.canAssign.set(r.canAssign !== false);
    } catch (e) {
      this.error.set((e as Error).message);
    }
  }
  async reload(page = 1) {
    const serial = ++this.serial;
    this.loading.set(true);
    this.error.set('');
    try {
      const q: Record<string, string> = {
        page: String(page),
        limit: '50',
        status: this.statusFilter(),
      };
      if (this.groupFilter() !== 'all') q['group'] = this.groupFilter();
      if (this.ownerFilter()) q['assigneeId'] = this.ownerFilter();
      if (this.leadFilter()) q['leadId'] = this.leadFilter();
      if (this.coldFilter()) q['coldCallId'] = this.coldFilter();
      if (this.search().trim()) q['q'] = this.search().trim();
      const r = await this.api.list(q);
      if (serial === this.serial) {
        this.tasks.set(r.items);
        this.total.set(r.total);
        this.summary.set(r.summary);
        this.workloadRows.set(r.summary.byAssignee ?? []);
        this.today.set(r.today);
        this.asOf.set(r.asOf);
        this.page.set(page);
      }
    } catch (e) {
      if (serial === this.serial) this.error.set((e as Error).message);
    } finally {
      if (serial === this.serial) this.loading.set(false);
    }
  }
  searchChanged(s: string) {
    this.search.set(s);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.reload(), 250);
  }
  clearLead() {
    void this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
  }
  quickChanged(s: string) {
    this.quickAdd.set(s);
    this.quickId = crypto.randomUUID();
  }
  async addQuick() {
    if (!this.quickAdd().trim() || this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    try {
      await this.api.write('', {
        requestId: this.quickId,
        title: this.quickAdd().trim(),
        priority: 'med',
        ...(this.leadFilter() ? { leadId: this.leadFilter() } : {}),
        ...(this.coldFilter() ? { coldCallId: this.coldFilter() } : {}),
      });
      this.quickAdd.set('');
      this.quickId = crypto.randomUUID();
      await this.reload();
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
  async openForm(task?: CompanyTask) {
    this.editing.set(task ?? null);
    this.formError.set('');
    this.formId = crypto.randomUUID();
    this.draft = task
      ? {
          title: task.title.en,
          titleAr: task.title.ar,
          description: task.description,
          leadId: task.lead?.id ?? '',
          link: task.lead
            ? 'lead:' + task.lead.id
            : task.coldCall
              ? 'cold:' + task.coldCall.id
              : '',
          assigneeId: task.assignee?.id ?? '',
          dueDate: task.dueDate,
          priority: task.priority,
        }
      : {
          title: '',
          titleAr: '',
          description: '',
          leadId: this.leadFilter(),
          link: this.leadFilter()
            ? 'lead:' + this.leadFilter()
            : this.coldFilter()
              ? 'cold:' + this.coldFilter()
              : '',
          assigneeId: this.auth.user()?.id ?? '',
          dueDate: this.today(),
          priority: 'med',
        };
    this.dialog.set(true);
    this.leadSearch.set('');
    this.linkSearch.set('');
    if (!this.canReadLeads()) return;
    if (this.isOffice()) await this.loadLeads();
    else await this.loadLinks();
  }
  /** A new assignee: their own leads and cold calls, and the old pick is cleared. */
  assigneeChanged(id: string) {
    this.draft.assigneeId = id;
    this.draft.link = '';
    if (this.canReadLeads() && !this.isOffice()) void this.loadLinks();
  }
  linkSearchChanged(s: string) {
    this.linkSearch.set(s);
    clearTimeout(this.linkTimer);
    this.linkTimer = setTimeout(() => void this.loadLinks(), 250);
  }
  linkLeads() {
    return this.linkOptions().filter((o) => o.kind === 'lead');
  }
  linkColdCalls() {
    return this.linkOptions().filter((o) => o.kind === 'cold_call');
  }
  async loadLinks() {
    const serial = ++this.linksSerial;
    this.linksLoading.set(true);
    try {
      const r = await this.api.sales.get('tasks/link-options', {
        limit: '50',
        ...(this.draft.assigneeId ? { assigneeId: this.draft.assigneeId } : {}),
        ...(this.linkSearch().trim() ? { q: this.linkSearch().trim() } : {}),
      });
      if (serial !== this.linksSerial) return;
      const list = [...r.items];
      // Keep the current pick listed even when the search hides it.
      const [kind, id] = this.draft.link.split(':');
      if (id && !list.some((o: any) => o.id === id)) {
        const task = this.editing();
        const cur =
          kind === 'lead'
            ? (task?.lead ?? this.contextLead())
            : task?.coldCall
              ? { id: task.coldCall.id, name: { en: task.coldCall.name, ar: task.coldCall.name } }
              : this.contextCold()
                ? {
                    id: this.contextCold()!.id,
                    name: { en: this.contextCold()!.name, ar: this.contextCold()!.name },
                  }
                : null;
        if (cur && cur.id === id)
          list.unshift({
            kind: kind === 'lead' ? 'lead' : 'cold_call',
            id,
            name: cur.name,
            reference: (cur as any).reference ?? null,
            phone: '',
          });
      }
      this.linkOptions.set(list);
    } catch (e) {
      if (serial === this.linksSerial) this.formError.set((e as Error).message);
    } finally {
      if (serial === this.linksSerial) this.linksLoading.set(false);
    }
  }
  async loadLeads(page = 1) {
    const serial = ++this.optionsSerial;
    this.leadsLoading.set(true);
    try {
      const r = await this.api.sales.get('tasks/lead-options', {
        page: String(page),
        limit: '100',
        ...(this.leadSearch().trim() ? { q: this.leadSearch().trim() } : {}),
      });
      if (serial === this.optionsSerial) {
        const list = page === 1 ? r.items : [...this.leadOptions(), ...r.items];
        const current = this.editing()?.lead ?? this.contextLead();
        if (current && !list.some((l: any) => l.id === current.id)) list.unshift(current);
        this.leadOptions.set(list);
        this.leadTotal.set(r.total);
        this.leadPage.set(page);
      }
    } catch (e) {
      if (serial === this.optionsSerial) this.formError.set((e as Error).message);
    } finally {
      if (serial === this.optionsSerial) this.leadsLoading.set(false);
    }
  }
  async save() {
    if (this.saving()) return;
    this.saving.set(true);
    this.formError.set('');
    try {
      const current = this.editing();
      const result = await this.api.write(current ? '/' + current.id + '/update' : '', {
        requestId: this.formId,
        title: this.draft.title.trim(),
        ...(this.draft.titleAr.trim() ? { titleAr: this.draft.titleAr.trim() } : {}),
        description: this.draft.description.trim(),
        ...(this.isOffice()
          ? { leadId: this.draft.leadId || null }
          : {
              leadId: this.draft.link.startsWith('lead:') ? this.draft.link.slice(5) : null,
              coldCallId: this.draft.link.startsWith('cold:') ? this.draft.link.slice(5) : null,
            }),
        assigneeId: this.draft.assigneeId || null,
        dueDate: this.draft.dueDate,
        priority: this.draft.priority,
        ...(current ? { version: current.version } : {}),
      });
      this.dialog.set(false);
      await this.reload(this.page());
      await this.open(result.id);
    } catch (e) {
      this.formError.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
  async open(id: string) {
    const serial = ++this.detailSerial;
    this.selected.set(null);
    this.detailLoading.set(true);
    this.detailError.set('');
    this.cancelReason.set('');
    try {
      const [task, activity] = await Promise.all([this.api.get(id), this.api.activity(id)]);
      if (serial === this.detailSerial) {
        this.selected.set(task);
        this.history.set(activity.items);
        this.historyTotal.set(activity.total);
        this.historyPage.set(1);
      }
    } catch (e) {
      if (serial === this.detailSerial) this.detailError.set((e as Error).message);
    } finally {
      if (serial === this.detailSerial) this.detailLoading.set(false);
    }
  }
  close() {
    this.detailSerial++;
    this.selected.set(null);
    this.detailError.set('');
    this.detailLoading.set(false);
  }
  async moreHistory() {
    const task = this.selected();
    if (!task || this.detailLoading()) return;
    const serial = this.detailSerial;
    this.detailLoading.set(true);
    try {
      const page = this.historyPage() + 1;
      const r = await this.api.activity(task.id, page);
      if (serial === this.detailSerial) {
        this.history.update((a) => [...a, ...r.items]);
        this.historyPage.set(page);
        this.historyTotal.set(r.total);
      }
    } catch (e) {
      this.detailError.set((e as Error).message);
    } finally {
      if (serial === this.detailSerial) this.detailLoading.set(false);
    }
  }
  async action(task: CompanyTask, action: 'complete' | 'reopen' | 'cancel') {
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    this.detailError.set('');
    try {
      await this.api.write('/' + task.id + '/status', {
        version: task.version,
        action,
        ...(action === 'cancel' ? { reason: this.cancelReason().trim() } : {}),
      });
      await this.reload(this.page());
      if (this.selected()?.id === task.id) await this.open(task.id);
    } catch (e) {
      this.error.set((e as Error).message);
      this.detailError.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
  // ---- design: board / list views ----
  readonly view = signal<'board' | 'list'>('list');
  setView(v: 'board' | 'list') {
    if (this.view() === v) return;
    this.view.set(v);
    // The board shows open buckets plus a Done column, so it loads every status.
    this.groupFilter.set('all');
    this.statusFilter.set(v === 'board' ? 'all' : 'open');
    void this.reload();
  }
  readonly prColor: Record<string, string> = { high: '#E2553B', med: '#D99A28', low: '#C4C4BE' };
  readonly colColor: Record<string, string> = {
    overdue: '#B4442F',
    today: '#111113',
    tomorrow: '#8BB33A',
    week: '#C8F169',
    later: '#C4C4BE',
    done: '#1F7A4D',
  };
  readonly board = computed(() => {
    const open = this.tasks().filter((t) => t.status === 'open');
    return [
      ...this.groups.map((g) => ({
        key: g as string,
        name: this.groupName(g),
        items: open.filter((t) => t.group === g),
      })),
      {
        key: 'done',
        name: this.t('Done', 'منجزة'),
        items: this.tasks().filter((t) => t.status === 'done'),
      },
    ];
  });
  initials(name?: string | null) {
    return (name ?? '?')
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0].toUpperCase())
      .join('');
  }
  dueLabel(t: CompanyTask) {
    if (t.status === 'done' && t.completedAt)
      return this.t('Done ', 'أُنجزت ') + this.date(t.completedAt);
    if (t.dueDate === this.today()) return this.t('Today', 'اليوم');
    return this.date(t.dueDate);
  }
  /** Assignee load among the loaded tasks (shown when the user can see others' tasks). */
  readonly byAssignee = computed(() => {
    const rows = this.workloadRows(),
      max = Math.max(1, ...rows.map((r) => r.open));
    return rows.map((r) => ({
      name: r.name ?? this.t('Unassigned', 'دون مسؤول'),
      n: r.open,
      pct: (r.open / max) * 100 + '%',
    }));
  });

  async toggle(t: CompanyTask) {
    if (!this.canManage() || t.status === 'cancelled') return;
    await this.action(t, t.status === 'done' ? 'reopen' : 'complete');
  }
  // drag & drop: Done = complete, open buckets = reschedule, from Done = reopen
  readonly dragging = signal<CompanyTask | null>(null);
  readonly over = signal<string | null>(null);
  canDrop(col: string) {
    const t = this.dragging();
    if (!t || !this.canManage() || col === 'overdue') return false;
    if (col === 'done') return t.status === 'open';
    return t.status === 'done' ? true : t.group !== col;
  }
  dragOver(e: DragEvent, col: string) {
    if (!this.canDrop(col)) return;
    e.preventDefault();
    this.over.set(col);
  }
  private addDays(iso: string, n: number) {
    const d = new Date(iso + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  async drop(col: string) {
    const t = this.dragging();
    this.dragging.set(null);
    this.over.set(null);
    if (!t || !this.canDrop2(t, col)) return;
    if (col === 'done') return this.action(t, 'complete');
    if (t.status === 'done') await this.action(t, 'reopen');
    const due =
      col === 'today'
        ? this.today()
        : col === 'tomorrow'
          ? this.addDays(this.today(), 1)
          : col === 'week'
            ? this.addDays(this.today(), 3)
            : this.addDays(this.today(), 8);
    if (due === t.dueDate) return;
    const fresh = this.tasks().find((x) => x.id === t.id) ?? t;
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    try {
      await this.api.write('/' + fresh.id + '/update', {
        requestId: crypto.randomUUID(),
        title: fresh.title.en,
        ...(fresh.title.ar ? { titleAr: fresh.title.ar } : {}),
        description: fresh.description,
        leadId: fresh.lead?.id ?? null,
        assigneeId: fresh.assignee?.id ?? null,
        dueDate: due,
        priority: fresh.priority,
        version: fresh.version,
      });
      await this.reload(this.page());
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
  private canDrop2(t: CompanyTask, col: string) {
    if (!this.canManage() || col === 'overdue') return false;
    if (col === 'done') return t.status === 'open';
    return t.status === 'done' || t.group !== col;
  }

  activityName(a: string) {
    return (
      (
        {
          'task.created': this.t('Task created', 'تم إنشاء المهمة'),
          'task.updated': this.t('Task updated', 'تم تعديل المهمة'),
          'task.completed': this.t('Task completed', 'تم إنجاز المهمة'),
          'task.reopened': this.t('Task reopened', 'تمت إعادة الفتح'),
          'task.cancelled': this.t('Task cancelled', 'تم إلغاء المهمة'),
          'task.seeded': this.t('Initial sample task', 'مهمة تجريبية أولية'),
        } as Record<string, string>
      )[a] ?? a
    );
  }
}
