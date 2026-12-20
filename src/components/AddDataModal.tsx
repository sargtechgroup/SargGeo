import { useRef, useState } from 'react';
import {
  X,
  Upload,
  FolderKanban,
  Sparkles,
  Globe,
  Grid,
  ClipboardPaste,
  Link2,
  Search,
  Plus,
  Layers,
  AlertCircle,
  Grid2x2,
  CheckCircle2,
  ArrowLeft,
  Coins,
} from 'lucide-react';
import { parseUploadedFiles, type ParsedDataset } from '../engine/geoConverter.ts';
import { SAMPLE_DATASETS } from '../data/sampleDatasets.ts';
import { wktToGeometry } from '../engine/wkt.ts';
import { LSD_MAP_LOOKUP_COST } from '../engine/credits.ts';
import { useCredits } from '../context/CreditsContext.tsx';
import {
  COLOR_SWATCHES,
  GOOGLE_POINT_ICONS,
  renderMarkerSvg,
  type LayerStyle,
} from '../engine/mapIcons.ts';

export interface MapOverlayLayer {
  id: string;
  name: string;
  kind: 'wms' | 'xyz';
  url: string;
  wmsLayers?: string;
  opacity: number;
  visible: boolean;
}

interface AddDataModalProps {
  datasets: ParsedDataset[];
  onClose: () => void;
  onAddDatasets: (newDatasets: ParsedDataset[], style: LayerStyle) => void;
  onAddOverlay: (overlay: MapOverlayLayer) => void;
  onFocusDataset: (id: string) => void;
}

type SourceTab = 'library' | 'samples' | 'wms' | 'tiles' | 'paste' | 'url';

const SOURCE_TABS: { id: SourceTab; label: string; sub: string; icon: typeof Layers }[] = [
  { id: 'library', label: 'My Library', sub: 'Upload & workspace', icon: FolderKanban },
  { id: 'samples', label: 'Starter Maps', sub: 'Ready-to-use layers', icon: Sparkles },
  { id: 'wms', label: 'WMS Overlay', sub: 'OGC map servers', icon: Globe },
  { id: 'tiles', label: 'XYZ Tiles', sub: 'Custom tile URLs', icon: Grid },
  { id: 'paste', label: 'Paste Data', sub: 'GeoJSON, CSV, WKT', icon: ClipboardPaste },
  { id: 'url', label: 'From URL', sub: 'Remote GeoJSON/CSV', icon: Link2 },
];

const TILE_PRESETS = [
  {
    name: 'Waymarked Hiking Trails',
    url: 'https://tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png',
  },
  {
    name: 'OpenSeaMap Seamarks',
    url: 'https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png',
  },
  {
    name: 'Waymarked Cycling Routes',
    url: 'https://tile.waymarkedtrails.org/cycling/{z}/{x}/{y}.png',
  },
];

const WMS_PRESETS = [
  {
    name: 'Terrestris OSM Overlay',
    url: 'https://ows.terrestris.de/osm/service?',
    layers: 'OSM-Overlay-WMS',
  },
  {
    name: 'Terrestris SRTM Hillshade',
    url: 'https://ows.terrestris.de/osm/service?',
    layers: 'SRTM30-Hillshade',
  },
];

const AUTO_LSD_KEYS = new Set(['LSD', 'lsd', 'LSD_Quarter', 'LSD_Section', 'LSD_Township', 'LSD_Range', 'LSD_Meridian']);

function stripAutoLsd(list: ParsedDataset[]): ParsedDataset[] {
  return list.map((ds) => {
    if (!ds.geojson?.features) return ds;
    return {
      ...ds,
      columns: ds.columns.filter((c) => !AUTO_LSD_KEYS.has(c)),
      geojson: {
        ...ds.geojson,
        features: ds.geojson.features.map((f) => {
          const nextProps: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(f.properties || {})) {
            if (!AUTO_LSD_KEYS.has(k)) nextProps[k] = v;
          }
          return { ...f, properties: nextProps };
        }),
      },
    };
  });
}

export function AddDataModal({
  datasets,
  onClose,
  onAddDatasets,
  onAddOverlay,
  onFocusDataset,
}: AddDataModalProps) {
  const { spendCredits } = useCredits();
  const fileRef = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<SourceTab>('library');
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'vector' | 'raster'>('all');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Import Wizard step: lets user choose Free (no LSD) vs Paid Auto-LSD before adding to map
  const [pendingImport, setPendingImport] = useState<ParsedDataset[] | null>(null);
  const [includeLsd, setIncludeLsd] = useState<boolean>(false);

  // Custom Layer Style (Line color, width & Google-style point icon)
  const [style, setStyle] = useState<LayerStyle>({
    color: '#0284c7',
    weight: 3,
    pointIcon: 'pin',
  });

  // WMS state
  const [wmsName, setWmsName] = useState('');
  const [wmsUrl, setWmsUrl] = useState('');
  const [wmsLayers, setWmsLayers] = useState('');
  const [wmsOpacity, setWmsOpacity] = useState(0.8);

  // XYZ Tile state
  const [tileName, setTileName] = useState('');
  const [tileUrl, setTileUrl] = useState('');
  const [tileOpacity, setTileOpacity] = useState(0.85);

  // Paste state
  const [pasteName, setPasteName] = useState('Pasted Layer');
  const [pasteText, setPasteText] = useState('');

  // URL state
  const [remoteUrl, setRemoteUrl] = useState('');

  const stageForImportWizard = (parsed: ParsedDataset[]) => {
    const hasVectorWithLsd = parsed.some(
      (d) =>
        d.dataType === 'vector' &&
        d.geojson?.features?.some((f) => Boolean(f.properties?.LSD))
    );
    if (!hasVectorWithLsd) {
      onAddDatasets(parsed, style);
      onClose();
      return;
    }
    setPendingImport(parsed);
    setIncludeLsd(false);
  };

  const countLsdFeatures = (list: ParsedDataset[]) =>
    list.reduce(
      (sum, d) =>
        sum +
        (d.geojson?.features?.filter((f) => Boolean(f.properties?.LSD)).length || 0),
      0
    );

  const handleConfirmImportWizard = async () => {
    if (!pendingImport) return;
    const lsdCount = countLsdFeatures(pendingImport);
    const lsdCost = Number((lsdCount * LSD_MAP_LOOKUP_COST).toFixed(2));
    if (includeLsd) {
      const ok = await spendCredits(
        lsdCost,
        `Map Import Auto-LSD (${pendingImport.map((d) => d.name).join(', ')} · ${lsdCount} × ${LSD_MAP_LOOKUP_COST.toFixed(2)} cr)`
      );
      if (!ok) return;
      onAddDatasets(pendingImport, style);
    } else {
      onAddDatasets(stripAutoLsd(pendingImport), style);
    }
    setPendingImport(null);
    onClose();
  };

  const handleUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const parsed = await parseUploadedFiles(Array.from(files));
      stageForImportWizard(parsed);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to parse files.');
    } finally {
      setBusy(false);
    }
  };

  const handleLoadSample = async (sampleId: string) => {
    const s = SAMPLE_DATASETS.find((x) => x.id === sampleId);
    if (!s) return;
    setBusy(true);
    try {
      const file = new File([s.content], s.fileName, { type: s.mimeType });
      const parsed = await parseUploadedFiles([file]);
      onAddDatasets(parsed, style);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleAddWms = () => {
    if (!wmsUrl.trim() || !wmsLayers.trim()) {
      setError('Enter both a WMS service URL and at least one layer name.');
      return;
    }
    onAddOverlay({
      id: `wms-${Date.now()}`,
      name: wmsName.trim() || wmsLayers.trim(),
      kind: 'wms',
      url: wmsUrl.trim(),
      wmsLayers: wmsLayers.trim(),
      opacity: wmsOpacity,
      visible: true,
    });
    onClose();
  };

  const handleAddTile = () => {
    if (!tileUrl.trim() || !tileUrl.includes('{z}')) {
      setError('Enter a valid XYZ tile URL containing {z}, {x}, and {y}.');
      return;
    }
    onAddOverlay({
      id: `xyz-${Date.now()}`,
      name: tileName.trim() || 'Custom Tile Overlay',
      kind: 'xyz',
      url: tileUrl.trim(),
      opacity: tileOpacity,
      visible: true,
    });
    onClose();
  };

  const handleParsePaste = async () => {
    const raw = pasteText.trim();
    if (!raw) {
      setError('Paste GeoJSON, CSV (Name,Longitude,Latitude), KML, or WKT text first.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      // Check if raw WKT geometry
      const wktGeom = wktToGeometry(raw);
      if (wktGeom) {
        const geo = JSON.stringify({
          type: 'FeatureCollection',
          features: [{ type: 'Feature', geometry: wktGeom, properties: { name: pasteName || 'WKT Shape' } }],
        });
        const parsed = await parseUploadedFiles([new File([geo], `${pasteName || 'pasted'}.geojson`)]);
        stageForImportWizard(parsed);
        return;
      }

      const ext = raw.startsWith('{') || raw.startsWith('[')
        ? '.geojson'
        : raw.startsWith('<')
        ? raw.includes('<gpx')
          ? '.gpx'
          : '.kml'
        : '.csv';
      const file = new File([raw], `${pasteName.trim() || 'pasted_data'}${ext}`);
      const parsed = await parseUploadedFiles([file]);
      stageForImportWizard(parsed);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not parse pasted data.');
    } finally {
      setBusy(false);
    }
  };

  const handleFetchUrl = async () => {
    const url = remoteUrl.trim();
    if (!url) {
      setError('Enter a direct URL to a GeoJSON, KML, GPX, or CSV file.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const resp = await fetch(url);
      if (!resp.ok) throw new Error(`HTTP ${resp.status} while fetching URL.`);
      const text = await resp.text();
      const guessedName = url.split('/').pop()?.split('?')[0] || 'remote_layer.geojson';
      const file = new File([text], guessedName);
      const parsed = await parseUploadedFiles([file]);
      stageForImportWizard(parsed);
    } catch (e) {
      setError(
        `Could not load URL (make sure the server allows CORS): ${e instanceof Error ? e.message : String(e)}`
      );
    } finally {
      setBusy(false);
    }
  };

  const filteredDatasets = datasets.filter((d) => {
    if (typeFilter !== 'all' && d.dataType !== typeFilter) return false;
    if (!search.trim()) return true;
    return d.name.toLowerCase().includes(search.toLowerCase()) || d.sourceFormat.toLowerCase().includes(search.toLowerCase());
  });

  if (pendingImport) {
    const totalFeatures = pendingImport.reduce((sum, d) => sum + (d.featureCount || 0), 0);
    const lsdCount = countLsdFeatures(pendingImport);
    const lsdCost = Number((lsdCount * LSD_MAP_LOOKUP_COST).toFixed(2));
    const firstDs = pendingImport[0];
    const previewCols = (firstDs?.columns || []).filter((c) => !AUTO_LSD_KEYS.has(c)).slice(0, 6);
    const previewRows = pendingImport.flatMap((d) =>
      (d.geojson?.features || []).map((f) => ({ layerName: d.name, feature: f }))
    );

    return (
      <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6">
        <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden">
          {/* Wizard Header */}
          <div className="px-5 py-4 bg-gradient-to-r from-slate-900 via-slate-800 to-sky-900 text-white flex items-center justify-between">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-sky-300">
                Map Import Wizard
              </div>
              <h2 className="font-extrabold text-base">
                {pendingImport.map((d) => d.name).join(', ')}
              </h2>
              <p className="text-xs text-slate-300 mt-0.5">
                {pendingImport.length} {pendingImport.length === 1 ? 'layer' : 'layers'} · {totalFeatures} features · {firstDs?.detectedCrs || 'EPSG:4326'}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {/* Option Cards: Free (No LSD) vs Paid (With Auto-LSD) */}
            <div className="space-y-2">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Choose Legal Subdivision (LSD) Option
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setIncludeLsd(false)}
                  className={`p-4 rounded-2xl border-2 text-left transition space-y-1.5 ${
                    !includeLsd
                      ? 'border-sky-500 bg-sky-50/70 shadow-sm'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                      <Layers className="w-4 h-4 text-sky-600" />
                      Import Without LSD
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-extrabold">
                      FREE · 0.00 cr
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    Plot all {totalFeatures} features onto the map with your original file attributes only (no auto-LSD tagging).
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setIncludeLsd(true)}
                  className={`p-4 rounded-2xl border-2 text-left transition space-y-1.5 ${
                    includeLsd
                      ? 'border-amber-500 bg-amber-50/70 shadow-sm'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                      <Grid2x2 className="w-4 h-4 text-amber-600" />
                      Include Auto-LSD Tags
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-amber-200 text-amber-950 text-[10px] font-extrabold font-mono">
                      {lsdCost.toFixed(2)} cr
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    Automatically calculate &amp; attach exact Canadian ATS/DLS <strong>LSD</strong> to all {lsdCount} {lsdCount === 1 ? 'feature' : 'features'} ({lsdCount} × {LSD_MAP_LOOKUP_COST.toFixed(2)} cr = <strong>{lsdCost.toFixed(2)} cr</strong>).
                  </p>
                </button>
              </div>
            </div>

            {/* Full Scrollable Spreadsheet Preview of ALL Features */}
            {previewRows.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Data Preview (all {previewRows.length} features)
                </div>
                <div className="max-h-64 overflow-auto rounded-xl border border-slate-200">
                  <table className="w-full text-[11px] text-left">
                    <thead className="bg-slate-50 text-slate-500 font-semibold sticky top-0 z-10">
                      <tr>
                        <th className="px-2.5 py-1.5">#</th>
                        {previewCols.map((col) => (
                          <th key={col} className="px-2.5 py-1.5 truncate max-w-[120px]">
                            {col}
                          </th>
                        ))}
                        <th className="px-2.5 py-1.5 text-amber-700">LSD</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {previewRows.map(({ feature: f }, idx) => (
                        <tr key={idx} className="hover:bg-slate-50/70">
                          <td className="px-2.5 py-1.5 font-mono text-slate-400">{idx + 1}</td>
                          {previewCols.map((col) => (
                            <td key={col} className="px-2.5 py-1.5 text-slate-700 truncate max-w-[120px]">
                              {String(f.properties?.[col] ?? '—')}
                            </td>
                          ))}
                          <td className="px-2.5 py-1.5 font-mono whitespace-nowrap">
                            {includeLsd ? (
                              <span className="text-amber-800 font-bold">
                                Included ({LSD_MAP_LOOKUP_COST.toFixed(2)} cr)
                              </span>
                            ) : (
                              <span className="text-slate-400 italic">Excluded</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          {/* Footer Actions */}
          <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setPendingImport(null)}
              className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-bold text-slate-700 flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back
            </button>
            <button
              type="button"
              onClick={handleConfirmImportWizard}
              className={`px-5 py-2.5 rounded-xl text-xs font-extrabold flex items-center gap-2 shadow-sm transition ${
                includeLsd
                  ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                  : 'bg-sky-600 hover:bg-sky-500 text-white'
              }`}
            >
              {includeLsd ? (
                <>
                  <Coins className="w-4 h-4" />
                  Pay {lsdCost.toFixed(2)} cr &amp; Import with LSD
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  Import Without LSD (Free)
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[88vh] flex flex-col overflow-hidden">
        {/* Top Accent Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-slate-900 via-slate-800 to-sky-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-sky-500/20 border border-sky-400/30 flex items-center justify-center">
              <Layers className="w-4 h-4 text-sky-300" />
            </div>
            <div>
              <h2 className="font-bold text-sm tracking-tight">Add Layer to Map</h2>
              <p className="text-[11px] text-slate-300">
                Import local files, live WMS/XYZ map overlays, pasted coordinates, or remote URLs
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

        {/* Distinct Vertical Sidebar + Content Body */}
        <div className="flex-1 min-h-0 flex flex-col sm:flex-row">
          {/* Left Source Nav */}
          <aside className="sm:w-52 shrink-0 bg-slate-50 border-b sm:border-b-0 sm:border-r border-slate-200 p-2.5 flex sm:flex-col gap-1 overflow-x-auto">
            {SOURCE_TABS.map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setTab(t.id);
                    setError(null);
                  }}
                  className={`px-3 py-2.5 rounded-xl text-left transition flex items-center gap-2.5 shrink-0 ${
                    active
                      ? 'bg-sky-600 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-white hover:shadow-2xs'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-white' : 'text-sky-600'}`} />
                  <div className="min-w-0">
                    <div className="text-xs font-bold leading-tight">{t.label}</div>
                    <div className={`text-[10px] truncate ${active ? 'text-sky-100' : 'text-slate-400'}`}>
                      {t.sub}
                    </div>
                  </div>
                </button>
              );
            })}
          </aside>

          {/* Right Panel */}
          <div className="flex-1 p-5 overflow-y-auto space-y-4">
            {/* Layer Appearance Picker (Line Color, Width & Google-style Point Icon) */}
            {['library', 'samples', 'paste', 'url'].includes(tab) && (
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                    Layer Color &amp; Map Icon
                  </span>
                  <div className="flex items-center gap-1.5">
                    {COLOR_SWATCHES.map((sw) => (
                      <button
                        key={sw.hex}
                        type="button"
                        onClick={() => setStyle((s) => ({ ...s, color: sw.hex }))}
                        title={sw.name}
                        className={`w-5 h-5 rounded-full border-2 transition ${
                          style.color.toLowerCase() === sw.hex
                            ? 'border-slate-900 scale-110'
                            : 'border-white shadow-2xs hover:scale-105'
                        }`}
                        style={{ backgroundColor: sw.hex }}
                      />
                    ))}
                    <label
                      className="w-6 h-5 rounded-md border border-slate-300 bg-white flex items-center justify-center cursor-pointer overflow-hidden text-[10px]"
                      title="Custom hex color"
                    >
                      <input
                        type="color"
                        value={style.color}
                        onChange={(e) => setStyle((s) => ({ ...s, color: e.target.value }))}
                        className="w-8 h-8 cursor-pointer border-0 p-0"
                      />
                    </label>
                    <select
                      value={style.weight}
                      onChange={(e) => setStyle((s) => ({ ...s, weight: Number(e.target.value) }))}
                      className="ml-1 rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-700"
                      title="Line width"
                    >
                      <option value={2}>Line 2px</option>
                      <option value={3}>Line 3px</option>
                      <option value={5}>Line 5px</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {GOOGLE_POINT_ICONS.map((ic) => {
                    const active = style.pointIcon === ic.id;
                    return (
                      <button
                        key={ic.id}
                        type="button"
                        onClick={() => setStyle((s) => ({ ...s, pointIcon: ic.id }))}
                        title={ic.label}
                        className={`px-2 py-1 rounded-lg border text-[11px] flex items-center gap-1.5 transition ${
                          active
                            ? 'bg-white border-sky-500 ring-2 ring-sky-500/20 text-slate-900 font-semibold'
                            : 'bg-white/60 border-slate-200 text-slate-600 hover:bg-white'
                        }`}
                      >
                        <span
                          className="inline-flex items-center justify-center"
                          dangerouslySetInnerHTML={{
                            __html: renderMarkerSvg(ic.id, style.color, 18),
                          }}
                        />
                        <span className="hidden sm:inline">{ic.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {error && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {/* 1. MY LIBRARY / UPLOAD */}
            {tab === 'library' && (
              <div className="space-y-4">
                <input
                  ref={fileRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => handleUpload(e.target.files)}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[180px]">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Filter workspace datasets..."
                      className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-sky-400"
                    />
                  </div>
                  <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-xs">
                    {(['all', 'vector', 'raster'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setTypeFilter(f)}
                        className={`px-2.5 py-1 rounded-lg capitalize font-medium ${
                          typeFilter === f ? 'bg-white text-sky-700 shadow-2xs' : 'text-slate-500'
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => fileRef.current?.click()}
                    className="px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold flex items-center gap-1.5 shadow-xs"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {busy ? 'Loading...' : 'Upload Files'}
                  </button>
                </div>

                {filteredDatasets.length === 0 ? (
                  <div
                    onClick={() => fileRef.current?.click()}
                    className="cursor-pointer rounded-2xl border-2 border-dashed border-slate-200 hover:border-sky-400 p-8 text-center space-y-2 transition"
                  >
                    <Upload className="w-7 h-7 text-sky-600 mx-auto" />
                    <div className="text-sm font-semibold text-slate-800">
                      Drop or click to upload GIS, CAD, GPS, or CSV files
                    </div>
                    <div className="text-xs text-slate-500">
                      Supports Shapefile ZIP, GeoJSON, KML, KMZ, GPX, DXF, CSV, Excel &amp; more
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {filteredDatasets.map((ds) => (
                      <button
                        key={ds.id}
                        type="button"
                        onClick={() => {
                          onFocusDataset(ds.id);
                          onClose();
                        }}
                        className="p-3.5 rounded-xl border border-slate-200 hover:border-sky-400 hover:bg-sky-50/40 text-left transition flex items-start gap-3"
                      >
                        <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-sky-100 to-teal-100 text-sky-700 flex items-center justify-center shrink-0 font-mono text-[10px] font-bold">
                          {ds.dataType === 'raster' ? 'RAS' : 'VEC'}
                        </div>
                        <div className="min-w-0">
                          <div className="font-semibold text-xs text-slate-900 truncate">
                            {ds.name}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {ds.sourceFormat} • {ds.featureCount} features
                          </div>
                          <div className="text-[10px] font-mono text-sky-700 mt-1">
                            {ds.geometryTypes.join(', ') || ds.detectedCrs}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* 2. STARTER SAMPLES */}
            {tab === 'samples' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {SAMPLE_DATASETS.filter((s) => s.id !== 'dem-asc').map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    disabled={busy}
                    onClick={() => handleLoadSample(s.id)}
                    className="p-4 rounded-xl border border-slate-200 hover:border-sky-400 hover:bg-sky-50/40 text-left transition space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-xs text-slate-900">{s.label}</span>
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-sky-100 text-sky-700 font-semibold">
                        {s.format}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 leading-relaxed">{s.description}</p>
                  </button>
                ))}
              </div>
            )}

            {/* 3. WMS OVERLAY */}
            {tab === 'wms' && (
              <div className="space-y-4">
                <div className="flex flex-wrap gap-1.5">
                  <span className="text-[11px] font-semibold text-slate-500 self-center mr-1">
                    Quick presets:
                  </span>
                  {WMS_PRESETS.map((p) => (
                    <button
                      key={p.name}
                      type="button"
                      onClick={() => {
                        setWmsName(p.name);
                        setWmsUrl(p.url);
                        setWmsLayers(p.layers);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-sky-50 text-xs font-medium text-slate-700"
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
                <div className="space-y-3">
                  <input
                    type="text"
                    value={wmsName}
                    onChange={(e) => setWmsName(e.target.value)}
                    placeholder="Overlay display name (e.g. Hillshade WMS)"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs focus:outline-none focus:border-sky-400"
                  />
                  <input
                    type="url"
                    value={wmsUrl}
                    onChange={(e) => setWmsUrl(e.target.value)}
                    placeholder="WMS Endpoint URL (e.g. https://ows.terrestris.de/osm/service?)"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono focus:outline-none focus:border-sky-400"
                  />
                  <input
                    type="text"
                    value={wmsLayers}
                    onChange={(e) => setWmsLayers(e.target.value)}
                    placeholder="WMS Layer name(s) (comma-separated, e.g. SRTM30-Hillshade)"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono focus:outline-none focus:border-sky-400"
                  />
                  <div className="flex items-center justify-between text-xs text-slate-600">
                    <span>Opacity: {Math.round(wmsOpacity * 100)}%</span>
                    <input
                      type="range"
                      min={0.1}
                      max={1}
                      step={0.05}
                      value={wmsOpacity}
                      onChange={(e) => setWmsOpacity(Number(e.target.value))}
                      className="w-40"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleAddWms}
                    className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add WMS Overlay to Map
                  </button>
                </div>
              </div>
            )}

            {/* 4. XYZ TILES */}
            {tab === 'tiles' && (
              <div className="space-y-4">
                <div className="flex flex-wrap gap-1.5">
                  <span className="text-[11px] font-semibold text-slate-500 self-center mr-1">
                    Free overlays:
                  </span>
                  {TILE_PRESETS.map((p) => (
                    <button
                      key={p.name}
                      type="button"
                      onClick={() => {
                        setTileName(p.name);
                        setTileUrl(p.url);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-sky-50 text-xs font-medium text-slate-700"
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
                <div className="space-y-3">
                  <input
                    type="text"
                    value={tileName}
                    onChange={(e) => setTileName(e.target.value)}
                    placeholder="Tile overlay name (e.g. Hiking Trails)"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs focus:outline-none focus:border-sky-400"
                  />
                  <input
                    type="url"
                    value={tileUrl}
                    onChange={(e) => setTileUrl(e.target.value)}
                    placeholder="XYZ URL template: https://.../{z}/{x}/{y}.png"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono focus:outline-none focus:border-sky-400"
                  />
                  <div className="flex items-center justify-between text-xs text-slate-600">
                    <span>Opacity: {Math.round(tileOpacity * 100)}%</span>
                    <input
                      type="range"
                      min={0.1}
                      max={1}
                      step={0.05}
                      value={tileOpacity}
                      onChange={(e) => setTileOpacity(Number(e.target.value))}
                      className="w-40"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleAddTile}
                    className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Tile Layer to Map
                  </button>
                </div>
              </div>
            )}

            {/* 5. PASTE RAW DATA */}
            {tab === 'paste' && (
              <div className="space-y-3">
                <input
                  type="text"
                  value={pasteName}
                  onChange={(e) => setPasteName(e.target.value)}
                  placeholder="Layer name"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold focus:outline-none focus:border-sky-400"
                />
                <textarea
                  rows={8}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder={'Paste GeoJSON, WKT (e.g. POINT (-119.31 55.41)), KML, or CSV:\nName,Longitude,Latitude\nSite A,-119.311,55.418'}
                  className="w-full rounded-xl border border-slate-200 p-3 text-xs font-mono focus:outline-none focus:border-sky-400"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleParsePaste}
                  className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {busy ? 'Parsing...' : 'Plot Pasted Data on Map'}
                </button>
              </div>
            )}

            {/* 6. FROM URL */}
            {tab === 'url' && (
              <div className="space-y-3">
                <p className="text-xs text-slate-600">
                  Fetch a direct public URL to a <strong>GeoJSON</strong>, <strong>KML</strong>, <strong>GPX</strong>, or <strong>CSV</strong> file and add it straight to your map.
                </p>
                <input
                  type="url"
                  value={remoteUrl}
                  onChange={(e) => setRemoteUrl(e.target.value)}
                  placeholder="https://example.com/data/trails.geojson"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-xs font-mono focus:outline-none focus:border-sky-400"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleFetchUrl}
                  className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  {busy ? 'Fetching...' : 'Load Remote Dataset'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
