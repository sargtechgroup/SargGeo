import type { ExtraGeoFC, ExtraGeoFeature, ExtraAsciiGrid } from './extraFormats.ts';

// ============================================================================
// 1. Garmin FIT Binary Protocol (.fit) — Read GPS Tracks & Waypoints
// ============================================================================
export function parseGarminFit(buffer: ArrayBuffer): ExtraGeoFC {
  const dv = new DataView(buffer);
  const u8 = new Uint8Array(buffer);
  if (buffer.byteLength < 14) return { type: 'FeatureCollection', features: [] };

  const headerSize = u8[0];
  const dataSize = dv.getUint32(4, true);
  const sig = String.fromCharCode(u8[8], u8[9], u8[10], u8[11]);
  if (sig !== '.FIT') return { type: 'FeatureCollection', features: [] };

  const endOffset = Math.min(buffer.byteLength, headerSize + dataSize);
  let off = headerSize;

  interface FitFieldDef {
    num: number;
    size: number;
    baseType: number;
  }
  interface FitLocalDef {
    globalMsgNum: number;
    littleEndian: boolean;
    fields: FitFieldDef[];
    devBytes: number;
  }

  const localDefs = new Map<number, FitLocalDef>();
  const trackCoords: number[][] = [];
  const features: ExtraGeoFeature[] = [];
  const SEMICIRCLE_TO_DEG = 180 / Math.pow(2, 31);

  while (off < endOffset) {
    const recHeader = u8[off++];
    if (recHeader & 0x80) {
      // Compressed timestamp header
      const localNum = (recHeader >> 5) & 0x03;
      const def = localDefs.get(localNum);
      if (!def) break;
      const recBytes = def.fields.reduce((s, f) => s + f.size, 0) + def.devBytes;
      if (off + recBytes > endOffset) break;
      off += recBytes;
      continue;
    }

    const isDefinition = Boolean(recHeader & 0x40);
    const hasDevData = Boolean(recHeader & 0x20);
    const localNum = recHeader & 0x0f;

    if (isDefinition) {
      if (off + 5 > endOffset) break;
      off += 1; // reserved
      const arch = u8[off++]; // 0 = little-endian, 1 = big-endian
      const littleEndian = arch === 0;
      const globalMsgNum = dv.getUint16(off, littleEndian);
      off += 2;
      const numFields = u8[off++];
      const fields: FitFieldDef[] = [];
      for (let i = 0; i < numFields && off + 3 <= endOffset; i++) {
        fields.push({ num: u8[off], size: u8[off + 1], baseType: u8[off + 2] & 0x1f });
        off += 3;
      }
      let devBytes = 0;
      if (hasDevData && off < endOffset) {
        const numDev = u8[off++];
        for (let i = 0; i < numDev && off + 3 <= endOffset; i++) {
          devBytes += u8[off + 1];
          off += 3;
        }
      }
      localDefs.set(localNum, { globalMsgNum, littleEndian, fields, devBytes });
    } else {
      const def = localDefs.get(localNum);
      if (!def) break;
      const recStart = off;
      let latRaw: number | null = null;
      let lngRaw: number | null = null;
      let altRaw: number | null = null;

      for (const f of def.fields) {
        if (off + f.size > endOffset) break;
        if (def.globalMsgNum === 20) {
          // Record message: 0=position_lat (sint32), 1=position_long (sint32), 2=altitude (uint16)
          if (f.num === 0 && f.size === 4) {
            const v = dv.getInt32(off, def.littleEndian);
            if (v !== 0x7fffffff) latRaw = v;
          } else if (f.num === 1 && f.size === 4) {
            const v = dv.getInt32(off, def.littleEndian);
            if (v !== 0x7fffffff) lngRaw = v;
          } else if (f.num === 2 && f.size === 2) {
            const v = dv.getUint16(off, def.littleEndian);
            if (v !== 0xffff) altRaw = v / 5 - 500;
          }
        }
        off += f.size;
      }
      off = recStart + def.fields.reduce((s, f) => s + f.size, 0) + def.devBytes;

      if (latRaw !== null && lngRaw !== null) {
        const lat = latRaw * SEMICIRCLE_TO_DEG;
        const lng = lngRaw * SEMICIRCLE_TO_DEG;
        if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
          trackCoords.push(altRaw !== null ? [lng, lat, Math.round(altRaw)] : [lng, lat]);
        }
      }
    }
  }

  if (trackCoords.length >= 2) {
    features.push({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: trackCoords },
      properties: { Name: 'Garmin FIT Track', Points: trackCoords.length },
    });
  } else if (trackCoords.length === 1) {
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: trackCoords[0] },
      properties: { Name: 'Garmin FIT Point' },
    });
  }
  return { type: 'FeatureCollection', features };
}

// ============================================================================
// 2. Garmin MapSource Text (.txt) — Read Waypoints & Trackpoints
// ============================================================================
function parseGarminCoordPair(str: string): [number, number] | null {
  // Matches formats like "N53 32.766 W113 29.628" or "N53.54610 W113.49380"
  const dm = str.match(/([NS])\s*(\d+)\s+([\d.]+)\s+([EW])\s*(\d+)\s+([\d.]+)/i);
  if (dm) {
    const lat = (parseInt(dm[2], 10) + parseFloat(dm[3]) / 60) * (dm[1].toUpperCase() === 'S' ? -1 : 1);
    const lng = (parseInt(dm[5], 10) + parseFloat(dm[6]) / 60) * (dm[4].toUpperCase() === 'W' ? -1 : 1);
    return [lng, lat];
  }
  const dd = str.match(/([NS])\s*([\d.]+)\s+([EW])\s*([\d.]+)/i);
  if (dd) {
    const lat = parseFloat(dd[2]) * (dd[1].toUpperCase() === 'S' ? -1 : 1);
    const lng = parseFloat(dd[4]) * (dd[3].toUpperCase() === 'W' ? -1 : 1);
    return [lng, lat];
  }
  return null;
}

export function parseGarminMapSourceTxt(text: string): ExtraGeoFC {
  const features: ExtraGeoFeature[] = [];
  const trackCoords: number[][] = [];
  for (const raw of text.split(/\r?\n/)) {
    const parts = raw.split('\t').map((s) => s.trim());
    if (parts[0] === 'Waypoint' && parts.length >= 5) {
      const coord = parts.map(parseGarminCoordPair).find(Boolean);
      if (coord) {
        features.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: coord },
          properties: { Name: parts[1] || 'Waypoint', Description: parts[3] || '' },
        });
      }
    } else if (parts[0] === 'Trackpoint' && parts.length >= 2) {
      const coord = parseGarminCoordPair(parts[1]);
      if (coord) trackCoords.push(coord);
    }
  }
  if (trackCoords.length >= 2) {
    features.unshift({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: trackCoords },
      properties: { Name: 'Garmin MapSource Track', Points: trackCoords.length },
    });
  }
  return { type: 'FeatureCollection', features };
}

// ============================================================================
// 3. OpenStreetMap XML (.osm) — Read Nodes, Ways & Polygons
// ============================================================================
export function parseOsmXml(xmlText: string): ExtraGeoFC {
  const doc = new DOMParser().parseFromString(xmlText, 'text/xml');
  const nodeMap = new Map<string, [number, number]>();
  const features: ExtraGeoFeature[] = [];

  for (const n of Array.from(doc.getElementsByTagName('node'))) {
    const id = n.getAttribute('id') || '';
    const lat = parseFloat(n.getAttribute('lat') || '');
    const lon = parseFloat(n.getAttribute('lon') || '');
    if (!id || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    nodeMap.set(id, [lon, lat]);

    const tags = Array.from(n.getElementsByTagName('tag'));
    if (tags.length > 0) {
      const props: Record<string, unknown> = { osm_id: id };
      for (const t of tags) {
        const k = t.getAttribute('k');
        if (k) props[k] = t.getAttribute('v') || '';
      }
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [lon, lat] },
        properties: props,
      });
    }
  }

  for (const w of Array.from(doc.getElementsByTagName('way'))) {
    const coords: number[][] = [];
    for (const nd of Array.from(w.getElementsByTagName('nd'))) {
      const ref = nd.getAttribute('ref') || '';
      const pt = nodeMap.get(ref);
      if (pt) coords.push(pt);
    }
    if (coords.length < 2) continue;
    const props: Record<string, unknown> = { osm_id: w.getAttribute('id') || '' };
    for (const t of Array.from(w.getElementsByTagName('tag'))) {
      const k = t.getAttribute('k');
      if (k) props[k] = t.getAttribute('v') || '';
    }
    const first = coords[0];
    const last = coords[coords.length - 1];
    const isClosed = coords.length >= 4 && first[0] === last[0] && first[1] === last[1];
    features.push({
      type: 'Feature',
      geometry: isClosed
        ? { type: 'Polygon', coordinates: [coords] }
        : { type: 'LineString', coordinates: coords },
      properties: props,
    });
  }

  return { type: 'FeatureCollection', features };
}

// ============================================================================
// 4. Geoconcept Export (.gxt) — Read & Write
// ============================================================================
export function parseGeoconceptGxt(text: string): ExtraGeoFC {
  const features: ExtraGeoFeature[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('//')) continue;
    const cols = line.split('\t');
    if (cols.length < 6) continue;
    const nums = cols.map(Number).filter(Number.isFinite);
    if (nums.length >= 4) {
      const x = nums[nums.length - 2];
      const y = nums[nums.length - 1];
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [x, y] },
        properties: {
          ID: cols[0],
          Class: cols[1] || '',
          SubClass: cols[2] || '',
          Name: cols[3] || cols[0],
        },
      });
    }
  }
  return { type: 'FeatureCollection', features };
}

export function writeGeoconceptGxt(fc: ExtraGeoFC): string {
  const lines = [
    '//#VERSION 1.0',
    '//#DELIMITER \\t',
    '//#SYSCOORD WGS84',
    '//#UNIT METRE',
  ];
  fc.features.forEach((f, idx) => {
    const name = String(f.properties?.Name ?? f.properties?.name ?? `Feature_${idx + 1}`).replace(/\t/g, ' ');
    if (f.geometry?.type === 'Point') {
      const [x, y] = f.geometry.coordinates;
      lines.push(`${idx + 1}\tGeoCenter\tPoint\t${name}\t${x}\t${y}`);
    } else if (f.geometry?.type === 'LineString' && f.geometry.coordinates.length >= 2) {
      const pts = f.geometry.coordinates as number[][];
      const flat = pts.map((p) => `${p[0]}\t${p[1]}`).join('\t');
      lines.push(`${idx + 1}\tGeoCenter\tLine\t${name}\t${pts.length}\t${flat}`);
    }
  });
  return lines.join('\r\n');
}

// ============================================================================
// 5. WAsP .map (Wind Atlas Terrain Contours) — Read & Write
// ============================================================================
export function parseWaspMap(text: string): ExtraGeoFC {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const features: ExtraGeoFeature[] = [];
  let i = 4; // skip 4-line WAsP header
  while (i < lines.length) {
    const headerNums = lines[i].split(/\s+/).map(Number);
    if (headerNums.length >= 2 && Number.isFinite(headerNums[headerNums.length - 1])) {
      const count = Math.round(headerNums[headerNums.length - 1]);
      const elev = headerNums[0];
      i++;
      const coords: number[][] = [];
      while (coords.length < count && i < lines.length) {
        const nums = lines[i++].split(/\s+/).map(Number).filter(Number.isFinite);
        for (let k = 0; k + 1 < nums.length && coords.length < count; k += 2) {
          coords.push([nums[k], nums[k + 1]]);
        }
      }
      if (coords.length >= 2) {
        features.push({
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: coords },
          properties: { Elevation: elev, Points: coords.length },
        });
      }
    } else {
      i++;
    }
  }
  return { type: 'FeatureCollection', features };
}

export function writeWaspMap(fc: ExtraGeoFC, title: string): string {
  const lines = [
    `+ ${title}`,
    '0.0 0.0 0.0 0.0',
    '1.0 0.0 1.0 0.0',
    '1.0 0.0',
  ];
  for (const f of fc.features) {
    const elev = Number(f.properties?.Elevation ?? f.properties?.elevation ?? 0) || 0;
    let pts: number[][] = [];
    if (f.geometry?.type === 'LineString') pts = f.geometry.coordinates;
    else if (f.geometry?.type === 'Polygon') pts = f.geometry.coordinates[0] || [];
    if (pts.length < 2) continue;
    lines.push(`${elev} ${pts.length}`);
    for (const p of pts) lines.push(`${p[0]} ${p[1]}`);
  }
  return lines.join('\r\n');
}

// ============================================================================
// 6. SOSI Norway (.sos) & INTERLIS 1 (.itf) — Read
// ============================================================================
export function parseSosi(text: string): ExtraGeoFC {
  const lines = text.split(/\r?\n/);
  const features: ExtraGeoFeature[] = [];
  let scale = 1;
  let curType: 'Point' | 'LineString' | null = null;
  let curProps: Record<string, unknown> = {};
  let curCoords: number[][] = [];
  let inCoords = false;

  const flush = () => {
    if (!curType || curCoords.length === 0) return;
    if (curType === 'Point') {
      features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: curCoords[0] }, properties: curProps });
    } else if (curCoords.length >= 2) {
      features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: curCoords }, properties: curProps });
    }
    curCoords = [];
    curProps = {};
    inCoords = false;
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('!')) continue;
    const enh = line.match(/^\.\.\.ENHET\s+([\d.]+)/i);
    if (enh) { scale = parseFloat(enh[1]) || 1; continue; }

    if (/^\.PUNKT\b/i.test(line)) { flush(); curType = 'Point'; continue; }
    if (/^\.(KURVE|FLATE)\b/i.test(line)) { flush(); curType = 'LineString'; continue; }
    if (/^\.\.NØH?\b/i.test(line)) { inCoords = true; continue; }

    if (line.startsWith('..')) {
      inCoords = false;
      const m = line.match(/^\.\.([A-ZÆØÅ0-9_]+)\s+(.+)$/i);
      if (m) curProps[m[1]] = m[2].replace(/^"|"$/g, '');
      continue;
    }

    if (inCoords) {
      const nums = line.split(/\s+/).map(Number);
      if (nums.length >= 2 && Number.isFinite(nums[0]) && Number.isFinite(nums[1])) {
        // SOSI is North East -> GeoJSON [East, North]
        curCoords.push([nums[1] * scale, nums[0] * scale]);
      }
    }
  }
  flush();
  return { type: 'FeatureCollection', features };
}

export function parseInterlisItf(text: string): ExtraGeoFC {
  const features: ExtraGeoFeature[] = [];
  let curCoords: number[][] = [];
  let curName = '';
  const flush = () => {
    if (curCoords.length >= 2) {
      features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: curCoords }, properties: { Name: curName || 'ITF Line' } });
    } else if (curCoords.length === 1) {
      features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: curCoords[0] }, properties: { Name: curName || 'ITF Point' } });
    }
    curCoords = [];
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('OBJE')) {
      flush();
      const parts = line.split(/\s+/);
      curName = parts[1] || 'OBJE';
    } else if (line.startsWith('STPT') || line.startsWith('LIPT')) {
      const parts = line.split(/\s+/).slice(1).map(Number);
      if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
        curCoords.push([parts[0], parts[1]]);
      }
    } else if (line.startsWith('ELIN')) {
      flush();
    }
  }
  flush();
  return { type: 'FeatureCollection', features };
}

// ============================================================================
// 7. ZMap Plus Grid (.zmap, .dat) — Read & Write (Oil & Gas Surface Grid)
// ============================================================================
export function parseZmapGrid(text: string): ExtraAsciiGrid | null {
  const lines = text.split(/\r?\n/);
  let headerAtIdx = -1;
  let secondAtIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (t.startsWith('@')) {
      if (headerAtIdx < 0) headerAtIdx = i;
      else { secondAtIdx = i; break; }
    }
  }
  if (headerAtIdx < 0 || secondAtIdx < 0) return null;

  const metaLine = (lines[headerAtIdx + 2] || '').split(',').map((s) => parseFloat(s.trim()));
  if (metaLine.length < 6) return null;
  const nrows = Math.round(metaLine[0]);
  const ncols = Math.round(metaLine[1]);
  const xmin = metaLine[2];
  const xmax = metaLine[3];
  const ymin = metaLine[4];
  const ymax = metaLine[5];
  if (!Number.isFinite(nrows) || !Number.isFinite(ncols) || nrows <= 0 || ncols <= 0) return null;

  const cellsize = ncols > 1 ? (xmax - xmin) / (ncols - 1) : (ymax - ymin) / Math.max(1, nrows - 1);
  const tokens = lines.slice(secondAtIdx + 1).join(' ').trim().split(/\s+/).map(Number);
  const values: number[][] = Array.from({ length: nrows }, () => new Array(ncols).fill(-9999));

  // ZMap+ stores column-major, north-to-south
  let idx = 0;
  for (let c = 0; c < ncols; c++) {
    for (let r = 0; r < nrows; r++) {
      const v = tokens[idx++];
      values[r][c] = Number.isFinite(v) && v < 1e20 && v > -1e20 ? v : -9999;
    }
  }
  return { ncols, nrows, xllcorner: xmin, yllcorner: ymin, cellsize, nodata: -9999, values };
}

export function writeZmapGrid(g: ExtraAsciiGrid, name: string): string {
  const xmax = g.xllcorner + (g.ncols - 1) * g.cellsize;
  const ymax = g.yllcorner + (g.nrows - 1) * g.cellsize;
  const lines = [
    `! ${name} — Exported by My GeoCenter`,
    '@GRID, GRID, 5',
    '15, -9999.0, , 4, 1',
    `${g.nrows}, ${g.ncols}, ${g.xllcorner}, ${xmax}, ${g.yllcorner}, ${ymax}`,
    '0.0, 0.0, 0.0',
    '@',
  ];
  for (let c = 0; c < g.ncols; c++) {
    const colVals: string[] = [];
    for (let r = 0; r < g.nrows; r++) {
      colVals.push(String(g.values[r]?.[c] ?? -9999));
    }
    for (let i = 0; i < colVals.length; i += 5) {
      lines.push(colVals.slice(i, i + 5).join(' '));
    }
  }
  return lines.join('\n');
}

// ============================================================================
// 8. Surfer 7 Binary Grid (.grd DSRB), HF2 (.hf2), VTP BT (.bt) & Netpbm (.pgm/.ppm)
// ============================================================================
export function parseSurfer7BinaryGrd(buffer: ArrayBuffer): ExtraAsciiGrid | null {
  if (buffer.byteLength < 80) return null;
  const dv = new DataView(buffer);
  const sig = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (sig !== 'DSRB') return null;

  let off = 4;
  let nrows = 0, ncols = 0, xLL = 0, yLL = 0, xSize = 1, blankVal = 1.70141e38;
  const values: number[][] = [];

  while (off + 8 <= buffer.byteLength) {
    const id = String.fromCharCode(dv.getUint8(off), dv.getUint8(off + 1), dv.getUint8(off + 2), dv.getUint8(off + 3));
    const size = dv.getUint32(off + 4, true);
    off += 8;
    if (off + size > buffer.byteLength) break;

    if (id === 'GRID' && size >= 64) {
      nrows = dv.getInt32(off, true);
      ncols = dv.getInt32(off + 4, true);
      xLL = dv.getFloat64(off + 8, true);
      yLL = dv.getFloat64(off + 16, true);
      xSize = dv.getFloat64(off + 24, true);
      blankVal = dv.getFloat64(off + 56, true);
    } else if (id === 'DATA' && nrows > 0 && ncols > 0) {
      for (let r = 0; r < nrows; r++) {
        const row: number[] = [];
        for (let c = 0; c < ncols; c++) {
          const v = dv.getFloat64(off + (r * ncols + c) * 8, true);
          row.push(v >= blankVal * 0.99 || !Number.isFinite(v) ? -9999 : v);
        }
        values.unshift(row);
      }
    }
    off += size;
  }
  if (values.length === 0) return null;
  return { ncols, nrows, xllcorner: xLL, yllcorner: yLL, cellsize: xSize, nodata: -9999, values };
}

export function parseVtpBt(buffer: ArrayBuffer): ExtraAsciiGrid | null {
  if (buffer.byteLength < 256) return null;
  const dv = new DataView(buffer);
  const sig = String.fromCharCode(...Array.from(new Uint8Array(buffer, 0, 7)));
  if (sig !== 'binterr') return null;

  const ncols = dv.getInt32(10, true);
  const nrows = dv.getInt32(14, true);
  const dataSize = dv.getInt16(18, true);
  const isFloat = dv.getInt16(20, true) === 1;
  const left = dv.getFloat64(28, true);
  const right = dv.getFloat64(36, true);
  const bottom = dv.getFloat64(44, true);
  if (ncols <= 0 || nrows <= 0 || ncols * nrows > 4000000) return null;

  const values: number[][] = Array.from({ length: nrows }, () => new Array(ncols).fill(-9999));
  let off = 256;
  for (let c = 0; c < ncols; c++) {
    for (let r = nrows - 1; r >= 0; r--) {
      if (off + dataSize > buffer.byteLength) break;
      const v = isFloat
        ? dv.getFloat32(off, true)
        : dataSize === 2
          ? dv.getInt16(off, true)
          : dv.getInt32(off, true);
      values[r][c] = Number.isFinite(v) ? v : -9999;
      off += dataSize;
    }
  }
  const cellsize = ncols > 1 ? (right - left) / (ncols - 1) : 1;
  return { ncols, nrows, xllcorner: left, yllcorner: bottom, cellsize, nodata: -9999, values };
}

export function writeVtpBt(g: ExtraAsciiGrid): Uint8Array {
  const headerLen = 256;
  const buf = new ArrayBuffer(headerLen + g.ncols * g.nrows * 4);
  const dv = new DataView(buf);
  const u8 = new Uint8Array(buf);
  const sig = new TextEncoder().encode('binterr1.3');
  u8.set(sig, 0);
  dv.setInt32(10, g.ncols, true);
  dv.setInt32(14, g.nrows, true);
  dv.setInt16(18, 4, true); // 4-byte float
  dv.setInt16(20, 1, true); // float flag
  dv.setFloat64(28, g.xllcorner, true);
  dv.setFloat64(36, g.xllcorner + (g.ncols - 1) * g.cellsize, true);
  dv.setFloat64(44, g.yllcorner, true);
  dv.setFloat64(52, g.yllcorner + (g.nrows - 1) * g.cellsize, true);

  let off = headerLen;
  for (let c = 0; c < g.ncols; c++) {
    for (let r = g.nrows - 1; r >= 0; r--) {
      dv.setFloat32(off, g.values[r]?.[c] ?? 0, true);
      off += 4;
    }
  }
  return u8;
}

export function parseNetpbm(buffer: ArrayBuffer): ExtraAsciiGrid | null {
  const u8 = new Uint8Array(buffer);
  const headerText = new TextDecoder('latin1').decode(u8.slice(0, Math.min(u8.length, 512)));
  const m = headerText.match(/^(P[1-6])\s+(?:#[^\n]*\n\s*)*(\d+)\s+(\d+)(?:\s+(\d+))?\s/);
  if (!m) return null;
  const magic = m[1];
  const ncols = parseInt(m[2], 10);
  const nrows = parseInt(m[3], 10);
  if (ncols <= 0 || nrows <= 0 || ncols * nrows > 4000000) return null;

  const dataOffset = m[0].length;
  const values: number[][] = [];
  if (magic === 'P2' || magic === 'P3' || magic === 'P1') {
    const tokens = new TextDecoder('latin1').decode(u8.slice(dataOffset)).trim().split(/\s+/).map(Number);
    const stride = magic === 'P3' ? 3 : 1;
    let idx = 0;
    for (let r = 0; r < nrows; r++) {
      const row: number[] = [];
      for (let c = 0; c < ncols; c++) {
        if (stride === 3) {
          const val = Math.round(((tokens[idx] || 0) + (tokens[idx + 1] || 0) + (tokens[idx + 2] || 0)) / 3);
          row.push(val);
          idx += 3;
        } else {
          row.push(tokens[idx++] || 0);
        }
      }
      values.push(row);
    }
  } else {
    const stride = magic === 'P6' ? 3 : 1;
    let off = dataOffset;
    for (let r = 0; r < nrows; r++) {
      const row: number[] = [];
      for (let c = 0; c < ncols; c++) {
        if (stride === 3) {
          row.push(Math.round(((u8[off] || 0) + (u8[off + 1] || 0) + (u8[off + 2] || 0)) / 3));
          off += 3;
        } else {
          row.push(u8[off++] || 0);
        }
      }
      values.push(row);
    }
  }
  return { ncols, nrows, xllcorner: 0, yllcorner: 0, cellsize: 1, nodata: -9999, values };
}

export function writeNetpbmPgm(g: ExtraAsciiGrid): string {
  let maxV = 1;
  for (const row of g.values) {
    for (const v of row) {
      if (v !== g.nodata && v > maxV) maxV = Math.round(v);
    }
  }
  const scale = maxV > 255 ? 255 / maxV : 1;
  const lines = ['P2', `${g.ncols} ${g.nrows}`, '255'];
  for (const row of g.values) {
    lines.push(
      row.map((v) => (v === g.nodata ? '0' : String(Math.max(0, Math.min(255, Math.round(v * scale)))))).join(' ')
    );
  }
  return lines.join('\n');
}
