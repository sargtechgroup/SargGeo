import { useEffect, useState } from 'react';
import {
  X,
  UserPlus,
  Truck,
  Flame,
  ShieldCheck,
  Users,
  CheckCircle2,
  ArrowRight,
  ArrowLeft,
  Copy,
  Check,
  AlertCircle,
  Smartphone,
} from 'lucide-react';
import { DELIVERY_VEHICLE_TYPES } from '../engine/vehicleTypes.ts';

interface ConnectedAccountItem {
  id: number;
  uuid: string;
  displayName: string;
  email: string;
  organization?: string;
}

interface ExistingMember {
  userId: number;
  email: string;
  displayName: string;
  role: string;
}

interface AddDeliveryTeamWizardProps {
  open: boolean;
  companyName: string;
  seatLimit: number;
  existingMembers: ExistingMember[];
  onClose: () => void;
  onMembersAdded: () => void;
}

type RoleType = 'driver' | 'hotshot' | 'dispatcher';

interface AddedResult {
  identifier: string;
  displayName?: string;
  email?: string;
  role: RoleType;
  ok: boolean;
  error?: string;
}

const ROLE_OPTIONS: {
  id: RoleType;
  title: string;
  badge: string;
  desc: string;
  perks: string[];
  icon: typeof Truck;
  accent: string;
}[] = [
  {
    id: 'driver',
    title: 'Delivery Driver',
    badge: 'Field Driver',
    desc: 'Receives live pickup popups on their phone, views TDG placards & SDS sheets, and tracks live GPS km & hours.',
    perks: ['Instant phone pickup alerts', 'Full-screen PWA Delivery Map', '1-tap Drive-to-LSD & SDS viewer'],
    icon: Truck,
    accent: 'border-sky-500 bg-sky-50/70',
  },
  {
    id: 'hotshot',
    title: 'Hotshot Personnel',
    badge: 'Rush / Priority',
    desc: 'Dedicated rush & hotshot operator for urgent oilfield and lease-road deliveries with real-time telemetry.',
    perks: ['Priority rush dispatch badge', 'Chime + vibrate phone alerts', 'Live speed, LSD & route tracking'],
    icon: Flame,
    accent: 'border-rose-500 bg-rose-50/70',
  },
  {
    id: 'dispatcher',
    title: 'Dispatcher',
    badge: 'Operations',
    desc: 'Assigns pickups & dropoffs on the Delivery Map, monitors live Driver Accepted status, and manages invoices.',
    perks: ['Dispatch Map & Board control', 'See Driver Accepted timestamps', 'Manage jobs & printable invoices'],
    icon: ShieldCheck,
    accent: 'border-emerald-500 bg-emerald-50/70',
  },
];

export function AddDeliveryTeamWizard({
  open,
  companyName,
  seatLimit,
  existingMembers,
  onClose,
  onMembersAdded,
}: AddDeliveryTeamWizardProps) {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [role, setRole] = useState<RoleType>('driver');
  const [vehicleType, setVehicleType] = useState<string>('Pickup Truck (1/2 Ton)');
  const [manualInput, setManualInput] = useState('');
  const [selectedConnectedEmails, setSelectedConnectedEmails] = useState<string[]>([]);
  const [connectedAccounts, setConnectedAccounts] = useState<ConnectedAccountItem[]>([]);
  const [loadingConnected, setLoadingConnected] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [results, setResults] = useState<AddedResult[]>([]);
  const [copiedMsg, setCopiedMsg] = useState(false);

  useEffect(() => {
    if (!open) return;
    setStep(1);
    setRole('driver');
    setManualInput('');
    setSelectedConnectedEmails([]);
    setResults([]);
    setCopiedMsg(false);

    // Load connected teammates so user can 1-click pick them in Step 2
    setLoadingConnected(true);
    fetch('/api/v1/connect/overview')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (Array.isArray(data?.connections)) {
          setConnectedAccounts(data.connections);
        }
      })
      .catch(() => {})
      .finally(() => setLoadingConnected(false));
  }, [open]);

  if (!open) return null;

  const existingEmailSet = new Set(existingMembers.map((m) => m.email.toLowerCase()));

  // Parse comma/newline/semicolon separated emails or UUIDs + selected connected accounts
  const manualList = manualInput
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const combinedIdentifiers = Array.from(
    new Set([...selectedConnectedEmails, ...manualList])
  );

  const toggleConnectedEmail = (email: string) => {
    setSelectedConnectedEmails((prev) =>
      prev.includes(email) ? prev.filter((e) => e !== email) : [...prev, email]
    );
  };

  const handleConfirmAdd = async () => {
    if (combinedIdentifiers.length === 0) return;
    setSubmitting(true);
    const out: AddedResult[] = [];
    try {
      for (const identifier of combinedIdentifiers) {
        try {
          const resp = await fetch('/api/v1/modules/delivery/members', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ identifier, role, vehicleType: role === 'dispatcher' ? '' : vehicleType }),
          });
          const data = await resp.json();
          if (resp.ok) {
            out.push({
              identifier,
              displayName: data.member?.displayName || identifier,
              email: data.member?.email || identifier,
              role,
              ok: true,
            });
          } else {
            out.push({
              identifier,
              role,
              ok: false,
              error: data.error || 'Could not add user.',
            });
          }
        } catch {
          out.push({
            identifier,
            role,
            ok: false,
            error: 'Network error while adding user.',
          });
        }
      }
      setResults(out);
      if (out.some((r) => r.ok)) {
        onMembersAdded();
      }
      setStep(4);
    } finally {
      setSubmitting(false);
    }
  };

  const successCount = results.filter((r) => r.ok).length;
  const roleLabel =
    role === 'hotshot' ? 'Hotshot Personnel' : role === 'dispatcher' ? 'Dispatcher' : 'Delivery Driver';

  const copyOnboardingText = () => {
    const text = `You've been added to ${companyName || 'our company'} Delivery & Dispatch on My GeoCenter (${roleLabel})! Just sign in at ${window.location.origin} on your phone — your Delivery Map & Pickup Alerts are already active with no personal activation needed.`;
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedMsg(true);
      setTimeout(() => setCopiedMsg(false), 3000);
    }).catch(() => {});
  };

  return (
    <div className="fixed inset-0 z-[1800] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
      <div className="w-full max-w-xl rounded-3xl bg-white border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Wizard Header */}
        <div className="bg-gradient-to-r from-slate-900 via-[#0a2f4d] to-sky-900 text-white px-5 py-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-sky-300 flex items-center gap-1.5">
              <UserPlus className="w-3.5 h-3.5" />
              Delivery Team Onboarding Wizard
            </div>
            <h2 className="text-base sm:text-lg font-black tracking-tight truncate">
              Add Team Members — {companyName || 'Company Dispatch'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white shrink-0"
            title="Close wizard"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 4-Step Progress Bar */}
        <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2 text-[11px] font-bold">
          {[
            { n: 1, label: '1. Choose Role' },
            { n: 2, label: '2. Select Users' },
            { n: 3, label: '3. Confirm' },
            { n: 4, label: '4. Ready' },
          ].map((s) => (
            <div
              key={s.n}
              className={`flex items-center gap-1.5 ${
                step === s.n
                  ? 'text-sky-700 font-extrabold'
                  : step > s.n
                    ? 'text-emerald-700'
                    : 'text-slate-400'
              }`}
            >
              <span
                className={`w-5 h-5 rounded-full text-[10px] font-black flex items-center justify-center ${
                  step === s.n
                    ? 'bg-sky-600 text-white'
                    : step > s.n
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-200 text-slate-500'
                }`}
              >
                {step > s.n ? '✓' : s.n}
              </span>
              <span className="hidden sm:inline">{s.label.slice(3)}</span>
            </div>
          ))}
        </div>

        {/* Scrollable Step Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {/* STEP 1: Choose Role */}
          {step === 1 && (
            <div className="space-y-3">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">
                  What role will these team members have?
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Team members access the Delivery Dashboard &amp; Mobile PWA automatically — no personal activation required.
                </p>
              </div>

              <div className="space-y-2.5">
                {ROLE_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const active = role === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setRole(opt.id)}
                      className={`w-full text-left rounded-2xl border-2 p-4 transition ${
                        active
                          ? opt.accent
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3">
                          <div
                            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                              active ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            <Icon className="w-4 h-4" />
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-extrabold text-slate-900">{opt.title}</span>
                              <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-white border border-slate-200 text-slate-600">
                                {opt.badge}
                              </span>
                            </div>
                            <p className="text-xs text-slate-600 mt-1">{opt.desc}</p>
                            <div className="flex flex-wrap gap-1.5 mt-2">
                              {opt.perks.map((p) => (
                                <span
                                  key={p}
                                  className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-white/80 border border-slate-200/80 text-slate-700"
                                >
                                  ✓ {p}
                                </span>
                              ))}
                            </div>
                          </div>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {role !== 'dispatcher' && (
                <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3.5">
                  <label className="block text-xs font-extrabold text-slate-800 mb-1.5 flex items-center gap-1.5">
                    <Truck className="w-3.5 h-3.5 text-sky-600" />
                    Primary Vehicle Type
                  </label>
                  <select
                    value={vehicleType}
                    onChange={(e) => setVehicleType(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900"
                  >
                    <option value="">Select vehicle type (optional)...</option>
                    {DELIVERY_VEHICLE_TYPES.map((vt) => (
                      <option key={vt} value={vt}>
                        {vt}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          {/* STEP 2: Pick Connected Users or Enter Emails / UUIDs */}
          {step === 2 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">
                    Select or enter {roleLabel} accounts
                  </h3>
                  <p className="text-xs text-slate-500">
                    Pick from your connected accounts or paste one or more My GeoCenter emails / Account UUIDs.
                  </p>
                </div>
                <span className="text-[11px] font-mono font-bold px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 shrink-0">
                  {existingMembers.length} / {seatLimit} seats
                </span>
              </div>

              {/* Quick-pick from Account Connect */}
              <div className="space-y-2">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-sky-600" />
                  Quick-Pick from Connected Accounts
                </div>
                {loadingConnected ? (
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-400">
                    Loading connected accounts...
                  </div>
                ) : connectedAccounts.length === 0 ? (
                  <div className="p-3 rounded-xl bg-slate-50 border border-dashed border-slate-200 text-xs text-slate-500">
                    No connected accounts yet — enter their email or Account UUID below.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-40 overflow-y-auto">
                    {connectedAccounts.map((acc) => {
                      const alreadyIn = existingEmailSet.has(acc.email.toLowerCase());
                      const selected = selectedConnectedEmails.includes(acc.email);
                      return (
                        <button
                          key={acc.id}
                          type="button"
                          onClick={() => toggleConnectedEmail(acc.email)}
                          className={`text-left p-2.5 rounded-xl border text-xs transition flex items-center justify-between gap-2 ${
                            selected
                              ? 'border-sky-500 bg-sky-50 ring-1 ring-sky-300'
                              : 'border-slate-200 bg-white hover:border-slate-300'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 truncate">{acc.displayName}</div>
                            <div className="text-[10px] text-slate-500 truncate">{acc.email}</div>
                          </div>
                          {selected ? (
                            <CheckCircle2 className="w-4 h-4 text-sky-600 shrink-0" />
                          ) : alreadyIn ? (
                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 shrink-0">
                              Update Role
                            </span>
                          ) : (
                            <span className="text-[10px] font-bold text-sky-600 shrink-0">+ Pick</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Manual Email / UUID Entry (supports single or bulk) */}
              <div className="space-y-1.5">
                <label className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                  Or Enter Email(s) / Account UUID(s)
                </label>
                <textarea
                  rows={3}
                  value={manualInput}
                  onChange={(e) => setManualInput(e.target.value)}
                  placeholder="driver1@company.com&#10;hotshot2@company.com (or paste Account UUIDs separated by commas or new lines)"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 focus:bg-white px-3.5 py-2.5 text-xs font-mono focus:outline-none focus:border-sky-500"
                />
                <div className="text-[11px] text-slate-500">
                  {combinedIdentifiers.length > 0 ? (
                    <span className="font-bold text-sky-700">
                      {combinedIdentifiers.length} {combinedIdentifiers.length === 1 ? 'person' : 'people'} ready to add as {roleLabel}
                    </span>
                  ) : (
                    'Tip: You can add multiple drivers at once by putting one email per line.'
                  )}
                </div>
              </div>
            </div>
          )}

          {/* STEP 3: Review & Confirm */}
          {step === 3 && (
            <div className="space-y-4">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">
                  Review &amp; Confirm Team Access
                </h3>
                <p className="text-xs text-slate-500">
                  These users will immediately unlock the Delivery Dashboard &amp; Mobile PWA Delivery App under <strong>{companyName}</strong>.
                </p>
              </div>

              <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-3">
                <div className="flex items-center justify-between text-xs border-b border-slate-200 pb-2">
                  <span className="text-slate-500 font-bold">Assigned Role</span>
                  <span className="px-2.5 py-0.5 rounded-full bg-sky-100 text-sky-800 font-extrabold uppercase text-[10px]">
                    {roleLabel}
                  </span>
                </div>
                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold text-slate-500">
                    Users to Add ({combinedIdentifiers.length}):
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {combinedIdentifiers.map((id) => (
                      <span
                        key={id}
                        className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-xs font-mono font-bold text-slate-800"
                      >
                        {id}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-3.5 flex items-start gap-2.5 text-xs text-emerald-900">
                <Smartphone className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  <strong>Zero setup for your crew:</strong> As soon as they sign in on their phone or computer, they get the Delivery Map, instant Pickup Assignment popups, Placards &amp; SDS sheets — without activating a personal plan.
                </div>
              </div>
            </div>
          )}

          {/* STEP 4: Completion & Share Onboarding Message */}
          {step === 4 && (
            <div className="space-y-4">
              <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 flex items-start gap-3">
                <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  <h3 className="text-sm font-extrabold text-emerald-950">
                    {successCount > 0
                      ? `Added ${successCount} team ${successCount === 1 ? 'member' : 'members'} to ${companyName}!`
                      : 'Review Results'}
                  </h3>
                  <p className="text-xs text-emerald-800 mt-0.5">
                    {successCount > 0
                      ? 'They can now open the Delivery Dashboard & receive live phone pickup alerts immediately.'
                      : 'None of the entered emails/UUIDs matched an existing My GeoCenter account.'}
                  </p>
                </div>
              </div>

              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {results.map((r) => (
                  <div
                    key={r.identifier}
                    className={`p-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                      r.ok
                        ? 'bg-white border-emerald-200 text-slate-800'
                        : 'bg-rose-50 border-rose-200 text-rose-800'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-bold truncate">{r.displayName || r.identifier}</div>
                      {!r.ok && <div className="text-[11px] text-rose-600">{r.error}</div>}
                    </div>
                    {r.ok ? (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-extrabold uppercase shrink-0">
                        ✓ Added ({r.role})
                      </span>
                    ) : (
                      <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
                    )}
                  </div>
                ))}
              </div>

              {successCount > 0 && (
                <button
                  type="button"
                  onClick={copyOnboardingText}
                  className="w-full py-2.5 px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-extrabold flex items-center justify-center gap-2 transition"
                >
                  {copiedMsg ? (
                    <>
                      <Check className="w-4 h-4 text-emerald-600" />
                      Copied Quick-Start Message to Clipboard!
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4 text-sky-600" />
                      Copy Quick-Start Text Message for Your Team
                    </>
                  )}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Wizard Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
          {step === 1 && (
            <>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => setStep(2)}
                className="px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-extrabold flex items-center gap-1.5"
              >
                Next: Select Users
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          {step === 2 && (
            <>
              <button
                type="button"
                onClick={() => setStep(1)}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold flex items-center gap-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </button>
              <button
                type="button"
                disabled={combinedIdentifiers.length === 0}
                onClick={() => setStep(3)}
                className="px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-40 text-white text-xs font-extrabold flex items-center gap-1.5"
              >
                Review ({combinedIdentifiers.length})
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          {step === 3 && (
            <>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setStep(2)}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold flex items-center gap-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleConfirmAdd}
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-sm"
              >
                <UserPlus className="w-3.5 h-3.5" />
                {submitting ? 'Adding Team...' : `Add ${combinedIdentifiers.length} to Delivery Team`}
              </button>
            </>
          )}

          {step === 4 && (
            <>
              <button
                type="button"
                onClick={() => {
                  setStep(1);
                  setManualInput('');
                  setSelectedConnectedEmails([]);
                  setResults([]);
                }}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold"
              >
                + Add More
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold"
              >
                Done
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
