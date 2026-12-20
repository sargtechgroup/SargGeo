import { useState } from 'react';
import * as XLSX from 'xlsx';
import {
  Calculator,
  Compass,
  Ruler,
  Crosshair,
  Sun,
  ArrowLeftRight,
  GitBranch,
  CheckCircle2,
  Download,
  Map as MapIcon,
  FileSpreadsheet,
  Coins,
  Layers,
} from 'lucide-react';
import {
  latLonToUtm,
  utmToLatLon,
  computeGreatCircleTable,
  dmsToDd,
  ddToDms,
  computeLineProjections,
  computeBulkChainageProjections,
  computeUtmErrorCheck,
  calculateSunriseSunset,
} from '../engine/coordinateKing.ts';
import { computeBbox, type ParsedDataset } from '../engine/geoConverter.ts';
import { useCredits } from '../context/CreditsContext.tsx';
import { estimateSurveyToolCost } from '../engine/credits.ts';

type ToolTab =
  | 'toUtm'
  | 'fromUtm'
  | 'grCircle'
  | 'dmsDd'
  | 'projections'
  | 'bulkProj'
  | 'sun'
  | 'error';

const TOOL_TABS: { id: ToolTab; label: string; icon: typeof Calculator; desc: string }[] = [
  { id: 'toUtm', label: 'Lat/Lon → UTM', icon: Compass, desc: 'Batch WGS-84 Lat/Lon to UTM Zone, Band, Northing & Easting' },
  { id: 'fromUtm', label: 'UTM → Lat/Lon', icon: ArrowLeftRight, desc: 'Batch UTM Zone, Northing & Easting to GPS Lat/Lon + LSD' },
  { id: 'grCircle', label: 'Great-Circle Chainage', icon: Ruler, desc: 'Segment & cumulative distances in m, km, ft, and miles' },
  { id: 'dmsDd', label: 'DMS ↔ Decimal Deg', icon: Calculator, desc: 'Convert Degrees-Minutes-Seconds ↔ Decimal Degrees' },
  { id: 'projections', label: 'Line Projections', icon: Crosshair, desc: 'Project pipeline features (Trap → Riser) by offset distance' },
  { id: 'bulkProj', label: 'Bulk Chainage Fill', icon: GitBranch, desc: 'Interpolate missing GPS coordinates along chainage anchors' },
  { id: 'sun', label: 'Sunrise / Sunset', icon: Sun, desc: 'NOAA Solar local & UTC sunrise, sunset, and daylight hours' },
  { id: 'error', label: 'UTM Error Check', icon: CheckCircle2, desc: 'Round-trip Lat/Lon → UTM → Lat/Lon precision audit' },
];

interface CoordinateKingToolsProps {
  onSendToMap: (dataset: ParsedDataset) => void;
}

function parseLines(raw: string): string[][] {
  return raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => l.split(/[\t,;]+/).map((c) => c.trim()));
}

export function CoordinateKingTools({ onSendToMap }: CoordinateKingToolsProps) {
  const { spendCredits } = useCredits();
  const [activeTool, setActiveTool] = useState<ToolTab>('toUtm');

  // Tool inputs (pre-populated with realistic pipeline examples from Coordinate King)
  const [toUtmInput, setToUtmInput] = useState(
    '55.04115775, -119.6264358\n55.03410008, -119.60243525\n55.02111517, -119.55150792\n55.00762967, -119.5006655'
  );
  const [fromUtmInput, setFromUtmInput] = useState(
    '11, 6249068.2041, 512528.0127, SP01\n11, 6249072.1862, 512524.7854, SP02\n12, 6249055.7522, 510094.2389, Cran40-0-1'
  );
  const [fromUtmHemi, setFromUtmHemi] = useState<'N' | 'S'>('N');
  const [grCircleInput, setGrCircleInput] = useState(
    '35.7586837, -95.3073842\n35.7586834, -95.3073553\n35.7332837, -95.3105296\n35.7332821, -95.3104232'
  );
  const [dmsMode, setDmsMode] = useState<'dmsToDd' | 'ddToDms'>('dmsToDd');
  const [dmsInput, setDmsInput] = useState(
    '29, 34.1181, 0, -95, 36.647, 0, Creek Dent\n34, 59, 36.66362, -89, 52, 13.82342, Old Hwy 78 Dent'
  );
  const [ddInput, setDdInput] = useState('53.546125, -113.493727\n29.568635, -95.610783');

  // Line Projections inputs
  const [p1Name, setP1Name] = useState('Trap');
  const [p1Lat, setP1Lat] = useState('28.942352255');
  const [p1Lng, setP1Lng] = useState('47.899620421');
  const [p2Name, setP2Name] = useState('Riser');
  const [p2Lat, setP2Lat] = useState('28.942426419');
  const [p2Lng, setP2Lng] = useState('47.899615963');
  const [projOffsetsInput, setProjOffsetsInput] = useState('BD, 4\nMV, 5\nPS, 6\nTE, 7\nWeld, 14');

  // Bulk Chainage inputs
  const [bulkInput, setBulkInput] = useState(
    '0.000, 28.928698826, 47.968313472, 0\n0.030, 28.928598672, 47.968036884, 29.8886\n0.033, , , 33\n0.035, 28.928581357, 47.967985293, 35.2629\n0.038, , , 38\n0.040, 28.928543695, 47.967957784, 40.2298'
  );

  // Sun Calculator inputs
  const [sunDate, setSunDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [sunInput, setSunInput] = useState(
    'Edmonton AB, 53.5461, -113.4938, -7, 0\nMidland TX, 31.71518, -101.93789, -6, 1\nVictoria BC, 48.43327, -123.36114, -8, 1'
  );

  // Error check input
  const [errorInput, setErrorInput] = useState(
    '51.45638333, -114.28751667\n51.02617634, -114.37583333\n51.30741667, -114.41073334'
  );

  // Generic results table for export & map plotting
  const [resultCols, setResultCols] = useState<string[]>([]);
  const [resultRows, setResultRows] = useState<Record<string, string | number>[]>([]);
  const [resultSummary, setResultSummary] = useState<string | null>(null);
  const [resultTitle, setResultTitle] = useState<string>('Survey Result');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const estimateCurrentRows = (): number => {
    switch (activeTool) {
      case 'toUtm': return parseLines(toUtmInput).length;
      case 'fromUtm': return parseLines(fromUtmInput).length;
      case 'grCircle': return parseLines(grCircleInput).length;
      case 'dmsDd': return parseLines(dmsMode === 'dmsToDd' ? dmsInput : ddInput).length;
      case 'projections': return parseLines(projOffsetsInput).length + 2;
      case 'bulkProj': return parseLines(bulkInput).length;
      case 'sun': return parseLines(sunInput).length;
      case 'error': return parseLines(errorInput).length;
    }
  };

  const currentRowCount = Math.max(1, estimateCurrentRows());
  const currentCost = estimateSurveyToolCost(currentRowCount);

  const handleCalculate = async () => {
    setErrorMsg(null);
    const toolMeta = TOOL_TABS.find((t) => t.id === activeTool)!;
    const ok = await spendCredits(
      currentCost,
      `Survey Tool (${toolMeta.label} · ${currentRowCount} rows)`
    );
    if (!ok) return;

    try {
      if (activeTool === 'toUtm') {
        const parsed = parseLines(toUtmInput)
          .map((cols) => ({ lat: Number(cols[0]), lng: Number(cols[1]), label: cols[2] || '' }))
          .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
        if (parsed.length === 0) throw new Error('Enter at least one valid "Latitude, Longitude" row.');
        const rows = parsed.map((p, i) => {
          const u = latLonToUtm(p.lat, p.lng);
          return {
            Name: p.label || `PT-${i + 1}`,
            Latitude: Number(u.lat.toFixed(7)),
            Longitude: Number(u.lng.toFixed(7)),
            Zone: u.zone,
            Band: u.band,
            Northing_Y: Number(u.northing.toFixed(4)),
            Easting_X: Number(u.easting.toFixed(4)),
            LSD: u.lsd,
          };
        });
        setResultTitle('LatLon_to_UTM');
        setResultCols(Object.keys(rows[0]));
        setResultRows(rows);
        setResultSummary(`Converted ${rows.length} GPS coordinates to WGS-84 UTM.`);
      } else if (activeTool === 'fromUtm') {
        const parsed = parseLines(fromUtmInput)
          .map((cols) => ({
            zone: Number(cols[0]),
            northing: Number(cols[1]),
            easting: Number(cols[2]),
            label: cols[3] || '',
          }))
          .filter((p) => Number.isFinite(p.zone) && Number.isFinite(p.northing) && Number.isFinite(p.easting));
        if (parsed.length === 0) throw new Error('Enter at least one valid "Zone, Northing, Easting" row.');
        const rows = parsed.map((p, i) => {
          const ll = utmToLatLon(p.zone, p.northing, p.easting, fromUtmHemi, p.label);
          return {
            Name: p.label || `UTM-${i + 1}`,
            Zone: ll.zone,
            Hemisphere: ll.hemisphere,
            Northing_Y: ll.northing,
            Easting_X: ll.easting,
            Latitude: Number(ll.lat.toFixed(7)),
            Longitude: Number(ll.lng.toFixed(7)),
            LSD: ll.lsd,
          };
        });
        setResultTitle('UTM_to_LatLon');
        setResultCols(Object.keys(rows[0]));
        setResultRows(rows);
        setResultSummary(`Converted ${rows.length} UTM points (${fromUtmHemi} hemisphere) to WGS-84 GPS.`);
      } else if (activeTool === 'grCircle') {
        const parsed = parseLines(grCircleInput)
          .map((cols) => ({ lat: Number(cols[0]), lng: Number(cols[1]) }))
          .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
        if (parsed.length < 2) throw new Error('Enter at least 2 "Latitude, Longitude" rows to compute distances.');
        const table = computeGreatCircleTable(parsed);
        const rows = table.map((r) => ({
          Point: r.index,
          Latitude: r.lat,
          Longitude: r.lng,
          Metres: Number(r.metres.toFixed(3)),
          Kilometres: Number(r.km.toFixed(6)),
          Miles: Number(r.miles.toFixed(6)),
          Feet: Number(r.feet.toFixed(2)),
          Cum_Meters: Number(r.cumMeters.toFixed(3)),
          Rounded_M: r.roundedMeters,
          Cum_Feet: Number(r.cumFeet.toFixed(2)),
          Cum_Miles: Number(r.cumMiles.toFixed(6)),
          LSD: r.lsd,
        }));
        const last = table[table.length - 1];
        setResultTitle('GreatCircle_Chainage');
        setResultCols(Object.keys(rows[0]));
        setResultRows(rows);
        setResultSummary(
          `Total Chainage: ${last.cumMeters.toFixed(2)} m (${(last.cumMeters / 1000).toFixed(4)} km · ${last.cumMiles.toFixed(4)} mi · ${last.cumFeet.toFixed(1)} ft).`
        );
      } else if (activeTool === 'dmsDd') {
        if (dmsMode === 'dmsToDd') {
          const parsed = parseLines(dmsInput)
            .map((c) => ({
              latD: Number(c[0]),
              latM: Number(c[1] || 0),
              latS: Number(c[2] || 0),
              lonD: Number(c[3]),
              lonM: Number(c[4] || 0),
              lonS: Number(c[5] || 0),
              name: c[6] || '',
            }))
            .filter((r) => Number.isFinite(r.latD) && Number.isFinite(r.lonD));
          if (parsed.length === 0) throw new Error('Enter rows as: LatDeg, LatMin, LatSec, LonDeg, LonMin, LonSec, Name');
          const rows = parsed.map((r, i) => {
            const lat = dmsToDd(r.latD, r.latM, r.latS);
            const lng = dmsToDd(r.lonD, r.lonM, r.lonS);
            const u = latLonToUtm(lat, lng);
            return {
              Name: r.name || `DMS-${i + 1}`,
              Latitude: Number(lat.toFixed(7)),
              Longitude: Number(lng.toFixed(7)),
              UTM_Zone: `${u.zone}${u.band}`,
              LSD: u.lsd,
            };
          });
          setResultTitle('DMS_to_DecimalDegrees');
          setResultCols(Object.keys(rows[0]));
          setResultRows(rows);
          setResultSummary(`Converted ${rows.length} DMS rows to Decimal Degrees.`);
        } else {
          const parsed = parseLines(ddInput)
            .map((c) => ({ lat: Number(c[0]), lng: Number(c[1]), name: c[2] || '' }))
            .filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lng));
          if (parsed.length === 0) throw new Error('Enter rows as: Latitude, Longitude');
          const rows = parsed.map((r, i) => {
            const latDms = ddToDms(r.lat);
            const lonDms = ddToDms(r.lng);
            return {
              Name: r.name || `DD-${i + 1}`,
              Latitude: r.lat,
              Longitude: r.lng,
              Lat_DMS: latDms.formatted,
              Lon_DMS: lonDms.formatted,
            };
          });
          setResultTitle('DecimalDegrees_to_DMS');
          setResultCols(Object.keys(rows[0]));
          setResultRows(rows);
          setResultSummary(`Converted ${rows.length} Decimal Degree rows to DMS.`);
        }
      } else if (activeTool === 'projections') {
        const lat1 = Number(p1Lat);
        const lng1 = Number(p1Lng);
        const lat2 = Number(p2Lat);
        const lng2 = Number(p2Lng);
        if (![lat1, lng1, lat2, lng2].every(Number.isFinite)) {
          throw new Error('Enter valid Lat/Lon for both Reference Point 1 and Reference Point 2.');
        }
        const offsets = parseLines(projOffsetsInput)
          .map((c) => ({ name: c[0] || 'Feature', distanceM: Number(c[1]) }))
          .filter((x) => Number.isFinite(x.distanceM));
        if (offsets.length === 0) throw new Error('Enter at least one "Feature Name, Distance(m)" row.');
        const summary = computeLineProjections(
          { name: p1Name, lat: lat1, lng: lng1 },
          { name: p2Name, lat: lat2, lng: lng2 },
          offsets
        );
        const rows = summary.rows.map((r) => ({
          Name: r.name,
          Distance_m: r.distanceM,
          Direction: `${r.direction} of ${summary.p1Name}`,
          Zone: r.zone,
          Northing_Y: Number(r.northing.toFixed(4)),
          Easting_X: Number(r.easting.toFixed(4)),
          Latitude: Number(r.lat.toFixed(7)),
          Longitude: Number(r.lng.toFixed(7)),
          LSD: r.lsd,
        }));
        setResultTitle('Line_Point_Projections');
        setResultCols(Object.keys(rows[0]));
        setResultRows(rows);
        setResultSummary(
          `Point "${summary.p2Name}" is ${summary.gcDistM.toFixed(2)} m ${summary.compass} of "${summary.p1Name}" (Zone ${summary.zone}). Projected ${rows.length} features.`
        );
      } else if (activeTool === 'bulkProj') {
        const parsed = bulkInput
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
          .map((l, idx) => {
            const cols = l.split(/[\t,;]/).map((c) => c.trim());
            const id = cols[0] || String(idx + 1);
            const lat = cols[1] !== '' && cols[1] !== undefined ? Number(cols[1]) : NaN;
            const lng = cols[2] !== '' && cols[2] !== undefined ? Number(cols[2]) : NaN;
            const chainage = Number(cols[3]);
            return {
              id,
              lat: Number.isFinite(lat) ? lat : undefined,
              lng: Number.isFinite(lng) ? lng : undefined,
              chainage,
            };
          })
          .filter((r) => Number.isFinite(r.chainage));
        if (parsed.length < 2) throw new Error('Enter rows as: ID, Latitude (or blank), Longitude (or blank), Chainage');
        const out = computeBulkChainageProjections(parsed);
        const projectedCount = out.filter((r) => r.status === 'Projected').length;
        const rows = out.map((r) => ({
          Name: r.id,
          Chainage: r.chainage,
          Status: r.status,
          Zone: r.zone ?? '',
          Latitude: r.lat !== undefined ? Number(r.lat.toFixed(7)) : '',
          Longitude: r.lng !== undefined ? Number(r.lng.toFixed(7)) : '',
          Northing_Y: r.northing !== undefined ? Number(r.northing.toFixed(3)) : '',
          Easting_X: r.easting !== undefined ? Number(r.easting.toFixed(3)) : '',
          Direction: r.direction ?? '',
          LSD: r.lsd,
        }));
        setResultTitle('Bulk_Chainage_Projections');
        setResultCols(Object.keys(rows[0]));
        setResultRows(rows);
        setResultSummary(
          `Interpolated ${projectedCount} missing GPS rows across ${rows.length} total chainage records.`
        );
      } else if (activeTool === 'sun') {
        const parsed = parseLines(sunInput)
          .map((c) => ({
            place: c[0] || 'Site',
            lat: Number(c[1]),
            lng: Number(c[2]),
            tz: Number(c[3] ?? 0),
            dlst: String(c[4] ?? '0') === '1' || String(c[4]).toLowerCase() === 'true',
          }))
          .filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lng));
        if (parsed.length === 0) throw new Error('Enter rows as: Place, Lat, Lon, UTC_Offset, DLST(1/0)');
        const rows = parsed.map((r) => {
          const res = calculateSunriseSunset(sunDate, r.place, r.lat, r.lng, r.tz, r.dlst);
          return {
            Place: res.place,
            Date: res.date,
            Latitude: res.lat,
            Longitude: res.lng,
            UTC_Offset: res.tzOffset,
            DLST: res.dlst ? 'Yes' : 'No',
            Sunrise_Local: res.sunriseLocal,
            Sunset_Local: res.sunsetLocal,
            Sunrise_UTC: res.sunriseUtc,
            Sunset_UTC: res.sunsetUtc,
            Daylight: res.daylightHours,
          };
        });
        setResultTitle(`Sunrise_Sunset_${sunDate}`);
        setResultCols(Object.keys(rows[0]));
        setResultRows(rows);
        setResultSummary(`Calculated NOAA sunrise & sunset for ${rows.length} locations on ${sunDate}.`);
      } else if (activeTool === 'error') {
        const parsed = parseLines(errorInput)
          .map((c) => ({ lat: Number(c[0]), lng: Number(c[1]) }))
          .filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lng));
        if (parsed.length === 0) throw new Error('Enter at least one "Latitude, Longitude" row.');
        const out = computeUtmErrorCheck(parsed);
        const maxErr = Math.max(...out.map((r) => r.errorMeters));
        const rows = out.map((r) => ({
          Point: r.index,
          Orig_Lat: Number(r.origLat.toFixed(8)),
          Orig_Lon: Number(r.origLng.toFixed(8)),
          Zone: r.zone,
          Easting_X: Number(r.easting.toFixed(4)),
          Northing_Y: Number(r.northing.toFixed(4)),
          Back_Lat: Number(r.backLat.toFixed(8)),
          Back_Lon: Number(r.backLng.toFixed(8)),
          Error_mm: Number((r.errorMeters * 1000).toFixed(4)),
        }));
        setResultTitle('UTM_RoundTrip_Error');
        setResultCols(Object.keys(rows[0]));
        setResultRows(rows);
        setResultSummary(
          `Audited ${rows.length} points — max round-trip precision error: ${(maxErr * 1000).toFixed(4)} mm.`
        );
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Calculation failed.');
    }
  };

  const handleExportCsv = () => {
    if (resultRows.length === 0) return;
    const csv = [
      resultCols.join(','),
      ...resultRows.map((r) =>
        resultCols.map((c) => `"${String(r[c] ?? '').replace(/"/g, '""')}"`).join(',')
      ),
    ].join('\r\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${resultTitle}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleExportXlsx = () => {
    if (resultRows.length === 0) return;
    const ws = XLSX.utils.json_to_sheet(resultRows, { header: resultCols });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, resultTitle.slice(0, 31));
    XLSX.writeFile(wb, `${resultTitle}.xlsx`);
  };

  const handlePlotOnMap = () => {
    const geoFeatures = resultRows
      .filter((r) => Number.isFinite(Number(r.Latitude)) && Number.isFinite(Number(r.Longitude)) && r.Latitude !== '' && r.Longitude !== '')
      .map((r, idx) => ({
        type: 'Feature' as const,
        geometry: {
          type: 'Point' as const,
          coordinates: [Number(r.Longitude), Number(r.Latitude)],
        },
        properties: {
          Name: String(r.Name || r.Place || `PT-${idx + 1}`),
          ...r,
        },
      }));
    if (geoFeatures.length === 0) return;
    const fc = { type: 'FeatureCollection' as const, features: geoFeatures };
    const ds: ParsedDataset = {
      id: `survey-${Date.now()}`,
      name: resultTitle,
      sourceFormat: 'Survey Tools',
      dataType: 'vector',
      detectedCrs: 'EPSG:4326',
      geojson: fc,
      featureCount: geoFeatures.length,
      geometryTypes: ['Point'],
      columns: resultCols,
      bbox: computeBbox(fc),
      warnings: [],
    };
    onSendToMap(ds);
  };

  const activeMeta = TOOL_TABS.find((t) => t.id === activeTool)!;
  const canPlot = resultRows.some(
    (r) => r.Latitude !== '' && r.Longitude !== '' && Number.isFinite(Number(r.Latitude)) && Number.isFinite(Number(r.Longitude))
  );

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="rounded-2xl bg-gradient-to-r from-slate-900 via-sky-950 to-teal-900 text-white p-6 shadow-lg">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-amber-400/20 text-amber-300 border border-amber-400/30">
              <Layers className="w-3.5 h-3.5" />
              Coordinate King · WGS-84 Survey &amp; Pipeline Suite
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight">
              Survey &amp; Geodesy Calculators
            </h1>
            <p className="text-xs sm:text-sm text-sky-200 max-w-2xl">
              Batch UTM conversions, Great-Circle chainage, DMS ↔ Decimal Degrees, Line &amp; Bulk Chainage projections, Sunrise/Sunset, and UTM accuracy audits — paste directly from Excel, export clean spreadsheets, or plot on the Map.
            </p>
          </div>
          <div className="rounded-xl bg-white/10 border border-white/15 px-4 py-2.5 text-xs space-y-0.5">
            <div className="text-sky-200 font-medium">Credit Pricing</div>
            <div className="font-mono font-bold text-amber-300">
              0.25 cr (≤25 rows) · 0.50 cr (≤150) · 0.85 cr (≤500)
            </div>
          </div>
        </div>
      </div>

      {/* Tool Selector Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
        {TOOL_TABS.map((t) => {
          const Icon = t.icon;
          const active = activeTool === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setActiveTool(t.id);
                setErrorMsg(null);
              }}
              className={`p-2.5 rounded-xl border text-left transition flex flex-col gap-1.5 ${
                active
                  ? 'bg-slate-900 border-slate-900 text-white shadow-md'
                  : 'bg-white border-slate-200 text-slate-700 hover:border-sky-300 hover:bg-sky-50/40'
              }`}
            >
              <Icon className={`w-4 h-4 ${active ? 'text-amber-300' : 'text-sky-600'}`} />
              <span className="text-[11px] font-bold leading-tight">{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Active Calculator Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Input Card */}
        <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 shadow-xs p-5 space-y-4">
          <div>
            <h2 className="font-bold text-slate-900 text-sm">{activeMeta.label}</h2>
            <p className="text-xs text-slate-500 mt-0.5">{activeMeta.desc}</p>
          </div>

          {activeTool === 'toUtm' && (
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                Paste Latitude, Longitude (optional Name) — one per line
              </label>
              <textarea
                rows={8}
                value={toUtmInput}
                onChange={(e) => setToUtmInput(e.target.value)}
                className="w-full rounded-xl border border-slate-200 p-3 text-xs font-mono focus:outline-none focus:border-sky-500"
              />
            </div>
          )}

          {activeTool === 'fromUtm' && (
            <div className="space-y-3">
              <div className="flex items-center gap-3 text-xs">
                <span className="font-semibold text-slate-700">Hemisphere:</span>
                <label className="flex items-center gap-1 cursor-pointer">
                  <input
                    type="radio"
                    checked={fromUtmHemi === 'N'}
                    onChange={() => setFromUtmHemi('N')}
                  />
                  Northern (N)
                </label>
                <label className="flex items-center gap-1 cursor-pointer">
                  <input
                    type="radio"
                    checked={fromUtmHemi === 'S'}
                    onChange={() => setFromUtmHemi('S')}
                  />
                  Southern (S)
                </label>
              </div>
              <label className="block text-xs font-semibold text-slate-700">
                Paste Zone, Northing (Y), Easting (X), Optional Label
              </label>
              <textarea
                rows={7}
                value={fromUtmInput}
                onChange={(e) => setFromUtmInput(e.target.value)}
                className="w-full rounded-xl border border-slate-200 p-3 text-xs font-mono focus:outline-none focus:border-sky-500"
              />
            </div>
          )}

          {activeTool === 'grCircle' && (
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                Paste Ordered Latitude, Longitude Points (tab or comma separated)
              </label>
              <textarea
                rows={8}
                value={grCircleInput}
                onChange={(e) => setGrCircleInput(e.target.value)}
                className="w-full rounded-xl border border-slate-200 p-3 text-xs font-mono focus:outline-none focus:border-sky-500"
              />
            </div>
          )}

          {activeTool === 'dmsDd' && (
            <div className="space-y-3">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setDmsMode('dmsToDd')}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-semibold border ${
                    dmsMode === 'dmsToDd'
                      ? 'bg-sky-600 text-white border-sky-600'
                      : 'bg-slate-50 text-slate-700 border-slate-200'
                  }`}
                >
                  DMS → Decimal Degrees
                </button>
                <button
                  type="button"
                  onClick={() => setDmsMode('ddToDms')}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-semibold border ${
                    dmsMode === 'ddToDms'
                      ? 'bg-sky-600 text-white border-sky-600'
                      : 'bg-slate-50 text-slate-700 border-slate-200'
                  }`}
                >
                  Decimal Degrees → DMS
                </button>
              </div>
              {dmsMode === 'dmsToDd' ? (
                <>
                  <label className="block text-xs font-semibold text-slate-700">
                    LatDeg, LatMin, LatSec, LonDeg, LonMin, LonSec, Name
                  </label>
                  <textarea
                    rows={7}
                    value={dmsInput}
                    onChange={(e) => setDmsInput(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 p-3 text-xs font-mono focus:outline-none focus:border-sky-500"
                  />
                </>
              ) : (
                <>
                  <label className="block text-xs font-semibold text-slate-700">
                    Latitude, Longitude (optional Name)
                  </label>
                  <textarea
                    rows={7}
                    value={ddInput}
                    onChange={(e) => setDdInput(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 p-3 text-xs font-mono focus:outline-none focus:border-sky-500"
                  />
                </>
              )}
            </div>
          )}

          {activeTool === 'projections' && (
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[10px] font-semibold text-slate-500 mb-1">Start Name</label>
                  <input value={p1Name} onChange={(e) => setP1Name(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2 py-1.5" />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-slate-500 mb-1">Start Lat</label>
                  <input value={p1Lat} onChange={(e) => setP1Lat(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2 py-1.5 font-mono" />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-slate-500 mb-1">Start Lon</label>
                  <input value={p1Lng} onChange={(e) => setP1Lng(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2 py-1.5 font-mono" />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[10px] font-semibold text-slate-500 mb-1">Ref 2 Name</label>
                  <input value={p2Name} onChange={(e) => setP2Name(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2 py-1.5" />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-slate-500 mb-1">Ref 2 Lat</label>
                  <input value={p2Lat} onChange={(e) => setP2Lat(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2 py-1.5 font-mono" />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-slate-500 mb-1">Ref 2 Lon</label>
                  <input value={p2Lng} onChange={(e) => setP2Lng(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2 py-1.5 font-mono" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Features to Project: Name, Distance from {p1Name} (m, positive or negative)
                </label>
                <textarea
                  rows={5}
                  value={projOffsetsInput}
                  onChange={(e) => setProjOffsetsInput(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 p-2.5 text-xs font-mono focus:outline-none focus:border-sky-500"
                />
              </div>
            </div>
          )}

          {activeTool === 'bulkProj' && (
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                ID, Latitude (blank if missing), Longitude (blank if missing), Chainage
              </label>
              <textarea
                rows={8}
                value={bulkInput}
                onChange={(e) => setBulkInput(e.target.value)}
                className="w-full rounded-xl border border-slate-200 p-3 text-xs font-mono focus:outline-none focus:border-sky-500"
              />
            </div>
          )}

          {activeTool === 'sun' && (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Date</label>
                <input
                  type="date"
                  value={sunDate}
                  onChange={(e) => setSunDate(e.target.value)}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Place, Latitude, Longitude, UTC Offset (e.g. -7), Daylight Saving (1=Yes, 0=No)
                </label>
                <textarea
                  rows={6}
                  value={sunInput}
                  onChange={(e) => setSunInput(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 p-3 text-xs font-mono focus:outline-none focus:border-sky-500"
                />
              </div>
            </div>
          )}

          {activeTool === 'error' && (
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                Paste Latitude, Longitude points to audit round-trip UTM precision
              </label>
              <textarea
                rows={8}
                value={errorInput}
                onChange={(e) => setErrorInput(e.target.value)}
                className="w-full rounded-xl border border-slate-200 p-3 text-xs font-mono focus:outline-none focus:border-sky-500"
              />
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700">
              {errorMsg}
            </div>
          )}

          <button
            type="button"
            onClick={handleCalculate}
            className="w-full py-2.5 rounded-xl bg-gradient-to-r from-sky-600 to-teal-600 hover:from-sky-500 hover:to-teal-500 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-sm transition"
          >
            <Coins className="w-4 h-4 text-amber-300" />
            Calculate {activeMeta.label} ({currentCost.toFixed(2)} cr)
          </button>
        </div>

        {/* Right: Results Table & Actions */}
        <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold text-slate-900">
                Calculated Output ({resultRows.length} rows)
              </h3>
              {resultSummary && (
                <p className="text-[11px] text-teal-700 font-medium mt-0.5">{resultSummary}</p>
              )}
            </div>
            {resultRows.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {canPlot && (
                  <button
                    type="button"
                    onClick={handlePlotOnMap}
                    className="px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1"
                  >
                    <MapIcon className="w-3.5 h-3.5" />
                    Show on Map
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  CSV
                </button>
                <button
                  type="button"
                  onClick={handleExportXlsx}
                  className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Excel (.xlsx)
                </button>
              </div>
            )}
          </div>

          {resultRows.length === 0 ? (
            <div className="p-12 text-center text-xs text-slate-400">
              Select a calculator on the left, paste your coordinates from Excel or CSV, and click <strong>Calculate</strong> to generate results.
            </div>
          ) : (
            <div className="overflow-auto max-h-[460px]">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider sticky top-0 z-10 border-b border-slate-200">
                  <tr>
                    {resultCols.map((col) => (
                      <th key={col} className="px-3 py-2 font-semibold whitespace-nowrap">
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono">
                  {resultRows.map((row, idx) => (
                    <tr key={idx} className="hover:bg-sky-50/40">
                      {resultCols.map((col) => (
                        <td key={col} className="px-3 py-1.5 text-slate-800 whitespace-nowrap">
                          {String(row[col] ?? '')}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
