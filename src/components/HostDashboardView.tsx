import {
  Eye,
  EyeOff,
  FileSpreadsheet,
  KeyRound,
  LogOut,
  QrCode,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import * as XLSX from 'xlsx';
import {
  deleteGuestAsAdmin,
  fetchAdminStatus,
  loginAdminWithPassword,
  setGuestCheckInAsAdmin,
  setupAdminCredentials,
  type AdminStatusResponse,
} from '../lib/adminAuth';
import { formatTimestamp } from '../lib/passService';
import {
  getCheckedInCount,
  getTotalRegistered,
  type CheckInLogEntry,
  type GuestRecord,
  type PartyConfig,
} from '../types';
import { ConfirmModal } from './ConfirmModal';
import { QRPassCard } from './QRPassCard';

interface HostDashboardViewProps {
  adminId: string | null;
  partyConfig: PartyConfig;
  guests: GuestRecord[];
  loadingGuests: boolean;
  guestsError?: string | null;
  lastSyncedAt?: Date | null;
  onAdminAuthenticated: (adminId: string) => void;
  onLogout: () => Promise<void>;
  onRefreshAll: () => Promise<void>;
}

type FilterKey = 'all' | 'full' | 'partial' | 'pending';

interface PendingConfirmAction {
  title: string;
  description: string;
  details?: string[];
  confirmLabel: string;
  variant?: 'default' | 'danger';
  run: () => Promise<void>;
}

const EXCEL_HEADERS = [
  'S.No',
  'Pass ID',
  'Full Name',
  'Emp Code',
  'Department',
  'Adults',
  'Member Names',
  'Kids',
  'Kid Names',
  'Total Registered',
  'Entered Count',
  'Remaining (Not Arrived)',
  'Phone',
  'Note',
  'Gate Status',
  'Last Check-In Time',
  'Entry History',
  'Registered At',
];

const EXCEL_COL_WIDTHS = [
  { wch: 6 },
  { wch: 15 },
  { wch: 24 },
  { wch: 14 },
  { wch: 20 },
  { wch: 8 },
  { wch: 28 },
  { wch: 8 },
  { wch: 24 },
  { wch: 16 },
  { wch: 14 },
  { wch: 22 },
  { wch: 16 },
  { wch: 24 },
  { wch: 18 },
  { wch: 22 },
  { wch: 36 },
  { wch: 22 },
];

function formatEntryLogSummary(logs?: CheckInLogEntry[]): string {
  if (!Array.isArray(logs) || logs.length === 0) return '';
  return logs
    .map((entry) => {
      const label =
        entry.action === 'reset'
          ? 'Reset to 0'
          : entry.count > 0
            ? `+${entry.count} (Total ${entry.totalAfter})`
            : `Set to ${entry.totalAfter}`;
      return `${label} @ ${formatTimestamp(entry.at)}`;
    })
    .join(' | ');
}

export function HostDashboardView({
  adminId,
  partyConfig,
  guests,
  loadingGuests,
  guestsError,
  lastSyncedAt,
  onAdminAuthenticated,
  onLogout,
  onRefreshAll,
}: HostDashboardViewProps) {
  // Simple Admin ID & Password login / first-run setup state
  const [adminStatus, setAdminStatus] = useState<AdminStatusResponse | null>(null);
  const [loadingAdminStatus, setLoadingAdminStatus] = useState(true);
  const [inputAdminId, setInputAdminId] = useState('admin');
  const [inputPassword, setInputPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmAction | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [previewGuest, setPreviewGuest] = useState<GuestRecord | null>(null);

  useEffect(() => {
    let active = true;
    setLoadingAdminStatus(true);
    fetchAdminStatus()
      .then((status) => {
        if (active) setAdminStatus(status);
      })
      .catch(() => {
        if (active) setAdminStatus({ configured: false, source: 'none' });
      })
      .finally(() => {
        if (active) setLoadingAdminStatus(false);
      });
    return () => {
      active = false;
    };
  }, [adminId]);

  const handleAdminPasswordSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);

    const cleanId = inputAdminId.trim();
    if (cleanId.length < 3) {
      setAuthError('Please enter a valid Admin ID (at least 3 characters).');
      return;
    }
    if (inputPassword.length < 6) {
      setAuthError('Password must be at least 6 characters.');
      return;
    }

    const isSetupMode = Boolean(adminStatus && !adminStatus.configured);
    if (isSetupMode && inputPassword !== confirmPassword) {
      setAuthError('Passwords do not match.');
      return;
    }

    setAuthSubmitting(true);
    try {
      const result = isSetupMode
        ? await setupAdminCredentials(cleanId, inputPassword)
        : await loginAdminWithPassword(cleanId, inputPassword);
      setInputPassword('');
      setConfirmPassword('');
      setAdminStatus({
        configured: true,
        source: adminStatus?.source === 'env' ? 'env' : 'claimed',
      });
      onAdminAuthenticated(result.adminId);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const metrics = useMemo(() => {
    const totalFamilies = guests.length;
    const totalAdults = guests.reduce((sum, g) => sum + (g.memberCount || 0), 0);
    const totalKids = guests.reduce((sum, g) => sum + (g.kidsCount || 0), 0);
    const totalHeadcount = totalAdults + totalKids;

    let fullFamilies = 0;
    let partialFamilies = 0;
    let pendingFamilies = 0;
    let enteredHeadcount = 0;
    let remainingHeadcount = 0;

    for (const g of guests) {
      const total = getTotalRegistered(g);
      const entered = getCheckedInCount(g);
      const remaining = Math.max(0, total - entered);
      enteredHeadcount += entered;
      remainingHeadcount += remaining;
      if (entered >= total) {
        fullFamilies += 1;
      } else if (entered > 0) {
        partialFamilies += 1;
      } else {
        pendingFamilies += 1;
      }
    }

    return {
      totalFamilies,
      totalAdults,
      totalKids,
      totalHeadcount,
      fullFamilies,
      partialFamilies,
      pendingFamilies,
      checkedInPasses: fullFamilies + partialFamilies,
      enteredHeadcount,
      remainingHeadcount,
    };
  }, [guests]);

  const filteredGuests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return guests.filter((g) => {
      const total = getTotalRegistered(g);
      const entered = getCheckedInCount(g);
      if (filter === 'full' && entered < total) return false;
      if (filter === 'partial' && !(entered > 0 && entered < total)) return false;
      if (filter === 'pending' && entered > 0) return false;
      if (!q) return true;
      return (
        g.guestName.toLowerCase().includes(q) ||
        (g.empCode || '').toLowerCase().includes(q) ||
        (g.department || '').toLowerCase().includes(q) ||
        (g.memberNames || []).join(' ').toLowerCase().includes(q) ||
        (g.kidNames || []).join(' ').toLowerCase().includes(q) ||
        g.passId.toLowerCase().includes(q) ||
        (g.phone || '').toLowerCase().includes(q)
      );
    });
  }, [guests, searchQuery, filter]);

  const executeConfirmedAction = async () => {
    if (!pendingConfirm) return;
    setConfirmBusy(true);
    setStatusMessage(null);
    try {
      await pendingConfirm.run();
      setPendingConfirm(null);
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Operation failed. Please try again.',
      });
      setPendingConfirm(null);
    } finally {
      setConfirmBusy(false);
    }
  };

  const handleUpdateGuestCheckIn = async (
    guest: GuestRecord,
    payload: { addCount?: number; checkedInCount?: number; checkedIn?: boolean }
  ) => {
    setBusyAction(guest.passId);
    setStatusMessage(null);
    try {
      await setGuestCheckInAsAdmin(guest.passId, payload);
      await onRefreshAll();
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not update check-in status.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const requestDeleteGuest = (guest: GuestRecord) => {
    setPendingConfirm({
      title: `Remove ${guest.guestName}?`,
      description: `This permanently deletes Pass ${guest.passId} (${guest.guestName}, ${guest.memberCount} adults${(guest.kidsCount ?? 0) > 0 ? `, ${guest.kidsCount} kids` : ''}) from the guest list.`,
      confirmLabel: 'Remove Guest',
      variant: 'danger',
      run: async () => {
        await deleteGuestAsAdmin(guest.passId);
        await onRefreshAll();
        setStatusMessage({
          type: 'success',
          text: `Removed ${guest.guestName} (${guest.passId}) from the guest list.`,
        });
      },
    });
  };

  const handleExportExcel = () => {
    const buildRows = (records: GuestRecord[]) =>
      records.map((g, idx) => {
        const total = getTotalRegistered(g);
        const entered = getCheckedInCount(g);
        const remaining = Math.max(0, total - entered);
        const gateStatus =
          entered >= total
            ? 'All Checked In'
            : entered > 0
              ? `Partial (${entered}/${total})`
              : 'Pending';

        return [
          idx + 1,
          g.passId,
          g.guestName,
          g.empCode || '',
          g.department || '',
          g.memberCount || 0,
          (g.memberNames || []).join(', '),
          g.kidsCount ?? 0,
          (g.kidNames || []).join(', '),
          total,
          entered,
          remaining,
          g.phone || '',
          g.note || '',
          gateStatus,
          entered > 0 ? formatTimestamp(g.checkedInAt) : '',
          formatEntryLogSummary(g.checkInLogs),
          formatTimestamp(g.createdAt),
        ];
      });

    const workbook = XLSX.utils.book_new();

    const allSheet = XLSX.utils.aoa_to_sheet([EXCEL_HEADERS, ...buildRows(guests)]);
    allSheet['!cols'] = EXCEL_COL_WIDTHS;
    XLSX.utils.book_append_sheet(workbook, allSheet, 'All Registered');

    const enteredList = guests.filter((g) => getCheckedInCount(g) > 0);
    const enteredSheet = XLSX.utils.aoa_to_sheet([EXCEL_HEADERS, ...buildRows(enteredList)]);
    enteredSheet['!cols'] = EXCEL_COL_WIDTHS;
    XLSX.utils.book_append_sheet(workbook, enteredSheet, 'Entered Guests');

    const remainingList = guests.filter(
      (g) => getCheckedInCount(g) < getTotalRegistered(g)
    );
    const remainingSheet = XLSX.utils.aoa_to_sheet([EXCEL_HEADERS, ...buildRows(remainingList)]);
    remainingSheet['!cols'] = EXCEL_COL_WIDTHS;
    XLSX.utils.book_append_sheet(workbook, remainingSheet, 'Remaining & Pending');

    XLSX.writeFile(workbook, 'NewYear2027-Guest-Data.xlsx');
  };

  // --- Simple Admin ID & Password Login ---
  if (!adminId) {
    const isSetupMode = Boolean(adminStatus && !adminStatus.configured);
    return (
      <div className="max-w-md mx-auto px-6 py-16">
        <div className="bg-[#0C122B]/84 backdrop-blur-md border border-[#D4AF37]/25 rounded-xl p-7 sm:p-8 space-y-6">
          <div className="space-y-2 text-center">
            <p className="text-xs font-medium text-[#D4AF37]">
              JK Cement Ujjain Family · Admin
            </p>
            <h1 className="font-display text-4xl font-semibold text-[#F4F1EA]">
              Admin Login
            </h1>
            <p className="text-sm text-[#A09B90] leading-relaxed">
              Sign in with your Admin ID and Password to view registered guests, gate check-ins,
              and export Excel reports.
            </p>
          </div>

          {loadingAdminStatus ? (
            <p className="text-center text-xs text-[#A09B90] py-6">
              Checking admin login status...
            </p>
          ) : (
            <form onSubmit={handleAdminPasswordSubmit} className="space-y-4">
              {isSetupMode && (
                <div className="bg-[#D4AF37]/10 border border-[#D4AF37]/35 rounded p-3.5 text-xs text-[#F4F1EA] leading-relaxed">
                  <p className="font-semibold text-[#D4AF37] mb-1">First-Time Admin Setup</p>
                  <p className="text-[#C8C3B8]">
                    Enter your Admin ID and set your password below to activate the Admin page.
                  </p>
                </div>
              )}

              <div className="space-y-1.5">
                <label htmlFor="adminIdInput" className="block text-xs font-medium text-[#D7D2C8]">
                  Admin ID
                </label>
                <input
                  id="adminIdInput"
                  type="text"
                  required
                  autoComplete="username"
                  maxLength={50}
                  value={inputAdminId}
                  onChange={(e) => setInputAdminId(e.target.value)}
                  placeholder="admin"
                  className="w-full px-3.5 py-3 text-sm bg-[#0B0C10] border border-white/15 rounded text-[#F4F1EA] placeholder:text-[#6B675E] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="adminPasswordInput"
                  className="block text-xs font-medium text-[#D7D2C8]"
                >
                  Password
                </label>
                <div className="relative">
                  <input
                    id="adminPasswordInput"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete={isSetupMode ? 'new-password' : 'current-password'}
                    maxLength={128}
                    value={inputPassword}
                    onChange={(e) => setInputPassword(e.target.value)}
                    placeholder={
                      isSetupMode ? 'Create your admin password' : 'Enter admin password'
                    }
                    className="w-full pl-3.5 pr-11 py-3 text-sm bg-[#0B0C10] border border-white/15 rounded text-[#F4F1EA] placeholder:text-[#6B675E] focus:outline-none focus:border-[#D4AF37]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-[#A09B90] hover:text-[#F4F1EA]"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {isSetupMode && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="confirmAdminPasswordInput"
                    className="block text-xs font-medium text-[#D7D2C8]"
                  >
                    Confirm Password
                  </label>
                  <input
                    id="confirmAdminPasswordInput"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="new-password"
                    maxLength={128}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    className="w-full px-3.5 py-3 text-sm bg-[#0B0C10] border border-white/15 rounded text-[#F4F1EA] placeholder:text-[#6B675E] focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>
              )}

              {authError && (
                <p className="text-xs text-red-400 bg-red-500/10 border border-red-500/30 rounded px-3.5 py-2.5">
                  {authError}
                </p>
              )}

              <button
                type="submit"
                disabled={authSubmitting}
                className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold bg-[#D4AF37] text-[#0B0C10] rounded hover:bg-[#E5C558] transition-colors whitespace-nowrap disabled:opacity-60"
              >
                <KeyRound className="w-4 h-4" aria-hidden="true" />
                <span>
                  {authSubmitting
                    ? 'Verifying...'
                    : isSetupMode
                      ? 'Save Password & Open Admin'
                      : 'Sign In to Admin'}
                </span>
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-6 py-10 space-y-8">
      {/* Compact Admin Header */}
      <div className="bg-[#060A1C]/84 backdrop-blur-md border border-[#D4AF37]/25 rounded-xl px-6 py-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs font-semibold text-[#F6E29C]">Admin · {adminId}</p>
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-white">
            Guest Registration &amp; Entry Data
          </h1>
        </div>

        <button
          type="button"
          onClick={onLogout}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#C8C3B8] border border-white/15 rounded hover:bg-white/5 hover:text-white transition-colors whitespace-nowrap shrink-0"
        >
          <LogOut className="w-4 h-4" aria-hidden="true" />
          <span>Sign Out</span>
        </button>
      </div>

      {statusMessage && (
        <div
          className={`rounded-lg border px-5 py-4 text-sm flex items-start justify-between gap-4 ${
            statusMessage.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-200'
              : 'bg-red-500/10 border-red-500/35 text-red-200'
          }`}
        >
          <span>{statusMessage.text}</span>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            aria-label="Dismiss message"
            className="p-0.5 opacity-75 hover:opacity-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* KPI Summary Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-6 bg-[#060A1C]/84 backdrop-blur-md border border-[#D4AF37]/25 rounded-xl p-6">
        <div>
          <p className="text-xs font-semibold text-[#D6DBE8]">Registered Passes</p>
          <p className="font-mono text-3xl font-bold text-white tabular-nums mt-1">
            {metrics.totalFamilies}
          </p>
          <p className="text-xs text-[#A09B90] mt-1">
            {metrics.totalHeadcount} total ({metrics.totalAdults} adults, {metrics.totalKids} kids)
          </p>
        </div>
        <div>
          <p className="text-xs font-semibold text-[#D6DBE8]">Guests Entered</p>
          <p className="font-mono text-3xl font-bold text-emerald-400 tabular-nums mt-1">
            {metrics.enteredHeadcount}
          </p>
          <p className="text-xs text-[#A09B90] mt-1">
            {metrics.fullFamilies} full · {metrics.partialFamilies} partial passes
          </p>
        </div>
        <div>
          <p className="text-xs font-semibold text-[#D6DBE8]">Remaining / Not Arrived</p>
          <p className="font-mono text-3xl font-bold text-[#F6E29C] tabular-nums mt-1">
            {metrics.remainingHeadcount}
          </p>
          <p className="text-xs text-[#A09B90] mt-1">
            {metrics.pendingFamilies} not arrived · {metrics.partialFamilies} partial
          </p>
        </div>
        <div>
          <p className="text-xs font-semibold text-[#D6DBE8]">Active Checked-In Passes</p>
          <p className="font-mono text-3xl font-bold text-white tabular-nums mt-1">
            {metrics.checkedInPasses}{' '}
            <span className="text-xs font-sans font-medium text-[#A09B90]">
              / {metrics.totalFamilies}
            </span>
          </p>
          <p className="text-xs text-[#A09B90] mt-1">
            {metrics.totalHeadcount > 0
              ? `${Math.round((metrics.enteredHeadcount / metrics.totalHeadcount) * 100)}% headcount inside`
              : '0% headcount inside'}
          </p>
        </div>
      </section>

      {/* Error Banner */}
      {guestsError && (
        <div className="rounded-lg border border-red-500/40 bg-red-500/15 px-5 py-4 text-sm text-red-200 flex flex-wrap items-center justify-between gap-4">
          <p className="leading-relaxed">{guestsError}</p>
          <button
            type="button"
            onClick={() => void onRefreshAll()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-red-500/20 border border-red-400/40 text-white rounded hover:bg-red-500/30 whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Retry Load</span>
          </button>
        </div>
      )}

      {/* Guest Table Controls & Directory */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search
              className="w-4 h-4 text-[#A09B90] absolute left-3.5 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name, emp code, dept, member, pass ID..."
              className="w-full pl-10 pr-4 py-2.5 text-sm bg-[#0C122B]/80 backdrop-blur-md border border-white/15 rounded text-[#F4F1EA] placeholder:text-[#6B675E] focus:outline-none focus:border-[#D4AF37]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {lastSyncedAt && (
              <span className="text-xs text-[#C8C3B8] font-mono tabular-nums">
                Updated · {lastSyncedAt.toLocaleTimeString('en-IN')}
              </span>
            )}

            <div className="inline-flex flex-wrap items-center p-1 bg-[#0C122B]/80 backdrop-blur-md border border-[#D4AF37]/20 rounded-md">
              {(
                [
                  ['all', 'All'],
                  ['full', 'All In'],
                  ['partial', `Partial (${metrics.partialFamilies})`],
                  ['pending', 'Not Arrived'],
                ] as [FilterKey, string][]
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    filter === key
                      ? 'bg-[#D4AF37] text-[#0B0C10]'
                      : 'text-[#A09B90] hover:text-[#F4F1EA]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void onRefreshAll()}
              disabled={loadingGuests}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#F4F1EA] border border-white/15 rounded hover:bg-white/5 transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loadingGuests ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>

            <button
              type="button"
              onClick={handleExportExcel}
              disabled={guests.length === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#D4AF37] text-[#0B0C10] rounded hover:bg-[#E5C558] transition-colors whitespace-nowrap disabled:opacity-40"
            >
              <FileSpreadsheet className="w-4 h-4" aria-hidden="true" />
              <span>Export Excel (.xlsx)</span>
            </button>
          </div>
        </div>

        {/* Guest Directory Table */}
        <div className="bg-[#0C122B]/80 backdrop-blur-md border border-[#D4AF37]/20 rounded-lg overflow-hidden">
          {loadingGuests && guests.length === 0 ? (
            <div className="p-10 text-center text-sm text-[#A09B90]">Loading guest data...</div>
          ) : filteredGuests.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <p className="text-sm font-medium text-[#F4F1EA]">No matching guests found</p>
              <p className="text-xs text-[#A09B90]">
                {guests.length === 0
                  ? 'New registrations from the Invitation page will appear here automatically.'
                  : 'Try clearing your search or filter selection.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/10 text-xs text-[#A09B90]">
                    <th className="py-3.5 px-4 font-medium">Guest &amp; Employee Info</th>
                    <th className="py-3.5 px-4 font-medium">Pass ID</th>
                    <th className="py-3.5 px-4 font-medium">Adults / Kids &amp; Names</th>
                    <th className="py-3.5 px-4 font-medium">Phone</th>
                    <th className="py-3.5 px-4 font-medium">Gate Status</th>
                    <th className="py-3.5 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/8 text-sm">
                  {filteredGuests.map((guest) => {
                    const total = getTotalRegistered(guest);
                    const entered = getCheckedInCount(guest);
                    const remaining = Math.max(0, total - entered);
                    const isFull = remaining === 0;
                    const isPartial = entered > 0 && remaining > 0;
                    const isBusy = busyAction === guest.passId;

                    return (
                      <tr key={guest.passId} className="hover:bg-white/[0.02] transition-colors">
                        <td className="py-3.5 px-4">
                          <p className="font-semibold text-[#F4F1EA]">{guest.guestName}</p>
                          <p className="text-xs text-[#A09B90]">
                            {guest.empCode || 'No Emp Code'}
                            {guest.department ? ` · ${guest.department}` : ''}
                          </p>
                        </td>
                        <td className="py-3.5 px-4 font-mono text-xs text-[#D4AF37] tabular-nums whitespace-nowrap">
                          {guest.passId}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-[#C8C3B8]">
                          <p className="font-mono text-[#F4F1EA] tabular-nums">
                            {guest.memberCount} {guest.memberCount === 1 ? 'Adult' : 'Adults'}
                            {(guest.kidsCount ?? 0) > 0
                              ? ` · ${guest.kidsCount} ${guest.kidsCount === 1 ? 'Kid' : 'Kids'}`
                              : ''}
                          </p>
                          {guest.memberNames && guest.memberNames.length > 0 && (
                            <p className="text-[#A09B90] mt-0.5">
                              Members: {guest.memberNames.join(', ')}
                            </p>
                          )}
                          {guest.kidNames && guest.kidNames.length > 0 && (
                            <p className="text-[#A09B90] mt-0.5">
                              Kids: {guest.kidNames.join(', ')}
                            </p>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-[#C8C3B8]">
                          <p>{guest.phone || '—'}</p>
                          {guest.note && <p className="text-[#A09B90] mt-0.5">{guest.note}</p>}
                        </td>
                        <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                          {isFull ? (
                            <div>
                              <p className="text-emerald-400 font-semibold font-mono tabular-nums">
                                {entered}/{total} Entered (All In)
                              </p>
                              <p className="text-[#A09B90] mt-0.5">
                                {formatTimestamp(guest.checkedInAt)}
                              </p>
                            </div>
                          ) : isPartial ? (
                            <div>
                              <p className="text-[#F6E29C] font-semibold font-mono tabular-nums">
                                {entered}/{total} Entered · {remaining} Remaining
                              </p>
                              <p className="text-[#A09B90] mt-0.5">
                                Last: {formatTimestamp(guest.checkedInAt)}
                              </p>
                            </div>
                          ) : (
                            <div>
                              <p className="text-[#A09B90] font-mono tabular-nums">
                                0/{total} Pending
                              </p>
                              <p className="text-[#6B675E] mt-0.5">Not arrived yet</p>
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setPreviewGuest(guest)}
                              title="View QR Pass"
                              className="p-2 text-[#C8C3B8] hover:text-[#D4AF37] rounded hover:bg-white/5 transition-colors"
                            >
                              <QrCode className="w-4 h-4" />
                            </button>

                            {remaining > 0 && total > 1 && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void handleUpdateGuestCheckIn(guest, { addCount: 1 })
                                }
                                title="Check in 1 arriving guest"
                                className="px-2 py-1.5 text-xs font-mono font-semibold rounded border border-[#D4AF37]/45 text-[#F6E29C] hover:bg-[#D4AF37]/15 transition-colors disabled:opacity-50"
                              >
                                +1
                              </button>
                            )}

                            {remaining > 0 && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void handleUpdateGuestCheckIn(guest, { addCount: remaining })
                                }
                                title={
                                  entered > 0
                                    ? `Check in remaining ${remaining}`
                                    : `Check in all ${total}`
                                }
                                className="px-2.5 py-1.5 text-xs font-medium rounded border border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10 transition-colors disabled:opacity-50"
                              >
                                {entered > 0 ? `+${remaining} All` : 'All In'}
                              </button>
                            )}

                            {entered > 1 && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void handleUpdateGuestCheckIn(guest, {
                                    checkedInCount: entered - 1,
                                  })
                                }
                                title="Reduce entered count by 1"
                                className="px-2 py-1.5 text-xs font-mono rounded border border-white/15 text-[#A09B90] hover:text-[#F4F1EA] hover:bg-white/5 transition-colors disabled:opacity-50"
                              >
                                -1
                              </button>
                            )}

                            {entered > 0 && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void handleUpdateGuestCheckIn(guest, { checkedInCount: 0 })
                                }
                                title="Reset entry count to 0"
                                className="px-2.5 py-1.5 text-xs font-medium rounded border border-white/15 text-[#A09B90] hover:text-[#F4F1EA] hover:bg-white/5 transition-colors disabled:opacity-50"
                              >
                                Reset
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => requestDeleteGuest(guest)}
                              title="Remove guest"
                              className="p-2 text-[#A09B90] hover:text-red-400 rounded hover:bg-white/5 transition-colors"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* QR Pass Preview Modal */}
      {previewGuest && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <div className="relative w-full max-w-2xl my-8">
            <button
              type="button"
              onClick={() => setPreviewGuest(null)}
              aria-label="Close QR pass preview"
              className="absolute -top-11 right-0 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#F4F1EA] bg-[#13151C] border border-white/15 rounded hover:bg-white/10"
            >
              <X className="w-4 h-4" />
              <span>Close</span>
            </button>
            <QRPassCard pass={previewGuest} partyConfig={partyConfig} />
          </div>
        </div>
      )}

      {/* Confirmation Modal */}
      <ConfirmModal
        open={Boolean(pendingConfirm)}
        title={pendingConfirm?.title || ''}
        description={pendingConfirm?.description || ''}
        details={pendingConfirm?.details}
        confirmLabel={pendingConfirm?.confirmLabel || 'Confirm'}
        variant={pendingConfirm?.variant}
        busy={confirmBusy}
        onConfirm={executeConfirmedAction}
        onCancel={() => setPendingConfirm(null)}
      />
    </div>
  );
}
