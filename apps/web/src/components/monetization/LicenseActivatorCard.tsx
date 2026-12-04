import React, { useEffect, useState } from 'react';
import { Check, KeyRound, Mail, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import {
  clearStoredLicense,
  DEV_DEMO_KEY,
  getVerifiedStoredLicense,
  IS_DEV_MODE,
  IS_RECOVERY_CONFIGURED,
  requestLicenseResend,
  saveStoredLicense,
  subscribeLicenseChanges,
  verifyProLicenseKey,
  type VerifiedLicense,
} from '../../lib/license/crypto';
import { SITE, SUPPORT_MAILTO } from '../../lib/site';

export const LicenseActivatorCard: React.FC = () => {
  const [license, setLicense] = useState<VerifiedLicense | null>(null);
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showRecover, setShowRecover] = useState(false);
  const [recoverEmail, setRecoverEmail] = useState('');
  const [recoverBusy, setRecoverBusy] = useState(false);
  const [recoverResult, setRecoverResult] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    let active = true;
    void getVerifiedStoredLicense().then((verified) => {
      if (active) setLicense(verified);
    });
    const unsubscribe = subscribeLicenseChanges((next) => {
      if (active) setLicense(next);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const activate = async (raw: string) => {
    setBusy(true);
    setError(null);
    const res = await verifyProLicenseKey(raw, undefined, { freshRevocations: true });
    setBusy(false);
    if (res.valid && res.license) {
      saveStoredLicense(res.license);
      setLicense(res.license);
      setInput('');
    } else {
      setError(res.error || 'Verification failed.');
    }
  };

  const recover = async () => {
    setRecoverBusy(true);
    setRecoverResult(null);
    const res = await requestLicenseResend(recoverEmail);
    setRecoverBusy(false);
    setRecoverResult(res);
  };

  if (license) {
    return (
      <div className="rounded-2xl border border-emerald-400/30 bg-emerald-500/[0.07] p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-400/15 text-emerald-400">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                XYZ Architect Pro Active
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                    license.isDevDemo
                      ? 'bg-amber-400/20 text-amber-300'
                      : 'bg-emerald-400/20 text-emerald-300'
                  }`}
                >
                  {license.isDevDemo ? 'DEV DEMO' : 'ED25519 VERIFIED'}
                </span>
              </div>
              <div className="font-mono text-xs text-slate-300">
                Licensed to {license.email} • Issued {license.issuedAt}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <a
              href="/studio"
              className="rounded-lg bg-emerald-400 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-300"
            >
              Open Pro Studio
            </a>
            <button
              type="button"
              onClick={() => {
                clearStoredLicense();
                setLicense(null);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-3 py-2 text-xs text-slate-400 hover:text-rose-300"
            >
              <Trash2 className="h-3.5 w-3.5" /> Deactivate
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-white/10 bg-[#121620] p-6">
      <div className="mb-3 flex items-center gap-2 font-mono text-xs font-semibold uppercase tracking-wider text-sky-400">
        <KeyRound className="h-4 w-4" />
        Activate Existing Pro License (100% Offline Ed25519)
      </div>
      <p className="mb-4 text-sm text-slate-400">
        Paste your <code className="text-slate-200">XYZPRO-...</code> key below. Signature verification happens locally in your browser using the Web Crypto API — zero account creation or license server required.
      </p>
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (input.trim() && !busy) void activate(input);
        }}
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="XYZPRO-eyJlbWFpbCI6..."
          aria-label="XYZ Architect Pro license key"
          className="flex-1 rounded-xl border border-white/10 bg-[#090B10] px-4 py-2.5 font-mono text-xs text-white placeholder:text-slate-600 focus:border-sky-400 focus:outline-none"
        />
        <button
          type="submit"
          disabled={busy || !input.trim()}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-sky-400 px-5 py-2.5 text-xs font-semibold text-slate-950 hover:bg-sky-300 disabled:opacity-40"
        >
          <ShieldCheck className="h-4 w-4" />
          {busy ? 'Verifying…' : 'Verify & Unlock'}
        </button>
      </form>
      {error && (
        <p className="mt-2 text-xs text-rose-400" role="alert">
          {error}
        </p>
      )}

      <div className="mt-4 border-t border-white/5 pt-4">
        {!showRecover ? (
          <button
            type="button"
            onClick={() => setShowRecover(true)}
            className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-sky-300"
          >
            <Mail className="h-3.5 w-3.5" /> Lost your key? Resend it to your purchase email
          </button>
        ) : IS_RECOVERY_CONFIGURED ? (
          <form
            className="flex flex-col gap-2 sm:flex-row"
            onSubmit={(e) => {
              e.preventDefault();
              if (recoverEmail.trim() && !recoverBusy) void recover();
            }}
          >
            <label htmlFor="xyz-recover-email" className="sr-only">
              Purchase email
            </label>
            <input
              id="xyz-recover-email"
              type="email"
              required
              autoComplete="email"
              value={recoverEmail}
              onChange={(e) => setRecoverEmail(e.target.value)}
              placeholder="you@company.com"
              className="flex-1 rounded-xl border border-white/10 bg-[#090B10] px-4 py-2.5 text-xs text-white placeholder:text-slate-600 focus:border-sky-400 focus:outline-none"
            />
            <button
              type="submit"
              disabled={recoverBusy || !recoverEmail.trim()}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-sky-400/40 px-5 py-2.5 text-xs font-semibold text-sky-200 hover:bg-sky-400/10 disabled:opacity-40"
            >
              <Mail className="h-4 w-4" />
              {recoverBusy ? 'Sending…' : 'Resend my key'}
            </button>
          </form>
        ) : (
          <p className="text-xs text-slate-400">
            Search your inbox for “XYZ Architect Pro License Key”, or email{' '}
            <a className="text-sky-300 underline" href={SUPPORT_MAILTO}>
              {SITE.supportEmail}
            </a>{' '}
            from your purchase address and we'll resend it.
          </p>
        )}
        {recoverResult && (
          <p
            className={`mt-2 text-xs ${recoverResult.ok ? 'text-emerald-300' : 'text-rose-400'}`}
            role={recoverResult.ok ? 'status' : 'alert'}
          >
            {recoverResult.message}
          </p>
        )}
      </div>

      {IS_DEV_MODE && (
        <div className="mt-4 flex items-center justify-between rounded-xl border border-amber-400/20 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
          <span className="font-mono">
            Local Dev Mode: Use <strong>{DEV_DEMO_KEY}</strong> to verify all Pro exporters.
          </span>
          <button
            type="button"
            onClick={() => void activate(DEV_DEMO_KEY)}
            className="inline-flex items-center gap-1 rounded-lg bg-amber-400/20 px-3 py-1 font-mono text-[11px] font-semibold text-amber-100 hover:bg-amber-400/30"
          >
            <Check className="h-3.5 w-3.5" /> Unlock Dev Demo
          </button>
        </div>
      )}
    </div>
  );
};
