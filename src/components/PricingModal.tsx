import { useState } from 'react';
import {
  X,
  Check,
  Coins,
  AlertTriangle,
  Zap,
  History,
  Info,
} from 'lucide-react';
import { useCredits } from '../context/CreditsContext.tsx';
import {
  PRICING_TIERS,
  PAYG_PACK,
  BILLING_CYCLES,
  type BillingCycle,
} from '../engine/credits.ts';

const COST_EXAMPLES = [
  { job: 'KML → Shapefile (route / placemarks)', cost: '0.75 cr' },
  { job: 'DWG / DXF → KML (site drawing, 2 MB)', cost: '0.89 cr' },
  { job: 'Shapefile → Clean Excel / CSV (1 MB)', cost: '0.77 cr' },
  { job: 'JPEG → Erdas IMG / PNG (3 MB)', cost: '1.11 cr' },
  { job: 'GeoTIFF → GeoTIFF reprojected (50 MB)', cost: '3.00 cr' },
  { job: 'Country-wide Shapefile → GeoJSON (200 MB)', cost: '4.35 cr' },
  { job: 'Photos to Map (≤25 / ≤100 / ≤500 / 1,000+)', cost: '0.4 / 0.8 / 1.5 / 4.0 cr' },
  { job: 'Combine Layers (Workbench or Map Viewer)', cost: '0.50 cr + 0.10 / extra layer' },
  { job: 'Wells & Pipelines Spatial Search (around LSD/GPS)', cost: '0.50 cr' },
  { job: 'Save Project or Cloud Layer (Workbench / Map)', cost: '0.25 cr' },
  { job: 'Map Viewer panning & Pre-Save Wizard', cost: 'Free (0.25 cr to export)' },
];

export function PricingModal() {
  const { account, pricingOpen, blockedReason, closePricing } = useCredits();
  const [selectedNotice, setSelectedNotice] = useState<string | null>(null);
  const [cycle, setCycle] = useState<BillingCycle>('yearly');

  if (!pricingOpen) return null;

  const activeCycle = BILLING_CYCLES.find((c) => c.id === cycle) ?? BILLING_CYCLES[0];
  const pct = Math.min(100, Math.max(0, (account.balance / account.maxCredits) * 100));

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 bg-slate-50/80">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-sky-100 text-sky-700 flex items-center justify-center">
              <Coins className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-bold text-slate-900 text-lg">
                My GeoCenter Credits &amp; Plans
              </h2>
              <p className="text-xs text-slate-500">
                Unregistered guests get a hard cap of 4 credits total. Upgrade anytime for monthly rollovers or pay-as-you-go packs.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closePricing}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-200/60"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Blocked / Out-of-Credits Alert */}
          {blockedReason && (
            <div className="rounded-xl bg-amber-50 border border-amber-300 p-4 flex items-start gap-3 text-sm text-amber-900">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">Not enough credits for this job</div>
                <div className="text-xs text-amber-800 mt-0.5">{blockedReason}</div>
              </div>
            </div>
          )}

          {/* Current Balance Bar */}
          <div className="rounded-2xl bg-slate-900 text-white p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-xs text-slate-400 uppercase tracking-wider font-semibold">
                Your Current Balance ({account.planName})
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-3xl font-extrabold font-mono text-sky-400">
                  {account.balance.toFixed(2)}
                </span>
                <span className="text-sm text-slate-400 font-mono">
                  / {account.maxCredits.toFixed(2)} credits remaining
                </span>
              </div>
            </div>
            <div className="w-full sm:w-64 space-y-1.5">
              <div className="h-2.5 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${
                    pct <= 20 ? 'bg-rose-500' : pct <= 50 ? 'bg-amber-400' : 'bg-emerald-400'
                  }`}
                  style={{ width: `${pct}%` }}
                />
              </div>
              <div className="flex justify-between text-[11px] text-slate-400 font-mono">
                <span>Used: {account.usedTotal.toFixed(2)} cr</span>
                <span>Hard cap: {account.maxCredits} cr</span>
              </div>
            </div>
          </div>

          {selectedNotice && (
            <div className="rounded-xl bg-sky-50 border border-sky-200 p-3.5 text-xs text-sky-900 flex items-center justify-between">
              <span>{selectedNotice}</span>
              <button
                type="button"
                onClick={() => setSelectedNotice(null)}
                className="text-sky-600 hover:underline font-semibold ml-3"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Billing Cycle Switcher: Monthly / Bi-Monthly / Yearly */}
          <div className="flex justify-center">
            <div className="inline-flex items-center gap-1 rounded-2xl bg-slate-100 p-1.5 border border-slate-200">
              {BILLING_CYCLES.map((c) => {
                const active = cycle === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setCycle(c.id)}
                    className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition ${
                      active
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <span>{c.label}</span>
                    {c.discountBadge && (
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                          active
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {c.discountBadge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 4-Column Pricing Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {PRICING_TIERS.map((tier) => {
              const isCurrent = account.planId === tier.id;
              const effectiveMonthly =
                tier.priceMonthly === 0
                  ? 0
                  : Math.round(tier.priceMonthly * activeCycle.multiplier * 100) / 100;
              const billedTotal =
                Math.round(effectiveMonthly * activeCycle.monthsPerBill * 100) / 100;
              const perCredit =
                tier.priceMonthly === 0
                  ? tier.perCreditLabel
                  : `$${(effectiveMonthly / tier.monthlyCredits).toFixed(
                      effectiveMonthly / tier.monthlyCredits < 0.01 ? 4 : 3
                    )} per credit`;

              return (
                <div
                  key={tier.id}
                  className={`relative rounded-2xl p-5 flex flex-col justify-between transition ${
                    tier.popular
                      ? 'border-2 border-sky-600 bg-white shadow-lg shadow-sky-600/10'
                      : 'border border-slate-200 bg-white'
                  }`}
                >
                  {tier.popular && (
                    <span className="absolute -top-3 left-1/2 -translate-x-1/2 px-3 py-0.5 rounded-full bg-sky-700 text-white text-[11px] font-bold shadow-xs">
                      Most popular
                    </span>
                  )}

                  <div className="space-y-4">
                    <div>
                      <h3 className="font-bold text-slate-900 text-base">{tier.name}</h3>
                      <div className="text-xs font-semibold text-slate-700 mt-1">
                        {tier.creditsLabel}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {tier.conversionsNote}
                      </div>
                    </div>

                    <div>
                      <div className="flex items-baseline gap-1">
                        <span className="text-3xl font-extrabold text-slate-900">
                          ${effectiveMonthly % 1 === 0 ? effectiveMonthly : effectiveMonthly.toFixed(2)}
                        </span>
                        <span className="text-xs text-slate-500">/mo</span>
                      </div>
                      {tier.priceMonthly > 0 && activeCycle.monthsPerBill > 1 && (
                        <div className="text-[11px] font-medium text-emerald-700 mt-0.5">
                          ${billedTotal.toFixed(2)} {activeCycle.billLabel}
                        </div>
                      )}
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {perCredit}
                      </div>
                    </div>

                    <ul className="space-y-2 pt-2 border-t border-slate-100">
                      {tier.features.map((feat) => (
                        <li key={feat} className="flex items-start gap-2 text-xs text-slate-700">
                          <Check className="w-3.5 h-3.5 text-sky-600 shrink-0 mt-0.5" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <button
                    type="button"
                    disabled={isCurrent}
                    onClick={() =>
                      setSelectedNotice(
                        `Ready to connect Stripe checkout for ${tier.name} (${activeCycle.label}: $${billedTotal.toFixed(2)} ${activeCycle.billLabel} — ${tier.creditsLabel}).`
                      )
                    }
                    className={`mt-5 w-full py-2.5 rounded-xl text-xs font-semibold transition ${
                      isCurrent
                        ? 'bg-slate-100 text-slate-400 cursor-not-allowed border border-slate-200'
                        : tier.popular
                        ? 'bg-sky-700 hover:bg-sky-600 text-white shadow-sm'
                        : 'bg-white hover:bg-slate-50 text-slate-900 border border-slate-300'
                    }`}
                  >
                    {isCurrent ? 'Current plan' : tier.ctaLabel}
                  </button>
                </div>
              );
            })}
          </div>

          {/* Pay-As-You-Go Pack Banner */}
          <div className="rounded-2xl border border-teal-200 bg-gradient-to-r from-teal-50/80 to-sky-50/80 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-teal-600 text-white flex items-center justify-center shrink-0">
                <Zap className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h4 className="font-bold text-slate-900 text-sm">{PAYG_PACK.name}</h4>
                  <span className="text-xs font-mono font-bold px-2 py-0.5 rounded-full bg-teal-100 text-teal-800">
                    {PAYG_PACK.credits} credits for ${PAYG_PACK.price}
                  </span>
                </div>
                <p className="text-xs text-slate-600 mt-0.5">
                  {PAYG_PACK.note} ({PAYG_PACK.perCredit}) — no monthly subscription required.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                setSelectedNotice(
                  `Ready to connect Stripe checkout for ${PAYG_PACK.name} ($${PAYG_PACK.price} for ${PAYG_PACK.credits} non-expiring credits).`
                )
              }
              className="px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold shrink-0 shadow-sm transition"
            >
              Buy 25 Credits — ${PAYG_PACK.price}
            </button>
          </div>

          {/* Credit Cost Reference & Recent Usage */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 rounded-2xl border border-slate-200 p-4 space-y-3">
              <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-700">
                <Info className="w-4 h-4 text-sky-600" />
                How Credits Are Calculated
              </div>
              <div className="divide-y divide-slate-100 text-xs">
                {COST_EXAMPLES.map((row) => (
                  <div key={row.job} className="py-2 flex items-center justify-between gap-2">
                    <span className="text-slate-700">{row.job}</span>
                    <span className="font-mono font-semibold text-sky-700 shrink-0">
                      {row.cost}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-5 rounded-2xl border border-slate-200 p-4 space-y-3">
              <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-700">
                <History className="w-4 h-4 text-teal-600" />
                Recent Credit Activity ({account.history.length})
              </div>
              {account.history.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">
                  No credits spent yet. You have all {account.balance.toFixed(2)} guest credits available.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto text-xs">
                  {account.history.map((tx) => (
                    <div key={tx.id} className="py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium text-slate-800 truncate">{tx.action}</div>
                        <div className="text-[11px] text-slate-400">
                          Left: {tx.remainingAfter.toFixed(2)} cr
                        </div>
                      </div>
                      <span className="font-mono font-semibold text-rose-600 shrink-0">
                        -{tx.cost.toFixed(2)} cr
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
