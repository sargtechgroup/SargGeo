import JSZip from 'jszip';

export interface ExtraGeoFeature {
  type: 'Feature';
  geometry: {
    type: string;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    coordinates?: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    geometries?: any[];
  };
  properties: Record<string, unknown>;
}

export interface ExtraGeoFC {
  type: 'FeatureCollection';
  features: ExtraGeoFeature[];
}

export interface ExtraAsciiGrid {
  ncols: number;
  nrows: number;
  xllcorner: number;
  yllcorner: number;
  cellsize: number;
  nodata: number;
  values: number[][];
}

function escapeXml(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function firstCoord(geom: ExtraGeoFeature['geometry']): [number, number] | null {
  if (!geom?.coordinates) return null;
  if (geom.type === 'Point') return [Number(geom.coordinates[0]), Number(geom.coordinates[1])];
  if (geom.type === 'LineString' || geom.type === 'MultiPoint') {
    const c = geom.coordinates[0];
    return c ? [Number(c[0]), Number(c[1])] : null;
  }
  if (geom.type === 'Polygon' || geom.type === 'MultiLineString') {
    const c = geom.coordinates[0]?.[0];
    return c ? [Number(c[0]), Number(c[1])] : null;
  }
  if (geom.type === 'MultiPolygon') {
    const c = geom.coordinates[0]?.[0]?.[0];
    return c ? [Number(c[0]), Number(c[1])] : null;
  }
  return null;
}

// ============================================================================
// 1. ESRI Shapefile Binary Writer (.shp + .shx + .dbf + .prj -> .shp.zip)
// ============================================================================
export async function writeShapefileZip(
  fc: ExtraGeoFC,
  baseName: string,
  crsCode = 'EPSG:4326'
): Promise<Blob> {
  const features = fc.features.filter((f) => f.geometry?.coordinates);
  const firstType = features[0]?.geometry?.type || 'Point';
  const shapeType =
    firstType.includes('Polygon') ? 5 : firstType.includes('Line') ? 3 : 1; // 1=Point, 3=PolyLine, 5=Polygon

  // Build individual shape records
  const records: Uint8Array[] = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const trackPt = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  const validFeatures: ExtraGeoFeature[] = [];

  for (const f of features) {
    if (shapeType === 1) {
      const pt = firstCoord(f.geometry);
      if (!pt) continue;
      trackPt(pt[0], pt[1]);
      const buf = new ArrayBuffer(20);
      const dv = new DataView(buf);
      dv.setInt32(0, 1, true);
      dv.setFloat64(4, pt[0], true);
      dv.setFloat64(12, pt[1], true);
      records.push(new Uint8Array(buf));
      validFeatures.push(f);
    } else {
      // Collect parts (LineString / MultiLineString / Polygon / MultiPolygon)
      let parts: number[][][] = [];
      if (f.geometry.type === 'LineString') parts = [f.geometry.coordinates];
      else if (f.geometry.type === 'MultiLineString' || f.geometry.type === 'Polygon') {
        parts = f.geometry.coordinates;
      } else if (f.geometry.type === 'MultiPolygon') {
        parts = f.geometry.coordinates.flat(1);
      } else if (f.geometry.type === 'Point') {
        const p = f.geometry.coordinates;
        parts = [[p, p]];
      }
      parts = parts.filter((p) => Array.isArray(p) && p.length >= 2);
      if (parts.length === 0) continue;

      let rMinX = Infinity, rMinY = Infinity, rMaxX = -Infinity, rMaxY = -Infinity;
      let totalPts = 0;
      const partOffsets: number[] = [];
      for (const ring of parts) {
        partOffsets.push(totalPts);
        for (const pt of ring) {
          const x = Number(pt[0]);
          const y = Number(pt[1]);
          trackPt(x, y);
          if (x < rMinX) rMinX = x;
          if (y < rMinY) rMinY = y;
          if (x > rMaxX) rMaxX = x;
          if (y > rMaxY) rMaxY = y;
          totalPts++;
        }
      }

      const byteLen = 4 + 32 + 4 + 4 + parts.length * 4 + totalPts * 16;
      const buf = new ArrayBuffer(byteLen);
      const dv = new DataView(buf);
      let off = 0;
      dv.setInt32(off, shapeType, true); off += 4;
      dv.setFloat64(off, rMinX, true); off += 8;
      dv.setFloat64(off, rMinY, true); off += 8;
      dv.setFloat64(off, rMaxX, true); off += 8;
      dv.setFloat64(off, rMaxY, true); off += 8;
      dv.setInt32(off, parts.length, true); off += 4;
      dv.setInt32(off, totalPts, true); off += 4;
      for (const po of partOffsets) {
        dv.setInt32(off, po, true); off += 4;
      }
      for (const ring of parts) {
        for (const pt of ring) {
          dv.setFloat64(off, Number(pt[0]), true); off += 8;
          dv.setFloat64(off, Number(pt[1]), true); off += 8;
        }
      }
      records.push(new Uint8Array(buf));
      validFeatures.push(f);
    }
  }

  if (!Number.isFinite(minX)) {
    minX = 0; minY = 0; maxX = 0; maxY = 0;
  }

  // Assemble .shp and .shx
  const shpContentBytes = records.reduce((s, r) => s + 8 + r.length, 0);
  const shpLen = 100 + shpContentBytes;
  const shxLen = 100 + records.length * 8;
  const shpBuf = new ArrayBuffer(shpLen);
  const shxBuf = new ArrayBuffer(shxLen);
  const shpDv = new DataView(shpBuf);
  const shxDv = new DataView(shxBuf);
  const shpU8 = new Uint8Array(shpBuf);

  const writeHeader = (dv: DataView, fileLenBytes: number) => {
    dv.setInt32(0, 9994, false); // big-endian file code
    dv.setInt32(24, fileLenBytes / 2, false); // big-endian 16-bit words
    dv.setInt32(28, 1000, true); // version
    dv.setInt32(32, shapeType, true);
    dv.setFloat64(36, minX, true);
    dv.setFloat64(44, minY, true);
    dv.setFloat64(52, maxX, true);
    dv.setFloat64(60, maxY, true);
  };
  writeHeader(shpDv, shpLen);
  writeHeader(shxDv, shxLen);

  let shpOff = 100;
  let shxOff = 100;
  records.forEach((rec, i) => {
    shxDv.setInt32(shxOff, shpOff / 2, false);
    shxDv.setInt32(shxOff + 4, rec.length / 2, false);
    shxOff += 8;

    shpDv.setInt32(shpOff, i + 1, false);
    shpDv.setInt32(shpOff + 4, rec.length / 2, false);
    shpU8.set(rec, shpOff + 8);
    shpOff += 8 + rec.length;
  });

  // Assemble .dbf (dBASE III)
  const rawCols = Array.from(
    new Set(validFeatures.flatMap((f) => Object.keys(f.properties || {})))
  ).filter((k) => k !== 'Photo_Data');
  const cols = (rawCols.length > 0 ? rawCols : ['Name']).slice(0, 32);
  const fieldDefs = cols.map((c, idx) => {
    const clean = c.replace(/[^A-Za-z0-9_]/g, '_').slice(0, 10) || `COL_${idx}`;
    return { orig: c, name: clean, len: 64 };
  });
  const headerSize = 32 + fieldDefs.length * 32 + 1;
  const recordSize = 1 + fieldDefs.reduce((s, f) => s + f.len, 0);
  const dbfBuf = new ArrayBuffer(headerSize + validFeatures.length * recordSize + 1);
  const dbfDv = new DataView(dbfBuf);
  const dbfU8 = new Uint8Array(dbfBuf);
  const enc = new TextEncoder();

  const now = new Date();
  dbfU8[0] = 3; // dBASE III
  dbfU8[1] = now.getFullYear() - 1900;
  dbfU8[2] = now.getMonth() + 1;
  dbfU8[3] = now.getDate();
  dbfDv.setUint32(4, validFeatures.length, true);
  dbfDv.setUint16(8, headerSize, true);
  dbfDv.setUint16(10, recordSize, true);

  fieldDefs.forEach((fd, idx) => {
    const base = 32 + idx * 32;
    const nameBytes = enc.encode(fd.name);
    dbfU8.set(nameBytes.slice(0, 10), base);
    dbfU8[base + 11] = 67; // 'C' character field
    dbfU8[base + 16] = fd.len;
  });
  dbfU8[headerSize - 1] = 0x0d;

  validFeatures.forEach((feat, rIdx) => {
    let rOff = headerSize + rIdx * recordSize;
    dbfU8[rOff] = 0x20; // active record
    rOff += 1;
    for (const fd of fieldDefs) {
      const val = String(feat.properties?.[fd.orig] ?? '').slice(0, fd.len);
      const padded = val.padEnd(fd.len, ' ');
      const bytes = enc.encode(padded);
      dbfU8.set(bytes.slice(0, fd.len), rOff);
      rOff += fd.len;
    }
  });
  dbfU8[dbfU8.length - 1] = 0x1a;

  // Assemble .prj (WKT)
  const wgs84Prj =
    'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';
  const prjText = crsCode.toUpperCase() === 'EPSG:3857'
    ? 'PROJCS["WGS_1984_Web_Mercator_Auxiliary_Sphere",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Mercator_Auxiliary_Sphere"],PARAMETER["False_Easting",0.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",0.0],PARAMETER["Standard_Parallel_1",0.0],PARAMETER["Auxiliary_Sphere_Type",0.0],UNIT["Meter",1.0]]'
    : wgs84Prj;

  const zip = new JSZip();
  zip.file(`${baseName}.shp`, shpU8);
  zip.file(`${baseName}.shx`, new Uint8Array(shxBuf));
  zip.file(`${baseName}.dbf`, dbfU8);
  zip.file(`${baseName}.prj`, prjText);
  zip.file(`${baseName}.cpg`, 'UTF-8');
  return zip.generateAsync({ type: 'blob' });
}

// ============================================================================
// 2. MapInfo Interchange Format (.mif + optional .mid) — Read & Write
// ============================================================================
export function parseMapInfoMif(mifText: string, midText?: string): ExtraGeoFC {
  const lines = mifText.split(/\r?\n/).map((l) => l.trim());
  const colNames: string[] = [];
  let inData = false;
  let i = 0;

  // Parse header columns
  while (i < lines.length) {
    const line = lines[i];
    if (/^DATA$/i.test(line)) {
      inData = true;
      i++;
      break;
    }
    const colMatch = line.match(/^COLUMNS\s+(\d+)/i);
    if (colMatch) {
      const count = parseInt(colMatch[1], 10);
      for (let c = 0; c < count && i + 1 < lines.length; c++) {
        i++;
        const colName = lines[i].split(/\s+/)[0];
        if (colName) colNames.push(colName);
      }
    }
    i++;
  }

  // Parse optional .mid rows
  const midRows: string[][] = [];
  if (midText) {
    for (const rawLine of midText.split(/\r?\n/)) {
      if (!rawLine.trim()) continue;
      const cells = rawLine
        .split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)
        .map((s) => s.trim().replace(/^"|"$/g, ''));
      midRows.push(cells);
    }
  }

  const features: ExtraGeoFeature[] = [];
  if (!inData) return { type: 'FeatureCollection', features };

  let featIdx = 0;
  const buildProps = () => {
    const props: Record<string, unknown> = {};
    const row = midRows[featIdx];
    if (row) {
      colNames.forEach((col, idx) => {
        props[col] = row[idx] ?? '';
      });
    }
    featIdx++;
    return props;
  };

  while (i < lines.length) {
    const line = lines[i];
    if (!line) { i++; continue; }

    const ptMatch = line.match(/^POINT\s+([-\d.eE+]+)\s+([-\d.eE+]+)/i);
    if (ptMatch) {
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [parseFloat(ptMatch[1]), parseFloat(ptMatch[2])] },
        properties: buildProps(),
      });
      i++;
      continue;
    }

    const lineMatch = line.match(/^LINE\s+([-\d.eE+]+)\s+([-\d.eE+]+)\s+([-\d.eE+]+)\s+([-\d.eE+]+)/i);
    if (lineMatch) {
      features.push({
        type: 'Feature',
        geometry: {
          type: 'LineString',
          coordinates: [
            [parseFloat(lineMatch[1]), parseFloat(lineMatch[2])],
            [parseFloat(lineMatch[3]), parseFloat(lineMatch[4])],
          ],
        },
        properties: buildProps(),
      });
      i++;
      continue;
    }

    const plineMatch = line.match(/^PLINE(?:\s+MULTIPLE\s+(\d+))?(?:\s+(\d+))?/i);
    if (plineMatch) {
      const numSections = plineMatch[1] ? parseInt(plineMatch[1], 10) : 1;
      let firstCount = plineMatch[2] ? parseInt(plineMatch[2], 10) : 0;
      const sections: number[][][] = [];
      i++;
      for (let s = 0; s < numSections && i < lines.length; s++) {
        const count = s === 0 && firstCount > 0 ? firstCount : parseInt(lines[i++], 10);
        const coords: number[][] = [];
        for (let k = 0; k < count && i < lines.length; k++) {
          const parts = lines[i++].split(/\s+/).map(Number);
          if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
            coords.push([parts[0], parts[1]]);
          }
        }
        if (coords.length >= 2) sections.push(coords);
      }
      if (sections.length === 1) {
        features.push({
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: sections[0] },
          properties: buildProps(),
        });
      } else if (sections.length > 1) {
        features.push({
          type: 'Feature',
          geometry: { type: 'MultiLineString', coordinates: sections },
          properties: buildProps(),
        });
      }
      continue;
    }

    const regMatch = line.match(/^REGION\s+(\d+)/i);
    if (regMatch) {
      const numRings = parseInt(regMatch[1], 10);
      const rings: number[][][] = [];
      i++;
      for (let r = 0; r < numRings && i < lines.length; r++) {
        const count = parseInt(lines[i++], 10);
        const coords: number[][] = [];
        for (let k = 0; k < count && i < lines.length; k++) {
          const parts = lines[i++].split(/\s+/).map(Number);
          if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
            coords.push([parts[0], parts[1]]);
          }
        }
        if (coords.length >= 3) rings.push(coords);
      }
      if (rings.length > 0) {
        features.push({
          type: 'Feature',
          geometry: { type: 'Polygon', coordinates: rings },
          properties: buildProps(),
        });
      }
      continue;
    }

    i++;
  }

  return { type: 'FeatureCollection', features };
}

export async function writeMapInfoMifZip(fc: ExtraGeoFC, baseName: string): Promise<Blob> {
  const cols = Array.from(
    new Set(fc.features.flatMap((f) => Object.keys(f.properties || {})))
  ).filter((k) => k !== 'Photo_Data');
  const fields = cols.length > 0 ? cols : ['Name'];

  const mif: string[] = [
    'Version 300',
    'Charset "WindowsLatin1"',
    'Delimiter ","',
    'CoordSys Earth Projection 1, 104',
    `Columns ${fields.length}`,
    ...fields.map((c) => `  ${c.replace(/[^A-Za-z0-9_]/g, '_') || 'Col'} Char(254)`),
    'Data',
    '',
  ];
  const mid: string[] = [];

  for (const f of fc.features) {
    const g = f.geometry;
    if (!g?.coordinates) continue;
    if (g.type === 'Point') {
      mif.push(`Point ${g.coordinates[0]} ${g.coordinates[1]}`);
    } else if (g.type === 'LineString') {
      mif.push(`Pline ${g.coordinates.length}`);
      for (const pt of g.coordinates) mif.push(`${pt[0]} ${pt[1]}`);
    } else if (g.type === 'Polygon') {
      mif.push(`Region ${g.coordinates.length}`);
      for (const ring of g.coordinates) {
        mif.push(`  ${ring.length}`);
        for (const pt of ring) mif.push(`${pt[0]} ${pt[1]}`);
      }
    } else {
      const pt = firstCoord(g);
      if (!pt) continue;
      mif.push(`Point ${pt[0]} ${pt[1]}`);
    }
    mid.push(
      fields
        .map((c) => `"${String(f.properties?.[c] ?? '').replace(/"/g, '""')}"`)
        .join(',')
    );
  }

  const zip = new JSZip();
  zip.file(`${baseName}.mif`, mif.join('\r\n'));
  zip.file(`${baseName}.mid`, mid.join('\r\n'));
  return zip.generateAsync({ type: 'blob' });
}

// ============================================================================
// 3. OziExplorer (.plt Track, .wpt Waypoints, .rte Routes) — Read & Write
// ============================================================================
export function parseOziExplorer(text: string, ext: string): ExtraGeoFC {
  const lines = text.split(/\r?\n/);
  const features: ExtraGeoFeature[] = [];

  if (ext === '.plt') {
    const coords: number[][] = [];
    for (let i = 6; i < lines.length; i++) {
      const parts = lines[i].split(',').map((s) => s.trim());
      if (parts.length < 2) continue;
      const lat = parseFloat(parts[0]);
      const lng = parseFloat(parts[1]);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        const altFt = parseFloat(parts[3]);
        coords.push(Number.isFinite(altFt) && altFt > -777 ? [lng, lat, Math.round(altFt * 0.3048)] : [lng, lat]);
      }
    }
    if (coords.length >= 2) {
      features.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: coords },
        properties: { Name: 'OziExplorer Track', Points: coords.length },
      });
    }
  } else if (ext === '.wpt') {
    for (let i = 4; i < lines.length; i++) {
      const parts = lines[i].split(',').map((s) => s.trim());
      if (parts.length < 4) continue;
      const lat = parseFloat(parts[2]);
      const lng = parseFloat(parts[3]);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        features.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [lng, lat] },
          properties: {
            Name: parts[1] || `WPT ${parts[0]}`,
            Description: parts[10] || '',
          },
        });
      }
    }
  } else if (ext === '.rte') {
    const coords: number[][] = [];
    for (const line of lines) {
      if (!line.startsWith('W,')) continue;
      const parts = line.split(',').map((s) => s.trim());
      const lat = parseFloat(parts[5]);
      const lng = parseFloat(parts[6]);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        coords.push([lng, lat]);
        features.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [lng, lat] },
          properties: { Name: parts[4] || 'Route Point' },
        });
      }
    }
    if (coords.length >= 2) {
      features.unshift({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: coords },
        properties: { Name: 'OziExplorer Route', Points: coords.length },
      });
    }
  }

  return { type: 'FeatureCollection', features };
}

export function writeOziExplorerWpt(fc: ExtraGeoFC): string {
  const out = [
    'OziExplorer Waypoint File Version 1.1',
    'WGS 84',
    'Reserved 2',
    'garmin',
  ];
  let idx = 1;
  for (const f of fc.features) {
    const pt = firstCoord(f.geometry);
    if (!pt) continue;
    const name = String(f.properties?.Name ?? f.properties?.name ?? `WPT${idx}`).replace(/,/g, ' ');
    const desc = String(f.properties?.Description ?? f.properties?.LSD ?? '').replace(/,/g, ' ');
    out.push(`${idx},${name},${pt[1].toFixed(6)},${pt[0].toFixed(6)},,0,1,3,0,65535,${desc},0,0,0,-777,6,0,17`);
    idx++;
  }
  return out.join('\r\n');
}

// ============================================================================
// 4. TomTom Itineraries (.itn), POI ASCII (.asc), POI Binary (.ov2) — Read & Write
// ============================================================================
export function parseTomTomItn(text: string): ExtraGeoFC {
  const features: ExtraGeoFeature[] = [];
  const routeCoords: number[][] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith(';')) continue;
    const parts = line.split('|');
    if (parts.length < 3) continue;
    const lng = parseInt(parts[0], 10) / 100000;
    const lat = parseInt(parts[1], 10) / 100000;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    routeCoords.push([lng, lat]);
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [lng, lat] },
      properties: { Name: parts[2] || 'TomTom Stop', StopType: parts[3] || '0' },
    });
  }
  if (routeCoords.length >= 2) {
    features.unshift({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: routeCoords },
      properties: { Name: 'TomTom Itinerary', Stops: routeCoords.length },
    });
  }
  return { type: 'FeatureCollection', features };
}

export function writeTomTomItn(fc: ExtraGeoFC): string {
  const lines: string[] = [];
  const pts: { lng: number; lat: number; name: string }[] = [];
  for (const f of fc.features) {
    if (f.geometry?.type === 'LineString') {
      f.geometry.coordinates.forEach((c: number[], idx: number) => {
        pts.push({ lng: c[0], lat: c[1], name: `${f.properties?.Name || 'Stop'} #${idx + 1}` });
      });
    } else {
      const c = firstCoord(f.geometry);
      if (c) pts.push({ lng: c[0], lat: c[1], name: String(f.properties?.Name ?? f.properties?.name ?? 'POI') });
    }
  }
  pts.forEach((p, idx) => {
    const type = idx === pts.length - 1 ? 2 : 0;
    lines.push(`${Math.round(p.lng * 100000)}|${Math.round(p.lat * 100000)}|${p.name.replace(/\|/g, ' ')}|${type}|`);
  });
  return lines.join('\r\n');
}

export function parseTomTomOv2(buffer: ArrayBuffer): ExtraGeoFC {
  const dv = new DataView(buffer);
  const u8 = new Uint8Array(buffer);
  const dec = new TextDecoder('utf-8');
  const features: ExtraGeoFeature[] = [];
  let off = 0;

  while (off < buffer.byteLength) {
    const type = u8[off];
    if (type === 0 && off + 5 <= buffer.byteLength) {
      const len = dv.getUint32(off + 1, true);
      off += Math.max(5, len);
    } else if (type === 1 && off + 21 <= buffer.byteLength) {
      off += 21; // skip bounding-box skip record
    } else if (type === 2 && off + 13 <= buffer.byteLength) {
      const len = dv.getUint32(off + 1, true);
      if (len < 14 || off + len > buffer.byteLength) break;
      const lng = dv.getInt32(off + 5, true) / 100000;
      const lat = dv.getInt32(off + 9, true) / 100000;
      const nameBytes = u8.slice(off + 13, off + len - 1);
      const name = dec.decode(nameBytes).replace(/\0/g, '').trim();
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [lng, lat] },
        properties: { Name: name || 'TomTom POI' },
      });
      off += len;
    } else {
      break;
    }
  }
  return { type: 'FeatureCollection', features };
}

export function writeTomTomOv2(fc: ExtraGeoFC): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  let total = 0;

  for (const f of fc.features) {
    const c = firstCoord(f.geometry);
    if (!c) continue;
    const name = String(f.properties?.Name ?? f.properties?.name ?? 'POI');
    const nameBytes = enc.encode(name);
    const recLen = 13 + nameBytes.length + 1;
    const buf = new ArrayBuffer(recLen);
    const dv = new DataView(buf);
    const u8 = new Uint8Array(buf);
    u8[0] = 2; // Simple POI record
    dv.setUint32(1, recLen, true);
    dv.setInt32(5, Math.round(c[0] * 100000), true);
    dv.setInt32(9, Math.round(c[1] * 100000), true);
    u8.set(nameBytes, 13);
    u8[recLen - 1] = 0;
    chunks.push(u8);
    total += recLen;
  }

  const out = new Uint8Array(total);
  let off = 0;
  for (const ch of chunks) {
    out.set(ch, off);
    off += ch.length;
  }
  return out;
}

// ============================================================================
// 5. OpenJUMP JML (.jml) & MapML (.mapml) & Mapfactor Navigator (.xml) & GeoSVG (.svg)
// ============================================================================
export function parseOpenJumpJml(xmlText: string): ExtraGeoFC {
  const doc = new DOMParser().parseFromString(xmlText, 'text/xml');
  const features: ExtraGeoFeature[] = [];
  const nodes = Array.from(doc.getElementsByTagName('feature'));

  for (const el of nodes) {
    const props: Record<string, unknown> = {};
    for (const p of Array.from(el.getElementsByTagName('property'))) {
      const k = p.getAttribute('name');
      if (k) props[k] = (p.textContent || '').trim();
    }
    const coordEl = el.getElementsByTagName('gml:coordinates')[0] || el.getElementsByTagName('coordinates')[0];
    if (!coordEl?.textContent) continue;
    const pairs = coordEl.textContent
      .trim()
      .split(/\s+/)
      .map((p) => p.split(',').map(Number))
      .filter((c) => c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]));
    if (pairs.length === 0) continue;

    if (el.getElementsByTagName('gml:Polygon').length > 0 || el.getElementsByTagName('Polygon').length > 0) {
      features.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [pairs] }, properties: props });
    } else if (pairs.length >= 2) {
      features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: pairs }, properties: props });
    } else {
      features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: pairs[0] }, properties: props });
    }
  }
  return { type: 'FeatureCollection', features };
}

export function writeOpenJumpJml(fc: ExtraGeoFC): string {
  const cols = Array.from(new Set(fc.features.flatMap((f) => Object.keys(f.properties || {})))).filter(
    (k) => k !== 'Photo_Data'
  );
  const schemaCols = cols
    .map((c) => `      <column><name>${escapeXml(c)}</name><type>STRING</type></column>`)
    .join('\n');
  const body = fc.features
    .map((f) => {
      const g = f.geometry;
      let gml = '';
      if (g?.type === 'Point') {
        gml = `<gml:Point><gml:coordinates>${g.coordinates[0]},${g.coordinates[1]}</gml:coordinates></gml:Point>`;
      } else if (g?.type === 'LineString') {
        gml = `<gml:LineString><gml:coordinates>${g.coordinates.map((c: number[]) => `${c[0]},${c[1]}`).join(' ')}</gml:coordinates></gml:LineString>`;
      } else if (g?.type === 'Polygon') {
        gml = `<gml:Polygon><gml:outerBoundaryIs><gml:LinearRing><gml:coordinates>${g.coordinates[0].map((c: number[]) => `${c[0]},${c[1]}`).join(' ')}</gml:coordinates></gml:LinearRing></gml:outerBoundaryIs></gml:Polygon>`;
      } else {
        return '';
      }
      const propXml = cols
        .map((c) => `      <property name="${escapeXml(c)}">${escapeXml(f.properties?.[c] ?? '')}</property>`)
        .join('\n');
      return `    <feature>\n      <geometry>${gml}</geometry>\n${propXml}\n    </feature>`;
    })
    .filter(Boolean)
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<JCSDataFile xmlns:gml="http://www.opengis.net/gml">
  <JCSGMLInputTemplate>
    <CollectionElement>featureCollection</CollectionElement>
    <FeatureElement>feature</FeatureElement>
    <GeometryElement>geometry</GeometryElement>
    <ColumnDefinitions>
${schemaCols}
    </ColumnDefinitions>
  </JCSGMLInputTemplate>
  <featureCollection>
${body}
  </featureCollection>
</JCSDataFile>`;
}

export function parseMapMl(xmlText: string): ExtraGeoFC {
  const doc = new DOMParser().parseFromString(xmlText, 'text/xml');
  const features: ExtraGeoFeature[] = [];
  const feats = Array.from(doc.querySelectorAll('map-feature, feature'));

  for (const el of feats) {
    const props: Record<string, unknown> = {};
    const rows = Array.from(el.querySelectorAll('tr'));
    for (const r of rows) {
      const th = r.querySelector('th')?.textContent?.trim();
      const td = r.querySelector('td')?.textContent?.trim();
      if (th) props[th] = td ?? '';
    }
    const coordEl = el.querySelector('map-coordinates, coordinates');
    if (!coordEl?.textContent) continue;
    const nums = coordEl.textContent.trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
    const pairs: number[][] = [];
    for (let i = 0; i + 1 < nums.length; i += 2) pairs.push([nums[i], nums[i + 1]]);
    if (pairs.length === 0) continue;

    if (el.querySelector('map-polygon, polygon')) {
      features.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [pairs] }, properties: props });
    } else if (el.querySelector('map-linestring, linestring') || pairs.length >= 2) {
      features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: pairs }, properties: props });
    } else {
      features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: pairs[0] }, properties: props });
    }
  }
  return { type: 'FeatureCollection', features };
}

export function writeMapMl(fc: ExtraGeoFC, title: string): string {
  const body = fc.features
    .map((f, idx) => {
      const g = f.geometry;
      let geomXml = '';
      if (g?.type === 'Point') {
        geomXml = `<map-point><map-coordinates>${g.coordinates[0]} ${g.coordinates[1]}</map-coordinates></map-point>`;
      } else if (g?.type === 'LineString') {
        geomXml = `<map-linestring><map-coordinates>${g.coordinates.map((c: number[]) => `${c[0]} ${c[1]}`).join(' ')}</map-coordinates></map-linestring>`;
      } else if (g?.type === 'Polygon') {
        geomXml = `<map-polygon><map-coordinates>${g.coordinates[0].map((c: number[]) => `${c[0]} ${c[1]}`).join(' ')}</map-coordinates></map-polygon>`;
      } else {
        return '';
      }
      const propRows = Object.entries(f.properties || {})
        .filter(([k]) => k !== 'Photo_Data')
        .map(([k, v]) => `<tr><th>${escapeXml(k)}</th><td>${escapeXml(v)}</td></tr>`)
        .join('');
      return `    <map-feature id="f-${idx + 1}">\n      <map-properties><table>${propRows}</table></map-properties>\n      <map-geometry>${geomXml}</map-geometry>\n    </map-feature>`;
    })
    .filter(Boolean)
    .join('\n');

  return `<mapml- xmlns="http://www.w3.org/1999/xhtml">
  <map-head>
    <map-title>${escapeXml(title)}</map-title>
    <map-meta charset="utf-8"></map-meta>
    <map-meta name="projection" content="WGS84"></map-meta>
  </map-head>
  <map-body>
${body}
  </map-body>
</mapml->`;
}

export function parseMapfactorXml(xmlText: string): ExtraGeoFC {
  const doc = new DOMParser().parseFromString(xmlText, 'text/xml');
  const features: ExtraGeoFeature[] = [];
  const pts = Array.from(doc.querySelectorAll('point, departure, destination, waypoint'));
  for (const el of pts) {
    const latMs = parseFloat(el.getAttribute('lat') || '');
    const lonMs = parseFloat(el.getAttribute('lon') || '');
    if (!Number.isFinite(latMs) || !Number.isFinite(lonMs)) continue;
    // Mapfactor stores arc-milliseconds (deg * 3600000) or decimal degrees
    const lat = Math.abs(latMs) > 90 ? latMs / 3600000 : latMs;
    const lng = Math.abs(lonMs) > 180 ? lonMs / 3600000 : lonMs;
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [lng, lat] },
      properties: { Name: el.getAttribute('name') || el.tagName },
    });
  }
  return { type: 'FeatureCollection', features };
}

export function parseGeoSvg(svgText: string): ExtraGeoFC {
  const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
  const features: ExtraGeoFeature[] = [];

  for (const el of Array.from(doc.querySelectorAll('circle'))) {
    const lon = parseFloat(el.getAttribute('data-lon') || el.getAttribute('cx') || '');
    const lat = parseFloat(el.getAttribute('data-lat') || el.getAttribute('cy') || '');
    if (Number.isFinite(lon) && Number.isFinite(lat)) {
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [lon, lat] },
        properties: { Name: el.getAttribute('id') || el.getAttribute('data-name') || 'SVG Point' },
      });
    }
  }
  for (const el of Array.from(doc.querySelectorAll('polyline, polygon'))) {
    const ptsAttr = el.getAttribute('points') || '';
    const pairs = ptsAttr
      .trim()
      .split(/\s+/)
      .map((p) => p.split(',').map(Number))
      .filter((c) => c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]));
    if (pairs.length >= 2) {
      const isPoly = el.tagName.toLowerCase() === 'polygon' && pairs.length >= 3;
      features.push({
        type: 'Feature',
        geometry: isPoly
          ? { type: 'Polygon', coordinates: [[...pairs, pairs[0]]] }
          : { type: 'LineString', coordinates: pairs },
        properties: { Name: el.getAttribute('id') || 'SVG Feature' },
      });
    }
  }
  return { type: 'FeatureCollection', features };
}

// ============================================================================
// 6. SRTM HGT Elevation (.hgt), Surfer ASCII Grid (.grd DSAA) & ZMap+ (.zmap)
// ============================================================================
export function parseSrtmHgt(buffer: ArrayBuffer, fileName: string): ExtraAsciiGrid | null {
  const count = buffer.byteLength / 2;
  const side = Math.round(Math.sqrt(count));
  if (side * side !== count || side < 10) return null;

  // Parse SW corner from SRTM filename like N53W114.hgt
  let lat = 0;
  let lng = 0;
  const m = fileName.toUpperCase().match(/([NS])(\d{2})([EW])(\d{3})/);
  if (m) {
    lat = parseInt(m[2], 10) * (m[1] === 'S' ? -1 : 1);
    lng = parseInt(m[4], 10) * (m[3] === 'W' ? -1 : 1);
  }

  // Downsample huge 3601x3601 grids smoothly for instant in-browser raster preview/export (max 301x301)
  const step = Math.max(1, Math.floor(side / 240));
  const dv = new DataView(buffer);
  const values: number[][] = [];
  for (let r = 0; r < side; r += step) {
    const row: number[] = [];
    for (let c = 0; c < side; c += step) {
      const elev = dv.getInt16((r * side + c) * 2, false); // big-endian signed int16
      row.push(elev === -32768 ? -9999 : elev);
    }
    values.push(row);
  }
  return {
    ncols: values[0]?.length || 0,
    nrows: values.length,
    xllcorner: lng,
    yllcorner: lat,
    cellsize: 1 / Math.max(1, values.length - 1),
    nodata: -9999,
    values,
  };
}

export function parseSurferAsciiGrd(text: string): ExtraAsciiGrid | null {
  const tokens = text.trim().split(/\s+/);
  if (tokens[0]?.toUpperCase() !== 'DSAA' || tokens.length < 10) return null;
  const ncols = parseInt(tokens[1], 10);
  const nrows = parseInt(tokens[2], 10);
  const xmin = parseFloat(tokens[3]);
  const xmax = parseFloat(tokens[4]);
  const ymin = parseFloat(tokens[5]);
  const ymax = parseFloat(tokens[6]);
  if (!Number.isFinite(ncols) || !Number.isFinite(nrows) || ncols <= 0 || nrows <= 0) return null;

  const cellsize = ncols > 1 ? (xmax - xmin) / (ncols - 1) : (ymax - ymin) / Math.max(1, nrows - 1);
  const values: number[][] = [];
  let idx = 9;
  for (let r = 0; r < nrows; r++) {
    const row: number[] = [];
    for (let c = 0; c < ncols; c++) {
      const v = parseFloat(tokens[idx++] ?? '-9999');
      row.push(v > 1e30 || !Number.isFinite(v) ? -9999 : v);
    }
    values.unshift(row); // Surfer DSAA stores south-to-north; flip to north-to-south
  }
  return { ncols, nrows, xllcorner: xmin, yllcorner: ymin, cellsize, nodata: -9999, values };
}

export function writeSurferAsciiGrd(g: ExtraAsciiGrid): string {
  let zmin = Infinity;
  let zmax = -Infinity;
  for (const row of g.values) {
    for (const v of row) {
      if (v === g.nodata) continue;
      if (v < zmin) zmin = v;
      if (v > zmax) zmax = v;
    }
  }
  if (!Number.isFinite(zmin)) { zmin = 0; zmax = 0; }
  const xmax = g.xllcorner + (g.ncols - 1) * g.cellsize;
  const ymax = g.yllcorner + (g.nrows - 1) * g.cellsize;
  const lines = [
    'DSAA',
    `${g.ncols} ${g.nrows}`,
    `${g.xllcorner} ${xmax}`,
    `${g.yllcorner} ${ymax}`,
    `${zmin} ${zmax}`,
  ];
  // Write south-to-north
  for (let r = g.values.length - 1; r >= 0; r--) {
    lines.push(g.values[r].map((v) => (v === g.nodata ? '1.70141e+038' : String(v))).join(' '));
  }
  return lines.join('\n');
}
