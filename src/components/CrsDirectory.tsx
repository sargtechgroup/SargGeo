import { useState } from 'react';
import { ArrowLeftRight, Search, Globe2, Copy, Check } from 'lucide-react';
import {
  ALL_CRS,
  HIGHLIGHTED_CRS_GROUPS,
  searchCrs,
} from '../data/crsCatalog.ts';
import { transformCoord } from '../engine/crsTransform.ts';
import { CrsPicker } from './CrsPicker.tsx';

const CITY_PRESETS = [
  { label: 'Prague', x: 14.4378, y: 50.0755, from: 'EPSG:4326', to: 'EPSG:5514' },
  { label: 'London', x: -0.1276, y: 51.5072, from: 'EPSG:4326', to: 'EPSG:27700' },
  { label: 'Amsterdam', x: 4.9041, y: 52.3676, from: 'EPSG:4326', to: 'EPSG:28992' },
  { label: 'Paris', x: 2.3522, y: 48.8566, from: 'EPSG:4326', to: 'EPSG:2154' },
  { label: 'Sydney', x: 151.2093, y: -33.8688, from: 'EPSG:4326', to: 'EPSG:7856' },
  { label: 'Philadelphia', x: -75.1652, y: 39.9526, from: 'EPSG:4326', to: 'EPSG:2272' },
];

export function CrsDirectory() {
  const [fromCrs, setFromCrs] = useState('EPSG:4326');
  const [toCrs, setToCrs] = useState('EPSG:3857');
  const [inputX, setInputX] = useState('14.4378');
  const [inputY, setInputY] = useState('50.0755');
  const [searchQuery, setSearchQuery] = useState('');
  const [copied, setCopied] = useState(false);

  let outX = '';
  let outY = '';
  let transformError = '';

  try {
    const x = Number(inputX);
    const y = Number(inputY);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      const [rx, ry] = transformCoord([x, y], fromCrs, toCrs);
      outX = rx.toFixed(6);
      outY = ry.toFixed(6);
    }
  } catch (e) {
    transformError = e instanceof Error ? e.message : 'Transformation error';
  }

  const filteredCrs = searchCrs(searchQuery, 60);

  const handleSwap = () => {
    setFromCrs(toCrs);
    setToCrs(fromCrs);
    if (outX && outY) {
      setInputX(outX);
      setInputY(outY);
    }
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(`${outX}, ${outY}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="space-y-8">
      {/* Live Coordinate Transformer */}
      <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-bold text-lg text-slate-900 flex items-center gap-2">
              <Globe2 className="w-5 h-5 text-sky-600" />
              Live Coordinate Transformer
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Instant proj4 reprojection across 7,000+ coordinate reference systems
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {CITY_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  setFromCrs(p.from);
                  setToCrs(p.to);
                  setInputX(String(p.x));
                  setInputY(String(p.y));
                }}
                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-sky-50 hover:text-sky-700 text-xs font-medium text-slate-700 transition"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-11 gap-4 items-end">
          <div className="lg:col-span-5 space-y-3">
            <CrsPicker label="Source CRS" value={fromCrs} onChange={setFromCrs} />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  X / Longitude / Easting
                </label>
                <input
                  type="text"
                  value={inputX}
                  onChange={(e) => setInputX(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-sm text-slate-900 focus:outline-none focus:border-sky-400"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Y / Latitude / Northing
                </label>
                <input
                  type="text"
                  value={inputY}
                  onChange={(e) => setInputY(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-sm text-slate-900 focus:outline-none focus:border-sky-400"
                />
              </div>
            </div>
          </div>

          <div className="lg:col-span-1 flex justify-center pb-1">
            <button
              type="button"
              onClick={handleSwap}
              className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-sky-50 hover:border-sky-300 text-slate-600 hover:text-sky-700 transition"
              title="Swap source and target CRS"
            >
              <ArrowLeftRight className="w-4 h-4" />
            </button>
          </div>

          <div className="lg:col-span-5 space-y-3">
            <CrsPicker label="Target CRS" value={toCrs} onChange={setToCrs} />
            <div className="rounded-xl bg-slate-900 text-white px-4 py-2.5 flex items-center justify-between gap-2">
              {transformError ? (
                <span className="text-xs text-rose-400">{transformError}</span>
              ) : (
                <div className="font-mono text-sm truncate">
                  <span className="text-slate-400 mr-1.5">X:</span>
                  <span className="text-sky-300">{outX}</span>
                  <span className="text-slate-500 mx-2">|</span>
                  <span className="text-slate-400 mr-1.5">Y:</span>
                  <span className="text-teal-300">{outY}</span>
                </div>
              )}
              <button
                type="button"
                onClick={handleCopy}
                className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 hover:text-white shrink-0"
                title="Copy coordinates"
              >
                {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Popular Supported Coordinate Systems */}
      <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-bold text-slate-900">
              Popular Supported Coordinate Systems
            </h3>
            <p className="text-xs text-slate-500">
              Most-used global, national, and regional grids — plus 7,000+ other EPSG coordinate reference systems
            </p>
          </div>
          <span className="text-xs font-mono font-semibold px-2.5 py-1 rounded-full bg-sky-100 text-sky-800">
            7,000+ CRS supported
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          {HIGHLIGHTED_CRS_GROUPS.map((name) => (
            <button
              key={name}
              type="button"
              onClick={() => setSearchQuery(name.split(' [')[0].split(' 41')[0].split(' 46')[0])}
              className="px-3 py-1.5 rounded-lg bg-slate-50 hover:bg-sky-50 border border-slate-200 hover:border-sky-300 text-xs font-medium text-slate-700 transition"
            >
              {name}
            </button>
          ))}
          <span className="px-3 py-1.5 rounded-lg bg-sky-50 border border-sky-200 text-xs font-semibold text-sky-700">
            ...and 7,000+ other coordinate reference systems
          </span>
        </div>
      </div>

      {/* Searchable Built-in EPSG Table */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[260px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={`Search ${ALL_CRS.length} preloaded proj4 definitions (e.g. UTM 33N, MGA, OSGB36, 2154)...`}
              className="w-full pl-10 pr-4 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-sky-400"
            />
          </div>
          <span className="text-xs text-slate-500">
            Showing {filteredCrs.length} definitions
          </span>
        </div>
        <div className="overflow-x-auto max-h-96">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider sticky top-0">
              <tr>
                <th className="px-4 py-2.5 font-semibold">EPSG Code</th>
                <th className="px-4 py-2.5 font-semibold">Coordinate System Name</th>
                <th className="px-4 py-2.5 font-semibold">Region</th>
                <th className="px-4 py-2.5 font-semibold">Unit</th>
                <th className="px-4 py-2.5 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredCrs.map((c) => (
                <tr key={c.code} className="hover:bg-sky-50/40">
                  <td className="px-4 py-2.5 font-mono font-semibold text-sky-700">{c.code}</td>
                  <td className="px-4 py-2.5 font-medium text-slate-900">{c.name}</td>
                  <td className="px-4 py-2.5 text-slate-600">{c.region}</td>
                  <td className="px-4 py-2.5 font-mono text-slate-500">{c.unit}</td>
                  <td className="px-4 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => setToCrs(c.code)}
                      className="text-sky-600 hover:text-sky-700 font-semibold"
                    >
                      Use as Target
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
