import React, { useEffect, useRef, useState } from 'react';
import { Check, KeyRound, ShieldCheck, Sparkles, X, ExternalLink, Lock } from 'lucide-react';
import {
  CHECKOUT_URL,
  DEV_DEMO_KEY,
  IS_DEV_MODE,
  saveStoredLicense,
  verifyProLicenseKey,
  type VerifiedLicense,
} from '../../lib/license/crypto';
import { BLUEPRINTS } from '../../data/blueprints';
import { SITE } from '../../lib/site';
import { useFocusTrap } from '../common/useFocusTrap';

interface UpgradeModalProps {
  open: boolean;
  onClose: () => void;
  onUnlocked: (license: VerifiedLicense) => void;
  featureName?: string;
}

const PRO_PERKS = [
  '1080p animated flow video (.webm, up to 60fps) & looping .gif for PowerPoint, Keynote & LinkedIn',
  'Watermark-free PNG up to 4K and vector SVG, 2D or 3D isometric, with transparent backgrounds',
  'Editable PowerPoint (.pptx), draw.io (.drawio) & Excalidraw (.excalidraw) exports',
  `All ${BLUEPRINTS.length} production reference blueprints, ready to customize`,
  `$${SITE.proPriceUsd} one-time, no subscription, ${SITE.refundDays}-day money-back guarantee`,
];

export const UpgradeModal: React.FC<UpgradeModalProps> = ({
  open,
  onClose,
  onUnlocked,
  featureName,
}) => {
  const [keyInput, setKeyInput] = useState('');
  const [status, setStatus] = useState<{ type: 'idle' | 'error' | 'success'; msg?: string }>({
    type: 'idle',
  });
  const [verifying, setVerifying] = useState(false);
  const closeTimerRef = useRef<number | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, open);

  useEffect(() => {
    if (!open) {
      setKeyInput('');
      setStatus({ type: 'idle' });
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    };
  }, []);

  if (!open) return null;

  const handleActivate = async (raw: string) => {
    setVerifying(true);
    setStatus({ type: 'idle' });
    const res = await verifyProLicenseKey(raw, undefined, { freshRevocations: true });
    setVerifying(false);
    if (res.valid && res.license) {
      saveStoredLicense(res.license);
      setStatus({ type: 'success', msg: `Unlocked for ${res.license.email}` });
      onUnlocked(res.license);
      closeTimerRef.current = window.setTimeout(() => onClose(), 650);
    } else {
      setStatus({ type: 'error', msg: res.error || 'Invalid license key.' });
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="upgrade-modal-title"
        className="relative w-full max-w-xl overflow-hidden rounded-2xl border border-white/12 bg-[#10141E] shadow-2xl"
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute right-4 top-4 rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
          aria-label="Close modal"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="border-b border-white/8 bg-[#0C1018] px-6 py-5">
          <div className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-sky-400/25 bg-sky-500/10 px-2.5 py-0.5 font-mono text-[11px] font-medium text-sky-300">
            <Sparkles className="h-3.5 w-3.5" />
            XYZ ARCHITECT PRO • ONE-TIME LICENSE
          </div>
          <h2 id="upgrade-modal-title" className="text-xl font-bold tracking-tight text-white">
            {featureName
              ? `Unlock ${featureName} & All Pro Exports`
              : 'Turn Cloud Specs into Animated Executive Slides'}
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            Pay once, keep it forever, including future updates. Emailed receipt for expensing.
          </p>
        </div>

        <div className="space-y-5 p-6">
          <ul className="space-y-2.5 text-sm text-slate-300">
            {PRO_PERKS.map((perk) => (
              <li key={perk} className="flex items-start gap-2.5">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                <span>{perk}</span>
              </li>
            ))}
          </ul>

          <div className="flex flex-col gap-3 rounded-xl border border-sky-400/20 bg-sky-500/[0.06] p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold text-white">$49</span>
                <span className="font-mono text-xs text-slate-400">USD one-time</span>
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 text-xs text-emerald-300">
                <ShieldCheck className="h-3.5 w-3.5" />
                Key emailed in minutes • {SITE.refundDays}-day refund
              </div>
            </div>
            <a
              href={CHECKOUT_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-sky-400 px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-sky-300"
            >
              Get Pro License
              <ExternalLink className="h-4 w-4" />
            </a>
          </div>
          <p className="-mt-2 text-[11px] text-slate-400">
            Secure checkout by Stripe. By purchasing you agree to the{' '}
            <a href="/terms" target="_blank" className="underline hover:text-slate-200">
              Terms of Sale &amp; License
            </a>
            .
          </p>

          <div className="border-t border-white/8 pt-4">
            <label
              htmlFor="upgrade-license-key"
              className="mb-1.5 flex items-center gap-1.5 font-mono text-xs text-slate-400"
            >
              <KeyRound className="h-3.5 w-3.5 text-sky-400" />
              ALREADY HAVE A LICENSE KEY? VERIFY OFFLINE (WEB CRYPTO ED25519)
            </label>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (keyInput.trim() && !verifying) void handleActivate(keyInput);
              }}
            >
              <input
                id="upgrade-license-key"
                data-autofocus
                type="text"
                value={keyInput}
                onChange={(e) => setKeyInput(e.target.value)}
                placeholder="XYZPRO-eyJlbWFpbCI6..."
                className="flex-1 rounded-lg border border-white/10 bg-[#090B10] px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-400 focus:outline-none"
              />
              <button
                type="submit"
                disabled={verifying || !keyInput.trim()}
                className="rounded-lg border border-white/12 bg-white/10 px-4 py-2 text-xs font-semibold text-white transition hover:bg-white/15 disabled:opacity-40"
              >
                {verifying ? 'Verifying…' : 'Activate'}
              </button>
            </form>

            {status.type === 'error' && (
              <p className="mt-2 text-xs text-rose-400" role="alert">
                {status.msg}
              </p>
            )}
            {status.type === 'success' && (
              <p className="mt-2 text-xs text-emerald-400" role="status">
                {status.msg}
              </p>
            )}

            {IS_DEV_MODE && (
              <div className="mt-3 flex items-center justify-between rounded-lg border border-amber-400/20 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                <span className="flex items-center gap-1.5 font-mono">
                  <Lock className="h-3.5 w-3.5" />
                  DEV MODE: Test Pro exporters with <code className="font-bold">{DEV_DEMO_KEY}</code>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setKeyInput(DEV_DEMO_KEY);
                    void handleActivate(DEV_DEMO_KEY);
                  }}
                  className="rounded bg-amber-400/20 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-100 hover:bg-amber-400/30"
                >
                  Unlock Dev Demo
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
