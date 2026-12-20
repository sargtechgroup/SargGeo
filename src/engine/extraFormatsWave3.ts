import type { ExtraGeoFC, ExtraGeoFeature, ExtraAsciiGrid } from './extraFormats.ts';

// ============================================================================
// 1. Arc/Info E00 (ASCII) Coverage (.e00) — Read ARC polylines & LAB points
// ============================================================================
export function parseArcInfoE00(text: string): ExtraGeoFC {
  const lines = text.split(/\r?\n/);
  const features: ExtraGeoFeature[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trim();
    // ARC section (2 = single precision, 3 = double precision)
    if (/^ARC\s+[23]$/.test(line)) {
      const isDouble = line.endsWith('3');
      i++;
      while (i < lines.length) {
        const hdr = lines[i].trim();
        if (hdr.startsWith('-1')) { i++; break; }
        const nums = hdr.split(/\s+/).map(Number);
        if (nums.length >= 7 && Number.isFinite(nums[0]) && Number.isFinite(nums[6])) {
          const arcId = nums[0];
          const nPts = Math.max(0, Math.min(50000, Math.round(nums[6])));
          i++;
          const coords: number[][] = [];
          while (coords.length < nPts && i < lines.length) {
            const vals = lines[i++].trim().split(/\s+/).map(Number).filter(Number.isFinite);
            for (let k = 0; k + 1 < vals.length && coords.length < nPts; k += 2) {
              coords.push([vals[k], vals[k + 1]]);
            }
          }
          if (coords.length >= 2) {
            features.push({
              type: 'Feature',
              geometry: { type: 'LineString', coordinates: coords },
              properties: { Arc_ID: arcId, Precision: isDouble ? 'Double' : 'Single', Points: coords.length },
            });
          }
        } else {
          i++;
        }
      }
      continue;
    }

    // LAB section (label points)
    if (/^LAB\s+[23]$/.test(line)) {
      i++;
      while (i < lines.length) {
        const hdr = lines[i].trim();
        if (hdr.startsWith('-1')) { i++; break; }
        const nums = hdr.split(/\s+/).map(Number).filter(Number.isFinite);
        if (nums.length >= 4) {
          features.push({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [nums[2], nums[3]] },
            properties: { Label_ID: nums[0], Poly_ID: nums[1] },
          });
        }
        i += 2; // skip secondary coordinate line
      }
      continue;
    }
    i++;
  }
  return { type: 'FeatureCollection', features };
}

// ============================================================================
// 2. CityGML (.citygml, .gml) — Read 3D/2D posList & pos building geometries
// ============================================================================
export function parseCityGml(xmlText: string): ExtraGeoFC {
  const doc = new DOMParser().parseFromString(xmlText, 'text/xml');
  const features: ExtraGeoFeature[] = [];
  const members = Array.from(doc.getElementsByTagName('*')).filter((el) =>
    ['cityobjectmember', 'building', 'genericcityobject', 'road', 'landuse', 'waterbody'].includes(
      el.localName.toLowerCase()
    )
  );
  const targets = members.length > 0 ? members : [doc.documentElement];

  for (const el of targets) {
    const posLists = Array.from(el.getElementsByTagName('*')).filter(
      (n) => n.localName.toLowerCase() === 'poslist'
    );
    const nameEl = Array.from(el.getElementsByTagName('*')).find(
      (n) => n.localName.toLowerCase() === 'name'
    );
    const id = el.getAttribute('gml:id') || el.getAttribute('id') || '';
    const name = nameEl?.textContent?.trim() || id || el.localName;

    for (const pl of posLists) {
      const dim = parseInt(pl.getAttribute('srsDimension') || '3', 10) || 3;
      const nums = (pl.textContent || '').trim().split(/\s+/).map(Number).filter(Number.isFinite);
      const step = dim === 2 ? 2 : 3;
      const coords: number[][] = [];
      for (let k = 0; k + 1 < nums.length; k += step) {
        coords.push(step === 3 && Number.isFinite(nums[k + 2]) ? [nums[k], nums[k + 1], nums[k + 2]] : [nums[k], nums[k + 1]]);
      }
      if (coords.length >= 3) {
        const closed =
          coords[0][0] === coords[coords.length - 1][0] && coords[0][1] === coords[coords.length - 1][1];
        features.push({
          type: 'Feature',
          geometry: closed
            ? { type: 'Polygon', coordinates: [coords] }
            : { type: 'LineString', coordinates: coords },
          properties: { Name: name, CityGML_Type: el.localName, GML_ID: id },
        });
      }
    }
  }
  return { type: 'FeatureCollection', features };
}

// ============================================================================
// 3. VDV-451 / VDV-452 Public Transport (.x10) — Read & Write
// ============================================================================
function parseVdvCoord(raw: string): number {
  const n = parseFloat(raw);
  if (!Number.isFinite(n)) return NaN;
  if (Math.abs(n) <= 180) return n;
  // VDV-451 stores packed DDMMSS (or DDDMMSS) integer format
  const sign = n < 0 ? -1 : 1;
  const abs = Math.abs(Math.round(n));
  const deg = Math.floor(abs / 10000);
  const min = Math.floor((abs % 10000) / 100);
  const sec = abs % 100;
  return sign * (deg + min / 60 + sec / 3600);
}

export function parseVdv451(text: string): ExtraGeoFC {
  const features: ExtraGeoFeature[] = [];
  let cols: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('atr;')) {
      cols = line.split(';').slice(1).map((c) => c.trim());
    } else if (line.startsWith('rec;') && cols.length > 0) {
      const vals = line.split(';').slice(1).map((v) => v.trim().replace(/^"|"$/g, ''));
      const props: Record<string, unknown> = {};
      cols.forEach((c, idx) => { props[c] = vals[idx] ?? ''; });
      const lonKey = cols.find((c) => /LAENGE|LON|X_WERT/i.test(c));
      const latKey = cols.find((c) => /BREITE|LAT|Y_WERT/i.test(c));
      if (lonKey && latKey) {
        const lng = parseVdvCoord(String(props[lonKey]));
        const lat = parseVdvCoord(String(props[latKey]));
        if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
          features.push({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [lng, lat] },
            properties: props,
          });
        }
      }
    }
  }
  return { type: 'FeatureCollection', features };
}

export function writeVdv451(fc: ExtraGeoFC, tableName = 'REC_ORT'): string {
  const toPacked = (deg: number) => {
    const sign = deg < 0 ? -1 : 1;
    const abs = Math.abs(deg);
    const d = Math.floor(abs);
    const mFull = (abs - d) * 60;
    const m = Math.floor(mFull);
    const s = Math.round((mFull - m) * 60);
    return sign * (d * 10000 + m * 100 + s);
  };
  const lines = [
    'mod;DD.MM.YYYY;HH:MM:SS;aligned',
    'src;"My GeoCenter";"DD.MM.YYYY";"HH:MM:SS"',
    'chs;ISO8859-1',
    `tbl;${tableName}`,
    'atr;ORT_NR;ORT_NAME;ORT_POS_LAENGE;ORT_POS_BREITE',
    'frm;num[6.0];char[40];num[10.0];num[10.0]',
  ];
  let idx = 1;
  for (const f of fc.features) {
    const c =
      f.geometry?.type === 'Point'
        ? f.geometry.coordinates
        : f.geometry?.type === 'LineString'
          ? f.geometry.coordinates[0]
          : null;
    if (!c) continue;
    const name = String(f.properties?.Name ?? f.properties?.name ?? `Stop_${idx}`).replace(/;/g, ' ');
    lines.push(`rec;${idx};"${name}";${toPacked(Number(c[0]))};${toPacked(Number(c[1]))}`);
    idx++;
  }
  lines.push(`end;${idx - 1}`, 'eof;1');
  return lines.join('\r\n');
}

// ============================================================================
// 4. DeLorme GPL Track Log (.gpl) — Read Binary 56-byte GPS Records
// ============================================================================
export function parseDeLormeGpl(buffer: ArrayBuffer): ExtraGeoFC {
  const dv = new DataView(buffer);
  const recSize = 56;
  const coords: number[][] = [];
  for (let off = 0; off + recSize <= buffer.byteLength; off += recSize) {
    const lat = dv.getFloat64(off + 4, true);
    const lng = dv.getFloat64(off + 12, true);
    const alt = dv.getFloat64(off + 20, true);
    if (
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180 &&
      (lat !== 0 || lng !== 0)
    ) {
      coords.push(Number.isFinite(alt) && Math.abs(alt) < 20000 ? [lng, lat, Math.round(alt)] : [lng, lat]);
    }
  }
  const features: ExtraGeoFeature[] = [];
  if (coords.length >= 2) {
    features.push({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: coords },
      properties: { Name: 'DeLorme GPL Track', Points: coords.length },
    });
  } else if (coords.length === 1) {
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: coords[0] },
      properties: { Name: 'DeLorme GPL Point' },
    });
  }
  return { type: 'FeatureCollection', features };
}

// ============================================================================
// 5. OziExplorer MAP Calibration (.map) & ERMapper ERS (.ers) & GDAL VRT (.vrt)
// ============================================================================
export function parseOziMapCalibration(text: string): ExtraGeoFC {
  const corners: number[][] = [];
  const features: ExtraGeoFeature[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('MMPLL,')) {
      const p = line.split(',').map((s) => s.trim());
      const lng = parseFloat(p[2]);
      const lat = parseFloat(p[3]);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        corners.push([lng, lat]);
        features.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [lng, lat] },
          properties: { Name: `Corner ${p[1]}`, Type: 'OziExplorer Map Corner' },
        });
      }
    }
  }
  if (corners.length >= 3) {
    features.unshift({
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [[...corners, corners[0]]] },
      properties: { Name: 'OziExplorer Calibrated Map Extent' },
    });
  }
  return { type: 'FeatureCollection', features };
}

export function parseGdalVrtFootprint(xmlText: string, name: string): ExtraGeoFC {
  const doc = new DOMParser().parseFromString(xmlText, 'text/xml');
  const ds = doc.querySelector('VRTDataset');
  const width = parseInt(ds?.getAttribute('rasterXSize') || '0', 10);
  const height = parseInt(ds?.getAttribute('rasterYSize') || '0', 10);
  const gtText = doc.querySelector('GeoTransform')?.textContent || '';
  const gt = gtText.split(',').map((s) => parseFloat(s.trim()));
  if (width > 0 && height > 0 && gt.length >= 6 && gt.every(Number.isFinite)) {
    const x0 = gt[0];
    const y0 = gt[3];
    const x1 = gt[0] + width * gt[1];
    const y1 = gt[3] + height * gt[5];
    return {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: {
            type: 'Polygon',
            coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]],
          },
          properties: { Name: name, Width: width, Height: height, Type: 'GDAL VRT Extent' },
        },
      ],
    };
  }
  return { type: 'FeatureCollection', features: [] };
}

// ============================================================================
// 6. HF2 Heightfield (.hf2) — Read & Write
// ============================================================================
export function parseHf2(buffer: ArrayBuffer): ExtraAsciiGrid | null {
  if (buffer.byteLength < 32) return null;
  const dv = new DataView(buffer);
  const sig = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2));
  if (sig !== 'HF2') return null;

  const ncols = dv.getUint32(6, true);
  const nrows = dv.getUint32(10, true);
  const tileSize = dv.getUint16(14, true) || 256;
  const vertPrec = dv.getFloat32(16, true) || 0.01;
  const horizScale = dv.getFloat32(20, true) || 1;
  const extHeaderLen = dv.getUint32(24, true);
  if (ncols <= 0 || nrows <= 0 || ncols * nrows > 4000000) return null;

  const values: number[][] = Array.from({ length: nrows }, () => new Array(ncols).fill(0));
  let off = 28 + extHeaderLen;
  const tilesX = Math.ceil(ncols / tileSize);
  const tilesY = Math.ceil(nrows / tileSize);

  for (let ty = 0; ty < tilesY; ty++) {
    for (let tx = 0; tx < tilesX; tx++) {
      const tw = Math.min(tileSize, ncols - tx * tileSize);
      const th = Math.min(tileSize, nrows - ty * tileSize);
      if (off + 8 > buffer.byteLength) break;
      const vScale = dv.getFloat32(off, true);
      const vOff = dv.getFloat32(off + 4, true);
      off += 8;
      for (let r = 0; r < th; r++) {
        if (off >= buffer.byteLength) break;
        const lineDepth = dv.getUint8(off++);
        let curVal = off + 4 <= buffer.byteLength ? dv.getInt32(off, true) : 0;
        off += 4;
        const gy = nrows - 1 - (ty * tileSize + r);
        const gx0 = tx * tileSize;
        if (gy >= 0 && gy < nrows) values[gy][gx0] = vOff + curVal * (vScale || vertPrec);
        for (let c = 1; c < tw; c++) {
          let diff = 0;
          if (lineDepth === 1 && off + 1 <= buffer.byteLength) { diff = dv.getInt8(off); off += 1; }
          else if (lineDepth === 2 && off + 2 <= buffer.byteLength) { diff = dv.getInt16(off, true); off += 2; }
          else if (off + 4 <= buffer.byteLength) { diff = dv.getInt32(off, true); off += 4; }
          curVal += diff;
          if (gy >= 0 && gy < nrows && gx0 + c < ncols) {
            values[gy][gx0 + c] = vOff + curVal * (vScale || vertPrec);
          }
        }
      }
    }
  }
  return { ncols, nrows, xllcorner: 0, yllcorner: 0, cellsize: horizScale, nodata: -9999, values };
}

export function writeHf2(g: ExtraAsciiGrid): Uint8Array {
  // Single-tile HF2 writer (lineDepth=4 int32 differences)
  const tileSize = Math.max(g.ncols, g.nrows, 16);
  const vScale = 0.01;
  const bodySize = 8 + g.nrows * (1 + g.ncols * 4);
  const buf = new ArrayBuffer(28 + bodySize);
  const dv = new DataView(buf);
  const u8 = new Uint8Array(buf);
  u8.set(new TextEncoder().encode('HF2\0'), 0);
  dv.setUint16(4, 2, true); // file version
  dv.setUint32(6, g.ncols, true);
  dv.setUint32(10, g.nrows, true);
  dv.setUint16(14, tileSize, true);
  dv.setFloat32(16, vScale, true);
  dv.setFloat32(20, g.cellsize || 1, true);
  dv.setUint32(24, 0, true);

  let off = 28;
  dv.setFloat32(off, vScale, true);
  dv.setFloat32(off + 4, 0, true);
  off += 8;
  for (let r = g.nrows - 1; r >= 0; r--) {
    dv.setUint8(off++, 4);
    let prev = Math.round((g.values[r]?.[0] ?? 0) / vScale);
    dv.setInt32(off, prev, true);
    off += 4;
    for (let c = 1; c < g.ncols; c++) {
      const cur = Math.round((g.values[r]?.[c] ?? 0) / vScale);
      dv.setInt32(off, cur - prev, true);
      prev = cur;
      off += 4;
    }
  }
  return u8;
}

// ============================================================================
// 7. Terragen Terrain (.ter, .terrain) — Read & Write
// ============================================================================
export function parseTerragenTer(buffer: ArrayBuffer): ExtraAsciiGrid | null {
  if (buffer.byteLength < 32) return null;
  const sig = new TextDecoder('latin1').decode(new Uint8Array(buffer, 0, 16));
  if (!sig.startsWith('TERRAGENTERRAIN')) return null;

  const dv = new DataView(buffer);
  let off = 16;
  let size = 0;
  let xpts = 0;
  let ypts = 0;
  let scalX = 30;
  let values: number[][] = [];

  while (off + 4 <= buffer.byteLength) {
    const tag = new TextDecoder('latin1').decode(new Uint8Array(buffer, off, 4));
    off += 4;
    if (tag === 'SIZE' && off + 4 <= buffer.byteLength) {
      size = dv.getUint16(off, true) + 1;
      xpts = size;
      ypts = size;
      off += 4;
    } else if (tag === 'XPTS' && off + 4 <= buffer.byteLength) {
      xpts = dv.getUint16(off, true);
      off += 4;
    } else if (tag === 'YPTS' && off + 4 <= buffer.byteLength) {
      ypts = dv.getUint16(off, true);
      off += 4;
    } else if (tag === 'SCAL' && off + 12 <= buffer.byteLength) {
      scalX = dv.getFloat32(off, true) || 30;
      off += 12;
    } else if (tag === 'ALTW' && off + 4 <= buffer.byteLength) {
      const heightScale = dv.getInt16(off, true);
      const baseHeight = dv.getInt16(off + 2, true);
      off += 4;
      values = [];
      for (let r = 0; r < ypts; r++) {
        const row: number[] = [];
        for (let c = 0; c < xpts; c++) {
          if (off + 2 > buffer.byteLength) { row.push(-9999); continue; }
          const raw = dv.getInt16(off, true);
          off += 2;
          row.push(baseHeight + (raw * heightScale) / 65536);
        }
        values.unshift(row);
      }
      break;
    } else if (tag === 'EOF ') {
      break;
    } else {
      off += 4;
    }
  }
  if (values.length === 0) return null;
  return { ncols: xpts, nrows: ypts, xllcorner: 0, yllcorner: 0, cellsize: scalX, nodata: -9999, values };
}

export function writeTerragenTer(g: ExtraAsciiGrid): Uint8Array {
  const totalBytes = 16 + 8 + 8 + 8 + 16 + 8 + g.ncols * g.nrows * 2 + 4;
  const buf = new ArrayBuffer(totalBytes);
  const dv = new DataView(buf);
  const u8 = new Uint8Array(buf);
  const enc = new TextEncoder();
  u8.set(enc.encode('TERRAGENTERRAIN '), 0);
  let off = 16;
  u8.set(enc.encode('SIZE'), off); dv.setUint16(off + 4, Math.max(0, Math.min(g.ncols, g.nrows) - 1), true); off += 8;
  u8.set(enc.encode('XPTS'), off); dv.setUint16(off + 4, g.ncols, true); off += 8;
  u8.set(enc.encode('YPTS'), off); dv.setUint16(off + 4, g.nrows, true); off += 8;
  u8.set(enc.encode('SCAL'), off);
  dv.setFloat32(off + 4, g.cellsize || 30, true);
  dv.setFloat32(off + 8, g.cellsize || 30, true);
  dv.setFloat32(off + 12, 1, true);
  off += 16;
  u8.set(enc.encode('ALTW'), off);
  dv.setInt16(off + 4, 256, true); // heightScale
  dv.setInt16(off + 6, 0, true);   // baseHeight
  off += 8;
  for (let r = g.nrows - 1; r >= 0; r--) {
    for (let c = 0; c < g.ncols; c++) {
      const elev = g.values[r]?.[c] ?? 0;
      const raw = Math.max(-32768, Math.min(32767, Math.round((elev * 65536) / 256)));
      dv.setInt16(off, raw, true);
      off += 2;
    }
  }
  u8.set(enc.encode('EOF '), off);
  return u8;
}

// ============================================================================
// 8. Military DTED (.dt0, .dt1, .dt2) & USGS ASCII DEM (.dem) & ENVI/ESRI (.bil/.bsq/.bip + .hdr)
// ============================================================================
export function parseDted(buffer: ArrayBuffer): ExtraAsciiGrid | null {
  if (buffer.byteLength < 3428) return null;
  const uhl = new TextDecoder('latin1').decode(new Uint8Array(buffer, 0, 80));
  if (!uhl.startsWith('UHL1')) return null;

  const parseDms = (s: string) => {
    const deg = parseInt(s.slice(0, 3), 10) || 0;
    const min = parseInt(s.slice(3, 5), 10) || 0;
    const sec = parseInt(s.slice(5, 7), 10) || 0;
    const hemi = s.slice(7, 8).toUpperCase();
    return (deg + min / 60 + sec / 3600) * (hemi === 'S' || hemi === 'W' ? -1 : 1);
  };
  const lng = parseDms(uhl.slice(4, 12));
  const lat = parseDms(uhl.slice(12, 20));
  const ncols = parseInt(uhl.slice(47, 51), 10);
  const nrows = parseInt(uhl.slice(51, 55), 10);
  if (!Number.isFinite(ncols) || !Number.isFinite(nrows) || ncols <= 0 || nrows <= 0) return null;

  const dv = new DataView(buffer);
  const step = Math.max(1, Math.floor(Math.max(ncols, nrows) / 200));
  const outCols = Math.ceil(ncols / step);
  const outRows = Math.ceil(nrows / step);
  const values: number[][] = Array.from({ length: outRows }, () => new Array(outCols).fill(-9999));

  const recLen = 8 + nrows * 2 + 4; // 8-byte header + 2*nrows data + 4-byte checksum
  const dataStart = 3428; // UHL(80) + DSI(648) + ACC(2700)
  for (let c = 0, oc = 0; c < ncols && oc < outCols; c += step, oc++) {
    const recOff = dataStart + c * recLen + 8;
    if (recOff + nrows * 2 > buffer.byteLength) break;
    for (let r = 0, or = 0; r < nrows && or < outRows; r += step, or++) {
      const raw = dv.getUint16(recOff + r * 2, false); // big-endian sign-magnitude
      const neg = Boolean(raw & 0x8000);
      const mag = raw & 0x7fff;
      const elev = neg ? -mag : mag;
      values[outRows - 1 - or][oc] = elev === -32767 ? -9999 : elev;
    }
  }
  return {
    ncols: outCols,
    nrows: outRows,
    xllcorner: lng,
    yllcorner: lat,
    cellsize: 1 / Math.max(1, outRows - 1),
    nodata: -9999,
    values,
  };
}

export function parseEnviRawRaster(rawBuffer: ArrayBuffer, hdrText: string): ExtraAsciiGrid | null {
  const getVal = (key: string) => {
    const m = hdrText.match(new RegExp(`^\\s*${key}\\s*[=:]?\\s*([^\\r\\n]+)`, 'im'));
    return m ? m[1].trim() : '';
  };
  const ncols = parseInt(getVal('samples') || getVal('ncols'), 10);
  const nrows = parseInt(getVal('lines') || getVal('nrows'), 10);
  const dataType = parseInt(getVal('data type') || '2', 10); // 1=u8, 2=i16, 3=i32, 4=f32
  const littleEndian = parseInt(getVal('byte order') || '0', 10) === 0;
  if (!Number.isFinite(ncols) || !Number.isFinite(nrows) || ncols <= 0 || nrows <= 0 || ncols * nrows > 4000000) {
    return null;
  }
  const bytesPerPx = dataType === 1 ? 1 : dataType === 2 || dataType === 12 ? 2 : 4;
  const dv = new DataView(rawBuffer);
  const values: number[][] = [];
  let off = 0;
  for (let r = 0; r < nrows; r++) {
    const row: number[] = [];
    for (let c = 0; c < ncols; c++) {
      if (off + bytesPerPx > rawBuffer.byteLength) { row.push(-9999); continue; }
      let v = 0;
      if (bytesPerPx === 1) v = dv.getUint8(off);
      else if (bytesPerPx === 2) v = dv.getInt16(off, littleEndian);
      else v = dataType === 4 ? dv.getFloat32(off, littleEndian) : dv.getInt32(off, littleEndian);
      row.push(Number.isFinite(v) ? v : -9999);
      off += bytesPerPx;
    }
    values.push(row);
  }
  return { ncols, nrows, xllcorner: 0, yllcorner: 0, cellsize: 1, nodata: -9999, values };
}
