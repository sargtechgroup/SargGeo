export interface CrsEntry {
  code: string; // e.g. "EPSG:4326"
  name: string;
  region: string;
  unit: 'degrees' | 'meters' | 'ftUS';
  proj4: string;
  featured?: boolean;
  family?: string;
}

export const FEATURED_CRS: CrsEntry[] = [
  {
    code: 'EPSG:4326',
    name: 'WGS 84',
    region: 'World (GPS / Geographic)',
    unit: 'degrees',
    proj4: '+proj=longlat +datum=WGS84 +no_defs +type=crs',
    featured: true,
    family: 'Global',
  },
  {
    code: 'EPSG:3857',
    name: 'WGS 84 / Pseudo-Mercator',
    region: 'World (Web Maps)',
    unit: 'meters',
    proj4: '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +wktext +no_defs +type=crs',
    featured: true,
    family: 'Global',
  },
  {
    code: 'EPSG:4258',
    name: 'ETRS89',
    region: 'Europe (Geographic)',
    unit: 'degrees',
    proj4: '+proj=longlat +ellps=GRS80 +no_defs +type=crs',
    featured: true,
    family: 'Europe',
  },
  {
    code: 'EPSG:3035',
    name: 'ETRS89 / LAEA Europe',
    region: 'Europe',
    unit: 'meters',
    proj4: '+proj=laea +lat_0=52 +lon_0=10 +x_0=4321000 +y_0=3210000 +ellps=GRS80 +units=m +no_defs +type=crs',
    featured: true,
    family: 'Europe',
  },
  {
    code: 'EPSG:3067',
    name: 'ETRS89 / TM35FIN(E,N)',
    region: 'Finland',
    unit: 'meters',
    proj4: '+proj=utm +zone=35 +ellps=GRS80 +units=m +no_defs +type=crs',
    featured: true,
    family: 'Europe',
  },
  {
    code: 'EPSG:3763',
    name: 'ETRS89 / Portugal TM06',
    region: 'Portugal',
    unit: 'meters',
    proj4: '+proj=tmerc +lat_0=39.6682583333333 +lon_0=-8.13310833333333 +k=1 +x_0=0 +y_0=0 +ellps=GRS80 +units=m +no_defs +type=crs',
    featured: true,
    family: 'Europe',
  },
  {
    code: 'EPSG:4269',
    name: 'NAD83',
    region: 'North America',
    unit: 'degrees',
    proj4: '+proj=longlat +datum=NAD83 +no_defs +type=crs',
    featured: true,
    family: 'Americas',
  },
  {
    code: 'EPSG:2272',
    name: 'NAD83 / Pennsylvania South (ftUS)',
    region: 'USA - Pennsylvania',
    unit: 'ftUS',
    proj4: '+proj=lcc +lat_0=39.3333333333333 +lon_0=-77.75 +lat_1=40.9666666666667 +lat_2=39.9333333333333 +x_0=600000 +y_0=0 +datum=NAD83 +units=us-ft +no_defs +type=crs',
    featured: true,
    family: 'Americas',
  },
  {
    code: 'EPSG:3674',
    name: 'NAD83(NSRS2007) / Texas South Central (ftUS)',
    region: 'USA - Texas',
    unit: 'ftUS',
    proj4: '+proj=lcc +lat_0=27.8333333333333 +lon_0=-99 +lat_1=30.2833333333333 +lat_2=28.3833333333333 +x_0=600000 +y_0=4000000 +ellps=GRS80 +units=us-ft +no_defs +type=crs',
    featured: true,
    family: 'Americas',
  },
  {
    code: 'EPSG:4267',
    name: 'NAD27',
    region: 'North America',
    unit: 'degrees',
    proj4: '+proj=longlat +datum=NAD27 +no_defs +type=crs',
    featured: true,
    family: 'Americas',
  },
  {
    code: 'EPSG:26799',
    name: 'NAD27 / California zone VII',
    region: 'USA - California',
    unit: 'ftUS',
    proj4: '+proj=lcc +lat_0=34.1333333333333 +lon_0=-118.333333333333 +lat_1=34.4166666666667 +lat_2=33.8666666666667 +x_0=1276106.4505969 +y_0=127079.524511049 +datum=NAD27 +units=us-ft +no_defs +type=crs',
    featured: true,
    family: 'Americas',
  },
  {
    code: 'EPSG:4283',
    name: 'GDA94',
    region: 'Australia',
    unit: 'degrees',
    proj4: '+proj=longlat +ellps=GRS80 +no_defs +type=crs',
    featured: true,
    family: 'Oceania',
  },
  {
    code: 'EPSG:2193',
    name: 'NZGD2000 / New Zealand Transverse Mercator 2000',
    region: 'New Zealand',
    unit: 'meters',
    proj4: '+proj=tmerc +lat_0=0 +lon_0=173 +k=0.9996 +x_0=1600000 +y_0=10000000 +ellps=GRS80 +units=m +no_defs +type=crs',
    featured: true,
    family: 'Oceania',
  },
  {
    code: 'EPSG:28992',
    name: 'Amersfoort / RD New',
    region: 'Netherlands',
    unit: 'meters',
    proj4: '+proj=sterea +lat_0=52.1561605555556 +lon_0=5.38763888888889 +k=0.9999079 +x_0=155000 +y_0=463000 +ellps=bessel +towgs84=565.4171,50.3319,465.5524,1.9342,-1.6677,9.1019,4.0725 +units=m +no_defs +type=crs',
    featured: true,
    family: 'Europe',
  },
  {
    code: 'EPSG:27700',
    name: 'OSGB36 / British National Grid',
    region: 'United Kingdom',
    unit: 'meters',
    proj4: '+proj=tmerc +lat_0=49 +lon_0=-2 +k=0.9996012717 +x_0=400000 +y_0=-100000 +ellps=airy +towgs84=446.448,-125.157,542.06,0.15,0.247,0.842,-20.489 +units=m +no_defs +type=crs',
    featured: true,
    family: 'Europe',
  },
  {
    code: 'EPSG:26191',
    name: 'Merchich / Nord Maroc',
    region: 'Morocco (North)',
    unit: 'meters',
    proj4: '+proj=lcc +lat_1=33.3 +lat_0=33.3 +lon_0=-5.4 +k_0=0.999625769 +x_0=500000 +y_0=300000 +ellps=clrk80ign +towgs84=31,146,47,0,0,0,0 +units=m +no_defs +type=crs',
    featured: true,
    family: 'Africa & Middle East',
  },
  {
    code: 'EPSG:5514',
    name: 'S-JTSK / Krovak East North',
    region: 'Czechia & Slovakia',
    unit: 'meters',
    proj4: '+proj=krovak +lat_0=49.5 +lon_0=24.8333333333333 +alpha=30.2881397527778 +k=0.9999 +x_0=0 +y_0=0 +ellps=bessel +towgs84=589,76,480,0,0,0,0 +units=m +no_defs +type=crs',
    featured: true,
    family: 'Europe',
  },
  {
    code: 'EPSG:2039',
    name: 'Israel 1993 / Israeli TM Grid',
    region: 'Israel',
    unit: 'meters',
    proj4: '+proj=tmerc +lat_0=31.7343936111111 +lon_0=35.2045169444444 +k=1.0000067 +x_0=219529.584 +y_0=626907.39 +ellps=GRS80 +units=m +no_defs +type=crs',
    featured: true,
    family: 'Africa & Middle East',
  },
  {
    code: 'EPSG:2100',
    name: 'GGRS87 / Greek Grid',
    region: 'Greece',
    unit: 'meters',
    proj4: '+proj=tmerc +lat_0=0 +lon_0=24 +k=0.9996 +x_0=500000 +y_0=0 +ellps=GRS80 +towgs84=-199.87,74.79,246.62,0,0,0,0 +units=m +no_defs +type=crs',
    featured: true,
    family: 'Europe',
  },
  {
    code: 'EPSG:31370',
    name: 'BD72 / Belgian Lambert 72',
    region: 'Belgium',
    unit: 'meters',
    proj4: '+proj=lcc +lat_0=90 +lon_0=4.36748666666667 +lat_1=51.1666672333333 +lat_2=49.8333339 +x_0=150000.013 +y_0=5400088.438 +ellps=intl +towgs84=-106.8686,52.2978,-103.7239,0.3366,-0.457,1.8422,-1.2747 +units=m +no_defs +type=crs',
    featured: true,
    family: 'Europe',
  },
  {
    code: 'EPSG:31700',
    name: 'Dealul Piscului 1970/ Stereo 70',
    region: 'Romania',
    unit: 'meters',
    proj4: '+proj=sterea +lat_0=46 +lon_0=25 +k=0.99975 +x_0=500000 +y_0=500000 +ellps=krass +towgs84=2.329,-147.042,-92.08,0.309,-0.325,-0.497,5.69 +units=m +no_defs +type=crs',
    featured: true,
    family: 'Europe',
  },
  {
    code: 'EPSG:4674',
    name: 'SIRGAS 2000',
    region: 'Latin America',
    unit: 'degrees',
    proj4: '+proj=longlat +ellps=GRS80 +no_defs +type=crs',
    featured: true,
    family: 'Americas',
  },
  {
    code: 'EPSG:31983',
    name: 'SIRGAS 2000 / UTM zone 23S',
    region: 'Brazil (Southeast)',
    unit: 'meters',
    proj4: '+proj=utm +zone=23 +south +ellps=GRS80 +units=m +no_defs +type=crs',
    featured: true,
    family: 'Americas',
  },
  {
    code: 'EPSG:3116',
    name: 'MAGNA-SIRGAS / Colombia Bogota zone',
    region: 'Colombia',
    unit: 'meters',
    proj4: '+proj=tmerc +lat_0=4.59620041666667 +lon_0=-74.0775079166667 +k=1 +x_0=1000000 +y_0=1000000 +ellps=GRS80 +units=m +no_defs +type=crs',
    featured: true,
    family: 'Americas',
  },
  {
    code: 'EPSG:2154',
    name: 'RGF93 / Lambert-93',
    region: 'France',
    unit: 'meters',
    proj4: '+proj=lcc +lat_0=46.5 +lon_0=3 +lat_1=49 +lat_2=44 +x_0=700000 +y_0=6600000 +ellps=GRS80 +units=m +no_defs +type=crs',
    featured: true,
    family: 'Europe',
  },
  {
    code: 'EPSG:2180',
    name: 'ETRF2000-PL / CS92',
    region: 'Poland',
    unit: 'meters',
    proj4: '+proj=tmerc +lat_0=0 +lon_0=19 +k=0.9993 +x_0=500000 +y_0=-5300000 +ellps=GRS80 +units=m +no_defs +type=crs',
    featured: true,
    family: 'Europe',
  },
  {
    code: 'EPSG:23700',
    name: 'HD72 / EOV',
    region: 'Hungary',
    unit: 'meters',
    proj4: '+proj=somerc +lat_0=47.1443937222222 +lon_0=19.0485717777778 +k_0=0.99993 +x_0=650000 +y_0=200000 +ellps=GRS67 +towgs84=52.17,-71.82,-14.9,0,0,0,0 +units=m +no_defs +type=crs',
    featured: true,
    family: 'Europe',
  },
  {
    code: 'EPSG:3765',
    name: 'HTRS96 / Croatia TM',
    region: 'Croatia',
    unit: 'meters',
    proj4: '+proj=tmerc +lat_0=0 +lon_0=16.5 +k=0.9999 +x_0=500000 +y_0=0 +ellps=GRS80 +units=m +no_defs +type=crs',
    featured: true,
    family: 'Europe',
  },
  {
    code: 'EPSG:3006',
    name: 'SWEREF99 TM',
    region: 'Sweden',
    unit: 'meters',
    proj4: '+proj=utm +zone=33 +ellps=GRS80 +units=m +no_defs +type=crs',
    featured: true,
    family: 'Europe',
  },
  {
    code: 'EPSG:26192',
    name: 'Merchich / Sud Maroc',
    region: 'Morocco (South)',
    unit: 'meters',
    proj4: '+proj=lcc +lat_1=29.7 +lat_0=29.7 +lon_0=-5.4 +k_0=0.999615596 +x_0=500000 +y_0=300000 +ellps=clrk80ign +towgs84=31,146,47,0,0,0,0 +units=m +no_defs +type=crs',
    featured: true,
    family: 'Africa & Middle East',
  },
  {
    code: 'EPSG:29193',
    name: 'SAD69 / UTM zone 23S',
    region: 'South America',
    unit: 'meters',
    proj4: '+proj=utm +zone=23 +south +ellps=aust_SA +towgs84=-66.87,4.37,-38.52,0,0,0,0 +units=m +no_defs +type=crs',
    featured: true,
    family: 'Americas',
  },
  {
    code: 'EPSG:29192',
    name: 'SAD69 / UTM zone 22S',
    region: 'South America',
    unit: 'meters',
    proj4: '+proj=utm +zone=22 +south +ellps=aust_SA +towgs84=-66.87,4.37,-38.52,0,0,0,0 +units=m +no_defs +type=crs',
    featured: true,
    family: 'Americas',
  },
  {
    code: 'EPSG:3003',
    name: 'Monte Mario / Italy zone 1',
    region: 'Italy (West)',
    unit: 'meters',
    proj4: '+proj=tmerc +lat_0=0 +lon_0=9 +k=0.9996 +x_0=1500000 +y_0=0 +ellps=intl +towgs84=-104.1,-49.1,-9.9,0.971,-2.917,0.714,-11.68 +units=m +no_defs +type=crs',
    featured: true,
    family: 'Europe',
  },
  {
    code: 'EPSG:31467',
    name: 'DHDN / 3-degree Gauss-Kruger zone 3',
    region: 'Germany',
    unit: 'meters',
    proj4: '+proj=tmerc +lat_0=0 +lon_0=9 +k=1 +x_0=3500000 +y_0=0 +ellps=bessel +towgs84=598.1,73.7,418.2,0.202,0.045,-2.455,6.7 +units=m +no_defs +type=crs',
    featured: true,
    family: 'Europe',
  },
  {
    code: 'EPSG:31287',
    name: 'MGI / Austria Lambert',
    region: 'Austria',
    unit: 'meters',
    proj4: '+proj=lcc +lat_0=47.5 +lon_0=13.3333333333333 +lat_1=49 +lat_2=46 +x_0=400000 +y_0=400000 +ellps=bessel +towgs84=577.326,90.129,463.919,5.137,1.474,5.297,2.4232 +units=m +no_defs +type=crs',
    featured: true,
    family: 'Europe',
  },
  {
    code: 'EPSG:28406',
    name: 'Pulkovo 1942 / Gauss-Kruger',
    region: 'Eastern Europe & Northern Asia',
    unit: 'meters',
    proj4: '+proj=tmerc +lat_0=0 +lon_0=33 +k=1 +x_0=6500000 +y_0=0 +ellps=krass +towgs84=23.92,-141.27,-80.9,0,0.35,0.82,-0.12 +units=m +no_defs +type=crs',
    featured: true,
    family: 'Europe',
  },
];

function buildZoneSystems(): CrsEntry[] {
  const zones: CrsEntry[] = [];

  // WGS 84 / UTM zone 1-60 N & S (120 systems)
  for (let z = 1; z <= 60; z++) {
    const pad = String(z).padStart(2, '0');
    zones.push({
      code: `EPSG:326${pad}`,
      name: `WGS 84 / UTM zone ${z}N`,
      region: `Northern Hemisphere (Zone ${z})`,
      unit: 'meters',
      proj4: `+proj=utm +zone=${z} +datum=WGS84 +units=m +no_defs +type=crs`,
      family: 'WGS 84 UTM',
    });
    zones.push({
      code: `EPSG:327${pad}`,
      name: `WGS 84 / UTM zone ${z}S`,
      region: `Southern Hemisphere (Zone ${z})`,
      unit: 'meters',
      proj4: `+proj=utm +zone=${z} +south +datum=WGS84 +units=m +no_defs +type=crs`,
      family: 'WGS 84 UTM',
    });
  }

  // ETRS89 / UTM zone 28-37 N (10 systems)
  for (let z = 28; z <= 37; z++) {
    zones.push({
      code: `EPSG:258${z}`,
      name: `ETRS89 / UTM zone ${z}N (N-E)`,
      region: `Europe (UTM Zone ${z}N)`,
      unit: 'meters',
      proj4: `+proj=utm +zone=${z} +ellps=GRS80 +units=m +no_defs +type=crs`,
      family: 'ETRS89 UTM',
    });
  }

  // GDA94 / MGA zone 41-59 (19 systems)
  for (let z = 41; z <= 59; z++) {
    zones.push({
      code: `EPSG:283${z}`,
      name: `GDA94 / MGA zone ${z}`,
      region: `Australia (MGA Zone ${z})`,
      unit: 'meters',
      proj4: `+proj=utm +zone=${z} +south +ellps=GRS80 +units=m +no_defs +type=crs`,
      family: 'GDA94 MGA',
    });
  }

  // GDA2020 / MGA zone 46-59 (14 systems)
  for (let z = 46; z <= 59; z++) {
    zones.push({
      code: `EPSG:78${z}`,
      name: `GDA2020 / MGA zone ${z}`,
      region: `Australia (GDA2020 Zone ${z})`,
      unit: 'meters',
      proj4: `+proj=utm +zone=${z} +south +ellps=GRS80 +units=m +no_defs +type=crs`,
      family: 'GDA2020 MGA',
    });
  }

  return zones;
}

export const ALL_CRS: CrsEntry[] = [...FEATURED_CRS, ...buildZoneSystems()];

export const CRS_MAP: Map<string, CrsEntry> = new Map(
  ALL_CRS.map((entry) => [entry.code.toUpperCase(), entry])
);

export const HIGHLIGHTED_CRS_GROUPS = [
  'WGS 84',
  'WGS 84 / Pseudo-Mercator',
  'WGS 84 / UTM zone [1-60] [N/S]',
  'ETRS89',
  'ETRS89 / LAEA Europe',
  'ETRS89 / TM35FIN(E,N)',
  'ETRS89 / Portugal TM06',
  'ETRS89 / UTM zone [28-37] N (N-E)',
  'NAD83',
  'NAD83 / Pennsylvania South (ftUS)',
  'NAD83(NSRS2007) / Texas South Central (ftUS)',
  'NAD27',
  'NAD27 / California zone VII',
  'GDA94',
  'GDA94 / MGA zone 41-59',
  'GDA2020 / MGA zone 46-59',
  'NZGD2000 / New Zealand Transverse Mercator 2000',
  'Amersfoort / RD New',
  'OSGB36 / British National Grid',
  'Merchich / Nord Maroc',
  'S-JTSK / Krovak East North',
  'Israel 1993 / Israeli TM Grid',
  'GGRS87 / Greek Grid',
  'BD72 / Belgian Lambert 72',
  'Dealul Piscului 1970/ Stereo 70',
  'SIRGAS 2000',
  'SIRGAS 2000 / UTM zone 23S',
  'MAGNA-SIRGAS / Colombia Bogota zone',
  'RGF93 / Lambert-93',
  'ETRF2000-PL / CS92',
  'HD72 / EOV',
  'HTRS96 / Croatia TM',
  'SWEREF99 TM',
  'Merchich / Sud Maroc',
  'SAD69 / UTM zone 23S',
  'SAD69 / UTM zone 22S',
  'Monte Mario / Italy zone 1',
  'DHDN / 3-degree Gauss-Kruger zone 3',
  'MGI / Austria Lambert',
  'Pulkovo 1942 / Gauss-Kruger',
];

export function searchCrs(query: string, limit = 50): CrsEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return FEATURED_CRS.slice(0, limit);
  return ALL_CRS.filter(
    (c) =>
      c.code.toLowerCase().includes(q) ||
      c.name.toLowerCase().includes(q) ||
      c.region.toLowerCase().includes(q) ||
      (c.family && c.family.toLowerCase().includes(q))
  ).slice(0, limit);
}
