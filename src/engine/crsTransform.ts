import proj4 from 'proj4';
import { ALL_CRS, CRS_MAP } from '../data/crsCatalog.ts';

let initialized = false;

export function ensureProjDefs(): void {
  if (initialized) return;
  for (const crs of ALL_CRS) {
    proj4.defs(crs.code, crs.proj4);
  }
  initialized = true;
}

export function registerCustomProj(code: string, def: string): void {
  ensureProjDefs();
  proj4.defs(code.toUpperCase(), def);
}

export function transformCoord(
  coord: number[],
  fromCrs: string,
  toCrs: string
): number[] {
  const src = fromCrs.toUpperCase();
  const dst = toCrs.toUpperCase();
  if (src === dst) return coord;
  ensureProjDefs();
  const srcDef = CRS_MAP.get(src)?.proj4 ?? src;
  const dstDef = CRS_MAP.get(dst)?.proj4 ?? dst;
  const [x, y] = proj4(srcDef, dstDef, [coord[0], coord[1]]);
  return coord.length > 2 ? [x, y, ...coord.slice(2)] : [x, y];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function transformCoordinatesRecursive(coords: any, fromCrs: string, toCrs: string): any {
  if (!Array.isArray(coords)) return coords;
  if (coords.length >= 2 && typeof coords[0] === 'number' && typeof coords[1] === 'number') {
    return transformCoord(coords, fromCrs, toCrs);
  }
  return coords.map((c) => transformCoordinatesRecursive(c, fromCrs, toCrs));
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function reprojectGeoJSON(geojson: any, fromCrs: string, toCrs: string): any {
  const src = fromCrs.toUpperCase();
  const dst = toCrs.toUpperCase();
  if (src === dst) return geojson;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const transformGeom = (geom: any): any => {
    if (!geom) return geom;
    if (geom.type === 'GeometryCollection') {
      return {
        ...geom,
        geometries: (geom.geometries || []).map(transformGeom),
      };
    }
    return {
      ...geom,
      coordinates: transformCoordinatesRecursive(geom.coordinates, src, dst),
    };
  };

  if (geojson.type === 'FeatureCollection') {
    return {
      ...geojson,
      features: (geojson.features || []).map((f: Record<string, unknown>) => ({
        ...f,
        geometry: transformGeom(f.geometry),
      })),
    };
  }
  if (geojson.type === 'Feature') {
    return {
      ...geojson,
      geometry: transformGeom(geojson.geometry),
    };
  }
  return transformGeom(geojson);
}

/**
 * Guess CRS from a .prj WKT string when importing Shapefiles or PRJ files.
 */
export function detectCrsFromPrj(prjText: string): string {
  const upper = prjText.toUpperCase();
  if (upper.includes('3857') || upper.includes('PSEUDO_MERCATOR') || upper.includes('AUXILIARY_SPHERE')) {
    return 'EPSG:3857';
  }
  if (upper.includes('BRITISH_NATIONAL_GRID') || upper.includes('OSGB_1936')) return 'EPSG:27700';
  if (upper.includes('LAMBERT_93') || upper.includes('RGF_1993')) return 'EPSG:2154';
  if (upper.includes('AMERSFOORT') || upper.includes('RD_NEW')) return 'EPSG:28992';
  if (upper.includes('KROVAK') || upper.includes('S_JTSK')) return 'EPSG:5514';
  if (upper.includes('SWEREF99')) return 'EPSG:3006';
  if (upper.includes('NZGD_2000') || upper.includes('NZTM')) return 'EPSG:2193';
  if (upper.includes('ETRS89') && upper.includes('LAEA')) return 'EPSG:3035';
  const utmMatch = upper.match(/UTM[_ ]ZONE[_ ](\d{1,2})([NS])/);
  if (utmMatch) {
    const zone = utmMatch[1].padStart(2, '0');
    const hemi = utmMatch[2];
    if (upper.includes('ETRS89') && hemi === 'N' && Number(zone) >= 28 && Number(zone) <= 37) {
      return `EPSG:258${zone}`;
    }
    return hemi === 'N' ? `EPSG:326${zone}` : `EPSG:327${zone}`;
  }
  if (upper.includes('NAD83') || upper.includes('NAD_1983')) return 'EPSG:4269';
  if (upper.includes('NAD27') || upper.includes('NAD_1927')) return 'EPSG:4267';
  return 'EPSG:4326';
}
