import confetti from 'canvas-confetti';
import { Html5Qrcode } from 'html5-qrcode';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  Clock,
  ImageUp,
  KeyRound,
  Minus,
  Plus,
  RotateCcw,
  Search,
  Users,
  Volume2,
  VolumeX,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { setGuestCheckInAsAdmin } from '../lib/adminAuth';
import {
  decodeQRPayload,
  formatTimestamp,
  getPassById,
} from '../lib/passService';
import {
  getCheckedInCount,
  getTotalRegistered,
  type GuestPass,
} from '../types';

interface GateScannerViewProps {
  isAdmin: boolean;
  onGoToAdmin: () => void;
  onCheckInUpdated?: () => void;
}

type VerificationState =
  | { kind: 'idle' }
  | { kind: 'loading'; rawCode: string }
  | {
      kind: 'verified';
      pass: GuestPass;
      /** True when all registered guests were already inside before this scan */
      duplicateFullScan: boolean;
      /** Number of guests just confirmed in this interaction (if any) */
      justAddedCount: number;
    }
  | { kind: 'not_found'; rawCode: string }
  | { kind: 'error'; message: string };

export function GateScannerView({
  isAdmin,
  onGoToAdmin,
  onCheckInUpdated,
}: GateScannerViewProps) {
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [autoCheckInSolo, setAutoCheckInSolo] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [result, setResult] = useState<VerificationState>({ kind: 'idle' });
  const [entryCountInput, setEntryCountInput] = useState(1);
  const [updatingCheckIn, setUpdatingCheckIn] = useState(false);
  const [checkInActionError, setCheckInActionError] = useState<string | null>(null);
  const [recentScans, setRecentScans] = useState<
    Array<{
      passId: string;
      familyName: string;
      guestName: string;
      entered: number;
      total: number;
      time: string;
    }>
  >([]);

  const scannerRef = useRef<Html5Qrcode | null>(null);
  const lastScannedRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const speakConfirmation = useCallback(
    (text: string) => {
      if (!voiceEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      try {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = 'en-IN';
        utterance.rate = 0.98;
        window.speechSynthesis.speak(utterance);
      } catch {
        // Ignore speech synthesis failures on restricted devices
      }
    },
    [voiceEnabled]
  );

  const pushRecentScan = useCallback((pass: GuestPass) => {
    const total = getTotalRegistered(pass);
    const entered = getCheckedInCount(pass);
    setRecentScans((prev) => {
      const filtered = prev.filter((item) => item.passId !== pass.passId);
      return [
        {
          passId: pass.passId,
          familyName: pass.familyName,
          guestName: pass.guestName,
          entered,
          total,
          time: new Date().toLocaleTimeString('en-IN', {
            hour: '2-digit',
            minute: '2-digit',
          }),
        },
        ...filtered,
      ].slice(0, 8);
    });
  }, []);

  const stopCamera = useCallback(async () => {
    const instance = scannerRef.current;
    scannerRef.current = null;
    if (instance) {
      try {
        if (instance.isScanning) {
          await instance.stop();
        }
        instance.clear();
      } catch {
        // Ignore scanner stop cleanup errors
      }
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => {
      void stopCamera();
    };
  }, [stopCamera]);

  const verifyCode = useCallback(
    async (rawInput: string) => {
      setCheckInActionError(null);
      const decoded = decodeQRPayload(rawInput);
      if (!decoded) {
        setResult({
          kind: 'not_found',
          rawCode: rawInput.slice(0, 60),
        });
        speakConfirmation('Invalid QR code. Guest pass not recognized.');
        return;
      }

      setResult({ kind: 'loading', rawCode: decoded.passId });

      try {
        const pass = await getPassById(decoded.passId);
        if (!pass) {
          setResult({ kind: 'not_found', rawCode: decoded.passId });
          speakConfirmation('Pass not found in guest list.');
          return;
        }

        const totalRegistered = getTotalRegistered(pass);
        const alreadyEntered = getCheckedInCount(pass);
        const remainingBefore = Math.max(0, totalRegistered - alreadyEntered);
        const duplicateFullScan = remainingBefore === 0;

        let finalPass = pass;
        let justAddedCount = 0;

        // Only auto-check-in solo passes (1 total) when explicitly toggled on,
        // so multi-person families always show the partial entry count selector.
        if (
          !duplicateFullScan &&
          autoCheckInSolo &&
          isAdmin &&
          totalRegistered === 1 &&
          alreadyEntered === 0
        ) {
          try {
            const updated = await setGuestCheckInAsAdmin(pass.passId, { addCount: 1 });
            finalPass = {
              ...pass,
              checkedIn: updated.checkedIn,
              checkedInAt: updated.checkedInAt,
              checkedInCount: updated.checkedInCount,
              checkInLogs: updated.checkInLogs,
            };
            justAddedCount = 1;
            onCheckInUpdated?.();
          } catch (err) {
            console.error('Auto check-in failed:', err);
            setCheckInActionError(
              err instanceof Error ? err.message : 'Auto check-in failed. Confirm manually below.'
            );
          }
        }

        const finalEntered = getCheckedInCount(finalPass);
        const finalRemaining = Math.max(0, totalRegistered - finalEntered);
        setEntryCountInput(Math.max(1, finalRemaining));

        setResult({
          kind: 'verified',
          pass: finalPass,
          duplicateFullScan,
          justAddedCount,
        });

        pushRecentScan(finalPass);

        if (duplicateFullScan) {
          speakConfirmation(
            `Already checked in. All ${totalRegistered} guests for ${finalPass.guestName} have already entered.`
          );
        } else if (justAddedCount > 0) {
          speakConfirmation(`Yes, confirmed! ${finalPass.guestName} checked in.`);
          if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            void confetti({
              particleCount: 40,
              spread: 55,
              origin: { y: 0.65 },
              colors: ['#10B981', '#D4AF37', '#F4F1EA'],
            });
          }
        } else if (finalEntered > 0 && finalRemaining > 0) {
          speakConfirmation(
            `${finalPass.guestName}. ${finalEntered} already entered, ${finalRemaining} remaining.`
          );
        } else {
          speakConfirmation(
            `Yes, confirmed! ${finalPass.guestName}, ${totalRegistered} ${
              totalRegistered === 1 ? 'guest' : 'guests'
            } registered.`
          );
        }
      } catch (err) {
        console.error('Verification lookup failed:', err);
        setResult({
          kind: 'error',
          message:
            err instanceof Error && err.message
              ? err.message
              : 'Could not connect to guest database. Please check your internet connection.',
        });
      }
    },
    [autoCheckInSolo, isAdmin, onCheckInUpdated, pushRecentScan, speakConfirmation]
  );

  const startCamera = async () => {
    setCameraError(null);
    await stopCamera();

    try {
      const html5Qr = new Html5Qrcode('qr-reader-region');
      scannerRef.current = html5Qr;
      setCameraActive(true);

      await html5Qr.start(
        { facingMode: 'environment' },
        {
          fps: 10,
          qrbox: { width: 240, height: 240 },
        },
        (decodedText) => {
          const now = Date.now();
          if (
            decodedText === lastScannedRef.current.code &&
            now - lastScannedRef.current.at < 3500
          ) {
            return;
          }
          lastScannedRef.current = { code: decodedText, at: now };
          void verifyCode(decodedText);
        },
        () => {
          // Ignore per-frame decode misses
        }
      );
    } catch (err) {
      console.error('Camera start failed:', err);
      setCameraActive(false);
      scannerRef.current = null;
      setCameraError(
        'Camera permission denied or no camera available on this device. You can still upload a QR Pass image or enter the Pass ID below.'
      );
    }
  };

  const handleImageUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCameraError(null);
    await stopCamera();

    try {
      const tempScanner = new Html5Qrcode('qr-file-temp-region');
      const decodedText = await tempScanner.scanFile(file, false);
      tempScanner.clear();
      await verifyCode(decodedText);
    } catch (err) {
      console.error('QR image decode failed:', err);
      setResult({
        kind: 'error',
        message: 'Could not detect a valid QR code in that image. Try a clearer photo or enter the Pass ID.',
      });
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleManualSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!manualCode.trim()) return;
    void verifyCode(manualCode);
  };

  const handleConfirmPartialEntry = async (pass: GuestPass, countToAdd: number) => {
    if (!isAdmin) return;
    setCheckInActionError(null);
    setUpdatingCheckIn(true);
    try {
      const updated = await setGuestCheckInAsAdmin(pass.passId, { addCount: countToAdd });
      const mergedPass: GuestPass = {
        ...pass,
        checkedIn: updated.checkedIn,
        checkedInAt: updated.checkedInAt,
        checkedInCount: updated.checkedInCount,
        checkInLogs: updated.checkInLogs,
      };
      const total = getTotalRegistered(mergedPass);
      const newEntered = getCheckedInCount(mergedPass);
      const newRemaining = Math.max(0, total - newEntered);

      setEntryCountInput(Math.max(1, newRemaining));
      setResult({
        kind: 'verified',
        pass: mergedPass,
        duplicateFullScan: false,
        justAddedCount: countToAdd,
      });
      pushRecentScan(mergedPass);
      onCheckInUpdated?.();

      speakConfirmation(
        newRemaining === 0
          ? `Entry confirmed for ${countToAdd} ${countToAdd === 1 ? 'guest' : 'guests'}. All ${total} guests for ${mergedPass.guestName} are now inside.`
          : `Entry confirmed for ${countToAdd} ${countToAdd === 1 ? 'guest' : 'guests'}. ${newEntered} of ${total} now inside, ${newRemaining} remaining.`
      );

      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        void confetti({
          particleCount: 40,
          spread: 55,
          origin: { y: 0.65 },
          colors: ['#10B981', '#D4AF37', '#F4F1EA'],
        });
      }
    } catch (err) {
      console.error('Partial entry check-in failed:', err);
      setCheckInActionError(
        err instanceof Error ? err.message : 'Could not save entry count. Please try again.'
      );
    } finally {
      setUpdatingCheckIn(false);
    }
  };

  const handleSetCheckInCount = async (pass: GuestPass, targetCount: number) => {
    if (!isAdmin) return;
    setCheckInActionError(null);
    setUpdatingCheckIn(true);
    try {
      const updated = await setGuestCheckInAsAdmin(pass.passId, { checkedInCount: targetCount });
      const mergedPass: GuestPass = {
        ...pass,
        checkedIn: updated.checkedIn,
        checkedInAt: updated.checkedInAt,
        checkedInCount: updated.checkedInCount,
        checkInLogs: updated.checkInLogs,
      };
      const total = getTotalRegistered(mergedPass);
      const newEntered = getCheckedInCount(mergedPass);
      const newRemaining = Math.max(0, total - newEntered);

      setEntryCountInput(Math.max(1, newRemaining));
      setResult({
        kind: 'verified',
        pass: mergedPass,
        duplicateFullScan: false,
        justAddedCount: 0,
      });
      pushRecentScan(mergedPass);
      onCheckInUpdated?.();
    } catch (err) {
      console.error('Adjust check-in count failed:', err);
      setCheckInActionError(
        err instanceof Error ? err.message : 'Could not update check-in count.'
      );
    } finally {
      setUpdatingCheckIn(false);
    }
  };

  const verifiedMeta =
    result.kind === 'verified'
      ? (() => {
          const total = getTotalRegistered(result.pass);
          const entered = getCheckedInCount(result.pass);
          const remaining = Math.max(0, total - entered);
          const isPartial = entered > 0 && remaining > 0;
          const isFull = remaining === 0;
          const clampedInput = Math.min(Math.max(1, entryCountInput), Math.max(1, remaining));
          const quickCounts: number[] = [];
          for (let n = 1; n <= Math.min(4, remaining - 1); n += 1) {
            quickCounts.push(n);
          }
          return { total, entered, remaining, isPartial, isFull, clampedInput, quickCounts };
        })()
      : null;

  return (
    <div className="max-w-6xl mx-auto px-6 py-12 space-y-10">
      {/* Header */}
      <div className="bg-[#060A1C]/82 backdrop-blur-md border border-[#D4AF37]/25 rounded-xl p-6 flex flex-wrap items-end justify-between gap-6">
        <div className="space-y-2 max-w-2xl">
          <p className="text-xs font-semibold text-[#F6E29C]">Party Gate Verification</p>
          <h1 className="font-display text-3xl sm:text-5xl font-bold text-white">
            QR Code Confirmation Scanner
          </h1>
          <p className="text-sm font-medium text-[#D6DBE8] leading-relaxed">
            Scan any guest&apos;s QR code to verify their pass and record full or partial group
            entries (for example, 2 arriving now and 4 arriving later on the same QR pass).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setVoiceEnabled((v) => !v)}
            className="inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-medium text-[#F4F1EA] border border-white/15 rounded hover:bg-white/5 transition-colors whitespace-nowrap shrink-0"
          >
            {voiceEnabled ? (
              <>
                <Volume2 className="w-4 h-4 text-[#D4AF37]" aria-hidden="true" />
                <span>Voice Confirmation On</span>
              </>
            ) : (
              <>
                <VolumeX className="w-4 h-4 text-[#A09B90]" aria-hidden="true" />
                <span>Voice Muted</span>
              </>
            )}
          </button>

          {isAdmin && (
            <button
              type="button"
              onClick={() => setAutoCheckInSolo((v) => !v)}
              title="Automatically confirms 1-person passes on scan; multi-member passes always ask for arriving count."
              className={`px-3.5 py-2.5 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
                autoCheckInSolo
                  ? 'bg-[#D4AF37]/15 border-[#D4AF37] text-[#D4AF37]'
                  : 'border-white/15 text-[#A09B90] hover:text-[#F4F1EA]'
              }`}
            >
              {autoCheckInSolo ? 'Auto Solo Check-In: On' : 'Auto Solo Check-In: Off'}
            </button>
          )}
        </div>
      </div>

      {/* Admin Login Notice when not signed in */}
      {!isAdmin && (
        <div className="bg-[#0C122B]/84 backdrop-blur-md border border-[#D4AF37]/25 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-sm font-semibold text-white">
              Admin Sign-In Needed to Record Check-Ins
            </p>
            <p className="text-xs text-[#D6DBE8]">
              You can verify any QR pass right now. Sign in on the Admin page to select how many
              guests are entering and save check-in counts.
            </p>
          </div>
          <button
            type="button"
            onClick={onGoToAdmin}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-[#D4AF37] text-[#0B0C10] rounded hover:bg-[#E5C558] transition-colors whitespace-nowrap shrink-0"
          >
            <KeyRound className="w-4 h-4" aria-hidden="true" />
            <span>Admin Login</span>
          </button>
        </div>
      )}

      {/* Main 2-Column Scanner & Confirmation Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Scanner Controls */}
        <div className="lg:col-span-6 bg-[#0C122B]/78 backdrop-blur-md border border-[#D4AF37]/20 rounded-lg p-6 space-y-6">
          {/* Camera Preview Box */}
          <div className="space-y-3">
            <div className="relative w-full min-h-[280px] bg-[#0B0C10] border border-white/10 rounded-lg overflow-hidden flex items-center justify-center">
              <div id="qr-reader-region" className="w-full" />
              <div id="qr-file-temp-region" className="hidden" />
              {!cameraActive && (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center space-y-3">
                  <Camera className="w-8 h-8 text-[#D4AF37]" aria-hidden="true" />
                  <p className="text-sm font-medium text-[#F4F1EA]">Camera Scanner Ready</p>
                  <p className="text-xs text-[#A09B90] max-w-xs">
                    Start camera to scan guest QR passes live, or upload a saved pass PNG image.
                  </p>
                </div>
              )}
            </div>

            {cameraError && (
              <p className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded px-3.5 py-2.5">
                {cameraError}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-3">
              {!cameraActive ? (
                <button
                  type="button"
                  onClick={startCamera}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold bg-[#D4AF37] text-[#0B0C10] rounded hover:bg-[#E5C558] transition-colors whitespace-nowrap"
                >
                  <Camera className="w-4 h-4" aria-hidden="true" />
                  <span>Start Live Camera</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopCamera}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold bg-white/10 text-[#F4F1EA] border border-white/20 rounded hover:bg-white/15 transition-colors whitespace-nowrap"
                >
                  <CameraOff className="w-4 h-4" aria-hidden="true" />
                  <span>Stop Camera</span>
                </button>
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleImageUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center justify-center gap-2 px-4 py-3 text-sm font-medium text-[#F4F1EA] border border-white/15 rounded hover:bg-white/5 transition-colors whitespace-nowrap shrink-0"
              >
                <ImageUp className="w-4 h-4" aria-hidden="true" />
                <span>Scan QR Image</span>
              </button>
            </div>
          </div>

          {/* Manual Pass Code Entry */}
          <div className="border-t border-white/10 pt-5 space-y-3">
            <label
              htmlFor="manualPassCode"
              className="block text-xs font-medium text-[#D7D2C8]"
            >
              Or Verify Manually by Pass ID
            </label>
            <form onSubmit={handleManualSubmit} className="flex gap-2">
              <input
                id="manualPassCode"
                type="text"
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value.toUpperCase())}
                placeholder="NY27-XXXXXX"
                maxLength={32}
                className="flex-1 px-3.5 py-2.5 text-sm font-mono uppercase bg-[#070B1C]/75 border border-white/15 rounded text-[#F4F1EA] placeholder:text-[#6B675E] focus:outline-none focus:border-[#D4AF37]"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium bg-white/10 text-[#F4F1EA] rounded hover:bg-white/15 transition-colors whitespace-nowrap shrink-0"
              >
                <Search className="w-4 h-4" aria-hidden="true" />
                <span>Verify</span>
              </button>
            </form>
          </div>
        </div>

        {/* Right: Gate Confirmation Result Panel */}
        <div className="lg:col-span-6 space-y-6">
          {result.kind === 'idle' && (
            <div className="bg-[#0C122B]/78 backdrop-blur-md border border-[#D4AF37]/20 rounded-lg p-8 text-center space-y-3 min-h-[340px] flex flex-col items-center justify-center">
              <p className="text-xs font-medium text-[#D4AF37]">Awaiting Scan</p>
              <h2 className="font-display text-3xl font-semibold text-[#F4F1EA]">
                Scan a Guest Pass to Confirm Entry
              </h2>
              <p className="text-sm text-[#A09B90] max-w-sm leading-relaxed">
                Scan any QR pass to check in the full group or select how many members have arrived
                now. Remaining members can scan the same QR pass later.
              </p>
            </div>
          )}

          {result.kind === 'loading' && (
            <div className="bg-[#0C122B]/78 backdrop-blur-md border border-[#D4AF37]/20 rounded-lg p-8 text-center space-y-3 min-h-[340px] flex flex-col items-center justify-center">
              <p className="font-mono text-sm text-[#D4AF37]">{result.rawCode}</p>
              <p className="text-sm text-[#A09B90]">Checking guest registry...</p>
            </div>
          )}

          {result.kind === 'verified' && verifiedMeta && (
            <div
              className={`rounded-lg border p-6 sm:p-8 space-y-6 ${
                result.duplicateFullScan
                  ? 'bg-[#181510] border-amber-500/45'
                  : verifiedMeta.isPartial
                    ? 'bg-[#111926] border-[#D4AF37]/50'
                    : 'bg-[#0F1A15] border-emerald-500/45'
              }`}
            >
              {/* Status Header */}
              <div className="flex items-start justify-between gap-4 border-b border-white/10 pb-5">
                <div className="flex items-start gap-3">
                  {result.duplicateFullScan ? (
                    <AlertTriangle
                      className="w-7 h-7 text-amber-400 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                  ) : verifiedMeta.isPartial ? (
                    <Users
                      className="w-7 h-7 text-[#D4AF37] shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                  ) : (
                    <CheckCircle2
                      className="w-7 h-7 text-emerald-400 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                  )}
                  <div className="space-y-1">
                    <p
                      className={`text-sm font-semibold ${
                        result.duplicateFullScan
                          ? 'text-amber-300'
                          : verifiedMeta.isPartial
                            ? 'text-[#F6E29C]'
                            : 'text-emerald-400'
                      }`}
                    >
                      {result.duplicateFullScan
                        ? `All ${verifiedMeta.total} Guests Already Checked In — Duplicate Scan`
                        : result.justAddedCount > 0 && verifiedMeta.isFull
                          ? `Entry Confirmed (+${result.justAddedCount}) — All ${verifiedMeta.total} Guests Inside`
                          : result.justAddedCount > 0 && verifiedMeta.isPartial
                            ? `Entry Confirmed (+${result.justAddedCount}) — ${verifiedMeta.entered} of ${verifiedMeta.total} Inside · ${verifiedMeta.remaining} Remaining`
                            : verifiedMeta.isPartial
                              ? `Partial Entry (${verifiedMeta.entered} of ${verifiedMeta.total} Entered) — ${verifiedMeta.remaining} Remaining`
                              : 'Yes, Confirmed! — Verified Guest'}
                    </p>
                    <h2 className="font-display text-4xl sm:text-5xl font-semibold text-[#F4F1EA]">
                      {result.pass.guestName}
                    </h2>
                  </div>
                </div>
              </div>

              {/* 3-Column Headcount Bar */}
              <div className="grid grid-cols-3 gap-3 bg-black/30 border border-white/10 rounded-lg p-4 text-center">
                <div>
                  <p className="text-[11px] uppercase tracking-wider text-[#A09B90]">Registered</p>
                  <p className="font-mono text-2xl font-bold text-[#F4F1EA] tabular-nums mt-0.5">
                    {verifiedMeta.total}
                  </p>
                </div>
                <div className="border-x border-white/10">
                  <p className="text-[11px] uppercase tracking-wider text-[#A09B90]">Entered</p>
                  <p className="font-mono text-2xl font-bold text-emerald-400 tabular-nums mt-0.5">
                    {verifiedMeta.entered}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] uppercase tracking-wider text-[#A09B90]">Remaining</p>
                  <p
                    className={`font-mono text-2xl font-bold tabular-nums mt-0.5 ${
                      verifiedMeta.remaining > 0 ? 'text-[#F6E29C]' : 'text-[#A09B90]'
                    }`}
                  >
                    {verifiedMeta.remaining}
                  </p>
                </div>
              </div>

              {/* Partial / Full Entry Count Selector for Admin */}
              {isAdmin && verifiedMeta.remaining > 0 && (
                <div className="bg-[#08111F]/80 border border-emerald-500/35 rounded-lg p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-white">
                      {verifiedMeta.entered > 0
                        ? `How many of the remaining ${verifiedMeta.remaining} guests are entering now?`
                        : `How many guests are entering now? (Out of ${verifiedMeta.total})`}
                    </p>
                    <span className="font-mono text-xs text-[#F6E29C] tabular-nums">
                      Max {verifiedMeta.remaining}
                    </span>
                  </div>

                  {/* Stepper + Confirm CTA */}
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="inline-flex items-center bg-[#0B0C10] border border-white/15 rounded-md overflow-hidden">
                      <button
                        type="button"
                        disabled={updatingCheckIn || verifiedMeta.clampedInput <= 1}
                        onClick={() =>
                          setEntryCountInput(Math.max(1, verifiedMeta.clampedInput - 1))
                        }
                        aria-label="Decrease entering guest count"
                        className="p-3 text-[#F4F1EA] hover:bg-white/10 disabled:opacity-35 transition-colors"
                      >
                        <Minus className="w-4 h-4" />
                      </button>
                      <span className="w-12 text-center font-mono text-lg font-bold text-white tabular-nums">
                        {verifiedMeta.clampedInput}
                      </span>
                      <button
                        type="button"
                        disabled={
                          updatingCheckIn || verifiedMeta.clampedInput >= verifiedMeta.remaining
                        }
                        onClick={() =>
                          setEntryCountInput(
                            Math.min(verifiedMeta.remaining, verifiedMeta.clampedInput + 1)
                          )
                        }
                        aria-label="Increase entering guest count"
                        className="p-3 text-[#F4F1EA] hover:bg-white/10 disabled:opacity-35 transition-colors"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={updatingCheckIn}
                      onClick={() =>
                        void handleConfirmPartialEntry(result.pass, verifiedMeta.clampedInput)
                      }
                      className="flex-1 min-w-[190px] inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold bg-emerald-500 text-[#0B0C10] rounded hover:bg-emerald-400 transition-colors whitespace-nowrap disabled:opacity-60"
                    >
                      <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                      <span>
                        {updatingCheckIn
                          ? 'Saving Entry...'
                          : `Confirm Entry (+${verifiedMeta.clampedInput} ${
                              verifiedMeta.clampedInput === 1 ? 'Guest' : 'Guests'
                            })`}
                      </span>
                    </button>
                  </div>

                  {/* Quick Tap Number Buttons */}
                  {verifiedMeta.remaining > 1 && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <span className="text-[11px] text-[#A09B90] mr-1">Quick select:</span>
                      {verifiedMeta.quickCounts.map((n) => (
                        <button
                          key={n}
                          type="button"
                          disabled={updatingCheckIn}
                          onClick={() => setEntryCountInput(n)}
                          className={`px-3 py-1.5 text-xs font-mono font-semibold rounded border transition-colors ${
                            verifiedMeta.clampedInput === n
                              ? 'bg-[#D4AF37] border-[#D4AF37] text-[#0B0C10]'
                              : 'border-white/15 text-[#F4F1EA] hover:bg-white/10'
                          }`}
                        >
                          {n} {n === 1 ? 'Guest' : 'Guests'}
                        </button>
                      ))}
                      <button
                        type="button"
                        disabled={updatingCheckIn}
                        onClick={() => setEntryCountInput(verifiedMeta.remaining)}
                        className={`px-3 py-1.5 text-xs font-mono font-semibold rounded border transition-colors ${
                          verifiedMeta.clampedInput === verifiedMeta.remaining
                            ? 'bg-emerald-500 border-emerald-500 text-[#0B0C10]'
                            : 'border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10'
                        }`}
                      >
                        All ({verifiedMeta.remaining})
                      </button>
                    </div>
                  )}
                </div>
              )}

              {checkInActionError && (
                <p className="text-xs text-red-300 bg-red-500/15 border border-red-500/35 rounded px-3.5 py-2.5">
                  {checkInActionError}
                </p>
              )}

              {/* Guest Details */}
              <div className="grid grid-cols-2 gap-5 text-sm">
                <div>
                  <p className="text-xs text-[#A09B90]">Emp Code &amp; Department</p>
                  <p className="text-base font-medium text-[#F4F1EA] mt-0.5">
                    {result.pass.empCode || '—'}
                    {result.pass.department ? ` · ${result.pass.department}` : ''}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-[#A09B90]">Registered Breakdown</p>
                  <p className="font-mono text-base font-semibold text-[#D4AF37] tabular-nums mt-0.5">
                    {result.pass.memberCount}{' '}
                    {result.pass.memberCount === 1 ? 'Adult' : 'Adults'}
                    {(result.pass.kidsCount ?? 0) > 0
                      ? ` · ${result.pass.kidsCount} ${result.pass.kidsCount === 1 ? 'Kid' : 'Kids'}`
                      : ''}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-[#A09B90]">Pass ID</p>
                  <p className="font-mono text-sm text-[#F4F1EA] mt-0.5">{result.pass.passId}</p>
                </div>
                <div>
                  <p className="text-xs text-[#A09B90]">Last Gate Activity</p>
                  <p className="text-xs text-[#F4F1EA] mt-1">
                    {result.pass.checkedInAt ? formatTimestamp(result.pass.checkedInAt) : 'Not entered yet'}
                  </p>
                </div>
              </div>

              {((result.pass.memberNames && result.pass.memberNames.length > 0) ||
                (result.pass.kidNames && result.pass.kidNames.length > 0)) && (
                <div className="border-t border-white/10 pt-4 space-y-2 text-sm">
                  {result.pass.memberNames && result.pass.memberNames.length > 0 && (
                    <div>
                      <p className="text-xs text-[#A09B90]">Accompanying Member Names</p>
                      <p className="text-[#F4F1EA] mt-0.5">
                        {result.pass.memberNames.join(', ')}
                      </p>
                    </div>
                  )}
                  {result.pass.kidNames && result.pass.kidNames.length > 0 && (
                    <div>
                      <p className="text-xs text-[#A09B90]">Kid Names</p>
                      <p className="text-[#F4F1EA] mt-0.5">{result.pass.kidNames.join(', ')}</p>
                    </div>
                  )}
                </div>
              )}

              {/* Entry History Log */}
              {result.pass.checkInLogs && result.pass.checkInLogs.length > 0 && (
                <div className="border-t border-white/10 pt-4 space-y-2">
                  <p className="text-xs font-medium text-[#A09B90] inline-flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-[#D4AF37]" aria-hidden="true" />
                    <span>Gate Entry History</span>
                  </p>
                  <div className="space-y-1.5">
                    {result.pass.checkInLogs.map((log, idx) => (
                      <div
                        key={`${log.at}-${idx}`}
                        className="flex items-center justify-between gap-3 text-xs bg-black/25 border border-white/8 rounded px-3 py-2"
                      >
                        <span className="text-[#F4F1EA]">
                          {log.action === 'reset'
                            ? 'Entry reset to 0'
                            : log.count > 0
                              ? `+${log.count} ${log.count === 1 ? 'guest' : 'guests'} entered`
                              : `Adjusted to ${log.totalAfter}`}
                          <span className="text-[#A09B90] ml-1.5 font-mono">
                            ({log.totalAfter}/{verifiedMeta.total})
                          </span>
                        </span>
                        <span className="font-mono text-[#A09B90] tabular-nums shrink-0">
                          {formatTimestamp(log.at)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Footer Admin Adjustments & Next Scan */}
              <div className="border-t border-white/10 pt-5 flex flex-wrap items-center justify-between gap-4">
                <div className="text-xs text-[#A09B90]">
                  {verifiedMeta.isFull ? (
                    <span className="text-emerald-400 font-medium">
                      All {verifiedMeta.total} guests checked in
                    </span>
                  ) : verifiedMeta.isPartial ? (
                    <span className="text-[#F6E29C] font-medium">
                      {verifiedMeta.entered} entered · {verifiedMeta.remaining} still pending
                    </span>
                  ) : (
                    <span>Verified on list · Ready to record entry</span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {isAdmin && verifiedMeta.entered > 0 && (
                    <>
                      <button
                        type="button"
                        disabled={updatingCheckIn}
                        onClick={() =>
                          void handleSetCheckInCount(
                            result.pass,
                            Math.max(0, verifiedMeta.entered - 1)
                          )
                        }
                        title="Reduce entered count by 1"
                        className="px-3 py-2 text-xs font-medium text-[#C8C3B8] border border-white/15 rounded hover:bg-white/5 transition-colors whitespace-nowrap disabled:opacity-50"
                      >
                        -1 Guest
                      </button>
                      <button
                        type="button"
                        disabled={updatingCheckIn}
                        onClick={() => void handleSetCheckInCount(result.pass, 0)}
                        className="px-3 py-2 text-xs font-medium text-[#C8C3B8] border border-white/15 rounded hover:bg-white/5 transition-colors whitespace-nowrap disabled:opacity-50"
                      >
                        Reset Entry
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setCheckInActionError(null);
                      setResult({ kind: 'idle' });
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#F4F1EA] bg-white/10 border border-white/15 rounded hover:bg-white/15 transition-colors whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Next Scan</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {result.kind === 'not_found' && (
            <div className="bg-[#1C1113] border border-red-500/45 rounded-lg p-6 sm:p-8 space-y-4">
              <div className="flex items-start gap-3">
                <XCircle className="w-7 h-7 text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-red-400">
                    Unverified Pass — Not Found
                  </p>
                  <h2 className="font-display text-3xl font-semibold text-[#F4F1EA]">
                    Guest Not Registered
                  </h2>
                </div>
              </div>
              <p className="text-sm text-[#C8C3B8] leading-relaxed">
                No invitation pass matches <span className="font-mono text-[#F4F1EA]">{result.rawCode}</span>.
                Ask the guest to register via the invitation link to generate a valid QR Pass.
              </p>
              <button
                type="button"
                onClick={() => setResult({ kind: 'idle' })}
                className="px-4 py-2.5 text-xs font-medium text-[#F4F1EA] border border-white/15 rounded hover:bg-white/5 transition-colors whitespace-nowrap"
              >
                Scan Another Pass
              </button>
            </div>
          )}

          {result.kind === 'error' && (
            <div className="bg-[#1C1113] border border-red-500/45 rounded-lg p-6 space-y-3">
              <p className="text-sm font-semibold text-red-400">Scanner Error</p>
              <p className="text-sm text-[#C8C3B8]">{result.message}</p>
            </div>
          )}

          {/* Recent Scans Log */}
          {recentScans.length > 0 && (
            <div className="bg-[#0C122B]/78 backdrop-blur-md border border-[#D4AF37]/20 rounded-lg p-5 space-y-3">
              <h3 className="text-xs font-semibold text-[#A09B90]">Recent Gate Scans (This Session)</h3>
              <div className="divide-y divide-white/8">
                {recentScans.map((scan) => (
                  <div
                    key={scan.passId}
                    className="py-2.5 flex items-center justify-between gap-4 text-sm"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-[#F4F1EA] truncate">{scan.guestName}</p>
                      <p className="text-xs text-[#A09B90] truncate">
                        <span className="font-mono text-[#F6E29C]">
                          {scan.entered}/{scan.total} In
                        </span>{' '}
                        · {scan.passId}
                      </p>
                    </div>
                    <span className="font-mono text-xs text-[#A09B90] tabular-nums shrink-0">
                      {scan.time}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
