export interface PageSeoMeta {
  tab: string;
  path: string;
  title: string;
  description: string;
  keywords: string;
  ogImage: string;
  priority: string;
  changefreq: 'daily' | 'weekly' | 'monthly';
}

export const SEO_PAGES: Record<string, PageSeoMeta> = {
  converter: {
    tab: 'converter',
    path: '/',
    title: 'My GeoCenter — Online GIS & CAD Converter (SHP, KMZ, GPX, DXF), Canadian LSD Map & Delivery Dispatch',
    description:
      'Convert 66+ GIS, CAD, GPS & Raster formats (ESRI Shapefile, KMZ, KML, GPX, GeoJSON, DXF, GeoTIFF, CSV/Excel) across 7,000+ CRS. Includes Canadian ATS LSD ↔ GPS converter, live snow/wind/511 map, and Oilfield Hotshot Delivery Dispatch.',
    keywords:
      'GIS converter online, shapefile to KMZ, KML to GeoJSON, GPX to Shapefile, DXF to GeoJSON, Canadian LSD to GPS, Alberta ATS LSD converter, oilfield hotshot dispatch software, My GeoCenter',
    ogImage: '/tracking-preview-weather-snow.jpg',
    priority: '1.0',
    changefreq: 'daily',
  },
  map: {
    tab: 'map',
    path: '/map',
    title: 'Live Full-Screen GIS Map — Snow Depth, Wind, Wildfires, Alberta 511 Cams, Wells, Pipelines & Crown Land | My GeoCenter',
    description:
      'Explore a full-screen interactive GIS map with Windy-style flowing wind vectors, hover snow depth (cm/in), NASA FIRMS wildfires, Alberta 511 & DriveBC highway cams, global oil/gas wells & pipelines, Crown/Reserve land, and offline GPS recording.',
    keywords:
      'live snow depth map Canada, Alberta 511 highway cameras map, oil and gas wells pipelines map Alberta, Crown land map Alberta, offline GPS lease road recorder, GIS map viewer online',
    ogImage: '/tracking-preview-weather-snow.jpg',
    priority: '0.95',
    changefreq: 'daily',
  },
  lsd: {
    tab: 'lsd',
    path: '/lsd-converter',
    title: 'Canadian LSD to GPS Converter (Alberta ATS v4.1, SK, MB, BC) & Land Titles Lookup | My GeoCenter',
    description:
      'Convert Western Canadian Legal Subdivision (LSD / DLS / ATS) coordinates to GPS Latitude/Longitude and UTM instantly. Plot exact blue ATS LSD grid boxes on the map with SPIN2 Private Land Title links and bulk CSV enrichment.',
    keywords:
      'LSD to GPS converter, Alberta LSD lookup, GPS to LSD Alberta, ATS v4.1 converter, DLS legal subdivision map, Saskatchewan LSD to lat long, SPIN2 land title lookup, oilfield lease LSD',
    ogImage: '/tracking-preview-track.jpg',
    priority: '0.95',
    changefreq: 'weekly',
  },
  delivery: {
    tab: 'delivery',
    path: '/delivery-dispatch',
    title: 'Oilfield & Hotshot Delivery Dispatch Software — Real Road Routing, TDG Placards, SDS Sheets & Driver Commissions | My GeoCenter',
    description:
      'Affordable monthly Delivery & Hotshot Dispatch software starting at $49/mo. Dispatch street addresses, GPS & Canadian LSDs with real road km/hours, TDG Placards, SDS Sheets, phone pickup alerts, driver POD photos, custom per-km/mile rate cards, driver commissions & invoicing.',
    keywords:
      'hotshot dispatch software Alberta, oilfield delivery dispatch app, hotshot trucking invoicing software, TDG placard SDS dispatch app, driver commission tracking software, LSD delivery dispatch, Onfleet alternative Canada',
    ogImage: '/tracking-preview-track.jpg',
    priority: '0.95',
    changefreq: 'weekly',
  },
  delivery_map: {
    tab: 'delivery_map',
    path: '/delivery-map',
    title: 'Live Delivery Dispatch Map — Pin Address, GPS & Canadian LSD to Online Drivers | My GeoCenter',
    description:
      'Full-screen live Delivery Dispatch Map for dispatchers and drivers. Pin pickup and dropoff by street address, GPS, or Canadian LSD, calculate real highway driving routes, track online drivers, and accept pickups on your phone.',
    keywords:
      'live delivery dispatch map, hotshot driver tracking map, oilfield LSD dispatch map, real-time fleet GPS map Canada',
    ogImage: '/tracking-preview-track.jpg',
    priority: '0.85',
    changefreq: 'weekly',
  },
  delivery_schedule: {
    tab: 'delivery_schedule',
    path: '/delivery-schedule',
    title: 'Drag & Drop Delivery Schedule Board — Estimated Pickup & Delivery Times | My GeoCenter',
    description:
      'Visual drag-and-drop delivery scheduler for hotshot and field dispatch teams. Assign deliveries to drivers, schedule estimated pickup and delivery times, and catch overdue deadlines live.',
    keywords:
      'drag and drop delivery schedule software, hotshot dispatch scheduler, pickup delivery ETA board, driver shift scheduling app',
    ogImage: '/tracking-preview-track.jpg',
    priority: '0.85',
    changefreq: 'weekly',
  },
  company_portal: {
    tab: 'company_portal',
    path: '/company-portal',
    title: 'Company Delivery Client Portal — Live Freight Quotes, Cost History & 1-Click Re-Order | My GeoCenter',
    description:
      'Self-serve Company Client Portal for requesting hotshot and field deliveries with instant road-routed quotes, TDG placard & SDS uploads, saved delivery cost history, printable statements, and 1-click route re-order.',
    keywords:
      'hotshot delivery client portal, freight quote calculator km mile, oilfield delivery request portal, logistics customer portal',
    ogImage: '/tracking-preview-track.jpg',
    priority: '0.8',
    changefreq: 'weekly',
  },
  survey: {
    tab: 'survey',
    path: '/survey-tools',
    title: 'WGS-84 Survey & Geodesy Calculators — Lat/Lon ↔ UTM, Pipeline Chainage, DMS & NOAA Solar | My GeoCenter',
    description:
      'Free online millimeter-accurate WGS-84 survey and geodesy suite: Lat/Lon ↔ UTM converter, Great-Circle & Pipeline Chainage calculator, DMS ↔ Decimal Degrees, Bearing/Distance line projections, Bulk Chainage Fill, and NOAA Solar calculator.',
    keywords:
      'Lat Lon to UTM converter, pipeline chainage calculator, WGS84 geodesy calculator, DMS to decimal degrees, bearing distance projection calculator, land survey calculator online',
    ogImage: '/tracking-preview-photo-pin.jpg',
    priority: '0.85',
    changefreq: 'monthly',
  },
  photos: {
    tab: 'photos',
    path: '/photos-to-map',
    title: 'Photos to Map — Extract EXIF GPS Metadata & Plot Geotagged Field Photos with LSD | My GeoCenter',
    description:
      'Plot geotagged field photos onto an interactive map automatically using EXIF/XMP GPS metadata, auto-tag Canadian LSDs, and export to KMZ, GeoJSON, or CSV. Zero credits charged on photos without GPS.',
    keywords:
      'photos to map EXIF GPS, plot geotagged photos on map, JPG GPS coordinates to KMZ, field photo mapping oilfield',
    ogImage: '/tracking-preview-photo-pin.jpg',
    priority: '0.8',
    changefreq: 'monthly',
  },
  formats: {
    tab: 'formats',
    path: '/formats',
    title: '126 Supported GIS, CAD, GPS & Raster Formats Directory (SHP, KMZ, DXF, GPX, GeoTIFF) | My GeoCenter',
    description:
      'Browse all 126 geospatial vector, CAD, GPS, spreadsheet, and raster formats supported on My GeoCenter — including 66 Instant browser-ready read/write formats like ESRI Shapefile, KMZ, GeoJSON, DXF, GPX, and GeoTIFF.',
    keywords:
      'GIS file formats list, supported geospatial formats, shapefile converter formats, CAD DXF GIS conversion, GPS GPX FIT NMEA converter',
    ogImage: '/tracking-preview-weather-snow.jpg',
    priority: '0.85',
    changefreq: 'monthly',
  },
  crs: {
    tab: 'crs',
    path: '/crs',
    title: '7,000+ EPSG Coordinate Reference Systems Directory (WGS 84, NAD83, UTM, 3TM) | My GeoCenter',
    description:
      'Search and reproject across 7,000+ EPSG Coordinate Reference Systems including WGS 84 (EPSG:4326), Web Mercator (EPSG:3857), NAD83 CSRS, UTM Zones, and Alberta 10TM / 3TM projections.',
    keywords:
      'EPSG coordinate systems directory, NAD83 UTM Zone 11N 12N, Alberta 10TM 3TM EPSG, CRS reprojection online, WGS84 to NAD83 converter',
    ogImage: '/tracking-preview-weather-snow.jpg',
    priority: '0.8',
    changefreq: 'monthly',
  },
  api: {
    tab: 'api',
    path: '/api-docs',
    title: 'Geospatial Conversion, Canadian LSD & Elevation REST API Documentation | My GeoCenter',
    description:
      'Integrate GIS file conversion, Canadian ATS LSD ↔ GPS lookups, DEM elevation profiles, and live road routing directly into your apps with the My GeoCenter REST API.',
    keywords:
      'GIS conversion REST API, Canadian LSD API, Alberta ATS LSD API, elevation profile API, geospatial API',
    ogImage: '/tracking-preview-track.jpg',
    priority: '0.75',
    changefreq: 'monthly',
  },
  faq: {
    tab: 'faq',
    path: '/help-faq',
    title: 'Instructions, Help Center & FAQ — GIS Converter, Offline GPS, LSD & Delivery Dispatch | My GeoCenter',
    description:
      'Step-by-step guides and FAQs for My GeoCenter: GIS/CAD file conversion, live snow depth & weather map, offline GPS field recording, Canadian LSD lookups, TDG Placards, SDS Sheets, driver commissions & Delivery Dispatch.',
    keywords:
      'My GeoCenter help, GIS converter instructions, offline GPS field tracking guide, hotshot delivery dispatch FAQ, TDG placard SDS dispatch guide',
    ogImage: '/tracking-preview-weather-snow.jpg',
    priority: '0.85',
    changefreq: 'weekly',
  },
};

const PATH_TO_TAB: Record<string, string> = {};
for (const meta of Object.values(SEO_PAGES)) {
  PATH_TO_TAB[meta.path.toLowerCase()] = meta.tab;
}

export function getTabFromPath(pathname: string): string | null {
  const clean = (pathname || '/').replace(/\/+$/, '').toLowerCase() || '/';
  return PATH_TO_TAB[clean] || null;
}

export function getPathForTab(tab: string): string {
  return SEO_PAGES[tab]?.path || '/';
}
