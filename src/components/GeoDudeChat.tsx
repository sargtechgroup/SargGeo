import { useEffect, useRef, useState } from 'react';
import {
  X,
  Send,
  Paperclip,
  Download,
  Map as MapIcon,
  Compass,
  FileSpreadsheet,
  ArrowRight,
} from 'lucide-react';
import {
  parseUploadedFiles,
  convertDataset,
  type ParsedDataset,
} from '../engine/geoConverter.ts';
import { lookupLsdExact, reverseLsdExact } from '../engine/lsdConverter.ts';
import { latLonToUtm, utmToLatLon } from '../engine/coordinateKing.ts';
import { estimateConversionCost, LSD_MAP_LOOKUP_COST, PRICING_TIERS } from '../engine/credits.ts';
import { useCredits } from '../context/CreditsContext.tsx';

interface GeoDudeChatProps {
  onNavigateTab: (tab: string) => void;
  onOpenPricing: () => void;
  onAddDatasetToMap: (ds: ParsedDataset) => void;
  onLocatePointOnMap: (lat: number, lng: number, label: string, lsd?: string) => void;
  externalOpen?: boolean;
  onExternalOpenChange?: (open: boolean) => void;
  sidebarCollapsed?: boolean;
}

interface ChatMessage {
  id: string;
  sender: 'dude' | 'user';
  text: string;
  details?: { label: string; value: string }[];
  quickFormats?: { formatId: string; label: string; cost: number; dataset: ParsedDataset }[];
  paidAction?: {
    label: string;
    cost: number;
    description: string;
    unlocked?: boolean;
    onUnlock: () => Promise<void>;
  };
  download?: { url: string; fileName: string; format: string };
  locate?: { lat: number; lng: number; label: string; lsd?: string };
  navAction?: { label: string; tab?: string; openPricing?: boolean };
  datasetToMap?: ParsedDataset;
}

const TARGET_FORMAT_ALIASES: Record<string, { id: string; label: string }> = {
  geojson: { id: 'geojson', label: 'GeoJSON' },
  json: { id: 'geojson', label: 'GeoJSON' },
  kml: { id: 'kml', label: 'KML' },
  kmz: { id: 'kmz', label: 'KMZ' },
  gpx: { id: 'gpx', label: 'GPX' },
  csv: { id: 'csv', label: 'Clean CSV' },
  xlsx: { id: 'xlsx', label: 'Excel (.xlsx)' },
  excel: { id: 'xlsx', label: 'Excel (.xlsx)' },
  dxf: { id: 'dxf', label: 'AutoCAD DXF' },
  cad: { id: 'dxf', label: 'AutoCAD DXF' },
  wkt: { id: 'wkt', label: 'WKT' },
};

function formatDms(deg: number, isLat: boolean): string {
  const dir = isLat ? (deg >= 0 ? 'N' : 'S') : deg >= 0 ? 'E' : 'W';
  const abs = Math.abs(deg);
  const d = Math.floor(abs);
  const mF = (abs - d) * 60;
  const m = Math.floor(mF);
  const s = (mF - m) * 60;
  return `${d}° ${String(m).padStart(2, '0')}' ${s.toFixed(2).padStart(5, '0')}" ${dir}`;
}

function parseDmsPair(input: string): { lat: number; lng: number } | null {
  const rx = /(\d{1,3})\s*[°d]\s*(\d{1,2})\s*['m]\s*(\d{1,2}(?:\.\d+)?)\s*["s]?\s*([NSEW])/gi;
  const matches = Array.from(input.matchAll(rx));
  if (matches.length < 2) return null;
  let lat: number | null = null;
  let lng: number | null = null;
  for (const m of matches) {
    const val = Number(m[1]) + Number(m[2]) / 60 + Number(m[3]) / 3600;
    const dir = m[4].toUpperCase();
    if (dir === 'N' || dir === 'S') lat = dir === 'S' ? -val : val;
    if (dir === 'E' || dir === 'W') lng = dir === 'W' ? -val : val;
  }
  if (lat !== null && lng !== null) return { lat, lng };
  return null;
}

function tryUnitConversion(input: string): { label: string; value: string }[] | null {
  const m = input.match(
    /(-?\d+(?:\.\d+)?)\s*(km|kilometers?|mi|miles?|m|meters?|ft|feet|ac|acres?|ha|hectares?|sq\s*km|km2|kn|knots?|km\/h|kmh|mph)\s*(?:to|in|->|into)\s*(km|kilometers?|mi|miles?|m|meters?|ft|feet|ac|acres?|ha|hectares?|sq\s*km|km2|kn|knots?|km\/h|kmh|mph)/i
  );
  if (!m) return null;
  const val = Number(m[1]);
  const from = m[2].toLowerCase().replace(/\s+/g, '');
  const to = m[3].toLowerCase().replace(/\s+/g, '');

  const normLen = (u: string): number | null => {
    if (u === 'm' || u.startsWith('meter')) return 1;
    if (u === 'km' || u.startsWith('kilometer')) return 1000;
    if (u === 'mi' || u.startsWith('mile')) return 1609.344;
    if (u === 'ft' || u === 'feet') return 0.3048;
    return null;
  };
  const normArea = (u: string): number | null => {
    if (u === 'ha' || u.startsWith('hectare')) return 10000;
    if (u === 'ac' || u.startsWith('acre')) return 4046.8564224;
    if (u === 'sqkm' || u === 'km2') return 1_000_000;
    return null;
  };
  const normSpeed = (u: string): number | null => {
    if (u === 'km/h' || u === 'kmh') return 1;
    if (u === 'mph') return 1.609344;
    if (u === 'kn' || u.startsWith('knot')) return 1.852;
    return null;
  };

  const l1 = normLen(from);
  const l2 = normLen(to);
  if (l1 && l2) {
    const out = (val * l1) / l2;
    return [{ label: `${val} ${m[2]} → ${m[3]}`, value: `${out.toFixed(4)} ${m[3]}` }];
  }
  const a1 = normArea(from);
  const a2 = normArea(to);
  if (a1 && a2) {
    const out = (val * a1) / a2;
    return [{ label: `${val} ${m[2]} → ${m[3]}`, value: `${out.toFixed(4)} ${m[3]}` }];
  }
  const s1 = normSpeed(from);
  const s2 = normSpeed(to);
  if (s1 && s2) {
    const out = (val * s1) / s2;
    return [{ label: `${val} ${m[2]} → ${m[3]}`, value: `${out.toFixed(2)} ${m[3]}` }];
  }
  return null;
}

export function GeoDudeChat({
  onNavigateTab,
  onOpenPricing,
  onAddDatasetToMap,
  onLocatePointOnMap,
  externalOpen,
  onExternalOpenChange,
  sidebarCollapsed = false,
}: GeoDudeChatProps) {
  const { account, spendCredits } = useCredits();
  const [internalOpen, setInternalOpen] = useState(false);
  const open = externalOpen !== undefined ? externalOpen : internalOpen;
  const setOpen = (v: boolean) => {
    setInternalOpen(v);
    onExternalOpenChange?.(v);
  };
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [stagedDataset, setStagedDataset] = useState<ParsedDataset | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      sender: 'dude',
      text: "Hey, I'm GEO Dude! Ask me anything about My GeoCenter — features, pricing, credits, formats, live overlays — or convert LSD, GPS, UTM, DMS, units, or GIS files right here in chat.",
    },
  ]);

  useEffect(() => {
    if (open) {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, open]);

  const pushMsg = (msg: Omit<ChatMessage, 'id'>) => {
    setMessages((prev) => [
      ...prev,
      { ...msg, id: `m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` },
    ]);
  };

  const runFileConversionInChat = async (ds: ParsedDataset, targetFormat: string, targetLabel: string) => {
    const cost = estimateConversionCost({
      sourceFormat: ds.sourceFormat,
      targetFormat,
      dataType: ds.dataType,
      sizeBytes: ds.sizeBytes ?? 12000,
      reprojecting: false,
    });
    const ok = await spendCredits(cost, `GEO Dude Convert: ${ds.name} → ${targetLabel}`);
    if (!ok) {
      pushMsg({
        sender: 'dude',
        text: `You need ${cost.toFixed(2)} credits to convert "${ds.name}" to ${targetLabel}. Your balance is ${account.balance.toFixed(2)} cr.`,
        navAction: { label: 'View Plans & Credits', openPricing: true },
      });
      return;
    }

    setBusy(true);
    try {
      const res = await convertDataset(ds, {
        targetFormat,
        sourceCrs: ds.detectedCrs || 'EPSG:4326',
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
      pushMsg({
        sender: 'dude',
        text: `Converted "${ds.name}" (${ds.featureCount} features) to ${targetLabel} (${cost.toFixed(2)} cr). Ready to download or plot on the map!`,
        download: { url, fileName: res.fileName, format: targetLabel },
        datasetToMap: ds.dataType === 'vector' ? ds : undefined,
      });
    } catch (err) {
      pushMsg({
        sender: 'dude',
        text: `Conversion failed: ${err instanceof Error ? err.message : 'Unsupported file structure.'}`,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleAttachFile = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setBusy(true);
    try {
      const parsed = await parseUploadedFiles(Array.from(files));
      const ds = parsed[0];
      if (!ds) {
        pushMsg({ sender: 'dude', text: 'Could not read that file. Try GeoJSON, KML, KMZ, GPX, CSV, DXF, Shapefile ZIP, or Excel.' });
        return;
      }
      setStagedDataset(ds);
      pushMsg({
        sender: 'user',
        text: `Uploaded: ${ds.name} (${ds.sourceFormat}, ${ds.featureCount} features)`,
      });
      const formatList = [
        { formatId: 'kmz', label: 'KMZ' },
        { formatId: 'kml', label: 'KML' },
        { formatId: 'csv', label: 'Clean CSV' },
        { formatId: 'xlsx', label: 'Excel' },
        { formatId: 'gpx', label: 'GPX' },
        { formatId: 'geojson', label: 'GeoJSON' },
        { formatId: 'dxf', label: 'DXF' },
      ].map((f) => ({
        ...f,
        cost: estimateConversionCost({
          sourceFormat: ds.sourceFormat,
          targetFormat: f.formatId,
          dataType: ds.dataType,
          sizeBytes: ds.sizeBytes ?? 12000,
          reprojecting: false,
        }),
        dataset: ds,
      }));
      pushMsg({
        sender: 'dude',
        text: `Got "${ds.name}" (${ds.sourceFormat} · ${ds.featureCount} features · ${ds.detectedCrs}). Paid conversion — pick a format below to pay & convert:`,
        quickFormats: formatList,
        datasetToMap: ds.dataType === 'vector' ? ds : undefined,
      });
    } catch (err) {
      pushMsg({
        sender: 'dude',
        text: `Error reading file: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setBusy(false);
    }
  };

  const answerQuery = async (rawText: string) => {
    const q = rawText.trim();
    if (!q) return;
    const lower = q.toLowerCase();

    // 1. Check if user wants to convert the staged file
    if (stagedDataset && /\b(convert|export|make|turn|save|to)\b/i.test(lower)) {
      for (const [alias, fmt] of Object.entries(TARGET_FORMAT_ALIASES)) {
        if (new RegExp(`\\b${alias}\\b`, 'i').test(lower)) {
          await runFileConversionInChat(stagedDataset, fmt.id, fmt.label);
          return;
        }
      }
    }

    // 2. Unit conversion (paid button — 0.25 cr)
    const unitRes = tryUnitConversion(q);
    if (unitRes) {
      const msgId = `m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setMessages((prev) => [
        ...prev,
        {
          id: msgId,
          sender: 'dude',
          text: `Ready to run unit conversion ("${q}"). This is a paid conversion (${LSD_MAP_LOOKUP_COST.toFixed(2)} cr):`,
          paidAction: {
            label: `Convert (${LSD_MAP_LOOKUP_COST.toFixed(2)} cr)`,
            cost: LSD_MAP_LOOKUP_COST,
            description: `GEO Dude Unit Conversion: ${q}`,
            onUnlock: async () => {
              const ok = await spendCredits(LSD_MAP_LOOKUP_COST, `GEO Dude Unit Conversion: ${q}`);
              if (!ok) return;
              setMessages((cur) =>
                cur.map((item) =>
                  item.id === msgId
                    ? {
                        ...item,
                        text: `Unit conversion complete (${LSD_MAP_LOOKUP_COST.toFixed(2)} cr):`,
                        details: unitRes,
                        paidAction: undefined,
                      }
                    : item
                )
              );
            },
          },
        },
      ]);
      return;
    }

    // 3. DMS coordinates -> Decimal Degrees, UTM & LSD (paid 0.25 cr)
    const dms = parseDmsPair(q);
    if (dms) {
      const msgId = `m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setMessages((prev) => [
        ...prev,
        {
          id: msgId,
          sender: 'dude',
          text: `Detected DMS coordinates. Paid conversion (${LSD_MAP_LOOKUP_COST.toFixed(2)} cr) to WGS 84 Decimal Degrees, UTM Northing/Easting & Canadian LSD:`,
          paidAction: {
            label: `Convert & Unlock (${LSD_MAP_LOOKUP_COST.toFixed(2)} cr)`,
            cost: LSD_MAP_LOOKUP_COST,
            description: `GEO Dude DMS Conversion`,
            onUnlock: async () => {
              const ok = await spendCredits(LSD_MAP_LOOKUP_COST, `GEO Dude DMS Conversion`);
              if (!ok) return;
              const utm = latLonToUtm(dms.lat, dms.lng);
              const rev = await reverseLsdExact(dms.lat, dms.lng);
              setMessages((cur) =>
                cur.map((item) =>
                  item.id === msgId
                    ? {
                        ...item,
                        text: `Converted DMS to WGS 84, UTM & LSD (${LSD_MAP_LOOKUP_COST.toFixed(2)} cr):`,
                        details: [
                          { label: 'Latitude / Longitude', value: `${dms.lat.toFixed(6)}, ${dms.lng.toFixed(6)}` },
                          { label: 'UTM Zone', value: `Zone ${utm.zone}${utm.band} (${utm.hemisphere})` },
                          { label: 'UTM Northing', value: `${utm.northing.toFixed(2)} m` },
                          { label: 'UTM Easting', value: `${utm.easting.toFixed(2)} m` },
                          { label: 'ATS / DLS LSD', value: rev?.parsed.normalized || utm.lsd || 'Outside Western Canada' },
                        ],
                        locate: {
                          lat: dms.lat,
                          lng: dms.lng,
                          label: rev?.parsed.normalized || `${dms.lat.toFixed(4)}, ${dms.lng.toFixed(4)}`,
                          lsd: rev?.parsed.normalized,
                        },
                        paidAction: undefined,
                      }
                    : item
                )
              );
            },
          },
        },
      ]);
      return;
    }

    // 4. UTM -> Lat/Lon, DMS & LSD (paid 0.25 cr)
    const utmMatch = q.match(
      /(?:utm|zone)\s*(\d{1,2})\s*([NS])?[,;\s]+(?:e(?:asting)?[:=\s]*)?(\d{5,7}(?:\.\d+)?)[,;\s]+(?:n(?:orthing)?[:=\s]*)?(\d{6,8}(?:\.\d+)?)/i
    );
    if (utmMatch) {
      const zone = Number(utmMatch[1]);
      const hemi = (utmMatch[2]?.toUpperCase() === 'S' ? 'S' : 'N') as 'N' | 'S';
      const easting = Number(utmMatch[3]);
      const northing = Number(utmMatch[4]);
      const msgId = `m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setMessages((prev) => [
        ...prev,
        {
          id: msgId,
          sender: 'dude',
          text: `Detected UTM Zone ${zone}${hemi} (E ${easting}, N ${northing}). Paid conversion (${LSD_MAP_LOOKUP_COST.toFixed(2)} cr) to WGS 84 GPS, DMS & LSD:`,
          paidAction: {
            label: `Convert UTM (${LSD_MAP_LOOKUP_COST.toFixed(2)} cr)`,
            cost: LSD_MAP_LOOKUP_COST,
            description: `GEO Dude UTM → GPS (Zone ${zone}${hemi})`,
            onUnlock: async () => {
              const ok = await spendCredits(
                LSD_MAP_LOOKUP_COST,
                `GEO Dude UTM → GPS (Zone ${zone}${hemi})`
              );
              if (!ok) return;
              const res = utmToLatLon(easting, northing, zone, hemi);
              const rev = await reverseLsdExact(res.lat, res.lng);
              setMessages((cur) =>
                cur.map((item) =>
                  item.id === msgId
                    ? {
                        ...item,
                        text: `Converted UTM Zone ${zone}${hemi} (${LSD_MAP_LOOKUP_COST.toFixed(2)} cr):`,
                        details: [
                          { label: 'Latitude', value: `${res.lat.toFixed(6)}° (${formatDms(res.lat, true)})` },
                          { label: 'Longitude', value: `${res.lng.toFixed(6)}° (${formatDms(res.lng, false)})` },
                          { label: 'ATS / DLS LSD', value: rev?.parsed.normalized || res.lsd || 'Outside Western Canada' },
                        ],
                        locate: {
                          lat: res.lat,
                          lng: res.lng,
                          label: rev?.parsed.normalized || `UTM ${zone}${hemi}`,
                          lsd: rev?.parsed.normalized,
                        },
                        paidAction: undefined,
                      }
                    : item
                )
              );
            },
          },
        },
      ]);
      return;
    }

    // 5. Canadian LSD / Quarter-Section -> GPS & UTM (paid 0.25 cr)
    const lsdMatch = q.match(
      /\b((?:1[0-6]|[1-9]|NE|NW|SE|SW)\s*[-/]\s*(?:3[0-6]|[12]?\d)\s*[-/]\s*(?:12[0-6]|1[01]\d|[1-9]?\d)\s*[-/]\s*(?:3[0-4]|[12]?\d)\s*[-/]\s*[WE][1-6])\b/i
    );
    if (lsdMatch) {
      const lsdStr = lsdMatch[1].toUpperCase();
      const msgId = `m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setMessages((prev) => [
        ...prev,
        {
          id: msgId,
          sender: 'dude',
          text: `Detected LSD ${lsdStr}. Paid conversion (${LSD_MAP_LOOKUP_COST.toFixed(2)} cr) to official ATS/DLS GPS, DMS & UTM Northing/Easting:`,
          paidAction: {
            label: `Convert LSD (${LSD_MAP_LOOKUP_COST.toFixed(2)} cr)`,
            cost: LSD_MAP_LOOKUP_COST,
            description: `GEO Dude LSD Lookup (${lsdStr})`,
            onUnlock: async () => {
              const res = await lookupLsdExact(lsdStr);
              if (!res) {
                setMessages((cur) =>
                  cur.map((item) =>
                    item.id === msgId
                      ? { ...item, text: `Could not locate LSD "${lsdStr}" (0 cr charged).`, paidAction: undefined }
                      : item
                  )
                );
                return;
              }
              const ok = await spendCredits(
                LSD_MAP_LOOKUP_COST,
                `GEO Dude LSD Lookup (${res.parsed.normalized})`
              );
              if (!ok) return;
              const lat = res.center.lat;
              const lng = res.center.lng;
              const utm = latLonToUtm(lat, lng);
              setMessages((cur) =>
                cur.map((item) =>
                  item.id === msgId
                    ? {
                        ...item,
                        text: `Converted ${res.parsed.normalized} (${res.source || 'ATS/DLS'} · ${LSD_MAP_LOOKUP_COST.toFixed(2)} cr):`,
                        details: [
                          { label: 'Latitude', value: `${lat.toFixed(6)}° (${formatDms(lat, true)})` },
                          { label: 'Longitude', value: `${lng.toFixed(6)}° (${formatDms(lng, false)})` },
                          { label: 'UTM Northing', value: `${utm.northing.toFixed(2)} m` },
                          { label: 'UTM Easting', value: `${utm.easting.toFixed(2)} m` },
                          { label: 'UTM Zone', value: `Zone ${utm.zone}${utm.band}` },
                        ],
                        locate: {
                          lat,
                          lng,
                          label: res.parsed.normalized,
                          lsd: res.parsed.normalized,
                        },
                        paidAction: undefined,
                      }
                    : item
                )
              );
            },
          },
        },
      ]);
      return;
    }

    // 6. Decimal GPS Lat, Lon -> LSD, UTM & DMS (paid 0.25 cr)
    const gpsMatch = q.match(/(-?\d{1,2}\.\d{2,})\s*[,;\s]\s*(-?\d{1,3}\.\d{2,})/);
    if (gpsMatch) {
      const lat = Number(gpsMatch[1]);
      const lng = Number(gpsMatch[2]);
      if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
        const msgId = `m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        setMessages((prev) => [
          ...prev,
          {
            id: msgId,
            sender: 'dude',
            text: `Detected GPS (${lat.toFixed(5)}, ${lng.toFixed(5)}). Paid conversion (${LSD_MAP_LOOKUP_COST.toFixed(2)} cr) to DMS, UTM Northing/Easting & Canadian LSD:`,
            paidAction: {
              label: `Convert GPS (${LSD_MAP_LOOKUP_COST.toFixed(2)} cr)`,
              cost: LSD_MAP_LOOKUP_COST,
              description: `GEO Dude GPS → UTM/LSD (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
              onUnlock: async () => {
                const ok = await spendCredits(
                  LSD_MAP_LOOKUP_COST,
                  `GEO Dude GPS → UTM/LSD (${lat.toFixed(4)}, ${lng.toFixed(4)})`
                );
                if (!ok) return;
                const utm = latLonToUtm(lat, lng);
                const rev = await reverseLsdExact(lat, lng);
                setMessages((cur) =>
                  cur.map((item) =>
                    item.id === msgId
                      ? {
                          ...item,
                          text: `Converted GPS ${lat.toFixed(6)}, ${lng.toFixed(6)} (${LSD_MAP_LOOKUP_COST.toFixed(2)} cr):`,
                          details: [
                            { label: 'DMS', value: `${formatDms(lat, true)}, ${formatDms(lng, false)}` },
                            { label: 'UTM Northing', value: `${utm.northing.toFixed(2)} m` },
                            { label: 'UTM Easting', value: `${utm.easting.toFixed(2)} m` },
                            { label: 'UTM Zone', value: `Zone ${utm.zone}${utm.band} (${utm.hemisphere})` },
                            { label: 'ATS / DLS LSD', value: rev?.parsed.normalized || utm.lsd || 'Outside Western Canada' },
                          ],
                          locate: {
                            lat,
                            lng,
                            label: rev?.parsed.normalized || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
                            lsd: rev?.parsed.normalized,
                          },
                          paidAction: undefined,
                        }
                      : item
                  )
                );
              },
            },
          },
        ]);
        return;
      }
    }

    // 7. Site Facts Knowledge Base (100% factual about My GeoCenter)
    if (/\b(price|pricing|plan|plans|cost|credit|credits|monthly|yearly|billing|pay|subscription)\b/i.test(lower)) {
      const tierSummary = PRICING_TIERS.map((t) => ({
        label: t.name,
        value: t.priceMonthly === 0 ? `${t.creditsLabel} ($0)` : `$${t.priceMonthly}/mo · ${t.creditsLabel}`,
      }));
      pushMsg({
        sender: 'dude',
        text: `Here are My GeoCenter's plans & credit costs (Monthly, Bi-Monthly 10% off, Yearly 20% off). Your current balance is ${account.balance.toFixed(2)} cr:`,
        details: [
          ...tierSummary,
          { label: 'Map LSD Lookup', value: '0.25 cr (0 cr outside W. Canada)' },
          { label: 'Wells & Pipelines', value: '0.50 cr (0 cr if no results)' },
          { label: 'Map / Track Export & Cloud Save', value: '0.25 cr' },
          { label: 'Free Live Layers', value: '0 cr (Wind, Radar, Snow, Wildfires, 511 Cams, Ships, Cell Towers, Crown/Freehold/Reserves)' },
        ],
        navAction: { label: 'Open Plans & Credits', openPricing: true },
      });
      return;
    }

    if (/\b(free|0 cr|no cost|included)\b/i.test(lower)) {
      pushMsg({
        sender: 'dude',
        text: 'Lots of live field & map tools on My GeoCenter are 100% FREE (0 credits):',
        details: [
          { label: 'Live Weather & Wind', value: 'Animated Wind Flow, Storm Radar, NWS Storm Alerts' },
          { label: 'Live Snow Depth', value: 'ECCC 2.5 km (All Canada), NOAA 1 km, NASA Global + Hover cm/in' },
          { label: 'Land Overlays', value: 'Crown Land, Public Land (PLUZ), Freehold, Native Reserves, US BLM + Custom Colors' },
          { label: 'Live Safety & Infra', value: 'Cell Towers, Real-Time Moving AIS Ships, Wildfires, 511 Highway Cams' },
          { label: 'Field Tools', value: 'Offline Field Cache, GPS Track Save to Map, Nested Folders, Drive-to-LSD Nav' },
        ],
        navAction: { label: 'Open Full-Screen Map', tab: 'map' },
      });
      return;
    }

    if (/\b(format|formats|shapefile|kml|kmz|dxf|dwg|gpx|csv|excel|xlsx|raster|geotiff|convert a file)\b/i.test(lower)) {
      pushMsg({
        sender: 'dude',
        text: 'My GeoCenter supports 126 GIS, CAD, GPS & Raster formats (Shapefile, GeoJSON, KML/KMZ, GPX, DXF/DWG, Clean CSV, Excel, GeoTIFF, NetCDF, etc.) and 7,000+ coordinate systems. Click the paperclip button below to attach any file and convert it right here in chat!',
        navAction: { label: 'Open Full Converter', tab: 'converter' },
      });
      return;
    }

    if (/\b(lsd|ats|dls|legal subdivision|quarter|township|meridian|spin2|title)\b/i.test(lower)) {
      pushMsg({
        sender: 'dude',
        text: 'My GeoCenter uses official Alberta ATS v4.1 & Western Canada DLS polygons for survey-grade LSD ↔ GPS lookup. Right-click anywhere on the map (0.25 cr) or paste an LSD right here in chat (like 13-5-53-26-W4) to convert it instantly. Saved Locations also include 1-click Drive-to-LSD navigation and Alberta SPIN2 / SK ISC Private Land Title links.',
        navAction: { label: 'Open LSD Converter', tab: 'lsd' },
      });
      return;
    }

    if (/\b(well|wells|pipeline|pipelines|oil|gas|ocean|offshore|elevation profile)\b/i.test(lower)) {
      pushMsg({
        sender: 'dude',
        text: 'Filter-only Worldwide & Ocean Wells and Pipelines cover Canada (AB, BC, SK, MB, ON), US (EIA + BOEM Gulf Ocean), UK (NSTA), Norway (NOD), Australia, and Global — with company names, interactive Elevation Profiles (gain/loss/grade + multi-point pinning), and 0 credits charged if a search returns no results.',
        navAction: { label: 'Open Map Viewer', tab: 'map' },
      });
      return;
    }

    if (/\b(weather|wind|windy|snow|radar|storm|wildfire|fire|cam|camera|511|road)\b/i.test(lower)) {
      pushMsg({
        sender: 'dude',
        text: 'Open the Map → tap the middle Options button → flip Live Weather & Wind ON for:',
        details: [
          { label: 'Wind Flow', value: 'Animated color-coded wind streamlines + hover speed/gusts/temp' },
          { label: 'Storm Radar & Alerts', value: 'Live RainViewer/NEXRAD radar + active severe warning polygons' },
          { label: 'Live Snow Depth', value: 'ECCC 2.5 km cloud-free snow depth — hover or tap anywhere for cm & in' },
          { label: 'Wildfires', value: 'NASA VIIRS 375m satellite thermal hotspots + active fires' },
          { label: '511 Roads & Cams', value: 'DriveBC webcams & road events + Calgary live traffic cams (opens right on top of map)' },
        ],
        navAction: { label: 'Open Map Viewer', tab: 'map' },
      });
      return;
    }

    if (/\b(survey|geodesy|utm|chainage|dms|sunrise|sunset|projection)\b/i.test(lower)) {
      pushMsg({
        sender: 'dude',
        text: 'The Survey tab includes all 8 WGS-84 Survey & Geodesy calculators: Lat/Lon ↔ UTM, Great-Circle Chainage, DMS ↔ DD, Line Projections, Bulk Chainage Fill, NOAA Sunrise/Sunset, and UTM Round-Trip Error — plus you can run paid coordinate conversions (0.25 cr) right here in chat!',
        navAction: { label: 'Open Survey Suite', tab: 'survey' },
      });
      return;
    }

    if (/\b(phone|mobile|iphone|android|apk|pwa|offline|gps|record|photo|camera|connect|share|team)\b/i.test(lower)) {
      pushMsg({
        sender: 'dude',
        text: 'My GeoCenter works as an installable iPhone & Android app (PWA) plus a signed Android APK:',
        details: [
          { label: 'Account Connect', value: 'Link teammates by Email or UUID to share layers, LSDs, projects & notes' },
          { label: 'GPS Recorder', value: 'Record live GPS breadcrumbs + auto-LSD, drop notes & take/upload photos' },
          { label: 'Offline Field Cache', value: 'Download map tiles + layers & Saved LSDs before heading out of cell service' },
          { label: 'Drive to LSD', value: '1-tap turn-by-turn directions in Google Maps, Apple Maps, or Waze' },
        ],
        navAction: { label: 'Open Account Connect', tab: 'connect' },
      });
      return;
    }

    if (/\b(workbench|project|folder|folders|combine|inspect|northing|easting|profile|home|center)\b/i.test(lower)) {
      pushMsg({
        sender: 'dude',
        text: 'In Project Workbench you can save Workspace Layers as cloud-synced Projects, combine layers, remove items, and click any item to view the Full Geodata Inspector (Lat/Lon, DMS, UTM Northing/Easting, DEM Elevation, LSD & all attributes). On the Map, use Active Layers → + Folder for unlimited nested Main & Sub-Folders, and set your Default Map Center & Zoom in your Account Profile.',
        navAction: { label: 'Open Project Workbench', tab: 'workbench' },
      });
      return;
    }

    if (/\b(api|rest|developer|endpoint|curl|ship|ships|ais|cell|tower)\b/i.test(lower)) {
      pushMsg({
        sender: 'dude',
        text: 'My GeoCenter includes a REST API & Docs Playground (in the API tab), plus Free Live Cell Towers and Real-Time Moving AIS Ships (with heading arrows, projected course rays, and breadcrumb trails) inside the Map Viewer.',
        navAction: { label: 'Open API Docs', tab: 'api' },
      });
      return;
    }

    // Default helpful response with exact examples
    pushMsg({
      sender: 'dude',
      text: "I can answer any question about My GeoCenter or run conversions right here! Try typing:\n• An LSD like \"13-5-53-26-W4\"\n• GPS like \"53.5461, -113.4938\"\n• UTM like \"UTM 12 334768 5934712\"\n• Units like \"25 km to miles\" or \"160 acres to hectares\"\n• Or attach any GIS/CAD/CSV/KML file using the paperclip icon to convert it right in chat!",
    });
  };

  const handleSend = async (e?: React.FormEvent, overrideText?: string) => {
    e?.preventDefault();
    const text = (overrideText ?? input).trim();
    if (!text || busy) return;
    if (!overrideText) setInput('');
    pushMsg({ sender: 'user', text });
    setBusy(true);
    try {
      await answerQuery(text);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        className="hidden"
        onChange={(e) => {
          handleAttachFile(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Mobile-Only Floating GEO Dude Launcher (Desktop launches from the Left Sidebar so it never covers map/export buttons!) */}
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="md:hidden fixed bottom-20 right-3 z-[480] p-1.5 rounded-full bg-slate-900 hover:bg-slate-800 text-white shadow-2xl shadow-slate-900/35 ring-2 ring-white/90 flex items-center gap-2 transition active:scale-95"
          title="Open GEO Dude — Site Guide & In-Chat Converter"
        >
          <img
            src="/logo.jpg"
            alt="GEO Dude"
            className="w-8 h-8 rounded-full object-cover ring-1 ring-sky-400"
          />
        </button>
      )}

      {/* GEO Dude Chat Window (Docked next to Left Sidebar on Desktop so it never blocks right-side buttons) */}
      {open && (
        <div
          className={`fixed bottom-20 md:bottom-5 left-3 right-3 md:right-auto md:w-[400px] z-[660] bg-white rounded-3xl shadow-2xl border border-slate-200 flex flex-col max-h-[76dvh] overflow-hidden ${
            sidebarCollapsed ? 'md:left-[84px]' : 'md:left-[268px]'
          }`}
        >
          {/* Header */}
          <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <img
                src="/logo.jpg"
                alt="GEO Dude"
                className="w-9 h-9 rounded-xl object-cover ring-1 ring-sky-400/60 shrink-0"
              />
              <div className="min-w-0">
                <div className="text-sm font-extrabold leading-tight flex items-center gap-1.5">
                  <span>GEO Dude</span>
                  <span className="w-2 h-2 rounded-full bg-emerald-400" />
                </div>
                <div className="text-[10px] text-sky-300 truncate">
                  My GeoCenter Guide · Instant File, LSD &amp; GPS Converter
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200"
              aria-label="Close GEO Dude"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Quick Action Chips */}
          <div className="px-3 py-2 bg-slate-50 border-b border-slate-100 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-2.5 py-1 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <Paperclip className="w-3 h-3" />
              Convert File
            </button>
            {[
              '13-5-53-26-W4',
              '53.5461, -113.4938',
              'Pricing & Credits',
              'What is free?',
              'Live Weather & Cams',
            ].map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => handleSend(undefined, chip)}
                className="px-2.5 py-1 rounded-full bg-white hover:bg-sky-50 border border-slate-200 text-slate-700 text-[11px] font-semibold whitespace-nowrap shrink-0"
              >
                {chip}
              </button>
            ))}
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-3.5 space-y-3 bg-slate-50/50">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex ${m.sender === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs space-y-2 shadow-2xs ${
                    m.sender === 'user'
                      ? 'bg-slate-900 text-white rounded-br-sm'
                      : 'bg-white border border-slate-200 text-slate-800 rounded-bl-sm'
                  }`}
                >
                  <div className="whitespace-pre-line leading-relaxed">{m.text}</div>

                  {m.details && m.details.length > 0 && (
                    <div className="rounded-xl bg-slate-50 border border-slate-200/80 divide-y divide-slate-100 text-[11px]">
                      {m.details.map((d, i) => (
                        <div key={i} className="px-2.5 py-1.5 flex items-start justify-between gap-2">
                          <span className="font-semibold text-slate-500 shrink-0">{d.label}</span>
                          <span className="font-mono font-bold text-slate-900 text-right break-all">
                            {d.value}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {m.paidAction && (
                    <div className="pt-1">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            await m.paidAction!.onUnlock();
                          } finally {
                            setBusy(false);
                          }
                        }}
                        className="w-full py-2 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-xs font-extrabold flex items-center justify-between gap-2 shadow-xs transition"
                      >
                        <span>{m.paidAction.label}</span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-950/15 text-[10px] font-mono">
                          Paid
                        </span>
                      </button>
                    </div>
                  )}

                  {m.quickFormats && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {m.quickFormats.map((qf) => (
                        <button
                          key={qf.formatId}
                          type="button"
                          onClick={() => runFileConversionInChat(qf.dataset, qf.formatId, qf.label)}
                          className="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-bold flex items-center gap-1"
                        >
                          <FileSpreadsheet className="w-3 h-3" />
                          <span>{qf.label}</span>
                          <span className="text-[10px] font-mono text-sky-200">
                            {qf.cost.toFixed(2)} cr
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {m.download && (
                    <a
                      href={m.download.url}
                      download={m.download.fileName}
                      className="w-full py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download {m.download.fileName}
                    </a>
                  )}

                  <div className="flex flex-wrap gap-1.5">
                    {m.locate && (
                      <button
                        type="button"
                        onClick={() => {
                          onLocatePointOnMap(
                            m.locate!.lat,
                            m.locate!.lng,
                            m.locate!.label,
                            m.locate!.lsd
                          );
                          setOpen(false);
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-800 text-[11px] font-bold flex items-center gap-1"
                      >
                        <MapIcon className="w-3 h-3" />
                        Show on Map
                      </button>
                    )}

                    {m.datasetToMap && (
                      <button
                        type="button"
                        onClick={() => {
                          onAddDatasetToMap(m.datasetToMap!);
                          setOpen(false);
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-800 text-[11px] font-bold flex items-center gap-1"
                      >
                        <Compass className="w-3 h-3" />
                        Open Layer on Map
                      </button>
                    )}

                    {m.navAction && (
                      <button
                        type="button"
                        onClick={() => {
                          if (m.navAction!.openPricing) onOpenPricing();
                          else if (m.navAction!.tab) onNavigateTab(m.navAction!.tab);
                          setOpen(false);
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold flex items-center gap-1"
                      >
                        {m.navAction.label}
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
            <div ref={endRef} />
          </div>

          {/* Input Bar */}
          <form
            onSubmit={(e) => handleSend(e)}
            className="p-2.5 bg-white border-t border-slate-200 flex items-center gap-1.5 shrink-0"
          >
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="p-2 rounded-xl bg-slate-100 hover:bg-sky-50 text-slate-600 hover:text-sky-700 transition shrink-0"
              title="Attach a GIS/CAD/CSV/KML file to convert in chat"
            >
              <Paperclip className="w-4 h-4" />
            </button>
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask GEO Dude or paste LSD, GPS, UTM..."
              className="flex-1 min-w-0 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-sky-400"
            />
            <button
              type="submit"
              disabled={busy || !input.trim()}
              className="p-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white transition shrink-0"
              aria-label="Send to GEO Dude"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}
    </>
  );
}
