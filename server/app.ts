import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { ALL_CRS, FEATURED_CRS, searchCrs } from '../src/data/crsCatalog.ts';
import { FORMATS_CATALOG, FORMAT_CATEGORIES } from '../src/data/formatsCatalog.ts';
import { transformCoord, reprojectGeoJSON } from '../src/engine/crsTransform.ts';
import { geometryToWkt } from '../src/engine/wkt.ts';
import { parseLsdString, lsdToGps, gpsToLsd, boxToPolygonCoords } from '../src/engine/lsdConverter.ts';
import {
  GUEST_MAX_CREDITS,
  type CreditAccountState,
} from '../src/engine/credits.ts';
import { getPool, getDbStatus, initDatabase } from './db.ts';

interface OsmSession {
  accessToken: string;
  scope: string;
  user: {
    id: number;
    displayName: string;
    avatarUrl?: string;
  };
}

interface AuthUser {
  id: number;
  uuid: string;
  email: string;
  displayName: string;
  planId: 'free' | 'payg' | 'basic' | 'standard' | 'premium';
  creditBalance: number;
  creditsUsedTotal: number;
  maxCredits: number;
  storageLimitBytes: number;
  storageUsedBytes: number;
  organization: string;
  roleTitle: string;
  country: string;
  phone: string;
  defaultCrs: string;
  bio: string;
  profileCompleted: boolean;
  isAdmin: boolean;
  defaultMapLat?: number | null;
  defaultMapLng?: number | null;
  defaultMapZoom?: number | null;
}

const ADMIN_EMAIL_ALLOWLIST = new Set(
  (process.env.ADMIN_EMAILS || 'asargeant8484@gmail.com')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
);

const pendingStates = new Map<string, number>();
const osmSessions = new Map<string, OsmSession>();
const guestCreditAccounts = new Map<string, CreditAccountState>();
const authRateLimiter = new Map<string, { count: number; resetAt: number }>();

function checkAuthRateLimit(ip: string): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  const maxAttempts = 12;
  const entry = authRateLimiter.get(ip);
  if (!entry || now > entry.resetAt) {
    authRateLimiter.set(ip, { count: 1, resetAt: now + windowMs });
    return { allowed: true };
  }
  if (entry.count >= maxAttempts) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  entry.count += 1;
  return { allowed: true };
}

function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function validateStrongPassword(password: string): string | null {
  if (password.length < 8) return 'Password must be at least 8 characters long.';
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password)) {
    return 'Password must include both uppercase and lowercase letters.';
  }
  if (!/[0-9!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(password)) {
    return 'Password must include at least one number or symbol.';
  }
  return null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapUserRow(r: any): AuthUser {
  return {
    id: Number(r.id),
    uuid: String(r.uuid || ''),
    email: r.email,
    displayName: r.display_name,
    planId: r.plan_id,
    creditBalance: Number(r.credit_balance),
    creditsUsedTotal: Number(r.credits_used_total),
    maxCredits: Number(r.max_credits),
    storageLimitBytes: Number(r.storage_limit_bytes),
    storageUsedBytes: Number(r.storage_used_bytes),
    organization: r.organization || '',
    roleTitle: r.role_title || '',
    country: r.country || '',
    phone: r.phone || '',
    defaultCrs: r.default_crs || 'EPSG:4326',
    bio: r.bio || '',
    profileCompleted: Boolean(r.profile_completed),
    isAdmin: Boolean(r.is_admin) || ADMIN_EMAIL_ALLOWLIST.has(String(r.email || '').toLowerCase()),
    defaultMapLat:
      r.default_map_lat !== null && r.default_map_lat !== undefined
        ? Number(r.default_map_lat)
        : null,
    defaultMapLng:
      r.default_map_lng !== null && r.default_map_lng !== undefined
        ? Number(r.default_map_lng)
        : null,
    defaultMapZoom:
      r.default_map_zoom !== null && r.default_map_zoom !== undefined
        ? Number(r.default_map_zoom)
        : null,
  };
}

function parseCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) return decodeURIComponent(rest.join('='));
  }
  return undefined;
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, hashHex] = stored.split(':');
  if (!salt || !hashHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(hashHex, 'hex');
  return derived.length === storedBuf.length && crypto.timingSafeEqual(derived, storedBuf);
}

function getGuestKey(req: express.Request): string {
  const ip =
    (typeof req.headers['x-forwarded-for'] === 'string'
      ? req.headers['x-forwarded-for'].split(',')[0].trim()
      : req.socket.remoteAddress) || 'local';
  return `guest:${ip}`;
}

function getOrCreateMemoryGuest(req: express.Request): CreditAccountState {
  const key = getGuestKey(req);
  let acct = guestCreditAccounts.get(key);
  if (!acct) {
    acct = {
      planId: 'guest',
      planName: 'Guest (Unregistered)',
      isGuest: true,
      balance: GUEST_MAX_CREDITS,
      maxCredits: GUEST_MAX_CREDITS,
      usedTotal: 0,
      history: [],
    };
    guestCreditAccounts.set(key, acct);
  }
  return acct;
}

function getOsmSession(req: express.Request): OsmSession | undefined {
  const sid = parseCookie(req.headers.cookie, 'geocenter_osm_sid');
  return sid ? osmSessions.get(sid) : undefined;
}

const lastSeenTouchCache = new Map<number, number>();
let lastSeenColumnEnsured = false;

async function ensureLastSeenColumn(pool: ReturnType<typeof getPool>) {
  if (lastSeenColumnEnsured || !pool) return;
  try {
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ DEFAULT NOW()`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS live_field_tracks (
        user_id             BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        is_live             BOOLEAN NOT NULL DEFAULT FALSE,
        share_with_approved BOOLEAN NOT NULL DEFAULT TRUE,
        lat                 DOUBLE PRECISION,
        lng                 DOUBLE PRECISION,
        speed_kmh           DOUBLE PRECISION DEFAULT 0,
        speed_limit_kmh     INTEGER,
        heading_deg         INTEGER,
        compass             TEXT NOT NULL DEFAULT '',
        lsd                 TEXT NOT NULL DEFAULT '',
        road_name           TEXT NOT NULL DEFAULT '',
        trail_points        JSONB NOT NULL DEFAULT '[]'::jsonb,
        pins                JSONB NOT NULL DEFAULT '[]'::jsonb,
        updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    lastSeenColumnEnsured = true;
  } catch {
    // ignore if restricted
  }
}

async function getAuthenticatedUser(req: express.Request): Promise<AuthUser | null> {
  const rawToken = parseCookie(req.headers.cookie, 'geocenter_auth_token');
  if (!rawToken) return null;
  const pool = getPool();
  if (!pool) return null;
  try {
    const tokenHash = hashSessionToken(rawToken);
    const res = await pool.query(
      `SELECT u.id, u.uuid, u.email, u.display_name, u.plan_id, u.credit_balance, u.credits_used_total,
              u.max_credits, u.storage_limit_bytes, u.storage_used_bytes,
              u.organization, u.role_title, u.country, u.phone, u.default_crs, u.bio, u.profile_completed, u.is_admin,
              u.default_map_lat, u.default_map_lng, u.default_map_zoom
       FROM user_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = $1 AND s.expires_at > NOW() AND u.is_active = TRUE`,
      [tokenHash]
    );
    const r = res.rows[0];
    if (!r) return null;
    const mapped = mapUserRow(r);
    // Throttled live presence heartbeat (max once per 20s per user) so phone/web users always show Online!
    const now = Date.now();
    const lastTouch = lastSeenTouchCache.get(mapped.id) || 0;
    if (now - lastTouch > 20000) {
      lastSeenTouchCache.set(mapped.id, now);
      ensureLastSeenColumn(pool)
        .then(() => pool.query(`UPDATE users SET last_seen_at = NOW() WHERE id = $1`, [mapped.id]))
        .catch(() => {});
    }
    return mapped;
  } catch {
    return null;
  }
}

export function createApiApp() {
  if (fs.existsSync('.env') && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile('.env');
  }

  // Attempt auto-init of Postgres schema in background (non-blocking)
  initDatabase().catch(() => {});

  const OSM_CLIENT_ID = process.env.OSM_CLIENT_ID || '';
  const OSM_CLIENT_SECRET = process.env.OSM_CLIENT_SECRET || '';
  const OSM_REDIRECT_URI =
    process.env.OSM_REDIRECT_URI || 'http://localhost:5173/api/v1/osm/callback';
  const OSM_SCOPES = process.env.OSM_SCOPES || 'read_prefs write_gpx write_notes';
  const OSM_AUTH_URL = 'https://www.openstreetmap.org/oauth2/authorize';
  const OSM_TOKEN_URL = 'https://www.openstreetmap.org/oauth2/token';
  const OSM_API_BASE = 'https://api.openstreetmap.org/api/0.6';

  const app = express();
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
    next();
  });
  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: '25mb' }));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 25 * 1024 * 1024 },
  });

  // ==================== Health & Core GIS API ====================

  app.get('/api/v1/health', (_req, res) => {
    res.json({
      service: 'My GeoCenter API',
      version: '1.0.0',
      status: 'ok',
      formatsCount: FORMATS_CATALOG.length,
      crsCatalogCount: '7,000+',
      builtInProjCount: ALL_CRS.length,
      osmConfigured: Boolean(OSM_CLIENT_ID && OSM_CLIENT_SECRET),
      database: getDbStatus(),
    });
  });

  app.get('/api/v1/formats', (req, res) => {
    const category = typeof req.query.category === 'string' ? req.query.category : '';
    const q = typeof req.query.q === 'string' ? req.query.q.toLowerCase() : '';
    let items = FORMATS_CATALOG;
    if (category) items = items.filter((f) => f.category === category);
    if (q) {
      items = items.filter(
        (f) =>
          f.name.toLowerCase().includes(q) ||
          f.extensions.some((e) => e.toLowerCase().includes(q)) ||
          (f.notes && f.notes.toLowerCase().includes(q))
      );
    }
    res.json({
      total: items.length,
      categories: FORMAT_CATEGORIES,
      formats: items,
    });
  });

  app.get('/api/v1/crs', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const limit = Math.min(Number(req.query.limit) || 50, 250);
    const results = q ? searchCrs(q, limit) : FEATURED_CRS.slice(0, limit);
    res.json({
      totalSupported: '7,000+',
      builtInCount: ALL_CRS.length,
      results,
    });
  });

  app.post('/api/v1/transform', (req, res) => {
    try {
      const { from = 'EPSG:4326', to = 'EPSG:3857', coordinates } = req.body || {};
      if (!Array.isArray(coordinates) || coordinates.length < 2) {
        res.status(400).json({ error: 'Provide coordinates as [x, y] or [[x, y], ...].' });
        return;
      }
      const isBatch = Array.isArray(coordinates[0]);
      const transformed = isBatch
        ? coordinates.map((c: number[]) => transformCoord(c, from, to))
        : transformCoord(coordinates, from, to);

      res.json({ from, to, input: coordinates, output: transformed });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Coordinate transformation failed.',
      });
    }
  });

  app.post('/api/v1/convert', upload.single('file'), (req, res) => {
    try {
      const targetFormat = String(req.body?.targetFormat || req.query.targetFormat || 'csv').toLowerCase();
      const sourceCrs = String(req.body?.sourceCrs || req.query.sourceCrs || 'EPSG:4326');
      const targetCrs = String(req.body?.targetCrs || req.query.targetCrs || 'EPSG:4326');
      const delimiter = String(req.body?.delimiter || ',');

      let geojson = req.body?.geojson;
      if (!geojson && req.file) {
        geojson = JSON.parse(req.file.buffer.toString('utf-8'));
      }
      if (!geojson || geojson.type !== 'FeatureCollection') {
        res.status(400).json({
          error: 'Provide a GeoJSON FeatureCollection in JSON body (`geojson`) or multipart `file`.',
        });
        return;
      }

      const fixedWgs84 = ['geojson', 'kml', 'gpx', 'geojsonseq'].includes(targetFormat);
      const appliedCrs = fixedWgs84 ? 'EPSG:4326' : targetCrs;
      const projected = reprojectGeoJSON(geojson, sourceCrs, appliedCrs);

      if (targetFormat === 'geojson') {
        res.setHeader('Content-Type', 'application/geo+json');
        res.json(projected);
        return;
      }

      if (targetFormat === 'csv' || targetFormat === 'wkt') {
        const features = projected.features || [];
        const propKeys: string[] = Array.from(
          new Set(features.flatMap((f: { properties?: Record<string, unknown> }) => Object.keys(f.properties || {})))
        );
        const headers = targetFormat === 'wkt' ? ['WKT', ...propKeys] : ['X', 'Y', 'WKT', ...propKeys];
        const esc = (v: unknown) => {
          const s = v === null || v === undefined ? '' : String(v);
          return s.includes(delimiter) || s.includes('"') || s.includes('\n')
            ? `"${s.replace(/"/g, '""')}"`
            : s;
        };
        const rows = [headers.map(esc).join(delimiter)];
        for (const f of features) {
          const c = f.geometry?.type === 'Point' ? f.geometry.coordinates : ['', ''];
          const wkt = geometryToWkt(f.geometry);
          const vals =
            targetFormat === 'wkt'
              ? [wkt, ...propKeys.map((k) => f.properties?.[k] ?? '')]
              : [c[0] ?? '', c[1] ?? '', wkt, ...propKeys.map((k) => f.properties?.[k] ?? '')];
          rows.push(vals.map(esc).join(delimiter));
        }
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.send('\uFEFF' + rows.join('\r\n'));
        return;
      }

      res.json({
        appliedCrs,
        featureCount: (projected.features || []).length,
        data: projected,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Conversion failed.',
      });
    }
  });

  // ==================== Official Alberta ATS v4.1 LSD <-> GPS Service ====================

  const ATS_BASE =
    'https://geospatial.alberta.ca/titan/rest/services/base/alberta_township_system/MapServer';

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function geojsonCenterAndBox(geom: any) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const visit = (c: any) => {
      if (!Array.isArray(c)) return;
      if (typeof c[0] === 'number' && typeof c[1] === 'number') {
        if (c[0] < minX) minX = c[0];
        if (c[1] < minY) minY = c[1];
        if (c[0] > maxX) maxX = c[0];
        if (c[1] > maxY) maxY = c[1];
        return;
      }
      for (const item of c) visit(item);
    };
    visit(geom?.coordinates);
    return {
      south: minY,
      north: maxY,
      west: minX,
      east: maxX,
      centerLat: (minY + maxY) / 2,
      centerLng: (minX + maxX) / 2,
    };
  }

  async function queryAtsLayer(layerId: number, params: Record<string, string>) {
    const qs = new URLSearchParams({
      outFields: 'M,RGE,TWP,SEC,QS,LS,RA,DESCRIPTOR',
      outSR: '4326',
      f: 'geojson',
      ...params,
    });
    const resp = await fetch(`${ATS_BASE}/${layerId}/query?${qs.toString()}`);
    if (!resp.ok) return null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const fc = (await resp.json()) as { features?: any[] };
    if (!fc?.features?.length) return null;
    // Prefer non-road-allowance polygon (RA === ' ' or '')
    return (
      fc.features.find((f) => String(f.properties?.RA ?? '').trim() === '') ??
      fc.features[0]
    );
  }

  app.get('/api/v1/lsd/lookup', async (req, res) => {
    const q = String(req.query.q || '').trim();
    const parsed = parseLsdString(q);
    if (!parsed) {
      res.status(400).json({ error: 'Invalid LSD format. Example: 13-19-38-27-W4' });
      return;
    }

    const fallback = lsdToGps(parsed);

    // Query official Government of Alberta ATS v4.1 for W4, W5, W6
    if (parsed.direction === 'W' && [4, 5, 6].includes(parsed.meridian)) {
      try {
        const baseWhere = `M=${parsed.meridian} AND RGE=${parsed.range} AND TWP=${parsed.township} AND SEC=${parsed.section}`;
        const qCode = parsed.quarter || fallback.quarterCode;

        const [secFeat, qsFeat, lsdFeat] = await Promise.all([
          queryAtsLayer(18, { where: baseWhere }),
          queryAtsLayer(19, { where: `${baseWhere} AND QS='${qCode}'` }),
          parsed.lsd !== undefined
            ? queryAtsLayer(20, { where: `${baseWhere} AND LS=${parsed.lsd}` })
            : Promise.resolve(null),
        ]);

        const primaryFeat = lsdFeat || (parsed.quarter ? qsFeat : secFeat) || secFeat;
        if (primaryFeat?.geometry) {
          const secBox = secFeat?.geometry ? geojsonCenterAndBox(secFeat.geometry) : fallback.sectionBox;
          const qsBox = qsFeat?.geometry ? geojsonCenterAndBox(qsFeat.geometry) : fallback.quarterBox;
          const lsdBox = lsdFeat?.geometry ? geojsonCenterAndBox(lsdFeat.geometry) : fallback.lsdBox;
          const targetBox = geojsonCenterAndBox(primaryFeat.geometry);

          res.json({
            ...fallback,
            source: 'Alberta ATS v4.1 Official',
            center: { lat: targetBox.centerLat, lng: targetBox.centerLng },
            sectionBox: secBox,
            quarterBox: parsed.quarter || parsed.lsd ? qsBox : undefined,
            lsdBox: parsed.lsd ? lsdBox : undefined,
            sectionGeometry: secFeat?.geometry ?? { type: 'Polygon', coordinates: boxToPolygonCoords(secBox) },
            quarterGeometry: qsFeat?.geometry ?? (qsBox ? { type: 'Polygon', coordinates: boxToPolygonCoords(qsBox) } : undefined),
            lsdGeometry: lsdFeat?.geometry ?? (lsdBox ? { type: 'Polygon', coordinates: boxToPolygonCoords(lsdBox) } : undefined),
          });
          return;
        }
      } catch {
        // fall through to geodetic fallback
      }
    }

    res.json({
      ...fallback,
      source: 'DLS Geodetic Model',
      sectionGeometry: { type: 'Polygon', coordinates: boxToPolygonCoords(fallback.sectionBox) },
      quarterGeometry: fallback.quarterBox
        ? { type: 'Polygon', coordinates: boxToPolygonCoords(fallback.quarterBox) }
        : undefined,
      lsdGeometry: fallback.lsdBox
        ? { type: 'Polygon', coordinates: boxToPolygonCoords(fallback.lsdBox) }
        : undefined,
    });
  });

  app.get('/api/v1/lsd/reverse', async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: 'Provide numeric lat and lng query parameters.' });
      return;
    }

    // Try official Alberta ATS v4.1 point-in-polygon first (covers Alberta ~49..60N, -120..-110W)
    if (lat >= 48.9 && lat <= 60.1 && lng >= -120.1 && lng <= -109.9) {
      try {
        const ptParams = {
          geometry: `${lng},${lat}`,
          geometryType: 'esriGeometryPoint',
          inSR: '4326',
          spatialRel: 'esriSpatialRelIntersects',
        };
        const [lsdFeat, qsFeat, secFeat] = await Promise.all([
          queryAtsLayer(20, ptParams),
          queryAtsLayer(19, ptParams),
          queryAtsLayer(18, ptParams),
        ]);

        const props = lsdFeat?.properties || qsFeat?.properties || secFeat?.properties;
        if (props && props.SEC && props.TWP && props.RGE && props.M) {
          const lsdNum = props.LS ? Number(props.LS) : undefined;
          const qCode = (String(props.QS || 'NE').trim() || 'NE') as 'NE' | 'NW' | 'SE' | 'SW';
          const normalized = `${lsdNum ? `${lsdNum}-` : ''}${props.SEC}-${props.TWP}-${props.RGE}-W${props.M}`;
          const parsed = {
            raw: normalized,
            normalized,
            lsd: lsdNum,
            quarter: qCode,
            section: Number(props.SEC),
            township: Number(props.TWP),
            range: Number(props.RGE),
            meridian: Number(props.M),
            direction: 'W' as const,
          };
          const secBox = secFeat?.geometry ? geojsonCenterAndBox(secFeat.geometry) : lsdToGps(parsed).sectionBox;
          const qsBox = qsFeat?.geometry ? geojsonCenterAndBox(qsFeat.geometry) : undefined;
          const lsdBox = lsdFeat?.geometry ? geojsonCenterAndBox(lsdFeat.geometry) : undefined;
          const primaryBox = lsdBox || qsBox || secBox;

          res.json({
            parsed,
            source: 'Alberta ATS v4.1 Official',
            center: { lat: primaryBox.centerLat, lng: primaryBox.centerLng },
            townshipBox: secBox,
            sectionBox: secBox,
            quarterBox: qsBox,
            lsdBox,
            quarterCode: qCode,
            sectionGeometry: secFeat?.geometry,
            quarterGeometry: qsFeat?.geometry,
            lsdGeometry: lsdFeat?.geometry,
          });
          return;
        }
      } catch {
        // fall through to geodetic fallback
      }
    }

    const rev = gpsToLsd(lat, lng);
    if (!rev) {
      res.status(404).json({ error: 'Coordinates are outside the Western Canadian DLS/ATS grid.' });
      return;
    }
    res.json({
      ...rev,
      source: 'DLS Geodetic Model',
      sectionGeometry: { type: 'Polygon', coordinates: boxToPolygonCoords(rev.sectionBox) },
      quarterGeometry: rev.quarterBox
        ? { type: 'Polygon', coordinates: boxToPolygonCoords(rev.quarterBox) }
        : undefined,
      lsdGeometry: rev.lsdBox
        ? { type: 'Polygon', coordinates: boxToPolygonCoords(rev.lsdBox) }
        : undefined,
    });
  });

  // ==================== Filter-Only Multi-Province (AB / BC / SK / MB / ON) Wells & Pipelines ====================

  const AER_WELLS_URL =
    'https://services2.arcgis.com/jQV6VMr2Loovu7GU/arcgis/rest/services/AB_Well_Licence_WebM/FeatureServer/0/query';
  const AER_PIPELINES_URL =
    'https://services2.arcgis.com/jQV6VMr2Loovu7GU/arcgis/rest/services/AB_Pipeline_Segment_WebM/FeatureServer/0/query';
  const AER_FACILITIES_URL =
    'https://services2.arcgis.com/jQV6VMr2Loovu7GU/arcgis/rest/services/Facilities/FeatureServer/0/query';

  const BC_WELLS_URL =
    'https://services7.arcgis.com/iEMmryaM5E3wkdnU/arcgis/rest/services/British_Columbia_Oil_Gas_Wells/FeatureServer/0/query';
  const BC_PIPELINES_URL =
    'https://maps.gov.bc.ca/arcgis/rest/services/whse/bcgw_pub_whse_mineral_tenure/MapServer/28/query';

  const SK_WELLS_URL =
    'https://services3.arcgis.com/x1TkFfsiumPGDEXQ/arcgis/rest/services/Saskatchewan_Oil_and_Gas_IHS/FeatureServer/1/query';
  const SK_PIPELINES_URL =
    'https://services3.arcgis.com/x1TkFfsiumPGDEXQ/arcgis/rest/services/Saskatchewan_Oil_and_Gas_IHS/FeatureServer/3/query';

  const MB_WELLS_URL =
    'https://services3.arcgis.com/x1TkFfsiumPGDEXQ/arcgis/rest/services/Manitoba_Oil_and_Gas_IHS/FeatureServer/5/query';
  const MB_PIPELINES_URL =
    'https://services3.arcgis.com/x1TkFfsiumPGDEXQ/arcgis/rest/services/Manitoba_Oil_and_Gas_IHS/FeatureServer/7/query';

  const ON_WELLS_URL =
    'https://ws.lioservices.lrc.gov.on.ca/arcgis2/rest/services/LIO_OPEN_DATA/LIO_Open08/MapServer/22/query';
  const ON_PIPELINES_URL =
    'https://ws.lioservices.lrc.gov.on.ca/arcgis2/rest/services/LIO_OPEN_DATA/LIO_Open05/MapServer/11/query';

  // ---- International Official Government Open GIS Feeds ----
  const US_WELLS_URL =
    'https://services1.arcgis.com/ZIL9uO234SBBPGL7/arcgis/rest/services/Oil_and_Natural_Gas_Wells__7360377717415718798_(1)/FeatureServer/0/query';
  const US_GAS_PIPELINES_URL =
    'https://services2.arcgis.com/vHeD2bHG1G3sW5YZ/arcgis/rest/services/NaturalGas_InterIntrastate_Pipelines_US_EIA_ExportFeatures/FeatureServer/0/query';
  const US_CRUDE_PIPELINES_URL =
    'https://services2.arcgis.com/wx8u046p68e0iGuj/arcgis/rest/services/CrudeOil_Pipelines_US_EIA/FeatureServer/0/query';

  const UK_OFFSHORE_WELLS_URL =
    'https://services-eu1.arcgis.com/OZMfUznmLTnWccBc/arcgis/rest/services/UKCS_offshore_wellbore_top_holes_(WGS84)/FeatureServer/0/query';
  const UK_ONSHORE_WELLS_URL =
    'https://services-eu1.arcgis.com/OZMfUznmLTnWccBc/arcgis/rest/services/UKCS%20onshore%20petroleum%20wells%20top%20holes%20WGS84/FeatureServer/0/query';
  const UK_OFFSHORE_PIPELINES_URL =
    'https://services-eu1.arcgis.com/OZMfUznmLTnWccBc/arcgis/rest/services/UKCS_offshore_infrastructure_pipeline_linear_(WGS84)/FeatureServer/1/query';

  const NO_WELLS_URL =
    'https://factmaps.sodir.no/api/rest/services/Factmaps/FactMapsWGS84/MapServer/201/query';
  const NO_PIPELINES_URL =
    'https://factmaps.sodir.no/api/rest/services/Factmaps/FactMapsWGS84/MapServer/311/query';

  const AU_OIL_PIPELINES_URL =
    'https://services.ga.gov.au/gis/rest/services/Oil_Gas_Pipelines/MapServer/0/query';
  const AU_GAS_PIPELINES_URL =
    'https://services.ga.gov.au/gis/rest/services/Oil_Gas_Pipelines/MapServer/1/query';
  const BOEM_GULF_PIPELINES_URL =
    'https://services2.arcgis.com/FiaPA4ga0iQKduv3/arcgis/rest/services/Oil_And_Natural_Gas_Pipelines_Gulf_2024Q4/FeatureServer/0/query';
  const HIFLD_CELL_TOWERS_URL =
    'https://services1.arcgis.com/Hp6G80Pky0om7QvQ/arcgis/rest/services/Cellular_Towers/FeatureServer/0/query';

  type EnergyRegion = 'AB' | 'BC' | 'SK' | 'MB' | 'ON' | 'US' | 'UK' | 'NO' | 'AU' | 'OCEAN' | 'GLOBAL';

  function detectRegion(lat: number, lng: number, requested: string): EnergyRegion {
    const up = requested.toUpperCase();
    if (
      up === 'AB' ||
      up === 'BC' ||
      up === 'SK' ||
      up === 'MB' ||
      up === 'ON' ||
      up === 'US' ||
      up === 'UK' ||
      up === 'NO' ||
      up === 'AU' ||
      up === 'OCEAN' ||
      up === 'GLOBAL'
    ) {
      return up;
    }
    // Canada (Western provinces + Ontario)
    if (
      (lat >= 48.95 && lat <= 60.5 && lng >= -139.0 && lng <= -74.0) ||
      (lat >= 41.6 && lat <= 49.0 && lng >= -84.0 && lng <= -74.0)
    ) {
      if (lng < -120.0) return 'BC';
      if (lng < -110.0) return 'AB';
      if (lng < -101.4) return 'SK';
      if (lng < -95.15) return 'MB';
      return 'ON';
    }
    // United States (Lower 48 + Alaska)
    if (
      (lat >= 24.0 && lat < 49.0 && lng >= -125.0 && lng <= -66.0) ||
      (lat >= 51.0 && lat <= 72.0 && lng >= -170.0 && lng <= -130.0)
    ) {
      return 'US';
    }
    // UK & UK Continental Shelf
    if (lat >= 49.5 && lat <= 62.0 && lng >= -10.5 && lng <= 3.0) {
      return 'UK';
    }
    // Norway & Norwegian Continental Shelf
    if (lat >= 56.0 && lat <= 74.5 && lng > 3.0 && lng <= 32.0) {
      return 'NO';
    }
    // Australia
    if (lat >= -44.5 && lat <= -9.0 && lng >= 111.0 && lng <= 156.0) {
      return 'AU';
    }
    return 'GLOBAL';
  }

  async function fetchOverpassEnergy(
    south: number,
    west: number,
    north: number,
    east: number,
    includeWells: boolean,
    includePipelines: boolean,
    regionLabel: string
  ): Promise<{ wells: unknown[]; pipelines: unknown[] }> {
    const bbox = `${south.toFixed(5)},${west.toFixed(5)},${north.toFixed(5)},${east.toFixed(5)}`;
    const clauses: string[] = [];
    if (includePipelines) {
      clauses.push(`way["man_made"="pipeline"](${bbox});`);
    }
    if (includeWells) {
      clauses.push(`nwr["man_made"~"petroleum_well|pumpjack"](${bbox});`);
      clauses.push(`nwr["industrial"="wellsite"](${bbox});`);
    }
    if (clauses.length === 0) return { wells: [], pipelines: [] };

    const ql = `[out:json][timeout:18];(${clauses.join('')});out geom 300;`;
    const endpoints = [
      'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
      'https://overpass-api.de/api/interpreter',
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let elements: any[] = [];
    for (const ep of endpoints) {
      try {
        const resp = await fetch(ep, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': 'MyGeoCenter/1.0',
          },
          body: `data=${encodeURIComponent(ql)}`,
        });
        const ct = resp.headers.get('content-type') || '';
        if (!resp.ok || !ct.includes('json')) continue;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const data = (await resp.json()) as { elements?: any[] };
        if (Array.isArray(data.elements)) {
          elements = data.elements;
          break;
        }
      } catch {
        // try next mirror
      }
    }

    const wells: unknown[] = [];
    const pipelines: unknown[] = [];

    for (const el of elements) {
      const t = el.tags || {};
      if (t.man_made === 'pipeline' && el.type === 'way' && Array.isArray(el.geometry) && el.geometry.length >= 2) {
        const coords = el.geometry.map((g: { lon: number; lat: number }) => [g.lon, g.lat]);
        pipelines.push({
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: coords },
          properties: {
            Company: t.operator || t.owner || 'OpenStreetMap Mapped',
            Region: regionLabel,
            licence_no: t.ref || t.name || `OSM-${el.id}`,
            substance: t.substance || t.type || 'Pipeline',
            status: t.status || t.location || 'Active',
            ...(t.diameter ? { diameter: String(t.diameter) } : {}),
            Source: 'OpenStreetMap Global',
          },
        });
      } else if (
        t.man_made === 'petroleum_well' ||
        t.man_made === 'pumpjack' ||
        t.industrial === 'wellsite'
      ) {
        let pLat = typeof el.lat === 'number' ? el.lat : el.center?.lat;
        let pLon = typeof el.lon === 'number' ? el.lon : el.center?.lon;
        if ((typeof pLat !== 'number' || typeof pLon !== 'number') && Array.isArray(el.geometry) && el.geometry.length > 0) {
          pLat = el.geometry.reduce((s: number, g: { lat: number }) => s + g.lat, 0) / el.geometry.length;
          pLon = el.geometry.reduce((s: number, g: { lon: number }) => s + g.lon, 0) / el.geometry.length;
        }
        if (typeof pLat === 'number' && typeof pLon === 'number') {
          wells.push({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [pLon, pLat] },
            properties: {
              Company: t.operator || t.owner || 'OpenStreetMap Mapped',
              Region: regionLabel,
              Well_Name: t.name || t.ref || `Well #${el.id}`,
              Well_Type: t.substance || t.man_made || 'Petroleum Well',
              Status: t.status || 'Mapped',
              Source: 'OpenStreetMap Global',
            },
          });
        }
      }
    }

    return { wells, pipelines };
  }

  function sanitizeSqlText(s: string): string {
    return s.replace(/'/g, "''").replace(/[;\\]/g, '').trim().slice(0, 80);
  }

  app.get('/api/v1/energy/search', async (req, res) => {
    try {
      const lsdQuery = String(req.query.lsd || '').trim();
      let lat = Number(req.query.lat);
      let lng = Number(req.query.lng);
      let anchorLabel = '';

      if (lsdQuery) {
        const parsed = parseLsdString(lsdQuery);
        if (!parsed) {
          res.status(400).json({ error: 'Invalid LSD format. Example: 13-19-38-27-W4' });
          return;
        }
        anchorLabel = parsed.normalized;
        // Prefer official ATS center if Alberta
        let resolvedCenter = lsdToGps(parsed).center;
        if (parsed.direction === 'W' && [4, 5, 6].includes(parsed.meridian)) {
          const baseWhere = `M=${parsed.meridian} AND RGE=${parsed.range} AND TWP=${parsed.township} AND SEC=${parsed.section}`;
          const feat =
            (parsed.lsd !== undefined
              ? await queryAtsLayer(20, { where: `${baseWhere} AND LS=${parsed.lsd}` })
              : null) || (await queryAtsLayer(18, { where: baseWhere }));
          if (feat?.geometry) {
            const b = geojsonCenterAndBox(feat.geometry);
            resolvedCenter = { lat: b.centerLat, lng: b.centerLng };
          }
        }
        lat = resolvedCenter.lat;
        lng = resolvedCenter.lng;
      }

      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        res.status(400).json({ error: 'Provide an LSD or valid lat/lng coordinates to filter around.' });
        return;
      }

      const radiusKm = Math.min(20, Math.max(0.5, Number(req.query.radiusKm || 3)));
      const province = detectRegion(lat, lng, String(req.query.province || 'AUTO'));
      const includeWells = req.query.includeWells !== 'false';
      const includePipelines = req.query.includePipelines !== 'false';
      const company = sanitizeSqlText(String(req.query.company || ''));
      const substance = sanitizeSqlText(String(req.query.substance || ''));
      const status = sanitizeSqlText(String(req.query.status || ''));
      const wellType = sanitizeSqlText(String(req.query.wellType || ''));

      // Compute tight bounding box in WGS 84 around anchor
      const dLat = radiusKm / 111.32;
      const dLng = radiusKm / (111.32 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
      const south = lat - dLat;
      const north = lat + dLat;
      const west = lng - dLng;
      const east = lng + dLng;
      const envelope = `${west},${south},${east},${north}`;

      const fetchGeoJson = async (
        url: string,
        where: string,
        outFields: string
      ): Promise<{ type: 'FeatureCollection'; features: unknown[] }> => {
        const qs = new URLSearchParams({
          where,
          geometry: envelope,
          geometryType: 'esriGeometryEnvelope',
          inSR: '4326',
          spatialRel: 'esriSpatialRelIntersects',
          outFields,
          outSR: '4326',
          resultRecordCount: '400',
          f: 'geojson',
        });
        try {
          const resp = await fetch(`${url}?${qs.toString()}`);
          if (!resp.ok) return { type: 'FeatureCollection', features: [] };
          const json = (await resp.json()) as { type?: string; features?: unknown[] };
          return json?.type === 'FeatureCollection' && Array.isArray(json.features)
            ? { type: 'FeatureCollection', features: json.features }
            : { type: 'FeatureCollection', features: [] };
        } catch {
          return { type: 'FeatureCollection', features: [] };
        }
      };

      // ---- Global, Ocean Offshore & International Official Feeds (US, UK, NO, AU, OCEAN, GLOBAL) ----
      if (
        province === 'US' ||
        province === 'UK' ||
        province === 'NO' ||
        province === 'AU' ||
        province === 'OCEAN' ||
        province === 'GLOBAL'
      ) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let normWells: any[] = [];
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let normPipes: any[] = [];

        if (province === 'OCEAN') {
          // Query official offshore ocean pipeline feeds (BOEM Gulf, UK NSTA, Norway NOD, Australia Offshore) + Global Subsea OSM
          const [boemRaw, ukRaw, noRaw, auOilRaw, auGasRaw, osmSub] = await Promise.all([
            includePipelines && lat >= 18 && lat <= 32 && lng >= -99 && lng <= -80
              ? fetchGeoJson(BOEM_GULF_PIPELINES_URL, '1=1', '*')
              : Promise.resolve({ type: 'FeatureCollection' as const, features: [] }),
            includePipelines && lat >= 49 && lat <= 63 && lng >= -11 && lng <= 4
              ? fetchGeoJson(UK_OFFSHORE_PIPELINES_URL, '1=1', '*')
              : Promise.resolve({ type: 'FeatureCollection' as const, features: [] }),
            includePipelines && lat >= 55 && lat <= 75 && lng >= 1 && lng <= 32
              ? fetchGeoJson(NO_PIPELINES_URL, '1=1', '*')
              : Promise.resolve({ type: 'FeatureCollection' as const, features: [] }),
            includePipelines && lat >= -45 && lat <= -9 && lng >= 110 && lng <= 158
              ? fetchGeoJson(AU_OIL_PIPELINES_URL, '1=1', '*')
              : Promise.resolve({ type: 'FeatureCollection' as const, features: [] }),
            includePipelines && lat >= -45 && lat <= -9 && lng >= 110 && lng <= 158
              ? fetchGeoJson(AU_GAS_PIPELINES_URL, '1=1', '*')
              : Promise.resolve({ type: 'FeatureCollection' as const, features: [] }),
            fetchOverpassEnergy(south, west, north, east, includeWells, includePipelines, 'Ocean / Offshore'),
          ]);

          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const boemPipes = (boemRaw.features as any[]).map((pl) => {
            const p = pl.properties || {};
            return {
              ...pl,
              properties: {
                Company: String(p.SDE_COMPANY_DESG || 'BOEM Offshore Operator').trim(),
                Region: 'Ocean · Gulf of Mexico',
                licence_no: String(p.SEGMENT_NUM || p.ROW_NUMBER || '').trim(),
                substance: String(p.PROD_CODE || 'Offshore Oil/Gas').trim(),
                diameter: p.PPL_SIZE_CODE ? `${p.PPL_SIZE_CODE}"` : '',
                status: String(p.STATUS_CODE || 'Active').trim(),
                Source: 'US BOEM Offshore',
              },
            };
          });
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const ukPipes = (ukRaw.features as any[]).map((pl) => {
            const p = pl.properties || {};
            return {
              ...pl,
              properties: {
                Company: String(p.REP_GROUP || p.PIPE_SYS || 'UK NSTA Offshore').trim(),
                Region: 'Ocean · UK North Sea',
                licence_no: String(p.NSTAPIPNO || p.PIPE_NAME || '').trim(),
                substance: String(p.FLUID || 'Offshore Pipeline').trim(),
                status: String(p.STATUS || '').trim(),
                Source: 'UK NSTA Offshore',
              },
            };
          });
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const noPipes = (noRaw.features as any[]).map((pl) => {
            const p = pl.properties || {};
            return {
              ...pl,
              properties: {
                Company: String(p.cmpLongName || 'Norway NOD Offshore').trim(),
                Region: 'Ocean · Norwegian Sea',
                licence_no: String(p.pplName || '').trim(),
                substance: String(p.pplMedium || 'Offshore Pipeline').trim(),
                status: String(p.pplCurrentPhase || '').trim(),
                Source: 'Norway NOD Offshore',
              },
            };
          });
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const auPipes = [...(auOilRaw.features as any[]), ...(auGasRaw.features as any[])].map((pl) => {
            const p = pl.properties || {};
            return {
              ...pl,
              properties: {
                Company: String(p.operator || 'Geoscience Australia Offshore').trim(),
                Region: 'Ocean · Australia',
                licence_no: String(p.licence || p.feature_name || '').trim(),
                substance: String(p.feature_type || 'Offshore Pipeline').trim(),
                status: String(p.status || '').trim(),
                Source: 'Geoscience Australia',
              },
            };
          });
          normWells = osmSub.wells;
          normPipes = [...boemPipes, ...ukPipes, ...noPipes, ...auPipes, ...osmSub.pipelines];
        } else if (province === 'GLOBAL') {
          const osm = await fetchOverpassEnergy(
            south,
            west,
            north,
            east,
            includeWells,
            includePipelines,
            'Global'
          );
          normWells = osm.wells;
          normPipes = osm.pipelines;
        } else if (province === 'US') {
          const [wRaw, gasRaw, crudeRaw, boemRaw] = await Promise.all([
            includeWells
              ? fetchGeoJson(US_WELLS_URL, '1=1', '*')
              : Promise.resolve({ type: 'FeatureCollection' as const, features: [] }),
            includePipelines
              ? fetchGeoJson(US_GAS_PIPELINES_URL, '1=1', '*')
              : Promise.resolve({ type: 'FeatureCollection' as const, features: [] }),
            includePipelines
              ? fetchGeoJson(US_CRUDE_PIPELINES_URL, '1=1', '*')
              : Promise.resolve({ type: 'FeatureCollection' as const, features: [] }),
            includePipelines && lat >= 18 && lat <= 32 && lng >= -99 && lng <= -80
              ? fetchGeoJson(BOEM_GULF_PIPELINES_URL, '1=1', '*')
              : Promise.resolve({ type: 'FeatureCollection' as const, features: [] }),
          ]);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          normWells = (wRaw.features as any[]).map((w) => {
            const p = w.properties || {};
            return {
              ...w,
              properties: {
                Company: String(p.OPERATOR || p.OWNER || p.NAME || 'US Well (HIFLD)').trim(),
                Region: `US · ${p.STATE || ''}`.trim(),
                Well_Name: String(p.NAME || p.ID || '').trim(),
                Well_Type: String(p.TYPE || 'Oil & Gas Well').trim(),
                Status: String(p.STATUS || '').trim(),
                County: String(p.COUNTY || '').trim(),
                Source: 'US HIFLD',
              },
            };
          });
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const gasPipes = (gasRaw.features as any[]).map((pl) => {
            const p = pl.properties || {};
            return {
              ...pl,
              properties: {
                Company: String(p.Operator || 'US Natural Gas Operator').trim(),
                Region: 'US',
                licence_no: String(p.OBJECTID || '').trim(),
                substance: `Natural Gas (${p.TYPEPIPE || 'Transmission'})`,
                status: String(p.Status || 'Active').trim(),
                Source: 'US EIA',
              },
            };
          });
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const crudePipes = (crudeRaw.features as any[]).map((pl) => {
            const p = pl.properties || {};
            return {
              ...pl,
              properties: {
                Company: String(p.Opername || 'US Crude Oil Operator').trim(),
                Region: 'US',
                licence_no: String(p.Pipename || p.FID || '').trim(),
                substance: 'Crude Oil',
                status: 'Active',
                Source: 'US EIA',
              },
            };
          });
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const boemPipes = (boemRaw.features as any[]).map((pl) => {
            const p = pl.properties || {};
            return {
              ...pl,
              properties: {
                Company: String(p.SDE_COMPANY_DESG || 'US BOEM Offshore').trim(),
                Region: 'US · Gulf Ocean',
                licence_no: String(p.SEGMENT_NUM || p.ROW_NUMBER || '').trim(),
                substance: String(p.PROD_CODE || 'Offshore Oil/Gas').trim(),
                diameter: p.PPL_SIZE_CODE ? `${p.PPL_SIZE_CODE}"` : '',
                status: String(p.STATUS_CODE || 'Active').trim(),
                Source: 'US BOEM Offshore',
              },
            };
          });
          normPipes = [...gasPipes, ...crudePipes, ...boemPipes];
          if (includeWells && normWells.length === 0) {
            const osmUs = await fetchOverpassEnergy(south, west, north, east, true, false, 'US');
            normWells = osmUs.wells;
          }
        } else if (province === 'UK') {
          const [wOff, wOn, pOff, osmOn] = await Promise.all([
            includeWells
              ? fetchGeoJson(UK_OFFSHORE_WELLS_URL, '1=1', '*')
              : Promise.resolve({ type: 'FeatureCollection' as const, features: [] }),
            includeWells
              ? fetchGeoJson(UK_ONSHORE_WELLS_URL, '1=1', '*')
              : Promise.resolve({ type: 'FeatureCollection' as const, features: [] }),
            includePipelines
              ? fetchGeoJson(UK_OFFSHORE_PIPELINES_URL, '1=1', '*')
              : Promise.resolve({ type: 'FeatureCollection' as const, features: [] }),
            includePipelines
              ? fetchOverpassEnergy(south, west, north, east, false, true, 'UK')
              : Promise.resolve({ wells: [], pipelines: [] }),
          ]);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          normWells = [...(wOff.features as any[]), ...(wOn.features as any[])].map((w) => {
            const p = w.properties || {};
            return {
              ...w,
              properties: {
                Company: String(p.OPERATOR || p.WELLORIGIN || 'UK NSTA').trim(),
                Region: 'UK',
                Well_Name: String(p.WELLREGNO || p.PARENTWELL || '').trim(),
                Well_Type: String(p.DEVTYPE || p.ORIGINTENT || 'Wellbore').trim(),
                Status: String(p.WELLOPSTAT || p.COMPLESTAT || p.ORIGINSTAT || '').trim(),
                Source: 'UK NSTA',
              },
            };
          });
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const nstaPipes = (pOff.features as any[]).map((pl) => {
            const p = pl.properties || {};
            return {
              ...pl,
              properties: {
                Company: String(p.REP_GROUP || p.PIPE_SYS || 'UK NSTA Operator').trim(),
                Region: 'UK',
                licence_no: String(p.NSTAPIPNO || p.PIPE_NAME || '').trim(),
                substance: String(p.FLUID || p.INF_TYPE || 'Pipeline').trim(),
                status: String(p.STATUS || '').trim(),
                Source: 'UK NSTA',
              },
            };
          });
          normPipes = [...nstaPipes, ...osmOn.pipelines];
        } else if (province === 'NO') {
          const [wRaw, pRaw] = await Promise.all([
            includeWells
              ? fetchGeoJson(NO_WELLS_URL, '1=1', '*')
              : Promise.resolve({ type: 'FeatureCollection' as const, features: [] }),
            includePipelines
              ? fetchGeoJson(NO_PIPELINES_URL, '1=1', '*')
              : Promise.resolve({ type: 'FeatureCollection' as const, features: [] }),
          ]);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          normWells = (wRaw.features as any[]).map((w) => {
            const p = w.properties || {};
            return {
              ...w,
              properties: {
                Company: String(p.wlbDrillingOperator || 'Norwegian Offshore Directorate').trim(),
                Region: 'Norway',
                Well_Name: String(p.wlbWellboreName || p.wlbWell || '').trim(),
                Licence: String(p.wlbProductionLicence || '').trim(),
                Well_Type: String(p.wlbPurpose || 'Wellbore').trim(),
                Status: String(p.wlbStatus || '').trim(),
                Source: 'Norway NOD',
              },
            };
          });
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          normPipes = (pRaw.features as any[]).map((pl) => {
            const p = pl.properties || {};
            return {
              ...pl,
              properties: {
                Company: String(p.cmpLongName || p.pplBelongsToName || 'Norway NOD').trim(),
                Region: 'Norway',
                licence_no: String(p.pplName || p.pplMapLabel || '').trim(),
                substance: String(p.pplMedium || p.pplMapLabel || 'Offshore Pipeline').trim(),
                status: String(p.pplCurrentPhase || '').trim(),
                Source: 'Norway NOD',
              },
            };
          });
        } else if (province === 'AU') {
          const [oilRaw, gasRaw, osmWells] = await Promise.all([
            includePipelines
              ? fetchGeoJson(AU_OIL_PIPELINES_URL, '1=1', '*')
              : Promise.resolve({ type: 'FeatureCollection' as const, features: [] }),
            includePipelines
              ? fetchGeoJson(AU_GAS_PIPELINES_URL, '1=1', '*')
              : Promise.resolve({ type: 'FeatureCollection' as const, features: [] }),
            includeWells
              ? fetchOverpassEnergy(south, west, north, east, true, false, 'Australia')
              : Promise.resolve({ wells: [], pipelines: [] }),
          ]);
          normWells = osmWells.wells;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const auOil = (oilRaw.features as any[]).map((pl) => {
            const p = pl.properties || {};
            return {
              ...pl,
              properties: {
                Company: String(p.operator || 'Geoscience Australia').trim(),
                Region: 'Australia',
                licence_no: String(p.licence || p.feature_name || '').trim(),
                substance: 'Oil Pipeline',
                status: String(p.status || '').trim(),
                Source: 'Geoscience Australia',
              },
            };
          });
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const auGas = (gasRaw.features as any[]).map((pl) => {
            const p = pl.properties || {};
            return {
              ...pl,
              properties: {
                Company: String(p.operator || 'Geoscience Australia').trim(),
                Region: 'Australia',
                licence_no: String(p.licence || p.feature_name || '').trim(),
                substance: 'Gas Pipeline',
                status: String(p.status || '').trim(),
                Source: 'Geoscience Australia',
              },
            };
          });
          normPipes = [...auOil, ...auGas];
        }

        if (company) {
          const q = company.toLowerCase();
          normWells = normWells.filter((x) => String(x.properties?.Company || '').toLowerCase().includes(q));
          normPipes = normPipes.filter((x) => String(x.properties?.Company || '').toLowerCase().includes(q));
        }
        if (substance) {
          const q = substance.toLowerCase();
          normPipes = normPipes.filter((x) => String(x.properties?.substance || '').toLowerCase().includes(q));
        }
        if (status) {
          const q = status.toLowerCase();
          normPipes = normPipes.filter((x) => String(x.properties?.status || '').toLowerCase().includes(q));
        }

        res.json({
          province,
          anchor: { label: anchorLabel || `${lat.toFixed(5)}, ${lng.toFixed(5)}`, lat, lng, radiusKm },
          wellsCount: normWells.length,
          pipelinesCount: normPipes.length,
          wells: { type: 'FeatureCollection', features: normWells },
          pipelines: { type: 'FeatureCollection', features: normPipes },
        });
        return;
      }

      // ---- Non-Alberta Canadian Provinces (BC, SK, MB, ON) ----
      if (province !== 'AB') {
        const wellUrl =
          province === 'BC'
            ? BC_WELLS_URL
            : province === 'SK'
            ? SK_WELLS_URL
            : province === 'MB'
            ? MB_WELLS_URL
            : ON_WELLS_URL;
        const pipeUrl =
          province === 'BC'
            ? BC_PIPELINES_URL
            : province === 'SK'
            ? SK_PIPELINES_URL
            : province === 'MB'
            ? MB_PIPELINES_URL
            : ON_PIPELINES_URL;

        const [wRaw, pRaw] = await Promise.all([
          includeWells
            ? fetchGeoJson(wellUrl, '1=1', '*')
            : Promise.resolve({ type: 'FeatureCollection' as const, features: [] }),
          includePipelines && pipeUrl
            ? fetchGeoJson(pipeUrl, '1=1', '*')
            : Promise.resolve({ type: 'FeatureCollection' as const, features: [] }),
        ]);

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let normWells = (wRaw.features as any[]).map((w) => {
          const p = w.properties || {};
          const comp =
            p.OPER || p.LICNSEE || p.OPERATOR || p.OPER_ABBRE || p.OPER_ABBR2 || 'Unknown';
          const wellName = p.WELLNAME || p.WELL_NAME || '';
          const loc = p.UWI || p.SH_LOC || p.LOCATION || p.WELL_ID || '';
          const lic = p.LICENSE_NO || p.LICENCE_NUMBER || p.WA_NUM || '';
          const wType = p.WELL_TYPE || p.FLUID_TYPE || p.OPS_TYPE || '';
          const wStat = p.WELL_MODE || p.MODE_CODE || '';
          return {
            ...w,
            properties: {
              Company: String(comp).trim(),
              Province: province,
              ...(wellName ? { Well_Name: String(wellName).trim() } : {}),
              ...(loc ? { Surface_Location: String(loc).trim() } : {}),
              ...(lic ? { Licence: String(lic).trim() } : {}),
              ...(wType ? { Well_Type: String(wType).trim() } : {}),
              ...(wStat ? { Status: String(wStat).trim() } : {}),
            },
          };
        });

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let normPipes = (pRaw.features as any[]).map((pl) => {
          const p = pl.properties || {};
          const comp = p.PROPONENT || p.Operator || p.OPERATOR || 'Ontario Utility / LIO';
          const lic = p.LicenseNumber || p.PROJECT_NUMBER || p.OG_PIPELINE_SEGMENT_PERMIT_ID || p.OGF_ID || '';
          const sub = p.LINE_TYPE_DESC || p.Substance || p.LineName || p.LINE_TYPE || p.CLASS_SUBTYPE || '';
          const stat = p.STATUS || p.Status || p.OPERATING_STATUS_IND || '';
          return {
            ...pl,
            properties: {
              Company: String(comp).trim(),
              Province: province,
              licence_no: String(lic).trim(),
              substance: String(sub).trim(),
              status: String(stat).trim(),
            },
          };
        });

        if (company) {
          const q = company.toLowerCase();
          normWells = normWells.filter((x) => String(x.properties.Company).toLowerCase().includes(q));
          normPipes = normPipes.filter((x) => String(x.properties.Company).toLowerCase().includes(q));
        }
        if (substance) {
          const q = substance.toLowerCase();
          normPipes = normPipes.filter((x) => String(x.properties.substance).toLowerCase().includes(q));
        }
        if (status) {
          const q = status.toLowerCase();
          normPipes = normPipes.filter((x) => String(x.properties.status).toLowerCase().includes(q));
        }

        res.json({
          province,
          anchor: { label: anchorLabel || `${lat.toFixed(5)}, ${lng.toFixed(5)}`, lat, lng, radiusKm },
          wellsCount: normWells.length,
          pipelinesCount: normPipes.length,
          wells: { type: 'FeatureCollection', features: normWells },
          pipelines: { type: 'FeatureCollection', features: normPipes },
        });
        return;
      }

      // ---- Alberta (Official AER Wells + Facilities + Pipelines) ----
      const wellWhereParts = ['1=1'];
      if (wellType) {
        wellWhereParts.push(
          `(UPPER(Well_Type) LIKE UPPER('%${wellType}%') OR UPPER(Well_Category) LIKE UPPER('%${wellType}%'))`
        );
      }

      const pipeWhereParts = ['1=1'];
      if (company) pipeWhereParts.push(`UPPER(company_name) LIKE UPPER('%${company}%')`);
      if (substance) pipeWhereParts.push(`UPPER(substance) LIKE UPPER('%${substance}%')`);
      if (status) pipeWhereParts.push(`UPPER(status) LIKE UPPER('%${status}%')`);

      const [wellsRaw, pipelinesRaw, facilitiesRaw] = await Promise.all([
        includeWells
          ? fetchGeoJson(
              AER_WELLS_URL,
              wellWhereParts.join(' AND '),
              'Well_Type,Well_Category,Surface_Location,Well_Symbol'
            )
          : Promise.resolve({ type: 'FeatureCollection' as const, features: [] }),
        includePipelines || includeWells
          ? fetchGeoJson(
              AER_PIPELINES_URL,
              includePipelines ? pipeWhereParts.join(' AND ') : '1=1',
              'licence_no,company_name,status,substance'
            )
          : Promise.resolve({ type: 'FeatureCollection' as const, features: [] }),
        includeWells
          ? fetchGeoJson(
              AER_FACILITIES_URL,
              '1=1',
              'FAC_ID,FAC_NAME,OPERATOR,FAC_SUB_TY,FAC_STATUS,ats_label'
            )
          : Promise.resolve({ type: 'FeatureCollection' as const, features: [] }),
      ]);

      // Build fast lookup for facility operators (by normalized LSD & spatial proximity)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const facList = (facilitiesRaw.features as any[]).filter((f) => f.geometry?.coordinates);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const pipeList = (pipelinesRaw.features as any[]).filter((f) => f.geometry?.coordinates);

      const sqDistDeg = (lng1: number, lat1: number, lng2: number, lat2: number) => {
        const dx = (lng1 - lng2) * Math.cos((lat1 * Math.PI) / 180);
        const dy = lat1 - lat2;
        return dx * dx + dy * dy;
      };

      const minPipeDistSq = (lng: number, lat: number, geom: { type: string; coordinates: unknown }): number => {
        let best = Infinity;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const scan = (c: any) => {
          if (!Array.isArray(c)) return;
          if (typeof c[0] === 'number' && typeof c[1] === 'number') {
            const d = sqDistDeg(lng, lat, c[0], c[1]);
            if (d < best) best = d;
            return;
          }
          for (const item of c) scan(item);
        };
        scan(geom.coordinates);
        return best;
      };

      // Enrich every well with associated Company (from matching AER Facility or nearest connected Pipeline)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let enrichedWells = (wellsRaw.features as any[]).map((w) => {
        const props = w.properties || {};
        const coords = w.geometry?.coordinates;
        let associatedCompany = '';
        let associatedFacility = '';
        let companySource = '';

        if (Array.isArray(coords) && coords.length >= 2) {
          const [wLng, wLat] = coords;
          const surfNorm = String(props.Surface_Location || '').replace(/[^0-9A-Z]/gi, '').toUpperCase();

          // 1. Exact LSD match or nearest AER Facility (~350m => 0.0032 deg)
          let bestFac = null;
          let bestFacDist = 0.0032 * 0.0032;
          for (const fac of facList) {
            const fp = fac.properties || {};
            if (!fp.OPERATOR) continue;
            const facNorm = String(fp.ats_label || '').replace(/[^0-9A-Z]/gi, '').toUpperCase();
            if (surfNorm && facNorm && surfNorm === facNorm) {
              bestFac = fac;
              bestFacDist = 0;
              break;
            }
            const [fLng, fLat] = fac.geometry.coordinates;
            const d = sqDistDeg(wLng, wLat, fLng, fLat);
            if (d < bestFacDist) {
              bestFacDist = d;
              bestFac = fac;
            }
          }

          if (bestFac?.properties?.OPERATOR) {
            associatedCompany = String(bestFac.properties.OPERATOR).trim();
            associatedFacility = String(bestFac.properties.FAC_NAME || '').trim();
            companySource = 'AER Facility';
          } else {
            // 2. Nearest connected AER Pipeline (~500m => 0.0045 deg)
            let bestPipe = null;
            let bestPipeDist = 0.0045 * 0.0045;
            for (const pipe of pipeList) {
              const pp = pipe.properties || {};
              if (!pp.company_name) continue;
              const d = minPipeDistSq(wLng, wLat, pipe.geometry);
              if (d < bestPipeDist) {
                bestPipeDist = d;
                bestPipe = pipe;
              }
            }
            if (bestPipe?.properties?.company_name) {
              associatedCompany = String(bestPipe.properties.company_name).trim();
              companySource = 'Connected Pipeline';
            }
          }
        }

        return {
          ...w,
          properties: {
            Company: associatedCompany || 'Unknown / Unlinked',
            ...(associatedFacility ? { Facility: associatedFacility } : {}),
            ...(companySource ? { Company_Source: companySource } : {}),
            Surface_Location: props.Surface_Location ?? '',
            Well_Type: props.Well_Type ?? '',
            Well_Category: props.Well_Category ?? '',
          },
        };
      });

      if (company) {
        const qComp = company.toLowerCase();
        enrichedWells = enrichedWells.filter((w) =>
          String(w.properties?.Company || '').toLowerCase().includes(qComp)
        );
      }

      // Normalize pipeline properties so Company appears first
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const enrichedPipelines = includePipelines
        ? (pipelinesRaw.features as any[]).map((p) => {
            const pp = p.properties || {};
            return {
              ...p,
              properties: {
                Company: pp.company_name || 'Unknown',
                licence_no: pp.licence_no ?? '',
                substance: pp.substance ?? '',
                status: pp.status ?? '',
              },
            };
          })
        : [];

      const wells = { type: 'FeatureCollection' as const, features: enrichedWells };
      const pipelines = { type: 'FeatureCollection' as const, features: enrichedPipelines };

      res.json({
        province: 'AB',
        anchor: {
          label: anchorLabel || `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
          lat,
          lng,
          radiusKm,
        },
        wellsCount: wells.features.length,
        pipelinesCount: pipelines.features.length,
        wells,
        pipelines,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Wells & pipelines search failed.',
      });
    }
  });

  // ==================== Worldwide Cell Towers (Filter-Only Radius Search) ====================

  app.get('/api/v1/infra/cell-towers', async (req, res) => {
    try {
      const lsdQuery = String(req.query.lsd || '').trim();
      let lat = Number(req.query.lat);
      let lng = Number(req.query.lng);
      let anchorLabel = '';

      if (lsdQuery) {
        const parsed = parseLsdString(lsdQuery);
        if (parsed) {
          const c = lsdToGps(parsed).center;
          lat = c.lat;
          lng = c.lng;
          anchorLabel = parsed.normalized;
        }
      }
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        res.status(400).json({ error: 'Provide valid lat/lng coordinates or an LSD.' });
        return;
      }

      const radiusKm = Math.min(25, Math.max(0.5, Number(req.query.radiusKm || 5)));
      const operatorFilter = String(req.query.operator || '').trim().toLowerCase();
      const dLat = radiusKm / 111.32;
      const dLng = radiusKm / (111.32 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
      const south = lat - dLat;
      const north = lat + dLat;
      const west = lng - dLng;
      const east = lng + dLng;
      const bbox = `${south.toFixed(5)},${west.toFixed(5)},${north.toFixed(5)},${east.toFixed(5)}`;

      const ql = `[out:json][timeout:18];(nwr["man_made"~"mast|tower"]["tower:type"="communication"](${bbox});nwr["communication:mobile_phone"="yes"](${bbox});nwr["telecom"="antenna"](${bbox}););out geom 300;`;
      const endpoints = [
        'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
        'https://overpass-api.de/api/interpreter',
      ];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let elements: any[] = [];
      for (const ep of endpoints) {
        try {
          const r = await fetch(ep, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded',
              'User-Agent': 'MyGeoCenter/1.0',
            },
            body: `data=${encodeURIComponent(ql)}`,
          });
          const ct = r.headers.get('content-type') || '';
          if (!r.ok || !ct.includes('json')) continue;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const d = (await r.json()) as { elements?: any[] };
          if (Array.isArray(d.elements)) {
            elements = d.elements;
            break;
          }
        } catch {
          // next mirror
        }
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let features: any[] = [];
      for (const el of elements) {
        const t = el.tags || {};
        let pLat = typeof el.lat === 'number' ? el.lat : el.center?.lat;
        let pLon = typeof el.lon === 'number' ? el.lon : el.center?.lon;
        if ((typeof pLat !== 'number' || typeof pLon !== 'number') && Array.isArray(el.geometry) && el.geometry.length > 0) {
          pLat = el.geometry.reduce((s: number, g: { lat: number }) => s + g.lat, 0) / el.geometry.length;
          pLon = el.geometry.reduce((s: number, g: { lon: number }) => s + g.lon, 0) / el.geometry.length;
        }
        if (typeof pLat !== 'number' || typeof pLon !== 'number') continue;
        const techParts = [
          t['communication:5g'] === 'yes' ? '5G' : '',
          t['communication:lte'] === 'yes' ? 'LTE/4G' : '',
          t['communication:umts'] === 'yes' ? '3G' : '',
          t['communication:gsm'] === 'yes' ? 'GSM' : '',
          t['communication:mobile_phone'] === 'yes' ? 'Mobile' : '',
        ].filter(Boolean);
        features.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [pLon, pLat] },
          properties: {
            Name: t.name || t.ref || `Cell Tower #${el.id}`,
            Operator: t.operator || t.owner || 'Telecom Carrier',
            Tower_Type: t['tower:type'] || t.man_made || 'Communication Tower',
            Technology: techParts.join(', ') || 'Cellular / RF',
            ...(t.height ? { Height: String(t.height) } : {}),
            Latitude: Number(pLat.toFixed(6)),
            Longitude: Number(pLon.toFixed(6)),
            Source: 'OpenStreetMap Telecom',
          },
        });
      }

      // If in the US and OSM returned few towers, supplement with HIFLD Cellular Towers
      if (features.length < 5 && lat >= 24 && lat <= 50 && lng >= -125 && lng <= -66) {
        try {
          const qs = new URLSearchParams({
            where: '1=1',
            geometry: `${west},${south},${east},${north}`,
            geometryType: 'esriGeometryEnvelope',
            inSR: '4326',
            spatialRel: 'esriSpatialRelIntersects',
            outFields: '*',
            outSR: '4326',
            resultRecordCount: '250',
            f: 'geojson',
          });
          const hr = await fetch(`${HIFLD_CELL_TOWERS_URL}?${qs.toString()}`);
          if (hr.ok) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const hd = (await hr.json()) as { features?: any[] };
            if (Array.isArray(hd.features)) {
              for (const f of hd.features) {
                const p = f.properties || {};
                features.push({
                  ...f,
                  properties: {
                    Name: String(p.CALLSIGN || p.LICENSEE || p.ID || 'US Cell Tower').trim(),
                    Operator: String(p.LICENSEE || p.OWNER || 'US Carrier').trim(),
                    Tower_Type: String(p.STRUC_TYPE || 'Cellular Tower').trim(),
                    Technology: String(p.SERVICE || 'Cellular').trim(),
                    Source: 'US HIFLD Cellular',
                  },
                });
              }
            }
          }
        } catch {
          // ignore HIFLD error
        }
      }

      if (operatorFilter) {
        features = features.filter(
          (f) =>
            String(f.properties?.Operator || '').toLowerCase().includes(operatorFilter) ||
            String(f.properties?.Name || '').toLowerCase().includes(operatorFilter)
        );
      }

      res.json({
        anchor: { label: anchorLabel || `${lat.toFixed(5)}, ${lng.toFixed(5)}`, lat, lng, radiusKm },
        count: features.length,
        towers: { type: 'FeatureCollection', features: features.slice(0, 400) },
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Cell tower lookup failed.',
      });
    }
  });

  // ==================== Real-Time Live AIS Ships (Global AISStream + Digitraffic) ====================

  interface CachedAisShip {
    mmsi: number;
    lat: number;
    lng: number;
    name: string;
    shipType?: number;
    sog: number;
    cog: number;
    heading?: number;
    navStat?: number;
    destination?: string;
    callSign?: string;
    imo?: number;
    draught?: number;
    updatedMs: number;
  }

  const globalAisCache = new Map<number, CachedAisShip>();
  let aisStreamStarted = false;

  function ensureGlobalAisStream() {
    const apiKey = (process.env.AISSTREAM_API_KEY || '').trim();
    if (!apiKey || aisStreamStarted || typeof WebSocket === 'undefined') return;
    aisStreamStarted = true;

    const connect = () => {
      try {
        const ws = new WebSocket('wss://stream.aisstream.io/v0/stream');
        ws.onopen = () => {
          ws.send(
            JSON.stringify({
              APIKey: apiKey,
              BoundingBoxes: [[[-90, -180], [90, 180]]],
              FilterMessageTypes: ['PositionReport', 'ShipStaticData'],
            })
          );
        };
        ws.onmessage = (ev) => {
          try {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const msg = JSON.parse(String(ev.data)) as any;
            const meta = msg.MetaData || {};
            const mmsi = Number(meta.MMSI || 0);
            if (!mmsi) return;
            const prev = globalAisCache.get(mmsi);
            if (msg.MessageType === 'PositionReport' && msg.Message?.PositionReport) {
              const pr = msg.Message.PositionReport;
              const lat = Number(pr.Latitude ?? meta.latitude);
              const lng = Number(pr.Longitude ?? meta.longitude);
              if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return;
              globalAisCache.set(mmsi, {
                mmsi,
                lat,
                lng,
                name: String(meta.ShipName || prev?.name || `MMSI ${mmsi}`).trim(),
                shipType: prev?.shipType,
                sog: Number(pr.Sog ?? 0),
                cog: Number(pr.Cog ?? 0),
                heading: typeof pr.TrueHeading === 'number' && pr.TrueHeading < 360 ? pr.TrueHeading : prev?.heading,
                navStat: typeof pr.NavigationalStatus === 'number' ? pr.NavigationalStatus : prev?.navStat,
                destination: prev?.destination,
                callSign: prev?.callSign,
                imo: prev?.imo,
                draught: prev?.draught,
                updatedMs: Date.now(),
              });
            } else if (msg.MessageType === 'ShipStaticData' && msg.Message?.ShipStaticData && prev) {
              const sd = msg.Message.ShipStaticData;
              prev.name = String(sd.Name || meta.ShipName || prev.name).trim();
              if (sd.Type) prev.shipType = Number(sd.Type);
              if (sd.Destination) prev.destination = String(sd.Destination).trim();
              if (sd.CallSign) prev.callSign = String(sd.CallSign).trim();
              if (sd.ImoNumber) prev.imo = Number(sd.ImoNumber);
              if (sd.MaximumStaticDraught) prev.draught = Number(sd.MaximumStaticDraught);
              prev.updatedMs = Date.now();
            }
            // Keep cache bounded & fresh
            if (globalAisCache.size > 4000) {
              const cutoff = Date.now() - 15 * 60 * 1000;
              for (const [k, v] of globalAisCache.entries()) {
                if (v.updatedMs < cutoff) globalAisCache.delete(k);
              }
            }
          } catch {
            // ignore malformed frame
          }
        };
        ws.onclose = () => {
          setTimeout(connect, 10000);
        };
        ws.onerror = () => {
          try {
            ws.close();
          } catch {
            // ignore
          }
        };
      } catch {
        setTimeout(connect, 15000);
      }
    };
    connect();
  }

  function decodeAisShipType(code?: number): string {
    if (!code) return 'Vessel';
    if (code >= 70 && code <= 79) return 'Cargo';
    if (code >= 80 && code <= 89) return 'Tanker';
    if (code >= 60 && code <= 69) return 'Passenger / Ferry';
    if (code === 30) return 'Fishing';
    if (code === 31 || code === 32 || code === 52) return 'Tug / Towing';
    if (code >= 40 && code <= 49) return 'High Speed Craft';
    if (code === 36 || code === 37) return 'Sailing / Pleasure';
    if (code === 50) return 'Pilot Vessel';
    if (code === 51) return 'Search & Rescue';
    if (code === 35) return 'Military';
    return `Vessel (Type ${code})`;
  }

  function decodeAisNavStat(code?: number): string {
    switch (code) {
      case 0: return 'Under way (engine)';
      case 1: return 'At anchor';
      case 2: return 'Not under command';
      case 3: return 'Restricted maneuverability';
      case 5: return 'Moored';
      case 7: return 'Engaged in fishing';
      case 8: return 'Under way (sailing)';
      default: return 'Active AIS';
    }
  }

  app.get('/api/v1/marine/ships', async (req, res) => {
    try {
      ensureGlobalAisStream();
      const lat = Number(req.query.lat);
      const lng = Number(req.query.lng);
      const radiusKm = Number(req.query.radiusKm || 0);
      const searchFilter = String(req.query.q || '').trim().toLowerCase();
      const shipTypeFilter = String(req.query.shipType || '').trim().toLowerCase();

      const hasGlobalKey = Boolean((process.env.AISSTREAM_API_KEY || '').trim());
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let ships: any[] = [];
      let totalLive = 0;

      // 1. Worldwide live ships from AISStream.io (if AISSTREAM_API_KEY is set in .env)
      if (globalAisCache.size > 0) {
        const cutoff = Date.now() - 20 * 60 * 1000;
        for (const v of globalAisCache.values()) {
          if (v.updatedMs < cutoff) continue;
          ships.push({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [v.lng, v.lat] },
            properties: {
              Name: v.name || `MMSI ${v.mmsi}`,
              MMSI: String(v.mmsi),
              Ship_Type: decodeAisShipType(v.shipType),
              Speed_kn: Number(v.sog.toFixed(1)),
              Course_deg: Number(v.cog.toFixed(1)),
              Heading_deg: v.heading !== undefined ? v.heading : '—',
              Nav_Status: decodeAisNavStat(v.navStat),
              ...(v.destination ? { Destination: v.destination } : {}),
              ...(v.callSign ? { Call_Sign: v.callSign } : {}),
              ...(v.imo ? { IMO: String(v.imo) } : {}),
              ...(v.draught ? { Draught_m: Number(v.draught.toFixed(1)) } : {}),
              Updated: new Date(v.updatedMs).toISOString().replace('T', ' ').slice(0, 19) + ' UTC',
              Longitude: Number(v.lng.toFixed(5)),
              Latitude: Number(v.lat.toFixed(5)),
              Source: 'Global Live AIS',
            },
          });
        }
        totalLive += ships.length;
      }

      // 2. Free public Digitraffic Marine AIS (Baltic / Northern Europe — always available with zero key)
      if (ships.length < 150) {
        const fromMs = Date.now() - 15 * 60 * 1000;
        const headers = {
          'Accept-Encoding': 'gzip',
          'Digitraffic-User': 'MyGeoCenter/1.0',
        };
        const [locResp, metaResp] = await Promise.all([
          fetch(`https://meri.digitraffic.fi/api/ais/v1/locations?from=${fromMs}`, { headers }).catch(() => null),
          fetch('https://meri.digitraffic.fi/api/ais/v1/vessels', { headers }).catch(() => null),
        ]);

        if (locResp && locResp.ok) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const locData = (await locResp.json()) as { features?: any[] };
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const metaList = metaResp && metaResp.ok ? ((await metaResp.json()) as any[]) : [];
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const metaByMmsi = new Map<number, any>();
          if (Array.isArray(metaList)) {
            for (const v of metaList) {
              if (v?.mmsi) metaByMmsi.set(Number(v.mmsi), v);
            }
          }

          const rawFeatures = Array.isArray(locData.features) ? locData.features : [];
          totalLive += rawFeatures.length;
          const seenMmsi = new Set(ships.map((s) => s.properties.MMSI));
          for (const f of rawFeatures) {
            const p = f.properties || {};
            const mmsi = Number(f.mmsi || p.mmsi || 0);
            if (!mmsi || seenMmsi.has(String(mmsi))) continue;
            const meta = metaByMmsi.get(mmsi) || {};
            const coords = f.geometry?.coordinates || [0, 0];
            const shipType = decodeAisShipType(meta.shipType);
            const updatedIso = p.timestampExternal
              ? new Date(Number(p.timestampExternal)).toISOString().replace('T', ' ').slice(0, 19) + ' UTC'
              : 'Live';
            ships.push({
              type: 'Feature',
              geometry: f.geometry,
              properties: {
                Name: String(meta.name || `MMSI ${mmsi}`).trim(),
                MMSI: String(mmsi),
                Ship_Type: shipType,
                Speed_kn: typeof p.sog === 'number' ? Number(p.sog.toFixed(1)) : 0,
                Course_deg: typeof p.cog === 'number' ? Number(p.cog.toFixed(1)) : 0,
                Heading_deg: typeof p.heading === 'number' && p.heading < 360 ? p.heading : '—',
                Nav_Status: decodeAisNavStat(p.navStat),
                ...(meta.destination ? { Destination: String(meta.destination).trim() } : {}),
                ...(meta.callSign ? { Call_Sign: String(meta.callSign).trim() } : {}),
                ...(meta.imo ? { IMO: String(meta.imo) } : {}),
                ...(meta.draught ? { Draught_m: Number((meta.draught / 10).toFixed(1)) } : {}),
                Updated: updatedIso,
                Longitude: Number(Number(coords[0]).toFixed(5)),
                Latitude: Number(Number(coords[1]).toFixed(5)),
                Source: 'Live Marine AIS (Baltic)',
              },
            });
          }
        }
      }

      // Optional spatial filter if radiusKm > 0 and lat/lng are provided
      if (radiusKm > 0 && Number.isFinite(lat) && Number.isFinite(lng)) {
        const dLat = radiusKm / 111.32;
        const dLng = radiusKm / (111.32 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
        const inBox = ships.filter((s) => {
          const [sLng, sLat] = s.geometry?.coordinates || [0, 0];
          return sLat >= lat - dLat && sLat <= lat + dLat && sLng >= lng - dLng && sLng <= lng + dLng;
        });
        if (inBox.length > 0) ships = inBox;
      }

      if (searchFilter) {
        ships = ships.filter(
          (s) =>
            String(s.properties?.Name || '').toLowerCase().includes(searchFilter) ||
            String(s.properties?.MMSI || '').includes(searchFilter) ||
            String(s.properties?.Destination || '').toLowerCase().includes(searchFilter)
        );
      }
      if (shipTypeFilter) {
        ships = ships.filter((s) =>
          String(s.properties?.Ship_Type || '').toLowerCase().includes(shipTypeFilter)
        );
      }

      const capped = ships.slice(0, 400);
      res.json({
        updatedAt: new Date().toISOString(),
        coverage: hasGlobalKey && globalAisCache.size > 0 ? 'global' : 'baltic',
        totalLive,
        count: capped.length,
        ships: { type: 'FeatureCollection', features: capped },
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Live ship AIS lookup failed.',
      });
    }
  });

  // ==================== Native Reserves (First Nations) & Crown Land Search ====================

  const NRCAN_RESERVES_URL =
    'https://proxyinternet.nrcan-rncan.gc.ca/arcgis/rest/services/CLSS-SATC/CLSS_Administrative_Boundaries/MapServer/0/query';
  const NRCAN_PARKS_URL =
    'https://proxyinternet.nrcan-rncan.gc.ca/arcgis/rest/services/CLSS-SATC/CLSS_Administrative_Boundaries/MapServer/1/query';
  const AB_CROWN_RES_URL =
    'https://geospatial.alberta.ca/titan/rest/services/cadastre/crownland_reservation/MapServer/1/query';
  const AB_PUBLIC_REC_URL =
    'https://geospatial.alberta.ca/titan/rest/services/base/land_use_management_10tm_nad83_aep/MapServer/22/query';
  const AB_PLUZ_URL =
    'https://geospatial.alberta.ca/titan/rest/services/base/land_use_management_10tm_nad83_aep/MapServer/1/query';

  // XYZ -> ArcGIS MapServer /export tile proxy for Alberta Crown Land & Public Land Use Zones (since WMS is disabled on geospatial.alberta.ca)
  function tileToMercatorBbox(z: number, x: number, y: number): string {
    const originShift = 20037508.342789244;
    const res = (2 * originShift) / Math.pow(2, z);
    const xmin = -originShift + x * res;
    const xmax = -originShift + (x + 1) * res;
    const ymax = originShift - y * res;
    const ymin = originShift - (y + 1) * res;
    return `${xmin},${ymin},${xmax},${ymax}`;
  }

  app.get('/api/v1/tiles/ab-crown/:z/:x/:y.png', async (req, res) => {
    const z = Number(req.params.z);
    const x = Number(req.params.x);
    const y = Number(req.params.y);
    if (!Number.isFinite(z) || !Number.isFinite(x) || !Number.isFinite(y)) {
      res.status(400).end();
      return;
    }
    const bbox = tileToMercatorBbox(z, x, y);
    const url =
      `https://geospatial.alberta.ca/titan/rest/services/cadastre/crownland_reservation/MapServer/export` +
      `?bbox=${encodeURIComponent(bbox)}&bboxSR=3857&imageSR=3857&size=256,256&layers=show:1&transparent=true&format=png32&f=image`;
    try {
      const r = await fetch(url);
      if (!r.ok) {
        res.status(204).end();
        return;
      }
      const buf = Buffer.from(await r.arrayBuffer());
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(buf);
    } catch {
      res.status(204).end();
    }
  });

  app.get('/api/v1/tiles/ab-public-land/:z/:x/:y.png', async (req, res) => {
    const z = Number(req.params.z);
    const x = Number(req.params.x);
    const y = Number(req.params.y);
    if (!Number.isFinite(z) || !Number.isFinite(x) || !Number.isFinite(y)) {
      res.status(400).end();
      return;
    }
    const bbox = tileToMercatorBbox(z, x, y);
    const url =
      `https://geospatial.alberta.ca/titan/rest/services/base/land_use_management_10tm_nad83_aep/MapServer/export` +
      `?bbox=${encodeURIComponent(bbox)}&bboxSR=3857&imageSR=3857&size=256,256&layers=show:1,3,22&transparent=true&format=png32&f=image`;
    try {
      const r = await fetch(url);
      if (!r.ok) {
        res.status(204).end();
        return;
      }
      const buf = Buffer.from(await r.arrayBuffer());
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(buf);
    } catch {
      res.status(204).end();
    }
  });

  app.get('/api/v1/tiles/ab-freehold/:z/:x/:y.png', async (req, res) => {
    const z = Number(req.params.z);
    const x = Number(req.params.x);
    const y = Number(req.params.y);
    if (!Number.isFinite(z) || !Number.isFinite(x) || !Number.isFinite(y)) {
      res.status(400).end();
      return;
    }
    const bbox = tileToMercatorBbox(z, x, y);
    const url =
      `https://geospatial.alberta.ca/titan/rest/services/energy/non_crown_mineral_ownership/MapServer/export` +
      `?bbox=${encodeURIComponent(bbox)}&bboxSR=3857&imageSR=3857&size=256,256&layers=show:0,1&transparent=true&format=png32&f=image`;
    try {
      const r = await fetch(url);
      if (!r.ok) {
        res.status(204).end();
        return;
      }
      const buf = Buffer.from(await r.arrayBuffer());
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(buf);
    } catch {
      res.status(204).end();
    }
  });

  app.get('/api/v1/tiles/noaa-snow/:z/:x/:y.png', async (req, res) => {
    const z = Number(req.params.z);
    const x = Number(req.params.x);
    const y = Number(req.params.y);
    if (!Number.isFinite(z) || !Number.isFinite(x) || !Number.isFinite(y)) {
      res.status(400).end();
      return;
    }
    const bbox = tileToMercatorBbox(z, x, y);
    const url =
      `https://mapservices.weather.noaa.gov/raster/rest/services/snow/NOHRSC_Snow_Analysis/MapServer/export` +
      `?bbox=${encodeURIComponent(bbox)}&bboxSR=3857&imageSR=3857&size=256,256&layers=show:3&transparent=true&format=png32&f=image`;
    try {
      const r = await fetch(url);
      if (!r.ok) {
        res.status(204).end();
        return;
      }
      const buf = Buffer.from(await r.arrayBuffer());
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=1800');
      res.send(buf);
    } catch {
      res.status(204).end();
    }
  });

  const snowDepthCache = new Map<string, { ts: number; data: Record<string, unknown> }>();

  app.get('/api/v1/weather/snow-depth', async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: 'Valid lat and lng are required.' });
      return;
    }

    const cacheKey = `${lat.toFixed(2)},${lng.toFixed(2)}`;
    const cached = snowDepthCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < 10 * 60 * 1000) {
      res.json(cached.data);
      return;
    }

    const d = 0.04;
    const bbox = `${(lat - d).toFixed(4)},${(lng - d).toFixed(4)},${(lat + d).toFixed(4)},${(lng + d).toFixed(4)}`;
    const url =
      `https://geo.weather.gc.ca/geomet?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetFeatureInfo` +
      `&LAYERS=HRDPS.CONTINENTAL_SD&QUERY_LAYERS=HRDPS.CONTINENTAL_SD&INFO_FORMAT=application/json` +
      `&I=50&J=50&WIDTH=101&HEIGHT=101&CRS=EPSG:4326&BBOX=${encodeURIComponent(bbox)}`;

    try {
      const r = await fetch(url);
      if (!r.ok) {
        res.json({ available: false, lat, lng });
        return;
      }
      const json = (await r.json()) as {
        features?: { properties?: { value?: number | null; class?: string; time?: string } }[];
      };
      const props = json.features?.[0]?.properties;
      const valM = typeof props?.value === 'number' && Number.isFinite(props.value) ? Math.max(0, props.value) : null;
      const payload =
        valM !== null
          ? {
              available: true,
              lat,
              lng,
              depthM: Number(valM.toFixed(3)),
              depthCm: Number((valM * 100).toFixed(1)),
              depthIn: Number((valM * 39.3701).toFixed(1)),
              band: props?.class || '',
              updated: props?.time || '',
              source: 'ECCC HRDPS 2.5 km',
            }
          : { available: false, lat, lng };

      if (snowDepthCache.size > 400) snowDepthCache.clear();
      snowDepthCache.set(cacheKey, { ts: Date.now(), data: payload });
      res.json(payload);
    } catch {
      res.json({ available: false, lat, lng });
    }
  });

  // ==================== Windy-Style Live Weather, Wind, Radar & Storm Alerts ====================

  const weatherGridCache = new Map<string, { ts: number; data: unknown }>();
  const weatherPointCache = new Map<string, { ts: number; data: unknown }>();
  let radarMetaCache: { ts: number; data: unknown } | null = null;
  let stormAlertsCache: { ts: number; data: unknown } | null = null;

  function wmoWeatherLabel(code: number): string {
    if (code === 0) return 'Clear';
    if (code <= 3) return code === 1 ? 'Mainly Clear' : code === 2 ? 'Partly Cloudy' : 'Overcast';
    if (code === 45 || code === 48) return 'Fog';
    if (code >= 51 && code <= 57) return 'Drizzle';
    if (code >= 61 && code <= 67) return code >= 66 ? 'Freezing Rain' : 'Rain';
    if (code >= 71 && code <= 77) return 'Snow';
    if (code >= 80 && code <= 82) return 'Rain Showers';
    if (code === 85 || code === 86) return 'Snow Showers';
    if (code === 95) return 'Thunderstorm';
    if (code === 96 || code === 99) return 'Severe Thunderstorm / Hail';
    return 'Fair';
  }

  function degToCompass(deg: number): string {
    const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
    return dirs[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
  }

  // Batch 5x4 live wind & weather grid across visible map bounds (Open-Meteo, free, global)
  app.get('/api/v1/weather/wind-grid', async (req, res) => {
    const south = Math.max(-80, Math.min(80, Number(req.query.south)));
    const north = Math.max(-80, Math.min(80, Number(req.query.north)));
    const west = Math.max(-180, Math.min(180, Number(req.query.west)));
    const east = Math.max(-180, Math.min(180, Number(req.query.east)));
    if (![south, north, west, east].every(Number.isFinite) || north <= south || east <= west) {
      res.status(400).json({ error: 'Valid south, west, north, east bounds required.' });
      return;
    }

    const cacheKey = `${south.toFixed(1)},${west.toFixed(1)},${north.toFixed(1)},${east.toFixed(1)}`;
    const cached = weatherGridCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < 5 * 60 * 1000) {
      res.json(cached.data);
      return;
    }

    const rows = 4;
    const cols = 5;
    const lats: string[] = [];
    const lngs: string[] = [];
    for (let r = 0; r < rows; r++) {
      const lat = south + ((north - south) * r) / (rows - 1);
      for (let c = 0; c < cols; c++) {
        const lng = west + ((east - west) * c) / (cols - 1);
        lats.push(lat.toFixed(3));
        lngs.push(lng.toFixed(3));
      }
    }

    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${lats.join(',')}&longitude=${lngs.join(',')}` +
      `&current=temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation,weather_code,surface_pressure,cloud_cover` +
      `&wind_speed_unit=kmh&timezone=UTC`;

    try {
      const r = await fetch(url);
      if (!r.ok) {
        res.status(502).json({ error: 'Weather wind grid temporarily unavailable.' });
        return;
      }
      const raw = (await r.json()) as
        | {
            latitude: number;
            longitude: number;
            current?: {
              temperature_2m?: number;
              wind_speed_10m?: number;
              wind_direction_10m?: number;
              wind_gusts_10m?: number;
              precipitation?: number;
              weather_code?: number;
              surface_pressure?: number;
              cloud_cover?: number;
              time?: string;
            };
          }[]
        | { current?: Record<string, number> };

      const list = Array.isArray(raw) ? raw : [];
      const points = list.map((item, idx) => {
        const cur = item.current || {};
        const speedKmh = Number(cur.wind_speed_10m ?? 0);
        const dirFromDeg = Number(cur.wind_direction_10m ?? 0);
        // Meteorological wind_direction is where wind comes FROM; flow vector points TO (dir + 180)
        const flowRad = ((dirFromDeg + 180) * Math.PI) / 180;
        const u = speedKmh * Math.sin(flowRad); // east component (km/h)
        const v = speedKmh * Math.cos(flowRad); // north component (km/h)
        return {
          lat: Number(lats[idx]),
          lng: Number(lngs[idx]),
          u: Number(u.toFixed(2)),
          v: Number(v.toFixed(2)),
          speedKmh: Number(speedKmh.toFixed(1)),
          gustsKmh: Number((cur.wind_gusts_10m ?? speedKmh).toFixed(1)),
          dirDeg: Math.round(dirFromDeg),
          compass: degToCompass(dirFromDeg),
          tempC: Number((cur.temperature_2m ?? 0).toFixed(1)),
          precipMm: Number((cur.precipitation ?? 0).toFixed(2)),
          pressureHpa: Math.round(cur.surface_pressure ?? 1013),
          cloudPct: Math.round(cur.cloud_cover ?? 0),
          condition: wmoWeatherLabel(Number(cur.weather_code ?? 0)),
        };
      });

      const payload = {
        rows,
        cols,
        bounds: { south, west, north, east },
        points,
        updatedAt: new Date().toISOString(),
      };
      if (weatherGridCache.size > 120) weatherGridCache.clear();
      weatherGridCache.set(cacheKey, { ts: Date.now(), data: payload });
      res.json(payload);
    } catch {
      res.status(502).json({ error: 'Failed to load live wind grid.' });
    }
  });

  // Live point weather inspector (hover / tap)
  app.get('/api/v1/weather/point', async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: 'Valid lat and lng required.' });
      return;
    }
    const cacheKey = `${lat.toFixed(2)},${lng.toFixed(2)}`;
    const cached = weatherPointCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < 5 * 60 * 1000) {
      res.json(cached.data);
      return;
    }

    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}` +
      `&current=temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation,weather_code,surface_pressure,cloud_cover` +
      `&wind_speed_unit=kmh&timezone=UTC`;

    try {
      const r = await fetch(url);
      if (!r.ok) {
        res.json({ available: false });
        return;
      }
      const json = (await r.json()) as {
        current?: {
          temperature_2m?: number;
          wind_speed_10m?: number;
          wind_direction_10m?: number;
          wind_gusts_10m?: number;
          precipitation?: number;
          weather_code?: number;
          surface_pressure?: number;
          cloud_cover?: number;
        };
      };
      const cur = json.current;
      if (!cur) {
        res.json({ available: false });
        return;
      }
      const speedKmh = Number((cur.wind_speed_10m ?? 0).toFixed(1));
      const speedKt = Number((speedKmh * 0.539957).toFixed(1));
      const gustsKmh = Number((cur.wind_gusts_10m ?? speedKmh).toFixed(1));
      const dirDeg = Math.round(cur.wind_direction_10m ?? 0);
      const tempC = Number((cur.temperature_2m ?? 0).toFixed(1));
      const tempF = Number(((tempC * 9) / 5 + 32).toFixed(1));
      const payload = {
        available: true,
        lat,
        lng,
        tempC,
        tempF,
        speedKmh,
        speedKt,
        gustsKmh,
        dirDeg,
        compass: degToCompass(dirDeg),
        precipMm: Number((cur.precipitation ?? 0).toFixed(2)),
        pressureHpa: Math.round(cur.surface_pressure ?? 1013),
        cloudPct: Math.round(cur.cloud_cover ?? 0),
        condition: wmoWeatherLabel(Number(cur.weather_code ?? 0)),
      };
      if (weatherPointCache.size > 400) weatherPointCache.clear();
      weatherPointCache.set(cacheKey, { ts: Date.now(), data: payload });
      res.json(payload);
    } catch {
      res.json({ available: false });
    }
  });

  // Global RainViewer Live Radar Metadata (returns latest live radar tile URL)
  app.get('/api/v1/weather/radar-meta', async (_req, res) => {
    if (radarMetaCache && Date.now() - radarMetaCache.ts < 5 * 60 * 1000) {
      res.json(radarMetaCache.data);
      return;
    }
    try {
      const r = await fetch('https://api.rainviewer.com/public/weather-maps.json');
      if (!r.ok) {
        res.status(502).json({ error: 'Radar metadata unavailable.' });
        return;
      }
      const json = (await r.json()) as {
        host?: string;
        radar?: { past?: { path: string; time: number }[] };
      };
      const past = json.radar?.past || [];
      const latest = past[past.length - 1];
      const host = json.host || 'https://tilecache.rainviewer.com';
      const tileUrl = latest ? `${host}${latest.path}/256/{z}/{x}/{y}/6/1_1.png` : null;
      const payload = {
        tileUrl,
        time: latest?.time ? new Date(latest.time * 1000).toISOString() : null,
      };
      radarMetaCache = { ts: Date.now(), data: payload };
      res.json(payload);
    } catch {
      res.status(502).json({ error: 'Failed to load radar metadata.' });
    }
  });

  // Active Severe Storm & Weather Warnings GeoJSON (NOAA/NWS)
  app.get('/api/v1/weather/alerts', async (_req, res) => {
    if (stormAlertsCache && Date.now() - stormAlertsCache.ts < 5 * 60 * 1000) {
      res.json(stormAlertsCache.data);
      return;
    }
    try {
      const r = await fetch(
        'https://api.weather.gov/alerts/active?status=actual&message_type=alert',
        { headers: { 'User-Agent': 'MyGeoCenter/1.0 (geospatial weather viewer)' } }
      );
      if (!r.ok) {
        res.json({ type: 'FeatureCollection', features: [], count: 0 });
        return;
      }
      const raw = (await r.json()) as {
        features?: {
          geometry?: { type: string; coordinates: unknown } | null;
          properties?: {
            event?: string;
            severity?: string;
            urgency?: string;
            headline?: string;
            areaDesc?: string;
            expires?: string;
            description?: string;
          };
        }[];
      };
      const features = (raw.features || [])
        .filter((f) => f.geometry && (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon'))
        .slice(0, 120)
        .map((f) => ({
          type: 'Feature',
          geometry: f.geometry,
          properties: {
            Event: f.properties?.event || 'Weather Alert',
            Severity: f.properties?.severity || 'Moderate',
            Urgency: f.properties?.urgency || '',
            Headline: f.properties?.headline || '',
            Area: f.properties?.areaDesc || '',
            Expires: f.properties?.expires || '',
          },
        }));
      const payload = {
        type: 'FeatureCollection',
        features,
        count: features.length,
        updatedAt: new Date().toISOString(),
      };
      stormAlertsCache = { ts: Date.now(), data: payload };
      res.json(payload);
    } catch {
      res.json({ type: 'FeatureCollection', features: [], count: 0 });
    }
  });

  // Live Wildfires & Satellite Thermal Hotspots (NASA VIIRS + EONET + NIFC)
  const wildfireCache = new Map<string, { ts: number; data: unknown }>();

  app.get('/api/v1/weather/wildfires', async (req, res) => {
    const south = Number(req.query.south);
    const north = Number(req.query.north);
    const west = Number(req.query.west);
    const east = Number(req.query.east);
    const hasBbox =
      [south, north, west, east].every(Number.isFinite) && north > south && east > west;
    const cacheKey = hasBbox
      ? `${south.toFixed(1)},${west.toFixed(1)},${north.toFixed(1)},${east.toFixed(1)}`
      : 'global';
    const cached = wildfireCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < 5 * 60 * 1000) {
      res.json(cached.data);
      return;
    }

    const geomParams = hasBbox
      ? `&geometry=${encodeURIComponent(`${west},${south},${east},${north}`)}&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects`
      : '';

    const viirsUrl =
      `https://services9.arcgis.com/RHVPKKiFTONKtxq3/arcgis/rest/services/Satellite_VIIRS_Thermal_Hotspots_and_Fire_Activity/FeatureServer/0/query` +
      `?where=1=1&outFields=BRIGHT_TI4,CONFIDENCE,FRP,ACQ_DATE,ACQ_TIME,DAYNIGHT&f=geojson&resultRecordCount=250${geomParams}`;
    const nifcUrl =
      `https://services9.arcgis.com/RHVPKKiFTONKtxq3/arcgis/rest/services/USA_Wildfires_v1/FeatureServer/0/query` +
      `?where=1=1&outFields=IncidentName,DailyAcres,PercentContained,POOCounty,POOState,FireDiscoveryDateTime&f=geojson&resultRecordCount=120${geomParams}`;
    const eonetUrl = 'https://eonet.gsfc.nasa.gov/api/v3/events?category=wildfires&status=open&limit=120';

    const features: { type: 'Feature'; geometry: unknown; properties: Record<string, unknown> }[] = [];

    const [viirsRes, nifcRes, eonetRes] = await Promise.allSettled([
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      fetch(viirsUrl).then((r) => (r.ok ? (r.json() as Promise<any>) : null)),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      fetch(nifcUrl).then((r) => (r.ok ? (r.json() as Promise<any>) : null)),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      fetch(eonetUrl).then((r) => (r.ok ? (r.json() as Promise<any>) : null)),
    ]);

    if (viirsRes.status === 'fulfilled' && viirsRes.value?.features) {
      for (const f of viirsRes.value.features) {
        if (!f.geometry) continue;
        const p = f.properties || {};
        features.push({
          type: 'Feature',
          geometry: f.geometry,
          properties: {
            Name: 'VIIRS Satellite Hotspot',
            Type: 'Thermal Hotspot',
            Fire_Power_MW: p.FRP ?? '—',
            Confidence: p.CONFIDENCE ?? 'Nominal',
            Detected: p.ACQ_DATE ? new Date(p.ACQ_DATE).toISOString().slice(0, 10) : 'Live',
            Source: 'NASA VIIRS 375m',
          },
        });
      }
    }

    if (nifcRes.status === 'fulfilled' && nifcRes.value?.features) {
      for (const f of nifcRes.value.features) {
        if (!f.geometry) continue;
        const p = f.properties || {};
        features.push({
          type: 'Feature',
          geometry: f.geometry,
          properties: {
            Name: p.IncidentName || 'Active Wildfire',
            Type: 'Active Wildfire',
            Acres: p.DailyAcres ?? '—',
            Contained_Pct: p.PercentContained !== undefined && p.PercentContained !== null ? `${p.PercentContained}%` : '—',
            Region: [p.POOCounty, p.POOState].filter(Boolean).join(', ') || 'North America',
            Source: 'NIFC Active Fires',
          },
        });
      }
    }

    if (eonetRes.status === 'fulfilled' && Array.isArray(eonetRes.value?.events)) {
      for (const ev of eonetRes.value.events) {
        const g = Array.isArray(ev.geometry) ? ev.geometry[ev.geometry.length - 1] : null;
        if (!g?.coordinates || g.coordinates.length < 2) continue;
        const [lng, lat] = g.coordinates;
        if (hasBbox && (lat < south || lat > north || lng < west || lng > east)) continue;
        features.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [lng, lat] },
          properties: {
            Name: ev.title || 'Active Wildfire',
            Type: 'Named Wildfire',
            Detected: g.date ? String(g.date).slice(0, 10) : 'Active',
            Source: 'NASA EONET Global',
          },
        });
      }
    }

    const payload = {
      type: 'FeatureCollection',
      features,
      count: features.length,
      updatedAt: new Date().toISOString(),
    };
    if (wildfireCache.size > 60) wildfireCache.clear();
    wildfireCache.set(cacheKey, { ts: Date.now(), data: payload });
    res.json(payload);
  });

  // Live Road Conditions & Highway Cameras (Alberta 511, DriveBC, SK Highway Hotline)
  let roadsCache: { ts: number; data: unknown } | null = null;

  app.get('/api/v1/roads/conditions', async (_req, res) => {
    if (roadsCache && Date.now() - roadsCache.ts < 5 * 60 * 1000) {
      res.json(roadsCache.data);
      return;
    }

    const cameraFeatures: { type: 'Feature'; geometry: unknown; properties: Record<string, unknown> }[] = [];
    const eventFeatures: { type: 'Feature'; geometry: unknown; properties: Record<string, unknown> }[] = [];

    const browserHeaders = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Accept: 'application/json, text/plain, */*',
    };

    const [abCams, abInc, skCams, bcEvents, bcCams, calgaryCams] = await Promise.allSettled([
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      fetch('https://511.alberta.ca/map/mapIcons/Cameras', {
        headers: { ...browserHeaders, Referer: 'https://511.alberta.ca/' },
      }).then((r) => (r.ok ? (r.json() as Promise<any>) : null)),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      fetch('https://511.alberta.ca/map/mapIcons/Incidents', {
        headers: { ...browserHeaders, Referer: 'https://511.alberta.ca/' },
      }).then((r) => (r.ok ? (r.json() as Promise<any>) : null)),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      fetch('https://hotline.gov.sk.ca/map/mapIcons/Cameras', {
        headers: { ...browserHeaders, Referer: 'https://hotline.gov.sk.ca/' },
      }).then((r) => (r.ok ? (r.json() as Promise<any>) : null)),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      fetch('https://api.open511.gov.bc.ca/events?status=ACTIVE&limit=120', {
        headers: browserHeaders,
      }).then((r) => (r.ok ? (r.json() as Promise<any>) : null)),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      fetch('https://www.drivebc.ca/api/webcams/', {
        headers: browserHeaders,
      }).then((r) => (r.ok ? (r.json() as Promise<any>) : null)),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      fetch('https://data.calgary.ca/resource/k7p9-kppz.json?$limit=250', {
        headers: browserHeaders,
      }).then((r) => (r.ok ? (r.json() as Promise<any>) : null)),
    ]);

    if (calgaryCams.status === 'fulfilled' && Array.isArray(calgaryCams.value)) {
      for (const cam of calgaryCams.value) {
        const coords = cam.point?.coordinates;
        const imgUrl = cam.camera_url?.url;
        if (!Array.isArray(coords) || coords.length < 2 || !imgUrl) continue;
        cameraFeatures.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [Number(coords[0]), Number(coords[1])] },
          properties: {
            Name: cam.camera_location || cam.camera_url?.description || 'Calgary Traffic Camera',
            Province: 'Alberta (Calgary)',
            Quadrant: cam.quadrant || '',
            Type: 'Traffic Camera',
            Live_Camera: String(imgUrl),
            Source: 'City of Calgary Open Data',
          },
        });
      }
    }

    if (bcCams.status === 'fulfilled' && Array.isArray(bcCams.value)) {
      for (const cam of bcCams.value.slice(0, 350)) {
        const coords = cam.location?.coordinates;
        const rel = cam.links?.imageDisplay;
        if (!Array.isArray(coords) || coords.length < 2 || !rel) continue;
        const fullUrl = String(rel).startsWith('http') ? String(rel) : `https://www.drivebc.ca${rel}`;
        cameraFeatures.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [Number(coords[0]), Number(coords[1])] },
          properties: {
            Name: cam.name || `DriveBC Cam #${cam.id}`,
            Province: 'British Columbia',
            Highway: cam.highway_description || cam.highway || '',
            Caption: String(cam.caption || '').slice(0, 180),
            Type: 'Highway Camera',
            Live_Camera: fullUrl,
            Source: 'DriveBC Webcams',
          },
        });
      }
    }

    if (abCams.status === 'fulfilled' && Array.isArray(abCams.value?.item2)) {
      for (const item of abCams.value.item2) {
        if (!Array.isArray(item.location) || item.location.length < 2) continue;
        const [lat, lng] = item.location;
        cameraFeatures.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [Number(lng), Number(lat)] },
          properties: {
            Name: item.title || `Alberta 511 Camera #${item.itemId}`,
            Province: 'Alberta',
            Type: 'Highway Camera',
            Live_Camera: `https://511.alberta.ca/map/Cctv/${item.itemId}`,
            Source: 'Alberta 511',
          },
        });
      }
    }

    if (abInc.status === 'fulfilled' && Array.isArray(abInc.value?.item2)) {
      for (const item of abInc.value.item2) {
        if (!Array.isArray(item.location) || item.location.length < 2) continue;
        const [lat, lng] = item.location;
        eventFeatures.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [Number(lng), Number(lat)] },
          properties: {
            Name: item.title || `Alberta 511 Road Incident #${item.itemId}`,
            Province: 'Alberta',
            Type: 'Road Incident',
            Details: `https://511.alberta.ca/map/Incidents/${item.itemId}`,
            Source: 'Alberta 511',
          },
        });
      }
    }

    if (skCams.status === 'fulfilled' && Array.isArray(skCams.value?.item2)) {
      for (const item of skCams.value.item2) {
        if (!Array.isArray(item.location) || item.location.length < 2) continue;
        const [lat, lng] = item.location;
        cameraFeatures.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [Number(lng), Number(lat)] },
          properties: {
            Name: item.title || `SK Highway Camera #${item.itemId}`,
            Province: 'Saskatchewan',
            Type: 'Highway Camera',
            Live_Camera: `https://hotline.gov.sk.ca/map/Cctv/${item.itemId}`,
            Source: 'SK Highway Hotline',
          },
        });
      }
    }

    if (bcEvents.status === 'fulfilled' && Array.isArray(bcEvents.value?.events)) {
      for (const ev of bcEvents.value.events) {
        const g = ev.geography;
        if (!g?.coordinates) continue;
        eventFeatures.push({
          type: 'Feature',
          geometry: g,
          properties: {
            Name: ev.headline || ev.event_type || 'DriveBC Event',
            Province: 'British Columbia',
            Type: ev.event_type || 'Road Condition',
            Severity: ev.severity || 'Moderate',
            Road: ev.roads?.[0]?.name || 'BC Highway',
            Description: String(ev.description || '').slice(0, 220),
            Updated: ev.updated ? String(ev.updated).slice(0, 16).replace('T', ' ') : '',
            Source: 'DriveBC Open511',
          },
        });
      }
    }

    const payload = {
      cameras: { type: 'FeatureCollection', features: cameraFeatures },
      events: { type: 'FeatureCollection', features: eventFeatures },
      camerasCount: cameraFeatures.length,
      eventsCount: eventFeatures.length,
      updatedAt: new Date().toISOString(),
    };
    roadsCache = { ts: Date.now(), data: payload };
    res.json(payload);
  });

  // Live Posted Speed Limit & Road Name lookup (Overpass OSM maxspeed)
  const speedLimitCache = new Map<string, { ts: number; data: Record<string, unknown> }>();

  app.get('/api/v1/roads/speed-limit', async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: 'Valid lat and lng required.' });
      return;
    }

    const cacheKey = `${lat.toFixed(3)},${lng.toFixed(3)}`;
    const cached = speedLimitCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < 3 * 60 * 1000) {
      res.json(cached.data);
      return;
    }

    const query = `[out:json][timeout:6];way(around:55,${lat.toFixed(5)},${lng.toFixed(5)})["highway"];out tags 5;`;
    const mirrors = [
      'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
      'https://overpass-api.de/api/interpreter',
    ];

    let payload: Record<string, unknown> = {
      available: false,
      speedLimitKmh: null,
      speedLimitRaw: null,
      roadName: '',
      highwayType: '',
    };

    for (const mirror of mirrors) {
      try {
        const r = await fetch(mirror, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: `data=${encodeURIComponent(query)}`,
        });
        const ct = r.headers.get('content-type') || '';
        if (!r.ok || !ct.includes('json')) continue;
        const json = (await r.json()) as {
          elements?: { tags?: Record<string, string> }[];
        };
        const ways = json.elements || [];
        // Prefer a way that has explicit maxspeed, otherwise first named highway
        const best =
          ways.find((w) => w.tags?.maxspeed) ||
          ways.find((w) => w.tags?.name || w.tags?.ref) ||
          ways[0];

        if (best?.tags) {
          const raw = best.tags.maxspeed || '';
          let kmh: number | null = null;
          if (raw) {
            const num = parseFloat(raw);
            if (Number.isFinite(num)) {
              kmh = /mph/i.test(raw) ? Math.round(num * 1.609344) : Math.round(num);
            }
          }
          // Sensible fallback defaults for Canadian/North American road classes if maxspeed tag missing
          const hw = best.tags.highway || '';
          let estimated = false;
          if (kmh === null && hw) {
            if (hw === 'motorway') { kmh = 110; estimated = true; }
            else if (hw === 'trunk' || hw === 'primary') { kmh = 100; estimated = true; }
            else if (hw === 'secondary') { kmh = 80; estimated = true; }
            else if (hw === 'tertiary' || hw === 'unclassified') { kmh = 80; estimated = true; }
            else if (hw === 'residential') { kmh = 50; estimated = true; }
          }
          payload = {
            available: kmh !== null,
            speedLimitKmh: kmh,
            speedLimitRaw: raw || (kmh !== null ? `${kmh} km/h` : null),
            estimated,
            roadName: best.tags.name || best.tags.ref || '',
            highwayType: hw,
          };
        }
        break;
      } catch {
        // try next mirror
      }
    }

    if (speedLimitCache.size > 400) speedLimitCache.clear();
    speedLimitCache.set(cacheKey, { ts: Date.now(), data: payload });
    res.json(payload);
  });

  app.get('/api/v1/land/search', async (req, res) => {
    try {
      const lsdQuery = String(req.query.lsd || '').trim();
      let lat = Number(req.query.lat);
      let lng = Number(req.query.lng);
      let anchorLabel = '';

      if (lsdQuery) {
        const parsed = parseLsdString(lsdQuery);
        if (parsed) {
          const c = lsdToGps(parsed).center;
          lat = c.lat;
          lng = c.lng;
          anchorLabel = parsed.normalized;
        }
      }
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        res.status(400).json({ error: 'Provide valid lat/lng coordinates or an LSD.' });
        return;
      }

      const radiusKm = Math.min(50, Math.max(2, Number(req.query.radiusKm || 15)));
      const includeReserves = req.query.includeReserves !== 'false';
      const includeCrown = req.query.includeCrown !== 'false';

      const dLat = radiusKm / 111.32;
      const dLng = radiusKm / (111.32 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
      const envelope = `${lng - dLng},${lat - dLat},${lng + dLng},${lat + dLat}`;

      const fetchArcGis = async (url: string): Promise<unknown[]> => {
        const qs = new URLSearchParams({
          where: '1=1',
          geometry: envelope,
          geometryType: 'esriGeometryEnvelope',
          inSR: '4326',
          spatialRel: 'esriSpatialRelIntersects',
          outFields: '*',
          outSR: '4326',
          resultRecordCount: '150',
          f: 'geojson',
        });
        try {
          const r = await fetch(`${url}?${qs.toString()}`);
          if (!r.ok) return [];
          const j = (await r.json()) as { features?: unknown[] };
          return Array.isArray(j.features) ? j.features : [];
        } catch {
          return [];
        }
      };

      const isAlberta = lat >= 48.9 && lat <= 60.2 && lng >= -120.2 && lng <= -109.9;

      const [reservesRaw, parksRaw, abCrownRaw, abRecRaw, abPluzRaw] = await Promise.all([
        includeReserves ? fetchArcGis(NRCAN_RESERVES_URL) : Promise.resolve([]),
        includeCrown ? fetchArcGis(NRCAN_PARKS_URL) : Promise.resolve([]),
        includeCrown && isAlberta ? fetchArcGis(AB_CROWN_RES_URL) : Promise.resolve([]),
        includeCrown && isAlberta ? fetchArcGis(AB_PUBLIC_REC_URL) : Promise.resolve([]),
        includeCrown && isAlberta ? fetchArcGis(AB_PLUZ_URL) : Promise.resolve([]),
      ]);

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const reserves = (reservesRaw as any[]).map((f) => {
        const p = f.properties || {};
        return {
          ...f,
          properties: {
            Name: String(p.NAME1 || p.ENGLISH_NAME || p.ALNAME || p.ADMIN_AREA_NAME || 'First Nations Reserve').trim(),
            Land_Type: String(p.ALTYPE || p.LAND_TYPE || 'Indigenous / Reserve Land').trim(),
            Province: String(p.JURISDICTION || p.PROVINCE || 'Canada').trim(),
            Source: 'NRCan CLSS Official',
          },
        };
      });

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const crownLand = [
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ...(abCrownRaw as any[]).map((f) => {
          const p = f.properties || {};
          return {
            ...f,
            properties: {
              Name: String(p.DISP_NUM || p.RES_NUM || p.PURPOSE || p.NAME || 'Alberta Crown Land').trim(),
              Land_Type: String(p.RES_TYPE || p.DISP_TYPE || 'Crown Land Reservation').trim(),
              Status: String(p.STATUS || p.DISP_STAT || 'Crown').trim(),
              Source: 'Alberta Crown Land Official',
            },
          };
        }),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ...(abRecRaw as any[]).map((f) => {
          const p = f.properties || {};
          return {
            ...f,
            properties: {
              Name: String(p.NAME || p.REC_AREA_NAME || 'Public Land Recreation Area').trim(),
              Land_Type: 'Public / Crown Land Rec Area',
              Status: 'Public Land',
              Source: 'Alberta Public Lands',
            },
          };
        }),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ...(abPluzRaw as any[]).map((f) => {
          const p = f.properties || {};
          return {
            ...f,
            properties: {
              Name: String(p.NAME || p.PLUZ_NAME || 'Public Land Use Zone').trim(),
              Land_Type: 'Alberta Public Land Use Zone (PLUZ)',
              Status: 'Public Crown Land',
              Source: 'Alberta Public Lands',
            },
          };
        }),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ...(parksRaw as any[]).map((f) => {
          const p = f.properties || {};
          return {
            ...f,
            properties: {
              Name: String(p.NAME1 || p.ENGLISH_NAME || 'National Park / Crown').trim(),
              Land_Type: 'National Park / Federal Crown',
              Status: 'Protected Crown',
              Source: 'NRCan CLSS Official',
            },
          };
        }),
      ];

      res.json({
        anchor: { label: anchorLabel || `${lat.toFixed(5)}, ${lng.toFixed(5)}`, lat, lng, radiusKm },
        reservesCount: reserves.length,
        crownCount: crownLand.length,
        reserves: { type: 'FeatureCollection', features: reserves },
        crownLand: { type: 'FeatureCollection', features: crownLand },
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Land & Reserve lookup failed.',
      });
    }
  });

  // ==================== Pipeline / Line Elevation Profile (Open-Meteo DEM) ====================

  app.post('/api/v1/elevation/profile', async (req, res) => {
    try {
      const samples = req.body?.samples as { lng: number; lat: number; distanceM: number }[];
      if (!Array.isArray(samples) || samples.length < 2) {
        res.status(400).json({ error: 'Provide at least 2 sampled line points.' });
        return;
      }
      const trimmed = samples.slice(0, 80);
      const lats = trimmed.map((p) => Number(p.lat).toFixed(5)).join(',');
      const lngs = trimmed.map((p) => Number(p.lng).toFixed(5)).join(',');

      const resp = await fetch(
        `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lngs}`
      );
      if (!resp.ok) {
        res.status(502).json({ error: 'Elevation service temporarily unavailable.' });
        return;
      }
      const data = (await resp.json()) as { elevation?: number[] };
      const elevs = Array.isArray(data.elevation) ? data.elevation : [];

      const points = trimmed.map((p, idx) => ({
        distanceKm: Number((p.distanceM / 1000).toFixed(3)),
        lat: p.lat,
        lng: p.lng,
        elevationM: Number((elevs[idx] ?? 0).toFixed(1)),
      }));

      let minElevM = Infinity;
      let maxElevM = -Infinity;
      let gainM = 0;
      let lossM = 0;
      let maxGradePct = 0;

      for (let i = 0; i < points.length; i++) {
        const e = points[i].elevationM;
        if (e < minElevM) minElevM = e;
        if (e > maxElevM) maxElevM = e;
        if (i > 0) {
          const de = e - points[i - 1].elevationM;
          if (de > 0) gainM += de;
          else lossM += Math.abs(de);
          const ddM = (points[i].distanceKm - points[i - 1].distanceKm) * 1000;
          if (ddM > 5) {
            const grade = Math.abs((de / ddM) * 100);
            if (grade > maxGradePct) maxGradePct = grade;
          }
        }
      }

      const totalKm = points[points.length - 1]?.distanceKm ?? 0;
      res.json({
        points,
        stats: {
          totalKm: Number(totalKm.toFixed(3)),
          totalMi: Number((totalKm * 0.621371).toFixed(3)),
          minElevM: Number(minElevM.toFixed(1)),
          maxElevM: Number(maxElevM.toFixed(1)),
          gainM: Number(gainM.toFixed(1)),
          lossM: Number(lossM.toFixed(1)),
          maxGradePct: Number(maxGradePct.toFixed(1)),
        },
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Elevation profile failed.',
      });
    }
  });

  // ==================== Account Auth (PostgreSQL) ====================

  app.get('/api/v1/auth/me', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    res.json({ authenticated: Boolean(user), user, database: getDbStatus() });
  });

  app.post('/api/v1/auth/register', async (req, res) => {
    const ip = getGuestKey(req);
    const rl = checkAuthRateLimit(`reg:${ip}`);
    if (!rl.allowed) {
      res.status(429).json({
        error: `Too many signup attempts. Please try again in ${Math.ceil((rl.retryAfterSec || 60) / 60)} minutes.`,
      });
      return;
    }

    const pool = getPool();
    if (!pool) {
      res.status(503).json({ error: 'Account service is temporarily unavailable.' });
      return;
    }
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const displayName = String(req.body?.displayName || email.split('@')[0] || 'GeoCenter User').trim();
    const clientUsed = Math.min(
      GUEST_MAX_CREDITS,
      Math.max(0, Number(req.body?.guestUsedCredits || 0))
    );

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    const pwErr = validateStrongPassword(password);
    if (pwErr) {
      res.status(400).json({ error: pwErr });
      return;
    }

    try {
      // Carry over guest credits already spent (prevent double-dipping 4 credits!)
      const memGuest = guestCreditAccounts.get(ip);
      let dbGuestUsed = 0;
      const gRes = await pool.query('SELECT used_total FROM guest_credits WHERE guest_key = $1', [ip]);
      if (gRes.rows[0]) {
        dbGuestUsed = Number(gRes.rows[0].used_total || 0);
      }
      const carriedUsed = Math.min(
        GUEST_MAX_CREDITS,
        Math.round(Math.max(dbGuestUsed, memGuest?.usedTotal ?? 0, clientUsed) * 100) / 100
      );
      const startingBalance = Math.max(0, Math.round((GUEST_MAX_CREDITS - carriedUsed) * 100) / 100);

      const pwHash = hashPassword(password);
      const userUuid = crypto.randomUUID();
      const isAdminAccount = ADMIN_EMAIL_ALLOWLIST.has(email);
      const userRes = await pool.query(
        `INSERT INTO users (uuid, email, password_hash, display_name, plan_id, credit_balance, credits_used_total, max_credits, storage_limit_bytes, is_admin, profile_completed)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, FALSE)
         RETURNING id, uuid, email, display_name, plan_id, credit_balance, credits_used_total, max_credits,
                   storage_limit_bytes, storage_used_bytes, organization, role_title, country, phone, default_crs, bio, profile_completed, is_admin`,
        [
          userUuid,
          email,
          pwHash,
          displayName,
          isAdminAccount ? 'premium' : 'free',
          isAdminAccount ? 99999 : startingBalance,
          isAdminAccount ? 0 : carriedUsed,
          isAdminAccount ? 99999 : GUEST_MAX_CREDITS,
          isAdminAccount ? 107374182400 : 104857600,
          isAdminAccount,
        ]
      );
      const u = mapUserRow(userRes.rows[0]);

      // Zero out guest allowance for this IP so logging out cannot claim another 4 credits
      await pool.query(
        `INSERT INTO guest_credits (guest_key, balance, used_total)
         VALUES ($1, 0.00, 4.00)
         ON CONFLICT (guest_key) DO UPDATE SET balance = 0.00, used_total = 4.00`,
        [ip]
      );
      guestCreditAccounts.set(ip, {
        planId: 'guest',
        planName: 'Guest (Unregistered)',
        isGuest: true,
        balance: 0,
        maxCredits: GUEST_MAX_CREDITS,
        usedTotal: GUEST_MAX_CREDITS,
        history: [],
      });

      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = hashSessionToken(rawToken);
      await pool.query(
        `INSERT INTO user_sessions (token, user_id, ip_address, user_agent, expires_at)
         VALUES ($1, $2, $3, $4, NOW() + INTERVAL '30 days')`,
        [tokenHash, u.id, req.socket.remoteAddress || '', req.headers['user-agent'] || '']
      );

      res.setHeader(
        'Set-Cookie',
        `geocenter_auth_token=${rawToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`
      );
      res.status(201).json({
        authenticated: true,
        user: u,
        carriedOverUsedCredits: carriedUsed,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('duplicate key')) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }
      console.error('Register error:', msg);
      res.status(500).json({ error: 'Unable to create account right now. Please try again.' });
    }
  });

  app.post('/api/v1/auth/login', async (req, res) => {
    const ip = getGuestKey(req);
    const rl = checkAuthRateLimit(`login:${ip}`);
    if (!rl.allowed) {
      res.status(429).json({
        error: `Too many login attempts. Please wait ${Math.ceil((rl.retryAfterSec || 60) / 60)} minutes.`,
      });
      return;
    }

    const pool = getPool();
    if (!pool) {
      res.status(503).json({ error: 'Account service is temporarily unavailable.' });
      return;
    }
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    try {
      const userRes = await pool.query(
        `SELECT id, uuid, email, password_hash, display_name, plan_id, credit_balance, credits_used_total, max_credits,
                storage_limit_bytes, storage_used_bytes, organization, role_title, country, phone, default_crs, bio, profile_completed, is_admin
         FROM users WHERE email = $1 AND is_active = TRUE`,
        [email]
      );
      const row = userRes.rows[0];
      if (!row || !verifyPassword(password, row.password_hash)) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      // Reconcile any guest credits spent while signed out so users cannot double-dip
      const memGuest = guestCreditAccounts.get(ip);
      const clientUsed = Math.min(
        GUEST_MAX_CREDITS,
        Math.max(0, Number(req.body?.guestUsedCredits || 0))
      );
      let dbGuestUsed = 0;
      let dbGuestBalance = GUEST_MAX_CREDITS;
      const gRes = await pool.query('SELECT balance, used_total FROM guest_credits WHERE guest_key = $1', [ip]);
      if (gRes.rows[0]) {
        dbGuestBalance = Number(gRes.rows[0].balance ?? GUEST_MAX_CREDITS);
        dbGuestUsed = Number(gRes.rows[0].used_total ?? 0);
      }
      // Only reconcile if guest still had an open allowance (balance > 0) or client/memory recorded usage
      const unmergedGuestUsed =
        dbGuestBalance > 0
          ? Math.min(GUEST_MAX_CREDITS, Math.round(Math.max(dbGuestUsed, memGuest?.usedTotal ?? 0, clientUsed) * 100) / 100)
          : Math.min(GUEST_MAX_CREDITS, Math.round(Math.max(memGuest?.usedTotal ?? 0, clientUsed) * 100) / 100);

      let finalRow = row;
      if (unmergedGuestUsed > 0 && Number(row.credit_balance) > 0) {
        const toDeduct = Math.min(Number(row.credit_balance), unmergedGuestUsed);
        if (toDeduct > 0) {
          await pool.query(
            `INSERT INTO credit_transactions (user_id, tx_type, amount, action)
             VALUES ($1, 'spend', $2, 'Guest session credits applied on sign-in')`,
            [row.id, -toDeduct]
          );
          const refreshed = await pool.query(
            `SELECT id, uuid, email, display_name, plan_id, credit_balance, credits_used_total, max_credits,
                    storage_limit_bytes, storage_used_bytes, organization, role_title, country, phone, default_crs, bio, profile_completed, is_admin
             FROM users WHERE id = $1`,
            [row.id]
          );
          if (refreshed.rows[0]) finalRow = refreshed.rows[0];
        }
      }

      // Lock out guest allowance for this IP once signed in
      await pool.query(
        `INSERT INTO guest_credits (guest_key, balance, used_total)
         VALUES ($1, 0.00, 4.00)
         ON CONFLICT (guest_key) DO UPDATE SET balance = 0.00, used_total = 4.00`,
        [ip]
      );
      guestCreditAccounts.set(ip, {
        planId: 'guest',
        planName: 'Guest (Unregistered)',
        isGuest: true,
        balance: 0,
        maxCredits: GUEST_MAX_CREDITS,
        usedTotal: GUEST_MAX_CREDITS,
        history: [],
      });

      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = hashSessionToken(rawToken);
      await pool.query(
        `INSERT INTO user_sessions (token, user_id, ip_address, user_agent, expires_at)
         VALUES ($1, $2, $3, $4, NOW() + INTERVAL '30 days')`,
        [tokenHash, row.id, req.socket.remoteAddress || '', req.headers['user-agent'] || '']
      );

      res.setHeader(
        'Set-Cookie',
        `geocenter_auth_token=${rawToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`
      );
      res.json({ authenticated: true, user: mapUserRow(finalRow) });
    } catch (err) {
      console.error('Login error:', err);
      res.status(500).json({ error: 'Unable to sign in right now. Please try again.' });
    }
  });

  app.post('/api/v1/auth/logout', async (req, res) => {
    const rawToken = parseCookie(req.headers.cookie, 'geocenter_auth_token');
    const pool = getPool();
    if (rawToken && pool) {
      await pool
        .query('DELETE FROM user_sessions WHERE token = $1', [hashSessionToken(rawToken)])
        .catch(() => {});
    }
    res.setHeader('Set-Cookie', 'geocenter_auth_token=; Path=/; HttpOnly; Max-Age=0');
    res.json({ ok: true });
  });

  app.put('/api/v1/profile', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Please sign in to update your profile.' });
      return;
    }

    const displayName = String(req.body?.displayName ?? user.displayName).trim().slice(0, 80);
    const organization = String(req.body?.organization ?? '').trim().slice(0, 120);
    const roleTitle = String(req.body?.roleTitle ?? '').trim().slice(0, 80);
    const country = String(req.body?.country ?? '').trim().slice(0, 80);
    const phone = String(req.body?.phone ?? '').trim().slice(0, 40);
    const defaultCrs = String(req.body?.defaultCrs ?? 'EPSG:4326').trim().slice(0, 32);
    const bio = String(req.body?.bio ?? '').trim().slice(0, 400);
    const rawLat = req.body?.defaultMapLat;
    const rawLng = req.body?.defaultMapLng;
    const rawZoom = req.body?.defaultMapZoom;
    const defaultMapLat =
      rawLat !== null && rawLat !== undefined && rawLat !== '' && Number.isFinite(Number(rawLat))
        ? Math.max(-85, Math.min(85, Number(rawLat)))
        : null;
    const defaultMapLng =
      rawLng !== null && rawLng !== undefined && rawLng !== '' && Number.isFinite(Number(rawLng))
        ? Math.max(-180, Math.min(180, Number(rawLng)))
        : null;
    const defaultMapZoom =
      rawZoom !== null && rawZoom !== undefined && rawZoom !== '' && Number.isFinite(Number(rawZoom))
        ? Math.max(2, Math.min(18, Math.round(Number(rawZoom))))
        : null;

    if (!displayName) {
      res.status(400).json({ error: 'Display name is required.' });
      return;
    }

    try {
      const r = await pool.query(
        `UPDATE users
         SET display_name = $1, organization = $2, role_title = $3, country = $4,
             phone = $5, default_crs = $6, bio = $7, profile_completed = TRUE,
             default_map_lat = $8, default_map_lng = $9, default_map_zoom = $10
         WHERE id = $11
         RETURNING id, uuid, email, display_name, plan_id, credit_balance, credits_used_total, max_credits,
                   storage_limit_bytes, storage_used_bytes, organization, role_title, country, phone, default_crs, bio, profile_completed, is_admin,
                   default_map_lat, default_map_lng, default_map_zoom`,
        [
          displayName,
          organization,
          roleTitle,
          country,
          phone,
          defaultCrs,
          bio,
          defaultMapLat,
          defaultMapLng,
          defaultMapZoom,
          user.id,
        ]
      );
      res.json({ user: mapUserRow(r.rows[0]) });
    } catch {
      res.status(500).json({ error: 'Could not save profile changes.' });
    }
  });

  app.post('/api/v1/auth/change-password', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Please sign in first.' });
      return;
    }
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');
    const pwErr = validateStrongPassword(newPassword);
    if (pwErr) {
      res.status(400).json({ error: pwErr });
      return;
    }

    try {
      const r = await pool.query('SELECT password_hash FROM users WHERE id = $1', [user.id]);
      if (!r.rows[0] || !verifyPassword(currentPassword, r.rows[0].password_hash)) {
        res.status(401).json({ error: 'Current password is incorrect.' });
        return;
      }
      const nextHash = hashPassword(newPassword);
      await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [nextHash, user.id]);

      // Invalidate all other sessions except the current one
      const rawToken = parseCookie(req.headers.cookie, 'geocenter_auth_token');
      const currentHash = rawToken ? hashSessionToken(rawToken) : '';
      await pool.query('DELETE FROM user_sessions WHERE user_id = $1 AND token <> $2', [
        user.id,
        currentHash,
      ]);

      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Unable to update password right now.' });
    }
  });

  // ==================== Credits System (Postgres + 4-Credit Hard Cap for Guests) ====================

  app.get('/api/v1/credits', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();

    if (user && pool) {
      try {
        const hist = await pool.query(
          `SELECT id, action, ABS(amount) AS cost, balance_after, created_at
           FROM credit_transactions
           WHERE user_id = $1
           ORDER BY created_at DESC LIMIT 50`,
          [user.id]
        );
        const state: CreditAccountState = {
          planId: user.planId === 'free' ? 'guest' : user.planId,
          planName: user.planId.toUpperCase(),
          isGuest: false,
          balance: user.creditBalance,
          maxCredits: user.maxCredits,
          usedTotal: user.creditsUsedTotal,
          history: hist.rows.map((r) => ({
            id: String(r.id),
            action: r.action,
            cost: Number(r.cost),
            remainingAfter: Number(r.balance_after),
            timestamp: r.created_at,
          })),
        };
        res.json(state);
        return;
      } catch {
        // fallback below
      }
    }

    // Guest account (Postgres-backed if reachable, else in-memory)
    if (pool && getDbStatus().connected) {
      try {
        const key = getGuestKey(req);
        await pool.query(
          `INSERT INTO guest_credits (guest_key, balance, used_total)
           VALUES ($1, 4.00, 0.00) ON CONFLICT (guest_key) DO NOTHING`,
          [key]
        );
        const r = (await pool.query('SELECT * FROM guest_credits WHERE guest_key = $1', [key])).rows[0];
        res.json({
          planId: 'guest',
          planName: 'Guest (Unregistered)',
          isGuest: true,
          balance: Number(r.balance),
          maxCredits: GUEST_MAX_CREDITS,
          usedTotal: Number(r.used_total),
          history: Array.isArray(r.history) ? r.history : [],
        });
        return;
      } catch {
        // fallback below
      }
    }

    res.json(getOrCreateMemoryGuest(req));
  });

  app.post('/api/v1/credits/spend', async (req, res) => {
    const cost = Math.round(Number(req.body?.cost || 0) * 100) / 100;
    const action = String(req.body?.action || 'GeoCenter Operation').slice(0, 120);

    if (!Number.isFinite(cost) || cost < 0) {
      res.status(400).json({ error: 'Invalid credit cost.' });
      return;
    }

    const user = await getAuthenticatedUser(req);
    const pool = getPool();

    // Logged-in user: atomic deduction via PostgreSQL BEFORE INSERT trigger!
    if (user && pool) {
      try {
        await pool.query(
          `INSERT INTO credit_transactions (user_id, tx_type, amount, action)
           VALUES ($1, 'spend', $2, $3)`,
          [user.id, -cost, action]
        );
        const updated = await getAuthenticatedUser(req);
        const hist = await pool.query(
          `SELECT id, action, ABS(amount) AS cost, balance_after, created_at
           FROM credit_transactions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`,
          [user.id]
        );
        res.json({
          planId: updated!.planId === 'free' ? 'guest' : updated!.planId,
          planName: updated!.planId.toUpperCase(),
          isGuest: false,
          balance: updated!.creditBalance,
          maxCredits: updated!.maxCredits,
          usedTotal: updated!.creditsUsedTotal,
          history: hist.rows.map((r) => ({
            id: String(r.id),
            action: r.action,
            cost: Number(r.cost),
            remainingAfter: Number(r.balance_after),
            timestamp: r.created_at,
          })),
        });
        return;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('INSUFFICIENT_CREDITS')) {
          res.status(402).json({
            error: `Insufficient credits. This action requires ${cost.toFixed(2)} credits, and you have ${user.creditBalance.toFixed(2)} credits remaining.`,
            required: cost,
          });
          return;
        }
        res.status(500).json({ error: msg });
        return;
      }
    }

    // Unregistered Guest (4-credit hard cap)
    const acct = getOrCreateMemoryGuest(req);
    if (cost > acct.balance + 0.0001) {
      res.status(402).json({
        error: `Insufficient credits. This action requires ${cost.toFixed(2)} credits, and you have ${acct.balance.toFixed(2)} of your ${acct.maxCredits} guest credits remaining.`,
        required: cost,
        account: acct,
      });
      return;
    }

    acct.balance = Math.max(0, Math.round((acct.balance - cost) * 100) / 100);
    acct.usedTotal = Math.round((acct.usedTotal + cost) * 100) / 100;
    if (cost > 0) {
      acct.history.unshift({
        id: `tx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        action,
        cost,
        remainingAfter: acct.balance,
        timestamp: new Date().toISOString(),
      });
      acct.history = acct.history.slice(0, 50);
    }

    // Persist guest balance to Postgres if connected
    if (pool && getDbStatus().connected) {
      const key = getGuestKey(req);
      pool
        .query(
          `INSERT INTO guest_credits (guest_key, balance, used_total, history)
           VALUES ($1, $2, $3, $4::jsonb)
           ON CONFLICT (guest_key) DO UPDATE
           SET balance = LEAST(guest_credits.balance, $2),
               used_total = GREATEST(guest_credits.used_total, $3),
               history = $4::jsonb`,
          [key, acct.balance, acct.usedTotal, JSON.stringify(acct.history)]
        )
        .catch(() => {});
    }

    res.json(acct);
  });

  // ==================== Payment Recording (Triggers Automatic Credit Grant!) ====================

  app.get('/api/v1/payments', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in to view payment history.' });
      return;
    }
    const rows = (
      await pool.query(
        'SELECT id, provider, plan_id, amount_cents, currency, credits_granted, status, created_at FROM payments WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50',
        [user.id]
      )
    ).rows;
    res.json({ payments: rows });
  });

  app.post('/api/v1/payments/record', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in before recording a payment.' });
      return;
    }
    const { planId, amountCents, creditsGranted, provider = 'stripe', providerPaymentId, status = 'succeeded' } =
      req.body || {};
    try {
      const pRes = await pool.query(
        `INSERT INTO payments (user_id, provider, provider_payment_id, plan_id, amount_cents, credits_granted, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
        [user.id, provider, providerPaymentId || null, planId, Number(amountCents || 0), Number(creditsGranted || 0), status]
      );
      const updatedUser = await getAuthenticatedUser(req);
      res.status(201).json({ payment: pRes.rows[0], user: updatedUser });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Payment recording failed' });
    }
  });

  // ==================== Account Cloud Geo Data & Saved Maps ====================

  app.get('/api/v1/datasets', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in to access saved geo datasets.' });
      return;
    }
    const r = await pool.query(
      'SELECT * FROM geo_datasets WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 100',
      [user.id]
    );
    res.json({ datasets: r.rows });
  });

  app.post('/api/v1/datasets', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in to store geo datasets in your account.' });
      return;
    }
    const ds = req.body || {};
    try {
      const id = String(ds.id || `ds-${Date.now()}`);
      const r = await pool.query(
        `INSERT INTO geo_datasets (id, user_id, name, source_format, data_type, detected_crs, feature_count, size_bytes, geometry_types, columns, bbox, geojson, raster_meta)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::jsonb)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name, detected_crs = EXCLUDED.detected_crs,
           feature_count = EXCLUDED.feature_count, size_bytes = EXCLUDED.size_bytes,
           columns = EXCLUDED.columns, bbox = EXCLUDED.bbox, geojson = EXCLUDED.geojson
         RETURNING id, name, size_bytes, updated_at`,
        [
          id,
          user.id,
          String(ds.name || 'Untitled'),
          String(ds.sourceFormat || 'GeoJSON'),
          String(ds.dataType || 'vector'),
          String(ds.detectedCrs || 'EPSG:4326'),
          Number(ds.featureCount || 0),
          Number(ds.sizeBytes || 0),
          ds.geometryTypes || [],
          ds.columns || [],
          ds.bbox || null,
          ds.geojson ? JSON.stringify(ds.geojson) : null,
          ds.rasterInfo ? JSON.stringify(ds.rasterInfo) : null,
        ]
      );
      res.status(201).json({ dataset: r.rows[0] });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save dataset' });
    }
  });

  app.delete('/api/v1/datasets/:id', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    await pool.query('DELETE FROM geo_datasets WHERE id = $1 AND user_id = $2', [
      req.params.id,
      user.id,
    ]);
    res.json({ ok: true });
  });

  // ==================== Live GPS Trail & Approved Account Sync (Phone -> Web) ====================

  app.post('/api/v1/live/update', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }

    const b = req.body || {};
    const isLive = Boolean(b.isLive);
    const shareWithApproved = b.shareWithApproved !== false;
    const lat = Number.isFinite(Number(b.lat)) ? Number(b.lat) : null;
    const lng = Number.isFinite(Number(b.lng)) ? Number(b.lng) : null;
    const speedKmh = Number.isFinite(Number(b.speedKmh)) ? Number(b.speedKmh) : 0;
    const speedLimitKmh =
      b.speedLimitKmh !== null && b.speedLimitKmh !== undefined && Number.isFinite(Number(b.speedLimitKmh))
        ? Math.round(Number(b.speedLimitKmh))
        : null;
    const headingDeg =
      b.headingDeg !== null && b.headingDeg !== undefined && Number.isFinite(Number(b.headingDeg))
        ? Math.round(Number(b.headingDeg))
        : null;
    const compass = String(b.compass || '').slice(0, 8);
    const lsd = String(b.lsd || '').slice(0, 64);
    const roadName = String(b.roadName || '').slice(0, 120);
    const trailPoints = Array.isArray(b.trailPoints) ? b.trailPoints.slice(-400) : [];
    const pins = Array.isArray(b.pins) ? b.pins.slice(-50) : [];

    try {
      // Strict off-duty privacy: when a user goes Offline (isLive = false), wipe live coordinates & trail immediately
      await pool.query(
        `INSERT INTO live_field_tracks
           (user_id, is_live, share_with_approved, lat, lng, speed_kmh, speed_limit_kmh, heading_deg, compass, lsd, road_name, trail_points, pins, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::jsonb,NOW())
         ON CONFLICT (user_id) DO UPDATE SET
           is_live = EXCLUDED.is_live,
           share_with_approved = EXCLUDED.share_with_approved,
           lat = CASE WHEN EXCLUDED.is_live THEN COALESCE(EXCLUDED.lat, live_field_tracks.lat) ELSE NULL END,
           lng = CASE WHEN EXCLUDED.is_live THEN COALESCE(EXCLUDED.lng, live_field_tracks.lng) ELSE NULL END,
           speed_kmh = CASE WHEN EXCLUDED.is_live THEN EXCLUDED.speed_kmh ELSE 0 END,
           speed_limit_kmh = CASE WHEN EXCLUDED.is_live THEN EXCLUDED.speed_limit_kmh ELSE NULL END,
           heading_deg = CASE WHEN EXCLUDED.is_live THEN EXCLUDED.heading_deg ELSE NULL END,
           compass = CASE WHEN EXCLUDED.is_live THEN EXCLUDED.compass ELSE '' END,
           lsd = CASE WHEN EXCLUDED.is_live THEN EXCLUDED.lsd ELSE '' END,
           road_name = CASE WHEN EXCLUDED.is_live THEN EXCLUDED.road_name ELSE '' END,
           trail_points = CASE WHEN EXCLUDED.is_live THEN EXCLUDED.trail_points ELSE '[]'::jsonb END,
           pins = CASE WHEN EXCLUDED.is_live THEN EXCLUDED.pins ELSE '[]'::jsonb END,
           updated_at = NOW()`,
        [
          user.id,
          isLive,
          shareWithApproved,
          isLive ? lat : null,
          isLive ? lng : null,
          isLive ? speedKmh : 0,
          isLive ? speedLimitKmh : null,
          isLive ? headingDeg : null,
          isLive ? compass : '',
          isLive ? lsd : '',
          isLive ? roadName : '',
          JSON.stringify(isLive ? trailPoints : []),
          JSON.stringify(isLive ? pins : []),
        ]
      );
      res.json({ ok: true, isLive, updatedAt: new Date().toISOString() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to sync live trail.' });
    }
  });

  app.get('/api/v1/live/feed', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }

    try {
      // Ensure last_seen_at exists once (not every poll!) and touch current user presence
      await ensureLastSeenColumn(pool);
      await pool.query(`UPDATE users SET last_seen_at = NOW() WHERE id = $1`, [user.id]).catch(() => {});

      const meRow = await pool.query(`SELECT organization FROM users WHERE id = $1`, [user.id]);
      const myOrg = String(meRow.rows[0]?.organization || '').trim();
      const isAdmin = Boolean(user.isAdmin);

      // Fetch self + ALL accepted connected accounts + ALL users in the same company/organization (or all users for admin)
      // Uses LEFT JOIN so connected & company users ALWAYS appear even before they start a GPS track!
      const r = await pool.query(
        `SELECT
            u.id AS user_id,
            u.uuid,
            u.display_name,
            u.email,
            u.organization,
            u.role_title,
            u.last_seen_at,
            t.is_live,
            COALESCE(t.share_with_approved, TRUE) AS share_with_approved,
            t.lat,
            t.lng,
            COALESCE(t.speed_kmh, 0) AS speed_kmh,
            t.speed_limit_kmh,
            t.heading_deg,
            COALESCE(t.compass, '') AS compass,
            COALESCE(t.lsd, '') AS lsd,
            COALESCE(t.road_name, '') AS road_name,
            COALESCE(t.trail_points, '[]'::jsonb) AS trail_points,
            COALESCE(t.pins, '[]'::jsonb) AS pins,
            COALESCE(t.updated_at, u.last_seen_at, u.updated_at) AS updated_at,
            EXISTS (
              SELECT 1 FROM account_connections c
              WHERE c.status = 'accepted'
                AND (
                  (c.requester_id = $1 AND c.recipient_id = u.id)
                  OR (c.recipient_id = $1 AND c.requester_id = u.id)
                )
            ) AS is_connected
         FROM users u
         LEFT JOIN live_field_tracks t ON t.user_id = u.id
         WHERE u.is_active = TRUE
           AND (
             u.id = $1
             OR ($3 = TRUE)
             OR (
               $2 <> '' AND LOWER(TRIM(COALESCE(u.organization, ''))) = LOWER($2)
             )
             OR EXISTS (
               SELECT 1 FROM account_connections c
               WHERE c.status = 'accepted'
                 AND (
                   (c.requester_id = $1 AND c.recipient_id = u.id)
                   OR (c.recipient_id = $1 AND c.requester_id = u.id)
                 )
             )
           )
         ORDER BY
           COALESCE(t.is_live, FALSE) DESC,
           (u.id = $1) DESC,
           COALESCE(t.updated_at, u.last_seen_at, u.updated_at) DESC`,
        [user.id, myOrg, isAdmin]
      );

      // Also fetch saved cloud layers/lines belonging to connected/company teammates
      const approvedIds = r.rows
        .filter((row) => Number(row.user_id) !== user.id && Boolean(row.share_with_approved))
        .map((row) => Number(row.user_id));

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let approvedDatasets: any[] = [];
      if (approvedIds.length > 0) {
        const dsRes = await pool.query(
          `SELECT d.id, d.user_id, d.name, d.source_format, d.data_type, d.detected_crs,
                  d.feature_count, d.size_bytes, d.geometry_types, d.columns, d.bbox, d.geojson, d.created_at,
                  u.display_name AS owner_name, u.uuid AS owner_uuid
           FROM geo_datasets d
           JOIN users u ON u.id = d.user_id
           WHERE d.user_id = ANY($1::bigint[])
           ORDER BY d.created_at DESC
           LIMIT 40`,
          [approvedIds]
        );
        approvedDatasets = dsRes.rows.map((d) => ({
          id: `approved-${d.id}`,
          ownerName: d.owner_name,
          ownerUuid: d.owner_uuid,
          name: `${d.name} (${d.owner_name})`,
          sourceFormat: d.source_format || 'Shared Line',
          dataType: d.data_type || 'vector',
          detectedCrs: d.detected_crs || 'EPSG:4326',
          featureCount: Number(d.feature_count || 0),
          sizeBytes: Number(d.size_bytes || 0),
          geometryTypes: d.geometry_types || [],
          columns: d.columns || [],
          bbox: d.bbox || undefined,
          geojson: d.geojson || undefined,
          warnings: [],
        }));
      }

      const trackers = r.rows.map((row) => {
        const isSelf = Number(row.user_id) === user.id;
        const org = String(row.organization || '').trim();
        const sameOrg = Boolean(myOrg && org && org.toLowerCase() === myOrg.toLowerCase());
        const relation = isSelf
          ? 'self'
          : row.is_connected
            ? 'connected'
            : sameOrg
              ? 'company'
              : 'team';
        // Strict off-duty privacy: a user is ONLY online & visible on the map when is_live = TRUE!
        const isOnlineNow = Boolean(row.is_live);
        const allowLocation = isOnlineNow && (isSelf || Boolean(row.share_with_approved));

        return {
          userId: Number(row.user_id),
          uuid: String(row.uuid || ''),
          displayName: String(row.display_name || row.email || 'Field User'),
          email: String(row.email || ''),
          organization: org,
          roleTitle: String(row.role_title || ''),
          relation,
          isSelf,
          isLive: isOnlineNow,
          isOnline: isOnlineNow,
          shareWithApproved: Boolean(row.share_with_approved),
          lat: allowLocation && row.lat !== null ? Number(row.lat) : null,
          lng: allowLocation && row.lng !== null ? Number(row.lng) : null,
          speedKmh: allowLocation ? Number(row.speed_kmh || 0) : 0,
          speedLimitKmh: allowLocation && row.speed_limit_kmh !== null ? Number(row.speed_limit_kmh) : null,
          headingDeg: allowLocation && row.heading_deg !== null ? Number(row.heading_deg) : null,
          compass: allowLocation ? String(row.compass || '') : '',
          lsd: allowLocation ? String(row.lsd || '') : '',
          roadName: allowLocation ? String(row.road_name || '') : '',
          trailPoints: allowLocation && Array.isArray(row.trail_points) ? row.trail_points : [],
          pins: allowLocation && Array.isArray(row.pins) ? row.pins : [],
          updatedAt: row.updated_at,
        };
      });

      res.json({ trackers, approvedDatasets });
    } catch (err) {
      console.error('[live/feed] error:', err);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load live feed.' });
    }
  });

  app.get('/api/v1/maps', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in to load your cloud-saved maps.' });
      return;
    }
    const r = await pool.query(
      'SELECT * FROM saved_maps WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 50',
      [user.id]
    );
    res.json({ maps: r.rows });
  });

  app.post('/api/v1/maps', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in to save maps to your account.' });
      return;
    }
    const m = req.body || {};
    const id = String(m.id || `map-${Date.now()}`);
    const r = await pool.query(
      `INSERT INTO saved_maps (id, user_id, title, description, tags, basemap, view_state, datasets, overlays, drawn_features)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9::jsonb,$10::jsonb)
       ON CONFLICT (id) DO UPDATE SET
         title = EXCLUDED.title, description = EXCLUDED.description, tags = EXCLUDED.tags,
         basemap = EXCLUDED.basemap, view_state = EXCLUDED.view_state,
         datasets = EXCLUDED.datasets, overlays = EXCLUDED.overlays, drawn_features = EXCLUDED.drawn_features
       RETURNING id, title, updated_at`,
      [
        id,
        user.id,
        String(m.title || 'Untitled Map'),
        String(m.description || ''),
        m.tags || [],
        String(m.basemap || 'osm'),
        JSON.stringify(m.view || { lat: 49.5, lng: 11.5, zoom: 5 }),
        JSON.stringify(m.datasets || []),
        JSON.stringify(m.overlays || []),
        JSON.stringify(m.drawnFeatures || []),
      ]
    );
    res.status(201).json({ map: r.rows[0] });
  });

  app.delete('/api/v1/maps/:id', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    await pool.query('DELETE FROM saved_maps WHERE id = $1 AND user_id = $2', [
      req.params.id,
      user.id,
    ]);
    res.json({ ok: true });
  });

  // ==================== Admin Dashboard API (Restricted to is_admin = TRUE) ====================

  async function requireAdmin(req: express.Request, res: express.Response): Promise<AuthUser | null> {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return null;
    }
    if (!user.isAdmin) {
      res.status(403).json({ error: 'Admin privileges required.' });
      return null;
    }
    return user;
  }

  app.get('/api/v1/admin/overview', async (req, res) => {
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    const pool = getPool();
    if (!pool) {
      res.status(503).json({ error: 'Database unavailable.' });
      return;
    }
    const [uCnt, mCnt, dCnt, gCnt, pSum] = await Promise.all([
      pool.query('SELECT COUNT(*)::int AS c FROM users'),
      pool.query('SELECT COUNT(*)::int AS c FROM saved_maps'),
      pool.query('SELECT COUNT(*)::int AS c FROM geo_datasets'),
      pool.query('SELECT COUNT(*)::int AS c FROM guest_credits'),
      pool.query("SELECT COALESCE(SUM(amount_cents), 0)::bigint AS total_cents, COUNT(*)::int AS count FROM payments WHERE status = 'succeeded'"),
    ]);
    res.json({
      totalUsers: uCnt.rows[0].c,
      totalSavedMaps: mCnt.rows[0].c,
      totalDatasets: dCnt.rows[0].c,
      totalGuestIps: gCnt.rows[0].c,
      revenueCents: Number(pSum.rows[0].total_cents || 0),
      succeededPayments: pSum.rows[0].count,
    });
  });

  app.get('/api/v1/admin/users', async (req, res) => {
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    const pool = getPool()!;
    await ensureDeliveryModuleTables();
    const r = await pool.query(
      `SELECT u.id, u.uuid, u.email, u.display_name, u.plan_id, u.credit_balance, u.credits_used_total,
              u.max_credits, u.storage_used_bytes, u.storage_limit_bytes, u.organization, u.role_title,
              u.country, u.is_admin, u.is_active, u.created_at,
              COALESCE(u.delivery_enabled, FALSE) AS delivery_enabled,
              s.status AS delivery_status,
              s.plan_tier AS delivery_plan_tier,
              s.seat_limit AS delivery_seat_limit,
              s.company_name AS delivery_company_name
       FROM users u
       LEFT JOIN company_module_subscriptions s ON s.owner_user_id = u.id AND s.module_id = 'delivery'
       ORDER BY u.created_at DESC LIMIT 200`
    );
    res.json({ users: r.rows });
  });

  app.post('/api/v1/admin/users/:id/delivery', async (req, res) => {
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    const pool = getPool()!;
    const targetId = Number(req.params.id);
    try {
      await ensureDeliveryModuleTables();
      const b = req.body || {};
      const active = Boolean(b.active);
      const uRes = await pool.query(`SELECT id, display_name, organization FROM users WHERE id = $1`, [targetId]);
      if (uRes.rows.length === 0) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      const targetUser = uRes.rows[0];

      if (!active) {
        await pool.query(`UPDATE users SET delivery_enabled = FALSE WHERE id = $1`, [targetId]);
        await pool.query(
          `UPDATE company_module_subscriptions SET status = 'canceled', updated_at = NOW()
           WHERE owner_user_id = $1 AND module_id = 'delivery'`,
          [targetId]
        );
        res.json({ ok: true, active: false });
        return;
      }

      await pool.query(`UPDATE users SET delivery_enabled = TRUE WHERE id = $1`, [targetId]);

      const planTier = b.planTier === 'fleet_pro' ? 'fleet_pro' : 'starter';
      const basePrice = planTier === 'fleet_pro' ? 149 : 49;
      const perUserPrice = planTier === 'fleet_pro' ? 20 : 25;
      const defaultSeats = planTier === 'fleet_pro' ? 6 : 2;
      const seatLimit = Math.max(defaultSeats, Math.min(200, Math.round(Number(b.seatLimit) || defaultSeats)));
      const companyName = String(b.companyName || targetUser.organization || `${targetUser.display_name} Dispatch`).trim().slice(0, 120);

      const upsert = await pool.query(
        `INSERT INTO company_module_subscriptions
          (owner_user_id, company_name, module_id, plan_tier, base_price_monthly, per_user_price, seat_limit, status, updated_at)
         VALUES ($1, $2, 'delivery', $3, $4, $5, $6, 'active', NOW())
         ON CONFLICT (owner_user_id, module_id)
         DO UPDATE SET
           company_name = EXCLUDED.company_name,
           plan_tier = EXCLUDED.plan_tier,
           base_price_monthly = EXCLUDED.base_price_monthly,
           per_user_price = EXCLUDED.per_user_price,
           seat_limit = EXCLUDED.seat_limit,
           status = 'active',
           updated_at = NOW()
         RETURNING id`,
        [targetId, companyName, planTier, basePrice, perUserPrice, seatLimit]
      );
      await pool.query(
        `INSERT INTO company_module_members (subscription_id, user_id, role)
         VALUES ($1, $2, 'dispatcher')
         ON CONFLICT (subscription_id, user_id) DO NOTHING`,
        [upsert.rows[0].id, targetId]
      );
      res.json({ ok: true, active: true, planTier, seatLimit });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to toggle Delivery Mode.' });
    }
  });

  app.patch('/api/v1/admin/users/:id', async (req, res) => {
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    const pool = getPool()!;
    const targetId = Number(req.params.id);
    const { planId, isActive, isAdmin } = req.body || {};

    const updates: string[] = [];
    const vals: unknown[] = [];
    let idx = 1;
    if (planId && ['free', 'payg', 'basic', 'standard', 'premium'].includes(planId)) {
      updates.push(`plan_id = $${idx++}`);
      vals.push(planId);
    }
    if (typeof isActive === 'boolean') {
      updates.push(`is_active = $${idx++}`);
      vals.push(isActive);
    }
    if (typeof isAdmin === 'boolean') {
      updates.push(`is_admin = $${idx++}`);
      vals.push(isAdmin);
    }
    if (updates.length === 0) {
      res.status(400).json({ error: 'No valid fields to update.' });
      return;
    }
    vals.push(targetId);
    const r = await pool.query(
      `UPDATE users SET ${updates.join(', ')} WHERE id = $${idx}
       RETURNING id, email, display_name, plan_id, credit_balance, is_admin, is_active`,
      vals
    );
    res.json({ user: r.rows[0] });
  });

  app.post('/api/v1/admin/users/:id/credits', async (req, res) => {
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    const pool = getPool()!;
    const targetId = Number(req.params.id);
    const amount = Math.round(Number(req.body?.amount || 0) * 100) / 100;
    const note = String(req.body?.note || `Admin credit adjustment by ${admin.email}`).slice(0, 120);
    if (!Number.isFinite(amount) || amount === 0) {
      res.status(400).json({ error: 'Provide a non-zero credit amount.' });
      return;
    }
    try {
      const txType = amount > 0 ? 'bonus' : 'spend';
      await pool.query(
        `INSERT INTO credit_transactions (user_id, tx_type, amount, action)
         VALUES ($1, $2, $3, $4)`,
        [targetId, txType, amount, note]
      );
      const u = await pool.query('SELECT id, email, credit_balance, max_credits FROM users WHERE id = $1', [targetId]);
      res.json({ user: u.rows[0] });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Credit adjustment failed.' });
    }
  });

  app.get('/api/v1/admin/payments', async (req, res) => {
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    const pool = getPool()!;
    const r = await pool.query(
      `SELECT p.id, p.provider, p.plan_id, p.amount_cents, p.currency, p.credits_granted, p.status, p.created_at,
              u.email, u.display_name
       FROM payments p JOIN users u ON u.id = p.user_id
       ORDER BY p.created_at DESC LIMIT 100`
    );
    res.json({ payments: r.rows });
  });

  app.get('/api/v1/admin/guests', async (req, res) => {
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    const pool = getPool()!;
    const r = await pool.query(
      'SELECT guest_key, balance, used_total, updated_at FROM guest_credits ORDER BY updated_at DESC LIMIT 100'
    );
    res.json({ guests: r.rows });
  });

  app.delete('/api/v1/admin/guests/:key', async (req, res) => {
    const admin = await requireAdmin(req, res);
    if (!admin) return;
    const pool = getPool()!;
    const key = decodeURIComponent(req.params.key);
    await pool.query('DELETE FROM guest_credits WHERE guest_key = $1', [key]);
    guestCreditAccounts.delete(key);
    res.json({ ok: true });
  });

  // ==================== OpenStreetMap OAuth2 Integration ====================

  app.get('/api/v1/osm/status', (req, res) => {
    const session = getOsmSession(req);
    res.json({
      configured: Boolean(OSM_CLIENT_ID && OSM_CLIENT_SECRET),
      redirectUri: OSM_REDIRECT_URI,
      authenticated: Boolean(session),
      user: session?.user ?? null,
      scope: session?.scope ?? null,
    });
  });

  app.get('/api/v1/osm/login', (_req, res) => {
    if (!OSM_CLIENT_ID || !OSM_CLIENT_SECRET) {
      res.status(500).json({ error: 'OSM_CLIENT_ID / OSM_CLIENT_SECRET not configured in .env' });
      return;
    }
    const state = crypto.randomBytes(16).toString('hex');
    pendingStates.set(state, Date.now());
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: OSM_CLIENT_ID,
      redirect_uri: OSM_REDIRECT_URI,
      scope: OSM_SCOPES,
      state,
    });
    res.redirect(`${OSM_AUTH_URL}?${params.toString()}`);
  });

  app.get('/api/v1/osm/callback', async (req, res) => {
    const code = String(req.query.code || '');
    const state = String(req.query.state || '');
    if (!code || !pendingStates.has(state)) {
      res.redirect('/?osm=error&reason=invalid_state');
      return;
    }
    pendingStates.delete(state);

    try {
      const tokenResp = await fetch(OSM_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: OSM_REDIRECT_URI,
          client_id: OSM_CLIENT_ID,
          client_secret: OSM_CLIENT_SECRET,
        }),
      });

      if (!tokenResp.ok) {
        res.redirect('/?osm=error&reason=token_exchange');
        return;
      }

      const tokenData = (await tokenResp.json()) as { access_token: string; scope?: string };
      const userResp = await fetch(`${OSM_API_BASE}/user/details.json`, {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      const userJson = (await userResp.json()) as {
        user?: { id: number; display_name: string; img?: { href?: string } };
      };

      const sid = crypto.randomBytes(24).toString('hex');
      osmSessions.set(sid, {
        accessToken: tokenData.access_token,
        scope: tokenData.scope || OSM_SCOPES,
        user: {
          id: userJson.user?.id ?? 0,
          displayName: userJson.user?.display_name ?? 'OSM Mapper',
          avatarUrl: userJson.user?.img?.href,
        },
      });

      res.setHeader(
        'Set-Cookie',
        `geocenter_osm_sid=${sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`
      );
      res.redirect('/?osm=connected');
    } catch {
      res.redirect('/?osm=error&reason=network');
    }
  });

  app.post('/api/v1/osm/logout', (req, res) => {
    const sid = parseCookie(req.headers.cookie, 'geocenter_osm_sid');
    if (sid) osmSessions.delete(sid);
    res.setHeader('Set-Cookie', 'geocenter_osm_sid=; Path=/; HttpOnly; Max-Age=0');
    res.json({ ok: true });
  });

  app.post('/api/v1/osm/upload-gpx', async (req, res) => {
    const session = getOsmSession(req);
    if (!session) {
      res.status(401).json({ error: 'Connect your OpenStreetMap account first.' });
      return;
    }
    const {
      gpxXml,
      fileName = 'track.gpx',
      description = 'Uploaded from My GeoCenter',
      tags = 'mygeocenter',
      visibility = 'identifiable',
    } = req.body || {};
    if (!gpxXml) {
      res.status(400).json({ error: 'Missing gpxXml content.' });
      return;
    }

    try {
      const form = new FormData();
      form.append('file', new Blob([gpxXml], { type: 'application/gpx+xml' }), fileName);
      form.append('description', description);
      form.append('tags', tags);
      form.append('visibility', visibility);

      const osmResp = await fetch(`${OSM_API_BASE}/gpx/create`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.accessToken}` },
        body: form,
      });
      const text = await osmResp.text();
      if (!osmResp.ok) {
        res.status(osmResp.status).json({ error: text || 'OSM GPX upload failed.' });
        return;
      }
      res.json({ ok: true, traceId: text.trim() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'GPX upload error' });
    }
  });

  app.post('/api/v1/osm/notes', async (req, res) => {
    const session = getOsmSession(req);
    if (!session) {
      res.status(401).json({ error: 'Connect your OpenStreetMap account first.' });
      return;
    }
    const { lat, lon, text } = req.body || {};
    if (!Number.isFinite(Number(lat)) || !Number.isFinite(Number(lon)) || !text) {
      res.status(400).json({ error: 'Provide lat, lon, and note text.' });
      return;
    }

    try {
      const params = new URLSearchParams({ lat: String(lat), lon: String(lon), text: String(text) });
      const osmResp = await fetch(`${OSM_API_BASE}/notes.json?${params.toString()}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.accessToken}` },
      });
      const data = await osmResp.json();
      if (!osmResp.ok) {
        res.status(osmResp.status).json({ error: data });
        return;
      }
      res.json({ ok: true, note: data });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'OSM Note creation failed' });
    }
  });

  // ==================== Account-to-Account Connect & Live Sharing (Web / iPhone / Android PWA) ====================

  let connectTablesReady = false;
  async function ensureConnectTables() {
    const pool = getPool();
    if (!pool || connectTablesReady) return;
    await pool.query(`
      CREATE TABLE IF NOT EXISTS account_connections (
        id BIGSERIAL PRIMARY KEY,
        requester_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        recipient_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (requester_id, recipient_id)
      );
      CREATE TABLE IF NOT EXISTS shared_items (
        id BIGSERIAL PRIMARY KEY,
        sender_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        recipient_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        item_type TEXT NOT NULL CHECK (item_type IN ('location', 'dataset', 'project', 'note')),
        title TEXT NOT NULL,
        message TEXT NOT NULL DEFAULT '',
        payload JSONB NOT NULL DEFAULT '{}'::jsonb,
        is_read BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_shared_items_recipient ON shared_items(recipient_id, created_at DESC);
    `);
    connectTablesReady = true;
  }

  app.get('/api/v1/connect/summary', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in to connect and share across accounts.' });
      return;
    }
    try {
      await ensureConnectTables();
      const [connRes, inboxRes, sentRes] = await Promise.all([
        pool.query(
          `SELECT c.id, c.requester_id, c.recipient_id, c.status, c.created_at,
                  u.id AS partner_id, u.uuid AS partner_uuid, u.email AS partner_email,
                  u.display_name AS partner_name, COALESCE(u.organization, '') AS partner_org
           FROM account_connections c
           JOIN users u ON u.id = CASE WHEN c.requester_id = $1 THEN c.recipient_id ELSE c.requester_id END
           WHERE (c.requester_id = $1 OR c.recipient_id = $1) AND c.status != 'declined'
           ORDER BY c.updated_at DESC`,
          [user.id]
        ),
        pool.query(
          `SELECT s.id, s.item_type, s.title, s.message, s.payload, s.is_read, s.created_at,
                  u.display_name AS sender_name, u.email AS sender_email
           FROM shared_items s
           JOIN users u ON u.id = s.sender_id
           WHERE s.recipient_id = $1
           ORDER BY s.created_at DESC
           LIMIT 50`,
          [user.id]
        ),
        pool.query(
          `SELECT s.id, s.item_type, s.title, s.message, s.created_at,
                  u.display_name AS recipient_name, u.email AS recipient_email
           FROM shared_items s
           JOIN users u ON u.id = s.recipient_id
           WHERE s.sender_id = $1
           ORDER BY s.created_at DESC
           LIMIT 30`,
          [user.id]
        ),
      ]);

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const connections = connRes.rows.map((r: any) => ({
        id: Number(r.id),
        status: r.status,
        direction: Number(r.requester_id) === user.id ? 'outgoing' : 'incoming',
        partnerId: Number(r.partner_id),
        partnerUuid: String(r.partner_uuid || ''),
        partnerEmail: r.partner_email,
        partnerName: r.partner_name,
        partnerOrg: r.partner_org,
        createdAt: r.created_at,
      }));

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const inbox = inboxRes.rows.map((r: any) => ({
        id: Number(r.id),
        itemType: r.item_type,
        title: r.title,
        message: r.message,
        payload: r.payload,
        isRead: Boolean(r.is_read),
        createdAt: r.created_at,
        senderName: r.sender_name,
        senderEmail: r.sender_email,
      }));

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const sent = sentRes.rows.map((r: any) => ({
        id: Number(r.id),
        itemType: r.item_type,
        title: r.title,
        message: r.message,
        createdAt: r.created_at,
        recipientName: r.recipient_name,
        recipientEmail: r.recipient_email,
      }));

      res.json({
        connections,
        inbox,
        sent,
        unreadCount: inbox.filter((x) => !x.isRead).length,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Could not load connections.' });
    }
  });

  app.post('/api/v1/connect/request', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const target = String(req.body?.target || '').trim();
    if (!target) {
      res.status(400).json({ error: 'Enter a teammate email or Account UUID.' });
      return;
    }
    try {
      await ensureConnectTables();
      const found = await pool.query(
        `SELECT id, email, display_name FROM users
         WHERE LOWER(email) = LOWER($1) OR uuid::text = $1
         LIMIT 1`,
        [target]
      );
      if (found.rows.length === 0) {
        res.status(404).json({ error: 'No My GeoCenter account found with that email or Account UUID.' });
        return;
      }
      const partner = found.rows[0];
      if (Number(partner.id) === user.id) {
        res.status(400).json({ error: 'You cannot connect with your own account.' });
        return;
      }

      // Check if an inverse pending request exists — auto-accept if so
      const inverse = await pool.query(
        `SELECT id, status FROM account_connections WHERE requester_id = $1 AND recipient_id = $2`,
        [partner.id, user.id]
      );
      if (inverse.rows.length > 0) {
        await pool.query(
          `UPDATE account_connections SET status = 'accepted', updated_at = NOW() WHERE id = $1`,
          [inverse.rows[0].id]
        );
        res.json({ ok: true, status: 'accepted', partnerName: partner.display_name });
        return;
      }

      await pool.query(
        `INSERT INTO account_connections (requester_id, recipient_id, status)
         VALUES ($1, $2, 'pending')
         ON CONFLICT (requester_id, recipient_id)
         DO UPDATE SET status = CASE WHEN account_connections.status = 'accepted' THEN 'accepted' ELSE 'pending' END, updated_at = NOW()`,
        [user.id, partner.id]
      );
      res.json({ ok: true, status: 'pending', partnerName: partner.display_name });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Connection request failed.' });
    }
  });

  app.post('/api/v1/connect/respond', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const connectionId = Number(req.body?.connectionId);
    const action = req.body?.action === 'accept' ? 'accepted' : 'declined';
    try {
      await ensureConnectTables();
      await pool.query(
        `UPDATE account_connections SET status = $1, updated_at = NOW()
         WHERE id = $2 AND recipient_id = $3`,
        [action, connectionId, user.id]
      );
      res.json({ ok: true, status: action });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Could not update connection.' });
    }
  });

  app.delete('/api/v1/connect/:id', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    try {
      await ensureConnectTables();
      await pool.query(
        `DELETE FROM account_connections WHERE id = $1 AND (requester_id = $2 OR recipient_id = $2)`,
        [Number(req.params.id), user.id]
      );
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Could not remove connection.' });
    }
  });

  app.post('/api/v1/connect/share', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const { recipientId, itemType, title, message = '', payload = {} } = req.body || {};
    if (!recipientId || !itemType || !title) {
      res.status(400).json({ error: 'Missing recipientId, itemType, or title.' });
      return;
    }
    try {
      await ensureConnectTables();
      // Verify accepted connection
      const conn = await pool.query(
        `SELECT id FROM account_connections
         WHERE status = 'accepted'
           AND ((requester_id = $1 AND recipient_id = $2) OR (requester_id = $2 AND recipient_id = $1))
         LIMIT 1`,
        [user.id, Number(recipientId)]
      );
      if (conn.rows.length === 0) {
        res.status(403).json({ error: 'You must have an accepted connection with this account first.' });
        return;
      }
      const inserted = await pool.query(
        `INSERT INTO shared_items (sender_id, recipient_id, item_type, title, message, payload)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)
         RETURNING id, created_at`,
        [user.id, Number(recipientId), String(itemType), String(title).slice(0, 140), String(message).slice(0, 500), JSON.stringify(payload)]
      );
      res.json({ ok: true, id: Number(inserted.rows[0].id), createdAt: inserted.rows[0].created_at });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Share failed.' });
    }
  });

  app.post('/api/v1/connect/items/:id/read', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    try {
      await ensureConnectTables();
      await pool.query(
        `UPDATE shared_items SET is_read = TRUE WHERE id = $1 AND recipient_id = $2`,
        [Number(req.params.id), user.id]
      );
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Could not mark read.' });
    }
  });

  // ==================== MODULES: DELIVERY & LIVE DISPATCH (PAID MONTHLY) ====================
  // Real road-network driving distance, driving hours & polyline via OSRM (not crow-flies!)
  const osrmRouteCache = new Map<
    string,
    { distanceKm: number; durationHours: number; geometry: [number, number][]; ts: number }
  >();

  app.get('/api/v1/roads/route', async (req, res) => {
    const fromLat = Number(req.query.fromLat);
    const fromLng = Number(req.query.fromLng);
    const toLat = Number(req.query.toLat);
    const toLng = Number(req.query.toLng);
    if (
      !Number.isFinite(fromLat) ||
      !Number.isFinite(fromLng) ||
      !Number.isFinite(toLat) ||
      !Number.isFinite(toLng)
    ) {
      res.status(400).json({ error: 'Valid fromLat, fromLng, toLat, toLng required.' });
      return;
    }

    const key = `${fromLat.toFixed(4)},${fromLng.toFixed(4)}->${toLat.toFixed(4)},${toLng.toFixed(4)}`;
    const hit = osrmRouteCache.get(key);
    if (hit && Date.now() - hit.ts < 30 * 60 * 1000) {
      res.json({
        distanceKm: hit.distanceKm,
        durationHours: hit.durationHours,
        geometry: hit.geometry,
        source: 'osrm',
      });
      return;
    }

    try {
      const url = `https://router.project-osrm.org/route/v1/driving/${fromLng.toFixed(5)},${fromLat.toFixed(5)};${toLng.toFixed(5)},${toLat.toFixed(5)}?overview=full&geometries=geojson`;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 6500);
      const r = await fetch(url, {
        signal: ctrl.signal,
        headers: { 'User-Agent': 'MyGeoCenter/1.0' },
      });
      clearTimeout(timer);
      if (r.ok) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const data = (await r.json()) as any;
        const route = data?.routes?.[0];
        if (route && Number.isFinite(route.distance) && Number.isFinite(route.duration)) {
          const distanceKm = Math.round((Number(route.distance) / 1000) * 100) / 100;
          const durationHours = Math.round((Number(route.duration) / 3600) * 100) / 100;
          const rawCoords: [number, number][] = Array.isArray(route.geometry?.coordinates)
            ? route.geometry.coordinates.map((c: number[]) => [Number(c[1]), Number(c[0])] as [number, number])
            : [
                [fromLat, fromLng],
                [toLat, toLng],
              ];
          osrmRouteCache.set(key, { distanceKm, durationHours, geometry: rawCoords, ts: Date.now() });
          if (osrmRouteCache.size > 400) {
            const firstKey = osrmRouteCache.keys().next().value;
            if (firstKey) osrmRouteCache.delete(firstKey);
          }
          res.json({ distanceKm, durationHours, geometry: rawCoords, source: 'osrm' });
          return;
        }
      }
    } catch {
      // fall through to haversine road-factor fallback
    }

    const R = 6371;
    const dLat = ((toLat - fromLat) * Math.PI) / 180;
    const dLng = ((toLng - fromLng) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos((fromLat * Math.PI) / 180) * Math.cos((toLat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
    const distanceKm = Math.round(2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 1.28 * 100) / 100;
    const durationHours = Math.round((distanceKm / 80) * 100) / 100;
    res.json({
      distanceKm,
      durationHours,
      geometry: [
        [fromLat, fromLng],
        [toLat, toLng],
      ],
      source: 'fallback',
    });
  });
  let deliveryTablesReady = false;
  async function ensureDeliveryModuleTables() {
    if (deliveryTablesReady) return;
    const pool = getPool();
    if (!pool) return;
    await pool.query(`
      CREATE TABLE IF NOT EXISTS company_module_subscriptions (
        id                  BIGSERIAL PRIMARY KEY,
        owner_user_id       BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        company_name        TEXT NOT NULL DEFAULT '',
        module_id           TEXT NOT NULL DEFAULT 'delivery',
        plan_tier           TEXT NOT NULL DEFAULT 'starter',
        base_price_monthly  NUMERIC(10, 2) NOT NULL DEFAULT 49.00,
        per_user_price      NUMERIC(10, 2) NOT NULL DEFAULT 25.00,
        seat_limit          INTEGER NOT NULL DEFAULT 2,
        status              TEXT NOT NULL DEFAULT 'active',
        created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (owner_user_id, module_id)
      );

      CREATE TABLE IF NOT EXISTS company_module_members (
        id                  BIGSERIAL PRIMARY KEY,
        subscription_id     BIGINT NOT NULL REFERENCES company_module_subscriptions(id) ON DELETE CASCADE,
        user_id             BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role                TEXT NOT NULL DEFAULT 'driver',
        added_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (subscription_id, user_id)
      );

      CREATE TABLE IF NOT EXISTS deliveries (
        id                  BIGSERIAL PRIMARY KEY,
        subscription_id     BIGINT REFERENCES company_module_subscriptions(id) ON DELETE CASCADE,
        company_name        TEXT NOT NULL DEFAULT '',
        invoice_number      TEXT NOT NULL,
        created_by_user_id  BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        assigned_user_id    BIGINT REFERENCES users(id) ON DELETE SET NULL,
        customer_name       TEXT NOT NULL,
        customer_contact    TEXT NOT NULL DEFAULT '',
        pickup_address      TEXT NOT NULL DEFAULT '',
        pickup_lsd          TEXT NOT NULL DEFAULT '',
        pickup_lat          DOUBLE PRECISION,
        pickup_lng          DOUBLE PRECISION,
        dropoff_address     TEXT NOT NULL DEFAULT '',
        dropoff_lsd         TEXT NOT NULL DEFAULT '',
        dropoff_lat         DOUBLE PRECISION,
        dropoff_lng         DOUBLE PRECISION,
        item_description    TEXT NOT NULL DEFAULT '',
        notes               TEXT NOT NULL DEFAULT '',
        status              TEXT NOT NULL DEFAULT 'dispatched',
        rate_per_km         NUMERIC(10, 2) NOT NULL DEFAULT 2.25,
        rate_per_hour       NUMERIC(10, 2) NOT NULL DEFAULT 95.00,
        flat_fee            NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
        tax_rate            NUMERIC(5, 2) NOT NULL DEFAULT 5.00,
        tracked_km          NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
        tracked_hours       NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
        invoice_total       NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
        started_at          TIMESTAMPTZ,
        completed_at        TIMESTAMPTZ,
        created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_deliveries_sub ON deliveries(subscription_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_deliveries_assigned ON deliveries(assigned_user_id, status);
      ALTER TABLE users ADD COLUMN IF NOT EXISTS delivery_enabled BOOLEAN NOT NULL DEFAULT FALSE;
      UPDATE users SET delivery_enabled = TRUE WHERE LOWER(email) = 'asargeant8484@gmail.com';
      ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS po_number TEXT NOT NULL DEFAULT '';
      ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS priority TEXT NOT NULL DEFAULT 'standard';
      ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS requested_by_company TEXT NOT NULL DEFAULT '';
      ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS requested_by_email TEXT NOT NULL DEFAULT '';
      ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS placards_required BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS placard_classes TEXT NOT NULL DEFAULT '';
      ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS sds_sheets JSONB NOT NULL DEFAULT '[]'::jsonb;
      ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS driver_ack_at TIMESTAMPTZ;
      ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'unpaid';
      ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS invoice_sent_at TIMESTAMPTZ;
      ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS invoice_sent_to TEXT NOT NULL DEFAULT '';
      ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS invoice_due_date TIMESTAMPTZ;
      ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS archived BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS delivery_photos JSONB NOT NULL DEFAULT '[]'::jsonb;
      ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS picked_up_at TIMESTAMPTZ;
      ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS required_by TIMESTAMPTZ;
      ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS scheduled_pickup_at TIMESTAMPTZ;
      ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS scheduled_dropoff_at TIMESTAMPTZ;
      ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS commission_type TEXT;
      ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS commission_value NUMERIC(10, 2);
      ALTER TABLE company_module_members ADD COLUMN IF NOT EXISTS commission_type TEXT;
      ALTER TABLE company_module_members ADD COLUMN IF NOT EXISTS commission_value NUMERIC(10, 2);
      ALTER TABLE company_module_members ADD COLUMN IF NOT EXISTS vehicle_type TEXT NOT NULL DEFAULT '';
      ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS requested_vehicle_type TEXT NOT NULL DEFAULT '';
      ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS quote_status TEXT NOT NULL DEFAULT 'approved';
      ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS quote_approved_at TIMESTAMPTZ;
      ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS quote_notes TEXT NOT NULL DEFAULT '';
      ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS delivery_window_start TIMESTAMPTZ;
      ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS delivery_window_end TIMESTAMPTZ;
      ALTER TABLE company_module_subscriptions ADD COLUMN IF NOT EXISTS portal_code TEXT;
      ALTER TABLE company_module_subscriptions ADD COLUMN IF NOT EXISTS pricing_config JSONB;
      CREATE TABLE IF NOT EXISTS delivery_driver_alerts (
        id               BIGSERIAL PRIMARY KEY,
        user_id          BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        delivery_id      BIGINT,
        alert_type       TEXT NOT NULL DEFAULT 'removed',
        invoice_number   TEXT NOT NULL DEFAULT '',
        customer_name    TEXT NOT NULL DEFAULT '',
        pickup_address   TEXT NOT NULL DEFAULT '',
        pickup_lsd       TEXT NOT NULL DEFAULT '',
        dropoff_address  TEXT NOT NULL DEFAULT '',
        dropoff_lsd      TEXT NOT NULL DEFAULT '',
        reason           TEXT NOT NULL DEFAULT '',
        removed_by_name  TEXT NOT NULL DEFAULT 'Dispatch',
        acknowledged_at  TIMESTAMPTZ,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_delivery_driver_alerts_user ON delivery_driver_alerts(user_id, acknowledged_at);
      CREATE TABLE IF NOT EXISTS delivery_rest_blocks (
        id                 BIGSERIAL PRIMARY KEY,
        subscription_id    BIGINT REFERENCES company_module_subscriptions(id) ON DELETE CASCADE,
        user_id            BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
        start_at           TIMESTAMPTZ NOT NULL,
        end_at             TIMESTAMPTZ NOT NULL,
        rest_type          TEXT NOT NULL DEFAULT 'hos_rest',
        notes              TEXT NOT NULL DEFAULT '',
        created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_delivery_rest_blocks_sub ON delivery_rest_blocks(subscription_id, start_at);
      CREATE INDEX IF NOT EXISTS idx_delivery_rest_blocks_user ON delivery_rest_blocks(user_id, start_at);
    `);
    deliveryTablesReady = true;
  }

  function normalizeDeliveryPhotos(raw: unknown) {
    if (!Array.isArray(raw)) return [];
    const out: {
      id: string;
      name: string;
      caption: string;
      dataUrl: string;
      takenAt: string;
      uploadedBy: string;
      lat?: number | null;
      lng?: number | null;
      lsd?: string;
      includeOnInvoice: boolean;
    }[] = [];
    for (let i = 0; i < Math.min(raw.length, 12); i++) {
      const item = raw[i];
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const dataUrl = typeof r.dataUrl === 'string' && r.dataUrl.startsWith('data:image/') && r.dataUrl.length <= 2_500_000
        ? r.dataUrl
        : '';
      if (!dataUrl) continue;
      out.push({
        id: String(r.id || `pod-${Date.now()}-${i}`).slice(0, 64),
        name: String(r.name || `Delivery Photo ${i + 1}`).slice(0, 120),
        caption: String(r.caption || '').slice(0, 200),
        dataUrl,
        takenAt: String(r.takenAt || new Date().toISOString()),
        uploadedBy: String(r.uploadedBy || 'Driver').slice(0, 80),
        lat: Number.isFinite(Number(r.lat)) ? Number(r.lat) : null,
        lng: Number.isFinite(Number(r.lng)) ? Number(r.lng) : null,
        lsd: String(r.lsd || '').slice(0, 40),
        includeOnInvoice: r.includeOnInvoice !== false,
      });
    }
    return out;
  }

  function normalizeSdsSheets(raw: unknown) {
    if (!Array.isArray(raw)) return [];
    const out: { id: string; name: string; mimeType: string; dataUrl?: string; url?: string; sizeBytes?: number }[] = [];
    for (let i = 0; i < Math.min(raw.length, 6); i++) {
      const item = raw[i];
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const name = String(r.name || `SDS Sheet ${i + 1}`).trim().slice(0, 140);
      const mimeType = String(r.mimeType || 'application/pdf').slice(0, 80);
      const dataUrl = typeof r.dataUrl === 'string' && r.dataUrl.startsWith('data:') && r.dataUrl.length <= 4_500_000
        ? r.dataUrl
        : undefined;
      const url = typeof r.url === 'string' && /^https?:\/\//i.test(r.url.trim())
        ? r.url.trim().slice(0, 500)
        : undefined;
      if (!dataUrl && !url) continue;
      out.push({
        id: String(r.id || `sds-${Date.now()}-${i}`).slice(0, 64),
        name,
        mimeType,
        ...(dataUrl ? { dataUrl } : {}),
        ...(url ? { url } : {}),
        ...(Number.isFinite(Number(r.sizeBytes)) ? { sizeBytes: Number(r.sizeBytes) } : {}),
      });
    }
    return out;
  }

  const DEFAULT_COMPANY_PRICING = {
    distanceUnit: 'km',
    distanceRateActive: true,
    distanceRate: 2.25,
    hourlyRateActive: true,
    hourlyRate: 95.0,
    flatFeeActive: false,
    flatFee: 50.0,
    taxRateActive: true,
    taxRate: 5.0,
    driverCommissionType: 'percent',
    driverCommissionValue: 30,
    surcharges: [
      { id: 'fuel', name: 'Fuel Surcharge', type: 'percent', amount: 12, active: false },
      { id: 'hotshot', name: 'Rush / Hotshot Surcharge', type: 'flat', amount: 50, active: false },
      { id: 'afterhours', name: 'After-Hours / Weekend', type: 'flat', amount: 75, active: false },
    ],
    customItems: [
      { id: 'wait', name: 'Standby / Wait Time', unit: 'per_hour', amount: 85, active: false },
    ],
  };

  function normalizePricingConfig(raw: unknown) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const b = (raw && typeof raw === 'object' ? raw : {}) as any;
    return {
      distanceUnit: b.distanceUnit === 'mile' ? 'mile' : 'km',
      distanceRateActive: b.distanceRateActive !== false,
      distanceRate: Number.isFinite(Number(b.distanceRate)) ? Math.max(0, Number(b.distanceRate)) : 2.25,
      hourlyRateActive: b.hourlyRateActive !== false,
      hourlyRate: Number.isFinite(Number(b.hourlyRate)) ? Math.max(0, Number(b.hourlyRate)) : 95,
      flatFeeActive: Boolean(b.flatFeeActive),
      flatFee: Number.isFinite(Number(b.flatFee)) ? Math.max(0, Number(b.flatFee)) : 50,
      taxRateActive: b.taxRateActive !== false,
      taxRate: Number.isFinite(Number(b.taxRate)) ? Math.max(0, Number(b.taxRate)) : 5,
      driverCommissionType: b.driverCommissionType === 'flat' ? 'flat' : 'percent',
      driverCommissionValue:
        b.driverCommissionValue !== undefined &&
        b.driverCommissionValue !== null &&
        b.driverCommissionValue !== '' &&
        Number.isFinite(Number(b.driverCommissionValue))
          ? Math.max(0, Number(b.driverCommissionValue))
          : 30,
      surcharges: Array.isArray(b.surcharges)
        ? b.surcharges.slice(0, 20).map((s: Record<string, unknown>, i: number) => ({
            id: String(s.id || `sur-${i}`),
            name: String(s.name || 'Surcharge').slice(0, 80),
            type: s.type === 'percent' ? 'percent' : 'flat',
            amount: Number.isFinite(Number(s.amount)) ? Math.max(0, Number(s.amount)) : 0,
            active: Boolean(s.active),
          }))
        : DEFAULT_COMPANY_PRICING.surcharges,
      customItems: Array.isArray(b.customItems)
        ? b.customItems.slice(0, 20).map((c: Record<string, unknown>, i: number) => ({
            id: String(c.id || `cust-${i}`),
            name: String(c.name || 'Custom Item').slice(0, 80),
            unit: ['flat', 'per_km', 'per_mile', 'per_hour'].includes(String(c.unit)) ? String(c.unit) : 'flat',
            amount: Number.isFinite(Number(c.amount)) ? Math.max(0, Number(c.amount)) : 0,
            active: Boolean(c.active),
          }))
        : DEFAULT_COMPANY_PRICING.customItems,
      customerCommissions: Array.isArray(b.customerCommissions)
        ? b.customerCommissions
            .slice(0, 50)
            .map((c: Record<string, unknown>, i: number) => ({
              id: String(c.id || `cc-${i}`),
              customerName: String(c.customerName || '').trim().slice(0, 140),
              type: c.type === 'flat' ? 'flat' : 'percent',
              value: Number.isFinite(Number(c.value)) ? Math.max(0, Number(c.value)) : 0,
              active: c.active !== false,
            }))
            .filter((c: { customerName: string }) => c.customerName)
        : [],
    };
  }

  type CommissionRule = { type: 'percent' | 'flat'; value: number; source: 'delivery' | 'customer' | 'member' | 'company' };

  // Priority: Delivery override → Customer rule → Team member rate → Company default
  function resolveCommissionRule(
    delivery: { commission_type?: unknown; commission_value?: unknown; customer_name?: unknown },
    member: { commission_type?: unknown; commission_value?: unknown } | null | undefined,
    pricingCfg: ReturnType<typeof normalizePricingConfig>
  ): CommissionRule {
    const asRule = (t: unknown, v: unknown, source: CommissionRule['source']): CommissionRule | null => {
      if (t === null || t === undefined || v === null || v === undefined || v === '') return null;
      const num = Number(v);
      if (!Number.isFinite(num)) return null;
      return { type: t === 'flat' ? 'flat' : 'percent', value: Math.max(0, num), source };
    };
    const fromDelivery = asRule(delivery.commission_type, delivery.commission_value, 'delivery');
    if (fromDelivery) return fromDelivery;
    const cust = String(delivery.customer_name || '').trim().toLowerCase();
    if (cust) {
      const match = (pricingCfg.customerCommissions || []).find(
        (c: { customerName: string; active: boolean }) => c.active && c.customerName.trim().toLowerCase() === cust
      );
      if (match) return { type: match.type === 'flat' ? 'flat' : 'percent', value: Number(match.value) || 0, source: 'customer' };
    }
    const fromMember = member ? asRule(member.commission_type, member.commission_value, 'member') : null;
    if (fromMember) return fromMember;
    return {
      type: pricingCfg.driverCommissionType === 'flat' ? 'flat' : 'percent',
      value: Number(pricingCfg.driverCommissionValue) || 0,
      source: 'company',
    };
  }

  async function getDeliveryRole(
    pool: NonNullable<ReturnType<typeof getPool>>,
    user: { id: number; isAdmin?: boolean },
    sub: { id: unknown; owner_user_id: unknown } | null
  ): Promise<'owner' | 'dispatcher' | 'driver' | 'hotshot'> {
    if (user.isAdmin || (sub && Number(sub.owner_user_id) === user.id)) return 'owner';
    if (!sub) return 'driver';
    const roleRes = await pool.query(
      `SELECT role FROM company_module_members WHERE subscription_id = $1 AND user_id = $2 LIMIT 1`,
      [sub.id, user.id]
    );
    const r = String(roleRes.rows[0]?.role || 'driver').toLowerCase();
    if (r === 'dispatcher') return 'dispatcher';
    if (r === 'hotshot') return 'hotshot';
    return 'driver';
  }

  function computeInvoiceTotal(
    flatFee: number,
    trackedKm: number,
    ratePerKm: number,
    trackedHours: number,
    ratePerHour: number,
    taxRate: number
  ): number {
    const subtotal =
      (Number.isFinite(flatFee) ? flatFee : 0) +
      (Number.isFinite(trackedKm) ? trackedKm : 0) * (Number.isFinite(ratePerKm) ? ratePerKm : 0) +
      (Number.isFinite(trackedHours) ? trackedHours : 0) * (Number.isFinite(ratePerHour) ? ratePerHour : 0);
    const total = subtotal * (1 + (Number.isFinite(taxRate) ? taxRate : 0) / 100);
    return Math.round(total * 100) / 100;
  }

  function computeDriverCommission(
    flatFee: number,
    trackedKm: number,
    ratePerKm: number,
    trackedHours: number,
    ratePerHour: number,
    pricingCfg: { driverCommissionType?: string; driverCommissionValue?: number } | CommissionRule,
    fallbackInvoiceTotal = 0,
    fallbackTaxRate = 0
  ): number {
    if (pricingCfg && 'source' in pricingCfg) {
      pricingCfg = { driverCommissionType: pricingCfg.type, driverCommissionValue: pricingCfg.value };
    }
    let subtotal =
      (Number.isFinite(flatFee) ? flatFee : 0) +
      (Number.isFinite(trackedKm) ? trackedKm : 0) * (Number.isFinite(ratePerKm) ? ratePerKm : 0) +
      (Number.isFinite(trackedHours) ? trackedHours : 0) * (Number.isFinite(ratePerHour) ? ratePerHour : 0);
    if (subtotal <= 0 && Number.isFinite(fallbackInvoiceTotal) && fallbackInvoiceTotal > 0) {
      const taxFactor = 1 + (Number.isFinite(fallbackTaxRate) ? Math.max(0, fallbackTaxRate) : 0) / 100;
      subtotal = fallbackInvoiceTotal / taxFactor;
    }
    const rawVal = pricingCfg?.driverCommissionValue;
    const val =
      rawVal !== undefined && rawVal !== null && Number.isFinite(Number(rawVal))
        ? Math.max(0, Number(rawVal))
        : 30;
    if (pricingCfg?.driverCommissionType === 'flat') {
      return Math.round(val * 100) / 100;
    }
    return Math.round(subtotal * (val / 100) * 100) / 100;
  }

  async function findUserDeliverySubscription(pool: NonNullable<ReturnType<typeof getPool>>, userId: number, org: string) {
    await ensureConnectTables();
    // Match owned subscription, direct member seat, same company/organization,
    // accepted Account Connect teammate of the owner/team, OR any delivery assigned to this user!
    const direct = await pool.query(
      `SELECT s.*
       FROM company_module_subscriptions s
       JOIN users u_owner ON u_owner.id = s.owner_user_id
       LEFT JOIN company_module_members m ON m.subscription_id = s.id AND m.user_id = $1
       WHERE s.module_id = 'delivery' AND s.status IN ('active', 'trial')
         AND (
           s.owner_user_id = $1
           OR m.user_id = $1
           OR ($2 <> '' AND LOWER(TRIM(s.company_name)) = LOWER($2))
           OR ($2 <> '' AND LOWER(TRIM(COALESCE(u_owner.organization, ''))) = LOWER($2))
           OR EXISTS (
             SELECT 1 FROM account_connections c
             WHERE c.status = 'accepted'
               AND (
                 (c.requester_id = $1 AND c.recipient_id = s.owner_user_id)
                 OR (c.recipient_id = $1 AND c.requester_id = s.owner_user_id)
                 OR EXISTS (
                   SELECT 1 FROM company_module_members tm
                   WHERE tm.subscription_id = s.id
                     AND ((c.requester_id = $1 AND c.recipient_id = tm.user_id)
                       OR (c.recipient_id = $1 AND c.requester_id = tm.user_id))
                 )
               )
           )
           OR EXISTS (
             SELECT 1 FROM deliveries d
             WHERE d.subscription_id = s.id AND d.assigned_user_id = $1
           )
         )
       ORDER BY (s.owner_user_id = $1) DESC, (m.user_id = $1) DESC, s.created_at DESC
       LIMIT 1`,
      [userId, org.trim()]
    );
    if (direct.rows[0]) return direct.rows[0];

    // Also auto-provision if a connected teammate or same-company leader has delivery_enabled = TRUE in users table
    const teamLeader = await pool.query(
      `SELECT u.id, u.display_name, u.organization
       FROM users u
       WHERE u.delivery_enabled = TRUE
         AND u.is_active = TRUE
         AND (
           ($2 <> '' AND LOWER(TRIM(COALESCE(u.organization, ''))) = LOWER($2))
           OR EXISTS (
             SELECT 1 FROM account_connections c
             WHERE c.status = 'accepted'
               AND ((c.requester_id = $1 AND c.recipient_id = u.id) OR (c.recipient_id = $1 AND c.requester_id = u.id))
           )
         )
       LIMIT 1`,
      [userId, org.trim()]
    );
    if (teamLeader.rows[0]) {
      const ldr = teamLeader.rows[0];
      const defaultCompany = String(ldr.organization || '').trim() || `${ldr.display_name} Dispatch`;
      const ins = await pool.query(
        `INSERT INTO company_module_subscriptions
          (owner_user_id, company_name, module_id, plan_tier, base_price_monthly, per_user_price, seat_limit, status, updated_at)
         VALUES ($1, $2, 'delivery', 'fleet_pro', 149, 20, 10, 'active', NOW())
         ON CONFLICT (owner_user_id, module_id)
         DO UPDATE SET status = 'active', updated_at = NOW()
         RETURNING *`,
        [ldr.id, defaultCompany]
      );
      return ins.rows[0] || null;
    }

    return null;
  }

  app.get('/api/v1/modules/delivery/overview', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    try {
      await ensureDeliveryModuleTables();
      await ensureLastSeenColumn(pool);
      await ensureConnectTables();

      const meRow = await pool.query(`SELECT organization, delivery_enabled FROM users WHERE id = $1`, [user.id]);
      const myOrg = String(meRow.rows[0]?.organization || '').trim();
      const deliveryFlag = Boolean(meRow.rows[0]?.delivery_enabled);
      let sub = await findUserDeliverySubscription(pool, user.id, myOrg);

      // If delivery_enabled toggle is ON in the database for this user, auto-provision their active company plan
      if (!sub && deliveryFlag) {
        const defaultCompany = myOrg || `${user.displayName} Dispatch`;
        const ins = await pool.query(
          `INSERT INTO company_module_subscriptions
            (owner_user_id, company_name, module_id, plan_tier, base_price_monthly, per_user_price, seat_limit, status, updated_at)
           VALUES ($1, $2, 'delivery', 'fleet_pro', 149, 20, 10, 'active', NOW())
           ON CONFLICT (owner_user_id, module_id)
           DO UPDATE SET status = 'active', updated_at = NOW()
           RETURNING *`,
          [user.id, defaultCompany]
        );
        sub = ins.rows[0];
        await pool.query(
          `INSERT INTO company_module_members (subscription_id, user_id, role)
           VALUES ($1, $2, 'dispatcher')
           ON CONFLICT (subscription_id, user_id) DO NOTHING`,
          [sub.id, user.id]
        );
      }

      // Fetch online/team users eligible for live dispatch (module members + connected accounts + same company)
      const teamRes = await pool.query(
        `SELECT
            u.id AS user_id,
            u.uuid,
            u.display_name,
            u.email,
            u.organization,
            u.last_seen_at,
            COALESCE(
              (SELECT m.role FROM company_module_members m WHERE m.user_id = u.id AND $2::bigint IS NOT NULL AND m.subscription_id = $2::bigint LIMIT 1),
              CASE WHEN u.id = $1 THEN 'owner' ELSE 'driver' END
            ) AS module_role,
            (SELECT m.commission_type FROM company_module_members m WHERE m.user_id = u.id AND $2::bigint IS NOT NULL AND m.subscription_id = $2::bigint LIMIT 1) AS member_commission_type,
            (SELECT m.commission_value FROM company_module_members m WHERE m.user_id = u.id AND $2::bigint IS NOT NULL AND m.subscription_id = $2::bigint LIMIT 1) AS member_commission_value,
            COALESCE((SELECT m.vehicle_type FROM company_module_members m WHERE m.user_id = u.id AND $2::bigint IS NOT NULL AND m.subscription_id = $2::bigint LIMIT 1), '') AS member_vehicle_type,
            t.is_live,
            t.lat,
            t.lng,
            COALESCE(t.speed_kmh, 0) AS speed_kmh,
            COALESCE(t.lsd, '') AS lsd,
            COALESCE(t.compass, '') AS compass,
            COALESCE(t.updated_at, u.last_seen_at, u.updated_at) AS updated_at
         FROM users u
         LEFT JOIN live_field_tracks t ON t.user_id = u.id
         WHERE u.is_active = TRUE
           AND (
             u.id = $1
             OR ($2::bigint IS NOT NULL AND EXISTS (
               SELECT 1 FROM company_module_members m WHERE m.user_id = u.id AND m.subscription_id = $2::bigint
             ))
             OR ($3 <> '' AND LOWER(TRIM(COALESCE(u.organization, ''))) = LOWER($3))
             OR EXISTS (
               SELECT 1 FROM account_connections c
               WHERE c.status = 'accepted'
                 AND ((c.requester_id = $1 AND c.recipient_id = u.id) OR (c.recipient_id = $1 AND c.requester_id = u.id))
             )
           )
         ORDER BY COALESCE(t.is_live, FALSE) DESC, (u.id = $1) DESC, u.display_name ASC`,
        [user.id, sub ? Number(sub.id) : null, myOrg]
      );

      const teamMembers = teamRes.rows.map((r) => {
        // Strict off-duty privacy: drivers are ONLY Online & visible on the map when is_live = TRUE
        const isOnline = Boolean(r.is_live);
        return {
          userId: Number(r.user_id),
          uuid: String(r.uuid || ''),
          displayName: String(r.display_name || r.email || 'Driver'),
          email: String(r.email || ''),
          organization: String(r.organization || ''),
          role: String(r.module_role || 'driver'),
          isSelf: Number(r.user_id) === user.id,
          isLive: isOnline,
          isOnline,
          lat: isOnline && r.lat !== null ? Number(r.lat) : null,
          lng: isOnline && r.lng !== null ? Number(r.lng) : null,
          speedKmh: isOnline ? Number(r.speed_kmh || 0) : 0,
          lsd: isOnline ? String(r.lsd || '') : '',
          compass: isOnline ? String(r.compass || '') : '',
          commissionType: r.member_commission_type ? String(r.member_commission_type) : null,
          commissionValue: r.member_commission_value !== null && r.member_commission_value !== undefined ? Number(r.member_commission_value) : null,
          vehicleType: String(r.member_vehicle_type || ''),
        };
      });
      const memberRuleMap = new Map<number, { commission_type: unknown; commission_value: unknown }>();
      for (const r of teamRes.rows) {
        memberRuleMap.set(Number(r.user_id), {
          commission_type: r.member_commission_type,
          commission_value: r.member_commission_value,
        });
      }

      // Determine caller's role in this Delivery subscription (only owners, dispatchers & admins see client pricing/totals!)
      const myRole = await getDeliveryRole(pool, user, sub);
      const isDispatcher = myRole === 'owner' || myRole === 'dispatcher';
      const subPricing = normalizePricingConfig(sub?.pricing_config);
      if (!isDispatcher) {
        for (const tm of teamMembers) {
          if (!tm.isSelf) {
            tm.commissionType = null;
            tm.commissionValue = null;
          }
        }
      }

      // Fetch deliveries: dispatchers see all company jobs; drivers/hotshot see only their assigned deliveries
      const jobsRes = await pool.query(
        isDispatcher
          ? `SELECT d.*,
                    cu.display_name AS created_by_name,
                    au.display_name AS assigned_name,
                    au.email AS assigned_email,
                    lt.is_live AS assigned_is_live,
                    lt.lat AS assigned_lat,
                    lt.lng AS assigned_lng,
                    COALESCE(lt.speed_kmh, 0) AS assigned_speed_kmh,
                    COALESCE(lt.lsd, '') AS assigned_lsd
             FROM deliveries d
             LEFT JOIN users cu ON cu.id = d.created_by_user_id
             LEFT JOIN users au ON au.id = d.assigned_user_id
             LEFT JOIN live_field_tracks lt ON lt.user_id = d.assigned_user_id
             WHERE ($2::bigint IS NOT NULL AND d.subscription_id = $2::bigint)
                OR d.created_by_user_id = $1
                OR d.assigned_user_id = $1
             ORDER BY d.created_at DESC
             LIMIT 200`
          : `SELECT d.*,
                    cu.display_name AS created_by_name,
                    au.display_name AS assigned_name,
                    au.email AS assigned_email,
                    lt.is_live AS assigned_is_live,
                    lt.lat AS assigned_lat,
                    lt.lng AS assigned_lng,
                    COALESCE(lt.speed_kmh, 0) AS assigned_speed_kmh,
                    COALESCE(lt.lsd, '') AS assigned_lsd
             FROM deliveries d
             LEFT JOIN users cu ON cu.id = d.created_by_user_id
             LEFT JOIN users au ON au.id = d.assigned_user_id
             LEFT JOIN live_field_tracks lt ON lt.user_id = d.assigned_user_id
             WHERE d.assigned_user_id = $1
             ORDER BY d.created_at DESC
             LIMIT 200`,
        isDispatcher ? [user.id, sub ? Number(sub.id) : null] : [user.id]
      );

      const deliveries = jobsRes.rows.map((d) => {
        const flatFee = Number(d.flat_fee || 0);
        const ratePerKm = Number(d.rate_per_km || 0);
        const ratePerHour = Number(d.rate_per_hour || 0);
        const trackedKm = Number(d.tracked_km || 0);
        const trackedHours = Number(d.tracked_hours || 0);
        const rule = resolveCommissionRule(
          d,
          d.assigned_user_id ? memberRuleMap.get(Number(d.assigned_user_id)) : null,
          subPricing
        );
        const driverCommission = computeDriverCommission(
          flatFee,
          trackedKm,
          ratePerKm,
          trackedHours,
          ratePerHour,
          rule,
          Number(d.invoice_total || 0),
          Number(d.tax_rate || 0)
        );
        return {
          commissionType: rule.type,
          commissionValue: rule.value,
          commissionSource: rule.source,
          commissionOverrideType: isDispatcher && d.commission_type ? String(d.commission_type) : null,
          commissionOverrideValue:
            isDispatcher && d.commission_value !== null && d.commission_value !== undefined ? Number(d.commission_value) : null,
          id: Number(d.id),
          subscriptionId: d.subscription_id ? Number(d.subscription_id) : null,
          companyName: String(d.company_name || ''),
          invoiceNumber: String(d.invoice_number || ''),
          createdByUserId: Number(d.created_by_user_id),
          createdByName: String(d.created_by_name || ''),
          assignedUserId: d.assigned_user_id ? Number(d.assigned_user_id) : null,
          assignedName: String(d.assigned_name || ''),
          assignedEmail: String(d.assigned_email || ''),
          assignedIsLive: Boolean(d.assigned_is_live),
          assignedLat: d.assigned_is_live && d.assigned_lat !== null ? Number(d.assigned_lat) : null,
          assignedLng: d.assigned_is_live && d.assigned_lng !== null ? Number(d.assigned_lng) : null,
          assignedSpeedKmh: d.assigned_is_live ? Number(d.assigned_speed_kmh || 0) : 0,
          assignedLsd: d.assigned_is_live ? String(d.assigned_lsd || '') : '',
          customerName: String(d.customer_name || ''),
          customerContact: String(d.customer_contact || ''),
          pickupAddress: String(d.pickup_address || ''),
          pickupLsd: String(d.pickup_lsd || ''),
          pickupLat: d.pickup_lat !== null ? Number(d.pickup_lat) : null,
          pickupLng: d.pickup_lng !== null ? Number(d.pickup_lng) : null,
          dropoffAddress: String(d.dropoff_address || ''),
          dropoffLsd: String(d.dropoff_lsd || ''),
          dropoffLat: d.dropoff_lat !== null ? Number(d.dropoff_lat) : null,
          dropoffLng: d.dropoff_lng !== null ? Number(d.dropoff_lng) : null,
          itemDescription: String(d.item_description || ''),
          notes: String(d.notes || ''),
          poNumber: String(d.po_number || ''),
          priority: String(d.priority || 'standard'),
          requestedByCompany: String(d.requested_by_company || ''),
          requestedByEmail: isDispatcher ? String(d.requested_by_email || '') : '',
          placardsRequired: Boolean(d.placards_required),
          placardClasses: String(d.placard_classes || ''),
          sdsSheets: Array.isArray(d.sds_sheets) ? d.sds_sheets : [],
          driverAckAt: d.driver_ack_at || null,
          paymentStatus: isDispatcher && ['paid', 'unpaid', 'delinquent'].includes(String(d.payment_status))
            ? String(d.payment_status)
            : 'unpaid',
          invoiceSentAt: isDispatcher ? (d.invoice_sent_at || null) : null,
          invoiceSentTo: isDispatcher ? String(d.invoice_sent_to || '') : '',
          invoiceDueDate: isDispatcher ? (d.invoice_due_date || null) : null,
          archived: Boolean(d.archived),
          deliveryPhotos: Array.isArray(d.delivery_photos) ? d.delivery_photos : [],
          status: String(d.status || 'dispatched'),
          // Only dispatchers see client pricing & invoice totals; drivers see their commission only!
          ratePerKm: isDispatcher ? ratePerKm : 0,
          ratePerHour: isDispatcher ? ratePerHour : 0,
          flatFee: isDispatcher ? flatFee : 0,
          taxRate: isDispatcher ? Number(d.tax_rate || 0) : 0,
          trackedKm,
          trackedHours,
          invoiceTotal: isDispatcher ? Number(d.invoice_total || 0) : 0,
          driverCommission,
          requiredBy: d.required_by || null,
          scheduledPickupAt: d.scheduled_pickup_at || null,
          scheduledDropoffAt: d.scheduled_dropoff_at || null,
          requestedVehicleType: String(d.requested_vehicle_type || ''),
          assignedVehicleType: d.assigned_user_id
            ? String(teamMembers.find((tm) => tm.userId === Number(d.assigned_user_id))?.vehicleType || '')
            : '',
          quoteStatus: String(d.quote_status || 'approved'),
          quoteApprovedAt: d.quote_approved_at || null,
          quoteNotes: String(d.quote_notes || ''),
          deliveryWindowStart: d.delivery_window_start || null,
          deliveryWindowEnd: d.delivery_window_end || null,
          startedAt: d.started_at,
          pickedUpAt: d.picked_up_at || null,
          completedAt: d.completed_at,
          createdAt: d.created_at,
          updatedAt: d.updated_at,
        };
      });

      const restRows = await pool.query(
        isDispatcher
          ? `SELECT rb.*, u.display_name AS user_name
             FROM delivery_rest_blocks rb
             LEFT JOIN users u ON u.id = rb.user_id
             WHERE ($2::bigint IS NOT NULL AND rb.subscription_id = $2::bigint)
                OR rb.created_by_user_id = $1
                OR rb.user_id = $1
             ORDER BY rb.start_at ASC
             LIMIT 200`
          : `SELECT rb.*, u.display_name AS user_name
             FROM delivery_rest_blocks rb
             LEFT JOIN users u ON u.id = rb.user_id
             WHERE rb.user_id = $1
             ORDER BY rb.start_at ASC
             LIMIT 200`,
        isDispatcher ? [user.id, sub ? Number(sub.id) : null] : [user.id]
      );
      const restBlocks = restRows.rows.map((r) => ({
        id: Number(r.id),
        userId: Number(r.user_id),
        userName: String(r.user_name || ''),
        startAt: r.start_at,
        endAt: r.end_at,
        restType: String(r.rest_type || 'hos_rest'),
        notes: String(r.notes || ''),
        createdAt: r.created_at,
      }));

      res.json({
        hasAccess: Boolean(sub || user.isAdmin),
        myRole,
        isDispatcher,
        subscription: sub
          ? {
              id: Number(sub.id),
              ownerUserId: Number(sub.owner_user_id),
              companyName: String(sub.company_name || myOrg || user.displayName),
              planTier: String(sub.plan_tier || 'starter'),
              basePriceMonthly: isDispatcher ? Number(sub.base_price_monthly || 49) : 0,
              perUserPrice: isDispatcher ? Number(sub.per_user_price || 25) : 0,
              seatLimit: Number(sub.seat_limit || 2),
              status: String(sub.status || 'active'),
              ...(isDispatcher ? { pricingConfig: subPricing } : {}),
            }
          : null,
        teamMembers,
        deliveries,
        restBlocks,
      });
    } catch (err) {
      console.error('[modules/delivery/overview] error:', err);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load Delivery Module.' });
    }
  });

  app.post('/api/v1/modules/delivery/subscribe', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    try {
      await ensureDeliveryModuleTables();
      const b = req.body || {};
      const planTier = b.planTier === 'fleet_pro' ? 'fleet_pro' : 'starter';
      const basePrice = planTier === 'fleet_pro' ? 149 : 49;
      const perUserPrice = planTier === 'fleet_pro' ? 20 : 25;
      const includedSeats = planTier === 'fleet_pro' ? 6 : 2;
      const seatLimit = Math.max(includedSeats, Math.min(200, Math.round(Number(b.seatLimit) || includedSeats)));
      const companyName = String(b.companyName || user.organization || `${user.displayName} Dispatch`).trim().slice(0, 120);

      const upsert = await pool.query(
        `INSERT INTO company_module_subscriptions
          (owner_user_id, company_name, module_id, plan_tier, base_price_monthly, per_user_price, seat_limit, status, updated_at)
         VALUES ($1, $2, 'delivery', $3, $4, $5, $6, 'active', NOW())
         ON CONFLICT (owner_user_id, module_id)
         DO UPDATE SET
           company_name = EXCLUDED.company_name,
           plan_tier = EXCLUDED.plan_tier,
           base_price_monthly = EXCLUDED.base_price_monthly,
           per_user_price = EXCLUDED.per_user_price,
           seat_limit = EXCLUDED.seat_limit,
           status = 'active',
           updated_at = NOW()
         RETURNING *`,
        [user.id, companyName, planTier, basePrice, perUserPrice, seatLimit]
      );
      const sub = upsert.rows[0];

      // Ensure owner is also in members table as dispatcher & flip delivery_enabled = TRUE in users table
      await pool.query(`UPDATE users SET delivery_enabled = TRUE WHERE id = $1`, [user.id]).catch(() => {});
      await pool.query(
        `INSERT INTO company_module_members (subscription_id, user_id, role)
         VALUES ($1, $2, 'dispatcher')
         ON CONFLICT (subscription_id, user_id) DO NOTHING`,
        [sub.id, user.id]
      );

      res.json({ ok: true, subscription: sub });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to activate Delivery Module.' });
    }
  });

  // Save Company Delivery Pricing & Rate Card (per km / mile, surcharges, custom pricing & active toggles)
  app.put('/api/v1/modules/delivery/pricing', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    try {
      await ensureDeliveryModuleTables();
      const meRow = await pool.query(`SELECT organization FROM users WHERE id = $1`, [user.id]);
      const sub = await findUserDeliverySubscription(pool, user.id, String(meRow.rows[0]?.organization || ''));
      if (!sub) {
        res.status(403).json({ error: 'Activate the Delivery Module first to configure company pricing.' });
        return;
      }
      const normalized = normalizePricingConfig(req.body?.pricingConfig || req.body);
      await pool.query(
        `UPDATE company_module_subscriptions SET pricing_config = $2::jsonb, updated_at = NOW() WHERE id = $1`,
        [sub.id, JSON.stringify(normalized)]
      );
      res.json({ ok: true, pricingConfig: normalized });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save company pricing.' });
    }
  });

  app.post('/api/v1/modules/delivery/members', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    try {
      await ensureDeliveryModuleTables();
      const identifier = String(req.body?.identifier || '').trim();
      const rawRole = String(req.body?.role || 'driver').toLowerCase();
      const role = rawRole === 'dispatcher' ? 'dispatcher' : rawRole === 'hotshot' ? 'hotshot' : 'driver';
      if (!identifier) {
        res.status(400).json({ error: 'Enter user email or Account UUID.' });
        return;
      }
      const meRow = await pool.query(`SELECT organization FROM users WHERE id = $1`, [user.id]);
      const sub = await findUserDeliverySubscription(pool, user.id, String(meRow.rows[0]?.organization || ''));
      if (!sub) {
        res.status(403).json({ error: 'Activate the Delivery Module for your company first.' });
        return;
      }

      const targetRes = await pool.query(
        `SELECT id, display_name, email FROM users WHERE LOWER(email) = LOWER($1) OR uuid = $1 LIMIT 1`,
        [identifier]
      );
      if (targetRes.rows.length === 0) {
        res.status(404).json({ error: 'No My GeoCenter account found with that email or UUID.' });
        return;
      }
      const target = targetRes.rows[0];
      const vehicleType = String(req.body?.vehicleType || '').trim().slice(0, 64);
      await pool.query(
        `INSERT INTO company_module_members (subscription_id, user_id, role, vehicle_type)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (subscription_id, user_id) DO UPDATE SET
           role = EXCLUDED.role,
           vehicle_type = CASE WHEN EXCLUDED.vehicle_type <> '' THEN EXCLUDED.vehicle_type ELSE company_module_members.vehicle_type END`,
        [sub.id, target.id, role, vehicleType]
      );
      res.json({ ok: true, member: { userId: Number(target.id), displayName: target.display_name, email: target.email, role } });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to add member.' });
    }
  });

  app.delete('/api/v1/modules/delivery/members/:userId', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    try {
      await ensureDeliveryModuleTables();
      const meRow = await pool.query(`SELECT organization FROM users WHERE id = $1`, [user.id]);
      const sub = await findUserDeliverySubscription(pool, user.id, String(meRow.rows[0]?.organization || ''));
      if (!sub) {
        res.status(403).json({ error: 'No active Delivery Module subscription.' });
        return;
      }
      await pool.query(
        `DELETE FROM company_module_members WHERE subscription_id = $1 AND user_id = $2`,
        [sub.id, Number(req.params.userId)]
      );
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to remove personnel.' });
    }
  });

  app.post('/api/v1/modules/delivery/jobs', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    try {
      await ensureDeliveryModuleTables();
      const meRow = await pool.query(`SELECT organization, delivery_enabled FROM users WHERE id = $1`, [user.id]);
      const myOrg = String(meRow.rows[0]?.organization || '').trim();
      const deliveryFlag = Boolean(meRow.rows[0]?.delivery_enabled);
      let sub = await findUserDeliverySubscription(pool, user.id, myOrg);

      // If delivery_enabled toggle is ON in the database for this user, auto-provision their active company plan
      if (!sub && deliveryFlag) {
        const defaultCompany = myOrg || `${user.displayName} Dispatch`;
        const ins = await pool.query(
          `INSERT INTO company_module_subscriptions
            (owner_user_id, company_name, module_id, plan_tier, base_price_monthly, per_user_price, seat_limit, status, updated_at)
           VALUES ($1, $2, 'delivery', 'fleet_pro', 149, 20, 10, 'active', NOW())
           ON CONFLICT (owner_user_id, module_id)
           DO UPDATE SET status = 'active', updated_at = NOW()
           RETURNING *`,
          [user.id, defaultCompany]
        );
        sub = ins.rows[0];
        await pool.query(
          `INSERT INTO company_module_members (subscription_id, user_id, role)
           VALUES ($1, $2, 'dispatcher')
           ON CONFLICT (subscription_id, user_id) DO NOTHING`,
          [sub.id, user.id]
        );
      }
      if (!sub && !user.isAdmin) {
        res.status(403).json({ error: 'Activate the Delivery Module to create & dispatch deliveries.' });
        return;
      }

      const b = req.body || {};
      const customerName = String(b.customerName || '').trim();
      if (!customerName) {
        res.status(400).json({ error: 'Customer name is required.' });
        return;
      }
      const assignedUserId = b.assignedUserId ? Number(b.assignedUserId) : user.id;
      const ratePerKm = Number.isFinite(Number(b.ratePerKm)) ? Number(b.ratePerKm) : 2.25;
      const ratePerHour = Number.isFinite(Number(b.ratePerHour)) ? Number(b.ratePerHour) : 95;
      const flatFee = Number.isFinite(Number(b.flatFee)) ? Number(b.flatFee) : 0;
      const taxRate = Number.isFinite(Number(b.taxRate)) ? Number(b.taxRate) : 5;
      const trackedKm = Number.isFinite(Number(b.trackedKm)) ? Number(b.trackedKm) : 0;
      const trackedHours = Number.isFinite(Number(b.trackedHours)) ? Number(b.trackedHours) : 0;
      const invoiceTotal = computeInvoiceTotal(flatFee, trackedKm, ratePerKm, trackedHours, ratePerHour, taxRate);

      const year = new Date().getFullYear();
      const seq = String(Date.now()).slice(-5);
      const invoiceNumber = `INV-${year}-${seq}`;

      const placardsRequired = Boolean(b.placardsRequired);
      const placardClasses = String(b.placardClasses || '').trim().slice(0, 240);
      const sdsSheets = normalizeSdsSheets(b.sdsSheets);

      const ins = await pool.query(
        `INSERT INTO deliveries (
          subscription_id, company_name, invoice_number, created_by_user_id, assigned_user_id,
          customer_name, customer_contact, pickup_address, pickup_lsd, pickup_lat, pickup_lng,
          dropoff_address, dropoff_lsd, dropoff_lat, dropoff_lng,
          item_description, notes, po_number, priority, requested_by_company, requested_by_email,
          placards_required, placard_classes, sds_sheets, driver_ack_at,
          status, rate_per_km, rate_per_hour, flat_fee, tax_rate,
          tracked_km, tracked_hours, invoice_total
        ) VALUES (
          $1, $2, $3, $4, $5,
          $6, $7, $8, $9, $10, $11,
          $12, $13, $14, $15,
          $16, $17, $18, $19, $20, $21,
          $22, $23, $24::jsonb, $25,
          $26, $27, $28, $29, $30,
          $31, $32, $33
        ) RETURNING id, invoice_number, created_at`,
        [
          sub ? Number(sub.id) : null,
          String(sub?.company_name || myOrg || user.displayName),
          invoiceNumber,
          user.id,
          assignedUserId,
          customerName.slice(0, 140),
          String(b.customerContact || '').slice(0, 120),
          String(b.pickupAddress || '').slice(0, 220),
          String(b.pickupLsd || '').slice(0, 40),
          Number.isFinite(Number(b.pickupLat)) ? Number(b.pickupLat) : null,
          Number.isFinite(Number(b.pickupLng)) ? Number(b.pickupLng) : null,
          String(b.dropoffAddress || '').slice(0, 220),
          String(b.dropoffLsd || '').slice(0, 40),
          Number.isFinite(Number(b.dropoffLat)) ? Number(b.dropoffLat) : null,
          Number.isFinite(Number(b.dropoffLng)) ? Number(b.dropoffLng) : null,
          String(b.itemDescription || '').slice(0, 300),
          String(b.notes || '').slice(0, 500),
          String(b.poNumber || '').slice(0, 64),
          String(b.priority || 'standard').slice(0, 24),
          String(b.requestedByCompany || myOrg || customerName).slice(0, 140),
          String(b.requestedByEmail || user.email || '').slice(0, 140),
          placardsRequired,
          placardClasses,
          JSON.stringify(sdsSheets),
          assignedUserId === user.id ? new Date().toISOString() : null,
          assignedUserId ? 'dispatched' : 'pending',
          ratePerKm,
          ratePerHour,
          flatFee,
          taxRate,
          trackedKm,
          trackedHours,
          invoiceTotal,
        ]
      );

      // Optional per-delivery commission override (e.g. this job pays the driver differently)
      if (b.requiredBy) {
        const parsedReq = new Date(String(b.requiredBy));
        if (!Number.isNaN(parsedReq.getTime())) {
          await pool.query(`UPDATE deliveries SET required_by = $2 WHERE id = $1`, [
            Number(ins.rows[0].id),
            parsedReq.toISOString(),
          ]);
        }
      }
      if (b.commissionValue !== undefined && b.commissionValue !== null && b.commissionValue !== '') {
        const cv = Number(b.commissionValue);
        if (Number.isFinite(cv)) {
          await pool.query(
            `UPDATE deliveries SET commission_type = $2, commission_value = $3 WHERE id = $1`,
            [Number(ins.rows[0].id), b.commissionType === 'flat' ? 'flat' : 'percent', Math.max(0, cv)]
          );
        }
      }

      res.json({ ok: true, id: Number(ins.rows[0].id), invoiceNumber: ins.rows[0].invoice_number });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create delivery.' });
    }
  });

  // Dispatcher sets a team member's default commission (percent of subtotal or flat $ per delivery)
  app.put('/api/v1/modules/delivery/members/:userId/commission', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    try {
      await ensureDeliveryModuleTables();
      const meRow = await pool.query(`SELECT organization FROM users WHERE id = $1`, [user.id]);
      const sub = await findUserDeliverySubscription(pool, user.id, String(meRow.rows[0]?.organization || ''));
      const role = await getDeliveryRole(pool, user, sub);
      if (!sub || (role !== 'owner' && role !== 'dispatcher')) {
        res.status(403).json({ error: 'Only dispatchers can set team commissions.' });
        return;
      }
      const targetId = Number(req.params.userId);
      const b = req.body || {};
      const clear = b.value === null || b.value === undefined || b.value === '';
      const type = b.type === 'flat' ? 'flat' : 'percent';
      const value = clear ? null : Math.max(0, Number(b.value) || 0);
      await pool.query(
        `INSERT INTO company_module_members (subscription_id, user_id, role, commission_type, commission_value)
         VALUES ($1, $2, 'driver', $3, $4)
         ON CONFLICT (subscription_id, user_id)
         DO UPDATE SET commission_type = EXCLUDED.commission_type, commission_value = EXCLUDED.commission_value`,
        [sub.id, targetId, clear ? null : type, value]
      );
      res.json({ ok: true, userId: targetId, commissionType: clear ? null : type, commissionValue: value });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save commission.' });
    }
  });

  // Dispatcher sets a team member's vehicle type (Car, Pickup, Cargo Van, Box Van, 5 Ton, Flat Deck, etc.)
  app.put('/api/v1/modules/delivery/members/:userId/vehicle', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    try {
      await ensureDeliveryModuleTables();
      const meRow = await pool.query(`SELECT organization FROM users WHERE id = $1`, [user.id]);
      const sub = await findUserDeliverySubscription(pool, user.id, String(meRow.rows[0]?.organization || ''));
      const role = await getDeliveryRole(pool, user, sub);
      if (!sub || (role !== 'owner' && role !== 'dispatcher')) {
        res.status(403).json({ error: 'Only dispatchers can update vehicle types.' });
        return;
      }
      const targetId = Number(req.params.userId);
      const vehicleType = String(req.body?.vehicleType || '').trim().slice(0, 64);
      await pool.query(
        `INSERT INTO company_module_members (subscription_id, user_id, role, vehicle_type)
         VALUES ($1, $2, 'driver', $3)
         ON CONFLICT (subscription_id, user_id)
         DO UPDATE SET vehicle_type = EXCLUDED.vehicle_type`,
        [sub.id, targetId, vehicleType]
      );
      res.json({ ok: true, userId: targetId, vehicleType });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save vehicle type.' });
    }
  });

  app.patch('/api/v1/modules/delivery/jobs/:id', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    try {
      await ensureDeliveryModuleTables();
      const jobId = Number(req.params.id);
      const existingRes = await pool.query(`SELECT * FROM deliveries WHERE id = $1`, [jobId]);
      if (existingRes.rows.length === 0) {
        res.status(404).json({ error: 'Delivery job not found.' });
        return;
      }
      const cur = existingRes.rows[0];
      const b = { ...(req.body || {}) };

      // Only owners/dispatchers may change pricing, payment status, invoices or commissions
      const subForRole = cur.subscription_id
        ? (await pool.query(`SELECT id, owner_user_id FROM company_module_subscriptions WHERE id = $1`, [cur.subscription_id])).rows[0] || null
        : null;
      const patchRole = await getDeliveryRole(pool, user, subForRole);
      const canManagePricing =
        patchRole === 'owner' || patchRole === 'dispatcher' || Number(cur.created_by_user_id) === user.id;
      if (!canManagePricing) {
        for (const k of ['ratePerKm', 'ratePerHour', 'flatFee', 'taxRate', 'paymentStatus', 'invoiceSentAt', 'invoiceSentTo', 'invoiceDueDate', 'commissionType', 'commissionValue', 'assignedUserId', 'archived']) {
          delete (b as Record<string, unknown>)[k];
        }
      } else if (b.commissionValue !== undefined) {
        const clear = b.commissionValue === null || b.commissionValue === '';
        await pool.query(
          `UPDATE deliveries SET commission_type = $2, commission_value = $3 WHERE id = $1`,
          [jobId, clear ? null : b.commissionType === 'flat' ? 'flat' : 'percent', clear ? null : Math.max(0, Number(b.commissionValue) || 0)]
        );
      }

      let status = String(b.status || cur.status);
      const prevAssignedUserId = cur.assigned_user_id ? Number(cur.assigned_user_id) : null;
      const assignedUserId = b.assignedUserId !== undefined ? (b.assignedUserId ? Number(b.assignedUserId) : null) : prevAssignedUserId;
      const assignedChanged =
        b.assignedUserId !== undefined && Number(assignedUserId || 0) !== Number(prevAssignedUserId || 0);
      const reassignedToDifferentUser = assignedChanged && assignedUserId !== null;
      if (
        reassignedToDifferentUser &&
        !['delivered', 'invoiced', 'canceled'].includes(status)
      ) {
        status = 'dispatched';
      }
      const ratePerKm = b.ratePerKm !== undefined ? Number(b.ratePerKm) : Number(cur.rate_per_km);
      const ratePerHour = b.ratePerHour !== undefined ? Number(b.ratePerHour) : Number(cur.rate_per_hour);
      const flatFee = b.flatFee !== undefined ? Number(b.flatFee) : Number(cur.flat_fee);
      const taxRate = b.taxRate !== undefined ? Number(b.taxRate) : Number(cur.tax_rate);
      const trackedKm = b.trackedKm !== undefined ? Math.max(0, Number(b.trackedKm)) : Number(cur.tracked_km);

      let startedAt = cur.started_at;
      let pickedUpAt = cur.picked_up_at || null;
      let completedAt = cur.completed_at;
      let trackedHours = b.trackedHours !== undefined ? Math.max(0, Number(b.trackedHours)) : Number(cur.tracked_hours);

      if ((status === 'en_route' || status === 'picked_up') && !startedAt) {
        startedAt = new Date().toISOString();
      }
      if (status === 'picked_up' && !pickedUpAt) {
        pickedUpAt = new Date().toISOString();
      }
      if ((status === 'delivered' || status === 'invoiced') && !completedAt) {
        completedAt = new Date().toISOString();
        if (startedAt && b.trackedHours === undefined) {
          const hrs = Math.max(0.05, (Date.now() - new Date(startedAt).getTime()) / 3600000);
          trackedHours = Math.round(hrs * 100) / 100;
        }
      }

      const invoiceTotal = computeInvoiceTotal(flatFee, trackedKm, ratePerKm, trackedHours, ratePerHour, taxRate);
      const placardsRequired = b.placardsRequired !== undefined ? Boolean(b.placardsRequired) : Boolean(cur.placards_required);
      const placardClasses = b.placardClasses !== undefined ? String(b.placardClasses || '').trim().slice(0, 240) : String(cur.placard_classes || '');
      const sdsSheets = b.sdsSheets !== undefined ? normalizeSdsSheets(b.sdsSheets) : (Array.isArray(cur.sds_sheets) ? cur.sds_sheets : []);
      const paymentStatus = b.paymentStatus !== undefined && ['paid', 'unpaid', 'delinquent'].includes(String(b.paymentStatus))
        ? String(b.paymentStatus)
        : String(cur.payment_status || 'unpaid');
      const archived = b.archived !== undefined ? Boolean(b.archived) : Boolean(cur.archived);
      const deliveryPhotos = b.deliveryPhotos !== undefined
        ? normalizeDeliveryPhotos(b.deliveryPhotos)
        : (Array.isArray(cur.delivery_photos) ? cur.delivery_photos : []);
      const invoiceSentAt = b.invoiceSentAt !== undefined ? b.invoiceSentAt : (cur.invoice_sent_at || null);
      const invoiceSentTo = b.invoiceSentTo !== undefined ? String(b.invoiceSentTo || '').slice(0, 160) : String(cur.invoice_sent_to || '');
      const invoiceDueDate = b.invoiceDueDate !== undefined ? b.invoiceDueDate : (cur.invoice_due_date || null);
      if (b.requiredBy !== undefined) {
        const parsedReq = b.requiredBy ? new Date(String(b.requiredBy)) : null;
        await pool.query(`UPDATE deliveries SET required_by = $2 WHERE id = $1`, [
          jobId,
          parsedReq && !Number.isNaN(parsedReq.getTime()) ? parsedReq.toISOString() : null,
        ]);
      }
      if (
        canManagePricing &&
        (b.quoteStatus !== undefined ||
          b.quoteNotes !== undefined ||
          b.deliveryWindowStart !== undefined ||
          b.deliveryWindowEnd !== undefined ||
          b.requestedVehicleType !== undefined)
      ) {
        const nextQuoteStatus =
          b.quoteStatus !== undefined && ['pending_dispatch', 'quoted', 'approved'].includes(String(b.quoteStatus))
            ? String(b.quoteStatus)
            : String(cur.quote_status || 'approved');
        const nextQuoteApprovedAt =
          (nextQuoteStatus === 'quoted' || nextQuoteStatus === 'approved') && !cur.quote_approved_at
            ? new Date().toISOString()
            : cur.quote_approved_at || null;
        const nextQuoteNotes =
          b.quoteNotes !== undefined ? String(b.quoteNotes || '').trim().slice(0, 300) : String(cur.quote_notes || '');
        const nextVeh =
          b.requestedVehicleType !== undefined
            ? String(b.requestedVehicleType || '').trim().slice(0, 64)
            : String(cur.requested_vehicle_type || '');
        const winStart =
          b.deliveryWindowStart !== undefined
            ? b.deliveryWindowStart
              ? new Date(String(b.deliveryWindowStart))
              : null
            : cur.delivery_window_start
              ? new Date(cur.delivery_window_start)
              : null;
        const winEnd =
          b.deliveryWindowEnd !== undefined
            ? b.deliveryWindowEnd
              ? new Date(String(b.deliveryWindowEnd))
              : null
            : cur.delivery_window_end
              ? new Date(cur.delivery_window_end)
              : null;
        await pool.query(
          `UPDATE deliveries
           SET quote_status = $2,
               quote_approved_at = $3,
               quote_notes = $4,
               requested_vehicle_type = $5,
               delivery_window_start = $6,
               delivery_window_end = $7
           WHERE id = $1`,
          [
            jobId,
            nextQuoteStatus,
            nextQuoteApprovedAt,
            nextQuoteNotes,
            nextVeh,
            winStart && !Number.isNaN(winStart.getTime()) ? winStart.toISOString() : null,
            winEnd && !Number.isNaN(winEnd.getTime()) ? winEnd.toISOString() : null,
          ]
        );
      }
      if (b.scheduledPickupAt !== undefined || b.scheduledDropoffAt !== undefined) {
        const parsedPick =
          b.scheduledPickupAt !== undefined
            ? b.scheduledPickupAt
              ? new Date(String(b.scheduledPickupAt))
              : null
            : cur.scheduled_pickup_at
              ? new Date(cur.scheduled_pickup_at)
              : null;
        let parsedDrop =
          b.scheduledDropoffAt !== undefined
            ? b.scheduledDropoffAt
              ? new Date(String(b.scheduledDropoffAt))
              : null
            : cur.scheduled_dropoff_at
              ? new Date(cur.scheduled_dropoff_at)
              : null;
        if (parsedPick && !Number.isNaN(parsedPick.getTime()) && b.scheduledDropoffAt === undefined) {
          const durHrs = Math.max(0.5, Number(trackedHours) || 1);
          parsedDrop = new Date(parsedPick.getTime() + durHrs * 3600_000);
        }
        await pool.query(
          `UPDATE deliveries SET scheduled_pickup_at = $2, scheduled_dropoff_at = $3 WHERE id = $1`,
          [
            jobId,
            parsedPick && !Number.isNaN(parsedPick.getTime()) ? parsedPick.toISOString() : null,
            parsedDrop && !Number.isNaN(parsedDrop.getTime()) ? parsedDrop.toISOString() : null,
          ]
        );
      }

      let driverAckAt = cur.driver_ack_at || null;
      if (reassignedToDifferentUser) {
        driverAckAt = Number(assignedUserId) === user.id ? new Date().toISOString() : null;
      } else if (assignedChanged && assignedUserId === null) {
        driverAckAt = null;
      }
      if (canManagePricing && b.resendForApproval === true && assignedUserId !== null) {
        driverAckAt = null;
        if (!['delivered', 'invoiced', 'canceled'].includes(status)) {
          status = 'dispatched';
        }
      }
      if (b.acknowledge === true || ((status === 'en_route' || status === 'picked_up') && Number(assignedUserId) === user.id)) {
        driverAckAt = new Date().toISOString();
      }

      await pool.query(
        `UPDATE deliveries
         SET status = $2,
             assigned_user_id = $3,
             tracked_km = $4,
             tracked_hours = $5,
             rate_per_km = $6,
             rate_per_hour = $7,
             flat_fee = $8,
             tax_rate = $9,
             invoice_total = $10,
             started_at = $11,
             completed_at = $12,
             placards_required = $13,
             placard_classes = $14,
             sds_sheets = $15::jsonb,
             driver_ack_at = $16,
             payment_status = $17,
             archived = $18,
             delivery_photos = $19::jsonb,
             invoice_sent_at = $20,
             invoice_sent_to = $21,
             invoice_due_date = $22,
             picked_up_at = $23,
             updated_at = NOW()
         WHERE id = $1`,
        [
          jobId,
          status,
          assignedUserId,
          trackedKm,
          trackedHours,
          ratePerKm,
          ratePerHour,
          flatFee,
          taxRate,
          invoiceTotal,
          startedAt,
          completedAt,
          placardsRequired,
          placardClasses,
          JSON.stringify(sdsSheets),
          driverAckAt,
          paymentStatus,
          archived,
          JSON.stringify(deliveryPhotos),
          invoiceSentAt,
          invoiceSentTo,
          invoiceDueDate,
          pickedUpAt,
        ]
      );

      // Notify the previously assigned driver if this delivery was moved away, unassigned, or canceled
      const removedFromPrevDriver =
        prevAssignedUserId !== null &&
        prevAssignedUserId !== user.id &&
        (assignedChanged || (status === 'canceled' && cur.status !== 'canceled'));
      if (removedFromPrevDriver) {
        const removalReason =
          status === 'canceled'
            ? 'Delivery was canceled by dispatch'
            : assignedUserId
              ? 'Reassigned to another driver'
              : 'Moved back to Unassigned queue';
        await pool.query(
          `INSERT INTO delivery_driver_alerts (
            user_id, delivery_id, alert_type, invoice_number, customer_name,
            pickup_address, pickup_lsd, dropoff_address, dropoff_lsd, reason, removed_by_name
          ) VALUES ($1, $2, 'removed', $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            prevAssignedUserId,
            jobId,
            String(cur.invoice_number || ''),
            String(cur.customer_name || ''),
            String(cur.pickup_address || ''),
            String(cur.pickup_lsd || ''),
            String(cur.dropoff_address || ''),
            String(cur.dropoff_lsd || ''),
            removalReason,
            String(user.displayName || user.email || 'Dispatch'),
          ]
        );
      }

      // If reassigned back to a driver who previously had a removal alert for this job, clear stale removal alert
      if (reassignedToDifferentUser && assignedUserId !== null) {
        await pool.query(
          `UPDATE delivery_driver_alerts
           SET acknowledged_at = NOW()
           WHERE user_id = $1 AND delivery_id = $2 AND acknowledged_at IS NULL`,
          [assignedUserId, jobId]
        );
      }

      res.json({ ok: true, status, trackedKm, trackedHours, invoiceTotal, driverAckAt, pickedUpAt, paymentStatus, archived });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update delivery.' });
    }
  });

  // Driver appends Proof-of-Delivery photos directly to Main Office Dispatch
  app.post('/api/v1/modules/delivery/jobs/:id/photos', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    try {
      await ensureDeliveryModuleTables();
      const jobId = Number(req.params.id);
      const existingRes = await pool.query(`SELECT delivery_photos FROM deliveries WHERE id = $1`, [jobId]);
      if (existingRes.rows.length === 0) {
        res.status(404).json({ error: 'Delivery job not found.' });
        return;
      }
      const existing = Array.isArray(existingRes.rows[0].delivery_photos) ? existingRes.rows[0].delivery_photos : [];
      const incoming = normalizeDeliveryPhotos(
        Array.isArray(req.body?.photos) ? req.body.photos : [req.body?.photo || req.body]
      ).map((p) => ({
        ...p,
        uploadedBy: p.uploadedBy || user.displayName || user.email || 'Driver',
      }));
      if (incoming.length === 0) {
        res.status(400).json({ error: 'Provide a valid image photo.' });
        return;
      }
      const merged = [...existing, ...incoming].slice(-12);
      await pool.query(
        `UPDATE deliveries SET delivery_photos = $2::jsonb, updated_at = NOW() WHERE id = $1`,
        [jobId, JSON.stringify(merged)]
      );
      res.json({ ok: true, deliveryPhotos: merged });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to upload delivery photo.' });
    }
  });

  // Record & Send Detailed Invoice to Client
  app.post('/api/v1/modules/delivery/jobs/:id/send-invoice', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    try {
      await ensureDeliveryModuleTables();
      const jobId = Number(req.params.id);
      const b = req.body || {};
      const sentTo = String(b.sentTo || '').trim().slice(0, 160);
      const dueDate = b.dueDate ? new Date(String(b.dueDate)).toISOString() : new Date(Date.now() + 30 * 86400_000).toISOString();
      const paymentStatus = ['paid', 'unpaid', 'delinquent'].includes(String(b.paymentStatus))
        ? String(b.paymentStatus)
        : 'unpaid';

      const existingRes = await pool.query(`SELECT delivery_photos FROM deliveries WHERE id = $1`, [jobId]);
      if (existingRes.rows.length === 0) {
        res.status(404).json({ error: 'Delivery job not found.' });
        return;
      }
      let photos = Array.isArray(existingRes.rows[0].delivery_photos) ? existingRes.rows[0].delivery_photos : [];
      if (Array.isArray(b.includedPhotoIds)) {
        const idSet = new Set(b.includedPhotoIds.map(String));
        photos = photos.map((p: Record<string, unknown>) => ({
          ...p,
          includeOnInvoice: idSet.has(String(p.id)),
        }));
      }

      const nowIso = new Date().toISOString();
      await pool.query(
        `UPDATE deliveries
         SET status = 'invoiced',
             payment_status = $2,
             invoice_sent_at = $3,
             invoice_sent_to = $4,
             invoice_due_date = $5,
             delivery_photos = $6::jsonb,
             updated_at = NOW()
         WHERE id = $1`,
        [jobId, paymentStatus, nowIso, sentTo, dueDate, JSON.stringify(photos)]
      );
      res.json({ ok: true, invoiceSentAt: nowIso, invoiceSentTo: sentTo, invoiceDueDate: dueDate, paymentStatus, deliveryPhotos: photos });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to send invoice.' });
    }
  });

  app.delete('/api/v1/modules/delivery/jobs/:id', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    try {
      await ensureDeliveryModuleTables();
      const jobId = Number(req.params.id);
      const existing = await pool.query(`SELECT * FROM deliveries WHERE id = $1`, [jobId]);
      if (existing.rows.length > 0) {
        const cur = existing.rows[0];
        const prevAssigned = cur.assigned_user_id ? Number(cur.assigned_user_id) : null;
        if (
          prevAssigned &&
          prevAssigned !== user.id &&
          !cur.archived &&
          !['delivered', 'invoiced'].includes(String(cur.status || ''))
        ) {
          await pool.query(
            `INSERT INTO delivery_driver_alerts (
              user_id, delivery_id, alert_type, invoice_number, customer_name,
              pickup_address, pickup_lsd, dropoff_address, dropoff_lsd, reason, removed_by_name
            ) VALUES ($1, $2, 'removed', $3, $4, $5, $6, $7, $8, $9, $10)`,
            [
              prevAssigned,
              jobId,
              String(cur.invoice_number || ''),
              String(cur.customer_name || ''),
              String(cur.pickup_address || ''),
              String(cur.pickup_lsd || ''),
              String(cur.dropoff_address || ''),
              String(cur.dropoff_lsd || ''),
              'Delivery was removed by dispatch',
              String(user.displayName || user.email || 'Dispatch'),
            ]
          );
        }
      }
      await pool.query(`DELETE FROM deliveries WHERE id = $1`, [jobId]);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete delivery.' });
    }
  });

  // Live Phone / PWA Pickup Assignment Alerts for the logged-in team member
  app.get('/api/v1/modules/delivery/my-assignments', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    try {
      await ensureDeliveryModuleTables();
      const rows = await pool.query(
        `SELECT d.*,
                cu.display_name AS created_by_name,
                s.pricing_config AS sub_pricing_config,
                m.commission_type AS member_commission_type,
                m.commission_value AS member_commission_value
         FROM deliveries d
         LEFT JOIN users cu ON cu.id = d.created_by_user_id
         LEFT JOIN company_module_subscriptions s ON s.id = d.subscription_id
         LEFT JOIN company_module_members m ON m.subscription_id = d.subscription_id AND m.user_id = d.assigned_user_id
         WHERE d.assigned_user_id = $1
           AND d.status IN ('dispatched', 'pending', 'en_route')
           AND d.driver_ack_at IS NULL
         ORDER BY d.updated_at DESC, d.created_at DESC
         LIMIT 10`,
        [user.id]
      );
      const assignments = rows.rows.map((d) => {
        const subPricing = normalizePricingConfig(d.sub_pricing_config);
        const rule = resolveCommissionRule(
          d,
          { commission_type: d.member_commission_type, commission_value: d.member_commission_value },
          subPricing
        );
        const driverCommission = computeDriverCommission(
          Number(d.flat_fee || 0),
          Number(d.tracked_km || 0),
          Number(d.rate_per_km || 0),
          Number(d.tracked_hours || 0),
          Number(d.rate_per_hour || 0),
          rule
        );
        return {
          id: Number(d.id),
          companyName: String(d.company_name || ''),
          invoiceNumber: String(d.invoice_number || ''),
          createdByName: String(d.created_by_name || 'Dispatch'),
          customerName: String(d.customer_name || ''),
          customerContact: String(d.customer_contact || ''),
          pickupAddress: String(d.pickup_address || ''),
          pickupLsd: String(d.pickup_lsd || ''),
          pickupLat: d.pickup_lat !== null ? Number(d.pickup_lat) : null,
          pickupLng: d.pickup_lng !== null ? Number(d.pickup_lng) : null,
          dropoffAddress: String(d.dropoff_address || ''),
          dropoffLsd: String(d.dropoff_lsd || ''),
          dropoffLat: d.dropoff_lat !== null ? Number(d.dropoff_lat) : null,
          dropoffLng: d.dropoff_lng !== null ? Number(d.dropoff_lng) : null,
          itemDescription: String(d.item_description || ''),
          notes: String(d.notes || ''),
          poNumber: String(d.po_number || ''),
          priority: String(d.priority || 'standard'),
          placardsRequired: Boolean(d.placards_required),
          placardClasses: String(d.placard_classes || ''),
          sdsSheets: Array.isArray(d.sds_sheets) ? d.sds_sheets : [],
          status: String(d.status || 'dispatched'),
          trackedKm: Number(d.tracked_km || 0),
          trackedHours: Number(d.tracked_hours || 0),
          driverCommission,
          requiredBy: d.required_by || null,
          scheduledPickupAt: d.scheduled_pickup_at || null,
          scheduledDropoffAt: d.scheduled_dropoff_at || null,
          updatedAt: d.updated_at || d.created_at,
          createdAt: d.created_at,
        };
      });
      const remRows = await pool.query(
        `SELECT *
         FROM delivery_driver_alerts
         WHERE user_id = $1
           AND acknowledged_at IS NULL
         ORDER BY created_at DESC
         LIMIT 10`,
        [user.id]
      );
      const removals = remRows.rows.map((r) => ({
        id: Number(r.id),
        deliveryId: r.delivery_id ? Number(r.delivery_id) : null,
        invoiceNumber: String(r.invoice_number || ''),
        customerName: String(r.customer_name || ''),
        pickupAddress: String(r.pickup_address || ''),
        pickupLsd: String(r.pickup_lsd || ''),
        dropoffAddress: String(r.dropoff_address || ''),
        dropoffLsd: String(r.dropoff_lsd || ''),
        reason: String(r.reason || 'Delivery reassigned or removed by dispatch'),
        removedByName: String(r.removed_by_name || 'Dispatch'),
        createdAt: r.created_at,
      }));
      res.json({ assignments, removals });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to check assignments.' });
    }
  });

  // Acknowledge a driver removal / reassignment alert
  app.post('/api/v1/modules/delivery/my-alerts/:id/ack', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    try {
      await ensureDeliveryModuleTables();
      await pool.query(
        `UPDATE delivery_driver_alerts
         SET acknowledged_at = NOW()
         WHERE id = $1 AND user_id = $2`,
        [Number(req.params.id), user.id]
      );
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to acknowledge alert.' });
    }
  });

  // Assign a Rest / Off-Duty Time Block to a Driver on the Schedule
  app.post('/api/v1/modules/delivery/rest-blocks', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    try {
      await ensureDeliveryModuleTables();
      const b = req.body || {};
      const targetUserId = Number(b.userId);
      const startAt = b.startAt ? new Date(String(b.startAt)) : null;
      let endAt = b.endAt ? new Date(String(b.endAt)) : null;
      const hours = Number(b.hours || 0);
      if (!targetUserId || !startAt || Number.isNaN(startAt.getTime())) {
        res.status(400).json({ error: 'Valid driver and start time are required.' });
        return;
      }
      if (!endAt || Number.isNaN(endAt.getTime()) || endAt.getTime() <= startAt.getTime()) {
        const dur = Math.max(0.5, hours || 10);
        endAt = new Date(startAt.getTime() + dur * 3600_000);
      }
      const uRes = await pool.query(`SELECT organization FROM users WHERE id = $1`, [user.id]);
      const myOrg = String(uRes.rows[0]?.organization || '');
      const sub = await findUserDeliverySubscription(pool, user.id, myOrg);
      const role = await getDeliveryRole(pool, user, sub);
      if (role !== 'owner' && role !== 'dispatcher') {
        res.status(403).json({ error: 'Only dispatchers can assign rest time.' });
        return;
      }
      const restType = String(b.restType || 'hos_rest').slice(0, 48);
      const notes = String(b.notes || '').trim().slice(0, 240);
      const ins = await pool.query(
        `INSERT INTO delivery_rest_blocks (subscription_id, user_id, created_by_user_id, start_at, end_at, rest_type, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, start_at, end_at, rest_type, notes, created_at`,
        [sub ? Number(sub.id) : null, targetUserId, user.id, startAt.toISOString(), endAt.toISOString(), restType, notes]
      );
      res.json({ ok: true, id: Number(ins.rows[0].id), restBlock: ins.rows[0] });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to assign rest time.' });
    }
  });

  // Update / Drag-Move an Assigned Rest Block
  app.patch('/api/v1/modules/delivery/rest-blocks/:id', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    try {
      await ensureDeliveryModuleTables();
      const id = Number(req.params.id);
      const curRes = await pool.query(`SELECT * FROM delivery_rest_blocks WHERE id = $1`, [id]);
      if (curRes.rows.length === 0) {
        res.status(404).json({ error: 'Rest block not found.' });
        return;
      }
      const cur = curRes.rows[0];
      const b = req.body || {};
      const nextUserId = b.userId !== undefined ? Number(b.userId) : Number(cur.user_id);
      const nextStart = b.startAt ? new Date(String(b.startAt)) : new Date(cur.start_at);
      let nextEnd = b.endAt ? new Date(String(b.endAt)) : new Date(cur.end_at);
      if (nextEnd.getTime() <= nextStart.getTime()) {
        const origDur = Math.max(1800_000, new Date(cur.end_at).getTime() - new Date(cur.start_at).getTime());
        nextEnd = new Date(nextStart.getTime() + origDur);
      }
      const nextType = b.restType !== undefined ? String(b.restType || 'hos_rest').slice(0, 48) : String(cur.rest_type || 'hos_rest');
      const nextNotes = b.notes !== undefined ? String(b.notes || '').trim().slice(0, 240) : String(cur.notes || '');
      await pool.query(
        `UPDATE delivery_rest_blocks
         SET user_id = $2, start_at = $3, end_at = $4, rest_type = $5, notes = $6
         WHERE id = $1`,
        [id, nextUserId, nextStart.toISOString(), nextEnd.toISOString(), nextType, nextNotes]
      );
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update rest block.' });
    }
  });

  // Delete an Assigned Rest Block
  app.delete('/api/v1/modules/delivery/rest-blocks/:id', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    try {
      await ensureDeliveryModuleTables();
      await pool.query(`DELETE FROM delivery_rest_blocks WHERE id = $1`, [Number(req.params.id)]);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete rest block.' });
    }
  });

  // Company Client Portal — lets requesting companies submit new delivery requests & view all past deliveries + costs
  app.get('/api/v1/modules/delivery/portal', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    try {
      await ensureDeliveryModuleTables();
      const meRow = await pool.query(`SELECT organization, email, display_name FROM users WHERE id = $1`, [user.id]);
      const myOrg = String(meRow.rows[0]?.organization || '').trim();
      const myEmail = String(meRow.rows[0]?.email || '').trim();
      const companyFilter = String(req.query.company || myOrg || '').trim();

      // List available dispatch companies so client can pick who to request from
      const subsRes = await pool.query(
        `SELECT id, owner_user_id, company_name, plan_tier, status, pricing_config
         FROM company_module_subscriptions
         WHERE module_id = 'delivery' AND status IN ('active', 'trial')
         ORDER BY company_name ASC
         LIMIT 50`
      );

      // Fetch all deliveries requested by this user, this user's email, or matching their company name
      const jobsRes = await pool.query(
        `SELECT d.*,
                au.display_name AS assigned_name,
                COALESCE(am.vehicle_type, '') AS assigned_vehicle_type,
                lt.is_live AS assigned_is_live,
                lt.lat AS assigned_lat,
                lt.lng AS assigned_lng,
                COALESCE(lt.speed_kmh, 0) AS assigned_speed_kmh,
                COALESCE(lt.lsd, '') AS assigned_lsd
         FROM deliveries d
         LEFT JOIN users au ON au.id = d.assigned_user_id
         LEFT JOIN company_module_members am ON am.subscription_id = d.subscription_id AND am.user_id = d.assigned_user_id
         LEFT JOIN live_field_tracks lt ON lt.user_id = d.assigned_user_id
         WHERE d.created_by_user_id = $1
            OR ($2 <> '' AND LOWER(TRIM(d.requested_by_email)) = LOWER($2))
            OR ($3 <> '' AND (LOWER(TRIM(d.customer_name)) = LOWER($3) OR LOWER(TRIM(d.requested_by_company)) = LOWER($3)))
         ORDER BY d.created_at DESC
         LIMIT 250`,
        [user.id, myEmail, companyFilter]
      );

      const deliveries = jobsRes.rows.map((d) => {
        const quoteStatus = String(d.quote_status || 'approved');
        const quoteReleased = quoteStatus !== 'pending_dispatch';
        const driverLive = Boolean(d.assigned_is_live);
        return {
          id: Number(d.id),
          subscriptionId: d.subscription_id ? Number(d.subscription_id) : null,
          companyName: String(d.company_name || ''),
          invoiceNumber: String(d.invoice_number || ''),
          assignedName: String(d.assigned_name || ''),
          assignedVehicleType: String(d.assigned_vehicle_type || ''),
          requestedVehicleType: String(d.requested_vehicle_type || ''),
          assignedIsLive: driverLive,
          assignedLat: driverLive && d.assigned_lat !== null ? Number(d.assigned_lat) : null,
          assignedLng: driverLive && d.assigned_lng !== null ? Number(d.assigned_lng) : null,
          assignedSpeedKmh: driverLive ? Number(d.assigned_speed_kmh || 0) : 0,
          assignedLsd: driverLive ? String(d.assigned_lsd || '') : '',
          customerName: String(d.customer_name || ''),
          customerContact: String(d.customer_contact || ''),
          pickupAddress: String(d.pickup_address || ''),
          pickupLsd: String(d.pickup_lsd || ''),
          pickupLat: d.pickup_lat !== null ? Number(d.pickup_lat) : null,
          pickupLng: d.pickup_lng !== null ? Number(d.pickup_lng) : null,
          dropoffAddress: String(d.dropoff_address || ''),
          dropoffLsd: String(d.dropoff_lsd || ''),
          dropoffLat: d.dropoff_lat !== null ? Number(d.dropoff_lat) : null,
          dropoffLng: d.dropoff_lng !== null ? Number(d.dropoff_lng) : null,
          itemDescription: String(d.item_description || ''),
          notes: String(d.notes || ''),
          poNumber: String(d.po_number || ''),
          priority: String(d.priority || 'standard'),
          requestedByCompany: String(d.requested_by_company || ''),
          requestedByEmail: String(d.requested_by_email || ''),
          placardsRequired: Boolean(d.placards_required),
          placardClasses: String(d.placard_classes || ''),
          sdsSheets: Array.isArray(d.sds_sheets) ? d.sds_sheets : [],
          status: String(d.status || 'pending'),
          quoteStatus,
          quoteApprovedAt: d.quote_approved_at || null,
          quoteNotes: String(d.quote_notes || ''),
          deliveryWindowStart: d.delivery_window_start || null,
          deliveryWindowEnd: d.delivery_window_end || null,
          scheduledPickupAt: d.scheduled_pickup_at || null,
          scheduledDropoffAt: d.scheduled_dropoff_at || null,
          driverAckAt: d.driver_ack_at || null,
          pickedUpAt: d.picked_up_at || null,
          ratePerKm: quoteReleased ? Number(d.rate_per_km || 0) : 0,
          ratePerHour: quoteReleased ? Number(d.rate_per_hour || 0) : 0,
          flatFee: quoteReleased ? Number(d.flat_fee || 0) : 0,
          taxRate: quoteReleased ? Number(d.tax_rate || 0) : 0,
          trackedKm: Number(d.tracked_km || 0),
          trackedHours: Number(d.tracked_hours || 0),
          invoiceTotal: quoteReleased ? Number(d.invoice_total || 0) : 0,
          requiredBy: d.required_by || null,
          startedAt: d.started_at,
          completedAt: d.completed_at,
          createdAt: d.created_at,
        };
      });

      res.json({
        clientCompany: myOrg || user.displayName,
        dispatchProviders: subsRes.rows.map((s) => ({
          id: Number(s.id),
          companyName: String(s.company_name || 'Dispatch Hub'),
          pricingConfig: normalizePricingConfig(s.pricing_config),
        })),
        deliveries,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load company portal.' });
    }
  });

  // Submit a new delivery request from the Company Client Portal (no paid module needed by the requesting client!)
  app.post('/api/v1/modules/delivery/portal/request', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in required to submit a delivery request.' });
      return;
    }
    try {
      await ensureDeliveryModuleTables();
      const b = req.body || {};
      const customerName = String(b.customerName || user.organization || user.displayName || '').trim();
      if (!customerName) {
        res.status(400).json({ error: 'Company / Customer name is required.' });
        return;
      }

      // Link to selected dispatch provider subscription if chosen
      let subId: number | null = b.subscriptionId ? Number(b.subscriptionId) : null;
      let providerName = 'My GeoCenter Dispatch';
      if (subId) {
        const subRow = await pool.query(`SELECT id, company_name FROM company_module_subscriptions WHERE id = $1`, [subId]);
        if (subRow.rows[0]) {
          providerName = String(subRow.rows[0].company_name || providerName);
        } else {
          subId = null;
        }
      } else {
        const firstSub = await pool.query(
          `SELECT id, company_name FROM company_module_subscriptions WHERE module_id = 'delivery' AND status = 'active' ORDER BY id ASC LIMIT 1`
        );
        if (firstSub.rows[0]) {
          subId = Number(firstSub.rows[0].id);
          providerName = String(firstSub.rows[0].company_name || providerName);
        }
      }

      const priority = ['standard', 'rush', 'scheduled'].includes(String(b.priority)) ? String(b.priority) : 'standard';
      const ratePerKm = Number.isFinite(Number(b.ratePerKm)) ? Number(b.ratePerKm) : priority === 'rush' ? 2.75 : 2.25;
      const ratePerHour = Number.isFinite(Number(b.ratePerHour)) ? Number(b.ratePerHour) : priority === 'rush' ? 115 : 95;
      const flatFee = Number.isFinite(Number(b.flatFee)) ? Number(b.flatFee) : priority === 'rush' ? 50 : 0;
      const taxRate = Number.isFinite(Number(b.taxRate)) ? Number(b.taxRate) : 5;
      const trackedKm = Number.isFinite(Number(b.trackedKm)) ? Math.max(0, Number(b.trackedKm)) : 0;
      const trackedHours = Number.isFinite(Number(b.trackedHours)) ? Math.max(0, Number(b.trackedHours)) : 0;
      const invoiceTotal = computeInvoiceTotal(flatFee, trackedKm, ratePerKm, trackedHours, ratePerHour, taxRate);

      const year = new Date().getFullYear();
      const seq = String(Date.now()).slice(-5);
      const invoiceNumber = `REQ-${year}-${seq}`;

      const placardsRequired = Boolean(b.placardsRequired);
      const placardClasses = String(b.placardClasses || '').trim().slice(0, 240);
      const sdsSheets = normalizeSdsSheets(b.sdsSheets);
      const requestedVehicleType = String(b.requestedVehicleType || '').trim().slice(0, 64);

      const ins = await pool.query(
        `INSERT INTO deliveries (
          subscription_id, company_name, invoice_number, created_by_user_id, assigned_user_id,
          customer_name, customer_contact, pickup_address, pickup_lsd, pickup_lat, pickup_lng,
          dropoff_address, dropoff_lsd, dropoff_lat, dropoff_lng,
          item_description, notes, po_number, priority, requested_by_company, requested_by_email,
          placards_required, placard_classes, sds_sheets,
          status, rate_per_km, rate_per_hour, flat_fee, tax_rate,
          tracked_km, tracked_hours, invoice_total,
          requested_vehicle_type, quote_status
        ) VALUES (
          $1, $2, $3, $4, NULL,
          $5, $6, $7, $8, $9, $10,
          $11, $12, $13, $14,
          $15, $16, $17, $18, $19, $20,
          $21, $22, $23::jsonb,
          'pending', $24, $25, $26, $27,
          $28, $29, $30,
          $31, 'pending_dispatch'
        ) RETURNING id, invoice_number, created_at`,
        [
          subId,
          providerName,
          invoiceNumber,
          user.id,
          customerName.slice(0, 140),
          String(b.customerContact || user.phone || '').slice(0, 120),
          String(b.pickupAddress || '').slice(0, 220),
          String(b.pickupLsd || '').slice(0, 40),
          Number.isFinite(Number(b.pickupLat)) ? Number(b.pickupLat) : null,
          Number.isFinite(Number(b.pickupLng)) ? Number(b.pickupLng) : null,
          String(b.dropoffAddress || '').slice(0, 220),
          String(b.dropoffLsd || '').slice(0, 40),
          Number.isFinite(Number(b.dropoffLat)) ? Number(b.dropoffLat) : null,
          Number.isFinite(Number(b.dropoffLng)) ? Number(b.dropoffLng) : null,
          String(b.itemDescription || '').slice(0, 300),
          String(b.notes || '').slice(0, 500),
          String(b.poNumber || '').slice(0, 64),
          priority,
          customerName.slice(0, 140),
          String(b.requestedByEmail || user.email || '').slice(0, 140),
          placardsRequired,
          placardClasses,
          JSON.stringify(sdsSheets),
          ratePerKm,
          ratePerHour,
          flatFee,
          taxRate,
          trackedKm,
          trackedHours,
          invoiceTotal,
          requestedVehicleType,
        ]
      );

      if (b.requiredBy) {
        const parsedReq = new Date(String(b.requiredBy));
        if (!Number.isNaN(parsedReq.getTime())) {
          await pool.query(`UPDATE deliveries SET required_by = $2 WHERE id = $1`, [
            Number(ins.rows[0].id),
            parsedReq.toISOString(),
          ]);
        }
      }

      res.json({
        ok: true,
        id: Number(ins.rows[0].id),
        invoiceNumber: ins.rows[0].invoice_number,
        quoteStatus: 'pending_dispatch',
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to submit delivery request.' });
    }
  });

  // Client approves a dispatch-released quote from the Company Client Portal
  app.post('/api/v1/modules/delivery/portal/jobs/:id/accept-quote', async (req, res) => {
    const user = await getAuthenticatedUser(req);
    const pool = getPool();
    if (!user || !pool) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    try {
      await ensureDeliveryModuleTables();
      const jobId = Number(req.params.id);
      const curRes = await pool.query(`SELECT * FROM deliveries WHERE id = $1`, [jobId]);
      if (curRes.rows.length === 0) {
        res.status(404).json({ error: 'Delivery request not found.' });
        return;
      }
      const cur = curRes.rows[0];
      const meRow = await pool.query(`SELECT organization, email FROM users WHERE id = $1`, [user.id]);
      const myEmail = String(meRow.rows[0]?.email || '').toLowerCase();
      const myOrg = String(meRow.rows[0]?.organization || '').toLowerCase();
      const ownsRequest =
        Number(cur.created_by_user_id) === user.id ||
        (myEmail && String(cur.requested_by_email || '').toLowerCase() === myEmail) ||
        (myOrg &&
          (String(cur.customer_name || '').toLowerCase() === myOrg ||
            String(cur.requested_by_company || '').toLowerCase() === myOrg));
      if (!ownsRequest && !user.isAdmin) {
        res.status(403).json({ error: 'You do not have permission to approve this quote.' });
        return;
      }
      if (String(cur.quote_status || '') === 'pending_dispatch') {
        res.status(400).json({ error: 'Dispatch has not released a quote for this request yet.' });
        return;
      }
      await pool.query(
        `UPDATE deliveries
         SET quote_status = 'approved',
             quote_approved_at = COALESCE(quote_approved_at, NOW()),
             updated_at = NOW()
         WHERE id = $1`,
        [jobId]
      );
      res.json({ ok: true, quoteStatus: 'approved' });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to approve quote.' });
    }
  });

  return app;
}
