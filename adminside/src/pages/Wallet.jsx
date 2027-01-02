import { useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  Wallet, 
  Plus, 
  IndianRupee, 
  CreditCard, 
  Filter, 
  Edit2, 
  Trash2, 
  Download, 
  ChevronDown,
  Users,
  Receipt,
  PieChart,
  Calendar,
  FileText
} from 'lucide-react';
import { 
  AreaChart, 
  Area, 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  ResponsiveContainer 
} from 'recharts';
import { 
  getWalletTransactions, 
  addWalletTransaction, 
  updateWalletTransaction, 
  deleteWalletTransaction,
  getAllClients,
  getAllOldClients
} from '../api';
import PasswordGate from '../components/auth/PasswordGate';

const WalletView = ({ onLock }) => {
  const [searchParams] = useSearchParams();
  const [transactions, setTransactions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filterType, setFilterType] = useState(searchParams.get('filter') || 'all');

  const now = new Date();
  const currentMonthName = now.toLocaleString('default', { month: 'long', year: 'numeric' });
  const monthFromUrl = searchParams.get('month');
  const [selectedMonthFilter, setSelectedMonthFilter] = useState(monthFromUrl || 'all');
  const [selectedExpenseMonth, setSelectedExpenseMonth] = useState(monthFromUrl && monthFromUrl !== 'all' ? monthFromUrl : currentMonthName);
  const [selectedIncomeMonth, setSelectedIncomeMonth] = useState(monthFromUrl && monthFromUrl !== 'all' ? monthFromUrl : currentMonthName);

  const handleMonthChange = (month) => {
    setSelectedMonthFilter(month);
    if (month !== 'all') {
      setSelectedIncomeMonth(month);
      setSelectedExpenseMonth(month);
    }
  };

  const handleIncomeMonthChange = handleMonthChange;
  const handleExpenseMonthChange = handleMonthChange;

  useEffect(() => {
    const filterFromUrl = searchParams.get('filter');
    if (filterFromUrl) {
      setFilterType(filterFromUrl);
    }
    const monthParam = searchParams.get('month');
    if (monthParam) {
      handleMonthChange(monthParam);
    }
  }, [searchParams]);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [addError, setAddError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [newTransaction, setNewTransaction] = useState({
    source: 'client_payment',
    name: '',
    amount: '',
    date: new Date().toISOString().split('T')[0],
    mode: 'online',
    method: 'phonepe',
    utrNumber: '',
    description: '',
  });

  const [editingTransaction, setEditingTransaction] = useState(null);
  const [pendingDues, setPendingDues] = useState(0);
  const [allClientsList, setAllClientsList] = useState([]);
  const [allOldClientsList, setAllOldClientsList] = useState([]);
  const [isDownloadDropdownOpen, setIsDownloadDropdownOpen] = useState(false);

  const getTransactionSalaryMonth = (t) => {
    if (t.projectMonth && !t.projectMonth.match(/^\d{4}-\d{2}$/)) {
      return t.projectMonth;
    }
    if (t.description) {
      const match = t.description.match(/Salary payment for ([A-Za-z]+ \d{4})/i);
      if (match && match[1]) {
        return match[1];
      }
    }
    if (t.date) {
      const d = new Date(t.date);
      if (!isNaN(d.getTime())) {
        return d.toLocaleString('default', { month: 'long', year: 'numeric' });
      }
    }
    return '';
  };

  const getTransactionProjectMonth = (t) => {
    if (t.projectMonth && !t.projectMonth.match(/^\d{4}-\d{2}$/)) {
      return t.projectMonth;
    }
    if (t.projectDate || t.cycleDate) {
      const pd = new Date(t.projectDate || t.cycleDate);
      if (!isNaN(pd.getTime())) {
        return pd.toLocaleString('default', { month: 'long', year: 'numeric' });
      }
    }
    if (t.date) {
      const d = new Date(t.date);
      if (!isNaN(d.getTime())) {
        return d.toLocaleString('default', { month: 'long', year: 'numeric' });
      }
    }
    return '';
  };

  const getTransactionMonth = (t) => {
    if (t.source === 'salary' || t.type === 'salary') {
      return getTransactionSalaryMonth(t);
    }
    if (t.source === 'client_payment' || t.type === 'client_payment' || t.type === 'income') {
      return getTransactionProjectMonth(t);
    }
    if (t.projectMonth && !t.projectMonth.match(/^\d{4}-\d{2}$/)) {
      return t.projectMonth;
    }
    if (t.projectDate || t.cycleDate) {
      const pd = new Date(t.projectDate || t.cycleDate);
      if (!isNaN(pd.getTime())) {
        return pd.toLocaleString('default', { month: 'long', year: 'numeric' });
      }
    }
    if (t.date) {
      const d = new Date(t.date);
      if (!isNaN(d.getTime())) {
        return d.toLocaleString('default', { month: 'long', year: 'numeric' });
      }
    }
    return '';
  };

  const pendingClientsList = useMemo(() => {
    const list = [];
    allClientsList.forEach(c => {
      const pending = parseFloat(c.pendingAmount || 0);
      if (pending > 0) {
        list.push({
          _id: c._id || c.id,
          name: c.name,
          phone: c.phone || '',
          email: c.email || '',
          type: 'New Client',
          totalAmount: c.totalPrice || 0,
          paidAmount: c.paidAmount || 0,
          pendingAmount: pending,
          date: c.startDate || c.createdAt
        });
      }
      (c.history || []).forEach((h, idx) => {
        const hTotal = parseFloat(h.totalPrice !== undefined ? h.totalPrice : (h.totalAmount || 0));
        const hPaid = parseFloat(h.paidAmount || 0);
        const hPending = h.pendingAmount !== undefined ? parseFloat(h.pendingAmount || 0) : Math.max(0, hTotal - hPaid);
        if (hPending > 0) {
          list.push({
            _id: `${c._id || c.id}_hist_${idx}`,
            name: `${c.name} (Past Cycle)`,
            phone: c.phone || '',
            email: c.email || '',
            type: 'Past Cycle',
            totalAmount: hTotal,
            paidAmount: hPaid,
            pendingAmount: hPending,
            date: h.startDate || h.completedAt || c.startDate || c.createdAt
          });
        }
      });
    });
    allOldClientsList.forEach(c => {
      const total = parseFloat(c.totalAmount || 0);
      const paid = parseFloat(c.paidAmount || 0);
      const pending = total - paid;
      if (pending > 0) {
        list.push({
          _id: c._id || c.id,
          name: c.name,
          phone: c.phone || '',
          email: c.email || '',
          type: 'Old Client',
          totalAmount: total,
          paidAmount: paid,
          pendingAmount: pending,
          date: c.startDate || c.createdAt
        });
      }
      (c.history || []).forEach((h, idx) => {
        const hTotal = parseFloat(h.totalPrice !== undefined ? h.totalPrice : (h.totalAmount || 0));
        const hPaid = parseFloat(h.paidAmount || 0);
        const hPending = h.pendingAmount !== undefined ? parseFloat(h.pendingAmount || 0) : Math.max(0, hTotal - hPaid);
        if (hPending > 0) {
          list.push({
            _id: `${c._id || c.id}_oldhist_${idx}`,
            name: `${c.name} (Past Cycle)`,
            phone: c.phone || '',
            email: c.email || '',
            type: 'Past Cycle',
            totalAmount: hTotal,
            paidAmount: hPaid,
            pendingAmount: hPending,
            date: h.startDate || h.completedAt || c.startDate || c.createdAt
          });
        }
      });
    });
    return list.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  }, [allClientsList, allOldClientsList]);

  const getClientItemMonth = (item) => {
    const rawDate = item.date || item.startDate || item.createdAt;
    if (rawDate) {
      const d = new Date(rawDate);
      if (!isNaN(d.getTime())) {
        return d.toLocaleString('default', { month: 'long', year: 'numeric' });
      }
    }
    return '';
  };

  const filteredPendingClientsList = useMemo(() => {
    if (!selectedMonthFilter || selectedMonthFilter === 'all') {
      return pendingClientsList;
    }
    return pendingClientsList.filter(c => {
      const m = getClientItemMonth(c);
      return m && m.toLowerCase() === selectedMonthFilter.toLowerCase();
    });
  }, [pendingClientsList, selectedMonthFilter]);

  const monthlyPendingDues = useMemo(() => {
    if (!selectedMonthFilter || selectedMonthFilter === 'all') {
      return pendingDues;
    }
    return filteredPendingClientsList.reduce((sum, c) => sum + (c.pendingAmount || 0), 0);
  }, [filteredPendingClientsList, selectedMonthFilter, pendingDues]);

  const filteredTransactions = useMemo(() => {
    let list = transactions || [];
    if (filterType === 'client_payment') {
      list = list.filter(t => t.type === 'client_payment' || t.type === 'income' || t.source === 'client_payment');
    } else if (filterType === 'expense') {
      list = list.filter(t => t.type === 'salary' || t.type === 'other_expenses' || t.source === 'salary' || t.source === 'other_expenses');
    } else if (filterType === 'salary') {
      list = list.filter(t => t.type === 'salary' || t.source === 'salary');
    } else if (filterType === 'other_expenses') {
      list = list.filter(t => t.type === 'other_expenses' || t.source === 'other_expenses');
    }

    if (selectedMonthFilter && selectedMonthFilter !== 'all') {
      list = list.filter(t => {
        const m = getTransactionMonth(t);
        return m && m.toLowerCase() === selectedMonthFilter.toLowerCase();
      });
    }

    return list;
  }, [transactions, filterType, selectedMonthFilter]);

  const totalIncome = useMemo(() => {
    return (transactions || [])
      .filter(t => t.type === 'client_payment' || t.type === 'income' || t.source === 'client_payment')
      .reduce((sum, t) => sum + (t.amount || 0), 0);
  }, [transactions]);

  const availableIncomeMonths = useMemo(() => {
    const months = new Set();
    months.add(currentMonthName);
    (transactions || []).forEach(t => {
      const m = getTransactionProjectMonth(t);
      if (m) months.add(m);
      if (t.date) {
        const d = new Date(t.date);
        if (!isNaN(d.getTime())) {
          months.add(d.toLocaleString('default', { month: 'long', year: 'numeric' }));
        }
      }
    });
    for (let i = 0; i < 6; i++) {
      const past = new Date(now.getFullYear(), now.getMonth() - i, 1);
      months.add(past.toLocaleString('default', { month: 'long', year: 'numeric' }));
    }
    return Array.from(months).sort((a, b) => {
      const dateA = new Date(Date.parse(a + " 1"));
      const dateB = new Date(Date.parse(b + " 1"));
      return dateB.getTime() - dateA.getTime();
    });
  }, [transactions, currentMonthName]);

  const activeIncomeMonth = selectedMonthFilter !== 'all' ? selectedMonthFilter : selectedIncomeMonth;
  const activeExpenseMonth = selectedMonthFilter !== 'all' ? selectedMonthFilter : selectedExpenseMonth;

  const monthlyIncome = useMemo(() => {
    return (transactions || [])
      .filter(t => {
        if (t.type !== 'client_payment' && t.type !== 'income' && t.source !== 'client_payment') return false;
        const m = getTransactionMonth(t);
        return m && m.toLowerCase() === activeIncomeMonth.toLowerCase();
      })
      .reduce((sum, t) => sum + (t.amount || 0), 0);
  }, [transactions, activeIncomeMonth]);

  const totalOnlineIncome = useMemo(() => {
    return (transactions || [])
      .filter(t => (t.type === 'client_payment' || t.type === 'income' || t.source === 'client_payment') && (t.mode || '').toLowerCase() === 'online')
      .reduce((sum, t) => sum + (t.amount || 0), 0);
  }, [transactions]);

  const monthlyOnlineIncome = useMemo(() => {
    return (transactions || [])
      .filter(t => {
        if (t.type !== 'client_payment' && t.type !== 'income' && t.source !== 'client_payment') return false;
        if ((t.mode || '').toLowerCase() !== 'online') return false;
        const m = getTransactionMonth(t);
        return m && m.toLowerCase() === activeIncomeMonth.toLowerCase();
      })
      .reduce((sum, t) => sum + (t.amount || 0), 0);
  }, [transactions, activeIncomeMonth]);

  const totalCashIncome = useMemo(() => {
    return (transactions || [])
      .filter(t => (t.type === 'client_payment' || t.type === 'income' || t.source === 'client_payment') && (t.mode || '').toLowerCase() === 'cash')
      .reduce((sum, t) => sum + (t.amount || 0), 0);
  }, [transactions]);

  const monthlyCashIncome = useMemo(() => {
    return (transactions || [])
      .filter(t => {
        if (t.type !== 'client_payment' && t.type !== 'income' && t.source !== 'client_payment') return false;
        if ((t.mode || '').toLowerCase() !== 'cash') return false;
        const m = getTransactionMonth(t);
        return m && m.toLowerCase() === activeIncomeMonth.toLowerCase();
      })
      .reduce((sum, t) => sum + (t.amount || 0), 0);
  }, [transactions, activeIncomeMonth]);

  const totalChequeIncome = useMemo(() => {
    return (transactions || [])
      .filter(t => (t.type === 'client_payment' || t.type === 'income' || t.source === 'client_payment') && ((t.mode || '').toLowerCase() === 'cheque' || (t.mode || '').toLowerCase() === 'cheq'))
      .reduce((sum, t) => sum + (t.amount || 0), 0);
  }, [transactions]);

  const monthlyChequeIncome = useMemo(() => {
    return (transactions || [])
      .filter(t => {
        if (t.type !== 'client_payment' && t.type !== 'income' && t.source !== 'client_payment') return false;
        if ((t.mode || '').toLowerCase() !== 'cheque' && (t.mode || '').toLowerCase() !== 'cheq') return false;
        const m = getTransactionMonth(t);
        return m && m.toLowerCase() === activeIncomeMonth.toLowerCase();
      })
      .reduce((sum, t) => sum + (t.amount || 0), 0);
  }, [transactions, activeIncomeMonth]);

  const totalExpense = useMemo(() => {
    return (transactions || [])
      .filter(t => t.type === 'salary' || t.type === 'other_expenses' || t.source === 'salary' || t.source === 'other_expenses')
      .reduce((sum, t) => sum + (t.amount || 0), 0);
  }, [transactions]);

  const totalSalaryExpense = useMemo(() => {
    return (transactions || [])
      .filter(t => t.type === 'salary' || t.source === 'salary')
      .reduce((sum, t) => sum + (t.amount || 0), 0);
  }, [transactions]);

  const totalOtherExpense = useMemo(() => {
    return (transactions || [])
      .filter(t => t.type === 'other_expenses' || t.source === 'other_expenses')
      .reduce((sum, t) => sum + (t.amount || 0), 0);
  }, [transactions]);

  const availableExpenseMonths = useMemo(() => {
    const months = new Set();
    months.add(currentMonthName);
    (transactions || []).forEach(t => {
      if (t.type === 'salary' || t.type === 'other_expenses' || t.source === 'salary' || t.source === 'other_expenses') {
        const m = getTransactionSalaryMonth(t);
        if (m) months.add(m);
        if (t.date) {
          const d = new Date(t.date);
          if (!isNaN(d.getTime())) {
            months.add(d.toLocaleString('default', { month: 'long', year: 'numeric' }));
          }
        }
      }
    });
    for (let i = 0; i < 6; i++) {
      const past = new Date(now.getFullYear(), now.getMonth() - i, 1);
      months.add(past.toLocaleString('default', { month: 'long', year: 'numeric' }));
    }
    return Array.from(months).sort((a, b) => {
      const dateA = new Date(Date.parse(a + " 1"));
      const dateB = new Date(Date.parse(b + " 1"));
      return dateB.getTime() - dateA.getTime();
    });
  }, [transactions, currentMonthName]);

  const availableAllMonths = useMemo(() => {
    const months = new Set();
    months.add(currentMonthName);
    (transactions || []).forEach(t => {
      const m = getTransactionMonth(t);
      if (m) months.add(m);
      if (t.date) {
        const d = new Date(t.date);
        if (!isNaN(d.getTime())) {
          months.add(d.toLocaleString('default', { month: 'long', year: 'numeric' }));
        }
      }
    });
    for (let i = 0; i < 6; i++) {
      const past = new Date(now.getFullYear(), now.getMonth() - i, 1);
      months.add(past.toLocaleString('default', { month: 'long', year: 'numeric' }));
    }
    return Array.from(months).sort((a, b) => {
      const dateA = new Date(Date.parse(a + " 1"));
      const dateB = new Date(Date.parse(b + " 1"));
      return dateB.getTime() - dateA.getTime();
    });
  }, [transactions, currentMonthName]);

  const monthlySalaryExpense = useMemo(() => {
    return (transactions || [])
      .filter(t => {
        if (t.type !== 'salary' && t.source !== 'salary') return false;
        const sMonth = getTransactionSalaryMonth(t);
        return sMonth && sMonth.toLowerCase() === activeExpenseMonth.toLowerCase();
      })
      .reduce((sum, t) => sum + (t.amount || 0), 0);
  }, [transactions, activeExpenseMonth]);

  // Salary expense corresponding to the selected income month (for accurate revenue generation & salary deduction)
  const salaryForIncomeMonth = useMemo(() => {
    return (transactions || [])
      .filter(t => {
        if (t.type !== 'salary' && t.source !== 'salary') return false;
        const sMonth = getTransactionSalaryMonth(t);
        return sMonth && sMonth.toLowerCase() === activeIncomeMonth.toLowerCase();
      })
      .reduce((sum, t) => sum + (t.amount || 0), 0);
  }, [transactions, activeIncomeMonth]);

  // Net Monthly Revenue Generated (Monthly Income - Monthly Salary Paid)
  const monthlyNetRevenue = useMemo(() => {
    return monthlyIncome - salaryForIncomeMonth;
  }, [monthlyIncome, salaryForIncomeMonth]);

  const monthlyOtherExpense = useMemo(() => {
    return (transactions || [])
      .filter(t => {
        if (t.type !== 'other_expenses' && t.source !== 'other_expenses') return false;
        const m = getTransactionMonth(t);
        return m && m.toLowerCase() === activeExpenseMonth.toLowerCase();
      })
      .reduce((sum, t) => sum + (t.amount || 0), 0);
  }, [transactions, activeExpenseMonth]);

  const monthlyTotalExpense = useMemo(() => {
    return monthlySalaryExpense + monthlyOtherExpense;
  }, [monthlySalaryExpense, monthlyOtherExpense]);

  const isAllTime = selectedMonthFilter === 'all';
  const effectiveMonth = isAllTime ? null : selectedMonthFilter;
  const displayedIncome = isAllTime ? totalIncome : monthlyIncome;
  const displayedExpense = isAllTime ? totalExpense : monthlyTotalExpense;
  const displayedSalaryExpense = isAllTime ? totalSalaryExpense : monthlySalaryExpense;
  const displayedOtherExpense = isAllTime ? totalOtherExpense : monthlyOtherExpense;
  const displayedPendingDues = isAllTime ? pendingDues : monthlyPendingDues;

  const getClientPhone = (t) => {
    if (t.referenceId) {
      const match = allClientsList.find(c => c._id === t.referenceId || c.id === t.referenceId) ||
                    allOldClientsList.find(c => c._id === t.referenceId || c.id === t.referenceId);
      if (match) return match.phone || '';
    }
    const tName = (t.name || '').trim().toLowerCase();
    if (tName) {
      const match = allClientsList.find(c => (c.name || '').trim().toLowerCase() === tName) ||
                    allOldClientsList.find(c => (c.name || '').trim().toLowerCase() === tName);
      if (match) return match.phone || '';
    }
    return '';
  };

  const downloadCSV = (filename, headers, rows) => {
    const csvRows = [
      headers.map(h => `"${h.replace(/"/g, '""')}"`).join(','),
      ...rows.map(row => row.map(val => {
        const str = String(val === null || val === undefined ? '' : val);
        return `"${str.replace(/"/g, '""')}"`;
      }).join(','))
    ];
    const csvContent = '\uFEFF' + csvRows.join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const downloadFilteredViewReport = () => {
    const sorted = [...filteredTransactions].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    const headers = ['Name / Payee', 'Source / Type', 'Amount', 'Date', 'Month', 'Mode', 'Method', 'UTR Number', 'Description'];
    const rows = sorted.map(t => [
      t.name || '',
      t.source === 'client_payment' ? 'Income' : (t.source === 'salary' ? 'Salary Expense' : 'Other Expense'),
      t.amount || 0,
      t.date ? new Date(t.date).toLocaleDateString('en-IN') : '',
      getTransactionMonth(t) || '',
      t.mode || '',
      t.method || '',
      t.utrNumber || '',
      t.description || ''
    ]);
    const monthSuffix = selectedMonthFilter !== 'all' ? `_${selectedMonthFilter.replace(/\s+/g, '_')}` : '_all_months';
    downloadCSV(`wallet_${filterType}${monthSuffix}.csv`, headers, rows);
  };

  const downloadIncomeReport = () => {
    let incomeTx = transactions.filter(t => t.type === 'client_payment' || t.type === 'income' || t.source === 'client_payment');
    if (!isAllTime) {
      incomeTx = incomeTx.filter(t => {
        const m = getTransactionMonth(t);
        return m && m.toLowerCase() === effectiveMonth.toLowerCase();
      });
    }
    const sorted = [...incomeTx].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    const headers = ['Client/Income Name', 'Phone Number', 'Amount', 'Date', 'Mode', 'Method', 'UTR Number', 'Description'];
    const rows = sorted.map(t => [
      t.name || '',
      getClientPhone(t),
      t.amount || 0,
      t.date ? new Date(t.date).toLocaleDateString('en-IN') : '',
      t.mode || '',
      t.method || '',
      t.utrNumber || '',
      t.description || ''
    ]);
    const monthSuffix = !isAllTime ? `_${selectedMonthFilter.replace(/\s+/g, '_')}` : '_all_months';
    downloadCSV(`total_income_report${monthSuffix}.csv`, headers, rows);
  };

  const downloadExpenseReport = () => {
    let expenseTx = transactions.filter(t => t.type === 'salary' || t.type === 'other_expenses' || t.source === 'salary' || t.source === 'other_expenses');
    if (!isAllTime) {
      expenseTx = expenseTx.filter(t => {
        const m = getTransactionMonth(t);
        return m && m.toLowerCase() === effectiveMonth.toLowerCase();
      });
    }
    const sorted = [...expenseTx].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    const headers = ['Payee/Expense Name', 'Amount', 'Date', 'Mode', 'Method', 'UTR Number', 'Description'];
    const rows = sorted.map(t => [
      t.name || '',
      t.amount || 0,
      t.date ? new Date(t.date).toLocaleDateString('en-IN') : '',
      t.mode || '',
      t.method || '',
      t.utrNumber || '',
      t.description || ''
    ]);
    const monthSuffix = !isAllTime ? `_${selectedMonthFilter.replace(/\s+/g, '_')}` : '_all_months';
    downloadCSV(`total_expense_report${monthSuffix}.csv`, headers, rows);
  };

  const downloadPendingDuesReport = () => {
    const pendingClients = isAllTime ? [...pendingClientsList] : [...filteredPendingClientsList];
    const headers = ['Client Name', 'Phone Number', 'Email', 'Client Type', 'Total Amount', 'Paid Amount', 'Pending Dues'];
    const rows = pendingClients.map(c => [
      c.name || '',
      c.phone || '',
      c.email || '',
      c.type,
      c.totalAmount,
      c.paidAmount,
      c.pendingAmount
    ]);
    const monthSuffix = !isAllTime ? `_${selectedMonthFilter.replace(/\s+/g, '_')}` : '_all_months';
    downloadCSV(`pending_dues_report${monthSuffix}.csv`, headers, rows);
  };

  const fetchPendingDues = async () => {
    try {
      const [newClientsRes, oldClientsRes] = await Promise.all([
        getAllClients(),
        getAllOldClients()
      ]);
      
      let totalPending = 0;
      if (newClientsRes.success && Array.isArray(newClientsRes.data)) {
        setAllClientsList(newClientsRes.data);
        newClientsRes.data.forEach(client => {
          totalPending += parseFloat(client.pendingAmount || 0);
          (client.history || []).forEach(h => {
            const hTotal = parseFloat(h.totalPrice !== undefined ? h.totalPrice : (h.totalAmount || 0));
            const hPaid = parseFloat(h.paidAmount || 0);
            const hPending = h.pendingAmount !== undefined ? parseFloat(h.pendingAmount || 0) : Math.max(0, hTotal - hPaid);
            totalPending += hPending;
          });
        });
      }
      if (oldClientsRes.success && Array.isArray(oldClientsRes.data)) {
        setAllOldClientsList(oldClientsRes.data);
        oldClientsRes.data.forEach(client => {
          const clientPending = parseFloat(client.totalAmount || 0) - parseFloat(client.paidAmount || 0);
          if (clientPending > 0) {
            totalPending += clientPending;
          }
          (client.history || []).forEach(h => {
            const hTotal = parseFloat(h.totalPrice !== undefined ? h.totalPrice : (h.totalAmount || 0));
            const hPaid = parseFloat(h.paidAmount || 0);
            const hPending = h.pendingAmount !== undefined ? parseFloat(h.pendingAmount || 0) : Math.max(0, hTotal - hPaid);
            totalPending += hPending;
          });
        });
      }
      setPendingDues(totalPending);
    } catch (error) {
      console.error('Error fetching pending dues:', error);
    }
  };

  const editUtrTrimmed = (editingTransaction?.utrNumber || '').trim();
  const isEditUtrInvalid = editingTransaction?.mode === 'online' && (editUtrTrimmed.length < 12 || editUtrTrimmed.length > 16);
  const showEditUtrError = editingTransaction?.mode === 'online' && editingTransaction?.utrNumber !== '' && (editUtrTrimmed.length < 12 || editUtrTrimmed.length > 16);

  useEffect(() => {
    fetchTransactions();
  }, []);

  const utrTrimmed = (newTransaction.utrNumber || '').trim();
  const isUtrInvalid = newTransaction.mode === 'online' && (utrTrimmed.length < 12 || utrTrimmed.length > 16);
  const showUtrError = newTransaction.mode === 'online' && newTransaction.utrNumber !== '' && (utrTrimmed.length < 12 || utrTrimmed.length > 16);

  const fetchTransactions = async () => {
    try {
      setLoading(true);
      await Promise.all([
        getWalletTransactions('all').then(result => {
          if (result && result.success) {
            setTransactions(result.data);
          }
        }),
        fetchPendingDues()
      ]);
    } catch (error) {
      console.error('Error fetching transactions:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteTransaction = async (id) => {
    if (!window.confirm('Are you sure you want to delete this transaction?')) return;
    const previous = transactions;
    setTransactions(prev => prev.filter(t => t._id !== id));
    try {
      const result = await deleteWalletTransaction(id);
      if (!result.success) {
        setTransactions(previous);
        alert(result.message || 'Failed to delete transaction');
      } else {
        fetchTransactions();
      }
    } catch (error) {
      setTransactions(previous);
      console.error('Error deleting transaction:', error);
      alert('Error deleting transaction');
    }
  };

  const activeChartConfig = useMemo(() => {
    if (filterType === 'client_payment') {
      return {
        title: isAllTime ? 'Income Trajectory' : `Income Trajectory - ${effectiveMonth}`,
        label: isAllTime ? 'Total Cumulative Income' : `Total Income (${effectiveMonth})`,
        strokeColor: '#10b981',
        gradientId: 'colorIncome',
        stopColor: '#10b981',
        value: displayedIncome,
        valueColor: 'text-emerald-600 dark:text-emerald-400'
      };
    }
    if (filterType === 'expense' || filterType === 'salary' || filterType === 'other_expenses') {
      return {
        title: isAllTime ? 'Expense Trajectory' : `Expense Trajectory - ${effectiveMonth}`,
        label: isAllTime ? 'Total Cumulative Expense' : `Total Expense (${effectiveMonth})`,
        strokeColor: '#f43f5e',
        gradientId: 'colorExpense',
        stopColor: '#f43f5e',
        value: displayedExpense,
        valueColor: 'text-rose-600 dark:text-rose-400'
      };
    }
    if (filterType === 'pending_dues') {
      return {
        title: isAllTime ? 'Pending Dues Breakdown' : `Pending Dues - ${effectiveMonth}`,
        label: isAllTime ? 'Total Pending Dues' : `Pending Dues (${effectiveMonth})`,
        strokeColor: '#f59e0b',
        gradientId: 'colorPending',
        stopColor: '#f59e0b',
        value: displayedPendingDues,
        valueColor: 'text-amber-600 dark:text-amber-400'
      };
    }
    return {
      title: isAllTime ? 'Balance Trajectory' : `Balance Trajectory - ${effectiveMonth}`,
      label: isAllTime ? 'Current Balance' : `Net Balance (${effectiveMonth})`,
      strokeColor: '#3b82f6',
      gradientId: 'colorBalance',
      stopColor: '#3b82f6',
      value: (displayedIncome - displayedExpense) || 0,
      valueColor: 'text-gray-900 dark:text-white'
    };
  }, [filterType, isAllTime, effectiveMonth, displayedIncome, displayedExpense, displayedPendingDues]);

  const chartData = useMemo(() => {
    if (filterType === 'pending_dues') {
      const sourceList = isAllTime ? pendingClientsList : filteredPendingClientsList;
      if (!sourceList || sourceList.length === 0) return [];
      let runningPending = 0;
      return sourceList.map(c => {
        runningPending += c.pendingAmount;
        return {
          date: c.name.length > 10 ? c.name.substring(0, 10) + '...' : c.name,
          fullName: c.name,
          balance: runningPending,
          amount: c.pendingAmount,
          type: 'Pending Due',
          name: c.name
        };
      });
    }

    if (!transactions || transactions.length === 0) return [];
    
    let sourceTx = transactions;
    if (!isAllTime) {
      sourceTx = sourceTx.filter(t => {
        const m = getTransactionMonth(t);
        return m && m.toLowerCase() === effectiveMonth.toLowerCase();
      });
    }

    // Sort chronologically (oldest first)
    const sorted = [...sourceTx].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    
    if (filterType === 'client_payment') {
      const incomeOnly = sorted.filter(t => t.type === 'client_payment' || t.type === 'income' || t.source === 'client_payment');
      let cumulativeIncome = 0;
      return incomeOnly.map(t => {
        cumulativeIncome += t.amount;
        return {
          date: new Date(t.date).toLocaleDateString('en-IN', { month: 'short', day: 'numeric' }),
          fullName: t.name,
          balance: cumulativeIncome,
          amount: t.amount,
          type: 'Income',
          name: t.name
        };
      });
    }

    if (filterType === 'expense' || filterType === 'salary' || filterType === 'other_expenses') {
      let expenseOnly = sorted.filter(t => t.type === 'salary' || t.type === 'other_expenses' || t.source === 'salary' || t.source === 'other_expenses');
      if (filterType === 'salary') expenseOnly = sorted.filter(t => t.type === 'salary' || t.source === 'salary');
      if (filterType === 'other_expenses') expenseOnly = sorted.filter(t => t.type === 'other_expenses' || t.source === 'other_expenses');
      
      let cumulativeExpense = 0;
      return expenseOnly.map(t => {
        cumulativeExpense += t.amount;
        return {
          date: new Date(t.date).toLocaleDateString('en-IN', { month: 'short', day: 'numeric' }),
          fullName: t.name,
          balance: cumulativeExpense,
          amount: t.amount,
          type: 'Expense',
          name: t.name
        };
      });
    }

    let runningBalance = 0;
    return sorted.map((t) => {
      const isIncome = t.type === 'client_payment' || t.type === 'income' || t.source === 'client_payment';
      if (isIncome) {
        runningBalance += t.amount;
      } else {
        runningBalance -= t.amount;
      }
      return {
        date: new Date(t.date).toLocaleDateString('en-IN', { month: 'short', day: 'numeric' }),
        fullName: t.name,
        balance: runningBalance,
        amount: t.amount,
        type: isIncome ? 'Income' : 'Expense',
        name: t.name
      };
    });
  }, [transactions, filterType, isAllTime, effectiveMonth, pendingClientsList, filteredPendingClientsList]);

  const handleAddTransaction = async (e) => {
    e.preventDefault();
    if (isSubmitting) return;
    setAddError('');
    if (newTransaction.mode === 'online') {
      const utrVal = (newTransaction.utrNumber || '').trim();
      if (!utrVal || utrVal.length < 12 || utrVal.length > 16) {
        setAddError('UTR number must be between 12 and 16 characters.');
        return;
      }
    }
    setIsSubmitting(true);
    try {
      const payload = {
        ...newTransaction,
        type: newTransaction.source,
        amount: parseFloat(newTransaction.amount),
      };
      if (payload.mode === 'cash') {
        payload.method = 'cash';
        delete payload.utrNumber;
      }
      const result = await addWalletTransaction(payload);
      if (result && result.success) {
        setIsAddModalOpen(false);
        setAddError('');
        setNewTransaction({
          source: 'client_payment',
          name: '',
          amount: '',
          date: new Date().toISOString().split('T')[0],
          mode: 'online',
          method: 'phonepe',
          utrNumber: '',
          description: '',
        });
        fetchTransactions();
      } else {
        setAddError(result?.message || 'Failed to add transaction. Please check your details (e.g. duplicate UTR).');
      }
    } catch (error) {
      console.error('Error adding transaction:', error);
      setAddError(error?.message || 'Failed to add transaction. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOpenEditModal = (transaction) => {
    const formattedDate = new Date(transaction.date).toISOString().split('T')[0];
    setEditingTransaction({
      ...transaction,
      date: formattedDate,
      utrNumber: transaction.utrNumber || '',
    });
  };

  const handleUpdateTransaction = async (e) => {
    e.preventDefault();
    if (editingTransaction.mode === 'online') {
      const utrVal = (editingTransaction.utrNumber || '').trim();
      if (!utrVal || utrVal.length < 12 || utrVal.length > 16) {
        alert('Error: UTR number must be between 12 and 16 characters.');
        return;
      }
    }
    try {
      const payload = {
        ...editingTransaction,
        type: editingTransaction.source,
        amount: parseFloat(editingTransaction.amount),
      };
      if (payload.mode === 'cash') {
        payload.method = 'cash';
        payload.utrNumber = '';
      }
      const result = await updateWalletTransaction(editingTransaction._id, payload);
      if (result.success) {
        setEditingTransaction(null);
        fetchTransactions();
      } else {
        alert(result.message || 'Failed to update transaction');
      }
    } catch (error) {
      console.error('Error updating transaction:', error);
      alert('Error updating transaction');
    }
  };



  const formatDate = (date) => {
    return new Date(date).toLocaleDateString('en-IN', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  };

  const formatMethod = (method) => {
    const methods = {
      phonepe: 'PhonePe',
      paytm: 'Paytm',
      google_pay: 'Google Pay',
      bank_transfer: 'Bank Transfer',
      cash: 'Cash',
    };
    return methods[method] || method;
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -20 }}
      transition={{ duration: 0.5 }}
      className="space-y-8"
    >
      {/* Header */}
      <section>
        <motion.div
          initial={{ opacity: 0, x: -20 }}
          animate={{ opacity: 1, x: 0 }}
          className="flex items-center justify-between"
        >
          <div>
            <h1 className="text-4xl font-extrabold text-gray-900 dark:text-white tracking-tight mb-2">
              Wallet
            </h1>
            <p className="text-gray-500 font-medium">
              Manage all your transactions and payments
            </p>
          </div>
          <div className="flex items-center gap-3">
            {/* Download CSV Dropdown Button */}
            <div className="relative">
              <button
                onClick={() => setIsDownloadDropdownOpen(prev => !prev)}
                className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white px-5 py-3 rounded-xl font-semibold shadow-lg shadow-emerald-500/20 hover:shadow-emerald-500/30 transition-all cursor-pointer"
              >
                <Download size={18} />
                <span>Download CSV</span>
                <ChevronDown size={16} className={`transition-transform duration-200 ${isDownloadDropdownOpen ? 'rotate-180' : ''}`} />
              </button>

              {isDownloadDropdownOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setIsDownloadDropdownOpen(false)}
                  />
                  <motion.div
                    initial={{ opacity: 0, y: 10, scale: 0.95 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 10, scale: 0.95 }}
                    className="absolute right-0 mt-2 w-64 rounded-2xl border border-gray-200 dark:border-white/10 shadow-2xl z-50 p-2 space-y-1 bg-white dark:bg-gray-900"
                  >
                    <button
                      onClick={() => {
                        downloadFilteredViewReport();
                        setIsDownloadDropdownOpen(false);
                      }}
                      className="w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-left text-sm font-semibold text-blue-600 dark:text-blue-400 bg-blue-50/70 dark:bg-blue-900/20 hover:bg-blue-100 dark:hover:bg-blue-900/40 transition-colors"
                    >
                      <Download size={16} className="text-blue-500" />
                      <span>
                        Filtered View CSV {selectedMonthFilter !== 'all' ? `(${selectedMonthFilter.split(' ')[0]})` : ''}
                      </span>
                    </button>

                    <button
                      onClick={() => {
                        downloadIncomeReport();
                        setIsDownloadDropdownOpen(false);
                      }}
                      className="w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-left text-sm font-medium text-gray-700 dark:text-gray-200 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 hover:text-emerald-600 transition-colors"
                    >
                      <IndianRupee size={16} className="text-emerald-500" />
                      <span>Total Income CSV</span>
                    </button>

                    <button
                      onClick={() => {
                        downloadExpenseReport();
                        setIsDownloadDropdownOpen(false);
                      }}
                      className="w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-left text-sm font-medium text-gray-700 dark:text-gray-200 hover:bg-rose-50 dark:hover:bg-rose-500/10 hover:text-rose-600 transition-colors"
                    >
                      <CreditCard size={16} className="text-rose-500" />
                      <span>Total Expense CSV</span>
                    </button>

                    <button
                      onClick={() => {
                        downloadPendingDuesReport();
                        setIsDownloadDropdownOpen(false);
                      }}
                      className="w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-left text-sm font-medium text-gray-700 dark:text-gray-200 hover:bg-amber-50 dark:hover:bg-amber-500/10 hover:text-amber-600 transition-colors"
                    >
                      <Wallet size={16} className="text-amber-500" />
                      <span>Pending Dues CSV</span>
                    </button>
                  </motion.div>
                </>
              )}
            </div>

            <button
              onClick={() => setIsAddModalOpen(true)}
              className="flex items-center gap-2 bg-gradient-to-r from-blue-600 to-indigo-600 text-white px-6 py-3 rounded-xl font-semibold shadow-lg shadow-blue-500/20 hover:shadow-blue-500/30 transition-all"
            >
              <Plus size={20} />
              Add Transaction
            </button>
          </div>
        </motion.div>
      </section>

      {/* Overview Grid */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Dynamic Trajectory Chart Card */}
        <div className="lg:col-span-2 glass rounded-3xl p-6 border border-gray-200/50 dark:border-white/5 shadow-xl flex flex-col justify-between">
          <div>
            <h3 className="text-gray-400 dark:text-gray-500 text-xs font-semibold uppercase tracking-wider mb-1">
              {activeChartConfig.title}
            </h3>
            <div className="flex items-baseline gap-2">
              <span className={`text-3xl font-extrabold ${activeChartConfig.valueColor}`}>
                ₹{activeChartConfig.value.toLocaleString('en-IN')}
              </span>
              <span className="text-xs font-medium text-gray-400">{activeChartConfig.label}</span>
            </div>
          </div>
          
          <div className="h-48 mt-6 min-w-0">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
              <AreaChart data={chartData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id={activeChartConfig.gradientId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={activeChartConfig.stopColor} stopOpacity={0.4}/>
                    <stop offset="95%" stopColor={activeChartConfig.stopColor} stopOpacity={0.0}/>
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(229, 231, 235, 0.1)" />
                <XAxis dataKey="date" stroke="#9ca3af" fontSize={10} tickLine={false} />
                <YAxis stroke="#9ca3af" fontSize={10} tickLine={false} axisLine={false} />
                <Tooltip
                  content={({ active, payload }) => {
                    if (active && payload && payload.length) {
                      const data = payload[0].payload;
                      return (
                        <div className="glass p-4 rounded-xl border border-gray-200 dark:border-white/10 shadow-2xl backdrop-blur-md text-left">
                          <p className="text-[10px] font-bold text-gray-400 dark:text-gray-500 uppercase tracking-widest mb-1">{data.date}</p>
                          <p className="text-sm font-extrabold text-gray-900 dark:text-white mb-0.5">
                            {activeChartConfig.title.split(' ')[0]}: ₹{data.balance.toLocaleString('en-IN')}
                          </p>
                          <p className="text-xs text-gray-500">
                            {data.fullName || data.name}: <span className={data.type === 'Income' ? 'text-emerald-500' : (data.type === 'Pending Due' ? 'text-amber-500' : 'text-rose-500')}>{data.type === 'Income' ? '+' : (data.type === 'Pending Due' ? '₹' : '-')}₹{data.amount}</span>
                          </p>
                        </div>
                      );
                    }
                    return null;
                  }}
                />
                <Area type="monotone" dataKey="balance" stroke={activeChartConfig.strokeColor} strokeWidth={2.5} fillOpacity={1} fill={`url(#${activeChartConfig.gradientId})`} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Quick Stats Stack */}
        <div className="space-y-6 flex flex-col justify-between">
          {/* Income Card */}
          <button 
            type="button"
            onClick={() => setFilterType('client_payment')}
            title="Click to view total income list"
            className="w-full text-left bg-transparent border-0 outline-none p-0 cursor-pointer block"
          >
            <div className={`glass rounded-3xl p-6 border transition-all duration-300 flex items-center justify-between hover:scale-[1.02] hover:shadow-2xl ${
              filterType === 'client_payment'
                ? 'border-emerald-500 shadow-emerald-500/20 ring-2 ring-emerald-500'
                : 'border-gray-200/50 dark:border-white/5 shadow-xl'
            }`}>
              <div className="space-y-1">
                <span className="text-gray-400 dark:text-gray-500 text-xs font-semibold uppercase tracking-wider block">
                  {isAllTime ? 'Total Income' : `Total Income (${effectiveMonth})`}
                </span>
                <span className="text-2xl font-extrabold text-emerald-600 dark:text-emerald-400 block">
                  ₹{(displayedIncome || 0).toLocaleString('en-IN')}
                </span>
                <div className="text-[11px] font-medium text-gray-500 dark:text-gray-400 flex items-center gap-2 pt-0.5">
                  {!isAllTime ? (
                    <>
                      <span>For: <strong className="text-emerald-500">{effectiveMonth}</strong></span>
                      <span>•</span>
                      <span>All-time: <strong>₹{(totalIncome || 0).toLocaleString('en-IN')}</strong></span>
                    </>
                  ) : (
                    <span>Monthly ({activeIncomeMonth.split(' ')[0]}): <strong className="text-emerald-500">₹{(monthlyIncome || 0).toLocaleString('en-IN')}</strong></span>
                  )}
                </div>
              </div>
              <div className="w-12 h-12 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 flex items-center justify-center">
                <IndianRupee className="text-white" size={24} />
              </div>
            </div>
          </button>

          {/* Expense Card */}
          <button 
            type="button"
            onClick={() => setFilterType('expense')}
            title="Click to view total expense list"
            className="w-full text-left bg-transparent border-0 outline-none p-0 cursor-pointer block"
          >
            <div className={`glass rounded-3xl p-6 border transition-all duration-300 flex items-center justify-between hover:scale-[1.02] hover:shadow-2xl ${
              filterType === 'expense' || filterType === 'salary' || filterType === 'other_expenses'
                ? 'border-rose-500 shadow-rose-500/20 ring-2 ring-rose-500'
                : 'border-gray-200/50 dark:border-white/5 shadow-xl'
            }`}>
              <div className="space-y-1">
                <span className="text-gray-400 dark:text-gray-500 text-xs font-semibold uppercase tracking-wider block">
                  {isAllTime ? 'Total Expense' : `Total Expense (${effectiveMonth})`}
                </span>
                <span className="text-2xl font-extrabold text-rose-600 block">
                  ₹{(displayedExpense || 0).toLocaleString('en-IN')}
                </span>
                <div className="text-[11px] font-medium text-gray-500 dark:text-gray-400 flex items-center gap-2 pt-0.5">
                  <span>Salary: <strong className="text-rose-500">₹{(displayedSalaryExpense || 0).toLocaleString('en-IN')}</strong></span>
                  <span>•</span>
                  <span>Other: <strong className="text-rose-500">₹{(displayedOtherExpense || 0).toLocaleString('en-IN')}</strong></span>
                  {!isAllTime && (
                    <>
                      <span>•</span>
                      <span>All-time: <strong>₹{(totalExpense || 0).toLocaleString('en-IN')}</strong></span>
                    </>
                  )}
                </div>
              </div>
              <div className="w-12 h-12 rounded-xl bg-gradient-to-r from-rose-500 to-orange-500 flex items-center justify-center">
                <CreditCard className="text-white" size={24} />
              </div>
            </div>
          </button>

          {/* Pending Dues Card */}
          <button 
            type="button"
            onClick={() => setFilterType('pending_dues')}
            title="Click to view pending dues client list"
            className="w-full text-left bg-transparent border-0 outline-none p-0 cursor-pointer block"
          >
            <div className={`glass rounded-3xl p-6 border transition-all duration-300 flex items-center justify-between hover:scale-[1.02] hover:shadow-2xl ${
              filterType === 'pending_dues'
                ? 'border-amber-500 shadow-amber-500/20 ring-2 ring-amber-500'
                : 'border-gray-200/50 dark:border-white/5 shadow-xl'
            }`}>
              <div className="space-y-1">
                <span className="text-gray-400 dark:text-gray-500 text-xs font-semibold uppercase tracking-wider block">
                  {isAllTime ? 'Pending Dues' : `Pending Dues (${effectiveMonth})`}
                </span>
                <span className="text-2xl font-extrabold text-amber-600 dark:text-amber-400 block">
                  ₹{(displayedPendingDues || 0).toLocaleString('en-IN')}
                </span>
                <div className="text-[11px] font-medium text-gray-500 dark:text-gray-400 flex items-center gap-2 pt-0.5">
                  {!isAllTime ? (
                    <>
                      <span>For: <strong className="text-amber-500">{effectiveMonth}</strong></span>
                      <span>•</span>
                      <span>All-time: <strong>₹{(pendingDues || 0).toLocaleString('en-IN')}</strong></span>
                    </>
                  ) : (
                    <span>All-time pending client dues</span>
                  )}
                </div>
              </div>
              <div className="w-12 h-12 rounded-xl bg-gradient-to-r from-amber-500 to-yellow-500 flex items-center justify-center">
                <Wallet className="text-white" size={24} />
              </div>
            </div>
          </button>
        </div>
      </section>

      {/* Income Breakdown Section (Displayed when Total Income is active) */}
      <AnimatePresence>
        {filterType === 'client_payment' && (
          <motion.section
            initial={{ opacity: 0, y: -15, height: 0 }}
            animate={{ opacity: 1, y: 0, height: 'auto' }}
            exit={{ opacity: 0, y: -15, height: 0 }}
            transition={{ duration: 0.3 }}
            className="overflow-hidden space-y-4"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-emerald-50/60 dark:bg-emerald-950/20 p-4 rounded-2xl border border-emerald-200/60 dark:border-emerald-900/30">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                  <PieChart size={20} />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-gray-900 dark:text-white">Income Breakdown & Analysis</h3>
                  <p className="text-xs text-gray-500 dark:text-gray-400">Overview of all client payments and revenue streams</p>
                </div>
              </div>

              {/* Month Selector for Monthly Income */}
              <div className="flex items-center gap-2 bg-white dark:bg-gray-800 px-3 py-1.5 rounded-xl border border-gray-200 dark:border-white/10 shadow-sm self-start sm:self-auto">
                <Calendar size={15} className="text-emerald-500" />
                <span className="text-xs font-semibold text-gray-600 dark:text-gray-300">Active Month:</span>
                <select
                  value={selectedMonthFilter}
                  onChange={(e) => handleMonthChange(e.target.value)}
                  className="bg-transparent text-xs font-bold text-gray-900 dark:text-white border-0 outline-none cursor-pointer pr-1"
                >
                  <option value="all" className="bg-white dark:bg-gray-800 text-gray-900 dark:text-white">
                    All Months (All Time)
                  </option>
                  {availableIncomeMonths.map((m) => (
                    <option key={m} value={m} className="bg-white dark:bg-gray-800 text-gray-900 dark:text-white">
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {/* 1. Overall Total Income */}
              <div 
                onClick={() => {
                  setFilterType('client_payment');
                  handleMonthChange('all');
                }}
                className={`text-left p-5 rounded-2xl glass border cursor-pointer transition-all duration-300 hover:scale-[1.01] hover:shadow-lg flex flex-col justify-between ${
                  isAllTime
                    ? 'border-emerald-500 ring-2 ring-emerald-500/30 bg-emerald-500/5'
                    : 'border-emerald-500/40 bg-emerald-500/5'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                      Total Income (All Time)
                    </span>
                    <div className="p-2 rounded-xl bg-emerald-100 dark:bg-emerald-900/30 text-emerald-600 dark:text-emerald-400">
                      <IndianRupee size={18} />
                    </div>
                  </div>
                  <div className="text-2xl font-extrabold text-emerald-600 dark:text-emerald-400 mb-1">
                    ₹{(totalIncome || 0).toLocaleString('en-IN')}
                  </div>
                </div>
                <div className="flex items-center justify-between text-xs pt-2 border-t border-gray-100 dark:border-white/5 text-gray-500 mt-2">
                  <span>All-time total collections</span>
                  <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">View All</span>
                </div>
              </div>

              {/* 2. Monthly Income with Month Selector */}
              <div 
                onClick={() => {
                  setFilterType('client_payment');
                  handleMonthChange(activeIncomeMonth);
                }}
                className={`text-left p-5 rounded-2xl glass border cursor-pointer transition-all duration-300 hover:scale-[1.01] hover:shadow-lg flex flex-col justify-between ${
                  !isAllTime && selectedMonthFilter.toLowerCase() === activeIncomeMonth.toLowerCase()
                    ? 'border-teal-500 ring-2 ring-teal-500/30 bg-teal-500/10 shadow-md'
                    : 'border-teal-500/60 bg-teal-500/5'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between mb-3 gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                      Monthly Income
                    </span>
                    <div className="flex items-center gap-1 bg-teal-50 dark:bg-teal-900/30 px-2 py-1 rounded-lg border border-teal-200/60 dark:border-teal-800/40" onClick={(e) => e.stopPropagation()}>
                      <Calendar size={13} className="text-teal-600 dark:text-teal-400" />
                      <select
                        value={selectedMonthFilter}
                        onChange={(e) => handleMonthChange(e.target.value)}
                        className="bg-transparent text-[11px] font-bold text-teal-700 dark:text-teal-300 border-0 outline-none cursor-pointer"
                      >
                        <option value="all" className="bg-white dark:bg-gray-800 text-gray-900 dark:text-white">
                          All Months
                        </option>
                        {availableIncomeMonths.map((m) => (
                          <option key={m} value={m} className="bg-white dark:bg-gray-800 text-gray-900 dark:text-white">
                            {m}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="text-2xl font-extrabold text-teal-600 dark:text-teal-400 mb-1">
                    ₹{(monthlyIncome || 0).toLocaleString('en-IN')}
                  </div>
                </div>
                <div className="flex items-center justify-between text-xs pt-2 border-t border-gray-100 dark:border-white/5 text-gray-500 mt-2">
                  <span>For: <strong className="text-gray-700 dark:text-gray-300">{activeIncomeMonth}</strong></span>
                  <span className="text-[11px] font-semibold text-teal-600 dark:text-teal-400">Filter Table</span>
                </div>
              </div>

              {/* 3. Monthly Salary Paid (To Deduct) */}
              <div 
                onClick={() => {
                  setFilterType('salary');
                  handleMonthChange(activeIncomeMonth);
                }}
                className="text-left p-5 rounded-2xl glass border border-rose-500/40 bg-rose-500/5 flex flex-col justify-between cursor-pointer hover:scale-[1.01] hover:shadow-lg transition-all"
              >
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                      Salary Paid ({activeIncomeMonth.split(' ')[0]})
                    </span>
                    <div className="p-2 rounded-xl bg-rose-100 dark:bg-rose-900/30 text-rose-600 dark:text-rose-400">
                      <Users size={18} />
                    </div>
                  </div>
                  <div className="text-2xl font-extrabold text-rose-600 dark:text-rose-400 mb-1">
                    ₹{(salaryForIncomeMonth || 0).toLocaleString('en-IN')}
                  </div>
                </div>
                <div className="flex items-center justify-between text-xs pt-2 border-t border-gray-100 dark:border-white/5 text-gray-500 mt-2">
                  <span>Deduction:</span>
                  <span className="font-bold text-rose-500">Paid Staff Salary</span>
                </div>
              </div>

              {/* 4. Net Monthly Revenue Generated */}
              <div 
                onClick={() => {
                  setFilterType('all');
                  handleMonthChange(activeIncomeMonth);
                }}
                className={`text-left p-5 rounded-2xl glass border flex flex-col justify-between cursor-pointer hover:scale-[1.01] hover:shadow-lg transition-all ${
                  monthlyNetRevenue >= 0
                    ? 'border-blue-500/70 ring-2 ring-blue-500/20 bg-blue-500/5'
                    : 'border-amber-500/70 ring-2 ring-amber-500/20 bg-amber-500/5'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                      Net Monthly Revenue
                    </span>
                    <div className={`p-2 rounded-xl ${
                      monthlyNetRevenue >= 0 ? 'bg-blue-100 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400' : 'bg-amber-100 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400'
                    }`}>
                      <Receipt size={18} />
                    </div>
                  </div>
                  <div className={`text-2xl font-black mb-1 ${
                    monthlyNetRevenue >= 0 ? 'text-blue-600 dark:text-blue-400' : 'text-amber-600 dark:text-amber-400'
                  }`}>
                    ₹{(monthlyNetRevenue || 0).toLocaleString('en-IN')}
                  </div>
                </div>
                <div className="flex items-center justify-between text-xs pt-2 border-t border-gray-100 dark:border-white/5 text-gray-500 mt-2">
                  <span>Formula:</span>
                  <span className="font-bold text-gray-700 dark:text-gray-300">Income - Salary</span>
                </div>
              </div>
            </div>

            {/* Online, Cash & Cheque Payment Modes Breakdown */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
              {/* Online Payments */}
              <div 
                onClick={() => {
                  setFilterType('client_payment');
                  handleMonthChange(activeIncomeMonth);
                }}
                className="text-left p-4 rounded-2xl glass border border-gray-200/70 dark:border-white/10 flex items-center justify-between cursor-pointer hover:border-blue-400 hover:shadow-md transition-all"
              >
                <div className="flex items-center gap-3">
                  <div className="p-2.5 rounded-xl bg-blue-100 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400">
                    <CreditCard size={20} />
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400 block">Online (Total)</span>
                    <span className="text-lg font-bold text-blue-600 dark:text-blue-400">₹{(totalOnlineIncome || 0).toLocaleString('en-IN')}</span>
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-[10px] font-bold text-gray-400 uppercase block">Monthly ({activeIncomeMonth.split(' ')[0]})</span>
                  <span className="text-sm font-extrabold text-blue-600 dark:text-blue-400">₹{(monthlyOnlineIncome || 0).toLocaleString('en-IN')}</span>
                </div>
              </div>

              {/* Cash Payments */}
              <div 
                onClick={() => {
                  setFilterType('client_payment');
                  handleMonthChange(activeIncomeMonth);
                }}
                className="text-left p-4 rounded-2xl glass border border-gray-200/70 dark:border-white/10 flex items-center justify-between cursor-pointer hover:border-emerald-400 hover:shadow-md transition-all"
              >
                <div className="flex items-center gap-3">
                  <div className="p-2.5 rounded-xl bg-emerald-100 dark:bg-emerald-900/30 text-emerald-600 dark:text-emerald-400">
                    <Wallet size={20} />
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400 block">Cash (Total)</span>
                    <span className="text-lg font-bold text-emerald-700 dark:text-emerald-300">₹{(totalCashIncome || 0).toLocaleString('en-IN')}</span>
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-[10px] font-bold text-gray-400 uppercase block">Monthly ({activeIncomeMonth.split(' ')[0]})</span>
                  <span className="text-sm font-extrabold text-emerald-700 dark:text-emerald-300">₹{(monthlyCashIncome || 0).toLocaleString('en-IN')}</span>
                </div>
              </div>

              {/* Cheque Payments */}
              <div 
                onClick={() => {
                  setFilterType('client_payment');
                  handleMonthChange(activeIncomeMonth);
                }}
                className="text-left p-4 rounded-2xl glass border border-gray-200/70 dark:border-white/10 flex items-center justify-between cursor-pointer hover:border-purple-400 hover:shadow-md transition-all"
              >
                <div className="flex items-center gap-3">
                  <div className="p-2.5 rounded-xl bg-purple-100 dark:bg-purple-900/30 text-purple-600 dark:text-purple-400">
                    <FileText size={20} />
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400 block">Cheque (Total)</span>
                    <span className="text-lg font-bold text-purple-600 dark:text-purple-400">₹{(totalChequeIncome || 0).toLocaleString('en-IN')}</span>
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-[10px] font-bold text-gray-400 uppercase block">Monthly ({activeIncomeMonth.split(' ')[0]})</span>
                  <span className="text-sm font-extrabold text-purple-600 dark:text-purple-400">₹{(monthlyChequeIncome || 0).toLocaleString('en-IN')}</span>
                </div>
              </div>
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      {/* Expense Breakdown Section (Displayed when Expense, Salary or Other Expenses is active) */}
      <AnimatePresence>
        {(filterType === 'expense' || filterType === 'salary' || filterType === 'other_expenses') && (
          <motion.section
            initial={{ opacity: 0, y: -15, height: 0 }}
            animate={{ opacity: 1, y: 0, height: 'auto' }}
            exit={{ opacity: 0, y: -15, height: 0 }}
            transition={{ duration: 0.3 }}
            className="overflow-hidden space-y-4"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-rose-50/60 dark:bg-rose-950/20 p-4 rounded-2xl border border-rose-200/60 dark:border-rose-900/30">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400">
                  <PieChart size={20} />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-gray-900 dark:text-white">Expense Breakdown & Analysis</h3>
                  <p className="text-xs text-gray-500 dark:text-gray-400">Overview of all business expenditures, salaries and monthly payouts</p>
                </div>
              </div>

              {/* Month Selector for Monthly Expenses */}
              <div className="flex items-center gap-2 bg-white dark:bg-gray-800 px-3 py-1.5 rounded-xl border border-gray-200 dark:border-white/10 shadow-sm self-start sm:self-auto">
                <Calendar size={15} className="text-rose-500" />
                <span className="text-xs font-semibold text-gray-600 dark:text-gray-300">Active Month:</span>
                <select
                  value={selectedMonthFilter}
                  onChange={(e) => handleMonthChange(e.target.value)}
                  className="bg-transparent text-xs font-bold text-gray-900 dark:text-white border-0 outline-none cursor-pointer pr-1"
                >
                  <option value="all" className="bg-white dark:bg-gray-800 text-gray-900 dark:text-white">
                    All Months (All Time)
                  </option>
                  {availableExpenseMonths.map((m) => (
                    <option key={m} value={m} className="bg-white dark:bg-gray-800 text-gray-900 dark:text-white">
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {/* 1. Total Combined Expense Card */}
              <button
                type="button"
                onClick={() => {
                  setFilterType('expense');
                  handleMonthChange('all');
                }}
                className={`text-left p-5 rounded-2xl glass border transition-all duration-300 hover:scale-[1.01] hover:shadow-lg flex flex-col justify-between cursor-pointer ${
                  filterType === 'expense' && isAllTime
                    ? 'border-rose-500 ring-2 ring-rose-500/30 bg-rose-500/5'
                    : 'border-gray-200/70 dark:border-white/10'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                      Total Expense (All Time)
                    </span>
                    <div className="p-2 rounded-xl bg-rose-100 dark:bg-rose-900/30 text-rose-600 dark:text-rose-400">
                      <CreditCard size={18} />
                    </div>
                  </div>
                  <div className="text-2xl font-extrabold text-gray-900 dark:text-white mb-1">
                    ₹{(totalExpense || 0).toLocaleString('en-IN')}
                  </div>
                </div>
                <div className="flex items-center justify-between text-xs pt-2 border-t border-gray-100 dark:border-white/5 text-gray-500 mt-2">
                  <span>Monthly ({activeExpenseMonth.split(' ')[0]}):</span>
                  <span className="font-bold text-rose-600 dark:text-rose-400">₹{(monthlyTotalExpense || 0).toLocaleString('en-IN')}</span>
                </div>
              </button>

              {/* 2. Overall Salary Expense Card */}
              <button
                type="button"
                onClick={() => {
                  setFilterType('salary');
                  handleMonthChange('all');
                }}
                className={`text-left p-5 rounded-2xl glass border transition-all duration-300 hover:scale-[1.01] hover:shadow-lg flex flex-col justify-between cursor-pointer ${
                  filterType === 'salary' && isAllTime
                    ? 'border-indigo-500 ring-2 ring-indigo-500/30 bg-indigo-500/5'
                    : 'border-gray-200/70 dark:border-white/10'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                      Overall Salary Expense
                    </span>
                    <div className="p-2 rounded-xl bg-indigo-100 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400">
                      <Users size={18} />
                    </div>
                  </div>
                  <div className="text-2xl font-extrabold text-indigo-600 dark:text-indigo-400 mb-1">
                    ₹{(totalSalaryExpense || 0).toLocaleString('en-IN')}
                  </div>
                </div>
                <div className="flex items-center justify-between text-xs pt-2 border-t border-gray-100 dark:border-white/5 text-gray-500 mt-2">
                  <span>All-time cumulative salary</span>
                  <span className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">View All</span>
                </div>
              </button>

              {/* 3. Monthly Salary Expense Card (With Month Selector) */}
              <div
                onClick={() => {
                  setFilterType('salary');
                  handleMonthChange(activeExpenseMonth);
                }}
                className={`text-left p-5 rounded-2xl glass border transition-all duration-300 hover:scale-[1.01] hover:shadow-lg flex flex-col justify-between cursor-pointer ${
                  filterType === 'salary' && !isAllTime && selectedMonthFilter.toLowerCase() === activeExpenseMonth.toLowerCase()
                    ? 'border-blue-500 ring-2 ring-blue-500/30 bg-blue-500/10 shadow-md'
                    : 'border-gray-200/70 dark:border-white/10'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between mb-3 gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                      Monthly Salary
                    </span>
                    <div className="flex items-center gap-1 bg-blue-50 dark:bg-blue-900/30 px-2 py-1 rounded-lg border border-blue-200/60 dark:border-blue-800/40" onClick={(e) => e.stopPropagation()}>
                      <Calendar size={13} className="text-blue-600 dark:text-blue-400" />
                      <select
                        value={selectedMonthFilter}
                        onChange={(e) => handleMonthChange(e.target.value)}
                        className="bg-transparent text-[11px] font-bold text-blue-700 dark:text-blue-300 border-0 outline-none cursor-pointer"
                      >
                        <option value="all" className="bg-white dark:bg-gray-800 text-gray-900 dark:text-white">
                          All Months
                        </option>
                        {availableExpenseMonths.map((m) => (
                          <option key={m} value={m} className="bg-white dark:bg-gray-800 text-gray-900 dark:text-white">
                            {m}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="text-2xl font-extrabold text-blue-600 dark:text-blue-400 mb-1">
                    ₹{(monthlySalaryExpense || 0).toLocaleString('en-IN')}
                  </div>
                </div>
                <div className="flex items-center justify-between text-xs pt-2 border-t border-gray-100 dark:border-white/5 text-gray-500 mt-2">
                  <span>For: <strong className="text-gray-700 dark:text-gray-300">{activeExpenseMonth}</strong></span>
                  <span className="text-[11px] font-semibold text-blue-600 dark:text-blue-400">Filter Table</span>
                </div>
              </div>

              {/* 4. Other Expenses Card */}
              <button
                type="button"
                onClick={() => {
                  setFilterType('other_expenses');
                  handleMonthChange(activeExpenseMonth);
                }}
                className={`text-left p-5 rounded-2xl glass border transition-all duration-300 hover:scale-[1.01] hover:shadow-lg flex flex-col justify-between cursor-pointer ${
                  filterType === 'other_expenses'
                    ? 'border-amber-500 ring-2 ring-amber-500/30 bg-amber-500/5'
                    : 'border-gray-200/70 dark:border-white/10'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                      Other Expenses
                    </span>
                    <div className="p-2 rounded-xl bg-amber-100 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400">
                      <Receipt size={18} />
                    </div>
                  </div>
                  <div className="text-2xl font-extrabold text-amber-600 dark:text-amber-400 mb-1">
                    ₹{(totalOtherExpense || 0).toLocaleString('en-IN')}
                  </div>
                </div>
                <div className="flex items-center justify-between text-xs pt-2 border-t border-gray-100 dark:border-white/5 text-gray-500 mt-2">
                  <span>Monthly ({activeExpenseMonth.split(' ')[0]}):</span>
                  <span className="font-bold text-amber-600 dark:text-amber-400">₹{(monthlyOtherExpense || 0).toLocaleString('en-IN')}</span>
                </div>
              </button>
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      {/* Filters Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Filter size={20} className="text-gray-500" />
          <div className="flex flex-wrap gap-2">
            {[
              { id: 'all', label: 'All' },
              { id: 'client_payment', label: 'Total Income' },
              { id: 'expense', label: 'Total Expense' },
              { id: 'salary', label: 'Salary' },
              { id: 'other_expenses', label: 'Other Expenses' },
              { id: 'pending_dues', label: 'Pending Dues' }
            ].map((item) => (
              <button
                key={item.id}
                onClick={() => setFilterType(item.id)}
                className={`px-4 py-2 rounded-xl font-medium transition-all ${
                  filterType === item.id
                    ? 'bg-blue-600 text-white font-bold shadow-md shadow-blue-500/20'
                    : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-white/5'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {/* Month Filter Selector for all tabs */}
        <div className="flex items-center gap-2 self-start md:self-auto">
          <div className="flex items-center gap-2 bg-white dark:bg-gray-800/90 px-3.5 py-2 rounded-xl border border-gray-200 dark:border-white/10 shadow-sm">
            <Calendar size={16} className="text-blue-500" />
            <span className="text-xs font-semibold text-gray-500 dark:text-gray-400">Month:</span>
            <select
              value={selectedMonthFilter}
              onChange={(e) => handleMonthChange(e.target.value)}
              className="bg-transparent text-xs font-bold text-gray-900 dark:text-white border-0 outline-none cursor-pointer pr-1"
            >
              <option value="all" className="bg-white dark:bg-gray-800 text-gray-900 dark:text-white">
                All Months (All Time)
              </option>
              {availableAllMonths.map((m) => (
                <option key={m} value={m} className="bg-white dark:bg-gray-800 text-gray-900 dark:text-white">
                  {m}
                </option>
              ))}
            </select>
          </div>
          {!isAllTime && (
            <button
              onClick={() => handleMonthChange('all')}
              className="text-xs font-semibold text-blue-600 hover:text-blue-700 dark:text-blue-400 px-2.5 py-1.5 rounded-lg hover:bg-blue-50 dark:hover:bg-blue-900/20 transition-colors"
              title="Clear month filter to see all months"
            >
              Show All Months
            </button>
          )}
        </div>
      </div>

      {/* Transactions List */}
      <section className="glass rounded-2xl overflow-hidden border border-gray-200/50 dark:border-white/10 shadow-xl">
        {/* Table summary sub-header for active filter */}
        <div className="px-6 py-3.5 bg-gray-50/80 dark:bg-white/[0.03] border-b border-gray-200 dark:border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-gray-500 dark:text-gray-400">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-gray-800 dark:text-gray-200">
              {filterType === 'pending_dues'
                ? `${(isAllTime ? pendingClientsList : filteredPendingClientsList).length} ${(isAllTime ? pendingClientsList : filteredPendingClientsList).length === 1 ? 'Client' : 'Clients'}`
                : `${filteredTransactions.length} ${filteredTransactions.length === 1 ? 'Transaction' : 'Transactions'}`
              }
            </span>
            <span>•</span>
            {!isAllTime ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400 font-semibold">
                <Calendar size={12} />
                {selectedMonthFilter}
              </span>
            ) : (
              <span className="text-gray-600 dark:text-gray-400">All Months</span>
            )}
          </div>
          {!isAllTime && (
            <button
              onClick={() => handleMonthChange('all')}
              className="text-blue-600 hover:text-blue-700 dark:text-blue-400 hover:underline font-semibold text-xs cursor-pointer"
            >
              Reset to All Months
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          {filterType === 'pending_dues' ? (
            <table className="w-full">
              <thead className="bg-gray-50 dark:bg-white/5">
                <tr>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-700 dark:text-gray-300">Client Name</th>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-700 dark:text-gray-300">Phone Number</th>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-700 dark:text-gray-300">Email</th>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-700 dark:text-gray-300">Client Type</th>
                  <th className="px-6 py-4 text-right text-sm font-semibold text-gray-700 dark:text-gray-300">Total Price</th>
                  <th className="px-6 py-4 text-right text-sm font-semibold text-gray-700 dark:text-gray-300">Paid Amount</th>
                  <th className="px-6 py-4 text-right text-sm font-semibold text-gray-700 dark:text-gray-300">Pending Dues</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-white/10">
                {loading ? (
                  <tr>
                    <td colSpan={7} className="px-6 py-12 text-center text-gray-500">Loading pending dues...</td>
                  </tr>
                ) : (isAllTime ? pendingClientsList : filteredPendingClientsList).length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-6 py-12 text-center text-gray-500">
                      No pending dues found {!isAllTime ? `for ${selectedMonthFilter}` : ''}
                    </td>
                  </tr>
                ) : (
                  (isAllTime ? pendingClientsList : filteredPendingClientsList).map((client) => (
                    <tr key={client._id} className="hover:bg-gray-50 dark:hover:bg-white/5 transition-colors">
                      <td className="px-6 py-4 font-semibold text-gray-900 dark:text-white">{client.name}</td>
                      <td className="px-6 py-4 text-gray-700 dark:text-gray-300">{client.phone || '-'}</td>
                      <td className="px-6 py-4 text-gray-700 dark:text-gray-300">{client.email || '-'}</td>
                      <td className="px-6 py-4">
                        <span className={`px-3 py-1 rounded-full text-xs font-semibold ${
                          client.type === 'New Client'
                            ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400'
                            : 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400'
                        }`}>
                          {client.type}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-right font-bold text-gray-900 dark:text-white">₹{client.totalAmount.toLocaleString('en-IN')}</td>
                      <td className="px-6 py-4 text-right font-bold text-emerald-600">₹{client.paidAmount.toLocaleString('en-IN')}</td>
                      <td className="px-6 py-4 text-right font-extrabold text-rose-600">₹{client.pendingAmount.toLocaleString('en-IN')}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full">
              <thead className="bg-gray-50 dark:bg-white/5">
                <tr>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-700 dark:text-gray-300">Name</th>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-700 dark:text-gray-300">Type</th>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-700 dark:text-gray-300">Amount</th>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-700 dark:text-gray-300">Date</th>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-700 dark:text-gray-300">Mode</th>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-700 dark:text-gray-300">Method</th>
                  <th className="px-6 py-4 text-left text-sm font-semibold text-gray-700 dark:text-gray-300">UTR</th>
                  <th className="px-6 py-4 text-right text-sm font-semibold text-gray-700 dark:text-gray-300">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-white/10">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="px-6 py-12 text-center text-gray-500">Loading transactions...</td>
                  </tr>
                ) : filteredTransactions.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-6 py-12 text-center text-gray-500">
                      <div className="text-sm font-medium">
                        No transactions found {selectedMonthFilter !== 'all' ? `for ${selectedMonthFilter}` : ''}
                      </div>
                      {selectedMonthFilter !== 'all' && (
                        <button
                          onClick={() => handleMonthChange('all')}
                          className="mt-2 text-xs font-semibold text-blue-600 hover:text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
                        >
                          View All Months
                        </button>
                      )}
                    </td>
                  </tr>
                ) : (
                  filteredTransactions.map((transaction, idx) => (
                    <tr key={transaction._id || `tx_${idx}`} className="hover:bg-gray-50 dark:hover:bg-white/5 transition-colors">
                      <td className="px-6 py-4">
                        <div className="font-semibold text-gray-900 dark:text-white">{transaction.name}</div>
                        {transaction.description && (
                          <div className="text-sm text-gray-500">{transaction.description}</div>
                        )}
                      </td>
                      <td className="px-6 py-4">
                        <span className={`px-3 py-1 rounded-full text-xs font-semibold ${
                          transaction.source === 'client_payment'
                            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400'
                            : 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400'
                        }`}>
                          {transaction.source === 'client_payment'
                            ? 'Income'
                            : transaction.source === 'salary'
                            ? 'Salary Expense'
                            : 'Other Expense'}
                        </span>
                      </td>
                      <td className="px-6 py-4">
                        <span className={`font-bold ${
                          transaction.source === 'client_payment' ? 'text-emerald-600' : 'text-rose-600'
                        }`}>
                          {transaction.source === 'client_payment' ? '+' : '-'}₹{transaction.amount.toLocaleString('en-IN')}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-gray-700 dark:text-gray-300">{formatDate(transaction.date)}</td>
                      <td className="px-6 py-4"><span className="capitalize text-gray-700 dark:text-gray-300">{transaction.mode}</span></td>
                      <td className="px-6 py-4 text-gray-700 dark:text-gray-300">{formatMethod(transaction.method)}</td>
                      <td className="px-6 py-4 text-gray-500 font-mono">{transaction.utrNumber || '-'}</td>
                      <td className="px-6 py-4 text-right">
                        <div className="flex justify-end gap-2">
                          <button
                            onClick={() => handleOpenEditModal(transaction)}
                            className="p-2 text-blue-600 hover:bg-blue-50 dark:text-blue-450 dark:hover:bg-white/10 rounded-lg transition-colors cursor-pointer"
                            title="Edit Transaction"
                          >
                            <Edit2 size={16} />
                          </button>
                          <button
                            onClick={() => handleDeleteTransaction(transaction._id)}
                            className="p-2 text-rose-600 hover:bg-rose-50 dark:text-rose-455 dark:hover:bg-white/10 rounded-lg transition-colors cursor-pointer"
                            title="Delete Transaction"
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {/* Add Transaction Modal */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/50 backdrop-blur-sm"
            onClick={() => setIsAddModalOpen(false)}
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="relative glass p-6 sm:p-8 rounded-2xl max-w-md w-full mx-auto max-h-[90vh] flex flex-col shadow-2xl overflow-hidden"
          >
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-4 shrink-0">
              Add Transaction
            </h2>
            <form onSubmit={handleAddTransaction} className="flex-1 flex flex-col min-h-0">
              {addError && (
                <div className="mb-3 px-4 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold shrink-0">
                  {addError}
                </div>
              )}
              <div className="space-y-4 overflow-y-auto pr-1 flex-1 mb-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    Type
                  </label>
                  <select
                    value={newTransaction.source}
                    onChange={(e) => setNewTransaction({ ...newTransaction, source: e.target.value })}
                    className="w-full px-4 py-3 rounded-xl bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-900 dark:text-white"
                  >
                    <option value="client_payment" className="text-gray-900 dark:bg-gray-800 dark:text-white">Client Payment</option>
                    <option value="salary" className="text-gray-900 dark:bg-gray-800 dark:text-white">Salary Payment</option>
                    <option value="other_expenses" className="text-gray-900 dark:bg-gray-800 dark:text-white">Other Expenses</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    {newTransaction.source === 'other_expenses' ? 'Expense Name / Payee' : 'Name'}
                  </label>
                  <input
                    type="text"
                    required
                    value={newTransaction.name}
                    onChange={(e) => setNewTransaction({ ...newTransaction, name: e.target.value })}
                    className="w-full px-4 py-3 rounded-xl bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-900 dark:text-white"
                    placeholder={newTransaction.source === 'other_expenses' ? 'e.g., Office Rent, Internet' : 'e.g., John Doe'}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    Amount
                  </label>
                  <input
                    type="number"
                    required
                    value={newTransaction.amount}
                    onChange={(e) => setNewTransaction({ ...newTransaction, amount: e.target.value })}
                    className="w-full px-4 py-3 rounded-xl bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-900 dark:text-white"
                    placeholder="0"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    Date
                  </label>
                  <input
                    type="date"
                    required
                    value={newTransaction.date}
                    onChange={(e) => setNewTransaction({ ...newTransaction, date: e.target.value })}
                    className="w-full px-4 py-3 rounded-xl bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    Mode
                  </label>
                  <select
                    value={newTransaction.mode}
                    onChange={(e) => setNewTransaction({ ...newTransaction, mode: e.target.value })}
                    className="w-full px-4 py-3 rounded-xl bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-900 dark:text-white"
                  >
                    <option value="online" className="text-gray-900 dark:bg-gray-800 dark:text-white">Online</option>
                    <option value="cash" className="text-gray-900 dark:bg-gray-800 dark:text-white">Cash</option>
                    <option value="cheque" className="text-gray-900 dark:bg-gray-800 dark:text-white">Cheque</option>
                  </select>
                </div>
                {newTransaction.mode === 'online' && (
                  <>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                        Method
                      </label>
                      <select
                        value={newTransaction.method}
                        onChange={(e) => setNewTransaction({ ...newTransaction, method: e.target.value })}
                        className="w-full px-4 py-3 rounded-xl bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-900 dark:text-white"
                      >
                        <option value="phonepe" className="text-gray-900 dark:bg-gray-800 dark:text-white">PhonePe</option>
                        <option value="paytm" className="text-gray-900 dark:bg-gray-800 dark:text-white">Paytm</option>
                        <option value="google_pay" className="text-gray-900 dark:bg-gray-800 dark:text-white">Google Pay</option>
                        <option value="bank_transfer" className="text-gray-900 dark:bg-gray-800 dark:text-white">Bank Transfer</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                        UTR Number
                      </label>
                      <input
                        type="text"
                        value={newTransaction.utrNumber}
                        onChange={(e) => setNewTransaction({ ...newTransaction, utrNumber: e.target.value })}
                        className={`w-full px-4 py-3 rounded-xl bg-white dark:bg-white/5 border text-gray-900 dark:text-white ${
                          showUtrError ? 'border-red-500 focus:border-red-500 focus:ring-red-500' : 'border-gray-200 dark:border-white/10'
                        }`}
                        placeholder="e.g., 123456789012"
                      />
                      {showUtrError && (
                        <p className="text-[11px] text-red-500 font-semibold mt-1">
                          UTR number must be between 12 and 16 characters. (Current length: {utrTrimmed.length})
                        </p>
                      )}
                    </div>
                  </>
                )}
                {newTransaction.mode === 'cheque' && (
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                      Cheque Number / Reference
                    </label>
                    <input
                      type="text"
                      value={newTransaction.utrNumber}
                      onChange={(e) => setNewTransaction({ ...newTransaction, utrNumber: e.target.value })}
                      className="w-full px-4 py-3 rounded-xl bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-900 dark:text-white"
                      placeholder="e.g., 000123"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    Description (Optional)
                  </label>
                  <input
                    type="text"
                    value={newTransaction.description}
                    onChange={(e) => setNewTransaction({ ...newTransaction, description: e.target.value })}
                    className="w-full px-4 py-3 rounded-xl bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-900 dark:text-white"
                    placeholder={newTransaction.source === 'other_expenses' ? 'e.g., Office maintenance, software licenses' : 'e.g., June salary'}
                  />
                </div>
              </div>
              <div className="flex gap-3 pt-4 border-t border-gray-200 dark:border-white/10 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setAddError('');
                    setIsAddModalOpen(false);
                  }}
                  className="flex-1 px-6 py-3 rounded-xl border border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-300 font-semibold hover:bg-gray-50 dark:hover:bg-white/5 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isUtrInvalid || isSubmitting}
                  className={`flex-1 px-6 py-3 rounded-xl font-semibold shadow-lg transition-all ${
                    isUtrInvalid || isSubmitting
                      ? 'bg-gray-300 dark:bg-white/10 text-gray-500 dark:text-gray-400 cursor-not-allowed shadow-none'
                      : 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-blue-500/20 hover:shadow-blue-500/30'
                  }`}
                >
                  {isSubmitting ? 'Adding...' : 'Add Transaction'}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}

      {/* Edit Transaction Modal */}
      {editingTransaction && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/50 backdrop-blur-sm"
            onClick={() => setEditingTransaction(null)}
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="relative glass p-6 sm:p-8 rounded-2xl max-w-md w-full mx-auto max-h-[90vh] flex flex-col shadow-2xl overflow-hidden"
          >
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-4 shrink-0">
              Edit Transaction
            </h2>
            <form onSubmit={handleUpdateTransaction} className="flex-1 flex flex-col min-h-0">
              <div className="space-y-4 overflow-y-auto pr-1 flex-1 mb-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    Type
                  </label>
                  {editingTransaction.source === 'client_payment' ? (
                    <div className="w-full px-4 py-3 rounded-xl bg-gray-100 dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-500 dark:text-gray-400 font-semibold">
                      Client Payment (Income)
                    </div>
                  ) : (
                    <select
                      value={editingTransaction.source}
                      onChange={(e) => setEditingTransaction({ ...editingTransaction, source: e.target.value })}
                      className="w-full px-4 py-3 rounded-xl bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-900 dark:text-white"
                    >
                      <option value="salary" className="text-gray-900 dark:bg-gray-800 dark:text-white">Salary Payment</option>
                      <option value="other_expenses" className="text-gray-900 dark:bg-gray-800 dark:text-white">Other Expenses</option>
                      <option value="income" className="text-gray-900 dark:bg-gray-800 dark:text-white">Other Income</option>
                    </select>
                  )}
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    {editingTransaction.source === 'client_payment' ? 'Client Name (Read-Only)' : editingTransaction.source === 'other_expenses' ? 'Expense Name / Payee' : 'Name'}
                  </label>
                  <input
                    type="text"
                    required
                    disabled={editingTransaction.source === 'client_payment'}
                    value={editingTransaction.name}
                    onChange={(e) => setEditingTransaction({ ...editingTransaction, name: e.target.value })}
                    className="w-full px-4 py-3 rounded-xl bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-900 dark:text-white disabled:opacity-60"
                    placeholder="e.g., John Doe"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    Amount
                  </label>
                  <input
                    type="number"
                    required
                    value={editingTransaction.amount}
                    onChange={(e) => setEditingTransaction({ ...editingTransaction, amount: e.target.value })}
                    className="w-full px-4 py-3 rounded-xl bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-900 dark:text-white"
                    placeholder="0"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    Date
                  </label>
                  <input
                    type="date"
                    required
                    value={editingTransaction.date}
                    onChange={(e) => setEditingTransaction({ ...editingTransaction, date: e.target.value })}
                    className="w-full px-4 py-3 rounded-xl bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    Mode
                  </label>
                  <select
                    value={editingTransaction.mode}
                    onChange={(e) => setEditingTransaction({ ...editingTransaction, mode: e.target.value })}
                    className="w-full px-4 py-3 rounded-xl bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-900 dark:text-white"
                  >
                    <option value="online" className="text-gray-900 dark:bg-gray-800 dark:text-white">Online</option>
                    <option value="cash" className="text-gray-900 dark:bg-gray-800 dark:text-white">Cash</option>
                    <option value="cheque" className="text-gray-900 dark:bg-gray-800 dark:text-white">Cheque</option>
                  </select>
                </div>
                {editingTransaction.mode === 'online' && (
                  <>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                        Method
                      </label>
                      <select
                        value={editingTransaction.method}
                        onChange={(e) => setEditingTransaction({ ...editingTransaction, method: e.target.value })}
                        className="w-full px-4 py-3 rounded-xl bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-900 dark:text-white"
                      >
                        <option value="phonepe" className="text-gray-900 dark:bg-gray-800 dark:text-white">PhonePe</option>
                        <option value="paytm" className="text-gray-900 dark:bg-gray-800 dark:text-white">Paytm</option>
                        <option value="google_pay" className="text-gray-900 dark:bg-gray-800 dark:text-white">Google Pay</option>
                        <option value="bank_transfer" className="text-gray-900 dark:bg-gray-800 dark:text-white">Bank Transfer</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                        UTR Number
                      </label>
                      <input
                        type="text"
                        value={editingTransaction.utrNumber}
                        onChange={(e) => setEditingTransaction({ ...editingTransaction, utrNumber: e.target.value })}
                        className={`w-full px-4 py-3 rounded-xl bg-white dark:bg-white/5 border text-gray-900 dark:text-white ${
                          showEditUtrError ? 'border-red-500 focus:border-red-500 focus:ring-red-500' : 'border-gray-200 dark:border-white/10'
                        }`}
                        placeholder="e.g., 123456789012"
                      />
                      {showEditUtrError && (
                        <p className="text-[11px] text-red-500 font-semibold mt-1">
                          UTR number must be between 12 and 16 characters. (Current length: {editUtrTrimmed.length})
                        </p>
                      )}
                    </div>
                  </>
                )}
                {editingTransaction.mode === 'cheque' && (
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                      Cheque Number / Reference
                    </label>
                    <input
                      type="text"
                      value={editingTransaction.utrNumber}
                      onChange={(e) => setEditingTransaction({ ...editingTransaction, utrNumber: e.target.value })}
                      className="w-full px-4 py-3 rounded-xl bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-900 dark:text-white"
                      placeholder="e.g., 000123"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    Description (Optional)
                  </label>
                  <input
                    type="text"
                    value={editingTransaction.description || ''}
                    onChange={(e) => setEditingTransaction({ ...editingTransaction, description: e.target.value })}
                    className="w-full px-4 py-3 rounded-xl bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-900 dark:text-white"
                    placeholder="Enter description"
                  />
                </div>
              </div>
              <div className="flex gap-3 pt-4 border-t border-gray-200 dark:border-white/10 shrink-0">
                <button
                  type="button"
                  onClick={() => setEditingTransaction(null)}
                  className="flex-1 px-6 py-3 rounded-xl border border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-300 font-semibold hover:bg-gray-50 dark:hover:bg-white/5 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isEditUtrInvalid}
                  className={`flex-1 px-6 py-3 rounded-xl font-semibold shadow-lg transition-all ${
                    isEditUtrInvalid
                      ? 'bg-gray-300 dark:bg-white/10 text-gray-500 dark:text-gray-400 cursor-not-allowed shadow-none'
                      : 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-blue-500/20 hover:shadow-blue-500/30'
                  }`}
                >
                  Save Changes
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </motion.div>
  );
};

const WalletPage = () => {
  const [unlocked, setUnlocked] = useState(() => sessionStorage.getItem('wallet_unlocked') === 'true');

  return unlocked ? (
    <WalletView onLock={() => setUnlocked(false)} />
  ) : (
    <PasswordGate
      title="Wallet & Transactions"
      subtitle="This page is confidential. Enter the admin password to access financial records, revenue, and expenses."
      storageKey="wallet_unlocked"
      icon={Wallet}
      gradient="from-emerald-500 to-teal-600"
      buttonText="Unlock Wallet"
      onUnlock={() => setUnlocked(true)}
    />
  );
};

export default WalletPage;
