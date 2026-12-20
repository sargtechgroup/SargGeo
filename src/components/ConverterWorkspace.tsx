import { useState, useRef, useEffect, useMemo } from 'react';
import JSZip from 'jszip';
import {
  Upload,
  FileSpreadsheet,
  Layers,
  Trash2,
  Download,
  Map as MapIcon,
  CheckCircle2,
  AlertTriangle,
  Archive,
  Sparkles,
  FileCode2,
  SlidersHorizontal,
  ArrowRight,
  PackageCheck,
  Wand2,
  FolderKanban,
  ChevronDown,
} from 'lucide-react';
import {
  parseUploadedFiles,
  convertDataset,
  type ParsedDataset,
  type ConvertResult,
  type CsvExportOptions,
} from '../engine/geoConverter.ts';
import {
  VECTOR_OUTPUT_TARGETS,
  RASTER_OUTPUT_TARGETS,
} from '../data/formatsCatalog.ts';
import { SAMPLE_DATASETS } from '../data/sampleDatasets.ts';
import { CrsPicker } from './CrsPicker.tsx';
import { ConversionWizardModal } from './ConversionWizardModal.tsx';
import { useCredits } from '../context/CreditsContext.tsx';
import { estimateConversionCost } from '../engine/credits.ts';

interface ConverterWorkspaceProps {
  datasets: ParsedDataset[];
  setDatasets: React.Dispatch<React.SetStateAction<ParsedDataset[]>>;
  onOpenInMap: (datasetId: string) => void;
  osmAuthenticated?: boolean;
}

export function ConverterWorkspace({
  datasets,
  setDatasets,
  onOpenInMap,
  osmAuthenticated = false,
}: ConverterWorkspaceProps) {
  const { spendCredits } = useCredits();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [wizardDataset, setWizardDataset] = useState<ParsedDataset | null>(null);
  const [projectLookup, setProjectLookup] = useState<Record<string, string>>({});
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  // Load local + cloud Saved Projects so workspace datasets are grouped with their associated Project Name
  useEffect(() => {
    const buildMap = (
      projects: { title?: string; datasets?: { id?: string; name?: string }[] }[]
    ) => {
      const map: Record<string, string> = {};
      for (const proj of projects) {
        const title = String(proj.title || '').trim();
        if (!title) continue;
        for (const d of proj.datasets || []) {
          if (d?.id) map[String(d.id)] = title;
        }
      }
      return map;
    };

    let merged: Record<string, string> = {};
    try {
      const raw = localStorage.getItem('my_geocenter_saved_projects_v2');
      if (raw) {
        merged = { ...merged, ...buildMap(JSON.parse(raw)) };
      }
    } catch {
      // ignore
    }
    setProjectLookup(merged);

    fetch('/api/v1/maps')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (Array.isArray(data?.projects)) {
          setProjectLookup((prev) => ({ ...prev, ...buildMap(data.projects) }));
        }
      })
      .catch(() => {});
  }, [datasets.length]);

  const groupedDatasets = useMemo(() => {
    const groups = new Map<string, { projectName: string; isProject: boolean; items: ParsedDataset[] }>();
    for (const ds of datasets) {
      const projName =
        projectLookup[ds.id] ||
        (ds.sourceFolder ? `Folder: ${ds.sourceFolder}` : 'Standalone Workspace Data');
      const isProject = Boolean(projectLookup[ds.id]);
      const existing = groups.get(projName);
      if (existing) {
        existing.items.push(ds);
      } else {
        groups.set(projName, { projectName: projName, isProject, items: [ds] });
      }
    }
    return Array.from(groups.values()).sort((a, b) => {
      if (a.isProject !== b.isProject) return a.isProject ? -1 : 1;
      return a.projectName.localeCompare(b.projectName);
    });
  }, [datasets, projectLookup]);

  const activeDataset =
    datasets.find((d) => d.id === selectedId) ?? datasets[0] ?? null;

  const isRaster = activeDataset?.dataType === 'raster';

  const [vectorTarget, setVectorTarget] = useState('csv');
  const [rasterTarget, setRasterTarget] = useState('png');
  const [sourceCrs, setSourceCrs] = useState('EPSG:4326');
  const [targetCrs, setTargetCrs] = useState('EPSG:4326');

  const [csvOpts, setCsvOpts] = useState<CsvExportOptions>({
    delimiter: ',',
    includeBom: true,
    geometryMode: 'xy',
    precision: 6,
    separateLayers: true,
    expandVertices: true,
  });

  const [converting, setConverting] = useState(false);
  const [results, setResults] = useState<ConvertResult[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [osmUploadMsg, setOsmUploadMsg] = useState<string | null>(null);

  const handleUploadGpxToOsm = async (r: ConvertResult) => {
    setOsmUploadMsg(null);
    try {
      const gpxXml = await r.blob.text();
      const resp = await fetch('/api/v1/osm/upload-gpx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gpxXml,
          fileName: r.fileName,
          description: `Converted and uploaded from My GeoCenter (${r.fileName})`,
          tags: 'mygeocenter',
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Upload failed');
      setOsmUploadMsg(`Uploaded to OpenStreetMap GPS Traces (Trace ID: ${data.traceId})`);
    } catch (err) {
      setOsmUploadMsg(
        `OSM upload error: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  };

  const currentTarget = isRaster ? rasterTarget : vectorTarget;
  const targetMeta = (isRaster ? RASTER_OUTPUT_TARGETS : VECTOR_OUTPUT_TARGETS).find(
    (t) => t.id === currentTarget
  );
  const fixedCrs = (targetMeta as { fixedCrs?: string } | undefined)?.fixedCrs;

  const handleFiles = async (fileList: FileList | File[]) => {
    const arr = Array.from(fileList);
    if (arr.length === 0) return;
    setLoading(true);
    setError(null);
    try {
      const parsed = await parseUploadedFiles(arr);
      setDatasets((prev) => [...prev, ...parsed]);
      if (parsed[0]) {
        setSelectedId(parsed[0].id);
        setSourceCrs(parsed[0].detectedCrs || 'EPSG:4326');
        if (parsed[0].dataType === 'raster') {
          setRasterTarget(parsed[0].rasterInfo?.asciiGrid ? 'xyz' : 'png');
        }
        // Automatically launch the Pre-Save Conversion Wizard
        setWizardDataset(parsed[0]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to read uploaded files.');
    } finally {
      setLoading(false);
    }
  };

  const handleLoadSample = async (sampleId: string) => {
    const sample = SAMPLE_DATASETS.find((s) => s.id === sampleId);
    if (!sample) return;
    const file = new File([sample.content], sample.fileName, { type: sample.mimeType });
    await handleFiles([file]);
  };

  const estimatedTotalCredits = datasets.reduce((sum, ds) => {
    const tgt = ds.dataType === 'raster' ? rasterTarget : vectorTarget;
    const srcCrs = ds.id === activeDataset?.id ? sourceCrs : ds.detectedCrs;
    const dstCrs = fixedCrs || targetCrs;
    return (
      sum +
      estimateConversionCost({
        dataType: ds.dataType,
        sizeBytes: ds.sizeBytes,
        sourceFormat: ds.sourceFormat,
        targetFormat: tgt,
        reprojecting: srcCrs !== dstCrs,
      })
    );
  }, 0);

  const handleConvertAll = async () => {
    if (datasets.length === 0) return;
    const ok = await spendCredits(
      estimatedTotalCredits,
      `Convert ${datasets.length} ${datasets.length === 1 ? 'dataset' : 'datasets'} → ${currentTarget.toUpperCase()}`
    );
    if (!ok) return;

    setConverting(true);
    setError(null);
    setResults([]);
    try {
      const out: ConvertResult[] = [];
      for (const ds of datasets) {
        const tgt = ds.dataType === 'raster' ? rasterTarget : vectorTarget;
        const res = await convertDataset(ds, {
          targetFormat: tgt,
          sourceCrs: ds.id === activeDataset?.id ? sourceCrs : ds.detectedCrs,
          targetCrs: fixedCrs || targetCrs,
          csv: csvOpts,
        });
        out.push(res);
      }
      setResults(out);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Conversion failed.');
    } finally {
      setConverting(false);
    }
  };

  const downloadBlob = (blob: Blob, fileName: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const downloadAllAsZip = async () => {
    if (results.length === 0) return;
    const zip = new JSZip();
    for (const r of results) {
      zip.file(r.fileName, r.blob);
    }
    const blob = await zip.generateAsync({ type: 'blob' });
    downloadBlob(blob, 'my_geocenter_batch_export.zip');
  };

  return (
    <div className="space-y-6">
      {/* Upload Dropzone + Quick Samples */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 space-y-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              handleFiles(e.dataTransfer.files);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`cursor-pointer rounded-2xl border-2 border-dashed p-8 text-center transition-all ${
              dragging
                ? 'border-sky-500 bg-sky-50/90 scale-[1.01]'
                : 'border-slate-300 bg-white hover:border-sky-400 hover:bg-sky-50/30'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files) handleFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <div className="mx-auto w-14 h-14 rounded-2xl bg-gradient-to-br from-sky-500 to-teal-500 text-white flex items-center justify-center shadow-lg shadow-sky-500/20 mb-4">
              <Upload className="w-7 h-7" />
            </div>
            <h3 className="text-lg font-bold text-slate-900">
              {loading ? 'Unpacking & analyzing geodata...' : 'Drop GIS, CAD, GPS, Table, or Raster files here'}
            </h3>
            <p className="text-sm text-slate-600 mt-1.5 max-w-lg mx-auto">
              Batch upload supported. Drop multi-file Shapefiles (<code className="text-xs bg-slate-100 px-1 py-0.5 rounded">.shp+.dbf+.shx+.prj</code>),{' '}
              <code className="text-xs bg-slate-100 px-1 py-0.5 rounded">.zip</code> / <code className="text-xs bg-slate-100 px-1 py-0.5 rounded">.7z</code> archives,{' '}
              GeoJSON, KML/KMZ, GPX, DXF, CSV/Excel/ODS, or GeoTIFF/PNG/JPEG + world files.
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2 text-xs text-slate-500">
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-100">
                <Archive className="w-3.5 h-3.5 text-sky-600" /> Auto-unpacks nested ZIPs
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-100">
                <FileSpreadsheet className="w-3.5 h-3.5 text-teal-600" /> Clean Excel/Tableau CSV
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-100">
                <Layers className="w-3.5 h-3.5 text-indigo-600" /> 7,000+ CRS
              </span>
            </div>
          </div>

          {/* Loaded Workspace Queue */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-sky-600" />
                <h4 className="font-semibold text-sm text-slate-900">
                  Data Workspace ({datasets.length} {datasets.length === 1 ? 'dataset' : 'datasets'})
                </h4>
              </div>
              {datasets.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setDatasets([]);
                    setResults([]);
                    setSelectedId(null);
                  }}
                  className="text-xs text-slate-500 hover:text-rose-600 transition"
                >
                  Clear all
                </button>
              )}
            </div>

            {datasets.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No files loaded yet. Upload files above or click a sample dataset to get started.
              </div>
            ) : (
              <div className="divide-y divide-slate-200/80">
                {groupedDatasets.map((grp) => {
                  const isCollapsed = Boolean(collapsedGroups[grp.projectName]);
                  const totalFeats = grp.items.reduce((s, d) => s + (d.featureCount || 0), 0);
                  return (
                    <div key={grp.projectName}>
                      {/* Project Group Header */}
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedGroups((prev) => ({
                            ...prev,
                            [grp.projectName]: !prev[grp.projectName],
                          }))
                        }
                        className={`w-full px-4 py-2.5 flex items-center justify-between gap-2 text-left transition ${
                          grp.isProject
                            ? 'bg-sky-50/80 hover:bg-sky-100/70'
                            : 'bg-slate-50/90 hover:bg-slate-100/80'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <FolderKanban
                            className={`w-4 h-4 shrink-0 ${
                              grp.isProject ? 'text-sky-600' : 'text-slate-400'
                            }`}
                          />
                          <span className="text-xs font-extrabold text-slate-900 truncate">
                            {grp.projectName}
                          </span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                              grp.isProject
                                ? 'bg-sky-600 text-white'
                                : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {grp.items.length} {grp.items.length === 1 ? 'dataset' : 'datasets'}
                          </span>
                          <span className="text-[11px] text-slate-500 hidden sm:inline">
                            • {totalFeats.toLocaleString()} features
                          </span>
                        </div>
                        <ChevronDown
                          className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${
                            isCollapsed ? '-rotate-90' : 'rotate-0'
                          }`}
                        />
                      </button>

                      {/* Datasets belonging to this Project */}
                      {!isCollapsed && (
                        <div className="divide-y divide-slate-100">
                          {grp.items.map((ds) => {
                            const isSel = activeDataset?.id === ds.id;
                            return (
                              <div
                                key={ds.id}
                                onClick={() => {
                                  setSelectedId(ds.id);
                                  setSourceCrs(ds.detectedCrs || 'EPSG:4326');
                                }}
                                className={`p-4 pl-6 cursor-pointer transition flex items-start justify-between gap-3 ${
                                  isSel ? 'bg-sky-50/70' : 'hover:bg-slate-50'
                                }`}
                              >
                                <div className="min-w-0 space-y-1">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="font-semibold text-sm text-slate-900 truncate">
                                      {ds.name}
                                    </span>
                                    {grp.isProject && (
                                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 border border-sky-200/80">
                                        {grp.projectName}
                                      </span>
                                    )}
                                    <span
                                      className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                                        ds.dataType === 'raster'
                                          ? 'bg-purple-100 text-purple-700'
                                          : 'bg-teal-100 text-teal-700'
                                      }`}
                                    >
                                      {ds.dataType.toUpperCase()}
                                    </span>
                                    <span className="text-xs text-slate-500 font-mono">
                                      {ds.sourceFormat}
                                    </span>
                                  </div>
                                  <div className="text-xs text-slate-600 flex flex-wrap gap-x-3 gap-y-1">
                                    <span>
                                      {ds.dataType === 'raster'
                                        ? ds.rasterInfo?.width
                                          ? `${ds.rasterInfo.width} × ${ds.rasterInfo.height} cells`
                                          : 'Image raster'
                                        : `${ds.featureCount.toLocaleString()} features`}
                                    </span>
                                    <span>CRS: <code className="font-mono text-sky-700">{ds.detectedCrs}</code></span>
                                    {ds.geometryTypes.length > 0 && (
                                      <span>Geometry: {ds.geometryTypes.join(', ')}</span>
                                    )}
                                  </div>
                                  {ds.warnings.length > 0 && (
                                    <div className="text-xs text-amber-700 flex items-center gap-1 pt-0.5">
                                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                      <span>{ds.warnings[0]}</span>
                                    </div>
                                  )}
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setWizardDataset(ds);
                                    }}
                                    className="px-2.5 py-1.5 rounded-lg bg-sky-50 border border-sky-200 hover:border-sky-400 text-xs font-semibold text-sky-700 flex items-center gap-1"
                                    title="Open Pre-Save Wizard"
                                  >
                                    <Wand2 className="w-3.5 h-3.5" />
                                    Wizard
                                  </button>
                                  {ds.dataType === 'vector' && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onOpenInMap(ds.id);
                                      }}
                                      className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-sky-400 text-xs font-medium text-slate-700 flex items-center gap-1"
                                    >
                                      <MapIcon className="w-3.5 h-3.5 text-sky-600" />
                                      Map
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      fetch(`/api/v1/datasets/${encodeURIComponent(ds.id)}`, { method: 'DELETE' }).catch(() => {});
                                      setDatasets((prev) => prev.filter((x) => x.id !== ds.id));
                                      if (selectedId === ds.id) setSelectedId(null);
                                    }}
                                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
                                    title="Remove dataset"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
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
        </div>

        {/* Right Panel: Conversion Configuration */}
        <div className="lg:col-span-5">
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-5 sticky top-20 shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-sky-600" />
                <h3 className="font-bold text-slate-900">Conversion Settings</h3>
              </div>
              {activeDataset && (
                <span className="text-xs font-mono text-slate-500">
                  {isRaster ? 'Raster → Raster' : 'Vector / Table / CAD'}
                </span>
              )}
            </div>

            {/* Target Format */}
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                Output Format
              </label>
              <select
                value={currentTarget}
                onChange={(e) =>
                  isRaster
                    ? setRasterTarget(e.target.value)
                    : setVectorTarget(e.target.value)
                }
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-400"
              >
                {(isRaster ? RASTER_OUTPUT_TARGETS : VECTOR_OUTPUT_TARGETS).map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label} — {t.description}
                  </option>
                ))}
              </select>
              {isRaster && (
                <p className="mt-1.5 text-xs text-slate-500">
                  Rasters convert to other raster formats only — raster-to-vector conversion is not supported.
                </p>
              )}
            </div>

            {/* CRS Pickers */}
            <div className="space-y-3">
              <CrsPicker
                label="Input Coordinate System"
                value={sourceCrs}
                onChange={setSourceCrs}
              />
              <CrsPicker
                label="Output Coordinate System"
                value={fixedCrs || targetCrs}
                onChange={setTargetCrs}
                disabled={Boolean(fixedCrs)}
                lockedReason={
                  fixedCrs
                    ? `${currentTarget.toUpperCase()} always uses ${fixedCrs} (WGS 84). Recalculated automatically.`
                    : undefined
                }
              />
            </div>

            {/* Clean CSV / Spreadsheet Options */}
            {!isRaster && ['csv', 'wkt', 'xlsx', 'ods'].includes(currentTarget) && (
              <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-3">
                <div className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                  <FileSpreadsheet className="w-4 h-4 text-teal-600" />
                  Clean Table Options (Name / Longitude / Latitude / ...)
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      Delimiter (CSV)
                    </label>
                    <select
                      value={csvOpts.delimiter}
                      onChange={(e) =>
                        setCsvOpts((o) => ({
                          ...o,
                          delimiter: e.target.value as CsvExportOptions['delimiter'],
                        }))
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                    >
                      <option value=",">Comma (,) — Standard / Sheets / SQL</option>
                      <option value=";">Semicolon (;) — EU Excel / Calc</option>
                      <option value="	">Tab (TSV) — SPSS / Tableau</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      Coordinate Columns
                    </label>
                    <select
                      value={csvOpts.geometryMode}
                      onChange={(e) =>
                        setCsvOpts((o) => ({
                          ...o,
                          geometryMode: e.target.value as CsvExportOptions['geometryMode'],
                        }))
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                    >
                      <option value="xy">Clean Name / Lon / Lat (Excel-safe)</option>
                      <option value="both">Name / Lon / Lat + WKT</option>
                      <option value="wkt">Name + WKT only</option>
                    </select>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={csvOpts.separateLayers !== false}
                      onChange={(e) =>
                        setCsvOpts((o) => ({ ...o, separateLayers: e.target.checked }))
                      }
                      className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                    />
                    Separate layers (separate Excel sheets or CSV files in ZIP)
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={csvOpts.expandVertices !== false}
                      onChange={(e) =>
                        setCsvOpts((o) => ({ ...o, expandVertices: e.target.checked }))
                      }
                      className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                    />
                    Expand lines/tracks into clean coordinate rows (prevents Excel overflow)
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={csvOpts.includeBom}
                      onChange={(e) =>
                        setCsvOpts((o) => ({ ...o, includeBom: e.target.checked }))
                      }
                      className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                    />
                    Include UTF-8 BOM (fixes accented characters in MS Excel)
                  </label>
                </div>
              </div>
            )}

            {error && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="button"
              disabled={datasets.length === 0 || converting}
              onClick={handleConvertAll}
              className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-sky-600 to-teal-600 hover:from-sky-500 hover:to-teal-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold text-sm shadow-md shadow-sky-600/20 transition flex items-center justify-center gap-2"
            >
              {converting ? (
                'Converting...'
              ) : (
                <>
                  Convert {datasets.length > 1 ? `All ${datasets.length} Datasets` : 'Now'}
                  {datasets.length > 0 && (
                    <span className="font-mono text-xs bg-white/20 px-2 py-0.5 rounded-md">
                      {estimatedTotalCredits.toFixed(2)} cr
                    </span>
                  )}
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Conversion Output & Preview */}
      {results.length > 0 && (
        <div className="bg-white rounded-2xl border border-emerald-200 shadow-sm overflow-hidden">
          <div className="px-5 py-4 bg-emerald-50/70 border-b border-emerald-100 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-emerald-600" />
              <div>
                <h4 className="font-bold text-slate-900 text-sm">
                  Conversion Complete ({results.length} {results.length === 1 ? 'file' : 'files'} ready)
                </h4>
                <p className="text-xs text-slate-600">
                  Output CRS: <span className="font-mono font-semibold text-emerald-800">{results[0].appliedCrs}</span>
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {results.length > 1 && (
                <button
                  type="button"
                  onClick={downloadAllAsZip}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm"
                >
                  <PackageCheck className="w-4 h-4" />
                  Download Batch ZIP
                </button>
              )}
              {results.length === 1 && (
                <button
                  type="button"
                  onClick={() => downloadBlob(results[0].blob, results[0].fileName)}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm"
                >
                  <Download className="w-4 h-4" />
                  Download {results[0].fileName}
                </button>
              )}
            </div>
          </div>

          <div className="divide-y divide-slate-100">
            {results.map((r, i) => (
              <div key={i} className="p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <FileCode2 className="w-4 h-4 text-sky-600" />
                    <span className="font-mono text-sm font-semibold text-slate-900">
                      {r.fileName}
                    </span>
                    <span className="text-xs text-slate-500">
                      ({(r.blob.size / 1024).toFixed(1)} KB • {r.featureCount.toLocaleString()} records)
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {r.fileName.toLowerCase().endsWith('.gpx') && osmAuthenticated && (
                      <button
                        type="button"
                        onClick={() => handleUploadGpxToOsm(r)}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        Upload to OSM
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => downloadBlob(r.blob, r.fileName)}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 hover:border-sky-400 text-xs font-medium text-slate-700 flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5 text-sky-600" />
                      Download
                    </button>
                  </div>
                </div>

                {osmUploadMsg && r.fileName.toLowerCase().endsWith('.gpx') && (
                  <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                    {osmUploadMsg}
                  </div>
                )}

                {r.warnings.map((w, wi) => (
                  <div key={wi} className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    {w}
                  </div>
                ))}

                {r.textPreview && (
                  <pre className="rounded-xl bg-slate-900 text-slate-100 p-4 text-xs font-mono overflow-x-auto max-h-56 leading-relaxed">
                    {r.textPreview}
                  </pre>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Pre-Save Conversion Wizard Modal */}
      {wizardDataset && (
        <ConversionWizardModal
          dataset={wizardDataset}
          onClose={() => setWizardDataset(null)}
          onApplyDataset={(updated) => {
            setDatasets((prev) =>
              prev.map((d) => (d.id === updated.id ? updated : d))
            );
            setSourceCrs(updated.detectedCrs || 'EPSG:4326');
          }}
        />
      )}
    </div>
  );
}
