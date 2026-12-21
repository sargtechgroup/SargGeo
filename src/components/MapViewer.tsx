import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Layers,
  Table as TableIcon,
  Sparkles,
  FilePlus,
  FolderOpen,
  Plus,
  Wrench,
  Download,
  Maximize2,
  Minimize2,
  Share2,
  Save,
  ChevronDown,
  Eye,
  MapPin,
  Ruler,
  Pentagon,
  Trash2,
  Check,
  Crosshair,
  Search,
  X,
  Palette,
  GitMerge,
  Folder,
  ChevronRight,
  Flame,
  Mountain,
  Radio,
  Ship,
  RefreshCw,
  Waves,
  SlidersHorizontal,
  LayoutGrid,
  Wind,
  CloudRain,
  CloudLightning,
  Navigation,
  Camera,
  ImagePlus,
  WifiOff,
  CircleDot,
  Square,
  FolderPlus,
  Pencil,
  Users,
} from 'lucide-react';
import {
  parseUploadedFiles,
  convertDataset,
  computeBbox,
  combineVectorDatasets,
  type ParsedDataset,
  type GeoFeature,
} from '../engine/geoConverter.ts';
import { reprojectGeoJSON } from '../engine/crsTransform.ts';
import { useCredits } from '../context/CreditsContext.tsx';
import {
  MAP_EXPORT_COST,
  CLOUD_SAVE_COST,
  ENERGY_SEARCH_COST,
  FEATURE_WORKSPACE_COST,
  FEATURE_EXPORT_COST,
  LSD_MAP_LOOKUP_COST,
  estimateCombineCost,
} from '../engine/credits.ts';
import { AddDataModal, type MapOverlayLayer } from './AddDataModal.tsx';
import { SaveProjectModal, type SavedMapProject } from './SaveProjectModal.tsx';
import {
  COLOR_SWATCHES,
  GOOGLE_POINT_ICONS,
  createLeafletPointIcon,
  renderMarkerSvg,
  type LayerStyle,
} from '../engine/mapIcons.ts';
import {
  lookupLsdExact,
  reverseLsdExact,
  gpsToLsd,
  boxToPolygonCoords,
  type LsdResult,
} from '../engine/lsdConverter.ts';
import {
  computeFeatureCollectionLengthMeters,
  formatPipelineDistance,
} from '../engine/elevation.ts';
import { ElevationProfileModal } from './ElevationProfileModal.tsx';
import { WindFlowCanvas } from './WindFlowCanvas.tsx';
import {
  buildNavLinks,
  compressImageToDataUrl,
  cacheViewportTiles,
  saveOfflineFieldPack,
  loadOfflineFieldPack,
  clearOfflineFieldCache,
  type OfflineFieldPack,
} from '../engine/fieldTools.ts';

export interface ElevationFocusPoint {
  lat: number;
  lng: number;
  elevationM: number;
  distanceKm: number;
  label: string;
  lsd?: string;
}

interface MapViewerProps {
  datasets: ParsedDataset[];
  setDatasets: React.Dispatch<React.SetStateAction<ParsedDataset[]>>;
  focusDatasetId: string | null;
  onLoadSample: () => void;
  isAuthenticated?: boolean;
  externalProjectToOpen?: SavedMapProject | null;
  onExternalProjectOpened?: () => void;
  externalElevationFocus?: ElevationFocusPoint | null;
  onExternalElevationFocused?: () => void;
  externalMenuOpen?: boolean;
  onExternalMenuOpenChange?: (open: boolean) => void;
  onOpenAppMenu?: () => void;
  defaultMapCenter?: { lat: number; lng: number; zoom: number } | null;
}

const BASEMAPS = {
  osm: {
    label: 'OpenStreetMap',
    desc: 'Standard street & road map',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attr: '&copy; OpenStreetMap contributors',
  },
  topo: {
    label: 'OpenTopoMap',
    desc: 'Topographic contours & elevation',
    url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    attr: 'Map data: &copy; OpenStreetMap contributors, SRTM | Map style: &copy; OpenTopoMap',
  },
  satellite: {
    label: 'Satellite',
    desc: 'Esri World Imagery',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attr: 'Tiles &copy; Esri',
  },
  elevation: {
    label: 'Elevation / 3D Terrain',
    desc: 'Esri World Hillshade relief map',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Elevation/World_Hillshade/MapServer/tile/{z}/{y}/{x}',
    attr: 'Tiles &copy; Esri World Hillshade',
  },
  hot: {
    label: 'OSM Humanitarian',
    desc: 'High-contrast humanitarian style',
    url: 'https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png',
    attr: '&copy; OpenStreetMap contributors, Humanitarian OSM Team',
  },
} as const;

type BasemapKey = keyof typeof BASEMAPS;
type DrawTool = 'none' | 'point' | 'line' | 'polygon';

const LAYER_COLORS = ['#0284c7', '#0d9488', '#7c3aed', '#ea580c', '#db2777'];
const OVERLAY_COLOR_SWATCHES = [
  '#ef4444',
  '#f97316',
  '#eab308',
  '#22c55e',
  '#06b6d4',
  '#3b82f6',
  '#8b5cf6',
  '#ec4899',
];
const PROJECT_LIBRARY_KEY = 'my_geocenter_saved_projects_v2';
const SAVED_LOCATIONS_KEY = 'my_geocenter_saved_locations_v1';
const OVERLAY_COLORS_KEY = 'my_geocenter_overlay_colors_v1';
const LAYER_FOLDERS_KEY = 'my_geocenter_layer_folders_v1';
const LAYER_FOLDER_MAP_KEY = 'my_geocenter_layer_folder_map_v1';
const LAYER_STYLES_KEY = 'my_geocenter_layer_styles_v1';
const DRAWN_FEATURES_KEY = 'my_geocenter_drawn_features_v1';

interface LayerFolderNode {
  id: string;
  name: string;
  parentId: string | null;
}

function buildOverlayTintMatrix(hex: string, isHillshade = false): string {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
        .split('')
        .map((c) => c + c)
        .join('')
      : clean;
  const num = parseInt(full, 16);
  const r = Number.isFinite(num) ? ((num >> 16) & 255) / 255 : 0;
  const g = Number.isFinite(num) ? ((num >> 8) & 255) / 255 : 0.6;
  const b = Number.isFinite(num) ? (num & 255) / 255 : 0.9;
  const lumWeight = isHillshade ? 0.88 : 0.35;
  const baseWeight = isHillshade ? 0.12 : 0.65;
  const row = (c: number) =>
    `${(c * lumWeight * 0.299).toFixed(4)} ${(c * lumWeight * 0.587).toFixed(4)} ${(c * lumWeight * 0.114).toFixed(4)} 0 ${(c * baseWeight).toFixed(4)}`;
  return `${row(r)} ${row(g)} ${row(b)} 0 0 0 1 0`;
}

const OVERLAY_DESCRIPTIONS: Record<string, string> = {
  'preset-elevation-relief': '3D terrain shading showing valleys, ridges & mountain slopes.',
  'preset-eccc-snow': 'Cloud-free 2.5 km snow depth updated every 6 hrs — hover or tap for cm & in.',
  'preset-noaa-snow': '1 km cloud-free snowpack analysis for US & southern Canada, updated 4× daily.',
  'preset-nasa-snow': 'Daily global satellite snow & ice cover (clear-sky satellite passes).',
  'preset-native-reserves': 'Official First Nations reserves, national parks & federal lands across Canada.',
  'preset-ab-crown': 'Active Alberta Crown land reservations, leases & surface dispositions.',
  'preset-ab-public-land': 'Public Land Use Zones (PLUZ), trails & provincial recreation areas.',
  'preset-ab-freehold': 'Private / non-Crown mineral & freehold land parcels across Alberta.',
  'preset-us-blm': 'US federal BLM, Forest Service, National Parks & Tribal land boundaries.',
};

function getQuickMapOverlays(): MapOverlayLayer[] {
  return [
    {
      id: 'preset-elevation-relief',
      name: 'Elevation Relief (3D Hillshade)',
      kind: 'xyz',
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Elevation/World_Hillshade/MapServer/tile/{z}/{y}/{x}',
      opacity: 0.45,
      visible: true,
    },
    {
      id: 'preset-eccc-snow',
      name: 'Live Snow Depth (All Canada & N. America · ECCC 2.5 km)',
      kind: 'wms',
      url: 'https://geo.weather.gc.ca/geomet',
      wmsLayers: 'HRDPS.CONTINENTAL_SD',
      opacity: 0.72,
      visible: true,
    },
    {
      id: 'preset-noaa-snow',
      name: 'Live Snow Depth (US & S. Canada · NOAA 1 km)',
      kind: 'xyz',
      url: '/api/v1/tiles/noaa-snow/{z}/{x}/{y}.png',
      opacity: 0.72,
      visible: true,
    },
    {
      id: 'preset-nasa-snow',
      name: 'Live Snow Cover (NASA Satellite · Global)',
      kind: 'xyz',
      url: 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MODIS_Terra_NDSI_Snow_Cover/default/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png',
      opacity: 0.65,
      visible: true,
    },
    {
      id: 'preset-native-reserves',
      name: 'Native Reserves & Parks (Canada NRCan)',
      kind: 'wms',
      url: 'https://proxyinternet.nrcan-rncan.gc.ca/arcgis/services/CLSS-SATC/CLSS_Administrative_Boundaries/MapServer/WMSServer',
      wmsLayers: '0,1',
      opacity: 0.6,
      visible: true,
    },
    {
      id: 'preset-ab-crown',
      name: 'Alberta Crown Land (Active)',
      kind: 'xyz',
      url: '/api/v1/tiles/ab-crown/{z}/{x}/{y}.png',
      opacity: 0.65,
      visible: true,
    },
    {
      id: 'preset-ab-public-land',
      name: 'Alberta Public Land (PLUZ & Rec)',
      kind: 'xyz',
      url: '/api/v1/tiles/ab-public-land/{z}/{x}/{y}.png',
      opacity: 0.55,
      visible: true,
    },
    {
      id: 'preset-ab-freehold',
      name: 'Alberta Freehold / Non-Crown Land',
      kind: 'xyz',
      url: '/api/v1/tiles/ab-freehold/{z}/{x}/{y}.png',
      opacity: 0.55,
      visible: true,
    },
    {
      id: 'preset-us-blm',
      name: 'US Public & Tribal Land (BLM SMA)',
      kind: 'xyz',
      url: 'https://gis.blm.gov/arcgis/rest/services/lands/BLM_Natl_SMA_Cached_with_PriUnk/MapServer/tile/{z}/{y}/{x}',
      opacity: 0.5,
      visible: true,
    },
  ];
}

interface SavedLsdLocation {
  id: string;
  normalized: string;
  lsd?: number;
  quarter: string;
  section: number;
  township: number;
  range: number;
  meridian: string;
  lat: number;
  lng: number;
  source: string;
  lsdResult: LsdResult;
  savedAt: string;
  photoData?: string;
}

// Geodesic Haversine distance in meters
function haversineMeters(a: L.LatLng, b: L.LatLng): number {
  const R = 6371008.8;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

function polylineLengthMeters(pts: L.LatLng[]): number {
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += haversineMeters(pts[i - 1], pts[i]);
  return total;
}

// Spherical excess polygon area in m^2
function polygonAreaSqMeters(pts: L.LatLng[]): number {
  if (pts.length < 3) return 0;
  const R = 6371008.8;
  const toRad = (d: number) => (d * Math.PI) / 180;
  let total = 0;
  for (let i = 0; i < pts.length; i++) {
    const p1 = pts[i];
    const p2 = pts[(i + 1) % pts.length];
    total += (toRad(p2.lng) - toRad(p1.lng)) * (2 + Math.sin(toRad(p1.lat)) + Math.sin(toRad(p2.lat)));
  }
  return Math.abs((total * R * R) / 2);
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  let t = 0;
  if (lenSq > 0) {
    t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  }
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return (px - cx) ** 2 + (py - cy) ** 2;
}

/**
 * Provincial pipeline licences are often returned as MultiLineStrings containing
 * several disconnected line segments miles apart. When a user clicks one line on
 * the map, isolate ONLY the exact single segment they clicked.
 */
function extractClickedLineSegment(
  feature: GeoFeature,
  clickLatLng?: L.LatLng
): GeoFeature {
  if (feature.geometry?.type !== 'MultiLineString') return feature;
  const segments = feature.geometry.coordinates as number[][][];
  if (!Array.isArray(segments) || segments.length <= 1) {
    if (segments?.length === 1) {
      return {
        ...feature,
        geometry: { type: 'LineString', coordinates: segments[0] },
      };
    }
    return feature;
  }
  if (!clickLatLng) return feature;

  const px = clickLatLng.lng;
  const py = clickLatLng.lat;
  let bestIdx = 0;
  let bestDist = Infinity;

  segments.forEach((seg, idx) => {
    for (let i = 1; i < seg.length; i++) {
      const d = pointToSegmentDistSq(
        px,
        py,
        seg[i - 1][0],
        seg[i - 1][1],
        seg[i][0],
        seg[i][1]
      );
      if (d < bestDist) {
        bestDist = d;
        bestIdx = idx;
      }
    }
  });

  return {
    ...feature,
    geometry: {
      type: 'LineString',
      coordinates: segments[bestIdx],
    },
    properties: {
      ...(feature.properties || {}),
      segment: `${bestIdx + 1} of ${segments.length}`,
    },
  };
}

function shipTypeColor(shipType?: string): string {
  const s = String(shipType || '').toLowerCase();
  if (s.includes('tanker')) return '#dc2626';
  if (s.includes('cargo')) return '#0284c7';
  if (s.includes('passenger') || s.includes('ferry')) return '#059669';
  if (s.includes('fishing')) return '#d97706';
  if (s.includes('tug')) return '#7c3aed';
  if (s.includes('high speed')) return '#db2777';
  return '#0f766e';
}

function createShipHeadingIcon(headingDeg: number, color: string, isMoving: boolean): L.DivIcon {
  const deg = Number.isFinite(headingDeg) ? headingDeg : 0;
  const svg = isMoving
    ? `<svg width="24" height="24" viewBox="0 0 24 24" style="transform:rotate(${deg}deg);filter:drop-shadow(0 1px 2px rgba(0,0,0,0.45));">
        <path d="M12 2 L19 20 L12 16 L5 20 Z" fill="${color}" stroke="#ffffff" stroke-width="1.8" stroke-linejoin="round"/>
       </svg>`
    : `<svg width="16" height="16" viewBox="0 0 16 16" style="filter:drop-shadow(0 1px 2px rgba(0,0,0,0.4));">
        <circle cx="8" cy="8" r="5" fill="${color}" stroke="#ffffff" stroke-width="1.8"/>
       </svg>`;
  const size = isMoving ? 24 : 16;
  return L.divIcon({
    html: svg,
    className: 'bg-transparent border-0',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -size / 2],
  });
}

function projectDestination(
  lat: number,
  lng: number,
  bearingDeg: number,
  distanceKm: number
): [number, number] {
  const R = 6371.0088;
  const brng = (bearingDeg * Math.PI) / 180;
  const lat1 = (lat * Math.PI) / 180;
  const lng1 = (lng * Math.PI) / 180;
  const dR = distanceKm / R;
  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(dR) + Math.cos(lat1) * Math.sin(dR) * Math.cos(brng)
  );
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(brng) * Math.sin(dR) * Math.cos(lat1),
      Math.cos(dR) - Math.sin(lat1) * Math.sin(lat2)
    );
  return [(lat2 * 180) / Math.PI, (lng2 * 180) / Math.PI];
}

function formatDistance(m: number): string {
  if (m < 1000) return `${m.toFixed(1)} m`;
  return `${(m / 1000).toFixed(3)} km (${(m / 1609.344).toFixed(2)} mi)`;
}

function formatArea(m2: number): string {
  if (m2 < 10000) return `${m2.toFixed(1)} m²`;
  if (m2 < 1_000_000) return `${(m2 / 10000).toFixed(2)} ha (${(m2 / 4046.856).toFixed(2)} ac)`;
  return `${(m2 / 1_000_000).toFixed(3)} km² (${(m2 / 10000).toFixed(1)} ha)`;
}

function computeBearingDeg(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const p1 = toRad(lat1);
  const p2 = toRad(lat2);
  const dL = toRad(lng2 - lng1);
  const y = Math.sin(dL) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dL);
  return Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360);
}

function bearingToCompass(deg: number): string {
  const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  return dirs[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
}

export function MapViewer({
  datasets,
  setDatasets,
  focusDatasetId,
  onLoadSample,
  isAuthenticated = false,
  externalProjectToOpen = null,
  onExternalProjectOpened,
  externalElevationFocus = null,
  onExternalElevationFocused,
  externalMenuOpen,
  onExternalMenuOpenChange,
  onOpenAppMenu,
  defaultMapCenter = null,
}: MapViewerProps) {
  const { account, spendCredits, openPricing } = useCredits();
  const spendCreditsRef = useRef(spendCredits);
  spendCreditsRef.current = spendCredits;
  const containerRef = useRef<HTMLDivElement>(null);
  const mapElRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const skipNextAutoFitRef = useRef(false);
  const elevHighlightRef = useRef<L.CircleMarker | null>(null);
  const shipTrailsRef = useRef<Map<string, [number, number][]>>(new Map());
  const shipsFetchedAtRef = useRef<number>(Date.now());
  const liveShipsAnimRef = useRef<
    {
      baseLat: number;
      baseLng: number;
      speedKn: number;
      dirDeg: number;
      projKm: number;
      baseTrail: [number, number][];
      marker: L.Marker;
      aheadLine?: L.Polyline;
      trailLine?: L.Polyline;
    }[]
  >([]);
  const tileRef = useRef<L.TileLayer | null>(null);
  const groupRef = useRef<L.FeatureGroup | null>(null);
  const drawGroupRef = useRef<L.FeatureGroup | null>(null);
  const lsdGroupRef = useRef<L.FeatureGroup | null>(null);
  const overlayLayersRef = useRef<Map<string, L.TileLayer>>(new Map());
  const addFileInputRef = useRef<HTMLInputElement>(null);
  const openProjectInputRef = useRef<HTMLInputElement>(null);
  const cameraPhotoInputRef = useRef<HTMLInputElement>(null);
  const uploadPhotoInputRef = useRef<HTMLInputElement>(null);
  const photoTargetRef = useRef<'gps' | 'gps-instant' | 'selected' | { savedLocId: string }>('gps');
  const gpsWatchIdRef = useRef<number | null>(null);
  const gpsHeartbeatRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const gpsWakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const lastGpsFixRef = useRef<{ lat: number; lng: number; ts: number } | null>(null);
  const lastSpeedLimitRef = useRef<{ lat: number; lng: number; ts: number }>({ lat: 0, lng: 0, ts: 0 });
  const gpsTrackCountRef = useRef<number>(1);
  const gpsGroupRef = useRef<L.FeatureGroup | null>(null);
  const liveFeedGroupRef = useRef<L.FeatureGroup | null>(null);
  const editLineGroupRef = useRef<L.FeatureGroup | null>(null);
  const lastFittedKeyRef = useRef<string>('');

  const [basemap, setBasemap] = useState<BasemapKey>('osm');
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set());
  const [hiddenSubLayers, setHiddenSubLayers] = useState<Set<string>>(new Set());
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set());
  const [expandedFeatureLayers, setExpandedFeatureLayers] = useState<Set<string>>(new Set());
  // Unlimited nameable Main Folders & Sub-Folders for Active Layers
  const [layerFolders, setLayerFolders] = useState<LayerFolderNode[]>(() => {
    try {
      const raw = localStorage.getItem(LAYER_FOLDERS_KEY);
      return raw ? (JSON.parse(raw) as LayerFolderNode[]) : [];
    } catch {
      return [];
    }
  });
  const [layerFolderMap, setLayerFolderMap] = useState<Record<string, string>>(() => {
    try {
      const raw = localStorage.getItem(LAYER_FOLDER_MAP_KEY);
      return raw ? (JSON.parse(raw) as Record<string, string>) : {};
    } catch {
      return {};
    }
  });
  const [openTreeFolders, setOpenTreeFolders] = useState<Set<string>>(() => new Set());
  const [creatingFolderParent, setCreatingFolderParent] = useState<string | null | undefined>(undefined);
  const [newFolderName, setNewFolderName] = useState('');
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renamingFolderText, setRenamingFolderText] = useState('');
  const [layerStyles, setLayerStyles] = useState<Record<string, LayerStyle>>(() => {
    try {
      const raw = localStorage.getItem(LAYER_STYLES_KEY);
      return raw ? (JSON.parse(raw) as Record<string, LayerStyle>) : {};
    } catch {
      return {};
    }
  });
  const [editingStyleId, setEditingStyleId] = useState<string | null>(null);
  const [overlays, setOverlays] = useState<MapOverlayLayer[]>([]);
  const [overlayColors, setOverlayColors] = useState<Record<string, string>>(() => {
    try {
      const raw = localStorage.getItem(OVERLAY_COLORS_KEY);
      return raw ? (JSON.parse(raw) as Record<string, string>) : {};
    } catch {
      return {};
    }
  });
  const [editingOverlayColorId, setEditingOverlayColorId] = useState<string | null>(null);
  const [selectedTableId, setSelectedTableId] = useState<string | null>(focusDatasetId);
  const [showAttributes, setShowAttributes] = useState(false);
  const [internalMenuOpen, setInternalMenuOpen] = useState(false);
  const [menuSection, setMenuSection] = useState<'tools' | 'basemap' | 'export' | 'save'>('tools');
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const mapMenuOpen = externalMenuOpen !== undefined ? externalMenuOpen : internalMenuOpen;
  const setMapMenuOpen = (val: boolean | ((v: boolean) => boolean)) => {
    const next = typeof val === 'function' ? val(mapMenuOpen) : val;
    if (onExternalMenuOpenChange) onExternalMenuOpenChange(next);
    else setInternalMenuOpen(next);
  };

  // Modals & saved project metadata
  const [addDataOpen, setAddDataOpen] = useState(false);
  const [combineOpen, setCombineOpen] = useState(false);
  const [combineIds, setCombineIds] = useState<Set<string>>(new Set());
  const [combineName, setCombineName] = useState('Combined Layers');
  const [projectModalMode, setProjectModalMode] = useState<'save' | 'open' | null>(null);
  const [projectTitle, setProjectTitle] = useState('Untitled GeoCenter Map');
  const [projectDescription, setProjectDescription] = useState('');
  const [savedProjects, setSavedProjects] = useState<SavedMapProject[]>(() => {
    try {
      const raw = localStorage.getItem(PROJECT_LIBRARY_KEY);
      return raw ? (JSON.parse(raw) as SavedMapProject[]) : [];
    } catch {
      return [];
    }
  });

  // Toolbar popovers & modes
  const [openMenu, setOpenMenu] = useState<'none' | 'basemap' | 'export' | 'save'>('none');
  const [measureOpen, setMeasureOpen] = useState(false);
  const [drawTool, setDrawTool] = useState<DrawTool>('none');
  const [drawName, setDrawName] = useState('');
  const [draftPts, setDraftPts] = useState<L.LatLng[]>([]);
  const [drawnFeatures, setDrawnFeatures] = useState<GeoFeature[]>(() => {
    try {
      const raw = localStorage.getItem(DRAWN_FEATURES_KEY);
      return raw ? (JSON.parse(raw) as GeoFeature[]) : [];
    } catch {
      return [];
    }
  });
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [cursorCoords, setCursorCoords] = useState<{ lat: number; lng: number; zoom: number }>({
    lat: 49.5,
    lng: 11.5,
    zoom: 5,
  });

  // Location / Coordinate jump search
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);

  // Floating LSD / GPS Quick-Bar & Saved Locations state
  const [lsdInput, setLsdInput] = useState('');
  const [activeLsd, setActiveLsd] = useState<LsdResult | null>(null);
  const [selectedLocationId, setSelectedLocationId] = useState<string | null>(null);
  const [savedLocations, setSavedLocations] = useState<SavedLsdLocation[]>(() => {
    try {
      const raw = localStorage.getItem(SAVED_LOCATIONS_KEY);
      return raw ? (JSON.parse(raw) as SavedLsdLocation[]) : [];
    } catch {
      return [];
    }
  });

  const recordSavedLocation = (res: LsdResult, clickLat?: number, clickLng?: number) => {
    const loc: SavedLsdLocation = {
      id: `loc-${res.parsed.normalized}`,
      normalized: res.parsed.normalized,
      lsd: res.parsed.lsd,
      quarter: res.quarterCode,
      section: res.parsed.section,
      township: res.parsed.township,
      range: res.parsed.range,
      meridian: `${res.parsed.direction}${res.parsed.meridian}`,
      lat: clickLat ?? res.center.lat,
      lng: clickLng ?? res.center.lng,
      source: res.source || 'DLS / ATS',
      lsdResult: res,
      savedAt: new Date().toISOString(),
    };
    setSavedLocations((prev) => {
      const next = [loc, ...prev.filter((x) => x.id !== loc.id)].slice(0, 50);
      try {
        localStorage.setItem(SAVED_LOCATIONS_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota
      }
      return next;
    });
    setSelectedLocationId(loc.id);
  };

  const handleSaveLocationToLayer = (loc: SavedLsdLocation) => {
    const res = loc.lsdResult;
    const box = res.lsdBox ?? res.quarterBox ?? res.sectionBox;
    const exactGeom =
      res.lsdGeometry ??
      (res.parsed.quarter ? res.quarterGeometry : res.sectionGeometry) ??
      { type: 'Polygon', coordinates: boxToPolygonCoords(box) };
    const fc = {
      type: 'FeatureCollection' as const,
      features: [
        {
          type: 'Feature' as const,
          geometry: exactGeom,
          properties: {
            Name: loc.normalized,
            LSD: loc.normalized,
            Quarter: loc.quarter,
            Section: loc.section,
            Township: loc.township,
            Range: loc.range,
            Meridian: loc.meridian,
            Longitude: Number(loc.lng.toFixed(6)),
            Latitude: Number(loc.lat.toFixed(6)),
          },
        },
      ],
    };
    const lsdDataset: ParsedDataset = {
      id: `lsd-layer-${Date.now()}`,
      name: loc.normalized,
      sourceFormat: loc.source || 'DLS / ATS LSD',
      dataType: 'vector',
      detectedCrs: 'EPSG:4326',
      geojson: fc,
      featureCount: 1,
      geometryTypes: ['Polygon'],
      columns: ['Name', 'LSD', 'Quarter', 'Section', 'Township', 'Range', 'Meridian', 'Longitude', 'Latitude'],
      bbox: computeBbox(fc),
      warnings: [],
    };
    skipNextAutoFitRef.current = true;
    setDatasets((prev) => [...prev, lsdDataset]);
    setSelectedTableId(lsdDataset.id);
    notify(`Saved "${loc.normalized}" to Active Layers.`);
  };

  const handleDeleteSavedLocation = (locId: string) => {
    setSavedLocations((prev) => {
      const next = prev.filter((x) => x.id !== locId);
      try {
        localStorage.setItem(SAVED_LOCATIONS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    if (selectedLocationId === locId) {
      setSelectedLocationId(null);
      setActiveLsd(null);
    }
    notify('Deleted saved location.');
  };

  // Filter-only Wells & Pipelines drawer state
  const [energyOpen, setEnergyOpen] = useState(false);
  const [energyProvince, setEnergyProvince] = useState<
    'AUTO' | 'AB' | 'BC' | 'SK' | 'MB' | 'ON' | 'US' | 'UK' | 'NO' | 'AU' | 'OCEAN' | 'GLOBAL'
  >('AUTO');
  const [energyAnchor, setEnergyAnchor] = useState('');
  const [energyRadiusKm, setEnergyRadiusKm] = useState(3);
  const [energyIncludeWells, setEnergyIncludeWells] = useState(true);
  const [energyIncludePipes, setEnergyIncludePipes] = useState(true);
  const [energyCompany, setEnergyCompany] = useState('');
  const [energySubstance, setEnergySubstance] = useState('');
  const [energyStatus, setEnergyStatus] = useState('');
  const [energyBusy, setEnergyBusy] = useState(false);

  // Cell Towers drawer state
  const [cellOpen, setCellOpen] = useState(false);
  const [cellAnchor, setCellAnchor] = useState('');
  const [cellRadiusKm, setCellRadiusKm] = useState(5);
  const [cellOperator, setCellOperator] = useState('');
  const [cellBusy, setCellBusy] = useState(false);

  // Real-Time Live Ships (AIS) drawer state
  const [shipsOpen, setShipsOpen] = useState(false);
  const [shipSearch, setShipSearch] = useState('');
  const [shipTypeFilter, setShipTypeFilter] = useState('');
  const [shipsBusy, setShipsBusy] = useState(false);
  const [shipsAutoRefresh, setShipsAutoRefresh] = useState(false);
  const [shipsLastUpdated, setShipsLastUpdated] = useState<string | null>(null);
  const [landBusy, setLandBusy] = useState(false);
  // Compressed Live Weather & Wind controls (Windy-style)
  const [weatherOn, setWeatherOn] = useState(false);
  const [weatherWind, setWeatherWind] = useState(true);
  const [weatherRadar, setWeatherRadar] = useState(true);
  const [weatherAlerts, setWeatherAlerts] = useState(false);
  const [weatherAlertsBusy, setWeatherAlertsBusy] = useState(false);
  const [weatherWildfires, setWeatherWildfires] = useState(false);
  const [wildfiresBusy, setWildfiresBusy] = useState(false);
  const [roadsOn, setRoadsOn] = useState(false);
  const [roadsBusy, setRoadsBusy] = useState(false);

  // Live GPS Breadcrumb & Field Note Recorder (On-Map Floating Rail + Offline Recording + Save/Update/Continue Project)
  const OFFLINE_GPS_DRAFT_KEY = 'my_geocenter_offline_gps_draft_v1';
  const OFFLINE_SYNC_QUEUE_KEY = 'my_geocenter_offline_sync_queue_v1';

  const loadOfflineGpsDraft = () => {
    try {
      const raw = localStorage.getItem(OFFLINE_GPS_DRAFT_KEY);
      if (!raw) return null;
      return JSON.parse(raw) as {
        points?: { lat: number; lng: number; lsd?: string; time: string }[];
        notes?: { id: string; lat: number; lng: number; lsd?: string; note: string; photoData?: string; time: string }[];
        maxSpeedKmh?: number;
        lastLsd?: string;
        activeProjectId?: string | null;
      };
    } catch {
      return null;
    }
  };

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [offlineSyncQueue, setOfflineSyncQueue] = useState<
    { id: string; type: 'dataset' | 'project'; name: string; payload: unknown; createdAt: string }[]
  >(() => {
    try {
      const raw = localStorage.getItem(OFFLINE_SYNC_QUEUE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [offlineSyncing, setOfflineSyncing] = useState(false);

  const [gpsDrawerOpen, setGpsDrawerOpen] = useState(false);
  const [gpsPinBarOpen, setGpsPinBarOpen] = useState(false);
  const [gpsProjectPanelOpen, setGpsProjectPanelOpen] = useState(false);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(
    () => loadOfflineGpsDraft()?.activeProjectId ?? null
  );
  const [gpsNewProjectTitle, setGpsNewProjectTitle] = useState('');
  const [gpsTargetProjectId, setGpsTargetProjectId] = useState<string>('');
  const [gpsRecording, setGpsRecording] = useState(false);
  const [gpsPoints, setGpsPoints] = useState<{ lat: number; lng: number; lsd?: string; time: string }[]>(
    () => loadOfflineGpsDraft()?.points ?? []
  );
  const [gpsNotes, setGpsNotes] = useState<
    { id: string; lat: number; lng: number; lsd?: string; note: string; photoData?: string; time: string }[]
  >(() => loadOfflineGpsDraft()?.notes ?? []);
  const [gpsNoteText, setGpsNoteText] = useState('');
  const [gpsPendingPhoto, setGpsPendingPhoto] = useState<string | null>(null);
  const [gpsLastLsd, setGpsLastLsd] = useState<string>(() => loadOfflineGpsDraft()?.lastLsd ?? '');
  const [gpsSpeedKmh, setGpsSpeedKmh] = useState<number>(0);
  const [gpsMaxSpeedKmh, setGpsMaxSpeedKmh] = useState<number>(
    () => loadOfflineGpsDraft()?.maxSpeedKmh ?? 0
  );
  const [gpsHeadingDeg, setGpsHeadingDeg] = useState<number | null>(null);
  const [gpsCompass, setGpsCompass] = useState<string>('');
  const [gpsSpeedLimit, setGpsSpeedLimit] = useState<{
    kmh: number | null;
    roadName: string;
    estimated?: boolean;
  } | null>(null);

  // Live Phone -> Web Sync & Approved Connected Accounts Viewer
  const [shareLiveWithApproved, setShareLiveWithApproved] = useState<boolean>(() => {
    try {
      return localStorage.getItem('my_geocenter_share_live_v1') !== 'false';
    } catch {
      return true;
    }
  });
  const [goOnline, setGoOnline] = useState<boolean>(() => {
    try {
      return localStorage.getItem('my_geocenter_go_online_v1') === 'true';
    } catch {
      return false;
    }
  });
  const goOnlineWatchRef = useRef<number | null>(null);
  const goOnlineHeartbeatRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const goOnlineWakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const lastGoOnlinePosRef = useRef<{
    lat: number;
    lng: number;
    speedKmh: number;
    headingDeg: number | null;
    compass: string;
    lsd: string;
  } | null>(null);
  const [liveFeedDrawerOpen, setLiveFeedDrawerOpen] = useState(false);
  const [selectedOnlineUserId, setSelectedOnlineUserId] = useState<number | null>(null);
  const [selectedOnlineUserElev, setSelectedOnlineUserElev] = useState<number | null>(null);
  const [liveTrackers, setLiveTrackers] = useState<
    {
      userId: number;
      uuid: string;
      displayName: string;
      email?: string;
      organization?: string;
      roleTitle?: string;
      relation?: 'self' | 'connected' | 'company' | 'team';
      isSelf: boolean;
      isLive: boolean;
      isOnline?: boolean;
      shareWithApproved: boolean;
      lat: number | null;
      lng: number | null;
      speedKmh: number;
      speedLimitKmh: number | null;
      headingDeg: number | null;
      compass: string;
      lsd: string;
      roadName: string;
      trailPoints: { lat: number; lng: number; lsd?: string }[];
      pins: { id?: string; lat: number; lng: number; lsd?: string; note: string; photoData?: string }[];
      updatedAt: string;
    }[]
  >([]);
  const [approvedDatasets, setApprovedDatasets] = useState<ParsedDataset[]>([]);

  // Interactive Web Map GPS Trail / Line Editor (Move vertices, Remove portions, Add portions, Auto-clean spikes)
  const [editingLine, setEditingLine] = useState<{
    datasetId: string;
    featureIdx: number;
    layerName: string;
    mode: 'move' | 'add' | 'delete' | 'trim';
    trimStartIdx: number | null;
    coords: [number, number][]; // [lat, lng][]
    history: [number, number][][];
  } | null>(null);

  // Offline Field Cache
  const [offlineDrawerOpen, setOfflineDrawerOpen] = useState(false);
  const [offlineBusy, setOfflineBusy] = useState(false);
  const [offlineProgress, setOfflineProgress] = useState<{ done: number; total: number } | null>(null);
  const [offlinePack, setOfflinePack] = useState<OfflineFieldPack | null>(() => loadOfflineFieldPack());

  // On-Map Live Camera & Link Preview Overlay
  const [onMapPreview, setOnMapPreview] = useState<{
    title: string;
    subtitle?: string;
    url: string;
    isImage: boolean;
    refreshTs: number;
  } | null>(null);
  const [weatherHover, setWeatherHover] = useState<{
    available: boolean;
    tempC?: number;
    tempF?: number;
    speedKmh?: number;
    speedKt?: number;
    gustsKmh?: number;
    dirDeg?: number;
    compass?: string;
    precipMm?: number;
    pressureHpa?: number;
    condition?: string;
  } | null>(null);
  const [snowHover, setSnowHover] = useState<{
    loading: boolean;
    available: boolean;
    depthCm?: number;
    depthIn?: number;
    band?: string;
    x: number;
    y: number;
    visible: boolean;
  } | null>(null);

  const quickOverlays = useMemo(() => getQuickMapOverlays(), []);

  const handleToggleQuickOverlay = (preset: MapOverlayLayer) => {
    const exists = overlays.some((o) => o.id === preset.id);
    if (exists) {
      setOverlays((prev) => prev.filter((o) => o.id !== preset.id));
      notify(`Hidden overlay "${preset.name}".`);
    } else {
      setOverlays((prev) => [...prev, preset]);
      notify(`Enabled "${preset.name}" overlay.`);
    }
  };

  const handleSetOverlayColor = (preset: MapOverlayLayer, hex: string | null) => {
    setOverlayColors((prev) => {
      const next = { ...prev };
      if (!hex) delete next[preset.id];
      else next[preset.id] = hex;
      try {
        localStorage.setItem(OVERLAY_COLORS_KEY, JSON.stringify(next));
      } catch {
        // ignore quota errors
      }
      return next;
    });
    if (hex && !overlays.some((o) => o.id === preset.id)) {
      setOverlays((prev) => [...prev, preset]);
    }
  };

  // Compressed Live Weather & Wind handlers
  const enableRadarOverlay = async () => {
    try {
      const resp = await fetch('/api/v1/weather/radar-meta');
      const data = resp.ok ? ((await resp.json()) as { tileUrl?: string | null }) : {};
      const radarUrl =
        data.tileUrl ||
        'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-n0q-900913/{z}/{x}/{y}.png';
      const radarLayer: MapOverlayLayer = {
        id: 'preset-weather-radar',
        name: 'Live Storm & Rain Radar',
        kind: 'xyz',
        url: radarUrl,
        opacity: 0.65,
        visible: true,
      };
      setOverlays((prev) => [...prev.filter((o) => o.id !== 'preset-weather-radar'), radarLayer]);
    } catch {
      const fallback: MapOverlayLayer = {
        id: 'preset-weather-radar',
        name: 'Live Storm & Rain Radar',
        kind: 'xyz',
        url: 'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-n0q-900913/{z}/{x}/{y}.png',
        opacity: 0.65,
        visible: true,
      };
      setOverlays((prev) => [...prev.filter((o) => o.id !== 'preset-weather-radar'), fallback]);
    }
  };

  const toggleStormAlertsLayer = async (turnOn: boolean) => {
    const alertId = 'live-storm-alerts';
    if (!turnOn) {
      setWeatherAlerts(false);
      setDatasets((prev) => prev.filter((d) => d.id !== alertId));
      return;
    }
    setWeatherAlerts(true);
    setWeatherAlertsBusy(true);
    try {
      const resp = await fetch('/api/v1/weather/alerts');
      const data = await resp.json();
      if (!data.features?.length) {
        notify('No active severe storm warning polygons right now.');
        setWeatherAlerts(false);
        return;
      }
      const ds: ParsedDataset = {
        id: alertId,
        name: `Active Storm Alerts (${data.count})`,
        sourceFormat: 'NWS Storm Alerts',
        dataType: 'vector',
        detectedCrs: 'EPSG:4326',
        geojson: { type: 'FeatureCollection', features: data.features },
        featureCount: data.features.length,
        geometryTypes: ['Polygon'],
        columns: ['Event', 'Severity', 'Urgency', 'Headline', 'Area', 'Expires'],
        bbox: computeBbox({ type: 'FeatureCollection', features: data.features }),
        warnings: [],
      };
      skipNextAutoFitRef.current = true;
      setDatasets((prev) => [...prev.filter((d) => d.id !== alertId), ds]);
      setLayerStyles((prev) => ({
        ...prev,
        [alertId]: { color: '#ef4444', weight: 2.5, pointIcon: 'pin' },
      }));
      notify(`Loaded ${data.count} active severe storm warnings.`);
    } catch {
      notify('Could not load storm alerts right now.');
      setWeatherAlerts(false);
    } finally {
      setWeatherAlertsBusy(false);
    }
  };

  const handleToggleWeatherMaster = async (nextOn: boolean) => {
    setWeatherOn(nextOn);
    if (nextOn) {
      if (weatherRadar) await enableRadarOverlay();
      notify('Live Weather & Wind enabled — hover or tap anywhere for wind & temp.');
    } else {
      setOverlays((prev) => prev.filter((o) => o.id !== 'preset-weather-radar'));
      setDatasets((prev) =>
        prev.filter(
          (d) =>
            d.id !== 'live-storm-alerts' &&
            d.id !== 'live-wildfires' &&
            d.id !== 'live-road-cams' &&
            d.id !== 'live-road-events'
        )
      );
      setWeatherAlerts(false);
      setWeatherWildfires(false);
      setRoadsOn(false);
      setWeatherHover(null);
      notify('Live Weather & Wind turned off.');
    }
  };

  const toggleWildfiresLayer = async (turnOn: boolean) => {
    const fireId = 'live-wildfires';
    if (!turnOn) {
      setWeatherWildfires(false);
      setDatasets((prev) => prev.filter((d) => d.id !== fireId));
      return;
    }
    setWeatherWildfires(true);
    setWildfiresBusy(true);
    try {
      const b = mapRef.current?.getBounds();
      const qs = b
        ? `?south=${b.getSouth().toFixed(2)}&west=${b.getWest().toFixed(2)}&north=${b.getNorth().toFixed(2)}&east=${b.getEast().toFixed(2)}`
        : '';
      const resp = await fetch(`/api/v1/weather/wildfires${qs}`);
      const data = await resp.json();
      if (!data.features?.length) {
        notify('No active wildfire hotspots in current view — try zooming out.');
        setWeatherWildfires(false);
        return;
      }
      const ds: ParsedDataset = {
        id: fireId,
        name: `Active Wildfires & Hotspots (${data.count})`,
        sourceFormat: 'Wildfires & Hotspots',
        dataType: 'vector',
        detectedCrs: 'EPSG:4326',
        geojson: { type: 'FeatureCollection', features: data.features },
        featureCount: data.features.length,
        geometryTypes: ['Point'],
        columns: ['Name', 'Type', 'Fire_Power_MW', 'Acres', 'Contained_Pct', 'Detected', 'Source'],
        bbox: computeBbox({ type: 'FeatureCollection', features: data.features }),
        warnings: [],
      };
      skipNextAutoFitRef.current = true;
      setDatasets((prev) => [...prev.filter((d) => d.id !== fireId), ds]);
      setLayerStyles((prev) => ({
        ...prev,
        [fireId]: { color: '#ea580c', weight: 2, pointIcon: 'flag' },
      }));
      notify(`Loaded ${data.count} live wildfire hotspots & active fires.`);
    } catch {
      notify('Could not load wildfire hotspots right now.');
      setWeatherWildfires(false);
    } finally {
      setWildfiresBusy(false);
    }
  };

  const toggleRoadsLayer = async (turnOn: boolean) => {
    const camsId = 'live-road-cams';
    const eventsId = 'live-road-events';
    if (!turnOn) {
      setRoadsOn(false);
      setDatasets((prev) => prev.filter((d) => d.id !== camsId && d.id !== eventsId));
      return;
    }
    setRoadsOn(true);
    setRoadsBusy(true);
    try {
      const resp = await fetch('/api/v1/roads/conditions');
      const data = await resp.json();
      const added: ParsedDataset[] = [];
      const newStyles: Record<string, LayerStyle> = {};
      if (data.cameras?.features?.length > 0) {
        added.push({
          id: camsId,
          name: `511 Highway Cameras (${data.camerasCount})`,
          sourceFormat: '511 Highway Cameras',
          dataType: 'vector',
          detectedCrs: 'EPSG:4326',
          geojson: data.cameras,
          featureCount: data.cameras.features.length,
          geometryTypes: ['Point'],
          columns: ['Name', 'Province', 'Type', 'Live_Camera', 'Source'],
          bbox: computeBbox(data.cameras),
          warnings: [],
        });
        newStyles[camsId] = { color: '#0284c7', weight: 2, pointIcon: 'pin' };
      }
      if (data.events?.features?.length > 0) {
        added.push({
          id: eventsId,
          name: `511 Road Conditions & Incidents (${data.eventsCount})`,
          sourceFormat: '511 Road Events',
          dataType: 'vector',
          detectedCrs: 'EPSG:4326',
          geojson: data.events,
          featureCount: data.events.features.length,
          geometryTypes: ['Point', 'LineString'],
          columns: ['Name', 'Province', 'Type', 'Severity', 'Road', 'Description', 'Source'],
          bbox: computeBbox(data.events),
          warnings: [],
        });
        newStyles[eventsId] = { color: '#d97706', weight: 3, pointIcon: 'star' };
      }
      if (added.length === 0) {
        notify('No 511 road cameras or incidents available right now.');
        setRoadsOn(false);
        return;
      }
      skipNextAutoFitRef.current = true;
      setDatasets((prev) => [
        ...prev.filter((d) => d.id !== camsId && d.id !== eventsId),
        ...added,
      ]);
      setLayerStyles((prev) => ({ ...prev, ...newStyles }));
      notify(`Loaded ${data.camerasCount} highway cams & ${data.eventsCount} road events (AB/BC/SK).`);
    } catch {
      notify('Could not load 511 road conditions right now.');
      setRoadsOn(false);
    } finally {
      setRoadsBusy(false);
    }
  };

  // Photo attachment handler (phone camera capture OR computer file upload)
  const triggerPhotoAttach = (
    target: 'gps' | 'gps-instant' | 'selected' | { savedLocId: string },
    useCamera: boolean
  ) => {
    photoTargetRef.current = target;
    if (useCamera) cameraPhotoInputRef.current?.click();
    else uploadPhotoInputRef.current?.click();
  };

  const handlePhotoFileChosen = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressImageToDataUrl(file, 840, 0.76);
      const target = photoTargetRef.current;
      if (target === 'gps') {
        setGpsPendingPhoto(dataUrl);
        notify('Photo attached to next field pin!');
      } else if (target === 'gps-instant') {
        const lastGps = gpsPoints[gpsPoints.length - 1];
        const center = mapRef.current?.getCenter();
        const lat = lastGps ? lastGps.lat : center?.lat ?? 53.5461;
        const lng = lastGps ? lastGps.lng : center?.lng ?? -113.4938;
        let lsdStr = lastGps?.lsd || gpsLastLsd || '';
        if (!lsdStr) {
          try {
            const local = gpsToLsd(lat, lng);
            if (local?.parsed?.normalized) lsdStr = local.parsed.normalized;
          } catch {
            // ignore
          }
        }
        const pin = {
          id: `pin-${Date.now()}`,
          lat,
          lng,
          lsd: lsdStr,
          note: gpsNoteText.trim() || `Photo Pin #${gpsNotes.length + 1}`,
          photoData: dataUrl,
          time: new Date().toISOString(),
        };
        setGpsNotes((prev) => [...prev, pin]);
        setGpsNoteText('');
        notify(`Dropped geo-tagged photo pin${lsdStr ? ` (${lsdStr})` : ''}!`);
      } else if (target === 'selected' && selectedFeature) {
        const updatedFeature: GeoFeature = {
          ...selectedFeature.feature,
          properties: {
            ...(selectedFeature.feature.properties || {}),
            Photo_Data: dataUrl,
            Photo_Added: new Date().toLocaleString(),
          },
        };
        setSelectedFeature({ ...selectedFeature, feature: updatedFeature });
        setDatasets((prev) =>
          prev.map((ds) => {
            if (ds.name !== selectedFeature.layerName || !ds.geojson) return ds;
            const targetCoords = JSON.stringify(selectedFeature.feature.geometry?.coordinates);
            return {
              ...ds,
              geojson: {
                ...ds.geojson,
                features: ds.geojson.features.map((f) =>
                  JSON.stringify(f.geometry?.coordinates) === targetCoords
                    ? {
                      ...f,
                      properties: {
                        ...(f.properties || {}),
                        Photo_Data: dataUrl,
                        Photo_Added: new Date().toLocaleString(),
                      },
                    }
                    : f
                ),
              },
            };
          })
        );
        notify('Photo attached to map point!');
      } else if (typeof target === 'object' && target.savedLocId) {
        setSavedLocations((prev) => {
          const next = prev.map((loc) =>
            loc.id === target.savedLocId ? { ...loc, photoData: dataUrl } : loc
          );
          try {
            localStorage.setItem(SAVED_LOCATIONS_KEY, JSON.stringify(next));
          } catch {
            // ignore quota
          }
          return next;
        });
        notify('Photo attached to Saved Location!');
      }
    } catch {
      notify('Could not process photo file.');
    }
  };

  // Live GPS Breadcrumb Recorder handlers (resilient watchPosition + 4s heartbeat + live LSD, speed, direction & speed limit)
  const stopGpsWatchers = () => {
    if (gpsWatchIdRef.current !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(gpsWatchIdRef.current);
      gpsWatchIdRef.current = null;
    }
    if (gpsHeartbeatRef.current !== null) {
      clearInterval(gpsHeartbeatRef.current);
      gpsHeartbeatRef.current = null;
    }
    if (gpsWakeLockRef.current) {
      gpsWakeLockRef.current.release().catch(() => { });
      gpsWakeLockRef.current = null;
    }
  };

  const processGpsPosition = (pos: GeolocationPosition) => {
    const lat = pos.coords.latitude;
    const lng = pos.coords.longitude;
    const now = Date.now();

    // Always update live coordinates readout immediately
    setCursorCoords((prev) => ({ ...prev, lat, lng }));

    // 1. Instant local LSD update (0 ms, works offline while driving!)
    let instantLsd = '';
    try {
      const localLsd = gpsToLsd(lat, lng);
      if (localLsd?.parsed?.normalized) {
        instantLsd = localLsd.parsed.normalized;
        setGpsLastLsd(instantLsd);
      }
    } catch {
      // ignore
    }
    // Upgrade with exact official ATS polygon asynchronously when online
    if (navigator.onLine) {
      reverseLsdExact(lat, lng)
        .then((rev) => {
          if (rev?.parsed?.normalized) setGpsLastLsd(rev.parsed.normalized);
        })
        .catch(() => { });
    }

    // 2. Speed (km/h) & Direction Traveled (bearing ° + compass)
    const prevFix = lastGpsFixRef.current;
    let speedKmh = 0;
    if (typeof pos.coords.speed === 'number' && Number.isFinite(pos.coords.speed) && pos.coords.speed >= 0) {
      speedKmh = pos.coords.speed * 3.6;
    } else if (prevFix && now - prevFix.ts >= 800) {
      const distM = L.latLng(prevFix.lat, prevFix.lng).distanceTo(L.latLng(lat, lng));
      const dtSec = (now - prevFix.ts) / 1000;
      if (distM >= 3 && dtSec > 0) {
        speedKmh = (distM / dtSec) * 3.6;
      }
    }
    if (speedKmh < 1.8) speedKmh = 0;
    const roundedSpeed = Math.round(speedKmh);
    setGpsSpeedKmh(roundedSpeed);
    setGpsMaxSpeedKmh((m) => Math.max(m, roundedSpeed));

    let heading: number | null = null;
    if (
      typeof pos.coords.heading === 'number' &&
      Number.isFinite(pos.coords.heading) &&
      speedKmh >= 2
    ) {
      heading = Math.round(((pos.coords.heading % 360) + 360) % 360);
    } else if (prevFix) {
      const movedM = L.latLng(prevFix.lat, prevFix.lng).distanceTo(L.latLng(lat, lng));
      if (movedM >= 5) {
        heading = computeBearingDeg(prevFix.lat, prevFix.lng, lat, lng);
      }
    }
    if (heading !== null) {
      setGpsHeadingDeg(heading);
      setGpsCompass(bearingToCompass(heading));
    }

    lastGpsFixRef.current = { lat, lng, ts: now };

    // 3. Query posted Speed Limit & Road Name (throttled to every 10s or 150m, only when online)
    if (navigator.onLine) {
      const lastSL = lastSpeedLimitRef.current;
      const movedSinceSL =
        lastSL.ts === 0
          ? 9999
          : L.latLng(lastSL.lat, lastSL.lng).distanceTo(L.latLng(lat, lng));
      if (now - lastSL.ts > 10000 || movedSinceSL > 150) {
        lastSpeedLimitRef.current = { lat, lng, ts: now };
        fetch(`/api/v1/roads/speed-limit?lat=${lat.toFixed(5)}&lng=${lng.toFixed(5)}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((data: { available?: boolean; speedLimitKmh?: number | null; roadName?: string; estimated?: boolean } | null) => {
            if (data) {
              setGpsSpeedLimit({
                kmh: data.speedLimitKmh ?? null,
                roadName: data.roadName || '',
                estimated: data.estimated,
              });
            }
          })
          .catch(() => { });
      }
    }

    // 4. Append breadcrumb point (every >= 4m moved, or very first point)
    // Do NOT forcibly center/pan the map — keep the user's current map view free while showing live GPS info on the map!
    setGpsPoints((prev) => {
      const last = prev[prev.length - 1];
      if (last && L.latLng(last.lat, last.lng).distanceTo(L.latLng(lat, lng)) < 4) {
        return prev;
      }
      return [...prev, { lat, lng, lsd: instantLsd, time: new Date().toISOString() }];
    });
  };

  const handleToggleGpsRecording = () => {
    if (gpsRecording) {
      stopGpsWatchers();
      setGpsRecording(false);
      notify(`Stopped GPS recording (${gpsPoints.length} points logged).`);
      return;
    }
    if (!('geolocation' in navigator)) {
      notify('GPS location is not supported in this browser.');
      return;
    }
    setGpsRecording(true);
    lastGpsFixRef.current = null;
    lastSpeedLimitRef.current = { lat: 0, lng: 0, ts: 0 };
    notify(
      navigator.onLine
        ? 'Recording GPS track, speed, heading, speed limit & auto-LSD...'
        : 'Offline Satellite GPS Recording active — points, pins & auto-LSD saved locally!'
    );

    // Keep phone screen awake while driving/recording when supported
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const wl = (navigator as any).wakeLock;
      if (wl?.request) {
        wl.request('screen')
          .then((lock: { release: () => Promise<void> }) => {
            gpsWakeLockRef.current = lock;
          })
          .catch(() => { });
      }
    } catch {
      // ignore
    }

    gpsWatchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => processGpsPosition(pos),
      (err) => {
        // Only stop on explicit permission denial; keep running through temporary signal timeouts!
        if (err.code === 1) {
          stopGpsWatchers();
          setGpsRecording(false);
          notify('GPS permission denied — allow location access in browser settings.');
        }
      },
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 }
    );

    // Backup 4-second GPS heartbeat in case mobile Safari/Chrome throttles watchPosition
    gpsHeartbeatRef.current = setInterval(() => {
      navigator.geolocation.getCurrentPosition(
        (pos) => processGpsPosition(pos),
        () => { },
        { enableHighAccuracy: true, maximumAge: 2000, timeout: 10000 }
      );
    }, 4000);
  };

  const handleDropFieldPin = async () => {
    const lastGps = gpsPoints[gpsPoints.length - 1];
    const center = mapRef.current?.getCenter();
    const lat = lastGps ? lastGps.lat : center?.lat ?? 53.5461;
    const lng = lastGps ? lastGps.lng : center?.lng ?? -113.4938;
    let lsdStr = lastGps?.lsd || gpsLastLsd || '';
    if (!lsdStr) {
      try {
        const local = gpsToLsd(lat, lng);
        if (local?.parsed?.normalized) lsdStr = local.parsed.normalized;
      } catch {
        // ignore
      }
    }
    if (navigator.onLine) {
      try {
        const rev = await reverseLsdExact(lat, lng);
        if (rev?.parsed?.normalized) lsdStr = rev.parsed.normalized;
      } catch {
        // ignore
      }
    }
    const pin = {
      id: `pin-${Date.now()}`,
      lat,
      lng,
      lsd: lsdStr,
      note: gpsNoteText.trim() || `Field Pin #${gpsNotes.length + 1}`,
      photoData: gpsPendingPhoto || undefined,
      time: new Date().toISOString(),
    };
    setGpsNotes((prev) => [...prev, pin]);
    setGpsNoteText('');
    setGpsPendingPhoto(null);
    notify(`Dropped "${pin.note}"${lsdStr ? ` (${lsdStr})` : ''}.`);
  };

  const buildGpsTrackDataset = (): ParsedDataset | null => {
    const features: GeoFeature[] = [];
    const trackNum = gpsTrackCountRef.current;
    const timeLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (gpsPoints.length >= 2) {
      const distM = polylineLengthMeters(gpsPoints.map((p) => L.latLng(p.lat, p.lng)));
      features.push({
        type: 'Feature',
        geometry: {
          type: 'LineString',
          coordinates: gpsPoints.map((p) => [p.lng, p.lat]),
        },
        properties: {
          Name: `GPS Track #${trackNum} (${timeLabel})`,
          Distance: formatDistance(distM),
          Points: gpsPoints.length,
          Max_Speed_kmh: gpsMaxSpeedKmh,
          Direction: gpsCompass ? `${gpsCompass} (${gpsHeadingDeg ?? 0}°)` : '—',
          Speed_Limit_kmh: gpsSpeedLimit?.kmh ?? '—',
          Start_LSD: gpsPoints[0]?.lsd || '',
          End_LSD: gpsPoints[gpsPoints.length - 1]?.lsd || '',
        },
      });
    } else if (gpsPoints.length === 1) {
      const pt = gpsPoints[0];
      features.push({
        type: 'Feature',
        geometry: {
          type: 'Point',
          coordinates: [pt.lng, pt.lat],
        },
        properties: {
          Name: `GPS Track #${trackNum} (${timeLabel})`,
          LSD: pt.lsd || gpsLastLsd || '',
          Speed_kmh: gpsSpeedKmh,
          Direction: gpsCompass ? `${gpsCompass} (${gpsHeadingDeg ?? 0}°)` : '—',
          Latitude: Number(pt.lat.toFixed(6)),
          Longitude: Number(pt.lng.toFixed(6)),
          Recorded_At: pt.time,
        },
      });
    }
    for (const n of gpsNotes) {
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [n.lng, n.lat] },
        properties: {
          Name: n.note,
          LSD: n.lsd || '',
          Latitude: Number(n.lat.toFixed(6)),
          Longitude: Number(n.lng.toFixed(6)),
          Recorded_At: n.time,
          ...(n.photoData ? { Photo_Data: n.photoData } : {}),
        },
      });
    }
    if (features.length === 0) return null;
    const fc = { type: 'FeatureCollection' as const, features };
    const firstPinName = gpsNotes[0]?.note?.trim();
    const gpsLayerName =
      gpsPoints.length === 0 && gpsNotes.length === 1 && firstPinName
        ? firstPinName
        : gpsPoints.length === 0 && gpsNotes.length > 1 && firstPinName
          ? `${firstPinName} (+${gpsNotes.length - 1} more)`
          : `GPS Track #${trackNum} (${timeLabel})`;
    return {
      id: `gps-track-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: gpsLayerName,
      sourceFormat: 'GPS Field Track',
      dataType: 'vector',
      detectedCrs: 'EPSG:4326',
      geojson: fc,
      featureCount: features.length,
      geometryTypes: Array.from(new Set(features.map((f) => f.geometry?.type || 'Point'))),
      columns: ['Name', 'LSD', 'Distance', 'Max_Speed_kmh', 'Direction', 'Speed_Limit_kmh', 'Latitude', 'Longitude', 'Recorded_At'],
      bbox: computeBbox(fc),
      warnings: [],
    };
  };

  const persistOfflineSyncQueue = (
    next: { id: string; type: 'dataset' | 'project'; name: string; payload: unknown; createdAt: string }[]
  ) => {
    setOfflineSyncQueue(next);
    try {
      localStorage.setItem(OFFLINE_SYNC_QUEUE_KEY, JSON.stringify(next));
    } catch {
      // ignore quota errors
    }
  };

  const enqueueOfflineSync = (item: {
    id: string;
    type: 'dataset' | 'project';
    name: string;
    payload: unknown;
  }) => {
    setOfflineSyncQueue((prev) => {
      const next = [
        ...prev.filter((q) => !(q.type === item.type && q.id === item.id)),
        { ...item, createdAt: new Date().toISOString() },
      ];
      try {
        localStorage.setItem(OFFLINE_SYNC_QUEUE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const flushOfflineSyncQueue = async (silent = false) => {
    if (!navigator.onLine || !isAuthenticated) {
      if (!silent && !navigator.onLine) {
        notify('Still offline — your saved tracks & projects will auto-sync as soon as signal returns.');
      }
      return;
    }
    let queue: { id: string; type: 'dataset' | 'project'; name: string; payload: unknown; createdAt: string }[] = [];
    try {
      const raw = localStorage.getItem(OFFLINE_SYNC_QUEUE_KEY);
      queue = raw ? JSON.parse(raw) : [];
    } catch {
      queue = [];
    }
    if (queue.length === 0) return;

    setOfflineSyncing(true);
    const remaining: typeof queue = [];
    let syncedCount = 0;
    for (const item of queue) {
      try {
        const endpoint = item.type === 'project' ? '/api/v1/maps' : '/api/v1/datasets';
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(item.payload),
        });
        if (resp.ok) syncedCount += 1;
        else remaining.push(item);
      } catch {
        remaining.push(item);
      }
    }
    persistOfflineSyncQueue(remaining);
    setOfflineSyncing(false);
    if (syncedCount > 0) {
      notify(
        `Synced ${syncedCount} offline ${syncedCount === 1 ? 'track/project' : 'tracks/projects'} to your cloud account!`
      );
    }
  };

  // Auto-save active GPS points & photo pins locally so nothing is lost offline or on sleep/refresh
  useEffect(() => {
    try {
      if (gpsPoints.length === 0 && gpsNotes.length === 0) {
        localStorage.removeItem(OFFLINE_GPS_DRAFT_KEY);
      } else {
        localStorage.setItem(
          OFFLINE_GPS_DRAFT_KEY,
          JSON.stringify({
            points: gpsPoints,
            notes: gpsNotes,
            maxSpeedKmh: gpsMaxSpeedKmh,
            lastLsd: gpsLastLsd,
            activeProjectId,
          })
        );
      }
    } catch {
      // ignore storage quota errors
    }
  }, [gpsPoints, gpsNotes, gpsMaxSpeedKmh, gpsLastLsd, activeProjectId]);

  // Listen for network online/offline transitions & auto-sync queued offline recordings
  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      flushOfflineSyncQueue(false);
    };
    const onOffline = () => {
      setIsOnline(false);
      notify('Offline mode — GPS satellite recording & photo pins continue locally and will auto-sync later.');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    if (navigator.onLine && isAuthenticated && offlineSyncQueue.length > 0) {
      flushOfflineSyncQueue(true);
    }
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated]);

  const handleSaveGpsToMap = () => {
    const ds = buildGpsTrackDataset();
    if (!ds) {
      notify('Record GPS points or drop a field pin first.');
      return;
    }
    skipNextAutoFitRef.current = true;
    setDatasets((prev) => [...prev, ds]);
    setLayerStyles((prev) => ({
      ...prev,
      [ds.id]: { color: '#06b6d4', weight: 4, pointIcon: 'pin' },
    }));
    setSelectedTableId(ds.id);
    if (isAuthenticated) {
      if (navigator.onLine) {
        fetch('/api/v1/datasets', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(ds),
        })
          .then((r) => {
            if (!r.ok) enqueueOfflineSync({ id: ds.id, type: 'dataset', name: ds.name, payload: ds });
          })
          .catch(() => {
            enqueueOfflineSync({ id: ds.id, type: 'dataset', name: ds.name, payload: ds });
          });
      } else {
        enqueueOfflineSync({ id: ds.id, type: 'dataset', name: ds.name, payload: ds });
      }
    }
    // Increment track counter and clear buffer so Track #2, #3... start fresh & always save!
    gpsTrackCountRef.current += 1;
    setGpsPoints([]);
    setGpsNotes([]);
    setGpsMaxSpeedKmh(0);
    notify(
      navigator.onLine
        ? `Saved "${ds.name}" to Active Layers! Ready for next track.`
        : `Saved "${ds.name}" offline! Queued to auto-sync when cell signal returns.`
    );
  };

  // Save current GPS Track & Pins as a NEW Project (local + cloud, works offline too!)
  const handleSaveGpsToNewProject = async () => {
    const ds = buildGpsTrackDataset();
    const combinedDatasets = ds ? [...datasets, ds] : [...datasets];
    if (combinedDatasets.length === 0) {
      notify('Record GPS points, drop a pin, or add a layer first.');
      return;
    }
    const title =
      gpsNewProjectTitle.trim() ||
      `Field Track Project (${new Date().toLocaleDateString()})`;
    const offlineNow = !navigator.onLine;
    if (!offlineNow) {
      const ok = await spendCredits(CLOUD_SAVE_COST, `Save GPS Project: ${title}`);
      if (!ok) return;
    }

    if (ds) {
      skipNextAutoFitRef.current = true;
      setDatasets(combinedDatasets);
      setLayerStyles((prev) => ({
        ...prev,
        [ds.id]: { color: '#06b6d4', weight: 4, pointIcon: 'pin' },
      }));
    }

    const map = mapRef.current;
    const c = map ? map.getCenter() : { lat: 53.5461, lng: -113.4938 };
    const project: SavedMapProject = {
      id: `proj-${Date.now()}`,
      title,
      description: `Field GPS tracks & pins (${combinedDatasets.length} layers)`,
      tags: ['gps-field'],
      savedAt: new Date().toISOString(),
      basemap,
      view: { lat: c.lat, lng: c.lng, zoom: map ? map.getZoom() : 12 },
      datasets: combinedDatasets,
      overlays,
      drawnFeatures,
    };

    persistProjectsLibrary([project, ...savedProjects].slice(0, 30));
    setActiveProjectId(project.id);
    setGpsTargetProjectId(project.id);
    setProjectTitle(title);

    if (isAuthenticated) {
      if (!offlineNow) {
        fetch('/api/v1/maps', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(project),
        })
          .then((r) => {
            if (!r.ok) enqueueOfflineSync({ id: project.id, type: 'project', name: title, payload: project });
          })
          .catch(() => {
            enqueueOfflineSync({ id: project.id, type: 'project', name: title, payload: project });
          });
      } else {
        enqueueOfflineSync({ id: project.id, type: 'project', name: title, payload: project });
      }
    }

    gpsTrackCountRef.current += 1;
    setGpsPoints([]);
    setGpsNotes([]);
    setGpsMaxSpeedKmh(0);
    setGpsNewProjectTitle('');
    setGpsProjectPanelOpen(false);
    notify(
      offlineNow
        ? `Saved "${title}" offline! Queued to auto-sync to your account when back online.`
        : `Saved new project "${title}" (${CLOUD_SAVE_COST.toFixed(2)} cr).`
    );
  };

  // Update an EXISTING Project in place with new/continued GPS tracks, pins & layers (works offline too!)
  const handleUpdateExistingProject = async (targetProjId: string) => {
    const existing = savedProjects.find((p) => p.id === targetProjId);
    if (!existing) {
      notify('Select an existing project to update.');
      return;
    }
    const ds = buildGpsTrackDataset();
    const mergedMap = new Map<string, ParsedDataset>();
    for (const d of existing.datasets || []) mergedMap.set(d.id, d);
    for (const d of datasets) mergedMap.set(d.id, d);
    if (ds) mergedMap.set(ds.id, ds);
    const mergedDatasets = Array.from(mergedMap.values());

    if (ds) {
      skipNextAutoFitRef.current = true;
      setDatasets((prev) => [...prev, ds]);
      setLayerStyles((prev) => ({
        ...prev,
        [ds.id]: { color: '#06b6d4', weight: 4, pointIcon: 'pin' },
      }));
    }

    const map = mapRef.current;
    const c = map ? map.getCenter() : existing.view;
    const updated: SavedMapProject = {
      ...existing,
      savedAt: new Date().toISOString(),
      basemap,
      view: { lat: c.lat, lng: c.lng, zoom: map ? map.getZoom() : existing.view.zoom },
      datasets: mergedDatasets,
      overlays,
      drawnFeatures,
    };

    persistProjectsLibrary(
      [updated, ...savedProjects.filter((p) => p.id !== existing.id)].slice(0, 30)
    );
    setActiveProjectId(updated.id);

    if (isAuthenticated) {
      if (navigator.onLine) {
        fetch('/api/v1/maps', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(updated),
        })
          .then((r) => {
            if (!r.ok) enqueueOfflineSync({ id: updated.id, type: 'project', name: updated.title, payload: updated });
          })
          .catch(() => {
            enqueueOfflineSync({ id: updated.id, type: 'project', name: updated.title, payload: updated });
          });
      } else {
        enqueueOfflineSync({ id: updated.id, type: 'project', name: updated.title, payload: updated });
      }
    }

    gpsTrackCountRef.current += 1;
    setGpsPoints([]);
    setGpsNotes([]);
    setGpsMaxSpeedKmh(0);
    setGpsProjectPanelOpen(false);
    notify(
      navigator.onLine
        ? `Updated project "${updated.title}" with your latest tracks & points!`
        : `Updated "${updated.title}" offline! Queued to auto-sync when signal returns.`
    );
  };

  // Continue recording tracks & points on an existing Saved Project
  const handleContinueProjectTrack = (targetProjId: string) => {
    const existing = savedProjects.find((p) => p.id === targetProjId);
    if (!existing) return;
    handleRestoreProject(existing);
    setActiveProjectId(existing.id);
    setGpsTargetProjectId(existing.id);

    // Load last GPS LineString track from that project back into live recorder so user can continue it!
    const lastTrackDs = [...(existing.datasets || [])]
      .reverse()
      .find((d) => d.sourceFormat === 'GPS Field Track' && d.geojson?.features?.length);
    if (lastTrackDs?.geojson?.features) {
      const lineFeat = lastTrackDs.geojson.features.find((f) => f.geometry?.type === 'LineString');
      if (lineFeat && Array.isArray(lineFeat.geometry.coordinates)) {
        const resumedPts = (lineFeat.geometry.coordinates as number[][]).map((c) => ({
          lat: Number(c[1]),
          lng: Number(c[0]),
          time: existing.savedAt,
        }));
        if (resumedPts.length > 0) setGpsPoints(resumedPts);
      }
    }

    setGpsProjectPanelOpen(false);
    notify(`Continuing project "${existing.title}" — tap REC to extend tracks & add points!`);
  };

  const handleExportGpsTrack = async (fmt: 'kmz' | 'gpx' | 'csv') => {
    const ds = buildGpsTrackDataset();
    if (!ds) {
      notify('Record GPS points or drop a field pin first.');
      return;
    }
    const ok = await spendCredits(
      MAP_EXPORT_COST,
      `Export Field Track & Pins → ${fmt.toUpperCase()}`
    );
    if (!ok) return;
    const res = await convertDataset(ds, {
      targetFormat: fmt,
      sourceCrs: 'EPSG:4326',
      targetCrs: 'EPSG:4326',
    });
    const url = URL.createObjectURL(res.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = res.fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify(`Exported ${res.fileName} (${MAP_EXPORT_COST.toFixed(2)} cr).`);
  };

  // Offline Field Cache handlers
  const handleCacheAreaOffline = async () => {
    const map = mapRef.current;
    if (!map) return;
    setOfflineBusy(true);
    setOfflineProgress({ done: 0, total: 1 });
    try {
      const b = map.getBounds();
      const bmUrl = BASEMAPS[basemap].url;
      const tileRes = await cacheViewportTiles(
        {
          south: b.getSouth(),
          west: b.getWest(),
          north: b.getNorth(),
          east: b.getEast(),
        },
        map.getZoom(),
        bmUrl,
        (done, total) => setOfflineProgress({ done, total })
      );
      const c = map.getCenter();
      const pack: OfflineFieldPack = {
        savedAt: new Date().toISOString(),
        basemap,
        tileCount: tileRes.cached,
        center: { lat: c.lat, lng: c.lng, zoom: map.getZoom() },
        datasets,
        savedLocations,
        drawnFeatures,
      };
      saveOfflineFieldPack(pack);
      setOfflinePack(pack);
      notify(`Cached ${tileRes.cached} map tiles + ${datasets.length} layers & ${savedLocations.length} LSDs for offline use!`);
    } catch {
      notify('Could not cache offline tiles.');
    } finally {
      setOfflineBusy(false);
    }
  };

  const handleRestoreOfflinePack = () => {
    const pack = loadOfflineFieldPack();
    if (!pack) {
      notify('No offline field pack saved yet.');
      return;
    }
    if (Array.isArray(pack.datasets)) setDatasets(pack.datasets as ParsedDataset[]);
    if (Array.isArray(pack.savedLocations)) setSavedLocations(pack.savedLocations as SavedLsdLocation[]);
    if (Array.isArray(pack.drawnFeatures)) setDrawnFeatures(pack.drawnFeatures as GeoFeature[]);
    if (pack.basemap && pack.basemap in BASEMAPS) setBasemap(pack.basemap as BasemapKey);
    if (pack.center && mapRef.current) {
      mapRef.current.setView([pack.center.lat, pack.center.lng], pack.center.zoom);
    }
    setOfflineDrawerOpen(false);
    notify(`Restored offline field pack (${pack.tileCount} cached tiles).`);
  };

  const handleClearOfflineCache = async () => {
    await clearOfflineFieldCache();
    setOfflinePack(null);
    setOfflineProgress(null);
    notify('Cleared offline map tiles & field cache.');
  };

  const handleLoadLandPolygonsAroundCenter = async () => {
    if (!mapRef.current) return;
    const c = mapRef.current.getCenter();
    setLandBusy(true);
    try {
      const resp = await fetch(
        `/api/v1/land/search?lat=${c.lat.toFixed(5)}&lng=${c.lng.toFixed(5)}&radiusKm=20`
      );
      const data = await resp.json();
      if (!resp.ok) {
        notify(data.error || 'Could not load Reserves / Crown Land.');
        return;
      }
      const added: ParsedDataset[] = [];
      const newStyles: Record<string, LayerStyle> = {};
      if (data.reserves?.features?.length > 0) {
        const id = `land-reserves-${Date.now()}`;
        added.push({
          id,
          name: `Native Reserves (${data.reservesCount})`,
          sourceFormat: 'NRCan Native Reserves',
          dataType: 'vector',
          detectedCrs: 'EPSG:4326',
          geojson: data.reserves,
          featureCount: data.reserves.features.length,
          geometryTypes: ['Polygon'],
          columns: ['Name', 'Land_Type', 'Province', 'Source'],
          bbox: computeBbox(data.reserves),
          warnings: [],
        });
        newStyles[id] = {
          color: overlayColors['preset-native-reserves'] || '#d97706',
          weight: 2.5,
          pointIcon: 'pin',
        };
      }
      if (data.crownLand?.features?.length > 0) {
        const id = `land-crown-${Date.now() + 1}`;
        added.push({
          id,
          name: `Crown & Public Land (${data.crownCount})`,
          sourceFormat: 'Crown Land',
          dataType: 'vector',
          detectedCrs: 'EPSG:4326',
          geojson: data.crownLand,
          featureCount: data.crownLand.features.length,
          geometryTypes: ['Polygon'],
          columns: ['Name', 'Land_Type', 'Status', 'Source'],
          bbox: computeBbox(data.crownLand),
          warnings: [],
        });
        newStyles[id] = {
          color: overlayColors['preset-ab-crown'] || '#16a34a',
          weight: 2,
          pointIcon: 'pin',
        };
      }
      if (added.length === 0) {
        notify('No Native Reserves or Crown Land polygons found within 20 km of map center.');
      } else {
        skipNextAutoFitRef.current = true;
        setDatasets((prev) => [...prev, ...added]);
        setLayerStyles((prev) => ({ ...prev, ...newStyles }));
        notify(`Loaded ${data.reservesCount} Native Reserves & ${data.crownCount} Crown Land polygons.`);
        setOpenMenu('none');
      }
    } catch {
      notify('Failed to query Reserves & Crown Land.');
    } finally {
      setLandBusy(false);
    }
  };

  // Selected Well / Pipeline / Feature inspector card
  const [selectedFeature, setSelectedFeature] = useState<{
    layerName: string;
    sourceFormat: string;
    feature: GeoFeature;
  } | null>(null);
  const [selectedExportFmt, setSelectedExportFmt] = useState<'kml' | 'kmz' | 'gpx' | 'csv' | 'xlsx' | 'geojson'>('kmz');
  const [elevationDataset, setElevationDataset] = useState<ParsedDataset | null>(null);

  const vectorDatasets = useMemo(
    () => datasets.filter((d) => d.dataType === 'vector' && d.geojson),
    [datasets]
  );
  const activeTableDataset =
    vectorDatasets.find((d) => d.id === selectedTableId) ?? vectorDatasets[0] ?? null;

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
  };

  useEffect(() => {
    try {
      localStorage.setItem(LAYER_STYLES_KEY, JSON.stringify(layerStyles));
    } catch {
      // ignore quota
    }
  }, [layerStyles]);

  useEffect(() => {
    try {
      localStorage.setItem(DRAWN_FEATURES_KEY, JSON.stringify(drawnFeatures));
    } catch {
      // ignore quota
    }
  }, [drawnFeatures]);

  useEffect(() => {
    if (focusDatasetId) setSelectedTableId(focusDatasetId);
  }, [focusDatasetId]);

  // Load cloud-saved maps from PostgreSQL when signed in
  useEffect(() => {
    if (!isAuthenticated) return;
    fetch('/api/v1/maps')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data?.maps) return;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const cloud: SavedMapProject[] = data.maps.map((m: any) => ({
          id: String(m.id),
          title: m.title,
          description: m.description || '',
          tags: m.tags || [],
          savedAt: m.updated_at || m.created_at,
          basemap: m.basemap || 'osm',
          view: m.view_state || { lat: 49.5, lng: 11.5, zoom: 5 },
          datasets: m.datasets || [],
          overlays: m.overlays || [],
          drawnFeatures: m.drawn_features || [],
        }));
        setSavedProjects((prev) => {
          const seen = new Set(cloud.map((c) => c.id));
          return [...cloud, ...prev.filter((p) => !seen.has(p.id))];
        });
      })
      .catch(() => { });
  }, [isAuthenticated]);

  // Open project triggered from Project Workbench
  useEffect(() => {
    if (externalProjectToOpen) {
      handleRestoreProject(externalProjectToOpen);
      onExternalProjectOpened?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalProjectToOpen]);

  const showElevationPointOnMap = (pt: ElevationFocusPoint) => {
    const map = mapRef.current;
    if (!map) return;
    if (elevHighlightRef.current) {
      map.removeLayer(elevHighlightRef.current);
      elevHighlightRef.current = null;
    }
    map.setView([pt.lat, pt.lng], 15, { animate: true });
    elevHighlightRef.current = L.circleMarker([pt.lat, pt.lng], {
      radius: 9,
      color: '#ffffff',
      weight: 3,
      fillColor: '#ea580c',
      fillOpacity: 1,
    }).addTo(map);

    const nav = buildNavLinks(pt.lat, pt.lng);
    const lsdRow = pt.lsd
      ? `<div style="font-family:monospace;color:#0f766e;font-weight:600">LSD: ${pt.lsd}</div>`
      : '';
    const distRow =
      pt.distanceKm > 0
        ? `<div style="font-family:monospace">Distance: ${pt.distanceKm.toFixed(2)} km</div>`
        : '';

    const renderHtml = (elevM: number | null) => {
      const elevRow =
        elevM !== null
          ? `<div style="font-family:monospace">Elevation: <b>${elevM.toFixed(1)} m</b> (${Math.round(elevM * 3.28084).toLocaleString()} ft)</div>`
          : `<div style="font-family:monospace;color:#64748b">Elevation: Loading...</div>`;
      return `<div style="font-size:12px;line-height:1.45;min-width:190px">
        <div style="font-weight:700;color:#ea580c">${pt.label}</div>
        ${elevRow}
        ${distRow}
        ${lsdRow}
        <div style="font-family:monospace;font-size:11px;color:#475569">${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)}</div>
        <div style="margin-top:5px;padding-top:5px;border-top:1px solid #e2e8f0;display:flex;gap:6px;font-size:11px;font-weight:700">
          <a href="${nav.google}" target="_blank" rel="noopener noreferrer" style="color:#0284c7;text-decoration:none">Drive ↗</a>
          <span style="color:#cbd5e1">·</span>
          <a href="${nav.apple}" target="_blank" rel="noopener noreferrer" style="color:#0284c7;text-decoration:none">Apple ↗</a>
          <span style="color:#cbd5e1">·</span>
          <a href="${nav.waze}" target="_blank" rel="noopener noreferrer" style="color:#0284c7;text-decoration:none">Waze ↗</a>
        </div>
      </div>`;
    };

    const hasRealElev = pt.elevationM !== 0;
    const popup = L.popup({ offset: [0, -6] })
      .setLatLng([pt.lat, pt.lng])
      .setContent(renderHtml(hasRealElev ? pt.elevationM : null))
      .openOn(map);

    if (!hasRealElev) {
      fetch(
        `https://api.open-meteo.com/v1/elevation?latitude=${pt.lat.toFixed(5)}&longitude=${pt.lng.toFixed(5)}`
      )
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { elevation?: number[] } | null) => {
          const val = data?.elevation?.[0];
          if (typeof val === 'number' && Number.isFinite(val)) {
            popup.setContent(renderHtml(val));
          }
        })
        .catch(() => { });
    }
  };

  // Focus elevation point triggered from Project Workbench
  useEffect(() => {
    if (externalElevationFocus && mapReady && mapRef.current) {
      skipNextAutoFitRef.current = true;
      const timer = setTimeout(() => {
        showElevationPointOnMap(externalElevationFocus);
        onExternalElevationFocused?.();
      }, 180);
      return () => clearTimeout(timer);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalElevationFocus, mapReady]);

  // Initialize Leaflet map once + keep sized to viewport
  useEffect(() => {
    if (!mapElRef.current || mapRef.current) return;

    // Check URL query for shared map position, then user's Profile Default Map Center
    const params = new URLSearchParams(window.location.search);
    const lat = Number(params.get('lat'));
    const lng = Number(params.get('lng'));
    const z = Number(params.get('z'));
    const bmParam = params.get('bm') as BasemapKey | null;
    if (bmParam && bmParam in BASEMAPS) setBasemap(bmParam);

    let fallbackCenter: [number, number] = [53.5461, -113.4938];
    let fallbackZoom = 6;
    if (defaultMapCenter && Number.isFinite(defaultMapCenter.lat) && Number.isFinite(defaultMapCenter.lng)) {
      fallbackCenter = [defaultMapCenter.lat, defaultMapCenter.lng];
      fallbackZoom = defaultMapCenter.zoom || 10;
    } else {
      try {
        const raw = localStorage.getItem('my_geocenter_default_map_center_v1');
        if (raw) {
          const saved = JSON.parse(raw) as { lat?: number; lng?: number; zoom?: number };
          if (typeof saved.lat === 'number' && typeof saved.lng === 'number') {
            fallbackCenter = [saved.lat, saved.lng];
            fallbackZoom = saved.zoom || 10;
          }
        }
      } catch {
        // ignore
      }
    }

    const hasUrlPos = Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0);
    const map = L.map(mapElRef.current, {
      center: hasUrlPos ? [lat, lng] : fallbackCenter,
      zoom: hasUrlPos && Number.isFinite(z) && z > 0 ? z : fallbackZoom,
    });
    const bm = BASEMAPS[bmParam && bmParam in BASEMAPS ? bmParam : basemap];
    tileRef.current = L.tileLayer(bm.url, { attribution: bm.attr }).addTo(map);
    groupRef.current = L.featureGroup().addTo(map);
    drawGroupRef.current = L.featureGroup().addTo(map);
    lsdGroupRef.current = L.featureGroup().addTo(map);
    gpsGroupRef.current = L.featureGroup().addTo(map);
    liveFeedGroupRef.current = L.featureGroup().addTo(map);
    editLineGroupRef.current = L.featureGroup().addTo(map);
    mapRef.current = map;
    setMapReady(true);

    map.on('mousemove', (e: L.LeafletMouseEvent) => {
      setCursorCoords({ lat: e.latlng.lat, lng: e.latlng.lng, zoom: map.getZoom() });
    });
    map.on('zoomend', () => {
      const c = map.getCenter();
      setCursorCoords({ lat: c.lat, lng: c.lng, zoom: map.getZoom() });
    });

    // Right-click anywhere on map to inspect exact official ATS / DLS LSD + GPS coordinates!
    map.on('contextmenu', async (e: L.LeafletMouseEvent) => {
      const { lat, lng } = e.latlng;
      const popup = L.popup({ offset: [0, -16] })
        .setLatLng(e.latlng)
        .setContent(
          `<div style="font-size:12px;min-width:190px">
            <div style="color:#64748b">Looking up official ATS / DLS...</div>
            <div style="margin-top:4px;font-family:monospace;font-size:11px;color:#0f172a">GPS: ${lat.toFixed(6)}, ${lng.toFixed(6)}</div>
          </div>`
        )
        .openOn(map);

      const rev = await reverseLsdExact(lat, lng);
      if (rev) {
        const ok = await spendCreditsRef.current(
          LSD_MAP_LOOKUP_COST,
          `Map LSD Lookup (${rev.parsed.normalized})`
        );
        if (!ok) {
          map.closePopup(popup);
          return;
        }
      }

      const lsdLine = rev
        ? `<div style="font-weight:800;color:#0284c7;font-family:monospace;font-size:13px">${rev.parsed.normalized}</div>
           <div style="font-size:11px;color:#334155">LSD ${rev.parsed.lsd ?? '—'} · ${rev.quarterCode} · Sec ${rev.parsed.section} · Twp ${rev.parsed.township} · Rge ${rev.parsed.range} · ${rev.parsed.direction}${rev.parsed.meridian}</div>
           ${rev.source ? `<div style="font-size:10px;color:#0d9488;margin-top:2px">${rev.source} · ${LSD_MAP_LOOKUP_COST.toFixed(2)} cr</div>` : ''}`
        : `<div style="font-size:11px;color:#64748b">Outside Western Canada DLS/ATS grid (0 cr)</div>`;

      const nav = buildNavLinks(lat, lng);
      popup.setContent(
        `<div style="font-size:12px;min-width:210px">
          ${lsdLine}
          <div style="margin-top:4px;font-family:monospace;font-size:11px;color:#0f172a">GPS: ${lat.toFixed(6)}, ${lng.toFixed(6)}</div>
          <div style="margin-top:6px;padding-top:6px;border-top:1px solid #e2e8f0;display:flex;gap:6px;font-size:11px;font-weight:700">
            <a href="${nav.google}" target="_blank" rel="noopener noreferrer" style="color:#0284c7;text-decoration:none">Drive (Google) ↗</a>
            <span style="color:#cbd5e1">·</span>
            <a href="${nav.apple}" target="_blank" rel="noopener noreferrer" style="color:#0284c7;text-decoration:none">Apple ↗</a>
            <span style="color:#cbd5e1">·</span>
            <a href="${nav.waze}" target="_blank" rel="noopener noreferrer" style="color:#0284c7;text-decoration:none">Waze ↗</a>
          </div>
        </div>`
      );
      if (rev) {
        setActiveLsd(rev);
        recordSavedLocation(rev, lat, lng);
      }
    });

    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(mapElRef.current);

    return () => {
      stopGpsWatchers();
      ro.disconnect();
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Switch basemap
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileRef.current) map.removeLayer(tileRef.current);
    const bm = BASEMAPS[basemap];
    tileRef.current = L.tileLayer(bm.url, { attribution: bm.attr }).addTo(map);
    tileRef.current.bringToBack();
  }, [basemap]);

  // Recenter map when user updates their Default Map Center in Profile
  const lastProfileCenterRef = useRef<string>('');
  useEffect(() => {
    if (!mapRef.current || !defaultMapCenter) return;
    const key = `${defaultMapCenter.lat},${defaultMapCenter.lng},${defaultMapCenter.zoom}`;
    if (lastProfileCenterRef.current && lastProfileCenterRef.current !== key) {
      mapRef.current.setView([defaultMapCenter.lat, defaultMapCenter.lng], defaultMapCenter.zoom || 10);
    }
    lastProfileCenterRef.current = key;
  }, [defaultMapCenter]);

  // Sync WMS & XYZ overlays onto Leaflet map
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const activeIds = new Set(overlays.map((o) => o.id));

    // Remove deleted overlays
    for (const [id, lyr] of overlayLayersRef.current.entries()) {
      if (!activeIds.has(id)) {
        map.removeLayer(lyr);
        overlayLayersRef.current.delete(id);
      }
    }

    // Add or update active overlays
    for (const ov of overlays) {
      let lyr = overlayLayersRef.current.get(ov.id);
      if (!lyr) {
        const nativeZoom = ov.url.includes('rainviewer.com')
          ? 7
          : ov.url.includes('GoogleMapsCompatible_Level8')
            ? 8
            : ov.url.includes('mesonet.agron.iastate.edu')
              ? 10
              : ov.url.includes('World_Hillshade')
                ? 16
                : undefined;
        lyr =
          ov.kind === 'wms'
            ? L.tileLayer.wms(ov.url, {
              layers: ov.wmsLayers || '',
              format: 'image/png',
              transparent: true,
              opacity: ov.opacity,
            })
            : L.tileLayer(ov.url, {
              opacity: ov.opacity,
              ...(nativeZoom ? { maxNativeZoom: nativeZoom, maxZoom: 19 } : {}),
            });
        overlayLayersRef.current.set(ov.id, lyr);
      }
      lyr.setOpacity(ov.opacity);
      if (ov.visible && !map.hasLayer(lyr)) {
        lyr.addTo(map);
      } else if (!ov.visible && map.hasLayer(lyr)) {
        map.removeLayer(lyr);
      }
      const container = lyr.getContainer();
      if (container) {
        const customHex = overlayColors[ov.id];
        container.style.filter = customHex ? `url(#overlay-tint-${ov.id})` : '';
      }
    }
  }, [overlays, overlayColors]);

  // Live Snow Depth hover & tap readout whenever a snow overlay is enabled
  const hasSnowOverlay = overlays.some(
    (o) =>
      o.visible &&
      (o.id === 'preset-eccc-snow' || o.id === 'preset-noaa-snow' || o.id === 'preset-nasa-snow')
  );

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !hasSnowOverlay) {
      setSnowHover(null);
      return;
    }

    let timer: ReturnType<typeof setTimeout> | null = null;
    let controller: AbortController | null = null;

    const querySnow = (lat: number, lng: number, x: number, y: number, immediate = false) => {
      if (timer) clearTimeout(timer);
      const run = async () => {
        if (controller) controller.abort();
        controller = new AbortController();
        setSnowHover((prev) => ({
          loading: true,
          available: prev?.available ?? false,
          depthCm: prev?.depthCm,
          depthIn: prev?.depthIn,
          band: prev?.band,
          x,
          y,
          visible: true,
        }));
        try {
          const resp = await fetch(
            `/api/v1/weather/snow-depth?lat=${lat.toFixed(4)}&lng=${lng.toFixed(4)}`,
            { signal: controller.signal }
          );
          if (!resp.ok) return;
          const data = (await resp.json()) as {
            available?: boolean;
            depthCm?: number;
            depthIn?: number;
            band?: string;
          };
          setSnowHover({
            loading: false,
            available: Boolean(data.available),
            depthCm: data.depthCm,
            depthIn: data.depthIn,
            band: data.band,
            x,
            y,
            visible: true,
          });
        } catch {
          // aborted or network error
        }
      };

      if (immediate) {
        run();
      } else {
        setSnowHover((prev) => (prev ? { ...prev, x, y, visible: true } : null));
        timer = setTimeout(run, 220);
      }
    };

    const onMove = (e: L.LeafletMouseEvent) => {
      querySnow(e.latlng.lat, e.latlng.lng, e.containerPoint.x, e.containerPoint.y, false);
    };
    const onClick = (e: L.LeafletMouseEvent) => {
      querySnow(e.latlng.lat, e.latlng.lng, e.containerPoint.x, e.containerPoint.y, true);
    };
    const onOut = () => {
      if (timer) clearTimeout(timer);
      setSnowHover((prev) => (prev ? { ...prev, visible: false } : null));
    };

    map.on('mousemove', onMove);
    map.on('click', onClick);
    map.on('mouseout', onOut);

    return () => {
      if (timer) clearTimeout(timer);
      if (controller) controller.abort();
      map.off('mousemove', onMove);
      map.off('click', onClick);
      map.off('mouseout', onOut);
    };
  }, [hasSnowOverlay, mapReady]);

  // Live Windy-style Weather Inspector on hover / tap when Weather is ON
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !weatherOn) {
      setWeatherHover(null);
      return;
    }

    let timer: ReturnType<typeof setTimeout> | null = null;
    let controller: AbortController | null = null;

    const queryPoint = (lat: number, lng: number, immediate = false) => {
      if (timer) clearTimeout(timer);
      const run = async () => {
        if (controller) controller.abort();
        controller = new AbortController();
        try {
          const resp = await fetch(
            `/api/v1/weather/point?lat=${lat.toFixed(4)}&lng=${lng.toFixed(4)}`,
            { signal: controller.signal }
          );
          if (!resp.ok) return;
          const data = await resp.json();
          if (data?.available) setWeatherHover(data);
        } catch {
          // aborted
        }
      };
      if (immediate) run();
      else timer = setTimeout(run, 260);
    };

    // Immediately populate for map center so user sees live wind/temp right away
    const c = map.getCenter();
    queryPoint(c.lat, c.lng, true);

    const onMove = (e: L.LeafletMouseEvent) => queryPoint(e.latlng.lat, e.latlng.lng, false);
    const onClick = (e: L.LeafletMouseEvent) => queryPoint(e.latlng.lat, e.latlng.lng, true);

    map.on('mousemove', onMove);
    map.on('click', onClick);

    return () => {
      if (timer) clearTimeout(timer);
      if (controller) controller.abort();
      map.off('mousemove', onMove);
      map.off('click', onClick);
    };
  }, [weatherOn, mapReady]);

  // Map click handler for Measure & Draw tools
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const container = map.getContainer();
    container.style.cursor = drawTool !== 'none' ? 'crosshair' : '';

    const onClick = (e: L.LeafletMouseEvent) => {
      if (drawTool === 'none') return;
      if (drawTool === 'point') {
        const label = drawName.trim() || `Point ${drawnFeatures.length + 1}`;
        const feat: GeoFeature = {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [e.latlng.lng, e.latlng.lat] },
          properties: {
            name: label,
            lat: Number(e.latlng.lat.toFixed(6)),
            lon: Number(e.latlng.lng.toFixed(6)),
          },
        };
        setDrawnFeatures((prev) => [...prev, feat]);
        setDrawName('');
        notify(`Saved "${label}" (${e.latlng.lat.toFixed(4)}, ${e.latlng.lng.toFixed(4)})`);
      } else {
        setDraftPts((prev) => [...prev, e.latlng]);
      }
    };

    map.on('click', onClick);
    return () => {
      map.off('click', onClick);
      container.style.cursor = '';
    };
  }, [drawTool, drawName, drawnFeatures.length]);

  // Push live GPS trail & telemetry to Cloud every 4s while recording (so Web & Approved Accounts see it live!)
  const latestTelemetryRef = useRef({
    gpsRecording,
    shareLiveWithApproved,
    gpsPoints,
    gpsNotes,
    gpsSpeedKmh,
    gpsSpeedLimit,
    gpsHeadingDeg,
    gpsCompass,
    gpsLastLsd,
  });
  latestTelemetryRef.current = {
    gpsRecording,
    shareLiveWithApproved,
    gpsPoints,
    gpsNotes,
    gpsSpeedKmh,
    gpsSpeedLimit,
    gpsHeadingDeg,
    gpsCompass,
    gpsLastLsd,
  };

  useEffect(() => {
    if (!isAuthenticated) return;

    const pushLive = (liveFlag: boolean) => {
      if (!navigator.onLine) return;
      const t = latestTelemetryRef.current;
      const lastPt = t.gpsPoints[t.gpsPoints.length - 1];
      if (!lastPt && liveFlag) return;
      fetch('/api/v1/live/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          isLive: liveFlag,
          shareWithApproved: t.shareLiveWithApproved,
          lat: lastPt?.lat ?? null,
          lng: lastPt?.lng ?? null,
          speedKmh: t.gpsSpeedKmh,
          speedLimitKmh: t.gpsSpeedLimit?.kmh ?? null,
          headingDeg: t.gpsHeadingDeg,
          compass: t.gpsCompass,
          lsd: t.gpsLastLsd,
          roadName: t.gpsSpeedLimit?.roadName || '',
          trailPoints: t.gpsPoints.map((p) => ({ lat: p.lat, lng: p.lng, lsd: p.lsd })),
          pins: t.gpsNotes.map((n) => ({
            id: n.id,
            lat: n.lat,
            lng: n.lng,
            lsd: n.lsd,
            note: n.note,
            photoData: n.photoData,
          })),
        }),
      }).catch(() => { });
    };

    if (!gpsRecording) {
      // Push final offline status once if we had points
      if (latestTelemetryRef.current.gpsPoints.length > 0) pushLive(false);
      return;
    }

    pushLive(true);
    const id = setInterval(() => pushLive(true), 4000);
    return () => {
      clearInterval(id);
      pushLive(false);
    };
  }, [gpsRecording, isAuthenticated, shareLiveWithApproved]);

  // Poll live trails & approved connected accounts' locations + saved lines every 5s when signed in
  useEffect(() => {
    if (!isAuthenticated || !mapReady) {
      setLiveTrackers([]);
      setApprovedDatasets([]);
      return;
    }
    let cancelled = false;
    const pollFeed = async () => {
      try {
        const resp = await fetch('/api/v1/live/feed');
        if (!resp.ok || cancelled) return;
        const data = await resp.json();
        if (cancelled) return;
        if (Array.isArray(data.trackers)) setLiveTrackers(data.trackers);
        if (Array.isArray(data.approvedDatasets)) setApprovedDatasets(data.approvedDatasets);
      } catch {
        // ignore offline polling errors
      }
    };
    pollFeed();
    const id = setInterval(pollFeed, 5000);

    // If user is signed in & sharing live location, quietly share current GPS fix even before hitting REC
    // (only when geolocation permission is already granted so we never annoy with unexpected prompts)
    const sharePassiveLocation = () => {
      // Strict off-duty privacy: NEVER ping GPS to the server unless the user explicitly toggled Go Online!
      if (!goOnline || !navigator.onLine || !shareLiveWithApproved || gpsRecording || !('geolocation' in navigator)) return;
      const sendFix = () => {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            const lat = pos.coords.latitude;
            const lng = pos.coords.longitude;
            let lsd = '';
            try {
              lsd = gpsToLsd(lat, lng)?.parsed?.normalized || '';
            } catch {
              // ignore
            }
            const speedKmh =
              typeof pos.coords.speed === 'number' && Number.isFinite(pos.coords.speed) && pos.coords.speed > 0
                ? Math.round(pos.coords.speed * 3.6)
                : 0;
            const headingDeg =
              typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading)
                ? Math.round(((pos.coords.heading % 360) + 360) % 360)
                : null;
            fetch('/api/v1/live/update', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                isLive: true,
                shareWithApproved: true,
                lat,
                lng,
                speedKmh,
                headingDeg,
                compass: headingDeg !== null ? bearingToCompass(headingDeg) : '',
                lsd,
                trailPoints: [{ lat, lng, lsd }],
                pins: [],
              }),
            }).catch(() => { });
          },
          () => { },
          { enableHighAccuracy: false, maximumAge: 15000, timeout: 8000 }
        );
      };
      if (navigator.permissions?.query) {
        navigator.permissions
          .query({ name: 'geolocation' as PermissionName })
          .then((st) => {
            if (st.state === 'granted') sendFix();
          })
          .catch(() => { });
      }
    };
    sharePassiveLocation();
    const passiveId = setInterval(sharePassiveLocation, 20000);

    return () => {
      cancelled = true;
      clearInterval(id);
      clearInterval(passiveId);
    };
  }, [isAuthenticated, mapReady, shareLiveWithApproved, gpsRecording]);

  // Auto-fetch live DEM elevation for the currently selected online user
  const selectedOnlineUser =
    selectedOnlineUserId !== null
      ? liveTrackers.find((t) => t.userId === selectedOnlineUserId) ?? null
      : null;

  useEffect(() => {
    if (!selectedOnlineUser || selectedOnlineUser.lat === null || selectedOnlineUser.lng === null) {
      setSelectedOnlineUserElev(null);
      return;
    }
    let cancelled = false;
    fetch(
      `https://api.open-meteo.com/v1/elevation?latitude=${selectedOnlineUser.lat.toFixed(5)}&longitude=${selectedOnlineUser.lng.toFixed(5)}`
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { elevation?: number[] } | null) => {
        if (!cancelled && Array.isArray(d?.elevation) && Number.isFinite(d.elevation[0])) {
          setSelectedOnlineUserElev(Math.round(d.elevation[0]));
        }
      })
      .catch(() => { });
    return () => {
      cancelled = true;
    };
  }, [selectedOnlineUser?.userId, selectedOnlineUser?.lat, selectedOnlineUser?.lng]);

  // Go Online Mode — keeps GPS streaming live to your team/web map + survives screen lock / backgrounding!
  const handleToggleGoOnline = async () => {
    if (!isAuthenticated) {
      notify('Sign in first to Go Online and broadcast your live GPS.');
      return;
    }
    const next = !goOnline;
    setGoOnline(next);
    try {
      localStorage.setItem('my_geocenter_go_online_v1', next ? 'true' : 'false');
    } catch {
      // ignore
    }

    if (next) {
      if (!('geolocation' in navigator)) {
        notify('GPS location is not supported in this browser.');
        return;
      }
      // Request notification permission so Android/PWA can show persistent "Live GPS Online" indicator
      try {
        if ('Notification' in window && Notification.permission === 'default') {
          await Notification.requestPermission();
        }
        if ('Notification' in window && Notification.permission === 'granted' && 'serviceWorker' in navigator) {
          const reg = await navigator.serviceWorker.ready;
          reg.showNotification('My GeoCenter • Live GPS Online', {
            body: 'Broadcasting your live GPS, speed & LSD in the background.',
            icon: '/icon-192.png',
            tag: 'geocenter-live-gps',
            silent: true,
          }).catch(() => { });
        }
      } catch {
        // ignore
      }
      notify('You are now ONLINE — live GPS is broadcasting & stays active while minimized!');
    } else {
      // Go offline: immediately clear stored coordinates on server (isLive = false) & stop all tracking
      lastGoOnlinePosRef.current = null;
      fetch('/api/v1/live/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          isLive: false,
          shareWithApproved: shareLiveWithApproved,
          lat: null,
          lng: null,
          speedKmh: 0,
          headingDeg: null,
          compass: '',
          lsd: '',
          trailPoints: [],
          pins: [],
        }),
      }).catch(() => { });
      try {
        if ('serviceWorker' in navigator) {
          const reg = await navigator.serviceWorker.ready;
          const notifs = await reg.getNotifications({ tag: 'geocenter-live-gps' });
          notifs.forEach((n) => n.close());
        }
      } catch {
        // ignore
      }
      notify('You are now Offline — stopped background GPS broadcasting.');
    }
  };

  useEffect(() => {
    const cleanupOnlineGps = () => {
      if (goOnlineWatchRef.current !== null && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(goOnlineWatchRef.current);
        goOnlineWatchRef.current = null;
      }
      if (goOnlineHeartbeatRef.current !== null) {
        clearInterval(goOnlineHeartbeatRef.current);
        goOnlineHeartbeatRef.current = null;
      }
      if (goOnlineWakeLockRef.current) {
        goOnlineWakeLockRef.current.release().catch(() => { });
        goOnlineWakeLockRef.current = null;
      }
    };

    if (!goOnline || !isAuthenticated || !('geolocation' in navigator)) {
      cleanupOnlineGps();
      return;
    }

    const acquireWakeLock = () => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const wl = (navigator as any).wakeLock;
        if (wl?.request && !goOnlineWakeLockRef.current) {
          wl.request('screen')
            .then((lock: { release: () => Promise<void> }) => {
              goOnlineWakeLockRef.current = lock;
            })
            .catch(() => { });
        }
      } catch {
        // ignore
      }
    };
    acquireWakeLock();

    const pushPos = (pos: GeolocationPosition, useBeacon = false) => {
      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      let lsd = '';
      try {
        lsd = gpsToLsd(lat, lng)?.parsed?.normalized || '';
      } catch {
        // ignore
      }
      const speedKmh =
        typeof pos.coords.speed === 'number' && Number.isFinite(pos.coords.speed) && pos.coords.speed > 0
          ? Math.round(pos.coords.speed * 3.6)
          : 0;
      const headingDeg =
        typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading)
          ? Math.round(((pos.coords.heading % 360) + 360) % 360)
          : null;
      const compass = headingDeg !== null ? bearingToCompass(headingDeg) : '';

      lastGoOnlinePosRef.current = { lat, lng, speedKmh, headingDeg, compass, lsd };
      if (!navigator.onLine) return;

      const t = latestTelemetryRef.current;
      const payload = JSON.stringify({
        isLive: true,
        shareWithApproved: t.shareLiveWithApproved,
        lat,
        lng,
        speedKmh: gpsRecording ? t.gpsSpeedKmh : speedKmh,
        speedLimitKmh: t.gpsSpeedLimit?.kmh ?? null,
        headingDeg: gpsRecording ? t.gpsHeadingDeg : headingDeg,
        compass: gpsRecording ? t.gpsCompass : compass,
        lsd: (gpsRecording && t.gpsLastLsd) || lsd,
        roadName: t.gpsSpeedLimit?.roadName || '',
        trailPoints:
          t.gpsPoints.length > 0
            ? t.gpsPoints.map((p) => ({ lat: p.lat, lng: p.lng, lsd: p.lsd }))
            : [{ lat, lng, lsd }],
        pins: t.gpsNotes.map((n) => ({
          id: n.id,
          lat: n.lat,
          lng: n.lng,
          lsd: n.lsd,
          note: n.note,
          photoData: n.photoData,
        })),
      });

      if (useBeacon && navigator.sendBeacon) {
        navigator.sendBeacon('/api/v1/live/update', new Blob([payload], { type: 'application/json' }));
        return;
      }
      fetch('/api/v1/live/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        keepalive: true,
        body: payload,
      }).catch(() => { });
    };

    goOnlineWatchRef.current = navigator.geolocation.watchPosition(
      (pos) => pushPos(pos, false),
      () => { },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 }
    );

    goOnlineHeartbeatRef.current = setInterval(() => {
      navigator.geolocation.getCurrentPosition(
        (pos) => pushPos(pos, false),
        () => { },
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
      );
    }, 6000);

    // Flush via sendBeacon when app is backgrounded/closed, and re-acquire Wake Lock when returning!
    const flushLastViaBeacon = () => {
      const p = lastGoOnlinePosRef.current;
      if (!p || !navigator.onLine) return;
      const payload = JSON.stringify({
        isLive: true,
        shareWithApproved: latestTelemetryRef.current.shareLiveWithApproved,
        lat: p.lat,
        lng: p.lng,
        speedKmh: p.speedKmh,
        headingDeg: p.headingDeg,
        compass: p.compass,
        lsd: p.lsd,
        trailPoints:
          latestTelemetryRef.current.gpsPoints.length > 0
            ? latestTelemetryRef.current.gpsPoints.map((pt) => ({ lat: pt.lat, lng: pt.lng, lsd: pt.lsd }))
            : [{ lat: p.lat, lng: p.lng, lsd: p.lsd }],
      });
      if (navigator.sendBeacon) {
        navigator.sendBeacon('/api/v1/live/update', new Blob([payload], { type: 'application/json' }));
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushLastViaBeacon();
      } else {
        goOnlineWakeLockRef.current = null;
        acquireWakeLock();
        navigator.geolocation.getCurrentPosition(
          (pos) => pushPos(pos, false),
          () => { },
          { enableHighAccuracy: true, maximumAge: 2000, timeout: 10000 }
        );
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flushLastViaBeacon);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flushLastViaBeacon);
      cleanupOnlineGps();
    };
  }, [goOnline, isAuthenticated, gpsRecording]);

  // Render remote live trails & Online Users onto map (click any online user to inspect full live telemetry)
  useEffect(() => {
    const lg = liveFeedGroupRef.current;
    if (!lg) return;
    lg.clearLayers();

    for (const tr of liveTrackers) {
      // Strict off-duty privacy: never plot offline users on the map!
      if (!tr.isLive) continue;
      // Skip own remote echo if this exact device is actively drawing its own local gpsPoints
      if (tr.isSelf && gpsRecording) continue;
      if (tr.lat === null || tr.lng === null) continue;

      const isSelected = selectedOnlineUserId === tr.userId;
      const isOnlineNow = Boolean(tr.isLive || tr.isOnline);
      const trailColor = isSelected ? '#ec4899' : tr.isSelf ? '#06b6d4' : '#10b981';

      if (tr.trailPoints && tr.trailPoints.length >= 2) {
        L.polyline(
          tr.trailPoints.map((p) => [p.lat, p.lng] as [number, number]),
          {
            color: trailColor,
            weight: isSelected ? 5.5 : 4,
            opacity: isOnlineNow ? 0.92 : 0.55,
            dashArray: isOnlineNow ? undefined : '6 6',
          }
        )
          .on('click', () => setSelectedOnlineUserId(tr.userId))
          .addTo(lg);
      }

      // Pulsing outer halo ring for online users on the map
      if (isOnlineNow || isSelected) {
        L.circleMarker([tr.lat, tr.lng], {
          radius: isSelected ? 20 : 16,
          color: trailColor,
          weight: isSelected ? 2.5 : 1.5,
          fillColor: trailColor,
          fillOpacity: isSelected ? 0.25 : 0.16,
          interactive: false,
        }).addTo(lg);
      }

      L.circleMarker([tr.lat, tr.lng], {
        radius: isSelected ? 11 : 9,
        color: '#ffffff',
        weight: 3,
        fillColor: trailColor,
        fillOpacity: 1,
      })
        .bindTooltip(
          `${isOnlineNow ? '● ' : ''}${tr.isSelf ? 'My Phone' : tr.displayName} · ${tr.speedKmh} km/h${tr.compass ? ` ${tr.compass}` : ''}${tr.lsd ? ` · ${tr.lsd}` : ''}`,
          {
            permanent: isOnlineNow || isSelected,
            direction: 'top',
            offset: [0, -13],
            className: 'text-[10px] font-extrabold',
          }
        )
        .on('click', () => {
          setSelectedOnlineUserId(tr.userId);
        })
        .addTo(lg);

      for (const pin of tr.pins || []) {
        const photoHtml = pin.photoData
          ? `<img src="${pin.photoData}" alt="Field photo" style="width:100%;max-height:130px;object-fit:cover;border-radius:8px;margin-bottom:5px;display:block" />`
          : '';
        L.circleMarker([pin.lat, pin.lng], {
          radius: 6,
          color: '#ffffff',
          weight: 2,
          fillColor: '#f59e0b',
          fillOpacity: 1,
        })
          .bindPopup(
            `<div style="min-width:200px;padding:10px;font-size:12px">
              <div style="font-weight:800;margin-bottom:4px">${pin.note}</div>
              ${photoHtml}
              ${pin.lsd ? `<div style="font-family:monospace;color:#0284c7;font-weight:700">${pin.lsd}</div>` : ''}
              <div style="font-size:10px;color:#64748b">${tr.displayName}</div>
            </div>`,
            { className: 'geocenter-popup' }
          )
          .addTo(lg);
      }
    }
  }, [liveTrackers, gpsRecording, selectedOnlineUserId]);

  // Interactive GPS Trail / Line Editor handlers
  const startEditingLineLayer = (ds: ParsedDataset, featureIdx = 0) => {
    const feat = ds.geojson?.features?.[featureIdx];
    if (!feat?.geometry) return;
    let rawCoords: number[][] = [];
    if (feat.geometry.type === 'LineString') {
      rawCoords = feat.geometry.coordinates as number[][];
    } else if (feat.geometry.type === 'MultiLineString') {
      rawCoords = ((feat.geometry.coordinates as number[][][]) || [])[0] || [];
    }
    if (rawCoords.length < 2) {
      notify('This layer does not have an editable line.');
      return;
    }
    const latLngs: [number, number][] = rawCoords.map((c) => [Number(c[1]), Number(c[0])]);
    setEditingLine({
      datasetId: ds.id,
      featureIdx,
      layerName: ds.name,
      mode: 'move',
      trimStartIdx: null,
      coords: latLngs,
      history: [],
    });
    setSelectedFeature(null);
    setSidebarOpen(false);
    notify(`Editing "${ds.name}" — drag points, remove bad portions, or add new segments.`);
  };

  const handleCleanGpsSpikes = () => {
    setEditingLine((prev) => {
      if (!prev || prev.coords.length < 4) return prev;
      const cleaned: [number, number][] = [prev.coords[0]];
      let removed = 0;
      for (let i = 1; i < prev.coords.length - 1; i++) {
        const a = L.latLng(cleaned[cleaned.length - 1][0], cleaned[cleaned.length - 1][1]);
        const b = L.latLng(prev.coords[i][0], prev.coords[i][1]);
        const c = L.latLng(prev.coords[i + 1][0], prev.coords[i + 1][1]);
        const direct = a.distanceTo(c);
        const detour = a.distanceTo(b) + b.distanceTo(c);
        if (detour > Math.max(40, direct * 2.4)) {
          removed++;
          continue;
        }
        cleaned.push(prev.coords[i]);
      }
      cleaned.push(prev.coords[prev.coords.length - 1]);
      notify(removed > 0 ? `Removed ${removed} bad GPS spike(s).` : 'No major GPS spikes detected.');
      if (removed === 0) return prev;
      return {
        ...prev,
        history: [...prev.history.slice(-15), prev.coords],
        coords: cleaned,
      };
    });
  };

  const handleSaveEditedLine = () => {
    if (!editingLine || editingLine.coords.length < 2) {
      notify('A line needs at least 2 points.');
      return;
    }
    const newGeoCoords = editingLine.coords.map(([lat, lng]) => [lng, lat]);
    const distM = polylineLengthMeters(editingLine.coords.map(([lat, lng]) => L.latLng(lat, lng)));
    let updatedDs: ParsedDataset | null = null;

    skipNextAutoFitRef.current = true;
    setDatasets((prev) =>
      prev.map((ds) => {
        if (ds.id !== editingLine.datasetId || !ds.geojson) return ds;
        const nextFeatures = ds.geojson.features.map((f, idx) => {
          if (idx !== editingLine.featureIdx) return f;
          return {
            ...f,
            geometry: { type: 'LineString', coordinates: newGeoCoords },
            properties: {
              ...(f.properties || {}),
              Distance: formatDistance(distM),
              Points: newGeoCoords.length,
              Edited_At: new Date().toLocaleString(),
            },
          };
        });
        const nextFc = { ...ds.geojson, features: nextFeatures };
        updatedDs = {
          ...ds,
          geojson: nextFc,
          bbox: computeBbox(nextFc),
        };
        return updatedDs;
      })
    );

    if (isAuthenticated && updatedDs) {
      fetch('/api/v1/datasets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updatedDs),
      }).catch(() => { });
    }

    notify(`Saved edited line "${editingLine.layerName}" (${formatDistance(distM)}).`);
    setEditingLine(null);
  };

  // Render interactive editable line, draggable vertex handles, midpoint + handles & map click to add
  useEffect(() => {
    const eg = editLineGroupRef.current;
    const map = mapRef.current;
    if (!eg || !map) return;
    eg.clearLayers();
    if (!editingLine) return;

    // Highlighted editable trail
    L.polyline(editingLine.coords, {
      color: '#ec4899',
      weight: 5,
      opacity: 0.95,
    }).addTo(eg);

    // Vertex handles (step if very long trail so UI stays fast)
    const step = editingLine.coords.length > 120 ? Math.ceil(editingLine.coords.length / 120) : 1;
    for (let i = 0; i < editingLine.coords.length; i += step) {
      const idx = i;
      const [lat, lng] = editingLine.coords[idx];
      const isTrimStart = editingLine.trimStartIdx === idx;
      const bg =
        editingLine.mode === 'delete'
          ? '#ef4444'
          : editingLine.mode === 'trim'
            ? isTrimStart
              ? '#f59e0b'
              : '#ec4899'
            : '#0284c7';
      const icon = L.divIcon({
        className: 'bg-transparent border-0',
        html: `<div style="width:14px;height:14px;border-radius:9999px;background:${bg};border:2.5px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,0.45);cursor:${editingLine.mode === 'move' ? 'grab' : 'pointer'}"></div>`,
        iconSize: [14, 14],
        iconAnchor: [7, 7],
      });
      const marker = L.marker([lat, lng], {
        icon,
        draggable: editingLine.mode === 'move',
      });

      if (editingLine.mode === 'move') {
        marker.on('dragend', () => {
          const p = marker.getLatLng();
          setEditingLine((prev) => {
            if (!prev) return null;
            const nextCoords = [...prev.coords];
            nextCoords[idx] = [p.lat, p.lng];
            return {
              ...prev,
              history: [...prev.history.slice(-15), prev.coords],
              coords: nextCoords,
            };
          });
        });
      } else if (editingLine.mode === 'delete') {
        marker.on('click', () => {
          setEditingLine((prev) => {
            if (!prev || prev.coords.length <= 2) {
              notify('Keep at least 2 points in the line.');
              return prev;
            }
            return {
              ...prev,
              history: [...prev.history.slice(-15), prev.coords],
              coords: prev.coords.filter((_, k) => k !== idx),
            };
          });
        });
      } else if (editingLine.mode === 'trim') {
        marker.on('click', () => {
          setEditingLine((prev) => {
            if (!prev) return null;
            if (prev.trimStartIdx === null) {
              notify('Now click the END vertex of the bad portion to cut it out.');
              return { ...prev, trimStartIdx: idx };
            }
            const a = Math.min(prev.trimStartIdx, idx);
            const b = Math.max(prev.trimStartIdx, idx);
            const nextCoords = prev.coords.filter((_, k) => k < a || k > b);
            if (nextCoords.length < 2) {
              notify('Cannot remove the entire line — leave at least 2 points.');
              return { ...prev, trimStartIdx: null };
            }
            notify(`Removed ${b - a + 1} points from the trail.`);
            return {
              ...prev,
              trimStartIdx: null,
              history: [...prev.history.slice(-15), prev.coords],
              coords: nextCoords,
            };
          });
        });
      }

      marker.addTo(eg);

      // Midpoint '+' handle to insert a new vertex in the middle of the trail (in move/add mode)
      if (
        (editingLine.mode === 'move' || editingLine.mode === 'add') &&
        idx + step < editingLine.coords.length &&
        editingLine.coords.length <= 80
      ) {
        const [lat2, lng2] = editingLine.coords[idx + 1];
        const midIcon = L.divIcon({
          className: 'bg-transparent border-0',
          html: `<div style="width:12px;height:12px;border-radius:9999px;background:rgba(16,185,129,0.9);color:#fff;font-size:10px;line-height:11px;text-align:center;font-weight:900;border:1.5px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,0.35);cursor:pointer">+</div>`,
          iconSize: [12, 12],
          iconAnchor: [6, 6],
        });
        L.marker([(lat + lat2) / 2, (lng + lng2) / 2], { icon: midIcon })
          .on('click', () => {
            setEditingLine((prev) => {
              if (!prev) return null;
              const nextCoords = [...prev.coords];
              nextCoords.splice(idx + 1, 0, [(lat + lat2) / 2, (lng + lng2) / 2]);
              return {
                ...prev,
                history: [...prev.history.slice(-15), prev.coords],
                coords: nextCoords,
              };
            });
          })
          .addTo(eg);
      }
    }

    // In 'add' mode, clicking anywhere on map appends a new point to the end of the trail
    const onMapClickAdd = (e: L.LeafletMouseEvent) => {
      if (editingLine.mode !== 'add') return;
      setEditingLine((prev) => {
        if (!prev) return null;
        return {
          ...prev,
          history: [...prev.history.slice(-15), prev.coords],
          coords: [...prev.coords, [e.latlng.lat, e.latlng.lng]],
        };
      });
    };

    if (editingLine.mode === 'add') {
      map.getContainer().style.cursor = 'crosshair';
      map.on('click', onMapClickAdd);
    }

    return () => {
      map.off('click', onMapClickAdd);
      if (editingLine.mode === 'add') map.getContainer().style.cursor = '';
    };
  }, [editingLine]);

  // Render Live GPS Breadcrumb Track & Field Pins onto map
  useEffect(() => {
    const gg = gpsGroupRef.current;
    if (!gg) return;
    gg.clearLayers();

    if (gpsPoints.length >= 2) {
      L.polyline(
        gpsPoints.map((p) => [p.lat, p.lng] as [number, number]),
        { color: '#06b6d4', weight: 4.5, opacity: 0.92 }
      ).addTo(gg);
    }
    if (gpsPoints.length > 0) {
      const cur = gpsPoints[gpsPoints.length - 1];
      const liveLsdText = gpsLastLsd || cur.lsd || '';
      const modeTag = isOnline ? 'LIVE GPS' : 'OFFLINE GPS';
      const tooltipParts = [
        modeTag,
        gpsSpeedKmh > 0 ? `${gpsSpeedKmh} km/h` : '',
        gpsCompass || '',
        liveLsdText,
      ].filter(Boolean);

      // Soft accuracy halo ring around live user position on the main map
      L.circleMarker([cur.lat, cur.lng], {
        radius: 16,
        color: isOnline ? '#06b6d4' : '#f59e0b',
        weight: 1.5,
        fillColor: isOnline ? '#06b6d4' : '#f59e0b',
        fillOpacity: 0.18,
        interactive: false,
      }).addTo(gg);

      const userNav = buildNavLinks(cur.lat, cur.lng);
      L.circleMarker([cur.lat, cur.lng], {
        radius: 8,
        color: '#ffffff',
        weight: 3,
        fillColor: isOnline ? '#0284c7' : '#d97706',
        fillOpacity: 1,
      })
        .bindTooltip(tooltipParts.join(' · '), {
          permanent: gpsRecording,
          direction: 'top',
          offset: [0, -12],
          className: 'text-[10px] font-extrabold',
        })
        .bindPopup(
          `<div class="gc-popup">
            <div class="gc-popup-head">
              <div class="gc-popup-title">
                <span class="gc-popup-dot" style="background:${isOnline ? '#22c55e' : '#f59e0b'}"></span>
                <span>Your Live GPS (${isOnline ? 'Online' : 'Offline Satellite'})</span>
              </div>
              <div class="gc-popup-sub">${gpsPoints.length} track pts · ${gpsNotes.length} field pins</div>
            </div>
            <div class="gc-popup-body">
              <div class="gc-popup-row"><span class="gc-popup-k">Speed</span><span class="gc-popup-v">${gpsSpeedKmh} km/h${gpsSpeedLimit?.kmh ? ` (Max ${gpsSpeedLimit.kmh})` : ''}</span></div>
              <div class="gc-popup-row"><span class="gc-popup-k">Direction</span><span class="gc-popup-v">${gpsCompass || '—'}${gpsHeadingDeg !== null ? ` (${gpsHeadingDeg}°)` : ''}</span></div>
              ${liveLsdText ? `<div class="gc-popup-row"><span class="gc-popup-k">LSD</span><span class="gc-popup-v gc-popup-lsd">${liveLsdText}</span></div>` : ''}
              <div class="gc-popup-row"><span class="gc-popup-k">Coordinates</span><span class="gc-popup-v">${cur.lat.toFixed(6)}, ${cur.lng.toFixed(6)}</span></div>
              <div class="gc-popup-nav">
                <span>NAVIGATE</span>
                <a href="${userNav.google}" target="_blank" rel="noopener noreferrer">Google ↗</a>
                <a href="${userNav.apple}" target="_blank" rel="noopener noreferrer">Apple ↗</a>
                <a href="${userNav.waze}" target="_blank" rel="noopener noreferrer">Waze ↗</a>
              </div>
            </div>
          </div>`
        )
        .addTo(gg);
    }

    for (const pin of gpsNotes) {
      const nav = buildNavLinks(pin.lat, pin.lng);
      const photoHtml = pin.photoData
        ? `<img src="${pin.photoData}" alt="Field photo" style="width:100%;max-width:220px;max-height:140px;object-fit:cover;border-radius:8px;margin-bottom:6px;display:block" />`
        : '';
      L.circleMarker([pin.lat, pin.lng], {
        radius: 7,
        color: '#ffffff',
        weight: 2,
        fillColor: '#f59e0b',
        fillOpacity: 1,
      })
        .bindPopup(
          `<div style="font-size:12px;max-width:230px">
            <div style="font-weight:800;color:#0f172a;margin-bottom:4px">${pin.note}</div>
            ${photoHtml}
            ${pin.lsd ? `<div style="font-family:monospace;font-weight:700;color:#0284c7">${pin.lsd}</div>` : ''}
            <div style="font-family:monospace;font-size:10px;color:#64748b">${pin.lat.toFixed(6)}, ${pin.lng.toFixed(6)}</div>
            <div style="margin-top:5px;padding-top:5px;border-top:1px solid #e2e8f0;display:flex;gap:6px;font-size:11px;font-weight:700">
              <a href="${nav.google}" target="_blank" rel="noopener noreferrer" style="color:#0284c7">Google ↗</a>
              <a href="${nav.apple}" target="_blank" rel="noopener noreferrer" style="color:#0284c7">Apple ↗</a>
              <a href="${nav.waze}" target="_blank" rel="noopener noreferrer" style="color:#0284c7">Waze ↗</a>
            </div>
          </div>`
        )
        .addTo(gg);
    }
  }, [gpsPoints, gpsNotes, gpsRecording, gpsSpeedKmh, gpsCompass, gpsHeadingDeg, gpsLastLsd, gpsSpeedLimit, isOnline]);

  // Render Measure & Draw overlay
  useEffect(() => {
    const dg = drawGroupRef.current;
    if (!dg) return;
    dg.clearLayers();

    // Render finalized drawn features with permanent name/distance/area labels on the map
    for (const f of drawnFeatures) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      L.geoJSON(f as any, {
        style: { color: '#16a34a', weight: 3, fillColor: '#22c55e', fillOpacity: 0.25 },
        pointToLayer: (_ft, latlng) =>
          L.circleMarker(latlng, {
            radius: 7,
            color: '#fff',
            weight: 2,
            fillColor: '#16a34a',
            fillOpacity: 1,
          }),
        onEachFeature: (ft, lyr) => {
          const props = ft.properties || {};
          const rows = Object.entries(props)
            .map(([k, v]) => `<div><strong>${k}:</strong> ${v}</div>`)
            .join('');
          lyr.bindPopup(`<div style="font-size:12px">${rows}</div>`);

          const badgeParts = [
            props.name ? String(props.name) : '',
            props.length ? String(props.length) : '',
            props.area ? String(props.area) : '',
          ].filter(Boolean);
          if (badgeParts.length > 0) {
            lyr.bindTooltip(badgeParts.join(' · '), {
              permanent: true,
              direction: 'top',
              offset: [0, -6],
              className: 'text-[11px] font-semibold',
            });
          }
        },
      }).addTo(dg);
    }

    // Render active draft sketch
    if (draftPts.length > 0) {
      for (const pt of draftPts) {
        L.circleMarker(pt, {
          radius: 5,
          color: '#0284c7',
          weight: 2,
          fillColor: '#ffffff',
          fillOpacity: 1,
        }).addTo(dg);
      }
      if (drawTool === 'line' && draftPts.length >= 2) {
        L.polyline(draftPts, { color: '#0284c7', weight: 3, dashArray: '6, 6' }).addTo(dg);
      } else if (drawTool === 'polygon' && draftPts.length >= 2) {
        L.polygon(draftPts, {
          color: '#0284c7',
          weight: 2.5,
          dashArray: '6, 6',
          fillColor: '#38bdf8',
          fillOpacity: 0.2,
        }).addTo(dg);
      }
    }
  }, [drawnFeatures, draftPts, drawTool]);

  // Render exact official Section / Quarter / LSD GeoJSON polygons when an LSD is looked up
  useEffect(() => {
    const map = mapRef.current;
    const lg = lsdGroupRef.current;
    if (!map || !lg) return;
    lg.clearLayers();
    if (!activeLsd) return;

    const {
      sectionBox: sb,
      quarterBox: qb,
      lsdBox: lb,
      sectionGeometry,
      quarterGeometry,
      lsdGeometry,
      parsed,
      quarterCode,
    } = activeLsd;

    const isDarkMap = basemap === 'satellite';
    const lsdColor = isDarkMap ? '#38bdf8' : '#0284c7';

    // Render ONLY the exact target blue polygon (LSD when available, otherwise Quarter or Section) — no white outer outline
    const lGeom = lsdGeometry ?? (lb ? { type: 'Polygon', coordinates: boxToPolygonCoords(lb) } : null);
    const qGeom = quarterGeometry ?? (qb ? { type: 'Polygon', coordinates: boxToPolygonCoords(qb) } : null);
    const secGeom = sectionGeometry ?? { type: 'Polygon', coordinates: boxToPolygonCoords(sb) };

    if (lGeom) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      L.geoJSON(lGeom as any, {
        style: { color: lsdColor, weight: 2.5, fillColor: '#38bdf8', fillOpacity: 0.28 },
      })
        .bindTooltip(`LSD ${parsed.lsd} · ${parsed.normalized}`, {
          permanent: true,
          direction: 'bottom',
          offset: [0, 8],
          className: 'text-[11px] font-extrabold',
        })
        .addTo(lg);
    } else if (qGeom && parsed.quarter) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      L.geoJSON(qGeom as any, {
        style: { color: lsdColor, weight: 2.5, fillColor: '#38bdf8', fillOpacity: 0.24 },
      })
        .bindTooltip(`${quarterCode} · ${parsed.normalized}`, {
          permanent: true,
          direction: 'bottom',
          offset: [0, 8],
          className: 'text-[11px] font-extrabold',
        })
        .addTo(lg);
    } else {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      L.geoJSON(secGeom as any, {
        style: { color: lsdColor, weight: 2.5, fillColor: '#38bdf8', fillOpacity: 0.2 },
      })
        .bindTooltip(`SEC ${parsed.section} · TWP ${parsed.township}`, {
          permanent: true,
          direction: 'bottom',
          offset: [0, 8],
          className: 'text-[11px] font-extrabold',
        })
        .addTo(lg);
    }
  }, [activeLsd, basemap]);

  const handleQuickLsdAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = lsdInput.trim();
    if (!raw || !mapRef.current) return;

    let res: LsdResult | null = null;
    const gpsMatch = raw.match(/^\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (gpsMatch) {
      const lat = Number(gpsMatch[1]);
      const lng = Number(gpsMatch[2]);
      res = await reverseLsdExact(lat, lng);
      if (!res) {
        mapRef.current.setView([lat, lng], 14);
        notify(`Jumped to GPS ${lat.toFixed(5)}, ${lng.toFixed(5)}`);
        return;
      }
    } else {
      res = await lookupLsdExact(raw);
      if (!res) {
        notify('Invalid LSD or GPS format. Example: 13-19-38-27-W4 or 52.286, -113.858');
        return;
      }
    }

    const ok = await spendCredits(
      LSD_MAP_LOOKUP_COST,
      `Map LSD Lookup (${res.parsed.normalized})`
    );
    if (!ok) return;

    setActiveLsd(res);
    recordSavedLocation(res);
    const focusBox = res.lsdBox ?? res.quarterBox ?? res.sectionBox;
    mapRef.current.fitBounds(
      [
        [focusBox.south, focusBox.west],
        [focusBox.north, focusBox.east],
      ],
      { padding: [60, 60], maxZoom: 16 }
    );
    notify(
      `Saved "${res.parsed.normalized}" to Saved Locations (${res.source || 'DLS'} · ${LSD_MAP_LOOKUP_COST.toFixed(2)} cr).`
    );
  };

  const handleLoadEnergyAround = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!energyIncludeWells && !energyIncludePipes) {
      notify('Select Wells, Pipelines, or both.');
      return;
    }

    const raw = energyAnchor.trim() || activeLsd?.parsed.normalized || '';
    const params = new URLSearchParams({
      province: energyProvince,
      radiusKm: String(energyRadiusKm),
      includeWells: String(energyIncludeWells),
      includePipelines: String(energyIncludePipes),
    });
    if (energyCompany.trim()) params.set('company', energyCompany.trim());
    if (energySubstance.trim()) params.set('substance', energySubstance.trim());
    if (energyStatus.trim()) params.set('status', energyStatus.trim());

    if (raw) {
      const gpsMatch = raw.match(/^\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*$/);
      if (gpsMatch) {
        params.set('lat', gpsMatch[1]);
        params.set('lng', gpsMatch[2]);
      } else {
        params.set('lsd', raw);
      }
    } else if (mapRef.current) {
      const c = mapRef.current.getCenter();
      params.set('lat', c.lat.toFixed(6));
      params.set('lng', c.lng.toFixed(6));
    }

    // Pre-check balance without charging until results are actually found
    if (account.balance < ENERGY_SEARCH_COST) {
      openPricing();
      return;
    }

    setEnergyBusy(true);
    try {
      const resp = await fetch(`/api/v1/energy/search?${params.toString()}`);
      const data = await resp.json();
      if (!resp.ok) {
        notify(data.error || 'Could not load wells/pipelines.');
        return;
      }

      const added: ParsedDataset[] = [];
      const newStyles: Record<string, LayerStyle> = {};
      const label = data.anchor?.label || 'Area';
      const provTag = data.province || 'AB';

      if (data.pipelines?.features?.length > 0) {
        const pipeId = `energy-pipes-${Date.now()}`;
        const pipeDs: ParsedDataset = {
          id: pipeId,
          name: `${provTag} Pipelines (${label} · ${energyRadiusKm}km)`,
          sourceFormat: `${provTag} Pipelines`,
          dataType: 'vector',
          detectedCrs: 'EPSG:4326',
          geojson: data.pipelines,
          featureCount: data.pipelines.features.length,
          geometryTypes: ['LineString'],
          columns: ['Company', 'licence_no', 'substance', 'status'],
          bbox: computeBbox(data.pipelines),
          warnings: [],
        };
        added.push(pipeDs);
        newStyles[pipeId] = { color: '#ea580c', weight: 3, pointIcon: 'circle' };
      }

      if (data.wells?.features?.length > 0) {
        const wellId = `energy-wells-${Date.now() + 1}`;
        const wellDs: ParsedDataset = {
          id: wellId,
          name: `${provTag} Wells (${label} · ${energyRadiusKm}km)`,
          sourceFormat: `${provTag} Wells`,
          dataType: 'vector',
          detectedCrs: 'EPSG:4326',
          geojson: data.wells,
          featureCount: data.wells.features.length,
          geometryTypes: ['Point'],
          columns: ['Company', 'Surface_Location', 'Well_Type', 'Well_Category'],
          bbox: computeBbox(data.wells),
          warnings: [],
        };
        added.push(wellDs);
        newStyles[wellId] = { color: '#dc2626', weight: 2, pointIcon: 'circle' };
      }

      if (added.length === 0) {
        notify(`No wells or pipelines found within ${energyRadiusKm} km of ${label} — 0 credits charged.`);
      } else {
        const charged = await spendCredits(
          ENERGY_SEARCH_COST,
          `Wells & Pipelines (${energyRadiusKm} km around ${raw || 'map center'})`
        );
        if (!charged) return;
        setDatasets((prev) => [...prev, ...added]);
        setLayerStyles((prev) => ({ ...prev, ...newStyles }));
        setSelectedTableId(added[0].id);
        if (mapRef.current && data.anchor) {
          mapRef.current.setView([data.anchor.lat, data.anchor.lng], energyRadiusKm <= 2 ? 14 : 12);
        }
        notify(`Loaded ${data.wellsCount} wells & ${data.pipelinesCount} pipelines around ${label}.`);
        setEnergyOpen(false);
      }
    } catch {
      notify('Failed to query Wells & Pipelines service.');
    } finally {
      setEnergyBusy(false);
    }
  };

  const handleLoadCellTowers = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = cellAnchor.trim() || activeLsd?.parsed.normalized || '';
    const params = new URLSearchParams({ radiusKm: String(cellRadiusKm) });
    if (cellOperator.trim()) params.set('operator', cellOperator.trim());

    if (raw) {
      const gpsMatch = raw.match(/^\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*$/);
      if (gpsMatch) {
        params.set('lat', gpsMatch[1]);
        params.set('lng', gpsMatch[2]);
      } else {
        params.set('lsd', raw);
      }
    } else if (mapRef.current) {
      const c = mapRef.current.getCenter();
      params.set('lat', c.lat.toFixed(6));
      params.set('lng', c.lng.toFixed(6));
    }

    setCellBusy(true);
    try {
      const resp = await fetch(`/api/v1/infra/cell-towers?${params.toString()}`);
      const data = await resp.json();
      if (!resp.ok) {
        notify(data.error || 'Could not load cell towers.');
        return;
      }
      if (!data.towers?.features?.length) {
        notify(`No cell towers found within ${cellRadiusKm} km of ${data.anchor?.label || 'that area'}.`);
        return;
      }
      const id = `cell-towers-${Date.now()}`;
      const ds: ParsedDataset = {
        id,
        name: `Cell Towers (${data.anchor?.label || 'Area'} · ${cellRadiusKm}km)`,
        sourceFormat: 'Cell Towers',
        dataType: 'vector',
        detectedCrs: 'EPSG:4326',
        geojson: data.towers,
        featureCount: data.towers.features.length,
        geometryTypes: ['Point'],
        columns: ['Name', 'Operator', 'Tower_Type', 'Technology', 'Height', 'Latitude', 'Longitude', 'Source'],
        bbox: computeBbox(data.towers),
        warnings: [],
      };
      setDatasets((prev) => [...prev, ds]);
      setLayerStyles((prev) => ({
        ...prev,
        [id]: { color: '#7c3aed', weight: 2, pointIcon: 'pin' },
      }));
      setSelectedTableId(id);
      if (mapRef.current && data.anchor) {
        mapRef.current.setView([data.anchor.lat, data.anchor.lng], cellRadiusKm <= 5 ? 13 : 11);
      }
      notify(`Loaded ${data.count} cell towers around ${data.anchor?.label || 'area'}.`);
      setCellOpen(false);
    } catch {
      notify('Failed to query cell tower data.');
    } finally {
      setCellBusy(false);
    }
  };

  const handleLoadLiveShips = async (silentRefresh = false) => {
    setShipsBusy(true);
    try {
      const params = new URLSearchParams();
      if (shipSearch.trim()) params.set('q', shipSearch.trim());
      if (shipTypeFilter) params.set('shipType', shipTypeFilter);

      const resp = await fetch(`/api/v1/marine/ships?${params.toString()}`);
      const data = await resp.json();
      if (!resp.ok) {
        if (!silentRefresh) notify(data.error || 'Could not load live ships.');
        return;
      }
      if (!data.ships?.features?.length) {
        if (!silentRefresh) notify('No live AIS ships matched your filter right now.');
        return;
      }

      // Record live movement trail per MMSI so moving ships draw real breadcrumb paths over time
      shipsFetchedAtRef.current = Date.now();
      const trails = shipTrailsRef.current;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const f of data.ships.features as any[]) {
        const mmsi = String(f.properties?.MMSI || '');
        const coords = f.geometry?.coordinates;
        if (!mmsi || !Array.isArray(coords) || coords.length < 2) continue;
        const pt: [number, number] = [Number(coords[1]), Number(coords[0])];
        const prev = trails.get(mmsi) || [];
        const last = prev[prev.length - 1];
        if (!last || Math.abs(last[0] - pt[0]) > 0.0001 || Math.abs(last[1] - pt[1]) > 0.0001) {
          trails.set(mmsi, [...prev.slice(-39), pt]);
        }
      }

      const layerId = 'live-ais-ships';
      const ds: ParsedDataset = {
        id: layerId,
        name: `Live AIS Ships (${data.count} active)`,
        sourceFormat: 'Live AIS Ships',
        dataType: 'vector',
        detectedCrs: 'EPSG:4326',
        geojson: data.ships,
        featureCount: data.ships.features.length,
        geometryTypes: ['Point'],
        columns: [
          'Name',
          'MMSI',
          'Ship_Type',
          'Speed_kn',
          'Course_deg',
          'Heading_deg',
          'Nav_Status',
          'Destination',
          'Call_Sign',
          'IMO',
          'Updated',
        ],
        bbox: computeBbox(data.ships),
        warnings: [],
      };
      if (silentRefresh) skipNextAutoFitRef.current = true;
      setDatasets((prev) => {
        const without = prev.filter((x) => x.id !== layerId);
        return [...without, ds];
      });
      setLayerStyles((prev) => ({
        ...prev,
        [layerId]: { color: '#0284c7', weight: 2, pointIcon: 'circle' },
      }));
      setShipsLastUpdated(new Date().toLocaleTimeString());
      if (!silentRefresh) {
        setShipsAutoRefresh(true);
        setSelectedTableId(layerId);
        if (ds.bbox && mapRef.current) {
          mapRef.current.fitBounds(
            [
              [ds.bbox[1], ds.bbox[0]],
              [ds.bbox[3], ds.bbox[2]],
            ],
            { padding: [40, 40], maxZoom: 10 }
          );
        }
        notify(`Loaded ${data.count} real-time AIS ships (${data.totalLive} live vessels reporting).`);
      }
    } catch {
      if (!silentRefresh) notify('Failed to query real-time AIS ship feed.');
    } finally {
      setShipsBusy(false);
    }
  };

  // Auto-refresh live AIS ships every 15s when enabled
  useEffect(() => {
    if (!shipsAutoRefresh) return;
    const id = setInterval(() => {
      handleLoadLiveShips(true);
    }, 15000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shipsAutoRefresh, shipSearch, shipTypeFilter]);

  // Smooth real-time dead-reckoning animation (updates moving ships, heading rays & trails every 500ms)
  useEffect(() => {
    const hasShips = vectorDatasets.some((d) => d.sourceFormat === 'Live AIS Ships');
    if (!hasShips) return;
    const timer = setInterval(() => {
      const anims = liveShipsAnimRef.current;
      if (anims.length === 0) return;
      const elapsedHours = Math.min(0.05, Math.max(0, (Date.now() - shipsFetchedAtRef.current) / 3_600_000));
      for (const s of anims) {
        const movedKm = s.speedKn * 1.852 * elapsedHours;
        const nextPos = projectDestination(s.baseLat, s.baseLng, s.dirDeg, movedKm);
        s.marker.setLatLng(nextPos);
        if (s.aheadLine) {
          const aheadPt = projectDestination(nextPos[0], nextPos[1], s.dirDeg, s.projKm);
          s.aheadLine.setLatLngs([nextPos, aheadPt]);
        }
        if (s.trailLine) {
          s.trailLine.setLatLngs([...s.baseTrail, nextPos]);
        }
      }
    }, 500);
    return () => clearInterval(timer);
  }, [vectorDatasets]);

  // Render vector dataset layers
  useEffect(() => {
    const map = mapRef.current;
    const group = groupRef.current;
    if (!map || !group) return;
    group.clearLayers();
    liveShipsAnimRef.current = [];

    vectorDatasets.forEach((ds, idx) => {
      if (hiddenIds.has(ds.id) || !ds.geojson) return;
      const style: LayerStyle = layerStyles[ds.id] ?? {
        color: LAYER_COLORS[idx % LAYER_COLORS.length],
        weight: 3,
        pointIcon: 'pin',
      };
      const color = style.color;
      let wgs84 = ds.geojson;
      try {
        if (ds.detectedCrs && ds.detectedCrs !== 'EPSG:4326') {
          wgs84 = reprojectGeoJSON(ds.geojson, ds.detectedCrs, 'EPSG:4326');
        }
      } catch {
        // fallback
      }

      // Filter out hidden sub-layers inside a combined folder
      if (ds.combinedFrom && ds.combinedFrom.length > 0) {
        wgs84 = {
          ...wgs84,
          features: wgs84.features.filter(
            (f) => !hiddenSubLayers.has(`${ds.id}::${String(f.properties?.layer ?? '')}`)
          ),
        };
      }

      const isElevLayer =
        ds.sourceFormat === 'Elevation Point' || ds.sourceFormat === 'Elevation Points';
      const isShipLayer = ds.sourceFormat === 'Live AIS Ships';

      // Track polylines by MMSI so the 500ms real-time animation loop updates them seamlessly with each ship marker
      const shipLinesByMmsi = new Map<
        string,
        { aheadLine?: L.Polyline; trailLine?: L.Polyline; baseTrail: [number, number][]; projKm: number }
      >();

      // For Live AIS Ships, draw each vessel's recorded movement trail + 15-min projected heading vector
      if (isShipLayer) {
        for (const f of wgs84.features) {
          if (f.geometry?.type !== 'Point') continue;
          const coords = f.geometry.coordinates as number[];
          if (!Array.isArray(coords) || coords.length < 2) continue;
          const [lng, lat] = coords;
          const p = f.properties || {};
          const mmsi = String(p.MMSI || '');
          const speedKn = Number(p.Speed_kn || 0);
          const courseDeg = Number(p.Course_deg);
          const headingDeg = Number(p.Heading_deg);
          const dirDeg = Number.isFinite(courseDeg)
            ? courseDeg
            : Number.isFinite(headingDeg)
              ? headingDeg
              : 0;
          const shipColor = shipTypeColor(String(p.Ship_Type || ''));

          let trailLine: L.Polyline | undefined;
          let aheadLine: L.Polyline | undefined;
          let baseTrail: [number, number][] = [];
          const projKm = Math.min(12, Math.max(0.6, speedKn * 1.852 * 0.25));

          // 1. Recorded real-time breadcrumb track (if >= 2 positions recorded)
          const trail = shipTrailsRef.current.get(mmsi);
          if (trail && trail.length >= 2) {
            baseTrail = trail;
            trailLine = L.polyline(trail, {
              color: shipColor,
              weight: 2.5,
              opacity: 0.85,
            }).addTo(group);
          } else if (speedKn > 0.3) {
            // Subtle trailing wake behind stern on initial load
            const wakeKm = Math.min(4, Math.max(0.4, speedKn * 1.852 * 0.08));
            const sternPt = projectDestination(lat, lng, (dirDeg + 180) % 360, wakeKm);
            baseTrail = [sternPt, [lat, lng]];
            trailLine = L.polyline(baseTrail, {
              color: shipColor,
              weight: 2,
              opacity: 0.5,
            }).addTo(group);
          }

          // 2. Projected 15-minute heading path ahead of moving ships (dashed)
          if (speedKn > 0.3) {
            const aheadPt = projectDestination(lat, lng, dirDeg, projKm);
            aheadLine = L.polyline([[lat, lng], aheadPt], {
              color: shipColor,
              weight: 2,
              opacity: 0.75,
              dashArray: '5, 5',
            }).addTo(group);
          }

          if (mmsi) {
            shipLinesByMmsi.set(mmsi, { aheadLine, trailLine, baseTrail, projKm });
          }
        }
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const layer = L.geoJSON(wgs84 as any, {
        style: { color, weight: style.weight, fillColor: color, fillOpacity: 0.2 },
        pointToLayer: (feature, latlng) => {
          if (isShipLayer) {
            const p = feature?.properties || {};
            const mmsi = String(p.MMSI || '');
            const speedKn = Number(p.Speed_kn || 0);
            const hdg = Number(p.Heading_deg);
            const cog = Number(p.Course_deg);
            const dir = Number.isFinite(cog) ? cog : Number.isFinite(hdg) ? hdg : 0;
            const iconDir = Number.isFinite(hdg) ? hdg : dir;
            const shipColor = shipTypeColor(String(p.Ship_Type || ''));
            const marker = L.marker(latlng, {
              icon: createShipHeadingIcon(iconDir, shipColor, speedKn > 0.3),
              zIndexOffset: speedKn > 0.3 ? 600 : 300,
            });
            if (speedKn > 0.3) {
              const lines = shipLinesByMmsi.get(mmsi);
              liveShipsAnimRef.current.push({
                baseLat: latlng.lat,
                baseLng: latlng.lng,
                speedKn,
                dirDeg: dir,
                projKm: lines?.projKm ?? 1,
                baseTrail: lines?.baseTrail ?? [[latlng.lat, latlng.lng]],
                marker,
                aheadLine: lines?.aheadLine,
                trailLine: lines?.trailLine,
              });
            }
            return marker;
          }
          return L.marker(latlng, {
            icon: createLeafletPointIcon(style.pointIcon, isElevLayer ? '#ea580c' : color),
            zIndexOffset: isElevLayer ? 1000 : 0,
          });
        },
        onEachFeature: (feature, lyr) => {
          const props = feature.properties || {};
          const isLiveCamImg = (u: unknown) =>
            typeof u === 'string' &&
            (u.includes('/map/Cctv/') || /\.(jpe?g|png|webp)(\?|$)/i.test(u));
          const photoSrc =
            typeof props.Photo_Data === 'string' && props.Photo_Data.startsWith('data:image/')
              ? props.Photo_Data
              : isLiveCamImg(props.Live_Camera)
                ? String(props.Live_Camera)
                : '';

          // Deduplicate case-insensitive keys (e.g. name + Name) so popups stay crisp and clean
          const seenKeys = new Set<string>();
          const entries: [string, unknown][] = [];
          for (const [k, v] of Object.entries(props)) {
            if (k === 'Photo_Data') continue;
            const kl = k.toLowerCase();
            if (seenKeys.has(kl)) continue;
            seenKeys.add(kl);
            entries.push([k, v]);
          }

          // Determine feature coordinates for one-tap Drive links inside popup
          let pLat: number | null = null;
          let pLng: number | null = null;
          const geom = (feature as unknown as GeoFeature)?.geometry;
          if (geom?.type === 'Point' && Array.isArray(geom.coordinates) && geom.coordinates.length >= 2) {
            pLng = Number(geom.coordinates[0]);
            pLat = Number(geom.coordinates[1]);
          } else if (geom?.type === 'LineString' && Array.isArray(geom.coordinates) && geom.coordinates[0]) {
            pLng = Number(geom.coordinates[0][0]);
            pLat = Number(geom.coordinates[0][1]);
          }
          const featTitle = String(
            props.Name || props.name || props.Company || props.Event || ds.name
          ).trim();

          if (entries.length > 0 || photoSrc) {
            const rows = entries
              .slice(0, 12)
              .map(([k, v], i) => {
                const str = String(v ?? '—');
                const valHtml =
                  str.startsWith('http://') || str.startsWith('https://')
                    ? `<span style="color:#0284c7;font-weight:700">Live view on map</span>`
                    : str;
                const bg = i % 2 === 0 ? '#ffffff' : '#f8fafc';
                const isLsdKey = k.toLowerCase() === 'lsd';
                return `<div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;padding:5px 12px;background:${bg};border-bottom:1px solid #f1f5f9">
                  <span style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:#64748b;flex-shrink:0;padding-top:1px">${k}</span>
                  <span style="font-size:11px;font-family:'JetBrains Mono',ui-monospace,monospace;font-weight:${isLsdKey ? '800' : '600'};color:${isLsdKey ? '#0284c7' : '#0f172a'};text-align:right;word-break:break-word">${valHtml}</span>
                </div>`;
              })
              .join('');

            const photoHtml = photoSrc
              ? `<div style="padding:8px 12px 4px;background:#f8fafc"><img src="${photoSrc}" alt="Preview" style="width:100%;max-height:145px;object-fit:cover;border-radius:10px;display:block;border:1px solid #e2e8f0" /></div>`
              : '';

            const navHtml =
              pLat !== null && pLng !== null && Number.isFinite(pLat) && Number.isFinite(pLng)
                ? (() => {
                  const nav = buildNavLinks(pLat, pLng);
                  return `<div style="display:flex;align-items:center;justify-content:space-between;padding:7px 12px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:11px;font-weight:700">
                      <span style="color:#64748b;font-size:10px;text-transform:uppercase;letter-spacing:0.04em">Navigate</span>
                      <div style="display:flex;gap:8px">
                        <a href="${nav.google}" target="_blank" rel="noopener noreferrer" style="color:#0284c7;text-decoration:none">Google ↗</a>
                        <a href="${nav.apple}" target="_blank" rel="noopener noreferrer" style="color:#0284c7;text-decoration:none">Apple ↗</a>
                        <a href="${nav.waze}" target="_blank" rel="noopener noreferrer" style="color:#0284c7;text-decoration:none">Waze ↗</a>
                      </div>
                    </div>`;
                })()
                : '';

            const accentColor = isElevLayer ? '#ea580c' : color;
            lyr.bindPopup(
              `<div style="min-width:240px;max-width:290px;font-family:'Inter',sans-serif">
                <div style="padding:10px 36px 10px 12px;background:linear-gradient(135deg,#0f172a 0%,#0369a1 100%);color:#ffffff">
                  <div style="display:flex;align-items:center;gap:6px">
                    <span style="width:8px;height:8px;border-radius:9999px;background:${accentColor};box-shadow:0 0 0 2px rgba(255,255,255,0.45);flex-shrink:0"></span>
                    <span style="font-size:13px;font-weight:800;line-height:1.2;word-break:break-word">${featTitle}</span>
                  </div>
                  <div style="font-size:10px;color:#bae6fd;margin-top:2px;font-weight:600">${ds.name} · ${ds.sourceFormat}</div>
                </div>
                ${photoHtml}
                <div style="max-height:200px;overflow-y:auto">${rows}</div>
                ${navHtml}
              </div>`,
              { className: 'geocenter-popup', maxWidth: 300 }
            );
          }
          lyr.on('click', (e: L.LeafletMouseEvent) => {
            const isolated = extractClickedLineSegment(
              feature as unknown as GeoFeature,
              e?.latlng
            );
            setSelectedFeature({
              layerName: ds.name,
              sourceFormat: ds.sourceFormat,
              feature: isolated,
            });
            const liveUrl =
              typeof props.Live_Camera === 'string' && props.Live_Camera.startsWith('http')
                ? props.Live_Camera
                : typeof props.Details === 'string' && props.Details.startsWith('http')
                  ? props.Details
                  : '';
            if (liveUrl) {
              setOnMapPreview({
                title: String(props.Name || ds.name),
                subtitle: [props.Province, props.Source].filter(Boolean).join(' · '),
                url: liveUrl,
                isImage:
                  liveUrl.includes('/map/Cctv/') || /\.(jpe?g|png|webp)(\?|$)/i.test(liveUrl),
                refreshTs: Date.now(),
              });
            }
          });
          // Hover tooltip for live AIS ships showing name, speed & heading
          if (isShipLayer) {
            const shipName = String(props.Name || props.MMSI || 'Vessel');
            const spd = props.Speed_kn !== undefined ? `${props.Speed_kn} kn` : '';
            const hdg =
              props.Heading_deg && props.Heading_deg !== '—'
                ? `${props.Heading_deg}°`
                : props.Course_deg !== undefined
                  ? `${props.Course_deg}°`
                  : '';
            lyr.bindTooltip([shipName, spd, hdg].filter(Boolean).join(' · '), {
              direction: 'top',
              offset: [0, -10],
              className: 'text-[11px] font-semibold',
            });
          } else if (isElevLayer || props.Elevation_m !== undefined) {
            const ord = props.Point_Order ? `#${props.Point_Order} · ` : '';
            const elevVal =
              props.Elevation_m !== undefined
                ? `${props.Elevation_m} m (${Math.round(Number(props.Elevation_m) * 3.281)} ft)`
                : '';
            const distVal =
              props.Distance_km !== undefined ? ` · ${Number(props.Distance_km).toFixed(2)} km` : '';
            const labelText = `${ord}${elevVal}${distVal}`.trim() || String(props.Name || ds.name);
            lyr.bindTooltip(labelText, {
              permanent: true,
              direction: 'top',
              offset: [0, -28],
              className: 'text-[11px] font-bold',
            });
          } else if (ds.sourceFormat === 'GeoJSON Sketch' || props.length || props.area) {
            const badgeParts = [
              props.name ? String(props.name) : '',
              props.length ? String(props.length) : '',
              props.area ? String(props.area) : '',
            ].filter(Boolean);
            if (badgeParts.length > 0) {
              lyr.bindTooltip(badgeParts.join(' · '), {
                permanent: true,
                direction: 'top',
                offset: [0, -6],
                className: 'text-[11px] font-semibold',
              });
            }
          }
        },
      });
      layer.addTo(group);
    });

    const fitKey = vectorDatasets.map((d) => d.id).join('|');
    if (skipNextAutoFitRef.current) {
      skipNextAutoFitRef.current = false;
      lastFittedKeyRef.current = fitKey;
    } else if (fitKey && !lastFittedKeyRef.current) {
      // Only auto-fit once when the very first external file is loaded onto an empty map;
      // never yank or zoom back out when saving sketches, measuring, or adding more layers!
      const bounds = group.getBounds();
      if (bounds.isValid()) {
        map.fitBounds(bounds, { padding: [36, 36], maxZoom: 15 });
      }
      lastFittedKeyRef.current = fitKey;
    } else if (fitKey) {
      lastFittedKeyRef.current = fitKey;
    } else {
      lastFittedKeyRef.current = '';
    }
  }, [vectorDatasets, hiddenIds, hiddenSubLayers, layerStyles]);

  // ---------- Toolbar Actions ----------

  const handleNewMap = () => {
    if (datasets.length > 0 || drawnFeatures.length > 0 || overlays.length > 0) {
      if (!window.confirm('Start a new blank map? Current layers, overlays, and sketches will be cleared.')) {
        return;
      }
    }
    setDatasets([]);
    setOverlays([]);
    setDrawnFeatures([]);
    setDraftPts([]);
    setHiddenIds(new Set());
    setDrawTool('none');
    setProjectTitle('Untitled GeoCenter Map');
    setProjectDescription('');
    notify('Started a new blank map.');
  };

  const handleAddDataFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    try {
      const parsed = await parseUploadedFiles(Array.from(files));
      setDatasets((prev) => [...prev, ...parsed]);
      if (parsed[0]) setSelectedTableId(parsed[0].id);
      notify(`Added ${parsed.length} ${parsed.length === 1 ? 'layer' : 'layers'} to the map.`);
    } catch (err) {
      notify(`Failed to add data: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleFinishSketch = () => {
    if (drawTool === 'line' && draftPts.length >= 2) {
      const dist = polylineLengthMeters(draftPts);
      const label = drawName.trim() || `Distance ${drawnFeatures.length + 1}`;
      const feat: GeoFeature = {
        type: 'Feature',
        geometry: {
          type: 'LineString',
          coordinates: draftPts.map((p) => [p.lng, p.lat]),
        },
        properties: {
          name: label,
          length_m: Number(dist.toFixed(2)),
          length: formatDistance(dist),
        },
      };
      setDrawnFeatures((prev) => [...prev, feat]);
      setDraftPts([]);
      setDrawName('');
      notify(`Saved distance "${label}": ${formatDistance(dist)}`);
    } else if (drawTool === 'polygon' && draftPts.length >= 3) {
      const area = polygonAreaSqMeters(draftPts);
      const label = drawName.trim() || `Area ${drawnFeatures.length + 1}`;
      const ring = [...draftPts, draftPts[0]].map((p) => [p.lng, p.lat]);
      const feat: GeoFeature = {
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [ring] },
        properties: {
          name: label,
          area_m2: Number(area.toFixed(2)),
          area: formatArea(area),
        },
      };
      setDrawnFeatures((prev) => [...prev, feat]);
      setDraftPts([]);
      setDrawName('');
      notify(`Saved area "${label}": ${formatArea(area)}`);
    }
  };

  const handleRenameDrawnFeature = (index: number, newName: string) => {
    setDrawnFeatures((prev) =>
      prev.map((f, idx) =>
        idx === index
          ? { ...f, properties: { ...f.properties, name: newName } }
          : f
      )
    );
  };

  const handleDeleteDrawnFeature = (index: number) => {
    setDrawnFeatures((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleCommitDrawnToLayer = () => {
    if (drawnFeatures.length === 0) return;
    const fc = { type: 'FeatureCollection' as const, features: drawnFeatures };
    const names = drawnFeatures
      .map((f) => String(f.properties?.name || f.properties?.Name || '').trim())
      .filter(Boolean);
    const layerName =
      names.length === 1
        ? names[0]
        : names.length === 2
          ? `${names[0]}, ${names[1]}`
          : names.length > 2
            ? `${names[0]} (+${names.length - 1} more)`
            : `Map Sketch (${drawnFeatures.length})`;
    const newLayer: ParsedDataset = {
      id: `drawn-${Date.now()}`,
      name: layerName,
      sourceFormat: 'GeoJSON Sketch',
      dataType: 'vector',
      detectedCrs: 'EPSG:4326',
      geojson: fc,
      featureCount: drawnFeatures.length,
      geometryTypes: Array.from(new Set(drawnFeatures.map((f) => f.geometry.type))),
      columns: Array.from(new Set(drawnFeatures.flatMap((f) => Object.keys(f.properties || {})))),
      bbox: computeBbox(fc),
      warnings: [],
    };
    skipNextAutoFitRef.current = true;
    setDatasets((prev) => [...prev, newLayer]);
    setDrawnFeatures([]);
    setDraftPts([]);
    setDrawTool('none');
    setSelectedTableId(newLayer.id);
    notify(`Saved "${layerName}" as an active map layer!`);
  };

  const handleExportVisible = async (formatId: string) => {
    setOpenMenu('none');
    const allFeatures: GeoFeature[] = [...drawnFeatures];
    for (const ds of vectorDatasets) {
      if (hiddenIds.has(ds.id) || !ds.geojson) continue;
      const wgs84 =
        ds.detectedCrs && ds.detectedCrs !== 'EPSG:4326'
          ? reprojectGeoJSON(ds.geojson, ds.detectedCrs, 'EPSG:4326')
          : ds.geojson;
      allFeatures.push(...wgs84.features);
    }
    if (allFeatures.length === 0) {
      notify('No visible features to export. Add data or draw on the map first.');
      return;
    }
    const ok = await spendCredits(
      MAP_EXPORT_COST,
      `Map Viewer Export (${allFeatures.length} features → ${formatId.toUpperCase()})`
    );
    if (!ok) return;

    const merged: ParsedDataset = {
      id: 'map-export',
      name: 'my_geocenter_map',
      sourceFormat: 'GeoJSON',
      dataType: 'vector',
      detectedCrs: 'EPSG:4326',
      geojson: { type: 'FeatureCollection', features: allFeatures },
      featureCount: allFeatures.length,
      geometryTypes: [],
      columns: Array.from(new Set(allFeatures.flatMap((f) => Object.keys(f.properties || {})))),
      warnings: [],
    };
    const res = await convertDataset(merged, {
      targetFormat: formatId,
      sourceCrs: 'EPSG:4326',
      targetCrs: 'EPSG:4326',
    });
    const url = URL.createObjectURL(res.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = res.fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify(`Exported ${allFeatures.length} features as ${res.fileName}`);
  };

  const buildSelectedFeatureDataset = (): ParsedDataset | null => {
    if (!selectedFeature) return null;
    const p = selectedFeature.feature.properties || {};
    const label = String(
      p.Surface_Location ||
      p.licence_no ||
      p.name ||
      p.Name ||
      p.Company ||
      selectedFeature.layerName
    ).trim();
    const fc = {
      type: 'FeatureCollection' as const,
      features: [
        {
          type: 'Feature' as const,
          geometry: selectedFeature.feature.geometry,
          properties: {
            name: label,
            ...p,
          },
        },
      ],
    };
    return {
      id: `sel-${Date.now()}`,
      name: label.replace(/[^a-zA-Z0-9_\-. ]/g, '_').slice(0, 60) || 'Selected_Feature',
      sourceFormat: selectedFeature.sourceFormat,
      dataType: 'vector',
      detectedCrs: 'EPSG:4326',
      geojson: fc,
      featureCount: 1,
      geometryTypes: [selectedFeature.feature.geometry?.type || 'Point'],
      columns: Object.keys(fc.features[0].properties),
      bbox: computeBbox(fc),
      warnings: [],
    };
  };

  const handleSendSelectedToWorkspace = async () => {
    const ds = buildSelectedFeatureDataset();
    if (!ds) return;
    const ok = await spendCredits(
      FEATURE_WORKSPACE_COST,
      `Extract to Workspace: ${ds.name}`
    );
    if (!ok) return;

    setDatasets((prev) => [...prev, ds]);
    setSelectedTableId(ds.id);
    if (isAuthenticated) {
      fetch('/api/v1/datasets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ds),
      }).catch(() => { });
    }
    notify(`Added "${ds.name}" with all attributes to your Workspace (${FEATURE_WORKSPACE_COST.toFixed(2)} cr).`);
  };

  const handleExportSelectedFeature = async () => {
    const ds = buildSelectedFeatureDataset();
    if (!ds) return;
    const ok = await spendCredits(
      FEATURE_EXPORT_COST,
      `Export Selected (${ds.name}) → ${selectedExportFmt.toUpperCase()}`
    );
    if (!ok) return;

    const res = await convertDataset(ds, {
      targetFormat: selectedExportFmt,
      sourceCrs: 'EPSG:4326',
      targetCrs: 'EPSG:4326',
      csv: {
        delimiter: ',',
        includeBom: true,
        geometryMode: 'xy',
        precision: 6,
        separateLayers: false,
        expandVertices: true,
      },
    });
    const url = URL.createObjectURL(res.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = res.fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify(`Exported "${res.fileName}" (${FEATURE_EXPORT_COST.toFixed(2)} cr).`);
  };

  const persistProjectsLibrary = (next: SavedMapProject[]) => {
    setSavedProjects(next);
    try {
      localStorage.setItem(PROJECT_LIBRARY_KEY, JSON.stringify(next));
    } catch {
      // ignore quota error
    }
  };

  const handleSaveProjectWithMeta = async (
    meta: { title: string; description: string; tags: string[] },
    downloadFile = false
  ) => {
    const ok = await spendCredits(
      CLOUD_SAVE_COST,
      `Save Map Project: ${meta.title}`
    );
    if (!ok) return;

    setOpenMenu('none');
    setProjectModalMode(null);
    setProjectTitle(meta.title);
    setProjectDescription(meta.description);

    const map = mapRef.current;
    const center = map ? map.getCenter() : { lat: 49.5, lng: 11.5 };
    const zoom = map ? map.getZoom() : 5;
    const project: SavedMapProject = {
      id: `proj-${Date.now()}`,
      title: meta.title,
      description: meta.description,
      tags: meta.tags,
      savedAt: new Date().toISOString(),
      basemap,
      view: { lat: center.lat, lng: center.lng, zoom },
      datasets,
      overlays,
      drawnFeatures,
    };

    persistProjectsLibrary([project, ...savedProjects.filter((p) => p.title !== meta.title)].slice(0, 20));

    // Also save to account cloud database when signed in!
    let savedToCloud = false;
    if (isAuthenticated) {
      try {
        const resp = await fetch('/api/v1/maps', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(project),
        });
        if (resp.ok) savedToCloud = true;
      } catch {
        // local fallback already persisted
      }
    }

    if (downloadFile) {
      const safeName = meta.title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'my_geocenter_map';
      const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${safeName}.geocenter.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify(`Saved & downloaded "${meta.title}".`);
    } else {
      notify(
        savedToCloud
          ? `Saved "${meta.title}" to your account library.`
          : `Saved "${meta.title}" to your browser library.`
      );
    }
  };

  const mapCombineSelected = vectorDatasets.filter((d) => combineIds.has(d.id));
  const mapCombineCost = estimateCombineCost(
    mapCombineSelected.length,
    mapCombineSelected.reduce((s, d) => s + (d.sizeBytes ?? 0), 0)
  );

  const handleCombineLayers = async () => {
    if (mapCombineSelected.length < 2) {
      notify('Select at least 2 layers to combine.');
      return;
    }
    const ok = await spendCredits(
      mapCombineCost,
      `Combine ${mapCombineSelected.length} map layers → ${combineName || 'Combined Layers'}`
    );
    if (!ok) return;

    const merged = combineVectorDatasets(mapCombineSelected, combineName);
    const mergedIds = new Set(mapCombineSelected.map((d) => d.id));
    setDatasets((prev) => [...prev.filter((d) => !mergedIds.has(d.id)), merged]);
    setSelectedTableId(merged.id);
    setExpandedFolders((prev) => new Set(prev).add(merged.id));
    setCombineOpen(false);
    setCombineIds(new Set());
    notify(`Combined ${mapCombineSelected.length} layers into "${merged.name}" (${mapCombineCost.toFixed(2)} cr).`);
  };

  const handleRestoreProject = (proj: SavedMapProject) => {
    setProjectModalMode(null);
    setProjectTitle(proj.title || 'Loaded Map');
    setProjectDescription(proj.description || '');
    if (Array.isArray(proj.datasets)) setDatasets(proj.datasets);
    if (Array.isArray(proj.overlays)) setOverlays(proj.overlays);
    if (Array.isArray(proj.drawnFeatures)) setDrawnFeatures(proj.drawnFeatures);
    if (proj.basemap && proj.basemap in BASEMAPS) setBasemap(proj.basemap as BasemapKey);
    if (proj.view && mapRef.current) {
      mapRef.current.setView([proj.view.lat, proj.view.lng], proj.view.zoom);
    }
    notify(`Opened "${proj.title || 'Map Project'}".`);
  };

  const handleOpenProjectFile = async (files: FileList | null) => {
    if (!files || !files[0]) return;
    try {
      const text = await files[0].text();
      const proj = JSON.parse(text) as SavedMapProject;
      if (Array.isArray(proj.datasets)) {
        handleRestoreProject(proj);
      } else {
        await handleAddDataFiles(files);
      }
    } catch {
      await handleAddDataFiles(files);
    }
  };

  const handleShare = () => {
    const map = mapRef.current;
    const c = map ? map.getCenter() : { lat: 49.5, lng: 11.5 };
    const z = map ? map.getZoom() : 5;
    const url = `${window.location.origin}${window.location.pathname}?lat=${c.lat.toFixed(5)}&lng=${c.lng.toFixed(5)}&z=${z}&bm=${basemap}`;
    navigator.clipboard.writeText(url);
    notify('Shareable map link copied to clipboard!');
  };

  const handleToggleFullscreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => { });
    } else {
      document.exitFullscreen().then(() => setIsFullscreen(false)).catch(() => { });
    }
  };

  const handleZoomToDataset = (ds: ParsedDataset) => {
    const map = mapRef.current;
    if (!map || !ds.geojson) return;
    const wgs84 =
      ds.detectedCrs && ds.detectedCrs !== 'EPSG:4326'
        ? reprojectGeoJSON(ds.geojson, ds.detectedCrs, 'EPSG:4326')
        : ds.geojson;
    const bbox = computeBbox(wgs84);
    if (bbox) {
      map.fitBounds(
        [
          [bbox[1], bbox[0]],
          [bbox[3], bbox[2]],
        ],
        { padding: [40, 40], maxZoom: 15 }
      );
    }
  };

  const handleLocationSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q || !mapRef.current) return;

    // Check if user typed "lat, lon" directly
    const coordMatch = q.match(/^\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (coordMatch) {
      const lat = Number(coordMatch[1]);
      const lng = Number(coordMatch[2]);
      if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
        mapRef.current.setView([lat, lng], 13);
        notify(`Jumped to ${lat.toFixed(4)}, ${lng.toFixed(4)}`);
        return;
      }
    }

    // Free OpenStreetMap Nominatim place search
    setSearching(true);
    try {
      const resp = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`
      );
      const data = (await resp.json()) as { lat: string; lon: string; display_name: string }[];
      if (data[0]) {
        mapRef.current.setView([Number(data[0].lat), Number(data[0].lon)], 12);
        notify(`Found: ${data[0].display_name.split(',').slice(0, 2).join(',')}`);
      } else {
        notify(`No location found for "${q}".`);
      }
    } catch {
      notify('Place search unavailable offline — enter lat, lon coordinates instead.');
    } finally {
      setSearching(false);
    }
  };

  const toggleLayer = (id: string) => {
    setHiddenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Unlimited Main Folder & Sub-Folder helpers
  const persistLayerFolders = (next: LayerFolderNode[]) => {
    setLayerFolders(next);
    try {
      localStorage.setItem(LAYER_FOLDERS_KEY, JSON.stringify(next));
    } catch {
      // ignore quota
    }
  };

  const persistLayerFolderMap = (next: Record<string, string>) => {
    setLayerFolderMap(next);
    try {
      localStorage.setItem(LAYER_FOLDER_MAP_KEY, JSON.stringify(next));
    } catch {
      // ignore quota
    }
  };

  const handleCreateLayerFolder = (parentId: string | null) => {
    const trimmed = newFolderName.trim();
    if (!trimmed) {
      notify('Enter a folder name.');
      return;
    }
    const id = `fld-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    persistLayerFolders([...layerFolders, { id, name: trimmed, parentId }]);
    setOpenTreeFolders((prev) => {
      const next = new Set(prev);
      if (parentId) next.add(parentId);
      next.add(id);
      return next;
    });
    setCreatingFolderParent(undefined);
    setNewFolderName('');
    notify(parentId ? `Created subfolder "${trimmed}".` : `Created main folder "${trimmed}".`);
  };

  const handleRenameLayerFolder = (folderId: string) => {
    const trimmed = renamingFolderText.trim();
    if (!trimmed) return;
    persistLayerFolders(
      layerFolders.map((f) => (f.id === folderId ? { ...f, name: trimmed } : f))
    );
    setRenamingFolderId(null);
    setRenamingFolderText('');
  };

  const handleDeleteLayerFolder = (folderId: string) => {
    const target = layerFolders.find((f) => f.id === folderId);
    if (!target) return;
    const fallbackParent = target.parentId;
    // Reparent child subfolders to deleted folder's parent so nothing is lost
    persistLayerFolders(
      layerFolders
        .filter((f) => f.id !== folderId)
        .map((f) => (f.parentId === folderId ? { ...f, parentId: fallbackParent } : f))
    );
    // Reparent datasets in deleted folder to fallbackParent (or root)
    const nextMap: Record<string, string> = {};
    for (const [dsId, fId] of Object.entries(layerFolderMap)) {
      if (fId === folderId) {
        if (fallbackParent) nextMap[dsId] = fallbackParent;
      } else {
        nextMap[dsId] = fId;
      }
    }
    persistLayerFolderMap(nextMap);
    notify(`Deleted folder "${target.name}" (layers moved safely).`);
  };

  const handleAssignLayerFolder = (datasetId: string, folderId: string) => {
    const next = { ...layerFolderMap };
    if (!folderId) delete next[datasetId];
    else next[datasetId] = folderId;
    persistLayerFolderMap(next);
    if (folderId) {
      setOpenTreeFolders((prev) => new Set(prev).add(folderId));
    }
  };

  const getDescendantFolderIds = (rootId: string): Set<string> => {
    const set = new Set<string>([rootId]);
    let added = true;
    while (added) {
      added = false;
      for (const f of layerFolders) {
        if (f.parentId && set.has(f.parentId) && !set.has(f.id)) {
          set.add(f.id);
          added = true;
        }
      }
    }
    return set;
  };

  const getFolderSubtreeDatasetIds = (folderId: string): string[] => {
    const folderIds = getDescendantFolderIds(folderId);
    return vectorDatasets
      .filter((d) => {
        const assigned = layerFolderMap[d.id];
        return assigned ? folderIds.has(assigned) : false;
      })
      .map((d) => d.id);
  };

  const toggleFolderVisibility = (folderId: string) => {
    const ids = getFolderSubtreeDatasetIds(folderId);
    if (ids.length === 0) return;
    const anyVisible = ids.some((id) => !hiddenIds.has(id));
    setHiddenIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (anyVisible) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };

  const allFolderOptions = useMemo(() => {
    const opts: { id: string; label: string }[] = [];
    const walk = (parentId: string | null, prefix: string) => {
      for (const f of layerFolders.filter((x) => x.parentId === parentId)) {
        const label = prefix ? `${prefix} / ${f.name}` : f.name;
        opts.push({ id: f.id, label });
        walk(f.id, label);
      }
    };
    walk(null, '');
    return opts;
  }, [layerFolders]);

  const liveDistance = drawTool === 'line' && draftPts.length >= 2 ? polylineLengthMeters(draftPts) : 0;
  const liveArea = drawTool === 'polygon' && draftPts.length >= 3 ? polygonAreaSqMeters(draftPts) : 0;

  return (
    <div
      ref={containerRef}
      className="h-[100dvh] md:h-screen w-full flex flex-col bg-white overflow-hidden relative"
    >
      {/* Inline SVG Color-Tint Filters for Custom-Colored Live Map Overlays */}
      <svg
        aria-hidden="true"
        className="absolute w-0 h-0 pointer-events-none overflow-hidden"
        focusable="false"
      >
        <defs>
          {Object.entries(overlayColors).map(([ovId, hex]) => (
            <filter
              key={ovId}
              id={`overlay-tint-${ovId}`}
              colorInterpolationFilters="sRGB"
            >
              <feColorMatrix
                type="matrix"
                values={buildOverlayTintMatrix(hex, ovId === 'preset-elevation-relief')}
              />
            </filter>
          ))}
        </defs>
      </svg>

      {/* Hidden File Inputs */}
      <input
        ref={addFileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          handleAddDataFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={openProjectInputRef}
        type="file"
        accept=".json,.geojson,.geocenter.json"
        className="hidden"
        onChange={(e) => {
          handleOpenProjectFile(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={cameraPhotoInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          handlePhotoFileChosen(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={uploadPhotoInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          handlePhotoFileChosen(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold shadow-xl flex items-center gap-2 max-w-[92vw]">
          <Check className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="truncate">{toast}</span>
        </div>
      )}

      {/* Full-Page Map + Active Layers Sidebar */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        <div className="flex-1 min-h-0 relative">
          <div ref={mapElRef} className="w-full h-full" />
          <WindFlowCanvas map={mapRef.current} enabled={weatherOn && weatherWind && mapReady} />

          {/* Floating Top-Center LSD / GPS Quick-Bar */}
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-[400] flex flex-col items-center gap-1 w-[92%] max-w-md pointer-events-auto">
            <form
              onSubmit={handleQuickLsdAdd}
              className="w-full flex items-center gap-1.5 bg-white/95 backdrop-blur-sm rounded-2xl shadow-lg border border-slate-200 p-1.5"
            >
              <input
                type="text"
                value={lsdInput}
                onChange={(e) => setLsdInput(e.target.value)}
                placeholder="Enter LSD (13-5-53-26-W4) or GPS (53.550, -113.800)"
                className="flex-1 px-3 py-1.5 text-xs font-mono text-slate-800 bg-transparent focus:outline-none placeholder:font-sans placeholder:text-slate-400"
              />
              {activeLsd && (
                <button
                  type="button"
                  onClick={() => setActiveLsd(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
                  title="Clear LSD grid overlay"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="submit"
                className="px-3.5 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold shrink-0 transition"
              >
                Add ({LSD_MAP_LOOKUP_COST.toFixed(2)} cr)
              </button>
            </form>
            <div className="px-2.5 py-0.5 rounded-full bg-slate-900/70 text-[10px] text-white/90 font-medium backdrop-blur-xs pointer-events-none">
              Right-click anywhere on map for ATS LSD &amp; GPS ({LSD_MAP_LOOKUP_COST.toFixed(2)} cr)
            </div>
          </div>

          {/* Floating Measure & Draw Panel */}
          {measureOpen && (
            <div className="absolute top-3 left-14 z-[400] bg-white/95 backdrop-blur-sm rounded-xl border border-slate-200 shadow-lg p-3 space-y-2.5 w-80 max-h-[calc(100%-3rem)] overflow-y-auto">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <Wrench className="w-3.5 h-3.5 text-sky-600" />
                  Measure &amp; Draw
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setMeasureOpen(false);
                    setDrawTool('none');
                    setDraftPts([]);
                  }}
                  className="text-slate-400 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Name input for next Point / Distance / Area */}
              <div>
                <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                  Name / Label
                </label>
                <input
                  type="text"
                  value={drawName}
                  onChange={(e) => setDrawName(e.target.value)}
                  placeholder={
                    drawTool === 'line'
                      ? 'e.g. Fence Line, Access Road...'
                      : drawTool === 'polygon'
                        ? 'e.g. North Parcel, Field A...'
                        : 'e.g. Benchmark, Gate 1...'
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-sky-400"
                />
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setDrawTool('point');
                    setDraftPts([]);
                  }}
                  className={`py-2 px-2 rounded-lg border text-[11px] font-semibold flex flex-col items-center gap-1 transition ${drawTool === 'point'
                      ? 'bg-sky-600 border-sky-600 text-white'
                      : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-sky-50'
                    }`}
                >
                  <MapPin className="w-4 h-4" />
                  Point
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDrawTool('line');
                    setDraftPts([]);
                  }}
                  className={`py-2 px-2 rounded-lg border text-[11px] font-semibold flex flex-col items-center gap-1 transition ${drawTool === 'line'
                      ? 'bg-sky-600 border-sky-600 text-white'
                      : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-sky-50'
                    }`}
                >
                  <Ruler className="w-4 h-4" />
                  Distance
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDrawTool('polygon');
                    setDraftPts([]);
                  }}
                  className={`py-2 px-2 rounded-lg border text-[11px] font-semibold flex flex-col items-center gap-1 transition ${drawTool === 'polygon'
                      ? 'bg-sky-600 border-sky-600 text-white'
                      : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-sky-50'
                    }`}
                >
                  <Pentagon className="w-4 h-4" />
                  Area
                </button>
              </div>

              {drawTool !== 'none' && (
                <div className="text-[11px] text-slate-600 bg-slate-50 rounded-lg p-2 space-y-1.5">
                  <div>
                    {drawTool === 'point'
                      ? 'Type a name above and click the map to place a point.'
                      : `Click map to add vertices (${draftPts.length} placed).`}
                  </div>
                  {liveDistance > 0 && (
                    <div className="font-mono font-semibold text-sky-700">
                      Distance: {formatDistance(liveDistance)}
                    </div>
                  )}
                  {liveArea > 0 && (
                    <div className="font-mono font-semibold text-teal-700">
                      Area: {formatArea(liveArea)}
                    </div>
                  )}
                  {((drawTool === 'line' && draftPts.length >= 2) ||
                    (drawTool === 'polygon' && draftPts.length >= 3)) && (
                      <button
                        type="button"
                        onClick={handleFinishSketch}
                        className="w-full py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold"
                      >
                        {drawTool === 'line' ? 'Save Distance on Map' : 'Save Area on Map'}
                      </button>
                    )}
                </div>
              )}

              {/* Saved Points / Distances / Areas List (with inline rename) */}
              {drawnFeatures.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-slate-100">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Saved on Map ({drawnFeatures.length}) — click name to rename
                  </div>
                  <div className="space-y-1 max-h-36 overflow-y-auto">
                    {drawnFeatures.map((f, idx) => (
                      <div
                        key={idx}
                        className="flex items-center gap-1.5 bg-slate-50 px-2 py-1 rounded-lg border border-slate-200/80"
                      >
                        <input
                          type="text"
                          value={String(f.properties?.name ?? '')}
                          onChange={(e) => handleRenameDrawnFeature(idx, e.target.value)}
                          className="flex-1 min-w-0 bg-transparent focus:bg-white rounded px-1 py-0.5 text-[11px] font-medium text-slate-800 focus:outline-none focus:ring-1 focus:ring-sky-400"
                        />
                        {Boolean(f.properties?.length || f.properties?.area) && (
                          <span className="font-mono text-[10px] text-sky-700 shrink-0">
                            {String(f.properties?.length || f.properties?.area)}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDeleteDrawnFeature(idx)}
                          className="p-0.5 text-slate-400 hover:text-rose-600 shrink-0"
                          title="Delete item"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>

                  <div className="flex items-center gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={handleCommitDrawnToLayer}
                      className="flex-1 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold"
                    >
                      Save {drawnFeatures.length} to Layer
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDrawnFeatures([]);
                        setDraftPts([]);
                      }}
                      className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:text-rose-600"
                      title="Clear all sketches"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Floating Filter-Only Wells & Pipelines Drawer */}
          {energyOpen && (
            <form
              onSubmit={handleLoadEnergyAround}
              className="absolute top-3 right-3 z-[400] bg-white/95 backdrop-blur-sm rounded-xl border border-slate-200 shadow-xl p-4 space-y-3 w-80"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <Flame className="w-4 h-4 text-orange-600" />
                  Wells &amp; Pipelines (Filter Search)
                </span>
                <button
                  type="button"
                  onClick={() => setEnergyOpen(false)}
                  className="text-slate-400 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <p className="text-[11px] text-slate-500 leading-snug">
                <strong>Worldwide Coverage</strong>: Official feeds for <strong>Canada (AB/BC/SK/MB/ON), US, UK, Norway &amp; Australia</strong> + Global Open Infrastructure (190+ countries).
              </p>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                    Region / Country
                  </label>
                  <select
                    value={energyProvince}
                    onChange={(e) =>
                      setEnergyProvince(
                        e.target.value as
                        | 'AUTO'
                        | 'AB'
                        | 'BC'
                        | 'SK'
                        | 'MB'
                        | 'ON'
                        | 'US'
                        | 'UK'
                        | 'NO'
                        | 'AU'
                        | 'GLOBAL'
                      )
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium"
                  >
                    <option value="AUTO">Auto-Detect (Global)</option>
                    <optgroup label="Canada (Provincial)">
                      <option value="AB">Alberta (AB)</option>
                      <option value="BC">British Columbia (BC)</option>
                      <option value="SK">Saskatchewan (SK)</option>
                      <option value="MB">Manitoba (MB)</option>
                      <option value="ON">Ontario (ON)</option>
                    </optgroup>
                    <optgroup label="International Official">
                      <option value="US">United States (EIA / HIFLD)</option>
                      <option value="UK">UK &amp; North Sea (NSTA)</option>
                      <option value="NO">Norway (NOD FactMaps)</option>
                      <option value="AU">Australia (Geoscience AU)</option>
                    </optgroup>
                    <optgroup label="Ocean &amp; Offshore">
                      <option value="OCEAN">Ocean / Subsea Pipelines</option>
                    </optgroup>
                    <optgroup label="Worldwide">
                      <option value="GLOBAL">Global (190+ Countries · OSM)</option>
                    </optgroup>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                    LSD or GPS (blank = center)
                  </label>
                  <input
                    type="text"
                    value={energyAnchor}
                    onChange={(e) => setEnergyAnchor(e.target.value)}
                    placeholder="LSD or 29.76, -95.36"
                    className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-mono focus:outline-none focus:border-orange-400"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                    Radius
                  </label>
                  <select
                    value={energyRadiusKm}
                    onChange={(e) => setEnergyRadiusKm(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                  >
                    <option value={1}>1 km</option>
                    <option value={2}>2 km</option>
                    <option value={3}>3 km</option>
                    <option value={5}>5 km</option>
                    <option value={10}>10 km</option>
                    <option value={20}>20 km</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                    Pipeline Status
                  </label>
                  <select
                    value={energyStatus}
                    onChange={(e) => setEnergyStatus(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                  >
                    <option value="">All Statuses</option>
                    <option value="Operating">Operating</option>
                    <option value="Discontinued">Discontinued</option>
                    <option value="Abandoned">Abandoned</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                    Substance
                  </label>
                  <select
                    value={energySubstance}
                    onChange={(e) => setEnergySubstance(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                  >
                    <option value="">All Substances</option>
                    <option value="Natural Gas">Natural Gas</option>
                    <option value="Sour Gas">Sour Gas</option>
                    <option value="Crude Oil">Crude Oil</option>
                    <option value="Fresh Water">Fresh Water</option>
                    <option value="Salt Water">Salt Water</option>
                    <option value="Multiphase">Multiphase</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                    Company Filter
                  </label>
                  <input
                    type="text"
                    value={energyCompany}
                    onChange={(e) => setEnergyCompany(e.target.value)}
                    placeholder="e.g. Pembina"
                    className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs focus:outline-none focus:border-orange-400"
                  />
                </div>
              </div>

              {/* Quick Ocean Pipeline Presets */}
              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                <span className="text-[10px] font-semibold text-sky-700 flex items-center gap-1 mr-0.5">
                  <Waves className="w-3 h-3" /> Ocean:
                </span>
                {[
                  { label: 'Gulf of Mexico', coords: '28.5, -90.5' },
                  { label: 'UK North Sea', coords: '57.75, 1.0' },
                  { label: 'Norway Sea', coords: '60.65, 3.72' },
                  { label: 'AU Offshore', coords: '-19.6, 116.1' },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      setEnergyProvince('OCEAN');
                      setEnergyAnchor(preset.coords);
                      setEnergyRadiusKm(20);
                    }}
                    className="px-1.5 py-0.5 rounded bg-sky-50 hover:bg-sky-100 border border-sky-200 text-[10px] font-medium text-sky-800"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-4 text-xs font-medium text-slate-700 pt-0.5">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={energyIncludeWells}
                    onChange={(e) => setEnergyIncludeWells(e.target.checked)}
                    className="rounded border-slate-300 text-orange-600"
                  />
                  Wells
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={energyIncludePipes}
                    onChange={(e) => setEnergyIncludePipes(e.target.checked)}
                    className="rounded border-slate-300 text-orange-600"
                  />
                  Pipelines
                </label>
              </div>

              <button
                type="submit"
                disabled={energyBusy}
                className="w-full py-2 rounded-xl bg-gradient-to-r from-orange-600 to-amber-600 hover:from-orange-500 hover:to-amber-500 disabled:opacity-50 text-white text-xs font-semibold shadow-sm"
              >
                {energyBusy
                  ? 'Querying Wells & Pipelines...'
                  : `Load Wells & Pipes (${ENERGY_SEARCH_COST.toFixed(2)} cr)`}
              </button>
            </form>
          )}

          {/* Floating Cell Towers Drawer */}
          {cellOpen && (
            <form
              onSubmit={handleLoadCellTowers}
              className="absolute top-3 right-3 z-[400] bg-white/95 backdrop-blur-sm rounded-xl border border-slate-200 shadow-xl p-4 space-y-3 w-80"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <Radio className="w-4 h-4 text-violet-600" />
                  Cell Towers (Worldwide)
                </span>
                <button
                  type="button"
                  onClick={() => setCellOpen(false)}
                  className="text-slate-400 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-[11px] text-slate-500 leading-snug">
                Find cellular &amp; communication masts (5G, LTE, GSM) within your chosen radius around any LSD, GPS coordinate, or map center.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                    LSD or GPS (blank = center)
                  </label>
                  <input
                    type="text"
                    value={cellAnchor}
                    onChange={(e) => setCellAnchor(e.target.value)}
                    placeholder="53.54, -113.49"
                    className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                    Radius
                  </label>
                  <select
                    value={cellRadiusKm}
                    onChange={(e) => setCellRadiusKm(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                  >
                    <option value={2}>2 km</option>
                    <option value={5}>5 km</option>
                    <option value={10}>10 km</option>
                    <option value={20}>20 km</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                  Carrier / Operator Filter (optional)
                </label>
                <input
                  type="text"
                  value={cellOperator}
                  onChange={(e) => setCellOperator(e.target.value)}
                  placeholder="e.g. Bell, Rogers, Telus, AT&T, Verizon"
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={cellBusy}
                className="w-full py-2 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs font-semibold shadow-sm"
              >
                {cellBusy
                  ? 'Searching Cell Towers...'
                  : 'Load Cell Towers (Free)'}
              </button>
            </form>
          )}

          {/* Floating Real-Time Live Ships (AIS) Drawer */}
          {shipsOpen && (
            <div className="absolute top-3 right-3 z-[400] bg-white/95 backdrop-blur-sm rounded-xl border border-slate-200 shadow-xl p-4 space-y-3 w-80">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <Ship className="w-4 h-4 text-sky-600" />
                  Real-Time Ships (Live AIS)
                </span>
                <button
                  type="button"
                  onClick={() => setShipsOpen(false)}
                  className="text-slate-400 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-[11px] text-slate-500 leading-snug">
                Stream real-time AIS vessel positions with Name, MMSI, IMO, Speed (knots), Course, Heading, Destination &amp; Navigation Status.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                    Ship Type
                  </label>
                  <select
                    value={shipTypeFilter}
                    onChange={(e) => setShipTypeFilter(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                  >
                    <option value="">All Vessels</option>
                    <option value="Cargo">Cargo</option>
                    <option value="Tanker">Tanker</option>
                    <option value="Passenger">Passenger / Ferry</option>
                    <option value="Fishing">Fishing</option>
                    <option value="Tug">Tug / Towing</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                    Vessel / MMSI / Port
                  </label>
                  <input
                    type="text"
                    value={shipSearch}
                    onChange={(e) => setShipSearch(e.target.value)}
                    placeholder="Name or MMSI..."
                    className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                  />
                </div>
              </div>
              <label className="flex items-center justify-between rounded-lg bg-sky-50/70 border border-sky-200 px-3 py-2 text-xs font-medium text-sky-900 cursor-pointer">
                <span className="flex items-center gap-1.5">
                  <RefreshCw className={`w-3.5 h-3.5 text-sky-600 ${shipsAutoRefresh ? 'animate-spin' : ''}`} />
                  Live Motion &amp; AIS Sync (15s)
                </span>
                <input
                  type="checkbox"
                  checked={shipsAutoRefresh}
                  onChange={(e) => setShipsAutoRefresh(e.target.checked)}
                  className="rounded border-sky-300 text-sky-600"
                />
              </label>
              {shipsLastUpdated && (
                <div className="text-[10px] text-slate-500 font-mono">
                  Last live AIS sync: {shipsLastUpdated}
                </div>
              )}
              <button
                type="button"
                disabled={shipsBusy}
                onClick={() => handleLoadLiveShips(false)}
                className="w-full py-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-semibold shadow-sm"
              >
                {shipsBusy
                  ? 'Streaming Live AIS...'
                  : 'Load Real-Time Ships (Free)'}
              </button>
            </div>
          )}

          {/* Interactive GPS Trail / Line Editor Floating Bar (Top-Center, Non-Blocking) */}
          {editingLine && (
            <div className="absolute top-[5.2rem] left-1/2 -translate-x-1/2 z-[470] w-[94%] max-w-xl bg-slate-950/95 backdrop-blur-md text-white rounded-2xl border border-pink-400/50 shadow-2xl p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <Pencil className="w-3.5 h-3.5 text-pink-400 shrink-0" />
                  <span className="font-extrabold truncate">Editing: {editingLine.layerName}</span>
                  <span className="text-[10px] font-mono text-pink-300 shrink-0">
                    {editingLine.coords.length} pts ·{' '}
                    {formatDistance(
                      polylineLengthMeters(editingLine.coords.map(([lat, lng]) => L.latLng(lat, lng)))
                    ).split(' ')[0]}{' '}
                    {formatDistance(
                      polylineLengthMeters(editingLine.coords.map(([lat, lng]) => L.latLng(lat, lng)))
                    ).split(' ')[1]}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingLine(null)}
                  className="p-1 rounded-lg bg-white/10 hover:bg-white/20 text-slate-300"
                  title="Cancel editing"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'move', label: 'Drag / + Insert' },
                    { id: 'add', label: '+ Add Portion' },
                    { id: 'delete', label: 'Delete Pt' },
                    { id: 'trim', label: 'Cut Section' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() =>
                      setEditingLine((prev) =>
                        prev ? { ...prev, mode: m.id, trimStartIdx: null } : null
                      )
                    }
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${editingLine.mode === m.id
                        ? 'bg-pink-500 text-white'
                        : 'bg-white/10 hover:bg-white/20 text-slate-200'
                      }`}
                  >
                    {m.label}
                  </button>
                ))}

                <button
                  type="button"
                  onClick={handleCleanGpsSpikes}
                  className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/40 text-amber-200 text-[11px] font-bold"
                  title="Automatically remove stray GPS jump spikes"
                >
                  Auto-Fix Spikes
                </button>

                {editingLine.history.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setEditingLine((prev) => {
                        if (!prev || prev.history.length === 0) return prev;
                        const last = prev.history[prev.history.length - 1];
                        return {
                          ...prev,
                          coords: last,
                          history: prev.history.slice(0, -1),
                          trimStartIdx: null,
                        };
                      })
                    }
                    className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 text-[11px] font-bold"
                  >
                    Undo
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleSaveEditedLine}
                  className="ml-auto px-3 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-[11px] font-extrabold"
                >
                  Save Line
                </button>
              </div>
              <div className="text-[10px] text-slate-400">
                {editingLine.mode === 'move' &&
                  'Drag blue dots to reshape, or click green + dots to insert new points.'}
                {editingLine.mode === 'add' &&
                  'Click anywhere on the map to extend & add new portions onto the end of this trail.'}
                {editingLine.mode === 'delete' &&
                  'Click any red dot on the trail to delete that bad point.'}
                {editingLine.mode === 'trim' &&
                  (editingLine.trimStartIdx === null
                    ? 'Click the START point of the bad trail portion you want to cut out.'
                    : 'Now click the END point of the bad portion to remove everything between them.')}
              </div>
            </div>
          )}

          {/* On-Map Floating GPS Action Rail (Leaves 95% of Map Open — Never Covers the Phone Screen!) */}
          {gpsDrawerOpen && (
            <>
              <div className="absolute top-28 right-3 z-[450] flex flex-col items-center gap-2 pointer-events-auto">
                {/* 1. REC / STOP Live GPS Button */}
                <button
                  type="button"
                  onClick={handleToggleGpsRecording}
                  className={`w-13 h-13 rounded-2xl shadow-xl ring-2 ring-white/90 flex flex-col items-center justify-center gap-0.5 text-[10px] font-extrabold transition active:scale-95 ${gpsRecording
                      ? 'bg-rose-600 text-white'
                      : 'bg-cyan-600 text-white'
                    }`}
                  title={gpsRecording ? 'Stop GPS Recording' : 'Start Live GPS Recording'}
                >
                  {gpsRecording ? (
                    <Square className="w-4.5 h-4.5 fill-current" />
                  ) : (
                    <CircleDot className="w-5 h-5" />
                  )}
                  <span>{gpsRecording ? 'STOP' : 'REC'}</span>
                </button>

                {/* 2. Quick Pin & Note Button */}
                <button
                  type="button"
                  onClick={() => {
                    setGpsProjectPanelOpen(false);
                    setGpsPinBarOpen((v) => !v);
                  }}
                  className={`w-13 h-13 rounded-2xl shadow-xl ring-2 ring-white/90 flex flex-col items-center justify-center gap-0.5 text-[10px] font-extrabold transition active:scale-95 ${gpsPinBarOpen
                      ? 'bg-amber-600 text-white'
                      : 'bg-white/95 text-amber-700'
                    }`}
                  title="Drop Pin & Note at live GPS"
                >
                  <MapPin className="w-5 h-5" />
                  <span>Pin{gpsNotes.length > 0 ? ` (${gpsNotes.length})` : ''}</span>
                </button>

                {/* 3. Instant Camera Photo Pin Button */}
                <button
                  type="button"
                  onClick={() => triggerPhotoAttach('gps-instant', true)}
                  className="w-13 h-13 rounded-2xl bg-white/95 hover:bg-sky-50 text-sky-700 shadow-xl ring-2 ring-white/90 flex flex-col items-center justify-center gap-0.5 text-[10px] font-extrabold transition active:scale-95"
                  title="Take Photo & drop pin at live GPS"
                >
                  <Camera className="w-5 h-5" />
                  <span>Photo</span>
                </button>

                {/* 4. Save / Update / Continue Project Button */}
                <button
                  type="button"
                  onClick={() => {
                    setGpsPinBarOpen(false);
                    if (!gpsTargetProjectId && (activeProjectId || savedProjects[0]?.id)) {
                      setGpsTargetProjectId(activeProjectId || savedProjects[0].id);
                    }
                    setGpsProjectPanelOpen((v) => !v);
                  }}
                  className={`w-13 h-13 rounded-2xl shadow-xl ring-2 ring-white/90 flex flex-col items-center justify-center gap-0.5 text-[10px] font-extrabold transition active:scale-95 ${gpsProjectPanelOpen
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-900 text-emerald-400'
                    }`}
                  title="Save to Project, Update Project, or Continue Track"
                >
                  <Save className="w-5 h-5" />
                  <span>Project</span>
                </button>

                {/* 5. Hide GPS Rail */}
                <button
                  type="button"
                  onClick={() => {
                    setGpsDrawerOpen(false);
                    setGpsPinBarOpen(false);
                    setGpsProjectPanelOpen(false);
                  }}
                  className="w-10 h-10 rounded-full bg-slate-900/80 hover:bg-slate-900 text-white shadow-lg ring-1 ring-white/40 flex items-center justify-center"
                  title="Hide GPS buttons"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Compact Non-Blocking Quick Pin & Note Bar (Top-Left, 1 compact row) */}
              {gpsPinBarOpen && (
                <div className="absolute top-[8.2rem] left-3 right-18 sm:right-auto sm:w-80 z-[455] bg-white/96 backdrop-blur-md rounded-2xl border border-amber-300 shadow-xl p-2.5 space-y-2">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      autoFocus
                      value={gpsNoteText}
                      onChange={(e) => setGpsNoteText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          handleDropFieldPin();
                          setGpsPinBarOpen(false);
                        }
                      }}
                      placeholder="Pin note (e.g. Gate, Valve, Culvert)..."
                      className="flex-1 min-w-0 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus:outline-none focus:border-amber-400"
                    />
                    <button
                      type="button"
                      onClick={() => triggerPhotoAttach('gps', false)}
                      className="p-1.5 rounded-xl bg-slate-100 hover:bg-sky-50 text-teal-700 shrink-0"
                      title="Attach photo from device"
                    >
                      <ImagePlus className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        handleDropFieldPin();
                        setGpsPinBarOpen(false);
                      }}
                      className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-white text-xs font-extrabold shrink-0"
                    >
                      Drop
                    </button>
                  </div>
                  {gpsPendingPhoto && (
                    <div className="relative rounded-lg overflow-hidden border border-slate-200">
                      <img src={gpsPendingPhoto} alt="Attached" className="w-full h-16 object-cover" />
                      <button
                        type="button"
                        onClick={() => setGpsPendingPhoto(null)}
                        className="absolute top-1 right-1 p-0.5 rounded-full bg-slate-900/75 text-white"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Compact Save / Update / Continue Project Card (Bottom-Sheet on Phone, Left Card on Desktop) */}
              {gpsProjectPanelOpen && (
                <div className="absolute bottom-20 md:bottom-16 left-3 right-3 sm:right-auto sm:w-92 z-[465] bg-white/98 backdrop-blur-md rounded-2xl border border-slate-200 shadow-2xl p-3.5 space-y-3 max-h-[68dvh] overflow-y-auto">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                      <Save className="w-4 h-4 text-emerald-600" />
                      Save, Update or Continue Project
                    </div>
                    <button
                      type="button"
                      onClick={() => setGpsProjectPanelOpen(false)}
                      className="text-slate-400 hover:text-slate-700"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Live Track Stats Strip */}
                  <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] font-mono">
                    <span><b>{gpsPoints.length}</b> pts</span>
                    <span>
                      <b>
                        {gpsPoints.length >= 2
                          ? formatDistance(polylineLengthMeters(gpsPoints.map((p) => L.latLng(p.lat, p.lng)))).split(' ')[0] +
                          ' ' +
                          formatDistance(polylineLengthMeters(gpsPoints.map((p) => L.latLng(p.lat, p.lng)))).split(' ')[1]
                          : '0 m'}
                      </b>
                    </span>
                    <span><b>{gpsNotes.length}</b> pins</span>
                    {gpsLastLsd && <span className="text-sky-700 font-bold truncate">{gpsLastLsd}</span>}
                  </div>

                  {/* 1. Update or Continue an Existing Saved Project */}
                  {savedProjects.length > 0 && (
                    <div className="p-2.5 rounded-xl bg-sky-50/70 border border-sky-200 space-y-2">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-sky-900">
                        Update or Continue Existing Project
                      </div>
                      <select
                        value={gpsTargetProjectId || activeProjectId || savedProjects[0]?.id || ''}
                        onChange={(e) => setGpsTargetProjectId(e.target.value)}
                        className="w-full rounded-lg border border-sky-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800"
                      >
                        {savedProjects.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.title} ({p.datasets.length} layers)
                          </option>
                        ))}
                      </select>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            handleUpdateExistingProject(
                              gpsTargetProjectId || activeProjectId || savedProjects[0].id
                            )
                          }
                          className="py-2 px-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-extrabold shadow-2xs"
                        >
                          Update Project
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleContinueProjectTrack(
                              gpsTargetProjectId || activeProjectId || savedProjects[0].id
                            )
                          }
                          className="py-2 px-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-extrabold shadow-2xs"
                        >
                          Continue Track
                        </button>
                      </div>
                    </div>
                  )}

                  {/* 2. Save as a New Project */}
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-600">
                      Save as New Project ({CLOUD_SAVE_COST.toFixed(2)} cr)
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={gpsNewProjectTitle}
                        onChange={(e) => setGpsNewProjectTitle(e.target.value)}
                        placeholder="New project name..."
                        className="flex-1 min-w-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus:outline-none focus:border-sky-400"
                      />
                      <button
                        type="button"
                        onClick={handleSaveGpsToNewProject}
                        className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold shrink-0"
                      >
                        Save New
                      </button>
                    </div>
                  </div>

                  {/* 3. Quick Save to Map Layers + Export + Share Live Toggle */}
                  <div className="space-y-2">
                    {(gpsPoints.length > 0 || gpsNotes.length > 0) && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            handleSaveGpsToMap();
                            setGpsProjectPanelOpen(false);
                          }}
                          className="w-full py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
                        >
                          Save Track &amp; Pins to Active Map Layers (Free)
                        </button>
                        <div className="grid grid-cols-3 gap-1.5">
                          {(['kmz', 'gpx', 'csv'] as const).map((fmt) => (
                            <button
                              key={fmt}
                              type="button"
                              onClick={() => handleExportGpsTrack(fmt)}
                              className="py-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-900 text-[11px] font-bold uppercase"
                            >
                              {fmt} ({MAP_EXPORT_COST.toFixed(2)})
                            </button>
                          ))}
                        </div>
                      </>
                    )}

                    {isAuthenticated && (
                      <label className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] font-semibold text-emerald-950 cursor-pointer">
                        <span>Share live trail with Web &amp; Approved Accounts</span>
                        <input
                          type="checkbox"
                          checked={shareLiveWithApproved}
                          onChange={(e) => {
                            const v = e.target.checked;
                            setShareLiveWithApproved(v);
                            try {
                              localStorage.setItem('my_geocenter_share_live_v1', String(v));
                            } catch {
                              // ignore
                            }
                          }}
                          className="rounded border-emerald-400 text-emerald-600 shrink-0"
                        />
                      </label>
                    )}
                  </div>
                </div>
              )}
            </>
          )}

          {/* Floating Go Online + Online Users Controls on Main Map (always visible when signed in) */}
          {isAuthenticated && !liveFeedDrawerOpen && (
            <div className="absolute top-[5.2rem] left-3 z-[425] flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={handleToggleGoOnline}
                className={`px-3 py-1.5 rounded-full backdrop-blur-md shadow-lg border flex items-center gap-1.5 text-xs font-extrabold transition active:scale-95 ${goOnline
                    ? 'bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-300/60'
                    : 'bg-white/95 hover:bg-emerald-50 text-slate-900 border-slate-300'
                  }`}
                title={
                  goOnline
                    ? 'You are ONLINE — tap to stop broadcasting live GPS'
                    : 'Go Online — broadcast your live GPS, speed & LSD even when minimized'
                }
              >
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${goOnline ? 'bg-white animate-pulse' : 'bg-slate-400'
                    }`}
                />
                <span>{goOnline ? 'Online (Live GPS)' : 'Go Online'}</span>
              </button>

              <button
                type="button"
                onClick={() => setLiveFeedDrawerOpen(true)}
                className="px-3 py-1.5 rounded-full bg-slate-900/90 hover:bg-slate-900 backdrop-blur-md text-white shadow-lg border border-emerald-400/40 flex items-center gap-2 text-xs font-bold transition"
                title="View online users & live GPS tracking on the map"
              >
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${liveTrackers.some((t) => t.isLive || t.isOnline)
                      ? 'bg-emerald-400 animate-pulse'
                      : 'bg-slate-400'
                    }`}
                />
                <span>
                  Online Users ({liveTrackers.filter((t) => t.isLive || t.isOnline).length})
                </span>
              </button>
            </div>
          )}

          {/* Live Online User Telemetry Inspector Card (opens when selecting any online user on map or list) */}
          {selectedOnlineUser && selectedOnlineUser.lat !== null && selectedOnlineUser.lng !== null && (() => {
            const u = selectedOnlineUser;
            const lat = u.lat!;
            const lng = u.lng!;
            const isOnlineNow = Boolean(u.isLive || u.isOnline);
            const speedMph = Math.round(u.speedKmh * 0.621371);
            const isSpeeding = Boolean(u.speedLimitKmh && u.speedKmh > u.speedLimitKmh + 5);
            const lsdDisplay = u.lsd || (() => {
              try { return gpsToLsd(lat, lng)?.parsed?.normalized || ''; } catch { return ''; }
            })();
            const nav = buildNavLinks(lat, lng);
            const trailDistM =
              u.trailPoints && u.trailPoints.length >= 2
                ? polylineLengthMeters(u.trailPoints.map((p) => L.latLng(p.lat, p.lng)))
                : 0;

            // Format DMS
            const toDms = (val: number, pos: string, neg: string) => {
              const abs = Math.abs(val);
              const d = Math.floor(abs);
              const mFull = (abs - d) * 60;
              const m = Math.floor(mFull);
              const s = ((mFull - m) * 60).toFixed(1);
              return `${d}° ${m}' ${s}" ${val >= 0 ? pos : neg}`;
            };

            // WGS-84 UTM Easting / Northing / Zone
            const utmZone = Math.floor((lng + 180) / 6) + 1;
            const utmHemi = lat >= 0 ? 'N' : 'S';
            const a = 6378137.0;
            const f = 1 / 298.257223563;
            const k0 = 0.9996;
            const e2 = 2 * f - f * f;
            const ep2 = e2 / (1 - e2);
            const rad = (deg: number) => (deg * Math.PI) / 180;
            const phi = rad(lat);
            const lam = rad(lng);
            const lam0 = rad((utmZone - 1) * 6 - 180 + 3);
            const N = a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
            const T = Math.tan(phi) ** 2;
            const C = ep2 * Math.cos(phi) ** 2;
            const A = Math.cos(phi) * (lam - lam0);
            const M =
              a *
              ((1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256) * phi -
                ((3 * e2) / 8 + (3 * e2 ** 2) / 32 + (45 * e2 ** 3) / 1024) * Math.sin(2 * phi) +
                ((15 * e2 ** 2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * phi) -
                ((35 * e2 ** 3) / 3072) * Math.sin(6 * phi));
            const utmEasting =
              k0 * N * (A + ((1 - T + C) * A ** 3) / 6 + ((5 - 18 * T + T ** 2 + 72 * C - 58 * ep2) * A ** 5) / 120) +
              500000;
            const utmNorthing =
              k0 *
                (M +
                  N *
                    Math.tan(phi) *
                    (A ** 2 / 2 +
                      ((5 - T + 9 * C + 4 * C ** 2) * A ** 4) / 24 +
                      ((61 - 58 * T + T ** 2 + 600 * C - 330 * ep2) * A ** 6) / 720)) +
              (lat < 0 ? 10000000 : 0);

            const secAgo = Math.max(0, Math.round((Date.now() - new Date(u.updatedAt).getTime()) / 1000));
            const agoLabel =
              secAgo < 10 ? 'Just now' : secAgo < 60 ? `${secAgo}s ago` : secAgo < 3600 ? `${Math.round(secAgo / 60)}m ago` : new Date(u.updatedAt).toLocaleTimeString();
            const startLsd = u.trailPoints?.[0]?.lsd || '';

            return (
              <div className="absolute bottom-24 md:bottom-14 right-3 left-3 sm:left-auto sm:w-[370px] z-[470] rounded-2xl overflow-hidden bg-slate-950/95 backdrop-blur-md text-white border border-emerald-400/40 shadow-2xl max-h-[68vh] flex flex-col">
                {/* Header */}
                <div className="px-3.5 py-2.5 bg-gradient-to-r from-slate-900 via-[#07334d] to-emerald-950 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-2.5 h-2.5 rounded-full shrink-0 ${isOnlineNow ? 'bg-emerald-400 animate-pulse' : 'bg-slate-400'
                          }`}
                      />
                      <span className="text-sm font-extrabold truncate">
                        {u.isSelf ? `${u.displayName} (You)` : u.displayName}
                      </span>
                    </div>
                    <div className="text-[10px] text-emerald-300 font-semibold flex items-center gap-2 mt-0.5 truncate">
                      <span>{isOnlineNow ? 'ONLINE • LIVE TRACKING' : 'LAST SEEN'}</span>
                      {u.organization && <span className="text-sky-300">• {u.organization}</span>}
                      <span className="text-slate-400">• {agoLabel}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => mapRef.current?.setView([lat, lng], 15, { animate: true })}
                      className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-cyan-300 transition"
                      title="Center map on user"
                    >
                      <Crosshair className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedOnlineUserId(null)}
                      className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-300 hover:text-white transition"
                      title="Close user telemetry"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Scrollable Telemetry Body */}
                <div className="p-3 space-y-2.5 overflow-y-auto text-xs">
                  {/* Speed + Speed Limit + Direction */}
                  <div className="grid grid-cols-3 gap-2">
                    <div className="rounded-xl bg-white/5 border border-white/10 p-2">
                      <div className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Speed</div>
                      <div className={`text-lg font-mono font-black leading-tight ${isSpeeding ? 'text-rose-400' : 'text-emerald-400'}`}>
                        {u.speedKmh} <span className="text-[10px] font-bold text-slate-400">km/h</span>
                      </div>
                      <div className="text-[10px] font-mono text-slate-400">{speedMph} mph</div>
                    </div>

                    <div className="rounded-xl bg-white/5 border border-white/10 p-2 flex flex-col justify-between">
                      <div className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Speed Limit</div>
                      {u.speedLimitKmh ? (
                        <div className="inline-flex items-center gap-1.5 mt-0.5">
                          <span className="px-1.5 py-0.5 rounded bg-white text-slate-950 font-mono font-black text-xs border border-slate-900">
                            MAX {u.speedLimitKmh}
                          </span>
                        </div>
                      ) : (
                        <div className="text-sm font-mono font-bold text-slate-500">—</div>
                      )}
                      <div className="text-[9px] text-slate-400 truncate" title={u.roadName || 'Off-road / Lease'}>
                        {u.roadName || 'Off-road / Lease'}
                      </div>
                    </div>

                    <div className="rounded-xl bg-white/5 border border-white/10 p-2">
                      <div className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Direction</div>
                      <div className="flex items-center gap-1 text-base font-mono font-black text-sky-300 leading-tight mt-0.5">
                        <Navigation
                          className="w-3.5 h-3.5 text-sky-400 shrink-0"
                          style={{ transform: `rotate(${(u.headingDeg ?? 0) - 45}deg)` }}
                        />
                        <span>{u.compass || '—'}</span>
                      </div>
                      <div className="text-[10px] font-mono text-slate-400">
                        {u.headingDeg !== null ? `${u.headingDeg}° True` : 'Stationary'}
                      </div>
                    </div>
                  </div>

                  {/* LSD + Elevation */}
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-xl bg-amber-500/10 border border-amber-400/30 p-2">
                      <div className="text-[9px] font-bold uppercase tracking-wider text-amber-300">Canadian LSD</div>
                      <div className="text-sm font-mono font-black text-amber-200 mt-0.5 truncate">
                        {lsdDisplay || 'Outside Western Canada'}
                      </div>
                      {startLsd && startLsd !== lsdDisplay && (
                        <div className="text-[9px] font-mono text-amber-300/75 truncate">
                          Start: {startLsd}
                        </div>
                      )}
                    </div>
                    <div className="rounded-xl bg-emerald-500/10 border border-emerald-400/30 p-2">
                      <div className="text-[9px] font-bold uppercase tracking-wider text-emerald-300">Elevation (DEM)</div>
                      <div className="text-sm font-mono font-black text-emerald-200 mt-0.5">
                        {selectedOnlineUserElev !== null
                          ? `${selectedOnlineUserElev} m (${Math.round(selectedOnlineUserElev * 3.28084)} ft)`
                          : 'Loading...'}
                      </div>
                      <div className="text-[9px] text-emerald-300/75">WGS 84 Ellipsoid</div>
                    </div>
                  </div>

                  {/* Full Coordinates (Lat/Lon, DMS, UTM Northing/Easting) */}
                  <div className="rounded-xl bg-white/5 border border-white/10 p-2.5 space-y-1 font-mono text-[10px]">
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-400">LAT / LON</span>
                      <span className="text-white font-bold">{lat.toFixed(6)}, {lng.toFixed(6)}</span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-400">DMS</span>
                      <span className="text-slate-200 truncate">{toDms(lat, 'N', 'S')}, {toDms(lng, 'E', 'W')}</span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-400">UTM ZONE {utmZone}{utmHemi}</span>
                      <span className="text-sky-300 font-bold">
                        N {utmNorthing.toFixed(1)} • E {utmEasting.toFixed(1)}
                      </span>
                    </div>
                  </div>

                  {/* Trail Distance & Points + Field Photo Pins */}
                  <div className="rounded-xl bg-white/5 border border-white/10 p-2.5 flex items-center justify-between text-[11px]">
                    <div>
                      <span className="text-slate-400">Trail: </span>
                      <span className="font-mono font-bold text-cyan-300">
                        {trailDistM > 0 ? formatDistance(trailDistM) : '0.00 km'}
                      </span>
                      <span className="text-slate-400"> ({u.trailPoints.length} pts)</span>
                    </div>
                    <div>
                      <span className="text-slate-400">Pins: </span>
                      <span className="font-mono font-bold text-amber-300">{u.pins.length}</span>
                    </div>
                  </div>

                  {u.pins.some((p) => p.photoData) && (
                    <div className="flex gap-1.5 overflow-x-auto pb-0.5">
                      {u.pins
                        .filter((p) => p.photoData)
                        .slice(-5)
                        .map((p, i) => (
                          <button
                            key={p.id || i}
                            type="button"
                            onClick={() => mapRef.current?.setView([p.lat, p.lng], 16, { animate: true })}
                            className="shrink-0 w-16 h-12 rounded-lg overflow-hidden border border-white/20 hover:border-sky-400 transition"
                            title={`${p.note} (${p.lsd || ''})`}
                          >
                            <img src={p.photoData} alt={p.note} className="w-full h-full object-cover" />
                          </button>
                        ))}
                    </div>
                  )}

                  {/* Quick Actions: Drive + Copy Full Telemetry */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-white/10">
                    <a
                      href={nav.google}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-bold"
                    >
                      Google ↗
                    </a>
                    <a
                      href={nav.apple}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[11px] font-bold"
                    >
                      Apple ↗
                    </a>
                    <a
                      href={nav.waze}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[11px] font-bold"
                    >
                      Waze ↗
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        const summary = [
                          `User: ${u.displayName} (${isOnlineNow ? 'ONLINE' : 'Last Seen'})`,
                          `Speed: ${u.speedKmh} km/h (${speedMph} mph)${u.speedLimitKmh ? ` | Limit: ${u.speedLimitKmh} km/h` : ''}`,
                          `Direction: ${u.compass || '—'}${u.headingDeg !== null ? ` (${u.headingDeg}°)` : ''}`,
                          lsdDisplay ? `LSD: ${lsdDisplay}` : '',
                          selectedOnlineUserElev !== null ? `Elevation: ${selectedOnlineUserElev} m (${Math.round(selectedOnlineUserElev * 3.28084)} ft)` : '',
                          `Lat/Lon: ${lat.toFixed(6)}, ${lng.toFixed(6)}`,
                          `UTM Zone ${utmZone}${utmHemi}: N ${utmNorthing.toFixed(2)}, E ${utmEasting.toFixed(2)}`,
                          `Trail: ${formatDistance(trailDistM)} (${u.trailPoints.length} pts, ${u.pins.length} pins)`,
                        ]
                          .filter(Boolean)
                          .join('\n');
                        navigator.clipboard?.writeText(summary).catch(() => { });
                        notify(`Copied live telemetry for ${u.displayName}!`);
                      }}
                      className="ml-auto px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold"
                    >
                      Copy Info
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Live Sync & Online Users Drawer (Phone -> Web Live Trails & Approved Saved Lines) */}
          {liveFeedDrawerOpen && (
            <div className="absolute top-3 left-3 right-3 sm:right-auto sm:w-92 z-[465] bg-white/96 backdrop-blur-md rounded-2xl border border-slate-200 shadow-2xl p-3.5 space-y-3 max-h-[calc(100%-6rem)] overflow-y-auto">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                  <Users className="w-4 h-4 text-emerald-600" />
                  Online Users &amp; Live Tracking
                </span>
                <button
                  type="button"
                  onClick={() => setLiveFeedDrawerOpen(false)}
                  className="text-slate-400 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {!isAuthenticated ? (
                <p className="text-xs text-slate-500">
                  Sign in to see online users on the map, inspect their live speed, direction, LSD &amp; elevation, and view approved connected accounts&apos; saved lines.
                </p>
              ) : (
                <>
                  {/* Online & Recent Trackers */}
                  <div className="space-y-1.5">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 flex items-center justify-between">
                      <span>Online &amp; Tracked Users ({liveTrackers.length})</span>
                      <span className="text-emerald-600">
                        {liveTrackers.filter((t) => t.isLive || t.isOnline).length} online
                      </span>
                    </div>
                    {liveTrackers.length === 0 ? (
                      <div className="p-2.5 rounded-xl bg-slate-50 border border-dashed border-slate-200 text-[11px] text-slate-500">
                        Start <strong>GPS Recorder</strong> on your phone app (or have an approved teammate start recording) to track online users, speed, heading &amp; live trails right here!
                      </div>
                    ) : (
                      liveTrackers.map((tr) => {
                        const isOnlineNow = Boolean(tr.isLive || tr.isOnline);
                        const isSelected = selectedOnlineUserId === tr.userId;
                        return (
                          <div
                            key={tr.userId}
                            className={`p-2.5 rounded-xl border space-y-1.5 text-xs transition ${isSelected
                                ? 'bg-emerald-50/90 border-emerald-400 shadow-xs'
                                : 'bg-slate-50 border-slate-200'
                              }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="font-bold text-slate-900 truncate flex items-center gap-1.5">
                                <span
                                  className={`w-2 h-2 rounded-full shrink-0 ${isOnlineNow ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
                                    }`}
                                />
                                <span className="truncate">{tr.isSelf ? 'My Account (You)' : tr.displayName}</span>
                              </div>
                              <span className="text-[10px] font-mono font-bold text-emerald-700 shrink-0">
                                {tr.lat !== null ? `${tr.speedKmh} km/h ${tr.compass}` : isOnlineNow ? 'Online' : 'Offline'}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                              {tr.relation === 'connected' && (
                                <span className="px-1.5 py-0.5 rounded-full bg-sky-100 text-sky-800 font-bold">
                                  Connected
                                </span>
                              )}
                              {tr.relation === 'company' && (
                                <span className="px-1.5 py-0.5 rounded-full bg-indigo-100 text-indigo-800 font-bold">
                                  Company
                                </span>
                              )}
                              {tr.organization && (
                                <span className="text-slate-600 font-semibold truncate max-w-[140px]">
                                  {tr.organization}
                                </span>
                              )}
                              {tr.email && !tr.isSelf && (
                                <span className="text-slate-400 truncate max-w-[150px]">{tr.email}</span>
                              )}
                            </div>
                            <div className="text-[10px] font-mono text-slate-500 flex flex-wrap gap-2">
                              {tr.lsd && <span className="text-sky-700 font-bold">{tr.lsd}</span>}
                              {tr.roadName && <span className="text-slate-600 truncate max-w-[140px]">{tr.roadName}</span>}
                              {tr.trailPoints.length > 0 && <span>{tr.trailPoints.length} pts</span>}
                              {tr.pins.length > 0 && <span>{tr.pins.length} pins</span>}
                            </div>
                            {tr.lat !== null && tr.lng !== null ? (
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedOnlineUserId(tr.userId);
                                    mapRef.current?.setView([tr.lat!, tr.lng!], 14, { animate: true });
                                    setLiveFeedDrawerOpen(false);
                                  }}
                                  className="flex-1 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold"
                                >
                                  Track &amp; Show Full Info
                                </button>
                              </div>
                            ) : (
                              <div className="text-[10px] text-slate-400 italic">
                                {isOnlineNow ? 'Online now — waiting for GPS fix' : 'No GPS location shared yet'}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>

                  {/* Approved Connected Accounts' Saved Lines & Layers */}
                  <div className="space-y-1.5 pt-2 border-t border-slate-100">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        Approved Saved Lines &amp; Info ({approvedDatasets.length})
                      </span>
                      {approvedDatasets.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            skipNextAutoFitRef.current = true;
                            setDatasets((prev) => {
                              const seen = new Set(prev.map((x) => x.id));
                              const merged = [...prev];
                              for (const ds of approvedDatasets) {
                                if (!seen.has(ds.id)) merged.push(ds);
                              }
                              return merged;
                            });
                            notify(`Loaded ${approvedDatasets.length} approved saved lines & layers onto map.`);
                            setLiveFeedDrawerOpen(false);
                          }}
                          className="text-[10px] font-bold text-emerald-700 hover:underline"
                        >
                          Load All onto Map
                        </button>
                      )}
                    </div>
                    {approvedDatasets.length === 0 ? (
                      <div className="p-2.5 rounded-xl bg-slate-50 border border-dashed border-slate-200 text-[11px] text-slate-500">
                        No saved lines from approved connected accounts yet. Link accounts in the <strong>Connect</strong> tab!
                      </div>
                    ) : (
                      <div className="space-y-1.5 max-h-48 overflow-y-auto">
                        {approvedDatasets.map((ds) => {
                          const alreadyLoaded = datasets.some((x) => x.id === ds.id);
                          return (
                            <div
                              key={ds.id}
                              className="p-2 rounded-xl bg-white border border-slate-200 flex items-center justify-between gap-2 text-[11px]"
                            >
                              <div className="min-w-0">
                                <div className="font-bold text-slate-900 truncate">{ds.name}</div>
                                <div className="text-[10px] text-slate-500">
                                  {ds.sourceFormat} · {ds.featureCount} features
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  skipNextAutoFitRef.current = true;
                                  setDatasets((prev) =>
                                    prev.some((x) => x.id === ds.id) ? prev : [...prev, ds]
                                  );
                                  handleZoomToDataset(ds);
                                  setLiveFeedDrawerOpen(false);
                                }}
                                className={`px-2.5 py-1 rounded-lg font-bold shrink-0 ${alreadyLoaded
                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                    : 'bg-sky-600 hover:bg-sky-500 text-white'
                                  }`}
                              >
                                {alreadyLoaded ? 'Zoom' : 'Show'}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* Offline Field Cache Drawer */}
          {offlineDrawerOpen && (
            <div className="absolute top-3 left-3 right-3 sm:right-auto sm:w-84 z-[460] bg-white/96 backdrop-blur-md rounded-2xl border border-slate-200 shadow-2xl p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                  <WifiOff className="w-4 h-4 text-indigo-600" />
                  Offline Field Cache
                </span>
                <button
                  type="button"
                  onClick={() => setOfflineDrawerOpen(false)}
                  className="text-slate-400 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-[11px] text-slate-600 leading-snug">
                Cache the current map area&apos;s tiles, active layers, pipelines &amp; Saved LSDs on your phone before heading out of cell service.
              </p>

              <button
                type="button"
                disabled={offlineBusy}
                onClick={handleCacheAreaOffline}
                className="w-full py-2.5 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white text-xs font-bold shadow-xs transition"
              >
                {offlineBusy
                  ? `Caching tiles (${offlineProgress?.done ?? 0}/${offlineProgress?.total ?? 0})...`
                  : 'Download Current Area for Offline (Free)'}
              </button>

              {offlineBusy && offlineProgress && offlineProgress.total > 0 && (
                <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full bg-indigo-600 transition-all"
                    style={{ width: `${Math.round((offlineProgress.done / offlineProgress.total) * 100)}%` }}
                  />
                </div>
              )}

              {offlinePack && (
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-2.5 space-y-2 text-[11px]">
                  <div className="font-bold text-emerald-900">
                    Offline Pack Ready · {offlinePack.tileCount} map tiles cached
                  </div>
                  <div className="text-emerald-800">
                    {offlinePack.datasets.length} layers · {offlinePack.savedLocations.length} Saved LSDs · Saved{' '}
                    {new Date(offlinePack.savedAt).toLocaleTimeString()}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleRestoreOfflinePack}
                      className="flex-1 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white font-bold"
                    >
                      Restore Pack
                    </button>
                    <button
                      type="button"
                      onClick={handleClearOfflineCache}
                      className="py-1.5 px-2.5 rounded-lg bg-white border border-rose-200 text-rose-600 font-bold hover:bg-rose-50"
                    >
                      Clear
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* On-Map Live Highway Camera & Link Viewer Overlay */}
          {onMapPreview && (
            <div className="absolute top-16 left-1/2 -translate-x-1/2 z-[620] w-[94%] max-w-lg bg-slate-950/95 backdrop-blur-md rounded-2xl border border-white/15 shadow-2xl overflow-hidden text-white">
              <div className="px-3.5 py-2.5 bg-slate-900 border-b border-white/10 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Camera className="w-4 h-4 text-sky-400 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold truncate">{onMapPreview.title}</div>
                    {onMapPreview.subtitle && (
                      <div className="text-[10px] text-slate-400 truncate">{onMapPreview.subtitle}</div>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {onMapPreview.isImage && (
                    <button
                      type="button"
                      onClick={() =>
                        setOnMapPreview((prev) => (prev ? { ...prev, refreshTs: Date.now() } : null))
                      }
                      className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-bold flex items-center gap-1 transition"
                      title="Refresh live camera image"
                    >
                      <RefreshCw className="w-3 h-3 text-sky-400" />
                      Refresh
                    </button>
                  )}
                  <a
                    href={onMapPreview.url}
                    target="_blank"
                    rel="noreferrer"
                    className="px-2 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-[11px] font-bold transition"
                  >
                    Tab ↗
                  </a>
                  <button
                    type="button"
                    onClick={() => setOnMapPreview(null)}
                    className="p-1 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200"
                    title="Close viewer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <div className="bg-black flex items-center justify-center">
                {onMapPreview.isImage ? (
                  <img
                    src={`${onMapPreview.url}${onMapPreview.url.includes('?') ? '&' : '?'}t=${onMapPreview.refreshTs}`}
                    alt={onMapPreview.title}
                    className="w-full max-h-[52vh] object-contain"
                  />
                ) : (
                  <iframe
                    src={onMapPreview.url}
                    title={onMapPreview.title}
                    className="w-full h-[52vh] bg-white border-0"
                  />
                )}
              </div>
            </div>
          )}

          {/* Selected Well / Pipeline / Feature Export Card */}
          {selectedFeature && (
            <div className="absolute bottom-3 right-3 z-[400] w-80 bg-white/95 backdrop-blur-sm rounded-xl border border-slate-200 shadow-xl overflow-hidden">
              <div className="px-3.5 py-2.5 bg-slate-900 text-white flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[10px] uppercase tracking-wider text-sky-400 font-semibold">
                    Selected {selectedFeature.sourceFormat}
                  </div>
                  <div className="text-xs font-bold truncate">
                    {String(
                      selectedFeature.feature.properties?.Company ||
                      selectedFeature.feature.properties?.name ||
                      selectedFeature.layerName
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedFeature(null)}
                  className="p-1 rounded text-slate-300 hover:text-white hover:bg-white/10 shrink-0"
                  title="Close"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="p-3 space-y-3">
                {(() => {
                  const selLen = computeFeatureCollectionLengthMeters({
                    type: 'FeatureCollection',
                    features: [selectedFeature.feature],
                  });
                  if (selLen <= 0) return null;
                  return (
                    <div className="rounded-lg bg-sky-50 border border-sky-200 px-2.5 py-1.5 flex items-center justify-between text-xs">
                      <span className="font-semibold text-sky-900">
                        Length: <span className="font-mono">{formatPipelineDistance(selLen)}</span>
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            const matchDs = datasets.find((d) => d.name === selectedFeature.layerName);
                            if (matchDs) startEditingLineLayer(matchDs, 0);
                          }}
                          className="px-2 py-0.5 rounded bg-pink-600 hover:bg-pink-500 text-white text-[11px] font-semibold flex items-center gap-1"
                          title="Edit trail: move points, cut bad sections, or add new portions"
                        >
                          <Pencil className="w-3 h-3" />
                          Edit Line
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const ds = buildSelectedFeatureDataset();
                            if (ds) setElevationDataset(ds);
                          }}
                          className="px-2 py-0.5 rounded bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold flex items-center gap-1"
                        >
                          <Mountain className="w-3 h-3" />
                          Elevation
                        </button>
                      </div>
                    </div>
                  );
                })()}

                {/* Attached Photo Preview + Camera / Computer Upload + One-Tap Navigation */}
                {(() => {
                  const p = selectedFeature.feature.properties || {};
                  const photoSrc =
                    typeof p.Photo_Data === 'string' && p.Photo_Data.startsWith('data:image/')
                      ? p.Photo_Data
                      : '';
                  const g = selectedFeature.feature.geometry;
                  let navLat: number | null = null;
                  let navLng: number | null = null;
                  if (g?.type === 'Point' && Array.isArray(g.coordinates) && g.coordinates.length >= 2) {
                    navLng = Number(g.coordinates[0]);
                    navLat = Number(g.coordinates[1]);
                  } else if (g?.type === 'LineString' && Array.isArray(g.coordinates) && g.coordinates[0]) {
                    navLng = Number(g.coordinates[0][0]);
                    navLat = Number(g.coordinates[0][1]);
                  }
                  const nav =
                    navLat !== null && navLng !== null && Number.isFinite(navLat) && Number.isFinite(navLng)
                      ? buildNavLinks(navLat, navLng)
                      : null;

                  const liveLinkUrl =
                    typeof p.Live_Camera === 'string' && p.Live_Camera.startsWith('http')
                      ? p.Live_Camera
                      : typeof p.Details === 'string' && p.Details.startsWith('http')
                        ? p.Details
                        : '';

                  return (
                    <div className="space-y-2">
                      {liveLinkUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            setOnMapPreview({
                              title: String(p.Name || selectedFeature.layerName),
                              subtitle: [p.Province, p.Source].filter(Boolean).join(' · '),
                              url: liveLinkUrl,
                              isImage:
                                liveLinkUrl.includes('/map/Cctv/') ||
                                /\.(jpe?g|png|webp)(\?|$)/i.test(liveLinkUrl),
                              refreshTs: Date.now(),
                            })
                          }
                          className="w-full py-2 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-xs transition"
                        >
                          <Camera className="w-3.5 h-3.5 text-sky-400" />
                          {liveLinkUrl.includes('/map/Cctv/') ||
                            /\.(jpe?g|png|webp)(\?|$)/i.test(liveLinkUrl)
                            ? 'View Live Highway Camera on Map'
                            : 'Open Details on Map'}
                        </button>
                      )}
                      {photoSrc && (
                        <img
                          src={photoSrc}
                          alt="Attached point photo"
                          className="w-full h-28 object-cover rounded-lg border border-slate-200"
                        />
                      )}
                      {nav && (
                        <div className="flex items-center gap-1 text-[11px]">
                          <a
                            href={nav.google}
                            target="_blank"
                            rel="noreferrer"
                            className="flex-1 py-1.5 px-2 rounded-lg bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-900 font-bold flex items-center justify-center gap-1"
                          >
                            <Navigation className="w-3 h-3 text-sky-600" />
                            Google
                          </a>
                          <a
                            href={nav.apple}
                            target="_blank"
                            rel="noreferrer"
                            className="py-1.5 px-2.5 rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 font-bold"
                          >
                            Apple
                          </a>
                          <a
                            href={nav.waze}
                            target="_blank"
                            rel="noreferrer"
                            className="py-1.5 px-2.5 rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 font-bold"
                          >
                            Waze
                          </a>
                        </div>
                      )}
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => triggerPhotoAttach('selected', true)}
                          className="flex-1 py-1.5 px-2 rounded-lg bg-slate-50 hover:bg-sky-50 border border-slate-200 text-[11px] font-bold text-slate-700 flex items-center justify-center gap-1"
                        >
                          <Camera className="w-3.5 h-3.5 text-sky-600" />
                          Take Photo
                        </button>
                        <button
                          type="button"
                          onClick={() => triggerPhotoAttach('selected', false)}
                          className="flex-1 py-1.5 px-2 rounded-lg bg-slate-50 hover:bg-sky-50 border border-slate-200 text-[11px] font-bold text-slate-700 flex items-center justify-center gap-1"
                        >
                          <ImagePlus className="w-3.5 h-3.5 text-teal-600" />
                          Upload Photo
                        </button>
                      </div>
                    </div>
                  );
                })()}

                <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 text-[11px]">
                  {Object.entries(selectedFeature.feature.properties || {})
                    .filter(([k]) => k !== 'Photo_Data')
                    .map(([k, v]) => (
                      <div key={k} className="py-1 flex items-start justify-between gap-2">
                        <span className="font-semibold text-slate-500 shrink-0">{k}</span>
                        <span className="text-slate-900 text-right break-all font-mono">
                          {String(v ?? '—')}
                        </span>
                      </div>
                    ))}
                </div>

                {/* Export Entire Info to Workspace */}
                <button
                  type="button"
                  onClick={handleSendSelectedToWorkspace}
                  className="w-full py-2 rounded-lg bg-slate-100 hover:bg-sky-50 border border-slate-200 hover:border-sky-300 text-xs font-semibold text-slate-800 flex items-center justify-center gap-1.5 transition"
                >
                  <Plus className="w-3.5 h-3.5 text-sky-600" />
                  Save to Workspace ({FEATURE_WORKSPACE_COST.toFixed(2)} cr)
                </button>

                {/* Direct Export to KML / KMZ / GPX / CSV / Excel / GeoJSON */}
                <div className="flex items-center gap-1.5">
                  <select
                    value={selectedExportFmt}
                    onChange={(e) =>
                      setSelectedExportFmt(
                        e.target.value as 'kml' | 'kmz' | 'gpx' | 'csv' | 'xlsx' | 'geojson'
                      )
                    }
                    className="flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-800"
                  >
                    <option value="kmz">KMZ (.kmz)</option>
                    <option value="kml">KML (.kml)</option>
                    <option value="gpx">GPX (.gpx)</option>
                    <option value="csv">Clean CSV (.csv)</option>
                    <option value="xlsx">Excel (.xlsx)</option>
                    <option value="geojson">GeoJSON (.geojson)</option>
                  </select>
                  <button
                    type="button"
                    onClick={handleExportSelectedFeature}
                    className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-sky-600 to-teal-600 hover:from-sky-500 hover:to-teal-500 text-white text-xs font-semibold flex items-center gap-1 shrink-0 shadow-2xs"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export ({FEATURE_EXPORT_COST.toFixed(2)} cr)
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Floating Cursor Snow Depth Tooltip (when hovering with Snow Overlay active) */}
          {hasSnowOverlay && snowHover?.visible && snowHover.available && (
            <div
              style={{
                left: `${Math.min(snowHover.x + 16, window.innerWidth - 190)}px`,
                top: `${Math.max(12, snowHover.y - 42)}px`,
              }}
              className="absolute z-[420] pointer-events-none px-2.5 py-1.5 rounded-xl bg-slate-900/90 backdrop-blur-xs text-white shadow-lg border border-sky-400/40 flex items-center gap-1.5 text-[11px] font-semibold whitespace-nowrap"
            >
              <span className="text-sky-300">❄</span>
              <span className="font-mono">
                {snowHover.depthCm !== undefined && snowHover.depthCm > 0
                  ? `${snowHover.depthCm} cm (${snowHover.depthIn} in)`
                  : '0 cm (No snow)'}
              </span>
            </div>
          )}

          {/* Live Driving Telemetry HUD (shown on map while GPS Recording is active — never forces map centering) */}
          {gpsRecording && (
            <div className="absolute top-[5.2rem] left-1/2 -translate-x-1/2 z-[430] pointer-events-auto flex items-center gap-2 px-3 py-1.5 rounded-2xl bg-slate-950/92 backdrop-blur-md text-white shadow-xl border border-cyan-400/40 max-w-[94vw]">
              {!isOnline && (
                <span className="px-1.5 py-0.5 rounded-md bg-amber-500/20 border border-amber-400/50 text-amber-300 text-[9px] font-extrabold uppercase tracking-wider shrink-0">
                  Offline GPS
                </span>
              )}
              {/* Live Speed */}
              <div className="flex items-baseline gap-1 pr-2 border-r border-white/15">
                <span
                  className={`text-lg font-mono font-black leading-none ${gpsSpeedLimit?.kmh && gpsSpeedKmh > gpsSpeedLimit.kmh + 5
                      ? 'text-rose-400'
                      : 'text-emerald-400'
                    }`}
                >
                  {gpsSpeedKmh}
                </span>
                <span className="text-[9px] font-bold text-slate-400 uppercase">km/h</span>
              </div>

              {/* Official-style Speed Limit Sign */}
              {gpsSpeedLimit?.kmh && (
                <div
                  className="px-1.5 py-0.5 rounded-md bg-white text-slate-950 border-2 border-slate-900 text-center leading-none shrink-0"
                  title={gpsSpeedLimit.roadName ? `${gpsSpeedLimit.roadName} speed limit` : 'Speed limit'}
                >
                  <div className="text-[7px] font-black uppercase">MAX</div>
                  <div className="text-xs font-mono font-black">{gpsSpeedLimit.kmh}</div>
                </div>
              )}

              {/* Direction Traveled */}
              <div className="flex items-center gap-1 text-xs font-mono font-bold text-sky-300 shrink-0">
                <Navigation
                  className="w-3.5 h-3.5 text-sky-400 transition-transform"
                  style={{
                    transform: `rotate(${(gpsHeadingDeg ?? 0) - 45}deg)`,
                  }}
                />
                <span>{gpsCompass || '—'}</span>
                {gpsHeadingDeg !== null && (
                  <span className="text-[10px] text-slate-400 hidden sm:inline">{gpsHeadingDeg}°</span>
                )}
              </div>

              {/* Live Auto-Updating LSD */}
              {gpsLastLsd && (
                <div className="pl-2 border-l border-white/15 font-mono text-[11px] font-extrabold text-amber-300 truncate max-w-[120px]">
                  {gpsLastLsd}
                </div>
              )}

              {/* Optional manual "Jump to my GPS" button — map never auto-centers unless tapped */}
              {gpsPoints.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const last = gpsPoints[gpsPoints.length - 1];
                    if (last) mapRef.current?.panTo([last.lat, last.lng], { animate: true });
                  }}
                  className="ml-0.5 p-1 rounded-lg bg-white/10 hover:bg-white/20 text-cyan-300 transition shrink-0"
                  title="Jump map to your current GPS position"
                >
                  <Crosshair className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          {/* Bottom-Left Live Coordinates, Offline Status, Weather & Snow Depth HUD (leaves room for GEO Dude on right) */}
          <div className="absolute bottom-20 md:bottom-4 left-3 right-16 sm:right-44 z-[400] flex flex-wrap items-center gap-1.5 pointer-events-none">
            <div className="px-2.5 py-1 rounded-lg bg-slate-900/80 backdrop-blur-xs text-white font-mono text-[10px] sm:text-[11px]">
              {cursorCoords.lat.toFixed(5)}, {cursorCoords.lng.toFixed(5)} • Z{cursorCoords.zoom} • WGS 84
            </div>
            {!isOnline && (
              <div className="pointer-events-auto px-2.5 py-1 rounded-lg bg-amber-600/95 text-white text-[10px] sm:text-[11px] font-bold shadow-md flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
                Offline • Satellite GPS Ready
              </div>
            )}
            {offlineSyncQueue.length > 0 && (
              <button
                type="button"
                onClick={() => flushOfflineSyncQueue(false)}
                disabled={offlineSyncing}
                className="pointer-events-auto px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] sm:text-[11px] font-bold shadow-md transition"
                title="Sync saved offline tracks & projects to your cloud account"
              >
                {offlineSyncing
                  ? 'Syncing...'
                  : isOnline
                    ? `Sync Offline (${offlineSyncQueue.length})`
                    : `Queued Offline (${offlineSyncQueue.length})`}
              </button>
            )}
            {weatherOn && (
              <div className="pointer-events-auto px-2.5 py-1 rounded-lg bg-slate-900/90 backdrop-blur-xs text-white text-[10px] sm:text-[11px] border border-cyan-400/50 flex items-center gap-2 shadow-md">
                <Wind className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                {weatherHover?.available ? (
                  <span className="font-mono">
                    {weatherHover.speedKmh} km/h {weatherHover.compass}
                    {weatherHover.gustsKmh ? ` (G ${weatherHover.gustsKmh})` : ''} · {weatherHover.tempC}°C · {weatherHover.condition}
                  </span>
                ) : (
                  <span className="font-mono text-cyan-200">Loading live wind...</span>
                )}
                <button
                  type="button"
                  onClick={() => handleToggleWeatherMaster(false)}
                  className="ml-0.5 px-1.5 py-0.5 rounded bg-white/15 hover:bg-rose-500 text-[10px] font-bold transition"
                  title="Turn Weather Off"
                >
                  Off
                </button>
              </div>
            )}
            {hasSnowOverlay && snowHover && (
              <div className="px-2.5 py-1 rounded-lg bg-sky-900/90 backdrop-blur-xs text-sky-100 font-mono text-[10px] sm:text-[11px] border border-sky-400/40 flex items-center gap-1.5">
                <span>❄</span>
                {snowHover.loading && !snowHover.available ? (
                  <span>Reading snow...</span>
                ) : snowHover.available ? (
                  <span>
                    Snow:{' '}
                    {snowHover.depthCm && snowHover.depthCm > 0
                      ? `${snowHover.depthCm} cm (${snowHover.depthIn} in)`
                      : '0 cm'}
                  </span>
                ) : (
                  <span>No snow data here</span>
                )}
              </div>
            )}
          </div>

          {/* Desktop Centered Bottom Middle Menu Button (Mobile uses the raised center bottom-bar button) */}
          <div className="hidden md:flex absolute bottom-5 left-1/2 -translate-x-1/2 z-[450] items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setMenuSection('tools');
                setMapMenuOpen((v) => !v);
              }}
              className="px-5 py-3 rounded-full bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold shadow-2xl shadow-slate-900/35 ring-2 ring-white/80 flex items-center gap-2.5 transition active:scale-95"
            >
              <SlidersHorizontal className="w-4 h-4 text-sky-400" />
              <span>Map Menu &amp; Options</span>
              {(vectorDatasets.length > 0 || overlays.length > 0 || savedLocations.length > 0) && (
                <span className="px-2 py-0.5 rounded-full bg-sky-500 text-white text-[11px] font-mono">
                  {vectorDatasets.length + overlays.length + savedLocations.length}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Slide-Over Active Layers & Saved Locations Drawer (only shown when opened from Menu) */}
        {sidebarOpen && (
          <aside className="absolute top-0 right-0 bottom-0 z-[500] w-full sm:w-84 bg-white/98 backdrop-blur-md shadow-2xl border-l border-slate-200 p-4 pb-24 md:pb-4 flex flex-col gap-4 overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 pb-2.5 -mt-1">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Layers className="w-4 h-4 text-sky-600" />
                Layers &amp; Saved Locations
              </div>
              <button
                type="button"
                onClick={() => setSidebarOpen(false)}
                className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700"
                title="Close panel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {/* Place / Coordinate Search */}
            <form onSubmit={handleLocationSearch} className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search place or lat, lon..."
                className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 bg-white text-xs focus:outline-none focus:border-sky-400"
              />
              {searching && (
                <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-sky-600">
                  ...
                </span>
              )}
            </form>

            {/* Saved Locations (LSD & GPS) Menu */}
            <div className="space-y-2 border-b border-slate-200 pb-3">
              <div className="flex items-center justify-between gap-1">
                <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-600">
                  <MapPin className="w-3.5 h-3.5 text-sky-600" />
                  Saved Locations ({savedLocations.length})
                </div>
                {savedLocations.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSavedLocations([]);
                      setSelectedLocationId(null);
                      setActiveLsd(null);
                      try {
                        localStorage.removeItem(SAVED_LOCATIONS_KEY);
                      } catch {
                        // ignore
                      }
                    }}
                    className="text-[10px] font-semibold text-slate-400 hover:text-rose-600"
                  >
                    Clear all
                  </button>
                )}
              </div>

              {savedLocations.length === 0 ? (
                <p className="text-[11px] text-slate-400 bg-white rounded-xl border border-dashed border-slate-200 p-2.5">
                  Right-click anywhere on the map or search an LSD above to save locations here.
                </p>
              ) : (
                <div className="space-y-1.5 max-h-48 overflow-y-auto pr-0.5">
                  {savedLocations.map((loc) => {
                    const isSel = selectedLocationId === loc.id;
                    return (
                      <div
                        key={loc.id}
                        onClick={() => {
                          setSelectedLocationId(loc.id);
                          setActiveLsd(loc.lsdResult);
                          const box =
                            loc.lsdResult.lsdBox ??
                            loc.lsdResult.quarterBox ??
                            loc.lsdResult.sectionBox;
                          if (mapRef.current && box) {
                            mapRef.current.fitBounds(
                              [
                                [box.south, box.west],
                                [box.north, box.east],
                              ],
                              { padding: [60, 60], maxZoom: 16 }
                            );
                          }
                        }}
                        className={`rounded-xl border p-2.5 cursor-pointer transition space-y-1.5 ${isSel
                            ? 'bg-sky-50 border-sky-400 shadow-2xs'
                            : 'bg-white border-slate-200 hover:border-sky-300'
                          }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-mono font-bold text-xs text-sky-800 truncate">
                            {loc.normalized}
                          </span>
                          <span className="text-[10px] font-mono text-slate-400 shrink-0">
                            {loc.quarter} · Sec {loc.section}
                          </span>
                        </div>
                        <div className="text-[10px] font-mono text-slate-500">
                          {loc.lat.toFixed(5)}, {loc.lng.toFixed(5)}
                        </div>
                        {isSel && (
                          <div className="space-y-1.5 pt-1 border-t border-sky-200/80">
                            {loc.photoData && (
                              <img
                                src={loc.photoData}
                                alt={loc.normalized}
                                className="w-full h-24 object-cover rounded-lg border border-slate-200"
                              />
                            )}
                            {/* One-Tap Drive to LSD Navigation */}
                            {(() => {
                              const nav = buildNavLinks(loc.lat, loc.lng);
                              return (
                                <div
                                  className="flex items-center gap-1 text-[10px]"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <a
                                    href={nav.google}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="flex-1 py-1 px-2 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-900 font-bold flex items-center justify-center gap-1"
                                  >
                                    <Navigation className="w-3 h-3 text-emerald-700" />
                                    Drive (Google)
                                  </a>
                                  <a
                                    href={nav.apple}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="py-1 px-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 font-bold"
                                  >
                                    Apple
                                  </a>
                                  <a
                                    href={nav.waze}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="py-1 px-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 font-bold"
                                  >
                                    Waze
                                  </a>
                                </div>
                              );
                            })()}
                            {/* Attach Photo from Phone Camera or Computer */}
                            <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                              <button
                                type="button"
                                onClick={() => triggerPhotoAttach({ savedLocId: loc.id }, true)}
                                className="flex-1 py-1 px-2 rounded-lg bg-white hover:bg-sky-50 border border-slate-200 text-slate-700 text-[10px] font-bold flex items-center justify-center gap-1"
                              >
                                <Camera className="w-3 h-3 text-sky-600" />
                                Take Photo
                              </button>
                              <button
                                type="button"
                                onClick={() => triggerPhotoAttach({ savedLocId: loc.id }, false)}
                                className="flex-1 py-1 px-2 rounded-lg bg-white hover:bg-sky-50 border border-slate-200 text-slate-700 text-[10px] font-bold flex items-center justify-center gap-1"
                              >
                                <ImagePlus className="w-3 h-3 text-teal-600" />
                                Upload Photo
                              </button>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleSaveLocationToLayer(loc);
                                }}
                                className="flex-1 py-1 px-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold flex items-center justify-center gap-1"
                              >
                                <Plus className="w-3 h-3" />
                                Save to Layer
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteSavedLocation(loc.id);
                                }}
                                className="py-1 px-2 rounded-lg bg-white hover:bg-rose-50 border border-rose-200 text-rose-600 text-[11px] font-semibold flex items-center gap-1"
                                title="Delete saved location"
                              >
                                <Trash2 className="w-3 h-3" />
                                Delete
                              </button>
                            </div>
                            <a
                              href={
                                loc.meridian.includes('4') || loc.meridian.includes('5') || loc.meridian.includes('6')
                                  ? 'https://alta.registries.gov.ab.ca/spinii/logon.aspx'
                                  : 'https://apps.isc.ca/LAND2/Login'
                              }
                              target="_blank"
                              rel="noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="block text-center py-1 px-2 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-[10px] font-semibold"
                            >
                              Check Private Land Title ({loc.meridian.includes('4') || loc.meridian.includes('5') || loc.meridian.includes('6') ? 'Alberta SPIN2' : 'SK ISC'}) ↗
                            </a>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="space-y-2.5 flex-1">
              <div className="flex items-center justify-between gap-1">
                <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  <Layers className="w-3.5 h-3.5" />
                  Active Layers ({vectorDatasets.length + overlays.length})
                </div>
                <div className="flex items-center gap-2">
                  {vectorDatasets.length >= 2 && (
                    <button
                      type="button"
                      onClick={() => {
                        setCombineIds(new Set(vectorDatasets.map((d) => d.id)));
                        setCombineName('Combined Layers');
                        setCombineOpen((v) => !v);
                      }}
                      className="text-xs font-semibold text-sky-700 hover:underline flex items-center gap-0.5"
                      title="Combine multiple layers into one"
                    >
                      <GitMerge className="w-3 h-3" /> Combine
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setCreatingFolderParent(creatingFolderParent === null ? undefined : null);
                      setNewFolderName('');
                    }}
                    className="text-xs font-semibold text-amber-700 hover:underline flex items-center gap-0.5"
                    title="Create a new main folder"
                  >
                    <FolderPlus className="w-3.5 h-3.5" /> Folder
                  </button>
                  <button
                    type="button"
                    onClick={() => setAddDataOpen(true)}
                    className="text-xs font-semibold text-emerald-700 hover:underline flex items-center gap-0.5"
                  >
                    <Plus className="w-3 h-3" /> Add
                  </button>
                </div>
              </div>

              {/* Inline New Main Folder Creator */}
              {creatingFolderParent === null && (
                <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 flex items-center gap-1.5">
                  <FolderPlus className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <input
                    type="text"
                    autoFocus
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleCreateLayerFolder(null);
                      if (e.key === 'Escape') setCreatingFolderParent(undefined);
                    }}
                    placeholder="Main folder name..."
                    className="flex-1 min-w-0 rounded-lg border border-amber-300 bg-white px-2 py-1 text-xs focus:outline-none focus:border-amber-500"
                  />
                  <button
                    type="button"
                    onClick={() => handleCreateLayerFolder(null)}
                    className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-bold"
                  >
                    Add
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreatingFolderParent(undefined)}
                    className="p-1 text-slate-400 hover:text-slate-700"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {combineOpen && vectorDatasets.length >= 2 && (
                <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 space-y-2 text-xs">
                  <div className="font-bold text-sky-900 flex items-center justify-between">
                    <span className="flex items-center gap-1">
                      <GitMerge className="w-3.5 h-3.5" /> Combine Layers
                    </span>
                    <button type="button" onClick={() => setCombineOpen(false)} className="text-sky-600">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <input
                    type="text"
                    value={combineName}
                    onChange={(e) => setCombineName(e.target.value)}
                    placeholder="New combined layer name"
                    className="w-full rounded-lg border border-sky-200 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <div className="space-y-1 max-h-28 overflow-y-auto">
                    {vectorDatasets.map((ds) => (
                      <label key={ds.id} className="flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={combineIds.has(ds.id)}
                          onChange={(e) =>
                            setCombineIds((prev) => {
                              const next = new Set(prev);
                              if (e.target.checked) next.add(ds.id);
                              else next.delete(ds.id);
                              return next;
                            })
                          }
                          className="rounded border-slate-300"
                        />
                        <span className="truncate">{ds.name} ({ds.featureCount})</span>
                      </label>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={handleCombineLayers}
                    className="w-full py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold"
                  >
                    Merge {combineIds.size} Layers{mapCombineCost > 0 ? ` (${mapCombineCost.toFixed(2)} cr)` : ''}
                  </button>
                </div>
              )}

              {overlays.length > 0 && (
                <div className="space-y-1.5">
                  {overlays.map((ov) => (
                    <div
                      key={ov.id}
                      className="p-2.5 rounded-xl border border-indigo-200/80 bg-indigo-50/40 text-xs space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <label className="flex items-center gap-2 font-semibold text-slate-800 cursor-pointer truncate">
                          <input
                            type="checkbox"
                            checked={ov.visible}
                            onChange={(e) =>
                              setOverlays((prev) =>
                                prev.map((x) =>
                                  x.id === ov.id ? { ...x, visible: e.target.checked } : x
                                )
                              )
                            }
                            className="rounded border-slate-300"
                          />
                          <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700">
                            {ov.kind}
                          </span>
                          <span className="truncate">{ov.name}</span>
                        </label>
                        <button
                          type="button"
                          onClick={() => setOverlays((prev) => prev.filter((x) => x.id !== ov.id))}
                          className="p-1 rounded hover:bg-rose-50 text-slate-400 hover:text-rose-600"
                          title="Remove overlay"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="pl-6 flex items-center gap-2 text-[10px] text-slate-500">
                        <span>Opacity</span>
                        <input
                          type="range"
                          min={0.1}
                          max={1}
                          step={0.05}
                          value={ov.opacity}
                          onChange={(e) =>
                            setOverlays((prev) =>
                              prev.map((x) =>
                                x.id === ov.id ? { ...x, opacity: Number(e.target.value) } : x
                              )
                            )
                          }
                          className="flex-1 h-1"
                        />
                        <span className="font-mono">{Math.round(ov.opacity * 100)}%</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {vectorDatasets.length === 0 && layerFolders.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 bg-white/70 p-4 text-xs text-slate-500 space-y-2">
                  <p className="leading-relaxed">
                    Click <strong>+ Add data</strong> to load Shapefiles, GeoJSON, KML, GPX, DXF, or CSV directly onto the map — or click <strong>+ Folder</strong> to organize layers into nested folders.
                  </p>
                </div>
              ) : (
                (() => {
                  const renderVectorLayerCard = (ds: ParsedDataset, idx: number) => {
                    const style: LayerStyle = layerStyles[ds.id] ?? {
                      color: LAYER_COLORS[idx % LAYER_COLORS.length],
                      weight: 3,
                      pointIcon: 'pin',
                    };
                    const color = style.color;
                    const visible = !hiddenIds.has(ds.id);
                    const isEditingStyle = editingStyleId === ds.id;
                    const isCombinedFolder = Boolean(ds.combinedFrom && ds.combinedFrom.length > 0);
                    const isFolderOpen = expandedFolders.has(ds.id);
                    const assignedFolderId = layerFolderMap[ds.id] || '';
                    return (
                      <div
                        key={ds.id}
                        onClick={() => setSelectedTableId(ds.id)}
                        className={`p-2.5 rounded-xl border text-xs cursor-pointer transition ${isCombinedFolder
                            ? activeTableDataset?.id === ds.id
                              ? 'bg-sky-50/70 border-sky-400 shadow-xs'
                              : 'bg-slate-50/90 border-sky-200 hover:bg-white'
                            : activeTableDataset?.id === ds.id
                              ? 'bg-white border-sky-300 shadow-xs'
                              : 'bg-white/70 border-slate-200 hover:bg-white'
                          }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {isCombinedFolder && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExpandedFolders((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(ds.id)) next.delete(ds.id);
                                    else next.add(ds.id);
                                    return next;
                                  });
                                }}
                                className="p-0.5 rounded hover:bg-sky-100 text-sky-700 shrink-0"
                                title={isFolderOpen ? 'Collapse folder' : 'Expand combined layers'}
                              >
                                {isFolderOpen ? (
                                  <ChevronDown className="w-3.5 h-3.5" />
                                ) : (
                                  <ChevronRight className="w-3.5 h-3.5" />
                                )}
                              </button>
                            )}
                            <label className="flex items-center gap-1.5 font-semibold text-slate-800 cursor-pointer truncate">
                              <input
                                type="checkbox"
                                checked={visible}
                                onChange={() => toggleLayer(ds.id)}
                                onClick={(e) => e.stopPropagation()}
                                className="rounded border-slate-300"
                              />
                              {isCombinedFolder ? (
                                isFolderOpen ? (
                                  <FolderOpen className="w-3.5 h-3.5 shrink-0" style={{ color }} />
                                ) : (
                                  <Folder className="w-3.5 h-3.5 shrink-0" style={{ color }} />
                                )
                              ) : (
                                <span
                                  className="w-2.5 h-2.5 rounded-full shrink-0"
                                  style={{ backgroundColor: color }}
                                />
                              )}
                              <span className="truncate">{ds.name}</span>
                            </label>
                          </div>
                          <div className="flex items-center gap-0.5 shrink-0">
                            {(ds.geometryTypes.includes('LineString') ||
                              ds.geometryTypes.includes('MultiLineString')) && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    startEditingLineLayer(ds, 0);
                                  }}
                                  className="p-1 rounded hover:bg-pink-50 text-slate-400 hover:text-pink-600"
                                  title="Edit GPS trail / line (remove or add portions)"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditingStyleId(isEditingStyle ? null : ds.id);
                              }}
                              className={`p-1 rounded ${isEditingStyle
                                  ? 'bg-sky-100 text-sky-700'
                                  : 'hover:bg-sky-50 text-slate-400 hover:text-sky-600'
                                }`}
                              title="Change line color & marker icon"
                            >
                              <Palette className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleZoomToDataset(ds);
                              }}
                              className="p-1 rounded hover:bg-sky-50 text-slate-400 hover:text-sky-600"
                              title="Zoom to layer"
                            >
                              <Crosshair className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setDatasets((prev) => prev.filter((x) => x.id !== ds.id));
                                if (isAuthenticated) {
                                  fetch(`/api/v1/datasets/${encodeURIComponent(ds.id)}`, {
                                    method: 'DELETE',
                                  }).catch(() => { });
                                }
                              }}
                              className="p-1 rounded hover:bg-rose-50 text-slate-400 hover:text-rose-600"
                              title="Remove layer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                        <div className="mt-1 pl-6 text-[11px] text-slate-500 flex items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setExpandedFeatureLayers((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(ds.id)) next.delete(ds.id);
                                  else next.add(ds.id);
                                  return next;
                                });
                              }}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-slate-100 hover:bg-sky-100 text-slate-700 hover:text-sky-800 font-semibold transition"
                              title="Slide open to view all features in this layer"
                            >
                              {expandedFeatureLayers.has(ds.id) ? (
                                <ChevronDown className="w-3 h-3 text-sky-600" />
                              ) : (
                                <ChevronRight className="w-3 h-3 text-slate-500" />
                              )}
                              <span>{ds.featureCount} features</span>
                            </button>
                            <span className="truncate text-[10px] text-slate-400">{ds.detectedCrs}</span>
                          </div>
                          {isCombinedFolder && (
                            <span className="px-1.5 py-0.2 rounded-full bg-sky-100 text-sky-700 font-semibold text-[10px] shrink-0">
                              {ds.combinedFrom!.length} layers
                            </span>
                          )}
                        </div>

                        {/* Slide-Open Feature List for This Layer */}
                        {expandedFeatureLayers.has(ds.id) && ds.geojson?.features && ds.geojson.features.length > 0 && (
                          <div
                            className="mt-2 ml-4 pl-2.5 border-l-2 border-sky-200 space-y-1 max-h-48 overflow-y-auto pr-0.5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {ds.geojson.features.map((feat, fIdx) => {
                              const fp = feat.properties || {};
                              const label = String(
                                fp.Name || fp.name || fp.Company || fp.LSD || `${feat.geometry?.type || 'Feature'} #${fIdx + 1}`
                              ).trim();
                              const sub = String(fp.LSD || fp.folder || fp.Company || feat.geometry?.type || '');
                              return (
                                <button
                                  key={fIdx}
                                  type="button"
                                  onClick={() => {
                                    const wgsFeat =
                                      ds.detectedCrs && ds.detectedCrs !== 'EPSG:4326'
                                        ? reprojectGeoJSON(
                                          { type: 'FeatureCollection', features: [feat] },
                                          ds.detectedCrs,
                                          'EPSG:4326'
                                        ).features[0] || feat
                                        : feat;
                                    setSelectedFeature({
                                      layerName: ds.name,
                                      sourceFormat: ds.sourceFormat,
                                      feature: wgsFeat,
                                    });
                                    const map = mapRef.current;
                                    if (map && wgsFeat.geometry) {
                                      // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                      const tmp = L.geoJSON(wgsFeat as any);
                                      const b = tmp.getBounds();
                                      if (b.isValid()) {
                                        if (wgsFeat.geometry.type === 'Point') {
                                          map.setView(b.getCenter(), Math.max(map.getZoom(), 15), { animate: true });
                                        } else {
                                          map.fitBounds(b, { padding: [50, 50], maxZoom: 16 });
                                        }
                                      }
                                    }
                                  }}
                                  className="w-full px-2 py-1.5 rounded-lg bg-slate-50 hover:bg-sky-50 border border-slate-200/80 hover:border-sky-300 text-left flex items-center justify-between gap-2 transition"
                                >
                                  <div className="min-w-0 flex items-center gap-1.5">
                                    <span
                                      className="w-2 h-2 rounded-full shrink-0"
                                      style={{ backgroundColor: color }}
                                    />
                                    <span className="text-[11px] font-bold text-slate-800 truncate">
                                      {label}
                                    </span>
                                  </div>
                                  {sub && sub !== label && (
                                    <span className="text-[10px] font-mono text-sky-700 truncate max-w-[100px] shrink-0">
                                      {sub}
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {/* Slide-out Folder Contents for Combined Layers */}
                        {isCombinedFolder && isFolderOpen && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="mt-2 ml-3 pl-2.5 border-l-2 border-sky-200 space-y-1.5"
                          >
                            {ds.combinedFrom!.map((sub) => {
                              const subKey = `${ds.id}::${sub.name}`;
                              const subVisible = !hiddenSubLayers.has(subKey);
                              return (
                                <label
                                  key={sub.id}
                                  className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-white/90 border border-slate-200/80 text-[11px] cursor-pointer hover:border-sky-300 transition"
                                >
                                  <span className="flex items-center gap-1.5 min-w-0">
                                    <input
                                      type="checkbox"
                                      checked={subVisible}
                                      onChange={() =>
                                        setHiddenSubLayers((prev) => {
                                          const next = new Set(prev);
                                          if (next.has(subKey)) next.delete(subKey);
                                          else next.add(subKey);
                                          return next;
                                        })
                                      }
                                      className="rounded border-slate-300 text-sky-600"
                                    />
                                    <span className="font-medium text-slate-700 truncate">
                                      {sub.name}
                                    </span>
                                  </span>
                                  <span className="text-[10px] font-mono text-slate-400 shrink-0">
                                    {sub.featureCount}
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        )}

                        {isEditingStyle && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="mt-2 pt-2 border-t border-slate-100 space-y-2"
                          >
                            <div className="flex items-center gap-1 flex-wrap">
                              {COLOR_SWATCHES.map((sw) => (
                                <button
                                  key={sw.hex}
                                  type="button"
                                  onClick={() =>
                                    setLayerStyles((prev) => ({
                                      ...prev,
                                      [ds.id]: { ...style, color: sw.hex },
                                    }))
                                  }
                                  className={`w-4 h-4 rounded-full border ${color === sw.hex ? 'border-slate-900 scale-110' : 'border-white'
                                    }`}
                                  style={{ backgroundColor: sw.hex }}
                                  title={sw.name}
                                />
                              ))}
                              <input
                                type="color"
                                value={color}
                                onChange={(e) =>
                                  setLayerStyles((prev) => ({
                                    ...prev,
                                    [ds.id]: { ...style, color: e.target.value },
                                  }))
                                }
                                className="w-5 h-4 cursor-pointer border-0 p-0"
                                title="Custom color"
                              />
                              <select
                                value={style.weight}
                                onChange={(e) =>
                                  setLayerStyles((prev) => ({
                                    ...prev,
                                    [ds.id]: { ...style, weight: Number(e.target.value) },
                                  }))
                                }
                                className="ml-auto rounded border border-slate-200 px-1 py-0.5 text-[10px]"
                              >
                                <option value={2}>2px</option>
                                <option value={3}>3px</option>
                                <option value={5}>5px</option>
                              </select>
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {GOOGLE_POINT_ICONS.map((ic) => (
                                <button
                                  key={ic.id}
                                  type="button"
                                  title={ic.label}
                                  onClick={() =>
                                    setLayerStyles((prev) => ({
                                      ...prev,
                                      [ds.id]: { ...style, pointIcon: ic.id },
                                    }))
                                  }
                                  className={`p-1 rounded border transition ${style.pointIcon === ic.id
                                      ? 'bg-sky-50 border-sky-400'
                                      : 'bg-white border-slate-200 hover:bg-slate-50'
                                    }`}
                                >
                                  <span
                                    className="inline-flex"
                                    dangerouslySetInnerHTML={{
                                      __html: renderMarkerSvg(ic.id, color, 16),
                                    }}
                                  />
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Move Layer into any Main Folder or Sub-Folder */}
                        {allFolderOptions.length > 0 && (
                          <div
                            className="mt-1.5 pl-6 flex items-center gap-1.5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <Folder className="w-3 h-3 text-amber-500 shrink-0" />
                            <select
                              value={assignedFolderId}
                              onChange={(e) => handleAssignLayerFolder(ds.id, e.target.value)}
                              className="flex-1 min-w-0 rounded-md border border-slate-200 bg-slate-50 hover:bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-700 focus:outline-none focus:border-sky-400"
                              title="Move layer to folder"
                            >
                              <option value="">No Folder (Root)</option>
                              {allFolderOptions.map((opt) => (
                                <option key={opt.id} value={opt.id}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                      </div>
                    );
                  };

                  const renderFolderNode = (folder: LayerFolderNode, depth: number): React.ReactNode => {
                    const isOpen = openTreeFolders.has(folder.id);
                    const childFolders = layerFolders.filter((f) => f.parentId === folder.id);
                    const directLayers = vectorDatasets.filter((d) => layerFolderMap[d.id] === folder.id);
                    const subtreeIds = getFolderSubtreeDatasetIds(folder.id);
                    const anyVisible = subtreeIds.length > 0 && subtreeIds.some((id) => !hiddenIds.has(id));
                    const isRenaming = renamingFolderId === folder.id;

                    return (
                      <div
                        key={folder.id}
                        className={`rounded-xl border transition ${depth === 0
                            ? 'border-amber-200/90 bg-amber-50/35'
                            : 'border-sky-200/80 bg-white/80'
                          }`}
                      >
                        <div className="px-2 py-2 flex items-center justify-between gap-1">
                          <div className="flex items-center gap-1 min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={() =>
                                setOpenTreeFolders((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(folder.id)) next.delete(folder.id);
                                  else next.add(folder.id);
                                  return next;
                                })
                              }
                              className="p-0.5 rounded hover:bg-amber-100 text-slate-600 shrink-0"
                              title={isOpen ? 'Collapse folder' : 'Expand folder'}
                            >
                              {isOpen ? (
                                <ChevronDown className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5" />
                              )}
                            </button>

                            <input
                              type="checkbox"
                              checked={anyVisible}
                              disabled={subtreeIds.length === 0}
                              onChange={() => toggleFolderVisibility(folder.id)}
                              className="rounded border-slate-300 shrink-0 disabled:opacity-40"
                              title="Toggle visibility of all layers in this folder"
                            />

                            {isOpen ? (
                              <FolderOpen
                                className={`w-3.5 h-3.5 shrink-0 ${depth === 0 ? 'text-amber-600' : 'text-sky-600'
                                  }`}
                              />
                            ) : (
                              <Folder
                                className={`w-3.5 h-3.5 shrink-0 ${depth === 0 ? 'text-amber-600' : 'text-sky-600'
                                  }`}
                              />
                            )}

                            {isRenaming ? (
                              <input
                                type="text"
                                autoFocus
                                value={renamingFolderText}
                                onChange={(e) => setRenamingFolderText(e.target.value)}
                                onBlur={() => handleRenameLayerFolder(folder.id)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') handleRenameLayerFolder(folder.id);
                                  if (e.key === 'Escape') setRenamingFolderId(null);
                                }}
                                className="flex-1 min-w-0 rounded border border-sky-400 bg-white px-1.5 py-0.5 text-xs font-bold text-slate-900 focus:outline-none"
                              />
                            ) : (
                              <span
                                onDoubleClick={() => {
                                  setRenamingFolderId(folder.id);
                                  setRenamingFolderText(folder.name);
                                }}
                                className="text-xs font-bold text-slate-900 truncate cursor-pointer"
                                title="Double-click to rename folder"
                              >
                                {folder.name}
                              </span>
                            )}

                            <span className="px-1.5 py-0.2 rounded-full bg-white/90 border border-slate-200 text-[10px] font-mono text-slate-500 shrink-0">
                              {subtreeIds.length}
                            </span>
                          </div>

                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setOpenTreeFolders((prev) => new Set(prev).add(folder.id));
                                setCreatingFolderParent(
                                  creatingFolderParent === folder.id ? undefined : folder.id
                                );
                                setNewFolderName('');
                              }}
                              className="p-1 rounded hover:bg-sky-100 text-sky-700"
                              title="Add subfolder inside this folder"
                            >
                              <FolderPlus className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingFolderId(folder.id);
                                setRenamingFolderText(folder.name);
                              }}
                              className="p-1 rounded hover:bg-slate-100 text-slate-500 hover:text-slate-800"
                              title="Rename folder"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteLayerFolder(folder.id)}
                              className="p-1 rounded hover:bg-rose-50 text-slate-400 hover:text-rose-600"
                              title="Delete folder (layers are kept)"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>

                        {/* Inline New Subfolder Creator */}
                        {creatingFolderParent === folder.id && (
                          <div className="mx-2 mb-2 p-2 rounded-lg bg-sky-50 border border-sky-200 flex items-center gap-1.5">
                            <FolderPlus className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                            <input
                              type="text"
                              autoFocus
                              value={newFolderName}
                              onChange={(e) => setNewFolderName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleCreateLayerFolder(folder.id);
                                if (e.key === 'Escape') setCreatingFolderParent(undefined);
                              }}
                              placeholder={`Subfolder in ${folder.name}...`}
                              className="flex-1 min-w-0 rounded border border-sky-300 bg-white px-2 py-1 text-xs focus:outline-none focus:border-sky-500"
                            />
                            <button
                              type="button"
                              onClick={() => handleCreateLayerFolder(folder.id)}
                              className="px-2 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white text-[10px] font-bold"
                            >
                              Add
                            </button>
                            <button
                              type="button"
                              onClick={() => setCreatingFolderParent(undefined)}
                              className="p-0.5 text-slate-400 hover:text-slate-700"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        )}

                        {/* Folder Contents: Child Subfolders + Direct Layers */}
                        {isOpen && (
                          <div className="pl-3 pr-2 pb-2 space-y-1.5 border-l-2 border-amber-200/70 ml-3">
                            {childFolders.map((cf) => renderFolderNode(cf, depth + 1))}
                            {directLayers.map((ds) =>
                              renderVectorLayerCard(
                                ds,
                                vectorDatasets.findIndex((x) => x.id === ds.id)
                              )
                            )}
                            {childFolders.length === 0 && directLayers.length === 0 && (
                              <div className="text-[10px] text-slate-400 italic py-1 px-1">
                                Empty folder — use a layer&apos;s folder dropdown to move it here, or click + to add a subfolder.
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  };

                  const rootFolders = layerFolders.filter((f) => f.parentId === null);
                  const validFolderIds = new Set(layerFolders.map((f) => f.id));
                  const rootLayers = vectorDatasets.filter((d) => {
                    const fId = layerFolderMap[d.id];
                    return !fId || !validFolderIds.has(fId);
                  });

                  return (
                    <div className="space-y-2">
                      {rootFolders.map((rf) => renderFolderNode(rf, 0))}
                      {rootLayers.map((ds) =>
                        renderVectorLayerCard(
                          ds,
                          vectorDatasets.findIndex((x) => x.id === ds.id)
                        )
                      )}
                    </div>
                  );
                })()
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Full-View Map Options & Tools Sheet (Opened by Middle Menu Button) */}
      {mapMenuOpen && (
        <div
          className="fixed inset-0 z-[680] bg-slate-900/55 backdrop-blur-xs flex flex-col justify-end md:items-center md:justify-center md:p-4"
          onClick={() => setMapMenuOpen(false)}
        >
          <div
            className="bg-white w-full md:max-w-2xl rounded-t-3xl md:rounded-3xl shadow-2xl max-h-[86dvh] flex flex-col overflow-hidden pb-[env(safe-area-inset-bottom)]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Sheet Header */}
            <div className="px-5 pt-4 pb-3 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-slate-900 text-sky-400 flex items-center justify-center shrink-0">
                  <SlidersHorizontal className="w-4.5 h-4.5" />
                </div>
                <div className="min-w-0">
                  <div className="text-base font-extrabold text-slate-900 leading-tight truncate">
                    Map Options &amp; Tools
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {BASEMAPS[basemap].label} · {vectorDatasets.length} layers · {overlays.length} overlays
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {onOpenAppMenu && (
                  <button
                    type="button"
                    onClick={onOpenAppMenu}
                    className="md:hidden px-3 py-1.5 rounded-xl bg-sky-50 border border-sky-200 text-sky-800 text-xs font-bold flex items-center gap-1.5"
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                    All Pages
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMapMenuOpen(false)}
                  className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700"
                  aria-label="Close map options"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Section Tabs inside the Menu */}
            <div className="px-4 py-2.5 bg-slate-50/80 border-b border-slate-100 grid grid-cols-4 gap-1.5 shrink-0">
              {(
                [
                  { id: 'tools', label: 'Tools' },
                  { id: 'basemap', label: 'Map Type' },
                  { id: 'save', label: 'Save / Open' },
                  { id: 'export', label: 'Export' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMenuSection(tab.id)}
                  className={`py-2 px-2 rounded-xl text-xs font-bold transition ${menuSection === tab.id
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'bg-white border border-slate-200 text-slate-600 hover:text-slate-900'
                    }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Sheet Body */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {menuSection === 'tools' && (
                <>
                  {/* Compressed Live Weather & Wind On/Off Strip */}
                  <div
                    className={`rounded-2xl border transition ${weatherOn
                        ? 'bg-cyan-50/80 border-cyan-300 p-3 space-y-2.5'
                        : 'bg-slate-50 border-slate-200 px-3.5 py-2.5'
                      }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <div
                          className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${weatherOn ? 'bg-cyan-600 text-white' : 'bg-white border border-slate-200 text-cyan-700'
                            }`}
                        >
                          <Wind className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-extrabold text-slate-900 leading-tight">
                            Live Weather &amp; Wind (Windy Mode)
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {weatherOn
                              ? 'Flowing wind, storm radar, alerts & hover temp active'
                              : 'Wind streamlines, storm radar, warnings & snow · Free'}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleToggleWeatherMaster(!weatherOn)}
                        className={`px-3.5 py-1.5 rounded-full text-xs font-extrabold transition shrink-0 ${weatherOn
                            ? 'bg-cyan-600 text-white shadow-xs'
                            : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                          }`}
                      >
                        {weatherOn ? 'ON' : 'OFF'}
                      </button>
                    </div>

                    {weatherOn && (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => setWeatherWind((v) => !v)}
                          className={`px-2.5 py-2 rounded-xl text-left border transition ${weatherWind
                              ? 'bg-cyan-600 border-cyan-600 text-white'
                              : 'bg-white border-slate-200 text-slate-700'
                            }`}
                        >
                          <div className="text-[11px] font-bold flex items-center gap-1.5">
                            <Wind className="w-3.5 h-3.5 shrink-0" />
                            Wind Flow
                          </div>
                          <div className={`text-[10px] mt-0.5 leading-tight ${weatherWind ? 'text-cyan-100' : 'text-slate-400'}`}>
                            Live animated wind streams
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const next = !weatherRadar;
                            setWeatherRadar(next);
                            if (next) await enableRadarOverlay();
                            else setOverlays((prev) => prev.filter((o) => o.id !== 'preset-weather-radar'));
                          }}
                          className={`px-2.5 py-2 rounded-xl text-left border transition ${weatherRadar
                              ? 'bg-sky-600 border-sky-600 text-white'
                              : 'bg-white border-slate-200 text-slate-700'
                            }`}
                        >
                          <div className="text-[11px] font-bold flex items-center gap-1.5">
                            <CloudRain className="w-3.5 h-3.5 shrink-0" />
                            Storm Radar
                          </div>
                          <div className={`text-[10px] mt-0.5 leading-tight ${weatherRadar ? 'text-sky-100' : 'text-slate-400'}`}>
                            Real-time rain &amp; storm cells
                          </div>
                        </button>
                        <button
                          type="button"
                          disabled={weatherAlertsBusy}
                          onClick={() => toggleStormAlertsLayer(!weatherAlerts)}
                          className={`px-2.5 py-2 rounded-xl text-left border transition disabled:opacity-50 ${weatherAlerts
                              ? 'bg-rose-600 border-rose-600 text-white'
                              : 'bg-white border-slate-200 text-slate-700'
                            }`}
                        >
                          <div className="text-[11px] font-bold flex items-center gap-1.5">
                            <CloudLightning className="w-3.5 h-3.5 shrink-0" />
                            {weatherAlertsBusy ? 'Loading...' : 'Storm Alerts'}
                          </div>
                          <div className={`text-[10px] mt-0.5 leading-tight ${weatherAlerts ? 'text-rose-100' : 'text-slate-400'}`}>
                            Active severe warning zones
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const snowPreset = quickOverlays.find((o) => o.id === 'preset-eccc-snow');
                            if (snowPreset) handleToggleQuickOverlay(snowPreset);
                          }}
                          className={`px-2.5 py-2 rounded-xl text-left border transition ${overlays.some((o) => o.id === 'preset-eccc-snow')
                              ? 'bg-indigo-600 border-indigo-600 text-white'
                              : 'bg-white border-slate-200 text-slate-700'
                            }`}
                        >
                          <div className="text-[11px] font-bold flex items-center gap-1.5">
                            <span>❄</span>
                            Snow Depth
                          </div>
                          <div className={`text-[10px] mt-0.5 leading-tight ${overlays.some((o) => o.id === 'preset-eccc-snow') ? 'text-indigo-100' : 'text-slate-400'}`}>
                            Hover or tap for cm &amp; in
                          </div>
                        </button>
                        <button
                          type="button"
                          disabled={wildfiresBusy}
                          onClick={() => toggleWildfiresLayer(!weatherWildfires)}
                          className={`px-2.5 py-2 rounded-xl text-left border transition disabled:opacity-50 ${weatherWildfires
                              ? 'bg-orange-600 border-orange-600 text-white'
                              : 'bg-white border-slate-200 text-slate-700'
                            }`}
                        >
                          <div className="text-[11px] font-bold flex items-center gap-1.5">
                            <Flame className="w-3.5 h-3.5 shrink-0" />
                            {wildfiresBusy ? 'Loading...' : 'Wildfires'}
                          </div>
                          <div className={`text-[10px] mt-0.5 leading-tight ${weatherWildfires ? 'text-orange-100' : 'text-slate-400'}`}>
                            NASA VIIRS &amp; active fires
                          </div>
                        </button>
                        <button
                          type="button"
                          disabled={roadsBusy}
                          onClick={() => toggleRoadsLayer(!roadsOn)}
                          className={`px-2.5 py-2 rounded-xl text-left border transition disabled:opacity-50 ${roadsOn
                              ? 'bg-amber-600 border-amber-600 text-white'
                              : 'bg-white border-slate-200 text-slate-700'
                            }`}
                        >
                          <div className="text-[11px] font-bold flex items-center gap-1.5">
                            <Camera className="w-3.5 h-3.5 shrink-0" />
                            {roadsBusy ? 'Loading...' : '511 Roads & Cams'}
                          </div>
                          <div className={`text-[10px] mt-0.5 leading-tight ${roadsOn ? 'text-amber-100' : 'text-slate-400'}`}>
                            AB 511, DriveBC &amp; SK cams
                          </div>
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {/* Add Data */}
                    <button
                      type="button"
                      onClick={() => {
                        setMapMenuOpen(false);
                        setAddDataOpen(true);
                      }}
                      className="p-3.5 rounded-2xl bg-emerald-700 hover:bg-emerald-600 text-white text-left flex items-start gap-2.5 shadow-sm active:scale-[0.98] transition"
                    >
                      <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
                        <Plus className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-bold leading-tight">Add Data</div>
                        <div className="text-[11px] text-emerald-100 mt-0.5">Files, KML, WMS</div>
                      </div>
                    </button>

                    {/* Map Type & Overlays */}
                    <button
                      type="button"
                      onClick={() => setMenuSection('basemap')}
                      className="p-3.5 rounded-2xl bg-sky-50 border border-sky-200 hover:border-sky-400 text-sky-950 text-left flex items-start gap-2.5 active:scale-[0.98] transition"
                    >
                      <div className="w-9 h-9 rounded-xl bg-sky-600 text-white flex items-center justify-center shrink-0">
                        <Eye className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-bold leading-tight">Map Type</div>
                        <div className="text-[11px] text-sky-700 mt-0.5 truncate">
                          {BASEMAPS[basemap].label}
                        </div>
                      </div>
                    </button>

                    {/* Layers & Saved Locations */}
                    <button
                      type="button"
                      onClick={() => {
                        setMapMenuOpen(false);
                        setSidebarOpen(true);
                      }}
                      className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 hover:border-sky-300 text-slate-900 text-left flex items-start gap-2.5 active:scale-[0.98] transition"
                    >
                      <div className="w-9 h-9 rounded-xl bg-white border border-slate-200 text-sky-700 flex items-center justify-center shrink-0">
                        <Layers className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-bold leading-tight flex items-center gap-1.5">
                          <span>Layers</span>
                          <span className="px-1.5 py-0.5 rounded-full bg-sky-100 text-sky-700 text-[10px] font-mono">
                            {vectorDatasets.length + savedLocations.length}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">Search &amp; Saved LSD</div>
                      </div>
                    </button>

                    {/* Wells & Pipes */}
                    <button
                      type="button"
                      onClick={() => {
                        if (!energyAnchor && activeLsd) setEnergyAnchor(activeLsd.parsed.normalized);
                        setCellOpen(false);
                        setShipsOpen(false);
                        setEnergyOpen(true);
                        setMapMenuOpen(false);
                      }}
                      className="p-3.5 rounded-2xl bg-orange-50/80 border border-orange-200 hover:border-orange-400 text-slate-900 text-left flex items-start gap-2.5 active:scale-[0.98] transition"
                    >
                      <div className="w-9 h-9 rounded-xl bg-orange-600 text-white flex items-center justify-center shrink-0">
                        <Flame className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-bold leading-tight">Wells &amp; Pipes</div>
                        <div className="text-[11px] text-orange-800 mt-0.5">Global &amp; Ocean</div>
                      </div>
                    </button>

                    {/* Cell Towers */}
                    <button
                      type="button"
                      onClick={() => {
                        if (!cellAnchor && activeLsd) setCellAnchor(activeLsd.parsed.normalized);
                        setEnergyOpen(false);
                        setShipsOpen(false);
                        setCellOpen(true);
                        setMapMenuOpen(false);
                      }}
                      className="p-3.5 rounded-2xl bg-violet-50/80 border border-violet-200 hover:border-violet-400 text-slate-900 text-left flex items-start gap-2.5 active:scale-[0.98] transition"
                    >
                      <div className="w-9 h-9 rounded-xl bg-violet-600 text-white flex items-center justify-center shrink-0">
                        <Radio className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-bold leading-tight">Cell Towers</div>
                        <div className="text-[11px] text-violet-800 mt-0.5">Free lookup</div>
                      </div>
                    </button>

                    {/* Live Ships */}
                    <button
                      type="button"
                      onClick={() => {
                        setEnergyOpen(false);
                        setCellOpen(false);
                        setShipsOpen(true);
                        setMapMenuOpen(false);
                      }}
                      className="p-3.5 rounded-2xl bg-cyan-50/80 border border-cyan-200 hover:border-cyan-400 text-slate-900 text-left flex items-start gap-2.5 active:scale-[0.98] transition"
                    >
                      <div className="w-9 h-9 rounded-xl bg-sky-600 text-white flex items-center justify-center shrink-0">
                        <Ship className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-bold leading-tight flex items-center gap-1.5">
                          <span>Live Ships</span>
                          {shipsAutoRefresh && (
                            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                          )}
                        </div>
                        <div className="text-[11px] text-sky-800 mt-0.5">Real-time AIS · Free</div>
                      </div>
                    </button>

                    {/* Measure & Draw */}
                    <button
                      type="button"
                      onClick={() => {
                        setMeasureOpen((v) => !v);
                        if (measureOpen) {
                          setDrawTool('none');
                          setDraftPts([]);
                        }
                        setMapMenuOpen(false);
                      }}
                      className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 hover:border-sky-300 text-slate-900 text-left flex items-start gap-2.5 active:scale-[0.98] transition"
                    >
                      <div className="w-9 h-9 rounded-xl bg-white border border-slate-200 text-slate-700 flex items-center justify-center shrink-0">
                        <Wrench className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-bold leading-tight">Measure</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">Points, Dist &amp; Area</div>
                      </div>
                    </button>

                    {/* Share Map */}
                    <button
                      type="button"
                      onClick={() => {
                        setMapMenuOpen(false);
                        handleShare();
                      }}
                      className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 hover:border-sky-300 text-slate-900 text-left flex items-start gap-2.5 active:scale-[0.98] transition"
                    >
                      <div className="w-9 h-9 rounded-xl bg-white border border-slate-200 text-slate-700 flex items-center justify-center shrink-0">
                        <Share2 className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-bold leading-tight">Share</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">Copy map link</div>
                      </div>
                    </button>

                    {/* GPS Breadcrumb & Field Note Recorder */}
                    <button
                      type="button"
                      onClick={() => {
                        setMapMenuOpen(false);
                        setOfflineDrawerOpen(false);
                        setGpsDrawerOpen((v) => !v);
                      }}
                      className="p-3.5 rounded-2xl bg-cyan-50/80 border border-cyan-200 hover:border-cyan-400 text-slate-900 text-left flex items-start gap-2.5 active:scale-[0.98] transition"
                    >
                      <div className="w-9 h-9 rounded-xl bg-cyan-600 text-white flex items-center justify-center shrink-0">
                        <CircleDot className={`w-5 h-5 ${gpsRecording ? 'animate-pulse' : ''}`} />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-bold leading-tight">GPS Recorder</div>
                        <div className="text-[11px] text-cyan-800 mt-0.5">Track, Pins &amp; Photos</div>
                      </div>
                    </button>

                    {/* Live Phone -> Web & Approved Accounts Sync */}
                    <button
                      type="button"
                      onClick={() => {
                        setMapMenuOpen(false);
                        setGpsDrawerOpen(false);
                        setOfflineDrawerOpen(false);
                        setLiveFeedDrawerOpen((v) => !v);
                      }}
                      className="p-3.5 rounded-2xl bg-emerald-50/80 border border-emerald-200 hover:border-emerald-400 text-slate-900 text-left flex items-start gap-2.5 active:scale-[0.98] transition"
                    >
                      <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                        <Users className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-bold leading-tight flex items-center gap-1.5">
                          <span>Live Sync</span>
                          {liveTrackers.some((t) => t.isLive) && (
                            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                          )}
                        </div>
                        <div className="text-[11px] text-emerald-800 mt-0.5">
                          Trails &amp; Approved Lines
                        </div>
                      </div>
                    </button>

                    {/* Offline Field Cache */}
                    <button
                      type="button"
                      onClick={() => {
                        setMapMenuOpen(false);
                        setGpsDrawerOpen(false);
                        setOfflineDrawerOpen((v) => !v);
                      }}
                      className="p-3.5 rounded-2xl bg-indigo-50/80 border border-indigo-200 hover:border-indigo-400 text-slate-900 text-left flex items-start gap-2.5 active:scale-[0.98] transition"
                    >
                      <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
                        <WifiOff className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-bold leading-tight">Offline Cache</div>
                        <div className="text-[11px] text-indigo-800 mt-0.5">
                          {offlinePack ? `${offlinePack.tileCount} tiles saved` : 'Save area for field'}
                        </div>
                      </div>
                    </button>

                    {/* New Blank Map */}
                    <button
                      type="button"
                      onClick={() => {
                        setMapMenuOpen(false);
                        handleNewMap();
                      }}
                      className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 hover:border-rose-300 text-slate-900 text-left flex items-start gap-2.5 active:scale-[0.98] transition"
                    >
                      <div className="w-9 h-9 rounded-xl bg-white border border-slate-200 text-slate-700 flex items-center justify-center shrink-0">
                        <FilePlus className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-bold leading-tight">New Map</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">Clear workspace</div>
                      </div>
                    </button>
                  </div>

                  {/* Quick Secondary Row */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {vectorDatasets.length === 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setMapMenuOpen(false);
                          onLoadSample();
                        }}
                        className="flex-1 py-2.5 px-3 rounded-xl bg-sky-50 border border-sky-200 text-sky-800 text-xs font-bold flex items-center justify-center gap-1.5"
                      >
                        <Sparkles className="w-4 h-4" />
                        Load Sample Data
                      </button>
                    )}
                    {activeTableDataset && (
                      <button
                        type="button"
                        onClick={() => {
                          setMapMenuOpen(false);
                          setShowAttributes((v) => !v);
                        }}
                        className="flex-1 py-2.5 px-3 rounded-xl bg-teal-50 border border-teal-200 text-teal-800 text-xs font-bold flex items-center justify-center gap-1.5"
                      >
                        <TableIcon className="w-4 h-4" />
                        {showAttributes ? 'Hide Attributes' : 'Attribute Table'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setMapMenuOpen(false);
                        handleToggleFullscreen();
                      }}
                      className="py-2.5 px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold flex items-center justify-center gap-1.5"
                    >
                      {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                      {isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
                    </button>
                  </div>
                </>
              )}

              {menuSection === 'basemap' && (
                <div className="space-y-3">
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                      Base Map Type
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {(Object.keys(BASEMAPS) as BasemapKey[]).map((key) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setBasemap(key)}
                          className={`px-3.5 py-2.5 rounded-xl border text-left transition flex items-center justify-between ${basemap === key
                              ? 'bg-sky-50 border-sky-400 text-sky-900'
                              : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-700'
                            }`}
                        >
                          <div>
                            <div className="text-xs font-bold">{BASEMAPS[key].label}</div>
                            <div className="text-[11px] text-slate-500">{BASEMAPS[key].desc}</div>
                          </div>
                          {basemap === key && <Check className="w-4 h-4 text-sky-600 shrink-0" />}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                        Live Map Overlays (Free)
                      </span>
                      <span className="text-[10px] text-slate-400">
                        Tap color dot to tint on map
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {quickOverlays.map((ov) => {
                        const active = overlays.some((o) => o.id === ov.id);
                        const chosenColor = overlayColors[ov.id] || '';
                        const isPickingColor = editingOverlayColorId === ov.id;
                        return (
                          <div
                            key={ov.id}
                            style={
                              active && chosenColor
                                ? {
                                  borderColor: chosenColor,
                                  backgroundColor: `${chosenColor}14`,
                                }
                                : undefined
                            }
                            className={`rounded-xl border transition ${active
                                ? chosenColor
                                  ? 'text-slate-900 font-bold'
                                  : 'bg-teal-50 border-teal-300 text-teal-950 font-bold'
                                : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-700'
                              }`}
                          >
                            <div className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs">
                              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setEditingOverlayColorId(isPickingColor ? null : ov.id);
                                  }}
                                  title="Select overlay color on map"
                                  className="w-6 h-6 rounded-full border-2 border-white shadow-sm ring-1 ring-slate-300 flex items-center justify-center shrink-0 transition hover:scale-110"
                                  style={{
                                    background:
                                      chosenColor ||
                                      'conic-gradient(#ef4444, #f59e0b, #22c55e, #06b6d4, #3b82f6, #8b5cf6, #ec4899, #ef4444)',
                                  }}
                                />
                                <label
                                  htmlFor={`ov-chk-${ov.id}`}
                                  className="cursor-pointer min-w-0 flex-1"
                                >
                                  <div className="truncate leading-snug">{ov.name}</div>
                                  {OVERLAY_DESCRIPTIONS[ov.id] && (
                                    <div className="text-[10px] font-normal text-slate-500 leading-snug mt-0.5">
                                      {OVERLAY_DESCRIPTIONS[ov.id]}
                                    </div>
                                  )}
                                </label>
                              </div>
                              <input
                                id={`ov-chk-${ov.id}`}
                                type="checkbox"
                                checked={active}
                                onChange={() => handleToggleQuickOverlay(ov)}
                                className="w-4 h-4 rounded border-slate-300 text-teal-600 shrink-0 cursor-pointer"
                              />
                            </div>

                            {isPickingColor && (
                              <div className="px-3 pb-2.5 pt-1.5 border-t border-slate-200/70 flex flex-wrap items-center gap-1.5">
                                {OVERLAY_COLOR_SWATCHES.map((swatch) => (
                                  <button
                                    key={swatch}
                                    type="button"
                                    onClick={() => handleSetOverlayColor(ov, swatch)}
                                    className={`w-6 h-6 rounded-full border-2 transition hover:scale-110 ${chosenColor === swatch
                                        ? 'border-slate-900 scale-110'
                                        : 'border-white shadow-xs'
                                      }`}
                                    style={{ backgroundColor: swatch }}
                                    title={`Set color ${swatch}`}
                                  />
                                ))}
                                <label
                                  className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[10px] font-semibold text-slate-700 flex items-center gap-1 cursor-pointer hover:border-sky-400"
                                  title="Pick any custom color"
                                >
                                  <input
                                    type="color"
                                    value={chosenColor || '#0284c7'}
                                    onChange={(e) => handleSetOverlayColor(ov, e.target.value)}
                                    className="w-4 h-4 p-0 border-0 bg-transparent cursor-pointer"
                                  />
                                  Custom
                                </label>
                                {chosenColor && (
                                  <button
                                    type="button"
                                    onClick={() => handleSetOverlayColor(ov, null)}
                                    className="ml-auto px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[10px] font-semibold text-slate-600"
                                  >
                                    Default
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      disabled={landBusy}
                      onClick={() => {
                        setMapMenuOpen(false);
                        handleLoadLandPolygonsAroundCenter();
                      }}
                      className="w-full mt-2.5 py-2.5 px-3 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-xs font-bold transition disabled:opacity-50"
                    >
                      {landBusy
                        ? 'Loading Reserves & Crown Land...'
                        : 'Load Clickable Reserves & Crown Land (20 km · Free)'}
                    </button>
                  </div>
                </div>
              )}

              {menuSection === 'save' && (
                <div className="space-y-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setMapMenuOpen(false);
                      setProjectModalMode('save');
                    }}
                    className="w-full p-3.5 rounded-2xl bg-sky-700 hover:bg-sky-600 text-white text-left flex items-center gap-3 shadow-xs"
                  >
                    <Save className="w-5 h-5 shrink-0" />
                    <div>
                      <div className="text-sm font-bold">Save Map Project with Title &amp; Notes</div>
                      <div className="text-[11px] text-sky-100">Save to your account &amp; Workbench</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMapMenuOpen(false);
                      setProjectModalMode('open');
                    }}
                    className="w-full p-3.5 rounded-2xl bg-slate-50 border border-slate-200 hover:border-sky-300 text-slate-900 text-left flex items-center gap-3"
                  >
                    <FolderOpen className="w-5 h-5 text-sky-600 shrink-0" />
                    <div>
                      <div className="text-sm font-bold">Open Saved Map Project</div>
                      <div className="text-[11px] text-slate-500">Browse saved projects or local files</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMapMenuOpen(false);
                      handleSaveProjectWithMeta(
                        { title: projectTitle, description: projectDescription, tags: [] },
                        true
                      );
                    }}
                    className="w-full p-3.5 rounded-2xl bg-slate-50 border border-slate-200 hover:border-sky-300 text-slate-900 text-left flex items-center gap-3"
                  >
                    <Download className="w-5 h-5 text-slate-600 shrink-0" />
                    <div>
                      <div className="text-sm font-bold">Quick Download (.geocenter.json)</div>
                      <div className="text-[11px] text-slate-500">Export full map project snapshot</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMapMenuOpen(false);
                      openProjectInputRef.current?.click();
                    }}
                    className="w-full p-3.5 rounded-2xl bg-slate-50 border border-slate-200 hover:border-sky-300 text-slate-900 text-left flex items-center gap-3"
                  >
                    <FilePlus className="w-5 h-5 text-slate-600 shrink-0" />
                    <div>
                      <div className="text-sm font-bold">Import Project File from Disk</div>
                      <div className="text-[11px] text-slate-500">Load .geocenter.json or .geojson</div>
                    </div>
                  </button>
                </div>
              )}

              {menuSection === 'export' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {[
                    { id: 'geojson', label: 'GeoJSON (.geojson)' },
                    { id: 'csv', label: 'Clean CSV (.csv)' },
                    { id: 'kml', label: 'Google Earth KML (.kml)' },
                    { id: 'kmz', label: 'Google Earth KMZ (.kmz)' },
                    { id: 'gpx', label: 'GPS Exchange (.gpx)' },
                    { id: 'dxf', label: 'AutoCAD DXF (.dxf)' },
                    { id: 'xlsx', label: 'Excel Spreadsheet (.xlsx)' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setMapMenuOpen(false);
                        handleExportVisible(opt.id);
                      }}
                      className="px-4 py-3 rounded-xl border border-slate-200 bg-white hover:bg-sky-50 hover:border-sky-300 text-left text-xs font-bold text-slate-800 transition flex items-center justify-between"
                    >
                      <span className="flex items-center gap-2">
                        <Download className="w-4 h-4 text-sky-600" />
                        {opt.label}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">
                        {MAP_EXPORT_COST.toFixed(2)} cr
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Collapsible Attribute Table Drawer */}
      {showAttributes && activeTableDataset?.geojson && (
        <div className="border-t border-slate-200 bg-white shrink-0 h-56 flex flex-col">
          <div className="px-4 py-2 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
            <div className="flex items-center gap-2">
              <TableIcon className="w-4 h-4 text-teal-600" />
              <h4 className="font-semibold text-xs text-slate-900">
                Attribute Table — {activeTableDataset.name}
              </h4>
            </div>
            <span className="text-xs text-slate-500">
              Showing up to 50 of {activeTableDataset.featureCount} features
            </span>
          </div>
          <div className="overflow-auto flex-1">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider sticky top-0">
                <tr>
                  <th className="px-3 py-2 font-semibold">#</th>
                  <th className="px-3 py-2 font-semibold">Geometry</th>
                  {activeTableDataset.columns.map((col) => (
                    <th key={col} className="px-3 py-2 font-semibold">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activeTableDataset.geojson.features.slice(0, 50).map((f, i) => (
                  <tr key={i} className="hover:bg-sky-50/40">
                    <td className="px-3 py-1.5 font-mono text-slate-400">{i + 1}</td>
                    <td className="px-3 py-1.5 font-mono text-sky-700">
                      {f.geometry?.type ?? 'None'}
                    </td>
                    {activeTableDataset.columns.map((col) => (
                      <td key={col} className="px-3 py-1.5 text-slate-700 max-w-xs truncate">
                        {String(f.properties?.[col] ?? '')}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add Data Hub Modal */}
      {addDataOpen && (
        <AddDataModal
          datasets={datasets}
          onClose={() => setAddDataOpen(false)}
          onAddDatasets={(newDs, chosenStyle) => {
            setDatasets((prev) => [...prev, ...newDs]);
            setLayerStyles((prev) => {
              const next = { ...prev };
              for (const d of newDs) next[d.id] = chosenStyle;
              return next;
            });
            if (newDs[0]) setSelectedTableId(newDs[0].id);
            notify(`Added ${newDs.length} ${newDs.length === 1 ? 'layer' : 'layers'} to the map.`);
          }}
          onAddOverlay={(ov) => {
            setOverlays((prev) => [...prev, ov]);
            notify(`Added ${ov.kind.toUpperCase()} overlay "${ov.name}".`);
          }}
          onFocusDataset={(id) => {
            setSelectedTableId(id);
            const found = datasets.find((d) => d.id === id);
            if (found) handleZoomToDataset(found);
          }}
        />
      )}

      {/* Save / Open Map Project Modal */}
      {projectModalMode && (
        <SaveProjectModal
          mode={projectModalMode}
          initialTitle={projectTitle}
          initialDescription={projectDescription}
          layerCount={vectorDatasets.length}
          overlayCount={overlays.length}
          sketchCount={drawnFeatures.length}
          mapTypeLabel={BASEMAPS[basemap].label}
          savedProjects={savedProjects}
          onClose={() => setProjectModalMode(null)}
          onSaveProject={handleSaveProjectWithMeta}
          onOpenProject={handleRestoreProject}
          onDeleteProject={async (id) => {
            persistProjectsLibrary(savedProjects.filter((p) => p.id !== id));
            if (isAuthenticated) {
              await fetch(`/api/v1/maps/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => { });
            }
            notify('Deleted saved map project.');
          }}
          onImportFromDisk={() => openProjectInputRef.current?.click()}
        />
      )}
      {elevationDataset && (
        <ElevationProfileModal
          dataset={elevationDataset}
          savedProjects={savedProjects}
          onClose={() => setElevationDataset(null)}
          onLocateOnMainMap={(pt, label, lsd) => {
            showElevationPointOnMap({
              lat: pt.lat,
              lng: pt.lng,
              elevationM: pt.elevationM,
              distanceKm: pt.distanceKm,
              label: label?.trim() || elevationDataset.name,
              lsd,
            });
          }}
          onSaveElevationToMap={(ds, pt) => {
            skipNextAutoFitRef.current = true;
            setDatasets((prev) => [...prev, ds]);
            setLayerStyles((prev) => ({
              ...prev,
              [ds.id]: { color: '#ea580c', weight: 3, pointIcon: 'pin' },
            }));
            setSelectedTableId(ds.id);
            if (ds.featureCount > 1 && ds.bbox && mapRef.current) {
              mapRef.current.fitBounds(
                [
                  [ds.bbox[1], ds.bbox[0]],
                  [ds.bbox[3], ds.bbox[2]],
                ],
                { padding: [60, 60], maxZoom: 15 }
              );
            } else {
              showElevationPointOnMap({
                lat: pt.lat,
                lng: pt.lng,
                elevationM: pt.elevationM,
                distanceKm: pt.distanceKm,
                label: ds.name,
                lsd: String(ds.geojson?.features?.[0]?.properties?.LSD || ''),
              });
            }
            notify(`Saved "${ds.name}" (${ds.featureCount} elevation ${ds.featureCount === 1 ? 'point' : 'points'}) to the map.`);
          }}
          onSaveElevationToProject={async (ds, pt, targetProjectId, newProjectTitle) => {
            setDatasets((prev) => (prev.some((x) => x.id === ds.id) ? prev : [...prev, ds]));
            setLayerStyles((prev) => ({
              ...prev,
              [ds.id]: { color: '#ea580c', weight: 3, pointIcon: 'pin' },
            }));
            const map = mapRef.current;
            const c = map ? map.getCenter() : { lat: pt.lat, lng: pt.lng };
            const z = map ? map.getZoom() : 14;

            let updatedProject: SavedMapProject;
            if (targetProjectId === 'new') {
              updatedProject = {
                id: `proj-${Date.now()}`,
                title: newProjectTitle || `${elevationDataset.name} Elevation Project`,
                description: `Includes saved elevation point "${ds.name}"`,
                tags: ['elevation'],
                savedAt: new Date().toISOString(),
                basemap,
                view: { lat: pt.lat, lng: pt.lng, zoom: Math.max(z, 13) },
                datasets: [...vectorDatasets, ds],
                overlays,
                drawnFeatures,
              };
              persistProjectsLibrary([updatedProject, ...savedProjects]);
            } else {
              const existing = savedProjects.find((p) => p.id === targetProjectId);
              if (!existing) return;
              const nextDatasets = existing.datasets.some((x) => x.id === ds.id)
                ? existing.datasets
                : [...existing.datasets, ds];
              updatedProject = {
                ...existing,
                savedAt: new Date().toISOString(),
                view: existing.view || { lat: c.lat, lng: c.lng, zoom: z },
                datasets: nextDatasets,
              };
              persistProjectsLibrary([
                updatedProject,
                ...savedProjects.filter((p) => p.id !== targetProjectId),
              ]);
            }

            if (isAuthenticated) {
              try {
                await fetch('/api/v1/maps', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(updatedProject),
                });
              } catch {
                // local copy already saved
              }
            }
            notify(`Saved "${ds.name}" to project "${updatedProject.title}".`);
          }}
        />
      )}
    </div>
  );
}
