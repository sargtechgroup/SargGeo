import { useEffect, useRef, useState } from 'react';
import {
  Truck,
  Plus,
  Play,
  CheckCircle2,
  FileText,
  Users,
  MapPin,
  Clock,
  Route,
  DollarSign,
  Trash2,
  Printer,
  RefreshCw,
  UserPlus,
  Navigation,
  ShieldCheck,
  Archive,
  RotateCcw,
  Camera,
  Send,
  ChevronDown,
  Calendar,
  X,
} from 'lucide-react';
import { lsdToGps, parseLsdString } from '../engine/lsdConverter.ts';
import { fetchRoadRoute } from '../engine/roadRouting.ts';
import {
  CompanyPricingPanel,
  DEFAULT_COMPANY_PRICING_CONFIG,
  type CompanyPricingConfig,
} from './CompanyPricingPanel.tsx';
import {
  HazmatSdsSection,
  HazmatSdsBadges,
  type SdsSheetItem,
} from './HazmatSdsSection.tsx';
import { AddDeliveryTeamWizard } from './AddDeliveryTeamWizard.tsx';
import { DELIVERY_VEHICLE_TYPES } from '../engine/vehicleTypes.ts';
import {
  SendInvoiceModal,
  PaymentStatusBadge,
  compressImageFileToDataUrl,
  printDetailedDeliveryInvoice,
  type DeliveryPhotoItem,
  type PaymentStatus,
} from './DeliveryInvoiceAndPhotos.tsx';
import type { GeoCenterUser } from './AuthModal.tsx';

interface TeamMember {
  userId: number;
  uuid: string;
  displayName: string;
  email: string;
  organization: string;
  role: string;
  isSelf: boolean;
  isLive: boolean;
  isOnline: boolean;
  lat: number | null;
  lng: number | null;
  speedKmh: number;
  lsd: string;
  compass: string;
  commissionType?: 'percent' | 'flat' | null;
  commissionValue?: number | null;
  vehicleType?: string;
}

interface DeliveryJob {
  id: number;
  subscriptionId: number | null;
  companyName: string;
  invoiceNumber: string;
  createdByUserId: number;
  createdByName: string;
  assignedUserId: number | null;
  assignedName: string;
  assignedEmail: string;
  assignedIsLive: boolean;
  assignedLat: number | null;
  assignedLng: number | null;
  assignedSpeedKmh: number;
  assignedLsd: string;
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
  poNumber?: string;
  priority?: string;
  requestedByEmail?: string;
  placardsRequired?: boolean;
  placardClasses?: string;
  sdsSheets?: SdsSheetItem[];
  driverAckAt?: string | null;
  paymentStatus?: PaymentStatus;
  invoiceSentAt?: string | null;
  invoiceSentTo?: string;
  invoiceDueDate?: string | null;
  archived?: boolean;
  deliveryPhotos?: DeliveryPhotoItem[];
  status: 'pending' | 'dispatched' | 'en_route' | 'picked_up' | 'delivered' | 'invoiced' | 'canceled';
  ratePerKm: number;
  ratePerHour: number;
  flatFee: number;
  taxRate: number;
  trackedKm: number;
  trackedHours: number;
  invoiceTotal: number;
  driverCommission?: number;
  commissionType?: 'percent' | 'flat';
  commissionValue?: number;
  commissionSource?: 'delivery' | 'customer' | 'member' | 'company';
  commissionOverrideType?: 'percent' | 'flat' | null;
  commissionOverrideValue?: number | null;
  requiredBy?: string | null;
  scheduledPickupAt?: string | null;
  scheduledDropoffAt?: string | null;
  requestedVehicleType?: string;
  assignedVehicleType?: string;
  quoteStatus?: 'pending_dispatch' | 'quoted' | 'approved' | string;
  quoteApprovedAt?: string | null;
  quoteNotes?: string;
  deliveryWindowStart?: string | null;
  deliveryWindowEnd?: string | null;
  startedAt: string | null;
  pickedUpAt?: string | null;
  completedAt: string | null;
  createdAt: string;
}

interface SubscriptionInfo {
  id: number;
  ownerUserId: number;
  companyName: string;
  planTier: string;
  basePriceMonthly: number;
  perUserPrice: number;
  seatLimit: number;
  status: string;
  pricingConfig?: CompanyPricingConfig;
}

export interface DeliveryModuleExternalAction {
  kind: 'board' | 'archive' | 'invoicing' | 'add_delivery' | 'personnel' | 'team-wizard' | 'company-pricing' | 'plan-setup';
  ts: number;
}

interface DeliveryModuleProps {
  user: GeoCenterUser | null;
  onOpenAuth: () => void;
  onLocatePointOnMap: (lat: number, lng: number, label: string, lsd?: string) => void;
  onSubscriptionChange?: (active: boolean) => void;
  onRoleChange?: (isDispatcher: boolean) => void;
  externalAction?: DeliveryModuleExternalAction | null;
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function DeliveryModule({
  user,
  onOpenAuth,
  onLocatePointOnMap,
  onSubscriptionChange,
  onRoleChange,
  externalAction,
}: DeliveryModuleProps) {
  const [loading, setLoading] = useState(true);
  const [hasAccess, setHasAccess] = useState(false);
  const [isDispatcher, setIsDispatcher] = useState(true);
  const [myRole, setMyRole] = useState<'owner' | 'dispatcher' | 'driver' | 'hotshot'>('driver');
  const [subscription, setSubscription] = useState<SubscriptionInfo | null>(null);
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryJob[]>([]);
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'delivered' | 'invoiced'>('all');
  const [toast, setToast] = useState<string | null>(null);
  const [showPricingSetup, setShowPricingSetup] = useState(false);
  const [showRateCard, setShowRateCard] = useState(false);
  const [teamWizardOpen, setTeamWizardOpen] = useState(false);
  const [activeSection, setActiveSection] = useState<'board' | 'archive' | 'invoicing' | 'add_delivery' | 'personnel'>('board');
  const [paymentFilter, setPaymentFilter] = useState<'all' | PaymentStatus>('all');
  const [openDays, setOpenDays] = useState<Record<string, boolean>>({});
  const [sendInvoiceJob, setSendInvoiceJob] = useState<DeliveryJob | null>(null);
  const [photoLightbox, setPhotoLightbox] = useState<DeliveryPhotoItem | null>(null);
  const [uploadingPhotoJobId, setUploadingPhotoJobId] = useState<number | null>(null);
  const personnelPanelRef = useRef<HTMLDivElement>(null);

  // Respond to Delivery Mode sidebar slide-out deep links
  useEffect(() => {
    if (!externalAction) return;
    if (externalAction.kind === 'board') {
      setActiveSection('board');
      setShowRateCard(false);
      setShowPricingSetup(false);
    } else if (externalAction.kind === 'archive') {
      setActiveSection('archive');
      setShowRateCard(false);
      setShowPricingSetup(false);
    } else if (externalAction.kind === 'invoicing') {
      setActiveSection('invoicing');
      setShowRateCard(false);
      setShowPricingSetup(false);
    } else if (externalAction.kind === 'add_delivery') {
      setActiveSection('add_delivery');
      setShowRateCard(false);
      setShowPricingSetup(false);
    } else if (externalAction.kind === 'personnel') {
      setActiveSection('personnel');
      setShowRateCard(false);
      setShowPricingSetup(false);
    } else if (externalAction.kind === 'team-wizard') {
      setActiveSection('personnel');
      setTeamWizardOpen(true);
    } else if (externalAction.kind === 'company-pricing') {
      setShowRateCard(true);
      setShowPricingSetup(false);
    } else if (externalAction.kind === 'plan-setup') {
      setShowPricingSetup(true);
      setShowRateCard(false);
    }
  }, [externalAction?.ts, externalAction?.kind]);
  const [companyPricing, setCompanyPricing] = useState<CompanyPricingConfig>(DEFAULT_COMPANY_PRICING_CONFIG);

  // Pricing configurator state
  const [planTier, setPlanTier] = useState<'starter' | 'fleet_pro'>('starter');
  const [seatCount, setSeatCount] = useState<number>(3);
  const [companyNameInput, setCompanyNameInput] = useState(user?.organization || '');

  // Add Member state (Delivery Driver, Hotshot Driver, Dispatcher)
  const [memberIdentifier, setMemberIdentifier] = useState('');
  const [memberRole, setMemberRole] = useState<'driver' | 'hotshot' | 'dispatcher'>('driver');
  const [memberVehicleType, setMemberVehicleType] = useState<string>('Pickup Truck (1/2 Ton)');

  // Dispatch Quote Review & Delivery Window Modal
  const [quoteModalJob, setQuoteModalJob] = useState<DeliveryJob | null>(null);
  const [qFlatFee, setQFlatFee] = useState('');
  const [qRateKm, setQRateKm] = useState('');
  const [qRateHr, setQRateHr] = useState('');
  const [qTaxRate, setQTaxRate] = useState('');
  const [qWinStart, setQWinStart] = useState('');
  const [qWinEnd, setQWinEnd] = useState('');
  const [qNotes, setQNotes] = useState('');
  const [savingQuote, setSavingQuote] = useState(false);

  // New Delivery / Live Dispatch Form state
  const [showMoreDispatchOptions, setShowMoreDispatchOptions] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [customerContact, setCustomerContact] = useState('');
  const [pickupAddress, setPickupAddress] = useState('');
  const [pickupLsd, setPickupLsd] = useState('');
  const [dropoffAddress, setDropoffAddress] = useState('');
  const [dropoffLsd, setDropoffLsd] = useState('');
  const [itemDescription, setItemDescription] = useState('');
  const [notes, setNotes] = useState('');
  const [requiredBy, setRequiredBy] = useState('');
  const [placardsRequired, setPlacardsRequired] = useState(false);
  const [placardClasses, setPlacardClasses] = useState('');
  const [sdsSheets, setSdsSheets] = useState<SdsSheetItem[]>([]);
  const [assignedUserId, setAssignedUserId] = useState<string>('');
  const [flatFee, setFlatFee] = useState<string>('0');
  const [ratePerKm, setRatePerKm] = useState<string>('2.25');
  const [ratePerHour, setRatePerHour] = useState<string>('95.00');
  const [taxRate, setTaxRate] = useState<string>('5');
  const [jobCommType, setJobCommType] = useState<'percent' | 'flat'>('percent');
  const [jobCommValue, setJobCommValue] = useState<string>('');
  const [memberCommDrafts, setMemberCommDrafts] = useState<Record<number, { type: 'percent' | 'flat'; value: string }>>({});
  const [editingJobCommId, setEditingJobCommId] = useState<number | null>(null);
  const [editJobCommType, setEditJobCommType] = useState<'percent' | 'flat'>('percent');
  const [editJobCommVal, setEditJobCommVal] = useState<string>('');
  const [submittingJob, setSubmittingJob] = useState(false);

  // Live GPS KM & Hours tracker for an active en-route delivery on this device
  const [trackingJobId, setTrackingJobId] = useState<number | null>(null);
  const watchRef = useRef<number | null>(null);
  const lastPosRef = useRef<{ lat: number; lng: number } | null>(null);
  const accumKmRef = useRef<number>(0);
  const knownUnackedRef = useRef<Set<number>>(new Set());

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  const fetchOverview = async (silent = false) => {
    if (!user) {
      setLoading(false);
      return;
    }
    if (!silent) setLoading(true);
    try {
      const r = await fetch('/api/v1/modules/delivery/overview');
      if (r.ok) {
        const data = await r.json();
        setHasAccess(Boolean(data.hasAccess));
        const disp = Boolean(data.isDispatcher);
        setIsDispatcher(disp);
        setMyRole(data.myRole || (disp ? 'dispatcher' : 'driver'));
        onRoleChange?.(disp);
        setSubscription(data.subscription || null);
        onSubscriptionChange?.(Boolean(data.subscription || data.hasAccess));
        if (!disp) {
          setShowRateCard(false);
          setShowPricingSetup(false);
          setActiveSection((prev) => (prev === 'archive' ? 'archive' : 'board'));
        }
        setTeamMembers(Array.isArray(data.teamMembers) ? data.teamMembers : []);
        const nextDeliveries: DeliveryJob[] = Array.isArray(data.deliveries) ? data.deliveries : [];
        for (const d of nextDeliveries) {
          if (d.driverAckAt && knownUnackedRef.current.has(d.id)) {
            knownUnackedRef.current.delete(d.id);
            flash(`✓ ${d.assignedName || 'Driver'} accepted pickup ${d.invoiceNumber}!`);
          } else if (!d.driverAckAt && d.assignedUserId && ['dispatched', 'en_route'].includes(d.status)) {
            knownUnackedRef.current.add(d.id);
          }
        }
        setDeliveries(nextDeliveries);
        if (data.subscription?.companyName && !companyNameInput) {
          setCompanyNameInput(data.subscription.companyName);
        }
        if (data.subscription?.pricingConfig) {
          const pc: CompanyPricingConfig = data.subscription.pricingConfig;
          setCompanyPricing(pc);
          setFlatFee(String(pc.flatFeeActive ? pc.flatFee : 0));
          const effKmRate = pc.distanceRateActive
            ? pc.distanceUnit === 'mile'
              ? Math.round(pc.distanceRate * 0.621371 * 100) / 100
              : pc.distanceRate
            : 0;
          setRatePerKm(String(effKmRate));
          setRatePerHour(String(pc.hourlyRateActive ? pc.hourlyRate : 0));
          setTaxRate(String(pc.taxRateActive ? pc.taxRate : 0));
        }
      }
    } catch {
      // ignore offline
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    fetchOverview(false);
    if (!user) return;
    const id = setInterval(() => fetchOverview(true), 6000);
    const onRefresh = () => fetchOverview(true);
    window.addEventListener('geocenter-delivery-refresh', onRefresh);
    return () => {
      clearInterval(id);
      window.removeEventListener('geocenter-delivery-refresh', onRefresh);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  // Live GPS KM & Hours accumulation while tracking a delivery on this device
  useEffect(() => {
    if (trackingJobId === null || !('geolocation' in navigator)) {
      if (watchRef.current !== null && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchRef.current);
        watchRef.current = null;
      }
      return;
    }
    const job = deliveries.find((d) => d.id === trackingJobId);
    accumKmRef.current = job?.trackedKm || 0;
    lastPosRef.current = null;

    watchRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        if (lastPosRef.current) {
          const dKm = haversineKm(lastPosRef.current.lat, lastPosRef.current.lng, lat, lng);
          if (dKm >= 0.01 && dKm < 5) {
            accumKmRef.current = Math.round((accumKmRef.current + dKm) * 100) / 100;
          }
        }
        lastPosRef.current = { lat, lng };
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 15000 }
    );

    const syncInterval = setInterval(() => {
      const currentJob = deliveries.find((d) => d.id === trackingJobId);
      const startMs = currentJob?.startedAt ? new Date(currentJob.startedAt).getTime() : Date.now();
      const hrs = Math.round(((Date.now() - startMs) / 3600000) * 100) / 100;
      fetch(`/api/v1/modules/delivery/jobs/${trackingJobId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: 'en_route',
          trackedKm: accumKmRef.current,
          trackedHours: Math.max(0.01, hrs),
        }),
      })
        .then(() => fetchOverview(true))
        .catch(() => {});
    }, 10000);

    const isSubscriptionOwner = Boolean(subscription && user && (subscription.ownerUserId === user.id || user.isAdmin));
  const isTeamMemberAccess = Boolean(subscription && user && subscription.ownerUserId !== user.id && !user.isAdmin);

  return () => {
      if (watchRef.current !== null && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchRef.current);
        watchRef.current = null;
      }
      clearInterval(syncInterval);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackingJobId]);

  const handleActivateModule = async () => {
    const resp = await fetch('/api/v1/modules/delivery/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        planTier,
        seatLimit: seatCount,
        companyName: companyNameInput.trim() || user?.organization || `${user?.displayName} Dispatch`,
      }),
    });
    const data = await resp.json();
    if (!resp.ok) {
      flash(data.error || 'Could not activate Delivery Module.');
      return;
    }
    setShowPricingSetup(false);
    onSubscriptionChange?.(true);
    flash('Delivery & Hotshot Dispatch Module activated for your company!');
    fetchOverview(false);
  };

  const handleRemoveMember = async (memberUserId: number) => {
    const resp = await fetch(`/api/v1/modules/delivery/members/${memberUserId}`, { method: 'DELETE' });
    if (resp.ok) {
      flash('Removed personnel from Delivery Module.');
      fetchOverview(true);
    }
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memberIdentifier.trim()) return;
    const resp = await fetch('/api/v1/modules/delivery/members', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: memberIdentifier.trim(),
        role: memberRole,
        vehicleType: memberRole === 'dispatcher' ? '' : memberVehicleType,
      }),
    });
    const data = await resp.json();
    if (!resp.ok) {
      flash(data.error || 'Could not add team user.');
      return;
    }
    setMemberIdentifier('');
    flash(`Added ${data.member?.displayName || 'user'} (${memberRole}) to Delivery Module!`);
    fetchOverview(true);
  };

  const handleCreateDelivery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerName.trim()) {
      flash('Enter a customer name.');
      return;
    }
    setSubmittingJob(true);
    try {
      let pickupLat: number | null = null;
      let pickupLng: number | null = null;
      let dropoffLat: number | null = null;
      let dropoffLng: number | null = null;

      if (pickupLsd.trim()) {
        const parsed = parseLsdString(pickupLsd.trim());
        if (parsed) {
          const res = lsdToGps(parsed);
          pickupLat = res.center.lat;
          pickupLng = res.center.lng;
        }
      } else if (pickupAddress.trim()) {
        try {
          const gr = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(pickupAddress.trim())}`);
          if (gr.ok) {
            const arr = (await gr.json()) as { lat: string; lon: string }[];
            if (arr[0]) {
              pickupLat = parseFloat(arr[0].lat);
              pickupLng = parseFloat(arr[0].lon);
            }
          }
        } catch { /* ignore */ }
      }
      if (dropoffLsd.trim()) {
        const parsed = parseLsdString(dropoffLsd.trim());
        if (parsed) {
          const res = lsdToGps(parsed);
          dropoffLat = res.center.lat;
          dropoffLng = res.center.lng;
        }
      } else if (dropoffAddress.trim()) {
        try {
          const gr = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(dropoffAddress.trim())}`);
          if (gr.ok) {
            const arr = (await gr.json()) as { lat: string; lon: string }[];
            if (arr[0]) {
              dropoffLat = parseFloat(arr[0].lat);
              dropoffLng = parseFloat(arr[0].lon);
            }
          }
        } catch { /* ignore */ }
      }

      let estKm = 0;
      let estHours = 0;
      if (pickupLat !== null && pickupLng !== null && dropoffLat !== null && dropoffLng !== null) {
        const route = await fetchRoadRoute(pickupLat, pickupLng, dropoffLat, dropoffLng);
        estKm = route.distanceKm;
        estHours = route.durationHours;
      }

      const resp = await fetch('/api/v1/modules/delivery/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: customerName.trim(),
          customerContact: customerContact.trim(),
          pickupAddress: pickupAddress.trim(),
          pickupLsd: pickupLsd.trim().toUpperCase(),
          pickupLat,
          pickupLng,
          dropoffAddress: dropoffAddress.trim(),
          dropoffLsd: dropoffLsd.trim().toUpperCase(),
          dropoffLat,
          dropoffLng,
          itemDescription: itemDescription.trim(),
          notes: notes.trim(),
          requiredBy: requiredBy ? new Date(requiredBy).toISOString() : null,
          placardsRequired,
          placardClasses: placardClasses.trim(),
          sdsSheets,
          assignedUserId: assignedUserId ? Number(assignedUserId) : user?.id,
          flatFee: parseFloat(flatFee) || 0,
          ratePerKm: parseFloat(ratePerKm) || 0,
          ratePerHour: parseFloat(ratePerHour) || 0,
          taxRate: parseFloat(taxRate) || 0,
          trackedKm: estKm,
          trackedHours: estHours,
          ...(jobCommValue.trim() !== '' ? { commissionType: jobCommType, commissionValue: parseFloat(jobCommValue) || 0 } : {}),
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        flash(data.error || 'Could not create delivery.');
        return;
      }
      setCustomerName('');
      setCustomerContact('');
      setPickupAddress('');
      setPickupLsd('');
      setDropoffAddress('');
      setDropoffLsd('');
      setItemDescription('');
      setNotes('');
      setRequiredBy('');
      setPlacardsRequired(false);
      setPlacardClasses('');
      setSdsSheets([]);
      setJobCommValue('');
      setActiveSection('board');
      flash(`Dispatched & saved ${data.invoiceNumber} live to database!`);
      fetchOverview(true);
    } finally {
      setSubmittingJob(false);
    }
  };

  const handleUpdateJob = async (jobId: number, patch: Record<string, unknown>, msg?: string) => {
    const resp = await fetch(`/api/v1/modules/delivery/jobs/${jobId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (resp.ok) {
      if (msg) flash(msg);
      fetchOverview(true);
    }
  };

  const handleDeleteJob = async (jobId: number) => {
    await fetch(`/api/v1/modules/delivery/jobs/${jobId}`, { method: 'DELETE' });
    setDeliveries((prev) => prev.filter((d) => d.id !== jobId));
    flash('Removed delivery job.');
  };

  const handlePrintInvoice = (job: DeliveryJob) => {
    printDetailedDeliveryInvoice(job);
  };

  const handleUploadDeliveryPhotos = async (job: DeliveryJob, files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadingPhotoJobId(job.id);
    try {
      const photos: DeliveryPhotoItem[] = [];
      for (const file of Array.from(files).slice(0, 6)) {
        const dataUrl = await compressImageFileToDataUrl(file);
        photos.push({
          id: `pod-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: file.name || 'Delivery Photo',
          caption: `POD — ${job.invoiceNumber}`,
          dataUrl,
          takenAt: new Date().toISOString(),
          uploadedBy: user?.displayName || user?.email || 'Driver',
          lat: job.assignedLat ?? job.dropoffLat ?? null,
          lng: job.assignedLng ?? job.dropoffLng ?? null,
          lsd: job.assignedLsd || job.dropoffLsd || '',
          includeOnInvoice: true,
        });
      }
      if (photos.length === 0) return;
      const resp = await fetch(`/api/v1/modules/delivery/jobs/${job.id}/photos`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ photos }),
      });
      if (resp.ok) {
        flash(`Sent ${photos.length} delivery ${photos.length === 1 ? 'photo' : 'photos'} live to Main Office Dispatch!`);
        fetchOverview(true);
      } else {
        flash('Could not upload delivery photo.');
      }
    } catch {
      flash('Could not process delivery photo.');
    } finally {
      setUploadingPhotoJobId(null);
    }
  };

  const handleTogglePhotoOnInvoice = (job: DeliveryJob, photoId: string) => {
    const updated = (job.deliveryPhotos || []).map((p) =>
      p.id === photoId ? { ...p, includeOnInvoice: p.includeOnInvoice === false ? true : false } : p
    );
    handleUpdateJob(job.id, { deliveryPhotos: updated }, 'Updated invoice photo selection.');
  };

  const handleRemoveDeliveryPhoto = (job: DeliveryJob, photoId: string) => {
    const updated = (job.deliveryPhotos || []).filter((p) => p.id !== photoId);
    handleUpdateJob(job.id, { deliveryPhotos: updated }, 'Removed delivery photo.');
  };

  const handleSaveMemberCommission = async (memberUserId: number, clear = false) => {
    const draft = memberCommDrafts[memberUserId];
    const resp = await fetch(`/api/v1/modules/delivery/members/${memberUserId}/commission`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        clear
          ? { value: null }
          : { type: draft?.type || 'percent', value: parseFloat(draft?.value || '0') || 0 }
      ),
    });
    if (resp.ok) {
      flash(clear ? 'Reset team member to company default commission.' : 'Saved team member commission rate!');
      fetchOverview(true);
    } else {
      flash('Could not save commission rate.');
    }
  };

  const handleSaveMemberVehicle = async (memberUserId: number, vehicleType: string) => {
    setTeamMembers((prev) => prev.map((m) => (m.userId === memberUserId ? { ...m, vehicleType } : m)));
    const resp = await fetch(`/api/v1/modules/delivery/members/${memberUserId}/vehicle`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ vehicleType }),
    });
    if (resp.ok) {
      flash(vehicleType ? `Updated vehicle type to ${vehicleType}!` : 'Cleared vehicle type.');
      fetchOverview(true);
    } else {
      flash('Could not save vehicle type.');
      fetchOverview(true);
    }
  };

  const openQuoteReviewModal = (job: DeliveryJob) => {
    const toLocalInput = (iso?: string | null) => {
      if (!iso) return '';
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '';
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    };
    const defaultStart = job.deliveryWindowStart || job.scheduledPickupAt || new Date(Date.now() + 3600_000).toISOString();
    const defaultEnd =
      job.deliveryWindowEnd ||
      job.scheduledDropoffAt ||
      new Date(new Date(defaultStart).getTime() + Math.max(2, job.trackedHours || 2) * 3600_000).toISOString();
    setQuoteModalJob(job);
    setQFlatFee(String(job.flatFee ?? 0));
    setQRateKm(String(job.ratePerKm ?? 2.25));
    setQRateHr(String(job.ratePerHour ?? 95));
    setQTaxRate(String(job.taxRate ?? 5));
    setQWinStart(toLocalInput(defaultStart));
    setQWinEnd(toLocalInput(defaultEnd));
    setQNotes(job.quoteNotes || '');
  };

  const handleReleaseQuote = async (targetStatus: 'quoted' | 'approved') => {
    if (!quoteModalJob) return;
    setSavingQuote(true);
    try {
      const resp = await fetch(`/api/v1/modules/delivery/jobs/${quoteModalJob.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          flatFee: parseFloat(qFlatFee) || 0,
          ratePerKm: parseFloat(qRateKm) || 0,
          ratePerHour: parseFloat(qRateHr) || 0,
          taxRate: parseFloat(qTaxRate) || 0,
          deliveryWindowStart: qWinStart ? new Date(qWinStart).toISOString() : null,
          deliveryWindowEnd: qWinEnd ? new Date(qWinEnd).toISOString() : null,
          quoteNotes: qNotes,
          quoteStatus: targetStatus,
        }),
      });
      if (resp.ok) {
        flash(
          targetStatus === 'approved'
            ? `Approved & confirmed delivery window for ${quoteModalJob.invoiceNumber}!`
            : `Quote & delivery window sent to client for ${quoteModalJob.invoiceNumber}!`
        );
        setQuoteModalJob(null);
        fetchOverview(true);
      } else {
        flash('Could not save quote & delivery window.');
      }
    } finally {
      setSavingQuote(false);
    }
  };

  const toLocalDateKey = (input: Date | string) => {
    const d = typeof input === 'string' ? new Date(input) : input;
    if (Number.isNaN(d.getTime())) return '';
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const groupDeliveriesByDay = (list: DeliveryJob[]) => {
    const todayKey = toLocalDateKey(new Date());
    const yesterdayKey = toLocalDateKey(new Date(Date.now() - 86400_000));
    const map = new Map<string, { dayKey: string; label: string; jobs: DeliveryJob[]; total: number; commissionTotal: number }>();
    for (const j of list) {
      const d = new Date(j.createdAt);
      const dayKey = toLocalDateKey(d) || todayKey;
      const comm = Number(j.driverCommission || 0);
      const existing = map.get(dayKey);
      if (existing) {
        existing.jobs.push(j);
        existing.total += j.invoiceTotal;
        existing.commissionTotal += comm;
      } else {
        const pretty = d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
        const prefix = dayKey === todayKey ? 'Today — ' : dayKey === yesterdayKey ? 'Yesterday — ' : '';
        map.set(dayKey, { dayKey, label: `${prefix}${pretty}`, jobs: [j], total: j.invoiceTotal, commissionTotal: comm });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.dayKey.localeCompare(a.dayKey));
  };

  // Monthly pricing calculator
  const includedSeats = planTier === 'fleet_pro' ? 6 : 2;
  const baseMonthly = planTier === 'fleet_pro' ? 149 : 49;
  const extraPerUser = planTier === 'fleet_pro' ? 20 : 25;
  const extraSeats = Math.max(0, seatCount - includedSeats);
  const estimatedMonthlyTotal = baseMonthly + extraSeats * extraPerUser;

  const onlineCount = teamMembers.filter((m) => m.isOnline).length;
  const activeJobsCount = deliveries.filter((d) => ['pending', 'dispatched', 'en_route', 'picked_up'].includes(d.status)).length;
  const totalKm = deliveries.reduce((s, d) => s + d.trackedKm, 0);
  const totalHours = deliveries.reduce((s, d) => s + d.trackedHours, 0);
  const totalRevenue = deliveries.reduce((s, d) => s + d.invoiceTotal, 0);
  const todayLocalKey = toLocalDateKey(new Date());
  const todayDeliveries = deliveries.filter((d) => toLocalDateKey(d.createdAt) === todayLocalKey);
  const todayCommissionTotal = todayDeliveries.reduce((s, d) => s + Number(d.driverCommission || 0), 0);
  const allCommissionTotal = deliveries.reduce((s, d) => s + Number(d.driverCommission || 0), 0);

  const activeBoardDeliveries = deliveries.filter((d) => !d.archived && d.status !== 'canceled');
  const archivedDeliveries = deliveries.filter((d) => Boolean(d.archived) || d.status === 'canceled');

  const filteredDeliveries = activeBoardDeliveries.filter((d) => {
    if (statusFilter === 'active') return ['pending', 'dispatched', 'en_route', 'picked_up'].includes(d.status);
    if (statusFilter === 'delivered') return d.status === 'delivered';
    if (statusFilter === 'invoiced') return d.status === 'invoiced';
    return true;
  });

  const invoicingDeliveries = deliveries.filter((d) => {
    const ps: PaymentStatus = d.paymentStatus || 'unpaid';
    if (paymentFilter !== 'all' && ps !== paymentFilter) return false;
    return true;
  });

  const paidTotal = deliveries
    .filter((d) => d.paymentStatus === 'paid')
    .reduce((s, d) => s + d.invoiceTotal, 0);
  const unpaidTotal = deliveries
    .filter((d) => (d.paymentStatus || 'unpaid') === 'unpaid')
    .reduce((s, d) => s + d.invoiceTotal, 0);
  const delinquentTotal = deliveries
    .filter((d) => d.paymentStatus === 'delinquent')
    .reduce((s, d) => s + d.invoiceTotal, 0);

  const activeDayGroups = groupDeliveriesByDay(filteredDeliveries);
  const archiveDayGroups = groupDeliveriesByDay(archivedDeliveries);
  const invoiceDayGroups = groupDeliveriesByDay(invoicingDeliveries);

  const isSubscriptionOwner = Boolean(subscription && user && (subscription.ownerUserId === user.id || user.isAdmin));
  const isTeamMemberAccess = Boolean(subscription && user && subscription.ownerUserId !== user.id && !user.isAdmin);

  return (
    <div className="space-y-6">
      {toast && (
        <div className="fixed top-4 right-4 z-[900] px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-bold shadow-xl border border-emerald-400/40">
          {toast}
        </div>
      )}

      {/* Module Header Banner — Dispatch sees Full Module Header; Drivers see Clean Driver App Header */}
      {isDispatcher ? (
      <div className="rounded-3xl bg-gradient-to-br from-slate-900 via-[#07334d] to-emerald-950 text-white p-6 shadow-md border border-white/10">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/30 text-emerald-300 text-[11px] font-bold uppercase tracking-wider mb-2">
              <Truck className="w-3.5 h-3.5" />
              Paid Monthly Module • Company Dispatch &amp; Fleet
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
              Delivery &amp; Live Dispatch Module
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 mt-1 max-w-2xl">
              Dispatch deliveries directly to online drivers on their phones, track live GPS kilometres &amp; hours, save every job to your company database, and generate instant invoices with Canadian LSD &amp; address support.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {!user ? (
              <button
                type="button"
                onClick={onOpenAuth}
                className="px-4 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-white text-xs font-extrabold shadow-sm"
              >
                Sign In to Access Module
              </button>
            ) : (
              <>
                {subscription && isDispatcher && (
                  <button
                    type="button"
                    onClick={() => setTeamWizardOpen(true)}
                    className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-sm transition"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    Add Team Wizard
                  </button>
                )}
                {subscription && isDispatcher && (
                  <button
                    type="button"
                    onClick={() => setShowRateCard((v) => !v)}
                    className={`px-3.5 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition ${
                      showRateCard
                        ? 'bg-sky-500 border-sky-400 text-white'
                        : 'bg-white/10 hover:bg-white/20 border-white/20 text-white'
                    }`}
                  >
                    <DollarSign className="w-3.5 h-3.5" />
                    Company Pricing ({companyPricing.distanceUnit === 'mile' ? '/mi' : '/km'})
                  </button>
                )}
                {!isTeamMemberAccess && (
                  <button
                    type="button"
                    onClick={() => setShowPricingSetup((v) => !v)}
                    className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-bold"
                  >
                    {subscription ? `Plan: ${subscription.planTier === 'fleet_pro' ? 'Fleet Pro' : 'Starter'} (${subscription.seatLimit} seats)` : 'Module Pricing & Activate'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => fetchOverview(false)}
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white"
                  title="Refresh live dispatch board"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
              </>
            )}
          </div>
        </div>
      </div>
      ) : (
      <div className="rounded-2xl bg-gradient-to-r from-slate-900 to-sky-900 text-white px-5 py-4 shadow-sm flex items-center justify-between gap-3">
        <div>
          <div className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
            <Truck className="w-3.5 h-3.5" />
            {subscription?.companyName || 'Driver App'} • My Deliveries
          </div>
          <h1 className="text-lg sm:text-xl font-black tracking-tight mt-0.5">
            Daily Commission &amp; Assigned Deliveries
          </h1>
        </div>
        <button
          type="button"
          onClick={() => fetchOverview(false)}
          className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white shrink-0"
          title="Refresh my deliveries"
        >
          <RefreshCw className="w-4 h-4" />
        </button>
      </div>
      )}

      {/* Active Plan Status Strip — shown for Dispatchers/Owners only (hidden for Driver team members!) */}
      {user && !loading && isDispatcher && (
        <div
          className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs ${
            subscription
              ? 'bg-emerald-50/70 border-emerald-200'
              : 'bg-amber-50/70 border-amber-200'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <span
              className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold uppercase tracking-wider shrink-0 ${
                subscription
                  ? 'bg-emerald-600 text-white'
                  : 'bg-amber-500 text-white'
              }`}
            >
              {subscription ? (isTeamMemberAccess ? 'Team Member' : 'Active Plan') : 'Inactive'}
            </span>
            <div className="min-w-0">
              {subscription ? (
                <>
                  <div className="text-sm font-extrabold text-slate-900 truncate">
                    {isTeamMemberAccess
                      ? `Team Access — ${subscription.companyName}`
                      : `${subscription.planTier === 'fleet_pro' ? 'Fleet Pro Bundle' : 'Starter Company Dispatch'} — ${subscription.companyName}`}
                  </div>
                  <div className="text-xs text-slate-600 font-mono">
                    {isTeamMemberAccess
                      ? 'Active via your company / team — no personal activation required'
                      : `${teamMembers.length} / ${subscription.seatLimit} seats used • Base $${subscription.basePriceMonthly}/mo + $${subscription.perUserPrice}/extra user`}
                  </div>
                </>
              ) : (
                <>
                  <div className="text-sm font-extrabold text-slate-900">
                    No Active Delivery Plan Yet
                  </div>
                  <div className="text-xs text-slate-600">
                    Choose a monthly plan below and click <strong>Activate Module</strong> to unlock Delivery &amp; Hotshot personnel dispatch.
                  </div>
                </>
              )}
            </div>
          </div>
          {subscription && isSubscriptionOwner && (
            <div className="flex items-center gap-3 shrink-0">
              <div className="text-right">
                <div className="text-[10px] font-bold uppercase text-emerald-700">Current Monthly</div>
                <div className="text-lg font-black font-mono text-slate-900">
                  $
                  {subscription.basePriceMonthly +
                    Math.max(
                      0,
                      subscription.seatLimit - (subscription.planTier === 'fleet_pro' ? 6 : 2)
                    ) *
                      subscription.perUserPrice}
                  /mo
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowPricingSetup((v) => !v)}
                className="px-3 py-1.5 rounded-xl bg-white border border-emerald-300 hover:bg-emerald-50 text-emerald-800 text-xs font-bold"
              >
                {showPricingSetup ? 'Hide Plan' : 'Change Plan'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Company Pricing & Rate Card Area (Per KM / Per Mile, Surcharges, Custom Pricing, Active/Off Toggles) */}
      {user && subscription && showRateCard && (
        <CompanyPricingPanel
          initialConfig={companyPricing}
          companyName={subscription.companyName}
          onSaved={(next) => {
            setCompanyPricing(next);
            setFlatFee(String(next.flatFeeActive ? next.flatFee : 0));
            const effKmRate = next.distanceRateActive
              ? next.distanceUnit === 'mile'
                ? Math.round(next.distanceRate * 0.621371 * 100) / 100
                : next.distanceRate
              : 0;
            setRatePerKm(String(effKmRate));
            setRatePerHour(String(next.hourlyRateActive ? next.hourlyRate : 0));
            setTaxRate(String(next.taxRateActive ? next.taxRate : 0));
            flash('Saved Company Pricing & Rate Card!');
          }}
        />
      )}

      {/* Pricing & Company Subscription Configurator (shown when not yet subscribed OR when user clicks Pricing) */}
      {!loading && (!hasAccess || showPricingSetup) && (
        <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">
                Monthly Company Pricing — Delivery &amp; Dispatch Module
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Market-benchmarked below Detrack ($29–$39/driver/mo), Routific ($150/mo) &amp; Onfleet ($619/mo) — and includes Canadian LSD, live map &amp; invoicing.
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold shrink-0">
              <ShieldCheck className="w-4 h-4" />
              Cancel Anytime • Live Cloud DB
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <button
              type="button"
              onClick={() => {
                setPlanTier('starter');
                if (seatCount < 2) setSeatCount(2);
              }}
              className={`text-left p-4 rounded-2xl border-2 transition ${
                planTier === 'starter'
                  ? 'border-sky-600 bg-sky-50/60'
                  : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-extrabold text-slate-900">Starter Company Dispatch</span>
                <span className="text-lg font-black text-sky-700 font-mono">$49/mo</span>
              </div>
              <p className="text-xs text-slate-600 mt-1">
                Includes <strong>2 users</strong> (1 Dispatcher + 1 Driver). Add extra drivers or dispatchers for <strong>$25 / user / month</strong>.
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setPlanTier('fleet_pro');
                if (seatCount < 6) setSeatCount(6);
              }}
              className={`text-left p-4 rounded-2xl border-2 transition ${
                planTier === 'fleet_pro'
                  ? 'border-emerald-600 bg-emerald-50/60'
                  : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-extrabold text-slate-900">Fleet Pro Bundle</span>
                <span className="text-lg font-black text-emerald-700 font-mono">$149/mo</span>
              </div>
              <p className="text-xs text-slate-600 mt-1">
                Includes <strong>6 users</strong> (Dispatchers + Drivers). Extra seats only <strong>$20 / user / month</strong>. Unlimited deliveries &amp; invoices.
              </p>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end bg-slate-50 p-4 rounded-xl border border-slate-200">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">Company / Fleet Name</label>
              <input
                type="text"
                value={companyNameInput}
                onChange={(e) => setCompanyNameInput(e.target.value)}
                placeholder="e.g. Sarg Logistics Ltd."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Total Monthly Users ({seatCount} seats)
              </label>
              <input
                type="number"
                min={includedSeats}
                max={200}
                value={seatCount}
                onChange={(e) => setSeatCount(Math.max(includedSeats, parseInt(e.target.value, 10) || includedSeats))}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono font-bold"
              />
            </div>
            <div className="flex items-center justify-between sm:justify-end gap-3">
              <div className="text-right">
                <div className="text-[10px] font-bold uppercase text-slate-500">Monthly Total</div>
                <div className="text-xl font-black text-slate-900 font-mono">${estimatedMonthlyTotal}/mo</div>
              </div>
              {user ? (
                <button
                  type="button"
                  onClick={handleActivateModule}
                  className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold shadow-sm"
                >
                  {subscription ? 'Update Plan' : 'Activate Module'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-extrabold"
                >
                  Sign In
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Main Live Delivery Workspace (for subscribed companies, members & admins) */}
      {user && hasAccess && (
        <>
          {/* Live KPI Row — Dispatch sees Company Totals; Drivers see Uber/Instacart-style Daily Commission & Deliveries */}
          {isDispatcher ? (
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="rounded-2xl bg-white border border-slate-200 p-3.5 shadow-xs">
                <div className="text-[10px] font-bold uppercase text-slate-500 flex items-center gap-1">
                  <Users className="w-3.5 h-3.5 text-emerald-600" /> Online Drivers
                </div>
                <div className="text-2xl font-black text-emerald-600 font-mono mt-1">{onlineCount}</div>
                <div className="text-[10px] text-slate-400">of {teamMembers.length} team users</div>
              </div>
              <div className="rounded-2xl bg-white border border-slate-200 p-3.5 shadow-xs">
                <div className="text-[10px] font-bold uppercase text-slate-500 flex items-center gap-1">
                  <Truck className="w-3.5 h-3.5 text-sky-600" /> Active Dispatches
                </div>
                <div className="text-2xl font-black text-sky-700 font-mono mt-1">{activeJobsCount}</div>
                <div className="text-[10px] text-slate-400">{deliveries.length} total jobs</div>
              </div>
              <div className="rounded-2xl bg-white border border-slate-200 p-3.5 shadow-xs">
                <div className="text-[10px] font-bold uppercase text-slate-500 flex items-center gap-1">
                  <Route className="w-3.5 h-3.5 text-indigo-600" /> Live KM Tracked
                </div>
                <div className="text-2xl font-black text-indigo-700 font-mono mt-1">{totalKm.toFixed(1)}</div>
                <div className="text-[10px] text-slate-400">kilometres logged</div>
              </div>
              <div className="rounded-2xl bg-white border border-slate-200 p-3.5 shadow-xs">
                <div className="text-[10px] font-bold uppercase text-slate-500 flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-amber-600" /> Hours Logged
                </div>
                <div className="text-2xl font-black text-amber-700 font-mono mt-1">{totalHours.toFixed(2)}</div>
                <div className="text-[10px] text-slate-400">billable field hrs</div>
              </div>
              <div className="col-span-2 lg:col-span-1 rounded-2xl bg-slate-900 text-white p-3.5 shadow-xs">
                <div className="text-[10px] font-bold uppercase text-emerald-300 flex items-center gap-1">
                  <DollarSign className="w-3.5 h-3.5" /> Total Invoiced
                </div>
                <div className="text-2xl font-black font-mono mt-1">${totalRevenue.toFixed(2)}</div>
                <div className="text-[10px] text-slate-400">
                  driver comm: ${allCommissionTotal.toFixed(2)}
                </div>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="col-span-2 lg:col-span-1 rounded-2xl bg-gradient-to-br from-emerald-600 to-emerald-700 text-white p-4 shadow-sm">
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-100 flex items-center gap-1">
                  <DollarSign className="w-3.5 h-3.5" /> Today&apos;s Commission
                </div>
                <div className="text-3xl font-black font-mono mt-1">${todayCommissionTotal.toFixed(2)}</div>
                <div className="text-[11px] text-emerald-100 mt-0.5">
                  {todayDeliveries.length} {todayDeliveries.length === 1 ? 'delivery' : 'deliveries'} today • {myRole}
                </div>
              </div>
              <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-xs">
                <div className="text-[10px] font-bold uppercase text-slate-500 flex items-center gap-1">
                  <Truck className="w-3.5 h-3.5 text-sky-600" /> Active Assigned
                </div>
                <div className="text-2xl font-black text-sky-700 font-mono mt-1">{activeJobsCount}</div>
                <div className="text-[10px] text-slate-400">{deliveries.length} total assigned</div>
              </div>
              <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-xs">
                <div className="text-[10px] font-bold uppercase text-slate-500 flex items-center gap-1">
                  <DollarSign className="w-3.5 h-3.5 text-emerald-600" /> Total Earned
                </div>
                <div className="text-2xl font-black text-emerald-700 font-mono mt-1">${allCommissionTotal.toFixed(2)}</div>
                <div className="text-[10px] text-slate-400">all-time commission</div>
              </div>
              <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-xs">
                <div className="text-[10px] font-bold uppercase text-slate-500 flex items-center gap-1">
                  <Route className="w-3.5 h-3.5 text-indigo-600" /> Distance &amp; Time
                </div>
                <div className="text-2xl font-black text-indigo-700 font-mono mt-1">{totalKm.toFixed(1)} km</div>
                <div className="text-[10px] text-slate-400">{totalHours.toFixed(2)} hrs logged</div>
              </div>
            </div>
          )}

          {/* Dedicated Section Switcher (Dispatch sees all 5 tabs; Drivers see My Deliveries & Archive only!) */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-white p-1.5 rounded-2xl border border-slate-200 shadow-2xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setActiveSection('board')}
                className={`px-3.5 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 transition ${
                  activeSection === 'board'
                    ? 'bg-sky-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                {isDispatcher ? `Active (${activeBoardDeliveries.length})` : `My Deliveries & Earnings (${activeBoardDeliveries.length})`}
              </button>
              <button
                type="button"
                onClick={() => setActiveSection('archive')}
                className={`px-3.5 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 transition ${
                  activeSection === 'archive'
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Archive className="w-3.5 h-3.5" />
                Archive ({archivedDeliveries.length})
              </button>
              {isDispatcher && (
                <>
                  <button
                    type="button"
                    onClick={() => setActiveSection('invoicing')}
                    className={`px-3.5 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 transition ${
                      activeSection === 'invoicing'
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <DollarSign className="w-3.5 h-3.5" />
                    Invoicing &amp; Payments
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveSection('add_delivery')}
                    className={`px-3.5 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 transition ${
                      activeSection === 'add_delivery'
                        ? 'bg-sky-600 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Delivery
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveSection('personnel')}
                    className={`px-3.5 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 transition ${
                      activeSection === 'personnel'
                        ? 'bg-sky-600 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    Personnel ({teamMembers.length})
                  </button>
                </>
              )}
            </div>
          </div>

          {/* SECTION 1: Dedicated Add Delivery & Live Dispatch Page */}
          {activeSection === 'add_delivery' && (
            <div className="max-w-3xl mx-auto">
              <form
                onSubmit={handleCreateDelivery}
                className="rounded-2xl bg-white border border-slate-200 p-5 sm:p-6 shadow-sm space-y-4"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                      <Plus className="w-4 h-4 text-sky-600" />
                      Quick Dispatch (4 Fields)
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Rates &amp; vehicle auto-fill from your company settings. Open More Options for TDG, Required By, or custom rates.
                    </p>
                  </div>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                    Saves Live to DB
                  </span>
                </div>

                {/* 4 Essential Quick-Dispatch Fields */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">1. Customer / Client *</label>
                    <input
                      type="text"
                      required
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="e.g. Keyera Energy"
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">2. Assign Driver</label>
                    <select
                      value={assignedUserId}
                      onChange={(e) => setAssignedUserId(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
                    >
                      <option value="">Assign to Myself ({user.displayName})</option>
                      {teamMembers.map((m) => (
                        <option key={m.userId} value={m.userId}>
                          {m.isOnline ? '● ONLINE — ' : '○ Offline — '}
                          {m.displayName} ({m.role}{m.vehicleType ? ` · ${m.vehicleType}` : ''})
                          {m.lsd ? ` · ${m.lsd}` : ''}
                          {m.speedKmh > 0 ? ` · ${m.speedKmh} km/h` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">3. Pickup (Address or LSD)</label>
                    <input
                      type="text"
                      value={pickupAddress}
                      onChange={(e) => {
                        const v = e.target.value;
                        setPickupAddress(v);
                        if (parseLsdString(v.trim())) setPickupLsd(v.trim().toUpperCase());
                      }}
                      placeholder="Edmonton Yard or 8-5-53-24-W4"
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">4. Dropoff (Address or LSD)</label>
                    <input
                      type="text"
                      value={dropoffAddress}
                      onChange={(e) => {
                        const v = e.target.value;
                        setDropoffAddress(v);
                        if (parseLsdString(v.trim())) setDropoffLsd(v.trim().toUpperCase());
                      }}
                      placeholder="Lease Site / Plant or 11-18-53-23-W4"
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                </div>

                {/* Auto-Rate Pill + Collapsible More Options Toggle */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowMoreDispatchOptions((v) => !v)}
                    className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 text-xs font-extrabold flex items-center gap-1.5 transition"
                  >
                    <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showMoreDispatchOptions ? 'rotate-180' : ''}`} />
                    {showMoreDispatchOptions ? 'Hide More Options' : 'More Options (Load, Required By, TDG/SDS, Custom Rates)'}
                    {(placardsRequired || requiredBy || itemDescription || jobCommValue) && (
                      <span className="w-2 h-2 rounded-full bg-sky-600" />
                    )}
                  </button>
                  <span className="text-[11px] font-mono text-slate-500">
                    Auto-Rates: ${ratePerKm}/km • ${ratePerHour}/hr • {taxRate}% tax
                  </span>
                </div>

                {showMoreDispatchOptions && (
                  <div className="space-y-3.5 pt-3 border-t border-slate-200">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">Contact / Phone</label>
                        <input
                          type="text"
                          value={customerContact}
                          onChange={(e) => setCustomerContact(e.target.value)}
                          placeholder="780-555-0199"
                          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">Pickup LSD (override)</label>
                        <input
                          type="text"
                          value={pickupLsd}
                          onChange={(e) => setPickupLsd(e.target.value)}
                          placeholder="8-5-53-24-W4"
                          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">Dropoff LSD (override)</label>
                        <input
                          type="text"
                          value={dropoffLsd}
                          onChange={(e) => setDropoffLsd(e.target.value)}
                          placeholder="11-18-53-23-W4"
                          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">Load / Delivery Description</label>
                        <input
                          type="text"
                          value={itemDescription}
                          onChange={(e) => setItemDescription(e.target.value)}
                          placeholder="e.g. 4x Valve Assemblies + Pipe Fittings"
                          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">Delivery Required By (Date &amp; Time)</label>
                        <input
                          type="datetime-local"
                          value={requiredBy}
                          onChange={(e) => setRequiredBy(e.target.value)}
                          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                        />
                      </div>
                    </div>

                    {/* TDG Placards Required & SDS Sheets */}
                    <HazmatSdsSection
                      placardsRequired={placardsRequired}
                      onPlacardsRequiredChange={setPlacardsRequired}
                      placardClasses={placardClasses}
                      onPlacardClassesChange={setPlacardClasses}
                      sdsSheets={sdsSheets}
                      onSdsSheetsChange={setSdsSheets}
                    />

                    {/* Invoicing Rates */}
                    <div className="grid grid-cols-4 gap-2 bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500">Flat $</label>
                        <input
                          type="number"
                          step="0.01"
                          value={flatFee}
                          onChange={(e) => setFlatFee(e.target.value)}
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500">$/km</label>
                        <input
                          type="number"
                          step="0.05"
                          value={ratePerKm}
                          onChange={(e) => setRatePerKm(e.target.value)}
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500">$/hr</label>
                        <input
                          type="number"
                          step="1"
                          value={ratePerHour}
                          onChange={(e) => setRatePerHour(e.target.value)}
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500">Tax %</label>
                        <input
                          type="number"
                          step="0.5"
                          value={taxRate}
                          onChange={(e) => setTaxRate(e.target.value)}
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-mono"
                        />
                      </div>
                    </div>

                    {/* Optional Per-Delivery Driver Commission Override */}
                    <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-3 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-extrabold text-emerald-950">
                          Driver Commission Override (Optional)
                        </span>
                        <span className="text-[10px] text-emerald-700">
                          Leave blank to auto-use Customer / Team Member / Company rate
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <select
                          value={jobCommType}
                          onChange={(e) => setJobCommType(e.target.value === 'flat' ? 'flat' : 'percent')}
                          className="rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-xs font-semibold"
                        >
                          <option value="percent">% of Delivery</option>
                          <option value="flat">Flat $ Payout</option>
                        </select>
                        <input
                          type="number"
                          step="1"
                          min="0"
                          value={jobCommValue}
                          onChange={(e) => setJobCommValue(e.target.value)}
                          placeholder="Auto (Customer / Member / Default)"
                          className="flex-1 rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-xs font-mono"
                        />
                      </div>
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submittingJob}
                  className="w-full py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-extrabold shadow-sm flex items-center justify-center gap-2 transition"
                >
                  <Truck className="w-4 h-4" />
                  {submittingJob ? 'Dispatching...' : 'Save & Live Dispatch Delivery'}
                </button>
              </form>
            </div>
          )}

          {/* SECTION 2: Dedicated Add Delivery & Hotshot Personnel Page */}
          {activeSection === 'personnel' && (
            <div className="max-w-4xl mx-auto">
              <div
                ref={personnelPanelRef}
                className="rounded-2xl bg-white border border-slate-200 p-5 sm:p-6 shadow-sm space-y-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                      <UserPlus className="w-4 h-4 text-sky-600" />
                      Add Delivery &amp; Hotshot Personnel ({teamMembers.length})
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Add drivers, hotshot operators, or dispatchers by their account email or UUID.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTeamWizardOpen(true)}
                    className="px-3 py-1.5 rounded-xl bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-700 text-[11px] font-extrabold shrink-0 flex items-center gap-1 transition"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    Open Wizard
                  </button>
                </div>
                <form onSubmit={handleAddMember} className="flex flex-wrap sm:flex-nowrap gap-1.5">
                  <input
                    type="text"
                    value={memberIdentifier}
                    onChange={(e) => setMemberIdentifier(e.target.value)}
                    placeholder="Personnel email or Account UUID..."
                    className="flex-1 min-w-0 rounded-xl border border-slate-200 px-3 py-2 text-xs"
                  />
                  <select
                    value={memberRole}
                    onChange={(e) => setMemberRole(e.target.value as 'driver' | 'hotshot' | 'dispatcher')}
                    className="rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold"
                  >
                    <option value="driver">Delivery Driver</option>
                    <option value="hotshot">Hotshot Personnel</option>
                    <option value="dispatcher">Dispatcher</option>
                  </select>
                  {memberRole !== 'dispatcher' && (
                    <select
                      value={memberVehicleType}
                      onChange={(e) => setMemberVehicleType(e.target.value)}
                      className="rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold"
                    >
                      <option value="">Vehicle type...</option>
                      {DELIVERY_VEHICLE_TYPES.map((vt) => (
                        <option key={vt} value={vt}>
                          {vt}
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="submit"
                    className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-extrabold shrink-0"
                  >
                    + Add
                  </button>
                </form>

                <div className="space-y-2 max-h-[520px] overflow-y-auto">
                  {teamMembers.map((m) => {
                    const draft = memberCommDrafts[m.userId] || {
                      type: (m.commissionType === 'flat' ? 'flat' : 'percent') as 'percent' | 'flat',
                      value: m.commissionValue !== null && m.commissionValue !== undefined ? String(m.commissionValue) : '',
                    };
                    return (
                    <div
                      key={m.userId}
                      className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 flex items-center gap-1.5 truncate">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              m.isOnline ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
                            }`}
                          />
                          <span className="truncate">{m.displayName}</span>
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded font-bold uppercase ${
                              m.role === 'hotshot'
                                ? 'bg-rose-100 text-rose-800'
                                : m.role === 'dispatcher'
                                  ? 'bg-sky-100 text-sky-800'
                                  : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {m.role === 'hotshot' ? 'Hotshot' : m.role}
                          </span>
                          {m.vehicleType && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-50 border border-sky-200 text-sky-800 font-bold">
                              {m.vehicleType}
                            </span>
                          )}
                          {m.commissionValue !== null && m.commissionValue !== undefined && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-extrabold">
                              {m.commissionType === 'flat' ? `$${m.commissionValue} flat` : `${m.commissionValue}% comm`}
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono truncate">
                          {m.isOnline ? 'ONLINE' : 'Offline'}
                          {m.speedKmh > 0 ? ` • ${m.speedKmh} km/h` : ''}
                          {m.lsd ? ` • ${m.lsd}` : ''}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {/* Dispatcher Per-Team-Member Vehicle Type Selector */}
                        {isDispatcher && (
                          <select
                            value={m.vehicleType || ''}
                            onChange={(e) => handleSaveMemberVehicle(m.userId, e.target.value)}
                            className="rounded-lg border border-sky-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700"
                            title="Driver vehicle type"
                          >
                            <option value="">Vehicle: Unset</option>
                            {DELIVERY_VEHICLE_TYPES.map((vt) => (
                              <option key={vt} value={vt}>
                                {vt}
                              </option>
                            ))}
                          </select>
                        )}
                        {/* Dispatcher Per-Team-Member Commission Editor */}
                        {isDispatcher && (
                          <div className="flex items-center gap-1 bg-white border border-emerald-200 rounded-lg p-1">
                            <select
                              value={draft.type}
                              onChange={(e) =>
                                setMemberCommDrafts((p) => ({
                                  ...p,
                                  [m.userId]: { ...draft, type: e.target.value === 'flat' ? 'flat' : 'percent' },
                                }))
                              }
                              className="rounded bg-slate-50 px-1.5 py-0.5 text-[10px] font-bold text-slate-700"
                            >
                              <option value="percent">%</option>
                              <option value="flat">$</option>
                            </select>
                            <input
                              type="number"
                              step="1"
                              min="0"
                              value={draft.value}
                              onChange={(e) =>
                                setMemberCommDrafts((p) => ({
                                  ...p,
                                  [m.userId]: { ...draft, value: e.target.value },
                                }))
                              }
                              placeholder={`${companyPricing.driverCommissionValue ?? 30}`}
                              className="w-14 rounded border border-slate-200 px-1.5 py-0.5 text-[11px] font-mono text-right"
                              title="Driver commission rate"
                            />
                            <button
                              type="button"
                              onClick={() => handleSaveMemberCommission(m.userId, false)}
                              className="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-extrabold"
                            >
                              Set
                            </button>
                            {m.vehicleType && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-50 border border-sky-200 text-sky-800 font-bold">
                              {m.vehicleType}
                            </span>
                          )}
                          {m.commissionValue !== null && m.commissionValue !== undefined && (
                              <button
                                type="button"
                                onClick={() => handleSaveMemberCommission(m.userId, true)}
                                className="px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-600 text-[10px] font-bold"
                                title="Reset to company default"
                              >
                                Reset
                              </button>
                            )}
                          </div>
                        )}
                        {m.lat !== null && m.lng !== null && (
                          <button
                            type="button"
                            onClick={() => onLocatePointOnMap(m.lat!, m.lng!, `${m.displayName} (${m.role})`, m.lsd)}
                            className="px-2.5 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 font-bold text-[11px]"
                          >
                            Map
                          </button>
                        )}
                        {!m.isSelf && (
                          <button
                            type="button"
                            onClick={() => handleRemoveMember(m.userId)}
                            className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                            title="Remove personnel"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* SECTION 3: Full-Page Daily Slideouts (Active Deliveries, Archive & Invoicing/Payments) */}
          {(activeSection === 'board' || activeSection === 'archive' || activeSection === 'invoicing') && (() => {
            const currentGroups =
              activeSection === 'archive'
                ? archiveDayGroups
                : activeSection === 'invoicing'
                  ? invoiceDayGroups
                  : activeDayGroups;

            return (
            <div className="space-y-4">
              {activeSection === 'invoicing' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4">
                    <div className="text-[10px] font-extrabold uppercase text-emerald-700">Paid Invoices</div>
                    <div className="text-2xl font-black font-mono text-emerald-800 mt-1">${paidTotal.toFixed(2)}</div>
                  </div>
                  <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4">
                    <div className="text-[10px] font-extrabold uppercase text-amber-700">Not Paid / Outstanding</div>
                    <div className="text-2xl font-black font-mono text-amber-800 mt-1">${unpaidTotal.toFixed(2)}</div>
                  </div>
                  <div className="rounded-2xl bg-rose-50 border border-rose-200 p-4">
                    <div className="text-[10px] font-extrabold uppercase text-rose-700">Delinquent / Past Due</div>
                    <div className="text-2xl font-black font-mono text-rose-800 mt-1">${delinquentTotal.toFixed(2)}</div>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  {activeSection === 'archive' ? (
                    <>
                      <Archive className="w-4 h-4 text-slate-700" />
                      Archived Deliveries (Daily Slideouts)
                    </>
                  ) : activeSection === 'invoicing' ? (
                    <>
                      <DollarSign className="w-4 h-4 text-emerald-600" />
                      Invoicing &amp; Payment Status (Daily Slideouts)
                    </>
                  ) : (
                    <>
                      <FileText className="w-4 h-4 text-sky-600" />
                      Active Deliveries &amp; Dispatch Board (Daily Slideouts)
                    </>
                  )}
                </h3>
                <div className="flex flex-wrap items-center gap-2">
                  {activeSection === 'board' && (
                    <>
                      {isDispatcher && (
                        <button
                          type="button"
                          onClick={() => setActiveSection('add_delivery')}
                          className="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-extrabold flex items-center gap-1 shadow-xs"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          New Delivery
                        </button>
                      )}
                      <div className="flex items-center gap-1 bg-white p-1 rounded-xl border border-slate-200 text-xs">
                        {(isDispatcher ? (['all', 'active', 'delivered', 'invoiced'] as const) : (['all', 'active', 'delivered'] as const)).map((f) => (
                          <button
                            key={f}
                            type="button"
                            onClick={() => setStatusFilter(f)}
                            className={`px-2.5 py-1 rounded-lg font-bold capitalize transition ${
                              statusFilter === f ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                            }`}
                          >
                            {f}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                  {activeSection === 'invoicing' && (
                    <div className="flex items-center gap-1 bg-white p-1 rounded-xl border border-slate-200 text-xs">
                      {([
                        { id: 'all', label: 'All' },
                        { id: 'unpaid', label: 'Not Paid' },
                        { id: 'paid', label: 'Paid' },
                        { id: 'delinquent', label: 'Delinquent' },
                      ] as const).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setPaymentFilter(f.id)}
                          className={`px-2.5 py-1 rounded-lg font-bold transition ${
                            paymentFilter === f.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {loading ? (
                <div className="p-8 rounded-2xl bg-white border border-slate-200 text-center text-xs text-slate-500">
                  Loading live deliveries...
                </div>
              ) : currentGroups.length === 0 ? (
                <div className="p-10 rounded-2xl bg-white border border-dashed border-slate-300 text-center text-sm text-slate-500">
                  {activeSection === 'archive'
                    ? 'No archived deliveries yet. Click Archive on any completed job to move it here.'
                    : 'No deliveries match this view yet.'}
                </div>
              ) : (
                <div className="space-y-3">
                  {currentGroups.map((dayGroup, idx) => {
                    const isDayOpen = openDays[dayGroup.dayKey] !== undefined ? openDays[dayGroup.dayKey] : idx === 0;
                    return (
                      <div key={dayGroup.dayKey} className="rounded-2xl border border-slate-200 bg-slate-50/60 overflow-hidden shadow-2xs">
                        {/* Daily Slideout Header */}
                        <button
                          type="button"
                          onClick={() => setOpenDays((prev) => ({ ...prev, [dayGroup.dayKey]: !isDayOpen }))}
                          className="w-full px-4 py-3 bg-white hover:bg-sky-50/50 flex flex-wrap items-center justify-between gap-2 text-left transition"
                        >
                          <div className="flex items-center gap-2.5">
                            <Calendar className="w-4 h-4 text-sky-600 shrink-0" />
                            <span className="text-sm font-extrabold text-slate-900">{dayGroup.label}</span>
                            <span className="px-2 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-sky-800 text-[10px] font-extrabold">
                              {dayGroup.jobs.length} {dayGroup.jobs.length === 1 ? 'delivery' : 'deliveries'}
                            </span>
                          </div>
                          <div className="flex items-center gap-3">
                            {isDispatcher ? (
                              <div className="text-right">
                                <span className="font-mono text-xs font-extrabold text-slate-800">
                                  ${dayGroup.total.toFixed(2)}
                                </span>
                                <span className="ml-2 font-mono text-[10px] font-bold text-emerald-700">
                                  (Comm: ${dayGroup.commissionTotal.toFixed(2)})
                                </span>
                              </div>
                            ) : (
                              <span className="font-mono text-xs font-black text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full">
                                +${dayGroup.commissionTotal.toFixed(2)} earned
                              </span>
                            )}
                            <ChevronDown
                              className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${
                                isDayOpen ? 'rotate-0' : '-rotate-90'
                              }`}
                            />
                          </div>
                        </button>

                        {isDayOpen && (
                          <div className="p-3 space-y-3 border-t border-slate-200/80">
                            {dayGroup.jobs.map((job) => {
                    const isTrackingThis = trackingJobId === job.id;
                    const photos = job.deliveryPhotos || [];
                    const statusBadge =
                      job.status === 'invoiced'
                        ? 'bg-emerald-100 text-emerald-800'
                        : job.status === 'delivered'
                          ? 'bg-teal-100 text-teal-800'
                          : job.status === 'en_route'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-sky-100 text-sky-800';

                    return (
                      <div
                        key={job.id}
                        className={`rounded-2xl bg-white border p-4 shadow-xs space-y-3 ${
                          isTrackingThis ? 'border-emerald-500 ring-2 ring-emerald-200' : 'border-slate-200'
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-mono text-xs font-extrabold text-sky-700">
                                {job.invoiceNumber}
                              </span>
                              <span className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full ${statusBadge}`}>
                                {job.status.replace('_', ' ')}
                              </span>
                              {isDispatcher && <PaymentStatusBadge status={job.paymentStatus} />}
                              {isDispatcher && job.invoiceSentAt && (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200">
                                  Sent {new Date(job.invoiceSentAt).toLocaleDateString()}
                                </span>
                              )}
                              {job.driverAckAt && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
                                  <CheckCircle2 className="w-3 h-3" />
                                  Driver Accepted · {new Date(job.driverAckAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                </span>
                              )}
                              {job.pickedUpAt && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 border border-sky-200">
                                  <CheckCircle2 className="w-3 h-3" />
                                  Picked Up · {new Date(job.pickedUpAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                </span>
                              )}
                              {job.requiredBy && (() => {
                                const dueMs = new Date(job.requiredBy).getTime();
                                const overdue =
                                  !Number.isNaN(dueMs) &&
                                  dueMs < Date.now() &&
                                  !['delivered', 'invoiced', 'canceled'].includes(job.status);
                                return (
                                  <span
                                    className={`inline-flex items-center gap-1 text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${
                                      overdue
                                        ? 'bg-rose-100 text-rose-800 border-rose-300'
                                        : 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                    }`}
                                  >
                                    <Clock className="w-3 h-3" />
                                    {overdue ? 'OVERDUE · ' : 'Required By: '}
                                    {new Date(job.requiredBy).toLocaleString([], {
                                      month: 'short',
                                      day: 'numeric',
                                      hour: '2-digit',
                                      minute: '2-digit',
                                    })}
                                  </span>
                                );
                              })()}
                              {!job.driverAckAt && job.assignedUserId && job.status === 'dispatched' && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200">
                                  <Clock className="w-3 h-3" />
                                  Awaiting Driver Approval
                                </span>
                              )}
                              {isTrackingThis && (
                                <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-600 text-white animate-pulse">
                                  GPS KM &amp; HRS LIVE
                                </span>
                              )}
                              {job.requestedVehicleType && (
                                <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                                  Req Vehicle: {job.requestedVehicleType}
                                </span>
                              )}
                              {isDispatcher && job.quoteStatus === 'pending_dispatch' && (
                                <button
                                  type="button"
                                  onClick={() => openQuoteReviewModal(job)}
                                  className="text-[10px] font-black px-2.5 py-0.5 rounded-full bg-amber-500 hover:bg-amber-600 text-slate-950 shadow-2xs"
                                >
                                  Review &amp; Release Client Quote →
                                </button>
                              )}
                              {isDispatcher && job.quoteStatus === 'quoted' && (
                                <button
                                  type="button"
                                  onClick={() => openQuoteReviewModal(job)}
                                  className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 border border-sky-300"
                                >
                                  Quote Sent · Edit Window
                                </button>
                              )}
                              {isDispatcher && job.quoteStatus === 'approved' && (
                                <button
                                  type="button"
                                  onClick={() => openQuoteReviewModal(job)}
                                  className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 hover:bg-sky-50 text-slate-600 hover:text-sky-700 border border-slate-200"
                                >
                                  {job.deliveryWindowStart ? 'Edit Delivery Window' : '+ Set Delivery Window'}
                                </button>
                              )}
                            </div>
                            <div className="text-sm font-extrabold text-slate-900 mt-0.5">
                              {job.customerName}
                              {job.customerContact && (
                                <span className="text-xs font-normal text-slate-500 ml-2">
                                  {job.customerContact}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="text-right">
                            {isDispatcher ? (
                              <>
                                <div className="text-lg font-black font-mono text-slate-900">
                                  ${job.invoiceTotal.toFixed(2)}
                                </div>
                                <div className="text-[10px] text-slate-500 font-mono">
                                  {job.trackedKm.toFixed(2)} km • {job.trackedHours.toFixed(2)} hrs
                                </div>
                                <div className="mt-1 flex items-center justify-end gap-1.5">
                                  <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 font-mono">
                                    Driver Comm: ${(job.driverCommission || 0).toFixed(2)}
                                    {job.commissionSource ? ` (${job.commissionType === 'flat' ? `$${job.commissionValue}` : `${job.commissionValue}%`} · ${job.commissionSource})` : ''}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingJobCommId(editingJobCommId === job.id ? null : job.id);
                                      setEditJobCommType(job.commissionOverrideType || job.commissionType || 'percent');
                                      setEditJobCommVal(
                                        job.commissionOverrideValue !== null && job.commissionOverrideValue !== undefined
                                          ? String(job.commissionOverrideValue)
                                          : String(job.commissionValue ?? '')
                                      );
                                    }}
                                    className="text-[10px] font-bold text-sky-700 hover:underline"
                                  >
                                    Edit
                                  </button>
                                </div>
                              </>
                            ) : (
                              <>
                                <div className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-700">
                                  Your Commission
                                </div>
                                <div className="text-xl font-black font-mono text-emerald-700">
                                  ${(job.driverCommission || 0).toFixed(2)}
                                </div>
                                <div className="text-[10px] text-slate-500 font-mono">
                                  {job.trackedKm.toFixed(2)} km • {job.trackedHours.toFixed(2)} hrs
                                </div>
                              </>
                            )}
                          </div>
                        </div>

                        {/* Inline Per-Delivery Commission Override Editor (Dispatcher Only) */}
                        {isDispatcher && editingJobCommId === job.id && (
                          <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-2.5 flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-extrabold text-emerald-950">Override Commission for {job.invoiceNumber}:</span>
                            <select
                              value={editJobCommType}
                              onChange={(e) => setEditJobCommType(e.target.value === 'flat' ? 'flat' : 'percent')}
                              className="rounded-lg border border-emerald-200 bg-white px-2 py-1 text-xs font-semibold"
                            >
                              <option value="percent">% of Job</option>
                              <option value="flat">Flat $</option>
                            </select>
                            <input
                              type="number"
                              step="1"
                              min="0"
                              value={editJobCommVal}
                              onChange={(e) => setEditJobCommVal(e.target.value)}
                              className="w-20 rounded-lg border border-emerald-200 bg-white px-2 py-1 text-xs font-mono"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                handleUpdateJob(
                                  job.id,
                                  { commissionType: editJobCommType, commissionValue: parseFloat(editJobCommVal) || 0 },
                                  `Updated commission override on ${job.invoiceNumber}!`
                                );
                                setEditingJobCommId(null);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                handleUpdateJob(
                                  job.id,
                                  { commissionValue: null },
                                  `Reset ${job.invoiceNumber} to auto commission rule.`
                                );
                                setEditingJobCommId(null);
                              }}
                              className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-slate-600 text-xs font-bold"
                            >
                              Use Auto
                            </button>
                          </div>
                        )}

                        {/* Route & Driver Details */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs bg-slate-50 rounded-xl p-2.5 border border-slate-100">
                          <div>
                            <span className="text-[10px] font-bold uppercase text-slate-400 block">Pickup</span>
                            <span className="font-semibold text-slate-800">
                              {job.pickupAddress || job.pickupLsd || '—'}
                            </span>
                            {job.pickupLsd && job.pickupAddress && (
                              <span className="ml-1.5 font-mono text-[10px] text-sky-700">{job.pickupLsd}</span>
                            )}
                          </div>
                          <div>
                            <span className="text-[10px] font-bold uppercase text-slate-400 block">Dropoff</span>
                            <span className="font-semibold text-slate-800">
                              {job.dropoffAddress || job.dropoffLsd || '—'}
                            </span>
                            {job.dropoffLsd && job.dropoffAddress && (
                              <span className="ml-1.5 font-mono text-[10px] text-sky-700">{job.dropoffLsd}</span>
                            )}
                          </div>
                        </div>

                        {job.itemDescription && (
                          <div className="text-xs text-slate-600">
                            <strong>Load:</strong> {job.itemDescription}
                          </div>
                        )}

                        <HazmatSdsBadges
                          placardsRequired={job.placardsRequired}
                          placardClasses={job.placardClasses}
                          sdsSheets={job.sdsSheets}
                        />

                        {/* Delivery Photos sent live from Driver to Main Office Dispatch (with Include-on-Invoice toggle) */}
                        {photos.length > 0 && (
                          <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-2.5 space-y-2">
                            <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-600 flex items-center justify-between">
                              <span className="flex items-center gap-1">
                                <Camera className="w-3.5 h-3.5 text-sky-600" />
                                Delivery Photos ({photos.length}) — Sent to Main Office
                              </span>
                              <span className="text-sky-700">
                                {photos.filter((p) => p.includeOnInvoice !== false).length} selected for invoice
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-2">
                              {photos.map((p) => {
                                const onInv = p.includeOnInvoice !== false;
                                return (
                                  <div
                                    key={p.id}
                                    className="w-28 rounded-xl bg-white border border-slate-200 overflow-hidden shadow-2xs"
                                  >
                                    <button
                                      type="button"
                                      onClick={() => setPhotoLightbox(p)}
                                      className="block w-full h-16 overflow-hidden"
                                      title="View full delivery photo"
                                    >
                                      <img src={p.dataUrl} alt={p.name} className="w-full h-full object-cover hover:scale-105 transition" />
                                    </button>
                                    {isDispatcher && (
                                    <div className="p-1.5 flex items-center justify-between gap-1">
                                      <button
                                        type="button"
                                        onClick={() => handleTogglePhotoOnInvoice(job, p.id)}
                                        className={`px-1.5 py-0.5 rounded text-[9px] font-extrabold transition ${
                                          onInv
                                            ? 'bg-sky-600 text-white'
                                            : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                                        }`}
                                        title="Toggle include photo on invoice"
                                      >
                                        {onInv ? '✓ Invoice' : '+ Invoice'}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleRemoveDeliveryPhoto(job, p.id)}
                                        className="text-slate-400 hover:text-rose-600"
                                        title="Remove photo"
                                      >
                                        <Trash2 className="w-3 h-3" />
                                      </button>
                                    </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`w-2 h-2 rounded-full ${
                                job.assignedIsLive ? 'bg-emerald-500 animate-pulse' : 'bg-slate-300'
                              }`}
                            />
                            <span>
                              Driver: <strong className="text-slate-800">{job.assignedName || 'Unassigned'}</strong>
                              {job.assignedSpeedKmh > 0 && ` (${job.assignedSpeedKmh} km/h)`}
                              {job.assignedLsd && ` • ${job.assignedLsd}`}
                            </span>
                          </div>
                          {/* Paid / Not Paid / Delinquent Quick Selector (Dispatch Only) */}
                          {isDispatcher && (
                          <div className="flex items-center gap-1">
                            {([
                              { id: 'unpaid', label: 'Not Paid', activeCls: 'bg-amber-500 text-white' },
                              { id: 'paid', label: 'Paid', activeCls: 'bg-emerald-600 text-white' },
                              { id: 'delinquent', label: 'Delinquent', activeCls: 'bg-rose-600 text-white' },
                            ] as const).map((st) => {
                              const cur = (job.paymentStatus || 'unpaid') === st.id;
                              return (
                                <button
                                  key={st.id}
                                  type="button"
                                  onClick={() =>
                                    handleUpdateJob(job.id, { paymentStatus: st.id }, `Marked ${job.invoiceNumber} as ${st.label}.`)
                                  }
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold transition ${
                                    cur ? st.activeCls : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                                  }`}
                                >
                                  {st.label}
                                </button>
                              );
                            })}
                          </div>
                          )}
                        </div>

                        {/* Live Action Buttons */}
                        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
                          {/* Uber / Instacart-style 1-Tap Accept Assigned Delivery Button for Drivers */}
                          {!isDispatcher && !job.driverAckAt && job.status !== 'delivered' && job.status !== 'invoiced' && (
                            <button
                              type="button"
                              onClick={() =>
                                handleUpdateJob(
                                  job.id,
                                  { status: 'en_route', acknowledge: true },
                                  `Accepted delivery ${job.invoiceNumber} — Dispatch notified!`
                                )
                              }
                              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold shadow-sm flex items-center gap-1.5"
                            >
                              <CheckCircle2 className="w-4 h-4" />
                              Accept Delivery · Earn ${(job.driverCommission || 0).toFixed(2)}
                            </button>
                          )}

                          {job.status !== 'delivered' && job.status !== 'invoiced' && (
                            <>
                              {isDispatcher && (
                                !isTrackingThis ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setTrackingJobId(job.id);
                                      handleUpdateJob(job.id, { status: 'en_route' }, `Started live GPS KM & hours tracking for ${job.invoiceNumber}!`);
                                    }}
                                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1"
                                  >
                                    <Play className="w-3.5 h-3.5" />
                                    Start Live Tracking
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setTrackingJobId(null)}
                                    className="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-bold"
                                  >
                                    Pause GPS
                                  </button>
                                )
                              )}

                              {job.status !== 'picked_up' && (isDispatcher || job.driverAckAt) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleUpdateJob(
                                      job.id,
                                      { status: 'picked_up', acknowledge: true },
                                      `Marked ${job.invoiceNumber} Picked Up!`
                                    )
                                  }
                                  className="px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-extrabold flex items-center gap-1 shadow-2xs"
                                >
                                  <Truck className="w-3.5 h-3.5" />
                                  Mark Picked Up
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => {
                                  if (isTrackingThis) setTrackingJobId(null);
                                  handleUpdateJob(
                                    job.id,
                                    {
                                      status: 'delivered',
                                      ...(isTrackingThis ? { trackedKm: accumKmRef.current } : {}),
                                    },
                                    `Marked ${job.invoiceNumber} Delivered!`
                                  );
                                }}
                                className="px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold flex items-center gap-1"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Mark Delivered
                              </button>
                            </>
                          )}

                          {/* Driver / Office Add Photo to Delivery */}
                          <label className="cursor-pointer px-2.5 py-1.5 rounded-lg bg-white hover:bg-sky-50 border border-slate-200 hover:border-sky-300 text-sky-700 text-xs font-bold inline-flex items-center gap-1">
                            <Camera className="w-3.5 h-3.5" />
                            {uploadingPhotoJobId === job.id ? 'Uploading...' : '+ Photo'}
                            <input
                              type="file"
                              accept="image/*"
                              capture="environment"
                              multiple
                              onChange={(e) => {
                                handleUploadDeliveryPhotos(job, e.target.files);
                                e.target.value = '';
                              }}
                              className="hidden"
                            />
                          </label>

                          {isDispatcher && (
                            <>
                              {job.assignedUserId && !['delivered', 'invoiced', 'canceled'].includes(job.status) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleUpdateJob(
                                      job.id,
                                      { resendForApproval: true },
                                      `Resent ${job.invoiceNumber} to ${job.assignedName || 'driver'} for approval!`
                                    )
                                  }
                                  className="px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-xs font-extrabold flex items-center gap-1"
                                  title="Re-prompt the assigned driver on their phone/app to approve & accept this delivery"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  Resend for Approval
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setSendInvoiceJob(job)}
                                className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold flex items-center gap-1 shadow-2xs"
                              >
                                <Send className="w-3.5 h-3.5" />
                                Send Invoice
                              </button>

                              <button
                                type="button"
                                onClick={() => handlePrintInvoice(job)}
                                className="px-2.5 py-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-800 text-xs font-bold flex items-center gap-1"
                              >
                                <Printer className="w-3.5 h-3.5" />
                                PDF
                              </button>
                            </>
                          )}

                          {job.dropoffLat !== null && job.dropoffLng !== null && (
                            <button
                              type="button"
                              onClick={() =>
                                onLocatePointOnMap(
                                  job.dropoffLat!,
                                  job.dropoffLng!,
                                  `${job.customerName} Dropoff`,
                                  job.dropoffLsd
                                )
                              }
                              className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-sky-400 text-slate-700 text-xs font-semibold flex items-center gap-1"
                            >
                              <MapPin className="w-3.5 h-3.5 text-sky-600" />
                              Map
                            </button>
                          )}

                          {job.assignedLat !== null && job.assignedLng !== null && (
                            <button
                              type="button"
                              onClick={() =>
                                onLocatePointOnMap(
                                  job.assignedLat!,
                                  job.assignedLng!,
                                  `${job.assignedName} (Live Driver)`,
                                  job.assignedLsd
                                )
                              }
                              className="px-2.5 py-1.5 rounded-lg bg-white border border-emerald-200 hover:border-emerald-400 text-emerald-700 text-xs font-semibold flex items-center gap-1"
                            >
                              <Navigation className="w-3.5 h-3.5" />
                              Driver
                            </button>
                          )}

                          {isDispatcher && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateJob(
                                    job.id,
                                    { archived: !job.archived },
                                    job.archived ? `Restored ${job.invoiceNumber} to Active.` : `Archived ${job.invoiceNumber}.`
                                  )
                                }
                                className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold inline-flex items-center gap-1"
                                title={job.archived ? 'Restore to Active' : 'Move to Archive'}
                              >
                                {job.archived ? <RotateCcw className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                                {job.archived ? 'Restore' : 'Archive'}
                              </button>

                              <button
                                type="button"
                                onClick={() => handleDeleteJob(job.id)}
                                className="ml-auto p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                                title="Delete delivery"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            );
          })()}
        </>
      )}

      {/* Send Detailed Invoice Modal (Email, Terms, Payment Status & Photo Selection) */}
      <SendInvoiceModal
        job={sendInvoiceJob}
        onClose={() => setSendInvoiceJob(null)}
        onSent={() => {
          flash('Invoice recorded & detailed PDF opened!');
          fetchOverview(true);
        }}
      />

      {/* Delivery Photo Lightbox */}
      {photoLightbox && (
        <div
          className="fixed inset-0 z-[1950] bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPhotoLightbox(null)}
        >
          <div
            className="max-w-3xl w-full rounded-2xl bg-slate-900 border border-white/15 overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-2 text-white">
              <div className="min-w-0">
                <div className="text-sm font-bold truncate">{photoLightbox.caption || photoLightbox.name}</div>
                <div className="text-[11px] text-slate-300">
                  Taken {new Date(photoLightbox.takenAt).toLocaleString()} • By {photoLightbox.uploadedBy}
                  {photoLightbox.lsd ? ` • ${photoLightbox.lsd}` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPhotoLightbox(null)}
                className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="bg-black flex items-center justify-center max-h-[78vh]">
              <img src={photoLightbox.dataUrl} alt={photoLightbox.name} className="max-h-[78vh] w-auto object-contain" />
            </div>
          </div>
        </div>
      )}
      {/* Dispatch Quote Review & Delivery Window Modal */}
      {quoteModalJob && isDispatcher && (
        <div className="fixed inset-0 z-[1900] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-3xl bg-white border border-slate-200 shadow-2xl overflow-hidden">
            <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between gap-2">
              <div>
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-amber-300">
                  Dispatch Quote Approval &amp; Delivery Window
                </div>
                <div className="text-sm font-black">
                  {quoteModalJob.invoiceNumber} — {quoteModalJob.customerName}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setQuoteModalJob(null)}
                className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-bold"
              >
                Close
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1">
                <div><strong>Pickup:</strong> {quoteModalJob.pickupAddress || quoteModalJob.pickupLsd || '—'}</div>
                <div><strong>Dropoff:</strong> {quoteModalJob.dropoffAddress || quoteModalJob.dropoffLsd || '—'}</div>
                {quoteModalJob.requestedVehicleType && (
                  <div><strong>Requested Vehicle:</strong> <span className="font-extrabold text-sky-700">{quoteModalJob.requestedVehicleType}</span></div>
                )}
                <div className="font-mono text-[11px] text-slate-600">
                  Route: {quoteModalJob.trackedKm.toFixed(1)} km • {quoteModalJob.trackedHours.toFixed(2)} hrs
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Flat Fee ($)</label>
                  <input type="number" step="1" value={qFlatFee} onChange={(e) => setQFlatFee(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2 py-1.5 font-mono" />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Rate $/km</label>
                  <input type="number" step="0.05" value={qRateKm} onChange={(e) => setQRateKm(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2 py-1.5 font-mono" />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Rate $/hr</label>
                  <input type="number" step="1" value={qRateHr} onChange={(e) => setQRateHr(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2 py-1.5 font-mono" />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Tax %</label>
                  <input type="number" step="0.5" value={qTaxRate} onChange={(e) => setQTaxRate(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2 py-1.5 font-mono" />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Delivery Window Start</label>
                  <input type="datetime-local" value={qWinStart} onChange={(e) => setQWinStart(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Delivery Window End</label>
                  <input type="datetime-local" value={qWinEnd} onChange={(e) => setQWinEnd(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono" />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Quote Notes for Client (optional)</label>
                <input
                  type="text"
                  value={qNotes}
                  onChange={(e) => setQNotes(e.target.value)}
                  placeholder="e.g. Includes 5-ton tail-gate lift & 2-hour delivery window"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                />
              </div>

              {(() => {
                const sub =
                  (parseFloat(qFlatFee) || 0) +
                  quoteModalJob.trackedKm * (parseFloat(qRateKm) || 0) +
                  quoteModalJob.trackedHours * (parseFloat(qRateHr) || 0);
                const tot = sub * (1 + (parseFloat(qTaxRate) || 0) / 100);
                return (
                  <div className="rounded-xl bg-sky-50 border border-sky-200 px-3.5 py-2.5 flex items-center justify-between">
                    <span className="font-bold text-sky-900">Calculated Client Quote Total</span>
                    <span className="text-lg font-black font-mono text-sky-700">${tot.toFixed(2)}</span>
                  </div>
                );
              })()}
            </div>
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                disabled={savingQuote}
                onClick={() => handleReleaseQuote('quoted')}
                className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-extrabold"
              >
                {savingQuote ? 'Saving…' : 'Send Quote to Client for Approval'}
              </button>
              <button
                type="button"
                disabled={savingQuote}
                onClick={() => handleReleaseQuote('approved')}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-extrabold"
              >
                Approve &amp; Confirm Window Now
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Step-by-Step Add Team Member Wizard */}
      <AddDeliveryTeamWizard
        open={teamWizardOpen}
        companyName={subscription?.companyName || user?.organization || 'Company Dispatch'}
        seatLimit={subscription?.seatLimit || 10}
        existingMembers={teamMembers}
        onClose={() => setTeamWizardOpen(false)}
        onMembersAdded={() => {
          flash('Team members added to Delivery Dashboard!');
          fetchOverview(true);
        }}
      />
    </div>
  );
}
