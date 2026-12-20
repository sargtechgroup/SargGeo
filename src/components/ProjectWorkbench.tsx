import { useEffect, useState } from 'react';
import {
  FolderKanban,
  Layers,
  GitMerge,
  CloudUpload,
  Map as MapIcon,
  ArrowLeftRight,
  Trash2,
  Download,
  Copy,
  Check,
  Plus,
  UserCheck,
  HardDrive,
  Mountain,
  Compass,
  Navigation,
  X,
} from 'lucide-react';
import { combineVectorDatasets, type ParsedDataset, type GeoFeature } from '../engine/geoConverter.ts';
import {
  computeFeatureCollectionLengthMeters,
  formatPipelineDistance,
} from '../engine/elevation.ts';
import { latLonToUtm } from '../engine/coordinateKing.ts';
import { buildNavLinks } from '../engine/fieldTools.ts';
import { ElevationProfileModal } from './ElevationProfileModal.tsx';
import { useCredits } from '../context/CreditsContext.tsx';
import { CLOUD_SAVE_COST, estimateCombineCost } from '../engine/credits.ts';
import type { GeoCenterUser } from './AuthModal.tsx';
import type { SavedMapProject } from './SaveProjectModal.tsx';
import type { ElevationFocusPoint } from './MapViewer.tsx';

interface ProjectWorkbenchProps {
  user: GeoCenterUser | null;
  datasets: ParsedDataset[];
  setDatasets: React.Dispatch<React.SetStateAction<ParsedDataset[]>>;
  onOpenProjectInMap: (project: SavedMapProject) => void;
  onOpenDatasetInMap: (datasetId: string) => void;
  onLocateElevationInMap: (pt: ElevationFocusPoint) => void;
  onOpenConverter: () => void;
  onOpenAuth: () => void;
}

const PROJECT_LIBRARY_KEY = 'my_geocenter_saved_projects_v2';

function formatDms(deg: number, isLat: boolean): string {
  const dir = isLat ? (deg >= 0 ? 'N' : 'S') : deg >= 0 ? 'E' : 'W';
  const abs = Math.abs(deg);
  const d = Math.floor(abs);
  const mFloat = (abs - d) * 60;
  const m = Math.floor(mFloat);
  const s = (mFloat - m) * 60;
  return `${d}° ${String(m).padStart(2, '0')}' ${s.toFixed(2).padStart(5, '0')}" ${dir}`;
}

function extractFeatureVertices(feature?: GeoFeature): { lat: number; lng: number; z?: number }[] {
  if (!feature?.geometry?.coordinates) return [];
  const g = feature.geometry;
  const out: { lat: number; lng: number; z?: number }[] = [];
  const pushCoord = (c: unknown) => {
    if (Array.isArray(c) && c.length >= 2 && typeof c[0] === 'number' && typeof c[1] === 'number') {
      out.push({
        lng: c[0],
        lat: c[1],
        z: typeof c[2] === 'number' && Number.isFinite(c[2]) ? c[2] : undefined,
      });
    }
  };
  if (g.type === 'Point') {
    pushCoord(g.coordinates);
  } else if (g.type === 'LineString' || g.type === 'MultiPoint') {
    for (const c of g.coordinates as unknown[]) pushCoord(c);
  } else if (g.type === 'Polygon' || g.type === 'MultiLineString') {
    for (const ring of g.coordinates as unknown[][]) {
      if (Array.isArray(ring)) for (const c of ring) pushCoord(c);
    }
  } else if (g.type === 'MultiPolygon') {
    for (const poly of g.coordinates as unknown[][][]) {
      if (Array.isArray(poly)) {
        for (const ring of poly) {
          if (Array.isArray(ring)) for (const c of ring) pushCoord(c);
        }
      }
    }
  }
  return out;
}

export function ProjectWorkbench({
  user,
  datasets,
  setDatasets,
  onOpenProjectInMap,
  onOpenDatasetInMap,
  onLocateElevationInMap,
  onOpenConverter,
  onOpenAuth,
}: ProjectWorkbenchProps) {
  const { spendCredits } = useCredits();
  const [projects, setProjects] = useState<SavedMapProject[]>(() => {
    try {
      const raw = localStorage.getItem(PROJECT_LIBRARY_KEY);
      return raw ? (JSON.parse(raw) as SavedMapProject[]) : [];
    } catch {
      return [];
    }
  });
  const [selectedForCombine, setSelectedForCombine] = useState<Set<string>>(new Set());
  const [combineName, setCombineName] = useState('Combined Project Layer');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [copiedUuid, setCopiedUuid] = useState(false);
  const [elevationDataset, setElevationDataset] = useState<ParsedDataset | null>(null);
  const [inspectedDatasetId, setInspectedDatasetId] = useState<string | null>(null);
  const [inspectedFeatureIdx, setInspectedFeatureIdx] = useState(0);
  const [liveElevations, setLiveElevations] = useState<Record<string, number>>({});
  const [copiedGeodata, setCopiedGeodata] = useState(false);
  const [newProjectTitle, setNewProjectTitle] = useState('');
  const [newProjectDesc, setNewProjectDesc] = useState('');
  const [savingProject, setSavingProject] = useState(false);

  const inspectedDataset = datasets.find((d) => d.id === inspectedDatasetId) || null;
  const inspectedFeatures = inspectedDataset?.geojson?.features || [];
  const inspectedFeature = inspectedFeatures[inspectedFeatureIdx] || inspectedFeatures[0] || undefined;
  const inspectedVertices = extractFeatureVertices(inspectedFeature);
  const primaryVertex = inspectedVertices[0] || (inspectedDataset?.bbox
    ? {
        lat: (inspectedDataset.bbox[1] + inspectedDataset.bbox[3]) / 2,
        lng: (inspectedDataset.bbox[0] + inspectedDataset.bbox[2]) / 2,
      }
    : null);

  // Fetch live DEM terrain elevation for inspected workspace item vertices
  useEffect(() => {
    if (!inspectedDataset || !primaryVertex) return;
    const sample = inspectedVertices.length > 0 ? inspectedVertices.slice(0, 25) : [primaryVertex];
    const missing = sample.filter(
      (pt) => liveElevations[`${pt.lat.toFixed(5)},${pt.lng.toFixed(5)}`] === undefined
    );
    if (missing.length === 0) return;

    const lats = missing.map((p) => p.lat.toFixed(5)).join(',');
    const lngs = missing.map((p) => p.lng.toFixed(5)).join(',');
    fetch(`https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lngs}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { elevation?: number[] } | null) => {
        if (!data?.elevation) return;
        setLiveElevations((prev) => {
          const next = { ...prev };
          missing.forEach((pt, i) => {
            const val = data.elevation?.[i];
            if (typeof val === 'number' && Number.isFinite(val)) {
              next[`${pt.lat.toFixed(5)},${pt.lng.toFixed(5)}`] = val;
            }
          });
          return next;
        });
      })
      .catch(() => {});
  }, [inspectedDatasetId, inspectedFeatureIdx, inspectedDataset?.id]);

  const handleRemoveWorkspaceDataset = (ds: ParsedDataset) => {
    setDatasets((prev) => prev.filter((x) => x.id !== ds.id));
    setSelectedForCombine((prev) => {
      const next = new Set(prev);
      next.delete(ds.id);
      return next;
    });
    if (inspectedDatasetId === ds.id) setInspectedDatasetId(null);
    if (user && /^\d+$/.test(ds.id)) {
      fetch(`/api/v1/datasets/${ds.id}`, { method: 'DELETE' }).catch(() => {});
    }
    notify(`Removed "${ds.name}" from workspace.`);
  };

  const handleRemoveSelectedDatasets = () => {
    if (selectedForCombine.size === 0) return;
    const toRemove = datasets.filter((d) => selectedForCombine.has(d.id));
    setDatasets((prev) => prev.filter((d) => !selectedForCombine.has(d.id)));
    if (inspectedDatasetId && selectedForCombine.has(inspectedDatasetId)) {
      setInspectedDatasetId(null);
    }
    if (user) {
      for (const ds of toRemove) {
        if (/^\d+$/.test(ds.id)) {
          fetch(`/api/v1/datasets/${ds.id}`, { method: 'DELETE' }).catch(() => {});
        }
      }
    }
    setSelectedForCombine(new Set());
    notify(`Removed ${toRemove.length} ${toRemove.length === 1 ? 'layer' : 'layers'} from workspace.`);
  };

  const notify = (msg: string) => {
    setStatusMsg(msg);
    setTimeout(() => setStatusMsg((cur) => (cur === msg ? null : cur)), 3200);
  };

  // Load cloud-saved projects & datasets when signed in
  useEffect(() => {
    if (!user) return;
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
        setProjects((prev) => {
          const seen = new Set(cloud.map((c) => c.id));
          return [...cloud, ...prev.filter((p) => !seen.has(p.id))];
        });
      })
      .catch(() => {});

    fetch('/api/v1/datasets')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data?.datasets || data.datasets.length === 0) return;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const cloudDs: ParsedDataset[] = data.datasets.map((d: any) => ({
          id: String(d.id),
          name: d.name,
          sourceFormat: d.source_format,
          dataType: d.data_type,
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
          const existing = new Set(prev.map((x) => x.id));
          return [...prev, ...cloudDs.filter((c) => !existing.has(c.id))];
        });
      })
      .catch(() => {});
  }, [user, setDatasets]);

  const handleSaveDatasetToCloud = async (ds: ParsedDataset) => {
    if (!user) {
      onOpenAuth();
      return;
    }
    const ok = await spendCredits(
      CLOUD_SAVE_COST,
      `Workbench Cloud Save: ${ds.name}`
    );
    if (!ok) return;

    try {
      const resp = await fetch('/api/v1/datasets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ds),
      });
      if (!resp.ok) throw new Error('Save failed');
      notify(`Saved "${ds.name}" to your account cloud storage (${CLOUD_SAVE_COST.toFixed(2)} cr).`);
    } catch {
      notify('Could not save dataset to account right now.');
    }
  };

  const handleSaveWorkspaceAsProject = async () => {
    const targetLayers =
      selectedForCombine.size > 0
        ? datasets.filter((d) => selectedForCombine.has(d.id))
        : datasets;
    if (targetLayers.length === 0) {
      notify('Add at least one layer to your workspace first.');
      return;
    }
    const title = newProjectTitle.trim() || `GeoCenter Project (${new Date().toLocaleDateString()})`;
    const ok = await spendCredits(CLOUD_SAVE_COST, `Save Map Project: ${title}`);
    if (!ok) return;

    setSavingProject(true);
    try {
      const firstBbox = targetLayers.find((d) => d.bbox)?.bbox;
      const view = firstBbox
        ? {
            lat: (firstBbox[1] + firstBbox[3]) / 2,
            lng: (firstBbox[0] + firstBbox[2]) / 2,
            zoom: 11,
          }
        : { lat: 53.5461, lng: -113.4938, zoom: 7 };

      const project: SavedMapProject = {
        id: `proj-${Date.now()}`,
        title,
        description: newProjectDesc.trim(),
        tags: [],
        savedAt: new Date().toISOString(),
        basemap: 'osm',
        view,
        datasets: targetLayers,
        overlays: [],
        drawnFeatures: [],
      };

      const next = [project, ...projects];
      setProjects(next);
      try {
        localStorage.setItem(PROJECT_LIBRARY_KEY, JSON.stringify(next));
      } catch {
        // ignore quota
      }

      if (user) {
        await fetch('/api/v1/maps', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(project),
        }).catch(() => {});
      }

      setNewProjectTitle('');
      setNewProjectDesc('');
      notify(
        `Saved "${title}" (${targetLayers.length} ${targetLayers.length === 1 ? 'layer' : 'layers'}) to Saved Map Projects!`
      );
    } finally {
      setSavingProject(false);
    }
  };

  const handleDeleteProject = async (id: string) => {
    const next = projects.filter((p) => p.id !== id);
    setProjects(next);
    try {
      localStorage.setItem(PROJECT_LIBRARY_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    if (user) {
      await fetch(`/api/v1/maps/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
    }
    notify('Deleted project.');
  };

  const handleExportProject = (p: SavedMapProject) => {
    const safe = p.title.toLowerCase().replace(/[^a-z0-9]+/g, '_') || 'project';
    const blob = new Blob([JSON.stringify(p, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safe}.geocenter.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const chosenForCombine = datasets.filter(
    (d) => selectedForCombine.has(d.id) && d.dataType === 'vector' && d.geojson
  );
  const combineCost = estimateCombineCost(
    chosenForCombine.length,
    chosenForCombine.reduce((s, d) => s + (d.sizeBytes ?? 0), 0)
  );

  const handleCombineSelected = async () => {
    if (chosenForCombine.length < 2) {
      notify('Select at least 2 vector layers to combine.');
      return;
    }
    const ok = await spendCredits(
      combineCost,
      `Combine ${chosenForCombine.length} layers → ${combineName || 'Combined Layer'}`
    );
    if (!ok) return;

    const merged = combineVectorDatasets(chosenForCombine, combineName);
    const mergedIds = new Set(chosenForCombine.map((d) => d.id));
    setDatasets((prev) => [...prev.filter((d) => !mergedIds.has(d.id)), merged]);
    setSelectedForCombine(new Set());
    notify(`Created combined layer "${merged.name}" (${merged.featureCount} features, ${combineCost.toFixed(2)} cr).`);
  };

  const vectorDatasets = datasets.filter((d) => d.dataType === 'vector' && d.geojson);

  return (
    <div className="space-y-6">
      {/* Workbench Header & Account UUID Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-2xs">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-sky-600 to-teal-600 text-white flex items-center justify-center shrink-0">
            <FolderKanban className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-extrabold text-slate-900 text-lg">Project Workbench</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Manage saved map projects, sync geo datasets to your account, and combine multiple layers into one.
            </p>
          </div>
        </div>

        {user ? (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center gap-2">
              <UserCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span className="text-slate-500">URL UUID:</span>
              <code className="font-mono text-[11px] font-semibold text-sky-700">
                {user.uuid}
              </code>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(`${window.location.origin}/u/${user.uuid}`);
                  setCopiedUuid(true);
                  setTimeout(() => setCopiedUuid(false), 1500);
                }}
                className="text-slate-400 hover:text-sky-600"
                title="Copy your workspace URL"
              >
                {copiedUuid ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
            <div className="px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center gap-1.5 font-mono text-[11px] text-slate-700">
              <HardDrive className="w-3.5 h-3.5 text-teal-600" />
              {(user.storageUsedBytes / (1024 * 1024)).toFixed(1)} / {Math.round(user.storageLimitBytes / (1024 * 1024))} MB
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={onOpenAuth}
            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold shrink-0"
          >
            Sign In to Cloud-Sync Projects
          </button>
        )}
      </div>

      {statusMsg && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-2.5 text-xs font-semibold text-emerald-800">
          {statusMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Saved Map Projects */}
        <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
            <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
              <MapIcon className="w-4 h-4 text-sky-600" />
              Saved Map Projects ({projects.length})
            </h3>
            <span className="text-[11px] text-slate-500">
              {user ? 'Synced to your account' : 'Stored in this browser'}
            </span>
          </div>

          {/* Quick Save Current Workspace Layers as a Project */}
          {datasets.length > 0 && (
            <div className="px-5 py-3.5 bg-sky-50/50 border-b border-sky-100 space-y-2">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-bold text-sky-900">
                  Save {selectedForCombine.size > 0 ? `${selectedForCombine.size} selected` : `all ${datasets.length}`} workspace {datasets.length === 1 ? 'layer' : 'layers'} as a Project
                </span>
                <span className="font-mono text-sky-700 font-semibold">
                  {CLOUD_SAVE_COST.toFixed(2)} cr
                </span>
              </div>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <input
                  type="text"
                  value={newProjectTitle}
                  onChange={(e) => setNewProjectTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSaveWorkspaceAsProject();
                  }}
                  placeholder="Project name (e.g. Alberta Pipeline Survey)..."
                  className="flex-1 rounded-xl border border-sky-200 bg-white px-3 py-2 text-xs focus:outline-none focus:border-sky-400"
                />
                <input
                  type="text"
                  value={newProjectDesc}
                  onChange={(e) => setNewProjectDesc(e.target.value)}
                  placeholder="Notes (optional)..."
                  className="sm:w-44 rounded-xl border border-sky-200 bg-white px-3 py-2 text-xs focus:outline-none focus:border-sky-400"
                />
                <button
                  type="button"
                  disabled={savingProject}
                  onClick={handleSaveWorkspaceAsProject}
                  className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5 shrink-0 shadow-2xs transition"
                >
                  <CloudUpload className="w-3.5 h-3.5" />
                  {savingProject ? 'Saving...' : 'Save Project'}
                </button>
              </div>
            </div>
          )}

          {projects.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 space-y-2">
              <p className="font-semibold text-slate-700">No saved projects yet.</p>
              <p>
                Use the <strong>Save Project</strong> bar above to save your current Workspace Layers into a project, or open the <strong>Map Viewer</strong> → middle menu → <strong>Save / Open</strong>.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {projects.map((p) => (
                <div key={p.id} className="p-4 hover:bg-slate-50/70 transition flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="font-bold text-sm text-slate-900 truncate">{p.title}</div>
                    {p.description && (
                      <p className="text-xs text-slate-600 line-clamp-2">{p.description}</p>
                    )}
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                      <span>{p.datasets.length} layers</span>
                      <span>•</span>
                      <span>{p.drawnFeatures?.length || 0} sketches</span>
                      <span>•</span>
                      <span>{new Date(p.savedAt).toLocaleDateString()}</span>
                      {p.tags?.map((t) => (
                        <span key={t} className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 font-medium">
                          #{t}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenProjectInMap(p)}
                      className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1"
                    >
                      <MapIcon className="w-3.5 h-3.5" />
                      Open
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportProject(p)}
                      className="p-1.5 rounded-lg border border-slate-200 hover:border-sky-400 text-slate-600"
                      title="Download .geocenter.json"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteProject(p.id)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                      title="Delete project"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right: Workspace Layers + Combine Layers Tool */}
        <div className="lg:col-span-5 space-y-5">
          {/* Combine Layers Card */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                <GitMerge className="w-4 h-4 text-teal-600" />
                Combine Layers
              </h3>
              <span className="text-[11px] text-slate-500">
                {selectedForCombine.size} selected
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Select 2 or more vector layers below to merge them into one unified WGS 84 layer (each feature keeps its original layer name).
            </p>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={combineName}
                onChange={(e) => setCombineName(e.target.value)}
                placeholder="Combined layer name"
                className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs focus:outline-none focus:border-sky-400"
              />
              <button
                type="button"
                disabled={selectedForCombine.size < 2}
                onClick={handleCombineSelected}
                className="px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0"
              >
                <GitMerge className="w-3.5 h-3.5" />
                Combine{combineCost > 0 ? ` (${combineCost.toFixed(2)} cr)` : ''}
              </button>
            </div>
          </div>

          {/* Workspace Datasets List */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2 bg-slate-50/70">
              <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                <Layers className="w-4 h-4 text-sky-600" />
                Workspace Layers ({datasets.length})
              </h3>
              <div className="flex items-center gap-2.5">
                {selectedForCombine.size > 0 && (
                  <button
                    type="button"
                    onClick={handleRemoveSelectedDatasets}
                    className="text-xs font-semibold text-rose-600 hover:text-rose-700 flex items-center gap-1"
                    title="Remove all checked items from workspace"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Remove ({selectedForCombine.size})
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenConverter}
                  className="text-xs font-semibold text-sky-600 hover:underline flex items-center gap-0.5"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Data
                </button>
              </div>
            </div>

            {datasets.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No layers in your workspace yet. Upload data in the Converter or Map Viewer.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
                {datasets.map((ds) => {
                  const canCombine = ds.dataType === 'vector' && Boolean(ds.geojson);
                  const lengthM = computeFeatureCollectionLengthMeters(ds.geojson);
                  const lengthLabel = formatPipelineDistance(lengthM);
                  const isInspected = inspectedDatasetId === ds.id;
                  return (
                    <div
                      key={ds.id}
                      onClick={() => {
                        setInspectedDatasetId(isInspected ? null : ds.id);
                        setInspectedFeatureIdx(0);
                      }}
                      className={`p-3.5 flex items-center justify-between gap-2 text-xs cursor-pointer transition ${
                        isInspected ? 'bg-sky-50/80 ring-1 ring-inset ring-sky-300' : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <input
                          type="checkbox"
                          disabled={!canCombine}
                          checked={selectedForCombine.has(ds.id)}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) =>
                            setSelectedForCombine((prev) => {
                              const next = new Set(prev);
                              if (e.target.checked) next.add(ds.id);
                              else next.delete(ds.id);
                              return next;
                            })
                          }
                          className="rounded border-slate-300 text-teal-600 shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-slate-900 truncate flex items-center gap-1.5">
                            <span className="truncate">{ds.name}</span>
                            {isInspected && (
                              <span className="px-1.5 py-0.2 rounded bg-sky-600 text-white text-[9px] font-bold uppercase shrink-0">
                                Inspecting
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-1.5">
                            <span>{ds.sourceFormat} • {ds.featureCount} features</span>
                            {lengthLabel && (
                              <span className="font-mono font-semibold text-sky-700 bg-sky-50 px-1.5 py-0.2 rounded">
                                {lengthLabel}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                        {lengthM > 0 && (
                          <button
                            type="button"
                            onClick={() => setElevationDataset(ds)}
                            className="p-1.5 rounded-lg border border-sky-200 bg-sky-50 hover:border-sky-400 text-sky-700"
                            title="View Elevation Profile"
                          >
                            <Mountain className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleSaveDatasetToCloud(ds)}
                          className="px-2 py-1 rounded-lg border border-slate-200 hover:border-teal-400 text-teal-700 flex items-center gap-1 text-[11px] font-medium"
                          title={`Save layer to account cloud storage (${CLOUD_SAVE_COST.toFixed(2)} cr)`}
                        >
                          <CloudUpload className="w-3.5 h-3.5" />
                          <span>{CLOUD_SAVE_COST.toFixed(2)} cr</span>
                        </button>
                        {canCombine && (
                          <button
                            type="button"
                            onClick={() => onOpenDatasetInMap(ds.id)}
                            className="p-1.5 rounded-lg border border-slate-200 hover:border-sky-400 text-sky-700"
                            title="Open on Map"
                          >
                            <MapIcon className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={onOpenConverter}
                          className="p-1.5 rounded-lg border border-slate-200 hover:border-slate-400 text-slate-600"
                          title="Open in Converter"
                        >
                          <ArrowLeftRight className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveWorkspaceDataset(ds)}
                          className="p-1.5 rounded-lg border border-rose-200 hover:bg-rose-50 text-rose-600"
                          title="Remove from workspace"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Full Geodata Inspector Panel for Selected Workspace Item */}
          {inspectedDataset && (() => {
            const utm = primaryVertex ? latLonToUtm(primaryVertex.lat, primaryVertex.lng) : null;
            const elevKey = primaryVertex ? `${primaryVertex.lat.toFixed(5)},${primaryVertex.lng.toFixed(5)}` : '';
            const props = inspectedFeature?.properties || {};
            const propElev =
              props.Elevation_m !== undefined && Number.isFinite(Number(props.Elevation_m))
                ? Number(props.Elevation_m)
                : primaryVertex?.z !== undefined
                ? primaryVertex.z
                : liveElevations[elevKey];
            const elevFt = propElev !== undefined ? Math.round(propElev * 3.28084) : null;
            const lsdVal = String(props.LSD || props.Surface_Location || utm?.lsd || '—');
            const lengthM = computeFeatureCollectionLengthMeters(inspectedDataset.geojson);
            const lengthStr = formatPipelineDistance(lengthM);
            const nav = primaryVertex ? buildNavLinks(primaryVertex.lat, primaryVertex.lng) : null;
            const photoSrc =
              typeof props.Photo_Data === 'string' && props.Photo_Data.startsWith('data:image/')
                ? props.Photo_Data
                : '';

            const handleCopyGeodata = () => {
              const lines = [
                `Layer: ${inspectedDataset.name} (${inspectedDataset.sourceFormat})`,
                primaryVertex ? `Lat / Lon (WGS 84): ${primaryVertex.lat.toFixed(6)}, ${primaryVertex.lng.toFixed(6)}` : '',
                primaryVertex ? `DMS: ${formatDms(primaryVertex.lat, true)}, ${formatDms(primaryVertex.lng, false)}` : '',
                utm ? `UTM Zone: ${utm.zone}${utm.band} (${utm.hemisphere}) · CM ${utm.centralMeridian}°` : '',
                utm ? `Northing: ${utm.northing.toFixed(2)} m` : '',
                utm ? `Easting: ${utm.easting.toFixed(2)} m` : '',
                propElev !== undefined ? `Elevation: ${propElev.toFixed(1)} m (${elevFt} ft)` : '',
                lsdVal && lsdVal !== '—' ? `LSD: ${lsdVal}` : '',
                lengthStr ? `Length: ${lengthStr}` : '',
              ].filter(Boolean);
              navigator.clipboard.writeText(lines.join('\n'));
              setCopiedGeodata(true);
              setTimeout(() => setCopiedGeodata(false), 1800);
            };

            return (
              <div className="bg-white rounded-2xl border-2 border-sky-300 shadow-md overflow-hidden">
                <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-sky-400 flex items-center gap-1.5">
                      <Compass className="w-3.5 h-3.5" />
                      Full Geodata Inspector
                    </div>
                    <div className="text-sm font-extrabold truncate">{inspectedDataset.name}</div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={handleCopyGeodata}
                      className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-bold flex items-center gap-1"
                    >
                      {copiedGeodata ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedGeodata ? 'Copied' : 'Copy'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setInspectedDatasetId(null)}
                      className="p-1 rounded-lg bg-white/10 hover:bg-white/20 text-slate-300"
                      title="Close inspector"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="p-4 space-y-3 text-xs">
                  {/* Feature Selector if multiple features */}
                  {inspectedFeatures.length > 1 && (
                    <div className="flex items-center justify-between gap-2 bg-slate-50 rounded-xl px-3 py-2 border border-slate-200">
                      <span className="text-[11px] font-bold text-slate-600">
                        Feature {inspectedFeatureIdx + 1} of {inspectedFeatures.length}
                      </span>
                      <select
                        value={inspectedFeatureIdx}
                        onChange={(e) => setInspectedFeatureIdx(Number(e.target.value))}
                        className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-800 max-w-[200px]"
                      >
                        {inspectedFeatures.slice(0, 100).map((f, idx) => (
                          <option key={idx} value={idx}>
                            #{idx + 1} · {String(f.properties?.name || f.properties?.Name || f.geometry?.type || 'Feature')}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {/* Core Geodetic Coordinates: Lat/Lon, DMS, UTM Northing/Easting, Elevation, LSD */}
                  {primaryVertex && utm && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      <div className="rounded-xl bg-sky-50/70 border border-sky-200 p-2.5">
                        <div className="text-[10px] font-bold uppercase text-sky-700">Latitude (WGS 84)</div>
                        <div className="font-mono font-extrabold text-slate-900 mt-0.5">
                          {primaryVertex.lat.toFixed(6)}°
                        </div>
                        <div className="font-mono text-[10px] text-slate-500">
                          {formatDms(primaryVertex.lat, true)}
                        </div>
                      </div>
                      <div className="rounded-xl bg-sky-50/70 border border-sky-200 p-2.5">
                        <div className="text-[10px] font-bold uppercase text-sky-700">Longitude (WGS 84)</div>
                        <div className="font-mono font-extrabold text-slate-900 mt-0.5">
                          {primaryVertex.lng.toFixed(6)}°
                        </div>
                        <div className="font-mono text-[10px] text-slate-500">
                          {formatDms(primaryVertex.lng, false)}
                        </div>
                      </div>
                      <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-2.5">
                        <div className="text-[10px] font-bold uppercase text-emerald-700">Elevation (DEM)</div>
                        <div className="font-mono font-extrabold text-slate-900 mt-0.5">
                          {propElev !== undefined ? `${propElev.toFixed(1)} m` : 'Loading...'}
                        </div>
                        <div className="font-mono text-[10px] text-slate-500">
                          {elevFt !== null ? `${elevFt.toLocaleString()} ft ASL` : 'Terrain height'}
                        </div>
                      </div>
                      <div className="rounded-xl bg-violet-50/70 border border-violet-200 p-2.5">
                        <div className="text-[10px] font-bold uppercase text-violet-700">UTM Northing</div>
                        <div className="font-mono font-extrabold text-slate-900 mt-0.5">
                          {utm.northing.toFixed(2)} m
                        </div>
                        <div className="font-mono text-[10px] text-slate-500">
                          Zone {utm.zone}{utm.band} ({utm.hemisphere})
                        </div>
                      </div>
                      <div className="rounded-xl bg-violet-50/70 border border-violet-200 p-2.5">
                        <div className="text-[10px] font-bold uppercase text-violet-700">UTM Easting</div>
                        <div className="font-mono font-extrabold text-slate-900 mt-0.5">
                          {utm.easting.toFixed(2)} m
                        </div>
                        <div className="font-mono text-[10px] text-slate-500">
                          CM {utm.centralMeridian}° · WGS 84
                        </div>
                      </div>
                      <div className="rounded-xl bg-amber-50/70 border border-amber-200 p-2.5">
                        <div className="text-[10px] font-bold uppercase text-amber-800">Legal Subdivision (LSD)</div>
                        <div className="font-mono font-extrabold text-slate-900 mt-0.5 truncate">
                          {lsdVal}
                        </div>
                        <div className="font-mono text-[10px] text-slate-500 truncate">
                          {inspectedFeature?.geometry?.type || inspectedDataset.geometryTypes.join(', ')}
                          {lengthStr ? ` · ${lengthStr}` : ''}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Bounding Box & Quick Navigation */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-slate-50 rounded-xl px-3 py-2 border border-slate-200">
                    <div className="font-mono text-slate-600">
                      CRS: <strong>{inspectedDataset.detectedCrs}</strong>
                      {inspectedDataset.bbox && (
                        <> · BBox: {inspectedDataset.bbox.map((n) => n.toFixed(4)).join(', ')}</>
                      )}
                    </div>
                    {nav && (
                      <div className="flex items-center gap-1.5 font-bold">
                        <a href={nav.google} target="_blank" rel="noreferrer" className="text-sky-700 hover:underline flex items-center gap-0.5">
                          <Navigation className="w-3 h-3" /> Google
                        </a>
                        <span className="text-slate-300">·</span>
                        <a href={nav.apple} target="_blank" rel="noreferrer" className="text-sky-700 hover:underline">
                          Apple
                        </a>
                        <span className="text-slate-300">·</span>
                        <a href={nav.waze} target="_blank" rel="noreferrer" className="text-sky-700 hover:underline">
                          Waze
                        </a>
                      </div>
                    )}
                  </div>

                  {photoSrc && (
                    <img
                      src={photoSrc}
                      alt={inspectedDataset.name}
                      className="w-full max-h-44 object-cover rounded-xl border border-slate-200"
                    />
                  )}

                  {/* Vertices Table (for lines / polygons with multiple points) */}
                  {inspectedVertices.length > 1 && (
                    <div className="space-y-1">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        Vertices ({inspectedVertices.length} total — showing first {Math.min(25, inspectedVertices.length)})
                      </div>
                      <div className="max-h-36 overflow-auto rounded-xl border border-slate-200">
                        <table className="w-full text-[11px] text-left font-mono">
                          <thead className="bg-slate-50 text-slate-500 sticky top-0">
                            <tr>
                              <th className="px-2 py-1">#</th>
                              <th className="px-2 py-1">Lat</th>
                              <th className="px-2 py-1">Lon</th>
                              <th className="px-2 py-1">Northing</th>
                              <th className="px-2 py-1">Easting</th>
                              <th className="px-2 py-1">Elev (m)</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {inspectedVertices.slice(0, 25).map((pt, i) => {
                              const u = latLonToUtm(pt.lat, pt.lng);
                              const e = pt.z ?? liveElevations[`${pt.lat.toFixed(5)},${pt.lng.toFixed(5)}`];
                              return (
                                <tr key={i} className="hover:bg-sky-50/40">
                                  <td className="px-2 py-1 text-slate-400">{i + 1}</td>
                                  <td className="px-2 py-1">{pt.lat.toFixed(5)}</td>
                                  <td className="px-2 py-1">{pt.lng.toFixed(5)}</td>
                                  <td className="px-2 py-1">{u.northing.toFixed(1)}</td>
                                  <td className="px-2 py-1">{u.easting.toFixed(1)}</td>
                                  <td className="px-2 py-1">{e !== undefined ? `${e.toFixed(1)} m` : '—'}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* All Feature Attributes */}
                  {Object.keys(props).filter((k) => k !== 'Photo_Data').length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        All Attributes &amp; Metadata
                      </div>
                      <div className="max-h-40 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
                        {Object.entries(props)
                          .filter(([k]) => k !== 'Photo_Data')
                          .map(([k, v]) => (
                            <div key={k} className="px-3 py-1.5 flex items-start justify-between gap-3 text-[11px]">
                              <span className="font-semibold text-slate-500 shrink-0">{k}</span>
                              <span className="font-mono text-slate-900 text-right break-all">
                                {String(v ?? '—')}
                              </span>
                            </div>
                          ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })()}
          {vectorDatasets.length === 1 && (
            <p className="text-[11px] text-slate-400 text-center">
              Tip: Add one more vector layer to use Combine Layers.
            </p>
          )}
        </div>
      </div>

      {elevationDataset && (
        <ElevationProfileModal
          dataset={elevationDataset}
          savedProjects={projects}
          onClose={() => setElevationDataset(null)}
          onLocateOnMainMap={(pt, label, lsd) => {
            onLocateElevationInMap({
              lat: pt.lat,
              lng: pt.lng,
              elevationM: pt.elevationM,
              distanceKm: pt.distanceKm,
              label: label?.trim() || elevationDataset.name,
              lsd,
            });
          }}
          onSaveElevationToMap={(ds) => {
            setDatasets((prev) => (prev.some((x) => x.id === ds.id) ? prev : [...prev, ds]));
            notify(`Saved elevation point "${ds.name}" to your workspace & map layers.`);
          }}
          onSaveElevationToProject={async (ds, pt, targetProjectId, newProjectTitle) => {
            setDatasets((prev) => (prev.some((x) => x.id === ds.id) ? prev : [...prev, ds]));
            let updatedProject: SavedMapProject;
            if (targetProjectId === 'new') {
              updatedProject = {
                id: `proj-${Date.now()}`,
                title: newProjectTitle || `${elevationDataset.name} Elevation Project`,
                description: `Includes saved elevation point "${ds.name}"`,
                tags: ['elevation'],
                savedAt: new Date().toISOString(),
                basemap: 'satellite',
                view: { lat: pt.lat, lng: pt.lng, zoom: 14 },
                datasets: [elevationDataset, ds],
                overlays: [],
                drawnFeatures: [],
              };
              const next = [updatedProject, ...projects];
              setProjects(next);
              try {
                localStorage.setItem(PROJECT_LIBRARY_KEY, JSON.stringify(next));
              } catch {
                // ignore
              }
            } else {
              const existing = projects.find((p) => p.id === targetProjectId);
              if (!existing) return;
              const nextDatasets = existing.datasets.some((x) => x.id === ds.id)
                ? existing.datasets
                : [...existing.datasets, ds];
              updatedProject = {
                ...existing,
                savedAt: new Date().toISOString(),
                datasets: nextDatasets,
              };
              const next = [
                updatedProject,
                ...projects.filter((p) => p.id !== targetProjectId),
              ];
              setProjects(next);
              try {
                localStorage.setItem(PROJECT_LIBRARY_KEY, JSON.stringify(next));
              } catch {
                // ignore
              }
            }

            if (user) {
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
