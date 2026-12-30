import { useState, useMemo, useEffect, lazy, Suspense } from 'react';
import { Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { adminLogout } from './api';
import { ArrowLeft, LogOut, Sparkles } from 'lucide-react';
import {
  checkHasClientsPermission,
  checkHasCompanyLeadsPermission,
  isPathAllowedInAutomationMode,
} from './components/ai/automationNavigation';
import { clearChatSession } from './components/ai/chatSessionStore';

const Clients = lazy(() => import('./pages/Clients'));
const ClientProjects = lazy(() => import('./pages/ClientProjects'));
const CompanyLeads = lazy(() => import('./pages/CompanyLeads'));
const AdminLogin = lazy(() => import('./pages/AdminLogin'));
const AutomationCenter = lazy(() => import('./components/ai/AutomationCenter'));
const GlobalWakeAssistant = lazy(() => import('./components/ai/GlobalWakeAssistant'));
const AdminPortal = lazy(() => import('./components/layout/AdminPortal'));

const PageLoader = () => (
  <div className="flex items-center justify-center min-h-[50vh]">
    <div className="w-8 h-8 border-3 border-blue-500 border-t-transparent rounded-full animate-spin" />
  </div>
);

function App() {
  const [isLoggedIn, setIsLoggedIn] = useState(() => {
    return localStorage.getItem('isLoggedIn') === 'true' && Boolean(localStorage.getItem('adminToken'));
  });
  const [adminEmail, setAdminEmail] = useState(() => {
    return localStorage.getItem('currentAdminEmail') || 'Admin';
  });
  const [theme, setTheme] = useState(() => {
    const savedTheme = localStorage.getItem('theme') || 'light';
    document.documentElement.classList.toggle('dark', savedTheme === 'dark');
    return savedTheme;
  });

  const toggleTheme = () => {
    setTheme((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      localStorage.setItem('theme', next);
      document.documentElement.classList.toggle('dark', next === 'dark');
      return next;
    });
  };

  const navigate = useNavigate();
  const location = useLocation();

  // Check feature permission helper from stored role & DB permissions
  const hasAccess = (permissionKey) => {
    const role = localStorage.getItem('adminRole') || 'subadmin';
    if (permissionKey === 'clients') {
      try {
        const perms = JSON.parse(localStorage.getItem('adminPermissions') || '[]');
        return checkHasClientsPermission(role, perms);
      } catch {
        return role === 'superadmin';
      }
    }
    if (permissionKey === 'companyLeads') {
      try {
        const perms = JSON.parse(localStorage.getItem('adminPermissions') || '[]');
        return checkHasCompanyLeadsPermission(role, perms);
      } catch {
        return role === 'superadmin';
      }
    }
    if (role === 'superadmin') return true;
    try {
      const perms = JSON.parse(localStorage.getItem('adminPermissions') || '[]');
      if (perms.includes('all')) return true;
      return perms.includes(permissionKey);
    } catch {
      return false;
    }
  };

  const canAccessClients = useMemo(() => {
    return isLoggedIn && hasAccess('clients');
  }, [isLoggedIn, location.pathname]);

  const canAccessCompanyLeads = useMemo(() => {
    return isLoggedIn && hasAccess('companyLeads');
  }, [isLoggedIn, location.pathname]);

  // Guard direct URL access, browser refresh, and browser back/forward navigation safely
  useEffect(() => {
    if (!isLoggedIn) return;
    if (!localStorage.getItem('adminToken')) {
      localStorage.removeItem('isLoggedIn');
      setIsLoggedIn(false);
      return;
    }
    if (
      location.pathname !== '/portal' &&
      !isPathAllowedInAutomationMode(location.pathname, { canAccessClients, canAccessCompanyLeads })
    ) {
      navigate('/automation', { replace: true });
    }
  }, [isLoggedIn, location.pathname, canAccessClients, canAccessCompanyLeads, navigate]);

  const handleLogin = (email) => {
    setIsLoggedIn(true);
    localStorage.setItem('isLoggedIn', 'true');
    if (email) {
      localStorage.setItem('currentAdminEmail', email);
      setAdminEmail(email);
    }
    navigate('/automation', { replace: true });
  };

  const handleLogout = async () => {
    try {
      await adminLogout();
    } catch (err) {
      console.error('Logout API error:', err);
    }
    setIsLoggedIn(false);
    clearChatSession();
    localStorage.removeItem('isLoggedIn');
    localStorage.removeItem('currentAdminEmail');
    localStorage.removeItem('adminToken');
    localStorage.removeItem('adminUser');
    localStorage.removeItem('adminRole');
    localStorage.removeItem('adminPermissions');
    navigate('/', { replace: true });
  };

  const renderRestrictedShell = (children, label = 'Client Management') => (
    <div className="min-h-screen w-full bg-gray-50 dark:bg-[#030303] text-gray-900 dark:text-gray-100 flex flex-col">
      <div className="sticky top-0 z-40 border-b border-gray-200 dark:border-white/10 bg-white/90 dark:bg-gray-900/90 backdrop-blur-md px-4 sm:px-8 py-3 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigate('/automation')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs sm:text-sm font-semibold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 border border-indigo-200 dark:border-indigo-500/30 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Automation Center</span>
          </button>
          <span className="hidden sm:inline-flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
            <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
            {label}
          </span>
        </div>

        <button
          type="button"
          onClick={handleLogout}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs sm:text-sm font-medium text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 dark:hover:bg-rose-500/20 border border-rose-200 dark:border-rose-500/20 transition-colors"
        >
          <LogOut className="w-4 h-4" />
          <span>Logout</span>
        </button>
      </div>
      <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-10">
        <div className="max-w-[1600px] mx-auto">{children}</div>
      </main>
    </div>
  );

  return (
    <Suspense fallback={<PageLoader />}>
      {!isLoggedIn ? (
        <div className="min-h-screen w-full">
          <AdminLogin onLogin={handleLogin} />
        </div>
      ) : (
        <>
        <Routes>
          <Route
            path="/automation"
            element={
              <AutomationCenter
                onLogout={handleLogout}
                adminEmail={adminEmail}
                canAccessClients={canAccessClients}
                canAccessCompanyLeads={canAccessCompanyLeads}
                theme={theme}
                toggleTheme={toggleTheme}
              />
            }
          />

          <Route
            path="/portal"
            element={
              <AdminPortal
                onLogout={handleLogout}
                adminEmail={adminEmail}
                theme={theme}
                toggleTheme={toggleTheme}
                hasAccess={hasAccess}
              />
            }
          />

          <Route
            path="/clients"
            element={
              canAccessClients ? (
                renderRestrictedShell(
                  <Clients
                    onClientClick={(client) => navigate(`/clients/${client._id || client.id}`)}
                    theme={theme}
                  />,
                  'Client Management'
                )
              ) : (
                <Navigate to="/automation" replace />
              )
            }
          />

          <Route
            path="/clients/:id"
            element={
              canAccessClients ? (
                renderRestrictedShell(
                  <ClientProjects onBack={() => navigate('/clients')} />,
                  'Client Management'
                )
              ) : (
                <Navigate to="/automation" replace />
              )
            }
          />

          <Route
            path="/company-leads"
            element={
              canAccessCompanyLeads ? (
                renderRestrictedShell(<CompanyLeads />, 'Company Leads')
              ) : (
                <Navigate to="/automation" replace />
              )
            }
          />

          {/* Block and redirect all legacy dashboard/sidebar routes back to Automation Center */}
          <Route path="*" element={<Navigate to="/automation" replace />} />
        </Routes>
        <GlobalWakeAssistant
          adminEmail={adminEmail}
          canAccessClients={canAccessClients}
          canAccessCompanyLeads={canAccessCompanyLeads}
        />
        </>
      )}
    </Suspense>
  );
}

export default App;
