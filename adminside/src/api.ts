// Easily change this URL if your backend changes
const isLocal = typeof window !== 'undefined' && (
  window.location.hostname === 'localhost' || 
  window.location.hostname === '127.0.0.1' ||
  window.location.hostname === '::1' ||
  window.location.hostname === '[::1]' ||
  window.location.hostname.startsWith('192.168.') ||
  window.location.hostname.startsWith('10.') ||
  window.location.hostname.endsWith('.local')
);
export const BASE_URL: string = isLocal ? 'http://localhost:45000/api' : 'https://backend.rizeworld.in/api';

// In-Memory Client Cache & Single-Flight In-Flight Request Tracking
const cacheStore = new Map<string, { timestamp: number; data: any }>();
const inFlightRequests = new Map<string, Promise<any>>();
const CACHE_TTL_MS = 15000; // 15 seconds client-side cache for fast tab navigation
let salaryVerifyTokenMemory: string | null = null;

export const setSalaryVerifyToken = (token: string | null) => {
  salaryVerifyTokenMemory = token ? String(token) : null;
};

export const clearSalaryVerifyToken = () => {
  salaryVerifyTokenMemory = null;
  clearApiCache('staff/salary-sheet');
};

export const clearApiCache = (prefix?: string) => {
  if (!prefix) {
    cacheStore.clear();
    inFlightRequests.clear();
    return;
  }
  const cleanPrefix = prefix.replace(/^\/+/, '').toLowerCase();
  for (const key of cacheStore.keys()) {
    if (key.toLowerCase().includes(cleanPrefix)) {
      cacheStore.delete(key);
    }
  }
  for (const key of inFlightRequests.keys()) {
    if (key.toLowerCase().includes(cleanPrefix)) {
      inFlightRequests.delete(key);
    }
  }
};

// Helper function to make API calls with deduplication and optional caching
async function apiRequest<T = any>(
  endpoint: string, 
  options: RequestInit = {}, 
  useCache: boolean = false
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const cacheKey = `${method}:${endpoint}`;

  // Check client-side memory cache if enabled
  if (useCache && method === 'GET') {
    const cached = cacheStore.get(cacheKey);
    if (cached && (Date.now() - cached.timestamp < CACHE_TTL_MS)) {
      return Promise.resolve(cached.data as T);
    }
  }

  // Request deduplication for GET requests in flight ONLY when caching is allowed
  if (useCache && method === 'GET' && inFlightRequests.has(cacheKey)) {
    return inFlightRequests.get(cacheKey) as Promise<T>;
  }

  const promise = (async () => {
    try {
      const token = localStorage.getItem('adminToken');
      const headers = new Headers(options.headers);
      if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
        headers.set('Content-Type', 'application/json');
      }
      if (token && !headers.has('Authorization')) {
        headers.set('Authorization', `Bearer ${token}`);
      }

      // Handle both absolute and relative endpoints
      const url = endpoint.startsWith('http') 
        ? endpoint 
        : `${BASE_URL}${endpoint.startsWith('/') ? '' : '/'}${endpoint}`;

      const response = await fetch(url, {
        ...options,
        credentials: options.credentials || 'include',
        headers,
      });

      if (response.status === 401 && !endpoint.includes('login') && !endpoint.includes('verifyOtp')) {
        localStorage.removeItem('isLoggedIn');
        localStorage.removeItem('adminToken');
        localStorage.removeItem('adminUser');
        localStorage.removeItem('adminRole');
        localStorage.removeItem('adminPermissions');
        if (typeof window !== 'undefined' && window.location.pathname !== '/') {
          window.location.href = '/';
        }
      }

      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      const rawText = await response.text();
      const isJsonResponse = /\bapplication\/(?:[\w.+-]+\+)?json\b/.test(contentType);

      if (!isJsonResponse) {
        const mimeLabel = contentType ? contentType.split(';')[0].trim() : 'unknown content type';
        if (response.status === 404) {
          throw new Error('API endpoint not found (HTTP 404). Please ensure the latest backend server is running.');
        }
        if (response.status >= 500) {
          throw new Error(`Backend server error (HTTP ${response.status}). Received unexpected ${mimeLabel} response.`);
        }
        throw new Error(`Unexpected response format from server (HTTP ${response.status}, ${mimeLabel}).`);
      }

      let result: any;
      if (!rawText.trim()) {
        if (!response.ok) {
          throw new Error(`Server returned an empty error response (HTTP ${response.status}).`);
        }
        result = { success: true };
      } else {
        try {
          result = JSON.parse(rawText);
        } catch {
          throw new Error(`Server returned malformed JSON (HTTP ${response.status}).`);
        }
      }

      if (useCache && method === 'GET' && result && result.success !== false) {
        cacheStore.set(cacheKey, { timestamp: Date.now(), data: result });
      }

      // Automatically invalidate client cache on any mutation (POST/PUT/PATCH/DELETE)
      if (method !== 'GET' && result && result.success !== false) {
        const cleanEndpoint = endpoint.replace(/^\/+/, '');
        const resourcePrefix = cleanEndpoint.split('/')[0] || '';
        if (resourcePrefix) {
          clearApiCache(resourcePrefix);
        } else {
          clearApiCache();
        }
      }

      return result as T;
    } catch (error) {
      console.error(`API Error (${endpoint}):`, error);
      throw error;
    } finally {
      if (method === 'GET') {
        inFlightRequests.delete(cacheKey);
      }
    }
  })();

  if (method === 'GET') {
    inFlightRequests.set(cacheKey, promise);
  }

  return promise;
}

// Dashboard Endpoints
export const getDashboardStats = () => apiRequest('/dashboard/stats', {}, true);
export const getRevenueAnalytics = (period?: string) => apiRequest(`/dashboard/revenue-analytics?period=${period || 'month'}`, {}, true);
export const getDashboardSalarySummary = () => apiRequest('/dashboard/salary-summary', {}, true);

// Staff Endpoints
export const getAllStaff = (useCache: boolean = true) => apiRequest('/staff', {}, useCache);
export const verifySalarySheetPassword = async (password: string) => {
  const result = await apiRequest<{
    success: boolean;
    message?: string;
    verificationToken?: string;
  }>('/staff/salary-sheet/verify', {
    method: 'POST',
    body: JSON.stringify({ password }),
  });
  if (result && result.success && result.verificationToken) {
    setSalaryVerifyToken(result.verificationToken);
  }
  return result;
};

export const getSalarySheet = (useCache: boolean = false) =>
  apiRequest(
    '/staff/salary-sheet',
    salaryVerifyTokenMemory
      ? { headers: { 'x-salary-token': salaryVerifyTokenMemory } }
      : {},
    useCache
  );

export const clearStaffSalary = (staffId: string, salaryData: any) => {
  clearApiCache('staff');
  clearApiCache('transactions');
  clearApiCache('dashboard');
  return apiRequest(`/staff/${staffId}/clear-salary`, {
    method: 'PATCH',
    body: JSON.stringify(salaryData),
  });
};

export const revertStaffSalary = (staffId: string, month: string) => {
  clearApiCache('staff');
  clearApiCache('transactions');
  clearApiCache('dashboard');
  return apiRequest(`/staff/${staffId}/revert-salary`, {
    method: 'PATCH',
    body: JSON.stringify({ month }),
  });
};
export const getStaffById = (id: string, useCache: boolean = false) => apiRequest(`/staff/${id}`, {}, useCache);
export const markStaffLeave = (staffIds: string[], startDate: string, endDate: string, type: string) => {
  clearApiCache('staff');
  return apiRequest('/staff/mark-leave', {
    method: 'POST',
    body: JSON.stringify({ staffIds, startDate, endDate, type }),
  });
};
export const clockOutAllStaff = (clockOutTime?: string, staffIds?: string[]) => {
  clearApiCache('staff');
  return apiRequest('/staff/clock-out-all', {
    method: 'PATCH',
    body: JSON.stringify({ clockOutTime, staffIds }),
  });
};
export const updateStaff = (id: string, staffData: any) => {
  clearApiCache('staff');
  return apiRequest(`/staff/${id}`, {
    method: 'PUT',
    body: JSON.stringify(staffData),
  });
};
export const updateStaffAccess = (id: string, accessData: { permissions?: string[]; password?: string }) => {
  clearApiCache('staff');
  return apiRequest(`/staff/${id}/access`, {
    method: 'PATCH',
    body: JSON.stringify(accessData),
  });
};
export const addStaffAdvance = (id: string, advanceData: any) => {
  clearApiCache('staff');
  clearApiCache('transactions');
  return apiRequest(`/staff/${id}/advance`, {
    method: 'POST',
    body: JSON.stringify(advanceData),
  });
};
export const deleteStaffAdvance = (id: string, advanceId: string) => {
  clearApiCache('staff');
  clearApiCache('transactions');
  return apiRequest(`/staff/${id}/advance/${advanceId}`, {
    method: 'DELETE',
  });
};
export const updateStaffAdvance = (id: string, advanceId: string, data: any) => {
  clearApiCache('staff');
  return apiRequest(`/staff/${id}/advance/${advanceId}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
};
export const getRemovedStaff = (useCache: boolean = true) => apiRequest('/staff/removed', {}, useCache);
export const rejoinStaff = (id: string, rejoinData: any) => {
  clearApiCache('staff');
  return apiRequest(`/staff/rejoin/${id}`, {
    method: 'POST',
    body: JSON.stringify(rejoinData),
  });
};

// Clients Endpoints
export const getAllClients = (params?: { limit?: number; search?: string; select?: string }, useCache: boolean = true) => {
  let queryStr = '';
  if (params) {
    const searchParams = new URLSearchParams();
    if (params.limit) searchParams.append('limit', String(params.limit));
    if (params.search) searchParams.append('search', params.search);
    if (params.select) searchParams.append('select', params.select);
    queryStr = `?${searchParams.toString()}`;
  }
  return apiRequest(`/clients${queryStr}`, {}, useCache);
};

export const addClient = (clientData: any) => {
  clearApiCache('clients');
  return apiRequest('/clients', {
    method: 'POST',
    body: JSON.stringify(clientData),
  });
};

export const updateClient = (clientId: string | number, clientData: any) => {
  clearApiCache('clients');
  return apiRequest(`/clients/${clientId}`, {
    method: 'PUT',
    body: JSON.stringify(clientData),
  });
};

export const deleteClient = (clientId: string | number) => {
  clearApiCache('clients');
  return apiRequest(`/clients/${clientId}`, {
    method: 'DELETE',
  });
};

// Old Clients Endpoints
export const getAllOldClients = (useCache: boolean = true) => apiRequest('/old-clients', {}, useCache);
export const updateOldClient = (oldClientId: string | number, clientData: any) => {
  clearApiCache('old-clients');
  return apiRequest(`/old-clients/${oldClientId}`, {
    method: 'PUT',
    body: JSON.stringify(clientData),
  });
};

// Projects Endpoints
export const addProject = (projectData: any) => {
  clearApiCache('clients');
  return apiRequest('/projects', {
    method: 'POST',
    body: JSON.stringify(projectData),
  });
};

export const updateProject = (projectId: string | number, projectData: any) => {
  clearApiCache('clients');
  return apiRequest(`/projects/${projectId}`, {
    method: 'PUT',
    body: JSON.stringify(projectData),
  });
};

// Payments Endpoints
export const addPayment = (paymentData: any) => {
  clearApiCache('clients');
  clearApiCache('transactions');
  return apiRequest('/payments', {
    method: 'POST',
    body: JSON.stringify(paymentData),
  });
};

// Staff Login Endpoints
export const staffLogin = (employeeId: string, password: string) =>
  apiRequest('/staff/login', {
    method: 'POST',
    body: JSON.stringify({ employeeId, password }),
  });

// Admin Login Endpoints
export const adminLogin = (email: string, password: string) =>
  apiRequest('/admin/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });

export const adminLoginNew = (frontend_email: string, frontend_password: string) =>
  apiRequest('/admin_login', {
    method: 'POST',
    body: JSON.stringify({ frontend_email, frontend_password }),
  });

export const sendOtpToAdmin = (email: string) =>
  apiRequest('/sendOtpTOadmin', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });

export const verifyOtp = (email: string, otp: string) =>
  apiRequest('/verifyOtp', {
    method: 'POST',
    body: JSON.stringify({ email, otp }),
  });

export const adminForgotPassword = (email: string, newPassword: string, resetToken?: string) =>
  apiRequest('/admin_forgatePassword', {
    method: 'POST',
    body: JSON.stringify({ email, newPassword, resetToken }),
  });

export const adminLogout = () => {
  clearSalaryVerifyToken();
  clearApiCache();
  return apiRequest('/admin_logout', { method: 'POST' });
};

// Wallet Endpoints
export const getWalletTransactions = (type?: string, useCache: boolean = true) => {
  const url = type && type !== 'all' ? `/transactions?type=${type}` : '/transactions';
  return apiRequest(url, {}, useCache);
};

export const addWalletTransaction = (transactionData: any) => {
  clearApiCache('transactions');
  return apiRequest('/transactions', {
    method: 'POST',
    body: JSON.stringify(transactionData),
  });
};

export const updateWalletTransaction = (id: string, transactionData: any) => {
  clearApiCache('transactions');
  return apiRequest(`/transactions/${id}`, {
    method: 'PUT',
    body: JSON.stringify(transactionData),
  });
};

export const deleteWalletTransaction = (id: string) => {
  clearApiCache('transactions');
  return apiRequest(`/transactions/${id}`, {
    method: 'DELETE',
  });
};

export const toggleStaffTask = (
  staffId: string, 
  taskData: number | { taskIndex?: number; taskId?: string; taskName?: string; completed?: boolean }
) => {
  clearApiCache('staff');
  const payload = typeof taskData === 'number' 
    ? { taskIndex: taskData } 
    : taskData;
  return apiRequest(`/staff/${staffId}/toggle-task`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
};

export const addStaffExtraTask = (staffId: string, taskName: string) => {
  clearApiCache('staff');
  return apiRequest(`/staff/${staffId}/add-extra-task`, {
    method: 'POST',
    body: JSON.stringify({ taskName }),
  });
};

export const deleteStaffTask = (
  staffId: string, 
  taskData: number | { 
    taskIndex?: number; 
    taskId?: string; 
    taskName?: string;
    isAdmin?: boolean;
    role?: string;
    managerRole?: string;
    adminPanelAccess?: boolean;
    action?: string;
    [key: string]: any;
  }
) => {
  clearApiCache('staff');
  const adminRole = typeof window !== 'undefined' ? (localStorage.getItem('adminRole') || 'admin') : 'admin';
  const payload = typeof taskData === 'number'
    ? { taskIndex: taskData, action: 'delete', isAdmin: true, role: 'admin', managerRole: adminRole, adminPanelAccess: true }
    : { ...taskData, action: 'delete', isAdmin: true, role: 'admin', managerRole: adminRole, adminPanelAccess: true };
  return apiRequest(`/staff/${staffId}/today-work`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
};

export const submitStaffReport = (staffId: string) =>
  apiRequest(`/staff/${staffId}/submit-report`, {
    method: 'POST',
  });

export const submitAllStaffReports = () =>
  apiRequest('/staff/submit-all-reports', {
    method: 'POST',
  });

export const approveAllStaffTasks = (staffIds?: string[]) => {
  clearApiCache('staff');
  return apiRequest('/staff/approve-all-tasks', {
    method: 'POST',
    body: JSON.stringify({ staffIds }),
  });
};

export const approveStaffTasks = (staffId: string) => {
  clearApiCache('staff');
  return apiRequest(`/staff/${staffId}/approve-all-tasks`, {
    method: 'PATCH',
  });
};

export const getStaffWorkReports = (date: string) =>
  apiRequest(`/staff/reports?date=${date}`);

export const getLiveLocations = () => apiRequest('/location/live', {}, true);
export const getLocationHistory = (employeeId: string, date?: string) =>
  apiRequest(`/location/history/${employeeId}${date ? `?date=${date}` : ''}`);
export const getLocationPhotos = () => apiRequest('/location/photos', {}, true);
export const getAllVisitingCards = () => apiRequest('/visiting-card/all', {}, true);

// Sub-admin management (Super Admin)
export const getAllSubAdmins = () => apiRequest('/admin-users', {}, false);
export const createSubAdmin = (data: { email: string; password?: string; name?: string; permissions?: string[] }) =>
  apiRequest('/admin-users', {
    method: 'POST',
    body: JSON.stringify(data),
  });
export const updateSubAdmin = (id: string, data: { email?: string; password?: string; name?: string; permissions?: string[]; isActive?: boolean }) =>
  apiRequest(`/admin-users/${id}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  });
export const deleteSubAdmin = (id: string) =>
  apiRequest(`/admin-users/${id}`, {
    method: 'DELETE',
  });

// Change logged-in admin password (invalidates other sessions)
export const changeAdminPassword = (data: { currentPassword?: string; newPassword: string }) =>
  apiRequest('/admin/change-password', {
    method: 'POST',
    body: JSON.stringify(data),
  });

// Global Staff Salary & Payout Lock (Admin 1-Click Control)
export const getSalaryLockStatus = () => apiRequest('/staff/salary-lock-status');
export const toggleSalaryLock = (locked?: boolean) => {
  clearApiCache('staff');
  return apiRequest('/staff/toggle-salary-lock', {
    method: 'PATCH',
    body: JSON.stringify(locked !== undefined ? { locked } : {}),
  });
};

// Pre-fetch helper disabled per user request (only fetch data for the active page)
export const prefetchAdminData = () => {};

// Hiring / Job Openings APIs
export const getHearings = () => apiRequest('/getHearing');
export const addHearing = (data: any) =>
  apiRequest('/addHearing', {
    method: 'POST',
    body: JSON.stringify(data),
  });
export const updateHearing = (id: string, data: any) =>
  apiRequest(`/updateHearing/${id}`, {
    method: 'PUT',
    body: JSON.stringify(data),
  });
export const deleteHearing = (id: string) =>
  apiRequest(`/deleteHearing/${id}`, {
    method: 'DELETE',
  });
export const updateApplicationStatus = (hearingId: string, appId: string, status: string) =>
  apiRequest(`/hearing/${hearingId}/applications/${appId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
export const deleteApplication = (hearingId: string, appId: string) =>
  apiRequest(`/hearing/${hearingId}/applications/${appId}`, {
    method: 'DELETE',
  });

export const updateStaffAttendance = (staffId: string, data: { status: string; date?: string | Date }) =>
  apiRequest(`/staff/${staffId}/attendance`, {
    method: 'POST',
    body: JSON.stringify(data),
  });

// Company Leads CRM APIs
export const getNextLeadId = () =>
  apiRequest<{ success: boolean; nextUnicId?: string; message?: string }>('/company-leads/next-id');

export const getAllCompanyLeads = (params?: Record<string, any>) => {
  const query = params ? '?' + new URLSearchParams(
    Object.entries(params).filter(([_, v]) => v !== undefined && v !== '' && v !== null)
  ).toString() : '';
  return apiRequest<{ success: boolean; count?: number; stats?: any; data?: any[]; message?: string }>(`/company-leads${query}`);
};

export const getCompanyLeadById = (id: string) =>
  apiRequest<{ success: boolean; data?: any; message?: string }>(`/company-leads/${id}`);

export const createCompanyLead = (leadData: any) =>
  apiRequest<{ success: boolean; message: string; data: any }>('/company-leads', {
    method: 'POST',
    body: JSON.stringify(leadData)
  });

export const updateCompanyLead = (id: string, updates: any) =>
  apiRequest<{ success: boolean; message: string; data: any }>(`/company-leads/${id}`, {
    method: 'PUT',
    body: JSON.stringify(updates)
  });

export const deleteCompanyLead = (id: string) =>
  apiRequest<{ success: boolean; message: string }>(`/company-leads/${id}`, {
    method: 'DELETE'
  });

export const getLeadReminders = (params?: Record<string, any>) => {
  const query = params ? '?' + new URLSearchParams(
    Object.entries(params).filter(([_, v]) => v !== undefined && v !== '' && v !== null)
  ).toString() : '';
  return apiRequest<{
    success: boolean;
    totalCount: number;
    urgentCount?: number;
    todayCount: number;
    overdueCount: number;
    upcomingCount: number;
    data: {
      today: any[];
      overdue: any[];
      upcoming: any[];
      all: any[];
    };
    message?: string;
  }>(`/company-leads/reminders${query}`);
};

// Service Costs Endpoints
export const getServiceCosts = (useCache: boolean = true) =>
  apiRequest('/service-costs', {}, useCache);

export const updateServiceCosts = (costData: {
  perReelCost: number;
  perPostCost: number;
  perShootCost: number;
}) => {
  clearApiCache('service-costs');
  return apiRequest('/service-costs', {
    method: 'PUT',
    body: JSON.stringify(costData),
  });
};

export interface AiPendingConfirmation {
  confirmationId: string;
  operation: 'CRM_CREATE_LEAD' | 'CRM_UPDATE_LEAD' | 'CRM_DELETE_LEAD';
  expiresAt: string;
  ttlSeconds: number;
  preview: {
    operation: string;
    title: string;
    confirmLabel: string;
    warning?: string;
    leadSummary?: Record<string, any>;
    changes?: Array<{
      field: string;
      currentValue?: string;
      proposedValue?: string;
    }>;
  };
}

export const sendAiChatMessage = (
  message: string,
  history: Array<{ role: 'user' | 'model'; text: string }> = []
) =>
  apiRequest<{
    success: boolean;
    message?: string;
    data?: {
      reply: string;
      intent?: string;
      action?: {
        type: 'NAVIGATE';
        target: 'CLIENTS' | 'COMPANY_LEADS';
      };
      pendingConfirmation?: AiPendingConfirmation;
      toolsUsed?: Array<{ name: string; status: string }>;
      readOnly?: boolean;
    };
  }>('/ai/chat', {
    method: 'POST',
    body: JSON.stringify({ message, history }),
  });

export const confirmAiCrmAction = (confirmationId: string) => {
  clearApiCache('company-leads');
  return apiRequest<{
    success: boolean;
    message?: string;
    data?: {
      operation: string;
      message: string;
      lead?: any;
    };
  }>('/ai/crm/confirm', {
    method: 'POST',
    body: JSON.stringify({ confirmationId }),
  });
};

export const cancelAiCrmAction = (confirmationId: string) =>
  apiRequest<{
    success: boolean;
    message?: string;
    data?: {
      cancelled: boolean;
      operation: string;
    };
  }>('/ai/crm/cancel', {
    method: 'POST',
    body: JSON.stringify({ confirmationId }),
  });

export const confirmAiOperation = (confirmationId: string) => {
  clearApiCache('company-leads');
  clearApiCache('clients');
  clearApiCache('staff');
  clearApiCache('transactions');
  clearApiCache('dashboard');
  return apiRequest<{
    success: boolean;
    message?: string;
    data?: {
      operation: string;
      message: string;
      lead?: any;
      record?: any;
    };
  }>('/ai/operations/confirm', {
    method: 'POST',
    body: JSON.stringify({ confirmationId }),
  });
};

export const cancelAiOperation = (confirmationId: string) =>
  apiRequest<{
    success: boolean;
    message?: string;
    data?: {
      cancelled: boolean;
      operation: string;
    };
  }>('/ai/operations/cancel', {
    method: 'POST',
    body: JSON.stringify({ confirmationId }),
  });

export const sendVoiceInteraction = (
  audioBlob: Blob,
  options: {
    history?: Array<{ role: 'user' | 'model'; text: string }>;
    languageHint?: string;
    mimeType?: string;
  } = {}
) => {
  const formData = new FormData();
  const mime = String(options.mimeType || audioBlob.type || 'audio/webm').toLowerCase();
  const ext = mime.includes('ogg') ? 'ogg' : mime.includes('mp4') ? 'm4a' : mime.includes('wav') ? 'wav' : 'webm';
  formData.append('audio', audioBlob, `voice-command.${ext}`);

  if (Array.isArray(options.history) && options.history.length > 0) {
    formData.append('history', JSON.stringify(options.history));
  }
  if (options.languageHint) {
    formData.append('languageHint', options.languageHint);
  }

  return apiRequest<{
    success: boolean;
    message?: string;
    data?: {
      requestId?: string;
      reply: string;
      intent?: string;
      detectedLanguage?: string | null;
      provider?: string;
      model?: string | null;
      action?: {
        type: 'NAVIGATE';
        target: 'CLIENTS' | 'COMPANY_LEADS';
      };
      pendingConfirmation?: AiPendingConfirmation;
      toolsUsed?: Array<{ name: string; status: string }>;
      readOnly?: boolean;
    };
  }>('/voice/interact', {
    method: 'POST',
    body: formData,
  });
};

export const getVoiceTtsStatus = () =>
  apiRequest<{
    success: boolean;
    data?: {
      provider: string;
      available: boolean;
      binaryFound: boolean;
      modelsCount: number;
      voices: Array<{ name: string; lang: string }>;
    };
  }>('/voice/tts-status', { method: 'GET' });

export const synthesizeVoiceSpeech = async ({
  text,
  lang = 'en-IN',
  rate = 1.0,
  modelName = '',
}: {
  text: string;
  lang?: string;
  rate?: number;
  modelName?: string;
}) => {
  const token = localStorage.getItem('adminToken');
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const response = await fetch(`${BASE_URL}/voice/synthesize`, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ text, lang, rate, ...(modelName ? { modelName } : {}) }),
  });

  if (!response.ok) {
    throw new Error(`TTS unavailable (HTTP ${response.status})`);
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (!contentType.includes('audio/')) {
    throw new Error('Unexpected non-audio TTS response.');
  }

  const blob = await response.blob();
  return {
    blob,
    provider: response.headers.get('x-tts-provider') || 'piper',
    voiceName: response.headers.get('x-tts-voice') || 'Piper Neural',
  };
};

export default {
  BASE_URL,
  getServiceCosts,
  updateServiceCosts,
  getNextLeadId,
  getAllCompanyLeads,
  getCompanyLeadById,
  createCompanyLead,
  updateCompanyLead,
  deleteCompanyLead,
  getLeadReminders,
  getDashboardStats,
  getDashboardSalarySummary,
  getAllStaff,
  getSalarySheet,
  verifySalarySheetPassword,
  clearSalaryVerifyToken,
  clearStaffSalary,
  revertStaffSalary,
  markStaffLeave,
  clockOutAllStaff,
  getAllClients,
  addClient,
  updateClient,
  deleteClient,
  getAllOldClients,
  addProject,
  updateProject,
  addPayment,
  staffLogin,
  adminLogin,
  adminLoginNew,
  sendOtpToAdmin,
  verifyOtp,
  adminForgotPassword,
  adminLogout,
  changeAdminPassword,
  getWalletTransactions,
  addWalletTransaction,
  updateWalletTransaction,
  deleteWalletTransaction,
  toggleStaffTask,
  addStaffExtraTask,
  deleteStaffTask,
  submitStaffReport,
  submitAllStaffReports,
  approveAllStaffTasks,
  approveStaffTasks,
  getStaffWorkReports,
  getLiveLocations,
  getLocationHistory,
  getLocationPhotos,
  getAllVisitingCards,
  getAllSubAdmins,
  createSubAdmin,
  updateSubAdmin,
  deleteSubAdmin,
  prefetchAdminData,
  clearApiCache,
  addStaffAdvance,
  deleteStaffAdvance,
  updateStaffAdvance,
  getHearings,
  addHearing,
  updateHearing,
  deleteHearing,
  sendAiChatMessage,
  confirmAiCrmAction,
  cancelAiCrmAction,
  confirmAiOperation,
  cancelAiOperation,
  sendVoiceInteraction,
  getVoiceTtsStatus,
  synthesizeVoiceSpeech,
};
