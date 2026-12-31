import { Injectable, inject } from '@angular/core';
import { SalesApi } from './sales-api.service';
export type DealStatus = 'eoi' | 'reservation' | 'contracted' | 'cancelled';
export type ApprovalStatus = 'pending' | 'approved' | 'rejected';
export interface DealDocument {
  id: string;
  kind: string;
  fileName: string;
  mimeType: string;
  createdAt: string;
}
export interface Deal {
  id: string;
  leadId: string;
  lead: string;
  agentId: string;
  agent: string;
  clientName: string;
  clientPhone: string;
  sellingType: 'primary' | 'resale';
  status: DealStatus;
  approvalStatus: ApprovalStatus;
  rejectionReason: string | null;
  /** Why finance did not book this deal; see financeNoteText(). */
  financeNote?: string | null;
  /** Set when the developer claim was booked in Finance. */
  developerClaimObligationId?: string | null;
  financeReversedAt?: string | null;
  developerId: string;
  developer: string;
  projectId: string;
  project: string;
  unitValueMinor: string;
  /** The developer's commission in basis points (2.5% = 250). Approvers only. */
  developerCommissionBps?: number | null;
  /** Detail page, approvers: what to pre-fill (the developer's agreement or last rate). */
  suggestedDeveloperCommissionBps?: number | null;
  details: Record<string, any>;
  version: number;
  /** The version last approved; null until first approved. Compare to `version`
   * to tell whether the deal was edited since its last approval. */
  approvedVersion: number | null;
  createdBy: string;
  approvedBy: string | null;
  approvedAt: string | null;
  /** First approval as a contract; never changes afterwards. */
  contractedAt: string | null;
  contractModifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
  documents?: DealDocument[];
  events?: { action: string; version: number; actorId: string; createdAt: string }[];
}
/** Readable text for a deal / commission finance note from the API. */
export function financeNoteText(note: string, t: (en: string, ar: string) => string) {
  if (note === 'finance_not_setup')
    return t(
      'Not booked in Finance: Finance is not set up yet.',
      'لم يُسجّل في المالية: المالية غير مُعدّة بعد.',
    );
  if (note === 'no_developer_agreement')
    return t(
      'Developer claim not booked: this developer has no active commission agreement in Finance.',
      'لم تُسجّل مطالبة المطوّر: لا توجد اتفاقية عمولة مفعّلة لهذا المطوّر في المالية.',
    );
  if (note === 'zero_commission')
    return t(
      'Developer claim not booked: the agreement gives no commission for this value.',
      'لم تُسجّل مطالبة المطوّر: الاتفاقية لا تعطي عمولة لهذه القيمة.',
    );
  if (note.startsWith('reversal_failed'))
    return (
      t('Finance could not be reversed: ', 'تعذّر عكس القيود المالية: ') +
      note.replace(/^reversal_failed:\s*/, '')
    );
  return (
    t('Not booked in Finance: ', 'لم يُسجّل في المالية: ') + note.replace(/^posting_failed:\s*/, '')
  );
}
export interface DealOptions {
  /** Leads, and cold calls on the Pipeline (`kind: 'cold_call'`): a deal
   * saved on one sends `coldCallId`, and the server turns it into a lead. */
  leads: {
    id: string;
    name: string;
    phone: string;
    ownerId: string | null;
    kind?: 'lead' | 'cold_call';
    pipelineStatus?: string;
    /** Cold calls only: the lead with this phone that a deal will go on, when you can see it. */
    existingLead?: { id: string; name: string } | null;
  }[];
  agents: { id: string; name: string }[];
  /** `suggestedCommission*` reach owners and Sales Admins only: Finance's active
   * agreement first, else the rate on this developer's last deal. */
  developers: {
    id: string;
    name: string;
    version: number;
    suggestedCommissionBps?: number | null;
    suggestedCommissionSource?: 'agreement' | 'last_deal' | null;
  }[];
  projects: { id: string; code: string; name: string; developerId: string }[];
  unitTypes: string[];
  finishingTypes: string[];
  canApprove: boolean;
  canManageInventory: boolean;
}
@Injectable({ providedIn: 'root' })
export class BrokerageDealsApi {
  private readonly api = inject(SalesApi);
  options() {
    return this.api.get('brokerage/deals/options') as Promise<DealOptions>;
  }
  leads(search: string) {
    return this.api.get('brokerage/deals/leads', { search }) as Promise<DealOptions['leads']>;
  }
  list(q: Record<string, string>) {
    return this.api.get('brokerage/deals', q) as Promise<{
      items: Deal[];
      total: number;
      summary: Record<DealStatus, number>;
      periods?: { month: number; year: number; lastYear: number };
    }>;
  }
  detail(id: string) {
    return this.api.get(`brokerage/deals/${id}`) as Promise<Deal>;
  }
  deleteDocument(id: string, documentId: string, version: number) {
    return this.api.write(`brokerage/deals/${id}/documents/${documentId}/delete`, { version });
  }
  save(body: Record<string, unknown>, id?: string) {
    return this.api.write(
      id ? `brokerage/deals/${id}/update` : 'brokerage/deals',
      body,
    ) as Promise<Deal>;
  }
  decide(
    id: string,
    version: number,
    decision: 'approved' | 'rejected',
    reason?: string,
    developerCommissionBps?: number,
  ) {
    return this.api.write(`brokerage/deals/${id}/decision`, {
      version,
      decision,
      reason,
      developerCommissionBps,
    }) as Promise<Deal>;
  }
  createDeveloper(name: string) {
    return this.api.write('brokerage/developers', { name }) as Promise<{
      id: string;
      name: string;
    }>;
  }
  developers() {
    return this.api.get('brokerage/developers') as Promise<
      { id: string; name: string; version: number }[]
    >;
  }
  updateDeveloper(id: string, name: string, version: number) {
    return this.api.write(`brokerage/developers/${id}/update`, { name, version });
  }
  archiveDeveloper(id: string, version: number) {
    return this.api.write(`brokerage/developers/${id}/archive`, { version });
  }
  createProject(body: Record<string, unknown>) {
    return this.api.write('brokerage/projects', body) as Promise<{
      id: string;
      name: string;
      developerId: string;
      code: string;
    }>;
  }
}

/** "2.5" (percent text) as basis points, or null when it is not between 0.01% and 100%. */
export function percentToBps(v: string | number | null | undefined): number | null {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(',', '.'));
  if (!Number.isFinite(n)) return null;
  const bps = Math.round(n * 100);
  return bps >= 1 && bps <= 10000 ? bps : null;
}
/** 250 → "2.5" */
export function bpsToPercent(bps: number | null | undefined) {
  return bps == null ? '' : String(bps / 100);
}
