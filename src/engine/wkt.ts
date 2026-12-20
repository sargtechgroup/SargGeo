// Clean Well-Known Text (WKT) <-> GeoJSON Geometry converter

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function geometryToWkt(geom: any): string {
  if (!geom) return '';
  const fmtCoord = (c: number[]) =>
    c.length > 2 ? `${c[0]} ${c[1]} ${c[2]}` : `${c[0]} ${c[1]}`;
  const fmtRing = (ring: number[][]) => `(${ring.map(fmtCoord).join(', ')})`;

  switch (geom.type) {
    case 'Point':
      return `POINT (${fmtCoord(geom.coordinates)})`;
    case 'MultiPoint':
      return `MULTIPOINT (${geom.coordinates.map((c: number[]) => `(${fmtCoord(c)})`).join(', ')})`;
    case 'LineString':
      return `LINESTRING ${fmtRing(geom.coordinates)}`;
    case 'MultiLineString':
      return `MULTILINESTRING (${geom.coordinates.map(fmtRing).join(', ')})`;
    case 'Polygon':
      return `POLYGON (${geom.coordinates.map(fmtRing).join(', ')})`;
    case 'MultiPolygon':
      return `MULTIPOLYGON (${geom.coordinates.map((p: number[][][]) => `(${p.map(fmtRing).join(', ')})`).join(', ')})`;
    case 'GeometryCollection':
      return `GEOMETRYCOLLECTION (${(geom.geometries || []).map(geometryToWkt).join(', ')})`;
    default:
      return '';
  }
}

function parseCoordPair(str: string): number[] {
  const parts = str.trim().split(/\s+/).map(Number);
  return parts.filter((n) => !Number.isNaN(n));
}

function parseCoordList(str: string): number[][] {
  return str
    .split(',')
    .map((s) => parseCoordPair(s))
    .filter((c) => c.length >= 2);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function wktToGeometry(wktRaw: string): any | null {
  if (!wktRaw || typeof wktRaw !== 'string') return null;
  const wkt = wktRaw.trim().replace(/^SRID=\d+;/i, '').trim();
  const upper = wkt.toUpperCase();

  const innerMatch = wkt.match(/^[A-Z\s]+\((.*)\)$/i);
  if (!innerMatch) return null;
  const inner = innerMatch[1].trim();

  if (upper.startsWith('POINT')) {
    const c = parseCoordPair(inner.replace(/[()]/g, ''));
    return c.length >= 2 ? { type: 'Point', coordinates: c } : null;
  }
  if (upper.startsWith('LINESTRING')) {
    return { type: 'LineString', coordinates: parseCoordList(inner) };
  }
  if (upper.startsWith('POLYGON')) {
    const rings = inner
      .replace(/^\(/, '')
      .replace(/\)$/, '')
      .split(/\)\s*,\s*\(/)
      .map(parseCoordList);
    return { type: 'Polygon', coordinates: rings };
  }
  if (upper.startsWith('MULTIPOINT')) {
    const pts = inner
      .split(',')
      .map((s) => parseCoordPair(s.replace(/[()]/g, '')))
      .filter((c) => c.length >= 2);
    return { type: 'MultiPoint', coordinates: pts };
  }
  if (upper.startsWith('MULTILINESTRING')) {
    const lines = inner
      .replace(/^\(/, '')
      .replace(/\)$/, '')
      .split(/\)\s*,\s*\(/)
      .map(parseCoordList);
    return { type: 'MultiLineString', coordinates: lines };
  }
  if (upper.startsWith('MULTIPOLYGON')) {
    const polys = inner
      .replace(/^\(\(/, '')
      .replace(/\)\)$/, '')
      .split(/\)\)\s*,\s*\(\(/)
      .map((polyStr) => polyStr.split(/\)\s*,\s*\(/).map(parseCoordList));
    return { type: 'MultiPolygon', coordinates: polys };
  }
  return null;
}
