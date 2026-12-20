// Dominion Land Survey (DLS) / Alberta Township System (ATS)
// Bidirectional LSD / Quarter / Section / UWI <-> WGS 84 GPS & Polygon Engine
// Based on the 3rd System of Survey (80-chain sections, 1-chain road allowances, 4-township correction lines)

export type QuarterCode = 'NE' | 'NW' | 'SE' | 'SW';

export interface ParsedLsd {
  raw: string;
  normalized: string; // e.g. "13-5-53-26-W4"
  lsd?: number;       // 1..16
  quarter?: QuarterCode;
  section: number;    // 1..36
  township: number;   // 1..126
  range: number;      // 1..34
  meridian: number;   // 1..7
  direction: 'W' | 'E';
}

export interface LsdBox {
  south: number;
  north: number;
  west: number;
  east: number;
  centerLat: number;
  centerLng: number;
}

export interface LsdResult {
  parsed: ParsedLsd;
  source?: string;
  center: { lat: number; lng: number };
  townshipBox: LsdBox;
  sectionBox: LsdBox;
  quarterBox?: LsdBox;
  lsdBox?: LsdBox;
  quarterCode: QuarterCode;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sectionGeometry?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  quarterGeometry?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  lsdGeometry?: any;
}

// WGS 84 / GRS80 Ellipsoid constants
const A = 6378137.0;
const F = 1 / 298.257223563;
const E2 = 2 * F - F * F;

// 3rd System of Survey dimensions (meters)
const CHAIN_M = 20.1168;
const SECTION_M = 80 * CHAIN_M;              // 1609.344 m
const TWP_HEIGHT_M = 6 * SECTION_M + 3 * CHAIN_M; // 9716.4144 m (3 N-S road allowances)
const TWP_WIDTH_M = 6 * SECTION_M + 6 * CHAIN_M;  // 9776.7648 m (6 E-W road allowances)
const BASE_LAT = 49.0;

// Official DLS Initial Meridians (degrees longitude)
const MERIDIAN_LON: Record<number, number> = {
  1: -97.45789167, // Principal Meridian (97° 27' 28.41" W)
  2: -102.0,
  3: -106.0,
  4: -110.0,
  5: -114.0,
  6: -118.0,
  7: -122.0,
};

function meridionalMetersPerDeg(latDeg: number): number {
  const phi = (latDeg * Math.PI) / 180;
  const sinPhi = Math.sin(phi);
  const M = (A * (1 - E2)) / Math.pow(1 - E2 * sinPhi * sinPhi, 1.5);
  return (M * Math.PI) / 180;
}

function parallelMetersPerDeg(latDeg: number): number {
  const phi = (latDeg * Math.PI) / 180;
  const sinPhi = Math.sin(phi);
  const N = A / Math.sqrt(1 - E2 * sinPhi * sinPhi);
  return ((N * Math.cos(phi)) * Math.PI) / 180;
}

/**
 * Convert meters North from 49.0° N to WGS 84 latitude (iterative exact inversion)
 */
function latFromMetersNorth(metersNorth: number): number {
  let lat = BASE_LAT + metersNorth / 111250;
  for (let i = 0; i < 4; i++) {
    const midLat = (BASE_LAT + lat) / 2;
    const mPerDeg = meridionalMetersPerDeg(midLat);
    lat = BASE_LAT + metersNorth / mPerDeg;
  }
  return lat;
}

function metersNorthFromLat(latDeg: number): number {
  const midLat = (BASE_LAT + latDeg) / 2;
  return (latDeg - BASE_LAT) * meridionalMetersPerDeg(midLat);
}

// Section 1..36 -> row (0=South .. 5=North), colFromEast (0=East .. 5=West)
function sectionToGrid(sec: number): { row: number; colFromEast: number } {
  const row = Math.floor((sec - 1) / 6);
  const posInRow = (sec - 1) % 6;
  const colFromEast = row % 2 === 0 ? posInRow : 5 - posInRow;
  return { row, colFromEast };
}

function gridToSection(row: number, colFromEast: number): number {
  const r = Math.max(0, Math.min(5, row));
  const c = Math.max(0, Math.min(5, colFromEast));
  return r % 2 === 0 ? r * 6 + c + 1 : r * 6 + (5 - c) + 1;
}

// LSD 1..16 -> row (0=South .. 3=North), colFromEast (0=East .. 3=West)
function lsdToGrid(lsd: number): { row: number; colFromEast: number } {
  const row = Math.floor((lsd - 1) / 4);
  const posInRow = (lsd - 1) % 4;
  const colFromEast = row % 2 === 0 ? posInRow : 3 - posInRow;
  return { row, colFromEast };
}

function gridToLsd(row: number, colFromEast: number): number {
  const r = Math.max(0, Math.min(3, row));
  const c = Math.max(0, Math.min(3, colFromEast));
  return r % 2 === 0 ? r * 4 + c + 1 : r * 4 + (3 - c) + 1;
}

export function lsdToQuarter(lsd: number): QuarterCode {
  const { row, colFromEast } = lsdToGrid(lsd);
  const ns = row >= 2 ? 'N' : 'S';
  const ew = colFromEast >= 2 ? 'W' : 'E';
  return `${ns}${ew}` as QuarterCode;
}

function makeBox(south: number, north: number, west: number, east: number): LsdBox {
  return {
    south,
    north,
    west,
    east,
    centerLat: (south + north) / 2,
    centerLng: (west + east) / 2,
  };
}

/**
 * Parse DLS / ATS strings:
 * - "13-5-53-26-W4"
 * - "4-29-024-01 W5"
 * - "NW-5-53-26-W4"
 * - "5-53-26-W4"
 * - "100/13-05-053-26W4/00" (UWI)
 */
export function parseLsdString(input: string): ParsedLsd | null {
  let clean = input.trim().toUpperCase();
  if (!clean) return null;

  // Strip UWI prefix/suffix like "100/" and "/00"
  clean = clean.replace(/^[0-9A-Z]{2,3}\//, '').replace(/\/[0-9A-Z]{1,2}$/, '').trim();

  // Match optional LSD (1-16) or Quarter (NE/NW/SE/SW), then SEC-TWP-RGE-MER
  const fullMatch = clean.match(
    /^(?:(NE|NW|SE|SW|\d{1,2})\s*[-\s/]\s*)?(\d{1,2})\s*[-\s/]\s*(\d{1,3})\s*[-\s/]\s*(\d{1,2})\s*[-\s/]?\s*([WE])?\s*(\d)$/
  );
  if (!fullMatch) return null;

  const [, subPart, secStr, twpStr, rgeStr, dirStr, merStr] = fullMatch;
  const section = Number(secStr);
  const township = Number(twpStr);
  const range = Number(rgeStr);
  const meridian = Number(merStr);
  const direction: 'W' | 'E' = dirStr === 'E' ? 'E' : 'W';

  if (section < 1 || section > 36) return null;
  if (township < 1 || township > 126) return null;
  if (range < 1 || range > 34) return null;
  if (meridian < 1 || meridian > 7) return null;

  let lsd: number | undefined;
  let quarter: QuarterCode | undefined;

  if (subPart) {
    if (['NE', 'NW', 'SE', 'SW'].includes(subPart)) {
      quarter = subPart as QuarterCode;
    } else {
      const n = Number(subPart);
      if (n < 1 || n > 16) return null;
      lsd = n;
      quarter = lsdToQuarter(n);
    }
  }

  const prefix = lsd !== undefined ? `${lsd}-` : quarter ? `${quarter}-` : '';
  const normalized = `${prefix}${section}-${township}-${range}-${direction}${meridian}`;

  return {
    raw: input.trim(),
    normalized,
    lsd,
    quarter,
    section,
    township,
    range,
    meridian,
    direction,
  };
}

/**
 * Compute exact DLS / ATS bounding boxes and WGS 84 center for a parsed LSD / Quarter / Section
 */
export function lsdToGps(parsed: ParsedLsd): LsdResult {
  const merLon = MERIDIAN_LON[parsed.meridian] ?? -110.0;
  const sign = parsed.direction === 'E' ? 1 : -1;

  // Township North-South bounds
  const twpSouthM = (parsed.township - 1) * TWP_HEIGHT_M;
  const twpNorthM = twpSouthM + TWP_HEIGHT_M;
  const twpSouth = latFromMetersNorth(twpSouthM);
  const twpNorth = latFromMetersNorth(twpNorthM);

  // Base Line latitude for correction-line range width (Base Lines at Twp 1S, 5S, 9S, ... 4k+1 S)
  const baseLineIndex = Math.floor((parsed.township + 1) / 4);
  const baseLineTwp = baseLineIndex * 4 + 1;
  const baseLineLat = latFromMetersNorth((baseLineTwp - 1) * TWP_HEIGHT_M);

  const mPerDegLon = parallelMetersPerDeg(baseLineLat);
  const rangeWidthDeg = TWP_WIDTH_M / mPerDegLon;

  // Range bounds
  const edge0 = merLon + sign * (parsed.range - 1) * rangeWidthDeg;
  const edge1 = merLon + sign * parsed.range * rangeWidthDeg;
  const twpWest = Math.min(edge0, edge1);
  const twpEast = Math.max(edge0, edge1);
  const townshipBox = makeBox(twpSouth, twpNorth, twpWest, twpEast);

  // Section bounds (including exact 3rd-system road allowance offsets)
  const { row: sRow, colFromEast: sColE } = sectionToGrid(parsed.section);
  // N-S road allowances sit below row 0, row 2, row 4
  const nsRoadsBelow = Math.floor(sRow / 2) + 1;
  const secSouthM = twpSouthM + sRow * SECTION_M + nsRoadsBelow * CHAIN_M;
  const secNorthM = secSouthM + SECTION_M;
  const secSouth = latFromMetersNorth(secSouthM);
  const secNorth = latFromMetersNorth(secNorthM);

  // E-W: each section + 1 road allowance = (SECTION_M + CHAIN_M)
  const secStepDeg = (SECTION_M + CHAIN_M) / mPerDegLon;
  const secWidthDeg = SECTION_M / mPerDegLon;
  const secEast = twpEast - sColE * secStepDeg;
  const secWest = secEast - secWidthDeg;
  const sectionBox = makeBox(secSouth, secNorth, secWest, secEast);

  // Quarter section box
  const qCode: QuarterCode = parsed.quarter ?? (parsed.lsd ? lsdToQuarter(parsed.lsd) : 'NE');
  const midLat = (secSouth + secNorth) / 2;
  const midLng = (secWest + secEast) / 2;
  const quarterBox = makeBox(
    qCode.startsWith('N') ? midLat : secSouth,
    qCode.startsWith('N') ? secNorth : midLat,
    qCode.endsWith('W') ? secWest : midLng,
    qCode.endsWith('W') ? midLng : secEast
  );

  // LSD box (if LSD 1..16 specified)
  let lsdBox: LsdBox | undefined;
  if (parsed.lsd !== undefined) {
    const { row: lRow, colFromEast: lColE } = lsdToGrid(parsed.lsd);
    const lLatStep = (secNorth - secSouth) / 4;
    const lLngStep = (secEast - secWest) / 4;
    const lSouth = secSouth + lRow * lLatStep;
    const lNorth = lSouth + lLatStep;
    const lEast = secEast - lColE * lLngStep;
    const lWest = lEast - lLngStep;
    lsdBox = makeBox(lSouth, lNorth, lWest, lEast);
  }

  const targetBox = lsdBox ?? (parsed.quarter ? quarterBox : sectionBox);
  return {
    parsed,
    center: { lat: targetBox.centerLat, lng: targetBox.centerLng },
    townshipBox,
    sectionBox,
    quarterBox: parsed.quarter || parsed.lsd ? quarterBox : undefined,
    lsdBox,
    quarterCode: qCode,
  };
}

/**
 * Reverse Lookup: Convert any WGS 84 GPS (lat, lng) in Western Canada to DLS/ATS LSD
 */
export function gpsToLsd(lat: number, lng: number): LsdResult | null {
  if (lat < 49.0 || lat > 60.5 || lng > -95.0 || lng < -126.0) {
    return null;
  }

  // Pick meridian
  let meridian = 1;
  let direction: 'W' | 'E' = 'W';
  if (lng > MERIDIAN_LON[1]) {
    meridian = 1;
    direction = 'E';
  } else if (lng > MERIDIAN_LON[2]) {
    meridian = 1;
  } else if (lng > MERIDIAN_LON[3]) {
    meridian = 2;
  } else if (lng > MERIDIAN_LON[4]) {
    meridian = 3;
  } else if (lng > MERIDIAN_LON[5]) {
    meridian = 4;
  } else if (lng > MERIDIAN_LON[6]) {
    meridian = 5;
  } else if (lng > MERIDIAN_LON[7]) {
    meridian = 6;
  } else {
    meridian = 7;
  }

  const mNorth = metersNorthFromLat(lat);
  const township = Math.max(1, Math.min(126, Math.floor(mNorth / TWP_HEIGHT_M) + 1));
  const twpSouthM = (township - 1) * TWP_HEIGHT_M;
  const offsetN = mNorth - twpSouthM;
  const sRow = Math.max(0, Math.min(5, Math.floor((offsetN / TWP_HEIGHT_M) * 6)));

  const baseLineIndex = Math.floor((township + 1) / 4);
  const baseLineLat = latFromMetersNorth(baseLineIndex * 4 * TWP_HEIGHT_M);
  const mPerDegLon = parallelMetersPerDeg(baseLineLat);
  const rangeWidthDeg = TWP_WIDTH_M / mPerDegLon;

  const merLon = MERIDIAN_LON[meridian];
  const distDeg = direction === 'E' ? lng - merLon : merLon - lng;
  const range = Math.max(1, Math.min(34, Math.floor(distDeg / rangeWidthDeg) + 1));

  // Position within range (from East edge of range)
  const sign = direction === 'E' ? 1 : -1;
  const edge0 = merLon + sign * (range - 1) * rangeWidthDeg;
  const edge1 = merLon + sign * range * rangeWidthDeg;
  const twpEast = Math.max(edge0, edge1);
  const twpWest = Math.min(edge0, edge1);

  const fracFromEast = (twpEast - lng) / (twpEast - twpWest);
  const sColE = Math.max(0, Math.min(5, Math.floor(fracFromEast * 6)));
  const section = gridToSection(sRow, sColE);

  // Refine LSD inside section
  const prelim = lsdToGps({
    raw: `${section}-${township}-${range}-${direction}${meridian}`,
    normalized: `${section}-${township}-${range}-${direction}${meridian}`,
    section,
    township,
    range,
    meridian,
    direction,
  });

  const sb = prelim.sectionBox;
  const lRow = Math.max(0, Math.min(3, Math.floor(((lat - sb.south) / (sb.north - sb.south)) * 4)));
  const lColE = Math.max(0, Math.min(3, Math.floor(((sb.east - lng) / (sb.east - sb.west)) * 4)));
  const lsd = gridToLsd(lRow, lColE);
  const quarter = lsdToQuarter(lsd);
  const normalized = `${lsd}-${section}-${township}-${range}-${direction}${meridian}`;

  return lsdToGps({
    raw: normalized,
    normalized,
    lsd,
    quarter,
    section,
    township,
    range,
    meridian,
    direction,
  });
}

export function boxToPolygonCoords(box: LsdBox): number[][][] {
  return [
    [
      [box.west, box.south],
      [box.east, box.south],
      [box.east, box.north],
      [box.west, box.north],
      [box.west, box.south],
    ],
  ];
}

/**
 * Survey-grade LSD lookup using official Alberta ATS v4.1 (via /api/v1/lsd/lookup)
 * with automatic fallback to local geodetic math outside Alberta.
 */
export async function lookupLsdExact(input: string): Promise<LsdResult | null> {
  const parsed = parseLsdString(input);
  if (!parsed) return null;
  try {
    const resp = await fetch(`/api/v1/lsd/lookup?q=${encodeURIComponent(parsed.normalized)}`);
    if (resp.ok) {
      return (await resp.json()) as LsdResult;
    }
  } catch {
    // fallback below
  }
  return lsdToGps(parsed);
}

/**
 * Survey-grade reverse GPS -> LSD lookup using official Alberta ATS v4.1 (via /api/v1/lsd/reverse)
 * with automatic fallback to local geodetic math outside Alberta.
 */
export async function reverseLsdExact(lat: number, lng: number): Promise<LsdResult | null> {
  try {
    const resp = await fetch(`/api/v1/lsd/reverse?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`);
    if (resp.ok) {
      return (await resp.json()) as LsdResult;
    }
  } catch {
    // fallback below
  }
  return gpsToLsd(lat, lng);
}
