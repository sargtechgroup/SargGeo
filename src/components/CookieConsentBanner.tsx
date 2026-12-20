import { useEffect, useState } from 'react';
import { Cookie, Settings2, Check, X } from 'lucide-react';
import type { LegalTab } from './LegalModal.tsx';

const COOKIE_CONSENT_KEY = 'my_geocenter_cookie_consent_v1';

export interface CookiePreferences {
  essential: true;
  preferences: boolean;
  analytics: boolean;
  savedAt: string;
}

interface CookieConsentBannerProps {
  forceOpen?: boolean;
  onCloseForceOpen?: () => void;
  onOpenLegal: (tab: LegalTab) => void;
}

export function CookieConsentBanner({
  forceOpen = false,
  onCloseForceOpen,
  onOpenLegal,
}: CookieConsentBannerProps) {
  const [visible, setVisible] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [prefsEnabled, setPrefsEnabled] = useState(true);
  const [analyticsEnabled, setAnalyticsEnabled] = useState(true);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(COOKIE_CONSENT_KEY);
      if (!saved) {
        setVisible(true);
      } else {
        const parsed = JSON.parse(saved) as CookiePreferences;
        setPrefsEnabled(Boolean(parsed.preferences));
        setAnalyticsEnabled(Boolean(parsed.analytics));
      }
    } catch {
      setVisible(true);
    }
  }, []);

  useEffect(() => {
    if (forceOpen) {
      setVisible(true);
      setShowDetails(true);
    }
  }, [forceOpen]);

  const saveConsent = (preferences: boolean, analytics: boolean) => {
    const payload: CookiePreferences = {
      essential: true,
      preferences,
      analytics,
      savedAt: new Date().toISOString(),
    };
    try {
      localStorage.setItem(COOKIE_CONSENT_KEY, JSON.stringify(payload));
    } catch {
      // ignore storage quota errors
    }
    setPrefsEnabled(preferences);
    setAnalyticsEnabled(analytics);
    setVisible(false);
    setShowDetails(false);
    onCloseForceOpen?.();
  };

  if (!visible) return null;

  return (
    <div className="fixed bottom-20 md:bottom-4 left-3 right-3 sm:left-4 sm:right-4 z-[60] flex justify-center pointer-events-none">
      <div className="pointer-events-auto w-full max-w-3xl bg-white/95 backdrop-blur-md rounded-2xl border border-slate-200 shadow-2xl p-4 sm:p-5 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="w-9 h-9 rounded-xl bg-sky-100 text-sky-700 flex items-center justify-center shrink-0 mt-0.5">
              <Cookie className="w-5 h-5" />
            </span>
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-slate-900">
                We value your privacy &amp; cookies
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                My GeoCenter uses essential cookies for secure login and session state, plus optional cookies to remember your map preferences and improve performance. View our{' '}
                <button
                  type="button"
                  onClick={() => onOpenLegal('privacy')}
                  className="text-sky-700 font-semibold hover:underline"
                >
                  Privacy Policy
                </button>
                ,{' '}
                <button
                  type="button"
                  onClick={() => onOpenLegal('terms')}
                  className="text-sky-700 font-semibold hover:underline"
                >
                  Terms &amp; Conditions
                </button>
                , and{' '}
                <button
                  type="button"
                  onClick={() => onOpenLegal('refund')}
                  className="text-sky-700 font-semibold hover:underline"
                >
                  Refund Terms
                </button>
                .
              </p>
            </div>
          </div>
          {forceOpen && (
            <button
              type="button"
              onClick={() => {
                setVisible(false);
                onCloseForceOpen?.();
              }}
              className="p-1 text-slate-400 hover:text-slate-700"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {showDetails && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-slate-100 text-xs">
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5 flex items-start justify-between gap-2">
              <div>
                <div className="font-bold text-slate-900">Essential</div>
                <div className="text-[11px] text-slate-500">Auth, security &amp; credits.</div>
              </div>
              <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded">
                Always On
              </span>
            </div>
            <label className="rounded-xl bg-slate-50 border border-slate-200 p-2.5 flex items-start justify-between gap-2 cursor-pointer">
              <div>
                <div className="font-bold text-slate-900">Map Preferences</div>
                <div className="text-[11px] text-slate-500">Saved map types &amp; UI state.</div>
              </div>
              <input
                type="checkbox"
                checked={prefsEnabled}
                onChange={(e) => setPrefsEnabled(e.target.checked)}
                className="mt-1 rounded border-slate-300 text-sky-600"
              />
            </label>
            <label className="rounded-xl bg-slate-50 border border-slate-200 p-2.5 flex items-start justify-between gap-2 cursor-pointer">
              <div>
                <div className="font-bold text-slate-900">Analytics</div>
                <div className="text-[11px] text-slate-500">Helps improve tools &amp; speed.</div>
              </div>
              <input
                type="checkbox"
                checked={analyticsEnabled}
                onChange={(e) => setAnalyticsEnabled(e.target.checked)}
                className="mt-1 rounded border-slate-300 text-sky-600"
              />
            </label>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={() => setShowDetails((v) => !v)}
            className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5"
          >
            <Settings2 className="w-3.5 h-3.5" />
            {showDetails ? 'Hide Preferences' : 'Manage Preferences'}
          </button>
          <button
            type="button"
            onClick={() => saveConsent(false, false)}
            className="px-3.5 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-800"
          >
            Essential Only
          </button>
          {showDetails ? (
            <button
              type="button"
              onClick={() => saveConsent(prefsEnabled, analyticsEnabled)}
              className="px-4 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <Check className="w-3.5 h-3.5" />
              Save Preferences
            </button>
          ) : (
            <button
              type="button"
              onClick={() => saveConsent(true, true)}
              className="px-4 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <Check className="w-3.5 h-3.5" />
              Accept All
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
