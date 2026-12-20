export interface SampleDatasetSpec {
  id: string;
  label: string;
  format: string;
  fileName: string;
  mimeType: string;
  content: string;
  description: string;
}

export const SAMPLE_DATASETS: SampleDatasetSpec[] = [
  {
    id: 'world-hubs-geojson',
    label: 'European GIS Hubs (GeoJSON)',
    format: 'GeoJSON',
    fileName: 'european_gis_hubs.geojson',
    mimeType: 'application/geo+json',
    description: 'Points + route polyline across Prague, Vienna, Munich, Zurich, and Amsterdam.',
    content: JSON.stringify(
      {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [14.4378, 50.0755] },
            properties: { name: 'Prague GeoCenter', country: 'Czechia', crs_local: 'EPSG:5514', elevation_m: 235 },
          },
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [16.3738, 48.2082] },
            properties: { name: 'Vienna Survey Office', country: 'Austria', crs_local: 'EPSG:31287', elevation_m: 171 },
          },
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [11.582, 48.1351] },
            properties: { name: 'Munich Mapping Hub', country: 'Germany', crs_local: 'EPSG:31467', elevation_m: 519 },
          },
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [4.9041, 52.3676] },
            properties: { name: 'Amsterdam RD Station', country: 'Netherlands', crs_local: 'EPSG:28992', elevation_m: 2 },
          },
          {
            type: 'Feature',
            geometry: {
              type: 'LineString',
              coordinates: [
                [14.4378, 50.0755],
                [16.3738, 48.2082],
                [11.582, 48.1351],
                [4.9041, 52.3676],
              ],
            },
            properties: { name: 'Central Europe Survey Corridor', country: 'EU', crs_local: 'EPSG:3035', elevation_m: 0 },
          },
        ],
      },
      null,
      2
    ),
  },
  {
    id: 'alpine-gpx',
    label: 'Alpine Ridge Track (GPX)',
    format: 'GPX',
    fileName: 'alpine_ridge_track.gpx',
    mimeType: 'application/gpx+xml',
    description: 'GPS Exchange waypoints & elevation track in the Swiss Alps.',
    content: `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="My GeoCenter Sample">
  <wpt lat="46.5422" lon="7.9821"><ele>2061</ele><name>Kleine Scheidegg</name></wpt>
  <wpt lat="46.5594" lon="7.9856"><ele>2320</ele><name>Eigergletscher</name></wpt>
  <trk>
    <name>Eiger Trail</name>
    <trkseg>
      <trkpt lat="46.5422" lon="7.9821"><ele>2061</ele></trkpt>
      <trkpt lat="46.5495" lon="7.9840"><ele>2180</ele></trkpt>
      <trkpt lat="46.5551" lon="7.9849"><ele>2265</ele></trkpt>
      <trkpt lat="46.5594" lon="7.9856"><ele>2320</ele></trkpt>
    </trkseg>
  </trk>
</gpx>`,
  },
  {
    id: 'sites-csv',
    label: 'Field Stations Table (CSV)',
    format: 'CSV',
    fileName: 'field_stations.csv',
    mimeType: 'text/csv',
    description: 'Spreadsheet-ready CSV with longitude, latitude, sensor type, and status.',
    content: `station_id,name,longitude,latitude,sensor_type,status
ST-01,London Thames Gauge,-0.1276,51.5072,Hydrology,Active
ST-02,Paris Seine Beacon,2.3522,48.8566,Air Quality,Active
ST-03,New York Harbor Buoy,-74.0060,40.7128,Tidal,Active
ST-04,Sydney Harbour Probe,151.2093,-33.8688,Marine,Maintenance
ST-05,Auckland Sky Sensor,174.7633,-36.8485,Weather,Active`,
  },
  {
    id: 'cad-parcel-dxf',
    label: 'CAD Parcel Drawing (DXF)',
    format: 'DXF',
    fileName: 'survey_parcel.dxf',
    mimeType: 'application/dxf',
    description: 'AutoCAD DXF with closed parcel boundary LWPOLYLINE and corner POINTs.',
    content: `0
SECTION
2
HEADER
0
ENDSEC
0
SECTION
2
ENTITIES
0
LWPOLYLINE
8
PARCEL_BOUNDARY
90
4
70
1
10
-122.4194
20
37.7749
10
-122.4144
20
37.7749
10
-122.4144
20
37.7789
10
-122.4194
20
37.7789
0
POINT
8
BENCHMARKS
10
-122.4169
20
37.7769
0
ENDSEC
0
EOF`,
  },
  {
    id: 'dem-asc',
    label: 'Mini Elevation Grid (ASCII Raster)',
    format: 'ASCII Grid',
    fileName: 'terrain_sample.asc',
    mimeType: 'text/plain',
    description: 'Arc/Info ASCII Grid (.asc) DEM ready to convert to XYZ.',
    content: `ncols         5
nrows         5
xllcorner     14.400
yllcorner     50.050
cellsize      0.01
NODATA_value  -9999
245 251 260 258 249
240 255 274 268 252
238 252 281 271 255
234 246 263 259 248
230 239 247 244 236`,
  },
];
