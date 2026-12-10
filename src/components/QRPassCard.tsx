import { Check, Copy, Download, Share2 } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { downloadPassCardPng, encodeQRPayload } from '../lib/passService';
import { JK_CEMENT_LOGO, PUBLIC_APP_URL, type GuestPass, type PartyConfig } from '../types';

interface QRPassCardProps {
  pass: Pick<
    GuestPass,
    | 'passId'
    | 'guestName'
    | 'familyName'
    | 'memberCount'
    | 'kidsCount'
    | 'empCode'
    | 'department'
    | 'memberNames'
    | 'kidNames'
    | 'checkedIn'
  >;
  partyConfig: PartyConfig;
  onCreateAnother?: () => void;
}

export function QRPassCard({ pass, partyConfig, onCreateAnother }: QRPassCardProps) {
  const [qrUrl, setQrUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    let active = true;
    const payload = encodeQRPayload(pass);
    QRCode.toDataURL(payload, {
      width: 320,
      margin: 2,
      color: {
        dark: '#0B0C10',
        light: '#FFFFFF',
      },
      errorCorrectionLevel: 'M',
    })
      .then((url) => {
        if (active) setQrUrl(url);
      })
      .catch((err) => {
        console.error('Failed to render QR code:', err);
      });
    return () => {
      active = false;
    };
  }, [pass]);

  const shareablePassLink = `${PUBLIC_APP_URL}/?pass=${encodeURIComponent(pass.passId)}`;
  const kidsCount = pass.kidsCount ?? 0;
  const memberNames = pass.memberNames ?? [];
  const kidNames = pass.kidNames ?? [];

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareablePassLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      // Clipboard fallback ignored cleanly
    }
  };

  const handleDownload = async () => {
    setDownloading(true);
    try {
      await downloadPassCardPng(pass, partyConfig);
    } finally {
      setDownloading(false);
    }
  };

  const whatsappLines = [
    partyConfig.eventTitle,
    `Guest: ${pass.guestName}`,
    pass.empCode ? `Emp Code: ${pass.empCode}` : '',
    pass.department ? `Department: ${pass.department}` : '',
    `Attendees: ${pass.memberCount} ${pass.memberCount === 1 ? 'Adult' : 'Adults'}${kidsCount > 0 ? `, ${kidsCount} ${kidsCount === 1 ? 'Kid' : 'Kids'}` : ''}`,
    memberNames.length > 0 ? `Members: ${memberNames.join(', ')}` : '',
    kidNames.length > 0 ? `Kids: ${kidNames.join(', ')}` : '',
    `Pass ID: ${pass.passId}`,
    '',
    `Open QR Gate Pass: ${shareablePassLink}`,
  ].filter(Boolean);

  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(whatsappLines.join('\n'))}`;

  return (
    <div className="bg-[#0C122B]/85 backdrop-blur-md border border-[#D4AF37]/35 rounded-lg overflow-hidden max-w-2xl mx-auto">
      {/* Top Banner */}
      <div className="px-6 sm:px-8 pt-7 pb-6 border-b border-white/10 text-center space-y-2.5">
        <div className="inline-flex items-center justify-center bg-white rounded px-3.5 py-1.5 border border-[#D4AF37]/40 mx-auto">
          <img
            src={JK_CEMENT_LOGO}
            alt="JK Cement Logo"
            className="h-7 w-auto block"
          />
        </div>
        <p className="text-xs font-medium tracking-wider text-[#D4AF37]">
          {partyConfig.hostName} · Official Entry QR Pass
        </p>
        <h3 className="font-display text-3xl sm:text-4xl font-semibold text-[#F4F1EA]">
          {pass.guestName}
        </h3>
        <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-sm text-[#A09B90]">
          {pass.empCode && (
            <>
              <span className="font-mono text-[#F4F1EA]">{pass.empCode}</span>
              <span aria-hidden="true">·</span>
            </>
          )}
          {pass.department && (
            <>
              <span>{pass.department}</span>
              <span aria-hidden="true">·</span>
            </>
          )}
          <span className="font-mono tabular-nums text-[#F4F1EA]">
            {pass.memberCount} {pass.memberCount === 1 ? 'Adult' : 'Adults'}
          </span>
          {kidsCount > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-[#D4AF37]">
                {kidsCount} {kidsCount === 1 ? 'Kid' : 'Kids'}
              </span>
            </>
          )}
        </div>

        {(memberNames.length > 0 || kidNames.length > 0) && (
          <div className="pt-2 text-xs text-[#C8C3B8] space-y-1">
            {memberNames.length > 0 && (
              <p>
                <span className="text-[#A09B90]">Members: </span>
                {memberNames.join(', ')}
              </p>
            )}
            {kidNames.length > 0 && (
              <p>
                <span className="text-[#A09B90]">Kids: </span>
                {kidNames.join(', ')}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Center QR Display */}
      <div className="p-6 sm:p-8 flex flex-col items-center space-y-5">
        <div className="bg-white p-3.5 rounded-md">
          {qrUrl ? (
            <img
              src={qrUrl}
              alt={`QR Code Gate Pass for ${pass.guestName}, Pass ID ${pass.passId}`}
              className="w-56 h-56 sm:w-64 sm:h-64 block"
            />
          ) : (
            <div className="w-56 h-56 sm:w-64 sm:h-64 flex items-center justify-center text-xs text-neutral-600">
              Generating QR...
            </div>
          )}
        </div>

        <div className="text-center space-y-1">
          <p className="text-xs text-[#A09B90]">Pass Confirmation Code</p>
          <p className="font-mono text-2xl font-semibold tracking-wider text-[#D4AF37] tabular-nums">
            {pass.passId}
          </p>
          <p className="text-xs text-[#A09B90] pt-1">
            {pass.checkedIn
              ? 'Gate Entry Status: Confirmed & Checked In'
              : 'Present this QR code at the party entrance for instant verification'}
          </p>
        </div>

        {/* Event Logistics Strip */}
        <div className="w-full border-t border-white/10 pt-5 grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div>
            <p className="text-xs text-[#A09B90]">Date &amp; Time</p>
            <p className="text-[#F4F1EA] font-medium mt-0.5">{partyConfig.eventDate}</p>
            <p className="text-xs text-[#A09B90] mt-0.5">{partyConfig.eventTime}</p>
          </div>
          <div>
            <p className="text-xs text-[#A09B90]">Venue</p>
            <p className="text-[#F4F1EA] font-medium mt-0.5">{partyConfig.venueName}</p>
            <p className="text-xs text-[#A09B90] mt-0.5">{partyConfig.venueAddress}</p>
          </div>
        </div>

        {/* Action Row */}
        <div className="w-full pt-2 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={handleDownload}
            disabled={downloading}
            className="inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold bg-[#D4AF37] text-[#0B0C10] rounded hover:bg-[#E5C558] transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>{downloading ? 'Saving PNG...' : 'Download QR Pass'}</span>
          </button>

          <a
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-2 px-4 py-3 text-sm font-medium text-[#F4F1EA] border border-white/15 rounded hover:bg-white/5 transition-colors whitespace-nowrap shrink-0"
          >
            <Share2 className="w-4 h-4" aria-hidden="true" />
            <span>Share on WhatsApp</span>
          </a>

          <button
            type="button"
            onClick={handleCopyLink}
            className="inline-flex items-center justify-center gap-2 px-4 py-3 text-sm font-medium text-[#C8C3B8] border border-white/15 rounded hover:bg-white/5 transition-colors whitespace-nowrap shrink-0"
          >
            {copied ? (
              <>
                <Check className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                <span>Link Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4" aria-hidden="true" />
                <span>Copy Pass Link</span>
              </>
            )}
          </button>
        </div>

        {onCreateAnother && (
          <button
            type="button"
            onClick={onCreateAnother}
            className="text-xs text-[#A09B90] hover:text-[#D4AF37] underline underline-offset-4 transition-colors pt-1"
          >
            Register another guest
          </button>
        )}
      </div>
    </div>
  );
}
