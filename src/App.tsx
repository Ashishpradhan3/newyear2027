import { Menu, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GateScannerView } from './components/GateScannerView';
import { HostDashboardView } from './components/HostDashboardView';
import { InvitationView } from './components/InvitationView';
import { NewYearLiveWallpaper } from './components/NewYearLiveWallpaper';
import { fetchAdminGuests, logoutAdminSession } from './lib/adminAuth';
import { getPartyConfig, getPassById, normalizePassId } from './lib/passService';
import {
  DEFAULT_PARTY_CONFIG,
  JK_CEMENT_LOGO,
  type AppTab,
  type GuestPass,
  type GuestRecord,
  type PartyConfig,
} from './types';

function AppShell() {
  const [activeTab, setActiveTab] = useState<AppTab>('invitation');
  const [focusRsvpFlag, setFocusRsvpFlag] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Public Invitation & Deep-Linked Pass State
  const [partyConfig, setPartyConfig] = useState<PartyConfig>(DEFAULT_PARTY_CONFIG);
  const [activePass, setActivePass] = useState<GuestPass | null>(null);

  // Admin Session & Guest Data State
  const [adminId, setAdminId] = useState<string | null>(null);
  const [guests, setGuests] = useState<GuestRecord[]>([]);
  const [loadingGuests, setLoadingGuests] = useState(false);
  const [guestsError, setGuestsError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);

  const isAdmin = Boolean(adminId);

  // Load public party config + optional ?pass= deep link on mount
  useEffect(() => {
    let active = true;

    void getPartyConfig().then((cfg) => {
      if (!active) return;
      setPartyConfig(cfg);
    });

    const params = new URLSearchParams(window.location.search);
    const passParam = params.get('pass');
    if (passParam) {
      const normalized = normalizePassId(passParam);
      if (normalized.length >= 6) {
        void getPassById(normalized).then((found) => {
          if (active && found) {
            setActivePass(found);
            setActiveTab('rsvp');
            setFocusRsvpFlag(true);
          }
        });
      }
    }

    return () => {
      active = false;
    };
  }, []);

  const refreshAdminGuests = useCallback(async () => {
    if (!isAdmin) return;
    setLoadingGuests(true);
    setGuestsError(null);
    try {
      const roster = await fetchAdminGuests();
      setGuests(roster);
      setLastSyncedAt(new Date());
    } catch (err) {
      console.error('Failed to load guest data:', err);
      setGuestsError(err instanceof Error ? err.message : 'Could not load guest list.');
    } finally {
      setLoadingGuests(false);
    }
  }, [isAdmin]);

  // Load guest list immediately whenever Admin signs in or opens the Admin tab
  useEffect(() => {
    if (!isAdmin) {
      setGuests([]);
      setGuestsError(null);
      setLastSyncedAt(null);
      setLoadingGuests(false);
      return;
    }
    void refreshAdminGuests();
  }, [isAdmin, activeTab, refreshAdminGuests]);

  const handleLogout = async () => {
    await logoutAdminSession();
    setAdminId(null);
    setGuests([]);
    setGuestsError(null);
    setLastSyncedAt(null);
  };

  const navigateTo = (tab: AppTab) => {
    setMobileMenuOpen(false);
    if (tab === 'rsvp') {
      setActiveTab('invitation');
      setFocusRsvpFlag(false);
      window.setTimeout(() => setFocusRsvpFlag(true), 20);
      return;
    }
    setFocusRsvpFlag(false);
    setActiveTab(tab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const navItems: Array<{ id: AppTab; label: string }> = [
    { id: 'invitation', label: 'Invitation' },
    { id: 'rsvp', label: 'RSVP Pass' },
    { id: 'scanner', label: 'Gate Scanner' },
    { id: 'host', label: 'Admin' },
  ];

  return (
    <div className="relative min-h-screen text-[#F4F1EA] flex flex-col">
      {/* Full-Screen New Year 2027 Live Wallpaper */}
      <NewYearLiveWallpaper />

      <div className="relative z-10 min-h-screen flex flex-col">
        {/* Strict 1-Row, 3-Zone Top Bar Contract */}
        <header className="sticky top-0 z-40 bg-[#070B1E]/85 backdrop-blur-md border-b border-[#D4AF37]/25">
          <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
            {/* Zone 1: Single text element wordmark */}
            <button
              type="button"
              onClick={() => navigateTo('invitation')}
              className="font-display text-xl sm:text-2xl font-bold tracking-tight text-white hover:text-[#F6E29C] transition-colors whitespace-nowrap shrink-0"
            >
              JK Cement Ujjain
            </button>

            {/* Zone 2: 4 concise single-line text navigation links */}
            <nav
              aria-label="Primary navigation"
              className="hidden md:flex items-center gap-7 text-sm font-semibold"
            >
              {navItems.map((item) => {
                const isCurrent =
                  (item.id === 'invitation' && activeTab === 'invitation' && !focusRsvpFlag) ||
                  (item.id === 'rsvp' && activeTab === 'invitation' && focusRsvpFlag) ||
                  activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigateTo(item.id)}
                    className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                      isCurrent
                        ? 'border-[#D4AF37] text-white'
                        : 'border-transparent text-[#D0D4E0] hover:text-white'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </nav>

            {/* Zone 3: 1 primary CTA action */}
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => navigateTo(activeTab === 'host' ? 'scanner' : 'rsvp')}
                className="px-4 py-2 text-xs font-semibold bg-[#D4AF37] text-[#0B0C10] rounded hover:bg-[#E5C558] transition-colors whitespace-nowrap shrink-0"
              >
                {activeTab === 'host' ? 'Open Scanner' : 'Get QR Pass'}
              </button>

              <button
                type="button"
                onClick={() => setMobileMenuOpen((v) => !v)}
                aria-label="Toggle navigation menu"
                className="md:hidden p-2 text-[#F4F1EA] hover:text-[#D4AF37] transition-colors"
              >
                {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
              </button>
            </div>
          </div>

          {/* Compact Mobile Dropdown Navigation */}
          {mobileMenuOpen && (
            <div className="md:hidden border-t border-[#D4AF37]/20 bg-[#0C1129]/90 backdrop-blur-md px-6 py-3 flex flex-col gap-1">
              {navItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTo(item.id)}
                  className="text-left py-2.5 text-sm font-medium text-[#F4F1EA] hover:text-[#D4AF37] transition-colors"
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}
        </header>

        {/* Main Content */}
        <main className="flex-1">
          {(activeTab === 'invitation' || activeTab === 'rsvp') && (
            <InvitationView
              partyConfig={partyConfig}
              initialPass={activePass}
              focusRsvp={focusRsvpFlag}
              onPassCreated={(created) => {
                setActivePass(created);
                if (isAdmin) {
                  void refreshAdminGuests();
                }
              }}
            />
          )}

          {activeTab === 'scanner' && (
            <GateScannerView
              isAdmin={isAdmin}
              onGoToAdmin={() => navigateTo('host')}
              onCheckInUpdated={() => {
                if (isAdmin) {
                  void refreshAdminGuests();
                }
              }}
            />
          )}

          {activeTab === 'host' && (
            <HostDashboardView
              adminId={adminId}
              partyConfig={partyConfig}
              guests={guests}
              loadingGuests={loadingGuests}
              guestsError={guestsError}
              lastSyncedAt={lastSyncedAt}
              onAdminAuthenticated={setAdminId}
              onLogout={handleLogout}
              onRefreshAll={refreshAdminGuests}
            />
          )}
        </main>

        {/* Quiet Editorial Footer */}
        <footer className="border-t border-[#D4AF37]/25 bg-[#070B1E]/85 backdrop-blur-md py-8 px-6">
          <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-4 text-xs sm:text-sm text-[#D6D9E4]">
            <div className="flex items-center gap-3">
              <div className="bg-white rounded px-2.5 py-1">
                <img
                  src={JK_CEMENT_LOGO}
                  alt="JK Cement Logo"
                  className="h-5 w-auto block"
                />
              </div>
              <span className="font-display text-base font-bold text-white">
                {partyConfig.hostName} · {partyConfig.eventTitle}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-medium">
              <span>{partyConfig.eventDate}</span>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => navigateTo('host')}
                className="text-[#F6E29C] hover:text-white transition-colors font-semibold"
              >
                Created By Ashish Pradhan
              </button>
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppShell />
    </ErrorBoundary>
  );
}
