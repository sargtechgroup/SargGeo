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
  Moon,
  Plus,
  Trash2,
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

interface RestBlock {
  id: number;
  userId: number;
  userName?: string;
  startAt: string;
  endAt: string;
  restType: string;
  notes: string;
  createdAt?: string;
}

const REST_TYPE_PRESETS: { value: string; label: string; defaultHours: number }[] = [
  { value: 'hos_rest', label: 'Mandatory HOS Rest', defaultHours: 10 },
  { value: 'sleeper_berth', label: 'Sleeper Berth', defaultHours: 8 },
  { value: 'cycle_reset', label: '36h Cycle Reset', defaultHours: 36 },
  { value: 'day_off', label: 'Off-Duty / Day Off', defaultHours: 24 },
  { value: 'break', label: 'Short Break / Meal', defaultHours: 1 },
];

function restTypeLabel(code: string): string {
  return REST_TYPE_PRESETS.find((p) => p.value === code)?.label || 'Assigned Rest';
}

interface DeliverySchedulePageProps {
  user: GeoCenterUser | null;
  onOpenAuth: () => void;
  onLocatePointOnMap: (lat: number, lng: number, label: string, lsd?: string) => void;
}

interface HosConfig {
  includeRest: boolean;
  maxDriveHrs: number; // e.g. 13h Canada HOS / 11h US HOS
  restBreakHrs: number; // e.g. 10h mandatory off-duty rest
}

interface ScheduleSegment {
  type: 'drive' | 'rest';
  startMs: number;
  endMs: number;
  hours: number;
}

const DEFAULT_HOS_CONFIG: HosConfig = {
  includeRest: true,
  maxDriveHrs: 13,
  restBreakHrs: 10,
};

function formatHourLabel(h: number): string {
  if (h === 0 || h === 24) return '12 AM';
  if (h === 12) return '12 PM';
  return h > 12 ? `${h - 12} PM` : `${h} AM`;
}

function buildDriveSchedule(
  pickup: Date,
  driveHrs: number,
  hos: HosConfig,
  extraRestHrs = 0
): {
  pickup: Date;
  dropoff: Date;
  driveHrs: number;
  restHrs: number;
  totalHrs: number;
  segments: ScheduleSegment[];
} {
  const safeDrive = Math.max(0.5, driveHrs);
  const segments: ScheduleSegment[] = [];
  let cursor = pickup.getTime();
  let remaining = safeDrive;
  let totalRest = 0;

  if (!hos.includeRest || hos.maxDriveHrs <= 0 || safeDrive <= hos.maxDriveHrs) {
    const end = cursor + safeDrive * 3600_000;
    segments.push({ type: 'drive', startMs: cursor, endMs: end, hours: safeDrive });
    cursor = end;
  } else {
    const maxShift = Math.max(1, hos.maxDriveHrs);
    const restDur = Math.max(0, hos.restBreakHrs);
    let guard = 0;
    while (remaining > 0.01 && guard < 40) {
      guard += 1;
      const chunk = Math.min(maxShift, remaining);
      const driveEnd = cursor + chunk * 3600_000;
      segments.push({ type: 'drive', startMs: cursor, endMs: driveEnd, hours: chunk });
      cursor = driveEnd;
      remaining -= chunk;
      if (remaining > 0.01 && restDur > 0) {
        const restEnd = cursor + restDur * 3600_000;
        segments.push({ type: 'rest', startMs: cursor, endMs: restEnd, hours: restDur });
        cursor = restEnd;
        totalRest += restDur;
      }
    }
  }

  if (extraRestHrs > 0) {
    const restEnd = cursor + extraRestHrs * 3600_000;
    segments.push({ type: 'rest', startMs: cursor, endMs: restEnd, hours: extraRestHrs });
    cursor = restEnd;
    totalRest += extraRestHrs;
  }

  return {
    pickup,
    dropoff: new Date(cursor),
    driveHrs: safeDrive,
    restHrs: totalRest,
    totalHrs: safeDrive + totalRest,
    segments,
  };
}

function getEstimatedTimes(job: ScheduleJob, hos: HosConfig) {
  const driveHrs = Math.max(0.5, job.trackedHours || (job.trackedKm > 0 ? job.trackedKm / 80 : 1));
  let pickup: Date;

  if (job.scheduledPickupAt) {
    pickup = new Date(job.scheduledPickupAt);
  } else if (job.requiredBy) {
    const req = new Date(job.requiredBy);
    const probe = buildDriveSchedule(new Date(0), driveHrs, hos);
    pickup = new Date(req.getTime() - probe.totalHrs * 3600_000);
  } else {
    pickup = new Date(job.createdAt);
  }

  const built = buildDriveSchedule(pickup, driveHrs, hos);

  // If the saved scheduledDropoffAt is manually extended beyond the HOS calculation, preserve that extra buffer as rest/wait
  if (job.scheduledPickupAt && job.scheduledDropoffAt) {
    const savedDrop = new Date(job.scheduledDropoffAt);
    if (!Number.isNaN(savedDrop.getTime()) && savedDrop.getTime() > built.dropoff.getTime() + 60_000) {
      const extraHrs = (savedDrop.getTime() - built.dropoff.getTime()) / 3600_000;
      return buildDriveSchedule(pickup, driveHrs, hos, extraHrs);
    }
  }

  return built;
}

interface PlacedGanttJob {
  kind: 'job';
  job: ScheduleJob;
  lane: number;
  startFrac: number;
  widthFrac: number;
  pickup: Date;
  dropoff: Date;
  driveHrs: number;
  restHrs: number;
  totalHrs: number;
  continuesBefore: boolean;
  continuesAfter: boolean;
  visibleSegments: { type: 'drive' | 'rest'; leftPctInBar: number; widthPctInBar: number; hours: number }[];
}

interface PlacedGanttRest {
  kind: 'rest';
  rest: RestBlock;
  lane: number;
  startFrac: number;
  widthFrac: number;
  start: Date;
  end: Date;
  hours: number;
  continuesBefore: boolean;
  continuesAfter: boolean;
}

type PlacedGanttItem = PlacedGanttJob | PlacedGanttRest;

function assignGanttLanes(
  jobs: ScheduleJob[],
  rests: RestBlock[],
  windowStartMs: number,
  windowEndMs: number,
  hos: HosConfig
): PlacedGanttItem[] {
  const totalWindowMs = Math.max(3600_000, windowEndMs - windowStartMs);

  const jobItems = jobs
    .map((job) => {
      const sched = getEstimatedTimes(job, hos);
      const startMs = sched.pickup.getTime();
      const endMs = sched.dropoff.getTime();
      if (endMs <= windowStartMs || startMs >= windowEndMs) return null;

      const clampedStart = Math.max(windowStartMs, startMs);
      const clampedEnd = Math.min(windowEndMs, Math.max(clampedStart + 30 * 60_000, endMs));
      const barSpanMs = Math.max(1, clampedEnd - clampedStart);

      const visibleSegments = sched.segments
        .map((seg) => {
          const s = Math.max(clampedStart, seg.startMs);
          const e = Math.min(clampedEnd, seg.endMs);
          if (e <= s) return null;
          return {
            type: seg.type,
            leftPctInBar: ((s - clampedStart) / barSpanMs) * 100,
            widthPctInBar: ((e - s) / barSpanMs) * 100,
            hours: seg.hours,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      return {
        kind: 'job' as const,
        job,
        sched,
        clampedStart,
        clampedEnd,
        startFrac: ((clampedStart - windowStartMs) / totalWindowMs) * 100,
        widthFrac: Math.max(3.5, ((clampedEnd - clampedStart) / totalWindowMs) * 100),
        continuesBefore: startMs < windowStartMs,
        continuesAfter: endMs > windowEndMs,
        visibleSegments,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const restItems = rests
    .map((rest) => {
      const start = new Date(rest.startAt);
      const end = new Date(rest.endAt);
      const startMs = start.getTime();
      const endMs = end.getTime();
      if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= windowStartMs || startMs >= windowEndMs) return null;

      const clampedStart = Math.max(windowStartMs, startMs);
      const clampedEnd = Math.min(windowEndMs, Math.max(clampedStart + 30 * 60_000, endMs));
      const hours = Math.max(0.5, (endMs - startMs) / 3600_000);

      return {
        kind: 'rest' as const,
        rest,
        start,
        end,
        hours,
        clampedStart,
        clampedEnd,
        startFrac: ((clampedStart - windowStartMs) / totalWindowMs) * 100,
        widthFrac: Math.max(3.5, ((clampedEnd - clampedStart) / totalWindowMs) * 100),
        continuesBefore: startMs < windowStartMs,
        continuesAfter: endMs > windowEndMs,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const combined = [...jobItems, ...restItems].sort((a, b) => a.clampedStart - b.clampedStart);

  const laneEnds: number[] = [];
  return combined.map((it) => {
    let lane = laneEnds.findIndex((end) => end <= it.clampedStart + 60_000);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(it.clampedEnd);
    } else {
      laneEnds[lane] = it.clampedEnd;
    }
    if (it.kind === 'rest') {
      return {
        kind: 'rest' as const,
        rest: it.rest,
        lane,
        startFrac: it.startFrac,
        widthFrac: Math.min(100 - it.startFrac, it.widthFrac),
        start: it.start,
        end: it.end,
        hours: it.hours,
        continuesBefore: it.continuesBefore,
        continuesAfter: it.continuesAfter,
      };
    }
    return {
      kind: 'job' as const,
      job: it.job,
      lane,
      startFrac: it.startFrac,
      widthFrac: Math.min(100 - it.startFrac, it.widthFrac),
      pickup: it.sched.pickup,
      dropoff: it.sched.dropoff,
      driveHrs: it.sched.driveHrs,
      restHrs: it.sched.restHrs,
      totalHrs: it.sched.totalHrs,
      continuesBefore: it.continuesBefore,
      continuesAfter: it.continuesAfter,
      visibleSegments: it.visibleSegments,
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

export function DeliverySchedulePage({
  user,
  onOpenAuth,
  onLocatePointOnMap,
}: DeliverySchedulePageProps) {
  const [loading, setLoading] = useState(true);
  const [isDispatcher, setIsDispatcher] = useState(true);
  const [teamMembers, setTeamMembers] = useState<ScheduleMember[]>([]);
  const [deliveries, setDeliveries] = useState<ScheduleJob[]>([]);
  const [restBlocks, setRestBlocks] = useState<RestBlock[]>([]);
  const [selectedDate, setSelectedDate] = useState<string>(() => toLocalDateStr(new Date()));
  const [showAllDays, setShowAllDays] = useState(true);
  const [viewMode, setViewMode] = useState<'gantt' | 'lanes'>('gantt');
  const [ganttDays, setGanttDays] = useState<1 | 3 | 7>(3);
  const [hosConfig, setHosConfig] = useState<HosConfig>(() => {
    try {
      const saved = localStorage.getItem('geocenter_hos_config');
      if (saved) {
        const parsed = JSON.parse(saved);
        return {
          includeRest: parsed.includeRest !== false,
          maxDriveHrs: Math.max(4, Math.min(24, Number(parsed.maxDriveHrs) || 13)),
          restBreakHrs: Math.max(0, Math.min(24, Number(parsed.restBreakHrs ?? 10))),
        };
      }
    } catch {
      // ignore
    }
    return DEFAULT_HOS_CONFIG;
  });
  const [toast, setToast] = useState<string | null>(null);

  const updateHosConfig = (patch: Partial<HosConfig>) => {
    setHosConfig((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem('geocenter_hos_config', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  // Drag-and-drop state
  const [dragJobId, setDragJobId] = useState<number | null>(null);
  const [dragRestId, setDragRestId] = useState<number | null>(null);
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null);
  const [hoverTimeLabel, setHoverTimeLabel] = useState<{ rowKey: string; pct: number; label: string } | null>(null);

  // Assign / Edit Rest Time Modal
  const [restModalOpen, setRestModalOpen] = useState(false);
  const [editingRestId, setEditingRestId] = useState<number | null>(null);
  const [restDriverId, setRestDriverId] = useState<string>('');
  const [restType, setRestType] = useState<string>('hos_rest');
  const [restStartLocal, setRestStartLocal] = useState<string>('');
  const [restDurationHrs, setRestDurationHrs] = useState<string>('10');
  const [restEndLocal, setRestEndLocal] = useState<string>('');
  const [restNotes, setRestNotes] = useState<string>('');
  const [savingRest, setSavingRest] = useState(false);

  // Quick Reschedule / Assign Modal (great for touch / fine time tuning!)
  const [editingJob, setEditingJob] = useState<ScheduleJob | null>(null);
  const [editDriverId, setEditDriverId] = useState<string>('');
  const [editPickupLocal, setEditPickupLocal] = useState<string>('');
  const [editDropoffLocal, setEditDropoffLocal] = useState<string>('');
  const [editExtraRestHrs, setEditExtraRestHrs] = useState<string>('0');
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
        setRestBlocks(Array.isArray(data.restBlocks) ? data.restBlocks : []);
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
    const [y, m, day] = selectedDate.split('-').map(Number);
    const dayStartMs = new Date(y, (m || 1) - 1, day || 1, 0, 0, 0).getTime();
    const dayEndMs = dayStartMs + 24 * 3600_000;
    return deliveries.filter((d) => {
      if (d.archived || d.status === 'canceled') return false;
      if (showAllDays) return true;
      const { pickup, dropoff } = getEstimatedTimes(d, hosConfig);
      return dropoff.getTime() > dayStartMs && pickup.getTime() < dayEndMs;
    });
  }, [deliveries, selectedDate, showAllDays, hosConfig]);

  const shiftDate = (deltaDays: number) => {
    const [y, m, day] = selectedDate.split('-').map(Number);
    const d = new Date(y, (m || 1) - 1, (day || 1) + deltaDays);
    setSelectedDate(toLocalDateStr(d));
    setShowAllDays(false);
  };

  const applyScheduleMove = async (
    jobId: number,
    targetDriverId: number | null,
    targetPickupDate?: Date
  ) => {
    if (!isDispatcher) return;
    const job = deliveries.find((d) => d.id === jobId);
    if (!job) return;

    const patch: Record<string, unknown> = {
      assignedUserId: targetDriverId,
      status: targetDriverId ? (job.status === 'pending' ? 'dispatched' : job.status) : 'pending',
    };

    if (targetPickupDate) {
      const driveHrs = Math.max(0.5, job.trackedHours || (job.trackedKm > 0 ? job.trackedKm / 80 : 1));
      const built = buildDriveSchedule(targetPickupDate, driveHrs, hosConfig);
      patch.scheduledPickupAt = built.pickup.toISOString();
      patch.scheduledDropoffAt = built.dropoff.toISOString();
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
      const timeTxt = targetPickupDate
        ? ` at ${targetPickupDate.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`
        : '';
      flash(`Scheduled ${job.invoiceNumber} → ${who}${timeTxt}!`);
      fetchSchedule(true);
    } else {
      flash('Could not update schedule.');
      fetchSchedule(true);
    }
  };

  const openAssignRestModal = (presetDriverId?: number | null, existing?: RestBlock) => {
    if (existing) {
      const s = new Date(existing.startAt);
      const e = new Date(existing.endAt);
      const hrs = Math.max(0.5, Math.round(((e.getTime() - s.getTime()) / 3600_000) * 10) / 10);
      setEditingRestId(existing.id);
      setRestDriverId(String(existing.userId));
      setRestType(existing.restType || 'hos_rest');
      setRestStartLocal(toDatetimeLocalValue(existing.startAt));
      setRestEndLocal(toDatetimeLocalValue(existing.endAt));
      setRestDurationHrs(String(hrs));
      setRestNotes(existing.notes || '');
    } else {
      const defaultDriver = presetDriverId || teamMembers[0]?.userId || '';
      const start = new Date();
      start.setMinutes(0, 0, 0);
      const dur = hosConfig.restBreakHrs || 10;
      const end = new Date(start.getTime() + dur * 3600_000);
      setEditingRestId(null);
      setRestDriverId(defaultDriver ? String(defaultDriver) : '');
      setRestType('hos_rest');
      setRestStartLocal(toDatetimeLocalValue(start.toISOString()));
      setRestEndLocal(toDatetimeLocalValue(end.toISOString()));
      setRestDurationHrs(String(dur));
      setRestNotes('');
    }
    setRestModalOpen(true);
  };

  const handleSaveRestBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restDriverId || !restStartLocal) return;
    setSavingRest(true);
    try {
      const startIso = new Date(restStartLocal).toISOString();
      const endIso = restEndLocal
        ? new Date(restEndLocal).toISOString()
        : new Date(new Date(restStartLocal).getTime() + Math.max(0.5, Number(restDurationHrs) || 10) * 3600_000).toISOString();
      const url = editingRestId
        ? `/api/v1/modules/delivery/rest-blocks/${editingRestId}`
        : '/api/v1/modules/delivery/rest-blocks';
      const method = editingRestId ? 'PATCH' : 'POST';
      const resp = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: Number(restDriverId),
          startAt: startIso,
          endAt: endIso,
          hours: Number(restDurationHrs) || 10,
          restType,
          notes: restNotes,
        }),
      });
      if (resp.ok) {
        const who = teamMembers.find((m) => m.userId === Number(restDriverId))?.displayName || 'Driver';
        flash(editingRestId ? `Updated rest time for ${who}!` : `Assigned rest time to ${who}!`);
        setRestModalOpen(false);
        fetchSchedule(true);
      } else {
        flash('Could not save rest time.');
      }
    } finally {
      setSavingRest(false);
    }
  };

  const handleDeleteRestBlock = async (id: number) => {
    setRestBlocks((prev) => prev.filter((r) => r.id !== id));
    const resp = await fetch(`/api/v1/modules/delivery/rest-blocks/${id}`, { method: 'DELETE' });
    if (resp.ok) {
      flash('Removed rest time block.');
      setRestModalOpen(false);
      fetchSchedule(true);
    } else {
      fetchSchedule(true);
    }
  };

  const applyRestBlockMove = async (restId: number, targetDriverId: number | null, targetStartDate?: Date) => {
    if (!isDispatcher || !targetDriverId) return;
    const rb = restBlocks.find((r) => r.id === restId);
    if (!rb) return;
    const origDurMs = Math.max(1800_000, new Date(rb.endAt).getTime() - new Date(rb.startAt).getTime());
    const nextStart = targetStartDate || new Date(rb.startAt);
    const nextEnd = new Date(nextStart.getTime() + origDurMs);

    setRestBlocks((prev) =>
      prev.map((r) =>
        r.id === restId
          ? { ...r, userId: targetDriverId, startAt: nextStart.toISOString(), endAt: nextEnd.toISOString() }
          : r
      )
    );
    const resp = await fetch(`/api/v1/modules/delivery/rest-blocks/${restId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: targetDriverId,
        startAt: nextStart.toISOString(),
        endAt: nextEnd.toISOString(),
      }),
    });
    if (resp.ok) {
      const who = teamMembers.find((m) => m.userId === targetDriverId)?.displayName || 'Driver';
      flash(`Moved rest time → ${who}!`);
      fetchSchedule(true);
    } else {
      fetchSchedule(true);
    }
  };

  const openQuickEdit = (job: ScheduleJob) => {
    const sched = getEstimatedTimes(job, hosConfig);
    setEditingJob(job);
    setEditDriverId(job.assignedUserId ? String(job.assignedUserId) : '');
    setEditPickupLocal(toDatetimeLocalValue(job.scheduledPickupAt || sched.pickup.toISOString()));
    setEditDropoffLocal(toDatetimeLocalValue(sched.dropoff.toISOString()));
    setEditExtraRestHrs('0');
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
    const { pickup, dropoff, driveHrs, restHrs } = getEstimatedTimes(job, hosConfig);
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
              {dropoff.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 text-slate-600">
            <span className="font-bold">Duration:</span>
            <span className="font-extrabold">
              {driveHrs.toFixed(1)}h drive{restHrs > 0 ? ` + ${restHrs.toFixed(1)}h rest` : ''}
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
              <button
                type="button"
                onClick={() => openAssignRestModal()}
                className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black flex items-center gap-1.5 shadow-sm transition"
              >
                <Moon className="w-3.5 h-3.5" />
                Assign Rest Time
              </button>
            )}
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

          <div className="flex flex-wrap items-center gap-2">
            {/* Multi-Day Gantt Zoom */}
            {viewMode === 'gantt' && (
              <div className="inline-flex p-0.5 rounded-lg bg-white/10 border border-white/15">
                {([1, 3, 7] as const).map((days) => (
                  <button
                    key={days}
                    type="button"
                    onClick={() => setGanttDays(days)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-extrabold transition ${
                      ganttDays === days ? 'bg-sky-500 text-white' : 'text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    {days === 1 ? '1 Day (24h)' : `${days} Days`}
                  </button>
                ))}
              </div>
            )}

            {/* HOS Rest Time Controls */}
            <div className="inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/10 border border-white/15 text-[11px]">
              <label className="inline-flex items-center gap-1.5 font-extrabold text-amber-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={hosConfig.includeRest}
                  onChange={(e) => updateHosConfig({ includeRest: e.target.checked })}
                  className="rounded accent-amber-400"
                />
                <Moon className="w-3 h-3" />
                Include Rest Time
              </label>
              {hosConfig.includeRest && (
                <>
                  <span className="text-white/30">|</span>
                  <label className="inline-flex items-center gap-1 text-slate-200 font-mono">
                    Drive:
                    <input
                      type="number"
                      min={4}
                      max={24}
                      step={1}
                      value={hosConfig.maxDriveHrs}
                      onChange={(e) => updateHosConfig({ maxDriveHrs: Math.max(4, Math.min(24, Number(e.target.value) || 13)) })}
                      className="w-11 rounded bg-white text-slate-900 px-1 py-0.5 text-[11px] font-bold text-center"
                      title="Max driving hours per shift before mandatory rest (13h Canada / 11h US)"
                    />
                    h
                  </label>
                  <label className="inline-flex items-center gap-1 text-slate-200 font-mono">
                    Rest:
                    <input
                      type="number"
                      min={0}
                      max={24}
                      step={0.5}
                      value={hosConfig.restBreakHrs}
                      onChange={(e) => updateHosConfig({ restBreakHrs: Math.max(0, Math.min(24, Number(e.target.value) || 0)) })}
                      className="w-11 rounded bg-white text-slate-900 px-1 py-0.5 text-[11px] font-bold text-center"
                      title="Off-duty rest hours between driving shifts"
                    />
                    h
                  </label>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="p-10 rounded-2xl bg-white border border-slate-200 text-center text-xs text-slate-500">
          Loading live delivery schedule...
        </div>
      ) : viewMode === 'gantt' ? (
        /* ==================== VIEW 1: INTERACTIVE MULTI-DAY DRAG-AND-DROP GANTT CHART ==================== */
        (() => {
          const [sy, sm, sd] = selectedDate.split('-').map(Number);
          const windowStart = new Date(sy, (sm || 1) - 1, sd || 1, 0, 0, 0);
          const windowStartMs = windowStart.getTime();
          const totalWindowHrs = ganttDays * 24;
          const windowEndMs = windowStartMs + totalWindowHrs * 3600_000;

          const dayColumns = Array.from({ length: ganttDays }, (_, idx) => {
            const d = new Date(sy, (sm || 1) - 1, (sd || 1) + idx, 0, 0, 0);
            return {
              key: toLocalDateStr(d),
              date: d,
              label: d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }),
              isToday: toLocalDateStr(d) === toLocalDateStr(new Date()),
            };
          });

          // Tick intervals: 1 Day -> every 1h (24 cols), 3 Days -> every 4h (18 cols), 7 Days -> every 12h (14 cols)
          const tickHours = ganttDays === 1 ? 1 : ganttDays === 3 ? 4 : 12;
          const totalTicks = totalWindowHrs / tickHours;
          const tickList = Array.from({ length: totalTicks }, (_, i) => (i * tickHours) % 24);
          const snapMins = ganttDays === 1 ? 15 : ganttDays === 3 ? 30 : 60;

          const nowMs = Date.now();
          const nowPct =
            nowMs >= windowStartMs && nowMs <= windowEndMs
              ? ((nowMs - windowStartMs) / (windowEndMs - windowStartMs)) * 100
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

          // On the Gantt chart, include ALL non-archived active jobs that overlap the visible date window
          const ganttJobs = deliveries.filter((d) => !d.archived && d.status !== 'canceled');

          const calcDropDateFromEvent = (e: React.DragEvent<HTMLDivElement>) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
            const rawMins = relX * totalWindowHrs * 60;
            const snappedMins = Math.round(rawMins / snapMins) * snapMins;
            const dropDate = new Date(windowStartMs + snappedMins * 60_000);
            const pct = Math.max(0, Math.min(100, ((dropDate.getTime() - windowStartMs) / (windowEndMs - windowStartMs)) * 100));
            const label = dropDate.toLocaleString([], {
              ...(ganttDays > 1 ? { weekday: 'short', month: 'short', day: 'numeric' } : {}),
              hour: 'numeric',
              minute: '2-digit',
            });
            return { dropDate, pct, label };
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
                  {hosConfig.includeRest && (
                    <span className="flex items-center gap-1.5 text-amber-800">
                      <span
                        className="w-4 h-2.5 rounded border border-amber-400"
                        style={{
                          backgroundImage:
                            'repeating-linear-gradient(45deg, rgba(251,191,36,0.55) 0, rgba(251,191,36,0.55) 3px, rgba(15,23,42,0.55) 3px, rgba(15,23,42,0.55) 6px)',
                        }}
                      />
                      Rest / Off-Duty ({hosConfig.restBreakHrs}h)
                    </span>
                  )}
                </div>
                {isDispatcher && (
                  <span className="text-[11px] font-bold text-sky-700">
                    Drag any bar across drivers or days ({snapMins}-min snap) • Multi-day drives stay booked across all days
                  </span>
                )}
              </div>

              <div className="overflow-x-auto">
                <div className={ganttDays === 1 ? 'min-w-[1280px]' : 'min-w-[1080px]'}>
                  {/* Multi-Day + Hourly Time Axis Header */}
                  <div className="flex border-b border-slate-200 bg-slate-50/95 sticky top-0 z-20">
                    <div className="w-56 shrink-0 px-4 py-2.5 border-r border-slate-200 text-[11px] font-extrabold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-sky-600" />
                      Person / Driver
                    </div>
                    <div className="flex-1 flex flex-col">
                      {/* Day Header Row */}
                      <div className="grid border-b border-slate-200/80" style={{ gridTemplateColumns: `repeat(${ganttDays}, minmax(0, 1fr))` }}>
                        {dayColumns.map((dc) => (
                          <div
                            key={dc.key}
                            className={`px-2.5 py-1.5 border-r border-slate-200 text-[11px] font-extrabold flex items-center justify-between ${
                              dc.isToday ? 'bg-sky-50 text-sky-800' : 'text-slate-700'
                            }`}
                          >
                            <span>{dc.label}</span>
                            {dc.isToday && (
                              <span className="px-1.5 py-0.5 rounded bg-sky-600 text-white text-[9px] font-black uppercase">
                                Today
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                      {/* Hour Sub-Ticks Row */}
                      <div className="grid" style={{ gridTemplateColumns: `repeat(${totalTicks}, minmax(0, 1fr))` }}>
                        {tickList.map((h, i) => (
                          <div
                            key={i}
                            className="px-1 py-1.5 border-r border-slate-200/70 text-[9px] font-mono font-bold text-slate-500 text-left truncate"
                          >
                            {formatHourLabel(h)}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Gantt Rows */}
                  <div className="divide-y divide-slate-200">
                    {ganttRows.map((row) => {
                      const rowKey = `gantt-${row.userId ?? 'unassigned'}`;
                      const rowJobs = ganttJobs.filter((j) => (j.assignedUserId ?? null) === row.userId);
                      const rowRests = row.userId !== null ? restBlocks.filter((r) => r.userId === row.userId) : [];
                      const placed = assignGanttLanes(rowJobs, rowRests, windowStartMs, windowEndMs, hosConfig);
                      const laneCount = Math.max(1, placed.reduce((m, p) => Math.max(m, p.lane + 1), 0));
                      const rowHeightPx = Math.max(72, laneCount * 58 + 14);
                      const totalDriveHrs = rowJobs.reduce((s, j) => s + getEstimatedTimes(j, hosConfig).driveHrs, 0);
                      const assignedRestHrs = rowRests.reduce(
                        (s, r) => s + Math.max(0, (new Date(r.endAt).getTime() - new Date(r.startAt).getTime()) / 3600_000),
                        0
                      );
                      const totalRestHrs =
                        rowJobs.reduce((s, j) => s + getEstimatedTimes(j, hosConfig).restHrs, 0) + assignedRestHrs;

                      return (
                        <div key={rowKey} className="flex">
                          {/* Sticky Left Person Label */}
                          <div
                            className={`w-56 shrink-0 px-4 py-3 border-r border-slate-200 flex flex-col justify-center ${
                              row.userId === null ? 'bg-amber-50/50' : 'bg-white'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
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
                              {isDispatcher && row.userId !== null && (
                                <button
                                  type="button"
                                  onClick={() => openAssignRestModal(row.userId)}
                                  className="px-1.5 py-0.5 rounded-md bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 text-[9px] font-extrabold shrink-0 flex items-center gap-0.5"
                                  title={`Assign rest time to ${row.displayName}`}
                                >
                                  <Plus className="w-2.5 h-2.5" />
                                  Rest
                                </button>
                              )}
                            </div>
                            <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                              {row.role} • {rowJobs.length} {rowJobs.length === 1 ? 'job' : 'jobs'} • {totalDriveHrs.toFixed(1)}h drive
                            </div>
                            {totalRestHrs > 0 && (
                              <div className="text-[10px] font-mono font-bold text-amber-700 mt-0.5 flex items-center gap-1">
                                <Moon className="w-2.5 h-2.5" />
                                +{totalRestHrs.toFixed(1)}h rest ({(totalDriveHrs + totalRestHrs).toFixed(1)}h booked)
                              </div>
                            )}
                          </div>

                          {/* Interactive Timeline Drop Track */}
                          <div
                            style={{ height: `${rowHeightPx}px` }}
                            onDragOver={(e) => {
                              if (!isDispatcher) return;
                              e.preventDefault();
                              const info = calcDropDateFromEvent(e);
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
                              const raw = e.dataTransfer.getData('text/plain');
                              const info = calcDropDateFromEvent(e);
                              setDropTargetKey(null);
                              setHoverTimeLabel(null);
                              if (raw.startsWith('rest:')) {
                                const rId = Number(raw.slice(5));
                                if (rId && row.userId !== null) applyRestBlockMove(rId, row.userId, info.dropDate);
                              } else if (dragRestId && row.userId !== null && !raw) {
                                applyRestBlockMove(dragRestId, row.userId, info.dropDate);
                              } else {
                                const id = Number(raw.replace(/^job:/, '') || dragJobId);
                                if (id) applyScheduleMove(id, row.userId, info.dropDate);
                              }
                            }}
                            className={`flex-1 relative transition ${
                              dropTargetKey === rowKey
                                ? 'bg-sky-50/90 ring-2 ring-inset ring-sky-400'
                                : row.userId === null
                                  ? 'bg-amber-50/20'
                                  : 'bg-white'
                            }`}
                          >
                            {/* Vertical Tick Gridlines */}
                            <div
                              className="absolute inset-0 grid pointer-events-none"
                              style={{ gridTemplateColumns: `repeat(${totalTicks}, minmax(0, 1fr))` }}
                            >
                              {tickList.map((h, i) => (
                                <div
                                  key={i}
                                  className={`h-full border-r ${h === 0 && i > 0 ? 'border-slate-300' : 'border-slate-100'}`}
                                />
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

                            {/* Horizontal Gantt Delivery & Assigned Rest Bars */}
                            {placed.map((item) => {
                              if (item.kind === 'rest') {
                                const { rest, lane, startFrac, widthFrac, start, end, hours, continuesBefore, continuesAfter } = item;
                                const multiDay = toLocalDateStr(start) !== toLocalDateStr(end);
                                const sTime = start.toLocaleString([], {
                                  ...(multiDay ? { month: 'short', day: 'numeric' } : {}),
                                  hour: 'numeric',
                                  minute: '2-digit',
                                });
                                const eTime = end.toLocaleString([], {
                                  ...(multiDay ? { month: 'short', day: 'numeric' } : {}),
                                  hour: 'numeric',
                                  minute: '2-digit',
                                });
                                return (
                                  <div
                                    key={`rest-${rest.id}`}
                                    draggable={isDispatcher}
                                    onDragStart={(e) => {
                                      if (!isDispatcher) return;
                                      setDragRestId(rest.id);
                                      e.dataTransfer.setData('text/plain', `rest:${rest.id}`);
                                      e.dataTransfer.effectAllowed = 'move';
                                    }}
                                    onDragEnd={() => {
                                      setDragRestId(null);
                                      setDropTargetKey(null);
                                      setHoverTimeLabel(null);
                                    }}
                                    onClick={() => (isDispatcher ? openAssignRestModal(rest.userId, rest) : undefined)}
                                    style={{
                                      left: `${startFrac}%`,
                                      width: `${widthFrac}%`,
                                      top: `${lane * 58 + 8}px`,
                                      height: '50px',
                                      backgroundImage:
                                        'repeating-linear-gradient(45deg, rgba(245,158,11,0.28) 0, rgba(245,158,11,0.28) 6px, rgba(30,41,59,0.92) 6px, rgba(30,41,59,0.92) 12px)',
                                    }}
                                    title={`${restTypeLabel(rest.restType)} (${hours.toFixed(1)}h)\n${sTime} → ${eTime}${rest.notes ? `\nNotes: ${rest.notes}` : ''}`}
                                    className={`absolute z-20 border-2 border-amber-400 text-amber-100 shadow-sm flex flex-col justify-center overflow-hidden select-none transition ${
                                      continuesBefore ? 'rounded-l-none' : 'rounded-l-xl'
                                    } ${continuesAfter ? 'rounded-r-none' : 'rounded-r-xl'} ${
                                      isDispatcher ? 'cursor-grab active:cursor-grabbing hover:border-amber-300' : 'cursor-default'
                                    } ${dragRestId === rest.id ? 'opacity-40 ring-2 ring-amber-300' : ''}`}
                                  >
                                    <div className="px-2.5 py-1 flex flex-col justify-center">
                                      <div className="flex items-center justify-between gap-1 text-[11px] font-black leading-tight truncate text-amber-200">
                                        <span className="flex items-center gap-1 truncate">
                                          <Moon className="w-3 h-3 shrink-0 text-amber-300" />
                                          <span className="truncate">{restTypeLabel(rest.restType)}</span>
                                        </span>
                                        <span className="font-mono text-[9px] bg-amber-400/20 px-1 rounded shrink-0">
                                          {hours.toFixed(1)}h
                                        </span>
                                      </div>
                                      <div className="text-[10px] font-mono text-amber-100/90 leading-tight truncate mt-0.5">
                                        {sTime} → {eTime}{rest.notes ? ` • ${rest.notes}` : ''}
                                      </div>
                                    </div>
                                  </div>
                                );
                              }

                              const { job, lane, startFrac, widthFrac, pickup, dropoff, driveHrs, restHrs, continuesBefore, continuesAfter, visibleSegments } = item;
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

                              const multiDaySpan = toLocalDateStr(pickup) !== toLocalDateStr(dropoff);
                              const pTime = pickup.toLocaleString([], {
                                ...(multiDaySpan ? { month: 'short', day: 'numeric' } : {}),
                                hour: 'numeric',
                                minute: '2-digit',
                              });
                              const dTime = dropoff.toLocaleString([], {
                                ...(multiDaySpan ? { month: 'short', day: 'numeric' } : {}),
                                hour: 'numeric',
                                minute: '2-digit',
                              });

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
                                    width: `${widthFrac}%`,
                                    top: `${lane * 58 + 8}px`,
                                    height: '50px',
                                  }}
                                  title={`${job.invoiceNumber} — ${job.customerName}\nEst. Pickup: ${pTime} → Est. Delivery: ${dTime}\nDriving: ${driveHrs.toFixed(1)}h${restHrs > 0 ? ` + Rest: ${restHrs.toFixed(1)}h (${(driveHrs + restHrs).toFixed(1)}h booked)` : ''}\nPickup: ${job.pickupAddress || job.pickupLsd || '—'}\nDropoff: ${job.dropoffAddress || job.dropoffLsd || '—'}${job.requiredBy ? `\nRequired By: ${new Date(job.requiredBy).toLocaleString()}` : ''}`}
                                  className={`absolute z-20 border text-white shadow-sm flex flex-col justify-center overflow-hidden select-none transition ${barColor} ${
                                    continuesBefore ? 'rounded-l-none border-l-2 border-l-white/70' : 'rounded-l-xl'
                                  } ${
                                    continuesAfter ? 'rounded-r-none border-r-2 border-r-white/70' : 'rounded-r-xl'
                                  } ${
                                    isDispatcher ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'
                                  } ${dragJobId === job.id ? 'opacity-40 ring-2 ring-white' : ''}`}
                                >
                                  {/* Striped Rest / Off-Duty Overlay Segments */}
                                  {visibleSegments
                                    .filter((s) => s.type === 'rest')
                                    .map((seg, idx) => (
                                      <div
                                        key={idx}
                                        style={{
                                          left: `${seg.leftPctInBar}%`,
                                          width: `${seg.widthPctInBar}%`,
                                          backgroundImage:
                                            'repeating-linear-gradient(45deg, rgba(251,191,36,0.38) 0, rgba(251,191,36,0.38) 5px, rgba(15,23,42,0.52) 5px, rgba(15,23,42,0.52) 10px)',
                                        }}
                                        className="absolute inset-y-0 border-x border-amber-300/70 pointer-events-none flex items-end justify-center pb-0.5"
                                      >
                                        {seg.widthPctInBar >= 11 && (
                                          <span className="px-1 rounded bg-slate-950/75 text-amber-200 text-[8px] font-mono font-black leading-tight whitespace-nowrap">
                                            REST {seg.hours.toFixed(0)}h
                                          </span>
                                        )}
                                      </div>
                                    ))}

                                  <div className="relative z-10 px-2.5 py-1 flex flex-col justify-center">
                                    <div className="flex items-center justify-between gap-1 text-[11px] font-extrabold leading-tight truncate">
                                      <span className="flex items-center gap-1 truncate">
                                        {continuesBefore && <span className="text-[9px] opacity-85">←</span>}
                                        {isDispatcher && <GripVertical className="w-3 h-3 shrink-0 opacity-75" />}
                                        <span className="truncate">{job.customerName}</span>
                                      </span>
                                      <span className="font-mono text-[9px] opacity-95 shrink-0 flex items-center gap-1">
                                        {!isDispatcher && typeof job.driverCommission === 'number'
                                          ? `+$${job.driverCommission.toFixed(0)}`
                                          : job.invoiceNumber}
                                        {continuesAfter && <span>→</span>}
                                      </span>
                                    </div>
                                    <div className="flex items-center justify-between gap-1 text-[10px] font-mono opacity-95 leading-tight truncate mt-0.5">
                                      <span className="truncate">
                                        {pTime} → {dTime} ({driveHrs.toFixed(1)}h{restHrs > 0 ? ` + ${restHrs.toFixed(0)}h rest` : ''})
                                      </span>
                                      {job.placardsRequired && (
                                        <span className="px-1 rounded bg-amber-300 text-amber-950 text-[8px] font-black shrink-0">
                                          TDG
                                        </span>
                                      )}
                                    </div>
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
              .sort((a, b) => getEstimatedTimes(a, hosConfig).pickup.getTime() - getEstimatedTimes(b, hosConfig).pickup.getTime());
            const laneKey = `lane-${member.userId}`;
            const totalDriveHrs = memberJobs.reduce((s, j) => s + getEstimatedTimes(j, hosConfig).driveHrs, 0);
            const totalRestHrs = memberJobs.reduce((s, j) => s + getEstimatedTimes(j, hosConfig).restHrs, 0);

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
                  const raw = e.dataTransfer.getData('text/plain');
                  setDropTargetKey(null);
                  if (raw.startsWith('rest:')) {
                    const rId = Number(raw.slice(5));
                    if (rId) applyRestBlockMove(rId, member.userId);
                  } else {
                    const id = Number(raw.replace(/^job:/, '') || dragJobId);
                    if (id) applyScheduleMove(id, member.userId);
                  }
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
                      {member.role} • {member.isOnline ? 'ONLINE' : 'Offline'} • {totalDriveHrs.toFixed(1)}h drive{totalRestHrs > 0 ? ` + ${totalRestHrs.toFixed(1)}h rest` : ''}
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 text-[10px] font-black shrink-0">
                    {memberJobs.length}
                  </span>
                </div>

                {memberJobs.length === 0 && restBlocks.filter((r) => r.userId === member.userId).length === 0 ? (
                  <div className="py-10 text-center text-[11px] text-slate-400 border border-dashed border-slate-200 rounded-xl">
                    {isDispatcher ? `Drop a delivery here to assign to ${member.displayName}` : 'No scheduled deliveries'}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {restBlocks
                      .filter((r) => r.userId === member.userId)
                      .map((rb) => {
                        const s = new Date(rb.startAt);
                        const e = new Date(rb.endAt);
                        const hrs = Math.max(0.5, (e.getTime() - s.getTime()) / 3600_000);
                        return (
                          <div
                            key={`lane-rest-${rb.id}`}
                            className="rounded-xl bg-slate-900 border-2 border-amber-400 p-3 text-amber-100 text-xs space-y-1 shadow-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-black text-amber-300 flex items-center gap-1.5">
                                <Moon className="w-3.5 h-3.5" />
                                {restTypeLabel(rb.restType)} ({hrs.toFixed(1)}h)
                              </span>
                              {isDispatcher && (
                                <button
                                  type="button"
                                  onClick={() => openAssignRestModal(rb.userId, rb)}
                                  className="text-[10px] font-bold text-amber-200 hover:underline"
                                >
                                  Edit
                                </button>
                              )}
                            </div>
                            <div className="font-mono text-[10px] text-amber-100/90">
                              {s.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })} →{' '}
                              {e.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                            </div>
                            {rb.notes && <div className="text-[11px] text-slate-300">{rb.notes}</div>}
                          </div>
                        );
                      })}
                    {memberJobs.map((j) => renderJobCard(j))}
                  </div>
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
                      const driveHrs = Math.max(0.5, editingJob.trackedHours || (editingJob.trackedKm > 0 ? editingJob.trackedKm / 80 : 1));
                      const extra = Math.max(0, Number(editExtraRestHrs) || 0);
                      if (!Number.isNaN(p.getTime())) {
                        const built = buildDriveSchedule(p, driveHrs, hosConfig, extra);
                        setEditDropoffLocal(toDatetimeLocalValue(built.dropoff.toISOString()));
                      }
                    }
                  }}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                />
              </div>

              {/* Driving Hours + HOS Rest Time Breakdown */}
              {(() => {
                const driveHrs = Math.max(0.5, editingJob.trackedHours || (editingJob.trackedKm > 0 ? editingJob.trackedKm / 80 : 1));
                const extra = Math.max(0, Number(editExtraRestHrs) || 0);
                const p = editPickupLocal ? new Date(editPickupLocal) : new Date();
                const preview = buildDriveSchedule(Number.isNaN(p.getTime()) ? new Date() : p, driveHrs, hosConfig, extra);
                return (
                  <div className="rounded-xl bg-amber-50/70 border border-amber-200 p-3 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-extrabold text-amber-900 flex items-center gap-1.5">
                        <Moon className="w-3.5 h-3.5 text-amber-600" />
                        Drive &amp; Rest Time Calculation
                      </span>
                      <button
                        type="button"
                        onClick={() => setEditDropoffLocal(toDatetimeLocalValue(preview.dropoff.toISOString()))}
                        className="px-2 py-0.5 rounded-md bg-amber-600 hover:bg-amber-700 text-white text-[10px] font-extrabold"
                      >
                        Apply Auto ETA
                      </button>
                    </div>
                    <div className="font-mono text-[11px] text-amber-900">
                      Driving: <strong>{preview.driveHrs.toFixed(1)}h</strong> • Rest:{' '}
                      <strong>{preview.restHrs.toFixed(1)}h</strong> • Total Booked:{' '}
                      <strong>{preview.totalHrs.toFixed(1)}h</strong>
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="text-[11px] font-bold text-amber-900 shrink-0">Extra Rest / Wait (hrs):</label>
                      <input
                        type="number"
                        min={0}
                        max={72}
                        step={0.5}
                        value={editExtraRestHrs}
                        onChange={(e) => {
                          setEditExtraRestHrs(e.target.value);
                          const ex = Math.max(0, Number(e.target.value) || 0);
                          if (editPickupLocal) {
                            const pd = new Date(editPickupLocal);
                            if (!Number.isNaN(pd.getTime())) {
                              const built = buildDriveSchedule(pd, driveHrs, hosConfig, ex);
                              setEditDropoffLocal(toDatetimeLocalValue(built.dropoff.toISOString()));
                            }
                          }
                        }}
                        className="w-20 rounded-lg border border-amber-300 bg-white px-2 py-1 text-xs font-mono"
                      />
                    </div>
                  </div>
                );
              })()}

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

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
              {editDriverId && !['delivered', 'invoiced', 'canceled'].includes(editingJob.status) ? (
                <button
                  type="button"
                  disabled={savingEdit}
                  onClick={async () => {
                    setSavingEdit(true);
                    try {
                      const resp = await fetch(`/api/v1/modules/delivery/jobs/${editingJob.id}`, {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          assignedUserId: Number(editDriverId),
                          resendForApproval: true,
                        }),
                      });
                      if (resp.ok) {
                        flash(`Resent ${editingJob.invoiceNumber} to driver for approval!`);
                        setEditingJob(null);
                        fetchSchedule(true);
                      }
                    } finally {
                      setSavingEdit(false);
                    }
                  }}
                  className="px-3 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-xs font-extrabold"
                >
                  Resend for Approval
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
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
            </div>
          </form>
        </div>
      )}

      {/* Assign / Edit Rest Time Modal */}
      {restModalOpen && (
        <div className="fixed inset-0 z-[1900] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveRestBlock}
            className="w-full max-w-md rounded-3xl bg-white border border-slate-200 shadow-2xl overflow-hidden"
          >
            <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between gap-2">
              <div>
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                  <Moon className="w-3.5 h-3.5" />
                  {editingRestId ? 'Edit Assigned Rest Time' : 'Assign Driver Rest / Off-Duty Time'}
                </div>
                <div className="text-sm font-black">Block Off-Duty &amp; HOS Rest on Schedule</div>
              </div>
              <button
                type="button"
                onClick={() => setRestModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Driver / Person *</label>
                <select
                  required
                  value={restDriverId}
                  onChange={(e) => setRestDriverId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold"
                >
                  <option value="">Select driver...</option>
                  {teamMembers.map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.isOnline ? '● ONLINE — ' : '○ Offline — '}
                      {m.displayName} ({m.role})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Rest Type</label>
                <div className="flex flex-wrap gap-1.5">
                  {REST_TYPE_PRESETS.map((p) => (
                    <button
                      key={p.value}
                      type="button"
                      onClick={() => {
                        setRestType(p.value);
                        setRestDurationHrs(String(p.defaultHours));
                        if (restStartLocal) {
                          const s = new Date(restStartLocal);
                          if (!Number.isNaN(s.getTime())) {
                            setRestEndLocal(toDatetimeLocalValue(new Date(s.getTime() + p.defaultHours * 3600_000).toISOString()));
                          }
                        }
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                        restType === p.value
                          ? 'bg-amber-500 border-amber-600 text-slate-950'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-amber-50'
                      }`}
                    >
                      {p.label} ({p.defaultHours}h)
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Start Date &amp; Time *</label>
                  <input
                    required
                    type="datetime-local"
                    value={restStartLocal}
                    onChange={(e) => {
                      setRestStartLocal(e.target.value);
                      if (e.target.value) {
                        const s = new Date(e.target.value);
                        const hrs = Math.max(0.5, Number(restDurationHrs) || 10);
                        if (!Number.isNaN(s.getTime())) {
                          setRestEndLocal(toDatetimeLocalValue(new Date(s.getTime() + hrs * 3600_000).toISOString()));
                        }
                      }
                    }}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Duration (hours)</label>
                  <input
                    type="number"
                    min={0.5}
                    max={168}
                    step={0.5}
                    value={restDurationHrs}
                    onChange={(e) => {
                      setRestDurationHrs(e.target.value);
                      const hrs = Math.max(0.5, Number(e.target.value) || 10);
                      if (restStartLocal) {
                        const s = new Date(restStartLocal);
                        if (!Number.isNaN(s.getTime())) {
                          setRestEndLocal(toDatetimeLocalValue(new Date(s.getTime() + hrs * 3600_000).toISOString()));
                        }
                      }
                    }}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">End Date &amp; Time</label>
                <input
                  type="datetime-local"
                  value={restEndLocal}
                  onChange={(e) => {
                    setRestEndLocal(e.target.value);
                    if (restStartLocal && e.target.value) {
                      const s = new Date(restStartLocal);
                      const en = new Date(e.target.value);
                      if (!Number.isNaN(s.getTime()) && !Number.isNaN(en.getTime()) && en.getTime() > s.getTime()) {
                        setRestDurationHrs(String(Math.round(((en.getTime() - s.getTime()) / 3600_000) * 10) / 10));
                      }
                    }
                  }}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Notes (optional)</label>
                <input
                  type="text"
                  value={restNotes}
                  onChange={(e) => setRestNotes(e.target.value)}
                  placeholder="e.g. Hotel in Red Deer, 36h HOS cycle reset..."
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
              {editingRestId ? (
                <button
                  type="button"
                  onClick={() => handleDeleteRestBlock(editingRestId)}
                  className="px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-extrabold flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setRestModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-bold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingRest || !restDriverId}
                  className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-slate-950 text-xs font-black flex items-center gap-1.5"
                >
                  <Moon className="w-3.5 h-3.5" />
                  {savingRest ? 'Saving...' : editingRestId ? 'Save Rest Time' : 'Assign Rest Time'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
