import { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  PlusCircle,
  History,
  Printer,
  RotateCcw,
  MapPin,
  Navigation,
  Search,
  DollarSign,
  Route,
  Clock,
  CheckCircle2,
  Truck,
  FileText,
  RefreshCw,
} from 'lucide-react';
import { lsdToGps, parseLsdString } from '../engine/lsdConverter.ts';
import { fetchRoadRoute, type RoadRouteResult } from '../engine/roadRouting.ts';
import { DELIVERY_VEHICLE_TYPES } from '../engine/vehicleTypes.ts';
import {
  calculateCompanyDeliveryQuote,
  DEFAULT_COMPANY_PRICING_CONFIG,
  type CompanyPricingConfig,
} from './CompanyPricingPanel.tsx';
import {
  HazmatSdsSection,
  HazmatSdsBadges,
  type SdsSheetItem,
} from './HazmatSdsSection.tsx';
import type { GeoCenterUser } from './AuthModal.tsx';

interface PortalDelivery {
  id: number;
  subscriptionId: number | null;
  companyName: string;
  invoiceNumber: string;
  assignedName: string;
  assignedVehicleType?: string;
  requestedVehicleType?: string;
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
  poNumber: string;
  priority: string;
  requestedByCompany: string;
  requestedByEmail: string;
  placardsRequired?: boolean;
  placardClasses?: string;
  sdsSheets?: SdsSheetItem[];
  status: string;
  quoteStatus?: 'pending_dispatch' | 'quoted' | 'approved' | string;
  quoteApprovedAt?: string | null;
  quoteNotes?: string;
  deliveryWindowStart?: string | null;
  deliveryWindowEnd?: string | null;
  scheduledPickupAt?: string | null;
  scheduledDropoffAt?: string | null;
  driverAckAt?: string | null;
  pickedUpAt?: string | null;
  ratePerKm: number;
  ratePerHour: number;
  flatFee: number;
  taxRate: number;
  trackedKm: number;
  trackedHours: number;
  invoiceTotal: number;
  requiredBy?: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

interface DispatchProvider {
  id: number;
  companyName: string;
  pricingConfig?: CompanyPricingConfig;
}

interface CompanyDeliveryPortalProps {
  user: GeoCenterUser | null;
  initialSubView?: 'form' | 'history';
  onOpenAuth: () => void;
  onLocatePointOnMap: (lat: number, lng: number, label: string, lsd?: string) => void;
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

export function CompanyDeliveryPortal({
  user,
  initialSubView = 'form',
  onOpenAuth,
  onLocatePointOnMap,
}: CompanyDeliveryPortalProps) {
  const [view, setView] = useState<'form' | 'history'>(initialSubView);
  const [loading, setLoading] = useState(true);
  const [providers, setProviders] = useState<DispatchProvider[]>([]);
  const [deliveries, setDeliveries] = useState<PortalDelivery[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'active' | 'completed'>('all');

  // Create Delivery Form fields
  const [selectedProviderId, setSelectedProviderId] = useState<string>('');
  const [companyName, setCompanyName] = useState(user?.organization || user?.displayName || '');
  const [contactPhone, setContactPhone] = useState(user?.phone || '');
  const [contactEmail, setContactEmail] = useState(user?.email || '');
  const [poNumber, setPoNumber] = useState('');
  const [priority, setPriority] = useState<'standard' | 'rush' | 'scheduled'>('standard');
  const [requestedVehicleType, setRequestedVehicleType] = useState<string>('Pickup Truck (1/2 Ton)');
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
  const [estHours, setEstHours] = useState('1.5');
  const [roadRoute, setRoadRoute] = useState<RoadRouteResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [approvingQuoteId, setApprovingQuoteId] = useState<number | null>(null);
  const [liveEtaByJob, setLiveEtaByJob] = useState<
    Record<number, { etaTime: string; durationLabel: string; distanceKm: number; fromLiveDriver: boolean }>
  >({});

  // Inline Client Portal Login / Register state (when signed out)
  const [clientAuthMode, setClientAuthMode] = useState<'login' | 'register'>('login');
  const [clientLoginEmail, setClientLoginEmail] = useState('');
  const [clientLoginPassword, setClientLoginPassword] = useState('');
  const [clientRegisterName, setClientRegisterName] = useState('');
  const [clientAuthError, setClientAuthError] = useState<string | null>(null);
  const [clientAuthBusy, setClientAuthBusy] = useState(false);

  const handleClientPortalAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setClientAuthError(null);
    setClientAuthBusy(true);
    try {
      const endpoint = clientAuthMode === 'register' ? '/api/v1/auth/register' : '/api/v1/auth/login';
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: clientLoginEmail,
          password: clientLoginPassword,
          ...(clientAuthMode === 'register' ? { displayName: clientRegisterName || clientLoginEmail.split('@')[0] } : {}),
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setClientAuthError(data.error || 'Invalid credentials.');
        return;
      }
      window.location.reload();
    } catch {
      setClientAuthError('Could not reach the server.');
    } finally {
      setClientAuthBusy(false);
    }
  };

  // Compute live map-based ETA to arrival for any delivery that has been accepted by a driver
  useEffect(() => {
    const acceptedActive = deliveries.filter(
      (d) =>
        (Boolean(d.driverAckAt) || d.status === 'en_route' || d.status === 'picked_up') &&
        !['delivered', 'invoiced', 'canceled'].includes(d.status) &&
        d.dropoffLat !== null &&
        d.dropoffLng !== null
    );
    if (acceptedActive.length === 0) return;

    let cancelled = false;
    (async () => {
      const next: Record<number, { etaTime: string; durationLabel: string; distanceKm: number; fromLiveDriver: boolean }> = {};
      for (const job of acceptedActive.slice(0, 6)) {
        const hasDriverGps = job.assignedIsLive && job.assignedLat !== null && job.assignedLng !== null;
        const fromLat = hasDriverGps ? job.assignedLat! : job.pickupLat;
        const fromLng = hasDriverGps ? job.assignedLng! : job.pickupLng;
        if (fromLat === null || fromLng === null || job.dropoffLat === null || job.dropoffLng === null) continue;
        try {
          const route = await fetchRoadRoute(fromLat, fromLng, job.dropoffLat, job.dropoffLng);
          const etaDate = new Date(Date.now() + route.durationHours * 3600_000);
          next[job.id] = {
            etaTime: etaDate.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
            durationLabel: route.durationLabel,
            distanceKm: route.distanceKm,
            fromLiveDriver: hasDriverGps,
          };
        } catch {
          // ignore transient routing failure
        }
      }
      if (!cancelled && Object.keys(next).length > 0) {
        setLiveEtaByJob((prev) => ({ ...prev, ...next }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [deliveries]);

  const handleClientApproveQuote = async (jobId: number, invoiceNumber: string) => {
    setApprovingQuoteId(jobId);
    try {
      const resp = await fetch(`/api/v1/modules/delivery/portal/jobs/${jobId}/accept-quote`, {
        method: 'POST',
      });
      const data = await resp.json();
      if (!resp.ok) {
        flash(data.error || 'Could not approve quote.');
        return;
      }
      flash(`Quote approved for ${invoiceNumber}! Your delivery window is confirmed.`);
      await fetchPortal(true);
    } finally {
      setApprovingQuoteId(null);
    }
  };

  useEffect(() => {
    setView(initialSubView);
  }, [initialSubView]);

  useEffect(() => {
    if (user) {
      if (!companyName) setCompanyName(user.organization || user.displayName || '');
      if (!contactEmail) setContactEmail(user.email || '');
      if (!contactPhone && user.phone) setContactPhone(user.phone);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  const fetchPortal = async (silent = false) => {
    if (!user) {
      setLoading(false);
      return;
    }
    if (!silent) setLoading(true);
    try {
      const r = await fetch('/api/v1/modules/delivery/portal');
      if (r.ok) {
        const data = await r.json();
        setProviders(Array.isArray(data.dispatchProviders) ? data.dispatchProviders : []);
        setDeliveries(Array.isArray(data.deliveries) ? data.deliveries : []);
      }
    } catch {
      // ignore
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    fetchPortal(false);
    if (!user) return;
    const id = setInterval(() => fetchPortal(true), 8000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  // Live LSD resolution + Estimated KM + Live Cost Estimate
  const pickupCoords = useMemo(() => {
    if (!pickupLsd.trim()) return null;
    const parsed = parseLsdString(pickupLsd.trim());
    if (!parsed) return null;
    const res = lsdToGps(parsed);
    return { lat: res.center.lat, lng: res.center.lng, normalized: parsed.normalized };
  }, [pickupLsd]);

  const dropoffCoords = useMemo(() => {
    if (!dropoffLsd.trim()) return null;
    const parsed = parseLsdString(dropoffLsd.trim());
    if (!parsed) return null;
    const res = lsdToGps(parsed);
    return { lat: res.center.lat, lng: res.center.lng, normalized: parsed.normalized };
  }, [dropoffLsd]);

  // Compute real highway/road driving KM & Hours via OSRM whenever Pickup & Dropoff are set
  useEffect(() => {
    if (!pickupCoords || !dropoffCoords) {
      setRoadRoute(null);
      return;
    }
    let cancelled = false;
    fetchRoadRoute(pickupCoords.lat, pickupCoords.lng, dropoffCoords.lat, dropoffCoords.lng).then((res) => {
      if (!cancelled) {
        setRoadRoute(res);
        setEstHours(res.durationHours.toFixed(2));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [pickupCoords, dropoffCoords]);

  const activeProviderPricing = useMemo<CompanyPricingConfig>(() => {
    const prov =
      providers.find((p) => String(p.id) === selectedProviderId) || providers[0];
    return prov?.pricingConfig || DEFAULT_COMPANY_PRICING_CONFIG;
  }, [providers, selectedProviderId]);

  const liveEstimate = useMemo(() => {
    const pc = activeProviderPricing;
    const km = roadRoute
      ? roadRoute.distanceKm
      : pickupCoords && dropoffCoords
        ? Math.round(haversineKm(pickupCoords.lat, pickupCoords.lng, dropoffCoords.lat, dropoffCoords.lng) * 1.28 * 100) / 100
        : 0;
    const hrs = Math.max(0, parseFloat(estHours) || 0);
    // Apply Rush surcharge automatically if priority === 'rush' and company has a rush surcharge or default +$50
    const effectiveCfg: CompanyPricingConfig =
      priority === 'rush'
        ? {
            ...pc,
            surcharges: pc.surcharges.map((s) =>
              /rush|hotshot/i.test(s.name) ? { ...s, active: true } : s
            ),
          }
        : pc;
    const quote = calculateCompanyDeliveryQuote(effectiveCfg, km, hrs);
    const ratePerKm = effectiveCfg.distanceRateActive
      ? effectiveCfg.distanceUnit === 'mile'
        ? Math.round(effectiveCfg.distanceRate * 0.621371 * 100) / 100
        : effectiveCfg.distanceRate
      : 0;
    return {
      ratePerKm,
      ratePerHour: effectiveCfg.hourlyRateActive ? effectiveCfg.hourlyRate : 0,
      flatFee: Math.round((quote.flatCost + quote.surchargeTotal + quote.activeCustomLines.reduce((s, c) => s + c.amount, 0)) * 100) / 100,
      taxRate: effectiveCfg.taxRateActive ? effectiveCfg.taxRate : 0,
      km,
      hrs,
      distUnits: quote.distUnits,
      distanceUnit: quote.distanceUnit,
      distanceCost: quote.distanceCost,
      hourlyCost: quote.hourlyCost,
      activeSurchargeLines: quote.activeSurchargeLines,
      activeCustomLines: quote.activeCustomLines,
      subtotal: quote.subtotal,
      tax: quote.tax,
      total: quote.total,
      durationLabel: roadRoute?.durationLabel || '',
    };
  }, [priority, pickupCoords, dropoffCoords, estHours, roadRoute, activeProviderPricing]);

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onOpenAuth();
      return;
    }
    if (!companyName.trim()) {
      flash('Enter your company or customer name.');
      return;
    }
    setSubmitting(true);
    try {
      const resp = await fetch('/api/v1/modules/delivery/portal/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subscriptionId: selectedProviderId ? Number(selectedProviderId) : null,
          customerName: companyName.trim(),
          customerContact: contactPhone.trim(),
          requestedByEmail: contactEmail.trim(),
          poNumber: poNumber.trim(),
          priority,
          requestedVehicleType,
          pickupAddress: pickupAddress.trim(),
          pickupLsd: pickupCoords?.normalized || pickupLsd.trim().toUpperCase(),
          pickupLat: pickupCoords?.lat ?? null,
          pickupLng: pickupCoords?.lng ?? null,
          dropoffAddress: dropoffAddress.trim(),
          dropoffLsd: dropoffCoords?.normalized || dropoffLsd.trim().toUpperCase(),
          dropoffLat: dropoffCoords?.lat ?? null,
          dropoffLng: dropoffCoords?.lng ?? null,
          itemDescription: itemDescription.trim(),
          notes: notes.trim(),
          requiredBy: requiredBy ? new Date(requiredBy).toISOString() : null,
          placardsRequired,
          placardClasses: placardClasses.trim(),
          sdsSheets,
          ratePerKm: liveEstimate.ratePerKm,
          ratePerHour: liveEstimate.ratePerHour,
          flatFee: liveEstimate.flatFee,
          taxRate: liveEstimate.taxRate,
          trackedKm: liveEstimate.km,
          trackedHours: liveEstimate.hrs,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        flash(data.error || 'Could not submit delivery request.');
        return;
      }
      setPoNumber('');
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
      flash(`Delivery Request ${data.invoiceNumber} submitted! Dispatch is reviewing your booking and will release your quote & delivery window shortly.`);
      await fetchPortal(true);
      setView('history');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReorder = (old: PortalDelivery) => {
    setCompanyName(old.customerName || companyName);
    setContactPhone(old.customerContact || contactPhone);
    setPickupAddress(old.pickupAddress || '');
    setPickupLsd(old.pickupLsd || '');
    setDropoffAddress(old.dropoffAddress || '');
    setDropoffLsd(old.dropoffLsd || '');
    setItemDescription(old.itemDescription || '');
    setNotes(old.notes || '');
    setPlacardsRequired(Boolean(old.placardsRequired));
    setPlacardClasses(old.placardClasses || '');
    setSdsSheets(Array.isArray(old.sdsSheets) ? old.sdsSheets : []);
    setPriority((old.priority as 'standard' | 'rush' | 'scheduled') || 'standard');
    setView('form');
    flash(`Loaded saved route from ${old.invoiceNumber} — review and click Submit!`);
  };

  const handlePrintInvoice = (job: PortalDelivery) => {
    const kmLine = job.trackedKm * job.ratePerKm;
    const hrLine = job.trackedHours * job.ratePerHour;
    const subtotal = job.flatFee + kmLine + hrLine;
    const taxAmt = subtotal * (job.taxRate / 100);
    const win = window.open('', '_blank', 'width=820,height=920');
    if (!win) return;
    win.document.write(`<!doctype html>
<html><head><title>Delivery Statement ${job.invoiceNumber}</title>
<style>
  body { font-family: Inter, system-ui, sans-serif; color: #0f172a; padding: 36px; max-width: 760px; margin: 0 auto; }
  .head { display:flex; justify-content:space-between; border-bottom:2px solid #0f172a; padding-bottom:16px; margin-bottom:24px; }
  h1 { margin:0; font-size:22px; }
  table { width:100%; border-collapse:collapse; margin-top:20px; }
  th, td { padding:10px 8px; border-bottom:1px solid #e2e8f0; text-align:left; font-size:13px; }
  th { background:#f8fafc; font-size:11px; text-transform:uppercase; color:#475569; }
  .num { text-align:right; font-family:monospace; }
  .total-row td { font-size:16px; font-weight:800; border-top:2px solid #0f172a; }
</style></head><body>
  <div class="head">
    <div>
      <h1>${job.companyName || 'My GeoCenter Dispatch'}</h1>
      <div style="font-size:12px;color:#64748b;margin-top:4px">Company Delivery Cost &amp; Invoice Record</div>
    </div>
    <div style="text-align:right">
      <div style="font-size:18px;font-weight:800;font-family:monospace">${job.invoiceNumber}</div>
      ${job.poNumber ? `<div style="font-size:12px;font-weight:700">PO / AFE: ${job.poNumber}</div>` : ''}
      <div style="font-size:12px;color:#64748b">${new Date(job.createdAt).toLocaleString()}</div>
    </div>
  </div>
  <div style="display:flex;justify-content:space-between;gap:24px;font-size:13px">
    <div><strong>Requesting Company:</strong><br/>${job.customerName}<br/>${job.customerContact || ''}<br/>${job.requestedByEmail || ''}</div>
    <div style="text-align:right">
      <strong>Status:</strong> ${job.status.toUpperCase()}<br/>
      <strong>Driver:</strong> ${job.assignedName || 'Pending Dispatch'}<br/>
      <strong>Pickup:</strong> ${job.pickupAddress || job.pickupLsd || '—'}<br/>
      <strong>Dropoff:</strong> ${job.dropoffAddress || job.dropoffLsd || '—'}
    </div>
  </div>
  ${job.itemDescription ? `<p style="margin-top:16px;font-size:13px"><strong>Load:</strong> ${job.itemDescription} ${job.notes ? `— ${job.notes}` : ''}</p>` : ''}
  <table>
    <thead><tr><th>Line Item</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">Amount</th></tr></thead>
    <tbody>
      ${job.flatFee > 0 ? `<tr><td>Dispatch / Rush Fee</td><td class="num">1</td><td class="num">$${job.flatFee.toFixed(2)}</td><td class="num">$${job.flatFee.toFixed(2)}</td></tr>` : ''}
      <tr><td>Distance (KM)</td><td class="num">${job.trackedKm.toFixed(2)} km</td><td class="num">$${job.ratePerKm.toFixed(2)}/km</td><td class="num">$${kmLine.toFixed(2)}</td></tr>
      <tr><td>Time (Hours)</td><td class="num">${job.trackedHours.toFixed(2)} hr</td><td class="num">$${job.ratePerHour.toFixed(2)}/hr</td><td class="num">$${hrLine.toFixed(2)}</td></tr>
      <tr><td colspan="3" class="num"><strong>Subtotal</strong></td><td class="num">$${subtotal.toFixed(2)}</td></tr>
      <tr><td colspan="3" class="num">Tax (${job.taxRate}%)</td><td class="num">$${taxAmt.toFixed(2)}</td></tr>
      <tr class="total-row"><td colspan="3" class="num">Total Cost</td><td class="num">$${job.invoiceTotal.toFixed(2)}</td></tr>
    </tbody>
  </table>
  <script>window.print();</script>
</body></html>`);
    win.document.close();
  };

  const filteredHistory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return deliveries.filter((d) => {
      if (statusFilter === 'pending' && d.status !== 'pending') return false;
      if (statusFilter === 'active' && !['dispatched', 'en_route'].includes(d.status)) return false;
      if (statusFilter === 'completed' && !['delivered', 'invoiced'].includes(d.status)) return false;
      if (!q) return true;
      return (
        d.invoiceNumber.toLowerCase().includes(q) ||
        d.poNumber.toLowerCase().includes(q) ||
        d.customerName.toLowerCase().includes(q) ||
        d.pickupAddress.toLowerCase().includes(q) ||
        d.pickupLsd.toLowerCase().includes(q) ||
        d.dropoffAddress.toLowerCase().includes(q) ||
        d.dropoffLsd.toLowerCase().includes(q) ||
        d.itemDescription.toLowerCase().includes(q)
      );
    });
  }, [deliveries, searchQuery, statusFilter]);

  const totalSpend = deliveries.reduce((s, d) => s + d.invoiceTotal, 0);
  const totalKm = deliveries.reduce((s, d) => s + d.trackedKm, 0);
  const totalHours = deliveries.reduce((s, d) => s + d.trackedHours, 0);
  const activeCount = deliveries.filter((d) => ['pending', 'dispatched', 'en_route'].includes(d.status)).length;

  return (
    <div className="space-y-6">
      {toast && (
        <div className="fixed top-4 right-4 z-[900] px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-bold shadow-xl border border-emerald-400/40">
          {toast}
        </div>
      )}

      {/* Company Portal Hero Header */}
      <div className="rounded-3xl bg-gradient-to-br from-slate-900 via-[#0a2f4d] to-sky-950 text-white p-6 shadow-md border border-white/10">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-full bg-sky-500/20 border border-sky-400/30 text-sky-300 text-[11px] font-bold uppercase tracking-wider mb-2">
              <Building2 className="w-3.5 h-3.5" />
              Company Client Portal • Request &amp; Cost History
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
              Company Delivery Portal &amp; Request Form
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 mt-1 max-w-2xl">
              Submit new delivery requests with instant Canadian LSD distance &amp; cost estimates, track your assigned driver live on the map, review all old saved deliveries &amp; invoices, and 1-click re-order repeat routes.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex p-1 rounded-xl bg-white/10 border border-white/15">
              <button
                type="button"
                onClick={() => setView('form')}
                className={`px-3.5 py-2 rounded-lg text-xs font-extrabold flex items-center gap-1.5 transition ${
                  view === 'form' ? 'bg-sky-500 text-white shadow-sm' : 'text-slate-200 hover:bg-white/10'
                }`}
              >
                <PlusCircle className="w-3.5 h-3.5" />
                Create Delivery
              </button>
              <button
                type="button"
                onClick={() => setView('history')}
                className={`px-3.5 py-2 rounded-lg text-xs font-extrabold flex items-center gap-1.5 transition ${
                  view === 'history' ? 'bg-sky-500 text-white shadow-sm' : 'text-slate-200 hover:bg-white/10'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                Saved Deliveries &amp; Costs ({deliveries.length})
              </button>
            </div>
            {user && (
              <button
                type="button"
                onClick={() => fetchPortal(false)}
                className="p-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white"
                title="Refresh portal"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </div>

      {!user ? (
        <div className="max-w-md mx-auto rounded-3xl bg-white border border-slate-200 shadow-lg overflow-hidden">
          <div className="bg-gradient-to-r from-slate-900 to-sky-900 px-6 py-5 text-white text-center">
            <Building2 className="w-9 h-9 text-sky-300 mx-auto mb-2" />
            <h2 className="text-lg font-black tracking-tight">Client Portal Login</h2>
            <p className="text-xs text-slate-300 mt-1">
              Sign in to book deliveries, receive dispatch-approved quotes, view delivery windows, and track live map ETA.
            </p>
          </div>
          <form onSubmit={handleClientPortalAuth} className="p-6 space-y-3.5 text-xs">
            <div className="grid grid-cols-2 p-1 rounded-xl bg-slate-100 font-bold">
              <button
                type="button"
                onClick={() => {
                  setClientAuthMode('login');
                  setClientAuthError(null);
                }}
                className={`py-1.5 rounded-lg transition ${clientAuthMode === 'login' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500'}`}
              >
                Client Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setClientAuthMode('register');
                  setClientAuthError(null);
                }}
                className={`py-1.5 rounded-lg transition ${clientAuthMode === 'register' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500'}`}
              >
                Create Client Account
              </button>
            </div>
            {clientAuthError && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-rose-700 font-bold">
                {clientAuthError}
              </div>
            )}
            {clientAuthMode === 'register' && (
              <div>
                <label className="block font-bold text-slate-700 mb-1">Company / Your Name</label>
                <input
                  type="text"
                  required
                  value={clientRegisterName}
                  onChange={(e) => setClientRegisterName(e.target.value)}
                  placeholder="e.g. Keyera Energy / Jane Smith"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5"
                />
              </div>
            )}
            <div>
              <label className="block font-bold text-slate-700 mb-1">Email Address</label>
              <input
                type="email"
                required
                value={clientLoginEmail}
                onChange={(e) => setClientLoginEmail(e.target.value)}
                placeholder="client@company.com"
                className="w-full rounded-xl border border-slate-300 px-3 py-2.5"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Password</label>
              <input
                type="password"
                required
                value={clientLoginPassword}
                onChange={(e) => setClientLoginPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-xl border border-slate-300 px-3 py-2.5"
              />
            </div>
            <button
              type="submit"
              disabled={clientAuthBusy}
              className="w-full py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-black shadow-sm"
            >
              {clientAuthBusy
                ? 'Signing In…'
                : clientAuthMode === 'register'
                  ? 'Create Client Account & Enter Portal'
                  : 'Sign In to Client Portal'}
            </button>
          </form>
        </div>
      ) : view === 'form' ? (
        /* ==================== DEDICATED CREATE DELIVERY FORM PAGE ==================== */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleSubmitRequest}
            className="lg:col-span-8 rounded-2xl bg-white border border-slate-200 p-5 sm:p-6 shadow-sm space-y-5"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <Truck className="w-4 h-4 text-sky-600" />
                  Create a New Delivery Request
                </h2>
                <p className="text-xs text-slate-500">
                  Sends directly to live dispatch and saves automatically to your company history.
                </p>
              </div>
              <span className="text-[10px] font-bold px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                Live Dispatch
              </span>
            </div>

            {/* Section 1: Company & Reference */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Requesting Company / Client *</label>
                <input
                  type="text"
                  required
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="e.g. Keyera Energy Corp."
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-semibold"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">PO / AFE / Ticket Number</label>
                <input
                  type="text"
                  value={poNumber}
                  onChange={(e) => setPoNumber(e.target.value)}
                  placeholder="e.g. PO-44910 / AFE-2026-09"
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Contact Phone</label>
                <input
                  type="text"
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  placeholder="780-555-0142"
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Contact Email (for invoices)</label>
                <input
                  type="email"
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  placeholder="dispatch@company.com"
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs"
                />
              </div>
            </div>

            {/* Section 2: Dispatch Provider & Priority */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {providers.length > 0 && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Dispatch Company</label>
                  <select
                    value={selectedProviderId}
                    onChange={(e) => setSelectedProviderId(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold"
                  >
                    <option value="">Default Dispatch Hub ({providers[0]?.companyName})</option>
                    {providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.companyName}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Vehicle Type Needed</label>
                <select
                  value={requestedVehicleType}
                  onChange={(e) => setRequestedVehicleType(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold"
                >
                  <option value="">Any Available Vehicle</option>
                  {DELIVERY_VEHICLE_TYPES.map((vt) => (
                    <option key={vt} value={vt}>
                      {vt}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Delivery Priority</label>
                <div className="grid grid-cols-3 gap-1.5">
                  {([
                    { id: 'standard', label: 'Standard' },
                    { id: 'rush', label: 'Rush / Hotshot' },
                    { id: 'scheduled', label: 'Scheduled' },
                  ] as const).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setPriority(p.id)}
                      className={`py-2 rounded-xl text-xs font-bold border transition ${
                        priority === p.id
                          ? p.id === 'rush'
                            ? 'bg-rose-600 text-white border-rose-600'
                            : 'bg-slate-900 text-white border-slate-900'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Section 3: Pickup & Dropoff (Address + Canadian LSD) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-slate-50 p-4 rounded-2xl border border-slate-200/80">
              <div className="space-y-2.5">
                <div className="text-xs font-extrabold text-sky-800 uppercase tracking-wider">1. Pickup Location</div>
                <input
                  type="text"
                  value={pickupAddress}
                  onChange={(e) => setPickupAddress(e.target.value)}
                  placeholder="Pickup Street Address or Yard Name"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={pickupLsd}
                  onChange={(e) => setPickupLsd(e.target.value)}
                  placeholder="Pickup LSD (e.g. 8-5-53-24-W4)"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-mono"
                />
                {pickupCoords && (
                  <div className="text-[11px] font-mono text-emerald-700 font-bold flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {pickupCoords.normalized} ({pickupCoords.lat.toFixed(4)}, {pickupCoords.lng.toFixed(4)})
                  </div>
                )}
              </div>

              <div className="space-y-2.5">
                <div className="text-xs font-extrabold text-emerald-800 uppercase tracking-wider">2. Dropoff Location</div>
                <input
                  type="text"
                  value={dropoffAddress}
                  onChange={(e) => setDropoffAddress(e.target.value)}
                  placeholder="Dropoff Address, Lease Site or Plant"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={dropoffLsd}
                  onChange={(e) => setDropoffLsd(e.target.value)}
                  placeholder="Dropoff LSD (e.g. 11-18-53-23-W4)"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-mono"
                />
                {dropoffCoords && (
                  <div className="text-[11px] font-mono text-emerald-700 font-bold flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {dropoffCoords.normalized} ({dropoffCoords.lat.toFixed(4)}, {dropoffCoords.lng.toFixed(4)})
                  </div>
                )}
              </div>
            </div>

            {/* Section 4: Load Details & Gate Notes */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-700 mb-1">Load / Freight Description *</label>
                <input
                  type="text"
                  required
                  value={itemDescription}
                  onChange={(e) => setItemDescription(e.target.value)}
                  placeholder="e.g. 2 Pallets Valve Parts, 1,200 lbs — Forklift on site"
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Delivery Required By (Date &amp; Time)</label>
                <input
                  type="datetime-local"
                  value={requiredBy}
                  onChange={(e) => setRequiredBy(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-700 mb-1">Special Instructions / Gate Codes / Safety Notes</label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Gate code #4412, H2S Alive required, call site supervisor 15 min prior..."
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Est. Hours</label>
                <input
                  type="number"
                  step="0.25"
                  min="0"
                  value={estHours}
                  onChange={(e) => setEstHours(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-mono"
                />
              </div>
            </div>

            {/* Section 5: TDG Placards Required & SDS Sheets */}
            <HazmatSdsSection
              placardsRequired={placardsRequired}
              onPlacardsRequiredChange={setPlacardsRequired}
              placardClasses={placardClasses}
              onPlacardClassesChange={setPlacardClasses}
              sdsSheets={sdsSheets}
              onSdsSheetsChange={setSdsSheets}
            />

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-sm font-extrabold shadow-sm flex items-center justify-center gap-2 transition"
            >
              <Truck className="w-4 h-4" />
              {submitting ? 'Submitting Delivery Request...' : 'Submit Delivery Request to Live Dispatch'}
            </button>
          </form>

          {/* Right Column: Live Cost Estimate Card */}
          <div className="lg:col-span-4 space-y-4">
            <div className="rounded-2xl bg-slate-900 text-white p-5 shadow-md space-y-4 sticky top-6">
              <div className="flex items-center justify-between border-b border-white/10 pb-3">
                <span className="text-xs font-extrabold uppercase tracking-wider text-sky-300">
                  Live Cost Estimate
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/10 text-emerald-300 uppercase">
                  {priority}
                </span>
              </div>

              <div className="space-y-2 text-xs font-mono">
                {activeProviderPricing.flatFeeActive && activeProviderPricing.flatFee > 0 && (
                  <div className="flex justify-between">
                    <span className="text-slate-400">Base Dispatch Fee</span>
                    <span>${activeProviderPricing.flatFee.toFixed(2)}</span>
                  </div>
                )}
                {activeProviderPricing.distanceRateActive && (
                  <div className="flex justify-between">
                    <span className="text-slate-400">
                      Distance ({liveEstimate.distUnits.toFixed(1)} {liveEstimate.distanceUnit} × ${activeProviderPricing.distanceRate.toFixed(2)})
                    </span>
                    <span>${liveEstimate.distanceCost.toFixed(2)}</span>
                  </div>
                )}
                {activeProviderPricing.hourlyRateActive && (
                  <div className="flex justify-between">
                    <span className="text-slate-400">
                      Time ({liveEstimate.hrs.toFixed(2)} hr × ${activeProviderPricing.hourlyRate.toFixed(2)})
                    </span>
                    <span>${liveEstimate.hourlyCost.toFixed(2)}</span>
                  </div>
                )}
                {liveEstimate.activeSurchargeLines.map((s) => (
                  <div key={s.name} className="flex justify-between text-amber-300">
                    <span>{s.name}</span>
                    <span>+${s.amount.toFixed(2)}</span>
                  </div>
                ))}
                {liveEstimate.activeCustomLines.map((c) => (
                  <div key={c.name} className="flex justify-between text-sky-300">
                    <span>{c.name}</span>
                    <span>+${c.amount.toFixed(2)}</span>
                  </div>
                ))}
                <div className="flex justify-between pt-2 border-t border-white/10">
                  <span className="text-slate-400">Subtotal</span>
                  <span>${liveEstimate.subtotal.toFixed(2)}</span>
                </div>
                {activeProviderPricing.taxRateActive && (
                  <div className="flex justify-between">
                    <span className="text-slate-400">Tax ({liveEstimate.taxRate}%)</span>
                    <span>${liveEstimate.tax.toFixed(2)}</span>
                  </div>
                )}
                <div className="flex justify-between pt-2.5 border-t border-white/20 text-base font-black text-emerald-400">
                  <span>Estimated Total</span>
                  <span>${liveEstimate.total.toFixed(2)}</span>
                </div>
              </div>

              <p className="text-[11px] text-amber-200/90 leading-relaxed">
                Dispatch reviews every booking first (for vehicle sizing, edits &amp; delivery window) and releases your official quote for approval in the portal.
              </p>

              {deliveries.length > 0 && (
                <div className="pt-3 border-t border-white/10 space-y-2">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Quick Re-Order from Past Deliveries
                  </div>
                  {deliveries.slice(0, 3).map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => handleReorder(d)}
                      className="w-full text-left p-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 transition flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-white truncate">
                          {d.dropoffAddress || d.dropoffLsd || d.itemDescription || d.invoiceNumber}
                        </div>
                        <div className="text-[10px] text-slate-400 font-mono">
                          {d.invoiceNumber} • ${d.invoiceTotal.toFixed(2)}
                        </div>
                      </div>
                      <RotateCcw className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* ==================== SAVED DELIVERIES, HISTORY & COST LEDGER ==================== */
        <div className="space-y-5">
          {/* Summary KPI Row */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-xs">
              <div className="text-[10px] font-bold uppercase text-slate-500 flex items-center gap-1">
                <FileText className="w-3.5 h-3.5 text-sky-600" /> Total Deliveries
              </div>
              <div className="text-2xl font-black text-slate-900 font-mono mt-1">{deliveries.length}</div>
              <div className="text-[10px] text-sky-600 font-semibold">{activeCount} active / pending</div>
            </div>
            <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-xs">
              <div className="text-[10px] font-bold uppercase text-slate-500 flex items-center gap-1">
                <Route className="w-3.5 h-3.5 text-indigo-600" /> Total Distance
              </div>
              <div className="text-2xl font-black text-indigo-700 font-mono mt-1">{totalKm.toFixed(1)} km</div>
              <div className="text-[10px] text-slate-400">GPS verified</div>
            </div>
            <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-xs">
              <div className="text-[10px] font-bold uppercase text-slate-500 flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-amber-600" /> Total Hours
              </div>
              <div className="text-2xl font-black text-amber-700 font-mono mt-1">{totalHours.toFixed(2)} hr</div>
              <div className="text-[10px] text-slate-400">logged time</div>
            </div>
            <div className="rounded-2xl bg-slate-900 text-white p-4 shadow-xs">
              <div className="text-[10px] font-bold uppercase text-emerald-300 flex items-center gap-1">
                <DollarSign className="w-3.5 h-3.5" /> Total Delivery Spend
              </div>
              <div className="text-2xl font-black font-mono mt-1">${totalSpend.toFixed(2)}</div>
              <div className="text-[10px] text-slate-400">all saved invoices</div>
            </div>
          </div>

          {/* Search + Status Filter */}
          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search Invoice #, PO/AFE, LSD, address or load..."
                className="w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 py-2 text-xs"
              />
            </div>
            <div className="flex items-center gap-1 bg-white p-1 rounded-xl border border-slate-200 text-xs">
              {(['all', 'pending', 'active', 'completed'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setStatusFilter(f)}
                  className={`px-3 py-1.5 rounded-lg font-bold capitalize transition ${
                    statusFilter === f ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>

          {/* Saved Delivery & Cost Cards */}
          {loading ? (
            <div className="p-8 rounded-2xl bg-white border border-slate-200 text-center text-xs text-slate-500">
              Loading saved company deliveries...
            </div>
          ) : filteredHistory.length === 0 ? (
            <div className="p-10 rounded-2xl bg-white border border-dashed border-slate-300 text-center space-y-3">
              <p className="text-sm text-slate-500">No saved deliveries match your filter yet.</p>
              <button
                type="button"
                onClick={() => setView('form')}
                className="px-4 py-2 rounded-xl bg-sky-600 text-white text-xs font-extrabold"
              >
                + Create First Delivery Request
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredHistory.map((job) => (
                <div
                  key={job.id}
                  className="rounded-2xl bg-white border border-slate-200 p-4 shadow-xs space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-extrabold text-sky-700">{job.invoiceNumber}</span>
                        {job.poNumber && (
                          <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                            PO: {job.poNumber}
                          </span>
                        )}
                        <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-sky-50 text-sky-800 border border-sky-200">
                          {job.status.replace('_', ' ')}
                        </span>
                        {job.requiredBy && (
                          <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200">
                            Required By: {new Date(job.requiredBy).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                          </span>
                        )}
                        <span className="text-[10px] text-slate-400">
                          {new Date(job.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <div className="text-sm font-extrabold text-slate-900 mt-1">
                        {job.itemDescription || job.customerName}
                      </div>
                    </div>

                    <div className="text-right">
                      {job.quoteStatus === 'pending_dispatch' ? (
                        <div>
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-extrabold">
                            <Clock className="w-3.5 h-3.5" />
                            Quote Pending Dispatch Review
                          </span>
                          <div className="text-[10px] text-slate-500 mt-1">
                            Dispatch will release your quote &amp; delivery window
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="text-lg font-black font-mono text-slate-900">
                            ${job.invoiceTotal.toFixed(2)}
                          </div>
                          <div className="text-[10px] font-mono text-slate-500">
                            {job.trackedKm.toFixed(2)} km × ${job.ratePerKm.toFixed(2)} • {job.trackedHours.toFixed(2)} hr × ${job.ratePerHour.toFixed(2)}
                          </div>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Quote Released by Dispatch — Awaiting Client Approval */}
                  {job.quoteStatus === 'quoted' && (
                    <div className="rounded-xl bg-sky-50 border-2 border-sky-300 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-0.5 text-xs">
                        <div className="font-black text-sky-900 flex items-center gap-1.5">
                          <CheckCircle2 className="w-4 h-4 text-sky-600" />
                          Dispatch Quote Ready — ${job.invoiceTotal.toFixed(2)}
                        </div>
                        {job.deliveryWindowStart && job.deliveryWindowEnd && (
                          <div className="font-mono text-[11px] text-sky-800">
                            Proposed Window:{' '}
                            <strong>
                              {new Date(job.deliveryWindowStart).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                              {' → '}
                              {new Date(job.deliveryWindowEnd).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                            </strong>
                          </div>
                        )}
                        {job.quoteNotes && <div className="text-slate-700">{job.quoteNotes}</div>}
                      </div>
                      <button
                        type="button"
                        disabled={approvingQuoteId === job.id}
                        onClick={() => handleClientApproveQuote(job.id, job.invoiceNumber)}
                        className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-black shadow-sm shrink-0"
                      >
                        {approvingQuoteId === job.id ? 'Approving…' : 'Approve Quote & Confirm'}
                      </button>
                    </div>
                  )}

                  {/* Approved Delivery Time & Window (set by Dispatch) */}
                  {job.quoteStatus === 'approved' && (job.deliveryWindowStart || job.scheduledPickupAt) && (
                    <div className="rounded-xl bg-indigo-50/70 border border-indigo-200 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 text-indigo-900 font-bold">
                        <Clock className="w-4 h-4 text-indigo-600 shrink-0" />
                        <span>
                          Confirmed Delivery Window:{' '}
                          <strong className="font-mono">
                            {new Date(job.deliveryWindowStart || job.scheduledPickupAt!).toLocaleString([], {
                              month: 'short',
                              day: 'numeric',
                              hour: 'numeric',
                              minute: '2-digit',
                            })}
                            {(job.deliveryWindowEnd || job.scheduledDropoffAt) &&
                              ` → ${new Date(job.deliveryWindowEnd || job.scheduledDropoffAt!).toLocaleTimeString([], {
                                hour: 'numeric',
                                minute: '2-digit',
                              })}`}
                          </strong>
                        </span>
                      </div>
                      {(job.assignedName || job.assignedVehicleType || job.requestedVehicleType) && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-indigo-800">
                          <Truck className="w-3.5 h-3.5" />
                          {job.assignedName || 'Driver Assigned'}
                          {(job.assignedVehicleType || job.requestedVehicleType) &&
                            ` • ${job.assignedVehicleType || job.requestedVehicleType}`}
                        </span>
                      )}
                    </div>
                  )}

                  {/* Live Map ETA to Arrival (shown after driver accepts the delivery!) */}
                  {(job.driverAckAt || job.status === 'en_route' || job.status === 'picked_up') &&
                    !['delivered', 'invoiced', 'canceled'].includes(job.status) && (
                      <div className="rounded-xl bg-emerald-50 border-2 border-emerald-300 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2">
                          <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                          <div>
                            <div className="font-black text-emerald-900">
                              {liveEtaByJob[job.id]
                                ? `Live Map ETA to Arrival: ${liveEtaByJob[job.id].etaTime} (${liveEtaByJob[job.id].durationLabel} • ${liveEtaByJob[job.id].distanceKm.toFixed(1)} km)`
                                : `Driver Accepted • Est. Arrival in ~${Math.max(0.25, job.trackedHours || 1).toFixed(1)} hrs`}
                            </div>
                            <div className="text-[11px] text-emerald-800">
                              {job.assignedName || 'Driver'}
                              {job.assignedVehicleType ? ` (${job.assignedVehicleType})` : ''}
                              {job.assignedIsLive ? ` • Live GPS (${job.assignedSpeedKmh} km/h)` : ' • Route-based map ETA'}
                            </div>
                          </div>
                        </div>
                        {job.assignedLat !== null && job.assignedLng !== null && (
                          <button
                            type="button"
                            onClick={() =>
                              onLocatePointOnMap(
                                job.assignedLat!,
                                job.assignedLng!,
                                `${job.assignedName} (${job.assignedVehicleType || 'Live Driver'})`,
                                job.assignedLsd
                              )
                            }
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold flex items-center gap-1"
                          >
                            <Navigation className="w-3 h-3" />
                            View Live Map
                          </button>
                        )}
                      </div>
                    )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs bg-slate-50 rounded-xl p-2.5 border border-slate-100">
                    <div>
                      <span className="text-[10px] font-bold uppercase text-slate-400 block">Pickup</span>
                      <span className="font-semibold text-slate-800">{job.pickupAddress || job.pickupLsd || '—'}</span>
                      {job.pickupLsd && job.pickupAddress && (
                        <span className="ml-1.5 font-mono text-[10px] text-sky-700">{job.pickupLsd}</span>
                      )}
                    </div>
                    <div>
                      <span className="text-[10px] font-bold uppercase text-slate-400 block">Dropoff</span>
                      <span className="font-semibold text-slate-800">{job.dropoffAddress || job.dropoffLsd || '—'}</span>
                      {job.dropoffLsd && job.dropoffAddress && (
                        <span className="ml-1.5 font-mono text-[10px] text-sky-700">{job.dropoffLsd}</span>
                      )}
                    </div>
                  </div>

                  <HazmatSdsBadges
                    placardsRequired={job.placardsRequired}
                    placardClasses={job.placardClasses}
                    sdsSheets={job.sdsSheets}
                  />

                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => handleReorder(job)}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Re-Order Route
                    </button>
                    <button
                      type="button"
                      onClick={() => handlePrintInvoice(job)}
                      className="px-3 py-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-800 text-xs font-bold flex items-center gap-1"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Print / PDF Cost Invoice
                    </button>
                    {job.dropoffLat !== null && job.dropoffLng !== null && (
                      <button
                        type="button"
                        onClick={() =>
                          onLocatePointOnMap(job.dropoffLat!, job.dropoffLng!, `${job.invoiceNumber} Dropoff`, job.dropoffLsd)
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-sky-400 text-slate-700 text-xs font-semibold flex items-center gap-1"
                      >
                        <MapPin className="w-3.5 h-3.5 text-sky-600" />
                        Dropoff Map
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
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 hover:border-emerald-400 text-emerald-800 text-xs font-bold flex items-center gap-1"
                      >
                        <Navigation className="w-3.5 h-3.5" />
                        Track Driver Live ({job.assignedSpeedKmh} km/h)
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
