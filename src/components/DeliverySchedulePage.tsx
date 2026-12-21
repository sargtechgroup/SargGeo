import { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  GripVertical,
  MapPin,
  RefreshCw,
  ShieldAlert,
  Truck,
  Users,
  CheckCircle2,
  SlidersHorizontal,
  LayoutGrid,
  Columns,
  X,
} from 'lucide-react';
import type { GeoCenterUser } from './AuthModal.tsx';

interface ScheduleMember {
  userId: number;
  displayName: string;
  email: string;
  role: string;
  isOnline: boolean;
  speedKmh: number;
  lsd: string;
}

interface ScheduleJob {
  id: number;
  invoiceNumber: string;
  customerName: string;
  customerContact: string;
  assignedUserId: number | null;
  assignedName: string;
  pickupAddress: string;
  pickupLsd: string;
  pickupLat: number | null;
  pickupLng: number | null;
  dropoffAddress: string;
  dropoffLsd: string;
  dropoffLat: number | null;
  dropoffLng: number | null;
  itemDescription: string;
  priority?: string;
  placardsRequired?: boolean;
  placardClasses?: string;
  status: string;
  trackedKm: number;
  trackedHours: number;
  driverCommission?: number;
  invoiceTotal: number;
  requiredBy?: string | null;
  scheduledPickupAt?: string | null;
  scheduledDropoffAt?: string | null;
  driverAckAt?: string | null;
  archived?: boolean;
  createdAt: string;
}

interface DeliverySchedulePageProps {
  user: GeoCenterUser | null;
  onOpenAuth: () => void;
  onLocatePointOnMap: (lat: number, lng: number, label: string, lsd?: string) => void;
}

const TIME_SLOTS = [
  { id: 'morning', label: 'Morning', range: '6:00 AM – 10:00 AM', startHour: 8 },
  { id: 'midday', label: 'Midday', range: '10:00 AM – 2:00 PM', startHour: 11 },
  { id: 'afternoon', label: 'Afternoon', range: '2:00 PM – 6:00 PM', startHour: 14 },
  { id: 'evening', label: 'Evening', range: '6:00 PM – 10:00 PM', startHour: 18 },
] as const;

function toLocalDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function toDatetimeLocalValue(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day}T${hh}:${mm}`;
}

function getEstimatedTimes(job: ScheduleJob) {
  const durHrs = Math.max(0.5, job.trackedHours || (job.trackedKm > 0 ? job.trackedKm / 80 : 1));
  let pickup: Date;
  let dropoff: Date;

  if (job.scheduledPickupAt) {
    pickup = new Date(job.scheduledPickupAt);
    dropoff = job.scheduledDropoffAt
      ? new Date(job.scheduledDropoffAt)
      : new Date(pickup.getTime() + durHrs * 3600_000);
  } else if (job.requiredBy) {
    dropoff = new Date(job.requiredBy);
    pickup = new Date(dropoff.getTime() - durHrs * 3600_000);
  } else {
    pickup = new Date(job.createdAt);
    dropoff = new Date(pickup.getTime() + durHrs * 3600_000);
  }

  return { pickup, dropoff, durHrs };
}

function getSlotIdForHour(h: number): (typeof TIME_SLOTS)[number]['id'] {
  if (h < 10) return 'morning';
  if (h < 14) return 'midday';
  if (h < 18) return 'afternoon';
  return 'evening';
}

export function DeliverySchedulePage({
  user,
  onOpenAuth,
  onLocatePointOnMap,
}: DeliverySchedulePageProps) {
  const [loading, setLoading] = useState(true);
  const [isDispatcher, setIsDispatcher] = useState(true);
  const [teamMembers, setTeamMembers] = useState<ScheduleMember[]>([]);
  const [deliveries, setDeliveries] = useState<ScheduleJob[]>([]);
  const [selectedDate, setSelectedDate] = useState<string>(() => toLocalDateStr(new Date()));
  const [showAllDays, setShowAllDays] = useState(true);
  const [viewMode, setViewMode] = useState<'lanes' | 'timeline'>('lanes');
  const [toast, setToast] = useState<string | null>(null);

  // Drag-and-drop state
  const [dragJobId, setDragJobId] = useState<number | null>(null);
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null);

  // Quick Reschedule / Assign Modal (great for touch / fine time tuning!)
  const [editingJob, setEditingJob] = useState<ScheduleJob | null>(null);
  const [editDriverId, setEditDriverId] = useState<string>('');
  const [editPickupLocal, setEditPickupLocal] = useState<string>('');
  const [editDropoffLocal, setEditDropoffLocal] = useState<string>('');
  const [savingEdit, setSavingEdit] = useState(false);

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  const fetchSchedule = async (silent = false) => {
    if (!user) {
      setLoading(false);
      return;
    }
    if (!silent) setLoading(true);
    try {
      const r = await fetch('/api/v1/modules/delivery/overview');
      if (r.ok) {
        const data = await r.json();
        setIsDispatcher(Boolean(data.isDispatcher));
        setTeamMembers(Array.isArray(data.teamMembers) ? data.teamMembers : []);
        setDeliveries(Array.isArray(data.deliveries) ? data.deliveries : []);
      }
    } catch {
      // ignore offline
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    fetchSchedule(false);
    if (!user) return;
    const id = setInterval(() => fetchSchedule(true), 8000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const activeScheduleJobs = useMemo(() => {
    return deliveries.filter((d) => {
      if (d.archived || d.status === 'canceled') return false;
      if (showAllDays) return true;
      const { pickup } = getEstimatedTimes(d);
      return toLocalDateStr(pickup) === selectedDate;
    });
  }, [deliveries, selectedDate, showAllDays]);

  const shiftDate = (deltaDays: number) => {
    const [y, m, day] = selectedDate.split('-').map(Number);
    const d = new Date(y, (m || 1) - 1, (day || 1) + deltaDays);
    setSelectedDate(toLocalDateStr(d));
    setShowAllDays(false);
  };

  const applyScheduleMove = async (
    jobId: number,
    targetDriverId: number | null,
    slotStartHour?: number
  ) => {
    if (!isDispatcher) return;
    const job = deliveries.find((d) => d.id === jobId);
    if (!job) return;

    const patch: Record<string, unknown> = {
      assignedUserId: targetDriverId,
      status: targetDriverId ? (job.status === 'pending' ? 'dispatched' : job.status) : 'pending',
    };

    if (slotStartHour !== undefined) {
      const [y, m, day] = selectedDate.split('-').map(Number);
      const pickDate = new Date(y, (m || 1) - 1, day || 1, slotStartHour, 0, 0);
      const durHrs = Math.max(0.5, job.trackedHours || (job.trackedKm > 0 ? job.trackedKm / 80 : 1));
      const dropDate = new Date(pickDate.getTime() + durHrs * 3600_000);
      patch.scheduledPickupAt = pickDate.toISOString();
      patch.scheduledDropoffAt = dropDate.toISOString();
    }

    // Optimistic UI update so drag-and-drop feels instantaneous
    const driverObj = teamMembers.find((tm) => tm.userId === targetDriverId);
    setDeliveries((prev) =>
      prev.map((d) =>
        d.id === jobId
          ? {
              ...d,
              assignedUserId: targetDriverId,
              assignedName: driverObj?.displayName || '',
              status: String(patch.status),
              ...(patch.scheduledPickupAt ? { scheduledPickupAt: String(patch.scheduledPickupAt) } : {}),
              ...(patch.scheduledDropoffAt ? { scheduledDropoffAt: String(patch.scheduledDropoffAt) } : {}),
            }
          : d
      )
    );

    const resp = await fetch(`/api/v1/modules/delivery/jobs/${jobId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });

    if (resp.ok) {
      const who = driverObj ? driverObj.displayName : 'Unassigned Queue';
      const timeTxt =
        slotStartHour !== undefined
          ? ` at ${slotStartHour > 12 ? `${slotStartHour - 12}:00 PM` : `${slotStartHour}:00 AM`}`
          : '';
      flash(`Scheduled ${job.invoiceNumber} → ${who}${timeTxt}!`);
      fetchSchedule(true);
    } else {
      flash('Could not update schedule.');
      fetchSchedule(true);
    }
  };

  const openQuickEdit = (job: ScheduleJob) => {
    const { pickup, dropoff } = getEstimatedTimes(job);
    setEditingJob(job);
    setEditDriverId(job.assignedUserId ? String(job.assignedUserId) : '');
    setEditPickupLocal(toDatetimeLocalValue(job.scheduledPickupAt || pickup.toISOString()));
    setEditDropoffLocal(toDatetimeLocalValue(job.scheduledDropoffAt || dropoff.toISOString()));
  };

  const handleSaveQuickEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingJob) return;
    setSavingEdit(true);
    try {
      const targetDriverId = editDriverId ? Number(editDriverId) : null;
      const resp = await fetch(`/api/v1/modules/delivery/jobs/${editingJob.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assignedUserId: targetDriverId,
          status: targetDriverId
            ? editingJob.status === 'pending'
              ? 'dispatched'
              : editingJob.status
            : 'pending',
          scheduledPickupAt: editPickupLocal ? new Date(editPickupLocal).toISOString() : null,
          scheduledDropoffAt: editDropoffLocal ? new Date(editDropoffLocal).toISOString() : null,
        }),
      });
      if (resp.ok) {
        flash(`Updated schedule for ${editingJob.invoiceNumber}!`);
        setEditingJob(null);
        fetchSchedule(true);
      }
    } finally {
      setSavingEdit(false);
    }
  };

  const renderJobCard = (job: ScheduleJob, compact = false) => {
    const { pickup, dropoff, durHrs } = getEstimatedTimes(job);
    const lateEta =
      job.requiredBy &&
      !['delivered', 'invoiced'].includes(job.status) &&
      dropoff.getTime() > new Date(job.requiredBy).getTime();

    return (
      <div
        key={job.id}
        draggable={isDispatcher}
        onDragStart={(e) => {
          if (!isDispatcher) return;
          setDragJobId(job.id);
          e.dataTransfer.setData('text/plain', String(job.id));
          e.dataTransfer.effectAllowed = 'move';
        }}
        onDragEnd={() => {
          setDragJobId(null);
          setDropTargetKey(null);
        }}
        className={`rounded-xl bg-white border p-3 shadow-2xs space-y-2 text-xs transition ${
          isDispatcher ? 'cursor-grab active:cursor-grabbing hover:border-sky-400 hover:shadow-sm' : ''
        } ${dragJobId === job.id ? 'opacity-45 ring-2 ring-sky-400' : 'border-slate-200'}`}
      >
        <div className="flex items-start justify-between gap-1.5">
          <div className="flex items-center gap-1.5 min-w-0">
            {isDispatcher && <GripVertical className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
            <span className="font-mono text-[11px] font-extrabold text-sky-700 truncate">
              {job.invoiceNumber}
            </span>
            {job.priority === 'rush' && (
              <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 text-[9px] font-extrabold uppercase shrink-0">
                RUSH
              </span>
            )}
          </div>
          <span
            className={`px-1.5 py-0.5 rounded-full text-[9px] font-extrabold uppercase shrink-0 ${
              job.status === 'delivered' || job.status === 'invoiced'
                ? 'bg-emerald-100 text-emerald-800'
                : job.status === 'picked_up'
                  ? 'bg-sky-100 text-sky-800'
                  : job.status === 'en_route'
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-slate-100 text-slate-700'
            }`}
          >
            {job.status.replace('_', ' ')}
          </span>
        </div>

        <div className="font-extrabold text-slate-900 truncate">{job.customerName}</div>

        {/* Estimated Pickup & Delivery Time Box */}
        <div className="rounded-lg bg-sky-50/70 border border-sky-100 px-2.5 py-1.5 space-y-0.5 font-mono text-[10px]">
          <div className="flex items-center justify-between gap-2 text-sky-900">
            <span className="font-bold">Est. Pickup:</span>
            <span className="font-extrabold">
              {pickup.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 text-emerald-800">
            <span className="font-bold">Est. Delivery:</span>
            <span className="font-extrabold">
              {dropoff.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} ({durHrs.toFixed(1)}h)
            </span>
          </div>
          {job.requiredBy && (
            <div
              className={`flex items-center justify-between gap-2 pt-0.5 border-t border-sky-200/60 ${
                lateEta ? 'text-rose-700 font-black' : 'text-indigo-700 font-bold'
              }`}
            >
              <span>{lateEta ? '⚠ LATE vs Req By:' : 'Required By:'}</span>
              <span>
                {new Date(job.requiredBy).toLocaleString([], {
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            </div>
          )}
        </div>

        {!compact && (
          <div className="text-[11px] text-slate-600 space-y-0.5">
            <div className="truncate">
              <strong className="text-sky-700">P:</strong> {job.pickupAddress || job.pickupLsd || '—'}
            </div>
            <div className="truncate">
              <strong className="text-emerald-700">D:</strong> {job.dropoffAddress || job.dropoffLsd || '—'}
            </div>
          </div>
        )}

        {job.placardsRequired && (
          <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900 text-[10px] font-extrabold">
            <ShieldAlert className="w-3 h-3" />
            PLACARDS REQ
          </div>
        )}

        <div className="flex items-center justify-between gap-1.5 pt-1 border-t border-slate-100">
          {!isDispatcher && typeof job.driverCommission === 'number' ? (
            <span className="text-[11px] font-mono font-black text-emerald-700">
              +${job.driverCommission.toFixed(2)}
            </span>
          ) : (
            <span className="text-[10px] font-mono text-slate-500">
              {job.trackedKm > 0 ? `${job.trackedKm.toFixed(1)} km` : 'Route TBD'}
            </span>
          )}
          <div className="flex items-center gap-1">
            {job.dropoffLat !== null && job.dropoffLng !== null && (
              <button
                type="button"
                onClick={() =>
                  onLocatePointOnMap(job.dropoffLat!, job.dropoffLng!, `${job.customerName} Dropoff`, job.dropoffLsd)
                }
                className="p-1 rounded-md bg-slate-100 hover:bg-sky-100 text-sky-700"
                title="Show on Delivery Map"
              >
                <MapPin className="w-3.5 h-3.5" />
              </button>
            )}
            {isDispatcher && (
              <button
                type="button"
                onClick={() => openQuickEdit(job)}
                className="px-2 py-1 rounded-md bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-800 text-[10px] font-extrabold flex items-center gap-1"
              >
                <SlidersHorizontal className="w-3 h-3" />
                Move / Time
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  if (!user) {
    return (
      <div className="rounded-2xl bg-white border border-slate-200 p-8 text-center space-y-3 shadow-sm">
        <Calendar className="w-10 h-10 text-sky-600 mx-auto" />
        <h2 className="text-lg font-extrabold text-slate-900">Sign In to View Delivery Schedule</h2>
        <button
          type="button"
          onClick={onOpenAuth}
          className="px-5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-extrabold"
        >
          Sign In
        </button>
      </div>
    );
  }

  const unassignedJobs = activeScheduleJobs.filter((j) => !j.assignedUserId);

  return (
    <div className="space-y-5">
      {toast && (
        <div className="fixed top-4 right-4 z-[900] px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-bold shadow-xl border border-sky-400/40">
          {toast}
        </div>
      )}

      {/* Header + Date & View Controls */}
      <div className="rounded-3xl bg-gradient-to-r from-slate-900 via-[#0a2f4d] to-sky-900 text-white p-5 sm:p-6 shadow-md border border-white/10">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-full bg-sky-500/20 border border-sky-400/30 text-sky-200 text-[11px] font-bold uppercase tracking-wider mb-1.5">
              <Calendar className="w-3.5 h-3.5" />
              {isDispatcher ? 'Drag & Drop Dispatch Scheduler' : 'My Delivery Schedule'}
            </div>
            <h1 className="text-2xl font-black tracking-tight">
              Delivery Schedule &amp; Estimated Pickup / Delivery Times
            </h1>
            <p className="text-xs text-slate-300 mt-1">
              {isDispatcher
                ? 'Drag and drop any delivery onto a driver lane or time block to reassign and update estimated pickup & delivery times live.'
                : 'View your scheduled deliveries with estimated pickup times, delivery ETAs, and required-by deadlines.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isDispatcher && (
              <div className="inline-flex p-1 rounded-xl bg-white/10 border border-white/15">
                <button
                  type="button"
                  onClick={() => setViewMode('lanes')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-extrabold flex items-center gap-1.5 transition ${
                    viewMode === 'lanes' ? 'bg-sky-500 text-white' : 'text-slate-200 hover:bg-white/10'
                  }`}
                >
                  <Columns className="w-3.5 h-3.5" />
                  By Person
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('timeline')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-extrabold flex items-center gap-1.5 transition ${
                    viewMode === 'timeline' ? 'bg-sky-500 text-white' : 'text-slate-200 hover:bg-white/10'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  Time Grid
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => fetchSchedule(false)}
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white"
              title="Refresh schedule"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Date Filter Bar */}
        <div className="mt-4 pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => shiftDate(-1)}
              className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white"
              title="Previous day"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => {
                setSelectedDate(e.target.value);
                setShowAllDays(false);
              }}
              className="rounded-lg bg-white text-slate-900 px-2.5 py-1.5 text-xs font-mono font-bold"
            />
            <button
              type="button"
              onClick={() => shiftDate(1)}
              className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white"
              title="Next day"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedDate(toLocalDateStr(new Date()));
                setShowAllDays(false);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                !showAllDays && selectedDate === toLocalDateStr(new Date())
                  ? 'bg-sky-500 text-white'
                  : 'bg-white/10 hover:bg-white/20 text-white'
              }`}
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => setShowAllDays(true)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                showAllDays ? 'bg-emerald-500 text-white' : 'bg-white/10 hover:bg-white/20 text-white'
              }`}
            >
              All Active ({deliveries.filter((d) => !d.archived && d.status !== 'canceled').length})
            </button>
          </div>

          {isDispatcher && (
            <div className="text-[11px] text-sky-200 font-semibold flex items-center gap-1.5">
              <GripVertical className="w-3.5 h-3.5" />
              Drag any delivery card onto a driver or time block to reschedule
            </div>
          )}
        </div>
      </div>

      {loading ? (
        <div className="p-10 rounded-2xl bg-white border border-slate-200 text-center text-xs text-slate-500">
          Loading live delivery schedule...
        </div>
      ) : viewMode === 'lanes' || !isDispatcher ? (
        /* ==================== VIEW 1: DRAG & DROP BY PERSON / DRIVER LANES ==================== */
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 items-start">
          {/* Unassigned Queue Lane (Dispatch Only) */}
          {isDispatcher && (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDropTargetKey('lane-unassigned');
              }}
              onDragLeave={() => setDropTargetKey(null)}
              onDrop={(e) => {
                e.preventDefault();
                const id = Number(e.dataTransfer.getData('text/plain') || dragJobId);
                setDropTargetKey(null);
                if (id) applyScheduleMove(id, null);
              }}
              className={`rounded-2xl border-2 p-3.5 space-y-3 min-h-[260px] transition ${
                dropTargetKey === 'lane-unassigned'
                  ? 'border-amber-500 bg-amber-50/80 ring-2 ring-amber-200'
                  : 'border-dashed border-amber-300 bg-amber-50/30'
              }`}
            >
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-amber-200/80">
                <div>
                  <div className="text-xs font-extrabold text-amber-900 flex items-center gap-1.5">
                    <Clock className="w-4 h-4 text-amber-600" />
                    Unassigned Queue
                  </div>
                  <div className="text-[10px] text-amber-700">Drag onto a driver to dispatch</div>
                </div>
                <span className="px-2 py-0.5 rounded-full bg-amber-200 text-amber-900 text-[10px] font-black">
                  {unassignedJobs.length}
                </span>
              </div>
              {unassignedJobs.length === 0 ? (
                <div className="py-10 text-center text-[11px] text-amber-700/70">
                  All deliveries assigned — drop here to unassign
                </div>
              ) : (
                <div className="space-y-2.5">{unassignedJobs.map((j) => renderJobCard(j))}</div>
              )}
            </div>
          )}

          {/* One Swimlane per Team Member / Driver */}
          {(isDispatcher
            ? teamMembers
            : teamMembers.filter((m) => m.userId === user.id || m.email === user.email)
          ).map((member) => {
            const memberJobs = activeScheduleJobs
              .filter((j) => j.assignedUserId === member.userId)
              .sort((a, b) => getEstimatedTimes(a).pickup.getTime() - getEstimatedTimes(b).pickup.getTime());
            const laneKey = `lane-${member.userId}`;
            const totalHrs = memberJobs.reduce((s, j) => s + getEstimatedTimes(j).durHrs, 0);

            return (
              <div
                key={member.userId}
                onDragOver={(e) => {
                  if (!isDispatcher) return;
                  e.preventDefault();
                  setDropTargetKey(laneKey);
                }}
                onDragLeave={() => setDropTargetKey(null)}
                onDrop={(e) => {
                  if (!isDispatcher) return;
                  e.preventDefault();
                  const id = Number(e.dataTransfer.getData('text/plain') || dragJobId);
                  setDropTargetKey(null);
                  if (id) applyScheduleMove(id, member.userId);
                }}
                className={`rounded-2xl border-2 p-3.5 space-y-3 min-h-[260px] transition ${
                  dropTargetKey === laneKey
                    ? 'border-sky-500 bg-sky-50/80 ring-2 ring-sky-200'
                    : 'border-slate-200 bg-slate-50/70'
                }`}
              >
                <div className="flex items-start justify-between gap-2 pb-2 border-b border-slate-200">
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5 truncate">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          member.isOnline ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
                        }`}
                      />
                      <span className="truncate">{member.displayName}</span>
                    </div>
                    <div className="text-[10px] text-slate-500 font-mono">
                      {member.role} • {member.isOnline ? 'ONLINE' : 'Offline'} • ~{totalHrs.toFixed(1)} hrs
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 text-[10px] font-black shrink-0">
                    {memberJobs.length}
                  </span>
                </div>

                {memberJobs.length === 0 ? (
                  <div className="py-10 text-center text-[11px] text-slate-400 border border-dashed border-slate-200 rounded-xl">
                    {isDispatcher ? `Drop a delivery here to assign to ${member.displayName}` : 'No scheduled deliveries'}
                  </div>
                ) : (
                  <div className="space-y-2.5">{memberJobs.map((j) => renderJobCard(j))}</div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        /* ==================== VIEW 2: DRAG & DROP TIME GRID (DRIVER × TIME BLOCKS) ==================== */
        <div className="rounded-2xl bg-white border border-slate-200 shadow-xs overflow-x-auto">
          <table className="w-full min-w-[820px] border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="p-3 text-left text-[11px] font-extrabold uppercase tracking-wider text-slate-600 w-48">
                  <span className="flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-sky-600" />
                    Driver / Person
                  </span>
                </th>
                {TIME_SLOTS.map((slot) => (
                  <th key={slot.id} className="p-3 text-left border-l border-slate-200">
                    <div className="text-xs font-extrabold text-slate-900">{slot.label}</div>
                    <div className="text-[10px] font-mono text-slate-500">{slot.range}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {[
                { userId: null as number | null, displayName: 'Unassigned Queue', role: 'queue', isOnline: false },
                ...teamMembers.map((m) => ({
                  userId: m.userId as number | null,
                  displayName: m.displayName,
                  role: m.role,
                  isOnline: m.isOnline,
                })),
              ].map((row) => (
                <tr key={row.userId ?? 'unassigned'} className="align-top">
                  <td className="p-3 bg-slate-50/50">
                    <div className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                      {row.userId !== null && (
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            row.isOnline ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
                          }`}
                        />
                      )}
                      {row.displayName}
                    </div>
                    <div className="text-[10px] text-slate-500 uppercase font-bold mt-0.5">{row.role}</div>
                  </td>
                  {TIME_SLOTS.map((slot) => {
                    const cellKey = `cell-${row.userId ?? 'unassigned'}-${slot.id}`;
                    const cellJobs = activeScheduleJobs.filter((j) => {
                      const matchesDriver = (j.assignedUserId ?? null) === row.userId;
                      if (!matchesDriver) return false;
                      const { pickup } = getEstimatedTimes(j);
                      return getSlotIdForHour(pickup.getHours()) === slot.id;
                    });
                    return (
                      <td
                        key={slot.id}
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDropTargetKey(cellKey);
                        }}
                        onDragLeave={() => setDropTargetKey(null)}
                        onDrop={(e) => {
                          e.preventDefault();
                          const id = Number(e.dataTransfer.getData('text/plain') || dragJobId);
                          setDropTargetKey(null);
                          if (id) applyScheduleMove(id, row.userId, slot.startHour);
                        }}
                        className={`p-2 border-l border-slate-200 min-h-[110px] transition ${
                          dropTargetKey === cellKey ? 'bg-sky-100/80 ring-2 ring-inset ring-sky-500' : 'bg-white'
                        }`}
                      >
                        <div className="space-y-2 min-h-[90px]">
                          {cellJobs.map((j) => renderJobCard(j, true))}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Quick Move / Reschedule Modal (Touch & Exact Pickup/Dropoff Time Editor) */}
      {editingJob && (
        <div className="fixed inset-0 z-[1900] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveQuickEdit}
            className="w-full max-w-md rounded-3xl bg-white border border-slate-200 shadow-2xl overflow-hidden"
          >
            <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between gap-2">
              <div>
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-sky-300 flex items-center gap-1.5">
                  <Truck className="w-3.5 h-3.5" />
                  Schedule &amp; Assign Delivery
                </div>
                <div className="text-sm font-black">
                  {editingJob.invoiceNumber} — {editingJob.customerName}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingJob(null)}
                className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Assign to Person / Driver</label>
                <select
                  value={editDriverId}
                  onChange={(e) => setEditDriverId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold"
                >
                  <option value="">Unassigned Queue</option>
                  {teamMembers.map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.isOnline ? '● ONLINE — ' : '○ Offline — '}
                      {m.displayName} ({m.role})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Estimated Pickup Date &amp; Time</label>
                <input
                  type="datetime-local"
                  value={editPickupLocal}
                  onChange={(e) => {
                    setEditPickupLocal(e.target.value);
                    if (e.target.value) {
                      const p = new Date(e.target.value);
                      const durHrs = Math.max(0.5, editingJob.trackedHours || 1);
                      if (!Number.isNaN(p.getTime())) {
                        setEditDropoffLocal(toDatetimeLocalValue(new Date(p.getTime() + durHrs * 3600_000).toISOString()));
                      }
                    }
                  }}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Estimated Delivery Date &amp; Time</label>
                <input
                  type="datetime-local"
                  value={editDropoffLocal}
                  onChange={(e) => setEditDropoffLocal(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingJob(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-extrabold flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {savingEdit ? 'Saving...' : 'Save Schedule'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
