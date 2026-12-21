import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Truck,
  Search,
  MapPin,
  Users,
  Send,
  Crosshair,
  RefreshCw,
  Navigation,
  CheckCircle2,
  Package,
  Info,
  X,
  Clock,
  Camera,
} from 'lucide-react';
import { gpsToLsd, lsdToGps, parseLsdString } from '../engine/lsdConverter.ts';
import { fetchRoadRoute, type RoadRouteResult } from '../engine/roadRouting.ts';
import {
  HazmatSdsSection,
  HazmatSdsBadges,
  type SdsSheetItem,
} from './HazmatSdsSection.tsx';
import { compressImageFileToDataUrl } from './DeliveryInvoiceAndPhotos.tsx';
import type { GeoCenterUser } from './AuthModal.tsx';

interface TeamMember {
  userId: number;
  uuid: string;
  displayName: string;
  email: string;
  role: string;
  isLive: boolean;
  isOnline: boolean;
  lat: number | null;
  lng: number | null;
  speedKmh: number;
  lsd: string;
  compass: string;
}

interface DeliveryJob {
  id: number;
  invoiceNumber: string;
  customerName: string;
  assignedUserId: number | null;
  assignedName: string;
  assignedLat: number | null;
  assignedLng: number | null;
  assignedSpeedKmh: number;
  pickupAddress: string;
  pickupLsd: string;
  pickupLat: number | null;
  pickupLng: number | null;
  dropoffAddress: string;
  dropoffLsd: string;
  dropoffLat: number | null;
  dropoffLng: number | null;
  itemDescription: string;
  placardsRequired?: boolean;
  placardClasses?: string;
  sdsSheets?: SdsSheetItem[];
  driverAckAt?: string | null;
  pickedUpAt?: string | null;
  requiredBy?: string | null;
  driverCommission?: number;
  status: string;
  trackedKm: number;
  invoiceTotal: number;
}

export interface DeliveryMapFocusPoint {
  lat: number;
  lng: number;
  label: string;
  lsd?: string;
  ts?: number;
}

interface DeliveryMapProps {
  user: GeoCenterUser | null;
  onOpenAuth: () => void;
  focusPoint?: DeliveryMapFocusPoint | null;
}

interface ResolvedLocation {
  label: string;
  lat: number;
  lng: number;
  lsd: string;
}

export function DeliveryMap({ user, onOpenAuth, focusPoint }: DeliveryMapProps) {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layersRef = useRef<L.FeatureGroup | null>(null);
  const draftRef = useRef<L.FeatureGroup | null>(null);
  const focusRef = useRef<L.FeatureGroup | null>(null);

  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryJob[]>([]);
  const [isDispatcher, setIsDispatcher] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const [clickMode, setClickMode] = useState<'none' | 'pickup' | 'dropoff'>('none');
  const [mobileInfoOpen, setMobileInfoOpen] = useState(false);
  const [activeListOpen, setActiveListOpen] = useState(false);
  const knownUnackedRef = useRef<Set<number>>(new Set());

  // Address / GPS / LSD search inputs
  const [pickupQuery, setPickupQuery] = useState('');
  const [dropoffQuery, setDropoffQuery] = useState('');
  const [pickupLoc, setPickupLoc] = useState<ResolvedLocation | null>(null);
  const [dropoffLoc, setDropoffLoc] = useState<ResolvedLocation | null>(null);
  const [draftRoute, setDraftRoute] = useState<RoadRouteResult | null>(null);
  const [jobRoutes, setJobRoutes] = useState<Record<number, RoadRouteResult>>({});
  const [searching, setSearching] = useState<'pickup' | 'dropoff' | null>(null);

  // Quick dispatch assignment fields
  const [customerName, setCustomerName] = useState('');
  const [itemDescription, setItemDescription] = useState('');
  const [requiredBy, setRequiredBy] = useState('');
  const [showMoreMapOptions, setShowMoreMapOptions] = useState(false);
  const [placardsRequired, setPlacardsRequired] = useState(false);
  const [placardClasses, setPlacardClasses] = useState('');
  const [sdsSheets, setSdsSheets] = useState<SdsSheetItem[]>([]);
  const [selectedDriverId, setSelectedDriverId] = useState<string>('');
  const [assigning, setAssigning] = useState(false);

  const clickModeRef = useRef(clickMode);
  clickModeRef.current = clickMode;

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  const fetchDispatchData = async () => {
    if (!user) return;
    try {
      const r = await fetch('/api/v1/modules/delivery/overview');
      if (r.ok) {
        const data = await r.json();
        setIsDispatcher(Boolean(data.isDispatcher));
        setTeamMembers(Array.isArray(data.teamMembers) ? data.teamMembers : []);
        const nextDeliveries: DeliveryJob[] = Array.isArray(data.deliveries) ? data.deliveries : [];
        // Notify dispatcher live if a driver just approved/accepted a pickup
        for (const d of nextDeliveries) {
          if (d.driverAckAt && knownUnackedRef.current.has(d.id)) {
            knownUnackedRef.current.delete(d.id);
            flash(`✓ ${d.assignedName || 'Driver'} accepted pickup ${d.invoiceNumber}!`);
          } else if (!d.driverAckAt && d.assignedUserId && ['dispatched', 'en_route'].includes(d.status)) {
            knownUnackedRef.current.add(d.id);
          }
        }
        setDeliveries(nextDeliveries);
      }
    } catch {
      // ignore offline
    }
  };

  useEffect(() => {
    fetchDispatchData();
    if (!user) return;
    const id = setInterval(fetchDispatchData, 5000);
    const onRefresh = () => fetchDispatchData();
    window.addEventListener('geocenter-delivery-refresh', onRefresh);
    return () => {
      clearInterval(id);
      window.removeEventListener('geocenter-delivery-refresh', onRefresh);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  // Resolve any Address, GPS pair ("53.5461, -113.4938"), or Canadian LSD ("8-5-53-24-W4")
  const resolveLocationInput = async (raw: string, which: 'pickup' | 'dropoff') => {
    const q = raw.trim();
    if (!q) return;
    setSearching(which);
    try {
      // 1. Check GPS coordinates (lat, lng)
      const gpsMatch = q.match(/^\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*$/);
      if (gpsMatch) {
        const lat = parseFloat(gpsMatch[1]);
        const lng = parseFloat(gpsMatch[2]);
        if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
          let lsd = '';
          try { lsd = gpsToLsd(lat, lng)?.parsed?.normalized || ''; } catch { /* ignore */ }
          const loc: ResolvedLocation = {
            label: `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
            lat,
            lng,
            lsd,
          };
          if (which === 'pickup') setPickupLoc(loc);
          else setDropoffLoc(loc);
          mapRef.current?.setView([lat, lng], 13, { animate: true });
          flash(`Pinned ${which} GPS (${lat.toFixed(4)}, ${lng.toFixed(4)})${lsd ? ` • ${lsd}` : ''}`);
          return;
        }
      }

      // 2. Check Canadian LSD
      const parsedLsd = parseLsdString(q);
      if (parsedLsd) {
        const res = lsdToGps(parsedLsd);
        const loc: ResolvedLocation = {
          label: parsedLsd.normalized,
          lat: res.center.lat,
          lng: res.center.lng,
          lsd: parsedLsd.normalized,
        };
        if (which === 'pickup') setPickupLoc(loc);
        else setDropoffLoc(loc);
        mapRef.current?.setView([loc.lat, loc.lng], 13, { animate: true });
        flash(`Pinned ${which} LSD ${parsedLsd.normalized}`);
        return;
      }

      // 3. Geocode street address via OpenStreetMap Nominatim
      const resp = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`
      );
      if (resp.ok) {
        const arr = (await resp.json()) as { lat: string; lon: string; display_name: string }[];
        if (arr[0]) {
          const lat = parseFloat(arr[0].lat);
          const lng = parseFloat(arr[0].lon);
          let lsd = '';
          try { lsd = gpsToLsd(lat, lng)?.parsed?.normalized || ''; } catch { /* ignore */ }
          const shortLabel = arr[0].display_name.split(',').slice(0, 3).join(', ');
          const loc: ResolvedLocation = { label: shortLabel, lat, lng, lsd };
          if (which === 'pickup') {
            setPickupLoc(loc);
            setPickupQuery(shortLabel);
          } else {
            setDropoffLoc(loc);
            setDropoffQuery(shortLabel);
          }
          mapRef.current?.setView([lat, lng], 14, { animate: true });
          flash(`Geocoded ${which}: ${shortLabel}`);
          return;
        }
      }
      flash(`Could not locate "${q}" — try a full address, GPS (lat, lng), or LSD.`);
    } finally {
      setSearching(null);
    }
  };

  // Initialize Leaflet Map
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    const initLat = user?.defaultMapLat ?? 53.5461;
    const initLng = user?.defaultMapLng ?? -113.4938;
    const initZoom = user?.defaultMapZoom ?? 10;

    const map = L.map(mapContainerRef.current, {
      center: [initLat, initLng],
      zoom: initZoom,
      zoomControl: true,
    });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    layersRef.current = L.featureGroup().addTo(map);
    draftRef.current = L.featureGroup().addTo(map);
    focusRef.current = L.featureGroup().addTo(map);
    mapRef.current = map;
    setTimeout(() => map.invalidateSize(), 200);

    map.on('click', (e: L.LeafletMouseEvent) => {
      const mode = clickModeRef.current;
      if (mode === 'none') return;
      const { lat, lng } = e.latlng;
      let lsd = '';
      try { lsd = gpsToLsd(lat, lng)?.parsed?.normalized || ''; } catch { /* ignore */ }
      const loc: ResolvedLocation = {
        label: `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
        lat,
        lng,
        lsd,
      };
      if (mode === 'pickup') {
        setPickupLoc(loc);
        setPickupQuery(lsd ? `${lsd} (${lat.toFixed(4)}, ${lng.toFixed(4)})` : loc.label);
      } else {
        setDropoffLoc(loc);
        setDropoffQuery(lsd ? `${lsd} (${lat.toFixed(4)}, ${lng.toFixed(4)})` : loc.label);
      }
      setClickMode('none');
      flash(`Dropped ${mode} pin on map${lsd ? ` (${lsd})` : ''}`);
    });

    return () => {
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fly to focused driver or delivery location when clicked from Delivery Board / Portal
  useEffect(() => {
    const map = mapRef.current;
    const fg = focusRef.current;
    if (!map || !fg || !focusPoint) return;
    fg.clearLayers();
    L.circleMarker([focusPoint.lat, focusPoint.lng], {
      radius: 20,
      color: '#0284c7',
      weight: 2,
      fillColor: '#0ea5e9',
      fillOpacity: 0.2,
      interactive: false,
    }).addTo(fg);
    const marker = L.circleMarker([focusPoint.lat, focusPoint.lng], {
      radius: 8,
      color: '#ffffff',
      weight: 3,
      fillColor: '#0284c7',
      fillOpacity: 1,
    })
      .bindPopup(
        `<b>${focusPoint.label}</b>${focusPoint.lsd ? `<br/><span style="font-family:monospace">${focusPoint.lsd}</span>` : ''}<br/><span style="font-family:monospace;font-size:11px">${focusPoint.lat.toFixed(5)}, ${focusPoint.lng.toFixed(5)}</span>`
      )
      .addTo(fg);
    map.setView([focusPoint.lat, focusPoint.lng], 14, { animate: true });
    marker.openPopup();
  }, [focusPoint?.lat, focusPoint?.lng, focusPoint?.label, focusPoint?.ts]);

  // Render Drivers & Active Deliveries onto Map
  useEffect(() => {
    const g = layersRef.current;
    if (!g) return;
    g.clearLayers();

    // 1. Render Online Drivers ONLY (strict off-duty privacy: offline users are never plotted on the map)
    for (const m of teamMembers) {
      if (!m.isOnline || m.lat === null || m.lng === null) continue;
      const color = m.isOnline ? '#10b981' : '#64748b';
      if (m.isOnline) {
        L.circleMarker([m.lat, m.lng], {
          radius: 18,
          color,
          weight: 1.5,
          fillColor: color,
          fillOpacity: 0.18,
          interactive: false,
        }).addTo(g);
      }
      L.circleMarker([m.lat, m.lng], {
        radius: 9,
        color: '#ffffff',
        weight: 3,
        fillColor: color,
        fillOpacity: 1,
      })
        .bindTooltip(
          `${m.isOnline ? '● ' : ''}${m.displayName} · ${m.speedKmh} km/h${m.lsd ? ` · ${m.lsd}` : ''}`,
          { permanent: m.isOnline, direction: 'top', offset: [0, -12], className: 'text-[10px] font-extrabold' }
        )
        .on('click', () => {
          setSelectedDriverId(String(m.userId));
          flash(`Selected driver ${m.displayName} for assignment`);
        })
        .addTo(g);
    }

    // 2. Render Active / Pending Delivery Routes (Pickup -> Dropoff + Driver -> Dropoff)
    for (const d of deliveries) {
      if (d.status === 'canceled' || d.status === 'invoiced') continue;
      if (d.pickupLat !== null && d.pickupLng !== null) {
        L.circleMarker([d.pickupLat, d.pickupLng], {
          radius: 7,
          color: '#ffffff',
          weight: 2,
          fillColor: '#0284c7',
          fillOpacity: 1,
        })
          .bindPopup(`<b>Pickup (${d.invoiceNumber})</b><br/>${d.customerName}<br/>${d.pickupAddress || d.pickupLsd}`)
          .addTo(g);
      }
      if (d.dropoffLat !== null && d.dropoffLng !== null) {
        L.circleMarker([d.dropoffLat, d.dropoffLng], {
          radius: 8,
          color: '#ffffff',
          weight: 2.5,
          fillColor: d.status === 'pending' ? '#f59e0b' : '#ec4899',
          fillOpacity: 1,
        })
          .bindTooltip(`${d.invoiceNumber} • ${d.customerName}`, { direction: 'top', offset: [0, -10] })
          .bindPopup(
            `<b>Dropoff (${d.invoiceNumber})</b><br/>Customer: ${d.customerName}<br/>Driver: ${d.assignedName || 'Unassigned'}<br/>${
              d.driverAckAt
                ? `<span style="color:#047857;font-weight:700">✓ Driver Accepted (${new Date(d.driverAckAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})</span><br/>`
                : d.assignedUserId && d.status === 'dispatched'
                  ? `<span style="color:#b45309;font-weight:700">⏳ Awaiting Driver Approval</span><br/>`
                  : ''
            }${d.dropoffAddress || d.dropoffLsd}`
          )
          .addTo(g);
      }
      if (d.pickupLat !== null && d.pickupLng !== null && d.dropoffLat !== null && d.dropoffLng !== null) {
        const cachedRoute = jobRoutes[d.id];
        const lineCoords: [number, number][] =
          cachedRoute && cachedRoute.geometry.length >= 2
            ? cachedRoute.geometry
            : [
                [d.pickupLat, d.pickupLng],
                [d.dropoffLat, d.dropoffLng],
              ];
        L.polyline(lineCoords, {
          color: d.status === 'pending' ? '#f59e0b' : '#0284c7',
          weight: cachedRoute?.source === 'osrm' ? 4 : 3,
          dashArray: cachedRoute?.source === 'osrm' ? undefined : '6 6',
          opacity: 0.88,
        })
          .bindTooltip(
            cachedRoute
              ? `${d.invoiceNumber}: ${cachedRoute.distanceKm.toFixed(1)} km • ${cachedRoute.durationLabel}`
              : d.invoiceNumber,
            { sticky: true }
          )
          .addTo(g);
      }
    }
  }, [teamMembers, deliveries, jobRoutes]);

  // Fetch real highway/road routes for active deliveries so they follow actual roads (not crow-flies!)
  useEffect(() => {
    let cancelled = false;
    const loadMissingRoutes = async () => {
      for (const d of deliveries) {
        if (d.status === 'canceled' || d.status === 'invoiced') continue;
        if (d.pickupLat === null || d.pickupLng === null || d.dropoffLat === null || d.dropoffLng === null) continue;
        if (jobRoutes[d.id]) continue;
        const res = await fetchRoadRoute(d.pickupLat, d.pickupLng, d.dropoffLat, d.dropoffLng);
        if (!cancelled) {
          setJobRoutes((prev) => ({ ...prev, [d.id]: res }));
        }
      }
    };
    loadMissingRoutes();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deliveries]);

  // Compute real road route (KM, driving hours & road polyline) whenever draft pickup & dropoff are set
  useEffect(() => {
    if (!pickupLoc || !dropoffLoc) {
      setDraftRoute(null);
      return;
    }
    let cancelled = false;
    fetchRoadRoute(pickupLoc.lat, pickupLoc.lng, dropoffLoc.lat, dropoffLoc.lng).then((res) => {
      if (!cancelled) {
        setDraftRoute(res);
        if (res.geometry.length >= 2 && mapRef.current) {
          mapRef.current.fitBounds(L.latLngBounds(res.geometry), { padding: [48, 48] });
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, [pickupLoc, dropoffLoc]);

  // Render Draft Pickup / Dropoff Pins & Real Road Route being assigned
  useEffect(() => {
    const dg = draftRef.current;
    if (!dg) return;
    dg.clearLayers();
    if (pickupLoc) {
      L.circleMarker([pickupLoc.lat, pickupLoc.lng], {
        radius: 9,
        color: '#ffffff',
        weight: 3,
        fillColor: '#0ea5e9',
        fillOpacity: 1,
      })
        .bindTooltip(`NEW PICKUP: ${pickupLoc.label}`, { permanent: true, direction: 'top', offset: [0, -12] })
        .addTo(dg);
    }
    if (dropoffLoc) {
      L.circleMarker([dropoffLoc.lat, dropoffLoc.lng], {
        radius: 9,
        color: '#ffffff',
        weight: 3,
        fillColor: '#10b981',
        fillOpacity: 1,
      })
        .bindTooltip(`NEW DROPOFF: ${dropoffLoc.label}`, { permanent: true, direction: 'top', offset: [0, -12] })
        .addTo(dg);
    }
    if (pickupLoc && dropoffLoc) {
      const coords: [number, number][] =
        draftRoute && draftRoute.geometry.length >= 2
          ? draftRoute.geometry
          : [
              [pickupLoc.lat, pickupLoc.lng],
              [dropoffLoc.lat, dropoffLoc.lng],
            ];
      L.polyline(coords, { color: '#0284c7', weight: 4.5, opacity: 0.92 }).addTo(dg);
    }
  }, [pickupLoc, dropoffLoc, draftRoute]);

  const handleAssignNewLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onOpenAuth();
      return;
    }
    if (!dropoffLoc && !pickupLoc) {
      flash('Enter an address/GPS/LSD or click the map to pin a location first.');
      return;
    }
    setAssigning(true);
    try {
      let estKm = draftRoute?.distanceKm ?? 0;
      let estHours = draftRoute?.durationHours ?? 0;
      if (pickupLoc && dropoffLoc && !draftRoute) {
        const route = await fetchRoadRoute(pickupLoc.lat, pickupLoc.lng, dropoffLoc.lat, dropoffLoc.lng);
        estKm = route.distanceKm;
        estHours = route.durationHours;
      }
      const resp = await fetch('/api/v1/modules/delivery/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: customerName.trim() || dropoffLoc?.label || pickupLoc?.label || 'Direct Dispatch',
          itemDescription: itemDescription.trim() || 'Dispatched from Live Delivery Map',
          assignedUserId: selectedDriverId ? Number(selectedDriverId) : user.id,
          pickupAddress: pickupLoc?.label || '',
          pickupLsd: pickupLoc?.lsd || '',
          pickupLat: pickupLoc?.lat ?? null,
          pickupLng: pickupLoc?.lng ?? null,
          dropoffAddress: dropoffLoc?.label || pickupLoc?.label || '',
          dropoffLsd: dropoffLoc?.lsd || pickupLoc?.lsd || '',
          dropoffLat: dropoffLoc?.lat ?? pickupLoc?.lat ?? null,
          dropoffLng: dropoffLoc?.lng ?? pickupLoc?.lng ?? null,
          requiredBy: requiredBy ? new Date(requiredBy).toISOString() : null,
          placardsRequired,
          placardClasses: placardClasses.trim(),
          sdsSheets,
          trackedKm: estKm,
          trackedHours: estHours,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        flash(data.error || 'Could not assign delivery.');
        return;
      }
      setCustomerName('');
      setItemDescription('');
      setRequiredBy('');
      setPlacardsRequired(false);
      setPlacardClasses('');
      setSdsSheets([]);
      setPickupLoc(null);
      setDropoffLoc(null);
      setPickupQuery('');
      setDropoffQuery('');
      flash(`Dispatched ${data.invoiceNumber} directly to driver!`);
      fetchDispatchData();
    } finally {
      setAssigning(false);
    }
  };

  const handleAssignPendingJob = async (jobId: number, driverId: number) => {
    const resp = await fetch(`/api/v1/modules/delivery/jobs/${jobId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assignedUserId: driverId, status: 'dispatched' }),
    });
    if (resp.ok) {
      flash('Assigned & live-dispatched to driver!');
      fetchDispatchData();
    }
  };

  const pendingJobs = deliveries.filter((d) => d.status === 'pending' || !d.assignedUserId);
  const activeAssignedJobs = deliveries.filter((d) => ['dispatched', 'en_route', 'picked_up'].includes(d.status) && d.assignedUserId);
  const allActiveJobs = deliveries.filter((d) => ['pending', 'dispatched', 'en_route', 'picked_up'].includes(d.status));

  const handleUpdateStatusFromMap = async (job: DeliveryJob, status: string, msg: string, acknowledge = false) => {
    const resp = await fetch(`/api/v1/modules/delivery/jobs/${job.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status, ...(acknowledge ? { acknowledge: true } : {}) }),
    });
    if (resp.ok) {
      flash(msg);
      fetchDispatchData();
    }
  };

  const handleMarkDeliveredFromMap = async (job: DeliveryJob) => {
    await handleUpdateStatusFromMap(job, 'delivered', `✓ Marked ${job.invoiceNumber} Delivered!`);
  };

  const handleDriverAddPhotoFromMap = async (job: DeliveryJob, files: FileList | null) => {
    if (!files || files.length === 0) return;
    try {
      const photos = [];
      for (const file of Array.from(files).slice(0, 4)) {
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
          lsd: job.dropoffLsd || '',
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
        flash(`📷 Sent ${photos.length} POD photo${photos.length > 1 ? 's' : ''} to Main Office Dispatch!`);
        fetchDispatchData();
      }
    } catch {
      flash('Could not upload delivery photo.');
    }
  };

  return (
    <div className="h-[100dvh] md:h-screen w-full flex flex-col lg:flex-row bg-slate-50 text-slate-900 overflow-hidden relative">
      {toast && (
        <div className="fixed top-4 right-4 z-[900] px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-bold shadow-xl">
          {toast}
        </div>
      )}

      {/* Left Dispatch & Information Panel: always visible on desktop (lg+), slide-over drawer on mobile/PWA so the map stays 100% full-screen! */}
      <div
        className={`${
          mobileInfoOpen
            ? 'fixed inset-0 z-[600] flex flex-col bg-white'
            : 'hidden'
        } lg:static lg:z-auto lg:flex lg:flex-col lg:w-[390px] shrink-0 bg-white lg:border-r border-slate-200 overflow-y-auto shadow-xs pb-20 lg:pb-0`}
      >
        <div className="p-4 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50/70 sticky top-0 z-10">
          <div>
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-sky-600 flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-sky-500 animate-pulse" />
              {isDispatcher ? 'Delivery Dispatch & Info' : 'My Assigned Deliveries'}
            </div>
            <h2 className="text-sm font-extrabold text-slate-900">
              {isDispatcher ? 'Assign Address, GPS or LSD to Drivers' : 'Commission, Picked Up & Delivered'}
            </h2>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={fetchDispatchData}
              className="p-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-600"
              title="Refresh live drivers & deliveries"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setMobileInfoOpen(false)}
              className="lg:hidden px-3 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-extrabold flex items-center gap-1"
            >
              <X className="w-3.5 h-3.5" />
              Map
            </button>
          </div>
        </div>

        {/* Active Dispatches & Driver Approval Status (live visible to dispatcher & driver) */}
        {activeAssignedJobs.length > 0 && (
          <div className="p-4 border-b border-slate-200 space-y-2 bg-sky-50/40">
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-sky-800 flex items-center gap-1.5">
              <Truck className="w-3.5 h-3.5 text-sky-600" />
              Active Dispatches ({activeAssignedJobs.length})
            </div>
            {activeAssignedJobs.slice(0, 6).map((job) => (
              <div key={job.id} className="p-2.5 rounded-xl bg-white border border-slate-200 shadow-2xs space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-extrabold text-slate-900 truncate">{job.customerName}</span>
                  {!isDispatcher && typeof job.driverCommission === 'number' ? (
                    <span className="font-mono text-xs font-black text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full shrink-0">
                      +${job.driverCommission.toFixed(2)}
                    </span>
                  ) : (
                    <span className="font-mono text-[10px] font-bold text-sky-700 shrink-0">{job.invoiceNumber}</span>
                  )}
                </div>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[11px] text-slate-600">
                    Driver: <strong className="text-slate-900">{job.assignedName || 'Unassigned'}</strong>
                  </span>
                  {job.driverAckAt ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-extrabold">
                      <CheckCircle2 className="w-3 h-3" />
                      Driver Accepted {new Date(job.driverAckAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-extrabold">
                      <Clock className="w-3 h-3" />
                      Awaiting Approval
                    </span>
                  )}
                </div>
                <div className="text-[10px] text-slate-500 truncate">
                  P: {job.pickupAddress || job.pickupLsd || '—'} → D: {job.dropoffAddress || job.dropoffLsd || '—'}
                </div>
                {job.requiredBy && (
                  <div className="text-[10px] font-extrabold text-indigo-700 flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    Required By: {new Date(job.requiredBy).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                  </div>
                )}
                <HazmatSdsBadges
                  placardsRequired={job.placardsRequired}
                  placardClasses={job.placardClasses}
                  sdsSheets={job.sdsSheets}
                />
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {!isDispatcher && !job.driverAckAt && (
                    <button
                      type="button"
                      onClick={() =>
                        handleUpdateStatusFromMap(job, 'en_route', `Accepted ${job.invoiceNumber}!`, true)
                      }
                      className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-extrabold"
                    >
                      Accept
                    </button>
                  )}
                  {job.status !== 'picked_up' && job.driverAckAt && (
                    <button
                      type="button"
                      onClick={() =>
                        handleUpdateStatusFromMap(job, 'picked_up', `Marked ${job.invoiceNumber} Picked Up!`, true)
                      }
                      className="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-[10px] font-extrabold"
                    >
                      Mark Picked Up
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleMarkDeliveredFromMap(job)}
                    className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[10px] font-extrabold"
                  >
                    Delivered
                  </button>
                  {isDispatcher && job.assignedUserId && (
                    <button
                      type="button"
                      onClick={async () => {
                        const r = await fetch(`/api/v1/modules/delivery/jobs/${job.id}`, {
                          method: 'PATCH',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ resendForApproval: true }),
                        });
                        if (r.ok) {
                          flash(`Resent ${job.invoiceNumber} to ${job.assignedName || 'driver'} for approval!`);
                          fetchDispatchData();
                        }
                      }}
                      className="px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-extrabold"
                      title="Re-prompt driver on their phone/app to approve this delivery"
                    >
                      Resend Approval
                    </button>
                  )}
                  {job.pickupLat !== null && job.pickupLng !== null && (
                    <button
                      type="button"
                      onClick={() => {
                        mapRef.current?.setView([job.pickupLat!, job.pickupLng!], 14, { animate: true });
                        setMobileInfoOpen(false);
                      }}
                      className="px-2 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 text-[10px] font-bold"
                    >
                      Show Pickup
                    </button>
                  )}
                  {job.dropoffLat !== null && job.dropoffLng !== null && (
                    <button
                      type="button"
                      onClick={() => {
                        mapRef.current?.setView([job.dropoffLat!, job.dropoffLng!], 14, { animate: true });
                        setMobileInfoOpen(false);
                      }}
                      className="px-2 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[10px] font-bold"
                    >
                      Show Dropoff
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Dispatch-Only Controls: Assign New Location, Incoming Company Requests & Fleet Roster (Hidden for Drivers/Team Members!) */}
        {isDispatcher && (
        <>
        {/* Assign New Location to Driver Form */}
        <form onSubmit={handleAssignNewLocation} className="p-4 space-y-3 border-b border-slate-200">
          {/* Pickup Address / GPS / LSD */}
          <div className="space-y-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-sky-700 flex items-center justify-between">
              <span>1. Pickup (Address, GPS or LSD)</span>
              <button
                type="button"
                onClick={() => {
                  const next = clickMode === 'pickup' ? 'none' : 'pickup';
                  setClickMode(next);
                  if (next !== 'none') setMobileInfoOpen(false);
                }}
                className={`px-2 py-0.5 rounded-md text-[10px] font-bold transition ${
                  clickMode === 'pickup'
                    ? 'bg-sky-600 text-white'
                    : 'bg-sky-50 text-sky-700 border border-sky-200 hover:bg-sky-100'
                }`}
              >
                {clickMode === 'pickup' ? 'Click Map Now...' : 'Pick on Map'}
              </button>
            </label>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={pickupQuery}
                onChange={(e) => setPickupQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    resolveLocationInput(pickupQuery, 'pickup');
                  }
                }}
                placeholder="Address, 53.546,-113.493, or 8-5-53-24-W4"
                className="flex-1 min-w-0 rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-sky-500"
              />
              <button
                type="button"
                onClick={() => resolveLocationInput(pickupQuery, 'pickup')}
                disabled={searching === 'pickup'}
                className="px-3 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shrink-0"
              >
                <Search className="w-3.5 h-3.5" />
              </button>
            </div>
            {pickupLoc && (
              <div className="text-[10px] font-mono text-sky-700 font-semibold flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3 shrink-0" />
                <span className="truncate">{pickupLoc.label}{pickupLoc.lsd ? ` • ${pickupLoc.lsd}` : ''}</span>
              </div>
            )}
          </div>

          {/* Dropoff Address / GPS / LSD */}
          <div className="space-y-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 flex items-center justify-between">
              <span>2. Dropoff (Address, GPS or LSD)</span>
              <button
                type="button"
                onClick={() => {
                  const next = clickMode === 'dropoff' ? 'none' : 'dropoff';
                  setClickMode(next);
                  if (next !== 'none') setMobileInfoOpen(false);
                }}
                className={`px-2 py-0.5 rounded-md text-[10px] font-bold transition ${
                  clickMode === 'dropoff'
                    ? 'bg-indigo-600 text-white'
                    : 'bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100'
                }`}
              >
                {clickMode === 'dropoff' ? 'Click Map Now...' : 'Pick on Map'}
              </button>
            </label>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={dropoffQuery}
                onChange={(e) => setDropoffQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    resolveLocationInput(dropoffQuery, 'dropoff');
                  }
                }}
                placeholder="Address, 53.578,-113.381, or 11-18-53-23-W4"
                className="flex-1 min-w-0 rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-indigo-500"
              />
              <button
                type="button"
                onClick={() => resolveLocationInput(dropoffQuery, 'dropoff')}
                disabled={searching === 'dropoff'}
                className="px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shrink-0"
              >
                <Search className="w-3.5 h-3.5" />
              </button>
            </div>
            {dropoffLoc && (
              <div className="text-[10px] font-mono text-indigo-700 font-semibold flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3 shrink-0" />
                <span className="truncate">{dropoffLoc.label}{dropoffLoc.lsd ? ` • ${dropoffLoc.lsd}` : ''}</span>
              </div>
            )}
          </div>

          <div>
            <label className="text-[10px] font-bold uppercase tracking-wider text-slate-600 block mb-1">
              3. Customer / Site Name
            </label>
            <input
              type="text"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="e.g. Keyera Energy / Lease Site"
              className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-sky-500"
            />
          </div>

          <button
            type="button"
            onClick={() => setShowMoreMapOptions((v) => !v)}
            className="w-full py-1.5 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 text-[11px] font-extrabold flex items-center justify-between transition"
          >
            <span>{showMoreMapOptions ? 'Hide More Options' : '+ More Options (Load, Required By, TDG/SDS)'}</span>
            {(placardsRequired || requiredBy || itemDescription) && (
              <span className="px-1.5 py-0.5 rounded bg-sky-600 text-white text-[9px] font-black">Set</span>
            )}
          </button>

          {showMoreMapOptions && (
            <div className="space-y-2.5 pt-1 border-t border-slate-100">
              <input
                type="text"
                value={itemDescription}
                onChange={(e) => setItemDescription(e.target.value)}
                placeholder="Load / Job Note (optional)"
                className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-sky-500"
              />
              <div className="space-y-1">
                <label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Delivery Required By (Optional)
                </label>
                <input
                  type="datetime-local"
                  value={requiredBy}
                  onChange={(e) => setRequiredBy(e.target.value)}
                  className="w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-1.5 text-xs font-mono text-slate-900 focus:bg-white focus:outline-none focus:border-sky-500"
                />
              </div>

              {/* TDG Placards Required & SDS Sheets (Compact) */}
              <HazmatSdsSection
                placardsRequired={placardsRequired}
                onPlacardsRequiredChange={setPlacardsRequired}
                placardClasses={placardClasses}
                onPlacardClassesChange={setPlacardClasses}
                sdsSheets={sdsSheets}
                onSdsSheetsChange={setSdsSheets}
                compact
              />
            </div>
          )}

          {/* Assign Driver / Team Member */}
          <div className="space-y-1">
            <label className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              3. Assign Directly to Online Driver / Team Member
            </label>
            <select
              value={selectedDriverId}
              onChange={(e) => setSelectedDriverId(e.target.value)}
              className="w-full rounded-xl bg-white border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-900 focus:outline-none focus:border-sky-500"
            >
              <option value="">Assign to Myself ({user?.displayName || 'Dispatcher'})</option>
              {teamMembers.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.isOnline ? '● ONLINE — ' : '○ Offline — '}
                  {m.displayName} ({m.role})
                  {m.speedKmh > 0 ? ` • ${m.speedKmh} km/h` : ''}
                </option>
              ))}
            </select>
          </div>

          {draftRoute && (
            <div className="rounded-xl bg-sky-50 border border-sky-200 px-3 py-2 flex items-center justify-between text-xs">
              <span className="font-bold text-sky-900">GPS Road Route</span>
              <span className="font-mono font-extrabold text-sky-700">
                {draftRoute.distanceKm.toFixed(1)} km • {draftRoute.durationLabel} ({draftRoute.durationHours.toFixed(2)} hr)
              </span>
            </div>
          )}

          <button
            type="submit"
            disabled={assigning}
            className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 shadow-sm transition"
          >
            <Send className="w-3.5 h-3.5 text-sky-400" />
            {assigning ? 'Dispatching...' : 'Assign Location & Live Dispatch'}
          </button>
        </form>

        {/* Incoming Company Requests Queue (1-click Assign to Driver) */}
        {pendingJobs.length > 0 && (
          <div className="p-4 border-b border-slate-200 space-y-2 bg-amber-50/40">
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-amber-800 flex items-center gap-1.5">
              <Package className="w-3.5 h-3.5 text-amber-600" />
              Incoming Company Requests ({pendingJobs.length})
            </div>
            {pendingJobs.map((job) => (
              <div key={job.id} className="p-2.5 rounded-xl bg-white border border-amber-200 shadow-2xs space-y-1.5 text-xs">
                <div className="flex justify-between gap-2 font-bold text-slate-900">
                  <span className="truncate">{job.customerName}</span>
                  <span className="font-mono text-amber-700 text-[10px]">{job.invoiceNumber}</span>
                </div>
                <div className="text-[10px] text-slate-600 truncate">
                  Dropoff: {job.dropoffAddress || job.dropoffLsd || '—'}
                </div>
                <HazmatSdsBadges
                  placardsRequired={job.placardsRequired}
                  placardClasses={job.placardClasses}
                  sdsSheets={job.sdsSheets}
                />
                <div className="flex gap-1.5">
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      if (e.target.value) handleAssignPendingJob(job.id, Number(e.target.value));
                    }}
                    className="flex-1 rounded-lg bg-slate-50 border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-800"
                  >
                    <option value="">Assign to Driver...</option>
                    {teamMembers.map((m) => (
                      <option key={m.userId} value={m.userId}>
                        {m.isOnline ? '● ' : '○ '}{m.displayName}
                      </option>
                    ))}
                  </select>
                  {job.dropoffLat !== null && job.dropoffLng !== null && (
                    <button
                      type="button"
                      onClick={() => mapRef.current?.setView([job.dropoffLat!, job.dropoffLng!], 14, { animate: true })}
                      className="px-2 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200"
                      title="Locate on map"
                    >
                      <MapPin className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Online Drivers & Fleet Roster */}
        <div className="p-4 space-y-2 flex-1">
          <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 flex items-center justify-between">
            <span className="flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-sky-600" />
              Drivers &amp; Team ({teamMembers.length})
            </span>
            <span className="text-emerald-600 font-bold">{teamMembers.filter((m) => m.isOnline).length} online</span>
          </div>
          {teamMembers.map((m) => (
            <div
              key={m.userId}
              className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2 text-xs"
            >
              <div className="min-w-0">
                <div className="font-bold text-slate-900 flex items-center gap-1.5 truncate">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      m.isOnline ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
                    }`}
                  />
                  <span className="truncate">{m.displayName}</span>
                </div>
                <div className="text-[10px] font-mono text-slate-500 truncate">
                  {m.isOnline ? `${m.speedKmh} km/h` : 'Offline'}
                  {m.lsd ? ` • ${m.lsd}` : ''}
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDriverId(String(m.userId));
                    flash(`Selected ${m.displayName} for dispatch`);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-700 text-[10px] font-bold"
                >
                  Select
                </button>
                {m.lat !== null && m.lng !== null && (
                  <button
                    type="button"
                    onClick={() => {
                      const map = mapRef.current;
                      const fg = focusRef.current;
                      if (map && fg) {
                        fg.clearLayers();
                        const mk = L.circleMarker([m.lat!, m.lng!], {
                          radius: 16,
                          color: '#10b981',
                          weight: 2.5,
                          fillColor: '#10b981',
                          fillOpacity: 0.2,
                        })
                          .bindPopup(
                            `<b>${m.displayName}</b> (${m.role})<br/>${m.isOnline ? `${m.speedKmh} km/h • ONLINE` : 'Offline'}${m.lsd ? `<br/><span style="font-family:monospace">${m.lsd}</span>` : ''}`
                          )
                          .addTo(fg);
                        map.setView([m.lat!, m.lng!], 15, { animate: true });
                        mk.openPopup();
                      }
                      setMobileInfoOpen(false);
                      flash(`Centered Delivery Map on ${m.displayName}`);
                    }}
                    className="p-1.5 rounded-lg bg-white border border-slate-200 hover:border-sky-400 text-slate-700"
                    title="Locate driver on Delivery Map"
                  >
                    <Crosshair className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
        </>
        )}
      </div>

      {/* Right Full-Screen Live Delivery Map (100% full screen on mobile/PWA!) */}
      <div className="flex-1 relative w-full h-full">
        <div ref={mapContainerRef} className="w-full h-full z-0" />

        {/* Mobile / PWA Floating Information & Dispatch Button */}
        <button
          type="button"
          onClick={() => setMobileInfoOpen(true)}
          className="lg:hidden absolute top-3 left-14 z-[430] px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-extrabold shadow-lg flex items-center gap-1.5 border border-white/25"
        >
          <Info className="w-4 h-4" />
          <span>Information</span>
          {(activeAssignedJobs.length + pendingJobs.length) > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-white text-sky-700 text-[10px] font-black leading-none">
              {activeAssignedJobs.length + pendingJobs.length}
            </span>
          )}
        </button>

        {clickMode !== 'none' && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-[450] px-4 py-2 rounded-full bg-slate-900 text-white text-xs font-bold shadow-xl flex items-center gap-2">
            <Navigation className="w-3.5 h-3.5 text-sky-400" />
            <span>Click anywhere on the map to place the {clickMode.toUpperCase()} pin</span>
            <button
              type="button"
              onClick={() => setClickMode('none')}
              className="ml-1 px-2 py-0.5 rounded-full bg-white/15 hover:bg-white/25 text-[10px]"
            >
              Cancel
            </button>
          </div>
        )}

        {/* Map Legend Overlay */}
        <div className="absolute bottom-4 left-3 z-[420] px-3 py-1.5 rounded-xl bg-white/95 backdrop-blur border border-slate-200 text-[11px] font-semibold text-slate-700 flex flex-wrap items-center gap-3 shadow-md">
          <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> Online Driver</span>
          <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-sky-500" /> Pickup</span>
          <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-pink-500" /> Active Dropoff</span>
          <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-amber-500" /> Pending Request</span>
        </div>

        {/* Top-Right Clickable Active Deliveries Counter & Popover */}
        <div className="absolute top-3 right-3 z-[440] flex flex-col items-end gap-2 max-w-[calc(100vw-24px)]">
          <button
            type="button"
            onClick={() => setActiveListOpen((v) => !v)}
            className={`px-3.5 py-2 rounded-xl backdrop-blur border text-xs font-extrabold flex items-center gap-2 shadow-md transition ${
              activeListOpen
                ? 'bg-sky-600 text-white border-sky-500'
                : 'bg-white/95 hover:bg-sky-50 border-slate-200 text-slate-900'
            }`}
          >
            <Truck className={`w-4 h-4 ${activeListOpen ? 'text-white' : 'text-sky-600'}`} />
            <span>
              {allActiveJobs.length} Active {allActiveJobs.length === 1 ? 'Delivery' : 'Deliveries'}
            </span>
          </button>

          {activeListOpen && (
            <div className="w-[340px] sm:w-[380px] max-w-[calc(100vw-24px)] max-h-[70vh] rounded-2xl bg-white/98 backdrop-blur border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
              <div className="px-3.5 py-2.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
                <div className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                  <Truck className="w-3.5 h-3.5 text-sky-600" />
                  All Active Deliveries ({allActiveJobs.length})
                </div>
                <button
                  type="button"
                  onClick={() => setActiveListOpen(false)}
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70"
                  title="Close active deliveries"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-2.5 space-y-2 overflow-y-auto">
                {allActiveJobs.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    No active deliveries right now.
                  </div>
                ) : (
                  allActiveJobs.map((job) => {
                    const cachedRoute = jobRoutes[job.id];
                    return (
                      <div
                        key={job.id}
                        className="p-3 rounded-xl bg-slate-50/80 border border-slate-200 space-y-2 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-mono text-[11px] font-extrabold text-sky-700">
                                {job.invoiceNumber}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${
                                  job.status === 'en_route'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : job.status === 'pending'
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-sky-100 text-sky-800'
                                }`}
                              >
                                {job.status.replace('_', ' ')}
                              </span>
                            </div>
                            <div className="font-extrabold text-slate-900 truncate mt-0.5">
                              {job.customerName}
                            </div>
                          </div>
                          {job.driverAckAt ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-extrabold shrink-0">
                              <CheckCircle2 className="w-3 h-3" />
                              Accepted
                            </span>
                          ) : job.assignedUserId ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-extrabold shrink-0">
                              <Clock className="w-3 h-3" />
                              Pending Ack
                            </span>
                          ) : null}
                        </div>

                        <div className="space-y-1 text-[11px] bg-white rounded-lg p-2 border border-slate-100">
                          <div className="truncate">
                            <span className="font-bold text-sky-700">P:</span>{' '}
                            <span className="text-slate-800">{job.pickupAddress || job.pickupLsd || '—'}</span>
                          </div>
                          <div className="truncate">
                            <span className="font-bold text-emerald-700">D:</span>{' '}
                            <span className="text-slate-800">{job.dropoffAddress || job.dropoffLsd || '—'}</span>
                          </div>
                          <div className="flex items-center justify-between text-[10px] text-slate-500 pt-0.5 border-t border-slate-100">
                            <span>
                              Driver: <strong className="text-slate-800">{job.assignedName || 'Unassigned'}</strong>
                              {job.assignedSpeedKmh > 0 ? ` (${job.assignedSpeedKmh} km/h)` : ''}
                            </span>
                            <span className="font-mono font-bold text-sky-700">
                              {cachedRoute
                                ? `${cachedRoute.distanceKm.toFixed(1)} km · ${cachedRoute.durationLabel}`
                                : job.trackedKm > 0
                                  ? `${job.trackedKm.toFixed(1)} km`
                                  : ''}
                            </span>
                          </div>
                        </div>

                        <HazmatSdsBadges
                          placardsRequired={job.placardsRequired}
                          placardClasses={job.placardClasses}
                          sdsSheets={job.sdsSheets}
                        />

                        <div className="flex flex-wrap items-center gap-1.5">
                          {job.pickupLat !== null && job.pickupLng !== null && job.dropoffLat !== null && job.dropoffLng !== null && (
                            <button
                              type="button"
                              onClick={() => {
                                const pts =
                                  cachedRoute && cachedRoute.geometry.length >= 2
                                    ? cachedRoute.geometry
                                    : ([
                                        [job.pickupLat!, job.pickupLng!],
                                        [job.dropoffLat!, job.dropoffLng!],
                                      ] as [number, number][]);
                                mapRef.current?.fitBounds(L.latLngBounds(pts), { padding: [50, 50] });
                                setActiveListOpen(false);
                              }}
                              className="px-2 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-[10px] font-extrabold"
                            >
                              Fit Route
                            </button>
                          )}
                          {job.pickupLat !== null && job.pickupLng !== null && (
                            <button
                              type="button"
                              onClick={() => {
                                mapRef.current?.setView([job.pickupLat!, job.pickupLng!], 14, { animate: true });
                                setActiveListOpen(false);
                              }}
                              className="px-2 py-1 rounded-lg bg-white hover:bg-sky-50 border border-slate-200 text-sky-700 text-[10px] font-bold"
                            >
                              Pickup
                            </button>
                          )}
                          {job.dropoffLat !== null && job.dropoffLng !== null && (
                            <button
                              type="button"
                              onClick={() => {
                                mapRef.current?.setView([job.dropoffLat!, job.dropoffLng!], 14, { animate: true });
                                setActiveListOpen(false);
                              }}
                              className="px-2 py-1 rounded-lg bg-white hover:bg-emerald-50 border border-slate-200 text-emerald-700 text-[10px] font-bold"
                            >
                              Dropoff
                            </button>
                          )}
                          {(job.dropoffLat !== null || job.dropoffAddress || job.pickupLat !== null || job.pickupAddress) && (
                            <button
                              type="button"
                              onClick={() => {
                                const dest =
                                  job.status === 'en_route' && job.dropoffLat !== null && job.dropoffLng !== null
                                    ? `${job.dropoffLat},${job.dropoffLng}`
                                    : job.pickupLat !== null && job.pickupLng !== null
                                      ? `${job.pickupLat},${job.pickupLng}`
                                      : encodeURIComponent(job.dropoffAddress || job.pickupAddress || '');
                                if (dest) {
                                  window.open(`https://www.google.com/maps/dir/?api=1&destination=${dest}`, '_blank', 'noopener,noreferrer');
                                }
                              }}
                              className="px-2 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-bold inline-flex items-center gap-1"
                            >
                              <Navigation className="w-3 h-3 text-sky-600" />
                              Navigate
                            </button>
                          )}
                          <label className="cursor-pointer px-2 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-700 text-[10px] font-bold inline-flex items-center gap-1">
                            <Camera className="w-3 h-3" />
                            + Photo
                            <input
                              type="file"
                              accept="image/*"
                              capture="environment"
                              multiple
                              onChange={(e) => {
                                handleDriverAddPhotoFromMap(job, e.target.files);
                                e.target.value = '';
                              }}
                              className="hidden"
                            />
                          </label>
                          {!isDispatcher && !job.driverAckAt && (
                            <button
                              type="button"
                              onClick={() =>
                                handleUpdateStatusFromMap(job, 'en_route', `Accepted ${job.invoiceNumber}!`, true)
                              }
                              className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-extrabold"
                            >
                              Accept
                            </button>
                          )}
                          {job.status !== 'picked_up' && job.status !== 'delivered' && (
                            <button
                              type="button"
                              onClick={() =>
                                handleUpdateStatusFromMap(job, 'picked_up', `Marked ${job.invoiceNumber} Picked Up!`, true)
                              }
                              className="px-2 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-[10px] font-extrabold"
                            >
                              Picked Up
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleMarkDeliveredFromMap(job)}
                            className="ml-auto px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[10px] font-bold inline-flex items-center gap-1"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            Delivered
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
