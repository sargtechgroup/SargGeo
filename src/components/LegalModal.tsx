import { useState } from 'react';
import { X, ShieldCheck, FileText, RotateCcw, Cookie } from 'lucide-react';

export type LegalTab = 'privacy' | 'terms' | 'refund';

interface LegalModalProps {
  initialTab: LegalTab;
  onClose: () => void;
  onOpenCookieSettings?: () => void;
}

export function LegalModal({
  initialTab,
  onClose,
  onOpenCookieSettings,
}: LegalModalProps) {
  const [tab, setTab] = useState<LegalTab>(initialTab);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-slate-900 to-sky-900 text-white flex items-center justify-between shrink-0">
          <div>
            <h2 className="font-bold text-sm">My GeoCenter — Legal &amp; Policies</h2>
            <p className="text-[11px] text-sky-200">
              Effective Date: December 2026 • Last Updated: December 2026
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab Bar */}
        <div className="px-5 pt-3 pb-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setTab('privacy')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition ${
              tab === 'privacy'
                ? 'bg-slate-900 text-white'
                : 'bg-white border border-slate-200 text-slate-600 hover:text-slate-900'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Privacy Policy
          </button>
          <button
            type="button"
            onClick={() => setTab('terms')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition ${
              tab === 'terms'
                ? 'bg-slate-900 text-white'
                : 'bg-white border border-slate-200 text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            Terms &amp; Conditions
          </button>
          <button
            type="button"
            onClick={() => setTab('refund')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition ${
              tab === 'refund'
                ? 'bg-slate-900 text-white'
                : 'bg-white border border-slate-200 text-slate-600 hover:text-slate-900'
            }`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Refund Terms
          </button>
          {onOpenCookieSettings && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenCookieSettings();
              }}
              className="ml-auto px-3 py-1.5 rounded-xl text-xs font-semibold bg-white border border-slate-200 text-slate-600 hover:text-sky-700 flex items-center gap-1.5"
            >
              <Cookie className="w-3.5 h-3.5" />
              Cookie Settings
            </button>
          )}
        </div>

        {/* Policy Body */}
        <div className="p-6 overflow-y-auto text-xs text-slate-700 leading-relaxed space-y-4">
          {tab === 'privacy' && (
            <>
              <h3 className="text-base font-extrabold text-slate-900">Privacy Policy</h3>
              <p>
                My GeoCenter respects your privacy and is committed to protecting your personal information and geospatial project data. This Privacy Policy explains what data we collect, how we use it, and your rights when using our web application, map viewer, converters, and API.
              </p>

              <h4 className="font-bold text-slate-900 text-xs uppercase tracking-wider pt-1">
                1. Information We Collect
              </h4>
              <ul className="list-disc pl-5 space-y-1">
                <li>
                  <strong>Account Information:</strong> When you register, we collect your name, email address, company/organization (optional), phone number (optional), and securely hashed password.
                </li>
                <li>
                  <strong>Geospatial Files &amp; Projects:</strong> Files you upload for format conversion are processed in your browser where possible. Saved map projects, datasets, and elevation pins are stored in your account only when you explicitly choose to save them.
                </li>
                <li>
                  <strong>Usage &amp; Credit Records:</strong> We record credit balances, usage transactions, and subscription status to prevent abuse and maintain accurate billing records.
                </li>
                <li>
                  <strong>Technical Data:</strong> Standard server logs (IP address, browser type, request timestamps) are used for security, rate limiting, and service reliability.
                </li>
              </ul>

              <h4 className="font-bold text-slate-900 text-xs uppercase tracking-wider pt-1">
                2. How We Use Your Data
              </h4>
              <ul className="list-disc pl-5 space-y-1">
                <li>To provide GIS/CAD/raster conversion, coordinate transformations, LSD lookups, elevation profiles, and live map layers.</li>
                <li>To sync your saved projects, combined layers, and account preferences across sessions.</li>
                <li>To process subscription plans, pay-as-you-go credit packs, and customer support requests.</li>
                <li>We <strong>never sell</strong> your personal data or uploaded GIS files to third parties.</li>
              </ul>

              <h4 className="font-bold text-slate-900 text-xs uppercase tracking-wider pt-1">
                3. Cookies &amp; Local Storage
              </h4>
              <p>
                We use essential session cookies to keep you signed in securely, plus optional preference storage (such as your last map type, saved local projects, and cookie consent choices). You may update your preferences anytime via <strong>Cookie Settings</strong>.
              </p>

              <h4 className="font-bold text-slate-900 text-xs uppercase tracking-wider pt-1">
                4. Data Security &amp; Your Rights
              </h4>
              <p>
                Passwords are protected with cryptographic scrypt hashing, and session tokens are stored securely. You may request access to, export of, or permanent deletion of your account and saved projects at any time by contacting support at <span className="font-mono text-sky-700">support@mygeocenter.com</span>.
              </p>
            </>
          )}

          {tab === 'terms' && (
            <>
              <h3 className="text-base font-extrabold text-slate-900">Terms &amp; Conditions</h3>
              <p>
                By accessing or using My GeoCenter (&ldquo;the Service&rdquo;), you agree to be bound by these Terms &amp; Conditions. If you do not agree, please discontinue use of the Service.
              </p>

              <h4 className="font-bold text-slate-900 text-xs uppercase tracking-wider pt-1">
                1. Use of Service &amp; Credits
              </h4>
              <ul className="list-disc pl-5 space-y-1">
                <li>Unregistered visitors receive a one-time allowance of 4.00 free credits. Creating an account carries over any credits already used and unlocks cloud project saving, higher limits, and paid plans.</li>
                <li>Credits are deducted per operation (file conversions, map exports, batch LSD lookups, photos-to-map uploads, layer combinations, cloud saves, and live data queries) as displayed before each action.</li>
                <li>Automated scraping, circumventing credit limits, or abusive API traffic is strictly prohibited and may result in account suspension.</li>
              </ul>

              <h4 className="font-bold text-slate-900 text-xs uppercase tracking-wider pt-1">
                2. Third-Party Public GIS &amp; Maritime Data Disclaimer
              </h4>
              <p>
                My GeoCenter integrates public geospatial feeds including provincial and federal regulatory registries (AER, BCER, IHS, LIO, US EIA/BOEM/HIFLD, UK NSTA, Norway NOD, Geoscience Australia), OpenStreetMap, Open-Meteo terrain elevation, and live marine AIS feeds. These datasets are provided <strong>&ldquo;as-is&rdquo; for informational and planning purposes only</strong>.
              </p>
              <p>
                <strong>Important Safety &amp; Survey Notice:</strong> Do not rely solely on My GeoCenter for legal land surveying, underground utility locates (always contact your local One-Call / 811 service before digging), aviation, or maritime navigation.
              </p>

              <h4 className="font-bold text-slate-900 text-xs uppercase tracking-wider pt-1">
                3. Ownership &amp; Intellectual Property
              </h4>
              <p>
                You retain 100% ownership of all files, spreadsheets, photos, and geospatial layers you upload or create. You grant My GeoCenter only the limited technical license needed to process and store your files on your behalf.
              </p>

              <h4 className="font-bold text-slate-900 text-xs uppercase tracking-wider pt-1">
                4. Limitation of Liability
              </h4>
              <p>
                To the maximum extent permitted by law, My GeoCenter shall not be liable for indirect, incidental, or consequential damages arising from data inaccuracies, third-party API outages, or field decisions made using exported coordinates.
              </p>
            </>
          )}

          {tab === 'refund' && (
            <>
              <h3 className="text-base font-extrabold text-slate-900">Refund Terms</h3>
              <p>
                We want you to be confident using My GeoCenter. Please review our straightforward refund policy for subscriptions and Pay-As-You-Go credit packs:
              </p>

              <h4 className="font-bold text-slate-900 text-xs uppercase tracking-wider pt-1">
                1. Subscription Plans (Monthly, Bi-Monthly &amp; Yearly)
              </h4>
              <ul className="list-disc pl-5 space-y-1">
                <li>
                  <strong>7-Day Satisfaction Window:</strong> New paid subscriptions are eligible for a full refund within <strong>7 days</strong> of the initial purchase provided fewer than <strong>10%</strong> of the plan&apos;s monthly credits have been consumed.
                </li>
                <li>
                  <strong>Annual &amp; Bi-Monthly Renewals:</strong> If you forgot to cancel before renewal, contact us within <strong>7 days</strong> of the renewal charge (with no new cycle credits used) for a full refund.
                </li>
                <li>
                  <strong>Cancel Anytime:</strong> You can cancel your subscription at any time to prevent future billing. You will retain access to your remaining credits and saved projects through the end of your current billing period.
                </li>
              </ul>

              <h4 className="font-bold text-slate-900 text-xs uppercase tracking-wider pt-1">
                2. Pay-As-You-Go Credit Packs
              </h4>
              <ul className="list-disc pl-5 space-y-1">
                <li>Pay-As-You-Go credits never expire while your account remains active.</li>
                <li>Completely unused credit packs may be refunded within <strong>14 days</strong> of purchase. Partially consumed credit packs are non-refundable except in cases of verified technical failure.</li>
              </ul>

              <h4 className="font-bold text-slate-900 text-xs uppercase tracking-wider pt-1">
                3. Failed Conversions &amp; Billing Errors
              </h4>
              <p>
                If a technical error deducts credits for a failed conversion or you experience a duplicate charge, we will promptly restore the credits or issue a 100% refund to your original payment method.
              </p>

              <h4 className="font-bold text-slate-900 text-xs uppercase tracking-wider pt-1">
                4. How to Request a Refund
              </h4>
              <p>
                Email <span className="font-mono text-sky-700">billing@mygeocenter.com</span> with your account email and transaction date. Approved refunds are processed within <strong>5–7 business days</strong> back to your original payment method.
              </p>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
