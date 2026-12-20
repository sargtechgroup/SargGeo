export type FormatCategory =
  | 'vector'
  | 'cad'
  | 'gps'
  | 'table'
  | 'raster';

export interface FormatEntry {
  id: string;
  name: string;
  category: FormatCategory;
  extensions: string[];
  read: boolean;
  write: boolean;
  notes?: string;
  multiFile?: boolean;
  fixedCrs?: string;
  /** Whether My GeoCenter runs live conversion directly in browser/Node without external GDAL */
  liveEngine?: boolean;
}

export const FORMAT_CATEGORIES: {
  id: FormatCategory;
  label: string;
  description: string;
  count: number;
}[] = [
  {
    id: 'vector',
    label: 'GIS vector formats',
    description: 'Points, lines and polygons with attributes — the most common GIS data.',
    count: 40,
  },
  {
    id: 'cad',
    label: 'CAD drawings',
    description: 'AutoCAD and MicroStation drawings.',
    count: 3,
  },
  {
    id: 'gps',
    label: 'GPS & navigation',
    description: 'Tracks, routes and points of interest from GPS devices and navigation apps.',
    count: 19,
  },
  {
    id: 'table',
    label: 'Tables & spreadsheets',
    description: 'Tables with coordinate columns (X/Y, longitude/latitude) or WKT geometry.',
    count: 5,
  },
  {
    id: 'raster',
    label: 'Raster formats',
    description: 'Images, elevation models and other gridded data.',
    count: 59,
  },
];

export const FORMATS_CATALOG: FormatEntry[] = [
  // ===================== GIS VECTOR FORMATS (40) =====================
  { id: 'avcbin', name: 'Arc/Info Binary Coverage', category: 'vector', extensions: ['.adf'], read: true, write: false, multiFile: true, notes: 'Several files — upload all parts or a ZIP.' },
  { id: 'avce00', name: 'Arc/Info E00 (ASCII) Coverage', category: 'vector', extensions: ['.e00'], read: true, write: false, liveEngine: true },
  { id: 'openfilegdb', name: 'ESRI File Geodatabase (vector)', category: 'vector', extensions: ['.gdb'], read: true, write: true, multiFile: true, notes: 'Several files — upload all parts or a ZIP.' },
  { id: 'esrijson', name: 'Esri JSON (Feature/Geometry JSON)', category: 'vector', extensions: ['.json'], read: true, write: false, liveEngine: true },
  { id: 'shp', name: 'ESRI Shapefile', category: 'vector', extensions: ['.shp'], read: true, write: true, multiFile: true, liveEngine: true, notes: 'Several files — upload all parts or a ZIP.' },
  { id: 'fgb', name: 'FlatGeobuf (FGB)', category: 'vector', extensions: ['.fgb'], read: true, write: true },
  { id: 'gxt', name: 'Geoconcept Export (GXT)', category: 'vector', extensions: ['.gxt', '.txt'], read: true, write: true, liveEngine: true },
  { id: 'gml', name: 'Geography Markup Language', category: 'vector', extensions: ['.gml', '.xml'], read: true, write: true, liveEngine: true },
  { id: 'geojson', name: 'GeoJSON', category: 'vector', extensions: ['.geojson', '.json'], read: true, write: true, fixedCrs: 'EPSG:4326', liveEngine: true, notes: 'Always in EPSG:4326 (WGS 84).' },
  { id: 'geojsonseq', name: 'GeoJSON Text Sequences (NDJSON)', category: 'vector', extensions: ['.geojsonl', '.geojsons', '.ndjson', '.json'], read: true, write: true, fixedCrs: 'EPSG:4326', liveEngine: true, notes: 'Always in EPSG:4326 (WGS 84).' },
  { id: 'gpkg_vec', name: 'GeoPackage (vector)', category: 'vector', extensions: ['.gpkg'], read: true, write: true },
  { id: 'georss', name: 'GeoRSS (RSS/Atom with geographic extensions)', category: 'vector', extensions: ['.xml', '.rss', '.atom'], read: true, write: true, fixedCrs: 'EPSG:4326', liveEngine: true, notes: 'Always in EPSG:4326 (WGS 84).' },
  { id: 'geopdf_vec', name: 'Geospatial PDF (GeoPDF)', category: 'vector', extensions: ['.pdf'], read: true, write: true },
  { id: 'citygml', name: 'GML (application schema) — CityGML', category: 'vector', extensions: ['.gml', '.citygml'], read: true, write: false, multiFile: true, liveEngine: true, notes: 'Several files — upload all parts or a ZIP.' },
  { id: 'gmt', name: 'GMT ASCII Vectors (.gmt)', category: 'vector', extensions: ['.gmt'], read: true, write: true, liveEngine: true },
  { id: 's57', name: 'IHO S-57 (ENC) Electronic Navigational Chart', category: 'vector', extensions: ['.000'], read: true, write: false, multiFile: true, fixedCrs: 'EPSG:4326', notes: 'Several files — upload all parts or a ZIP. Always in EPSG:4326 (WGS 84).' },
  { id: 'interlis1', name: 'INTERLIS 1 Transfer Format (ITF)', category: 'vector', extensions: ['.itf'], read: true, write: false, liveEngine: true },
  { id: 'kml', name: 'Keyhole Markup Language', category: 'vector', extensions: ['.kml'], read: true, write: true, fixedCrs: 'EPSG:4326', liveEngine: true, notes: 'Always in EPSG:4326 (WGS 84).' },
  { id: 'kmz', name: 'Keyhole Markup Language (Compressed)', category: 'vector', extensions: ['.kmz'], read: true, write: true, fixedCrs: 'EPSG:4326', liveEngine: true, notes: 'Always in EPSG:4326 (WGS 84).' },
  { id: 'mapml', name: 'Map Markup Language (MapML)', category: 'vector', extensions: ['.mapml'], read: true, write: true, liveEngine: true },
  { id: 'mvt', name: 'Mapbox Vector Tiles (directory layout)', category: 'vector', extensions: ['.pbf', '.mvt'], read: true, write: true, multiFile: true, fixedCrs: 'EPSG:3857', notes: 'Several files — upload all parts or a ZIP. Always in EPSG:3857.' },
  { id: 'mif', name: 'MapInfo Interchange Format', category: 'vector', extensions: ['.mif'], read: true, write: true, multiFile: true, liveEngine: true, notes: 'Several files — upload all parts or a ZIP.' },
  { id: 'tab', name: 'MapInfo TAB (binary)', category: 'vector', extensions: ['.tab'], read: true, write: true, multiFile: true, notes: 'Several files — upload all parts or a ZIP.' },
  { id: 'mbtiles_vec', name: 'MBTiles (vector content)', category: 'vector', extensions: ['.mbtiles'], read: true, write: true, fixedCrs: 'EPSG:3857', notes: 'Always in EPSG:3857.' },
  { id: 'mbtiles_mvt', name: 'MBTiles with Mapbox Vector Tiles', category: 'vector', extensions: ['.mbtiles'], read: true, write: true, fixedCrs: 'EPSG:3857', notes: 'Always in EPSG:3857.' },
  { id: 'netcdf_vec', name: 'Network Common Data Form (vector features)', category: 'vector', extensions: ['.nc'], read: true, write: true },
  { id: 'jsonfg', name: 'OGC Features and Geometries JSON (JSON-FG)', category: 'vector', extensions: ['.jsonfg', '.json'], read: true, write: true, liveEngine: true },
  { id: 'jml', name: 'OpenJUMP JML (JCS Data File)', category: 'vector', extensions: ['.jml'], read: true, write: true, liveEngine: true },
  { id: 'osm', name: 'OpenStreetMap XML / PBF', category: 'vector', extensions: ['.osm', '.osm.pbf', '.pbf'], read: true, write: false, fixedCrs: 'EPSG:4326', liveEngine: true, notes: 'Always in EPSG:4326 (WGS 84).' },
  { id: 'geoparquet', name: 'Parquet / GeoParquet', category: 'vector', extensions: ['.parquet'], read: true, write: true },
  { id: 'pix_vec', name: 'PCI Geomatics Database File (vector segments)', category: 'vector', extensions: ['.pix'], read: true, write: true },
  { id: 'pmtiles', name: 'Protomaps PMTiles (vector tiles)', category: 'vector', extensions: ['.pmtiles'], read: true, write: true, fixedCrs: 'EPSG:3857', notes: 'Always in EPSG:3857.' },
  { id: 'sosi', name: 'Samordnet Opplegg for Stedfestet Informasjon (Norway)', category: 'vector', extensions: ['.sos'], read: true, write: false, liveEngine: true },
  { id: 'svg', name: 'Scalable Vector Graphics (with GeoItems tags)', category: 'vector', extensions: ['.svg'], read: true, write: false, liveEngine: true },
  { id: 'selafin', name: 'Selafin/Seraphin (TELEMAC hydraulic model)', category: 'vector', extensions: ['.slf', '.res', '.sel'], read: true, write: true },
  { id: 'sqlite', name: 'SQLite / SpatiaLite', category: 'vector', extensions: ['.sqlite', '.sqlite3', '.db'], read: true, write: true },
  { id: 'topojson', name: 'TopoJSON (topological GeoJSON)', category: 'vector', extensions: ['.topojson', '.json'], read: true, write: true, fixedCrs: 'EPSG:4326', liveEngine: true, notes: 'Always in EPSG:4326 (WGS 84).' },
  { id: 'vdv', name: 'VDV-451/VDV-452 (public transport data)', category: 'vector', extensions: ['.x10'], read: true, write: true, fixedCrs: 'EPSG:4326', liveEngine: true, notes: 'Always in EPSG:4326 (WGS 84).' },
  { id: 'wasp', name: 'WAsP .map (wind atlas terrain map)', category: 'vector', extensions: ['.map'], read: true, write: true, liveEngine: true },
  { id: 'shz', name: 'Zipped ESRI Shapefile (.shp.zip / .shz)', category: 'vector', extensions: ['.shp.zip', '.shz'], read: true, write: true, liveEngine: true },

  // ===================== CAD DRAWINGS (3) =====================
  { id: 'dxf', name: 'AutoCAD Drawing Interchange Format', category: 'cad', extensions: ['.dxf'], read: true, write: true, liveEngine: true },
  { id: 'dwg', name: 'AutoCAD DWG', category: 'cad', extensions: ['.dwg'], read: true, write: true },
  { id: 'dgn', name: 'MicroStation DGN (V7)', category: 'cad', extensions: ['.dgn'], read: true, write: true },

  // ===================== GPS & NAVIGATION (19) =====================
  { id: 'gpl', name: 'DeLorme GPL', category: 'gps', extensions: ['.gpl'], read: true, write: false, fixedCrs: 'EPSG:4326', liveEngine: true, notes: 'Always in EPSG:4326 (WGS 84).' },
  { id: 'an1', name: 'DeLorme Street Atlas AN1 (drawing file)', category: 'gps', extensions: ['.an1'], read: true, write: false, fixedCrs: 'EPSG:4326', notes: 'Always in EPSG:4326 (WGS 84).' },
  { id: 'igc', name: 'FAI/IGC Flight Recorder Data Format', category: 'gps', extensions: ['.igc'], read: true, write: false, fixedCrs: 'EPSG:4326', liveEngine: true, notes: 'Always in EPSG:4326 (WGS 84).' },
  { id: 'fit', name: 'Garmin FIT (Flexible & Interoperable Data Transfer)', category: 'gps', extensions: ['.fit'], read: true, write: false, fixedCrs: 'EPSG:4326', liveEngine: true, notes: 'Always in EPSG:4326 (WGS 84).' },
  { id: 'garmin_gdb', name: 'Garmin MapSource GDB', category: 'gps', extensions: ['.gdb'], read: true, write: false, fixedCrs: 'EPSG:4326', notes: 'Always in EPSG:4326 (WGS 84).' },
  { id: 'garmin_txt', name: 'Garmin MapSource Text', category: 'gps', extensions: ['.txt'], read: true, write: false, fixedCrs: 'EPSG:4326', liveEngine: true, notes: 'Always in EPSG:4326 (WGS 84).' },
  { id: 'garmin_csv', name: 'Garmin POI database (CSV for POI Loader)', category: 'gps', extensions: ['.csv'], read: true, write: false, fixedCrs: 'EPSG:4326', liveEngine: true, notes: 'Always in EPSG:4326 (WGS 84).' },
  { id: 'gpi', name: 'Garmin Points of Interest (.gpi)', category: 'gps', extensions: ['.gpi'], read: true, write: false, fixedCrs: 'EPSG:4326', notes: 'Always in EPSG:4326 (WGS 84).' },
  { id: 'loc', name: 'Geocaching.com LOC', category: 'gps', extensions: ['.loc'], read: true, write: false, fixedCrs: 'EPSG:4326', liveEngine: true, notes: 'Always in EPSG:4326 (WGS 84).' },
  { id: 'google_timeline', name: 'Google Location History Timeline JSON (Android export)', category: 'gps', extensions: ['.json'], read: true, write: false, fixedCrs: 'EPSG:4326', liveEngine: true, notes: 'Always in EPSG:4326 (WGS 84).' },
  { id: 'gpx', name: 'GPS Exchange Format', category: 'gps', extensions: ['.gpx'], read: true, write: true, fixedCrs: 'EPSG:4326', liveEngine: true, notes: 'Always in EPSG:4326 (WGS 84).' },
  { id: 'gtm', name: 'GPS TrackMaker', category: 'gps', extensions: ['.gtm', '.gtz'], read: true, write: true, fixedCrs: 'EPSG:4326', notes: 'Always in EPSG:4326 (WGS 84).' },
  { id: 'mapfactor', name: 'Mapfactor Navigator XML', category: 'gps', extensions: ['.xml'], read: true, write: false, fixedCrs: 'EPSG:4326', liveEngine: true, notes: 'Always in EPSG:4326 (WGS 84).' },
  { id: 'nmea', name: 'NMEA 0183 Sentences', category: 'gps', extensions: ['.nmea', '.nme', '.txt', '.log'], read: true, write: false, fixedCrs: 'EPSG:4326', liveEngine: true, notes: 'Always in EPSG:4326 (WGS 84).' },
  { id: 'ozi', name: 'OziExplorer', category: 'gps', extensions: ['.plt', '.wpt', '.rte'], read: true, write: true, multiFile: true, fixedCrs: 'EPSG:4326', liveEngine: true, notes: 'Several files — upload all parts or a ZIP. Always in EPSG:4326 (WGS 84).' },
  { id: 'tomtom_itn', name: 'TomTom Itineraries (.itn)', category: 'gps', extensions: ['.itn'], read: true, write: true, fixedCrs: 'EPSG:4326', liveEngine: true, notes: 'Always in EPSG:4326 (WGS 84).' },
  { id: 'tomtom_places', name: 'TomTom Places Itineraries (.itn)', category: 'gps', extensions: ['.itn'], read: true, write: true, fixedCrs: 'EPSG:4326', liveEngine: true, notes: 'Always in EPSG:4326 (WGS 84).' },
  { id: 'tomtom_asc', name: 'TomTom POI file (.asc)', category: 'gps', extensions: ['.asc'], read: true, write: false, fixedCrs: 'EPSG:4326', liveEngine: true, notes: 'Always in EPSG:4326 (WGS 84).' },
  { id: 'tomtom_ov2', name: 'TomTom POI file (.ov2)', category: 'gps', extensions: ['.ov2'], read: true, write: true, fixedCrs: 'EPSG:4326', liveEngine: true, notes: 'Always in EPSG:4326 (WGS 84).' },

  // ===================== TABLES & SPREADSHEETS (5) =====================
  { id: 'csv', name: 'Comma-Separated Values with XY columns', category: 'table', extensions: ['.csv'], read: true, write: true, liveEngine: true, notes: 'Clean CSV for MS Excel, LibreOffice Calc, Google Sheets, Tableau, SPSS or SQL.' },
  { id: 'xls', name: 'Microsoft Excel 97-2003 spreadsheet', category: 'table', extensions: ['.xls'], read: true, write: false, liveEngine: true },
  { id: 'xlsx', name: 'MS Office Open XML spreadsheet', category: 'table', extensions: ['.xlsx'], read: true, write: true, liveEngine: true },
  { id: 'ods', name: 'OpenDocument Spreadsheet (with XY)', category: 'table', extensions: ['.ods'], read: true, write: true, liveEngine: true },
  { id: 'wkt', name: 'Well-Known Text (.csv + WKT column)', category: 'table', extensions: ['.csv', '.wkt', '.txt'], read: true, write: true, liveEngine: true },

  // ===================== RASTER FORMATS (59) =====================
  { id: 'aaigrid', name: 'Arc/Info ASCII Grid', category: 'raster', extensions: ['.asc', '.txt'], read: true, write: true, liveEngine: true },
  { id: 'xyz', name: 'ASCII Gridded XYZ', category: 'raster', extensions: ['.xyz', '.txt', '.csv'], read: true, write: true, liveEngine: true },
  { id: 'cals', name: 'CALS Type 1 Raster', category: 'raster', extensions: ['.cal', '.ct1'], read: true, write: true },
  { id: 'envi', name: 'ENVI Raster (HDR labelled)', category: 'raster', extensions: ['.img', '.bsq', '.bip', '.bil'], read: true, write: false, multiFile: true, liveEngine: true, notes: 'Several files — upload all parts or a ZIP.' },
  { id: 'lan', name: 'Erdas 7.x LAN/GIS', category: 'raster', extensions: ['.lan', '.gis'], read: true, write: true },
  { id: 'hfa', name: 'Erdas Imagine IMG', category: 'raster', extensions: ['.img'], read: true, write: true },
  { id: 'ers', name: 'ERMapper ERS (raster header)', category: 'raster', extensions: ['.ers'], read: true, write: true, multiFile: true, notes: 'Several files — upload all parts or a ZIP.' },
  { id: 'ehdr', name: 'ESRI .hdr Labelled (BIL/BSQ/BIP)', category: 'raster', extensions: ['.bil', '.bsq', '.bip'], read: true, write: false, multiFile: true, liveEngine: true, notes: 'Several files — upload all parts or a ZIP.' },
  { id: 'fits', name: 'Flexible Image Transport System (FITS)', category: 'raster', extensions: ['.fits', '.fts'], read: true, write: true },
  { id: 'vrt', name: 'GDAL Virtual Raster (VRT)', category: 'raster', extensions: ['.vrt'], read: true, write: false, liveEngine: true },
  { id: 'gpkg_ras', name: 'GeoPackage (raster tiles)', category: 'raster', extensions: ['.gpkg'], read: true, write: true },
  { id: 'geopdf_ras', name: 'Geospatial PDF (GeoPDF)', category: 'raster', extensions: ['.pdf'], read: true, write: true },
  { id: 'gsag', name: 'Golden Software ASCII Grid', category: 'raster', extensions: ['.grd', '.txt'], read: true, write: true, liveEngine: true },
  { id: 'gs7bg', name: 'Golden Software Surfer 7 Binary Grid', category: 'raster', extensions: ['.grd'], read: true, write: false, liveEngine: true },
  { id: 'gif', name: 'Graphics Interchange Format', category: 'raster', extensions: ['.gif'], read: true, write: true, liveEngine: true },
  { id: 'hf2', name: 'HF2/HFZ Heightfield', category: 'raster', extensions: ['.hf2', '.hfz'], read: true, write: true, liveEngine: true },
  { id: 'hdf5', name: 'Hierarchical Data Format 5 (HDF5)', category: 'raster', extensions: ['.h5', '.hdf5', '.he5'], read: true, write: false },
  { id: 'rst', name: 'Idrisi Raster (RST/RDC)', category: 'raster', extensions: ['.rst'], read: true, write: true, multiFile: true, notes: 'Several files — upload all parts or a ZIP.' },
  { id: 'ilwis', name: 'ILWIS Raster Map', category: 'raster', extensions: ['.mpr'], read: true, write: true, multiFile: true, notes: 'Several files — upload all parts or a ZIP.' },
  { id: 'isce', name: 'ISCE Raster (InSAR Scientific Computing Environment)', category: 'raster', extensions: ['.isce', '.slc'], read: true, write: true, multiFile: true, notes: 'Several files — upload all parts or a ZIP.' },
  { id: 'jpeg', name: 'Joint Photographic Experts Group', category: 'raster', extensions: ['.jpg', '.jpeg', '.jpe'], read: true, write: true, liveEngine: true, notes: 'Upload world file (.jgw) together with the image.' },
  { id: 'jp2', name: 'JPEG 2000 (JP2/J2K)', category: 'raster', extensions: ['.jp2', '.j2k', '.jpf'], read: true, write: true },
  { id: 'kmlsuperoverlay', name: 'KML Superoverlay (KMZ)', category: 'raster', extensions: ['.kmz', '.kml'], read: true, write: true, multiFile: true, fixedCrs: 'EPSG:4326', notes: 'Several files — upload all parts or a ZIP. Always in EPSG:4326 (WGS 84).' },
  { id: 'kro', name: 'KOLOR Raw (KRO)', category: 'raster', extensions: ['.kro'], read: true, write: true },
  { id: 'blx', name: 'Magellan Topo BLX', category: 'raster', extensions: ['.blx', '.xlb'], read: true, write: true, fixedCrs: 'EPSG:4326', notes: 'Always in EPSG:4326 (WGS 84).' },
  { id: 'mbtiles_ras', name: 'MBTiles (raster tiles)', category: 'raster', extensions: ['.mbtiles'], read: true, write: true, fixedCrs: 'EPSG:3857', notes: 'Always in EPSG:3857.' },
  { id: 'mrf', name: 'Meta Raster Format (MRF)', category: 'raster', extensions: ['.mrf'], read: true, write: true, multiFile: true, notes: 'Several files — upload all parts or a ZIP.' },
  { id: 'dted', name: 'Military Elevation Data (DTED)', category: 'raster', extensions: ['.dt0', '.dt1', '.dt2'], read: true, write: false, fixedCrs: 'EPSG:4326', liveEngine: true, notes: 'Always in EPSG:4326 (WGS 84).' },
  { id: 'elas', name: 'NASA ELAS Raster', category: 'raster', extensions: ['.elas'], read: true, write: true },
  { id: 'pds4', name: 'NASA Planetary Data System v4 (PDS4)', category: 'raster', extensions: ['.xml'], read: true, write: true, multiFile: true, notes: 'Several files — upload all parts or a ZIP.' },
  { id: 'nitf', name: 'National Imagery Transmission Format (NITF)', category: 'raster', extensions: ['.ntf', '.nitf'], read: true, write: true },
  { id: 'pnm', name: 'Netpbm Portable Any Map (PNM/PPM/PGM)', category: 'raster', extensions: ['.pnm', '.ppm', '.pgm', '.pbm'], read: true, write: true, liveEngine: true },
  { id: 'netcdf_ras', name: 'Network Common Data Form', category: 'raster', extensions: ['.nc'], read: true, write: true },
  { id: 'nwt_grd', name: 'Northwood/Vertical Mapper GRD', category: 'raster', extensions: ['.grd'], read: true, write: false, multiFile: true, notes: 'Several files — upload all parts or a ZIP.' },
  { id: 'ntv2', name: 'NTv2 Datum Shift Grid', category: 'raster', extensions: ['.gsb'], read: true, write: false, fixedCrs: 'EPSG:4326', notes: 'Always in EPSG:4326 (WGS 84).' },
  { id: 'ozf', name: 'OziExplorer Image File (ozf/ozf2/ozfx3)', category: 'raster', extensions: ['.ozf', '.ozf2', '.ozfx3'], read: true, write: false },
  { id: 'ozi_map', name: 'OziExplorer MAP (calibration file)', category: 'raster', extensions: ['.map'], read: true, write: false },
  { id: 'rsw', name: 'Panorama Raster Map File (RSW)', category: 'raster', extensions: ['.rsw', '.mtw'], read: true, write: true },
  { id: 'paux', name: 'PCI .aux Labelled Raw Raster', category: 'raster', extensions: ['.paux'], read: true, write: true, multiFile: true, notes: 'Several files — upload all parts or a ZIP.' },
  { id: 'pix_ras', name: 'PCI Geomatics Database File (PIX)', category: 'raster', extensions: ['.pix'], read: true, write: true },
  { id: 'png', name: 'Portable Network Graphics', category: 'raster', extensions: ['.png'], read: true, write: true, liveEngine: true, notes: 'Upload world file (.pgw) together with the image.' },
  { id: 'r_raster', name: 'R Raster (GRD/GRI)', category: 'raster', extensions: ['.grd'], read: true, write: true, multiFile: true, notes: 'Several files — upload all parts or a ZIP.' },
  { id: 'rasterlite', name: 'Rasterlite (SQLite raster tiles)', category: 'raster', extensions: ['.sqlite'], read: true, write: true },
  { id: 'sdat', name: 'SAGA GIS Binary Grid', category: 'raster', extensions: ['.sdat'], read: true, write: true, multiFile: true, notes: 'Several files — upload all parts or a ZIP.' },
  { id: 'sigdem', name: 'Scaled Integer Gridded DEM (SIGDEM)', category: 'raster', extensions: ['.sigdem'], read: true, write: true },
  { id: 'sgi', name: 'SGI Image (IRIS RGB)', category: 'raster', extensions: ['.rgb', '.sgi', '.rgba', '.bw'], read: true, write: true },
  { id: 'srtmhgt', name: 'SRTM HGT (Shuttle Radar Topography Mission)', category: 'raster', extensions: ['.hgt'], read: true, write: false, fixedCrs: 'EPSG:4326', liveEngine: true, notes: 'Always in EPSG:4326 (WGS 84).' },
  { id: 'terragen', name: 'Terragen Terrain File', category: 'raster', extensions: ['.ter', '.terrain'], read: true, write: true, liveEngine: true },
  { id: 'geotiff', name: 'TIFF with georeferencing (GeoTIFF)', category: 'raster', extensions: ['.tif', '.tiff'], read: true, write: true, liveEngine: true },
  { id: 'usgsdem', name: 'USGS ASCII DEM (and CDED)', category: 'raster', extensions: ['.dem'], read: true, write: true },
  { id: 'isis2', name: 'USGS ISIS Cube (version 2)', category: 'raster', extensions: ['.cub'], read: true, write: true },
  { id: 'isis3', name: 'USGS ISIS Cube (version 3)', category: 'raster', extensions: ['.cub', '.lbl'], read: true, write: true },
  { id: 'mff', name: 'Vexcel MFF Raster', category: 'raster', extensions: ['.hdr'], read: true, write: true, multiFile: true, notes: 'Several files — upload all parts or a ZIP.' },
  { id: 'bt', name: 'VTP Binary Terrain (BT)', category: 'raster', extensions: ['.bt'], read: true, write: true, liveEngine: true },
  { id: 'webp', name: 'WebP Image', category: 'raster', extensions: ['.webp'], read: true, write: true, liveEngine: true },
  { id: 'bmp', name: 'Windows Bitmap', category: 'raster', extensions: ['.bmp'], read: true, write: true, liveEngine: true },
  { id: 'grib', name: 'WMO GRIdded Binary (GRIB/GRIB2)', category: 'raster', extensions: ['.grb', '.grib', '.grb2', '.grib2'], read: true, write: false },
  { id: 'zarr', name: 'Zarr Array Store (v2/v3)', category: 'raster', extensions: ['.zarr'], read: true, write: true, multiFile: true, notes: 'Several files — upload all parts or a ZIP.' },
  { id: 'zmap', name: 'ZMap Plus Grid', category: 'raster', extensions: ['.dat', '.zmap'], read: true, write: true, liveEngine: true },
];

export const VECTOR_OUTPUT_TARGETS = [
  { id: 'csv', label: 'CSV (Clean XY / WKT)', ext: '.csv', description: 'Excel, LibreOffice, Google Sheets, Tableau, SPSS, SQL' },
  { id: 'shp', label: 'ESRI Shapefile (.shp.zip)', ext: '.shp.zip', description: 'Binary .shp + .shx + .dbf + .prj archive for ArcGIS / QGIS' },
  { id: 'geojson', label: 'GeoJSON', ext: '.geojson', fixedCrs: 'EPSG:4326', description: 'RFC 7946 standard (always WGS 84)' },
  { id: 'kml', label: 'KML (Google Earth)', ext: '.kml', fixedCrs: 'EPSG:4326', description: 'Keyhole Markup Language (always WGS 84)' },
  { id: 'kmz', label: 'KMZ (Compressed KML)', ext: '.kmz', fixedCrs: 'EPSG:4326', description: 'Zipped KML archive (always WGS 84)' },
  { id: 'gpx', label: 'GPX (GPS Exchange)', ext: '.gpx', fixedCrs: 'EPSG:4326', description: 'Waypoints, tracks & routes (always WGS 84)' },
  { id: 'xlsx', label: 'Excel (.xlsx)', ext: '.xlsx', description: 'MS Office Open XML spreadsheet with XY/WKT' },
  { id: 'ods', label: 'OpenDocument (.ods)', ext: '.ods', description: 'LibreOffice Calc spreadsheet' },
  { id: 'dxf', label: 'AutoCAD DXF', ext: '.dxf', description: 'CAD Drawing Interchange Format' },
  { id: 'mif', label: 'MapInfo MIF/MID (.mif.zip)', ext: '.mif.zip', description: 'MapInfo Interchange Format geometry + attributes' },
  { id: 'wkt', label: 'Well-Known Text (.wkt)', ext: '.wkt', description: 'CSV table with WKT geometry column' },
  { id: 'geojsonseq', label: 'GeoJSONL / NDJSON', ext: '.geojsonl', fixedCrs: 'EPSG:4326', description: 'Newline-delimited GeoJSON (always WGS 84)' },
  { id: 'gml', label: 'GML (.gml)', ext: '.gml', description: 'OGC Geography Markup Language' },
  { id: 'jml', label: 'OpenJUMP JML (.jml)', ext: '.jml', description: 'OpenJUMP JCS XML FeatureCollection' },
  { id: 'mapml', label: 'MapML (.mapml)', ext: '.mapml', description: 'W3C Map Markup Language' },
  { id: 'georss', label: 'GeoRSS (.xml)', ext: '.xml', fixedCrs: 'EPSG:4326', description: 'Atom/RSS with geographic tags (always WGS 84)' },
  { id: 'topojson', label: 'TopoJSON (.topojson)', ext: '.topojson', fixedCrs: 'EPSG:4326', description: 'Topological JSON (always WGS 84)' },
  { id: 'jsonfg', label: 'OGC JSON-FG (.jsonfg)', ext: '.jsonfg', description: 'OGC Features & Geometries JSON' },
  { id: 'ozi', label: 'OziExplorer Waypoints (.wpt)', ext: '.wpt', fixedCrs: 'EPSG:4326', description: 'OziExplorer WGS 84 waypoints' },
  { id: 'tomtom_itn', label: 'TomTom Itinerary (.itn)', ext: '.itn', fixedCrs: 'EPSG:4326', description: 'TomTom navigation route stops' },
  { id: 'tomtom_ov2', label: 'TomTom Binary POI (.ov2)', ext: '.ov2', fixedCrs: 'EPSG:4326', description: 'TomTom binary POI database' },
  { id: 'gxt', label: 'Geoconcept Export (.gxt)', ext: '.gxt', description: 'Geoconcept tabular GIS vector export' },
  { id: 'wasp', label: 'WAsP Terrain Contours (.map)', ext: '.map', description: 'Wind Atlas Analysis & Application Program contour map' },
  { id: 'vdv', label: 'VDV-451 Public Transport (.x10)', ext: '.x10', fixedCrs: 'EPSG:4326', description: 'European transit stops & routes table' },
];

export const RASTER_OUTPUT_TARGETS = [
  { id: 'png', label: 'PNG (+ .pgw World File)', ext: '.png', description: 'Lossless raster image with optional world file' },
  { id: 'jpeg', label: 'JPEG (+ .jgw World File)', ext: '.jpg', description: 'Compressed raster image with optional world file' },
  { id: 'webp', label: 'WebP Image', ext: '.webp', description: 'Modern web-optimized raster format' },
  { id: 'aaigrid', label: 'Arc/Info ASCII Grid (.asc)', ext: '.asc', description: 'Elevation / gridded ASCII raster' },
  { id: 'gsag', label: 'Golden Software ASCII Grid (.grd)', ext: '.grd', description: 'Surfer DSAA gridded elevation format' },
  { id: 'zmap', label: 'ZMap Plus Grid (.zmap)', ext: '.zmap', description: 'Oil & gas seismic/surface elevation grid' },
  { id: 'bt', label: 'VTP Binary Terrain (.bt)', ext: '.bt', description: '3D binary terrain heightfield' },
  { id: 'hf2', label: 'HF2 Heightfield (.hf2)', ext: '.hf2', description: 'L3DT / GIS tiled binary heightfield' },
  { id: 'terragen', label: 'Terragen Terrain (.ter)', ext: '.ter', description: 'Terragen 3D elevation terrain file' },
  { id: 'pnm', label: 'Netpbm Graymap (.pgm)', ext: '.pgm', description: 'Portable Graymap raster' },
  { id: 'xyz', label: 'ASCII Gridded XYZ (.xyz)', ext: '.xyz', description: 'X Y Value point grid' },
];
