import { useEffect, useState } from 'react';
import {
  Globe2,
  ArrowLeftRight,
  Map as MapIcon,
  Camera,
  FileStack,
  Compass,
  Code2,
  CheckCircle2,
  FileSpreadsheet,
  Layers,
  LogOut,
  Coins,
  User,
  FolderKanban,
  Grid2x2,
  Shield,
  Flame,
  Wand2,
  ArrowRight,
  Mountain,
  Calculator,
  Users,
  Menu,
  X,
  SlidersHorizontal,
  Smartphone,
  Palette,
} from 'lucide-react';
import { parseUploadedFiles, type ParsedDataset } from './engine/geoConverter.ts';
import { SAMPLE_DATASETS } from './data/sampleDatasets.ts';
import { ConverterWorkspace } from './components/ConverterWorkspace.tsx';
import { MapViewer, type ElevationFocusPoint } from './components/MapViewer.tsx';
import { PhotosToMap } from './components/PhotosToMap.tsx';
import { FormatsDirectory } from './components/FormatsDirectory.tsx';
import { CrsDirectory } from './components/CrsDirectory.tsx';
import { ApiDocsPlayground } from './components/ApiDocsPlayground.tsx';
import { PricingModal } from './components/PricingModal.tsx';
import { AuthModal, type GeoCenterUser } from './components/AuthModal.tsx';
import { ProfileModal } from './components/ProfileModal.tsx';
import { ProjectWorkbench } from './components/ProjectWorkbench.tsx';
import { LsdConverter } from './components/LsdConverter.tsx';
import { CoordinateKingTools } from './components/CoordinateKingTools.tsx';
import { ConnectHub } from './components/ConnectHub.tsx';
import { InstallAppBanner } from './components/InstallAppBanner.tsx';
import { AdminDashboard } from './components/AdminDashboard.tsx';
import { LegalModal, type LegalTab } from './components/LegalModal.tsx';
import { CookieConsentBanner } from './components/CookieConsentBanner.tsx';
import { GeoDudeChat } from './components/GeoDudeChat.tsx';
import type { SavedMapProject } from './components/SaveProjectModal.tsx';
import { useCredits } from './context/CreditsContext.tsx';

type TabId = 'converter' | 'map' | 'lsd' | 'survey' | 'connect' | 'workbench' | 'photos' | 'formats' | 'crs' | 'api' | 'admin';

const NAV_TABS: { id: TabId; label: string; desc: string; icon: typeof ArrowLeftRight }[] = [
  { id: 'converter', label: 'Converter', desc: '126 GIS, CAD & Raster formats', icon: ArrowLeftRight },
  { id: 'map', label: 'Map', desc: 'Wells, Pipelines, Ships & Land', icon: MapIcon },
  { id: 'lsd', label: 'LSD', desc: 'Canadian ATS/DLS ↔ GPS', icon: Grid2x2 },
  { id: 'survey', label: 'Survey', desc: 'WGS-84 Geodesy & UTM tools', icon: Calculator },
  { id: 'connect', label: 'Connect', desc: 'Sync & share across devices', icon: Users },
  { id: 'workbench', label: 'Workbench', desc: 'Saved projects & folders', icon: FolderKanban },
  { id: 'photos', label: 'Photos', desc: 'EXIF GPS photos to map', icon: Camera },
  { id: 'formats', label: 'Formats', desc: 'Supported file directory', icon: FileStack },
  { id: 'crs', label: 'CRS', desc: '7,000+ coordinate systems', icon: Compass },
  { id: 'api', label: 'API', desc: 'REST API & playground', icon: Code2 },
];

interface OsmAuthStatus {
  configured: boolean;
  authenticated: boolean;
  user: { id: number; displayName: string; avatarUrl?: string } | null;
}

const ACTIVE_DATASETS_KEY = 'my_geocenter_active_datasets_v1';
const TRANSIENT_LIVE_LAYER_IDS = new Set([
  'live-ais-ships',
  'live-road-cams',
  'live-road-events',
  'live-storm-alerts',
  'live-wildfires',
]);

export default function App() {
  const { account, openPricing, refreshCredits } = useCredits();
  const [activeTab, setActiveTab] = useState<TabId>('converter');
  const [datasets, setDatasets] = useState<ParsedDataset[]>(() => {
    try {
      const raw = localStorage.getItem(ACTIVE_DATASETS_KEY);
      return raw ? (JSON.parse(raw) as ParsedDataset[]) : [];
    } catch {
      return [];
    }
  });
  const [mapFocusId, setMapFocusId] = useState<string | null>(null);
  const [osmStatus, setOsmStatus] = useState<OsmAuthStatus | null>(null);
  const [authUser, setAuthUser] = useState<GeoCenterUser | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [pendingProject, setPendingProject] = useState<SavedMapProject | null>(null);
  const [pendingElevationFocus, setPendingElevationFocus] = useState<ElevationFocusPoint | null>(null);
  const [legalTab, setLegalTab] = useState<LegalTab | null>(null);
  const [cookieSettingsOpen, setCookieSettingsOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mapMenuOpen, setMapMenuOpen] = useState(false);
  const [trackingLightbox, setTrackingLightbox] = useState<{ src: string; title: string; subtitle: string } | null>(null);
  const [profileModal, setProfileModal] = useState<{ open: boolean; onboarding: boolean }>({
    open: false,
    onboarding: false,
  });

  const allNavTabs = [
    ...NAV_TABS,
    ...(authUser?.isAdmin
      ? [{ id: 'admin' as TabId, label: 'Admin', desc: 'Users & system control', icon: Shield }]
      : []),
  ];
  const currentTabMeta = allNavTabs.find((t) => t.id === activeTab) || NAV_TABS[0];
  const selectTab = (id: TabId) => {
    setActiveTab(id);
    setMobileMenuOpen(false);
    setMapMenuOpen(false);
  };

  // Persist user's active layers, points & sketches across browser refreshes
  useEffect(() => {
    try {
      const persistable = datasets.filter((d) => !TRANSIENT_LIVE_LAYER_IDS.has(d.id));
      localStorage.setItem(ACTIVE_DATASETS_KEY, JSON.stringify(persistable));
    } catch {
      // Ignore quota errors for very large uploaded files
    }
  }, [datasets]);

  // Sync user's UUID into the browser URL (/u/<uuid>) whenever signed in
  useEffect(() => {
    const query = window.location.search || '';
    if (authUser?.uuid) {
      const targetPath = `/u/${authUser.uuid}`;
      if (window.location.pathname !== targetPath) {
        window.history.replaceState(null, '', `${targetPath}${query}`);
      }
    } else if (window.location.pathname.startsWith('/u/')) {
      window.history.replaceState(null, '', `/${query}`);
    }
  }, [authUser?.uuid]);

  useEffect(() => {
    fetch('/api/v1/osm/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) setOsmStatus(data);
      })
      .catch(() => {});

    fetch('/api/v1/auth/me')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.authenticated && data.user) setAuthUser(data.user);
      })
      .catch(() => {});
  }, []);

  // Automatically sync cloud-saved layers, tracks & lines from account onto Web/App whenever signed in
  useEffect(() => {
    if (!authUser) return;
    fetch('/api/v1/datasets')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!Array.isArray(data?.datasets) || data.datasets.length === 0) return;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const cloudDs: ParsedDataset[] = data.datasets.map((d: any) => ({
          id: String(d.id),
          name: d.name,
          sourceFormat: d.source_format || 'Cloud Layer',
          dataType: d.data_type || 'vector',
          detectedCrs: d.detected_crs || 'EPSG:4326',
          featureCount: Number(d.feature_count || 0),
          sizeBytes: Number(d.size_bytes || 0),
          geometryTypes: d.geometry_types || [],
          columns: d.columns || [],
          bbox: d.bbox || undefined,
          geojson: d.geojson || undefined,
          rasterInfo: d.raster_meta || undefined,
          warnings: [],
        }));
        setDatasets((prev) => {
          const seen = new Set(prev.map((x) => x.id));
          const merged = [...prev];
          for (const cd of cloudDs) {
            if (!seen.has(cd.id)) merged.push(cd);
          }
          return merged;
        });
      })
      .catch(() => {});
  }, [authUser?.id]);

  const handleAccountLogout = async () => {
    await fetch('/api/v1/auth/logout', { method: 'POST' });
    setAuthUser(null);
    refreshCredits();
  };

  const handleOsmLogout = async () => {
    await fetch('/api/v1/osm/logout', { method: 'POST' });
    setOsmStatus((prev) => (prev ? { ...prev, authenticated: false, user: null } : null));
  };

  const handleOpenInMap = (datasetId: string) => {
    setMapFocusId(datasetId);
    setActiveTab('map');
  };

  const handleLoadSampleForMap = async () => {
    const sample = SAMPLE_DATASETS[0];
    const file = new File([sample.content], sample.fileName, { type: sample.mimeType });
    const parsed = await parseUploadedFiles([file]);
    setDatasets((prev) => [...prev, ...parsed]);
    if (parsed[0]) setMapFocusId(parsed[0].id);
  };

  return (
    <div className="min-h-screen flex flex-col topo-bg">
      {/* iPhone & Android PWA Install Banner (hidden on full-page Map) */}
      {activeTab !== 'map' && <InstallAppBanner />}

      {/* Top Navbar (hidden on mobile when on full-page Map so the map fills the entire screen) */}
      <header
        className={`${
          activeTab === 'map' ? 'hidden md:block' : ''
        } sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-slate-200/80`}
      >
        <div className="max-w-[1440px] mx-auto px-3 sm:px-5 h-16 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => selectTab('converter')}
            className="flex items-center gap-2 text-left group shrink-0"
          >
            <img
              src="/logo.jpg"
              alt="My GeoCenter Logo"
              className="w-9 h-9 rounded-xl object-cover shadow-md shadow-sky-900/20 ring-1 ring-slate-900/10 group-hover:scale-105 transition"
            />
            <div className="hidden xl:block">
              <div className="font-extrabold text-slate-900 tracking-tight leading-none text-sm">
                My GeoCenter
              </div>
              <div className="text-[10px] font-medium text-slate-500 mt-0.5">
                GIS • CAD • Raster
              </div>
            </div>
            <div className="xl:hidden">
              <div className="font-extrabold text-slate-900 tracking-tight leading-none text-sm">
                My GeoCenter
              </div>
              <div className="md:hidden text-[10px] font-semibold text-sky-600 mt-0.5">
                {currentTabMeta.label}
              </div>
            </div>
          </button>

          <nav className="hidden md:flex items-center gap-0.5 sm:gap-1 min-w-0 overflow-x-auto no-scrollbar">
            {allNavTabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => selectTab(tab.id)}
                  className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition ${
                    isActive
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  {tab.label}
                  {tab.id === 'map' && datasets.length > 0 && (
                    <span
                      className={`ml-0.5 px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                        isActive ? 'bg-sky-500 text-white' : 'bg-sky-100 text-sky-700'
                      }`}
                    >
                      {datasets.length}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Credits Balance Pill + Account + Mobile Menu Button */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => openPricing()}
              className={`px-2.5 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1 whitespace-nowrap transition ${
                account.balance <= 0.75
                  ? 'bg-rose-50 border-rose-300 text-rose-700 hover:bg-rose-100'
                  : 'bg-amber-50 border-amber-200 text-amber-900 hover:border-amber-400'
              }`}
              title="View credits, usage history & pricing plans"
            >
              <Coins className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span className="font-mono">{account.balance.toFixed(2)}</span>
              <span className="text-[11px] opacity-70 hidden lg:inline">/ {account.maxCredits} cr</span>
            </button>

            {authUser ? (
              <div className="flex items-center gap-0.5 pl-1.5 pr-1 py-1 rounded-xl bg-sky-50 border border-sky-200">
                <button
                  type="button"
                  onClick={() => setProfileModal({ open: true, onboarding: false })}
                  className="flex items-center gap-1 px-1 py-0.5 rounded-lg hover:bg-sky-100/80 transition"
                  title="Edit profile & security"
                >
                  <User className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                  <span className="hidden sm:inline text-xs font-semibold text-sky-900 max-w-[90px] truncate">
                    {authUser.displayName}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleAccountLogout}
                  className="p-1 rounded-lg hover:bg-sky-100 text-sky-700 transition"
                  title="Sign out"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1 whitespace-nowrap transition"
              >
                <User className="w-3.5 h-3.5" />
                <span>Sign In</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className={`md:hidden p-2 rounded-xl border transition ${
                mobileMenuOpen
                  ? 'bg-slate-900 border-slate-900 text-white'
                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
              aria-label="Open full navigation menu"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>
      </header>

      {/* Hero Banner & New Features Showcase (on Converter Tab) */}
      {activeTab === 'converter' && (
        <section className="border-b border-slate-200/70 bg-white/80">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-7 space-y-6">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
              <div className="max-w-2xl space-y-3">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-sky-50 border border-sky-200/80 text-xs font-semibold text-sky-800">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                  New: Full-Screen Map • Custom-Color Land &amp; Snow Overlays • Survey Suite • Mobile Account Connect
                </div>
                <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900">
                  All-in-one GIS, Land, Energy &amp; Survey{' '}
                  <span className="bg-gradient-to-r from-sky-600 to-teal-600 bg-clip-text text-transparent">
                    in one place
                  </span>
                </h1>
                <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                  Convert 126 GIS/CAD/Raster formats &amp; 7,000+ CRS, explore a full-screen map with custom-colored Crown Land, Native Reserves, Freehold, Live Snow &amp; 3D Elevation overlays, run WGS-84 survey &amp; pipeline geodesy math, and sync projects across iPhone, Android &amp; Desktop.
                </p>
                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => selectTab('map')}
                    className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-bold flex items-center gap-2 shadow-sm transition"
                  >
                    <MapIcon className="w-4 h-4 text-sky-400" />
                    Open Full-Screen Map
                  </button>
                  <button
                    type="button"
                    onClick={() => openPricing()}
                    className="px-4 py-2.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-950 text-xs sm:text-sm font-bold flex items-center gap-2 transition"
                  >
                    <Coins className="w-4 h-4 text-amber-600" />
                    View Plans &amp; What&apos;s Included
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 shrink-0">
                <div className="rounded-xl bg-white border border-slate-200/90 px-3.5 py-2.5 shadow-2xs">
                  <FileSpreadsheet className="w-4 h-4 text-teal-600 mb-1" />
                  <div className="text-xs font-bold text-slate-900">Clean CSV + LSD</div>
                  <div className="text-[11px] text-slate-500">Folder &amp; JSON check</div>
                </div>
                <div className="rounded-xl bg-white border border-slate-200/90 px-3.5 py-2.5 shadow-2xs">
                  <Layers className="w-4 h-4 text-sky-600 mb-1" />
                  <div className="text-xs font-bold text-slate-900">126 GIS Formats</div>
                  <div className="text-[11px] text-slate-500">Vector, CAD &amp; Raster</div>
                </div>
                <div className="rounded-xl bg-white border border-slate-200/90 px-3.5 py-2.5 shadow-2xs">
                  <Smartphone className="w-4 h-4 text-indigo-600 mb-1" />
                  <div className="text-xs font-bold text-slate-900">iPhone &amp; Android</div>
                  <div className="text-[11px] text-slate-500">Installable PWA + APK</div>
                </div>
                <div className="rounded-xl bg-white border border-slate-200/90 px-3.5 py-2.5 shadow-2xs">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 mb-1" />
                  <div className="text-xs font-bold text-slate-900">Free Live Layers</div>
                  <div className="text-[11px] text-slate-500">Pay only for results</div>
                </div>
              </div>
            </div>

            {/* What You Get — Interactive Feature Showcase Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {/* 1. Full-Screen Map & Custom-Color Overlays */}
              <button
                type="button"
                onClick={() => selectTab('map')}
                className="group text-left rounded-2xl border border-teal-200/90 bg-gradient-to-br from-teal-50/90 to-white p-4 hover:border-teal-400 hover:shadow-md transition"
              >
                <div className="flex items-center justify-between mb-2">
                  <span className="w-8 h-8 rounded-lg bg-teal-600 text-white flex items-center justify-center">
                    <Palette className="w-4 h-4" />
                  </span>
                  <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-teal-100 text-teal-800">
                    New · Free Overlays
                  </span>
                </div>
                <div className="font-bold text-sm text-slate-900 flex items-center justify-between">
                  Live Wind, Snow &amp; Land Map
                  <ArrowRight className="w-3.5 h-3.5 text-teal-600 group-hover:translate-x-0.5 transition shrink-0" />
                </div>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Full-screen map with Windy-style flowing wind, storm radar &amp; alerts, hover snow depth (cm/in), plus custom-colored Crown, Freehold &amp; Reserves.
                </p>
              </button>

              {/* 2. Worldwide Wells, Pipelines, Cell Towers & Live Ships */}
              <button
                type="button"
                onClick={() => selectTab('map')}
                className="group text-left rounded-2xl border border-orange-200/90 bg-gradient-to-br from-orange-50/90 to-white p-4 hover:border-orange-400 hover:shadow-md transition"
              >
                <div className="flex items-center justify-between mb-2">
                  <span className="w-8 h-8 rounded-lg bg-orange-600 text-white flex items-center justify-center">
                    <Flame className="w-4 h-4" />
                  </span>
                  <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-orange-100 text-orange-800">
                    0 cr on Empty Search
                  </span>
                </div>
                <div className="font-bold text-sm text-slate-900 flex items-center justify-between">
                  Global Wells, Pipes &amp; Live AIS
                  <ArrowRight className="w-3.5 h-3.5 text-orange-600 group-hover:translate-x-0.5 transition shrink-0" />
                </div>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Worldwide &amp; Ocean oil/gas wells &amp; pipelines (CA, US, UK, NO, AU) with company info &amp; export — plus Free Cell Towers &amp; Moving Ships.
                </p>
              </button>

              {/* 3. Survey & Geodesy Suite */}
              <button
                type="button"
                onClick={() => selectTab('survey')}
                className="group text-left rounded-2xl border border-violet-200/90 bg-gradient-to-br from-violet-50/90 to-white p-4 hover:border-violet-400 hover:shadow-md transition"
              >
                <div className="flex items-center justify-between mb-2">
                  <span className="w-8 h-8 rounded-lg bg-violet-600 text-white flex items-center justify-center">
                    <Calculator className="w-4 h-4" />
                  </span>
                  <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-violet-100 text-violet-800">
                    New · 8 Calculators
                  </span>
                </div>
                <div className="font-bold text-sm text-slate-900 flex items-center justify-between">
                  Survey &amp; Geodesy Suite
                  <ArrowRight className="w-3.5 h-3.5 text-violet-600 group-hover:translate-x-0.5 transition shrink-0" />
                </div>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Millimeter-accurate Lat/Lon ↔ UTM, Great-Circle Chainage, DMS ↔ DD, Line Projections, Bulk Chainage Fill &amp; NOAA Solar tools.
                </p>
              </button>

              {/* 4. Mobile App & Account Connect */}
              <button
                type="button"
                onClick={() => selectTab('connect')}
                className="group text-left rounded-2xl border border-cyan-200/90 bg-gradient-to-br from-cyan-50/90 to-white p-4 hover:border-cyan-400 hover:shadow-md transition"
              >
                <div className="flex items-center justify-between mb-2">
                  <span className="w-8 h-8 rounded-lg bg-cyan-600 text-white flex items-center justify-center">
                    <Users className="w-4 h-4" />
                  </span>
                  <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-cyan-100 text-cyan-800">
                    New · iPhone &amp; Android
                  </span>
                </div>
                <div className="font-bold text-sm text-slate-900 flex items-center justify-between">
                  Account Connect &amp; Team Share
                  <ArrowRight className="w-3.5 h-3.5 text-cyan-600 group-hover:translate-x-0.5 transition shrink-0" />
                </div>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Link teammates by Email or UUID to share map layers, Saved LSD locations, projects &amp; field notes live between phone and desktop.
                </p>
              </button>

              {/* 5. Official LSD ↔ GPS & Saved Locations */}
              <button
                type="button"
                onClick={() => selectTab('lsd')}
                className="group text-left rounded-2xl border border-sky-200/90 bg-gradient-to-br from-sky-50/90 to-white p-4 hover:border-sky-400 hover:shadow-md transition"
              >
                <div className="flex items-center justify-between mb-2">
                  <span className="w-8 h-8 rounded-lg bg-sky-600 text-white flex items-center justify-center">
                    <Grid2x2 className="w-4 h-4" />
                  </span>
                  <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-sky-100 text-sky-800">
                    ATS v4.1 · SPIN2
                  </span>
                </div>
                <div className="font-bold text-sm text-slate-900 flex items-center justify-between">
                  LSD ↔ GPS &amp; Land Titles
                  <ArrowRight className="w-3.5 h-3.5 text-sky-600 group-hover:translate-x-0.5 transition shrink-0" />
                </div>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Exact blue ATS LSD grid boxes, right-click lookup, Saved Locations sidebar with Private Land Title links, and auto-LSD on every file.
                </p>
              </button>

              {/* 6. Elevation Profiles & Pinning */}
              <button
                type="button"
                onClick={() => selectTab('map')}
                className="group text-left rounded-2xl border border-emerald-200/90 bg-gradient-to-br from-emerald-50/90 to-white p-4 hover:border-emerald-400 hover:shadow-md transition"
              >
                <div className="flex items-center justify-between mb-2">
                  <span className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center">
                    <Mountain className="w-4 h-4" />
                  </span>
                  <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                    Terrain DEM
                  </span>
                </div>
                <div className="font-bold text-sm text-slate-900 flex items-center justify-between">
                  Elevation Profiles &amp; Pins
                  <ArrowRight className="w-3.5 h-3.5 text-emerald-600 group-hover:translate-x-0.5 transition shrink-0" />
                </div>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Interactive pipeline elevation profiles with distance, gain/loss &amp; grade — pin multiple elevations with LSD &amp; save to projects.
                </p>
              </button>

              {/* 7. Workbench & Layer Combine */}
              <button
                type="button"
                onClick={() => selectTab('workbench')}
                className="group text-left rounded-2xl border border-amber-200/90 bg-gradient-to-br from-amber-50/90 to-white p-4 hover:border-amber-400 hover:shadow-md transition"
              >
                <div className="flex items-center justify-between mb-2">
                  <span className="w-8 h-8 rounded-lg bg-amber-600 text-white flex items-center justify-center">
                    <FolderKanban className="w-4 h-4" />
                  </span>
                  <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                    Cloud Sync
                  </span>
                </div>
                <div className="font-bold text-sm text-slate-900 flex items-center justify-between">
                  Workbench &amp; Combine Layers
                  <ArrowRight className="w-3.5 h-3.5 text-amber-600 group-hover:translate-x-0.5 transition shrink-0" />
                </div>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Save map projects to your account, merge multiple layers into expandable folders, and customize line colors &amp; map icons.
                </p>
              </button>

              {/* 8. Conversion Wizard & Photos to Map */}
              <button
                type="button"
                onClick={() => selectTab('photos')}
                className="group text-left rounded-2xl border border-indigo-200/90 bg-gradient-to-br from-indigo-50/90 to-white p-4 hover:border-indigo-400 hover:shadow-md transition"
              >
                <div className="flex items-center justify-between mb-2">
                  <span className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center">
                    <Wand2 className="w-4 h-4" />
                  </span>
                  <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800">
                    Smart QA Tools
                  </span>
                </div>
                <div className="font-bold text-sm text-slate-900 flex items-center justify-between">
                  Wizard, Folder Check &amp; Photos
                  <ArrowRight className="w-3.5 h-3.5 text-indigo-600 group-hover:translate-x-0.5 transition shrink-0" />
                </div>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Spreadsheet organizer with exact Folder/JSON mismatch checker &amp; live CRS preview, plus EXIF GPS photo plotting with LSD.
                </p>
              </button>
            </div>

            {/* Live Field GPS Tracking & Photo Pins — Real App Display */}
            <div className="mt-6 rounded-2xl border border-slate-200 bg-gradient-to-br from-slate-900 via-slate-900 to-[#06314c] p-4 sm:p-5 text-white shadow-sm">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                <div>
                  <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/30 text-emerald-300 text-[11px] font-bold uppercase tracking-wider mb-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    Live Field Tracking Preview
                  </div>
                  <h2 className="text-base sm:text-lg font-extrabold tracking-tight text-white">
                    See Live GPS Tracking, Auto-LSD &amp; Field Photo Pins in Action
                  </h2>
                  <p className="text-xs text-slate-300 mt-0.5 max-w-2xl">
                    Record lease roads &amp; right-of-ways on iPhone or Android with live speed, heading &amp; posted speed limits, drop photo pins with instant Canadian LSD, edit trails online, and sync live to your web map &amp; approved team accounts.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => selectTab('map')}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-white text-xs font-bold shadow-sm transition shrink-0"
                >
                  <Compass className="w-3.5 h-3.5" />
                  Launch Live GPS Map
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Screenshot 1: Live GPS Breadcrumb Track + Start/End LSD */}
                <div className="group rounded-xl overflow-hidden border border-white/15 bg-slate-950/60 flex flex-col">
                  <button
                    type="button"
                    onClick={() =>
                      setTrackingLightbox({
                        src: '/tracking-preview-track.jpg',
                        title: 'Live GPS Breadcrumb Track & Auto-LSD',
                        subtitle: '221 recorded points • Auto Start/End LSD (8-35-52-24-W4 → 15-35-52-24-W4) • Distance & 1-Tap Navigation',
                      })
                    }
                    className="relative aspect-[16/10] w-full overflow-hidden bg-slate-900 text-left"
                    title="Click to enlarge"
                  >
                    <img
                      src="/tracking-preview-track.jpg"
                      alt="My GeoCenter Live GPS Track with Start and End LSD popup on map"
                      className="w-full h-full object-cover object-center group-hover:scale-[1.02] transition duration-300"
                      loading="lazy"
                    />
                    <span className="absolute top-2.5 left-2.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-950/80 backdrop-blur text-[11px] font-bold text-sky-300 border border-sky-400/30">
                      <MapIcon className="w-3 h-3" />
                      Live Breadcrumb Trail + Auto-LSD
                    </span>
                    <span className="absolute bottom-2.5 right-2.5 px-2 py-0.5 rounded-md bg-slate-950/75 text-[10px] font-semibold text-white/90">
                      Click to zoom
                    </span>
                  </button>
                  <div className="p-3.5 flex-1 flex flex-col justify-between gap-2">
                    <div>
                      <div className="text-sm font-bold text-white">
                        Live Route Tracking, Distance &amp; Start/End LSD
                      </div>
                      <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                        Every recorded drive or walk automatically logs GPS points, calculates total distance (km &amp; mi), tags exact Start &amp; End Canadian LSDs, and includes 1-tap Google, Apple &amp; Waze navigation plus an online trail editor.
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white/10 text-sky-200">Phone → Web Live Sync</span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white/10 text-emerald-200">Save / Continue Project</span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white/10 text-amber-200">Online Line Editor</span>
                    </div>
                  </div>
                </div>

                {/* Screenshot 2: Geotagged Field Photo Pin with LSD */}
                <div className="group rounded-xl overflow-hidden border border-white/15 bg-slate-950/60 flex flex-col">
                  <button
                    type="button"
                    onClick={() =>
                      setTrackingLightbox({
                        src: '/tracking-preview-photo-pin.jpg',
                        title: 'Geotagged Field Photo Pins with Instant LSD',
                        subtitle: 'Snap photos directly onto your GPS track • Exact Lat/Lon, LSD (11-18-53-23-W4), timestamp & Drive links',
                      })
                    }
                    className="relative aspect-[16/10] w-full overflow-hidden bg-slate-900 text-left"
                    title="Click to enlarge"
                  >
                    <img
                      src="/tracking-preview-photo-pin.jpg"
                      alt="My GeoCenter Field Photo Pin popup showing attached photo, LSD, coordinates and navigation links"
                      className="w-full h-full object-cover object-center group-hover:scale-[1.02] transition duration-300"
                      loading="lazy"
                    />
                    <span className="absolute top-2.5 left-2.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-950/80 backdrop-blur text-[11px] font-bold text-emerald-300 border border-emerald-400/30">
                      <Camera className="w-3 h-3" />
                      Field Photo Pins + Exact LSD
                    </span>
                    <span className="absolute bottom-2.5 right-2.5 px-2 py-0.5 rounded-md bg-slate-950/75 text-[10px] font-semibold text-white/90">
                      Click to zoom
                    </span>
                  </button>
                  <div className="p-3.5 flex-1 flex flex-col justify-between gap-2">
                    <div>
                      <div className="text-sm font-bold text-white">
                        On-Map Photo Pins, Timestamps &amp; 1-Tap Drive Back
                      </div>
                      <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                        Drop named pins with live camera photos right from the map screen while tracking. Each pin saves the photo, exact Lat/Lon, Canadian LSD, and timestamp to your project so you or approved teammates can navigate right back to it.
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white/10 text-emerald-200">Camera &amp; Desktop Upload</span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white/10 text-sky-200">Instant LSD Tagging</span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white/10 text-purple-200">Team Account Sharing</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Main Content */}
      <main
        className={
          activeTab === 'map'
            ? 'flex-1 w-full flex flex-col'
            : 'flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-7'
        }
      >
        {activeTab === 'converter' && (
          <ConverterWorkspace
            datasets={datasets}
            setDatasets={setDatasets}
            onOpenInMap={handleOpenInMap}
            osmAuthenticated={Boolean(osmStatus?.authenticated)}
          />
        )}
        {activeTab === 'map' && (
          <MapViewer
            datasets={datasets}
            setDatasets={setDatasets}
            focusDatasetId={mapFocusId}
            onLoadSample={handleLoadSampleForMap}
            isAuthenticated={Boolean(authUser)}
            externalProjectToOpen={pendingProject}
            onExternalProjectOpened={() => setPendingProject(null)}
            externalElevationFocus={pendingElevationFocus}
            onExternalElevationFocused={() => setPendingElevationFocus(null)}
            externalMenuOpen={mapMenuOpen}
            onExternalMenuOpenChange={setMapMenuOpen}
            defaultMapCenter={
              authUser?.defaultMapLat !== null &&
              authUser?.defaultMapLat !== undefined &&
              authUser?.defaultMapLng !== null &&
              authUser?.defaultMapLng !== undefined
                ? {
                    lat: authUser.defaultMapLat,
                    lng: authUser.defaultMapLng,
                    zoom: authUser.defaultMapZoom || 10,
                  }
                : null
            }
            onOpenAppMenu={() => {
              setMapMenuOpen(false);
              setMobileMenuOpen(true);
            }}
          />
        )}
        {activeTab === 'lsd' && (
          <LsdConverter
            onSendToMap={(ds) => {
              setDatasets((prev) => [...prev, ds]);
              setMapFocusId(ds.id);
              setActiveTab('map');
            }}
          />
        )}
        {activeTab === 'survey' && (
          <CoordinateKingTools
            onSendToMap={(ds) => {
              setDatasets((prev) => [...prev, ds]);
              setMapFocusId(ds.id);
              setActiveTab('map');
            }}
          />
        )}
        {activeTab === 'connect' && (
          <ConnectHub
            user={authUser}
            datasets={datasets}
            onOpenAuth={() => setAuthModalOpen(true)}
            onImportSharedDataset={(ds) => {
              const copy: ParsedDataset = { ...ds, id: `shared-${Date.now()}` };
              setDatasets((prev) => [...prev, copy]);
              setMapFocusId(copy.id);
              setActiveTab('map');
            }}
            onOpenSharedProject={(proj) => {
              setPendingProject(proj);
              setActiveTab('map');
            }}
            onLocateSharedPoint={(lat, lng, label, lsd) => {
              setPendingElevationFocus({
                lat,
                lng,
                elevationM: 0,
                distanceKm: 0,
                label,
                lsd,
              });
              setActiveTab('map');
            }}
          />
        )}
        {activeTab === 'workbench' && (
          <ProjectWorkbench
            user={authUser}
            datasets={datasets}
            setDatasets={setDatasets}
            onOpenProjectInMap={(proj) => {
              setPendingProject(proj);
              setActiveTab('map');
            }}
            onOpenDatasetInMap={handleOpenInMap}
            onLocateElevationInMap={(pt) => {
              setPendingElevationFocus(pt);
              setActiveTab('map');
            }}
            onOpenConverter={() => setActiveTab('converter')}
            onOpenAuth={() => setAuthModalOpen(true)}
          />
        )}
        {activeTab === 'photos' && <PhotosToMap />}
        {activeTab === 'formats' && (
          <FormatsDirectory
            onNavigateTab={(t) => setActiveTab(t)}
          />
        )}
        {activeTab === 'crs' && <CrsDirectory />}
        {activeTab === 'api' && <ApiDocsPlayground />}
        {activeTab === 'admin' && authUser?.isAdmin && <AdminDashboard />}
      </main>

      {/* Footer (hidden on full-page Map Viewer) */}
      {activeTab !== 'map' && (
        <footer className="border-t border-slate-200 bg-white mt-12 pb-20 md:pb-0">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
            <div className="flex items-center gap-2">
              <img src="/logo.jpg" alt="My GeoCenter" className="w-5 h-5 rounded-md object-cover" />
              <span className="font-semibold text-slate-800">My GeoCenter</span>
              <span>— Geospatial Data Converter, Map Viewer, Photos to Map &amp; REST API</span>
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <button type="button" onClick={() => setActiveTab('formats')} className="hover:text-sky-600">
                126 Formats
              </button>
              <button type="button" onClick={() => setActiveTab('crs')} className="hover:text-sky-600">
                7,000+ Coordinate Systems
              </button>
              <button type="button" onClick={() => setActiveTab('photos')} className="hover:text-sky-600">
                Photos to Map
              </button>
              <button type="button" onClick={() => setActiveTab('api')} className="hover:text-sky-600">
                API Docs
              </button>
              <span className="text-slate-300">|</span>
              <button type="button" onClick={() => setLegalTab('privacy')} className="hover:text-sky-600">
                Privacy Policy
              </button>
              <button type="button" onClick={() => setLegalTab('terms')} className="hover:text-sky-600">
                Terms &amp; Conditions
              </button>
              <button type="button" onClick={() => setLegalTab('refund')} className="hover:text-sky-600">
                Refund Terms
              </button>
              <button type="button" onClick={() => setCookieSettingsOpen(true)} className="hover:text-sky-600">
                Cookie Settings
              </button>
            </div>
          </div>
        </footer>
      )}

      {/* Legal Policy Modal (Privacy Policy, Terms & Conditions, Refund Terms) */}
      {legalTab && (
        <LegalModal
          initialTab={legalTab}
          onClose={() => setLegalTab(null)}
          onOpenCookieSettings={() => setCookieSettingsOpen(true)}
        />
      )}

      {/* Cookie Consent Popup */}
      <CookieConsentBanner
        forceOpen={cookieSettingsOpen}
        onCloseForceOpen={() => setCookieSettingsOpen(false)}
        onOpenLegal={(tab) => setLegalTab(tab)}
      />

      {/* GEO Dude — Site Guide & In-Chat GIS/LSD/GPS/UTM Converter (Zero AI Icons) */}
      <GeoDudeChat
        onNavigateTab={(tab) => selectTab(tab as TabId)}
        onOpenPricing={() => openPricing()}
        onAddDatasetToMap={(ds) => {
          setDatasets((prev) => (prev.some((x) => x.id === ds.id) ? prev : [...prev, ds]));
          setMapFocusId(ds.id);
          selectTab('map');
        }}
        onLocatePointOnMap={(lat, lng, label, lsd) => {
          setPendingElevationFocus({
            lat,
            lng,
            elevationM: 0,
            distanceKm: 0,
            label,
            lsd,
          });
          selectTab('map');
        }}
      />

      {/* Global Credits & Pricing Modal */}
      <PricingModal />

      {/* Account Sign In / Register Modal */}
      {authModalOpen && (
        <AuthModal
          onClose={() => setAuthModalOpen(false)}
          onSuccess={(u, isNewAccount) => {
            setAuthUser(u);
            refreshCredits();
            if (isNewAccount || !u.profileCompleted) {
              setProfileModal({ open: true, onboarding: true });
            }
          }}
        />
      )}

      {/* Complete Profile & Security Modal */}
      {profileModal.open && authUser && (
        <ProfileModal
          user={authUser}
          isOnboarding={profileModal.onboarding}
          onClose={() => setProfileModal({ open: false, onboarding: false })}
          onUpdated={(updated) => setAuthUser(updated)}
        />
      )}

      {/* Full-View Mobile PWA Navigation Sheet */}
      {mobileMenuOpen && (
        <div
          className="md:hidden fixed inset-0 z-[700] bg-slate-900/60 backdrop-blur-xs flex flex-col justify-end"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div
            className="bg-white rounded-t-3xl shadow-2xl max-h-[88dvh] flex flex-col overflow-hidden pb-[env(safe-area-inset-bottom)]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Sheet Handle & Header */}
            <div className="px-5 pt-3 pb-3.5 border-b border-slate-100 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <img
                  src="/logo.jpg"
                  alt="My GeoCenter"
                  className="w-8 h-8 rounded-xl object-cover ring-1 ring-slate-900/10"
                />
                <div>
                  <div className="text-base font-extrabold text-slate-900 leading-tight">
                    My GeoCenter Menu
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Tap any tool below to open
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700"
                aria-label="Close menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Scrollable Full-View Tool Grid */}
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
              {/* Quick Account & Credits Bar */}
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    openPricing();
                  }}
                  className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-left flex items-center gap-2.5 active:scale-[0.98] transition"
                >
                  <div className="w-9 h-9 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
                    <Coins className="w-4.5 h-4.5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold text-amber-950 font-mono">
                      {account.balance.toFixed(2)} cr
                    </div>
                    <div className="text-[11px] text-amber-800 truncate">
                      Plans &amp; Credits
                    </div>
                  </div>
                </button>

                {authUser ? (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setProfileModal({ open: true, onboarding: false });
                    }}
                    className="p-3 rounded-2xl bg-sky-50 border border-sky-200 text-left flex items-center gap-2.5 active:scale-[0.98] transition"
                  >
                    <div className="w-9 h-9 rounded-xl bg-sky-600 text-white flex items-center justify-center shrink-0">
                      <User className="w-4.5 h-4.5" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-extrabold text-sky-950 truncate">
                        {authUser.displayName}
                      </div>
                      <div className="text-[11px] text-sky-700 truncate">
                        Profile &amp; Security
                      </div>
                    </div>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setAuthModalOpen(true);
                    }}
                    className="p-3 rounded-2xl bg-slate-900 text-white text-left flex items-center gap-2.5 active:scale-[0.98] transition"
                  >
                    <div className="w-9 h-9 rounded-xl bg-white/15 text-white flex items-center justify-center shrink-0">
                      <User className="w-4.5 h-4.5" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-extrabold">Sign In</div>
                      <div className="text-[11px] text-slate-300 truncate">
                        Sync across devices
                      </div>
                    </div>
                  </button>
                )}
              </div>

              {/* All Navigation Tools as Large 2-Column Touch Cards */}
              <div className="grid grid-cols-2 gap-2.5">
                {allNavTabs.map((tab) => {
                  const Icon = tab.icon;
                  const isActive = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => selectTab(tab.id)}
                      className={`p-3.5 rounded-2xl border text-left flex items-start gap-3 active:scale-[0.98] transition ${
                        isActive
                          ? 'bg-slate-900 border-slate-900 text-white shadow-md'
                          : 'bg-slate-50/80 border-slate-200/90 text-slate-800 hover:bg-slate-100'
                      }`}
                    >
                      <div
                        className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                          isActive ? 'bg-sky-500 text-white' : 'bg-white border border-slate-200 text-sky-700 shadow-2xs'
                        }`}
                      >
                        <Icon className="w-5 h-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-bold leading-tight flex items-center gap-1.5">
                          <span>{tab.label}</span>
                          {tab.id === 'map' && datasets.length > 0 && (
                            <span
                              className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
                                isActive ? 'bg-white/20 text-white' : 'bg-sky-100 text-sky-700'
                              }`}
                            >
                              {datasets.length}
                            </span>
                          )}
                        </div>
                        <div
                          className={`text-[11px] mt-0.5 leading-snug line-clamp-2 ${
                            isActive ? 'text-slate-300' : 'text-slate-500'
                          }`}
                        >
                          {tab.desc}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Legal & Sign Out Footer inside Mobile Sheet */}
              <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setLegalTab('privacy');
                    }}
                    className="font-medium hover:text-sky-600"
                  >
                    Privacy
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setLegalTab('terms');
                    }}
                    className="font-medium hover:text-sky-600"
                  >
                    Terms
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setLegalTab('refund');
                    }}
                    className="font-medium hover:text-sky-600"
                  >
                    Refunds
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setCookieSettingsOpen(true);
                    }}
                    className="font-medium hover:text-sky-600"
                  >
                    Cookies
                  </button>
                </div>
                {authUser && (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      handleAccountLogout();
                    }}
                    className="text-rose-600 font-semibold flex items-center gap-1"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign Out
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Native-Style Mobile PWA Bottom Tab Bar with Raised Middle Menu Button */}
      <nav
        aria-label="Mobile Navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-50 bg-white/95 backdrop-blur-md border-t border-slate-200 shadow-[0_-4px_20px_rgba(15,23,42,0.10)] pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-5 h-16 items-center">
          {/* Slot 1: Convert */}
          <button
            type="button"
            onClick={() => selectTab('converter')}
            className={`relative h-full flex flex-col items-center justify-center gap-1 transition ${
              activeTab === 'converter' && !mobileMenuOpen && !mapMenuOpen
                ? 'text-sky-600'
                : 'text-slate-500 active:text-slate-900'
            }`}
          >
            <ArrowLeftRight className="w-5 h-5" />
            <span className="text-[11px] font-semibold leading-none">Convert</span>
          </button>

          {/* Slot 2: Map */}
          <button
            type="button"
            onClick={() => selectTab('map')}
            className={`relative h-full flex flex-col items-center justify-center gap-1 transition ${
              activeTab === 'map' && !mobileMenuOpen && !mapMenuOpen
                ? 'text-sky-600'
                : 'text-slate-500 active:text-slate-900'
            }`}
          >
            <div className="relative">
              <MapIcon className="w-5 h-5" />
              {datasets.length > 0 && (
                <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-sky-600 text-white text-[9px] font-bold flex items-center justify-center">
                  {datasets.length}
                </span>
              )}
            </div>
            <span className="text-[11px] font-semibold leading-none">Map</span>
          </button>

          {/* Slot 3 (MIDDLE BUTTON): Raised Center Menu & Map Options Trigger */}
          {(() => {
            const isMenuOpen = activeTab === 'map' ? mapMenuOpen : mobileMenuOpen;
            return (
              <div className="flex flex-col items-center justify-center -mt-6">
                <button
                  type="button"
                  onClick={() => {
                    if (activeTab === 'map') {
                      setMobileMenuOpen(false);
                      setMapMenuOpen((v) => !v);
                    } else {
                      setMapMenuOpen(false);
                      setMobileMenuOpen((v) => !v);
                    }
                  }}
                  aria-label={activeTab === 'map' ? 'Open Map Options & Menu' : 'Open All Tools Menu'}
                  className={`w-14 h-14 rounded-full shadow-xl ring-4 ring-white flex items-center justify-center transition active:scale-95 ${
                    isMenuOpen
                      ? 'bg-sky-600 text-white'
                      : 'bg-slate-900 text-white'
                  }`}
                >
                  {isMenuOpen ? (
                    <X className="w-6 h-6" />
                  ) : activeTab === 'map' ? (
                    <SlidersHorizontal className="w-6 h-6 text-sky-400" />
                  ) : (
                    <Menu className="w-6 h-6 text-sky-400" />
                  )}
                </button>
                <span className="text-[10px] font-bold text-slate-700 mt-1 leading-none">
                  {activeTab === 'map' ? 'Options' : 'Menu'}
                </span>
              </div>
            );
          })()}

          {/* Slot 4: LSD */}
          <button
            type="button"
            onClick={() => selectTab('lsd')}
            className={`relative h-full flex flex-col items-center justify-center gap-1 transition ${
              activeTab === 'lsd' && !mobileMenuOpen && !mapMenuOpen
                ? 'text-sky-600'
                : 'text-slate-500 active:text-slate-900'
            }`}
          >
            <Grid2x2 className="w-5 h-5" />
            <span className="text-[11px] font-semibold leading-none">LSD</span>
          </button>

          {/* Slot 5: Connect */}
          <button
            type="button"
            onClick={() => selectTab('connect')}
            className={`relative h-full flex flex-col items-center justify-center gap-1 transition ${
              activeTab === 'connect' && !mobileMenuOpen && !mapMenuOpen
                ? 'text-sky-600'
                : 'text-slate-500 active:text-slate-900'
            }`}
          >
            <Users className="w-5 h-5" />
            <span className="text-[11px] font-semibold leading-none">Connect</span>
          </button>
        </div>
      </nav>

      {/* Tracking Preview Lightbox */}
      {trackingLightbox && (
        <div
          className="fixed inset-0 z-[1600] bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setTrackingLightbox(null)}
        >
          <div
            className="relative max-w-4xl w-full rounded-2xl overflow-hidden bg-slate-900 border border-white/15 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-white/10">
              <div>
                <div className="text-sm font-bold text-white">{trackingLightbox.title}</div>
                <div className="text-xs text-slate-300">{trackingLightbox.subtitle}</div>
              </div>
              <button
                type="button"
                onClick={() => setTrackingLightbox(null)}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition"
                aria-label="Close preview"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="bg-slate-950 flex items-center justify-center max-h-[75vh] overflow-auto">
              <img
                src={trackingLightbox.src}
                alt={trackingLightbox.title}
                className="max-h-[75vh] w-auto object-contain"
              />
            </div>
            <div className="flex items-center justify-between gap-2 px-4 py-3 border-t border-white/10 bg-slate-900">
              <span className="text-xs text-slate-400">Real capture from My GeoCenter Live Field Tracking</span>
              <button
                type="button"
                onClick={() => {
                  setTrackingLightbox(null);
                  selectTab('map');
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-white text-xs font-bold transition"
              >
                <Compass className="w-3.5 h-3.5" />
                Open Live Map
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
