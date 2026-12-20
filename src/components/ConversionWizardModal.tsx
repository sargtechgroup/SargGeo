import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  X,
  ChevronRight,
  ChevronLeft,
  Check,
  Table2,
  Globe2,
  SlidersHorizontal,
  Download,
  Plus,
  ArrowUp,
  ArrowDown,
  MapPin,
  AlertTriangle,
  FileSpreadsheet,
  CheckCircle2,
  FolderOpen,
} from 'lucide-react';
import {
  convertDataset,
  computeBbox,
  type ParsedDataset,
  type GeoFeature,
  type CsvExportOptions,
  type ConvertResult,
} from '../engine/geoConverter.ts';
import { reprojectGeoJSON } from '../engine/crsTransform.ts';
import { CRS_MAP } from '../data/crsCatalog.ts';
import {
  VECTOR_OUTPUT_TARGETS,
  RASTER_OUTPUT_TARGETS,
} from '../data/formatsCatalog.ts';
import { CrsPicker } from './CrsPicker.tsx';
import { useCredits } from '../context/CreditsContext.tsx';
import { estimateConversionCost } from '../engine/credits.ts';

interface ColumnConfig {
  sourceKey: string;
  label: string;
  included: boolean;
  isCustom?: boolean;
  defaultValue?: string;
}

interface ConversionWizardModalProps {
  dataset: ParsedDataset;
  onClose: () => void;
  onApplyDataset: (updated: ParsedDataset) => void;
}

const STEPS = [
  { id: 1, title: 'Select & Organize Data', icon: Table2 },
  { id: 2, title: 'Coordinate System & Map', icon: Globe2 },
  { id: 3, title: 'Format & Output', icon: SlidersHorizontal },
  { id: 4, title: 'Review & Save', icon: Download },
] as const;

export function ConversionWizardModal({
  dataset,
  onClose,
  onApplyDataset,
}: ConversionWizardModalProps) {
  const { spendCredits } = useCredits();
  const isRaster = dataset.dataType === 'raster';
  const [step, setStep] = useState<number>(isRaster ? 2 : 1);

  // Step 1: Data & Spreadsheet Organization state
  const rawFeatures = useMemo(
    () => dataset.geojson?.features ?? [],
    [dataset.geojson]
  );

  const [selectedRowIndices, setSelectedRowIndices] = useState<Set<number>>(
    () => new Set(rawFeatures.map((_, i) => i))
  );

  const [columns, setColumns] = useState<ColumnConfig[]>(() =>
    dataset.columns.map((c) => ({
      sourceKey: c,
      label: c,
      included: true,
    }))
  );

  // Editable overrides: rowIndex -> colSourceKey -> value
  const [cellEdits, setCellEdits] = useState<Record<number, Record<string, string>>>({});
  const [newColName, setNewColName] = useState('');
  const [newColDefault, setNewColDefault] = useState('');
  const [rowSearch, setRowSearch] = useState('');
  const [expectedFolderName, setExpectedFolderName] = useState('');
  const [expectedJsonName, setExpectedJsonName] = useState('');
  const [showMismatchedOnly, setShowMismatchedOnly] = useState(false);

  // Step 2: Coordinate Systems & Mini-Map state
  const [sourceCrs, setSourceCrs] = useState(dataset.detectedCrs || 'EPSG:4326');
  const [targetCrs, setTargetCrs] = useState(dataset.detectedCrs || 'EPSG:4326');
  const miniMapElRef = useRef<HTMLDivElement>(null);
  const miniMapRef = useRef<L.Map | null>(null);
  const miniLayerRef = useRef<L.FeatureGroup | null>(null);
  const [mapWarning, setMapWarning] = useState<string | null>(null);

  // Step 3: Output Format & Options
  const [outputName, setOutputName] = useState(dataset.name);
  const [targetFormat, setTargetFormat] = useState(
    isRaster ? (dataset.rasterInfo?.asciiGrid ? 'xyz' : 'png') : 'csv'
  );
  const [csvOpts, setCsvOpts] = useState<CsvExportOptions>({
    delimiter: ',',
    includeBom: true,
    geometryMode: 'xy',
    precision: 6,
    separateLayers: true,
    expandVertices: true,
  });

  // Step 4: Result
  const [converting, setConverting] = useState(false);
  const [result, setResult] = useState<ConvertResult | null>(null);
  const [convertError, setConvertError] = useState<string | null>(null);

  const targetMeta = (isRaster ? RASTER_OUTPUT_TARGETS : VECTOR_OUTPUT_TARGETS).find(
    (t) => t.id === targetFormat
  );
  const fixedCrs = (targetMeta as { fixedCrs?: string } | undefined)?.fixedCrs;
  const effectiveTargetCrs = fixedCrs || targetCrs;

  // Build organized ParsedDataset reflecting selected rows + organized/added spreadsheet columns
  const organizedDataset: ParsedDataset = useMemo(() => {
    if (isRaster || !dataset.geojson) {
      return { ...dataset, name: outputName.trim() || dataset.name, detectedCrs: sourceCrs };
    }
    const activeCols = columns.filter((c) => c.included);
    const features: GeoFeature[] = [];
    rawFeatures.forEach((f, idx) => {
      if (!selectedRowIndices.has(idx)) return;
      const newProps: Record<string, unknown> = {};
      for (const col of activeCols) {
        const edited = cellEdits[idx]?.[col.sourceKey];
        if (edited !== undefined) {
          newProps[col.label] = edited;
        } else if (col.isCustom) {
          newProps[col.label] = col.defaultValue ?? '';
        } else {
          newProps[col.label] = f.properties?.[col.sourceKey] ?? '';
        }
      }
      features.push({
        type: 'Feature',
        geometry: f.geometry,
        properties: newProps,
      });
    });

    return {
      ...dataset,
      name: outputName.trim() || dataset.name,
      detectedCrs: sourceCrs,
      featureCount: features.length,
      columns: activeCols.map((c) => c.label),
      geojson: { type: 'FeatureCollection', features },
      bbox: computeBbox({ type: 'FeatureCollection', features }),
    };
  }, [dataset, isRaster, outputName, sourceCrs, columns, rawFeatures, selectedRowIndices, cellEdits]);

  // Compute live target CRS bbox & sample transformed point for Step 2 feedback
  const targetPreviewStats = useMemo(() => {
    if (isRaster || !organizedDataset.geojson || organizedDataset.geojson.features.length === 0) {
      return null;
    }
    try {
      const projected = reprojectGeoJSON(
        organizedDataset.geojson,
        sourceCrs,
        effectiveTargetCrs
      );
      const bbox = computeBbox(projected);
      const firstGeom = projected.features[0]?.geometry;
      let samplePt: number[] | null = null;
      if (firstGeom?.type === 'Point') samplePt = firstGeom.coordinates;
      else if (firstGeom?.type === 'LineString') samplePt = firstGeom.coordinates[0];
      else if (firstGeom?.type === 'Polygon') samplePt = firstGeom.coordinates[0]?.[0];
      const unit = CRS_MAP.get(effectiveTargetCrs.toUpperCase())?.unit ?? 'units';
      return { bbox, samplePt, unit, error: null };
    } catch (e) {
      return {
        bbox: undefined,
        samplePt: null,
        unit: '',
        error: e instanceof Error ? e.message : 'Projection failed',
      };
    }
  }, [isRaster, organizedDataset.geojson, sourceCrs, effectiveTargetCrs]);

  // Initialize & update Leaflet mini-map whenever Step 2 is active or Source/Target CRS changes
  useEffect(() => {
    if (step !== 2 || !miniMapElRef.current) return;

    if (!miniMapRef.current) {
      const map = L.map(miniMapElRef.current, {
        center: [49.5, 11.5],
        zoom: 4,
        zoomControl: true,
      });
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap',
      }).addTo(map);
      miniLayerRef.current = L.featureGroup().addTo(map);
      miniMapRef.current = map;
    }

    const map = miniMapRef.current;
    const group = miniLayerRef.current!;
    group.clearLayers();
    setMapWarning(null);

    if (!isRaster && organizedDataset.geojson && organizedDataset.geojson.features.length > 0) {
      try {
        // Reproject from selected Source CRS -> WGS 84 to visualize on the live map
        const wgs84 = reprojectGeoJSON(organizedDataset.geojson, sourceCrs, 'EPSG:4326');
        const bbox = computeBbox(wgs84);

        if (
          !bbox ||
          bbox[0] < -180.5 ||
          bbox[2] > 180.5 ||
          bbox[1] < -90.5 ||
          bbox[3] > 90.5
        ) {
          setMapWarning(
            `Coordinates reprojected from ${sourceCrs} fall outside WGS 84 Earth bounds (${bbox ? bbox.map((n) => n.toFixed(2)).join(', ') : 'invalid'}). Try selecting a different Source CRS.`
          );
        } else {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const lyr = L.geoJSON(wgs84 as any, {
            style: {
              color: '#0284c7',
              weight: 3,
              fillColor: '#0ea5e9',
              fillOpacity: 0.25,
            },
            pointToLayer: (_f, latlng) =>
              L.circleMarker(latlng, {
                radius: 6,
                color: '#ffffff',
                weight: 2,
                fillColor: '#0284c7',
                fillOpacity: 0.95,
              }),
          });
          lyr.addTo(group);

          // Draw bounding box highlight rectangle
          L.rectangle(
            [
              [bbox[1], bbox[0]],
              [bbox[3], bbox[2]],
            ],
            {
              color: '#0d9488',
              weight: 1.5,
              dashArray: '5, 5',
              fillOpacity: 0.05,
            }
          ).addTo(group);

          const bounds = group.getBounds();
          if (bounds.isValid()) {
            setTimeout(() => {
              map.invalidateSize();
              map.fitBounds(bounds, { padding: [28, 28], maxZoom: 14 });
            }, 60);
          }
        }
      } catch (err) {
        setMapWarning(
          `Could not project from ${sourceCrs} to map: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    } else {
      setTimeout(() => map.invalidateSize(), 60);
    }
  }, [step, isRaster, organizedDataset.geojson, sourceCrs, effectiveTargetCrs]);

  // Cleanup mini-map when leaving Step 2 or unmounting
  useEffect(() => {
    if (step !== 2 && miniMapRef.current) {
      miniMapRef.current.remove();
      miniMapRef.current = null;
      miniLayerRef.current = null;
    }
  }, [step]);

  useEffect(() => {
    return () => {
      if (miniMapRef.current) {
        miniMapRef.current.remove();
        miniMapRef.current = null;
      }
    };
  }, []);

  // Auto-generate preview when entering Step 4
  useEffect(() => {
    if (step !== 4) return;
    let cancelled = false;
    setConverting(true);
    setConvertError(null);
    convertDataset(organizedDataset, {
      targetFormat,
      sourceCrs,
      targetCrs: effectiveTargetCrs,
      csv: csvOpts,
    })
      .then((res) => {
        if (!cancelled) setResult(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setConvertError(err instanceof Error ? err.message : 'Conversion failed.');
        }
      })
      .finally(() => {
        if (!cancelled) setConverting(false);
      });
    return () => {
      cancelled = true;
    };
  }, [step, organizedDataset, targetFormat, sourceCrs, effectiveTargetCrs, csvOpts]);

  const handleAddColumn = () => {
    const trimmed = newColName.trim();
    if (!trimmed) return;
    const key = `custom_${Date.now()}`;
    setColumns((prev) => [
      ...prev,
      {
        sourceKey: key,
        label: trimmed,
        included: true,
        isCustom: true,
        defaultValue: newColDefault,
      },
    ]);
    setNewColName('');
    setNewColDefault('');
  };

  const moveColumn = (index: number, dir: -1 | 1) => {
    const next = index + dir;
    if (next < 0 || next >= columns.length) return;
    setColumns((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(next, 0, item);
      return copy;
    });
  };

  const toggleRow = (idx: number) => {
    setSelectedRowIndices((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const wizardCreditCost = estimateConversionCost({
    dataType: dataset.dataType,
    sizeBytes: dataset.sizeBytes,
    sourceFormat: dataset.sourceFormat,
    targetFormat,
    reprojecting: sourceCrs !== effectiveTargetCrs,
  });

  const handleDownloadAndSave = async () => {
    const ok = await spendCredits(
      wizardCreditCost,
      `Wizard Export: ${organizedDataset.name} → ${targetFormat.toUpperCase()}`
    );
    if (!ok) return;

    onApplyDataset(organizedDataset);
    if (result) {
      const url = URL.createObjectURL(result.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = result.fileName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    onClose();
  };

  // Exact Folder & JSON name audit across all rows (respects inline spreadsheet edits)
  const folderAudit = useMemo(() => {
    const folderKeys = ['folder', 'Folder', 'folder_name', 'Folder_Name', 'folder_path', 'layer', 'Layer'];
    const jsonKeys = ['json_name', 'JSON_Name', 'json', 'file_name', 'File_Name', 'name', 'Name'];

    const stripJsonExt = (s: string) => s.replace(/\.(geo)?json$/i, '').trim();

    const expFolder = expectedFolderName.trim();
    const expJson = stripJsonExt(expectedJsonName.trim());

    const mismatchedRowIndices = new Set<number>();
    const mismatchedFolderNames = new Set<string>();
    const folderMap = new Map<
      string,
      { folderName: string; jsonNames: Set<string>; rowCount: number; mismatchedRows: number }
    >();

    const rowMeta: { folderName: string; jsonName: string; isMismatch: boolean; reason: string }[] = [];

    rawFeatures.forEach((f, idx) => {
      const props = f.properties || {};
      const edits = cellEdits[idx] || {};

      let folderName = '';
      for (const k of folderKeys) {
        const val = edits[k] !== undefined ? edits[k] : props[k];
        if (val !== undefined && val !== null && String(val).trim() !== '') {
          folderName = String(val).trim();
          break;
        }
      }
      if (!folderName && dataset.sourceFolder) folderName = dataset.sourceFolder.trim();

      let jsonName = '';
      for (const k of jsonKeys) {
        const val = edits[k] !== undefined ? edits[k] : props[k];
        if (val !== undefined && val !== null && String(val).trim() !== '') {
          jsonName = stripJsonExt(String(val).trim());
          break;
        }
      }
      if (!jsonName) {
        jsonName = stripJsonExt(dataset.sourceFileName || dataset.name || '');
      }

      let isMismatch = false;
      let reason = '';

      if (expFolder && folderName !== expFolder) {
        isMismatch = true;
        reason = `Folder "${folderName || '(empty)'}" ≠ "${expFolder}"`;
      } else if (expJson && jsonName !== expJson) {
        isMismatch = true;
        reason = `JSON "${jsonName || '(empty)'}" ≠ "${expJson}"`;
      } else if (!expFolder && !expJson && folderName && jsonName && folderName !== jsonName) {
        // Exact case-sensitive comparison between folder name and JSON name
        isMismatch = true;
        reason = `Folder "${folderName}" ≠ JSON "${jsonName}"`;
      }

      if (isMismatch) {
        mismatchedRowIndices.add(idx);
        mismatchedFolderNames.add(folderName || '(missing folder)');
      }

      const mapKey = folderName || '(No Folder)';
      const entry = folderMap.get(mapKey) || {
        folderName: mapKey,
        jsonNames: new Set<string>(),
        rowCount: 0,
        mismatchedRows: 0,
      };
      if (jsonName) entry.jsonNames.add(jsonName);
      entry.rowCount += 1;
      if (isMismatch) entry.mismatchedRows += 1;
      folderMap.set(mapKey, entry);

      rowMeta.push({ folderName, jsonName, isMismatch, reason });
    });

    return {
      mismatchedRowIndices,
      mismatchedFolderCount: mismatchedFolderNames.size,
      mismatchedRowCount: mismatchedRowIndices.size,
      totalFolders: folderMap.size,
      folders: Array.from(folderMap.values()),
      rowMeta,
    };
  }, [rawFeatures, cellEdits, dataset.sourceFolder, dataset.sourceFileName, dataset.name, expectedFolderName, expectedJsonName]);

  const filteredRowIndices = useMemo(() => {
    const q = rowSearch.trim().toLowerCase();
    return rawFeatures
      .map((f, idx) => ({ f, idx }))
      .filter(({ f, idx }) => {
        if (showMismatchedOnly && !folderAudit.mismatchedRowIndices.has(idx)) return false;
        if (!q) return true;
        return JSON.stringify(f.properties || {}).toLowerCase().includes(q);
      });
  }, [rawFeatures, rowSearch, showMismatchedOnly, folderAudit.mismatchedRowIndices]);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 bg-slate-50/80">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-mono font-semibold px-2 py-0.5 rounded-full bg-sky-100 text-sky-700">
                Pre-Save Wizard
              </span>
              <h2 className="font-bold text-slate-900 text-base truncate">
                {dataset.name}
              </h2>
              <span className="text-xs text-slate-500 font-mono">
                ({dataset.sourceFormat})
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Select rows, organize or add spreadsheet columns, verify coordinate systems on the map, and save.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition"
            title="Close wizard"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Stepper Bar */}
        <div className="px-6 py-3 border-b border-slate-100 bg-white flex items-center justify-between gap-2 overflow-x-auto">
          {STEPS.map((s) => {
            const Icon = s.icon;
            const disabled = isRaster && s.id === 1;
            const active = step === s.id;
            const done = step > s.id && !disabled;
            return (
              <button
                key={s.id}
                type="button"
                disabled={disabled}
                onClick={() => setStep(s.id)}
                className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition ${
                  active
                    ? 'bg-sky-600 text-white shadow-xs'
                    : done
                    ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                    : disabled
                    ? 'text-slate-300 cursor-not-allowed'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <span
                  className={`w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-mono ${
                    active
                      ? 'bg-white/20 text-white'
                      : done
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {done ? <Check className="w-3 h-3" /> : s.id}
                </span>
                <Icon className="w-3.5 h-3.5" />
                {s.title}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* STEP 1: SELECT DATA & SPREADSHEET ORGANIZER */}
          {step === 1 && !isRaster && (
            <div className="space-y-5">
              {/* Column Organizer + Add Spreadsheet Column */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                <div className="lg:col-span-7 bg-slate-50 rounded-xl border border-slate-200 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                      Organize Columns ({columns.filter((c) => c.included).length}/{columns.length} active)
                    </h3>
                    <span className="text-[11px] text-slate-500">
                      Rename, reorder, or hide columns
                    </span>
                  </div>
                  <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                    {columns.map((col, idx) => (
                      <div
                        key={col.sourceKey}
                        className="flex items-center gap-2 bg-white px-2.5 py-1.5 rounded-lg border border-slate-200"
                      >
                        <input
                          type="checkbox"
                          checked={col.included}
                          onChange={(e) =>
                            setColumns((prev) =>
                              prev.map((c, i) =>
                                i === idx ? { ...c, included: e.target.checked } : c
                              )
                            )
                          }
                          className="rounded border-slate-300 text-sky-600"
                        />
                        <input
                          type="text"
                          value={col.label}
                          onChange={(e) =>
                            setColumns((prev) =>
                              prev.map((c, i) =>
                                i === idx ? { ...c, label: e.target.value } : c
                              )
                            )
                          }
                          className="flex-1 text-xs font-medium text-slate-800 focus:outline-none focus:bg-sky-50 px-1.5 py-0.5 rounded"
                        />
                        {col.isCustom && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-teal-50 text-teal-700">
                            New
                          </span>
                        )}
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => moveColumn(idx, -1)}
                            disabled={idx === 0}
                            className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30"
                            title="Move up"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveColumn(idx, 1)}
                            disabled={idx === columns.length - 1}
                            className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30"
                            title="Move down"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                    {columns.length === 0 && (
                      <p className="text-xs text-slate-500 py-2">
                        No attribute columns yet — add a new spreadsheet column on the right.
                      </p>
                    )}
                  </div>
                </div>

                {/* Add Spreadsheet Column Card */}
                <div className="lg:col-span-5 bg-slate-50 rounded-xl border border-slate-200 p-4 space-y-3">
                  <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-700">
                    <FileSpreadsheet className="w-4 h-4 text-teal-600" />
                    Add Spreadsheet Column
                  </div>
                  <p className="text-xs text-slate-500">
                    Add custom metadata columns (e.g. Project, Status, Region) and edit any cell in the table below.
                  </p>
                  <div className="space-y-2">
                    <input
                      type="text"
                      value={newColName}
                      onChange={(e) => setNewColName(e.target.value)}
                      placeholder="Column name (e.g. survey_zone)"
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:outline-none focus:border-sky-400"
                    />
                    <input
                      type="text"
                      value={newColDefault}
                      onChange={(e) => setNewColDefault(e.target.value)}
                      placeholder="Default value (optional)"
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:outline-none focus:border-sky-400"
                    />
                    <button
                      type="button"
                      onClick={handleAddColumn}
                      disabled={!newColName.trim()}
                      className="w-full py-2 rounded-lg bg-teal-600 hover:bg-teal-500 disabled:opacity-40 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Column to Spreadsheet
                    </button>
                  </div>
                </div>
              </div>

              {/* Interactive Spreadsheet Data Selector + Side-by-Side Exact Folder & JSON Name Check */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                <div className="lg:col-span-8 rounded-xl border border-slate-200 overflow-hidden">
                  <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2.5 text-xs">
                      <span className="font-bold text-slate-800">
                        Select Features / Rows ({selectedRowIndices.size} of {rawFeatures.length} selected)
                      </span>
                      {folderAudit.mismatchedFolderCount > 0 ? (
                        <button
                          type="button"
                          onClick={() => setShowMismatchedOnly((v) => !v)}
                          className={`px-2 py-0.5 rounded-full text-[11px] font-bold flex items-center gap-1 border transition ${
                            showMismatchedOnly
                              ? 'bg-rose-600 text-white border-rose-600'
                              : 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                          }`}
                          title="Click to filter mismatched folders"
                        >
                          <AlertTriangle className="w-3 h-3" />
                          {folderAudit.mismatchedFolderCount}{' '}
                          {folderAudit.mismatchedFolderCount === 1 ? 'folder' : 'folders'} mismatch name (
                          {folderAudit.mismatchedRowCount} rows)
                        </button>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3" />
                          0 folder mismatches
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedRowIndices(new Set(rawFeatures.map((_, i) => i)))
                        }
                        className="text-sky-600 hover:underline font-medium"
                      >
                        Select all
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedRowIndices(new Set())}
                        className="text-slate-500 hover:underline font-medium"
                      >
                        Deselect all
                      </button>
                      {folderAudit.mismatchedRowCount > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedRowIndices((prev) => {
                              const next = new Set(prev);
                              for (const idx of folderAudit.mismatchedRowIndices) next.delete(idx);
                              return next;
                            })
                          }
                          className="text-rose-600 hover:underline font-medium"
                        >
                          Deselect mismatched
                        </button>
                      )}
                    </div>
                    <input
                      type="text"
                      value={rowSearch}
                      onChange={(e) => setRowSearch(e.target.value)}
                      placeholder="Filter rows..."
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs focus:outline-none focus:border-sky-400"
                    />
                  </div>
                  <div className="overflow-auto max-h-64">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider sticky top-0 z-10">
                        <tr>
                          <th className="px-3 py-2 w-10">Use</th>
                          <th className="px-3 py-2 font-semibold">Geometry</th>
                          {columns
                            .filter((c) => c.included)
                            .map((col) => (
                              <th key={col.sourceKey} className="px-3 py-2 font-semibold">
                                {col.label}
                              </th>
                            ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredRowIndices.slice(0, 60).map(({ f, idx }) => {
                          const checked = selectedRowIndices.has(idx);
                          const rowAudit = folderAudit.rowMeta[idx];
                          return (
                            <tr
                              key={idx}
                              className={
                                rowAudit?.isMismatch
                                  ? checked
                                    ? 'bg-rose-50/70 hover:bg-rose-50'
                                    : 'bg-rose-50/40 opacity-50'
                                  : checked
                                  ? 'bg-white hover:bg-sky-50/40'
                                  : 'bg-slate-50/60 opacity-50'
                              }
                            >
                              <td className="px-3 py-1.5">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleRow(idx)}
                                  className="rounded border-slate-300 text-sky-600"
                                />
                              </td>
                              <td className="px-3 py-1.5 font-mono text-sky-700 whitespace-nowrap">
                                <div className="flex items-center gap-1.5">
                                  <span>{f.geometry?.type ?? 'None'}</span>
                                  {rowAudit?.isMismatch && (
                                    <span
                                      className="px-1.5 py-0.2 rounded bg-rose-100 text-rose-700 text-[10px] font-sans font-bold"
                                      title={rowAudit.reason}
                                    >
                                      Mismatch
                                    </span>
                                  )}
                                </div>
                              </td>
                              {columns
                                .filter((c) => c.included)
                              .map((col) => {
                                const val =
                                  cellEdits[idx]?.[col.sourceKey] ??
                                  (col.isCustom
                                    ? col.defaultValue ?? ''
                                    : String(f.properties?.[col.sourceKey] ?? ''));
                                return (
                                  <td key={col.sourceKey} className="px-2 py-1">
                                    <input
                                      type="text"
                                      value={val}
                                      onChange={(e) =>
                                        setCellEdits((prev) => ({
                                          ...prev,
                                          [idx]: {
                                            ...(prev[idx] || {}),
                                            [col.sourceKey]: e.target.value,
                                          },
                                        }))
                                      }
                                      className="w-full min-w-[90px] bg-transparent hover:bg-white focus:bg-white border border-transparent focus:border-sky-300 rounded px-1.5 py-0.5 text-xs text-slate-800 focus:outline-none"
                                    />
                                  </td>
                                );
                              })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                </div>

                {/* Right-Side Exact Folder & JSON Name Mismatch Checker */}
                <div className="lg:col-span-4 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                      <FolderOpen className="w-4 h-4 text-sky-600" />
                      Folder &amp; JSON Check
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                        folderAudit.mismatchedFolderCount > 0
                          ? 'bg-rose-100 text-rose-700'
                          : 'bg-emerald-100 text-emerald-700'
                      }`}
                    >
                      {folderAudit.mismatchedFolderCount} mismatch
                    </span>
                  </div>

                  <p className="text-[11px] text-slate-500 leading-snug">
                    Checks exact case-sensitive <strong>Folder</strong> vs <strong>JSON</strong> names. Leave blank to auto-compare folder against JSON name, or type exact expected names below:
                  </p>

                  <div className="space-y-1.5">
                    <input
                      type="text"
                      value={expectedFolderName}
                      onChange={(e) => setExpectedFolderName(e.target.value)}
                      placeholder="Expected exact Folder name (optional)"
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:border-sky-400"
                    />
                    <input
                      type="text"
                      value={expectedJsonName}
                      onChange={(e) => setExpectedJsonName(e.target.value)}
                      placeholder="Expected exact JSON name (optional)"
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:border-sky-400"
                    />
                  </div>

                  <div className="space-y-1.5 max-h-40 overflow-y-auto pr-0.5">
                    {folderAudit.folders.map((fld) => {
                      const hasMismatch = fld.mismatchedRows > 0;
                      const jsonList = Array.from(fld.jsonNames).slice(0, 3).join(', ');
                      return (
                        <div
                          key={fld.folderName}
                          className={`rounded-lg border px-2.5 py-1.5 text-[11px] ${
                            hasMismatch
                              ? 'bg-rose-50 border-rose-200 text-rose-900'
                              : 'bg-white border-slate-200 text-slate-700'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1 font-semibold">
                            <span className="truncate font-mono" title={fld.folderName}>
                              {fld.folderName}
                            </span>
                            <span
                              className={`shrink-0 text-[10px] font-bold px-1.5 py-0.2 rounded ${
                                hasMismatch
                                  ? 'bg-rose-200/80 text-rose-800'
                                  : 'bg-emerald-100 text-emerald-800'
                              }`}
                            >
                              {hasMismatch ? `${fld.mismatchedRows} wrong` : 'Exact match'}
                            </span>
                          </div>
                          {jsonList && (
                            <div className="text-[10px] text-slate-500 font-mono truncate mt-0.5" title={jsonList}>
                              JSON: {jsonList} ({fld.rowCount} rows)
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* STEP 2: COORDINATE SYSTEM & LIVE MINI-MAP */}
          {step === 2 && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-5 space-y-4">
                <div className="space-y-3">
                  <CrsPicker
                    label="Input (Source) Coordinate System"
                    value={sourceCrs}
                    onChange={setSourceCrs}
                  />
                  <CrsPicker
                    label="Output (Target) Coordinate System"
                    value={effectiveTargetCrs}
                    onChange={setTargetCrs}
                    disabled={Boolean(fixedCrs)}
                    lockedReason={
                      fixedCrs
                        ? `${targetFormat.toUpperCase()} requires ${fixedCrs} (WGS 84).`
                        : undefined
                    }
                  />
                </div>

                {/* Live Target CRS Coordinate Readout */}
                <div className="rounded-xl bg-slate-900 text-slate-100 p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-400">
                      Live Output CRS Preview
                    </span>
                    <span className="font-mono text-xs text-teal-300">
                      {effectiveTargetCrs}
                    </span>
                  </div>
                  {targetPreviewStats?.error ? (
                    <div className="text-xs text-rose-400">
                      {targetPreviewStats.error}
                    </div>
                  ) : targetPreviewStats?.samplePt ? (
                    <div className="space-y-1.5 text-xs font-mono">
                      <div>
                        <span className="text-slate-400">Sample Point: </span>
                        <span className="text-white">
                          {targetPreviewStats.samplePt[0].toFixed(4)},{' '}
                          {targetPreviewStats.samplePt[1].toFixed(4)}
                        </span>{' '}
                        <span className="text-slate-400">({targetPreviewStats.unit})</span>
                      </div>
                      {targetPreviewStats.bbox && (
                        <div className="text-[11px] text-slate-300">
                          <span className="text-slate-400">Extent: </span>
                          [{targetPreviewStats.bbox.map((n) => n.toFixed(2)).join(', ')}]
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="text-xs text-slate-400">
                      Select a vector dataset to preview transformed coordinates.
                    </div>
                  )}
                </div>

                <p className="text-xs text-slate-500 leading-relaxed">
                  Changing the <strong>Source CRS</strong> immediately updates the map on the right so you can verify your data lands in the right place on Earth. Changing the <strong>Target CRS</strong> updates the output coordinate readout above in real time.
                </p>
              </div>

              {/* Live Small Area Map */}
              <div className="lg:col-span-7 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-800 flex items-center gap-1.5">
                    <MapPin className="w-4 h-4 text-sky-600" />
                    Area Preview Map (updates live with CRS)
                  </span>
                  <span className="font-mono text-[11px] text-slate-500">
                    {sourceCrs} → {effectiveTargetCrs}
                  </span>
                </div>

                {mapWarning && (
                  <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{mapWarning}</span>
                  </div>
                )}

                <div className="rounded-xl overflow-hidden border border-slate-200 shadow-xs">
                  <div ref={miniMapElRef} className="w-full h-[340px]" />
                </div>
              </div>
            </div>
          )}

          {/* STEP 3: FORMAT & OUTPUT OPTIONS */}
          {step === 3 && (
            <div className="max-w-2xl mx-auto space-y-5">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                  Output File Name
                </label>
                <input
                  type="text"
                  value={outputName}
                  onChange={(e) => setOutputName(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm font-medium text-slate-900 focus:outline-none focus:border-sky-400"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                  Output Format
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {(isRaster ? RASTER_OUTPUT_TARGETS : VECTOR_OUTPUT_TARGETS).map((t) => {
                    const active = targetFormat === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setTargetFormat(t.id)}
                        className={`p-3 rounded-xl border text-left transition ${
                          active
                            ? 'border-sky-500 bg-sky-50 ring-2 ring-sky-500/20'
                            : 'border-slate-200 bg-white hover:border-sky-300'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-xs text-slate-900">
                            {t.label}
                          </span>
                          <span className="font-mono text-[11px] text-sky-700">
                            {t.ext}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {t.description}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {!isRaster && ['csv', 'wkt', 'xlsx', 'ods'].includes(targetFormat) && (
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3">
                  <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <FileSpreadsheet className="w-4 h-4 text-teal-600" />
                    Clean Table Options (Name / Longitude / Latitude / ...)
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">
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
                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs"
                      >
                        <option value=",">Comma (,) — Standard / Sheets / SQL</option>
                        <option value=";">Semicolon (;) — EU Excel / Calc</option>
                        <option value="	">Tab (TSV) — SPSS / Tableau</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">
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
                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs"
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
                        className="rounded border-slate-300 text-sky-600"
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
                        className="rounded border-slate-300 text-sky-600"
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
                        className="rounded border-slate-300 text-sky-600"
                      />
                      Include UTF-8 BOM (recommended for MS Excel)
                    </label>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STEP 4: REVIEW & SAVE */}
          {step === 4 && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                  <div className="text-[11px] text-slate-500">Selected Records</div>
                  <div className="font-bold text-slate-900 text-sm mt-0.5">
                    {organizedDataset.featureCount.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                  <div className="text-[11px] text-slate-500">Spreadsheet Columns</div>
                  <div className="font-bold text-slate-900 text-sm mt-0.5">
                    {organizedDataset.columns.length}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                  <div className="text-[11px] text-slate-500">Coordinate System</div>
                  <div className="font-mono font-bold text-sky-700 text-xs mt-1">
                    {sourceCrs} → {result?.appliedCrs ?? effectiveTargetCrs}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                  <div className="text-[11px] text-slate-500">Output File</div>
                  <div className="font-mono font-bold text-teal-700 text-xs mt-1 truncate">
                    {result?.fileName ?? `${outputName}.${targetFormat}`}
                  </div>
                </div>
              </div>

              {converting && (
                <div className="p-8 text-center text-sm text-slate-500">
                  Generating conversion preview...
                </div>
              )}

              {convertError && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 p-4 text-xs text-rose-700">
                  {convertError}
                </div>
              )}

              {result && !converting && (
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700">
                    <CheckCircle2 className="w-4 h-4" />
                    Ready to save ({(result.blob.size / 1024).toFixed(1)} KB)
                  </div>
                  {result.warnings.map((w, i) => (
                    <div
                      key={i}
                      className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 flex items-center gap-1.5"
                    >
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      {w}
                    </div>
                  ))}
                  {result.textPreview && (
                    <pre className="rounded-xl bg-slate-900 text-slate-100 p-4 text-xs font-mono overflow-auto max-h-60 leading-relaxed">
                      {result.textPreview}
                    </pre>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50/80 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              if (step > (isRaster ? 2 : 1)) setStep((s) => s - 1);
              else onClose();
            }}
            className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 flex items-center gap-1.5 transition"
          >
            <ChevronLeft className="w-4 h-4" />
            {step === (isRaster ? 2 : 1) ? 'Cancel' : 'Back'}
          </button>

          <div className="flex items-center gap-2">
            {step < 4 ? (
              <button
                type="button"
                onClick={() => setStep((s) => s + 1)}
                className="px-5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm transition"
              >
                Next Step
                <ChevronRight className="w-4 h-4" />
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onApplyDataset(organizedDataset);
                    onClose();
                  }}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:border-sky-400 text-xs font-semibold text-slate-700 transition"
                >
                  Apply to Workspace
                </button>
                <button
                  type="button"
                  disabled={!result || converting}
                  onClick={handleDownloadAndSave}
                  className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-sky-600 to-teal-600 hover:from-sky-500 hover:to-teal-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 shadow-md transition"
                >
                  <Download className="w-4 h-4" />
                  Save &amp; Download ({wizardCreditCost.toFixed(2)} cr)
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
