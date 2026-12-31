import { Injectable, inject } from '@angular/core';
import { AuthService } from './auth.service';

export type SalesStage =
  | 'new'
  | 'contacted'
  | 'callback'
  | 'no_answer'
  | 'online_meeting'
  | 'offline_meeting'
  | 'proposal'
  | 'won'
  | 'lost'
  | 'not_interested'
  | 'needs_other_system'
  | 'low_budget';
export type ActivityKind = 'call' | 'meeting' | 'demo' | 'follow_up';
export interface SalesLead {
  id: string;
  fullName: string;
  companyName: string | null;
  phone: string | null;
  email: string | null;
  city: string | null;
  companyType: string | null;
  teamSize: number | null;
  source: string;
  campaign: string | null;
  stage: SalesStage;
  lostReason: string | null;
  /** What they need when it is not a real estate CRM (e.g. a medical clinic system). */
  otherNeed?: string | null;
  /** A second number (e.g. the office line) and its name. */
  secondPhone?: string | null;
  secondPhoneLabel?: string | null;
  notes: string | null;
  ownerId: string | null;
  ownerName: string | null;
  demoRequestId: string | null;
  nextActivityAt: string | null;
  stageChangedAt: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  lastComment: string | null;
  lastCommentAt: string | null;
  activities?: SalesActivity[];
  timeline?: LeadEvent[];
  tasks?: {
    id: string;
    reference: string;
    title: string;
    dueDate: string;
    priority: 'high' | 'med' | 'low';
    status: string;
    assignee: string | null;
  }[];
}
export const SALES_TASK_GROUPS = ['overdue', 'today', 'tomorrow', 'week', 'later'] as const;
export interface SalesTask {
  id: string;
  reference: string;
  title: string;
  description: string;
  lead: { id: string; name: string; company: string | null; archivedAt: string | null } | null;
  assignee: { id: string; name: string } | null;
  dueDate: string;
  group: (typeof SALES_TASK_GROUPS)[number];
  overdue: boolean;
  priority: 'high' | 'med' | 'low';
  status: 'open' | 'done' | 'cancelled';
  cancelReason: string | null;
  version: number;
  completedAt: string | null;
  completedBy: { id: string; name: string } | null;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
  history?: { id: string; kind: string; note: string | null; actor: string | null; at: string }[];
}
export interface LeadEvent {
  id: string;
  kind: 'created' | 'comment' | 'call' | 'whatsapp' | 'meeting' | 'stage' | 'assign' | 'scheduled';
  note: string | null;
  details: Record<string, any>;
  actorId: string | null;
  actor: string | null;
  at: string;
}
export interface SalesActivity {
  id: string;
  leadId: string;
  leadName: string;
  leadCompany: string | null;
  kind: ActivityKind;
  title: string;
  startsAt: string;
  durationMinutes: number;
  notes: string | null;
  ownerId: string;
  ownerName: string | null;
  status: 'open' | 'done' | 'cancelled';
  version: number;
}
export interface SalesOptions {
  stages: SalesStage[];
  sources: string[];
  companyTypes: string[];
  activityKinds: ActivityKind[];
  owners: { id: string; name: string; email: string }[];
  me: string;
  canSeeAll: boolean;
  can: { leads: boolean; pipeline: boolean; calendar: boolean; tasks?: boolean };
}
export interface LeadPage {
  items: SalesLead[];
  total: number;
  page: number;
  limit: number;
  stages: Record<SalesStage, number>;
}

/** Mujez's own sales team: prospects for the CRM, worked from the admin portal. */
@Injectable({ providedIn: 'root' })
export class InternalSalesApi {
  private readonly auth = inject(AuthService);
  private readonly base = '/admin/api/v1/internal-sales';
  options(): Promise<SalesOptions> {
    return this.auth.request(this.base + '/options');
  }
  leads(q: Record<string, string | number | undefined>): Promise<LeadPage> {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '') p.set(k, String(v));
    return this.auth.request(this.base + '/leads?' + p.toString());
  }
  lead(id: string): Promise<SalesLead> {
    return this.auth.request(this.base + '/leads/' + id);
  }
  create(body: Record<string, unknown>): Promise<SalesLead> {
    return this.auth.request(this.base + '/leads', body);
  }
  update(id: string, body: Record<string, unknown>): Promise<SalesLead> {
    return this.auth.request(this.base + '/leads/' + id, body);
  }
  taskOptions(): Promise<{
    me: string;
    canAssign: boolean;
    assignees: { id: string; name: string }[];
    today: string;
  }> {
    return this.auth.request(this.base + '/tasks/options');
  }
  tasks(q: Record<string, string>): Promise<{
    items: SalesTask[];
    total: number;
    summary: Record<string, any>;
    today: string;
  }> {
    return this.auth.request(this.base + '/tasks?' + new URLSearchParams(q).toString());
  }
  task(id: string): Promise<SalesTask> {
    return this.auth.request(this.base + '/tasks/' + id);
  }
  saveTask(id: string | null, body: Record<string, unknown>): Promise<SalesTask> {
    return this.auth.request(this.base + '/tasks' + (id ? '/' + id + '/update' : ''), body);
  }
  taskStatus(
    id: string,
    body: { version: number; action: string; reason?: string },
  ): Promise<SalesTask> {
    return this.auth.request(this.base + '/tasks/' + id + '/status', body);
  }
  feedback(id: string, body: { kind: string; note: string; outcome?: string }): Promise<SalesLead> {
    return this.auth.request(this.base + '/leads/' + id + '/feedback', body);
  }
  archive(id: string, version: number) {
    return this.auth.request(this.base + '/leads/' + id + '/archive', { version });
  }
  import(body: {
    rows: Record<string, unknown>[];
    campaign?: string;
    source?: string;
  }): Promise<{ created: number; skipped: { row: number; reason: string }[] }> {
    return this.auth.request(this.base + '/leads/import', body);
  }
  calendar(from: string, to: string, ownerId?: string): Promise<{ items: SalesActivity[] }> {
    const p = new URLSearchParams({ from, to });
    if (ownerId) p.set('ownerId', ownerId);
    return this.auth.request(this.base + '/calendar?' + p.toString());
  }
  addActivity(body: Record<string, unknown>): Promise<SalesActivity> {
    return this.auth.request(this.base + '/activities', body);
  }
  changeActivity(id: string, body: Record<string, unknown>): Promise<SalesActivity> {
    return this.auth.request(this.base + '/activities/' + id, body);
  }
}
