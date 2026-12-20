import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  X,
  Mountain,
  Download,
  TrendingUp,
  TrendingDown,
  Ruler,
  AlertCircle,
  MapPin,
  BookmarkPlus,
  FolderPlus,
  Check,
  Plus,
  Trash2,
  Sparkles,
} from 'lucide-react';
import { computeBbox, type ParsedDataset } from '../engine/geoConverter.ts';
import {
  sampleLinePoints,
  type ElevationProfilePoint,
  type ElevationProfileResult,
} from '../engine/elevation.ts';
import { gpsToLsd, reverseLsdExact } from '../engine/lsdConverter.ts';
import type { SavedMapProject } from './SaveProjectModal.tsx';

interface PinnedElevationItem {
  id: string;
  idx: number;
  point: ElevationProfilePoint;
  label: string;
  lsd: string;
}

interface ElevationProfileModalProps {
  dataset: ParsedDataset;
  onClose: () => void;
  onLocateOnMainMap?: (pt: ElevationProfilePoint, label?: string, lsd?: string) => void;
  onSaveElevationToMap?: (ds: ParsedDataset, pt: ElevationProfilePoint) => void;
  onSaveElevationToProject?: (
    ds: ParsedDataset,
    pt: ElevationProfilePoint,
    targetProjectId: string | 'new',
    newProjectTitle?: string
  ) => Promise<void> | void;
  savedProjects?: SavedMapProject[];
}

export function ElevationProfileModal({
  dataset,
  onClose,
  onLocateOnMainMap,
  onSaveElevationToMap,
  onSaveElevationToProject,
  savedProjects = [],
}: ElevationProfileModalProps) {
  const [profile, setProfile] = useState<ElevationProfileResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [pointLabel, setPointLabel] = useState('');
  const [selectedLsd, setSelectedLsd] = useState<string>('');
  const [pinnedPoints, setPinnedPoints] = useState<PinnedElevationItem[]>([]);
  const [pinnedLayerName, setPinnedLayerName] = useState(`${dataset.name} Elevation Points`);
  const [targetProjectId, setTargetProjectId] = useState<string>(
    savedProjects[0]?.id ?? 'new'
  );
  const [newProjectTitle, setNewProjectTitle] = useState(`${dataset.name} Elevation Project`);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [savingToProject, setSavingToProject] = useState(false);

  const miniMapElRef = useRef<HTMLDivElement>(null);
  const miniMapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.CircleMarker | null>(null);
  const pinnedGroupRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!dataset.geojson) {
        setError('This layer contains no line geometry.');
        setLoading(false);
        return;
      }
      const samples = sampleLinePoints(dataset.geojson, 60);
      if (samples.length < 2) {
        setError('Need at least 2 line vertices to compute an elevation profile.');
        setLoading(false);
        return;
      }
      try {
        const resp = await fetch('/api/v1/elevation/profile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ samples }),
        });
        const data = await resp.json();
        if (!resp.ok) throw new Error(data.error || 'Elevation lookup failed');
        if (!cancelled) setProfile(data as ElevationProfileResult);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Elevation profile failed.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [dataset]);

  // Initialize synchronized mini-map showing the pipeline
  useEffect(() => {
    if (!profile || !miniMapElRef.current || miniMapRef.current) return;
    const map = L.map(miniMapElRef.current, {
      center: [profile.points[0].lat, profile.points[0].lng],
      zoom: 12,
      zoomControl: true,
    });
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      attribution: 'Tiles &copy; Esri',
    }).addTo(map);

    if (dataset.geojson) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const lineLyr = L.geoJSON(dataset.geojson as any, {
        style: { color: '#f97316', weight: 3.5 },
      }).addTo(map);
      const b = lineLyr.getBounds();
      if (b.isValid()) {
        setTimeout(() => {
          map.invalidateSize();
          map.fitBounds(b, { padding: [24, 24], maxZoom: 15 });
        }, 60);
      }
    }

    miniMapRef.current = map;
    pinnedGroupRef.current = L.layerGroup().addTo(map);
    return () => {
      map.remove();
      miniMapRef.current = null;
      markerRef.current = null;
      pinnedGroupRef.current = null;
    };
  }, [profile, dataset.geojson]);

  const activeIdx = hoverIdx ?? selectedIdx;
  const activePoint =
    profile && activeIdx !== null ? profile.points[activeIdx] : null;
  const selectedPoint =
    profile && selectedIdx !== null ? profile.points[selectedIdx] : null;

  // Auto-populate label & LSD whenever the user clicks/selects a point on the elevation chart
  useEffect(() => {
    if (!selectedPoint) {
      setSelectedLsd('');
      return;
    }
    setPointLabel(
      `${dataset.name} · ${selectedPoint.distanceKm.toFixed(2)} km (${selectedPoint.elevationM} m)`
    );
    const approx = gpsToLsd(selectedPoint.lat, selectedPoint.lng);
    setSelectedLsd(approx?.parsed.normalized ?? '');

    let cancelled = false;
    reverseLsdExact(selectedPoint.lat, selectedPoint.lng)
      .then((exact) => {
        if (!cancelled && exact?.parsed.normalized) {
          setSelectedLsd(exact.parsed.normalized);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [selectedPoint, dataset.name]);

  const showTempNotice = (msg: string) => {
    setSaveNotice(msg);
    setTimeout(() => setSaveNotice((cur) => (cur === msg ? null : cur)), 3200);
  };

  const buildElevationPointsDataset = (
    items: { point: ElevationProfilePoint; label: string; lsd: string }[],
    layerTitle?: string
  ): ParsedDataset => {
    const isSingle = items.length === 1;
    const finalName =
      layerTitle?.trim() ||
      (isSingle
        ? items[0].label
        : `${dataset.name} Elevation Points (${items.length})`);
    const fc = {
      type: 'FeatureCollection' as const,
      features: items.map((item, idx) => {
        const pt = item.point;
        const elevFt = Number((pt.elevationM * 3.28084).toFixed(1));
        const distMi = Number((pt.distanceKm * 0.621371).toFixed(3));
        return {
          type: 'Feature' as const,
          geometry: {
            type: 'Point' as const,
            coordinates: [pt.lng, pt.lat],
          },
          properties: {
            Point_Order: idx + 1,
            Name: item.label,
            Elevation_m: pt.elevationM,
            Elevation_ft: elevFt,
            Distance_km: Number(pt.distanceKm.toFixed(3)),
            Distance_mi: distMi,
            Pipeline: dataset.name,
            LSD: item.lsd || '',
            Latitude: Number(pt.lat.toFixed(6)),
            Longitude: Number(pt.lng.toFixed(6)),
          },
        };
      }),
    };
    return {
      id: `elev-pts-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: finalName,
      sourceFormat: isSingle ? 'Elevation Point' : 'Elevation Points',
      dataType: 'vector',
      detectedCrs: 'EPSG:4326',
      geojson: fc,
      featureCount: items.length,
      geometryTypes: ['Point'],
      columns: [
        'Point_Order',
        'Name',
        'Elevation_m',
        'Elevation_ft',
        'Distance_km',
        'Distance_mi',
        'Pipeline',
        'LSD',
        'Latitude',
        'Longitude',
      ],
      bbox: computeBbox(fc),
      warnings: [],
    };
  };

  const handlePinSelectedPoint = () => {
    if (!selectedPoint || selectedIdx === null) return;
    const cleanLabel =
      pointLabel.trim() ||
      `${dataset.name} · ${selectedPoint.distanceKm.toFixed(2)} km (${selectedPoint.elevationM} m)`;
    const itemId = `pin-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const newItem: PinnedElevationItem = {
      id: itemId,
      idx: selectedIdx,
      point: selectedPoint,
      label: cleanLabel,
      lsd: selectedLsd || gpsToLsd(selectedPoint.lat, selectedPoint.lng)?.parsed.normalized || '',
    };
    setPinnedPoints((prev) => [...prev, newItem]);
    showTempNotice(`Pinned "${cleanLabel}" to save list (${pinnedPoints.length + 1} total).`);
  };

  const handlePinHighAndLow = () => {
    if (!profile || profile.points.length < 2) return;
    let maxIdx = 0;
    let minIdx = 0;
    profile.points.forEach((p, i) => {
      if (p.elevationM > profile.points[maxIdx].elevationM) maxIdx = i;
      if (p.elevationM < profile.points[minIdx].elevationM) minIdx = i;
    });
    const toAdd: PinnedElevationItem[] = [
      {
        id: `pin-high-${Date.now()}`,
        idx: maxIdx,
        point: profile.points[maxIdx],
        label: `${dataset.name} High Point (${profile.points[maxIdx].elevationM} m)`,
        lsd: gpsToLsd(profile.points[maxIdx].lat, profile.points[maxIdx].lng)?.parsed.normalized || '',
      },
      {
        id: `pin-low-${Date.now() + 1}`,
        idx: minIdx,
        point: profile.points[minIdx],
        label: `${dataset.name} Low Point (${profile.points[minIdx].elevationM} m)`,
        lsd: gpsToLsd(profile.points[minIdx].lat, profile.points[minIdx].lng)?.parsed.normalized || '',
      },
    ];
    setPinnedPoints((prev) => [...prev, ...toAdd]);
    // Refine exact LSD in background
    toAdd.forEach((item) => {
      reverseLsdExact(item.point.lat, item.point.lng)
        .then((exact) => {
          if (exact?.parsed.normalized) {
            setPinnedPoints((prev) =>
              prev.map((x) => (x.id === item.id ? { ...x, lsd: exact.parsed.normalized } : x))
            );
          }
        })
        .catch(() => {});
    });
    showTempNotice('Pinned High & Low elevation points to save list!');
  };

  const handleSavePointToMap = () => {
    if (!selectedPoint || !onSaveElevationToMap) return;
    const cleanLabel =
      pointLabel.trim() ||
      `${dataset.name} · ${selectedPoint.distanceKm.toFixed(2)} km (${selectedPoint.elevationM} m)`;
    const ds = buildElevationPointsDataset(
      [{ point: selectedPoint, label: cleanLabel, lsd: selectedLsd }],
      cleanLabel
    );
    onSaveElevationToMap(ds, selectedPoint);
    showTempNotice(`Saved "${ds.name}" as a layer on the map!`);
  };

  const handleSavePointToProject = async () => {
    if (!selectedPoint || !onSaveElevationToProject) return;
    setSavingToProject(true);
    try {
      const cleanLabel =
        pointLabel.trim() ||
        `${dataset.name} · ${selectedPoint.distanceKm.toFixed(2)} km (${selectedPoint.elevationM} m)`;
      const ds = buildElevationPointsDataset(
        [{ point: selectedPoint, label: cleanLabel, lsd: selectedLsd }],
        cleanLabel
      );
      await onSaveElevationToProject(
        ds,
        selectedPoint,
        targetProjectId,
        targetProjectId === 'new' ? newProjectTitle.trim() || `${dataset.name} Elevation Project` : undefined
      );
      const projLabel =
        targetProjectId === 'new'
          ? newProjectTitle.trim() || `${dataset.name} Elevation Project`
          : savedProjects.find((p) => p.id === targetProjectId)?.title || 'project';
      showTempNotice(`Saved "${ds.name}" to project "${projLabel}"!`);
    } finally {
      setSavingToProject(false);
    }
  };

  const handleSaveAllPinnedToMap = () => {
    if (pinnedPoints.length === 0 || !onSaveElevationToMap) return;
    const ds = buildElevationPointsDataset(pinnedPoints, pinnedLayerName);
    onSaveElevationToMap(ds, pinnedPoints[0].point);
    showTempNotice(`Saved all ${pinnedPoints.length} elevation points as "${ds.name}" on the map!`);
  };

  const handleSaveAllPinnedToProject = async () => {
    if (pinnedPoints.length === 0 || !onSaveElevationToProject) return;
    setSavingToProject(true);
    try {
      const ds = buildElevationPointsDataset(pinnedPoints, pinnedLayerName);
      await onSaveElevationToProject(
        ds,
        pinnedPoints[0].point,
        targetProjectId,
        targetProjectId === 'new' ? newProjectTitle.trim() || `${dataset.name} Elevation Project` : undefined
      );
      const projLabel =
        targetProjectId === 'new'
          ? newProjectTitle.trim() || `${dataset.name} Elevation Project`
          : savedProjects.find((p) => p.id === targetProjectId)?.title || 'project';
      showTempNotice(`Saved all ${pinnedPoints.length} elevation points to "${projLabel}"!`);
    } finally {
      setSavingToProject(false);
    }
  };

  // Render numbered emerald markers for all pinned elevation points on the mini-map
  useEffect(() => {
    const group = pinnedGroupRef.current;
    if (!group) return;
    group.clearLayers();
    pinnedPoints.forEach((item, i) => {
      const marker = L.circleMarker([item.point.lat, item.point.lng], {
        radius: 7,
        color: '#ffffff',
        weight: 2,
        fillColor: '#059669',
        fillOpacity: 0.95,
      });
      marker.bindTooltip(`#${i + 1} · ${item.point.elevationM} m`, {
        permanent: true,
        direction: 'right',
        offset: [6, 0],
      });
      marker.addTo(group);
    });
  }, [pinnedPoints]);

  // Move live highlight marker on the mini-map whenever user hovers or clicks the elevation chart
  useEffect(() => {
    const map = miniMapRef.current;
    if (!map) return;
    if (!activePoint) {
      if (markerRef.current) {
        map.removeLayer(markerRef.current);
        markerRef.current = null;
      }
      return;
    }

    const latlng: L.LatLngExpression = [activePoint.lat, activePoint.lng];
    if (!markerRef.current) {
      markerRef.current = L.circleMarker(latlng, {
        radius: 8,
        color: '#ffffff',
        weight: 2.5,
        fillColor: '#0284c7',
        fillOpacity: 1,
      }).addTo(map);
    } else {
      markerRef.current.setLatLng(latlng);
    }
    markerRef.current
      .bindTooltip(
        `${activePoint.distanceKm.toFixed(2)} km · ${activePoint.elevationM} m (${Math.round(activePoint.elevationM * 3.281)} ft)`,
        { permanent: true, direction: 'top', offset: [0, -8] }
      )
      .openTooltip();

    if (selectedIdx !== null && hoverIdx === null) {
      map.panTo(latlng, { animate: true });
    }
  }, [activePoint, selectedIdx, hoverIdx]);

  const handleExportCsv = () => {
    if (!profile) return;
    const rows = [
      'Distance_km,Elevation_m,Elevation_ft,Longitude,Latitude',
      ...profile.points.map(
        (p) =>
          `${p.distanceKm},${p.elevationM},${(p.elevationM * 3.28084).toFixed(1)},${p.lng.toFixed(6)},${p.lat.toFixed(6)}`
      ),
    ];
    const blob = new Blob(['\uFEFF' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${dataset.name}_elevation_profile.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  // SVG Chart dimensions
  const W = 720;
  const H = 200;
  const PAD_L = 52;
  const PAD_R = 16;
  const PAD_T = 16;
  const PAD_B = 28;

  let pathD = '';
  let areaD = '';
  let minY = 0;
  let maxY = 100;
  let maxX = 1;

  if (profile && profile.points.length >= 2) {
    minY = Math.floor(profile.stats.minElevM - 10);
    maxY = Math.ceil(profile.stats.maxElevM + 10);
    if (maxY === minY) maxY = minY + 10;
    maxX = Math.max(0.001, profile.stats.totalKm);

    const toX = (km: number) => PAD_L + (km / maxX) * (W - PAD_L - PAD_R);
    const toY = (m: number) => H - PAD_B - ((m - minY) / (maxY - minY)) * (H - PAD_T - PAD_B);

    const pts = profile.points.map((p) => `${toX(p.distanceKm).toFixed(1)},${toY(p.elevationM).toFixed(1)}`);
    pathD = `M ${pts.join(' L ')}`;
    areaD = `${pathD} L ${toX(profile.points[profile.points.length - 1].distanceKm).toFixed(1)},${(H - PAD_B).toFixed(1)} L ${PAD_L},${(H - PAD_B).toFixed(1)} Z`;
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 bg-gradient-to-r from-slate-900 to-teal-900 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <Mountain className="w-5 h-5 text-teal-300" />
            <div>
              <h2 className="font-bold text-sm">Elevation Profile — {dataset.name}</h2>
              <p className="text-[11px] text-teal-200">
                Hover or click any point on the chart to highlight that exact spot on the map
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {loading && (
            <div className="py-12 text-center text-sm text-slate-500">
              Sampling terrain elevation along pipeline...
            </div>
          )}

          {error && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 p-4 text-xs text-rose-700 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {profile && !loading && (
            <>
              {/* Synchronized Satellite Map showing exact hovered/selected elevation point */}
              <div className="rounded-xl overflow-hidden border border-slate-200 relative">
                <div ref={miniMapElRef} className="w-full h-56" />
                {activePoint && onLocateOnMainMap && (
                  <button
                    type="button"
                    onClick={() => {
                      onLocateOnMainMap(
                        activePoint,
                        selectedPoint === activePoint ? pointLabel : undefined,
                        selectedPoint === activePoint ? selectedLsd : undefined
                      );
                      onClose();
                    }}
                    className="absolute bottom-3 right-3 z-[400] px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold shadow-lg flex items-center gap-1.5"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    Show on Main Map
                  </button>
                )}
              </div>

              {/* Stats Bar */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5">
                  <div className="text-[10px] text-slate-500 uppercase flex items-center gap-1">
                    <Ruler className="w-3 h-3 text-sky-600" /> Distance
                  </div>
                  <div className="font-mono font-bold text-slate-900 mt-0.5">
                    {profile.stats.totalKm.toFixed(2)} km
                  </div>
                  <div className="text-[10px] text-slate-400 font-mono">
                    {profile.stats.totalMi.toFixed(2)} mi
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5">
                  <div className="text-[10px] text-slate-500 uppercase">Min / Max Elev</div>
                  <div className="font-mono font-bold text-slate-900 mt-0.5">
                    {profile.stats.minElevM}–{profile.stats.maxElevM} m
                  </div>
                  <div className="text-[10px] text-slate-400 font-mono">
                    {Math.round(profile.stats.minElevM * 3.281)}–{Math.round(profile.stats.maxElevM * 3.281)} ft
                  </div>
                </div>
                <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-2.5">
                  <div className="text-[10px] text-emerald-700 uppercase flex items-center gap-1">
                    <TrendingUp className="w-3 h-3" /> Gain
                  </div>
                  <div className="font-mono font-bold text-emerald-800 mt-0.5">
                    +{profile.stats.gainM} m
                  </div>
                </div>
                <div className="rounded-xl bg-amber-50/70 border border-amber-200 p-2.5">
                  <div className="text-[10px] text-amber-700 uppercase flex items-center gap-1">
                    <TrendingDown className="w-3 h-3" /> Loss
                  </div>
                  <div className="font-mono font-bold text-amber-800 mt-0.5">
                    -{profile.stats.lossM} m
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5">
                  <div className="text-[10px] text-slate-500 uppercase">Max Grade</div>
                  <div className="font-mono font-bold text-sky-700 mt-0.5">
                    {profile.stats.maxGradePct}%
                  </div>
                </div>
              </div>

              {/* Interactive SVG Elevation Chart */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 mb-1.5 px-1">
                  <div className="flex items-center gap-2">
                    <span>Click any point on the profile to select or pin multiple elevations</span>
                    <button
                      type="button"
                      onClick={handlePinHighAndLow}
                      className="px-2 py-0.5 rounded-md bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 font-semibold flex items-center gap-1 text-[10px]"
                    >
                      <Sparkles className="w-3 h-3" />
                      Pin High &amp; Low
                    </button>
                  </div>
                  {activePoint && (
                    <span className="font-mono font-semibold text-sky-800">
                      {activePoint.distanceKm.toFixed(2)} km • {activePoint.elevationM} m ({Math.round(activePoint.elevationM * 3.281)} ft) • {activePoint.lat.toFixed(5)}, {activePoint.lng.toFixed(5)}
                    </span>
                  )}
                </div>

                <svg
                  viewBox={`0 0 ${W} ${H}`}
                  className="w-full h-auto select-none cursor-crosshair"
                  onMouseLeave={() => setHoverIdx(null)}
                >
                  <defs>
                    <linearGradient id="elevFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#0ea5e9" stopOpacity="0.45" />
                      <stop offset="100%" stopColor="#0d9488" stopOpacity="0.05" />
                    </linearGradient>
                  </defs>

                  {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                    const y = H - PAD_B - t * (H - PAD_T - PAD_B);
                    const val = Math.round(minY + t * (maxY - minY));
                    return (
                      <g key={t}>
                        <line x1={PAD_L} y1={y} x2={W - PAD_R} y2={y} stroke="#e2e8f0" strokeWidth="1" />
                        <text x={PAD_L - 8} y={y + 4} textAnchor="end" fontSize="10" fill="#64748b" fontFamily="monospace">
                          {val}m
                        </text>
                      </g>
                    );
                  })}

                  {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                    const x = PAD_L + t * (W - PAD_L - PAD_R);
                    const km = (t * maxX).toFixed(2);
                    return (
                      <text key={t} x={x} y={H - 8} textAnchor="middle" fontSize="10" fill="#64748b" fontFamily="monospace">
                        {km} km
                      </text>
                    );
                  })}

                  <path d={areaD} fill="url(#elevFill)" />
                  <path d={pathD} fill="none" stroke="#0284c7" strokeWidth="2.5" strokeLinejoin="round" />

                  {profile.points.map((p, idx) => {
                    const x = PAD_L + (p.distanceKm / maxX) * (W - PAD_L - PAD_R);
                    const y = H - PAD_B - ((p.elevationM - minY) / (maxY - minY)) * (H - PAD_T - PAD_B);
                    const isSelected = selectedIdx === idx;
                    const isActive = activeIdx === idx;
                    return (
                      <g key={idx}>
                        <rect
                          x={x - (W - PAD_L - PAD_R) / profile.points.length / 2}
                          y={PAD_T}
                          width={(W - PAD_L - PAD_R) / profile.points.length}
                          height={H - PAD_T - PAD_B}
                          fill="transparent"
                          onMouseEnter={() => setHoverIdx(idx)}
                          onClick={() => {
                            setSelectedIdx(idx);
                          }}
                        />
                        {(isActive || isSelected) && (
                          <>
                            <line
                              x1={x}
                              y1={PAD_T}
                              x2={x}
                              y2={H - PAD_B}
                              stroke={isSelected ? '#ea580c' : '#0f172a'}
                              strokeDasharray="3,3"
                              strokeWidth="1.2"
                            />
                            <circle
                              cx={x}
                              cy={y}
                              r={isSelected ? 6 : 5}
                              fill={isSelected ? '#ea580c' : '#0284c7'}
                              stroke="white"
                              strokeWidth="2"
                            />
                          </>
                        )}
                      </g>
                    );
                  })}

                  {/* Numbered emerald dots for all pinned multi-save elevation points */}
                  {pinnedPoints.map((item, i) => {
                    const x = PAD_L + (item.point.distanceKm / maxX) * (W - PAD_L - PAD_R);
                    const y = H - PAD_B - ((item.point.elevationM - minY) / (maxY - minY)) * (H - PAD_T - PAD_B);
                    return (
                      <g key={item.id} pointerEvents="none">
                        <circle cx={x} cy={y} r="7" fill="#059669" stroke="white" strokeWidth="2" />
                        <text
                          x={x}
                          y={y + 3.2}
                          textAnchor="middle"
                          fontSize="9"
                          fontWeight="bold"
                          fill="white"
                          fontFamily="sans-serif"
                        >
                          {i + 1}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>

              {/* Selected Elevation Point Action Card (Show on Map / Pin to Multi-Save / Save to Map / Save to Project) */}
              {selectedPoint && (
                <div className="rounded-xl border border-orange-200 bg-orange-50/50 p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                      <span className="w-2.5 h-2.5 rounded-full bg-orange-500 inline-block" />
                      Selected Elevation Point
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-700">
                      <span className="px-2 py-0.5 rounded-md bg-white border border-orange-200 font-semibold text-orange-700">
                        {selectedPoint.elevationM} m ({Math.round(selectedPoint.elevationM * 3.281)} ft)
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200">
                        {selectedPoint.distanceKm.toFixed(2)} km
                      </span>
                      {selectedLsd && (
                        <span className="px-2 py-0.5 rounded-md bg-teal-50 border border-teal-200 text-teal-800 font-semibold">
                          LSD: {selectedLsd}
                        </span>
                      )}
                      <span className="text-slate-500">
                        {selectedPoint.lat.toFixed(5)}, {selectedPoint.lng.toFixed(5)}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                    <input
                      type="text"
                      value={pointLabel}
                      onChange={(e) => setPointLabel(e.target.value)}
                      placeholder="Label for this elevation point..."
                      className="sm:col-span-5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-orange-500"
                    />
                    <div className="sm:col-span-7 flex flex-wrap items-center gap-1.5 justify-end">
                      <button
                        type="button"
                        onClick={handlePinSelectedPoint}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1"
                        title="Add this elevation point to your multi-save list"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Pin to List
                      </button>
                      {onLocateOnMainMap && (
                        <button
                          type="button"
                          onClick={() => {
                            onLocateOnMainMap(selectedPoint, pointLabel, selectedLsd);
                            onClose();
                          }}
                          className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1"
                        >
                          <MapPin className="w-3.5 h-3.5" />
                          Show on Map
                        </button>
                      )}
                      {onSaveElevationToMap && (
                        <button
                          type="button"
                          onClick={handleSavePointToMap}
                          className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold flex items-center gap-1"
                        >
                          <BookmarkPlus className="w-3.5 h-3.5" />
                          Save Single
                        </button>
                      )}
                    </div>
                  </div>

                  {onSaveElevationToProject && pinnedPoints.length === 0 && (
                    <div className="pt-2 border-t border-orange-200/70 flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-semibold text-slate-700 flex items-center gap-1 shrink-0">
                        <FolderPlus className="w-3.5 h-3.5 text-teal-600" />
                        Save to Project:
                      </span>
                      <select
                        value={targetProjectId}
                        onChange={(e) => setTargetProjectId(e.target.value)}
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-teal-500 flex-1 min-w-[160px]"
                      >
                        {savedProjects.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.title} ({p.datasets.length} layers)
                          </option>
                        ))}
                        <option value="new">+ Create New Project...</option>
                      </select>
                      {targetProjectId === 'new' && (
                        <input
                          type="text"
                          value={newProjectTitle}
                          onChange={(e) => setNewProjectTitle(e.target.value)}
                          placeholder="New project title..."
                          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-teal-500 flex-1 min-w-[160px]"
                        />
                      )}
                      <button
                        type="button"
                        disabled={savingToProject}
                        onClick={handleSavePointToProject}
                        className="px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0"
                      >
                        <FolderPlus className="w-3.5 h-3.5" />
                        {savingToProject ? 'Saving...' : 'Save to Project'}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Multi-Save Pinned Elevation Points Queue */}
              {pinnedPoints.length > 0 && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                      <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold">
                        {pinnedPoints.length}
                      </span>
                      Pinned Elevation Points (Multi-Save)
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={pinnedLayerName}
                        onChange={(e) => setPinnedLayerName(e.target.value)}
                        placeholder="Layer name for saved points..."
                        className="rounded-lg border border-emerald-200 bg-white px-2.5 py-1 text-xs text-slate-800 focus:outline-none focus:border-emerald-500 w-52"
                      />
                      <button
                        type="button"
                        onClick={() => setPinnedPoints([])}
                        className="text-[11px] font-semibold text-slate-500 hover:text-rose-600"
                      >
                        Clear All
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                    {pinnedPoints.map((item, idx) => (
                      <div
                        key={item.id}
                        className="flex flex-wrap sm:flex-nowrap items-center gap-2 bg-white rounded-lg border border-emerald-200/80 px-2.5 py-1.5 text-xs"
                      >
                        <span className="w-5 h-5 rounded-full bg-emerald-600 text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <input
                          type="text"
                          value={item.label}
                          onChange={(e) =>
                            setPinnedPoints((prev) =>
                              prev.map((x) => (x.id === item.id ? { ...x, label: e.target.value } : x))
                            )
                          }
                          className="flex-1 min-w-[140px] bg-transparent focus:bg-slate-50 rounded px-1.5 py-0.5 text-xs font-medium text-slate-800 focus:outline-none focus:ring-1 focus:ring-emerald-400"
                        />
                        <span className="font-mono text-[11px] font-semibold text-orange-700 shrink-0">
                          {item.point.elevationM} m
                        </span>
                        <span className="font-mono text-[10px] text-slate-500 shrink-0">
                          {item.point.distanceKm.toFixed(2)} km
                        </span>
                        {item.lsd && (
                          <span className="font-mono text-[10px] text-teal-700 bg-teal-50 px-1.5 py-0.5 rounded shrink-0">
                            {item.lsd}
                          </span>
                        )}
                        {onLocateOnMainMap && (
                          <button
                            type="button"
                            onClick={() => {
                              onLocateOnMainMap(item.point, item.label, item.lsd);
                              onClose();
                            }}
                            className="p-1 rounded-md text-sky-600 hover:bg-sky-50 shrink-0"
                            title="Show this point on main map"
                          >
                            <MapPin className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setPinnedPoints((prev) => prev.filter((x) => x.id !== item.id))
                          }
                          className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 shrink-0"
                          title="Remove from list"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>

                  {/* Batch Save Controls (Save All to Map / Save All to Project) */}
                  <div className="pt-2 border-t border-emerald-200/70 flex flex-wrap items-center gap-2">
                    {onSaveElevationToMap && (
                      <>
                        <button
                          type="button"
                          onClick={handleSaveAllPinnedToMap}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0"
                        >
                          <BookmarkPlus className="w-3.5 h-3.5" />
                          Save All ({pinnedPoints.length}) to Map
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            handleSaveAllPinnedToMap();
                            if (onLocateOnMainMap && pinnedPoints[0]) {
                              onLocateOnMainMap(
                                pinnedPoints[0].point,
                                pinnedPoints[0].label,
                                pinnedPoints[0].lsd
                              );
                            }
                            onClose();
                          }}
                          className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0"
                        >
                          <MapPin className="w-3.5 h-3.5" />
                          Save &amp; Show All on Map
                        </button>
                      </>
                    )}
                    {onSaveElevationToProject && (
                      <>
                        <select
                          value={targetProjectId}
                          onChange={(e) => setTargetProjectId(e.target.value)}
                          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-teal-500 flex-1 min-w-[150px]"
                        >
                          {savedProjects.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.title} ({p.datasets.length} layers)
                            </option>
                          ))}
                          <option value="new">+ Create New Project...</option>
                        </select>
                        {targetProjectId === 'new' && (
                          <input
                            type="text"
                            value={newProjectTitle}
                            onChange={(e) => setNewProjectTitle(e.target.value)}
                            placeholder="New project title..."
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-teal-500 flex-1 min-w-[150px]"
                          />
                        )}
                        <button
                          type="button"
                          disabled={savingToProject}
                          onClick={handleSaveAllPinnedToProject}
                          className="px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0"
                        >
                          <FolderPlus className="w-3.5 h-3.5" />
                          {savingToProject
                            ? 'Saving...'
                            : `Save All (${pinnedPoints.length}) to Project`}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}

              {saveNotice && (
                <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs font-medium text-emerald-800 flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  {saveNotice}
                </div>
              )}

              {/* Footer */}
              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-500 hover:text-slate-800"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1.5 shadow-xs"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export Elevation Profile (.csv)
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
