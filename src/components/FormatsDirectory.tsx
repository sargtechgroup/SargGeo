import { useState } from 'react';
import {
  Search,
  Check,
  Minus,
  FolderArchive,
  Files,
  Lock,
  Table,
  Eye,
  Image as ImageIcon,
  Camera,
  Layers,
} from 'lucide-react';
import {
  FORMATS_CATALOG,
  FORMAT_CATEGORIES,
  type FormatCategory,
} from '../data/formatsCatalog.ts';

interface FormatsDirectoryProps {
  onNavigateTab: (tab: 'converter' | 'photos') => void;
}

export function FormatsDirectory({ onNavigateTab }: FormatsDirectoryProps) {
  const [query, setQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<FormatCategory | 'all'>('all');
  const [onlyWritable, setOnlyWritable] = useState(false);

  const q = query.trim().toLowerCase();

  const filtered = FORMATS_CATALOG.filter((f) => {
    if (activeCategory !== 'all' && f.category !== activeCategory) return false;
    if (onlyWritable && !f.write) return false;
    if (!q) return true;
    return (
      f.name.toLowerCase().includes(q) ||
      f.extensions.some((e) => e.toLowerCase().includes(q)) ||
      (f.notes && f.notes.toLowerCase().includes(q))
    );
  });

  const grouped = FORMAT_CATEGORIES.map((cat) => ({
    ...cat,
    items: filtered.filter((f) => f.category === cat.id),
  })).filter((g) => g.items.length > 0);

  return (
    <div className="space-y-8">
      {/* Key Format Rules & Workflow Notes */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-1.5">
          <div className="flex items-center gap-2 font-semibold text-sm text-slate-900">
            <Files className="w-4 h-4 text-sky-600" />
            Multi-file formats
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Shapefile (<code className="font-mono">.shp+.shx+.dbf+.prj</code>), MapInfo TAB, Esri File Geodatabase (<code className="font-mono">.gdb</code>) and others consist of several files. Upload all parts together or pack into one ZIP.
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-1.5">
          <div className="flex items-center gap-2 font-semibold text-sm text-slate-900">
            <FolderArchive className="w-4 h-4 text-teal-600" />
            Archives
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            ZIP, 7z, RAR, TAR and GZ are unpacked automatically, including archives inside archives. KMZ is a format of its own (zipped KML) and is read directly.
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-1.5">
          <div className="flex items-center gap-2 font-semibold text-sm text-slate-900">
            <Lock className="w-4 h-4 text-amber-600" />
            Fixed coordinate system
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            KML, KMZ, GPX and GeoJSON always use WGS 84 (EPSG:4326). When converting to them, your data is recalculated automatically.
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-1.5">
          <div className="flex items-center gap-2 font-semibold text-sm text-slate-900">
            <Table className="w-4 h-4 text-indigo-600" />
            Tables &amp; Read-only
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            CSV, Excel and ODS work with coordinate columns (lon/lat, X/Y) or WKT. Read-only formats (OSM, GPS devices) convert cleanly to GeoPackage, Shapefile, DXF, or GPX.
          </p>
        </div>
      </div>

      {/* Raster / Photos / Vector+Raster Callouts */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-2xl bg-gradient-to-br from-slate-900 to-slate-800 text-white p-5 space-y-2">
          <div className="flex items-center gap-2 font-bold text-sm">
            <ImageIcon className="w-4 h-4 text-sky-400" />
            Raster data
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">
            GeoTIFF, JPEG, PNG and 56+ other rasters convert to other raster formats only — raster-to-vector is not supported. Upload world files (<code className="font-mono text-sky-300">.pgw</code>, <code className="font-mono text-sky-300">.jgw</code>) together with the image.
          </p>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200 p-5 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
              <Camera className="w-4 h-4 text-teal-600" />
              Photos from a camera or phone
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('photos')}
              className="text-xs font-semibold text-sky-600 hover:text-sky-700"
            >
              Open tool →
            </button>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            To put ordinary photos on a map by the EXIF GPS location stored in them, or by a table with coordinates, use Photos to Map.
          </p>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200 p-5 space-y-2">
          <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
            <Layers className="w-4 h-4 text-purple-600" />
            Vector and raster in one file
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            GeoPDF with an orthophoto or GeoPackage with feature tables and tiles are handled as <span className="font-semibold text-slate-800">Vector + raster</span>. GeoPackage, GeoPDF and KMZ can write both parts; MBTiles holds one tile type.
          </p>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter 126 formats by name, extension (.shp, .dxf, .gpx, .tif), or note..."
            className="w-full pl-10 pr-4 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-sky-400"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveCategory('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
              activeCategory === 'all'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            All ({FORMATS_CATALOG.length})
          </button>
          {FORMAT_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setActiveCategory(cat.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                activeCategory === cat.id
                  ? 'bg-sky-600 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {cat.label} ({cat.count})
            </button>
          ))}
        </div>

        <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={onlyWritable}
            onChange={(e) => setOnlyWritable(e.target.checked)}
            className="rounded border-slate-300 text-sky-600"
          />
          Writable only
        </label>
      </div>

      {/* Grouped Tables */}
      <div className="space-y-6">
        {grouped.map((group) => (
          <div
            key={group.id}
            className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs"
          >
            <div className="px-5 py-4 bg-slate-50/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-slate-900 flex items-center gap-2">
                  {group.label}
                  <span className="text-xs font-mono font-semibold px-2 py-0.5 rounded-full bg-sky-100 text-sky-700">
                    {group.items.length}
                  </span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">{group.description}</p>
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab('converter')}
                className="text-xs font-semibold text-sky-600 hover:text-sky-700"
              >
                Convert now →
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50/50 text-[11px] uppercase tracking-wider text-slate-500 border-b border-slate-100">
                  <tr>
                    <th className="px-5 py-2.5 font-semibold">Format</th>
                    <th className="px-4 py-2.5 font-semibold">File extensions</th>
                    <th className="px-4 py-2.5 font-semibold text-center w-20">Read</th>
                    <th className="px-4 py-2.5 font-semibold text-center w-20">Write</th>
                    <th className="px-4 py-2.5 font-semibold">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {group.items.map((fmt) => (
                    <tr key={fmt.id} className="hover:bg-sky-50/30 transition">
                      <td className="px-5 py-3 font-medium text-slate-900">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span>{fmt.name}</span>
                          {fmt.liveEngine && (
                            <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                              Instant
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-sky-700">
                        {fmt.extensions.join(', ')}
                      </td>
                      <td className="px-4 py-3 text-center">
                        {fmt.read ? (
                          <Check className="w-4 h-4 text-emerald-600 mx-auto" />
                        ) : (
                          <Minus className="w-4 h-4 text-slate-300 mx-auto" />
                        )}
                      </td>
                      <td className="px-4 py-3 text-center">
                        {fmt.write ? (
                          <Check className="w-4 h-4 text-emerald-600 mx-auto" />
                        ) : (
                          <span title="Read-only format">
                            <Minus className="w-4 h-4 text-slate-300 mx-auto" />
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {fmt.notes || (
                          !fmt.write ? (
                            <span className="inline-flex items-center gap-1 text-slate-400">
                              <Eye className="w-3 h-3" /> Read-only
                            </span>
                          ) : null
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))}

        {grouped.length === 0 && (
          <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-500">
            No formats match &ldquo;{query}&rdquo;. Try searching for <code className="font-mono">.shp</code>, <code className="font-mono">.dxf</code>, <code className="font-mono">.gpx</code>, <code className="font-mono">.csv</code>, or <code className="font-mono">.tif</code>.
          </div>
        )}
      </div>
    </div>
  );
}
