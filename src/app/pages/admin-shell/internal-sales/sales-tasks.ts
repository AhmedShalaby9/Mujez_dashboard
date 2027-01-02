import { DateTimePicker } from '../../../shared/date-time-picker';
import { Pager } from '../../../shared/pager';
import { Component, DestroyRef, HostListener, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { PersonPicker } from '../../../shared/person-picker';
import { AdminUiState } from '../admin-ui-state';
import {
  InternalSalesApi,
  SALES_TASK_GROUPS,
  type SalesLead,
  type SalesTask,
} from '../../../internal-sales-api.service';

/** Internal sales tasks: the company Tasks screen (board / list, drawer, form) on the sales team's work. */
@Component({
  selector: 'app-sales-tasks',
  imports: [DateTimePicker, Pager, FormsModule, PersonPicker, RouterLink],
  templateUrl: './sales-tasks.html',
  styleUrls: [
    '../admin-ui.scss',
    '../admin-table.scss',
    '../../company-shell/company-ui.scss',
    '../../company-shell/tasks/tasks.scss',
    './sales-tasks.scss',
  ],
})
export class SalesTasks {
  readonly ui = inject(AdminUiState);
  private readonly api = inject(InternalSalesApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroy = inject(DestroyRef);
  readonly ar = computed(() => this.ui.lang() === 'ar');
  t(en: string, ar: string) {
    return this.ar() ? ar : en;
  }

  /** The page is behind sales.tasks, and everyone who has it manages tasks (scoped by the API). */
  readonly canManage = () => true;
  readonly tasks = signal<SalesTask[]>([]);
  readonly total = signal(0);
  readonly page = signal(1);
  readonly today = signal('');
  readonly summary = signal<Record<string, any>>({});
  readonly groups = SALES_TASK_GROUPS;
  readonly groupFilter = signal('all');
  readonly statusFilter = signal('open');
  readonly ownerFilter = signal('');
  readonly leadFilter = signal('');
  readonly contextLead = signal<{ id: string; name: string } | null>(null);
  readonly search = signal('');
  readonly quickAdd = signal('');
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly formError = signal('');
  readonly dialog = signal(false);
  readonly editing = signal<SalesTask | null>(null);
  readonly assignees = signal<{ id: string; name: string }[]>([]);
  readonly canAssign = signal(false);
  readonly me = signal('');
  readonly selected = signal<SalesTask | null>(null);
  readonly detailLoading = signal(false);
  readonly detailError = signal('');
  readonly cancelReason = signal('');
  draft = { title: '', description: '', leadId: '', assigneeId: '', dueDate: '', priority: 'med' };
  leadSearch = '';
  leadLabel = '';
  readonly leadMatches = signal<SalesLead[]>([]);
  private serial = 0;
  private detailSerial = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private leadTimer?: ReturnType<typeof setTimeout>;

  readonly grouped = computed(() =>
    this.groups
      .map((group) => ({ group, items: this.tasks().filter((x) => x.group === group) }))
      .filter((g) => g.items.length),
  );

  constructor() {
    void this.loadOptions();
    const sub = this.route.queryParamMap.subscribe(async (params) => {
      const id = params.get('leadId') ?? '';
      this.leadFilter.set(id);
      this.contextLead.set(null);
      if (id) {
        try {
          const l = await this.api.lead(id);
          this.contextLead.set({ id: l.id, name: l.fullName });
        } catch (e) {
          this.error.set((e as Error).message);
        }
      }
      await this.reload();
      if (params.get('new') === '1') this.openForm();
    });
    this.destroy.onDestroy(() => {
      sub.unsubscribe();
      this.serial++;
      this.detailSerial++;
      clearTimeout(this.timer);
      clearTimeout(this.leadTimer);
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
  historyName(k: string) {
    return (
      (
        {
          created: this.t('Task created', 'تم إنشاء المهمة'),
          updated: this.t('Task updated', 'تم تعديل المهمة'),
          completed: this.t('Task completed', 'تم إنجاز المهمة'),
          reopened: this.t('Task reopened', 'تمت إعادة الفتح'),
          cancelled: this.t('Task cancelled', 'تم إلغاء المهمة'),
        } as Record<string, string>
      )[k] ?? k
    );
  }

  async loadOptions() {
    try {
      const r = await this.api.taskOptions();
      this.assignees.set(r.assignees);
      this.canAssign.set(r.canAssign);
      this.me.set(r.me);
      if (!this.today()) this.today.set(r.today);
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
      if (this.search().trim()) q['q'] = this.search().trim();
      const r = await this.api.tasks(q);
      if (serial !== this.serial) return;
      this.tasks.set(r.items);
      this.total.set(r.total);
      this.summary.set(r.summary);
      this.today.set(r.today);
      this.page.set(page);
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
  async addQuick() {
    const title = this.quickAdd().trim();
    if (!title || this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    try {
      await this.api.saveTask(null, {
        title,
        priority: 'med',
        ...(this.leadFilter() ? { leadId: this.leadFilter() } : {}),
      });
      this.quickAdd.set('');
      await this.reload();
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }

  // ---------- form ----------
  openForm(task?: SalesTask) {
    this.editing.set(task ?? null);
    this.formError.set('');
    this.draft = task
      ? {
          title: task.title,
          description: task.description,
          leadId: task.lead?.id ?? '',
          assigneeId: task.assignee?.id ?? '',
          dueDate: task.dueDate,
          priority: task.priority,
        }
      : {
          title: '',
          description: '',
          leadId: this.leadFilter(),
          assigneeId: this.me(),
          dueDate: this.today(),
          priority: 'med',
        };
    const lead = task?.lead ?? (this.leadFilter() ? this.contextLead() : null);
    this.leadLabel = lead
      ? lead.name + ((lead as any).company ? ' · ' + (lead as any).company : '')
      : '';
    this.leadSearch = this.leadLabel;
    this.leadMatches.set([]);
    this.dialog.set(true);
  }
  leadSearchChanged(s: string) {
    this.leadSearch = s;
    if (s !== this.leadLabel) {
      this.draft.leadId = '';
      this.leadLabel = '';
    }
    clearTimeout(this.leadTimer);
    if (!s.trim()) return this.leadMatches.set([]);
    this.leadTimer = setTimeout(async () => {
      try {
        const r = await this.api.leads({ search: s.trim(), limit: 8 });
        this.leadMatches.set(r.items);
      } catch {
        this.leadMatches.set([]);
      }
    }, 250);
  }
  pickLead(l: SalesLead) {
    this.draft.leadId = l.id;
    this.leadLabel = l.fullName + (l.companyName ? ' · ' + l.companyName : '');
    this.leadSearch = this.leadLabel;
    this.leadMatches.set([]);
  }
  clearPickedLead() {
    this.draft.leadId = '';
    this.leadLabel = '';
    this.leadSearch = '';
    this.leadMatches.set([]);
  }
  async save() {
    if (this.saving()) return;
    this.saving.set(true);
    this.formError.set('');
    try {
      const current = this.editing();
      const r = await this.api.saveTask(current?.id ?? null, {
        title: this.draft.title.trim(),
        description: this.draft.description.trim(),
        leadId: this.draft.leadId || null,
        ...(this.canAssign() || !current ? { assigneeId: this.draft.assigneeId || null } : {}),
        dueDate: this.draft.dueDate,
        priority: this.draft.priority,
        ...(current ? { version: current.version } : {}),
      });
      this.dialog.set(false);
      await this.reload(this.page());
      await this.open(r.id);
    } catch (e) {
      this.formError.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }

  // ---------- drawer ----------
  async open(id: string) {
    const serial = ++this.detailSerial;
    this.selected.set(null);
    this.detailLoading.set(true);
    this.detailError.set('');
    this.cancelReason.set('');
    try {
      const task = await this.api.task(id);
      if (serial === this.detailSerial) this.selected.set(task);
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
  @HostListener('document:keydown.escape') escape() {
    if (this.dialog()) {
      if (!this.saving()) this.dialog.set(false);
    } else if (this.selected()) this.close();
  }
  async action(task: SalesTask, action: 'complete' | 'reopen' | 'cancel') {
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    this.detailError.set('');
    try {
      await this.api.taskStatus(task.id, {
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
  async toggle(t: SalesTask) {
    if (t.status === 'cancelled') return;
    await this.action(t, t.status === 'done' ? 'reopen' : 'complete');
  }

  // ---------- board / list (same as company Tasks) ----------
  readonly view = signal<'board' | 'list'>('list');
  setView(v: 'board' | 'list') {
    if (this.view() === v) return;
    this.view.set(v);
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
  dueLabel(t: SalesTask) {
    if (t.status === 'done' && t.completedAt)
      return this.t('Done ', 'أُنجزت ') + this.date(t.completedAt);
    if (t.dueDate === this.today()) return this.t('Today', 'اليوم');
    return this.date(t.dueDate);
  }
  readonly byAssignee = computed(() => {
    const rows: { id: string | null; name: string | null; open: number }[] =
      this.summary()['byAssignee'] ?? [];
    const max = Math.max(1, ...rows.map((r) => r.open));
    return rows.map((r) => ({
      name: r.name ?? this.t('Unassigned', 'دون مسؤول'),
      n: r.open,
      pct: (r.open / max) * 100 + '%',
    }));
  });
  // drag & drop: Done = complete, open buckets = reschedule, from Done = reopen
  readonly dragging = signal<SalesTask | null>(null);
  readonly over = signal<string | null>(null);
  canDrop(col: string) {
    const t = this.dragging();
    if (!t || col === 'overdue') return false;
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
    if (!t || !this.canDrop(col)) return this.endDrag();
    this.endDrag();
    if (col === 'done') return this.action(t, 'complete');
    let fresh = t;
    if (t.status === 'done') {
      await this.action(t, 'reopen');
      fresh = this.tasks().find((x) => x.id === t.id) ?? t;
    }
    const due =
      col === 'today'
        ? this.today()
        : col === 'tomorrow'
          ? this.addDays(this.today(), 1)
          : col === 'week'
            ? this.addDays(this.today(), 3)
            : this.addDays(this.today(), 8);
    if (due === fresh.dueDate || this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    try {
      await this.api.saveTask(fresh.id, {
        title: fresh.title,
        dueDate: due,
        version: fresh.version,
      });
      await this.reload(this.page());
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
  private endDrag() {
    this.dragging.set(null);
    this.over.set(null);
  }
}
