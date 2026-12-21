import { useEffect, useRef, useState } from 'react';
import {
  Truck,
  MapPin,
  Navigation,
  Phone,
  CheckCircle2,
  X,
  ShieldAlert,
  FileText,
  ExternalLink,
  Bell,
  Route,
  Clock,
} from 'lucide-react';
import { openSdsSheet, type SdsSheetItem } from './HazmatSdsSection.tsx';
import type { GeoCenterUser } from './AuthModal.tsx';

export interface AssignedPickupAlert {
  id: number;
  companyName: string;
  invoiceNumber: string;
  createdByName: string;
  customerName: string;
  customerContact: string;
  pickupAddress: string;
  pickupLsd: string;
  pickupLat: number | null;
  pickupLng: number | null;
  dropoffAddress: string;
  dropoffLsd: string;
  dropoffLat: number | null;
  dropoffLng: number | null;
  itemDescription: string;
  notes: string;
  poNumber: string;
  priority: string;
  placardsRequired: boolean;
  placardClasses: string;
  sdsSheets: SdsSheetItem[];
  status: string;
  trackedKm: number;
  trackedHours: number;
  driverCommission?: number;
  requiredBy?: string | null;
  createdAt: string;
}

interface PickupAssignmentPopupProps {
  user: GeoCenterUser | null;
  onAcceptPickup: (job: AssignedPickupAlert) => void;
}

function playDispatchChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = [880, 1174.66]; // A5 -> D6 crisp alert
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.14);
      gain.gain.setValueAtTime(0.001, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.18, now + idx * 0.14 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.26);
    });
  } catch {
    // ignore autoplay restriction
  }
}

function triggerDeviceAlert(job: AssignedPickupAlert) {
  // Phone vibration pattern
  if ('vibrate' in navigator) {
    try {
      navigator.vibrate([250, 100, 250, 100, 350]);
    } catch {
      // ignore
    }
  }
  playDispatchChime();

  // Native OS / PWA Notification if granted
  if ('Notification' in window && Notification.permission === 'granted') {
    const title = `${job.placardsRequired ? '⚠️ PLACARDS REQ · ' : ''}New Pickup Assigned (${job.invoiceNumber})`;
    const body = `${job.customerName} — Pickup: ${job.pickupAddress || job.pickupLsd || 'See details'}${
      job.dropoffAddress || job.dropoffLsd ? ` → ${job.dropoffAddress || job.dropoffLsd}` : ''
    }`;
    try {
      if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
        navigator.serviceWorker.ready.then((reg) => {
          reg.showNotification(title, {
            body,
            icon: '/icon-192.png',
            tag: `pickup-${job.id}`,
          });
        }).catch(() => {});
      } else {
        new Notification(title, { body, tag: `pickup-${job.id}` });
      }
    } catch {
      // ignore
    }
  }
}

export function PickupAssignmentPopup({ user, onAcceptPickup }: PickupAssignmentPopupProps) {
  const [queue, setQueue] = useState<AssignedPickupAlert[]>([]);
  const [busyId, setBusyId] = useState<number | null>(null);
  const alertedIdsRef = useRef<Set<number>>(new Set());
  const [notifPerm, setNotifPerm] = useState<NotificationPermission>(
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'denied'
  );

  useEffect(() => {
    if (!user) {
      setQueue([]);
      alertedIdsRef.current.clear();
      return;
    }

    let cancelled = false;
    const poll = async () => {
      if (!navigator.onLine) return;
      try {
        const r = await fetch('/api/v1/modules/delivery/my-assignments');
        if (!r.ok || cancelled) return;
        const data = await r.json();
        const list: AssignedPickupAlert[] = Array.isArray(data.assignments) ? data.assignments : [];
        if (cancelled) return;
        setQueue(list);

        // Alert once per newly assigned job ID
        for (const item of list) {
          if (!alertedIdsRef.current.has(item.id)) {
            alertedIdsRef.current.add(item.id);
            triggerDeviceAlert(item);
          }
        }
      } catch {
        // ignore transient network errors
      }
    };

    poll();
    const interval = setInterval(poll, 8000);
    const onVis = () => {
      if (document.visibilityState === 'visible') poll();
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', poll);

    return () => {
      cancelled = true;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('focus', poll);
    };
  }, [user?.id]);

  const activeJob = queue[0] || null;
  if (!activeJob) return null;

  const handleAck = async (startEnRoute: boolean) => {
    setBusyId(activeJob.id);
    try {
      await fetch(`/api/v1/modules/delivery/jobs/${activeJob.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          acknowledge: true,
          ...(startEnRoute ? { status: 'en_route' } : {}),
        }),
      });
      setQueue((prev) => prev.filter((j) => j.id !== activeJob.id));
      if (startEnRoute) {
        onAcceptPickup(activeJob);
      }
    } finally {
      setBusyId(null);
    }
  };

  const openPickupNavigation = () => {
    const dest =
      activeJob.pickupLat !== null && activeJob.pickupLng !== null
        ? `${activeJob.pickupLat},${activeJob.pickupLng}`
        : encodeURIComponent(activeJob.pickupAddress || activeJob.pickupLsd || '');
    if (!dest) return;
    window.open(`https://www.google.com/maps/dir/?api=1&destination=${dest}`, '_blank', 'noopener,noreferrer');
  };

  const requestNotifPermission = async () => {
    if (!('Notification' in window)) return;
    try {
      const res = await Notification.requestPermission();
      setNotifPerm(res);
    } catch {
      // ignore
    }
  };

  return (
    <div className="fixed inset-0 z-[2000] bg-slate-900/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-2 sm:p-4 animate-in fade-in duration-150">
      <div className="w-full max-w-lg rounded-3xl bg-white shadow-2xl border border-slate-200 overflow-hidden max-h-[92vh] flex flex-col">
        {/* Top Ocean-Blue Dispatch Header */}
        <div className="bg-gradient-to-r from-sky-600 to-sky-700 text-white px-5 py-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/20 text-[10px] font-extrabold uppercase tracking-wider">
                <Truck className="w-3 h-3" />
                New Pickup Assigned
              </span>
              {activeJob.priority === 'rush' && (
                <span className="px-2 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-extrabold uppercase">
                  RUSH / HOTSHOT
                </span>
              )}
              {queue.length > 1 && (
                <span className="px-2 py-0.5 rounded-full bg-slate-900/35 text-[10px] font-bold">
                  1 of {queue.length}
                </span>
              )}
            </div>
            <h2 className="text-lg font-black tracking-tight mt-1 truncate">
              {activeJob.customerName}
            </h2>
            <div className="text-xs text-sky-100 font-mono">
              {activeJob.invoiceNumber} • Dispatched by {activeJob.createdByName}
            </div>
          </div>
          <button
            type="button"
            onClick={() => handleAck(false)}
            disabled={busyId === activeJob.id}
            className="p-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white shrink-0"
            title="Dismiss alert"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Details Body */}
        <div className="p-4 sm:p-5 space-y-3.5 overflow-y-auto">
          {/* Uber / Instacart Style Driver Commission Payout Strip */}
          {typeof activeJob.driverCommission === 'number' && activeJob.driverCommission > 0 && (
            <div className="rounded-2xl bg-emerald-50 border border-emerald-200 px-4 py-3 flex items-center justify-between gap-3">
              <div>
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-700">
                  Your Estimated Commission
                </div>
                <div className="text-xs text-emerald-800">
                  Added to your daily earnings total on completion
                </div>
              </div>
              <div className="text-2xl font-black font-mono text-emerald-700 shrink-0">
                ${activeJob.driverCommission.toFixed(2)}
              </div>
            </div>
          )}

          {/* PLACARDS REQUIRED SAFETY BANNER */}
          {activeJob.placardsRequired && (
            <div className="rounded-2xl bg-amber-50 border-2 border-amber-400 p-3.5 flex items-start gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-black uppercase tracking-wider text-amber-900">
                  TDG / Hazmat Placards Required
                </div>
                <div className="text-xs font-bold text-amber-800 mt-0.5">
                  {activeJob.placardClasses || 'Verify required placards & TDG documentation before departing.'}
                </div>
              </div>
            </div>
          )}

          {/* Pickup & Dropoff Locations */}
          <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3.5 space-y-3">
            <div className="flex items-start gap-2.5">
              <div className="w-6 h-6 rounded-full bg-sky-600 text-white text-[11px] font-black flex items-center justify-center shrink-0 mt-0.5">
                P
              </div>
              <div className="min-w-0">
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-sky-700">
                  Pickup Location
                </div>
                <div className="text-sm font-bold text-slate-900 break-words">
                  {activeJob.pickupAddress || activeJob.pickupLsd || 'See dispatch notes'}
                </div>
                {activeJob.pickupLsd && activeJob.pickupAddress && (
                  <div className="text-xs font-mono font-bold text-sky-700 mt-0.5">
                    LSD: {activeJob.pickupLsd}
                  </div>
                )}
              </div>
            </div>

            <div className="border-t border-slate-200 pt-2.5 flex items-start gap-2.5">
              <div className="w-6 h-6 rounded-full bg-emerald-600 text-white text-[11px] font-black flex items-center justify-center shrink-0 mt-0.5">
                D
              </div>
              <div className="min-w-0">
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-700">
                  Dropoff Location
                </div>
                <div className="text-sm font-bold text-slate-900 break-words">
                  {activeJob.dropoffAddress || activeJob.dropoffLsd || 'TBD'}
                </div>
                {activeJob.dropoffLsd && activeJob.dropoffAddress && (
                  <div className="text-xs font-mono font-bold text-emerald-700 mt-0.5">
                    LSD: {activeJob.dropoffLsd}
                  </div>
                )}
              </div>
            </div>

            {(activeJob.trackedKm > 0 || activeJob.trackedHours > 0 || activeJob.requiredBy) && (
              <div className="border-t border-slate-200 pt-2 flex flex-wrap items-center gap-3 text-xs font-mono text-slate-600">
                {activeJob.requiredBy && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-extrabold">
                    <Clock className="w-3.5 h-3.5" />
                    Required By: {new Date(activeJob.requiredBy).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                  </span>
                )}
                {activeJob.trackedKm > 0 && (
                  <span className="inline-flex items-center gap-1 font-bold">
                    <Route className="w-3.5 h-3.5 text-sky-600" />
                    {activeJob.trackedKm.toFixed(1)} km
                  </span>
                )}
                {activeJob.trackedHours > 0 && (
                  <span className="inline-flex items-center gap-1 font-bold">
                    <Clock className="w-3.5 h-3.5 text-sky-600" />
                    ~{activeJob.trackedHours.toFixed(2)} hrs
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Load, Contact & Notes */}
          {(activeJob.itemDescription || activeJob.customerContact || activeJob.notes) && (
            <div className="rounded-2xl bg-white border border-slate-200 p-3.5 space-y-2 text-xs">
              {activeJob.itemDescription && (
                <div>
                  <span className="font-extrabold text-slate-500 uppercase text-[10px] block">Load / Freight</span>
                  <span className="font-semibold text-slate-900">{activeJob.itemDescription}</span>
                </div>
              )}
              {activeJob.notes && (
                <div>
                  <span className="font-extrabold text-slate-500 uppercase text-[10px] block">Instructions / Gate Notes</span>
                  <span className="text-slate-700">{activeJob.notes}</span>
                </div>
              )}
              {activeJob.customerContact && (
                <a
                  href={`tel:${activeJob.customerContact.replace(/[^\d+]/g, '')}`}
                  className="inline-flex items-center gap-1.5 text-sky-700 font-extrabold hover:underline pt-1"
                >
                  <Phone className="w-3.5 h-3.5" />
                  Call Site Contact: {activeJob.customerContact}
                </a>
              )}
            </div>
          )}

          {/* Attached SDS Sheets */}
          {activeJob.sdsSheets.length > 0 && (
            <div className="rounded-2xl bg-sky-50 border border-sky-200 p-3.5 space-y-2">
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-sky-900 flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-sky-600" />
                Attached SDS Sheets ({activeJob.sdsSheets.length})
              </div>
              <div className="space-y-1.5">
                {activeJob.sdsSheets.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => openSdsSheet(s)}
                    className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white hover:bg-sky-100 border border-sky-200 text-sky-800 text-xs font-extrabold transition"
                  >
                    <span className="truncate flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 shrink-0" />
                      {s.name}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] shrink-0">
                      Open SDS <ExternalLink className="w-3 h-3" />
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Enable Phone Push/OS Notifications prompt if not yet granted */}
          {notifPerm === 'default' && (
            <button
              type="button"
              onClick={requestNotifPermission}
              className="w-full py-2 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold flex items-center justify-center gap-1.5 transition"
            >
              <Bell className="w-3.5 h-3.5 text-sky-600" />
              Enable Phone Notification Alerts for Future Pickups
            </button>
          )}
        </div>

        {/* Footer Action Buttons */}
        <div className="p-4 bg-slate-50 border-t border-slate-200 space-y-2">
          <button
            type="button"
            disabled={busyId === activeJob.id}
            onClick={() => handleAck(true)}
            className="w-full py-3 rounded-2xl bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-sm font-extrabold shadow-sm flex items-center justify-center gap-2 transition"
          >
            <CheckCircle2 className="w-4 h-4" />
            Accept &amp; Start Pickup
          </button>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={openPickupNavigation}
              disabled={!activeJob.pickupAddress && !activeJob.pickupLsd && activeJob.pickupLat === null}
              className="py-2.5 rounded-xl bg-white hover:bg-sky-50 border border-slate-300 text-slate-800 text-xs font-extrabold flex items-center justify-center gap-1.5 disabled:opacity-40 transition"
            >
              <Navigation className="w-3.5 h-3.5 text-sky-600" />
              Navigate to Pickup
            </button>
            <button
              type="button"
              disabled={busyId === activeJob.id}
              onClick={() => handleAck(false)}
              className="py-2.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-600 text-xs font-bold flex items-center justify-center gap-1.5 transition"
            >
              <MapPin className="w-3.5 h-3.5" />
              Acknowledge
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
