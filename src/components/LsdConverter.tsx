import { useState } from 'react';
import {
  Grid2x2,
  MapPin,
  ArrowLeftRight,
  Download,
  Map as MapIcon,
  Copy,
  Check,
  AlertCircle,
} from 'lucide-react';
import {
  lookupLsdExact,
  reverseLsdExact,
  boxToPolygonCoords,
  type LsdResult,
} from '../engine/lsdConverter.ts';
import {
  convertDataset,
  computeBbox,
  type ParsedDataset,
  type GeoFeature,
} from '../engine/geoConverter.ts';
import { useCredits } from '../context/CreditsContext.tsx';

interface LsdConverterProps {
  onSendToMap: (dataset: ParsedDataset) => void;
}

export function LsdConverter({ onSendToMap }: LsdConverterProps) {
  const { spendCredits } = useCredits();

  // Single lookup
  const [singleInput, setSingleInput] = useState('13-19-38-27-W4');
  const [singleResult, setSingleResult] = useState<LsdResult | null>(null);
  const [singleError, setSingleError] = useState<string | null>(null);
  const [singleBusy, setSingleBusy] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Batch converter
  const [batchText, setBatchText] = useState(
    '13-19-38-27-W4\n13-5-53-26-W4\n04-29-024-01 W5\nNW-14-52-25-W4'
  );
  const [exportGeom, setExportGeom] = useState<'point' | 'polygon'>('polygon');
  const [exportFormat, setExportFormat] = useState('csv');
  const [batchStatus, setBatchStatus] = useState<string | null>(null);

  const handleSingleLookup = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setSingleError(null);
    const val = singleInput.trim();
    if (!val) return;
    setSingleBusy(true);

    try {
      const gpsMatch = val.match(/^\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*$/);
      if (gpsMatch) {
        const rev = await reverseLsdExact(Number(gpsMatch[1]), Number(gpsMatch[2]));
        if (!rev) {
          setSingleError('Coordinates are outside the Western Canadian DLS / ATS grid (49°–60.5° N, 95°–126° W).');
          setSingleResult(null);
          return;
        }
        setSingleResult(rev);
        return;
      }

      const res = await lookupLsdExact(val);
      if (!res) {
        setSingleError('Invalid format. Try "13-19-38-27-W4", "13-5-53-26-W4", "NW-5-53-26-W4", or "52.286, -113.858".');
        setSingleResult(null);
        return;
      }
      setSingleResult(res);
    } finally {
      setSingleBusy(false);
    }
  };

  const buildDatasetFromResults = (items: LsdResult[], name: string): ParsedDataset => {
    const features: GeoFeature[] = items.map((r) => {
      const box = r.lsdBox ?? r.quarterBox ?? r.sectionBox;
      const exactPoly =
        r.lsdGeometry ??
        (r.parsed.quarter ? r.quarterGeometry : r.sectionGeometry) ??
        { type: 'Polygon', coordinates: boxToPolygonCoords(box) };
      const geometry =
        exportGeom === 'polygon'
          ? exactPoly
          : { type: 'Point', coordinates: [r.center.lng, r.center.lat] };
      return {
        type: 'Feature',
        geometry,
        properties: {
          name: r.parsed.normalized,
          lsd: r.parsed.lsd ?? '',
          quarter: r.quarterCode,
          section: r.parsed.section,
          township: r.parsed.township,
          range: r.parsed.range,
          meridian: `${r.parsed.direction}${r.parsed.meridian}`,
          longitude: Number(r.center.lng.toFixed(6)),
          latitude: Number(r.center.lat.toFixed(6)),
        },
      };
    });
    const fc = { type: 'FeatureCollection' as const, features };
    return {
      id: `lsd-${Date.now()}`,
      name,
      sourceFormat: 'Alberta ATS v4.1 / DLS',
      dataType: 'vector',
      detectedCrs: 'EPSG:4326',
      geojson: fc,
      featureCount: features.length,
      geometryTypes: [exportGeom === 'polygon' ? 'Polygon' : 'Point'],
      columns: ['name', 'lsd', 'quarter', 'section', 'township', 'range', 'meridian', 'longitude', 'latitude'],
      bbox: computeBbox(fc),
      warnings: [],
    };
  };

  const batchLines = batchText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const batchCreditCost = Math.round((0.5 + Math.max(0, batchLines.length - 5) * 0.02) * 100) / 100;

  const parseBatchItems = async (): Promise<{ items: LsdResult[]; invalid: string[] }> => {
    const items: LsdResult[] = [];
    const invalid: string[] = [];
    for (const line of batchLines) {
      const gpsMatch = line.match(/^\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*$/);
      if (gpsMatch) {
        const rev = await reverseLsdExact(Number(gpsMatch[1]), Number(gpsMatch[2]));
        if (rev) items.push(rev);
        else invalid.push(line);
      } else {
        const res = await lookupLsdExact(line);
        if (res) items.push(res);
        else invalid.push(line);
      }
    }
    return { items, invalid };
  };

  const handleBatchExport = async () => {
    setBatchStatus('Querying official ATS / DLS survey coordinates...');
    const { items, invalid } = await parseBatchItems();
    if (items.length === 0) {
      setBatchStatus('No valid LSD or GPS lines found.');
      return;
    }
    const ok = await spendCredits(
      batchCreditCost,
      `Batch LSD Convert (${items.length} locations → ${exportFormat.toUpperCase()})`
    );
    if (!ok) {
      setBatchStatus(null);
      return;
    }

    const ds = buildDatasetFromResults(items, 'lsd_coordinates');
    const res = await convertDataset(ds, {
      targetFormat: exportFormat,
      sourceCrs: 'EPSG:4326',
      targetCrs: 'EPSG:4326',
      csv: {
        delimiter: ',',
        includeBom: true,
        geometryMode: 'xy',
        precision: 6,
        separateLayers: false,
        expandVertices: false,
      },
    });
    const url = URL.createObjectURL(res.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = res.fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setBatchStatus(
      `Exported ${items.length} survey-grade LSDs as ${res.fileName}${invalid.length ? ` (${invalid.length} skipped)` : ''}.`
    );
  };

  const handleBatchSendToMap = async () => {
    setBatchStatus('Querying official ATS / DLS survey boundaries...');
    const { items } = await parseBatchItems();
    if (items.length === 0) return;
    const ok = await spendCredits(batchCreditCost, `Plot ${items.length} LSDs on Map`);
    if (!ok) {
      setBatchStatus(null);
      return;
    }
    const ds = buildDatasetFromResults(items, `LSD Batch (${items.length})`);
    onSendToMap(ds);
  };

  const copyVal = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Single LSD <-> GPS Converter */}
        <div className="lg:col-span-6 bg-white rounded-2xl border border-slate-200 p-6 space-y-5 shadow-2xs">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-sky-100 text-sky-700 flex items-center justify-center">
              <Grid2x2 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-bold text-slate-900 text-base">
                LSD ↔ GPS Converter (ATS / DLS)
              </h2>
              <p className="text-xs text-slate-500">
                Western Canadian Dominion Land Survey (AB, SK, MB, BC Peace) — LSD, Quarter, Section &amp; UWI
              </p>
            </div>
          </div>

          <form onSubmit={handleSingleLookup} className="flex gap-2">
            <input
              type="text"
              value={singleInput}
              onChange={(e) => setSingleInput(e.target.value)}
              placeholder="e.g. 13-5-53-26-W4 or 53.55005, -113.79965"
              className="flex-1 rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm font-mono text-slate-900 focus:outline-none focus:border-sky-400"
            />
            <button
              type="submit"
              disabled={singleBusy}
              className="px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              {singleBusy ? '...' : 'Convert'}
            </button>
          </form>

          {singleError && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{singleError}</span>
            </div>
          )}

          {singleResult && (
            <div className="space-y-4">
              <div className="rounded-xl bg-slate-900 text-white p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-slate-400">
                      Legal Land Description
                    </div>
                    <div className="font-mono text-lg font-bold text-sky-400">
                      {singleResult.parsed.normalized}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyVal('lsd', singleResult.parsed.normalized)}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs flex items-center gap-1"
                  >
                    {copiedKey === 'lsd' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    Copy
                  </button>
                </div>

                <div className="pt-2 border-t border-slate-800 flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-slate-400">
                      WGS 84 GPS Center (Lat, Lng)
                    </div>
                    <div className="font-mono text-sm text-teal-300">
                      {singleResult.center.lat.toFixed(6)}, {singleResult.center.lng.toFixed(6)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      copyVal('gps', `${singleResult.center.lat.toFixed(6)}, ${singleResult.center.lng.toFixed(6)}`)
                    }
                    className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs flex items-center gap-1"
                  >
                    {copiedKey === 'gps' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    Copy GPS
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center text-xs">
                {[
                  { k: 'LSD', v: singleResult.parsed.lsd ?? '—' },
                  { k: 'Quarter', v: singleResult.quarterCode },
                  { k: 'Section', v: singleResult.parsed.section },
                  { k: 'Township', v: singleResult.parsed.township },
                  { k: 'Range', v: singleResult.parsed.range },
                  { k: 'Meridian', v: `${singleResult.parsed.direction}${singleResult.parsed.meridian}` },
                ].map((cell) => (
                  <div key={cell.k} className="rounded-xl bg-slate-50 border border-slate-200 p-2">
                    <div className="text-[10px] text-slate-400 uppercase">{cell.k}</div>
                    <div className="font-mono font-bold text-slate-900 mt-0.5">{cell.v}</div>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={() => onSendToMap(buildDatasetFromResults([singleResult], singleResult.parsed.normalized))}
                className="w-full py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-xs"
              >
                <MapIcon className="w-4 h-4" />
                View LSD Box on Map Viewer
              </button>
            </div>
          )}
        </div>

        {/* Batch LSD Converter */}
        <div className="lg:col-span-6 bg-white rounded-2xl border border-slate-200 p-6 space-y-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-bold text-slate-900 text-base flex items-center gap-2">
                <MapPin className="w-4 h-4 text-teal-600" />
                Batch LSD / UWI / GPS Converter
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Paste multiple LSDs, UWIs, or GPS pairs (one per line) to export Clean CSV, Excel, KML, or GeoJSON
              </p>
            </div>
            <span className="font-mono text-xs font-semibold px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800">
              {batchCreditCost.toFixed(2)} cr
            </span>
          </div>

          <textarea
            rows={7}
            value={batchText}
            onChange={(e) => setBatchText(e.target.value)}
            placeholder="One LSD, UWI, or lat,lng per line..."
            className="w-full rounded-xl border border-slate-200 p-3 text-xs font-mono text-slate-800 focus:outline-none focus:border-sky-400"
          />

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Output Geometry
              </label>
              <select
                value={exportGeom}
                onChange={(e) => setExportGeom(e.target.value as 'point' | 'polygon')}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
              >
                <option value="polygon">LSD / Quarter Boundary Polygons</option>
                <option value="point">Center GPS Points</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Export Format
              </label>
              <select
                value={exportFormat}
                onChange={(e) => setExportFormat(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
              >
                <option value="csv">Clean CSV (.csv)</option>
                <option value="xlsx">Excel (.xlsx)</option>
                <option value="geojson">GeoJSON (.geojson)</option>
                <option value="kml">Google Earth KML (.kml)</option>
                <option value="kmz">Google Earth KMZ (.kmz)</option>
                <option value="gpx">GPS Exchange (.gpx)</option>
              </select>
            </div>
          </div>

          {batchStatus && (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-800">
              {batchStatus}
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleBatchExport}
              className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-sky-600 to-teal-600 hover:from-sky-500 hover:to-teal-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-sm"
            >
              <Download className="w-4 h-4" />
              Convert &amp; Download ({batchCreditCost.toFixed(2)} cr)
            </button>
            <button
              type="button"
              onClick={handleBatchSendToMap}
              className="px-4 py-2.5 rounded-xl border border-slate-200 hover:border-sky-400 text-xs font-semibold text-slate-700 flex items-center gap-1.5"
            >
              <MapIcon className="w-4 h-4 text-sky-600" />
              Plot on Map
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
