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

const GANTT_START_HOUR = 6; // 6:00 AM
const GANTT_END_HOUR = 22; // 10:00 PM
const GANTT_TOTAL_HOURS = GANTT_END_HOUR - GANTT_START_HOUR; // 16 hours
const GANTT_HOURS = Array.from({ length: GANTT_TOTAL_HOURS }, (_, i) => GANTT_START_HOUR + i);

function formatHourLabel(h: number): string {
  if (h === 0) return '12 AM';
  if (h === 12) return '12 PM';
  return h > 12 ? `${h - 12} PM` : `${h} AM`;
}

function assignGanttLanes(jobs: ScheduleJob[]): { job: ScheduleJob; lane: number; startFrac: number; widthFrac: number; pickup: Date; dropoff: Date; durHrs: number }[] {
  const items = jobs
    .map((job) => {
      const { pickup, dropoff, durHrs } = getEstimatedTimes(job);
      const startHrs = pickup.getHours() + pickup.getMinutes() / 60;
      const clampedStart = Math.max(GANTT_START_HOUR, Math.min(GANTT_END_HOUR - 0.5, startHrs));
      const clampedDur = Math.max(0.5, Math.min(GANTT_END_HOUR - clampedStart, durHrs));
      return {
        job,
        pickup,
        dropoff,
        durHrs,
        startHrs: clampedStart,
        endHrs: clampedStart + clampedDur,
        startFrac: ((clampedStart - GANTT_START_HOUR) / GANTT_TOTAL_HOURS) * 100,
        widthFrac: (clampedDur / GANTT_TOTAL_HOURS) * 100,
      };
    })
    .sort((a, b) => a.startHrs - b.startHrs);

  const laneEnds: number[] = [];
  return items.map((it) => {
    let lane = laneEnds.findIndex((end) => end <= it.startHrs + 0.05);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(it.endHrs);
    } else {
      laneEnds[lane] = it.endHrs;
    }
    return {
      job: it.job,
      lane,
      startFrac: it.startFrac,
      widthFrac: Math.max(5.5, it.widthFrac),
      pickup: it.pickup,
      dropoff: it.dropoff,
      durHrs: it.durHrs,
    };
  });
}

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
  const [viewMode, setViewMode] = useState<'gantt' | 'lanes'>('gantt');
  const [toast, setToast] = useState<string | null>(null);

  // Drag-and-drop state
  const [dragJobId, setDragJobId] = useState<number | null>(null);
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null);
  const [hoverTimeLabel, setHoverTimeLabel] = useState<{ rowKey: string; pct: number; label: string } | null>(null);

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
    const onRefresh = () => fetchSchedule(true);
    window.addEventListener('geocenter-delivery-refresh', onRefresh);
    return () => {
      clearInterval(id);
      window.removeEventListener('geocenter-delivery-refresh', onRefresh);
    };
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
    slotStartHour?: number,
    slotStartMin = 0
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
      const pickDate = new Date(y, (m || 1) - 1, day || 1, slotStartHour, slotStartMin, 0);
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
      const mmStr = String(slotStartMin).padStart(2, '0');
      const timeTxt =
        slotStartHour !== undefined
          ? ` at ${slotStartHour > 12 ? `${slotStartHour - 12}:${mmStr} PM` : slotStartHour === 12 ? `12:${mmStr} PM` : `${slotStartHour}:${mmStr} AM`}`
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
            <div className="inline-flex p-1 rounded-xl bg-white/10 border border-white/15">
              <button
                type="button"
                onClick={() => setViewMode('gantt')}
                className={`px-3 py-1.5 rounded-lg text-xs font-extrabold flex items-center gap-1.5 transition ${
                  viewMode === 'gantt' ? 'bg-sky-500 text-white' : 'text-slate-200 hover:bg-white/10'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                Gantt Chart
              </button>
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
            </div>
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
      ) : viewMode === 'gantt' ? (
        /* ==================== VIEW 1: INTERACTIVE DRAG-AND-DROP GANTT CHART ==================== */
        (() => {
          const now = new Date();
          const nowHrs = now.getHours() + now.getMinutes() / 60;
          const nowPct =
            nowHrs >= GANTT_START_HOUR && nowHrs <= GANTT_END_HOUR
              ? ((nowHrs - GANTT_START_HOUR) / GANTT_TOTAL_HOURS) * 100
              : null;

          const ganttRows = [
            ...(isDispatcher
              ? [{ userId: null as number | null, displayName: 'Unassigned Queue', role: 'queue', isOnline: false }]
              : []),
            ...(isDispatcher
              ? teamMembers
              : teamMembers.filter((m) => m.userId === user.id || m.email === user.email)
            ).map((m) => ({
              userId: m.userId as number | null,
              displayName: m.displayName,
              role: m.role,
              isOnline: m.isOnline,
            })),
          ];

          const calcDropTimeFromEvent = (e: React.DragEvent<HTMLDivElement>) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
            const totalMins = Math.round((relX * GANTT_TOTAL_HOURS * 60) / 15) * 15;
            const hour = Math.min(GANTT_END_HOUR - 1, GANTT_START_HOUR + Math.floor(totalMins / 60));
            const min = totalMins % 60;
            const pct = ((hour + min / 60 - GANTT_START_HOUR) / GANTT_TOTAL_HOURS) * 100;
            const mm = String(min).padStart(2, '0');
            const label = hour > 12 ? `${hour - 12}:${mm} PM` : hour === 12 ? `12:${mm} PM` : `${hour}:${mm} AM`;
            return { hour, min, pct, label };
          };

          return (
            <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
              {/* Gantt Legend Strip */}
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex flex-wrap items-center gap-3 font-bold text-slate-600">
                  <span className="flex items-center gap-1.5"><span className="w-3 h-2 rounded bg-sky-600" /> Dispatched</span>
                  <span className="flex items-center gap-1.5"><span className="w-3 h-2 rounded bg-amber-500" /> En Route</span>
                  <span className="flex items-center gap-1.5"><span className="w-3 h-2 rounded bg-indigo-600" /> Picked Up</span>
                  <span className="flex items-center gap-1.5"><span className="w-3 h-2 rounded bg-emerald-600" /> Delivered</span>
                  <span className="flex items-center gap-1.5"><span className="w-3 h-2 rounded bg-rose-600" /> Late vs Req By</span>
                </div>
                {isDispatcher && (
                  <span className="text-[11px] font-bold text-sky-700">
                    Drag any bar left/right or across drivers (snaps to 15-min intervals)
                  </span>
                )}
              </div>

              <div className="overflow-x-auto">
                <div className="min-w-[1040px]">
                  {/* Hourly Time Axis Header */}
                  <div className="flex border-b border-slate-200 bg-slate-50/90 sticky top-0 z-20">
                    <div className="w-52 shrink-0 px-4 py-2.5 border-r border-slate-200 text-[11px] font-extrabold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-sky-600" />
                      Person / Driver
                    </div>
                    <div className="flex-1 grid" style={{ gridTemplateColumns: `repeat(${GANTT_TOTAL_HOURS}, minmax(0, 1fr))` }}>
                      {GANTT_HOURS.map((h) => (
                        <div
                          key={h}
                          className="px-1.5 py-2.5 border-r border-slate-200/70 text-[10px] font-mono font-extrabold text-slate-500 text-left"
                        >
                          {formatHourLabel(h)}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Gantt Rows */}
                  <div className="divide-y divide-slate-200">
                    {ganttRows.map((row) => {
                      const rowKey = `gantt-${row.userId ?? 'unassigned'}`;
                      const rowJobs = activeScheduleJobs.filter((j) => (j.assignedUserId ?? null) === row.userId);
                      const placed = assignGanttLanes(rowJobs);
                      const laneCount = Math.max(1, placed.reduce((m, p) => Math.max(m, p.lane + 1), 0));
                      const rowHeightPx = Math.max(68, laneCount * 54 + 14);
                      const totalHrs = rowJobs.reduce((s, j) => s + getEstimatedTimes(j).durHrs, 0);

                      return (
                        <div key={rowKey} className="flex">
                          {/* Sticky Left Person Label */}
                          <div
                            className={`w-52 shrink-0 px-4 py-3 border-r border-slate-200 flex flex-col justify-center ${
                              row.userId === null ? 'bg-amber-50/50' : 'bg-white'
                            }`}
                          >
                            <div className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5 truncate">
                              {row.userId !== null && (
                                <span
                                  className={`w-2 h-2 rounded-full shrink-0 ${
                                    row.isOnline ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
                                  }`}
                                />
                              )}
                              <span className="truncate">{row.displayName}</span>
                            </div>
                            <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                              {row.role} • {rowJobs.length} {rowJobs.length === 1 ? 'job' : 'jobs'} • {totalHrs.toFixed(1)}h
                            </div>
                          </div>

                          {/* Interactive Timeline Drop Track */}
                          <div
                            style={{ height: `${rowHeightPx}px` }}
                            onDragOver={(e) => {
                              if (!isDispatcher) return;
                              e.preventDefault();
                              const info = calcDropTimeFromEvent(e);
                              setDropTargetKey(rowKey);
                              setHoverTimeLabel({ rowKey, pct: info.pct, label: info.label });
                            }}
                            onDragLeave={() => {
                              if (dropTargetKey === rowKey) setDropTargetKey(null);
                              if (hoverTimeLabel?.rowKey === rowKey) setHoverTimeLabel(null);
                            }}
                            onDrop={(e) => {
                              if (!isDispatcher) return;
                              e.preventDefault();
                              const id = Number(e.dataTransfer.getData('text/plain') || dragJobId);
                              const info = calcDropTimeFromEvent(e);
                              setDropTargetKey(null);
                              setHoverTimeLabel(null);
                              if (id) applyScheduleMove(id, row.userId, info.hour, info.min);
                            }}
                            className={`flex-1 relative transition ${
                              dropTargetKey === rowKey
                                ? 'bg-sky-50/90 ring-2 ring-inset ring-sky-400'
                                : row.userId === null
                                  ? 'bg-amber-50/20'
                                  : 'bg-white'
                            }`}
                          >
                            {/* Vertical Hour Gridlines */}
                            <div
                              className="absolute inset-0 grid pointer-events-none"
                              style={{ gridTemplateColumns: `repeat(${GANTT_TOTAL_HOURS}, minmax(0, 1fr))` }}
                            >
                              {GANTT_HOURS.map((h) => (
                                <div key={h} className="border-r border-slate-100 h-full" />
                              ))}
                            </div>

                            {/* Live Current-Time Vertical Red Marker */}
                            {nowPct !== null && (
                              <div
                                style={{ left: `${nowPct}%` }}
                                className="absolute top-0 bottom-0 w-0.5 bg-rose-500/80 z-10 pointer-events-none"
                                title="Current time"
                              >
                                <span className="absolute -top-1 -left-1 w-2.5 h-2.5 rounded-full bg-rose-500" />
                              </div>
                            )}

                            {/* Live Drop-Time Vertical Preview Indicator */}
                            {hoverTimeLabel?.rowKey === rowKey && (
                              <div
                                style={{ left: `${hoverTimeLabel.pct}%` }}
                                className="absolute top-0 bottom-0 w-0.5 bg-sky-600 z-30 pointer-events-none"
                              >
                                <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-sky-600 text-white text-[10px] font-mono font-extrabold whitespace-nowrap shadow">
                                  Drop: {hoverTimeLabel.label}
                                </span>
                              </div>
                            )}

                            {/* Empty Row Hint */}
                            {placed.length === 0 && (
                              <div className="absolute inset-0 flex items-center justify-center text-[11px] text-slate-300 pointer-events-none">
                                {isDispatcher ? `Drop delivery bar here to schedule for ${row.displayName}` : 'No scheduled deliveries'}
                              </div>
                            )}

                            {/* Horizontal Gantt Delivery Bars */}
                            {placed.map(({ job, lane, startFrac, widthFrac, pickup, dropoff }) => {
                              const lateEta =
                                job.requiredBy &&
                                !['delivered', 'invoiced'].includes(job.status) &&
                                dropoff.getTime() > new Date(job.requiredBy).getTime();

                              const barColor = lateEta
                                ? 'bg-rose-600 hover:bg-rose-700 border-rose-700'
                                : job.status === 'delivered' || job.status === 'invoiced'
                                  ? 'bg-emerald-600 hover:bg-emerald-700 border-emerald-700'
                                  : job.status === 'picked_up'
                                    ? 'bg-indigo-600 hover:bg-indigo-700 border-indigo-700'
                                    : job.status === 'en_route'
                                      ? 'bg-amber-500 hover:bg-amber-600 border-amber-600'
                                      : 'bg-sky-600 hover:bg-sky-700 border-sky-700';

                              const pTime = pickup.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
                              const dTime = dropoff.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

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
                                    setHoverTimeLabel(null);
                                  }}
                                  onClick={() => (isDispatcher ? openQuickEdit(job) : undefined)}
                                  style={{
                                    left: `${startFrac}%`,
                                    width: `${Math.min(100 - startFrac, widthFrac)}%`,
                                    top: `${lane * 54 + 8}px`,
                                    height: '46px',
                                  }}
                                  title={`${job.invoiceNumber} — ${job.customerName}\nEst. Pickup: ${pTime} → Est. Delivery: ${dTime}\nPickup: ${job.pickupAddress || job.pickupLsd || '—'}\nDropoff: ${job.dropoffAddress || job.dropoffLsd || '—'}${job.requiredBy ? `\nRequired By: ${new Date(job.requiredBy).toLocaleString()}` : ''}`}
                                  className={`absolute z-20 rounded-xl border text-white px-2.5 py-1 shadow-sm flex flex-col justify-center overflow-hidden select-none transition ${barColor} ${
                                    isDispatcher ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'
                                  } ${dragJobId === job.id ? 'opacity-40 ring-2 ring-white' : ''}`}
                                >
                                  <div className="flex items-center justify-between gap-1 text-[11px] font-extrabold leading-tight truncate">
                                    <span className="flex items-center gap-1 truncate">
                                      {isDispatcher && <GripVertical className="w-3 h-3 shrink-0 opacity-75" />}
                                      <span className="truncate">{job.customerName}</span>
                                    </span>
                                    <span className="font-mono text-[9px] opacity-90 shrink-0">
                                      {!isDispatcher && typeof job.driverCommission === 'number'
                                        ? `+$${job.driverCommission.toFixed(0)}`
                                        : job.invoiceNumber}
                                    </span>
                                  </div>
                                  <div className="flex items-center justify-between gap-1 text-[10px] font-mono opacity-90 leading-tight truncate mt-0.5">
                                    <span className="truncate">
                                      {pTime} → {dTime}
                                    </span>
                                    {job.placardsRequired && (
                                      <span className="px-1 rounded bg-amber-300 text-amber-950 text-[8px] font-black shrink-0">
                                        TDG
                                      </span>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          );
        })()
      ) : (
        /* ==================== VIEW 2: DRAG & DROP BY PERSON / DRIVER LANES ==================== */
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
