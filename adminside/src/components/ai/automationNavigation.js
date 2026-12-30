export const AUTOMATION_ROUTE_ALLOWLIST = Object.freeze({
  CLIENTS: '/clients',
  COMPANY_LEADS: '/company-leads',
});

export const PORTAL_ROUTE_ALLOWLIST = Object.freeze({
  AUTOMATION: '/automation',
  DASHBOARD: '/portal?tab=dashboard',
  TODAY_WORK: '/portal?tab=todayWork',
  STAFF_DETAIL: '/portal?tab=staffDetail',
  SALARY_SHEET: '/portal?tab=salarySheet',
  WALLET: '/portal?tab=wallet',
  COSTS: '/portal?tab=costs',
  SALES_TRACKING: '/portal?tab=salesTracking',
  HIRING: '/portal?tab=hiring',
});

function hasPermission(role, permissions, permissionKey) {
  if (role === 'superadmin') return true;
  if (!Array.isArray(permissions)) return false;
  return permissions.includes('all') || permissions.includes(permissionKey);
}

export function checkHasClientsPermission(role, permissions) {
  return hasPermission(role, permissions, 'clients');
}

export function checkHasCompanyLeadsPermission(role, permissions) {
  return hasPermission(role, permissions, 'companyLeads');
}

export function isPathAllowedInAutomationMode(pathname, access = false) {
  const path = String(pathname || '').trim();
  if (path === '/automation') return true;

  const canAccessClients =
    typeof access === 'boolean' ? access : Boolean(access?.canAccessClients);
  const canAccessCompanyLeads =
    typeof access === 'object' && access !== null ? Boolean(access?.canAccessCompanyLeads) : false;

  if (canAccessClients && (path === '/clients' || /^\/clients\/[^/]+$/.test(path))) {
    return true;
  }

  if (canAccessCompanyLeads && path === '/company-leads') {
    return true;
  }

  return false;
}

/**
 * Strictly verify authentication, permission, and allowlist before resolving a frontend route
 * from an AI NAVIGATE action. Never trusts arbitrary strings or URLs.
 */
export function resolveNavigationTargetRoute(
  action,
  { isAuthenticated, canAccessClients, canAccessCompanyLeads } = {}
) {
  if (!isAuthenticated) {
    return { allowed: false, reason: 'Authentication required.' };
  }
  if (!action || action.type !== 'NAVIGATE') {
    return { allowed: false, reason: 'Unsupported action type.' };
  }
  const target = String(action.target || '').trim().toUpperCase();
  const mappedRoute = AUTOMATION_ROUTE_ALLOWLIST[target] || PORTAL_ROUTE_ALLOWLIST[target];
  if (!mappedRoute) {
    return { allowed: false, reason: 'Navigation target is not in the approved allowlist.' };
  }
  if (target === 'CLIENTS' && !canAccessClients) {
    return { allowed: false, reason: 'Access denied: Missing clients permission.' };
  }
  if (target === 'COMPANY_LEADS' && !canAccessCompanyLeads) {
    return { allowed: false, reason: 'Access denied: Missing companyLeads permission.' };
  }
  return {
    allowed: true,
    route: mappedRoute,
  };
}
