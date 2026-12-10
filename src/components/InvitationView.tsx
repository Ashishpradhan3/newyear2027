import confetti from 'canvas-confetti';
import { ArrowRight, Minus, Plus, Search } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useState, type FormEvent } from 'react';
import {
  formatFirestoreUserError,
  getPassById,
  normalizePassId,
  registerGuestPass,
} from '../lib/passService';
import { JK_CEMENT_LOGO, type GuestPass, type PartyConfig } from '../types';
import { QRPassCard } from './QRPassCard';

const LOUNGE_IMAGE = '/src/assets/images/venue_lounge_ambiance_1796641264838.jpg';

const AMBIENT_EMBERS = [
  { left: '12%', bottom: '18%', size: 4, duration: '6.8s', delay: '0s' },
  { left: '26%', bottom: '10%', size: 3, duration: '8.2s', delay: '1.2s' },
  { left: '44%', bottom: '22%', size: 5, duration: '7.4s', delay: '2.1s' },
  { left: '61%', bottom: '12%', size: 3, duration: '6.5s', delay: '0.7s' },
  { left: '76%', bottom: '25%', size: 4, duration: '8.8s', delay: '1.8s' },
  { left: '88%', bottom: '14%', size: 5, duration: '7.1s', delay: '2.9s' },
];

interface InvitationViewProps {
  partyConfig: PartyConfig;
  initialPass: GuestPass | null;
  focusRsvp?: boolean;
  onPassCreated: (pass: GuestPass) => void;
}

interface CountdownParts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  isMidnightReached: boolean;
}

function getCountdownTo2027(): CountdownParts {
  // Midnight 1 January 2027 in India Standard Time (Ujjain)
  const target = new Date('2027-01-01T00:00:00+05:30').getTime();
  const diff = Math.max(0, target - Date.now());
  const days = Math.floor(diff / (1000 * 60 * 60 * 24));
  const hours = Math.floor((diff / (1000 * 60 * 60)) % 24);
  const minutes = Math.floor((diff / (1000 * 60)) % 60);
  const seconds = Math.floor((diff / 1000) % 60);
  return { days, hours, minutes, seconds, isMidnightReached: diff === 0 };
}

export function InvitationView({
  partyConfig,
  initialPass,
  focusRsvp = false,
  onPassCreated,
}: InvitationViewProps) {
  const [countdown, setCountdown] = useState<CountdownParts>(getCountdownTo2027);
  const [loungeImgFailed, setLoungeImgFailed] = useState(false);

  // RSVP Form State
  const [guestName, setGuestName] = useState('');
  const [empCode, setEmpCode] = useState('');
  const [department, setDepartment] = useState('');
  const [memberCount, setMemberCount] = useState(1);
  const [memberNames, setMemberNames] = useState<string[]>([]);
  const [kidsCount, setKidsCount] = useState(0);
  const [kidNames, setKidNames] = useState<string[]>([]);
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Active Pass State (created or retrieved)
  const [activePass, setActivePass] = useState<GuestPass | null>(initialPass);

  // Lookup Existing Pass State
  const [lookupCode, setLookupCode] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);

  useEffect(() => {
    setActivePass(initialPass);
  }, [initialPass]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setCountdown(getCountdownTo2027());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (focusRsvp) {
      const el = document.getElementById('rsvp-section');
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  }, [focusRsvp]);

  const scrollToRsvp = () => {
    const el = document.getElementById('rsvp-section');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const updateMemberCount = (next: number) => {
    const clamped = Math.max(1, Math.min(20, next));
    setMemberCount(clamped);
    const additionalNeeded = Math.max(0, clamped - 1);
    setMemberNames((prev) => {
      if (prev.length === additionalNeeded) return prev;
      if (prev.length < additionalNeeded) {
        return [...prev, ...Array(additionalNeeded - prev.length).fill('')];
      }
      return prev.slice(0, additionalNeeded);
    });
  };

  const updateKidsCount = (next: number) => {
    const clamped = Math.max(0, Math.min(15, next));
    setKidsCount(clamped);
    setKidNames((prev) => {
      if (prev.length === clamped) return prev;
      if (prev.length < clamped) {
        return [...prev, ...Array(clamped - prev.length).fill('')];
      }
      return prev.slice(0, clamped);
    });
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const cleanGuest = guestName.trim();
    const cleanEmpCode = empCode.trim();
    const cleanDept = department.trim();
    const cleanPhone = phone.trim();

    if (cleanGuest.length < 2) {
      setFormError('Please enter your full name.');
      return;
    }
    if (cleanEmpCode.length < 1) {
      setFormError('Please enter your Employee Code.');
      return;
    }
    if (cleanDept.length < 2) {
      setFormError('Please enter your Department.');
      return;
    }

    const expectedExtraMembers = Math.max(0, memberCount - 1);
    const trimmedMemberNames = memberNames.slice(0, expectedExtraMembers).map((n) => n.trim());
    if (
      trimmedMemberNames.length < expectedExtraMembers ||
      trimmedMemberNames.some((n) => n.length < 1)
    ) {
      setFormError('Please enter the name of every accompanying adult member.');
      return;
    }

    const trimmedKidNames = kidNames.slice(0, kidsCount).map((n) => n.trim());
    if (trimmedKidNames.length < kidsCount || trimmedKidNames.some((n) => n.length < 1)) {
      setFormError('Please enter the name of every attending kid.');
      return;
    }

    if (cleanPhone.length === 0) {
      setFormError('Please enter your Phone / WhatsApp number.');
      return;
    }
    if (cleanPhone.replace(/\D/g, '').length < 10) {
      setFormError('Please enter a valid 10-digit Phone / WhatsApp number.');
      return;
    }

    const cleanedMemberNames = trimmedMemberNames;
    const cleanedKidNames = trimmedKidNames;

    setSubmitting(true);
    try {
      const created = await registerGuestPass({
        guestName: cleanGuest,
        familyName: cleanGuest,
        empCode: cleanEmpCode,
        department: cleanDept,
        memberCount,
        memberNames: cleanedMemberNames,
        kidsCount,
        kidNames: cleanedKidNames,
        foodPreference: 'Veg',
        phone: cleanPhone,
        note: note.trim(),
        source: 'web_form',
        syncedToGoogle: false,
      });

      setActivePass(created);
      onPassCreated(created);

      // Update URL cleanly with ?pass= so refreshing keeps their QR pass visible
      const url = new URL(window.location.href);
      url.searchParams.set('pass', created.passId);
      window.history.replaceState({}, '', url.toString());

      // Subtle celebration if user does not prefer reduced motion
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        void confetti({
          particleCount: 55,
          spread: 65,
          origin: { y: 0.7 },
          colors: ['#D4AF37', '#F4F1EA', '#E5C558'],
        });
      }
    } catch (err) {
      console.error('RSVP registration failed:', err);
      setFormError(
        `Could not save your registration to the database: ${formatFirestoreUserError(err)}`
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleLookupPass = async (e: FormEvent) => {
    e.preventDefault();
    setLookupError(null);
    const code = normalizePassId(lookupCode);
    if (code.length < 6) {
      setLookupError('Enter a valid Pass ID such as NY27-A8K2P9.');
      return;
    }
    setLookupLoading(true);
    try {
      const found = await getPassById(code);
      if (!found) {
        setLookupError(`No pass found for ${code}. Check the code or register below.`);
      } else {
        setActivePass(found);
        const url = new URL(window.location.href);
        url.searchParams.set('pass', found.passId);
        window.history.replaceState({}, '', url.toString());
      }
    } catch {
      setLookupError('Unable to retrieve pass right now. Please try again.');
    } finally {
      setLookupLoading(false);
    }
  };

  const handleResetForNewGuest = () => {
    setActivePass(null);
    setGuestName('');
    setEmpCode('');
    setDepartment('');
    setMemberCount(1);
    setMemberNames([]);
    setKidsCount(0);
    setKidNames([]);
    setPhone('');
    setNote('');
    const url = new URL(window.location.href);
    url.searchParams.delete('pass');
    window.history.replaceState({}, '', url.toString());
  };

  return (
    <div className="space-y-20 pb-20">
      {/* 1. Grand Hero Section — JK Cement Ujjain Family New Year 2027 */}
      <section className="relative overflow-hidden border-b border-[#D4AF37]/20">
        <div className="absolute inset-0">
          <div className="absolute inset-0 bg-gradient-to-b from-[#070A1A]/20 via-transparent to-[#070A1A]/45" />

          {/* Subtle champagne-gold floating embers */}
          <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
            {AMBIENT_EMBERS.map((ember, idx) => (
              <span
                key={idx}
                className="ember-particle absolute rounded-full bg-[#F6E29C]"
                style={
                  {
                    left: ember.left,
                    bottom: ember.bottom,
                    width: `${ember.size}px`,
                    height: `${ember.size}px`,
                    boxShadow: '0 0 12px rgba(212, 175, 55, 0.85)',
                    '--ember-duration': ember.duration,
                    '--ember-delay': ember.delay,
                  } as React.CSSProperties
                }
              />
            ))}
          </div>
        </div>

        <div className="relative max-w-6xl mx-auto px-6 pt-12 pb-16 sm:pt-20 sm:pb-22">
          {/* Hero Content Panel with Frosted Midnight Glass for High Legibility Over Video */}
          <div className="max-w-3xl bg-[#060A1C]/68 backdrop-blur-md border border-[#D4AF37]/30 rounded-xl p-6 sm:p-8 shadow-[0_20px_60px_rgba(0,0,0,0.55)]">
            {/* Animated JK Cement Ujjain Family Brand Crest */}
            <motion.div
              initial={{ opacity: 0, y: 18, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
              className="flex flex-wrap items-center gap-5 pb-6"
            >
              <motion.div
                whileHover={{ scale: 1.03 }}
                transition={{ duration: 0.25 }}
                className="relative overflow-hidden bg-white rounded-lg px-4 py-2.5 border border-[#D4AF37]/70 shadow-[0_10px_35px_rgba(212,175,55,0.25)]"
              >
                <img
                  src={JK_CEMENT_LOGO}
                  alt="JK Cement Official Logo"
                  className="h-9 sm:h-11 w-auto block relative z-10"
                />
                <span
                  aria-hidden="true"
                  className="jk-crest-sheen pointer-events-none absolute inset-y-0 left-0 w-16 bg-gradient-to-r from-transparent via-[#D4AF37]/35 to-transparent z-20"
                />
              </motion.div>

              <div className="space-y-0.5">
                <p className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight text-video-crisp">
                  {partyConfig.hostName}
                </p>
                <p className="text-xs sm:text-sm text-[#F6E29C] font-semibold">
                  {partyConfig.eventDate} · Grand Gala Invitation
                </p>
              </div>
            </motion.div>

            <div className="space-y-5">
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.75, delay: 0.12, ease: [0.16, 1, 0.3, 1] }}
                className="space-y-2"
              >
                <p className="font-display text-5xl sm:text-7xl font-extrabold tracking-tight leading-[1.02] text-gold-shimmer">
                  New Year 2027
                </p>
                <h1 className="font-display text-2xl sm:text-4xl font-bold tracking-tight text-white leading-[1.15] text-video-crisp">
                  {partyConfig.eventTitle}
                </h1>
              </motion.div>

              <motion.p
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.7, delay: 0.24, ease: [0.16, 1, 0.3, 1] }}
                className="text-sm sm:text-base font-medium text-[#EEF0F6] leading-relaxed max-w-2xl"
              >
                {partyConfig.welcomeNote}
              </motion.p>

              <motion.div
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.65, delay: 0.34, ease: [0.16, 1, 0.3, 1] }}
                className="pt-2 flex flex-wrap items-center gap-4"
              >
                <button
                  type="button"
                  onClick={scrollToRsvp}
                  className="inline-flex items-center gap-2.5 px-6 py-3.5 text-sm font-bold bg-[#D4AF37] text-[#070A1A] rounded hover:bg-[#E5C558] transition-colors whitespace-nowrap shrink-0 shadow-[0_8px_28px_rgba(212,175,55,0.35)]"
                >
                  <span>Register &amp; Get QR Pass</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </motion.div>
            </div>
          </div>

          {/* Grand New Year 2027 Countdown Showcase */}
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.7, delay: 0.42, ease: [0.16, 1, 0.3, 1] }}
            className="mt-10 space-y-6"
          >
            <div className="bg-[#060A1C]/82 backdrop-blur-md border border-[#D4AF37]/40 rounded-xl p-5 sm:p-7 shadow-[0_20px_55px_rgba(0,0,0,0.55)]">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-5 border-b border-white/10">
                <p className="font-display text-xl sm:text-2xl font-semibold text-[#F4F1EA]">
                  Countdown to New Year 2027
                </p>
                <p className="text-xs font-mono text-[#D4AF37] tabular-nums">
                  1 Jan 2027 · 12:00 AM IST
                </p>
              </div>

              {countdown.isMidnightReached ? (
                <div className="py-8 text-center space-y-2">
                  <p className="font-display text-4xl sm:text-5xl font-bold text-gold-shimmer">
                    Happy New Year 2027!
                  </p>
                  <p className="text-sm text-[#DDD8CE]">
                    Welcome 2027 with the JK Cement Ujjain Family!
                  </p>
                </div>
              ) : (
                <div className="pt-6">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5 sm:gap-5">
                    {[
                      { label: 'Days', value: String(countdown.days).padStart(2, '0') },
                      { label: 'Hours', value: String(countdown.hours).padStart(2, '0') },
                      { label: 'Minutes', value: String(countdown.minutes).padStart(2, '0') },
                      { label: 'Seconds', value: String(countdown.seconds).padStart(2, '0') },
                    ].map((unit) => (
                      <div
                        key={unit.label}
                        className="relative overflow-hidden rounded-lg bg-gradient-to-b from-[#131A3D]/90 to-[#090D22]/95 border border-[#D4AF37]/40 pt-5 pb-4 px-3 text-center shadow-[inset_0_1px_0_rgba(246,226,156,0.3)]"
                      >
                        {/* Split-flap chronometer center hairline */}
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-x-0 top-[46%] h-px bg-black/45"
                        />
                        <div className="relative h-12 sm:h-16 flex items-center justify-center overflow-hidden">
                          <AnimatePresence mode="popLayout" initial={false}>
                            <motion.span
                              key={`${unit.label}-${unit.value}`}
                              initial={{ y: -22, opacity: 0, scale: 0.92 }}
                              animate={{ y: 0, opacity: 1, scale: 1 }}
                              exit={{ y: 22, opacity: 0, scale: 0.92 }}
                              transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
                              className="font-mono text-4xl sm:text-5xl lg:text-6xl font-bold tracking-tight tabular-nums text-gold-shimmer leading-none"
                            >
                              {unit.value}
                            </motion.span>
                          </AnimatePresence>
                        </div>
                        <p className="mt-2.5 text-xs font-semibold tracking-wider text-[#E2E6F0]">
                          {unit.label}
                        </p>
                      </div>
                    ))}
                  </div>

                  {/* Subtle 60-Second Live Progress Bar */}
                  <div className="mt-5 h-1 w-full rounded-full bg-white/15 overflow-hidden">
                    <motion.div
                      className="h-full w-full origin-left bg-gradient-to-r from-[#B88C24] via-[#F6E29C] to-[#D4AF37]"
                      animate={{ scaleX: Math.max(0.02, (60 - countdown.seconds) / 60) }}
                      transition={{ duration: 0.45, ease: 'easeOut' }}
                    />
                  </div>
                </div>
              )}

              {/* Event Logistics Strip */}
              <div className="mt-6 pt-5 border-t border-white/15 grid grid-cols-1 sm:grid-cols-3 gap-5">
                <div>
                  <p className="text-xs font-semibold text-[#F6E29C]">Time</p>
                  <p className="text-sm font-semibold text-white mt-1">
                    {partyConfig.eventTime}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-semibold text-[#F6E29C]">Venue</p>
                  <p className="text-sm font-semibold text-white mt-1">
                    {partyConfig.venueName}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-semibold text-[#F6E29C]">Dress Code</p>
                  <p className="text-sm font-semibold text-white mt-1">
                    {partyConfig.dressCode || 'Festive Evening'}
                  </p>
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      </section>

      {/* 2. Celebration Evening Details — Balanced 2-Column Editorial Split */}
      <section className="max-w-6xl mx-auto px-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-5 relative rounded-lg overflow-hidden border border-white/10 min-h-[280px]">
            {!loungeImgFailed ? (
              <img
                src={LOUNGE_IMAGE}
                alt="Candlelit New Year celebration dining lounge with brass chandeliers"
                referrerPolicy="no-referrer"
                onError={() => setLoungeImgFailed(true)}
                className="w-full h-full lg:h-full object-cover"
              />
            ) : (
              <div className="w-full h-full bg-[#13151C] flex items-center justify-center p-8 text-center">
                <p className="font-display text-2xl text-[#D4AF37]">{partyConfig.venueName}</p>
              </div>
            )}
          </div>

          <div className="lg:col-span-7 bg-[#060A1C]/84 backdrop-blur-md border border-[#D4AF37]/25 rounded-xl p-6 sm:p-8 flex flex-col justify-between space-y-8 shadow-[0_16px_48px_rgba(0,0,0,0.45)]">
            <div className="space-y-3">
              <p className="text-xs font-semibold text-[#F6E29C]">How Entry Confirmation Works</p>
              <h2 className="font-display text-3xl sm:text-4xl font-bold text-white">
                Simple 3-Step Family QR Entry
              </h2>
              <p className="text-sm sm:text-base font-medium text-[#D6DBE8] leading-relaxed">
                Every family receives a personal digital pass linked directly to the host&apos;s guest
                list so arrival at the gate takes just two seconds.
              </p>
            </div>

            <div className="space-y-6 border-t border-white/15 pt-6">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
                <div className="space-y-1.5">
                  <p className="font-mono text-xs font-bold text-[#F6E29C]">01.</p>
                  <h3 className="text-sm font-bold text-white">Fill Registration Form</h3>
                  <p className="text-xs text-[#D6DBE8] leading-relaxed">
                    Enter your name, Emp Code, Department, attending members, and kids details.
                  </p>
                </div>
                <div className="space-y-1.5">
                  <p className="font-mono text-xs font-bold text-[#F6E29C]">02.</p>
                  <h3 className="text-sm font-bold text-white">Save Your QR Pass</h3>
                  <p className="text-xs text-[#D6DBE8] leading-relaxed">
                    Download your VIP invitation card with your unique QR code directly to your phone.
                  </p>
                </div>
                <div className="space-y-1.5">
                  <p className="font-mono text-xs font-bold text-[#F6E29C]">03.</p>
                  <h3 className="text-sm font-bold text-white">Instant Gate Scan</h3>
                  <p className="text-xs text-[#D6DBE8] leading-relaxed">
                    Show your QR code at arrival — the scanner confirms your name and guests immediately.
                  </p>
                </div>
              </div>

              <div className="border-t border-white/15 pt-5 flex flex-wrap items-center justify-between gap-4 text-xs font-medium text-[#D6DBE8]">
                <span>Venue Address: {partyConfig.venueAddress}</span>
                <span>Host: {partyConfig.hostName}</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 3. Interactive RSVP Form OR Generated QR Pass */}
      <section id="rsvp-section" className="max-w-6xl mx-auto px-6 scroll-mt-24">
        {activePass ? (
          <div className="space-y-8">
            <div className="text-center space-y-2 max-w-xl mx-auto bg-[#060A1C]/82 backdrop-blur-md border border-[#D4AF37]/30 rounded-xl p-6">
              <p className="text-xs font-semibold text-emerald-400">Registration Confirmed</p>
              <h2 className="font-display text-3xl sm:text-4xl font-bold text-white">
                Your New Year 2027 QR Pass is Ready
              </h2>
              <p className="text-sm font-medium text-[#D6DBE8]">
                Download and keep this pass ready on your phone. At the party entrance, we will scan
                it to verify <strong className="text-white">{activePass.familyName}</strong>.
              </p>
            </div>

            <QRPassCard
              pass={activePass}
              partyConfig={partyConfig}
              onCreateAnother={handleResetForNewGuest}
            />
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
            {/* Form Column */}
            <div className="lg:col-span-8 bg-[#060A1C]/86 backdrop-blur-md border border-[#D4AF37]/30 rounded-xl p-6 sm:p-8 space-y-6 shadow-[0_18px_50px_rgba(0,0,0,0.5)]">
              <div className="space-y-2 border-b border-white/15 pb-5">
                <p className="text-xs font-semibold text-[#F6E29C]">Guest Registration Form</p>
                <h2 className="font-display text-3xl sm:text-4xl font-bold text-white">
                  Confirm Your Attendance
                </h2>
                <p className="text-sm font-medium text-[#D6DBE8]">
                  Enter your employee and family details below to generate your instant QR Gate Pass.
                </p>
              </div>

              <form onSubmit={handleSubmit} className="space-y-5">
                <div className="space-y-1.5">
                  <label htmlFor="guestName" className="block text-xs font-semibold text-white/95">
                    Your Full Name *
                  </label>
                  <input
                    id="guestName"
                    type="text"
                    required
                    maxLength={80}
                    value={guestName}
                    onChange={(e) => setGuestName(e.target.value)}
                    className="w-full px-3.5 py-3 text-sm bg-[#070B1C]/75 border border-white/15 rounded text-[#F4F1EA] placeholder:text-[#6B675E] focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>

                {/* Employee Code & Department */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div className="space-y-1.5">
                    <label htmlFor="empCode" className="block text-xs font-semibold text-white/95">
                      Employee Code (Emp Code) *
                    </label>
                    <input
                      id="empCode"
                      type="text"
                      required
                      maxLength={40}
                      value={empCode}
                      onChange={(e) => setEmpCode(e.target.value)}
                      className="w-full px-3.5 py-3 text-sm font-mono bg-[#070B1C]/75 border border-white/15 rounded text-[#F4F1EA] placeholder:text-[#6B675E] focus:outline-none focus:border-[#D4AF37]"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="department" className="block text-xs font-semibold text-white/95">
                      Department (Dept.) *
                    </label>
                    <input
                      id="department"
                      type="text"
                      required
                      maxLength={80}
                      value={department}
                      onChange={(e) => setDepartment(e.target.value)}
                      className="w-full px-3.5 py-3 text-sm bg-[#070B1C]/75 border border-white/15 rounded text-[#F4F1EA] placeholder:text-[#6B675E] focus:outline-none focus:border-[#D4AF37]"
                    />
                  </div>
                </div>

                {/* Adult Members & Kids Steppers */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div className="space-y-1.5">
                    <span className="block text-xs font-semibold text-white/95">
                      Total Adult Members (Including You) *
                    </span>
                    <div className="flex items-center justify-between bg-[#070B1C]/75 border border-white/15 rounded px-2 py-1.5">
                      <button
                        type="button"
                        onClick={() => updateMemberCount(memberCount - 1)}
                        aria-label="Decrease adult members"
                        className="w-10 h-10 flex items-center justify-center rounded text-[#F4F1EA] hover:bg-white/10 transition-colors"
                      >
                        <Minus className="w-4 h-4" />
                      </button>
                      <span className="font-mono text-lg font-semibold text-[#D4AF37] tabular-nums">
                        {memberCount} {memberCount === 1 ? 'Adult' : 'Adults'}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateMemberCount(memberCount + 1)}
                        aria-label="Increase adult members"
                        className="w-10 h-10 flex items-center justify-center rounded text-[#F4F1EA] hover:bg-white/10 transition-colors"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <span className="block text-xs font-semibold text-white/95">
                      Kids Attending (Optional)
                    </span>
                    <div className="flex items-center justify-between bg-[#070B1C]/75 border border-white/15 rounded px-2 py-1.5">
                      <button
                        type="button"
                        onClick={() => updateKidsCount(kidsCount - 1)}
                        aria-label="Decrease kids count"
                        className="w-10 h-10 flex items-center justify-center rounded text-[#F4F1EA] hover:bg-white/10 transition-colors"
                      >
                        <Minus className="w-4 h-4" />
                      </button>
                      <span className="font-mono text-lg font-semibold text-[#D4AF37] tabular-nums">
                        {kidsCount} {kidsCount === 1 ? 'Kid' : 'Kids'}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateKidsCount(kidsCount + 1)}
                        aria-label="Increase kids count"
                        className="w-10 h-10 flex items-center justify-center rounded text-[#F4F1EA] hover:bg-white/10 transition-colors"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Dynamic Accompanying Member Name Inputs */}
                {memberNames.length > 0 && (
                  <div className="space-y-3 border-t border-white/10 pt-4">
                    <span className="block text-xs font-medium text-[#D4AF37]">
                      Accompanying Member Names *
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {memberNames.map((name, idx) => (
                        <input
                          key={`member-${idx}`}
                          type="text"
                          required
                          maxLength={80}
                          value={name}
                          onChange={(e) => {
                            const updated = [...memberNames];
                            updated[idx] = e.target.value;
                            setMemberNames(updated);
                          }}
                          placeholder={`Member ${idx + 2} Name *`}
                          aria-label={`Member ${idx + 2} Name`}
                          className="w-full px-3.5 py-2.5 text-sm bg-[#070B1C]/75 border border-white/15 rounded text-[#F4F1EA] placeholder:text-[#6B675E] focus:outline-none focus:border-[#D4AF37]"
                        />
                      ))}
                    </div>
                  </div>
                )}

                {/* Dynamic Kid Name Inputs */}
                {kidNames.length > 0 && (
                  <div className="space-y-3 border-t border-white/10 pt-4">
                    <span className="block text-xs font-medium text-[#D4AF37]">
                      Kid Names *
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {kidNames.map((name, idx) => (
                        <input
                          key={`kid-${idx}`}
                          type="text"
                          required
                          maxLength={80}
                          value={name}
                          onChange={(e) => {
                            const updated = [...kidNames];
                            updated[idx] = e.target.value;
                            setKidNames(updated);
                          }}
                          placeholder={`Kid ${idx + 1} Name *`}
                          aria-label={`Kid ${idx + 1} Name`}
                          className="w-full px-3.5 py-2.5 text-sm bg-[#070B1C]/75 border border-white/15 rounded text-[#F4F1EA] placeholder:text-[#6B675E] focus:outline-none focus:border-[#D4AF37]"
                        />
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div className="space-y-1.5">
                    <label htmlFor="phone" className="block text-xs font-semibold text-white/95">
                      Phone / WhatsApp Number *
                    </label>
                    <input
                      id="phone"
                      type="tel"
                      required
                      maxLength={25}
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="w-full px-3.5 py-3 text-sm bg-[#070B1C]/75 border border-white/15 rounded text-[#F4F1EA] placeholder:text-[#6B675E] focus:outline-none focus:border-[#D4AF37]"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="note" className="block text-xs font-semibold text-white/95">
                      Song Request or Message (Optional)
                    </label>
                    <input
                      id="note"
                      type="text"
                      maxLength={200}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      className="w-full px-3.5 py-3 text-sm bg-[#070B1C]/75 border border-white/15 rounded text-[#F4F1EA] placeholder:text-[#6B675E] focus:outline-none focus:border-[#D4AF37]"
                    />
                  </div>
                </div>

                {formError && (
                  <p className="text-sm text-red-400 bg-red-500/10 border border-red-500/30 rounded px-4 py-3">
                    {formError}
                  </p>
                )}

                <div className="pt-2 flex flex-wrap items-center justify-between gap-4">
                  <p className="text-xs font-medium text-[#D6DBE8]">
                    Your contact number is kept private and visible only to the host.
                  </p>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-6 py-3.5 text-sm font-bold bg-[#D4AF37] text-[#070A1A] rounded hover:bg-[#E5C558] transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
                  >
                    {submitting ? 'Generating QR Pass...' : 'Generate My QR Pass'}
                  </button>
                </div>
              </form>
            </div>

            {/* Side Column: Retrieve Existing Pass */}
            <aside className="lg:col-span-4 space-y-6">
              <div className="bg-[#060A1C]/86 backdrop-blur-md border border-[#D4AF37]/30 rounded-xl p-6 space-y-4 shadow-[0_18px_50px_rgba(0,0,0,0.45)]">
                <div className="space-y-1">
                  <h3 className="font-display text-2xl font-bold text-white">
                    Already Registered?
                  </h3>
                  <p className="text-xs font-medium text-[#D6DBE8] leading-relaxed">
                    Enter your Pass Code to view or re-download your family QR pass anytime.
                  </p>
                </div>

                <form onSubmit={handleLookupPass} className="space-y-3">
                  <input
                    type="text"
                    value={lookupCode}
                    onChange={(e) => setLookupCode(e.target.value.toUpperCase())}
                    placeholder="NY27-XXXXXX"
                    maxLength={32}
                    className="w-full px-3.5 py-2.5 text-sm font-mono uppercase bg-[#070B1C]/85 border border-white/20 rounded text-white placeholder:text-[#8E95A8] focus:outline-none focus:border-[#D4AF37]"
                  />
                  {lookupError && <p className="text-xs text-red-400">{lookupError}</p>}
                  <button
                    type="submit"
                    disabled={lookupLoading}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-white/10 border border-white/20 rounded hover:bg-white/20 transition-colors whitespace-nowrap"
                  >
                    <Search className="w-4 h-4" aria-hidden="true" />
                    <span>{lookupLoading ? 'Searching...' : 'Retrieve My QR Pass'}</span>
                  </button>
                </form>
              </div>

              <div className="bg-[#060A1C]/84 backdrop-blur-md border border-[#D4AF37]/25 rounded-xl p-5 space-y-2 text-xs font-medium text-[#D6DBE8] leading-relaxed">
                <p className="font-bold text-[#F6E29C]">Gate Entry Note</p>
                <p>
                  One QR pass covers your entire family group. When scanned at the entrance, your{' '}
                  <strong className="text-white">Name</strong> and guest count appear immediately
                  for verification.
                </p>
              </div>
            </aside>
          </div>
        )}
      </section>
    </div>
  );
}
