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
  ChevronDown,
  Pencil,
  Plus,
  Trash2,
  RotateCcw,
  PanelLeftClose,
  PanelLeftOpen,
  Check,
  MessageSquare,
  Truck,
  Building2,
  ClipboardPlus,
  HelpCircle,
  Calendar,
} from 'lucide-react';
import { parseUploadedFiles, type ParsedDataset } from './engine/geoConverter.ts';
import { applySeoForTab, getPathForTab, getTabFromPath } from './engine/seoManager.ts';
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
import { DeliveryModule, type DeliveryModuleExternalAction } from './components/DeliveryModule.tsx';
import { CompanyDeliveryPortal } from './components/CompanyDeliveryPortal.tsx';
import { DeliveryMap, type DeliveryMapFocusPoint } from './components/DeliveryMap.tsx';
import { DeliverySchedulePage } from './components/DeliverySchedulePage.tsx';
import { DesktopDeliveryLogin } from './components/DesktopDeliveryLogin.tsx';
import { PickupAssignmentPopup } from './components/PickupAssignmentPopup.tsx';
import { HelpFaqPage } from './components/HelpFaqPage.tsx';
import { InstallAppBanner } from './components/InstallAppBanner.tsx';
import { AdminDashboard } from './components/AdminDashboard.tsx';
import { LegalModal, type LegalTab } from './components/LegalModal.tsx';
import { CookieConsentBanner } from './components/CookieConsentBanner.tsx';
import { GeoDudeChat } from './components/GeoDudeChat.tsx';
import type { SavedMapProject } from './components/SaveProjectModal.tsx';
import { useCredits } from './context/CreditsContext.tsx';

type TabId = 'converter' | 'map' | 'lsd' | 'survey' | 'connect' | 'delivery_map' | 'delivery_schedule' | 'delivery' | 'delivery_form' | 'company_portal' | 'workbench' | 'photos' | 'formats' | 'crs' | 'api' | 'faq' | 'admin';

const DELIVERY_TABS: TabId[] = ['delivery_map', 'delivery_schedule', 'delivery', 'delivery_form', 'company_portal'];

const NAV_TABS: { id: TabId; label: string; desc: string; icon: typeof ArrowLeftRight }[] = [
  { id: 'converter', label: 'Converter', desc: '126 GIS, CAD & Raster formats', icon: ArrowLeftRight },
  { id: 'map', label: 'Map', desc: 'Wells, Pipelines, Ships & Land', icon: MapIcon },
  { id: 'lsd', label: 'LSD', desc: 'Canadian ATS/DLS ↔ GPS', icon: Grid2x2 },
  { id: 'survey', label: 'Survey', desc: 'WGS-84 Geodesy & UTM tools', icon: Calculator },
  { id: 'connect', label: 'Connect', desc: 'Sync & share across devices', icon: Users },
  { id: 'delivery_map', label: 'Delivery Map', desc: 'Assign address/GPS/LSD to drivers', icon: MapIcon },
  { id: 'delivery_schedule', label: 'Delivery Schedule', desc: 'Drag & drop schedule & ETAs', icon: Calendar },
  { id: 'delivery', label: 'Dispatch Board', desc: 'Live jobs, km/hrs & invoicing', icon: Truck },
  { id: 'delivery_form', label: 'Create Delivery', desc: 'New delivery request form + quote', icon: ClipboardPlus },
  { id: 'company_portal', label: 'Company Portal', desc: 'Client requests, history & costs', icon: Building2 },
  { id: 'workbench', label: 'Workbench', desc: 'Saved projects & folders', icon: FolderKanban },
  { id: 'photos', label: 'Photos', desc: 'EXIF GPS photos to map', icon: Camera },
  { id: 'formats', label: 'Formats', desc: 'Supported file directory', icon: FileStack },
  { id: 'crs', label: 'CRS', desc: '7,000+ coordinate systems', icon: Compass },
  { id: 'api', label: 'API', desc: 'REST API & playground', icon: Code2 },
  { id: 'faq', label: 'Help & FAQ', desc: 'Instructions & answers for everything', icon: HelpCircle },
];

interface MenuGroup {
  id: string;
  title: string;
  items: TabId[];
}

const CUSTOM_MENU_STORAGE_KEY = 'my_geocenter_custom_menu_v4';

const DEFAULT_MENU_GROUPS: MenuGroup[] = [
  { id: 'grp-gis', title: 'GIS & Conversion', items: ['converter', 'formats', 'crs'] },
  { id: 'grp-field', title: 'Field & Mapping', items: ['map', 'workbench', 'photos'] },
  { id: 'grp-modules', title: 'Modules', items: ['delivery_map', 'delivery', 'delivery_form', 'company_portal'] },
  { id: 'grp-survey', title: 'Survey & Land', items: ['lsd', 'survey'] },
  { id: 'grp-team', title: 'Team, API & Help', items: ['connect', 'api', 'faq'] },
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
  const [isDesktopDeliveryApp] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const w = window as unknown as { geoCenterDesktop?: { isDeliveryDesktop?: boolean; isDesktop?: boolean } };
    if (w.geoCenterDesktop?.isDeliveryDesktop || w.geoCenterDesktop?.isDesktop) {
      try {
        sessionStorage.setItem('geocenter_desktop_delivery', '1');
      } catch {
        // ignore
      }
      return true;
    }
    const sp = new URLSearchParams(window.location.search);
    if (sp.get('desktopDelivery') === '1') {
      try {
        sessionStorage.setItem('geocenter_desktop_delivery', '1');
      } catch {
        // ignore
      }
      return true;
    }
    try {
      return sessionStorage.getItem('geocenter_desktop_delivery') === '1';
    } catch {
      return false;
    }
  });
  const [authChecked, setAuthChecked] = useState(false);
  const [activeTab, setActiveTab] = useState<TabId>(() => {
    if (typeof window !== 'undefined') {
      const w = window as unknown as { geoCenterDesktop?: { isDeliveryDesktop?: boolean; isDesktop?: boolean } };
      const sp = new URLSearchParams(window.location.search);
      if (w.geoCenterDesktop?.isDeliveryDesktop || w.geoCenterDesktop?.isDesktop || sp.get('desktopDelivery') === '1') {
        return 'delivery_map';
      }
      const fromPath = getTabFromPath(window.location.pathname);
      if (fromPath) return fromPath as TabId;
    }
    return 'converter';
  });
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
  const [deliveryMapFocus, setDeliveryMapFocus] = useState<DeliveryMapFocusPoint | null>(null);
  const [legalTab, setLegalTab] = useState<LegalTab | null>(null);
  const [cookieSettingsOpen, setCookieSettingsOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mapMenuOpen, setMapMenuOpen] = useState(false);
  const [trackingLightbox, setTrackingLightbox] = useState<{ src: string; title: string; subtitle: string } | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [geoDudeOpen, setGeoDudeOpen] = useState(false);
  const [deliveryActive, setDeliveryActive] = useState(false);
  const [isDeliveryDispatcher, setIsDeliveryDispatcher] = useState(false);
  const [deliveryAction, setDeliveryAction] = useState<DeliveryModuleExternalAction | null>(null);
  const [openDeliveryGroups, setOpenDeliveryGroups] = useState<Record<string, boolean>>({
    'del-dispatch': true,
    'del-team': true,
    'del-billing': true,
    'del-help': false,
  });
  const [consoleChooserOpen, setConsoleChooserOpen] = useState(false);
  const [heroPromoMode, setHeroPromoMode] = useState<'gis' | 'delivery'>('gis');
  const [menuCustomizeMode, setMenuCustomizeMode] = useState(false);
  const [newHeaderName, setNewHeaderName] = useState('');
  const [editingHeaderId, setEditingHeaderId] = useState<string | null>(null);
  const [editingHeaderTitle, setEditingHeaderTitle] = useState('');
  const [menuGroups, setMenuGroups] = useState<MenuGroup[]>(() => {
    try {
      const raw = localStorage.getItem(CUSTOM_MENU_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as MenuGroup[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          const hasFaq = parsed.some((g) => Array.isArray(g.items) && g.items.includes('faq'));
          if (!hasFaq) {
            const last = parsed[parsed.length - 1];
            parsed[parsed.length - 1] = { ...last, items: [...last.items, 'faq'] };
          }
          return parsed;
        }
      }
    } catch {
      // ignore
    }
    return DEFAULT_MENU_GROUPS;
  });
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    for (const g of DEFAULT_MENU_GROUPS) init[g.id] = true;
    return init;
  });
  const [profileModal, setProfileModal] = useState<{ open: boolean; onboarding: boolean }>({
    open: false,
    onboarding: false,
  });

  // Persist custom menu headers & item assignments
  useEffect(() => {
    try {
      localStorage.setItem(CUSTOM_MENU_STORAGE_KEY, JSON.stringify(menuGroups));
    } catch {
      // ignore
    }
  }, [menuGroups]);

  const toggleMenuGroup = (groupId: string) => {
    setOpenGroups((prev) => ({ ...prev, [groupId]: prev[groupId] === false ? true : false }));
  };

  const handleAddCustomHeader = () => {
    const title = newHeaderName.trim();
    if (!title) return;
    const id = `grp-custom-${Date.now()}`;
    setMenuGroups((prev) => [...prev, { id, title, items: [] }]);
    setOpenGroups((prev) => ({ ...prev, [id]: true }));
    setNewHeaderName('');
  };

  const handleRenameHeader = (groupId: string) => {
    const title = editingHeaderTitle.trim();
    if (title) {
      setMenuGroups((prev) => prev.map((g) => (g.id === groupId ? { ...g, title } : g)));
    }
    setEditingHeaderId(null);
    setEditingHeaderTitle('');
  };

  const handleDeleteHeader = (groupId: string) => {
    setMenuGroups((prev) => {
      if (prev.length <= 1) return prev;
      const target = prev.find((g) => g.id === groupId);
      const rest = prev.filter((g) => g.id !== groupId);
      if (target && target.items.length > 0 && rest[0]) {
        rest[0] = { ...rest[0], items: [...rest[0].items, ...target.items] };
      }
      return rest;
    });
  };

  const handleMoveItemToGroup = (tabId: TabId, targetGroupId: string) => {
    setMenuGroups((prev) =>
      prev.map((g) => {
        const filtered = g.items.filter((id) => id !== tabId);
        if (g.id === targetGroupId) {
          return { ...g, items: [...filtered, tabId] };
        }
        return { ...g, items: filtered };
      })
    );
    setOpenGroups((prev) => ({ ...prev, [targetGroupId]: true }));
  };

  const handleResetMenuGroups = () => {
    setMenuGroups(DEFAULT_MENU_GROUPS);
    const resetOpen: Record<string, boolean> = {};
    for (const g of DEFAULT_MENU_GROUPS) resetOpen[g.id] = true;
    setOpenGroups(resetOpen);
    setEditingHeaderId(null);
  };

  const allNavTabs = [
    ...NAV_TABS,
    ...(authUser?.isAdmin
      ? [{ id: 'admin' as TabId, label: 'Admin', desc: 'Users & system control', icon: Shield }]
      : []),
  ];
  const currentTabMeta = allNavTabs.find((t) => t.id === activeTab) || NAV_TABS[0];
  const isDeliveryMode = isDesktopDeliveryApp || DELIVERY_TABS.includes(activeTab);
  const selectTab = (id: TabId) => {
    if (isDesktopDeliveryApp && !DELIVERY_TABS.includes(id) && id !== 'faq') {
      setActiveTab('delivery_map');
    } else {
      setActiveTab(id);
    }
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

  // Dynamic per-page SEO meta tags + clean indexable URL sync (when browsing public pages)
  useEffect(() => {
    applySeoForTab(activeTab);
    if (!authUser?.uuid && typeof window !== 'undefined') {
      const targetPath = getPathForTab(activeTab);
      if (window.location.pathname !== targetPath) {
        const query = window.location.search || '';
        window.history.pushState(null, '', `${targetPath}${query}`);
      }
    }
  }, [activeTab, authUser?.uuid]);

  // Support browser Back/Forward across clean SEO routes
  useEffect(() => {
    const onPop = () => {
      const matched = getTabFromPath(window.location.pathname);
      if (matched) setActiveTab(matched as TabId);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Sync user's UUID into the browser URL (/u/<uuid>) whenever signed in
  useEffect(() => {
    const query = window.location.search || '';
    if (authUser?.uuid) {
      const targetPath = `/u/${authUser.uuid}`;
      if (window.location.pathname !== targetPath) {
        window.history.replaceState(null, '', `${targetPath}${query}`);
      }
    } else if (window.location.pathname.startsWith('/u/')) {
      window.history.replaceState(null, '', `${getPathForTab(activeTab)}${query}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
      .catch(() => {})
      .finally(() => setAuthChecked(true));
  }, []);

  // Check whether this account has an active Delivery & Hotshot Module subscription
  useEffect(() => {
    if (!authUser) {
      setDeliveryActive(false);
      return;
    }
    fetch('/api/v1/modules/delivery/overview')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        setDeliveryActive(Boolean(data?.subscription || data?.hasAccess || isDesktopDeliveryApp));
        setIsDeliveryDispatcher(Boolean(data?.isDispatcher));
        if (isDesktopDeliveryApp && !DELIVERY_TABS.includes(activeTab) && activeTab !== 'faq') {
          setActiveTab('delivery_map');
        }
      })
      .catch(() => {
        setDeliveryActive(isDesktopDeliveryApp);
        setIsDeliveryDispatcher(false);
      });
  }, [authUser?.id]);

  // Keep user marked ONLINE across all tabs (phone & web) with a lightweight 30s heartbeat
  useEffect(() => {
    if (!authUser) return;
    const ping = () => {
      if (navigator.onLine) {
        fetch('/api/v1/auth/me').catch(() => {});
      }
    };
    ping();
    const id = setInterval(ping, 30000);
    return () => clearInterval(id);
  }, [authUser?.id]);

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

  // Delivery-Only Windows Desktop App: First page is Login, then straight to Delivery Map!
  if (isDesktopDeliveryApp && !authChecked) {
    return (
      <div className="min-h-screen w-full bg-slate-950 text-white flex flex-col items-center justify-center gap-3">
        <Truck className="w-9 h-9 text-sky-400 animate-pulse" />
        <div className="text-sm font-extrabold tracking-tight">Loading My GeoCenter Delivery…</div>
      </div>
    );
  }

  if (isDesktopDeliveryApp && !authUser) {
    return (
      <DesktopDeliveryLogin
        onSuccess={(loggedInUser) => {
          setAuthUser(loggedInUser);
          setDeliveryActive(true);
          setActiveTab('delivery_map');
          refreshCredits();
        }}
      />
    );
  }

  return (
    <div className={`min-h-screen flex flex-col md:flex-row ${isDeliveryMode ? 'bg-slate-50 text-slate-900' : 'topo-bg'}`}>
      {/* Desktop / Tablet Left Sidebar (Switches cleanly into Delivery Dispatch Suite in Delivery Mode) */}
      <aside
        className={`hidden md:flex flex-col shrink-0 sticky top-0 h-screen z-40 bg-white/95 backdrop-blur-md border-r transition-all duration-200 ${
          sidebarCollapsed ? 'w-[72px]' : 'w-64'
        } ${
          isDeliveryMode
            ? 'border-sky-200/90 text-slate-900 shadow-xs'
            : 'border-slate-200/80 text-slate-900'
        }`}
      >
        {/* Sidebar Brand + Collapse Toggle */}
        <div
          className={`px-3 flex items-center border-b shrink-0 ${
            isDeliveryMode ? 'border-sky-100 bg-gradient-to-r from-sky-50/80 to-white' : 'border-slate-200/80'
          } ${
            sidebarCollapsed
              ? 'flex-col justify-center gap-2 py-3'
              : 'h-16 justify-between gap-2'
          }`}
        >
          <button
            type="button"
            onClick={() => selectTab(isDeliveryMode ? 'delivery_map' : 'converter')}
            className={`flex items-center gap-2.5 text-left group ${
              sidebarCollapsed ? 'justify-center' : 'min-w-0'
            }`}
            title={isDeliveryMode ? 'My GeoCenter Delivery Mode' : 'My GeoCenter Home'}
          >
            <img
              src="/logo.jpg"
              alt="My GeoCenter Logo"
              className={`w-9 h-9 aspect-square rounded-xl object-cover shadow-md ring-1 group-hover:scale-105 transition shrink-0 ${
                isDeliveryMode ? 'ring-sky-300' : 'ring-slate-900/10'
              }`}
            />
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <div className="font-extrabold text-slate-900 tracking-tight leading-none text-sm truncate">
                  {isDeliveryMode ? 'GeoCenter Dispatch' : 'My GeoCenter'}
                </div>
                <div className={`text-[10px] font-bold mt-0.5 truncate ${isDeliveryMode ? 'text-sky-600' : 'text-slate-500'}`}>
                  {isDeliveryMode ? 'Delivery & Fleet Suite' : 'GIS • CAD • Field GPS'}
                </div>
              </div>
            )}
          </button>
          <button
            type="button"
            onClick={() => setSidebarCollapsed((v) => !v)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 hover:bg-slate-100 transition shrink-0"
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>
        </div>

        {/* Mode Switcher: GIS Mode <-> Delivery Mode (ONLY shown when account has Delivery active and NOT in Delivery-Only Desktop App) */}
        {!sidebarCollapsed && deliveryActive && !isDesktopDeliveryApp && (
          <div className="px-3 pt-2.5 pb-1.5 shrink-0">
            <div className="grid grid-cols-2 p-1 rounded-xl bg-slate-100 border border-slate-200/90 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => selectTab('map')}
                className={`py-1.5 rounded-lg transition ${
                  !isDeliveryMode
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                GIS Mode
              </button>
              <button
                type="button"
                onClick={() => selectTab('delivery_map')}
                className={`py-1.5 rounded-lg flex items-center justify-center gap-1 transition ${
                  isDeliveryMode
                    ? 'bg-sky-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Truck className="w-3 h-3" />
                Delivery
              </button>
            </div>
          </div>
        )}

        {/* Customize Menu Toolbar (GIS Mode Expanded) */}
        {!sidebarCollapsed && !isDeliveryMode && (
          <div className="px-3 pt-2.5 pb-1.5 flex items-center justify-between gap-1 shrink-0">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
              Navigation
            </span>
            <button
              type="button"
              onClick={() => {
                setMenuCustomizeMode((v) => !v);
                setEditingHeaderId(null);
              }}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold transition ${
                menuCustomizeMode
                  ? 'bg-sky-600 text-white shadow-xs'
                  : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'
              }`}
              title="Customize menu headers and organize items"
            >
              <SlidersHorizontal className="w-3 h-3" />
              {menuCustomizeMode ? 'Done' : 'Headers'}
            </button>
          </div>
        )}

        {/* Add Custom Header Bar (when Customize mode is active) */}
        {!sidebarCollapsed && menuCustomizeMode && (
          <div className="mx-3 mb-2 p-2 rounded-xl bg-sky-50/90 border border-sky-200 space-y-1.5 shrink-0">
            <div className="flex items-center gap-1">
              <input
                type="text"
                value={newHeaderName}
                onChange={(e) => setNewHeaderName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAddCustomHeader();
                }}
                placeholder="New menu header..."
                className="flex-1 min-w-0 rounded-lg border border-sky-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 focus:outline-none focus:border-sky-500"
              />
              <button
                type="button"
                onClick={handleAddCustomHeader}
                className="p-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white transition shrink-0"
                title="Add custom menu header"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex items-center justify-between text-[10px] text-sky-800">
              <span>Rename or move items below</span>
              <button
                type="button"
                onClick={handleResetMenuGroups}
                className="inline-flex items-center gap-0.5 font-bold text-slate-500 hover:text-rose-600 transition"
                title="Reset menu headers to default"
              >
                <RotateCcw className="w-2.5 h-2.5" />
                Reset
              </button>
            </div>
          </div>
        )}

        {/* Scrollable Navigation (Dedicated Delivery Command Suite in Delivery Mode, or Custom Slide-Down Groups in GIS Mode) */}
        <nav className="flex-1 overflow-y-auto px-2.5 py-1.5 space-y-2">
          {isDeliveryMode ? (
            sidebarCollapsed ? (
              <div className="flex flex-col items-center gap-1.5 pt-1">
                {DELIVERY_TABS.map((tid) => {
                  const tab = allNavTabs.find((t) => t.id === tid);
                  if (!tab) return null;
                  const Icon = tab.icon;
                  const isActive = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => selectTab(tab.id)}
                      title={`${tab.label} — ${tab.desc}`}
                      className={`w-11 h-11 rounded-xl flex items-center justify-center transition ${
                        isActive
                          ? 'bg-sky-600 text-white shadow-sm'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      <Icon className="w-4.5 h-4.5" />
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="space-y-2 pt-1">
                {(
                  isDeliveryDispatcher
                    ? ([
                    {
                      id: 'del-dispatch',
                      title: 'Dispatch & Live Map',
                      items: [
                        {
                          id: 'delivery_map',
                          label: 'Delivery Map',
                          desc: 'Assign address / GPS / LSD',
                          icon: MapIcon,
                          active: activeTab === 'delivery_map',
                          onClick: () => selectTab('delivery_map'),
                        },
                        {
                          id: 'delivery_schedule',
                          label: 'Delivery Schedule',
                          desc: 'Drag & drop times & drivers',
                          icon: Calendar,
                          active: activeTab === 'delivery_schedule',
                          onClick: () => selectTab('delivery_schedule'),
                        },
                        {
                          id: 'delivery',
                          label: 'Active Deliveries',
                          desc: 'Daily slideouts & live jobs',
                          icon: Truck,
                          active:
                            activeTab === 'delivery' &&
                            (!deliveryAction || deliveryAction.kind === 'board'),
                          onClick: () => {
                            selectTab('delivery');
                            setDeliveryAction({ kind: 'board', ts: Date.now() });
                          },
                        },
                        {
                          id: 'del-archive',
                          label: 'Archived Deliveries',
                          desc: 'Completed & archived by day',
                          icon: FolderKanban,
                          active: activeTab === 'delivery' && deliveryAction?.kind === 'archive',
                          onClick: () => {
                            selectTab('delivery');
                            setDeliveryAction({ kind: 'archive', ts: Date.now() });
                          },
                        },
                        {
                          id: 'del-add-delivery',
                          label: 'Add Delivery',
                          desc: 'Create & live dispatch a job',
                          icon: Plus,
                          active: activeTab === 'delivery' && deliveryAction?.kind === 'add_delivery',
                          onClick: () => {
                            selectTab('delivery');
                            setDeliveryAction({ kind: 'add_delivery', ts: Date.now() });
                          },
                        },
                        {
                          id: 'delivery_form',
                          label: 'Client Request Form',
                          desc: 'Company portal quote form',
                          icon: ClipboardPlus,
                          active: activeTab === 'delivery_form',
                          onClick: () => selectTab('delivery_form'),
                        },
                      ],
                    },
                    {
                      id: 'del-team',
                      title: 'Fleet & Team',
                      items: [
                        {
                          id: 'del-personnel',
                          label: 'Delivery & Hotshot Personnel',
                          desc: 'Add crew & set commissions',
                          icon: Shield,
                          active: activeTab === 'delivery' && deliveryAction?.kind === 'personnel',
                          onClick: () => {
                            selectTab('delivery');
                            setDeliveryAction({ kind: 'personnel', ts: Date.now() });
                          },
                        },
                        {
                          id: 'del-team-wizard',
                          label: 'Add Team Wizard',
                          desc: '4-step crew onboarding wizard',
                          icon: Users,
                          active: activeTab === 'delivery' && deliveryAction?.kind === 'team-wizard',
                          onClick: () => {
                            selectTab('delivery');
                            setDeliveryAction({ kind: 'team-wizard', ts: Date.now() });
                          },
                        },
                        {
                          id: 'del-connect',
                          label: 'Account Connect',
                          desc: 'Link accounts & share data',
                          icon: ArrowLeftRight,
                          active: activeTab === 'connect',
                          onClick: () => selectTab('connect'),
                        },
                      ],
                    },
                    {
                      id: 'del-billing',
                      title: 'Invoicing, Pricing & Portal',
                      items: [
                        {
                          id: 'del-invoicing',
                          label: 'Invoicing & Payments',
                          desc: 'Send invoices • Paid / Delinquent',
                          icon: FileSpreadsheet,
                          active: activeTab === 'delivery' && deliveryAction?.kind === 'invoicing',
                          onClick: () => {
                            selectTab('delivery');
                            setDeliveryAction({ kind: 'invoicing', ts: Date.now() });
                          },
                        },
                        {
                          id: 'del-company-pricing',
                          label: 'Company Pricing',
                          desc: 'Per km/mi, surcharges & comm.',
                          icon: Coins,
                          active: activeTab === 'delivery' && deliveryAction?.kind === 'company-pricing',
                          onClick: () => {
                            selectTab('delivery');
                            setDeliveryAction({ kind: 'company-pricing', ts: Date.now() });
                          },
                        },
                        {
                          id: 'del-plan-seats',
                          label: 'Plan & Seats',
                          desc: 'Starter / Fleet Pro seats',
                          icon: SlidersHorizontal,
                          active: activeTab === 'delivery' && deliveryAction?.kind === 'plan-setup',
                          onClick: () => {
                            selectTab('delivery');
                            setDeliveryAction({ kind: 'plan-setup', ts: Date.now() });
                          },
                        },
                        {
                          id: 'company_portal',
                          label: 'Company Portal',
                          desc: 'Client history, costs & re-order',
                          icon: Building2,
                          active: activeTab === 'company_portal',
                          onClick: () => selectTab('company_portal'),
                        },
                      ],
                    },
                    {
                      id: 'del-help',
                      title: 'Help & Support',
                      items: [
                        {
                          id: 'del-faq',
                          label: 'Instructions & FAQ',
                          desc: 'Step-by-step Delivery guides',
                          icon: HelpCircle,
                          active: activeTab === 'faq',
                          onClick: () => selectTab('faq'),
                        },
                        {
                          id: 'del-geodude',
                          label: 'Ask GEO Dude',
                          desc: 'Quick help & conversions',
                          icon: MessageSquare,
                          active: geoDudeOpen,
                          onClick: () => setGeoDudeOpen(true),
                        },
                      ],
                    },
                  ] as const)
                    : ([
                    {
                      id: 'del-dispatch',
                      title: 'My Deliveries & Earnings',
                      items: [
                        {
                          id: 'delivery',
                          label: 'My Deliveries & Earnings',
                          desc: 'Daily commission & accept jobs',
                          icon: Truck,
                          active:
                            activeTab === 'delivery' &&
                            (!deliveryAction || deliveryAction.kind === 'board'),
                          onClick: () => {
                            selectTab('delivery');
                            setDeliveryAction({ kind: 'board', ts: Date.now() });
                          },
                        },
                        {
                          id: 'delivery_map',
                          label: 'Delivery Map',
                          desc: 'Pickup, dropoff & live routes',
                          icon: MapIcon,
                          active: activeTab === 'delivery_map',
                          onClick: () => selectTab('delivery_map'),
                        },
                        {
                          id: 'delivery_schedule',
                          label: 'My Schedule',
                          desc: 'Est. pickup & delivery times',
                          icon: Calendar,
                          active: activeTab === 'delivery_schedule',
                          onClick: () => selectTab('delivery_schedule'),
                        },
                        {
                          id: 'del-archive',
                          label: 'Completed Archive',
                          desc: 'Past deliveries & earnings',
                          icon: FolderKanban,
                          active: activeTab === 'delivery' && deliveryAction?.kind === 'archive',
                          onClick: () => {
                            selectTab('delivery');
                            setDeliveryAction({ kind: 'archive', ts: Date.now() });
                          },
                        },
                      ],
                    },
                    {
                      id: 'del-help',
                      title: 'Team & Support',
                      items: [
                        {
                          id: 'del-connect',
                          label: 'Account Connect',
                          desc: 'Link accounts & sync phone',
                          icon: ArrowLeftRight,
                          active: activeTab === 'connect',
                          onClick: () => selectTab('connect'),
                        },
                        {
                          id: 'del-faq',
                          label: 'Instructions & FAQ',
                          desc: 'Driver & Delivery guides',
                          icon: HelpCircle,
                          active: activeTab === 'faq',
                          onClick: () => selectTab('faq'),
                        },
                        {
                          id: 'del-geodude',
                          label: 'Ask GEO Dude',
                          desc: 'Quick help & conversions',
                          icon: MessageSquare,
                          active: geoDudeOpen,
                          onClick: () => setGeoDudeOpen(true),
                        },
                      ],
                    },
                  ] as const)
                ).map((group) => {
                  const isOpen = openDeliveryGroups[group.id] !== false;
                  const hasActive = group.items.some((i) => i.active);
                  return (
                    <div
                      key={group.id}
                      className="rounded-xl border border-slate-200/80 bg-slate-50/70 overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setOpenDeliveryGroups((prev) => ({
                            ...prev,
                            [group.id]: prev[group.id] === false ? true : false,
                          }))
                        }
                        className="w-full px-3 py-2 bg-white/90 hover:bg-sky-50/60 flex items-center justify-between gap-2 text-left transition"
                      >
                        <span
                          className={`text-[10px] font-extrabold uppercase tracking-wider truncate ${
                            hasActive ? 'text-sky-700' : 'text-slate-600'
                          }`}
                        >
                          {group.title}
                        </span>
                        <ChevronDown
                          className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-200 ${
                            isOpen ? 'rotate-0' : '-rotate-90'
                          }`}
                        />
                      </button>

                      <div
                        className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
                          isOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
                        }`}
                      >
                        <div className="overflow-hidden">
                          <div className="p-1.5 space-y-1">
                            {group.items.map((item) => {
                              const Icon = item.icon;
                              return (
                                <button
                                  key={item.id}
                                  type="button"
                                  onClick={item.onClick}
                                  className={`w-full rounded-lg px-2.5 py-2 flex items-center gap-2.5 text-left transition ${
                                    item.active
                                      ? 'bg-sky-600 text-white font-bold shadow-xs'
                                      : 'text-slate-700 hover:bg-white hover:text-slate-950'
                                  }`}
                                >
                                  <Icon
                                    className={`w-4 h-4 shrink-0 ${
                                      item.active ? 'text-white' : 'text-sky-600'
                                    }`}
                                  />
                                  <div className="min-w-0">
                                    <div className="text-xs font-bold leading-tight truncate">
                                      {item.label}
                                    </div>
                                    <div
                                      className={`text-[10px] leading-tight truncate mt-0.5 ${
                                        item.active ? 'text-sky-100' : 'text-slate-500'
                                      }`}
                                    >
                                      {item.desc}
                                    </div>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}

                {!isDesktopDeliveryApp && (
                  <div className="pt-2 mt-2 border-t border-slate-200 px-1">
                    <button
                      type="button"
                      onClick={() => selectTab('map')}
                      className="w-full py-2 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 hover:text-slate-900 text-xs font-bold flex items-center justify-center gap-1.5 transition"
                    >
                      ← Back to GIS Mode
                    </button>
                  </div>
                )}
              </div>
            )
          ) : sidebarCollapsed ? (
            /* Slim icon-only rail when collapsed */
            <div className="flex flex-col items-center gap-1.5">
              {allNavTabs
                .filter((tab) => deliveryActive || !DELIVERY_TABS.includes(tab.id))
                .map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => selectTab(tab.id)}
                    title={`${tab.label} — ${tab.desc}`}
                    className={`relative w-11 h-11 rounded-xl flex items-center justify-center transition ${
                      isActive
                        ? 'bg-slate-900 text-white shadow-sm'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="w-4.5 h-4.5" />
                    {tab.id === 'map' && datasets.length > 0 && (
                      <span className="absolute -top-1 -right-1 px-1 min-w-[16px] h-4 rounded-full bg-sky-500 text-white text-[9px] font-mono font-bold flex items-center justify-center">
                        {datasets.length}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ) : (
            /* Expanded Slide-Down Groups */
            <>
              {menuGroups
                .filter((group) => {
                  // Only show Delivery/Modules group when the account has Delivery Module active
                  if (!deliveryActive && group.items.length > 0 && group.items.every((id) => DELIVERY_TABS.includes(id))) {
                    return false;
                  }
                  return true;
                })
                .map((group) => {
                const isOpen = openGroups[group.id] !== false;
                const groupTabs = group.items
                  .filter((id) => deliveryActive || !DELIVERY_TABS.includes(id))
                  .map((id) => allNavTabs.find((t) => t.id === id))
                  .filter((t): t is (typeof allNavTabs)[number] => Boolean(t));
                const hasActiveChild = groupTabs.some((t) => t.id === activeTab);

                return (
                  <div
                    key={group.id}
                    className="rounded-xl border border-slate-200/70 bg-slate-50/60 overflow-hidden"
                  >
                    {/* Main Group Header (click to slide down / collapse, or inline rename) */}
                    <div className="flex items-center gap-1 px-2.5 py-2 bg-white/80 hover:bg-slate-100/80 transition">
                      {editingHeaderId === group.id ? (
                        <div className="flex-1 flex items-center gap-1 min-w-0">
                          <input
                            type="text"
                            autoFocus
                            value={editingHeaderTitle}
                            onChange={(e) => setEditingHeaderTitle(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleRenameHeader(group.id);
                              if (e.key === 'Escape') setEditingHeaderId(null);
                            }}
                            className="flex-1 min-w-0 rounded-md border border-sky-400 bg-white px-1.5 py-0.5 text-xs font-bold text-slate-900 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => handleRenameHeader(group.id)}
                            className="p-1 rounded-md bg-sky-600 text-white hover:bg-sky-700"
                            title="Save header name"
                          >
                            <Check className="w-3 h-3" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => toggleMenuGroup(group.id)}
                            className="flex-1 flex items-center justify-between gap-1.5 text-left min-w-0"
                          >
                            <span
                              className={`text-[11px] font-extrabold uppercase tracking-wider truncate ${
                                hasActiveChild ? 'text-sky-700' : 'text-slate-600'
                              }`}
                            >
                              {group.title}
                            </span>
                            <ChevronDown
                              className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-200 ${
                                isOpen ? 'rotate-0' : '-rotate-90'
                              }`}
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingHeaderId(group.id);
                              setEditingHeaderTitle(group.title);
                            }}
                            className={`p-1 rounded-md text-slate-400 hover:text-sky-600 hover:bg-sky-50 transition shrink-0 ${
                              menuCustomizeMode ? 'opacity-100' : 'opacity-60 hover:opacity-100'
                            }`}
                            title="Rename menu header"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          {menuCustomizeMode && menuGroups.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleDeleteHeader(group.id)}
                              className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition shrink-0"
                              title="Delete header (items move to first group)"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </>
                      )}
                    </div>

                    {/* Smooth Slide-Down Associated Items */}
                    <div
                      className={`grid transition-all duration-200 ease-out ${
                        isOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
                      }`}
                    >
                      <div className="overflow-hidden">
                        <div className="p-1.5 space-y-0.5">
                          {groupTabs.length === 0 ? (
                            <div className="px-2 py-1.5 text-[11px] text-slate-400 italic">
                              No items — move items here in Headers mode
                            </div>
                          ) : (
                            groupTabs.map((tab) => {
                              const Icon = tab.icon;
                              const isActive = activeTab === tab.id;
                              return (
                                <div key={tab.id} className="space-y-1">
                                  <button
                                    type="button"
                                    onClick={() => selectTab(tab.id)}
                                    className={`w-full px-2.5 py-2 rounded-lg text-left flex items-center gap-2.5 transition ${
                                      isActive
                                        ? 'bg-slate-900 text-white shadow-xs'
                                        : 'text-slate-700 hover:bg-white hover:text-slate-900'
                                    }`}
                                  >
                                    <Icon
                                      className={`w-4 h-4 shrink-0 ${
                                        isActive ? 'text-sky-400' : 'text-slate-400'
                                      }`}
                                    />
                                    <div className="min-w-0 flex-1">
                                      <div className="text-xs font-bold leading-tight truncate">
                                        {tab.label}
                                      </div>
                                      <div
                                        className={`text-[10px] leading-tight truncate mt-0.5 ${
                                          isActive ? 'text-slate-300' : 'text-slate-400'
                                        }`}
                                      >
                                        {tab.desc}
                                      </div>
                                    </div>
                                    {tab.id === 'map' && datasets.length > 0 && (
                                      <span
                                        className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold shrink-0 ${
                                          isActive
                                            ? 'bg-sky-500 text-white'
                                            : 'bg-sky-100 text-sky-700'
                                        }`}
                                      >
                                        {datasets.length}
                                      </span>
                                    )}
                                  </button>

                                  {menuCustomizeMode && menuGroups.length > 1 && (
                                    <div className="px-2 pb-1 flex items-center gap-1">
                                      <span className="text-[9px] font-bold text-slate-400 uppercase">
                                        Group:
                                      </span>
                                      <select
                                        value={group.id}
                                        onChange={(e) => handleMoveItemToGroup(tab.id, e.target.value)}
                                        className="flex-1 min-w-0 rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 focus:outline-none focus:border-sky-400"
                                      >
                                        {menuGroups.map((opt) => (
                                          <option key={opt.id} value={opt.id}>
                                            {opt.title}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                  )}
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* Admin Tab (if signed in as Admin and not already in a custom group) */}
              {authUser?.isAdmin && !menuGroups.some((g) => g.items.includes('admin')) && (
                <button
                  type="button"
                  onClick={() => selectTab('admin')}
                  className={`w-full px-3 py-2 rounded-xl text-left flex items-center gap-2.5 text-xs font-bold transition ${
                    activeTab === 'admin'
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-700 bg-slate-50 border border-slate-200/70 hover:bg-white'
                  }`}
                >
                  <Shield className="w-4 h-4 text-rose-500 shrink-0" />
                  <span>Admin Dashboard</span>
                </button>
              )}
            </>
          )}
        </nav>

        {/* Bottom Pinned GEO Dude, Credits & Account Panel */}
        <div className="p-2.5 border-t border-slate-200/80 space-y-2 bg-slate-50/70 shrink-0">
          {/* GEO Dude Launcher in Left Sidebar (never overlaps map or conversion buttons!) */}
          <button
            type="button"
            onClick={() => setGeoDudeOpen((v) => !v)}
            className={`w-full rounded-xl transition flex items-center ${
              sidebarCollapsed ? 'justify-center p-1.5' : 'justify-between px-2.5 py-2 gap-2'
            } ${
              geoDudeOpen
                ? 'bg-sky-600 text-white shadow-sm'
                : 'bg-slate-900 hover:bg-slate-800 text-white shadow-xs'
            }`}
            title="Open GEO Dude — Site Guide & In-Chat Converter"
          >
            <div className="flex items-center gap-2 min-w-0">
              <img
                src="/logo.jpg"
                alt="GEO Dude"
                className="w-7 h-7 aspect-square rounded-full object-cover ring-1 ring-sky-400 shrink-0"
              />
              {!sidebarCollapsed && (
                <div className="text-left min-w-0">
                  <div className="text-xs font-extrabold leading-none truncate">GEO Dude</div>
                  <div className="text-[9px] text-sky-300 font-semibold mt-0.5 leading-none truncate">
                    Convert &amp; Help
                  </div>
                </div>
              )}
            </div>
            {!sidebarCollapsed && <MessageSquare className="w-3.5 h-3.5 text-sky-300 shrink-0" />}
          </button>

          <button
            type="button"
            onClick={() => openPricing()}
            className={`w-full px-2.5 py-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
              account.balance <= 0.75
                ? 'bg-rose-50 border-rose-300 text-rose-700 hover:bg-rose-100'
                : 'bg-amber-50 border-amber-200 text-amber-900 hover:border-amber-400'
            }`}
            title="View credits, usage history & pricing plans"
          >
            <Coins className="w-4 h-4 text-amber-600 shrink-0" />
            {!sidebarCollapsed && (
              <>
                <span className="font-mono font-bold">{account.balance.toFixed(2)}</span>
                <span className="text-[11px] opacity-70">/ {account.maxCredits} cr</span>
              </>
            )}
          </button>

          {authUser ? (
            <div
              className={`flex items-center ${
                sidebarCollapsed ? 'justify-center' : 'justify-between'
              } gap-1 px-2 py-1.5 rounded-xl bg-sky-50 border border-sky-200`}
            >
              <button
                type="button"
                onClick={() => setProfileModal({ open: true, onboarding: false })}
                className="flex items-center gap-2 min-w-0 flex-1 text-left hover:opacity-80 transition"
                title="Edit profile, default map center & security"
              >
                <div className="w-7 h-7 rounded-lg bg-sky-600 text-white flex items-center justify-center shrink-0">
                  <User className="w-3.5 h-3.5" />
                </div>
                {!sidebarCollapsed && (
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-sky-950 truncate">
                      {authUser.displayName}
                    </div>
                    <div className="text-[10px] text-sky-700 truncate">Profile &amp; Map Center</div>
                  </div>
                )}
              </button>
              {!sidebarCollapsed && (
                <button
                  type="button"
                  onClick={handleAccountLogout}
                  className="p-1.5 rounded-lg hover:bg-sky-100 text-sky-700 transition shrink-0"
                  title="Sign out"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="w-full px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition"
              title="Sign In"
            >
              <User className="w-3.5 h-3.5 shrink-0" />
              {!sidebarCollapsed && <span>Sign In</span>}
            </button>
          )}
        </div>
      </aside>

      {/* Main Content Column (Right of Sidebar on Desktop, Full Width on Mobile) */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* iPhone & Android PWA Install Banner (hidden on full-page Map) */}
        {activeTab !== 'map' && activeTab !== 'delivery_map' && <InstallAppBanner />}

        {/* Mobile-Only Compact Top Navbar (hidden on desktop where left sidebar lives, and hidden on mobile full-page Map) */}
        <header
          className={`${
            activeTab === 'map' ? 'hidden' : 'md:hidden'
          } sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-slate-200/80`}
        >
          <div className="px-3 h-14 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => selectTab('converter')}
              className="flex items-center gap-2 text-left group shrink-0"
            >
              <img
                src="/logo.jpg"
                alt="My GeoCenter Logo"
                className="w-8 h-8 rounded-xl object-cover shadow-md shadow-sky-900/20 ring-1 ring-slate-900/10"
              />
              <div>
                <div className="font-extrabold text-slate-900 tracking-tight leading-none text-sm">
                  My GeoCenter
                </div>
                <div className="text-[10px] font-semibold text-sky-600 mt-0.5">
                  {currentTabMeta.label}
                </div>
              </div>
            </button>

            {/* Credits Balance Pill + Account + Mobile Menu Button */}
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => openPricing()}
                className={`px-2 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1 whitespace-nowrap transition ${
                  account.balance <= 0.75
                    ? 'bg-rose-50 border-rose-300 text-rose-700'
                    : 'bg-amber-50 border-amber-200 text-amber-900'
                }`}
              >
                <Coins className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span className="font-mono">{account.balance.toFixed(2)}</span>
              </button>

              {authUser ? (
                <button
                  type="button"
                  onClick={() => setProfileModal({ open: true, onboarding: false })}
                  className="p-1.5 rounded-xl bg-sky-50 border border-sky-200 text-sky-700"
                  title="Edit profile"
                >
                  <User className="w-4 h-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setAuthModalOpen(true)}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-semibold flex items-center gap-1"
                >
                  <User className="w-3.5 h-3.5" />
                  <span>Sign In</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setMobileMenuOpen((v) => !v)}
                className={`p-2 rounded-xl border transition ${
                  mobileMenuOpen
                    ? 'bg-slate-900 border-slate-900 text-white'
                    : 'bg-slate-50 border-slate-200 text-slate-700'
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
            {/* Main Page Platform Toggle: GIS Platform <-> Delivery & Hotshot Module */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex p-1 rounded-2xl bg-slate-100 border border-slate-200 shadow-2xs">
                <button
                  type="button"
                  onClick={() => setHeroPromoMode('gis')}
                  className={`px-4 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 transition ${
                    heroPromoMode === 'gis'
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <MapIcon className="w-3.5 h-3.5 text-sky-400" />
                  GIS, Land &amp; Field Mapping
                </button>
                <button
                  type="button"
                  onClick={() => setHeroPromoMode('delivery')}
                  className={`px-4 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 transition ${
                    heroPromoMode === 'delivery'
                      ? 'bg-sky-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Truck className="w-3.5 h-3.5" />
                  Delivery &amp; Hotshot Module
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[9px] font-extrabold uppercase ${
                      heroPromoMode === 'delivery'
                        ? 'bg-white/20 text-white'
                        : 'bg-sky-100 text-sky-700'
                    }`}
                  >
                    {deliveryActive ? 'Active' : 'From $49/mo'}
                  </span>
                </button>
              </div>
              {deliveryActive && (
                <button
                  type="button"
                  onClick={() => selectTab('delivery_map')}
                  className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition"
                >
                  <Truck className="w-3.5 h-3.5" />
                  Open Delivery Mode
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {heroPromoMode === 'delivery' ? (
              /* Advertised Delivery & Hotshot Module Full Showcase on Main Page */
              <div className="space-y-6">
                <div className="rounded-3xl bg-gradient-to-br from-slate-900 via-[#0a2f4d] to-sky-900 text-white p-6 sm:p-8 shadow-md border border-sky-400/20 space-y-6">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                    <div className="max-w-2xl space-y-3">
                      <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-sky-500/20 border border-sky-400/30 text-sky-200 text-[11px] font-bold uppercase tracking-wider">
                        <Truck className="w-3.5 h-3.5" />
                        Paid Monthly Company Add-On • Live Dispatch, Hotshot &amp; Invoicing
                      </div>
                      <h2 className="text-2xl sm:text-4xl font-black tracking-tight leading-tight">
                        Live Delivery &amp; Hotshot Dispatch —{' '}
                        <span className="text-sky-300">Built Right Into Your Map</span>
                      </h2>
                      <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                        Switch your entire workspace into <strong>Delivery Mode</strong>. Dispatch street addresses, GPS coordinates, or Canadian LSDs with real highway routing &amp; <strong>Required-By deadlines</strong>, give drivers a clean <strong>Uber/Instacart-style Phone App</strong> (daily commission totals, Accept → Picked Up → Delivered, zero client pricing), attach <strong>TDG Placards &amp; SDS Sheets</strong>, receive live <strong>POD photos</strong> at Main Office, and bill with custom <strong>Per KM / Per Mile</strong> rate cards &amp; <strong>Paid / Not Paid / Delinquent</strong> invoicing.
                      </p>
                      <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] font-bold text-sky-200">
                        <span className="px-2.5 py-1 rounded-lg bg-white/10 border border-white/10">✓ Real Road KM &amp; Hours (OSRM)</span>
                        <span className="px-2.5 py-1 rounded-lg bg-white/10 border border-white/10">✓ Dispatch-Only Pricing &amp; Driver Commissions</span>
                        <span className="px-2.5 py-1 rounded-lg bg-white/10 border border-white/10">✓ Strict Off-Duty GPS Privacy</span>
                        <span className="px-2.5 py-1 rounded-lg bg-white/10 border border-white/10">✓ Free Access for Linked Team Members</span>
                      </div>
                    </div>

                    <div className="rounded-2xl bg-white/10 backdrop-blur border border-white/15 p-5 min-w-[260px] space-y-2.5 shrink-0">
                      <div className="text-[10px] font-extrabold uppercase tracking-wider text-sky-300">Monthly Company Pricing</div>
                      <div className="flex items-baseline gap-1.5">
                        <span className="text-3xl font-black font-mono">$49</span>
                        <span className="text-xs text-slate-300">/mo Starter (2 users)</span>
                      </div>
                      <div className="text-[11px] text-slate-300">
                        +$25/extra user • <strong>Fleet Pro $149/mo</strong> (6 users)
                      </div>
                      <div className="text-[10px] text-emerald-300 font-semibold">
                        Unlimited deliveries, POD photos, SDS sheets &amp; invoices.
                      </div>
                      <button
                        type="button"
                        onClick={() => selectTab('delivery')}
                        className="w-full mt-2 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-white text-xs font-extrabold shadow-sm flex items-center justify-center gap-1.5 transition"
                      >
                        {deliveryActive ? 'Open Delivery Dispatch' : 'Activate Delivery Module'}
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => selectTab('faq')}
                        className="w-full py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-white text-[11px] font-bold flex items-center justify-center gap-1.5 transition"
                      >
                        <HelpCircle className="w-3.5 h-3.5 text-sky-300" />
                        See How Delivery Mode Works
                      </button>
                    </div>
                  </div>
                </div>

                {/* 12-Card Delivery Feature Showcase Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                  {[
                    {
                      badge: 'Real Road Routing',
                      title: 'Address, GPS & LSD Map',
                      desc: 'Pin any street address, GPS pair, or Canadian LSD on the Delivery Map with real highway driving km & hours (not crow-flies).',
                      icon: MapIcon,
                      accent: 'border-sky-200 bg-gradient-to-br from-sky-50/90 to-white',
                      iconBg: 'bg-sky-600',
                      badgeCls: 'bg-sky-100 text-sky-800',
                      tab: 'delivery_map' as TabId,
                    },
                    {
                      badge: 'Uber / Instacart Style',
                      title: 'Clean Driver App & Daily Earnings',
                      desc: 'Drivers see ONLY their assigned jobs, daily commission totals, Accept → Mark Picked Up → Mark Delivered — zero client pricing or dispatch clutter.',
                      icon: Smartphone,
                      accent: 'border-emerald-200 bg-gradient-to-br from-emerald-50/90 to-white',
                      iconBg: 'bg-emerald-600',
                      badgeCls: 'bg-emerald-100 text-emerald-800',
                      tab: 'delivery' as TabId,
                    },
                    {
                      badge: '4-Level Rules',
                      title: 'Custom Driver Commissions',
                      desc: 'Dispatch sets commissions by Company Default, per Team Member, per Customer, or per Delivery (% or Flat $) — auto-totaled daily for drivers.',
                      icon: Calculator,
                      accent: 'border-lime-200 bg-gradient-to-br from-lime-50/90 to-white',
                      iconBg: 'bg-lime-600',
                      badgeCls: 'bg-lime-100 text-lime-800',
                      tab: 'delivery' as TabId,
                    },
                    {
                      badge: 'Off-Duty Privacy',
                      title: 'Zero Off-Duty GPS Tracking',
                      desc: 'When a driver goes Offline, all GPS pings stop immediately, live coordinates are wiped, and status strictly shows Offline until they go back on duty.',
                      icon: Shield,
                      accent: 'border-slate-300 bg-gradient-to-br from-slate-100/90 to-white',
                      iconBg: 'bg-slate-800',
                      badgeCls: 'bg-slate-200 text-slate-800',
                      tab: 'delivery_map' as TabId,
                    },
                    {
                      badge: 'Required By & Overdue',
                      title: 'Delivery Deadlines & Phone Alerts',
                      desc: 'Set Delivery Required By date & time — drivers get vibrating phone pickup alerts with deadlines, and late jobs flag OVERDUE automatically.',
                      icon: CheckCircle2,
                      accent: 'border-blue-200 bg-gradient-to-br from-blue-50/90 to-white',
                      iconBg: 'bg-blue-600',
                      badgeCls: 'bg-blue-100 text-blue-800',
                      tab: 'delivery' as TabId,
                    },
                    {
                      badge: 'TDG / Hazmat Ready',
                      title: 'Placards Required & SDS Sheets',
                      desc: 'Flag required TDG placard classes/UN# and attach PDF or link SDS sheets that open in 1 tap on the driver’s phone & detailed invoice.',
                      icon: Flame,
                      accent: 'border-amber-200 bg-gradient-to-br from-amber-50/90 to-white',
                      iconBg: 'bg-amber-600',
                      badgeCls: 'bg-amber-100 text-amber-800',
                      tab: 'delivery' as TabId,
                    },
                    {
                      badge: 'Proof of Delivery',
                      title: 'Driver Photos → Main Office',
                      desc: 'Drivers snap delivery photos from their phone camera straight to Main Office Dispatch; toggle exactly which photos appear on the client PDF invoice.',
                      icon: Camera,
                      accent: 'border-indigo-200 bg-gradient-to-br from-indigo-50/90 to-white',
                      iconBg: 'bg-indigo-600',
                      badgeCls: 'bg-indigo-100 text-indigo-800',
                      tab: 'delivery' as TabId,
                    },
                    {
                      badge: 'Per KM or Per Mile',
                      title: 'Custom Company Rate Card',
                      desc: 'Set Per KM or Per Mile rates, Hourly, Base Fee, Tax, Fuel/Rush/After-Hours surcharges & custom items — each with an Active/Off toggle.',
                      icon: Coins,
                      accent: 'border-teal-200 bg-gradient-to-br from-teal-50/90 to-white',
                      iconBg: 'bg-teal-600',
                      badgeCls: 'bg-teal-100 text-teal-800',
                      tab: 'delivery' as TabId,
                    },
                    {
                      badge: 'Paid · Unpaid · Delinquent',
                      title: 'Daily Slideouts & Detailed Invoices',
                      desc: 'Organize Active & Archived deliveries in daily slideouts, email/print detailed PDF invoices with POD photos, and track Paid / Delinquent balances.',
                      icon: FileSpreadsheet,
                      accent: 'border-rose-200 bg-gradient-to-br from-rose-50/90 to-white',
                      iconBg: 'bg-rose-600',
                      badgeCls: 'bg-rose-100 text-rose-800',
                      tab: 'delivery' as TabId,
                    },
                    {
                      badge: '4-Step Team Wizard',
                      title: 'Delivery & Hotshot Crew',
                      desc: 'Onboard Drivers, Hotshot Personnel & Dispatchers in seconds — team members access the Delivery App automatically without personal activation.',
                      icon: Users,
                      accent: 'border-cyan-200 bg-gradient-to-br from-cyan-50/90 to-white',
                      iconBg: 'bg-cyan-600',
                      badgeCls: 'bg-cyan-100 text-cyan-800',
                      tab: 'delivery' as TabId,
                    },
                    {
                      badge: 'Client Self-Serve',
                      title: 'Company Client Portal',
                      desc: 'Let requesting companies submit delivery orders with live company-rate quotes, Required-By times, saved cost history & 1-click re-order.',
                      icon: Building2,
                      accent: 'border-violet-200 bg-gradient-to-br from-violet-50/90 to-white',
                      iconBg: 'bg-violet-600',
                      badgeCls: 'bg-violet-100 text-violet-800',
                      tab: 'company_portal' as TabId,
                    },
                    {
                      badge: 'Full-Screen PWA',
                      title: 'Mobile Map & Active Popover',
                      desc: '100% full-screen Delivery Map on phones with floating Information drawer, clickable Active Deliveries list & 1-tap turn-by-turn navigation.',
                      icon: Compass,
                      accent: 'border-fuchsia-200 bg-gradient-to-br from-fuchsia-50/90 to-white',
                      iconBg: 'bg-fuchsia-600',
                      badgeCls: 'bg-fuchsia-100 text-fuchsia-800',
                      tab: 'delivery_map' as TabId,
                    },
                  ].map((card) => {
                    const Icon = card.icon;
                    return (
                      <button
                        key={card.title}
                        type="button"
                        onClick={() => selectTab(deliveryActive ? card.tab : 'delivery')}
                        className={`group text-left rounded-2xl border p-4 hover:shadow-md transition ${card.accent}`}
                      >
                        <div className="flex items-center justify-between mb-2">
                          <span className={`w-8 h-8 rounded-lg text-white flex items-center justify-center ${card.iconBg}`}>
                            <Icon className="w-4 h-4" />
                          </span>
                          <span className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${card.badgeCls}`}>
                            {card.badge}
                          </span>
                        </div>
                        <div className="font-bold text-sm text-slate-900 flex items-center justify-between gap-1">
                          <span>{card.title}</span>
                          <ArrowRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-sky-600 group-hover:translate-x-0.5 transition shrink-0" />
                        </div>
                        <p className="text-xs text-slate-600 mt-1 leading-relaxed">{card.desc}</p>
                      </button>
                    );
                  })}
                </div>

                {/* Delivery Plan Comparison Strip */}
                <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-2xs">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
                    <div>
                      <div className="text-xs font-extrabold uppercase tracking-wider text-sky-600">
                        Transparent Monthly Company Plans
                      </div>
                      <h3 className="text-base font-black text-slate-900">
                        Save 60–75% compared to Onfleet, Routific &amp; Detrack — with Canadian LSD &amp; TDG built in
                      </h3>
                    </div>
                    <span className="text-[11px] font-bold px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                      Cancel Anytime • Live Cloud DB
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4">
                    <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col justify-between gap-3">
                      <div>
                        <div className="flex items-baseline justify-between">
                          <div className="text-sm font-extrabold text-slate-900">Starter Company Dispatch</div>
                          <div className="text-xl font-black font-mono text-sky-700">$49<span className="text-xs font-semibold text-slate-500">/mo</span></div>
                        </div>
                        <p className="text-xs text-slate-600 mt-1">
                          Includes <strong>2 users</strong> (1 Dispatcher + 1 Driver). Extra drivers or dispatchers only <strong>$25/user/mo</strong>.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => selectTab('delivery')}
                        className="w-full py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold transition"
                      >
                        {deliveryActive ? 'Manage Starter Plan' : 'Start with Starter ($49/mo)'}
                      </button>
                    </div>
                    <div className="rounded-2xl border-2 border-sky-500 bg-sky-50/40 p-4 flex flex-col justify-between gap-3">
                      <div>
                        <div className="flex items-baseline justify-between">
                          <div className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                            Fleet Pro Bundle
                            <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-sky-600 text-white">Best Value</span>
                          </div>
                          <div className="text-xl font-black font-mono text-sky-700">$149<span className="text-xs font-semibold text-slate-500">/mo</span></div>
                        </div>
                        <p className="text-xs text-slate-600 mt-1">
                          Includes <strong>6 users</strong> (Dispatchers, Drivers &amp; Hotshot). Extra seats only <strong>$20/user/mo</strong>. Unlimited jobs, POD photos &amp; client portal.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => selectTab('delivery')}
                        className="w-full py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-extrabold shadow-xs transition"
                      >
                        {deliveryActive ? 'Open Fleet Pro Dashboard' : 'Get Fleet Pro ($149/mo)'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
            <>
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
                    See Live GPS Tracking, Photo Pins, Snow Depth &amp; Weather in Action
                  </h2>
                  <p className="text-xs text-slate-300 mt-0.5 max-w-2xl">
                    Record lease roads &amp; right-of-ways online or offline with auto-LSD, drop field photo pins, edit trails online, and check live snow coverage (cm/in on hover), wind flow, storm radar &amp; 511 highway cams right on the map.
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

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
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

                {/* Screenshot 3: Live Snow Coverage, Hover Depth & Weather/Wind HUD */}
                <div className="group rounded-xl overflow-hidden border border-white/15 bg-slate-950/60 flex flex-col">
                  <button
                    type="button"
                    onClick={() =>
                      setTrackingLightbox({
                        src: '/tracking-preview-weather-snow.jpg',
                        title: 'Live Snow Coverage, Hover Depth & Weather HUD',
                        subtitle: 'Custom-colored Canada/US snowpack overlay • Hover snow depth (cm & in) • Live wind speed, gusts, temperature & storm radar',
                      })
                    }
                    className="relative aspect-[16/10] w-full overflow-hidden bg-slate-900 text-left"
                    title="Click to enlarge"
                  >
                    <img
                      src="/tracking-preview-weather-snow.jpg"
                      alt="My GeoCenter Live Snow Coverage overlay with hover cm/in depth tooltip and live wind & temperature HUD"
                      className="w-full h-full object-cover object-center group-hover:scale-[1.02] transition duration-300"
                      loading="lazy"
                    />
                    <span className="absolute top-2.5 left-2.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-950/80 backdrop-blur text-[11px] font-bold text-cyan-300 border border-cyan-400/30">
                      <Palette className="w-3 h-3" />
                      Live Snow Depth &amp; Weather
                    </span>
                    <span className="absolute bottom-2.5 right-2.5 px-2 py-0.5 rounded-md bg-slate-950/75 text-[10px] font-semibold text-white/90">
                      Click to zoom
                    </span>
                  </button>
                  <div className="p-3.5 flex-1 flex flex-col justify-between gap-2">
                    <div>
                      <div className="text-sm font-bold text-white">
                        Live Snow Coverage, Hover Depths &amp; Wind HUD
                      </div>
                      <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                        Overlay live 2.5 km Canada &amp; NOAA snowpack in your chosen custom color, hover or tap anywhere for instant snow depth (cm &amp; in), and monitor live wind speed, gusts, temperature, radar, wildfires &amp; highway cams.
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white/10 text-cyan-200">Hover cm / in Depth</span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white/10 text-amber-200">Custom Overlay Color</span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white/10 text-sky-200">Wind, Radar &amp; 511 Cams</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            </>
            )}
          </div>
        </section>
      )}

      {/* Main Content */}
      <main
        className={
          activeTab === 'map' || activeTab === 'delivery_map'
            ? 'flex-1 w-full flex flex-col'
            : 'flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-7'
        }
      >
        {activeTab === 'converter' && heroPromoMode === 'gis' && (
          <ConverterWorkspace
            datasets={datasets}
            setDatasets={setDatasets}
            onOpenInMap={handleOpenInMap}
            osmAuthenticated={Boolean(osmStatus?.authenticated)}
          />
        )}
        {activeTab === 'converter' && heroPromoMode === 'delivery' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <button
                type="button"
                onClick={() => selectTab(deliveryActive ? 'delivery_map' : 'delivery')}
                className="group text-left rounded-2xl border border-sky-200 bg-white p-5 hover:border-sky-400 hover:shadow-md transition"
              >
                <div className="w-10 h-10 rounded-xl bg-sky-600 text-white flex items-center justify-center mb-3">
                  <MapIcon className="w-5 h-5" />
                </div>
                <div className="font-extrabold text-sm text-slate-900 flex items-center justify-between">
                  Delivery Dispatch Map
                  <ArrowRight className="w-4 h-4 text-sky-600 group-hover:translate-x-0.5 transition" />
                </div>
                <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                  Enter any street address, GPS coordinate, or Canadian LSD — or click the map — and assign it live to an online driver.
                </p>
              </button>

              <button
                type="button"
                onClick={() => selectTab('delivery')}
                className="group text-left rounded-2xl border border-indigo-200 bg-white p-5 hover:border-indigo-400 hover:shadow-md transition"
              >
                <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center mb-3">
                  <Truck className="w-5 h-5" />
                </div>
                <div className="font-extrabold text-sm text-slate-900 flex items-center justify-between">
                  Dispatch Board &amp; Crew
                  <ArrowRight className="w-4 h-4 text-indigo-600 group-hover:translate-x-0.5 transition" />
                </div>
                <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                  Add Delivery Drivers, Hotshot Personnel &amp; Dispatchers, track live KM &amp; billable hours, and print instant PDF invoices.
                </p>
              </button>

              <button
                type="button"
                onClick={() => selectTab(deliveryActive ? 'delivery_form' : 'delivery')}
                className="group text-left rounded-2xl border border-teal-200 bg-white p-5 hover:border-teal-400 hover:shadow-md transition"
              >
                <div className="w-10 h-10 rounded-xl bg-teal-600 text-white flex items-center justify-center mb-3">
                  <ClipboardPlus className="w-5 h-5" />
                </div>
                <div className="font-extrabold text-sm text-slate-900 flex items-center justify-between">
                  Create Delivery Form
                  <ArrowRight className="w-4 h-4 text-teal-600 group-hover:translate-x-0.5 transition" />
                </div>
                <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                  Dedicated delivery request form with PO/AFE #, Rush Hotshot priority, live LSD distance &amp; instant cost estimate.
                </p>
              </button>

              <button
                type="button"
                onClick={() => selectTab(deliveryActive ? 'company_portal' : 'delivery')}
                className="group text-left rounded-2xl border border-slate-200 bg-white p-5 hover:border-sky-400 hover:shadow-md transition"
              >
                <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center mb-3">
                  <Building2 className="w-5 h-5" />
                </div>
                <div className="font-extrabold text-sm text-slate-900 flex items-center justify-between">
                  Company Client Portal
                  <ArrowRight className="w-4 h-4 text-slate-700 group-hover:translate-x-0.5 transition" />
                </div>
                <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                  Client companies can log in to request deliveries, review old saved delivery records &amp; costs, and 1-click re-order routes.
                </p>
              </button>
            </div>
          </div>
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
        {activeTab === 'delivery_map' && (
          <DeliveryMap
            user={authUser}
            onOpenAuth={() => setAuthModalOpen(true)}
            focusPoint={deliveryMapFocus}
          />
        )}
        {activeTab === 'delivery_schedule' && (
          <DeliverySchedulePage
            user={authUser}
            onOpenAuth={() => setAuthModalOpen(true)}
            onLocatePointOnMap={(lat, lng, label, lsd) => {
              setDeliveryMapFocus({ lat, lng, label, lsd, ts: Date.now() });
              setActiveTab('delivery_map');
            }}
          />
        )}
        {activeTab === 'delivery' && (
          <DeliveryModule
            user={authUser}
            onOpenAuth={() => setAuthModalOpen(true)}
            onSubscriptionChange={(active) => setDeliveryActive(active)}
            onRoleChange={(isDisp) => setIsDeliveryDispatcher(isDisp)}
            externalAction={deliveryAction}
            onLocatePointOnMap={(lat, lng, label, lsd) => {
              setDeliveryMapFocus({ lat, lng, label, lsd, ts: Date.now() });
              setActiveTab('delivery_map');
            }}
          />
        )}
        {(activeTab === 'delivery_form' || activeTab === 'company_portal') && (
          <CompanyDeliveryPortal
            user={authUser}
            initialSubView={activeTab === 'delivery_form' ? 'form' : 'history'}
            onOpenAuth={() => setAuthModalOpen(true)}
            onLocatePointOnMap={(lat, lng, label, lsd) => {
              setDeliveryMapFocus({ lat, lng, label, lsd, ts: Date.now() });
              setActiveTab('delivery_map');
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
        {activeTab === 'faq' && (
          <HelpFaqPage
            onNavigateTab={(t) => selectTab(t as TabId)}
            onOpenGeoDude={() => setGeoDudeOpen(true)}
            deliveryActive={deliveryActive}
          />
        )}
        {activeTab === 'admin' && authUser?.isAdmin && (
          <AdminDashboard
            onDeliveryStatusChanged={() => {
              fetch('/api/v1/modules/delivery/overview')
                .then((r) => (r.ok ? r.json() : null))
                .then((data) => setDeliveryActive(Boolean(data?.subscription)))
                .catch(() => {});
            }}
          />
        )}
      </main>

      {/* Footer (hidden on full-page Map Viewer) */}
      {activeTab !== 'map' && activeTab !== 'delivery_map' && (
        <footer className="border-t border-slate-200 bg-white mt-12 pb-20 md:pb-0">
          {/* High-Intent Internal Linking SEO Directory Strip */}
          <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-6 pb-4 border-b border-slate-100">
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 mb-2.5">
              Popular GIS Conversions, Canadian LSD Tools &amp; Oilfield Hotshot Dispatch Solutions
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[11px] text-slate-600">
              {(
                [
                  { href: '/', label: 'ESRI Shapefile to KMZ Converter', tab: 'converter' },
                  { href: '/formats', label: 'KML / GPX / DXF / GeoTIFF Formats', tab: 'formats' },
                  { href: '/lsd-converter', label: 'Alberta ATS v4.1 LSD to GPS Converter', tab: 'lsd' },
                  { href: '/map', label: 'Live Snow Depth, Wind & Alberta 511 Cams Map', tab: 'map' },
                  { href: '/delivery-dispatch', label: 'Oilfield & Hotshot Delivery Dispatch ($49/mo)', tab: 'delivery' },
                  { href: '/delivery-map', label: 'Live GPS Road-Routed Dispatch Map', tab: 'delivery_map' },
                  { href: '/company-portal', label: 'Company Delivery Client Portal & Quotes', tab: 'company_portal' },
                  { href: '/survey-tools', label: 'WGS-84 UTM & Pipeline Chainage Calculators', tab: 'survey' },
                  { href: '/photos-to-map', label: 'EXIF GPS Field Photos to Map', tab: 'photos' },
                  { href: '/crs', label: '7,000+ EPSG Coordinate Systems', tab: 'crs' },
                  { href: '/help-faq', label: 'Instructions & FAQ', tab: 'faq' },
                ] as const
              ).map((item) => (
                <a
                  key={item.href + item.label}
                  href={item.href}
                  onClick={(e) => {
                    e.preventDefault();
                    selectTab(item.tab);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="hover:text-sky-600 hover:underline transition"
                >
                  {item.label}
                </a>
              ))}
            </div>
          </div>

          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 flex flex-col gap-3 text-xs text-slate-500">
            <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="flex items-center gap-2">
                <img src="/logo.jpg" alt="My GeoCenter" className="w-5 h-5 rounded-md object-cover" />
                <span className="font-semibold text-slate-800">My GeoCenter</span>
                <span>— Geospatial Data Converter, Map Viewer, Photos to Map &amp; Delivery Dispatch</span>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-4">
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
                <button type="button" onClick={() => setActiveTab('faq')} className="hover:text-sky-600 font-semibold text-sky-700">
                  Help &amp; FAQ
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
            <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-slate-400">
              <span>© {new Date().getFullYear()} <strong className="text-slate-600">SargTechGroup</strong>. All rights reserved.</span>
              <span>My GeoCenter is a product of SargTechGroup.</span>
            </div>
          </div>
        </footer>
      )}
      </div>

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
        externalOpen={geoDudeOpen}
        onExternalOpenChange={setGeoDudeOpen}
        sidebarCollapsed={sidebarCollapsed}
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
            } else {
              fetch('/api/v1/modules/delivery/overview')
                .then((r) => (r.ok ? r.json() : null))
                .then((data) => {
                  const hasDelivery = Boolean(data?.subscription || data?.hasAccess || isDesktopDeliveryApp);
                  setDeliveryActive(hasDelivery);
                  setIsDeliveryDispatcher(Boolean(data?.isDispatcher));
                  if (isDesktopDeliveryApp) {
                    selectTab('delivery_map');
                  } else if (hasDelivery) {
                    setConsoleChooserOpen(true);
                  }
                })
                .catch(() => {});
            }
          }}
        />
      )}

      {/* Post-Login Console Chooser Modal (shown when Delivery Mode is active on the account) */}
      {consoleChooserOpen && authUser && (
        <div className="fixed inset-0 z-[1550] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-lg w-full overflow-hidden">
            <div className="px-6 py-5 bg-gradient-to-r from-slate-900 to-[#0a2f4d] text-white flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <img
                  src="/logo.jpg"
                  alt="My GeoCenter"
                  className="w-10 h-10 rounded-xl object-cover ring-1 ring-sky-400/60"
                />
                <div>
                  <div className="text-base font-extrabold leading-tight">
                    Welcome back, {authUser.displayName}
                  </div>
                  <div className="text-xs text-sky-300 mt-0.5">
                    Choose which console you want to open
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setConsoleChooserOpen(false)}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <button
                type="button"
                onClick={() => {
                  setConsoleChooserOpen(false);
                  setHeroPromoMode('gis');
                  selectTab('map');
                }}
                className="group text-left rounded-2xl border-2 border-slate-200 hover:border-slate-900 bg-slate-50/70 hover:bg-white p-4 transition space-y-2.5"
              >
                <div className="w-11 h-11 rounded-xl bg-slate-900 text-white flex items-center justify-center shadow-xs">
                  <Globe2 className="w-5 h-5 text-sky-400" />
                </div>
                <div>
                  <div className="text-sm font-extrabold text-slate-900 flex items-center justify-between">
                    GeoCenter Console
                    <ArrowRight className="w-4 h-4 text-slate-500 group-hover:translate-x-0.5 transition" />
                  </div>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    Full GIS Map, 66+ Format Converter, Canadian LSD, Wells, Pipelines, Weather &amp; Survey Suite.
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setConsoleChooserOpen(false);
                  selectTab(isDeliveryDispatcher ? 'delivery_map' : 'delivery');
                }}
                className="group text-left rounded-2xl border-2 border-sky-200 hover:border-sky-600 bg-sky-50/60 hover:bg-white p-4 transition space-y-2.5"
              >
                <div className="w-11 h-11 rounded-xl bg-sky-600 text-white flex items-center justify-center shadow-xs">
                  <Truck className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-extrabold text-slate-900 flex items-center justify-between">
                    {isDeliveryDispatcher ? 'Delivery Console' : 'Driver Delivery App'}
                    <ArrowRight className="w-4 h-4 text-sky-600 group-hover:translate-x-0.5 transition" />
                  </div>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    {isDeliveryDispatcher
                      ? 'Live Dispatch Map, Hotshot & Driver Crew, KM/Hours Tracking, Company Portal & Invoicing.'
                      : 'View Assigned Deliveries, Daily Commission Earnings, Mark Picked Up & Delivered.'}
                  </p>
                </div>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Complete Profile & Security Modal */}
      {profileModal.open && authUser && (
        <ProfileModal
          user={authUser}
          isOnboarding={profileModal.onboarding}
          onClose={() => setProfileModal({ open: false, onboarding: false })}
          onUpdated={(updated) => {
            setAuthUser(updated);
            fetch('/api/v1/modules/delivery/overview')
              .then((r) => (r.ok ? r.json() : null))
              .then((data) => {
                setDeliveryActive(Boolean(data?.subscription || data?.hasAccess));
                setIsDeliveryDispatcher(Boolean(data?.isDispatcher));
              })
              .catch(() => {});
          }}
          onOpenDelivery={() => selectTab(deliveryActive ? 'delivery_map' : 'delivery')}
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

              {/* Quick Delivery App Switcher inside Mobile Sheet (when company/account has Delivery active) */}
              {deliveryActive && (
                <button
                  type="button"
                  onClick={() => selectTab(isDeliveryMode ? 'map' : 'delivery_map')}
                  className="w-full p-3.5 rounded-2xl bg-sky-600 hover:bg-sky-700 text-white font-extrabold text-sm flex items-center justify-between shadow-sm active:scale-[0.98] transition"
                >
                  <span className="flex items-center gap-2.5">
                    <Truck className="w-5 h-5" />
                    <span>{isDeliveryMode ? 'Switch Back to GIS App' : 'Open Delivery & Hotshot App'}</span>
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              )}

              {/* All Navigation Tools as Large 2-Column Touch Cards */}
              <div className="grid grid-cols-2 gap-2.5">
                {allNavTabs
                  .filter((tab) => deliveryActive || !DELIVERY_TABS.includes(tab.id))
                  .map((tab) => {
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

      {/* Native-Style Mobile PWA Bottom Tab Bar (Switches to Delivery App Dock in Delivery Mode!) */}
      <nav
        aria-label="Mobile Navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-50 bg-white/95 backdrop-blur-md border-t border-slate-200 shadow-[0_-4px_20px_rgba(15,23,42,0.10)] pb-[env(safe-area-inset-bottom)]"
      >
        {isDeliveryMode ? (
          isDeliveryDispatcher ? (
          <div className="grid grid-cols-5 h-16 items-center">
            <button
              type="button"
              onClick={() => selectTab('delivery_map')}
              className={`relative h-full flex flex-col items-center justify-center gap-1 transition ${
                activeTab === 'delivery_map' ? 'text-sky-600' : 'text-slate-500'
              }`}
            >
              <MapIcon className="w-5 h-5" />
              <span className="text-[11px] font-semibold leading-none">Map</span>
            </button>

            <button
              type="button"
              onClick={() => selectTab('delivery')}
              className={`relative h-full flex flex-col items-center justify-center gap-1 transition ${
                activeTab === 'delivery' ? 'text-sky-600' : 'text-slate-500'
              }`}
            >
              <Truck className="w-5 h-5" />
              <span className="text-[11px] font-semibold leading-none">Board</span>
            </button>

            <div className="flex flex-col items-center justify-center -mt-6">
              <button
                type="button"
                onClick={() => selectTab('delivery_form')}
                aria-label="Create New Delivery"
                className={`w-14 h-14 rounded-full shadow-xl ring-4 ring-white flex items-center justify-center transition active:scale-95 ${
                  activeTab === 'delivery_form' ? 'bg-slate-900 text-white' : 'bg-sky-600 text-white'
                }`}
              >
                <ClipboardPlus className="w-6 h-6" />
              </button>
              <span className="text-[10px] font-bold text-slate-700 mt-1 leading-none">New Job</span>
            </div>

            <button
              type="button"
              onClick={() => selectTab('company_portal')}
              className={`relative h-full flex flex-col items-center justify-center gap-1 transition ${
                activeTab === 'company_portal' ? 'text-sky-600' : 'text-slate-500'
              }`}
            >
              <Building2 className="w-5 h-5" />
              <span className="text-[11px] font-semibold leading-none">Portal</span>
            </button>

            <button
              type="button"
              onClick={() => selectTab('map')}
              className="relative h-full flex flex-col items-center justify-center gap-1 text-slate-600 active:text-slate-900 transition"
            >
              <Globe2 className="w-5 h-5" />
              <span className="text-[11px] font-semibold leading-none">GIS</span>
            </button>
          </div>
          ) : (
          /* Clean Driver / Team Member PWA Bottom Dock — NO Add Delivery, NO Dispatch extras! */
          <div className="grid grid-cols-4 h-16 items-center">
            <button
              type="button"
              onClick={() => {
                selectTab('delivery');
                setDeliveryAction({ kind: 'board', ts: Date.now() });
              }}
              className={`relative h-full flex flex-col items-center justify-center gap-1 transition ${
                activeTab === 'delivery' && (!deliveryAction || deliveryAction.kind === 'board')
                  ? 'text-emerald-600'
                  : 'text-slate-500'
              }`}
            >
              <Truck className="w-5 h-5" />
              <span className="text-[11px] font-bold leading-none">My Jobs</span>
            </button>

            <button
              type="button"
              onClick={() => selectTab('delivery_map')}
              className={`relative h-full flex flex-col items-center justify-center gap-1 transition ${
                activeTab === 'delivery_map' ? 'text-sky-600' : 'text-slate-500'
              }`}
            >
              <MapIcon className="w-5 h-5" />
              <span className="text-[11px] font-semibold leading-none">Map</span>
            </button>

            <button
              type="button"
              onClick={() => {
                selectTab('delivery');
                setDeliveryAction({ kind: 'archive', ts: Date.now() });
              }}
              className={`relative h-full flex flex-col items-center justify-center gap-1 transition ${
                activeTab === 'delivery' && deliveryAction?.kind === 'archive'
                  ? 'text-slate-900'
                  : 'text-slate-500'
              }`}
            >
              <FolderKanban className="w-5 h-5" />
              <span className="text-[11px] font-semibold leading-none">Archive</span>
            </button>

            <button
              type="button"
              onClick={() => selectTab('map')}
              className="relative h-full flex flex-col items-center justify-center gap-1 text-slate-600 active:text-slate-900 transition"
            >
              <Globe2 className="w-5 h-5" />
              <span className="text-[11px] font-semibold leading-none">GIS</span>
            </button>
          </div>
          )
        ) : (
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

          {/* Slot 5: Delivery App (if company/account has Delivery active) OR Connect */}
          {deliveryActive ? (
            <button
              type="button"
              onClick={() => selectTab('delivery_map')}
              className="relative h-full flex flex-col items-center justify-center gap-1 text-sky-600 active:text-sky-800 transition"
            >
              <Truck className="w-5 h-5" />
              <span className="text-[11px] font-bold leading-none">Delivery</span>
            </button>
          ) : (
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
          )}
        </div>
        )}
      </nav>

      {/* Global Phone / PWA Incoming Pickup Assignment Alert Popup */}
      <PickupAssignmentPopup
        user={authUser}
        onAcceptPickup={(job) => {
          setDeliveryActive(true);
          if (job.pickupLat !== null && job.pickupLng !== null) {
            setDeliveryMapFocus({
              lat: job.pickupLat,
              lng: job.pickupLng,
              label: `Pickup (${job.invoiceNumber}): ${job.customerName}`,
              lsd: job.pickupLsd,
              ts: Date.now(),
            });
          }
          selectTab('delivery_map');
        }}
      />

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
