import { useState, useMemo, useEffect, lazy, Suspense } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import Sidebar from './Sidebar';
import Header from './Header';

const Overview = lazy(() => import('../../pages/Overview'));
const TodayAssignedWork = lazy(() => import('../../pages/TodayAssignedWork'));
const StaffDetails = lazy(() => import('../../pages/StaffDetails'));
const AddStaff = lazy(() => import('../../pages/AddStaff'));
const RemovedEmployees = lazy(() => import('../../pages/RemovedEmployees'));
const HearingManagement = lazy(() => import('../../pages/HearingManagement'));
const Clients = lazy(() => import('../../pages/Clients'));
const ClientProjects = lazy(() => import('../../pages/ClientProjects'));
const CompanyLeads = lazy(() => import('../../pages/CompanyLeads'));
const Wallet = lazy(() => import('../../pages/Wallet'));
const Costs = lazy(() => import('../../pages/Costs'));
const SalesTracking = lazy(() => import('../../pages/SalesTracking'));
const SalesPhotos = lazy(() => import('../../pages/SalesPhotos'));
const VisitingCards = lazy(() => import('../../pages/VisitingCards'));
const SalarySheet = lazy(() => import('../../pages/SalarySheet'));
const AdminUsers = lazy(() => import('../../pages/AdminUsers'));

const TAB_ORDER = [
  'dashboard',
  'todayWork',
  'staffDetail',
  'addStaff',
  'removedEmployees',
  'hiring',
  'clients',
  'companyLeads',
  'wallet',
  'costs',
  'salesTracking',
  'salesPhotos',
  'visitingCards',
  'salarySheet',
  'adminUsers',
];

const AdminPortal = ({ onLogout, adminEmail, theme, toggleTheme, hasAccess }) => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialTab = useMemo(() => {
    const requestedTab = searchParams.get('tab');
    if (requestedTab && TAB_ORDER.includes(requestedTab) && hasAccess(requestedTab)) {
      return requestedTab;
    }
    for (const tab of TAB_ORDER) {
      if (hasAccess(tab)) return tab;
    }
    return 'dashboard';
  }, [hasAccess, searchParams]);

  const [activeTab, setActiveTab] = useState(initialTab);
  const [selectedClientId, setSelectedClientId] = useState(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    const requestedTab = searchParams.get('tab');
    if (requestedTab && TAB_ORDER.includes(requestedTab) && hasAccess(requestedTab)) {
      setSelectedClientId(null);
      setActiveTab(requestedTab);
    }
  }, [hasAccess, searchParams]);

  const handleSelectTab = (tabId) => {
    setSelectedClientId(null);
    setActiveTab(tabId);
    setSearchParams({ tab: tabId }, { replace: true });
    setMobileMenuOpen(false);
  };

  const renderContent = () => {
    if (!hasAccess(activeTab)) {
      return (
        <div className="p-8 text-center text-sm text-gray-500 dark:text-gray-400">
          You do not have permission to view this section.
        </div>
      );
    }

    switch (activeTab) {
      case 'dashboard':
        return (
          <Overview
            onViewClient={(client) => {
              const id = client?._id || client?.id;
              if (id) {
                setSelectedClientId(id);
                setActiveTab('clients');
              } else {
                handleSelectTab('clients');
              }
            }}
            onViewStaff={() => handleSelectTab('staffDetail')}
          />
        );
      case 'todayWork':
        return <TodayAssignedWork />;
      case 'staffDetail':
        return (
          <StaffDetails
            onAddStaff={() => handleSelectTab('addStaff')}
            onViewTasks={() => handleSelectTab('todayWork')}
          />
        );
      case 'addStaff':
        return <AddStaff onBack={() => handleSelectTab('staffDetail')} />;
      case 'removedEmployees':
        return <RemovedEmployees />;
      case 'hiring':
        return <HearingManagement />;
      case 'clients':
        return selectedClientId ? (
          <ClientProjects
            clientId={selectedClientId}
            onBack={() => setSelectedClientId(null)}
          />
        ) : (
          <Clients
            onClientClick={(client) => setSelectedClientId(client?._id || client?.id)}
            theme={theme}
          />
        );
      case 'companyLeads':
        return <CompanyLeads />;
      case 'wallet':
        return <Wallet />;
      case 'costs':
        return <Costs />;
      case 'salesTracking':
        return <SalesTracking />;
      case 'salesPhotos':
        return <SalesPhotos />;
      case 'visitingCards':
        return <VisitingCards />;
      case 'salarySheet':
        return <SalarySheet />;
      case 'adminUsers':
        return <AdminUsers />;
      default:
        return (
          <Overview
            onViewClient={(client) => {
              const id = client?._id || client?.id;
              if (id) {
                setSelectedClientId(id);
                setActiveTab('clients');
              } else {
                handleSelectTab('clients');
              }
            }}
            onViewStaff={() => handleSelectTab('staffDetail')}
          />
        );
    }
  };

  return (
    <div className="min-h-screen w-full flex bg-gray-50 dark:bg-[#030303] text-gray-900 dark:text-gray-100">
      {/* Desktop Sidebar */}
      <div className="hidden lg:block sticky top-0 h-screen shrink-0">
        <Sidebar activeTab={activeTab} setActiveTab={handleSelectTab} />
      </div>

      {/* Mobile Sidebar Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/50"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative z-10 h-full bg-white dark:bg-gray-950">
            <Sidebar activeTab={activeTab} setActiveTab={handleSelectTab} />
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <Header
          onMenuClick={() => setMobileMenuOpen((p) => !p)}
          theme={theme}
          toggleTheme={toggleTheme}
          onLogout={onLogout}
          adminEmail={adminEmail}
        />

        <div className="px-4 sm:px-6 lg:px-10 pt-3 flex items-center justify-end">
          <button
            type="button"
            onClick={() => navigate('/automation')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 border border-indigo-200 dark:border-indigo-500/30 transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Back to AI Automation Center</span>
          </button>
        </div>

        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-10">
          <div className="max-w-[1600px] mx-auto">
            <Suspense
              fallback={
                <div className="flex items-center justify-center min-h-[40vh]">
                  <div className="w-8 h-8 border-3 border-blue-500 border-t-transparent rounded-full animate-spin" />
                </div>
              }
            >
              {renderContent()}
            </Suspense>
          </div>
        </main>
      </div>
    </div>
  );
};

export default AdminPortal;
