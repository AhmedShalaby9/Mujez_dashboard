import { compactMoney } from '../../../compact-numbers';
import { STAGE_NAMES } from '../../../sales-api.service';

export type AuditNames = Record<string, string>;
export interface AuditChange {
  label: string;
  /** Absent when only the new value was recorded. */
  from?: string;
  to?: string;
}
type Lang = 'en' | 'ar';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const ISO = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;
const HIDDEN = ['version', 'updatedAt', 'updated_at', 'id', 'requestId'];
const LABELS: Record<string, [string, string]> = {
  owner: ['Owner', 'المسؤول'],
  ownerId: ['Owner', 'المسؤول'],
  ownerName: ['Owner', 'المسؤول'],
  assigneeId: ['Assignee', 'المكلف'],
  agentId: ['Agent', 'المندوب'],
  leadId: ['Lead', 'العميل'],
  projectId: ['Project', 'المشروع'],
  teamId: ['Team', 'الفريق'],
  dealId: ['Deal', 'الصفقة'],
  stage: ['Stage', 'المرحلة'],
  status: ['Status', 'الحالة'],
  brokerageStatus: ['Lead status', 'حالة العميل'],
  approvalStatus: ['Approval', 'الاعتماد'],
  name: ['Name', 'الاسم'],
  title: ['Title', 'العنوان'],
  phone: ['Phone', 'الهاتف'],
  email: ['Email', 'البريد الإلكتروني'],
  source: ['Source', 'المصدر'],
  role: ['Role', 'الدور'],
  roles: ['Roles', 'الأدوار'],
  tags: ['Tags', 'الوسوم'],
  note: ['Comment', 'تعليق'],
  reason: ['Reason', 'السبب'],
  bulk: ['Bulk change', 'تعديل جماعي'],
  outcome: ['Outcome', 'النتيجة'],
  followUpAt: ['Callback', 'موعد المتابعة'],
  budgetMinor: ['Budget', 'الميزانية'],
  valueMinor: ['Value', 'القيمة'],
  memberUserIds: ['Members', 'الأعضاء'],
  leadUserId: ['Team leader', 'قائد الفريق'],
};

export function auditLabel(key: string, lang: Lang) {
  const known = LABELS[key];
  if (known) return known[lang === 'ar' ? 1 : 0];
  const words = key
    .replace(/Minor$|Ids?$/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[._]/g, ' ')
    .toLowerCase()
    .trim();
  return words ? words[0].toUpperCase() + words.slice(1) : key;
}

export function auditValue(key: string, value: unknown, names: AuditNames, lang: Lang): string {
  const ar = lang === 'ar';
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? (ar ? 'نعم' : 'Yes') : ar ? 'لا' : 'No';
  if (Array.isArray(value))
    return value.length
      ? value.map((v) => auditValue(key, v, names, lang)).join(ar ? '، ' : ', ')
      : '—';
  if (typeof value === 'object') {
    const o = value as Record<string, unknown>;
    if (typeof o['en'] === 'string') return String(o[lang] || o['en']);
    return Object.entries(o)
      .map(([k, v]) => auditLabel(k, lang) + ': ' + auditValue(k, v, names, lang))
      .join(' · ');
  }
  const text = String(value);
  if (key.endsWith('Minor') && /^\d+$/.test(text)) return compactMoney(text);
  if (UUID.test(text))
    return names[text.toLowerCase()] ?? (ar ? 'سجل ' : 'Record ') + text.slice(0, 8);
  if (ISO.test(text) && !Number.isNaN(Date.parse(text)))
    return new Intl.DateTimeFormat(ar ? 'ar-EG-u-nu-latn' : 'en-GB', {
      dateStyle: 'medium',
      ...(text.includes('T') ? { timeStyle: 'short' as const } : {}),
      timeZone: 'Africa/Cairo',
    }).format(new Date(text));
  if (/status|stage|outcome|priority|kind|type|role|action|decision/i.test(key)) {
    const stage = (STAGE_NAMES[lang] as Record<string, string>)[text];
    if (stage) return stage;
    if (/^[a-z]+(_[a-z]+)*$/.test(text)) return auditLabel(text, lang);
  }
  return text;
}

const record = (v: unknown) =>
  (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) as Record<string, unknown>;

/** What an audit entry changed, as readable lines. */
export function auditChanges(
  entry: { before: unknown; after: unknown },
  names: AuditNames,
  lang: Lang,
): AuditChange[] {
  const before = record(entry.before),
    after = record(entry.after);
  const show = (key: string, v: unknown) => auditValue(key, v, names, lang);
  const changes: AuditChange[] = [];
  const paired = new Set<string>();
  // "ownerBefore" and "ownerAfter" describe one change.
  for (const key of Object.keys(after)) {
    const base = key.endsWith('Before') ? key.slice(0, -6) : '';
    if (!base || !(base + 'After' in after)) continue;
    paired.add(key).add(base + 'After');
    const from = show(base, after[key]),
      to = show(base, after[base + 'After']);
    changes.push(
      from === to
        ? { label: auditLabel(base, lang), to }
        : { label: auditLabel(base, lang), from, to },
    );
  }
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (paired.has(key) || HIDDEN.includes(key)) continue;
    if (JSON.stringify(before[key]) === JSON.stringify(after[key])) continue;
    changes.push({
      label: auditLabel(key, lang),
      ...(key in before ? { from: show(key, before[key]) } : {}),
      ...(key in after ? { to: show(key, after[key]) } : {}),
    });
  }
  return changes;
}
