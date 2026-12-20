import { useEffect, useRef, useState } from 'react';
import exifr from 'exifr';
import L from 'leaflet';
import { Camera, Upload, Download, Sparkles, MapPin, AlertCircle } from 'lucide-react';
import { convertDataset, type ParsedDataset } from '../engine/geoConverter.ts';
import { useCredits } from '../context/CreditsContext.tsx';
import { estimatePhotosCost } from '../engine/credits.ts';
import { gpsToLsd } from '../engine/lsdConverter.ts';

interface PhotoPoint {
  id: string;
  fileName: string;
  lat: number;
  lon: number;
  altitude?: number;
  takenAt?: string;
  camera?: string;
  previewUrl?: string;
}

const DEMO_PHOTOS: PhotoPoint[] = [
  {
    id: 'demo-1',
    fileName: 'IMG_4021_Charles_Bridge.jpg',
    lat: 50.0865,
    lon: 14.4114,
    altitude: 196,
    takenAt: '2026-05-12 09:14:22',
    camera: 'iPhone 16 Pro',
  },
  {
    id: 'demo-2',
    fileName: 'IMG_4028_Prague_Castle.jpg',
    lat: 50.0909,
    lon: 14.4005,
    altitude: 258,
    takenAt: '2026-05-12 10:42:08',
    camera: 'iPhone 16 Pro',
  },
  {
    id: 'demo-3',
    fileName: 'IMG_4035_Petrin_Tower.jpg',
    lat: 50.0835,
    lon: 14.3951,
    altitude: 327,
    takenAt: '2026-05-12 12:18:55',
    camera: 'Sony A7 IV',
  },
  {
    id: 'demo-4',
    fileName: 'IMG_4041_Vysehrad.jpg',
    lat: 50.0644,
    lon: 14.4179,
    altitude: 230,
    takenAt: '2026-05-12 15:05:11',
    camera: 'Sony A7 IV',
  },
];

export function PhotosToMap() {
  const { spendCredits } = useCredits();
  const inputRef = useRef<HTMLInputElement>(null);
  const mapElRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersRef = useRef<L.FeatureGroup | null>(null);

  const [photos, setPhotos] = useState<PhotoPoint[]>([]);
  const [skippedFiles, setSkippedFiles] = useState<
    { id: string; fileName: string; previewUrl: string; takenAt?: string; camera?: string }[]
  >([]);
  const [exportFormat, setExportFormat] = useState('geojson');
  const [batchPaid, setBatchPaid] = useState(false);

  useEffect(() => {
    if (!mapElRef.current || mapRef.current) return;
    const map = L.map(mapElRef.current, { center: [50.08, 14.41], zoom: 12 });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
    markersRef.current = L.featureGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const group = markersRef.current;
    if (!map || !group) return;
    group.clearLayers();

    for (const p of photos) {
      const m = L.circleMarker([p.lat, p.lon], {
        radius: 8,
        color: '#ffffff',
        weight: 2,
        fillColor: '#0284c7',
        fillOpacity: 0.95,
      });
      const thumb = p.previewUrl
        ? `<img src="${p.previewUrl}" style="width:160px;height:100px;object-fit:cover;border-radius:8px;margin-bottom:6px" />`
        : '';
      const lsdCode = gpsToLsd(p.lat, p.lon)?.parsed.normalized;
      m.bindPopup(
        `<div style="font-size:12px">${thumb}<div style="font-weight:700">${p.fileName}</div>${lsdCode ? `<div style="color:#0284c7;font-family:monospace;font-weight:700">LSD: ${lsdCode}</div>` : ''}<div style="color:#475569;font-family:monospace">${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}</div>${p.camera ? `<div>Camera: ${p.camera}</div>` : ''}${p.takenAt ? `<div>Date: ${p.takenAt}</div>` : ''}</div>`
      );
      m.addTo(group);
    }

    const bounds = group.getBounds();
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
    }
  }, [photos]);

  const handleUpload = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;

    const found: PhotoPoint[] = [];
    const noGps: { id: string; fileName: string; previewUrl: string; takenAt?: string; camera?: string }[] = [];

    for (const file of Array.from(fileList)) {
      let lat: number | undefined;
      let lon: number | undefined;
      let altitude: number | undefined;
      let takenAt: string | undefined;
      let camera: string | undefined;

      try {
        // Parse full EXIF + XMP + TIFF + GPS (supports JPEG, HEIC, TIFF, WebP, PNG)
        const full = await exifr.parse(file, {
          gps: true,
          exif: true,
          xmp: true,
          tiff: true,
        });
        if (full) {
          if (typeof full.latitude === 'number' && Number.isFinite(full.latitude)) lat = full.latitude;
          if (typeof full.longitude === 'number' && Number.isFinite(full.longitude)) lon = full.longitude;
          if (typeof full.GPSAltitude === 'number' && Number.isFinite(full.GPSAltitude)) {
            altitude = Math.round(full.GPSAltitude);
          }
          const rawDate = full.DateTimeOriginal || full.CreateDate || full.ModifyDate;
          if (rawDate) {
            const d = new Date(rawDate);
            if (!Number.isNaN(d.getTime())) takenAt = d.toISOString().slice(0, 19).replace('T', ' ');
          }
          const camStr = [full.Make, full.Model].filter(Boolean).join(' ').trim();
          if (camStr) camera = camStr;
        }
        if (lat === undefined || lon === undefined) {
          const gps = await exifr.gps(file);
          if (gps && Number.isFinite(gps.latitude) && Number.isFinite(gps.longitude)) {
            lat = gps.latitude;
            lon = gps.longitude;
          }
        }
      } catch {
        // fallback below
      }

      if (lat !== undefined && lon !== undefined && (lat !== 0 || lon !== 0)) {
        found.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          fileName: file.name,
          lat,
          lon,
          altitude,
          takenAt: takenAt || new Date(file.lastModified).toISOString().slice(0, 19).replace('T', ' '),
          camera,
          previewUrl: URL.createObjectURL(file),
        });
      } else {
        noGps.push({
          id: `skip-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          fileName: file.name,
          previewUrl: URL.createObjectURL(file),
          takenAt: takenAt || new Date(file.lastModified).toISOString().slice(0, 19).replace('T', ' '),
          camera,
        });
      }
    }

    // Only charge credits if at least 1 photo had GPS metadata and is placed on the map!
    if (found.length > 0) {
      const batchCost = estimatePhotosCost(found.length);
      const ok = await spendCredits(
        batchCost,
        `Photos to Map (${found.length} ${found.length === 1 ? 'photo' : 'photos'} placed on map)`
      );
      if (!ok) return;
      setPhotos((prev) => [...prev, ...found]);
      setBatchPaid(true);
    }

    setSkippedFiles(noGps);
  };

  const handlePlaceSkippedWithCurrentGps = (item: {
    id: string;
    fileName: string;
    previewUrl: string;
    takenAt?: string;
    camera?: string;
  }) => {
    if (!('geolocation' in navigator)) return;
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const ok = await spendCredits(
          estimatePhotosCost(1),
          `Photo placed at live GPS (${item.fileName})`
        );
        if (!ok) return;
        setPhotos((prev) => [
          ...prev,
          {
            id: `gps-${Date.now()}`,
            fileName: item.fileName,
            lat: pos.coords.latitude,
            lon: pos.coords.longitude,
            altitude: pos.coords.altitude ? Math.round(pos.coords.altitude) : undefined,
            takenAt: item.takenAt,
            camera: item.camera || 'Current Device GPS',
            previewUrl: item.previewUrl,
          },
        ]);
        setSkippedFiles((prev) => prev.filter((x) => x.id !== item.id));
        setBatchPaid(true);
      },
      () => {},
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const photoCreditCost = estimatePhotosCost(photos.length);

  const handleExport = async () => {
    if (photos.length === 0) return;
    if (!batchPaid) {
      const ok = await spendCredits(
        photoCreditCost,
        `Photos to Map Export (${photos.length} photos → ${exportFormat.toUpperCase()})`
      );
      if (!ok) return;
      setBatchPaid(true);
    }

    const ds: ParsedDataset = {
      id: 'photos',
      name: 'geotagged_photos',
      sourceFormat: 'EXIF Photos',
      dataType: 'vector',
      detectedCrs: 'EPSG:4326',
      featureCount: photos.length,
      geometryTypes: ['Point'],
      columns: ['fileName', 'altitude', 'takenAt', 'camera'],
      warnings: [],
      geojson: {
        type: 'FeatureCollection',
        features: photos.map((p) => ({
          type: 'Feature',
          geometry: {
            type: 'Point',
            coordinates: p.altitude !== undefined ? [p.lon, p.lat, p.altitude] : [p.lon, p.lat],
          },
          properties: {
            name: p.fileName,
            altitude_m: p.altitude ?? '',
            taken_at: p.takenAt ?? '',
            camera: p.camera ?? '',
          },
        })),
      },
    };
    const res = await convertDataset(ds, {
      targetFormat: exportFormat,
      sourceCrs: 'EPSG:4326',
      targetCrs: 'EPSG:4326',
    });
    const url = URL.createObjectURL(res.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = res.fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-sky-100 text-sky-700 flex items-center justify-center">
                <Camera className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900">Photos to Map</h3>
                <p className="text-xs text-slate-500">
                  Plot phone or camera photos using embedded EXIF GPS coordinates
                </p>
              </div>
            </div>

            <div
              onClick={() => inputRef.current?.click()}
              className="cursor-pointer rounded-xl border-2 border-dashed border-slate-300 hover:border-sky-400 hover:bg-sky-50/40 p-6 text-center transition"
            >
              <input
                ref={inputRef}
                type="file"
                accept=".jpg,.jpeg,.heic,.heif,.tif,.tiff,.png,.webp"
                multiple
                className="hidden"
                onChange={(e) => {
                  handleUpload(e.target.files);
                  e.target.value = '';
                }}
              />
              <Upload className="w-6 h-6 text-sky-600 mx-auto mb-2" />
              <div className="text-sm font-semibold text-slate-800">
                Select geotagged photos (JPEG / TIFF / HEIC)
              </div>
              <div className="text-xs text-slate-500 mt-1">
                EXIF GPS coordinates are extracted locally in your browser
              </div>
            </div>

            {/* Credit Tier Info */}
            <div className="rounded-xl bg-amber-50/70 border border-amber-200/80 px-3 py-2 text-[11px] text-amber-900 space-y-0.5">
              <div className="font-semibold">Credit cost (placed on map + unlimited output exports):</div>
              <div className="font-mono text-[10px] text-amber-800">
                ≤25: 0.40 cr • ≤100: 0.80 cr • ≤500: 1.50 cr • ≤1,000: 2.50 cr • 1,000+: 4.00 cr
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setPhotos(DEMO_PHOTOS);
                  setSkippedFiles([]);
                  setBatchPaid(false);
                }}
                className="px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-sky-50 hover:border-sky-300 text-xs font-medium text-slate-700 flex items-center gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                Load Demo Geotagged Photos
              </button>
              {photos.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setPhotos([]);
                    setBatchPaid(false);
                  }}
                  className="text-xs text-slate-500 hover:text-rose-600"
                >
                  Clear
                </button>
              )}
            </div>

            {skippedFiles.length > 0 && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 space-y-2">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                  <div className="space-y-1">
                    <div className="font-bold">
                      No GPS EXIF found in {skippedFiles.length} {skippedFiles.length === 1 ? 'photo' : 'photos'} (0 cr charged)
                    </div>
                    <p className="text-[11px] text-amber-800 leading-snug">
                      Phones, SMS/WhatsApp &amp; Android&apos;s Gallery Picker strip GPS metadata for privacy. On mobile, choose <strong>Browse / Files</strong> for original camera files — or place them at your live GPS below:
                    </p>
                  </div>
                </div>
                <div className="space-y-1.5 max-h-40 overflow-y-auto">
                  {skippedFiles.map((sf) => (
                    <div
                      key={sf.id}
                      className="flex items-center justify-between gap-2 bg-white rounded-lg border border-amber-200 p-1.5"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <img
                          src={sf.previewUrl}
                          alt={sf.fileName}
                          className="w-8 h-8 rounded object-cover shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="font-mono text-[11px] font-semibold text-slate-800 truncate">
                            {sf.fileName}
                          </div>
                          {sf.camera && (
                            <div className="text-[10px] text-slate-500 truncate">{sf.camera}</div>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handlePlaceSkippedWithCurrentGps(sf)}
                        className="px-2 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[10px] font-bold shrink-0"
                      >
                        Use Current GPS
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {photos.length > 0 && (
              <div className="pt-2 border-t border-slate-100 flex items-center gap-2">
                <select
                  value={exportFormat}
                  onChange={(e) => setExportFormat(e.target.value)}
                  className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-800"
                >
                  <option value="geojson">GeoJSON (.geojson)</option>
                  <option value="kml">Google Earth KML (.kml)</option>
                  <option value="kmz">Google Earth KMZ (.kmz)</option>
                  <option value="gpx">GPS Exchange (.gpx)</option>
                  <option value="csv">Clean CSV (.csv)</option>
                </select>
                <button
                  type="button"
                  onClick={handleExport}
                  className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  {batchPaid ? 'Export (Included)' : `Export (${photoCreditCost.toFixed(2)} cr)`}
                </button>
              </div>
            )}
          </div>

          {photos.length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100 max-h-64 overflow-y-auto">
              {photos.map((p) => (
                <div key={p.id} className="p-3 flex items-center gap-3 text-xs">
                  <MapPin className="w-4 h-4 text-sky-600 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-slate-800 truncate">{p.fileName}</div>
                    <div className="font-mono text-[11px] text-slate-500">
                      {p.lat.toFixed(5)}, {p.lon.toFixed(5)}
                      {p.altitude !== undefined ? ` • ${p.altitude} m` : ''}
                    </div>
                  </div>
                  {p.camera && (
                    <span className="text-[11px] text-slate-400 shrink-0">{p.camera}</span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
          <div ref={mapElRef} className="w-full h-[480px]" />
        </div>
      </div>
    </div>
  );
}
