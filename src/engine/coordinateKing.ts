// Coordinate King — Survey & Pipeline Geodetic Engine (WGS-84)
// Implements all 8 calculators from COORDINATE KING:
// 1. Lat/Lon -> UTM (Zone, Band Letter, Northing, Easting)
// 2. UTM -> Lat/Lon
// 3. Great-Circle Distance & Cumulative Chainage
// 4. DMS <-> Decimal Degrees
// 5. Line Point Projections (Trap -> Riser + Offset Features)
// 6. Bulk Chainage Projections (ILI / Dig-Sheet Missing GPS Interpolation)
// 7. Round-Trip UTM Accuracy / Error Check
// 8. NOAA Sunrise / Sunset Calculator (Local + UTC + Daylight Duration)

import { gpsToLsd } from './lsdConverter.ts';

// WGS-84 Ellipsoid Constants
const A = 6378137.0;
const F = 1 / 298.257223563;
const E2 = 2 * F - F * F; // 0.00669437999014
const EP2 = E2 / (1 - E2); // 0.00673949674228
const K0 = 0.9996;
const FE = 500000.0;
const EARTH_R = 6371008.8;

const UTM_BANDS = 'CDEFGHJKLMNPQRSTUVWX';

export function utmZoneFromLon(lon: number): number {
  return Math.max(1, Math.min(60, Math.floor((lon + 180) / 6) + 1));
}

export function centralMeridianFromZone(zone: number): number {
  return (zone - 1) * 6 - 177;
}

export function utmBandLetter(lat: number): string {
  if (lat < -80 || lat > 84) return lat >= 0 ? 'N' : 'S';
  const idx = Math.min(UTM_BANDS.length - 1, Math.max(0, Math.floor((lat + 80) / 8)));
  return UTM_BANDS[idx];
}

export interface UtmPointResult {
  lat: number;
  lng: number;
  zone: number;
  band: string;
  hemisphere: 'N' | 'S';
  northing: number;
  easting: number;
  centralMeridian: number;
  lsd: string;
}

export function latLonToUtm(lat: number, lng: number, forcedZone?: number): UtmPointResult {
  const zone = forcedZone && forcedZone >= 1 && forcedZone <= 60 ? forcedZone : utmZoneFromLon(lng);
  const cm = centralMeridianFromZone(zone);
  const phi = (lat * Math.PI) / 180;
  const lam = (lng * Math.PI) / 180;
  const lam0 = (cm * Math.PI) / 180;

  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const tanPhi = Math.tan(phi);

  const N = A / Math.sqrt(1 - E2 * sinPhi * sinPhi);
  const T = tanPhi * tanPhi;
  const C = EP2 * cosPhi * cosPhi;
  const A_term = cosPhi * (lam - lam0);

  const M =
    A *
    ((1 - E2 / 4 - (3 * E2 * E2) / 64 - (5 * E2 * E2 * E2) / 256) * phi -
      ((3 * E2) / 8 + (3 * E2 * E2) / 32 + (45 * E2 * E2 * E2) / 1024) * Math.sin(2 * phi) +
      ((15 * E2 * E2) / 256 + (45 * E2 * E2 * E2) / 1024) * Math.sin(4 * phi) -
      ((35 * E2 * E2 * E2) / 3072) * Math.sin(6 * phi));

  const easting =
    FE +
    K0 *
      N *
      (A_term +
        ((1 - T + C) * Math.pow(A_term, 3)) / 6 +
        ((5 - 18 * T + T * T + 72 * C - 58 * EP2) * Math.pow(A_term, 5)) / 120);

  let northing =
    K0 *
    (M +
      N *
        tanPhi *
        ((A_term * A_term) / 2 +
          ((5 - T + 9 * C + 4 * C * C) * Math.pow(A_term, 4)) / 24 +
          ((61 - 58 * T + T * T + 600 * C - 330 * EP2) * Math.pow(A_term, 6)) / 720));

  const hemisphere: 'N' | 'S' = lat >= 0 ? 'N' : 'S';
  if (lat < 0) northing += 10000000.0;

  return {
    lat,
    lng,
    zone,
    band: utmBandLetter(lat),
    hemisphere,
    northing,
    easting,
    centralMeridian: cm,
    lsd: gpsToLsd(lat, lng)?.parsed.normalized ?? '',
  };
}

export interface LatLonFromUtmResult {
  zone: number;
  hemisphere: 'N' | 'S';
  northing: number;
  easting: number;
  lat: number;
  lng: number;
  lsd: string;
  label?: string;
}

export function utmToLatLon(
  zone: number,
  northing: number,
  easting: number,
  hemisphere: 'N' | 'S' = 'N',
  label?: string
): LatLonFromUtmResult {
  const x = easting - FE;
  const y = hemisphere === 'S' ? northing - 10000000.0 : northing;
  const cm = centralMeridianFromZone(zone);

  const M = y / K0;
  const mu =
    M / (A * (1 - E2 / 4 - (3 * E2 * E2) / 64 - (5 * E2 * E2 * E2) / 256));
  const e1 = (1 - Math.sqrt(1 - E2)) / (1 + Math.sqrt(1 - E2));

  const phi1 =
    mu +
    ((3 * e1) / 2 - (27 * Math.pow(e1, 3)) / 32) * Math.sin(2 * mu) +
    ((21 * e1 * e1) / 16 - (55 * Math.pow(e1, 4)) / 32) * Math.sin(4 * mu) +
    ((151 * Math.pow(e1, 3)) / 96) * Math.sin(6 * mu) +
    ((1097 * Math.pow(e1, 4)) / 512) * Math.sin(8 * mu);

  const sin1 = Math.sin(phi1);
  const cos1 = Math.cos(phi1);
  const tan1 = Math.tan(phi1);

  const N1 = A / Math.sqrt(1 - E2 * sin1 * sin1);
  const T1 = tan1 * tan1;
  const C1 = EP2 * cos1 * cos1;
  const R1 = (A * (1 - E2)) / Math.pow(1 - E2 * sin1 * sin1, 1.5);
  const D = x / (N1 * K0);

  const latRad =
    phi1 -
    ((N1 * tan1) / R1) *
      ((D * D) / 2 -
        ((5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * EP2) * Math.pow(D, 4)) / 24 +
        ((61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * EP2 - 3 * C1 * C1) * Math.pow(D, 6)) /
          720);

  const lngRad =
    (cm * Math.PI) / 180 +
    (D -
      ((1 + 2 * T1 + C1) * Math.pow(D, 3)) / 6 +
      ((5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * EP2 + 24 * T1 * T1) * Math.pow(D, 5)) / 120) /
      cos1;

  const lat = (latRad * 180) / Math.PI;
  const lng = (lngRad * 180) / Math.PI;

  return {
    zone,
    hemisphere,
    northing,
    easting,
    lat,
    lng,
    lsd: gpsToLsd(lat, lng)?.parsed.normalized ?? '',
    label,
  };
}

// ---- Great-Circle Distance & Cumulative Chainage ----

export function greatCircleMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(a)));
}

export interface GreatCircleRow {
  index: number;
  lat: number;
  lng: number;
  metres: number;
  km: number;
  miles: number;
  feet: number;
  cumFeet: number;
  cumMeters: number;
  roundedMeters: number;
  cumMiles: number;
  lsd: string;
}

export function computeGreatCircleTable(points: { lat: number; lng: number }[]): GreatCircleRow[] {
  const out: GreatCircleRow[] = [];
  let cumMeters = 0;
  let cumFeet = 0;
  points.forEach((pt, idx) => {
    const segM =
      idx === 0 ? 0 : greatCircleMeters(points[idx - 1].lat, points[idx - 1].lng, pt.lat, pt.lng);
    const km = segM / 1000;
    const miles = km / 1.609344;
    const feet = miles * 5280;
    cumMeters += segM;
    cumFeet += feet;
    out.push({
      index: idx + 1,
      lat: pt.lat,
      lng: pt.lng,
      metres: segM,
      km,
      miles,
      feet,
      cumFeet,
      cumMeters,
      roundedMeters: Math.round(cumMeters),
      cumMiles: cumFeet / 5280,
      lsd: gpsToLsd(pt.lat, pt.lng)?.parsed.normalized ?? '',
    });
  });
  return out;
}

// ---- DMS <-> Decimal Degrees ----

export function dmsToDd(deg: number, min: number, sec: number, forceNeg = false): number {
  const neg = forceNeg || deg < 0;
  const absVal = Math.abs(deg) + Math.abs(min) / 60 + Math.abs(sec) / 3600;
  return neg ? -absVal : absVal;
}

export function ddToDms(dd: number): { deg: number; min: number; sec: number; sign: 1 | -1; formatted: string } {
  const sign: 1 | -1 = dd < 0 ? -1 : 1;
  const abs = Math.abs(dd);
  const deg = Math.floor(abs);
  const remMin = (abs - deg) * 60;
  const min = Math.floor(remMin);
  const sec = (remMin - min) * 60;
  return {
    deg: sign * deg,
    min,
    sec,
    sign,
    formatted: `${sign < 0 ? '-' : ''}${deg}° ${min}' ${sec.toFixed(3)}"`,
  };
}

// ---- Line Point Projections (Trap -> Riser + Offsets) ----

export interface LineProjectionRow {
  name: string;
  distanceM: number;
  zone: number;
  easting: number;
  northing: number;
  lat: number;
  lng: number;
  direction: string;
  lsd: string;
}

export interface LineProjectionSummary {
  p1Name: string;
  p2Name: string;
  gcDistM: number;
  utmDistM: number;
  compass: string;
  zone: number;
  rows: LineProjectionRow[];
}

export function computeLineProjections(
  p1: { name: string; lat: number; lng: number },
  p2: { name: string; lat: number; lng: number },
  features: { name: string; distanceM: number }[]
): LineProjectionSummary {
  const u1 = latLonToUtm(p1.lat, p1.lng);
  const u2 = latLonToUtm(p2.lat, p2.lng, u1.zone);
  const dE = u2.easting - u1.easting;
  const dN = u2.northing - u1.northing;
  const utmDist = Math.hypot(dE, dN) || 1;
  const gcDist = greatCircleMeters(p1.lat, p1.lng, p2.lat, p2.lng);
  const ns = p2.lat < p1.lat ? 'S' : 'N';
  const ew = p2.lng < p1.lng ? 'W' : 'E';
  const compass = `${ns}${ew}`;

  const ux = dE / utmDist;
  const uy = dN / utmDist;

  const rows: LineProjectionRow[] = features.map((f) => {
    const projE = u1.easting + ux * f.distanceM;
    const projN = u1.northing + uy * f.distanceM;
    const ll = utmToLatLon(u1.zone, projN, projE, u1.hemisphere, f.name);
    const dirLabel =
      f.distanceM < 0
        ? `${ns === 'N' ? 'S' : 'N'}${ew === 'E' ? 'W' : 'E'}`
        : compass;
    return {
      name: f.name || `Pt ${f.distanceM}m`,
      distanceM: f.distanceM,
      zone: u1.zone,
      easting: projE,
      northing: projN,
      lat: ll.lat,
      lng: ll.lng,
      direction: dirLabel,
      lsd: ll.lsd,
    };
  });

  return {
    p1Name: p1.name || 'Point 1',
    p2Name: p2.name || 'Point 2',
    gcDistM: gcDist,
    utmDistM: utmDist,
    compass,
    zone: u1.zone,
    rows,
  };
}

// ---- Bulk Chainage Projections (ILI / Dig-Sheet Missing GPS Interpolation) ----

export interface BulkChainageInput {
  id: string;
  lat?: number;
  lng?: number;
  chainage: number;
}

export interface BulkChainageRow {
  id: string;
  chainage: number;
  status: 'Known' | 'Projected' | 'No Anchor';
  zone?: number;
  easting?: number;
  northing?: number;
  lat?: number;
  lng?: number;
  direction?: string;
  lsd: string;
}

export function computeBulkChainageProjections(rows: BulkChainageInput[]): BulkChainageRow[] {
  const known = rows
    .filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lng))
    .sort((a, b) => a.chainage - b.chainage);

  return rows.map((row) => {
    if (Number.isFinite(row.lat) && Number.isFinite(row.lng)) {
      const u = latLonToUtm(row.lat!, row.lng!);
      return {
        id: row.id,
        chainage: row.chainage,
        status: 'Known',
        zone: u.zone,
        easting: u.easting,
        northing: u.northing,
        lat: row.lat!,
        lng: row.lng!,
        lsd: u.lsd,
      };
    }

    // Find nearest upstream (<= chainage) and downstream (>= chainage) known GPS anchors
    let us: BulkChainageInput | null = null;
    let ds: BulkChainageInput | null = null;
    for (const k of known) {
      if (k.chainage <= row.chainage) us = k;
      if (k.chainage >= row.chainage && !ds) ds = k;
    }

    if (!us || !ds || us.chainage === ds.chainage) {
      return {
        id: row.id,
        chainage: row.chainage,
        status: 'No Anchor',
        lsd: '',
      };
    }

    const u1 = latLonToUtm(us.lat!, us.lng!);
    const u2 = latLonToUtm(ds.lat!, ds.lng!, u1.zone);
    const frac = (row.chainage - us.chainage) / (ds.chainage - us.chainage);
    const projE = u1.easting + (u2.easting - u1.easting) * frac;
    const projN = u1.northing + (u2.northing - u1.northing) * frac;
    const ll = utmToLatLon(u1.zone, projN, projE, u1.hemisphere);
    const dir = `${ds.lat! < us.lat! ? 'S' : 'N'}${ds.lng! < us.lng! ? 'W' : 'E'}`;

    return {
      id: row.id,
      chainage: row.chainage,
      status: 'Projected',
      zone: u1.zone,
      easting: projE,
      northing: projN,
      lat: ll.lat,
      lng: ll.lng,
      direction: dir,
      lsd: ll.lsd,
    };
  });
}

// ---- Round-Trip UTM Error Check ----

export interface UtmErrorRow {
  index: number;
  origLat: number;
  origLng: number;
  zone: number;
  easting: number;
  northing: number;
  backLat: number;
  backLng: number;
  dLat: number;
  dLng: number;
  errorMeters: number;
}

export function computeUtmErrorCheck(points: { lat: number; lng: number }[]): UtmErrorRow[] {
  return points.map((pt, i) => {
    const u = latLonToUtm(pt.lat, pt.lng);
    const back = utmToLatLon(u.zone, u.northing, u.easting, u.hemisphere);
    const errM = greatCircleMeters(pt.lat, pt.lng, back.lat, back.lng);
    return {
      index: i + 1,
      origLat: pt.lat,
      origLng: pt.lng,
      zone: u.zone,
      easting: u.easting,
      northing: u.northing,
      backLat: back.lat,
      backLng: back.lng,
      dLat: pt.lat - back.lat,
      dLng: pt.lng - back.lng,
      errorMeters: errM,
    };
  });
}

// ---- NOAA Sunrise / Sunset Calculator ----

export interface SunCalcResult {
  place: string;
  date: string;
  lat: number;
  lng: number;
  tzOffset: number;
  dlst: boolean;
  sunriseLocal: string;
  sunsetLocal: string;
  sunriseUtc: string;
  sunsetUtc: string;
  daylightHours: string;
}

function formatMinutesOfDay(totalMinutes: number): string {
  const wrapped = ((totalMinutes % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = Math.floor(wrapped % 60);
  const s = Math.round((wrapped - Math.floor(wrapped)) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function calculateSunriseSunset(
  dateStr: string,
  place: string,
  lat: number,
  lng: number,
  tzOffset: number,
  dlst: boolean
): SunCalcResult {
  const parts = dateStr.split('-').map(Number);
  const d =
    parts.length === 3 && parts.every(Number.isFinite)
      ? new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 12, 0, 0))
      : new Date();

  const jd = d.getTime() / 86400000 + 2440587.5;
  const jc = (jd - 2451545.0) / 36525.0;

  const geomMeanLongSun = (280.46646 + jc * (36000.76983 + jc * 0.0003032)) % 360;
  const geomMeanAnomSun = 357.52911 + jc * (35999.05029 - 0.0001537 * jc);
  const eccentEarthOrbit = 0.016708634 - jc * (0.000042037 + 0.0000001267 * jc);
  const sunEqOfCtr =
    Math.sin((geomMeanAnomSun * Math.PI) / 180) *
      (1.914602 - jc * (0.004817 + 0.000014 * jc)) +
    Math.sin((2 * geomMeanAnomSun * Math.PI) / 180) * (0.019993 - 0.000101 * jc) +
    Math.sin((3 * geomMeanAnomSun * Math.PI) / 180) * 0.000289;
  const sunTrueLong = geomMeanLongSun + sunEqOfCtr;
  const sunAppLong =
    sunTrueLong - 0.00569 - 0.00478 * Math.sin(((125.04 - 1934.136 * jc) * Math.PI) / 180);
  const meanObliqEcliptic =
    23 + (26 + (21.448 - jc * (46.815 + jc * (0.00059 - jc * 0.001813))) / 60) / 60;
  const obliqCorr =
    meanObliqEcliptic + 0.00256 * Math.cos(((125.04 - 1934.136 * jc) * Math.PI) / 180);
  const sunDeclin =
    (Math.asin(
      Math.sin((obliqCorr * Math.PI) / 180) * Math.sin((sunAppLong * Math.PI) / 180)
    ) *
      180) /
    Math.PI;

  const varY = Math.tan(((obliqCorr / 2) * Math.PI) / 180) ** 2;
  const eqOfTime =
    4 *
    ((varY * Math.sin((2 * geomMeanLongSun * Math.PI) / 180) -
      2 * eccentEarthOrbit * Math.sin((geomMeanAnomSun * Math.PI) / 180) +
      4 *
        eccentEarthOrbit *
        varY *
        Math.sin((geomMeanAnomSun * Math.PI) / 180) *
        Math.cos((2 * geomMeanLongSun * Math.PI) / 180) -
      0.5 * varY * varY * Math.sin((4 * geomMeanLongSun * Math.PI) / 180) -
      1.25 * eccentEarthOrbit * eccentEarthOrbit * Math.sin((2 * geomMeanAnomSun * Math.PI) / 180)) *
      (180 / Math.PI));

  const latRad = (lat * Math.PI) / 180;
  const declRad = (sunDeclin * Math.PI) / 180;
  const cosHA =
    Math.cos((90.833 * Math.PI) / 180) / (Math.cos(latRad) * Math.cos(declRad)) -
    Math.tan(latRad) * Math.tan(declRad);

  if (cosHA > 1 || cosHA < -1) {
    const label = cosHA < -1 ? '24h Daylight' : 'Polar Night';
    return {
      place,
      date: dateStr,
      lat,
      lng,
      tzOffset,
      dlst,
      sunriseLocal: label,
      sunsetLocal: label,
      sunriseUtc: label,
      sunsetUtc: label,
      daylightHours: cosHA < -1 ? '24h 00m' : '0h 00m',
    };
  }

  const haDeg = (Math.acos(cosHA) * 180) / Math.PI;
  const solarNoonUtcMin = 720 - 4 * lng - eqOfTime;
  const sunriseUtcMin = solarNoonUtcMin - haDeg * 4;
  const sunsetUtcMin = solarNoonUtcMin + haDeg * 4;

  const effectiveOffsetMin = (tzOffset + (dlst ? 1 : 0)) * 60;
  const daylightMin = haDeg * 8;
  const dh = Math.floor(daylightMin / 60);
  const dm = Math.round(daylightMin % 60);

  return {
    place,
    date: dateStr,
    lat,
    lng,
    tzOffset,
    dlst,
    sunriseLocal: formatMinutesOfDay(sunriseUtcMin + effectiveOffsetMin),
    sunsetLocal: formatMinutesOfDay(sunsetUtcMin + effectiveOffsetMin),
    sunriseUtc: formatMinutesOfDay(sunriseUtcMin),
    sunsetUtc: formatMinutesOfDay(sunsetUtcMin),
    daylightHours: `${dh}h ${String(dm).padStart(2, '0')}m`,
  };
}
