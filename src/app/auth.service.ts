import { inject, Injectable, signal } from '@angular/core';
import { Router, type CanActivateFn } from '@angular/router';
import { RUNTIME_CONFIG } from './runtime-config';
export interface User {
  id: string;
  name: string;
  email: string;
  role: string;
  roles?: string[];
  rolesVersion?: number;
  roleName?: { en: string; ar: string };
  /** The job title HR set on the employee; shown instead of the role name when set. */
  jobTitle?: string | null;
  permissions: string[];
  pool: string;
  /** Company-user read scope: 'own' (e.g. a plain sales agent) sees only their own records. */
  scope?: 'own' | 'team' | 'company' | 'platform';
  mustChangePassword?: boolean;
  companyId?: string;
  company?: {
    id: string;
    slug: string;
    name: { en: string; ar: string };
    status: string;
    hrEnabled?: boolean;
    /** Attendance on its own: every user checks in and out, the admin manages it. */
    attendanceEnabled?: boolean;
    financeEnabled?: boolean;
    aiEnabled?: boolean;
    type?: string;
  };
  /** Present only when this session is a platform admin inside a controlled workspace session. */
  workspace?: {
    sessionId: string;
    mode: 'read' | 'manage';
    reason: string | null;
    startedAt: string;
    manageExpiresAt: string | null;
    platformUserName: string;
    platformRoleName?: { en: string; ar: string };
    company: {
      id: string;
      uuid: string;
      type?: string;
      slug: string;
      name: { en: string; ar: string };
      status: string;
    };
  };
}
export function officeWorkspace(u: User | null | undefined) {
  return (u?.company?.type ?? u?.workspace?.company?.type) === 'real_estate_office';
}
export function brokerageCompany(u: User | null | undefined) {
  return (u?.company?.type ?? u?.workspace?.company?.type) === 'brokerage';
}
export const brokerageReservationsRedirect: CanActivateFn = () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  return brokerageCompany(auth.user()) ? router.createUrlTree(['/company/deals']) : true;
};
/** Brokerages browse the shared catalog; they have no company-owned unit stock page. */
export const brokerageUnitsRedirect: CanActivateFn = () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  return brokerageCompany(auth.user()) ? router.createUrlTree(['/company/catalog/units']) : true;
};
export function hrModuleEnabled(u: User | null | undefined) {
  return !!u && u.company?.hrEnabled !== false;
}
/** The Attendance module: every user records their own attendance. */
export function attendanceForEveryone(u: User | null | undefined) {
  return !!u && !u.workspace && u.company?.attendanceEnabled === true;
}
/** Attendance pages work with the HR module or the Attendance module. */
export function attendanceEnabled(u: User | null | undefined) {
  return hrModuleEnabled(u) || attendanceForEveryone(u);
}
/** The company admin manages attendance under the Attendance module without HR roles. */
export function managesAttendance(u: User | null | undefined) {
  return (
    hasHrAccess(u) ||
    (attendanceForEveryone(u) &&
      u!.pool === 'company_admin' &&
      u!.role === 'company_owner' &&
      u!.permissions.includes('workspace.view'))
  );
}
/** Brokerage and office sales users can create leads; other workspaces retain their existing rule. */
export function canCreateLead(u: User | null | undefined) {
  if (!u?.permissions.includes('leads.manage')) return false;
  const companyType = u.company?.type ?? u.workspace?.company?.type;
  if (officeWorkspace(u) || companyType === 'brokerage') return true;
  const roles = u.roles ?? [u.role];
  return !(u.pool === 'company_user' && roles.includes('agent') && !roles.includes('team_lead'));
}
export function hasCrmWorkspace(u: User | null | undefined) {
  return !!u && (u.pool === 'company_admin' || u.permissions.includes('leads.read'));
}
export function employeeArea(u: User | null | undefined) {
  return !!u && u.pool === 'company_user' && (u.roles ?? [u.role]).includes('employee');
}
export function companyHomePath(u: User | null | undefined) {
  if (officeWorkspace(u) && hasCrmWorkspace(u)) return '/company/office/dashboard';
  if (u?.pool === 'company_user' && !u.permissions.includes('leads.read')) {
    if (hasAccountingAccess(u)) return '/company/finance';
    if (hasPayrollAccess(u)) return '/company/payroll';
    if (hasHrAccess(u)) return '/company/hr/employees';
    if (employeeArea(u)) return '/company/employee';
  }
  return '/company/dashboard';
}
/** HR company access is an explicit module grant; CRM scope stays personal. */
export function hasHrAccess(u: User | null | undefined) {
  if (!u || u.workspace || !hrModuleEnabled(u)) return false;
  if (u.pool === 'company_admin' && u.role === 'company_owner')
    return u.permissions.includes('workspace.view');
  return (
    u.pool === 'company_user' &&
    u.permissions.includes('hr.read') &&
    (u.roles ?? [u.role]).some((r) => r === 'hr_manager' || r === 'hr_officer')
  );
}
/** With the HR module on, employees and teams are managed in the HR section. */
export const hrTeamRedirect: CanActivateFn = () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  return hasHrAccess(auth.user()) ? router.createUrlTree(['/company/hr/team']) : true;
};
/** Reports · Daily activity: company reports, or a brokerage Team Leader for their team. */
export function dailyReportAccess(u: User | null | undefined) {
  if (!u || officeWorkspace(u) || !hasCrmWorkspace(u)) return false;
  if (u.permissions.includes('reports.read')) return true;
  return (
    u.pool === 'company_user' &&
    (u.roles ?? [u.role]).some((r) => r === 'team_lead' || r === 'team_leader')
  );
}
/** The company AI analytics page: the owner, with the AI module on. */
export function aiAnalyticsAccess(u: User | null | undefined) {
  return (
    !!u &&
    aiModuleEnabled(u) &&
    u.pool === 'company_admin' &&
    u.role === 'company_owner' &&
    !u.workspace &&
    u.permissions.includes('reports.read')
  );
}
export function aiModuleEnabled(u: User | null | undefined) {
  return !!u && u.company?.aiEnabled !== false;
}
/** The Inventory section (the company's developers list) is for the company
 * admin and Sales Admins only, not for sales agents and managers. */
export function inventoryAccess(u: User | null | undefined) {
  if (!u || u.workspace) return false;
  if (u.pool === 'company_admin') return true;
  return u.pool === 'company_user' && (u.roles ?? [u.role]).includes('sales_admin');
}
/** Ask Mujez AI is for the company owner and company admins (sales_admin),
 * once the AI module is on. */
export function aiChatAvailable(u: User | null | undefined) {
  if (!u || u.workspace || !aiModuleEnabled(u)) return false;
  const owner = u.pool === 'company_admin' && u.role === 'company_owner';
  const admin = u.pool === 'company_user' && (u.roles ?? [u.role]).includes('sales_admin');
  return owner || admin;
}
export function financeModuleEnabled(u: User | null | undefined) {
  return !!u && u.company?.financeEnabled !== false;
}
export function hasAccountingAccess(u: User | null | undefined, permission = 'finance.read') {
  if (!u || u.workspace || !financeModuleEnabled(u)) return false;
  if (u.pool === 'company_admin' && u.role === 'company_owner')
    return u.permissions.includes('workspace.view');
  return (
    u.pool === 'company_user' &&
    (u.roles ?? [u.role]).some((r) => r === 'accountant' || r === 'finance_manager') &&
    u.permissions.includes(permission)
  );
}
export function hasPayrollAccess(u: User | null | undefined) {
  if (!financeModuleEnabled(u)) return false;
  return (
    hasAccountingAccess(u) ||
    (!!u &&
      !u.workspace &&
      u.pool === 'company_user' &&
      (u.roles ?? [u.role]).includes('payroll_officer') &&
      u.permissions.includes('payroll.read'))
  );
}
export function hasAccountingSelf(u: User | null | undefined) {
  if (!financeModuleEnabled(u)) return false;
  return (
    !!u &&
    !u.workspace &&
    u.pool === 'company_user' &&
    (u.roles ?? [u.role]).some((r) =>
      [
        'agent',
        'team_lead',
        'property_advisor',
        'property_consultant',
        'senior',
        'expert',
        'team_leader',
        'sales_manager',
        'sales_director',
        'head_of_sales',
        'sales_admin',
      ].includes(r),
    ) &&
    u.permissions.includes('commissions.read')
  );
}
export function hasFinanceAccess(u: User | null | undefined) {
  if (!u || u.workspace || !hrModuleEnabled(u)) return false;
  if (u.pool === 'company_admin' && u.role === 'company_owner')
    return u.permissions.includes('workspace.view');
  return (
    u.pool === 'company_user' &&
    (u.roles ?? [u.role]).includes('hr_manager') &&
    u.permissions.includes('leave.approve') &&
    u.permissions.includes('leave.manage')
  );
}
export function hasLeaveSelf(u: User | null | undefined) {
  return (
    !!u &&
    hrModuleEnabled(u) &&
    !u.workspace &&
    u.pool === 'company_user' &&
    (u.roles ?? [u.role]).includes('employee') &&
    u.permissions.includes('leave.self')
  );
}
export function managesLeave(u: User | null | undefined) {
  return (
    hasHrAccess(u) &&
    ((u?.role === 'company_owner' && u?.pool === 'company_admin') ||
      !!u?.permissions.includes('leave.manage'))
  );
}
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly details: Record<string, any>,
  ) {
    super(
      Array.isArray(details['message'])
        ? details['message'].join(', ')
        : details['message'] || 'Request failed (' + status + ')',
    );
  }
}
const SESSION_KEY = 'mujez.session';
function readCachedSession(): User | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}
function writeCachedSession(user: User | null) {
  try {
    if (user) localStorage.setItem(SESSION_KEY, JSON.stringify(user));
    else localStorage.removeItem(SESSION_KEY);
  } catch {
    /* storage blocked: reloads just wait for the server, as before */
  }
}
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly config = inject(RUNTIME_CONFIG);
  private readonly router = inject(Router);
  /**
   * The last session is kept in this browser so a page reload draws the shell and sidebar
   * at once; restore() then checks it with the server in the background.
   */
  readonly user = signal<User | null>(readCachedSession());
  /** Number of in-flight GET requests (excluding session checks). */
  readonly pending = signal(0);
  /** Requests started while a navigation is being watched (page's initial data). */
  readonly watched = signal(0);
  watching = false;
  async request(path: string, body?: unknown) {
    const track = body === undefined && !path.includes('/auth/session');
    const watch = track && this.watching;
    if (track) this.pending.update((n) => n + 1);
    if (watch) this.watched.update((n) => n + 1);
    try {
      return await this.rawRequest(path, body);
    } finally {
      if (track) this.pending.update((n) => Math.max(0, n - 1));
      if (watch) this.watched.update((n) => Math.max(0, n - 1));
    }
  }
  /** A file (e.g. a voice note's audio) fetched with the signed-in session. */
  async requestBlob(path: string) {
    const response = await fetch(this.config.apiUrl + path, { credentials: 'include' });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new ApiError(response.status, body);
    }
    return response.blob();
  }
  async requestDelete(path: string) {
    const response = await fetch(this.config.apiUrl + path, {
      method: 'DELETE',
      credentials: 'include',
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new ApiError(response.status, body);
    }
    return response.json();
  }
  private async rawRequest(path: string, body?: unknown) {
    const multipart = typeof FormData !== 'undefined' && body instanceof FormData;
    const response = await fetch(this.config.apiUrl + path, {
      method: body === undefined ? 'GET' : 'POST',
      credentials: 'include',
      headers: body === undefined || multipart ? {} : { 'Content-Type': 'application/json' },
      ...(body === undefined
        ? {}
        : { body: multipart ? (body as FormData) : JSON.stringify(body) }),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new ApiError(response.status, body);
    }
    return response.json();
  }
  async restore(allowCached = false) {
    if (allowCached && this.user()) {
      void this.refreshInBackground();
      return true;
    }
    try {
      const user = await this.request('/api/v1/auth/session');
      if (!['platform', 'company_admin', 'company_user'].includes(user.pool))
        throw new Error('403');
      this.setUser(user);
      return true;
    } catch {
      this.setUser(null);
      return false;
    }
  }
  /** Re-checks a cached session. Signed out → back to login; a network blip keeps the page. */
  private async refreshInBackground() {
    try {
      const user = await this.request('/api/v1/auth/session');
      if (!['platform', 'company_admin', 'company_user'].includes(user.pool))
        throw new ApiError(403, {});
      this.setUser(user);
    } catch (e) {
      if (!(e instanceof ApiError) || (e.status !== 401 && e.status !== 403)) return;
      this.setUser(null);
      void this.router.navigateByUrl('/');
    }
  }
  private setUser(user: User | null) {
    this.user.set(user);
    writeCachedSession(user);
  }
  async login(email: string, password: string, remember: boolean) {
    await this.request('/api/v1/auth/login', { email, password, remember });
    if (!(await this.restore())) throw new Error('401');
  }
  homePath() {
    return this.user()?.mustChangePassword
      ? '/change-password'
      : this.user()?.pool === 'platform'
        ? '/admin/' + adminHome(this.user()?.permissions)
        : companyHomePath(this.user());
  }
  async logout() {
    await this.request('/api/v1/auth/logout', {});
    this.setUser(null);
  }
}
/** First admin page this platform user may open (internal sales has no overview). */
export const ADMIN_HOMES: [string, string][] = [
  ['dashboard', 'co.view'],
  ['sales-leads', 'sales.leads'],
  ['sales-calendar', 'sales.calendar'],
  ['sales-tasks', 'sales.tasks'],
  ['billing', 'billing'],
  ['support-tickets', 'support'],
  ['platform-users', 'admins'],
  ['audit-logs', 'audit'],
  ['settings', 'settings'],
];
export function adminHome(permissions: string[] = []) {
  return ADMIN_HOMES.find(([, p]) => permissions.includes(p))?.[0] ?? 'notifications';
}
export const adminGuard: CanActivateFn = async (route) => {
  const auth = inject(AuthService),
    router = inject(Router);
  if (!(await auth.restore(true))) return router.createUrlTree(['/']);
  if (auth.user()?.mustChangePassword) return router.createUrlTree(['/change-password']);
  if (auth.user()?.pool !== 'platform') return router.createUrlTree(['/company/dashboard']);
  const permission = route.data['permission'];
  if (!permission || auth.user()?.permissions.includes(permission)) return true;
  const home = adminHome(auth.user()?.permissions);
  // Already denied the home page: fall back to notifications (open to every admin) rather than loop.
  return router.createUrlTree([
    '/admin',
    home === route.routeConfig?.path ? 'notifications' : home,
  ]);
};

export const companyGuard: CanActivateFn = async (route) => {
  const auth = inject(AuthService),
    router = inject(Router);
  if (!(await auth.restore(true))) return router.createUrlTree(['/']);
  if (auth.user()?.mustChangePassword) return router.createUrlTree(['/change-password']);
  const u = auth.user();
  if (officeWorkspace(u) && hasCrmWorkspace(u) && !route.data['officeView']) {
    const segment = route.routeConfig?.path ?? '';
    const targets: Record<string, string> = {
      dashboard: 'dashboard',
      leads: 'clients',
      pipeline: 'pipeline',
      'my-team': 'my-team',
      projects: 'properties',
      units: 'properties',
      reservations: 'bookings',
      contracts: 'deals',
      commissions: 'dashboard',
      documents: 'deals',
      reports: 'dashboard',
      'ai-analytics': 'clients',
      'lead-routing': 'clients',
    };
    if (targets[segment]) return router.parseUrl('/company/office/' + targets[segment]);
    if (segment === 'finance' || segment.startsWith('finance/'))
      return router.parseUrl('/company/office/dashboard');
  }
  if (route.data['aiView'] && !aiModuleEnabled(u)) return router.parseUrl(companyHomePath(u));
  if (route.data['aiChat'] && !aiChatAvailable(u)) return router.parseUrl(companyHomePath(u));
  if (u?.pool === 'platform' && !u?.workspace) return router.createUrlTree(['/admin/dashboard']);
  const isOwner =
    u?.pool === 'company_admin' &&
    u?.role === 'company_owner' &&
    u?.permissions.includes('workspace.view');
  const isWorkspace = u?.pool === 'company_admin' && !!u?.workspace;
  const isEmployee = u?.pool === 'company_user';
  if (
    route.data['accountingView'] &&
    !(route.data['accountingView'] === 'self'
      ? hasAccountingSelf(u)
      : route.data['accountingView'] === 'payroll'
        ? hasPayrollAccess(u)
        : hasAccountingAccess(u))
  )
    return router.parseUrl(companyHomePath(u));
  if (route.data['employeeView'] && !employeeArea(u)) return router.parseUrl(companyHomePath(u));
  if (route.data['officeView'] && (!officeWorkspace(u) || !hasCrmWorkspace(u)))
    return router.parseUrl(companyHomePath(u));
  if (route.data['crmView'] && !hasCrmWorkspace(u)) return router.parseUrl(companyHomePath(u));
  if (route.data['attendanceView'] && !attendanceEnabled(u))
    return router.parseUrl(companyHomePath(u));
  const attendanceAdmin =
    ['company', 'schedules'].includes(route.data['attendanceView']) && managesAttendance(u);
  if (
    ((route.data['hrAccess'] && !attendanceAdmin) ||
      route.data['leaveView'] ||
      route.data['resourcesView']) &&
    !hrModuleEnabled(u)
  )
    return router.parseUrl(companyHomePath(u));
  if (route.data['financeAccess'] && !hasFinanceAccess(u))
    return router.parseUrl(companyHomePath(u));
  if (String(route.data['resourcesView'] ?? '').startsWith('my-') && !hasLeaveSelf(u) && !isOwner)
    return router.parseUrl(companyHomePath(u));
  if (
    route.data['attendanceView'] === 'my' &&
    !hasLeaveSelf(u) &&
    !isOwner &&
    !attendanceForEveryone(u)
  )
    return router.parseUrl(companyHomePath(u));
  if (route.data['attendanceView'] === 'team') {
    try {
      const c = await auth.request('/api/v1/attendance/context');
      if (!c.isManager) return router.parseUrl(companyHomePath(u));
    } catch {
      return router.parseUrl(companyHomePath(u));
    }
  }
  if (route.data['leaveView'] === 'manage' && !managesLeave(u))
    return router.parseUrl(companyHomePath(u));
  if (route.data['leaveView'] === 'my' && !hasLeaveSelf(u) && !isOwner)
    return router.parseUrl(companyHomePath(u));
  if (route.data['leaveView'] === 'approvals') {
    try {
      const c = await auth.request('/api/v1/leave/context');
      if (!c.isManager && !c.canFinalize) return router.parseUrl(companyHomePath(u));
    } catch {
      return router.parseUrl(companyHomePath(u));
    }
  }
  if (route.data['hrAccess'] && !hasHrAccess(u) && !attendanceAdmin)
    return router.parseUrl(companyHomePath(u));
  if (route.data['ownerOnly'] && (!isOwner || isWorkspace))
    return router.parseUrl(companyHomePath(u));
  return isOwner || isWorkspace || isEmployee
    ? !route.data['permission'] ||
      u?.permissions.includes(route.data['permission']) ||
      // Deals and commissions: Finance reads them (read only) to book and pay.
      (route.data['financeReadable'] && hasAccountingAccess(u))
      ? true
      : router.parseUrl(companyHomePath(u))
    : router.createUrlTree(['/']);
};

export const passwordChangeGuard: CanActivateFn = async () => {
  const auth = inject(AuthService),
    router = inject(Router);
  if (!(await auth.restore())) return router.createUrlTree(['/']);
  return auth.user()?.pool === 'company_admin' &&
    auth.user()?.role === 'company_owner' &&
    auth.user()?.mustChangePassword
    ? true
    : router.parseUrl(auth.homePath());
};
