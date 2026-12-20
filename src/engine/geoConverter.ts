import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import shp from 'shpjs';
import { reprojectGeoJSON, detectCrsFromPrj } from './crsTransform.ts';
import { geometryToWkt, wktToGeometry } from './wkt.ts';
import { parseLsdString, lsdToGps, gpsToLsd } from './lsdConverter.ts';
import {
  writeShapefileZip,
  parseMapInfoMif,
  writeMapInfoMifZip,
  parseOziExplorer,
  writeOziExplorerWpt,
  parseTomTomItn,
  writeTomTomItn,
  parseTomTomOv2,
  writeTomTomOv2,
  parseOpenJumpJml,
  writeOpenJumpJml,
  parseMapMl,
  writeMapMl,
  parseMapfactorXml,
  parseGeoSvg,
  parseSrtmHgt,
  parseSurferAsciiGrd,
  writeSurferAsciiGrd,
} from './extraFormats.ts';
import {
  parseGarminFit,
  parseGarminMapSourceTxt,
  parseOsmXml,
  parseGeoconceptGxt,
  writeGeoconceptGxt,
  parseWaspMap,
  writeWaspMap,
  parseSosi,
  parseInterlisItf,
  parseZmapGrid,
  writeZmapGrid,
  parseSurfer7BinaryGrd,
  parseVtpBt,
  writeVtpBt,
  parseNetpbm,
  writeNetpbmPgm,
} from './extraFormatsWave2.ts';
import {
  parseArcInfoE00,
  parseCityGml,
  parseVdv451,
  writeVdv451,
  parseDeLormeGpl,
  parseOziMapCalibration,
  parseGdalVrtFootprint,
  parseHf2,
  writeHf2,
  parseTerragenTer,
  writeTerragenTer,
  parseDted,
  parseEnviRawRaster,
} from './extraFormatsWave3.ts';

export interface GeoFeature {
  type: 'Feature';
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  geometry: any;
  properties: Record<string, unknown>;
}

export interface GeoFeatureCollection {
  type: 'FeatureCollection';
  features: GeoFeature[];
}

export interface ParsedDataset {
  id: string;
  name: string;
  sourceFormat: string;
  sourceFolder?: string;
  sourceFileName?: string;
  dataType: 'vector' | 'raster' | 'vector+raster';
  detectedCrs: string;
  geojson?: GeoFeatureCollection;
  featureCount: number;
  sizeBytes?: number;
  geometryTypes: string[];
  columns: string[];
  bbox?: [number, number, number, number];
  rasterInfo?: {
    fileName: string;
    mimeType: string;
    dataUrl?: string;
    width?: number;
    height?: number;
    worldFile?: string;
    asciiGrid?: {
      ncols: number;
      nrows: number;
      xllcorner: number;
      yllcorner: number;
      cellsize: number;
      nodata: number;
      values: number[][];
    };
  };
  combinedFrom?: {
    id: string;
    name: string;
    featureCount: number;
    sourceFormat: string;
  }[];
  warnings: string[];
}

export interface CsvExportOptions {
  delimiter: ',' | ';' | '\t';
  includeBom: boolean;
  geometryMode: 'xy' | 'wkt' | 'both';
  precision: number;
  separateLayers?: boolean;
  expandVertices?: boolean;
}

export interface ConvertOptions {
  targetFormat: string;
  sourceCrs: string;
  targetCrs: string;
  csv?: CsvExportOptions;
}

export interface ConvertResult {
  fileName: string;
  mimeType: string;
  blob: Blob;
  textPreview?: string;
  appliedCrs: string;
  featureCount: number;
  warnings: string[];
}

// ---------- Helpers ----------

function getExtension(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.shp.zip')) return '.shp.zip';
  if (lower.endsWith('.osm.pbf')) return '.osm.pbf';
  if (lower.endsWith('.tar.gz')) return '.tar.gz';
  const idx = lower.lastIndexOf('.');
  return idx >= 0 ? lower.slice(idx) : '';
}

function stripExtension(name: string): string {
  const ext = getExtension(name);
  return ext ? name.slice(0, -ext.length) : name;
}

export function computeBbox(fc: GeoFeatureCollection): [number, number, number, number] | undefined {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const visit = (c: any) => {
    if (!Array.isArray(c)) return;
    if (c.length >= 2 && typeof c[0] === 'number' && typeof c[1] === 'number') {
      if (Number.isFinite(c[0]) && Number.isFinite(c[1])) {
        if (c[0] < minX) minX = c[0];
        if (c[1] < minY) minY = c[1];
        if (c[0] > maxX) maxX = c[0];
        if (c[1] > maxY) maxY = c[1];
      }
      return;
    }
    for (const item of c) visit(item);
  };

  for (const f of fc.features) {
    if (f.geometry?.coordinates) visit(f.geometry.coordinates);
    if (f.geometry?.geometries) {
      for (const g of f.geometry.geometries) visit(g.coordinates);
    }
  }
  return Number.isFinite(minX) ? [minX, minY, maxX, maxY] : undefined;
}

function enrichFeatureCollectionWithLsd(
  fc: GeoFeatureCollection,
  crsCode = 'EPSG:4326'
): GeoFeatureCollection {
  let wgs84 = fc;
  try {
    if (crsCode && crsCode.toUpperCase() !== 'EPSG:4326') {
      wgs84 = reprojectGeoJSON(fc, crsCode, 'EPSG:4326');
    }
  } catch {
    wgs84 = fc;
  }

  const features = fc.features.map((f, idx) => {
    const props = { ...(f.properties || {}) };
    const existingKey = Object.keys(props).find((k) => k.toLowerCase() === 'lsd');
    if (existingKey && String(props[existingKey] ?? '').trim()) {
      return f;
    }
    const wgsGeom = wgs84.features[idx]?.geometry;
    const pt = getRepresentativePoint(wgsGeom);
    if (pt) {
      const rev = gpsToLsd(pt[1], pt[0]);
      if (rev) {
        props.LSD = rev.parsed.normalized;
      }
    }
    return { ...f, properties: props };
  });

  return { type: 'FeatureCollection', features };
}

function summarizeVector(
  name: string,
  sourceFormat: string,
  fc: GeoFeatureCollection,
  detectedCrs = 'EPSG:4326',
  warnings: string[] = []
): ParsedDataset {
  const enrichedFc = enrichFeatureCollectionWithLsd(fc, detectedCrs);
  const geomSet = new Set<string>();
  const colSet = new Set<string>();
  for (const f of enrichedFc.features) {
    if (f.geometry?.type) geomSet.add(f.geometry.type);
    if (f.properties) {
      for (const k of Object.keys(f.properties)) colSet.add(k);
    }
  }
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name,
    sourceFormat,
    dataType: 'vector',
    detectedCrs,
    geojson: enrichedFc,
    featureCount: enrichedFc.features.length,
    geometryTypes: Array.from(geomSet),
    columns: Array.from(colSet),
    bbox: computeBbox(enrichedFc),
    warnings,
  };
}

/**
 * Combine multiple vector datasets into a single unified WGS 84 layer,
 * preserving each feature's source layer name in `layer`.
 */
export function combineVectorDatasets(
  datasetsToMerge: ParsedDataset[],
  combinedName: string
): ParsedDataset {
  const mergedFeatures: GeoFeature[] = [];
  let totalBytes = 0;

  for (const ds of datasetsToMerge) {
    if (!ds.geojson) continue;
    totalBytes += ds.sizeBytes ?? 0;
    const wgs84: GeoFeatureCollection =
      ds.detectedCrs && ds.detectedCrs !== 'EPSG:4326'
        ? reprojectGeoJSON(ds.geojson, ds.detectedCrs, 'EPSG:4326')
        : ds.geojson;

    for (const f of wgs84.features) {
      mergedFeatures.push({
        type: 'Feature',
        geometry: f.geometry,
        properties: {
          layer: ds.name,
          ...(f.properties || {}),
        },
      });
    }
  }

  const combined = summarizeVector(
    combinedName.trim() || 'Combined Layer',
    'Combined Layers',
    { type: 'FeatureCollection', features: mergedFeatures },
    'EPSG:4326'
  );
  combined.sizeBytes = totalBytes;
  combined.combinedFrom = datasetsToMerge.map((d) => ({
    id: d.id,
    name: d.name,
    featureCount: d.featureCount,
    sourceFormat: d.sourceFormat,
  }));
  return combined;
}

// ---------- Parsers ----------

function parseCsvRows(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const clean = text.replace(/^\uFEFF/, '').trim();
  if (!clean) return { headers: [], rows: [] };

  // Detect delimiter from first line
  const firstLine = clean.split(/\r?\n/)[0];
  const counts = {
    ',': (firstLine.match(/,/g) || []).length,
    ';': (firstLine.match(/;/g) || []).length,
    '\t': (firstLine.match(/\t/g) || []).length,
  };
  const delimiter =
    counts[';'] > counts[','] && counts[';'] >= counts['\t']
      ? ';'
      : counts['\t'] > counts[',']
      ? '\t'
      : ',';

  const lines: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === delimiter) {
        row.push(cell.trim());
        cell = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(cell.trim());
        lines.push(row);
        row = [];
        cell = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(cell.trim());
        lines.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    lines.push(row);
  }

  if (lines.length === 0) return { headers: [], rows: [] };
  const headers = lines[0].map((h, i) => h || `col_${i + 1}`);
  const rows: Record<string, string>[] = [];
  for (let i = 1; i < lines.length; i++) {
    const r = lines[i];
    if (r.length === 1 && r[0] === '') continue;
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      obj[h] = r[idx] ?? '';
    });
    rows.push(obj);
  }
  return { headers, rows };
}

function tableRowsToGeoJSON(
  headers: string[],
  rows: Record<string, unknown>[]
): { fc: GeoFeatureCollection; warnings: string[] } {
  const warnings: string[] = [];
  const lowerHeaders = headers.map((h) => h.toLowerCase().trim());

  const wktIdx = lowerHeaders.findIndex((h) =>
    ['wkt', 'geometry', 'geom', 'the_geom', 'wkt_geom'].includes(h)
  );
  const lonIdx = lowerHeaders.findIndex((h) =>
    ['lon', 'lng', 'long', 'longitude', 'x', 'easting', 'coord_x', 'point_x'].includes(h)
  );
  const latIdx = lowerHeaders.findIndex((h) =>
    ['lat', 'latitude', 'y', 'northing', 'coord_y', 'point_y'].includes(h)
  );
  const zIdx = lowerHeaders.findIndex((h) =>
    ['z', 'ele', 'elev', 'elevation', 'alt', 'altitude'].includes(h)
  );
  const lsdIdx = lowerHeaders.findIndex((h) =>
    ['lsd', 'uwi', 'ats', 'dls', 'legal', 'legal_desc', 'legal_description'].includes(h)
  );

  const features: GeoFeature[] = [];

  for (const r of rows) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let geometry: any = null;

    if (wktIdx >= 0) {
      const val = String(r[headers[wktIdx]] ?? '');
      geometry = wktToGeometry(val);
    }
    if (!geometry && lonIdx >= 0 && latIdx >= 0) {
      const x = Number(String(r[headers[lonIdx]] ?? '').replace(',', '.'));
      const y = Number(String(r[headers[latIdx]] ?? '').replace(',', '.'));
      if (Number.isFinite(x) && Number.isFinite(y)) {
        const coords = [x, y];
        if (zIdx >= 0) {
          const z = Number(String(r[headers[zIdx]] ?? '').replace(',', '.'));
          if (Number.isFinite(z)) coords.push(z);
        }
        geometry = { type: 'Point', coordinates: coords };
      }
    }
    // Fallback: parse LSD / UWI column directly into WGS 84 Point geometry!
    if (!geometry && lsdIdx >= 0) {
      const parsedLsd = parseLsdString(String(r[headers[lsdIdx]] ?? ''));
      if (parsedLsd) {
        const res = lsdToGps(parsedLsd);
        geometry = { type: 'Point', coordinates: [res.center.lng, res.center.lat] };
      }
    }

    const props: Record<string, unknown> = {};
    for (const h of headers) {
      if (wktIdx >= 0 && h === headers[wktIdx]) continue;
      props[h] = r[h];
    }

    if (geometry) {
      features.push({ type: 'Feature', geometry, properties: props });
    }
  }

  if (features.length === 0) {
    warnings.push(
      'No coordinate columns (lon/lat, X/Y) or WKT geometry column detected in table.'
    );
  }

  return { fc: { type: 'FeatureCollection', features }, warnings };
}

function parseKml(xmlText: string): GeoFeatureCollection {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'text/xml');
  const placemarks = Array.from(doc.getElementsByTagName('Placemark'));
  const features: GeoFeature[] = [];

  const parseCoords = (str: string): number[][] =>
    str
      .trim()
      .split(/\s+/)
      .map((token) => token.split(',').map(Number))
      .filter((c) => c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]));

  for (const pm of placemarks) {
    const props: Record<string, unknown> = {};
    // Capture exact parent KML <Folder> hierarchy
    const folderChain: string[] = [];
    let cur: Element | null = pm.parentElement;
    while (cur) {
      if (cur.tagName === 'Folder' || cur.localName === 'Folder') {
        const directName = Array.from(cur.children).find(
          (ch) => ch.tagName === 'name' || ch.localName === 'name'
        );
        if (directName?.textContent?.trim()) {
          folderChain.unshift(directName.textContent.trim());
        }
      }
      cur = cur.parentElement;
    }
    if (folderChain.length > 0) {
      props.folder = folderChain[folderChain.length - 1];
      if (folderChain.length > 1) props.folder_path = folderChain.join('/');
    }

    const nameEl = pm.getElementsByTagName('name')[0];
    const descEl = pm.getElementsByTagName('description')[0];
    if (nameEl?.textContent) props.name = nameEl.textContent.trim();
    if (descEl?.textContent) props.description = descEl.textContent.trim();

    const simpleDatas = Array.from(pm.getElementsByTagName('SimpleData'));
    for (const sd of simpleDatas) {
      const k = sd.getAttribute('name');
      if (k) props[k] = sd.textContent?.trim() ?? '';
    }
    const datas = Array.from(pm.getElementsByTagName('Data'));
    for (const d of datas) {
      const k = d.getAttribute('name');
      const v = d.getElementsByTagName('value')[0]?.textContent?.trim() ?? '';
      if (k) props[k] = v;
    }

    const pointEl = pm.getElementsByTagName('Point')[0];
    const lineEl = pm.getElementsByTagName('LineString')[0];
    const polyEl = pm.getElementsByTagName('Polygon')[0];

    if (pointEl) {
      const c = parseCoords(pointEl.getElementsByTagName('coordinates')[0]?.textContent ?? '');
      if (c[0]) {
        features.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: c[0] },
          properties: props,
        });
      }
    } else if (lineEl) {
      const c = parseCoords(lineEl.getElementsByTagName('coordinates')[0]?.textContent ?? '');
      if (c.length >= 2) {
        features.push({
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: c },
          properties: props,
        });
      }
    } else if (polyEl) {
      const rings: number[][][] = [];
      const outer = polyEl.getElementsByTagName('outerBoundaryIs')[0];
      if (outer) {
        const c = parseCoords(outer.getElementsByTagName('coordinates')[0]?.textContent ?? '');
        if (c.length >= 3) rings.push(c);
      }
      const inners = Array.from(polyEl.getElementsByTagName('innerBoundaryIs'));
      for (const inner of inners) {
        const c = parseCoords(inner.getElementsByTagName('coordinates')[0]?.textContent ?? '');
        if (c.length >= 3) rings.push(c);
      }
      if (rings.length > 0) {
        features.push({
          type: 'Feature',
          geometry: { type: 'Polygon', coordinates: rings },
          properties: props,
        });
      }
    }
  }
  return { type: 'FeatureCollection', features };
}

function parseGpx(xmlText: string): GeoFeatureCollection {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'text/xml');
  const features: GeoFeature[] = [];

  // Waypoints
  for (const wpt of Array.from(doc.getElementsByTagName('wpt'))) {
    const lat = Number(wpt.getAttribute('lat'));
    const lon = Number(wpt.getAttribute('lon'));
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const ele = Number(wpt.getElementsByTagName('ele')[0]?.textContent);
    const coords = Number.isFinite(ele) ? [lon, lat, ele] : [lon, lat];
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: coords },
      properties: {
        type: 'waypoint',
        name: wpt.getElementsByTagName('name')[0]?.textContent?.trim() ?? '',
        desc: wpt.getElementsByTagName('desc')[0]?.textContent?.trim() ?? '',
        time: wpt.getElementsByTagName('time')[0]?.textContent?.trim() ?? '',
      },
    });
  }

  // Tracks
  for (const trk of Array.from(doc.getElementsByTagName('trk'))) {
    const name = trk.getElementsByTagName('name')[0]?.textContent?.trim() ?? '';
    for (const seg of Array.from(trk.getElementsByTagName('trkseg'))) {
      const coords: number[][] = [];
      for (const pt of Array.from(seg.getElementsByTagName('trkpt'))) {
        const lat = Number(pt.getAttribute('lat'));
        const lon = Number(pt.getAttribute('lon'));
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        const ele = Number(pt.getElementsByTagName('ele')[0]?.textContent);
        coords.push(Number.isFinite(ele) ? [lon, lat, ele] : [lon, lat]);
      }
      if (coords.length >= 2) {
        features.push({
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: coords },
          properties: { type: 'track', name },
        });
      }
    }
  }

  // Routes
  for (const rte of Array.from(doc.getElementsByTagName('rte'))) {
    const name = rte.getElementsByTagName('name')[0]?.textContent?.trim() ?? '';
    const coords: number[][] = [];
    for (const pt of Array.from(rte.getElementsByTagName('rtept'))) {
      const lat = Number(pt.getAttribute('lat'));
      const lon = Number(pt.getAttribute('lon'));
      if (Number.isFinite(lat) && Number.isFinite(lon)) coords.push([lon, lat]);
    }
    if (coords.length >= 2) {
      features.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: coords },
        properties: { type: 'route', name },
      });
    }
  }

  return { type: 'FeatureCollection', features };
}

function parseDxf(dxfText: string): GeoFeatureCollection {
  const lines = dxfText.split(/\r?\n/).map((l) => l.trim());
  const features: GeoFeature[] = [];

  let i = 0;
  let inEntities = false;
  while (i < lines.length - 1) {
    const code = lines[i];
    const val = lines[i + 1];
    if (code === '2' && val === 'ENTITIES') {
      inEntities = true;
      i += 2;
      continue;
    }
    if (inEntities && code === '0' && val === 'ENDSEC') {
      break;
    }
    if (inEntities && code === '0') {
      const entityType = val;
      i += 2;
      let layer = '0';
      let x1: number | undefined;
      let y1: number | undefined;
      let x2: number | undefined;
      let y2: number | undefined;
      const polyCoords: number[][] = [];
      let curX: number | undefined;
      let closed = false;

      while (i < lines.length - 1 && lines[i] !== '0') {
        const c = lines[i];
        const v = lines[i + 1];
        if (c === '8') layer = v;
        else if (c === '10') {
          if (entityType === 'LWPOLYLINE') curX = Number(v);
          else x1 = Number(v);
        } else if (c === '20') {
          if (entityType === 'LWPOLYLINE' && curX !== undefined) {
            polyCoords.push([curX, Number(v)]);
            curX = undefined;
          } else y1 = Number(v);
        } else if (c === '11') x2 = Number(v);
        else if (c === '21') y2 = Number(v);
        else if (c === '70' && (Number(v) & 1) === 1) closed = true;
        i += 2;
      }

      if (entityType === 'POINT' && x1 !== undefined && y1 !== undefined) {
        features.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [x1, y1] },
          properties: { layer, entity: 'POINT' },
        });
      } else if (
        entityType === 'LINE' &&
        x1 !== undefined &&
        y1 !== undefined &&
        x2 !== undefined &&
        y2 !== undefined
      ) {
        features.push({
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: [[x1, y1], [x2, y2]] },
          properties: { layer, entity: 'LINE' },
        });
      } else if (entityType === 'LWPOLYLINE' && polyCoords.length >= 2) {
        if (closed && polyCoords.length >= 3) {
          const ring = [...polyCoords, polyCoords[0]];
          features.push({
            type: 'Feature',
            geometry: { type: 'Polygon', coordinates: [ring] },
            properties: { layer, entity: 'LWPOLYLINE' },
          });
        } else {
          features.push({
            type: 'Feature',
            geometry: { type: 'LineString', coordinates: polyCoords },
            properties: { layer, entity: 'LWPOLYLINE' },
          });
        }
      }
      continue;
    }
    i += 2;
  }

  return { type: 'FeatureCollection', features };
}

function parseNmea(text: string): GeoFeatureCollection {
  const coords: number[][] = [];
  const dmmToDec = (val: string, dir: string): number => {
    const num = Number(val);
    if (!Number.isFinite(num)) return NaN;
    const deg = Math.floor(num / 100);
    const min = num - deg * 100;
    let dec = deg + min / 60;
    if (dir === 'S' || dir === 'W') dec = -dec;
    return dec;
  };

  for (const line of text.split(/\r?\n/)) {
    const parts = line.trim().split(',');
    if (parts[0]?.endsWith('GGA') && parts.length >= 6) {
      const lat = dmmToDec(parts[2], parts[3]);
      const lon = dmmToDec(parts[4], parts[5]);
      const alt = Number(parts[9]);
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        coords.push(Number.isFinite(alt) ? [lon, lat, alt] : [lon, lat]);
      }
    } else if (parts[0]?.endsWith('RMC') && parts[2] === 'A' && parts.length >= 7) {
      const lat = dmmToDec(parts[3], parts[4]);
      const lon = dmmToDec(parts[5], parts[6]);
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        coords.push([lon, lat]);
      }
    }
  }

  const features: GeoFeature[] = [];
  if (coords.length >= 2) {
    features.push({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: coords },
      properties: { source: 'NMEA 0183', points: coords.length },
    });
  } else if (coords.length === 1) {
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: coords[0] },
      properties: { source: 'NMEA 0183' },
    });
  }
  return { type: 'FeatureCollection', features };
}

function parseIgc(text: string): GeoFeatureCollection {
  const coords: number[][] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('B') || line.length < 35) continue;
    const latDeg = Number(line.slice(7, 9));
    const latMin = Number(line.slice(9, 14)) / 1000;
    const latDir = line[14];
    const lonDeg = Number(line.slice(15, 18));
    const lonMin = Number(line.slice(18, 23)) / 1000;
    const lonDir = line[23];
    const alt = Number(line.slice(30, 35));
    let lat = latDeg + latMin / 60;
    let lon = lonDeg + lonMin / 60;
    if (latDir === 'S') lat = -lat;
    if (lonDir === 'W') lon = -lon;
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      coords.push(Number.isFinite(alt) ? [lon, lat, alt] : [lon, lat]);
    }
  }
  return {
    type: 'FeatureCollection',
    features:
      coords.length >= 2
        ? [{ type: 'Feature', geometry: { type: 'LineString', coordinates: coords }, properties: { source: 'FAI/IGC Flight Track' } }]
        : [],
  };
}

function parseAsciiGrid(text: string) {
  const lines = text.trim().split(/\r?\n/);
  const meta: Record<string, number> = {};
  let dataStart = 0;
  for (let i = 0; i < Math.min(10, lines.length); i++) {
    const parts = lines[i].trim().split(/\s+/);
    if (parts.length === 2 && Number.isFinite(Number(parts[1]))) {
      meta[parts[0].toLowerCase()] = Number(parts[1]);
      dataStart = i + 1;
    } else break;
  }
  const values: number[][] = [];
  for (let i = dataStart; i < lines.length; i++) {
    const row = lines[i]
      .trim()
      .split(/\s+/)
      .map(Number)
      .filter((n) => !Number.isNaN(n));
    if (row.length > 0) values.push(row);
  }
  return {
    ncols: meta.ncols ?? (values[0]?.length || 0),
    nrows: meta.nrows ?? values.length,
    xllcorner: meta.xllcorner ?? meta.xllcenter ?? 0,
    yllcorner: meta.yllcorner ?? meta.yllcenter ?? 0,
    cellsize: meta.cellsize ?? 1,
    nodata: meta.nodata_value ?? -9999,
    values,
  };
}

// ---------- Master File Loader (supports batch + ZIP + multi-file Shapefiles + Rasters) ----------

export async function parseUploadedFiles(files: File[]): Promise<ParsedDataset[]> {
  const datasets: ParsedDataset[] = [];
  const looseFiles: { name: string; folder?: string; fullPath?: string; buffer: ArrayBuffer; file?: File }[] = [];

  const extractFolderFromPath = (p: string): string | undefined => {
    const clean = p.replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = clean.split('/').filter(Boolean);
    if (parts.length < 2) return undefined;
    return parts[parts.length - 2];
  };

  const unpackZip = async (buf: ArrayBuffer, archiveName: string) => {
    const zip = await JSZip.loadAsync(buf);
    const entries = Object.values(zip.files).filter((e) => !e.dir);

    // Check if this zip contains a Shapefile (.shp)
    const hasShp = entries.some((e) => e.name.toLowerCase().endsWith('.shp'));
    if (hasShp) {
      try {
        let detectedCrs = 'EPSG:4326';
        const prjEntry = entries.find((e) => e.name.toLowerCase().endsWith('.prj'));
        if (prjEntry) {
          const prjText = await prjEntry.async('text');
          detectedCrs = detectCrsFromPrj(prjText);
        }
        const parsed = await shp(buf);
        const collections = Array.isArray(parsed) ? parsed : [parsed];
        for (const col of collections) {
          const fc = col as unknown as GeoFeatureCollection;
          datasets.push(
            summarizeVector(
              (col as { fileName?: string }).fileName || stripExtension(archiveName),
              'ESRI Shapefile',
              fc,
              detectedCrs
            )
          );
        }
        return;
      } catch (err) {
        datasets.push(
          summarizeVector(archiveName, 'ESRI Shapefile', { type: 'FeatureCollection', features: [] }, 'EPSG:4326', [
            `Shapefile parse warning: ${err instanceof Error ? err.message : String(err)}`,
          ])
        );
        return;
      }
    }

    // Otherwise unpack files (recursively unpack nested ZIPs!)
    for (const entry of entries) {
      const innerBuf = await entry.async('arraybuffer');
      const innerExt = getExtension(entry.name);
      if (innerExt === '.zip' || innerExt === '.shz' || innerExt === '.shp.zip') {
        await unpackZip(innerBuf, entry.name);
      } else {
        looseFiles.push({
          name: entry.name.split('/').pop() || entry.name,
          folder: extractFolderFromPath(entry.name),
          fullPath: entry.name,
          buffer: innerBuf,
        });
      }
    }
  };

  for (const file of files) {
    const ext = getExtension(file.name);
    const buf = await file.arrayBuffer();
    const relPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || '';
    if (ext === '.zip' || ext === '.shz' || ext === '.shp.zip') {
      await unpackZip(buf, file.name);
    } else {
      looseFiles.push({
        name: file.name,
        folder: relPath ? extractFolderFromPath(relPath) : undefined,
        fullPath: relPath || file.name,
        buffer: buf,
        file,
      });
    }
  }

  // Group multi-file Shapefiles uploaded side-by-side (.shp + .dbf + .shx + .prj)
  const shpBases = new Set(
    looseFiles
      .filter((f) => getExtension(f.name) === '.shp')
      .map((f) => stripExtension(f.name).toLowerCase())
  );

  const consumed = new Set<string>();
  for (const base of shpBases) {
    const group = looseFiles.filter(
      (f) => stripExtension(f.name).toLowerCase() === base
    );
    const zip = new JSZip();
    let detectedCrs = 'EPSG:4326';
    for (const part of group) {
      consumed.add(part.name);
      zip.file(part.name, part.buffer);
      if (getExtension(part.name) === '.prj') {
        detectedCrs = detectCrsFromPrj(new TextDecoder().decode(part.buffer));
      }
    }
    const zipBuf = await zip.generateAsync({ type: 'arraybuffer' });
    try {
      const parsed = await shp(zipBuf);
      const col = Array.isArray(parsed) ? parsed[0] : parsed;
      datasets.push(
        summarizeVector(
          base,
          'ESRI Shapefile',
          col as unknown as GeoFeatureCollection,
          detectedCrs
        )
      );
    } catch (err) {
      datasets.push(
        summarizeVector(base, 'ESRI Shapefile', { type: 'FeatureCollection', features: [] }, detectedCrs, [
          `Could not parse Shapefile "${base}": make sure .shp and .dbf are uploaded together. (${err instanceof Error ? err.message : String(err)})`,
        ])
      );
    }
  }

  // World files map for raster images (.pgw, .jgw, .tfw, .wld)
  const worldFiles = new Map<string, string>();
  for (const f of looseFiles) {
    const ext = getExtension(f.name);
    if (['.pgw', '.jgw', '.tfw', '.wld', '.gfw', '.bpw'].includes(ext)) {
      worldFiles.set(stripExtension(f.name).toLowerCase(), new TextDecoder().decode(f.buffer));
      consumed.add(f.name);
    }
  }

  // Parse remaining individual files
  for (const item of looseFiles) {
    if (consumed.has(item.name)) continue;
    const ext = getExtension(item.name);
    const baseName = stripExtension(item.name);

    // KMZ
    if (ext === '.kmz') {
      const zip = await JSZip.loadAsync(item.buffer);
      const kmlEntry = Object.values(zip.files).find((e) => e.name.toLowerCase().endsWith('.kml'));
      if (kmlEntry) {
        const kmlText = await kmlEntry.async('text');
        datasets.push(summarizeVector(baseName, 'KMZ (Compressed KML)', parseKml(kmlText), 'EPSG:4326'));
      }
      continue;
    }

    // KML
    if (ext === '.kml') {
      const text = new TextDecoder().decode(item.buffer);
      datasets.push(summarizeVector(baseName, 'KML', parseKml(text), 'EPSG:4326'));
      continue;
    }

    // GPX
    if (ext === '.gpx') {
      const text = new TextDecoder().decode(item.buffer);
      datasets.push(summarizeVector(baseName, 'GPX', parseGpx(text), 'EPSG:4326'));
      continue;
    }

    // GeoJSON / JSON / TopoJSON / EsriJSON / Google Timeline
    if (['.geojson', '.json', '.topojson', '.jsonfg'].includes(ext)) {
      const text = new TextDecoder().decode(item.buffer);
      try {
        const obj = JSON.parse(text);
        if (obj.type === 'FeatureCollection') {
          const fcWithMeta: GeoFeatureCollection = {
            type: 'FeatureCollection',
            features: (obj.features || []).map((f: GeoFeature) => ({
              ...f,
              properties: {
                ...(item.folder && !f.properties?.folder && !f.properties?.Folder ? { folder: item.folder } : {}),
                ...(!f.properties?.json_name ? { json_name: baseName } : {}),
                ...(f.properties || {}),
              },
            })),
          };
          const ds = summarizeVector(baseName, ext === '.jsonfg' ? 'OGC JSON-FG' : 'GeoJSON', fcWithMeta, 'EPSG:4326');
          ds.sourceFolder = item.folder;
          ds.sourceFileName = item.name;
          datasets.push(ds);
        } else if (obj.type === 'Feature') {
          const fcWithMeta: GeoFeatureCollection = {
            type: 'FeatureCollection',
            features: [
              {
                ...obj,
                properties: {
                  ...(item.folder && !obj.properties?.folder && !obj.properties?.Folder ? { folder: item.folder } : {}),
                  ...(!obj.properties?.json_name ? { json_name: baseName } : {}),
                  ...(obj.properties || {}),
                },
              },
            ],
          };
          const ds = summarizeVector(baseName, 'GeoJSON', fcWithMeta, 'EPSG:4326');
          ds.sourceFolder = item.folder;
          ds.sourceFileName = item.name;
          datasets.push(ds);
        } else if (Array.isArray(obj.features) && obj.features[0]?.attributes) {
          // Esri JSON
          const features: GeoFeature[] = obj.features.map((ef: { attributes: Record<string, unknown>; geometry?: { x?: number; y?: number; rings?: number[][][]; paths?: number[][][] } }) => {
            let geom = null;
            if (ef.geometry?.x !== undefined && ef.geometry?.y !== undefined) {
              geom = { type: 'Point', coordinates: [ef.geometry.x, ef.geometry.y] };
            } else if (ef.geometry?.rings) {
              geom = { type: 'Polygon', coordinates: ef.geometry.rings };
            } else if (ef.geometry?.paths) {
              geom = { type: 'MultiLineString', coordinates: ef.geometry.paths };
            }
            return { type: 'Feature', geometry: geom, properties: ef.attributes || {} };
          });
          datasets.push(summarizeVector(baseName, 'Esri JSON', { type: 'FeatureCollection', features }, 'EPSG:4326'));
        } else if (Array.isArray(obj.locations)) {
          // Google Location History Timeline JSON
          const features: GeoFeature[] = obj.locations
            .filter((l: { latitudeE7?: number; longitudeE7?: number }) => l.latitudeE7 && l.longitudeE7)
            .slice(0, 5000)
            .map((l: { latitudeE7: number; longitudeE7: number; timestamp?: string; accuracy?: number }) => ({
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [l.longitudeE7 / 1e7, l.latitudeE7 / 1e7] },
              properties: { timestamp: l.timestamp ?? '', accuracy: l.accuracy ?? null },
            }));
          datasets.push(summarizeVector(baseName, 'Google Location History JSON', { type: 'FeatureCollection', features }, 'EPSG:4326'));
        } else {
          datasets.push(summarizeVector(baseName, 'JSON', { type: 'FeatureCollection', features: [] }, 'EPSG:4326', ['Unrecognized JSON structure.']));
        }
      } catch (e) {
        datasets.push(summarizeVector(baseName, 'JSON', { type: 'FeatureCollection', features: [] }, 'EPSG:4326', [`Invalid JSON: ${e instanceof Error ? e.message : String(e)}`]));
      }
      continue;
    }

    // GeoJSONL / NDJSON
    if (['.geojsonl', '.geojsons', '.ndjson'].includes(ext)) {
      const text = new TextDecoder().decode(item.buffer);
      const features: GeoFeature[] = [];
      for (const line of text.split(/\r?\n/)) {
        const t = line.trim();
        if (!t) continue;
        try {
          const obj = JSON.parse(t);
          if (obj.type === 'Feature') features.push(obj);
        } catch {
          // ignore malformed line
        }
      }
      datasets.push(summarizeVector(baseName, 'GeoJSONL (NDJSON)', { type: 'FeatureCollection', features }, 'EPSG:4326'));
      continue;
    }

    // CSV / WKT / TXT
    if (['.csv', '.wkt'].includes(ext)) {
      const text = new TextDecoder().decode(item.buffer);
      const { headers, rows } = parseCsvRows(text);
      const { fc, warnings } = tableRowsToGeoJSON(headers, rows);
      datasets.push(summarizeVector(baseName, ext === '.wkt' ? 'WKT Table' : 'CSV Table', fc, 'EPSG:4326', warnings));
      continue;
    }

    // Excel / ODS
    if (['.xlsx', '.xls', '.ods'].includes(ext)) {
      const wb = XLSX.read(item.buffer, { type: 'array' });
      const sheetName = wb.SheetNames[0];
      const sheet = wb.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
      const headers = rows.length > 0 ? Object.keys(rows[0]) : [];
      const { fc, warnings } = tableRowsToGeoJSON(headers, rows);
      datasets.push(summarizeVector(baseName, ext.toUpperCase().slice(1) + ' Spreadsheet', fc, 'EPSG:4326', warnings));
      continue;
    }

    // AutoCAD DXF
    if (ext === '.dxf') {
      const text = new TextDecoder().decode(item.buffer);
      datasets.push(summarizeVector(baseName, 'AutoCAD DXF', parseDxf(text), 'EPSG:4326'));
      continue;
    }

    // NMEA 0183
    if (['.nmea', '.nme', '.log'].includes(ext)) {
      const text = new TextDecoder().decode(item.buffer);
      datasets.push(summarizeVector(baseName, 'NMEA 0183', parseNmea(text), 'EPSG:4326'));
      continue;
    }

    // FAI / IGC
    if (ext === '.igc') {
      const text = new TextDecoder().decode(item.buffer);
      datasets.push(summarizeVector(baseName, 'FAI/IGC Flight Recorder', parseIgc(text), 'EPSG:4326'));
      continue;
    }

    // MapInfo Interchange Format (.mif + optional .mid)
    if (ext === '.mif') {
      const mifText = new TextDecoder().decode(item.buffer);
      const midEntry = looseFiles.find(
        (other) => other.name.toLowerCase().replace(/\.[^.]+$/, '') === baseName.toLowerCase() && getExtension(other.name) === '.mid'
      );
      const midText = midEntry ? new TextDecoder().decode(midEntry.buffer) : undefined;
      datasets.push(summarizeVector(baseName, 'MapInfo MIF/MID', parseMapInfoMif(mifText, midText), 'EPSG:4326'));
      continue;
    }
    if (ext === '.mid') continue;

    // OziExplorer (.plt, .wpt, .rte)
    if (['.plt', '.wpt', '.rte'].includes(ext)) {
      const text = new TextDecoder().decode(item.buffer);
      datasets.push(summarizeVector(baseName, `OziExplorer (${ext.toUpperCase()})`, parseOziExplorer(text, ext), 'EPSG:4326'));
      continue;
    }

    // TomTom Itineraries (.itn)
    if (ext === '.itn') {
      const text = new TextDecoder().decode(item.buffer);
      datasets.push(summarizeVector(baseName, 'TomTom Itinerary', parseTomTomItn(text), 'EPSG:4326'));
      continue;
    }

    // TomTom POI Binary (.ov2)
    if (ext === '.ov2') {
      datasets.push(summarizeVector(baseName, 'TomTom POI (OV2)', parseTomTomOv2(item.buffer), 'EPSG:4326'));
      continue;
    }

    // OpenJUMP JML (.jml)
    if (ext === '.jml') {
      const text = new TextDecoder().decode(item.buffer);
      datasets.push(summarizeVector(baseName, 'OpenJUMP JML', parseOpenJumpJml(text), 'EPSG:4326'));
      continue;
    }

    // Map Markup Language (.mapml)
    if (ext === '.mapml') {
      const text = new TextDecoder().decode(item.buffer);
      datasets.push(summarizeVector(baseName, 'MapML', parseMapMl(text), 'EPSG:4326'));
      continue;
    }

    // GeoSVG (.svg)
    if (ext === '.svg') {
      const text = new TextDecoder().decode(item.buffer);
      datasets.push(summarizeVector(baseName, 'GeoSVG', parseGeoSvg(text), 'EPSG:4326'));
      continue;
    }

    // SRTM HGT Elevation Raster (.hgt)
    if (ext === '.hgt') {
      const grid = parseSrtmHgt(item.buffer, item.name);
      if (grid) {
        datasets.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          name: baseName,
          sourceFormat: 'SRTM HGT Elevation',
          dataType: 'raster',
          detectedCrs: 'EPSG:4326',
          featureCount: grid.ncols * grid.nrows,
          geometryTypes: ['Raster Grid'],
          columns: [],
          rasterInfo: {
            fileName: item.name,
            mimeType: 'application/octet-stream',
            width: grid.ncols,
            height: grid.nrows,
            asciiGrid: grid,
          },
          warnings: [],
        });
        continue;
      }
    }

    // Golden Software Surfer ASCII Grid (.grd DSAA) OR Surfer 7 Binary Grid (.grd DSRB)
    if (ext === '.grd') {
      const binGrid = parseSurfer7BinaryGrd(item.buffer);
      if (binGrid) {
        datasets.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          name: baseName,
          sourceFormat: 'Golden Software Surfer 7 Binary Grid',
          dataType: 'raster',
          detectedCrs: 'EPSG:4326',
          featureCount: binGrid.ncols * binGrid.nrows,
          geometryTypes: ['Raster Grid'],
          columns: [],
          rasterInfo: {
            fileName: item.name,
            mimeType: 'application/octet-stream',
            width: binGrid.ncols,
            height: binGrid.nrows,
            asciiGrid: binGrid,
          },
          warnings: [],
        });
        continue;
      }
      const text = new TextDecoder().decode(item.buffer);
      const grid = parseSurferAsciiGrd(text);
      if (grid) {
        datasets.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          name: baseName,
          sourceFormat: 'Golden Software ASCII Grid (DSAA)',
          dataType: 'raster',
          detectedCrs: 'EPSG:4326',
          featureCount: grid.ncols * grid.nrows,
          geometryTypes: ['Raster Grid'],
          columns: [],
          rasterInfo: {
            fileName: item.name,
            mimeType: 'text/plain',
            width: grid.ncols,
            height: grid.nrows,
            asciiGrid: grid,
          },
          warnings: [],
        });
        continue;
      }
    }

    // Garmin FIT Binary (.fit)
    if (ext === '.fit') {
      datasets.push(summarizeVector(baseName, 'Garmin FIT', parseGarminFit(item.buffer), 'EPSG:4326'));
      continue;
    }

    // OpenStreetMap XML (.osm)
    if (ext === '.osm') {
      const text = new TextDecoder().decode(item.buffer);
      datasets.push(summarizeVector(baseName, 'OpenStreetMap XML', parseOsmXml(text), 'EPSG:4326'));
      continue;
    }

    // Geoconcept Export (.gxt)
    if (ext === '.gxt') {
      const text = new TextDecoder().decode(item.buffer);
      datasets.push(summarizeVector(baseName, 'Geoconcept GXT', parseGeoconceptGxt(text), 'EPSG:4326'));
      continue;
    }

    // WAsP Terrain Contours (.map) OR OziExplorer MAP Calibration (.map)
    if (ext === '.map') {
      const text = new TextDecoder().decode(item.buffer);
      if (text.includes('OziExplorer Map Data File') || text.includes('MMPLL,')) {
        datasets.push(summarizeVector(baseName, 'OziExplorer MAP Calibration', parseOziMapCalibration(text), 'EPSG:4326'));
      } else {
        datasets.push(summarizeVector(baseName, 'WAsP .map', parseWaspMap(text), 'EPSG:4326'));
      }
      continue;
    }

    // Arc/Info E00 ASCII Coverage (.e00)
    if (ext === '.e00') {
      const text = new TextDecoder().decode(item.buffer);
      datasets.push(summarizeVector(baseName, 'Arc/Info E00 Coverage', parseArcInfoE00(text), 'EPSG:4326'));
      continue;
    }

    // CityGML (.citygml)
    if (ext === '.citygml') {
      const text = new TextDecoder().decode(item.buffer);
      datasets.push(summarizeVector(baseName, 'CityGML', parseCityGml(text), 'EPSG:4326'));
      continue;
    }

    // VDV-451 / VDV-452 Public Transport (.x10)
    if (ext === '.x10') {
      const text = new TextDecoder().decode(item.buffer);
      datasets.push(summarizeVector(baseName, 'VDV-451 / VDV-452', parseVdv451(text), 'EPSG:4326'));
      continue;
    }

    // DeLorme GPL Track Log (.gpl)
    if (ext === '.gpl') {
      datasets.push(summarizeVector(baseName, 'DeLorme GPL', parseDeLormeGpl(item.buffer), 'EPSG:4326'));
      continue;
    }

    // GDAL Virtual Raster (.vrt)
    if (ext === '.vrt') {
      const text = new TextDecoder().decode(item.buffer);
      datasets.push(summarizeVector(baseName, 'GDAL Virtual Raster (VRT)', parseGdalVrtFootprint(text, baseName), 'EPSG:4326'));
      continue;
    }

    // HF2 Heightfield (.hf2)
    if (ext === '.hf2') {
      const grid = parseHf2(item.buffer);
      if (grid) {
        datasets.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          name: baseName,
          sourceFormat: 'HF2 Heightfield',
          dataType: 'raster',
          detectedCrs: 'EPSG:4326',
          featureCount: grid.ncols * grid.nrows,
          geometryTypes: ['Raster Grid'],
          columns: [],
          rasterInfo: {
            fileName: item.name,
            mimeType: 'application/octet-stream',
            width: grid.ncols,
            height: grid.nrows,
            asciiGrid: grid,
          },
          warnings: [],
        });
        continue;
      }
    }

    // Terragen Terrain (.ter, .terrain)
    if (ext === '.ter' || ext === '.terrain') {
      const grid = parseTerragenTer(item.buffer);
      if (grid) {
        datasets.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          name: baseName,
          sourceFormat: 'Terragen Terrain',
          dataType: 'raster',
          detectedCrs: 'EPSG:4326',
          featureCount: grid.ncols * grid.nrows,
          geometryTypes: ['Raster Grid'],
          columns: [],
          rasterInfo: {
            fileName: item.name,
            mimeType: 'application/octet-stream',
            width: grid.ncols,
            height: grid.nrows,
            asciiGrid: grid,
          },
          warnings: [],
        });
        continue;
      }
    }

    // Military Elevation Data DTED (.dt0, .dt1, .dt2)
    if (['.dt0', '.dt1', '.dt2'].includes(ext)) {
      const grid = parseDted(item.buffer);
      if (grid) {
        datasets.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          name: baseName,
          sourceFormat: `Military DTED (${ext.toUpperCase()})`,
          dataType: 'raster',
          detectedCrs: 'EPSG:4326',
          featureCount: grid.ncols * grid.nrows,
          geometryTypes: ['Raster Grid'],
          columns: [],
          rasterInfo: {
            fileName: item.name,
            mimeType: 'application/octet-stream',
            width: grid.ncols,
            height: grid.nrows,
            asciiGrid: grid,
          },
          warnings: [],
        });
        continue;
      }
    }

    // ENVI / ESRI Header-Labelled Raw Raster (.bil, .bsq, .bip + .hdr)
    if (['.bil', '.bsq', '.bip'].includes(ext)) {
      const hdrEntry = looseFiles.find(
        (other) => other.name.toLowerCase().replace(/\.[^.]+$/, '') === baseName.toLowerCase() && getExtension(other.name) === '.hdr'
      );
      if (hdrEntry) {
        const hdrText = new TextDecoder().decode(hdrEntry.buffer);
        const grid = parseEnviRawRaster(item.buffer, hdrText);
        if (grid) {
          datasets.push({
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            name: baseName,
            sourceFormat: `ENVI / ESRI Raw (${ext.toUpperCase()})`,
            dataType: 'raster',
            detectedCrs: 'EPSG:4326',
            featureCount: grid.ncols * grid.nrows,
            geometryTypes: ['Raster Grid'],
            columns: [],
            rasterInfo: {
              fileName: item.name,
              mimeType: 'application/octet-stream',
              width: grid.ncols,
              height: grid.nrows,
              asciiGrid: grid,
            },
            warnings: [],
          });
          continue;
        }
      }
    }

    // SOSI Norway (.sos)
    if (ext === '.sos') {
      const text = new TextDecoder().decode(item.buffer);
      datasets.push(summarizeVector(baseName, 'SOSI (Norway)', parseSosi(text), 'EPSG:4326'));
      continue;
    }

    // INTERLIS 1 (.itf)
    if (ext === '.itf') {
      const text = new TextDecoder().decode(item.buffer);
      datasets.push(summarizeVector(baseName, 'INTERLIS 1 (ITF)', parseInterlisItf(text), 'EPSG:4326'));
      continue;
    }

    // ZMap Plus Grid (.zmap, .dat)
    if (ext === '.zmap' || ext === '.dat') {
      const text = new TextDecoder().decode(item.buffer);
      const grid = parseZmapGrid(text);
      if (grid) {
        datasets.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          name: baseName,
          sourceFormat: 'ZMap Plus Grid',
          dataType: 'raster',
          detectedCrs: 'EPSG:4326',
          featureCount: grid.ncols * grid.nrows,
          geometryTypes: ['Raster Grid'],
          columns: [],
          rasterInfo: {
            fileName: item.name,
            mimeType: 'text/plain',
            width: grid.ncols,
            height: grid.nrows,
            asciiGrid: grid,
          },
          warnings: [],
        });
        continue;
      }
    }

    // VTP Binary Terrain (.bt)
    if (ext === '.bt') {
      const grid = parseVtpBt(item.buffer);
      if (grid) {
        datasets.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          name: baseName,
          sourceFormat: 'VTP Binary Terrain (BT)',
          dataType: 'raster',
          detectedCrs: 'EPSG:4326',
          featureCount: grid.ncols * grid.nrows,
          geometryTypes: ['Raster Grid'],
          columns: [],
          rasterInfo: {
            fileName: item.name,
            mimeType: 'application/octet-stream',
            width: grid.ncols,
            height: grid.nrows,
            asciiGrid: grid,
          },
          warnings: [],
        });
        continue;
      }
    }

    // Netpbm Portable Any Map (.pnm, .pgm, .ppm, .pbm)
    if (['.pnm', '.pgm', '.ppm', '.pbm'].includes(ext)) {
      const grid = parseNetpbm(item.buffer);
      if (grid) {
        datasets.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          name: baseName,
          sourceFormat: `Netpbm (${ext.toUpperCase()})`,
          dataType: 'raster',
          detectedCrs: 'EPSG:4326',
          featureCount: grid.ncols * grid.nrows,
          geometryTypes: ['Raster Grid'],
          columns: [],
          rasterInfo: {
            fileName: item.name,
            mimeType: 'application/octet-stream',
            width: grid.ncols,
            height: grid.nrows,
            asciiGrid: grid,
          },
          warnings: [],
        });
        continue;
      }
    }

    // Garmin MapSource Text (.txt with Waypoint/Trackpoint tab-delimited)
    if (ext === '.txt') {
      const text = new TextDecoder().decode(item.buffer);
      if (text.includes('Waypoint\t') || text.includes('Trackpoint\t')) {
        datasets.push(summarizeVector(baseName, 'Garmin MapSource Text', parseGarminMapSourceTxt(text), 'EPSG:4326'));
        continue;
      }
    }

    // Mapfactor Navigator XML (.xml with routing_points)
    if (ext === '.xml') {
      const text = new TextDecoder().decode(item.buffer);
      if (text.includes('routing_points') || text.includes('<departure') || text.includes('<destination')) {
        datasets.push(summarizeVector(baseName, 'Mapfactor Navigator XML', parseMapfactorXml(text), 'EPSG:4326'));
        continue;
      }
    }

    // ASCII Grid Raster (.asc) OR TomTom POI ASCII (.asc)
    if (ext === '.asc') {
      const text = new TextDecoder().decode(item.buffer);
      if (/^\s*ncols\s+\d+/i.test(text)) {
        const grid = parseAsciiGrid(text);
        datasets.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          name: baseName,
          sourceFormat: 'Arc/Info ASCII Grid',
          dataType: 'raster',
          detectedCrs: 'EPSG:4326',
          featureCount: grid.ncols * grid.nrows,
          geometryTypes: ['Raster Grid'],
          columns: [],
          rasterInfo: {
            fileName: item.name,
            mimeType: 'text/plain',
            width: grid.ncols,
            height: grid.nrows,
            asciiGrid: grid,
          },
          warnings: [],
        });
        continue;
      }
      // Otherwise parse as TomTom POI ASCII (lon, lat, "name")
      const { headers, rows } = parseCsvRows(text);
      const features: GeoFeature[] = [];
      const rawLines = text.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith(';'));
      for (const line of rawLines) {
        const m = line.match(/^\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*"?([^"]*)"?/);
        if (m) {
          features.push({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [parseFloat(m[1]), parseFloat(m[2])] },
            properties: { Name: m[3] || 'TomTom POI' },
          });
        }
      }
      if (features.length > 0) {
        datasets.push(summarizeVector(baseName, 'TomTom POI ASCII', { type: 'FeatureCollection', features }, 'EPSG:4326'));
        continue;
      }
      const { fc, warnings } = tableRowsToGeoJSON(headers, rows);
      datasets.push(summarizeVector(baseName, 'ASCII Table', fc, 'EPSG:4326', warnings));
      continue;
    }

    // Raster Images (PNG, JPEG, WebP, BMP, GIF, GeoTIFF)
    if (['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.tif', '.tiff'].includes(ext)) {
      const mimeMap: Record<string, string> = {
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.webp': 'image/webp',
        '.bmp': 'image/bmp',
        '.gif': 'image/gif',
        '.tif': 'image/tiff',
        '.tiff': 'image/tiff',
      };
      const mimeType = mimeMap[ext] || 'application/octet-stream';
      const blob = new Blob([item.buffer], { type: mimeType });
      const dataUrl = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.readAsDataURL(blob);
      });
      const wf = worldFiles.get(baseName.toLowerCase());
      datasets.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name: baseName,
        sourceFormat: ext.includes('tif') ? 'GeoTIFF' : ext.toUpperCase().slice(1) + ' Raster',
        dataType: 'raster',
        detectedCrs: 'EPSG:4326',
        featureCount: 1,
        geometryTypes: ['Raster'],
        columns: [],
        rasterInfo: {
          fileName: item.name,
          mimeType,
          dataUrl,
          worldFile: wf,
        },
        warnings: wf ? [] : ['No world file (.pgw/.jgw/.tfw) attached — georeferencing will be preserved only if embedded.'],
      });
      continue;
    }

    // Fallback: try CSV/text
    const text = new TextDecoder().decode(item.buffer);
    const { headers, rows } = parseCsvRows(text);
    const { fc, warnings } = tableRowsToGeoJSON(headers, rows);
    datasets.push(
      summarizeVector(baseName, `File (${ext || 'unknown'})`, fc, 'EPSG:4326', [
        ...warnings,
        `Parsed "${item.name}" using generic table reader.`,
      ])
    );
  }

  const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
  const perDatasetBytes = Math.round(totalBytes / Math.max(1, datasets.length));
  for (const ds of datasets) {
    if (!ds.sizeBytes) ds.sizeBytes = perDatasetBytes;
  }

  return datasets;
}

// ---------- Writers / Converters ----------

function escapeCsv(val: unknown, delimiter: string): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (s.includes(delimiter) || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function escapeXml(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getRepresentativePoint(geom: { type: string; coordinates?: unknown }): [number, number] | null {
  if (!geom || !geom.coordinates) return null;
  if (geom.type === 'Point') {
    const c = geom.coordinates as number[];
    return [c[0], c[1]];
  }
  // Average first ring or line for centroid approximation
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pts: number[][] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const collect = (c: any) => {
    if (!Array.isArray(c)) return;
    if (c.length >= 2 && typeof c[0] === 'number' && typeof c[1] === 'number') {
      pts.push(c);
      return;
    }
    for (const item of c) collect(item);
  };
  collect(geom.coordinates);
  if (pts.length === 0) return null;
  const sumX = pts.reduce((a, b) => a + b[0], 0);
  const sumY = pts.reduce((a, b) => a + b[1], 0);
  return [sumX / pts.length, sumY / pts.length];
}

const GEOGRAPHIC_CRS_SET = new Set([
  'EPSG:4326',
  'EPSG:4258',
  'EPSG:4269',
  'EPSG:4267',
  'EPSG:4283',
  'EPSG:4674',
]);

function getLayerGroupName(f: GeoFeature): string {
  const layerProp = f.properties?.layer || f.properties?.Layer;
  if (typeof layerProp === 'string' && layerProp.trim()) {
    return layerProp.trim().replace(/[^a-zA-Z0-9_\- ]/g, '_').slice(0, 28);
  }
  const type = f.geometry?.type ?? 'Attributes';
  if (type === 'Point' || type === 'MultiPoint') return 'Points';
  if (type === 'LineString' || type === 'MultiLineString') return 'Lines';
  if (type === 'Polygon' || type === 'MultiPolygon') return 'Polygons';
  return type;
}

function extractVertices(geom: { type: string; coordinates?: unknown }): number[][] {
  if (!geom || !geom.coordinates) return [];
  if (geom.type === 'Point') return [geom.coordinates as number[]];
  if (geom.type === 'MultiPoint' || geom.type === 'LineString') {
    return geom.coordinates as number[][];
  }
  if (geom.type === 'MultiLineString') {
    return (geom.coordinates as number[][][]).flat();
  }
  if (geom.type === 'Polygon') {
    return (geom.coordinates as number[][][])[0] || [];
  }
  if (geom.type === 'MultiPolygon') {
    return (geom.coordinates as number[][][][]).flatMap((p) => p[0] || []);
  }
  return [];
}

function buildCleanTable(
  fc: GeoFeatureCollection,
  appliedCrs: string,
  opts: CsvExportOptions
): { headers: string[]; rows: Record<string, string | number>[] } {
  const isGeographic = GEOGRAPHIC_CRS_SET.has(appliedCrs.toUpperCase());
  const xHeader = isGeographic ? 'Longitude' : 'X';
  const yHeader = isGeographic ? 'Latitude' : 'Y';
  const expand = opts.expandVertices !== false && opts.geometryMode === 'xy';

  // Detect if any feature has Z/elevation
  let hasZ = false;
  let hasMultiVertex = false;
  for (const f of fc.features) {
    const verts = extractVertices(f.geometry);
    if (verts.length > 1) hasMultiVertex = true;
    if (verts.some((v) => v.length > 2 && Number.isFinite(v[2]))) hasZ = true;
  }

  const rawKeys = Array.from(
    new Set(fc.features.flatMap((f) => Object.keys(f.properties || {})))
  );
  const nameKey = rawKeys.find((k) => k.toLowerCase() === 'name');
  const lsdPropKey = rawKeys.find((k) => k.toLowerCase() === 'lsd');
  const extraKeys = rawKeys.filter((k) => {
    const low = k.toLowerCase();
    if (low === 'name' || low === 'lsd') return false;
    if (opts.geometryMode !== 'wkt' && ['longitude', 'latitude', 'lon', 'lng', 'lat'].includes(low)) {
      return false;
    }
    return true;
  });

  // Always compute WGS 84 mirror so LSD is accurate even when exporting in projected CRS
  let wgsFc = fc;
  try {
    if (appliedCrs.toUpperCase() !== 'EPSG:4326') {
      wgsFc = reprojectGeoJSON(fc, appliedCrs, 'EPSG:4326');
    }
  } catch {
    wgsFc = fc;
  }

  // Clean column order: Name -> Longitude -> Latitude -> LSD -> (Elevation) -> (Point_Order) -> (WKT) -> Everything else
  const headers: string[] = ['Name'];
  if (opts.geometryMode === 'xy' || opts.geometryMode === 'both') {
    headers.push(xHeader, yHeader);
  }
  headers.push('LSD');
  if (opts.geometryMode === 'xy' || opts.geometryMode === 'both') {
    if (hasZ) headers.push('Elevation');
    if (expand && hasMultiVertex) headers.push('Point_Order');
  }
  if (opts.geometryMode === 'wkt' || opts.geometryMode === 'both') {
    headers.push('WKT');
  }
  headers.push(...extraKeys);

  const rows: Record<string, string | number>[] = [];

  fc.features.forEach((f, fIdx) => {
    const baseName =
      (nameKey ? String(f.properties?.[nameKey] ?? '').trim() : '') ||
      `Feature ${fIdx + 1}`;
    const existingLsd = lsdPropKey ? String(f.properties?.[lsdPropKey] ?? '').trim() : '';
    const extraObj: Record<string, string> = {};
    for (const k of extraKeys) {
      extraObj[k] = String(f.properties?.[k] ?? '');
    }

    const wgsGeom = wgsFc.features[fIdx]?.geometry;

    if (expand) {
      const verts = extractVertices(f.geometry);
      const wgsVerts = extractVertices(wgsGeom);
      if (verts.length > 0) {
        verts.forEach((v, vIdx) => {
          const wv = wgsVerts[vIdx] ?? v;
          const computedLsd = gpsToLsd(wv[1], wv[0])?.parsed.normalized ?? existingLsd;
          const row: Record<string, string | number> = {
            Name: baseName,
            [xHeader]: Number(v[0].toFixed(opts.precision)),
            [yHeader]: Number(v[1].toFixed(opts.precision)),
            LSD: computedLsd,
          };
          if (hasZ) row.Elevation = v.length > 2 && Number.isFinite(v[2]) ? Number(v[2].toFixed(2)) : '';
          if (hasMultiVertex) row.Point_Order = vIdx + 1;
          Object.assign(row, extraObj);
          rows.push(row);
        });
        return;
      }
    }

    const pt = getRepresentativePoint(f.geometry);
    const wgsPt = getRepresentativePoint(wgsGeom);
    const computedLsd =
      (wgsPt ? gpsToLsd(wgsPt[1], wgsPt[0])?.parsed.normalized : '') || existingLsd;
    const row: Record<string, string | number> = { Name: baseName };
    if (opts.geometryMode === 'xy' || opts.geometryMode === 'both') {
      row[xHeader] = pt ? Number(pt[0].toFixed(opts.precision)) : '';
      row[yHeader] = pt ? Number(pt[1].toFixed(opts.precision)) : '';
    }
    row.LSD = computedLsd;
    if (opts.geometryMode === 'xy' || opts.geometryMode === 'both') {
      if (hasZ) {
        const verts = extractVertices(f.geometry);
        const z = verts[0]?.[2];
        row.Elevation = z !== undefined && Number.isFinite(z) ? Number(z.toFixed(2)) : '';
      }
    }
    if (opts.geometryMode === 'wkt' || opts.geometryMode === 'both') {
      const wkt = geometryToWkt(f.geometry);
      // Guard against Excel's 32,767 char per-cell limit
      row.WKT = wkt.length > 32000 ? `${wkt.slice(0, 31980)}... [truncated]` : wkt;
    }
    Object.assign(row, extraObj);
    rows.push(row);
  });

  return { headers, rows };
}

function tableToCsvString(
  headers: string[],
  rows: Record<string, string | number>[],
  opts: CsvExportOptions
): string {
  const lines = [headers.map((h) => escapeCsv(h, opts.delimiter)).join(opts.delimiter)];
  for (const r of rows) {
    lines.push(headers.map((h) => escapeCsv(r[h] ?? '', opts.delimiter)).join(opts.delimiter));
  }
  return (opts.includeBom ? '\uFEFF' : '') + lines.join('\r\n');
}

function groupFeaturesByLayer(fc: GeoFeatureCollection): Map<string, GeoFeatureCollection> {
  const groups = new Map<string, GeoFeature[]>();
  for (const f of fc.features) {
    const key = getLayerGroupName(f);
    const list = groups.get(key) ?? [];
    list.push(f);
    groups.set(key, list);
  }
  const result = new Map<string, GeoFeatureCollection>();
  for (const [k, features] of groups.entries()) {
    result.set(k, { type: 'FeatureCollection', features });
  }
  return result;
}

function toKml(fc: GeoFeatureCollection, name: string): string {
  const fmtCoords = (coords: number[][]) =>
    coords.map((c) => (c.length > 2 ? `${c[0]},${c[1]},${c[2]}` : `${c[0]},${c[1]},0`)).join(' ');

  const placemarks = fc.features.map((f, idx) => {
    const title = f.properties?.name || f.properties?.Name || `Feature ${idx + 1}`;
    const extData = Object.entries(f.properties || {})
      .map(
        ([k, v]) =>
          `        <Data name="${escapeXml(k)}"><value>${escapeXml(v)}</value></Data>`
      )
      .join('\n');

    let geomXml = '';
    const g = f.geometry;
    if (g?.type === 'Point') {
      geomXml = `<Point><coordinates>${fmtCoords([g.coordinates])}</coordinates></Point>`;
    } else if (g?.type === 'LineString') {
      geomXml = `<LineString><tessellate>1</tessellate><coordinates>${fmtCoords(g.coordinates)}</coordinates></LineString>`;
    } else if (g?.type === 'MultiLineString' && Array.isArray(g.coordinates)) {
      const lines = (g.coordinates as number[][][])
        .filter((seg) => seg.length >= 2)
        .map((seg) => `<LineString><tessellate>1</tessellate><coordinates>${fmtCoords(seg)}</coordinates></LineString>`)
        .join('');
      geomXml = lines.length > 0 ? `<MultiGeometry>${lines}</MultiGeometry>` : '';
    } else if (g?.type === 'Polygon') {
      const outer = `<outerBoundaryIs><LinearRing><coordinates>${fmtCoords(g.coordinates[0])}</coordinates></LinearRing></outerBoundaryIs>`;
      geomXml = `<Polygon>${outer}</Polygon>`;
    } else if (g?.type === 'MultiPoint' && Array.isArray(g.coordinates)) {
      const pts = (g.coordinates as number[][])
        .map((pt) => `<Point><coordinates>${fmtCoords([pt])}</coordinates></Point>`)
        .join('');
      geomXml = pts ? `<MultiGeometry>${pts}</MultiGeometry>` : '';
    } else if (g?.type === 'MultiPolygon' && Array.isArray(g.coordinates)) {
      const polys = (g.coordinates as number[][][][])
        .filter((p) => p[0]?.length >= 3)
        .map((p) => `<Polygon><outerBoundaryIs><LinearRing><coordinates>${fmtCoords(p[0])}</coordinates></LinearRing></outerBoundaryIs></Polygon>`)
        .join('');
      geomXml = polys ? `<MultiGeometry>${polys}</MultiGeometry>` : '';
    }

    return `    <Placemark>
      <name>${escapeXml(title)}</name>
      <styleUrl>#geocenterStyle</styleUrl>
      <ExtendedData>
${extData}
      </ExtendedData>
      ${geomXml}
    </Placemark>`;
  });

  const bbox = computeBbox(fc);
  const lookAtXml = bbox
    ? `    <LookAt>
      <longitude>${((bbox[0] + bbox[2]) / 2).toFixed(6)}</longitude>
      <latitude>${((bbox[1] + bbox[3]) / 2).toFixed(6)}</latitude>
      <altitude>0</altitude>
      <range>2500</range>
      <tilt>0</tilt>
      <heading>0</heading>
    </LookAt>`
    : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${escapeXml(name)}</name>
${lookAtXml}
    <Style id="geocenterStyle">
      <LineStyle><color>ff0c58ea</color><width>3</width></LineStyle>
      <PolyStyle><color>4d0ea5e9</color></PolyStyle>
    </Style>
${placemarks.join('\n')}
  </Document>
</kml>`;
}

function toGpx(fc: GeoFeatureCollection, name: string): string {
  const parts: string[] = [];
  for (const f of fc.features) {
    const g = f.geometry;
    const label = escapeXml(f.properties?.name || f.properties?.Name || 'Point');
    if (g?.type === 'Point') {
      const [lon, lat, ele] = g.coordinates;
      parts.push(
        `  <wpt lat="${lat}" lon="${lon}">${ele !== undefined ? `<ele>${ele}</ele>` : ''}<name>${label}</name></wpt>`
      );
    } else if (g?.type === 'LineString') {
      const pts = (g.coordinates as number[][])
        .map(([lon, lat, ele]) => `      <trkpt lat="${lat}" lon="${lon}">${ele !== undefined ? `<ele>${ele}</ele>` : ''}</trkpt>`)
        .join('\n');
      parts.push(`  <trk><name>${label}</name><trkseg>\n${pts}\n    </trkseg></trk>`);
    } else if (g?.type === 'MultiLineString' && Array.isArray(g.coordinates)) {
      const segs = (g.coordinates as number[][][])
        .filter((seg) => seg.length >= 2)
        .map((seg) => {
          const pts = seg
            .map(([lon, lat, ele]) => `      <trkpt lat="${lat}" lon="${lon}">${ele !== undefined ? `<ele>${ele}</ele>` : ''}</trkpt>`)
            .join('\n');
          return `    <trkseg>\n${pts}\n    </trkseg>`;
        })
        .join('\n');
      if (segs) parts.push(`  <trk><name>${label}</name>\n${segs}\n  </trk>`);
    }
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="My GeoCenter" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>${escapeXml(name)}</name></metadata>
${parts.join('\n')}
</gpx>`;
}

function toDxf(fc: GeoFeatureCollection): string {
  const entities: string[] = [];
  for (const f of fc.features) {
    const g = f.geometry;
    const layer = String(f.properties?.layer || 'GEOCENTER').replace(/\s+/g, '_');
    if (g?.type === 'Point') {
      entities.push(`0\nPOINT\n8\n${layer}\n10\n${g.coordinates[0]}\n20\n${g.coordinates[1]}\n30\n${g.coordinates[2] ?? 0}`);
    } else if (g?.type === 'LineString' && g.coordinates.length >= 2) {
      const verts = (g.coordinates as number[][])
        .map(([x, y]) => `10\n${x}\n20\n${y}`)
        .join('\n');
      entities.push(`0\nLWPOLYLINE\n8\n${layer}\n90\n${g.coordinates.length}\n70\n0\n${verts}`);
    } else if (g?.type === 'MultiLineString' && Array.isArray(g.coordinates)) {
      for (const seg of g.coordinates as number[][][]) {
        if (seg.length < 2) continue;
        const verts = seg.map(([x, y]) => `10\n${x}\n20\n${y}`).join('\n');
        entities.push(`0\nLWPOLYLINE\n8\n${layer}\n90\n${seg.length}\n70\n0\n${verts}`);
      }
    } else if (g?.type === 'Polygon' && g.coordinates[0]?.length >= 3) {
      const ring = g.coordinates[0] as number[][];
      const verts = ring.map(([x, y]) => `10\n${x}\n20\n${y}`).join('\n');
      entities.push(`0\nLWPOLYLINE\n8\n${layer}\n90\n${ring.length}\n70\n1\n${verts}`);
    }
  }
  return `0\nSECTION\n2\nHEADER\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n${entities.join('\n')}\n0\nENDSEC\n0\nEOF`;
}

function toGml(fc: GeoFeatureCollection, name: string): string {
  const members = fc.features.map((f, i) => {
    const g = f.geometry;
    let geom = '';
    if (g?.type === 'Point') {
      geom = `<gml:Point><gml:pos>${g.coordinates[0]} ${g.coordinates[1]}</gml:pos></gml:Point>`;
    } else if (g?.type === 'LineString') {
      const list = (g.coordinates as number[][]).map((c) => `${c[0]} ${c[1]}`).join(' ');
      geom = `<gml:LineString><gml:posList>${list}</gml:posList></gml:LineString>`;
    } else if (g?.type === 'Polygon') {
      const list = (g.coordinates[0] as number[][]).map((c) => `${c[0]} ${c[1]}`).join(' ');
      geom = `<gml:Polygon><gml:exterior><gml:LinearRing><gml:posList>${list}</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon>`;
    }
    const attrs = Object.entries(f.properties || {})
      .map(([k, v]) => `<app:${k.replace(/[^a-zA-Z0-9_]/g, '_')}>${escapeXml(v)}</app:${k.replace(/[^a-zA-Z0-9_]/g, '_')}>`)
      .join('');
    return `  <gml:featureMember><app:Feature gml:id="F${i + 1}"><app:geometry>${geom}</app:geometry>${attrs}</app:Feature></gml:featureMember>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<gml:FeatureCollection xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:app="https://mygeocenter.app/gml">
  <gml:name>${escapeXml(name)}</gml:name>
${members.join('\n')}
</gml:FeatureCollection>`;
}

function toGeoRss(fc: GeoFeatureCollection, name: string): string {
  const entries = fc.features.map((f, i) => {
    const pt = getRepresentativePoint(f.geometry);
    const title = escapeXml(f.properties?.name || `Feature ${i + 1}`);
    return `  <entry>
    <title>${title}</title>
    <id>urn:mygeocenter:feature:${i + 1}</id>
    ${pt ? `<georss:point>${pt[1]} ${pt[0]}</georss:point>` : ''}
  </entry>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:georss="http://www.georss.org/georss">
  <title>${escapeXml(name)}</title>
${entries.join('\n')}
</feed>`;
}

// ---------- Main Convert Function ----------

const FIXED_WGS84_TARGETS = new Set(['geojson', 'kml', 'kmz', 'gpx', 'geojsonseq', 'georss', 'topojson']);

export async function convertDataset(
  dataset: ParsedDataset,
  options: ConvertOptions
): Promise<ConvertResult> {
  const warnings: string[] = [];

  // Raster conversion branch
  if (dataset.dataType === 'raster' && dataset.rasterInfo) {
    return convertRasterDataset(dataset, options);
  }

  if (!dataset.geojson) {
    throw new Error('Dataset contains no vector features to convert.');
  }

  let appliedCrs = options.targetCrs;
  if (FIXED_WGS84_TARGETS.has(options.targetFormat) && appliedCrs !== 'EPSG:4326') {
    warnings.push(
      `${options.targetFormat.toUpperCase()} always uses EPSG:4326 (WGS 84). Coordinates were recalculated automatically.`
    );
    appliedCrs = 'EPSG:4326';
  }

  const reprojected: GeoFeatureCollection = enrichFeatureCollectionWithLsd(
    reprojectGeoJSON(dataset.geojson, options.sourceCrs, appliedCrs),
    appliedCrs
  );

  const csvOpts: CsvExportOptions = options.csv ?? {
    delimiter: ',',
    includeBom: true,
    geometryMode: 'xy',
    precision: 6,
    separateLayers: true,
    expandVertices: true,
  };

  switch (options.targetFormat) {
    case 'csv': {
      const layerGroups = groupFeaturesByLayer(reprojected);
      if (csvOpts.separateLayers !== false && layerGroups.size > 1) {
        const zip = new JSZip();
        const previewParts: string[] = [];
        let totalRows = 0;
        for (const [layerName, layerFc] of layerGroups.entries()) {
          const { headers, rows } = buildCleanTable(layerFc, appliedCrs, csvOpts);
          const csvText = tableToCsvString(headers, rows, csvOpts);
          const fileName = `${dataset.name}_${layerName}.csv`;
          zip.file(fileName, csvText);
          totalRows += rows.length;
          previewParts.push(`--- ${fileName} (${rows.length} rows) ---\n${csvText.slice(0, 1200)}`);
        }
        const blob = await zip.generateAsync({ type: 'blob' });
        return {
          fileName: `${dataset.name}_layers_csv.zip`,
          mimeType: 'application/zip',
          blob,
          textPreview: previewParts.join('\n\n').slice(0, 4000),
          appliedCrs,
          featureCount: totalRows,
          warnings,
        };
      }

      const { headers, rows } = buildCleanTable(reprojected, appliedCrs, csvOpts);
      const text = tableToCsvString(headers, rows, csvOpts);
      return {
        fileName: `${dataset.name}.csv`,
        mimeType: 'text/csv;charset=utf-8',
        blob: new Blob([text], { type: 'text/csv;charset=utf-8' }),
        textPreview: text.slice(0, 4000),
        appliedCrs,
        featureCount: rows.length,
        warnings,
      };
    }
    case 'wkt': {
      const wktOpts: CsvExportOptions = { ...csvOpts, geometryMode: 'wkt', expandVertices: false };
      const { headers, rows } = buildCleanTable(reprojected, appliedCrs, wktOpts);
      const text = tableToCsvString(headers, rows, wktOpts);
      return {
        fileName: `${dataset.name}.wkt.csv`,
        mimeType: 'text/csv;charset=utf-8',
        blob: new Blob([text], { type: 'text/csv;charset=utf-8' }),
        textPreview: text.slice(0, 4000),
        appliedCrs,
        featureCount: rows.length,
        warnings,
      };
    }
    case 'geojson': {
      const text = JSON.stringify(reprojected, null, 2);
      return {
        fileName: `${dataset.name}.geojson`,
        mimeType: 'application/geo+json',
        blob: new Blob([text], { type: 'application/geo+json' }),
        textPreview: text.slice(0, 4000),
        appliedCrs,
        featureCount: reprojected.features.length,
        warnings,
      };
    }
    case 'jsonfg': {
      const fg = {
        ...reprojected,
        conformsTo: ['http://www.opengis.net/spec/json-fg-1/0.2/conf/core'],
        coordRefSys: `http://www.opengis.net/def/crs/EPSG/0/${appliedCrs.replace('EPSG:', '')}`,
      };
      const text = JSON.stringify(fg, null, 2);
      return {
        fileName: `${dataset.name}.jsonfg`,
        mimeType: 'application/vnd.ogc.fg+json',
        blob: new Blob([text], { type: 'application/vnd.ogc.fg+json' }),
        textPreview: text.slice(0, 4000),
        appliedCrs,
        featureCount: reprojected.features.length,
        warnings,
      };
    }
    case 'geojsonseq': {
      const text = reprojected.features.map((f) => JSON.stringify(f)).join('\n');
      return {
        fileName: `${dataset.name}.geojsonl`,
        mimeType: 'application/geo+json-seq',
        blob: new Blob([text], { type: 'application/geo+json-seq' }),
        textPreview: text.slice(0, 4000),
        appliedCrs,
        featureCount: reprojected.features.length,
        warnings,
      };
    }
    case 'topojson': {
      const topo = {
        type: 'Topology',
        objects: {
          [dataset.name]: {
            type: 'GeometryCollection',
            geometries: reprojected.features.map((f) => ({
              ...f.geometry,
              properties: f.properties,
            })),
          },
        },
        arcs: [],
      };
      const text = JSON.stringify(topo, null, 2);
      return {
        fileName: `${dataset.name}.topojson`,
        mimeType: 'application/json',
        blob: new Blob([text], { type: 'application/json' }),
        textPreview: text.slice(0, 4000),
        appliedCrs,
        featureCount: reprojected.features.length,
        warnings,
      };
    }
    case 'kml': {
      const text = toKml(reprojected, dataset.name);
      return {
        fileName: `${dataset.name}.kml`,
        mimeType: 'application/vnd.google-earth.kml+xml',
        blob: new Blob([text], { type: 'application/vnd.google-earth.kml+xml' }),
        textPreview: text.slice(0, 4000),
        appliedCrs,
        featureCount: reprojected.features.length,
        warnings,
      };
    }
    case 'kmz': {
      const kmlText = toKml(reprojected, dataset.name);
      const zip = new JSZip();
      zip.file('doc.kml', kmlText);
      const blob = await zip.generateAsync({ type: 'blob' });
      return {
        fileName: `${dataset.name}.kmz`,
        mimeType: 'application/vnd.google-earth.kmz',
        blob,
        textPreview: `KMZ Archive (contains doc.kml)\n\n${kmlText.slice(0, 3500)}`,
        appliedCrs,
        featureCount: reprojected.features.length,
        warnings,
      };
    }
    case 'gpx': {
      const text = toGpx(reprojected, dataset.name);
      return {
        fileName: `${dataset.name}.gpx`,
        mimeType: 'application/gpx+xml',
        blob: new Blob([text], { type: 'application/gpx+xml' }),
        textPreview: text.slice(0, 4000),
        appliedCrs,
        featureCount: reprojected.features.length,
        warnings,
      };
    }
    case 'dxf': {
      const text = toDxf(reprojected);
      return {
        fileName: `${dataset.name}.dxf`,
        mimeType: 'application/dxf',
        blob: new Blob([text], { type: 'application/dxf' }),
        textPreview: text.slice(0, 4000),
        appliedCrs,
        featureCount: reprojected.features.length,
        warnings,
      };
    }
    case 'gml': {
      const text = toGml(reprojected, dataset.name);
      return {
        fileName: `${dataset.name}.gml`,
        mimeType: 'application/gml+xml',
        blob: new Blob([text], { type: 'application/gml+xml' }),
        textPreview: text.slice(0, 4000),
        appliedCrs,
        featureCount: reprojected.features.length,
        warnings,
      };
    }
    case 'georss': {
      const text = toGeoRss(reprojected, dataset.name);
      return {
        fileName: `${dataset.name}.rss.xml`,
        mimeType: 'application/atom+xml',
        blob: new Blob([text], { type: 'application/atom+xml' }),
        textPreview: text.slice(0, 4000),
        appliedCrs,
        featureCount: reprojected.features.length,
        warnings,
      };
    }
    case 'xlsx':
    case 'ods': {
      const wb = XLSX.utils.book_new();
      const layerGroups =
        csvOpts.separateLayers !== false
          ? groupFeaturesByLayer(reprojected)
          : new Map([['GeoCenter', reprojected]]);

      const sheetSummaries: string[] = [];
      let totalRows = 0;

      for (const [layerName, layerFc] of layerGroups.entries()) {
        const { headers, rows } = buildCleanTable(layerFc, appliedCrs, {
          ...csvOpts,
          geometryMode: csvOpts.geometryMode === 'wkt' ? 'wkt' : 'xy',
        });
        const ws = XLSX.utils.json_to_sheet(rows, { header: headers });
        const safeSheet = layerName.replace(/[:\\/?*[\]]/g, '_').slice(0, 31) || 'Layer';
        XLSX.utils.book_append_sheet(wb, ws, safeSheet);
        totalRows += rows.length;
        sheetSummaries.push(`${safeSheet} (${rows.length} rows: ${headers.join(', ')})`);
      }

      const bookType = options.targetFormat === 'ods' ? 'ods' : 'xlsx';
      const arr = XLSX.write(wb, { bookType, type: 'array' });
      const mimeType =
        bookType === 'ods'
          ? 'application/vnd.oasis.opendocument.spreadsheet'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      return {
        fileName: `${dataset.name}.${bookType}`,
        mimeType,
        blob: new Blob([arr], { type: mimeType }),
        textPreview: `Clean ${bookType.toUpperCase()} workbook (${layerGroups.size} ${layerGroups.size === 1 ? 'sheet' : 'separated layer sheets'}, ${totalRows} total rows)\n${sheetSummaries.map((s) => `• ${s}`).join('\n')}`,
        appliedCrs,
        featureCount: totalRows,
        warnings,
      };
    }
    case 'shp': {
      const blob = await writeShapefileZip(reprojected, dataset.name, appliedCrs);
      return {
        fileName: `${dataset.name}.shp.zip`,
        mimeType: 'application/zip',
        blob,
        textPreview: `ESRI Shapefile ZIP archive (.shp + .shx + .dbf + .prj + .cpg)\nFeatures: ${reprojected.features.length}\nCRS: ${appliedCrs}`,
        appliedCrs,
        featureCount: reprojected.features.length,
        warnings,
      };
    }
    case 'mif': {
      const blob = await writeMapInfoMifZip(reprojected, dataset.name);
      return {
        fileName: `${dataset.name}.mif.zip`,
        mimeType: 'application/zip',
        blob,
        textPreview: `MapInfo Interchange Format archive (.mif + .mid)\nFeatures: ${reprojected.features.length}`,
        appliedCrs,
        featureCount: reprojected.features.length,
        warnings,
      };
    }
    case 'ozi': {
      const text = writeOziExplorerWpt(reprojected);
      return {
        fileName: `${dataset.name}.wpt`,
        mimeType: 'text/plain;charset=utf-8',
        blob: new Blob([text], { type: 'text/plain;charset=utf-8' }),
        textPreview: text.slice(0, 4000),
        appliedCrs: 'EPSG:4326',
        featureCount: reprojected.features.length,
        warnings,
      };
    }
    case 'tomtom_itn': {
      const text = writeTomTomItn(reprojected);
      return {
        fileName: `${dataset.name}.itn`,
        mimeType: 'text/plain;charset=utf-8',
        blob: new Blob([text], { type: 'text/plain;charset=utf-8' }),
        textPreview: text.slice(0, 4000),
        appliedCrs: 'EPSG:4326',
        featureCount: reprojected.features.length,
        warnings,
      };
    }
    case 'tomtom_ov2': {
      const bytes = writeTomTomOv2(reprojected);
      return {
        fileName: `${dataset.name}.ov2`,
        mimeType: 'application/octet-stream',
        blob: new Blob([bytes.buffer as ArrayBuffer], { type: 'application/octet-stream' }),
        textPreview: `TomTom Binary POI (.ov2)\nRecords: ${reprojected.features.length} • Size: ${bytes.byteLength} bytes`,
        appliedCrs: 'EPSG:4326',
        featureCount: reprojected.features.length,
        warnings,
      };
    }
    case 'jml': {
      const text = writeOpenJumpJml(reprojected);
      return {
        fileName: `${dataset.name}.jml`,
        mimeType: 'application/xml;charset=utf-8',
        blob: new Blob([text], { type: 'application/xml;charset=utf-8' }),
        textPreview: text.slice(0, 4000),
        appliedCrs,
        featureCount: reprojected.features.length,
        warnings,
      };
    }
    case 'mapml': {
      const text = writeMapMl(reprojected, dataset.name);
      return {
        fileName: `${dataset.name}.mapml`,
        mimeType: 'text/mapml;charset=utf-8',
        blob: new Blob([text], { type: 'text/mapml;charset=utf-8' }),
        textPreview: text.slice(0, 4000),
        appliedCrs,
        featureCount: reprojected.features.length,
        warnings,
      };
    }
    case 'gxt': {
      const text = writeGeoconceptGxt(reprojected);
      return {
        fileName: `${dataset.name}.gxt`,
        mimeType: 'text/plain;charset=utf-8',
        blob: new Blob([text], { type: 'text/plain;charset=utf-8' }),
        textPreview: text.slice(0, 4000),
        appliedCrs,
        featureCount: reprojected.features.length,
        warnings,
      };
    }
    case 'wasp': {
      const text = writeWaspMap(reprojected, dataset.name);
      return {
        fileName: `${dataset.name}.map`,
        mimeType: 'text/plain;charset=utf-8',
        blob: new Blob([text], { type: 'text/plain;charset=utf-8' }),
        textPreview: text.slice(0, 4000),
        appliedCrs,
        featureCount: reprojected.features.length,
        warnings,
      };
    }
    case 'vdv': {
      const text = writeVdv451(reprojected, dataset.name.toUpperCase().replace(/[^A-Z0-9_]/g, '_'));
      return {
        fileName: `${dataset.name}.x10`,
        mimeType: 'text/plain;charset=utf-8',
        blob: new Blob([text], { type: 'text/plain;charset=utf-8' }),
        textPreview: text.slice(0, 4000),
        appliedCrs: 'EPSG:4326',
        featureCount: reprojected.features.length,
        warnings,
      };
    }
    default: {
      const text = JSON.stringify(reprojected, null, 2);
      return {
        fileName: `${dataset.name}.geojson`,
        mimeType: 'application/geo+json',
        blob: new Blob([text], { type: 'application/geo+json' }),
        textPreview: text.slice(0, 4000),
        appliedCrs,
        featureCount: reprojected.features.length,
        warnings: [...warnings, `Exported as GeoJSON fallback.`],
      };
    }
  }
}

async function convertRasterDataset(
  dataset: ParsedDataset,
  options: ConvertOptions
): Promise<ConvertResult> {
  const info = dataset.rasterInfo!;

  if (options.targetFormat === 'xyz' && info.asciiGrid) {
    const g = info.asciiGrid;
    const lines = ['X Y VALUE'];
    for (let r = 0; r < g.values.length; r++) {
      for (let c = 0; c < g.values[r].length; c++) {
        const val = g.values[r][c];
        if (val === g.nodata) continue;
        const x = g.xllcorner + c * g.cellsize;
        const y = g.yllcorner + (g.nrows - 1 - r) * g.cellsize;
        lines.push(`${x} ${y} ${val}`);
      }
    }
    const text = lines.join('\n');
    return {
      fileName: `${dataset.name}.xyz`,
      mimeType: 'text/plain',
      blob: new Blob([text], { type: 'text/plain' }),
      textPreview: text.slice(0, 4000),
      appliedCrs: options.targetCrs,
      featureCount: lines.length - 1,
      warnings: [],
    };
  }

  if (options.targetFormat === 'gsag' && info.asciiGrid) {
    const text = writeSurferAsciiGrd(info.asciiGrid);
    return {
      fileName: `${dataset.name}.grd`,
      mimeType: 'text/plain',
      blob: new Blob([text], { type: 'text/plain' }),
      textPreview: text.slice(0, 4000),
      appliedCrs: options.targetCrs,
      featureCount: info.asciiGrid.ncols * info.asciiGrid.nrows,
      warnings: [],
    };
  }

  if (options.targetFormat === 'zmap' && info.asciiGrid) {
    const text = writeZmapGrid(info.asciiGrid, dataset.name);
    return {
      fileName: `${dataset.name}.zmap`,
      mimeType: 'text/plain',
      blob: new Blob([text], { type: 'text/plain' }),
      textPreview: text.slice(0, 4000),
      appliedCrs: options.targetCrs,
      featureCount: info.asciiGrid.ncols * info.asciiGrid.nrows,
      warnings: [],
    };
  }

  if (options.targetFormat === 'bt' && info.asciiGrid) {
    const bytes = writeVtpBt(info.asciiGrid);
    return {
      fileName: `${dataset.name}.bt`,
      mimeType: 'application/octet-stream',
      blob: new Blob([bytes.buffer as ArrayBuffer], { type: 'application/octet-stream' }),
      textPreview: `VTP Binary Terrain (.bt)\nGrid: ${info.asciiGrid.ncols} × ${info.asciiGrid.nrows} • Size: ${bytes.byteLength} bytes`,
      appliedCrs: options.targetCrs,
      featureCount: info.asciiGrid.ncols * info.asciiGrid.nrows,
      warnings: [],
    };
  }

  if (options.targetFormat === 'pnm' && info.asciiGrid) {
    const text = writeNetpbmPgm(info.asciiGrid);
    return {
      fileName: `${dataset.name}.pgm`,
      mimeType: 'image/x-portable-graymap',
      blob: new Blob([text], { type: 'image/x-portable-graymap' }),
      textPreview: text.slice(0, 2000),
      appliedCrs: options.targetCrs,
      featureCount: info.asciiGrid.ncols * info.asciiGrid.nrows,
      warnings: [],
    };
  }

  if (options.targetFormat === 'hf2' && info.asciiGrid) {
    const bytes = writeHf2(info.asciiGrid);
    return {
      fileName: `${dataset.name}.hf2`,
      mimeType: 'application/octet-stream',
      blob: new Blob([bytes.buffer as ArrayBuffer], { type: 'application/octet-stream' }),
      textPreview: `HF2 Heightfield (.hf2)\nGrid: ${info.asciiGrid.ncols} × ${info.asciiGrid.nrows} • Size: ${bytes.byteLength} bytes`,
      appliedCrs: options.targetCrs,
      featureCount: info.asciiGrid.ncols * info.asciiGrid.nrows,
      warnings: [],
    };
  }

  if (options.targetFormat === 'terragen' && info.asciiGrid) {
    const bytes = writeTerragenTer(info.asciiGrid);
    return {
      fileName: `${dataset.name}.ter`,
      mimeType: 'application/octet-stream',
      blob: new Blob([bytes.buffer as ArrayBuffer], { type: 'application/octet-stream' }),
      textPreview: `Terragen Terrain (.ter)\nGrid: ${info.asciiGrid.ncols} × ${info.asciiGrid.nrows} • Size: ${bytes.byteLength} bytes`,
      appliedCrs: options.targetCrs,
      featureCount: info.asciiGrid.ncols * info.asciiGrid.nrows,
      warnings: [],
    };
  }

  if (options.targetFormat === 'aaigrid' && info.asciiGrid) {
    const g = info.asciiGrid;
    const header = [
      `ncols         ${g.ncols}`,
      `nrows         ${g.nrows}`,
      `xllcorner     ${g.xllcorner}`,
      `yllcorner     ${g.yllcorner}`,
      `cellsize      ${g.cellsize}`,
      `NODATA_value  ${g.nodata}`,
    ].join('\n');
    const body = g.values.map((r) => r.join(' ')).join('\n');
    const text = `${header}\n${body}`;
    return {
      fileName: `${dataset.name}.asc`,
      mimeType: 'text/plain',
      blob: new Blob([text], { type: 'text/plain' }),
      textPreview: text.slice(0, 4000),
      appliedCrs: options.targetCrs,
      featureCount: g.ncols * g.nrows,
      warnings: [],
    };
  }

  // Image raster conversion using HTML Canvas
  if (info.dataUrl && ['png', 'jpeg', 'webp'].includes(options.targetFormat)) {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = info.dataUrl!;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const mimeType = `image/${options.targetFormat}`;
    const ext = options.targetFormat === 'jpeg' ? 'jpg' : options.targetFormat;
    const imgBlob = await new Promise<Blob>((resolve) =>
      canvas.toBlob((b) => resolve(b!), mimeType, 0.92)
    );

    if (info.worldFile) {
      const zip = new JSZip();
      zip.file(`${dataset.name}.${ext}`, imgBlob);
      const wfExt = ext === 'png' ? 'pgw' : ext === 'jpg' ? 'jgw' : 'wld';
      zip.file(`${dataset.name}.${wfExt}`, info.worldFile);
      const zipBlob = await zip.generateAsync({ type: 'blob' });
      return {
        fileName: `${dataset.name}_${ext}.zip`,
        mimeType: 'application/zip',
        blob: zipBlob,
        textPreview: `Raster ZIP containing ${dataset.name}.${ext} (${img.width}x${img.height}) + ${dataset.name}.${wfExt}`,
        appliedCrs: options.targetCrs,
        featureCount: 1,
        warnings: [],
      };
    }

    return {
      fileName: `${dataset.name}.${ext}`,
      mimeType,
      blob: imgBlob,
      textPreview: `Converted ${ext.toUpperCase()} raster (${img.width} × ${img.height} px)`,
      appliedCrs: options.targetCrs,
      featureCount: 1,
      warnings: [],
    };
  }

  throw new Error('Rasters convert to other raster formats only — converting between raster and vector data is not supported.');
}
