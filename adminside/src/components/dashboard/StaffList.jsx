import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { User, Mail, Phone, Briefcase, Clock, Calendar, CheckCircle2, XCircle, MoreVertical, LogOut, LogIn, Trash2, Edit3 } from 'lucide-react';
import { getAllStaff, clockOutAllStaff, BASE_URL } from '../../api';

const container = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: { staggerChildren: 0.1 }
  }
};

const item = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0 }
};

const StaffList = ({ onViewAll, staffMembers: externalStaff, loading: externalLoading, onUpdateStaff }) => {
  const [internalStaff, setInternalStaff] = useState(() => {
    try {
      const cached = localStorage.getItem('rw_cached_overview_staff');
      return cached ? JSON.parse(cached) : [];
    } catch {
      return [];
    }
  });
  const [internalLoading, setInternalLoading] = useState(() => !localStorage.getItem('rw_cached_overview_staff'));
  
  const staffMembers = externalStaff !== undefined ? externalStaff : internalStaff;
  const loading = externalLoading !== undefined ? externalLoading : internalLoading;

  const [isClockingOutAll, setIsClockingOutAll] = useState(false);
  const [activeMenu, setActiveMenu] = useState(null);
  const menuRef = useRef(null);

  const updateStaffInState = (updatedMember) => {
    if (typeof onUpdateStaff === 'function') {
      onUpdateStaff(updatedMember);
    }
    setInternalStaff(prev => prev.map(s => s._id === updatedMember._id ? updatedMember : s));
  };

  // Helper function to get today's clock data
  const getTodayClockData = (staff) => {
    const todayStr = new Date().toDateString();

    const todayClockRecord = Array.isArray(staff.clock)
      ? staff.clock.find(c => new Date(c.date).toDateString() === todayStr) || staff.clock[staff.clock.length - 1]
      : null;

    const isToday = todayClockRecord && new Date(todayClockRecord.date).toDateString() === todayStr;

    if (!isToday || !todayClockRecord || !todayClockRecord.sessions?.length) {
      return { clockIn: '-', clockOut: '-', totalHours: '-' };
    }

    const sessions = todayClockRecord.sessions;
    const firstSession = sessions[0];
    const lastSession = sessions[sessions.length - 1];
    return {
      clockIn: firstSession?.clockIn || '-',
      clockOut: lastSession?.clockOut || (staff.clock_status === 'clock_in' ? 'Active' : '-'),
      totalHours: todayClockRecord.totalHours || '-'
    };
  };

  const fetchStaff = async () => {
    if (externalStaff !== undefined) return; // Skip if parent provided staff list
    try {
      const result = await getAllStaff();
      if (result && result.success && Array.isArray(result.data)) {
        setInternalStaff(result.data);
        try {
          localStorage.setItem('rw_cached_overview_staff', JSON.stringify(result.data));
        } catch {}
      }
    } catch (error) {
      console.error('Error fetching staff:', error);
    } finally {
      setInternalLoading(false);
    }
  };

  useEffect(() => {
    if (externalStaff === undefined) {
      fetchStaff();
    }
  }, [externalStaff]);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (menuRef.current && !menuRef.current.contains(event.target)) {
        setActiveMenu(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const clockedInCount = staffMembers.filter(s => s.clock_status === 'clock_in').length;

  const handleClockOutAll = async () => {
    if (clockedInCount === 0) {
      alert('No employees are currently clocked in.');
      return;
    }

    const defaultTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
    const inputTime = prompt(
      `Enter clock-out time for all ${clockedInCount} clocked-in employee(s) (e.g. "05:30 PM" or "17:30"):`,
      defaultTime
    );

    if (inputTime === null) return;
    if (!inputTime.trim()) {
      alert('Invalid time entered');
      return;
    }

    try {
      setIsClockingOutAll(true);
      const result = await clockOutAllStaff(inputTime.trim());
      if (result && result.success) {
        alert(result.message || `Successfully clocked out ${clockedInCount} employee(s)`);
        await fetchStaff();
      } else {
        alert(result?.message || 'Failed to clock out all staff');
      }
    } catch (error) {
      console.error('Error clocking out all staff:', error);
      alert('Network error while clocking out all staff');
    } finally {
      setIsClockingOutAll(false);
    }
  };

  const handleClockOut = async (id) => {
    const member = staffMembers.find(s => s._id === id);
    const defaultTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
    const inputTime = prompt(`Enter clock-out time for ${member ? member.name : 'staff'} (e.g. "05:30 PM" or "17:30"):`, defaultTime);
    if (inputTime === null) return;
    if (!inputTime.trim()) {
      alert('Invalid time');
      return;
    }

    try {
      const token = localStorage.getItem('adminToken');
      const response = await fetch(`${BASE_URL}/staff/${id}/clock-out`, {
        method: 'PATCH',
        headers: { 
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ clockOutTime: inputTime.trim() })
      });
      const result = await response.json();
      if (result.success) {
        updateStaffInState(result.data);
        setActiveMenu(null);
        alert('Staff clocked out successfully');
      } else {
        alert(result.message || 'Failed to clock out');
      }
    } catch (error) {
      console.error('Error clocking out staff:', error);
      alert('Failed to clock out staff');
    }
  };

  const handleClockIn = async (id) => {
    const member = staffMembers.find(s => s._id === id);
    const defaultTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
    const inputTime = prompt(`Enter clock-in time for ${member ? member.name : 'staff'} (e.g. "09:30 AM" or "09:30"):`, defaultTime);
    if (inputTime === null) return;
    if (!inputTime.trim()) {
      alert('Invalid time');
      return;
    }

    try {
      const token = localStorage.getItem('adminToken');
      const response = await fetch(`${BASE_URL}/staff/${id}/clock-in`, {
        method: 'PATCH',
        headers: { 
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ clockInTime: inputTime.trim() })
      });
      const result = await response.json();
      if (result.success) {
        updateStaffInState(result.data);
        setActiveMenu(null);
        alert('Staff clocked in successfully');
      } else {
        alert(result.message || 'Failed to clock in');
      }
    } catch (error) {
      console.error('Error clocking in staff:', error);
      alert('Failed to clock in staff');
    }
  };

  if (loading) {
    return (
      <div className="glass-card p-6 rounded-2xl h-64 flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  return (
    <div className="glass-card p-6 rounded-2xl overflow-hidden transition-colors">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
        <div>
          <h3 className="text-xl font-bold text-gray-900 dark:text-white mb-1">Employee Management</h3>
          <p className="text-sm text-gray-500 font-medium">Daily attendance and work tracking</p>
        </div>
        <div className="flex items-center gap-2.5">
          <button 
            onClick={handleClockOutAll}
            disabled={isClockingOutAll || clockedInCount === 0}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 border shadow-sm ${
              clockedInCount > 0 
                ? 'bg-rose-500/10 hover:bg-rose-500 text-rose-600 hover:text-white border-rose-500/20 shadow-rose-500/10 hover:shadow-rose-500/30 active:scale-95' 
                : 'bg-black/5 dark:bg-white/5 border-gray-200 dark:border-white/10 text-gray-400 dark:text-gray-500 cursor-not-allowed opacity-60'
            }`}
            title={clockedInCount > 0 ? `Clock out all ${clockedInCount} active staff` : 'No staff currently clocked in'}
          >
            {isClockingOutAll ? (
              <div className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
            ) : (
              <LogOut size={14} />
            )}
            <span>Clock Out All</span>
            {clockedInCount > 0 && (
              <span className="px-1.5 py-0.5 text-[10px] font-black rounded-full bg-rose-500 text-white">
                {clockedInCount}
              </span>
            )}
          </button>

          <button 
            onClick={onViewAll}
            className="px-4 py-2 rounded-xl bg-black/5 dark:bg-white/5 border border-gray-200 dark:border-white/10 text-xs font-bold text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white hover:bg-black/10 dark:hover:bg-white/10 transition-all"
          >
            View All Staff
          </button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-gray-100 dark:border-white/5 text-[11px] uppercase tracking-widest text-gray-400 dark:text-gray-500 font-bold">
              <th className="pb-4 pl-2">Employee Member</th>
              <th className="pb-4">Department</th>
              <th className="pb-4">Job Status</th>
              <th className="pb-4">Clock In</th>
              <th className="pb-4">Clock Out</th>
              <th className="pb-4 pr-2 text-right">Status / Action</th>
            </tr>
          </thead>
          <motion.tbody
            variants={container}
            initial="hidden"
            animate="show"
          >
            {staffMembers.map((staff) => (
              <motion.tr
                key={staff._id}
                variants={item}
                className="group border-b border-gray-50 dark:border-white/5 last:border-0 hover:bg-black/[0.01] dark:hover:bg-white/[0.02] transition-colors"
              >
                <td className="py-4 pl-2">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-full bg-gradient-to-br from-blue-500/20 to-purple-500/20 border border-white/10 flex items-center justify-center text-blue-500 dark:text-blue-400">
                      <User size={18} />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-gray-900 dark:text-white group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">{staff.name}</p>
                      <div className="flex items-center gap-2 mt-0.5">
                        <span className="text-[10px] text-gray-500 flex items-center gap-1"><Mail size={10} /> {staff.email}</span>
                        <span className="text-[10px] text-gray-500 flex items-center gap-1"><Phone size={10} /> {staff.phone}</span>
                      </div>
                    </div>
                  </div>
                </td>
                <td className="py-4">
                  <div className="flex items-center gap-1.5">
                    <Briefcase size={14} className="text-gray-400 dark:text-gray-600" />
                    <span className="text-xs font-medium text-gray-600 dark:text-gray-300">{staff.department}</span>
                  </div>
                </td>
                <td className="py-4">
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                    staff.jobType === 'Permanent' ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20' :
                    staff.jobType === 'Intern' ? 'bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/20' :
                    'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20'
                  }`}>
                    {staff.jobType}
                  </span>
                </td>
                <td className="py-4">
                  <div className="flex items-center gap-1.5 text-gray-500 dark:text-gray-400">
                    <Clock size={14} />
                    <span className="text-xs">{getTodayClockData(staff).clockIn}</span>
                  </div>
                </td>
                <td className="py-4">
                  <div className="flex items-center gap-1.5 text-gray-500 dark:text-gray-400">
                    <LogOut size={14} className="rotate-180" />
                    <span className="text-xs">{getTodayClockData(staff).clockOut}</span>
                  </div>
                </td>
                <td className="py-4 pr-2 text-right">
                  <div className="flex items-center justify-end gap-3">
                    <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider flex items-center gap-1.5 ${
                      staff.status === 'Present' 
                        ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-500 border border-emerald-500/20' 
                        : staff.status === 'Clocked Out'
                        ? 'bg-blue-500/10 text-blue-600 dark:text-blue-500 border border-blue-500/20'
                        : 'bg-rose-500/10 text-rose-600 dark:text-rose-500 border border-rose-500/20'
                    }`}>
                      {staff.status === 'Present' ? <CheckCircle2 size={12} /> : staff.status === 'Clocked Out' ? <LogOut size={12} /> : <XCircle size={12} />}
                      {staff.status || 'Absent'}
                    </span>
                    
                    {staff.clock_status === 'clock_in' ? (
                      <button 
                        onClick={() => handleClockOut(staff._id)}
                        className="p-2 bg-rose-500/10 hover:bg-rose-500 text-rose-600 hover:text-white rounded-xl transition-all border border-rose-500/20 shadow-lg shadow-rose-500/10 flex items-center gap-2 group/btn"
                        title="Clock Out Staff"
                      >
                        <LogOut size={14} className="group-hover/btn:translate-x-0.5 transition-transform" />
                        <span className="text-[10px] font-black uppercase tracking-widest pr-1">Clock Out</span>
                      </button>
                    ) : (
                      <button 
                        onClick={() => handleClockIn(staff._id)}
                        className="p-2 bg-emerald-500/10 hover:bg-emerald-500 text-emerald-600 hover:text-white rounded-xl transition-all border border-emerald-500/20 shadow-lg shadow-emerald-500/10 flex items-center gap-2 group/btn"
                        title="Clock In Staff"
                      >
                        <LogIn size={14} className="group-hover/btn:translate-x-0.5 transition-transform" />
                        <span className="text-[10px] font-black uppercase tracking-widest pr-1">Clock In</span>
                      </button>
                    )}
                  </div>
                </td>
              </motion.tr>
            ))}
          </motion.tbody>
        </table>
      </div>
    </div>
  );
};

export default StaffList;
