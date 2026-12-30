import { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  IndianRupee,
  Film,
  Image as ImageIcon,
  Camera,
  Save,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Calculator,
  RotateCcw,
  Users,
  Search,
} from 'lucide-react';
import { getServiceCosts, updateServiceCosts, getAllClients } from '../api';

const formatINR = (val) => (Number(val) || 0).toLocaleString('en-IN');

const formatSignedINR = (val) => {
  const num = Number(val) || 0;
  return num < 0 ? `-₹${formatINR(Math.abs(num))}` : `₹${formatINR(num)}`;
};

const extractClientDeliverables = (client) => {
  const tasks = Array.isArray(client?.tasks) ? client.tasks : [];
  const workDetail = String(client?.workDetail || '');

  let taskReels = 0;
  let taskPosts = 0;
  let taskShoots = 0;

  for (const t of tasks) {
    const name = String(t?.name || '');
    const total = Number(t?.total) || 0;
    if (!total) continue;

    if (t.unit === 'Reels' || /\breels?\b/i.test(name)) {
      taskReels += total;
    } else if (t.unit === 'Posts' || /static\s*post|\bpost\s*posting\b/i.test(name)) {
      taskPosts += total;
    } else if (/\bshoots?\b/i.test(name)) {
      taskShoots += total;
    }
  }

  let workReels = 0;
  let workPosts = 0;
  let workShoots = 0;

  if (workDetail) {
    const postingRegex = /(?:Total\s+Posting|Posting\s+Per\s+Month)\s+[\d\-\s]+\(\s*(\d+)[\-\d\s]*Reels?\s*&\s*(\d+)[\-\d\s]*Posts?\s*\)/gi;
    for (const m of workDetail.matchAll(postingRegex)) {
      workReels += parseInt(m[1], 10) || 0;
      workPosts += parseInt(m[2], 10) || 0;
    }

    const shootRegex = /(\d+)\+?\s*Professional\s*shoots?/gi;
    for (const m of workDetail.matchAll(shootRegex)) {
      workShoots += parseInt(m[1], 10) || 0;
    }
  }

  return {
    reels: taskReels > 0 ? taskReels : workReels,
    posts: taskPosts > 0 ? taskPosts : workPosts,
    shoots: taskShoots > 0 ? taskShoots : workShoots,
  };
};

export default function Costs() {
  const [costs, setCosts] = useState({
    perReelCost: 500,
    perPostCost: 300,
    perShootCost: 1500,
    updatedAt: null,
    updatedBy: null,
  });

  // Standalone internal costing calculator counts
  const [counts, setCounts] = useState({
    reels: '',
    posts: '',
    shoots: '',
  });

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [hasChanges, setHasChanges] = useState(false);
  const [toast, setToast] = useState({ show: false, message: '', type: 'success' });

  // New Clients deliverables list
  const [clients, setClients] = useState([]);
  const [clientsLoading, setClientsLoading] = useState(true);
  const [clientSearch, setClientSearch] = useState('');

  const showToast = (message, type = 'success') => {
    setToast({ show: true, message, type });
    setTimeout(() => {
      setToast({ show: false, message: '', type: 'success' });
    }, 3500);
  };

  const fetchCosts = async (useCache = false) => {
    setLoading(true);
    try {
      const res = await getServiceCosts(useCache);
      if (res?.success && res.data) {
        setCosts({
          perReelCost: res.data.perReelCost ?? 500,
          perPostCost: res.data.perPostCost ?? 300,
          perShootCost: res.data.perShootCost ?? 1500,
          updatedAt: res.data.updatedAt || null,
          updatedBy: res.data.updatedBy || null,
        });
        setHasChanges(false);
      } else {
        showToast(res?.message || 'Failed to load costs', 'error');
      }
    } catch (err) {
      console.error('Failed to fetch costs:', err);
      showToast('Could not connect to server to load costs', 'error');
    } finally {
      setLoading(false);
    }
  };

  const fetchClientsList = async (useCache = true) => {
    setClientsLoading(true);
    try {
      const res = await getAllClients(undefined, useCache);
      if (res?.success && Array.isArray(res.data)) {
        setClients(res.data);
      }
    } catch (err) {
      console.error('Failed to fetch clients:', err);
    } finally {
      setClientsLoading(false);
    }
  };

  useEffect(() => {
    fetchCosts(false);
    fetchClientsList(true);
  }, []);

  const handleChange = (field, rawVal) => {
    const val = rawVal === '' ? '' : Math.max(0, Number(rawVal));
    setCosts((prev) => ({
      ...prev,
      [field]: val,
    }));
    setHasChanges(true);
  };

  const handleCountChange = (field, rawVal) => {
    const val = rawVal === '' ? '' : Math.max(0, Number(rawVal));
    setCounts((prev) => ({
      ...prev,
      [field]: val,
    }));
  };

  const handleSave = async (e) => {
    if (e) e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        perReelCost: Number(costs.perReelCost) || 0,
        perPostCost: Number(costs.perPostCost) || 0,
        perShootCost: Number(costs.perShootCost) || 0,
      };
      const res = await updateServiceCosts(payload);
      if (res?.success && res.data) {
        setCosts({
          perReelCost: res.data.perReelCost ?? payload.perReelCost,
          perPostCost: res.data.perPostCost ?? payload.perPostCost,
          perShootCost: res.data.perShootCost ?? payload.perShootCost,
          updatedAt: res.data.updatedAt || new Date().toISOString(),
          updatedBy: res.data.updatedBy || 'admin',
        });
        setHasChanges(false);
        showToast('Costs saved successfully!');
      } else {
        showToast(res?.message || 'Failed to save costs', 'error');
      }
    } catch (err) {
      console.error('Error saving costs:', err);
      showToast('Network error while saving costs', 'error');
    } finally {
      setSaving(false);
    }
  };

  const rateCards = [
    {
      key: 'perReelCost',
      title: 'Per Reel Cost',
      subtitle: 'Your internal cost per reel',
      icon: Film,
      accent: 'bg-purple-100 dark:bg-purple-500/20 text-purple-600 dark:text-purple-400',
      focusBorder: 'focus:border-purple-500',
      placeholder: '500',
    },
    {
      key: 'perPostCost',
      title: 'Per Post Cost',
      subtitle: 'Your internal cost per post',
      icon: ImageIcon,
      accent: 'bg-blue-100 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400',
      focusBorder: 'focus:border-blue-500',
      placeholder: '300',
    },
    {
      key: 'perShootCost',
      title: 'Per Shoot Cost',
      subtitle: 'Your internal cost per shoot',
      icon: Camera,
      accent: 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400',
      focusBorder: 'focus:border-emerald-500',
      placeholder: '1500',
    },
  ];

  const reelQty = Number(counts.reels) || 0;
  const postQty = Number(counts.posts) || 0;
  const shootQty = Number(counts.shoots) || 0;
  const reelRate = Number(costs.perReelCost) || 0;
  const postRate = Number(costs.perPostCost) || 0;
  const shootRate = Number(costs.perShootCost) || 0;

  const reelsTotal = reelQty * reelRate;
  const postsTotal = postQty * postRate;
  const shootsTotal = shootQty * shootRate;
  const grandTotal = reelsTotal + postsTotal + shootsTotal;

  const clientRows = useMemo(() => {
    const q = clientSearch.trim().toLowerCase();
    return clients
      .map((client) => {
        const deliverables = extractClientDeliverables(client);
        const reelsCost = deliverables.reels * reelRate;
        const postsCost = deliverables.posts * postRate;
        const shootsCost = deliverables.shoots * shootRate;
        const smmWorkCost = reelsCost + postsCost + shootsCost;
        const packageAmount = Number(client.totalPrice ?? client.totalAmount ?? 0) || 0;
        const depts = String(client.department || '')
          .split(',')
          .map((d) => d.trim())
          .filter(Boolean);
        const isMultiDept = depts.length > 1;
        const savedDeptAmounts =
          client.departmentAmounts && typeof client.departmentAmounts === 'object'
            ? client.departmentAmounts
            : {};
        const smmDeptKey = depts.find((d) => d.toUpperCase() === 'SMM');
        const otherDepts = depts.filter((d) => d !== smmDeptKey);
        const hasValidAmt = (key) =>
          Boolean(key) &&
          savedDeptAmounts[key] !== undefined &&
          savedDeptAmounts[key] !== null &&
          savedDeptAmounts[key] !== '' &&
          Number.isFinite(Number(savedDeptAmounts[key]));

        const hasSavedSmm = hasValidAmt(smmDeptKey);
        const hasAllOtherSaved =
          otherDepts.length > 0 && otherDepts.every((d) => hasValidAmt(d));

        let deptSplit = null;
        let totalCost = smmWorkCost;

        if (isMultiDept && smmDeptKey && (hasSavedSmm || hasAllOtherSaved)) {
          const otherLabel = otherDepts.join(', ') || 'Other';
          const savedOtherSum = otherDepts.reduce(
            (sum, d) => sum + (hasValidAmt(d) ? Number(savedDeptAmounts[d]) : 0),
            0
          );
          const smmPackageAmount = hasSavedSmm
            ? Number(savedDeptAmounts[smmDeptKey])
            : Math.max(0, packageAmount - savedOtherSum);
          const otherAmount = hasAllOtherSaved
            ? savedOtherSum
            : Math.max(0, packageAmount - smmPackageAmount);

          totalCost = smmWorkCost + otherAmount;
          deptSplit = {
            hasSmmSplit: true,
            smmLabel: smmDeptKey,
            smmPackageAmount,
            smmWorkCost,
            otherLabel,
            otherAmount,
          };
        } else if (isMultiDept) {
          const entries = depts
            .filter((d) => hasValidAmt(d))
            .map((d) => ({ label: d, amount: Number(savedDeptAmounts[d]) }));
          deptSplit = {
            hasSmmSplit: false,
            entries,
          };
        }

        const remainingAmount = packageAmount - totalCost;

        return {
          ...client,
          ...deliverables,
          reelsCost,
          postsCost,
          shootsCost,
          smmWorkCost,
          totalCost,
          packageAmount,
          remainingAmount,
          isMultiDept,
          deptSplit,
        };
      })
      .filter((c) => {
        if (!q) return true;
        return (
          (c.name || '').toLowerCase().includes(q) ||
          (c.department || '').toLowerCase().includes(q) ||
          (c.package || '').toLowerCase().includes(q)
        );
      });
  }, [clients, clientSearch, reelRate, postRate, shootRate]);

  const clientTotals = useMemo(() => {
    return clientRows.reduce(
      (acc, c) => {
        acc.reels += c.reels;
        acc.posts += c.posts;
        acc.shoots += c.shoots;
        acc.reelsCost += c.reelsCost;
        acc.postsCost += c.postsCost;
        acc.shootsCost += c.shootsCost;
        acc.totalCost += c.totalCost;
        acc.packageAmount += c.packageAmount;
        acc.remainingAmount += c.remainingAmount;
        return acc;
      },
      {
        reels: 0,
        posts: 0,
        shoots: 0,
        reelsCost: 0,
        postsCost: 0,
        shootsCost: 0,
        totalCost: 0,
        packageAmount: 0,
        remainingAmount: 0,
      }
    );
  }, [clientRows]);

  return (
    <div className="space-y-6 pb-12 max-w-7xl">
      {/* Toast Notification */}
      <AnimatePresence>
        {toast.show && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className={`fixed top-6 right-6 z-[150] px-5 py-3 rounded-2xl shadow-2xl flex items-center gap-3 text-sm font-bold text-white ${
              toast.type === 'error' ? 'bg-rose-600' : 'bg-emerald-600'
            }`}
          >
            {toast.type === 'error' ? <AlertCircle size={18} /> : <CheckCircle2 size={18} />}
            <span>{toast.message}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-lg shadow-blue-500/20">
            <IndianRupee size={22} />
          </div>
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 dark:text-white tracking-tight">
              Costs
            </h1>
            <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400">
              Set your per reel, per post, and per shoot rates for internal costing calculation only (does not affect packages or client payments).
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              fetchCosts(false);
              fetchClientsList(false);
            }}
            disabled={loading || saving || clientsLoading}
            className="px-3.5 py-2.5 rounded-xl bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-white/10 text-xs font-bold flex items-center gap-2 transition-all cursor-pointer"
          >
            <RefreshCw size={14} className={loading || clientsLoading ? 'animate-spin' : ''} />
            Refresh
          </button>

          <button
            type="button"
            onClick={handleSave}
            disabled={loading || saving}
            className={`px-5 py-2.5 rounded-xl text-white text-xs font-bold flex items-center gap-2 transition-all shadow-lg cursor-pointer ${
              hasChanges
                ? 'bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 shadow-blue-500/30 ring-2 ring-blue-400/40'
                : 'bg-blue-600 hover:bg-blue-700 shadow-blue-500/20'
            } disabled:opacity-50`}
          >
            <Save size={15} />
            {saving ? 'Saving...' : hasChanges ? 'Save Costs *' : 'Save Costs'}
          </button>
        </div>
      </div>

      {/* Rate Configuration Card */}
      <form
        onSubmit={handleSave}
        className="glass rounded-3xl p-6 sm:p-8 border border-gray-200 dark:border-white/10 shadow-sm space-y-6"
      >
        {loading ? (
          <div className="py-12 flex items-center justify-center">
            <div className="w-8 h-8 border-3 border-blue-500 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {rateCards.map((card) => {
                const Icon = card.icon;
                return (
                  <div
                    key={card.key}
                    className="rounded-2xl p-5 bg-white/70 dark:bg-white/[0.03] border border-gray-200 dark:border-white/10 space-y-4"
                  >
                    <div className="flex items-center gap-3">
                      <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${card.accent}`}>
                        <Icon size={20} />
                      </div>
                      <div>
                        <h2 className="text-sm font-bold text-gray-900 dark:text-white">
                          {card.title}
                        </h2>
                        <p className="text-[11px] text-gray-500 dark:text-gray-400">
                          {card.subtitle}
                        </p>
                      </div>
                    </div>

                    <div className="relative">
                      <span className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-500 font-bold text-base">
                        ₹
                      </span>
                      <input
                        type="number"
                        min="0"
                        value={costs[card.key]}
                        onChange={(e) => handleChange(card.key, e.target.value)}
                        placeholder={card.placeholder}
                        className={`w-full bg-white dark:bg-[#0b0b0d] border border-gray-200 dark:border-white/10 rounded-xl pl-9 pr-4 py-3 text-xl font-bold text-gray-900 dark:text-white outline-none transition-all ${card.focusBorder}`}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-gray-200/70 dark:border-white/10">
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {costs.updatedAt ? (
                  <>
                    Last updated: {new Date(costs.updatedAt).toLocaleString('en-IN')} by{' '}
                    <span className="font-semibold text-gray-700 dark:text-gray-300">
                      {costs.updatedBy || 'admin'}
                    </span>
                  </>
                ) : (
                  'Using default rates until saved.'
                )}
              </p>

              <button
                type="submit"
                disabled={saving}
                className="px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center justify-center gap-2 transition-all shadow-lg shadow-blue-500/20 cursor-pointer disabled:opacity-50"
              >
                <Save size={15} />
                {saving ? 'Saving...' : 'Save Costs'}
              </button>
            </div>
          </>
        )}
      </form>

      {/* Standalone Internal Costing Calculator Card */}
      <div className="glass rounded-3xl p-6 sm:p-8 border border-gray-200 dark:border-white/10 shadow-sm space-y-6">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-100 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <Calculator size={20} />
            </div>
            <div>
              <h2 className="text-base font-bold text-gray-900 dark:text-white">
                Costing Calculator
              </h2>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Enter quantity of reels, posts, and shoots to calculate your internal costing instantly.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setCounts({ reels: '', posts: '', shoots: '' })}
            className="px-3 py-1.5 rounded-xl bg-white dark:bg-white/5 border border-gray-200 dark:border-white/10 text-xs font-bold text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw size={13} />
            Clear
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <div className="rounded-2xl p-4 bg-white/70 dark:bg-white/[0.03] border border-gray-200 dark:border-white/10 space-y-2.5">
            <label className="text-xs font-bold text-gray-700 dark:text-gray-300 block">
              Number of Reels
            </label>
            <input
              type="number"
              min="0"
              value={counts.reels}
              onChange={(e) => handleCountChange('reels', e.target.value)}
              placeholder="e.g. 10"
              className="w-full bg-white dark:bg-[#0b0b0d] border border-gray-200 dark:border-white/10 rounded-xl px-4 py-2.5 text-base font-bold text-gray-900 dark:text-white focus:border-purple-500 outline-none"
            />
            <div className="flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
              <span>{reelQty} × ₹{formatINR(reelRate)}</span>
              <span className="font-bold text-purple-600 dark:text-purple-400">
                ₹{formatINR(reelsTotal)}
              </span>
            </div>
          </div>

          <div className="rounded-2xl p-4 bg-white/70 dark:bg-white/[0.03] border border-gray-200 dark:border-white/10 space-y-2.5">
            <label className="text-xs font-bold text-gray-700 dark:text-gray-300 block">
              Number of Posts
            </label>
            <input
              type="number"
              min="0"
              value={counts.posts}
              onChange={(e) => handleCountChange('posts', e.target.value)}
              placeholder="e.g. 8"
              className="w-full bg-white dark:bg-[#0b0b0d] border border-gray-200 dark:border-white/10 rounded-xl px-4 py-2.5 text-base font-bold text-gray-900 dark:text-white focus:border-blue-500 outline-none"
            />
            <div className="flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
              <span>{postQty} × ₹{formatINR(postRate)}</span>
              <span className="font-bold text-blue-600 dark:text-blue-400">
                ₹{formatINR(postsTotal)}
              </span>
            </div>
          </div>

          <div className="rounded-2xl p-4 bg-white/70 dark:bg-white/[0.03] border border-gray-200 dark:border-white/10 space-y-2.5">
            <label className="text-xs font-bold text-gray-700 dark:text-gray-300 block">
              Number of Shoots
            </label>
            <input
              type="number"
              min="0"
              value={counts.shoots}
              onChange={(e) => handleCountChange('shoots', e.target.value)}
              placeholder="e.g. 3"
              className="w-full bg-white dark:bg-[#0b0b0d] border border-gray-200 dark:border-white/10 rounded-xl px-4 py-2.5 text-base font-bold text-gray-900 dark:text-white focus:border-emerald-500 outline-none"
            />
            <div className="flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
              <span>{shootQty} × ₹{formatINR(shootRate)}</span>
              <span className="font-bold text-emerald-600 dark:text-emerald-400">
                ₹{formatINR(shootsTotal)}
              </span>
            </div>
          </div>
        </div>

        <div className="rounded-2xl p-5 bg-gradient-to-r from-blue-600/10 via-indigo-600/10 to-purple-600/10 border border-blue-200 dark:border-blue-500/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-gray-600 dark:text-gray-300">
              Total Calculated Costing
            </p>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
              Reels (₹{formatINR(reelsTotal)}) + Posts (₹{formatINR(postsTotal)}) + Shoots (₹{formatINR(shootsTotal)})
            </p>
          </div>
          <div className="text-2xl sm:text-3xl font-extrabold text-blue-600 dark:text-blue-400">
            ₹{formatINR(grandTotal)}
          </div>
        </div>
      </div>

      {/* New Clients Deliverables Table (Reels, Posts, Shoots) */}
      <div className="glass rounded-3xl border border-gray-200 dark:border-white/10 shadow-sm overflow-hidden">
        <div className="p-6 border-b border-gray-200 dark:border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-100 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <Users size={20} />
            </div>
            <div>
              <h2 className="text-base font-bold text-gray-900 dark:text-white">
                New Clients Costing ({clientRows.length})
              </h2>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Total Reels: <span className="font-bold text-purple-600 dark:text-purple-400">{clientTotals.reels} (₹{formatINR(clientTotals.reelsCost)})</span> •{' '}
                Total Posts: <span className="font-bold text-blue-600 dark:text-blue-400">{clientTotals.posts} (₹{formatINR(clientTotals.postsCost)})</span> •{' '}
                Total Shoots: <span className="font-bold text-emerald-600 dark:text-emerald-400">{clientTotals.shoots} (₹{formatINR(clientTotals.shootsCost)})</span>
              </p>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                All Clients Cost: <span className="font-bold text-gray-900 dark:text-white">₹{formatINR(clientTotals.totalCost)}</span> •{' '}
                Package Total: <span className="font-bold text-blue-600 dark:text-blue-400">₹{formatINR(clientTotals.packageAmount)}</span> •{' '}
                Remaining Amount:{' '}
                <span className={`font-bold ${clientTotals.remainingAmount >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                  {formatSignedINR(clientTotals.remainingAmount)}
                </span>
              </p>
            </div>
          </div>

          <div className="relative w-full sm:w-64">
            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={clientSearch}
              onChange={(e) => setClientSearch(e.target.value)}
              placeholder="Search client..."
              className="w-full bg-white dark:bg-[#0b0b0d] border border-gray-200 dark:border-white/10 rounded-xl pl-9 pr-4 py-2 text-xs font-medium text-gray-900 dark:text-white focus:border-blue-500 outline-none"
            />
          </div>
        </div>

        {clientsLoading ? (
          <div className="py-12 flex items-center justify-center">
            <div className="w-8 h-8 border-3 border-blue-500 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : clientRows.length === 0 ? (
          <div className="py-10 text-center text-sm text-gray-500 dark:text-gray-400">
            No clients found.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-gray-200 dark:border-white/10 text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 bg-gray-50/50 dark:bg-white/[0.02]">
                  <th className="py-3.5 px-6">Client Name</th>
                  <th className="py-3.5 px-4">Department</th>
                  <th className="py-3.5 px-4 text-center">Reels Cost</th>
                  <th className="py-3.5 px-4 text-center">Posts Cost</th>
                  <th className="py-3.5 px-4 text-center">Shoots Cost</th>
                  <th className="py-3.5 px-4 text-right">Total Cost</th>
                  <th className="py-3.5 px-4 text-right">Package Amount</th>
                  <th className="py-3.5 px-6 text-right">Remaining</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-white/5 text-sm">
                {clientRows.map((client) => (
                  <tr
                    key={client._id}
                    className="hover:bg-gray-50/80 dark:hover:bg-white/[0.02] transition-colors"
                  >
                    <td className="py-3.5 px-6 align-top">
                      <div className="font-bold text-gray-900 dark:text-white">
                        {client.name}
                      </div>
                      {client.package && (
                        <div className="text-[11px] text-gray-500 dark:text-gray-400">
                          {client.package}
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-xs font-semibold text-gray-600 dark:text-gray-300 align-top">
                      <div>{client.department || '-'}</div>
                      {client.isMultiDept && client.deptSplit?.hasSmmSplit && (
                        <div className="mt-1 flex flex-col gap-0.5 text-[11px] whitespace-nowrap">
                          <span className="text-blue-600 dark:text-blue-400 font-bold">
                            {client.deptSplit.smmLabel}: ₹{formatINR(client.deptSplit.smmPackageAmount)}
                          </span>
                          <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                            {client.deptSplit.otherLabel}: ₹{formatINR(client.deptSplit.otherAmount)}
                          </span>
                        </div>
                      )}
                      {client.isMultiDept && !client.deptSplit?.hasSmmSplit && client.deptSplit?.entries?.length > 0 && (
                        <div className="mt-1 flex flex-col gap-0.5 text-[11px] whitespace-nowrap">
                          {client.deptSplit.entries.map((entry) => (
                            <span key={entry.label} className="text-gray-700 dark:text-gray-300 font-bold">
                              {entry.label}: ₹{formatINR(entry.amount)}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-center align-top">
                      <div className="flex flex-col items-center gap-1">
                        <span className="inline-flex items-center justify-center min-w-[36px] px-2.5 py-0.5 rounded-lg text-xs font-bold bg-purple-100 text-purple-700 dark:bg-purple-500/20 dark:text-purple-300">
                          {client.reels}
                        </span>
                        <span className="text-[11px] font-semibold text-gray-500 dark:text-gray-400 whitespace-nowrap">
                          {client.reels} × ₹{formatINR(reelRate)} = <span className="text-purple-600 dark:text-purple-400 font-bold">₹{formatINR(client.reelsCost)}</span>
                        </span>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-center align-top">
                      <div className="flex flex-col items-center gap-1">
                        <span className="inline-flex items-center justify-center min-w-[36px] px-2.5 py-0.5 rounded-lg text-xs font-bold bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300">
                          {client.posts}
                        </span>
                        <span className="text-[11px] font-semibold text-gray-500 dark:text-gray-400 whitespace-nowrap">
                          {client.posts} × ₹{formatINR(postRate)} = <span className="text-blue-600 dark:text-blue-400 font-bold">₹{formatINR(client.postsCost)}</span>
                        </span>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-center align-top">
                      <div className="flex flex-col items-center gap-1">
                        <span className="inline-flex items-center justify-center min-w-[36px] px-2.5 py-0.5 rounded-lg text-xs font-bold bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
                          {client.shoots}
                        </span>
                        <span className="text-[11px] font-semibold text-gray-500 dark:text-gray-400 whitespace-nowrap">
                          {client.shoots} × ₹{formatINR(shootRate)} = <span className="text-emerald-600 dark:text-emerald-400 font-bold">₹{formatINR(client.shootsCost)}</span>
                        </span>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-right whitespace-nowrap align-top">
                      <div className="flex flex-col items-end gap-1">
                        <span className="text-sm font-extrabold text-gray-900 dark:text-white">
                          ₹{formatINR(client.totalCost)}
                        </span>
                        {client.isMultiDept && client.deptSplit?.hasSmmSplit && (
                          <div className="flex flex-col items-end gap-0.5 text-[11px] font-semibold text-gray-500 dark:text-gray-400">
                            <span>
                              {client.deptSplit.otherLabel}:{' '}
                              <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                                ₹{formatINR(client.deptSplit.otherAmount)}
                              </span>
                            </span>
                            <span>
                              {client.deptSplit.smmLabel} Work:{' '}
                              <span className="text-gray-700 dark:text-gray-300 font-bold">
                                ₹{formatINR(client.deptSplit.smmWorkCost)}
                              </span>
                            </span>
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-right whitespace-nowrap align-top">
                      <div className="flex flex-col items-end gap-1">
                        <span className="text-sm font-extrabold text-blue-600 dark:text-blue-400">
                          ₹{formatINR(client.packageAmount)}
                        </span>
                        {client.isMultiDept && client.deptSplit?.hasSmmSplit && (
                          <div className="flex flex-col items-end gap-0.5 text-[11px] font-semibold text-gray-500 dark:text-gray-400">
                            <span>
                              {client.deptSplit.smmLabel}:{' '}
                              <span className="text-blue-600 dark:text-blue-400 font-bold">
                                ₹{formatINR(client.deptSplit.smmPackageAmount)}
                              </span>
                            </span>
                            <span>
                              {client.deptSplit.otherLabel}:{' '}
                              <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                                ₹{formatINR(client.deptSplit.otherAmount)}
                              </span>
                            </span>
                          </div>
                        )}
                        {client.isMultiDept && !client.deptSplit?.hasSmmSplit && (
                          <div className="flex flex-col items-end gap-0.5 text-[11px] font-semibold text-gray-500 dark:text-gray-400">
                            {client.deptSplit?.entries?.length > 0 ? (
                              client.deptSplit.entries.map((entry) => (
                                <span key={entry.label}>
                                  {entry.label}:{' '}
                                  <span className="text-gray-700 dark:text-gray-300 font-bold">
                                    ₹{formatINR(entry.amount)}
                                  </span>
                                </span>
                              ))
                            ) : (
                              <span className="text-[10px] text-amber-600 dark:text-amber-400">
                                Set split in Edit Project
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="py-3.5 px-6 text-right whitespace-nowrap align-top">
                      <div className="flex flex-col items-end gap-1">
                        <span
                          className={`text-sm font-extrabold ${
                            client.remainingAmount >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {formatSignedINR(client.remainingAmount)}
                        </span>
                        {client.isMultiDept && client.deptSplit?.hasSmmSplit && (
                          <span className="text-[11px] font-semibold text-gray-500 dark:text-gray-400">
                            ₹{formatINR(client.packageAmount)} − ₹{formatINR(client.totalCost)}
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-gray-200 dark:border-white/10 bg-gray-50/80 dark:bg-white/[0.03] font-bold text-sm">
                  <td className="py-4 px-6 text-gray-900 dark:text-white" colSpan={2}>
                    Total (All {clientRows.length} Clients)
                  </td>
                  <td className="py-4 px-4 text-center text-xs text-purple-600 dark:text-purple-400 whitespace-nowrap">
                    {clientTotals.reels} Reels • ₹{formatINR(clientTotals.reelsCost)}
                  </td>
                  <td className="py-4 px-4 text-center text-xs text-blue-600 dark:text-blue-400 whitespace-nowrap">
                    {clientTotals.posts} Posts • ₹{formatINR(clientTotals.postsCost)}
                  </td>
                  <td className="py-4 px-4 text-center text-xs text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                    {clientTotals.shoots} Shoots • ₹{formatINR(clientTotals.shootsCost)}
                  </td>
                  <td className="py-4 px-4 text-right text-base font-extrabold text-gray-900 dark:text-white whitespace-nowrap">
                    ₹{formatINR(clientTotals.totalCost)}
                  </td>
                  <td className="py-4 px-4 text-right text-base font-extrabold text-blue-600 dark:text-blue-400 whitespace-nowrap">
                    ₹{formatINR(clientTotals.packageAmount)}
                  </td>
                  <td
                    className={`py-4 px-6 text-right text-base font-extrabold whitespace-nowrap ${
                      clientTotals.remainingAmount >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {formatSignedINR(clientTotals.remainingAmount)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
