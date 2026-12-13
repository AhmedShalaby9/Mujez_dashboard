import { Injectable, inject } from '@angular/core';
import { InventoryApi } from './inventory-api.service';
export interface Volume {
  month: string;
  deals: number;
  valueMinor: string;
}
export interface CompanyReport {
  asOf: string;
  from: string;
  to: string;
  timeZone: string;
  volume: Volume[];
  funnel: { key: string; count: number }[];
  /** "status": brokerage lead statuses (not ordered steps); "stage": an office's ordered funnel. */
  funnelKind?: 'status' | 'stage';
  sources: { key: string; leads: number; won: number; conversion: number | null }[];
  owners: {
    id: string | null;
    name: string | null;
    leads: number;
    deals: number;
    saleValueMinor: string;
  }[];
  summary: {
    leads: number;
    signedSales: number;
    signedSaleValueMinor: string;
    recordedPaidCommissionMinor: string | null;
  };
  /** Brokerages only: where cold calls stand now, and calls logged in the period. */
  coldCalls?: ColdCallReport | null;
}
export interface ColdCallReport {
  total: number;
  notCalled: number;
  inProgress: number;
  onPipeline: number;
  closed: number;
  unassigned: number;
  pipeline: { status: string; count: number }[];
  callsLogged: number;
  movedToPipeline: number;
  outcomes: { outcome: string; count: number }[];
}
export interface AuditEntry {
  id: string;
  actor: { id: string; name: string | null } | null;
  action: string;
  resourceType: string;
  resourceId: string;
  before: unknown;
  after: unknown;
  ip: string | null;
  at: string;
  /** Display names for ids mentioned by the entry (detail responses). */
  names?: Record<string, string>;
}
export interface AuditPage {
  items: AuditEntry[];
  names?: Record<string, string>;
  total: number;
  nextCursor: string | null;
  asOf: string;
  timeZone: string;
}
export interface Overview {
  asOf: string;
  today: string;
  timeZone: string;
  segment: string;
  metrics: {
    pipeline?: { saleValueMinor: string; saleCount: number; leaseCount: number };
    newLeads7d?: number;
    todayTasks?: number;
    paidCommissionMtd?: string;
    projects?: number;
  };
  todayTasks:
    | {
        id: string;
        title: { en: string; ar: string };
        priority: string;
        leadId: string | null;
        assignee: string | null;
      }[]
    | null;
  scoredLeads:
    | {
        id: string;
        reference: string;
        name: { en: string; ar: string };
        want: { en: string; ar: string };
        budgetMinor: string | null;
        score: number;
        owner: string | null;
      }[]
    | null;
  keyDates:
    | {
        id: string;
        reference: string;
        title: { en: string; ar: string };
        valueMinor: string;
        date: string;
        status: string;
        owner: string | null;
      }[]
    | null;
  attentionLeads:
    { id: string; reference: string; name: { en: string; ar: string }; attempts: number }[] | null;
  inventory: Record<string, number> | null;
  chart: Volume[] | null;
  alerts: { id: string; count: number; route: string }[];
}
export function volumePercent(value: string, rows: Volume[]): number {
  const max = rows.reduce((m, r) => (BigInt(r.valueMinor) > m ? BigInt(r.valueMinor) : m), 0n);
  return max === 0n ? 0 : Number((BigInt(value) * 10000n) / max) / 100;
}
@Injectable({ providedIn: 'root' })
export class CompanyInsightsApi {
  readonly api = inject(InventoryApi);
  get<T>(path: string, query: Record<string, string> = {}) {
    return this.api.get<T>(path.replace(/^\//, ''), query);
  }
  money(v: string | null) {
    return this.api.money(v);
  }
  exportReport(period: string, lang: string, segment?: 'res' | 'com') {
    return this.api.write<{ fileName: string; content: string }>('reports/export', {
      period,
      lang,
      ...(segment ? { segment } : {}),
    });
  }
  exportReportPdf(period: string, lang: string, segment?: 'res' | 'com') {
    return this.api.write<{ fileName: string; content: string }>('reports/export-pdf', {
      period,
      lang,
      ...(segment ? { segment } : {}),
    });
  }
}
